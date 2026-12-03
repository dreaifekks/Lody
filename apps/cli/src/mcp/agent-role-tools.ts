import type { CallToolResult } from '@modelcontextprotocol/server';
import { z } from 'zod';
import {
  getAgentRoleTargets,
  AGENT_ROLE_DESCRIPTION_MAX_LENGTH,
  AGENT_ROLE_INSTANCE_ALIAS_MAX_LENGTH,
  AGENT_ROLE_NAME_MAX_LENGTH,
  buildAgentRoleFormValue,
  buildAgentRoleFromForm,
  canManageAgentRole,
  EMPTY_AGENT_ROLE_FORM_VALUE,
  getAgentRoleAgentFamily,
  isPermissionTierWithin,
  isSensitiveAgentRoleConfigOptionKey,
  listAccessibleAgentRoles,
  validateAgentRoleForm,
  type AgentRoleAgentConfig,
  type AgentRoleAgentFamily,
  type AgentRoleFormError,
  type AgentRoleFormInstance,
  type AgentRoleFormValue,
  type AgentRoleTarget,
  type AgentRoleInstanceId,
  type AgentRole,
  type AgentRoleId,
  type AgentConfigId,
  type MachineId,
  type ResolvedPermissionTier,
} from '@lody/shared';
import type { createSessionToolRegistrar } from './session-tool-router';

/** Agent-authored Roles share the MCP catalog's bound on one workspace document. */
export const MAX_AGENT_ROLES = 100;
const MAX_PROMPT_PREFIX_LENGTH = 32_768;

const RunConfigSchema = z
  .object({
    modeId: z.string().trim().min(1).max(200).optional(),
    modelId: z.string().trim().min(1).max(200).optional(),
    configOptionValues: z
      .record(
        z
          .string()
          .trim()
          .min(1)
          .max(100)
          .refine((key) => !isSensitiveAgentRoleConfigOptionKey(key), {
            message:
              'A Role cannot store credentials or identities; they belong in the Agent configuration.',
          }),
        z.union([z.string().max(1024), z.boolean()])
      )
      .refine((values) => Object.keys(values).length <= 50, {
        message: 'At most 50 options are allowed.',
      })
      .optional(),
  })
  .strict()
  .describe(
    'Mode, model and option values from the Agent config runConfig (lody_agent_config_get). Omitted fields run with the Agent defaults.'
  );

const InstanceSchema = z
  .object({
    id: z
      .string()
      .trim()
      .min(1)
      .max(200)
      .optional()
      .describe(
        'Id of an existing instance to keep (it keeps its memory binding); omit for a new instance.'
      ),
    alias: z
      .string()
      .trim()
      .min(1)
      .max(AGENT_ROLE_INSTANCE_ALIAS_MAX_LENGTH)
      .optional()
      .describe(
        'Optional name. The alias is unique within this Role on this machine. Without one, the Agent family is the key; a second target of the same family needs an alias. Omitted means none.'
      ),
    agentConfigId: z
      .string()
      .trim()
      .min(1)
      .describe('Agent config id; it fixes the machine this instance runs on.'),
    runConfig: RunConfigSchema.optional(),
  })
  .strict();

const InstancesSchema = z
  .array(InstanceSchema)
  .min(1)
  .max(20)
  .describe(
    'How the Role runs: each instance is one Agent config with its run config on its machine. Targets never stand in for each other. Select a machine when there are several, and a target id when there are several on that machine.'
  );

const editableFields = {
  name: z
    .string()
    .trim()
    .min(1)
    .max(AGENT_ROLE_NAME_MAX_LENGTH)
    .describe('Unique name; it is also the @mention token.'),
  description: z
    .string()
    .trim()
    .max(AGENT_ROLE_DESCRIPTION_MAX_LENGTH)
    .describe('When other agents should pick this Role.'),
  emoji: z.string().trim().max(16),
  promptPrefix: z
    .string()
    .max(MAX_PROMPT_PREFIX_LENGTH)
    .describe('Instructions placed before every prompt sent to this Role.'),
  shareWithWorkspace: z.boolean().describe('Visible to every workspace member; off by default.'),
};

