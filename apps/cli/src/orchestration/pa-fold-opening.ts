import {
  classifyPaUserTurn,
  estimateTokenCount,
  extractPaVisibleAssistantText,
  HEBI8_PA_TITLE,
  isBoardMaintenanceEntry,
  isBoardMaintenanceTurnId,
  isPaFoldEntry,
  isPaFoldTurnId,
  isSessionRolloverEntry,
  isSessionRolloverTurnId,
  type PaExpandedFoldChild,
  type PaExpandedSegmentTurn,
  type PaLineExpandResult,
  type SessionHistoryInput,
  type SessionId,
  type SessionMeta,
} from '@lody/shared';
import type {
  PaLineFoldNode,
  PaLineNode,
  PaLineSegmentNode,
  PaLineTree,
} from '@/lib/pa-line-store';
import {
  extractVisibleTurnText,
  formatElapsedInterval,
  truncateToTokenBudget,
  type CoordinatorQaExchange,
  type CoordinatorUserUtterance,
} from './board-fold-opening';
import { isPaRolloverCommand, paSegmentPositions } from './pa-segment-history';

const isPaHumanUserTurn = (entry: SessionHistoryInput): boolean =>
  entry.role === 'user' && classifyPaUserTurn(entry).kind === 'human';

export const PA_FOLD_OPENING_MAX_TOKENS = 14_000;
export const PA_NETWORK_DELTA_MAX_TOKENS = 4_000;
export const PA_LINE_EXPAND_MAX_BYTES = 32 * 1024;
export const PA_LINE_EXPAND_DEFAULT_LIMIT = 20;
const PA_LINE_EXPAND_SUMMARY_MAX_BYTES = 10 * 1024;

const PA_SECTION_IDENTITY_BUDGET = 1_200;
const PA_SECTION_PINS_BUDGET = 2_400;
const PA_SECTION_TREE_OVERVIEW_BUDGET = 2_400;
const PA_SECTION_RECENT_SEGMENTS_BUDGET = 3_600;
const PA_SECTION_VERBATIM_BUDGET = 3_900;
const PA_SECTION_EXPAND_GUIDE_BUDGET = 500;
const PA_WORKING_SET_BUDGET = 900;
export const PA_RECENT_WORK_MS = 15 * 60_000;

export const PA_RECENT_FULL_SEGMENTS = 2;
export const PA_RECENT_USER_COUNT = 4;
export const PA_RECENT_QA_ROUNDS = 2;

export type PaActiveWorkingSetInput = {
  readonly waits?: readonly {
    waitId: string;
    key?: string;
    state: string;
    reason?: string;
    registeredAt: number;
  }[];
  readonly operations?: readonly {
    operationId: string;
    kind: string;
    status: string;
    sessionIds: readonly string[];
  }[];
  readonly sessions?: readonly PaNetworkDeltaSession[];
};

export type BuildPaFoldOpeningInput = {
  readonly paSessionId: SessionId;
  readonly tree: PaLineTree;
  readonly recentUserMessages: readonly CoordinatorUserUtterance[];
  readonly recentExchanges: readonly CoordinatorQaExchange[];
  readonly nowIso: string;
  readonly lastSegmentEndedAtIso?: string;
  readonly usage?: SessionMeta['contextWindowUsage'];
  readonly workingSet?: PaActiveWorkingSetInput;
};

/**
 * Extract the visible human-facing text of a PA turn:
 * - For assistant turns, prefers `lody_pa_say` `parts` (stripping thought and raw tool noise),
 *   falling back to visible `text` items if zero `lody_pa_say` occurred.
 * - For user turns, extracts plain `text` items (plus `paReplyTo` quote header if present).
 */
export function extractPaVisibleTurnText(
  entry: Pick<SessionHistoryInput, 'role' | 'items' | 'paReplyTo'> | undefined
): string {
  if (!entry) return '';
  if (entry.role === 'assistant') {
    return extractPaVisibleAssistantText(entry.items);
  }
  const text = extractVisibleTurnText(entry);
  if (entry.role === 'user' && entry.paReplyTo?.quote) {
    const quoteLine = entry.paReplyTo.quote.replace(/\s+/g, ' ').trim();
    return quoteLine ? `[Replying to: ${quoteLine}]\n${text}`.trim() : text;
  }
  return text;
}

/**
 * Extract recent human user utterances (last 4) and closing visible Q&A rounds (last 2)
 * from PA Loro history, prioritizing `lody_pa_say` visible parts and stripping thoughts/tool noise.
 */
export function extractRecentPaContext(history: readonly SessionHistoryInput[]): {
  recentUserMessages: CoordinatorUserUtterance[];
  recentExchanges: CoordinatorQaExchange[];
} {
  const userEntries: SessionHistoryInput[] = [];
  const assistantTextByUserTurnId = new Map<string, string>();
  for (const entry of history) {
    if (
      isPaFoldTurnId(entry.id) ||
      isPaFoldEntry(entry) ||
      isBoardMaintenanceTurnId(entry.id) ||
      isBoardMaintenanceEntry(entry) ||
      isSessionRolloverTurnId(entry.id) ||
      isSessionRolloverEntry(entry)
    ) {
      continue;
    }
    if (isPaHumanUserTurn(entry)) {
      userEntries.push(entry);
    } else if (entry.role === 'assistant' && entry.userTurnId) {
      const text = extractPaVisibleTurnText(entry);
      if (text) assistantTextByUserTurnId.set(entry.userTurnId, text);
    }
  }

  const allUserUtterances: CoordinatorUserUtterance[] = [];
  const allExchanges: CoordinatorQaExchange[] = [];
  for (const entry of userEntries) {
    const text = extractPaVisibleTurnText(entry);
    if (!text) continue;
    allUserUtterances.push({
      turnId: entry.id,
      timestamp: entry.timestamp,
      text,
    });
    const assistantText = assistantTextByUserTurnId.get(entry.id);
    if (assistantText) {
      allExchanges.push({
        userTurnId: entry.id,
        timestamp: entry.timestamp,
        userText: text,
        assistantText,
      });
    }
  }

  return {
    recentUserMessages: allUserUtterances.slice(-PA_RECENT_USER_COUNT),
    recentExchanges: allExchanges.slice(-PA_RECENT_QA_ROUNDS),
  };
}

