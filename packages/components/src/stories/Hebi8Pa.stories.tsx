import type { Meta, StoryObj } from '@storybook/react';
import * as stylex from '@stylexjs/stylex';
import { colors } from '@lody/ui/tokens/colors.stylex';
import { radius, space, text } from '@lody/ui/tokens/scales.stylex';
import { Button } from '@lody/ui/button';
import { ArrowDown, ArrowUp, GitBranch, SlidersHorizontal } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import {
  HEBI8_PA_DEFAULT_HOLD_MS,
  HEBI8_PA_TITLE,
  type MachineId,
  type MachineMeta,
  type MessageContent,
  type PaDeliveryState,
  type PaLineExpandResult,
  type PaLineTreeResult,
  type PaReplyTo,
  type SessionId,
  type WorkspaceHebi8PaSetting,
} from '@lody/shared';
import {
  Hebi8PaSidebarRow,
  PaAssistantTurnView,
  PaContextTreePanel,
  PaConversationContext,
  PaFoldRolloverDivider,
  PaReplyChip,
  PaSettingsPopover,
  PaUnreadUpdatesChip,
  PaUserBubbleView,
} from '@/components/pa';
import { CreatedSessionOperationCard } from '@/components/ai-gui/created-session-operation-card';
import { SessionConversationPageHeader } from '@/components/sessions/session-conversation-page';
import {
  createThemeCssVariables,
  getBundledVSCodeThemeByIdSync,
} from '@/lib/vscode-theme';
import {
  productDarkPalette,
  productLightPalette,
} from '@/lib/vscode-theme/lody-ui-palette.stylex';

const MOBILE_MEDIA = '@media (max-width: 767px)';

const storyStyles = stylex.create({
  shell: {
    display: 'flex',
    width: '100%',
    height: '100vh',
    minHeight: '100vh',
    backgroundColor: colors.background,
    color: colors.label,
    overflow: 'hidden',
    fontFamily: 'system-ui, -apple-system, sans-serif',
  },
  sidebar: {
    width: '220px',
    flexShrink: 0,
    padding: space[2],
    backgroundColor: colors.secondaryBackground,
    borderInlineEndWidth: '1px',
    borderInlineEndStyle: 'solid',
    borderInlineEndColor: colors.separator,
    display: { default: 'flex', [MOBILE_MEDIA]: 'none' },
    flexDirection: 'column',
    gap: space[2],
  },
  mainCol: {
    flex: '1 1 0',
    minWidth: 0,
    display: 'flex',
    flexDirection: 'column',
    minHeight: 0,
  },
  headerTitle: {
    fontSize: text.headlineSize,
    fontWeight: 600,
    color: colors.label,
  },
  headerActions: {
    position: 'relative',
    display: 'flex',
    alignItems: 'center',
    gap: space[1],
  },
  headerIconActive: {
    color: colors.accent,
  },
  bodyRow: {
    position: 'relative',
    flex: '1 1 0',
    minHeight: 0,
    minWidth: 0,
    display: 'flex',
    overflow: 'hidden',
  },
  streamCol: {
    flex: '1 1 0',
    minWidth: 0,
    display: 'flex',
    flexDirection: 'column',
    minHeight: 0,
  },
  streamScroll: {
    flex: '1 1 0',
    minHeight: 0,
    minWidth: 0,
    overflowY: 'auto',
    paddingInline: { default: space[6], [MOBILE_MEDIA]: space[3] },
    paddingBlock: space[4],
    display: 'flex',
    flexDirection: 'column',
    gap: space[4],
  },
  composerShell: {
    paddingInline: { default: space[6], [MOBILE_MEDIA]: space[3] },
    paddingBottom: space[4],
    display: 'flex',
    flexDirection: 'column',
    gap: space[1.5],
    minWidth: 0,
  },
  composerBox: {
    display: 'flex',
    flexDirection: 'column',
    gap: space[2],
    padding: space[3],
    borderRadius: radius.large,
    backgroundColor: colors.elevatedBackground,
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: colors.separator,
    minWidth: 0,
  },
  composerRow: {
    display: 'flex',
    alignItems: 'flex-end',
    gap: space[2],
    minWidth: 0,
  },
  composerTextarea: {
    flex: '1 1 0',
    minWidth: 0,
    minHeight: '22px',
    maxHeight: '120px',
    resize: 'none',
    borderWidth: 0,
    outline: 'none',
    padding: 0,
    backgroundColor: 'transparent',
    color: colors.label,
    fontSize: text.bodySize,
    lineHeight: text.bodyLeading,
    fontFamily: 'inherit',
  },
  composerActions: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: '6px',
    flexShrink: 0,
  },
  stopGlyph: {
    width: '9px',
    height: '9px',
    borderRadius: '2px',
    backgroundColor: 'currentColor',
  },
  navNotice: {
    alignSelf: 'flex-start',
    paddingInline: space[2],
    paddingBlock: '3px',
    borderRadius: radius.small,
    backgroundColor: colors.trayBackground,
    color: colors.secondaryLabel,
    fontSize: text.footnoteSize,
  },
});

