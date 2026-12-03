import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import * as stylex from '@stylexjs/stylex';
import type { CodeNavDiffOutlineFile, CodeNavSymbol } from '@lody/shared';
import type { DiffLineAnnotation, DiffTokenEventBaseProps, FileDiffMetadata } from '@pierre/diffs';
import { ChevronDown, ChevronRight } from 'lucide-react';
import { DiffViewer, type DiffViewerFileDiffInstance } from '@/ui/diff-viewer/diff-viewer';
import { Skeleton } from '@lody/ui/skeleton';
import { themeColors } from '../../style/theme-colors.stylex';
import {
  themeDuration,
  themeEasing,
  themeFontSize,
  themeFontWeight,
  themeLineHeight,
  themeRadius,
  themeSpace,
} from '../../style/theme-scale.stylex';
import type { FileDiffData } from '../sessions/session-conversation-diff-types';
import {
  buildFoldedLinesUnsafeCSS,
  collectDiffChangedNewLines,
  findFoldableBlocksInRange,
  formatFoldBlockLabel,
  splitSourceLines,
  type FoldableCodeBlock,
} from './worktree-review-code-folding';
import { extractFileDiffHunkMarks, type MinimapDiffHunkMark } from './worktree-review-minimap';
import {
  computeEnclosingExpandPlan,
  matchOutlineHunk,
  type EnclosingExpandPlan,
} from './worktree-review-nav-model';
import { formatCodeNavSymbolDisplayName } from './worktree-review-tree-model';

const DARK =
  ':where(.dark, .dark *, .dark-scope, .dark-scope *):not(:where(.light-scope, .light-scope *))';

