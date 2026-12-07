import { z } from 'zod';
import type { AgentConfigId, MachineId, SessionId } from './ids';
import type { MessageContent } from './ai';
import type { MachineMeta, SessionHistoryInput, SessionMeta } from './schema';
import { isCodexEnvelope, toolArguments, type ToolCallLike } from './lody-agent-tool-names';

/** Fixed display title for the workspace's singleton Hebi8 PA session. */
export const HEBI8_PA_TITLE = 'Hebi8' as const;

export const HEBI8_PA_DEFAULT_HOLD_MS = 1_800;
export const HEBI8_PA_MIN_HOLD_MS = 0;
export const HEBI8_PA_MAX_HOLD_MS = 10_000;

export const PA_LEGACY_BOARDS_MODES = ['readonly', 'hidden', 'active'] as const;
export type PaLegacyBoardsMode = (typeof PA_LEGACY_BOARDS_MODES)[number];
export const PaLegacyBoardsModeSchema = z.enum(PA_LEGACY_BOARDS_MODES);

/**
 * Workspace-wide singleton PA setting persisted under `WorkspaceFlock` key
 * `['setting', 'hebi8Pa']`. Clients that predate this key return `undefined`
 * from `parseWorkspaceFlockKey` and ignore it safely.
 */
export const WorkspaceHebi8PaSettingSchema = z
  .object({
    v: z.literal(1),
    paSessionId: z.string().trim().min(1).max(256),
    hostMachineId: z.string().trim().min(1).max(256),
    legacyBoardsMode: PaLegacyBoardsModeSchema,
    holdMs: z
      .number()
      .int()
      .min(HEBI8_PA_MIN_HOLD_MS)
      .max(HEBI8_PA_MAX_HOLD_MS)
      .default(HEBI8_PA_DEFAULT_HOLD_MS),
  })
  .strict();

export type WorkspaceHebi8PaSetting = {
  v: 1;
  paSessionId: SessionId;
  hostMachineId: MachineId;
  legacyBoardsMode: PaLegacyBoardsMode;
  holdMs: number;
};

export function normalizeWorkspaceHebi8PaSetting(value: unknown): WorkspaceHebi8PaSetting | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  const rawHoldMs = record['holdMs'];
  const holdMs =
    typeof rawHoldMs === 'number' && Number.isFinite(rawHoldMs)
      ? Math.max(HEBI8_PA_MIN_HOLD_MS, Math.min(HEBI8_PA_MAX_HOLD_MS, Math.round(rawHoldMs)))
      : HEBI8_PA_DEFAULT_HOLD_MS;
  const parsed = WorkspaceHebi8PaSettingSchema.safeParse({
    v: record['v'],
    paSessionId: record['paSessionId'],
    hostMachineId: record['hostMachineId'],
    legacyBoardsMode: record['legacyBoardsMode'] ?? 'readonly',
    holdMs,
  });
  if (!parsed.success) return null;
  return {
    v: 1,
    paSessionId: parsed.data.paSessionId as SessionId,
    hostMachineId: parsed.data.hostMachineId as MachineId,
    legacyBoardsMode: parsed.data.legacyBoardsMode,
    holdMs: parsed.data.holdMs,
  };
}

/** Whether `session` (or a `sessionId`) is the workspace's singleton Hebi8 PA session. */
export function isPaSession(
  sessionOrId: Pick<SessionMeta, 'id'> | SessionId | string | null | undefined,
  setting: Pick<WorkspaceHebi8PaSetting, 'paSessionId'> | null | undefined
): boolean {
  if (!setting?.paSessionId || !sessionOrId) return false;
  const id = typeof sessionOrId === 'string' ? sessionOrId : sessionOrId.id;
  return id === setting.paSessionId;
}

/**
 * Whether a machine can host the workspace PA.
 * Excludes `--no-agent` hub-only machines (a machine that hosts the LAN hub
 * without running any agent runtimes or agent configs).
 */
