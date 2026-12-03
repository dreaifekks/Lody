import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import * as stylex from '@stylexjs/stylex';
import type { CodeNavConfidence, CodeNavLocation } from '@lody/shared';
import { usePopupContainer } from '@lody/ui/popup-container';
import { themeColors } from '../../style/theme-colors.stylex';
import {
  themeDuration,
  themeEasing,
  themeFontWeight,
  themeRadius,
  themeSpace,
} from '../../style/theme-scale.stylex';
import { formatCodeNavSymbolDisplayName } from './worktree-review-tree-model';

const DARK =
  ':where(.dark, .dark *, .dark-scope, .dark-scope *):not(:where(.light-scope, .light-scope *))';

const styles = stylex.create({
  popover: {
    zIndex: 70,
    overflow: 'hidden',
    borderRadius: '10px',
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: themeColors.border,
    backgroundColor: themeColors.popover,
    color: themeColors.popoverForeground,
    boxShadow: {
      default: '0 12px 28px -8px rgba(0, 0, 0, 0.22), 0 0 0 1px rgba(0, 0, 0, 0.06)',
      [DARK]: '0 14px 32px -8px rgba(0, 0, 0, 0.60), 0 0 0 1px rgba(255, 255, 255, 0.08)',
    },
  },
  posAbsolute: { position: 'absolute' },
  posFixed: { position: 'fixed' },
  header: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: themeSpace[2],
    borderBottomWidth: '1px',
    borderBottomStyle: 'solid',
    borderBottomColor: 'color-mix(in oklab, hsl(var(--foreground) / 1) 7%, transparent)',
    paddingInline: themeSpace[2.5],
    paddingBlock: '7px',
  },
  symbolName: {
    minWidth: 0,
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    whiteSpace: 'nowrap',
    fontFamily: 'var(--font-mono)',
    fontSize: '12.2px',
    fontWeight: themeFontWeight.semibold,
    color: themeColors.foreground,
  },
  candidateBadge: {
    flexShrink: 0,
    borderRadius: themeRadius.full,
    backgroundColor: 'color-mix(in oklab, hsl(var(--status-warning)) 14%, transparent)',
    paddingInline: themeSpace[1.5],
    paddingBlock: themeSpace[0.5],
    fontSize: '10.5px',
    fontWeight: themeFontWeight.medium,
    fontVariantNumeric: 'tabular-nums',
    color: themeColors.statusWarning,
  },
  list: {
    display: 'flex',
    maxHeight: '260px',
    flexDirection: 'column',
    gap: themeSpace[0.5],
    overflowY: 'auto',
    padding: themeSpace[1.5],
  },
  rowButton: {
    display: 'flex',
    width: '100%',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: themeSpace[2],
    borderWidth: 0,
    borderStyle: 'none',
    borderRadius: '7px',
    paddingInline: themeSpace[2],
    paddingBlock: themeSpace[1.5],
    textAlign: 'left',
    fontSize: '12px',
    color: themeColors.foreground,
    cursor: 'pointer',
    backgroundColor: {
      default: 'transparent',
      ':hover': themeColors.hover,
    },
    opacity: {
      default: 1,
      ':disabled': 0.6,
    },
    transitionProperty: 'color, background-color',
    transitionDuration: themeDuration[150],
    transitionTimingFunction: themeEasing['in-out'],
  },
  detailPreview: {
    maxWidth: '175px',
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    whiteSpace: 'nowrap',
    fontFamily: 'var(--font-mono)',
    fontSize: '11px',
    color: themeColors.mutedForeground,
  },
  detailMonoTabular: {
    fontFamily: 'var(--font-mono)',
    fontSize: '11px',
    color: themeColors.mutedForeground,
    fontVariantNumeric: 'tabular-nums',
  },
  detailMonoTabularShrink: {
    flexShrink: 0,
    fontFamily: 'var(--font-mono)',
    fontSize: '11px',
    color: themeColors.mutedForeground,
    fontVariantNumeric: 'tabular-nums',
  },
  candidatePrimary: {
    minWidth: 0,
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    whiteSpace: 'nowrap',
    fontFamily: 'var(--font-mono)',
  },
  emptyNotice: {
    paddingInline: themeSpace[2],
    paddingBlock: themeSpace[1.5],
    fontSize: '12px',
    color: themeColors.mutedForeground,
  },
  divider: {
    marginBlock: themeSpace[1],
    height: '1px',
    backgroundColor: 'color-mix(in oklab, hsl(var(--foreground) / 1) 7%, transparent)',
  },
});