const styles = stylex.create({
  hunkAnnotationBar: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: themeSpace[2],
    borderTopWidth: '1px',
    borderBottomWidth: '1px',
    borderTopStyle: 'solid',
    borderBottomStyle: 'solid',
    borderTopColor: 'color-mix(in oklab, hsl(var(--foreground) / 1) 7%, transparent)',
    borderBottomColor: 'color-mix(in oklab, hsl(var(--foreground) / 1) 7%, transparent)',
    backgroundColor: 'color-mix(in oklab, hsl(var(--foreground)) 4%, hsl(var(--background)))',
    paddingInline: themeSpace[3],
    paddingBlock: themeSpace[1],
    fontSize: '11.5px',
  },
  symbolTitle: {
    display: 'inline-flex',
    minWidth: 0,
    alignItems: 'center',
    gap: themeSpace[1.5],
    fontFamily: 'var(--font-mono)',
    fontWeight: themeFontWeight.medium,
    color: themeColors.primary,
  },
  truncate: {
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    whiteSpace: 'nowrap',
  },
  actionsRow: {
    display: 'flex',
    flexShrink: 0,
    alignItems: 'center',
    gap: themeSpace[1.5],
  },
  chipButton: {
    flexShrink: 0,
    borderRadius: '5px',
    borderWidth: '1px',
    borderStyle: 'solid',
    paddingInline: themeSpace[2],
    paddingBlock: themeSpace[0.5],
    fontSize: '11px',
    cursor: 'pointer',
    transitionProperty: 'color, background-color, border-color',
    transitionDuration: themeDuration[150],
    transitionTimingFunction: themeEasing['in-out'],
  },
  chipButtonDefault: {
    borderColor: themeColors.border,
    backgroundColor: {
      default: themeColors.background,
      ':hover': themeColors.hover,
    },
    color: {
      default: 'color-mix(in oklab, hsl(var(--foreground) / 1) 80%, transparent)',
      ':hover': themeColors.foreground,
    },
  },
  chipButtonExpanded: {
    borderColor: themeColors.primary,
    backgroundColor: 'color-mix(in oklab, hsl(var(--primary)) 13%, transparent)',
    color: themeColors.primary,
  },
  chipButtonCompact: {
    paddingInline: themeSpace[1.5],
  },
  chipButtonInlineFlex: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: themeSpace[1],
  },
  foldCollapsedRow: {
    display: 'flex',
    alignItems: 'center',
    borderTopWidth: '1px',
    borderBottomWidth: '1px',
    borderTopStyle: 'solid',
    borderBottomStyle: 'solid',
    borderTopColor: 'color-mix(in oklab, hsl(var(--foreground) / 1) 6%, transparent)',
    borderBottomColor: 'color-mix(in oklab, hsl(var(--foreground) / 1) 6%, transparent)',
    backgroundColor: 'color-mix(in oklab, hsl(var(--foreground)) 2.5%, hsl(var(--background)))',
    paddingBlock: '2px',
    paddingRight: themeSpace[3],
  },
  foldCollapsedButton: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: themeSpace[1],
    borderRadius: '5px',
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: {
      default: 'color-mix(in oklab, hsl(var(--foreground) / 1) 11%, transparent)',
      ':hover': 'color-mix(in oklab, hsl(var(--primary)) 45%, transparent)',
    },
    backgroundColor: {
      default: themeColors.background,
      ':hover': themeColors.hover,
    },
    paddingInline: themeSpace[2],
    paddingBlock: '1px',
    fontFamily: 'var(--font-mono)',
    fontSize: '11px',
    lineHeight: 1.35,
    color: {
      default: themeColors.mutedForeground,
      ':hover': themeColors.foreground,
    },
    cursor: 'pointer',
    transitionProperty: 'color, background-color, border-color',
    transitionDuration: themeDuration[150],
    transitionTimingFunction: themeEasing['in-out'],
  },
  foldExpandedRow: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'flex-end',
    paddingRight: themeSpace[3],
    paddingBlock: '1px',
  },
  foldExpandedButton: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: themeSpace[1],
    borderWidth: 0,
    borderStyle: 'none',
    borderRadius: '4px',
    paddingInline: themeSpace[1.5],
    paddingBlock: '0.5px',
    fontFamily: 'var(--font-mono)',
    fontSize: '10.5px',
    lineHeight: 1.3,
    backgroundColor: {
      default: 'transparent',
      ':hover': themeColors.hover,
    },
    color: {
      default: 'color-mix(in oklab, hsl(var(--muted-foreground) / 1) 75%, transparent)',
      ':hover': themeColors.foreground,
    },
    cursor: 'pointer',
    transitionProperty: 'color, background-color',
    transitionDuration: themeDuration[150],
    transitionTimingFunction: themeEasing['in-out'],
  },
  foldIconSm: {
    width: themeSpace[3],
    height: themeSpace[3],
    flexShrink: 0,
    opacity: 0.75,
  },
  foldIconXs: {
    width: themeSpace[2.5],
    height: themeSpace[2.5],
    flexShrink: 0,
    opacity: 0.75,
  },
  gutterIdeButton: {
    display: 'flex',
    width: themeSpace[5],
    height: themeSpace[5],
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 0,
    borderStyle: 'none',
    borderRadius: themeRadius.sm,
    padding: 0,
    fontSize: '11px',
    cursor: 'pointer',
    backgroundColor: {
      default: 'transparent',
      ':hover': themeColors.hover,
    },
    color: {
      default: themeColors.mutedForeground,
      ':hover': themeColors.primary,
    },
    transitionProperty: 'color, background-color',
    transitionDuration: themeDuration[150],
    transitionTimingFunction: themeEasing['in-out'],
  },
  card: {
    marginBottom: themeSpace[3.5],
    borderRadius: '10px',
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: {
      default: 'color-mix(in oklab, hsl(var(--foreground) / 1) 12%, transparent)',
      [DARK]: themeColors.border,
    },
    backgroundColor: themeColors.background,
  },
  stickyWrapper: {
    position: 'sticky',
    top: 0,
    zIndex: 20,
    backgroundColor: themeColors.background,
  },
  stickyWrapperOpen: {
    borderTopLeftRadius: '9px',
    borderTopRightRadius: '9px',
    boxShadow: {
      default: '0 2px 8px -4px rgba(0, 0, 0, 0.14)',
      [DARK]: '0 2px 10px -4px rgba(0, 0, 0, 0.5)',
    },
  },
  stickyWrapperClosed: {
    borderRadius: '9px',
  },
  cardHeaderRow: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: themeSpace[2],
    backgroundColor: 'color-mix(in oklab, hsl(var(--foreground)) 4%, hsl(var(--background)))',
    paddingInline: themeSpace[3],
    paddingBlock: themeSpace[2],
  },
  cardHeaderRowOpen: {
    borderTopLeftRadius: '9px',
    borderTopRightRadius: '9px',
    borderBottomWidth: '1px',
    borderBottomStyle: 'solid',
    borderBottomColor: themeColors.border,
  },
  cardHeaderRowClosed: {
    borderRadius: '9px',
  },
  cardToggleButton: {
    display: 'flex',
    minWidth: 0,
    flex: '1 1 0%',
    alignItems: 'center',
    gap: themeSpace[1.5],
    borderWidth: 0,
    borderStyle: 'none',
    backgroundColor: 'transparent',
    padding: 0,
    textAlign: 'left',
    cursor: 'pointer',
  },
  chevronIcon: {
    width: themeSpace[3.5],
    height: themeSpace[3.5],
    flexShrink: 0,
    color: themeColors.mutedForeground,
  },
  fileTitle: {
    minWidth: 0,
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    whiteSpace: 'nowrap',
    fontFamily: 'var(--font-mono)',
    fontSize: '12px',
    fontWeight: themeFontWeight.medium,
    color: themeColors.foreground,
  },
  fileDir: {
    fontWeight: themeFontWeight.normal,
    color: themeColors.mutedForeground,
  },
  cardHeaderRight: {
    display: 'flex',
    flexShrink: 0,
    alignItems: 'center',
    gap: themeSpace[2],
    fontSize: '11.5px',
  },
  diffCounts: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: themeSpace[1],
    fontFamily: 'var(--font-mono)',
    fontVariantNumeric: 'tabular-nums',
  },
  addText: { color: themeColors.githubAddition },
  delText: { color: themeColors.githubDeletion },
  primaryHunkBar: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: themeSpace[2],
    borderBottomWidth: '1px',
    borderBottomStyle: 'solid',
    borderBottomColor: 'color-mix(in oklab, hsl(var(--foreground) / 1) 7%, transparent)',
    backgroundColor: 'color-mix(in oklab, hsl(var(--foreground)) 3%, hsl(var(--background)))',
    paddingInline: themeSpace[3],
    paddingBlock: '5px',
    fontSize: '11.5px',
  },
  cardBody: {
    overflowX: 'auto',
    borderBottomLeftRadius: '9px',
    borderBottomRightRadius: '9px',
  },
  cardSkeletonStack: {
    display: 'flex',
    flexDirection: 'column',
    gap: themeSpace[1.5],
    paddingInline: themeSpace[4],
    paddingBlock: themeSpace[3],
  },
  cardNotice: {
    paddingInline: themeSpace[3],
    paddingBlock: themeSpace[2.5],
    fontSize: themeFontSize.xs,
    lineHeight: themeLineHeight.xs,
    color: themeColors.mutedForeground,
  },
  emptyState: {
    display: 'flex',
    height: '100%',
    alignItems: 'center',
    justifyContent: 'center',
    paddingInline: themeSpace[6],
    paddingBlock: themeSpace[10],
    fontSize: themeFontSize.sm,
    lineHeight: themeLineHeight.sm,
    color: themeColors.mutedForeground,
  },
  loadingWrap: {
    display: 'flex',
    flexDirection: 'column',
    gap: themeSpace[3],
    paddingTop: themeSpace[3.5],
  },
  loadingCard: {
    borderRadius: '10px',
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: themeColors.border,
    backgroundColor: themeColors.background,
    padding: themeSpace[4],
  },
  loadingLines: {
    marginTop: themeSpace[3],
    display: 'flex',
    flexDirection: 'column',
    gap: themeSpace[2],
  },
  diffViewRoot: {
    paddingTop: themeSpace[3.5],
  },
});

