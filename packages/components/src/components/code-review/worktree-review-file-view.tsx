import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import * as stylex from '@stylexjs/stylex';
import type { CodeNavCallerItem, CodeNavCallersOk } from '@lody/shared';
import {
  canUseWASM,
  type FileContents,
  type SupportedLanguages,
  type TokenEventBase,
} from '@pierre/diffs';
import {
  File as PierreFile,
  type FileOptions,
  type WorkerInitializationRenderOptions,
} from '@pierre/diffs/react';
import { DiffRenderWorkerProvider } from '@/ui/diff-viewer/diff-viewer';
import { DEFAULT_VSCODE_DIFF_THEME_FALLBACK } from '@/lib/vscode-theme';
import { cn } from '@/lib/utils';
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
import { useActiveVSCodeDiffThemeName, useResolvedTheme } from '@/theme-provider';
import { Skeleton } from '@lody/ui/skeleton';
import type { SessionFileProvider } from '@/lib/session-file-provider';
import {
  REVIEW_GUTTER_IDE_UNSAFE_CSS,
  REVIEW_INTERACTIVE_TOKEN_UNSAFE_CSS,
} from './worktree-review-diff-view';
import { formatCodeNavSymbolDisplayName } from './worktree-review-tree-model';

const DARK =
  ':where(.dark, .dark *, .dark-scope, .dark-scope *):not(:where(.light-scope, .light-scope *))';

