import * as stylex from '@stylexjs/stylex';
import { getAgentRoleTargets } from '@lody/shared';
import type { Meta, StoryObj } from '@storybook/react';
import { Provider, createStore } from 'jotai';
import { useMemo, useState } from 'react';
import { fn, userEvent, within } from 'storybook/test';
import { createLocalPlatformProvider, createStaticStore } from '@lody/platform';
import { PlatformContext } from '@lody/platform/react';
import {
  AGENT_ROLE_VERSION,
  withAgentRoleTargets,
  getAgentConfigRoomId,
  type AcpCapabilityCacheEntry,
  type AgentConfigId,
  type AgentConfigMeta,
  type AgentRole,
  type AgentRoleId,
  type AgentRoleInstanceId,
  type MachineId,
  type MachineViewMeta,
} from '@lody/shared';

import { agentConfigMetaCacheAtom } from '@/atoms/doc-meta';
import { ChatLandingView } from '@/components/chat/chat-landing-view';
import {
  DesktopMachineMenu,
  DesktopPermissionModeButton,
  DesktopRunConfigMenu,
} from '@/components/sessions/desktop-run-config-menu';
import { resolvePermissionModeFace } from '@/lib/permission-mode-face';
import { themeColors } from '../style/theme-colors.stylex';
import { themeRadius, themeSpace } from '../style/theme-scale.stylex';

const storyShell = stylex.create({
  backdrop: {
    display: 'flex',
    minHeight: '100dvh',
    alignItems: 'flex-end',
    backgroundColor: themeColors.background,
    padding: themeSpace[8],
  },
  bar: {
    marginBottom: themeSpace[6],
    display: 'flex',
    width: '100%',
    maxWidth: '48rem',
    alignItems: 'center',
    gap: themeSpace[2],
    borderRadius: themeRadius.xl,
    backgroundColor: 'hsl(var(--input) / 0.9)',
    paddingInline: themeSpace[4],
    paddingBlock: themeSpace[3],
  },
});
import {
  buildAcpSelectorOptions,
  type AcpConfigOptionSelector,
  type AcpConfigOptionValue,
} from '@/components/shared/acp-selector-options';
import type { AcpSessionSelectOption } from '@/components/shared/acp-session-select';
import {
  buildAgentRoleConfigPreferences,
  doesAgentRolePinPermissionMode,
  buildComposerAgentRoleItems,
  findComposerAgentRoleItem,
  isComposerAgentRoleApplied,
  pinComposerAgentRoleItemsToMachine,
  type ComposerAgentRoleItem,
} from '@/lib/composer-agent-roles';
import {
  buildAcpSessionConfigCandidates,
  resolveAcpSessionConfigSelection,
  type AcpSessionUserConfigEdits,
} from '@/lib/acp-session-config-selection';

const storyLayout = stylex.create({
  frame: {
    height: '100dvh',
  },
  row: {
    display: 'flex',
    'min-height': '100dvh',
    'align-items': 'flex-end',
    'background-color': 'hsl(var(--background) / 1)',
    padding: 'calc(var(--spacing) * 8)',
  },
  row2: {
    'margin-bottom': 'calc(var(--spacing) * 6)',
    display: 'flex',
    width: '100%',
    'max-width': '48rem',
    'align-items': 'center',
    gap: 'calc(var(--spacing) * 2)',
    'border-radius': 'var(--radius-xl)',
    'background-color': 'color-mix(in oklab, hsl(var(--input) / 1) 90%, transparent)',
    'padding-inline': 'calc(var(--spacing) * 4)',
    'padding-block': 'calc(var(--spacing) * 3)',
  },
});

/**
 * The desktop composer's run-config dropdown. A Role row sits above the
 * individual settings and opens the roles available in this scope; the footer
 * names a Role only while every value it pins is still what will run.
 */
const machineId = 'machine-storybook' as MachineId;
const codexId = 'agent-codex' as AgentConfigId;
const claudeId = 'agent-claude' as AgentConfigId;

const codex: AgentConfigMeta = {
  id: codexId,
  machineId,
  name: 'Codex Primary',
  description: 'Codex on zx-macbook',
  cliType: 'builtin',
  agentType: 'codex',
  env: {},
};

