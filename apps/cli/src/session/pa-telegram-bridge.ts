import {
  deriveDeterministicPaUuid,
  extractPaSayFromToolCall,
  extractTelegramBotId,
  formatCanonicalTelegramMsgId,
  formatPaOutboundTextForTelegram,
  formatPaStickerFallbackText,
  formatPaStickerPromptEnvelope,
  getPaSayStickerSyntheticPartIndex,
  getPaSayStickerTargetId,
  getPendingUserTurnActivationId,
  isCanonicalTelegramMsgId,
  isMissingHistoryUserTurn,
  maskTelegramBotToken,
  normalizeSessionTurnInputConfig,
  normalizeTelegramAllowedUserId,
  normalizeTelegramBotToken,
  normalizeTelegramReactionEmoji,
  paSayPartTargetId,
  parseCanonicalTelegramMsgId,
  resolveSessionHistoryStatus,
  splitTelegramTextByUtf16,
  type MachineId,
  type PaReplyTo,
  type PaSayPayload,
  type PaStickerMeta,
  type PaTelegramConfigureParams,
  type PaTelegramStatus,
  type SessionFilePayload,
  type SessionHistoryInput,
  type SessionId,
  type SessionTurnInputConfig,
  type WorkspaceHebi8PaSetting,
  type WorkspaceId,
} from '@lody/shared';
import {
  findTelegramMapping,
  telegramJsonInteger,
  type PaLineStore,
  type PaTelegramMessageMapping,
  type PaTelegramSecret,
  type PaTelegramState,
} from '@/lib/pa-line-store';
import type { PaRuntime, PaTelegramDelivery, PaTelegramRuntimePort } from './pa-runtime';
import type { SessionBackend } from './session-backend';
import {
  TelegramApi,
  TelegramDeliveryUnknown,
  TelegramError,
  sentSchema,
  stickerMeta,
  updatesSchema,
  withTimeoutSignal,
  type TelegramApiOptions,
  type TelegramImage,
  type TelegramUpdate,
} from './pa-telegram-api';

type InboundBackend = Pick<
  SessionBackend,
  'readTurn' | 'appendUserTurn' | 'publishUserTurnActivation' | 'getMetaState' | 'readHistory'
>;

export type TelegramDelivery = PaTelegramDelivery;

export interface PaTelegramOptions extends TelegramApiOptions {
  workspaceId: WorkspaceId;
  machineId: MachineId;
  userId: string;
  lineStore: PaLineStore;
  runtime: PaRuntime;
  backend: (id: SessionId) => Promise<InboundBackend>;
  liveSetting: (id: SessionId) => Promise<WorkspaceHebi8PaSetting | null>;
  resolveAgent: (
    id: SessionId
  ) => Promise<Required<Pick<SessionTurnInputConfig, 'cliType' | 'agentType'>>>;
  recordReceipt: (id: SessionId, turnId: string, signal: AbortSignal) => Promise<void>;
  signInput: (
    id: SessionId,
    turnId: string,
    config: SessionTurnInputConfig
  ) => Promise<string | undefined>;
  keepImage: (id: SessionId, image: TelegramImage) => Promise<SessionFilePayload>;
  flush: () => Promise<void>;
  dispatch: (id: SessionId) => void;
  now?: () => number;
  typingMs?: number;
}

type ActiveRun = {
  setting: WorkspaceHebi8PaSetting;
  api: TelegramApi;
  chatId: string;
  botId: string;
  controller: AbortController;
  polling: Promise<void>;
  outbound: Promise<void>;
};

const SIX_DAYS_MS = 6 * 86_400_000;
const DELIVERY_BUDGET_MS = 30_000;
const REACTION_BUDGET_MS = 5_000;
const INLINE_STICKER_PREVIEW_LIMIT = 192 * 1024;
const CONFLICT_409_MESSAGE =
  'Telegram 409 Conflict: another active poller is using this bot token; polling paused. Ensure each workspace uses a dedicated bot token, then re-save to resume.';

