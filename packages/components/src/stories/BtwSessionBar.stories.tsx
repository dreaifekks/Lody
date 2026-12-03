import { useEffect, useState } from 'react';
import type { Meta, StoryObj } from '@storybook/react';
import * as stylex from '@stylexjs/stylex';
import type { SessionId } from '@lody/shared';
import { Provider, useAtom, useSetAtom } from 'jotai';
import { ArrowUp, Files, MessagesSquare, PanelRight } from 'lucide-react';
import { fn } from 'storybook/test';
import { Button } from '@lody/ui/button';
import { Tooltip } from '@lody/ui/tooltip';
import { ChatComposer } from '@/components/chat/chat-composer';
import { getSessionChatInputAreaShellClassName } from '@/components/chat/composer-surface';
import { ConversationColumn } from '@/components/shared/conversation-column';
import { SessionInfoBar } from '@/components/sessions/session-info-bar';
import type { SessionMachineInfo } from '@/components/sessions/session-machine-info';
import {
  BtwComposerFooter,
  BtwInfoBarClearButton,
  BtwInfoBarToggle,
  BtwPendingSelectionChip,
  BtwSidePanel,
  BtwStreamView,
  btwDraftAtomFamily,
  btwSharedStyles,
  resolveBtwPresentationMode,
  useBtwContainerWidth,
  type BtwSelectionAttachment,
  type BtwTurn,
  type MainConversationStatus,
} from '@/components/sessions/btw';
import { cn } from '@/lib/utils';
import { themeColors } from '../style/theme-colors.stylex';
import {
  themeFontSize,
  themeFontWeight,
  themeLineHeight,
  themeRadius,
  themeShadow,
  themeSpace,
} from '../style/theme-scale.stylex';
import { useResolvedTheme, useTheme } from '@/theme-provider';
import { SettingsStoryProviders } from './settings-story-shell';

const DARK =
  ':where(.dark, .dark *, .dark-scope, .dark-scope *):not(:where(.light-scope, .light-scope *))';