const claude: AgentConfigMeta = {
  id: claudeId,
  machineId,
  name: 'Claude (Opus)',
  description: 'Claude Code',
  cliType: 'builtin',
  agentType: 'claude',
  env: {},
};

const agents: AgentConfigMeta[] = [codex, claude];

/** Another member's machine and its Codex, for entries that run elsewhere. */
const buildBoxId = 'machine-build-box' as MachineId;
const buildBoxCodex: AgentConfigMeta = {
  ...codex,
  id: 'agent-codex-build-box' as AgentConfigId,
  machineId: buildBoxId,
  name: 'Codex',
};

const recentRuns = [
  {
    id: 'recent-codex',
    agent: codex,
    modelLabel: '5.4',
    reasoningLabel: 'High',
    planOn: false,
    fastOn: false,
  },
  {
    id: 'recent-codex-mini',
    agent: codex,
    modelLabel: '5.4-mini',
    reasoningLabel: 'High',
    planOn: false,
    fastOn: false,
  },
  {
    id: 'recent-claude',
    agent: claude,
    modelLabel: 'Default',
    reasoningLabel: 'High',
    planOn: false,
    fastOn: false,
  },
];

const modelOptions: AcpSessionSelectOption[] = [
  { value: 'gpt-5.5', label: '5.5', description: 'Latest frontier Codex model' },
  { value: 'gpt-5.4', label: '5.4', description: 'Frontier Codex model' },
  { value: 'gpt-5.4-mini', label: '5.4-mini', description: 'Smaller, faster Codex model' },
];

/* What a provider with a large catalog publishes — the case the Model submenu's
   fuzzy search exists for. */
const manyModelOptions: AcpSessionSelectOption[] = [
  { value: 'gpt-5.5', label: '5.5', description: 'Latest frontier Codex model' },
  { value: 'gpt-5.5-codex', label: '5.5-codex', description: 'Tuned for coding' },
  { value: 'gpt-5.4', label: '5.4', description: 'Frontier Codex model' },
  { value: 'gpt-5.4-mini', label: '5.4-mini', description: 'Smaller, faster Codex model' },
  { value: 'gpt-5.3', label: '5.3', description: 'Previous frontier model' },
  { value: 'gpt-5.3-mini', label: '5.3-mini', description: 'Previous small model' },
  { value: 'o5-preview', label: 'o5-preview', description: 'Reasoning preview' },
  { value: 'o5-mini', label: 'o5-mini', description: 'Small reasoning model' },
  { value: 'o4', label: 'o4', description: 'Older reasoning model' },
  { value: 'gpt-4.1', label: '4.1', description: 'Legacy general model' },
];

const modeOptions: AcpSessionSelectOption[] = [
  {
    value: 'read-only',
    label: 'Read-only',
    description: 'Requires approval to edit files and run commands.',
  },
  { value: 'agent', label: 'Agent', description: 'Read and edit files, and run commands.' },
  {
    value: 'agent-full-access',
    label: 'Full access',
    description: 'Can edit files outside this workspace and run commands with network access.',
  },
];

const selectors: AcpConfigOptionSelector[] = [
  {
    type: 'select',
    configId: 'reasoning_effort',
    category: 'thought_level',
    label: 'Reasoning effort',
    currentValue: 'medium',
    options: [
      { value: 'low', label: 'Low' },
      { value: 'medium', label: 'Medium' },
      { value: 'high', label: 'High' },
    ],
  },
  {
    type: 'select',
    configId: 'collaboration_mode',
    category: 'collaboration_mode',
    label: 'Collaboration mode',
    currentValue: 'default',
    options: [
      { value: 'default', label: 'Default' },
      { value: 'plan', label: 'Plan' },
    ],
  },
  {
    type: 'select',
    configId: 'fast-mode',
    category: 'fast-mode',
    label: 'Fast mode',
    currentValue: 'off',
    options: [
      { value: 'off', label: 'Off' },
      { value: 'on', label: 'On' },
    ],
  },
];

