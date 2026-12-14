// @vitest-environment jsdom
import { act, type ComponentProps } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { createStore, Provider as JotaiProvider } from 'jotai';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import i18next, { type TFunction } from 'i18next';
import { initReactI18next } from 'react-i18next';
import en from '../../../locales/en.json';
import { ScheduledMessageTimeFields } from '../src/components/schedules/scheduled-message-time';
import { ScheduleForm } from '../src/components/schedules/schedule-view';
import { ScheduleMentionForm } from '../src/components/schedules/schedule-mention-form';
import {
  ACP_CAPABILITY_CACHE_VERSION,
  evaluateSchedule,
  getAcpCapabilityCacheKey,
  getServerNow,
  ScheduleAgentSchema,
  ScheduleDefinitionSchema,
  type AgentConfigMeta,
  type AgentRole,
  type BoardMeta,
  type MachineId,
  type MachineViewMeta,
  type ScheduleDocument,
  type ScheduleEditProposalMeta,
  type SessionId,
  type SessionMeta,
} from '@lody/shared';

import { ScheduleAgentControls } from '../src/components/schedules/schedule-agent-controls';
import { composerHandle } from './composer-test-utils';

const editProposalMocks = vi.hoisted(() => ({
  document: null as ScheduleDocument | null,
  ready: true,
  registryRows: [] as Array<{ scheduleId: string; ownerId: string; boardId?: string }>,
  machines: new Map<string, MachineViewMeta>(),
  localProjects: new Map<string, { machineId: string; project: { id: string; name: string } }>(),
  roles: [] as AgentRole[],
  rolesSynced: true,
  boards: [] as BoardMeta[],
  savedCalls: [] as Array<Record<string, unknown>>,
}));

vi.mock('../src/hooks/use-schedules', () => ({
  useScheduleDocument: () => ({
    document: editProposalMocks.document,
    ready: editProposalMocks.ready,
  }),
  useSchedules: () => ({ rows: editProposalMocks.registryRows, ready: true }),
}));
vi.mock('../src/hooks/use-visible-machine-metas', () => ({
  useVisibleMachineMetas: () => ({ machines: editProposalMocks.machines }),
}));
vi.mock('../src/hooks/use-visible-local-projects', () => ({
  useVisibleLocalProjects: () => ({ projects: editProposalMocks.localProjects }),
}));
vi.mock('../src/hooks/use-workspace-agent-roles', () => ({
  useWorkspaceAgentRoles: () => ({
    roles: editProposalMocks.roles,
    synced: editProposalMocks.rolesSynced,
  }),
}));
vi.mock('../src/hooks/use-workspace-catalog', () => ({
  useWorkspaceCatalog: () => ({ boards: editProposalMocks.boards, servers: [], loaded: true }),
}));
vi.mock('../src/hooks/use-resolved-workspace-scope', () => ({
  useResolvedWorkspaceScope: () => ({ enabled: true, workspaceId: 'ws-1' }),
}));
vi.mock('../src/components/schedules/schedule-navigation', () => ({
  useOpenSchedule: () => vi.fn(),
}));
vi.mock('@lody/shared/schedule-repository', () => ({
  ScheduleRepository: class {
    async read() {
      return editProposalMocks.document;
    }
    async save(args: Record<string, unknown>) {
      editProposalMocks.savedCalls.push(args);
    }
  },
}));

vi.mock('../src/components/mentions/mention-project-file-source', async (original) => ({
  ...(await original<object>()),
  useMentionProjectFiles: () => ({
    fileData: { entry: null, status: 'ready' },
    initializeLazyDirectory: async () => undefined,
    getKnownFileTokens: () => new Set<string>(),
  }),
}));
vi.mock('../src/components/mentions/mention-skill-source', async (original) => ({
  ...(await original<object>()),
  useMentionProjectSkills: () => ({
    skillState: { status: 'ready' },
    skillItems: [],
    knownSkillTokens: new Set<string>(),
  }),
}));
vi.mock('../src/components/mentions/mention-session-source', async (original) => ({
  ...(await original<object>()),
  useSessionMentionItems: () => [
    {
      sessionId: 'sess_review',
      title: 'Review changes',
      slug: 'review-changes',
      projectKey: 'chat',
      activityAt: 1,
    },
  ],
}));
vi.mock('../src/components/mentions/mention-agent-role-source', async (original) => ({
  ...(await original<object>()),
  useAgentRoleMentionItems: () => [],
}));

// Exercise the schedule adapter with the composer's typed change contract.
vi.mock('../src/components/sessions/desktop-run-config-menu', () => ({
  DesktopRunConfigMenu: ({
    onModelChange,
    onConfigOptionChange,
  }: {
    onModelChange?: (modelId: string) => void;
    onConfigOptionChange: (id: string, value: string | boolean) => void;
  }) => (
    <>
      <button onClick={() => onConfigOptionChange('plan_mode', false)}>Plan off</button>
      <button onClick={() => onConfigOptionChange('select_flag', 'false')}>String choice</button>
      <button onClick={() => onModelChange?.('openai/o3-mini')}>Switch Pi model</button>
      <button onClick={() => onConfigOptionChange('model', 'model-high')}>
        Switch custom model
      </button>
    </>
  ),
  DesktopPermissionModeButton: () => null,
}));

