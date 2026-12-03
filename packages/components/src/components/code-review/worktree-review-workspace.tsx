import { useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import * as stylex from '@stylexjs/stylex';
import { PanelLeft, X } from 'lucide-react';
import type {
  CodeCollabAllChangesScope,
  CodeNavCallerItem,
  CodeNavDiffOutlineFile,
  CodeNavLocation,
  MachineId,
  SessionId,
  SessionMeta,
  SessionProjectRun,
} from '@lody/shared';
import type { DiffTokenEventBaseProps, TokenEventBase } from '@pierre/diffs';
import { cn } from '@/lib/utils';
import { themeColors } from '../../style/theme-colors.stylex';
import {
  themeDuration,
  themeEasing,
  themeFontWeight,
  themeRadius,
  themeShadow,
  themeSpace,
} from '../../style/theme-scale.stylex';
import type { SessionFileProvider } from '@/lib/session-file-provider';
import type { PathLauncherFileTarget } from '@/lib/session-path-launchers';
import { ArticleDialogThreadContext } from '../boards/board-article-dialog';
import type { FileDiffData } from '../sessions/session-conversation-diff-types';
import {
  useSessionAllChangesDiffData,
  type SessionAllChangesManifestStat,
} from '../sessions/use-session-all-changes-diff-data';
import { useCodeNav, type CodeNavQueryFn } from './use-code-nav';
import { useSessionOpenInIde } from './use-session-open-in-ide';
import {
  WorktreeReviewDiffView,
  type WorktreeReviewDiffTokenClick,
  type WorktreeReviewResolvedFileStats,
} from './worktree-review-diff-view';
import { WorktreeReviewFileTree } from './worktree-review-file-tree';
import { WorktreeReviewFileView, type WorktreeReviewReadFileFn } from './worktree-review-file-view';
import { WorktreeReviewMinimap, extractFileDiffHunkMarks } from './worktree-review-minimap';
import {
  createInitialReviewNavStack,
  extractTokenIdentifier,
  popReviewStackTo,
  pushReviewFileFrame,
  resolveDefinitionDecision,
  updateDiffFrameTarget,
  updateTopReviewFileFrame,
  type WorktreeReviewNavStack,
} from './worktree-review-nav-model';
import {
  WorktreeReviewTokenPopover,
  type WorktreeReviewTokenPopoverState,
} from './worktree-review-token-popover';
import {
  buildWorktreeReviewFileTree,
  formatCodeNavSymbolDisplayName,
  normalizeReviewTreePath,
  type WorktreeReviewTreeSymbol,
} from './worktree-review-tree-model';

const EMPTY_FILE_PATHS: string[] = [];
const EMPTY_MANIFEST_STATS: Readonly<Record<string, SessionAllChangesManifestStat>> = {};

export interface WorktreeReviewDiffDataOverride {
  readonly filePaths: readonly string[];
  readonly resolvedByPath: Readonly<Record<string, FileDiffData>>;
  readonly base?: string | null;
  readonly statsByPath?: Readonly<
    Record<
      string,
      { readonly additions: number; readonly deletions: number; readonly firstLine?: number }
    >
  >;
}

export interface WorktreeReviewIdeOverride {
  readonly canOpen: boolean;
  readonly launcherLabel: string;
  readonly openWorktreeInIde: (fileTarget?: PathLauncherFileTarget) => Promise<boolean> | void;
}

export interface WorktreeReviewWorkspaceProps {
  readonly sessionId: SessionId;
  /** Workspace-owning session ID (parent session ID for child sessions sharing a worktree). */
  readonly ownerSessionId?: SessionId;
  /** Owner session's Project Group run metadata for multi-root `rootId` mapping. */
  readonly ownerProjectRun?: SessionProjectRun | null;
  readonly machineId: MachineId | null | undefined;
  readonly session?: SessionMeta | null;
  readonly branchName?: string | null;
  readonly fileProvider: SessionFileProvider | null;
  readonly fileProviderPending?: boolean;
  readonly fileProviderMessage?: string | null;
  readonly focusFilePath?: string | null;
  readonly onClose: () => void;
  readonly className?: string;
  /** Optional overrides for Storybook and unit tests. */
  readonly diffDataOverride?: WorktreeReviewDiffDataOverride;
  readonly codeNavOverride?: CodeNavQueryFn;
  readonly readFileOverride?: WorktreeReviewReadFileFn;
  readonly ideOverride?: WorktreeReviewIdeOverride;
  readonly initialNavStack?: WorktreeReviewNavStack;
  readonly initialPopover?: WorktreeReviewTokenPopoverState | null;
  readonly initialExpandedPaths?: ReadonlySet<string>;
  readonly initialTreeTooltipRowKey?: string | null;
}

function getBasename(filePath: string): string {
  const normalized = filePath.replace(/\\/g, '/');
  const idx = normalized.lastIndexOf('/');
  return idx === -1 ? normalized : normalized.slice(idx + 1);
}

function formatShortRef(ref: string | null | undefined): string | null {
  if (!ref) return null;
  const trimmed = ref.trim();
  if (!trimmed) return null;
  if (/^[0-9a-f]{12,}$/iu.test(trimmed)) return trimmed.slice(0, 7);
  return trimmed;
}

const NARROW_WORKSPACE_BREAKPOINT = 680;
const COMPACT_HEADER_BREAKPOINT = 500;
const AUTO_FOLD_THREAD_VIEWPORT_WIDTH = 640;

const styles = stylex.create({
  root: {
    display: 'flex',
    height: '100%',
    minHeight: 0,
    minWidth: 0,
    flexDirection: 'column',
    backgroundColor: themeColors.background,
    color: themeColors.foreground,
  },
  header: {
    display: 'flex',
    height: themeSpace[11],
    flexShrink: 0,
    alignItems: 'center',
    justifyContent: 'space-between',
    borderBottomWidth: '1px',
    borderBottomStyle: 'solid',
    borderBottomColor: themeColors.border,
    overflow: 'hidden',
  },
  headerRegular: {
    gap: themeSpace[2.5],
    paddingInline: themeSpace[3.5],
  },
  headerCompact: {
    gap: themeSpace[1.5],
    paddingInline: themeSpace[2.5],
  },
  headerLeft: {
    display: 'flex',
    minWidth: 0,
    flex: '1 1 0%',
    alignItems: 'center',
    gap: themeSpace[2],
    overflow: 'hidden',
  },
  headerRight: {
    display: 'flex',
    flexShrink: 0,
    alignItems: 'center',
    gap: themeSpace[1.5],
  },
  iconSquareButton: {
    display: 'inline-flex',
    width: '27px',
    height: '27px',
    flexShrink: 0,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: '7px',
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: themeColors.border,
    padding: 0,
    cursor: 'pointer',
    transitionProperty: 'color, background-color, border-color',
    transitionDuration: themeDuration[150],
    transitionTimingFunction: themeEasing['in-out'],
  },
  treeToggleOpen: {
    backgroundColor: {
      default: 'color-mix(in oklab, hsl(var(--foreground) / 1) 6%, transparent)',
      ':hover': themeColors.hover,
    },
    color: themeColors.foreground,
  },
  treeToggleClosed: {
    backgroundColor: {
      default: themeColors.background,
      ':hover': themeColors.hover,
    },
    color: {
      default: themeColors.mutedForeground,
      ':hover': themeColors.foreground,
    },
  },
  iconSm: {
    width: themeSpace[3.5],
    height: themeSpace[3.5],
  },
  branchPill: {
    display: 'inline-flex',
    maxWidth: '200px',
    flexShrink: 0,
    alignItems: 'center',
    gap: themeSpace[1.5],
    borderRadius: '6px',
    backgroundColor: 'color-mix(in oklab, hsl(var(--foreground) / 1) 6%, transparent)',
    paddingInline: themeSpace[2],
    paddingBlock: themeSpace[0.5],
    fontFamily: 'var(--font-mono)',
    fontSize: '11.5px',
    color: 'color-mix(in oklab, hsl(var(--foreground) / 1) 85%, transparent)',
  },
  branchDot: {
    width: themeSpace[1.5],
    height: themeSpace[1.5],
    flexShrink: 0,
    borderRadius: themeRadius.full,
    backgroundColor: themeColors.statusSuccess,
  },
  truncate: {
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    whiteSpace: 'nowrap',
  },
  breadcrumbs: {
    display: 'flex',
    minWidth: 0,
    flex: '1 1 0%',
    alignItems: 'center',
    gap: themeSpace[0.5],
    overflow: 'hidden',
    fontSize: '12.5px',
  },
  crumbGroup: {
    display: 'flex',
    minWidth: 0,
    alignItems: 'center',
    gap: themeSpace[0.5],
  },
  crumbSep: {
    userSelect: 'none',
    paddingInline: themeSpace[0.5],
    color: 'color-mix(in oklab, hsl(var(--muted-foreground) / 1) 60%, transparent)',
  },
  crumbButton: {
    maxWidth: '210px',
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    whiteSpace: 'nowrap',
    borderWidth: 0,
    borderStyle: 'none',
    borderRadius: '6px',
    paddingInline: themeSpace[2],
    paddingBlock: themeSpace[0.5],
    cursor: 'pointer',
    transitionProperty: 'color, background-color',
    transitionDuration: themeDuration[150],
    transitionTimingFunction: themeEasing['in-out'],
  },
  crumbMono: { fontFamily: 'var(--font-mono)' },
  crumbCurrent: {
    backgroundColor: 'color-mix(in oklab, hsl(var(--foreground) / 1) 6%, transparent)',
    fontWeight: themeFontWeight.medium,
    color: themeColors.foreground,
  },
  crumbInactive: {
    backgroundColor: {
      default: 'transparent',
      ':hover': 'color-mix(in oklab, hsl(var(--foreground) / 1) 6%, transparent)',
    },
    color: {
      default: themeColors.mutedForeground,
      ':hover': themeColors.foreground,
    },
  },
  ideTopButton: {
    display: 'inline-flex',
    height: '27px',
    alignItems: 'center',
    gap: themeSpace[1],
    borderWidth: 0,
    borderStyle: 'none',
    borderRadius: '7px',
    backgroundColor: {
      default: 'color-mix(in oklab, hsl(var(--primary)) 13%, transparent)',
      ':hover': 'color-mix(in oklab, hsl(var(--primary)) 20%, transparent)',
    },
    paddingInline: themeSpace[2.5],
    fontSize: '12px',
    fontWeight: themeFontWeight.medium,
    color: themeColors.primary,
    cursor: 'pointer',
    whiteSpace: 'nowrap',
    transitionProperty: 'color, background-color',
    transitionDuration: themeDuration[150],
    transitionTimingFunction: themeEasing['in-out'],
  },
  chatToggleButton: {
    display: 'inline-flex',
    height: '27px',
    alignItems: 'center',
    borderRadius: '7px',
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: themeColors.border,
    backgroundColor: {
      default: themeColors.background,
      ':hover': themeColors.hover,
    },
    paddingInline: themeSpace[2.5],
    fontSize: '12px',
    color: themeColors.foreground,
    cursor: 'pointer',
    whiteSpace: 'nowrap',
    transitionProperty: 'color, background-color, border-color',
    transitionDuration: themeDuration[150],
    transitionTimingFunction: themeEasing['in-out'],
  },
  bodyGrid: {
    position: 'relative',
    display: 'grid',
    minHeight: 0,
    flex: '1 1 0%',
  },
  bodyGridWithTree: {
    gridTemplateColumns: '248px minmax(0, 1fr)',
  },
  bodyGridSingle: {
    gridTemplateColumns: 'minmax(0, 1fr)',
  },
  treeBackdrop: {
    position: 'absolute',
    inset: 0,
    zIndex: 30,
    backgroundColor: 'rgb(0 0 0 / 0.25)',
  },
  treeOverlay: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    left: 0,
    zIndex: 40,
    display: 'flex',
    width: '248px',
    maxWidth: '85%',
    boxShadow: themeShadow.xl,
  },
  fullWidth: { width: '100%' },
  canvasRow: {
    position: 'relative',
    isolation: 'isolate',
    display: 'flex',
    minHeight: 0,
    minWidth: 0,
    flex: '1 1 0%',
  },
  scrollPane: {
    minHeight: 0,
    flex: '1 1 0%',
    overflowY: 'auto',
    paddingInline: '18px',
    paddingTop: 0,
    paddingBottom: themeSpace[7],
  },
});