const makeRole = (
  overrides: (Partial<AgentRole> & { instances?: import('@lody/shared').AgentRoleTarget[] }) &
    Pick<AgentRole, 'id' | 'name'>
): AgentRole => {
  const role: Omit<AgentRole, 'instances'> = {
    v: AGENT_ROLE_VERSION,
    ownerUserId: 'user-storybook',
    visibility: 'private',
    machineId,
    agentConfigId: codexId,
    runConfig: {},
    revision: 1,
    createdAt: 1,
    updatedAt: 1,
    ...overrides,
  };
  return withAgentRoleTargets(
    role,
    overrides.instances ?? [
      {
        id: `${role.id}:${role.machineId}` as AgentRoleInstanceId,
        machineId: role.machineId,
        agentConfigId: role.agentConfigId,
        runConfig: role.runConfig,
      },
    ]
  );
};

/** The composer's entries for a Role, built and titled as the composer builds them. */
const itemsOf = (
  role: AgentRole,
  availability: ComposerAgentRoleItem['availability']
): ComposerAgentRoleItem[] =>
  buildComposerAgentRoleItems({
    roles: [role],
    machineId,
    agentConfigs: [...agents, buildBoxCodex],
    resolveAvailability: () => availability,
    names: {
      machine: (id) => (id === buildBoxId ? 'Build box' : 'devnuc'),
      unknownAgent: 'Unknown agent',
    },
  });

const reviewer = makeRole({
  id: 'role-reviewer' as AgentRoleId,
  name: 'Code Reviewer',
  emoji: '🔍',
  promptPrefix:
    'Review the diff for correctness before style. Name the concrete failure scenario for every issue you raise.',
  runConfig: {
    modelId: 'gpt-5.5',
    modeId: 'read-only',
    configOptionValues: { reasoning_effort: 'high' },
  },
});
/** Two groups here (Claude Code, Codex), each one entry; Codex also runs on the build box. */
const uiStyle = makeRole({
  id: 'role-ui-style' as AgentRoleId,
  name: 'uiStyle',
  emoji: '🎨',
  instances: [
    {
      id: 'ui-style-claude' as AgentRoleInstanceId,
      machineId,
      agentConfigId: claudeId,
      runConfig: { modelId: 'gpt-5.4', configOptionValues: { reasoning_effort: 'medium' } },
    },
    {
      id: 'ui-style-codex' as AgentRoleInstanceId,
      machineId,
      agentConfigId: codexId,
      runConfig: { modelId: 'gpt-5.5', configOptionValues: { reasoning_effort: 'high' } },
    },
    {
      id: 'ui-style-codex-build-box' as AgentRoleInstanceId,
      machineId: buildBoxId,
      agentConfigId: buildBoxCodex.id,
      runConfig: { modelId: 'gpt-5.5' },
    },
  ],
});
/** Only on the build box: listed after this machine's entries, with the machine named. */
const vision = makeRole({
  id: 'role-vision' as AgentRoleId,
  name: 'visionAgent',
  emoji: '👁️',
  instances: [
    {
      id: 'vision-build-box' as AgentRoleInstanceId,
      machineId: buildBoxId,
      agentConfigId: buildBoxCodex.id,
      runConfig: { modelId: 'gpt-5.5' },
    },
  ],
});

const roleItems: ComposerAgentRoleItem[] = [
  ...itemsOf(reviewer, { kind: 'available' }),
  ...itemsOf(
    makeRole({
      id: 'role-docs' as AgentRoleId,
      name: 'Docs Writer',
      emoji: '📝',
      visibility: 'workspace',
      agentConfigId: claudeId,
      promptPrefix: 'Write for someone who has never seen this codebase.',
      runConfig: { modelId: 'gpt-5.4', configOptionValues: { reasoning_effort: 'medium' } },
    }),
    { kind: 'available' }
  ),
  ...itemsOf(uiStyle, { kind: 'available' }),
  ...itemsOf(
    makeRole({
      id: 'role-triage' as AgentRoleId,
      name: 'Bug Triage',
      emoji: '🐛',
      runConfig: {
        modelId: 'gpt-5.4-mini',
        configOptionValues: { reasoning_effort: 'low', collaboration_mode: 'plan' },
      },
    }),
    { kind: 'available' }
  ),
  // Listed, disabled, and stating its reason: an instance never re-points at
  // whichever agent config happens to be available.
  ...itemsOf(
    makeRole({
      id: 'role-gone' as AgentRoleId,
      name: 'Retired Reviewer',
      emoji: '🗑️',
      agentConfigId: 'agent-removed' as AgentConfigId,
      runConfig: { modelId: 'gpt-5.1-codex' },
    }),
    { kind: 'unavailable', reason: 'agent_config_missing' }
  ),
  ...itemsOf(vision, { kind: 'available' }),
];

