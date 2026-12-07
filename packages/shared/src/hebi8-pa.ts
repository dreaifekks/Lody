import { z } from 'zod';
import type { AgentConfigId, MachineId, SessionId } from './ids';
import type { MessageContent } from './ai';
import type { MachineMeta, SessionHistoryInput, SessionMeta } from './schema';
import {
  isCodexEnvelope,
  matchLodySessionDelegationTool,
  toolArguments,
  type ToolCallLike,
} from './lody-agent-tool-names';
import { matchAgentSurfaceToolCall } from './lody-agent-tools';
import { parseAskUserQuestionPermissionMeta } from './acp/ask-user-question';

/** Fixed display title for the workspace's singleton Hebi8 PA session. */
export const HEBI8_PA_TITLE = 'Hebi8' as const;

export const HEBI8_PA_DEFAULT_HOLD_MS = 1_800;
export const HEBI8_PA_MIN_HOLD_MS = 0;
export const HEBI8_PA_MAX_HOLD_MS = 10_000;

export const PA_LEGACY_BOARDS_MODES = ['readonly', 'hidden', 'active'] as const;
export type PaLegacyBoardsMode = (typeof PA_LEGACY_BOARDS_MODES)[number];
export const PaLegacyBoardsModeSchema = z.enum(PA_LEGACY_BOARDS_MODES);

export const PA_MESSAGE_STYLES = ['lody', 'telegram'] as const;
export type PaMessageStyle = (typeof PA_MESSAGE_STYLES)[number];
export const PaMessageStyleSchema = z.enum(PA_MESSAGE_STYLES);

export const PA_REACTION_WAKE_MODES = ['silent', 'confirm_only', 'always'] as const;
export type PaReactionWakeMode = (typeof PA_REACTION_WAKE_MODES)[number];
export const PaReactionWakeModeSchema = z.enum(PA_REACTION_WAKE_MODES);

export const PA_ATTENTION_PROMPT_SCOPES = ['low_stimulus', 'blockers_only', 'off'] as const;
export type PaAttentionPromptScope = (typeof PA_ATTENTION_PROMPT_SCOPES)[number];
export const PaAttentionPromptScopeSchema = z.enum(PA_ATTENTION_PROMPT_SCOPES);

export const HEBI8_PA_DEFAULT_QUICK_REACTIONS = ['👍', '👌', '❤️', '🤔', '👀', '🎉'] as const;
export const PA_CONFIRM_REACTION_EMOJIS: ReadonlySet<string> = new Set(['👍', '👌', '✅']);

export const PaQuickReactionsSchema = z.array(z.string().trim().min(1).max(16)).min(1).max(12);

/**
 * Workspace-wide singleton PA setting persisted under `WorkspaceFlock` key
 * `['setting', 'hebi8Pa']`. Clients that predate this key return `undefined`
 * from `parseWorkspaceFlockKey` and ignore it safely.
 */
export const WorkspaceHebi8PaSettingSchema = z.object({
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
  messageStyle: PaMessageStyleSchema.optional(),
  displayName: z.string().trim().min(1).max(48).optional(),
  avatar: z.string().trim().max(512).optional(),
  quickReactions: PaQuickReactionsSchema.optional(),
  reactionWakeMode: PaReactionWakeModeSchema.optional(),
  attentionPromptScope: PaAttentionPromptScopeSchema.optional(),
});

export type WorkspaceHebi8PaSetting = {
  v: 1;
  paSessionId: SessionId;
  hostMachineId: MachineId;
  legacyBoardsMode: PaLegacyBoardsMode;
  holdMs: number;
  messageStyle?: PaMessageStyle;
  displayName?: string;
  avatar?: string;
  quickReactions?: string[];
  reactionWakeMode?: PaReactionWakeMode;
  attentionPromptScope?: PaAttentionPromptScope;
};

export type ResolvedWorkspaceHebi8PaSetting = {
  v: 1;
  paSessionId: SessionId;
  hostMachineId: MachineId;
  legacyBoardsMode: PaLegacyBoardsMode;
  holdMs: number;
  messageStyle: PaMessageStyle;
  displayName: string;
  avatar: string;
  quickReactions: string[];
  reactionWakeMode: PaReactionWakeMode;
  attentionPromptScope: PaAttentionPromptScope;
};

