import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  HEBI8_PA_DEFAULT_HOLD_MS,
  queuedInputEvidence,
  type MachineId,
  type PaSayPayload,
  type SessionFilePayload,
  type SessionHistoryInput,
  type SessionId,
  type SessionMeta,
  type SessionTurnInputConfig,
  type WorkspaceHebi8PaSetting,
  type WorkspaceId,
} from '@lody/shared';
import {
  PA_TELEGRAM_MAX_MAPPINGS,
  PaLineStore,
  findTelegramMapping,
  type PaTelegramMessageMapping,
} from '@/lib/pa-line-store';
import { PaRuntime } from './pa-runtime';
import {
  TelegramApi,
  TelegramDeliveryUnknown,
  TelegramError,
  updatesSchema,
} from './pa-telegram-api';
import { PaTelegramBridge } from './pa-telegram-bridge';

const TEST_SECRET_PART = 'AAHfiqksKZ8WmR2z9X1vBcDeFgHiJkLmNoP';
const TEST_BOT_ID = '123456789';
const TEST_BOT_TOKEN = `${TEST_BOT_ID}:${TEST_SECRET_PART}`;
const SECOND_BOT_TOKEN = ['987654321', 'BBHfiqksKZ8WmR2z9X1vBcDeFgHiJkLmNoQ'].join(':');
const ALLOWED_USER_ID = '9007199254740993';
const INTRUDER_USER_ID = '9007199254740999';
const WORKSPACE_ID = 'ws_pa_tg_test' as WorkspaceId;
const HOST_MACHINE_ID = 'mac-pa-host' as MachineId;
const PA_SESSION_ID = '11111111-2222-5333-8444-555555555555' as SessionId;

function makeValidWebpBytes(payloadSize = 32): Buffer {
  const bodySize = Math.max(12, payloadSize);
  const buf = Buffer.alloc(bodySize, 0xaa);
  buf.write('RIFF', 0, 'latin1');
  buf.writeUInt32LE(bodySize - 8, 4);
  buf.write('WEBP', 8, 'latin1');
  return buf;
}

function makeValidPngBytes(totalSize = 64): Buffer {
  const buf = Buffer.alloc(Math.max(16, totalSize), 0xbb);
  Buffer.from('89504e470d0a1a0a', 'hex').copy(buf, 0);
  return buf;
}

function makeValidJpegBytes(totalSize = 48): Buffer {
  const buf = Buffer.alloc(Math.max(12, totalSize), 0xcc);
  Buffer.from('ffd8ffdb', 'hex').copy(buf, 0);
  return buf;
}

type MockRequestRecord = {
  method: string;
  url: string;
  apiMethod?: string;
  rawBody: string;
  jsonBody?: Record<string, unknown>;
};

type MockRouteHandler = (
  req: http.IncomingMessage,
  res: http.ServerResponse,
  record: MockRequestRecord
) => void | Promise<void>;

