import crypto from 'node:crypto';
import {
  HEBI8_PA_DEFAULT_HOLD_MS,
  HEBI8_PA_MAX_HOLD_MS,
  HEBI8_PA_TITLE,
  PA_CONFIRM_REACTION_EMOJIS,
  classifyPaUserTurn,
  estimateTokenCount,
  formatInvalidTelegramReactionError,
  isCanonicalTelegramMsgId,
  isValidRawTelegramStickerFileId,
  isValidTelegramReactionEmoji,
  normalizePaOutboundQuote,
  normalizePaSayWithStickerFallback,
  normalizeTelegramReactionEmoji,
  paFoldRolloverTurn,
  parseCanonicalTelegramMsgId,
  splitOversizedPaSayParts,
  type ACPSessionId,
  type MachineId,
  type PaChannel,
  type PaDeliveryState,
  type PaLineExpandResult,
  type PaLineFoldResult,
  type PaLineTreeResult,
  type PaReactParams,
  type PaReactResult,
  type PaReplyTo,
  type PaSayPayload,
  type PaStickerMeta,
  type ReplayPromptResult,
  type SessionHistoryInput,
  type SessionId,
  type SessionMeta,
  type WorkspaceHebi8PaSetting,
  type WorkspaceId,
} from '@lody/shared';
import {
  PA_LINE_MAX_PINS,
  isValidPaLineNodeId,
  normalizePaLineTags,
  normalizePaLineTitle,
  serializePaLineTreeNodes,
  type PaLineStore,
  type PaLineNode,
  type PaLineTree,
  type PaPendingReaction,
  type PaPendingReactionWake,
  type PaReleasedBatch,
  type PaReleasedBatchMember,
  type PaTelegramMessageMapping,
  type PaUnreadQueueItem,
} from '@/lib/pa-line-store';
import {
  buildPaFallbackSegmentSummary,
  buildPaFoldOpening,
  buildPaNetworkDelta,
  expandPaLineNode,
  extractRecentPaContext,
  PA_RECENT_WORK_MS,
  type PaActiveWorkingSetInput,
  type PaHistoryReader,
  type PaNetworkDeltaSession,
} from '@/orchestration/pa-fold-opening';
import { isPaRolloverCommand, paSegmentPositions } from '@/orchestration/pa-segment-history';

export const PA_READ_MAX_BYTES = 16 * 1024;

export interface PaRuntimeClock {
  now(): number;
  setTimeout(callback: () => void, ms: number): ReturnType<typeof setTimeout>;
  clearTimeout(timer: ReturnType<typeof setTimeout>): void;
}

const DEFAULT_CLOCK: PaRuntimeClock = {
  now: () => Date.now(),
  setTimeout: (cb, ms) => setTimeout(cb, ms),
  clearTimeout: (timer) => clearTimeout(timer),
};

export interface PaIncomingUserTurn {
  userTurnId: string;
  text: string;
  timestamp: string;
  paReplyTo?: PaReplyTo;
  channel?: PaChannel;
  tgMessageId?: string;
  immediate?: boolean;
  /** True when the turn carries non-text structured blocks (images, files, code/visual refs). */
  hasAttachments?: boolean;
  /** True when the turn is an automation, schedule, completion receipt, or cross-agent wake. */
  isNonHumanWake?: boolean;
}

/** Whether raw user input begins with a slash control command (never coalesced with normal text). */
export function isPaControlCommand(text: string): boolean {
  return text.trim().startsWith('/');
}

export interface PaReadUnreadResult {
  unreadCount: number;
  remainingCount: number;
  truncated: boolean;
  deliveredTurnIds: string[];
  text: string;
}

export type PaTelegramDelivery = {
  status: 'delivered' | 'partial' | 'unknown' | 'failed' | 'skipped';
  unknownCount: number;
  sentCount: number;
  totalCount: number;
  error?: string;
};

export interface PaTelegramRuntimePort {
  qualifies(sessionId: SessionId, telegramOrProactive: boolean): boolean;
  lookup(id: string): PaTelegramMessageMapping | undefined;
  lookupSticker?(fileId: string): PaStickerMeta | undefined;
  readonly lastInboundTgMessageId?: string;
  startTyping(sessionId: SessionId): void;
  stopTyping(sessionId?: SessionId): void;
  send(
    sessionId: SessionId,
    turnId: string,
    payload: PaSayPayload,
    options?: { defaultReactTgMsgId?: string; telegramOrProactive?: boolean }
  ): Promise<PaTelegramDelivery>;
}

export interface PaRecordSayInput {
  parts?: string[];
  sticker?: string;
  replyTo?: string;
  quote?: string;
  react?: string;
  end?: boolean;
}

export interface PaRecordSayResult {
  ok: true;
  spokeId: string;
  paSay: PaSayPayload;
  telegramDelivery?: PaTelegramDelivery;
}

export interface PaSummaryContext {
  sessionId: SessionId;
  meta?: SessionMeta;
  signal: AbortSignal;
}

export interface PaSegmentSummaryInput extends PaSummaryContext {
  segmentEntries: readonly SessionHistoryInput[];
  coversFrom: string;
  coversTo: string;
  turnCount: number;
  workingSet?: PaActiveWorkingSetInput;
}

export interface PaSegmentSummaryResult {
  title: string;
  tags: string[];
  summary: string;
  summaryQuality: 'written' | 'fallback';
}

export interface PaRuntimeCallbacks {
  /** Update a user turn's `paDelivery` field (and optionally mark `handled` or restore dispatchable `pending`). */
  markUserTurnDelivery?: (args: {
    sessionId: SessionId;
    userTurnId: string;
    delivery: PaDeliveryState;
    markHandled?: boolean;
    restoreDispatchable?: boolean;
  }) => Promise<void>;
  /** Trigger `SessionDispatchWatcher` to re-check and dispatch a released PA turn. */
  scheduleDispatch?: (sessionId: SessionId, userTurnId: string) => Promise<void> | void;
  /** Stamp `_meta.lody.paSay` onto the active assistant turn's tool call. */
  stampPaSayMeta?: (args: {
    sessionId: SessionId;
    assistantTurnId: string | null;
    payload: PaSayPayload;
  }) => Promise<void>;
  readUserTurnState?: (args: {
    sessionId: SessionId;
    userTurnId: string;
  }) => Promise<{ status?: string; paDelivery?: PaDeliveryState } | undefined>;
  /** Read current session history entries for fold-rollover & node expansion. */
  readSessionHistory?: (sessionId: SessionId) => Promise<SessionHistoryInput[]>;
  /** Read current session metadata (context usage, title, etc.). */
  readSessionMeta?: (sessionId: SessionId) => Promise<SessionMeta | undefined>;
  /** Read all workspace sessions for `<network_delta>` calculation. */
  listWorkspaceSessions?: () => Promise<PaNetworkDeltaSession[]>;
  /** Scoped automation and operation handles from the host's live owners. */
  readActiveWorkingSet?: (sessionId: SessionId, sinceMs: number) => PaActiveWorkingSetInput;
  /** Reset the underlying ACP session on fold-rollover while keeping `title: 'Hebi8'`. */
  resetUnderlyingAcpSession?: (args: {
    sessionId: SessionId;
    runId: string;
    nodeId: string;
    foldId?: string;
    foldedCount?: number;
    trigger: 'manual' | 'auto';
    openingText: string;
    usedBefore?: number;
    usedAfter?: number;
    title: string;
  }) => Promise<void>;
  /** Optional model-assisted segment summarizer; falls back mechanically if omitted/fails. */
  summarizeSegment?: (input: PaSegmentSummaryInput) => Promise<PaSegmentSummaryResult | null>;
  summarizeFold?: (
    input: PaSummaryContext & {
      nodes: readonly PaLineNode[];
      targetLevel: number;
    }
  ) => Promise<PaSegmentSummaryResult | null>;
  applyUserReaction?: (args: {
    sessionId: SessionId;
    turnId: string;
    targetId: string;
    emoji: string;
    active: boolean;
  }) => Promise<void>;
  wakeFromReaction?: (args: {
    sessionId: SessionId;
    targetId: string;
    quote?: string;
    emoji: string;
    reactionLine: string;
    channel?: PaChannel;
    tgMessageId?: string;
    wakeTurnId?: string;
  }) => Promise<string | boolean | null | undefined>;
  cancelPendingReactionWake?: (args: {
    sessionId: SessionId;
    userTurnId: string;
  }) => Promise<boolean | void>;
}

const PA_MAX_PENDING_REACTIONS = 50;

function formatPaReactionLine(
  reaction: Pick<PaPendingReaction, 'targetId' | 'quote' | 'emoji' | 'tgMessageId'>
): string {
  const quote = reaction.quote?.replace(/\s+/g, ' ').trim();
  const quotePart = quote ? ` ("${quote.slice(0, 120)}")` : '';
  const tgPrefix = reaction.tgMessageId ? `[${reaction.tgMessageId}] ` : '';
  return `${tgPrefix}[Reaction] 用户对 ${reaction.targetId}${quotePart} 回应了 ${reaction.emoji}`;
}

type PaHeldMessage = {
  userTurnId: string;
  text: string;
  timestamp: string;
  paReplyTo?: PaReplyTo;
  channel?: PaChannel;
  tgMessageId?: string;
  isNonHumanWake?: boolean;
  hasAttachments?: boolean;
  overridePrimaryText?: string;
};

type PaSessionState = {
  inRound: boolean;
  roundChannel: PaChannel;
  roundProactive: boolean;
  roundLastTgMsgId?: string;
  roundEndedSay: boolean;
  transferringHost: boolean;
  activeTurnId: string | null;
  activeUserTurnId: string | null;
  activeBatchRepresentativeId: string | null;
  pendingWatermark: { ms: number; sessionId?: string } | null;
  roundSayCount: number;
  lastSayTimestampMs: number;
  holdingBatch: PaHeldMessage[];
  holdTimer: ReturnType<typeof setTimeout> | null;
  holdExpectedNewestId: string | null;
  lastHoldMs: number;
  unreadQueue: PaUnreadQueueItem[];
  unreadHydrated: boolean;
  remindedCount: number;
  seenOrConsumedTurnIds: Set<string>;
  activeRoundTurnIds: Set<string>;
  nonHumanWakeTurnIds: Set<string>;
  knownHumanWakeTurnIds: Set<string>;
  checkedUnreadIdentityTurnIds: Set<string>;
  /** Durable released batches keyed by their queue-head `representativeTurnId`. */
  releasedBatches: Map<string, PaReleasedBatch>;
  pendingReactions: PaPendingReaction[];
  pendingReactionWakes: PaPendingReactionWake[];
  wokenReactionTurnIds: Set<string>;
  canceledReactionWakeTurnIds: Set<string>;
  pendingOpening?: {
    acpSessionId?: ACPSessionId;
    text?: string;
    replay: ReplayPromptResult | null;
  };
  /** Serialized async lock chain per session (prevents HoldMS expiry / ingress races). */
  serialChain: Promise<void>;
};

const WHITESPACE_OR_CONTROL_RE = /[\s\p{Cc}]/u;
export const PA_DEFAULT_CONTEXT_BUDGET = 1_000_000;
export const PA_AUTO_FOLD_MAX_TOKENS = 250_000;
export const PA_AUTO_FOLD_WINDOW_RATIO = 0.4;

function createEmptySessionState(): PaSessionState {
  return {
    inRound: false,
    roundChannel: 'lody',
    roundProactive: false,
    roundLastTgMsgId: undefined,
    roundEndedSay: false,
    transferringHost: false,
    activeTurnId: null,
    activeUserTurnId: null,
    activeBatchRepresentativeId: null,
    pendingWatermark: null,
    roundSayCount: 0,
    lastSayTimestampMs: 0,
    holdingBatch: [],
    holdTimer: null,
    holdExpectedNewestId: null,
    lastHoldMs: HEBI8_PA_DEFAULT_HOLD_MS,
    unreadQueue: [],
    unreadHydrated: false,
    remindedCount: 0,
    seenOrConsumedTurnIds: new Set(),
    activeRoundTurnIds: new Set(),
    nonHumanWakeTurnIds: new Set(),
    knownHumanWakeTurnIds: new Set(),
    checkedUnreadIdentityTurnIds: new Set(),
    releasedBatches: new Map(),
    pendingReactions: [],
    pendingReactionWakes: [],
    wokenReactionTurnIds: new Set(),
    canceledReactionWakeTurnIds: new Set(),
    serialChain: Promise.resolve(),
  };
}

function clampHoldMs(value: number | undefined): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return HEBI8_PA_DEFAULT_HOLD_MS;
  return Math.max(0, Math.min(HEBI8_PA_MAX_HOLD_MS, Math.round(value)));
}

function formatReplyContext(replyTo: PaReplyTo | undefined): string | null {
  if (!replyTo) return null;
  const quote = replyTo.quote.replace(/\s+/g, ' ').trim();
  const linked = replyTo.linkedSessionId ? ` session=${replyTo.linkedSessionId}` : '';
  return `> [reply_to=${replyTo.targetId} from=${replyTo.from}${linked}] ${quote}`;
}

export function formatSinglePaMessageForPrompt(msg: {
  userTurnId: string;
  text: string;
  timestamp: string;
  paReplyTo?: PaReplyTo;
  tgMessageId?: string;
}): string {
  const lines: string[] = [];
  const replyLine = formatReplyContext(msg.paReplyTo);
  if (replyLine) lines.push(replyLine);
  if (msg.tgMessageId) lines.push(`[${msg.tgMessageId}]`);
  lines.push(msg.text);
  return lines.join('\n');
}