/**
 * Build a mechanical fallback summary for a PA segment when live `:seal` cannot run or parse.
 */
export function buildPaFallbackSegmentSummary(
  segmentEntries: readonly SessionHistoryInput[],
  coversFrom: string,
  coversTo: string,
  turnCount: number
): { title: string; tags: string[]; summary: string } {
  const userTexts: string[] = [];
  let lastAssistantText = '';
  for (const entry of segmentEntries) {
    const text = extractPaVisibleTurnText(entry);
    if (!text) continue;
    if (isPaHumanUserTurn(entry)) userTexts.push(text);
    else if (entry.role === 'assistant') lastAssistantText = text;
  }
  const firstUser = userTexts[0];
  const lastUser = userTexts.at(-1);
  const titleSource = firstUser ?? lastUser ?? `Segment ${coversFrom.slice(0, 10)}`;
  const title = Array.from(titleSource.replace(/\s+/g, ' ').trim()).slice(0, 60).join('');
  const lines = [`[Fallback summary — ${coversFrom} ~ ${coversTo}, ${turnCount} turns]`];
  if (firstUser) {
    lines.push(`- Opening: ${firstUser.replace(/\s+/g, ' ').slice(0, 320)}`);
  }
  if (lastUser && lastUser !== firstUser) {
    lines.push(`- Closing: ${lastUser.replace(/\s+/g, ' ').slice(0, 320)}`);
  }
  if (lastAssistantText) {
    lines.push(`- Last reply: ${lastAssistantText.replace(/\s+/g, ' ').slice(0, 320)}`);
  }
  return {
    title: title || `Segment ${coversFrom.slice(0, 10)}`,
    tags: ['fallback'],
    summary: lines.join('\n'),
  };
}

const isoDate = (iso: string): string => (iso.length >= 10 ? iso.slice(0, 10) : iso);

const formatSegmentWindow = (fromIso: string, toIso: string): string => {
  const fromDate = fromIso.length >= 10 ? fromIso.slice(5, 10) : fromIso;
  const fromTime = fromIso.length >= 16 ? fromIso.slice(11, 16) : '';
  const toDate = toIso.length >= 10 ? toIso.slice(5, 10) : toIso;
  const toTime = toIso.length >= 16 ? toIso.slice(11, 16) : '';
  if (fromTime && toTime) {
    return fromDate === toDate
      ? `${fromDate} ${fromTime}~${toTime}`
      : `${fromDate} ${fromTime}~${toDate} ${toTime}`;
  }
  return fromDate === toDate ? fromDate : `${fromDate}~${toDate}`;
};

const formatFoldHeader = (node: PaLineFoldNode): string =>
  `[${node.meta.id} · ${isoDate(node.meta.coversFrom)} ~ ${isoDate(node.meta.coversTo)} · ${node.meta.coveredSegments} segments / ${node.meta.coveredTurns} turns]`;

const formatPinnedHeader = (node: PaLineNode): string =>
  node.meta.kind === 'fold'
    ? `[PINNED] ${formatFoldHeader(node as PaLineFoldNode)}`
    : `[PINNED] [${node.meta.id} · ${isoDate(node.meta.coversFrom)} ~ ${isoDate(node.meta.coversTo)} · ${node.meta.turnRange.turnCount} turns]`;

const formatSegmentOneLine = (node: PaLineSegmentNode): string => {
  const tags = node.meta.tags.length > 0 ? `[${node.meta.tags.join(', ')}]` : '[]';
  return `${node.meta.id} | ${formatSegmentWindow(node.meta.coversFrom, node.meta.coversTo)} | ${tags} | ${node.meta.title}`;
};

/** Section 1: Trunk identity & full-duplex `lody_pa_say` / `lody_pa_read` contract. */
function buildIdentitySection(paSessionId: SessionId, budget: number): string {
  return truncateToTokenBudget(
    [
      `## 1. ${HEBI8_PA_TITLE} Trunk Identity & Full-Duplex Contract`,
      `You are ${HEBI8_PA_TITLE}, the workspace singleton Personal Assistant running on session ${paSessionId}.`,
      'Your Loro conversation continues uninterrupted across fold rollovers; this opening replaces the underlying ACP context.',
      'Visible replies and mid-round updates are lody_pa_say parts (1–3 sentence bubbles). Other work collapses in the conversation.',
      '[tg:<id>] identifies a Telegram reply target. A sticker is a Telegram file_id.',
      'Mid-round messages queue without cancellation. lody_pa_read consumes up to 16 KiB per page.',
    ].join('\n'),
    budget,
    'tail'
  );
}

/** Section 2: Pinned anchors (<= 8). */
function buildPinnedSection(tree: PaLineTree, budget: number): string {
  const pinnedNodes: PaLineNode[] = [];
  for (const pinId of tree.pins) {
    const node = tree.byId.get(pinId);
    if (node) pinnedNodes.push(node);
  }
  if (pinnedNodes.length === 0 || budget <= 0) return '';
  const heading = '## 2. Pinned Anchors';
  const headingTok = estimateTokenCount(`${heading}\n`);
  let remaining = Math.max(0, budget - headingTok);
  const perPin = Math.max(40, Math.floor(remaining / pinnedNodes.length));
  const blocks: string[] = [];
  for (const node of pinnedNodes) {
    const header = formatPinnedHeader(node);
    const headerTok = estimateTokenCount(`${header} `);
    const summaryBudget = Math.max(20, Math.min(perPin, remaining) - headerTok - 2);
    const summary = truncateToTokenBudget(node.summary, summaryBudget, 'tail');
    const block = summary ? `${header} ${summary}` : header;
    const tok = estimateTokenCount(`${block}\n\n`);
    if (tok <= remaining) {
      blocks.push(block);
      remaining -= tok;
    } else if (remaining > 20) {
      const tight = truncateToTokenBudget(block, remaining, 'tail');
      if (tight) {
        blocks.push(tight);
        remaining = 0;
      }
      break;
    }
  }
  if (blocks.length === 0) return '';
  return truncateToTokenBudget(`${heading}\n${blocks.join('\n\n')}`, budget, 'tail');
}

