import { getAgentRoleTargets } from '@lody/shared';
// @vitest-environment jsdom
import { act, createElement, type ComponentProps } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createRoot, type Root } from 'react-dom/client';
import { getDefaultStore } from 'jotai';
import { agentConfigMetaCacheAtom } from '../src/atoms/doc-meta';
import {
  AGENT_ROLE_VERSION,
  type AgentConfigId,
  type AgentConfigMeta,
  type AgentRole,
  type AgentRoleId,
  type MachineId,
} from '@lody/shared';

// Simulate missing/offline presence independently of the known Agent catalog.
vi.mock('../src/hooks/use-online-machines', () => ({ useOnlineMachines: () => [] }));
import {
  DesktopMachineMenu,
  DesktopRunConfigMenu,
} from '../src/components/sessions/desktop-run-config-menu';
import { MobileSessionRunConfig } from '../src/components/mobile/mobile-session-run-config';
import type { ComposerAgentRoleItem } from '../src/lib/composer-agent-roles';
import { initI18n } from '../src/i18n';
import { Tooltip } from '@lody/ui/tooltip';
import {
  composerItemsOf,
  reportedAntigravityCapabilities,
  singleMachineRole,
} from './agent-role-fixture';
import { buildAcpSelectorOptions } from '../src/components/shared/acp-selector-options';
import {
  buildAgentRoleConfigPreferences,
  doesAgentRolePinPermissionMode,
  isComposerAgentRoleApplied,
} from '../src/lib/composer-agent-roles';
import { resolveAcpSessionConfigSelection } from '../src/lib/acp-session-config-selection';
import { resolvePermissionModeFace } from '../src/lib/permission-mode-face';

