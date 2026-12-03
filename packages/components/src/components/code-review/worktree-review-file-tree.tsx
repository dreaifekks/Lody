import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import * as stylex from '@stylexjs/stylex';
import { usePopupContainer } from '@lody/ui/popup-container';
import { cn } from '@/lib/utils';
import { themeColors } from '../../style/theme-colors.stylex';
import {
  themeDuration,
  themeEasing,
  themeFontSize,
  themeFontWeight,
  themeLineHeight,
  themeSpace,
} from '../../style/theme-scale.stylex';
import {
  flattenWorktreeReviewTree,
  type WorktreeReviewFileTreeModel,
  type WorktreeReviewTreeSymbol,
} from './worktree-review-tree-model';

const DARK =
  ':where(.dark, .dark *, .dark-scope, .dark-scope *):not(:where(.light-scope, .light-scope *))';

const styles = stylex.create({
  tooltip: {
    pointerEvents: 'none',
    zIndex: 80,
    width: 'max-content',
    maxWidth: 'min(540px, calc(100% - 24px))',
    whiteSpace: 'pre-wrap',
    wordBreak: 'break-all',
    borderRadius: '7px',
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: themeColors.border,
    backgroundColor: themeColors.popover,
    paddingInline: themeSpace[2],
    paddingBlock: themeSpace[1],
    fontFamily: 'var(--font-mono)',
    fontSize: '11.5px',
    lineHeight: 1.375,
    color: themeColors.popoverForeground,
    boxShadow: {
      default: '0 8px 20px -6px rgba(0, 0, 0, 0.20), 0 0 0 1px rgba(0, 0, 0, 0.05)',
      [DARK]: '0 10px 24px -6px rgba(0, 0, 0, 0.55), 0 0 0 1px rgba(255, 255, 255, 0.08)',
    },
  },
  posAbsolute: { position: 'absolute' },
  posFixed: { position: 'fixed' },
  aside: {
    display: 'flex',
    minHeight: 0,
    flexDirection: 'column',
    borderRightWidth: '1px',
    borderRightStyle: 'solid',
    borderRightColor: themeColors.border,
    backgroundColor: themeColors.sidebar,
    userSelect: 'none',
  },
  header: {
    display: 'flex',
    height: themeSpace[9],
    flexShrink: 0,
    alignItems: 'center',
    justifyContent: 'space-between',
    borderBottomWidth: '1px',
    borderBottomStyle: 'solid',
    borderBottomColor: 'color-mix(in oklab, hsl(var(--foreground) / 1) 7%, transparent)',
    paddingInline: themeSpace[2.5],
    fontSize: '11.5px',
    color: themeColors.mutedForeground,
  },
  headerStats: {
    display: 'flex',
    minWidth: 0,
    alignItems: 'center',
    gap: themeSpace[1.5],
    fontVariantNumeric: 'tabular-nums',
  },
  diffCountsHeader: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: themeSpace[1],
    fontFamily: 'var(--font-mono)',
    fontSize: '11px',
  },
  addText: { color: themeColors.githubAddition },
  delText: { color: themeColors.githubDeletion },
  symbolToggle: {
    borderWidth: 0,
    borderStyle: 'none',
    borderRadius: '5px',
    paddingInline: themeSpace[1.5],
    paddingBlock: themeSpace[0.5],
    fontSize: '11px',
    cursor: 'pointer',
    transitionProperty: 'color, background-color',
    transitionDuration: themeDuration[150],
    transitionTimingFunction: themeEasing['in-out'],
  },
  symbolToggleOn: {
    backgroundColor: themeColors.background,
    fontWeight: themeFontWeight.medium,
    color: themeColors.foreground,
    boxShadow: '0 1px 2px rgba(0, 0, 0, 0.06)',
  },
  symbolToggleOff: {
    backgroundColor: {
      default: 'transparent',
      ':hover': themeColors.sidebarHover,
    },
    color: {
      default: themeColors.mutedForeground,
      ':hover': themeColors.foreground,
    },
  },
  list: {
    minHeight: 0,
    flex: '1 1 0%',
    overflowY: 'auto',
    padding: themeSpace[1.5],
  },
  emptyRow: {
    paddingInline: themeSpace[2],
    paddingBlock: themeSpace[4],
    textAlign: 'center',
    fontSize: themeFontSize.xs,
    lineHeight: themeLineHeight.xs,
    color: themeColors.mutedForeground,
  },
  dirRow: {
    display: 'flex',
    height: '26px',
    width: '100%',
    alignItems: 'center',
    gap: themeSpace[1.5],
    borderWidth: 0,
    borderStyle: 'none',
    borderRadius: '6px',
    paddingRight: themeSpace[2],
    textAlign: 'left',
    fontSize: '11.8px',
    cursor: 'pointer',
    backgroundColor: {
      default: 'transparent',
      ':hover': themeColors.sidebarHover,
    },
    color: {
      default: themeColors.mutedForeground,
      ':hover': themeColors.foreground,
    },
    transitionProperty: 'color, background-color',
    transitionDuration: themeDuration[150],
    transitionTimingFunction: themeEasing['in-out'],
  },
  dirCaret: {
    width: themeSpace[3],
    flexShrink: 0,
    textAlign: 'center',
    fontSize: '10px',
    opacity: 0.7,
  },
  rowLabelMono: {
    minWidth: 0,
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    whiteSpace: 'nowrap',
    fontFamily: 'var(--font-mono)',
  },
  fileRow: {
    display: 'flex',
    height: '26px',
    width: '100%',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: themeSpace[1.5],
    borderWidth: 0,
    borderStyle: 'none',
    borderRadius: '6px',
    paddingRight: themeSpace[2],
    textAlign: 'left',
    fontSize: '12px',
    cursor: 'pointer',
    transitionProperty: 'color, background-color',
    transitionDuration: themeDuration[150],
    transitionTimingFunction: themeEasing['in-out'],
  },
  fileRowActive: {
    backgroundColor: themeColors.sidebarSelection,
    fontWeight: themeFontWeight.medium,
    color: themeColors.foreground,
  },
  fileRowIdle: {
    backgroundColor: {
      default: 'transparent',
      ':hover': themeColors.sidebarHover,
    },
    color: {
      default: 'color-mix(in oklab, hsl(var(--foreground) / 1) 80%, transparent)',
      ':hover': themeColors.foreground,
    },
  },
  fileRowCounts: {
    display: 'inline-flex',
    flexShrink: 0,
    alignItems: 'center',
    gap: themeSpace[1],
    fontFamily: 'var(--font-mono)',
    fontSize: '10.8px',
    fontVariantNumeric: 'tabular-nums',
  },
  symbolRow: {
    display: 'flex',
    height: '23px',
    width: '100%',
    alignItems: 'center',
    gap: themeSpace[1.5],
    borderWidth: 0,
    borderStyle: 'none',
    borderRadius: '6px',
    paddingRight: themeSpace[2],
    textAlign: 'left',
    fontSize: '11.5px',
    cursor: 'pointer',
    transitionProperty: 'color, background-color',
    transitionDuration: themeDuration[150],
    transitionTimingFunction: themeEasing['in-out'],
  },
  symbolRowActive: {
    backgroundColor: 'color-mix(in oklab, hsl(var(--primary)) 13%, transparent)',
    fontWeight: themeFontWeight.medium,
    color: themeColors.primary,
  },
  symbolRowIdle: {
    backgroundColor: {
      default: 'transparent',
      ':hover': themeColors.sidebarHover,
    },
    color: {
      default: themeColors.mutedForeground,
      ':hover': themeColors.foreground,
    },
  },
  symbolGlyph: {
    width: themeSpace[3],
    flexShrink: 0,
    textAlign: 'center',
    fontSize: '11px',
    color: themeColors.primary,
    opacity: 0.85,
  },
});