export function normalizePaQuickReactions(value: unknown): string[] {
  if (!Array.isArray(value)) return [...HEBI8_PA_DEFAULT_QUICK_REACTIONS];
  const deduped: string[] = [];
  for (const item of value) {
    if (typeof item !== 'string') continue;
    const trimmed = item.trim();
    if (!trimmed || trimmed.length > 16 || deduped.includes(trimmed)) continue;
    deduped.push(trimmed);
    if (deduped.length >= 12) break;
  }
  return deduped.length > 0 ? deduped : [...HEBI8_PA_DEFAULT_QUICK_REACTIONS];
}

export function normalizeWorkspaceHebi8PaSetting(
  value: unknown
): ResolvedWorkspaceHebi8PaSetting | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  const rawHoldMs = record['holdMs'];
  const holdMs =
    typeof rawHoldMs === 'number' && Number.isFinite(rawHoldMs)
      ? Math.max(HEBI8_PA_MIN_HOLD_MS, Math.min(HEBI8_PA_MAX_HOLD_MS, Math.round(rawHoldMs)))
      : HEBI8_PA_DEFAULT_HOLD_MS;
  const rawDisplayName =
    typeof record['displayName'] === 'string' && record['displayName'].trim().length > 0
      ? record['displayName'].trim().slice(0, 48)
      : HEBI8_PA_TITLE;
  const rawAvatar =
    typeof record['avatar'] === 'string' ? record['avatar'].trim().slice(0, 512) : '';
  const parsedMessageStyle = PaMessageStyleSchema.safeParse(record['messageStyle']);
  const parsedReactionWakeMode = PaReactionWakeModeSchema.safeParse(record['reactionWakeMode']);
  const parsedAttentionPromptScope = PaAttentionPromptScopeSchema.safeParse(
    record['attentionPromptScope']
  );
  const parsed = WorkspaceHebi8PaSettingSchema.safeParse({
    v: record['v'],
    paSessionId: record['paSessionId'],
    hostMachineId: record['hostMachineId'],
    legacyBoardsMode: record['legacyBoardsMode'] ?? 'readonly',
    holdMs,
    messageStyle: parsedMessageStyle.success ? parsedMessageStyle.data : 'lody',
    displayName: rawDisplayName,
    avatar: rawAvatar,
    quickReactions: normalizePaQuickReactions(record['quickReactions']),
    reactionWakeMode: parsedReactionWakeMode.success ? parsedReactionWakeMode.data : 'silent',
    attentionPromptScope: parsedAttentionPromptScope.success
      ? parsedAttentionPromptScope.data
      : 'low_stimulus',
  });
  if (!parsed.success) return null;
  return {
    v: 1,
    paSessionId: parsed.data.paSessionId as SessionId,
    hostMachineId: parsed.data.hostMachineId as MachineId,
    legacyBoardsMode: parsed.data.legacyBoardsMode,
    holdMs: parsed.data.holdMs,
    messageStyle: parsed.data.messageStyle ?? 'lody',
    displayName: parsed.data.displayName ?? HEBI8_PA_TITLE,
    avatar: parsed.data.avatar ?? '',
    quickReactions: parsed.data.quickReactions ?? [...HEBI8_PA_DEFAULT_QUICK_REACTIONS],
    reactionWakeMode: parsed.data.reactionWakeMode ?? 'silent',
    attentionPromptScope: parsed.data.attentionPromptScope ?? 'low_stimulus',
  };
}

export function toV1WorkspaceHebi8PaSetting(
  setting: Pick<
    WorkspaceHebi8PaSetting,
    'v' | 'paSessionId' | 'hostMachineId' | 'legacyBoardsMode' | 'holdMs'
  >
): WorkspaceHebi8PaSetting {
  return {
    v: 1,
    paSessionId: setting.paSessionId,
    hostMachineId: setting.hostMachineId,
    legacyBoardsMode: setting.legacyBoardsMode,
    holdMs: setting.holdMs,
  };
}