export function isEligiblePaHostMachine(
  machine: Pick<MachineMeta, 'id' | 'lanHubRole' | 'lanAgents' | 'protocolCapabilities'> | undefined,
  agentConfigCount?: number
): boolean {
  if (!machine) return false;
  const hasExplicitAgentConfigs = agentConfigCount !== undefined && agentConfigCount > 0;
  const hasLanAgents = Array.isArray(machine.lanAgents) && machine.lanAgents.length > 0;
  if (machine.lanHubRole?.hosting && !hasLanAgents && !hasExplicitAgentConfigs) {
    if (agentConfigCount === 0 || !machine.protocolCapabilities) {
      return false;
    }
  }
  return true;
}

/** Delivery lifecycle for human messages sent into the PA conversation. */
export const PA_DELIVERY_STATES = ['holding', 'queued_mid_round', 'delivered'] as const;
export type PaDeliveryState = (typeof PA_DELIVERY_STATES)[number];
export const PaDeliveryStateSchema = z.enum(PA_DELIVERY_STATES);

/** Structured reply/quote target attached to a human PA message. */
export const PaReplyToSchema = z
  .object({
    targetId: z.string().trim().min(1).max(256),
    from: z.enum(['pa', 'user', 'session_card']),
    linkedSessionId: z.string().trim().min(1).max(256).optional(),
    quote: z.string().max(1_000),
  })
  .strict();
export type PaReplyTo = z.infer<typeof PaReplyToSchema>;

/** Structured outbound payload stored in `_meta.lody.paSay` on `lody_pa_say` tool calls. */
export const PaSayPayloadSchema = z
  .object({
    spokeId: z.string().trim().min(1).max(128),
    parts: z.array(z.string().max(64 * 1024)).max(32),
    replyTo: z.string().trim().min(1).max(256).optional(),
    react: z.string().trim().min(1).max(32).optional(),
    end: z.boolean().optional(),
  })
  .strict();
export type PaSayPayload = z.infer<typeof PaSayPayloadSchema>;

/** MCP tool names exclusively advertised to the workspace PA session. */
export const LODY_PA_TOOL_NAMES = {
  say: 'lody_pa_say',
  read: 'lody_pa_read',
  lineExpand: 'lody_pa_line_expand',
  linePin: 'lody_pa_line_pin',
} as const;

export const LODY_PA_TOOL_NAME_LIST = [
  LODY_PA_TOOL_NAMES.say,
  LODY_PA_TOOL_NAMES.read,
  LODY_PA_TOOL_NAMES.lineExpand,
  LODY_PA_TOOL_NAMES.linePin,
] as const;

const PA_TOOL_SEPARATORS = /__|[./:]\s*|\s+/;

function splitPaToolName(name: string): { server: string | null; tool: string } | null {
  const parts = name
    .trim()
    .split(PA_TOOL_SEPARATORS)
    .filter((part) => part.length > 0);
  const tool = parts.at(-1);
  if (!tool || parts.length > 4) return null;
  const server = parts.length >= 2 ? (parts.at(-2) ?? null) : null;
  return { server, tool };
}

function paToolNameCandidates(
  toolCall: ToolCallLike
): Array<{ server: string | null; tool: string }> {
  const raw = toolCall.rawInput;
  if (isCodexEnvelope(raw)) return [{ server: raw.server, tool: raw.tool }];
  const candidates: Array<{ server: string | null; tool: string }> = [];
  for (const name of [toolCall.toolName, toolCall.title]) {
    if (typeof name !== 'string') continue;
    const split = splitPaToolName(name);
    if (!split) continue;
    if (name === toolCall.toolName && split.server !== null) return [split];
    candidates.push(split);
  }
  return candidates;
}

export function matchPaToolCall(
  toolCall: ToolCallLike
): 'say' | 'read' | 'lineExpand' | 'linePin' | null {
  for (const { server, tool } of paToolNameCandidates(toolCall)) {
    const lodyServer = server === null || server === 'lody';
    if (!lodyServer) continue;
    if (tool === LODY_PA_TOOL_NAMES.say) return 'say';
    if (tool === LODY_PA_TOOL_NAMES.read) return 'read';
    if (tool === LODY_PA_TOOL_NAMES.lineExpand) return 'lineExpand';
    if (tool === LODY_PA_TOOL_NAMES.linePin) return 'linePin';
  }
  return null;
}