(
  globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

/** Fixed clock: the preview and "next run" copy must not depend on the wall time. */
const NOW = Date.parse('2026-09-06T09:12:00+08:00');

describe('Schedule editor', () => {
  let container: HTMLDivElement;
  let root: Root;
  let props: ComponentProps<typeof ScheduleForm>;
  beforeAll(async () => {
    await i18next.use(initReactI18next).init({
      lng: 'en',
      resources: { en: { translation: en } },
      interpolation: { escapeValue: false },
    });
  });
  beforeEach(() => {
    container = document.createElement('div');
    document.body.append(container);
    root = createRoot(container);
    props = {
      initial: {
        title: 'Daily review',
        prompt: 'Review recent changes.',
        trigger: { kind: 'cron', expression: '0 9 * * *', timeZone: 'Asia/Shanghai' },
        misfire: 'run_once',
        overlap: 'queue_one',
      },
      saving: false,
      now: NOW,
      timeZone: 'Asia/Shanghai',
      onSave: vi.fn(),
    };
  });
  afterEach(() => {
    act(() => root.unmount());
    container.remove();
  });
  const render = () => act(() => root.render(<ScheduleForm {...props} />));
  const button = () => container.querySelector<HTMLButtonElement>('button[type="submit"]')!;
  const submit = () =>
    act(() => {
      container
        .querySelector('form')!
        .dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });
  /** The problem marks next to fields; each names its reason. */
  const marks = () =>
    [...container.querySelectorAll('[role="img"][aria-label]')].map((mark) =>
      mark.getAttribute('aria-label')
    );
  const footer = () => container.querySelector(`#${button().getAttribute('aria-describedby')}`)!;
  const field = (label: string) =>
    container.querySelector<HTMLInputElement | HTMLTextAreaElement>(`[aria-label="${label}"]`)!;
  const type = (label: string, text: string) => {
    const target = field(label) as HTMLElement;
    if (target.hasAttribute('data-composer-editor')) return composerHandle(target).edit(text);
    act(() => {
      const element = field(label);
      const setter = Object.getOwnPropertyDescriptor(
        element instanceof HTMLTextAreaElement
          ? HTMLTextAreaElement.prototype
          : HTMLInputElement.prototype,
        'value'
      )!.set!;
      setter.call(element, text);
      element.dispatchEvent(new Event('input', { bubbles: true }));
    });
  };

  it('selects a session from the mention menu without submitting and saves its identity', async () => {
    props.initial = { ...props.initial, prompt: '' };
    await act(async () => root.render(<ScheduleMentionForm {...props} />));
    const input = composerHandle(field(en['schedules.prompt']) as HTMLElement);
    input.focus();
    input.edit('@session:review', 15);
    await act(async () => {});
    expect(document.body.textContent).toContain('Review changes');
    await act(async () => {
      input.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })
      );
    });
    expect(input.value).toBe('@review-changes ');
    expect(props.onSave).not.toHaveBeenCalled();
    submit();
    expect(vi.mocked(props.onSave).mock.calls[0]![0].prompt).toBe(
      '[@Review changes](lody://session/sess_review) '
    );
  });

  it('expands a selected session mention when saving and preserves it when reopened', async () => {
    props.initial = { ...props.initial, prompt: '@review-changes' };
    await act(async () => root.render(<ScheduleMentionForm {...props} />));
    submit();
    const saved = vi.mocked(props.onSave).mock.calls[0]![0];
    expect(saved.prompt).toBe('[@Review changes](lody://session/sess_review)');
    act(() => root.unmount());
    root = createRoot(container);
    props.initial = saved;
    await act(async () => root.render(<ScheduleMentionForm {...props} />));
    submit();
    expect(vi.mocked(props.onSave).mock.calls[1]![0].prompt).toBe(saved.prompt);
  });

  it('preserves the absolute instant when the message time is displayed on another machine clock', async () => {
    const at = '2026-11-01T09:30:00.000Z';
    await act(async () =>
      root.render(
        <ScheduledMessageTimeFields
          at={at}
          now={NOW}
          timeZone="America/Los_Angeles"
          onChange={() => {
            throw new Error('Display must not edit the instant');
          }}
        />
      )
    );
    expect(container.querySelector('input')?.value).toBe('2026-11-01T01:30');
    await act(async () =>
      root.render(
        <ScheduledMessageTimeFields
          at={at}
          now={NOW}
          timeZone="Asia/Shanghai"
          onChange={() => {
            throw new Error('Display must not edit the instant');
          }}
        />
      )
    );
    expect(container.querySelector('input')?.value).toBe('2026-11-01T17:30');
  });

  it('preserves typed composer changes in the saved Agent configuration', () => {
    let value: NonNullable<ComponentProps<typeof ScheduleAgentControls>['value']> = {
      agentConfigId: 'agent' as never,
    };
    const renderControls = () =>
      act(() =>
        root.render(
          <ScheduleAgentControls
            machine={undefined}
            agentConfigs={[]}
            value={value}
            onChange={(next) => {
              value = next;
            }}
          />
        )
      );
    renderControls();
    act(() => container.querySelectorAll('button')[0]!.click());
    renderControls();
    act(() => container.querySelectorAll('button')[1]!.click());
    const saved = ScheduleAgentSchema.parse(value);
    expect(saved.configOptionValues).toEqual({ plan_mode: false, select_flag: 'false' });
  });

  it('reconciles model-dependent options when switching models in ScheduleAgentControls for Pi and custom ACP', () => {
    const piConfig = {
      id: 'pi-agent',
      machineId: 'macbook',
      name: 'Pi',
      cliType: 'builtin',
      agentType: 'pi',
    } as unknown as AgentConfigMeta;
    const customConfig = {
      id: 'custom-agent',
      machineId: 'macbook',
      name: 'Custom',
      cliType: 'custom',
      agentType: 'acp',
    } as unknown as AgentConfigMeta;
    const machineWithCaps = {
      id: 'macbook',
      name: 'MacBook',
      ownerUserId: 'owner',
      acpCapabilities: {
        [getAcpCapabilityCacheKey('pi-agent')]: {
          modes: [],
          models: [
            { modelId: 'anthropic/claude-opus-4-6', name: 'Claude Opus 4.6' },
            { modelId: 'openai/o3-mini', name: 'o3-mini' },
          ],
          configOptions: [
            {
              id: 'model',
              name: 'Model',
              category: 'model',
              type: 'select',
              currentValue: 'anthropic/claude-opus-4-6',
              options: [
                { value: 'anthropic/claude-opus-4-6', name: 'Claude Opus 4.6' },
                { value: 'openai/o3-mini', name: 'o3-mini' },
              ],
            },
            {
              id: 'thinking',
              name: 'Thinking',
              category: 'thought_level',
              type: 'select',
              currentValue: 'high',
              options: [
                { value: 'low', name: 'Low' },
                { value: 'high', name: 'High' },
                { value: 'max', name: 'Max' },
              ],
            },
          ],
          declaredModelControls: {
            'anthropic/claude-opus-4-6': { effortValues: ['low', 'high', 'max'] },
            'openai/o3-mini': { effortValues: ['off', 'high'] },
          },
          cliType: 'builtin',
          agentType: 'pi',
          cacheVersion: ACP_CAPABILITY_CACHE_VERSION,
          provenance: 'runtime',
          updatedAt: getServerNow(),
        },
        [getAcpCapabilityCacheKey('custom-agent')]: {
          modes: [],
          models: [],
          configOptions: [
            {
              id: 'model',
              name: 'Model',
              category: 'model',
              type: 'select',
              currentValue: 'model-max',
              options: [
                { value: 'model-max', name: 'Model Max' },
                { value: 'model-high', name: 'Model High' },
              ],
            },
            {
              id: 'thinking',
              name: 'Thinking',
              category: 'thought_level',
              type: 'select',
              currentValue: 'max',
              options: [
                { value: 'low', name: 'Low' },
                { value: 'high', name: 'High' },
                { value: 'max', name: 'Max' },
              ],
            },
          ],
          observedModelConfigOptions: {
            'model-high': [
              {
                id: 'thinking',
                name: 'Thinking',
                category: 'thought_level',
                type: 'select',
                currentValue: 'high',
                options: [
                  { value: 'off', name: 'Off' },
                  { value: 'high', name: 'High' },
                ],
              },
            ],
          },
          cliType: 'custom',
          agentType: 'acp',
          cacheVersion: ACP_CAPABILITY_CACHE_VERSION,
          provenance: 'runtime',
          updatedAt: getServerNow(),
        },
      },
    } as unknown as MachineViewMeta;

    let piValue: NonNullable<ComponentProps<typeof ScheduleAgentControls>['value']> = {
      agentConfigId: 'pi-agent' as never,
      modelId: 'anthropic/claude-opus-4-6',
      configOptionValues: { thinking: 'max' },
    };
    act(() =>
      root.render(
        <ScheduleAgentControls
          machine={machineWithCaps}
          agentConfigs={[piConfig, customConfig]}
          value={piValue}
          onChange={(next) => {
            piValue = next;
          }}
        />
      )
    );
    act(() => container.querySelectorAll('button')[2]!.click());
    expect(ScheduleAgentSchema.parse(piValue)).toEqual({
      agentConfigId: 'pi-agent',
      modelId: 'openai/o3-mini',
      configOptionValues: { thinking: 'high' },
    });

    let customValue: NonNullable<ComponentProps<typeof ScheduleAgentControls>['value']> = {
      agentConfigId: 'custom-agent' as never,
      configOptionValues: { model: 'model-max', thinking: 'max' },
    };
    act(() =>
      root.render(
        <ScheduleAgentControls
          machine={machineWithCaps}
          agentConfigs={[piConfig, customConfig]}
          value={customValue}
          onChange={(next) => {
            customValue = next;
          }}
        />
      )
    );
    act(() => container.querySelectorAll('button')[3]!.click());
    expect(ScheduleAgentSchema.parse(customValue)).toEqual({
      agentConfigId: 'custom-agent',
      configOptionValues: { model: 'model-high', thinking: 'high' },
    });
  });

  it('has no time zone picker; the rule is read on the target machine clock', () => {
    props.timeZone = 'America/New_York';
    props.clockName = 'Studio';
    render();
    expect(container.querySelector('[aria-label="Time zone"]')).toBeNull();
    expect(container.textContent).toContain('Studio');
    submit();
    // Same wall time, moved onto the machine that runs it.
    expect(vi.mocked(props.onSave).mock.calls[0]![0].trigger).toEqual({
      kind: 'cron',
      expression: '0 9 * * *',
      timeZone: 'America/New_York',
    });
  });

  it.each([
    ['America/Los_Angeles', '2026-10-01T02:21', '2026-10-01T09:21:00.000Z', '2:21 AM'],
    ['Asia/Singapore', '2026-10-01T02:21', '2026-09-30T18:21:00.000Z', '2:21 AM'],
    ['America/Los_Angeles', '2026-10-01T23:21', '2026-10-02T06:21:00.000Z', '11:21 PM'],
    ['America/Los_Angeles', '2026-03-08T02:30', '2026-03-08T10:30:00.000Z', '3:30 AM'],
    ['America/Los_Angeles', '2026-11-01T01:30', '2026-11-01T08:30:00.000Z', '1:30 AM'],
  ])('keeps Once input, preview, save and due slot on %s (%s)', (zone, input, at, time) => {
    props.timeZone = zone;
    props.clockName = 'Fixture machine';
    props.now = Date.parse(at) - 86_400_000;
    props.initial = {
      ...props.initial,
      trigger: { kind: 'once', at: new Date(Date.parse(at) - 60_000).toISOString() },
    };
    render();
    type(en['schedules.repeat.runAt'], input);
    const normalizedInput = input === '2026-03-08T02:30' ? '2026-03-08T03:30' : input;
    expect(field(en['schedules.repeat.runAt']).value).toBe(normalizedInput);
    const preview = container.querySelector('[aria-atomic="true"]')!;
    expect(preview.textContent).toContain(time);
    expect(preview.querySelector('[title]')?.getAttribute('title')).toBe(zone);
    submit();
    const trigger = vi.mocked(props.onSave).mock.calls[0]![0].trigger;
    expect(trigger).toEqual({ kind: 'once', at });
    const definition = ScheduleDefinitionSchema.parse({
      scheduleId: 'fixture',
      title: 'Fixture',
      ownerId: 'owner',
      machineId: 'machine',
      enabled: true,
      activationId: 'activation',
      activeFrom: props.now,
      trigger,
      misfirePolicy: { kind: 'run_once' },
      overlapPolicy: 'queue_one',
      agent: { agentConfigId: 'agent' },
      retryPolicy: { dispatchMaxAttempts: 5, dispatchMaxAgeMs: 86_400_000 },
      createdAt: props.now,
      updatedAt: props.now,
      createdBy: 'owner',
    });
    expect(evaluateSchedule(definition, undefined, Date.parse(at) - 1).due).toBeUndefined();
    expect(evaluateSchedule(definition, undefined, Date.parse(at)).due).toEqual({
      scheduledFor: Date.parse(at),
      disposition: 'run',
    });
  });

  it('keeps a Once instant when switching machines and reopening the saved form', () => {
    const at = '2026-10-01T09:21:00.000Z';
    props.initial = { ...props.initial, trigger: { kind: 'once', at } };
    props.now = Date.parse('2026-09-30T00:00:00Z');
    props.timeZone = 'America/Los_Angeles';
    render();
    expect(field(en['schedules.repeat.runAt']).value).toBe('2026-10-01T02:21');
    props.timeZone = 'Asia/Singapore';
    render();
    expect(field(en['schedules.repeat.runAt']).value).toBe('2026-10-01T17:21');
    expect(container.querySelector('[aria-atomic="true"]')!.textContent).toContain('5:21 PM');
    submit();
    const saved = vi.mocked(props.onSave).mock.calls[0]![0];
    expect(saved.trigger).toBe(props.initial.trigger);
    act(() => root.unmount());
    root = createRoot(container);
    props.initial = saved;
    render();
    expect(field(en['schedules.repeat.runAt']).value).toBe('2026-10-01T17:21');
  });

  it('keeps a stored second DST-fold instant when saving an untouched Once field', () => {
    const trigger = { kind: 'once', at: '2026-11-01T09:30:00.000Z' } as const;
    props.initial = { ...props.initial, trigger };
    props.timeZone = 'America/Los_Angeles';
    props.now = Date.parse('2026-10-31T00:00:00Z');
    render();
    expect(field(en['schedules.repeat.runAt']).value).toBe('2026-11-01T01:30');
    submit();
    expect(vi.mocked(props.onSave).mock.calls[0]![0].trigger).toBe(trigger);
  });

  it('switches Once to a periodic rule using the machine hour and keeps it through Manual', async () => {
    props.initial = { ...props.initial, trigger: { kind: 'once', at: '2026-10-01T09:21:00.000Z' } };
    props.timeZone = 'America/Los_Angeles';
    props.now = Date.parse('2026-10-01T00:30:00Z');
    render();
    await act(async () => {
      container
        .querySelector<HTMLButtonElement>(`[aria-label="${en['schedules.repeat.label']}"]`)!
        .click();
    });
    await act(async () => {
      const option = [...document.querySelectorAll<HTMLElement>('[role="option"]')].find(
        (item) => item.textContent === en['schedules.repeat.daily']
      )!;
      option.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, button: 0 }));
      option.click();
    });
    expect(field(en['schedules.repeat.at']).value).toBe('02:21');
    const tab = (name: string) =>
      [...container.querySelectorAll<HTMLButtonElement>('[role="tab"]')].find(
        (entry) => entry.textContent === name
      )!;
    act(() => tab(en['schedules.trigger.manual']).click());
    act(() => tab(en['schedules.trigger.timed']).click());
    submit();
    expect(vi.mocked(props.onSave).mock.calls[0]![0].trigger).toEqual({
      kind: 'cron',
      expression: '21 2 * * *',
      timeZone: 'America/Los_Angeles',
    });
    await act(async () => {
      container
        .querySelector<HTMLButtonElement>(`[aria-label="${en['schedules.repeat.label']}"]`)!
        .click();
    });
    await act(async () => {
      const option = [...document.querySelectorAll<HTMLElement>('[role="option"]')].find(
        (item) => item.textContent === en['schedules.repeat.once']
      )!;
      option.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, button: 0 }));
      option.click();
    });
    expect(field(en['schedules.repeat.runAt']).value).toBe('2026-09-30T18:30');
    expect(container.querySelector('[aria-atomic="true"]')!.textContent).toContain('6:30 PM');
    submit();
    expect(vi.mocked(props.onSave).mock.calls[1]![0].trigger).toEqual({
      kind: 'once',
      at: '2026-10-01T01:30:00.000Z',
    });
  });

  it('rejects an invalid expression it was opened with', () => {
    props.initial = {
      ...props.initial,
      trigger: { kind: 'cron', expression: 'invalid', timeZone: 'Asia/Shanghai' },
    };
    render();
    expect(container.textContent).toContain(en['schedules.invalidTime']);
    submit();
    expect(props.onSave).not.toHaveBeenCalled();
  });
});

