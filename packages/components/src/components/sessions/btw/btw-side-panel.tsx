import {
  memo,
  useCallback,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  type Ref,
} from 'react';
import * as stylex from '@stylexjs/stylex';
import { useTranslation } from 'react-i18next';
import type { SessionId } from '@lody/shared';
import { atom, useAtom, useAtomValue } from 'jotai';
import { ArrowUp, MessageCircleDashed, Trash2, X } from 'lucide-react';
import { Button } from '@lody/ui/button';
import { Tooltip } from '@lody/ui/tooltip';
import type { ConversationFontSize } from '@/atoms/settings';
import { ChatComposer } from '@/components/chat/chat-composer';
import { isImeComposingKeyboardEvent } from '@/lib/ime';
import { cn } from '@/lib/utils';
import { themeColors } from '../../../style/theme-colors.stylex';
import {
  themeDuration,
  themeEasing,
  themeFontSize,
  themeFontWeight,
  themeLineHeight,
  themeRadius,
  themeSpace,
} from '../../../style/theme-scale.stylex';
import { getComposerText, type ComposerInputElement } from '@/ui/mention/composer-input';
import {
  btwDraftAtomFamily,
  btwSidePanelWidthPxAtom,
  type BtwSelectionAttachment,
  type BtwTurn,
} from './btw-atoms';
import { BtwComposerFooter, BtwPendingSelectionChip } from './btw-composer-chrome';
import { btwSharedStyles } from './btw-info-bar-toggle';
import {
  BTW_SIDE_PANEL_DEFAULT_WIDTH_PX,
  clampBtwSidePanelWidth,
  getBtwSidePanelWidthBounds,
} from './btw-layout';
import { parseBtwSlashCommand } from './btw-slash-command';
import { BtwStreamView } from './btw-stream-view';

const RESIZE_KEYBOARD_STEP_PX = 24;

const styles = stylex.create({
  panel: {
    position: 'relative',
    display: 'flex',
    minHeight: 0,
    flexShrink: 0,
    flexDirection: 'column',
    borderLeftWidth: '1px',
    borderLeftStyle: 'solid',
    borderLeftColor: themeColors.border,
  },
  resizeHandle: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    left: '-6px',
    zIndex: 10,
    display: 'flex',
    width: themeSpace[3],
    cursor: 'col-resize',
    touchAction: 'none',
    userSelect: 'none',
    alignItems: 'center',
    justifyContent: 'center',
    outline: 'none',
  },
  resizePill: {
    pointerEvents: 'none',
    height: themeSpace[7],
    width: '3px',
    flexShrink: 0,
    borderRadius: themeRadius.full,
    backgroundColor: themeColors.foreground,
    opacity: 0,
    transitionProperty: 'background-color, opacity, transform',
    transitionDuration: themeDuration[150],
    transitionTimingFunction: themeEasing['in-out'],
  },
  resizePillHover: {
    backgroundColor: 'color-mix(in oklab, hsl(var(--foreground) / 1) 30%, transparent)',
    opacity: 1,
  },
  resizePillFocus: {
    transform: 'scaleY(1.25)',
    backgroundColor: 'color-mix(in oklab, hsl(var(--foreground) / 1) 50%, transparent)',
    opacity: 1,
  },
  resizePillDrag: {
    transform: 'scaleY(1.25)',
    backgroundColor: 'color-mix(in oklab, hsl(var(--foreground) / 1) 70%, transparent)',
    opacity: 1,
  },
  header: {
    display: 'flex',
    height: themeSpace[9],
    flexShrink: 0,
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: themeSpace[2],
    borderBottomWidth: '1px',
    borderBottomStyle: 'solid',
    borderBottomColor: 'color-mix(in oklab, hsl(var(--border) / 1) 60%, transparent)',
    paddingInline: themeSpace[3],
  },
  headerTitleGroup: {
    display: 'flex',
    minWidth: 0,
    alignItems: 'center',
    gap: themeSpace[1.5],
  },
  headerTitle: {
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    whiteSpace: 'nowrap',
    fontFamily: 'var(--font-mono)',
    fontSize: themeFontSize.xs,
    lineHeight: themeLineHeight.xs,
    fontWeight: themeFontWeight.medium,
    letterSpacing: '-0.025em',
    color: 'color-mix(in oklab, hsl(var(--foreground) / 1) 85%, transparent)',
  },
  headerActions: {
    display: 'flex',
    flexShrink: 0,
    alignItems: 'center',
    gap: themeSpace[0.5],
  },
  headerIconButton: {
    display: 'inline-flex',
    width: themeSpace[6],
    height: themeSpace[6],
    flexShrink: 0,
    userSelect: 'none',
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 0,
    borderStyle: 'none',
    borderRadius: themeRadius.md,
    padding: 0,
    cursor: 'pointer',
    outline: 'none',
    backgroundColor: {
      default: 'transparent',
      ':hover': 'color-mix(in oklab, hsl(var(--muted-foreground) / 1) 10%, transparent)',
    },
    color: {
      default: 'color-mix(in oklab, hsl(var(--muted-foreground) / 1) 80%, transparent)',
      ':hover': themeColors.foreground,
    },
    boxShadow: {
      default: 'none',
      ':focus-visible': `0 0 0 1px ${themeColors.ring}`,
    },
    transitionProperty: 'color, background-color, box-shadow',
    transitionDuration: themeDuration[150],
    transitionTimingFunction: themeEasing['in-out'],
  },
  iconSm: {
    width: themeSpace[3.5],
    height: themeSpace[3.5],
    flexShrink: 0,
  },
  sendIcon: {
    width: themeSpace[4],
    height: themeSpace[4],
  },
  stopSquare: {
    width: themeSpace[2.5],
    height: themeSpace[2.5],
    borderRadius: '2px',
    backgroundColor: 'currentColor',
  },
  composerWrap: {
    flexShrink: 0,
    paddingInline: themeSpace[3],
    paddingTop: themeSpace[1.5],
    paddingBottom: themeSpace[2],
  },
});