/** Section 3: Top-level merged tree overview (uncovered folds + earlier uncovered segments). */
function buildTreeOverviewSection(tree: PaLineTree, budget: number): string {
  if (budget <= 0) return '';
  const pinnedSet = new Set(tree.pins);
  const topFolds = tree.rootNodes.filter(
    (node): node is PaLineFoldNode => node.meta.kind === 'fold' && !pinnedSet.has(node.meta.id)
  );
  const uncoveredSegments = tree.rootNodes.filter(
    (node): node is PaLineSegmentNode => node.meta.kind === 'segment'
  );
  const earlierSegments = uncoveredSegments.slice(
    0,
    Math.max(0, uncoveredSegments.length - PA_RECENT_FULL_SEGMENTS)
  );
  if (topFolds.length === 0 && earlierSegments.length === 0) return '';

  const heading = '## 3. Merged History Tree Overview';
  const headingTok = estimateTokenCount(`${heading}\n`);
  let remaining = Math.max(0, budget - headingTok);
  const parts: string[] = [];

  if (topFolds.length > 0 && remaining > 40) {
    const keptFolds: string[] = [];
    const omittedIds: string[] = [];
    const perFold = Math.max(80, Math.floor(remaining / Math.min(topFolds.length, 4)));
    for (let i = topFolds.length - 1; i >= 0; i--) {
      const fold = topFolds[i]!;
      const header = formatFoldHeader(fold);
      const headerTok = estimateTokenCount(`${header} `);
      if (remaining <= headerTok + 12) {
        omittedIds.unshift(fold.meta.id);
        continue;
      }
      const summary = truncateToTokenBudget(
        fold.summary,
        Math.min(perFold, remaining - headerTok - 4),
        'tail'
      );
      const entry = summary ? `${header} ${summary}` : header;
      const entryTok = estimateTokenCount(`${entry}\n\n`);
      if (entryTok <= remaining) {
        keptFolds.unshift(entry);
        remaining -= entryTok;
      } else {
        omittedIds.unshift(fold.meta.id);
      }
    }
    if (omittedIds.length > 0) {
      parts.push(`(Earlier folds omitted for budget: ${omittedIds.join(', ')})`);
    }
    if (keptFolds.length > 0) parts.push(keptFolds.join('\n\n'));
  }

  if (earlierSegments.length > 0 && remaining > 24) {
    const keptLines: string[] = [];
    for (let i = earlierSegments.length - 1; i >= 0; i--) {
      const line = `- ${formatSegmentOneLine(earlierSegments[i]!)}`;
      const tok = estimateTokenCount(`${line}\n`);
      if (tok > remaining) break;
      keptLines.unshift(line);
      remaining -= tok;
    }
    if (keptLines.length > 0) parts.push(keptLines.join('\n'));
  }

  if (parts.length === 0) return '';
  return truncateToTokenBudget(`${heading}\n${parts.join('\n\n')}`, budget, 'tail');
}

/** Section 4: Complete summaries of the latest 2 uncovered segments. */
function buildRecentSegmentsSection(tree: PaLineTree, budget: number): string {
  if (budget <= 0) return '';
  const uncoveredSegments = tree.rootNodes.filter(
    (node): node is PaLineSegmentNode => node.meta.kind === 'segment'
  );
  const recentFull = uncoveredSegments.slice(-PA_RECENT_FULL_SEGMENTS);
  if (recentFull.length === 0) return '';

  const heading = '## 4. Recent Segments';
  const headingTok = estimateTokenCount(`${heading}\n`);
  const available = Math.max(0, budget - headingTok);
  const perFull = Math.max(100, Math.floor(available / recentFull.length));
  const blocks: string[] = [];
  let used = 0;
  for (let i = 0; i < recentFull.length; i++) {
    const seg = recentFull[i]!;
    const header = `### ${formatSegmentOneLine(seg)}`;
    const headerTok = estimateTokenCount(`${header}\n`);
    const remainingForThis = Math.max(
      40,
      Math.min(perFull, available - used - (recentFull.length - 1 - i) * 60)
    );
    const summary = truncateToTokenBudget(
      seg.summary,
      Math.max(24, remainingForThis - headerTok - 4),
      'tail'
    );
    const block = summary ? `${header}\n${summary}` : header;
    blocks.push(block);
    used += estimateTokenCount(`${block}\n\n`);
  }
  return truncateToTokenBudget(`${heading}\n${blocks.join('\n\n')}`, budget, 'tail');
}