const EMPTY_ANNOTATIONS: DiffLineAnnotation<unknown>[] = [];

export const REVIEW_INTERACTIVE_TOKEN_UNSAFE_CSS = `
[data-line]:not([data-line-type="change-deletion"]) span[data-char] {
  cursor: pointer;
  border-radius: 2px;
}
[data-line]:not([data-line-type="change-deletion"]) span[data-char]:hover {
  background: color-mix(in oklab, hsl(var(--primary)) 16%, transparent);
  text-decoration: underline;
  text-decoration-style: dotted;
  text-underline-offset: 2px;
}
`;

/**
 * Reserves a dedicated 20px left utility lane inside `@pierre/diffs`'s
 * `[data-column-number]` cell (between the 4px change bar and right-aligned
 * line number text) and raises `[data-gutter-utility-slot]` above
 * `[data-line-number-content]` (`z-index: 1`) so line-level `↗ IDE` buttons
 * never overlap line numbers and always win pointer hit-testing.
 */
export const REVIEW_GUTTER_IDE_UNSAFE_CSS = `
[data-column-number] {
  padding-left: 28px !important;
}
[data-gutter-utility-slot] {
  left: 6px !important;
  right: auto !important;
  width: 20px !important;
  z-index: 5 !important;
  display: flex !important;
  align-items: center !important;
  justify-content: center !important;
  pointer-events: auto !important;
}
[data-gutter-utility-slot] ::slotted(*) {
  position: static !important;
  display: flex !important;
  align-items: center !important;
  justify-content: center !important;
  pointer-events: auto !important;
}
[data-column-number][data-line-type="change-deletion"] [data-gutter-utility-slot] {
  display: none !important;
}
`;

export interface WorktreeReviewDiffTokenClick {
  readonly filePath: string;
  readonly token: DiffTokenEventBaseProps;
  readonly event: MouseEvent;
}

export interface WorktreeReviewResolvedFileStats {
  readonly additions: number;
  readonly deletions: number;
  readonly firstLine: number;
  readonly hunkMarks?: readonly MinimapDiffHunkMark[];
}

interface HunkAnnotationMeta {
  readonly hunkIndex: number;
  readonly enclosing: CodeNavSymbol;
  readonly lineNumber: number;
}

type ReviewDiffAnnotationItem =
  | {
      readonly kind: 'hunk';
      readonly meta: HunkAnnotationMeta;
    }
  | {
      readonly kind: 'fold';
      readonly block: FoldableCodeBlock;
      readonly collapsed: boolean;
    };

interface ReviewDiffLineAnnotationMeta {
  readonly items: readonly ReviewDiffAnnotationItem[];
}

interface ExpandedFunctionEntry {
  readonly plan: EnclosingExpandPlan;
  readonly enclosing: CodeNavSymbol;
  readonly foldableBlocks: readonly FoldableCodeBlock[];
}

function splitPathParts(filePath: string): { dir: string; name: string } {
  const normalized = filePath.replace(/\\/g, '/');
  const idx = normalized.lastIndexOf('/');
  if (idx === -1) return { dir: '', name: normalized };
  return { dir: normalized.slice(0, idx + 1), name: normalized.slice(idx + 1) };
}

function computeFileDiffStats(data: FileDiffData | undefined): {
  additions: number;
  deletions: number;
  firstLine: number;
} {
  if (!data) return { additions: 0, deletions: 0, firstLine: 1 };
  if (data.status === 'ready-parsed') {
    let additions = 0;
    let deletions = 0;
    for (const hunk of data.fileDiff.hunks) {
      additions += hunk.additionLines;
      deletions += hunk.deletionLines;
    }
    const firstLine = data.fileDiff.hunks[0]?.additionStart ?? 1;
    return { additions, deletions, firstLine: Math.max(1, firstLine) };
  }
  return { additions: 0, deletions: 0, firstLine: 1 };
}

interface ReviewDiffFileCardProps {
  readonly filePath: string;
  readonly data: FileDiffData | undefined;
  readonly outlineFile: CodeNavDiffOutlineFile | undefined;
  readonly additionsOverride?: number;
  readonly deletionsOverride?: number;
  readonly renderContent: boolean;
  readonly open: boolean;
  readonly diffStyle: 'unified' | 'split';
  readonly initialExpandPrimary?: boolean;
  readonly onOpenChange: (filePath: string, nextOpen: boolean) => void;
  readonly codeNavSupported: boolean;
  readonly canOpenInIde: boolean;
  readonly onTokenClick: (payload: WorktreeReviewDiffTokenClick) => void;
  readonly onOpenInIde: (filePath: string, line?: number) => void;
  readonly onCardRef: (filePath: string, node: HTMLElement | null) => void;
  readonly onStatsResolved?: (filePath: string, stats: WorktreeReviewResolvedFileStats) => void;
  readonly onLayoutChange?: () => void;
}

function getEnclosingFunctionKey(
  enclosing: Pick<CodeNavSymbol, 'name' | 'startLine' | 'endLine'>
): string {
  return `${enclosing.startLine}:${enclosing.endLine}:${enclosing.name}`;
}