describe('Time rules a person opens', () => {
  let container: HTMLDivElement;
  let root: Root;
  let onSave: ReturnType<typeof vi.fn>;
  beforeAll(async () => {
    if (!i18next.isInitialized)
      await i18next.use(initReactI18next).init({
        lng: 'en',
        resources: { en: { translation: en } },
        interpolation: { escapeValue: false },
      });
  });
  beforeEach(() => {
    container = document.createElement('div');
    document.body.append(container);
    root = createRoot(container);
    onSave = vi.fn();
  });
  afterEach(() => {
    act(() => root.unmount());
    container.remove();
  });
  /**
   * A fresh root per case: `initial` seeds uncontrolled editor state, so
   * re-rendering the same root would keep the previous rule's picker.
   */
  const open = (
    trigger: ComponentProps<typeof ScheduleForm>['initial']['trigger'],
    timeZone = 'Asia/Shanghai'
  ) => {
    act(() => root.unmount());
    container.replaceChildren();
    root = createRoot(container);
    act(() =>
      root.render(
        <ScheduleForm
          now={NOW}
          saving={false}
          onSave={onSave}
          timeZone={timeZone}
          initial={{
            title: 'Daily review',
            prompt: 'Review recent changes.',
            trigger,
            misfire: 'run_once',
            overlap: 'queue_one',
          }}
        />
      )
    );
  };
  const submit = () =>
    act(() => {
      container
        .querySelector('form')!
        .dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });
  const repeatValue = () =>
    container.querySelector(`[aria-label="${en['schedules.repeat.label']}"]`)!.textContent;

  it('shows a rule it cannot name read-only, and re-emits it byte for byte', () => {
    const trigger = {
      kind: 'cron',
      expression: '*/20 9-17 * * 1-5',
      timeZone: 'Asia/Shanghai',
    } as const;
    open(trigger);
    // No cron text box anywhere, and no picker either: only the summary and
    // a Replace action.
    expect(container.querySelector('input[type="text"]')).toBeNull();
    expect(container.querySelector(`[aria-label="${en['schedules.repeat.label']}"]`)).toBeNull();
    expect(container.textContent).toContain('*/20 9-17 * * 1-5');
    expect(
      [...container.querySelectorAll('button')].some(
        (button) => button.textContent === en['schedules.repeat.replace']
      )
    ).toBe(true);
    submit();
    expect(onSave).toHaveBeenCalledTimes(1);
    expect(onSave.mock.calls[0]![0].trigger).toEqual(trigger);
  });

  it('replaces an unsupported rule with a named one only on request', () => {
    open({ kind: 'cron', expression: '*/20 9-17 * * 1-5', timeZone: 'Asia/Shanghai' });
    act(() => {
      [...container.querySelectorAll('button')]
        .find((button) => button.textContent === en['schedules.repeat.replace'])!
        .click();
    });
    expect(repeatValue()).toBe(en['schedules.repeat.daily']);
    submit();
    expect(onSave.mock.calls[0]![0].trigger).toEqual({
      kind: 'cron',
      expression: '0 9 * * *',
      timeZone: 'Asia/Shanghai',
    });
  });

  it('opens a manual task without a time rule, and saves it as manual', () => {
    open({ kind: 'manual' });
    expect(container.querySelector(`[aria-label="${en['schedules.repeat.label']}"]`)).toBeNull();
    expect(container.textContent).toContain(en['schedules.trigger.manualHelp']);
    expect(container.textContent).not.toContain(en['schedules.nextRuns']);
    submit();
    expect(onSave.mock.calls[0]![0].trigger).toEqual({ kind: 'manual' });
  });

  it('switches between manual and timed without losing the time rule', () => {
    open({ kind: 'cron', expression: '30 7 * * 1-5', timeZone: 'Asia/Shanghai' });
    const tab = (name: string) =>
      [...container.querySelectorAll<HTMLButtonElement>('[role="tab"]')].find(
        (button) => button.textContent === name
      )!;
    act(() => tab(en['schedules.trigger.manual']).click());
    expect(container.textContent).toContain(en['schedules.trigger.manualHelp']);
    act(() => tab(en['schedules.trigger.timed']).click());
    expect(repeatValue()).toBe(en['schedules.repeat.weekdays']);
    submit();
    // Untouched, so the stored spelling comes back exactly.
    expect(onSave.mock.calls[0]![0].trigger).toEqual({
      kind: 'cron',
      expression: '30 7 * * 1-5',
      timeZone: 'Asia/Shanghai',
    });
  });

  it('re-emits a named rule unchanged when the person only edited the prompt', () => {
    // `MON-FRI` is not how this editor spells the workweek, but re-saving an
    // untouched rule must not rewrite it and invalidate its fingerprint.
    const trigger = {
      kind: 'cron',
      expression: '0 9 * * MON-FRI',
      timeZone: 'Asia/Shanghai',
    } as const;
    open(trigger);
    composerHandle(
      container.querySelector<HTMLElement>(`[aria-label="${en['schedules.prompt']}"]`)!
    ).edit('Different prompt.');
    submit();
    expect(onSave.mock.calls[0]![0].trigger).toBe(trigger);
    expect(onSave.mock.calls[0]![0].prompt).toBe('Different prompt.');
  });

  it('lets a person type a step the menu does not offer and saves it as an interval', async () => {
    open({ kind: 'cron', expression: '*/15 * * * *', timeZone: 'Asia/Shanghai' });
    const minutesField = () =>
      container.querySelector<HTMLInputElement>(
        `[aria-label="${en['schedules.repeat.customMinutes']}"]`
      );
    expect(minutesField()).toBeNull();
    await act(async () => {
      container
        .querySelector<HTMLButtonElement>(`[aria-label="${en['schedules.repeat.every']}"]`)!
        .click();
    });
    await act(async () => {
      const option = [...document.querySelectorAll<HTMLElement>('[role="option"]')].find(
        (item) => item.textContent === en['schedules.repeat.custom']
      )!;
      option.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, button: 0 }));
      option.click();
    });
    // Choosing Custom keeps the current step until a new one is typed.
    expect(minutesField()!.value).toBe('15');
    await act(async () => {
      const input = minutesField()!;
      input.focus();
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, '45');
      input.dispatchEvent(new Event('input', { bubbles: true }));
      input.blur();
    });
    submit();
    expect(onSave.mock.calls[0]![0].trigger).toEqual({
      kind: 'interval',
      everyMs: 45 * 60_000,
      anchorAt: new Date(NOW).toISOString(),
    });
  });

  it('accepts a custom step far beyond a day, as a proposal or the CLI may store', async () => {
    open({ kind: 'interval', everyMs: 90 * 60_000, anchorAt: '2026-09-06T00:00:00.000Z' });
    const minutesField = () =>
      container.querySelector<HTMLInputElement>(
        `[aria-label="${en['schedules.repeat.customMinutes']}"]`
      )!;
    expect(minutesField().value).toBe('90');
    await act(async () => {
      const input = minutesField();
      input.focus();
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(
        input,
        '200000'
      );
      input.dispatchEvent(new Event('input', { bubbles: true }));
      input.blur();
    });
    submit();
    expect(onSave.mock.calls[0]![0].trigger).toEqual({
      kind: 'interval',
      everyMs: 200_000 * 60_000,
      anchorAt: new Date(NOW).toISOString(),
    });
  });

  it('reopens a typed step in the custom field rather than as a preset', () => {
    open({ kind: 'interval', everyMs: 5 * 3_600_000, anchorAt: '2026-09-06T00:00:00.000Z' });
    expect(repeatValue()).toBe(en['schedules.repeat.hours']);
    expect(
      container.querySelector<HTMLInputElement>(
        `[aria-label="${en['schedules.repeat.customHours']}"]`
      )!.value
    ).toBe('5');
    expect(
      container.querySelector(`[aria-label="${en['schedules.repeat.every']}"]`)!.textContent
    ).toBe(en['schedules.repeat.custom']);
  });
});

