import { BoardFileListSchema, BoardFileScopeSchema } from './board-files';
import {
  PaEnsureParamsSchema,
  PaEnsureResultSchema,
  PaFlushHoldParamsSchema,
  PaFlushHoldResultSchema,
  PaLineExpandParamsSchema,
  PaLineExpandResultSchema,
  PaLineFoldParamsSchema,
  PaLineFoldResultSchema,
  PaLinePinParamsSchema,
  PaLinePinResultSchema,
  PaLineTreeParamsSchema,
  PaLineTreeResultSchema,
  PaSwitchHostParamsSchema,
  PaSwitchHostResultSchema,
  PaTelegramConfigureParamsSchema,
  PaTelegramConfigureResultSchema,
  PaTelegramStatusParamsSchema,
  PaTelegramStatusResultSchema,
  PaUpdateSettingsParamsSchema,
  PaUpdateSettingsResultSchema,
  PaReactParamsSchema,
  PaReactResultSchema,
} from './hebi8-pa';
import { SESSION_FILE_MAX_COUNT } from './ai';
import {
  pluginSessionCreateParams,
  pluginCatalogParams,
  pluginControlParams,
  pluginInvocationParams,
  pluginRpcResultSchema,
} from './plugins/machine-rpc';
import {
  CodeCollabOpenDiffManifestRequestSchema,
  CodeCollabOpenDiffManifestResponseSchema,
  CodeCollabReadBlobRequestSchema,
  CodeCollabReadBlobResponseSchema,
} from './code-collab-diff';
import {
  AndroidEmulatorCommandSchema,
  AndroidEmulatorRequestSchema,
  AndroidEmulatorResponseSchema,
} from './android-emulator';
import { SessionFileRootIdSchema } from './project-path';
import { FileDownloadRequestSchema, FileDownloadResponseSchema } from './file-download';
import { ProjectLocalMemberProbeSchema } from './workspace-project';
import { MemoryProviderRequestSchema, MemoryProviderResponseSchema } from './memory-provider';
import { AgentConfigRpcParamsSchema, AgentConfigRpcResultSchema } from './agent-config-control';
import {
  MachineGitHostControlOperationSchema,
  MachineGitHostControlResultSchema,
  MachineGitHostResultSecretEnvelopeSchema,
} from './git-host';
import {
  IosSimulatorCommandSchema,
  IosSimulatorRequestSchema,
  IosSimulatorResponseSchema,
} from './ios-simulator';
import { isWorkspaceMcpServerMeta, type WorkspaceMcpServerMeta } from './workspace-mcp';
import { LocalFileResolutionSchema } from './local-file-preview';
import { MachinePiExtensionsResponseSchema } from './pi-extensions';
import { MachineVoiceRequestSchema, MachineVoiceResponseSchema } from './machine-voice';
import { z } from 'zod';
import {
  LocalProjectBranchListResultSchema,
  LocalProjectControlRequestSchema,
  LocalProjectControlResponseSchema,
  LocalProjectGitStateSchema,
  MachineAcpBinaryInstallResponseSchema,
  MachineProviderRateLimitsRefreshResponseSchema,
} from './message-schemas';
import {
  createRpcSecretEnvelopeV2Schema,
  RpcSecretEnvelopeV2Schema,
  RpcSecretPublicKeyV2Schema,
} from './rpc-secret';
import { McpAuthenticationResultSchema, McpLocalAuthenticationSchema } from './mcp-authentication';
import { SESSION_GOAL_ACTIONS } from './goal';
import {
  CodeCollabV2CheckPathsOkSchema,
  CodeCollabV2CheckPathsRequestSchema,
  CodeCollabV2ErrorSchema,
  CodeCollabV2FileIndexRequestSchema,
  CodeCollabV2FileIndexSnapshotSchema,
  CodeCollabV2InitDirectoryOkSchema,
  CodeCollabV2InitDirectoryRequestSchema,
  CodeCollabV2ListDirOkSchema,
  CodeCollabV2ListDirRequestSchema,
  CodeCollabV2LspUnsupportedSchema,
  CodeCollabV2OpenAllChangesDiffRequestSchema,
  CodeCollabV2OpenAllChangesDiffResponseSchema,
  CodeCollabV2OpenCurrentDiffRequestSchema,
  CodeCollabV2OpenCurrentDiffResponseSchema,
  CodeCollabV2OpenTextOkSchema,
  CodeCollabV2OpenTextRequestSchema,
  CodeCollabV2OpenTurnDiffRequestSchema,
  CodeCollabV2OpenTurnDiffResponseSchema,
  CodeCollabV2RefreshTextRequestSchema,
  CodeCollabV2RefreshTextResponseSchema,
  CodeCollabV2SaveTextRequestSchema,
  CodeCollabV2SaveTextResponseSchema,
  CodeCollabV2SearchFilesOkSchema,
  CodeCollabV2SearchFilesRequestSchema,
} from './code-collab';
import {
  FilePreviewV3RequestSchema,
  FilePreviewV3ResponseSchema,
  SessionDirectoryListRequestSchema,
  SessionDirectoryListResponseSchema,
} from './file-preview';
import { CodeNavQueryRequestSchema, CodeNavQueryResponseSchema } from './code-nav';
import {
  MachineStatusResponseSchema,
  MachinePingResponseSchema,
  MachineAcpBinaryStatusResponseSchema,
  MachineIdSchema,
  SessionCancelResponseSchema,
  SessionDispatchTurnResponseSchema,
  SessionEditAndResendResponseSchema,
  SessionEditAndResendSpecSchema,
  SessionForkResponseSchema,
  SessionForkSpecSchema,
  SessionGenerateTitleResponseSchema,
  SessionGenerateTitleSpecSchema,
  SessionIdSchema,
  AgentConfigIdSchema,
  SessionPreviewEndpointAcquireResponseSchema,
  SessionPreviewCreateRequestSchema,
  SessionPreviewCreateResponseSchema,
  SessionPreviewRevokeRequestSchema,
  SessionPreviewRevokeResponseSchema,
  SessionPreviewStatusRequestSchema,
  SessionPreviewStatusResponseSchema,
  SessionPreviewEndpointReleaseResponseSchema,
  PreviewTargetSchema,
  SessionSteerResponseSchema,
  SessionGoalResponseSchema,
  SessionTerminateResponseSchema,
} from './message-schemas';

export const LOCAL_MACHINE_RPC_PATH = '/machine-rpc';
export const LOCAL_MACHINE_RPC_PROXY_PATH = '/machine-rpc-proxy';

const BaseLocalMachineRpcRequestSchema = z
  .object({
    machineId: z.string().trim().min(1),
    workspaceId: z.string().trim().min(1),
    ownerSessionId: z.string().trim().min(1).optional(),
    timeoutMs: z.number().int().positive().optional(),
  })
  .strict();

export const SessionActiveInvocationContextResultSchema = z.discriminatedUnion('active', [
  z
    .object({
      type: z.literal('session/active-invocation-context'),
      sessionId: SessionIdSchema,
      active: z.literal(false),
    })
    .strict(),
  z
    .object({
      type: z.literal('session/active-invocation-context'),
      sessionId: SessionIdSchema,
      active: z.literal(true),
      requesterUserId: z.string().trim().min(1),
      sourceTurnId: z.string().trim().min(1),
      inputConfig: z.record(z.string(), z.unknown()),
      notificationOriginTurnIds: z.array(z.string().min(1)).optional(),
      notificationProvenancePending: z.boolean().optional(),
      // Daemon-hosted tools use the frozen sender without rereading input history.
      // The legacy socket handler omits this field for older strict readers.
      sender: z
        .discriminatedUnion('kind', [
          z.object({ kind: z.literal('user') }).strict(),
          z.object({ kind: z.literal('agent'), sessionId: SessionIdSchema }).strict(),
        ])
        .optional(),
    })
    .strict(),
]);
export type SessionActiveInvocationContextResult = z.infer<
  typeof SessionActiveInvocationContextResultSchema
>;