export function isPaSayToolCall(toolCall: ToolCallLike): boolean {
  return matchPaToolCall(toolCall) === 'say';
}

export function isPaReadToolCall(toolCall: ToolCallLike): boolean {
  return matchPaToolCall(toolCall) === 'read';
}

const asRecord = (value: unknown): Record<string, unknown> | undefined =>
  value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;

/** Parse a `PaSayPayload` from a `_meta.lody.paSay` dictionary, if valid. */
export function parsePaSayFromMeta(meta: unknown): PaSayPayload | null {
  const record = asRecord(meta);
  const lody = asRecord(record?.lody);
  const candidate = lody?.paSay;
  if (!candidate) return null;
  const parsed = PaSayPayloadSchema.safeParse(candidate);
  return parsed.success ? parsed.data : null;
}

/**
 * Try to parse a `PaSayPayload` from a tool call's `_meta.lody.paSay`, or
 * reconstruct it from a `lody_pa_say` tool call's `rawOutput` / `content` JSON / `rawInput`
 * when an ACP adapter did not forward `_meta`.
 */
export function extractPaSayFromToolCall(
  toolCall: Pick<
    Extract<MessageContent, { type: 'tool_call' }>,
    'toolCallId' | 'title' | 'toolName' | 'rawInput' | 'rawOutput' | 'content' | '_meta' | 'status'
  >
): PaSayPayload | null {
  const fromMeta = parsePaSayFromMeta(toolCall._meta);
  if (fromMeta) return fromMeta;
  if (!isPaSayToolCall(toolCall)) return null;

  const rawOut = asRecord(toolCall.rawOutput);
  if (rawOut) {
    const parsedOut = PaSayPayloadSchema.safeParse(rawOut.paSay ?? rawOut);
    if (parsedOut.success) return parsedOut.data;
  }
  for (const block of toolCall.content ?? []) {
    if (block.type === 'content' && block.content.type === 'text') {
      const text = block.content.text.trim();
      if (text.startsWith('{')) {
        try {
          const decoded = asRecord(JSON.parse(text));
          const parsed = PaSayPayloadSchema.safeParse(decoded?.paSay ?? decoded);
          if (parsed.success) return parsed.data;
        } catch {
          continue;
        }
      }
    }
  }

  const args = asRecord(toolArguments(toolCall));
  if (!args) return null;
  const parts = Array.isArray(args.parts)
    ? args.parts.filter((p): p is string => typeof p === 'string' && p.trim().length > 0)
    : [];
  const replyTo = typeof args.replyTo === 'string' && args.replyTo.trim() ? args.replyTo.trim() : undefined;
  const react = typeof args.react === 'string' && args.react.trim() ? args.react.trim() : undefined;
  const end = args.end === true ? true : undefined;
  if (parts.length === 0 && !react && !end) return null;
  return {
    spokeId: `say_${toolCall.toolCallId.slice(-8) || 'fallback'}`,
    parts,
    ...(replyTo ? { replyTo } : {}),
    ...(react ? { react } : {}),
    ...(end ? { end } : {}),
  };
}

/**
 * Extract all `PaSayPayload` objects emitted during an assistant turn (in order).
 */
export function extractPaSaysFromHistoryItems(
  items: readonly MessageContent[] | undefined
): PaSayPayload[] {
  if (!items || items.length === 0) return [];
  const out: PaSayPayload[] = [];
  for (const item of items) {
    if (item.type !== 'tool_call') continue;
    if (item.status === 'failed') continue;
    const payload = extractPaSayFromToolCall(item);
    if (payload) out.push(payload);
  }
  return out;
}

/**
 * Extract the visible human-facing text of a PA assistant turn:
 * prefers `lody_pa_say` `parts` when at least one `lody_pa_say` was emitted;
 * falls back to visible `text` items when zero `lody_pa_say` calls occurred.
 */