(
  globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

const machineId = 'machine-1' as MachineId;
const agentConfig: AgentConfigMeta = {
  id: 'config-1' as AgentConfigId,
  machineId,
  name: 'Codex Primary',
  description: undefined,
  cliType: 'builtin',
  agentType: 'codex',
  env: {},
};

const role: AgentRole = singleMachineRole({
  v: AGENT_ROLE_VERSION,
  id: 'role-1' as AgentRoleId,
  ownerUserId: 'user-1',
  visibility: 'private',
  name: 'Code Reviewer',
  emoji: '🔍',
  machineId,
  agentConfigId: agentConfig.id,
  runConfig: { modelId: 'gpt-5.5', modeId: 'read-only' },
  revision: 1,
  createdAt: 1,
  updatedAt: 1,
});

const roleItem: ComposerAgentRoleItem = { ...composerItemsOf(role)[0]!, agentConfig };

type MenuProps = ComponentProps<typeof DesktopRunConfigMenu>;

const baseProps: MenuProps = {
  agentSelection: { agentId: agentConfig.id, machineId },
  availableAgentConfigs: [agentConfig],
  showAgentNameInTrigger: true,
  modelOptions: [{ value: 'gpt-5.5', label: '5.5' }],
  selectedModelId: 'gpt-5.5',
  modeOptions: [
    { value: 'read-only', label: 'Read-only' },
    { value: 'agent', label: 'Agent' },
  ],
  selectedModeId: 'read-only',
  onAgentConfigChange: () => undefined,
  onModelChange: () => undefined,
  configOptionSelectors: [],
  configOptionValues: {},
  onConfigOptionChange: () => undefined,
};

describe('DesktopRunConfigMenu role face', () => {
  let root: Root | undefined;
  let container: HTMLDivElement | undefined;

  beforeEach(async () => {
    await initI18n('en');
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    getDefaultStore().set(agentConfigMetaCacheAtom, {});
    if (root) {
      await act(async () => {
        root?.unmount();
      });
      root = undefined;
    }
    container?.remove();
    container = undefined;
  });

  const render = async (props: Partial<MenuProps> = {}): Promise<HTMLDivElement> => {
    await act(async () => {
      root?.render(
        createElement(
          Tooltip.Provider,
          { delayDuration: 0 },
          createElement(DesktopRunConfigMenu, { ...baseProps, ...props })
        )
      );
    });
    return container as HTMLDivElement;
  };

  it('keeps the selected ACP model face while sending locks the menu', async () => {
    const props: Partial<MenuProps> = {
      modelOptions: [],
      selectedModelId: 'provider-default',
      configOptionSelectors: [
        {
          configId: 'model',
          category: 'model',
          label: 'Model',
          type: 'select',
          currentValue: 'provider-default',
          options: [
            { value: 'provider-default', label: 'Default model' },
            { value: 'selected-model', label: 'Selected model' },
          ],
        },
      ],
      configOptionValues: { model: 'selected-model' },
    };
    const view = await render(props);
    const face = view.querySelector('[data-run-config-trigger]')?.textContent;
    expect(face).toContain('Selected model');
    await render({ ...props, disabledReason: 'Configuration is locked while sending' });
    const trigger = view.querySelector<HTMLButtonElement>('[data-run-config-trigger]');
    expect(trigger?.textContent).toBe(face);
    expect(trigger?.getAttribute('aria-disabled')).toBe('true');
    await act(async () => {
      trigger?.click();
    });
    expect(document.querySelector('[role="menu"]')).toBeNull();
  });

  it('shows speed tiers on the face as glyphs only and keeps their names in the menu', async () => {
    const speedSelector = {
      configId: 'fast-mode',
      category: 'other',
      label: 'Speed',
      type: 'select' as const,
      currentValue: 'off',
      options: [
        { value: 'off', label: 'Standard' },
        { value: 'fast', label: 'Fast' },
        { value: 'ultrafast', label: 'Ultrafast' },
      ],
    };
    const speedGlyph = async (value: string) => {
      const view = await render({
        configOptionSelectors: [speedSelector],
        configOptionValues: { 'fast-mode': value },
      });
      const trigger = view.querySelector<HTMLButtonElement>('[data-run-config-trigger]')!;
      return { trigger, glyph: trigger.querySelector('[role="img"]') };
    };

    const fast = await speedGlyph('fast');
    expect(fast.glyph?.getAttribute('aria-label')).toBe('Fast');
    expect(fast.trigger.textContent).not.toContain('Fast');
    const fastMarkup = fast.glyph?.outerHTML;

    const ultra = await speedGlyph('ultrafast');
    expect(ultra.glyph?.getAttribute('aria-label')).toBe('Ultrafast');
    expect(ultra.trigger.textContent).not.toContain('Ultrafast');
    expect(ultra.glyph?.outerHTML).not.toBe(fastMarkup);

    expect((await speedGlyph('off')).glyph).toBeNull();

    await speedGlyph('ultrafast');
    await act(async () => {
      ultra.trigger.click();
    });
    expect(document.querySelector('[role="menu"]')?.textContent).toContain('Ultrafast');
  });

  it('keeps Role identity and pinned values on the locked face', async () => {
    const props = {
      agentRoles: {
        items: [roleItem],
        selectedInstanceId: roleItem.instance.id,
        onSelect: () => undefined,
      },
    };
    const view = await render(props);
    const face = view.textContent;
    await render({ ...props, disabledReason: 'Configuration is locked while sending' });
    expect(view.textContent).toBe(face);
    expect(view.querySelector('[data-run-config-trigger]')?.textContent).toContain('Code Reviewer');
  });

  it('keeps the mobile model face visible while disabling its configuration sheet', async () => {
    await act(async () => {
      root?.render(
        createElement(MobileSessionRunConfig, {
          ...baseProps,
          onModeChange: () => undefined,
          disabled: true,
        })
      );
    });
    const trigger = container?.querySelector<HTMLButtonElement>(
      'button[aria-label="Run configuration"]'
    );
    expect(trigger?.textContent).toContain('5.5');
    expect(trigger?.disabled).toBe(true);
    await act(async () => {
      trigger?.click();
    });
    expect(document.querySelector('[role="dialog"]')).toBeNull();
  });

  it('gives the footer to the Role alone when it pins non-warning settings', async () => {
    const view = await render({
      agentRoles: {
        items: [roleItem],
        selectedInstanceId: roleItem.instance.id,
        onSelect: () => undefined,
      },
    });
    const trigger = view.querySelector('button[aria-label="Run configuration"]');
    // The Role IS the whole run configuration, so it is the only thing on the footer.
    expect(trigger?.textContent).toContain('Code Reviewer');
    expect(trigger?.textContent).not.toContain('Codex Primary');
    expect(trigger?.textContent).not.toContain('5.5');
    // Non-warning model / reasoning / permission values stay inside the Role menu.
    expect(view.textContent).not.toContain('5.5');
    expect(view.textContent).not.toContain('Read-only');
  });

  it('keeps an inert warning badge beside the Role when it pins full access', async () => {
    const fullAccessRole = singleMachineRole({
      ...role,
      instances: [
        {
          ...getAgentRoleTargets(role)[0]!,
          runConfig: { modelId: 'gpt-5.5', modeId: 'agent-full-access' },
        },
      ],
    });
    const fullAccessItem = { ...composerItemsOf(fullAccessRole)[0]!, agentConfig };
    const view = await render({
      modeOptions: [
        ...baseProps.modeOptions!,
        { value: 'agent-full-access', label: 'Full access' },
      ],
      selectedModeId: 'agent-full-access',
      agentRoles: {
        items: [fullAccessItem],
        selectedInstanceId: fullAccessItem.instance.id,
        onSelect: () => undefined,
      },
    });
    const trigger = view.querySelector('button[aria-label="Run configuration"]');
    expect(trigger?.textContent).toContain('Code Reviewer');
    expect(trigger?.textContent).not.toContain('Full access');
    expect(view.textContent).not.toContain('5.5');
    expect(view.textContent).toContain('Full access');
    const warningFace = [...view.querySelectorAll('span')].find(
      (node) => node.textContent === 'Full access'
    );
    expect(warningFace?.closest('button')).toBeNull();
  });

  it('leaves permission out of the face when the Role does not pin it', async () => {
    const view = await render({
      modeOptions: [
        ...baseProps.modeOptions!,
        { value: 'agent-full-access', label: 'Full access' },
      ],
      selectedModeId: 'agent-full-access',
      agentRoles: {
        items: [
          {
            ...composerItemsOf(
              singleMachineRole({
                ...role,
                instances: [
                  { ...getAgentRoleTargets(role)[0]!, runConfig: { modelId: 'gpt-5.5' } },
                ],
              })
            )[0]!,
            agentConfig,
          },
        ],
        selectedInstanceId: roleItem.instance.id,
        onSelect: () => undefined,
      },
    });
    expect(view.textContent).not.toContain('Full access');
  });

  it('keeps a registry Antigravity YOLO Role on the button and shows only the inert YOLO warning beside it', async () => {
    const antigravityConfig: AgentConfigMeta = {
      id: 'config-antigravity' as AgentConfigId,
      machineId,
      name: 'Google Antigravity',
      description: undefined,
      cliType: 'registry',
      agentType: 'antigravity-acp',
      env: {},
    };
    const yoloRole = singleMachineRole({
      v: AGENT_ROLE_VERSION,
      id: 'role-yolo' as AgentRoleId,
      ownerUserId: 'user-1',
      visibility: 'private',
      name: 'Global Review',
      emoji: '🔍',
      machineId,
      agentConfigId: antigravityConfig.id,
      runConfig: {
        modeId: 'yolo',
        modelId: 'gemini-4-neon',
        configOptionValues: {
          mode: 'yolo',
          model: 'gemini-4-neon',
          thought_level: 'xhigh',
        },
      },
      revision: 1,
      createdAt: 1,
      updatedAt: 1,
    });
    const yoloItem = composerItemsOf(yoloRole, {
      machineId,
      agentConfigs: [antigravityConfig],
    })[0]!;
    const preferences = buildAgentRoleConfigPreferences(yoloItem.instance.runConfig, {
      cliType: antigravityConfig.cliType,
      capability: reportedAntigravityCapabilities,
    });
    const selectorOptions = buildAcpSelectorOptions({
      configId: antigravityConfig.id,
      cliType: antigravityConfig.cliType,
      agentType: antigravityConfig.agentType,
      selectedModeId: preferences.modeId,
      selectedModelId: preferences.modelId,
      configOptionValues: preferences.configOptionValues,
      machine: { acpCapabilities: { [antigravityConfig.id]: reportedAntigravityCapabilities } },
    });
    const resolved = resolveAcpSessionConfigSelection(
      { edits: { configOptions: {} }, preferences },
      selectorOptions,
      { cliType: antigravityConfig.cliType, agentType: antigravityConfig.agentType }
    );
    expect(
      isComposerAgentRoleApplied(yoloItem.instance, {
        agentSelection: { agentId: antigravityConfig.id, machineId },
        modeId: resolved.selectedModeId,
        modelId: resolved.selectedModelId,
        configOptionValues: resolved.configOptionValues,
        configOptionSelectors: resolved.configOptionSelectors,
      })
    ).toBe(true);
    const permissionFace = resolvePermissionModeFace({
      modeOptions: selectorOptions.modeOptions,
      selectedModeId: resolved.selectedModeId,
      configOptionSelectors: resolved.configOptionSelectors,
      configOptionValues: resolved.configOptionValues,
    });
    expect(doesAgentRolePinPermissionMode(yoloItem.instance.runConfig, permissionFace.source)).toBe(
      true
    );

    const view = await render({
      agentSelection: { agentId: antigravityConfig.id, machineId },
      availableAgentConfigs: [antigravityConfig],
      modelOptions: selectorOptions.modelOptions,
      selectedModelId: resolved.selectedModelId,
      modeOptions: selectorOptions.modeOptions,
      selectedModeId: resolved.selectedModeId,
      configOptionSelectors: resolved.configOptionSelectors,
      configOptionValues: resolved.configOptionValues,
      agentRoles: {
        items: [yoloItem],
        machine: {
          id: machineId,
          name: 'devnuc',
          acpCapabilities: { [antigravityConfig.id]: reportedAntigravityCapabilities },
        } as import('@lody/shared').MachineViewMeta,
        selectedInstanceId: yoloItem.instance.id,
        onSelect: () => undefined,
      },
    });
    const trigger = view.querySelector('button[aria-label="Run configuration"]');
    expect(trigger?.textContent).toContain('Global Review');
    expect(trigger?.textContent).not.toContain('Gemini 4 Neon');
    expect(trigger?.textContent).not.toContain('YOLO');
    expect(view.textContent).not.toContain('Gemini 4 Neon');
    expect(view.textContent).not.toContain('Extra');
    expect(view.textContent).toContain('YOLO');
    const yoloBadge = [...view.querySelectorAll('span')].find(
      (node) => node.textContent === 'YOLO'
    );
    expect(yoloBadge?.closest('button')).toBeNull();
  });

  const openMenu = async (view: HTMLElement) => {
    // Radix opens the menu on pointerdown, not click.
    await act(async () => {
      view
        .querySelector('button[aria-label="Run configuration"]')
        ?.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0 }));
      await new Promise((resolve) => setTimeout(resolve, 40));
    });
    return document.querySelector('[role="menu"]') as HTMLElement;
  };

  it('lets a blank tab switch Agents without online presence and keeps its machine scope', async () => {
    const second: AgentConfigMeta = {
      ...agentConfig,
      id: 'config-2' as AgentConfigId,
      name: 'Claude Secondary',
      agentType: 'claude',
    };
    const otherMachine: AgentConfigMeta = {
      ...agentConfig,
      id: 'config-other' as AgentConfigId,
      machineId: 'machine-other' as MachineId,
    };
    getDefaultStore().set(
      agentConfigMetaCacheAtom,
      Object.fromEntries([agentConfig, second, otherMachine].map((config) => [config.id, config]))
    );
    let chosen: MenuProps['agentSelection'] = baseProps.agentSelection;
    const view = await render({
      availableAgentConfigs: undefined,
      allowedMachineIds: [machineId],
      onAgentConfigChange: (selection) => {
        chosen = selection;
      },
    });
    await act(async () => {
      view
        .querySelector('button[aria-label="Run configuration"]')
        ?.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0 }));
    });
    await vi.waitFor(() => expect(document.querySelector('[role="menu"]')).not.toBeNull());
    const agent = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((element) =>
      element.textContent?.startsWith('Agent')
    );
    expect(agent?.getAttribute('aria-disabled')).not.toBe('true');
    await act(async () => {
      agent!.focus();
      agent!.dispatchEvent(
        new KeyboardEvent('keydown', {
          key: 'ArrowRight',
          code: 'ArrowRight',
          bubbles: true,
        })
      );
    });
    await vi.waitFor(() =>
      expect(document.querySelectorAll('[data-testid="chat-agent-option"]')).toHaveLength(2)
    );
    const target = document.querySelector<HTMLElement>(
      `[data-agent-config-id="${second.id}"][data-testid="chat-agent-option"]`
    );
    await act(async () => target!.click());
    expect(chosen).toEqual({ agentId: second.id, machineId });
    await render({
      availableAgentConfigs: undefined,
      allowedMachineIds: [machineId],
      agentSelection: chosen,
    });
    expect(
      view.querySelector<HTMLElement>('[data-run-config-trigger]')?.dataset.agentConfigId
    ).toBe(second.id);
  });

  it.each([
    { allowedMachineIds: [] as MachineId[], agentLockMode: 'unlocked' as const },
    { allowedMachineIds: [machineId], agentLockMode: 'locked' as const },
  ])(
    'keeps Agent selection locked for scope/lock $agentLockMode $allowedMachineIds',
    async (props) => {
      getDefaultStore().set(agentConfigMetaCacheAtom, { [agentConfig.id]: agentConfig });
      const view = await render({ ...props, availableAgentConfigs: undefined });
      await act(async () => {
        view
          .querySelector('button[aria-label="Run configuration"]')
          ?.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0 }));
      });
      await vi.waitFor(() => expect(document.querySelector('[role="menu"]')).not.toBeNull());
      const agent = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find(
        (element) => element.textContent?.startsWith('Agent')
      );
      expect(agent?.getAttribute('aria-disabled')).toBe('true');
      expect(document.querySelector('[data-testid="chat-agent-option"]')).toBeNull();
    }
  );

  it('binds same-name Agent options to the IDs used by their selection action', async () => {
    const second: AgentConfigMeta = {
      ...agentConfig,
      id: 'config-2' as AgentConfigId,
      machineId: 'machine-2' as MachineId,
    };
    let chosen: { agentId: AgentConfigId; machineId: MachineId } | undefined;
    const view = await render({
      availableAgentConfigs: [agentConfig, second],
      onAgentConfigChange: (selection) => {
        chosen = selection;
      },
    });
    await act(async () => {
      view
        .querySelector('button[aria-label="Run configuration"]')
        ?.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0 }));
    });
    await vi.waitFor(() => expect(document.querySelector('[role="menu"]')).not.toBeNull());
    const agent = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((element) =>
      element.textContent?.startsWith('Agent')
    );
    expect(agent).toBeDefined();
    await act(async () => {
      agent!.focus();
      agent!.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'ArrowRight', code: 'ArrowRight', bubbles: true })
      );
    });
    await vi.waitFor(() =>
      expect(document.querySelectorAll('[data-testid="chat-agent-option"]')).toHaveLength(2)
    );
    const options = [
      ...document.querySelectorAll<HTMLElement>('[data-testid="chat-agent-option"]'),
    ];
    expect(
      options.map((element) => [element.dataset.agentConfigId, element.dataset.machineId])
    ).toEqual([
      [agentConfig.id, agentConfig.machineId],
      [second.id, second.machineId],
    ]);
    const target = options.find((element) => element.dataset.agentConfigId === second.id)!;
    await act(async () => target.click());
    expect(chosen).toEqual({ agentId: second.id, machineId: second.machineId });
    await render({ availableAgentConfigs: [agentConfig, second], agentSelection: chosen });
    const actualSelection = view.querySelector<HTMLElement>('[data-run-config-trigger]');
    expect(actualSelection?.dataset.agentConfigId).toBe(second.id);
    expect(actualSelection?.dataset.machineId).toBe(second.machineId);
  });
});

