import { bindAgentRoleTarget } from '@lody/shared';
import { getAgentRoleTargets } from '@lody/shared';
import { describe, expect, it } from 'vitest';
import { reconcileAgentRoleSchema } from '../src/lib/agent-role-schema-reconciliation';
import {
  AGENT_ROLE_VERSION,
  buildAgentRoleFormValue,
  buildAgentRoleFromForm,
  EMPTY_AGENT_ROLE_FORM_VALUE,
  validateAgentRoleForm,
  type AgentRoleFormInstance,
  type AgentRoleFormValue,
  type AcpCapabilityCacheEntry,
  type AgentConfigId,
  type AgentRole,
  type AgentRoleId,
  type AgentRoleInstanceId,
  type MachineId,
} from '@lody/shared';
import type { AcpSelectorOptions } from '../src/components/shared/acp-selector-options';
import {
  applyAgentRoleRunConfigDefaults,
  buildAgentRoleRunConfigSummary,
  prepareAgentRoleInstanceForSave,
  carryAgentRoleOptionsToModel,
  findAgentRoleRunConfigIssues,
  selectAuthorableAgentRoleConfigOptions,
} from '../src/lib/agent-role-form';
import { buildAcpSelectorOptions } from '../src/components/shared/acp-selector-options';
import {
  reportedAntigravityCapabilities,
  reportedClaudeCapabilities,
  singleMachineRole,
} from './agent-role-fixture';

const role = (overrides: Partial<AgentRole> = {}): AgentRole =>
  singleMachineRole({
    v: AGENT_ROLE_VERSION,
    id: 'role-1' as AgentRoleId,
    ownerUserId: 'user-1',
    visibility: 'private',
    name: 'Reviewer',
    machineId: 'machine-1' as MachineId,
    agentConfigId: 'config-1' as AgentConfigId,
    runConfig: { modelId: 'gpt-5.6' },
    revision: 1,
    createdAt: 10,
    updatedAt: 10,
    ...overrides,
  });

const formInstance = (overrides: Partial<AgentRoleFormInstance> = {}): AgentRoleFormInstance => ({
  id: 'instance-1' as AgentRoleInstanceId,
  alias: '',
  machineId: 'machine-1' as MachineId,
  agentConfigId: 'config-1' as AgentConfigId,
  modeId: null,
  modelId: 'gpt-5.6',
  configOptionValues: {},
  ...overrides,
});

const formValue = (
  overrides: Partial<AgentRoleFormValue> = {},
  instance: Partial<AgentRoleFormInstance> = {}
): AgentRoleFormValue => ({
  ...EMPTY_AGENT_ROLE_FORM_VALUE,
  name: 'Reviewer',
  instances: [formInstance(instance)],
  ...overrides,
});

const createId = () => 'new-role' as AgentRoleId;

/** config-1 and config-1b are one agent family; config-2 is another. */
const agentFamilyOf = (id: AgentConfigId) =>
  id.startsWith('config-1') ? { key: 'codex', name: 'Codex' } : { key: id, name: id };

describe('role description authoring', () => {
  it('caps newly saved descriptions at 140 Unicode code points', () => {
    const saved = buildAgentRoleFromForm(formValue({ description: '😀'.repeat(141) }), {
      ownerUserId: 'user-1',
      now: 20,
      createId,
    });
    expect(saved.description).toBe('😀'.repeat(140));
  });
});