export function extractPaVisibleAssistantText(
  items: readonly MessageContent[] | undefined
): string {
  if (!items || items.length === 0) return '';
  const says = extractPaSaysFromHistoryItems(items);
  if (says.length > 0) {
    return says
      .flatMap((say) => say.parts)
      .map((part) => part.trim())
      .filter((part) => part.length > 0)
      .join('\n\n')
      .trim();
  }
  return items
    .flatMap((item) =>
      item.type === 'text' && item.text.trim().length > 0 ? [item.text.trim()] : []
    )
    .join('\n\n')
    .trim();
}

export const PA_FOLD_TURN_PREFIX = 'pa-fold:';

export type PaFoldStep = 'seal' | 'fold' | 'renew';

export const paFoldTurnId = (runId: string): string => `${PA_FOLD_TURN_PREFIX}${runId}`;

export const paFoldStepId = (runId: string, step: PaFoldStep): string =>
  `${PA_FOLD_TURN_PREFIX}${runId}:${step}`;

export const isPaFoldTurnId = (id: string | undefined): boolean =>
  id !== undefined && id.startsWith(PA_FOLD_TURN_PREFIX);

export function paFoldStepOfTurnId(id: string | undefined): PaFoldStep | undefined {
  if (!id || !id.startsWith(PA_FOLD_TURN_PREFIX)) return undefined;
  const suffixIndex = id.lastIndexOf(':');
  if (suffixIndex <= PA_FOLD_TURN_PREFIX.length) return undefined;
  const step = id.slice(suffixIndex + 1);
  return step === 'seal' || step === 'fold' || step === 'renew' ? step : undefined;
}

export const isPaFoldEntry = (
  entry: Pick<SessionHistoryInput, 'role' | 'userTurnId'>
): boolean => entry.role === 'assistant' && isPaFoldTurnId(entry.userTurnId);

export const isPaFoldRenewEntry = (
  entry: Pick<SessionHistoryInput, 'role' | 'userTurnId'>
): boolean => entry.role === 'assistant' && paFoldStepOfTurnId(entry.userTurnId) === 'renew';

export const PaFoldRolloverNoticeMetaSchema = z
  .object({
    kind: z.literal('pa_fold_rollover'),
    trigger: z.enum(['manual', 'auto']),
    status: z.enum(['running', 'done', 'failed', 'interrupted']),
    nodeId: z.string().min(1).max(64).optional(),
    foldId: z.string().min(1).max(64).optional(),
    foldedCount: z.number().int().min(2).optional(),
    usedBefore: z.number().nonnegative().optional(),
    usedAfter: z.number().nonnegative().optional(),
    reason: z.string().max(200).optional(),
  })
  .strict();
export type PaFoldRolloverNoticeMeta = z.infer<typeof PaFoldRolloverNoticeMetaSchema>;

export function paFoldRolloverTurn(
  runId: string,
  meta: PaFoldRolloverNoticeMeta,
  timestamp: string
): SessionHistoryInput {
  return {
    id: paFoldTurnId(runId),
    role: 'system',
    timestamp,
    ...(meta.status === 'done' ? { finished: true } : {}),
    fileDiff: [],
    items: [{ type: 'system_notice', name: 'pa_fold_rollover', meta }],
  };
}

export function readPaFoldRolloverNotice(
  turn: Pick<SessionHistoryInput, 'id' | 'role' | 'items'>
): PaFoldRolloverNoticeMeta | undefined {
  if (turn.role !== 'system' || !isPaFoldTurnId(turn.id)) return undefined;
  const notice = turn.items?.find(
    (item) => item.type === 'system_notice' && item.name === 'pa_fold_rollover'
  );
  const parsed = PaFoldRolloverNoticeMetaSchema.safeParse(
    notice?.type === 'system_notice' ? notice.meta : undefined
  );
  return parsed.success ? parsed.data : undefined;
}

