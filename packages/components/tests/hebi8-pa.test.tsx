// @vitest-environment jsdom
import { act, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  HEBI8_PA_DEFAULT_HOLD_MS,
  HEBI8_PA_DEFAULT_QUICK_REACTIONS,
  type MachineId,
  type MachineMeta,
  type MessageContent,
  type PaLineExpandResult,
  type PaLineTreeResult,
  type SessionHistory,
  type SessionHistoryParsed,
  type SessionId,
  type SessionMeta,
  type SessionStatus,
  type WorkspaceHebi8PaSetting,
  type WorkspaceId,
} from '@lody/shared';
import {
  Hebi8PaSidebarRow,
  PaAssistantTurnView,
  PaAttentionPrompts,
  PaAttentionScrollSpacer,
  PaContextTreePanel,
  PaConversationContext,
  PaFoldRolloverDivider,
  PaHeaderActions,
  PaReplyChip,
  PaSettingsPopover,
  PaStickerVisualCard,
  PaSystemWakePill,
  PaToolbarActionsPortal,
  PaUnreadUpdatesChip,
  PaUserBubbleView,
  isSafeStickerPreviewDataUrl,
  mergePaTurnUserReactions,
  resolvePaHeaderActionsMountTarget,
  selectPaAttentionPrompts,
  useHebi8Pa,
} from '../src/components/pa';
import { PopupContainerProvider } from '@lody/ui/popup-container';
import { useState } from 'react';
import { Hebi8SettingsView } from '../src/components/settings/hebi8-setting';
import { LoroSidebar } from '../src/components/loro-sidebar';
import { buildChatStreamItems } from '../src/components/ai-gui/build-chat-stream-items';
import { CreatedSessionOperationCard } from '../src/components/ai-gui/created-session-operation-card';
import { SessionLinkProvider } from '../src/components/ai-gui/session-link-context';
import { MessageRowView, buildChatVirtualRows } from '../src/components/ai-gui/view';
import { createConversationViewFromHistory } from '../src/lib/conversation-view';
import { SESSION_DEEP_LINK_EVENT } from '../src/lib/session-deep-link';
import { BoardSidebarSection } from '../src/components/boards/board-sidebar-section';
import Hebi8PaStoriesMeta, {
  AttentionPromptsBottomScrollRealComposer,
  DarkConversationWithContextTree,
  DesktopPortalToolbarLight,
  MidRoundInterleavedLight,
  NativeSurfacesInPaTurn,
  SettingsHebi8InitError,
  SettingsHebi8PageDark,
  SidebarWithRealLoroSidebar,
  StreamingAndOversizedSplitLight,
  SystemWakePillsLight,
} from '../src/stories/Hebi8Pa.stories';

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    i18n: { language: 'zh-CN' },
    t: (_key: string, defaultValue?: string) =>
      typeof defaultValue === 'string' ? defaultValue : _key,
  }),
}));

