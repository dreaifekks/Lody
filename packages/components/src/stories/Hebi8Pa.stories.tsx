import type { Meta, StoryObj } from '@storybook/react';
import * as stylex from '@stylexjs/stylex';
import { colors, darkTheme, lightTheme } from '@lody/ui/tokens/colors.stylex';
import { radius, space, text } from '@lody/ui/tokens/scales.stylex';
import { Button } from '@lody/ui/button';
import { GitBranch, SlidersHorizontal } from 'lucide-react';
import { useState } from 'react';
import {
  HEBI8_PA_DEFAULT_HOLD_MS,
  HEBI8_PA_TITLE,
  type MachineId,
  type MachineMeta,
  type MessageContent,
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

const storyStyles = stylex.create({
  shell: {
    display: 'flex',
    width: '100%',
    height: '680px',
    backgroundColor: colors.background,
    color: colors.label,
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: colors.separator,
    borderRadius: radius.medium,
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
    display: 'flex',
    flexDirection: 'column',
    gap: space[2],
  },
  sidebarHint: {
    fontSize: text.captionSize,
    color: colors.tertiaryLabel,
    paddingInline: space[2],
    paddingTop: space[2],
  },
  mainCol: {
    flex: '1 1 0',
    minWidth: 0,
    display: 'flex',
    flexDirection: 'column',
  },
  header: {
    height: '48px',
    flexShrink: 0,
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingInline: space[4],
    borderBottomWidth: '1px',
    borderBottomStyle: 'solid',
    borderBottomColor: colors.separator,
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
  bodyRow: {
    flex: '1 1 0',
    minHeight: 0,
    display: 'flex',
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
    overflowY: 'auto',
    paddingInline: space[6],
    paddingBlock: space[4],
    display: 'flex',
    flexDirection: 'column',
    gap: space[4],
  },
  composerShell: {
    paddingInline: space[6],
    paddingBottom: space[4],
    display: 'flex',
    flexDirection: 'column',
    gap: space[1.5],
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
  },
  composerInput: {
    fontSize: text.bodySize,
    color: colors.tertiaryLabel,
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
            '已经帮你在 devNuc 开了独立任务跑回归测试。',
            '顺便看了一眼 hetz Hub，目前在线且只跑 streams，不会抢 PA 宿主。',
          ],
          replyTo: 'u_turn_1',
          react: '👍',
        },
      },
    },
  },
];