/**
 * Isolated clear button leaf: also reveals when an unsent `/btw` draft exists
 * without causing the header or stream to re-render on each keystroke.
 */
const BtwSidePanelClearButton = memo(function BtwSidePanelClearButton({
  sessionId,
  canClear,
  onClear,
}: {
  readonly sessionId: SessionId;
  readonly canClear: boolean;
  readonly onClear: () => void;
}) {
  const hasDraftAtom = useMemo(
    () => atom((get) => get(btwDraftAtomFamily(sessionId)).trim().length > 0),
    [sessionId]
  );
  const hasDraft = useAtomValue(hasDraftAtom);
  if (!canClear && !hasDraft) return null;

  return (
    <Tooltip.Root>
      <Tooltip.Trigger
        render={
          <button
            type="button"
            data-btw-clear=""
            aria-label="清空 /btw"
            onClick={onClear}
            {...stylex.props(styles.headerIconButton)}
          >
            <Trash2 {...stylex.props(styles.iconSm)} aria-hidden="true" />
          </button>
        }
      />
      <Tooltip.Content side="bottom">清空 /btw</Tooltip.Content>
    </Tooltip.Root>
  );
});

type BtwSidePanelComposerProps = {
  readonly sessionId: SessionId;
  readonly isDark: boolean;
  readonly isVisible: boolean;
  readonly isArchived: boolean;
  readonly isMachineRemoved: boolean;
  readonly isStreaming: boolean;
  readonly modelLabel: string;
  readonly articleFileName?: string | null;
  readonly pendingSelection: BtwSelectionAttachment | null;
  readonly composerRef?: Ref<ComposerInputElement>;
  readonly onComposerFocusChange?: (focused: boolean) => void;
  readonly onClearPendingSelection: () => void;
  readonly onSend: (question: string) => void | Promise<void>;
  readonly onCancel: () => void;
};

/**
 * Isolated composer host inside `BtwSidePanel` so typing only re-renders this leaf
 * instead of `BtwStreamView` or `SessionChatInterface`.
 */