const ReviewDiffFileCard = memo(function ReviewDiffFileCard({
  filePath,
  data,
  outlineFile,
  additionsOverride,
  deletionsOverride,
  renderContent,
  open,
  diffStyle,
  initialExpandPrimary = false,
  onOpenChange,
  codeNavSupported,
  canOpenInIde,
  onTokenClick,
  onOpenInIde,
  onCardRef,
  onStatsResolved,
  onLayoutChange,
}: ReviewDiffFileCardProps) {
  const instanceRef = useRef<DiffViewerFileDiffInstance | null>(null);
  const [hasInstance, setHasInstance] = useState(false);
  const autoExpandedRef = useRef(false);
  const expandingFnsRef = useRef(new Set<string>());
  const [renderedMeta, setRenderedMeta] = useState<FileDiffMetadata | null>(
    data?.status === 'ready-parsed' ? data.fileDiff : null
  );
  // Maps enclosing function key -> applied expand plan + detected foldable blocks
  // so multi-hunk functions stay synchronized and collapse restores every gap cleanly.
  const [expandedFunctions, setExpandedFunctions] = useState<
    ReadonlyMap<string, ExpandedFunctionEntry>
  >(() => new Map());
  // Folded block IDs explicitly unfolded by the user; freshly expanded functions
  // default to having all qualifying unchanged `{ ... }` / `[ ... ]` blocks folded.
  const [unfoldedBlockIds, setUnfoldedBlockIds] = useState<ReadonlySet<string>>(() => new Set());

  useEffect(() => {
    autoExpandedRef.current = false;
    expandingFnsRef.current.clear();
    setExpandedFunctions(new Map());
    setUnfoldedBlockIds(new Set());
    if (data?.status === 'ready-parsed') {
      setRenderedMeta(data.fileDiff);
    } else {
      setRenderedMeta(null);
    }
  }, [data]);

  // Collapsing the card unmounts the `@pierre/diffs` FileDiff instance (which owns
  // context expansion state), so reset expanded function and fold-block state on
  // close so reopening never desyncs header controls/CSS from the fresh instance.
  useEffect(() => {
    if (!open) {
      expandingFnsRef.current.clear();
      setExpandedFunctions((prev) => (prev.size === 0 ? prev : new Map()));
      setUnfoldedBlockIds((prev) => (prev.size === 0 ? prev : new Set()));
      setHasInstance(false);
      onLayoutChange?.();
    }
  }, [onLayoutChange, open]);

  const handleDiffInstanceReady = useCallback(
    (instance: DiffViewerFileDiffInstance | null) => {
      const prevInstance = instanceRef.current;
      instanceRef.current = instance;
      setHasInstance(instance !== null);
      // Viewport overscan unmount or card collapse tears down the Pierre FileDiff
      // instance (which holds hunk expansion state). Clear our mirrored expansion
      // and fold state whenever the instance detaches or is replaced so the header
      // controls never desync from a freshly mounted collapsed instance.
      if (instance === null || (prevInstance !== null && prevInstance !== instance)) {
        expandingFnsRef.current.clear();
        setExpandedFunctions((prev) => (prev.size === 0 ? prev : new Map()));
        setUnfoldedBlockIds((prev) => (prev.size === 0 ? prev : new Set()));
        onLayoutChange?.();
      }
      const meta = instance?.fileDiff ?? null;
      if (meta) {
        setRenderedMeta((prev) => (prev === meta ? prev : meta));
        let additions = 0;
        let deletions = 0;
        for (const hunk of meta.hunks) {
          additions += hunk.additionLines;
          deletions += hunk.deletionLines;
        }
        onStatsResolved?.(filePath, {
          additions,
          deletions,
          firstLine: Math.max(1, meta.hunks[0]?.additionStart ?? 1),
          hunkMarks: extractFileDiffHunkMarks(meta),
        });
      }
    },
    [filePath, onLayoutChange, onStatsResolved]
  );

  const inlineLoadDiffFiles = useMemo(() => {
    if (data?.status !== 'ready') return undefined;
    const oldText = data.oldSnapshot.kind === 'text' ? data.oldSnapshot.text : '';
    const newText = data.newSnapshot.kind === 'text' ? data.newSnapshot.text : '';
    return async () => ({
      oldFile: { name: filePath, contents: oldText },
      newFile: { name: filePath, contents: newText },
    });
  }, [data, filePath]);

  const diffOptions = useMemo(() => {
    if (data?.status === 'ready-parsed' && data.loadDiffFiles) {
      return { loadDiffFiles: data.loadDiffFiles };
    }
    if (inlineLoadDiffFiles) {
      return { loadDiffFiles: inlineLoadDiffFiles };
    }
    return undefined;
  }, [data, inlineLoadDiffFiles]);

  const handleToggleExpandFunction = useCallback(
    async (hunkIndex: number, enclosing: CodeNavSymbol) => {
      const instance = instanceRef.current;
      const meta = instance?.fileDiff ?? renderedMeta;
      if (!instance || !meta) return;

      const fnKey = getEnclosingFunctionKey(enclosing);
      const applied = expandedFunctions.get(fnKey);
      if (applied) {
        for (const step of applied.plan.steps) {
          if (step.lines > 0) {
            instance.expandHunk(step.gapIndex, step.direction, -step.lines);
          }
        }
        setExpandedFunctions((prev) => {
          const next = new Map(prev);
          next.delete(fnKey);
          return next;
        });
        if (applied.foldableBlocks.length > 0) {
          setUnfoldedBlockIds((prev) => {
            if (prev.size === 0) return prev;
            const next = new Set(prev);
            for (const block of applied.foldableBlocks) {
              next.delete(block.id);
            }
            return next;
          });
        }
        onLayoutChange?.();
        return;
      }

      if (expandingFnsRef.current.has(fnKey)) return;
      expandingFnsRef.current.add(fnKey);
      try {
        // Hydrate partial diffs first so expandHunk reveals full function lines cleanly.
        if (meta.isPartial && diffOptions?.loadDiffFiles) {
          try {
            await instance.prepareForEditing();
          } catch {
            // Fall through; expandHunk still triggers hydration if available.
          }
        }
        if (instanceRef.current !== instance) return;

        const activeMeta = instance.fileDiff ?? meta;
        const plan = computeEnclosingExpandPlan(activeMeta, hunkIndex, enclosing);
        if (!plan) return;

        const sourceLines =
          !activeMeta.isPartial && activeMeta.additionLines.length > 0
            ? activeMeta.additionLines
            : data?.status === 'ready' && data.newSnapshot.kind === 'text'
              ? splitSourceLines(data.newSnapshot.text)
              : null;
        const changedLines = collectDiffChangedNewLines(activeMeta);
        const foldableBlocks = sourceLines
          ? findFoldableBlocksInRange(sourceLines, {
              startLine: enclosing.startLine,
              endLine: enclosing.endLine,
              changedLines,
            })
          : [];

        for (const step of plan.steps) {
          if (step.lines > 0) {
            instance.expandHunk(step.gapIndex, step.direction, step.lines);
          }
        }
        setExpandedFunctions((prev) => {
          const next = new Map(prev);
          next.set(fnKey, { plan, enclosing, foldableBlocks });
          return next;
        });
        if (foldableBlocks.length > 0) {
          setUnfoldedBlockIds((prev) => {
            if (prev.size === 0) return prev;
            const next = new Set(prev);
            for (const block of foldableBlocks) {
              next.delete(block.id);
            }
            return next;
          });
        }
        onLayoutChange?.();
      } finally {
        expandingFnsRef.current.delete(fnKey);
      }
    },
    [data, diffOptions?.loadDiffFiles, expandedFunctions, onLayoutChange, renderedMeta]
  );

  const handleToggleFoldBlock = useCallback(
    (blockId: string) => {
      setUnfoldedBlockIds((prev) => {
        const next = new Set(prev);
        if (next.has(blockId)) next.delete(blockId);
        else next.add(blockId);
        return next;
      });
      onLayoutChange?.();
    },
    [onLayoutChange]
  );

  const handleToggleAllFoldsForFunction = useCallback(
    (fnKey: string) => {
      const entry = expandedFunctions.get(fnKey);
      if (!entry || entry.foldableBlocks.length === 0) return;
      setUnfoldedBlockIds((prev) => {
        const anyCollapsed = entry.foldableBlocks.some((block) => !prev.has(block.id));
        const next = new Set(prev);
        for (const block of entry.foldableBlocks) {
          if (anyCollapsed) next.add(block.id);
          else next.delete(block.id);
        }
        return next;
      });
      onLayoutChange?.();
    },
    [expandedFunctions, onLayoutChange]
  );

  // Hunk 0 enclosing bar renders inside the sticky card header;
  // hunks 1..N render via DiffViewer lineAnnotations inside the diff.
  const primaryOutlineHunk = useMemo(() => {
    if (!outlineFile) return undefined;
    if (renderedMeta) {
      return matchOutlineHunk(renderedMeta, 0, outlineFile);
    }
    return outlineFile.hunks[0];
  }, [outlineFile, renderedMeta]);

  const primaryEnclosing = primaryOutlineHunk?.enclosing;

  useEffect(() => {
    if (!initialExpandPrimary || autoExpandedRef.current) return;
    if (!open || !renderedMeta || !primaryEnclosing || !hasInstance || !instanceRef.current) return;
    autoExpandedRef.current = true;
    void handleToggleExpandFunction(0, primaryEnclosing);
  }, [
    handleToggleExpandFunction,
    hasInstance,
    initialExpandPrimary,
    open,
    primaryEnclosing,
    renderedMeta,
  ]);

  const activeFoldBlocks = useMemo<readonly FoldableCodeBlock[]>(() => {
    if (diffStyle !== 'unified' || expandedFunctions.size === 0) return [];
    const seenIds = new Set<string>();
    const seenOpenLines = new Set<number>();
    const result: FoldableCodeBlock[] = [];
    for (const entry of expandedFunctions.values()) {
      for (const block of entry.foldableBlocks) {
        if (seenIds.has(block.id) || seenOpenLines.has(block.openLine)) continue;
        seenIds.add(block.id);
        seenOpenLines.add(block.openLine);
        result.push(block);
      }
    }
    result.sort((a, b) => a.openLine - b.openLine);
    return result;
  }, [diffStyle, expandedFunctions]);

  const collapsedFoldBlocks = useMemo(
    () => activeFoldBlocks.filter((block) => !unfoldedBlockIds.has(block.id)),
    [activeFoldBlocks, unfoldedBlockIds]
  );

  // Merge secondary hunk enclosing bars AND code-folding bars by lineNumber using a
  // discriminated union so `@pierre/diffs` never receives colliding annotation slots.
  const mergedAnnotations = useMemo<DiffLineAnnotation<unknown>[]>(() => {
    const byLine = new Map<number, ReviewDiffAnnotationItem[]>();
    const pushItem = (lineNumber: number, item: ReviewDiffAnnotationItem) => {
      const list = byLine.get(lineNumber) ?? [];
      list.push(item);
      byLine.set(lineNumber, list);
    };

    if (renderedMeta && outlineFile && renderedMeta.hunks.length > 1) {
      for (let hunkIndex = 1; hunkIndex < renderedMeta.hunks.length; hunkIndex += 1) {
        const hunk = renderedMeta.hunks[hunkIndex]!;
        const outlineHunk = matchOutlineHunk(renderedMeta, hunkIndex, outlineFile);
        if (!outlineHunk?.enclosing) continue;
        if (hunk.additionCount <= 0) continue;
        pushItem(hunk.additionStart, {
          kind: 'hunk',
          meta: {
            hunkIndex,
            enclosing: outlineHunk.enclosing,
            lineNumber: Math.max(1, outlineHunk.startLine || hunk.additionStart),
          },
        });
      }
    }

    if (diffStyle === 'unified') {
      for (const block of activeFoldBlocks) {
        pushItem(block.openLine, {
          kind: 'fold',
          block,
          collapsed: !unfoldedBlockIds.has(block.id),
        });
      }
    }

    if (byLine.size === 0) return EMPTY_ANNOTATIONS;

    const sortedLines = Array.from(byLine.keys()).sort((a, b) => a - b);
    const list: DiffLineAnnotation<ReviewDiffLineAnnotationMeta>[] = sortedLines.map(
      (lineNumber) => ({
        side: 'additions',
        lineNumber,
        metadata: {
          items: byLine.get(lineNumber)!,
        },
      })
    );
    return list as DiffLineAnnotation<unknown>[];
  }, [activeFoldBlocks, diffStyle, outlineFile, renderedMeta, unfoldedBlockIds]);

  const renderMergedAnnotation = useCallback(
    (annotation: DiffLineAnnotation<unknown>) => {
      const meta = annotation.metadata as ReviewDiffLineAnnotationMeta | undefined;
      if (!meta || meta.items.length === 0) return null;

      return (
        <div>
          {meta.items.map((item) => {
            if (item.kind === 'hunk') {
              const hunkMeta = item.meta;
              const fnKey = getEnclosingFunctionKey(hunkMeta.enclosing);
              const expandedEntry = expandedFunctions.get(fnKey);
              const isExpanded = expandedEntry !== undefined;
              const foldableCount =
                diffStyle === 'unified' ? (expandedEntry?.foldableBlocks.length ?? 0) : 0;
              const collapsedCount =
                diffStyle === 'unified' && expandedEntry
                  ? expandedEntry.foldableBlocks.filter((b) => !unfoldedBlockIds.has(b.id)).length
                  : 0;
              const canHydratePartial =
                !renderedMeta?.isPartial || Boolean(diffOptions?.loadDiffFiles);
              const canExpand =
                renderedMeta !== null &&
                canHydratePartial &&
                (isExpanded ||
                  computeEnclosingExpandPlan(
                    renderedMeta,
                    hunkMeta.hunkIndex,
                    hunkMeta.enclosing
                  ) !== null);
              const displayName = formatCodeNavSymbolDisplayName(hunkMeta.enclosing);
              return (
                <div
                  key={`hunk:${hunkMeta.hunkIndex}:${fnKey}`}
                  {...stylex.props(styles.hunkAnnotationBar)}
                >
                  <span {...stylex.props(styles.symbolTitle)} title={displayName}>
                    <span>ƒ</span>
                    <span {...stylex.props(styles.truncate)}>{displayName}</span>
                  </span>
                  <div {...stylex.props(styles.actionsRow)}>
                    {isExpanded && foldableCount > 0 ? (
                      <button
                        type="button"
                        data-review-toggle-folds={`${filePath}:${fnKey}`}
                        onClick={() => handleToggleAllFoldsForFunction(fnKey)}
                        {...stylex.props(styles.chipButton, styles.chipButtonDefault)}
                      >
                        {collapsedCount > 0 ? `展开块 (${collapsedCount})` : '折叠块'}
                      </button>
                    ) : null}
                    {canExpand ? (
                      <button
                        type="button"
                        onClick={() =>
                          void handleToggleExpandFunction(hunkMeta.hunkIndex, hunkMeta.enclosing)
                        }
                        {...stylex.props(
                          styles.chipButton,
                          isExpanded ? styles.chipButtonExpanded : styles.chipButtonDefault
                        )}
                      >
                        {isExpanded ? '收起函数' : '展开整函数'}
                      </button>
                    ) : null}
                    {canOpenInIde ? (
                      <button
                        type="button"
                        onClick={() => onOpenInIde(filePath, hunkMeta.lineNumber)}
                        {...stylex.props(
                          styles.chipButton,
                          styles.chipButtonDefault,
                          styles.chipButtonCompact
                        )}
                      >
                        ↗ IDE
                      </button>
                    ) : null}
                  </div>
                </div>
              );
            }

            const { block, collapsed } = item;
            if (collapsed) {
              const indentRem = Math.min(18, Math.max(0, block.indentColumns)) * 0.45 + 0.65;
              return (
                <div key={`fold:${block.id}`} {...stylex.props(styles.foldCollapsedRow)}>
                  <button
                    type="button"
                    data-review-fold-bar={block.id}
                    data-fold-state="collapsed"
                    onClick={() => handleToggleFoldBlock(block.id)}
                    {...stylex.props(styles.foldCollapsedButton)}
                    style={{ marginLeft: `${indentRem}rem` }}
                  >
                    <ChevronRight {...stylex.props(styles.foldIconSm)} aria-hidden="true" />
                    <span>{formatFoldBlockLabel(block)}</span>
                  </button>
                </div>
              );
            }

            return (
              <div key={`fold:${block.id}`} {...stylex.props(styles.foldExpandedRow)}>
                <button
                  type="button"
                  data-review-fold-bar={block.id}
                  data-fold-state="expanded"
                  onClick={() => handleToggleFoldBlock(block.id)}
                  {...stylex.props(styles.foldExpandedButton)}
                >
                  <ChevronDown {...stylex.props(styles.foldIconXs)} aria-hidden="true" />
                  <span>
                    收起{' '}
                    {block.kind === 'bracket'
                      ? `[ ${block.hiddenLineCount} 行 ]`
                      : `{ ${block.hiddenLineCount} 行 }`}
                  </span>
                </button>
              </div>
            );
          })}
        </div>
      );
    },
    [
      canOpenInIde,
      diffOptions?.loadDiffFiles,
      diffStyle,
      expandedFunctions,
      filePath,
      handleToggleAllFoldsForFunction,
      handleToggleExpandFunction,
      handleToggleFoldBlock,
      onOpenInIde,
      renderedMeta,
      unfoldedBlockIds,
    ]
  );

  const renderLineIdeUtility = useCallback(
    (getHoveredLine: () => { lineNumber: number; side?: string } | undefined) => {
      if (!canOpenInIde) return null;
      return (
        <button
          type="button"
          title="↗ IDE"
          aria-label="Open line in IDE"
          onClick={(event) => {
            event.stopPropagation();
            const hovered = getHoveredLine();
            if (!hovered || hovered.side === 'deletions') return;
            onOpenInIde(filePath, hovered.lineNumber);
          }}
          {...stylex.props(styles.gutterIdeButton)}
        >
          ↗
        </button>
      );
    },
    [canOpenInIde, filePath, onOpenInIde]
  );

  const handleTokenClick = useCallback(
    (token: DiffTokenEventBaseProps, event: MouseEvent) => {
      onTokenClick({ filePath, token, event });
    },
    [filePath, onTokenClick]
  );

  const fallbackStats = useMemo(() => computeFileDiffStats(data), [data]);
  const resolvedStats = useMemo(() => {
    if (renderedMeta) {
      let additions = 0;
      let deletions = 0;
      for (const hunk of renderedMeta.hunks) {
        additions += hunk.additionLines;
        deletions += hunk.deletionLines;
      }
      return {
        additions,
        deletions,
        firstLine: Math.max(1, renderedMeta.hunks[0]?.additionStart ?? 1),
      };
    }
    return fallbackStats;
  }, [fallbackStats, renderedMeta]);

  const additions = additionsOverride ?? resolvedStats.additions;
  const deletions = deletionsOverride ?? resolvedStats.deletions;
  const primaryLine =
    primaryOutlineHunk?.startLine && primaryOutlineHunk.startLine > 0
      ? primaryOutlineHunk.startLine
      : resolvedStats.firstLine;
  const { dir, name } = splitPathParts(filePath);

  const primaryFnKey = primaryEnclosing ? getEnclosingFunctionKey(primaryEnclosing) : null;
  const primaryExpandedEntry = primaryFnKey ? expandedFunctions.get(primaryFnKey) : undefined;
  const primaryExpanded = primaryExpandedEntry !== undefined;
  const primaryFoldableCount =
    diffStyle === 'unified' ? (primaryExpandedEntry?.foldableBlocks.length ?? 0) : 0;
  const primaryCollapsedCount =
    diffStyle === 'unified' && primaryExpandedEntry
      ? primaryExpandedEntry.foldableBlocks.filter((b) => !unfoldedBlockIds.has(b.id)).length
      : 0;
  const canHydratePrimaryPartial = !renderedMeta?.isPartial || Boolean(diffOptions?.loadDiffFiles);
  const canExpandPrimary =
    Boolean(primaryEnclosing) &&
    renderedMeta !== null &&
    canHydratePrimaryPartial &&
    (primaryExpanded || computeEnclosingExpandPlan(renderedMeta, 0, primaryEnclosing!) !== null);

  const foldUnsafeCSS = useMemo(
    () => buildFoldedLinesUnsafeCSS(collapsedFoldBlocks, diffStyle),
    [collapsedFoldBlocks, diffStyle]
  );

  const combinedUnsafeCSS = useMemo(() => {
    const parts: string[] = [];
    if (codeNavSupported) parts.push(REVIEW_INTERACTIVE_TOKEN_UNSAFE_CSS);
    if (canOpenInIde) parts.push(REVIEW_GUTTER_IDE_UNSAFE_CSS);
    if (foldUnsafeCSS) parts.push(foldUnsafeCSS);
    return parts.length > 0 ? parts.join('\n') : undefined;
  }, [canOpenInIde, codeNavSupported, foldUnsafeCSS]);

  const primaryDisplayName = primaryEnclosing
    ? formatCodeNavSymbolDisplayName(primaryEnclosing)
    : null;

  return (
    <section
      ref={(node) => onCardRef(filePath, node)}
      data-diff-path={filePath}
      data-review-file-card={filePath}
      {...stylex.props(styles.card)}
    >
      <div
        data-review-sticky-header={filePath}
        {...stylex.props(
          styles.stickyWrapper,
          open ? styles.stickyWrapperOpen : styles.stickyWrapperClosed
        )}
      >
        <div
          {...stylex.props(
            styles.cardHeaderRow,
            open ? styles.cardHeaderRowOpen : styles.cardHeaderRowClosed
          )}
        >
          <button
            type="button"
            onClick={() => onOpenChange(filePath, !open)}
            {...stylex.props(styles.cardToggleButton)}
          >
            {open ? (
              <ChevronDown {...stylex.props(styles.chevronIcon)} aria-hidden="true" />
            ) : (
              <ChevronRight {...stylex.props(styles.chevronIcon)} aria-hidden="true" />
            )}
            <span {...stylex.props(styles.fileTitle)} title={filePath}>
              {dir ? <span {...stylex.props(styles.fileDir)}>{dir}</span> : null}
              {name}
            </span>
          </button>

          <div {...stylex.props(styles.cardHeaderRight)}>
            {(additions > 0 || deletions > 0) && (
              <span {...stylex.props(styles.diffCounts)}>
                {additions > 0 && <span {...stylex.props(styles.addText)}>+{additions}</span>}
                {deletions > 0 && <span {...stylex.props(styles.delText)}>-{deletions}</span>}
              </span>
            )}
            {canOpenInIde ? (
              <button
                type="button"
                data-card-open-ide={filePath}
                onClick={() => onOpenInIde(filePath, primaryLine)}
                {...stylex.props(
                  styles.chipButton,
                  styles.chipButtonDefault,
                  styles.chipButtonInlineFlex
                )}
              >
                ↗ IDE
              </button>
            ) : null}
          </div>
        </div>

        {open && primaryEnclosing && primaryDisplayName ? (
          <div data-review-hunk-bar={filePath} {...stylex.props(styles.primaryHunkBar)}>
            <span {...stylex.props(styles.symbolTitle)} title={primaryDisplayName}>
              <span>ƒ</span>
              <span {...stylex.props(styles.truncate)}>{primaryDisplayName}</span>
            </span>
            <div {...stylex.props(styles.actionsRow)}>
              {primaryExpanded && primaryFoldableCount > 0 && primaryFnKey ? (
                <button
                  type="button"
                  data-review-toggle-folds={filePath}
                  onClick={() => handleToggleAllFoldsForFunction(primaryFnKey)}
                  {...stylex.props(styles.chipButton, styles.chipButtonDefault)}
                >
                  {primaryCollapsedCount > 0 ? `展开块 (${primaryCollapsedCount})` : '折叠块'}
                </button>
              ) : null}
              {canExpandPrimary ? (
                <button
                  type="button"
                  data-expand-function={filePath}
                  onClick={() => void handleToggleExpandFunction(0, primaryEnclosing)}
                  {...stylex.props(
                    styles.chipButton,
                    primaryExpanded ? styles.chipButtonExpanded : styles.chipButtonDefault
                  )}
                >
                  {primaryExpanded ? '收起函数' : '展开整函数'}
                </button>
              ) : null}
            </div>
          </div>
        ) : null}
      </div>

      {open ? (
        <div {...stylex.props(styles.cardBody)}>
          {!data ? (
            <div {...stylex.props(styles.cardSkeletonStack)}>
              <Skeleton width="90%" height={12} />
              <Skeleton width="76%" height={12} />
              <Skeleton width="84%" height={12} />
            </div>
          ) : data.status === 'error' ? (
            <div {...stylex.props(styles.cardNotice)}>{data.message}</div>
          ) : data.status === 'ready' &&
            (data.oldSnapshot.kind === 'binary' ||
              data.newSnapshot.kind === 'binary' ||
              data.oldSnapshot.kind === 'large' ||
              data.newSnapshot.kind === 'large' ||
              data.oldSnapshot.kind === 'filtered' ||
              data.newSnapshot.kind === 'filtered') ? (
            <div {...stylex.props(styles.cardNotice)}>
              {data.oldSnapshot.kind === 'binary' || data.newSnapshot.kind === 'binary'
                ? 'Binary file'
                : data.oldSnapshot.kind === 'large' || data.newSnapshot.kind === 'large'
                  ? 'File too large to diff'
                  : 'Diff filtered'}
            </div>
          ) : (
            <DiffViewer
              showHeader={false}
              renderContent={renderContent}
              path={filePath}
              oldText={
                data.status === 'ready' && data.oldSnapshot.kind === 'text'
                  ? data.oldSnapshot.text
                  : ''
              }
              newText={
                data.status === 'ready' && data.newSnapshot.kind === 'text'
                  ? data.newSnapshot.text
                  : ''
              }
              preparsedDiff={data.status === 'ready-parsed' ? data.fileDiff : undefined}
              preparsedOldTextLength={
                data.status === 'ready-parsed' ? data.oldTextLength : undefined
              }
              preparsedNewTextLength={
                data.status === 'ready-parsed' ? data.newTextLength : undefined
              }
              lazyTextDiffSource={data.status === 'ready-text-source' ? data.source : undefined}
              diffStyle={diffStyle}
              options={diffOptions}
              cachePrerenderedHtml={false}
              onTokenClick={codeNavSupported ? handleTokenClick : undefined}
              onDiffInstanceReady={handleDiffInstanceReady}
              lineAnnotations={mergedAnnotations}
              renderAnnotation={renderMergedAnnotation}
              renderGutterUtility={canOpenInIde ? renderLineIdeUtility : undefined}
              unsafeCSS={combinedUnsafeCSS}
            />
          )}
        </div>
      ) : null}
    </section>
  );
});

