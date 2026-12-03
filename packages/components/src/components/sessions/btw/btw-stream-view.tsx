import { useEffect, useRef } from 'react';
import * as stylex from '@stylexjs/stylex';
import { MessageCircleDashed } from 'lucide-react';
import { Spinner } from '@lody/ui/spinner';
import type { ConversationFontSize } from '@/atoms/settings';
import { MarkdownRenderer } from '@/components/ai-gui/markdown-renderer';
import { ConversationColumn } from '@/components/shared/conversation-column';
import { cn } from '@/lib/utils';
import { themeColors } from '../../../style/theme-colors.stylex';
import {
  themeDuration,
  themeEasing,
  themeFontSize,
  themeLineHeight,
  themeRadius,
  themeSpace,
} from '../../../style/theme-scale.stylex';
import { formatBtwFileName, type BtwSelectionAttachment, type BtwTurn } from './btw-atoms';
import { btwSharedStyles } from './btw-info-bar-toggle';

const DARK =
  ':where(.dark, .dark *, .dark-scope, .dark-scope *):not(:where(.light-scope, .light-scope *))';

const styles = stylex.create({
  rootOverlay: {
    position: 'absolute',
    inset: 0,
    zIndex: 20,
    display: 'flex',
    minHeight: 0,
    flexDirection: 'column',
    overflow: 'hidden',
  },
  rootSidePanel: {
    position: 'relative',
    display: 'flex',
    minHeight: 0,
    flex: '1 1 0%',
    flexDirection: 'column',
    overflow: 'hidden',
  },
  scroller: {
    flex: '1 1 0%',
    minHeight: 0,
    overflowY: 'auto',
  },
  scrollerOverlay: {
    paddingBlock: themeSpace[4],
  },
  scrollerSidePanel: {
    paddingBlock: themeSpace[3.5],
  },
  bodyStack: {
    display: 'flex',
    minHeight: '100%',
    flexDirection: 'column',
    gap: themeSpace[3.5],
  },
  bodyStackSidePanel: {
    paddingInline: themeSpace[3.5],
  },
  emptyState: {
    display: 'flex',
    flex: '1 1 0%',
    flexDirection: 'column',
    alignItems: 'center',
    justifyContent: 'center',
    paddingBlock: themeSpace[10],
    color: 'color-mix(in oklab, hsl(var(--muted-foreground) / 1) 45%, transparent)',
  },
  emptyIcon: {
    width: themeSpace[6],
    height: themeSpace[6],
  },
  userTurn: {
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'flex-end',
    gap: themeSpace[1.5],
  },
  quoteChip: {
    maxWidth: '90%',
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    whiteSpace: 'nowrap',
    borderRadius: themeRadius.md,
    backgroundColor: 'color-mix(in oklab, hsl(var(--primary) / 1) 12%, transparent)',
    paddingInline: themeSpace[2],
    paddingBlock: themeSpace[0.5],
    fontSize: '11px',
  },
  userBubble: {
    maxWidth: '86%',
    whiteSpace: 'pre-wrap',
    overflowWrap: 'break-word',
    borderTopLeftRadius: themeRadius.xl,
    borderTopRightRadius: themeRadius.xl,
    borderBottomLeftRadius: themeRadius.xl,
    borderBottomRightRadius: themeRadius.sm,
    backgroundColor: {
      default: 'color-mix(in oklab, hsl(var(--foreground) / 1) 6%, transparent)',
      [DARK]: 'rgb(255 255 255 / 0.07)',
    },
    paddingInline: themeSpace[3],
    paddingBlock: themeSpace[2],
    fontSize: '13px',
    lineHeight: 1.625,
    color: themeColors.foreground,
  },
  assistantTurn: {
    minWidth: 0,
    fontSize: '13px',
    lineHeight: 1.625,
    color: themeColors.foreground,
  },
  cancelledLabel: {
    fontSize: themeFontSize.xs,
    lineHeight: themeLineHeight.xs,
    color: themeColors.mutedForeground,
  },
  streamingWait: {
    display: 'flex',
    alignItems: 'center',
    gap: themeSpace[2],
    paddingBlock: themeSpace[1],
    color: themeColors.mutedForeground,
  },
  streamingSpinner: {
    color: themeColors.primary,
  },
  errorAlert: {
    borderRadius: themeRadius.lg,
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: 'color-mix(in oklab, hsl(var(--destructive) / 1) 30%, transparent)',
    backgroundColor: 'color-mix(in oklab, hsl(var(--destructive) / 1) 10%, transparent)',
    paddingInline: themeSpace[3],
    paddingBlock: themeSpace[2],
    fontSize: themeFontSize.xs,
    lineHeight: themeLineHeight.xs,
    color: themeColors.destructive,
  },
  controlsRow: {
    display: 'flex',
    alignItems: 'center',
    gap: themeSpace[2],
    paddingTop: themeSpace[0.5],
  },
  readOnlyToggle: {
    display: 'inline-flex',
    alignItems: 'center',
    borderRadius: '7px',
    borderWidth: '1px',
    borderStyle: 'solid',
    paddingInline: themeSpace[2.5],
    paddingBlock: themeSpace[1],
    fontSize: '11.5px',
    cursor: 'pointer',
    transitionProperty: 'color, background-color, border-color',
    transitionDuration: themeDuration[150],
    transitionTimingFunction: themeEasing['in-out'],
  },
  readOnlyToggleOn: {
    borderColor: 'color-mix(in oklab, hsl(var(--primary) / 1) 40%, transparent)',
    backgroundColor: 'color-mix(in oklab, hsl(var(--primary) / 1) 12%, transparent)',
  },
  readOnlyToggleOff: {
    borderColor: {
      default: themeColors.border,
      ':hover': 'color-mix(in oklab, hsl(var(--primary) / 1) 35%, transparent)',
    },
    backgroundColor: {
      default: 'color-mix(in oklab, hsl(var(--background) / 1) 80%, transparent)',
      ':hover': 'color-mix(in oklab, hsl(var(--primary) / 1) 10%, transparent)',
    },
    color: {
      default: 'color-mix(in oklab, hsl(var(--foreground) / 1) 75%, transparent)',
      [DARK]: {
        default: themeColors.mutedForeground,
        ':hover': themeColors.primary,
      },
    },
  },
});