export interface WorktreeReviewTokenPopoverAnchor {
  readonly left: number;
  readonly top: number;
  readonly bottom: number;
}

export type WorktreeReviewTokenPopoverState =
  | {
      readonly mode: 'actions';
      readonly symbol: string;
      readonly filePath: string;
      readonly line: number;
      readonly character: number;
      readonly anchor: WorktreeReviewTokenPopoverAnchor;
      readonly definitionPreview?: {
        readonly targetLabel: string;
        readonly location: CodeNavLocation;
      } | null;
      readonly definitionCount?: number;
      readonly callersCount?: number;
      readonly loadingAction?: 'definition' | 'callers' | null;
      readonly emptyNotice?: 'definition' | 'callers' | null;
      /** True on deletion-side diff rows where current-worktree coordinates cannot resolve symbols. */
      readonly codeNavDisabled?: boolean;
    }
  | {
      readonly mode: 'candidates';
      readonly symbol: string;
      readonly filePath: string;
      readonly line: number;
      readonly character: number;
      readonly anchor: WorktreeReviewTokenPopoverAnchor;
      readonly items: readonly CodeNavLocation[];
      readonly confidence: CodeNavConfidence;
      readonly totalCandidates: number;
    };

export interface WorktreeReviewTokenPopoverProps {
  readonly state: WorktreeReviewTokenPopoverState | null;
  readonly canOpenInIde: boolean;
  readonly onClose: () => void;
  readonly onGoToDefinition: () => void;
  readonly onFindCallers: () => void;
  readonly onSelectCandidate: (location: CodeNavLocation) => void;
  readonly onOpenInIde: (filePath: string, line: number, column?: number) => void;
}

const POPOVER_WIDTH = 304;
const POPOVER_MARGIN = 12;
const POPOVER_ANCHOR_GAP = 6;

export interface PopoverLayoutBounds {
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
}

/**
 * Computes popover coordinates inside `bounds` (either the portal container's
 * rect for contained dialogs or the viewport rect for body portals), flipping
 * above the anchor when there is not enough space below and clamping strictly
 * within `[POPOVER_MARGIN, bounds - size - POPOVER_MARGIN]`.
 */
export function computePopoverCoords(params: {
  readonly anchor: WorktreeReviewTokenPopoverAnchor;
  readonly bounds: PopoverLayoutBounds;
  readonly popoverWidth: number;
  readonly popoverHeight: number;
}): { readonly left: number; readonly top: number } {
  const { anchor, bounds, popoverWidth, popoverHeight } = params;
  const relLeft = anchor.left - bounds.left;
  const relTop = anchor.top - bounds.top;
  const relBottom = anchor.bottom - bounds.top;

  const effectiveWidth = Math.min(popoverWidth, Math.max(160, bounds.width - POPOVER_MARGIN * 2));
  const maxLeft = Math.max(POPOVER_MARGIN, bounds.width - effectiveWidth - POPOVER_MARGIN);
  const left = Math.max(POPOVER_MARGIN, Math.min(relLeft, maxLeft));

  const belowTop = relBottom + POPOVER_ANCHOR_GAP;
  const fitsBelow = belowTop + popoverHeight + POPOVER_MARGIN <= bounds.height;
  const aboveTop = relTop - popoverHeight - POPOVER_ANCHOR_GAP;
  const fitsAbove = aboveTop >= POPOVER_MARGIN;

  let top: number;
  if (fitsBelow) {
    top = belowTop;
  } else if (fitsAbove) {
    top = aboveTop;
  } else {
    const spaceBelow = bounds.height - relBottom - POPOVER_MARGIN;
    const spaceAbove = relTop - POPOVER_MARGIN;
    const preferred = spaceAbove > spaceBelow ? aboveTop : belowTop;
    const maxTop = Math.max(POPOVER_MARGIN, bounds.height - popoverHeight - POPOVER_MARGIN);
    top = Math.max(POPOVER_MARGIN, Math.min(preferred, maxTop));
  }

  return { left, top };
}

