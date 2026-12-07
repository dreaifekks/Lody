import * as stylex from '@stylexjs/stylex';
import { colors } from '@lody/ui/tokens/colors.stylex';
import { radius, space, text } from '@lody/ui/tokens/scales.stylex';
import { ArrowUp, ChevronRight, Clock3, CornerUpLeft, Terminal } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import {
  extractPaSaysFromHistoryItems,
  extractPaVisibleAssistantText,
  type MessageContent,
  type PaDeliveryState,
  type PaReplyTo,
  type PaSayPayload,
} from '@lody/shared';

const styles = stylex.create({
  turnStack: {
    display: 'flex',
    flexDirection: 'column',
    gap: space[2],
    width: '100%',
    minWidth: 0,
  },
  workToggle: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: space[1],
    alignSelf: 'flex-start',
    padding: 0,
    borderWidth: 0,
    backgroundColor: 'transparent',
    color: { default: colors.secondaryLabel, ':hover': colors.label },
    fontSize: text.footnoteSize,
    lineHeight: text.footnoteLeading,
    cursor: 'pointer',
    fontVariantNumeric: 'tabular-nums',
  },
  workChevron: {
    opacity: { default: 0.45, ':hover': 1 },
    transitionProperty: 'transform, opacity',
    transitionDuration: '120ms',
  },
  workChevronOpen: {
    transform: 'rotate(90deg)',
    opacity: 1,
  },
  workTraceBox: {
    display: 'flex',
    flexDirection: 'column',
    gap: space[1.5],
    paddingInlineStart: space[3],
    borderInlineStartWidth: '1.5px',
    borderInlineStartStyle: 'solid',
    borderInlineStartColor: colors.separator,
    color: colors.secondaryLabel,
    fontSize: text.footnoteSize,
    lineHeight: text.footnoteLeading,
    whiteSpace: 'pre-wrap',
    overflowWrap: 'anywhere',
  },
  bubbleRow: {
    position: 'relative',
    display: 'flex',
    alignItems: 'flex-end',
    gap: space[1.5],
    maxWidth: 'min(84%, 100%)',
    minWidth: 0,
  },
  bubbleRowUser: {
    alignSelf: 'flex-end',
    flexDirection: 'row-reverse',
  },
  bubbleRowAssistant: {
    alignSelf: 'flex-start',
  },
  userBubbleColumn: {
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'flex-end',
    gap: '4px',
    width: '100%',
    minWidth: 0,
  },
  assistantBubble: {
    display: 'flex',
    flexDirection: 'column',
    gap: space[1.5],
    minWidth: 0,
    maxWidth: '100%',
    paddingInline: space[3],
    paddingBlock: space[2],
    borderRadius: radius.large,
    backgroundColor: colors.secondaryBackground,
    color: colors.label,
    fontSize: text.bodySize,
    lineHeight: text.bodyLeading,
    whiteSpace: 'pre-wrap',
    wordBreak: 'break-word',
    overflowWrap: 'anywhere',
  },
  userBubble: {
    display: 'flex',
    flexDirection: 'column',
    gap: space[1.5],
    minWidth: 0,
    maxWidth: '100%',
    paddingInline: space[3],
    paddingBlock: space[2],
    borderRadius: radius.large,
    backgroundColor: colors.wellBackground,
    color: colors.label,
    fontSize: text.bodySize,
    lineHeight: text.bodyLeading,
    whiteSpace: 'pre-wrap',
    wordBreak: 'break-word',
    overflowWrap: 'anywhere',
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: 'transparent',
  },
  userBubbleQueued: {
    borderStyle: 'dashed',
    borderColor: `color-mix(in oklab, ${colors.accent} 55%, ${colors.separator})`,
    backgroundColor: `color-mix(in oklab, ${colors.wellBackground} 40%, transparent)`,
  },
  userBubbleHolding: {
    borderStyle: 'dashed',
    borderColor: colors.accent,
    backgroundColor: 'transparent',
  },
  quoteBar: {
    display: 'flex',
    alignItems: 'center',
    gap: space[1.5],
    paddingInlineStart: space[2],
    borderInlineStartWidth: '2px',
    borderInlineStartStyle: 'solid',
    borderInlineStartColor: colors.accent,
    color: colors.secondaryLabel,
    fontSize: text.footnoteSize,
    lineHeight: text.footnoteLeading,
    overflow: 'hidden',
    minWidth: 0,
  },
  quoteText: {
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    whiteSpace: 'nowrap',
    minWidth: 0,
  },
  hoverAction: {
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    width: '24px',
    height: '24px',
    borderWidth: 0,
    borderRadius: radius.small,
    backgroundColor: { default: 'transparent', ':hover': colors.hoverFill },
    color: { default: colors.tertiaryLabel, ':hover': colors.label },
    opacity: { default: 0, ':focus-visible': 1 },
    pointerEvents: { default: 'none', ':focus-visible': 'auto' },
    cursor: 'pointer',
    flexShrink: 0,
    transitionProperty: 'opacity, background-color, color',
    transitionDuration: '120ms',
  },
  hoverActionVisible: {
    opacity: 1,
    pointerEvents: 'auto',
  },
  flushButton: {
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    width: '22px',
    height: '22px',
    borderWidth: 0,
    borderRadius: radius.full,
    backgroundColor: colors.accent,
    color: colors.onAccent,
    cursor: 'pointer',
    flexShrink: 0,
  },
  queuedClock: {
    color: colors.tertiaryLabel,
    flexShrink: 0,
    display: 'inline-flex',
    alignItems: 'center',
  },
  reactionRow: {
    display: 'flex',
    flexWrap: 'wrap',
    gap: space[1],
    marginTop: '-2px',
  },
  reactionRowUser: {
    justifyContent: 'flex-end',
  },
  reactionPill: {
    display: 'inline-flex',
    alignItems: 'center',
    height: '20px',
    paddingInline: '6px',
    borderRadius: radius.full,
    backgroundColor: colors.elevatedBackground,
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: colors.separator,
    fontSize: text.footnoteSize,
    lineHeight: 1,
  },
  fallbackText: {
    fontSize: text.bodySize,
    lineHeight: text.bodyLeading,
    color: colors.label,
    whiteSpace: 'pre-wrap',
    wordBreak: 'break-word',
    overflowWrap: 'anywhere',
    minWidth: 0,
  },
  cardSlotWrap: {
    display: 'flex',
    alignItems: 'center',
    width: '100%',
    minWidth: 0,
  },
  cardSlotBody: {
    flex: '1 1 0',
    minWidth: 0,
  },
});