export function formatCoalescedPaMessagesForPrompt(
  messages: readonly {
    userTurnId: string;
    text: string;
    timestamp: string;
    paReplyTo?: PaReplyTo;
    tgMessageId?: string;
  }[]
): string {
  if (messages.length === 0) return '';
  if (messages.length === 1) {
    return formatSinglePaMessageForPrompt(messages[0]!);
  }
  return messages
    .map((msg, index) => {
      const header = `[${index + 1}/${messages.length}] (${msg.timestamp}, msg_id=${msg.userTurnId})`;
      return `${header}\n${formatSinglePaMessageForPrompt(msg)}`;
    })
    .join('\n\n');
}

function fitCodePointsToUtf8Budget(
  prefix: string,
  bodyChars: readonly string[],
  startOffset: number,
  suffix: string,
  maxBytes: number
): { slice: string; consumedChars: number; truncated: boolean } {
  const remainingChars = bodyChars.length - startOffset;
  const fullText = bodyChars.slice(startOffset).join('');
  if (Buffer.byteLength(prefix + fullText, 'utf8') <= maxBytes) {
    return { slice: fullText, consumedChars: remainingChars, truncated: false };
  }

  let low = 0;
  let high = remainingChars;
  let bestCount = 0;
  let bestSlice = '';
  while (low <= high) {
    const mid = Math.floor((low + high) / 2);
    const candidate = bodyChars.slice(startOffset, startOffset + mid).join('');
    if (Buffer.byteLength(prefix + candidate + suffix, 'utf8') <= maxBytes) {
      bestCount = mid;
      bestSlice = candidate;
      low = mid + 1;
    } else {
      high = mid - 1;
    }
  }
  return { slice: bestSlice, consumedChars: bestCount, truncated: true };
}

/**
 * Single-writer runtime for a workspace's singleton Hebi8 PA session.
 *
 * Implements:
 * - Idle `HoldMS` sliding window with lock-held newest-message-ID recheck
 *   (adapted from `hebi8/internal/kernel/trunk.go`)
 * - Mid-round zero-cancel queueing (`paUnreadQueue`), step-wise factual unread
 *   reminders, `<= 16 KiB` paginated `lody_pa_read`, and turn-end `flushUnread`
 *   auto-continuation (adapted from `hebi8/internal/session/conversation.go` & `hands/chat.go`)
 * - Deterministic `<= 14,000`-token fold-rollover opening and
 *   fixed-watermark `H` `<= 4,000`-token `<network_delta>`
 */
export class PaRuntime {
  private readonly summaryLifetime = new AbortController();
  private readonly states = new Map<SessionId, PaSessionState>();
  private readonly clock: PaRuntimeClock;
  private telegram?: PaTelegramRuntimePort;

  constructor(
    private readonly options: {
      workspaceId: WorkspaceId;
      hostMachineId?: MachineId;
      lineStore: PaLineStore;
      callbacks?: PaRuntimeCallbacks;
      clock?: PaRuntimeClock;
    }
  ) {
    this.clock = options.clock ?? DEFAULT_CLOCK;
  }

  attachTelegram(port: PaTelegramRuntimePort | undefined): void {
    this.telegram = port;
  }

  private resetRoundOrigin(state: PaSessionState, proactive = false): void {
    state.roundChannel = 'lody';
    state.roundProactive = proactive;
    state.roundLastTgMsgId = undefined;
    state.roundEndedSay = false;
  }

  private pickOrigin(src: {
    channel?: PaChannel;
    tgMessageId?: string;
    isNonHumanWake?: boolean;
  }): { channel?: PaChannel; tgMessageId?: string; isNonHumanWake?: boolean } {
    return {
      ...(src.channel ? { channel: src.channel } : {}),
      ...(src.tgMessageId ? { tgMessageId: src.tgMessageId } : {}),
      ...(src.isNonHumanWake !== undefined ? { isNonHumanWake: src.isNonHumanWake } : {}),
    };
  }

  private syncRoundTyping(sessionId: SessionId, state: PaSessionState): void {
    const tgOrProactive = state.roundChannel === 'telegram' || state.roundProactive;
    if (
      state.inRound &&
      !state.roundEndedSay &&
      this.telegram?.qualifies(sessionId, tgOrProactive)
    ) {
      this.telegram.startTyping(sessionId);
    } else {
      this.telegram?.stopTyping(sessionId);
    }
  }

  refreshTelegramTyping(sessionId: SessionId): void {
    const state = this.states.get(sessionId);
    if (state) this.syncRoundTyping(sessionId, state);
  }

  stopRoundTyping(sessionId: SessionId, turnId?: string): void {
    const state = this.states.get(sessionId);
    if (!state?.inRound || (turnId && state.activeTurnId && state.activeTurnId !== turnId)) return;
    state.roundEndedSay = true;
    this.telegram?.stopTyping(sessionId);
  }

  private applyConsumedTurnOrigin(
    state: PaSessionState,
    item: {
      userTurnId: string;
      channel?: PaChannel;
      tgMessageId?: string;
      isNonHumanWake?: boolean;
    }
  ): void {
    const isWake = item.isNonHumanWake === true || state.nonHumanWakeTurnIds.has(item.userTurnId);
    if (isWake) return;
    state.roundProactive = false;
    const validTgId = isCanonicalTelegramMsgId(item.tgMessageId)
      ? item.tgMessageId.trim()
      : undefined;
    state.roundChannel = item.channel === 'telegram' || Boolean(validTgId) ? 'telegram' : 'lody';
    if (validTgId) {
      state.roundLastTgMsgId = validTgId;
    }
  }

  private getState(sessionId: SessionId): PaSessionState {
    let state = this.states.get(sessionId);
    if (!state) {
      state = createEmptySessionState();
      this.states.set(sessionId, state);
    }
    return state;
  }

  private runSerialized<T>(
    sessionId: SessionId,
    fn: (state: PaSessionState) => Promise<T>
  ): Promise<T> {
    const state = this.getState(sessionId);
    const next = state.serialChain.then(() => fn(state));
    state.serialChain = next.then(
      () => undefined,
      () => undefined
    );
    return next;
  }

  private async backfillUnreadWakeIdentityLocked(
    sessionId: SessionId,
    state: PaSessionState
  ): Promise<void> {
    let dirty = false;
    const uncheckedIds = new Set<string>();
    for (const item of state.unreadQueue) {
      if (item.isNonHumanWake === true) {
        state.nonHumanWakeTurnIds.add(item.userTurnId);
        state.checkedUnreadIdentityTurnIds.add(item.userTurnId);
      } else if (item.isNonHumanWake === false) {
        state.knownHumanWakeTurnIds.add(item.userTurnId);
        state.checkedUnreadIdentityTurnIds.add(item.userTurnId);
      } else if (!state.checkedUnreadIdentityTurnIds.has(item.userTurnId)) {
        uncheckedIds.add(item.userTurnId);
      }
    }
    if (uncheckedIds.size > 0 && this.options.callbacks?.readSessionHistory) {
      try {
        const history = await this.options.callbacks.readSessionHistory(sessionId);
        const byId = new Map<string, SessionHistoryInput>();
        for (const entry of history) {
          byId.set(entry.id, entry);
        }
        for (const item of state.unreadQueue) {
          if (!uncheckedIds.has(item.userTurnId)) continue;
          const orig = byId.get(item.userTurnId);
          if (!orig) continue;
          state.checkedUnreadIdentityTurnIds.add(item.userTurnId);
          const turnClass = classifyPaUserTurn(orig);
          if (orig.inputConfig?.paChannel && !item.channel) {
            item.channel = orig.inputConfig.paChannel;
            dirty = true;
          }
          if (orig.inputConfig?.paTgMessageId && !item.tgMessageId) {
            item.tgMessageId = orig.inputConfig.paTgMessageId;
            dirty = true;
          }
          if (turnClass.kind === 'system_wake' || turnClass.kind === 'continue') {
            item.isNonHumanWake = true;
            state.nonHumanWakeTurnIds.add(item.userTurnId);
            dirty = true;
          } else if (turnClass.kind === 'human') {
            item.isNonHumanWake = false;
            state.knownHumanWakeTurnIds.add(item.userTurnId);
            dirty = true;
          }
        }
      } catch {
        void 0;
      }
    }
    if (dirty) {
      await this.persistUnreadQueue(state);
    }
  }

  private async ensureUnreadHydrated(sessionId: SessionId, state: PaSessionState): Promise<void> {
    if (state.unreadHydrated) return;
    state.unreadHydrated = true;
    try {
      const persisted = await this.options.lineStore.readUnreadQueue(this.options.workspaceId);
      if (persisted.length > 0 && state.unreadQueue.length === 0) {
        state.unreadQueue.push(...persisted);
      }
    } catch {
      void 0;
    }
    await this.backfillUnreadWakeIdentityLocked(sessionId, state);
    try {
      const persistedBatches = await this.options.lineStore.readReleasedBatches(
        this.options.workspaceId
      );
      for (const batch of persistedBatches) {
        if (!state.releasedBatches.has(batch.representativeTurnId)) {
          state.releasedBatches.set(batch.representativeTurnId, batch);
        }
      }
    } catch {
      void 0;
    }
    try {
      const persistedReactions = await this.options.lineStore.readPendingReactions(
        this.options.workspaceId
      );
      if (persistedReactions.items.length > 0 && state.pendingReactions.length === 0) {
        state.pendingReactions.push(...persistedReactions.items);
      }
      if (persistedReactions.wakes.length > 0 && state.pendingReactionWakes.length === 0) {
        state.pendingReactionWakes.push(...persistedReactions.wakes);
      }
    } catch {
      void 0;
    }
  }

  private async persistUnreadQueue(state: PaSessionState): Promise<void> {
    try {
      await this.options.lineStore.writeUnreadQueue(this.options.workspaceId, state.unreadQueue);
    } catch {
      return;
    }
  }

  private async persistPendingReactions(state: PaSessionState): Promise<void> {
    try {
      await this.options.lineStore.writePendingReactions(this.options.workspaceId, {
        items: state.pendingReactions,
        wakes: state.pendingReactionWakes,
      });
    } catch {
      return;
    }
  }

  private async persistReleasedBatches(state: PaSessionState): Promise<void> {
    try {
      await this.options.lineStore.writeReleasedBatches(this.options.workspaceId, [
        ...state.releasedBatches.values(),
      ]);
    } catch {
      return;
    }
  }

  isInRound(sessionId: SessionId): boolean {
    return this.states.get(sessionId)?.inRound === true;
  }

  isTransferringHost(sessionId: SessionId): boolean {
    return this.states.get(sessionId)?.transferringHost === true;
  }

  getRoundSayCount(sessionId: SessionId): number {
    return this.states.get(sessionId)?.roundSayCount ?? 0;
  }

  getUnreadCount(sessionId: SessionId): number {
    return this.states.get(sessionId)?.unreadQueue.length ?? 0;
  }

  getHoldingCount(sessionId: SessionId): number {
    return this.states.get(sessionId)?.holdingBatch.length ?? 0;
  }

  getPendingReactionCount(sessionId: SessionId): number {
    return this.states.get(sessionId)?.pendingReactions.length ?? 0;
  }

  private async stripCanceledWakeFromPendingBatchesLocked(
    sessionId: SessionId,
    state: PaSessionState,
    wakeTurnId: string
  ): Promise<void> {
    const nextHolding = state.holdingBatch.filter((item) => item.userTurnId !== wakeTurnId);
    if (nextHolding.length !== state.holdingBatch.length) {
      state.holdingBatch = nextHolding;
      if (state.holdingBatch.length === 0) {
        this.clearHoldTimer(state);
        state.holdExpectedNewestId = null;
      } else {
        state.holdExpectedNewestId = state.holdingBatch.at(-1)?.userTurnId ?? null;
      }
    }

    const nextUnread = state.unreadQueue.filter((item) => item.userTurnId !== wakeTurnId);
    if (nextUnread.length !== state.unreadQueue.length) {
      state.unreadQueue = nextUnread;
      await this.persistUnreadQueue(state);
    }

    let releasedChanged = false;
    const promotedReps: string[] = [];
    for (const [repId, batch] of [...state.releasedBatches.entries()]) {
      if (state.inRound && state.activeBatchRepresentativeId === repId) continue;
      const containsWake =
        batch.memberTurnIds.includes(wakeTurnId) ||
        batch.members?.some((member) => member.userTurnId === wakeTurnId) === true;
      if (!containsWake) continue;

      releasedChanged = true;
      if (batch.members && batch.members.length > 0) {
        const remainingMembers = batch.members.filter((member) => member.userTurnId !== wakeTurnId);
        if (remainingMembers.length === 0) {
          state.releasedBatches.delete(repId);
        } else {
          const rebuilt = this.buildReleasedBatchFromMembers(remainingMembers);
          if (rebuilt.representativeTurnId !== repId) {
            state.releasedBatches.delete(repId);
            state.releasedBatches.set(rebuilt.representativeTurnId, rebuilt);
            promotedReps.push(rebuilt.representativeTurnId);
          } else {
            state.releasedBatches.set(repId, rebuilt);
          }
        }
      } else {
        const remainingIds = batch.memberTurnIds.filter((id) => id !== wakeTurnId);
        if (remainingIds.length === 0 || repId === wakeTurnId) {
          state.releasedBatches.delete(repId);
        } else {
          const filteredExtra = batch.extraText
            ?.split('\n\n')
            .filter((block) => !block.includes(`msg_id=${wakeTurnId}`))
            .join('\n\n');
          const { extraText: _dropped, ...rest } = batch;
          state.releasedBatches.set(repId, {
            ...rest,
            memberTurnIds: remainingIds,
            ...(filteredExtra ? { extraText: filteredExtra } : {}),
          });
        }
      }
    }

    if (releasedChanged) {
      await this.persistReleasedBatches(state);
      for (const newRepId of promotedReps) {
        await this.options.callbacks?.markUserTurnDelivery?.({
          sessionId,
          userTurnId: newRepId,
          delivery: 'delivered',
          restoreDispatchable: true,
        });
        await this.options.callbacks?.scheduleDispatch?.(sessionId, newRepId);
      }
    }
  }