/** Section 5: Verbatim tail (last 4 user messages + last 2 visible Q&A exchanges). */
function buildVerbatimTailSection(
  recentUserMessages: readonly CoordinatorUserUtterance[],
  recentExchanges: readonly CoordinatorQaExchange[],
  budget: number
): string {
  if (budget <= 0 || (recentUserMessages.length === 0 && recentExchanges.length === 0)) return '';
  const heading = '## 5. Verbatim Tail';
  const headingTok = estimateTokenCount(`${heading}\n`);
  const available = Math.max(0, budget - headingTok);

  const users = recentUserMessages.slice(-PA_RECENT_USER_COUNT);
  const exchanges = recentExchanges.slice(-PA_RECENT_QA_ROUNDS);
  const userTarget =
    users.length > 0 ? (exchanges.length > 0 ? Math.floor(available * 0.42) : available) : 0;

  let userSection = '';
  let userUsed = 0;
  if (users.length > 0 && userTarget > 40) {
    const sub = '### Recent User Messages';
    const subTok = estimateTokenCount(`${sub}\n`);
    const perMsg = Math.max(40, Math.floor((userTarget - subTok) / users.length));
    const lines = users.map((msg, idx) => {
      const prefix = `${idx + 1}. [${msg.timestamp}] `;
      const body = truncateToTokenBudget(
        msg.text,
        Math.max(20, perMsg - estimateTokenCount(prefix) - 2),
        'head-tail'
      );
      return `${prefix}${body}`;
    });
    userSection = truncateToTokenBudget(`${sub}\n${lines.join('\n')}`, userTarget, 'tail');
    userUsed = estimateTokenCount(`${userSection}\n\n`);
  }

  let exchangeSection = '';
  const exchangeBudget = Math.max(0, available - userUsed);
  if (exchanges.length > 0 && exchangeBudget > 60) {
    const sub = '### Closing Visible Q&A';
    const subTok = estimateTokenCount(`${sub}\n`);
    const perRound = Math.max(60, Math.floor((exchangeBudget - subTok) / exchanges.length));
    const blocks = exchanges.map((pair, idx) => {
      const roundHeader = `#### Round ${idx + 1} (${pair.timestamp})`;
      const headerTok = estimateTokenCount(`${roundHeader}\nUser: \n${HEBI8_PA_TITLE}: \n`);
      const bodyBudget = Math.max(30, perRound - headerTok - 4);
      const userShare = Math.max(15, Math.floor(bodyBudget * 0.35));
      const assistantShare = Math.max(15, bodyBudget - userShare);
      const userBody = truncateToTokenBudget(pair.userText, userShare, 'head-tail');
      const assistantBody = truncateToTokenBudget(pair.assistantText, assistantShare, 'head-tail');
      return `${roundHeader}\nUser: ${userBody}\n${HEBI8_PA_TITLE}: ${assistantBody}`;
    });
    exchangeSection = truncateToTokenBudget(
      `${sub}\n${blocks.join('\n\n')}`,
      exchangeBudget,
      'tail'
    );
  }

  const parts = [heading, userSection, exchangeSection].filter(Boolean);
  if (parts.length <= 1) return '';
  return truncateToTokenBudget(parts.join('\n\n'), budget, 'tail');
}

/** Section 6: `lody_pa_line_expand` guide. */
function buildExpandGuideSection(input: {
  nowIso: string;
  lastSegmentEndedAtIso?: string;
  usage?: SessionMeta['contextWindowUsage'];
}): string {
  const interval = formatElapsedInterval(input.lastSegmentEndedAtIso, input.nowIso);
  const usageLine = input.usage
    ? input.usage.size > 0
      ? `Previous segment usage: ${input.usage.used} / ${input.usage.size} tokens.`
      : `Previous segment usage: ${input.usage.used} tokens.`
    : 'Previous segment usage: unavailable.';
  return truncateToTokenBudget(
    [
      '## 6. Line Expand Guide',
      `Current time: ${input.nowIso} · Interval since previous segment: ${interval}.`,
      usageLine,
      'Summaries index immutable history. lody_pa_line_expand returns children or verbatim turns. lody_pa_line_pin retains up to 8 anchors.',
    ].join('\n'),
    PA_SECTION_EXPAND_GUIDE_BUDGET,
    'tail'
  );
}

const PA_TOOL_SIGNATURES = [
  'lody_pa_say({parts?:string[],replyTo?,quote?,react?,sticker?,end?:boolean})',
  'lody_pa_read({})',
  'lody_pa_line_expand({nodeId,offset?,limit?,charOffset?})',
  'lody_pa_line_pin({nodeId,pinned:boolean})',
  'lody_session_create_options({machineId?,agentConfigQuery?,localProjectQuery?,repoQuery?})',
  'lody_session_create({operationId,prompt,title?,agentRoleId?,agentRoleInstanceId?,machineId?,agentConfigId?,modelId?,modeId?,reasoningEffort?,workContext?:{kind:"chat"}|{kind:"local",projectId,worktree?,branch?}|{kind:"github",repo,branch?},standalone?})',
  'lody_session_chat({operationId,sessionId,prompt,deliveryMode?:"queue"|"steer"})',
  'lody_session_history({sessionId?,turnId?,offset?,limit?,cursor?,direction?,role?,maxChars?,maxTokens?,format?:"json"|"compact"})',
  'lody_session_status_many({sessionIds:string[]})',
  'lody_automation({command:{type:"register",program,key?,reason?,intervalMs?,expiresAt?,sessionId?}|{type:"list",sessionId?}|{type:"show"|"cancel",id}})',
  'lody_catalog({action:"machines"|"projects"|"agent_configs"|"agent_roles"|"mcp_servers",arguments?})',
  'call_mcp_tool Arguments accepts raw tool parameters without wrapper toolSummary.',
].join('\n');

