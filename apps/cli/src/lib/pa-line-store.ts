import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import type {
  PaChannel,
  PaLineTreeNode,
  PaReplyTo,
  PaStickerMeta,
  PaTelegramMirrorMode,
} from '@lody/shared';
import {
  PaChannelSchema,
  PaReplyToSchema,
  PaStickerMetaSchema,
  PaTelegramMirrorModeSchema,
  isCanonicalTelegramMsgId,
  parseCanonicalTelegramMsgId,
  redactTelegramBotToken,
} from '@lody/shared';
import type { Logger } from '@/utils/logger';
import {
  BOARD_LINE_MAX_PINS,
  BOARD_LINE_NODE_ID_RE,
  BOARD_LINE_SCHEMA_VERSION,
  BoardLineFoldMetaSchema,
  BoardLineNodeMetaSchema,
  BoardLineSegmentMetaSchema,
  FOLD_BATCH_SIZE,
  FOLD_NODE_ID_RE,
  FOLD_TRIGGER_COUNT,
  SEGMENT_NODE_ID_RE,
  buildBoardLineTree,
  findFoldCandidates,
  generateBoardLineNodeId,
  isValidBoardLineNodeId,
  normalizeBoardLineTags,
  normalizeBoardLineTitle,
  type AppendFoldInput,
  type AppendSegmentInput,
  type BoardLineFoldMeta,
  type BoardLineFoldNode,
  type BoardLineNode,
  type BoardLineNodeMeta,
  type BoardLineSegmentMeta,
  type BoardLineSegmentNode,
  type BoardLineTree,
} from './board-line-store';

export {
  BOARD_LINE_MAX_PINS as PA_LINE_MAX_PINS,
  FOLD_TRIGGER_COUNT as PA_FOLD_TRIGGER_COUNT,
  FOLD_BATCH_SIZE as PA_FOLD_BATCH_SIZE,
  buildBoardLineTree as buildPaLineTree,
  findFoldCandidates as findPaFoldCandidates,
  isValidBoardLineNodeId as isValidPaLineNodeId,
  normalizeBoardLineTags as normalizePaLineTags,
  normalizeBoardLineTitle as normalizePaLineTitle,
};

export type PaLineNode = BoardLineNode;
export type PaLineSegmentNode = BoardLineSegmentNode;
export type PaLineFoldNode = BoardLineFoldNode;
export type PaLineTree = BoardLineTree;

const PATH_SEGMENT_RE = /^[A-Za-z0-9_-]{1,128}$/;

class FoldCandidateChanged extends Error {}

const outside = (detail = 'the path leaves the PA line directory') =>
  new Error(`PA_PATH_OUTSIDE:${detail}`);

const PaLinePinsFileSchema = z
  .object({
    v: z.literal(BOARD_LINE_SCHEMA_VERSION),
    pins: z.array(z.string().regex(BOARD_LINE_NODE_ID_RE)).max(BOARD_LINE_MAX_PINS),
  })
  .strict();

export const PaLineStateSchema = z
  .object({
    v: z.literal(BOARD_LINE_SCHEMA_VERSION),
    /** Fixed watermark `H` (epoch ms) for `<network_delta>` session update delivery. */
    lastDeliveredWatermarkMs: z.number().nonnegative(),
    /** Tie-breaking session ID for deterministic `<network_delta>` pagination at `lastDeliveredWatermarkMs`. */
    lastDeliveredWatermarkSessionId: z.string().min(1).max(256).optional(),
    /** Turn ID of the last sealed segment boundary so active-segment turn count resets to 0 after fold. */
    activeSegmentAfterTurnId: z.string().min(1).optional(),
    updatedAt: z.string().min(1),
  })
  .strict();
export type PaLineState = z.infer<typeof PaLineStateSchema>;

export const PaUnreadQueueItemSchema = z
  .object({
    id: z.string().min(1).max(256),
    userTurnId: z.string().min(1).max(256),
    userId: z.string().min(1).max(256),
    userName: z.string().max(256).optional(),
    timestamp: z.string().min(1),
    text: z.string(),
    replyTo: PaReplyToSchema.optional(),
    hasAttachments: z.boolean().optional(),
    isNonHumanWake: z.boolean().optional(),
    readNotified: z.boolean().optional(),
    /** Code-point offset already returned by a partial `lody_pa_read` call. */
    offset: z.number().int().min(0).default(0),
  })
  .strict();
export type PaUnreadQueueItem = {
  id: string;
  userTurnId: string;
  userId: string;
  userName?: string;
  timestamp: string;
  text: string;
  replyTo?: PaReplyTo;
  hasAttachments?: boolean;
  isNonHumanWake?: boolean;
  channel?: PaChannel;
  tgMessageId?: string;
  readNotified?: boolean;
  offset: number;
};

export const PaReleasedBatchMemberSchema = z
  .object({
    userTurnId: z.string().min(1).max(256),
    text: z.string(),
    timestamp: z.string().min(1),
    paReplyTo: PaReplyToSchema.optional(),
    hasAttachments: z.boolean().optional(),
    overridePrimaryText: z.string().optional(),
    isNonHumanWake: z.boolean().optional(),
    channel: PaChannelSchema.optional(),
    tgMessageId: z.string().refine(isCanonicalTelegramMsgId).optional(),
  })
  .strict();
export type PaReleasedBatchMember = z.infer<typeof PaReleasedBatchMemberSchema>;

export const PaReleasedBatchSchema = z
  .object({
    representativeTurnId: z.string().min(1).max(256),
    memberTurnIds: z.array(z.string().min(1).max(256)).min(1),
    members: z.array(PaReleasedBatchMemberSchema).optional(),
    extraText: z.string().optional(),
    primaryOverrideText: z.string().optional(),
    replyTo: PaReplyToSchema.optional(),
    createdAt: z.string().min(1),
  })
  .strict();
export type PaReleasedBatch = z.infer<typeof PaReleasedBatchSchema>;

const PaReleasedBatchesFileSchema = z
  .object({
    v: z.literal(BOARD_LINE_SCHEMA_VERSION),
    batches: z.array(PaReleasedBatchSchema),
  })
  .strict();