const styles = stylex.create({
  relationsBtn: {
    display: 'flex',
    height: themeSpace[6],
    flexShrink: 0,
    userSelect: 'none',
    alignItems: 'center',
    gap: themeSpace[1],
    borderRadius: themeRadius.md,
    paddingInline: themeSpace[1],
    fontSize: themeFontSize.xs,
    lineHeight: themeLineHeight.xs,
    color: themeColors.mutedForeground,
    backgroundColor: {
      default: 'transparent',
      ':hover': 'hsl(var(--muted-foreground) / 0.1)',
    },
    transitionProperty: 'color, background-color',
    transitionDuration: '150ms',
  },
  icon14: {
    width: themeSpace[3.5],
    height: themeSpace[3.5],
    flexShrink: 0,
  },
  icon16: {
    width: themeSpace[4],
    height: themeSpace[4],
    flexShrink: 0,
  },
  tabularNums: {
    fontVariantNumeric: 'tabular-nums',
  },
  composerPreviewWrap: {
    paddingBottom: themeSpace[3],
  },
  bgBackground: {
    backgroundColor: themeColors.background,
  },
  composerPreviewBox: {
    display: 'flex',
    flexDirection: 'column',
    gap: themeSpace[2],
    borderRadius: themeRadius['2xl'],
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: {
      default: 'hsl(var(--foreground) / 0.1)',
      [DARK]: 'hsl(var(--input-border) / 0.7)',
    },
    backgroundColor: {
      default: 'hsl(var(--composer))',
      [DARK]: 'hsl(var(--input) / 0.9)',
    },
    paddingInline: themeSpace[3],
    paddingBlock: themeSpace[2.5],
    boxShadow: themeShadow.xs,
  },
  composerPreviewPrompt: {
    minHeight: '38px',
    fontSize: themeFontSize.sm,
    lineHeight: themeLineHeight.sm,
    color: {
      default: 'hsl(var(--foreground) / 0.7)',
      [DARK]: themeColors.mutedForeground,
    },
  },
  composerPreviewFooter: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: themeSpace[2],
  },
  modelPill: {
    display: 'inline-flex',
    alignItems: 'center',
    borderRadius: themeRadius.md,
    backgroundColor: {
      default: 'hsl(var(--foreground) / 0.06)',
      [DARK]: 'rgb(255 255 255 / 0.07)',
    },
    paddingInline: themeSpace[2],
    paddingBlock: themeSpace[0.5],
    fontSize: '11px',
    color: {
      default: 'hsl(var(--foreground) / 0.75)',
      [DARK]: themeColors.mutedForeground,
    },
  },
  previewSendBadge: {
    display: 'inline-flex',
    width: themeSpace[7],
    height: themeSpace[7],
    flexShrink: 0,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: themeRadius.full,
    fontSize: themeFontSize.xs,
    fontWeight: themeFontWeight.semibold,
  },
  previewSendBadgeBtw: {
    backgroundColor: themeColors.primary,
    color: themeColors.primaryForeground,
  },
  previewSendBadgeMain: {
    backgroundColor: themeColors.foreground,
    color: themeColors.background,
  },
  panelCard: {
    width: '100%',
    maxWidth: '440px',
    overflow: 'hidden',
    borderRadius: themeRadius.xl,
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: themeColors.border,
    backgroundColor: themeColors.background,
    color: themeColors.foreground,
    boxShadow: themeShadow.sm,
  },
  streamBox: {
    position: 'relative',
    height: '320px',
    width: '100%',
    overflow: 'hidden',
  },
  mainStreamStub: {
    display: 'flex',
    height: '100%',
    flexDirection: 'column',
    gap: themeSpace[3],
    padding: themeSpace[4],
    fontSize: '13px',
  },
  userBubbleCompact: {
    alignSelf: 'flex-end',
    borderRadius: themeRadius.xl,
    borderBottomRightRadius: themeRadius.sm,
    backgroundColor: {
      default: 'hsl(var(--foreground) / 0.06)',
      [DARK]: 'rgb(255 255 255 / 0.07)',
    },
    paddingInline: themeSpace[3],
    paddingBlock: themeSpace[2],
  },
  toolBannerStub: {
    borderRadius: themeRadius.lg,
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: themeColors.border,
    backgroundColor: 'hsl(var(--muted) / 0.4)',
    paddingInline: themeSpace[3],
    paddingBlock: themeSpace[2],
    fontSize: themeFontSize.xs,
    color: themeColors.mutedForeground,
  },
  matrixStack: {
    display: 'flex',
    width: 'min(560px, calc(100vw - 32px))',
    maxWidth: '100%',
    flexDirection: 'column',
    gap: themeSpace[4],
  },
  matrixRow: {
    display: 'flex',
    flexDirection: 'column',
    gap: themeSpace[1],
  },
  matrixCaption: {
    paddingInline: themeSpace[1],
    fontSize: '11px',
    color: themeColors.mutedForeground,
  },
  colGap3: {
    display: 'flex',
    flexDirection: 'column',
    gap: themeSpace[3],
  },
  controlsBar: {
    display: 'flex',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: themeSpace[1.5],
    fontSize: themeFontSize.xs,
  },
  controlsBarSpaced: {
    marginBottom: themeSpace[3],
  },
  controlBtn: {
    borderRadius: themeRadius.md,
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: themeColors.border,
    backgroundColor: 'transparent',
    paddingInline: themeSpace[2],
    paddingBlock: themeSpace[1],
    cursor: 'pointer',
  },
  controlBtnFilled: {
    backgroundColor: themeColors.background,
    paddingInline: themeSpace[2.5],
  },
  controlBtnActive: {
    borderColor: themeColors.primary,
    backgroundColor: 'hsl(var(--primary) / 0.12)',
    color: themeColors.primary,
  },
  controlModeReadout: {
    paddingInline: themeSpace[1.5],
    fontFamily: 'var(--font-mono)',
    fontSize: '11px',
    color: themeColors.mutedForeground,
  },
  primaryBtnShadow: {
    boxShadow: themeShadow.xs,
  },
  mainPrimaryBtn: {
    backgroundColor: {
      default: themeColors.foreground,
      ':hover': 'hsl(var(--foreground) / 0.9)',
    },
    color: {
      default: themeColors.background,
      ':hover': themeColors.background,
    },
  },
  stopSquare: {
    width: themeSpace[2.5],
    height: themeSpace[2.5],
    borderRadius: '2px',
    backgroundColor: 'currentColor',
  },
  desktopCanvas: {
    display: 'flex',
    height: '100%',
    minHeight: '100vh',
    width: '100%',
    flexDirection: 'column',
    alignItems: 'center',
    backgroundColor: 'hsl(var(--muted) / 0.2)',
    padding: themeSpace[4],
    color: themeColors.foreground,
  },
  desktopFrame: {
    display: 'flex',
    overflow: 'hidden',
    borderRadius: themeRadius.xl,
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: themeColors.border,
    backgroundColor: themeColors.background,
    boxShadow: themeShadow.sm,
  },
  desktopMainShell: {
    display: 'flex',
    minHeight: 0,
    minWidth: 0,
    flex: '1 1 0%',
    flexDirection: 'column',
  },
  desktopTopBar: {
    display: 'flex',
    height: themeSpace[11],
    flexShrink: 0,
    alignItems: 'center',
    justifyContent: 'space-between',
    borderBottomWidth: '1px',
    borderBottomStyle: 'solid',
    borderBottomColor: themeColors.border,
    paddingInline: themeSpace[3],
    fontSize: themeFontSize.xs,
  },
  desktopTopBarLeft: {
    display: 'flex',
    alignItems: 'center',
    gap: themeSpace[2],
  },
  desktopTabChip: {
    borderRadius: themeRadius.md,
    backgroundColor: {
      default: 'hsl(var(--foreground) / 0.06)',
      [DARK]: 'rgb(255 255 255 / 0.08)',
    },
    paddingInline: themeSpace[2.5],
    paddingBlock: themeSpace[1],
    fontWeight: themeFontWeight.medium,
    color: themeColors.foreground,
  },
  mutedText: {
    color: themeColors.mutedForeground,
  },
  sidebarToggleBtn: {
    display: 'inline-flex',
    width: themeSpace[7],
    height: themeSpace[7],
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: themeRadius.md,
    color: {
      default: themeColors.mutedForeground,
      ':hover': themeColors.foreground,
    },
    backgroundColor: {
      default: 'transparent',
      ':hover': 'hsl(var(--muted-foreground) / 0.1)',
    },
    transitionProperty: 'color, background-color',
    transitionDuration: '150ms',
  },
  sidebarToggleBtnActive: {
    backgroundColor: 'hsl(var(--foreground) / 0.1)',
    color: themeColors.foreground,
  },
  desktopLayoutRow: {
    display: 'flex',
    minHeight: 0,
    minWidth: 0,
    flex: '1 1 0%',
    overflow: 'hidden',
  },
  desktopMainColumn: {
    position: 'relative',
    display: 'flex',
    minHeight: 0,
    minWidth: 0,
    flex: '1 1 0%',
    flexDirection: 'column',
  },
  desktopStreamSlot: {
    position: 'relative',
    minHeight: 0,
    flex: '1 1 0%',
    overflow: 'hidden',
  },
  mainScroller: {
    height: '100%',
    overflowY: 'auto',
    paddingBlock: themeSpace[5],
  },
  mainMessagesColumn: {
    display: 'flex',
    flexDirection: 'column',
    gap: themeSpace[4],
    fontSize: '13.5px',
    lineHeight: 1.625,
  },
  userBubbleWide: {
    alignSelf: 'flex-end',
    maxWidth: '82%',
    borderRadius: themeRadius['2xl'],
    borderBottomRightRadius: themeRadius.sm,
    backgroundColor: {
      default: 'hsl(var(--foreground) / 0.06)',
      [DARK]: 'rgb(255 255 255 / 0.07)',
    },
    paddingInline: themeSpace[3.5],
    paddingBlock: themeSpace[2.5],
  },
  assistantBlock: {
    display: 'flex',
    flexDirection: 'column',
    gap: themeSpace[2],
    color: 'hsl(var(--foreground) / 0.9)',
  },
  readToolStub: {
    borderRadius: themeRadius.lg,
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: 'hsl(var(--border) / 0.8)',
    backgroundColor: 'hsl(var(--muted) / 0.35)',
    paddingInline: themeSpace[3],
    paddingBlock: themeSpace[2],
    fontFamily: 'var(--font-mono)',
    fontSize: themeFontSize.xs,
    color: themeColors.mutedForeground,
  },
  workspaceSidebar: {
    display: 'flex',
    width: '340px',
    flexShrink: 0,
    flexDirection: 'column',
    borderLeftWidth: '1px',
    borderLeftStyle: 'solid',
    borderLeftColor: themeColors.border,
    backgroundColor: themeColors.background,
  },
  workspaceSidebarHeader: {
    display: 'flex',
    height: themeSpace[11],
    flexShrink: 0,
    alignItems: 'center',
    gap: themeSpace[1.5],
    borderBottomWidth: '1px',
    borderBottomStyle: 'solid',
    borderBottomColor: themeColors.border,
    paddingInline: themeSpace[3],
    fontSize: themeFontSize.xs,
    fontWeight: themeFontWeight.medium,
  },
  workspaceSidebarBody: {
    display: 'flex',
    flex: '1 1 0%',
    flexDirection: 'column',
    gap: themeSpace[1.5],
    padding: themeSpace[3],
    fontFamily: 'var(--font-mono)',
    fontSize: themeFontSize.xs,
    color: themeColors.mutedForeground,
  },
  workspaceFileActive: {
    borderRadius: themeRadius.md,
    backgroundColor: {
      default: 'hsl(var(--foreground) / 0.05)',
      [DARK]: 'rgb(255 255 255 / 0.06)',
    },
    paddingInline: themeSpace[2],
    paddingBlock: themeSpace[1],
    color: themeColors.foreground,
  },
  workspaceFileRow: {
    paddingInline: themeSpace[2],
    paddingBlock: themeSpace[1],
  },
});

