import * as stylex from '@stylexjs/stylex';
import { colors, shadow } from '@lody/ui/tokens/colors.stylex';
import { control, radius, space, text } from '@lody/ui/tokens/scales.stylex';
import { Button } from '@lody/ui/button';
import { Spinner } from '@lody/ui/spinner';
import {
  ChevronDown,
  ChevronRight,
  Eye,
  FoldVertical,
  GitBranch,
  Pin,
  RotateCw,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type {
  PaExpandedSegmentTurn,
  PaLineExpandResult,
  PaLineTreeNode,
  PaLineTreeResult,
} from '@lody/shared';

const NARROW_MEDIA = '@media (max-width: 859px)';

const styles = stylex.create({
  backdrop: {
    display: { default: 'none', [NARROW_MEDIA]: 'block' },
    position: 'absolute',
    inset: 0,
    zIndex: 19,
    backgroundColor: 'rgba(0, 0, 0, 0.28)',
    borderWidth: 0,
    padding: 0,
    cursor: 'default',
  },
  backdropOverlay: {
    display: 'block',
  },
  panel: {
    position: { default: 'relative', [NARROW_MEDIA]: 'absolute' },
    insetBlock: { default: 'auto', [NARROW_MEDIA]: 0 },
    insetInlineEnd: { default: 'auto', [NARROW_MEDIA]: 0 },
    zIndex: { default: 1, [NARROW_MEDIA]: 20 },
    width: { default: '320px', [NARROW_MEDIA]: 'min(320px, 100%)' },
    maxWidth: '100%',
    flexShrink: 0,
    display: 'flex',
    flexDirection: 'column',
    height: '100%',
    minHeight: 0,
    borderInlineStartWidth: '1px',
    borderInlineStartStyle: 'solid',
    borderInlineStartColor: colors.separator,
    backgroundColor: colors.secondaryBackground,
    boxShadow: { default: 'none', [NARROW_MEDIA]: shadow.popover },
    outline: 'none',
  },
  panelOverlay: {
    position: 'absolute',
    insetBlock: 0,
    insetInlineEnd: 0,
    zIndex: 20,
    width: 'min(320px, 100%)',
    boxShadow: shadow.popover,
  },
  header: {
    height: '48px',
    flexShrink: 0,
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingInline: space[3],
    borderBottomWidth: '1px',
    borderBottomStyle: 'solid',
    borderBottomColor: colors.separator,
  },
  headerTitle: {
    display: 'flex',
    alignItems: 'center',
    gap: space[1.5],
    fontSize: text.subheadlineSize,
    lineHeight: text.subheadlineLeading,
    fontWeight: 500,
    color: colors.label,
  },
  headerActions: {
    display: 'flex',
    alignItems: 'center',
    gap: space[1],
  },
  treeScroll: {
    flex: '1 1 0',
    minHeight: 0,
    overflowY: 'auto',
    paddingBlock: space[2],
    paddingInline: space[2],
    display: 'flex',
    flexDirection: 'column',
    gap: '2px',
  },
  headRow: {
    display: 'flex',
    alignItems: 'center',
    gap: space[2],
    minHeight: '32px',
    paddingInline: space[2],
    borderRadius: radius.small,
    color: colors.label,
    fontSize: text.subheadlineSize,
    fontWeight: 500,
  },
  headDot: {
    width: '8px',
    height: '8px',
    borderRadius: radius.full,
    backgroundColor: colors.accent,
    flexShrink: 0,
  },
  headTitle: {
    flex: '1 1 0',
    minWidth: 0,
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    whiteSpace: 'nowrap',
  },
  headCount: {
    fontSize: text.footnoteSize,
    color: colors.secondaryLabel,
    fontVariantNumeric: 'tabular-nums',
    flexShrink: 0,
  },
  railWrap: {
    position: 'relative',
    display: 'flex',
    flexDirection: 'column',
    gap: '2px',
    paddingInlineStart: '11px',
  },
  railLine: {
    position: 'absolute',
    top: '4px',
    bottom: '8px',
    insetInlineStart: '15px',
    width: '1.5px',
    backgroundColor: colors.separator,
    pointerEvents: 'none',
  },
  nodeRowWrap: {
    position: 'relative',
    display: 'flex',
    alignItems: 'center',
    gap: '2px',
    minHeight: '30px',
    width: '100%',
    borderRadius: radius.small,
    backgroundColor: { default: 'transparent', ':hover': colors.hoverFill },
  },
  nodeRowChild: {
    paddingInlineStart: space[4],
  },
  nodeRowSelected: {
    backgroundColor: colors.selectedFill,
  },
  nodeSelectButton: {
    flex: '1 1 0',
    minWidth: 0,
    display: 'flex',
    alignItems: 'center',
    gap: space[1.5],
    minHeight: '30px',
    paddingInline: space[1.5],
    paddingBlock: '4px',
    borderWidth: 0,
    borderRadius: radius.small,
    backgroundColor: 'transparent',
    color: colors.label,
    fontSize: text.subheadlineSize,
    textAlign: 'start',
    cursor: 'pointer',
  },
  nodeDot: {
    width: '7px',
    height: '7px',
    borderRadius: radius.full,
    borderWidth: '1.5px',
    borderStyle: 'solid',
    borderColor: colors.secondaryLabel,
    backgroundColor: colors.secondaryBackground,
    flexShrink: 0,
    zIndex: 1,
  },
  nodeDotFold: {
    borderColor: colors.label,
    backgroundColor: colors.label,
  },
  nodeDotPinned: {
    borderColor: colors.accent,
    backgroundColor: colors.accent,
  },
  chevronBtn: {
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    width: '20px',
    height: '20px',
    marginInlineStart: '2px',
    padding: 0,
    borderWidth: 0,
    borderRadius: radius.mini,
    backgroundColor: { default: 'transparent', ':hover': colors.hoverFill },
    color: colors.secondaryLabel,
    cursor: 'pointer',
    flexShrink: 0,
  },
  nodeTitle: {
    flex: '1 1 0',
    minWidth: 0,
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    whiteSpace: 'nowrap',
  },
  foldBadge: {
    fontSize: text.captionSize,
    lineHeight: text.captionLeading,
    color: colors.secondaryLabel,
    backgroundColor: colors.trayBackground,
    paddingInline: '5px',
    borderRadius: radius.mini,
    fontVariantNumeric: 'tabular-nums',
    flexShrink: 0,
  },
  pinGlyph: {
    color: colors.accent,
    flexShrink: 0,
  },
  timeText: {
    fontSize: text.captionSize,
    color: colors.tertiaryLabel,
    fontVariantNumeric: 'tabular-nums',
    flexShrink: 0,
  },
  detailDrawer: {
    flexShrink: 0,
    height: '44%',
    minHeight: '176px',
    maxHeight: '300px',
    display: 'flex',
    flexDirection: 'column',
    borderTopWidth: '1px',
    borderTopStyle: 'solid',
    borderTopColor: colors.separator,
    backgroundColor: colors.elevatedBackground,
  },
  detailHeader: {
    flexShrink: 0,
    display: 'flex',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: space[2],
    paddingInline: space[3],
    paddingBlock: space[2],
    borderBottomWidth: '1px',
    borderBottomStyle: 'solid',
    borderBottomColor: colors.separator,
  },
  detailMeta: {
    flex: '1 1 0',
    minWidth: 0,
    display: 'flex',
    flexDirection: 'column',
    gap: '2px',
  },
  detailTitle: {
    fontSize: text.subheadlineSize,
    lineHeight: text.subheadlineLeading,
    fontWeight: 500,
    color: colors.label,
    whiteSpace: 'normal',
    wordBreak: 'break-word',
  },
  detailTime: {
    fontSize: text.captionSize,
    color: colors.secondaryLabel,
    fontVariantNumeric: 'tabular-nums',
  },
  detailActions: {
    display: 'flex',
    alignItems: 'center',
    gap: '2px',
    flexShrink: 0,
  },
  iconActive: {
    color: colors.accent,
  },
  detailBody: {
    flex: '1 1 0',
    minHeight: '88px',
    overflowY: 'auto',
    padding: space[3],
    fontSize: text.footnoteSize,
    lineHeight: text.footnoteLeading,
    color: colors.label,
    whiteSpace: 'pre-wrap',
    wordBreak: 'break-word',
    overflowWrap: 'anywhere',
  },
  rawTurnsList: {
    display: 'flex',
    flexDirection: 'column',
    gap: space[2],
  },
  rawTurnItem: {
    padding: space[2],
    borderRadius: radius.small,
    backgroundColor: colors.secondaryBackground,
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: colors.separator,
    display: 'flex',
    flexDirection: 'column',
    gap: '4px',
  },
  rawTurnMeta: {
    fontSize: text.captionSize,
    color: colors.secondaryLabel,
    fontVariantNumeric: 'tabular-nums',
  },
  rawStatusRow: {
    display: 'flex',
    alignItems: 'center',
    gap: space[2],
    color: colors.secondaryLabel,
    fontSize: text.footnoteSize,
  },
  rawErrorBox: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: space[2],
    padding: space[2],
    borderRadius: radius.small,
    backgroundColor: colors.secondaryBackground,
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: colors.separator,
    color: colors.destructive,
    fontSize: text.footnoteSize,
  },
  retryBtn: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: '4px',
    height: control.small,
    paddingInline: space[2],
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: colors.separator,
    borderRadius: radius.small,
    backgroundColor: { default: colors.background, ':hover': colors.hoverFill },
    color: colors.label,
    fontSize: text.footnoteSize,
    cursor: 'pointer',
    flexShrink: 0,
  },
  loadMoreBtn: {
    alignSelf: 'center',
    height: control.small,
    paddingInline: space[3],
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: colors.separator,
    borderRadius: radius.small,
    backgroundColor: { default: colors.background, ':hover': colors.hoverFill },
    color: colors.label,
    fontSize: text.footnoteSize,
    cursor: 'pointer',
  },
  emptyNote: {
    paddingInline: space[3],
    paddingBlock: space[4],
    fontSize: text.footnoteSize,
    color: colors.tertiaryLabel,
  },
});