const PaUnreadQueueFileSchema = z
  .object({
    v: z.literal(BOARD_LINE_SCHEMA_VERSION),
    items: z.array(PaUnreadQueueItemSchema),
  })
  .strict();

const PaUnreadWakeOriginsFileSchema = z
  .object({
    v: z.literal(BOARD_LINE_SCHEMA_VERSION),
    wakeTurnIds: z.array(z.string().min(1).max(256)),
    humanTurnIds: z.array(z.string().min(1).max(256)).optional(),
    paChannels: z.record(z.string(), PaChannelSchema).optional(),
    telegramTurnMsgIds: z
      .record(z.string(), z.string().refine(isCanonicalTelegramMsgId))
      .optional(),
  })
  .strict();

export const PA_TELEGRAM_MAX_MAPPINGS = 512;
const canonicalTgIdSchema = z.string().refine(isCanonicalTelegramMsgId);

export const PaTelegramSecretSchema = z
  .object({
    v: z.literal(BOARD_LINE_SCHEMA_VERSION),
    enabled: z.boolean(),
    botToken: z.string().max(512).nullable(),
    allowedUserId: z.string().max(32),
    mirrorMode: PaTelegramMirrorModeSchema,
    updatedAt: z.string().max(64).optional(),
  })
  .strict();
export type PaTelegramSecret = z.infer<typeof PaTelegramSecretSchema>;

export const PaTelegramMessageMappingSchema = z
  .object({
    tgMessageId: canonicalTgIdSchema,
    turnId: z.string().min(1).max(256),
    targetId: z.string().min(1).max(256),
    from: z.enum(['pa', 'user']),
    spokeId: z.string().min(1).max(128).optional(),
    partIndex: z.number().int().min(0).optional(),
    chunkIndex: z.number().int().min(0).optional(),
    quote: z.string().max(1_000),
    timestamp: z.string().max(64),
    sticker: PaStickerMetaSchema.optional(),
  })
  .strict();
export type PaTelegramMessageMapping = z.infer<typeof PaTelegramMessageMappingSchema>;

const PaTelegramStateSchema = z
  .object({
    v: z.literal(BOARD_LINE_SCHEMA_VERSION),
    botId: z.string().max(32).optional(),
    allowedUserId: z.string().max(32).optional(),
    offset: z
      .union([z.number().int().nonnegative(), z.string().regex(/^\d{1,19}$/)])
      .transform(String),
    lastUpdateReceivedAt: z.string().max(64).optional(),
    lastInboundTgMessageId: canonicalTgIdSchema.optional(),
    mappings: z.record(canonicalTgIdSchema, PaTelegramMessageMappingSchema),
  })
  .strict();
export type PaTelegramState = z.infer<typeof PaTelegramStateSchema>;

export function findTelegramMapping(
  state: PaTelegramState,
  id: string
): PaTelegramMessageMapping | undefined {
  const canonicalDigit = parseCanonicalTelegramMsgId(id);
  if (canonicalDigit) return state.mappings[`tg:${canonicalDigit}`];
  const entries = Object.values(state.mappings);
  const exact = entries.filter((m) => m.targetId === id);
  return (
    exact.find((m) => (m.chunkIndex ?? 0) === 0) ??
    exact[0] ??
    entries.find(
      (m) => m.spokeId === id && (m.partIndex ?? 0) === 0 && (m.chunkIndex ?? 0) === 0
    ) ??
    entries.find((m) => m.turnId === id)
  );
}

export function telegramJsonInteger(value: bigint): number | object {
  if (value <= BigInt(Number.MAX_SAFE_INTEGER)) return Number(value);
  return (JSON as JSON & { rawJSON(raw: string): object }).rawJSON(value.toString(10));
}

export const PaPendingReactionSchema = z.object({
  targetId: z.string().min(1).max(256),
  quote: z.string().max(1_000).optional(),
  emoji: z.string().min(1).max(32),
  timestamp: z.string().min(1),
  channel: PaChannelSchema.optional(),
  tgMessageId: z.string().refine(isCanonicalTelegramMsgId).optional(),
});
export type PaPendingReaction = z.infer<typeof PaPendingReactionSchema>;

export const PaPendingReactionWakeSchema = z.object({
  targetId: z.string().min(1).max(256),
  emoji: z.string().min(1).max(32),
  wakeTurnId: z.string().min(1).max(256),
  timestamp: z.string().min(1),
});
export type PaPendingReactionWake = z.infer<typeof PaPendingReactionWakeSchema>;

const PaPendingReactionsFileSchema = z.object({
  v: z.literal(BOARD_LINE_SCHEMA_VERSION),
  items: z.array(PaPendingReactionSchema),
  wakes: z.array(PaPendingReactionWakeSchema).default([]),
});

export type PaPendingReactionsState = {
  items: PaPendingReaction[];
  wakes: PaPendingReactionWake[];
};

export function parsePendingReactionsFileContent(raw: string): PaPendingReactionsState | null {
  try {
    const parsed = PaPendingReactionsFileSchema.safeParse(JSON.parse(raw));
    if (!parsed.success) return null;
    return {
      items: parsed.data.items,
      wakes: parsed.data.wakes,
    };
  } catch {
    return null;
  }
}

const compareIsoAsc = (a: string, b: string): number => {
  const pa = Date.parse(a);
  const pb = Date.parse(b);
  if (Number.isFinite(pa) && Number.isFinite(pb) && pa !== pb) return pa - pb;
  return a.localeCompare(b);
};

/**
 * Validate a relative path inside `<dataDir>/pa/<workspaceId>/line/` for LAN transfer.
 * Allows only `pins.json`, `state.json`, `pending-reactions.json`, and
 * `nodes/(seg|fld)_<hex8>.(json|md)`.
 */
export function isAllowedPaLineTransferPath(relativePath: string): boolean {
  if (
    relativePath === 'pins.json' ||
    relativePath === 'state.json' ||
    relativePath === 'pending-reactions.json'
  ) {
    return true;
  }
  if (!relativePath.startsWith('nodes/')) return false;
  const fileName = relativePath.slice('nodes/'.length);
  return /^(?:seg|fld)_[0-9a-f]{8}\.(?:json|md)$/.test(fileName);
}