const DEMO_MACHINE: SessionMachineInfo = {
  machineId: 'machine-story-dev' as SessionMachineInfo['machineId'],
  name: 'devNuc',
  isOwn: true,
  isCurrent: true,
  onlineStatus: 'online',
};

const DEMO_TURNS: readonly BtwTurn[] = [
  {
    id: 'turn-u-1',
    role: 'user',
    text: '80–120ms 合帧会不会一卡一卡的？',
    selection: {
      path: 'files/btw-drawer/design.md',
      text: 'Loro Streams RPC 原生已有基于 SSE 的实时 onProgress 帧推送，按 80–120ms 节流合帧即可兼顾打字感与低写入。',
      location: 'Lines 38–40',
    },
  },
  {
    id: 'turn-a-1',
    role: 'assistant',
    text: '不会明显卡顿。80–100ms 约每秒 10–12 次刷新，贴合肉眼扫读节奏，同时大幅减少 SQLite 写入。\n\n首帧立即冲刷不等待节流窗口即可保证首字延迟。',
  },
];

const DEMO_SELECTION: BtwSelectionAttachment = {
  path: 'files/btw-drawer/design.md',
  text: 'Loro Streams RPC 原生已有基于 SSE 的实时 onProgress 帧推送',
  location: 'Line 39',
};

function RelationsStub({ count = 9 }: { readonly count?: number }) {
  return (
    <button
      type="button"
      {...stylex.props(styles.relationsBtn)}
      aria-label={`Related sessions (${count})`}
    >
      <MessagesSquare {...stylex.props(styles.icon14)} aria-hidden="true" />
      <span {...stylex.props(styles.tabularNums)}>{count}</span>
    </button>
  );
}

function SharedComposerPreview({
  isBtw,
  modelLabel,
  articleFileName,
  pendingSelection,
  onClearSelection,
}: {
  readonly isBtw: boolean;
  readonly modelLabel: string;
  readonly articleFileName?: string | null;
  readonly pendingSelection?: BtwSelectionAttachment | null;
  readonly onClearSelection?: () => void;
}) {
  return (
    <div
      {...stylex.props(
        styles.composerPreviewWrap,
        isBtw ? btwSharedStyles.surfaceBg : styles.bgBackground
      )}
    >
      <ConversationColumn>
        <div
          {...stylex.props(styles.composerPreviewBox, isBtw && btwSharedStyles.composerBoxBorder)}
        >
          {isBtw && pendingSelection ? (
            <BtwPendingSelectionChip selection={pendingSelection} onRemove={onClearSelection} />
          ) : null}
          <div {...stylex.props(styles.composerPreviewPrompt)}>
            {isBtw ? '顺便问一句…' : '输入消息，或 /btw …'}
          </div>
          <div {...stylex.props(styles.composerPreviewFooter)}>
            {isBtw ? (
              <BtwComposerFooter modelLabel={modelLabel} articleFileName={articleFileName} />
            ) : (
              <span {...stylex.props(styles.modelPill)}>Neon · High</span>
            )}
            <span
              {...stylex.props(
                styles.previewSendBadge,
                isBtw ? styles.previewSendBadgeBtw : styles.previewSendBadgeMain
              )}
            >
              ↑
            </span>
          </div>
        </div>
      </ConversationColumn>
    </div>
  );
}

