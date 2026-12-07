import * as stylex from '@stylexjs/stylex';
import { colors } from '@lody/ui/tokens/colors.stylex';
import { radius, space, text } from '@lody/ui/tokens/scales.stylex';
import { CornerUpLeft, Terminal, X } from 'lucide-react';
import type { PaReplyTo } from '@lody/shared';

const styles = stylex.create({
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
});

export interface PaUnreadUpdatesChipProps {
  unreadCount: number;
  onInspectUpdates: () => void;
  onDismiss: () => void;
}

/**
 * Quiet floating chip above the PA composer (`[● N 个会话有更新] ×`).
 * Hidden completely when `unreadCount <= 0`.
 */
export function PaUnreadUpdatesChip({
  unreadCount,
  onInspectUpdates,
  onDismiss,
}: PaUnreadUpdatesChipProps) {
  if (unreadCount <= 0) return null;
  return (
    <div {...stylex.props(styles.unreadWrap)}>
      <div data-testid="pa-unread-updates-chip" {...stylex.props(styles.unreadPill)}>
        <button
          type="button"
          onClick={onInspectUpdates}
          {...stylex.props(styles.unreadButton)}
        >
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