  async recordUserReaction(
    sessionId: SessionId,
    input: PaReactParams,
    setting: Pick<WorkspaceHebi8PaSetting, 'reactionWakeMode'>,
    origin?: { channel?: PaChannel; tgMessageId?: string; wakeTurnId?: string }
  ): Promise<PaReactResult> {
    return await this.runSerialized(sessionId, async (state) => {
      if (state.transferringHost) {
        throw new Error(
          'PA_HOST_TRANSFERRING:Hebi8 host switch is in progress; retry reaction after transfer completes.'
        );
      }
      await this.ensureUnreadHydrated(sessionId, state);
      const targetId = input.targetId.trim();
      const emoji = input.emoji.trim();
      const quote = input.quote?.replace(/\s+/g, ' ').trim() || undefined;
      if (input.turnId) {
        await this.options.callbacks?.applyUserReaction?.({
          sessionId,
          turnId: input.turnId,
          targetId,
          emoji,
          active: input.active,
        });
      }
      if (!input.active) {
        state.pendingReactions = state.pendingReactions.filter(
          (item) => !(item.targetId === targetId && item.emoji === emoji)
        );
        const remainingWakes: PaPendingReactionWake[] = [];
        for (const wake of state.pendingReactionWakes) {
          if (wake.targetId === targetId && wake.emoji === emoji) {
            const wakeRunningInActiveRound =
              state.inRound &&
              (state.activeUserTurnId === wake.wakeTurnId ||
                state.activeRoundTurnIds.has(wake.wakeTurnId));
            if (!wakeRunningInActiveRound) {
              state.canceledReactionWakeTurnIds.add(wake.wakeTurnId);
              state.wokenReactionTurnIds.delete(wake.wakeTurnId);
              state.seenOrConsumedTurnIds.delete(wake.wakeTurnId);
              await this.stripCanceledWakeFromPendingBatchesLocked(
                sessionId,
                state,
                wake.wakeTurnId
              );
              await this.options.callbacks?.cancelPendingReactionWake?.({
                sessionId,
                userTurnId: wake.wakeTurnId,
              });
            }
          } else {
            remainingWakes.push(wake);
          }
        }
        state.pendingReactionWakes = remainingWakes;
        const remainingActionable =
          state.unreadQueue.filter((item) => !item.readNotified).length +
          state.pendingReactions.length;
        state.remindedCount = Math.min(state.remindedCount, remainingActionable);
        await this.persistPendingReactions(state);
        return { ok: true, queued: false, woke: false };
      }
      const tgMessageId = isCanonicalTelegramMsgId(origin?.tgMessageId)
        ? origin.tgMessageId.trim()
        : undefined;
      const channel: PaChannel | undefined =
        origin?.channel === 'telegram' || tgMessageId ? 'telegram' : origin?.channel;
      const requestedWakeTurnId = origin?.wakeTurnId?.trim() || undefined;
      const existingWakeState = requestedWakeTurnId
        ? await this.options.callbacks?.readUserTurnState?.({
            sessionId,
            userTurnId: requestedWakeTurnId,
          })
        : undefined;
      if (
        requestedWakeTurnId &&
        (state.wokenReactionTurnIds.has(requestedWakeTurnId) ||
          state.pendingReactionWakes.some((item) => item.wakeTurnId === requestedWakeTurnId) ||
          state.seenOrConsumedTurnIds.has(requestedWakeTurnId) ||
          (existingWakeState && existingWakeState.status !== 'pending'))
      ) {
        const filtered = state.pendingReactions.filter(
          (item) => !(item.targetId === targetId && item.emoji === emoji)
        );
        if (filtered.length !== state.pendingReactions.length) {
          state.pendingReactions = filtered;
          await this.persistPendingReactions(state);
        }
        return { ok: true, queued: false, woke: true };
      }
      const entry: PaPendingReaction = {
        targetId,
        ...(quote ? { quote } : {}),
        emoji,
        timestamp: new Date(this.clock.now()).toISOString(),
        ...(channel ? { channel } : {}),
        ...(tgMessageId ? { tgMessageId } : {}),
      };
      const existingIdx = state.pendingReactions.findIndex(
        (item) => item.targetId === targetId && item.emoji === emoji
      );
      if (existingIdx >= 0) {
        state.pendingReactions[existingIdx] = entry;
      } else {
        if (state.pendingReactions.length >= PA_MAX_PENDING_REACTIONS) {
          state.pendingReactions.shift();
        }
        state.pendingReactions.push(entry);
      }

      const wakeMode = setting.reactionWakeMode ?? 'silent';
      const canWakeNow =
        !state.inRound &&
        !state.transferringHost &&
        state.holdingBatch.length === 0 &&
        state.releasedBatches.size === 0;
      const shouldWake =
        (canWakeNow || existingWakeState?.status === 'pending') &&
        (wakeMode === 'always' ||
          (wakeMode === 'confirm_only' && PA_CONFIRM_REACTION_EMOJIS.has(emoji)));
      if (shouldWake && this.options.callbacks?.wakeFromReaction) {
        const reactionLine = formatPaReactionLine(entry);
        const wakeResult = await this.options.callbacks.wakeFromReaction({
          sessionId,
          targetId,
          ...(quote ? { quote } : {}),
          emoji,
          reactionLine,
          ...(channel ? { channel } : {}),
          ...(tgMessageId ? { tgMessageId } : {}),
          ...(requestedWakeTurnId ? { wakeTurnId: requestedWakeTurnId } : {}),
        });
        const woke = Boolean(wakeResult);
        if (woke) {
          state.pendingReactions = state.pendingReactions.filter(
            (item) => !(item.targetId === targetId && item.emoji === emoji)
          );
          const resolvedWakeTurnId =
            typeof wakeResult === 'string' && wakeResult.trim().length > 0
              ? wakeResult.trim()
              : requestedWakeTurnId;
          const rememberWokenId = (id: string | undefined) => {
            if (!id) return;
            if (state.wokenReactionTurnIds.size >= 512 && !state.wokenReactionTurnIds.has(id)) {
              const oldest = state.wokenReactionTurnIds.values().next().value;
              if (oldest !== undefined) state.wokenReactionTurnIds.delete(oldest);
            }
            state.wokenReactionTurnIds.add(id);
          };
          rememberWokenId(requestedWakeTurnId);
          rememberWokenId(resolvedWakeTurnId);
          if (resolvedWakeTurnId) {
            state.pendingReactionWakes = [
              ...state.pendingReactionWakes.filter(
                (item) => !(item.targetId === targetId && item.emoji === emoji)
              ),
              {
                targetId,
                emoji,
                wakeTurnId: resolvedWakeTurnId,
                timestamp: entry.timestamp,
              },
            ];
          }
          await this.persistPendingReactions(state);
          return { ok: true, queued: false, woke: true };
        }
      }
      await this.persistPendingReactions(state);
      return { ok: true, queued: true, woke: false };
    });
  }

  hasSeenOrConsumedInRound(sessionId: SessionId, userTurnId: string): boolean {
    const state = this.states.get(sessionId);
    return Boolean(state?.inRound && state.seenOrConsumedTurnIds.has(userTurnId));
  }

  /**
   * Freeze PA dispatch and HoldMS timers inside the session's serial boundary before
   * transferring `line/` files to another host. Rejects with `PA_BUSY` if a round or
   * released dispatch batch is active.
   */
  async beginHostTransfer(sessionId: SessionId): Promise<void> {
    await this.runSerialized(sessionId, async (state) => {
      await this.ensureUnreadHydrated(sessionId, state);
      if (state.inRound) {
        throw new Error('PA_BUSY:Cannot switch Hebi8 host while a response is in progress.');
      }
      if (state.releasedBatches.size > 0) {
        throw new Error(
          'PA_BUSY:Cannot switch Hebi8 host while a dispatched turn batch is pending.'
        );
      }
      if (state.transferringHost) {
        throw new Error('PA_BUSY:A Hebi8 host transfer is already in progress.');
      }
      this.clearHoldTimer(state);
      await this.persistPendingReactions(state);
      state.transferringHost = true;
    });
  }

  /**
   * Complete or roll back a PA host transfer inside the session's serial boundary.
   */
  async endHostTransfer(sessionId: SessionId, succeeded: boolean): Promise<void> {
    await this.runSerialized(sessionId, async (state) => {
      state.transferringHost = false;
      if (succeeded) {
        this.clearHoldTimer(state);
        state.holdingBatch = [];
        state.holdExpectedNewestId = null;
        state.unreadQueue = [];
        state.releasedBatches.clear();
        state.pendingReactions = [];
        state.pendingReactionWakes = [];
        state.canceledReactionWakeTurnIds.clear();
        state.seenOrConsumedTurnIds.clear();
        state.activeRoundTurnIds.clear();
        state.nonHumanWakeTurnIds.clear();
        state.knownHumanWakeTurnIds.clear();
        state.checkedUnreadIdentityTurnIds.clear();
        state.unreadHydrated = false;
        await this.persistPendingReactions(state);
        return;
      }
      if (state.holdingBatch.length > 0 && !state.inRound) {
        const batch = state.holdingBatch.splice(0, state.holdingBatch.length);
        state.holdExpectedNewestId = null;
        await this.releaseBatchForDispatch(sessionId, state, batch, true, false);
      }
    });
  }

  /**
   * Whether `userTurnId` is currently held by `HoldMS` or queued in `paUnreadQueue`,
   * meaning `SessionDispatchWatcher` must NOT independently dispatch it yet.
   */
  isTurnDeferred(sessionId: SessionId, userTurnId: string): boolean {
    const state = this.states.get(sessionId);
    if (!state) return false;
    if (state.holdingBatch.some((item) => item.userTurnId === userTurnId)) return true;
    if (state.unreadQueue.some((item) => item.userTurnId === userTurnId)) return true;
    return false;
  }

  /**
   * Whether `userTurnId` was explicitly released by HoldMS flush or turn-end `flushUnread`
   * and should dispatch immediately without re-entering HoldMS.
   */
  isTurnReleased(sessionId: SessionId, userTurnId: string): boolean {
    return this.states.get(sessionId)?.releasedBatches.has(userTurnId) === true;
  }

