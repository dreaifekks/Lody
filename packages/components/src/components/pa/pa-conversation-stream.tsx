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
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { useAtomValue } from 'jotai';
import {
  HEBI8_PA_DEFAULT_QUICK_REACTIONS,
  HEBI8_PA_TITLE,
  extractDelegationCardsFromToolCall,
  formatPaStickerFallbackText,
  getPaSayStickerSyntheticPartIndex,
  getPaSayStickerTargetId,
  isPaNativeAssistantItem,
  isPaSayToolCall,
  paSayPartTargetId,
  parseAskUserQuestionPermissionMeta,
  resolvePaSayTimelineItems,
  type MessageContent,
  type PaChannel,
  type PaDelegationCardDescriptor,
  type PaDeliveryState,
  type PaMessageStyle,
  type PaReplyTo,
  type PaSayPayload,
  type PaStickerMeta,
  type SessionId,
} from '@lody/shared';
import {
  agentSurfaceKeyAtom,
  isSurfaceToolCall,
  type AgentSurfaceKey,
} from '@/components/agent-surfaces/agent-surface-context';
import { AgentSurfaceToolCall } from '@/components/agent-surfaces/agent-surface-tool-call';
import { AgentTextWidgets } from '@/components/agent-surfaces/agent-text-widgets';
import type { ConversationFontSize } from '@/atoms/settings';
import { CreatedSessionOperationCard } from '@/components/ai-gui/created-session-operation-card';
import { MarkdownRenderer } from '@/components/ai-gui/markdown-renderer';
import { OperationReplyCard } from '@/components/ai-gui/operation-reply-card';
import { useSessionLinkNavigator } from '@/components/ai-gui/session-link-context';
import { conversation } from '@/components/ai-gui/conversation.tokens.stylex';
import { writeTextToClipboard } from '@/lib/clipboard';
import { formatConversationTimestamp } from '@/lib/format-conversation-timestamp';
import type { SessionNavigationTarget } from '@/lib/session-navigation';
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
    color: colors.secondaryLabel,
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
    flexWrap: 'wrap',
    gap: '2px',
    width: 'max-content',
    maxWidth: 'min(264px, calc(100vw - 32px))',
    paddingInline: space[1.5],
    paddingBlock: '3px',
    borderRadius: radius.large,
    backgroundColor: colors.elevatedBackground,
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: colors.separator,
    boxShadow: shadow.popover,
  },
  reactionPickerAlignEnd: {
    insetInlineStart: 'auto',
    insetInlineEnd: 0,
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
    color: colors.secondaryLabel,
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
  nativeSurfaceSlot: {
    display: 'flex',
    flexDirection: 'column',
    width: '100%',
    minWidth: 0,
  },
  userAttachmentsSlot: {
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'flex-end',
    maxWidth: '100%',
    minWidth: 0,
  },
  userAttachmentsLodySlot: {
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'flex-end',
    maxWidth: 'min(84%, 100%)',
    minWidth: 0,
  },
  systemWakeWrap: {
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'center',
    gap: space[1.5],
    width: '100%',
    minWidth: 0,
    paddingBlock: '2px',
  },
  systemWakePill: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: '5px',
    maxWidth: 'min(100%, 420px)',
    height: '24px',
    paddingInline: '10px',
    borderRadius: radius.full,
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: colors.separator,
    backgroundColor: { default: colors.trayBackground, ':hover': colors.hoverFill },
    color: { default: colors.secondaryLabel, ':hover': colors.label },
    fontSize: text.captionSize,
    lineHeight: text.captionLeading,
    cursor: 'pointer',
    minWidth: 0,
  },
  systemWakePillText: {
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    whiteSpace: 'nowrap',
    minWidth: 0,
  },
  systemWakeChevron: {
    flexShrink: 0,
    opacity: 0.7,
    transitionProperty: 'transform',
    transitionDuration: '120ms',
  },
  systemWakeChevronOpen: {
    transform: 'rotate(90deg)',
  },
  systemWakePayload: {
    width: 'min(100%, 560px)',
    maxHeight: '240px',
    overflowY: 'auto',
    paddingInline: space[3],
    paddingBlock: space[2],
    borderRadius: radius.medium,
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: colors.separator,
    backgroundColor: colors.secondaryBackground,
    color: colors.secondaryLabel,
    fontSize: text.footnoteSize,
    lineHeight: text.footnoteLeading,
    whiteSpace: 'pre-wrap',
    overflowWrap: 'anywhere',
    textAlign: 'start',
  },
  systemWakePayloadMeta: {
    fontSize: text.captionSize,
    lineHeight: text.captionLeading,
    color: colors.tertiaryLabel,
    marginBottom: space[1],
    fontVariantNumeric: 'tabular-nums',
  },
  channelBadge: {
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    height: '15px',
    paddingInline: '5px',
    borderRadius: radius.mini,
    backgroundColor: `color-mix(in oklab, ${colors.accent} 14%, transparent)`,
    color: colors.accent,
    fontSize: '0.625em',
    fontWeight: 600,
    letterSpacing: '0.03em',
    lineHeight: 1,
    userSelect: 'none',
    flexShrink: 0,
  },
  stickerCard: {
    display: 'inline-flex',
    flexDirection: 'column',
    alignItems: 'center',
    gap: '4px',
    padding: space[2],
    borderRadius: radius.large,
    backgroundColor: colors.trayBackground,
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: colors.separator,
    maxWidth: '188px',
  },
  stickerImage: {
    width: '132px',
    height: '132px',
    objectFit: 'contain',
    display: 'block',
    userSelect: 'none',
  },
  stickerEmojiFallback: {
    fontSize: '2.75em',
    lineHeight: 1.1,
    paddingBlock: space[2],
    userSelect: 'none',
  },
  stickerMetaLabel: {
    fontSize: text.captionSize,
    lineHeight: text.captionLeading,
    color: colors.secondaryLabel,
    maxWidth: '172px',
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    whiteSpace: 'nowrap',
  },
});

