import * as stylex from '@stylexjs/stylex';
import { colors, shadow } from '@lody/ui/tokens/colors.stylex';
import { radius, space, text, z } from '@lody/ui/tokens/scales.stylex';
import {
  ArrowUp,
  Check,
  ChevronRight,
  Clock3,
  Copy,
  CornerUpLeft,
  SmilePlus,
  Terminal,
} from 'lucide-react';
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import {
  HEBI8_PA_DEFAULT_QUICK_REACTIONS,
  HEBI8_PA_TITLE,
  extractPaSaysFromHistoryItems,
  extractPaVisibleAssistantText,
  isPaSayToolCall,
  type MessageContent,
  type PaDeliveryState,
  type PaMessageStyle,
  type PaReplyTo,
  type PaSayPayload,
} from '@lody/shared';
import { MarkdownRenderer } from '@/components/ai-gui/markdown-renderer';
import { conversation } from '@/components/ai-gui/conversation.tokens.stylex';
import { writeTextToClipboard } from '@/lib/clipboard';
import { formatConversationTimestamp } from '@/lib/format-conversation-timestamp';
import { PaAvatar } from './pa-avatar';
import { usePaConversationContext } from './pa-context';

const styles = stylex.create({
  turnStack: {
    display: 'flex',
    flexDirection: 'column',
    gap: '6px',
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
    gap: '6px',
    marginTop: '6px',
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
  lodyAssistantItem: {
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'flex-start',
    gap: '4px',
    width: '100%',
    minWidth: 0,
  },
  lodyAssistantBlock: {
    display: 'flex',
    flexDirection: 'column',
    gap: space[1.5],
    width: '100%',
    minWidth: 0,
    color: conversation.reading,
    fontSize: text.bodySize,
    lineHeight: text.bodyLeading,
  },
  lodyMetaRow: {
    display: 'flex',
    alignItems: 'center',
    gap: space[1.5],
    minHeight: '22px',
  },
  lodyMetaRowUser: {
    justifyContent: 'flex-end',
  },
  timestampText: {
    fontSize: text.captionSize,
    lineHeight: text.captionLeading,
    color: colors.tertiaryLabel,
    fontVariantNumeric: 'tabular-nums',
    whiteSpace: 'nowrap',
    userSelect: 'none',
  },
  tgRow: {
    display: 'flex',
    alignItems: 'flex-end',
    gap: space[2],
    width: '100%',
    minWidth: 0,
  },
  tgRowUser: {
    flexDirection: 'row-reverse',
  },
  tgAvatarSlot: {
    width: '28px',
    flexShrink: 0,
    display: 'flex',
    alignItems: 'flex-end',
    justifyContent: 'center',
  },
  tgBubbleColumn: {
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'flex-start',
    gap: '4px',
    maxWidth: 'min(82%, 100%)',
    minWidth: 0,
  },
  tgBubbleColumnUser: {
    alignItems: 'flex-end',
  },
  bubbleActionLine: {
    position: 'relative',
    display: 'flex',
    alignItems: 'flex-end',
    gap: space[1.5],
    maxWidth: '100%',
    minWidth: 0,
  },
  bubbleActionLineUser: {
    flexDirection: 'row-reverse',
  },
  userBubbleColumn: {
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'flex-end',
    gap: '4px',
    width: '100%',
    minWidth: 0,
  },
  lodyUserRow: {
    position: 'relative',
    display: 'flex',
    alignItems: 'flex-end',
    flexDirection: 'row-reverse',
    gap: space[1.5],
    maxWidth: 'min(84%, 100%)',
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
    backgroundColor: conversation.bubbleFill,
    color: conversation.reading,
    fontSize: text.bodySize,
    lineHeight: text.bodyLeading,
    overflowWrap: 'anywhere',
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: 'transparent',
  },
  userBubbleTg: {
    backgroundColor: colors.wellBackground,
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
  bubbleFooterInline: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'flex-end',
    gap: '4px',
    marginTop: '-2px',
  },
  markdownBody: {
    minWidth: 0,
    maxWidth: '100%',
    overflowWrap: 'anywhere',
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
    maxWidth: '100%',
  },
  quoteText: {
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    whiteSpace: 'nowrap',
    minWidth: 0,
  },
  actionCluster: {
    position: 'relative',
    display: 'inline-flex',
    alignItems: 'center',
    gap: '2px',
    opacity: { default: 0, ':focus-within': 1 },
    pointerEvents: { default: 'none', ':focus-within': 'auto' },
    transitionProperty: 'opacity',
    transitionDuration: '120ms',
    flexShrink: 0,
  },
  actionClusterVisible: {
    opacity: 1,
    pointerEvents: 'auto',
  },
  hoverAction: {
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    width: '22px',
    height: '22px',
    padding: 0,
    borderWidth: 0,
    borderRadius: radius.small,
    backgroundColor: { default: 'transparent', ':hover': colors.hoverFill },
    color: { default: colors.tertiaryLabel, ':hover': colors.label },
    cursor: 'pointer',
    flexShrink: 0,
    transitionProperty: 'background-color, color',
    transitionDuration: '120ms',
  },
  hoverActionActive: {
    color: colors.accent,
    backgroundColor: colors.hoverFill,
  },
  reactionPicker: {
    position: 'absolute',
    bottom: 'calc(100% + 4px)',
    insetInlineStart: 0,
    zIndex: z.popover,
    display: 'inline-flex',
    alignItems: 'center',
    gap: '2px',
    paddingInline: space[1.5],
    paddingBlock: '3px',
    borderRadius: radius.full,
    backgroundColor: colors.elevatedBackground,
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: colors.separator,
    boxShadow: shadow.popover,
    whiteSpace: 'nowrap',
  },
  reactionPickerBtn: {
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    width: '26px',
    height: '26px',
    padding: 0,
    borderWidth: 0,
    borderRadius: radius.full,
    backgroundColor: { default: 'transparent', ':hover': colors.hoverFill },
    fontSize: '14px',
    lineHeight: 1,
    cursor: 'pointer',
  },
  reactionPickerBtnActive: {
    backgroundColor: colors.selectedFill,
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
    color: colors.label,
  },
  reactionPillButton: {
    cursor: 'pointer',
    borderColor: { default: colors.separator, ':hover': colors.accent },
    backgroundColor: { default: colors.elevatedBackground, ':hover': colors.hoverFill },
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

function formatPaTimestamp(value: string | number | undefined): string {
  if (value === undefined || value === '') return '';
  return formatConversationTimestamp(value);
}

function useCopyMicroFeedback(textToCopy: string) {
  const [copied, setCopied] = useState(false);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    return () => {
      if (timerRef.current) clearTimeout(timerRef.current);
    };
  }, []);
  const copy = useCallback(() => {
    void writeTextToClipboard(textToCopy);
    setCopied(true);
    if (timerRef.current) clearTimeout(timerRef.current);
    timerRef.current = setTimeout(() => setCopied(false), 1500);
  }, [textToCopy]);
  return { copied, copy };
}

function PaAssistantActionBar({
  targetId,
  copyText,
  visible,
  quickReactions,
  activeReactions,
  onReply,
  onToggleReaction,
  onPickerOpenChange,
}: {
  targetId: string;
  copyText: string;
  visible: boolean;
  quickReactions: readonly string[];
  activeReactions: readonly string[];
  onReply?: () => void;
  onToggleReaction?: (emoji: string, active: boolean) => void;
  onPickerOpenChange?: (open: boolean) => void;
}) {
  const [pickerOpen, setPickerOpen] = useState(false);
  const { copied, copy } = useCopyMicroFeedback(copyText);

  const updatePicker = useCallback(
    (next: boolean) => {
      setPickerOpen(next);
      onPickerOpenChange?.(next);
    },
    [onPickerOpenChange]
  );

  useEffect(() => {
    if (!pickerOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        updatePicker(false);
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [pickerOpen, updatePicker]);

  return (
    <div
      {...stylex.props(
        styles.actionCluster,
        (visible || pickerOpen) && styles.actionClusterVisible
      )}
    >
      {onToggleReaction ? (
        <>
          <button
            type="button"
            aria-label="添加表情回应"
            aria-expanded={pickerOpen}
            data-testid={`pa-react-trigger-${targetId}`}
            onClick={() => updatePicker(!pickerOpen)}
            {...stylex.props(styles.hoverAction, pickerOpen && styles.hoverActionActive)}
          >
            <SmilePlus size={13} />
          </button>
          {pickerOpen ? (
            <div
              role="toolbar"
              aria-label="快捷表情回应"
              data-testid={`pa-reaction-picker-${targetId}`}
              {...stylex.props(styles.reactionPicker)}
            >
              {quickReactions.map((emoji) => {
                const isActive = activeReactions.includes(emoji);
                return (
                  <button
                    key={emoji}
                    type="button"
                    aria-pressed={isActive}
                    aria-label={`回应 ${emoji}`}
                    data-testid={`pa-reaction-option-${targetId}-${emoji}`}
                    onClick={() => {
                      onToggleReaction(emoji, !isActive);
                      updatePicker(false);
                    }}
                    {...stylex.props(
                      styles.reactionPickerBtn,
                      isActive && styles.reactionPickerBtnActive
                    )}
                  >
                    {emoji}
                  </button>
                );
              })}
            </div>
          ) : null}
        </>
      ) : null}
      {onReply ? (
        <button
          type="button"
          aria-label="引用回复"
          data-testid={`pa-reply-btn-${targetId}`}
          onClick={onReply}
          {...stylex.props(styles.hoverAction)}
        >
          <CornerUpLeft size={13} />
        </button>
      ) : null}
      <button
        type="button"
        aria-label={copied ? '已复制' : '复制正文'}
        data-testid={`pa-copy-btn-${targetId}`}
        onClick={copy}
        {...stylex.props(styles.hoverAction)}
      >
        {copied ? <Check size={13} /> : <Copy size={13} />}
      </button>
    </div>
  );
}

export interface PaAssistantTurnViewProps {
  turnId?: string;
  items: readonly MessageContent[] | undefined;
  messageTimestamp?: string;
  timestamp?: string;
  isStreaming?: boolean;
  durationSeconds?: number;
  messageStyle?: PaMessageStyle;
  displayName?: string;
  avatar?: string;
  quickReactions?: readonly string[];
  quoteLookup?: ReadonlyMap<string, { from: PaReplyTo['from']; quote: string }>;
  userReactionsByTargetId?: ReadonlyMap<string, string[]>;
  onReplyTo?: (target: PaReplyTo) => void;
  onToggleReaction?: (input: {
    turnId: string;
    targetId: string;
    quote: string;
    emoji: string;
    active: boolean;
  }) => void;
  /** Optional rendered single-row `CreatedSessionOperationCard` children for cross-dir dispatches. */
  sessionCards?: readonly {
    id: string;
    sessionId?: string;
    title: string;
    element: ReactNode;
  }[];
}

function PaAssistantSegmentItem({
  turnId,
  targetId,
  replyButtonTestId,
  body,
  timestampLabel,
  resolvedQuote,
  messageStyle,
  showAvatar,
  displayName,
  avatar,
  quickReactions,
  reactions,
  isStreaming,
  onReplyTo,
  onToggleReaction,
}: {
  turnId: string;
  targetId: string;
  replyButtonTestId: string;
  body: string;
  timestampLabel: string;
  resolvedQuote?: { from: PaReplyTo['from']; quote: string };
  messageStyle: PaMessageStyle;
  showAvatar: boolean;
  displayName: string;
  avatar: string;
  quickReactions: readonly string[];
  reactions: readonly string[];
  isStreaming: boolean;
  onReplyTo?: (target: PaReplyTo) => void;
  onToggleReaction?: (input: {
    turnId: string;
    targetId: string;
    quote: string;
    emoji: string;
    active: boolean;
  }) => void;
}) {
  const [hovered, setHovered] = useState(false);
  const [pickerOpen, setPickerOpen] = useState(false);
  const quoteText = body.slice(0, 140);
  const handleReply = onReplyTo
    ? () =>
        onReplyTo({
          targetId,
          from: 'pa',
          quote: quoteText,
        })
    : undefined;
  const handleToggleReaction = onToggleReaction
    ? (emoji: string, active: boolean) =>
        onToggleReaction({
          turnId,
          targetId,
          quote: quoteText,
          emoji,
          active,
        })
    : undefined;

  const reactionPills =
    reactions.length > 0 ? (
      <div data-testid={`pa-reactions-${targetId}`} {...stylex.props(styles.reactionRow)}>
        {reactions.map((emoji) =>
          handleToggleReaction ? (
            <button
              key={emoji}
              type="button"
              aria-pressed="true"
              aria-label={`取消 ${emoji}`}
              data-testid={`pa-reaction-pill-${targetId}-${emoji}`}
              onClick={() => handleToggleReaction(emoji, false)}
              {...stylex.props(styles.reactionPill, styles.reactionPillButton)}
            >
              {emoji}
            </button>
          ) : (
            <span key={emoji} {...stylex.props(styles.reactionPill)}>
              {emoji}
            </span>
          )
        )}
      </div>
    ) : null;

  if (messageStyle === 'telegram') {
    return (
      <div
        data-testid="pa-say-bubble"
        data-pa-style="telegram"
        onMouseEnter={() => setHovered(true)}
        onMouseLeave={() => setHovered(false)}
        {...stylex.props(styles.tgRow)}
      >
        <div {...stylex.props(styles.tgAvatarSlot)}>
          {showAvatar ? <PaAvatar kind="pa" avatar={avatar} name={displayName} size="md" /> : null}
        </div>
        <div {...stylex.props(styles.tgBubbleColumn)}>
          <div {...stylex.props(styles.bubbleActionLine)}>
            <div {...stylex.props(styles.assistantBubble)}>
              {resolvedQuote ? (
                <div {...stylex.props(styles.quoteBar)}>
                  <span {...stylex.props(styles.quoteText)}>{resolvedQuote.quote}</span>
                </div>
              ) : null}
              <div {...stylex.props(styles.markdownBody)}>
                <MarkdownRenderer text={body} compact flush isStreaming={isStreaming} />
              </div>
              {timestampLabel ? (
                <div {...stylex.props(styles.bubbleFooterInline)}>
                  <span data-testid="pa-bubble-timestamp" {...stylex.props(styles.timestampText)}>
                    {timestampLabel}
                  </span>
                </div>
              ) : null}
            </div>
            <PaAssistantActionBar
              targetId={replyButtonTestId}
              copyText={body}
              visible={hovered || pickerOpen}
              quickReactions={quickReactions}
              activeReactions={reactions}
              onReply={handleReply}
              onToggleReaction={handleToggleReaction}
              onPickerOpenChange={setPickerOpen}
            />
          </div>
          {reactionPills}
        </div>
      </div>
    );
  }

  return (
    <div
      data-testid="pa-say-bubble"
      data-pa-style="lody"
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      {...stylex.props(styles.lodyAssistantItem)}
    >
      <div {...stylex.props(styles.lodyAssistantBlock)}>
        {resolvedQuote ? (
          <div {...stylex.props(styles.quoteBar)}>
            <span {...stylex.props(styles.quoteText)}>{resolvedQuote.quote}</span>
          </div>
        ) : null}
        <div {...stylex.props(styles.markdownBody)}>
          <MarkdownRenderer text={body} compact flush isStreaming={isStreaming} />
        </div>
      </div>
      <div {...stylex.props(styles.lodyMetaRow)}>
        {timestampLabel ? (
          <span data-testid="pa-bubble-timestamp" {...stylex.props(styles.timestampText)}>
            {timestampLabel}
          </span>
        ) : null}
        <PaAssistantActionBar
          targetId={replyButtonTestId}
          copyText={body}
          visible={hovered || pickerOpen}
          quickReactions={quickReactions}
          activeReactions={reactions}
          onReply={handleReply}
          onToggleReaction={handleToggleReaction}
          onPickerOpenChange={setPickerOpen}
        />
      </div>
      {reactionPills}
    </div>
  );
}

export function PaAssistantTurnView({
  turnId = 'pa-assistant',
  items,
  messageTimestamp,
  timestamp,
  isStreaming = false,
  durationSeconds,
  messageStyle: messageStyleProp,
  displayName: displayNameProp,
  avatar: avatarProp,
  quickReactions: quickReactionsProp,
  quoteLookup: quoteLookupProp,
  userReactionsByTargetId: userReactionsByTargetIdProp,
  onReplyTo: onReplyToProp,
  onToggleReaction: onToggleReactionProp,
  sessionCards,
}: PaAssistantTurnViewProps) {
  const paContext = usePaConversationContext();
  const effectiveTimestamp = messageTimestamp ?? timestamp;
  const messageStyle: PaMessageStyle = messageStyleProp ?? paContext?.messageStyle ?? 'lody';
  const displayName = displayNameProp ?? paContext?.displayName ?? HEBI8_PA_TITLE;
  const avatar = avatarProp ?? paContext?.avatar ?? '';
  const quickReactions =
    quickReactionsProp ?? paContext?.quickReactions ?? HEBI8_PA_DEFAULT_QUICK_REACTIONS;
  const quoteLookup = quoteLookupProp ?? paContext?.quoteLookupByTargetId;
  const userReactionsByTargetId = userReactionsByTargetIdProp ?? paContext?.userReactionsByTargetId;
  const onReplyTo = onReplyToProp ?? paContext?.onReplyTo;
  const onToggleReaction = onToggleReactionProp ?? paContext?.onToggleReaction;
  const [workOpen, setWorkOpen] = useState(false);
  const paSays = extractPaSaysFromHistoryItems(items);

  const foldedTraces: string[] = [];
  for (const item of items ?? []) {
    if (item.type === 'thought' && item.text.trim()) {
      foldedTraces.push(item.text.trim());
    } else if (item.type === 'tool_call') {
      if (!isPaSayToolCall(item)) {
        const title = item.title?.trim() || item.toolName || item.kind || 'tool';
        foldedTraces.push(`⚙ ${title}`);
      }
    } else if (paSays.length > 0 && item.type === 'text' && item.text.trim()) {
      foldedTraces.push(item.text.trim());
    }
  }

  const workLabel = isStreaming
    ? '思考中'
    : durationSeconds !== undefined && durationSeconds >= 1
      ? `工作了 ${Math.round(durationSeconds)}s`
      : '工作了 1s';

  if (paSays.length === 0) {
    const visibleText = extractPaVisibleAssistantText(items);
    const hasCards = Boolean(sessionCards && sessionCards.length > 0);
    if (!visibleText && !hasCards && !isStreaming) return null;
    const fallbackTimestamp = formatPaTimestamp(effectiveTimestamp);
    const fallbackReactions = userReactionsByTargetId?.get(turnId) ?? [];
    return (
      <div
        data-testid="pa-assistant-turn"
        data-pa-style={messageStyle}
        {...stylex.props(styles.turnStack)}
      >
        {isStreaming || foldedTraces.length > 0 ? (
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
        {visibleText ? (
          <div data-testid="pa-assistant-fallback">
            <PaAssistantSegmentItem
              turnId={turnId}
              targetId={turnId}
              replyButtonTestId={turnId}
              body={visibleText}
              timestampLabel={fallbackTimestamp}
              messageStyle={messageStyle}
              showAvatar={true}
              displayName={displayName}
              avatar={avatar}
              quickReactions={quickReactions}
              reactions={fallbackReactions}
              isStreaming={isStreaming}
              onReplyTo={onReplyTo}
              onToggleReaction={onToggleReaction}
            />
          </div>
        ) : null}
        {sessionCards?.map((card) => (
          <div key={card.id} {...stylex.props(styles.cardSlotWrap)}>
            <div {...stylex.props(styles.cardSlotBody)}>{card.element}</div>
          </div>
        ))}
      </div>
    );
  }

  const flattenedSegments: Array<{
    say: PaSayPayload;
    part: string;
    partIdx: number;
    resolvedQuote?: { from: PaReplyTo['from']; quote: string };
    timestampLabel: string;
  }> = [];
  for (const say of paSays) {
    const resolvedQuote = say.replyTo ? quoteLookup?.get(say.replyTo) : undefined;
    const tsLabel = formatPaTimestamp(say.timestamp ?? effectiveTimestamp);
    say.parts.forEach((part, partIdx) => {
      flattenedSegments.push({
        say,
        part,
        partIdx,
        resolvedQuote: partIdx === 0 ? resolvedQuote : undefined,
        timestampLabel: tsLabel,
      });
    });
  }

  return (
    <div
      data-testid="pa-assistant-turn"
      data-pa-style={messageStyle}
      {...stylex.props(styles.turnStack)}
    >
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

      {flattenedSegments.map((segment, index) => {
        const isLastSegmentOfTurn = index === flattenedSegments.length - 1;
        const isLastPartOfSay = segment.partIdx === segment.say.parts.length - 1;
        const segmentReactions = isLastPartOfSay
          ? (userReactionsByTargetId?.get(segment.say.spokeId) ?? [])
          : [];
        return (
          <PaAssistantSegmentItem
            key={`${segment.say.spokeId}-${segment.partIdx}`}
            turnId={turnId}
            targetId={segment.say.spokeId}
            replyButtonTestId={`${segment.say.spokeId}-${segment.partIdx}`}
            body={segment.part}
            timestampLabel={segment.timestampLabel}
            resolvedQuote={segment.resolvedQuote}
            messageStyle={messageStyle}
            showAvatar={isLastSegmentOfTurn}
            displayName={displayName}
            avatar={avatar}
            quickReactions={quickReactions}
            reactions={segmentReactions}
            isStreaming={isStreaming && isLastSegmentOfTurn}
            onReplyTo={onReplyTo}
            onToggleReaction={onToggleReaction}
          />
        );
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
  timestamp?: string;
  paDelivery?: PaDeliveryState;
  paReplyTo?: PaReplyTo;
  reactions?: readonly string[];
  messageStyle?: PaMessageStyle;
  showAvatar?: boolean;
  nextSameRole?: boolean;
  userName?: string | null;
  userAvatar?: string | null;
  onReplyTo?: (target: PaReplyTo) => void;
  onFlushHold?: () => void;
}

export function PaUserBubbleView({
  turnId,
  text: body,
  timestamp,
  paDelivery,
  paReplyTo,
  reactions: reactionsProp,
  messageStyle: messageStyleProp,
  showAvatar: showAvatarProp,
  nextSameRole = false,
  userName: userNameProp,
  userAvatar: userAvatarProp,
  onReplyTo: onReplyToProp,
  onFlushHold: onFlushHoldProp,
}: PaUserBubbleViewProps) {
  const paContext = usePaConversationContext();
  const messageStyle: PaMessageStyle = messageStyleProp ?? paContext?.messageStyle ?? 'lody';
  const showAvatar = showAvatarProp ?? !nextSameRole;
  const userName = userNameProp !== undefined ? userNameProp : paContext?.userProfile?.name;
  const userAvatar = userAvatarProp !== undefined ? userAvatarProp : paContext?.userProfile?.image;
  const reactions = reactionsProp ?? paContext?.reactionsByTargetId.get(turnId);
  const onReplyTo = onReplyToProp ?? paContext?.onReplyTo;
  const onFlushHold = onFlushHoldProp ?? paContext?.onFlushHold;
  const [hovered, setHovered] = useState(false);
  const { copied, copy } = useCopyMicroFeedback(body);
  const isQueued = paDelivery === 'queued_mid_round';
  const isHolding = paDelivery === 'holding';
  const timestampLabel = formatPaTimestamp(timestamp);

  const deliveryAction =
    isHolding && onFlushHold ? (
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
    ) : null;

  const hoverActions = (
    <div {...stylex.props(styles.actionCluster, hovered && styles.actionClusterVisible)}>
      {onReplyTo ? (
        <button
          type="button"
          aria-label="引用消息"
          data-testid={`pa-reply-btn-${turnId}`}
          onClick={() =>
            onReplyTo({
              targetId: turnId,
              from: 'user',
              quote: body.slice(0, 140),
            })
          }
          {...stylex.props(styles.hoverAction)}
        >
          <CornerUpLeft size={13} />
        </button>
      ) : null}
      <button
        type="button"
        aria-label={copied ? '已复制' : '复制正文'}
        data-testid={`pa-copy-btn-${turnId}`}
        onClick={copy}
        {...stylex.props(styles.hoverAction)}
      >
        {copied ? <Check size={13} /> : <Copy size={13} />}
      </button>
    </div>
  );

  const reactionPills =
    reactions && reactions.length > 0 ? (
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
    ) : null;

  if (messageStyle === 'telegram') {
    return (
      <div
        data-testid={`pa-user-bubble-${turnId}`}
        data-pa-delivery={paDelivery ?? 'delivered'}
        data-pa-style="telegram"
        onMouseEnter={() => setHovered(true)}
        onMouseLeave={() => setHovered(false)}
        {...stylex.props(styles.tgRow, styles.tgRowUser)}
      >
        <div {...stylex.props(styles.tgAvatarSlot)}>
          {showAvatar ? (
            <PaAvatar kind="user" avatar={userAvatar} name={userName} size="md" />
          ) : null}
        </div>
        <div {...stylex.props(styles.tgBubbleColumn, styles.tgBubbleColumnUser)}>
          <div {...stylex.props(styles.bubbleActionLine, styles.bubbleActionLineUser)}>
            <div
              {...stylex.props(
                styles.userBubble,
                styles.userBubbleTg,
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
              <div {...stylex.props(styles.markdownBody)}>
                <MarkdownRenderer text={body} compact flush />
              </div>
              {timestampLabel || deliveryAction ? (
                <div {...stylex.props(styles.bubbleFooterInline)}>
                  {timestampLabel ? (
                    <span data-testid="pa-user-timestamp" {...stylex.props(styles.timestampText)}>
                      {timestampLabel}
                    </span>
                  ) : null}
                  {deliveryAction}
                </div>
              ) : null}
            </div>
            {hoverActions}
          </div>
          {reactionPills}
        </div>
      </div>
    );
  }

  return (
    <div
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      {...stylex.props(styles.userBubbleColumn)}
    >
      <div
        data-testid={`pa-user-bubble-${turnId}`}
        data-pa-delivery={paDelivery ?? 'delivered'}
        data-pa-style="lody"
        {...stylex.props(styles.lodyUserRow)}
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
          <div {...stylex.props(styles.markdownBody)}>
            <MarkdownRenderer text={body} compact flush />
          </div>
        </div>
        {deliveryAction}
      </div>

      {timestampLabel || onReplyTo ? (
        <div {...stylex.props(styles.lodyMetaRow, styles.lodyMetaRowUser)}>
          {hoverActions}
          {timestampLabel ? (
            <span data-testid="pa-user-timestamp" {...stylex.props(styles.timestampText)}>
              {timestampLabel}
            </span>
          ) : null}
        </div>
      ) : null}

      {reactionPills}
    </div>
  );
}