export const AgentRoleCreateToolInputSchema = z
  .object({
    name: editableFields.name,
    description: editableFields.description.optional(),
    emoji: editableFields.emoji.optional(),
    targets: InstancesSchema,
    promptPrefix: editableFields.promptPrefix.optional(),
    shareWithWorkspace: editableFields.shareWithWorkspace.optional(),
  })
  .strict();
export type AgentRoleCreateToolInput = z.infer<typeof AgentRoleCreateToolInputSchema>;

export const AgentRoleUpdateToolInputSchema = z
  .object({
    agentRoleId: z.string().trim().min(1),
    name: editableFields.name.optional(),
    description: editableFields.description.optional(),
    emoji: editableFields.emoji.optional(),
    targets: InstancesSchema.optional().describe(
      'Replaces the whole list; give every instance its full runConfig. An instance passed with its id keeps its memory binding.'
    ),
    promptPrefix: editableFields.promptPrefix.optional(),
    shareWithWorkspace: editableFields.shareWithWorkspace.optional(),
  })
  .strict();
export type AgentRoleUpdateToolInput = z.infer<typeof AgentRoleUpdateToolInputSchema>;

export type AgentRoleWrite =
  | { action: 'create'; input: AgentRoleCreateToolInput }
  | { action: 'update'; input: AgentRoleUpdateToolInput };

export type AgentRoleWriteDeps = {
  userId: string;
  /** Tier of the Session driving this call. */
  callerTier: ResolvedPermissionTier;
  roles: () => Promise<AgentRole[]>;
  /** An Agent config this user can read; throws otherwise. */
  agentConfig: (
    agentConfigId: AgentConfigId
  ) => Promise<AgentRoleAgentConfig & { machineId: MachineId }>;
  tierOf: (
    instance: Pick<AgentRoleTarget, 'machineId' | 'agentConfigId' | 'runConfig'>
  ) => Promise<ResolvedPermissionTier>;
  now: () => number;
  createId: () => AgentRoleId;
  createInstanceId: () => AgentRoleInstanceId;
};

const FORM_ERRORS: Record<AgentRoleFormError, string> = {
  name_required: 'Give the Role a name with at least one letter or digit.',
  name_taken: 'Another Role already has this name (or the same @mention token).',
  instance_required: 'Give the Role at least one instance.',
  machine_required: 'Choose an Agent config for every instance.',
  agent_config_required: 'Choose an Agent config for every instance.',
  group_taken:
    'Two instances on one machine would be one group (the same agent, or the same alias): give one of them an alias.',
};

/** The first instance that runs higher than the caller, if any. */
const findInstanceAboveCaller = async (
  instances: readonly AgentRoleTarget[],
  deps: AgentRoleWriteDeps
): Promise<{ instance: AgentRoleTarget; tier: ResolvedPermissionTier } | undefined> => {
  for (const instance of instances) {
    const tier = await deps.tierOf(instance);
    if (!isPermissionTierWithin(tier, deps.callerTier)) return { instance, tier };
  }
  return undefined;
};

const describeInstance = ({ instance }: { instance: AgentRoleTarget }) =>
  `instance ${instance.alias ?? instance.id} on machine ${instance.machineId}`;

const SETTINGS = 'Settings → Agent Roles';
const UNKNOWN_HINT =
  'Unknown means a mode Lody does not rank, an Agent without reported capabilities, or a permission option beside the mode (such as permission_mode) left unset: set each one explicitly.';

/**
 * The Role an Agent asked for, checked the way Settings checks it and kept
 * within the calling Session's permission tier on every instance: a Role whose
 * instance runs higher, or already does, is the user's to set in Settings.
 */