type BtwBarScenarioProps = {
  readonly isOpen: boolean;
  readonly isBtwStreaming?: boolean;
  readonly hasBtwUnread?: boolean;
  readonly btwTurnCount?: number;
  readonly mainStatus: MainConversationStatus;
  readonly readOnlyTools?: boolean;
  readonly showStream?: boolean;
  readonly showPendingSelection?: boolean;
  readonly width?: number;
  readonly articleFileName?: string | null;
};

function BtwPanelScenario({
  isOpen,
  isBtwStreaming = false,
  hasBtwUnread = false,
  btwTurnCount = 1,
  mainStatus,
  readOnlyTools = false,
  showStream = true,
  showPendingSelection = false,
  width = 440,
  articleFileName = 'design.md',
}: BtwBarScenarioProps) {
  const [readOnly, setReadOnly] = useState(readOnlyTools);
  const [selection, setSelection] = useState<BtwSelectionAttachment | null>(
    showPendingSelection ? DEMO_SELECTION : null
  );
  const modelLabel = readOnly ? 'Hydrogen · Low · 只读' : 'Hydrogen · Low';

  return (
    <Tooltip.Provider>
      <div
        {...stylex.props(styles.panelCard)}
        style={{ width: `min(${width}px, calc(100vw - 32px))`, maxWidth: `${width}px` }}
      >
        {showStream ? (
          <div {...stylex.props(styles.streamBox)}>
            {isOpen ? (
              <BtwStreamView
                turns={DEMO_TURNS}
                streamingText={
                  isBtwStreaming ? '正在对照 `machine-rpc-server.ts` 核对合帧计时器…' : ''
                }
                isStreaming={isBtwStreaming}
                readOnlyTools={readOnly}
                error={null}
                onToggleReadOnlyTools={() => setReadOnly((v) => !v)}
              />
            ) : (
              <div {...stylex.props(styles.mainStreamStub)}>
                <div {...stylex.props(styles.userBubbleCompact)}>
                  帮我核查一下 lan-rpc-channel 和 Streams RPC 的流式推送差异。
                </div>
                <div {...stylex.props(styles.toolBannerStub)}>
                  Running read_file · 3 tools · 14s
                </div>
              </div>
            )}
          </div>
        ) : null}

        <SessionInfoBar
          status={null}
          machine={DEMO_MACHINE}
          projectName="example/lody"
          branch="design/btw-drawer"
          relations={<RelationsStub count={9} />}
          surfaceTone={isOpen ? 'btw' : 'default'}
          btwToggle={
            <BtwInfoBarToggle
              isOpen={isOpen}
              isBtwStreaming={isBtwStreaming}
              hasBtwUnread={hasBtwUnread}
              btwTurnCount={btwTurnCount}
              mainStatus={mainStatus}
              onToggle={fn()}
            />
          }
          btwClearAction={
            isOpen && btwTurnCount > 0 ? <BtwInfoBarClearButton onClear={fn()} /> : undefined
          }
        />

        <SharedComposerPreview
          isBtw={isOpen}
          modelLabel={modelLabel}
          articleFileName={articleFileName}
          pendingSelection={selection}
          onClearSelection={() => setSelection(null)}
        />
      </div>
    </Tooltip.Provider>
  );
}

const meta = {
  title: 'Sessions/BtwSessionBar',
  component: BtwPanelScenario,
  parameters: { layout: 'centered' },
  tags: ['autodocs'],
} satisfies Meta<typeof BtwPanelScenario>;

export default meta;
type Story = StoryObj<typeof meta>;

/** Main conversation view: `/btw` idle, streaming in background, and unread dot states. */
export const MainViewInfoBarStates: Story = {
  args: {
    isOpen: false,
    mainStatus: { kind: 'idle', tooltip: '返回主对话' },
  },
  render: () => (
    <Tooltip.Provider>
      <div {...stylex.props(styles.matrixStack)}>
        {(
          [
            { label: '/btw 空闲', isBtwStreaming: false, hasBtwUnread: false, btwTurnCount: 0 },
            {
              label: '/btw 后台回复中',
              isBtwStreaming: true,
              hasBtwUnread: false,
              btwTurnCount: 1,
            },
            {
              label: '/btw 有未读回复',
              isBtwStreaming: false,
              hasBtwUnread: true,
              btwTurnCount: 1,
            },
            { label: '/btw 已有历史', isBtwStreaming: false, hasBtwUnread: false, btwTurnCount: 2 },
          ] as const
        ).map((item) => (
          <div key={item.label} {...stylex.props(styles.matrixRow)}>
            <span {...stylex.props(styles.matrixCaption)}>{item.label}</span>
            <SessionInfoBar
              status={null}
              machine={DEMO_MACHINE}
              projectName="example/lody"
              branch="design/btw-drawer"
              relations={<RelationsStub count={9} />}
              btwToggle={
                <BtwInfoBarToggle
                  isOpen={false}
                  isBtwStreaming={item.isBtwStreaming}
                  hasBtwUnread={item.hasBtwUnread}
                  btwTurnCount={item.btwTurnCount}
                  mainStatus={{ kind: 'idle', tooltip: '返回主对话' }}
                  onToggle={fn()}
                />
              }
            />
          </div>
        ))}
      </div>
    </Tooltip.Provider>
  ),
};

