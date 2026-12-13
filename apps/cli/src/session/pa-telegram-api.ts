import { z } from 'zod';
import { redactTelegramBotToken, type PaStickerMeta } from '@lody/shared';

export function withTimeoutSignal(parent: AbortSignal, ms: number) {
  const controller = new AbortController();
  const timer = setTimeout(
    () =>
      controller.abort(
        new DOMException('The operation was aborted due to timeout', 'TimeoutError')
      ),
    Math.max(1, ms)
  );
  timer.unref?.();
  return {
    signal: AbortSignal.any([parent, controller.signal]),
    clear: () => clearTimeout(timer),
  };
}

function raceSignal<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  if (signal.aborted) {
    void promise.catch(() => undefined);
    return Promise.reject(signal.reason ?? new DOMException('Aborted', 'AbortError'));
  }
  let onAbort: (() => void) | undefined;
  const abortPromise = new Promise<never>((_, reject) => {
    onAbort = () => reject(signal.reason ?? new DOMException('Aborted', 'AbortError'));
    signal.addEventListener('abort', onAbort, { once: true });
  });
  return Promise.race([promise, abortPromise]).finally(() => {
    if (onAbort) signal.removeEventListener('abort', onAbort);
  });
}

const file = z.object({ file_id: z.string().min(1).max(512), file_size: z.number().optional() });
const sticker = file.extend({
  file_unique_id: z.string().max(256).optional(),
  emoji: z.string().max(32).optional(),
  set_name: z.string().max(128).optional(),
  is_video: z.boolean().optional(),
  is_animated: z.boolean().optional(),
  thumbnail: file.optional(),
  thumb: file.optional(),
});
export type TelegramSticker = z.infer<typeof sticker>;
const user = z.object({ id: z.string() });
const target = z.object({
  message_id: z.string(),
  from: user.optional(),
  text: z.string().optional(),
  caption: z.string().optional(),
  sticker: sticker.optional(),
});
const chat = user.extend({ type: z.string() });
const message = target.extend({
  chat,
  reply_to_message: target.optional(),
  quote: z.object({ text: z.string() }).optional(),
  document: z.object({ file_name: z.string().optional() }).optional(),
  photo: z.array(z.unknown()).optional(),
  video: z.unknown().optional(),
  voice: z.unknown().optional(),
  audio: z.unknown().optional(),
});
const reactions = z.array(z.object({ type: z.string(), emoji: z.string().optional() })).default([]);
const reaction = z.object({
  date: z.number().int().optional(),
  chat,
  message_id: z.string(),
  user: user.optional(),
  old_reaction: reactions,
  new_reaction: reactions,
});
export const updatesSchema = z.array(
  z.object({
    update_id: z.string().regex(/^\d{1,19}$/),
    message: message.optional(),
    message_reaction: reaction.optional(),
  })
);
export type TelegramUpdate = z.infer<typeof updatesSchema>[number];
export const sentSchema = target.pick({ message_id: true, sticker: true });

export function stickerMeta(s: TelegramSticker): PaStickerMeta {
  return {
    fileId: s.file_id,
    kind: s.is_video ? 'video' : s.is_animated ? 'animated' : 'static',
    ...(s.file_unique_id ? { uniqueId: s.file_unique_id } : {}),
    ...(s.emoji ? { emoji: s.emoji } : {}),
    ...(s.set_name ? { setName: s.set_name } : {}),
  };
}

const answerSchema = z.object({
  ok: z.boolean(),
  result: z.unknown().optional(),
  error_code: z.number().optional(),
  description: z.string().optional(),
  parameters: z.object({ retry_after: z.number().optional() }).optional(),
});

const idKeys = new Set(['id', 'user_id', 'message_id', 'update_id']);
function decode(raw: string, token: string) {
  try {
    const data: unknown = JSON.parse(raw, (key, value: unknown, context?: { source?: string }) => {
      if (idKeys.has(key) && typeof value === 'number') {
        if (!Number.isSafeInteger(value) && !context?.source)
          throw new TelegramError('Telegram ID precision unavailable');
        return context?.source ?? String(value);
      }
      if (typeof value === 'string') return redactTelegramBotToken(value, [token]);
      return value;
    });
    return answerSchema.safeParse(data).data;
  } catch (error) {
    if (error instanceof TelegramError) throw error;
    return undefined;
  }
}