export async function buildAgentRoleFromAgent(
  request: AgentRoleWrite,
  deps: AgentRoleWriteDeps
): Promise<AgentRole> {
  const roles = await deps.roles();
  const existing =
    request.action === 'update'
      ? roles.find((role) => role.id === request.input.agentRoleId)
      : undefined;
  if (request.action === 'update') {
    if (!existing || !canManageAgentRole(existing, deps.userId))
      throw new Error('No Agent Role with that id that you own.');
    const above = await findInstanceAboveCaller(getAgentRoleTargets(existing), deps);
    if (above)
      throw new Error(
        `This Role runs with more permissions than this conversation in ${describeInstance(above)} (Role: ${above.tier}, conversation: ${deps.callerTier}). Only the user can change it, in ${SETTINGS}.`
      );
  } else if (roles.length >= MAX_AGENT_ROLES) {
    throw new Error(`The workspace already has ${MAX_AGENT_ROLES} Agent Roles.`);
  }

  const { input } = request;
  const base: AgentRoleFormValue = existing
    ? buildAgentRoleFormValue(existing)
    : EMPTY_AGENT_ROLE_FORM_VALUE;
  const instances: AgentRoleFormInstance[] = [];
  const families = new Map<AgentConfigId, AgentRoleAgentFamily>();
  for (const entry of input.targets ?? []) {
    const agentConfigId = entry.agentConfigId as AgentConfigId;
    const config = await deps.agentConfig(agentConfigId);
    families.set(agentConfigId, getAgentRoleAgentFamily(config));
    // Memory is the user's to bind; a kept instance keeps its own.
    const kept = entry.id ? base.instances.find((instance) => instance.id === entry.id) : undefined;
    if (entry.id && !kept) throw new Error(`The Role has no instance ${entry.id}.`);
    instances.push({
      id: kept?.id ?? deps.createInstanceId(),
      alias: entry.alias ?? '',
      machineId: config.machineId,
      agentConfigId,
      modeId: entry.runConfig?.modeId ?? null,
      modelId: entry.runConfig?.modelId ?? null,
      configOptionValues: entry.runConfig?.configOptionValues ?? {},
      ...(kept?.memory && kept.machineId === config.machineId ? { memory: kept.memory } : {}),
    });
  }
  const value: AgentRoleFormValue = {
    ...base,
    ...(input.name !== undefined ? { name: input.name } : {}),
    ...(input.description !== undefined ? { description: input.description } : {}),
    ...(input.emoji !== undefined ? { emoji: input.emoji } : {}),
    ...(input.promptPrefix !== undefined ? { promptPrefix: input.promptPrefix } : {}),
    ...(input.shareWithWorkspace !== undefined
      ? { shareWithWorkspace: input.shareWithWorkspace }
      : {}),
    ...(input.targets ? { instances } : {}),
  };
  const errors = validateAgentRoleForm(value, {
    accessibleRoles: listAccessibleAgentRoles(roles, deps.userId),
    editingRoleId: existing?.id ?? null,
    agentFamilyOf: (id) => families.get(id),
  });
  if (errors.length > 0) throw new Error(FORM_ERRORS[errors[0]!]);
  const role = buildAgentRoleFromForm(value, {
    existing,
    ownerUserId: deps.userId,
    now: deps.now(),
    createId: deps.createId,
  });
  const above = await findInstanceAboveCaller(getAgentRoleTargets(role), deps);
  if (above)
    throw new Error(
      `The Role would run with more permissions than this conversation in ${describeInstance(above)} (Role: ${above.tier}, conversation: ${deps.callerTier}). Only the user can set that, in ${SETTINGS}.${above.tier === 'unknown' ? ` ${UNKNOWN_HINT}` : ''}`
    );
  return role;
}

const ROLE_CEILING =
  'In every instance the Role may run with at most the permissions this conversation runs with now (its permission mode); a higher or unrecognized mode is refused and only the user can set it in Settings → Agent Roles. Set every permission option the Agent has beside its mode (such as permission_mode) explicitly. Pi Roles are exempt.';