  /**
   * Atomically ingest a chronological slice of ready user turns (from watcher scan or direct send).
   * - Separates slash control commands from normal burst messages
   * - Preserves structured-attachment turns on their own dispatch boundary
   * - Uses queue head `batch[0]` as `representativeTurnId` so `holdMs=0` bursts never deadlock
   * - Persists released batch members without prematurely marking siblings `handled`
   */
  async ingestPendingBatch(
    sessionId: SessionId,
    turns: readonly PaIncomingUserTurn[],
    setting: Pick<WorkspaceHebi8PaSetting, 'holdMs'>,
    options?: { midRoundOnly?: boolean }
  ): Promise<
    | { action: 'queued_mid_round' }
    | { action: 'holding'; holdMs: number }
    | { action: 'dispatch_now'; representativeTurnId: string }
    | { action: 'ignored' }
  > {
    return await this.runSerialized(sessionId, async (state) => {
      await this.ensureUnreadHydrated(sessionId, state);
      if (turns.length === 0) {
        return { action: 'holding', holdMs: 0 };
      }
      if (options?.midRoundOnly && !state.inRound) {
        return { action: 'ignored' };
      }
      if (state.transferringHost) {
        return { action: 'holding', holdMs: 250 };
      }

      const activeTurns: PaIncomingUserTurn[] = [];
      for (const turn of turns) {
        if (state.canceledReactionWakeTurnIds.has(turn.userTurnId)) {
          continue;
        }
        if (turn.userTurnId.startsWith('pa-react-')) {
          const wakeState = await this.options.callbacks?.readUserTurnState?.({
            sessionId,
            userTurnId: turn.userTurnId,
          });
          if (
            wakeState &&
            (wakeState.status === 'canceled' ||
              wakeState.status === 'handled' ||
              wakeState.status === 'failed')
          ) {
            state.canceledReactionWakeTurnIds.add(turn.userTurnId);
            continue;
          }
        }
        activeTurns.push(turn);
      }
      if (activeTurns.length === 0) {
        return { action: 'ignored' };
      }
      turns = activeTurns;

      const first = turns[0]!;
      if (state.releasedBatches.has(first.userTurnId)) {
        return { action: 'dispatch_now', representativeTurnId: first.userTurnId };
      }
      for (const batch of [...state.releasedBatches.values()]) {
        if (batch.memberTurnIds.includes(first.userTurnId)) {
          if (batch.representativeTurnId !== first.userTurnId) {
            const repState = await this.options.callbacks?.readUserTurnState?.({
              sessionId,
              userTurnId: batch.representativeTurnId,
            });
            if (
              repState &&
              (repState.status === 'handled' ||
                repState.status === 'failed' ||
                repState.status === 'canceled')
            ) {
              const promotedRepId = await this.remapOrClearFailedReleasedBatchLocked(
                sessionId,
                state,
                batch.representativeTurnId,
                turns
              );
              if (promotedRepId) {
                return { action: 'dispatch_now', representativeTurnId: promotedRepId };
              }
              break;
            }
          }
          return { action: 'dispatch_now', representativeTurnId: batch.representativeTurnId };
        }
      }

      if (state.inRound) {
        let added = false;
        for (const turn of turns) {
          if (isPaControlCommand(turn.text)) {
            continue;
          }
          const existingQueued = state.unreadQueue.find(
            (item) => item.userTurnId === turn.userTurnId
          );
          if (existingQueued) {
            if (turn.isNonHumanWake && existingQueued.isNonHumanWake !== true) {
              existingQueued.isNonHumanWake = true;
              state.nonHumanWakeTurnIds.add(turn.userTurnId);
              state.checkedUnreadIdentityTurnIds.add(turn.userTurnId);
              added = true;
            } else if (turn.isNonHumanWake === false && existingQueued.isNonHumanWake !== false) {
              existingQueued.isNonHumanWake = false;
              state.knownHumanWakeTurnIds.add(turn.userTurnId);
              state.checkedUnreadIdentityTurnIds.add(turn.userTurnId);
              added = true;
            }
            state.seenOrConsumedTurnIds.add(turn.userTurnId);
            continue;
          }
          if (state.seenOrConsumedTurnIds.has(turn.userTurnId)) {
            continue;
          }
          const turnState = await this.options.callbacks?.readUserTurnState?.({
            sessionId,
            userTurnId: turn.userTurnId,
          });
          if (
            turnState &&
            (turnState.status === 'handled' ||
              turnState.status === 'failed' ||
              turnState.status === 'canceled' ||
              turnState.paDelivery === 'delivered')
          ) {
            state.seenOrConsumedTurnIds.add(turn.userTurnId);
            continue;
          }
          state.unreadQueue.push({
            id: turn.userTurnId,
            userTurnId: turn.userTurnId,
            userId: 'user',
            text: turn.text,
            timestamp: turn.timestamp,
            ...(turn.paReplyTo ? { replyTo: turn.paReplyTo } : {}),
            ...this.pickOrigin(turn),
            ...(turn.hasAttachments ? { hasAttachments: true } : {}),
            offset: 0,
          });
          if (turn.isNonHumanWake) {
            state.nonHumanWakeTurnIds.add(turn.userTurnId);
            state.checkedUnreadIdentityTurnIds.add(turn.userTurnId);
          } else if (turn.isNonHumanWake === false) {
            state.knownHumanWakeTurnIds.add(turn.userTurnId);
            state.checkedUnreadIdentityTurnIds.add(turn.userTurnId);
          }
          state.seenOrConsumedTurnIds.add(turn.userTurnId);
          added = true;
          await this.options.callbacks?.markUserTurnDelivery?.({
            sessionId,
            userTurnId: turn.userTurnId,
            delivery: 'queued_mid_round',
          });
        }
        if (added) {
          await this.persistUnreadQueue(state);
        }
        return { action: 'queued_mid_round' };
      }

      if (isPaControlCommand(first.text) || first.isNonHumanWake) {
        if (state.holdingBatch.length > 0) {
          this.clearHoldTimer(state);
          const flushed = state.holdingBatch.splice(0, state.holdingBatch.length);
          state.holdExpectedNewestId = null;
          const representative = await this.releaseBatchForDispatch(
            sessionId,
            state,
            flushed,
            false,
            false
          );
          return { action: 'dispatch_now', representativeTurnId: representative };
        }
        const representative = await this.releaseBatchForDispatch(
          sessionId,
          state,
          [
            {
              userTurnId: first.userTurnId,
              text: first.text,
              timestamp: first.timestamp,
              ...(first.paReplyTo ? { paReplyTo: first.paReplyTo } : {}),
              ...this.pickOrigin(first),
              ...(first.hasAttachments ? { hasAttachments: true } : {}),
            },
          ],
          false,
          false
        );
        return { action: 'dispatch_now', representativeTurnId: representative };
      }

      let sawTrailingBoundary = false;
      const burst: PaIncomingUserTurn[] = [first];
      for (const candidate of turns.slice(1)) {
        if (
          isPaControlCommand(candidate.text) ||
          candidate.hasAttachments ||
          candidate.isNonHumanWake
        ) {
          if (candidate.isNonHumanWake || isPaControlCommand(candidate.text)) {
            sawTrailingBoundary = true;
          }
          break;
        }
        burst.push(candidate);
      }

      const holdMs = clampHoldMs(setting.holdMs);
      const mustDispatchNow =
        holdMs <= 0 || sawTrailingBoundary || burst.some((item) => item.immediate === true);
      if (mustDispatchNow) {
        this.clearHoldTimer(state);
        const batch: PaHeldMessage[] = [...state.holdingBatch];
        for (const item of burst) {
          if (batch.length > 0 && item.hasAttachments) {
            break;
          }
          if (!batch.some((existing) => existing.userTurnId === item.userTurnId)) {
            batch.push({
              userTurnId: item.userTurnId,
              text: item.text,
              timestamp: item.timestamp,
              ...(item.paReplyTo ? { paReplyTo: item.paReplyTo } : {}),
              ...this.pickOrigin(item),
              ...(item.hasAttachments ? { hasAttachments: true } : {}),
            });
          }
        }
        state.holdingBatch = [];
        state.holdExpectedNewestId = null;
        const representative = await this.releaseBatchForDispatch(
          sessionId,
          state,
          batch,
          false,
          false
        );
        return { action: 'dispatch_now', representativeTurnId: representative };
      }

      let addedNewHuman = false;
      for (const item of burst) {
        if (state.holdingBatch.length > 0 && item.hasAttachments) {
          break;
        }
        if (!state.holdingBatch.some((existing) => existing.userTurnId === item.userTurnId)) {
          state.holdingBatch.push({
            userTurnId: item.userTurnId,
            text: item.text,
            timestamp: item.timestamp,
            ...(item.paReplyTo ? { paReplyTo: item.paReplyTo } : {}),
            ...this.pickOrigin(item),
            ...(item.hasAttachments ? { hasAttachments: true } : {}),
          });
          addedNewHuman = true;
          await this.options.callbacks?.markUserTurnDelivery?.({
            sessionId,
            userTurnId: item.userTurnId,
            delivery: 'holding',
          });
        }
      }
      if (addedNewHuman || state.holdTimer === null) {
        this.armHoldTimer(sessionId, state, holdMs);
      }
      return { action: 'holding', holdMs };
    });
  }

  /**
   * Intercept an incoming human user turn for the PA session.
   *
   * Returns:
   * - `{ action: 'queued_mid_round' }` if a round is active (zero cancel!)
   * - `{ action: 'holding', holdMs }` if idle and waiting in the sliding HoldMS window
   * - `{ action: 'dispatch_now', representativeTurnId }` if ready to dispatch immediately
   */
  async ingestUserTurn(
    sessionId: SessionId,
    turn: PaIncomingUserTurn,
    setting: Pick<WorkspaceHebi8PaSetting, 'holdMs'>,
    options?: { midRoundOnly?: boolean }
  ): Promise<
    | { action: 'queued_mid_round' }
    | { action: 'holding'; holdMs: number }
    | { action: 'dispatch_now'; representativeTurnId: string }
    | { action: 'ignored' }
  > {
    return await this.ingestPendingBatch(sessionId, [turn], setting, options);
  }

  /**
   * Manually flush any messages currently held in the HoldMS window (e.g. user clicked `<ArrowUp />`).
   */
  async flushHold(
    sessionId: SessionId
  ): Promise<{ flushedCount: number; representativeTurnId?: string }> {
    return await this.runSerialized(sessionId, async (state) => {
      this.clearHoldTimer(state);
      if (state.holdingBatch.length === 0) {
        return { flushedCount: 0 };
      }
      if (state.transferringHost) {
        return { flushedCount: 0 };
      }
      if (state.inRound) {
        const promoted = state.holdingBatch.splice(0, state.holdingBatch.length);
        state.holdExpectedNewestId = null;
        for (const msg of promoted) {
          if (state.seenOrConsumedTurnIds.has(msg.userTurnId)) continue;
          if (!state.unreadQueue.some((item) => item.userTurnId === msg.userTurnId)) {
            state.unreadQueue.push({
              id: msg.userTurnId,
              userTurnId: msg.userTurnId,
              userId: 'user',
              text: msg.text,
              timestamp: msg.timestamp,
              ...(msg.paReplyTo ? { replyTo: msg.paReplyTo } : {}),
              ...(msg.channel ? { channel: msg.channel } : {}),
              ...(msg.tgMessageId ? { tgMessageId: msg.tgMessageId } : {}),
              ...(msg.hasAttachments ? { hasAttachments: true } : {}),
              isNonHumanWake: false,
              offset: 0,
            });
            state.knownHumanWakeTurnIds.add(msg.userTurnId);
            state.checkedUnreadIdentityTurnIds.add(msg.userTurnId);
          }
          state.seenOrConsumedTurnIds.add(msg.userTurnId);
          await this.options.callbacks?.markUserTurnDelivery?.({
            sessionId,
            userTurnId: msg.userTurnId,
            delivery: 'queued_mid_round',
          });
        }
        await this.persistUnreadQueue(state);
        return { flushedCount: 0 };
      }
      const batch = state.holdingBatch.splice(0, state.holdingBatch.length);
      state.holdExpectedNewestId = null;
      const representativeTurnId = await this.releaseBatchForDispatch(
        sessionId,
        state,
        batch,
        true,
        false
      );
      return { flushedCount: batch.length, representativeTurnId };
    });
  }

  private clearHoldTimer(state: PaSessionState): void {
    if (state.holdTimer !== null) {
      this.clock.clearTimeout(state.holdTimer);
      state.holdTimer = null;
    }
  }

  private armHoldTimer(sessionId: SessionId, state: PaSessionState, holdMs: number): void {
    this.clearHoldTimer(state);
    state.lastHoldMs = holdMs;
    const expectedNewestId = state.holdingBatch.at(-1)?.userTurnId ?? null;
    state.holdExpectedNewestId = expectedNewestId;
    if (!expectedNewestId) return;
    state.holdTimer = this.clock.setTimeout(() => {
      void this.onHoldTimerExpired(sessionId, expectedNewestId, holdMs);
    }, holdMs);
  }

  /**
   * Expiry callback with lock-held newest-message-ID recheck (mirrors `hebi8/internal/kernel/trunk.go`):
   * if another message arrived at the last millisecond before the lock was entered, re-arm the timer
   * instead of truncating the user's burst.
   */
  private async onHoldTimerExpired(
    sessionId: SessionId,
    expectedNewestId: string,
    holdMs: number
  ): Promise<void> {
    await this.runSerialized(sessionId, async (state) => {
      state.holdTimer = null;
      if (state.holdingBatch.length === 0) {
        state.holdExpectedNewestId = null;
        return;
      }
      const currentNewestId = state.holdingBatch.at(-1)?.userTurnId ?? null;
      if (currentNewestId !== expectedNewestId) {
        this.armHoldTimer(sessionId, state, holdMs);
        return;
      }
      if (state.transferringHost) {
        return;
      }
      if (state.inRound) {
        const promoted = state.holdingBatch.splice(0, state.holdingBatch.length);
        state.holdExpectedNewestId = null;
        for (const msg of promoted) {
          if (state.seenOrConsumedTurnIds.has(msg.userTurnId)) continue;
          if (!state.unreadQueue.some((item) => item.userTurnId === msg.userTurnId)) {
            state.unreadQueue.push({
              id: msg.userTurnId,
              userTurnId: msg.userTurnId,
              userId: 'user',
              text: msg.text,
              timestamp: msg.timestamp,
              ...(msg.paReplyTo ? { replyTo: msg.paReplyTo } : {}),
              ...(msg.channel ? { channel: msg.channel } : {}),
              ...(msg.tgMessageId ? { tgMessageId: msg.tgMessageId } : {}),
              ...(msg.hasAttachments ? { hasAttachments: true } : {}),
              isNonHumanWake: false,
              offset: 0,
            });
            state.knownHumanWakeTurnIds.add(msg.userTurnId);
            state.checkedUnreadIdentityTurnIds.add(msg.userTurnId);
          }
          state.seenOrConsumedTurnIds.add(msg.userTurnId);
          await this.options.callbacks?.markUserTurnDelivery?.({
            sessionId,
            userTurnId: msg.userTurnId,
            delivery: 'queued_mid_round',
          });
        }
        await this.persistUnreadQueue(state);
        return;
      }
      const batch = state.holdingBatch.splice(0, state.holdingBatch.length);
      state.holdExpectedNewestId = null;
      await this.releaseBatchForDispatch(sessionId, state, batch, true, false);
    });
  }