export const McpToolListResultSchema = z
  .object({
    type: z.literal('mcp/tools'),
    tools: z.array(z.object({ name: z.string(), description: z.string().optional() })),
  })
  .strict();
export type McpToolListResult = z.infer<typeof McpToolListResultSchema>;

export const SessionToolResultSchema = z
  .object({
    type: z.literal('session/tool-result'),
    content: z.array(z.object({ type: z.literal('text'), text: z.string() }).strict()),
    isError: z.boolean().optional(),
  })
  .strict();

const SessionToolCallSchema = z.object({
  name: z.string().min(1).max(100),
  arguments: z
    .record(z.string(), z.json())
    .refine(
      (value) => new TextEncoder().encode(JSON.stringify(value)).byteLength <= 256 * 1024,
      'Session tool arguments exceed 256 KiB'
    ),
});

const TerminalSessionIdSchema = z.string().trim().min(1).max(200);
const TerminalPromptShape = {
  prompt: z.string().max(1024 * 1024),
  attach: z.array(z.string().min(1)).max(SESSION_FILE_MAX_COUNT).optional(),
  mode: z.string().trim().min(1).optional(),
  model: z.string().trim().min(1).optional(),
  configOption: z.array(z.string().min(1)).max(50).optional(),
};
const hasTerminalInput = (value: { prompt: string; attach?: string[] }) =>
  value.prompt.trim().length > 0 || (value.attach?.length ?? 0) > 0;
const TerminalSessionTargetSchema = <const T extends string>(command: T) =>
  z.object({ command: z.literal(command), sessionId: TerminalSessionIdSchema }).strict();

const TerminalSelectorSchema = z.string().trim().min(1).max(500);
const TerminalEnvSchema = z.record(z.string(), z.string());
const TerminalTitleGenerationSchema = z
  .object({
    configOptionValues: z.record(z.string(), z.union([z.string(), z.boolean()])).optional(),
  })
  .strict();
/** Present when the command changes the field; an absent `value` clears it. */
const TerminalClearableSchema = <T extends z.ZodType>(value: T) =>
  z.object({ value: value.optional() }).strict();
const TerminalMcpOptionsSchema = z
  .object({
    name: z.string().optional(),
    description: z.string().optional(),
    default: z.boolean().optional(),
    command: z.string().optional(),
    arg: z.array(z.string()).optional(),
    env: z.array(z.string()).optional(),
    envPassthrough: z.array(z.string()).optional(),
    url: z.string().optional(),
    bearerToken: z.string().optional(),
    header: z.array(z.string()).optional(),
  })
  .strict();

/** `lody agent-config` and `lody mcp` writes: catalog edits the daemon makes for a terminal. */
const TerminalCatalogCommandSchemas = [
  z
    .object({
      command: z.literal('agent-config-show'),
      selector: TerminalSelectorSchema.optional(),
      showSecrets: z.boolean().optional(),
    })
    .strict(),
  z
    .object({
      command: z.literal('agent-config-target'),
      selector: TerminalSelectorSchema.optional(),
      machine: TerminalSelectorSchema.optional(),
    })
    .strict(),
  z
    .object({
      command: z.literal('agent-config-refresh'),
      machineId: TerminalSelectorSchema,
      configId: TerminalSelectorSchema,
    })
    .strict(),
  z
    .object({
      command: z.literal('agent-config-create'),
      agentType: TerminalSelectorSchema,
      machine: TerminalSelectorSchema.optional(),
      name: z.string().trim().min(1).max(500).optional(),
      description: z.string().max(10_000).optional(),
      env: TerminalEnvSchema,
      prompt: z
        .string()
        .max(1024 * 1024)
        .optional(),
      titleGeneration: TerminalTitleGenerationSchema.optional(),
    })
    .strict(),
  z
    .object({
      command: z.literal('agent-config-update'),
      selector: TerminalSelectorSchema.optional(),
      name: z.string().trim().min(1).max(500).optional(),
      description: TerminalClearableSchema(z.string().max(10_000)).optional(),
      env: z
        .object({ set: TerminalEnvSchema, unset: z.array(z.string().min(1)) })
        .strict()
        .optional(),
      prompt: TerminalClearableSchema(z.string().max(1024 * 1024)).optional(),
      titleGeneration: TerminalClearableSchema(TerminalTitleGenerationSchema).optional(),
    })
    .strict(),
  z
    .object({
      command: z.literal('agent-config-delete'),
      selector: TerminalSelectorSchema.optional(),
    })
    .strict(),
  z
    .object({
      command: z.literal('mcp'),
      action: z.enum(['add', 'set', 'remove']),
      selector: TerminalSelectorSchema,
      offline: z.boolean().optional(),
      options: TerminalMcpOptionsSchema,
    })
    .strict(),
] as const;

/** A `lody` command of this machine's user that its daemon runs on the workspace replica. */
export const TerminalCommandSchema = z.discriminatedUnion('command', [
  z
    .object({
      command: z.literal('create'),
      ...TerminalPromptShape,
      agentRole: z.string().trim().min(1).optional(),
      title: z.string().trim().min(1).max(500).optional(),
      machine: z.string().trim().min(1).optional(),
      agentConfig: z.string().trim().min(1).optional(),
      parent: TerminalSessionIdSchema.optional(),
      useCurrentSessionAsParent: z.boolean().optional(),
      /** The terminal's `LODY_SESSION_ID`: the opener of the new Session. */
      currentSessionId: TerminalSessionIdSchema.optional(),
      repo: z.string().trim().min(1).optional(),
      localProject: z.string().trim().min(1).optional(),
      worktree: z.boolean().optional(),
      branch: z.string().trim().min(1).optional(),
    })
    .strict()
    .refine(hasTerminalInput, 'A message needs text or at least one attachment'),
  z
    .object({
      command: z.literal('chat'),
      sessionId: TerminalSessionIdSchema,
      ...TerminalPromptShape,
    })
    .strict()
    .refine(hasTerminalInput, 'A message needs text or at least one attachment'),
  z
    .object({
      command: z.literal('wait'),
      sessionId: TerminalSessionIdSchema,
      userTurnId: z.string().trim().min(1),
      timeoutMs: z
        .number()
        .int()
        .positive()
        .max(24 * 60 * 60 * 1000),
    })
    .strict(),
  z
    .object({
      command: z.literal('cancel'),
      sessionId: TerminalSessionIdSchema,
      turnId: z.string().trim().min(1).optional(),
    })
    .strict(),
  z
    .object({
      command: z.literal('rename'),
      sessionId: TerminalSessionIdSchema,
      title: z.string().trim().min(1).max(500),
    })
    .strict(),
  TerminalSessionTargetSchema('archive'),
  TerminalSessionTargetSchema('restore'),
  TerminalSessionTargetSchema('delete'),
  TerminalSessionTargetSchema('show'),
  ...TerminalCatalogCommandSchemas,
  z.object({ command: z.literal('github-list') }).strict(),
  z
    .object({
      command: z.literal('operation-list'),
      session: TerminalSessionIdSchema,
      state: z.string().optional(),
      limit: z.number().optional(),
      cursor: z.string().optional(),
    })
    .strict(),
  z.object({ command: z.literal('sync'), concurrency: z.number().int().min(1).max(64) }).strict(),
  z
    .object({
      command: z.literal('export'),
      /** An absolute directory on this machine; the daemon writes it as the same user. */
      outputDir: z.string().min(1),
      offline: z.boolean().optional(),
    })
    .strict(),
  z
    .object({
      command: z.literal('machine-list'),
      onlineOnly: z.boolean().optional(),
      includeAgents: z.boolean().optional(),
      includeAcpCapabilities: z.boolean().optional(),
    })
    .strict(),
]);
export type TerminalCommand = z.infer<typeof TerminalCommandSchema>;

export const TerminalCommandResultSchema = z
  .object({
    type: z.literal('cli/command-result'),
    value: z.record(z.string(), z.json()),
  })
  .strict();

export const SorbetProviderIdSchema = z.string().min(1).max(1024);
export const SorbetCredentialTypeSchema = z.string().min(1).max(1024);
export const SORBET_CREDENTIALS_MAX_COUNT = 1000;
const SorbetCredentialSchema = z
  .object({
    providerId: SorbetProviderIdSchema,
    type: SorbetCredentialTypeSchema,
  })
  .strict();