const SYNTHETIC_PA_SESSION = 'sess-hebi8-pa' as SessionId;
const SYNTHETIC_DEV_MACHINE = 'mac-dev-nuc' as MachineId;
const SYNTHETIC_MINI_MACHINE = 'mac-mini' as MachineId;
const SYNTHETIC_HUB_MACHINE = 'mac-hetz-hub' as MachineId;

const SYNTHETIC_MACHINES: MachineMeta[] = [
  {
    id: SYNTHETIC_DEV_MACHINE,
    name: 'devNuc',
    ownerUserId: 'user-1',
    cliVersion: '0.119.0',
    os: 'linux',
    sessions: [],
    createdAt: '2026-12-01T00:00:00Z',
    lanAgents: [{ id: 'agy', name: 'Antigravity', status: 'ready' }],
  } as unknown as MachineMeta,
  {
    id: SYNTHETIC_MINI_MACHINE,
    name: 'Mac mini',
    ownerUserId: 'user-1',
    cliVersion: '0.119.0',
    os: 'darwin',
    sessions: [],
    createdAt: '2026-12-01T00:00:00Z',
    lanAgents: [{ id: 'codex', name: 'Codex', status: 'ready' }],
  } as unknown as MachineMeta,
  {
    id: SYNTHETIC_HUB_MACHINE,
    name: 'hetz',
    ownerUserId: 'user-1',
    cliVersion: '0.119.0',
    os: 'linux',
    sessions: [],
    createdAt: '2026-12-01T00:00:00Z',
    lanHubRole: { hosting: true },
    lanAgents: [],
  } as unknown as MachineMeta,
];

const SYNTHETIC_TREE: PaLineTreeResult = {
  hostMachineId: SYNTHETIC_DEV_MACHINE,
  paSessionId: SYNTHETIC_PA_SESSION,
  headTurns: 3,
  maxPins: 8,
  pins: ['seg_aa11bb22'],
  inRound: false,
  nodes: [
    {
      id: 'seg_cc33dd44',
      kind: 'segment',
      seq: 7,
      level: 0,
      coversFrom: '2026-12-07T08:15:00Z',
      coversTo: '2026-12-07T09:42:00Z',
      title: 'LAN Hub 稳定性排查与 PA 协议拍板',
      tags: ['lan-hub', 'hebi8'],
      summary:
        '确认 hetz 以 --no-agent 纯 Hub 运行；拍板 Hebi8 唯一常驻主控 PA 架构与 1.8s 连打合并窗口。',
      summaryQuality: 'written',
      turnCount: 14,
      pinned: false,
    },
    {
      id: 'fld_ee55ff66',
      kind: 'fold',
      seq: 6,
      level: 1,
      coversFrom: '2026-12-01T10:00:00Z',
      coversTo: '2026-12-06T22:00:00Z',
      title: '早期架构探讨与 Fold-Rollover 预算收敛',
      tags: ['architecture', 'fold'],
      summary: '合并 5 段早期设计对话：确立 14k 开场预算、<= 32 KiB 节点展开与 8 钉上限。',
      summaryQuality: 'written',
      covers: ['seg_aa11bb22', 'seg_11223344'],
      coveredTurns: 42,
      coveredSegments: 5,
      pinned: false,
    },
    {
      id: 'seg_aa11bb22',
      kind: 'segment',
      seq: 2,
      level: 0,
      coversFrom: '2026-12-02T09:00:00Z',
      coversTo: '2026-12-02T12:30:00Z',
      title: '零冗余文案与原生组件硬约束',
      tags: ['ui', 'pinned'],
      summary: '用户明确要求 100% 复用 Lody 原生 StyleX 组件，禁止 Orbit 外壳与教学文案。',
      summaryQuality: 'written',
      turnCount: 9,
      pinned: true,
      parentFoldId: 'fld_ee55ff66',
    },
    {
      id: 'seg_11223344',
      kind: 'segment',
      seq: 1,
      level: 0,
      coversFrom: '2026-12-01T10:00:00Z',
      coversTo: '2026-12-01T15:00:00Z',
      title: '跨端向后兼容基线（hetz + iOS）',
      tags: ['compat'],
      summary: '确定 WorkspaceFlock 设置键与 SessionDocument .catchall 扩展策略。',
      summaryQuality: 'written',
      turnCount: 8,
      pinned: false,
      parentFoldId: 'fld_ee55ff66',
    },
  ],
};