export interface WorktreeReviewDiffViewProps {
  readonly filePaths: readonly string[];
  readonly resolvedByPath: Readonly<Record<string, FileDiffData>>;
  readonly visiblePaths: ReadonlySet<string>;
  readonly outlineByPath: ReadonlyMap<string, CodeNavDiffOutlineFile>;
  readonly statsByPath: ReadonlyMap<string, WorktreeReviewResolvedFileStats>;
  readonly openByPath: Readonly<Record<string, boolean>>;
  readonly diffStyle?: 'unified' | 'split';
  /** Optional Storybook/test hint to auto-expand the primary enclosing function of matching paths. */
  readonly initialExpandedPaths?: ReadonlySet<string>;
  readonly onOpenChange: (filePath: string, nextOpen: boolean) => void;
  readonly loading: boolean;
  readonly emptyMessage: string | null;
  readonly codeNavSupported: boolean;
  readonly canOpenInIde: boolean;
  readonly onTokenClick: (payload: WorktreeReviewDiffTokenClick) => void;
  readonly onOpenInIde: (filePath: string, line?: number) => void;
  readonly onCardRef: (filePath: string, node: HTMLElement | null) => void;
  readonly onStatsResolved: (filePath: string, stats: WorktreeReviewResolvedFileStats) => void;
  readonly onLayoutChange?: () => void;
}