function getBasename(filePath: string): string {
  const normalized = filePath.replace(/\\/g, '/');
  const idx = normalized.lastIndexOf('/');
  return idx === -1 ? normalized : normalized.slice(idx + 1);
}

export function WorktreeReviewTokenPopover({
  state,
  canOpenInIde,
  onClose,
  onGoToDefinition,
  onFindCallers,
  onSelectCandidate,
  onOpenInIde,
}: WorktreeReviewTokenPopoverProps) {
  const popupContainer = usePopupContainer();
  const popoverRef = useRef<HTMLDivElement | null>(null);
  const [coords, setCoords] = useState<{ left: number; top: number } | null>(null);

  const portalTarget =
    typeof document === 'undefined'
      ? null
      : popupContainer instanceof HTMLElement
        ? popupContainer
        : document.body;
  const isContained =
    portalTarget !== null &&
    typeof document !== 'undefined' &&
    portalTarget !== document.body &&
    portalTarget !== document.documentElement;

  useLayoutEffect(() => {
    if (!state || typeof window === 'undefined' || !portalTarget) {
      setCoords(null);
      return undefined;
    }

    const recalculate = () => {
      const bounds: PopoverLayoutBounds = isContained
        ? (() => {
            const rect = portalTarget.getBoundingClientRect();
            return {
              left: rect.left,
              top: rect.top,
              width: rect.width > 0 ? rect.width : window.innerWidth,
              height: rect.height > 0 ? rect.height : window.innerHeight,
            };
          })()
        : { left: 0, top: 0, width: window.innerWidth, height: window.innerHeight };

      const width = popoverRef.current?.offsetWidth || POPOVER_WIDTH;
      const height = popoverRef.current?.offsetHeight || 210;
      setCoords(
        computePopoverCoords({
          anchor: state.anchor,
          bounds,
          popoverWidth: width,
          popoverHeight: height,
        })
      );
    };

    recalculate();
    window.addEventListener('resize', recalculate);
    return () => {
      window.removeEventListener('resize', recalculate);
    };
  }, [canOpenInIde, isContained, portalTarget, state]);

  useEffect(() => {
    if (!state) return undefined;
    const handlePointerDown = (event: PointerEvent) => {
      const el = popoverRef.current;
      if (el && event.target instanceof Node && !el.contains(event.target)) {
        onClose();
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('pointerdown', handlePointerDown, true);
    window.addEventListener('keydown', handleKeyDown, true);
    return () => {
      window.removeEventListener('pointerdown', handlePointerDown, true);
      window.removeEventListener('keydown', handleKeyDown, true);
    };
  }, [onClose, state]);

  if (!state || !portalTarget) return null;

  const fallbackCoords = (() => {
    const bounds: PopoverLayoutBounds =
      isContained && portalTarget
        ? (() => {
            const rect = portalTarget.getBoundingClientRect();
            return {
              left: rect.left,
              top: rect.top,
              width:
                rect.width > 0
                  ? rect.width
                  : typeof window !== 'undefined'
                    ? window.innerWidth
                    : 1280,
              height:
                rect.height > 0
                  ? rect.height
                  : typeof window !== 'undefined'
                    ? window.innerHeight
                    : 800,
            };
          })()
        : {
            left: 0,
            top: 0,
            width: typeof window !== 'undefined' ? window.innerWidth : 1280,
            height: typeof window !== 'undefined' ? window.innerHeight : 800,
          };
    return computePopoverCoords({
      anchor: state.anchor,
      bounds,
      popoverWidth: POPOVER_WIDTH,
      popoverHeight: 210,
    });
  })();

  const resolvedCoords = coords ?? fallbackCoords;
  const positionStyle = {
    left: `${resolvedCoords.left}px`,
    top: `${resolvedCoords.top}px`,
  };

  const showActionsCodeNav = state.mode === 'actions' && !state.codeNavDisabled;

  const popoverProps = stylex.props(
    styles.popover,
    isContained ? styles.posAbsolute : styles.posFixed
  );

  const content = (
    <div
      ref={popoverRef}
      role="dialog"
      aria-label={state.symbol}
      data-worktree-review-popover={state.mode}
      {...popoverProps}
      style={{
        ...popoverProps.style,
        ...positionStyle,
        width: `${POPOVER_WIDTH}px`,
        maxWidth: 'calc(100% - 24px)',
      }}
    >
      <div {...stylex.props(styles.header)}>
        <span {...stylex.props(styles.symbolName)}>{state.symbol}</span>
        {state.mode === 'candidates' ? (
          <span data-worktree-review-candidate-badge="" {...stylex.props(styles.candidateBadge)}>
            候选 · {state.totalCandidates}
          </span>
        ) : null}
      </div>

      <div {...stylex.props(styles.list)}>
        {state.mode === 'actions' ? (
          showActionsCodeNav ? (
            <>
              <button
                type="button"
                data-popover-action="definition"
                disabled={state.loadingAction === 'definition'}
                onClick={onGoToDefinition}
                {...stylex.props(styles.rowButton)}
              >
                <span>跳定义</span>
                <span {...stylex.props(styles.detailPreview)}>
                  {state.loadingAction === 'definition'
                    ? '…'
                    : state.emptyNotice === 'definition'
                      ? '未找到'
                      : state.definitionPreview
                        ? state.definitionPreview.targetLabel
                        : state.definitionCount !== undefined && state.definitionCount > 1
                          ? `${state.definitionCount}`
                          : ''}
                </span>
              </button>
              <button
                type="button"
                data-popover-action="callers"
                disabled={state.loadingAction === 'callers'}
                onClick={onFindCallers}
                {...stylex.props(styles.rowButton)}
              >
                <span>调用方</span>
                <span {...stylex.props(styles.detailMonoTabular)}>
                  {state.loadingAction === 'callers'
                    ? '…'
                    : state.emptyNotice === 'callers'
                      ? '0'
                      : state.callersCount !== undefined
                        ? `${state.callersCount}`
                        : ''}
                </span>
              </button>
            </>
          ) : null
        ) : state.items.length === 0 ? (
          <div {...stylex.props(styles.emptyNotice)}>未找到定义</div>
        ) : (
          state.items.slice(0, 12).map((item, idx) => {
            const symLabel = formatCodeNavSymbolDisplayName(item);
            const fileLabel = getBasename(item.path);
            const primaryLabel = item.containerName ? symLabel : fileLabel;
            return (
              <button
                key={`${item.path}:${item.line}:${item.character}:${idx}`}
                type="button"
                data-popover-candidate={`${item.path}:${item.line}`}
                title={`${item.path}:${item.line}`}
                onClick={() => onSelectCandidate(item)}
                {...stylex.props(styles.rowButton)}
              >
                <span {...stylex.props(styles.candidatePrimary)}>{primaryLabel}</span>
                <span {...stylex.props(styles.detailMonoTabularShrink)}>:{item.line}</span>
              </button>
            );
          })
        )}

        {canOpenInIde ? (
          <>
            {showActionsCodeNav || state.mode === 'candidates' ? (
              <div {...stylex.props(styles.divider)} />
            ) : null}
            <button
              type="button"
              data-popover-action="open-in-ide"
              onClick={() => {
                onClose();
                onOpenInIde(state.filePath, state.line, state.character + 1);
              }}
              {...stylex.props(styles.rowButton)}
            >
              <span>↗ IDE 打开此行</span>
              <span {...stylex.props(styles.detailMonoTabular)}>:{state.line}</span>
            </button>
          </>
        ) : null}
      </div>
    </div>
  );

  return createPortal(content, portalTarget);
}