const styles = stylex.create({
  root: { paddingTop: themeSpace[3.5] },
  card: {
    borderRadius: '10px',
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: {
      default: 'color-mix(in oklab, hsl(var(--foreground) / 1) 12%, transparent)',
      [DARK]: themeColors.border,
    },
    backgroundColor: themeColors.background,
  },
  stickyHeader: {
    position: 'sticky',
    top: 0,
    zIndex: 20,
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: themeSpace[2],
    borderTopLeftRadius: '9px',
    borderTopRightRadius: '9px',
    borderBottomWidth: '1px',
    borderBottomStyle: 'solid',
    borderBottomColor: themeColors.border,
    backgroundColor: 'color-mix(in oklab, hsl(var(--foreground)) 4%, hsl(var(--background)))',
    paddingInline: themeSpace[3],
    paddingBlock: themeSpace[2],
    boxShadow: {
      default: '0 2px 8px -4px rgba(0, 0, 0, 0.14)',
      [DARK]: '0 2px 10px -4px rgba(0, 0, 0, 0.5)',
    },
  },
  headerPath: {
    minWidth: 0,
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    whiteSpace: 'nowrap',
    fontFamily: 'var(--font-mono)',
    fontSize: '12px',
    fontWeight: themeFontWeight.medium,
    color: themeColors.foreground,
  },
  mutedNormal: {
    fontWeight: themeFontWeight.normal,
    color: themeColors.mutedForeground,
  },
  lineNumber: {
    marginLeft: themeSpace[1],
    fontWeight: themeFontWeight.normal,
    color: themeColors.mutedForeground,
    fontVariantNumeric: 'tabular-nums',
  },
  actions: {
    display: 'flex',
    flexShrink: 0,
    alignItems: 'center',
    gap: themeSpace[1.5],
  },
  smallActionButton: {
    borderRadius: '5px',
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: themeColors.border,
    backgroundColor: {
      default: themeColors.background,
      ':hover': themeColors.hover,
    },
    paddingInline: themeSpace[2],
    paddingBlock: themeSpace[0.5],
    fontSize: '11px',
    color: {
      default: 'color-mix(in oklab, hsl(var(--foreground) / 1) 80%, transparent)',
      ':hover': themeColors.foreground,
    },
    cursor: 'pointer',
    transitionProperty: 'color, background-color, border-color',
    transitionDuration: themeDuration[150],
    transitionTimingFunction: themeEasing['in-out'],
  },
  monoText: { fontFamily: 'var(--font-mono)' },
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
  codeHost: {
    width: '100%',
    overflowX: 'auto',
    borderBottomLeftRadius: '9px',
    borderBottomRightRadius: '9px',
    backgroundColor: themeColors.background,
    fontSize: '0.8rem',
  },
  fullWidth: { width: '100%' },
  skeletonStack: {
    display: 'flex',
    flexDirection: 'column',
    gap: themeSpace[2],
    paddingInline: themeSpace[4],
    paddingBlock: themeSpace[4],
  },
  errorText: {
    paddingInline: themeSpace[4],
    paddingBlock: themeSpace[4],
    fontSize: themeFontSize.xs,
    lineHeight: themeLineHeight.xs,
    color: themeColors.mutedForeground,
  },
  callersSection: {
    marginTop: themeSpace[3],
    overflow: 'hidden',
    borderRadius: '10px',
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: {
      default: 'color-mix(in oklab, hsl(var(--foreground) / 1) 12%, transparent)',
      [DARK]: themeColors.border,
    },
    backgroundColor: themeColors.background,
  },
  callersHeader: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    borderBottomWidth: '1px',
    borderBottomStyle: 'solid',
    borderBottomColor: 'color-mix(in oklab, hsl(var(--foreground) / 1) 7%, transparent)',
    backgroundColor: 'color-mix(in oklab, hsl(var(--foreground)) 4%, hsl(var(--background)))',
    paddingInline: themeSpace[3],
    paddingBlock: '7px',
    fontSize: '12px',
    fontWeight: themeFontWeight.medium,
    color: themeColors.foreground,
  },
  callersSkeletonStack: {
    display: 'flex',
    flexDirection: 'column',
    gap: themeSpace[2],
    paddingInline: themeSpace[3],
    paddingBlock: themeSpace[3],
  },
  callersEmpty: {
    paddingInline: themeSpace[3],
    paddingBlock: themeSpace[3],
    fontSize: themeFontSize.xs,
    lineHeight: themeLineHeight.xs,
    color: themeColors.mutedForeground,
  },
  callerRow: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: themeSpace[2.5],
    borderBottomWidth: {
      default: '1px',
      ':last-child': 0,
    },
    borderBottomStyle: 'solid',
    borderBottomColor: 'color-mix(in oklab, hsl(var(--foreground) / 1) 7%, transparent)',
    paddingInline: themeSpace[3],
    paddingBlock: themeSpace[2],
    cursor: 'pointer',
    backgroundColor: {
      default: 'transparent',
      ':hover': themeColors.hover,
    },
    transitionProperty: 'background-color',
    transitionDuration: themeDuration[150],
    transitionTimingFunction: themeEasing['in-out'],
  },
  callerInfo: {
    minWidth: 0,
    flex: '1 1 0%',
  },
  callerHeadline: {
    display: 'flex',
    alignItems: 'baseline',
    gap: themeSpace[2],
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    whiteSpace: 'nowrap',
  },
  callerName: {
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    whiteSpace: 'nowrap',
    fontFamily: 'var(--font-mono)',
    fontSize: '12.2px',
    fontWeight: themeFontWeight.medium,
    color: themeColors.foreground,
  },
  callerLocation: {
    flexShrink: 0,
    fontFamily: 'var(--font-mono)',
    fontSize: '11.2px',
    color: themeColors.mutedForeground,
    fontVariantNumeric: 'tabular-nums',
  },
  callerPreview: {
    marginTop: themeSpace[0.5],
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    whiteSpace: 'nowrap',
    fontFamily: 'var(--font-mono)',
    fontSize: '11.5px',
    color: themeColors.mutedForeground,
  },
});

/** Matches the AST single-file ceiling (`1 MiB`) so every navigable definition line loads completely. */
const AST_PAGED_READ_BYTES = 1024 * 1024;
/** Hard safety ceiling when paging past 1 MiB to cover a specific target line. */
const HARD_MAX_PAGED_READ_BYTES = 2 * 1024 * 1024;

export type WorktreeReviewReadFileFn = (
  filePath: string
) => Promise<
  { readonly ok: true; readonly text: string } | { readonly ok: false; readonly message: string }
