import * as stylex from '@stylexjs/stylex';
import { colors } from '@lody/ui/tokens/colors.stylex';
import { radius, space, text } from '@lody/ui/tokens/scales.stylex';
import { AlertCircle, CornerUpLeft, MessageSquareDot, Terminal, X } from 'lucide-react';
import type { PaReplyTo } from '@lody/shared';
import { ConversationColumn } from '@/components/shared/conversation-column';
import { themeColors } from '../../style/theme-colors.stylex';
import {
  themeDuration,
  themeEasing,
  themeFontSize,
  themeLineHeight,
  themeRadius,
  themeSpace,
} from '../../style/theme-scale.stylex';
import type { PaAttentionPromptItem } from './use-hebi8-pa';

const styles = stylex.create({
  attentionRoot: {
    display: 'flex',
    flexDirection: 'column',
    justifyContent: 'flex-end',
    paddingInline: themeSpace[3],
    paddingBottom: themeSpace[2],
    pointerEvents: 'none',
    width: '100%',
    minWidth: 0,
  },
  attentionList: {
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'flex-end',
    gap: themeSpace[1],
  },
  attentionPill: {
    pointerEvents: 'auto',
    display: 'inline-flex',
    alignItems: 'center',
    gap: themeSpace[1.5],
    maxWidth: '100%',
    minWidth: 0,
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: 'hsl(var(--border) / 0.4)',
    borderRadius: themeRadius.lg,
    backgroundColor: colors.elevatedBackground,
    paddingInlineStart: themeSpace[3],
    paddingInlineEnd: themeSpace[1.5],
    paddingBlock: themeSpace[1.5],
    fontSize: themeFontSize.xs,
    lineHeight: themeLineHeight.xs,
    color: themeColors.mutedForeground,
    transitionProperty:
      'color, background-color, border-color, outline-color, text-decoration-color, fill, stroke',
    transitionDuration: themeDuration[150],
    transitionTimingFunction: themeEasing['in-out'],
    '@media (hover: hover)': {
      ':hover': {
        borderColor: themeColors.border,
        backgroundColor: themeColors.hover,
        color: themeColors.foreground,
      },
    },
  },
  attentionTrigger: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: themeSpace[2],
    borderWidth: 0,
    backgroundColor: 'transparent',
    color: 'inherit',
    fontSize: 'inherit',
    lineHeight: 'inherit',
    padding: 0,
    cursor: 'pointer',
    minWidth: 0,
    maxWidth: '100%',
    whiteSpace: 'nowrap',
    overflow: 'hidden',
    textOverflow: 'ellipsis',
  },
  attentionIcon: {
    width: themeSpace[3.5],
    height: themeSpace[3.5],
    flexShrink: 0,
    opacity: 0.7,
  },
  attentionIconWarning: {
    color: colors.warning,
    opacity: 1,
  },
  unreadWrap: {
    display: 'flex',
    justifyContent: 'center',
    paddingBottom: space[1.5],
    minWidth: 0,
    maxWidth: '100%',
  },
  unreadPill: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: space[1.5],
    height: '26px',
    maxWidth: '100%',
    minWidth: 0,
    paddingInlineStart: space[2],
    paddingInlineEnd: space[1],
    borderRadius: radius.full,
    backgroundColor: colors.elevatedBackground,
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: colors.separator,
    fontSize: text.footnoteSize,
    lineHeight: text.footnoteLeading,
    color: colors.label,
  },
  unreadButton: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: space[1.5],
    minWidth: 0,
    maxWidth: '100%',
    borderWidth: 0,
    backgroundColor: 'transparent',
    color: colors.label,
    fontSize: text.footnoteSize,
    cursor: 'pointer',
    padding: 0,
    whiteSpace: 'nowrap',
    overflow: 'hidden',
    textOverflow: 'ellipsis',
  },
  unreadText: {
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    whiteSpace: 'nowrap',
    minWidth: 0,
  },
  unreadDot: {
    width: '6px',
    height: '6px',
    borderRadius: radius.full,
    backgroundColor: colors.accent,
    flexShrink: 0,
  },
  closeIconBtn: {
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    width: '18px',
    height: '18px',
    padding: 0,
    borderWidth: 0,
    borderRadius: radius.full,
    backgroundColor: { default: 'transparent', ':hover': colors.hoverFill },
    color: colors.secondaryLabel,
    cursor: 'pointer',
    flexShrink: 0,
  },
  replyBar: {
    display: 'flex',
    alignItems: 'center',
    gap: space[1.5],
    paddingInline: space[2],
    paddingBlock: space[1],
    borderRadius: radius.small,
    backgroundColor: colors.trayBackground,
    color: colors.secondaryLabel,
    fontSize: text.footnoteSize,
    lineHeight: text.footnoteLeading,
  },
  replyText: {
    flex: '1 1 0',
    minWidth: 0,
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    whiteSpace: 'nowrap',
    color: colors.label,
  },
  attentionSpacerOne: {
    height: '48px',
    flexShrink: 0,
    pointerEvents: 'none',
  },
  attentionSpacerTwo: {
    height: '84px',
    flexShrink: 0,
    pointerEvents: 'none',
  },
});