export class TelegramDeliveryUnknown extends Error {}

export class TelegramError extends Error {
  constructor(
    message: string,
    readonly status = 0,
    readonly retryAfter?: number,
    readonly httpStatus = status
  ) {
    super(message);
  }
  get reactionRejected() {
    return [400, 403].includes(this.httpStatus) && [400, 403].includes(this.status);
  }
  get permanent() {
    return this.status === 401 || this.status === 404;
  }
  get conflict() {
    return this.httpStatus === 409 || this.status === 409;
  }
}

export interface TelegramApiOptions {
  apiBaseUrl?: string;
  fetchImpl?: typeof fetch;
  backoffMs?: number;
  maxBackoffMs?: number;
  sleep?: (ms: number, signal: AbortSignal) => Promise<void>;
}

const imageLimit = 2 * 1024 * 1024;
export interface TelegramImage {
  fileName: string;
  mimeType: string;
  bytes: Buffer;
  sizeBytes: number;
}

export class TelegramApi {
  private readonly base: string;
  private readonly fetch: typeof fetch;
  constructor(
    private readonly token: string,
    private readonly options: TelegramApiOptions,
    private readonly rateLimit = { until: 0 }
  ) {
    this.base = options.apiBaseUrl ?? 'https://api.telegram.org';
    this.fetch = options.fetchImpl ?? globalThis.fetch;
  }

  safe(error: unknown) {
    return redactTelegramBotToken(error instanceof Error ? error.message : String(error), [
      this.token,
    ]).slice(0, 500);
  }

  async backoff(error: unknown, attempt: number, signal: AbortSignal) {
    const max = this.options.maxBackoffMs ?? 60_000;
    const delay =
      error instanceof TelegramError && error.status === 429 && error.retryAfter
        ? error.retryAfter * 1000
        : (this.options.backoffMs ?? 1000) * 2 ** Math.min(attempt, 10);
    const ms = Math.max(
      0,
      error instanceof TelegramError && error.status === 429 ? delay : Math.min(max, delay)
    );
    if (ms > 2_147_483_647) throw new TelegramError('Telegram retry_after exceeds timer range');
    if (this.options.sleep) return raceSignal(this.options.sleep(ms, signal), signal);
    await raceSignal(
      new Promise<void>((resolve) => {
        const onAbort = () => clearTimeout(timer);
        const timer = setTimeout(() => {
          signal.removeEventListener('abort', onAbort);
          resolve();
        }, ms);
        timer.unref?.();
        signal.addEventListener('abort', onAbort, { once: true });
      }),
      signal
    );
  }