export const TREE_TOOLTIP_DELAY_MS = 150;

const TOOLTIP_MARGIN = 8;
const TOOLTIP_GAP = 8;
const FALLBACK_TOOLTIP_WIDTH = 280;
const FALLBACK_TOOLTIP_HEIGHT = 28;

export interface TreeTooltipBounds {
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
}

export interface TreeTooltipAnchorRect {
  readonly left: number;
  readonly right: number;
  readonly top: number;
  readonly bottom: number;
  readonly width: number;
  readonly height: number;
}

export interface TreeTooltipCoords {
  readonly left: number;
  readonly top: number;
  readonly placement: 'right' | 'top' | 'bottom';
}

/**
 * Positions the file-tree Portal tooltip to the right of the hovered row by
 * default, falling back above or below when horizontal space is insufficient
 * and clamping strictly within `bounds`.
 */
export function computeTreeTooltipCoords(params: {
  readonly anchorRect: TreeTooltipAnchorRect;
  readonly bounds: TreeTooltipBounds;
  readonly tooltipWidth: number;
  readonly tooltipHeight: number;
}): TreeTooltipCoords {
  const { anchorRect, bounds, tooltipWidth, tooltipHeight } = params;
  const relLeft = anchorRect.left - bounds.left;
  const relRight = anchorRect.right - bounds.left;
  const relTop = anchorRect.top - bounds.top;
  const relBottom = anchorRect.bottom - bounds.top;

  const rightLeft = relRight + TOOLTIP_GAP;
  if (rightLeft + tooltipWidth + TOOLTIP_MARGIN <= bounds.width) {
    const centeredTop = relTop + (anchorRect.height - tooltipHeight) / 2;
    const maxTop = Math.max(TOOLTIP_MARGIN, bounds.height - tooltipHeight - TOOLTIP_MARGIN);
    return {
      left: Math.max(TOOLTIP_MARGIN, rightLeft),
      top: Math.max(TOOLTIP_MARGIN, Math.min(centeredTop, maxTop)),
      placement: 'right',
    };
  }

  const maxLeft = Math.max(TOOLTIP_MARGIN, bounds.width - tooltipWidth - TOOLTIP_MARGIN);
  const clampedLeft = Math.max(TOOLTIP_MARGIN, Math.min(relLeft, maxLeft));

  const aboveTop = relTop - tooltipHeight - TOOLTIP_GAP;
  if (aboveTop >= TOOLTIP_MARGIN) {
    return {
      left: clampedLeft,
      top: aboveTop,
      placement: 'top',
    };
  }

  const belowTop = relBottom + TOOLTIP_GAP;
  const maxTop = Math.max(TOOLTIP_MARGIN, bounds.height - tooltipHeight - TOOLTIP_MARGIN);
  return {
    left: clampedLeft,
    top: Math.max(TOOLTIP_MARGIN, Math.min(belowTop, maxTop)),
    placement: 'bottom',
  };
}