function buildActiveWorkingSet(input: BuildPaFoldOpeningInput): string {
  const { waits = [], operations = [], sessions = [] } = input.workingSet ?? {};
  const heading = '### Active Working Set';
  const quote = (value: string) =>
    JSON.stringify(truncateToTokenBudget(value.replace(/\s+/g, ' '), 24, 'tail'));
  const active: { handle: string; detail: string }[] = [];
  const recent: string[] = [];
  for (const wait of waits) {
    const handle = `waitId=${wait.waitId} ${wait.state}`;
    const detail =
      ` key=${wait.key ? JSON.stringify(wait.key) : '(default)'} registeredAt=${new Date(wait.registeredAt).toISOString()}` +
      (wait.reason ? ` reason=${quote(wait.reason)}` : '');
    if (wait.state === 'waiting' || wait.state === 'checking') active.push({ handle, detail });
    else recent.push(handle + detail);
  }
  for (const op of operations) {
    const handle = `operationId=${op.operationId} ${op.kind} ${op.status}`;
    const detail = op.sessionIds.length ? ` sessionIds=${op.sessionIds.join(',')}` : '';
    if (op.status === 'active') active.push({ handle, detail });
    else recent.push(handle + detail);
  }
  const liveHandleCount = active.length;
  const since = Date.parse(input.nowIso) - PA_RECENT_WORK_MS;
  for (const session of sessions
    .filter((s) => !s.isArchived && !s.parentSessionId && s.id !== input.paSessionId)
    .sort((a, b) => b.updatedAtMs - a.updatedAtMs || a.id.localeCompare(b.id))) {
    const live = ['busy', 'running', 'queued', 'initializing', 'requestPermission'].includes(
      session.status ?? ''
    );
    if (!live && session.updatedAtMs < since) continue;
    const handle = `sessionId=${session.id} ${session.status ?? 'unknown'}`;
    const detail =
      ` machine=${session.machineName ?? session.machineId ?? 'unknown'} updatedAt=${new Date(session.updatedAtMs).toISOString()}` +
      (session.title ? ` title=${quote(session.title)}` : '');
    if (live) active.push({ handle, detail });
    else recent.push(handle + detail);
  }

  // Reserve every active handle before spending space on descriptions or recent work.
  const lines = [heading];
  const reference = `### Lody tool parameters\n${PA_TOOL_SIGNATURES}`;
  const cost = (line: string) => estimateTokenCount(`${line}\n`);
  const fixed = cost(heading) + cost(reference);
  const liveCost = active.slice(0, liveHandleCount).reduce((sum, row) => sum + cost(row.handle), 0);
  const maxCard =
    PA_FOLD_OPENING_MAX_TOKENS - PA_SECTION_IDENTITY_BUDGET - PA_SECTION_EXPAND_GUIDE_BUDGET - 8;
  let room = Math.min(maxCard, Math.max(PA_WORKING_SET_BUDGET, fixed + liveCost)) - fixed;
  const reserved = active.filter(({ handle }) => {
    const tokens = cost(handle);
    if (tokens > room) return false;
    room -= tokens;
    return true;
  });
  for (const { handle, detail } of reserved) {
    const extra = cost(handle + detail) - cost(handle);
    lines.push(extra <= room ? handle + detail : handle);
    if (extra <= room) room -= extra;
  }
  for (const row of recent) {
    if (cost(row) > room) continue;
    lines.push(row);
    room -= cost(row);
  }
  return [...lines, reference].join('\n');
}

/**
 * Deterministic 6-section PA fold-rollover opening builder.
 * Hard-capped at `<= 14,000` estimated tokens.
 */
export function buildPaFoldOpening(input: BuildPaFoldOpeningInput): string {
  const s1 = buildIdentitySection(input.paSessionId, PA_SECTION_IDENTITY_BUDGET);
  const s6 = [buildExpandGuideSection(input), buildActiveWorkingSet(input)].join('\n\n');

  const fixedTokens = estimateTokenCount(`${s1}\n\n${s6}\n\n`);
  const availableMiddle = Math.max(0, PA_FOLD_OPENING_MAX_TOKENS - fixedTokens);
  const nominalMiddle =
    PA_SECTION_PINS_BUDGET +
    PA_SECTION_TREE_OVERVIEW_BUDGET +
    PA_SECTION_RECENT_SEGMENTS_BUDGET +
    PA_SECTION_VERBATIM_BUDGET;
  const scale = availableMiddle < nominalMiddle ? availableMiddle / nominalMiddle : 1;

  const s2 = buildPinnedSection(input.tree, Math.floor(PA_SECTION_PINS_BUDGET * scale));
  const s3 = buildTreeOverviewSection(
    input.tree,
    Math.floor(PA_SECTION_TREE_OVERVIEW_BUDGET * scale)
  );
  const s4 = buildRecentSegmentsSection(
    input.tree,
    Math.floor(PA_SECTION_RECENT_SEGMENTS_BUDGET * scale)
  );
  const s5 = buildVerbatimTailSection(
    input.recentUserMessages,
    input.recentExchanges,
    Math.floor(PA_SECTION_VERBATIM_BUDGET * scale)
  );

  const assembled = [s1, s2, s3, s4, s5, s6].filter(Boolean).join('\n\n');
  if (estimateTokenCount(assembled) <= PA_FOLD_OPENING_MAX_TOKENS) {
    return assembled;
  }
  const middle = [s2, s3, s4, s5].filter(Boolean).join('\n\n');
  const trimmedMiddle = truncateToTokenBudget(middle, availableMiddle, 'tail');
  return [s1, trimmedMiddle, s6].filter(Boolean).join('\n\n');
}

export type PaNetworkDeltaSession = {
  readonly id: SessionId;
  readonly title?: string;
  readonly machineId?: string;
  readonly machineName?: string;
  readonly projectLabel?: string;
  readonly status?: string;
  readonly updatedAtMs: number;
  readonly isArchived?: boolean;
  readonly parentSessionId?: SessionId;
};

export type PaNetworkDeltaResult = {
  readonly xml: string | null;
  readonly nextWatermarkMs: number;
  readonly nextWatermarkSessionId?: string;
  readonly changedSessionIds: SessionId[];
  readonly omittedCount: number;
};

/**
 * Compute `<network_delta>` for non-PA top-level sessions strictly after cursor
 * `(watermarkMs, watermarkSessionId)`, sorted ascending so the cursor advances ONLY
 * to the last entry actually delivered within the `<= 4,000` token budget.
 * Returns `xml: null` when no sessions changed (no empty injection, no idle wakeups).
 */