function buildInboundPromptText(
  m: NonNullable<TelegramUpdate['message']>,
  meta?: PaStickerMeta
): string {
  const label = meta
    ? formatPaStickerPromptEnvelope(meta)
    : m.photo
      ? '[Photo]'
      : m.document
        ? `[Document ${m.document.file_name ?? ''}]`.trimEnd()
        : m.video
          ? '[Video]'
          : m.voice
            ? '[Voice]'
            : m.audio
              ? '[Audio]'
              : undefined;
  return [label, m.text, m.caption].filter(Boolean).join('\n') || '[Media]';
}

function extractReactionEmojiSet(
  items: NonNullable<TelegramUpdate['message_reaction']>['new_reaction']
): Set<string> {
  const out = new Set<string>();
  for (const r of items) {
    const norm = r.type === 'emoji' && r.emoji ? normalizeTelegramReactionEmoji(r.emoji) : '';
    if (norm) out.add(norm);
  }
  return out;
}

export class PaTelegramBridge implements PaTelegramRuntimePort {
  private static readonly activeBotOwners = new Map<string, PaTelegramBridge>();
  private generation = 0;
  private transition = Promise.resolve();
  private saving = Promise.resolve();
  private shutdown?: Promise<void>;
  private run?: ActiveRun;
  private secret?: PaTelegramSecret;
  private state: PaTelegramState = { v: 1, offset: '0', mappings: {} };
  private lastError?: string;
  private conflict = false;
  private paused = false;
  private disposed = false;
  private typing?: AbortController;
  private typingSessionId?: SessionId;
  private typingTask = Promise.resolve();
  private readonly rateLimitsByBotId = new Map<string, { until: number }>();

  constructor(private readonly options: PaTelegramOptions) {
    options.runtime.attachTelegram(this);
  }

  get lastInboundTgMessageId(): string | undefined {
    return this.state.lastInboundTgMessageId;
  }

  private nowMs(): number {
    return (this.options.now ?? Date.now)();
  }

  private serialize<T>(fn: () => Promise<T>): Promise<T> {
    const result = this.transition.then(fn);
    this.transition = result.then(
      () => undefined,
      () => undefined
    );
    return result;
  }

  private owns(
    setting: WorkspaceHebi8PaSetting | null,
    generation: number
  ): setting is WorkspaceHebi8PaSetting {
    return Boolean(
      setting &&
      !this.disposed &&
      this.generation === generation &&
      setting.hostMachineId === this.options.machineId &&
      !this.options.runtime.isTransferringHost(setting.paSessionId)
    );
  }

  private async stop(): Promise<void> {
    const old = this.run;
    this.run = undefined;
    this.stopTyping();
    old?.controller.abort();
    if (!old) return;
    await Promise.allSettled([old.polling, old.outbound, this.typingTask, this.saving]);
    if (PaTelegramBridge.activeBotOwners.get(old.botId) === this) {
      PaTelegramBridge.activeBotOwners.delete(old.botId);
    }
  }

  dispose(): Promise<void> {
    if (this.shutdown) return this.shutdown;
    this.disposed = true;
    this.generation += 1;
    this.run?.controller.abort();
    this.stopTyping();
    this.shutdown = this.serialize(() => this.stop()).finally(() => {
      this.options.runtime.attachTelegram(undefined);
    });
    return this.shutdown;
  }

  reconcile(setting: WorkspaceHebi8PaSetting | null): Promise<void> {
    if (!setting || setting.hostMachineId !== this.options.machineId || this.disposed) {
      this.generation += 1;
      this.run?.controller.abort();
      this.stopTyping();
    }
    const generation = this.generation;
    return this.serialize(async () => {
      if (generation !== this.generation) return;
      const live = this.owns(setting, generation)
        ? await this.options.liveSetting(setting.paSessionId).catch(() => null)
        : null;
      if (!this.owns(live, generation)) {
        await this.stop();
        this.secret = undefined;
        this.conflict = false;
        this.paused = false;
        this.state = { v: 1, offset: '0', mappings: {} };
        return;
      }
      if (
        this.run &&
        !this.run.controller.signal.aborted &&
        this.run.setting.paSessionId === live.paSessionId
      ) {
        this.run.setting = live;
        return;
      }
      if (this.paused) {
        this.secret ??= await this.options.lineStore.readTelegramSecret(this.options.workspaceId);
        return;
      }
      await this.stop();
      await this.start(
        live,
        await this.options.lineStore.readTelegramSecret(this.options.workspaceId),
        generation
      );
    });
  }