interface ActiveTreeTooltip {
  readonly rowKey: string;
  readonly text: string;
  readonly anchorRect: TreeTooltipAnchorRect;
}

export interface WorktreeReviewFileTreeProps {
  readonly tree: WorktreeReviewFileTreeModel;
  readonly activeFilePath: string | null;
  readonly activeSymbolId: string | null;
  /** Whether `codeNav` is available so the `ƒ 符号` toggle is meaningful. */
  readonly symbolsAvailable: boolean;
  readonly showSymbols: boolean;
  readonly onToggleShowSymbols: () => void;
  readonly onSelectFile: (filePath: string) => void;
  readonly onSelectSymbol: (filePath: string, symbol: WorktreeReviewTreeSymbol) => void;
  /** Optional Storybook/test preset to open a row tooltip on mount (dismisses on real interaction). */
  readonly initialTooltipRowKey?: string | null;
  readonly className?: string;
}

function measureBounds(portalTarget: HTMLElement, isContained: boolean): TreeTooltipBounds {
  if (isContained) {
    const rect = portalTarget.getBoundingClientRect();
    return {
      left: rect.left,
      top: rect.top,
      width: rect.width > 0 ? rect.width : typeof window !== 'undefined' ? window.innerWidth : 1280,
      height:
        rect.height > 0 ? rect.height : typeof window !== 'undefined' ? window.innerHeight : 800,
    };
  }
  return {
    left: 0,
    top: 0,
    width: typeof window !== 'undefined' ? window.innerWidth : 1280,
    height: typeof window !== 'undefined' ? window.innerHeight : 800,
  };
}

function toAnchorRect(el: HTMLElement): TreeTooltipAnchorRect {
  const rect = el.getBoundingClientRect();
  return {
    left: rect.left,
    right: rect.right,
    top: rect.top,
    bottom: rect.bottom,
    width: rect.width,
    height: rect.height,
  };
}