export function buildPaNetworkDelta(input: {
  readonly paSessionId: SessionId;
  readonly watermarkMs: number;
  readonly watermarkSessionId?: string;
  readonly sessions: readonly PaNetworkDeltaSession[];
  readonly maxTokens?: number;
}): PaNetworkDeltaResult {
  const maxTokens = Math.min(
    PA_NETWORK_DELTA_MAX_TOKENS,
    input.maxTokens ?? PA_NETWORK_DELTA_MAX_TOKENS
  );
  const cursorId = input.watermarkSessionId ?? '';
  const changed = input.sessions
    .filter((s) => {
      if (s.id === input.paSessionId || s.parentSessionId || s.isArchived) return false;
      if (!Number.isFinite(s.updatedAtMs)) return false;
      if (s.updatedAtMs > input.watermarkMs) return true;
      return s.updatedAtMs === input.watermarkMs && cursorId.length > 0 && s.id > cursorId;
    })
    .sort((a, b) => a.updatedAtMs - b.updatedAtMs || a.id.localeCompare(b.id));

  if (changed.length === 0) {
    return {
      xml: null,
      nextWatermarkMs: input.watermarkMs,
      ...(input.watermarkSessionId ? { nextWatermarkSessionId: input.watermarkSessionId } : {}),
      changedSessionIds: [],
      omittedCount: 0,
    };
  }

  const probeOpenTag = `<network_delta watermark_from_ms="${input.watermarkMs}" watermark_to_ms="${changed.at(-1)!.updatedAtMs}">`;
  const closeTag = '</network_delta>';
  const envelopeTokens = estimateTokenCount(`${probeOpenTag}\n\n${closeTag}`);
  const reserveOverflowLine = 20;
  const bodyBudget = Math.max(0, maxTokens - envelopeTokens - reserveOverflowLine);

  const lines: string[] = [];
  const included: PaNetworkDeltaSession[] = [];
  let used = 0;
  for (const s of changed) {
    const title = (s.title?.trim() || '(untitled)').replace(/\s+/g, ' ').slice(0, 120);
    const where = [s.machineName || s.machineId, s.projectLabel].filter(Boolean).join(' / ');
    const status = s.status ?? 'idle';
    const atIso = new Date(s.updatedAtMs).toISOString();
    const line = `- [${status}] ${title}${where ? ` (${where})` : ''} · id=${s.id} · at=${atIso}`;
    const tok = estimateTokenCount(`${line}\n`);
    if (lines.length > 0 && used + tok > bodyBudget) break;
    if (lines.length === 0 && tok > bodyBudget) {
      const clipped = truncateToTokenBudget(line, Math.max(16, bodyBudget), 'tail');
      lines.push(clipped);
      included.push(s);
      used += estimateTokenCount(`${clipped}\n`);
      break;
    }
    lines.push(line);
    included.push(s);
    used += tok;
  }

  const lastDelivered = included.at(-1)!;
  const nextWatermarkMs = lastDelivered.updatedAtMs;
  const nextWatermarkSessionId = lastDelivered.id;
  const omittedCount = changed.length - included.length;
  if (omittedCount > 0) {
    lines.push(`- … ${omittedCount} more updated session(s) pending next turn`);
  }

  const openTag = `<network_delta watermark_from_ms="${input.watermarkMs}" watermark_to_ms="${nextWatermarkMs}">`;
  const xml = `${openTag}\n${lines.join('\n')}\n${closeTag}`;
  return {
    xml: estimateTokenCount(xml) <= maxTokens ? xml : truncateToTokenBudget(xml, maxTokens, 'tail'),
    nextWatermarkMs,
    nextWatermarkSessionId,
    changedSessionIds: included.map((s) => s.id),
    omittedCount,
  };
}

function fitStringToJsonByteBudget(
  build: (candidate: string, consumedChars: number) => unknown,
  text: string,
  maxBytes: number,
  appendEllipsis: boolean
): { text: string; truncated: boolean; consumedChars: number } {
  const chars = Array.from(text);
  if (Buffer.byteLength(JSON.stringify(build(text, chars.length)), 'utf8') <= maxBytes) {
    return { text, truncated: false, consumedChars: chars.length };
  }
  let low = 0;
  let high = chars.length;
  let bestMid = 0;
  let bestText = '';
  while (low <= high) {
    const mid = Math.floor((low + high) / 2);
    const prefix = chars.slice(0, mid).join('');
    const candidate = appendEllipsis ? (mid === 0 ? '…' : `${prefix}…`) : prefix;
    if (Buffer.byteLength(JSON.stringify(build(candidate, mid)), 'utf8') <= maxBytes) {
      bestMid = mid;
      bestText = candidate;
      low = mid + 1;
    } else {
      high = mid - 1;
    }
  }
  if (
    !bestText &&
    appendEllipsis &&
    Buffer.byteLength(JSON.stringify(build('', 0)), 'utf8') <= maxBytes
  ) {
    return { text: '', truncated: true, consumedChars: 0 };
  }
  return { text: bestText, truncated: true, consumedChars: bestMid };
}

const PA_LINE_EXPAND_CONTINUATION_HINT =
  'Pass the returned nextCharOffset (with the same offset) to read the remainder of this turn, or increment offset.';

export type PaHistoryReader = {
  readHistoryCount(): Promise<number>;
  readHistoryDirectory(
    offset: number,
    limit: number
  ): Promise<
    readonly {
      state: string;
      turnId?: string;
      scalars?: { id?: string; role?: string; userTurnId?: string };
    }[]
  >;
  readTurn(turnId: string): Promise<{ state: string; turn?: unknown }>;
};