/** `/btw` expanded: all 5 main-conversation icon/color states (running, waiting Hand, done, error, idle). */
export const ExpandedMainStatusMatrix: Story = {
  args: {
    isOpen: true,
    mainStatus: { kind: 'working', tooltip: '返回主对话 · Running read_file (3)' },
  },
  render: () => (
    <Tooltip.Provider>
      <div {...stylex.props(styles.matrixStack)}>
        {(
          [
            {
              kind: 'working',
              tooltip: '返回主对话 · Running read_file (3)',
              caption: '主对话运行中',
            },
            { kind: 'waiting', tooltip: '返回主对话 · 等待审批', caption: '主对话等待审批 (Hand)' },
            { kind: 'done', tooltip: '返回主对话 · 已完成', caption: '主对话已完成' },
            { kind: 'error', tooltip: '返回主对话 · 连接中断', caption: '主对话出错 / 中断' },
            { kind: 'idle', tooltip: '返回主对话', caption: '主对话空闲' },
          ] as const
        ).map((status) => (
          <div key={status.kind} {...stylex.props(styles.matrixRow)}>
            <span {...stylex.props(styles.matrixCaption)}>{status.caption}</span>
            <SessionInfoBar
              status={null}
              machine={DEMO_MACHINE}
              projectName="example/lody"
              branch="design/btw-drawer"
              relations={<RelationsStub count={9} />}
              surfaceTone="btw"
              btwToggle={
                <BtwInfoBarToggle
                  isOpen
                  isBtwStreaming={false}
                  hasBtwUnread={false}
                  btwTurnCount={1}
                  mainStatus={status}
                  onToggle={fn()}
                />
              }
              btwClearAction={<BtwInfoBarClearButton onClear={fn()} />}
            />
          </div>
        ))}
      </div>
    </Tooltip.Provider>
  ),
};

/** 440px narrow Article right column — light theme, main running + pending selection chip. */
export const ArticleNarrowLight: Story = {
  globals: { theme: 'light' },
  args: {
    isOpen: true,
    width: 440,
    showPendingSelection: true,
    mainStatus: { kind: 'working', tooltip: '返回主对话 · Running read_file (3)' },
  },
};

/** 440px narrow Article right column — dark theme, main waiting approval (`Hand`) + read-only enabled. */
export const ArticleNarrowDarkWaitingApproval: Story = {
  globals: { theme: 'dark' },
  args: {
    isOpen: true,
    width: 440,
    readOnlyTools: true,
    showPendingSelection: true,
    mainStatus: { kind: 'waiting', tooltip: '返回主对话 · 等待审批' },
  },
};

/** Interactive toggle between Main and `/btw` across all 5 main statuses at 440px width. */
function InteractiveBtwHarness() {
  const { previewTheme } = useTheme();
  const [isOpen, setIsOpen] = useState(true);
  const [statusKind, setStatusKind] = useState<MainConversationStatus['kind']>('working');
  const [dark, setDark] = useState(false);

  useEffect(() => {
    previewTheme(dark ? 'dark' : 'light');
  }, [dark, previewTheme]);

  const statusMap: Record<MainConversationStatus['kind'], MainConversationStatus> = {
    working: { kind: 'working', tooltip: '返回主对话 · Running read_file (3)' },
    waiting: { kind: 'waiting', tooltip: '返回主对话 · 等待审批' },
    done: { kind: 'done', tooltip: '返回主对话 · 已完成' },
    error: { kind: 'error', tooltip: '返回主对话 · 连接中断' },
    idle: { kind: 'idle', tooltip: '返回主对话' },
  };

  return (
    <div {...stylex.props(styles.colGap3)}>
      <div {...stylex.props(styles.controlsBar)}>
        <button
          type="button"
          {...stylex.props(styles.controlBtn)}
          onClick={() => setIsOpen((v) => !v)}
        >
          {isOpen ? '切回主对话' : '切入 /btw'}
        </button>
        {(['working', 'waiting', 'done', 'error', 'idle'] as const).map((kind) => (
          <button
            key={kind}
            type="button"
            {...stylex.props(styles.controlBtn, statusKind === kind && styles.controlBtnActive)}
            onClick={() => setStatusKind(kind)}
          >
            {kind}
          </button>
        ))}
        <button
          type="button"
          {...stylex.props(styles.controlBtn)}
          onClick={() => setDark((v) => !v)}
        >
          {dark ? '亮色' : '暗色'}
        </button>
      </div>
      <BtwPanelScenario
        isOpen={isOpen}
        mainStatus={statusMap[statusKind]}
        showPendingSelection
        width={440}
      />
    </div>
  );
}

export const InteractivePlayground: Story = {
  args: {
    isOpen: true,
    mainStatus: { kind: 'working', tooltip: '返回主对话 · Running read_file (3)' },
  },
  render: () => <InteractiveBtwHarness />,
};

const DESKTOP_STORY_SESSION_ID = 'session-story-btw-desktop' as SessionId;