  configure(
    setting: WorkspaceHebi8PaSetting,
    params: PaTelegramConfigureParams
  ): Promise<PaTelegramStatus> {
    const generation = this.generation;
    return this.serialize(async () => {
      const { workspaceId, lineStore } = this.options;
      if (
        !this.owns(setting, generation) ||
        (params.expectedHostMachineId && params.expectedHostMachineId !== this.options.machineId)
      ) {
        throw new Error('PA_HOST_CHANGED: Telegram host unavailable');
      }
      const old = await lineStore.readTelegramSecret(workspaceId);
      const botToken =
        params.botToken === undefined
          ? old.botToken
          : params.botToken === null
            ? null
            : (() => {
                const tok = normalizeTelegramBotToken(params.botToken);
                if (!tok) throw new Error('A valid Telegram bot token is required');
                return tok;
              })();
      const allowedUserId =
        params.allowedUserId === undefined
          ? old.allowedUserId
          : !params.allowedUserId?.trim()
            ? ''
            : (() => {
                const uid = normalizeTelegramAllowedUserId(params.allowedUserId);
                if (!uid) throw new Error('A valid 64-bit positive Telegram user ID is required');
                return uid;
              })();
      const enabled = params.enabled ?? (params.botToken === null ? false : old.enabled);
      if (enabled && !botToken) throw new Error('A valid Telegram bot token is required');
      if (enabled && !allowedUserId) {
        throw new Error('A valid 64-bit positive Telegram user ID is required');
      }
      const secret: PaTelegramSecret = {
        v: 1,
        enabled,
        botToken,
        allowedUserId,
        mirrorMode: params.mirrorMode ?? old.mirrorMode,
        updatedAt: new Date(this.nowMs()).toISOString(),
      };
      await this.stop();
      const live = await this.options.liveSetting(setting.paSessionId);
      if (!this.owns(live, generation))
        throw new Error('PA_HOST_CHANGED: Telegram host unavailable');
      await lineStore.writeTelegramSecret(workspaceId, secret);
      this.paused = false;
      this.conflict = false;
      this.lastError = undefined;
      await this.start(live, secret, generation);
      return this.status();
    });
  }

  private async start(
    setting: WorkspaceHebi8PaSetting,
    secret: PaTelegramSecret,
    generation: number
  ): Promise<void> {
    const { workspaceId, lineStore, runtime } = this.options;
    const token = normalizeTelegramBotToken(secret.botToken);
    const botId = extractTelegramBotId(token) ?? '';
    const chatId = normalizeTelegramAllowedUserId(secret.allowedUserId) ?? '';
    this.state = await lineStore.readTelegramState(workspaceId);
    if (!this.owns(setting, generation))
      throw new Error('PA_HOST_CHANGED: Telegram host unavailable');
    if (
      (this.state.botId || this.state.allowedUserId || botId || chatId) &&
      (this.state.botId !== (botId || undefined) ||
        this.state.allowedUserId !== (chatId || undefined))
    ) {
      this.state = await lineStore.writeTelegramState(workspaceId, {
        v: 1,
        ...(botId ? { botId } : {}),
        ...(chatId ? { allowedUserId: chatId } : {}),
        offset: '0',
        mappings: {},
      });
    }
    this.secret = secret;
    if (!secret.enabled || !token || !botId || !chatId) return;

    const existingOwner = PaTelegramBridge.activeBotOwners.get(botId);
    if (existingOwner && existingOwner !== this) {
      this.paused = true;
      this.conflict = true;
      this.lastError =
        'This Telegram bot is already polling in another workspace on this host. Use a dedicated bot token and re-save to resume.';
      return;
    }
    PaTelegramBridge.activeBotOwners.set(botId, this);

    const nowMs = this.nowMs();
    for (const [id, limit] of this.rateLimitsByBotId) {
      if (limit.until <= nowMs) this.rateLimitsByBotId.delete(id);
    }
    const rateLimit = this.rateLimitsByBotId.get(botId) ?? { until: 0 };
    this.rateLimitsByBotId.set(botId, rateLimit);

    const run: ActiveRun = {
      setting,
      api: new TelegramApi(token, this.options, rateLimit),
      chatId,
      botId,
      controller: new AbortController(),
      polling: Promise.resolve(),
      outbound: Promise.resolve(),
    };
    this.run = run;
    run.polling = this.poll(run)
      .catch((error) => {
        this.report(run, error);
        run.controller.abort();
        this.stopTyping();
      })
      .finally(() => {
        if (this.run === run && run.controller.signal.aborted) {
          void this.serialize(async () => {
            if (this.run === run) await this.stop();
          }).catch(() => undefined);
        }
      });
    runtime.refreshTelegramTyping(setting.paSessionId);
  }