const manyRoleItems: ComposerAgentRoleItem[] = [
  ...roleItems,
  ...Array.from({ length: 12 }, (_, index) =>
    itemsOf(
      makeRole({
        id: `role-extra-${index}` as AgentRoleId,
        name: `Workspace role ${index + 1}`,
        emoji: '🧩',
        promptPrefix:
          'Inspect the request and repository context, explain any important constraints, ' +
          'then make a focused change and verify the observable result. '.repeat(3),
        runConfig: { modelId: 'gpt-5.4' },
      }),
      { kind: 'available' }
    )
  ).flat(),
];

/* The menu calls `useOnlineMachines`, so it needs a platform in context. A
   local provider keeps the story offline; the agent pool is passed explicitly
   through `availableAgentConfigs` so it does not depend on machine presence. */
const storyPlatform = createLocalPlatformProvider({
  session: createStaticStore({
    status: 'authenticated',
    user: { id: 'user-storybook-roles', name: 'Zixuan' },
  }),
  workspaces: createStaticStore({
    status: 'ready',
    workspaces: [
      { id: 'workspace-storybook', name: 'Storybook Workspace', slug: null, role: 'owner' },
    ],
    activeWorkspaceId: 'workspace-storybook',
  }),
});

/**
 * Mirrors the landing composer: picking a Role sets the agent and every value
 * it pins, and the Role stays named only while that is still what will run.
 */