export const PaLineTreeNodeSchema = z.discriminatedUnion('kind', [
  z
    .object({
      id: z.string().min(1).max(64),
      kind: z.literal('segment'),
      seq: z.number().int().positive(),
      level: z.literal(0),
      coversFrom: z.string().min(1),
      coversTo: z.string().min(1),
      title: z.string().min(1),
      tags: z.array(z.string()),
      summary: z.string(),
      summaryQuality: z.enum(['written', 'fallback']),
      turnCount: z.number().int().nonnegative(),
      pinned: z.boolean(),
      parentFoldId: z.string().min(1).max(64).optional(),
    })
    .strict(),
  z
    .object({
      id: z.string().min(1).max(64),
      kind: z.literal('fold'),
      seq: z.number().int().positive(),
      level: z.number().int().min(1),
      coversFrom: z.string().min(1),
      coversTo: z.string().min(1),
      title: z.string().min(1),
      tags: z.array(z.string()),
      summary: z.string(),
      summaryQuality: z.enum(['written', 'fallback']),
      covers: z.array(z.string().min(1).max(64)),
      coveredTurns: z.number().int().nonnegative(),
      coveredSegments: z.number().int().positive(),
      pinned: z.boolean(),
      parentFoldId: z.string().min(1).max(64).optional(),
    })
    .strict(),
]);
export type PaLineTreeNode = z.infer<typeof PaLineTreeNodeSchema>;

export const PaEnsureParamsSchema = z
  .object({
    hostMachineId: z.string().trim().min(1).max(256).optional(),
    agentConfigId: z.string().trim().min(1).max(256).optional(),
    modelId: z.string().trim().min(1).max(256).optional(),
    modeId: z.string().trim().min(1).max(128).optional(),
    legacyBoardsMode: PaLegacyBoardsModeSchema.optional(),
    holdMs: z
      .number()
      .int()
      .min(HEBI8_PA_MIN_HOLD_MS)
      .max(HEBI8_PA_MAX_HOLD_MS)
      .optional(),
  })
  .strict();
export type PaEnsureParams = z.infer<typeof PaEnsureParamsSchema>;

export const PaEnsureResultSchema = z
  .object({
    setting: WorkspaceHebi8PaSettingSchema,
    created: z.boolean(),
  })
  .strict();
export type PaEnsureResult = {
  setting: WorkspaceHebi8PaSetting;
  created: boolean;
};

export const PaLineTreeParamsSchema = z.object({}).strict();
export const PaLineTreeResultSchema = z
  .object({
    hostMachineId: z.string().min(1),
    paSessionId: z.string().min(1),
    headTurns: z.number().int().nonnegative(),
    maxPins: z.number().int().positive(),
    pins: z.array(z.string()),
    nodes: z.array(PaLineTreeNodeSchema),
    inRound: z.boolean(),
  })
  .strict();
export type PaLineTreeResult = z.infer<typeof PaLineTreeResultSchema>;

export const PaLineExpandParamsSchema = z
  .object({
    nodeId: z.string().min(1).max(64),
    offset: z.number().int().min(0).optional(),
    limit: z.number().int().min(1).max(100).optional(),
    charOffset: z.number().int().min(0).optional(),
  })
  .strict();
export type PaLineExpandParams = z.infer<typeof PaLineExpandParamsSchema>;

export const PaExpandedSegmentTurnSchema = z
  .object({
    id: z.string().min(1),
    role: z.enum(['user', 'assistant', 'system']),
    timestamp: z.string(),
    userTurnId: z.string().optional(),
    text: z.string(),
    truncated: z.literal(true).optional(),
    charOffset: z.number().int().min(0).optional(),
    nextCharOffset: z.number().int().min(0).optional(),
    totalChars: z.number().int().min(0).optional(),
    hint: z.string().optional(),
  })
  .strict();
export type PaExpandedSegmentTurn = z.infer<typeof PaExpandedSegmentTurnSchema>;

export const PaExpandedFoldChildSchema = z.union([
  z.object({ id: z.string().min(1), missing: z.literal(true) }).strict(),
  z
    .object({
      id: z.string().min(1),
      kind: z.enum(['segment', 'fold']),
      seq: z.number().int().positive(),
      level: z.number().int().min(0),
      coversFrom: z.string().min(1),
      coversTo: z.string().min(1),
      title: z.string().min(1),
      tags: z.array(z.string()),
      summaryQuality: z.enum(['written', 'fallback']),
      pinned: z.boolean(),
      summary: z.string(),
      summaryTruncated: z.literal(true).optional(),
    })
    .strict(),
]);
export type PaExpandedFoldChild = z.infer<typeof PaExpandedFoldChildSchema>;