/**
 * Convert an in-memory `PaLineTree` into the flat UI/RPC node list sorted newest-first
 * (higher `seq` first), preserving parent fold links.
 */
export function serializePaLineTreeNodes(tree: PaLineTree): PaLineTreeNode[] {
  const pinnedSet = new Set(tree.pins);
  return [...tree.nodes]
    .sort((a, b) => b.meta.seq - a.meta.seq || b.meta.id.localeCompare(a.meta.id))
    .map((node): PaLineTreeNode => {
      const parentFoldId = tree.coveredBy.get(node.meta.id);
      if (node.meta.kind === 'segment') {
        return {
          id: node.meta.id,
          kind: 'segment',
          seq: node.meta.seq,
          level: 0,
          coversFrom: node.meta.coversFrom,
          coversTo: node.meta.coversTo,
          title: node.meta.title,
          tags: [...node.meta.tags],
          summary: node.summary,
          summaryQuality: node.meta.summaryQuality,
          turnCount: node.meta.turnRange.turnCount,
          pinned: pinnedSet.has(node.meta.id),
          ...(parentFoldId ? { parentFoldId } : {}),
        };
      }
      return {
        id: node.meta.id,
        kind: 'fold',
        seq: node.meta.seq,
        level: node.meta.level,
        coversFrom: node.meta.coversFrom,
        coversTo: node.meta.coversTo,
        title: node.meta.title,
        tags: [...node.meta.tags],
        summary: node.summary,
        summaryQuality: node.meta.summaryQuality,
        covers: [...node.meta.covers],
        coveredTurns: node.meta.coveredTurns,
        coveredSegments: node.meta.coveredSegments,
        pinned: pinnedSet.has(node.meta.id),
        ...(parentFoldId ? { parentFoldId } : {}),
      };
    });
}

/**
 * Host-owned immutable node store for the workspace singleton PA (Hebi8):
 *
 *   <dataDir>/pa/<workspaceId>/
 *     line/
 *       nodes/<seg_xxxxxxxx|fld_xxxxxxxx>.json
 *       nodes/<seg_xxxxxxxx|fld_xxxxxxxx>.md
 *       pins.json
 *       state.json
 *     unread-queue.json
 *
 * Every path segment is lstat-checked against symlinks and files open with
 * `O_NOFOLLOW`, permissions `0o700`/`0o600`.
 */
export class PaLineStore {
  private readonly writeQueues = new Map<string, Promise<unknown>>();

  constructor(
    private readonly dataDir: () => string,
    private readonly logger?: Pick<Logger, 'warn'>
  ) {}

  paRootPath(workspaceId: string): string {
    if (!PATH_SEGMENT_RE.test(workspaceId)) {
      throw outside('invalid workspaceId');
    }
    return path.join(this.dataDir(), 'pa', workspaceId);
  }

  linePath(workspaceId: string): string {
    return path.join(this.paRootPath(workspaceId), 'line');
  }

  private enqueue<T>(workspaceId: string, fn: () => Promise<T>): Promise<T> {
    const previous = this.writeQueues.get(workspaceId) ?? Promise.resolve();
    const run = previous.then(fn, fn);
    const tail = run.then(
      () => undefined,
      () => undefined
    );
    this.writeQueues.set(workspaceId, tail);
    return run.finally(() => {
      if (this.writeQueues.get(workspaceId) === tail) this.writeQueues.delete(workspaceId);
    });
  }

  private async resolveSafeDirs(
    workspaceId: string,
    create: boolean
  ): Promise<{ paDir: string; lineDir: string; nodesDir: string } | null> {
    this.linePath(workspaceId);
    let current = this.dataDir();
    if (create) {
      await fs.promises.mkdir(current, { recursive: true, mode: 0o700 });
    }
    const segments = ['pa', workspaceId, 'line', 'nodes'] as const;
    let paDir = '';
    let lineDir = '';
    let nodesDir = '';
    for (const segment of segments) {
      current = path.join(current, segment);
      let stat: fs.Stats | null = null;
      try {
        stat = await fs.promises.lstat(current);
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
      }
      if (!stat) {
        if (!create) return null;
        await fs.promises.mkdir(current, { recursive: true, mode: 0o700 });
        await fs.promises.chmod(current, 0o700).catch(() => undefined);
        stat = await fs.promises.lstat(current);
      }
      if (stat.isSymbolicLink() || !stat.isDirectory()) {
        throw outside(`non-directory or symbolic link at ${segment}`);
      }
      if (segment === workspaceId) paDir = current;
      if (segment === 'line') lineDir = current;
      if (segment === 'nodes') nodesDir = current;
    }
    return { paDir, lineDir, nodesDir };
  }

  private async readTextNoFollow(filePath: string): Promise<string> {
    const stat = await fs.promises.lstat(filePath);
    if (stat.isSymbolicLink() || !stat.isFile()) {
      throw outside(`refused symbolic link or non-file: ${path.basename(filePath)}`);
    }
    const handle = await fs.promises.open(
      filePath,
      fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW
    );
    try {
      return await handle.readFile({ encoding: 'utf8' });
    } finally {
      await handle.close();
    }
  }

  private async writeImmutableFile(targetPath: string, content: string): Promise<void> {
    const existing = await fs.promises.lstat(targetPath).catch((error: NodeJS.ErrnoException) => {
      if (error.code === 'ENOENT') return null;
      throw error;
    });
    if (existing) {
      if (existing.isSymbolicLink()) {
        throw outside(`refused symbolic link at ${path.basename(targetPath)}`);
      }
      throw new Error(`PA_LINE_NODE_EXISTS:${path.basename(targetPath)} already exists`);
    }
    const tmpPath = `${targetPath}.${process.pid}.${crypto.randomUUID()}.tmp`;
    try {
      await fs.promises.writeFile(tmpPath, content, { encoding: 'utf8', mode: 0o600, flag: 'wx' });
      await fs.promises.chmod(tmpPath, 0o600).catch(() => undefined);
      try {
        await fs.promises.link(tmpPath, targetPath);
      } catch (error) {
        const code = (error as NodeJS.ErrnoException).code;
        if (code === 'EEXIST') {
          throw new Error(`PA_LINE_NODE_EXISTS:${path.basename(targetPath)} already exists`);
        }
        if (code === 'EPERM' || code === 'ENOSYS' || code === 'EXDEV') {
          const check = await fs.promises.lstat(targetPath).catch(() => null);
          if (check) {
            throw new Error(`PA_LINE_NODE_EXISTS:${path.basename(targetPath)} already exists`);
          }
          await fs.promises.rename(tmpPath, targetPath);
          return;
        }
        throw error;
      }
    } finally {
      await fs.promises.rm(tmpPath, { force: true }).catch(() => undefined);
    }
  }

