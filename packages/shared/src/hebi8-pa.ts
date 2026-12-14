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
import { readMessageAuthor } from './message-author';
import { RpcSecretEnvelopeV2Schema, RpcSecretPublicKeyV2Schema } from './rpc-secret';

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

export function deriveDeterministicPaUuid(seed: string): string {
  const hash = sha256Bytes(seed);
  const bytes = hash.slice(0, 16);
  bytes[6] = (bytes[6]! & 0x0f) | 0x50;
  bytes[8] = (bytes[8]! & 0x3f) | 0x80;
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
}

/**
 * Deterministically derive a valid RFC-4122 UUID (version 5 layout) for a workspace's
 * singleton Hebi8 PA session so concurrent first opens across devices converge to the
 * exact same `paSessionId` and satisfy strict UUID checks across E2EE and presence.
 */
export function deriveDeterministicPaSessionId(workspaceId: string): SessionId {
  return deriveDeterministicPaUuid(`lody:hebi8-pa:v1:${workspaceId.trim()}`) as SessionId;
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

export const PA_CHANNELS = ['lody', 'telegram'] as const;
export type PaChannel = (typeof PA_CHANNELS)[number];
export const PaChannelSchema = z.enum(PA_CHANNELS);

export const PA_TELEGRAM_MIRROR_MODES = ['tg_and_proactive', 'all'] as const;
export type PaTelegramMirrorMode = (typeof PA_TELEGRAM_MIRROR_MODES)[number];
export const PaTelegramMirrorModeSchema = z.enum(PA_TELEGRAM_MIRROR_MODES);

export const PA_STICKER_KINDS = ['static', 'animated', 'video'] as const;
export type PaStickerKind = (typeof PA_STICKER_KINDS)[number];
export const PaStickerKindSchema = z.enum(PA_STICKER_KINDS);

export const PaStickerMetaSchema = z
  .object({
    fileId: z.string().trim().min(1).max(512),
    telegramFileId: z.string().trim().min(1).max(512).optional(),
    uniqueId: z.string().trim().min(1).max(256).optional(),
    emoji: z.string().trim().min(1).max(32).optional(),
    setName: z.string().trim().min(1).max(128).optional(),
    kind: PaStickerKindSchema.optional(),
    previewDataUrl: z.string().max(360_000).optional(),
    syntheticFallbackPart: z.boolean().optional(),
    syntheticFallbackPartIndex: z.number().int().min(0).max(31).optional(),
  })
  .strict();
export type PaStickerMeta = z.infer<typeof PaStickerMetaSchema>;

const RAW_STICKER_FORBIDDEN_CHAR_RE = /[\s\p{Cc}]/u;

export function isValidRawTelegramStickerFileId(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.length >= 1 &&
    value.length <= 512 &&
    !RAW_STICKER_FORBIDDEN_CHAR_RE.test(value)
  );
}

export const TELEGRAM_MAX_QUOTE_UTF16_UNITS = 1024;

export function normalizePaOutboundQuote(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const normalized = value.replace(/\r\n/g, '\n');
  if (normalized.trim().length === 0 || normalized.length > TELEGRAM_MAX_QUOTE_UTF16_UNITS) {
    return null;
  }
  return normalized;
}

export function formatPaStickerFallbackText(
  sticker: Pick<PaStickerMeta, 'emoji' | 'setName'> | null | undefined
): string {
  const emoji = sticker?.emoji?.trim() || '';
  const setName = sticker?.setName?.trim() || '';
  if (emoji && setName) return `[贴纸 ${emoji} · ${setName}]`;
  if (emoji) return `[贴纸 ${emoji}]`;
  if (setName) return `[贴纸 · ${setName}]`;
  return '[贴纸]';
}

export function formatPaStickerPromptEnvelope(
  sticker: Pick<PaStickerMeta, 'fileId' | 'uniqueId' | 'emoji' | 'setName' | 'kind'>
): string {
  const fields: string[] = [];
  if (sticker.emoji?.trim()) fields.push(`emoji=${sticker.emoji.trim()}`);
  if (sticker.setName?.trim()) fields.push(`set=${sticker.setName.trim()}`);
  fields.push(`sticker_id=${sticker.fileId.trim()}`);
  if (sticker.uniqueId?.trim()) fields.push(`unique_id=${sticker.uniqueId.trim()}`);
  fields.push(`kind=${sticker.kind ?? 'static'}`);
  return `[Sticker ${fields.join(' ')}]`;
}

const MAX_TELEGRAM_INT64 = 9_223_372_036_854_775_807n;
const POSITIVE_DECIMAL_INT_RE = /^[1-9][0-9]{0,18}$/;
const TELEGRAM_BOT_TOKEN_RE = /^[0-9]{1,20}:[A-Za-z0-9_-]{8,256}$/;

export function normalizeTelegramPositiveInt64String(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!POSITIVE_DECIMAL_INT_RE.test(trimmed)) return null;
  try {
    const parsed = BigInt(trimmed);
    if (parsed < 1n || parsed > MAX_TELEGRAM_INT64) return null;
    return parsed.toString(10);
  } catch {
    return null;
  }
}

export const normalizeTelegramAllowedUserId = normalizeTelegramPositiveInt64String;

export function parseCanonicalTelegramMsgId(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!trimmed.startsWith('tg:')) return null;
  return normalizeTelegramPositiveInt64String(trimmed.slice(3));
}

export function isCanonicalTelegramMsgId(value: unknown): value is string {
  return parseCanonicalTelegramMsgId(value) !== null;
}

export function formatCanonicalTelegramMsgId(id: string | number | bigint): string {
  const raw = typeof id === 'bigint' ? id.toString(10) : String(id).trim();
  const normalized = normalizeTelegramPositiveInt64String(raw);
  return normalized ? `tg:${normalized}` : '';
}

export function normalizeTelegramBotToken(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!TELEGRAM_BOT_TOKEN_RE.test(trimmed)) return null;
  return trimmed;
}

export function extractTelegramBotId(botToken: string | null | undefined): string | undefined {
  if (!botToken) return undefined;
  const normalized = normalizeTelegramBotToken(botToken);
  if (!normalized) return undefined;
  const colonIdx = normalized.indexOf(':');
  return colonIdx > 0 ? normalized.slice(0, colonIdx) : undefined;
}

export function maskTelegramBotToken(botToken: string | null | undefined): {
  hasBotToken: boolean;
  maskedBotToken?: string;
  botId?: string;
} {
  const normalized = normalizeTelegramBotToken(botToken);
  if (!normalized) return { hasBotToken: false };
  const colonIdx = normalized.indexOf(':');
  const botId = colonIdx > 0 ? normalized.slice(0, colonIdx) : undefined;
  const secretPart = colonIdx >= 0 ? normalized.slice(colonIdx + 1) : normalized;
  const tail = secretPart.length >= 8 ? secretPart.slice(-4) : '';
  return {
    hasBotToken: true,
    maskedBotToken: tail ? `...${tail}` : '...',
    ...(botId ? { botId } : {}),
  };
}