export const SorbetAuthenticationMethodSchema = z
  .object({
    id: z.string().min(1).max(4096),
    providerId: SorbetProviderIdSchema,
    providerName: z.string().min(1).max(1024),
    type: z.enum(['api_key', 'oauth']),
    name: z.string().min(1).max(1024),
    isCustom: z.boolean(),
  })
  .strict();
export type SorbetAuthenticationMethod = z.infer<typeof SorbetAuthenticationMethodSchema>;

export const SorbetCredentialsResultSchema = z.discriminatedUnion('type', [
  z
    .object({
      type: z.literal('sorbet/credentials-list'),
      credentials: z.array(SorbetCredentialSchema).max(SORBET_CREDENTIALS_MAX_COUNT),
      authenticationMethods: z.array(SorbetAuthenticationMethodSchema).max(2000).optional(),
    })
    .strict(),
  z.object({ type: z.literal('sorbet/credentials-logout') }).strict(),
]);

export type SorbetCredentialsResult = z.infer<typeof SorbetCredentialsResultSchema>;

/**
 * A custom Provider Sorbet hosts on the Client's behalf. Its identity, protocol and model
 * list can come from Lody; Sorbet assigns and owns `id` and can discover models.
 */
export const SorbetCustomProviderProtocolSchema = z.enum([
  'anthropic-messages',
  'openai-responses',
  'openai-completions',
]);
export const SORBET_CUSTOM_PROVIDER_MODELS_MAX_COUNT = 200;
const SorbetCustomProviderModelSchema = z
  .object({
    id: z.string().trim().min(1).max(200),
    name: z.string().trim().min(1).max(200).optional(),
  })
  .strict();
export const SorbetCustomProviderInputSchema = z
  .object({
    name: z.string().trim().min(1).max(200),
    protocol: SorbetCustomProviderProtocolSchema,
    baseUrl: z.string().trim().min(1).max(2048),
    models: z.array(SorbetCustomProviderModelSchema).max(SORBET_CUSTOM_PROVIDER_MODELS_MAX_COUNT),
  })
  .strict();
/**
 * What the user can change on a stored endpoint. Models stay Sorbet's: the
 * machine keeps the discovered list and any curated fields it holds.
 */
export const SorbetCustomProviderEditSchema = SorbetCustomProviderInputSchema.omit({
  models: true,
}).strict();
export const SorbetCustomProviderSchema = SorbetCustomProviderInputSchema.extend({
  id: SorbetProviderIdSchema,
}).strict();

export const SorbetAvailableModelSchema = z
  .object({
    selector: z.string().trim().min(1).max(2048),
    providerId: SorbetProviderIdSchema,
    modelId: z.string().trim().min(1).max(1024),
    displayName: z.string().trim().min(1).max(1024),
  })
  .strict();

export const SorbetProvidersResultSchema = z.discriminatedUnion('type', [
  z
    .object({
      type: z.literal('sorbet/providers-list'),
      providers: z.array(SorbetCustomProviderSchema).max(SORBET_CREDENTIALS_MAX_COUNT),
    })
    .strict(),
  z
    .object({ type: z.literal('sorbet/providers-create'), provider: SorbetCustomProviderSchema })
    .strict(),
  z
    .object({ type: z.literal('sorbet/providers-update'), provider: SorbetCustomProviderSchema })
    .strict(),
  z.object({ type: z.literal('sorbet/providers-delete') }).strict(),
  z.object({ type: z.literal('sorbet/providers-refresh') }).strict(),
  z
    .object({
      type: z.literal('sorbet/models-list'),
      models: z.array(SorbetAvailableModelSchema).max(10_000),
    })
    .strict(),
]);

export type SorbetCustomProviderInput = z.infer<typeof SorbetCustomProviderInputSchema>;
export type SorbetCustomProviderEdit = z.infer<typeof SorbetCustomProviderEditSchema>;
export type SorbetCustomProvider = z.infer<typeof SorbetCustomProviderSchema>;
export type SorbetProvidersResult = z.infer<typeof SorbetProvidersResultSchema>;

/**
 * Sorbet's Host-wide Session defaults, mirrored from `@sorbetai/control`'s
 * `SorbetHostSettings`. Kept as an explicit zod contract (not a re-import) so
 * the wire shape is versioned here and does not track the package's schema
 * lib. All fields optional: a get returns whatever is set, an update merges.
 */
export const SorbetHostSettingsModelRefSchema = z
  .object({
    providerId: SorbetProviderIdSchema,
    modelId: z.string().trim().min(1).max(1024),
  })
  .strict();
export const SorbetHostSettingsNetworkSchema = z
  .object({
    mode: z.enum(['open', 'allowlist']).optional(),
    allowedDomains: z.array(z.string().trim().min(1).max(253)).max(1000).optional(),
    allowLocalBinding: z.boolean().optional(),
  })
  .strict();
export const SorbetHostSettingsSchema = z
  .object({
    sandboxMode: z.enum(['workspace-read', 'workspace-write', 'disabled']).optional(),
    permissionModeCeiling: z.enum(['ask', 'auto', 'full-access']).optional(),
    network: SorbetHostSettingsNetworkSchema.optional(),
    approvalReviewer: SorbetHostSettingsModelRefSchema.optional(),
    defaultChildModel: SorbetHostSettingsModelRefSchema.optional(),
    harnessFeedback: z.object({ enabled: z.boolean() }).strict().optional(),
  })
  .strict();
export type SorbetHostSettings = z.infer<typeof SorbetHostSettingsSchema>;

/**
 * Update patches admit `null` on the model references: the machine's merge
 * turns a null field into a deletion, restoring the built-in fallback (the
 * child model follows the main model again). Reads never carry null.
 */
export const SorbetHostSettingsUpdateSchema = SorbetHostSettingsSchema.extend({
  approvalReviewer: SorbetHostSettingsModelRefSchema.nullable().optional(),
  defaultChildModel: SorbetHostSettingsModelRefSchema.nullable().optional(),
}).strict();
export type SorbetHostSettingsUpdate = z.infer<typeof SorbetHostSettingsUpdateSchema>;
const SorbetHostSettingsGetParamsSchema = z
  .object({ includeHarnessFeedback: z.literal(true).optional() })
  .strict();

export const SorbetHostSettingsResultSchema = z.discriminatedUnion('type', [
  z
    .object({
      type: z.literal('sorbet/host-settings-get'),
      settings: SorbetHostSettingsSchema,
    })
    .strict(),
  z
    .object({
      type: z.literal('sorbet/host-settings-update'),
      settings: SorbetHostSettingsSchema,
    })
    .strict(),
]);
export type SorbetHostSettingsResult = z.infer<typeof SorbetHostSettingsResultSchema>;