import {
  collectScheduleSaveBlockers,
  collectScheduleSaveIssues,
  type ScheduleSaveContext,
} from '../src/components/schedules/schedule-save-blockers';
import { diffPromptLines } from '../src/components/schedules/schedule-prompt-diff';
import { CURRENT_MACHINE_PROTOCOL_CAPABILITIES } from '@lody/shared';
describe('schedule-save-blockers', () => {
  let t: TFunction;
  beforeAll(async () => {
    t = await i18next.createInstance({ lng: 'en', resources: { en: { translation: en } } }).init();
  });

  const agentConfig = {
    id: 'agent',
    machineId: 'machine',
    name: 'Code reviewer',
    cliType: 'claude',
    agentType: 'claude',
  } as unknown as ScheduleSaveContext['agentConfig'];

  const machine = {
    id: 'machine',
    ownerUserId: 'owner',
    protocolCapabilities: CURRENT_MACHINE_PROTOCOL_CAPABILITIES,
    acpCapabilities: {
      agent: {
        modes: [{ id: 'safe', name: 'Ask each time' }],
        configOptions: [],
      },
    },
  } as unknown as ScheduleSaveContext['machine'];

  const ready = (overrides: Partial<ScheduleSaveContext> = {}): ScheduleSaveContext => ({
    workspaceReady: true,
    userId: 'owner',
    agent: { agentConfigId: 'agent' as never, modeId: 'safe' },
    agentConfig,
    machine,
    project: null,
    machineLocalProjectIds: new Set(),
    destination: { kind: 'new_session' },
    ...overrides,
  });

  describe('what stops a schedule from being saved', () => {
    it('requires a typed-config daemon before authoring schedules', () => {
      const context = ready({ machine: { ...machine, protocolCapabilities: { schedules: 1 } } });
      expect(collectScheduleSaveBlockers(context, t)).toContain(en['schedules.upgrade']);
      expect(collectScheduleSaveBlockers(ready(), t)).toEqual([]);
    });

    it('requires an Agent but not an explicit permission pin or capability cache', () => {
      expect(collectScheduleSaveBlockers(ready({ agent: null, agentConfig: null }), t)).toContain(
        en['schedules.requireAgent']
      );
      const agent = { agentConfigId: 'agent' as never };
      expect(collectScheduleSaveBlockers(ready({ agent }), t)).toEqual([]);
      expect(
        collectScheduleSaveBlockers(
          ready({ agent, machine: { ...machine!, acpCapabilities: {} } }),
          t
        )
      ).toEqual([]);
    });

    it('still requires an owned machine that supports schedules', () => {
      expect(collectScheduleSaveBlockers(ready({ machine: undefined }), t)).toContain(
        en['schedules.machineMissing']
      );
      expect(
        collectScheduleSaveBlockers(
          ready({ machine: { ...machine!, ownerUserId: 'somebody-else' } }),
          t
        )
      ).toContain(en['schedules.requireOwnedMachine']);
      expect(
        collectScheduleSaveBlockers(
          ready({ machine: { ...machine!, protocolCapabilities: {} } }),
          t
        )
      ).toContain(en['schedules.upgrade']);
    });

    it('requires a chosen local project to exist on the target machine', () => {
      const project = { kind: 'local', localProjectId: 'p1' } as ScheduleSaveContext['project'];
      expect(collectScheduleSaveBlockers(ready({ project }), t)).toContain(
        en['schedules.projectMachine']
      );
      expect(
        collectScheduleSaveBlockers(ready({ project, machineLocalProjectIds: new Set(['p1']) }), t)
      ).toEqual([]);
    });

    it('accepts a GitHub project without a machine-local check', () => {
      expect(
        collectScheduleSaveBlockers(
          ready({ project: { kind: 'github', repoFullName: 'loro-dev/lody', branch: 'main' } }),
          t
        )
      ).toEqual([]);
    });

    it('leads with the read-only reason and waits for the workspace', () => {
      expect(collectScheduleSaveBlockers(ready({ disabledReason: 'read only' }), t)[0]).toBe(
        'read only'
      );
      expect(collectScheduleSaveBlockers(ready({ workspaceReady: false }), t)).toContain(
        en['schedules.workspaceNotReady']
      );
    });
  });

  describe('sending runs into a chat', () => {
    it('locks the Agent and machine to the chat once one exists', () => {
      const own = ready({
        destination: { kind: 'own_session', epoch: 0 },
        destinationSession: { agentConfigId: 'writer', machineId: 'machine' },
      });
      expect(collectScheduleSaveBlockers(own, t)).toContain(
        en['schedules.destination.agentMismatch']
      );
      expect(
        collectScheduleSaveBlockers(
          ready({
            destination: { kind: 'own_session', epoch: 0 },
            destinationSession: { agentConfigId: 'agent', machineId: 'laptop' },
          }),
          t
        )
      ).toContain(en['schedules.destination.machineMismatch']);
      // Before the first run there is no chat yet, so nothing is locked.
      expect(
        collectScheduleSaveBlockers(ready({ destination: { kind: 'own_session', epoch: 0 } }), t)
      ).toEqual([]);
    });

    it('requires schedules v4 only when explicit mcpServerIds are configured', () => {
      const v3Machine = {
        ...machine!,
        protocolCapabilities: { schedules: 3 },
      };
      // Inheriting defaults stays compatible with v3 machines.
      expect(
        collectScheduleSaveBlockers(ready({ machine: v3Machine, mcpServerIds: undefined }), t)
      ).toEqual([]);
      // Explicit empty [] or non-empty selections require v4.
      expect(
        collectScheduleSaveBlockers(ready({ machine: v3Machine, mcpServerIds: [] }), t)
      ).toContain(en['schedules.mcp.upgrade']);
      expect(
        collectScheduleSaveBlockers(
          ready({ machine: v3Machine, mcpServerIds: ['mcp-github' as never] }),
          t
        )
      ).toContain(en['schedules.mcp.upgrade']);
      // Current protocol (v4) allows explicit selections.
      expect(
        collectScheduleSaveBlockers(ready({ mcpServerIds: ['mcp-github' as never] }), t)
      ).toEqual([]);
    });
  });
  it('marks a Role that is gone, or cannot run on the machine, on the Agent at once', () => {
    // The Agent saved beside the reference still exists: it must not make the form look fine.
    expect(collectScheduleSaveIssues(ready({ agentRoleProblem: 'role_not_found' }), t)).toEqual([
      { field: 'agent', kind: 'invalid', message: en['schedules.roleNotFound'] },
    ]);
    expect(
      collectScheduleSaveIssues(ready({ agentRoleProblem: 'instance_unavailable' }), t)
    ).toEqual([
      { field: 'agent', kind: 'invalid', message: en['schedules.roleInstanceUnavailable'] },
    ]);
    expect(collectScheduleSaveIssues(ready({ usesAgentRole: true }), t)).toEqual([]);
  });
  it('needs a machine whose daemon reads the reference, only when there is one', () => {
    const older = { ...machine!, protocolCapabilities: { schedules: 2 } };
    expect(collectScheduleSaveIssues(ready({ machine: older, usesAgentRole: true }), t)).toEqual([
      { field: 'machine', kind: 'invalid', message: en['schedules.roleUpgrade'] },
    ]);
    expect(collectScheduleSaveIssues(ready({ machine: older }), t)).toEqual([]);
  });
});

