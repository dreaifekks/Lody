import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import * as stylex from '@stylexjs/stylex';
import type { FileDiffMetadata } from '@pierre/diffs';
import { cn } from '@/lib/utils';
import { themeColors } from '../../style/theme-colors.stylex';
import { themeDuration, themeEasing, themeSpace } from '../../style/theme-scale.stylex';

const DARK =
  ':where(.dark, .dark *, .dark-scope, .dark-scope *):not(:where(.light-scope, .light-scope *))';

const styles = stylex.create({
  track: {
    position: 'relative',
    height: '100%',
    width: '20px',
    flexShrink: 0,
    userSelect: 'none',
    touchAction: 'none',
    borderLeftWidth: '1px',
    borderLeftStyle: 'solid',
    borderLeftColor: 'color-mix(in oklab, hsl(var(--foreground) / 1) 7%, transparent)',
    backgroundColor: 'color-mix(in oklab, hsl(var(--foreground)) 2%, hsl(var(--background)))',
  },
  cursorPointer: { cursor: 'pointer' },
  cursorGrabbing: { cursor: 'grabbing' },
  cursorDefault: { cursor: 'default' },
  divider: {
    pointerEvents: 'none',
    position: 'absolute',
    left: '3px',
    right: '3px',
    height: '1px',
    backgroundColor: 'color-mix(in oklab, hsl(var(--foreground) / 1) 14%, transparent)',
  },
  mixedMark: {
    pointerEvents: 'none',
    position: 'absolute',
    left: '3px',
    right: '3px',
    display: 'flex',
    minHeight: '2px',
    gap: '1px',
  },
  mixedHalfDel: {
    height: '100%',
    flex: '1 1 0%',
    borderRadius: '1px',
    backgroundColor: 'color-mix(in oklab, hsl(var(--github-deletion)) 80%, transparent)',
  },
  mixedHalfAdd: {
    height: '100%',
    flex: '1 1 0%',
    borderRadius: '1px',
    backgroundColor: 'color-mix(in oklab, hsl(var(--github-addition)) 80%, transparent)',
  },
  markBase: {
    pointerEvents: 'none',
    position: 'absolute',
    left: '3px',
    right: '3px',
    borderRadius: '1.5px',
  },
  markSelected: {
    minHeight: '4px',
    backgroundColor: themeColors.primary,
  },
  markAddition: {
    minHeight: '2px',
    backgroundColor: 'color-mix(in oklab, hsl(var(--github-addition)) 80%, transparent)',
  },
  markDeletion: {
    minHeight: '2px',
    backgroundColor: 'color-mix(in oklab, hsl(var(--github-deletion)) 80%, transparent)',
  },
  thumb: {
    pointerEvents: 'none',
    position: 'absolute',
    left: '2px',
    right: '2px',
    top: 0,
    borderRadius: '3px',
    borderWidth: '1px',
    borderStyle: 'solid',
    transitionProperty: 'background-color, border-color',
    transitionDuration: themeDuration[150],
    transitionTimingFunction: themeEasing['in-out'],
  },
  thumbIdle: {
    borderColor: 'color-mix(in oklab, hsl(var(--foreground) / 1) 11%, transparent)',
    backgroundColor: 'color-mix(in oklab, hsl(var(--foreground) / 1) 13%, transparent)',
  },
  thumbDragging: {
    borderColor: 'color-mix(in oklab, hsl(var(--foreground) / 1) 20%, transparent)',
    backgroundColor: 'color-mix(in oklab, hsl(var(--foreground) / 1) 24%, transparent)',
  },
  hoverLabel: {
    pointerEvents: 'none',
    position: 'absolute',
    right: 'calc(100% + 6px)',
    zIndex: 30,
    maxWidth: '260px',
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    whiteSpace: 'nowrap',
    borderRadius: '6px',
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: themeColors.border,
    backgroundColor: themeColors.popover,
    paddingInline: themeSpace[1.5],
    paddingBlock: themeSpace[0.5],
    fontFamily: 'var(--font-mono)',
    fontSize: '11px',
    lineHeight: 1.25,
    color: themeColors.popoverForeground,
    boxShadow: {
      default: '0 6px 16px -4px rgba(0, 0, 0, 0.18)',
      [DARK]: '0 8px 18px -4px rgba(0, 0, 0, 0.55)',
    },
  },
});

const DEFAULT_MIN_THUMB_HEIGHT = 20;

export interface MinimapThumbGeometry {
  readonly top: number;
  readonly height: number;
  readonly scrollable: boolean;
}

export interface MinimapDiffHunkMark {
  /** Normalized start ratio `[0, 1]` within the file diff's rendered rows. */
  readonly startRatio: number;
  /** Normalized height ratio `[0, 1]` within the file diff's rendered rows. */
  readonly heightRatio: number;
  readonly hasAdditions: boolean;
  readonly hasDeletions: boolean;
}