function StoryShell({
  items,
  initialInstanceId = null,
  models = modelOptions,
  landing = false,
  existingSession = false,
}: {
  items: ReadonlyArray<ComposerAgentRoleItem>;
  initialInstanceId?: AgentRoleInstanceId | null;
  /** Overridden by the long-list story: what an agent provider may publish. */
  models?: AcpSessionSelectOption[];
  landing?: boolean;
  existingSession?: boolean;
}) {
  const store = useMemo(() => {
    const s = createStore();
    s.set(
      agentConfigMetaCacheAtom,
      Object.fromEntries(agents.map((agent) => [getAgentConfigRoomId(agent.id), agent]))
    );
    return s;
  }, []);

  const initialRole = findComposerAgentRoleItem(items, initialInstanceId)?.instance;
  const [agentSelection, setAgentSelection] = useState(() =>
    initialRole
      ? { agentId: initialRole.agentConfigId, machineId: initialRole.machineId }
      : { agentId: codexId, machineId }
  );
  const [model, setModel] = useState<string | null>(
    initialRole?.runConfig.modelId ?? models[0]?.value ?? null
  );
  const [mode, setMode] = useState<string | null>(
    initialRole?.runConfig.modeId ?? modeOptions[1]?.value ?? null
  );
  const [values, setValues] = useState<Record<string, AcpConfigOptionValue>>(() => ({
    ...Object.fromEntries(selectors.map((selector) => [selector.configId, selector.currentValue])),
    ...(initialRole?.runConfig.configOptionValues ?? {}),
  }));

  /* Mirrors production: leaving a Role clears the NAME, not the configuration,
     so a cleared Role stays cleared until something actually changes. */
  const [clearedInstanceId, setClearedInstanceId] = useState<AgentRoleInstanceId | null>(null);
  const [pickedInstanceId, setPickedInstanceId] = useState(initialInstanceId);
  // The picked instance while it still applies, else the first one that does.
  const applied = (item: ComposerAgentRoleItem) =>
    isComposerAgentRoleApplied(item.instance, {
      agentSelection,
      modeId: mode,
      modelId: model,
      configOptionValues: values,
      configOptionSelectors: selectors,
    });
  const picked = findComposerAgentRoleItem(items, pickedInstanceId);
  const matched = (picked && applied(picked) ? picked : items.find(applied))?.instance ?? null;
  const selected = matched && matched.id !== clearedInstanceId ? matched : null;
  const permissionPinnedByRole =
    selected != null &&
    doesAgentRolePinPermissionMode(
      selected.runConfig,
      resolvePermissionModeFace({
        modeOptions,
        selectedModeId: mode,
        configOptionSelectors: selectors,
        configOptionValues: values,
      }).source
    );

  const footer = (
    <>
      <DesktopRunConfigMenu
        agentSelection={agentSelection}
        availableAgentConfigs={agents}
        agentLockMode={existingSession ? 'locked' : 'unlocked'}
        showAgentNameInTrigger={!landing}
        onAgentConfigChange={setAgentSelection}
        modelOptions={models}
        selectedModelId={model}
        onModelChange={setModel}
        configOptionSelectors={selectors}
        configOptionValues={values}
        onConfigOptionChange={(configId, value) =>
          setValues((prev) => ({ ...prev, [configId]: value }))
        }
        modeOptions={modeOptions}
        selectedModeId={mode}
        recentRunConfigs={landing ? recentRuns : undefined}
        onRecentRunConfigSelect={landing ? fn() : undefined}
        agentRoles={{
          items,
          selectedInstanceId: selected?.id ?? null,
          onSelect: (instanceId) => {
            if (instanceId === null) {
              setClearedInstanceId(matched?.id ?? null);
              return;
            }
            setClearedInstanceId(null);
            const instance = findComposerAgentRoleItem(items, instanceId)?.instance;
            if (!instance) return;
            setPickedInstanceId(instance.id);
            setAgentSelection({
              agentId: instance.agentConfigId,
              machineId: instance.machineId,
            });
            setModel(instance.runConfig.modelId ?? null);
            setMode(instance.runConfig.modeId ?? null);
            setValues((prev) => ({ ...prev, ...(instance.runConfig.configOptionValues ?? {}) }));
          },
          onCreate: fn(),
          onEdit: existingSession ? undefined : fn(),
        }}
      />
      {/* Mirrors the composer footer: behind a Role that pins permission,
          this button is gone and the Role's face states the value. */}
      {permissionPinnedByRole ? null : (
        <DesktopPermissionModeButton
          modeOptions={modeOptions}
          selectedModeId={mode}
          onModeChange={setMode}
          configOptionSelectors={selectors}
          configOptionValues={values}
          onConfigOptionChange={(configId, value) =>
            setValues((prev) => ({ ...prev, [configId]: value }))
          }
        />
      )}
    </>
  );

  return (
    <PlatformContext.Provider value={storyPlatform}>
      <Provider store={store}>
        {landing ? (
          <div {...stylex.props(storyLayout.frame)}>
            <ChatLandingView
              tone="light"
              title="今天想做点什么？"
              promptValue=""
              onPromptChange={fn()}
              promptPlaceholder="按 / 使用命令，@ 添加提及。"
              onAttachmentAddClick={fn()}
              topSelector={
                <DesktopMachineMenu
                  value={machineId}
                  visibleLocalMachineId={machineId}
                  options={[{ value: machineId, label: 'Mac Studio' }]}
                  onChange={fn()}
                />
              }
              footerSelector={footer}
            />
          </div>
        ) : (
          <div {...stylex.props(storyLayout.row)}>
            <div {...stylex.props(storyLayout.row2)}>{footer}</div>
          </div>
        )}
      </Provider>
    </PlatformContext.Provider>
  );
}

const meta = {
  title: 'Sessions/ComposerRunConfigMenu',
  component: StoryShell,
  args: { items: roleItems },
  parameters: { layout: 'fullscreen' },
} satisfies Meta<typeof StoryShell>;

export default meta;
type Story = StoryObj<typeof meta>;

const openMenu = async (canvasElement: HTMLElement) => {
  const trigger = canvasElement.querySelector<HTMLButtonElement>('[data-run-config-trigger]');
  if (!trigger) throw new Error('Run configuration trigger is missing');
  await userEvent.click(trigger);
};

const openRoleSubmenu = async (canvasElement: HTMLElement) => {
  await openMenu(canvasElement);
  await userEvent.hover(
    await within(document.body).findByRole('menuitem', { name: /^(?:Role|角色)/ })
  );
};