describe('the prompt diff on an edit proposal card', () => {
  const kinds = (before: string, after: string) =>
    diffPromptLines(before, after)?.map((line) => `${line.kind}:${line.text}`);

  it('marks changed lines and folds unchanged text away from them', () => {
    const before = ['one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight'].join('\n');
    expect(kinds(before, before.replace('seven', 'SEVEN'))).toEqual([
      'gap:',
      'same:five',
      'same:six',
      'del:seven',
      'add:SEVEN',
      'same:eight',
    ]);
  });

  it('shows a prompt that only grew or shrank, and gives no diff when equal or too long', () => {
    expect(kinds('keep', 'keep\nnew rule')).toEqual(['same:keep', 'add:new rule']);
    expect(kinds('keep\nold rule', 'keep')).toEqual(['same:keep', 'del:old rule']);
    const long = 'line\n'.repeat(2500);
    expect(diffPromptLines(long, `${long}more`)).toBe(null);
    expect(diffPromptLines('same\ntext', 'same\ntext')).toBe(null);
  });
});

import { describeMcpSelection } from '../src/components/schedules/schedule-format';
import zh from '../../../locales/zh_CN.json';
describe('schedule MCP summary', () => {
  const instance = i18next.createInstance({
    lng: 'zh_CN',
    resources: { zh_CN: { translation: zh } },
  });
  beforeAll(() => instance.init().then(() => undefined));
  it('names the MCP servers a proposal loads and how they were chosen', () => {
    const servers = [
      { id: 'mail', name: 'Mail', transport: 'stdio', enabledByDefault: true },
      { id: 'search', name: 'Search', transport: 'http' },
    ] as never;
    expect(describeMcpSelection(undefined, servers, instance.t)).toBe('工作区默认：Mail');
    expect(describeMcpSelection(undefined, [], instance.t)).toBe('工作区默认（无）');
    expect(describeMcpSelection([], servers, instance.t)).toBe('不加载');
    // A saved id whose server was removed still shows, as its id.
    expect(describeMcpSelection(['search', 'gone'], servers, instance.t)).toBe(
      '指定：Search, gone'
    );
  });
});