  private buildReleasedBatchFromMembers(batch: readonly PaHeldMessage[]): PaReleasedBatch {
    const representative = batch[0]!;
    const siblings = batch.slice(1);
    const extraText =
      siblings.length > 0
        ? siblings
            .map((msg, idx) => {
              const header = `[${idx + 2}/${batch.length}] (${msg.timestamp}, msg_id=${msg.userTurnId})`;
              return `${header}\n${formatSinglePaMessageForPrompt(msg)}`;
            })
            .join('\n\n')
        : undefined;
    const members: PaReleasedBatchMember[] = batch.map((msg) => ({
      userTurnId: msg.userTurnId,
      text: msg.text,
      timestamp: msg.timestamp,
      ...(msg.paReplyTo ? { paReplyTo: msg.paReplyTo } : {}),
      ...this.pickOrigin(msg),
      ...(msg.hasAttachments ? { hasAttachments: true } : {}),
      ...(msg.overridePrimaryText !== undefined
        ? { overridePrimaryText: msg.overridePrimaryText }
        : {}),
    }));

    return {
      representativeTurnId: representative.userTurnId,
      memberTurnIds: batch.map((msg) => msg.userTurnId),
      members,
      ...(extraText ? { extraText } : {}),
      ...(representative.overridePrimaryText !== undefined
        ? { primaryOverrideText: representative.overridePrimaryText }
        : {}),
      ...(representative.paReplyTo ? { replyTo: representative.paReplyTo } : {}),
      createdAt: new Date(this.clock.now()).toISOString(),
    };
  }

  private async releaseBatchForDispatch(
    sessionId: SessionId,
    state: PaSessionState,
    batch: readonly PaHeldMessage[],
    triggerDispatch: boolean,
    restoreDispatchable: boolean
  ): Promise<string> {
    const released = this.buildReleasedBatchFromMembers(batch);
    const representativeId = released.representativeTurnId;
    state.releasedBatches.set(representativeId, released);
    await this.persistReleasedBatches(state);

    await this.options.callbacks?.markUserTurnDelivery?.({
      sessionId,
      userTurnId: representativeId,
      delivery: 'delivered',
      ...(restoreDispatchable ? { restoreDispatchable: true } : {}),
    });

    if (triggerDispatch) {
      await this.options.callbacks?.scheduleDispatch?.(sessionId, representativeId);
    }
    return representativeId;
  }

  private async remapOrClearFailedReleasedBatchLocked(
    sessionId: SessionId,
    state: PaSessionState,
    failedRepId: string,
    fallbackTurns?: readonly PaIncomingUserTurn[]
  ): Promise<string | null> {
    const batch = state.releasedBatches.get(failedRepId);
    if (!batch) return null;
    state.releasedBatches.delete(failedRepId);

    const remainingIds: string[] = [];
    for (const memberId of batch.memberTurnIds) {
      if (memberId === failedRepId) continue;
      const memberState = await this.options.callbacks?.readUserTurnState?.({
        sessionId,
        userTurnId: memberId,
      });
      if (
        memberState &&
        (memberState.status === 'handled' ||
          memberState.status === 'failed' ||
          memberState.status === 'canceled')
      ) {
        continue;
      }
      remainingIds.push(memberId);
    }

    if (remainingIds.length === 0) {
      await this.persistReleasedBatches(state);
      return null;
    }

    const storedById = new Map<string, PaHeldMessage>();
    for (const member of batch.members ?? []) {
      storedById.set(member.userTurnId, {
        userTurnId: member.userTurnId,
        text: member.text,
        timestamp: member.timestamp,
        ...(member.paReplyTo ? { paReplyTo: member.paReplyTo } : {}),
        ...this.pickOrigin(member),
        ...(member.hasAttachments ? { hasAttachments: true } : {}),
        ...(member.overridePrimaryText !== undefined
          ? { overridePrimaryText: member.overridePrimaryText }
          : {}),
      });
    }
    for (const turn of fallbackTurns ?? []) {
      if (!storedById.has(turn.userTurnId)) {
        storedById.set(turn.userTurnId, {
          userTurnId: turn.userTurnId,
          text: turn.text,
          timestamp: turn.timestamp,
          ...(turn.paReplyTo ? { paReplyTo: turn.paReplyTo } : {}),
          ...this.pickOrigin(turn),
          ...(turn.hasAttachments ? { hasAttachments: true } : {}),
        });
      }
    }

    if (
      remainingIds.some((id) => !storedById.has(id)) &&
      this.options.callbacks?.readSessionHistory
    ) {
      const history = await this.options.callbacks
        .readSessionHistory(sessionId)
        .catch(() => [] as SessionHistoryInput[]);
      for (const entry of history) {
        if (entry.role !== 'user' || storedById.has(entry.id)) continue;
        const text =
          entry.inputConfig?.prompt?.trim() ||
          entry.items
            ?.filter((item): item is { type: 'text'; text: string } => item.type === 'text')
            .map((item) => item.text)
            .join('\n') ||
          '';
        storedById.set(entry.id, {
          userTurnId: entry.id,
          text,
          timestamp: entry.timestamp ?? new Date(this.clock.now()).toISOString(),
          ...(entry.paReplyTo ? { paReplyTo: entry.paReplyTo } : {}),
          ...(entry.inputConfig?.paChannel ? { channel: entry.inputConfig.paChannel } : {}),
          ...(entry.inputConfig?.paTgMessageId
            ? { tgMessageId: entry.inputConfig.paTgMessageId }
            : {}),
        });
      }
    }

    const remainingMembers: PaHeldMessage[] = remainingIds.map(
      (id) =>
        storedById.get(id) ?? {
          userTurnId: id,
          text: '',
          timestamp: batch.createdAt,
        }
    );
    const promoted = this.buildReleasedBatchFromMembers(remainingMembers);
    state.releasedBatches.set(promoted.representativeTurnId, promoted);
    await this.persistReleasedBatches(state);
    await this.options.callbacks?.markUserTurnDelivery?.({
      sessionId,
      userTurnId: promoted.representativeTurnId,
      delivery: 'delivered',
      restoreDispatchable: true,
    });
    return promoted.representativeTurnId;
  }

  /** Immutable nodes survive a crash between appending a segment and updating state.json. */
  async readLineHead() {
    const [tree, state] = await Promise.all([
      this.options.lineStore.readTree(this.options.workspaceId),
      this.options.lineStore.readState(this.options.workspaceId),
    ]);
    const stored = state.activeSegmentAfterTurnId;
    const last = tree.segments.at(-1);
    const afterTurnId =
      last && (!stored || tree.segments.some((node) => node.meta.turnRange.endTurnId === stored))
        ? last.meta.turnRange.endTurnId
        : stored;
    return { tree, afterTurnId };
  }

  /** Keep only the original bounded delta, never the failed request or a host command. */
  stageAcpOpening(
    sessionId: SessionId,
    acpSessionId: ACPSessionId,
    replay: ReplayPromptResult | null
  ): void {
    const state = this.getState(sessionId);
    const text = state.pendingOpening?.acpSessionId ? undefined : state.pendingOpening?.text;
    state.pendingOpening = { acpSessionId, text, replay };
  }

  pendingAcpOpening(sessionId: SessionId, acpSessionId: ACPSessionId) {
    const pending = this.states.get(sessionId)?.pendingOpening;
    return pending?.acpSessionId === acpSessionId ? pending : undefined;
  }

  confirmAcpOpening(sessionId: SessionId, acpSessionId: ACPSessionId): void {
    const state = this.states.get(sessionId);
    if (state?.pendingOpening?.acpSessionId === acpSessionId) state.pendingOpening = undefined;
  }

  /** Only the sealed tail belongs in the opening. Replay owns the unsealed delta. */
  async rebuildFoldOpening(
    sessionId: SessionId,
    sessions?: readonly PaNetworkDeltaSession[]
  ): Promise<string> {
    const [{ tree, afterTurnId }, history] = await Promise.all([
      this.readLineHead(),
      this.options.callbacks?.readSessionHistory?.(sessionId) ?? [],
    ]);
    return this.buildOpening({ sessionId, tree, history, afterTurnId, sessions });
  }

  private async buildOpening(input: {
    sessionId: SessionId;
    tree: PaLineTree;
    history: readonly SessionHistoryInput[];
    afterTurnId?: string;
    sessions?: readonly PaNetworkDeltaSession[];
    usage?: SessionMeta['contextWindowUsage'];
  }): Promise<string> {
    const { sessionId, tree, history, afterTurnId } = input;
    const sealed = afterTurnId
      ? paSegmentPositions(history, { endTurnId: afterTurnId })
          .map((index) => history[index])
          .filter((entry): entry is SessionHistoryInput => !!entry && !isPaRolloverCommand(entry))
      : [];
    const sessions = input.sessions ?? (await this.options.callbacks?.listWorkspaceSessions?.());
    const now = this.clock.now();
    return buildPaFoldOpening({
      tree,
      paSessionId: sessionId,
      ...extractRecentPaContext(sealed),
      workingSet: {
        sessions,
        ...this.options.callbacks?.readActiveWorkingSet?.(sessionId, now - PA_RECENT_WORK_MS),
      },
      nowIso: new Date(now).toISOString(),
      lastSegmentEndedAtIso: tree.segments.at(-1)?.meta.coversTo,
      usage: input.usage,
    });
  }