export interface PaAssistantTurnViewProps {
  items: readonly MessageContent[] | undefined;
  isStreaming?: boolean;
  durationSeconds?: number;
  quoteLookup?: ReadonlyMap<string, { from: PaReplyTo['from']; quote: string }>;
  onReplyTo?: (target: PaReplyTo) => void;
  /** Optional rendered single-row `CreatedSessionOperationCard` children for cross-dir dispatches. */
  sessionCards?: readonly {
    id: string;
    sessionId?: string;
    title: string;
    element: ReactNode;
  }[];
}

function PaAssistantBubbleItem({
  say,
  part,
  partIdx,
  resolvedQuote,
  onReplyTo,
}: {
  say: PaSayPayload;
  part: string;
  partIdx: number;
  resolvedQuote?: { from: PaReplyTo['from']; quote: string };
  onReplyTo?: (target: PaReplyTo) => void;
}) {
  const [hovered, setHovered] = useState(false);
  return (
    <div
      data-testid="pa-say-bubble"
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      {...stylex.props(styles.bubbleRow, styles.bubbleRowAssistant)}
    >
      <div {...stylex.props(styles.assistantBubble)}>
        {partIdx === 0 && resolvedQuote ? (
          <div {...stylex.props(styles.quoteBar)}>
            <span {...stylex.props(styles.quoteText)}>{resolvedQuote.quote}</span>
          </div>
        ) : null}
        <span>{part}</span>
      </div>
      {onReplyTo ? (
        <button
          type="button"
          aria-label="引用回复"
          data-testid={`pa-reply-btn-${say.spokeId}-${partIdx}`}
          onClick={() =>
            onReplyTo({
              targetId: say.spokeId,
              from: 'pa',
              quote: part.slice(0, 140),
            })
          }
          {...stylex.props(styles.hoverAction, hovered && styles.hoverActionVisible)}
        >
          <CornerUpLeft size={13} />
        </button>
      ) : null}
    </div>
  );
}