describe('automatic role schema reconciliation', () => {
  // The fixture's one instance, on machine-1.
  const instanceId = 'role-1:machine-1' as AgentRoleInstanceId;
  const capability: AcpCapabilityCacheEntry = {
    cliType: 'builtin',
    agentType: 'codex',
    provenance: 'runtime',
    fetchedAt: 1,
    modes: [],
    models: [],
    configOptions: [
      {
        id: 'model',
        category: 'model',
        name: 'Model',
        type: 'select',
        currentValue: 'retired-model',
        options: [],
      },
      { id: 'plan_mode', name: 'Plan', type: 'boolean', currentValue: false },
      {
        id: 'effort',
        name: 'Effort',
        type: 'select',
        currentValue: 'high',
        options: [{ value: 'high', name: 'High' }],
      },
    ],
  };

  it('removes retired fields, migrates Plan and preserves model, permissions and invalid values', () => {
    const before = role({
      runConfig: {
        modelId: 'retired-model',
        modeId: 'strict',
        configOptionValues: {
          interaction_mode: 'code',
          collaboration_mode: 'plan',
          effort: 'invalid',
          _permission: 'ask',
          sandbox: 'read-only',
          future_removed: false,
        },
      },
    });
    const after = reconcileAgentRoleSchema(before, instanceId, capability);
    expect(after.runConfig).toEqual({
      modelId: 'retired-model',
      modeId: 'strict',
      configOptionValues: {
        effort: 'invalid',
        _permission: 'ask',
        sandbox: 'read-only',
        plan_mode: true,
      },
    });
    expect(before.runConfig.configOptionValues?.collaboration_mode).toBe('plan');
    expect(reconcileAgentRoleSchema(after, instanceId, capability)).toBe(after);
  });

  it('keeps an explicit new Plan value and leaves advertised legacy fields intact', () => {
    const before = role({
      runConfig: { configOptionValues: { plan_mode: false, collaboration_mode: 'plan' } },
    });
    expect(
      reconcileAgentRoleSchema(before, instanceId, capability).runConfig.configOptionValues
    ).toEqual({
      plan_mode: false,
    });
    expect(
      reconcileAgentRoleSchema(before, instanceId, {
        ...capability,
        configOptions: [
          ...capability.configOptions!,
          {
            id: 'collaboration_mode',
            name: 'Plan',
            type: 'select',
            currentValue: 'default',
            options: [],
          },
        ],
      })
    ).toBe(before);
  });

  it('does not infer removals from absent or provisional schemas', () => {
    const before = role({ runConfig: { configOptionValues: { unknown: 'keep' } } });
    expect(
      reconcileAgentRoleSchema(before, instanceId, { ...capability, configOptions: undefined })
    ).toBe(before);
    expect(
      reconcileAgentRoleSchema(before, instanceId, { ...capability, provenance: undefined })
    ).toBe(before);
    expect(
      reconcileAgentRoleSchema(before, instanceId, { ...capability, configOptions: [] }).runConfig
        .configOptionValues
    ).toEqual({});
  });

  it('preserves model-dependent options when the probe describes another model', () => {
    const before = role({
      runConfig: {
        modelId: 'another-model',
        configOptionValues: {
          model_specific: true,
          collaboration_mode: 'plan',
        },
      },
    });
    expect(reconcileAgentRoleSchema(before, instanceId, capability).runConfig).toEqual({
      modelId: 'another-model',
      configOptionValues: { model_specific: true, plan_mode: true },
    });
  });

  it('reconciles only the probed instance, even beside another on the same machine', () => {
    const stale = { configOptionValues: { future_removed: true } };
    const entry = (id: string, machineId: string) => ({
      id: id as AgentRoleInstanceId,
      machineId: machineId as MachineId,
      agentConfigId: `config-${id}` as AgentConfigId,
      runConfig: stale,
    });
    const before = singleMachineRole({
      ...role(),
      instances: [entry('a', 'machine-2'), entry('b', 'machine-1'), entry('c', 'machine-1')],
    });
    const after = reconcileAgentRoleSchema(before, 'b' as AgentRoleInstanceId, capability);
    expect(getAgentRoleTargets(after).map((item) => item.runConfig.configOptionValues)).toEqual([
      { future_removed: true },
      {},
      { future_removed: true },
    ]);
    // The mirror still follows the first instance, which was not probed.
    expect(after.machineId).toBe('machine-2');
    expect(after.runConfig).toEqual(stale);
    expect(reconcileAgentRoleSchema(before, 'gone' as AgentRoleInstanceId, capability)).toBe(
      before
    );
  });

  it('removes borrowed thought_level once observedModelConfigOptions proves the target model omits it', () => {
    const antigravityCapability: AcpCapabilityCacheEntry = {
      cliType: 'custom',
      agentType: 'antigravity-acp',
      provenance: 'runtime',
      fetchedAt: 2,
      modes: [{ id: 'agent', name: 'Agent' }],
      models: [
        { modelId: 'claude-opus-4-6-thinking', name: 'Claude Opus' },
        { modelId: 'gemini-orchestrator', name: 'Carbon' },
      ],
      configOptions: [
        {
          id: 'thought_level',
          category: 'thought_level',
          name: 'Thinking',
          type: 'select',
          currentValue: 'high',
          options: [{ value: 'high', name: 'High' }],
        },
      ],
      observedModelConfigOptions: {
        'gemini-orchestrator': [],
      },
    };
    const carbonRole = role({
      runConfig: {
        modeId: 'agent',
        modelId: 'gemini-orchestrator',
        configOptionValues: { thought_level: 'high' },
      },
    });
    expect(
      reconcileAgentRoleSchema(carbonRole, instanceId, antigravityCapability).runConfig
    ).toEqual({
      modeId: 'agent',
      modelId: 'gemini-orchestrator',
      configOptionValues: {},
    });

    const unrecordedRole = role({
      runConfig: {
        modeId: 'agent',
        modelId: 'unrecorded-model',
        configOptionValues: { thought_level: 'high' },
      },
    });
    expect(reconcileAgentRoleSchema(unrecordedRole, instanceId, antigravityCapability)).toBe(
      unrecordedRole
    );
  });

  it.each([
    [{ interaction_mode: 'plan' }, true],
    [{ interaction_mode: 'plan', collaboration_mode: 'default' }, false],
    [{ interaction_mode: 'plan', plan_mode: false }, false],
  ] as const)(
    'preserves legacy interaction Plan with explicit newer choices taking precedence: %j',
    (values, enabled) => {
      const before = role({ runConfig: { configOptionValues: values } });
      expect(
        reconcileAgentRoleSchema(before, instanceId, capability).runConfig.configOptionValues
      ).toEqual({
        plan_mode: enabled,
      });
    }
  );
});

