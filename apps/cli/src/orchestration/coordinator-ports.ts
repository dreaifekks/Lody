import type { BoardDrivingState, BoardId, BoardMeta } from '@lody/shared';
import type {
  LodyOperationItemResult,
  MachineId,
  SessionHistoryInput,
  SessionId,
  SessionMeta,
  SessionTurnInputConfig,
  StoredLodyOperation,
} from '@lody/shared';
import type {
  HistoryAction,
  SessionDirectoryScalars,
  SessionTurnRead,
} from '@lody/shared/session-data';
import { Context, Data, Effect } from 'effect';
import type { BoardLineStore } from '@/lib/board-line-store';
import type { DepthLimitedIntent, InboxBatch } from './inbox/model';

export const TARGET_CATCH_UP_TIMEOUT_MS = 8_000;

export class TargetCatchUpTimeoutError extends Data.TaggedError('TargetCatchUpTimeoutError')<{
  readonly sessionId: SessionId;
  readonly reason: string;
  readonly timeoutMs: number;
}> {
  override get message(): string {
    return `Target document catch-up timed out after ${this.timeoutMs}ms (${this.sessionId}, ${this.reason})`;
  }
}

export type CoordinatorBoardCatalog = {
  read(): BoardMeta[];
  observe(wake: Effect.Effect<void>): Effect.Effect<Effect.Effect<void>, unknown>;
};
export type CoordinatorHistory = {
  readDrivingState: Effect.Effect<BoardDrivingState | undefined, unknown>;
  meta: SessionMeta;
  readTurn(id: string): Effect.Effect<SessionTurnRead, unknown>;
  readTurnOutput(id: string): Effect.Effect<SessionHistoryInput[], unknown>;
  /** Full logical session history, oldest first, used by fold rollover sealing/opening. */
  readHistory: Effect.Effect<SessionHistoryInput[], unknown>;
  /** The last `limit` rows' scalars, oldest first, with their positions. */
  readTail(
    limit: number
  ): Effect.Effect<Array<SessionDirectoryScalars & { position: number }>, unknown>;
  applyHistoryAction(action: HistoryAction): Effect.Effect<unknown, unknown>;
  flushLocalWrites: Effect.Effect<void, unknown>;
  /** Also wakes once the document is released, after which it no longer changes. */
  observe(wake: Effect.Effect<void>): Effect.Effect<Effect.Effect<void>, unknown>;
  /** The document was released (GC, archive): reads and changes need a fresh `session`. */
  released(): boolean;
};
/** What Board maintenance needs from the Session runtime on the coordinator's machine. */
export type CoordinatorBoardMaintenance = {
  /** A running turn or a user turn waiting to start: maintenance yields to both. */
  busy(id: SessionId): boolean;
  /** `runnable`: the Inbox holds work to run; `paused`: the user pressed Stop. */
  inbox(id: SessionId): { runnable: boolean; paused: boolean };
  /** Estimated tokens of the waiting Inbox results the user's next input will carry. */
  pendingTokens(id: SessionId, userId: string): number;
  /**
   * Whether the coordinator's agent compacts on `/compact`: the running agent's
   * capability, else its cached commands; undefined when neither says.
   */
  compactionSupport(id: SessionId, meta: SessionMeta): Effect.Effect<boolean | undefined, unknown>;
  /** Keep Inbox batches away while the coordinator switches to a new agent. */
  holdInbox(id: SessionId, held: boolean): void;
  /** Daemon-owned immutable fold-rollover node store under `<boardDir>/line/`. */
  boardLine?: BoardLineStore;
  /** Best-effort UTF-8 byte length of the Board's shared notes (`undefined` if unreadable). */
  boardNotesBytes?: (boardId: BoardId) => Effect.Effect<number | undefined, unknown>;
  runTurn(request: {
    sessionId: SessionId;
    stepTurnId: string;
    prompt: string;
    config: SessionTurnInputConfig;
    userId: string;
    renewBoardInstructions?: boolean;
    freshAgentSession?: boolean;
    /** New conversation: the agent configuration the Session switches to as this turn starts. */
    agentConfigId?: string;
  }): Effect.Effect<string, unknown>;
};
export class CoordinatorPorts extends Context.Service<
  CoordinatorPorts,
  {
    boardCatalog: Effect.Effect<CoordinatorBoardCatalog, unknown>;
    boardSessionMetas: Effect.Effect<SessionMeta[], unknown>;
    observeBoardMetadata(
      onChange: (id: SessionId) => Effect.Effect<void>
    ): Effect.Effect<Effect.Effect<void>, unknown>;
    metadata(id: SessionId): Effect.Effect<{ meta: SessionMeta } | undefined, unknown>;
    execution(id: SessionId): { activeTurnId?: string };
    receipts: Effect.Effect<InboxBatch[], unknown>;
    depthLimited: Effect.Effect<DepthLimitedIntent[], unknown>;
    acknowledgeDepthLimited(intentId: string): Effect.Effect<void, unknown>;
    wakeInbox: Effect.Effect<void, unknown>;
    active(): boolean;
    now(): number;
    claimToken: string;
    session(id: SessionId): Effect.Effect<CoordinatorHistory, unknown>;
    confirmReadable(
      id: SessionId,
      reason: string,
      targetMachineId?: MachineId
    ): Effect.Effect<void, unknown>;
    materialize(
      operation: StoredLodyOperation,
      item: Extract<LodyOperationItemResult, { status: 'active' }>,
      index: number
    ): Effect.Effect<void, unknown>;
    warn(message: string, cause?: unknown): Effect.Effect<void>;
    /** Absent where no Session runtime executes turns. */
    boardMaintenance?: CoordinatorBoardMaintenance;
  }
>()('lody/orchestration/CoordinatorPorts') {}