export const PaLineExpandResultSchema = z
  .object({
    type: z.literal('pa/line-expand'),
    paSessionId: z.string().min(1),
    node: z.record(z.string(), z.unknown()),
    summary: z.string().optional(),
    summaryTruncated: z.literal(true).optional(),
    pinned: z.boolean(),
    offset: z.number().int().min(0),
    limit: z.number().int().min(1),
    totalChildren: z.number().int().min(0).optional(),
    children: z.array(PaExpandedFoldChildSchema).optional(),
    totalTurns: z.number().int().min(0).optional(),
    turns: z.array(PaExpandedSegmentTurnSchema).optional(),
    hasMore: z.boolean(),
    nextOffset: z.number().int().min(0).optional(),
    nextCharOffset: z.number().int().min(0).optional(),
    truncatedByBytes: z.literal(true).optional(),
  })
  .strict();
export type PaLineExpandResult = z.infer<typeof PaLineExpandResultSchema>;

export const PaLinePinParamsSchema = z
  .object({
    nodeId: z.string().min(1).max(64),
    pinned: z.boolean(),
  })
  .strict();
export type PaLinePinParams = z.infer<typeof PaLinePinParamsSchema>;

export const PaLinePinResultSchema = z
  .object({
    ok: z.literal(true),
    nodeId: z.string().min(1),
    pinned: z.boolean(),
    pins: z.array(z.string()),
    maxPins: z.number().int().positive(),
  })
  .strict();
export type PaLinePinResult = z.infer<typeof PaLinePinResultSchema>;

export const PaLineFoldParamsSchema = z
  .object({
    trigger: z.enum(['manual', 'auto']).optional(),
  })
  .strict();
export type PaLineFoldParams = z.infer<typeof PaLineFoldParamsSchema>;

export const PaLineFoldResultSchema = z
  .object({
    ok: z.boolean(),
    nodeId: z.string().min(1).optional(),
    foldId: z.string().min(1).optional(),
    foldedCount: z.number().int().min(2).optional(),
    usedBefore: z.number().nonnegative().optional(),
    usedAfter: z.number().nonnegative().optional(),
    reason: z.string().optional(),
  })
  .strict();
export type PaLineFoldResult = z.infer<typeof PaLineFoldResultSchema>;

export const PaSwitchHostParamsSchema = z
  .object({
    targetMachineId: z.string().trim().min(1).max(256),
  })
  .strict();
export type PaSwitchHostParams = z.infer<typeof PaSwitchHostParamsSchema>;

export const PaSwitchHostResultSchema = z
  .object({
    ok: z.literal(true),
    setting: WorkspaceHebi8PaSettingSchema,
    syncedFiles: z.number().int().nonnegative(),
  })
  .strict();
export type PaSwitchHostResult = {
  ok: true;
  setting: WorkspaceHebi8PaSetting;
  syncedFiles: number;
};

export const PaFlushHoldParamsSchema = z.object({}).strict();
export const PaFlushHoldResultSchema = z
  .object({
    ok: z.literal(true),
    flushedCount: z.number().int().nonnegative(),
  })
  .strict();
export type PaFlushHoldResult = z.infer<typeof PaFlushHoldResultSchema>;

export const PaUpdateSettingsParamsSchema = z
  .object({
    hostMachineId: z.string().trim().min(1).max(256).optional(),
    legacyBoardsMode: PaLegacyBoardsModeSchema.optional(),
    holdMs: z
      .number()
      .int()
      .min(HEBI8_PA_MIN_HOLD_MS)
      .max(HEBI8_PA_MAX_HOLD_MS)
      .optional(),
  })
  .strict();
export type PaUpdateSettingsParams = z.infer<typeof PaUpdateSettingsParamsSchema>;

export const PaUpdateSettingsResultSchema = z
  .object({
    ok: z.literal(true),
    setting: WorkspaceHebi8PaSettingSchema,
  })
  .strict();
export type PaUpdateSettingsResult = {
  ok: true;
  setting: WorkspaceHebi8PaSetting;
};

export type PaEnsureAgentConfigId = AgentConfigId;