export function formatPaSettingForSchemaVersion(
  setting: ResolvedWorkspaceHebi8PaSetting,
  schemaVersion?: number
): WorkspaceHebi8PaSetting {
  if (typeof schemaVersion === 'number' && schemaVersion >= 2) {
    return setting;
  }
  return toV1WorkspaceHebi8PaSetting(setting);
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

const SHA256_K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

function sha256Bytes(input: string): Uint8Array {
  const utf8 = new TextEncoder().encode(input);
  const bitLen = utf8.length * 8;
  const paddedLen = Math.ceil((utf8.length + 9) / 64) * 64;
  const padded = new Uint8Array(paddedLen);
  padded.set(utf8);
  padded[utf8.length] = 0x80;
  const view = new DataView(padded.buffer);
  view.setUint32(paddedLen - 8, Math.floor(bitLen / 0x100000000), false);
  view.setUint32(paddedLen - 4, bitLen >>> 0, false);

  let h0 = 0x6a09e667;
  let h1 = 0xbb67ae85;
  let h2 = 0x3c6ef372;
  let h3 = 0xa54ff53a;
  let h4 = 0x510e527f;
  let h5 = 0x9b05688c;
  let h6 = 0x1f83d9ab;
  let h7 = 0x5be0cd19;
  const w = new Uint32Array(64);

  for (let offset = 0; offset < paddedLen; offset += 64) {
    for (let i = 0; i < 16; i += 1) {
      w[i] = view.getUint32(offset + i * 4, false);
    }
    for (let i = 16; i < 64; i += 1) {
      const s0 =
        ((w[i - 15]! >>> 7) | (w[i - 15]! << 25)) ^
        ((w[i - 15]! >>> 18) | (w[i - 15]! << 14)) ^
        (w[i - 15]! >>> 3);
      const s1 =
        ((w[i - 2]! >>> 17) | (w[i - 2]! << 15)) ^
        ((w[i - 2]! >>> 19) | (w[i - 2]! << 13)) ^
        (w[i - 2]! >>> 10);
      w[i] = (w[i - 16]! + s0 + w[i - 7]! + s1) >>> 0;
    }
    let a = h0;
    let b = h1;
    let c = h2;
    let d = h3;
    let e = h4;
    let f = h5;
    let g = h6;
    let h = h7;
    for (let i = 0; i < 64; i += 1) {
      const S1 = ((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7));
      const ch = (e & f) ^ (~e & g);
      const temp1 = (h + S1 + ch + SHA256_K[i]! + w[i]!) >>> 0;
      const S0 = ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10));
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (S0 + maj) >>> 0;
      h = g;
      g = f;
      f = e;
      e = (d + temp1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (temp1 + temp2) >>> 0;
    }
    h0 = (h0 + a) >>> 0;
    h1 = (h1 + b) >>> 0;
    h2 = (h2 + c) >>> 0;
    h3 = (h3 + d) >>> 0;
    h4 = (h4 + e) >>> 0;
    h5 = (h5 + f) >>> 0;
    h6 = (h6 + g) >>> 0;
    h7 = (h7 + h) >>> 0;
  }

  const out = new Uint8Array(32);
  const outView = new DataView(out.buffer);
  outView.setUint32(0, h0, false);
  outView.setUint32(4, h1, false);
  outView.setUint32(8, h2, false);
  outView.setUint32(12, h3, false);
  outView.setUint32(16, h4, false);
  outView.setUint32(20, h5, false);
  outView.setUint32(24, h6, false);
  outView.setUint32(28, h7, false);
  return out;
}

/**
 * Deterministically derive a valid RFC-4122 UUID (version 5 layout) for a workspace's
 * singleton Hebi8 PA session so concurrent first opens across devices converge to the
 * exact same `paSessionId` and satisfy strict UUID checks across E2EE and presence.
 */