const selectorOptions = (overrides: Partial<AcpSelectorOptions> = {}): AcpSelectorOptions => ({
  capabilityAuthority: 'authoritative',
  defaultModeId: 'default',
  defaultModelId: 'gpt-5.6',
  modeOptions: [{ value: 'default', label: 'Default' }],
  modelOptions: [{ value: 'gpt-5.6', label: 'GPT-5.6' }],
  configOptionSelectors: [
    {
      type: 'select',
      configId: 'thought_level',
      category: 'thought_level',
      label: 'Reasoning',
      currentValue: 'medium',
      options: [
        { value: 'medium', label: 'Medium' },
        { value: 'high', label: 'High' },
      ],
    },
    { type: 'boolean', configId: 'fast-mode', label: 'Fast', options: [], currentValue: false },
  ],
  modelReasoningEfforts: undefined,
  ...overrides,
});

describe('agent role form validation', () => {
  it('requires a name, an instance, and a machine and an agent on each', () => {
    expect(
      validateAgentRoleForm(EMPTY_AGENT_ROLE_FORM_VALUE, { accessibleRoles: [], agentFamilyOf })
    ).toEqual(['name_required', 'instance_required']);
    expect(validateAgentRoleForm(formValue(), { accessibleRoles: [], agentFamilyOf })).toEqual([]);
    const unfinished = formInstance({
      id: 'instance-2' as AgentRoleInstanceId,
      machineId: null,
      agentConfigId: null,
    });
    expect(
      validateAgentRoleForm(formValue({ instances: [formInstance(), unfinished] }), {
        accessibleRoles: [],
        agentFamilyOf,
      })
    ).toEqual(['machine_required', 'agent_config_required']);
  });

  it('allows one instance per group on a machine: a second of one agent needs an alias', () => {
    const validate = (...instances: AgentRoleFormInstance[]) =>
      validateAgentRoleForm(formValue({ instances }), { accessibleRoles: [], agentFamilyOf });
    const second = formInstance({ id: 'instance-2' as AgentRoleInstanceId });
    // Another agent on the same machine is another group.
    expect(
      validate(formInstance(), { ...second, agentConfigId: 'config-2' as AgentConfigId })
    ).toEqual([]);
    // Another config of the same family is the same group.
    expect(
      validate(formInstance(), { ...second, agentConfigId: 'config-1b' as AgentConfigId })
    ).toEqual(['group_taken']);
    expect(validate(formInstance(), { ...second, alias: 'Strict' })).toEqual([]);
    // One alias twice on a machine is one group too, whatever the case.
    expect(
      validate(
        { ...formInstance(), alias: 'Strict' },
        { ...second, agentConfigId: 'config-2' as AgentConfigId, alias: ' strict ' }
      )
    ).toEqual(['group_taken']);
    // The same agent on another machine is the same group, and allowed.
    expect(validate(formInstance(), { ...second, machineId: 'machine-2' as MachineId })).toEqual(
      []
    );
  });

  it('rejects a name with no mention token left in it', () => {
    expect(
      validateAgentRoleForm(formValue({ name: '  ---  ' }), { accessibleRoles: [], agentFamilyOf })
    ).toEqual(['name_required']);
  });

  it('rejects a name that collides on the derived mention token, but not its own', () => {
    const existing = role({ id: 'other' as AgentRoleId, name: 'Reviewer' });
    // "Code Reviewer" and "Code-Reviewer" would both complete as one token.
    expect(
      validateAgentRoleForm(formValue({ name: 'Reviewer' }), {
        accessibleRoles: [existing],
        agentFamilyOf,
      })
    ).toEqual(['name_taken']);
    expect(
      validateAgentRoleForm(formValue({ name: 'Reviewer' }), {
        accessibleRoles: [existing],
        agentFamilyOf,
        editingRoleId: 'other' as AgentRoleId,
      })
    ).toEqual([]);
  });
});