export interface MinimapDiffFileStats {
  readonly additions: number;
  readonly deletions: number;
  readonly firstLine: number;
  readonly hunkMarks?: readonly MinimapDiffHunkMark[];
}

export type WorktreeReviewMinimapProps =
  | {
      readonly mode: 'diff';
      readonly scrollContainer: HTMLElement | null;
      readonly filePaths: readonly string[];
      readonly getCardElement: (filePath: string) => HTMLElement | null;
      readonly statsByPath: ReadonlyMap<string, MinimapDiffFileStats>;
      readonly openByPath: Readonly<Record<string, boolean>>;
      /** Monotonic layout hint incremented when cards expand/collapse/fold. */
      readonly layoutVersion?: number;
      readonly className?: string;
    }
  | {
      readonly mode: 'file';
      readonly scrollContainer: HTMLElement | null;
      readonly filePath: string;
      readonly totalLines: number;
      readonly selectedLines: { readonly start: number; readonly end: number };
      readonly getCodeElement?: () => HTMLElement | null;
      readonly className?: string;
    };

function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(1, value));
}

function getBasename(filePath: string): string {
  const normalized = filePath.replace(/\\/g, '/');
  const idx = normalized.lastIndexOf('/');
  return idx === -1 ? normalized : normalized.slice(idx + 1);
}

/**
 * Computes the vertical position and height (in pixels) of the minimap
 * viewport thumb inside a rail of height `trackHeight`.
 */
export function computeViewportThumb(params: {
  readonly scrollTop: number;
  readonly scrollHeight: number;
  readonly clientHeight: number;
  readonly trackHeight: number;
  readonly minThumbHeight?: number;
}): MinimapThumbGeometry {
  const {
    scrollTop,
    scrollHeight,
    clientHeight,
    trackHeight,
    minThumbHeight = DEFAULT_MIN_THUMB_HEIGHT,
  } = params;

  if (scrollHeight <= 0 || clientHeight <= 0 || trackHeight <= 0) {
    return { top: 0, height: Math.max(0, trackHeight), scrollable: false };
  }

  const maxScroll = Math.max(0, scrollHeight - clientHeight);
  if (maxScroll <= 1) {
    return { top: 0, height: trackHeight, scrollable: false };
  }

  const rawHeight = (clientHeight / scrollHeight) * trackHeight;
  const height = Math.max(Math.min(minThumbHeight, trackHeight), Math.min(trackHeight, rawHeight));
  const availableTravel = Math.max(0, trackHeight - height);
  const progress = clamp01(scrollTop / maxScroll);
  return {
    top: progress * availableTravel,
    height,
    scrollable: true,
  };
}

/**
 * Maps a pointer Y coordinate on the minimap rail to a target `scrollTop`.
 * When `grabOffsetPx` is omitted (track click), the thumb centers around `pointerY`;
 * when provided (thumb drag), the grabbed point stays locked under the pointer
 * to prevent jump/jitter.
 */
export function computeScrollTopFromPointer(params: {
  readonly pointerY: number;
  readonly trackTop: number;
  readonly trackHeight: number;
  readonly scrollHeight: number;
  readonly clientHeight: number;
  readonly grabOffsetPx?: number;
  readonly minThumbHeight?: number;
}): number {
  const {
    pointerY,
    trackTop,
    trackHeight,
    scrollHeight,
    clientHeight,
    grabOffsetPx,
    minThumbHeight = DEFAULT_MIN_THUMB_HEIGHT,
  } = params;

  const maxScroll = Math.max(0, scrollHeight - clientHeight);
  if (maxScroll <= 0 || trackHeight <= 0 || clientHeight <= 0) {
    return 0;
  }

  const thumb = computeViewportThumb({
    scrollTop: 0,
    scrollHeight,
    clientHeight,
    trackHeight,
    minThumbHeight,
  });
  const availableTravel = trackHeight - thumb.height;
  if (availableTravel <= 0) {
    return 0;
  }

  const relY = pointerY - trackTop;
  const effectiveGrab = grabOffsetPx ?? thumb.height / 2;
  const desiredThumbTop = Math.max(0, Math.min(availableTravel, relY - effectiveGrab));
  return Math.round((desiredThumbTop / availableTravel) * maxScroll);
}

/**
 * Computes the normalized `[topFraction, heightFraction]` of `selectedLines`
 * in read-only file mode, optionally scoped to the code element's vertical band
 * inside a scroll container that also holds a Callers section below.
 */