  status(): PaTelegramStatus {
    const s = this.secret;
    return {
      enabled: s?.enabled ?? false,
      ...maskTelegramBotToken(s?.botToken),
      allowedUserId: s?.allowedUserId ?? '',
      mirrorMode: s?.mirrorMode ?? 'tg_and_proactive',
      running: Boolean(this.run && !this.run.controller.signal.aborted),
      ...(this.conflict ? { conflict: true } : {}),
      ...(this.lastError ? { lastError: this.lastError } : {}),
      ...(s?.updatedAt ? { updatedAt: s.updatedAt } : {}),
    };
  }

  lookup(id: string): PaTelegramMessageMapping | undefined {
    return findTelegramMapping(this.state, id);
  }

  lookupSticker(fileId: string): PaStickerMeta | undefined {
    for (const entry of Object.values(this.state.mappings).reverse()) {
      const s = entry.sticker;
      if (s && (s.fileId === fileId || s.telegramFileId === fileId)) {
        const { previewDataUrl: _p, telegramFileId: _t, ...clean } = s;
        return { ...clean, fileId };
      }
    }
    return undefined;
  }

  qualifies(sessionId: SessionId, telegramOrProactive: boolean): boolean {
    return Boolean(
      this.run &&
      !this.run.controller.signal.aborted &&
      this.run.setting.paSessionId === sessionId &&
      (telegramOrProactive || this.secret?.mirrorMode === 'all')
    );
  }

  private report(run: ActiveRun, error: unknown): void {
    if (run.controller.signal.aborted) return;
    this.lastError = run.api.safe(error);
    if (error instanceof TelegramError && error.permanent) {
      this.paused = true;
      run.controller.abort();
      this.stopTyping();
    }
  }

  private assertActive(run: ActiveRun): void {
    run.controller.signal.throwIfAborted();
    if (this.run !== run || this.options.runtime.isTransferringHost(run.setting.paSessionId)) {
      throw new Error('PA Telegram bridge retired');
    }
  }

  private save(
    run: ActiveRun,
    mapping?: PaTelegramMessageMapping,
    mutate?: (state: PaTelegramState) => void
  ): Promise<void> {
    const job = this.saving.then(async () => {
      this.assertActive(run);
      const next: PaTelegramState = {
        ...this.state,
        botId: run.botId,
        allowedUserId: run.chatId,
        mappings: { ...this.state.mappings },
      };
      if (mapping) {
        next.mappings[mapping.tgMessageId] = mapping;
        if (mapping.from === 'user') next.lastInboundTgMessageId = mapping.tgMessageId;
      }
      mutate?.(next);
      this.state = await this.options.lineStore.writeTelegramState(this.options.workspaceId, next);
    });
    this.saving = job.catch(() => undefined);
    return job;
  }

  private async poll(run: ActiveRun): Promise<void> {
    const signal = run.controller.signal;
    let failures = 0;
    while (!signal.aborted) {
      try {
        const lastReceivedMs = Date.parse(this.state.lastUpdateReceivedAt ?? '');
        if (
          BigInt(this.state.offset) > 0n &&
          (!Number.isFinite(lastReceivedMs) || this.nowMs() - lastReceivedMs >= SIX_DAYS_MS)
        ) {
          await this.save(run, undefined, (s) => {
            s.offset = '0';
          });
        }
        const raw = await run.api.call(
          'getUpdates',
          {
            timeout: 50,
            allowed_updates: ['message', 'message_reaction'],
            offset: telegramJsonInteger(BigInt(this.state.offset)),
          },
          signal
        );
        signal.throwIfAborted();
        const updates = updatesSchema.parse(raw);
        this.lastError = undefined;
        this.conflict = false;
        for (const update of updates) {
          this.assertActive(run);
          const nextOffset = (BigInt(update.update_id) + 1n).toString(10);
          await this.receive(run, update);
          await this.save(run, undefined, (s) => {
            s.offset = nextOffset;
            s.lastUpdateReceivedAt = new Date(this.nowMs()).toISOString();
          });
        }
        failures = 0;
      } catch (error) {
        if (!signal.aborted && error instanceof TelegramError && error.conflict) {
          this.paused = true;
          this.conflict = true;
          this.lastError = CONFLICT_409_MESSAGE;
          run.controller.abort();
          this.stopTyping();
          return;
        }
        this.report(run, error);
        if (signal.aborted) return;
        await run.api.backoff(error, failures++, signal);
      }
    }
  }