(
  globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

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
    rerender: async (nextElement: ReactNode) => {
      await act(async () => {
        root.render(nextElement);
      });
    },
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

    const toggle = view.container.querySelector(
      '[data-testid="pa-work-toggle"]'
    ) as HTMLButtonElement;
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
      targetId: 'say_aa11bb22:1',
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
    expect(
      fallback.container.querySelector('[data-testid="pa-assistant-fallback"]')?.textContent
    ).toBe('普通直出回复正文');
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
    expect(
      view.container.querySelector('[data-testid="pa-user-bubble-u-queue"]')?.textContent
    ).toContain('fix-pr-184');
    expect(view.container.querySelector('[data-testid="pa-reactions-u-queue"]')?.textContent).toBe(
      '👍'
    );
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
        visible.container.querySelector(
          '[data-testid="pa-unread-updates-dismiss"]'
        ) as HTMLButtonElement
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

  it('supports vertical Git-Tree chevron toggle, node detail, pin without selection jump, raw error retry, overlay backdrop, and fold action', async () => {
    const onFoldNow = vi.fn();
    const onTogglePin = vi.fn();
    const onClose = vi.fn();
    let failRawOnce = true;
    const onExpandNode = vi.fn(async (): Promise<PaLineExpandResult> => {
      if (failRawOnce) {
        failRawOnce = false;
        throw new Error('RPC_TIMEOUT');
      }
      return {
        type: 'pa/line-expand',
        paSessionId: 'sess-pa',
        node: { id: 'seg_child1', kind: 'segment' },
        pinned: false,
        offset: 0,
        limit: 20,
        totalTurns: 1,
        turns: [
          {
            id: 'u-1',
            role: 'user',
            timestamp: '2026-12-07T08:00:00.000Z',
            text: '原始对话第一条',
          },
        ],
        hasMore: false,
      };
    });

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
        focusedNodeId="seg_top1"
        focusSeq={1}
        overlay={true}
        onClose={onClose}
        onFoldNow={onFoldNow}
        onTogglePin={onTogglePin}
        onExpandNode={onExpandNode}
      />
    );

    expect(view.container.querySelector('[data-testid="pa-tree-head-turns"]')?.textContent).toBe(
      '3'
    );
    expect(view.container.querySelector('[data-testid="pa-tree-node-seg_child1"]')).toBeNull();
    expect(view.container.querySelector('[data-testid="pa-tree-detail"]')?.textContent).toContain(
      '最近一段摘要正文'
    );

    const chevron = view.container.querySelector(
      '[data-testid="pa-tree-chevron-fld_early1"]'
    ) as HTMLButtonElement;
    expect(chevron.tagName).toBe('BUTTON');
    expect(chevron.parentElement?.getAttribute('role')).not.toBe('button');
    expect(chevron.getAttribute('aria-expanded')).toBe('false');
    await act(async () => {
      chevron.click();
    });
    expect(chevron.getAttribute('aria-expanded')).toBe('true');
    expect(view.container.querySelector('[data-testid="pa-tree-node-seg_child1"]')).not.toBeNull();
    expect(view.container.querySelector('[data-testid="pa-tree-detail"]')?.textContent).toContain(
      '最近一段摘要正文'
    );

    const childRow = view.container.querySelector(
      '[data-testid="pa-tree-node-seg_child1"]'
    ) as HTMLElement;
    await act(async () => {
      childRow.click();
    });
    expect(view.container.querySelector('[data-testid="pa-tree-detail"]')?.textContent).toContain(
      '子段摘要内容'
    );

    await act(async () => {
      (
        view.container.querySelector('[data-testid="pa-tree-pin-button"]') as HTMLButtonElement
      ).click();
    });
    expect(onTogglePin).toHaveBeenCalledWith('seg_child1', true);

    const updatedTree: PaLineTreeResult = {
      ...tree,
      pins: ['seg_top1', 'seg_child1'],
      nodes: tree.nodes.map((node) =>
        node.id === 'seg_child1' ? { ...node, pinned: true } : node
      ),
    };
    await view.rerender(
      <PaContextTreePanel
        tree={updatedTree}
        focusedNodeId="seg_top1"
        focusSeq={1}
        overlay={true}
        onClose={onClose}
        onFoldNow={onFoldNow}
        onTogglePin={onTogglePin}
        onExpandNode={onExpandNode}
      />
    );
    expect(view.container.querySelector('[data-testid="pa-tree-detail"]')?.textContent).toContain(
      '子段摘要内容'
    );

    // Re-clicking the same folded divider increments focusSeq and re-selects seg_top1.
    await view.rerender(
      <PaContextTreePanel
        tree={updatedTree}
        focusedNodeId="seg_top1"
        focusSeq={2}
        overlay={true}
        onClose={onClose}
        onFoldNow={onFoldNow}
        onTogglePin={onTogglePin}
        onExpandNode={onExpandNode}
      />
    );
    expect(view.container.querySelector('[data-testid="pa-tree-detail"]')?.textContent).toContain(
      '最近一段摘要正文'
    );

    // Switch back to seg_child1 to continue testing raw-turns load/retry on a segment node.
    await act(async () => {
      (
        view.container.querySelector('[data-testid="pa-tree-node-seg_child1"]') as HTMLElement
      ).click();
    });
    expect(view.container.querySelector('[data-testid="pa-tree-detail"]')?.textContent).toContain(
      '子段摘要内容'
    );

    await act(async () => {
      (
        view.container.querySelector('[data-testid="pa-tree-raw-button"]') as HTMLButtonElement
      ).click();
    });
    expect(onExpandNode).toHaveBeenCalledWith('seg_child1', { offset: 0, limit: 20 });
    expect(
      view.container.querySelector('[data-testid="pa-tree-raw-error"]')?.textContent
    ).toContain('RPC_TIMEOUT');

    await act(async () => {
      (
        view.container.querySelector('[data-testid="pa-tree-raw-retry"]') as HTMLButtonElement
      ).click();
    });
    expect(view.container.querySelector('[data-testid="pa-tree-raw-error"]')).toBeNull();
    expect(view.container.querySelector('[data-testid="pa-tree-detail"]')?.textContent).toContain(
      '原始对话第一条'
    );

    await act(async () => {
      (
        view.container.querySelector('[data-testid="pa-tree-fold-button"]') as HTMLButtonElement
      ).click();
    });
    expect(onFoldNow).toHaveBeenCalledTimes(1);

    const panelEl = view.container.querySelector(
      '[data-testid="pa-context-tree-panel"]'
    ) as HTMLElement;
    expect(panelEl.getAttribute('role')).toBe('dialog');
    expect(panelEl.getAttribute('aria-modal')).toBe('true');

    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });
    expect(onClose).toHaveBeenCalledTimes(1);

    await act(async () => {
      (
        view.container.querySelector(
          '[data-testid="pa-context-tree-backdrop"]'
        ) as HTMLButtonElement
      ).click();
    });
    expect(onClose).toHaveBeenCalledTimes(2);
  });

  it('renders exactly one reply action on CreatedSessionOperationCard inside PA assistant turn', async () => {
    const onReplyTo = vi.fn();
    const onNavigateSession = vi.fn();
    const childSessionId = 'sess-child-1' as SessionId;
    const items: MessageContent[] = [
      {
        type: 'operation_progress',
        operationId: 'op-1',
        kind: 'create',
        status: 'running',
        targetSessionId: childSessionId,
        targetTitle: 'fix-pr-184',
      } as unknown as MessageContent,
      {
        type: 'tool_call',
        toolCallId: 'tc-say-card',
        title: 'lody_pa_say',
        status: 'completed',
        _meta: {
          lody: {
            paSay: {
              spokeId: 'say_card0001',
              parts: ['已经派给子会话。'],
            },
          },
        },
      },
    ];

    const view = await mount(
      <PaConversationContext.Provider
        value={{
          isPa: true,
          messageStyle: 'lody',
          displayName: 'Hebi8',
          avatar: '',
          quickReactions: HEBI8_PA_DEFAULT_QUICK_REACTIONS,
          reactionsByTargetId: new Map(),
          userReactionsByTargetId: new Map(),
          quoteLookupByTargetId: new Map(),
          onFocusTreeNode: vi.fn(),
          onReplyTo,
          onToggleReaction: vi.fn(),
          onFlushHold: vi.fn(),
        }}
      >
        <PaAssistantTurnView
          items={items}
          onReplyTo={onReplyTo}
          sessionCards={[
            {
              id: childSessionId,
              sessionId: childSessionId,
              title: 'fix-pr-184',
              element: (
                <CreatedSessionOperationCard
                  sessionId={childSessionId}
                  fallbackTitle="fix-pr-184"
                  status="running"
                  onNavigateSession={onNavigateSession}
                />
              ),
            },
          ]}
        />
      </PaConversationContext.Provider>
    );

    const quoteButtons = [...view.container.querySelectorAll('button[aria-label="引用会话"]')];
    expect(quoteButtons).toHaveLength(1);
    await act(async () => {
      (quoteButtons[0] as HTMLButtonElement).click();
    });
    expect(onReplyTo).toHaveBeenCalledWith({
      targetId: childSessionId,
      from: 'session_card',
      linkedSessionId: childSessionId,
      quote: 'fix-pr-184',
    });
  });

  it('disables Hub-only hosts even with protocolCapabilities, falls back unnamed devices, closes on Escape, and toggles 3-state legacyBoardsMode', async () => {
    const onSelectHost = vi.fn();
    const onChangeHoldMs = vi.fn();
    const onChangeLegacyBoardsMode = vi.fn();
    const onClose = vi.fn();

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
        id: 'mac-unnamed-uuid-9999' as MachineId,
        name: '   ',
        lanHubRole: { hosting: false },
        lanAgents: [{ id: 'codex', name: 'Codex', status: 'ready' }],
      },
      {
        id: 'mac-hetz' as MachineId,
        name: 'hetz',
        lanHubRole: { hosting: true },
        lanAgents: [],
        protocolCapabilities: ['acp_v1'],
      },
    ] as unknown as MachineMeta[];

    const view = await mount(
      <PaSettingsPopover
        setting={setting}
        machines={machines}
        onClose={onClose}
        onSelectHost={onSelectHost}
        onChangeHoldMs={onChangeHoldMs}
        onChangeLegacyBoardsMode={onChangeLegacyBoardsMode}
      />
    );

    const buttons = [...view.container.querySelectorAll('button')];
    const hetzBtn = buttons.find((b) => b.textContent?.includes('hetz'))!;
    expect(hetzBtn.disabled).toBe(true);
    expect(hetzBtn.textContent).toContain('Hub');

    const unnamedBtn = buttons.find((b) => b.textContent?.includes('未命名设备'))!;
    expect(unnamedBtn).toBeDefined();
    expect(view.container.textContent).not.toContain('mac-unnamed-uuid-9999');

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

    const activeBoardsBtn = buttons.find((b) => b.textContent?.trim() === '完整')!;
    await act(async () => {
      activeBoardsBtn.click();
    });
    expect(onChangeLegacyBoardsMode).toHaveBeenCalledWith('active');

    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('renders Hebi8PaSidebarRow and enforces hidden/readonly write guards in BoardSidebarSection', async () => {
    const onOpenPa = vi.fn();
    const onOpenBoard = vi.fn();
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

    const sampleBoard = {
      id: 'bd-legacy-1',
      name: 'Legacy Board',
      coordinatorSessionId: 'sess-coord-1' as SessionId,
      activity: { isWaitingPermission: false, isWorking: false, hasUnreadMessages: false },
    };
    const boardActions = {
      onRename: vi.fn(),
      onCopyUrl: vi.fn(),
      onShare: vi.fn(),
      onArchive: vi.fn(),
    };

    const hiddenBoards = await mount(
      <BoardSidebarSection
        boards={[sampleBoard]}
        collapsed={false}
        legacyMode="hidden"
        actions={boardActions}
        onToggleCollapsed={vi.fn()}
        onOpen={onOpenBoard}
        onCreate={vi.fn()}
      />
    );
    expect(hiddenBoards.container.innerHTML).toBe('');

    const readonlyBoards = await mount(
      <BoardSidebarSection
        boards={[sampleBoard]}
        collapsed={false}
        legacyMode="readonly"
        actions={boardActions}
        onToggleCollapsed={vi.fn()}
        onOpen={onOpenBoard}
        onCreate={vi.fn()}
      />
    );
    expect(readonlyBoards.container.textContent).toContain('Boards');
    expect(readonlyBoards.container.textContent).toContain('Legacy Board');
    expect(readonlyBoards.container.querySelector('button[aria-label="New board"]')).toBeNull();
    expect(readonlyBoards.container.querySelector('button[aria-label="Archive Board"]')).toBeNull();

    const boardRow = readonlyBoards.container.querySelector(
      '[data-id="bd-legacy-1"]'
    ) as HTMLElement;
    await act(async () => {
      boardRow.click();
    });
    expect(onOpenBoard).toHaveBeenCalledWith(sampleBoard);
  });

  it('keeps Hebi8Pa story free of explanatory copy/raw session IDs and isolates focus under narrow overlay drawer with Escape restore', async () => {
    const originalMatchMedia = window.matchMedia;
    Object.defineProperty(window, 'matchMedia', {
      configurable: true,
      writable: true,
      value: (query: string) => ({
        matches: query === '(max-width: 859px)',
        media: query,
        onchange: null,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        addListener: vi.fn(),
        removeListener: vi.fn(),
        dispatchEvent: vi.fn(),
      }),
    });

    try {
      const StoryComponent = Hebi8PaStoriesMeta.component!;
      const view = await mount(
        <StoryComponent themeMode="dark" {...(DarkConversationWithContextTree.args ?? {})} />
      );

      expect(view.container.textContent).not.toContain('未调用 lody_pa_say');
      expect(view.container.textContent).toContain(
        '已完成 devNuc 与 Mac mini 的回归状态核对，当前无阻塞项。'
      );

      // Narrow overlay drawer marks the underlying stream/composer column inert.
      const composer = view.container.querySelector(
        '[data-testid="story-pa-composer-input"]'
      ) as HTMLElement;
      expect(composer.closest('[inert]')).not.toBeNull();
      const drawer = view.container.querySelector(
        '[data-testid="pa-context-tree-panel"]'
      ) as HTMLElement;
      expect(drawer.getAttribute('data-pa-tree-overlay')).toBe('true');

      // Pressing Escape closes the overlay drawer, clears inert, and returns focus to header tree button.
      await act(async () => {
        window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      });
      expect(view.container.querySelector('[data-testid="pa-context-tree-panel"]')).toBeNull();
      expect(composer.closest('[inert]')).toBeNull();
      const treeToggleBtn = view.container.querySelector(
        '[data-testid="pa-header-tree-toggle"]'
      ) as HTMLButtonElement;
      expect(document.activeElement).toBe(treeToggleBtn);

      // Clicking the created session card shows human-readable title only (no raw sessionId).
      const cardButton = [...view.container.querySelectorAll('button')].find((btn) =>
        btn.textContent?.includes('devNuc · Lody 回归测试')
      ) as HTMLButtonElement;
      expect(cardButton).toBeDefined();
      await act(async () => {
        cardButton.click();
      });
      const openedNotice = view.container.querySelector(
        '[data-testid="story-opened-session"]'
      ) as HTMLElement;
      expect(openedNotice.textContent).toBe('devNuc · Lody 回归测试');
      expect(openedNotice.textContent).not.toContain('sess-dev-regression');

      // Clicking the folded divider opens the tree, selecting another node works, and re-clicking the same divider re-focuses it.
      const dividerButton = view.container.querySelector(
        '[data-testid="pa-fold-rollover-divider"] button'
      ) as HTMLButtonElement;
      expect(dividerButton).not.toBeNull();
      await act(async () => {
        dividerButton.click();
      });
      expect(view.container.querySelector('[data-testid="pa-tree-detail"]')?.textContent).toContain(
        'LAN Hub 稳定性排查与 PA 协议拍板'
      );
      await act(async () => {
        (
          view.container.querySelector('[data-testid="pa-tree-node-fld_ee55ff66"]') as HTMLElement
        ).click();
      });
      expect(view.container.querySelector('[data-testid="pa-tree-detail"]')?.textContent).toContain(
        '早期架构探讨与 Fold-Rollover 预算收敛'
      );
      await act(async () => {
        dividerButton.click();
      });
      expect(view.container.querySelector('[data-testid="pa-tree-detail"]')?.textContent).toContain(
        'LAN Hub 稳定性排查与 PA 协议拍板'
      );
    } finally {
      Object.defineProperty(window, 'matchMedia', {
        configurable: true,
        writable: true,
        value: originalMatchMedia,
      });
    }
  });

  it('supports lody and telegram message styles, per-message timestamps, Markdown rendering, copy action, and bidirectional emoji reactions', async () => {
    const onToggleReaction = vi.fn();
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText },
    });

    const items: MessageContent[] = [
      {
        type: 'tool_call',
        toolCallId: 'tc-agy-say',
        toolName: 'mcp_lody_lody_pa_say',
        title: 'Send reply',
        status: 'completed',
        _meta: {
          lody: {
            paSay: {
              spokeId: 'say_tg01',
              parts: ['第一段含 **加粗** 和 `code`', '第二段紧跟气泡'],
              timestamp: '2026-12-07T09:30:00.000Z',
            },
          },
        },
      },
    ];

    const tgView = await mount(
      <PaConversationContext.Provider
        value={{
          isPa: true,
          messageStyle: 'telegram',
          displayName: 'Hebi8',
          avatar: '🐍',
          quickReactions: ['👍', '🎉'],
          reactionsByTargetId: new Map([['u-tg-1', ['👀']]]),
          userReactionsByTargetId: new Map([['say_tg01', ['👍']]]),
          quoteLookupByTargetId: new Map(),
          userProfile: { name: 'Dreaife', image: null },
          onFocusTreeNode: vi.fn(),
          onReplyTo: vi.fn(),
          onToggleReaction,
          onFlushHold: vi.fn(),
        }}
      >
        <div>
          <PaUserBubbleView
            turnId="u-tg-1"
            text="检查 `devNuc` 状态"
            timestamp="2026-12-07T09:29:00.000Z"
            paDelivery="delivered"
            nextSameRole={true}
          />
          <PaUserBubbleView
            turnId="u-tg-2"
            text="顺便看下日志"
            timestamp="2026-12-07T09:29:15.000Z"
            paDelivery="delivered"
            nextSameRole={false}
          />
          <PaAssistantTurnView turnId="a-tg-1" items={items} timestamp="2026-12-07T09:30:00.000Z" />
        </div>
      </PaConversationContext.Provider>
    );

    expect(tgView.container.querySelectorAll('[data-testid="pa-avatar-user"]')).toHaveLength(1);
    expect(tgView.container.querySelectorAll('[data-testid="pa-avatar-pa"]')).toHaveLength(1);
    expect(tgView.container.querySelector('[data-testid="pa-avatar-pa"]')?.textContent).toBe('🐍');

    expect(tgView.container.querySelectorAll('[data-testid="pa-user-timestamp"]')).toHaveLength(2);
    expect(tgView.container.querySelectorAll('[data-testid="pa-bubble-timestamp"]')).toHaveLength(
      2
    );

    expect(tgView.container.querySelector('strong')?.textContent).toBe('加粗');
    expect(tgView.container.querySelector('code')?.textContent).toBe('devNuc');

    const copyBtn = tgView.container.querySelector(
      '[data-testid="pa-copy-btn-say_tg01-0"]'
    ) as HTMLButtonElement;
    await act(async () => {
      copyBtn.click();
    });
    expect(writeText).toHaveBeenCalledWith('第一段含 **加粗** 和 `code`');

    const reactTrigger = tgView.container.querySelector(
      '[data-testid="pa-react-trigger-say_tg01-0"]'
    ) as HTMLButtonElement;
    await act(async () => {
      reactTrigger.click();
    });
    const partyOpt = tgView.container.querySelector(
      '[data-testid="pa-reaction-option-say_tg01-0-🎉"]'
    ) as HTMLButtonElement;
    await act(async () => {
      partyOpt.click();
    });
    expect(onToggleReaction).toHaveBeenCalledWith(
      expect.objectContaining({
        turnId: 'a-tg-1',
        targetId: 'say_tg01',
        emoji: '🎉',
        active: true,
      })
    );

    const existingPill = tgView.container.querySelector(
      '[data-testid="pa-reaction-pill-say_tg01-👍"]'
    ) as HTMLButtonElement;
    await act(async () => {
      existingPill.click();
    });
    expect(onToggleReaction).toHaveBeenCalledWith(
      expect.objectContaining({
        turnId: 'a-tg-1',
        targetId: 'say_tg01',
        emoji: '👍',
        active: false,
      })
    );
  });

  it('filters low-stimulus attention prompts by excluding background workers/board/schedule sessions while keeping direct PA permission blockers', async () => {
    const paSessionId = 'sess-pa' as SessionId;
    const setting = { paSessionId, attentionPromptScope: 'low_stimulus' as const };
    const mkSession = (id: string, extra: Partial<SessionMeta> = {}): SessionMeta =>
      ({
        id: id as SessionId,
        title: id,
        machineId: 'mac-dev' as MachineId,
        lastMessageAt: 2_000,
        lastReadAt: 1_000,
        status: { type: 'idle' } as SessionStatus,
        ...extra,
      }) as SessionMeta;

    const sessions: SessionMeta[] = [
      mkSession(paSessionId),
      mkSession('sess-pa-worker-idle', { openedBySessionId: paSessionId }),
      mkSession('sess-pa-worker-err', {
        openedBySessionId: paSessionId,
        lastHandledUserMsgId: 'u-err',
        lastFailedUserMsgId: 'u-err',
      }),
      mkSession('sess-pa-worker-perm', {
        openedBySessionId: paSessionId,
        status: { type: 'requestPermission' } as SessionStatus,
      }),
      mkSession('sess-deep-child', {
        parentSessionId: 'sess-standalone-1' as SessionId,
        status: { type: 'requestPermission' } as SessionStatus,
      }),
      mkSession('sess-board', {
        boardId: 'bd-1' as SessionMeta['boardId'],
        status: { type: 'requestPermission' } as SessionStatus,
      }),
      mkSession('sess-schedule', {
        scheduleId: 'sched-1',
        lastHandledUserMsgId: 'u-sched',
        lastFailedUserMsgId: 'u-sched',
      }),
      mkSession('sess-archived', {
        isArchived: true,
        status: { type: 'requestPermission' } as SessionStatus,
      }),
      mkSession('sess-standalone-unread', { lastMessageAt: 3_000, lastReadAt: 1_000 }),
      mkSession('sess-standalone-seen', { lastMessageAt: 1_500, lastReadAt: 1_000 }),
    ];

    const unreadIds = new Set(sessions.map((s) => s.id));
    const lowStim = selectPaAttentionPrompts({
      setting,
      allSessions: sessions,
      unreadSessionIds: unreadIds,
      lowStimulusMode: true,
      familyReadThrough: (id) => (id === 'sess-standalone-seen' ? 2_000 : 1_000),
    });

    expect(lowStim.blockerSessions.map((s) => s.id)).toEqual(['sess-pa-worker-perm']);
    expect(lowStim.unreadStandaloneSessions.map((s) => s.id)).toEqual(['sess-standalone-unread']);
    expect(lowStim.prompts).toHaveLength(2);

    const blockersOnly = selectPaAttentionPrompts({
      setting: { paSessionId, attentionPromptScope: 'blockers_only' },
      allSessions: sessions,
      unreadSessionIds: unreadIds,
    });
    expect(blockersOnly.prompts.map((p) => p.kind)).toEqual(['blockers']);

    const off = selectPaAttentionPrompts({
      setting: { paSessionId, attentionPromptScope: 'off' },
      allSessions: sessions,
      unreadSessionIds: unreadIds,
    });
    expect(off.prompts).toEqual([]);

    const onSelect = vi.fn();
    const onDismiss = vi.fn();
    const promptView = await mount(
      <PaAttentionPrompts
        prompts={lowStim.prompts}
        onSelectPrompt={onSelect}
        onDismissPrompt={onDismiss}
      />
    );
    await act(async () => {
      (
        promptView.container.querySelector(
          '[data-testid="pa-attention-trigger-blockers"]'
        ) as HTMLButtonElement
      ).click();
    });
    expect(onSelect).toHaveBeenCalledWith(lowStim.prompts[0]);

    await act(async () => {
      (
        promptView.container.querySelector(
          '[data-testid="pa-attention-dismiss-unread"]'
        ) as HTMLButtonElement
      ).click();
    });
    expect(onDismiss).toHaveBeenCalledWith('unread');
  });

  it('positions Hebi8PaSidebarRow directly below New chat in LoroSidebar and supports Settings > Hebi8 + Popover jump', async () => {
    const sidebarView = await mount(
      <LoroSidebar
        activeNav="home"
        onSelectNav={vi.fn()}
        labels={{ home: 'New chat' }}
        workspaces={[]}
        afterHomeNavContent={
          <Hebi8PaSidebarRow selected={true} displayName="小蛇" avatar="🐍" onOpen={vi.fn()} />
        }
        sections={[]}
      />
    );
    const navButtons = [...sidebarView.container.querySelectorAll('button')];
    const newChatIndex = navButtons.findIndex((btn) => btn.textContent?.includes('New chat'));
    const hebi8Index = navButtons.findIndex(
      (btn) => btn.getAttribute('data-testid') === 'hebi8-pa-sidebar-row'
    );
    expect(newChatIndex).toBeGreaterThanOrEqual(0);
    expect(hebi8Index).toBe(newChatIndex + 1);
    expect(navButtons[hebi8Index]?.textContent).toContain('小蛇');

    const onChangeMessageStyle = vi.fn();
    const onOpenAllSettings = vi.fn();
    const setting: WorkspaceHebi8PaSetting = {
      v: 1,
      paSessionId: 'sess-pa' as SessionId,
      hostMachineId: 'mac-dev' as MachineId,
      legacyBoardsMode: 'readonly',
      holdMs: HEBI8_PA_DEFAULT_HOLD_MS,
      messageStyle: 'lody',
      displayName: 'Hebi8',
      avatar: '',
      quickReactions: [...HEBI8_PA_DEFAULT_QUICK_REACTIONS],
      reactionWakeMode: 'silent',
      attentionPromptScope: 'low_stimulus',
    };
    const machines = [
      {
        id: 'mac-dev' as MachineId,
        name: 'devNuc',
        lanHubRole: { hosting: false },
        lanAgents: [{ id: 'agy', name: 'Antigravity', status: 'ready' }],
      },
      {
        id: 'mac-hetz' as MachineId,
        name: 'hetz',
        lanHubRole: { hosting: true },
        lanAgents: [],
      },
    ] as unknown as MachineMeta[];

    const popoverView = await mount(
      <PaSettingsPopover
        setting={setting}
        machines={machines}
        onSelectHost={vi.fn()}
        onChangeHoldMs={vi.fn()}
        onChangeMessageStyle={onChangeMessageStyle}
        onOpenAllSettings={onOpenAllSettings}
      />
    );
    await act(async () => {
      (
        popoverView.container.querySelector(
          '[data-testid="pa-style-telegram"]'
        ) as HTMLButtonElement
      ).click();
      (
        popoverView.container.querySelector(
          '[data-testid="pa-open-all-settings"]'
        ) as HTMLButtonElement
      ).click();
    });
    expect(onChangeMessageStyle).toHaveBeenCalledWith('telegram');
    expect(onOpenAllSettings).toHaveBeenCalledTimes(1);

    const onInitialize = vi.fn();
    const uninitView = await mount(
      <Hebi8SettingsView
        setting={null}
        machines={machines}
        onInitialize={onInitialize}
        onUpdateSettings={vi.fn()}
        onSwitchHost={vi.fn()}
      />
    );
    await act(async () => {
      (
        uninitView.container.querySelector(
          '[data-testid="hebi8-settings-initialize"]'
        ) as HTMLButtonElement
      ).click();
    });
    expect(onInitialize).toHaveBeenCalledTimes(1);

    const onUpdateSettings = vi.fn();
    const settingsView = await mount(
      <Hebi8SettingsView
        setting={setting}
        machines={machines}
        onlineMachineIds={new Set(['mac-dev' as MachineId])}
        onUpdateSettings={onUpdateSettings}
        onSwitchHost={vi.fn()}
      />
    );
    await act(async () => {
      (
        settingsView.container.querySelector(
          '[data-testid="hebi8-setting-style-telegram"]'
        ) as HTMLButtonElement
      ).click();
      (
        settingsView.container.querySelector(
          '[data-testid="hebi8-setting-wake-confirm_only"]'
        ) as HTMLButtonElement
      ).click();
      (
        settingsView.container.querySelector(
          '[data-testid="hebi8-setting-attention-blockers_only"]'
        ) as HTMLButtonElement
      ).click();
    });
    expect(onUpdateSettings).toHaveBeenCalledWith({ messageStyle: 'telegram' });
    expect(onUpdateSettings).toHaveBeenCalledWith({ reactionWakeMode: 'confirm_only' });
    expect(onUpdateSettings).toHaveBeenCalledWith({ attentionPromptScope: 'blockers_only' });
    expect(
      (
        settingsView.container.querySelector(
          '[data-testid="hebi8-setting-host-mac-hetz"]'
        ) as HTMLButtonElement
      ).disabled
    ).toBe(true);
  });

  it('preserves native interactive surfaces, session link pills, file links, and delegation cards inside lody_pa_say turns', async () => {
    const onNavigateSession = vi.fn();
    const onFilePathClick = vi.fn();
    const deepLinks: string[] = [];
    const onDeepLink = (event: Event) => {
      const detail = (event as CustomEvent<string>).detail;
      if (typeof detail === 'string') deepLinks.push(detail);
    };
    window.addEventListener(SESSION_DEEP_LINK_EVENT, onDeepLink);

    try {
      const items: MessageContent[] = [
        { type: 'thought', text: 'internal reasoning hidden until toggle' },
        {
          type: 'tool_call',
          toolCallId: 'tc-read-bg',
          toolName: 'read_file',
          title: 'Read package.json',
          status: 'completed',
        },
        {
          type: 'tool_call',
          toolCallId: 'tc-say-first',
          toolName: 'mcp_lody_lody_pa_say',
          title: 'Send reply',
          status: 'completed',
          _meta: {
            lody: {
              paSay: {
                spokeId: 'say_first_1',
                parts: [
                  '先看下 [@回归测试](lody://session/sess-target-1?workspace=ws-1) 和 [view.tsx](/data/repo/view.tsx)',
                ],
                timestamp: '2026-12-07T10:20:01.000Z',
              },
            },
          },
        },
        {
          type: 'tool_call',
          toolCallId: 'tc-widget-1',
          toolName: 'mcp_lody_lody_show_widget',
          title: 'Show cluster panel',
          status: 'completed',
          rawInput: {
            title: 'Cluster Status',
            widget_code: '<div>All services green</div>',
            toolSummary: 'Show cluster panel',
          },
        },
        {
          type: 'tool_call',
          toolCallId: 'tc-create-1',
          toolName: 'mcp_lody_lody_session_create',
          title: 'Create worker session',
          status: 'completed',
          rawInput: {
            title: 'devNuc · 回归测试',
            toolSummary: 'Create worker session',
          },
          rawOutput: {
            sessionId: 'sess-created-1',
            title: 'devNuc · 回归测试',
            status: 'running',
          },
        },
        {
          type: 'tool_call',
          toolCallId: 'tc-chat-1',
          toolName: 'mcp_lody_lody_session_chat',
          title: 'Ask reviewer session',
          status: 'completed',
          rawOutput: {
            sessionId: 'sess-chat-2',
            title: 'Mac mini · 审查',
            status: 'succeeded',
            reply: '审查通过，无阻断项',
          },
        },
        {
          type: 'image',
          imageId: 'img-test-1',
          mimeType: 'image/png',
          fileName: 'cluster.png',
          sizeBytes: 128,
        },
        {
          type: 'system_notice',
          name: 'agent_role_proposal',
          meta: {
            roleId: 'role-qa-1',
            requesterUserId: 'user-1',
            command: {
              action: 'create',
              requestId: 'req-1',
              name: 'QA Runner',
              machineId: 'mac-dev',
              agentConfigId: 'cfg-1',
            },
          },
        },
        {
          type: 'tool_call',
          toolCallId: 'tc-say-second',
          toolName: 'mcp_lody_lody_pa_say',
          title: 'Send second reply',
          status: 'completed',
          _meta: {
            lody: {
              paSay: {
                spokeId: 'say_second_2',
                parts: ['上面所有原生卡片和会话胶囊都已经放行展示'],
                timestamp: '2026-12-07T10:20:05.000Z',
              },
            },
          },
        },
      ];

      const renderNative = (nativeItem: MessageContent) => {
        if (nativeItem.type === 'image') {
          return <div data-testid="test-uploaded-image">uploaded-image</div>;
        }
        if (nativeItem.type === 'system_notice') {
          return <div data-testid="test-proposal-card">{nativeItem.name}</div>;
        }
        return null;
      };

      const view = await mount(
        <SessionLinkProvider enabled>
          <PaAssistantTurnView
            turnId="turn-native-1"
            sessionId={'sess-pa' as SessionId}
            items={items}
            durationSeconds={5}
            surfaceKey="review+widget"
            onNavigateSession={onNavigateSession}
            onFilePathClick={onFilePathClick}
            renderNativeItem={renderNative}
          />
        </SessionLinkProvider>
      );

      expect(view.container.textContent).not.toContain('internal reasoning hidden until toggle');
      expect(view.container.textContent).not.toContain('Read package.json');

      const bubbles = [...view.container.querySelectorAll('[data-testid="pa-say-bubble"]')];
      expect(bubbles).toHaveLength(2);

      const sessionLinkBtn = view.container.querySelector(
        '[data-session-link="sess-target-1"]'
      ) as HTMLButtonElement | null;
      expect(sessionLinkBtn).not.toBeNull();
      expect(sessionLinkBtn?.textContent).toContain('回归测试');
      await act(async () => {
        sessionLinkBtn?.click();
      });
      expect(deepLinks).toContain('lody://session/sess-target-1?workspace=ws-1');

      const fileLinkBtn = [...view.container.querySelectorAll('button, a')].find((el) =>
        el.textContent?.includes('view.tsx')
      ) as HTMLElement | undefined;
      expect(fileLinkBtn).toBeDefined();
      await act(async () => {
        fileLinkBtn?.click();
      });
      expect(onFilePathClick).toHaveBeenCalledWith('/data/repo/view.tsx');

      const widgetFrame = view.container.querySelector('iframe[title="Cluster Status"]');
      expect(widgetFrame).not.toBeNull();

      const createdCard = view.container.querySelector(
        '[data-session-relation-card="opened"]'
      ) as HTMLElement | null;
      expect(createdCard).not.toBeNull();
      expect(createdCard?.textContent).toContain('devNuc · 回归测试');
      const createdCardBtn = createdCard?.querySelector('button') as HTMLButtonElement | null;
      await act(async () => {
        createdCardBtn?.click();
      });
      expect(onNavigateSession).toHaveBeenCalledWith({ sessionId: 'sess-created-1' });

      const replyCard = view.container.querySelector('[data-operation-reply-card="succeeded"]');
      expect(replyCard).not.toBeNull();
      expect(replyCard?.textContent).toContain('Mac mini · 审查');
      expect(replyCard?.textContent).toContain('审查通过，无阻断项');

      expect(view.container.querySelector('[data-testid="test-uploaded-image"]')).not.toBeNull();
      expect(view.container.querySelector('[data-testid="test-proposal-card"]')).not.toBeNull();

      const orderedNodes = [
        ...view.container.querySelectorAll(
          '[data-testid="pa-say-bubble"], [data-testid="pa-native-surface"]'
        ),
      ];
      expect(orderedNodes[0]).toBe(bubbles[0]);
      expect(orderedNodes[orderedNodes.length - 1]).toBe(bubbles[1]);
      expect(orderedNodes.length).toBe(7);

      await view.rerender(
        <SessionLinkProvider enabled>
          <PaAssistantTurnView
            turnId="turn-native-1"
            sessionId={'sess-pa' as SessionId}
            items={items}
            durationSeconds={5}
            surfaceKey="review+widget"
            suppressedDelegationSessionIds={new Set(['sess-created-1'])}
            onNavigateSession={onNavigateSession}
            onFilePathClick={onFilePathClick}
            renderNativeItem={renderNative}
          />
        </SessionLinkProvider>
      );
      expect(view.container.querySelector('[data-session-relation-card="opened"]')).toBeNull();
      expect(
        view.container.querySelector('[data-operation-reply-card="succeeded"]')
      ).not.toBeNull();

      const userView = await mount(
        <SessionLinkProvider enabled>
          <PaUserBubbleView
            turnId="u-link-1"
            text="看下 [@子会话](lody://session/sess-user-link?workspace=ws-1)"
            attachments={<div data-testid="user-attachment-preview">img.png</div>}
          />
        </SessionLinkProvider>
      );
      expect(
        userView.container.querySelector('[data-testid="user-attachment-preview"]')
      ).not.toBeNull();
      const userSessionBtn = userView.container.querySelector(
        '[data-session-link="sess-user-link"]'
      ) as HTMLButtonElement | null;
      expect(userSessionBtn).not.toBeNull();
      await act(async () => {
        userSessionBtn?.click();
      });
      expect(deepLinks).toContain('lody://session/sess-user-link?workspace=ws-1');

      const assistantWidgetOnly: SessionHistoryParsed = {
        id: 'a-widget-only',
        role: 'assistant',
        timestamp: '2026-12-07T10:21:00.000Z',
        finished: true,
        items: [
          {
            type: 'tool_call',
            toolCallId: 'tc-widget-only',
            toolName: 'mcp_lody_lody_show_widget',
            title: 'Show panel',
            status: 'completed',
            rawInput: {
              title: 'Solo Panel',
              widget_code: '<div>Solo</div>',
              toolSummary: 'Show panel',
            },
          },
        ],
      };
      const adjacentSystemProgress: SessionHistoryParsed = {
        id: 'sys-op-1',
        role: 'system',
        timestamp: '2026-12-07T10:21:01.000Z',
        items: [
          {
            type: 'operation_progress',
            operationId: 'op-1',
            operationKind: 'session_create',
            items: [
              {
                label: 'devNuc · 回归测试',
                status: 'running',
                target: { sessionId: 'sess-created-1' as SessionId },
              },
            ],
          },
        ],
      };
      const gatedOffRows = buildChatVirtualRows({
        items: [
          {
            type: 'message',
            sessionId: 'sess-pa' as SessionId,
            message: assistantWidgetOnly,
            turnIndex: 0,
          },
          {
            type: 'message',
            sessionId: 'sess-pa' as SessionId,
            message: adjacentSystemProgress,
            turnIndex: 1,
          },
        ],
        lastAssistantMessageId: 'a-widget-only',
        expansionVersion: 0,
        surfaceKey: '',
        paMode: true,
      });
      expect(
        gatedOffRows.find((row) => row.type === 'assistant' && row.content.kind === 'pa_turn')
      ).toBeUndefined();

      const virtualRows = buildChatVirtualRows({
        items: [
          {
            type: 'message',
            sessionId: 'sess-pa' as SessionId,
            message: assistantWidgetOnly,
            turnIndex: 0,
          },
          {
            type: 'message',
            sessionId: 'sess-pa' as SessionId,
            message: adjacentSystemProgress,
            turnIndex: 1,
          },
        ],
        lastAssistantMessageId: 'a-widget-only',
        expansionVersion: 0,
        surfaceKey: 'widget',
        paMode: true,
      });
      const paRow = virtualRows.find(
        (row) => row.type === 'assistant' && row.content.kind === 'pa_turn'
      );
      expect(paRow).toBeDefined();
      if (paRow && paRow.type === 'assistant' && paRow.content.kind === 'pa_turn') {
        expect(paRow.content.suppressedDelegations?.operationIds.has('op-1')).toBe(true);
        expect(
          paRow.content.suppressedDelegations?.adjacentUnscopedKindSessionKeys
        ).toBeUndefined();
      }

      const StoryComp = Hebi8PaStoriesMeta.component!;
      const storyView = await mount(<StoryComp {...(NativeSurfacesInPaTurn.args as any)} />);
      expect(storyView.container.querySelector('iframe[title="LAN 节点状态面板"]')).not.toBeNull();
      expect(
        storyView.container.querySelector('[data-session-link="sess-dev-regression"]')
      ).not.toBeNull();
      expect(
        storyView.container.querySelector('[data-testid="story-native-image"]')
      ).not.toBeNull();
      expect(
        storyView.container.querySelector('[data-testid="story-native-proposal"]')
      ).not.toBeNull();
    } finally {
      window.removeEventListener(SESSION_DEEP_LINK_EVENT, onDeepLink);
    }
  });

  it('gives each part of a multi-part say independent reaction pills/toggle, ignores failed say, deduplicates synthetic+provisional, and gates surfaces by surfaceKey', async () => {
    const toggled: Array<{ targetId: string; emoji: string; active: boolean }> = [];
    const items: MessageContent[] = [
      {
        type: 'tool_call',
        toolCallId: 'pa_say_say_deadbeef',
        toolName: 'lody_pa_say',
        title: 'lody_pa_say',
        status: 'completed',
        _meta: {
          lody: {
            paSay: {
              spokeId: 'say_deadbeef',
              parts: ['第一段气泡', '第二段气泡'],
            },
            paSayTimestamp: '2026-12-07T10:30:00.000Z',
          },
        },
      },
      {
        type: 'tool_call',
        toolCallId: 'tc-provisional-race',
        toolName: 'mcp_lody_lody_pa_say',
        title: 'lody_pa_say',
        status: 'completed',
        rawInput: { parts: ['第一段气泡', '第二段气泡'] },
      },
      {
        type: 'tool_call',
        toolCallId: 'tc-failed-say',
        toolName: 'mcp_lody_lody_pa_say',
        title: 'lody_pa_say',
        status: 'failed',
        rawInput: { parts: ['失败气泡不能出现'] },
      },
      {
        type: 'tool_call',
        toolCallId: 'tc-widget-gated',
        toolName: 'mcp_lody_lody_show_widget',
        title: 'Cluster Status',
        status: 'completed',
        rawInput: {
          title: 'Cluster Status',
          widget_code: '<div>Gated</div>',
        },
      },
    ];

    const reactionsByTarget = new Map<string, string[]>([
      ['say_deadbeef', ['👍']],
      ['say_deadbeef:1', ['🎉']],
    ]);

    const view = await mount(
      <PaAssistantTurnView
        turnId="turn-multi-1"
        items={items}
        messageStyle="telegram"
        surfaceKey=""
        userReactionsByTargetId={reactionsByTarget}
        onToggleReaction={({ targetId, emoji, active }) =>
          toggled.push({ targetId, emoji, active })
        }
      />
    );

    const bubbles = [...view.container.querySelectorAll('[data-testid="pa-say-bubble"]')];
    expect(bubbles).toHaveLength(2);
    expect(view.container.textContent).not.toContain('失败气泡不能出现');
    expect(view.container.querySelector('iframe[title="Cluster Status"]')).toBeNull();

    expect(
      bubbles[0]?.querySelector('[data-testid="pa-reaction-pill-say_deadbeef-👍"]')
    ).not.toBeNull();
    expect(
      bubbles[0]?.querySelector('[data-testid="pa-reaction-pill-say_deadbeef:1-🎉"]')
    ).toBeNull();
    expect(
      bubbles[1]?.querySelector('[data-testid="pa-reaction-pill-say_deadbeef:1-🎉"]')
    ).not.toBeNull();

    const trigger0 = bubbles[0]?.querySelector(
      '[data-testid="pa-react-trigger-say_deadbeef-0"]'
    ) as HTMLButtonElement;
    await act(async () => {
      trigger0.click();
    });
    const picker0 = view.container.querySelector(
      '[data-testid="pa-reaction-picker-say_deadbeef-0"]'
    );
    expect(picker0?.getAttribute('data-picker-align')).toBe('end');
    const thumb0 = view.container.querySelector(
      '[data-testid="pa-reaction-option-say_deadbeef-0-👍"]'
    ) as HTMLButtonElement;
    expect(thumb0.getAttribute('aria-pressed')).toBe('true');
    await act(async () => {
      thumb0.click();
    });
    expect(toggled).toEqual([{ targetId: 'say_deadbeef', emoji: '👍', active: false }]);
  });

  it('deduplicates delegation cards across user interruptions by operationId without swallowing failed chat cards to the same session', async () => {
    const createTurn: SessionHistoryParsed = {
      id: 'a-create-1',
      role: 'assistant',
      timestamp: '2026-12-07T11:00:00.000Z',
      finished: true,
      items: [
        {
          type: 'tool_call',
          toolCallId: 'tc-create-op',
          toolName: 'mcp_lody_lody_session_create',
          title: 'Create worker',
          status: 'completed',
          rawOutput: {
            operationId: 'op-create-1',
            sessionId: 'sess-shared-target',
            title: 'devNuc · Worker',
            status: 'running',
          },
        },
        {
          type: 'tool_call',
          toolCallId: 'tc-chat-failed-op',
          toolName: 'mcp_lody_lody_session_chat',
          title: 'Follow up',
          status: 'failed',
          rawInput: {
            operationId: 'op-chat-failed-2',
            sessionId: 'sess-shared-target',
            prompt: 'continue',
          },
          rawOutput: {
            operationId: 'op-chat-failed-2',
            sessionId: 'sess-shared-target',
            status: 'failed',
            error: 'Target machine offline',
          },
        },
      ],
    };
    const interveningUser: SessionHistoryParsed = {
      id: 'u-intervene',
      role: 'user',
      timestamp: '2026-12-07T11:00:02.000Z',
      items: [{ type: 'text', text: '中途插一句' }],
    };
    const delayedSystemProgress: SessionHistoryParsed = {
      id: 'sys-op-create-1',
      role: 'system',
      timestamp: '2026-12-07T11:00:03.000Z',
      items: [
        {
          type: 'operation_progress',
          operationId: 'op-create-1',
          operationKind: 'session_create',
          items: [
            {
              label: 'devNuc · Worker',
              status: 'running',
              target: { sessionId: 'sess-shared-target' as SessionId },
            },
          ],
        },
      ],
    };

    const rows = buildChatVirtualRows({
      items: [
        { type: 'message', sessionId: 'sess-pa' as SessionId, message: createTurn, turnIndex: 0 },
        {
          type: 'message',
          sessionId: 'sess-pa' as SessionId,
          message: interveningUser,
          turnIndex: 1,
        },
        {
          type: 'message',
          sessionId: 'sess-pa' as SessionId,
          message: delayedSystemProgress,
          turnIndex: 2,
        },
      ],
      lastAssistantMessageId: 'a-create-1',
      expansionVersion: 0,
      paMode: true,
    });
    const paRow = rows.find((row) => row.type === 'assistant' && row.content.kind === 'pa_turn');
    expect(paRow).toBeDefined();
    const suppressedDelegations =
      paRow && paRow.type === 'assistant' && paRow.content.kind === 'pa_turn'
        ? paRow.content.suppressedDelegations
        : undefined;

    const view = await mount(
      <PaAssistantTurnView
        turnId="a-create-1"
        items={createTurn.items}
        suppressedDelegations={suppressedDelegations}
      />
    );
    expect(view.container.querySelector('[data-session-relation-card="opened"]')).toBeNull();
    const failedChat = view.container.querySelector('[data-operation-reply-card="failed"]');
    expect(failedChat).not.toBeNull();
    expect(failedChat?.textContent).toContain('Target machine offline');

    const earlierFailedSystemRow: SessionHistoryParsed = {
      id: 'sys-earlier-failed-chat',
      role: 'system',
      timestamp: '2026-12-07T11:05:00.000Z',
      items: [
        {
          type: 'operation_progress',
          operationId: 'op-earlier-failed-1',
          operationKind: 'session_chat',
          items: [
            {
              label: 'devNuc · Worker',
              status: 'failed',
              target: { sessionId: 'sess-shared-target' as SessionId },
            },
          ],
        },
      ],
    };
    const laterNoOpIdFailedChatTurn: SessionHistoryParsed = {
      id: 'a-later-wait-chat-fail',
      role: 'assistant',
      timestamp: '2026-12-07T11:06:00.000Z',
      finished: true,
      items: [
        {
          type: 'tool_call',
          toolCallId: 'tc-chat-wait-fail-no-opid',
          toolName: 'mcp_lody_lody_session_chat',
          title: 'Send to worker',
          status: 'failed',
          rawInput: {
            sessionId: 'sess-shared-target',
            prompt: 'second wait=true attempt without operationId',
            wait: true,
          },
        },
      ],
    };
    const laterRows = buildChatVirtualRows({
      items: [
        {
          type: 'message',
          sessionId: 'sess-pa' as SessionId,
          message: earlierFailedSystemRow,
          turnIndex: 0,
        },
        {
          type: 'message',
          sessionId: 'sess-pa' as SessionId,
          message: interveningUser,
          turnIndex: 1,
        },
        {
          type: 'message',
          sessionId: 'sess-pa' as SessionId,
          message: laterNoOpIdFailedChatTurn,
          turnIndex: 2,
        },
      ],
      lastAssistantMessageId: 'a-later-wait-chat-fail',
      expansionVersion: 0,
      paMode: true,
    });
    const laterPaRow = laterRows.find(
      (row) => row.type === 'assistant' && row.content.kind === 'pa_turn'
    );
    expect(laterPaRow).toBeDefined();
    const laterSuppressed =
      laterPaRow && laterPaRow.type === 'assistant' && laterPaRow.content.kind === 'pa_turn'
        ? laterPaRow.content.suppressedDelegations
        : undefined;
    const laterView = await mount(
      <PaAssistantTurnView
        turnId="a-later-wait-chat-fail"
        items={laterNoOpIdFailedChatTurn.items}
        suppressedDelegations={laterSuppressed}
      />
    );
    const secondFailedChat = laterView.container.querySelector(
      '[data-operation-reply-card="failed"]'
    );
    expect(secondFailedChat).not.toBeNull();
    expect(secondFailedChat?.textContent).toContain('second wait=true attempt without operationId');
  });

  it('preserves paReactions across buildChatStreamItems beyond 20-turn tail and overlays optimistic toggles via mergePaTurnUserReactions', () => {
    const history: SessionHistory[] = [
      {
        id: 'a-old-turn-0',
        role: 'assistant',
        timestamp: '2026-12-07T08:00:00.000Z',
        finished: true,
        items: [{ type: 'text', text: '很早以前的回复' }],
        fileDiff: [],
        paReactions: { say_old_0: ['👍'] },
      },
      ...Array.from({ length: 24 }, (_, idx) => ({
        id: `u-tail-${idx}`,
        role: 'user' as const,
        timestamp: `2026-12-07T09:${String(idx).padStart(2, '0')}:00.000Z`,
        items: [{ type: 'text' as const, text: `msg ${idx}` }],
        fileDiff: [],
      })),
    ];
    const convView = createConversationViewFromHistory({
      sessionId: 'sess-pa' as SessionId,
      getHistory: () => history,
      subscribe: () => () => {},
    });
    const stream = buildChatStreamItems(convView, 'sess-pa' as SessionId);
    const firstItem = stream.items[0];
    expect(firstItem?.type).toBe('message');
    if (firstItem?.type === 'message') {
      expect(firstItem.message.paReactions).toEqual({ say_old_0: ['👍'] });
      const merged = mergePaTurnUserReactions(
        firstItem.message.paReactions,
        new Map([
          [
            'say_old_0',
            new Map([
              ['👍', false],
              ['🎉', true],
            ]),
          ],
        ])
      );
      expect(merged.get('say_old_0')).toEqual(['🎉']);
    }
  });

  it('surfaces visible error alerts in Hebi8SettingsView & useHebi8Pa without unhandled rejections, uses 跨会话提示 copy, and renders scroll spacer & new stories', async () => {
    const onDismissError = vi.fn();
    const uninitErr = await mount(
      <Hebi8SettingsView
        setting={null}
        machines={[]}
        error="PA_HOST_OFFLINE: 目标宿主机离线"
        onDismissError={onDismissError}
        onInitialize={() => {}}
        onUpdateSettings={() => {}}
        onSwitchHost={() => {}}
      />
    );
    const alert = uninitErr.container.querySelector('[data-testid="hebi8-settings-error"]');
    expect(alert?.textContent).toContain('PA_HOST_OFFLINE');
    await act(async () => {
      (
        uninitErr.container.querySelector(
          '[data-testid="hebi8-settings-error-dismiss"]'
        ) as HTMLButtonElement
      ).click();
    });
    expect(onDismissError).toHaveBeenCalledTimes(1);

    const initialized = await mount(
      <Hebi8SettingsView
        setting={{
          v: 1,
          paSessionId: 'sess-pa' as SessionId,
          hostMachineId: 'mac-a' as MachineId,
          legacyBoardsMode: 'readonly',
          holdMs: HEBI8_PA_DEFAULT_HOLD_MS,
          messageStyle: 'lody',
          displayName: 'Hebi8',
          avatar: '',
          quickReactions: [...HEBI8_PA_DEFAULT_QUICK_REACTIONS],
          reactionWakeMode: 'silent',
          attentionPromptScope: 'low_stimulus',
        }}
        machines={[]}
        onUpdateSettings={() => {}}
        onSwitchHost={() => {}}
      />
    );
    expect(initialized.container.textContent).toContain('跨会话提示');
    expect(initialized.container.textContent).not.toContain('右上方快捷提示');

    let hookApi: ReturnType<typeof useHebi8Pa> | null = null;
    function HookProbe() {
      hookApi = useHebi8Pa({
        workspaceId: 'ws-err' as WorkspaceId,
        localMachineId: 'mac-offline' as MachineId,
        setting: null,
      });
      return <div data-testid="hook-err">{hookApi.error ?? ''}</div>;
    }
    const probeView = await mount(<HookProbe />);
    await act(async () => {
      const res = await hookApi!.ensurePa();
      expect(res).toBeNull();
    });
    expect(probeView.container.querySelector('[data-testid="hook-err"]')?.textContent).toContain(
      'Local machine RPC is unavailable'
    );

    const spacerZero = await mount(<PaAttentionScrollSpacer promptCount={0} />);
    expect(
      spacerZero.container.querySelector('[data-testid="pa-attention-scroll-spacer"]')
    ).toBeNull();
    const spacerTwo = await mount(<PaAttentionScrollSpacer promptCount={2} />);
    expect(
      spacerTwo.container
        .querySelector('[data-testid="pa-attention-scroll-spacer"]')
        ?.getAttribute('data-prompt-count')
    ).toBe('2');

    const darkSettings = await mount(SettingsHebi8PageDark.render!({} as never, {} as never));
    expect(
      darkSettings.container.querySelector('[data-testid="hebi8-settings-view"]')
    ).not.toBeNull();

    const initErrStory = await mount(SettingsHebi8InitError.render!({} as never, {} as never));
    expect(
      initErrStory.container.querySelector('[data-testid="hebi8-settings-error"]')
    ).not.toBeNull();

    const sidebarStory = await mount(SidebarWithRealLoroSidebar.render!({} as never, {} as never));
    expect(
      sidebarStory.container.querySelector('[data-testid="hebi8-pa-sidebar-row"]')
    ).not.toBeNull();

    const composerStory = await mount(
      AttentionPromptsBottomScrollRealComposer.render!({} as never, {} as never)
    );
    expect(
      composerStory.container.querySelector('[data-testid="pa-attention-prompts"]')
    ).not.toBeNull();
    expect(
      composerStory.container.querySelector('[data-testid="pa-attention-scroll-spacer"]')
    ).not.toBeNull();
  });

  it('portals PaSettingsPopover cleanly with anchorRef, clamps to viewport, closes on outside pointerdown/Escape, and mounts single desktop portal toolbar controls', async () => {
    const onClose = vi.fn();
    function AnchorPopoverHarness() {
      const btnRef = { current: null as HTMLButtonElement | null };
      return (
        <div>
          <button
            ref={(el) => {
              btnRef.current = el;
            }}
            type="button"
            data-testid="anchor-trigger"
          >
            Trigger
          </button>
          <div data-testid="outside-area">Outside</div>
          <PaSettingsPopover
            setting={{
              v: 1,
              paSessionId: 'sess-pa' as SessionId,
              hostMachineId: 'mac-a' as MachineId,
              legacyBoardsMode: 'readonly',
              holdMs: HEBI8_PA_DEFAULT_HOLD_MS,
            }}
            machines={[]}
            anchorRef={btnRef}
            onClose={onClose}
            onSelectHost={() => {}}
            onChangeHoldMs={() => {}}
          />
        </div>
      );
    }

    const harness = await mount(<AnchorPopoverHarness />);
    const popover = document.body.querySelector('[data-testid="pa-settings-popover"]');
    expect(popover).not.toBeNull();
    const trigger = harness.container.querySelector('[data-testid="anchor-trigger"]')!;
    await act(async () => {
      trigger.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
    });
    expect(onClose).not.toHaveBeenCalled();

    const outside = harness.container.querySelector('[data-testid="outside-area"]')!;
    await act(async () => {
      outside.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
    });
    expect(onClose).toHaveBeenCalledWith('outside');

    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });
    expect(onClose).toHaveBeenCalledWith('escape');

    const portalStory = await mount(DesktopPortalToolbarLight.render!({} as never, {} as never));
    const treeBtns = portalStory.container.querySelectorAll(
      '[data-testid="pa-header-tree-toggle"]'
    );
    const settingsBtns = portalStory.container.querySelectorAll(
      '[data-testid="pa-header-settings-toggle"]'
    );
    expect(treeBtns).toHaveLength(1);
    expect(settingsBtns).toHaveLength(1);

    await act(async () => {
      (treeBtns[0] as HTMLButtonElement).click();
    });
    expect(
      portalStory.container.querySelector('[data-testid="pa-context-tree-panel"]')
    ).not.toBeNull();

    await act(async () => {
      (settingsBtns[0] as HTMLButtonElement).click();
    });
    expect(
      portalStory.container.querySelector('[data-testid="pa-settings-popover"]')
    ).not.toBeNull();

    const outsideStory = portalStory.container.querySelector(
      '[data-testid="story-portal-outside-area"]'
    )!;
    await act(async () => {
      outsideStory.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
    });
    expect(portalStory.container.querySelector('[data-testid="pa-settings-popover"]')).toBeNull();
  });

  it('renders Scheme A PaSystemWakePill, hides pa-react-* turns, and skips system wakes in human avatar grouping', async () => {
    const pillView = await mount(
      <PaSystemWakePill
        turnId="wake-1"
        label="定时任务 · 每日巡检"
        payloadText={'第一行载荷\n第二行载荷'}
        timestamp="2026-12-07T10:01:00.000Z"
      />
    );
    const pillBtn = pillView.container.querySelector(
      '[data-testid="pa-system-wake-pill"]'
    ) as HTMLButtonElement;
    expect(pillBtn.textContent).toContain('⚡ 自动唤醒 · 定时任务 · 每日巡检');
    expect(pillBtn.getAttribute('aria-expanded')).toBe('false');
    expect(pillView.container.querySelector('[data-testid="pa-system-wake-payload"]')).toBeNull();

    await act(async () => {
      pillBtn.click();
    });
    expect(pillBtn.getAttribute('aria-expanded')).toBe('true');
    const payload = pillView.container.querySelector('[data-testid="pa-system-wake-payload"]');
    expect(payload?.hasAttribute('data-text-selectable')).toBe(true);
    expect(payload?.textContent).toContain('第一行载荷');
    expect(payload?.textContent).toContain('第二行载荷');

    const wakeStory = await mount(SystemWakePillsLight.render!({} as never, {} as never));
    const pills = wakeStory.container.querySelectorAll('[data-testid="pa-system-wake-pill"]');
    expect(pills).toHaveLength(3);
    expect(
      wakeStory.container.querySelector('[data-testid="pa-user-bubble-pa-react-hidden-99"]')
    ).toBeNull();
    expect(wakeStory.container.textContent).not.toContain('pa-react-hidden-99');

    const history: SessionHistory[] = [
      {
        id: 'u-h-1',
        role: 'user',
        timestamp: '2026-12-07T10:00:00.000Z',
        fileDiff: [],
        items: [{ type: 'text', text: '人类1' }],
      },
      {
        id: 'pa-react-1',
        role: 'user',
        timestamp: '2026-12-07T10:00:01.000Z',
        fileDiff: [],
        items: [{ type: 'text', text: '[Reaction]' }],
      },
      {
        id: 'u-h-2',
        role: 'user',
        timestamp: '2026-12-07T10:00:02.000Z',
        fileDiff: [],
        items: [{ type: 'text', text: '人类2' }],
      },
      {
        id: 'inbox:completion:5',
        role: 'user',
        timestamp: '2026-12-07T10:00:03.000Z',
        fileDiff: [],
        items: [{ type: 'text', text: 'Results returned by delegated work' }],
      },
      {
        id: 'u-h-3',
        role: 'user',
        timestamp: '2026-12-07T10:00:04.000Z',
        fileDiff: [],
        items: [{ type: 'text', text: '人类3' }],
      },
    ];
    const view = createConversationViewFromHistory({
      sessionId: 'sess-pa' as SessionId,
      getHistory: () => history,
      subscribe: () => () => {},
    });
    const stream = buildChatStreamItems(view, 'sess-pa' as SessionId);
    const rows = buildChatVirtualRows({
      items: stream.items,
      lastAssistantMessageId: null,
      expansionVersion: 0,
      paMode: true,
    });
    expect(rows.map((r) => r.key)).toEqual(['u-h-1', 'u-h-2', 'inbox:completion:5', 'u-h-3']);
    expect(rows[0]?.type === 'standard' && rows[0].paNextSameRole).toBe(true);
    expect(rows[1]?.type === 'standard' && rows[1].paPrevSameRole).toBe(true);
    expect(rows[1]?.type === 'standard' && rows[1].paNextSameRole).toBe(false);
    expect(rows[3]?.type === 'standard' && rows[3].paPrevSameRole).toBe(false);
  });

  it('chronologically interleaves mid-round user messages with PA assistant slices and keeps stable keys and reaction mapping', async () => {
    const history: SessionHistory[] = [
      {
        id: 'u-1',
        role: 'user',
        timestamp: '2026-12-07T10:00:00.000Z',
        fileDiff: [],
        items: [{ type: 'text', text: '查一下 devNuc' }],
      },
      {
        id: 'a-1',
        role: 'assistant',
        userTurnId: 'u-1',
        timestamp: '2026-12-07T10:00:01.000Z',
        finished: true,
        fileDiff: [],
        items: [
          { type: 'thought', text: '思考过程' },
          {
            type: 'tool_call',
            toolCallId: 'tc-say-1',
            toolName: 'mcp_lody_lody_pa_say',
            title: 'lody_pa_say',
            status: 'completed',
            _meta: {
              lody: {
                paSay: { spokeId: 'say_11111111', parts: ['第一条阶段汇报'] },
                paSayTimestamp: '2026-12-07T10:00:03.000Z',
              },
            },
          },
          {
            type: 'tool_call',
            toolCallId: 'tc-say-2',
            toolName: 'mcp_lody_lody_pa_say',
            title: 'lody_pa_say',
            status: 'completed',
            _meta: {
              lody: {
                paSay: { spokeId: 'say_22222222', parts: ['第二条最终答复'] },
                paSayTimestamp: '2026-12-07T10:00:10.000Z',
              },
            },
          },
        ],
      },
      {
        id: 'u-mid',
        role: 'user',
        timestamp: '2026-12-07T10:00:06.000Z',
        fileDiff: [],
        items: [{ type: 'text', text: '顺便看 Mac mini' }],
      },
    ];
    const view = createConversationViewFromHistory({
      sessionId: 'sess-pa' as SessionId,
      getHistory: () => history,
      subscribe: () => () => {},
    });
    const stream = buildChatStreamItems(view, 'sess-pa' as SessionId);
    const rows = buildChatVirtualRows({
      items: stream.items,
      lastAssistantMessageId: 'a-1',
      expansionVersion: 0,
      paMode: true,
    });
    expect(rows.map((r) => r.key)).toEqual([
      'u-1',
      'assistant:a-1:pa-turn',
      'u-mid',
      'assistant:a-1:pa-slice:say:tc-say-2',
    ]);
    expect(rows[1]?.type === 'assistant' && rows[1].endsRound).toBe(true);
    expect(
      rows[3]?.type === 'assistant' &&
        rows[3].content.kind === 'pa_turn' &&
        rows[3].content.slice?.unitKeys
    ).toEqual(['say:tc-say-2']);

    const interleavedStory = await mount(
      MidRoundInterleavedLight.render!({} as never, {} as never)
    );
    const fullText = interleavedStory.container.textContent ?? '';
    expect(fullText.indexOf('收到，先查 devNuc')).toBeLessThan(
      fullText.indexOf('顺便把 Mac mini 的状态也一起扫一下')
    );
    expect(fullText.indexOf('顺便把 Mac mini 的状态也一起扫一下')).toBeLessThan(
      fullText.indexOf('刚看到你补发的 Mac mini 要求')
    );
    expect(fullText.indexOf('我在首条 say 之前 10:11:04 补了一句')).toBeLessThan(
      fullText.indexOf('这条回复发生在 10:11:08')
    );
    expect(
      interleavedStory.container.querySelector('[data-testid="pa-reactions-say_inter_2"]')
        ?.textContent
    ).toContain('👍');
  });

  it('hides reply/reaction actions while provisional streaming rawInput is active, splits oversized bubbles safely, and opens actions once settled', async () => {
    const streamStory = await mount(
      StreamingAndOversizedSplitLight.render!({} as never, {} as never)
    );
    const bubblesBefore = streamStory.container.querySelectorAll('[data-testid="pa-say-bubble"]');
    expect(bubblesBefore.length).toBeGreaterThanOrEqual(4);
    expect(bubblesBefore[0]?.textContent).toContain('正在实时流式吐字中');
    expect(bubblesBefore[0]?.textContent).not.toContain('\\u4e');
    expect(streamStory.container.querySelector('[data-testid^="pa-react-trigger-"]')).toBeNull();
    expect(streamStory.container.querySelector('[data-testid^="pa-reply-btn-say_"]')).toBeNull();

    const settleBtn = streamStory.container.querySelector(
      '[data-testid="story-toggle-settled"]'
    ) as HTMLButtonElement;
    await act(async () => {
      settleBtn.click();
    });
    expect(
      streamStory.container.querySelector('[data-testid="pa-react-trigger-say_settled_1-0"]')
    ).not.toBeNull();
    expect(
      streamStory.container.querySelector('[data-testid="pa-reply-btn-say_settled_1-0"]')
    ).not.toBeNull();
  });

  it('keeps synthetic pa_say_* settled timestamp at T1 so virtual rows stay say -> user_2 and keeps 0-say fallback_text stable on endedAt', () => {
    const t0 = '2026-12-07T10:00:00.000Z';
    const t1 = '2026-12-07T10:00:01.000Z';
    const t2 = '2026-12-07T10:00:02.000Z';
    const t4 = '2026-12-07T10:00:04.000Z';

    const syntheticMergeHistory: SessionHistory[] = [
      {
        id: 'u-1',
        role: 'user',
        timestamp: t0,
        fileDiff: [],
        items: [{ type: 'text', text: '第一问' }],
      },
      {
        id: 'a-1',
        role: 'assistant',
        userTurnId: 'u-1',
        timestamp: t0,
        finished: true,
        fileDiff: [],
        items: [
          {
            type: 'tool_call',
            toolCallId: 'tc-live-1',
            toolName: 'mcp_lody_lody_pa_say',
            title: 'lody_pa_say',
            status: 'completed',
            rawInput: { parts: ['先回复你一句'] },
            _meta: { lody: { paSayTimestamp: t1 } },
          },
          {
            type: 'tool_call',
            toolCallId: 'pa_say_say_11223344',
            toolName: 'lody_pa_say',
            title: 'lody_pa_say',
            status: 'completed',
            _meta: {
              lody: {
                paSay: { spokeId: 'say_11223344', parts: ['先回复你一句'] },
                paSayTimestamp: t4,
              },
            },
          },
        ],
      },
      {
        id: 'u-2',
        role: 'user',
        timestamp: t2,
        fileDiff: [],
        items: [{ type: 'text', text: 'T2 补发一句' }],
      },
    ];
    const view1 = createConversationViewFromHistory({
      sessionId: 'sess-pa' as SessionId,
      getHistory: () => syntheticMergeHistory,
      subscribe: () => () => {},
    });
    const rows1 = buildChatVirtualRows({
      items: buildChatStreamItems(view1, 'sess-pa' as SessionId).items,
      lastAssistantMessageId: 'a-1',
      expansionVersion: 0,
      paMode: true,
    });
    expect(rows1.map((r) => r.key)).toEqual(['u-1', 'assistant:a-1:pa-turn', 'u-2']);

    const fallbackHistory: SessionHistory[] = [
      {
        id: 'u-fb-1',
        role: 'user',
        timestamp: t0,
        fileDiff: [],
        items: [{ type: 'text', text: '问一个普通问题' }],
      },
      {
        id: 'a-fb-1',
        role: 'assistant',
        userTurnId: 'u-fb-1',
        timestamp: t1,
        endedAt: Date.parse(t4),
        finished: true,
        fileDiff: [],
        items: [{ type: 'text', text: '直接输出的普通正文（0 say）' }],
      },
      {
        id: 'u-fb-2',
        role: 'user',
        timestamp: t2,
        fileDiff: [],
        items: [{ type: 'text', text: '中途补充一句' }],
      },
    ];
    const view2 = createConversationViewFromHistory({
      sessionId: 'sess-pa' as SessionId,
      getHistory: () => fallbackHistory,
      subscribe: () => () => {},
    });
    const rows2 = buildChatVirtualRows({
      items: buildChatStreamItems(view2, 'sess-pa' as SessionId).items,
      lastAssistantMessageId: 'a-fb-1',
      expansionVersion: 0,
      paMode: true,
    });
    expect(rows2.map((r) => r.key)).toEqual(['u-fb-1', 'assistant:a-fb-1:pa-turn', 'u-fb-2']);
  });

  it('skips unloaded pa-react-* placeholder rows in paMode without interrupting interleaving', () => {
    const streamItems = [
      {
        type: 'placeholder' as const,
        turnIndex: 0,
        row: {
          id: 'pa-react-hidden-1',
          role: 'user' as const,
          timestamp: '2026-12-07T10:00:00.000Z',
          summary: { headText: '[Reaction] 👍' },
        },
      },
      {
        type: 'placeholder' as const,
        turnIndex: 1,
        row: {
          id: 'u-real-placeholder',
          role: 'user' as const,
          timestamp: '2026-12-07T10:00:01.000Z',
          summary: { headText: '真实人类占位' },
        },
      },
    ];
    const rows = buildChatVirtualRows({
      items: streamItems as never,
      lastAssistantMessageId: null,
      expansionVersion: 0,
      paMode: true,
    });
    expect(rows.map((r) => r.key)).toEqual(['u-real-placeholder']);
  });

  it('preserves completed legacy rawInput-only part indices, displays existing reactions, and keeps interactions enabled', async () => {
    const oversizedPart0 = `${'第一段历史长文本第一句。'.repeat(16)}\n\n${'第一段历史长文本第二句。'.repeat(16)}`;
    const part1 = '原来的第二段内容，应该保留 :1 索引和已有 Reaction。';
    const onToggleReaction = vi.fn();
    const view = await mount(
      <PaConversationContext.Provider
        value={{
          isPa: true,
          messageStyle: 'telegram',
          displayName: 'Hebi8',
          avatar: '🐍',
          quickReactions: ['👍', '❤️'],
          reactionsByTargetId: new Map(),
          userReactionsByTargetId: new Map([['say_abcd1234:1', ['👍']]]),
          quoteLookupByTargetId: new Map(),
          onReplyTo: vi.fn(),
          onToggleReaction,
          onFlushHold: vi.fn(),
        }}
      >
        <PaAssistantTurnView
          turnId="a-legacy-raw"
          timestamp="2026-12-07T10:00:00.000Z"
          items={[
            {
              type: 'tool_call',
              toolCallId: 'call_abcd1234',
              toolName: 'lody_pa_say',
              title: 'lody_pa_say',
              status: 'completed',
              rawInput: { parts: [oversizedPart0, part1] },
            },
          ]}
        />
      </PaConversationContext.Provider>
    );
    expect(view.container.querySelectorAll('[data-testid="pa-say-bubble"]')).toHaveLength(2);
    expect(
      view.container.querySelector('[data-testid="pa-reaction-pill-say_abcd1234:1-👍"]')
    ).not.toBeNull();
    expect(
      view.container.querySelector('[data-testid="pa-react-trigger-say_abcd1234-1"]')
    ).not.toBeNull();
  });

  it('mounts production PaToolbarActionsPortal + PaHeaderActions once, moves focus into popover, clamps tiny containers, and hides PA actions when tab is not visible', async () => {
    const setting: WorkspaceHebi8PaSetting = {
      v: 1,
      paSessionId: 'sess-pa' as SessionId,
      hostMachineId: 'mac-dev' as MachineId,
      legacyBoardsMode: 'readonly',
      holdMs: HEBI8_PA_DEFAULT_HOLD_MS,
      messageStyle: 'telegram',
      displayName: 'Hebi8',
      avatar: '🐍',
      quickReactions: [...HEBI8_PA_DEFAULT_QUICK_REACTIONS],
      reactionWakeMode: 'silent',
      attentionPromptScope: 'low_stimulus',
    };
    const machines = [
      {
        id: 'mac-dev' as MachineId,
        name: 'devNuc',
        lanHubRole: { hosting: false },
        lanAgents: [{ id: 'agy', name: 'Antigravity', status: 'ready' }],
      },
    ] as unknown as MachineMeta[];

    expect(
      resolvePaHeaderActionsMountTarget({
        isPaConversation: true,
        hasPaSetting: true,
        isVisible: true,
        hideHeader: true,
        headerVariant: 'page',
        hasToolbarContainer: true,
        hasPaActionsContainer: false,
      })
    ).toBe('toolbar-portal');
    expect(
      resolvePaHeaderActionsMountTarget({
        isPaConversation: true,
        hasPaSetting: true,
        isVisible: false,
        hideHeader: true,
        headerVariant: 'page',
        hasToolbarContainer: true,
        hasPaActionsContainer: false,
      })
    ).toBe('none');
    expect(
      resolvePaHeaderActionsMountTarget({
        isPaConversation: true,
        hasPaSetting: true,
        isVisible: true,
        hideHeader: true,
        headerVariant: 'page',
        hasToolbarContainer: false,
        hasPaActionsContainer: true,
      })
    ).toBe('mobile-portal');

    function Harness({ mode, isVisible }: { mode: 'desktop' | 'mobile'; isVisible: boolean }) {
      const [shellEl, setShellEl] = useState<HTMLDivElement | null>(null);
      const [desktopHost, setDesktopHost] = useState<HTMLDivElement | null>(null);
      const [mobileHost, setMobileHost] = useState<HTMLDivElement | null>(null);
      const [treeOpen, setTreeOpen] = useState(false);
      const [settingsOpen, setSettingsOpen] = useState(false);

      const mountTarget = resolvePaHeaderActionsMountTarget({
        isPaConversation: true,
        hasPaSetting: true,
        isVisible,
        hideHeader: true,
        headerVariant: 'page',
        hasToolbarContainer: mode === 'desktop' && Boolean(desktopHost),
        hasPaActionsContainer: mode === 'mobile' && Boolean(mobileHost),
      });

      const paActions = (
        <PaHeaderActions
          setting={setting}
          machines={machines}
          treeOpen={treeOpen}
          settingsOpen={settingsOpen}
          isVisible={isVisible}
          onToggleTree={() => {
            setTreeOpen((p) => !p);
            setSettingsOpen(false);
          }}
          onToggleSettings={() => setSettingsOpen((p) => !p)}
          onCloseSettings={() => setSettingsOpen(false)}
          onSelectHost={vi.fn()}
          onChangeHoldMs={vi.fn()}
          onChangeMessageStyle={vi.fn()}
        />
      );

      return (
        <div
          ref={(el) => {
            if (el) {
              el.style.position = 'relative';
              Object.defineProperty(el, 'getBoundingClientRect', {
                configurable: true,
                value: () => ({
                  left: 0,
                  top: 0,
                  right: 220,
                  bottom: 210,
                  width: 220,
                  height: 210,
                  x: 0,
                  y: 0,
                  toJSON: () => ({}),
                }),
              });
            }
            setShellEl(el);
          }}
          data-testid="tiny-shell"
        >
          <PopupContainerProvider container={shellEl}>
            <div ref={setDesktopHost} data-testid="desktop-toolbar-host" />
            <div ref={setMobileHost} data-testid="mobile-actions-host" />
            <PaToolbarActionsPortal
              toolbarContainer={mode === 'desktop' ? desktopHost : null}
              paActionsContainer={mode === 'mobile' ? mobileHost : null}
              mountTarget={mountTarget}
              renderDesktopToolbar={(includePaActions) => (
                <div data-testid="shared-desktop-toolbar">
                  <span data-testid="shared-chrome">chrome</span>
                  {includePaActions ? paActions : null}
                </div>
              )}
              paActionsNode={paActions}
            />
          </PopupContainerProvider>
        </div>
      );
    }

    const mounted = await mount(<Harness mode="desktop" isVisible={true} />);
    const desktopHost = mounted.container.querySelector('[data-testid="desktop-toolbar-host"]')!;
    expect(desktopHost.querySelectorAll('[data-testid="pa-header-tree-toggle"]')).toHaveLength(1);
    expect(desktopHost.querySelectorAll('[data-testid="pa-header-settings-toggle"]')).toHaveLength(
      1
    );
    expect(document.querySelectorAll('[data-testid="pa-header-settings-toggle"]')).toHaveLength(1);

    const settingsBtn = desktopHost.querySelector(
      '[data-testid="pa-header-settings-toggle"]'
    ) as HTMLButtonElement;
    await act(async () => {
      settingsBtn.click();
    });

    const popover = document.querySelector('[data-testid="pa-settings-popover"]') as HTMLElement;
    expect(popover).not.toBeNull();
    expect(popover.contains(document.activeElement)).toBe(true);
    expect(popover.style.maxWidth).toBe('204px');
    expect(popover.style.maxHeight).toBe('194px');

    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });
    expect(document.querySelector('[data-testid="pa-settings-popover"]')).toBeNull();
    expect(document.activeElement).toBe(settingsBtn);

    await act(async () => {
      settingsBtn.click();
    });
    expect(document.querySelector('[data-testid="pa-settings-popover"]')).not.toBeNull();
    await mounted.rerender(<Harness mode="desktop" isVisible={false} />);
    expect(desktopHost.querySelector('[data-testid="shared-chrome"]')).not.toBeNull();
    expect(desktopHost.querySelector('[data-testid="pa-header-tree-toggle"]')).toBeNull();
    expect(desktopHost.querySelector('[data-testid="pa-header-settings-toggle"]')).toBeNull();
    expect(document.querySelector('[data-testid="pa-settings-popover"]')).toBeNull();

    await mounted.rerender(<Harness mode="mobile" isVisible={true} />);
    const mobileHost = mounted.container.querySelector('[data-testid="mobile-actions-host"]')!;
    expect(mobileHost.querySelectorAll('[data-testid="pa-header-tree-toggle"]')).toHaveLength(1);
    expect(mobileHost.querySelectorAll('[data-testid="pa-header-settings-toggle"]')).toHaveLength(
      1
    );
    await mounted.rerender(<Harness mode="mobile" isVisible={false} />);
    expect(mobileHost.querySelector('[data-testid="pa-header-tree-toggle"]')).toBeNull();
  });

  it('renders single complete Telegram Bot form in Hebi8SettingsView, compact status/toggle/jump in PaSettingsPopover, and single-shot useHebi8Pa status fetch without background polling', async () => {
    const setting: WorkspaceHebi8PaSetting = {
      v: 1,
      paSessionId: 'sess-pa' as SessionId,
      hostMachineId: 'mac-dev' as MachineId,
      legacyBoardsMode: 'readonly',
      holdMs: HEBI8_PA_DEFAULT_HOLD_MS,
      messageStyle: 'telegram',
      displayName: 'Hebi8',
      avatar: '🐍',
      quickReactions: [...HEBI8_PA_DEFAULT_QUICK_REACTIONS],
      reactionWakeMode: 'confirm_only',
      attentionPromptScope: 'low_stimulus',
    };
    const machines = [
      {
        id: 'mac-dev' as MachineId,
        name: 'devNuc',
        lanHubRole: { hosting: false },
        lanAgents: [{ id: 'agy', name: 'Antigravity', status: 'ready' }],
      },
    ] as unknown as MachineMeta[];

    const onOpenAllSettings = vi.fn();
    const onClosePopover = vi.fn();
    const onConfigurePopover = vi.fn();
    const popoverUnconfigured = await mount(
      <PaSettingsPopover
        setting={setting}
        machines={machines}
        telegramSupported={true}
        telegramStatus={{
          enabled: false,
          hasBotToken: false,
          allowedUserId: '',
          mirrorMode: 'tg_and_proactive',
          running: false,
        }}
        onConfigureTelegram={onConfigurePopover}
        onOpenAllSettings={onOpenAllSettings}
        onClose={onClosePopover}
        onSelectHost={vi.fn()}
        onChangeHoldMs={vi.fn()}
      />
    );
    expect(
      popoverUnconfigured.container.querySelector('[data-testid="pa-popover-tg-status"]')
        ?.textContent
    ).toContain('Telegram · 未配置');
    expect(
      popoverUnconfigured.container.querySelector('[data-testid="hebi8-setting-tg-token-input"]')
    ).toBeNull();
    const jumpBtn = popoverUnconfigured.container.querySelector(
      '[data-testid="pa-popover-tg-configure"]'
    ) as HTMLButtonElement;
    expect(jumpBtn).not.toBeNull();
    await act(async () => {
      jumpBtn.click();
    });
    expect(onClosePopover).toHaveBeenCalledWith('action');
    expect(onOpenAllSettings).toHaveBeenCalledTimes(1);

    await popoverUnconfigured.rerender(
      <PaSettingsPopover
        setting={setting}
        machines={machines}
        telegramSupported={true}
        telegramStatus={{
          enabled: true,
          hasBotToken: true,
          maskedBotToken: '...mNoP',
          allowedUserId: '9007199254740993',
          mirrorMode: 'tg_and_proactive',
          running: true,
        }}
        onConfigureTelegram={onConfigurePopover}
        onOpenAllSettings={onOpenAllSettings}
        onClose={onClosePopover}
        onSelectHost={vi.fn()}
        onChangeHoldMs={vi.fn()}
      />
    );
    expect(
      popoverUnconfigured.container.querySelector('[data-testid="pa-popover-tg-status"]')
        ?.textContent
    ).toContain('Telegram · 运行中');
    await act(async () => {
      (
        popoverUnconfigured.container.querySelector(
          '[data-testid="pa-popover-tg-off"]'
        ) as HTMLButtonElement
      ).click();
    });
    expect(onConfigurePopover).toHaveBeenCalledWith({ enabled: false });

    const rawTok = ['123456789', 'AAHfiqksKZ8WmR2z9X1vBcDeFgHiJkLmNoP'].join(':');
    const configureCalls: Array<Record<string, unknown>> = [];
    const onConfigureSettings = vi.fn(async (patch) => {
      configureCalls.push(patch as Record<string, unknown>);
      return {
        enabled: true,
        hasBotToken: true,
        maskedBotToken: '...mNoP',
        allowedUserId: '9007199254740993',
        mirrorMode: 'tg_and_proactive' as const,
        running: true,
      };
    });

    const settingsView = await mount(
      <Hebi8SettingsView
        setting={setting}
        machines={machines}
        telegramSupported={true}
        telegramStatus={{
          enabled: false,
          hasBotToken: false,
          allowedUserId: '',
          mirrorMode: 'tg_and_proactive',
          running: false,
          lastError: `Telegram 401 for ${rawTok}`,
        }}
        onConfigureTelegram={onConfigureSettings}
        onUpdateSettings={vi.fn()}
        onSwitchHost={vi.fn()}
      />
    );

    const tgError = settingsView.container.querySelector('[data-testid="hebi8-setting-tg-error"]');
    expect(tgError?.textContent).not.toContain(rawTok);
    expect(tgError?.textContent).not.toContain('AAHfiqksKZ8WmR2z9X1vBcDeFgHiJkLmNoP');

    const saveBtn = settingsView.container.querySelector(
      '[data-testid="hebi8-setting-tg-save"]'
    ) as HTMLButtonElement;
    expect(saveBtn.disabled).toBe(true);

    const tokenInput = settingsView.container.querySelector(
      '[data-testid="hebi8-setting-tg-token-input"]'
    ) as HTMLInputElement;
    const uidInput = settingsView.container.querySelector(
      '[data-testid="hebi8-setting-tg-uid-input"]'
    ) as HTMLInputElement;

    const setNativeValue = (el: HTMLInputElement, val: string) => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
      setter?.call(el, val);
      el.dispatchEvent(new Event('input', { bubbles: true }));
    };

    await act(async () => {
      setNativeValue(tokenInput, rawTok);
      setNativeValue(uidInput, '0123');
    });
    expect(saveBtn.disabled).toBe(true);

    await act(async () => {
      setNativeValue(uidInput, '9007199254740993');
    });
    expect(saveBtn.disabled).toBe(false);

    await act(async () => {
      saveBtn.click();
    });
    expect(configureCalls[0]).toEqual({
      enabled: true,
      allowedUserId: '9007199254740993',
      botToken: rawTok,
    });

    await settingsView.rerender(
      <Hebi8SettingsView
        setting={setting}
        machines={machines}
        telegramSupported={true}
        telegramStatus={{
          enabled: true,
          hasBotToken: true,
          maskedBotToken: '...mNoP',
          allowedUserId: '9007199254740993',
          mirrorMode: 'tg_and_proactive',
          running: true,
        }}
        onConfigureTelegram={onConfigureSettings}
        onUpdateSettings={vi.fn()}
        onSwitchHost={vi.fn()}
      />
    );
    expect(
      settingsView.container.querySelector('[data-testid="hebi8-setting-tg-masked-token"]')
        ?.textContent
    ).toContain('...mNoP');

    await act(async () => {
      (
        settingsView.container.querySelector(
          '[data-testid="hebi8-setting-tg-mirror-all"]'
        ) as HTMLButtonElement
      ).click();
    });
    expect(configureCalls.at(-1)).toEqual({ mirrorMode: 'all' });

    await act(async () => {
      (
        settingsView.container.querySelector(
          '[data-testid="hebi8-setting-tg-clear-token"]'
        ) as HTMLButtonElement
      ).click();
    });
    expect(configureCalls.at(-1)).toEqual({ botToken: null, enabled: false });

    vi.useFakeTimers();
    const prevIpc = window.ipc;
    const rpcCalls: Array<{ method: string; params: unknown }> = [];
    window.ipc = {
      invoke: async (channel: string, req: unknown) => {
        if (channel === 'machineRpc.send') {
          const r = req as { method: string; params: unknown };
          rpcCalls.push({ method: r.method, params: r.params });
          if (r.method === 'pa/telegram-status') {
            return {
              ok: true,
              result: {
                type: 'pa/telegram-status',
                enabled: true,
                hasBotToken: true,
                maskedBotToken: '...mNoP',
                allowedUserId: '9007199254740993',
                mirrorMode: 'tg_and_proactive',
                running: true,
              },
            };
          }
          return { ok: false, error: `Upstream failed for ${rawTok}` };
        }
        return null;
      },
    };
    try {
      let liveHook: ReturnType<typeof useHebi8Pa> | null = null;
      function TgHookHarness() {
        liveHook = useHebi8Pa({
          workspaceId: 'ws-tg' as WorkspaceId,
          localMachineId: 'mac-dev' as MachineId,
          setting,
          telegramOpen: true,
        });
        return <div data-testid="tg-hook-err">{liveHook.error ?? ''}</div>;
      }
      const hookView = await mount(<TgHookHarness />);
      expect(rpcCalls.filter((c) => c.method === 'pa/telegram-status')).toHaveLength(1);

      await act(async () => {
        vi.advanceTimersByTime(20_000);
      });
      expect(rpcCalls.filter((c) => c.method === 'pa/telegram-status')).toHaveLength(1);

      await act(async () => {
        await liveHook!.configureTelegram({ botToken: rawTok, enabled: true });
      });
      expect(rpcCalls.at(-1)).toEqual({
        method: 'pa/telegram-configure',
        params: {
          expectedHostMachineId: 'mac-dev',
          botToken: rawTok,
          enabled: true,
        },
      });
      expect(
        hookView.container.querySelector('[data-testid="tg-hook-err"]')?.textContent
      ).not.toContain(rawTok);
    } finally {
      window.ipc = prevIpc;
      vi.useRealTimers();
    }
  });

  it('renders PaStickerVisualCard safe image preview vs emoji fallback, TG channel badge, and hides synthetic sticker v1 fallback bubble', async () => {
    const validDataUrl =
      'data:image/webp;base64,UklGRhIAAABXRUJQVlA4TAYAAAAvAAAAAAfQ//73v/+BiOh/AAA=';
    expect(isSafeStickerPreviewDataUrl(validDataUrl)).toBe(true);
    expect(isSafeStickerPreviewDataUrl('javascript:alert(1)')).toBe(false);
    expect(isSafeStickerPreviewDataUrl('https://evil.example/a.webp')).toBe(false);

    const cardView = await mount(
      <div>
        <PaStickerVisualCard
          sticker={{
            fileId: 'stk_1',
            emoji: '🐍',
            setName: 'HebiPack',
            kind: 'static',
            previewDataUrl: validDataUrl,
          }}
        />
        <PaStickerVisualCard
          sticker={{
            fileId: 'stk_2',
            emoji: '🔥',
            setName: 'AnimPack',
            kind: 'animated',
            previewDataUrl: 'https://disallowed.example/x.webp',
          }}
        />
      </div>
    );
    expect(cardView.container.querySelectorAll('[data-testid="pa-sticker-image"]')).toHaveLength(1);
    expect(
      cardView.container.querySelector('[data-testid="pa-sticker-emoji-fallback"]')?.textContent
    ).toBe('🔥');
    expect(cardView.container.textContent).toContain('动态贴纸');

    const userView = await mount(
      <PaConversationContext.Provider
        value={{
          isPa: true,
          messageStyle: 'telegram',
          displayName: 'Hebi8',
          avatar: '🐍',
          quickReactions: ['👍'],
          reactionsByTargetId: new Map([
            ['u-tg-1', ['👍']],
            ['tg:888', ['❤']],
          ]),
          userReactionsByTargetId: new Map(),
          quoteLookupByTargetId: new Map(),
          onReplyTo: vi.fn(),
          onToggleReaction: vi.fn(),
          onFlushHold: vi.fn(),
        }}
      >
        <PaUserBubbleView
          turnId="u-tg-1"
          text="[Sticker emoji=🐍 set=HebiPack sticker_id=stk_1 kind=static]\n附带一句话"
          timestamp="2026-12-13T02:00:00.000Z"
          paChannel="telegram"
          paTgMessageId="tg:888"
          paSticker={{
            fileId: 'stk_1',
            emoji: '🐍',
            setName: 'HebiPack',
            previewDataUrl: validDataUrl,
          }}
        />
      </PaConversationContext.Provider>
    );
    expect(
      userView.container.querySelector('[data-testid="pa-channel-badge-telegram"]')?.textContent
    ).toBe('TG');
    expect(userView.container.textContent).not.toContain('[Sticker emoji=');
    expect(userView.container.textContent).toContain('附带一句话');
    expect(
      userView.container.querySelector('[data-testid="pa-reactions-u-tg-1"]')?.textContent
    ).toContain('👍');
    expect(
      userView.container.querySelector('[data-testid="pa-reactions-u-tg-1"]')?.textContent
    ).toContain('❤');

    const assistantView = await mount(
      <PaAssistantTurnView
        items={[
          {
            type: 'tool_call',
            toolCallId: 'tc-stk-say',
            title: 'lody_pa_say',
            status: 'completed',
            _meta: {
              lody: {
                paSay: {
                  spokeId: 'say_stk9999',
                  parts: ['收到了！', '[贴纸 🐍 · HebiPack]'],
                },
                paSaySticker: {
                  fileId: 'stk_out_1',
                  emoji: '🐍',
                  setName: 'HebiPack',
                  previewDataUrl: validDataUrl,
                  syntheticFallbackPartIndex: 1,
                },
              },
            },
          },
        ]}
      />
    );
    expect(assistantView.container.querySelectorAll('[data-testid="pa-say-bubble"]')).toHaveLength(
      1
    );
    expect(
      assistantView.container.querySelectorAll('[data-testid="pa-say-sticker-bubble"]')
    ).toHaveLength(1);
    expect(
      assistantView.container.querySelector('[data-testid="pa-say-bubble"]')?.textContent
    ).not.toContain('[贴纸');

    const rowView = await mount(
      <PaConversationContext.Provider
        value={{
          isPa: true,
          messageStyle: 'telegram',
          displayName: 'Hebi8',
          avatar: '🐍',
          quickReactions: ['👍'],
          reactionsByTargetId: new Map(),
          userReactionsByTargetId: new Map(),
          quoteLookupByTargetId: new Map(),
          onReplyTo: vi.fn(),
          onToggleReaction: vi.fn(),
          onFlushHold: vi.fn(),
        }}
      >
        <MessageRowView
          sessionId={'sess-pa' as SessionId}
          message={
            {
              id: 'u-row-stk',
              role: 'user',
              timestamp: '2026-12-13T02:10:00.000Z',
              fileDiff: [],
              inputConfig: {
                paChannel: 'telegram',
                paTgMessageId: 'tg:901',
                paSticker: {
                  fileId: 'stk_dedupe',
                  emoji: '🐍',
                  setName: 'HebiPack',
                  previewDataUrl: validDataUrl,
                },
              },
              items: [
                {
                  type: 'text',
                  text: '[Sticker emoji=🐍 set=HebiPack sticker_id=stk_dedupe kind=static]',
                },
                {
                  type: 'file',
                  fileId: 'file-stk-1',
                  fileName: 'sticker.webp',
                  mimeType: 'image/webp',
                  sizeBytes: 120,
                  sha256: 'deadbeef',
                  textPreview: false,
                  transport: 'local',
                  machineId: 'mac-dev' as MachineId,
                  uploadedAt: Date.now(),
                },
              ],
            } as unknown as SessionHistoryParsed
          }
        />
      </PaConversationContext.Provider>
    );
    expect(rowView.container.querySelectorAll('[data-testid="pa-sticker-image"]')).toHaveLength(1);
    expect(rowView.container.textContent).not.toContain('sticker.webp');
  });
});