>;

export interface WorktreeReviewFileViewProps {
  readonly filePath: string;
  readonly line: number;
  readonly endLine?: number;
  readonly fileProvider: SessionFileProvider | null;
  /** Optional injected file reader for Storybook and unit tests. */
  readonly readFileOverride?: WorktreeReviewReadFileFn;
  readonly callers?: CodeNavCallersOk | null;
  readonly callersLoading?: boolean;
  readonly codeNavSupported: boolean;
  readonly canOpenInIde: boolean;
  readonly onBackToDiff: () => void;
  readonly onTokenClick: (payload: {
    readonly filePath: string;
    readonly token: TokenEventBase;
    readonly event: MouseEvent;
  }) => void;
  readonly onSelectCaller: (caller: CodeNavCallerItem) => void;
  readonly onTraceCallerFurther: (caller: CodeNavCallerItem) => void;
  readonly onOpenInIde: (filePath: string, line?: number, column?: number) => void;
  readonly onLineCountChange?: (lineCount: number) => void;
  readonly onCodeElementRef?: (node: HTMLElement | null) => void;
}

function splitPathParts(filePath: string): { dir: string; name: string } {
  const normalized = filePath.replace(/\\/g, '/');
  const idx = normalized.lastIndexOf('/');
  if (idx === -1) return { dir: '', name: normalized };
  return { dir: normalized.slice(0, idx + 1), name: normalized.slice(idx + 1) };
}

function getExtension(filePath: string): SupportedLanguages | undefined {
  const dot = filePath.lastIndexOf('.');
  if (dot === -1 || dot === filePath.length - 1) return undefined;
  return filePath.slice(dot + 1).toLowerCase() as SupportedLanguages;
}

function countNewlines(text: string): number {
  let count = 0;
  let idx = text.indexOf('\n');
  while (idx !== -1) {
    count += 1;
    idx = text.indexOf('\n', idx + 1);
  }
  return count;
}

async function readFileFromProvider(
  provider: SessionFileProvider,
  filePath: string,
  targetLine: number,
  signal: AbortSignal
): Promise<
  { readonly ok: true; readonly text: string } | { readonly ok: false; readonly message: string }
> {
  const opened = await provider.openFile(filePath);
  if (opened.status === 'unavailable') {
    return { ok: false, message: opened.message ?? opened.reason };
  }
  const { snapshot } = opened;
  if (snapshot.kind === 'text') {
    return { ok: true, text: snapshot.text };
  }
  if (snapshot.kind === 'paged-text') {
    const totalPages = Math.max(
      1,
      Math.ceil(snapshot.source.sizeBytes / Math.max(1, snapshot.source.pageBytes))
    );
    const desiredLine = Math.max(1, targetLine) + 40;
    const chunks: string[] = [];
    let bytesRead = 0;
    let linesRead = 1;
    for (let page = 0; page < totalPages; page += 1) {
      if (signal.aborted) return { ok: false, message: 'Cancelled' };
      const chunk = await snapshot.source.readPage(page, signal);
      chunks.push(chunk);
      bytesRead += snapshot.source.pageBytes;
      linesRead += countNewlines(chunk);
      // Read the entire AST-supported file (<= 1 MiB); for files larger than 1 MiB,
      // continue paging until `desiredLine` is covered (bounded by hard ceiling).
      if (bytesRead >= AST_PAGED_READ_BYTES && linesRead >= desiredLine) {
        break;
      }
      if (bytesRead >= HARD_MAX_PAGED_READ_BYTES) {
        break;
      }
    }
    return { ok: true, text: chunks.join('') };
  }
  if (snapshot.kind === 'binary') {
    return { ok: false, message: 'Binary file' };
  }
  return { ok: false, message: snapshot.message ?? snapshot.reason };
}