function Hebi8PaShowcase({
  theme,
  initialTreeOpen = true,
  initialSettingsOpen = false,
  showBurstStates = true,
}: {
  theme: 'light' | 'dark';
  initialTreeOpen?: boolean;
  initialSettingsOpen?: boolean;
  showBurstStates?: boolean;
}) {
  const [treeOpen, setTreeOpen] = useState(initialTreeOpen);
  const [settingsOpen, setSettingsOpen] = useState(initialSettingsOpen);
  const [focusedNodeId, setFocusedNodeId] = useState<string | null>(
    initialTreeOpen ? 'seg_cc33dd44' : null
  );
  const [tree, setTree] = useState<PaLineTreeResult>(SYNTHETIC_TREE);
  const [unreadCount, setUnreadCount] = useState(2);
  const [replyTo, setReplyTo] = useState<PaReplyTo | null>(
    showBurstStates
      ? {
          targetId: 'say_a1b2c3d4',
          from: 'pa',
          quote: '顺便看了一眼 hetz Hub，目前在线且只跑 streams，不会抢 PA 宿主。',
        }
      : null
  );
  const [setting, setSetting] = useState<WorkspaceHebi8PaSetting>({
    v: 1,
    paSessionId: SYNTHETIC_PA_SESSION,
    hostMachineId: SYNTHETIC_DEV_MACHINE,
    legacyBoardsMode: 'readonly',
    holdMs: HEBI8_PA_DEFAULT_HOLD_MS,
  });

  const quoteLookup = new Map<string, { from: PaReplyTo['from']; quote: string }>([
    ['u_turn_1', { from: 'user', quote: '帮我盯一下 devNuc 的测试，顺便看下 hetz' }],
    [
      'say_a1b2c3d4',
      {
        from: 'pa',
        quote: '顺便看了一眼 hetz Hub，目前在线且只跑 streams，不会抢 PA 宿主。',
      },
    ],
  ]);

  const handleExpandNode = async (nodeId: string): Promise<PaLineExpandResult> => ({
    type: 'pa/line-expand',
    paSessionId: SYNTHETIC_PA_SESSION,
    node: { id: nodeId },
    pinned: tree.pins.includes(nodeId),
    offset: 0,
    limit: 20,
    totalTurns: 2,
    hasMore: false,
    turns: [
      {
        id: 't1',
        role: 'user',
        timestamp: '2026-12-07T08:15:00Z',
        text: '我们把 Hebi8 PA 宿主放到 devNuc，hetz 保持 pure Hub。',
      },
      {
        id: 't2',
        role: 'assistant',
        timestamp: '2026-12-07T08:15:18Z',
        text: '收到，已经按这个基线锁定 hostMachineId 校验逻辑。',
      },
    ],
  });

  return (
    <div {...stylex.props(theme === 'dark' ? darkTheme : lightTheme, storyStyles.shell)}>
      <div {...stylex.props(storyStyles.sidebar)}>
        <Hebi8PaSidebarRow selected hasUnreadMessages={false} onOpen={() => undefined} />
        <div {...stylex.props(storyStyles.sidebarHint)}>Projects · devNuc / Mac mini</div>
      </div>

      <div {...stylex.props(storyStyles.mainCol)}>
        <div {...stylex.props(storyStyles.header)}>
          <span {...stylex.props(storyStyles.headerTitle)}>{HEBI8_PA_TITLE}</span>
          <div {...stylex.props(storyStyles.headerActions)}>
            <Button
              variant="ghost"
              size="small"
              icon
              aria-label="上下文"
              onClick={() => {
                setTreeOpen((prev) => !prev);
                setSettingsOpen(false);
              }}
            >
              <GitBranch size={16} />
            </Button>
            <Button
              variant="ghost"
              size="small"
              icon
              aria-label="Hebi8 设置"
              onClick={() => setSettingsOpen((prev) => !prev)}
            >
              <SlidersHorizontal size={16} />
            </Button>
            {settingsOpen ? (
              <PaSettingsPopover
                setting={setting}
                machines={SYNTHETIC_MACHINES}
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
        </div>

        <div {...stylex.props(storyStyles.bodyRow)}>
          <PaConversationContext.Provider
            value={{
              isPa: true,
              reactionsByTargetId: new Map([['u_turn_1', ['👍']]]),
              quoteLookupByTargetId: quoteLookup,
              onReplyTo: setReplyTo,
              onFlushHold: () => undefined,
              onFocusTreeNode: (nodeId) => {
                setTreeOpen(true);
                setFocusedNodeId(nodeId);
              },
            }}
          >
            <div {...stylex.props(storyStyles.streamCol)}>
              <div {...stylex.props(storyStyles.streamScroll)}>
                <PaFoldRolloverDivider
                  meta={{
                    kind: 'pa_fold_rollover',
                    trigger: 'manual',
                    status: 'done',
                    nodeId: 'seg_cc33dd44',
                    usedBefore: 146_000,
                    usedAfter: 11_000,
                  }}
                />

                <PaUserBubbleView
                  turnId="u_turn_1"
                  text="帮我盯一下 devNuc 的测试，顺便看下 hetz"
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
                      id: 'card-1',
                      sessionId: 'sess-worker-1',
                      title: 'devNuc · vitest 回归检查',
                      element: (
                        <CreatedSessionOperationCard
                          sessionId={'sess-worker-1' as SessionId}
                          fallbackTitle="devNuc · vitest 回归检查"
                          status="running"
                        />
                      ),
                    },
                  ]}
                />

                {showBurstStates ? (
                  <>
                    <PaUserBubbleView
                      turnId="u_turn_2"
                      text="对了，等它跑完顺便把 typecheck 也跑一下"
                      paDelivery="queued_mid_round"
                    />
                    <PaUserBubbleView
                      turnId="u_turn_3"
                      text="如果失败直接贴报错行号"
                      paDelivery="holding"
                      onFlushHold={() => undefined}
                    />
                  </>
                ) : null}
              </div>

              <div {...stylex.props(storyStyles.composerShell)}>
                <PaUnreadUpdatesChip
                  unreadCount={unreadCount}
                  onInspectUpdates={() => setUnreadCount(0)}
                  onDismiss={() => setUnreadCount(0)}
                />
                <div {...stylex.props(storyStyles.composerBox)}>
                  <PaReplyChip replyTo={replyTo} onClear={() => setReplyTo(null)} />
                  <div {...stylex.props(storyStyles.composerInput)}>发消息…</div>
                </div>
              </div>
            </div>
          </PaConversationContext.Provider>

          {treeOpen ? (
            <PaContextTreePanel
              tree={tree}
              focusedNodeId={focusedNodeId}
              onClose={() => setTreeOpen(false)}
              onFoldNow={() => setTree((prev) => ({ ...prev, headTurns: 0 }))}
              onTogglePin={(nodeId, pinned) => {
                setTree((prev) => ({
                  ...prev,
                  pins: pinned
                    ? [...new Set([...prev.pins, nodeId])]
                    : prev.pins.filter((id) => id !== nodeId),
                  nodes: prev.nodes.map((node) =>
                    node.id === nodeId ? { ...node, pinned } : node
                  ),
                }));
              }}
              onExpandNode={handleExpandNode}
            />
          ) : null}
        </div>
      </div>
    </div>
  );
}

const meta: Meta<typeof Hebi8PaShowcase> = {
  title: 'PA/Hebi8Pa',
  component: Hebi8PaShowcase,
  parameters: { layout: 'fullscreen' },
};

export default meta;
type Story = StoryObj<typeof Hebi8PaShowcase>;

export const LodyLightMainAndTree: Story = {
  args: {
    theme: 'light',
    initialTreeOpen: true,
    initialSettingsOpen: false,
    showBurstStates: true,
  },
};

export const VesperDarkMainAndTree: Story = {
  args: {
    theme: 'dark',
    initialTreeOpen: true,
    initialSettingsOpen: false,
    showBurstStates: true,
  },
};

export const SettingsPopoverLight: Story = {
  args: {
    theme: 'light',
    initialTreeOpen: false,
    initialSettingsOpen: true,
    showBurstStates: false,
  },
};

export const SettingsPopoverDark: Story = {
  args: {
    theme: 'dark',
    initialTreeOpen: false,
    initialSettingsOpen: true,
    showBurstStates: false,
  },
};