function MainComposerReal({
  sessionId,
  isBtwOverlay,
  isBtwStreaming,
  isDark,
  modelLabel,
  articleFileName,
  pendingSelection,
  onClearSelection,
  onSendBtw,
  onCancelBtw,
}: {
  readonly sessionId: SessionId;
  readonly isBtwOverlay: boolean;
  readonly isBtwStreaming: boolean;
  readonly isDark: boolean;
  readonly modelLabel: string;
  readonly articleFileName?: string | null;
  readonly pendingSelection?: BtwSelectionAttachment | null;
  readonly onClearSelection?: () => void;
  readonly onSendBtw: (question: string) => void;
  readonly onCancelBtw: () => void;
}) {
  const [mainDraft, setMainDraft] = useState('');
  const [btwDraft, setBtwDraft] = useAtom(btwDraftAtomFamily(sessionId));
  const value = isBtwOverlay ? btwDraft : mainDraft;

  const handleSend = () => {
    const trimmed = value.trim();
    if (!trimmed) return;
    if (isBtwOverlay) {
      setBtwDraft('');
      onSendBtw(trimmed);
    } else {
      setMainDraft('');
    }
  };

  return (
    <div
      data-btw-composer-active={isBtwOverlay ? 'true' : undefined}
      className={cn(
        getSessionChatInputAreaShellClassName(),
        isBtwOverlay && stylex.props(btwSharedStyles.surfaceBg).className
      )}
    >
      <ConversationColumn>
        <ChatComposer
          tone={isDark ? 'dark' : 'light'}
          variant="session"
          currentSessionId={sessionId}
          draftKey={isBtwOverlay ? `${sessionId}:btw` : sessionId}
          promptValue={value}
          onPromptChange={isBtwOverlay ? setBtwDraft : setMainDraft}
          promptPlaceholder={isBtwOverlay ? '顺便问一句…' : '输入消息，或 /btw …'}
          promptRows={2}
          imageDropDisabled
          hideFocusHint
          boxXstyle={isBtwOverlay ? btwSharedStyles.composerBoxBorder : undefined}
          boxHeader={
            isBtwOverlay && pendingSelection ? (
              <BtwPendingSelectionChip selection={pendingSelection} onRemove={onClearSelection} />
            ) : undefined
          }
          footerSelector={
            isBtwOverlay ? (
              <BtwComposerFooter modelLabel={modelLabel} articleFileName={articleFileName} />
            ) : (
              <span {...stylex.props(styles.modelPill)}>Neon · High</span>
            )
          }
          primaryAction={
            isBtwOverlay && isBtwStreaming ? (
              <Button
                type="button"
                onClick={onCancelBtw}
                variant="ghost"
                size="small"
                shape="pill"
                icon
                aria-label="停止 /btw"
                xstyle={[styles.primaryBtnShadow, btwSharedStyles.primaryActionButton]}
              >
                <span {...stylex.props(styles.stopSquare)} aria-hidden="true" />
              </Button>
            ) : (
              <Button
                type="button"
                onClick={handleSend}
                disabled={value.trim().length === 0}
                variant="ghost"
                size="small"
                shape="pill"
                icon
                aria-label="发送"
                xstyle={[
                  styles.primaryBtnShadow,
                  isBtwOverlay ? btwSharedStyles.primaryActionButton : styles.mainPrimaryBtn,
                ]}
              >
                <ArrowUp {...stylex.props(styles.icon16)} aria-hidden="true" />
              </Button>
            )
          }
          autoResize
          maxRows={6}
          focusOnContainerClick
        />
      </ConversationColumn>
    </div>
  );
}

type DesktopAdaptiveScenarioProps = {
  readonly initialBtwOpen?: boolean;
  readonly initialRightSidebarOpen?: boolean;
  readonly initialReadOnlyTools?: boolean;
  readonly initialStreaming?: boolean;
  readonly showPendingSelection?: boolean;
  readonly frameWidth?: number | 'full';
  readonly frameHeight?: number;
  readonly showControls?: boolean;
};