/** Closed remote-management surface for a Sorbet daemon on a shared workspace. */
export const SorbetRemoteControlOperationSchema = z.discriminatedUnion('method', [
  z
    .object({
      method: z.literal('sorbet/credentials-list'),
      params: z.object({ configId: AgentConfigIdSchema.optional() }).strict(),
    })
    .strict(),
  z
    .object({
      method: z.literal('sorbet/credentials-logout'),
      params: z
        .object({ configId: AgentConfigIdSchema, providerId: SorbetProviderIdSchema })
        .strict(),
    })
    .strict(),
  z
    .object({
      method: z.literal('sorbet/providers-list'),
      params: z.object({ configId: AgentConfigIdSchema }).strict(),
    })
    .strict(),
  z
    .object({
      method: z.literal('sorbet/providers-create'),
      params: z
        .object({ configId: AgentConfigIdSchema, provider: SorbetCustomProviderInputSchema })
        .strict(),
    })
    .strict(),
  z
    .object({
      method: z.literal('sorbet/providers-update'),
      params: z
        .object({
          configId: AgentConfigIdSchema,
          providerId: SorbetProviderIdSchema,
          provider: SorbetCustomProviderEditSchema,
        })
        .strict(),
    })
    .strict(),
  z
    .object({
      method: z.literal('sorbet/providers-delete'),
      params: z
        .object({ configId: AgentConfigIdSchema, providerId: SorbetProviderIdSchema })
        .strict(),
    })
    .strict(),
  z
    .object({
      method: z.literal('sorbet/providers-refresh'),
      params: z
        .object({ configId: AgentConfigIdSchema, providerId: SorbetProviderIdSchema.optional() })
        .strict(),
    })
    .strict(),
  z
    .object({
      method: z.literal('sorbet/models-list'),
      params: z
        .object({ configId: AgentConfigIdSchema, providerId: SorbetProviderIdSchema.optional() })
        .strict(),
    })
    .strict(),
  z
    .object({
      method: z.literal('sorbet/host-settings-get'),
      params: SorbetHostSettingsGetParamsSchema,
    })
    .strict(),
  z
    .object({
      method: z.literal('sorbet/host-settings-update'),
      params: z.object({ patch: SorbetHostSettingsUpdateSchema }).strict(),
    })
    .strict(),
]);
export type SorbetRemoteControlOperation = z.infer<typeof SorbetRemoteControlOperationSchema>;
export const SorbetRemoteControlResultSchema = z.union([
  SorbetCredentialsResultSchema,
  SorbetProvidersResultSchema,
  SorbetHostSettingsResultSchema,
]);
export type SorbetRemoteControlResult = z.infer<typeof SorbetRemoteControlResultSchema>;

export const SorbetRemoteResultEnvelopeSchema = createRpcSecretEnvelopeV2Schema(524_288);

function createSealedControlResponseSchema<TType extends string, TEnvelope extends z.ZodTypeAny>(
  type: TType,
  resultEnvelope: TEnvelope
) {
  return z.discriminatedUnion('action', [
    z
      .object({
        type: z.literal(type),
        machineId: MachineIdSchema,
        success: z.literal(true),
        action: z.literal('prepare'),
        requestId: z.string().uuid(),
        runtimeNonce: z.string().uuid(),
        operationPublicKey: RpcSecretPublicKeyV2Schema,
        expiresAt: z.number().int().nonnegative(),
      })
      .strict(),
    z
      .object({
        type: z.literal(type),
        machineId: MachineIdSchema,
        success: z.literal(true),
        action: z.literal('execute'),
        requestId: z.string().uuid(),
        runtimeNonce: z.string().uuid(),
        resultEnvelope,
      })
      .strict(),
  ]);
}

export const SorbetRemoteControlResponseSchema = createSealedControlResponseSchema(
  'machine/sorbet-control_response',
  SorbetRemoteResultEnvelopeSchema
);
export type SorbetRemoteControlResponse = z.infer<typeof SorbetRemoteControlResponseSchema>;

export const MachineGitHostRemoteControlResponseSchema = createSealedControlResponseSchema(
  'machine/git-host-control_response',
  MachineGitHostResultSecretEnvelopeSchema
);
export type MachineGitHostRemoteControlResponse = z.infer<
  typeof MachineGitHostRemoteControlResponseSchema
>;

/**
 * Encrypted-workspace ACP interaction (`e2eeAcpInteraction` v2). Its secret keys and
 * envelopes are `rpc-secret` v2 only: an encrypted workspace refuses v1 on both sides.
 */
export const E2eeAcpInteractionParamsSchema = z.union([
  z
    .object({
      action: z.literal('start'),
      kind: z.literal('probe'),
      configId: AgentConfigIdSchema,
      force: z.boolean().optional(),
      responseKey: RpcSecretPublicKeyV2Schema,
    })
    .strict(),
  z
    .object({
      action: z.literal('start'),
      kind: z.literal('authenticate'),
      configId: AgentConfigIdSchema,
      methodId: z.string().trim().min(1).max(1024).optional(),
      responseKey: RpcSecretPublicKeyV2Schema,
    })
    .strict(),
  z
    .object({
      action: z.literal('activate'),
      interactionRequestId: z.string().regex(/^[0-9a-f]{32}$/),
    })
    .strict(),
  z
    .object({
      action: z.literal('poll'),
      interactionRequestId: z.string().regex(/^[0-9a-f]{32}$/),
      progressAck: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER).optional(),
    })
    .strict(),
  z
    .object({
      action: z.literal('submit'),
      interactionRequestId: z.string().regex(/^[0-9a-f]{32}$/),
      interactionId: z.string().trim().min(1).max(1024),
      inputEnvelope: RpcSecretEnvelopeV2Schema,
    })
    .strict(),
  z
    .object({
      action: z.literal('cancel'),
      interactionRequestId: z.string().regex(/^[0-9a-f]{32}$/),
    })
    .strict(),
]);

export const E2eeAcpInteractionResultSchema = z
  .object({
    type: z.literal('machine/acp-interaction'),
    interactionRequestId: z.string().regex(/^[0-9a-f]{32}$/),
    state: z.enum(['running', 'completed', 'cancelled', 'expired']),
    inputPublicKey: RpcSecretPublicKeyV2Schema.optional(),
    responseEnvelope: RpcSecretEnvelopeV2Schema.optional(),
  })
  .strict();