export function WorktreeReviewFileView({
  filePath,
  line,
  endLine,
  fileProvider,
  readFileOverride,
  callers,
  callersLoading = false,
  codeNavSupported,
  canOpenInIde,
  onBackToDiff,
  onTokenClick,
  onSelectCaller,
  onTraceCallerFurther,
  onOpenInIde,
  onLineCountChange,
  onCodeElementRef,
}: WorktreeReviewFileViewProps) {
  const resolvedTheme = useResolvedTheme();
  const activeDiffThemeName = useActiveVSCodeDiffThemeName();

  const targetEndLine = Math.max(1, line, endLine ?? line);
  const [fileState, setFileState] = useState<
    | { readonly status: 'loading' }
    | {
        readonly status: 'ready';
        readonly filePath: string;
        readonly text: string;
        readonly lineCount: number;
      }
    | { readonly status: 'error'; readonly message: string }
  >({ status: 'loading' });

  const loadedCoverageRef = useRef<{
    filePath: string;
    fileProvider: SessionFileProvider | null;
    readFileOverride: WorktreeReviewReadFileFn | undefined;
    lineCount: number;
  } | null>(null);

  useEffect(() => {
    const covered = loadedCoverageRef.current;
    if (
      covered &&
      covered.filePath === filePath &&
      covered.fileProvider === fileProvider &&
      covered.readFileOverride === readFileOverride &&
      covered.lineCount >= targetEndLine
    ) {
      return undefined;
    }

    let cancelled = false;
    const controller = new AbortController();
    loadedCoverageRef.current = null;
    setFileState({ status: 'loading' });

    const run = async () => {
      try {
        const result = readFileOverride
          ? await readFileOverride(filePath)
          : fileProvider
            ? await readFileFromProvider(fileProvider, filePath, targetEndLine, controller.signal)
            : { ok: false as const, message: 'File provider unavailable' };
        if (cancelled) return;
        if (result.ok) {
          const lineCount = countNewlines(result.text) + 1;
          loadedCoverageRef.current = {
            filePath,
            fileProvider,
            readFileOverride,
            lineCount,
          };
          setFileState({ status: 'ready', filePath, text: result.text, lineCount });
        } else {
          loadedCoverageRef.current = null;
          setFileState({ status: 'error', message: result.message });
        }
      } catch (error) {
        if (!cancelled) {
          loadedCoverageRef.current = null;
          setFileState({
            status: 'error',
            message: error instanceof Error ? error.message : String(error),
          });
        }
      }
    };
    void run();

    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [filePath, fileProvider, readFileOverride, targetEndLine]);

  const scrolledTargetRef = useRef<string | null>(null);
  const targetKey = `${filePath}:${line}`;

  const onTokenClickRef = useRef(onTokenClick);
  onTokenClickRef.current = onTokenClick;

  const handleTokenClick = useCallback(
    (token: TokenEventBase, event: MouseEvent) => {
      onTokenClickRef.current({ filePath, token, event });
    },
    [filePath]
  );

  const handlePostRender = useCallback(
    (node: HTMLElement) => {
      if (scrolledTargetRef.current === targetKey) return;
      const lineNode = node.shadowRoot?.querySelector<HTMLElement>(`[data-line="${line}"]`);
      if (lineNode) {
        scrolledTargetRef.current = targetKey;
        lineNode.scrollIntoView({ block: 'center', behavior: 'instant' });
      }
    },
    [line, targetKey]
  );

  const renderGutterUtility = useCallback(
    (getHoveredLine: () => { lineNumber: number } | undefined) => {
      if (!canOpenInIde) return null;
      return (
        <button
          type="button"
          title="↗ IDE"
          aria-label="Open line in IDE"
          onClick={(event) => {
            event.stopPropagation();
            const hovered = getHoveredLine();
            if (hovered) onOpenInIde(filePath, hovered.lineNumber);
          }}
          {...stylex.props(styles.gutterIdeButton)}
        >
          ↗
        </button>
      );
    },
    [canOpenInIde, filePath, onOpenInIde]
  );

  const workerOptions = useMemo<WorkerInitializationRenderOptions>(
    () => ({
      lineDiffType: 'word',
      preferredHighlighter: canUseWASM() ? 'highlights' : 'shiki-js',
      theme: activeDiffThemeName ?? DEFAULT_VSCODE_DIFF_THEME_FALLBACK,
      tokenizeMaxLineLength: 20_000,
      ...(codeNavSupported ? { useTokenTransformer: true } : {}),
    }),
    [activeDiffThemeName, codeNavSupported]
  );

  const fileContents = useMemo<FileContents | null>(() => {
    if (fileState.status !== 'ready') return null;
    return {
      name: filePath,
      contents: fileState.text,
      lang: getExtension(filePath),
    };
  }, [filePath, fileState]);

  const combinedUnsafeCSS = useMemo(() => {
    const parts: string[] = [];
    if (codeNavSupported) parts.push(REVIEW_INTERACTIVE_TOKEN_UNSAFE_CSS);
    if (canOpenInIde) parts.push(REVIEW_GUTTER_IDE_UNSAFE_CSS);
    return parts.length > 0 ? parts.join('\n') : undefined;
  }, [canOpenInIde, codeNavSupported]);

  const fileOptions = useMemo<FileOptions<undefined, undefined>>(
    () => ({
      preferredHighlighter: canUseWASM() ? 'highlights' : 'shiki-js',
      theme: activeDiffThemeName ?? DEFAULT_VSCODE_DIFF_THEME_FALLBACK,
      themeType: resolvedTheme,
      overflow: 'wrap',
      disableFileHeader: true,
      enableGutterUtility: canOpenInIde,
      ...(codeNavSupported
        ? {
            useTokenTransformer: true,
            onTokenClick: handleTokenClick,
          }
        : {}),
      ...(combinedUnsafeCSS !== undefined ? { unsafeCSS: combinedUnsafeCSS } : {}),
      onPostRender: handlePostRender,
    }),
    [
      activeDiffThemeName,
      canOpenInIde,
      codeNavSupported,
      combinedUnsafeCSS,
      handlePostRender,
      handleTokenClick,
      resolvedTheme,
    ]
  );

  const selectedLines = useMemo(
    () => ({
      start: Math.max(1, line),
      end: Math.max(line, endLine ?? line),
    }),
    [endLine, line]
  );

  const pierreHostStyle = useMemo<CSSProperties>(
    () =>
      ({
        ['--diffs-light-bg' as string]: 'hsl(var(--background))',
        ['--diffs-dark-bg' as string]: 'hsl(var(--background))',
        ['--diffs-bg-buffer-override' as string]: 'hsl(var(--background))',
        ['--diffs-bg-context-override' as string]: 'hsl(var(--background))',
        ['--diffs-selection-color-override' as string]:
          'color-mix(in oklab, hsl(var(--primary)) 16%, hsl(var(--background)))',
      }) as CSSProperties,
    []
  );

  const { dir, name } = splitPathParts(filePath);

  useEffect(() => {
    onLineCountChange?.(fileState.status === 'ready' ? fileState.lineCount : 0);
  }, [fileState, onLineCountChange]);

  const codeHostProps = stylex.props(styles.codeHost);

  return (
    <div data-worktree-review-file-view={filePath} {...stylex.props(styles.root)}>
      <section {...stylex.props(styles.card)}>
        <div data-file-view-sticky-header="" {...stylex.props(styles.stickyHeader)}>
          <div {...stylex.props(styles.headerPath)} title={`${filePath}:${line}`}>
            {dir ? <span {...stylex.props(styles.mutedNormal)}>{dir}</span> : null}
            {name}
            <span {...stylex.props(styles.lineNumber)}>:{line}</span>
          </div>

          <div {...stylex.props(styles.actions)}>
            {canOpenInIde ? (
              <button
                type="button"
                data-file-view-open-ide=""
                onClick={() => onOpenInIde(filePath, line)}
                {...stylex.props(styles.smallActionButton, styles.monoText)}
              >
                ↗ IDE :{line}
              </button>
            ) : null}
            <button
              type="button"
              data-file-view-back-diff=""
              onClick={onBackToDiff}
              {...stylex.props(styles.smallActionButton)}
            >
              ← Diff
            </button>
          </div>
        </div>

        <div
          ref={onCodeElementRef}
          {...codeHostProps}
          className={cn('lody-pierre-diff', codeHostProps.className)}
          style={{ ...codeHostProps.style, ...pierreHostStyle }}
        >
          {fileState.status === 'loading' ? (
            <div {...stylex.props(styles.skeletonStack)}>
              <Skeleton width="88%" height={12} />
              <Skeleton width="72%" height={12} />
              <Skeleton width="94%" height={12} />
              <Skeleton width="66%" height={12} />
            </div>
          ) : fileState.status === 'error' ? (
            <div {...stylex.props(styles.errorText)}>{fileState.message}</div>
          ) : fileContents ? (
            <DiffRenderWorkerProvider renderOptions={workerOptions}>
              <PierreFile
                file={fileContents}
                options={fileOptions}
                selectedLines={selectedLines}
                renderGutterUtility={canOpenInIde ? renderGutterUtility : undefined}
                className={stylex.props(styles.fullWidth).className}
              />
            </DiffRenderWorkerProvider>
          ) : null}
        </div>
      </section>

      {callersLoading || callers ? (
        <section data-worktree-review-callers="" {...stylex.props(styles.callersSection)}>
          <div {...stylex.props(styles.callersHeader)}>
            <span>
              调用方{' '}
              {callersLoading
                ? '(…)'
                : `(${callers?.items.length ?? 0}${
                    callers?.truncated && callers.totalCandidates
                      ? ` / ${callers.totalCandidates}`
                      : ''
                  })`}
            </span>
          </div>

          {callersLoading ? (
            <div {...stylex.props(styles.callersSkeletonStack)}>
              <Skeleton width="60%" height={12} />
              <Skeleton width="85%" height={12} />
            </div>
          ) : !callers || callers.items.length === 0 ? (
            <div {...stylex.props(styles.callersEmpty)}>0</div>
          ) : (
            <div>
              {callers.items.map((item, idx) => {
                const callerDisplayName = item.caller
                  ? formatCodeNavSymbolDisplayName(item.caller)
                  : splitPathParts(item.path).name;
                const fileName = splitPathParts(item.path).name;
                return (
                  <div
                    key={`${item.path}:${item.line}:${item.character}:${idx}`}
                    data-caller-row={`${item.path}:${item.line}`}
                    role="button"
                    tabIndex={0}
                    onClick={() => onSelectCaller(item)}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter' || event.key === ' ') {
                        event.preventDefault();
                        onSelectCaller(item);
                      }
                    }}
                    {...stylex.props(styles.callerRow)}
                  >
                    <div {...stylex.props(styles.callerInfo)}>
                      <div {...stylex.props(styles.callerHeadline)}>
                        <span {...stylex.props(styles.callerName)}>{callerDisplayName}</span>
                        <span
                          {...stylex.props(styles.callerLocation)}
                          title={`${item.path}:${item.line}`}
                        >
                          {fileName} :{item.line}
                        </span>
                      </div>
                      {item.previewLine ? (
                        <div {...stylex.props(styles.callerPreview)}>{item.previewLine.trim()}</div>
                      ) : null}
                    </div>

                    <div {...stylex.props(styles.actions)}>
                      {item.caller && codeNavSupported ? (
                        <button
                          type="button"
                          data-caller-trace-further=""
                          onClick={(event) => {
                            event.stopPropagation();
                            onTraceCallerFurther(item);
                          }}
                          {...stylex.props(styles.smallActionButton)}
                        >
                          ↑ 继续追查
                        </button>
                      ) : null}
                      {canOpenInIde ? (
                        <button
                          type="button"
                          data-caller-open-ide=""
                          onClick={(event) => {
                            event.stopPropagation();
                            onOpenInIde(item.path, item.line, item.character + 1);
                          }}
                          {...stylex.props(styles.smallActionButton)}
                        >
                          ↗ IDE
                        </button>
                      ) : null}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      ) : null}
    </div>
  );
}