export function redactTelegramBotToken(
  text: string,
  knownTokens?: readonly (string | null | undefined)[]
): string {
  if (!text) return text;
  let redacted = text;
  if (knownTokens) {
    for (const rawTok of knownTokens) {
      const tok = typeof rawTok === 'string' ? rawTok.trim() : '';
      if (!tok) continue;
      redacted = redacted.split(tok).join('<redacted-bot-token>');
      const encoded = encodeURIComponent(tok);
      if (encoded !== tok) {
        redacted = redacted.split(encoded).join('<redacted-bot-token>');
      }
      const colonIdx = tok.indexOf(':');
      const secretPart = colonIdx >= 0 ? tok.slice(colonIdx + 1) : '';
      if (secretPart.length >= 8) {
        redacted = redacted.split(secretPart).join('<redacted-bot-secret>');
      }
    }
  }
  redacted = redacted.replace(
    /(\/(?:file\/)?bot)[0-9]{1,20}(?::|%3A)[A-Za-z0-9_%-]+(?=\/|$|\s|\?|#|["')\]])/gi,
    '$1<redacted-bot-token>'
  );
  redacted = redacted.replace(/\b[0-9]{4,20}:[A-Za-z0-9_-]{12,256}\b/g, '<redacted-bot-token>');
  return redacted;
}

/** Official Telegram Bot API ReactionTypeEmoji 73-emoji whitelist (from hebi8/internal/hands/chat.go). */
export const TELEGRAM_REACTION_EMOJI_LIST: readonly string[] =
  '❤ 👍 👎 🔥 🥰 👏 😁 🤔 🤯 😱 🤬 😢 🎉 🤩 🤮 💩 🙏 👌 🕊 🤡 🥱 🥴 😍 🐳 ❤‍🔥 🌚 🌭 💯 🤣 ⚡ 🍌 🏆 💔 🤨 😐 🍓 🍾 💋 🖕 😈 😴 😭 🤓 👻 👨‍💻 👀 🎃 🙈 😇 😨 🤝 ✍ 🤗 🫡 🎅 🎄 ☃ 💅 🤪 🗿 🆒 💘 🙉 🦄 😘 💊 🙊 😎 👾 🤷‍♂ 🤷 🤷‍♀ 😡'.split(
    ' '
  );

export const TELEGRAM_REACTION_EMOJI_SET: ReadonlySet<string> = new Set(
  TELEGRAM_REACTION_EMOJI_LIST
);

export function normalizeTelegramReactionEmoji(emoji: string): string {
  return emoji.trim().replace(/\ufe0f/gi, '');
}

export function isValidTelegramReactionEmoji(emoji: string): boolean {
  const normalized = normalizeTelegramReactionEmoji(emoji);
  return normalized.length > 0 && TELEGRAM_REACTION_EMOJI_SET.has(normalized);
}

export function formatInvalidTelegramReactionError(emoji: string): string {
  return `PA_SAY_INVALID_TELEGRAM_REACT:Telegram reaction ${JSON.stringify(emoji)} is not supported. Telegram only allows these 73 ReactionTypeEmoji values: ${TELEGRAM_REACTION_EMOJI_LIST.join(' ')}. Retry lody_pa_say with one of those 73 emojis, or express it via parts/sticker.`;
}

export const TELEGRAM_MAX_UTF16_UNITS = 4096;

export function splitTelegramTextByUtf16(
  rawText: string,
  maxUtf16Units: number = TELEGRAM_MAX_UTF16_UNITS
): string[] {
  const limit = Math.max(1, Math.floor(maxUtf16Units));
  let remaining = rawText.replace(/\r\n/g, '\n').replace(/\n+$/g, '');
  if (remaining.length === 0) return [];
  const out: string[] = [];
  while (remaining.length > 0) {
    if (remaining.length <= limit) {
      out.push(remaining);
      break;
    }
    let utf16Count = 0;
    let cutIndex = remaining.length;
    let lastNewlineEnd = 0;
    let idx = 0;
    for (const cp of remaining) {
      const cpLen = cp.length;
      if (utf16Count + cpLen > limit) {
        cutIndex = idx;
        break;
      }
      utf16Count += cpLen;
      idx += cpLen;
      if (cp === '\n') {
        lastNewlineEnd = idx;
      }
    }
    if (cutIndex === 0) {
      const firstCp = Array.from(remaining)[0] ?? remaining.slice(0, 1);
      cutIndex = firstCp.length;
    } else if (cutIndex < remaining.length && lastNewlineEnd > Math.floor(cutIndex / 2)) {
      cutIndex = lastNewlineEnd;
    }
    out.push(remaining.slice(0, cutIndex));
    remaining = remaining.slice(cutIndex);
  }
  return out;
}

function formatLodyUriTargetLabel(rawUri: string, explicitLabel?: string): string {
  const label = explicitLabel?.trim().replace(/^@+/, '').trim() || '';
  try {
    const parsed = new URL(rawUri);
    if (parsed.protocol !== 'lody:') return label || rawUri;
    const segments = parsed.pathname.split('/').filter(Boolean);
    const kind = (parsed.hostname || segments[0] || '').trim().toLowerCase();
    const entityId = ((parsed.hostname ? segments[0] : segments[1]) ?? '').trim();
    const shortId = entityId.slice(0, 8);
    const customLabel = label && label !== entityId && label !== rawUri ? label : '';
    if (kind === 'session') {
      return customLabel
        ? shortId
          ? `${customLabel} [会话 #${shortId}]`
          : customLabel
        : shortId
          ? `[会话 #${shortId}]`
          : '[Lody 会话]';
    }
    if (customLabel) return shortId ? `${customLabel} [#${shortId}]` : customLabel;
    return kind && shortId ? `[Lody ${kind} #${shortId}]` : label || '[Lody 链接]';
  } catch {
    return label || '[Lody 链接]';
  }
}

export function formatPaOutboundTextForTelegram(text: string): string {
  if (!/lody:\/\//i.test(text)) return text;
  return text
    .replace(/\[([^\]\r\n]+)\]\((lody:\/\/[^)\s]+)\)/gi, (_m, label: string, uri: string) =>
      formatLodyUriTargetLabel(uri, label)
    )
    .replace(/lody:\/\/[^\s<>()[\]"'`]+/gi, (uri) => formatLodyUriTargetLabel(uri));
}

/** Structured outbound payload stored in `_meta.lody.paSay` on `lody_pa_say` tool calls. */
export const PaSayV1WirePayloadSchema = z.object({
  spokeId: z.string().trim().min(1).max(128),
  parts: z.array(z.string().max(64 * 1024)).max(32),
  replyTo: z.string().trim().min(1).max(256).optional(),
  react: z.string().trim().min(1).max(32).optional(),
  end: z.boolean().optional(),
});
export type PaSayV1WirePayload = z.infer<typeof PaSayV1WirePayloadSchema>;

export const PaSayPayloadSchema = PaSayV1WirePayloadSchema.extend({
  timestamp: z.string().min(1).max(64).optional(),
  sticker: PaStickerMetaSchema.optional(),
  tgReplyTo: z.string().trim().min(1).max(64).optional(),
  quote: z.string().min(1).max(TELEGRAM_MAX_QUOTE_UTF16_UNITS).optional(),
});
export type PaSayPayload = z.infer<typeof PaSayPayloadSchema>;

export function getPaSayStickerSyntheticPartIndex(
  payload: Pick<PaSayPayload, 'parts' | 'sticker'>
): number | undefined {
  const sticker = payload.sticker;
  if (!sticker) return undefined;
  if (
    typeof sticker.syntheticFallbackPartIndex === 'number' &&
    Number.isInteger(sticker.syntheticFallbackPartIndex) &&
    sticker.syntheticFallbackPartIndex >= 0 &&
    sticker.syntheticFallbackPartIndex < payload.parts.length
  ) {
    return sticker.syntheticFallbackPartIndex;
  }
  if (sticker.syntheticFallbackPart === true && payload.parts.length === 1) {
    return 0;
  }
  return undefined;
}

export function stripSyntheticStickerFallbackParts(
  payload: Pick<PaSayPayload, 'parts' | 'sticker'>
): string[] {
  const syntheticIdx = getPaSayStickerSyntheticPartIndex(payload);
  if (syntheticIdx === undefined) return [...payload.parts];
  return payload.parts.filter((_, idx) => idx !== syntheticIdx);
}

export function normalizePaSayWithStickerFallback(payload: PaSayPayload): {
  parts: string[];
  sticker?: PaStickerMeta;
} {
  if (!payload.sticker) {
    return { parts: payload.parts };
  }
  const existingIdx = getPaSayStickerSyntheticPartIndex(payload);
  if (existingIdx !== undefined) {
    return {
      parts: payload.parts,
      sticker: {
        ...payload.sticker,
        syntheticFallbackPartIndex: existingIdx,
        ...(existingIdx === 0 ? { syntheticFallbackPart: true } : {}),
      },
    };
  }
  if (payload.parts.length >= 32) {
    return { parts: payload.parts, sticker: payload.sticker };
  }
  const fallbackIdx = payload.parts.length;
  const fallbackText = formatPaStickerFallbackText(payload.sticker);
  return {
    parts: [...payload.parts, fallbackText],
    sticker: {
      ...payload.sticker,
      syntheticFallbackPartIndex: fallbackIdx,
      ...(fallbackIdx === 0 ? { syntheticFallbackPart: true } : {}),
    },
  };
}

export function getPaSayStickerTargetId(
  payload: Pick<PaSayPayload, 'spokeId' | 'parts' | 'sticker'>
): string | undefined {
  if (!payload.sticker) return undefined;
  const effectiveIdx = getPaSayStickerSyntheticPartIndex(payload) ?? payload.parts.length;
  return paSayPartTargetId(payload.spokeId, effectiveIdx);
}

export function stripPaSayForV1Wire(payload: PaSayPayload): PaSayV1WirePayload {
  const { parts: effectiveParts } = normalizePaSayWithStickerFallback(payload);
  return {
    spokeId: payload.spokeId,
    parts: effectiveParts,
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
  const normalizedSticker = normalizePaSayWithStickerFallback(paSay);
  const nextLody: Record<string, unknown> = {
    ...prevLody,
    paSay: {
      spokeId: paSay.spokeId,
      parts: normalizedSticker.parts,
      ...(paSay.replyTo ? { replyTo: paSay.replyTo } : {}),
      ...(paSay.react ? { react: paSay.react } : {}),
      ...(paSay.end ? { end: true } : {}),
    },
    ...(paSay.timestamp ? { paSayTimestamp: paSay.timestamp } : {}),
  };
  if (normalizedSticker.sticker) nextLody.paSaySticker = normalizedSticker.sticker;
  else delete nextLody.paSaySticker;
  if (paSay.tgReplyTo) nextLody.paSayTgReplyTo = paSay.tgReplyTo;
  else delete nextLody.paSayTgReplyTo;
  if (paSay.quote) nextLody.paSayQuote = paSay.quote;
  else delete nextLody.paSayQuote;
  return {
    ...prevMeta,
    lody: nextLody,
  };
}

export function paSayPartTargetId(spokeId: string, partIndex: number): string {
  return partIndex === 0 ? spokeId : `${spokeId}:${partIndex}`;
}

export type PaUserTurnKind = 'reaction_wake' | 'continue' | 'system_wake' | 'human';

export type PaUserTurnClassification =
  | { readonly kind: 'reaction_wake' }
  | { readonly kind: 'continue' }
  | { readonly kind: 'system_wake'; readonly label: string }
  | { readonly kind: 'human' };

export type PaUserTurnLike = {
  readonly id?: string;
  readonly role?: string;
  readonly author?: unknown;
  readonly items?: readonly MessageContent[];
  readonly inputConfig?: {
    readonly _lodyDeliveryKind?: string;
    readonly _lodyAutomation?: {
      readonly ruleId?: string;
      readonly eventRef?: string;
      readonly maintenance?: { readonly kind?: string };
    };
    readonly _lodyScheduleId?: string;
    readonly prompt?: string;
  };
  readonly scheduleRun?: unknown;
};

const PA_AGENT_SENDER_PREFIX = '[Lody] This message was sent by another agent';
const PA_SOURCE_SESSION_TITLE_RE = /^Source Session:\s*"([^"\r\n]+)"/m;
const PA_SCHEDULED_TEXT_PREFIX_RE =
  /^(?:Scheduled task:|\[Lody\]\s*Scheduled\b|\[Scheduled\s+task\])/i;
const PA_SCHEDULED_TITLE_LINE_RE = /^Scheduled task:\s*([^\r\n]+)/i;

function extractPaUserTurnPlainText(entry: PaUserTurnLike): string {
  const fromItems = (entry.items ?? [])
    .filter((item): item is Extract<MessageContent, { type: 'text' }> => item.type === 'text')
    .map((item) => item.text)
    .join('\n')
    .trim();
  if (fromItems) return fromItems;
  return typeof entry.inputConfig?.prompt === 'string' ? entry.inputConfig.prompt.trim() : '';
}

function extractSourceSessionTitle(text: string): string | undefined {
  const match = text.match(PA_SOURCE_SESSION_TITLE_RE);
  const title = match?.[1]?.trim();
  return title ? title.slice(0, 48) : undefined;
}

/**
 * Classify a user-role history entry in a PA conversation into:
 * - `'reaction_wake'`: internal `pa-react-*` reaction wake turn (hidden from stream)
 * - `'continue'`: explicit continue delivery marker
 * - `'system_wake'`: non-human automation / schedule / completion receipt / cross-agent message
 * - `'human'`: real human utterance
 */
export function classifyPaUserTurn(entry: PaUserTurnLike): PaUserTurnClassification {
  if (typeof entry.id === 'string' && entry.id.startsWith('pa-react-')) {
    return { kind: 'reaction_wake' };
  }
  if (entry.inputConfig?._lodyDeliveryKind === 'continue') {
    return { kind: 'continue' };
  }

  const text = extractPaUserTurnPlainText(entry);

  const hasCompletionId =
    typeof entry.id === 'string' &&
    (entry.id.startsWith('inbox:completion') || entry.id.includes(':inbox:completion'));
  const hasCompletionItem = Boolean(
    entry.items?.some(
      (item) => item.type === 'operation_completion' || item.type === 'operation_completion_batch'
    )
  );
  if (hasCompletionId || hasCompletionItem) {
    return { kind: 'system_wake', label: '子任务回执' };
  }

  if (entry.inputConfig?._lodyScheduleId || entry.scheduleRun) {
    const rawScheduleRun =
      entry.scheduleRun && typeof entry.scheduleRun === 'object'
        ? (entry.scheduleRun as { readonly title?: unknown })
        : undefined;
    const title = typeof rawScheduleRun?.title === 'string' ? rawScheduleRun.title.trim() : '';
    return {
      kind: 'system_wake',
      label: title ? `定时任务 · ${title.slice(0, 36)}` : '定时任务',
    };
  }

  if (entry.inputConfig?._lodyAutomation) {
    const auto = entry.inputConfig._lodyAutomation;
    if (auto.maintenance?.kind === 'compact') {
      return { kind: 'system_wake', label: '上下文整理' };
    }
    const hint = `${auto.ruleId ?? ''} ${auto.eventRef ?? ''}`.toLowerCase();
    if (hint.includes('schedule') || hint.includes('cron') || hint.includes('timer')) {
      return { kind: 'system_wake', label: '定时任务' };
    }
    return { kind: 'system_wake', label: '外部检查' };
  }

  if (entry.author !== undefined) {
    const parsedAuthor = readMessageAuthor(entry.author);
    if (parsedAuthor?.kind === 'human') {
      return { kind: 'human' };
    }
    const sourceTitle = extractSourceSessionTitle(text);
    if (sourceTitle) {
      return { kind: 'system_wake', label: sourceTitle };
    }
    if (parsedAuthor?.kind === 'agent') {
      const agentLabel = parsedAuthor.role?.name?.trim() || parsedAuthor.name?.trim();
      return {
        kind: 'system_wake',
        label: agentLabel ? agentLabel.slice(0, 48) : 'Agent 消息',
      };
    }
    if (parsedAuthor?.kind === 'system') {
      if (text.startsWith('Results returned by delegated work')) {
        return { kind: 'system_wake', label: '子任务回执' };
      }
      if (PA_SCHEDULED_TEXT_PREFIX_RE.test(text)) {
        const schedTitle = text.match(PA_SCHEDULED_TITLE_LINE_RE)?.[1]?.trim();
        return {
          kind: 'system_wake',
          label: schedTitle ? `定时任务 · ${schedTitle.slice(0, 36)}` : '定时任务',
        };
      }
      return { kind: 'system_wake', label: '外部检查' };
    }
    return { kind: 'system_wake', label: 'Agent 消息' };
  }

  if (text.startsWith('Results returned by delegated work')) {
    return { kind: 'system_wake', label: '子任务回执' };
  }

  if (text.startsWith(PA_AGENT_SENDER_PREFIX)) {
    return { kind: 'system_wake', label: extractSourceSessionTitle(text) ?? 'Agent 消息' };
  }

  if (PA_SCHEDULED_TEXT_PREFIX_RE.test(text)) {
    const schedTitle = text.match(PA_SCHEDULED_TITLE_LINE_RE)?.[1]?.trim();
    return {
      kind: 'system_wake',
      label: schedTitle ? `定时任务 · ${schedTitle.slice(0, 36)}` : '定时任务',
    };
  }

  return { kind: 'human' };
}

export const PA_SAY_SPLIT_THRESHOLD_CHARS = 280;
export const PA_SAY_MAX_SPLIT_PARTS = 16;

const MD_FENCE_OPEN_RE = /^[ \t]*(`{3,}|~{3,})(.*)$/;
const MD_LIST_ITEM_RE = /^[ \t]*(?:[-*+]|\d+[.)])\s+/;
const MD_INDENTED_CONT_RE = /^(?: {2,}|\t)\S/;
const MD_INDENTED_CODE_RE = /^(?: {4}|\t)\S/;
const MD_BLOCKQUOTE_RE = /^[ \t]*>/;
const MD_HEADING_RE = /^ {0,3}#{1,6}(?:\s|$)/;
const MD_TABLE_SEP_RE = /^\|?[\s:-]+\|[\s|:-]*$/;

function trimOuterBlankLines(text: string): string {
  const lines = text.replace(/\r\n/g, '\n').split('\n');
  let start = 0;
  while (start < lines.length && lines[start]!.trim().length === 0) {
    start += 1;
  }
  let end = lines.length;
  while (end > start && lines[end - 1]!.trim().length === 0) {
    end -= 1;
  }
  if (start >= end) return '';
  return lines.slice(start, end).join('\n');
}

function isMarkdownTableLine(line: string): boolean {
  const trimmed = line.trim();
  if (!trimmed.includes('|')) return false;
  return trimmed.startsWith('|') || trimmed.endsWith('|') || MD_TABLE_SEP_RE.test(trimmed);
}

function splitPartIntoAtomicMarkdownBlocks(text: string): string[] {
  const lines = text.split('\n');
  const rawBlocks: string[] = [];
  let currentLines: string[] = [];
  let fenceChar: '`' | '~' | null = null;
  let fenceLen = 0;

  const flushRaw = () => {
    let start = 0;
    while (start < currentLines.length && currentLines[start]!.trim().length === 0) {
      start += 1;
    }
    let end = currentLines.length;
    while (end > start && currentLines[end - 1]!.trim().length === 0) {
      end -= 1;
    }
    if (start < end) {
      rawBlocks.push(currentLines.slice(start, end).join('\n'));
    }
    currentLines = [];
  };

  for (const line of lines) {
    if (fenceChar !== null) {
      currentLines.push(line);
      const trimmed = line.trim();
      if (
        trimmed.length >= fenceLen &&
        trimmed.startsWith(fenceChar.repeat(fenceLen)) &&
        Array.from(trimmed).every((ch) => ch === fenceChar)
      ) {
        fenceChar = null;
        fenceLen = 0;
      }
      continue;
    }

    if (line.trim().length === 0) {
      flushRaw();
      continue;
    }

    const fenceMatch = line.match(MD_FENCE_OPEN_RE);
    if (fenceMatch && fenceMatch[1]) {
      const marker = fenceMatch[1];
      const info = fenceMatch[2] ?? '';
      if (marker[0] === '~' || !info.includes('`')) {
        fenceChar = marker[0] as '`' | '~';
        fenceLen = marker.length;
      }
    }
    currentLines.push(line);
  }
  flushRaw();

  if (rawBlocks.length <= 1) return rawBlocks;

  type AtomicBlock = {
    text: string;
    isList: boolean;
    endsWithHeading: boolean;
    endsWithBlockquote: boolean;
    endsWithTable: boolean;
    endsWithIndentedCode: boolean;
  };

  const describeBlock = (blockText: string): AtomicBlock => {
    const blockLines = blockText.split('\n');
    const first = blockLines[0] ?? '';
    const last = blockLines[blockLines.length - 1] ?? '';
    return {
      text: blockText,
      isList: MD_LIST_ITEM_RE.test(first) || MD_LIST_ITEM_RE.test(last),
      endsWithHeading: blockLines.length === 1 && MD_HEADING_RE.test(last),
      endsWithBlockquote: MD_BLOCKQUOTE_RE.test(last),
      endsWithTable: isMarkdownTableLine(last),
      endsWithIndentedCode: MD_INDENTED_CODE_RE.test(last),
    };
  };

  const atomic: AtomicBlock[] = [describeBlock(rawBlocks[0]!)];
  for (let i = 1; i < rawBlocks.length; i += 1) {
    const nextText = rawBlocks[i]!;
    const nextLines = nextText.split('\n');
    const nextFirst = nextLines[0] ?? '';
    const nextLast = nextLines[nextLines.length - 1] ?? '';
    const prev = atomic[atomic.length - 1]!;

    const mergeWithPrev =
      prev.endsWithHeading ||
      (prev.isList && (MD_LIST_ITEM_RE.test(nextFirst) || MD_INDENTED_CONT_RE.test(nextFirst))) ||
      (prev.endsWithBlockquote && MD_BLOCKQUOTE_RE.test(nextFirst)) ||
      (prev.endsWithTable && isMarkdownTableLine(nextFirst)) ||
      (prev.endsWithIndentedCode && MD_INDENTED_CODE_RE.test(nextFirst));

    if (mergeWithPrev) {
      const mergedText = `${prev.text}\n\n${nextText}`;
      atomic[atomic.length - 1] = {
        text: mergedText,
        isList: prev.isList || MD_LIST_ITEM_RE.test(nextLast),
        endsWithHeading: false,
        endsWithBlockquote: MD_BLOCKQUOTE_RE.test(nextLast),
        endsWithTable: isMarkdownTableLine(nextLast),
        endsWithIndentedCode: MD_INDENTED_CODE_RE.test(nextLast),
      };
    } else {
      atomic.push(describeBlock(nextText));
    }
  }

  return atomic.map((entry) => entry.text);
}

/**
 * Deterministically split oversized `lody_pa_say` parts (> 280 chars with blank-line paragraph
 * breaks) into conversational bubbles without breaking fenced code blocks, indented code blocks,
 * tight/loose lists, tables, blockquotes, or headings. Caps total output at `PA_SAY_MAX_SPLIT_PARTS` (16).
 */
export function splitOversizedPaSayParts(parts: readonly string[]): string[] {
  const normalized = parts
    .map((part) => trimOuterBlankLines(part))
    .filter((part) => part.length > 0);
  if (normalized.length === 0 || normalized.length >= PA_SAY_MAX_SPLIT_PARTS) {
    return normalized;
  }

  let extraSlots = PA_SAY_MAX_SPLIT_PARTS - normalized.length;
  const out: string[] = [];

  for (const part of normalized) {
    if (extraSlots <= 0 || part.length <= PA_SAY_SPLIT_THRESHOLD_CHARS || !part.includes('\n\n')) {
      out.push(part);
      continue;
    }

    const atomicBlocks = splitPartIntoAtomicMarkdownBlocks(part);
    if (atomicBlocks.length <= 1) {
      out.push(part);
      continue;
    }

    const maxBubbles = 1 + extraSlots;
    const bubbles: string[] = [];
    let current = atomicBlocks[0]!;
    for (let i = 1; i < atomicBlocks.length; i += 1) {
      const block = atomicBlocks[i]!;
      const mustMergeForCap = bubbles.length + 1 >= maxBubbles;
      if (mustMergeForCap || current.length + 2 + block.length <= PA_SAY_SPLIT_THRESHOLD_CHARS) {
        current = `${current}\n\n${block}`;
      } else {
        bubbles.push(current);
        current = block;
      }
    }
    bubbles.push(current);

    extraSlots -= bubbles.length - 1;
    out.push(...bubbles);
  }

  return out;
}

export type ParsedStreamingPaSayInput = {
  readonly parts: string[];
  readonly sticker?: string;
  readonly replyTo?: string;
  readonly quote?: string;
  readonly react?: string;
  readonly end?: boolean;
};

function isHexCharCode(code: number): boolean {
  return (
    (code >= 0x30 && code <= 0x39) ||
    (code >= 0x41 && code <= 0x46) ||
    (code >= 0x61 && code <= 0x66)
  );
}

function decodeStreamingJsonStringAt(
  src: string,
  startQuoteIdx: number
): { value: string; nextIndex: number; complete: boolean } {
  let out = '';
  let i = startQuoteIdx + 1;
  while (i < src.length) {
    const ch = src[i]!;
    if (ch === '"') {
      return { value: out, nextIndex: i + 1, complete: true };
    }
    if (ch === '\\') {
      if (i + 1 >= src.length) {
        return { value: out, nextIndex: src.length, complete: false };
      }
      const esc = src[i + 1]!;
      switch (esc) {
        case '"':
          out += '"';
          i += 2;
          break;
        case '\\':
          out += '\\';
          i += 2;
          break;
        case '/':
          out += '/';
          i += 2;
          break;
        case 'n':
          out += '\n';
          i += 2;
          break;
        case 'r':
          out += '\r';
          i += 2;
          break;
        case 't':
          out += '\t';
          i += 2;
          break;
        case 'b':
          out += '\b';
          i += 2;
          break;
        case 'f':
          out += '\f';
          i += 2;
          break;
        case 'u': {
          if (i + 6 > src.length) {
            return { value: out, nextIndex: src.length, complete: false };
          }
          const validHex =
            isHexCharCode(src.charCodeAt(i + 2)) &&
            isHexCharCode(src.charCodeAt(i + 3)) &&
            isHexCharCode(src.charCodeAt(i + 4)) &&
            isHexCharCode(src.charCodeAt(i + 5));
          if (!validHex) {
            i += 2;
            break;
          }
          const code = Number.parseInt(src.slice(i + 2, i + 6), 16);
          if (code >= 0xd800 && code <= 0xdbff) {
            if (i + 6 === src.length) {
              return { value: out, nextIndex: src.length, complete: false };
            }
            if (src[i + 6] === '\\') {
              if (i + 12 > src.length) {
                return { value: out, nextIndex: src.length, complete: false };
              }
              if (
                src[i + 7] === 'u' &&
                isHexCharCode(src.charCodeAt(i + 8)) &&
                isHexCharCode(src.charCodeAt(i + 9)) &&
                isHexCharCode(src.charCodeAt(i + 10)) &&
                isHexCharCode(src.charCodeAt(i + 11))
              ) {
                const low = Number.parseInt(src.slice(i + 8, i + 12), 16);
                if (low >= 0xdc00 && low <= 0xdfff) {
                  out += String.fromCharCode(code, low);
                  i += 12;
                  break;
                }
              }
            }
          }
          out += String.fromCharCode(code);
          i += 6;
          break;
        }
        default:
          out += esc;
          i += 2;
          break;
      }
      continue;
    }
    out += ch;
    i += 1;
  }
  return { value: out, nextIndex: src.length, complete: false };
}

function skipJsonWhitespace(src: string, index: number): number {
  let i = index;
  while (i < src.length) {
    const code = src.charCodeAt(i);
    if (code === 0x20 || code === 0x09 || code === 0x0a || code === 0x0d) {
      i += 1;
    } else {
      break;
    }
  }
  return i;
}

function skipStreamingJsonValue(src: string, startIdx: number): number {
  let i = skipJsonWhitespace(src, startIdx);
  if (i >= src.length) return src.length;
  const first = src[i]!;
  if (first === '"') {
    return decodeStreamingJsonStringAt(src, i).nextIndex;
  }
  if (first === '{' || first === '[') {
    let depth = 0;
    while (i < src.length) {
      const ch = src[i]!;
      if (ch === '"') {
        i = decodeStreamingJsonStringAt(src, i).nextIndex;
        continue;
      }
      if (ch === '{' || ch === '[') {
        depth += 1;
      } else if (ch === '}' || ch === ']') {
        depth -= 1;
        if (depth <= 0) return i + 1;
      }
      i += 1;
    }
    return src.length;
  }
  while (i < src.length) {
    const ch = src[i]!;
    if (
      ch === ',' ||
      ch === '}' ||
      ch === ']' ||
      ch === ' ' ||
      ch === '\t' ||
      ch === '\n' ||
      ch === '\r'
    ) {
      break;
    }
    i += 1;
  }
  return i;
}

const MAX_STREAMING_JSON_WRAP_DEPTH = 4;

function scanStreamingPaSayJsonAt(
  src: string,
  startIdx: number,
  depth: number
): { parsed: ParsedStreamingPaSayInput | null; nextIndex: number } {
  let i = skipJsonWhitespace(src, startIdx);
  if (i >= src.length || src[i] !== '{') return { parsed: null, nextIndex: i };
  i += 1;

  const parts: string[] = [];
  let sticker: string | undefined;
  let replyTo: string | undefined;
  let quote: string | undefined;
  let react: string | undefined;
  let end: boolean | undefined;
  let nestedFromEnvelope: ParsedStreamingPaSayInput | null = null;

  while (i < src.length) {
    const loopStart = i;
    i = skipJsonWhitespace(src, i);
    if (i < src.length && src[i] === ',') {
      i += 1;
      continue;
    }
    if (i >= src.length) break;
    if (src[i] === '}') {
      i += 1;
      break;
    }
    if (src[i] !== '"') break;

    const key = decodeStreamingJsonStringAt(src, i);
    if (!key.complete) {
      i = key.nextIndex;
      break;
    }
    i = skipJsonWhitespace(src, key.nextIndex);
    if (i >= src.length || src[i] !== ':') break;
    i = skipJsonWhitespace(src, i + 1);
    if (i >= src.length) break;

    if (key.value === 'parts' && src[i] === '[') {
      i += 1;
      while (i < src.length) {
        const arrLoopStart = i;
        i = skipJsonWhitespace(src, i);
        if (i < src.length && src[i] === ',') {
          i += 1;
          continue;
        }
        if (i >= src.length) break;
        if (src[i] === ']') {
          i += 1;
          break;
        }
        if (src[i] === '"') {
          const elem = decodeStreamingJsonStringAt(src, i);
          const cleaned = trimOuterBlankLines(elem.value);
          if (cleaned.length > 0) {
            parts.push(cleaned);
          }
          i = elem.nextIndex;
          if (!elem.complete) break;
        } else {
          const next = skipStreamingJsonValue(src, i);
          if (next <= i) break;
          i = next;
        }
        if (i <= arrLoopStart) break;
      }
      if (i <= loopStart) break;
      continue;
    }

    if (
      (key.value === 'arguments' || key.value === 'argumentsJson') &&
      depth < MAX_STREAMING_JSON_WRAP_DEPTH
    ) {
      if (src[i] === '"') {
        const val = decodeStreamingJsonStringAt(src, i);
        i = val.nextIndex;
        const inner = scanStreamingPaSayJsonAt(val.value, 0, depth + 1).parsed;
        if (inner && !nestedFromEnvelope) {
          nestedFromEnvelope = inner;
        }
        if (!val.complete) break;
        continue;
      }
      if (key.value === 'arguments' && src[i] === '{') {
        const inner = scanStreamingPaSayJsonAt(src, i, depth + 1);
        if (inner.parsed && !nestedFromEnvelope) {
          nestedFromEnvelope = inner.parsed;
        }
        if (inner.nextIndex <= i) break;
        i = inner.nextIndex;
        continue;
      }
    }

    if (key.value === 'sticker' && src[i] === '"') {
      const val = decodeStreamingJsonStringAt(src, i);
      i = val.nextIndex;
      if (val.complete && isValidRawTelegramStickerFileId(val.value)) {
        sticker = val.value;
      }
      if (!val.complete) break;
      continue;
    }

    if (key.value === 'replyTo' && src[i] === '"') {
      const val = decodeStreamingJsonStringAt(src, i);
      i = val.nextIndex;
      if (val.complete && val.value.trim().length > 0) {
        replyTo = val.value.trim();
      }
      if (!val.complete) break;
      continue;
    }

    if (key.value === 'quote' && src[i] === '"') {
      const val = decodeStreamingJsonStringAt(src, i);
      i = val.nextIndex;
      if (val.complete) {
        const normalizedQuote = normalizePaOutboundQuote(val.value);
        if (normalizedQuote) quote = normalizedQuote;
      }
      if (!val.complete) break;
      continue;
    }

    if (key.value === 'react' && src[i] === '"') {
      const val = decodeStreamingJsonStringAt(src, i);
      i = val.nextIndex;
      if (val.complete && val.value.trim().length > 0) {
        react = val.value.trim();
      }
      if (!val.complete) break;
      continue;
    }

    if (key.value === 'end') {
      if (src.startsWith('true', i)) {
        const after = src[i + 4];
        if (
          after === undefined ||
          after === ',' ||
          after === '}' ||
          after === ' ' ||
          after === '\t' ||
          after === '\n' ||
          after === '\r'
        ) {
          end = true;
          i += 4;
          continue;
        }
      }
      const next = skipStreamingJsonValue(src, i);
      if (next <= i) break;
      i = next;
      continue;
    }

    const next = skipStreamingJsonValue(src, i);
    if (next <= i) break;
    i = next;
    if (i <= loopStart) break;
  }

  const direct: ParsedStreamingPaSayInput | null =
    parts.length > 0 || sticker || react || end
      ? {
          parts,
          ...(sticker ? { sticker } : {}),
          ...(replyTo ? { replyTo } : {}),
          ...(quote ? { quote } : {}),
          ...(react ? { react } : {}),
          ...(end ? { end: true } : {}),
        }
      : null;

  return {
    parsed: direct ?? nestedFromEnvelope,
    nextIndex: i,
  };
}

function scanStreamingPaSayJson(src: string): ParsedStreamingPaSayInput | null {
  return scanStreamingPaSayJsonAt(src, 0, 0).parsed;
}

export function parseStreamingPaSayInput(rawInput: unknown): ParsedStreamingPaSayInput | null {
  if (typeof rawInput === 'string') {
    return scanStreamingPaSayJson(rawInput);
  }
  const record = asRecord(rawInput);
  if (!record) return null;

  if (isCodexEnvelope(record)) {
    const wrapped = record['arguments'] ?? record['argumentsJson'];
    return wrapped !== undefined ? parseStreamingPaSayInput(wrapped) : null;
  }

  if (typeof record['argumentsJson'] === 'string') {
    const parsed = parseStreamingPaSayInput(record['argumentsJson']);
    if (parsed) return parsed;
  }

  if (typeof record['arguments'] === 'string' || asRecord(record['arguments'])) {
    const parsed = parseStreamingPaSayInput(record['arguments']);
    if (parsed) return parsed;
  }

  const parts = Array.isArray(record['parts'])
    ? record['parts']
        .filter((part): part is string => typeof part === 'string')
        .map((part) => trimOuterBlankLines(part))
        .filter((part) => part.length > 0)
    : [];
  const sticker = isValidRawTelegramStickerFileId(record['sticker'])
    ? record['sticker']
    : undefined;
  const replyTo =
    typeof record['replyTo'] === 'string' && record['replyTo'].trim().length > 0
      ? record['replyTo'].trim()
      : undefined;
  const quote = normalizePaOutboundQuote(record['quote']) ?? undefined;
  const react =
    typeof record['react'] === 'string' && record['react'].trim().length > 0
      ? record['react'].trim()
      : undefined;
  const end = record['end'] === true ? true : undefined;

  if (parts.length === 0 && !sticker && !react && !end) return null;
  return {
    parts,
    ...(sticker ? { sticker } : {}),
    ...(replyTo ? { replyTo } : {}),
    ...(quote ? { quote } : {}),
    ...(react ? { react } : {}),
    ...(end ? { end: true } : {}),
  };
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

const normalizePaSaySticker = (value: unknown): PaStickerMeta | undefined => {
  if (!value) return undefined;
  const parsed = PaStickerMetaSchema.safeParse(value);
  return parsed.success ? parsed.data : undefined;
};

const normalizePaSayTgReplyTo = (value: unknown): string | undefined => {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > 64) return undefined;
  return trimmed;
};

const normalizePaSayQuote = (value: unknown): string | undefined =>
  normalizePaOutboundQuote(value) ?? undefined;

/** Parse a `PaSayPayload` from a `_meta.lody.paSay` dictionary, reading sibling `_meta.lody` extensions if present. */
export function parsePaSayFromMeta(meta: unknown): PaSayPayload | null {
  const lody = asRecord(asRecord(meta)?.lody);
  return lody?.paSay ? parsePaSayFromRecord(lody) : null;
}

type PaSayToolCallLike = Pick<
  Extract<MessageContent, { type: 'tool_call' }>,
  | 'toolCallId'
  | 'title'
  | 'toolName'
  | 'rawInput'
  | 'rawOutput'
  | 'content'
  | '_meta'
  | 'status'
  | 'recordedAtMs'
>;

type ResolvedPaSayFromToolCall = {
  payload: PaSayPayload;
  authoritative: boolean;
  interactive: boolean;
  synthetic: boolean;
};

function pickEarlierPaSayTimestamp(
  a: string | undefined,
  b: string | undefined
): string | undefined {
  const aMs = a ? Date.parse(a) : Number.NaN;
  const bMs = b ? Date.parse(b) : Number.NaN;
  const aValid = Number.isFinite(aMs);
  const bValid = Number.isFinite(bMs);
  if (aValid && bValid) {
    return aMs <= bMs ? a : b;
  }
  if (aValid) return a;
  if (bValid) return b;
  return a ?? b;
}

function parsePaSayFromRecord(record: Record<string, unknown>): PaSayPayload | null {
  const parsed = PaSayPayloadSchema.safeParse(record.paSay ?? record);
  if (!parsed.success) return null;
  const timestamp =
    normalizePaSayTimestamp(record.paSayTimestamp) ??
    normalizePaSayTimestamp(parsed.data.timestamp);
  const rawSticker = normalizePaSaySticker(record.paSaySticker) ?? parsed.data.sticker;
  const tgReplyTo =
    normalizePaSayTgReplyTo(record.paSayTgReplyTo) ??
    normalizePaSayTgReplyTo(parsed.data.tgReplyTo);
  const quote = normalizePaSayQuote(record.paSayQuote) ?? normalizePaSayQuote(parsed.data.quote);
  const normalized = normalizePaSayWithStickerFallback({
    ...parsed.data,
    ...(rawSticker ? { sticker: rawSticker } : {}),
  });
  return {
    spokeId: parsed.data.spokeId,
    parts: normalized.parts,
    ...(parsed.data.replyTo ? { replyTo: parsed.data.replyTo } : {}),
    ...(parsed.data.react ? { react: parsed.data.react } : {}),
    ...(parsed.data.end ? { end: true } : {}),
    ...(timestamp ? { timestamp } : {}),
    ...(normalized.sticker ? { sticker: normalized.sticker } : {}),
    ...(tgReplyTo ? { tgReplyTo } : {}),
    ...(quote ? { quote } : {}),
  };
}

function preservePaSayExtensions(
  source: PaSayPayload,
  overrides: { parts?: string[]; timestamp?: string }
): PaSayPayload {
  const normalized = normalizePaSayWithStickerFallback(source);
  const effectiveTimestamp = overrides.timestamp ?? source.timestamp;
  return {
    spokeId: source.spokeId,
    parts: overrides.parts !== undefined ? overrides.parts : normalized.parts,
    ...(source.replyTo ? { replyTo: source.replyTo } : {}),
    ...(source.react ? { react: source.react } : {}),
    ...(source.end ? { end: true } : {}),
    ...(effectiveTimestamp ? { timestamp: effectiveTimestamp } : {}),
    ...(normalized.sticker ? { sticker: normalized.sticker } : {}),
    ...(source.tgReplyTo ? { tgReplyTo: source.tgReplyTo } : {}),
    ...(source.quote ? { quote: source.quote } : {}),
  };
}

function resolvePaSayFromToolCall(toolCall: PaSayToolCallLike): ResolvedPaSayFromToolCall | null {
  if (toolCall.status === 'failed') return null;
  const isSynthetic = toolCall.toolCallId.startsWith('pa_say_');
  const isCompleted = toolCall.status === 'completed';
  const fromMeta = parsePaSayFromMeta(toolCall._meta);
  const fromMetaAuthoritative =
    fromMeta !== null && (isSynthetic || !isProvisionalPaSay(fromMeta, toolCall.toolCallId));
  if (fromMetaAuthoritative) {
    return {
      payload: fromMeta,
      authoritative: true,
      interactive: true,
      synthetic: isSynthetic,
    };
  }
  if (!isPaSayToolCall(toolCall)) {
    return fromMeta
      ? {
          payload: preservePaSayExtensions(fromMeta, {
            parts: isCompleted ? fromMeta.parts : splitOversizedPaSayParts(fromMeta.parts),
          }),
          authoritative: false,
          interactive: isCompleted,
          synthetic: isSynthetic,
        }
      : null;
  }

  const metaLody = asRecord(asRecord(toolCall._meta)?.lody);
  const siblingTimestamp = fromMeta?.timestamp ?? normalizePaSayTimestamp(metaLody?.paSayTimestamp);
  const siblingSticker = fromMeta?.sticker ?? normalizePaSaySticker(metaLody?.paSaySticker);
  const siblingTgReplyTo = fromMeta?.tgReplyTo ?? normalizePaSayTgReplyTo(metaLody?.paSayTgReplyTo);
  const siblingQuote = fromMeta?.quote ?? normalizePaSayQuote(metaLody?.paSayQuote);

  const mergeWithSiblingMeta = (parsed: PaSayPayload): PaSayPayload => {
    const mergedTimestamp = pickEarlierPaSayTimestamp(siblingTimestamp, parsed.timestamp);
    return preservePaSayExtensions(
      {
        ...parsed,
        ...((parsed.sticker ?? siblingSticker)
          ? { sticker: parsed.sticker ?? siblingSticker }
          : {}),
        ...((parsed.tgReplyTo ?? siblingTgReplyTo)
          ? { tgReplyTo: parsed.tgReplyTo ?? siblingTgReplyTo }
          : {}),
        ...((parsed.quote ?? siblingQuote) ? { quote: parsed.quote ?? siblingQuote } : {}),
      },
      { timestamp: mergedTimestamp }
    );
  };

  const rawOut = asRecord(toolCall.rawOutput);
  if (rawOut) {
    const parsedOut = parsePaSayFromRecord(rawOut);
    if (parsedOut) {
      return {
        payload: mergeWithSiblingMeta(parsedOut),
        authoritative: true,
        interactive: true,
        synthetic: isSynthetic,
      };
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
              return {
                payload: mergeWithSiblingMeta(parsed),
                authoritative: true,
                interactive: true,
                synthetic: isSynthetic,
              };
            }
          }
        } catch {
          continue;
        }
      }
    }
  }

  const streamedInput =
    parseStreamingPaSayInput(toolCall.rawInput) ??
    parseStreamingPaSayInput(toolArguments(toolCall));
  if (streamedInput) {
    const rawParts = isCompleted
      ? streamedInput.parts
      : splitOversizedPaSayParts(streamedInput.parts);
    const rawProvisionalSticker: PaStickerMeta | undefined = streamedInput.sticker
      ? { fileId: streamedInput.sticker }
      : siblingSticker;
    const normalizedProvisional = normalizePaSayWithStickerFallback({
      spokeId: provisionalPaSaySpokeId(toolCall.toolCallId),
      parts: rawParts,
      ...(rawProvisionalSticker ? { sticker: rawProvisionalSticker } : {}),
    });
    const parts = normalizedProvisional.parts;
    const provisionalSticker = normalizedProvisional.sticker;
    if (parts.length > 0 || provisionalSticker || streamedInput.react || streamedInput.end) {
      return {
        payload: {
          spokeId: provisionalPaSaySpokeId(toolCall.toolCallId),
          parts,
          ...(streamedInput.replyTo ? { replyTo: streamedInput.replyTo } : {}),
          ...((streamedInput.quote ?? siblingQuote)
            ? { quote: streamedInput.quote ?? siblingQuote }
            : {}),
          ...(streamedInput.react ? { react: streamedInput.react } : {}),
          ...(streamedInput.end ? { end: true } : {}),
          ...(siblingTimestamp ? { timestamp: siblingTimestamp } : {}),
          ...(provisionalSticker ? { sticker: provisionalSticker } : {}),
          ...(siblingTgReplyTo ? { tgReplyTo: siblingTgReplyTo } : {}),
        },
        authoritative: false,
        interactive: isCompleted,
        synthetic: isSynthetic,
      };
    }
  }

  if (fromMeta) {
    return {
      payload: preservePaSayExtensions(fromMeta, {
        parts: isCompleted ? fromMeta.parts : splitOversizedPaSayParts(fromMeta.parts),
        timestamp: siblingTimestamp,
      }),
      authoritative: false,
      interactive: isCompleted,
      synthetic: isSynthetic,
    };
  }
  return null;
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
  const realParts = stripSyntheticStickerFallbackParts(payload);
  return JSON.stringify([
    realParts.map((part) => part.trim()),
    payload.sticker?.fileId ?? '',
    payload.replyTo ?? '',
    payload.quote ?? '',
    payload.react ? normalizeTelegramReactionEmoji(payload.react) : '',
    payload.end === true,
  ]);
}