const SYNTHETIC_PA_SAY_ITEMS: MessageContent[] = [
  { type: 'thought', text: '先检查 devNuc 和 Mac mini 的会话状态，再确认是否需要派单。' },
  {
    type: 'tool_call',
    toolCallId: 'tc_say_1',
    title: 'lody_pa_say',
    status: 'completed',
    _meta: {
      lody: {
        paSay: {
          spokeId: 'say_a1b2c3d4',
          parts: [
            'hetz 纯 Hub 这边心跳和流式同步都正常，Mac mini 上那个 PR 审查会话刚出结果。',
            '我顺手在 devNuc 开了个顶层会话去跑回归验证，跑完会在列表里标绿。',
          ],
          replyTo: 'turn-u-1',
          react: '👍',
        },
      },
    },
  },
];

const SYNTHETIC_FALLBACK_ITEMS: MessageContent[] = [
  {
    type: 'text',
    text: '已完成 devNuc 与 Mac mini 的回归状态核对，当前无阻塞项。',
  },
];

type StoryUserMessage = {
  id: string;
  text: string;
  delivery: PaDeliveryState;
  replyTo?: PaReplyTo;
  reactions?: string[];
};

function Hebi8PaShowcase({
  themeMode,
  initialTreeOpen = false,
  initialSettingsOpen = false,
  initialUnreadCount = 2,
  showDeliveryCues = false,
  showFallbackTurn = false,
}: {
  themeMode: 'light' | 'dark';
  initialTreeOpen?: boolean;
  initialSettingsOpen?: boolean;
  initialUnreadCount?: number;
  showDeliveryCues?: boolean;
  showFallbackTurn?: boolean;
}) {
  const [treeOpen, setTreeOpen] = useState(initialTreeOpen);
  const [settingsOpen, setSettingsOpen] = useState(initialSettingsOpen);
  const [focusRequest, setFocusRequest] = useState<{ nodeId: string; seq: number } | null>(
    initialTreeOpen ? { nodeId: 'seg_cc33dd44', seq: 1 } : null
  );
  const [isNarrowViewport, setIsNarrowViewport] = useState<boolean>(() =>
    typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? window.matchMedia('(max-width: 859px)').matches
      : false
  );
  const [replyTo, setReplyTo] = useState<PaReplyTo | null>(null);
  const [unreadCount, setUnreadCount] = useState(initialUnreadCount);
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState(showDeliveryCues);
  const [openedSessionTitle, setOpenedSessionTitle] = useState<string | null>(null);
  const [tree, setTree] = useState<PaLineTreeResult>(SYNTHETIC_TREE);
  const [setting, setSetting] = useState<WorkspaceHebi8PaSetting>({
    v: 1,
    paSessionId: SYNTHETIC_PA_SESSION,
    hostMachineId: SYNTHETIC_DEV_MACHINE,
    legacyBoardsMode: 'readonly',
    holdMs: HEBI8_PA_DEFAULT_HOLD_MS,
  });
  const [extraMessages, setExtraMessages] = useState<StoryUserMessage[]>(() =>
    showDeliveryCues
      ? [
          {
            id: 'turn-u-2',
            text: '顺便帮我确认一下 iOS 旧客户端会不会被新字段卡住',
            delivery: 'holding',
          },
          {
            id: 'turn-u-3',
            text: '推理中再补一句：别把 hetz 选成 PA 宿主',
            delivery: 'queued_mid_round',
          },
        ]
      : []
  );
  const treeBtnRef = useRef<HTMLButtonElement | null>(null);
  const settingsBtnRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const mql = window.matchMedia('(max-width: 859px)');
    const handleChange = () => setIsNarrowViewport(mql.matches);
    handleChange();
    mql.addEventListener?.('change', handleChange);
    return () => mql.removeEventListener?.('change', handleChange);
  }, []);

  const isTreeOverlayOpen = treeOpen && isNarrowViewport;

  const handleFocusTreeNode = useCallback((nodeId: string) => {
    setFocusRequest((prev) => ({ nodeId, seq: (prev?.seq ?? 0) + 1 }));
    setTreeOpen(true);
  }, []);

  const themeVars = useMemo(() => {
    const bundled = getBundledVSCodeThemeByIdSync(themeMode === 'dark' ? 'vesper' : 'lody-light');
    return bundled ? (createThemeCssVariables(bundled) as CSSProperties) : undefined;
  }, [themeMode]);

  const palette = themeMode === 'dark' ? productDarkPalette : productLightPalette;

  const quoteLookup = useMemo(
    () =>
      new Map<string, { from: PaReplyTo['from']; quote: string }>([
        ['turn-u-1', { from: 'user', quote: '帮我看看 devNuc 和 Mac mini 今天跑得怎么样' }],
      ]),
    []
  );

  const handleTogglePin = (nodeId: string, pinned: boolean) => {
    setTree((prev) => {
      const nextPins = pinned
        ? [...new Set([...prev.pins, nodeId])]
        : prev.pins.filter((id) => id !== nodeId);
      return {
        ...prev,
        pins: nextPins,
        nodes: prev.nodes.map((node) => (node.id === nodeId ? { ...node, pinned } : node)),
      };
    });
  };

  const handleFoldNow = () => {
    setTree((prev) => ({
      ...prev,
      headTurns: 0,
      nodes: [
        {
          id: `seg_new_${prev.nodes.length}`,
          kind: 'segment',
          seq: prev.nodes.length + 10,
          level: 0,
          coversFrom: '2026-12-07T09:45:00Z',
          coversTo: '2026-12-07T10:12:00Z',
          title: '当前对话已折叠节点',
          tags: ['manual'],
          summary: '手动触发确定性折叠生成的最新段摘要，当前活跃段轮数已归零。',
          summaryQuality: 'written',
          turnCount: prev.headTurns,
          pinned: false,
        },
        ...prev.nodes,
      ],
    }));
  };

  const handleExpandNode = async (nodeId: string): Promise<PaLineExpandResult> => ({
    type: 'pa/line-expand',
    paSessionId: SYNTHETIC_PA_SESSION,
    node: { id: nodeId, kind: 'segment' },
    pinned: tree.pins.includes(nodeId),
    offset: 0,
    limit: 20,
    hasMore: false,
    turns: [
      {
        id: 'raw-u-1',
        role: 'user',
        timestamp: '2026-12-07T08:16:00Z',
        text: 'hetz 只跑 Hub，不要在上面跑 agent。',
      },
      {
        id: 'raw-a-1',
        role: 'assistant',
        timestamp: '2026-12-07T08:16:12Z',
        text: '收到，已将 hetz 标记为 --no-agent 纯 Hub，PA 宿主固定在 devNuc。',
      },
    ],
  });

  const handleSendText = (raw: string, immediate = false) => {
    const trimmed = raw.trim();
    if (!trimmed) return;
    const delivery: PaDeliveryState = busy
      ? 'queued_mid_round'
      : !immediate && setting.holdMs > 0
        ? 'holding'
        : 'delivered';
    setExtraMessages((prev) => [
      ...prev,
      {
        id: `turn-live-${prev.length + 1}`,
        text: trimmed,
        delivery,
        ...(replyTo ? { replyTo } : {}),
      },
    ]);
    setDraft('');
    setReplyTo(null);
  };

  const handleFlushHold = (turnId?: string) => {
    setExtraMessages((prev) =>
      prev.map((msg) =>
        msg.delivery === 'holding' && (!turnId || msg.id === turnId)
          ? { ...msg, delivery: 'delivered' }
          : msg
      )
    );
  };

  const paContextValue = useMemo(
    () => ({
      isPa: true as const,
      reactionsByTargetId: new Map<string, string[]>([['turn-u-1', ['👍']]]),
      quoteLookupByTargetId: quoteLookup,
      onFocusTreeNode: handleFocusTreeNode,
      onReplyTo: (target: PaReplyTo) => setReplyTo(target),
      onFlushHold: () => handleFlushHold(),
    }),
    [handleFocusTreeNode, quoteLookup]
  );

  return (
    <PaConversationContext.Provider value={paContextValue}>
      <div style={themeVars} {...stylex.props(palette, storyStyles.shell)}>
        <div {...stylex.props(storyStyles.sidebar)}>
          <Hebi8PaSidebarRow
            selected={true}
            isWorking={busy}
            hasUnreadMessages={false}
            onOpen={() => {}}
          />
        </div>

        <div {...stylex.props(storyStyles.mainCol)}>
          <SessionConversationPageHeader
            sidePanel
            titleSlot={<span {...stylex.props(storyStyles.headerTitle)}>{HEBI8_PA_TITLE}</span>}
            endSlot={
              <div {...stylex.props(storyStyles.headerActions)}>
                <Button
                  ref={treeBtnRef}
                  variant="ghost"
                  size="small"
                  icon
                  aria-label="上下文"
                  aria-pressed={treeOpen}
                  data-testid="pa-header-tree-toggle"
                  onClick={() => {
                    setTreeOpen((prev) => !prev);
                    setSettingsOpen(false);
                  }}
                >
                  <GitBranch
                    size={16}
                    {...stylex.props(treeOpen && storyStyles.headerIconActive)}
                  />
                </Button>
                <Button
                  ref={settingsBtnRef}
                  variant="ghost"
                  size="small"
                  icon
                  aria-label="Hebi8 设置"
                  aria-pressed={settingsOpen}
                  data-testid="pa-header-settings-toggle"
                  onClick={() => {
                    setSettingsOpen((prev) => {
                      const next = !prev;
                      if (next && isNarrowViewport) {
                        setTreeOpen(false);
                      }
                      return next;
                    });
                  }}
                >
                  <SlidersHorizontal
                    size={16}
                    {...stylex.props(settingsOpen && storyStyles.headerIconActive)}
                  />
                </Button>
                {settingsOpen ? (
                  <PaSettingsPopover
                    setting={setting}
                    machines={SYNTHETIC_MACHINES}
                    inRound={busy}
                    onClose={() => {
                      setSettingsOpen(false);
                      settingsBtnRef.current?.focus();
                    }}
                    onSelectHost={(hostMachineId) =>
                      setSetting((prev) => ({ ...prev, hostMachineId }))
                    }
                    onChangeHoldMs={(holdMs) => setSetting((prev) => ({ ...prev, holdMs }))}
                    onChangeLegacyBoardsMode={(legacyBoardsMode) =>
                      setSetting((prev) => ({ ...prev, legacyBoardsMode }))
                    }
                  />
                ) : null}
              </div>
            }
          />

          <div {...stylex.props(storyStyles.bodyRow)}>
            <div
              inert={isTreeOverlayOpen}
              aria-hidden={isTreeOverlayOpen || undefined}
              {...stylex.props(storyStyles.streamCol)}
            >
              <div {...stylex.props(storyStyles.streamScroll)}>
                <PaFoldRolloverDivider
                  meta={{
                    kind: 'pa_fold_rollover',
                    trigger: 'auto',
                    status: 'done',
                    nodeId: 'seg_cc33dd44',
                    usedBefore: 146_000,
                    usedAfter: 11_000,
                  }}
                  onFocusNode={handleFocusTreeNode}
                />

                <PaUserBubbleView
                  turnId="turn-u-1"
                  text="帮我看看 devNuc 和 Mac mini 今天跑得怎么样"
                  paDelivery="delivered"
                  reactions={['👍']}
                  onReplyTo={setReplyTo}
                />

                <PaAssistantTurnView
                  items={SYNTHETIC_PA_SAY_ITEMS}
                  durationSeconds={4}
                  quoteLookup={quoteLookup}
                  onReplyTo={setReplyTo}
                  sessionCards={[
                    {
                      id: 'op-1',
                      sessionId: 'sess-dev-regression',
                      title: 'devNuc · Lody 回归测试',
                      element: (
                        <CreatedSessionOperationCard
                          sessionId={'sess-dev-regression' as SessionId}
                          fallbackTitle="devNuc · Lody 回归测试"
                          status="running"
                          onNavigateSession={() => setOpenedSessionTitle('devNuc · Lody 回归测试')}
                        />
                      ),
                    },
                  ]}
                />

                {openedSessionTitle ? (
                  <div data-testid="story-opened-session" {...stylex.props(storyStyles.navNotice)}>
                    {openedSessionTitle}
                  </div>
                ) : null}

                {showFallbackTurn ? (
                  <PaAssistantTurnView items={SYNTHETIC_FALLBACK_ITEMS} />
                ) : null}

                {extraMessages.map((msg) => (
                  <PaUserBubbleView
                    key={msg.id}
                    turnId={msg.id}
                    text={msg.text}
                    paDelivery={msg.delivery}
                    paReplyTo={msg.replyTo}
                    reactions={msg.reactions}
                    onReplyTo={setReplyTo}
                    onFlushHold={
                      msg.delivery === 'holding' ? () => handleFlushHold(msg.id) : undefined
                    }
                  />
                ))}
              </div>

              <div {...stylex.props(storyStyles.composerShell)}>
                <PaUnreadUpdatesChip
                  unreadCount={unreadCount}
                  onInspectUpdates={() => {
                    setUnreadCount(0);
                    handleSendText('帮我汇总刚才更新的会话进展', true);
                  }}
                  onDismiss={() => setUnreadCount(0)}
                />
                <div {...stylex.props(storyStyles.composerBox)}>
                  <PaReplyChip replyTo={replyTo} onClear={() => setReplyTo(null)} />
                  <div {...stylex.props(storyStyles.composerRow)}>
                    <textarea
                      aria-label="发消息"
                      data-testid="story-pa-composer-input"
                      rows={1}
                      placeholder="发消息…"
                      value={draft}
                      onChange={(event) => setDraft(event.target.value)}
                      onKeyDown={(event) => {
                        if (event.key === 'Enter' && !event.shiftKey) {
                          event.preventDefault();
                          handleSendText(draft, event.metaKey || event.ctrlKey);
                        }
                      }}
                      {...stylex.props(storyStyles.composerTextarea)}
                    />
                    <div {...stylex.props(storyStyles.composerActions)}>
                      {busy ? (
                        <>
                          {draft.trim() ? (
                            <Button
                              variant="secondary"
                              size="small"
                              shape="pill"
                              icon
                              aria-label="排队发送"
                              onClick={() => handleSendText(draft)}
                            >
                              <ArrowDown size={14} />
                            </Button>
                          ) : null}
                          <Button
                            variant="solid"
                            size="small"
                            shape="pill"
                            icon
                            aria-label="停止"
                            onClick={() => setBusy(false)}
                          >
                            <span {...stylex.props(storyStyles.stopGlyph)} aria-hidden />
                          </Button>
                        </>
                      ) : (
                        <Button
                          variant="solid"
                          size="small"
                          shape="pill"
                          icon
                          disabled={!draft.trim()}
                          aria-label="发送"
                          onClick={() => handleSendText(draft)}
                        >
                          <ArrowUp size={14} />
                        </Button>
                      )}
                    </div>
                  </div>
                </div>
              </div>
            </div>

            {treeOpen ? (
              <PaContextTreePanel
                tree={tree}
                focusedNodeId={focusRequest?.nodeId ?? null}
                focusSeq={focusRequest?.seq ?? 0}
                overlay={isNarrowViewport}
                onClose={() => {
                  setTreeOpen(false);
                  treeBtnRef.current?.focus();
                }}
                onFoldNow={handleFoldNow}
                onTogglePin={handleTogglePin}
                onExpandNode={handleExpandNode}
              />
            ) : null}
          </div>
        </div>
      </div>
    </PaConversationContext.Provider>
  );
}

const meta: Meta<typeof Hebi8PaShowcase> = {
  title: 'PA/Hebi8',
  component: Hebi8PaShowcase,
  parameters: {
    layout: 'fullscreen',
  },
};

export default meta;
type Story = StoryObj<typeof Hebi8PaShowcase>;

export const LightConversation: Story = {
  args: {
    themeMode: 'light',
    initialTreeOpen: false,
    initialSettingsOpen: false,
    initialUnreadCount: 2,
    showDeliveryCues: false,
    showFallbackTurn: false,
  },
};

export const DarkConversationWithContextTree: Story = {
  args: {
    themeMode: 'dark',
    initialTreeOpen: true,
    initialSettingsOpen: false,
    initialUnreadCount: 2,
    showDeliveryCues: true,
    showFallbackTurn: true,
  },
};

export const LightSettingsPopover: Story = {
  args: {
    themeMode: 'light',
    initialTreeOpen: false,
    initialSettingsOpen: true,
    initialUnreadCount: 0,
    showDeliveryCues: false,
    showFallbackTurn: false,
  },
};