export const LocalMachineRpcRequestSchema = z.discriminatedUnion('method', [
  BaseLocalMachineRpcRequestSchema.extend({
    method: z.literal('plugin/session-create'),
    params: pluginSessionCreateParams,
  }),
  BaseLocalMachineRpcRequestSchema.extend({
    method: z.literal('plugin/control'),
    params: pluginControlParams,
  }),
  BaseLocalMachineRpcRequestSchema.extend({
    method: z.literal('plugin/catalog'),
    params: pluginCatalogParams,
  }),
  BaseLocalMachineRpcRequestSchema.extend({
    method: z.literal('plugin/query'),
    params: pluginInvocationParams,
  }),
  BaseLocalMachineRpcRequestSchema.extend({
    method: z.literal('plugin/mutate'),
    params: pluginInvocationParams,
  }),
  BaseLocalMachineRpcRequestSchema.extend({
    method: z.literal('plugin/attachment-search'),
    params: pluginInvocationParams,
  }),
  BaseLocalMachineRpcRequestSchema.extend({
    method: z.literal('plugin/attachment-resolve'),
    params: pluginInvocationParams,
  }),
  BaseLocalMachineRpcRequestSchema.extend({
    method: z.literal('machine/acp-interaction'),
    params: E2eeAcpInteractionParamsSchema,
  }).strict(),
  BaseLocalMachineRpcRequestSchema.extend({
    method: z.literal('machine/agent-config'),
    params: AgentConfigRpcParamsSchema,
  }).strict(),
  BaseLocalMachineRpcRequestSchema.extend({
    method: z.literal('sorbet/credentials-list'),
    params: z.object({ configId: AgentConfigIdSchema.optional() }).strict(),
  }).strict(),
  BaseLocalMachineRpcRequestSchema.extend({
    method: z.literal('sorbet/credentials-logout'),
    params: z
      .object({ configId: AgentConfigIdSchema, providerId: SorbetProviderIdSchema })
      .strict(),
  }).strict(),
  BaseLocalMachineRpcRequestSchema.extend({
    method: z.literal('sorbet/providers-list'),
    params: z.object({ configId: AgentConfigIdSchema }).strict(),
  }).strict(),
  BaseLocalMachineRpcRequestSchema.extend({
    method: z.literal('sorbet/providers-create'),
    params: z
      .object({ configId: AgentConfigIdSchema, provider: SorbetCustomProviderInputSchema })
      .strict(),
  }).strict(),
  BaseLocalMachineRpcRequestSchema.extend({
    method: z.literal('sorbet/providers-update'),
    params: z
      .object({
        configId: AgentConfigIdSchema,
        providerId: SorbetProviderIdSchema,
        provider: SorbetCustomProviderEditSchema,
      })
      .strict(),
  }).strict(),
  BaseLocalMachineRpcRequestSchema.extend({
    method: z.literal('sorbet/providers-delete'),
    params: z
      .object({ configId: AgentConfigIdSchema, providerId: SorbetProviderIdSchema })
      .strict(),
  }).strict(),
  BaseLocalMachineRpcRequestSchema.extend({
    method: z.literal('sorbet/providers-refresh'),
    params: z
      .object({ configId: AgentConfigIdSchema, providerId: SorbetProviderIdSchema.optional() })
      .strict(),
  }).strict(),
  BaseLocalMachineRpcRequestSchema.extend({
    method: z.literal('sorbet/models-list'),
    params: z
      .object({ configId: AgentConfigIdSchema, providerId: SorbetProviderIdSchema.optional() })
      .strict(),
  }).strict(),
  BaseLocalMachineRpcRequestSchema.extend({
    method: z.literal('sorbet/host-settings-get'),
    params: SorbetHostSettingsGetParamsSchema,
  }).strict(),
  BaseLocalMachineRpcRequestSchema.extend({
    method: z.literal('sorbet/host-settings-update'),
    params: z.object({ patch: SorbetHostSettingsUpdateSchema }).strict(),
  }).strict(),
  BaseLocalMachineRpcRequestSchema.extend({
    method: z.literal('machine/status'),
    params: z
      .object({
        includeDisk: z.literal(true).optional(),
        includeDaemonUpdate: z.literal(true).optional(),
      })
      .strict(),
  }).strict(),
  BaseLocalMachineRpcRequestSchema.extend({
    method: z.literal('machine/ping'),
    params: z.object({ requestId: z.string().trim().min(1) }).strict(),
  }).strict(),
  BaseLocalMachineRpcRequestSchema.extend({
    method: z.literal('machine/resolve-fork-claim'),
    params: z
      .object({
        envelopeHex: z.string().regex(/^(?:[0-9a-f]{2})+$/),
      })
      .strict(),
  }).strict(),
  BaseLocalMachineRpcRequestSchema.extend({
    method: z.literal('machine/list-fork-conflicts'),
    params: z.object({}).strict(),
  }).strict(),
  BaseLocalMachineRpcRequestSchema.extend({
    method: z.literal('machine/acp-binary-status'),
    params: z.object({ agentType: z.string().trim().min(1) }).strict(),
  }).strict(),
  BaseLocalMachineRpcRequestSchema.extend({
    method: z.literal('session/live-status'),
    params: z
      .object({
        sessionId: z.string().trim().min(1),
        includeActivity: z.literal(true).optional(),
      })
      .strict(),
  }).strict(),
  BaseLocalMachineRpcRequestSchema.extend({
    method: z.literal('file/download-chunk'),
    params: FileDownloadRequestSchema,
  }).strict(),

  BaseLocalMachineRpcRequestSchema.extend({
    method: z.literal('project/probe-local-member'),
    params: z
      .object({
        localProjectId: z.string().trim().min(1),
        requestedByUserId: z.string().trim().min(1).optional(),
      })
      .strict(),
  }).strict(),
  BaseLocalMachineRpcRequestSchema.extend({
    method: z.literal('local-project/git-state'),
    params: z
      .object({
        localProjectId: z.string().trim().min(1),
        requestedByUserId: z.string().trim().min(1),
      })
      .strict(),
  }).strict(),
  BaseLocalMachineRpcRequestSchema.extend({
    method: z.literal('local-project/list-branches'),
    params: z
      .object({
        localProjectId: z.string().trim().min(1),
        requestedByUserId: z.string().trim().min(1),
        query: z.string().max(256).optional(),
        limit: z.number().int().min(1).max(200).optional(),
        cursor: z.string().trim().min(1).max(512).optional(),
      })
      .strict(),
  }).strict(),
  BaseLocalMachineRpcRequestSchema.extend({
    method: z.literal('ios-simulator/agent-control'),
    params: z.object({ sessionId: SessionIdSchema, command: IosSimulatorCommandSchema }).strict(),
  }).strict(),
  BaseLocalMachineRpcRequestSchema.extend({
    method: z.literal('ios-simulator/control'),
    params: IosSimulatorRequestSchema,
  }).strict(),
  BaseLocalMachineRpcRequestSchema.extend({
    method: z.literal('android-emulator/agent-control'),
    params: z
      .object({ sessionId: SessionIdSchema, command: AndroidEmulatorCommandSchema })
      .strict(),
  }).strict(),
  BaseLocalMachineRpcRequestSchema.extend({
    method: z.literal('android-emulator/control'),
    params: AndroidEmulatorRequestSchema,
  }).strict(),
  BaseLocalMachineRpcRequestSchema.extend({
    method: z.literal('mcp/list-tools'),
    params: z
      .object({
        server: z.custom<WorkspaceMcpServerMeta>(isWorkspaceMcpServerMeta),
        requesterUserId: z.string().min(1).optional(),
      })
      .strict(),
  }).strict(),
  BaseLocalMachineRpcRequestSchema.extend({
    method: z.literal('mcp/authentication'),
    params: z.union([
      z
        .object({
          server: z.custom<WorkspaceMcpServerMeta>(isWorkspaceMcpServerMeta),
          requesterUserId: z.string().min(1),
          action: z.enum(['status', 'configure', 'authorize', 'cancel', 'signout']),
          authentication: McpLocalAuthenticationSchema.optional(),
          attemptId: z.string().max(128).optional(),
        })
        .strict(),
      /** `mcpLocalAuthentication` v2: finish a waiting attempt from the browser's final address. */
      z
        .object({
          server: z.custom<WorkspaceMcpServerMeta>(isWorkspaceMcpServerMeta),
          requesterUserId: z.string().min(1),
          action: z.literal('complete'),
          attemptId: z.string().min(1).max(128),
          /** The browser's final redirect URL, or only its query string. */
          callbackUrl: z.string().min(1).max(16_384),
        })
        .strict(),
    ]),
  }).strict(),
  BaseLocalMachineRpcRequestSchema.extend({
    method: z.literal('session/call-tool'),
    params: SessionToolCallSchema.extend({ sessionId: SessionIdSchema }).strict(),
  }).strict(),
  // A terminal command: no Session or Turn drives it, so the daemon admits
  // only its read-only tools and answers as the machine's own user.
  BaseLocalMachineRpcRequestSchema.extend({
    method: z.literal('cli/call-tool'),
    params: SessionToolCallSchema.strict(),
  }).strict(),
  BaseLocalMachineRpcRequestSchema.extend({
    method: z.literal('cli/command'),
    params: TerminalCommandSchema,
  }).strict(),
  BaseLocalMachineRpcRequestSchema.extend({
    method: z.literal('session/get-active-invocation-context'),
    params: z
      .object({
        sessionId: SessionIdSchema,
      })
      .strict(),
  }).strict(),
  BaseLocalMachineRpcRequestSchema.extend({
    method: z.literal('code-collab/get-file-index'),
    params: CodeCollabV2FileIndexRequestSchema,
  }).strict(),
  BaseLocalMachineRpcRequestSchema.extend({
    method: z.literal('code-collab/open-text'),
    params: CodeCollabV2OpenTextRequestSchema,
  }).strict(),
  BaseLocalMachineRpcRequestSchema.extend({
    method: z.literal('code-collab/refresh-text'),
    params: CodeCollabV2RefreshTextRequestSchema,
  }).strict(),
  BaseLocalMachineRpcRequestSchema.extend({
    method: z.literal('code-collab/save-text'),
    params: CodeCollabV2SaveTextRequestSchema,
  }).strict(),
  BaseLocalMachineRpcRequestSchema.extend({
    method: z.literal('code-collab/open-diff-manifest'),
    params: CodeCollabOpenDiffManifestRequestSchema,
  }).strict(),
  BaseLocalMachineRpcRequestSchema.extend({
    method: z.literal('code-collab/read-blob'),
    params: CodeCollabReadBlobRequestSchema,
  }).strict(),
  BaseLocalMachineRpcRequestSchema.extend({
    method: z.literal('code-collab/open-current-diff'),
    params: CodeCollabV2OpenCurrentDiffRequestSchema,
  }).strict(),
  BaseLocalMachineRpcRequestSchema.extend({
    method: z.literal('code-collab/open-all-changes-diff'),
    params: CodeCollabV2OpenAllChangesDiffRequestSchema,
  }).strict(),
  BaseLocalMachineRpcRequestSchema.extend({
    method: z.literal('code-collab/open-turn-diff'),
    params: CodeCollabV2OpenTurnDiffRequestSchema,
  }).strict(),
  BaseLocalMachineRpcRequestSchema.extend({
    method: z.literal('code-collab/init-directory'),
    params: CodeCollabV2InitDirectoryRequestSchema,
  }).strict(),
  BaseLocalMachineRpcRequestSchema.extend({
    method: z.literal('code-collab/search-files'),
    params: CodeCollabV2SearchFilesRequestSchema,
  }).strict(),
  BaseLocalMachineRpcRequestSchema.extend({
    method: z.literal('code-collab/list-dir'),
    params: CodeCollabV2ListDirRequestSchema,
  }).strict(),
  BaseLocalMachineRpcRequestSchema.extend({
    method: z.literal('code-collab/check-paths'),
    params: CodeCollabV2CheckPathsRequestSchema,
  }).strict(),
  BaseLocalMachineRpcRequestSchema.extend({
    method: z.literal('code-collab/lsp-definition'),
    params: z
      .object({
        rootId: SessionFileRootIdSchema.optional(),
        sessionId: z.string().trim().min(1),
        path: z.string().min(1),
        line: z.number().int().nonnegative().optional(),
        character: z.number().int().nonnegative().optional(),
      })
      .strict(),
  }).strict(),
  BaseLocalMachineRpcRequestSchema.extend({
    method: z.literal('code-collab/lsp-references'),
    params: z
      .object({
        rootId: SessionFileRootIdSchema.optional(),
        sessionId: z.string().trim().min(1),
        path: z.string().min(1),
        line: z.number().int().nonnegative().optional(),
        character: z.number().int().nonnegative().optional(),
      })
      .strict(),
  }).strict(),
  // File Preview v3 over the same-machine IPC path. Params travel in the clear
  // here because the socket never leaves the machine.
  BaseLocalMachineRpcRequestSchema.extend({
    method: z.literal('file/preview'),
    params: FilePreviewV3RequestSchema,
  }).strict(),
  BaseLocalMachineRpcRequestSchema.extend({
    method: z.literal('code-nav/query'),
    params: CodeNavQueryRequestSchema,
  }).strict(),
  // Electron's same-machine preview route. This method deliberately has no
  // Loro Streams counterpart: the desktop user may inspect any local file,
  // while remote requests retain File Preview v3's restricted-root policy.
  BaseLocalMachineRpcRequestSchema.extend({
    method: z.literal('file/resolve-local'),
    params: FilePreviewV3RequestSchema,
  }).strict(),
  // A Board's shared directory, listed by this machine's agent service: from
  // its own disk, or over the LAN from the machine that keeps it.
  BaseLocalMachineRpcRequestSchema.extend({
    method: z.literal('board/files-list'),
    params: BoardFileScopeSchema,
  }).strict(),
  BaseLocalMachineRpcRequestSchema.extend({
    method: z.literal('pa/ensure'),
    params: PaEnsureParamsSchema,
  }).strict(),
  BaseLocalMachineRpcRequestSchema.extend({
    method: z.literal('pa/line-tree'),
    params: PaLineTreeParamsSchema,
  }).strict(),
  BaseLocalMachineRpcRequestSchema.extend({
    method: z.literal('pa/line-expand'),
    params: PaLineExpandParamsSchema,
  }).strict(),
  BaseLocalMachineRpcRequestSchema.extend({
    method: z.literal('pa/line-pin'),
    params: PaLinePinParamsSchema,
  }).strict(),
  BaseLocalMachineRpcRequestSchema.extend({
    method: z.literal('pa/line-fold'),
    params: PaLineFoldParamsSchema,
  }).strict(),
  BaseLocalMachineRpcRequestSchema.extend({
    method: z.literal('pa/switch-host'),
    params: PaSwitchHostParamsSchema,
  }).strict(),
  BaseLocalMachineRpcRequestSchema.extend({
    method: z.literal('pa/flush-hold'),
    params: PaFlushHoldParamsSchema,
  }).strict(),
  BaseLocalMachineRpcRequestSchema.extend({
    method: z.literal('pa/update-settings'),
    params: PaUpdateSettingsParamsSchema,
  }).strict(),
  BaseLocalMachineRpcRequestSchema.extend({
    method: z.literal('pa/react'),
    params: PaReactParamsSchema,
  }).strict(),
  BaseLocalMachineRpcRequestSchema.extend({
    method: z.literal('pa/telegram-status'),
    params: PaTelegramStatusParamsSchema,
  }).strict(),
  BaseLocalMachineRpcRequestSchema.extend({
    method: z.literal('pa/telegram-configure'),
    params: PaTelegramConfigureParamsSchema,
  }).strict(),
  BaseLocalMachineRpcRequestSchema.extend({
    method: z.literal('session/cancel'),
    params: z
      .object({
        sessionId: SessionIdSchema,
        turnId: z.string().trim().min(1),
        cancelId: z.string().uuid().optional(),
        pauseInbox: z.boolean().optional(),
        subagentTaskId: z.string().trim().min(1).optional(),
      })
      .strict(),
  }).strict(),
  BaseLocalMachineRpcRequestSchema.extend({
    method: z.literal('session/fork'),
    params: SessionForkSpecSchema,
  }).strict(),
  BaseLocalMachineRpcRequestSchema.extend({
    method: z.literal('session/generate-title'),
    params: SessionGenerateTitleSpecSchema,
  }).strict(),
  BaseLocalMachineRpcRequestSchema.extend({
    method: z.literal('session/edit-and-resend'),
    params: SessionEditAndResendSpecSchema,
  }).strict(),
  BaseLocalMachineRpcRequestSchema.extend({
    method: z.literal('session/dispatch-turn'),
    params: z
      .object({
        sessionId: SessionIdSchema,
        userTurnId: z.string().trim().min(1),
        userId: z.string().trim().min(1),
        timestamp: z.string().trim().min(1),
        inputOrigin: z.enum(['human', 'agent']).optional(),
        // Opaque at the transport layer; the CLI normalizes it with
        // `normalizeSessionTurnInputConfig` before offering the turn, the same
        // guard the Loro Streams Machine RPC server applies.
        inputConfig: z.record(z.string(), z.unknown()),
      })
      .strict(),
  }).strict(),
  BaseLocalMachineRpcRequestSchema.extend({
    method: z.literal('session/steer'),
    params: z
      .object({
        sessionId: z.string().trim().min(1),
        expectedTurnId: z.string().trim().min(1),
        userTurnId: z.string().trim().min(1),
        userId: z.string().trim().min(1),
        timestamp: z.string().trim().min(1),
        inputConfig: z.record(z.string(), z.unknown()),
      })
      .strict(),
  }).strict(),
  BaseLocalMachineRpcRequestSchema.extend({
    method: z.literal('session/goal'),
    params: z
      .object({
        sessionId: SessionIdSchema,
        action: z.enum(SESSION_GOAL_ACTIONS),
        objective: z.string().trim().min(1).optional(),
        userId: z.string().trim().min(1),
      })
      .strict(),
  }).strict(),
  BaseLocalMachineRpcRequestSchema.extend({
    method: z.literal('session/preview-create'),
    params: SessionPreviewCreateRequestSchema.omit({
      type: true,
      machineId: true,
      workspaceId: true,
    }),
  }).strict(),
  BaseLocalMachineRpcRequestSchema.extend({
    method: z.literal('session/preview-revoke'),
    params: SessionPreviewRevokeRequestSchema.omit({
      type: true,
      machineId: true,
      workspaceId: true,
    }),
  }).strict(),
  BaseLocalMachineRpcRequestSchema.extend({
    method: z.literal('session/preview-status'),
    params: SessionPreviewStatusRequestSchema.omit({
      type: true,
      machineId: true,
      workspaceId: true,
    }),
  }).strict(),
  BaseLocalMachineRpcRequestSchema.extend({
    method: z.literal('session/preview-endpoint-acquire'),
    params: z
      .object({
        sessionId: z.string().trim().min(1),
        requestedByUserId: z.string().trim().min(1),
        target: PreviewTargetSchema,
      })
      .strict(),
  }).strict(),
  BaseLocalMachineRpcRequestSchema.extend({
    method: z.literal('session/preview-endpoint-release'),
    params: z
      .object({
        sessionId: z.string().trim().min(1),
        endpointId: z.string().trim().min(1),
      })
      .strict(),
  }).strict(),
  BaseLocalMachineRpcRequestSchema.extend({
    method: z.literal('session/terminate'),
    params: z
      .object({
        sessionId: z.string().trim().min(1),
      })
      .strict(),
  }).strict(),
  /**
   * A machine RPC request for another member of this workspace's LAN, which
   * the agent service of this machine carries over its direct connection to
   * that member instead of the hub. `request` is the envelope the hub would
   * carry; the target checks it as one read from its request stream.
   */
  BaseLocalMachineRpcRequestSchema.extend({
    method: z.literal('lan/rpc-forward'),
    params: z
      .object({
        targetMachineId: z.string().trim().min(1),
        request: z
          .record(z.string(), z.unknown())
          .refine(
            (value) =>
              new TextEncoder().encode(JSON.stringify(value)).byteLength <= 8 * 1024 * 1024,
            'The request exceeds 8 MiB'
          ),
      })
      .strict(),
  }).strict(),
  BaseLocalMachineRpcRequestSchema.extend({
    method: z.literal('machine/memory'),
    params: MemoryProviderRequestSchema,
  }).strict(),
  BaseLocalMachineRpcRequestSchema.extend({
    method: z.literal('machine/git-host-control'),
    params: MachineGitHostControlOperationSchema,
  }).strict(),
  BaseLocalMachineRpcRequestSchema.extend({
    method: z.literal('machine/pi-extensions'),
    params: z
      .object({
        configId: AgentConfigIdSchema.optional(),
      })
      .strict(),
  }).strict(),
  BaseLocalMachineRpcRequestSchema.extend({
    method: z.literal('machine/voice'),
    params: MachineVoiceRequestSchema,
  }).strict(),
  BaseLocalMachineRpcRequestSchema.extend({
    method: z.literal('session/withdraw-input'),
    params: z
      .object({
        sessionId: z.string().trim().min(1),
        userTurnId: z.string().trim().min(1),
        requesterSessionId: z.string().trim().min(1),
        userId: z.string().trim().min(1),
      })
      .strict(),
  }).strict(),
  BaseLocalMachineRpcRequestSchema.extend({
    method: z.literal('file/list-dir'),
    params: SessionDirectoryListRequestSchema,
  }).strict(),
  BaseLocalMachineRpcRequestSchema.extend({
    method: z.literal('local-project/control'),
    params: z.object({ request: LocalProjectControlRequestSchema }).strict(),
  }).strict(),
  BaseLocalMachineRpcRequestSchema.extend({
    method: z.literal('machine/acp-binary-install'),
    params: z.object({ agentType: z.string().trim().min(1) }).strict(),
  }).strict(),
  BaseLocalMachineRpcRequestSchema.extend({
    method: z.literal('machine/provider-rate-limits-refresh'),
    params: z.object({ configId: AgentConfigIdSchema }).strict(),
  }).strict(),
]);