function normalizePaSayComparableText(parts: readonly string[]): string {
  return parts
    .map((part) => part.replace(/\r\n/g, '\n').trim())
    .filter((part) => part.length > 0)
    .join(' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export type PaSayProvisionalMatchQuality = 'exact' | 'normalized_exact' | 'prefix' | 'none';

export function classifyProvisionalPaSayMatch(
  provisional: PaSayPayload,
  authoritative: PaSayPayload
): PaSayProvisionalMatchQuality {
  if (paSayContentSignature(provisional) === paSayContentSignature(authoritative)) {
    return 'exact';
  }
  if (
    provisional.replyTo &&
    authoritative.replyTo &&
    provisional.replyTo !== authoritative.replyTo &&
    provisional.replyTo !== authoritative.tgReplyTo
  ) {
    return 'none';
  }
  if (
    provisional.react &&
    normalizeTelegramReactionEmoji(provisional.react) !==
      normalizeTelegramReactionEmoji(authoritative.react ?? '')
  ) {
    return 'none';
  }
  if (provisional.sticker?.fileId && provisional.sticker.fileId !== authoritative.sticker?.fileId) {
    return 'none';
  }
  if (provisional.quote && authoritative.quote && provisional.quote !== authoritative.quote) {
    return 'none';
  }
  if (provisional.end === true && authoritative.end !== true) {
    return 'none';
  }
  const provRealParts = stripSyntheticStickerFallbackParts(provisional);
  const authRealParts = stripSyntheticStickerFallbackParts(authoritative);
  if (
    Boolean(provisional.sticker?.fileId) &&
    Boolean(authoritative.sticker?.fileId) &&
    provRealParts.length === 0 &&
    authRealParts.length === 0 &&
    provisional.sticker?.fileId === authoritative.sticker?.fileId
  ) {
    return 'normalized_exact';
  }
  const provText = normalizePaSayComparableText(provRealParts);
  const authText = normalizePaSayComparableText(authRealParts);
  if (provText.length > 0 && authText.length > 0) {
    if (authText === provText) return 'normalized_exact';
    if (authText.startsWith(provText)) return 'prefix';
  }
  return 'none';
}

/**
 * Match a streaming/provisional `lody_pa_say` payload against a committed authoritative one via
 * exact signature, normalized full text (invariant to part splitting), or streaming prefix.
 */
export function doesProvisionalPaSayMatchAuthoritative(
  provisional: PaSayPayload,
  authoritative: PaSayPayload
): boolean {
  return classifyProvisionalPaSayMatch(provisional, authoritative) !== 'none';
}

export type PaSayProvisionalCandidate<T = unknown> = {
  readonly item: T;
  readonly payload: PaSayPayload | null;
  readonly isInProgress?: boolean;
};

export function selectProvisionalPaSayMatchIndex<T>(
  candidates: readonly PaSayProvisionalCandidate<T>[],
  authoritative: PaSayPayload,
  options?: { allowPrefix?: boolean; allowSoleEmptyInProgress?: boolean }
): number {
  const allowPrefix = options?.allowPrefix ?? true;
  const allowSoleEmpty = options?.allowSoleEmptyInProgress ?? false;

  for (let idx = 0; idx < candidates.length; idx += 1) {
    const payload = candidates[idx]!.payload;
    if (payload && classifyProvisionalPaSayMatch(payload, authoritative) === 'exact') {
      return idx;
    }
  }

  for (let idx = 0; idx < candidates.length; idx += 1) {
    const payload = candidates[idx]!.payload;
    if (payload && classifyProvisionalPaSayMatch(payload, authoritative) === 'normalized_exact') {
      return idx;
    }
  }

  const prefixIndices: number[] = [];
  const emptyInProgressIndices: number[] = [];
  for (let idx = 0; idx < candidates.length; idx += 1) {
    const candidate = candidates[idx]!;
    if (candidate.payload === null) {
      if (candidate.isInProgress) emptyInProgressIndices.push(idx);
      continue;
    }
    if (classifyProvisionalPaSayMatch(candidate.payload, authoritative) === 'prefix') {
      prefixIndices.push(idx);
    }
  }

  if (allowPrefix && prefixIndices.length === 1 && emptyInProgressIndices.length === 0) {
    return prefixIndices[0]!;
  }

  if (allowSoleEmpty && prefixIndices.length === 0 && emptyInProgressIndices.length === 1) {
    return emptyInProgressIndices[0]!;
  }

  return -1;
}

export type ResolvedPaSayTimelineItem = {
  readonly itemIndex: number;
  readonly toolCallId: string;
  readonly say: PaSayPayload;
  readonly authoritative: boolean;
  readonly interactive: boolean;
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
    interactive: boolean;
    synthetic: boolean;
    isInProgress: boolean;
    recordedAtIso?: string;
    signature: string;
  };
  type EmptyInProgressEntry = {
    itemIndex: number;
    toolCallId: string;
    recordedAtIso?: string;
  };
  const extracted: ExtractedEntry[] = [];
  const seenToolCallIds = new Map<string, number>();
  const emptyInProgressByToolCallId = new Map<string, EmptyInProgressEntry>();

  for (let itemIndex = 0; itemIndex < items.length; itemIndex += 1) {
    const item = items[itemIndex]!;
    if (item.type !== 'tool_call') continue;
    if (item.status === 'failed') {
      emptyInProgressByToolCallId.delete(item.toolCallId);
      continue;
    }
    const recordedAtIso =
      typeof item.recordedAtMs === 'number' && Number.isFinite(item.recordedAtMs)
        ? new Date(item.recordedAtMs).toISOString()
        : undefined;
    const resolved = resolvePaSayFromToolCall(item);
    if (!resolved) {
      if (
        !seenToolCallIds.has(item.toolCallId) &&
        !item.toolCallId.startsWith('pa_say_') &&
        isPaSayToolCall(item)
      ) {
        if (item.status !== 'completed') {
          const prevEmpty = emptyInProgressByToolCallId.get(item.toolCallId);
          emptyInProgressByToolCallId.set(item.toolCallId, {
            itemIndex: prevEmpty ? prevEmpty.itemIndex : itemIndex,
            toolCallId: item.toolCallId,
            recordedAtIso: pickEarlierPaSayTimestamp(prevEmpty?.recordedAtIso, recordedAtIso),
          });
        } else {
          emptyInProgressByToolCallId.delete(item.toolCallId);
        }
      }
      continue;
    }
    emptyInProgressByToolCallId.delete(item.toolCallId);
    const entry: ExtractedEntry = {
      itemIndex,
      toolCallId: item.toolCallId,
      payload: resolved.payload,
      authoritative: resolved.authoritative,
      interactive: resolved.interactive,
      synthetic: resolved.synthetic,
      isInProgress: item.status !== 'completed',
      recordedAtIso,
      signature: paSayContentSignature(resolved.payload),
    };
    const existingIdx = seenToolCallIds.get(item.toolCallId);
    if (existingIdx !== undefined) {
      const prev = extracted[existingIdx]!;
      const preferNext = entry.authoritative || !prev.authoritative;
      const chosen = preferNext ? entry : prev;
      const other = preferNext ? prev : entry;
      const mergedTimestamp = pickEarlierPaSayTimestamp(
        prev.payload.timestamp,
        entry.payload.timestamp
      );
      extracted[existingIdx] = {
        ...chosen,
        itemIndex: prev.itemIndex,
        interactive: prev.interactive || entry.interactive,
        recordedAtIso: pickEarlierPaSayTimestamp(prev.recordedAtIso, entry.recordedAtIso),
        payload: preservePaSayExtensions(
          {
            ...chosen.payload,
            ...((chosen.payload.sticker ?? other.payload.sticker)
              ? { sticker: chosen.payload.sticker ?? other.payload.sticker }
              : {}),
            ...((chosen.payload.tgReplyTo ?? other.payload.tgReplyTo)
              ? { tgReplyTo: chosen.payload.tgReplyTo ?? other.payload.tgReplyTo }
              : {}),
          },
          { timestamp: mergedTimestamp }
        ),
      };
      void other;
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
    const mergedTimestamp = pickEarlierPaSayTimestamp(
      chosen.payload.timestamp,
      other.payload.timestamp
    );
    bySpokeId[existingIdx] = {
      ...chosen,
      itemIndex: Math.min(prev.itemIndex, entry.itemIndex),
      interactive: prev.interactive || entry.interactive,
      recordedAtIso: pickEarlierPaSayTimestamp(prev.recordedAtIso, entry.recordedAtIso),
      payload: preservePaSayExtensions(
        {
          ...chosen.payload,
          ...((chosen.payload.sticker ?? other.payload.sticker)
            ? { sticker: chosen.payload.sticker ?? other.payload.sticker }
            : {}),
          ...((chosen.payload.tgReplyTo ?? other.payload.tgReplyTo)
            ? { tgReplyTo: chosen.payload.tgReplyTo ?? other.payload.tgReplyTo }
            : {}),
        },
        { timestamp: mergedTimestamp }
      ),
    };
  }

  const emptyInProgressList = [...emptyInProgressByToolCallId.values()];
  const consumedEmptyIndices = new Set<number>();
  const consumedProvisionals = new Set<number>();
  const matchedSynthetics = new Set<number>();
  const deferredSynthetics = new Set<number>();
  const itemIndexOverrides = new Map<number, number>();
  const toolCallIdOverrides = new Map<number, string>();
  const timestampOverrides = new Map<number, string>();

  const applySyntheticMatch = (authIdx: number, matchIdx: number) => {
    const auth = bySpokeId[authIdx]!;
    const matched = bySpokeId[matchIdx]!;
    matchedSynthetics.add(authIdx);
    consumedProvisionals.add(matchIdx);
    itemIndexOverrides.set(authIdx, Math.min(auth.itemIndex, matched.itemIndex));
    toolCallIdOverrides.set(authIdx, matched.toolCallId);
    const provisionalTs = pickEarlierPaSayTimestamp(
      matched.payload.timestamp,
      matched.recordedAtIso
    );
    const mergedTs = pickEarlierPaSayTimestamp(provisionalTs, auth.payload.timestamp);
    if (mergedTs && mergedTs !== auth.payload.timestamp) {
      timestampOverrides.set(authIdx, mergedTs);
    }
  };

  const applySyntheticEmptyMatch = (authIdx: number, emptyIdx: number) => {
    const auth = bySpokeId[authIdx]!;
    const empty = emptyInProgressList[emptyIdx]!;
    matchedSynthetics.add(authIdx);
    consumedEmptyIndices.add(emptyIdx);
    itemIndexOverrides.set(authIdx, Math.min(auth.itemIndex, empty.itemIndex));
    toolCallIdOverrides.set(authIdx, empty.toolCallId);
    const mergedTs = pickEarlierPaSayTimestamp(empty.recordedAtIso, auth.payload.timestamp);
    if (mergedTs && mergedTs !== auth.payload.timestamp) {
      timestampOverrides.set(authIdx, mergedTs);
    }
  };

  for (let authIdx = 0; authIdx < bySpokeId.length; authIdx += 1) {
    const auth = bySpokeId[authIdx]!;
    if (!auth.authoritative || !auth.synthetic) continue;
    const candidateEntries: Array<{ idx: number; entry: ExtractedEntry }> = [];
    for (let idx = 0; idx < bySpokeId.length; idx += 1) {
      const candidate = bySpokeId[idx]!;
      if (
        idx === authIdx ||
        candidate.authoritative ||
        candidate.synthetic ||
        consumedProvisionals.has(idx)
      ) {
        continue;
      }
      candidateEntries.push({ idx, entry: candidate });
    }
    const matchedLocal = selectProvisionalPaSayMatchIndex(
      candidateEntries.map(({ entry }) => ({
        item: entry,
        payload: entry.payload,
        isInProgress: entry.isInProgress,
      })),
      auth.payload,
      { allowPrefix: false }
    );
    if (matchedLocal >= 0) {
      applySyntheticMatch(authIdx, candidateEntries[matchedLocal]!.idx);
    }
  }

  for (let authIdx = 0; authIdx < bySpokeId.length; authIdx += 1) {
    const auth = bySpokeId[authIdx]!;
    if (!auth.authoritative || !auth.synthetic || matchedSynthetics.has(authIdx)) continue;
    type CombinedRef =
      | { kind: 'non_empty'; bySpokeIdx: number; entry: ExtractedEntry }
      | { kind: 'empty'; emptyIdx: number; empty: EmptyInProgressEntry };
    const combinedRefs: CombinedRef[] = [];
    for (let idx = 0; idx < bySpokeId.length; idx += 1) {
      const candidate = bySpokeId[idx]!;
      if (
        idx === authIdx ||
        candidate.authoritative ||
        candidate.synthetic ||
        consumedProvisionals.has(idx)
      ) {
        continue;
      }
      combinedRefs.push({ kind: 'non_empty', bySpokeIdx: idx, entry: candidate });
    }
    for (let eIdx = 0; eIdx < emptyInProgressList.length; eIdx += 1) {
      if (consumedEmptyIndices.has(eIdx)) continue;
      combinedRefs.push({ kind: 'empty', emptyIdx: eIdx, empty: emptyInProgressList[eIdx]! });
    }
    const matchedLocal = selectProvisionalPaSayMatchIndex<CombinedRef>(
      combinedRefs.map((ref): PaSayProvisionalCandidate<CombinedRef> =>
        ref.kind === 'non_empty'
          ? {
              item: ref,
              payload: ref.entry.payload,
              isInProgress: ref.entry.isInProgress,
            }
          : {
              item: ref,
              payload: null,
              isInProgress: true,
            }
      ),
      auth.payload,
      { allowPrefix: true, allowSoleEmptyInProgress: true }
    );
    if (matchedLocal >= 0) {
      const chosen = combinedRefs[matchedLocal]!;
      if (chosen.kind === 'non_empty') {
        applySyntheticMatch(authIdx, chosen.bySpokeIdx);
      } else {
        applySyntheticEmptyMatch(authIdx, chosen.emptyIdx);
      }
      continue;
    }

    let inProgressPrefixCount = 0;
    let unclaimedEmptyCount = 0;
    for (const ref of combinedRefs) {
      if (ref.kind === 'empty') {
        unclaimedEmptyCount += 1;
      } else if (
        ref.entry.isInProgress &&
        classifyProvisionalPaSayMatch(ref.entry.payload, auth.payload) === 'prefix'
      ) {
        inProgressPrefixCount += 1;
      }
    }
    if (inProgressPrefixCount >= 1 && inProgressPrefixCount + unclaimedEmptyCount >= 2) {
      deferredSynthetics.add(authIdx);
    }
  }

  const out: ResolvedPaSayTimelineItem[] = [];
  for (let idx = 0; idx < bySpokeId.length; idx += 1) {
    if (consumedProvisionals.has(idx) || deferredSynthetics.has(idx)) continue;
    const entry = bySpokeId[idx]!;
    const overrideTs = timestampOverrides.get(idx);
    out.push({
      itemIndex: itemIndexOverrides.get(idx) ?? entry.itemIndex,
      toolCallId: toolCallIdOverrides.get(idx) ?? entry.toolCallId,
      say: overrideTs ? { ...entry.payload, timestamp: overrideTs } : entry.payload,
      authoritative: entry.authoritative,
      interactive: entry.interactive,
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

export const PaTelegramStatusParamsSchema = z.object({}).strict();
export type PaTelegramStatusParams = z.infer<typeof PaTelegramStatusParamsSchema>;

export const PaTelegramStatusSchema = z
  .object({
    enabled: z.boolean(),
    hasBotToken: z.boolean(),
    maskedBotToken: z.string().max(32).optional(),
    botId: z.string().max(32).optional(),
    allowedUserId: z.string().max(32),
    mirrorMode: PaTelegramMirrorModeSchema,
    running: z.boolean(),
    conflict: z.boolean().optional(),
    lastError: z.string().max(500).optional(),
    updatedAt: z.string().max(64).optional(),
    secretPublicKey: RpcSecretPublicKeyV2Schema.optional(),
  })
  .strict();
export type PaTelegramStatus = z.infer<typeof PaTelegramStatusSchema>;

export const PaTelegramStatusResultSchema = PaTelegramStatusSchema.extend({
  type: z.literal('pa/telegram-status'),
}).strict();
export type PaTelegramStatusResult = z.infer<typeof PaTelegramStatusResultSchema>;

export const PaTelegramConfigureParamsSchema = z
  .object({
    expectedHostMachineId: z.string().trim().min(1).max(256).optional(),
    enabled: z.boolean().optional(),
    botToken: z.string().max(512).nullable().optional(),
    botTokenEnvelope: RpcSecretEnvelopeV2Schema.optional(),
    allowedUserId: z.string().max(64).nullable().optional(),
    mirrorMode: PaTelegramMirrorModeSchema.optional(),
  })
  .strict();
export type PaTelegramConfigureParams = z.infer<typeof PaTelegramConfigureParamsSchema>;

/** Loro Streams wire variant: rejects non-null plaintext botToken strings on Streams transport. */
export const LoroPaTelegramConfigureParamsSchema = PaTelegramConfigureParamsSchema.extend({
  botToken: z.null().optional(),
}).strict();
export type LoroPaTelegramConfigureParams = z.infer<typeof LoroPaTelegramConfigureParamsSchema>;

export const PaTelegramConfigureResultSchema = z
  .object({
    type: z.literal('pa/telegram-configure'),
    ok: z.literal(true),
    status: PaTelegramStatusSchema,
  })
  .strict();
export type PaTelegramConfigureResult = z.infer<typeof PaTelegramConfigureResultSchema>;

export type PaEnsureAgentConfigId = AgentConfigId;