export async function expandPaLineNode(args: {
  paSessionId: SessionId;
  tree: PaLineTree;
  nodeId: string;
  offset?: number;
  limit?: number;
  charOffset?: number;
  readHistory?: () => Promise<PaHistoryReader | null>;
}): Promise<PaLineExpandResult> {
  const node = args.tree.byId.get(args.nodeId);
  if (!node) {
    throw new Error(`PA_LINE_NODE_NOT_FOUND:Node "${args.nodeId}" does not exist`);
  }
  const offset = args.offset ?? 0;
  const limit = args.limit ?? PA_LINE_EXPAND_DEFAULT_LIMIT;
  const pinned = args.tree.pins.includes(node.meta.id);

  if (node.meta.kind === 'fold') {
    const totalChildren = node.meta.covers.length;
    const pageCoverIds = node.meta.covers.slice(offset, offset + limit);
    const includeSummary = offset === 0;

    const makeFoldPayload = (
      candidateChildren: PaExpandedFoldChild[],
      summaryValue: string | undefined,
      summaryTrimmed: boolean,
      truncated: boolean
    ): PaLineExpandResult => {
      const hasMore = offset + candidateChildren.length < totalChildren;
      return {
        type: 'pa/line-expand',
        paSessionId: args.paSessionId,
        node: node.meta as unknown as Record<string, unknown>,
        ...(summaryValue !== undefined ? { summary: summaryValue } : {}),
        ...(summaryTrimmed ? { summaryTruncated: true as const } : {}),
        pinned,
        offset,
        limit,
        totalChildren,
        children: candidateChildren,
        hasMore,
        ...(hasMore ? { nextOffset: offset + candidateChildren.length } : {}),
        ...(truncated ? { truncatedByBytes: true as const } : {}),
      };
    };

    let summaryText: string | undefined;
    let summaryTruncated = false;
    if (includeSummary) {
      const emptyEnvelopeBytes = Buffer.byteLength(
        JSON.stringify(makeFoldPayload([], '', true, true)),
        'utf8'
      );
      const summaryBudget =
        pageCoverIds.length > 0
          ? Math.min(
              PA_LINE_EXPAND_MAX_BYTES - 6 * 1024,
              emptyEnvelopeBytes + PA_LINE_EXPAND_SUMMARY_MAX_BYTES
            )
          : PA_LINE_EXPAND_MAX_BYTES;
      const fitted = fitStringToJsonByteBudget(
        (candidate) => makeFoldPayload([], candidate, true, true),
        node.summary,
        Math.max(emptyEnvelopeBytes, summaryBudget),
        true
      );
      summaryText = fitted.text;
      summaryTruncated = fitted.truncated;
    }

    const children: PaExpandedFoldChild[] = [];
    let truncatedByBytes = false;
    for (const childId of pageCoverIds) {
      const child = args.tree.byId.get(childId);
      const childObj: PaExpandedFoldChild = !child
        ? { id: childId, missing: true }
        : {
            id: child.meta.id,
            kind: child.meta.kind,
            seq: child.meta.seq,
            level: child.meta.level,
            coversFrom: child.meta.coversFrom,
            coversTo: child.meta.coversTo,
            title: child.meta.title,
            tags: [...child.meta.tags],
            summaryQuality: child.meta.summaryQuality,
            pinned: args.tree.pins.includes(child.meta.id),
            summary: child.summary,
          };
      const candidate = [...children, childObj];
      const reserveTruncated = truncatedByBytes || offset + candidate.length < totalChildren;
      if (
        Buffer.byteLength(
          JSON.stringify(
            makeFoldPayload(candidate, summaryText, summaryTruncated, reserveTruncated)
          ),
          'utf8'
        ) <= PA_LINE_EXPAND_MAX_BYTES
      ) {
        children.push(childObj);
        continue;
      }
      truncatedByBytes = true;
      if (children.length === 0 && !('missing' in childObj)) {
        const fitted = fitStringToJsonByteBudget(
          (candidateSummary) =>
            makeFoldPayload(
              [{ ...childObj, summary: candidateSummary, summaryTruncated: true }],
              summaryText,
              summaryTruncated,
              true
            ),
          childObj.summary,
          PA_LINE_EXPAND_MAX_BYTES,
          true
        );
        children.push({
          ...childObj,
          summary: fitted.text,
          summaryTruncated: true,
        });
      }
      break;
    }
    return makeFoldPayload(children, summaryText, summaryTruncated, truncatedByBytes);
  }

  const charOffset = args.charOffset ?? 0;
  const rangeIds: string[] = [];
  const reader = args.readHistory ? await args.readHistory() : null;
  if (reader && node.meta.turnRange.turnCount > 0) {
    const historyCount = await reader.readHistoryCount();
    if (historyCount > 0) {
      const directory = await reader.readHistoryDirectory(0, historyCount);
      const rows = directory.map((row) => ({ ...row.scalars, id: row.scalars?.id ?? row.turnId }));
      const segmentIndex = args.tree.segments.findIndex(
        (segment) => segment.meta.id === node.meta.id
      );
      const previous = args.tree.segments[segmentIndex - 1];
      for (const idx of paSegmentPositions(rows, {
        ...node.meta.turnRange,
        afterTurnId: previous?.meta.turnRange.endTurnId,
      })) {
        const id = rows[idx]?.id;
        if (id && directory[idx]?.state === 'ready') rangeIds.push(id);
      }
    }
  }

  const totalTurns = rangeIds.length;
  const includeSummary = offset === 0 && charOffset === 0;
  const makeSegmentPayload = (
    candidateTurns: PaExpandedSegmentTurn[],
    summaryValue: string | undefined,
    summaryTrimmed: boolean,
    paging: {
      hasMore: boolean;
      nextOffset?: number;
      nextCharOffset?: number;
      truncatedByBytes: boolean;
    }
  ): PaLineExpandResult => ({
    type: 'pa/line-expand',
    paSessionId: args.paSessionId,
    node: node.meta as unknown as Record<string, unknown>,
    ...(summaryValue !== undefined ? { summary: summaryValue } : {}),
    ...(summaryTrimmed ? { summaryTruncated: true as const } : {}),
    pinned,
    offset,
    limit,
    totalTurns,
    turns: candidateTurns,
    hasMore: paging.hasMore,
    ...(paging.hasMore && paging.nextOffset !== undefined ? { nextOffset: paging.nextOffset } : {}),
    ...(paging.nextCharOffset !== undefined ? { nextCharOffset: paging.nextCharOffset } : {}),
    ...(paging.truncatedByBytes ? { truncatedByBytes: true as const } : {}),
  });

  let summaryText: string | undefined;
  let summaryTruncated = false;
  if (includeSummary) {
    const emptyEnvelopeBytes = Buffer.byteLength(
      JSON.stringify(
        makeSegmentPayload([], '', true, {
          hasMore: true,
          nextOffset: totalTurns,
          nextCharOffset: 999_999,
          truncatedByBytes: true,
        })
      ),
      'utf8'
    );
    const summaryBudget =
      totalTurns > 0
        ? Math.min(
            PA_LINE_EXPAND_MAX_BYTES - 6 * 1024,
            emptyEnvelopeBytes + PA_LINE_EXPAND_SUMMARY_MAX_BYTES
          )
        : PA_LINE_EXPAND_MAX_BYTES;
    const fitted = fitStringToJsonByteBudget(
      (candidate) =>
        makeSegmentPayload([], candidate, true, {
          hasMore: true,
          nextOffset: totalTurns,
          nextCharOffset: 999_999,
          truncatedByBytes: true,
        }),
      node.summary,
      Math.max(emptyEnvelopeBytes, summaryBudget),
      true
    );
    summaryText = fitted.text;
    summaryTruncated = fitted.truncated;
  }

  const turns: PaExpandedSegmentTurn[] = [];
  let truncatedByBytes = false;
  let nextIndex = offset;
  let nextCharOffset: number | undefined;

  if (reader) {
    for (let idx = offset; idx < rangeIds.length && turns.length < limit; idx++) {
      const read = await reader.readTurn(rangeIds[idx]!);
      if (read.state !== 'ready' || !read.turn) {
        nextIndex = idx + 1;
        continue;
      }
      const entry = read.turn as SessionHistoryInput;
      if (
        isPaRolloverCommand(entry) ||
        isPaFoldEntry(entry) ||
        isBoardMaintenanceEntry(entry) ||
        isSessionRolloverEntry(entry)
      ) {
        nextIndex = idx + 1;
        continue;
      }
      const fullText = extractPaVisibleTurnText(entry);
      if (!fullText) {
        nextIndex = idx + 1;
        continue;
      }
      const fullChars = Array.from(fullText);
      const startChar = idx === offset && turns.length === 0 ? charOffset : 0;
      if (startChar >= fullChars.length) {
        nextIndex = idx + 1;
        continue;
      }
      const sliceText = (startChar > 0 ? fullChars.slice(startChar) : fullChars).join('');
      const turnObj: PaExpandedSegmentTurn = {
        id: entry.id,
        role: entry.role,
        timestamp: entry.timestamp,
        ...(entry.userTurnId ? { userTurnId: entry.userTurnId } : {}),
        text: sliceText,
        ...(startChar > 0 ? { charOffset: startChar, totalChars: fullChars.length } : {}),
      };
      const candidate = [...turns, turnObj];
      const hasMoreAfterThis = idx + 1 < rangeIds.length;
      const reserveTruncated = truncatedByBytes || hasMoreAfterThis;
      if (
        Buffer.byteLength(
          JSON.stringify(
            makeSegmentPayload(candidate, summaryText, summaryTruncated, {
              hasMore: hasMoreAfterThis,
              nextOffset: hasMoreAfterThis ? idx + 1 : undefined,
              truncatedByBytes: reserveTruncated,
            })
          ),
          'utf8'
        ) <= PA_LINE_EXPAND_MAX_BYTES
      ) {
        turns.push(turnObj);
        nextIndex = idx + 1;
        continue;
      }
      truncatedByBytes = true;
      if (turns.length === 0) {
        const fitted = fitStringToJsonByteBudget(
          (chunkText, consumedChars) => {
            const nextChar = startChar + consumedChars;
            return makeSegmentPayload(
              [
                {
                  id: entry.id,
                  role: entry.role,
                  timestamp: entry.timestamp,
                  ...(entry.userTurnId ? { userTurnId: entry.userTurnId } : {}),
                  text: chunkText,
                  truncated: true,
                  charOffset: startChar,
                  nextCharOffset: nextChar,
                  totalChars: fullChars.length,
                  hint: PA_LINE_EXPAND_CONTINUATION_HINT,
                },
              ],
              summaryText,
              summaryTruncated,
              {
                hasMore: true,
                nextOffset: idx,
                nextCharOffset: nextChar,
                truncatedByBytes: true,
              }
            );
          },
          sliceText,
          PA_LINE_EXPAND_MAX_BYTES,
          false
        );
        const nextChar = startChar + fitted.consumedChars;
        turns.push({
          id: entry.id,
          role: entry.role,
          timestamp: entry.timestamp,
          ...(entry.userTurnId ? { userTurnId: entry.userTurnId } : {}),
          text: fitted.text,
          truncated: true,
          charOffset: startChar,
          nextCharOffset: nextChar,
          totalChars: fullChars.length,
          hint: PA_LINE_EXPAND_CONTINUATION_HINT,
        });
        nextIndex = idx;
        nextCharOffset = nextChar;
      } else {
        nextIndex = idx;
      }
      break;
    }
  }

  const hasMore = nextCharOffset !== undefined || nextIndex < totalTurns;
  return makeSegmentPayload(turns, summaryText, summaryTruncated, {
    hasMore,
    nextOffset: hasMore ? nextIndex : undefined,
    nextCharOffset,
    truncatedByBytes,
  });
}