function formatCompactTime(iso: string): string {
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return iso.slice(0, 10);
  const d = new Date(ms);
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  const month = d.getMonth() + 1;
  const day = d.getDate();
  return `${month}/${day} ${hh}:${mm}`;
}

export interface PaContextTreePanelProps {
  tree: PaLineTreeResult | null;
  loading?: boolean;
  folding?: boolean;
  focusedNodeId?: string | null;
  /** Incrementing request counter so re-clicking the same folded divider re-focuses its node while tree refreshes (e.g. Pin) keep manual selection intact. */
  focusSeq?: number;
  /** Force overlay drawer mode (auto-enabled on narrow viewports `< 860px`). */
  overlay?: boolean;
  onClose: () => void;
  onFoldNow: () => void;
  onTogglePin: (nodeId: string, pinned: boolean) => void;
  onExpandNode: (
    nodeId: string,
    options?: { offset?: number; limit?: number; charOffset?: number }
  ) => Promise<PaLineExpandResult>;
}

/**
 * Right-hand vertical Git-Tree context panel (auto-overlays as a drawer on `< 860px`):
 * - 48px header (`<GitBranch /> 上下文`, `<FoldVertical />`, `<X />`)
 * - Pinned `● 当前对话` row with turn count (resets to 0 after fold)
 * - Newest-to-oldest timeline; fold chevron is a sibling native `<button>` (supports Enter/Space)
 * - Bottom detail drawer preserves selection across tree updates (e.g. Pin), shows full title,
 *   renders loading/error/retry states when expanding raw turns, and closes on `Escape`.
 */