export function computeFileLineRangeMarker(params: {
  readonly startLine: number;
  readonly endLine: number;
  readonly totalLines: number;
  readonly codeOffsetTop?: number;
  readonly codeHeight?: number;
  readonly scrollHeight?: number;
}): { readonly topFraction: number; readonly heightFraction: number } {
  const total = Math.max(1, params.totalLines);
  const clampedStart = Math.max(1, Math.min(total, params.startLine));
  const clampedEnd = Math.max(clampedStart, Math.min(total, params.endLine));

  const lineTop = (clampedStart - 1) / total;
  const lineHeight = (clampedEnd - clampedStart + 1) / total;

  if (
    params.scrollHeight !== undefined &&
    params.scrollHeight > 0 &&
    params.codeOffsetTop !== undefined &&
    params.codeHeight !== undefined &&
    params.codeHeight > 0
  ) {
    const topFraction = clamp01(
      (params.codeOffsetTop + lineTop * params.codeHeight) / params.scrollHeight
    );
    const heightFraction = clamp01((lineHeight * params.codeHeight) / params.scrollHeight);
    return { topFraction, heightFraction };
  }

  return {
    topFraction: clamp01(lineTop),
    heightFraction: clamp01(lineHeight),
  };
}

/**
 * Extracts lightweight normalized change-block positions from a parsed
 * `@pierre/diffs` `FileDiffMetadata` so the diff minimap draws green/red ticks
 * aligned with actual hunks.
 */
export function extractFileDiffHunkMarks(
  fileDiff: Pick<FileDiffMetadata, 'hunks'> | null | undefined
): readonly MinimapDiffHunkMark[] {
  if (!fileDiff || fileDiff.hunks.length === 0) return [];

  let totalRows = 0;
  for (let i = 0; i < fileDiff.hunks.length; i += 1) {
    const hunk = fileDiff.hunks[i]!;
    if (i > 0) totalRows += 1; // separator row between hunks
    for (const part of hunk.hunkContent) {
      totalRows += part.type === 'context' ? part.lines : part.additions + part.deletions;
    }
  }
  if (totalRows <= 0) return [];

  const marks: MinimapDiffHunkMark[] = [];
  let rowCursor = 0;

  for (let i = 0; i < fileDiff.hunks.length; i += 1) {
    const hunk = fileDiff.hunks[i]!;
    if (i > 0) rowCursor += 1;
    for (const part of hunk.hunkContent) {
      if (part.type === 'context') {
        rowCursor += part.lines;
        continue;
      }
      const rows = part.additions + part.deletions;
      if (rows > 0) {
        marks.push({
          startRatio: clamp01(rowCursor / totalRows),
          heightRatio: clamp01(rows / totalRows),
          hasAdditions: part.additions > 0,
          hasDeletions: part.deletions > 0,
        });
        rowCursor += rows;
      }
    }
  }

  return marks;
}

export interface MinimapMeasuredChangeMark {
  readonly topPct: number;
  readonly heightPct: number;
  readonly kind: 'addition' | 'deletion' | 'mixed';
}

const MAX_MEASURED_CHANGE_MARKS_PER_FILE = 160;
const CONTIGUOUS_LINE_GAP_PX = 4;

/**
 * Computes percentage bounds (`0..100`) for a fallback summary mark strictly
 * clamped within the file card's own `[bandTopFraction, bandTopFraction + bandHeightFraction]`
 * slice so collapsed cards never bleed into neighboring files.
 */
export function computeCardSummaryMarkBounds(
  bandTopFraction: number,
  bandHeightFraction: number,
  open: boolean
): {
  readonly topPct: number;
  readonly heightPct: number;
  readonly maxHeightPct: number;
} {
  const bandTopPct = clamp01(bandTopFraction) * 100;
  const bandHeightPct = clamp01(bandHeightFraction) * 100;
  if (bandHeightPct <= 0) {
    return { topPct: bandTopPct, heightPct: 0, maxHeightPct: 0 };
  }
  const desiredPct = Math.max(0.4, bandHeightPct * (open ? 0.6 : 0.5));
  const heightPct = Math.min(bandHeightPct, desiredPct);
  const topPct = bandTopPct + Math.max(0, (bandHeightPct - heightPct) / 2);
  return { topPct, heightPct, maxHeightPct: bandHeightPct };
}

/**
 * Measures actual visible `[data-line][data-line-type="change-addition"]` and
 * `[data-line][data-line-type="change-deletion"]` rows inside a mounted
 * `@pierre/diffs` `<diffs-container>` open Shadow DOM relative to
 * `scrollContainer`, coalescing contiguous runs into percentage bands.
 *
 * Returns `[]` when no Shadow DOM change rows are laid out (e.g. collapsed card,
 * deferred unloaded card, or non-DOM test stubs), letting the caller fall back
 * to hunk metadata or summary bounds.
 */