export function WorktreeReviewWorkspace({
  sessionId,
  ownerSessionId,
  ownerProjectRun,
  machineId,
  session,
  branchName,
  fileProvider,
  fileProviderPending = false,
  fileProviderMessage = null,
  focusFilePath = null,
  onClose,
  className,
  diffDataOverride,
  codeNavOverride,
  readFileOverride,
  ideOverride,
  initialNavStack,
  initialPopover = null,
  initialExpandedPaths,
  initialTreeTooltipRowKey = null,
}: WorktreeReviewWorkspaceProps) {
  const threadControl = useContext(ArticleDialogThreadContext);

  // Independent local scope — defaults strictly to `'branch'`, never polluted
  // by the global `allChangesDiffScopeAtom`.
  const [scope] = useState<CodeCollabAllChangesScope>('branch');
  const [diffScrollNode, setDiffScrollNode] = useState<HTMLDivElement | null>(null);
  const [fileScrollNode, setFileScrollNode] = useState<HTMLDivElement | null>(null);
  const [fileViewLineCount, setFileViewLineCount] = useState(0);
  const [minimapLayoutVersion, setMinimapLayoutVersion] = useState(0);
  const fileViewCodeRef = useRef<HTMLElement | null>(null);
  const [priorityFilePath, setPriorityFilePath] = useState<string | null>(focusFilePath);

  useEffect(() => {
    if (focusFilePath) {
      setPriorityFilePath(focusFilePath);
    }
  }, [focusFilePath]);

  // Responsive container width tracking so narrow panes auto-collapse the file
  // tree into an overlay drawer and keep the top bar overlap-free.
  const [workspaceNode, setWorkspaceNode] = useState<HTMLDivElement | null>(null);
  const [workspaceWidth, setWorkspaceWidth] = useState<number | null>(null);
  const [treeOpen, setTreeOpen] = useState(true);
  const prevNarrowRef = useRef<boolean | null>(null);
  const autoFoldedThreadRef = useRef(false);

  useEffect(() => {
    if (!workspaceNode || typeof ResizeObserver === 'undefined') return undefined;
    const measure = () => {
      const width = workspaceNode.getBoundingClientRect().width;
      if (width > 0) setWorkspaceWidth(width);
    };
    measure();
    const observer = new ResizeObserver((entries) => {
      const width = entries[0]?.contentRect.width;
      if (typeof width === 'number' && width > 0) {
        setWorkspaceWidth(width);
      }
    });
    observer.observe(workspaceNode);
    return () => observer.disconnect();
  }, [workspaceNode]);

  const isNarrowLayout = workspaceWidth !== null && workspaceWidth < NARROW_WORKSPACE_BREAKPOINT;
  const isCompactHeader = workspaceWidth !== null && workspaceWidth < COMPACT_HEADER_BREAKPOINT;

  useEffect(() => {
    if (workspaceWidth === null) return;
    const prev = prevNarrowRef.current;
    if (prev === null) {
      if (isNarrowLayout) setTreeOpen(false);
    } else if (prev !== isNarrowLayout) {
      setTreeOpen(!isNarrowLayout);
    }
    prevNarrowRef.current = isNarrowLayout;
  }, [isNarrowLayout, workspaceWidth]);

  useEffect(() => {
    if (!threadControl || autoFoldedThreadRef.current || typeof window === 'undefined') return;
    if (window.innerWidth < AUTO_FOLD_THREAD_VIEWPORT_WIDTH && !threadControl.hidden) {
      autoFoldedThreadRef.current = true;
      threadControl.setHidden(true);
    }
  }, [threadControl, workspaceWidth]);

  const liveDiffData = useSessionAllChangesDiffData({
    sessionId,
    filePaths: EMPTY_FILE_PATHS,
    focusPath: priorityFilePath,
    fileProvider,
    fileProviderPending,
    enabled: diffDataOverride === undefined,
    scope,
    viewport: { scrollContainer: diffScrollNode, priorityPath: priorityFilePath },
  });

  const filePaths = diffDataOverride ? diffDataOverride.filePaths : liveDiffData.normalizedPaths;
  const resolvedByPath = diffDataOverride
    ? diffDataOverride.resolvedByPath
    : liveDiffData.resolvedByPath;
  const visiblePaths = useMemo(
    () =>
      diffDataOverride
        ? new Set<string>(diffDataOverride.filePaths)
        : new Set<string>(liveDiffData.viewport.loadPaths),
    [diffDataOverride, liveDiffData.viewport.loadPaths]
  );
  const diffBase = diffDataOverride ? (diffDataOverride.base ?? null) : liveDiffData.base;

  // Monotonic diff revision fingerprint so AST query caches and in-flight
  // outlines invalidate immediately whenever the diff batch refreshes.
  const overrideRevisionRef = useRef<{
    override: WorktreeReviewDiffDataOverride | undefined;
    seq: number;
  }>({ override: diffDataOverride, seq: 0 });
  if (overrideRevisionRef.current.override !== diffDataOverride) {
    overrideRevisionRef.current = {
      override: diffDataOverride,
      seq: overrideRevisionRef.current.seq + 1,
    };
  }
  const diffRevision = useMemo(() => {
    if (diffDataOverride) {
      return `override:${overrideRevisionRef.current.seq}:${diffDataOverride.base ?? ''}:${diffDataOverride.filePaths.join('|')}`;
    }
    const contentKeys = filePaths
      .map((path) => {
        const entry = resolvedByPath[path];
        const key =
          entry && 'contentKey' in entry && typeof entry.contentKey === 'string'
            ? entry.contentKey
            : '';
        return `${path}@${entry?.status ?? ''}:${key}`;
      })
      .join('|');
    return `live:${liveDiffData.batchRevision}:${diffBase ?? ''}:${contentKeys}`;
  }, [diffBase, diffDataOverride, filePaths, liveDiffData.batchRevision, resolvedByPath]);

  const effectiveOwnerSessionId = (ownerSessionId ??
    session?.parentSessionId ??
    sessionId) as SessionId;
  const effectiveProjectRun = ownerProjectRun ?? session?.projectRun ?? null;

  const codeNav = useCodeNav({
    sessionId,
    ownerSessionId: effectiveOwnerSessionId,
    projectRun: effectiveProjectRun,
    machineId,
    revision: diffRevision,
    enabled: true,
    queryOverride: codeNavOverride,
  });

  const liveIde = useSessionOpenInIde(ideOverride ? null : session);
  const canOpenInIde = ideOverride ? ideOverride.canOpen : liveIde.canOpen;
  const ideLauncherLabel = ideOverride ? ideOverride.launcherLabel : liveIde.launcherLabel;
  const openWorktreeInIde = useCallback(
    (filePath?: string | null, line?: number, column?: number) => {
      const target: PathLauncherFileTarget | undefined = filePath
        ? {
            filePath,
            ...(line !== undefined && line > 0 ? { line } : {}),
            ...(column !== undefined && column > 0 ? { column } : {}),
          }
        : undefined;
      if (ideOverride) {
        void ideOverride.openWorktreeInIde(target);
        return;
      }
      void liveIde.openWorktreeInIde(target);
    },
    [ideOverride, liveIde]
  );

  // Fetch diff outline via `code-nav/query` when supported; re-runs and drops
  // stale in-flight replies whenever the diff revision changes.
  const [outlineFiles, setOutlineFiles] = useState<readonly CodeNavDiffOutlineFile[]>([]);
  useEffect(() => {
    if (!codeNav.supported) {
      setOutlineFiles([]);
      return undefined;
    }
    let cancelled = false;
    void codeNav.queryDiffOutline(scope, diffBase ?? undefined).then((result) => {
      if (!cancelled && result) {
        setOutlineFiles(result.files);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [codeNav, diffBase, diffRevision, scope]);

  const outlineByPath = useMemo(() => {
    const map = new Map<string, CodeNavDiffOutlineFile>();
    for (const file of outlineFiles) {
      map.set(file.path, file);
      map.set(normalizeReviewTreePath(file.path), file);
    }
    return map;
  }, [outlineFiles]);

  // Line stats resolved from DiffViewer parsed metadata (or fixture overrides).
  const [statsByPath, setStatsByPath] = useState<Map<string, WorktreeReviewResolvedFileStats>>(
    () => {
      const map = new Map<string, WorktreeReviewResolvedFileStats>();
      if (diffDataOverride?.statsByPath) {
        for (const [path, stat] of Object.entries(diffDataOverride.statsByPath)) {
          map.set(path, {
            additions: stat.additions,
            deletions: stat.deletions,
            firstLine: stat.firstLine ?? 1,
          });
        }
      }
      return map;
    }
  );

  // Clear stale per-file resolved stats whenever session/provider/scope changes.
  useEffect(() => {
    if (diffDataOverride) return;
    setStatsByPath(new Map());
  }, [diffDataOverride, fileProvider, scope, sessionId]);

  const handleStatsResolved = useCallback(
    (filePath: string, next: WorktreeReviewResolvedFileStats) => {
      setStatsByPath((prev) => {
        const cur = prev.get(filePath);
        if (
          cur &&
          cur.additions === next.additions &&
          cur.deletions === next.deletions &&
          cur.firstLine === next.firstLine &&
          cur.hunkMarks === next.hunkMarks
        ) {
          return prev;
        }
        const copy = new Map(prev);
        copy.set(filePath, next);
        return copy;
      });
    },
    []
  );

  // Seed stats immediately for `ready-parsed` diffs.
  useEffect(() => {
    setStatsByPath((prev) => {
      let changed = false;
      const copy = new Map(prev);
      for (const path of filePaths) {
        const data = resolvedByPath[path];
        if (data?.status === 'ready-parsed') {
          let additions = 0;
          let deletions = 0;
          for (const hunk of data.fileDiff.hunks) {
            additions += hunk.additionLines;
            deletions += hunk.deletionLines;
          }
          const firstLine = Math.max(1, data.fileDiff.hunks[0]?.additionStart ?? 1);
          const cur = copy.get(path);
          if (
            !cur ||
            cur.additions !== additions ||
            cur.deletions !== deletions ||
            cur.firstLine !== firstLine ||
            !cur.hunkMarks
          ) {
            copy.set(path, {
              additions,
              deletions,
              firstLine,
              hunkMarks: extractFileDiffHunkMarks(data.fileDiff),
            });
            changed = true;
          }
        }
      }
      return changed ? copy : prev;
    });
  }, [filePaths, resolvedByPath]);

  const manifestStatsByPath = diffDataOverride
    ? EMPTY_MANIFEST_STATS
    : liveDiffData.manifestStatsByPath;

  // Prefer manifest-supplied `add`/`del` immediately (even for deferred files that
  // have not scrolled into view yet) so total and per-file counts never jump while scrolling;
  // fall back to parsed DiffViewer stats only when the manifest omits a path's counts.
  const effectiveStatsByPath = useMemo(() => {
    const map = new Map<string, WorktreeReviewResolvedFileStats>();
    for (const path of filePaths) {
      const manifest = manifestStatsByPath[path];
      const resolved = statsByPath.get(path);
      if (!manifest && !resolved) continue;
      map.set(path, {
        additions: manifest?.add !== undefined ? manifest.add : (resolved?.additions ?? 0),
        deletions: manifest?.del !== undefined ? manifest.del : (resolved?.deletions ?? 0),
        firstLine: resolved?.firstLine ?? 1,
        ...(resolved?.hunkMarks ? { hunkMarks: resolved.hunkMarks } : {}),
      });
    }
    return map;
  }, [filePaths, manifestStatsByPath, statsByPath]);

  const treeModel = useMemo(
    () =>
      buildWorktreeReviewFileTree(
        filePaths.map((path) => {
          const stat = effectiveStatsByPath.get(path);
          return {
            path,
            additions: stat?.additions ?? 0,
            deletions: stat?.deletions ?? 0,
          };
        }),
        outlineByPath
      ),
    [effectiveStatsByPath, filePaths, outlineByPath]
  );

  const [showTreeSymbols, setShowTreeSymbols] = useState(true);
  const [activeFilePath, setActiveFilePath] = useState<string | null>(
    () => focusFilePath ?? filePaths[0] ?? null
  );
  const [activeSymbolId, setActiveSymbolId] = useState<string | null>(null);
  const [openByPath, setOpenByPath] = useState<Record<string, boolean>>({});

  useEffect(() => {
    if (!activeFilePath && filePaths.length > 0) {
      setActiveFilePath(focusFilePath ?? filePaths[0]!);
    }
  }, [activeFilePath, filePaths, focusFilePath]);

  const [navStack, setNavStack] = useState<WorktreeReviewNavStack>(
    () => initialNavStack ?? createInitialReviewNavStack(focusFilePath ?? filePaths[0] ?? null)
  );
  const topFrame = navStack[navStack.length - 1]!;

  useEffect(() => {
    if (!activeFilePath) return;
    const outline = outlineByPath.get(activeFilePath);
    const stat = effectiveStatsByPath.get(activeFilePath);
    const line =
      outline?.hunks[0]?.startLine && outline.hunks[0].startLine > 0
        ? outline.hunks[0].startLine
        : stat?.firstLine;
    setNavStack((prev) => updateDiffFrameTarget(prev, activeFilePath, line));
  }, [activeFilePath, effectiveStatsByPath, outlineByPath]);

  // Card DOM elements for smooth scroll from the File Tree and minimap measurement.
  const cardRefs = useRef(new Map<string, HTMLElement>());
  const registerCardRef = useCallback(
    (filePath: string, node: HTMLElement | null) => {
      if (node) cardRefs.current.set(filePath, node);
      else cardRefs.current.delete(filePath);
      if (!diffDataOverride) {
        liveDiffData.viewport.registerPath(filePath, node as HTMLDivElement | null);
      }
    },
    [diffDataOverride, liveDiffData.viewport]
  );
  const getCardElement = useCallback(
    (filePath: string) => cardRefs.current.get(filePath) ?? null,
    []
  );
  const getFileCodeElement = useCallback(() => fileViewCodeRef.current, []);
  const handleFileCodeElementRef = useCallback((node: HTMLElement | null) => {
    fileViewCodeRef.current = node;
  }, []);
  const bumpMinimapLayout = useCallback(() => {
    setMinimapLayoutVersion((prev) => prev + 1);
  }, []);

  const scrollToFileCard = useCallback((filePath: string) => {
    const scroll = () => {
      const node = cardRefs.current.get(filePath);
      node?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    };
    if (typeof requestAnimationFrame === 'function') {
      requestAnimationFrame(scroll);
    } else {
      scroll();
    }
  }, []);

  const [popover, setPopover] = useState<WorktreeReviewTokenPopoverState | null>(initialPopover);
  const prevInitialPopoverRef = useRef(initialPopover);
  useEffect(() => {
    if (prevInitialPopoverRef.current !== initialPopover) {
      prevInitialPopoverRef.current = initialPopover;
      setPopover(initialPopover);
    }
  }, [initialPopover]);
  const popoverSeqRef = useRef(0);
  const prevDiffRevisionRef = useRef(diffRevision);
  useEffect(() => {
    if (prevDiffRevisionRef.current !== diffRevision) {
      prevDiffRevisionRef.current = diffRevision;
      popoverSeqRef.current += 1;
      setPopover(null);
    }
  }, [diffRevision]);

  const handleClosePopover = useCallback(() => {
    popoverSeqRef.current += 1;
    setPopover(null);
  }, []);

  const handleSelectTreeFile = useCallback(
    (filePath: string) => {
      handleClosePopover();
      setActiveFilePath(filePath);
      setPriorityFilePath(filePath);
      setActiveSymbolId(null);
      setOpenByPath((prev) => (prev[filePath] === false ? { ...prev, [filePath]: true } : prev));
      setNavStack((prev) => popReviewStackTo(prev, 0));
      if (isNarrowLayout) setTreeOpen(false);
      scrollToFileCard(filePath);
    },
    [handleClosePopover, isNarrowLayout, scrollToFileCard]
  );

  const handleSelectTreeSymbol = useCallback(
    (filePath: string, symbol: WorktreeReviewTreeSymbol) => {
      handleClosePopover();
      setActiveFilePath(filePath);
      setPriorityFilePath(filePath);
      setActiveSymbolId(symbol.id);
      setOpenByPath((prev) => (prev[filePath] === false ? { ...prev, [filePath]: true } : prev));
      setNavStack((prev) =>
        updateDiffFrameTarget(popReviewStackTo(prev, 0), filePath, symbol.startLine)
      );
      if (isNarrowLayout) setTreeOpen(false);
      scrollToFileCard(filePath);
    },
    [handleClosePopover, isNarrowLayout, scrollToFileCard]
  );

  const handleCardOpenChange = useCallback((filePath: string, nextOpen: boolean) => {
    setOpenByPath((prev) => ({ ...prev, [filePath]: nextOpen }));
  }, []);

  const openLocationInFileView = useCallback(
    (location: CodeNavLocation, options?: { readonly loadCallers?: boolean }) => {
      handleClosePopover();
      const label = formatCodeNavSymbolDisplayName(location);
      setNavStack((prev) =>
        pushReviewFileFrame(prev, {
          kind: 'file',
          label,
          filePath: location.path,
          line: location.line,
          ...(location.endLine !== undefined ? { endLine: location.endLine } : {}),
          ...(options?.loadCallers ? { callersLoading: true, callersSymbol: location.name } : {}),
        })
      );
      if (options?.loadCallers && codeNav.supported) {
        void codeNav
          .queryCallers({
            path: location.path,
            line: location.line,
            character: location.character,
            symbolHint: location.name,
            maxDepth: 1,
          })
          .then((callersResult) => {
            setNavStack((prev) =>
              updateTopReviewFileFrame(prev, (frame) => {
                if (frame.filePath !== location.path || frame.line !== location.line) return frame;
                return {
                  ...frame,
                  callersLoading: false,
                  callers: callersResult && callersResult.items.length > 0 ? callersResult : null,
                };
              })
            );
          });
      }
    },
    [codeNav, handleClosePopover]
  );

  const handleTokenInteraction = useCallback(
    (filePath: string, token: TokenEventBase | DiffTokenEventBaseProps, event: MouseEvent) => {
      // Never intercept drag-selection.
      if (typeof window !== 'undefined' && window.getSelection()?.toString().trim()) {
        return;
      }
      // Deletion-side rows carry pre-change coordinates that do not match the
      // current worktree AST; disable current-worktree definition/callers lookups
      // and Cmd/Ctrl+Click jumps to prevent jumping to an unrelated new-side symbol.
      const isDeletionSide = 'side' in token && token.side === 'deletions';
      if (isDeletionSide) {
        return;
      }
      const extracted = extractTokenIdentifier(token.tokenText, token.lineCharStart);
      if (!extracted) return;

      const rect = token.tokenElement.getBoundingClientRect();
      const anchor = { left: rect.left, top: rect.top, bottom: rect.bottom };
      const reqId = ++popoverSeqRef.current;

      // Cmd/Ctrl+Click: fast-path jump to definition ONLY for unique exact matches;
      // otherwise open the compact candidate picker without blind-jumping.
      if ((event.metaKey || event.ctrlKey) && codeNav.supported) {
        event.preventDefault();
        void codeNav
          .queryDefinition({
            path: filePath,
            line: token.lineNumber,
            character: extracted.character,
            symbolHint: extracted.symbol,
          })
          .then((result) => {
            if (popoverSeqRef.current !== reqId) return;
            if (!result || result.items.length === 0) {
              setPopover({
                mode: 'candidates',
                symbol: extracted.symbol,
                filePath,
                line: token.lineNumber,
                character: extracted.character,
                anchor,
                items: [],
                confidence: 'heuristic',
                totalCandidates: 0,
              });
              return;
            }
            const decision = resolveDefinitionDecision(result);
            if (decision.kind === 'direct-jump') {
              openLocationInFileView(decision.target, { loadCallers: true });
            } else {
              setPopover({
                mode: 'candidates',
                symbol: decision.symbol || extracted.symbol,
                filePath,
                line: token.lineNumber,
                character: extracted.character,
                anchor,
                items: decision.items,
                confidence: decision.confidence,
                totalCandidates: decision.totalCandidates,
              });
            }
          });
        return;
      }

      // Plain click: open minimalist action menu immediately and prefetch definition target preview.
      setPopover({
        mode: 'actions',
        symbol: extracted.symbol,
        filePath,
        line: token.lineNumber,
        character: extracted.character,
        anchor,
        loadingAction: null,
        emptyNotice: null,
      });

      if (codeNav.supported) {
        void codeNav
          .queryDefinition({
            path: filePath,
            line: token.lineNumber,
            character: extracted.character,
            symbolHint: extracted.symbol,
          })
          .then((result) => {
            if (popoverSeqRef.current !== reqId || !result) return;
            const decision = resolveDefinitionDecision(result);
            setPopover((current) => {
              if (!current || current.mode !== 'actions') return current;
              if (decision.kind === 'direct-jump') {
                return {
                  ...current,
                  definitionPreview: {
                    targetLabel: `${getBasename(decision.target.path)}:${decision.target.line}`,
                    location: decision.target,
                  },
                  definitionCount: 1,
                };
              }
              return {
                ...current,
                definitionCount: decision.totalCandidates,
              };
            });
          });
      }
    },
    [codeNav, openLocationInFileView]
  );

  const handleDiffTokenClick = useCallback(
    (payload: WorktreeReviewDiffTokenClick) => {
      handleTokenInteraction(payload.filePath, payload.token, payload.event);
    },
    [handleTokenInteraction]
  );

  const handleFileTokenClick = useCallback(
    (payload: {
      readonly filePath: string;
      readonly token: TokenEventBase;
      readonly event: MouseEvent;
    }) => {
      handleTokenInteraction(payload.filePath, payload.token, payload.event);
    },
    [handleTokenInteraction]
  );

  const handlePopoverGoToDefinition = useCallback(() => {
    if (!popover || popover.mode !== 'actions' || popover.codeNavDisabled) return;
    if (popover.definitionPreview) {
      openLocationInFileView(popover.definitionPreview.location, { loadCallers: true });
      return;
    }
    const reqId = ++popoverSeqRef.current;
    const { filePath, line, character, symbol, anchor } = popover;
    setPopover((current) =>
      current && current.mode === 'actions'
        ? { ...current, loadingAction: 'definition', emptyNotice: null }
        : current
    );
    void codeNav
      .queryDefinition({ path: filePath, line, character, symbolHint: symbol })
      .then((result) => {
        if (popoverSeqRef.current !== reqId) return;
        if (!result || result.items.length === 0) {
          setPopover((current) =>
            current && current.mode === 'actions'
              ? { ...current, loadingAction: null, emptyNotice: 'definition' }
              : current
          );
          return;
        }
        const decision = resolveDefinitionDecision(result);
        if (decision.kind === 'direct-jump') {
          openLocationInFileView(decision.target, { loadCallers: true });
        } else {
          setPopover({
            mode: 'candidates',
            symbol: decision.symbol || symbol,
            filePath,
            line,
            character,
            anchor,
            items: decision.items,
            confidence: decision.confidence,
            totalCandidates: decision.totalCandidates,
          });
        }
      });
  }, [codeNav, openLocationInFileView, popover]);

  const handlePopoverFindCallers = useCallback(() => {
    if (!popover || popover.mode !== 'actions' || popover.codeNavDisabled) return;
    const reqId = ++popoverSeqRef.current;
    const { filePath, line, character, symbol } = popover;
    setPopover((current) =>
      current && current.mode === 'actions'
        ? { ...current, loadingAction: 'callers', emptyNotice: null }
        : current
    );
    void codeNav
      .queryCallers({ path: filePath, line, character, symbolHint: symbol, maxDepth: 1 })
      .then((result) => {
        if (popoverSeqRef.current !== reqId) return;
        if (!result || result.items.length === 0) {
          setPopover((current) =>
            current && current.mode === 'actions'
              ? { ...current, loadingAction: null, emptyNotice: 'callers', callersCount: 0 }
              : current
          );
          return;
        }
        handleClosePopover();
        setNavStack((prev) =>
          pushReviewFileFrame(prev, {
            kind: 'file',
            label: symbol,
            filePath,
            line,
            callers: result,
            callersSymbol: symbol,
            callersHopDepth: 1,
          })
        );
      });
  }, [codeNav, handleClosePopover, popover]);

  const handleSelectCaller = useCallback(
    (caller: CodeNavCallerItem) => {
      handleClosePopover();
      const label = caller.caller
        ? formatCodeNavSymbolDisplayName(caller.caller)
        : getBasename(caller.path);
      setNavStack((prev) =>
        pushReviewFileFrame(prev, {
          kind: 'file',
          label,
          filePath: caller.path,
          line: caller.line,
        })
      );
    },
    [handleClosePopover]
  );

  const handleTraceCallerFurther = useCallback(
    (caller: CodeNavCallerItem) => {
      handleClosePopover();
      const enclosing = caller.caller;
      const label = enclosing
        ? formatCodeNavSymbolDisplayName(enclosing)
        : getBasename(caller.path);
      const targetLine = enclosing ? enclosing.startLine : caller.line;
      setNavStack((prev) =>
        pushReviewFileFrame(prev, {
          kind: 'file',
          label,
          filePath: caller.path,
          line: caller.line,
          callersLoading: Boolean(enclosing && codeNav.supported),
          callersSymbol: enclosing?.name,
          callersHopDepth: 2,
        })
      );
      if (!enclosing || !codeNav.supported) return;
      void codeNav
        .queryCallers({
          path: caller.path,
          line: targetLine,
          character: 0,
          symbolHint: enclosing.name,
          maxDepth: 1,
        })
        .then((nextCallers) => {
          setNavStack((prev) =>
            updateTopReviewFileFrame(prev, (frame) => {
              if (frame.filePath !== caller.path || frame.line !== caller.line) return frame;
              return {
                ...frame,
                callersLoading: false,
                callers: nextCallers,
              };
            })
          );
        });
    },
    [codeNav, handleClosePopover]
  );

  const branchBadgeLabel =
    branchName?.trim() ||
    session?.branchName?.trim() ||
    formatShortRef(diffBase) ||
    session?.title?.trim() ||
    'worktree';
  const showBranchPill = !isCompactHeader && !(isNarrowLayout && navStack.length > 1);

  const topIdeFilePath = topFrame.filePath ?? activeFilePath;
  const topIdeLine = topFrame.line;
  const topIdeLabel = isCompactHeader
    ? 'IDE'
    : topIdeLine
      ? `${ideLauncherLabel} :${topIdeLine}`
      : ideLauncherLabel;

  const providerUnavailableMessage =
    !diffDataOverride && !fileProviderPending && (!fileProvider || !fileProvider.getAllChangesDiff)
      ? fileProviderMessage?.trim() || 'Diff unavailable'
      : null;

  const emptyMessage = useMemo(() => {
    if (diffDataOverride) {
      return diffDataOverride.filePaths.length === 0 ? 'No changes.' : null;
    }
    if (providerUnavailableMessage) return providerUnavailableMessage;
    if (liveDiffData.unavailableMessage) return liveDiffData.unavailableMessage;
    if (liveDiffData.isDiffUnavailable) return 'Diff unavailable';
    if (liveDiffData.batchReady && filePaths.length === 0) return 'No changes.';
    return null;
  }, [
    diffDataOverride,
    filePaths.length,
    liveDiffData.batchReady,
    liveDiffData.isDiffUnavailable,
    liveDiffData.unavailableMessage,
    providerUnavailableMessage,
  ]);

  const rootProps = stylex.props(styles.root);
  const scrollPaneProps = stylex.props(styles.scrollPane);

  return (
    <div
      ref={setWorkspaceNode}
      data-worktree-review-workspace=""
      {...rootProps}
      className={cn(rootProps.className, className)}
    >
      {/* Top Bar */}
      <header
        {...stylex.props(
          styles.header,
          isCompactHeader ? styles.headerCompact : styles.headerRegular
        )}
      >
        <div {...stylex.props(styles.headerLeft)}>
          <button
            type="button"
            data-review-toggle-tree=""
            aria-label="Toggle file tree"
            aria-expanded={treeOpen}
            title={treeOpen ? '收起文件树' : '展开文件树'}
            onClick={() => setTreeOpen((prev) => !prev)}
            {...stylex.props(
              styles.iconSquareButton,
              treeOpen ? styles.treeToggleOpen : styles.treeToggleClosed
            )}
          >
            <PanelLeft {...stylex.props(styles.iconSm)} aria-hidden="true" />
          </button>

          {showBranchPill ? (
            <span
              data-review-branch-pill=""
              {...stylex.props(styles.branchPill)}
              title={branchBadgeLabel}
            >
              <span {...stylex.props(styles.branchDot)} aria-hidden="true" />
              <span {...stylex.props(styles.truncate)}>{branchBadgeLabel}</span>
            </span>
          ) : null}

          <nav
            aria-label="Review navigation"
            data-review-breadcrumbs=""
            {...stylex.props(styles.breadcrumbs)}
          >
            {navStack.map((frame, index) => {
              const isCurrent = index === navStack.length - 1;
              return (
                <div
                  key={`${frame.kind}:${frame.label}:${index}`}
                  {...stylex.props(styles.crumbGroup)}
                >
                  {index > 0 ? (
                    <span {...stylex.props(styles.crumbSep)} aria-hidden="true">
                      ›
                    </span>
                  ) : null}
                  <button
                    type="button"
                    data-review-crumb={index}
                    aria-current={isCurrent ? 'page' : undefined}
                    onClick={() => {
                      handleClosePopover();
                      setNavStack((prev) => popReviewStackTo(prev, index));
                    }}
                    {...stylex.props(
                      styles.crumbButton,
                      frame.kind !== 'diff' && styles.crumbMono,
                      isCurrent ? styles.crumbCurrent : styles.crumbInactive
                    )}
                    title={frame.label}
                  >
                    {frame.label}
                  </button>
                </div>
              );
            })}
          </nav>
        </div>

        <div {...stylex.props(styles.headerRight)}>
          {canOpenInIde ? (
            <button
              type="button"
              data-review-open-ide-top=""
              onClick={() => openWorktreeInIde(topIdeFilePath, topIdeLine)}
              title={topIdeLine ? `${ideLauncherLabel} :${topIdeLine}` : ideLauncherLabel}
              {...stylex.props(styles.ideTopButton)}
            >
              <span aria-hidden="true">↗</span>
              <span {...stylex.props(styles.crumbMono)}>{topIdeLabel}</span>
            </button>
          ) : null}

          {threadControl ? (
            <button
              type="button"
              data-review-toggle-chat=""
              onClick={() => threadControl.setHidden(!threadControl.hidden)}
              {...stylex.props(styles.chatToggleButton)}
            >
              {threadControl.hidden ? '展开对话' : '收起对话'}
            </button>
          ) : null}

          <button
            type="button"
            data-review-close=""
            aria-label="Close"
            onClick={onClose}
            {...stylex.props(styles.iconSquareButton, styles.treeToggleClosed)}
          >
            <X {...stylex.props(styles.iconSm)} aria-hidden="true" />
          </button>
        </div>
      </header>

      {/* Body: Left File Tree (collapsible / overlay on narrow viewports) + Main Diff / Traced File Canvas */}
      <div
        {...stylex.props(
          styles.bodyGrid,
          !isNarrowLayout && treeOpen ? styles.bodyGridWithTree : styles.bodyGridSingle
        )}
      >
        {!isNarrowLayout && treeOpen ? (
          <WorktreeReviewFileTree
            tree={treeModel}
            activeFilePath={activeFilePath}
            activeSymbolId={activeSymbolId}
            symbolsAvailable={codeNav.supported}
            showSymbols={showTreeSymbols}
            onToggleShowSymbols={() => setShowTreeSymbols((prev) => !prev)}
            onSelectFile={handleSelectTreeFile}
            onSelectSymbol={handleSelectTreeSymbol}
            initialTooltipRowKey={initialTreeTooltipRowKey}
          />
        ) : null}

        {isNarrowLayout && treeOpen ? (
          <>
            <div
              aria-hidden="true"
              data-review-tree-backdrop=""
              onClick={() => setTreeOpen(false)}
              {...stylex.props(styles.treeBackdrop)}
            />
            <div data-review-tree-overlay="" {...stylex.props(styles.treeOverlay)}>
              <WorktreeReviewFileTree
                tree={treeModel}
                activeFilePath={activeFilePath}
                activeSymbolId={activeSymbolId}
                symbolsAvailable={codeNav.supported}
                showSymbols={showTreeSymbols}
                onToggleShowSymbols={() => setShowTreeSymbols((prev) => !prev)}
                onSelectFile={handleSelectTreeFile}
                onSelectSymbol={handleSelectTreeSymbol}
                initialTooltipRowKey={initialTreeTooltipRowKey}
                className={stylex.props(styles.fullWidth).className}
              />
            </div>
          </>
        ) : null}

        <div {...stylex.props(styles.canvasRow)}>
          {/* Diff scroll container stays mounted and keeps its scroll offset & expanded functions alive */}
          <div
            ref={setDiffScrollNode}
            role="region"
            aria-label="Diff"
            hidden={topFrame.kind !== 'diff'}
            data-review-diff-scroll=""
            {...scrollPaneProps}
            className={cn('scrollbar-pro', scrollPaneProps.className)}
          >
            <WorktreeReviewDiffView
              filePaths={filePaths}
              resolvedByPath={resolvedByPath}
              visiblePaths={visiblePaths}
              outlineByPath={outlineByPath}
              statsByPath={effectiveStatsByPath}
              openByPath={openByPath}
              initialExpandedPaths={initialExpandedPaths}
              onOpenChange={handleCardOpenChange}
              loading={!diffDataOverride && !providerUnavailableMessage && !liveDiffData.batchReady}
              emptyMessage={emptyMessage}
              codeNavSupported={codeNav.supported}
              canOpenInIde={canOpenInIde}
              onTokenClick={handleDiffTokenClick}
              onOpenInIde={(filePath, line) => openWorktreeInIde(filePath, line)}
              onCardRef={registerCardRef}
              onStatsResolved={handleStatsResolved}
              onLayoutChange={bumpMinimapLayout}
            />
          </div>

          {topFrame.kind === 'diff' && emptyMessage === null && filePaths.length > 0 ? (
            <WorktreeReviewMinimap
              mode="diff"
              scrollContainer={diffScrollNode}
              filePaths={filePaths}
              getCardElement={getCardElement}
              statsByPath={effectiveStatsByPath}
              openByPath={openByPath}
              layoutVersion={minimapLayoutVersion}
            />
          ) : null}

          {/* Traced read-only file view (`@pierre/diffs` `<File>`, zero Monaco) */}
          {topFrame.kind === 'file' ? (
            <>
              <div
                ref={setFileScrollNode}
                role="region"
                aria-label={topFrame.filePath}
                data-review-file-scroll=""
                {...scrollPaneProps}
                className={cn('scrollbar-pro', scrollPaneProps.className)}
              >
                <WorktreeReviewFileView
                  filePath={topFrame.filePath}
                  line={topFrame.line}
                  endLine={topFrame.endLine}
                  fileProvider={fileProvider}
                  readFileOverride={readFileOverride}
                  callers={topFrame.callers}
                  callersLoading={topFrame.callersLoading}
                  codeNavSupported={codeNav.supported}
                  canOpenInIde={canOpenInIde}
                  onBackToDiff={() => {
                    handleClosePopover();
                    setNavStack((prev) => popReviewStackTo(prev, 0));
                  }}
                  onTokenClick={handleFileTokenClick}
                  onSelectCaller={handleSelectCaller}
                  onTraceCallerFurther={handleTraceCallerFurther}
                  onOpenInIde={(filePath, line, column) =>
                    openWorktreeInIde(filePath, line, column)
                  }
                  onLineCountChange={setFileViewLineCount}
                  onCodeElementRef={handleFileCodeElementRef}
                />
              </div>
              <WorktreeReviewMinimap
                mode="file"
                scrollContainer={fileScrollNode}
                filePath={topFrame.filePath}
                totalLines={fileViewLineCount}
                selectedLines={{
                  start: Math.max(1, topFrame.line),
                  end: Math.max(topFrame.line, topFrame.endLine ?? topFrame.line),
                }}
                getCodeElement={getFileCodeElement}
              />
            </>
          ) : null}
        </div>
      </div>

      <WorktreeReviewTokenPopover
        state={popover}
        canOpenInIde={canOpenInIde}
        onClose={handleClosePopover}
        onGoToDefinition={handlePopoverGoToDefinition}
        onFindCallers={handlePopoverFindCallers}
        onSelectCandidate={(location) => openLocationInFileView(location, { loadCallers: true })}
        onOpenInIde={(filePath, line, column) => openWorktreeInIde(filePath, line, column)}
      />
    </div>
  );
}
