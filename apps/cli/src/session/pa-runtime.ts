import crypto from 'node:crypto';
import {
  HEBI8_PA_DEFAULT_HOLD_MS,
  HEBI8_PA_MAX_HOLD_MS,
  HEBI8_PA_TITLE,
  estimateTokenCount,
  paFoldRolloverTurn,
  type MachineId,
  type PaDeliveryState,
  type PaLineExpandResult,
  type PaLineFoldResult,
  type PaLineTreeResult,
  type PaReplyTo,
  type PaSayPayload,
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
  type PaUnreadQueueItem,
} from '@/lib/pa-line-store';
import { isHumanUserTurn } from '@/orchestration/board-fold-opening';
import {
  buildPaFallbackSegmentSummary,
  buildPaFoldOpening,
  buildPaNetworkDelta,
  expandPaLineNode,
  extractRecentPaContext,
  type PaHistoryReader,
  type PaNetworkDeltaSession,
} from '@/orchestration/pa-fold-opening';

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
  immediate?: boolean;
}

export interface PaReadUnreadResult {
  unreadCount: number;
  remainingCount: number;
  truncated: boolean;
  deliveredTurnIds: string[];
  text: string;
}

export interface PaRecordSayInput {
  parts?: string[];
  replyTo?: string;
  react?: string;
  end?: boolean;
}

export interface PaRecordSayResult {
  ok: true;
  spokeId: string;
  paSay: PaSayPayload;
}

export interface PaSegmentSummaryInput {
  segmentEntries: readonly SessionHistoryInput[];
  coversFrom: string;
  coversTo: string;
  turnCount: number;
}

export interface PaSegmentSummaryResult {
  title: string;
  tags: string[];
  summary: string;
  summaryQuality: 'written' | 'fallback';
}

export interface PaRuntimeCallbacks {
  /** Update a user turn's `paDelivery` field (and optionally mark `status: 'handled'`). */
  markUserTurnDelivery?: (args: {
    sessionId: SessionId;
    userTurnId: string;
    delivery: PaDeliveryState;
    markHandled?: boolean;
  }) => Promise<void>;
  /** Trigger `SessionDispatchWatcher` to re-check and dispatch a released PA turn. */
  scheduleDispatch?: (sessionId: SessionId, userTurnId: string) => Promise<void> | void;
  /** Stamp `_meta.lody.paSay` onto the active assistant turn's tool call. */
  stampPaSayMeta?: (args: {
    sessionId: SessionId;
    assistantTurnId: string | null;
    payload: PaSayPayload;
  }) => Promise<void>;
  /** Read current session history entries for fold-rollover & node expansion. */
  readSessionHistory?: (sessionId: SessionId) => Promise<SessionHistoryInput[]>;
  /** Read current session metadata (context usage, title, etc.). */
  readSessionMeta?: (sessionId: SessionId) => Promise<SessionMeta | undefined>;
  /** Read all workspace sessions for `<network_delta>` calculation. */
  listWorkspaceSessions?: () => Promise<PaNetworkDeltaSession[]>;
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
}

type PaHeldMessage = {
  userTurnId: string;
  text: string;
  timestamp: string;
  paReplyTo?: PaReplyTo;
};

type PaSessionState = {
  inRound: boolean;
  activeTurnId: string | null;
  activeUserTurnId: string | null;
  roundSayCount: number;
  holdingBatch: PaHeldMessage[];
  holdTimer: ReturnType<typeof setTimeout> | null;
  holdExpectedNewestId: string | null;
  unreadQueue: PaUnreadQueueItem[];
  unreadHydrated: boolean;
  unreadReadOffset: number;
  remindedCount: number;
  /** Turn IDs released from HoldMS / flushUnread that may bypass HoldMS when dispatched. */
  releasedTurnIds: Set<string>;
  /** Coalesced prompt text keyed by the representative (last) userTurnId in a burst. */
  mergedPromptByTurnId: Map<string, string>;
  /** Prepared 6-section opening text to inject at the start of the next fresh ACP round. */
  pendingOpeningText: string | null;
  /** Serialized async lock chain per session (prevents HoldMS expiry / ingress races). */
  serialChain: Promise<void>;
};

const CONTROL_CHAR_RE = /[\x00-\x1f\x7f]/;
const DEFAULT_CONTEXT_BUDGET = 200_000;
const AUTO_FOLD_THRESHOLD_RATIO = 0.72;