export function collectRenderedDiffChangeMarks(params: {
  readonly card: HTMLElement;
  readonly scrollContainer: HTMLElement;
  readonly scrollHeight: number;
  readonly cardTop: number;
  readonly cardHeight: number;
}): readonly MinimapMeasuredChangeMark[] {
  const { card, scrollContainer, scrollHeight, cardTop, cardHeight } = params;
  if (scrollHeight <= 0 || cardHeight <= 0) return [];

  const diffContainer = card.querySelector('diffs-container');
  const shadowRoot = diffContainer?.shadowRoot;
  if (!shadowRoot) return [];

  const lineNodes = shadowRoot.querySelectorAll<HTMLElement>(
    '[data-line][data-line-type="change-addition"], [data-line][data-line-type="change-deletion"]'
  );
  if (lineNodes.length === 0) return [];

  const containerRect = scrollContainer.getBoundingClientRect();
  const scrollTop = scrollContainer.scrollTop;
  const cardBottom = cardTop + cardHeight;

  const rawRuns: Array<{
    top: number;
    bottom: number;
    kind: 'addition' | 'deletion' | 'mixed';
  }> = [];

  for (const node of lineNodes) {
    const rect = node.getBoundingClientRect();
    if (rect.height <= 0) continue;
    const rawTop = rect.top - containerRect.top + scrollTop;
    const rawBottom = rawTop + rect.height;
    const top = Math.max(cardTop, Math.min(cardBottom, rawTop));
    const bottom = Math.max(top, Math.min(cardBottom, rawBottom));
    if (bottom <= top) continue;

    const kind: 'addition' | 'deletion' =
      node.getAttribute('data-line-type') === 'change-deletion' ? 'deletion' : 'addition';
    const prev = rawRuns[rawRuns.length - 1];
    if (prev && prev.kind === kind && top - prev.bottom <= CONTIGUOUS_LINE_GAP_PX) {
      prev.bottom = Math.max(prev.bottom, bottom);
    } else {
      rawRuns.push({ top, bottom, kind });
    }
  }

  if (rawRuns.length === 0) return [];

  let runs = rawRuns;
  if (runs.length > MAX_MEASURED_CHANGE_MARKS_PER_FILE) {
    const merged: typeof rawRuns = [];
    for (const run of runs) {
      const prev = merged[merged.length - 1];
      if (prev && run.top - prev.bottom <= CONTIGUOUS_LINE_GAP_PX) {
        prev.bottom = Math.max(prev.bottom, run.bottom);
        if (prev.kind !== run.kind) prev.kind = 'mixed';
      } else {
        merged.push({ ...run });
      }
    }
    runs = merged;
  }

  const denom = Math.max(1, scrollHeight);
  return runs.map((run) => ({
    topPct: clamp01(run.top / denom) * 100,
    heightPct: clamp01((run.bottom - run.top) / denom) * 100,
    kind: run.kind,
  }));
}

interface MeasuredDiffSection {
  readonly filePath: string;
  readonly topFraction: number;
  readonly heightFraction: number;
  readonly bodyTopFraction: number;
  readonly bodyHeightFraction: number;
  readonly open: boolean;
  readonly measuredMarks: readonly MinimapMeasuredChangeMark[];
}

interface ScrollMetrics {
  readonly scrollTop: number;
  readonly scrollHeight: number;
  readonly clientHeight: number;
  readonly trackHeight: number;
}

interface RenderedMark {
  readonly key: string;
  readonly topPct: number;
  readonly heightPct: number;
  readonly maxHeightPct?: number;
  readonly kind: 'addition' | 'deletion' | 'mixed' | 'selected';
}

function measureElementOffsetInScroll(
  element: HTMLElement,
  scrollContainer: HTMLElement
): { readonly top: number; readonly height: number } {
  const containerRect = scrollContainer.getBoundingClientRect();
  const elRect = element.getBoundingClientRect();
  if (elRect.height > 0 || containerRect.height > 0) {
    return {
      top: Math.max(0, elRect.top - containerRect.top + scrollContainer.scrollTop),
      height: elRect.height,
    };
  }
  return {
    top: Math.max(0, element.offsetTop),
    height: element.offsetHeight,
  };
}