export type LocalMachineRpcRequest = z.infer<typeof LocalMachineRpcRequestSchema>;
export type LocalMachineRpcRequestValidated = LocalMachineRpcRequest;

/**
 * What became of a request carried to another member: `sent` false when it
 * never reached the member, which leaves it to the hub; otherwise the
 * member's answers, as it would have written them to the hub.
 */
export const LanRpcForwardResultSchema = z
  .object({
    type: z.literal('lan/rpc-forward_response'),
    sent: z.boolean(),
    answers: z.array(z.unknown()),
    error: z.string().optional(),
  })
  .strict();
export type LanRpcForwardResult = z.infer<typeof LanRpcForwardResultSchema>;

export const ProjectProbeLocalMemberResultSchema = ProjectLocalMemberProbeSchema.extend({
  type: z.literal('project/probe-local-member'),
}).strict();

export type ProjectProbeLocalMemberResult = z.infer<typeof ProjectProbeLocalMemberResultSchema>;

export const LocalProjectListBranchesRpcResponseSchema = z.discriminatedUnion('success', [
  z
    .object({
      type: z.literal('local-project/list-branches_response'),
      machineId: z.string().trim().min(1),
      workspaceId: z.string().trim().min(1),
      localProjectId: z.string().trim().min(1),
      success: z.literal(true),
      result: LocalProjectBranchListResultSchema,
      observedAtMs: z.number().nonnegative(),
    })
    .strict(),
  z
    .object({
      type: z.literal('local-project/list-branches_response'),
      machineId: z.string().trim().min(1),
      workspaceId: z.string().trim().min(1),
      localProjectId: z.string().trim().min(1),
      success: z.literal(false),
      error: z.string().trim().min(1),
      message: z.string().trim().min(1).optional(),
    })
    .strict(),
]);