function DesktopAdaptiveScenarioInner({
  initialBtwOpen = true,
  initialRightSidebarOpen = false,
  initialReadOnlyTools = false,
  initialStreaming = false,
  showPendingSelection = false,
  frameWidth = 'full',
  frameHeight = 680,
  showControls = false,
}: DesktopAdaptiveScenarioProps) {
  const resolvedTheme = useResolvedTheme();
  const { previewTheme } = useTheme();
  const isDark = resolvedTheme === 'dark';

  const [isBtwOpen, setIsBtwOpen] = useState(initialBtwOpen);
  const [rightSidebarOpen, setRightSidebarOpen] = useState(initialRightSidebarOpen);
  const [readOnlyTools, setReadOnlyTools] = useState(initialReadOnlyTools);
  const [isStreaming, setIsStreaming] = useState(initialStreaming);
  const [narrowPreview, setNarrowPreview] = useState(false);
  const [turns, setTurns] = useState<readonly BtwTurn[]>(DEMO_TURNS);
  const [selection, setSelection] = useState<BtwSelectionAttachment | null>(
    showPendingSelection ? DEMO_SELECTION : null
  );
  const [layoutRoot, setLayoutRoot] = useState<HTMLDivElement | null>(null);

  const allowBtwSidePanel = !rightSidebarOpen;
  const containerWidth = useBtwContainerWidth(layoutRoot, allowBtwSidePanel);
  const presentationMode = resolveBtwPresentationMode({
    allowSidePanel: allowBtwSidePanel,
    isMobile: false,
    containerWidth,
  });
  const isBtwSidePanel = isBtwOpen && presentationMode === 'side-panel';
  const isBtwOverlay = isBtwOpen && presentationMode === 'overlay';
  const modelLabel = readOnlyTools ? 'Hydrogen · Low · 只读' : 'Hydrogen · Low';
  const canClear = isBtwOpen && (turns.length > 0 || isStreaming);
  const completedTurnCount = turns.filter((turn) => turn.role === 'user').length;

  useEffect(() => {
    if (!isBtwOpen) return undefined;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (
        event.key !== 'Escape' ||
        event.defaultPrevented ||
        event.isComposing ||
        event.keyCode === 229
      ) {
        return;
      }
      if (
        document.querySelector(
          '[role="dialog"], [role="alertdialog"], [role="menu"]:not([hidden]), [role="listbox"]:not([hidden])'
        )
      ) {
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      setIsBtwOpen(false);
    };
    window.addEventListener('keydown', handleKeyDown, true);
    return () => window.removeEventListener('keydown', handleKeyDown, true);
  }, [isBtwOpen]);

  const handleSendBtw = (question: string) => {
    setTurns((prev) => [
      ...prev,
      {
        id: `turn-u-${prev.length + 1}`,
        role: 'user',
        text: question,
        ...(selection ? { selection } : {}),
      },
      {
        id: `turn-a-${prev.length + 2}`,
        role: 'assistant',
        text: `已收到：「${question}」。当前模式为 **${presentationMode}**。`,
      },
    ]);
    setSelection(null);
  };

  const setBtwDraft = useSetAtom(btwDraftAtomFamily(DESKTOP_STORY_SESSION_ID));
  const handleClear = () => {
    setTurns([]);
    setSelection(null);
    setBtwDraft('');
    setIsStreaming(false);
    setIsBtwOpen(false);
  };

  const effectiveWidth =
    showControls && narrowPreview
      ? 780
      : frameWidth === 'full'
        ? '100%'
        : `min(${frameWidth}px, 100vw)`;

  const scrollerProps = stylex.props(styles.mainScroller);

  return (
    <Tooltip.Provider>
      <div {...stylex.props(styles.desktopCanvas)}>
        {showControls ? (
          <div {...stylex.props(styles.controlsBar, styles.controlsBarSpaced)}>
            <button
              type="button"
              {...stylex.props(styles.controlBtn, styles.controlBtnFilled)}
              onClick={() => setIsBtwOpen((v) => !v)}
            >
              {isBtwOpen ? '关闭 /btw' : '打开 /btw'}
            </button>
            <button
              type="button"
              {...stylex.props(
                styles.controlBtn,
                styles.controlBtnFilled,
                rightSidebarOpen && styles.controlBtnActive
              )}
              onClick={() => setRightSidebarOpen((v) => !v)}
            >
              {rightSidebarOpen ? '关闭右侧工作区栏' : '打开右侧工作区栏'}
            </button>
            <button
              type="button"
              {...stylex.props(
                styles.controlBtn,
                styles.controlBtnFilled,
                narrowPreview && styles.controlBtnActive
              )}
              onClick={() => setNarrowPreview((v) => !v)}
            >
              {narrowPreview ? '切回宽屏' : '模拟窄窗 (780px)'}
            </button>
            <button
              type="button"
              {...stylex.props(styles.controlBtn, styles.controlBtnFilled)}
              onClick={() => previewTheme(isDark ? 'light' : 'dark')}
            >
              {isDark ? '亮色' : '暗色'}
            </button>
            <span {...stylex.props(styles.controlModeReadout)}>
              mode={presentationMode} ({containerWidth ?? '—'}px)
            </span>
          </div>
        ) : null}

        <div
          {...stylex.props(styles.desktopFrame)}
          style={{ width: effectiveWidth, height: `${frameHeight}px`, maxWidth: '100%' }}
        >
          {/* Main desktop session column (top tab bar + conversation surface) */}
          <div {...stylex.props(styles.desktopMainShell)}>
            <div {...stylex.props(styles.desktopTopBar)}>
              <div {...stylex.props(styles.desktopTopBarLeft)}>
                <span {...stylex.props(styles.desktopTabChip)}>优化 /btw 侧栏与默认主对话</span>
                <span {...stylex.props(styles.mutedText)}>Lody</span>
              </div>
              <button
                type="button"
                aria-label="Toggle right workspace panel"
                onClick={() => setRightSidebarOpen((v) => !v)}
                {...stylex.props(
                  styles.sidebarToggleBtn,
                  rightSidebarOpen && styles.sidebarToggleBtnActive
                )}
              >
                <PanelRight {...stylex.props(styles.icon16)} aria-hidden="true" />
              </button>
            </div>

            <div
              ref={setLayoutRoot}
              data-btw-layout-mode={presentationMode}
              {...stylex.props(styles.desktopLayoutRow)}
            >
              {/* Main conversation column */}
              <div {...stylex.props(styles.desktopMainColumn)}>
                <div {...stylex.props(styles.desktopStreamSlot)}>
                  <div
                    {...scrollerProps}
                    className={cn(scrollerProps.className, 'input-scrollbar')}
                  >
                    <ConversationColumn
                      className={stylex.props(styles.mainMessagesColumn).className}
                    >
                      <div {...stylex.props(styles.userBubbleWide)}>
                        帮我核查一下 lan-rpc-channel 和 Streams RPC
                        的流式推送差异，顺便确认一下重连退避逻辑。
                      </div>
                      <div {...stylex.props(styles.assistantBlock)}>
                        <p>
                          已完成排查：`lan-rpc-channel` 通过单向控制帧做请求-响应，而 Loro Streams
                          RPC 支持 SSE 增量帧推送，可以在 80–120ms
                          窗口内合帧以兼顾首字响应与写入开销。
                        </p>
                        <div {...stylex.props(styles.readToolStub)}>
                          Read packages/components/src/components/sessions/btw/use-btw-controller.ts
                        </div>
                        <p>
                          主对话在宽屏下始终保留在左侧完整可见，你可以随时继续滚动阅读或直接向主对话发送新指令。
                        </p>
                      </div>
                    </ConversationColumn>
                  </div>

                  {isBtwOverlay ? (
                    <BtwStreamView
                      turns={turns}
                      streamingText={
                        isStreaming ? '正在对照 `machine-rpc-server.ts` 核对合帧计时器…' : ''
                      }
                      isStreaming={isStreaming}
                      readOnlyTools={readOnlyTools}
                      error={null}
                      onToggleReadOnlyTools={() => setReadOnlyTools((v) => !v)}
                    />
                  ) : null}
                </div>

                <SessionInfoBar
                  status={null}
                  machine={DEMO_MACHINE}
                  projectName="example/lody"
                  branch="feat/btw-default-main-and-side-panel"
                  relations={<RelationsStub count={4} />}
                  surfaceTone={isBtwOverlay ? 'btw' : 'default'}
                  btwToggle={
                    <BtwInfoBarToggle
                      isOpen={isBtwOpen}
                      isBtwStreaming={isStreaming}
                      hasBtwUnread={false}
                      btwTurnCount={completedTurnCount}
                      mainStatus={{
                        kind: 'working',
                        tooltip: '返回主对话 · Running read_file (3)',
                      }}
                      presentationMode={presentationMode}
                      onToggle={() => setIsBtwOpen((v) => !v)}
                    />
                  }
                  btwClearAction={
                    isBtwOverlay && canClear ? (
                      <BtwInfoBarClearButton onClear={handleClear} />
                    ) : undefined
                  }
                />

                <MainComposerReal
                  sessionId={DESKTOP_STORY_SESSION_ID}
                  isBtwOverlay={isBtwOverlay}
                  isBtwStreaming={isStreaming}
                  isDark={isDark}
                  modelLabel={modelLabel}
                  articleFileName="design.md"
                  pendingSelection={selection}
                  onClearSelection={() => setSelection(null)}
                  onSendBtw={handleSendBtw}
                  onCancelBtw={() => setIsStreaming(false)}
                />
              </div>

              {isBtwSidePanel ? (
                <BtwSidePanel
                  sessionId={DESKTOP_STORY_SESSION_ID}
                  containerWidth={containerWidth}
                  isDark={isDark}
                  isVisible
                  turns={turns}
                  streamingText={
                    isStreaming ? '正在对照 `machine-rpc-server.ts` 核对合帧计时器…' : ''
                  }
                  isStreaming={isStreaming}
                  readOnlyTools={readOnlyTools}
                  error={null}
                  modelLabel={modelLabel}
                  articleFileName="design.md"
                  pendingSelection={selection}
                  canClear={canClear}
                  onToggleReadOnlyTools={() => setReadOnlyTools((v) => !v)}
                  onClearPendingSelection={() => setSelection(null)}
                  onSend={handleSendBtw}
                  onCancel={() => setIsStreaming(false)}
                  onClear={handleClear}
                  onClose={() => setIsBtwOpen(false)}
                />
              ) : null}
            </div>
          </div>

          {rightSidebarOpen ? (
            <aside data-story-workspace-sidebar="" {...stylex.props(styles.workspaceSidebar)}>
              <div {...stylex.props(styles.workspaceSidebarHeader)}>
                <Files {...stylex.props(styles.icon14, styles.mutedText)} aria-hidden="true" />
                <span>Files</span>
              </div>
              <div {...stylex.props(styles.workspaceSidebarBody)}>
                <div {...stylex.props(styles.workspaceFileActive)}>btw-side-panel.tsx</div>
                <div {...stylex.props(styles.workspaceFileRow)}>btw-layout.ts</div>
                <div {...stylex.props(styles.workspaceFileRow)}>use-btw-controller.ts</div>
                <div {...stylex.props(styles.workspaceFileRow)}>session-chat-interface.tsx</div>
              </div>
            </aside>
          ) : null}
        </div>
      </div>
    </Tooltip.Provider>
  );
}