export function WorktreeReviewFileTree({
  tree,
  activeFilePath,
  activeSymbolId,
  symbolsAvailable,
  showSymbols,
  onToggleShowSymbols,
  onSelectFile,
  onSelectSymbol,
  initialTooltipRowKey = null,
  className,
}: WorktreeReviewFileTreeProps) {
  const popupContainer = usePopupContainer();
  const [collapsedDirs, setCollapsedDirs] = useState<ReadonlySet<string>>(() => new Set());
  const [tooltip, setTooltip] = useState<ActiveTreeTooltip | null>(null);
  const [tooltipCoords, setTooltipCoords] = useState<TreeTooltipCoords | null>(null);

  const listRef = useRef<HTMLDivElement | null>(null);
  const tooltipRef = useRef<HTMLDivElement | null>(null);
  const hoverTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingHoverRowKeyRef = useRef<string | null>(null);
  const suppressFocusTooltipRef = useRef(false);
  const appliedInitialTooltipRef = useRef<string | null>(null);

  const clearHoverTimer = useCallback(() => {
    if (hoverTimerRef.current !== null) {
      clearTimeout(hoverTimerRef.current);
      hoverTimerRef.current = null;
    }
    pendingHoverRowKeyRef.current = null;
  }, []);

  const hideTooltip = useCallback(() => {
    clearHoverTimer();
    setTooltip(null);
  }, [clearHoverTimer]);

  useEffect(() => {
    return () => {
      clearHoverTimer();
    };
  }, [clearHoverTimer]);

  useEffect(() => {
    if (!tooltip) return undefined;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        hideTooltip();
      }
    };
    window.addEventListener('keydown', handleKeyDown, true);
    return () => {
      window.removeEventListener('keydown', handleKeyDown, true);
    };
  }, [hideTooltip, tooltip]);

  const toggleDir = (dirPath: string) => {
    handleRowClickCleanup();
    setCollapsedDirs((prev) => {
      const next = new Set(prev);
      if (next.has(dirPath)) next.delete(dirPath);
      else next.add(dirPath);
      return next;
    });
  };

  const rows = useMemo(
    () =>
      flattenWorktreeReviewTree(tree, {
        collapsedDirs,
        showSymbols: symbolsAvailable && showSymbols,
      }),
    [collapsedDirs, showSymbols, symbolsAvailable, tree]
  );

  // Clear active or pending tooltip immediately when its row disappears after a tree refresh.
  useEffect(() => {
    const activeRowKey = tooltip?.rowKey ?? null;
    const pendingRowKey = pendingHoverRowKeyRef.current;
    if (activeRowKey === null && pendingRowKey === null) return;
    const rowKeys = new Set(rows.map((row) => row.key));
    if (activeRowKey !== null && !rowKeys.has(activeRowKey)) {
      hideTooltip();
      return;
    }
    if (pendingRowKey !== null && !rowKeys.has(pendingRowKey)) {
      clearHoverTimer();
    }
  }, [clearHoverTimer, hideTooltip, rows, tooltip]);

  // Support deterministic initial tooltip display for visual stories when requested.
  useLayoutEffect(() => {
    if (!initialTooltipRowKey || appliedInitialTooltipRef.current === initialTooltipRowKey) {
      return;
    }
    const listEl = listRef.current;
    if (!listEl) return;
    const row = rows.find((item) => item.key === initialTooltipRowKey);
    if (!row) return;
    const buttonEl = Array.from(listEl.querySelectorAll<HTMLElement>('[data-tree-row-key]')).find(
      (node) => node.getAttribute('data-tree-row-key') === initialTooltipRowKey
    );
    if (!buttonEl) return;
    appliedInitialTooltipRef.current = initialTooltipRowKey;
    const text =
      row.kind === 'dir' ? row.path : row.kind === 'file' ? row.file.path : row.symbol.displayName;
    setTooltip({
      rowKey: row.key,
      text,
      anchorRect: toAnchorRect(buttonEl),
    });
  }, [initialTooltipRowKey, rows]);

  const shouldOpenTooltipForRow = useCallback(
    (rowKind: 'dir' | 'file' | 'symbol', buttonEl: HTMLElement): boolean => {
      if (rowKind === 'dir' || rowKind === 'file') return true;
      const labelEl = buttonEl.querySelector<HTMLElement>('[data-tree-label]');
      if (!labelEl) return false;
      return labelEl.scrollWidth > labelEl.clientWidth;
    },
    []
  );

  const handleRowMouseEnter = useCallback(
    (
      rowKey: string,
      rowKind: 'dir' | 'file' | 'symbol',
      fullText: string,
      buttonEl: HTMLElement
    ) => {
      clearHoverTimer();
      if (!shouldOpenTooltipForRow(rowKind, buttonEl)) {
        setTooltip(null);
        return;
      }
      pendingHoverRowKeyRef.current = rowKey;
      hoverTimerRef.current = setTimeout(() => {
        hoverTimerRef.current = null;
        pendingHoverRowKeyRef.current = null;
        if (!buttonEl.isConnected) return;
        setTooltip({
          rowKey,
          text: fullText,
          anchorRect: toAnchorRect(buttonEl),
        });
      }, TREE_TOOLTIP_DELAY_MS);
    },
    [clearHoverTimer, shouldOpenTooltipForRow]
  );

  const handleRowFocus = useCallback(
    (
      rowKey: string,
      rowKind: 'dir' | 'file' | 'symbol',
      fullText: string,
      buttonEl: HTMLElement
    ) => {
      if (suppressFocusTooltipRef.current) {
        suppressFocusTooltipRef.current = false;
        return;
      }
      clearHoverTimer();
      if (!shouldOpenTooltipForRow(rowKind, buttonEl)) {
        setTooltip(null);
        return;
      }
      setTooltip({
        rowKey,
        text: fullText,
        anchorRect: toAnchorRect(buttonEl),
      });
    },
    [clearHoverTimer, shouldOpenTooltipForRow]
  );

  const handleRowPointerDown = useCallback(() => {
    suppressFocusTooltipRef.current = true;
    hideTooltip();
  }, [hideTooltip]);

  const handleRowClickCleanup = useCallback(() => {
    suppressFocusTooltipRef.current = false;
    hideTooltip();
  }, [hideTooltip]);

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
    if (!tooltip || !portalTarget) {
      setTooltipCoords(null);
      return undefined;
    }

    const recalculate = () => {
      const bounds = measureBounds(portalTarget, isContained);
      const tooltipWidth = tooltipRef.current?.offsetWidth || FALLBACK_TOOLTIP_WIDTH;
      const tooltipHeight = tooltipRef.current?.offsetHeight || FALLBACK_TOOLTIP_HEIGHT;
      setTooltipCoords(
        computeTreeTooltipCoords({
          anchorRect: tooltip.anchorRect,
          bounds,
          tooltipWidth,
          tooltipHeight,
        })
      );
    };

    recalculate();
    if (typeof window === 'undefined') return undefined;
    window.addEventListener('resize', recalculate);
    return () => {
      window.removeEventListener('resize', recalculate);
    };
  }, [isContained, portalTarget, tooltip]);

  const resolvedTooltipCoords = useMemo(() => {
    if (tooltipCoords) return tooltipCoords;
    if (!tooltip || !portalTarget) return null;
    return computeTreeTooltipCoords({
      anchorRect: tooltip.anchorRect,
      bounds: measureBounds(portalTarget, isContained),
      tooltipWidth: FALLBACK_TOOLTIP_WIDTH,
      tooltipHeight: FALLBACK_TOOLTIP_HEIGHT,
    });
  }, [isContained, portalTarget, tooltip, tooltipCoords]);

  const tooltipStyleProps = stylex.props(
    styles.tooltip,
    isContained ? styles.posAbsolute : styles.posFixed
  );
  const tooltipPortal =
    tooltip && portalTarget && resolvedTooltipCoords
      ? createPortal(
          <div
            ref={tooltipRef}
            role="tooltip"
            data-worktree-review-tree-tooltip=""
            data-tooltip-placement={resolvedTooltipCoords.placement}
            {...tooltipStyleProps}
            style={{
              ...tooltipStyleProps.style,
              left: `${resolvedTooltipCoords.left}px`,
              top: `${resolvedTooltipCoords.top}px`,
            }}
          >
            {tooltip.text}
          </div>,
          portalTarget
        )
      : null;

  const asideProps = stylex.props(styles.aside);
  const listProps = stylex.props(styles.list);

  return (
    <aside
      data-worktree-review-tree=""
      {...asideProps}
      className={cn(asideProps.className, className)}
    >
      <div {...stylex.props(styles.header)}>
        <div {...stylex.props(styles.headerStats)}>
          <span>
            {tree.fileCount} {tree.fileCount === 1 ? 'file' : 'files'}
          </span>
          {(tree.totalAdditions > 0 || tree.totalDeletions > 0) && (
            <span {...stylex.props(styles.diffCountsHeader)}>
              <span {...stylex.props(styles.addText)}>+{tree.totalAdditions}</span>
              <span {...stylex.props(styles.delText)}>-{tree.totalDeletions}</span>
            </span>
          )}
        </div>
        {symbolsAvailable ? (
          <button
            type="button"
            data-worktree-review-symbol-toggle=""
            aria-pressed={showSymbols}
            onClick={() => {
              hideTooltip();
              onToggleShowSymbols();
            }}
            {...stylex.props(
              styles.symbolToggle,
              showSymbols ? styles.symbolToggleOn : styles.symbolToggleOff
            )}
          >
            ƒ 符号
          </button>
        ) : null}
      </div>

      <div
        ref={listRef}
        onScroll={hideTooltip}
        {...listProps}
        className={cn('scrollbar-pro', listProps.className)}
      >
        {rows.length === 0 ? (
          <div {...stylex.props(styles.emptyRow)}>—</div>
        ) : (
          rows.map((row) => {
            if (row.kind === 'dir') {
              return (
                <button
                  key={row.key}
                  type="button"
                  data-tree-row-key={row.key}
                  data-tree-dir={row.path}
                  aria-expanded={!row.collapsed}
                  onPointerDown={handleRowPointerDown}
                  onClick={() => toggleDir(row.path)}
                  onMouseEnter={(event) =>
                    handleRowMouseEnter(row.key, 'dir', row.path, event.currentTarget)
                  }
                  onMouseLeave={hideTooltip}
                  onFocus={(event) => handleRowFocus(row.key, 'dir', row.path, event.currentTarget)}
                  onBlur={hideTooltip}
                  {...stylex.props(styles.dirRow)}
                  style={{ paddingLeft: `${7 + row.depth * 11}px` }}
                >
                  <span {...stylex.props(styles.dirCaret)} aria-hidden="true">
                    {row.collapsed ? '▸' : '▾'}
                  </span>
                  <span data-tree-label="" {...stylex.props(styles.rowLabelMono)} title={row.path}>
                    {row.name}
                  </span>
                </button>
              );
            }

            if (row.kind === 'file') {
              const isActive = activeFilePath === row.file.path && activeSymbolId === null;
              return (
                <button
                  key={row.key}
                  type="button"
                  data-tree-row-key={row.key}
                  data-tree-file={row.file.path}
                  data-active={isActive ? '' : undefined}
                  onPointerDown={handleRowPointerDown}
                  onClick={() => {
                    handleRowClickCleanup();
                    onSelectFile(row.file.path);
                  }}
                  onMouseEnter={(event) =>
                    handleRowMouseEnter(row.key, 'file', row.file.path, event.currentTarget)
                  }
                  onMouseLeave={hideTooltip}
                  onFocus={(event) =>
                    handleRowFocus(row.key, 'file', row.file.path, event.currentTarget)
                  }
                  onBlur={hideTooltip}
                  {...stylex.props(
                    styles.fileRow,
                    isActive ? styles.fileRowActive : styles.fileRowIdle
                  )}
                  style={{ paddingLeft: `${7 + row.depth * 11}px` }}
                >
                  <span
                    data-tree-label=""
                    {...stylex.props(styles.rowLabelMono)}
                    title={row.file.path}
                  >
                    {row.file.name}
                  </span>
                  {(row.file.additions > 0 || row.file.deletions > 0) && (
                    <span {...stylex.props(styles.fileRowCounts)}>
                      {row.file.additions > 0 && (
                        <span {...stylex.props(styles.addText)}>+{row.file.additions}</span>
                      )}
                      {row.file.deletions > 0 && (
                        <span {...stylex.props(styles.delText)}>-{row.file.deletions}</span>
                      )}
                    </span>
                  )}
                </button>
              );
            }

            const isSymActive = activeSymbolId === row.symbol.id;
            return (
              <button
                key={row.key}
                type="button"
                data-tree-row-key={row.key}
                data-tree-symbol={row.symbol.displayName}
                data-active={isSymActive ? '' : undefined}
                onPointerDown={handleRowPointerDown}
                onClick={() => {
                  handleRowClickCleanup();
                  onSelectSymbol(row.filePath, row.symbol);
                }}
                onMouseEnter={(event) =>
                  handleRowMouseEnter(
                    row.key,
                    'symbol',
                    row.symbol.displayName,
                    event.currentTarget
                  )
                }
                onMouseLeave={hideTooltip}
                onFocus={(event) =>
                  handleRowFocus(row.key, 'symbol', row.symbol.displayName, event.currentTarget)
                }
                onBlur={hideTooltip}
                {...stylex.props(
                  styles.symbolRow,
                  isSymActive ? styles.symbolRowActive : styles.symbolRowIdle
                )}
                style={{ paddingLeft: `${10 + row.depth * 11}px` }}
              >
                <span {...stylex.props(styles.symbolGlyph)} aria-hidden="true">
                  ƒ
                </span>
                <span
                  data-tree-label=""
                  {...stylex.props(styles.rowLabelMono)}
                  title={row.symbol.displayName}
                >
                  {row.symbol.displayName}
                </span>
              </button>
            );
          })
        )}
      </div>

      {tooltipPortal}
    </aside>
  );
}