export type LocalProjectListBranchesRpcResponse = z.infer<
  typeof LocalProjectListBranchesRpcResponseSchema
>;

export const LocalProjectGitStateRpcResponseSchema = z.discriminatedUnion('success', [
  z
    .object({
      type: z.literal('local-project/git-state_response'),
      machineId: z.string().trim().min(1),
      workspaceId: z.string().trim().min(1),
      localProjectId: z.string().trim().min(1),
      success: z.literal(true),
      state: LocalProjectGitStateSchema,
      observedAtMs: z.number().nonnegative(),
    })
    .strict(),
  z
    .object({
      type: z.literal('local-project/git-state_response'),
      machineId: z.string().trim().min(1),
      workspaceId: z.string().trim().min(1),
      localProjectId: z.string().trim().min(1),
      success: z.literal(false),
      error: z.string().trim().min(1),
      message: z.string().trim().min(1).optional(),
    })
    .strict(),
]);

const SessionLiveStateSchema = z.enum(['idle', 'initializing', 'running', 'waiting', 'unknown']);

/**
 * What a busy Session is doing, read on demand by its owning daemon and never
 * published on presence. Sent only when the request asked with `includeActivity`.
 */
export const SessionLiveActivitySchema = z
  .object({
    turnStartedAt: z.number().finite().nonnegative().optional(),
    lastOutputAt: z.number().finite().nonnegative().optional(),
    currentAction: z.string().max(200).optional(),
    queuedInputs: z.number().int().nonnegative(),
  })
  .strict();
export type SessionLiveActivity = z.infer<typeof SessionLiveActivitySchema>;

/**
 * Best-effort withdrawal of a queued input that has not started. `withdrawn`
 * means the input was still pending and is now canceled; a dispatch racing the
 * withdrawal may still run it, which callers observe in the target history.
 */
export const SessionWithdrawInputResponseSchema = z
  .object({
    type: z.literal('session/withdraw-input_response'),
    sessionId: z.string().trim().min(1),
    userTurnId: z.string().trim().min(1),
    outcome: z.enum([
      'withdrawn',
      'already_withdrawn',
      'already_started',
      'not_found',
      'not_owner',
      'error',
    ]),
    error: z.string().optional(),
  })
  .strict();
export type SessionWithdrawInputResponse = z.infer<typeof SessionWithdrawInputResponseSchema>;

export const SessionLiveStatusResponseSchema = z.discriminatedUnion('success', [
  z
    .object({
      type: z.literal('session/live-status_response'),
      machineId: z.string().trim().min(1),
      sessionId: z.string().trim().min(1),
      success: z.literal(true),
      state: SessionLiveStateSchema,
      observedAtMs: z.number().finite().nonnegative(),
      reason: z.string().trim().min(1).optional(),
      activity: SessionLiveActivitySchema.optional(),
    })
    .strict(),
  z
    .object({
      type: z.literal('session/live-status_response'),
      machineId: z.string().trim().min(1),
      sessionId: z.string().trim().min(1),
      success: z.literal(false),
      state: z.literal('unknown'),
      error: z.string().trim().min(1),
    })
    .strict(),
]);
export type SessionLiveStatusResponse = z.infer<typeof SessionLiveStatusResponseSchema>;