  /**
   * Prepare a PA round's prompt augmentation (fold opening + `<network_delta>` +
   * coalesced follow-up messages) without mutating `inRound` until all fallible reads
   * succeed. Watermark and sibling `handled` commits wait for `confirmRoundDispatched`.
   */
  async beginRound(args: {
    sessionId: SessionId;
    userTurnId: string;
    assistantTurnId: string | null;
    rawPromptText: string;
    paReplyTo?: PaReplyTo;
    channel?: PaChannel;
    tgMessageId?: string;
    isNonHumanWake?: boolean;
    acpSessionId?: ACPSessionId | null;
    freshAcpSession: boolean;
  }): Promise<{
    promptText: string;
    prefixText: string | null;
    coalescedExtraText: string | null;
    primaryOverrideText: string | null;
    injectedOpening: boolean;
    injectedNetworkDelta: boolean;
  }> {
    return await this.runSerialized(args.sessionId, async (state) => {
      await this.ensureUnreadHydrated(args.sessionId, state);
      if (state.transferringHost) {
        throw new Error(
          'PA_HOST_TRANSFERRING:Cannot start a Hebi8 round while a host transfer is in progress.'
        );
      }

      const sessions = await this.options.callbacks?.listWorkspaceSessions?.();
      const pending = state.pendingOpening;
      const opening =
        !pending?.acpSessionId || pending.acpSessionId === args.acpSessionId ? pending : undefined;
      let openingText = opening?.text;
      if (!openingText && (opening || args.freshAcpSession)) {
        openingText = await this.rebuildFoldOpening(args.sessionId, sessions);
      }

      let deltaXml: string | null = null;
      let pendingWatermark: { ms: number; sessionId?: string } | null = null;
      if (sessions) {
        const lineState = await this.options.lineStore.readState(this.options.workspaceId);
        const delta = buildPaNetworkDelta({
          sessions,
          paSessionId: args.sessionId,
          watermarkMs: lineState.lastDeliveredWatermarkMs,
          watermarkSessionId: lineState.lastDeliveredWatermarkSessionId,
        });
        if (delta.xml) {
          deltaXml = delta.xml;
          if (
            delta.nextWatermarkMs > lineState.lastDeliveredWatermarkMs ||
            (delta.nextWatermarkMs === lineState.lastDeliveredWatermarkMs &&
              delta.nextWatermarkSessionId &&
              delta.nextWatermarkSessionId !== lineState.lastDeliveredWatermarkSessionId)
          ) {
            pendingWatermark = {
              ms: delta.nextWatermarkMs,
              ...(delta.nextWatermarkSessionId ? { sessionId: delta.nextWatermarkSessionId } : {}),
            };
          }
        }
      }

      let batch = state.releasedBatches.get(args.userTurnId);
      if (
        batch?.members &&
        batch.members.some((member) => state.canceledReactionWakeTurnIds.has(member.userTurnId))
      ) {
        const activeBatchMembers = batch.members.filter(
          (member) => !state.canceledReactionWakeTurnIds.has(member.userTurnId)
        );
        if (activeBatchMembers.length > 0) {
          batch = this.buildReleasedBatchFromMembers(activeBatchMembers);
          state.releasedBatches.set(args.userTurnId, batch);
        } else {
          state.releasedBatches.delete(args.userTurnId);
          batch = undefined;
        }
        await this.persistReleasedBatches(state);
      }
      const effectiveReplyTo = args.paReplyTo ?? batch?.replyTo;
      const replyLine = formatReplyContext(effectiveReplyTo);
      const primaryTgMsgId =
        batch?.members?.[0]?.tgMessageId ??
        (isCanonicalTelegramMsgId(args.tgMessageId) ? args.tgMessageId.trim() : undefined);

      const pendingReactionsSnapshot = [...state.pendingReactions];
      const reactionLines = pendingReactionsSnapshot.map((reaction) =>
        formatPaReactionLine(reaction)
      );

      const prefixSections: string[] = [];
      let injectedOpening = false;
      let injectedNetworkDelta = false;
      if (openingText) {
        prefixSections.push(openingText);
        injectedOpening = true;
      }
      if (deltaXml) {
        prefixSections.push(deltaXml);
        injectedNetworkDelta = true;
      }
      if (reactionLines.length > 0) {
        prefixSections.push(reactionLines.join('\n'));
      }
      if (replyLine) {
        prefixSections.push(replyLine);
      }
      if (primaryTgMsgId && !args.userTurnId.startsWith('pa-react-')) {
        prefixSections.push(`[${primaryTgMsgId}]`);
      }

      const coalescedExtraText = batch?.extraText ?? null;
      const primaryOverrideText = batch?.primaryOverrideText ?? null;
      const primaryBody = primaryOverrideText ?? args.rawPromptText;
      const combinedSections = [
        ...prefixSections,
        primaryBody,
        ...(coalescedExtraText ? [coalescedExtraText] : []),
      ];

      const activeMembers = new Set(batch?.memberTurnIds ?? [args.userTurnId]);
      const promotedMessages = state.holdingBatch.filter(
        (msg) => !activeMembers.has(msg.userTurnId)
      );
      const newlyQueued: PaUnreadQueueItem[] = [];
      for (const msg of promotedMessages) {
        if (!state.unreadQueue.some((item) => item.userTurnId === msg.userTurnId)) {
          newlyQueued.push({
            id: msg.userTurnId,
            userTurnId: msg.userTurnId,
            userId: 'user',
            text: msg.text,
            timestamp: msg.timestamp,
            ...(msg.paReplyTo ? { replyTo: msg.paReplyTo } : {}),
            ...(msg.channel ? { channel: msg.channel } : {}),
            ...(msg.tgMessageId ? { tgMessageId: msg.tgMessageId } : {}),
            ...(msg.hasAttachments ? { hasAttachments: true } : {}),
            isNonHumanWake: false,
            offset: 0,
          });
        }
        state.knownHumanWakeTurnIds.add(msg.userTurnId);
        state.checkedUnreadIdentityTurnIds.add(msg.userTurnId);
      }

      const prevHoldingBatch = [...state.holdingBatch];
      const prevHoldExpectedNewestId = state.holdExpectedNewestId;
      const prevUnreadQueue = [...state.unreadQueue];
      const prevSeenIds = new Set(state.seenOrConsumedTurnIds);
      const prevActiveRoundIds = new Set(state.activeRoundTurnIds);
      const prevPendingReactions = [...state.pendingReactions];
      const prevPendingReactionWakes = [...state.pendingReactionWakes];

      try {
        this.clearHoldTimer(state);
        for (const msg of promotedMessages) {
          await this.options.callbacks?.markUserTurnDelivery?.({
            sessionId: args.sessionId,
            userTurnId: msg.userTurnId,
            delivery: 'queued_mid_round',
          });
        }
        if (state.holdingBatch.length > 0) {
          state.holdingBatch = [];
          state.holdExpectedNewestId = null;
          if (newlyQueued.length > 0) {
            state.unreadQueue.push(...newlyQueued);
          }
          await this.persistUnreadQueue(state);
        }

        state.inRound = true;
        this.resetRoundOrigin(state, true);
        if (batch?.members?.length) {
          for (const member of batch.members) this.applyConsumedTurnOrigin(state, member);
        } else {
          const kind = classifyPaUserTurn({
            id: args.userTurnId,
            role: 'user',
            items: [{ type: 'text', text: args.rawPromptText }],
          }).kind;
          const inferredWake =
            args.isNonHumanWake ??
            (state.nonHumanWakeTurnIds.has(args.userTurnId)
              ? true
              : state.knownHumanWakeTurnIds.has(args.userTurnId) ||
                  args.userTurnId.startsWith('pa-react-')
                ? false
                : kind === 'system_wake' || kind === 'continue');
          this.applyConsumedTurnOrigin(state, { ...args, isNonHumanWake: inferredWake });
        }
        state.activeTurnId = args.assistantTurnId;
        state.activeUserTurnId = args.userTurnId;
        state.activeBatchRepresentativeId = batch ? args.userTurnId : null;
        state.pendingWatermark = pendingWatermark;
        state.roundSayCount = 0;
        state.remindedCount = 0;
        const hadReactionsOrWakes =
          state.pendingReactions.length > 0 ||
          state.pendingReactionWakes.some((wake) => activeMembers.has(wake.wakeTurnId));
        state.pendingReactions = [];
        state.pendingReactionWakes = state.pendingReactionWakes.filter(
          (wake) => !activeMembers.has(wake.wakeTurnId)
        );
        if (hadReactionsOrWakes) {
          await this.persistPendingReactions(state);
        }
        state.seenOrConsumedTurnIds = new Set(activeMembers);
        state.activeRoundTurnIds = new Set(activeMembers);
        for (const msg of promotedMessages) {
          state.seenOrConsumedTurnIds.add(msg.userTurnId);
        }
        if (openingText) state.pendingOpening = { replay: null, ...opening, text: openingText };
      } catch (error) {
        state.inRound = false;
        this.resetRoundOrigin(state);
        state.activeTurnId = null;
        state.activeUserTurnId = null;
        state.activeBatchRepresentativeId = null;
        state.pendingWatermark = null;
        state.roundSayCount = 0;
        state.remindedCount = 0;
        state.holdingBatch = prevHoldingBatch;
        state.holdExpectedNewestId = prevHoldExpectedNewestId;
        state.unreadQueue = prevUnreadQueue;
        state.seenOrConsumedTurnIds = prevSeenIds;
        state.activeRoundTurnIds = prevActiveRoundIds;
        state.pendingReactions = prevPendingReactions;
        state.pendingReactionWakes = prevPendingReactionWakes;
        await this.persistPendingReactions(state);
        if (state.holdingBatch.length > 0 && state.lastHoldMs > 0) {
          this.armHoldTimer(args.sessionId, state, state.lastHoldMs);
        }
        throw error;
      }

      this.syncRoundTyping(args.sessionId, state);

      return {
        promptText: combinedSections.join('\n\n'),
        prefixText: prefixSections.length > 0 ? prefixSections.join('\n\n') : null,
        coalescedExtraText,
        primaryOverrideText,
        injectedOpening,
        injectedNetworkDelta,
      };
    });
  }

  /**
   * Commit pending watermark advancement and settle coalesced sibling turn IDs once
   * the representative turn has actually been delivered into the ACP prompt call.
   */
  async confirmRoundDispatched(sessionId: SessionId, userTurnId?: string): Promise<void> {
    await this.runSerialized(sessionId, async (state) => {
      await this.commitPendingRoundDispatchedLocked(sessionId, state, userTurnId);
    });
  }

  private async commitPendingRoundDispatchedLocked(
    sessionId: SessionId,
    state: PaSessionState,
    explicitTurnId?: string
  ): Promise<void> {
    if (state.inRound && !state.pendingOpening?.acpSessionId) state.pendingOpening = undefined;
    const watermark = state.pendingWatermark;
    if (watermark) {
      state.pendingWatermark = null;
      await this.options.lineStore.writeState(this.options.workspaceId, {
        lastDeliveredWatermarkMs: watermark.ms,
        ...(watermark.sessionId ? { lastDeliveredWatermarkSessionId: watermark.sessionId } : {}),
      });
    }
    const repId = explicitTurnId ?? state.activeBatchRepresentativeId;
    if (!repId) return;
    const batch = state.releasedBatches.get(repId);
    if (!batch) {
      if (state.activeBatchRepresentativeId === repId) {
        state.activeBatchRepresentativeId = null;
      }
      return;
    }
    for (const memberId of batch.memberTurnIds) {
      if (memberId === repId) continue;
      await this.options.callbacks?.markUserTurnDelivery?.({
        sessionId,
        userTurnId: memberId,
        delivery: 'delivered',
        markHandled: true,
      });
    }
    state.releasedBatches.delete(repId);
    if (state.activeBatchRepresentativeId === repId) {
      state.activeBatchRepresentativeId = null;
    }
    await this.persistReleasedBatches(state);
  }

  /** Update the tracked active assistant turn ID once ACP binds/rotates it. */
  setActiveAssistantTurnId(sessionId: SessionId, assistantTurnId: string | null): void {
    const state = this.states.get(sessionId);
    if (state && state.inRound) {
      state.activeTurnId = assistantTurnId;
    }
  }

  /**
   * Handle `lody_pa_say`: validate input, assign stable `spokeId`, stamp `_meta.lody.paSay`
   * onto the active assistant turn, and increment round say count.
   */
  async recordSay(sessionId: SessionId, input: PaRecordSayInput): Promise<PaRecordSayResult> {
    const rawParts = input.parts ?? [];
    const normalizedParts = rawParts
      .map((part) => part.replace(/\r\n/g, '\n'))
      .filter((part) => part.trim().length > 0);
    if (input.sticker !== undefined && !isValidRawTelegramStickerFileId(input.sticker)) {
      throw new Error(
        'PA_SAY_INVALID_STICKER:sticker must be a clean Telegram file_id <= 512 chars without whitespace or control characters'
      );
    }
    const stickerFileId = input.sticker;
    const rawReplyTo = input.replyTo?.trim() || undefined;
    if (rawReplyTo && (WHITESPACE_OR_CONTROL_RE.test(rawReplyTo) || rawReplyTo.length > 128)) {
      throw new Error('PA_SAY_INVALID_REPLY_TO:replyTo must be a clean identifier <= 128 chars');
    }
    let quote: string | undefined;
    if (input.quote !== undefined) {
      const normalizedQuote = normalizePaOutboundQuote(input.quote);
      if (!normalizedQuote) {
        throw new Error('PA_SAY_INVALID_QUOTE:quote must be non-empty and <= 1024 UTF-16 units');
      }
      quote = normalizedQuote;
    }
    const rawReact = input.react?.trim() || undefined;
    if (rawReact && (WHITESPACE_OR_CONTROL_RE.test(rawReact) || rawReact.length > 32)) {
      throw new Error('PA_SAY_INVALID_REACT:react must be an emoji/short token <= 32 chars');
    }
    const end = input.end === true ? true : undefined;
    if (normalizedParts.length === 0 && !stickerFileId && !rawReact && !end) {
      throw new Error(
        'PA_SAY_EMPTY:lody_pa_say requires at least one non-blank part, sticker, react, or end=true'
      );
    }

    const state = this.getState(sessionId);
    const explicitTgDigit = rawReplyTo ? parseCanonicalTelegramMsgId(rawReplyTo) : null;
    const explicitTgReply = explicitTgDigit ? `tg:${explicitTgDigit}` : undefined;
    const mappedReply = rawReplyTo
      ? this.telegram?.lookup(explicitTgReply ?? rawReplyTo)
      : undefined;
    const replyTo = explicitTgReply ? (mappedReply?.targetId ?? explicitTgReply) : rawReplyTo;
    const telegramOrProactive = state.inRound
      ? state.roundChannel === 'telegram' || state.roundProactive || Boolean(explicitTgReply)
      : Boolean(explicitTgReply);
    const willMirror = Boolean(this.telegram?.qualifies(sessionId, telegramOrProactive));
    const tgReplyTo = explicitTgReply ?? (willMirror ? mappedReply?.tgMessageId : undefined);

    let react = rawReact;
    if (react && (state.roundChannel === 'telegram' || Boolean(explicitTgReply) || willMirror)) {
      const normalizedEmoji = normalizeTelegramReactionEmoji(react);
      if (!isValidTelegramReactionEmoji(normalizedEmoji)) {
        throw new Error(formatInvalidTelegramReactionError(react));
      }
      react = normalizedEmoji;
    }

    const splitParts = splitOversizedPaSayParts(normalizedParts);
    const spokeId = `say_${crypto.randomBytes(4).toString('hex')}`;
    const timestampMs = Math.max(this.clock.now(), state.lastSayTimestampMs + 1);
    state.lastSayTimestampMs = timestampMs;
    const initialSticker: PaStickerMeta | undefined = stickerFileId
      ? (this.telegram?.lookupSticker?.(stickerFileId) ?? { fileId: stickerFileId })
      : undefined;
    const normalizedSticker = normalizePaSayWithStickerFallback({
      spokeId,
      parts: splitParts,
      ...(initialSticker ? { sticker: initialSticker } : {}),
    });
    const paSay: PaSayPayload = {
      spokeId,
      parts: normalizedSticker.parts,
      timestamp: new Date(timestampMs).toISOString(),
      ...(normalizedSticker.sticker ? { sticker: normalizedSticker.sticker } : {}),
      ...(replyTo ? { replyTo } : {}),
      ...(tgReplyTo ? { tgReplyTo } : {}),
      ...(quote ? { quote } : {}),
      ...(react ? { react } : {}),
      ...(end ? { end: true } : {}),
    };

    if (end) {
      state.roundEndedSay = true;
      this.telegram?.stopTyping(sessionId);
    }

    state.roundSayCount += 1;
    const activeTurnId = state.activeTurnId;
    await this.options.callbacks?.stampPaSayMeta?.({
      sessionId,
      assistantTurnId: activeTurnId,
      payload: paSay,
    });

    let telegramDelivery: PaTelegramDelivery | undefined;
    if (willMirror && this.telegram && (splitParts.length > 0 || stickerFileId || react)) {
      const beforeEmoji = paSay.sticker?.emoji;
      const beforeSet = paSay.sticker?.setName;
      telegramDelivery = await this.telegram.send(sessionId, activeTurnId ?? spokeId, paSay, {
        defaultReactTgMsgId: state.roundLastTgMsgId ?? this.telegram.lastInboundTgMessageId,
        telegramOrProactive,
      });
      if (
        paSay.sticker &&
        (paSay.sticker.emoji !== beforeEmoji || paSay.sticker.setName !== beforeSet)
      ) {
        const refreshed = normalizePaSayWithStickerFallback({
          ...paSay,
          parts: splitParts,
        });
        paSay.parts = refreshed.parts;
        paSay.sticker = refreshed.sticker;
        await this.options.callbacks
          ?.stampPaSayMeta?.({
            sessionId,
            assistantTurnId: activeTurnId,
            payload: paSay,
          })
          .catch(() => undefined);
      }
    }

    return {
      ok: true,
      spokeId,
      paSay,
      ...(telegramDelivery ? { telegramDelivery } : {}),
    };
  }

