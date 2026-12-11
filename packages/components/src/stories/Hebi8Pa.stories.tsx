import type { Meta, StoryObj } from '@storybook/react';
import * as stylex from '@stylexjs/stylex';
import { colors } from '@lody/ui/tokens/colors.stylex';
import { radius, space, text } from '@lody/ui/tokens/scales.stylex';
import { Button } from '@lody/ui/button';
import { PopupContainerProvider } from '@lody/ui/popup-container';
import { ArrowDown, ArrowUp, GitBranch, MessageSquarePlus, SlidersHorizontal } from 'lucide-react';
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
} from 'react';
import {
  HEBI8_PA_DEFAULT_HOLD_MS,
  HEBI8_PA_DEFAULT_QUICK_REACTIONS,
  HEBI8_PA_TITLE,
  classifyPaUserTurn,
  type MachineId,
  type MachineMeta,
  type MessageContent,
  type PaDeliveryState,
  type PaLineExpandResult,
  type PaLineTreeResult,
  type PaMessageStyle,
  type PaReplyTo,
  type SessionHistory,
  type SessionHistoryParsed,
  type SessionId,
  type SessionMeta,
  type WorkspaceHebi8PaSetting,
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
  PaSystemWakePill,
  PaToolbarActionsPortal,
  PaUserBubbleView,
  resolvePaHeaderActionsMountTarget,
  type PaAttentionPromptItem,
  type PaToggleReactionInput,
} from '@/components/pa';
import { buildChatStreamItems } from '@/components/ai-gui/build-chat-stream-items';
import { buildChatVirtualRows } from '@/components/ai-gui/view';
import { createConversationViewFromHistory } from '@/lib/conversation-view';
import { ChatComposer } from '@/components/chat/chat-composer';
import { LoroSidebar } from '@/components/loro-sidebar';
import { ConversationColumn } from '@/components/shared/conversation-column';
import { SessionInfoBar } from '@/components/sessions/session-info-bar';
import { Hebi8SettingsView } from '@/components/settings/hebi8-setting';
import { settingsFlat } from '@/components/settings/material.stylex';
import { CreatedSessionOperationCard } from '@/components/ai-gui/created-session-operation-card';
import { SessionLinkProvider } from '@/components/ai-gui/session-link-context';
import { SESSION_DEEP_LINK_EVENT } from '@/lib/session-deep-link';
import {
  SessionConversationPage,
  SessionConversationPageHeader,
} from '@/components/sessions/session-conversation-page';
import {
  applyVSCodeThemeCssVariables,
  createThemeCssVariables,
  getBundledVSCodeThemeByIdSync,
} from '@/lib/vscode-theme';
import { productDarkPalette, productLightPalette } from '@/lib/vscode-theme/lody-ui-palette.stylex';
import type { SidebarUpdatedItem } from '@/components/sidebar-updated-session-list';
import type { ComposerInputElement } from '@/ui/mention/composer-input';
import {
  AuthenticatedConvexContext,
  useOptionalAuthenticatedConvex,
  type AuthenticatedConvexContextValue,
} from '@/hooks/use-authenticated-convex';
import { SettingsStoryProviders } from './settings-story-shell';

const MOBILE_MEDIA = '@media (max-width: 767px)';

const storyStyles = stylex.create({
  shell: {
    position: 'relative',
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
    gap: '2px',
  },
  sidebarNewChatBtn: {
    display: 'flex',
    alignItems: 'center',
    gap: space[2],
    height: '32px',
    width: '100%',
    paddingInline: space[2],
    borderWidth: 0,
    borderRadius: radius.small,
    backgroundColor: { default: 'transparent', ':hover': colors.hoverFill },
    color: colors.label,
    fontSize: text.subheadlineSize,
    fontWeight: 500,
    cursor: 'pointer',
    textAlign: 'start',
  },
  sidebarSectionHeading: {
    paddingInline: space[2],
    paddingTop: space[3],
    paddingBottom: space[1],
    fontSize: text.captionSize,
    color: colors.tertiaryLabel,
  },
  streamAreaWrap: {
    position: 'relative',
    flex: '1 1 0',
    minHeight: 0,
    minWidth: 0,
    display: 'flex',
    flexDirection: 'column',
  },
  attentionOverlay: {
    position: 'absolute',
    insetInline: 0,
    bottom: 0,
    zIndex: 5,
    pointerEvents: 'none',
  },
  infoBarMock: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: space[2],
    paddingInline: space[3],
    paddingBlock: space[1.5],
    borderTopLeftRadius: radius.medium,
    borderTopRightRadius: radius.medium,
    borderWidth: '1px',
    borderBottomWidth: 0,
    borderStyle: 'solid',
    borderColor: colors.separator,
    backgroundColor: colors.trayBackground,
    fontSize: text.footnoteSize,
    color: colors.secondaryLabel,
  },
  composerBoxGlued: {
    borderTopLeftRadius: 0,
    borderTopRightRadius: 0,
  },
  settingsPageShell: {
    minHeight: '100vh',
    padding: space[6],
    backgroundColor: colors.background,
    color: colors.label,
    fontFamily: 'system-ui, -apple-system, sans-serif',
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
  storyMediaCard: {
    display: 'flex',
    alignItems: 'center',
    gap: space[2],
    padding: space[2],
    borderRadius: radius.medium,
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: colors.separator,
    backgroundColor: colors.elevatedBackground,
  },
  storyMediaThumb: {
    width: '64px',
    height: '44px',
    borderRadius: radius.small,
    backgroundColor: colors.wellBackground,
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: colors.separator,
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    color: colors.secondaryLabel,
    fontSize: text.captionSize,
    flexShrink: 0,
  },
  storyCardTitle: {
    fontSize: text.subheadlineSize,
    fontWeight: 500,
    color: colors.label,
  },
  storyCardSub: {
    fontSize: text.footnoteSize,
    color: colors.secondaryLabel,
  },
  realSidebarFrame: {
    width: '264px',
    height: '100vh',
    flexShrink: 0,
    borderInlineEndWidth: '1px',
    borderInlineEndStyle: 'solid',
    borderInlineEndColor: colors.separator,
  },
  realSidebarPane: {
    flex: '1 1 0',
    minWidth: 0,
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    padding: space[6],
    color: colors.secondaryLabel,
    fontSize: text.subheadlineSize,
  },
  realComposerArea: {
    flexShrink: 0,
    paddingInline: { default: space[4], [MOBILE_MEDIA]: space[2] },
    paddingBottom: space[3],
  },
  realComposerColumn: {
    display: 'flex',
    flexDirection: 'column',
    width: '100%',
    minWidth: 0,
  },
  realComposerSendGlyph: {
    width: '14px',
    height: '14px',
  },
  desktopTitlebar: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: space[2],
    height: '44px',
    paddingInline: space[3],
    borderBottomWidth: '1px',
    borderBottomStyle: 'solid',
    borderBottomColor: colors.separator,
    backgroundColor: colors.secondaryBackground,
    overflow: 'hidden',
    flexShrink: 0,
  },
  desktopTabStrip: {
    display: 'flex',
    alignItems: 'center',
    gap: space[2],
    minWidth: 0,
    overflow: 'hidden',
  },
  desktopTabPill: {
    display: 'inline-flex',
    alignItems: 'center',
    height: '28px',
    paddingInline: '10px',
    borderRadius: radius.small,
    backgroundColor: colors.elevatedBackground,
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: colors.separator,
    fontSize: text.footnoteSize,
    fontWeight: 500,
    color: colors.label,
    whiteSpace: 'nowrap',
  },
  desktopToolbarPortalHost: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'flex-end',
    overflow: 'hidden',
    flexShrink: 0,
  },
  desktopToolbarRow: {
    display: 'flex',
    alignItems: 'center',
    gap: space[1],
  },
  storyControlBar: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: space[2],
    flexWrap: 'wrap',
    paddingInline: { default: space[6], [MOBILE_MEDIA]: space[3] },
    paddingBlock: space[2],
    borderBottomWidth: '1px',
    borderBottomStyle: 'solid',
    borderBottomColor: colors.separator,
    backgroundColor: colors.secondaryBackground,
  },
  storyControlGroup: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: space[1.5],
    flexWrap: 'wrap',
  },
  storyControlMeta: {
    fontSize: text.footnoteSize,
    color: colors.secondaryLabel,
  },
  streamSliceRow: {
    width: '100%',
    minWidth: 0,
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
            '**hetz** 纯 Hub 心跳与同步正常，`Mac mini` 上的 PR 审查刚完成。',
            '已在 `devNuc` 发起回归测试 [@devNuc 回归测试](lody://session/sess-dev-regression?workspace=ws-demo)，完成后会在列表里标绿。',
          ],
          replyTo: 'turn-u-1',
          react: '👍',
        },
        paSayTimestamp: '2026-12-07T09:42:12.000Z',
      },
    },
  },
];