describe('building a role from the form', () => {
  it('saves current options, removes retired thinking, and reopens without compatibility warnings', () => {
    const existing = role({
      runConfig: {
        modelId: 'gpt-5.6',
        modeId: 'default',
        memory: { providerId: 'nowledge', memoryId: 'reviewer' },
        configOptionValues: { thinking: 'high', thought_level: 'high', 'fast-mode': false },
      },
      promptPrefix: 'Review carefully.',
    });
    const value = buildAgentRoleFormValue(existing);
    const capabilities = selectorOptions();
    const options = {
      existing,
      ownerUserId: 'user-1',
      now: 20,
      createId,
      selectorOptions: capabilities,
    };
    const prepared = {
      ...value,
      instances: value.instances.map((instance) =>
        prepareAgentRoleInstanceForSave(instance, capabilities)
      ),
    };
    const saved = buildAgentRoleFromForm(prepared, options);
    expect(saved.runConfig).toEqual({
      ...existing.runConfig,
      configOptionValues: { thought_level: 'high', 'fast-mode': false },
    });
    expect(saved.promptPrefix).toBe(existing.promptPrefix);
    expect(saved.revision).toBe(2);
    expect(saved.updatedAt).toBe(20);
    expect(findAgentRoleRunConfigIssues(saved.runConfig, capabilities)).toEqual([]);
    expect(value.instances[0]!.configOptionValues).toHaveProperty('thinking', 'high');
    expect(existing.runConfig.configOptionValues).toHaveProperty('thinking', 'high');
    expect(
      buildAgentRoleFromForm(buildAgentRoleFormValue(saved), { ...options, existing: saved })
    ).toBe(saved);
  });

  it('uses current option defaults for invalid values without replacing model or mode pins', () => {
    const saved = buildAgentRoleFromForm(
      formValue({
        instances: [
          prepareAgentRoleInstanceForSave(
            formInstance({
              modelId: 'retired-model',
              modeId: 'retired-mode',
              configOptionValues: { thought_level: 'ultra', 'fast-mode': 'true' },
            }),
            selectorOptions()
          ),
        ],
      }),
      { ownerUserId: 'user-1', now: 20, createId, selectorOptions: selectorOptions() }
    );
    expect(saved.runConfig).toEqual({
      modelId: 'retired-model',
      modeId: 'retired-mode',
      configOptionValues: { thought_level: 'medium', 'fast-mode': false },
    });
  });

  it('does not inject borrowed thought_level or fast-mode defaults when saving a role on another model', () => {
    const borrowedCapabilities = selectorOptions({
      modelConfigOptionsSource: 'borrowed',
      configOptionSelectors: [
        ...selectorOptions().configOptionSelectors,
        {
          type: 'select',
          configId: 'permission_mode',
          category: '_permission',
          label: 'Permission',
          currentValue: 'auto',
          options: [{ value: 'auto', label: 'Auto' }],
        },
      ],
    });
    const seeded = applyAgentRoleRunConfigDefaults(
      formInstance({ modelId: 'gemini-orchestrator', modeId: 'default', configOptionValues: {} }),
      borrowedCapabilities
    );
    expect(seeded.configOptionValues).toEqual({ permission_mode: 'auto' });

    const saved = buildAgentRoleFromForm(
      formValue(
        {},
        {
          modelId: 'gemini-orchestrator',
          modeId: 'default',
          configOptionValues: seeded.configOptionValues,
        }
      ),
      { ownerUserId: 'user-1', now: 20, createId }
    );
    expect(getAgentRoleTargets(saved)[0]?.runConfig).toEqual({
      modelId: 'gemini-orchestrator',
      modeId: 'default',
      configOptionValues: { permission_mode: 'auto' },
    });
  });

  it.each(['unavailable', 'provisional'] as const)(
    'preserves options when capabilities are %s',
    (capabilityAuthority) => {
      const existing = role({ runConfig: { configOptionValues: { thinking: 'high' } } });
      expect(
        buildAgentRoleFromForm(
          {
            ...buildAgentRoleFormValue(existing),
            instances: buildAgentRoleFormValue(existing).instances.map((instance) =>
              prepareAgentRoleInstanceForSave(instance, selectorOptions({ capabilityAuthority }))
            ),
          },
          {
            existing,
            ownerUserId: 'user-1',
            now: 20,
            createId,
            selectorOptions: selectorOptions({ capabilityAuthority }),
          }
        )
      ).toBe(existing);
    }
  );

  it('clears all retired options when the authoritative editor has no option controls', () => {
    const saved = buildAgentRoleFromForm(formValue({ configOptionValues: { thinking: 'high' } }), {
      ownerUserId: 'user-1',
      now: 20,
      createId,
      selectorOptions: selectorOptions({ configOptionSelectors: [] }),
    });
    expect(saved.runConfig.configOptionValues ?? {}).toEqual({});
  });

  it('creates a private role with revision 1', () => {
    const created = buildAgentRoleFromForm(formValue(), {
      ownerUserId: 'user-1',
      now: 100,
      createId,
    });
    expect(created).toMatchObject({
      id: 'new-role',
      ownerUserId: 'user-1',
      visibility: 'private',
      revision: 1,
      createdAt: 100,
      updatedAt: 100,
    });
  });

  it('refuses to store a secret-shaped option the surface somehow offered', () => {
    const created = buildAgentRoleFromForm(
      formValue({}, { configOptionValues: { thought_level: 'high', api_key: 'sk-live' } }),
      { ownerUserId: 'user-1', now: 100, createId }
    );
    expect(getAgentRoleTargets(created)[0]?.runConfig.configOptionValues).toEqual({
      thought_level: 'high',
    });
  });

  it('keeps every instance with its own memory, in order, and mirrors the first', () => {
    const memory = { providerId: 'nowledge-mem', memoryId: 'reviewer' };
    const created = buildAgentRoleFromForm(
      formValue({
        instances: [
          formInstance(),
          formInstance({
            id: 'instance-2' as AgentRoleInstanceId,
            alias: ' Strict ',
            agentConfigId: 'config-2' as AgentConfigId,
            modelId: 'opus',
            memory,
          }),
        ],
      }),
      { ownerUserId: 'user-1', now: 100, createId }
    );
    expect(
      getAgentRoleTargets(created).map((entry) => [
        entry.id,
        entry.alias,
        entry.machineId,
        entry.runConfig,
      ])
    ).toEqual([
      // No alias is stored as none, not as an empty string.
      ['instance-1', undefined, 'machine-1', { modelId: 'gpt-5.6' }],
      ['instance-2', 'Strict', 'machine-1', { modelId: 'opus', memory }],
    ]);
    expect(created).toMatchObject({
      machineId: 'machine-1',
      agentConfigId: 'config-1',
      runConfig: { modelId: 'gpt-5.6' },
    });
    // Reopening and saving without a change keeps the row as it is.
    expect(
      buildAgentRoleFromForm(buildAgentRoleFormValue(created), {
        existing: created,
        ownerUserId: 'user-1',
        now: 200,
        createId,
      })
    ).toBe(created);
  });

  it('keeps the original owner when someone else saves a shared role', () => {
    const existing = role({ ownerUserId: 'user-2', visibility: 'workspace' });
    const saved = buildAgentRoleFromForm(
      { ...buildAgentRoleFormValue(existing), name: 'Renamed' },
      { existing, ownerUserId: 'user-1', now: 200, createId }
    );
    expect(saved.ownerUserId).toBe('user-2');
  });

  it('shares and unshares through the same row', () => {
    const existing = role();
    const shared = buildAgentRoleFromForm(
      { ...buildAgentRoleFormValue(existing), shareWithWorkspace: true },
      { existing, ownerUserId: 'user-1', now: 200, createId }
    );
    expect(shared).toMatchObject({ id: existing.id, visibility: 'workspace', revision: 2 });

    const unshared = buildAgentRoleFromForm(
      { ...buildAgentRoleFormValue(shared), shareWithWorkspace: false },
      { existing: shared, ownerUserId: 'user-1', now: 300, createId }
    );
    expect(unshared).toMatchObject({ id: existing.id, visibility: 'private', revision: 3 });
  });
});