  private async writeAtomicReplace(targetPath: string, content: string): Promise<void> {
    const existing = await fs.promises.lstat(targetPath).catch((error: NodeJS.ErrnoException) => {
      if (error.code === 'ENOENT') return null;
      throw error;
    });
    if (existing && (existing.isSymbolicLink() || !existing.isFile())) {
      throw outside(`refused symbolic link or non-file at ${path.basename(targetPath)}`);
    }
    const tmpPath = `${targetPath}.${process.pid}.${crypto.randomUUID()}.tmp`;
    try {
      await fs.promises.writeFile(tmpPath, content, { encoding: 'utf8', mode: 0o600, flag: 'wx' });
      await fs.promises.chmod(tmpPath, 0o600).catch(() => undefined);
      await fs.promises.rename(tmpPath, targetPath);
    } finally {
      await fs.promises.rm(tmpPath, { force: true }).catch(() => undefined);
    }
  }

  async readTree(workspaceId: string): Promise<PaLineTree> {
    const dirs = await this.resolveSafeDirs(workspaceId, false);
    if (!dirs) return buildBoardLineTree([], []);
    const { lineDir, nodesDir } = dirs;
    const entries = await fs.promises.readdir(nodesDir, { withFileTypes: true });
    const nodes: PaLineNode[] = [];
    for (const entry of entries) {
      if (!entry.name.endsWith('.json')) continue;
      if (entry.isSymbolicLink() || !entry.isFile()) {
        this.logger?.warn(`[pa-line] Skipping non-file or symlink in nodes/: ${entry.name}`);
        continue;
      }
      const nodeId = entry.name.slice(0, -'.json'.length);
      if (!isValidBoardLineNodeId(nodeId)) {
        this.logger?.warn(`[pa-line] Skipping invalid node filename: ${entry.name}`);
        continue;
      }
      const jsonPath = path.join(nodesDir, entry.name);
      const mdPath = path.join(nodesDir, `${nodeId}.md`);
      try {
        const rawJson = await this.readTextNoFollow(jsonPath);
        const parsed = BoardLineNodeMetaSchema.safeParse(JSON.parse(rawJson));
        if (!parsed.success || parsed.data.id !== nodeId) {
          this.logger?.warn(`[pa-line] Skipping invalid node metadata ${entry.name}`);
          continue;
        }
        const summary = (await this.readTextNoFollow(mdPath)).trim();
        nodes.push({ meta: parsed.data, summary } as PaLineNode);
      } catch (error) {
        this.logger?.warn(
          `[pa-line] Skipping unreadable node ${entry.name}: ${error instanceof Error ? error.message : String(error)}`
        );
      }
    }

    let rawPins: string[] = [];
    const pinsPath = path.join(lineDir, 'pins.json');
    try {
      const raw = await this.readTextNoFollow(pinsPath);
      const parsed = PaLinePinsFileSchema.safeParse(JSON.parse(raw));
      if (parsed.success) rawPins = parsed.data.pins;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
        this.logger?.warn(
          `[pa-line] Ignoring unreadable pins.json: ${error instanceof Error ? error.message : String(error)}`
        );
      }
    }
    return buildBoardLineTree(nodes, rawPins);
  }

  appendSegment(workspaceId: string, input: AppendSegmentInput): Promise<PaLineSegmentNode> {
    return this.enqueue(workspaceId, async () => {
      const dirs = (await this.resolveSafeDirs(workspaceId, true))!;
      const tree = await this.readTree(workspaceId);
      const id = this.allocateNodeId('segment', input.id, tree);
      const meta: BoardLineSegmentMeta = BoardLineSegmentMetaSchema.parse({
        v: BOARD_LINE_SCHEMA_VERSION,
        id,
        kind: 'segment',
        seq: tree.maxSeq + 1,
        level: 0,
        coversFrom: input.coversFrom,
        coversTo: input.coversTo,
        title: normalizeBoardLineTitle(input.title),
        tags: normalizeBoardLineTags(input.tags),
        ...(input.model ? { model: input.model } : {}),
        ...(input.agentType ? { agentType: input.agentType } : {}),
        summaryQuality: input.summaryQuality,
        createdAt: input.createdAt ?? new Date().toISOString(),
        turnRange: input.turnRange,
        outcome: input.outcome,
        ...(input.tokensBefore !== undefined ? { tokensBefore: input.tokensBefore } : {}),
        ...(input.maintenanceRunId ? { maintenanceRunId: input.maintenanceRunId } : {}),
      });
      const summary = input.summary.trim() || meta.title;
      await this.writeNodePair(dirs.nodesDir, meta, summary);
      return { meta, summary };
    });
  }

  appendFold(workspaceId: string, input: AppendFoldInput): Promise<PaLineFoldNode> {
    return this.enqueue(workspaceId, async () => {
      const dirs = (await this.resolveSafeDirs(workspaceId, true))!;
      const tree = await this.readTree(workspaceId);
      const uniqueCovers: string[] = [];
      const seen = new Set<string>();
      for (const childId of input.covers) {
        if (!isValidBoardLineNodeId(childId)) {
          throw new Error(`PA_LINE_INVALID_NODE_ID:${childId}`);
        }
        if (seen.has(childId)) continue;
        seen.add(childId);
        uniqueCovers.push(childId);
      }
      if (uniqueCovers.length < 2) {
        throw new Error('PA_LINE_INVALID_FOLD:a fold must cover at least 2 nodes');
      }
      const children: PaLineNode[] = [];
      const pinnedSet = new Set(tree.pins);
      for (const childId of uniqueCovers) {
        const child = tree.byId.get(childId);
        if (!child) throw new Error(`PA_LINE_NODE_NOT_FOUND:${childId}`);
        if (pinnedSet.has(childId)) {
          throw new FoldCandidateChanged(`PA_LINE_FOLD_PINNED_CONFLICT:${childId}`);
        }
        if (tree.coveredBy.has(childId)) {
          throw new FoldCandidateChanged(`PA_LINE_FOLD_ALREADY_COVERED:${childId}`);
        }
        children.push(child);
      }
      const level = Math.max(...children.map((c) => c.meta.level)) + 1;
      const coversFrom = children.map((c) => c.meta.coversFrom).sort(compareIsoAsc)[0]!;
      const coversTo = children
        .map((c) => c.meta.coversTo)
        .sort(compareIsoAsc)
        .at(-1)!;
      let coveredTurns = 0;
      let coveredSegments = 0;
      for (const child of children) {
        if (child.meta.kind === 'segment') {
          coveredTurns += child.meta.turnRange.turnCount;
          coveredSegments += 1;
        } else {
          coveredTurns += child.meta.coveredTurns;
          coveredSegments += child.meta.coveredSegments;
        }
      }
      const id = this.allocateNodeId('fold', input.id, tree);
      const meta: BoardLineFoldMeta = BoardLineFoldMetaSchema.parse({
        v: BOARD_LINE_SCHEMA_VERSION,
        id,
        kind: 'fold',
        seq: tree.maxSeq + 1,
        level,
        coversFrom,
        coversTo,
        title: normalizeBoardLineTitle(input.title, 'Folded history'),
        tags: normalizeBoardLineTags(input.tags),
        ...(input.model ? { model: input.model } : {}),
        ...(input.agentType ? { agentType: input.agentType } : {}),
        summaryQuality: input.summaryQuality ?? 'written',
        createdAt: input.createdAt ?? new Date().toISOString(),
        covers: uniqueCovers,
        coveredTurns,
        coveredSegments,
      });
      const summary = input.summary.trim() || meta.title;
      await this.writeNodePair(dirs.nodesDir, meta, summary);
      return { meta, summary };
    });
  }

  /**
   * Automatically fold uncovered, unpinned nodes whenever a level reaches
   * `FOLD_TRIGGER_COUNT` (8), merging the oldest `FOLD_BATCH_SIZE` (5) into
   * `level + 1`. Supports deterministic multi-level folding.
   */
  async autoFoldIfNeeded(
    workspaceId: string,
    summarize?: (
      candidates: readonly PaLineNode[],
      level: number,
      targetLevel: number
    ) => Promise<{
      title: string;
      tags?: string[];
      summary: string;
      summaryQuality?: 'written' | 'fallback';
    } | null>
  ): Promise<PaLineFoldNode[]> {
    const created: PaLineFoldNode[] = [];
    for (let guard = 0; guard < 16; guard++) {
      const tree = await this.readTree(workspaceId);
      const candidates = findFoldCandidates(tree);
      if (!candidates) break;
      let written;
      try {
        written = await summarize?.(candidates.nodes, candidates.level, candidates.targetLevel);
      } catch {
        this.logger?.warn('[pa-line] Fold summarizer failed, using child excerpts');
      }
      const summaryResult = written ?? buildMechanicalFoldSummary(candidates.nodes);
      try {
        const fold = await this.appendFold(workspaceId, {
          covers: candidates.nodes.map((node) => node.meta.id),
          title: summaryResult.title,
          tags: summaryResult.tags,
          summary: summaryResult.summary,
          summaryQuality: summaryResult.summaryQuality ?? 'fallback',
        });
        created.push(fold);
      } catch (error) {
        if (!(error instanceof FoldCandidateChanged)) throw error;
        // A pin changed while the model ran. Re-select children from the next tree snapshot.
      }
    }
    return created;
  }

  setPinned(
    workspaceId: string,
    nodeId: string,
    pinned: boolean
  ): Promise<{ nodeId: string; pinned: boolean; pins: string[] }> {
    return this.enqueue(workspaceId, async () => {
      if (!isValidBoardLineNodeId(nodeId)) {
        throw new Error(`PA_LINE_INVALID_NODE_ID:Invalid nodeId "${nodeId}"`);
      }
      const tree = await this.readTree(workspaceId);
      if (!tree.byId.has(nodeId)) {
        throw new Error(`PA_LINE_NODE_NOT_FOUND:Node "${nodeId}" does not exist`);
      }
      const nextPins = [...tree.pins];
      const existingIndex = nextPins.indexOf(nodeId);
      if (pinned) {
        if (existingIndex === -1) {
          if (nextPins.length >= BOARD_LINE_MAX_PINS) {
            throw new Error(
              `PA_LINE_PIN_LIMIT:Maximum of ${BOARD_LINE_MAX_PINS} pinned nodes reached (${nextPins.join(', ')}).`
            );
          }
          nextPins.push(nodeId);
        }
      } else if (existingIndex !== -1) {
        nextPins.splice(existingIndex, 1);
      }
      const dirs = (await this.resolveSafeDirs(workspaceId, true))!;
      const pinsPath = path.join(dirs.lineDir, 'pins.json');
      await this.writeAtomicReplace(
        pinsPath,
        `${JSON.stringify({ v: BOARD_LINE_SCHEMA_VERSION, pins: nextPins }, null, 2)}\n`
      );
      return { nodeId, pinned, pins: nextPins };
    });
  }

  async readState(workspaceId: string): Promise<PaLineState> {
    const dirs = await this.resolveSafeDirs(workspaceId, false);
    if (!dirs) {
      return {
        v: BOARD_LINE_SCHEMA_VERSION,
        lastDeliveredWatermarkMs: 0,
        updatedAt: new Date(0).toISOString(),
      };
    }
    const statePath = path.join(dirs.lineDir, 'state.json');
    try {
      const raw = await this.readTextNoFollow(statePath);
      const parsed = PaLineStateSchema.safeParse(JSON.parse(raw));
      if (parsed.success) return parsed.data;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
        this.logger?.warn(
          `[pa-line] Ignoring unreadable state.json: ${error instanceof Error ? error.message : String(error)}`
        );
      }
    }
    return {
      v: BOARD_LINE_SCHEMA_VERSION,
      lastDeliveredWatermarkMs: 0,
      updatedAt: new Date(0).toISOString(),
    };
  }

  writeState(
    workspaceId: string,
    patch: Partial<
      Pick<
        PaLineState,
        'lastDeliveredWatermarkMs' | 'lastDeliveredWatermarkSessionId' | 'activeSegmentAfterTurnId'
      >
    >,
    nowIso: string = new Date().toISOString()
  ): Promise<PaLineState> {
    return this.enqueue(workspaceId, async () => {
      const dirs = (await this.resolveSafeDirs(workspaceId, true))!;
      const prev = await this.readState(workspaceId);
      let nextWatermarkMs = prev.lastDeliveredWatermarkMs;
      let nextWatermarkSessionId = prev.lastDeliveredWatermarkSessionId;
      if (patch.lastDeliveredWatermarkMs !== undefined) {
        if (patch.lastDeliveredWatermarkMs > prev.lastDeliveredWatermarkMs) {
          nextWatermarkMs = patch.lastDeliveredWatermarkMs;
          nextWatermarkSessionId = patch.lastDeliveredWatermarkSessionId;
        } else if (patch.lastDeliveredWatermarkMs === prev.lastDeliveredWatermarkMs) {
          const candidateId = patch.lastDeliveredWatermarkSessionId;
          if (
            candidateId &&
            (!prev.lastDeliveredWatermarkSessionId ||
              candidateId > prev.lastDeliveredWatermarkSessionId)
          ) {
            nextWatermarkSessionId = candidateId;
          }
        }
      }
      const next: PaLineState = PaLineStateSchema.parse({
        v: BOARD_LINE_SCHEMA_VERSION,
        lastDeliveredWatermarkMs: nextWatermarkMs,
        ...(nextWatermarkSessionId
          ? { lastDeliveredWatermarkSessionId: nextWatermarkSessionId }
          : {}),
        ...(patch.activeSegmentAfterTurnId !== undefined
          ? { activeSegmentAfterTurnId: patch.activeSegmentAfterTurnId }
          : prev.activeSegmentAfterTurnId
            ? { activeSegmentAfterTurnId: prev.activeSegmentAfterTurnId }
            : {}),
        updatedAt: nowIso,
      });
      await this.writeAtomicReplace(
        path.join(dirs.lineDir, 'state.json'),
        `${JSON.stringify(next, null, 2)}\n`
      );
      return next;
    });
  }

  async readReleasedBatches(workspaceId: string): Promise<PaReleasedBatch[]> {
    const dirs = await this.resolveSafeDirs(workspaceId, false);
    if (!dirs) return [];
    const batchPath = path.join(dirs.paDir, 'released-batches.json');
    try {
      const raw = await this.readTextNoFollow(batchPath);
      const parsed = PaReleasedBatchesFileSchema.safeParse(JSON.parse(raw));
      return parsed.success ? parsed.data.batches : [];
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
        this.logger?.warn(
          `[pa-line] Ignoring unreadable released-batches.json: ${error instanceof Error ? error.message : String(error)}`
        );
      }
      return [];
    }
  }

  writeReleasedBatches(workspaceId: string, batches: readonly PaReleasedBatch[]): Promise<void> {
    return this.enqueue(workspaceId, async () => {
      const dirs = (await this.resolveSafeDirs(workspaceId, true))!;
      const batchPath = path.join(dirs.paDir, 'released-batches.json');
      await this.writeAtomicReplace(
        batchPath,
        `${JSON.stringify({ v: BOARD_LINE_SCHEMA_VERSION, batches }, null, 2)}\n`
      );
    });
  }

  async readUnreadQueue(workspaceId: string): Promise<PaUnreadQueueItem[]> {
    const dirs = await this.resolveSafeDirs(workspaceId, false);
    if (!dirs) return [];
    const queuePath = path.join(dirs.paDir, 'unread-queue.json');
    const originsPath = path.join(dirs.paDir, 'unread-wake-origins.json');
    let parsedItems: PaUnreadQueueItem[] = [];
    try {
      const raw = await this.readTextNoFollow(queuePath);
      const parsed = PaUnreadQueueFileSchema.safeParse(JSON.parse(raw));
      if (!parsed.success) return [];
      parsedItems = parsed.data.items as PaUnreadQueueItem[];
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
        this.logger?.warn(
          `[pa-line] Ignoring unreadable unread-queue.json: ${error instanceof Error ? error.message : String(error)}`
        );
      }
      return [];
    }
    if (parsedItems.length === 0) return [];
    try {
      const rawOrigins = await this.readTextNoFollow(originsPath);
      const parsedOrigins = PaUnreadWakeOriginsFileSchema.safeParse(JSON.parse(rawOrigins));
      if (parsedOrigins.success) {
        const wakeIds = new Set(parsedOrigins.data.wakeTurnIds);
        const humanIds = new Set(parsedOrigins.data.humanTurnIds ?? []);
        const channels = parsedOrigins.data.paChannels ?? {};
        const tgIds = parsedOrigins.data.telegramTurnMsgIds ?? {};
        return parsedItems.map((item) => {
          const channel = channels[item.userTurnId];
          const tgMessageId = tgIds[item.userTurnId];
          const isNonHumanWake =
            item.isNonHumanWake !== undefined
              ? item.isNonHumanWake
              : wakeIds.has(item.userTurnId)
                ? true
                : humanIds.has(item.userTurnId)
                  ? false
                  : undefined;
          return {
            ...item,
            ...(isNonHumanWake !== undefined ? { isNonHumanWake } : {}),
            ...(channel ? { channel } : {}),
            ...(tgMessageId ? { tgMessageId } : {}),
          };
        });
      }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
        this.logger?.warn(
          `[pa-line] Ignoring unreadable unread-wake-origins.json: ${error instanceof Error ? error.message : String(error)}`
        );
      }
    }
    return parsedItems;
  }

  writeUnreadQueue(workspaceId: string, items: readonly PaUnreadQueueItem[]): Promise<void> {
    return this.enqueue(workspaceId, async () => {
      const dirs = (await this.resolveSafeDirs(workspaceId, true))!;
      const queuePath = path.join(dirs.paDir, 'unread-queue.json');
      const originsPath = path.join(dirs.paDir, 'unread-wake-origins.json');
      const wakeTurnIds: string[] = [];
      const humanTurnIds: string[] = [];
      const paChannels: Record<string, PaChannel> = {};
      const telegramTurnMsgIds: Record<string, string> = {};
      const v1Items = items.map((item) => {
        if (item.isNonHumanWake === true) {
          wakeTurnIds.push(item.userTurnId);
        } else if (item.isNonHumanWake === false) {
          humanTurnIds.push(item.userTurnId);
        }
        if (item.channel) paChannels[item.userTurnId] = item.channel;
        if (item.tgMessageId) telegramTurnMsgIds[item.userTurnId] = item.tgMessageId;
        const {
          isNonHumanWake: _strippedWake,
          channel: _strippedChannel,
          tgMessageId: _strippedTgId,
          ...v1Item
        } = item;
        return v1Item;
      });
      await this.writeAtomicReplace(
        queuePath,
        `${JSON.stringify({ v: BOARD_LINE_SCHEMA_VERSION, items: v1Items }, null, 2)}\n`
      );
      const hasChannels = Object.keys(paChannels).length > 0;
      const hasTgIds = Object.keys(telegramTurnMsgIds).length > 0;
      if (wakeTurnIds.length === 0 && humanTurnIds.length === 0 && !hasChannels && !hasTgIds) {
        await fs.promises.unlink(originsPath).catch((err: NodeJS.ErrnoException) => {
          if (err.code !== 'ENOENT') throw err;
        });
      } else {
        await this.writeAtomicReplace(
          originsPath,
          `${JSON.stringify(
            {
              v: BOARD_LINE_SCHEMA_VERSION,
              wakeTurnIds,
              humanTurnIds,
              ...(hasChannels ? { paChannels } : {}),
              ...(hasTgIds ? { telegramTurnMsgIds } : {}),
            },
            null,
            2
          )}\n`
        );
      }
    });
  }

  async readPendingReactions(workspaceId: string): Promise<PaPendingReactionsState> {
    const dirs = await this.resolveSafeDirs(workspaceId, false);
    if (!dirs) return { items: [], wakes: [] };
    const reactionsPath = path.join(dirs.lineDir, 'pending-reactions.json');
    try {
      const raw = await this.readTextNoFollow(reactionsPath);
      const parsed = PaPendingReactionsFileSchema.safeParse(JSON.parse(raw));
      if (parsed.success) {
        return {
          items: parsed.data.items,
          wakes: parsed.data.wakes,
        };
      }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
        this.logger?.warn(
          `[pa-line] Ignoring unreadable pending-reactions.json: ${error instanceof Error ? error.message : String(error)}`
        );
      }
    }
    return { items: [], wakes: [] };
  }

  writePendingReactions(
    workspaceId: string,
    state: {
      items: readonly PaPendingReaction[];
      wakes?: readonly PaPendingReactionWake[];
    }
  ): Promise<void> {
    const wakes = state.wakes ?? [];
    return this.enqueue(workspaceId, async () => {
      const isEmpty = state.items.length === 0 && wakes.length === 0;
      const dirs = await this.resolveSafeDirs(workspaceId, !isEmpty);
      if (!dirs) return;
      const reactionsPath = path.join(dirs.lineDir, 'pending-reactions.json');
      if (isEmpty) {
        await fs.promises.unlink(reactionsPath).catch((error: NodeJS.ErrnoException) => {
          if (error?.code !== 'ENOENT') throw error;
        });
        return;
      }
      await this.writeAtomicReplace(
        reactionsPath,
        `${JSON.stringify(
          {
            v: BOARD_LINE_SCHEMA_VERSION,
            items: state.items,
            wakes,
          },
          null,
          2
        )}\n`
      );
    });
  }

  /**
   * List every transferable file under `line/` with its relative path and absolute path,
   * used to sync the PA `line/` directory over LAN `files` when switching `hostMachineId`.
   */
  async listTransferableLineFiles(
    workspaceId: string
  ): Promise<Array<{ relativePath: string; absolutePath: string; sizeBytes: number }>> {
    const dirs = await this.resolveSafeDirs(workspaceId, false);
    if (!dirs) return [];
    const out: Array<{ relativePath: string; absolutePath: string; sizeBytes: number }> = [];
    for (const top of ['pins.json', 'state.json', 'pending-reactions.json'] as const) {
      const full = path.join(dirs.lineDir, top);
      const stat = await fs.promises.lstat(full).catch(() => null);
      if (stat && !stat.isSymbolicLink() && stat.isFile()) {
        out.push({ relativePath: top, absolutePath: full, sizeBytes: stat.size });
      }
    }
    const entries = await fs.promises
      .readdir(dirs.nodesDir, { withFileTypes: true })
      .catch(() => []);
    for (const entry of entries) {
      if (entry.isSymbolicLink() || !entry.isFile()) continue;
      const relativePath = `nodes/${entry.name}`;
      if (!isAllowedPaLineTransferPath(relativePath)) continue;
      const full = path.join(dirs.nodesDir, entry.name);
      const stat = await fs.promises.lstat(full).catch(() => null);
      if (stat && !stat.isSymbolicLink() && stat.isFile()) {
        out.push({ relativePath, absolutePath: full, sizeBytes: stat.size });
      }
    }
    out.sort((a, b) => a.relativePath.localeCompare(b.relativePath));
    return out;
  }

  /**
   * Resolve a safe destination path inside `<dataDir>/pa/<workspaceId>/line/` and
   * atomically place a synced file there (for host migration over LAN `files`).
   */
  importLineFile(workspaceId: string, relativePath: string, content: string): Promise<void> {
    if (!isAllowedPaLineTransferPath(relativePath)) {
      throw outside(`disallowed PA line transfer path: ${relativePath}`);
    }
    if (relativePath === 'pending-reactions.json') {
      let isEmpty = false;
      try {
        const parsed = PaPendingReactionsFileSchema.safeParse(JSON.parse(content));
        isEmpty =
          parsed.success && parsed.data.items.length === 0 && parsed.data.wakes.length === 0;
      } catch {
        isEmpty = false;
      }
      if (isEmpty) {
        return this.writePendingReactions(workspaceId, { items: [], wakes: [] });
      }
    }
    return this.enqueue(workspaceId, async () => {
      const dirs = (await this.resolveSafeDirs(workspaceId, true))!;
      const targetPath = relativePath.startsWith('nodes/')
        ? path.join(dirs.nodesDir, relativePath.slice('nodes/'.length))
        : path.join(dirs.lineDir, relativePath);
      await this.writeAtomicReplace(targetPath, content);
    });
  }

  private async readPaJsonOrFallback<T>(
    workspaceId: string,
    filename: string,
    schema: z.ZodType<T>,
    fallback: T
  ): Promise<T> {
    const dirs = await this.resolveSafeDirs(workspaceId, false);
    if (!dirs) return fallback;
    try {
      const parsed = schema.safeParse(
        JSON.parse(await this.readTextNoFollow(path.join(dirs.paDir, filename)))
      );
      return parsed.success ? parsed.data : fallback;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
        const msg = error instanceof Error ? error.message : String(error);
        this.logger?.warn(
          `[pa-line] Ignoring unreadable ${filename}: ${redactTelegramBotToken(msg)}`
        );
      }
      return fallback;
    }
  }

  readTelegramSecret(workspaceId: string): Promise<PaTelegramSecret> {
    return this.readPaJsonOrFallback(workspaceId, 'telegram-secret.json', PaTelegramSecretSchema, {
      v: BOARD_LINE_SCHEMA_VERSION,
      enabled: false,
      botToken: null,
      allowedUserId: '',
      mirrorMode: 'tg_and_proactive',
    });
  }

  writeTelegramSecret(workspaceId: string, secret: PaTelegramSecret): Promise<PaTelegramSecret> {
    return this.enqueue(workspaceId, async () => {
      const dirs = (await this.resolveSafeDirs(workspaceId, true))!;
      const validated = PaTelegramSecretSchema.parse(secret);
      await this.writeAtomicReplace(
        path.join(dirs.paDir, 'telegram-secret.json'),
        `${JSON.stringify(validated, null, 2)}\n`
      );
      return validated;
    });
  }

  readTelegramState(workspaceId: string): Promise<PaTelegramState> {
    return this.readPaJsonOrFallback(workspaceId, 'telegram-state.json', PaTelegramStateSchema, {
      v: BOARD_LINE_SCHEMA_VERSION,
      offset: '0',
      mappings: {},
    });
  }

  writeTelegramState(workspaceId: string, state: PaTelegramState): Promise<PaTelegramState> {
    return this.enqueue(workspaceId, async () => {
      const dirs = (await this.resolveSafeDirs(workspaceId, true))!;
      const parsed = PaTelegramStateSchema.parse(state);
      const mappings = Object.fromEntries(
        Object.entries(parsed.mappings).slice(-PA_TELEGRAM_MAX_MAPPINGS)
      );
      const next: PaTelegramState = { ...parsed, mappings };
      await this.writeAtomicReplace(
        path.join(dirs.paDir, 'telegram-state.json'),
        `${JSON.stringify(next, null, 2)}\n`
      );
      return next;
    });
  }

  private allocateNodeId(
    kind: 'segment' | 'fold',
    explicitId: string | undefined,
    tree: PaLineTree
  ): string {
    const pattern = kind === 'segment' ? SEGMENT_NODE_ID_RE : FOLD_NODE_ID_RE;
    if (explicitId !== undefined) {
      if (!pattern.test(explicitId)) {
        throw new Error(`PA_LINE_INVALID_NODE_ID:Invalid ${kind} nodeId "${explicitId}"`);
      }
      if (tree.byId.has(explicitId)) {
        throw new Error(`PA_LINE_NODE_EXISTS:Node "${explicitId}" already exists`);
      }
      return explicitId;
    }
    for (let attempt = 0; attempt < 32; attempt++) {
      const candidate = generateBoardLineNodeId(kind);
      if (!tree.byId.has(candidate)) return candidate;
    }
    throw new Error('PA_LINE_ID_EXHAUSTED:Could not allocate a unique node id');
  }

  private async writeNodePair(
    nodesDir: string,
    meta: BoardLineNodeMeta,
    summary: string
  ): Promise<void> {
    const mdPath = path.join(nodesDir, `${meta.id}.md`);
    const jsonPath = path.join(nodesDir, `${meta.id}.json`);
    await this.writeImmutableFile(mdPath, `${summary}\n`);
    try {
      await this.writeImmutableFile(jsonPath, `${JSON.stringify(meta, null, 2)}\n`);
    } catch (error) {
      await fs.promises.rm(mdPath, { force: true }).catch(() => undefined);
      throw error;
    }
  }
}

