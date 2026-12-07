// @vitest-environment jsdom
import { act, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  HEBI8_PA_DEFAULT_HOLD_MS,
  type MachineId,
  type MachineMeta,
  type MessageContent,
  type PaLineTreeResult,
  type SessionId,
  type WorkspaceHebi8PaSetting,
} from '@lody/shared';
import {
  Hebi8PaSidebarRow,
  PaAssistantTurnView,
  PaContextTreePanel,
  PaFoldRolloverDivider,
  PaReplyChip,
  PaSettingsPopover,
  PaUnreadUpdatesChip,
  PaUserBubbleView,
} from '../src/components/pa';
import { BoardSidebarSection } from '../src/components/boards/board-sidebar-section';

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    i18n: { language: 'zh-CN' },
    t: (_key: string, defaultValue?: string) => (typeof defaultValue === 'string' ? defaultValue : _key),
  }),
}));

const roots: Array<{ unmount: () => void; container: HTMLElement }> = [];

async function mount(element: ReactNode) {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => {
    root.render(element);
  });
  const handle = {
    container,
    unmount: () => {
      act(() => root.unmount());
      container.remove();
    },
  };
  roots.push(handle);
  return handle;
}

afterEach(() => {
  while (roots.length > 0) roots.pop()!.unmount();
});