  private async resolveReplyTarget(
    run: ActiveRun,
    tgId: string
  ): Promise<PaTelegramMessageMapping | undefined> {
    const fast = this.lookup(tgId);
    if (fast) return fast;
    await run.outbound.catch(() => undefined);
    const synced = this.lookup(tgId);
    if (synced) return synced;
    const history = await (await this.options.backend(run.setting.paSessionId)).readHistory();
    for (let i = history.length - 1; i >= 0; i -= 1) {
      const e = history[i]!;
      if (e.role === 'user' && e.inputConfig?.paTgMessageId === tgId) {
        return {
          tgMessageId: tgId,
          turnId: e.id,
          targetId: e.id,
          from: 'user',
          quote: (e.inputConfig.prompt ?? '').slice(0, 1000),
          timestamp: e.timestamp ?? '',
        };
      }
      if (e.role === 'assistant') {
        for (const item of e.items ?? []) {
          const say = item.type === 'tool_call' ? extractPaSayFromToolCall(item) : null;
          if (say?.tgReplyTo === tgId && say.replyTo) {
            return {
              tgMessageId: tgId,
              turnId: say.replyTo,
              targetId: say.replyTo,
              from: 'user',
              quote: '',
              timestamp: e.timestamp ?? '',
            };
          }
        }
      }
    }
    return undefined;
  }