function createEmptySessionState(): PaSessionState {
  return {
    inRound: false,
    activeTurnId: null,
    activeUserTurnId: null,
    roundSayCount: 0,
    holdingBatch: [],
    holdTimer: null,
    holdExpectedNewestId: null,
    unreadQueue: [],
    unreadHydrated: false,
    unreadReadOffset: 0,
    remindedCount: 0,
    releasedTurnIds: new Set(),
    mergedPromptByTurnId: new Map(),
    pendingOpeningText: null,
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
}): string {
  const lines: string[] = [];
  const replyLine = formatReplyContext(msg.paReplyTo);
  if (replyLine) lines.push(replyLine);
  lines.push(msg.text);
  return lines.join('\n');
}

export function formatCoalescedPaMessagesForPrompt(
  messages: readonly {
    userTurnId: string;
    text: string;
    timestamp: string;
    paReplyTo?: PaReplyTo;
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
 * - Deterministic 6-section `<= 14,000`-token fold-rollover opening and
 *   fixed-watermark `H` `<= 4,000`-token `<network_delta>`
 */
export class PaRuntime {
  private readonly states = new Map<SessionId, PaSessionState>();
  private readonly clock: PaRuntimeClock;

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

  private async ensureUnreadHydrated(state: PaSessionState): Promise<void> {
    if (state.unreadHydrated) return;
    state.unreadHydrated = true;
    try {
      const persisted = await this.options.lineStore.readUnreadQueue(this.options.workspaceId);
      if (persisted.length > 0 && state.unreadQueue.length === 0) {
        state.unreadQueue.push(...persisted);
      }
    } catch {
      return;
    }
  }

  private async persistUnreadQueue(state: PaSessionState): Promise<void> {
    try {
      await this.options.lineStore.writeUnreadQueue(this.options.workspaceId, state.unreadQueue);
    } catch {
      return;
    }
  }

  isInRound(sessionId: SessionId): boolean {
    return this.states.get(sessionId)?.inRound === true;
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
    return this.states.get(sessionId)?.releasedTurnIds.has(userTurnId) === true;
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
    setting: Pick<WorkspaceHebi8PaSetting, 'holdMs'>
  ): Promise<
    | { action: 'queued_mid_round' }
    | { action: 'holding'; holdMs: number }
    | { action: 'dispatch_now'; representativeTurnId: string }
  > {
    return await this.runSerialized(sessionId, async (state) => {
      await this.ensureUnreadHydrated(state);

      if (state.releasedTurnIds.has(turn.userTurnId)) {
        return { action: 'dispatch_now', representativeTurnId: turn.userTurnId };
      }

      if (state.inRound) {
        if (!state.unreadQueue.some((item) => item.userTurnId === turn.userTurnId)) {
          state.unreadQueue.push({
            id: turn.userTurnId,
            userTurnId: turn.userTurnId,
            userId: 'user',
            text: turn.text,
            timestamp: turn.timestamp,
            ...(turn.paReplyTo ? { replyTo: turn.paReplyTo } : {}),
            offset: 0,
          });
          await this.persistUnreadQueue(state);
        }
        await this.options.callbacks?.markUserTurnDelivery?.({
          sessionId,
          userTurnId: turn.userTurnId,
          delivery: 'queued_mid_round',
        });
        return { action: 'queued_mid_round' };
      }

      const holdMs = clampHoldMs(setting.holdMs);
      if (holdMs <= 0 || turn.immediate === true) {
        this.clearHoldTimer(state);
        const batch: PaHeldMessage[] = [...state.holdingBatch];
        if (!batch.some((item) => item.userTurnId === turn.userTurnId)) {
          batch.push({
            userTurnId: turn.userTurnId,
            text: turn.text,
            timestamp: turn.timestamp,
            ...(turn.paReplyTo ? { paReplyTo: turn.paReplyTo } : {}),
          });
        }
        state.holdingBatch = [];
        state.holdExpectedNewestId = null;
        const representative = await this.releaseBatchForDispatch(sessionId, state, batch, false);
        return { action: 'dispatch_now', representativeTurnId: representative };
      }

      if (!state.holdingBatch.some((item) => item.userTurnId === turn.userTurnId)) {
        state.holdingBatch.push({
          userTurnId: turn.userTurnId,
          text: turn.text,
          timestamp: turn.timestamp,
          ...(turn.paReplyTo ? { paReplyTo: turn.paReplyTo } : {}),
        });
      }
      await this.options.callbacks?.markUserTurnDelivery?.({
        sessionId,
        userTurnId: turn.userTurnId,
        delivery: 'holding',
      });
      this.armHoldTimer(sessionId, state, holdMs);
      return { action: 'holding', holdMs };
    });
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
      if (state.inRound) {
        const promoted = state.holdingBatch.splice(0, state.holdingBatch.length);
        state.holdExpectedNewestId = null;
        for (const msg of promoted) {
          if (!state.unreadQueue.some((item) => item.userTurnId === msg.userTurnId)) {
            state.unreadQueue.push({
              id: msg.userTurnId,
              userTurnId: msg.userTurnId,
              userId: 'user',
              text: msg.text,
              timestamp: msg.timestamp,
              ...(msg.paReplyTo ? { replyTo: msg.paReplyTo } : {}),
              offset: 0,
            });
          }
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
        true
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
      if (state.inRound) {
        const promoted = state.holdingBatch.splice(0, state.holdingBatch.length);
        state.holdExpectedNewestId = null;
        for (const msg of promoted) {
          if (!state.unreadQueue.some((item) => item.userTurnId === msg.userTurnId)) {
            state.unreadQueue.push({
              id: msg.userTurnId,
              userTurnId: msg.userTurnId,
              userId: 'user',
              text: msg.text,
              timestamp: msg.timestamp,
              ...(msg.paReplyTo ? { replyTo: msg.paReplyTo } : {}),
              offset: 0,
            });
          }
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
      await this.releaseBatchForDispatch(sessionId, state, batch, true);
    });
  }

  private async releaseBatchForDispatch(
    sessionId: SessionId,
    state: PaSessionState,
    batch: readonly PaHeldMessage[],
    triggerDispatch: boolean
  ): Promise<string> {
    const representative = batch.at(-1)!;
    for (let i = 0; i < batch.length; i += 1) {
      const msg = batch[i]!;
      const isLast = i === batch.length - 1;
      await this.options.callbacks?.markUserTurnDelivery?.({
        sessionId,
        userTurnId: msg.userTurnId,
        delivery: 'delivered',
        ...(isLast ? {} : { markHandled: true }),
      });
    }
    const mergedText = formatCoalescedPaMessagesForPrompt(batch);
    if (batch.length > 1 || representative.paReplyTo) {
      state.mergedPromptByTurnId.set(representative.userTurnId, mergedText);
    }
    state.releasedTurnIds.add(representative.userTurnId);
    if (triggerDispatch) {
      await this.options.callbacks?.scheduleDispatch?.(sessionId, representative.userTurnId);
    }
    return representative.userTurnId;
  }

  /**
   * Mark a PA round as started and construct any prompt prefix/override:
   * - Fold-rollover 6-section opening (if a fold just sealed a segment or fresh ACP session)
   * - Fixed-watermark `<network_delta>` (if non-PA top-level sessions updated past `H`)
   * - Coalesced burst / `paReplyTo` formatted text
   */
  async beginRound(args: {
    sessionId: SessionId;
    userTurnId: string;
    assistantTurnId: string | null;
    rawPromptText: string;
    paReplyTo?: PaReplyTo;
    freshAcpSession: boolean;
  }): Promise<{
    promptText: string;
    injectedOpening: boolean;
    injectedNetworkDelta: boolean;
  }> {
    return await this.runSerialized(args.sessionId, async (state) => {
      await this.ensureUnreadHydrated(state);
      state.inRound = true;
      state.activeTurnId = args.assistantTurnId;
      state.activeUserTurnId = args.userTurnId;
      state.roundSayCount = 0;
      state.remindedCount = 0;
      state.releasedTurnIds.delete(args.userTurnId);

      if (state.holdingBatch.length > 0) {
        this.clearHoldTimer(state);
        const promoted = state.holdingBatch.splice(0, state.holdingBatch.length);
        state.holdExpectedNewestId = null;
        for (const msg of promoted) {
          if (msg.userTurnId === args.userTurnId) continue;
          if (!state.unreadQueue.some((item) => item.userTurnId === msg.userTurnId)) {
            state.unreadQueue.push({
              id: msg.userTurnId,
              userTurnId: msg.userTurnId,
              userId: 'user',
              text: msg.text,
              timestamp: msg.timestamp,
              ...(msg.paReplyTo ? { replyTo: msg.paReplyTo } : {}),
              offset: 0,
            });
          }
          await this.options.callbacks?.markUserTurnDelivery?.({
            sessionId: args.sessionId,
            userTurnId: msg.userTurnId,
            delivery: 'queued_mid_round',
          });
        }
        await this.persistUnreadQueue(state);
      }

      const sections: string[] = [];
      let injectedOpening = false;
      let injectedNetworkDelta = false;

      let openingText = state.pendingOpeningText;
      if (!openingText && args.freshAcpSession) {
        const tree = await this.options.lineStore.readTree(this.options.workspaceId);
        const history = (await this.options.callbacks?.readSessionHistory?.(args.sessionId)) ?? [];
        const { recentUserMessages, recentExchanges } = extractRecentPaContext(history);
        openingText = buildPaFoldOpening({
          tree,
          paSessionId: args.sessionId,
          recentUserMessages,
          recentExchanges,
          nowIso: new Date(this.clock.now()).toISOString(),
        });
      }
      if (openingText) {
        sections.push(openingText);
        state.pendingOpeningText = null;
        injectedOpening = true;
      }

      if (this.options.callbacks?.listWorkspaceSessions) {
        const lineState = await this.options.lineStore.readState(this.options.workspaceId);
        const sessions = await this.options.callbacks.listWorkspaceSessions();
        const delta = buildPaNetworkDelta({
          sessions,
          paSessionId: args.sessionId,
          watermarkMs: lineState.lastDeliveredWatermarkMs,
        });
        if (delta.xml) {
          sections.push(delta.xml);
          injectedNetworkDelta = true;
        }
        if (delta.nextWatermarkMs > lineState.lastDeliveredWatermarkMs) {
          await this.options.lineStore.writeState(this.options.workspaceId, {
            ...lineState,
            lastDeliveredWatermarkMs: delta.nextWatermarkMs,
          });
        }
      }

      const coalesced = state.mergedPromptByTurnId.get(args.userTurnId);
      state.mergedPromptByTurnId.delete(args.userTurnId);
      const userBody =
        coalesced ??
        formatSinglePaMessageForPrompt({
          userTurnId: args.userTurnId,
          text: args.rawPromptText,
          timestamp: new Date(this.clock.now()).toISOString(),
          paReplyTo: args.paReplyTo,
        });
      sections.push(userBody);

      return {
        promptText: sections.join('\n\n'),
        injectedOpening,
        injectedNetworkDelta,
      };
    });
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
      .map((part) => part.replace(/\r\n/g, '\n').trim())
      .filter((part) => part.length > 0);
    const replyTo = input.replyTo?.trim() || undefined;
    const react = input.react?.trim() || undefined;
    const end = input.end === true ? true : undefined;

    if (replyTo && (CONTROL_CHAR_RE.test(replyTo) || replyTo.length > 128)) {
      throw new Error('PA_SAY_INVALID_REPLY_TO:replyTo must be a clean identifier <= 128 chars');
    }
    if (react && (CONTROL_CHAR_RE.test(react) || react.length > 32)) {
      throw new Error('PA_SAY_INVALID_REACT:react must be an emoji/short token <= 32 chars');
    }
    if (normalizedParts.length === 0 && !react && !end) {
      throw new Error(
        'PA_SAY_EMPTY:lody_pa_say requires at least one non-blank part, react, or end=true'
      );
    }

    const spokeId = `say_${crypto.randomBytes(4).toString('hex')}`;
    const paSay: PaSayPayload = {
      spokeId,
      parts: normalizedParts,
      ...(replyTo ? { replyTo } : {}),
      ...(react ? { react } : {}),
      ...(end ? { end: true } : {}),
    };

    const state = this.getState(sessionId);
    state.roundSayCount += 1;
    await this.options.callbacks?.stampPaSayMeta?.({
      sessionId,
      assistantTurnId: state.activeTurnId,
      payload: paSay,
    });

    return {
      ok: true,
      spokeId,
      paSay,
    };
  }

  /**
   * Handle `lody_pa_read`: consume pending mid-round unread messages strictly within 16 KiB UTF-8
   * per call, advancing code-point `unreadReadOffset` on oversized items, and updating consumed
   * user turns to `paDelivery: 'delivered'` + `status: 'handled'`.
   */
  async readUnread(sessionId: SessionId): Promise<PaReadUnreadResult> {
    return await this.runSerialized(sessionId, async (state) => {
      await this.ensureUnreadHydrated(state);

      if (state.unreadQueue.length === 0) {
        state.remindedCount = 0;
        state.unreadReadOffset = 0;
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
      let usedBytes = 0;
      let truncated = false;
      let displayedIndex = 0;

      while (state.unreadQueue.length > 0) {
        const entry = state.unreadQueue[0]!;
        const bodyChars: string[] = Array.from(entry.text);
        const startOffset = displayedIndex === 0 ? state.unreadReadOffset : 0;
        const separator = chunks.length > 0 ? '\n\n' : '';
        const replyLine = formatReplyContext(entry.replyTo);
        const continuationTag = startOffset > 0 ? ` (continued from char ${startOffset})` : '';
        const header = `[${displayedIndex + 1}] ${entry.timestamp} user (msg_id=${entry.userTurnId})${continuationTag}`;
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
            state.unreadReadOffset = startOffset + fitted.consumedChars;
            truncated = true;
          } else {
            chunks.push(minimalPrefix + fitted.slice);
            state.unreadQueue.shift();
            state.unreadReadOffset = 0;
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
          state.unreadReadOffset = startOffset + consumed;
          if (state.unreadReadOffset >= bodyChars.length) {
            state.unreadQueue.shift();
            state.unreadReadOffset = 0;
            deliveredTurnIds.push(entry.userTurnId);
          } else {
            truncated = true;
          }
          break;
        }

        const chunk = prefix + fitted.slice;
        chunks.push(chunk);
        usedBytes += Buffer.byteLength(chunk, 'utf8');
        state.unreadQueue.shift();
        state.unreadReadOffset = 0;
        deliveredTurnIds.push(entry.userTurnId);
        displayedIndex += 1;
      }

      if (state.unreadQueue.length > 0) {
        const tailNote = `\n\n(${state.unreadQueue.length} more unread message${state.unreadQueue.length === 1 ? '' : 's'} remaining; call lody_pa_read again.)`;
        if (usedBytes + Buffer.byteLength(tailNote, 'utf8') <= PA_READ_MAX_BYTES) {
          chunks.push(tailNote);
        }
        truncated = true;
      }

      state.remindedCount = state.unreadQueue.length;
      await this.persistUnreadQueue(state);

      for (const userTurnId of deliveredTurnIds) {
        await this.options.callbacks?.markUserTurnDelivery?.({
          sessionId,
          userTurnId,
          delivery: 'delivered',
          markHandled: true,
        });
      }

      return {
        unreadCount: deliveredTurnIds.length + (truncated && state.unreadReadOffset > 0 ? 1 : 0),
        remainingCount: state.unreadQueue.length,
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
    if (state.unreadQueue.length <= state.remindedCount) return null;
    state.remindedCount = state.unreadQueue.length;
    const count = state.unreadQueue.length;
    return `[Unread user messages waiting: ${count} (readable via lody_pa_read)]`;
  }

  /**
   * Finalize an active PA round. If the round ended normally (`end_turn`, not cancelled) and
   * `paUnreadQueue` is still non-empty (e.g. a model that did not call `lody_pa_read`),
   * automatically drains `paUnreadQueue` (`flushUnread`) and triggers immediate next-round dispatch.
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
      state.inRound = false;
      state.activeTurnId = null;
      state.activeUserTurnId = null;
      state.roundSayCount = 0;
      state.remindedCount = 0;

      if (!args.cancelled && !args.promptFailed && state.unreadQueue.length > 0) {
        const remaining = state.unreadQueue.splice(0, state.unreadQueue.length);
        state.unreadReadOffset = 0;
        await this.persistUnreadQueue(state);
        const representativeTurnId = await this.releaseBatchForDispatch(
          args.sessionId,
          state,
          remaining.map((item) => ({
            userTurnId: item.userTurnId,
            text: item.text,
            timestamp: item.timestamp,
            ...(item.replyTo ? { paReplyTo: item.replyTo } : {}),
          })),
          true
        );
        return {
          flushedUnreadCount: remaining.length,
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
          const budget = usage.size > 0 ? usage.size : DEFAULT_CONTEXT_BUDGET;
          if (usage.used / budget >= AUTO_FOLD_THRESHOLD_RATIO) {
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
    const [tree, lineState, history, meta] = await Promise.all([
      this.options.lineStore.readTree(this.options.workspaceId),
      this.options.lineStore.readState(this.options.workspaceId),
      this.options.callbacks?.readSessionHistory?.(sessionId) ?? Promise.resolve([]),
      this.options.callbacks?.readSessionMeta?.(sessionId) ?? Promise.resolve(undefined),
    ]);
    const activeEntries = this.sliceActiveSegmentEntries(
      history,
      lineState.activeSegmentAfterTurnId
    );
    const headTurns = activeEntries.filter((entry) => isHumanUserTurn(entry)).length;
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
   * deterministic `<= 14,000`-token 6-section opening, and record a single `pa_fold_rollover`
   * divider notice in Loro history (preserving `"Hebi8"` title).
   */
  async foldCurrentSegment(
    sessionId: SessionId,
    options?: { trigger?: 'manual' | 'auto' }
  ): Promise<PaLineFoldResult> {
    return await this.runSerialized(sessionId, async (state) => {
      if (state.inRound) {
        throw new Error('PA_BUSY:Cannot fold while Hebi8 is actively responding.');
      }

      const [lineState, history, meta] = await Promise.all([
        this.options.lineStore.readState(this.options.workspaceId),
        this.options.callbacks?.readSessionHistory?.(sessionId) ?? Promise.resolve([]),
        this.options.callbacks?.readSessionMeta?.(sessionId) ?? Promise.resolve(undefined),
      ]);

      const activeEntries = this.sliceActiveSegmentEntries(
        history,
        lineState.activeSegmentAfterTurnId
      );
      if (activeEntries.length === 0) {
        throw new Error('PA_NOTHING_TO_FOLD:There are no active turns to fold.');
      }

      const firstEntry = activeEntries[0]!;
      const lastEntry = activeEntries.at(-1)!;
      const coversFrom = firstEntry.timestamp;
      const coversTo = lastEntry.timestamp;
      const turnCount =
        activeEntries.filter((entry) => isHumanUserTurn(entry)).length || activeEntries.length;

      let summaryResult: PaSegmentSummaryResult | null = null;
      if (this.options.callbacks?.summarizeSegment) {
        try {
          summaryResult = await this.options.callbacks.summarizeSegment({
            segmentEntries: activeEntries,
            coversFrom,
            coversTo,
            turnCount,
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
      const trigger = options?.trigger ?? 'manual';
      const sealedNode = await this.options.lineStore.appendSegment(this.options.workspaceId, {
        title: normalizePaLineTitle(summaryResult.title, `对话段 ${coversFrom.slice(0, 10)}`),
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

      const autoFoldedNodes = await this.options.lineStore.autoFoldIfNeeded(
        this.options.workspaceId
      );
      const latestFold = autoFoldedNodes.at(-1);

      await this.options.lineStore.writeState(this.options.workspaceId, {
        ...lineState,
        activeSegmentAfterTurnId: lastEntry.id,
      });

      const updatedTree = await this.options.lineStore.readTree(this.options.workspaceId);
      const { recentUserMessages, recentExchanges } = extractRecentPaContext(history);
      const openingText = buildPaFoldOpening({
        tree: updatedTree,
        paSessionId: sessionId,
        recentUserMessages,
        recentExchanges,
        nowIso: new Date(this.clock.now()).toISOString(),
        lastSegmentEndedAtIso: coversTo,
        usage: meta?.contextWindowUsage,
      });
      state.pendingOpeningText = openingText;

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
    for (const state of this.states.values()) {
      this.clearHoldTimer(state);
    }
    this.states.clear();
  }

  private sliceActiveSegmentEntries(
    history: readonly SessionHistoryInput[],
    afterTurnId?: string
  ): SessionHistoryInput[] {
    let startIndex = 0;
    if (afterTurnId) {
      const foundIndex = history.findIndex((entry) => entry.id === afterTurnId);
      if (foundIndex >= 0) {
        startIndex = foundIndex + 1;
      }
    }
    return history.slice(startIndex).filter((entry) => {
      if (entry.role === 'user') return true;
      if (entry.role === 'assistant') return true;
      return false;
    });
  }
}