  /**
   * Handle `lody_pa_read`: consume pending mid-round unread messages strictly within 16 KiB UTF-8
   * per call, persisting code-point `entry.offset` on every partial page, keeping structured
   * attachment turns unconsumed for full next-turn ACP delivery, and updating fully consumed
   * plain-text turns to `paDelivery: 'delivered'` + `status: 'handled'`.
   */
  async readUnread(sessionId: SessionId): Promise<PaReadUnreadResult> {
    return await this.runSerialized(sessionId, async (state) => {
      await this.ensureUnreadHydrated(sessionId, state);

      const actionableMessages = state.unreadQueue.filter((item) => !item.readNotified).length;
      const actionableCount = actionableMessages + state.pendingReactions.length;
      if (actionableCount === 0) {
        state.remindedCount = 0;
        return {
          unreadCount: 0,
          remainingCount: 0,
          truncated: false,
          deliveredTurnIds: [],
          text: 'No unread messages.',
        };
      }

      const chunks: string[] = [];
      const deliveredTurnIds: string[] = [];
      const consumedOrigins: PaUnreadQueueItem[] = [];
      let notifiedAttachmentCount = 0;
      let consumedReactionCount = 0;
      let usedBytes = 0;
      let truncated = false;
      let displayedIndex = 0;
      let queueIdx = 0;

      while (state.pendingReactions.length > 0) {
        const reaction = state.pendingReactions[0]!;
        const separator = chunks.length > 0 ? '\n\n' : '';
        const candidate = `${separator}${formatPaReactionLine(reaction)}`;
        const candidateBytes = Buffer.byteLength(candidate, 'utf8');
        if (chunks.length > 0 && usedBytes + candidateBytes > PA_READ_MAX_BYTES) {
          truncated = true;
          break;
        }
        chunks.push(candidate);
        usedBytes += candidateBytes;
        state.pendingReactions.shift();
        consumedReactionCount += 1;
      }

      while (queueIdx < state.unreadQueue.length) {
        const entry = state.unreadQueue[queueIdx]!;
        if (entry.readNotified) {
          queueIdx += 1;
          continue;
        }
        if (entry.hasAttachments) {
          const separator = chunks.length > 0 ? '\n\n' : '';
          const replyLine = formatReplyContext(entry.replyTo);
          const tgMeta = entry.tgMessageId
            ? `, tg_msg_id=${entry.tgMessageId}`
            : entry.channel === 'telegram'
              ? ', channel=telegram'
              : '';
          const header = `[${displayedIndex + 1}] ${entry.timestamp} user (msg_id=${entry.userTurnId}${tgMeta}, attachments_pending_next_turn)`;
          const bodyText = entry.text.trim();
          const notice =
            '[Contains image/file or structured attachment(s); full payload will be delivered on the next turn]';
          const candidate = `${separator}${header}\n${replyLine ? `${replyLine}\n` : ''}${bodyText ? `${bodyText}\n` : ''}${notice}`;
          const candidateBytes = Buffer.byteLength(candidate, 'utf8');
          if (chunks.length > 0 && usedBytes + candidateBytes > PA_READ_MAX_BYTES) {
            truncated = true;
            break;
          }
          chunks.push(
            candidateBytes <= PA_READ_MAX_BYTES
              ? candidate
              : fitCodePointsToUtf8Budget(
                  `${separator}${header}\n`,
                  Array.from(`${bodyText ? `${bodyText}\n` : ''}${notice}`),
                  0,
                  '',
                  PA_READ_MAX_BYTES - usedBytes
                ).slice
          );
          usedBytes += Buffer.byteLength(chunks.at(-1)!, 'utf8');
          entry.readNotified = true;
          consumedOrigins.push(entry);
          state.seenOrConsumedTurnIds.add(entry.userTurnId);
          state.activeRoundTurnIds.add(entry.userTurnId);
          notifiedAttachmentCount += 1;
          displayedIndex += 1;
          queueIdx += 1;
          continue;
        }

        const bodyChars: string[] = Array.from(entry.text);
        const startOffset = entry.offset;
        const separator = chunks.length > 0 ? '\n\n' : '';
        const replyLine = formatReplyContext(entry.replyTo);
        const continuationTag = startOffset > 0 ? ` (continued from char ${startOffset})` : '';
        const tgMeta = entry.tgMessageId
          ? `, tg_msg_id=${entry.tgMessageId}`
          : entry.channel === 'telegram'
            ? ', channel=telegram'
            : '';
        const header = `[${displayedIndex + 1}] ${entry.timestamp} user (msg_id=${entry.userTurnId}${tgMeta})${continuationTag}`;
        const prefix = `${separator}${header}\n${replyLine ? `${replyLine}\n` : ''}`;
        const continuationFooter =
          '\n… [truncated at 16 KiB; call lody_pa_read again for remainder]';

        const remainingBudget = PA_READ_MAX_BYTES - usedBytes;
        const prefixBytes = Buffer.byteLength(prefix, 'utf8');
        if (prefixBytes >= remainingBudget) {
          if (chunks.length > 0) {
            truncated = true;
            break;
          }
          const minimalPrefix = `[1] user (msg_id=${entry.userTurnId})\n`;
          const fitted = fitCodePointsToUtf8Budget(
            minimalPrefix,
            bodyChars,
            startOffset,
            continuationFooter,
            PA_READ_MAX_BYTES
          );
          if (fitted.truncated && fitted.consumedChars > 0) {
            chunks.push(minimalPrefix + fitted.slice + continuationFooter);
            entry.offset = startOffset + fitted.consumedChars;
            consumedOrigins.push(entry);
            state.activeRoundTurnIds.add(entry.userTurnId);
            truncated = true;
          } else {
            chunks.push(minimalPrefix + fitted.slice);
            consumedOrigins.push(entry);
            state.unreadQueue.splice(queueIdx, 1);
            deliveredTurnIds.push(entry.userTurnId);
          }
          break;
        }

        const fitted = fitCodePointsToUtf8Budget(
          prefix,
          bodyChars,
          startOffset,
          continuationFooter,
          remainingBudget
        );

        if (fitted.truncated) {
          if (chunks.length > 0 && fitted.consumedChars === 0) {
            truncated = true;
            break;
          }
          const consumed = Math.max(1, fitted.consumedChars);
          const actualSlice =
            fitted.consumedChars > 0
              ? fitted.slice
              : bodyChars.slice(startOffset, startOffset + consumed).join('');
          const chunk = `${prefix}${actualSlice}${continuationFooter}`;
          const finalChunk =
            Buffer.byteLength(chunk, 'utf8') <= remainingBudget
              ? chunk
              : fitCodePointsToUtf8Budget(prefix, bodyChars, startOffset, '', remainingBudget)
                  .slice;
          chunks.push(finalChunk);
          usedBytes += Buffer.byteLength(finalChunk, 'utf8');
          entry.offset = startOffset + consumed;
          consumedOrigins.push(entry);
          state.activeRoundTurnIds.add(entry.userTurnId);
          if (entry.offset >= bodyChars.length) {
            state.unreadQueue.splice(queueIdx, 1);
            deliveredTurnIds.push(entry.userTurnId);
          } else {
            truncated = true;
          }
          break;
        }

        const chunk = prefix + fitted.slice;
        chunks.push(chunk);
        usedBytes += Buffer.byteLength(chunk, 'utf8');
        consumedOrigins.push(entry);
        state.unreadQueue.splice(queueIdx, 1);
        deliveredTurnIds.push(entry.userTurnId);
        displayedIndex += 1;
      }

      const remainingActionable =
        state.unreadQueue.filter((item) => !item.readNotified).length +
        state.pendingReactions.length;
      if (remainingActionable > 0) {
        const tailNote = `\n\n(${remainingActionable} more unread message${remainingActionable === 1 ? '' : 's'} remaining; call lody_pa_read again.)`;
        if (usedBytes + Buffer.byteLength(tailNote, 'utf8') <= PA_READ_MAX_BYTES) {
          chunks.push(tailNote);
        }
        truncated = true;
      }

      state.remindedCount = remainingActionable;
      await this.persistUnreadQueue(state);
      const deliveredSet = new Set(deliveredTurnIds);
      const beforeWakesCount = state.pendingReactionWakes.length;
      if (deliveredSet.size > 0 && beforeWakesCount > 0) {
        state.pendingReactionWakes = state.pendingReactionWakes.filter(
          (wake) => !deliveredSet.has(wake.wakeTurnId)
        );
      }
      if (consumedReactionCount > 0 || state.pendingReactionWakes.length !== beforeWakesCount) {
        await this.persistPendingReactions(state);
      }

      for (const userTurnId of deliveredTurnIds) {
        state.nonHumanWakeTurnIds.delete(userTurnId);
        state.seenOrConsumedTurnIds.add(userTurnId);
        state.activeRoundTurnIds.add(userTurnId);
        await this.options.callbacks?.markUserTurnDelivery?.({
          sessionId,
          userTurnId,
          delivery: 'delivered',
          markHandled: true,
        });
      }

      let consumedHuman = false;
      for (const item of consumedOrigins) {
        if (item.isNonHumanWake !== true && !state.nonHumanWakeTurnIds.has(item.userTurnId)) {
          consumedHuman = true;
        }
        this.applyConsumedTurnOrigin(state, item);
      }
      if (consumedHuman) {
        state.roundEndedSay = false;
        this.syncRoundTyping(sessionId, state);
      }

      const partialReadHead = state.unreadQueue.some(
        (item) => !item.readNotified && item.offset > 0
      );
      return {
        unreadCount:
          deliveredTurnIds.length +
          notifiedAttachmentCount +
          consumedReactionCount +
          (truncated && partialReadHead ? 1 : 0),
        remainingCount: remainingActionable,
        truncated,
        deliveredTurnIds,
        text: chunks.join(''),
      };
    });
  }

  /**
   * Step-wise factual unread reminder appended to non-`lody_pa_read` Lody MCP tool outputs.
   * Returns a single factual line only when new unread messages arrived since the last reminder.
   */
  consumeStepUnreadReminder(sessionId: SessionId): string | null {
    const state = this.states.get(sessionId);
    if (!state || !state.inRound) return null;
    const actionable =
      state.unreadQueue.filter((item) => !item.readNotified).length + state.pendingReactions.length;
    if (actionable <= state.remindedCount) return null;
    state.remindedCount = actionable;
    return `[Unread user messages waiting: ${actionable} (readable via lody_pa_read)]`;
  }