export function PaContextTreePanel({
  tree,
  loading = false,
  folding = false,
  focusedNodeId = null,
  focusSeq = 0,
  overlay = false,
  onClose,
  onFoldNow,
  onTogglePin,
  onExpandNode,
}: PaContextTreePanelProps) {
  const [expandedFoldIds, setExpandedFoldIds] = useState<ReadonlySet<string>>(() => new Set());
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(focusedNodeId);
  const [rawOpen, setRawOpen] = useState(false);
  const [rawLoading, setRawLoading] = useState(false);
  const [rawError, setRawError] = useState<string | null>(null);
  const [rawTurns, setRawTurns] = useState<PaExpandedSegmentTurn[]>([]);
  const [rawNextOffset, setRawNextOffset] = useState<number | undefined>(undefined);
  const [rawHasMore, setRawHasMore] = useState(false);
  const lastFocusRef = useRef<{ nodeId: string | null; seq: number } | null>(null);
  const pendingExpandNodeIdRef = useRef<string | null>(null);
  const panelRef = useRef<HTMLElement | null>(null);
  const rawRequestSeqRef = useRef(0);

  const byId = useMemo(() => {
    const map = new Map<string, PaLineTreeNode>();
    for (const node of tree?.nodes ?? []) {
      map.set(node.id, node);
    }
    return map;
  }, [tree?.nodes]);

  const byIdRef = useRef(byId);
  byIdRef.current = byId;

  const expandAncestorsForNode = useCallback((nodeId: string, lookup: Map<string, PaLineTreeNode>) => {
    const ancestors: string[] = [];
    let cursor = lookup.get(nodeId);
    if (!cursor) return false;
    while (cursor?.parentFoldId) {
      ancestors.push(cursor.parentFoldId);
      cursor = lookup.get(cursor.parentFoldId);
    }
    if (ancestors.length > 0) {
      setExpandedFoldIds((prev) => {
        const next = new Set(prev);
        for (const id of ancestors) next.add(id);
        return next;
      });
    }
    return true;
  }, []);

  useEffect(() => {
    if (!focusedNodeId) {
      lastFocusRef.current = { nodeId: null, seq: focusSeq };
      pendingExpandNodeIdRef.current = null;
      return;
    }
    const prev = lastFocusRef.current;
    if (prev && prev.nodeId === focusedNodeId && prev.seq === focusSeq) return;
    lastFocusRef.current = { nodeId: focusedNodeId, seq: focusSeq };
    rawRequestSeqRef.current += 1;
    setSelectedNodeId(focusedNodeId);
    setRawOpen(false);
    setRawLoading(false);
    setRawError(null);
    setRawTurns([]);
    setRawHasMore(false);
    setRawNextOffset(undefined);
    const expanded = expandAncestorsForNode(focusedNodeId, byIdRef.current);
    pendingExpandNodeIdRef.current = expanded ? null : focusedNodeId;
  }, [expandAncestorsForNode, focusedNodeId, focusSeq]);

  useEffect(() => {
    const pendingId = pendingExpandNodeIdRef.current;
    if (!pendingId) return;
    if (expandAncestorsForNode(pendingId, byId)) {
      pendingExpandNodeIdRef.current = null;
    }
  }, [byId, expandAncestorsForNode]);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        if (!overlay && document.querySelector('[data-testid="pa-settings-popover"]')) {
          return;
        }
        event.preventDefault();
        event.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown, true);
    return () => window.removeEventListener('keydown', handleKeyDown, true);
  }, [onClose, overlay]);

  useEffect(() => {
    if (!overlay) return;
    const panel = panelRef.current;
    if (!panel) return;
    if (!panel.contains(document.activeElement)) {
      panel.focus({ preventScroll: true });
    }
  }, [overlay]);

  const topLevelNodes = useMemo(
    () => (tree?.nodes ?? []).filter((node) => !node.parentFoldId),
    [tree?.nodes]
  );

  const selectedNode = selectedNodeId ? (byId.get(selectedNodeId) ?? null) : null;

  const toggleFoldExpand = useCallback((foldId: string) => {
    setExpandedFoldIds((prev) => {
      const next = new Set(prev);
      if (next.has(foldId)) next.delete(foldId);
      else next.add(foldId);
      return next;
    });
  }, []);

  const loadRawPage = useCallback(
    async (nodeId: string, offset: number, append: boolean) => {
      const seq = ++rawRequestSeqRef.current;
      setRawLoading(true);
      setRawError(null);
      try {
        const res = await onExpandNode(nodeId, { offset, limit: 20 });
        if (rawRequestSeqRef.current !== seq) return;
        const pageTurns = res.turns ?? [];
        setRawTurns((prev) => (append ? [...prev, ...pageTurns] : pageTurns));
        setRawHasMore(res.hasMore);
        setRawNextOffset(res.nextOffset);
      } catch (error) {
        if (rawRequestSeqRef.current !== seq) return;
        setRawError(error instanceof Error && error.message.trim() ? error.message : '加载原文失败');
      } finally {
        if (rawRequestSeqRef.current === seq) {
          setRawLoading(false);
        }
      }
    },
    [onExpandNode]
  );

  const handleSelectNode = useCallback((nodeId: string) => {
    rawRequestSeqRef.current += 1;
    setSelectedNodeId(nodeId);
    setRawOpen(false);
    setRawLoading(false);
    setRawError(null);
    setRawTurns([]);
    setRawHasMore(false);
    setRawNextOffset(undefined);
  }, []);

  const handleToggleRaw = useCallback(() => {
    if (!selectedNode || selectedNode.kind !== 'segment') return;
    if (rawOpen) {
      rawRequestSeqRef.current += 1;
      setRawOpen(false);
      setRawLoading(false);
      setRawError(null);
      return;
    }
    setRawOpen(true);
    void loadRawPage(selectedNode.id, 0, false);
  }, [loadRawPage, rawOpen, selectedNode]);

  const headTurns = tree?.headTurns ?? 0;
  const canFold = headTurns > 0 && !folding && !tree?.inRound;

  const renderNodeRow = (node: PaLineTreeNode, isChild: boolean) => {
    const isFold = node.kind === 'fold';
    const isExpanded = isFold && expandedFoldIds.has(node.id);
    const isSelected = selectedNodeId === node.id;
    const childNodes: PaLineTreeNode[] =
      isFold && isExpanded
        ? [...node.covers]
            .reverse()
            .map((id) => byId.get(id))
            .filter((child): child is PaLineTreeNode => child !== undefined)
        : [];

    return (
      <div key={node.id}>
        <div
          {...stylex.props(
            styles.nodeRowWrap,
            isChild && styles.nodeRowChild,
            isSelected && styles.nodeRowSelected
          )}
        >
          {isFold ? (
            <button
              type="button"
              data-testid={`pa-tree-chevron-${node.id}`}
              aria-label={isExpanded ? '收起' : '展开'}
              aria-expanded={isExpanded}
              onClick={() => toggleFoldExpand(node.id)}
              {...stylex.props(styles.chevronBtn)}
            >
              {isExpanded ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
            </button>
          ) : null}
          <button
            type="button"
            data-testid={`pa-tree-node-${node.id}`}
            aria-pressed={isSelected}
            onClick={() => handleSelectNode(node.id)}
            {...stylex.props(styles.nodeSelectButton)}
          >
            <span
              aria-hidden
              {...stylex.props(
                styles.nodeDot,
                isFold && styles.nodeDotFold,
                node.pinned && styles.nodeDotPinned
              )}
            />
            <span {...stylex.props(styles.nodeTitle)}>{node.title}</span>
            {node.pinned ? <Pin size={11} aria-hidden {...stylex.props(styles.pinGlyph)} /> : null}
            {isFold ? (
              <span {...stylex.props(styles.foldBadge)}>{node.coveredSegments} 段</span>
            ) : (
              <span {...stylex.props(styles.timeText)}>{formatCompactTime(node.coversTo)}</span>
            )}
          </button>
        </div>
        {childNodes.map((child) => renderNodeRow(child, true))}
      </div>
    );
  };

  return (
    <>
      <button
        type="button"
        aria-label="关闭上下文面板"
        data-testid="pa-context-tree-backdrop"
        tabIndex={-1}
        onClick={onClose}
        {...stylex.props(styles.backdrop, overlay && styles.backdropOverlay)}
      />
      <aside
        ref={panelRef}
        tabIndex={-1}
        role={overlay ? 'dialog' : undefined}
        aria-modal={overlay ? true : undefined}
        aria-label="上下文"
        data-testid="pa-context-tree-panel"
        data-pa-tree-overlay={overlay ? 'true' : undefined}
        {...stylex.props(styles.panel, overlay && styles.panelOverlay)}
      >
        <div {...stylex.props(styles.header)}>
          <div {...stylex.props(styles.headerTitle)}>
            <GitBranch size={14} aria-hidden />
            <span>上下文</span>
          </div>
          <div {...stylex.props(styles.headerActions)}>
            <Button
              variant="ghost"
              size="mini"
              icon
              disabled={!canFold}
              aria-label="折叠当前对话"
              data-testid="pa-tree-fold-button"
              onClick={onFoldNow}
            >
              <FoldVertical size={15} />
            </Button>
            <Button
              variant="ghost"
              size="mini"
              icon
              aria-label="关闭上下文面板"
              data-testid="pa-tree-close-button"
              onClick={onClose}
            >
              <X size={15} />
            </Button>
          </div>
        </div>

        <div {...stylex.props(styles.treeScroll)}>
          <div data-testid="pa-tree-head-row" {...stylex.props(styles.headRow)}>
            <span aria-hidden {...stylex.props(styles.headDot)} />
            <span {...stylex.props(styles.headTitle)}>当前对话</span>
            <span data-testid="pa-tree-head-turns" {...stylex.props(styles.headCount)}>
              {headTurns}
            </span>
          </div>

          {topLevelNodes.length > 0 ? (
            <div {...stylex.props(styles.railWrap)}>
              <span aria-hidden {...stylex.props(styles.railLine)} />
              {topLevelNodes.map((node) => renderNodeRow(node, false))}
            </div>
          ) : !loading ? (
            <div {...stylex.props(styles.emptyNote)}>尚无折叠节点</div>
          ) : null}
        </div>

        {selectedNode ? (
          <div data-testid="pa-tree-detail" {...stylex.props(styles.detailDrawer)}>
            <div {...stylex.props(styles.detailHeader)}>
              <div {...stylex.props(styles.detailMeta)}>
                <div {...stylex.props(styles.detailTitle)}>{selectedNode.title}</div>
                <div {...stylex.props(styles.detailTime)}>
                  {formatCompactTime(selectedNode.coversFrom)} —{' '}
                  {formatCompactTime(selectedNode.coversTo)}
                </div>
              </div>
              <div {...stylex.props(styles.detailActions)}>
                <Button
                  variant="ghost"
                  size="mini"
                  icon
                  aria-label={selectedNode.pinned ? '取消固定' : '固定节点'}
                  aria-pressed={selectedNode.pinned}
                  data-testid="pa-tree-pin-button"
                  onClick={() => onTogglePin(selectedNode.id, !selectedNode.pinned)}
                >
                  <Pin size={14} {...stylex.props(selectedNode.pinned && styles.iconActive)} />
                </Button>
                {selectedNode.kind === 'segment' ? (
                  <Button
                    variant="ghost"
                    size="mini"
                    icon
                    aria-label="查看原文"
                    aria-pressed={rawOpen}
                    data-testid="pa-tree-raw-button"
                    onClick={handleToggleRaw}
                  >
                    <Eye size={14} {...stylex.props(rawOpen && styles.iconActive)} />
                  </Button>
                ) : null}
                <Button
                  variant="ghost"
                  size="mini"
                  icon
                  aria-label="关闭详情"
                  onClick={() => {
                    rawRequestSeqRef.current += 1;
                    setSelectedNodeId(null);
                    setRawOpen(false);
                    setRawLoading(false);
                    setRawError(null);
                  }}
                >
                  <X size={14} />
                </Button>
              </div>
            </div>

            <div {...stylex.props(styles.detailBody)}>
              {rawOpen && selectedNode.kind === 'segment' ? (
                <div {...stylex.props(styles.rawTurnsList)}>
                  {rawLoading && rawTurns.length === 0 ? (
                    <div data-testid="pa-tree-raw-loading" {...stylex.props(styles.rawStatusRow)}>
                      <Spinner size="small" label={null} />
                      <span>加载中…</span>
                    </div>
                  ) : null}
                  {rawError ? (
                    <div data-testid="pa-tree-raw-error" {...stylex.props(styles.rawErrorBox)}>
                      <span>{rawError}</span>
                      <button
                        type="button"
                        data-testid="pa-tree-raw-retry"
                        onClick={() => void loadRawPage(selectedNode.id, 0, false)}
                        {...stylex.props(styles.retryBtn)}
                      >
                        <RotateCw size={12} aria-hidden />
                        <span>重试</span>
                      </button>
                    </div>
                  ) : null}
                  {rawTurns.map((turn) => (
                    <div key={turn.id} {...stylex.props(styles.rawTurnItem)}>
                      <div {...stylex.props(styles.rawTurnMeta)}>
                        {turn.role === 'user' ? '用户' : 'Hebi8'} ·{' '}
                        {formatCompactTime(turn.timestamp)}
                      </div>
                      <div>{turn.text}</div>
                    </div>
                  ))}
                  {rawHasMore && rawNextOffset !== undefined ? (
                    <button
                      type="button"
                      disabled={rawLoading}
                      onClick={() => void loadRawPage(selectedNode.id, rawNextOffset, true)}
                      {...stylex.props(styles.loadMoreBtn)}
                    >
                      {rawLoading ? '…' : '加载更多'}
                    </button>
                  ) : null}
                </div>
              ) : (
                selectedNode.summary
              )}
            </div>
          </div>
        ) : null}
      </aside>
    </>
  );
}