const BtwSidePanelComposer = memo(function BtwSidePanelComposer({
  sessionId,
  isDark,
  isVisible,
  isArchived,
  isMachineRemoved,
  isStreaming,
  modelLabel,
  articleFileName,
  pendingSelection,
  composerRef,
  onComposerFocusChange,
  onClearPendingSelection,
  onSend,
  onCancel,
}: BtwSidePanelComposerProps) {
  const { t } = useTranslation();
  const [draft, setDraft] = useAtom(btwDraftAtomFamily(sessionId));
  const localComposerRef = useRef<ComposerInputElement | null>(null);

  const setPromptRef = useCallback(
    (node: ComposerInputElement | null) => {
      localComposerRef.current = node;
      if (typeof composerRef === 'function') {
        composerRef(node);
      } else if (composerRef && 'current' in composerRef) {
        (composerRef as { current: ComposerInputElement | null }).current = node;
      }
    },
    [composerRef]
  );

  const handleSend = useCallback(() => {
    if (!isVisible || isArchived || isMachineRemoved || isStreaming) return;
    const rawValue = localComposerRef.current ? getComposerText(localComposerRef.current) : draft;
    const trimmed = rawValue.trim();
    if (!trimmed) return;
    const parsed = parseBtwSlashCommand(trimmed);
    const question = parsed.matched ? parsed.question : trimmed;
    setDraft('');
    if (question) {
      void onSend(question);
    }
  }, [draft, isArchived, isMachineRemoved, isStreaming, isVisible, onSend, setDraft]);

  const handleKeyDown = useCallback(
    (event: ReactKeyboardEvent<ComposerInputElement>) => {
      if (event.key !== 'Enter' || isImeComposingKeyboardEvent(event) || event.shiftKey) {
        return;
      }
      event.preventDefault();
      handleSend();
    },
    [handleSend]
  );

  const primaryAction = isStreaming ? (
    <Button
      type="button"
      data-btw-cancel=""
      onClick={onCancel}
      variant="ghost"
      size="small"
      shape="pill"
      icon
      aria-label="停止 /btw"
      xstyle={btwSharedStyles.primaryActionButton}
    >
      <span {...stylex.props(styles.stopSquare)} aria-hidden="true" />
    </Button>
  ) : (
    <Button
      type="button"
      data-btw-send=""
      icon
      variant="ghost"
      size="small"
      shape="pill"
      onClick={handleSend}
      disabled={draft.trim().length === 0 || !isVisible || isMachineRemoved || isArchived}
      aria-label={t('sessions.send', 'Send')}
      xstyle={btwSharedStyles.primaryActionButton}
    >
      <ArrowUp {...stylex.props(styles.sendIcon)} aria-hidden="true" />
    </Button>
  );

  return (
    <div
      data-btw-side-panel-composer=""
      {...stylex.props(styles.composerWrap)}
      onFocusCapture={() => onComposerFocusChange?.(true)}
      onBlurCapture={(event) => {
        if (
          event.currentTarget.isConnected &&
          !event.currentTarget.contains(event.relatedTarget as Node | null)
        ) {
          onComposerFocusChange?.(false);
        }
      }}
    >
      <ChatComposer
        tone={isDark ? 'dark' : 'light'}
        variant="session"
        currentSessionId={sessionId}
        draftKey={`${sessionId}:btw-side-panel`}
        promptRef={setPromptRef}
        promptValue={draft}
        onPromptChange={(nextValue) => {
          if (!isArchived) setDraft(nextValue);
        }}
        onPromptKeyDown={handleKeyDown}
        promptPlaceholder="顺便问一句…"
        promptDisabled={isArchived}
        promptRows={2}
        imageDropDisabled
        hideFocusHint
        boxXstyle={btwSharedStyles.composerBoxBorder}
        boxHeader={
          pendingSelection ? (
            <BtwPendingSelectionChip
              selection={pendingSelection}
              onRemove={onClearPendingSelection}
            />
          ) : undefined
        }
        footerSelector={
          <BtwComposerFooter modelLabel={modelLabel} articleFileName={articleFileName} />
        }
        primaryAction={primaryAction}
        autoResize
        maxRows={6}
        focusOnContainerClick
      />
    </div>
  );
});