/**
 * Native Hebi8 PA assistant turn view:
 * - When `>= 1` `lody_pa_say` calls exist: folds thought/tool/raw text into a borderless
 *   single-line toggle (`思考中` / `工作了 Xs`) and renders `parts` as compact bubbles with
 *   optional 2px quote bars, hover-only `<CornerUpLeft />`, and emoji reaction pills.
 * - When `0` `lody_pa_say` calls exist: falls back to plain main-rail visible text.
 */
export function PaAssistantTurnView({
  items,
  isStreaming = false,
  durationSeconds,
  quoteLookup,
  onReplyTo,
  sessionCards,
}: PaAssistantTurnViewProps) {
  const [workOpen, setWorkOpen] = useState(false);
  const paSays = extractPaSaysFromHistoryItems(items);

  if (paSays.length === 0) {
    const visibleText = extractPaVisibleAssistantText(items);
    if (!visibleText && (!sessionCards || sessionCards.length === 0)) return null;
    return (
      <div data-testid="pa-assistant-fallback" {...stylex.props(styles.turnStack)}>
        {visibleText ? <div {...stylex.props(styles.fallbackText)}>{visibleText}</div> : null}
        {sessionCards?.map((card) => (
          <div key={card.id} {...stylex.props(styles.cardSlotWrap)}>
            <div {...stylex.props(styles.cardSlotBody)}>{card.element}</div>
          </div>
        ))}
      </div>
    );
  }

  const foldedTraces: string[] = [];
  for (const item of items ?? []) {
    if (item.type === 'thought' && item.text.trim()) {
      foldedTraces.push(item.text.trim());
    } else if (item.type === 'tool_call') {
      const title = item.title?.trim() || item.kind || 'tool';
      if (!title.includes('lody_pa_say')) {
        foldedTraces.push(`⚙ ${title}`);
      }
    } else if (item.type === 'text' && item.text.trim()) {
      foldedTraces.push(item.text.trim());
    }
  }

  const workLabel = isStreaming
    ? '思考中'
    : durationSeconds !== undefined && durationSeconds >= 1
      ? `工作了 ${Math.round(durationSeconds)}s`
      : '工作了 1s';

  return (
    <div data-testid="pa-assistant-turn" {...stylex.props(styles.turnStack)}>
      {foldedTraces.length > 0 || isStreaming ? (
        <div>
          <button
            type="button"
            data-testid="pa-work-toggle"
            aria-expanded={workOpen}
            onClick={() => setWorkOpen((prev) => !prev)}
            {...stylex.props(styles.workToggle)}
          >
            <span>{workLabel}</span>
            <ChevronRight
              size={12}
              aria-hidden
              {...stylex.props(styles.workChevron, workOpen && styles.workChevronOpen)}
            />
          </button>
          {workOpen && foldedTraces.length > 0 ? (
            <div data-testid="pa-work-trace" {...stylex.props(styles.workTraceBox)}>
              {foldedTraces.map((trace, idx) => (
                <div key={idx}>{trace}</div>
              ))}
            </div>
          ) : null}
        </div>
      ) : null}

      {paSays.flatMap((say) => {
        const resolvedQuote = say.replyTo ? quoteLookup?.get(say.replyTo) : undefined;
        return say.parts.map((part, partIdx) => (
          <PaAssistantBubbleItem
            key={`${say.spokeId}-${partIdx}`}
            say={say}
            part={part}
            partIdx={partIdx}
            resolvedQuote={resolvedQuote}
            onReplyTo={onReplyTo}
          />
        ));
      })}

      {sessionCards?.map((card) => (
        <div key={card.id} {...stylex.props(styles.cardSlotWrap)}>
          <div {...stylex.props(styles.cardSlotBody)}>{card.element}</div>
        </div>
      ))}
    </div>
  );
}