export function WorktreeReviewDiffView({
  filePaths,
  resolvedByPath,
  visiblePaths,
  outlineByPath,
  statsByPath,
  openByPath,
  diffStyle = 'unified',
  initialExpandedPaths,
  onOpenChange,
  loading,
  emptyMessage,
  codeNavSupported,
  canOpenInIde,
  onTokenClick,
  onOpenInIde,
  onCardRef,
  onStatsResolved,
  onLayoutChange,
}: WorktreeReviewDiffViewProps) {
  if (emptyMessage !== null) {
    return <div {...stylex.props(styles.emptyState)}>{emptyMessage}</div>;
  }

  if (loading && filePaths.length === 0) {
    return (
      <div {...stylex.props(styles.loadingWrap)}>
        <div {...stylex.props(styles.loadingCard)}>
          <Skeleton width="42%" height={14} />
          <div {...stylex.props(styles.loadingLines)}>
            <Skeleton width="95%" height={12} />
            <Skeleton width="82%" height={12} />
            <Skeleton width="88%" height={12} />
          </div>
        </div>
      </div>
    );
  }

  return (
    <div data-worktree-review-diff-view="" {...stylex.props(styles.diffViewRoot)}>
      {filePaths.map((filePath) => {
        const stats = statsByPath.get(filePath);
        return (
          <ReviewDiffFileCard
            key={filePath}
            filePath={filePath}
            data={resolvedByPath[filePath]}
            outlineFile={outlineByPath.get(filePath)}
            additionsOverride={stats?.additions}
            deletionsOverride={stats?.deletions}
            renderContent={visiblePaths.size === 0 || visiblePaths.has(filePath)}
            open={openByPath[filePath] !== false}
            diffStyle={diffStyle}
            initialExpandPrimary={initialExpandedPaths?.has(filePath) ?? false}
            onOpenChange={onOpenChange}
            codeNavSupported={codeNavSupported}
            canOpenInIde={canOpenInIde}
            onTokenClick={onTokenClick}
            onOpenInIde={onOpenInIde}
            onCardRef={onCardRef}
            onStatsResolved={onStatsResolved}
            onLayoutChange={onLayoutChange}
          />
        );
      })}
    </div>
  );
}