export type BtwSidePanelProps = {
  readonly sessionId: SessionId;
  readonly containerWidth: number | null;
  readonly isDark: boolean;
  readonly isVisible: boolean;
  readonly isArchived?: boolean;
  readonly isMachineRemoved?: boolean;
  readonly turns: readonly BtwTurn[];
  readonly streamingText: string;
  readonly isStreaming: boolean;
  readonly readOnlyTools: boolean;
  readonly error: string | null;
  readonly modelLabel: string;
  readonly articleFileName?: string | null;
  readonly pendingSelection: BtwSelectionAttachment | null;
  readonly canClear: boolean;
  readonly conversationFontSize?: ConversationFontSize;
  readonly composerRef?: Ref<ComposerInputElement>;
  readonly onComposerFocusChange?: (focused: boolean) => void;
  readonly onToggleReadOnlyTools: () => void;
  readonly onClearPendingSelection: () => void;
  readonly onSend: (question: string) => void | Promise<void>;
  readonly onCancel: () => void;
  readonly onClear: () => void;
  readonly onClose: () => void;
  readonly className?: string;
};

export function BtwSidePanel({
  sessionId,
  containerWidth,
  isDark,
  isVisible,
  isArchived = false,
  isMachineRemoved = false,
  turns,
  streamingText,
  isStreaming,
  readOnlyTools,
  error,
  modelLabel,
  articleFileName,
  pendingSelection,
  canClear,
  conversationFontSize,
  composerRef,
  onComposerFocusChange,
  onToggleReadOnlyTools,
  onClearPendingSelection,
  onSend,
  onCancel,
  onClear,
  onClose,
  className,
}: BtwSidePanelProps) {
  const [preferredWidthPx, setPreferredWidthPx] = useAtom(btwSidePanelWidthPxAtom);
  const [isResizing, setIsResizing] = useState(false);
  const [isHandleHovered, setIsHandleHovered] = useState(false);
  const [isHandleFocused, setIsHandleFocused] = useState(false);
  const dragStateRef = useRef<{ readonly startX: number; readonly startWidth: number } | null>(
    null
  );

  const bounds = getBtwSidePanelWidthBounds(containerWidth);
  const resolvedWidth = clampBtwSidePanelWidth(preferredWidthPx, containerWidth);

  const handleResizePointerDown = useCallback(
    (event: ReactPointerEvent<HTMLDivElement>) => {
      if (event.button !== 0) return;
      event.preventDefault();
      dragStateRef.current = { startX: event.clientX, startWidth: resolvedWidth };
      setIsResizing(true);
      try {
        event.currentTarget.setPointerCapture(event.pointerId);
      } catch {
        // Synthetic pointer events in tests may not have an active pointer id.
      }
    },
    [resolvedWidth]
  );

  const handleResizePointerMove = useCallback(
    (event: ReactPointerEvent<HTMLDivElement>) => {
      const drag = dragStateRef.current;
      if (!drag) return;
      const delta = drag.startX - event.clientX;
      setPreferredWidthPx(clampBtwSidePanelWidth(drag.startWidth + delta, containerWidth));
    },
    [containerWidth, setPreferredWidthPx]
  );

  const finishResize = useCallback((event: ReactPointerEvent<HTMLDivElement>) => {
    if (!dragStateRef.current) return;
    dragStateRef.current = null;
    setIsResizing(false);
    try {
      if (event.currentTarget.hasPointerCapture(event.pointerId)) {
        event.currentTarget.releasePointerCapture(event.pointerId);
      }
    } catch {
      // Ignore synthetic events without pointer capture.
    }
  }, []);

  const handleResizeKeyDown = useCallback(
    (event: ReactKeyboardEvent<HTMLDivElement>) => {
      if (event.key === 'ArrowLeft') {
        event.preventDefault();
        setPreferredWidthPx(
          clampBtwSidePanelWidth(resolvedWidth + RESIZE_KEYBOARD_STEP_PX, containerWidth)
        );
      } else if (event.key === 'ArrowRight') {
        event.preventDefault();
        setPreferredWidthPx(
          clampBtwSidePanelWidth(resolvedWidth - RESIZE_KEYBOARD_STEP_PX, containerWidth)
        );
      } else if (event.key === 'Home') {
        event.preventDefault();
        setPreferredWidthPx(bounds.min);
      } else if (event.key === 'End') {
        event.preventDefault();
        setPreferredWidthPx(bounds.max);
      }
    },
    [bounds.max, bounds.min, containerWidth, resolvedWidth, setPreferredWidthPx]
  );

  const handleResizeDoubleClick = useCallback(() => {
    setPreferredWidthPx(clampBtwSidePanelWidth(BTW_SIDE_PANEL_DEFAULT_WIDTH_PX, containerWidth));
  }, [containerWidth, setPreferredWidthPx]);

  const panelProps = stylex.props(styles.panel, btwSharedStyles.surfaceBg);

  return (
    <aside
      data-btw-side-panel=""
      aria-label="/btw"
      {...panelProps}
      style={{ ...panelProps.style, width: `${resolvedWidth}px` }}
      className={cn(panelProps.className, className)}
    >
      <div
        role="separator"
        aria-orientation="vertical"
        aria-label="调整 /btw 侧栏宽度"
        aria-valuemin={bounds.min}
        aria-valuemax={bounds.max}
        aria-valuenow={resolvedWidth}
        tabIndex={0}
        data-btw-resize-handle=""
        data-resize-handle-state={isResizing ? 'drag' : undefined}
        onPointerDown={handleResizePointerDown}
        onPointerMove={handleResizePointerMove}
        onPointerUp={finishResize}
        onPointerCancel={finishResize}
        onPointerEnter={() => setIsHandleHovered(true)}
        onPointerLeave={() => setIsHandleHovered(false)}
        onFocus={() => setIsHandleFocused(true)}
        onBlur={() => setIsHandleFocused(false)}
        onDoubleClick={handleResizeDoubleClick}
        onKeyDown={handleResizeKeyDown}
        {...stylex.props(styles.resizeHandle)}
      >
        <span
          aria-hidden="true"
          {...stylex.props(
            styles.resizePill,
            isHandleHovered && styles.resizePillHover,
            isHandleFocused && styles.resizePillFocus,
            isResizing && styles.resizePillDrag
          )}
        />
      </div>

      <div data-btw-side-panel-header="" {...stylex.props(styles.header)}>
        <div {...stylex.props(styles.headerTitleGroup)}>
          <MessageCircleDashed
            {...stylex.props(styles.iconSm, btwSharedStyles.accentText)}
            aria-hidden="true"
          />
          <span {...stylex.props(styles.headerTitle)}>/btw</span>
        </div>
        <div {...stylex.props(styles.headerActions)}>
          <BtwSidePanelClearButton sessionId={sessionId} canClear={canClear} onClear={onClear} />
          <Tooltip.Root>
            <Tooltip.Trigger
              render={
                <button
                  type="button"
                  data-btw-close=""
                  aria-label="收起 /btw"
                  onClick={onClose}
                  {...stylex.props(styles.headerIconButton)}
                >
                  <X {...stylex.props(styles.iconSm)} aria-hidden="true" />
                </button>
              }
            />
            <Tooltip.Content side="bottom">收起 /btw (Esc)</Tooltip.Content>
          </Tooltip.Root>
        </div>
      </div>

      <BtwStreamView
        variant="side-panel"
        turns={turns}
        streamingText={streamingText}
        isStreaming={isStreaming}
        readOnlyTools={readOnlyTools}
        error={error}
        conversationFontSize={conversationFontSize}
        onToggleReadOnlyTools={onToggleReadOnlyTools}
      />

      <BtwSidePanelComposer
        sessionId={sessionId}
        isDark={isDark}
        isVisible={isVisible}
        isArchived={isArchived}
        isMachineRemoved={isMachineRemoved}
        isStreaming={isStreaming}
        modelLabel={modelLabel}
        articleFileName={articleFileName}
        pendingSelection={pendingSelection}
        composerRef={composerRef}
        onComposerFocusChange={onComposerFocusChange}
        onClearPendingSelection={onClearPendingSelection}
        onSend={onSend}
        onCancel={onCancel}
      />
    </aside>
  );
}