export interface PaUserBubbleViewProps {
  turnId: string;
  text: string;
  paDelivery?: PaDeliveryState;
  paReplyTo?: PaReplyTo;
  reactions?: readonly string[];
  onReplyTo?: (target: PaReplyTo) => void;
  onFlushHold?: () => void;
}

/**
 * Native Hebi8 PA user bubble with delivery-state micro-cues:
 * - `queued_mid_round`: dashed border + 12px `<Clock3 />`
 * - `holding`: accent dashed border + clickable `<ArrowUp />` immediate flush
 * - Hover-only `<CornerUpLeft />` reply quote trigger
 * - Quiet emoji reaction pills attached when PA reacted to this turn
 */
export function PaUserBubbleView({
  turnId,
  text: body,
  paDelivery,
  paReplyTo,
  reactions,
  onReplyTo,
  onFlushHold,
}: PaUserBubbleViewProps) {
  const [hovered, setHovered] = useState(false);
  const isQueued = paDelivery === 'queued_mid_round';
  const isHolding = paDelivery === 'holding';

  return (
    <div {...stylex.props(styles.userBubbleColumn)}>
      <div
        data-testid={`pa-user-bubble-${turnId}`}
        data-pa-delivery={paDelivery ?? 'delivered'}
        onMouseEnter={() => setHovered(true)}
        onMouseLeave={() => setHovered(false)}
        {...stylex.props(styles.bubbleRow, styles.bubbleRowUser)}
      >
        <div
          {...stylex.props(
            styles.userBubble,
            isQueued && styles.userBubbleQueued,
            isHolding && styles.userBubbleHolding
          )}
        >
          {paReplyTo ? (
            <div {...stylex.props(styles.quoteBar)}>
              {paReplyTo.from === 'session_card' ? <Terminal size={11} aria-hidden /> : null}
              <span {...stylex.props(styles.quoteText)}>{paReplyTo.quote}</span>
            </div>
          ) : null}
          <span>{body}</span>
        </div>

        {isHolding && onFlushHold ? (
          <button
            type="button"
            aria-label="立即发送"
            data-testid={`pa-flush-hold-${turnId}`}
            onClick={onFlushHold}
            {...stylex.props(styles.flushButton)}
          >
            <ArrowUp size={12} />
          </button>
        ) : isQueued ? (
          <span
            aria-label="排队中"
            data-testid={`pa-queued-clock-${turnId}`}
            {...stylex.props(styles.queuedClock)}
          >
            <Clock3 size={12} />
          </span>
        ) : onReplyTo ? (
          <button
            type="button"
            aria-label="引用消息"
            onClick={() =>
              onReplyTo({
                targetId: turnId,
                from: 'user',
                quote: body.slice(0, 140),
              })
            }
            {...stylex.props(styles.hoverAction, hovered && styles.hoverActionVisible)}
          >
            <CornerUpLeft size={13} />
          </button>
        ) : null}
      </div>

      {reactions && reactions.length > 0 ? (
        <div
          data-testid={`pa-reactions-${turnId}`}
          {...stylex.props(styles.reactionRow, styles.reactionRowUser)}
        >
          {reactions.map((emoji, idx) => (
            <span key={`${emoji}-${idx}`} {...stylex.props(styles.reactionPill)}>
              {emoji}
            </span>
          ))}
        </div>
      ) : null}
    </div>
  );
}