describe('DesktopMachineMenu offline selection', () => {
  const longName = 'ubuntu-gpu-workstation-shanghai-02';
  let view: HTMLDivElement;
  let root: Root;

  beforeEach(async () => {
    await initI18n();
    view = document.createElement('div');
    document.body.append(view);
    root = createRoot(view);
  });

  afterEach(() => {
    act(() => root.unmount());
    view.remove();
  });

  const renderTrigger = (offline: boolean) => {
    act(() =>
      root.render(
        <DesktopMachineMenu
          value={machineId}
          selectedLabel={longName}
          offline={offline}
          options={[]}
          onChange={() => {}}
        />
      )
    );
    return view.querySelector<HTMLElement>('[data-testid="chat-machine-trigger"]');
  };

  it('keeps the offline mark outside the machine name that truncates', () => {
    const trigger = renderTrigger(true);
    const name = Array.from(trigger?.querySelectorAll('span') ?? []).find((element) =>
      element.textContent?.startsWith(longName)
    );

    expect(name?.textContent).toBe(longName);
    expect(trigger?.textContent).toContain('Offline');
  });

  it('shows no offline mark for an available machine', () => {
    expect(renderTrigger(false)?.textContent).not.toContain('Offline');
  });

  it('renders a joined cloud machine pill with clickable power/spec settings and no duplicate cloud icon', () => {
    let openedFor: MachineId | null = null;
    act(() =>
      root.render(
        <DesktopMachineMenu
          value={machineId}
          options={[
            {
              value: machineId,
              label: 'Lody Cloud Machine',
              cloud: { shape: 'b-16', region: 'us-east', displayState: 'awake' },
            },
          ]}
          onChange={() => {}}
          onOpenCloudMachineSettings={(id) => {
            openedFor = id;
          }}
        />
      )
    );

    const trigger = view.querySelector<HTMLElement>('[data-testid="chat-machine-trigger"]');
    const settingsBtn = view.querySelector<HTMLButtonElement>(
      '[data-testid="chat-cloud-machine-settings"]'
    );
    expect(trigger?.textContent).toContain('Lody Cloud Machine');
    expect(trigger?.textContent).not.toContain('16C · 32G');
    expect(settingsBtn?.textContent).toContain('16C · 32G');
    // Only the leading cloud icon should render inside the joined pill (no duplicate icon on the spec).
    expect(trigger?.querySelectorAll('svg').length).toBe(1);
    expect(settingsBtn?.querySelectorAll('svg').length).toBe(0);

    act(() => settingsBtn?.click());
    expect(openedFor).toBe(machineId);
  });

  it('renders inline cloud spec without settings button when onOpenCloudMachineSettings is omitted', () => {
    act(() =>
      root.render(
        <DesktopMachineMenu
          value={machineId}
          options={[
            {
              value: machineId,
              label: 'Lody Cloud Machine',
              cloud: { shape: 'm-8', region: 'us-east', displayState: 'awake' },
            },
          ]}
          onChange={() => {}}
        />
      )
    );

    const trigger = view.querySelector<HTMLElement>('[data-testid="chat-machine-trigger"]');
    expect(trigger?.textContent).toContain('Lody Cloud Machine');
    expect(trigger?.textContent).toContain('8C · 16G');
    expect(trigger?.querySelectorAll('svg').length).toBe(1);
    expect(view.querySelector('[data-testid="chat-cloud-machine-settings"]')).toBeNull();
  });
});