async function startMockTelegramServer() {
  const requests: MockRequestRecord[] = [];
  const waiters: Array<{
    predicate: (r: MockRequestRecord) => boolean;
    resolve: (r: MockRequestRecord) => void;
  }> = [];
  let handler: MockRouteHandler = (_req, res) => {
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end('{"ok":true,"result":[]}');
  };

  const server = http.createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const chunk of req) {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    }
    const rawBody = Buffer.concat(chunks).toString('utf8');
    const url = req.url ?? '/';
    const botMatch = url.match(/^\/bot[^/]+\/([^/?#]+)/);
    let jsonBody: Record<string, unknown> | undefined;
    if (rawBody.trim().startsWith('{')) {
      try {
        jsonBody = JSON.parse(rawBody) as Record<string, unknown>;
      } catch {
        jsonBody = undefined;
      }
    }
    const record: MockRequestRecord = {
      method: req.method ?? 'GET',
      url,
      ...(botMatch?.[1] ? { apiMethod: botMatch[1] } : {}),
      rawBody,
      ...(jsonBody ? { jsonBody } : {}),
    };
    requests.push(record);
    for (let i = waiters.length - 1; i >= 0; i -= 1) {
      if (waiters[i]!.predicate(record)) {
        const matched = waiters.splice(i, 1)[0]!;
        matched.resolve(record);
      }
    }
    await handler(req, res, record);
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const port = (server.address() as AddressInfo).port;
  const baseUrl = `http://127.0.0.1:${port}`;

  return {
    baseUrl,
    requests,
    setHandler(next: MockRouteHandler) {
      handler = next;
    },
    waitForRequest(predicate: (r: MockRequestRecord) => boolean): Promise<MockRequestRecord> {
      const existing = requests.find(predicate);
      if (existing) return Promise.resolve(existing);
      return new Promise<MockRequestRecord>((resolve) => {
        waiters.push({ predicate, resolve });
      });
    },
    waitForNthMethod(apiMethod: string, count: number): Promise<MockRequestRecord> {
      const matching = requests.filter((r) => r.apiMethod === apiMethod);
      if (matching.length >= count) return Promise.resolve(matching[count - 1]!);
      return new Promise<MockRequestRecord>((resolve) => {
        waiters.push({
          predicate: () => requests.filter((r) => r.apiMethod === apiMethod).length >= count,
          resolve,
        });
      });
    },
    async close() {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}

describe('TelegramApi & PaTelegramBridge edge adapter with local Mock Telegram HTTP Server', () => {
  let tmpDir: string;
  let mockServer: Awaited<ReturnType<typeof startMockTelegramServer>>;

  beforeEach(async () => {
    tmpDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'lody-pa-tg-test-'));
    mockServer = await startMockTelegramServer();
  });

  afterEach(async () => {
    await mockServer.close();
    await fs.promises.rm(tmpDir, { recursive: true, force: true });
  });

  it('preserves 64-bit integer IDs via JSON.parse reviver, enforces redirect:error, and redacts Bot Token across all failure paths', async () => {
    const ac = new AbortController();
    const api = new TelegramApi(TEST_BOT_TOKEN, {
      apiBaseUrl: mockServer.baseUrl,
      sleep: async () => undefined,
    });

    mockServer.setHandler((_req, res) => {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(
        `{"ok":true,"result":[{"update_id":9007199254740993,"message":{"message_id":9223372036854775807,"from":{"id":${ALLOWED_USER_ID}},"chat":{"id":${ALLOWED_USER_ID},"type":"private"},"text":"echo ${TEST_BOT_TOKEN}"}}]}`
      );
    });
    const rawUpdates = await api.call('getUpdates', { offset: 0 }, ac.signal);
    const parsed = updatesSchema.parse(rawUpdates);
    expect(parsed).toHaveLength(1);
    expect(parsed[0]?.update_id).toBe('9007199254740993');
    expect(parsed[0]?.message?.message_id).toBe('9223372036854775807');
    expect(parsed[0]?.message?.from?.id).toBe(ALLOWED_USER_ID);
    expect(parsed[0]?.message?.chat.id).toBe(ALLOWED_USER_ID);
    expect(parsed[0]?.message?.text).not.toContain(TEST_BOT_TOKEN);
    expect(parsed[0]?.message?.text).not.toContain(TEST_SECRET_PART);

    mockServer.setHandler((_req, res) => {
      res.writeHead(401, { 'content-type': 'application/json' });
      res.end(
        JSON.stringify({
          ok: false,
          error_code: 401,
          description: `Unauthorized for ${TEST_BOT_TOKEN} (${encodeURIComponent(TEST_BOT_TOKEN)}) secret=${TEST_SECRET_PART}`,
        })
      );
    });
    let caught401: unknown;
    try {
      await api.call('getMe', {}, ac.signal);
    } catch (err) {
      caught401 = err;
    }
    expect(caught401).toBeInstanceOf(TelegramError);
    expect((caught401 as TelegramError).status).toBe(401);
    expect((caught401 as TelegramError).permanent).toBe(true);
    expect((caught401 as TelegramError).message).not.toContain(TEST_BOT_TOKEN);
    expect((caught401 as TelegramError).message).not.toContain(TEST_SECRET_PART);

    let redirectFollowed = false;
    mockServer.setHandler((req, res) => {
      if (req.url === '/redirect-target') {
        redirectFollowed = true;
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end('{"ok":true,"result":{}}');
        return;
      }
      res.writeHead(302, { location: `${mockServer.baseUrl}/redirect-target` });
      res.end();
    });
    let redirectErr: unknown;
    try {
      await api.call('getMe', {}, ac.signal);
    } catch (err) {
      redirectErr = err;
    }
    expect(redirectFollowed).toBe(false);
    expect(redirectErr).toBeInstanceOf(TelegramError);
    expect((redirectErr as TelegramError).message).not.toContain(TEST_BOT_TOKEN);
    expect((redirectErr as TelegramError).message).not.toContain(TEST_SECRET_PART);
  });

  it('handles 409 conflict, 429 retry_after backoff, quote 400 fallback, and TelegramDeliveryUnknown without blind duplicate resends', async () => {
    const ac = new AbortController();
    const sleeps: number[] = [];
    const sharedRateLimit = { until: 0 };
    const api = new TelegramApi(
      TEST_BOT_TOKEN,
      {
        apiBaseUrl: mockServer.baseUrl,
        sleep: async (ms) => {
          sleeps.push(ms);
        },
      },
      sharedRateLimit
    );

    mockServer.setHandler((_req, res) => {
      res.writeHead(409, { 'content-type': 'application/json' });
      res.end(
        '{"ok":false,"error_code":409,"description":"Conflict: terminated by other getUpdates"}'
      );
    });
    await expect(api.call('getUpdates', { offset: 0 }, ac.signal)).rejects.toMatchObject({
      status: 409,
    });

    const sendPayloads: Array<Record<string, unknown>> = [];
    mockServer.setHandler((_req, res, rec) => {
      sendPayloads.push(rec.jsonBody ?? {});
      const replyParams = rec.jsonBody?.reply_parameters as { quote?: string } | undefined;
      if (replyParams?.quote) {
        res.writeHead(400, { 'content-type': 'application/json' });
        res.end('{"ok":false,"error_code":400,"description":"Bad Request: QUOTE_TEXT_INVALID"}');
        return;
      }
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end('{"ok":true,"result":{"message_id":777}}');
    });
    const quoteFallbackRes = await api.deliver(
      'sendMessage',
      {
        chat_id: ALLOWED_USER_ID,
        text: 'hello',
        reply_parameters: {
          message_id: 101,
          allow_sending_without_reply: true,
          quote: 'stale quote',
        },
      },
      ac.signal,
      Date.now() + 30_000
    );
    expect(quoteFallbackRes).toEqual({ message_id: '777' });
    expect(sendPayloads).toHaveLength(2);
    expect(sendPayloads[0]?.reply_parameters).toMatchObject({
      message_id: 101,
      quote: 'stale quote',
    });
    expect(sendPayloads[1]?.reply_parameters).toEqual({
      message_id: 101,
      allow_sending_without_reply: true,
    });

    let rateAttempts = 0;
    mockServer.setHandler((_req, res) => {
      rateAttempts += 1;
      if (rateAttempts === 1) {
        res.writeHead(429, { 'content-type': 'application/json' });
        res.end(
          '{"ok":false,"error_code":429,"description":"Too Many Requests","parameters":{"retry_after":1}}'
        );
        return;
      }
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end('{"ok":true,"result":{"message_id":778}}');
    });
    sharedRateLimit.until = 0;
    const after429Promise = api.deliver(
      'sendMessage',
      { chat_id: ALLOWED_USER_ID, text: 'after 429' },
      ac.signal,
      Date.now() + 30_000
    );
    const after429 = await after429Promise;
    expect(after429).toEqual({ message_id: '778' });
    expect(sleeps).toContain(1000);
    sharedRateLimit.until = 0;

    let ambiguousHits = 0;
    mockServer.setHandler((_req, res) => {
      ambiguousHits += 1;
      res.writeHead(502, { 'content-type': 'text/plain' });
      res.end(`Bad Gateway /bot${TEST_BOT_TOKEN}/sendMessage`);
    });
    let unknownErr: unknown;
    try {
      await api.deliver(
        'sendMessage',
        { chat_id: ALLOWED_USER_ID, text: 'once only' },
        ac.signal,
        Date.now() + 30_000
      );
    } catch (err) {
      unknownErr = err;
    }
    expect(unknownErr).toBeInstanceOf(TelegramDeliveryUnknown);
    expect(ambiguousHits).toBe(1);
    expect((unknownErr as Error).message).not.toContain(TEST_BOT_TOKEN);
  });

  it('streams sticker static/thumbnail downloads <= 2 MiB and enforces WEBP/PNG/JPEG magic bytes', async () => {
    const ac = new AbortController();
    const api = new TelegramApi(TEST_BOT_TOKEN, {
      apiBaseUrl: mockServer.baseUrl,
    });

    let filePathToReturn = 'stickers/valid.webp';
    let serveBody: (res: http.ServerResponse) => void = (res) => {
      const bytes = makeValidWebpBytes(64);
      res.writeHead(200, {
        'content-type': 'image/webp',
        'content-length': String(bytes.byteLength),
      });
      res.end(bytes);
    };

    mockServer.setHandler((req, res, rec) => {
      if (rec.apiMethod === 'getFile') {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ ok: true, result: { file_path: filePathToReturn } }));
        return;
      }
      if (req.url?.startsWith(`/file/bot${TEST_BOT_TOKEN}/`)) {
        serveBody(res);
        return;
      }
      res.writeHead(404).end();
    });

    const webpImg = await api.image({ file_id: 'stk_webp' }, ac.signal);
    expect(webpImg?.mimeType).toBe('image/webp');
    expect(webpImg?.fileName).toBe('sticker.webp');
    expect(webpImg?.sizeBytes).toBe(64);

    filePathToReturn = 'thumbnails/anim_thumb.jpg';
    serveBody = (res) => {
      const bytes = makeValidJpegBytes(80);
      res.writeHead(200, { 'content-type': 'image/jpeg' });
      res.end(bytes);
    };
    const jpgThumb = await api.image(
      {
        file_id: 'stk_tgs_raw',
        is_animated: true,
        thumbnail: { file_id: 'thumb_jpg_1', file_size: 80 },
      },
      ac.signal
    );
    expect(jpgThumb?.mimeType).toBe('image/jpeg');
    expect(jpgThumb?.fileName).toBe('sticker.jpeg');

    filePathToReturn = 'stickers/static.png';
    serveBody = (res) => {
      const bytes = makeValidPngBytes(72);
      res.writeHead(200, { 'content-type': 'image/png' });
      res.end(bytes);
    };
    const pngImg = await api.image({ file_id: 'stk_png' }, ac.signal);
    expect(pngImg?.mimeType).toBe('image/png');

    filePathToReturn = 'stickers/fake.webp';
    serveBody = (res) => {
      res.writeHead(200, { 'content-type': 'image/webp' });
      res.end(Buffer.from('<html>not a real webp image</html>', 'utf8'));
    };
    expect(await api.image({ file_id: 'stk_fake' }, ac.signal)).toBeUndefined();

    filePathToReturn = '../secrets/token.webp';
    expect(await api.image({ file_id: 'stk_traversal' }, ac.signal)).toBeUndefined();

    filePathToReturn = 'stickers/oversized.webp';
    serveBody = (res) => {
      res.writeHead(200, { 'content-type': 'image/webp' });
      const headerChunk = makeValidWebpBytes(1024 * 1024);
      res.write(headerChunk);
      res.write(Buffer.alloc(1024 * 1024 + 1024, 0x11));
      res.end();
    };
    expect(await api.image({ file_id: 'stk_huge' }, ac.signal)).toBeUndefined();
  });

  it('persists 0700/0600 host-local telegram-secret.json and 512-capped telegram-state.json outside transferable line files', async () => {
    const store = new PaLineStore(() => tmpDir);
    await store.writeTelegramSecret(WORKSPACE_ID, {
      v: 1,
      enabled: true,
      botToken: TEST_BOT_TOKEN,
      allowedUserId: ALLOWED_USER_ID,
      mirrorMode: 'tg_and_proactive',
      updatedAt: '2026-12-13T00:00:00.000Z',
    });

    const mappings: Record<string, PaTelegramMessageMapping> = {};
    for (let i = 1; i <= PA_TELEGRAM_MAX_MAPPINGS + 12; i += 1) {
      const tgId = `tg:${i}`;
      mappings[tgId] = {
        tgMessageId: tgId,
        turnId: `u-${i}`,
        targetId: i % 2 === 0 ? `say_spoke${i}:0` : `u-${i}`,
        ...(i % 2 === 0 ? { spokeId: `say_spoke${i}`, partIndex: 0, chunkIndex: 0 } : {}),
        from: i % 2 === 0 ? 'pa' : 'user',
        quote: `msg ${i}`,
        timestamp: '2026-12-13T00:00:00.000Z',
      };
    }
    const savedState = await store.writeTelegramState(WORKSPACE_ID, {
      v: 1,
      botId: TEST_BOT_ID,
      allowedUserId: ALLOWED_USER_ID,
      offset: '9007199254740994',
      mappings,
    });

    expect(Object.keys(savedState.mappings)).toHaveLength(PA_TELEGRAM_MAX_MAPPINGS);
    expect(savedState.mappings['tg:1']).toBeUndefined();
    expect(savedState.mappings['tg:13']).toBeDefined();
    expect(findTelegramMapping(savedState, 'say_spoke20')?.tgMessageId).toBe('tg:20');
    expect(findTelegramMapping(savedState, 'u-21')?.tgMessageId).toBe('tg:21');

    const paDirStat = await fs.promises.stat(path.join(tmpDir, 'pa', WORKSPACE_ID));
    const secretStat = await fs.promises.stat(
      path.join(tmpDir, 'pa', WORKSPACE_ID, 'telegram-secret.json')
    );
    const stateStat = await fs.promises.stat(
      path.join(tmpDir, 'pa', WORKSPACE_ID, 'telegram-state.json')
    );
    expect(paDirStat.mode & 0o777).toBe(0o700);
    expect(secretStat.mode & 0o777).toBe(0o600);
    expect(stateStat.mode & 0o777).toBe(0o600);

    const stateRaw = await fs.promises.readFile(
      path.join(tmpDir, 'pa', WORKSPACE_ID, 'telegram-state.json'),
      'utf8'
    );
    expect(stateRaw).not.toContain(TEST_BOT_TOKEN);
    expect(stateRaw).not.toContain(TEST_SECRET_PART);

    await store.writeState(WORKSPACE_ID, { lastDeliveredWatermarkMs: 1_700_000_000_000 });
    const transferable = await store.listTransferableLineFiles(WORKSPACE_ID);
    expect(transferable.map((f) => f.relativePath)).toEqual(['state.json']);
  });

  it('enforces private-chat 64-bit allowedUserId whitelist, 6-day idle offset reset, standard inbound pipeline, sticker 192KiB threshold, reaction wake, outbound 400 reaction isolation, and typing lifecycle', async () => {
    let nowMs = Date.parse('2026-12-13T01:00:00.000Z');
    const store = new PaLineStore(() => tmpDir);
    const turns = new Map<string, SessionHistoryInput>();
    const receipts: string[] = [];
    const signedEvidences: Array<{ turnId: string; evidence: string | undefined }> = [];
    const keptImages: Array<{ fileName: string; sizeBytes: number }> = [];
    const dispatched: SessionId[] = [];
    const appliedReactions: Array<{ targetId: string; emoji: string; active: boolean }> = [];
    const reactionWakes: Array<{ reactionLine: string; channel?: string; tgMessageId?: string }> =
      [];
    const stampedSays: PaSayPayload[] = [];
    let flushCount = 0;
    let metaState: SessionMeta = { id: PA_SESSION_ID, machineId: HOST_MACHINE_ID } as SessionMeta;

    const setting: WorkspaceHebi8PaSetting = {
      v: 1,
      paSessionId: PA_SESSION_ID,
      hostMachineId: HOST_MACHINE_ID,
      legacyBoardsMode: 'readonly',
      holdMs: HEBI8_PA_DEFAULT_HOLD_MS,
      reactionWakeMode: 'confirm_only',
    };

    const runtime = new PaRuntime({
      workspaceId: WORKSPACE_ID,
      hostMachineId: HOST_MACHINE_ID,
      lineStore: store,
      clock: {
        now: () => nowMs,
        setTimer: (fn, ms) => setTimeout(fn, ms),
        clearTimer: (h) => clearTimeout(h as NodeJS.Timeout),
      },
      callbacks: {
        stampPaSayMeta: async ({ payload }) => {
          stampedSays.push(structuredClone(payload));
        },
        applyUserReaction: async ({ targetId, emoji, active }) => {
          appliedReactions.push({ targetId, emoji, active });
        },
        wakeFromReaction: async ({ reactionLine, channel, tgMessageId }) => {
          reactionWakes.push({ reactionLine, channel, tgMessageId });
          return 'pa-react-tg-1';
        },
      },
    });

    await store.writeTelegramState(WORKSPACE_ID, {
      v: 1,
      botId: TEST_BOT_ID,
      allowedUserId: ALLOWED_USER_ID,
      offset: '500',
      lastUpdateReceivedAt: new Date(nowMs - 7 * 86_400_000).toISOString(),
      mappings: {},
    });

    const smallWebp = makeValidWebpBytes(120);
    const largePng = makeValidPngBytes(220 * 1024);
    const pollOffsetsSeen: string[] = [];
    const outboundCalls: Array<{ method: string; body: Record<string, unknown> }> = [];
    let pollRound = 0;
    let releaseNextPoll: (() => void) | null = null;
    let rejectReaction400 = true;

    mockServer.setHandler(async (req, res, rec) => {
      if (rec.apiMethod === 'getUpdates') {
        const offsetMatch = rec.rawBody.match(/"offset":(\d+)/);
        pollOffsetsSeen.push(offsetMatch?.[1] ?? '');
        pollRound += 1;
        if (pollRound === 1) {
          res.writeHead(200, { 'content-type': 'application/json' });
          res.end(
            `{"ok":true,"result":[` +
              `{"update_id":9007199254740991,"message":{"message_id":10,"from":{"id":${ALLOWED_USER_ID}},"chat":{"id":${ALLOWED_USER_ID},"type":"group"},"text":"group chat ignored"}},` +
              `{"update_id":9007199254740992,"message":{"message_id":11,"from":{"id":${INTRUDER_USER_ID}},"chat":{"id":${INTRUDER_USER_ID},"type":"private"},"text":"intruder ignored"}},` +
              `{"update_id":9007199254740993,"message_reaction":{"message_id":11,"user":{"id":${INTRUDER_USER_ID}},"chat":{"id":${INTRUDER_USER_ID},"type":"private"},"old_reaction":[],"new_reaction":[{"type":"emoji","emoji":"👍"}]}},` +
              `{"update_id":9007199254740994,"message":{"message_id":101,"from":{"id":${ALLOWED_USER_ID}},"chat":{"id":${ALLOWED_USER_ID},"type":"private"},"text":"帮我看下构建","reply_to_message":{"message_id":99,"from":{"id":${TEST_BOT_ID}},"text":"上次汇报"},"quote":{"text":"上次汇报"}}},` +
              `{"update_id":9007199254740995,"message":{"message_id":102,"from":{"id":${ALLOWED_USER_ID}},"chat":{"id":${ALLOWED_USER_ID},"type":"private"},"sticker":{"file_id":"stk_small_webp","file_unique_id":"uniq_small","emoji":"🐍","set_name":"HebiSet","file_size":120}}},` +
              `{"update_id":9007199254740996,"message":{"message_id":103,"from":{"id":${ALLOWED_USER_ID}},"chat":{"id":${ALLOWED_USER_ID},"type":"private"},"sticker":{"file_id":"stk_large_png","file_unique_id":"uniq_large","emoji":"🔥","set_name":"BigSet","file_size":${largePng.byteLength}}}}` +
              `]}`
          );
          return;
        }
        await new Promise<void>((resolve) => {
          releaseNextPoll = resolve;
          req.on('close', () => resolve());
        });
        if (!res.writableEnded) {
          if (pollRound === 2) {
            res.writeHead(200, { 'content-type': 'application/json' });
            res.end(
              `{"ok":true,"result":[{"update_id":9007199254740997,"message_reaction":{"message_id":501,"user":{"id":${ALLOWED_USER_ID}},"chat":{"id":${ALLOWED_USER_ID},"type":"private"},"old_reaction":[],"new_reaction":[{"type":"emoji","emoji":"👍"}]}}]}`
            );
          } else {
            res.writeHead(200, { 'content-type': 'application/json' });
            res.end('{"ok":true,"result":[]}');
          }
        }
        return;
      }
      if (rec.apiMethod === 'getFile') {
        const fid = String(rec.jsonBody?.file_id ?? '');
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(
          JSON.stringify({
            ok: true,
            result: {
              file_path: fid === 'stk_small_webp' ? 'stickers/small.webp' : 'stickers/large.png',
            },
          })
        );
        return;
      }
      if (req.url?.endsWith('/stickers/small.webp')) {
        res.writeHead(200, { 'content-type': 'image/webp' });
        res.end(smallWebp);
        return;
      }
      if (req.url?.endsWith('/stickers/large.png')) {
        res.writeHead(200, { 'content-type': 'image/png' });
        res.end(largePng);
        return;
      }
      if (rec.apiMethod === 'sendChatAction') {
        outboundCalls.push({ method: 'sendChatAction', body: rec.jsonBody ?? {} });
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end('{"ok":true,"result":true}');
        return;
      }
      if (rec.apiMethod === 'setMessageReaction') {
        outboundCalls.push({ method: 'setMessageReaction', body: rec.jsonBody ?? {} });
        if (rejectReaction400) {
          res.writeHead(400, { 'content-type': 'application/json' });
          res.end('{"ok":false,"error_code":400,"description":"Bad Request: REACTION_INVALID"}');
          return;
        }
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end('{"ok":true,"result":true}');
        return;
      }
      if (rec.apiMethod === 'sendMessage') {
        outboundCalls.push({ method: 'sendMessage', body: rec.jsonBody ?? {} });
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(
          `{"ok":true,"result":{"message_id":${500 + outboundCalls.filter((c) => c.method === 'sendMessage').length}}}`
        );
        return;
      }
      if (rec.apiMethod === 'sendSticker') {
        outboundCalls.push({ method: 'sendSticker', body: rec.jsonBody ?? {} });
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(
          '{"ok":true,"result":{"message_id":599,"sticker":{"file_id":"stk_out_real","emoji":"🎉","set_name":"PartyPack"}}}'
        );
        return;
      }
      res.writeHead(404).end();
    });

    const bridge = new PaTelegramBridge({
      workspaceId: WORKSPACE_ID,
      machineId: HOST_MACHINE_ID,
      userId: 'user-owner',
      lineStore: store,
      runtime,
      apiBaseUrl: mockServer.baseUrl,
      now: () => nowMs,
      typingMs: 25,
      sleep: async () => undefined,
      liveSetting: async () => setting,
      resolveAgent: async () => ({ cliType: 'builtin', agentType: 'codex' }),
      recordReceipt: async (_sid, turnId) => {
        receipts.push(turnId);
      },
      signInput: async (_sid, turnId, cfg: SessionTurnInputConfig) => {
        const evidence = queuedInputEvidence(cfg);
        signedEvidences.push({ turnId, evidence });
        return `sig:${turnId}`;
      },
      keepImage: async (_sid, img): Promise<SessionFilePayload> => {
        keptImages.push({ fileName: img.fileName, sizeBytes: img.sizeBytes });
        return {
          type: 'file',
          fileId: `file-${keptImages.length}`,
          fileName: img.fileName,
          mimeType: img.mimeType,
          sizeBytes: img.sizeBytes,
          sha256: 'deadbeef',
          textPreview: false,
          transport: 'local',
          machineId: HOST_MACHINE_ID,
          uploadedAt: nowMs,
        };
      },
      flush: async () => {
        flushCount += 1;
      },
      dispatch: (sid) => {
        dispatched.push(sid);
      },
      backend: async () => ({
        readTurn: async (id) =>
          turns.has(id)
            ? { state: 'ready' as const, turn: turns.get(id)! as never }
            : { state: 'missing' as const },
        appendUserTurn: async (turn) => {
          turns.set(turn.id, turn);
        },
        publishUserTurnActivation: vi.fn(async () => undefined),
        getMetaState: async () => metaState,
        readHistory: async () => [...turns.values()] as never,
      }),
    });

    try {
      const configured = await bridge.configure(setting, {
        enabled: true,
        botToken: TEST_BOT_TOKEN,
        allowedUserId: ALLOWED_USER_ID,
        mirrorMode: 'tg_and_proactive',
      });
      expect(configured).toMatchObject({
        enabled: true,
        hasBotToken: true,
        maskedBotToken: '...mNoP',
        botId: TEST_BOT_ID,
        allowedUserId: ALLOWED_USER_ID,
        running: true,
      });

      await mockServer.waitForNthMethod('getUpdates', 2);

      expect(pollOffsetsSeen[0]).toBe('0');
      expect(pollOffsetsSeen[1]).toBe('9007199254740997');

      expect(turns.size).toBe(3);
      expect(receipts).toHaveLength(3);
      expect(signedEvidences).toHaveLength(3);
      expect(dispatched).toEqual([PA_SESSION_ID, PA_SESSION_ID, PA_SESSION_ID]);
      expect(flushCount).toBeGreaterThanOrEqual(3);

      const storedTurns = [...turns.values()];
      const textTurn = storedTurns.find((t) => t.inputConfig?.paTgMessageId === 'tg:101')!;
      expect(textTurn.e2eeIntent).toBe(`sig:${textTurn.id}`);
      expect(textTurn.inputConfig?.paChannel).toBe('telegram');
      expect(textTurn.paReplyTo).toEqual({
        targetId: 'tg:99',
        from: 'pa',
        quote: '上次汇报',
      });

      const smallStickerTurn = storedTurns.find((t) => t.inputConfig?.paTgMessageId === 'tg:102')!;
      expect(smallStickerTurn.inputConfig?.paSticker?.previewDataUrl).toMatch(
        /^data:image\/webp;base64,/
      );
      expect(smallStickerTurn.items.some((i) => i.type === 'file')).toBe(true);

      const largeStickerTurn = storedTurns.find((t) => t.inputConfig?.paTgMessageId === 'tg:103')!;
      expect(largeStickerTurn.inputConfig?.paSticker?.fileId).toBe('stk_large_png');
      expect(largeStickerTurn.inputConfig?.paSticker?.previewDataUrl).toBeUndefined();
      expect(largeStickerTurn.items.some((i) => i.type === 'file')).toBe(true);
      expect(keptImages).toHaveLength(2);

      const diskState = await store.readTelegramState(WORKSPACE_ID);
      expect(diskState.mappings['tg:102']?.sticker?.previewDataUrl).toBeUndefined();

      await runtime.beginRound({
        sessionId: PA_SESSION_ID,
        userTurnId: textTurn.id,
        assistantTurnId: 'a-tg-round-1',
        rawPromptText: '帮我看下构建',
        channel: 'telegram',
        tgMessageId: 'tg:101',
        freshAcpSession: false,
      });
      await mockServer.waitForNthMethod('sendChatAction', 2);

      await expect(
        runtime.recordSay(PA_SESSION_ID, {
          parts: ['测试非法表情'],
          react: '🚀',
        })
      ).rejects.toThrow(/PA_SAY_INVALID_TELEGRAM_REACT/);

      const sayResult = await runtime.recordSay(PA_SESSION_ID, {
        parts: ['进展见 [构建会话](lody://session/abcdef1234567890)'],
        sticker: 'CAACAgIAAxkBAAOut',
        replyTo: 'tg:101',
        react: '❤️',
        end: true,
      });
      expect(sayResult.telegramDelivery?.status).toBe('partial');
      expect(sayResult.telegramDelivery?.sentCount).toBe(2);
      expect(sayResult.telegramDelivery?.totalCount).toBe(3);

      const sentMsgCall = outboundCalls.find((c) => c.method === 'sendMessage')!;
      expect(sentMsgCall.body.text).toBe('进展见 构建会话 [会话 #abcdef12]');
      expect(sentMsgCall.body.reply_parameters).toMatchObject({
        message_id: 101,
        allow_sending_without_reply: true,
      });

      const sentStickerCall = outboundCalls.find((c) => c.method === 'sendSticker')!;
      expect(sentStickerCall.body.sticker).toBe('CAACAgIAAxkBAAOut');
      expect(outboundCalls.filter((c) => c.method === 'sendMessage')).toHaveLength(1);
      expect(sayResult.paSay.sticker).toMatchObject({
        fileId: 'CAACAgIAAxkBAAOut',
        emoji: '🎉',
        setName: 'PartyPack',
      });
      expect(stampedSays.at(-1)?.parts).toEqual([
        '进展见 [构建会话](lody://session/abcdef1234567890)',
        '[贴纸 🎉 · PartyPack]',
      ]);

      await runtime.finishRound({ sessionId: PA_SESSION_ID, cancelled: false });

      releaseNextPoll?.();
      await mockServer.waitForNthMethod('getUpdates', 3);
      expect(appliedReactions).toEqual([
        {
          targetId: sayResult.spokeId,
          emoji: '👍',
          active: true,
        },
      ]);
      expect(reactionWakes).toHaveLength(1);
      expect(reactionWakes[0]).toMatchObject({
        channel: 'telegram',
        tgMessageId: 'tg:501',
      });

      const beforeDesktopCount = outboundCalls.filter((c) => c.method === 'sendMessage').length;
      await runtime.beginRound({
        sessionId: PA_SESSION_ID,
        userTurnId: 'u-desktop-only',
        assistantTurnId: 'a-desktop-only',
        rawPromptText: '纯桌面闲聊',
        channel: 'lody',
        isNonHumanWake: false,
        freshAcpSession: false,
      });
      const desktopSay = await runtime.recordSay(PA_SESSION_ID, {
        parts: ['这条只在桌面显示'],
      });
      expect(desktopSay.telegramDelivery).toBeUndefined();
      expect(outboundCalls.filter((c) => c.method === 'sendMessage')).toHaveLength(
        beforeDesktopCount
      );
      await runtime.finishRound({ sessionId: PA_SESSION_ID, cancelled: false });
    } finally {
      releaseNextPoll?.();
      await bridge.dispose();
      runtime.dispose();
    }
  });

  it('auto-pauses on HTTP 409 Conflict, HTTP 401 Unauthorized, and same-host duplicate bot token without spinning in background', async () => {
    const storeA = new PaLineStore(() => path.join(tmpDir, 'ws-a'));
    const storeB = new PaLineStore(() => path.join(tmpDir, 'ws-b'));
    const settingA: WorkspaceHebi8PaSetting = {
      v: 1,
      paSessionId: PA_SESSION_ID,
      hostMachineId: HOST_MACHINE_ID,
      legacyBoardsMode: 'readonly',
      holdMs: 0,
    };
    const settingB: WorkspaceHebi8PaSetting = {
      ...settingA,
      paSessionId: '22222222-3333-5444-8555-666666666666' as SessionId,
    };
    const runtimeA = new PaRuntime({
      workspaceId: 'ws_a' as WorkspaceId,
      hostMachineId: HOST_MACHINE_ID,
      lineStore: storeA,
    });
    const runtimeB = new PaRuntime({
      workspaceId: 'ws_b' as WorkspaceId,
      hostMachineId: HOST_MACHINE_ID,
      lineStore: storeB,
    });

    let nextPollErrorStatus: 409 | 401 | null = null;
    let resolveErrorDelivered: (() => void) | null = null;
    let releaseHold: (() => void) | null = null;
    mockServer.setHandler(async (req, res, rec) => {
      if (rec.apiMethod === 'getUpdates') {
        if (nextPollErrorStatus === 409) {
          res.on('finish', () => resolveErrorDelivered?.());
          res.writeHead(409, { 'content-type': 'application/json' });
          res.end('{"ok":false,"error_code":409,"description":"Conflict"}');
          return;
        }
        if (nextPollErrorStatus === 401) {
          res.on('finish', () => resolveErrorDelivered?.());
          res.writeHead(401, { 'content-type': 'application/json' });
          res.end(`{"ok":false,"error_code":401,"description":"Unauthorized ${SECOND_BOT_TOKEN}"}`);
          return;
        }
        await new Promise<void>((resolve) => {
          releaseHold = resolve;
          req.on('close', () => resolve());
        });
        if (!res.writableEnded) {
          res.writeHead(200, { 'content-type': 'application/json' });
          res.end('{"ok":true,"result":[]}');
        }
        return;
      }
      res.writeHead(200, { 'content-type': 'application/json' }).end('{"ok":true,"result":{}}');
    });

    const makeBridge = (
      wsId: WorkspaceId,
      store: PaLineStore,
      rt: PaRuntime,
      s: WorkspaceHebi8PaSetting
    ) =>
      new PaTelegramBridge({
        workspaceId: wsId,
        machineId: HOST_MACHINE_ID,
        userId: 'user-1',
        lineStore: store,
        runtime: rt,
        apiBaseUrl: mockServer.baseUrl,
        liveSetting: async () => s,
        resolveAgent: async () => ({ cliType: 'builtin', agentType: 'codex' }),
        recordReceipt: async () => undefined,
        signInput: async () => undefined,
        keepImage: async () => ({}) as never,
        flush: async () => undefined,
        dispatch: () => undefined,
        backend: async () =>
          ({
            readTurn: async () => ({ state: 'missing' }),
            appendUserTurn: async () => undefined,
            publishUserTurnActivation: async () => undefined,
            getMetaState: async () => undefined,
            readHistory: async () => [],
          }) as never,
      });

    const bridgeA = makeBridge('ws_a' as WorkspaceId, storeA, runtimeA, settingA);
    const bridgeB = makeBridge('ws_b' as WorkspaceId, storeB, runtimeB, settingB);

    try {
      await bridgeA.configure(settingA, {
        enabled: true,
        botToken: SECOND_BOT_TOKEN,
        allowedUserId: ALLOWED_USER_ID,
      });
      await mockServer.waitForNthMethod('getUpdates', 1);
      expect(bridgeA.status().running).toBe(true);

      const dupStatus = await bridgeB.configure(settingB, {
        enabled: true,
        botToken: SECOND_BOT_TOKEN,
        allowedUserId: ALLOWED_USER_ID,
      });
      expect(dupStatus.running).toBe(false);
      expect(dupStatus.conflict).toBe(true);

      const delivered409 = new Promise<void>((resolve) => {
        resolveErrorDelivered = resolve;
      });
      nextPollErrorStatus = 409;
      releaseHold?.();
      await delivered409;
      await (bridgeA as unknown as { run?: { polling: Promise<void> } }).run?.polling;
      await bridgeA.reconcile(settingA);
      const after409 = bridgeA.status();
      expect(after409.running).toBe(false);
      expect(after409.conflict).toBe(true);
      expect(after409.lastError).toContain('409 Conflict');

      const delivered401 = new Promise<void>((resolve) => {
        resolveErrorDelivered = resolve;
      });
      nextPollErrorStatus = 401;
      await bridgeA.configure(settingA, { enabled: true });
      await delivered401;
      await (bridgeA as unknown as { run?: { polling: Promise<void> } }).run?.polling;
      await bridgeA.reconcile(settingA);
      const after401 = bridgeA.status();
      expect(after401.running).toBe(false);
      expect(after401.conflict).toBeUndefined();
      expect(after401.lastError).toContain('401');
      expect(after401.lastError).not.toContain(SECOND_BOT_TOKEN);
    } finally {
      releaseHold?.();
      await bridgeA.dispose();
      await bridgeB.dispose();
      runtimeA.dispose();
      runtimeB.dispose();
    }
  });

  it('retries flush() when turn is already ready in memory before advancing offset, and deduplicates redelivered message_reaction wakes', async () => {
    const store = new PaLineStore(() => path.join(tmpDir, 'ws-retry'));
    const turns = new Map<string, SessionHistoryInput>();
    let metaState: SessionMeta = { id: PA_SESSION_ID, machineId: HOST_MACHINE_ID } as SessionMeta;
    const dispatched: SessionId[] = [];
    const wakeCalls: string[] = [];
    let flushAttempts = 0;
    let failFlushUntilAttempt = 2;

    const setting: WorkspaceHebi8PaSetting = {
      v: 1,
      paSessionId: PA_SESSION_ID,
      hostMachineId: HOST_MACHINE_ID,
      legacyBoardsMode: 'readonly',
      holdMs: 0,
      reactionWakeMode: 'confirm_only',
    };

    const doFlush = async () => {
      flushAttempts += 1;
      if (flushAttempts <= failFlushUntilAttempt) {
        throw new Error(`disk flush failed #${flushAttempts}`);
      }
    };

    const runtime = new PaRuntime({
      workspaceId: WORKSPACE_ID,
      hostMachineId: HOST_MACHINE_ID,
      lineStore: store,
      callbacks: {
        readUserTurnState: async ({ userTurnId }) => {
          const existing = turns.get(userTurnId);
          return existing
            ? { status: existing.status ?? 'pending', paDelivery: existing.paDelivery }
            : undefined;
        },
        applyUserReaction: async () => undefined,
        wakeFromReaction: async ({ reactionLine, channel, tgMessageId, wakeTurnId }) => {
          const turnId = wakeTurnId ?? 'pa-react-fallback';
          wakeCalls.push(turnId);
          if (!turns.has(turnId)) {
            turns.set(turnId, {
              id: turnId,
              role: 'user',
              timestamp: '2026-12-13T08:00:00.000Z',
              status: 'pending',
              paDelivery: 'delivered',
              items: [{ type: 'text', text: reactionLine }],
              fileDiff: [],
              inputConfig: {
                cliType: 'builtin',
                agentType: 'codex',
                prompt: reactionLine,
                ...(channel ? { paChannel: channel } : {}),
                ...(tgMessageId ? { paTgMessageId: tgMessageId } : {}),
                _paImmediate: true,
              },
            });
            metaState = { ...metaState, latestUserMsgId: turnId } as SessionMeta;
          }
          await doFlush();
          return turnId;
        },
      },
    });

    const pollOffsets: string[] = [];
    let phase: 'msg' | 'react_inner_fail' | 'react_outer_fail' | 'idle' = 'msg';
    let releaseIdlePoll: (() => void) | null = null;
    let resolvePhaseAdvanced: (() => void) | null = null;

    mockServer.setHandler(async (req, res, rec) => {
      if (rec.apiMethod === 'getUpdates') {
        const offset = rec.rawBody.match(/"offset":(\d+)/)?.[1] ?? '';
        pollOffsets.push(offset);
        if (phase === 'msg') {
          if (offset === '0') {
            res.writeHead(200, { 'content-type': 'application/json' });
            res.end(
              `{"ok":true,"result":[{"update_id":700,"message":{"message_id":301,"from":{"id":${ALLOWED_USER_ID}},"chat":{"id":${ALLOWED_USER_ID},"type":"private"},"text":"retry flush test"}}]}`
            );
            return;
          }
          phase = 'idle';
          resolvePhaseAdvanced?.();
        }
        if (phase === 'react_inner_fail') {
          if (offset === '701') {
            res.writeHead(200, { 'content-type': 'application/json' });
            res.end(
              `{"ok":true,"result":[{"update_id":701,"message_reaction":{"message_id":301,"user":{"id":${ALLOWED_USER_ID}},"chat":{"id":${ALLOWED_USER_ID},"type":"private"},"old_reaction":[],"new_reaction":[{"type":"emoji","emoji":"👍"}]}}]}`
            );
            return;
          }
          phase = 'idle';
          resolvePhaseAdvanced?.();
        }
        if (phase === 'react_outer_fail') {
          if (offset === '702') {
            res.writeHead(200, { 'content-type': 'application/json' });
            res.end(
              `{"ok":true,"result":[{"update_id":702,"message_reaction":{"message_id":301,"user":{"id":${ALLOWED_USER_ID}},"chat":{"id":${ALLOWED_USER_ID},"type":"private"},"old_reaction":[],"new_reaction":[{"type":"emoji","emoji":"👌"}]}}]}`
            );
            return;
          }
          phase = 'idle';
          resolvePhaseAdvanced?.();
        }
        await new Promise<void>((resolve) => {
          releaseIdlePoll = resolve;
          req.on('close', () => resolve());
        });
        if (!res.writableEnded) {
          res.writeHead(200, { 'content-type': 'application/json' });
          res.end('{"ok":true,"result":[]}');
        }
        return;
      }
      res.writeHead(200, { 'content-type': 'application/json' }).end('{"ok":true,"result":true}');
    });

    let appendCount = 0;
    const bridge = new PaTelegramBridge({
      workspaceId: WORKSPACE_ID,
      machineId: HOST_MACHINE_ID,
      userId: 'user-owner',
      lineStore: store,
      runtime,
      apiBaseUrl: mockServer.baseUrl,
      sleep: async () => undefined,
      liveSetting: async () => setting,
      resolveAgent: async () => ({ cliType: 'builtin', agentType: 'codex' }),
      recordReceipt: async () => undefined,
      signInput: async () => undefined,
      keepImage: async () => ({}) as never,
      flush: doFlush,
      dispatch: (sid) => {
        dispatched.push(sid);
      },
      backend: async () => ({
        readTurn: async (id) =>
          turns.has(id)
            ? { state: 'ready' as const, turn: turns.get(id)! as never }
            : { state: 'missing' as const },
        appendUserTurn: async (turn) => {
          appendCount += 1;
          turns.set(turn.id, turn);
          metaState = { ...metaState, latestUserMsgId: turn.id } as SessionMeta;
        },
        publishUserTurnActivation: async (id) => {
          metaState = { ...metaState, latestUserMsgId: id } as SessionMeta;
        },
        getMetaState: async () => metaState,
        readHistory: async () => [...turns.values()] as never,
      }),
    });

    try {
      const msgSettled = new Promise<void>((resolve) => {
        resolvePhaseAdvanced = resolve;
      });
      await bridge.configure(setting, {
        enabled: true,
        botToken: TEST_BOT_TOKEN,
        allowedUserId: ALLOWED_USER_ID,
      });
      await msgSettled;

      expect(appendCount).toBe(1);
      expect(flushAttempts).toBe(3);
      expect(dispatched).toEqual([PA_SESSION_ID]);
      expect(pollOffsets.slice(0, 4)).toEqual(['0', '0', '0', '701']);
      expect((await store.readTelegramState(WORKSPACE_ID)).offset).toBe('701');

      flushAttempts = 0;
      failFlushUntilAttempt = 1;
      const reactInnerSettled = new Promise<void>((resolve) => {
        resolvePhaseAdvanced = resolve;
      });
      phase = 'react_inner_fail';
      releaseIdlePoll?.();
      await reactInnerSettled;

      const reactTurnsAfterInner = [...turns.values()].filter((t) => t.id.startsWith('pa-react-'));
      expect(reactTurnsAfterInner).toHaveLength(1);
      expect(wakeCalls).toHaveLength(2);
      expect(wakeCalls[0]).toBe(wakeCalls[1]);
      expect((await store.readTelegramState(WORKSPACE_ID)).offset).toBe('702');

      await runtime.beginRound({
        sessionId: PA_SESSION_ID,
        userTurnId: reactTurnsAfterInner[0]!.id,
        assistantTurnId: 'a-react-1',
        rawPromptText: '[tg:301] [Reaction]',
        channel: 'telegram',
        tgMessageId: 'tg:301',
        freshAcpSession: false,
      });
      await runtime.finishRound({ sessionId: PA_SESSION_ID, cancelled: false });

      wakeCalls.length = 0;
      flushAttempts = 0;
      let customAttempt = 0;
      failFlushUntilAttempt = 0;
      const bridgeOpts = (bridge as unknown as { options: { flush: () => Promise<void> } }).options;
      bridgeOpts.flush = async () => {
        customAttempt += 1;
        if (customAttempt === 1) {
          throw new Error('bridge post-reaction flush failed');
        }
      };

      const reactOuterSettled = new Promise<void>((resolve) => {
        resolvePhaseAdvanced = resolve;
      });
      phase = 'react_outer_fail';
      releaseIdlePoll?.();
      await reactOuterSettled;

      const reactTurnsAfterOuter = [...turns.values()].filter((t) => t.id.startsWith('pa-react-'));
      expect(reactTurnsAfterOuter).toHaveLength(2);
      expect(wakeCalls).toHaveLength(1);
      expect(customAttempt).toBe(2);
      expect((await store.readTelegramState(WORKSPACE_ID)).offset).toBe('703');
    } finally {
      releaseIdlePoll?.();
      await bridge.dispose();
      runtime.dispose();
    }
  });

  it('prevents false Telegram mirroring on TG->Lody mixed HoldMS batches and Lody UUID replyTo under tg_and_proactive, and isolates setMessageReaction 500 errors', async () => {
    const store = new PaLineStore(() => path.join(tmpDir, 'ws-mirror-500'));
    const setting: WorkspaceHebi8PaSetting = {
      v: 1,
      paSessionId: PA_SESSION_ID,
      hostMachineId: HOST_MACHINE_ID,
      legacyBoardsMode: 'readonly',
      holdMs: 3000,
    };
    const runtime = new PaRuntime({
      workspaceId: WORKSPACE_ID,
      hostMachineId: HOST_MACHINE_ID,
      lineStore: store,
    });

    await store.writeTelegramState(WORKSPACE_ID, {
      v: 1,
      botId: TEST_BOT_ID,
      allowedUserId: ALLOWED_USER_ID,
      offset: '10',
      lastUpdateReceivedAt: new Date().toISOString(),
      mappings: {
        'tg:201': {
          tgMessageId: 'tg:201',
          turnId: 'u-tg-201',
          targetId: 'u-tg-201',
          from: 'user',
          quote: '之前从 TG 发来的消息',
          timestamp: '2026-12-13T07:00:00.000Z',
        },
      },
    });

    const outboundCalls: Array<{ method: string; body: Record<string, unknown> }> = [];
    let releasePoll: (() => void) | null = null;
    mockServer.setHandler(async (req, res, rec) => {
      if (rec.apiMethod === 'getUpdates') {
        await new Promise<void>((resolve) => {
          releasePoll = resolve;
          req.on('close', () => resolve());
        });
        if (!res.writableEnded) {
          res.writeHead(200, { 'content-type': 'application/json' });
          res.end('{"ok":true,"result":[]}');
        }
        return;
      }
      if (rec.apiMethod === 'setMessageReaction') {
        outboundCalls.push({ method: 'setMessageReaction', body: rec.jsonBody ?? {} });
        res.writeHead(500, { 'content-type': 'application/json' });
        res.end(
          `{"ok":false,"error_code":500,"description":"Internal Server Error ${TEST_BOT_TOKEN}"}`
        );
        return;
      }
      if (rec.apiMethod === 'sendMessage') {
        outboundCalls.push({ method: 'sendMessage', body: rec.jsonBody ?? {} });
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end('{"ok":true,"result":{"message_id":801}}');
        return;
      }
      if (rec.apiMethod === 'sendSticker') {
        outboundCalls.push({ method: 'sendSticker', body: rec.jsonBody ?? {} });
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(
          '{"ok":true,"result":{"message_id":802,"sticker":{"file_id":"CAAC500","emoji":"🐍","set_name":"HebiPack"}}}'
        );
        return;
      }
      if (rec.apiMethod === 'sendChatAction') {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end('{"ok":true,"result":true}');
        return;
      }
      res.writeHead(404).end();
    });

    const bridge = new PaTelegramBridge({
      workspaceId: WORKSPACE_ID,
      machineId: HOST_MACHINE_ID,
      userId: 'user-owner',
      lineStore: store,
      runtime,
      apiBaseUrl: mockServer.baseUrl,
      sleep: async () => undefined,
      liveSetting: async () => setting,
      resolveAgent: async () => ({ cliType: 'builtin', agentType: 'codex' }),
      recordReceipt: async () => undefined,
      signInput: async () => undefined,
      keepImage: async () => ({}) as never,
      flush: async () => undefined,
      dispatch: () => undefined,
      backend: async () =>
        ({
          readTurn: async () => ({ state: 'missing' }),
          appendUserTurn: async () => undefined,
          publishUserTurnActivation: async () => undefined,
          getMetaState: async () => undefined,
          readHistory: async () => [],
        }) as never,
    });

    try {
      await bridge.configure(setting, {
        enabled: true,
        botToken: TEST_BOT_TOKEN,
        allowedUserId: ALLOWED_USER_ID,
        mirrorMode: 'tg_and_proactive',
      });
      await mockServer.waitForNthMethod('getUpdates', 1);

      await runtime.ingestUserTurn(
        PA_SESSION_ID,
        {
          userTurnId: 'u-tg-201',
          text: '我在手机上问一句',
          timestamp: '2026-12-13T07:10:00.000Z',
          channel: 'telegram',
          tgMessageId: 'tg:201',
        },
        setting
      );
      await runtime.ingestUserTurn(
        PA_SESSION_ID,
        {
          userTurnId: 'u-lody-202',
          text: '算了回到桌面继续说',
          timestamp: '2026-12-13T07:10:01.000Z',
          channel: 'lody',
        },
        setting
      );
      const flushedMix = await runtime.flushHold(PA_SESSION_ID);
      expect(flushedMix.representativeTurnId).toBe('u-tg-201');

      await runtime.beginRound({
        sessionId: PA_SESSION_ID,
        userTurnId: 'u-tg-201',
        assistantTurnId: 'a-mix-1',
        rawPromptText: '我在手机上问一句',
        channel: 'telegram',
        tgMessageId: 'tg:201',
        freshAcpSession: false,
      });
      await runtime.confirmRoundDispatched(PA_SESSION_ID, 'u-tg-201');

      const mixSay = await runtime.recordSay(PA_SESSION_ID, {
        parts: ['混合批次以桌面收尾，只发桌面'],
      });
      expect(mixSay.telegramDelivery).toBeUndefined();
      expect(outboundCalls).toHaveLength(0);

      const uuidReplySay = await runtime.recordSay(PA_SESSION_ID, {
        parts: ['桌面引用历史 TG 对应的 Lody UUID'],
        replyTo: 'u-tg-201',
      });
      expect(uuidReplySay.telegramDelivery).toBeUndefined();
      expect(uuidReplySay.paSay.replyTo).toBe('u-tg-201');
      expect(uuidReplySay.paSay.tgReplyTo).toBeUndefined();
      expect(outboundCalls).toHaveLength(0);
      await runtime.finishRound({ sessionId: PA_SESSION_ID, cancelled: false });

      await runtime.ingestUserTurn(
        PA_SESSION_ID,
        {
          userTurnId: 'u-lody-301',
          text: '桌面先发一句',
          timestamp: '2026-12-13T07:20:00.000Z',
          channel: 'lody',
        },
        setting
      );
      await runtime.ingestUserTurn(
        PA_SESSION_ID,
        {
          userTurnId: 'u-tg-302',
          text: '切到手机补一句',
          timestamp: '2026-12-13T07:20:01.000Z',
          channel: 'telegram',
          tgMessageId: 'tg:302',
        },
        setting
      );
      const flushedLodyToTg = await runtime.flushHold(PA_SESSION_ID);
      expect(flushedLodyToTg.representativeTurnId).toBe('u-lody-301');

      await runtime.beginRound({
        sessionId: PA_SESSION_ID,
        userTurnId: 'u-lody-301',
        assistantTurnId: 'a-mix-2',
        rawPromptText: '桌面先发一句',
        channel: 'lody',
        freshAcpSession: false,
      });
      await runtime.confirmRoundDispatched(PA_SESSION_ID, 'u-lody-301');

      const partial500Say = await runtime.recordSay(PA_SESSION_ID, {
        parts: ['反应接口 500 但正文与贴纸照常送达'],
        sticker: 'CAAC500',
        replyTo: 'u-tg-201',
        react: '👍',
        end: true,
      });
      expect(partial500Say.paSay.tgReplyTo).toBe('tg:201');
      expect(partial500Say.telegramDelivery).toMatchObject({
        status: 'partial',
        sentCount: 2,
        totalCount: 3,
        unknownCount: 0,
      });
      expect(partial500Say.telegramDelivery?.error).toContain('500');
      expect(partial500Say.telegramDelivery?.error).not.toContain(TEST_BOT_TOKEN);
      expect(outboundCalls.filter((c) => c.method === 'setMessageReaction').length).toBe(3);
      const sentMsg = outboundCalls.find((c) => c.method === 'sendMessage');
      expect(sentMsg?.body).toMatchObject({
        text: '反应接口 500 但正文与贴纸照常送达',
        reply_parameters: {
          message_id: 201,
          allow_sending_without_reply: true,
        },
      });
      expect(outboundCalls.filter((c) => c.method === 'sendSticker')).toHaveLength(1);
      await runtime.finishRound({ sessionId: PA_SESSION_ID, cancelled: false });
    } finally {
      releasePoll?.();
      await bridge.dispose();
      runtime.dispose();
    }
  });

  it('isolates slow 9.5s 503 and hung setMessageReaction calls within a 5s sub-timeout via fake timers while preserving stop/401/409/429 aborts', async () => {
    vi.useFakeTimers();
    const store = new PaLineStore(() => path.join(tmpDir, 'ws-react-budget'));
    const setting: WorkspaceHebi8PaSetting = {
      v: 1,
      paSessionId: PA_SESSION_ID,
      hostMachineId: HOST_MACHINE_ID,
      legacyBoardsMode: 'readonly',
      holdMs: 0,
    };
    const runtime = new PaRuntime({
      workspaceId: WORKSPACE_ID,
      hostMachineId: HOST_MACHINE_ID,
      lineStore: store,
    });

    await store.writeTelegramState(WORKSPACE_ID, {
      v: 1,
      botId: TEST_BOT_ID,
      allowedUserId: ALLOWED_USER_ID,
      offset: '10',
      lastUpdateReceivedAt: new Date().toISOString(),
      lastInboundTgMessageId: 'tg:901',
      mappings: {
        'tg:901': {
          tgMessageId: 'tg:901',
          turnId: 'u-tg-901',
          targetId: 'u-tg-901',
          from: 'user',
          quote: '预算隔离测试',
          timestamp: new Date().toISOString(),
        },
      },
    });

    type ReactionMode = 'slow_503' | 'retry_503' | 'hang' | '429' | '409' | '401';
    let reactionMode: ReactionMode = 'slow_503';
    const outboundMethods: string[] = [];
    let nextSentMsgId = 1000;

    const jsonResponse = (body: string, status = 200) =>
      new Response(body, { status, headers: { 'content-type': 'application/json' } });

    const customFetch: typeof fetch = async (input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      const method = url.match(/\/bot[^/]+\/([^/?#]+)/)?.[1] ?? '';
      if (method === 'getUpdates') {
        await new Promise<void>((resolve) => {
          if (init?.signal?.aborted) {
            resolve();
            return;
          }
          init?.signal?.addEventListener('abort', () => resolve(), { once: true });
        });
        return jsonResponse('{"ok":true,"result":[]}');
      }
      if (method === 'sendChatAction') {
        return jsonResponse('{"ok":true,"result":true}');
      }
      outboundMethods.push(method);
      if (method === 'setMessageReaction') {
        if (reactionMode === 'slow_503') {
          await new Promise<void>((resolve) => {
            setTimeout(resolve, 9_500);
          });
          return jsonResponse(
            `{"ok":false,"error_code":503,"description":"Service Unavailable ${TEST_BOT_TOKEN}"}`,
            503
          );
        }
        if (reactionMode === 'retry_503') {
          await new Promise<void>((resolve) => {
            setTimeout(resolve, 2_000);
          });
          return jsonResponse('{"ok":false,"error_code":503,"description":"Slow 503"}', 503);
        }
        if (reactionMode === 'hang') {
          return await new Promise<Response>(() => undefined);
        }
        if (reactionMode === '429') {
          return jsonResponse(
            '{"ok":false,"error_code":429,"description":"Too Many Requests","parameters":{"retry_after":10}}',
            429
          );
        }
        if (reactionMode === '409') {
          return jsonResponse('{"ok":false,"error_code":409,"description":"Conflict"}', 409);
        }
        return jsonResponse('{"ok":false,"error_code":401,"description":"Unauthorized"}', 401);
      }
      if (method === 'sendMessage') {
        nextSentMsgId += 1;
        return jsonResponse(`{"ok":true,"result":{"message_id":${nextSentMsgId}}}`);
      }
      if (method === 'sendSticker') {
        nextSentMsgId += 1;
        return jsonResponse(
          `{"ok":true,"result":{"message_id":${nextSentMsgId},"sticker":{"file_id":"CAAC_OK","emoji":"🐍","set_name":"HebiPack"}}}`
        );
      }
      return jsonResponse('{"ok":false}', 404);
    };

    const bridge = new PaTelegramBridge({
      workspaceId: WORKSPACE_ID,
      machineId: HOST_MACHINE_ID,
      userId: 'user-owner',
      lineStore: store,
      runtime,
      fetchImpl: customFetch,
      typingMs: 60_000,
      liveSetting: async () => setting,
      resolveAgent: async () => ({ cliType: 'builtin', agentType: 'codex' }),
      recordReceipt: async () => undefined,
      signInput: async () => undefined,
      keepImage: async () => ({}) as never,
      flush: async () => undefined,
      dispatch: () => undefined,
      backend: async () =>
        ({
          readTurn: async () => ({ state: 'missing' }),
          appendUserTurn: async () => undefined,
          publishUserTurnActivation: async () => undefined,
          getMetaState: async () => undefined,
          readHistory: async () => [],
        }) as never,
    });

    try {
      await bridge.configure(setting, {
        enabled: true,
        botToken: TEST_BOT_TOKEN,
        allowedUserId: ALLOWED_USER_ID,
      });

      await runtime.beginRound({
        sessionId: PA_SESSION_ID,
        userTurnId: 'u-tg-901',
        assistantTurnId: 'a-budget-1',
        rawPromptText: '预算隔离测试',
        channel: 'telegram',
        tgMessageId: 'tg:901',
        freshAcpSession: false,
      });

      outboundMethods.length = 0;
      reactionMode = 'slow_503';
      const slow503Promise = runtime.recordSay(PA_SESSION_ID, {
        parts: ['慢 9.5s 503 反应不耗尽正文预算'],
        sticker: 'CAAC_SLOW_503',
        replyTo: 'tg:901',
        react: '👍',
      });
      await vi.advanceTimersByTimeAsync(5_000);
      const slow503Res = await slow503Promise;
      expect(slow503Res.telegramDelivery).toMatchObject({
        status: 'partial',
        sentCount: 2,
        totalCount: 3,
        unknownCount: 0,
      });
      expect(outboundMethods).toEqual(['setMessageReaction', 'sendMessage', 'sendSticker']);
      await vi.advanceTimersByTimeAsync(5_000);

      outboundMethods.length = 0;
      reactionMode = 'retry_503';
      const retry503Promise = runtime.recordSay(PA_SESSION_ID, {
        parts: ['多次 2s 503 叠加退避同样受 5s 子预算约束'],
        sticker: 'CAAC_RETRY_503',
        replyTo: 'tg:901',
        react: '👌',
      });
      await vi.advanceTimersByTimeAsync(5_000);
      const retry503Res = await retry503Promise;
      expect(retry503Res.telegramDelivery).toMatchObject({
        status: 'partial',
        sentCount: 2,
        totalCount: 3,
        unknownCount: 0,
      });
      expect(outboundMethods.filter((m) => m === 'sendMessage')).toHaveLength(1);
      expect(outboundMethods.filter((m) => m === 'sendSticker')).toHaveLength(1);
      await vi.advanceTimersByTimeAsync(3_000);

      outboundMethods.length = 0;
      reactionMode = 'hang';
      const hungPromise = runtime.recordSay(PA_SESSION_ID, {
        parts: ['永久挂起反应在 5s 内降级并照发正文与贴纸'],
        sticker: 'CAAC_HUNG',
        replyTo: 'tg:901',
        react: '❤',
      });
      await vi.advanceTimersByTimeAsync(5_000);
      const hungRes = await hungPromise;
      expect(hungRes.telegramDelivery).toMatchObject({
        status: 'partial',
        sentCount: 2,
        totalCount: 3,
        unknownCount: 0,
      });
      expect(outboundMethods).toEqual(['setMessageReaction', 'sendMessage', 'sendSticker']);

      outboundMethods.length = 0;
      reactionMode = '429';
      const rateLimitedRes = await runtime.recordSay(PA_SESSION_ID, {
        parts: ['全局 429 仍中断不盲发'],
        sticker: 'CAAC_429',
        replyTo: 'tg:901',
        react: '👍',
      });
      expect(rateLimitedRes.telegramDelivery).toMatchObject({
        status: 'failed',
        sentCount: 0,
        totalCount: 3,
      });
      expect(outboundMethods).toEqual(['setMessageReaction']);
      await vi.advanceTimersByTimeAsync(11_000);

      outboundMethods.length = 0;
      reactionMode = '409';
      const conflictPromise = runtime.recordSay(PA_SESSION_ID, {
        parts: ['409 冲突仍中断不盲发'],
        sticker: 'CAAC_409',
        replyTo: 'tg:901',
        react: '👍',
      });
      await vi.advanceTimersByTimeAsync(3_500);
      const conflictRes = await conflictPromise;
      expect(conflictRes.telegramDelivery).toMatchObject({
        status: 'failed',
        sentCount: 0,
        totalCount: 3,
      });
      expect(outboundMethods).toEqual([
        'setMessageReaction',
        'setMessageReaction',
        'setMessageReaction',
      ]);

      outboundMethods.length = 0;
      reactionMode = '401';
      const unauthorizedRes = await runtime.recordSay(PA_SESSION_ID, {
        parts: ['401 永久错误仍停机并中断'],
        sticker: 'CAAC_401',
        replyTo: 'tg:901',
        react: '👍',
      });
      expect(unauthorizedRes.telegramDelivery).toMatchObject({
        status: 'failed',
        sentCount: 0,
        totalCount: 3,
      });
      expect(outboundMethods).toEqual(['setMessageReaction']);
      expect(bridge.status().running).toBe(false);

      await bridge.configure(setting, {
        enabled: true,
        botToken: TEST_BOT_TOKEN,
        allowedUserId: ALLOWED_USER_ID,
      });
      outboundMethods.length = 0;
      reactionMode = 'hang';
      const stopCancelPromise = runtime.recordSay(PA_SESSION_ID, {
        parts: ['stop 取消时立即中断不发后续正文'],
        sticker: 'CAAC_STOP',
        replyTo: 'tg:901',
        react: '👍',
      });
      await vi.advanceTimersByTimeAsync(1_000);
      const disposePromise = bridge.dispose();
      const stopCancelRes = await stopCancelPromise;
      await disposePromise;
      expect(stopCancelRes.telegramDelivery).toMatchObject({
        status: 'failed',
        sentCount: 0,
        totalCount: 3,
      });
      expect(outboundMethods).toEqual(['setMessageReaction']);

      await runtime.finishRound({ sessionId: PA_SESSION_ID, cancelled: false });
    } finally {
      vi.useRealTimers();
      await bridge.dispose();
      runtime.dispose();
    }
  });
});