  private async receive(run: ActiveRun, u: TelegramUpdate): Promise<void> {
    const m = u.message;
    const r = u.message_reaction;
    const chat = m?.chat ?? r?.chat;
    const senderId = m ? m.from?.id : r?.user?.id;
    if (chat?.type !== 'private' || chat.id !== run.chatId || senderId !== run.chatId) return;
    const tgMessageId = formatCanonicalTelegramMsgId(m?.message_id ?? r?.message_id ?? '');
    if (!tgMessageId) return;

    const sessionId = run.setting.paSessionId;
    const signal = run.controller.signal;
    if (!m && r) {
      const mapped = await this.resolveReplyTarget(run, tgMessageId);
      if (!mapped) return;
      const oldSet = extractReactionEmojiSet(r.old_reaction);
      const newSet = extractReactionEmojiSet(r.new_reaction);
      let changed = false;
      for (const emoji of new Set([...oldSet, ...newSet])) {
        if (oldSet.has(emoji) === newSet.has(emoji)) continue;
        this.assertActive(run);
        const active = newSet.has(emoji);
        const wakeTurnId = active
          ? `pa-react-${deriveDeterministicPaUuid(
              JSON.stringify([
                'lody:pa-tg-react-wake:v1',
                this.options.workspaceId,
                run.botId,
                run.chatId,
                u.update_id,
                emoji,
              ])
            )}`
          : undefined;
        await this.options.runtime.recordUserReaction(
          sessionId,
          {
            turnId: mapped.turnId,
            targetId: mapped.targetId,
            quote: mapped.quote,
            emoji,
            active,
          },
          run.setting,
          {
            channel: 'telegram',
            tgMessageId,
            ...(wakeTurnId ? { wakeTurnId } : {}),
          }
        );
        changed = true;
      }
      if (changed) await this.options.flush();
      return;
    }

    if (!m) return;
    const userTurnId = deriveDeterministicPaUuid(
      JSON.stringify([
        'lody:pa-tg-msg:v1',
        this.options.workspaceId,
        run.botId,
        run.chatId,
        tgMessageId,
      ])
    );
    const backend = await this.options.backend(sessionId);
    const existing = await backend.readTurn(userTurnId);
    let turn: SessionHistoryInput;

    if (existing.state === 'ready') {
      turn = existing.turn as SessionHistoryInput;
      if (turn.role !== 'user') return;
      if (resolveSessionHistoryStatus(turn) === 'pending') {
        const meta = await backend.getMetaState();
        if (
          meta &&
          !getPendingUserTurnActivationId(meta) &&
          meta.latestUserMsgId !== userTurnId &&
          meta.processingUserMsgId !== userTurnId &&
          meta.lastHandledUserMsgId !== userTurnId &&
          meta.settledActivationUserMsgId !== userTurnId &&
          !isMissingHistoryUserTurn(meta, userTurnId)
        ) {
          this.assertActive(run);
          await backend.publishUserTurnActivation(userTurnId);
        }
      }
    } else if (existing.state === 'missing') {
      let reply: PaReplyTo | undefined;
      const parentId = m.reply_to_message
        ? formatCanonicalTelegramMsgId(m.reply_to_message.message_id)
        : '';
      if (m.reply_to_message && parentId) {
        const mapped = await this.resolveReplyTarget(run, parentId);
        const stickerQuote = m.reply_to_message.sticker
          ? formatPaStickerFallbackText(stickerMeta(m.reply_to_message.sticker))
          : '';
        reply = {
          targetId: mapped?.targetId ?? parentId,
          from: mapped?.from ?? (m.reply_to_message.from?.id === run.botId ? 'pa' : 'user'),
          quote: (
            m.quote?.text ||
            mapped?.quote ||
            m.reply_to_message.text ||
            m.reply_to_message.caption ||
            stickerQuote
          ).slice(0, 1000),
        };
      }

      let sticker = m.sticker ? stickerMeta(m.sticker) : undefined;
      let file: SessionFilePayload | undefined;
      if (sticker && m.sticker) {
        try {
          const image = await run.api.image(m.sticker, signal);
          if (image) {
            if (image.sizeBytes <= INLINE_STICKER_PREVIEW_LIMIT) {
              sticker = {
                ...sticker,
                previewDataUrl: `data:${image.mimeType};base64,${image.bytes.toString('base64')}`,
              };
            }
            file = await this.options.keepImage(sessionId, image);
          }
        } catch (error) {
          this.lastError = run.api.safe(error);
        }
      }

      this.assertActive(run);
      const prompt = buildInboundPromptText(m, sticker);
      const items = [{ type: 'text' as const, text: prompt }, ...(file ? [file] : [])];
      const inputConfig = normalizeSessionTurnInputConfig({
        ...(await this.options.resolveAgent(sessionId)),
        prompt,
        paChannel: 'telegram',
        paTgMessageId: tgMessageId,
        ...(file ? { inputBlocks: items } : {}),
        ...(reply ? { paReplyTo: reply } : {}),
        ...(sticker ? { paSticker: sticker } : {}),
      });
      if (!inputConfig) throw new Error('Telegram input configuration unavailable');
      const e2eeIntent = await this.options.signInput(sessionId, userTurnId, inputConfig);
      this.assertActive(run);
      turn = {
        id: userTurnId,
        role: 'user',
        timestamp: new Date(this.nowMs()).toISOString(),
        status: 'pending',
        userId: this.options.userId,
        author: { v: 1, kind: 'human', userId: this.options.userId },
        items,
        fileDiff: [],
        ...(reply ? { paReplyTo: reply } : {}),
        inputConfig,
        ...(e2eeIntent ? { e2eeIntent } : {}),
      };
      await this.options.recordReceipt(sessionId, userTurnId, signal);
      this.assertActive(run);
      await backend.appendUserTurn(turn);
    } else {
      throw new Error('Telegram session history unavailable');
    }

    this.assertActive(run);
    await this.options.flush();
    this.assertActive(run);
    this.options.dispatch(sessionId);
    const persistedSticker = turn.inputConfig?.paSticker;
    const { previewDataUrl: _omit, ...compactSticker } = persistedSticker ?? { fileId: '' };
    await this.save(run, {
      tgMessageId,
      turnId: userTurnId,
      targetId: userTurnId,
      from: 'user',
      quote: (turn.inputConfig?.prompt ?? '').slice(0, 1000),
      timestamp: turn.timestamp ?? new Date(this.nowMs()).toISOString(),
      ...(persistedSticker ? { sticker: compactSticker } : {}),
    });
  }