  /**
   * Finalize an active PA round. If the round ended normally (`end_turn`, not cancelled) and
   * `paUnreadQueue` is still non-empty (e.g. a model that did not call `lody_pa_read`, a partial
   * oversized read, or a queued structured-attachment turn), durably promotes the unread tail
   * into a dispatchable batch BEFORE clearing `unread-queue.json`.
   */
  async finishRound(args: {
    sessionId: SessionId;
    cancelled: boolean;
    stopReason?: string;
    promptFailed?: boolean;
  }): Promise<{
    flushedUnreadCount: number;
    representativeTurnId?: string;
    hadSay: boolean;
    shouldAutoFold: boolean;
  }> {
    return await this.runSerialized(args.sessionId, async (state) => {
      const hadSay = state.roundSayCount > 0;
      const activeRepId = state.activeBatchRepresentativeId ?? state.activeUserTurnId;
      if (!args.cancelled && !args.promptFailed) {
        await this.commitPendingRoundDispatchedLocked(args.sessionId, state);
      } else {
        state.pendingWatermark = null;
        state.activeBatchRepresentativeId = null;
        if (activeRepId && state.releasedBatches.has(activeRepId)) {
          await this.remapOrClearFailedReleasedBatchLocked(args.sessionId, state, activeRepId);
        }
      }
      state.inRound = false;
      this.resetRoundOrigin(state);
      this.telegram?.stopTyping(args.sessionId);
      state.activeTurnId = null;
      state.activeUserTurnId = null;
      state.roundSayCount = 0;
      state.remindedCount = 0;
      state.seenOrConsumedTurnIds.clear();
      state.activeRoundTurnIds.clear();

      await this.ensureUnreadHydrated(args.sessionId, state);
      if (!args.cancelled && !args.promptFailed && state.unreadQueue.length > 0) {
        await this.backfillUnreadWakeIdentityLocked(args.sessionId, state);
        const resolveUnreadOrigin = (item: PaUnreadQueueItem): 'wake' | 'human' | 'unknown' => {
          if (item.isNonHumanWake === true || state.nonHumanWakeTurnIds.has(item.userTurnId)) {
            return 'wake';
          }
          if (item.isNonHumanWake === false || state.knownHumanWakeTurnIds.has(item.userTurnId)) {
            return 'human';
          }
          const cls = classifyPaUserTurn({
            id: item.userTurnId,
            role: 'user',
            items: [{ type: 'text', text: item.text }],
          });
          if (cls.kind === 'system_wake' || cls.kind === 'continue') {
            return 'wake';
          }
          return 'unknown';
        };
        const firstOrigin = resolveUnreadOrigin(state.unreadQueue[0]!);
        const batchItems: PaUnreadQueueItem[] = [state.unreadQueue[0]!];
        for (const candidate of state.unreadQueue.slice(1)) {
          if (firstOrigin !== 'human' || resolveUnreadOrigin(candidate) !== 'human') break;
          if (batchItems[0]!.hasAttachments || candidate.hasAttachments) break;
          if (isPaControlCommand(candidate.text)) break;
          batchItems.push(candidate);
        }
        for (const item of batchItems) {
          state.nonHumanWakeTurnIds.delete(item.userTurnId);
          state.knownHumanWakeTurnIds.delete(item.userTurnId);
          state.checkedUnreadIdentityTurnIds.delete(item.userTurnId);
        }
        const heldBatch: PaHeldMessage[] = batchItems.map((item) => {
          const remainingText =
            item.offset > 0 ? Array.from(item.text).slice(item.offset).join('') : item.text;
          return {
            userTurnId: item.userTurnId,
            text: remainingText,
            timestamp: item.timestamp,
            ...(item.replyTo ? { paReplyTo: item.replyTo } : {}),
            ...this.pickOrigin(item),
            ...(item.hasAttachments ? { hasAttachments: true } : {}),
            ...(item.offset > 0 && !item.hasAttachments
              ? { overridePrimaryText: remainingText }
              : {}),
          };
        });
        const representativeTurnId = await this.releaseBatchForDispatch(
          args.sessionId,
          state,
          heldBatch,
          false,
          true
        );
        state.unreadQueue.splice(0, batchItems.length);
        await this.persistUnreadQueue(state);
        await this.options.callbacks?.scheduleDispatch?.(args.sessionId, representativeTurnId);
        return {
          flushedUnreadCount: batchItems.length,
          representativeTurnId,
          hadSay,
          shouldAutoFold: false,
        };
      }

      let shouldAutoFold = false;
      if (!args.cancelled && !args.promptFailed && state.holdingBatch.length === 0) {
        const meta = await this.options.callbacks?.readSessionMeta?.(args.sessionId);
        const usage = meta?.contextWindowUsage;
        if (usage && usage.used > 0) {
          const budget = usage.size > 0 ? usage.size : PA_DEFAULT_CONTEXT_BUDGET;
          const threshold = Math.min(
            PA_AUTO_FOLD_MAX_TOKENS,
            Math.floor(budget * PA_AUTO_FOLD_WINDOW_RATIO)
          );
          if (usage.used >= threshold) {
            shouldAutoFold = true;
          }
        }
      }

      return {
        flushedUnreadCount: 0,
        hadSay,
        shouldAutoFold,
      };
    });
  }

  /**
   * Read the PA context tree for UI / RPC consumers.
   */
  async readLineTree(sessionId: SessionId): Promise<PaLineTreeResult> {
    const [{ tree, afterTurnId }, history, meta] = await Promise.all([
      this.readLineHead(),
      this.options.callbacks?.readSessionHistory?.(sessionId) ?? Promise.resolve([]),
      this.options.callbacks?.readSessionMeta?.(sessionId) ?? Promise.resolve(undefined),
    ]);
    const activeEntries = this.sliceActiveSegmentEntries(history, afterTurnId);
    const headTurns = activeEntries.filter(
      (entry) => entry.role === 'user' && classifyPaUserTurn(entry).kind === 'human'
    ).length;
    return {
      hostMachineId: (this.options.hostMachineId ?? meta?.machineId ?? 'local') as string,
      paSessionId: sessionId,
      headTurns,
      maxPins: PA_LINE_MAX_PINS,
      pins: [...tree.pins],
      nodes: serializePaLineTreeNodes(tree),
      inRound: this.isInRound(sessionId),
    };
  }

  /**
   * Expand a PA fold or segment node (strictly <= 32 KiB UTF-8 per response).
   */
  async expandNode(args: {
    sessionId: SessionId;
    nodeId: string;
    offset?: number;
    limit?: number;
    charOffset?: number;
  }): Promise<PaLineExpandResult> {
    if (!isValidPaLineNodeId(args.nodeId)) {
      throw new Error(`PA_LINE_INVALID_NODE_ID:Invalid nodeId "${args.nodeId}"`);
    }
    const tree = await this.options.lineStore.readTree(this.options.workspaceId);
    const history = (await this.options.callbacks?.readSessionHistory?.(args.sessionId)) ?? [];
    const reader: PaHistoryReader = {
      readHistoryCount: async () => history.length,
      readHistoryDirectory: async (offset, limit) =>
        history.slice(offset, offset + limit).map((entry) => ({
          state: 'ready',
          turnId: entry.id,
          scalars: {
            id: entry.id,
            role: entry.role,
            userTurnId: entry.userTurnId,
          },
        })),
      readTurn: async (turnId) => {
        const match = history.find((entry) => entry.id === turnId);
        return match ? { state: 'ready', turn: match } : { state: 'missing' };
      },
    };
    return expandPaLineNode({
      paSessionId: args.sessionId,
      tree,
      nodeId: args.nodeId,
      offset: args.offset,
      limit: args.limit,
      charOffset: args.charOffset,
      readHistory: async () => reader,
    });
  }

  /**
   * Pin or unpin a PA fold-rollover node (max 8 pins).
   */
  async setNodePinned(
    nodeId: string,
    pinned: boolean
  ): Promise<{ ok: true; nodeId: string; pinned: boolean; pins: string[]; maxPins: number }> {
    if (!isValidPaLineNodeId(nodeId)) {
      throw new Error(`PA_LINE_INVALID_NODE_ID:Invalid nodeId "${nodeId}"`);
    }
    const updated = await this.options.lineStore.setPinned(
      this.options.workspaceId,
      nodeId,
      pinned
    );
    return {
      ok: true,
      ...updated,
      maxPins: PA_LINE_MAX_PINS,
    };
  }

  /**
   * Seal the active segment into an immutable `seg_xxxxxxxx` node, trigger automatic 8->5
   * multi-level folding (preserving pins), reset the underlying ACP session with a fresh
   * deterministic `<= 14,000`-token opening, and record a single `pa_fold_rollover`
   * divider notice in Loro history (preserving `"Hebi8"` title).
   */
  async foldCurrentSegment(
    sessionId: SessionId,
    options: { trigger?: 'manual' | 'auto'; excludeTurnId?: string; signal?: AbortSignal } = {}
  ): Promise<PaLineFoldResult> {
    return await this.runSerialized(sessionId, async (state) => {
      if (state.inRound) {
        throw new Error('PA_BUSY:Cannot fold while Hebi8 is actively responding.');
      }
      if (state.transferringHost) {
        throw new Error('PA_BUSY:Cannot fold while a Hebi8 host transfer is in progress.');
      }

      const [{ afterTurnId }, history, meta] = await Promise.all([
        this.readLineHead(),
        this.options.callbacks?.readSessionHistory?.(sessionId) ?? Promise.resolve([]),
        this.options.callbacks?.readSessionMeta?.(sessionId) ?? Promise.resolve(undefined),
      ]);

      const activeEntries = this.sliceActiveSegmentEntries(history, afterTurnId, options);
      const firstEntry = activeEntries[0];
      const lastEntry = activeEntries.at(-1);
      if (!firstEntry || !lastEntry) {
        throw new Error('PA_NOTHING_TO_FOLD:There are no active turns to fold.');
      }
      const coversFrom = firstEntry.timestamp;
      const coversTo = lastEntry.timestamp;
      const turnCount =
        activeEntries.filter(
          (entry) => entry.role === 'user' && classifyPaUserTurn(entry).kind === 'human'
        ).length || activeEntries.length;

      let summaryResult: PaSegmentSummaryResult | null = null;
      const signal = options.signal
        ? AbortSignal.any([options.signal, this.summaryLifetime.signal])
        : this.summaryLifetime.signal;
      const summaryContext = { sessionId, meta, signal };
      if (this.options.callbacks?.summarizeSegment) {
        try {
          summaryResult = await this.options.callbacks.summarizeSegment({
            ...summaryContext,
            segmentEntries: activeEntries,
            coversFrom,
            coversTo,
            turnCount,
            workingSet: this.options.callbacks.readActiveWorkingSet?.(
              sessionId,
              this.clock.now() - PA_RECENT_WORK_MS
            ),
          });
        } catch {
          summaryResult = null;
        }
      }
      if (!summaryResult) {
        const fallback = buildPaFallbackSegmentSummary(
          activeEntries,
          coversFrom,
          coversTo,
          turnCount
        );
        summaryResult = { ...fallback, summaryQuality: 'fallback' };
      }

      const runId = `pa-fold-${crypto.randomBytes(4).toString('hex')}`;
      const trigger = options.trigger ?? 'manual';
      const sealedNode = await this.options.lineStore.appendSegment(this.options.workspaceId, {
        title: normalizePaLineTitle(summaryResult.title, `Segment ${coversFrom.slice(0, 10)}`),
        tags: normalizePaLineTags(summaryResult.tags),
        coversFrom,
        coversTo,
        turnRange: {
          startTurnId: firstEntry.id,
          endTurnId: lastEntry.id,
          turnCount,
        },
        outcome: summaryResult.summaryQuality === 'written' ? 'rolled' : 'fallback',
        summaryQuality: summaryResult.summaryQuality,
        maintenanceRunId: runId,
        summary: summaryResult.summary,
      });

      await this.options.lineStore.writeState(this.options.workspaceId, {
        activeSegmentAfterTurnId: sealedNode.meta.turnRange.endTurnId,
      });

      const summarizeFold = this.options.callbacks?.summarizeFold;
      const autoFoldedNodes = await this.options.lineStore.autoFoldIfNeeded(
        this.options.workspaceId,
        summarizeFold
          ? (nodes, _level, targetLevel) => summarizeFold({ ...summaryContext, nodes, targetLevel })
          : undefined
      );
      const latestFold = autoFoldedNodes.at(-1);

      const openingText = await this.buildOpening({
        tree: await this.options.lineStore.readTree(this.options.workspaceId),
        sessionId,
        history,
        afterTurnId: sealedNode.meta.turnRange.endTurnId,
        usage: meta?.contextWindowUsage,
      });
      state.pendingOpening = { text: openingText, replay: null };

      const usedAfter = estimateTokenCount(openingText);
      const usedBefore =
        meta?.contextWindowUsage?.used ??
        Math.max(
          usedAfter,
          activeEntries.reduce(
            (sum, entry) => sum + estimateTokenCount(JSON.stringify(entry.items ?? [])),
            0
          )
        );

      await this.options.callbacks?.resetUnderlyingAcpSession?.({
        sessionId,
        runId,
        nodeId: sealedNode.meta.id,
        ...(latestFold
          ? { foldId: latestFold.meta.id, foldedCount: latestFold.meta.covers.length }
          : {}),
        trigger,
        openingText,
        usedBefore,
        usedAfter,
        title: HEBI8_PA_TITLE,
      });

      return {
        ok: true,
        nodeId: sealedNode.meta.id,
        ...(latestFold
          ? { foldId: latestFold.meta.id, foldedCount: latestFold.meta.covers.length }
          : {}),
        usedBefore,
        usedAfter,
      };
    });
  }

  /** Build the canonical `pa_fold_rollover` history entry for a completed fold. */
  buildFoldDividerEntry(args: {
    runId: string;
    nodeId: string;
    trigger?: 'manual' | 'auto';
    foldId?: string;
    foldedCount?: number;
    usedBefore?: number;
    usedAfter?: number;
  }): SessionHistoryInput {
    return paFoldRolloverTurn(
      args.runId,
      {
        kind: 'pa_fold_rollover',
        trigger: args.trigger ?? 'manual',
        status: 'done',
        nodeId: args.nodeId,
        ...(args.foldId ? { foldId: args.foldId } : {}),
        ...(args.foldedCount ? { foldedCount: args.foldedCount } : {}),
        ...(args.usedBefore !== undefined ? { usedBefore: args.usedBefore } : {}),
        ...(args.usedAfter !== undefined ? { usedAfter: args.usedAfter } : {}),
      },
      new Date(this.clock.now()).toISOString()
    );
  }

  /** Clear timers on daemon teardown. */
  dispose(): void {
    this.summaryLifetime.abort();
    this.telegram?.stopTyping();
    for (const state of this.states.values()) {
      this.clearHoldTimer(state);
    }
    this.states.clear();
  }

  private sliceActiveSegmentEntries(
    history: readonly SessionHistoryInput[],
    afterTurnId?: string,
    sealing?: { excludeTurnId?: string }
  ): SessionHistoryInput[] {
    const entries: SessionHistoryInput[] = [];
    for (const index of paSegmentPositions(history, {
      afterTurnId,
      excludeTurnId: sealing?.excludeTurnId,
      mode: sealing ? 'seal' : undefined,
    })) {
      const entry = history[index];
      if (!entry || isPaRolloverCommand(entry)) continue;
      entries.push(entry);
    }
    return entries;
  }
}