/** The footer button while the composer is configured knob by knob. */
export const Closed: Story = {};

/** The Role row leads the menu, because a Role answers every row under it. */
export const Menu: Story = {
  play: async ({ canvasElement }) => {
    await openMenu(canvasElement);
  },
};

/** The Role submenu: recognise the Role on the left, read what it runs on the right. */
export const RoleSubmenu: Story = {
  play: async ({ canvasElement }) => {
    await openRoleSubmenu(canvasElement);
  },
};

/** The production landing view docks the composer at the bottom of the page. */
export const LandingRoleSubmenu: Story = {
  args: { landing: true },
  play: async ({ canvasElement }) => {
    await openRoleSubmenu(canvasElement);
  },
};

/** The list and the preview scroll separately when the machine has many Roles. */
export const LandingManyRoles: Story = {
  args: { landing: true, items: manyRoleItems },
  play: async ({ canvasElement }) => {
    await openRoleSubmenu(canvasElement);
  },
};

/** The empty Role row is a create action, not a submenu. */
export const LandingNoRoles: Story = {
  args: { landing: true, items: [] },
  play: async ({ canvasElement }) => {
    await openMenu(canvasElement);
  },
};

/** A selected Role changes the docked composer's face and may hide permission. */
export const LandingRoleSelected: Story = {
  args: { landing: true, initialInstanceId: getAgentRoleTargets(reviewer)[0]!.id },
  play: async ({ canvasElement }) => {
    await openRoleSubmenu(canvasElement);
  },
};

/**
 * Existing sessions keep their Agent: Roles for that binding can be picked, and
 * a Role on another machine is listed but cannot, since the session cannot move.
 */
export const ExistingSessionRoles: Story = {
  args: {
    existingSession: true,
    items: pinComposerAgentRoleItemsToMachine(
      roleItems.filter((item) => !item.local || item.instance.agentConfigId === codexId)
    ),
  },
  play: async ({ canvasElement }) => {
    await openRoleSubmenu(canvasElement);
  },
};

/**
 * A Role the composer currently IS: the footer names the Role alone, hiding
 * model/reasoning clutter and the standalone permission button.
 */
export const RoleSelected: Story = {
  args: { initialInstanceId: getAgentRoleTargets(reviewer)[0]!.id },
  play: async ({ canvasElement }) => {
    await openRoleSubmenu(canvasElement);
  },
};

/**
 * A Role that pins full access keeps only the inert amber shield badge beside
 * the Role button, because the standalone permission button is hidden.
 */
export const RoleWithWarningPermission: Story = {
  args: {
    items: [
      {
        ...roleItems[0]!,
        title: 'Autofix',
        role: { ...roleItems[0]!.role, name: 'Autofix', emoji: '\u{1F6E0}\u{FE0F}' },
        instance: {
          ...roleItems[0]!.instance,
          runConfig: { ...roleItems[0]!.instance.runConfig, modeId: 'agent-full-access' },
        },
      },
      ...roleItems.slice(1),
    ],
    initialInstanceId: getAgentRoleTargets(reviewer)[0]!.id,
  },
};

/**
 * A provider with a long model list: the Model submenu gains a fuzzy search row
 * that stays put while the options scroll under it. Type `54m` to see it narrow
 * to `5.4-mini` — a scroll is not a way to find one model among dozens.
 */
export const ModelSearch: Story = {
  args: { models: manyModelOptions },
  play: async ({ canvasElement }) => {
    await openMenu(canvasElement);
    await userEvent.hover(await within(document.body).findByText('Model'));
  },
};

/**
 * No Roles on this machine yet: the row's value IS the way to make one, seeded
 * with whatever the rows under it are set to right now.
 */
export const NoRolesYet: Story = {
  args: { items: [] },
  play: async ({ canvasElement }) => {
    await openMenu(canvasElement);
  },
};

const antigravityId = 'agent-antigravity' as AgentConfigId;
const antigravity: AgentConfigMeta = {
  id: antigravityId,
  machineId,
  name: 'Google Antigravity',
  description: 'Registry Antigravity ACP',
  cliType: 'registry',
  agentType: 'antigravity-acp',
  env: {},
};