describe('Schedule MCP composer menu', () => {
  let root: Root;
  let container: HTMLDivElement;

  beforeAll(async () => {
    if (!i18next.isInitialized) {
      await i18next.use(initReactI18next).init({
        lng: 'en',
        resources: { en: { translation: en } },
        interpolation: { escapeValue: false },
      });
    }
  });

  beforeEach(() => {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
  });

  const servers = [
    {
      id: 'mcp-github' as never,
      name: 'GitHub',
      transport: 'http' as const,
      connection: { transport: 'http' as const, url: 'https://mcp.github.example' },
      enabledByDefault: true,
      createdAt: 0,
      updatedAt: 0,
    },
    {
      id: 'mcp-linear' as never,
      name: 'Linear',
      transport: 'http' as const,
      connection: { transport: 'http' as const, url: 'https://mcp.linear.example' },
      createdAt: 0,
      updatedAt: 0,
    },
  ];

  it('distinguishes follow-default (undefined), explicit empty [], and explicit server selection in the composer "+" menu', async () => {
    const { AttachmentAddMenu } = await import('@/components/chat/attachment-add-menu');
    const { buildScheduleMcpMenu } = await import('@/components/schedules/schedule-mcp-menu');
    const changes: (readonly string[] | undefined)[] = [];
    const renderMenu = (value: readonly never[] | undefined, synced = true) => {
      const mcp = buildScheduleMcpMenu({
        value,
        onChange: (next) => changes.push(next),
        servers,
        defaultIds: ['mcp-github' as never],
        catalogLoaded: true,
        catalogSynced: synced,
        t: i18next.t.bind(i18next),
      });
      act(() => {
        root.render(<AttachmentAddMenu isMobile isLanding menuSide="bottom" mcp={mcp} />);
      });
    };

    renderMenu(undefined);
    const trigger = () =>
      container.querySelector<HTMLButtonElement>(
        `button[aria-label="${en['session.mcp.title']}"]`
      )!;
    expect(trigger()).not.toBeNull();

    // Open "+" menu, verify default summary row, then push into the MCP server panel.
    await act(async () => {
      trigger().click();
    });
    const mcpEntry = [...document.body.querySelectorAll<HTMLElement>('[role="menuitem"]')].find(
      (el) => el.textContent?.includes('MCP: Default (1)')
    );
    expect(mcpEntry).toBeDefined();
    await act(async () => {
      mcpEntry!.click();
    });

    // Toggling Linear while on default promotes default + Linear to an explicit list.
    const linearItem = [...document.body.querySelectorAll('[role="menuitemcheckbox"]')].find((el) =>
      el.textContent?.includes('Linear')
    ) as HTMLElement | undefined;
    expect(linearItem).toBeDefined();
    await act(async () => {
      linearItem!.click();
    });
    expect(changes.at(-1)).toEqual(['mcp-github', 'mcp-linear']);

    // Explicit None emits [] and shows the disabled hint.
    const disableAll = [...document.body.querySelectorAll('[role="menuitemcheckbox"]')].find((el) =>
      el.textContent?.includes(en['schedules.mcp.disableAll'])
    ) as HTMLElement | undefined;
    expect(disableAll).toBeDefined();
    await act(async () => {
      disableAll!.click();
    });
    expect(changes.at(-1)).toEqual([]);

    renderMenu([] as never);
    expect(document.body.textContent).toContain(en['schedules.mcp.noneHint']);

    // Follow default resets back to undefined.
    const followDefault = [...document.body.querySelectorAll('[role="menuitemcheckbox"]')].find(
      (el) => el.textContent?.includes(en['schedules.mcp.followDefault'])
    ) as HTMLElement | undefined;
    expect(followDefault).toBeDefined();
    await act(async () => {
      followDefault!.click();
    });
    expect(changes.at(-1)).toBeUndefined();
  });

  it('only flags unknown persisted server ids as removed after the catalog has synced', async () => {
    const { buildScheduleMcpMenu, getMissingScheduleMcpIds } =
      await import('@/components/schedules/schedule-mcp-menu');
    expect(getMissingScheduleMcpIds(['mcp-deleted' as never], servers, false)).toEqual([]);
    const unsynced = buildScheduleMcpMenu({
      value: ['mcp-deleted' as never],
      onChange: () => {},
      servers,
      defaultIds: [],
      catalogLoaded: true,
      catalogSynced: false,
      t: i18next.t.bind(i18next),
    });
    expect(unsynced?.missingServerIds).toEqual([]);
    expect(unsynced?.footerHint).toBeUndefined();

    expect(getMissingScheduleMcpIds(['mcp-deleted' as never], servers, true)).toEqual([
      'mcp-deleted',
    ]);
    const synced = buildScheduleMcpMenu({
      value: ['mcp-deleted' as never],
      onChange: () => {},
      servers,
      defaultIds: [],
      catalogLoaded: true,
      catalogSynced: true,
      t: i18next.t.bind(i18next),
    });
    expect(synced?.missingServerIds).toEqual(['mcp-deleted']);
    expect(synced?.footerHint).toBe(en['schedules.mcp.removedHint']);
  });
});