export interface PaAttentionPromptsProps {
  prompts: readonly PaAttentionPromptItem[];
  onSelectPrompt: (prompt: PaAttentionPromptItem) => void;
  onDismissPrompt: (kind: PaAttentionPromptItem['kind']) => void;
}

export function PaAttentionPrompts({
  prompts,
  onSelectPrompt,
  onDismissPrompt,
}: PaAttentionPromptsProps) {
  if (prompts.length === 0) return null;
  return (
    <div data-testid="pa-attention-prompts" {...stylex.props(styles.attentionRoot)}>
      <ConversationColumn>
        <div {...stylex.props(styles.attentionList)}>
          {prompts.slice(0, 2).map((prompt) => {
            const Icon = prompt.kind === 'blockers' ? AlertCircle : MessageSquareDot;
            return (
              <div
                key={prompt.id}
                data-testid={`pa-attention-pill-${prompt.kind}`}
                {...stylex.props(styles.attentionPill)}
              >
                <button
                  type="button"
                  data-testid={`pa-attention-trigger-${prompt.kind}`}
                  onClick={() => onSelectPrompt(prompt)}
                  {...stylex.props(styles.attentionTrigger)}
                >
                  <Icon
                    aria-hidden="true"
                    {...stylex.props(
                      styles.attentionIcon,
                      prompt.kind === 'blockers' && styles.attentionIconWarning
                    )}
                  />
                  <span {...stylex.props(styles.unreadText)}>{prompt.label}</span>
                </button>
                <button
                  type="button"
                  aria-label="关闭提示"
                  data-testid={`pa-attention-dismiss-${prompt.kind}`}
                  onClick={() => onDismissPrompt(prompt.kind)}
                  {...stylex.props(styles.closeIconBtn)}
                >
                  <X size={12} />
                </button>
              </div>
            );
          })}
        </div>
      </ConversationColumn>
    </div>
  );
}

export interface PaAttentionScrollSpacerProps {
  promptCount: number;
}

export function PaAttentionScrollSpacer({ promptCount }: PaAttentionScrollSpacerProps) {
  const visibleCount = Math.min(2, Math.max(0, promptCount));
  if (visibleCount === 0) return null;
  return (
    <div
      aria-hidden="true"
      data-testid="pa-attention-scroll-spacer"
      data-prompt-count={visibleCount}
      {...stylex.props(visibleCount >= 2 ? styles.attentionSpacerTwo : styles.attentionSpacerOne)}
    />
  );
}

export interface PaUnreadUpdatesChipProps {
  unreadCount: number;
  onInspectUpdates: () => void;
  onDismiss: () => void;
}

export function PaUnreadUpdatesChip({
  unreadCount,
  onInspectUpdates,
  onDismiss,
}: PaUnreadUpdatesChipProps) {
  if (unreadCount <= 0) return null;
  return (
    <div {...stylex.props(styles.unreadWrap)}>
      <div data-testid="pa-unread-updates-chip" {...stylex.props(styles.unreadPill)}>
        <button type="button" onClick={onInspectUpdates} {...stylex.props(styles.unreadButton)}>
          <span aria-hidden {...stylex.props(styles.unreadDot)} />
          <span {...stylex.props(styles.unreadText)}>{unreadCount} 个会话有更新</span>
        </button>
        <button
          type="button"
          aria-label="关闭更新提示"
          data-testid="pa-unread-updates-dismiss"
          onClick={onDismiss}
          {...stylex.props(styles.closeIconBtn)}
        >
          <X size={12} />
        </button>
      </div>
    </div>
  );
}

export interface PaReplyChipProps {
  replyTo: PaReplyTo | null;
  onClear: () => void;
}

/**
 * Single-line reply quote bar mounted atop the PA composer (`[↩] quote [×]`).
 */
export function PaReplyChip({ replyTo, onClear }: PaReplyChipProps) {
  if (!replyTo) return null;
  return (
    <div data-testid="pa-reply-chip" {...stylex.props(styles.replyBar)}>
      {replyTo.from === 'session_card' ? (
        <Terminal size={12} aria-hidden />
      ) : (
        <CornerUpLeft size={12} aria-hidden />
      )}
      <span {...stylex.props(styles.replyText)}>{replyTo.quote}</span>
      <button
        type="button"
        aria-label="取消引用"
        data-testid="pa-reply-chip-clear"
        onClick={onClear}
        {...stylex.props(styles.closeIconBtn)}
      >
        <X size={12} />
      </button>
    </div>
  );
}