describe('run config defaults', () => {
  it('never overwrites a stored selection, so an incompatible one stays visible', () => {
    const stored = formInstance({
      modelId: 'retired-model',
      modeId: 'default',
      configOptionValues: { thought_level: 'ultra', 'fast-mode': true },
    });
    expect(applyAgentRoleRunConfigDefaults(stored, selectorOptions())).toBe(stored);
  });

  it('fills nothing while the agent capabilities are unknown', () => {
    const value = formInstance({ modelId: null });
    expect(
      applyAgentRoleRunConfigDefaults(
        value,
        selectorOptions({ capabilityAuthority: 'unavailable' })
      )
    ).toBe(value);
    expect(applyAgentRoleRunConfigDefaults(value, null)).toBe(value);
  });

  it('offers no default for a secret-shaped option, because it is never authorable', () => {
    const seeded = applyAgentRoleRunConfigDefaults(
      formInstance({ modelId: null }),
      selectorOptions({
        configOptionSelectors: [
          { type: 'select', configId: 'api_key', label: 'Key', currentValue: 'x', options: [] },
        ],
      })
    );
    expect(seeded.configOptionValues).toEqual({});
  });
});

describe('run config model switch', () => {
  it('keeps the values the new model still accepts and drops the rest', () => {
    const effort = (values: string[]) => ({
      type: 'select' as const,
      configId: 'effort',
      label: 'Effort',
      currentValue: values[0],
      options: values.map((value) => ({ value, label: value })),
    });
    const fast = { type: 'boolean' as const, configId: 'fast', label: 'Fast', options: [] };
    const outgoing = [effort(['high', 'xhigh']), fast];
    const incoming = [effort(['high'])];
    const values = { effort: 'high', permission_mode: 'acceptEdits', fast: true };

    expect(carryAgentRoleOptionsToModel(values, outgoing, incoming)).toEqual({
      effort: 'high',
      permission_mode: 'acceptEdits',
    });
    expect(
      carryAgentRoleOptionsToModel({ ...values, effort: 'xhigh' }, outgoing, incoming)
    ).not.toHaveProperty('effort');
  });
});