const antigravityCapabilities = {
  cacheVersion: 11,
  cliType: 'registry',
  agentType: 'antigravity-acp',
  provenance: 'runtime',
  fetchedAt: 1,
  modes: [
    { id: 'default', name: 'Default' },
    { id: 'accept-edits', name: 'Accept edits' },
    { id: 'auto', name: 'Auto' },
    { id: 'plan', name: 'Plan' },
    { id: 'yolo', name: 'YOLO' },
  ],
  models: [
    { modelId: 'gemini-4-neon', name: 'Gemini 4 Neon' },
    { modelId: 'gemini-4-argon', name: 'Gemini 4 Argon' },
  ],
  configOptions: [
    {
      id: 'model',
      name: 'Model',
      category: 'model',
      type: 'select',
      currentValue: 'gemini-4-argon',
      options: [
        { value: 'gemini-4-neon', name: 'Gemini 4 Neon' },
        { value: 'gemini-4-argon', name: 'Gemini 4 Argon' },
      ],
    },
    {
      id: 'thought_level',
      name: 'Thinking Level',
      category: 'thought_level',
      type: 'select',
      currentValue: 'high',
      options: [
        { value: 'low', name: 'Low' },
        { value: 'medium', name: 'Medium' },
        { value: 'high', name: 'High' },
        { value: 'xhigh', name: 'Extra' },
      ],
    },
    {
      id: 'mode',
      name: 'Mode',
      category: 'mode',
      type: 'select',
      currentValue: 'default',
      options: [
        { value: 'default', name: 'Default' },
        { value: 'accept-edits', name: 'Accept edits' },
        { value: 'auto', name: 'Auto' },
        { value: 'plan', name: 'Plan' },
        { value: 'yolo', name: 'YOLO' },
      ],
    },
  ],
} as unknown as AcpCapabilityCacheEntry;

const antigravityMachine = {
  id: machineId,
  name: 'devnuc',
  acpCapabilities: { [antigravityId]: antigravityCapabilities },
} as unknown as MachineViewMeta;

const antigravityYoloRole = makeRole({
  id: 'role-antigravity-yolo' as AgentRoleId,
  name: 'Global Review',
  emoji: '🔍',
  agentConfigId: antigravityId,
  promptPrefix:
    'Review the full repository diff for architectural regressions, security boundaries, and missing tests.',
  runConfig: {
    modeId: 'yolo',
    modelId: 'gemini-4-neon',
    configOptionValues: {
      mode: 'yolo',
      model: 'gemini-4-neon',
      thought_level: 'xhigh',
    },
  },
});

const antigravityRoleItems: ComposerAgentRoleItem[] = buildComposerAgentRoleItems({
  roles: [antigravityYoloRole],
  machineId,
  agentConfigs: [antigravity],
  resolveAvailability: () => ({ kind: 'available' }),
  names: { machine: () => 'devnuc', unknownAgent: 'Unknown agent' },
});