const SYNTHETIC_NATIVE_SURFACE_PA_ITEMS: MessageContent[] = [
  { type: 'thought', text: '汇总节点健康度、拉起回归会话并展示内联状态面板。' },
  {
    type: 'tool_call',
    toolCallId: 'tc_bg_status',
    toolName: 'mcp_lody_lody_session_status_many',
    title: 'Inspect session states',
    status: 'completed',
  },
  {
    type: 'tool_call',
    toolCallId: 'tc_native_say_1',
    toolName: 'mcp_lody_lody_pa_say',
    title: 'Send reply',
    status: 'completed',
    _meta: {
      lody: {
        paSay: {
          spokeId: 'say_native_1',
          parts: [
            '节点状态与派单进展如下，可直接点击 [@devNuc 回归测试](lody://session/sess-dev-regression?workspace=ws-demo) 查看详情：',
          ],
        },
        paSayTimestamp: '2026-12-07T10:15:01.000Z',
      },
    },
  },
  {
    type: 'tool_call',
    toolCallId: 'tc_native_widget_1',
    toolName: 'mcp_lody_lody_show_widget',
    title: 'Show cluster overview',
    status: 'completed',
    rawInput: {
      title: 'LAN 节点状态面板',
      widget_code:
        '<div style="font-family:system-ui;padding:12px"><strong>devNuc</strong>: Online · <strong>Mac mini</strong>: Online · <strong>hetz</strong>: Hub-only</div>',
      toolSummary: 'Show cluster overview',
    },
  },
  {
    type: 'tool_call',
    toolCallId: 'tc_native_create_1',
    toolName: 'mcp_lody_lody_session_create',
    title: 'Create regression worker',
    status: 'completed',
    rawInput: {
      title: 'devNuc · PA 原生组件回归',
      toolSummary: 'Create regression worker',
    },
    rawOutput: {
      sessionId: 'sess-dev-native-reg',
      title: 'devNuc · PA 原生组件回归',
      status: 'running',
    },
  },
  {
    type: 'image',
    imageId: 'img-story-cluster-1',
    mimeType: 'image/png',
    fileName: 'cluster-latency.png',
    sizeBytes: 48_200,
  },
  {
    type: 'system_notice',
    name: 'schedule_proposal',
    meta: {
      proposalId: 'prop-1',
      title: '每日巡检 LAN Hub',
      prompt: '检查 hetz 与 devNuc 同步状态',
      rule: { kind: 'daily', hour: 9, minute: 0 },
    },
  },
  {
    type: 'tool_call',
    toolCallId: 'tc_native_say_2',
    toolName: 'mcp_lody_lody_pa_say',
    title: 'Send follow-up',
    status: 'completed',
    _meta: {
      lody: {
        paSay: {
          spokeId: 'say_native_2',
          parts: ['上面的面板、会话卡、截图和定时提案卡都保持原顺序直接展示。'],
        },
        paSayTimestamp: '2026-12-07T10:15:06.000Z',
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

function useSyncStoryRootTheme(themeMode: 'light' | 'dark') {
  useLayoutEffect(() => {
    if (typeof document === 'undefined') return undefined;
    const root = document.documentElement;
    const prevClassName = root.className;
    const prevDataTheme = root.getAttribute('data-theme');
    const prevColorScheme = root.style.colorScheme;
    const bundled = getBundledVSCodeThemeByIdSync(themeMode === 'dark' ? 'vesper' : 'lody-light');
    const applied = bundled ? applyVSCodeThemeCssVariables(root, bundled) : null;
    root.classList.remove('light', 'dark');
    root.classList.add(themeMode);
    root.setAttribute('data-theme', themeMode);
    root.style.colorScheme = themeMode;
    return () => {
      applied?.dispose();
      root.className = prevClassName;
      if (prevDataTheme === null) {
        root.removeAttribute('data-theme');
      } else {
        root.setAttribute('data-theme', prevDataTheme);
      }
      root.style.colorScheme = prevColorScheme;
    };
  }, [themeMode]);
}

function Hebi8PaShowcase({
  themeMode,
  initialMessageStyle = 'lody',
  initialDisplayName = HEBI8_PA_TITLE,
  initialAvatar = '',
  initialTreeOpen = false,
  initialSettingsOpen = false,
  initialUnreadCount = 2,
  showBlockerPrompt = false,
  showDeliveryCues = false,
  showFallbackTurn = false,
  showNativeSurfacesTurn = false,
}: {
  themeMode: 'light' | 'dark';
  initialMessageStyle?: PaMessageStyle;
  initialDisplayName?: string;
  initialAvatar?: string;
  initialTreeOpen?: boolean;
  initialSettingsOpen?: boolean;
  initialUnreadCount?: number;
  showBlockerPrompt?: boolean;
  showDeliveryCues?: boolean;
  showFallbackTurn?: boolean;
  showNativeSurfacesTurn?: boolean;
}) {
  useSyncStoryRootTheme(themeMode);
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
  const [blockerVisible, setBlockerVisible] = useState(showBlockerPrompt);
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState(showDeliveryCues);
  const [openedSessionTitle, setOpenedSessionTitle] = useState<string | null>(null);
  const [tree, setTree] = useState<PaLineTreeResult>(SYNTHETIC_TREE);
  const [userReactions, setUserReactions] = useState<Record<string, string[]>>({
    say_a1b2c3d4: ['👌'],
  });
  const [setting, setSetting] = useState<WorkspaceHebi8PaSetting>({
    v: 1,
    paSessionId: SYNTHETIC_PA_SESSION,
    hostMachineId: SYNTHETIC_DEV_MACHINE,
    legacyBoardsMode: 'readonly',
    holdMs: HEBI8_PA_DEFAULT_HOLD_MS,
    messageStyle: initialMessageStyle,
    displayName: initialDisplayName,
    avatar: initialAvatar,
    quickReactions: [...HEBI8_PA_DEFAULT_QUICK_REACTIONS],
    reactionWakeMode: 'silent',
    attentionPromptScope: 'low_stimulus',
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
  const [shellEl, setShellEl] = useState<HTMLDivElement | null>(null);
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

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const onDeepLink = (event: Event) => {
      const detail = (event as CustomEvent<string>).detail;
      if (typeof detail === 'string') {
        setOpenedSessionTitle(detail);
      }
    };
    window.addEventListener(SESSION_DEEP_LINK_EVENT, onDeepLink);
    return () => window.removeEventListener(SESSION_DEEP_LINK_EVENT, onDeepLink);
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

  const handleToggleReaction = useCallback(({ targetId, emoji, active }: PaToggleReactionInput) => {
    setUserReactions((prev) => {
      const current = prev[targetId] ?? [];
      const nextList = active
        ? current.includes(emoji)
          ? current
          : [...current, emoji]
        : current.filter((item) => item !== emoji);
      const next = { ...prev };
      if (nextList.length > 0) next[targetId] = nextList;
      else delete next[targetId];
      return next;
    });
  }, []);

  const attentionPrompts = useMemo<PaAttentionPromptItem[]>(() => {
    const prompts: PaAttentionPromptItem[] = [];
    if (blockerVisible) {
      prompts.push({
        id: 'blockers',
        kind: 'blockers',
        count: 1,
        label: '1 个会话待确认权限',
        sessions: [
          {
            id: 'sess-blocker-1' as SessionId,
            title: 'devNuc · 数据库迁移审批',
          } as SessionMeta,
        ],
      });
    }
    if (unreadCount > 0) {
      prompts.push({
        id: 'unread',
        kind: 'unread',
        count: unreadCount,
        label: `${unreadCount} 个独立对话有新回复`,
        sessions: [],
      });
    }
    return prompts;
  }, [blockerVisible, unreadCount]);

  const paContextValue = useMemo(
    () => ({
      isPa: true as const,
      messageStyle: setting.messageStyle ?? 'lody',
      displayName: setting.displayName?.trim() || HEBI8_PA_TITLE,
      avatar: setting.avatar?.trim() ?? '',
      quickReactions: setting.quickReactions ?? HEBI8_PA_DEFAULT_QUICK_REACTIONS,
      reactionsByTargetId: new Map<string, string[]>([['turn-u-1', ['👍']]]),
      userReactionsByTargetId: new Map<string, string[]>(Object.entries(userReactions)),
      quoteLookupByTargetId: quoteLookup,
      userProfile: { name: 'Dreaife', image: null },
      onFocusTreeNode: handleFocusTreeNode,
      onReplyTo: (target: PaReplyTo) => setReplyTo(target),
      onToggleReaction: handleToggleReaction,
      onFlushHold: () => handleFlushHold(),
    }),
    [
      handleFocusTreeNode,
      handleToggleReaction,
      quoteLookup,
      setting.avatar,
      setting.displayName,
      setting.messageStyle,
      setting.quickReactions,
      userReactions,
    ]
  );

  return (
    <SessionLinkProvider enabled>
      <PaConversationContext.Provider value={paContextValue}>
        <div ref={setShellEl} style={themeVars} {...stylex.props(palette, storyStyles.shell)}>
          <PopupContainerProvider container={shellEl}>
            <div {...stylex.props(storyStyles.sidebar)}>
              <button type="button" {...stylex.props(storyStyles.sidebarNewChatBtn)}>
                <MessageSquarePlus size={15} />
                <span>New chat</span>
              </button>
              <Hebi8PaSidebarRow
                selected={true}
                displayName={setting.displayName}
                avatar={setting.avatar}
                isWorking={busy}
                hasUnreadMessages={false}
                onOpen={() => {}}
              />
              <span {...stylex.props(storyStyles.sidebarSectionHeading)}>Pinned</span>
            </div>

            <div {...stylex.props(storyStyles.mainCol)}>
              <SessionConversationPageHeader
                sidePanel
                titleSlot={
                  <span {...stylex.props(storyStyles.headerTitle)}>
                    {setting.displayName?.trim() || HEBI8_PA_TITLE}
                  </span>
                }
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
                        anchorRef={settingsBtnRef}
                        inRound={busy}
                        onClose={(reason) => {
                          setSettingsOpen(false);
                          if (reason !== 'outside') {
                            settingsBtnRef.current?.focus();
                          }
                        }}
                        onSelectHost={(hostMachineId) =>
                          setSetting((prev) => ({ ...prev, hostMachineId }))
                        }
                        onChangeHoldMs={(holdMs) => setSetting((prev) => ({ ...prev, holdMs }))}
                        onChangeMessageStyle={(messageStyle) =>
                          setSetting((prev) => ({ ...prev, messageStyle }))
                        }
                        onChangeLegacyBoardsMode={(legacyBoardsMode) =>
                          setSetting((prev) => ({ ...prev, legacyBoardsMode }))
                        }
                        onOpenAllSettings={() => {
                          setSettingsOpen(false);
                          setOpenedSessionTitle('Settings > Hebi8');
                        }}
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
                  <div {...stylex.props(storyStyles.streamAreaWrap)}>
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
                        text="帮我看看 `devNuc` 和 **Mac mini** 今天跑得怎么样"
                        timestamp="2026-12-07T09:42:00.000Z"
                        paDelivery="delivered"
                        reactions={['👍']}
                        onReplyTo={setReplyTo}
                      />

                      <PaAssistantTurnView
                        turnId="turn-a-1"
                        timestamp="2026-12-07T09:42:12.000Z"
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
                                onNavigateSession={() =>
                                  setOpenedSessionTitle('devNuc · Lody 回归测试')
                                }
                              />
                            ),
                          },
                        ]}
                      />

                      {openedSessionTitle ? (
                        <div
                          data-testid="story-opened-session"
                          {...stylex.props(storyStyles.navNotice)}
                        >
                          {openedSessionTitle}
                        </div>
                      ) : null}

                      {showNativeSurfacesTurn ? (
                        <PaAssistantTurnView
                          turnId="turn-a-native-surfaces"
                          sessionId={SYNTHETIC_PA_SESSION}
                          timestamp="2026-12-07T10:15:01.000Z"
                          items={SYNTHETIC_NATIVE_SURFACE_PA_ITEMS}
                          durationSeconds={6}
                          surfaceKey="review+widget"
                          onNavigateSession={(target) =>
                            setOpenedSessionTitle(`lody://session/${target.sessionId}`)
                          }
                          renderNativeItem={(nativeItem) => {
                            if (nativeItem.type === 'image') {
                              return (
                                <div
                                  data-testid="story-native-image"
                                  {...stylex.props(storyStyles.storyMediaCard)}
                                >
                                  <div {...stylex.props(storyStyles.storyMediaThumb)}>PNG</div>
                                  <div>
                                    <div {...stylex.props(storyStyles.storyCardTitle)}>
                                      cluster-latency.png
                                    </div>
                                    <div {...stylex.props(storyStyles.storyCardSub)}>
                                      lody_upload 内联图片产物
                                    </div>
                                  </div>
                                </div>
                              );
                            }
                            if (nativeItem.type === 'system_notice') {
                              const title =
                                (nativeItem.meta as { title?: string } | undefined)?.title ??
                                nativeItem.name;
                              return (
                                <div
                                  data-testid="story-native-proposal"
                                  {...stylex.props(storyStyles.storyMediaCard)}
                                >
                                  <div>
                                    <div {...stylex.props(storyStyles.storyCardTitle)}>{title}</div>
                                    <div {...stylex.props(storyStyles.storyCardSub)}>
                                      定时任务提案卡片（待确认）
                                    </div>
                                  </div>
                                </div>
                              );
                            }
                            return null;
                          }}
                        />
                      ) : null}

                      {showFallbackTurn ? (
                        <PaAssistantTurnView
                          turnId="turn-a-fallback"
                          timestamp="2026-12-07T09:43:00.000Z"
                          items={SYNTHETIC_FALLBACK_ITEMS}
                        />
                      ) : null}

                      {extraMessages.map((msg, idx) => (
                        <PaUserBubbleView
                          key={msg.id}
                          turnId={msg.id}
                          text={msg.text}
                          timestamp="2026-12-07T09:44:00.000Z"
                          paDelivery={msg.delivery}
                          paReplyTo={msg.replyTo}
                          reactions={msg.reactions}
                          nextSameRole={idx < extraMessages.length - 1}
                          onReplyTo={setReplyTo}
                          onFlushHold={
                            msg.delivery === 'holding' ? () => handleFlushHold(msg.id) : undefined
                          }
                        />
                      ))}
                      <PaAttentionScrollSpacer promptCount={attentionPrompts.length} />
                    </div>

                    {attentionPrompts.length > 0 ? (
                      <div {...stylex.props(storyStyles.attentionOverlay)}>
                        <PaAttentionPrompts
                          prompts={attentionPrompts}
                          onSelectPrompt={(prompt) => {
                            if (prompt.kind === 'blockers') {
                              setBlockerVisible(false);
                              setOpenedSessionTitle('devNuc · 数据库迁移审批');
                              return;
                            }
                            setUnreadCount(0);
                            handleSendText('帮我汇总刚才更新的独立对话进展', true);
                          }}
                          onDismissPrompt={(kind) => {
                            if (kind === 'blockers') setBlockerVisible(false);
                            else setUnreadCount(0);
                          }}
                        />
                      </div>
                    ) : null}
                  </div>

                  <div {...stylex.props(storyStyles.composerShell)}>
                    <div>
                      <div {...stylex.props(storyStyles.infoBarMock)}>
                        <span>devNuc · Online</span>
                        <span>{setting.messageStyle === 'telegram' ? 'Telegram' : 'Lody'}</span>
                      </div>
                      <div {...stylex.props(storyStyles.composerBox, storyStyles.composerBoxGlued)}>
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
          </PopupContainerProvider>
        </div>
      </PaConversationContext.Provider>
    </SessionLinkProvider>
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
  globals: { theme: 'dark' },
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

export const TelegramStyleDark: Story = {
  globals: { theme: 'dark' },
  args: {
    themeMode: 'dark',
    initialMessageStyle: 'telegram',
    initialDisplayName: 'Hebi8',
    initialAvatar: '🐍',
    initialTreeOpen: false,
    initialSettingsOpen: false,
    initialUnreadCount: 2,
    showBlockerPrompt: true,
    showDeliveryCues: true,
    showFallbackTurn: false,
  },
};

function Hebi8SettingsPageShowcase({
  themeMode,
  uninitializedWithError = false,
}: {
  themeMode: 'light' | 'dark';
  uninitializedWithError?: boolean;
}) {
  useSyncStoryRootTheme(themeMode);
  const [setting, setSetting] = useState<WorkspaceHebi8PaSetting | null>(() =>
    uninitializedWithError
      ? null
      : {
          v: 1,
          paSessionId: SYNTHETIC_PA_SESSION,
          hostMachineId: SYNTHETIC_DEV_MACHINE,
          legacyBoardsMode: 'readonly',
          holdMs: HEBI8_PA_DEFAULT_HOLD_MS,
          messageStyle: 'lody',
          displayName: HEBI8_PA_TITLE,
          avatar: '🐍',
          quickReactions: [...HEBI8_PA_DEFAULT_QUICK_REACTIONS],
          reactionWakeMode: 'silent',
          attentionPromptScope: 'low_stimulus',
        }
  );
  const [error, setError] = useState<string | null>(
    uninitializedWithError
      ? 'PA_HOST_OFFLINE: 目标宿主机 devNuc 当前离线，无法初始化 Hebi8。'
      : null
  );
  const themeVars = useMemo(() => {
    const bundled = getBundledVSCodeThemeByIdSync(themeMode === 'dark' ? 'vesper' : 'lody-light');
    return bundled ? (createThemeCssVariables(bundled) as CSSProperties) : undefined;
  }, [themeMode]);
  const palette = themeMode === 'dark' ? productDarkPalette : productLightPalette;

  return (
    <div style={themeVars} {...stylex.props(palette, settingsFlat, storyStyles.settingsPageShell)}>
      <Hebi8SettingsView
        setting={setting}
        machines={SYNTHETIC_MACHINES}
        onlineMachineIds={new Set([SYNTHETIC_DEV_MACHINE, SYNTHETIC_MINI_MACHINE])}
        error={error}
        onDismissError={() => setError(null)}
        onInitialize={
          uninitializedWithError
            ? () => setError('PA_HOST_OFFLINE: 目标宿主机 devNuc 当前离线，请确认在线后重试。')
            : undefined
        }
        onUpdateSettings={(patch) =>
          setSetting((prev) =>
            prev
              ? {
                  ...prev,
                  ...patch,
                  hostMachineId: (patch.hostMachineId ?? prev.hostMachineId) as MachineId,
                }
              : prev
          )
        }
        onSwitchHost={(hostMachineId) =>
          setSetting((prev) => (prev ? { ...prev, hostMachineId } : prev))
        }
      />
    </div>
  );
}

function SidebarWithRealLoroSidebarShowcase({ themeMode }: { themeMode: 'light' | 'dark' }) {
  useSyncStoryRootTheme(themeMode);
  const [selected, setSelected] = useState<'hebi8' | string>('hebi8');
  const themeVars = useMemo(() => {
    const bundled = getBundledVSCodeThemeByIdSync(themeMode === 'dark' ? 'vesper' : 'lody-light');
    return bundled ? (createThemeCssVariables(bundled) as CSSProperties) : undefined;
  }, [themeMode]);
  const palette = themeMode === 'dark' ? productDarkPalette : productLightPalette;
  const now = useMemo(() => new Date('2026-12-07T10:00:00.000Z'), []);
  const pinnedItems = useMemo<SidebarUpdatedItem[]>(
    () => [
      {
        id: 'sess-pin-1',
        kind: 'chat',
        title: 'Supabase 投递材料整理',
        sectionLabel: 'Chats',
        subtitle: null,
        latestMessageAt: now,
        isPinned: true,
      },
    ],
    [now]
  );
  const updatedItems = useMemo<SidebarUpdatedItem[]>(
    () => [
      {
        id: 'sess-recent-1',
        kind: 'chat',
        title: 'LAN Hub SQLite 稳定性排查',
        sectionLabel: 'Chats',
        subtitle: null,
        latestMessageAt: now,
        isPinned: false,
      },
      {
        id: 'sess-recent-2',
        kind: 'chat',
        title: 'iOS 客户端向后兼容核对',
        sectionLabel: 'Chats',
        subtitle: null,
        latestMessageAt: now,
        isPinned: false,
      },
    ],
    [now]
  );

  return (
    <div style={themeVars} {...stylex.props(palette, storyStyles.shell)}>
      <div {...stylex.props(storyStyles.realSidebarFrame)}>
        <LoroSidebar
          workspaceName="Lody LAN"
          userEmail="demo@example.com"
          workspaces={[{ id: 'ws-lan', name: 'Lody LAN' }]}
          currentWorkspaceId="ws-lan"
          repoSections={[]}
          chats={[]}
          organizeMode="updated"
          afterHomeNavContent={
            <Hebi8PaSidebarRow
              selected={selected === 'hebi8'}
              displayName="Hebi8"
              avatar="🐍"
              isWorking={false}
              hasUnreadMessages={true}
              onOpen={() => setSelected('hebi8')}
            />
          }
          pinnedItems={pinnedItems}
          updatedItems={updatedItems}
          updatedSelectedItemId={selected === 'hebi8' ? null : selected}
          onSelectUpdatedItem={(id) => setSelected(id)}
        />
      </div>
      <div {...stylex.props(storyStyles.realSidebarPane)}>
        {selected === 'hebi8' ? 'Hebi8 PA 会话（固定在「新对话」正下方）' : `会话 ${selected}`}
      </div>
    </div>
  );
}

const STORY_OFFLINE_CONVEX_AUTH: AuthenticatedConvexContextValue = {
  authSessionId: null,
  isAuthenticated: false,
  isLoading: false,
  isRecovering: false,
  confirmedUnauthenticated: true,
  claimAutomaticCommand: () => false,
  requestAuthRecovery: () => {},
};

function RealComposerBottomScrollShowcase({ themeMode }: { themeMode: 'light' | 'dark' }) {
  useSyncStoryRootTheme(themeMode);
  const existingConvexAuth = useOptionalAuthenticatedConvex();
  const [prompt, setPrompt] = useState('');
  const [blockerVisible, setBlockerVisible] = useState(true);
  const [unreadCount, setUnreadCount] = useState(2);
  const promptRef = useRef<ComposerInputElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const themeVars = useMemo(() => {
    const bundled = getBundledVSCodeThemeByIdSync(themeMode === 'dark' ? 'vesper' : 'lody-light');
    return bundled ? (createThemeCssVariables(bundled) as CSSProperties) : undefined;
  }, [themeMode]);
  const palette = themeMode === 'dark' ? productDarkPalette : productLightPalette;

  const attentionPrompts = useMemo<PaAttentionPromptItem[]>(() => {
    const list: PaAttentionPromptItem[] = [];
    if (blockerVisible) {
      list.push({
        id: 'blockers',
        kind: 'blockers',
        count: 1,
        label: '1 个会话待确认权限',
        sessions: [
          { id: 'sess-blocker-1' as SessionId, title: 'devNuc · 迁移审批' } as SessionMeta,
        ],
      });
    }
    if (unreadCount > 0) {
      list.push({
        id: 'unread',
        kind: 'unread',
        count: unreadCount,
        label: `${unreadCount} 个独立对话有新回复`,
        sessions: [],
      });
    }
    return list;
  }, [blockerVisible, unreadCount]);

  const fillerTurns = useMemo(
    () =>
      Array.from({ length: 6 }, (_, index) => ({
        userId: `fill-u-${index + 1}`,
        userText: `第 ${index + 1} 轮：确认 devNuc 节点状态与队列消化情况`,
        assistantId: `fill-a-${index + 1}`,
        sayItems: [
          {
            type: 'tool_call' as const,
            toolCallId: `fill-tc-${index + 1}`,
            toolName: 'mcp_lody_lody_pa_say',
            title: 'lody_pa_say',
            status: 'completed' as const,
            _meta: {
              lody: {
                paSay: {
                  spokeId: `say_fill_${index + 1}`,
                  parts: [`第 ${index + 1} 轮状态正常，Loro 同步延迟 < 40ms。`],
                },
                paSayTimestamp: `2026-12-07T09:${String(30 + index * 2).padStart(2, '0')}:10.000Z`,
              },
            },
          },
        ],
      })),
    []
  );

  useEffect(() => {
    const el = scrollRef.current;
    if (el) {
      el.scrollTop = el.scrollHeight;
    }
  }, []);

  const paContextValue = useMemo(
    () => ({
      isPa: true as const,
      messageStyle: 'telegram' as const,
      displayName: HEBI8_PA_TITLE,
      avatar: '🐍',
      quickReactions: HEBI8_PA_DEFAULT_QUICK_REACTIONS,
      reactionsByTargetId: new Map<string, string[]>(),
      userReactionsByTargetId: new Map<string, string[]>(),
      quoteLookupByTargetId: new Map<string, { from: PaReplyTo['from']; quote: string }>(),
      userProfile: { name: 'Dreaife', image: null },
      onReplyTo: () => {},
      onToggleReaction: () => {},
      onFlushHold: () => {},
      onFocusTreeNode: () => {},
    }),
    []
  );

  const content = (
    <SettingsStoryProviders>
      <PaConversationContext.Provider value={paContextValue}>
        <div style={themeVars} {...stylex.props(palette, storyStyles.shell)}>
          <div {...stylex.props(storyStyles.mainCol)}>
            <SessionConversationPageHeader
              sidePanel
              titleSlot={<span {...stylex.props(storyStyles.headerTitle)}>Hebi8</span>}
            />
            <div {...stylex.props(storyStyles.streamAreaWrap)}>
              <div
                ref={scrollRef}
                data-testid="story-real-scroll"
                {...stylex.props(storyStyles.streamScroll)}
              >
                {fillerTurns.map((turn) => (
                  <div key={turn.userId}>
                    <PaUserBubbleView
                      turnId={turn.userId}
                      text={turn.userText}
                      timestamp="2026-12-07T09:30:00.000Z"
                      paDelivery="delivered"
                    />
                    <PaAssistantTurnView
                      turnId={turn.assistantId}
                      timestamp="2026-12-07T09:31:00.000Z"
                      items={turn.sayItems}
                    />
                  </div>
                ))}
                <PaUserBubbleView
                  turnId="turn-bottom-last"
                  text="滚到底部检查最后一条消息正文、时间戳与排队图标是否 100% 不被右下角胶囊遮挡"
                  timestamp="2026-12-07T09:44:00.000Z"
                  paDelivery="queued_mid_round"
                />
                <PaAttentionScrollSpacer promptCount={attentionPrompts.length} />
              </div>

              {attentionPrompts.length > 0 ? (
                <div {...stylex.props(storyStyles.attentionOverlay)}>
                  <PaAttentionPrompts
                    prompts={attentionPrompts}
                    onSelectPrompt={(item) => {
                      if (item.kind === 'blockers') setBlockerVisible(false);
                      else setUnreadCount(0);
                    }}
                    onDismissPrompt={(kind) => {
                      if (kind === 'blockers') setBlockerVisible(false);
                      else setUnreadCount(0);
                    }}
                  />
                </div>
              ) : null}
            </div>

            <div {...stylex.props(storyStyles.realComposerArea)}>
              <SessionInfoBar
                status={null}
                machine={{
                  machineId: SYNTHETIC_DEV_MACHINE,
                  name: 'devNuc',
                  onlineStatus: 'online',
                  isCurrent: true,
                }}
                projectName="lody-lan"
                branch="feat/hebi8-pa-v2"
              />
              <ConversationColumn xstyle={storyStyles.realComposerColumn}>
                <ChatComposer
                  tone={themeMode === 'dark' ? 'dark' : 'light'}
                  variant="session"
                  promptRef={promptRef}
                  promptValue={prompt}
                  onPromptChange={setPrompt}
                  promptPlaceholder="发消息给 Hebi8…"
                  promptRows={2}
                  autoResize
                  primaryAction={
                    <Button
                      type="button"
                      variant="primary"
                      size="small"
                      shape="pill"
                      icon
                      aria-label="发送"
                    >
                      <ArrowUp {...stylex.props(storyStyles.realComposerSendGlyph)} />
                    </Button>
                  }
                />
              </ConversationColumn>
            </div>
          </div>
        </div>
      </PaConversationContext.Provider>
    </SettingsStoryProviders>
  );

  return existingConvexAuth ? (
    content
  ) : (
    <AuthenticatedConvexContext.Provider value={STORY_OFFLINE_CONVEX_AUTH}>
      {content}
    </AuthenticatedConvexContext.Provider>
  );
}

export const NativeSurfacesInPaTurn: Story = {
  args: {
    themeMode: 'light',
    initialMessageStyle: 'lody',
    initialTreeOpen: false,
    initialSettingsOpen: false,
    initialUnreadCount: 0,
    showDeliveryCues: false,
    showFallbackTurn: false,
    showNativeSurfacesTurn: true,
  },
};

export const SettingsHebi8Page: StoryObj<typeof Hebi8SettingsPageShowcase> = {
  render: () => <Hebi8SettingsPageShowcase themeMode="light" />,
};

export const SettingsHebi8PageDark: StoryObj<typeof Hebi8SettingsPageShowcase> = {
  globals: { theme: 'dark' },
  render: () => <Hebi8SettingsPageShowcase themeMode="dark" />,
};

export const SettingsHebi8InitError: StoryObj<typeof Hebi8SettingsPageShowcase> = {
  globals: { theme: 'dark' },
  render: () => <Hebi8SettingsPageShowcase themeMode="dark" uninitializedWithError />,
};

export const SidebarWithRealLoroSidebar: StoryObj<typeof SidebarWithRealLoroSidebarShowcase> = {
  globals: { theme: 'dark' },
  render: () => <SidebarWithRealLoroSidebarShowcase themeMode="dark" />,
};

export const AttentionPromptsBottomScrollRealComposer: StoryObj<
  typeof RealComposerBottomScrollShowcase
> = {
  globals: { theme: 'dark' },
  render: () => <RealComposerBottomScrollShowcase themeMode="dark" />,
};

function DesktopPortalToolbarShowcase({
  themeMode,
  initialSettingsOpen = false,
}: {
  themeMode: 'light' | 'dark';
  initialSettingsOpen?: boolean;
}) {
  useSyncStoryRootTheme(themeMode);
  const [shellEl, setShellEl] = useState<HTMLDivElement | null>(null);
  const [toolbarHostEl, setToolbarHostEl] = useState<HTMLDivElement | null>(null);
  const [treeOpen, setTreeOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(initialSettingsOpen);
  const [lastAction, setLastAction] = useState<string | null>(null);
  const [setting, setSetting] = useState<WorkspaceHebi8PaSetting>({
    v: 1,
    paSessionId: SYNTHETIC_PA_SESSION,
    hostMachineId: SYNTHETIC_DEV_MACHINE,
    legacyBoardsMode: 'readonly',
    holdMs: HEBI8_PA_DEFAULT_HOLD_MS,
    messageStyle: 'telegram',
    displayName: HEBI8_PA_TITLE,
    avatar: '🐍',
    quickReactions: [...HEBI8_PA_DEFAULT_QUICK_REACTIONS],
    reactionWakeMode: 'silent',
    attentionPromptScope: 'low_stimulus',
  });
  const treeBtnRef = useRef<HTMLButtonElement | null>(null);
  const closeSettings = useCallback(() => setSettingsOpen(false), []);
  const themeVars = useMemo(() => {
    const bundled = getBundledVSCodeThemeByIdSync(themeMode === 'dark' ? 'vesper' : 'lody-light');
    return bundled ? (createThemeCssVariables(bundled) as CSSProperties) : undefined;
  }, [themeMode]);
  const palette = themeMode === 'dark' ? productDarkPalette : productLightPalette;

  const paContextValue = useMemo(
    () => ({
      isPa: true as const,
      messageStyle: setting.messageStyle ?? 'telegram',
      displayName: setting.displayName?.trim() || HEBI8_PA_TITLE,
      avatar: setting.avatar?.trim() ?? '',
      quickReactions: setting.quickReactions ?? HEBI8_PA_DEFAULT_QUICK_REACTIONS,
      reactionsByTargetId: new Map<string, string[]>([['portal-u-1', ['👍']]]),
      userReactionsByTargetId: new Map<string, string[]>(),
      quoteLookupByTargetId: new Map<string, { from: PaReplyTo['from']; quote: string }>(),
      userProfile: { name: 'Dreaife', image: null },
      onReplyTo: () => {},
      onToggleReaction: () => {},
      onFlushHold: () => {},
      onFocusTreeNode: () => setTreeOpen(true),
    }),
    [setting.avatar, setting.displayName, setting.messageStyle, setting.quickReactions]
  );

  const mountTarget = resolvePaHeaderActionsMountTarget({
    isPaConversation: true,
    hasPaSetting: true,
    isVisible: true,
    hideHeader: true,
    headerVariant: 'page',
    hasToolbarContainer: Boolean(toolbarHostEl),
    hasPaActionsContainer: false,
  });

  const paHeaderActionsNode = (
    <PaHeaderActions
      setting={setting}
      machines={SYNTHETIC_MACHINES}
      treeOpen={treeOpen}
      settingsOpen={settingsOpen}
      isVisible
      treeTriggerRef={treeBtnRef}
      onToggleTree={() => {
        setTreeOpen((prev) => !prev);
        setSettingsOpen(false);
      }}
      onToggleSettings={() => setSettingsOpen((prev) => !prev)}
      onCloseSettings={closeSettings}
      onSelectHost={(hostMachineId) => {
        setSetting((prev) => ({ ...prev, hostMachineId }));
        setLastAction(`host:${hostMachineId}`);
      }}
      onChangeHoldMs={(holdMs) => {
        setSetting((prev) => ({ ...prev, holdMs }));
        setLastAction(`hold:${holdMs}`);
      }}
      onChangeMessageStyle={(messageStyle) => {
        setSetting((prev) => ({ ...prev, messageStyle }));
        setLastAction(`style:${messageStyle}`);
      }}
      onChangeLegacyBoardsMode={(legacyBoardsMode) => {
        setSetting((prev) => ({ ...prev, legacyBoardsMode }));
        setLastAction(`boards:${legacyBoardsMode}`);
      }}
      onOpenAllSettings={() => {
        setSettingsOpen(false);
        setLastAction('open:settings');
      }}
    />
  );

  return (
    <SessionLinkProvider enabled>
      <PaConversationContext.Provider value={paContextValue}>
        <div ref={setShellEl} style={themeVars} {...stylex.props(palette, storyStyles.shell)}>
          <PopupContainerProvider container={shellEl}>
            <div {...stylex.props(storyStyles.mainCol)}>
              <div
                data-testid="story-desktop-toolbar-bar"
                {...stylex.props(storyStyles.desktopTitlebar)}
              >
                <div {...stylex.props(storyStyles.desktopTabStrip)}>
                  <span {...stylex.props(storyStyles.desktopTabPill)}>🐍 Hebi8 · 主控 PA</span>
                </div>
                <div
                  ref={setToolbarHostEl}
                  data-testid="story-desktop-toolbar-host"
                  {...stylex.props(storyStyles.desktopToolbarPortalHost)}
                />
              </div>

              <PaToolbarActionsPortal
                toolbarContainer={toolbarHostEl}
                mountTarget={mountTarget}
                renderDesktopToolbar={(includePaActions) => (
                  <SessionConversationPage hideMessageArea>
                    <div {...stylex.props(storyStyles.desktopToolbarRow)}>
                      {includePaActions ? paHeaderActionsNode : null}
                    </div>
                  </SessionConversationPage>
                )}
                paActionsNode={paHeaderActionsNode}
              />

              <div {...stylex.props(storyStyles.bodyRow)}>
                <div {...stylex.props(storyStyles.streamCol)}>
                  <div
                    data-testid="story-portal-outside-area"
                    {...stylex.props(storyStyles.streamScroll)}
                  >
                    <PaUserBubbleView
                      turnId="portal-u-1"
                      text="桌面主窗口走 hideHeader=true + toolbar.container Portal 时，顶栏右侧必须挂出上下文树与设置按钮，且弹窗不能被 overflow:hidden 裁切。"
                      timestamp="2026-12-07T09:42:00.000Z"
                      paDelivery="delivered"
                      reactions={['👍']}
                    />
                    <PaAssistantTurnView
                      turnId="portal-a-1"
                      timestamp="2026-12-07T09:42:06.000Z"
                      items={SYNTHETIC_PA_SAY_ITEMS}
                      durationSeconds={3}
                    />
                    {lastAction ? (
                      <div
                        data-testid="story-portal-action"
                        {...stylex.props(storyStyles.navNotice)}
                      >
                        {lastAction}
                      </div>
                    ) : null}
                  </div>
                </div>
                {treeOpen ? (
                  <PaContextTreePanel
                    tree={SYNTHETIC_TREE}
                    focusedNodeId="seg_cc33dd44"
                    focusSeq={1}
                    onClose={() => {
                      setTreeOpen(false);
                      treeBtnRef.current?.focus();
                    }}
                    onFoldNow={() => {}}
                    onTogglePin={() => {}}
                    onExpandNode={async () => ({
                      type: 'pa/line-expand',
                      paSessionId: SYNTHETIC_PA_SESSION,
                      node: { id: 'seg_cc33dd44', kind: 'segment' },
                      pinned: false,
                      offset: 0,
                      limit: 20,
                      hasMore: false,
                      turns: [],
                    })}
                  />
                ) : null}
              </div>
            </div>
          </PopupContainerProvider>
        </div>
      </PaConversationContext.Provider>
    </SessionLinkProvider>
  );
}

const V3_WAKE_HISTORY: SessionHistory[] = [
  {
    id: 'wake-u-human-1',
    role: 'user',
    timestamp: '2026-12-07T10:00:00.000Z',
    fileDiff: [],
    items: [{ type: 'text', text: '盯一下 hetz Hub 巡检和 devNuc 子任务回执。' }],
  },
  {
    id: 'wake-auto-1',
    role: 'user',
    timestamp: '2026-12-07T10:01:00.000Z',
    fileDiff: [],
    inputConfig: {
      prompt: 'Check hetz hub healthz and sqlite WAL size every 15 minutes.',
      _lodyAutomation: {
        invocationId: 'inv-auto-1',
        ruleId: 'external-check-hub-health',
        ruleRevision: 1,
        eventRef: 'evt-health-1',
        authorizationUserId: 'user-1',
      },
    },
    items: [
      {
        type: 'text',
        text: 'Automation trigger: external-check-hub-health\nTarget: http://hub.lan.example:8788/healthz\nStatus: 200 OK (WAL 4.2 MiB)',
      },
    ],
  },
  {
    id: 'inbox:completion:42',
    role: 'user',
    timestamp: '2026-12-07T10:02:00.000Z',
    fileDiff: [],
    items: [
      {
        type: 'text',
        text: 'Results returned by delegated work, batch batch_42: 1 results.\n{"sessionId":"sess-dev-regression","status":"succeeded","summary":"@lody/shared + @lody/cli 回归测试全部通过"}',
      },
    ],
  },
  {
    id: 'wake-agent-1',
    role: 'user',
    timestamp: '2026-12-07T10:03:00.000Z',
    fileDiff: [],
    author: {
      v: 1,
      kind: 'agent',
      sessionId: 'sess-hub-audit',
      turnId: 'turn-hub-9',
      name: 'Codex',
    },
    items: [
      {
        type: 'text',
        text: '[Lody] This message was sent by another agent, not by a human.\nSource Session: "LAN Hub 稳定性排查" (sess-hub-audit), Codex\n\n已确认 hetz SQLite 游标修复生效，连续 6 小时无锁表。',
      },
    ],
  },
  {
    id: 'pa-react-hidden-99',
    role: 'user',
    timestamp: '2026-12-07T10:03:30.000Z',
    fileDiff: [],
    items: [{ type: 'text', text: '[Reaction] 用户对 say_wake_1 回应了 👍' }],
  },
  {
    id: 'wake-a-1',
    role: 'assistant',
    userTurnId: 'wake-agent-1',
    timestamp: '2026-12-07T10:03:35.000Z',
    finished: true,
    fileDiff: [],
    items: [
      {
        type: 'tool_call',
        toolCallId: 'tc-wake-say-1',
        toolName: 'mcp_lody_lody_pa_say',
        title: 'lody_pa_say',
        status: 'completed',
        _meta: {
          lody: {
            paSay: {
              spokeId: 'say_wake_1',
              parts: ['三路巡检和回归回执都绿了，目前无告警。'],
            },
            paSayTimestamp: '2026-12-07T10:03:36.000Z',
          },
        },
      },
    ],
  },
];

function SystemWakePillsShowcase({ themeMode }: { themeMode: 'light' | 'dark' }) {
  useSyncStoryRootTheme(themeMode);
  const themeVars = useMemo(() => {
    const bundled = getBundledVSCodeThemeByIdSync(themeMode === 'dark' ? 'vesper' : 'lody-light');
    return bundled ? (createThemeCssVariables(bundled) as CSSProperties) : undefined;
  }, [themeMode]);
  const palette = themeMode === 'dark' ? productDarkPalette : productLightPalette;

  const virtualRows = useMemo(() => {
    const view = createConversationViewFromHistory({
      sessionId: SYNTHETIC_PA_SESSION,
      getHistory: () => V3_WAKE_HISTORY,
      subscribe: () => () => {},
    });
    const stream = buildChatStreamItems(view, SYNTHETIC_PA_SESSION);
    return buildChatVirtualRows({
      items: stream.items,
      lastAssistantMessageId: 'wake-a-1',
      expansionVersion: 0,
      paMode: true,
    });
  }, []);

  const paContextValue = useMemo(
    () => ({
      isPa: true as const,
      messageStyle: 'telegram' as const,
      displayName: HEBI8_PA_TITLE,
      avatar: '🐍',
      quickReactions: HEBI8_PA_DEFAULT_QUICK_REACTIONS,
      reactionsByTargetId: new Map<string, string[]>(),
      userReactionsByTargetId: new Map<string, string[]>([['say_wake_1', ['👍']]]),
      quoteLookupByTargetId: new Map<string, { from: PaReplyTo['from']; quote: string }>(),
      userProfile: { name: 'Dreaife', image: null },
      onReplyTo: () => {},
      onToggleReaction: () => {},
      onFlushHold: () => {},
      onFocusTreeNode: () => {},
    }),
    []
  );

  return (
    <SessionLinkProvider enabled>
      <PaConversationContext.Provider value={paContextValue}>
        <div style={themeVars} {...stylex.props(palette, storyStyles.shell)}>
          <div {...stylex.props(storyStyles.mainCol)}>
            <SessionConversationPageHeader
              sidePanel
              titleSlot={
                <span {...stylex.props(storyStyles.headerTitle)}>Hebi8 · 自动唤醒胶囊</span>
              }
            />
            <div {...stylex.props(storyStyles.streamScroll)}>
              {virtualRows.map((row) => {
                if (row.type === 'standard' && row.item.type === 'message') {
                  const msg = row.item.message;
                  const text = msg.items
                    .filter(
                      (item): item is Extract<MessageContent, { type: 'text' }> =>
                        item.type === 'text'
                    )
                    .map((item) => item.text)
                    .join('\n');
                  const turnClass = classifyPaUserTurn(msg);
                  if (turnClass.kind === 'system_wake') {
                    return (
                      <PaSystemWakePill
                        key={row.key}
                        turnId={msg.id}
                        label={turnClass.label}
                        payloadText={text}
                        timestamp={msg.timestamp}
                      />
                    );
                  }
                  return (
                    <PaUserBubbleView
                      key={row.key}
                      turnId={msg.id}
                      text={text}
                      timestamp={msg.timestamp}
                      paDelivery="delivered"
                      showAvatar={!row.paNextSameRole}
                    />
                  );
                }
                if (row.type === 'assistant' && row.content.kind === 'pa_turn') {
                  return (
                    <PaAssistantTurnView
                      key={row.key}
                      turnId={row.item.message.id}
                      items={row.item.message.items}
                      messageTimestamp={row.item.message.timestamp}
                      slice={row.content.slice}
                    />
                  );
                }
                return null;
              })}
            </div>
          </div>
        </div>
      </PaConversationContext.Provider>
    </SessionLinkProvider>
  );
}

const V3_INTERLEAVED_HISTORY: SessionHistory[] = [
  {
    id: 'inter-u-1',
    role: 'user',
    timestamp: '2026-12-07T10:10:00.000Z',
    fileDiff: [],
    items: [{ type: 'text', text: '帮我查一下 devNuc 上 PA 守护进程的日志和端口监听。' }],
  },
  {
    id: 'inter-a-1',
    role: 'assistant',
    userTurnId: 'inter-u-1',
    timestamp: '2026-12-07T10:10:01.000Z',
    endedAt: Date.parse('2026-12-07T10:10:12.000Z'),
    finished: true,
    fileDiff: [],
    items: [
      { type: 'thought', text: '先检查 devNuc 监听端口，再读中途补发的消息。' },
      {
        type: 'tool_call',
        toolCallId: 'tc-inter-say-1',
        toolName: 'mcp_lody_lody_pa_say',
        title: 'lody_pa_say',
        status: 'completed',
        _meta: {
          lody: {
            paSay: {
              spokeId: 'say_inter_1',
              parts: ['收到，先查 devNuc 的守护进程和端口状态，稍等几秒。'],
            },
            paSayTimestamp: '2026-12-07T10:10:03.000Z',
          },
        },
      },
      {
        type: 'tool_call',
        toolCallId: 'tc-inter-read',
        toolName: 'mcp_lody_lody_pa_read',
        title: 'lody_pa_read',
        status: 'completed',
      },
      {
        type: 'tool_call',
        toolCallId: 'tc-inter-say-2',
        toolName: 'mcp_lody_lody_pa_say',
        title: 'lody_pa_say',
        status: 'completed',
        _meta: {
          lody: {
            paSay: {
              spokeId: 'say_inter_2',
              parts: [
                '刚看到你补发的 Mac mini 要求，两个节点一起查完了：devNuc 和 Mac mini 监听都正常。',
              ],
              replyTo: 'inter-u-mid',
            },
            paSayTimestamp: '2026-12-07T10:10:10.000Z',
          },
        },
      },
    ],
  },
  {
    id: 'inter-u-mid',
    role: 'user',
    timestamp: '2026-12-07T10:10:06.000Z',
    paDelivery: 'delivered',
    paReplyTo: {
      targetId: 'say_inter_1',
      from: 'pa',
      quote: '收到，先查 devNuc 的守护进程和端口状态，稍等几秒。',
    },
    fileDiff: [],
    items: [{ type: 'text', text: '顺便把 Mac mini 的状态也一起扫一下！' }],
  },
  {
    id: 'inter-u-2',
    role: 'user',
    timestamp: '2026-12-07T10:11:00.000Z',
    fileDiff: [],
    items: [{ type: 'text', text: '第二轮再帮我测一下「发在首条 say 之前」的穿插位置。' }],
  },
  {
    id: 'inter-a-2',
    role: 'assistant',
    userTurnId: 'inter-u-2',
    timestamp: '2026-12-07T10:11:01.000Z',
    endedAt: Date.parse('2026-12-07T10:11:09.000Z'),
    finished: true,
    fileDiff: [],
    items: [
      { type: 'thought', text: '准备在耗时检索后再开口。' },
      {
        type: 'tool_call',
        toolCallId: 'tc-inter-say-3',
        toolName: 'mcp_lody_lody_pa_say',
        title: 'lody_pa_say',
        status: 'completed',
        _meta: {
          lody: {
            paSay: {
              spokeId: 'say_inter_3',
              parts: ['这条回复发生在 10:11:08，应该排在你 10:11:04 补发的消息下方。'],
              replyTo: 'inter-u-before-say',
            },
            paSayTimestamp: '2026-12-07T10:11:08.000Z',
          },
        },
      },
    ],
  },
  {
    id: 'inter-u-before-say',
    role: 'user',
    timestamp: '2026-12-07T10:11:04.000Z',
    paDelivery: 'delivered',
    fileDiff: [],
    items: [
      { type: 'text', text: '我在首条 say 之前 10:11:04 补了一句，必须排在 say_inter_3 上面。' },
    ],
  },
];

function MidRoundInterleavedShowcase({ themeMode }: { themeMode: 'light' | 'dark' }) {
  useSyncStoryRootTheme(themeMode);
  const [userReactions, setUserReactions] = useState<Record<string, string[]>>({
    say_inter_1: ['👀'],
    say_inter_2: ['👍'],
  });
  const [replyTo, setReplyTo] = useState<PaReplyTo | null>(null);
  const themeVars = useMemo(() => {
    const bundled = getBundledVSCodeThemeByIdSync(themeMode === 'dark' ? 'vesper' : 'lody-light');
    return bundled ? (createThemeCssVariables(bundled) as CSSProperties) : undefined;
  }, [themeMode]);
  const palette = themeMode === 'dark' ? productDarkPalette : productLightPalette;

  const virtualRows = useMemo(() => {
    const view = createConversationViewFromHistory({
      sessionId: SYNTHETIC_PA_SESSION,
      getHistory: () => V3_INTERLEAVED_HISTORY,
      subscribe: () => () => {},
    });
    const stream = buildChatStreamItems(view, SYNTHETIC_PA_SESSION);
    return buildChatVirtualRows({
      items: stream.items,
      lastAssistantMessageId: 'inter-a-2',
      expansionVersion: 0,
      paMode: true,
    });
  }, []);

  const quoteLookup = useMemo(
    () =>
      new Map<string, { from: PaReplyTo['from']; quote: string }>([
        ['inter-u-mid', { from: 'user', quote: '顺便把 Mac mini 的状态也一起扫一下！' }],
        [
          'inter-u-before-say',
          {
            from: 'user',
            quote: '我在首条 say 之前 10:11:04 补了一句，必须排在 say_inter_3 上面。',
          },
        ],
      ]),
    []
  );

  const handleToggleReaction = useCallback(({ targetId, emoji, active }: PaToggleReactionInput) => {
    setUserReactions((prev) => {
      const current = prev[targetId] ?? [];
      const nextList = active
        ? current.includes(emoji)
          ? current
          : [...current, emoji]
        : current.filter((item) => item !== emoji);
      const next = { ...prev };
      if (nextList.length > 0) next[targetId] = nextList;
      else delete next[targetId];
      return next;
    });
  }, []);

  const paContextValue = useMemo(
    () => ({
      isPa: true as const,
      messageStyle: 'telegram' as const,
      displayName: HEBI8_PA_TITLE,
      avatar: '🐍',
      quickReactions: HEBI8_PA_DEFAULT_QUICK_REACTIONS,
      reactionsByTargetId: new Map<string, string[]>(),
      userReactionsByTargetId: new Map<string, string[]>(Object.entries(userReactions)),
      quoteLookupByTargetId: quoteLookup,
      userProfile: { name: 'Dreaife', image: null },
      onReplyTo: setReplyTo,
      onToggleReaction: handleToggleReaction,
      onFlushHold: () => {},
      onFocusTreeNode: () => {},
    }),
    [handleToggleReaction, quoteLookup, userReactions]
  );

  return (
    <SessionLinkProvider enabled>
      <PaConversationContext.Provider value={paContextValue}>
        <div style={themeVars} {...stylex.props(palette, storyStyles.shell)}>
          <div {...stylex.props(storyStyles.mainCol)}>
            <SessionConversationPageHeader
              sidePanel
              titleSlot={
                <span {...stylex.props(storyStyles.headerTitle)}>Hebi8 · 中途插话时间序穿插</span>
              }
            />
            <div {...stylex.props(storyStyles.streamScroll)}>
              {virtualRows.map((row) => {
                if (row.type === 'standard' && row.item.type === 'message') {
                  const msg = row.item.message as SessionHistoryParsed;
                  const text = msg.items
                    .filter(
                      (item): item is Extract<MessageContent, { type: 'text' }> =>
                        item.type === 'text'
                    )
                    .map((item) => item.text)
                    .join('\n');
                  return (
                    <div key={row.key} {...stylex.props(storyStyles.streamSliceRow)}>
                      <PaUserBubbleView
                        turnId={msg.id}
                        text={text}
                        timestamp={msg.timestamp}
                        paDelivery={msg.paDelivery}
                        paReplyTo={msg.paReplyTo}
                        showAvatar={!row.paNextSameRole}
                      />
                    </div>
                  );
                }
                if (row.type === 'assistant' && row.content.kind === 'pa_turn') {
                  const msg = row.item.message;
                  return (
                    <div key={row.key} {...stylex.props(storyStyles.streamSliceRow)}>
                      <PaAssistantTurnView
                        turnId={msg.id}
                        items={msg.items}
                        messageTimestamp={msg.timestamp}
                        durationSeconds={8}
                        slice={row.content.slice}
                      />
                    </div>
                  );
                }
                return null;
              })}
              {replyTo ? <PaReplyChip replyTo={replyTo} onClear={() => setReplyTo(null)} /> : null}
            </div>
          </div>
        </div>
      </PaConversationContext.Provider>
    </SessionLinkProvider>
  );
}

const V3_OVERSIZED_PART_TEXT = [
  '我把三台节点的同步链路和 Loro 历史落盘路径全部核对了一遍，结论先拆成几条短气泡同步给你。当前 hetz Hub 的 SQLite 游标已经彻底切到 `.all()`，不会再因为流式断连把单连接锁死。',
  '下面这段是本次在 `packages/shared/src/hebi8-pa.ts` 里落盘前统一使用的切分保护示例，注意代码块内部包含空行，拆段时绝对不能把代码块从中间切断：\n\n```ts\nexport function splitOversizedPaSayParts(parts: readonly string[]): string[] {\n  // 保留 fenced code block 完整不拆断\n\n  return parts.map((part) => part.trim()).filter(Boolean);\n}\n```',
  '1. 流式阶段通过 `parseStreamingPaSayInput` 线性扫描未闭合 JSON，实时吐字且不闪烁未完成转义符。\n\n2. 落盘前服务端 `recordSay` 与前端流式路径共用同一套拆段规则，确保桌面与 iOS 的 `targetId` 100% 对齐。',
  '接下来如果你需要我把这次改动推到测试机实跑回归，直接回我一句就行。',
].join('\n\n');

function StreamingAndOversizedSplitShowcase({ themeMode }: { themeMode: 'light' | 'dark' }) {
  useSyncStoryRootTheme(themeMode);
  const [settled, setSettled] = useState(false);
  const [messageStyle, setMessageStyle] = useState<PaMessageStyle>('telegram');
  const [userReactions, setUserReactions] = useState<Record<string, string[]>>({});
  const themeVars = useMemo(() => {
    const bundled = getBundledVSCodeThemeByIdSync(themeMode === 'dark' ? 'vesper' : 'lody-light');
    return bundled ? (createThemeCssVariables(bundled) as CSSProperties) : undefined;
  }, [themeMode]);
  const palette = themeMode === 'dark' ? productDarkPalette : productLightPalette;

  const streamingItems = useMemo<MessageContent[]>(() => {
    if (!settled) {
      return [
        { type: 'thought', text: '正在逐字输出 lody_pa_say 参数，同时测试超长文本安全拆段。' },
        {
          type: 'tool_call',
          toolCallId: 'tc-stream-live',
          toolName: 'mcp_lody_lody_pa_say',
          title: 'lody_pa_say',
          status: 'in_progress',
          rawInput: {
            server: 'lody',
            tool: 'lody_pa_say',
            arguments:
              '{"parts":["正在实时流式吐字中：已定位到 `toolbarNode` 漏挂按钮，正在检查 `PaSettingsPopover` 的 Portal 边界夹紧\\u4e',
          },
          _meta: {
            lody: {
              paSayTimestamp: '2026-12-07T10:20:02.000Z',
            },
          },
        },
        {
          type: 'tool_call',
          toolCallId: 'tc-oversized-split',
          toolName: 'mcp_lody_lody_pa_say',
          title: 'lody_pa_say',
          status: 'in_progress',
          rawInput: {
            parts: [V3_OVERSIZED_PART_TEXT],
          },
          _meta: {
            lody: {
              paSayTimestamp: '2026-12-07T10:20:05.000Z',
            },
          },
        },
      ];
    }
    return [
      { type: 'thought', text: '正在逐字输出 lody_pa_say 参数，同时测试超长文本安全拆段。' },
      {
        type: 'tool_call',
        toolCallId: 'tc-stream-live',
        toolName: 'mcp_lody_lody_pa_say',
        title: 'lody_pa_say',
        status: 'completed',
        _meta: {
          lody: {
            paSay: {
              spokeId: 'say_settled_1',
              parts: [
                '正在实时流式吐字中：已定位到 `toolbarNode` 漏挂按钮，正在检查 `PaSettingsPopover` 的 Portal 边界夹紧逻辑——已落盘完成！',
              ],
            },
            paSayTimestamp: '2026-12-07T10:20:02.000Z',
          },
        },
      },
      {
        type: 'tool_call',
        toolCallId: 'tc-oversized-split',
        toolName: 'mcp_lody_lody_pa_say',
        title: 'lody_pa_say',
        status: 'in_progress',
        rawInput: {
          parts: [V3_OVERSIZED_PART_TEXT],
        },
        _meta: {
          lody: {
            paSayTimestamp: '2026-12-07T10:20:05.000Z',
          },
        },
      },
    ];
  }, [settled]);

  const handleToggleReaction = useCallback(({ targetId, emoji, active }: PaToggleReactionInput) => {
    setUserReactions((prev) => {
      const current = prev[targetId] ?? [];
      const nextList = active
        ? current.includes(emoji)
          ? current
          : [...current, emoji]
        : current.filter((item) => item !== emoji);
      const next = { ...prev };
      if (nextList.length > 0) next[targetId] = nextList;
      else delete next[targetId];
      return next;
    });
  }, []);

  const paContextValue = useMemo(
    () => ({
      isPa: true as const,
      messageStyle,
      displayName: HEBI8_PA_TITLE,
      avatar: '🐍',
      quickReactions: HEBI8_PA_DEFAULT_QUICK_REACTIONS,
      reactionsByTargetId: new Map<string, string[]>(),
      userReactionsByTargetId: new Map<string, string[]>(Object.entries(userReactions)),
      quoteLookupByTargetId: new Map<string, { from: PaReplyTo['from']; quote: string }>(),
      userProfile: { name: 'Dreaife', image: null },
      onReplyTo: () => {},
      onToggleReaction: handleToggleReaction,
      onFlushHold: () => {},
      onFocusTreeNode: () => {},
    }),
    [handleToggleReaction, messageStyle, userReactions]
  );

  return (
    <SessionLinkProvider enabled>
      <PaConversationContext.Provider value={paContextValue}>
        <div style={themeVars} {...stylex.props(palette, storyStyles.shell)}>
          <div {...stylex.props(storyStyles.mainCol)}>
            <div {...stylex.props(storyStyles.storyControlBar)}>
              <span {...stylex.props(storyStyles.storyControlMeta)}>
                {settled
                  ? '已落定（正式 spokeId 开放引用与 Reaction）'
                  : '流式未闭合 JSON（未完成 \\u4e 转义截断，临时态隐藏 Reaction）'}
              </span>
              <div {...stylex.props(storyStyles.storyControlGroup)}>
                <Button
                  size="small"
                  variant="secondary"
                  data-testid="story-toggle-settled"
                  onClick={() => setSettled((prev) => !prev)}
                >
                  {settled ? '切回流式态' : '模拟流式落定'}
                </Button>
                <Button
                  size="small"
                  variant="ghost"
                  data-testid="story-toggle-style"
                  onClick={() =>
                    setMessageStyle((prev) => (prev === 'telegram' ? 'lody' : 'telegram'))
                  }
                >
                  样式：{messageStyle === 'telegram' ? 'TG' : '原生'}
                </Button>
              </div>
            </div>
            <div {...stylex.props(storyStyles.streamScroll)}>
              <PaUserBubbleView
                turnId="stream-u-1"
                text="演示未闭合 JSON 流式吐字 + 超长含代码块/列表文本自动拆泡。"
                timestamp="2026-12-07T10:20:00.000Z"
                paDelivery="delivered"
              />
              <PaAssistantTurnView
                turnId="stream-a-1"
                items={streamingItems}
                messageTimestamp="2026-12-07T10:20:01.000Z"
                isStreaming={!settled}
                durationSeconds={4}
              />
            </div>
          </div>
        </div>
      </PaConversationContext.Provider>
    </SessionLinkProvider>
  );
}

export const DesktopPortalToolbarLight: StoryObj<typeof DesktopPortalToolbarShowcase> = {
  render: () => <DesktopPortalToolbarShowcase themeMode="light" />,
};

export const DesktopPortalToolbarDark: StoryObj<typeof DesktopPortalToolbarShowcase> = {
  globals: { theme: 'dark' },
  render: () => <DesktopPortalToolbarShowcase themeMode="dark" initialSettingsOpen />,
};

export const SystemWakePillsLight: StoryObj<typeof SystemWakePillsShowcase> = {
  render: () => <SystemWakePillsShowcase themeMode="light" />,
};

export const SystemWakePillsDark: StoryObj<typeof SystemWakePillsShowcase> = {
  globals: { theme: 'dark' },
  render: () => <SystemWakePillsShowcase themeMode="dark" />,
};

export const MidRoundInterleavedLight: StoryObj<typeof MidRoundInterleavedShowcase> = {
  render: () => <MidRoundInterleavedShowcase themeMode="light" />,
};

export const MidRoundInterleavedDark: StoryObj<typeof MidRoundInterleavedShowcase> = {
  globals: { theme: 'dark' },
  render: () => <MidRoundInterleavedShowcase themeMode="dark" />,
};

export const StreamingAndOversizedSplitLight: StoryObj<typeof StreamingAndOversizedSplitShowcase> =
  {
    render: () => <StreamingAndOversizedSplitShowcase themeMode="light" />,
  };

export const StreamingAndOversizedSplitDark: StoryObj<typeof StreamingAndOversizedSplitShowcase> = {
  globals: { theme: 'dark' },
  render: () => <StreamingAndOversizedSplitShowcase themeMode="dark" />,
};