export function WorktreeReviewMinimap(props: WorktreeReviewMinimapProps) {
  const { mode, scrollContainer, className } = props;
  const trackRef = useRef<HTMLDivElement | null>(null);
  const [metrics, setMetrics] = useState<ScrollMetrics>({
    scrollTop: 0,
    scrollHeight: 0,
    clientHeight: 0,
    trackHeight: 0,
  });
  const [sections, setSections] = useState<readonly MeasuredDiffSection[]>([]);
  const [codeBand, setCodeBand] = useState<{
    readonly top: number;
    readonly height: number;
  } | null>(null);
  const [dragging, setDragging] = useState(false);
  const [hoverState, setHoverState] = useState<{
    readonly y: number;
    readonly label: string;
  } | null>(null);

  const dragStateRef = useRef<{
    pointerId: number;
    grabOffsetPx: number;
  } | null>(null);

  const resetDragState = useCallback(() => {
    if (dragStateRef.current !== null) {
      dragStateRef.current = null;
      setDragging(false);
    }
  }, []);

  const setTrackNode = useCallback(
    (node: HTMLDivElement | null) => {
      trackRef.current = node;
      if (!node) {
        resetDragState();
        setHoverState(null);
      }
    },
    [resetDragState]
  );

  const propsRef = useRef(props);
  propsRef.current = props;

  const isDiffEmpty = mode === 'diff' && props.filePaths.length === 0;

  // End any active drag if the list becomes empty, scroll container swaps, or component unmounts.
  useEffect(() => {
    if (isDiffEmpty || !scrollContainer) {
      resetDragState();
      setHoverState(null);
    }
  }, [isDiffEmpty, resetDragState, scrollContainer]);

  useEffect(() => {
    return () => {
      dragStateRef.current = null;
    };
  }, []);

  useEffect(() => {
    if (!dragging || typeof window === 'undefined') return undefined;
    const handleGlobalEnd = () => {
      const active = dragStateRef.current;
      if (active && trackRef.current?.hasPointerCapture?.(active.pointerId)) {
        trackRef.current.releasePointerCapture?.(active.pointerId);
      }
      resetDragState();
    };
    window.addEventListener('pointerup', handleGlobalEnd);
    window.addEventListener('pointercancel', handleGlobalEnd);
    window.addEventListener('blur', handleGlobalEnd);
    return () => {
      window.removeEventListener('pointerup', handleGlobalEnd);
      window.removeEventListener('pointercancel', handleGlobalEnd);
      window.removeEventListener('blur', handleGlobalEnd);
    };
  }, [dragging, resetDragState]);

  const measureLayout = useCallback(() => {
    const current = propsRef.current;
    const scroller = current.scrollContainer;
    const track = trackRef.current;
    const trackHeight =
      track?.getBoundingClientRect().height || track?.clientHeight || scroller?.clientHeight || 0;

    if (!scroller) {
      setMetrics((prev) =>
        prev.scrollHeight === 0 && prev.trackHeight === trackHeight
          ? prev
          : { scrollTop: 0, scrollHeight: 0, clientHeight: 0, trackHeight }
      );
      if (current.mode === 'diff') setSections([]);
      else setCodeBand(null);
      return;
    }

    const scrollTop = scroller.scrollTop;
    const scrollHeight = scroller.scrollHeight;
    const clientHeight = scroller.clientHeight;

    setMetrics((prev) =>
      prev.scrollTop === scrollTop &&
      prev.scrollHeight === scrollHeight &&
      prev.clientHeight === clientHeight &&
      prev.trackHeight === trackHeight
        ? prev
        : { scrollTop, scrollHeight, clientHeight, trackHeight }
    );

    if (current.mode === 'diff') {
      const denom = Math.max(1, scrollHeight);
      const nextSections: MeasuredDiffSection[] = [];
      for (const filePath of current.filePaths) {
        const card = current.getCardElement(filePath);
        if (!card) continue;
        const { top, height } = measureElementOffsetInScroll(card, scroller);
        const headerEl = card.querySelector<HTMLElement>('[data-review-sticky-header]');
        const headerHeight = headerEl
          ? headerEl.getBoundingClientRect().height || headerEl.offsetHeight || 0
          : 0;
        const clampedHeader = Math.min(headerHeight, height);
        const bodyTop = top + clampedHeader;
        const bodyHeight = Math.max(0, height - clampedHeader);
        const isOpen = current.openByPath[filePath] !== false;
        const measuredMarks = isOpen
          ? collectRenderedDiffChangeMarks({
              card,
              scrollContainer: scroller,
              scrollHeight: denom,
              cardTop: bodyTop,
              cardHeight: bodyHeight,
            })
          : [];
        nextSections.push({
          filePath,
          topFraction: clamp01(top / denom),
          heightFraction: clamp01(height / denom),
          bodyTopFraction: clamp01(bodyTop / denom),
          bodyHeightFraction: clamp01(bodyHeight / denom),
          open: isOpen,
          measuredMarks,
        });
      }
      setSections(nextSections);
    } else {
      const codeEl = current.getCodeElement?.() ?? null;
      if (codeEl) {
        setCodeBand(measureElementOffsetInScroll(codeEl, scroller));
      } else {
        setCodeBand(null);
      }
    }
  }, []);

  const syncScrollOnly = useCallback(() => {
    const scroller = propsRef.current.scrollContainer;
    if (!scroller) return;
    const nextScrollTop = scroller.scrollTop;
    const nextScrollHeight = scroller.scrollHeight;
    const nextClientHeight = scroller.clientHeight;
    setMetrics((prev) => {
      if (
        prev.scrollTop === nextScrollTop &&
        prev.scrollHeight === nextScrollHeight &&
        prev.clientHeight === nextClientHeight
      ) {
        return prev;
      }
      return {
        ...prev,
        scrollTop: nextScrollTop,
        scrollHeight: nextScrollHeight,
        clientHeight: nextClientHeight,
      };
    });
  }, []);

  const diffPathsKey = mode === 'diff' ? props.filePaths.join('\0') : props.filePath;
  const diffLayoutVersion = mode === 'diff' ? (props.layoutVersion ?? 0) : props.totalLines;
  const openByPathDep = mode === 'diff' ? props.openByPath : null;
  const statsByPathDep = mode === 'diff' ? props.statsByPath : null;

  useLayoutEffect(() => {
    measureLayout();
    if (typeof requestAnimationFrame !== 'function') return undefined;
    const rafId = requestAnimationFrame(() => {
      measureLayout();
    });
    return () => {
      cancelAnimationFrame(rafId);
    };
  }, [
    measureLayout,
    scrollContainer,
    diffPathsKey,
    diffLayoutVersion,
    openByPathDep,
    statsByPathDep,
  ]);

  useEffect(() => {
    if (!scrollContainer) return undefined;

    let rafId = 0;
    const scheduleScrollSync = () => {
      if (dragStateRef.current) return;
      if (typeof requestAnimationFrame !== 'function') {
        syncScrollOnly();
        return;
      }
      if (rafId !== 0) return;
      rafId = requestAnimationFrame(() => {
        rafId = 0;
        syncScrollOnly();
      });
    };

    let layoutRafId = 0;
    const scheduleLayoutMeasure = () => {
      if (typeof requestAnimationFrame !== 'function') {
        measureLayout();
        return;
      }
      if (layoutRafId !== 0) return;
      layoutRafId = requestAnimationFrame(() => {
        layoutRafId = 0;
        measureLayout();
      });
    };

    scrollContainer.addEventListener('scroll', scheduleScrollSync, { passive: true });

    let resizeObserver: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined') {
      resizeObserver = new ResizeObserver(scheduleLayoutMeasure);
      resizeObserver.observe(scrollContainer);
      if (scrollContainer.firstElementChild) {
        resizeObserver.observe(scrollContainer.firstElementChild);
      }
      if (trackRef.current) {
        resizeObserver.observe(trackRef.current);
      }
    }

    return () => {
      scrollContainer.removeEventListener('scroll', scheduleScrollSync);
      resizeObserver?.disconnect();
      if (rafId !== 0 && typeof cancelAnimationFrame === 'function') {
        cancelAnimationFrame(rafId);
      }
      if (layoutRafId !== 0 && typeof cancelAnimationFrame === 'function') {
        cancelAnimationFrame(layoutRafId);
      }
    };
  }, [measureLayout, scrollContainer, syncScrollOnly, diffPathsKey]);

  const thumb = useMemo(
    () =>
      computeViewportThumb({
        scrollTop: metrics.scrollTop,
        scrollHeight: metrics.scrollHeight,
        clientHeight: metrics.clientHeight,
        trackHeight: metrics.trackHeight,
      }),
    [metrics.clientHeight, metrics.scrollHeight, metrics.scrollTop, metrics.trackHeight]
  );

  const renderedMarks = useMemo<readonly RenderedMark[]>(() => {
    if (props.mode === 'file') {
      if (props.totalLines <= 0) return [];
      const marker = computeFileLineRangeMarker({
        startLine: props.selectedLines.start,
        endLine: props.selectedLines.end,
        totalLines: props.totalLines,
        codeOffsetTop: codeBand?.top,
        codeHeight: codeBand?.height,
        scrollHeight: metrics.scrollHeight,
      });
      return [
        {
          key: `selected:${props.selectedLines.start}:${props.selectedLines.end}`,
          topPct: marker.topFraction * 100,
          heightPct: marker.heightFraction * 100,
          kind: 'selected',
        },
      ];
    }

    const marks: RenderedMark[] = [];
    for (const sec of sections) {
      if (sec.open && sec.measuredMarks.length > 0) {
        for (let i = 0; i < sec.measuredMarks.length; i += 1) {
          const dm = sec.measuredMarks[i]!;
          marks.push({
            key: `${sec.filePath}:dom:${i}`,
            topPct: dm.topPct,
            heightPct: dm.heightPct,
            kind: dm.kind,
          });
        }
        continue;
      }

      const stat = props.statsByPath.get(sec.filePath);
      if (!stat) continue;

      if (sec.open && stat.hunkMarks && stat.hunkMarks.length > 0 && sec.bodyHeightFraction > 0) {
        for (let i = 0; i < stat.hunkMarks.length; i += 1) {
          const hm = stat.hunkMarks[i]!;
          const topFraction = sec.bodyTopFraction + hm.startRatio * sec.bodyHeightFraction;
          const heightFraction = hm.heightRatio * sec.bodyHeightFraction;
          const kind =
            hm.hasAdditions && hm.hasDeletions
              ? 'mixed'
              : hm.hasAdditions
                ? 'addition'
                : 'deletion';
          marks.push({
            key: `${sec.filePath}:h:${i}`,
            topPct: topFraction * 100,
            heightPct: heightFraction * 100,
            kind,
          });
        }
        continue;
      }

      if (stat.additions > 0 || stat.deletions > 0) {
        const bandTop =
          sec.open && sec.bodyHeightFraction > 0 ? sec.bodyTopFraction : sec.topFraction;
        const bandHeight =
          sec.open && sec.bodyHeightFraction > 0 ? sec.bodyHeightFraction : sec.heightFraction;
        const bounds = computeCardSummaryMarkBounds(bandTop, bandHeight, sec.open);
        if (bounds.heightPct <= 0) continue;
        const kind =
          stat.additions > 0 && stat.deletions > 0
            ? 'mixed'
            : stat.additions > 0
              ? 'addition'
              : 'deletion';
        marks.push({
          key: `${sec.filePath}:summary`,
          topPct: bounds.topPct,
          heightPct: bounds.heightPct,
          maxHeightPct: bounds.maxHeightPct,
          kind,
        });
      }
    }
    return marks;
  }, [codeBand, metrics.scrollHeight, props, sections]);

  const resolveHoverLabel = useCallback(
    (relY: number, trackHeight: number): string | null => {
      if (trackHeight <= 0) return null;
      const fraction = clamp01(relY / trackHeight);
      const current = propsRef.current;

      if (current.mode === 'diff') {
        if (sections.length === 0) return null;
        let matched: MeasuredDiffSection | null = null;
        for (const sec of sections) {
          if (fraction >= sec.topFraction && fraction <= sec.topFraction + sec.heightFraction) {
            matched = sec;
            break;
          }
          if (fraction >= sec.topFraction) {
            matched = sec;
          }
        }
        const chosen = matched ?? sections[0]!;
        return getBasename(chosen.filePath);
      }

      if (current.totalLines <= 0) return null;
      let lineFraction = fraction;
      if (codeBand && codeBand.height > 0 && metrics.scrollHeight > 0) {
        const docY = fraction * metrics.scrollHeight;
        lineFraction = clamp01((docY - codeBand.top) / codeBand.height);
      }
      const lineNum = Math.max(
        1,
        Math.min(
          current.totalLines,
          Math.round(lineFraction * Math.max(0, current.totalLines - 1)) + 1
        )
      );
      return `L${lineNum}`;
    },
    [codeBand, metrics.scrollHeight, sections]
  );

  const applyPointerScroll = useCallback((clientY: number, grabOffsetPx: number | undefined) => {
    const scroller = propsRef.current.scrollContainer;
    const track = trackRef.current;
    if (!scroller || !track) return;

    const rect = track.getBoundingClientRect();
    const trackHeight = rect.height || track.clientHeight;
    if (trackHeight <= 0) return;

    const nextScrollTop = computeScrollTopFromPointer({
      pointerY: clientY,
      trackTop: rect.top,
      trackHeight,
      scrollHeight: scroller.scrollHeight,
      clientHeight: scroller.clientHeight,
      grabOffsetPx,
    });

    scroller.scrollTop = nextScrollTop;
    setMetrics({
      scrollTop: nextScrollTop,
      scrollHeight: scroller.scrollHeight,
      clientHeight: scroller.clientHeight,
      trackHeight,
    });
  }, []);

  const handlePointerDown = useCallback(
    (event: React.PointerEvent<HTMLDivElement>) => {
      if (event.button !== 0) return;
      const scroller = propsRef.current.scrollContainer;
      const track = trackRef.current;
      if (!scroller || !track) return;

      event.preventDefault();
      const rect = track.getBoundingClientRect();
      const trackHeight = rect.height || track.clientHeight;
      if (trackHeight <= 0) return;

      const currentThumb = computeViewportThumb({
        scrollTop: scroller.scrollTop,
        scrollHeight: scroller.scrollHeight,
        clientHeight: scroller.clientHeight,
        trackHeight,
      });

      const relY = event.clientY - rect.top;
      const hitThumb =
        currentThumb.scrollable &&
        relY >= currentThumb.top &&
        relY <= currentThumb.top + currentThumb.height;
      const grabOffsetPx = hitThumb ? relY - currentThumb.top : currentThumb.height / 2;

      dragStateRef.current = {
        pointerId: event.pointerId,
        grabOffsetPx,
      };
      setDragging(true);
      event.currentTarget.setPointerCapture?.(event.pointerId);

      if (!hitThumb) {
        applyPointerScroll(event.clientY, undefined);
      }

      const label = resolveHoverLabel(relY, trackHeight);
      if (label) {
        setHoverState({ y: relY, label });
      }
    },
    [applyPointerScroll, resolveHoverLabel]
  );

  const handlePointerMove = useCallback(
    (event: React.PointerEvent<HTMLDivElement>) => {
      const track = trackRef.current;
      if (!track) return;
      const rect = track.getBoundingClientRect();
      const trackHeight = rect.height || track.clientHeight;
      if (trackHeight <= 0) return;

      const relY = Math.max(0, Math.min(trackHeight, event.clientY - rect.top));
      const label = resolveHoverLabel(relY, trackHeight);
      if (label) {
        setHoverState({ y: relY, label });
      } else {
        setHoverState(null);
      }

      const activeDrag = dragStateRef.current;
      if (activeDrag && activeDrag.pointerId === event.pointerId) {
        applyPointerScroll(event.clientY, activeDrag.grabOffsetPx);
      }
    },
    [applyPointerScroll, resolveHoverLabel]
  );

  const finishDrag = useCallback(
    (event: React.PointerEvent<HTMLDivElement>) => {
      const activeDrag = dragStateRef.current;
      const isCancel = event.type === 'pointercancel' || event.type === 'lostpointercapture';
      if (!activeDrag) return;
      if (!isCancel && activeDrag.pointerId !== event.pointerId) return;
      resetDragState();
      if (event.currentTarget.hasPointerCapture?.(event.pointerId)) {
        event.currentTarget.releasePointerCapture?.(event.pointerId);
      }
      const track = trackRef.current;
      if (isCancel || !track) {
        setHoverState(null);
        return;
      }
      const rect = track.getBoundingClientRect();
      const inside =
        event.clientX >= rect.left &&
        event.clientX <= rect.right &&
        event.clientY >= rect.top &&
        event.clientY <= rect.bottom;
      if (!inside) {
        setHoverState(null);
      }
    },
    [resetDragState]
  );

  const handlePointerLeave = useCallback(() => {
    if (!dragStateRef.current) {
      setHoverState(null);
    }
  }, []);

  if (isDiffEmpty) {
    return null;
  }

  const maxScroll = Math.max(0, metrics.scrollHeight - metrics.clientHeight);
  const valueNow = maxScroll > 0 ? Math.round((metrics.scrollTop / maxScroll) * 100) : 0;

  const trackProps = stylex.props(
    styles.track,
    thumb.scrollable
      ? dragging
        ? styles.cursorGrabbing
        : styles.cursorPointer
      : styles.cursorDefault
  );

  return (
    <div
      ref={setTrackNode}
      role="scrollbar"
      aria-label={mode === 'diff' ? 'Diff overview minimap' : 'File overview minimap'}
      aria-orientation="vertical"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={valueNow}
      data-worktree-review-minimap={mode}
      data-dragging={dragging ? 'true' : undefined}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={finishDrag}
      onPointerCancel={finishDrag}
      onLostPointerCapture={finishDrag}
      onPointerLeave={handlePointerLeave}
      {...trackProps}
      className={cn(trackProps.className, className)}
    >
      {/* File boundary dividers (diff mode) */}
      {mode === 'diff'
        ? sections.map((sec, idx) =>
            idx > 0 ? (
              <div
                key={`div:${sec.filePath}`}
                aria-hidden="true"
                data-minimap-divider={sec.filePath}
                {...stylex.props(styles.divider)}
                style={{ top: `${sec.topFraction * 100}%` }}
              />
            ) : null
          )
        : null}

      {/* Hunk change ticks (diff mode) or selected line ticks (file mode) */}
      {renderedMarks.map((mark) => {
        const markStyle = {
          top: `${mark.topPct}%`,
          height: `${mark.heightPct}%`,
          ...(mark.maxHeightPct !== undefined ? { maxHeight: `${mark.maxHeightPct}%` } : {}),
        };
        if (mark.kind === 'mixed') {
          return (
            <div
              key={mark.key}
              aria-hidden="true"
              data-minimap-mark="mixed"
              {...stylex.props(styles.mixedMark)}
              style={markStyle}
            >
              <span {...stylex.props(styles.mixedHalfDel)} />
              <span {...stylex.props(styles.mixedHalfAdd)} />
            </div>
          );
        }

        return (
          <div
            key={mark.key}
            aria-hidden="true"
            data-minimap-mark={mark.kind}
            {...stylex.props(
              styles.markBase,
              mark.kind === 'selected'
                ? styles.markSelected
                : mark.kind === 'addition'
                  ? styles.markAddition
                  : styles.markDeletion
            )}
            style={markStyle}
          />
        );
      })}

      {/* Viewport thumb */}
      {thumb.scrollable ? (
        <div
          aria-hidden="true"
          data-minimap-thumb=""
          {...stylex.props(styles.thumb, dragging ? styles.thumbDragging : styles.thumbIdle)}
          style={{
            transform: `translateY(${thumb.top}px)`,
            height: `${thumb.height}px`,
          }}
        />
      ) : null}

      {/* Hover / drag preview label */}
      {hoverState ? (
        <div
          aria-hidden="true"
          data-minimap-hover-label=""
          {...stylex.props(styles.hoverLabel)}
          style={{
            top: `${Math.max(4, Math.min(Math.max(4, metrics.trackHeight - 24), hoverState.y - 11))}px`,
          }}
        >
          {hoverState.label}
        </div>
      ) : null}
    </div>
  );
}