export const LocalMachineRpcResultSchema = z.union([
  CodeNavQueryResponseSchema,
  LanRpcForwardResultSchema,
  BoardFileListSchema,
  PaEnsureResultSchema,
  PaLineTreeResultSchema,
  PaLineExpandResultSchema,
  PaLinePinResultSchema,
  PaLineFoldResultSchema,
  PaSwitchHostResultSchema,
  PaFlushHoldResultSchema,
  PaUpdateSettingsResultSchema,
  PaReactResultSchema,
  PaTelegramStatusResultSchema,
  PaTelegramConfigureResultSchema,
  // Before the looser session responses, which would strip its fields.
  MachineVoiceResponseSchema,
  AgentConfigRpcResultSchema,
  pluginRpcResultSchema,
  E2eeAcpInteractionResultSchema,
  SorbetProvidersResultSchema,
  SorbetHostSettingsResultSchema,
  MachineStatusResponseSchema,
  MachinePingResponseSchema,
  MachineAcpBinaryStatusResponseSchema,
  SessionLiveStatusResponseSchema,
  FileDownloadResponseSchema,
  ProjectProbeLocalMemberResultSchema,
  LocalProjectListBranchesRpcResponseSchema,
  MemoryProviderResponseSchema,
  MachineGitHostControlResultSchema,
  IosSimulatorResponseSchema,
  AndroidEmulatorResponseSchema,
  McpToolListResultSchema,
  McpAuthenticationResultSchema,
  SorbetCredentialsResultSchema,
  SessionToolResultSchema,
  TerminalCommandResultSchema,
  SessionActiveInvocationContextResultSchema,
  CodeCollabV2FileIndexSnapshotSchema,
  CodeCollabV2OpenTextOkSchema,
  CodeCollabV2RefreshTextResponseSchema,
  CodeCollabV2SaveTextResponseSchema,
  CodeCollabOpenDiffManifestResponseSchema,
  CodeCollabReadBlobResponseSchema,
  CodeCollabV2OpenCurrentDiffResponseSchema,
  CodeCollabV2OpenAllChangesDiffResponseSchema,
  CodeCollabV2OpenTurnDiffResponseSchema,
  CodeCollabV2InitDirectoryOkSchema,
  CodeCollabV2SearchFilesOkSchema,
  CodeCollabV2ListDirOkSchema,
  CodeCollabV2CheckPathsOkSchema,
  CodeCollabV2LspUnsupportedSchema,
  CodeCollabV2ErrorSchema,
  FilePreviewV3ResponseSchema,
  LocalFileResolutionSchema,
  SessionCancelResponseSchema,
  SessionDispatchTurnResponseSchema,
  SessionEditAndResendResponseSchema,
  SessionForkResponseSchema,
  SessionGenerateTitleResponseSchema,
  SessionPreviewEndpointAcquireResponseSchema,
  SessionPreviewEndpointReleaseResponseSchema,
  SessionSteerResponseSchema,
  SessionPreviewCreateResponseSchema,
  SessionPreviewRevokeResponseSchema,
  SessionPreviewStatusResponseSchema,
  SessionGoalResponseSchema,
  SessionTerminateResponseSchema,
  MachinePiExtensionsResponseSchema,
  SessionDirectoryListResponseSchema,
  LocalProjectGitStateRpcResponseSchema,
  LocalProjectControlResponseSchema,
  MachineAcpBinaryInstallResponseSchema,
  MachineProviderRateLimitsRefreshResponseSchema,
  SessionWithdrawInputResponseSchema,
  z
    .object({
      type: z.literal('machine/resolve-fork-claim'),
      outcome: z.enum(['resolved', 'already-resolved', 'not-found']),
      pendingOwnerConflicts: z.number().int().nonnegative(),
      resumed: z.boolean(),
    })
    .strict(),
  z
    .object({
      type: z.literal('machine/list-fork-conflicts'),
      workspaceId: z.string().min(1),
      genesis: z.string().regex(/^[0-9a-f]{64}$/),
      targetMachineDeviceId: z.string().regex(/^[0-9a-f]{64}$|^$/),
      conflicts: z.array(
        z
          .object({
            conflictSignerDeviceId: z.string().regex(/^[0-9a-f]{64}$/),
            conflictPosition: z.number().int().nonnegative(),
            localHead: z.string().regex(/^[0-9a-f]{64}$/),
            claimedHead: z.string().regex(/^[0-9a-f]{64}$/),
            recordedAt: z.number().int().nonnegative(),
          })
          .strict()
      ),
    })
    .strict(),
]);
export type SorbetCredentialsListRequest = Extract<
  LocalMachineRpcRequest,
  { method: 'sorbet/credentials-list' }
>;
export type SorbetCredentialsLogoutRequest = Extract<
  LocalMachineRpcRequest,
  { method: 'sorbet/credentials-logout' }
>;
export type SorbetCredentialsListResult = Extract<
  SorbetCredentialsResult,
  { type: 'sorbet/credentials-list' }
>;
export type SorbetCredentialsLogoutResult = Extract<
  SorbetCredentialsResult,
  { type: 'sorbet/credentials-logout' }
>;

export type LocalMachineRpcResult = z.infer<typeof LocalMachineRpcResultSchema>;

export const LocalMachineRpcResponseSchema = z.union([
  z
    .object({
      ok: z.literal(true),
      result: LocalMachineRpcResultSchema,
    })
    .strict(),
  z
    .object({
      ok: z.literal(false),
      error: z.string().trim().min(1),
      code: z
        .string()
        .regex(/^[A-Za-z0-9_-]{1,64}$/)
        .optional(),
      data: z.unknown().optional(),
    })
    .strict(),
]);
export type LocalMachineRpcResponse = z.infer<typeof LocalMachineRpcResponseSchema>;

export function safeParseLocalMachineRpcRequest(
  raw: string
):
  | { readonly success: true; readonly data: LocalMachineRpcRequestValidated }
  | { readonly success: false; readonly error: z.ZodError } {
  try {
    const parsed = JSON.parse(raw) as unknown;
    const result = LocalMachineRpcRequestSchema.safeParse(parsed);
    if (!result.success) {
      return { success: false, error: result.error };
    }
    return { success: true, data: result.data };
  } catch (error) {
    return {
      success: false,
      error:
        error instanceof z.ZodError
          ? error
          : new z.ZodError([
              {
                code: z.ZodIssueCode.custom,
                path: [],
                message: 'Invalid JSON',
              },
            ]),
    };
  }
}

export const LocalMachineRpcProxyRequestSchema = z
  .object({
    requesterUserId: z.string().trim().min(1),
    requesterMachineId: z.string().trim().min(1),
    deadlineAtMs: z.number().int().positive().optional(),
    request: LocalMachineRpcRequestSchema,
  })
  .strict();
export type LocalMachineRpcProxyRequest = z.input<typeof LocalMachineRpcProxyRequestSchema>;
export type LocalMachineRpcProxyRequestValidated = z.infer<
  typeof LocalMachineRpcProxyRequestSchema
>;

export function safeParseLocalMachineRpcProxyRequest(
  raw: string
):
  | { readonly success: true; readonly data: LocalMachineRpcProxyRequestValidated }
  | { readonly success: false; readonly error: z.ZodError } {
  try {
    const parsed = JSON.parse(raw) as unknown;
    const result = LocalMachineRpcProxyRequestSchema.safeParse(parsed);
    if (!result.success) {
      return { success: false, error: result.error };
    }
    return { success: true, data: result.data };
  } catch (error) {
    return {
      success: false,
      error:
        error instanceof z.ZodError
          ? error
          : new z.ZodError([
              {
                code: z.ZodIssueCode.custom,
                path: [],
                message: 'Invalid JSON',
              },
            ]),
    };
  }
}

export { FilePreviewV3ErrorSchema } from './file-preview';