export function deriveDeterministicPaSessionId(workspaceId: string): SessionId {
  const hash = sha256Bytes(`lody:hebi8-pa:v1:${workspaceId.trim()}`);
  const bytes = hash.slice(0, 16);
  bytes[6] = (bytes[6]! & 0x0f) | 0x50;
  bytes[8] = (bytes[8]! & 0x3f) | 0x80;
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}` as SessionId;
}

/** Excludes `--no-agent` hub-only machines (hosting without active `lanAgents`) and zero-config non-hub machines. */
export function isEligiblePaHostMachine(
  machine:
    | Pick<MachineMeta, 'id' | 'lanHubRole' | 'lanAgents' | 'protocolCapabilities'>
    | undefined,
  agentConfigCount?: number
): boolean {
  if (!machine) return false;
  const hasLanAgents = Array.isArray(machine.lanAgents) && machine.lanAgents.length > 0;
  if (machine.lanHubRole?.hosting && !hasLanAgents) {
    return false;
  }
  if (agentConfigCount === 0 && !hasLanAgents) {
    return false;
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
export const PaSayPayloadSchema = z.object({
  spokeId: z.string().trim().min(1).max(128),
  parts: z.array(z.string().max(64 * 1024)).max(32),
  replyTo: z.string().trim().min(1).max(256).optional(),
  react: z.string().trim().min(1).max(32).optional(),
  end: z.boolean().optional(),
  timestamp: z.string().min(1).max(64).optional(),
});
export type PaSayPayload = z.infer<typeof PaSayPayloadSchema>;

export function stripPaSayForV1Wire(payload: PaSayPayload): Omit<PaSayPayload, 'timestamp'> {
  return {
    spokeId: payload.spokeId,
    parts: payload.parts,
    ...(payload.replyTo ? { replyTo: payload.replyTo } : {}),
    ...(payload.react ? { react: payload.react } : {}),
    ...(payload.end ? { end: true } : {}),
  };
}

export function stampPaSayOntoMeta(rawMeta: unknown, paSay: PaSayPayload): Record<string, unknown> {
  const prevMeta =
    rawMeta && typeof rawMeta === 'object' ? (rawMeta as Record<string, unknown>) : {};
  const prevLody =
    prevMeta.lody && typeof prevMeta.lody === 'object'
      ? (prevMeta.lody as Record<string, unknown>)
      : {};
  return {
    ...prevMeta,
    lody: {
      ...prevLody,
      paSay: stripPaSayForV1Wire(paSay),
      ...(paSay.timestamp ? { paSayTimestamp: paSay.timestamp } : {}),
    },
  };
}

export function paSayPartTargetId(spokeId: string, partIndex: number): string {
  return partIndex === 0 ? spokeId : `${spokeId}:${partIndex}`;
}

export const PaReactionsMapSchema = z.record(
  z.string().trim().min(1).max(256),
  z.array(z.string().trim().min(1).max(32)).max(24)
);
export type PaReactionsMap = z.infer<typeof PaReactionsMapSchema>;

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
const AGY_SINGLE_UNDERSCORE_PA_TOOL_RE = /^mcp_([a-z0-9_-]+)_(lody_pa_[a-z0-9_]+)$/i;

function splitPaToolName(name: string): { server: string | null; tool: string } | null {
  const trimmed = name.trim();
  if (!trimmed) return null;
  if (!trimmed.includes('__')) {
    const agyMatch = trimmed.match(AGY_SINGLE_UNDERSCORE_PA_TOOL_RE);
    if (agyMatch && agyMatch[1] && agyMatch[2]) {
      return {
        server: agyMatch[1].toLowerCase(),
        tool: agyMatch[2].toLowerCase(),
      };
    }
  }
  const parts = trimmed.split(PA_TOOL_SEPARATORS).filter((part) => part.length > 0);
  const tool = parts.at(-1);
  if (!tool || parts.length > 4) return null;
  const server = parts.length >= 2 ? (parts.at(-2) ?? null) : null;
  return { server: server?.toLowerCase() ?? null, tool: tool.toLowerCase() };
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

export type PaDelegationCardDescriptor = {
  readonly kind: 'create' | 'chat';
  readonly sessionId: SessionId;
  readonly operationId?: string;
  readonly title?: string;
  readonly status: 'running' | 'succeeded' | 'failed';
  readonly detail?: string;
};

const PA_NATIVE_NON_TOOL_ITEM_TYPES = new Set<MessageContent['type']>([
  'image',
  'image_group',
  'file',
  'local_attachment',
  'plan',
  'proposed_plan',
  'goal',
  'system_notice',
  'subagent_task',
]);

export function isPaSurfaceToolCall(
  toolCall: Extract<MessageContent, { type: 'tool_call' }>
): boolean {
  if (toolCall.status === 'failed') return false;
  const match = matchAgentSurfaceToolCall(toolCall);
  if (!match || match.kind === 'notify') return false;
  return match.input !== null || toolCall.status !== 'completed';
}

function parseJsonRecord(text: string): Record<string, unknown> | undefined {
  const trimmed = text.trim();
  if (!trimmed.startsWith('{') && !trimmed.startsWith('[')) return undefined;
  try {
    const parsed = JSON.parse(trimmed) as unknown;
    return asRecord(parsed);
  } catch {
    return undefined;
  }
}

function pickNonEmptyString(...values: unknown[]): string | undefined {
  for (const value of values) {
    if (typeof value === 'string' && value.trim().length > 0) {
      return value.trim();
    }
  }
  return undefined;
}

export function extractDelegationCardsFromToolCall(
  toolCall: Extract<MessageContent, { type: 'tool_call' }>
): PaDelegationCardDescriptor[] {
  const kind = matchLodySessionDelegationTool(toolCall);
  if (!kind) return [];
  const status: PaDelegationCardDescriptor['status'] =
    toolCall.status === 'failed'
      ? 'failed'
      : toolCall.status === 'completed'
        ? 'succeeded'
        : 'running';

  const inputRecord = asRecord(toolArguments(toolCall));
  const inputOperationId = pickNonEmptyString(inputRecord?.['operationId']);
  const fallbackTitle = pickNonEmptyString(
    inputRecord?.['title'],
    inputRecord?.['sessionTitle'],
    inputRecord?.['prompt'],
    inputRecord?.['task']
  )?.slice(0, 120);

  const outputRecords: Record<string, unknown>[] = [];
  const rawOut = asRecord(toolCall.rawOutput);
  if (rawOut) outputRecords.push(rawOut);
  for (const block of toolCall.content ?? []) {
    if (block.type === 'content' && block.content.type === 'text') {
      const parsed = parseJsonRecord(block.content.text);
      if (parsed) outputRecords.push(parsed);
    } else if (block.type === 'terminal_output' && block.output) {
      const parsed = parseJsonRecord(block.output);
      if (parsed) outputRecords.push(parsed);
    }
  }

  const cards: PaDelegationCardDescriptor[] = [];
  const seenKeys = new Set<string>();
  const addCard = (
    sessionIdRaw: unknown,
    titleRaw?: unknown,
    detailRaw?: unknown,
    itemStatusRaw?: unknown,
    operationIdRaw?: unknown
  ) => {
    const sessionId = pickNonEmptyString(sessionIdRaw);
    if (!sessionId) return;
    const operationId = pickNonEmptyString(operationIdRaw, inputOperationId);
    const dedupKey = `${operationId ?? ''}\0${sessionId}`;
    if (seenKeys.has(dedupKey)) return;
    seenKeys.add(dedupKey);
    const derivedStatus: PaDelegationCardDescriptor['status'] =
      itemStatusRaw === 'failed'
        ? 'failed'
        : itemStatusRaw === 'succeeded' || itemStatusRaw === 'completed'
          ? 'succeeded'
          : itemStatusRaw === 'running' || itemStatusRaw === 'active' || itemStatusRaw === 'pending'
            ? 'running'
            : status;
    const title = pickNonEmptyString(titleRaw, fallbackTitle);
    const detail = pickNonEmptyString(detailRaw);
    cards.push({
      kind,
      sessionId: sessionId as SessionId,
      ...(operationId ? { operationId } : {}),
      ...(title ? { title } : {}),
      status: derivedStatus,
      ...(detail ? { detail } : {}),
    });
  };

  for (const rec of outputRecords) {
    const nestedSession = asRecord(rec['session']);
    const nestedTarget = asRecord(rec['target']);
    const nestedOperation = asRecord(rec['operation']);
    const recOperationId = pickNonEmptyString(
      rec['operationId'],
      nestedOperation?.['operationId'],
      nestedOperation?.['id'],
      inputOperationId
    );
    const directId = pickNonEmptyString(
      rec['sessionId'],
      rec['createdSessionId'],
      rec['targetSessionId'],
      nestedSession?.['id'],
      nestedTarget?.['sessionId']
    );
    if (directId) {
      addCard(
        directId,
        pickNonEmptyString(
          rec['title'],
          rec['sessionTitle'],
          nestedSession?.['title'],
          nestedTarget?.['title']
        ),
        pickNonEmptyString(
          rec['reply'],
          rec['output'],
          rec['summary'],
          rec['error'],
          rec['message']
        ),
        rec['status'],
        recOperationId
      );
    }
    for (const listKey of ['items', 'results', 'sessions', 'targets'] as const) {
      const list = rec[listKey];
      if (!Array.isArray(list)) continue;
      for (const entry of list) {
        const item = asRecord(entry);
        if (!item) continue;
        const itemTarget = asRecord(item['target']);
        const itemOutput = asRecord(item['output']);
        const itemError = asRecord(item['error']);
        addCard(
          pickNonEmptyString(
            item['sessionId'],
            item['createdSessionId'],
            item['id'],
            itemTarget?.['sessionId']
          ),
          pickNonEmptyString(item['title'], item['label'], itemTarget?.['title']),
          pickNonEmptyString(
            item['reply'],
            itemOutput?.['text'],
            itemError?.['message'],
            item['error']
          ),
          item['status'],
          pickNonEmptyString(item['operationId'], recOperationId)
        );
      }
    }
  }

  if (cards.length === 0 && kind === 'chat') {
    const inputSessionId = pickNonEmptyString(
      inputRecord?.['sessionId'],
      inputRecord?.['targetSessionId']
    );
    if (inputSessionId) {
      addCard(inputSessionId, fallbackTitle, undefined, undefined, inputOperationId);
    }
  }

  return cards;
}

export function isPaNativeAssistantItem(item: MessageContent): boolean {
  if (PA_NATIVE_NON_TOOL_ITEM_TYPES.has(item.type)) return true;
  if (item.type !== 'tool_call') return false;
  if (isPaSayToolCall(item)) return false;
  if (item.kind === 'switch_mode') return true;
  if (item.permissionRequest && parseAskUserQuestionPermissionMeta(item.permissionRequest._meta)) {
    return true;
  }
  if (isPaSurfaceToolCall(item)) return true;
  return extractDelegationCardsFromToolCall(item).length > 0;
}

const asRecord = (value: unknown): Record<string, unknown> | undefined =>
  value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;

const normalizePaSayTimestamp = (value: unknown): string | undefined => {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > 64) return undefined;
  return trimmed;
};

/** Parse a `PaSayPayload` from a `_meta.lody.paSay` dictionary, reading sibling `_meta.lody.paSayTimestamp` if present. */
export function parsePaSayFromMeta(meta: unknown): PaSayPayload | null {
  const record = asRecord(meta);
  const lody = asRecord(record?.lody);
  const candidate = lody?.paSay;
  if (!candidate) return null;
  const parsed = PaSayPayloadSchema.safeParse(candidate);
  if (!parsed.success) return null;
  const timestamp =
    normalizePaSayTimestamp(lody?.paSayTimestamp) ?? normalizePaSayTimestamp(parsed.data.timestamp);
  return {
    ...stripPaSayForV1Wire(parsed.data),
    ...(timestamp ? { timestamp } : {}),
  };
}

type PaSayToolCallLike = Pick<
  Extract<MessageContent, { type: 'tool_call' }>,
  'toolCallId' | 'title' | 'toolName' | 'rawInput' | 'rawOutput' | 'content' | '_meta' | 'status'
>;

type ResolvedPaSayFromToolCall = {
  payload: PaSayPayload;
  authoritative: boolean;
  synthetic: boolean;
};

function parsePaSayFromRecord(record: Record<string, unknown>): PaSayPayload | null {
  const parsed = PaSayPayloadSchema.safeParse(record.paSay ?? record);
  if (!parsed.success) return null;
  const timestamp =
    normalizePaSayTimestamp(record.paSayTimestamp) ??
    normalizePaSayTimestamp(parsed.data.timestamp);
  return {
    ...stripPaSayForV1Wire(parsed.data),
    ...(timestamp ? { timestamp } : {}),
  };
}

function resolvePaSayFromToolCall(toolCall: PaSayToolCallLike): ResolvedPaSayFromToolCall | null {
  if (toolCall.status === 'failed') return null;
  const isSynthetic = toolCall.toolCallId.startsWith('pa_say_');
  const fromMeta = parsePaSayFromMeta(toolCall._meta);
  if (fromMeta) {
    return {
      payload: fromMeta,
      authoritative: isSynthetic || !isProvisionalPaSay(fromMeta, toolCall.toolCallId),
      synthetic: isSynthetic,
    };
  }
  if (!isPaSayToolCall(toolCall)) return null;

  const rawOut = asRecord(toolCall.rawOutput);
  if (rawOut) {
    const parsedOut = parsePaSayFromRecord(rawOut);
    if (parsedOut) {
      return { payload: parsedOut, authoritative: true, synthetic: isSynthetic };
    }
  }
  for (const block of toolCall.content ?? []) {
    if (block.type === 'content' && block.content.type === 'text') {
      const text = block.content.text.trim();
      if (text.startsWith('{')) {
        try {
          const decoded = asRecord(JSON.parse(text));
          if (decoded) {
            const parsed = parsePaSayFromRecord(decoded);
            if (parsed) {
              return { payload: parsed, authoritative: true, synthetic: isSynthetic };
            }
          }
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
  const replyTo =
    typeof args.replyTo === 'string' && args.replyTo.trim() ? args.replyTo.trim() : undefined;
  const react = typeof args.react === 'string' && args.react.trim() ? args.react.trim() : undefined;
  const end = args.end === true ? true : undefined;
  if (parts.length === 0 && !react && !end) return null;
  return {
    payload: {
      spokeId: provisionalPaSaySpokeId(toolCall.toolCallId),
      parts,
      ...(replyTo ? { replyTo } : {}),
      ...(react ? { react } : {}),
      ...(end ? { end } : {}),
    },
    authoritative: false,
    synthetic: isSynthetic,
  };
}

/**
 * Try to parse a `PaSayPayload` from a tool call's `_meta.lody.paSay`, or
 * reconstruct it from a `lody_pa_say` tool call's `rawOutput` / `content` JSON / `rawInput`
 * when an ACP adapter did not forward `_meta`. Failed tool calls return `null`.
 */
export function extractPaSayFromToolCall(toolCall: PaSayToolCallLike): PaSayPayload | null {
  return resolvePaSayFromToolCall(toolCall)?.payload ?? null;
}

/** Compute the provisional fallback spokeId derived from a streaming `toolCallId`. */
export function provisionalPaSaySpokeId(toolCallId: string): string {
  return `say_${toolCallId.slice(-8) || 'fallback'}`;
}

export function isProvisionalPaSay(payload: PaSayPayload, toolCallId: string): boolean {
  if (toolCallId.startsWith('pa_say_')) return false;
  return payload.spokeId === provisionalPaSaySpokeId(toolCallId);
}

export function paSayContentSignature(payload: PaSayPayload): string {
  return JSON.stringify([
    payload.parts.map((part) => part.trim()),
    payload.replyTo ?? '',
    payload.react ?? '',
    payload.end === true,
  ]);
}

export type ResolvedPaSayTimelineItem = {
  readonly itemIndex: number;
  readonly toolCallId: string;
  readonly say: PaSayPayload;
};

export function resolvePaSayTimelineItems(
  items: readonly MessageContent[] | undefined
): ResolvedPaSayTimelineItem[] {
  if (!items || items.length === 0) return [];
  type ExtractedEntry = {
    itemIndex: number;
    toolCallId: string;
    payload: PaSayPayload;
    authoritative: boolean;
    synthetic: boolean;
    signature: string;
  };
  const extracted: ExtractedEntry[] = [];
  const seenToolCallIds = new Map<string, number>();

  for (let itemIndex = 0; itemIndex < items.length; itemIndex += 1) {
    const item = items[itemIndex]!;
    if (item.type !== 'tool_call') continue;
    if (item.status === 'failed') continue;
    const resolved = resolvePaSayFromToolCall(item);
    if (!resolved) continue;
    const entry: ExtractedEntry = {
      itemIndex,
      toolCallId: item.toolCallId,
      payload: resolved.payload,
      authoritative: resolved.authoritative,
      synthetic: resolved.synthetic,
      signature: paSayContentSignature(resolved.payload),
    };
    const existingIdx = seenToolCallIds.get(item.toolCallId);
    if (existingIdx !== undefined) {
      const prev = extracted[existingIdx]!;
      const mergedTimestamp = entry.payload.timestamp ?? prev.payload.timestamp;
      extracted[existingIdx] = {
        ...entry,
        itemIndex: prev.itemIndex,
        payload: {
          ...stripPaSayForV1Wire(entry.payload),
          ...(mergedTimestamp ? { timestamp: mergedTimestamp } : {}),
        },
      };
    } else {
      seenToolCallIds.set(item.toolCallId, extracted.length);
      extracted.push(entry);
    }
  }

  const bySpokeId: ExtractedEntry[] = [];
  const spokeIdIndex = new Map<string, number>();
  for (const entry of extracted) {
    const existingIdx = spokeIdIndex.get(entry.payload.spokeId);
    if (existingIdx === undefined) {
      spokeIdIndex.set(entry.payload.spokeId, bySpokeId.length);
      bySpokeId.push(entry);
      continue;
    }
    const prev = bySpokeId[existingIdx]!;
    const preferNext =
      (entry.authoritative && !prev.authoritative) ||
      (entry.authoritative === prev.authoritative && !entry.synthetic && prev.synthetic);
    const chosen = preferNext ? entry : prev;
    const other = preferNext ? prev : entry;
    const mergedTimestamp = chosen.payload.timestamp ?? other.payload.timestamp;
    bySpokeId[existingIdx] = {
      ...chosen,
      itemIndex: Math.min(prev.itemIndex, entry.itemIndex),
      payload: {
        ...stripPaSayForV1Wire(chosen.payload),
        ...(mergedTimestamp ? { timestamp: mergedTimestamp } : {}),
      },
    };
  }

  const consumedProvisionals = new Set<number>();
  const itemIndexOverrides = new Map<number, number>();
  for (let authIdx = 0; authIdx < bySpokeId.length; authIdx += 1) {
    const auth = bySpokeId[authIdx]!;
    if (!auth.authoritative || !auth.synthetic) continue;
    const matchIdx = bySpokeId.findIndex(
      (candidate, idx) =>
        idx !== authIdx &&
        !candidate.authoritative &&
        !candidate.synthetic &&
        !consumedProvisionals.has(idx) &&
        candidate.signature === auth.signature
    );
    if (matchIdx >= 0) {
      consumedProvisionals.add(matchIdx);
      itemIndexOverrides.set(
        authIdx,
        Math.min(auth.itemIndex, bySpokeId[matchIdx]!.itemIndex)
      );
    }
  }

  const out: ResolvedPaSayTimelineItem[] = [];
  for (let idx = 0; idx < bySpokeId.length; idx += 1) {
    if (consumedProvisionals.has(idx)) continue;
    const entry = bySpokeId[idx]!;
    out.push({
      itemIndex: itemIndexOverrides.get(idx) ?? entry.itemIndex,
      toolCallId: entry.toolCallId,
      say: entry.payload,
    });
  }
  out.sort((a, b) => a.itemIndex - b.itemIndex);
  return out;
}

/**
 * Extract all `PaSayPayload` objects emitted during an assistant turn (in order),
 * deduplicating by `toolCallId`, `spokeId`, and synthetic-vs-provisional overlap.
 */
export function extractPaSaysFromHistoryItems(
  items: readonly MessageContent[] | undefined
): PaSayPayload[] {
  return resolvePaSayTimelineItems(items).map((entry) => entry.say);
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

export const isPaFoldEntry = (entry: Pick<SessionHistoryInput, 'role' | 'userTurnId'>): boolean =>
  entry.role === 'assistant' && isPaFoldTurnId(entry.userTurnId);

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
    holdMs: z.number().int().min(HEBI8_PA_MIN_HOLD_MS).max(HEBI8_PA_MAX_HOLD_MS).optional(),
    schemaVersion: z.number().int().min(1).max(100).optional(),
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
    schemaVersion: z.number().int().min(1).max(100).optional(),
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
    holdMs: z.number().int().min(HEBI8_PA_MIN_HOLD_MS).max(HEBI8_PA_MAX_HOLD_MS).optional(),
    messageStyle: PaMessageStyleSchema.optional(),
    displayName: z.string().trim().min(1).max(48).optional(),
    avatar: z.string().trim().max(512).optional(),
    quickReactions: PaQuickReactionsSchema.optional(),
    reactionWakeMode: PaReactionWakeModeSchema.optional(),
    attentionPromptScope: PaAttentionPromptScopeSchema.optional(),
    schemaVersion: z.number().int().min(1).max(100).optional(),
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

export const PaReactParamsSchema = z
  .object({
    turnId: z.string().trim().min(1).max(256).optional(),
    targetId: z.string().trim().min(1).max(256),
    quote: z.string().max(1_000).optional(),
    emoji: z.string().trim().min(1).max(32),
    active: z.boolean(),
  })
  .strict();
export type PaReactParams = z.infer<typeof PaReactParamsSchema>;

export const PaReactResultSchema = z
  .object({
    ok: z.literal(true),
    queued: z.boolean(),
    woke: z.boolean(),
  })
  .strict();
export type PaReactResult = z.infer<typeof PaReactResultSchema>;

export type PaEnsureAgentConfigId = AgentConfigId;