export function buildMechanicalFoldSummary(nodes: readonly PaLineNode[]): {
  title: string;
  tags: string[];
  summary: string;
  summaryQuality: 'fallback';
} {
  const first = nodes[0];
  const last = nodes.at(-1);
  const title = normalizeBoardLineTitle(
    first && last && first.meta.title !== last.meta.title
      ? `${first.meta.title} — ${last.meta.title}`
      : (first?.meta.title ?? 'Folded history'),
    'Folded history'
  );
  const tags = normalizeBoardLineTags(nodes.flatMap((n) => n.meta.tags));
  const bullets = nodes.map((n) => {
    const oneLine = n.summary.replace(/\s+/g, ' ').trim().slice(0, 280);
    return `- [${n.meta.id}] ${n.meta.title}: ${oneLine}`;
  });
  return {
    title,
    tags,
    summary: bullets.join('\n'),
    summaryQuality: 'fallback',
  };
}

const sharedPaLineStores = new Map<string, PaLineStore>();

export function getSharedPaLineStore(
  dataDir: () => string,
  logger?: Pick<Logger, 'warn'>
): PaLineStore {
  const root = path.resolve(dataDir());
  let store = sharedPaLineStores.get(root);
  if (!store) {
    store = new PaLineStore(() => root, logger);
    sharedPaLineStores.set(root, store);
  }
  return store;
}