export function registerAgentRoleWriteTools(
  registerSessionTool: ReturnType<typeof createSessionToolRegistrar>,
  write: (request: AgentRoleWrite) => Promise<CallToolResult>
): void {
  registerSessionTool(
    'lody_agent_role_create',
    {
      summary: 'Create an Agent Role',
      title: 'Create an Agent Role',
      description: [
        'Create an Agent Role (shared instructions plus targets, each an Agent',
        'config on its machine with the model, mode and options it runs with) when the user asks for one. Read ids and runConfig choices with',
        'lody_agent_config_list / lody_agent_config_get. New Roles are private unless',
        'shareWithWorkspace is set. Credentials, identities and memory cannot be set here.',
        ROLE_CEILING,
      ].join(' '),
      inputSchema: AgentRoleCreateToolInputSchema,
    },
    (input) => write({ action: 'create', input })
  );
  registerSessionTool(
    'lody_agent_role_update',
    {
      summary: 'Change an Agent Role',
      title: 'Change an Agent Role',
      description: [
        'Change an Agent Role the user owns. Omitted fields stay; targets replaces the whole',
        'list (pass an existing instance id to keep it). A Role with an instance that already runs with more permissions than this conversation can',
        'only be changed by the user. Roles cannot be deleted here.',
        ROLE_CEILING,
      ].join(' '),
      inputSchema: AgentRoleUpdateToolInputSchema,
    },
    (input) => write({ action: 'update', input })
  );
}

import {
  AgentRoleCreateProposalSchema,
  AgentRoleUpdateProposalSchema,
  type AgentRoleProposalCommand,
} from '@lody/shared';
import { actionToolInputSchema, defineToolAction, runToolAction } from './tool-help';

export const AGENT_ROLE_TOOL_NAME = 'lody_agent_role';

/** `lody_agent_role` proposes Role changes; reads are the read-only `lody_catalog` `agent_roles` action. */
export function registerAgentRoleTools(
  register: ReturnType<typeof createSessionToolRegistrar>,
  execute: (command: AgentRoleProposalCommand) => Promise<unknown>,
  errorResult?: (error: unknown) => CallToolResult
) {
  const call = async (command: AgentRoleProposalCommand): Promise<CallToolResult> => {
    try {
      return { content: [{ type: 'text' as const, text: JSON.stringify(await execute(command)) }] };
    } catch (error) {
      if (errorResult) return errorResult(error);
      return {
        isError: true,
        content: [
          {
            type: 'text' as const,
            text: error instanceof Error ? error.message : 'Role proposal failed',
          },
        ],
      };
    }
  };
  const consent =
    'Writes a review card in the current conversation. The Role changes only when the user presses Save; report pending until then. Reuse requestId when retrying. Only propose changes the user requested.';
  const actions = {
    create: defineToolAction({
      summary:
        'Propose a reusable agent Role with instructions and a machine binding; user Save is required.',
      description: `Propose a new private Agent Role. Resolve exact machineId and agentConfigId using discovery. The Role uses the Agent defaults. ${consent}`,
      inputSchema: AgentRoleCreateProposalSchema,
      run: (args) => call({ action: 'create', ...args }),
    }),
    update: defineToolAction({
      summary: 'Propose instruction/name edits to a saved agent Role; user Save is required.',
      description: `Propose changes to a Role you manage. Read it first with lody_catalog action agent_roles and its id. Omitted patch fields stay unchanged; empty description or promptPrefix clears that field. Other Role configuration is preserved. ${consent}`,
      inputSchema: AgentRoleUpdateProposalSchema,
      run: (args) => call({ action: 'update', ...args }),
    }),
  };
  register(
    AGENT_ROLE_TOOL_NAME,
    {
      summary:
        'Propose a new agent Role or edits to a saved one; the user must press Save. Read Roles with lody_catalog.',
      title: 'Propose Lody Agent Roles',
      description:
        'Actions: create and update. Both only propose: they write a review card and change nothing until the user presses Save. Read Roles with lody_catalog action agent_roles.',
      inputSchema: actionToolInputSchema(actions),
      actions,
    },
    (input) => runToolAction(actions, input)
  );
}