describe('ScheduleEditProposalNotice', () => {
  let root: Root;
  let container: HTMLDivElement;

  beforeAll(async () => {
    if (!i18next.isInitialized) {
      await i18next.use(initReactI18next).init({
        lng: 'en',
        resources: { en: { translation: en } },
        interpolation: { escapeValue: false },
      });
    }
  });

  beforeEach(() => {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    editProposalMocks.document = null;
    editProposalMocks.ready = true;
    editProposalMocks.registryRows = [];
    editProposalMocks.machines = new Map();
    editProposalMocks.localProjects = new Map();
    editProposalMocks.roles = [];
    editProposalMocks.rolesSynced = true;
    editProposalMocks.boards = [];
    editProposalMocks.savedCalls = [];
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
  });

  const makeRuntime = (writtenOutcomes: unknown[]) => {
    const turn = {
      id: 'entry-1',
      items: [{ type: 'notice', meta: { proposalId: 'prop-1' } }],
    };
    return {
      workspaceId: 'ws-1',
      contentMode: 'plain',
      repo: { getMeta: () => new Map() },
      withScheduleStore: async (_id: string, fn: () => Promise<void>) => fn(),
      withSessionStore: async (
        _sessionId: string,
        fn: (store: {
          sessionData: { history: { readTurn: () => { state: 'ready'; turn: typeof turn } } };
        }) => unknown
      ) =>
        fn({
          sessionData: {
            history: { readTurn: () => ({ state: 'ready', turn }) },
          },
        }),
      writer: {
        updateSessionHistory: async (
          _sessionId: string,
          _entryId: string,
          nextEntry: { items: Array<{ meta: unknown }> }
        ) => {
          writtenOutcomes.push(nextEntry.items[0]?.meta);
        },
      },
    };
  };

  it.each([true, false])(
    'identifies the Board and dedicated thread before creation (Board loaded %s)',
    async (loaded) => {
      const { ScheduleProposalNotice } =
        await import('@/components/schedules/schedule-proposal-notice');
      const { TestCloudPlatformProvider } = await import('./test-platform');
      if (loaded)
        editProposalMocks.boards = [{ id: 'bd_release', name: 'Release Board' } as BoardMeta];
      await act(async () => {
        root.render(
          <TestCloudPlatformProvider>
            <JotaiProvider store={createStore()}>
              <ScheduleProposalNotice
                meta={{
                  proposalId: 'p1',
                  boardId: 'bd_release',
                  title: 'Review',
                  prompt: 'Check the release',
                  rule: { kind: 'daily', hour: 9, minute: 0 },
                  proposedBy: { kind: 'agent', name: 'Reviewer' },
                }}
                sessionId={'session-1' as SessionId}
                entryId="entry-1"
                itemIndex={0}
              />
            </JotaiProvider>
          </TestCloudPlatformProvider>
        );
      });
      expect(container.textContent).toContain(
        `${loaded ? 'Release Board' : 'bd_release'} · Dedicated thread`
      );
    }
  );

  it('validates destinationSession for existing_session schedules and allows Apply when available', async () => {
    const { getAgentConfigRoomId, getSessionRoomId } = await import('@lody/shared');
    const { ScheduleEditProposalNotice } =
      await import('@/components/schedules/schedule-proposal-notice');
    const { userAtom } = await import('@/atoms');
    const { agentConfigMetaCacheAtom, sessionMetaCacheAtom } = await import('@/atoms/doc-meta');
    const { runtimeAtom } = await import('@/atoms/runtime');

    const machineId = 'machine-1' as MachineId;
    const targetSessionId = 'chat-target' as SessionId;
    editProposalMocks.machines = new Map([
      [
        machineId,
        {
          id: machineId,
          name: 'Workstation',
          ownerUserId: 'owner',
          protocolCapabilities: { schedules: 4 },
        } as unknown as MachineViewMeta,
      ],
    ]);
    editProposalMocks.registryRows = [{ scheduleId: 'sched-1', ownerId: 'owner' }];
    editProposalMocks.document = {
      definition: {
        scheduleId: 'sched-1',
        title: 'Check build',
        ownerId: 'owner',
        machineId,
        trigger: { kind: 'cron', expression: '0 9 * * *', timeZone: 'UTC' },
        misfirePolicy: { kind: 'run_once' },
        overlapPolicy: 'queue_one',
        agent: { agentConfigId: 'agent-1', modeId: 'safe' },
        destination: { kind: 'existing_session', sessionId: targetSessionId },
        retryPolicy: { dispatchMaxAttempts: 5, dispatchMaxAgeMs: 86_400_000 },
      },
      prompt: 'Old prompt',
      timeline: [{ id: 'act-1', kind: 'created', actorId: 'owner', createdAt: 1 }],
    } as unknown as ScheduleDocument;

    const meta: ScheduleEditProposalMeta = {
      proposalId: 'prop-1',
      scheduleId: 'sched-1',
      title: 'Check build',
      baseActivityId: 'act-1',
      patch: { title: 'Check build v2' },
    };

    const writtenOutcomes: unknown[] = [];
    const store = createStore();
    store.set(userAtom, { id: 'owner' } as never);
    const agent1 = {
      id: 'agent-1' as never,
      name: 'Agent 1',
      machineId,
      cliType: 'builtin',
      agentType: 'claude',
    } as AgentConfigMeta;
    store.set(agentConfigMetaCacheAtom, { [getAgentConfigRoomId(agent1.id)]: agent1 });
    store.set(sessionMetaCacheAtom, {
      [getSessionRoomId(targetSessionId)]: {
        id: targetSessionId,
        machineId,
        agentConfigId: 'agent-1',
        userId: 'owner',
        createdAt: new Date(NOW).toISOString(),
      } as SessionMeta,
    });
    store.set(runtimeAtom, makeRuntime(writtenOutcomes) as never);

    await act(async () => {
      root.render(
        <JotaiProvider store={store}>
          <ScheduleEditProposalNotice
            meta={meta}
            sessionId={'sess-proposal' as SessionId}
            entryId="entry-1"
            itemIndex={0}
          />
        </JotaiProvider>
      );
    });

    const applyButton = [...container.querySelectorAll('button')].find(
      (btn) => btn.textContent === en['schedules.editProposal.apply']
    ) as HTMLButtonElement | undefined;
    expect(applyButton).toBeDefined();
    expect(applyButton!.disabled).toBe(false);
    expect(container.textContent).not.toContain(en['schedules.errors.SESSION_UNAVAILABLE']);

    await act(async () => {
      applyButton!.click();
      await Promise.resolve();
    });

    expect(editProposalMocks.savedCalls).toHaveLength(1);
    expect(editProposalMocks.savedCalls[0]!.draft).toMatchObject({
      title: 'Check build v2',
      destination: { kind: 'existing_session', sessionId: targetSessionId },
    });
    expect(writtenOutcomes).toEqual([expect.objectContaining({ outcome: 'applied' })]);

    store.set(sessionMetaCacheAtom, {
      [getSessionRoomId(targetSessionId)]: {
        id: targetSessionId,
        machineId,
        agentConfigId: 'agent-1',
        userId: 'owner',
        isArchived: true,
        createdAt: new Date(NOW).toISOString(),
      } as SessionMeta,
    });
    await act(async () => {
      root.render(
        <JotaiProvider store={store}>
          <ScheduleEditProposalNotice
            meta={meta}
            sessionId={'sess-proposal' as SessionId}
            entryId="entry-1"
            itemIndex={0}
          />
        </JotaiProvider>
      );
    });
    const blockedApply = [...container.querySelectorAll('button')].find(
      (btn) => btn.textContent === en['schedules.editProposal.apply']
    ) as HTMLButtonElement | undefined;
    expect(blockedApply!.disabled).toBe(true);
    expect(container.textContent).toContain(en['schedules.errors.SESSION_UNAVAILABLE']);
  });

  it('validates Role-bound Board schedules and preserves boardId and agentRole on Apply', async () => {
    const { CURRENT_MACHINE_PROTOCOL_CAPABILITIES, getAgentConfigRoomId } =
      await import('@lody/shared');
    const { ScheduleEditProposalNotice } =
      await import('@/components/schedules/schedule-proposal-notice');
    const { userAtom } = await import('@/atoms');
    const { agentConfigMetaCacheAtom, sessionMetaCacheAtom } = await import('@/atoms/doc-meta');
    const { runtimeAtom } = await import('@/atoms/runtime');

    const machineId = 'machine-1' as MachineId;
    editProposalMocks.machines = new Map([
      [
        machineId,
        {
          id: machineId,
          name: 'Workstation',
          ownerUserId: 'owner',
          protocolCapabilities: CURRENT_MACHINE_PROTOCOL_CAPABILITIES,
        } as unknown as MachineViewMeta,
      ],
    ]);
    editProposalMocks.boards = [
      {
        id: 'board-1',
        name: 'Lody Board',
        coordinatorSessionId: 'coord-1',
      } as unknown as BoardMeta,
    ];
    editProposalMocks.roles = [
      {
        id: 'role-1',
        name: 'Reviewer',
        ownerId: 'owner',
        targetId: 'inst-1',
        machineId,
        agentConfigId: 'agent-new',
        runConfig: { modeId: 'safe' },
      } as unknown as AgentRole,
    ];
    editProposalMocks.registryRows = [
      { scheduleId: 'sched-role', ownerId: 'owner', boardId: 'board-1' },
    ];
    editProposalMocks.document = {
      definition: {
        scheduleId: 'sched-role',
        boardId: 'board-1',
        title: 'Nightly review',
        ownerId: 'owner',
        machineId,
        trigger: { kind: 'cron', expression: '0 9 * * *', timeZone: 'UTC' },
        misfirePolicy: { kind: 'run_once' },
        overlapPolicy: 'queue_one',
        // Stored agentConfigId predates the Role moving to agent-new.
        agent: { agentConfigId: 'agent-old', modeId: 'safe' },
        agentRole: { roleId: 'role-1', instanceId: 'inst-1' },
        destination: { kind: 'own_session', epoch: 0 },
        retryPolicy: { dispatchMaxAttempts: 5, dispatchMaxAgeMs: 86_400_000 },
      },
      prompt: 'Old prompt',
      timeline: [{ id: 'act-1', kind: 'created', actorId: 'owner', createdAt: 1 }],
    } as unknown as ScheduleDocument;

    const meta: ScheduleEditProposalMeta = {
      proposalId: 'prop-role',
      scheduleId: 'sched-role',
      title: 'Nightly review',
      baseActivityId: 'act-1',
      patch: { title: 'Nightly review v2' },
    };

    const writtenOutcomes: unknown[] = [];
    const store = createStore();
    store.set(userAtom, { id: 'owner' } as never);
    const agentNew = {
      id: 'agent-new' as never,
      name: 'New Agent',
      machineId,
      cliType: 'builtin',
      agentType: 'claude',
    } as AgentConfigMeta;
    store.set(agentConfigMetaCacheAtom, { [getAgentConfigRoomId(agentNew.id)]: agentNew });
    store.set(sessionMetaCacheAtom, {});
    store.set(runtimeAtom, makeRuntime(writtenOutcomes) as never);

    await act(async () => {
      root.render(
        <JotaiProvider store={store}>
          <ScheduleEditProposalNotice
            meta={meta}
            sessionId={'sess-proposal' as SessionId}
            entryId="entry-1"
            itemIndex={0}
          />
        </JotaiProvider>
      );
    });

    const applyButton = [...container.querySelectorAll('button')].find(
      (btn) => btn.textContent === en['schedules.editProposal.apply']
    ) as HTMLButtonElement | undefined;
    expect(applyButton!.disabled).toBe(false);

    await act(async () => {
      applyButton!.click();
      await Promise.resolve();
    });

    expect(editProposalMocks.savedCalls).toHaveLength(1);
    expect(editProposalMocks.savedCalls[0]!.draft).toMatchObject({
      title: 'Nightly review v2',
      boardId: 'board-1',
      agentRole: { roleId: 'role-1', instanceId: 'inst-1' },
    });

    editProposalMocks.roles = [];
    await act(async () => {
      root.render(
        <JotaiProvider store={store}>
          <ScheduleEditProposalNotice
            meta={meta}
            sessionId={'sess-proposal' as SessionId}
            entryId="entry-1"
            itemIndex={0}
          />
        </JotaiProvider>
      );
    });
    const blockedButton = [...container.querySelectorAll('button')].find(
      (btn) => btn.textContent === en['schedules.editProposal.apply']
    ) as HTMLButtonElement | undefined;
    expect(blockedButton!.disabled).toBe(true);
    expect(container.textContent).toContain(en['schedules.roleNotFound']);
  });
});