  startTyping(sessionId: SessionId): void {
    const run = this.run;
    if (!run || !this.qualifies(sessionId, true)) return;
    if (this.typing && this.typingSessionId === sessionId) return;
    this.stopTyping();
    const controller = new AbortController();
    this.typing = controller;
    this.typingSessionId = sessionId;
    const signal = AbortSignal.any([controller.signal, run.controller.signal]);
    const renewMs = this.options.typingMs ?? 4000;
    const active = (async () => {
      while (!signal.aborted && this.qualifies(sessionId, true)) {
        try {
          await run.api.call('sendChatAction', { chat_id: run.chatId, action: 'typing' }, signal);
        } catch (error) {
          if (signal.aborted) return;
          this.report(run, error);
          if (error instanceof TelegramError && error.status === 429) {
            await run.api.backoff(error, 0, signal);
            continue;
          }
        }
        await new Promise<void>((resolve) => {
          const done = () => {
            clearTimeout(timer);
            signal.removeEventListener('abort', done);
            resolve();
          };
          const timer = setTimeout(done, renewMs);
          if (signal.aborted) done();
          else signal.addEventListener('abort', done, { once: true });
        });
      }
    })().catch((error) => {
      if (!signal.aborted) this.report(run, error);
    });
    this.typingTask = Promise.all([this.typingTask, active]).then(() => undefined);
  }

  stopTyping(sessionId?: SessionId): void {
    if (sessionId && this.typingSessionId && this.typingSessionId !== sessionId) return;
    this.typing?.abort();
    this.typing = undefined;
    this.typingSessionId = undefined;
  }

  send(
    sessionId: SessionId,
    turnId: string,
    payload: PaSayPayload,
    options?: { defaultReactTgMsgId?: string; telegramOrProactive?: boolean }
  ): Promise<TelegramDelivery> {
    const run = this.run;
    if (!run || !this.qualifies(sessionId, options?.telegramOrProactive ?? true)) {
      return Promise.resolve({ status: 'skipped', sentCount: 0, totalCount: 0, unknownCount: 0 });
    }
    const job = run.outbound.then(() =>
      this.deliver(run, turnId, payload, options?.defaultReactTgMsgId)
    );
    run.outbound = job.then(
      () => undefined,
      (error) => this.report(run, error)
    );
    return job;
  }