function DesktopAdaptiveScenario(props: DesktopAdaptiveScenarioProps) {
  return (
    <SettingsStoryProviders>
      <Provider>
        <DesktopAdaptiveScenarioInner {...props} />
      </Provider>
    </SettingsStoryProviders>
  );
}

/** Wide full-page desktop conversation (light theme): `/btw` opens as a right side panel beside the main chat. */
export const DesktopWideSidePanelLight: Story = {
  globals: { theme: 'light' },
  parameters: { layout: 'fullscreen' },
  args: {
    isOpen: true,
    mainStatus: { kind: 'idle', tooltip: '返回主对话' },
  },
  render: () => (
    <DesktopAdaptiveScenario
      initialBtwOpen
      initialRightSidebarOpen={false}
      showPendingSelection
      frameWidth={1240}
      frameHeight={700}
    />
  ),
};

/** Wide full-page desktop conversation (dark theme): `/btw` right side panel with read-only tools enabled and streaming reply. */
export const DesktopWideSidePanelDark: Story = {
  globals: { theme: 'dark' },
  parameters: { layout: 'fullscreen' },
  args: {
    isOpen: true,
    mainStatus: { kind: 'idle', tooltip: '返回主对话' },
  },
  render: () => (
    <DesktopAdaptiveScenario
      initialBtwOpen
      initialRightSidebarOpen={false}
      initialReadOnlyTools
      initialStreaming
      showPendingSelection
      frameWidth={1240}
      frameHeight={700}
    />
  ),
};

/** Desktop conversation with an existing right workspace sidebar open: `/btw` cleanly degrades to overlay mode (no double right sidebars). */
export const DesktopWithRightSidebarOverlayFallback: Story = {
  globals: { theme: 'light' },
  parameters: { layout: 'fullscreen' },
  args: {
    isOpen: true,
    mainStatus: { kind: 'working', tooltip: '返回主对话 · Running read_file (3)' },
  },
  render: () => (
    <DesktopAdaptiveScenario
      initialBtwOpen
      initialRightSidebarOpen
      showPendingSelection
      frameWidth={1240}
      frameHeight={700}
    />
  ),
};

/** Narrow desktop window (< 900px, no right sidebar, dark theme): `/btw` degrades to overlay mode. */
export const DesktopNarrowOverlayFallbackDark: Story = {
  globals: { theme: 'dark' },
  parameters: { layout: 'fullscreen' },
  args: {
    isOpen: true,
    mainStatus: { kind: 'working', tooltip: '返回主对话 · Running read_file (3)' },
  },
  render: () => (
    <DesktopAdaptiveScenario
      initialBtwOpen
      initialRightSidebarOpen={false}
      frameWidth={780}
      frameHeight={680}
    />
  ),
};

/** Interactive adaptive playground: toggle `/btw`, right sidebar, narrow width, and theme live while preserving typed `/btw` draft. */
export const AdaptiveLayoutPlayground: Story = {
  parameters: { layout: 'fullscreen' },
  args: {
    isOpen: true,
    mainStatus: { kind: 'working', tooltip: '返回主对话 · Running read_file (3)' },
  },
  render: () => (
    <DesktopAdaptiveScenario
      initialBtwOpen
      initialRightSidebarOpen={false}
      showPendingSelection
      frameWidth={1240}
      frameHeight={660}
      showControls
    />
  ),
};