describe('run config compatibility', () => {
  it('reports every setting the agent no longer publishes', () => {
    expect(
      findAgentRoleRunConfigIssues(
        {
          modeId: 'retired-mode',
          modelId: 'retired-model',
          configOptionValues: { thought_level: 'ultra', legacy: 'x' },
        },
        selectorOptions()
      )
    ).toEqual([
      { kind: 'mode_unsupported', value: 'retired-mode' },
      { kind: 'model_unsupported', value: 'retired-model' },
      { kind: 'option_value_unsupported', configId: 'thought_level', value: 'ultra' },
      { kind: 'option_unsupported', configId: 'legacy' },
    ]);
  });

  it('does not report Fast pinned off for a model that has no Fast toggle', () => {
    // The pinned model's own controls, as the agent reports them: Fable has none.
    const fable = buildAcpSelectorOptions({
      cliType: 'builtin',
      agentType: 'claude',
      configId: 'config-1' as AgentConfigId,
      selectedModelId: 'claude-fable-5-1',
      machine: { acpCapabilities: { 'config-1': reportedClaudeCapabilities } },
    });
    const pins = (fast: boolean) => ({
      modeId: 'auto',
      modelId: 'claude-fable-5-1',
      configOptionValues: { effort: 'max', fast },
    });
    expect(findAgentRoleRunConfigIssues(pins(false), fable)).toEqual([]);
    // Fast pinned ON there is a setting the model cannot run.
    expect(findAgentRoleRunConfigIssues(pins(true), fable)).toEqual([
      { kind: 'option_unsupported', configId: 'fast' },
    ]);
  });

  it('will not call a stored selection compatible while capabilities are unknown', () => {
    const unavailable = selectorOptions({ capabilityAuthority: 'unavailable' });
    expect(findAgentRoleRunConfigIssues({ modelId: 'gpt-5.6' }, unavailable)).toEqual([
      { kind: 'capabilities_unknown' },
    ]);
    // Nothing pinned means nothing to be wrong about.
    expect(findAgentRoleRunConfigIssues({}, unavailable)).toEqual([]);
  });

  it('never offers a secret-shaped option as something to author', () => {
    expect(
      selectAuthorableAgentRoleConfigOptions([
        { configId: 'thought_level' },
        { configId: 'openai_api_key' },
      ])
    ).toEqual([{ configId: 'thought_level' }]);
  });

  it('validates, seeds, saves, and summarizes registry Antigravity YOLO Roles cleanly', () => {
    const agyOptions = buildAcpSelectorOptions({
      cliType: 'registry',
      agentType: 'antigravity-acp',
      configId: 'config-1' as AgentConfigId,
      configOptionValues: { mode: 'yolo', model: 'gemini-4-neon', thought_level: 'xhigh' },
      machine: { acpCapabilities: { 'config-1': reportedAntigravityCapabilities } },
    });
    const storedRunConfig = {
      modeId: 'yolo',
      modelId: 'gemini-4-neon',
      configOptionValues: { mode: 'yolo', model: 'gemini-4-neon', thought_level: 'xhigh' },
    };
    expect(findAgentRoleRunConfigIssues(storedRunConfig, agyOptions)).toEqual([]);
    expect(
      findAgentRoleRunConfigIssues(
        {
          modeId: 'yolo',
          modelId: 'gemini-4-neon',
          configOptionValues: { thought_level: 'xhigh' },
        },
        agyOptions
      )
    ).toEqual([]);
    // Retired pins are reported once rather than duplicated across top-level + configOption.
    expect(
      findAgentRoleRunConfigIssues(
        {
          modeId: 'retired-mode',
          modelId: 'retired-model',
          configOptionValues: { mode: 'retired-mode', model: 'retired-model' },
        },
        agyOptions
      )
    ).toEqual([
      { kind: 'mode_unsupported', value: 'retired-mode' },
      { kind: 'model_unsupported', value: 'retired-model' },
    ]);

    // Opening an MCP-authored Role (modeId/modelId only) in Settings keeps its pins in the selects.
    const seeded = applyAgentRoleRunConfigDefaults(
      formInstance({
        modeId: 'yolo',
        modelId: 'gemini-4-neon',
        configOptionValues: { thought_level: 'xhigh' },
      }),
      agyOptions
    );
    expect(seeded.configOptionValues).toEqual({
      thought_level: 'xhigh',
      model: 'gemini-4-neon',
      mode: 'yolo',
    });

    // Editing mode/model via configOptionValues syncs top-level modeId/modelId on Save.
    const saved = prepareAgentRoleInstanceForSave(
      formInstance({
        modeId: 'yolo',
        modelId: 'gemini-4-neon',
        configOptionValues: { mode: 'auto', model: 'gemini-4-carbon', thought_level: 'high' },
      }),
      agyOptions
    );
    expect(saved.modeId).toBe('auto');
    expect(saved.modelId).toBe('gemini-4-carbon');
    expect(saved.configOptionValues).toEqual({
      model: 'gemini-4-carbon',
      thought_level: 'high',
      mode: 'auto',
    });

    // Summary resolves capability labels and deduplicates mode/model.
    expect(buildAgentRoleRunConfigSummary(storedRunConfig, agyOptions)).toEqual([
      'Gemini 4 Neon',
      'Extra',
      'YOLO',
    ]);

    // Switching models preserves an already-retired config-option mode pin instead
    // of silently dropping it and letting defaults overwrite it.
    const nextModelOptions = buildAcpSelectorOptions({
      cliType: 'registry',
      agentType: 'antigravity-acp',
      configId: 'config-1' as AgentConfigId,
      configOptionValues: { mode: 'retired-mode', model: 'gemini-4-carbon', thought_level: 'high' },
      machine: { acpCapabilities: { 'config-1': reportedAntigravityCapabilities } },
    });
    const carried = carryAgentRoleOptionsToModel(
      { mode: 'retired-mode', model: 'gemini-4-carbon', thought_level: 'xhigh' },
      agyOptions.configOptionSelectors,
      nextModelOptions.configOptionSelectors
    );
    expect(carried).toEqual({
      mode: 'retired-mode',
      model: 'gemini-4-carbon',
      thought_level: 'xhigh',
    });
    const reseeded = applyAgentRoleRunConfigDefaults(
      formInstance({ modeId: null, modelId: null, configOptionValues: carried }),
      nextModelOptions
    );
    expect(reseeded.configOptionValues.mode).toBe('retired-mode');
    expect(
      findAgentRoleRunConfigIssues(
        { configOptionValues: reseeded.configOptionValues },
        nextModelOptions
      )
    ).toEqual([{ kind: 'mode_unsupported', value: 'retired-mode' }]);

    // Switching to a model that drops a previously valid permission value OR
    // renames the permission option id must preserve the pinned permission and
    // surface any incompatibility rather than silently resetting to `default`.
    const outgoingWithModelOnlyMode = [
      ...agyOptions.configOptionSelectors.filter((s) => s.configId !== 'mode'),
      {
        type: 'select' as const,
        configId: 'mode',
        category: 'mode',
        label: 'Mode',
        currentValue: 'default',
        options: [
          { value: 'default', label: 'Default' },
          { value: 'model-a-only', label: 'Model A Only' },
          { value: 'yolo', label: 'YOLO' },
        ],
      },
    ];
    const droppedValueCarried = carryAgentRoleOptionsToModel(
      { mode: 'model-a-only', model: 'gemini-4-carbon' },
      outgoingWithModelOnlyMode,
      nextModelOptions.configOptionSelectors
    );
    expect(droppedValueCarried.mode).toBe('model-a-only');
    expect(
      applyAgentRoleRunConfigDefaults(
        formInstance({ modeId: null, modelId: null, configOptionValues: droppedValueCarried }),
        nextModelOptions
      ).configOptionValues.mode
    ).toBe('model-a-only');

    const renamedIncomingSelectors = [
      ...nextModelOptions.configOptionSelectors.filter((s) => s.configId !== 'mode'),
      {
        type: 'select' as const,
        configId: 'access-policy',
        category: 'mode',
        label: 'Access Policy',
        currentValue: 'default',
        options: [
          { value: 'default', label: 'Default' },
          { value: 'yolo', label: 'YOLO' },
        ],
      },
    ];
    const renamedValidCarried = carryAgentRoleOptionsToModel(
      { mode: 'yolo', model: 'gemini-4-carbon' },
      outgoingWithModelOnlyMode,
      renamedIncomingSelectors
    );
    expect(renamedValidCarried).toEqual({
      'access-policy': 'yolo',
      model: 'gemini-4-carbon',
    });
    const renamedUnsupportedCarried = carryAgentRoleOptionsToModel(
      { mode: 'model-a-only', model: 'gemini-4-carbon' },
      outgoingWithModelOnlyMode,
      renamedIncomingSelectors
    );
    expect(renamedUnsupportedCarried).toEqual({
      'access-policy': 'model-a-only',
      model: 'gemini-4-carbon',
    });
    const renamedIncomingOptions = {
      ...nextModelOptions,
      configOptionSelectors: renamedIncomingSelectors,
    };
    expect(
      applyAgentRoleRunConfigDefaults(
        formInstance({
          modeId: null,
          modelId: null,
          configOptionValues: renamedUnsupportedCarried,
        }),
        renamedIncomingOptions
      ).configOptionValues['access-policy']
    ).toBe('model-a-only');
    expect(
      findAgentRoleRunConfigIssues(
        { configOptionValues: renamedUnsupportedCarried },
        renamedIncomingOptions
      )
    ).toEqual([{ kind: 'mode_unsupported', value: 'model-a-only' }]);

    // Dual-field conflict on registry follows canonical configOptionValues across
    // issues and summary (no split-brain with composer application).
    expect(
      findAgentRoleRunConfigIssues(
        {
          modeId: 'auto',
          modelId: 'gemini-4-neon',
          configOptionValues: { mode: 'yolo', model: 'gemini-4-neon', thought_level: 'xhigh' },
        },
        agyOptions
      )
    ).toEqual([]);
    expect(
      buildAgentRoleRunConfigSummary(
        {
          modeId: 'auto',
          modelId: 'gemini-4-neon',
          configOptionValues: { mode: 'yolo', model: 'gemini-4-neon', thought_level: 'xhigh' },
        },
        agyOptions
      )
    ).toEqual(['Gemini 4 Neon', 'Extra', 'YOLO']);
  });
});