const SAFE_STICKER_DATA_URL_RE = /^data:image\/(?:webp|png|jpeg|gif);base64,[A-Za-z0-9+/=]+$/;

export function isSafeStickerPreviewDataUrl(url?: string): boolean {
  return Boolean(url && SAFE_STICKER_DATA_URL_RE.test(url));
}

function stripInboundStickerEnvelopeFromText(rawText: string, hasSticker: boolean): string {
  return hasSticker ? rawText.replace(/^\s*\[Sticker [^\r\n\]]+\]\s*/u, '') : rawText;
}

export function PaStickerVisualCard({ sticker }: { sticker: PaStickerMeta }) {
  const kindLabel =
    sticker.kind === 'animated' ? '动态贴纸' : sticker.kind === 'video' ? '视频贴纸' : '';
  const metaLabel =
    [sticker.emoji?.trim(), sticker.setName?.trim(), kindLabel].filter(Boolean).join(' · ') ||
    '贴纸';
  return (
    <div data-testid="pa-sticker-card" {...stylex.props(styles.stickerCard)}>
      {isSafeStickerPreviewDataUrl(sticker.previewDataUrl) ? (
        <img
          src={sticker.previewDataUrl}
          alt={formatPaStickerFallbackText(sticker)}
          data-testid="pa-sticker-image"
          {...stylex.props(styles.stickerImage)}
        />
      ) : (
        <div data-testid="pa-sticker-emoji-fallback" {...stylex.props(styles.stickerEmojiFallback)}>
          {sticker.emoji?.trim() || '🏷️'}
        </div>
      )}
      <span {...stylex.props(styles.stickerMetaLabel)}>{metaLabel}</span>
    </div>
  );
}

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
  alignPickerEnd = false,
  quickReactions,
  activeReactions,
  onReply,
  onToggleReaction,
  onPickerOpenChange,
}: {
  targetId: string;
  copyText: string;
  visible: boolean;
  alignPickerEnd?: boolean;
  quickReactions: readonly string[];
  activeReactions: readonly string[];
  onReply?: () => void;
  onToggleReaction?: (emoji: string, active: boolean) => void;
  onPickerOpenChange?: (open: boolean) => void;
}) {
  const [pickerOpen, setPickerOpen] = useState(false);
  const [horizontalShiftPx, setHorizontalShiftPx] = useState(0);
  const clusterRef = useRef<HTMLDivElement | null>(null);
  const pickerRef = useRef<HTMLDivElement | null>(null);
  const shiftRef = useRef(0);
  const { copied, copy } = useCopyMicroFeedback(copyText);

  const updatePicker = useCallback(
    (next: boolean) => {
      if (!next) {
        shiftRef.current = 0;
        setHorizontalShiftPx(0);
      }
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
    const onPointerDown = (event: PointerEvent) => {
      if (clusterRef.current && !clusterRef.current.contains(event.target as Node)) {
        updatePicker(false);
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    window.addEventListener('pointerdown', onPointerDown, true);
    return () => {
      window.removeEventListener('keydown', onKeyDown, true);
      window.removeEventListener('pointerdown', onPointerDown, true);
    };
  }, [pickerOpen, updatePicker]);

  useLayoutEffect(() => {
    if (!pickerOpen) return;
    const clampToViewport = () => {
      const pickerEl = pickerRef.current;
      if (!pickerEl || typeof window === 'undefined' || window.innerWidth <= 0) return;
      const rect = pickerEl.getBoundingClientRect();
      if (rect.width <= 0) return;
      const rawLeft = rect.left - shiftRef.current;
      const rawRight = rect.right - shiftRef.current;
      const minLeft = 12;
      const maxRight = Math.max(minLeft + 80, window.innerWidth - 12);
      let nextShift = 0;
      if (rawRight > maxRight) {
        nextShift = maxRight - rawRight;
      }
      if (rawLeft + nextShift < minLeft) {
        nextShift = minLeft - rawLeft;
      }
      const rounded = Math.round(nextShift);
      if (rounded !== shiftRef.current) {
        shiftRef.current = rounded;
        setHorizontalShiftPx(rounded);
      }
    };
    clampToViewport();
    window.addEventListener('resize', clampToViewport);
    return () => window.removeEventListener('resize', clampToViewport);
  }, [alignPickerEnd, pickerOpen, quickReactions.length]);

  return (
    <div
      ref={clusterRef}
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
              ref={pickerRef}
              role="toolbar"
              aria-label="快捷表情回应"
              data-testid={`pa-reaction-picker-${targetId}`}
              data-picker-align={alignPickerEnd ? 'end' : 'start'}
              style={
                horizontalShiftPx !== 0
                  ? { transform: `translateX(${horizontalShiftPx}px)` }
                  : undefined
              }
              {...stylex.props(
                styles.reactionPicker,
                alignPickerEnd && styles.reactionPickerAlignEnd
              )}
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

export type PaSuppressedDelegations = {
  readonly operationIds: ReadonlySet<string>;
  readonly adjacentUnscopedKindSessionKeys?: ReadonlySet<string>;
};

export type PaAssistantTurnSlice = {
  readonly sliceKey: string;
  readonly includeHeader: boolean;
  readonly includeFooter: boolean;
  readonly unitKeys: readonly string[];
  readonly isTailSlice: boolean;
};

export type PaAssistantTimelineUnitDescriptor = {
  readonly unitKey: string;
  readonly kind: 'say' | 'fallback_text' | 'native_surface';
  readonly atMs: number;
};

function isPaDelegationCardSuppressed(
  card: PaDelegationCardDescriptor,
  suppressedDelegations?: PaSuppressedDelegations,
  suppressedDelegationSessionIds?: ReadonlySet<string>
): boolean {
  if (suppressedDelegations) {
    if (card.operationId) {
      return suppressedDelegations.operationIds.has(card.operationId);
    }
    if (suppressedDelegations.adjacentUnscopedKindSessionKeys) {
      return suppressedDelegations.adjacentUnscopedKindSessionKeys.has(
        `${card.kind}:${card.sessionId}`
      );
    }
    return false;
  }
  return Boolean(suppressedDelegationSessionIds?.has(card.sessionId));
}

function parseTimestampMs(value: string | number | undefined): number {
  if (typeof value === 'number') return Number.isFinite(value) ? value : Number.NaN;
  if (typeof value === 'string' && value.trim().length > 0) {
    const parsed = Date.parse(value);
    return Number.isFinite(parsed) ? parsed : Number.NaN;
  }
  return Number.NaN;
}

/**
 * Derive the ordered, stable-keyed timeline units of a PA assistant turn along with
 * monotonic wall-clock timestamps so virtual-row projection can interleave mid-round
 * user messages accurately without key churn.
 */
export function collectPaAssistantTimelineUnits(args: {
  items: readonly MessageContent[] | undefined;
  messageTimestamp?: string;
  endedAt?: number;
  surfaceKey?: AgentSurfaceKey;
  suppressedDelegations?: PaSuppressedDelegations;
  suppressedDelegationSessionIds?: ReadonlySet<string>;
}): {
  hasFoldedTraces: boolean;
  units: PaAssistantTimelineUnitDescriptor[];
  turnStartMs: number;
} {
  const {
    items,
    messageTimestamp,
    surfaceKey = '',
    suppressedDelegations,
    suppressedDelegationSessionIds,
  } = args;
  const startRaw = parseTimestampMs(messageTimestamp);
  const turnStartMs = Number.isFinite(startRaw) ? startRaw : 0;
  let monotonicMs = turnStartMs;
  let maxToolRecordedAtMs = turnStartMs;
  let hasFoldedTraces = false;
  const units: PaAssistantTimelineUnitDescriptor[] = [];

  const resolvedPaSays = resolvePaSayTimelineItems(items);
  const canonicalSayByItemIndex = new Map(resolvedPaSays.map((entry) => [entry.itemIndex, entry]));

  for (let itemIndex = 0; itemIndex < (items?.length ?? 0); itemIndex += 1) {
    const item = items![itemIndex]!;
    if (item.type === 'thought') {
      if (item.text.trim()) hasFoldedTraces = true;
      continue;
    }
    if (item.type === 'available_commands' || item.type === 'subagent_task') {
      continue;
    }
    if (item.type === 'text') {
      const trimmed = item.text.trim();
      if (!trimmed) continue;
      if (resolvedPaSays.length > 0) {
        hasFoldedTraces = true;
      } else {
        const previous = units[units.length - 1];
        if (previous?.kind !== 'fallback_text') {
          const atMs = Math.max(monotonicMs, maxToolRecordedAtMs);
          monotonicMs = atMs;
          units.push({
            unitKey: `fallback:${itemIndex}`,
            kind: 'fallback_text',
            atMs,
          });
        }
      }
      continue;
    }
    if (item.type === 'tool_call') {
      if (typeof item.recordedAtMs === 'number' && Number.isFinite(item.recordedAtMs)) {
        maxToolRecordedAtMs = Math.max(maxToolRecordedAtMs, item.recordedAtMs);
      }
      const canonicalSay = canonicalSayByItemIndex.get(itemIndex);
      if (canonicalSay) {
        const sayMsRaw = parseTimestampMs(canonicalSay.say.timestamp);
        const toolRecordedMs =
          typeof item.recordedAtMs === 'number' && Number.isFinite(item.recordedAtMs)
            ? item.recordedAtMs
            : Number.NaN;
        const candidateMs =
          Number.isFinite(sayMsRaw) && Number.isFinite(toolRecordedMs)
            ? Math.min(sayMsRaw, toolRecordedMs)
            : Number.isFinite(sayMsRaw)
              ? sayMsRaw
              : Number.isFinite(toolRecordedMs)
                ? toolRecordedMs
                : monotonicMs;
        const atMs = Math.max(candidateMs, monotonicMs);
        monotonicMs = atMs;
        if (canonicalSay.say.parts.length > 0 || Boolean(canonicalSay.say.sticker)) {
          units.push({
            unitKey: `say:${canonicalSay.toolCallId}`,
            kind: 'say',
            atMs,
          });
        }
        continue;
      }
      if (isPaSayToolCall(item)) {
        continue;
      }
      if (
        isSurfaceToolCall(surfaceKey, item) ||
        item.kind === 'switch_mode' ||
        (item.permissionRequest && parseAskUserQuestionPermissionMeta(item.permissionRequest._meta))
      ) {
        const atMs =
          typeof item.recordedAtMs === 'number' && Number.isFinite(item.recordedAtMs)
            ? Math.max(item.recordedAtMs, monotonicMs)
            : monotonicMs;
        monotonicMs = atMs;
        units.push({
          unitKey: `tool:${item.toolCallId}`,
          kind: 'native_surface',
          atMs,
        });
        continue;
      }
      const delegationCards = extractDelegationCardsFromToolCall(item).filter(
        (card) =>
          !isPaDelegationCardSuppressed(card, suppressedDelegations, suppressedDelegationSessionIds)
      );
      if (delegationCards.length > 0) {
        const atMs =
          typeof item.recordedAtMs === 'number' && Number.isFinite(item.recordedAtMs)
            ? Math.max(item.recordedAtMs, monotonicMs)
            : monotonicMs;
        monotonicMs = atMs;
        units.push({
          unitKey: `delegation:${item.toolCallId}`,
          kind: 'native_surface',
          atMs,
        });
        continue;
      }
      hasFoldedTraces = true;
      continue;
    }
    if (isPaNativeAssistantItem(item)) {
      units.push({
        unitKey: `native:${item.type}:${itemIndex}`,
        kind: 'native_surface',
        atMs: monotonicMs,
      });
    }
  }

  return { hasFoldedTraces, units, turnStartMs };
}

export interface PaAssistantTurnViewProps {
  turnId?: string;
  sessionId?: SessionId;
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
  conversationFontSize?: ConversationFontSize;
  onFilePathClick?: (filePath: string) => void;
  onNavigateSession?: (target: SessionNavigationTarget) => void;
  planHeader?: ReactNode;
  subagentTasksFooter?: ReactNode;
  surfaceKey?: AgentSurfaceKey;
  suppressedDelegations?: PaSuppressedDelegations;
  suppressedDelegationSessionIds?: ReadonlySet<string>;
  /** Optional slice descriptor for chronologically interleaved PA turns. */
  slice?: PaAssistantTurnSlice;
  renderNativeItem?: (item: MessageContent, itemIndex: number) => ReactNode;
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

function renderPaDelegationCard(
  card: PaDelegationCardDescriptor,
  onNavigateSession?: (target: SessionNavigationTarget) => void
): ReactNode {
  if (card.kind === 'chat') {
    if (card.status === 'failed') {
      return (
        <OperationReplyCard
          sessionId={card.sessionId}
          fallbackTitle={card.title}
          status="failed"
          error={card.detail ?? 'Request failed'}
          onNavigateSession={onNavigateSession}
        />
      );
    }
    if (card.status === 'running') {
      return (
        <OperationReplyCard
          sessionId={card.sessionId}
          fallbackTitle={card.title}
          status="running"
          onNavigateSession={onNavigateSession}
        />
      );
    }
    return (
      <OperationReplyCard
        sessionId={card.sessionId}
        fallbackTitle={card.title}
        status="succeeded"
        reply={card.detail}
        onNavigateSession={onNavigateSession}
      />
    );
  }
  return (
    <CreatedSessionOperationCard
      sessionId={card.sessionId}
      fallbackTitle={card.title}
      status={card.status}
      kind="create"
      detail={card.detail}
      onNavigateSession={onNavigateSession}
    />
  );
}

function PaAssistantSegmentItem({
  turnId,
  sessionId,
  targetId,
  replyButtonTestId,
  body,
  sticker,
  timestampLabel,
  resolvedQuote,
  messageStyle,
  showAvatar,
  displayName,
  avatar,
  quickReactions,
  reactions,
  isStreaming,
  conversationFontSize,
  onFilePathClick,
  onReplyTo,
  onToggleReaction,
}: {
  turnId: string;
  sessionId?: SessionId;
  targetId: string;
  replyButtonTestId: string;
  body: string;
  sticker?: PaStickerMeta;
  timestampLabel: string;
  resolvedQuote?: { from: PaReplyTo['from']; quote: string };
  messageStyle: PaMessageStyle;
  showAvatar: boolean;
  displayName: string;
  avatar: string;
  quickReactions: readonly string[];
  reactions: readonly string[];
  isStreaming: boolean;
  conversationFontSize?: ConversationFontSize;
  onFilePathClick?: (filePath: string) => void;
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
  const effectiveText = sticker ? formatPaStickerFallbackText(sticker) : body;
  const quoteText = effectiveText.slice(0, 140);
  const rootTestId = sticker ? 'pa-say-sticker-bubble' : 'pa-say-bubble';
  const renderMarkdownChunk = (chunk: string) => (
    <MarkdownRenderer
      text={chunk}
      size={conversationFontSize}
      compact
      flush
      isStreaming={isStreaming}
      onAgentFileLinkClick={onFilePathClick}
    />
  );
  const contentNode = sticker ? (
    <PaStickerVisualCard sticker={sticker} />
  ) : sessionId ? (
    <div {...stylex.props(styles.markdownBody)}>
      <AgentTextWidgets
        text={body}
        sessionId={sessionId}
        isStreaming={isStreaming}
        renderText={(chunk) => renderMarkdownChunk(chunk)}
      />
    </div>
  ) : (
    <div {...stylex.props(styles.markdownBody)}>{renderMarkdownChunk(body)}</div>
  );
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
        data-testid={rootTestId}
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
              {contentNode}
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
              copyText={effectiveText}
              visible={hovered || pickerOpen}
              alignPickerEnd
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
      data-testid={rootTestId}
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
        {contentNode}
      </div>
      <div {...stylex.props(styles.lodyMetaRow)}>
        {timestampLabel ? (
          <span data-testid="pa-bubble-timestamp" {...stylex.props(styles.timestampText)}>
            {timestampLabel}
          </span>
        ) : null}
        <PaAssistantActionBar
          targetId={replyButtonTestId}
          copyText={effectiveText}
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

type PaTimelineEntry =
  | {
      kind: 'say_segment';
      unitKey: string;
      key: string;
      toolCallId: string;
      authoritative: boolean;
      interactive: boolean;
      say: PaSayPayload;
      part: string;
      partIdx: number;
      sticker?: PaStickerMeta;
      targetId?: string;
      isLastPartOfSay: boolean;
      resolvedQuote?: { from: PaReplyTo['from']; quote: string };
      timestampLabel: string;
    }
  | {
      kind: 'fallback_text';
      unitKey: string;
      key: string;
      text: string;
      index: number;
    }
  | {
      kind: 'native_surface';
      unitKey: string;
      key: string;
      element: ReactNode;
    };

export function PaAssistantTurnView({
  turnId = 'pa-assistant',
  sessionId,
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
  conversationFontSize,
  onFilePathClick,
  onNavigateSession,
  planHeader,
  subagentTasksFooter,
  surfaceKey: surfaceKeyProp,
  suppressedDelegations,
  suppressedDelegationSessionIds,
  slice,
  renderNativeItem,
  onReplyTo: onReplyToProp,
  onToggleReaction: onToggleReactionProp,
  sessionCards,
}: PaAssistantTurnViewProps) {
  const paContext = usePaConversationContext();
  const atomSurfaceKey = useAtomValue(agentSurfaceKeyAtom);
  const effectiveSurfaceKey: AgentSurfaceKey = surfaceKeyProp ?? atomSurfaceKey;
  const sessionLinkNavigate = useSessionLinkNavigator();
  const effectiveNavigateSession = onNavigateSession ?? sessionLinkNavigate ?? undefined;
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

  const resolvedPaSays = resolvePaSayTimelineItems(items);
  const canonicalSayByItemIndex = new Map(resolvedPaSays.map((entry) => [entry.itemIndex, entry]));
  const foldedTraces: string[] = [];
  const timelineEntries: PaTimelineEntry[] = [];
  let fallbackIndex = 0;

  const pushSaySegments = (resolved: (typeof resolvedPaSays)[number]) => {
    const { say, toolCallId, authoritative, interactive } = resolved;
    const unitKey = `say:${toolCallId}`;
    const quoteKey = say.replyTo ?? say.tgReplyTo;
    const resolvedQuote = quoteKey ? quoteLookup?.get(quoteKey) : undefined;
    const tsLabel = formatPaTimestamp(say.timestamp ?? effectiveTimestamp);
    const syntheticStickerIdx = getPaSayStickerSyntheticPartIndex(say);
    const visibleParts = say.parts
      .map((part, partIdx) => ({ part, partIdx }))
      .filter(({ partIdx }) => partIdx !== syntheticStickerIdx);
    let quoteAttached = false;
    visibleParts.forEach(({ part, partIdx }, idx) => {
      const attachQuote = !quoteAttached && idx === 0;
      if (attachQuote) quoteAttached = true;
      timelineEntries.push({
        kind: 'say_segment',
        unitKey,
        key: `${toolCallId}:${partIdx}`,
        toolCallId,
        authoritative,
        interactive,
        say,
        part,
        partIdx,
        isLastPartOfSay: !say.sticker && idx === visibleParts.length - 1,
        resolvedQuote: attachQuote ? resolvedQuote : undefined,
        timestampLabel: tsLabel,
      });
    });
    if (say.sticker) {
      const stickerPartIdx = syntheticStickerIdx ?? say.parts.length;
      timelineEntries.push({
        kind: 'say_segment',
        unitKey,
        key: `${toolCallId}:sticker`,
        toolCallId,
        authoritative,
        interactive,
        say,
        part: '',
        partIdx: stickerPartIdx,
        sticker: say.sticker,
        targetId: getPaSayStickerTargetId(say) ?? paSayPartTargetId(say.spokeId, stickerPartIdx),
        isLastPartOfSay: true,
        resolvedQuote: !quoteAttached ? resolvedQuote : undefined,
        timestampLabel: tsLabel,
      });
    }
  };

  for (let itemIndex = 0; itemIndex < (items?.length ?? 0); itemIndex += 1) {
    const item = items![itemIndex]!;
    if (item.type === 'thought') {
      if (item.text.trim()) foldedTraces.push(item.text.trim());
      continue;
    }
    if (item.type === 'available_commands' || item.type === 'subagent_task') {
      continue;
    }
    if (item.type === 'text') {
      const trimmed = item.text.trim();
      if (!trimmed) continue;
      if (resolvedPaSays.length > 0) {
        foldedTraces.push(trimmed);
      } else {
        const previous = timelineEntries[timelineEntries.length - 1];
        if (previous?.kind === 'fallback_text') {
          previous.text = `${previous.text}\n\n${trimmed}`;
        } else {
          timelineEntries.push({
            kind: 'fallback_text',
            unitKey: `fallback:${itemIndex}`,
            key: `fallback-${itemIndex}`,
            text: trimmed,
            index: fallbackIndex,
          });
          fallbackIndex += 1;
        }
      }
      continue;
    }
    if (item.type === 'tool_call') {
      const canonicalSay = canonicalSayByItemIndex.get(itemIndex);
      if (canonicalSay) {
        pushSaySegments(canonicalSay);
        continue;
      }
      if (isPaSayToolCall(item)) {
        continue;
      }
      if (isSurfaceToolCall(effectiveSurfaceKey, item)) {
        const surfaceNode = renderNativeItem?.(item, itemIndex) ?? (
          <AgentSurfaceToolCall toolCall={item} />
        );
        if (surfaceNode !== null && surfaceNode !== undefined) {
          timelineEntries.push({
            kind: 'native_surface',
            unitKey: `tool:${item.toolCallId}`,
            key: `surface-${item.toolCallId}-${itemIndex}`,
            element: surfaceNode,
          });
        }
        continue;
      }
      if (
        item.kind === 'switch_mode' ||
        (item.permissionRequest && parseAskUserQuestionPermissionMeta(item.permissionRequest._meta))
      ) {
        const interactiveNode = renderNativeItem?.(item, itemIndex);
        if (interactiveNode !== null && interactiveNode !== undefined) {
          timelineEntries.push({
            kind: 'native_surface',
            unitKey: `tool:${item.toolCallId}`,
            key: `interactive-${item.toolCallId}-${itemIndex}`,
            element: interactiveNode,
          });
        }
        continue;
      }
      const delegationCards = extractDelegationCardsFromToolCall(item);
      if (delegationCards.length > 0) {
        for (const card of delegationCards) {
          if (
            isPaDelegationCardSuppressed(
              card,
              suppressedDelegations,
              suppressedDelegationSessionIds
            )
          ) {
            continue;
          }
          timelineEntries.push({
            kind: 'native_surface',
            unitKey: `delegation:${item.toolCallId}`,
            key: `delegation-${item.toolCallId}-${card.operationId ?? ''}-${card.kind}-${card.sessionId}`,
            element: renderPaDelegationCard(card, effectiveNavigateSession),
          });
        }
        continue;
      }
      const title = item.title?.trim() || item.toolName || item.kind || 'tool';
      foldedTraces.push(`⚙ ${title}`);
      continue;
    }
    if (isPaNativeAssistantItem(item)) {
      const nativeNode = renderNativeItem?.(item, itemIndex);
      if (nativeNode !== null && nativeNode !== undefined) {
        timelineEntries.push({
          kind: 'native_surface',
          unitKey: `native:${item.type}:${itemIndex}`,
          key: `native-${item.type}-${itemIndex}`,
          element: nativeNode,
        });
      }
    }
  }

  const allowedUnitKeys = slice ? new Set(slice.unitKeys) : null;
  const visibleEntries = allowedUnitKeys
    ? timelineEntries.filter((entry) => allowedUnitKeys.has(entry.unitKey))
    : timelineEntries;
  const includeHeader = slice ? slice.includeHeader : true;
  const includeFooter = slice ? slice.includeFooter : true;
  const isTailStreaming = isStreaming && (slice ? slice.isTailSlice : true);

  const workLabel = isStreaming
    ? '思考中'
    : durationSeconds !== undefined && durationSeconds >= 1
      ? `工作了 ${Math.round(durationSeconds)}s`
      : '工作了 1s';

  const hasCards = Boolean(includeFooter && sessionCards && sessionCards.length > 0);
  const showHeaderToggle = includeHeader && (foldedTraces.length > 0 || isStreaming);
  const showPlanHeader = Boolean(includeHeader && planHeader);
  const showSubagentFooter = Boolean(includeFooter && subagentTasksFooter);
  if (
    !showHeaderToggle &&
    !showPlanHeader &&
    visibleEntries.length === 0 &&
    !hasCards &&
    !showSubagentFooter
  ) {
    return null;
  }

  let lastBubbleIndex = -1;
  for (let idx = visibleEntries.length - 1; idx >= 0; idx -= 1) {
    const kind = visibleEntries[idx]?.kind;
    if (kind === 'say_segment' || kind === 'fallback_text') {
      lastBubbleIndex = idx;
      break;
    }
  }
  const fallbackTimestamp = formatPaTimestamp(effectiveTimestamp);

  return (
    <div
      data-testid="pa-assistant-turn"
      data-pa-style={messageStyle}
      data-pa-slice={slice?.sliceKey}
      {...stylex.props(styles.turnStack)}
    >
      {showPlanHeader ? (
        <div data-testid="pa-native-surface" {...stylex.props(styles.nativeSurfaceSlot)}>
          {planHeader}
        </div>
      ) : null}

      {showHeaderToggle ? (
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

      {visibleEntries.map((entry, idx) => {
        if (entry.kind === 'native_surface') {
          return (
            <div
              key={entry.key}
              data-testid="pa-native-surface"
              {...stylex.props(styles.nativeSurfaceSlot)}
            >
              {entry.element}
            </div>
          );
        }
        if (entry.kind === 'fallback_text') {
          const nextEntry = visibleEntries[idx + 1];
          const targetId = entry.index === 0 ? turnId : `${turnId}-fallback-${entry.index}`;
          const reactions = userReactionsByTargetId?.get(targetId) ?? [];
          return (
            <div key={entry.key} data-testid="pa-assistant-fallback">
              <PaAssistantSegmentItem
                turnId={turnId}
                sessionId={sessionId}
                targetId={targetId}
                replyButtonTestId={targetId}
                body={entry.text}
                timestampLabel={fallbackTimestamp}
                messageStyle={messageStyle}
                showAvatar={nextEntry?.kind !== 'fallback_text'}
                displayName={displayName}
                avatar={avatar}
                quickReactions={quickReactions}
                reactions={reactions}
                isStreaming={isTailStreaming && idx === lastBubbleIndex}
                conversationFontSize={conversationFontSize}
                onFilePathClick={onFilePathClick}
                onReplyTo={onReplyTo}
                onToggleReaction={onToggleReaction}
              />
            </div>
          );
        }
        const nextEntry = visibleEntries[idx + 1];
        const segmentTargetId =
          entry.targetId ?? paSayPartTargetId(entry.say.spokeId, entry.partIdx);
        const canInteract = entry.interactive;
        const segmentReactions = canInteract
          ? (userReactionsByTargetId?.get(segmentTargetId) ?? [])
          : [];
        return (
          <PaAssistantSegmentItem
            key={entry.key}
            turnId={turnId}
            sessionId={sessionId}
            targetId={segmentTargetId}
            replyButtonTestId={`${entry.say.spokeId}-${entry.partIdx}`}
            body={entry.part}
            sticker={entry.sticker}
            timestampLabel={entry.timestampLabel}
            resolvedQuote={entry.resolvedQuote}
            messageStyle={messageStyle}
            showAvatar={nextEntry?.kind !== 'say_segment'}
            displayName={displayName}
            avatar={avatar}
            quickReactions={quickReactions}
            reactions={segmentReactions}
            isStreaming={(!canInteract || isTailStreaming) && idx === lastBubbleIndex}
            conversationFontSize={conversationFontSize}
            onFilePathClick={onFilePathClick}
            onReplyTo={canInteract ? onReplyTo : undefined}
            onToggleReaction={canInteract ? onToggleReaction : undefined}
          />
        );
      })}

      {hasCards
        ? sessionCards?.map((card) => (
            <div key={card.id} {...stylex.props(styles.cardSlotWrap)}>
              <div {...stylex.props(styles.cardSlotBody)}>{card.element}</div>
            </div>
          ))
        : null}

      {showSubagentFooter ? (
        <div data-testid="pa-native-surface" {...stylex.props(styles.nativeSurfaceSlot)}>
          {subagentTasksFooter}
        </div>
      ) : null}
    </div>
  );
}

export interface PaSystemWakePillProps {
  turnId: string;
  label: string;
  payloadText?: string;
  timestamp?: string;
}

/**
 * Centered Telegram-style system wake pill for non-human automation, schedule,
 * completion receipt, and cross-agent wakes in a PA stream. Clicking toggles the raw payload.
 */
export function PaSystemWakePill({
  turnId,
  label,
  payloadText = '',
  timestamp,
}: PaSystemWakePillProps) {
  const [expanded, setExpanded] = useState(false);
  const timestampLabel = formatPaTimestamp(timestamp);
  const trimmedPayload = payloadText.trim();

  return (
    <div data-pa-wake-turn-id={turnId} {...stylex.props(styles.systemWakeWrap)}>
      <button
        type="button"
        data-testid="pa-system-wake-pill"
        aria-expanded={expanded}
        onClick={() => setExpanded((prev) => !prev)}
        {...stylex.props(styles.systemWakePill)}
      >
        <span {...stylex.props(styles.systemWakePillText)}>⚡ 自动唤醒 · {label}</span>
        <ChevronRight
          size={11}
          aria-hidden
          {...stylex.props(styles.systemWakeChevron, expanded && styles.systemWakeChevronOpen)}
        />
      </button>
      {expanded ? (
        <div
          data-testid="pa-system-wake-payload"
          data-text-selectable=""
          {...stylex.props(styles.systemWakePayload)}
        >
          {timestampLabel ? (
            <div {...stylex.props(styles.systemWakePayloadMeta)}>{timestampLabel}</div>
          ) : null}
          {trimmedPayload || label}
        </div>
      ) : null}
    </div>
  );
}

export interface PaUserBubbleViewProps {
  turnId: string;
  text: string;
  timestamp?: string;
  paDelivery?: PaDeliveryState;
  paChannel?: PaChannel;
  paTgMessageId?: string;
  paSticker?: PaStickerMeta;
  paReplyTo?: PaReplyTo;
  reactions?: readonly string[];
  messageStyle?: PaMessageStyle;
  showAvatar?: boolean;
  nextSameRole?: boolean;
  userName?: string | null;
  userAvatar?: string | null;
  conversationFontSize?: ConversationFontSize;
  onFilePathClick?: (filePath: string) => void;
  attachments?: ReactNode;
  onReplyTo?: (target: PaReplyTo) => void;
  onFlushHold?: () => void;
}

export function PaUserBubbleView({
  turnId,
  text: rawBody,
  timestamp,
  paDelivery,
  paChannel,
  paTgMessageId,
  paSticker,
  paReplyTo,
  reactions: reactionsProp,
  messageStyle: messageStyleProp,
  showAvatar: showAvatarProp,
  nextSameRole = false,
  userName: userNameProp,
  userAvatar: userAvatarProp,
  conversationFontSize,
  onFilePathClick,
  attachments,
  onReplyTo: onReplyToProp,
  onFlushHold: onFlushHoldProp,
}: PaUserBubbleViewProps) {
  const paContext = usePaConversationContext();
  const messageStyle: PaMessageStyle = messageStyleProp ?? paContext?.messageStyle ?? 'lody';
  const showAvatar = showAvatarProp ?? !nextSameRole;
  const userName = userNameProp !== undefined ? userNameProp : paContext?.userProfile?.name;
  const userAvatar = userAvatarProp !== undefined ? userAvatarProp : paContext?.userProfile?.image;
  const body = stripInboundStickerEnvelopeFromText(rawBody, Boolean(paSticker));
  const copyAndQuoteText = body || (paSticker ? formatPaStickerFallbackText(paSticker) : '');
  const reactions = (() => {
    if (reactionsProp) return reactionsProp;
    const byTurn = paContext?.reactionsByTargetId.get(turnId) ?? [];
    const byTg = paTgMessageId ? (paContext?.reactionsByTargetId.get(paTgMessageId) ?? []) : [];
    if (byTg.length === 0) return byTurn;
    const merged = [...byTurn];
    for (const item of byTg) {
      if (!merged.includes(item)) merged.push(item);
    }
    return merged;
  })();
  const onReplyTo = onReplyToProp ?? paContext?.onReplyTo;
  const onFlushHold = onFlushHoldProp ?? paContext?.onFlushHold;
  const [hovered, setHovered] = useState(false);
  const { copied, copy } = useCopyMicroFeedback(copyAndQuoteText);
  const isQueued = paDelivery === 'queued_mid_round';
  const isHolding = paDelivery === 'holding';
  const timestampLabel = formatPaTimestamp(timestamp);
  const channelBadgeNode =
    paChannel === 'telegram' ? (
      <span data-testid="pa-channel-badge-telegram" {...stylex.props(styles.channelBadge)}>
        TG
      </span>
    ) : null;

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
              quote: copyAndQuoteText.slice(0, 140),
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
          {attachments ? (
            <div {...stylex.props(styles.userAttachmentsSlot)}>{attachments}</div>
          ) : null}
          {body || paSticker || paReplyTo || !attachments ? (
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
                {paSticker ? <PaStickerVisualCard sticker={paSticker} /> : null}
                {body || !paSticker ? (
                  <div {...stylex.props(styles.markdownBody)}>
                    <MarkdownRenderer
                      text={body}
                      size={conversationFontSize}
                      compact
                      flush
                      onAgentFileLinkClick={onFilePathClick}
                    />
                  </div>
                ) : null}
                {timestampLabel || channelBadgeNode || deliveryAction ? (
                  <div {...stylex.props(styles.bubbleFooterInline)}>
                    {channelBadgeNode}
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
          ) : null}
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
      {attachments ? (
        <div {...stylex.props(styles.userAttachmentsLodySlot)}>{attachments}</div>
      ) : null}
      {body || paSticker || paReplyTo || !attachments ? (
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
            {paSticker ? <PaStickerVisualCard sticker={paSticker} /> : null}
            {body || !paSticker ? (
              <div {...stylex.props(styles.markdownBody)}>
                <MarkdownRenderer
                  text={body}
                  size={conversationFontSize}
                  compact
                  flush
                  onAgentFileLinkClick={onFilePathClick}
                />
              </div>
            ) : null}
          </div>
          {deliveryAction}
        </div>
      ) : (
        <div
          data-testid={`pa-user-bubble-${turnId}`}
          data-pa-delivery={paDelivery ?? 'delivered'}
          data-pa-style="lody"
          {...stylex.props(styles.lodyUserRow)}
        >
          {deliveryAction}
        </div>
      )}

      {timestampLabel || channelBadgeNode || onReplyTo ? (
        <div {...stylex.props(styles.lodyMetaRow, styles.lodyMetaRowUser)}>
          {hoverActions}
          {channelBadgeNode}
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