  private async deliver(
    run: ActiveRun,
    turnId: string,
    say: PaSayPayload,
    defaultReactTgMsgId?: string
  ): Promise<TelegramDelivery> {
    const deadline = Date.now() + DELIVERY_BUDGET_MS;
    const deliveryTimeout = withTimeoutSignal(run.controller.signal, DELIVERY_BUDGET_MS);
    const signal = deliveryTimeout.signal;
    const request = (
      method: string,
      params: Record<string, unknown>,
      reqSignal = signal,
      reqDeadline = deadline
    ) => {
      reqSignal.throwIfAborted();
      if (this.run !== run) throw new Error('PA Telegram bridge retired');
      return run.api.deliver(method, { chat_id: run.chatId, ...params }, reqSignal, reqDeadline);
    };
    const resolveTgInt = (target?: string) => {
      const rawTg = target
        ? isCanonicalTelegramMsgId(target)
          ? target
          : this.lookup(target)?.tgMessageId
        : undefined;
      const digit = parseCanonicalTelegramMsgId(rawTg);
      return digit ? telegramJsonInteger(BigInt(digit)) : undefined;
    };

    const explicitReplyTarget = say.tgReplyTo ?? say.replyTo;
    const replyId = resolveTgInt(explicitReplyTarget);
    const reactionId =
      replyId ?? resolveTgInt(defaultReactTgMsgId ?? this.state.lastInboundTgMessageId);
    const fallbackIdx = getPaSayStickerSyntheticPartIndex(say);
    const chunks = say.parts.flatMap((part, partIndex) =>
      partIndex === fallbackIdx
        ? []
        : splitTelegramTextByUtf16(formatPaOutboundTextForTelegram(part), 4096).map(
            (text, chunkIndex) => ({ text, partIndex, chunkIndex })
          )
    );
    const totalCount = chunks.length + Number(Boolean(say.sticker)) + Number(Boolean(say.react));
    let sentCount = 0;
    let unknownCount = 0;
    let quote = say.quote;
    if (quote && explicitReplyTarget) {
      const mapped = this.lookup(explicitReplyTarget);
      if (mapped?.quote && mapped.quote.length < 1000 && !mapped.quote.includes(quote)) {
        quote = undefined;
      }
    }

    let error: string | undefined;
    let reply: Record<string, unknown> = replyId
      ? {
          reply_parameters: {
            message_id: replyId,
            allow_sending_without_reply: true,
            ...(quote ? { quote } : {}),
          },
        }
      : {};

    const recordSent = async (
      result: unknown,
      partIndex: number,
      chunkIndex: number,
      text: string,
      sticker?: PaStickerMeta
    ) => {
      reply = {};
      const parsed = sentSchema.safeParse(result);
      if (!parsed.success) throw new TelegramDeliveryUnknown('Invalid Telegram send result');
      sentCount += 1;
      if (sticker && parsed.data.sticker) {
        const { fileId: telegramFileId, ...details } = stickerMeta(parsed.data.sticker);
        Object.assign(sticker, details, { telegramFileId });
      }
      const sentTgId = formatCanonicalTelegramMsgId(parsed.data.message_id);
      if (sentTgId) {
        await this.save(run, {
          tgMessageId: sentTgId,
          turnId,
          partIndex,
          chunkIndex,
          targetId:
            (sticker && getPaSayStickerTargetId(say)) || paSayPartTargetId(say.spokeId, partIndex),
          spokeId: say.spokeId,
          from: 'pa',
          quote: (sticker ? formatPaStickerFallbackText(sticker) : text).slice(0, 1000),
          timestamp: new Date(this.nowMs()).toISOString(),
          ...(sticker ? { sticker } : {}),
        });
      }
    };

    try {
      if (say.react) {
        if (reactionId) {
          const reactBudgetMs = Math.max(1, Math.min(REACTION_BUDGET_MS, deadline - Date.now()));
          const reactDeadline = Math.min(deadline, Date.now() + reactBudgetMs);
          const reactTimeout = withTimeoutSignal(signal, reactBudgetMs);
          try {
            await request(
              'setMessageReaction',
              {
                message_id: reactionId,
                reaction: [{ type: 'emoji', emoji: normalizeTelegramReactionEmoji(say.react) }],
              },
              reactTimeout.signal,
              reactDeadline
            );
            sentCount += 1;
          } catch (failure) {
            if (
              signal.aborted ||
              this.run !== run ||
              (failure instanceof TelegramError &&
                (failure.permanent || failure.conflict || failure.status === 429))
            ) {
              throw failure;
            }
            error = this.lastError = run.api.safe(failure);
          } finally {
            reactTimeout.clear();
          }
        } else {
          error = 'No Telegram reaction target';
        }
      }
      for (const { text, partIndex, chunkIndex } of chunks) {
        await recordSent(
          await request('sendMessage', { text, ...reply }),
          partIndex,
          chunkIndex,
          text
        );
      }
      if (say.sticker) {
        await recordSent(
          await request('sendSticker', { sticker: say.sticker.fileId, ...reply }),
          fallbackIdx ?? say.parts.length,
          0,
          '',
          say.sticker
        );
      }
    } catch (failure) {
      this.report(run, failure);
      if (failure instanceof TelegramDeliveryUnknown) unknownCount += 1;
      error =
        (unknownCount
          ? 'Delivery unknown. Telegram may have accepted this message; do not blindly resend. '
          : '') + run.api.safe(failure);
    } finally {
      deliveryTimeout.clear();
    }

    return {
      status:
        totalCount === 0
          ? 'skipped'
          : error
            ? sentCount > 0
              ? 'partial'
              : unknownCount > 0
                ? 'unknown'
                : 'failed'
            : 'delivered',
      unknownCount,
      sentCount,
      totalCount,
      ...(error ? { error } : {}),
    };
  }
}