function RegistryYoloStoryShell({
  initialInstanceId = null,
}: {
  initialInstanceId?: AgentRoleInstanceId | null;
}) {
  const store = useMemo(() => {
    const s = createStore();
    s.set(agentConfigMetaCacheAtom, {
      [getAgentConfigRoomId(antigravity.id)]: antigravity,
    });
    return s;
  }, []);

  const [pickedInstanceId, setPickedInstanceId] = useState<AgentRoleInstanceId | null>(
    initialInstanceId
  );
  const [edits, setEdits] = useState<AcpSessionUserConfigEdits>({ configOptions: {} });
  const pickedItem = findComposerAgentRoleItem(antigravityRoleItems, pickedInstanceId);
  const preferences = useMemo(
    () =>
      pickedItem
        ? buildAgentRoleConfigPreferences(pickedItem.instance.runConfig, {
            cliType: antigravity.cliType,
            capability: antigravityCapabilities,
          })
        : {},
    [pickedItem]
  );
  const inputs = { edits, preferences };
  const candidates = buildAcpSessionConfigCandidates(inputs);
  const selectorOptions = buildAcpSelectorOptions({
    configId: antigravity.id,
    cliType: antigravity.cliType,
    agentType: antigravity.agentType,
    selectedModeId: candidates.modeId,
    selectedModelId: candidates.modelId,
    configOptionValues: candidates.configOptionValues,
    machine: antigravityMachine,
  });
  const resolved = resolveAcpSessionConfigSelection(inputs, selectorOptions, {
    cliType: antigravity.cliType,
    agentType: antigravity.agentType,
  });
  const selected =
    pickedItem &&
    isComposerAgentRoleApplied(pickedItem.instance, {
      agentSelection: { agentId: antigravity.id, machineId },
      modeId: resolved.selectedModeId,
      modelId: resolved.selectedModelId,
      configOptionValues: resolved.configOptionValues,
      configOptionSelectors: resolved.configOptionSelectors,
    })
      ? pickedItem.instance
      : null;
  const permissionPinnedByRole =
    selected != null &&
    doesAgentRolePinPermissionMode(
      selected.runConfig,
      resolvePermissionModeFace({
        modeOptions: selectorOptions.modeOptions,
        selectedModeId: resolved.selectedModeId,
        configOptionSelectors: resolved.configOptionSelectors,
        configOptionValues: resolved.configOptionValues,
      }).source
    );

  return (
    <PlatformContext.Provider value={storyPlatform}>
      <Provider store={store}>
        <div {...stylex.props(storyShell.backdrop)}>
          <div {...stylex.props(storyShell.bar)}>
            <DesktopRunConfigMenu
              agentSelection={{ agentId: antigravity.id, machineId }}
              availableAgentConfigs={[antigravity]}
              showAgentNameInTrigger={false}
              onAgentConfigChange={fn()}
              modelOptions={selectorOptions.modelOptions}
              selectedModelId={resolved.selectedModelId}
              onModelChange={(value) => setEdits((prev) => ({ ...prev, model: { value } }))}
              configOptionSelectors={resolved.configOptionSelectors}
              configOptionValues={resolved.configOptionValues}
              onConfigOptionChange={(configId, value) =>
                setEdits((prev) => ({
                  ...prev,
                  configOptions: { ...prev.configOptions, [configId]: value },
                }))
              }
              modeOptions={selectorOptions.modeOptions}
              selectedModeId={resolved.selectedModeId}
              agentRoles={{
                items: antigravityRoleItems,
                machine: antigravityMachine,
                selectedInstanceId: selected?.id ?? null,
                onSelect: (instanceId) => {
                  setPickedInstanceId(instanceId);
                  setEdits({ configOptions: {} });
                },
                onCreate: fn(),
                onEdit: fn(),
              }}
            />
            {permissionPinnedByRole ? null : (
              <DesktopPermissionModeButton
                modeOptions={selectorOptions.modeOptions}
                selectedModeId={resolved.selectedModeId}
                onModeChange={(value) => setEdits((prev) => ({ ...prev, mode: { value } }))}
                configOptionSelectors={resolved.configOptionSelectors}
                configOptionValues={resolved.configOptionValues}
                onConfigOptionChange={(configId, value) =>
                  setEdits((prev) => ({
                    ...prev,
                    configOptions: { ...prev.configOptions, [configId]: value },
                  }))
                }
              />
            )}
          </div>
        </div>
      </Provider>
    </PlatformContext.Provider>
  );
}

/**
 * Registry Antigravity YOLO Role previewed in the Role submenu: resolves
 * config-option Model / Reasoning / Mode labels cleanly with no false
 * incompatible-settings banner and no duplicate Model row.
 */
export const RegistryYoloRoleSubmenu: Story = {
  render: () => <RegistryYoloStoryShell />,
  play: async ({ canvasElement }) => {
    await openRoleSubmenu(canvasElement);
  },
};

/**
 * Registry Antigravity YOLO Role selected on the composer footer: keeps the
 * Role name on the trigger, shows only the inert `⚠ YOLO` badge beside it
 * (hiding model/reasoning), and drops the standalone permission button.
 */
export const RegistryYoloRoleSelected: Story = {
  render: () => <RegistryYoloStoryShell initialInstanceId={antigravityRoleItems[0]!.instance.id} />,
};