describe('Hebi8 PA native StyleX components', () => {
  it('folds thought/tool/raw text behind a single-line toggle when lody_pa_say is present and falls back cleanly on 0 say', async () => {
    const onReplyTo = vi.fn();
    const sayItems: MessageContent[] = [
      { type: 'thought', text: 'internal reasoning line' },
      {
        type: 'tool_call',
        toolCallId: 'tc-status',
        title: 'lody_session_status_many',
        status: 'completed',
      },
      { type: 'text', text: 'raw scratch text' },
      {
        type: 'tool_call',
        toolCallId: 'tc-say-1',
        title: 'lody_pa_say',
        status: 'completed',
        _meta: {
          lody: {
            paSay: {
              spokeId: 'say_aa11bb22',
              parts: ['第一条气泡', '第二条气泡'],
              replyTo: 'u-1',
            },
          },
        },
      },
    ];

    const quoteLookup = new Map([['u-1', { from: 'user' as const, quote: '帮我看下状态' }]]);
    const view = await mount(
      <PaAssistantTurnView
        items={sayItems}
        durationSeconds={4}
        quoteLookup={quoteLookup}
        onReplyTo={onReplyTo}
      />
    );

    const toggle = view.container.querySelector('[data-testid="pa-work-toggle"]') as HTMLButtonElement;
    expect(toggle.textContent).toContain('工作了 4s');
    // Traces are hidden until clicked.
    expect(view.container.querySelector('[data-testid="pa-work-trace"]')).toBeNull();
    expect(view.container.textContent).not.toContain('internal reasoning line');

    const bubbles = [...view.container.querySelectorAll('[data-testid="pa-say-bubble"]')];
    expect(bubbles).toHaveLength(2);
    expect(bubbles[0]?.textContent).toContain('帮我看下状态');
    expect(bubbles[0]?.textContent).toContain('第一条气泡');
    expect(bubbles[1]?.textContent).toContain('第二条气泡');

    // Expand folded trace.
    await act(async () => {
      toggle.click();
    });
    const trace = view.container.querySelector('[data-testid="pa-work-trace"]');
    expect(trace?.textContent).toContain('internal reasoning line');
    expect(trace?.textContent).toContain('lody_session_status_many');

    // Trigger reply on bubble #2.
    const replyBtn = view.container.querySelector(
      '[data-testid="pa-reply-btn-say_aa11bb22-1"]'
    ) as HTMLButtonElement;
    await act(async () => {
      replyBtn.click();
    });
    expect(onReplyTo).toHaveBeenCalledWith({
      targetId: 'say_aa11bb22',
      from: 'pa',
      quote: '第二条气泡',
    });

    // 0-say fallback renders visible text on main rail (still stripping thought).
    const fallback = await mount(
      <PaAssistantTurnView
        items={[
          { type: 'thought', text: 'hidden thought' },
          { type: 'text', text: '普通直出回复正文' },
        ]}
      />
    );
    expect(fallback.container.querySelector('[data-testid="pa-assistant-fallback"]')?.textContent).toBe(
      '普通直出回复正文'
    );
  });

  it('renders user bubble delivery cues (holding flush button, queued clock, reply quote, reactions)', async () => {
    const onFlushHold = vi.fn();
    const view = await mount(
      <div>
        <PaUserBubbleView
          turnId="u-hold"
          text="连打第二句"
          paDelivery="holding"
          onFlushHold={onFlushHold}
        />
        <PaUserBubbleView
          turnId="u-queue"
          text="推理中途补一句"
          paDelivery="queued_mid_round"
          paReplyTo={{
            targetId: 'sess-child',
            from: 'session_card',
            linkedSessionId: 'sess-child',
            quote: 'fix-pr-184',
          }}
          reactions={['👍']}
        />
      </div>
    );

    const flushBtn = view.container.querySelector(
      '[data-testid="pa-flush-hold-u-hold"]'
    ) as HTMLButtonElement;
    expect(flushBtn).not.toBeNull();
    await act(async () => {
      flushBtn.click();
    });
    expect(onFlushHold).toHaveBeenCalledTimes(1);

    expect(view.container.querySelector('[data-testid="pa-queued-clock-u-queue"]')).not.toBeNull();
    expect(view.container.querySelector('[data-testid="pa-user-bubble-u-queue"]')?.textContent).toContain(
      'fix-pr-184'
    );
    expect(view.container.querySelector('[data-testid="pa-reactions-u-queue"]')?.textContent).toBe('👍');
  });

  it('renders quiet clickable fold divider without raw node IDs', async () => {
    const onFocusNode = vi.fn();
    const view = await mount(
      <PaFoldRolloverDivider
        meta={{
          kind: 'pa_fold_rollover',
          trigger: 'manual',
          status: 'done',
          nodeId: 'seg_1234abcd',
          usedBefore: 146_000,
          usedAfter: 11_000,
        }}
        onFocusNode={onFocusNode}
      />
    );

    const divider = view.container.querySelector('[data-testid="pa-fold-rollover-divider"]')!;
    expect(divider.textContent).toContain('已折叠');
    expect(divider.textContent).not.toContain('seg_1234abcd');

    const btn = divider.querySelector('button') as HTMLButtonElement;
    await act(async () => {
      btn.click();
    });
    expect(onFocusNode).toHaveBeenCalledWith('seg_1234abcd');
  });

  it('handles composer unread updates chip and reply quote chip', async () => {
    const onInspect = vi.fn();
    const onDismiss = vi.fn();
    const onClear = vi.fn();

    const hidden = await mount(
      <PaUnreadUpdatesChip unreadCount={0} onInspectUpdates={onInspect} onDismiss={onDismiss} />
    );
    expect(hidden.container.querySelector('[data-testid="pa-unread-updates-chip"]')).toBeNull();

    const visible = await mount(
      <div>
        <PaUnreadUpdatesChip unreadCount={2} onInspectUpdates={onInspect} onDismiss={onDismiss} />
        <PaReplyChip
          replyTo={{ targetId: 'say_1', from: 'pa', quote: '引用气泡内容' }}
          onClear={onClear}
        />
      </div>
    );

    const chip = visible.container.querySelector('[data-testid="pa-unread-updates-chip"]')!;
    expect(chip.textContent).toContain('2 个会话有更新');
    await act(async () => {
      (chip.querySelector('button') as HTMLButtonElement).click();
    });
    expect(onInspect).toHaveBeenCalledTimes(1);

    await act(async () => {
      (
        visible.container.querySelector('[data-testid="pa-unread-updates-dismiss"]') as HTMLButtonElement
      ).click();
    });
    expect(onDismiss).toHaveBeenCalledTimes(1);

    expect(visible.container.querySelector('[data-testid="pa-reply-chip"]')?.textContent).toContain(
      '引用气泡内容'
    );
    await act(async () => {
      (
        visible.container.querySelector('[data-testid="pa-reply-chip-clear"]') as HTMLButtonElement
      ).click();
    });
    expect(onClear).toHaveBeenCalledTimes(1);
  });

  it('supports vertical Git-Tree chevron stopPropagation, node detail, pin, raw expand, and fold action', async () => {
    const onFoldNow = vi.fn();
    const onTogglePin = vi.fn();
    const onExpandNode = vi.fn(async () => ({
      nodeId: 'seg_child1',
      kind: 'segment' as const,
      turns: [
        {
          id: 'u-1',
          role: 'user' as const,
          timestamp: '2026-12-07T08:00:00.000Z',
          text: '原始对话第一条',
        },
      ],
      hasMore: false,
      total: 1,
    }));

    const tree: PaLineTreeResult = {
      paSessionId: 'sess-pa' as SessionId,
      hostMachineId: 'mac-dev' as MachineId,
      headTurns: 3,
      inRound: false,
      pins: ['seg_top1'],
      lastDeliveredWatermarkMs: 1_700_000_000_000,
      nodes: [
        {
          id: 'seg_top1',
          kind: 'segment',
          level: 0,
          title: '最近一段工作',
          tags: [],
          coversFrom: '2026-12-07T09:00:00.000Z',
          coversTo: '2026-12-07T09:30:00.000Z',
          summary: '最近一段摘要正文',
          summaryQuality: 'written',
          pinned: true,
          covers: [],
          coveredSegments: 1,
          turnCount: 4,
        },
        {
          id: 'fld_early1',
          kind: 'fold',
          level: 1,
          title: '更早一组合并',
          tags: [],
          coversFrom: '2026-12-06T08:00:00.000Z',
          coversTo: '2026-12-06T12:00:00.000Z',
          summary: '合并节点摘要',
          summaryQuality: 'written',
          pinned: false,
          covers: ['seg_child1'],
          coveredSegments: 5,
        },
        {
          id: 'seg_child1',
          kind: 'segment',
          level: 0,
          title: '被折叠子段',
          tags: [],
          coversFrom: '2026-12-06T08:00:00.000Z',
          coversTo: '2026-12-06T09:00:00.000Z',
          summary: '子段摘要内容',
          summaryQuality: 'written',
          pinned: false,
          parentFoldId: 'fld_early1',
          covers: [],
          coveredSegments: 1,
          turnCount: 2,
        },
      ],
    };

    const view = await mount(
      <PaContextTreePanel
        tree={tree}
        onClose={vi.fn()}
        onFoldNow={onFoldNow}
        onTogglePin={onTogglePin}
        onExpandNode={onExpandNode}
      />
    );

    expect(view.container.querySelector('[data-testid="pa-tree-head-turns"]')?.textContent).toBe('3');
    // Child segment hidden while fold is collapsed.
    expect(view.container.querySelector('[data-testid="pa-tree-node-seg_child1"]')).toBeNull();

    // Clicking chevron expands children WITHOUT opening detail drawer (stopPropagation).
    const chevron = view.container.querySelector(
      '[data-testid="pa-tree-chevron-fld_early1"]'
    ) as HTMLButtonElement;
    await act(async () => {
      chevron.click();
    });
    expect(view.container.querySelector('[data-testid="pa-tree-node-seg_child1"]')).not.toBeNull();
    expect(view.container.querySelector('[data-testid="pa-tree-detail"]')).toBeNull();

    // Clicking child segment opens detail drawer with summary, pin, and raw toggle.
    const childRow = view.container.querySelector(
      '[data-testid="pa-tree-node-seg_child1"]'
    ) as HTMLElement;
    await act(async () => {
      childRow.click();
    });
    const detail = view.container.querySelector('[data-testid="pa-tree-detail"]')!;
    expect(detail.textContent).toContain('子段摘要内容');

    await act(async () => {
      (view.container.querySelector('[data-testid="pa-tree-pin-button"]') as HTMLButtonElement).click();
    });
    expect(onTogglePin).toHaveBeenCalledWith('seg_child1', true);

    await act(async () => {
      (view.container.querySelector('[data-testid="pa-tree-raw-button"]') as HTMLButtonElement).click();
    });
    expect(onExpandNode).toHaveBeenCalledWith('seg_child1', { offset: 0, limit: 20 });
    expect(view.container.querySelector('[data-testid="pa-tree-detail"]')?.textContent).toContain(
      '原始对话第一条'
    );

    await act(async () => {
      (view.container.querySelector('[data-testid="pa-tree-fold-button"]') as HTMLButtonElement).click();
    });
    expect(onFoldNow).toHaveBeenCalledTimes(1);
  });

  it('disables Hub-only hosts in PaSettingsPopover and toggles holdMs and legacyBoardsMode', async () => {
    const onSelectHost = vi.fn();
    const onChangeHoldMs = vi.fn();
    const onChangeLegacyBoardsMode = vi.fn();

    const setting: WorkspaceHebi8PaSetting = {
      v: 1,
      paSessionId: 'sess-pa' as SessionId,
      hostMachineId: 'mac-dev' as MachineId,
      legacyBoardsMode: 'readonly',
      holdMs: HEBI8_PA_DEFAULT_HOLD_MS,
    };

    const machines = [
      {
        id: 'mac-dev' as MachineId,
        name: 'devNuc',
        lanHubRole: { hosting: false },
        lanAgents: [{ id: 'agy', name: 'Antigravity', status: 'ready' }],
      },
      {
        id: 'mac-mini' as MachineId,
        name: 'Mac mini',
        lanHubRole: { hosting: false },
        lanAgents: [{ id: 'codex', name: 'Codex', status: 'ready' }],
      },
      {
        id: 'mac-hetz' as MachineId,
        name: 'hetz',
        lanHubRole: { hosting: true },
        lanAgents: [],
      },
    ] as unknown as MachineMeta[];

    const view = await mount(
      <PaSettingsPopover
        setting={setting}
        machines={machines}
        onSelectHost={onSelectHost}
        onChangeHoldMs={onChangeHoldMs}
        onChangeLegacyBoardsMode={onChangeLegacyBoardsMode}
      />
    );

    const buttons = [...view.container.querySelectorAll('button')];
    const hetzBtn = buttons.find((b) => b.textContent?.includes('hetz'))!;
    expect(hetzBtn.disabled).toBe(true);
    expect(hetzBtn.textContent).toContain('Hub');

    const miniBtn = buttons.find((b) => b.textContent?.includes('Mac mini'))!;
    expect(miniBtn.disabled).toBe(false);
    await act(async () => {
      miniBtn.click();
    });
    expect(onSelectHost).toHaveBeenCalledWith('mac-mini');

    const offHoldBtn = buttons.find((b) => b.textContent?.trim() === '关')!;
    await act(async () => {
      offHoldBtn.click();
    });
    expect(onChangeHoldMs).toHaveBeenCalledWith(0);

    const hideBoardsBtn = buttons.find((b) => b.textContent?.trim() === '隐藏')!;
    await act(async () => {
      hideBoardsBtn.click();
    });
    expect(onChangeLegacyBoardsMode).toHaveBeenCalledWith('hidden');
  });

  it('renders Hebi8PaSidebarRow and respects legacyBoardsMode hidden/readonly in BoardSidebarSection', async () => {
    const onOpenPa = vi.fn();
    const rowView = await mount(
      <Hebi8PaSidebarRow selected={false} hasUnreadMessages={true} onOpen={onOpenPa} />
    );
    const rowBtn = rowView.container.querySelector(
      '[data-testid="hebi8-pa-sidebar-row"]'
    ) as HTMLButtonElement;
    expect(rowBtn.textContent).toBe('Hebi8');
    await act(async () => {
      rowBtn.click();
    });
    expect(onOpenPa).toHaveBeenCalledTimes(1);

    const hiddenBoards = await mount(
      <BoardSidebarSection
        boards={[]}
        collapsed={false}
        legacyMode="hidden"
        onToggleCollapsed={vi.fn()}
        onOpen={vi.fn()}
        onCreate={vi.fn()}
      />
    );
    expect(hiddenBoards.container.innerHTML).toBe('');

    const readonlyBoards = await mount(
      <BoardSidebarSection
        boards={[]}
        collapsed={false}
        legacyMode="readonly"
        onToggleCollapsed={vi.fn()}
        onOpen={vi.fn()}
        onCreate={vi.fn()}
      />
    );
    expect(readonlyBoards.container.textContent).toContain('Boards');
    // Create button is hidden in readonly mode.
    expect(readonlyBoards.container.querySelector('button[aria-label="New Board"]')).toBeNull();
  });
});