  async call(method: string, params: object, signal: AbortSignal): Promise<unknown> {
    const callTimeout = withTimeoutSignal(signal, method === 'getUpdates' ? 65_000 : 10_000);
    const callSignal = callTimeout.signal;
    try {
      callSignal.throwIfAborted();
      const fetchPromise = this.fetch(`${this.base}/bot${this.token}/${method}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(params),
        redirect: 'error',
        signal: callSignal,
      });
      void fetchPromise.then(
        (res) => {
          if (callSignal.aborted) void res.body?.cancel().catch(() => undefined);
        },
        () => undefined
      );
      const response = await raceSignal(fetchPromise, callSignal);
      if (method === 'getUpdates' && response.status === 409) {
        void response.body?.cancel().catch(() => undefined);
        throw new TelegramError('Telegram getUpdates conflict', 409);
      }
      const answer = decode(await raceSignal(response.text(), callSignal), this.token);
      if (!response.ok || !answer?.ok) {
        const status = answer?.error_code ?? response.status;
        throw new TelegramError(
          this.safe(`Telegram ${method} ${status} ${answer?.description ?? 'Invalid response'}`),
          status,
          answer?.parameters?.retry_after,
          response.status
        );
      }
      return answer.result;
    } catch (error) {
      if (error instanceof TelegramError) throw error;
      throw new TelegramError(this.safe(error));
    } finally {
      callTimeout.clear();
    }
  }

  async deliver(
    method: string,
    params: Record<string, unknown> & { reply_parameters?: { quote?: string } },
    signal: AbortSignal,
    deadline: number
  ) {
    const createsMessage = method === 'sendMessage' || method === 'sendSticker';
    const remaining = this.rateLimit.until - Date.now();
    if (remaining > 0)
      throw new TelegramError('Telegram retry_after ' + Math.ceil(remaining / 1000) + 's', 429);
    for (let attempt = 0; ; attempt++) {
      try {
        return await this.call(method, params, signal);
      } catch (error) {
        if (!(error instanceof TelegramError)) throw error;
        if (
          createsMessage &&
          (error.httpStatus < 400 || error.httpStatus >= 500 || error.httpStatus === 408)
        )
          throw new TelegramDeliveryUnknown(this.safe(error));
        if (error.status === 429 && error.retryAfter)
          this.rateLimit.until = Math.max(
            this.rateLimit.until,
            Date.now() + error.retryAfter * 1000
          );
        if (signal.aborted) throw error;
        if (
          error.httpStatus === 400 &&
          params.reply_parameters?.quote &&
          /quote/i.test(error.message)
        ) {
          const { quote: _, ...reply } = params.reply_parameters;
          params = { ...params, reply_parameters: reply };
          continue;
        }
        if (
          error.status === 429 &&
          error.retryAfter &&
          (attempt >= 2 || Date.now() + error.retryAfter * 1000 >= deadline)
        ) {
          throw new TelegramError(
            'Telegram retry_after ' + error.retryAfter + 's exceeds delivery budget',
            429,
            error.retryAfter
          );
        }
        if (
          attempt >= 2 ||
          (createsMessage
            ? error.httpStatus !== 429
            : error.status > 0 && error.status < 500 && ![409, 429].includes(error.status))
        )
          throw error;
        await this.backoff(error, attempt, signal);
      }
    }
  }

  async image(s: TelegramSticker, signal: AbortSignal): Promise<TelegramImage | undefined> {
    const source = s.is_video || s.is_animated ? (s.thumbnail ?? s.thumb) : s;
    if (!source || (source.file_size ?? 0) > imageLimit) return;
    const result = await this.call('getFile', { file_id: source.file_id }, signal);
    const info = z
      .object({ file_path: z.string(), file_size: z.number().optional() })
      .parse(result);
    const path = info.file_path;
    if (
      (info.file_size ?? 0) > imageLimit ||
      !/^(?:[\w-]+\/)*[\w.-]+\.(?:webp|png|jpe?g)$/i.test(path)
    )
      return;
    try {
      const response = await this.fetch(`${this.base}/file/bot${this.token}/${path}`, {
        redirect: 'error',
        signal: AbortSignal.any([signal, AbortSignal.timeout(10_000)]),
      });
      if (!response.ok || Number(response.headers.get('content-length')) > imageLimit) {
        await response.body?.cancel();
        return;
      }
      if (!response.body) return;
      const reader = response.body.getReader();
      const chunks: Buffer[] = [];
      let sizeBytes = 0;
      try {
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          sizeBytes += value.byteLength;
          if (sizeBytes > imageLimit) return;
          chunks.push(Buffer.from(value));
        }
      } finally {
        await reader.cancel();
      }
      const bytes = Buffer.concat(chunks);
      const ext = path.split('.').at(-1)?.toLowerCase().replace('jpg', 'jpeg');
      if (
        !(
          (ext === 'webp' &&
            bytes.toString('latin1', 0, 4) === 'RIFF' &&
            bytes.toString('latin1', 8, 12) === 'WEBP') ||
          (ext === 'jpeg' && bytes.subarray(0, 3).toString('hex') === 'ffd8ff') ||
          (ext === 'png' && bytes.subarray(0, 8).toString('hex') === '89504e470d0a1a0a')
        )
      )
        return;
      return { fileName: `sticker.${ext}`, mimeType: `image/${ext}`, sizeBytes, bytes };
    } catch (error) {
      throw new TelegramError(this.safe(error));
    }
  }
}