export type BtwStreamViewProps = {
  readonly turns: readonly BtwTurn[];
  readonly streamingText: string;
  readonly isStreaming: boolean;
  readonly readOnlyTools: boolean;
  readonly error: string | null;
  readonly conversationFontSize?: ConversationFontSize;
  readonly onToggleReadOnlyTools: () => void;
  readonly variant?: 'overlay' | 'side-panel';
  readonly className?: string;
};

function formatQuoteExcerpt(selection: BtwSelectionAttachment): string {
  const fileName = formatBtwFileName(selection.path) ?? selection.path;
  const singleLine = selection.text.replace(/\s+/g, ' ').trim();
  const clipped = singleLine.length > 48 ? `${singleLine.slice(0, 48)}…` : singleLine;
  return `${fileName} · "${clipped}"`;
}

export function BtwStreamView({
  turns,
  streamingText,
  isStreaming,
  readOnlyTools,
  error,
  conversationFontSize,
  onToggleReadOnlyTools,
  variant = 'overlay',
  className,
}: BtwStreamViewProps) {
  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const pinnedToBottomRef = useRef(true);

  const handleScroll = () => {
    const el = scrollContainerRef.current;
    if (!el) return;
    const distanceToBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    pinnedToBottomRef.current = distanceToBottom < 48;
  };

  useEffect(() => {
    const el = scrollContainerRef.current;
    if (!el || !pinnedToBottomRef.current) return;
    el.scrollTop = el.scrollHeight;
  }, [turns.length, streamingText, isStreaming, error]);

  const isEmpty = turns.length === 0 && !isStreaming && !error;
  const isSidePanel = variant === 'side-panel';

  const bodyContent = (
    <>
      {isEmpty ? (
        <div {...stylex.props(styles.emptyState)}>
          <MessageCircleDashed {...stylex.props(styles.emptyIcon)} aria-hidden="true" />
        </div>
      ) : (
        turns.map((turn) =>
          turn.role === 'user' ? (
            <div key={turn.id} {...stylex.props(styles.userTurn)}>
              {turn.selection ? (
                <div
                  data-btw-quote-chip=""
                  {...stylex.props(styles.quoteChip, btwSharedStyles.accentText)}
                  title={turn.selection.text}
                >
                  {formatQuoteExcerpt(turn.selection)}
                </div>
              ) : null}
              <div {...stylex.props(styles.userBubble)}>{turn.text}</div>
            </div>
          ) : (
            <div key={turn.id} {...stylex.props(styles.assistantTurn)}>
              {turn.text ? (
                <MarkdownRenderer text={turn.text} size={conversationFontSize} />
              ) : turn.cancelled ? (
                <span {...stylex.props(styles.cancelledLabel)}>已停止</span>
              ) : null}
            </div>
          )
        )
      )}

      {isStreaming ? (
        <div {...stylex.props(styles.assistantTurn)}>
          {streamingText ? (
            <MarkdownRenderer text={streamingText} size={conversationFontSize} isStreaming />
          ) : (
            <div {...stylex.props(styles.streamingWait)}>
              <Spinner
                diameter={14}
                className={stylex.props(styles.streamingSpinner).className}
                aria-hidden="true"
              />
            </div>
          )}
        </div>
      ) : null}

      {error ? (
        <div role="alert" {...stylex.props(styles.errorAlert)}>
          {error}
        </div>
      ) : null}

      <div {...stylex.props(styles.controlsRow)}>
        <button
          type="button"
          data-btw-readonly-toggle=""
          aria-pressed={readOnlyTools}
          onClick={onToggleReadOnlyTools}
          {...stylex.props(
            styles.readOnlyToggle,
            readOnlyTools
              ? [styles.readOnlyToggleOn, btwSharedStyles.accentText]
              : styles.readOnlyToggleOff
          )}
        >
          {readOnlyTools ? '只读工具已开启' : '开启只读查代码'}
        </button>
      </div>
    </>
  );

  const rootProps = stylex.props(
    isSidePanel ? styles.rootSidePanel : styles.rootOverlay,
    !isSidePanel && btwSharedStyles.surfaceBg
  );
  const scrollerProps = stylex.props(
    styles.scroller,
    isSidePanel ? styles.scrollerSidePanel : styles.scrollerOverlay
  );

  return (
    <div
      data-btw-stream-view=""
      data-btw-stream-variant={variant}
      role={isSidePanel ? undefined : 'region'}
      aria-label={isSidePanel ? undefined : '/btw'}
      {...rootProps}
      className={cn(rootProps.className, className)}
    >
      <div
        ref={scrollContainerRef}
        onScroll={handleScroll}
        {...scrollerProps}
        className={cn('input-scrollbar', scrollerProps.className)}
      >
        {isSidePanel ? (
          <div {...stylex.props(styles.bodyStack, styles.bodyStackSidePanel)}>{bodyContent}</div>
        ) : (
          <ConversationColumn xstyle={styles.bodyStack}>{bodyContent}</ConversationColumn>
        )}
      </div>
    </div>
  );
}
