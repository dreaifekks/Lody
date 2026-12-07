import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type {
  MachineId,
  PaDeliveryState,
  PaSayPayload,
  SessionHistoryInput,
  SessionId,
  WorkspaceId,
} from '@lody/shared';
import { PaLineStore } from '@/lib/pa-line-store';
import { PA_READ_MAX_BYTES, PaRuntime } from './pa-runtime';

describe('PaRuntime deterministic full-duplex lifecycle', () => {
  let tmpDir: string;
  let store: PaLineStore;
  const workspaceId = 'ws_pa_runtime' as WorkspaceId;
  const hostMachineId = 'mac_dev' as MachineId;
  const paSessionId = 'sess_pa_runtime' as SessionId;

  beforeEach(async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-07T10:00:00.000Z'));
    tmpDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'lody-pa-runtime-'));
    store = new PaLineStore(() => tmpDir);
  });

  afterEach(async () => {
    vi.useRealTimers();
    await fs.promises.rm(tmpDir, { recursive: true, force: true });
  });

  it('coalesces idle burst within sliding HoldMS, rechecks newest ID, and supports manual flush & immediate bypass', async () => {
    const deliveryUpdates: Array<{
      userTurnId: string;
      delivery: PaDeliveryState;
      markHandled?: boolean;
    }> = [];
    const dispatches: string[] = [];

    const runtime = new PaRuntime({
      workspaceId,
      hostMachineId,
      lineStore: store,
      callbacks: {
        markUserTurnDelivery: async ({ userTurnId, delivery, markHandled }) => {
          deliveryUpdates.push({ userTurnId, delivery, markHandled });
        },
        scheduleDispatch: (_sid, userTurnId) => {
          dispatches.push(userTurnId);
        },
      },
    });

    const r1 = await runtime.ingestUserTurn(
      paSessionId,
      { userTurnId: 'u1', text: '第一句', timestamp: '2026-12-07T10:00:00.000Z' },
      { holdMs: 1800 }
    );
    expect(r1).toEqual({ action: 'holding', holdMs: 1800 });
    expect(dispatches).toEqual([]);

    await vi.advanceTimersByTimeAsync(1000);
    const r2 = await runtime.ingestUserTurn(
      paSessionId,
      { userTurnId: 'u2', text: '第二句补充', timestamp: '2026-12-07T10:00:01.000Z' },
      { holdMs: 1800 }
    );
    expect(r2).toEqual({ action: 'holding', holdMs: 1800 });

    await vi.advanceTimersByTimeAsync(1000);
    expect(dispatches).toEqual([]);

    await vi.advanceTimersByTimeAsync(800);
    expect(dispatches).toEqual(['u2']);
    expect(deliveryUpdates).toContainEqual({
      userTurnId: 'u1',
      delivery: 'delivered',
      markHandled: true,
    });
    expect(deliveryUpdates).toContainEqual({
      userTurnId: 'u2',
      delivery: 'delivered',
      markHandled: undefined,
    });

    const started = await runtime.beginRound({
      sessionId: paSessionId,
      userTurnId: 'u2',
      assistantTurnId: 'a1',
      rawPromptText: '第二句补充',
      freshAcpSession: false,
    });
    expect(started.promptText).toContain('第一句');
    expect(started.promptText).toContain('第二句补充');

    await runtime.finishRound({ sessionId: paSessionId, cancelled: false, stopReason: 'end_turn' });

    await runtime.ingestUserTurn(
      paSessionId,
      { userTurnId: 'u3', text: '手动立即发', timestamp: '2026-12-07T10:01:00.000Z' },
      { holdMs: 1800 }
    );
    const flushed = await runtime.flushHold(paSessionId);
    expect(flushed).toEqual({ flushedCount: 1, representativeTurnId: 'u3' });
    expect(dispatches).toEqual(['u2', 'u3']);

    const r4 = await runtime.ingestUserTurn(
      paSessionId,
      {
        userTurnId: 'u4',
        text: 'Cmd+Enter',
        timestamp: '2026-12-07T10:02:00.000Z',
        immediate: true,
      },
      { holdMs: 1800 }
    );
    expect(r4).toEqual({ action: 'dispatch_now', representativeTurnId: 'u4' });
    runtime.dispose();
  });

  it('queues mid-round messages without cancel, emits step unread reminder, paginates lody_pa_read <= 16 KiB, and flushes unread at end_turn', async () => {
    const delivered: Array<{
      userTurnId: string;
      delivery: PaDeliveryState;
      markHandled?: boolean;
    }> = [];
    const dispatches: string[] = [];
    const stampedSays: PaSayPayload[] = [];

    const runtime = new PaRuntime({
      workspaceId,
      hostMachineId,
      lineStore: store,
      callbacks: {
        markUserTurnDelivery: async ({ userTurnId, delivery, markHandled }) => {
          delivered.push({ userTurnId, delivery, markHandled });
        },
        scheduleDispatch: (_sid, userTurnId) => {
          dispatches.push(userTurnId);
        },
        stampPaSayMeta: async ({ payload }) => {
          stampedSays.push(payload);
        },
      },
    });

    await runtime.beginRound({
      sessionId: paSessionId,
      userTurnId: 'u0',
      assistantTurnId: 'a0',
      rawPromptText: '开始干活',
      freshAcpSession: false,
    });
    expect(runtime.isInRound(paSessionId)).toBe(true);

    const bigBody = '中文长消息内容'.repeat(1_400);
    const mid = await runtime.ingestUserTurn(
      paSessionId,
      {
        userTurnId: 'u_mid_big',
        text: bigBody,
        timestamp: '2026-12-07T10:00:10.000Z',
        paReplyTo: { targetId: 'say_1', from: 'pa', quote: '之前的气泡' },
      },
      { holdMs: 1800 }
    );
    expect(mid).toEqual({ action: 'queued_mid_round' });

    const reminder1 = runtime.consumeStepUnreadReminder(paSessionId);
    expect(reminder1).toContain('1');
    expect(reminder1).toContain('lody_pa_read');
    expect(runtime.consumeStepUnreadReminder(paSessionId)).toBeNull();

    const read1 = await runtime.readUnread(paSessionId);
    expect(Buffer.byteLength(read1.text, 'utf8')).toBeLessThanOrEqual(PA_READ_MAX_BYTES);
    expect(read1.truncated).toBe(true);
    expect(read1.deliveredTurnIds).toEqual([]);
    expect(read1.text).toContain('reply_to=say_1');

    const read2 = await runtime.readUnread(paSessionId);
    expect(Buffer.byteLength(read2.text, 'utf8')).toBeLessThanOrEqual(PA_READ_MAX_BYTES);
    expect(read2.remainingCount).toBe(0);
    expect(read2.deliveredTurnIds).toEqual(['u_mid_big']);
    expect(delivered).toContainEqual({
      userTurnId: 'u_mid_big',
      delivery: 'delivered',
      markHandled: true,
    });

    await expect(runtime.recordSay(paSessionId, { parts: ['   '] })).rejects.toThrow(
      /PA_SAY_EMPTY/
    );
    const sayRes = await runtime.recordSay(paSessionId, {
      parts: ['收到你的补充了！'],
      replyTo: 'u_mid_big',
      react: '👌',
    });
    expect(sayRes.spokeId).toMatch(/^say_[0-9a-f]{8}$/);
    expect(runtime.getRoundSayCount(paSessionId)).toBe(1);
    expect(stampedSays).toHaveLength(1);

    await runtime.ingestUserTurn(
      paSessionId,
      { userTurnId: 'u_missed', text: '这条模型没读到', timestamp: '2026-12-07T10:00:25.000Z' },
      { holdMs: 1800 }
    );
    const finishOutcome = await runtime.finishRound({
      sessionId: paSessionId,
      cancelled: false,
      stopReason: 'end_turn',
    });
    expect(finishOutcome.flushedUnreadCount).toBe(1);
    expect(finishOutcome.representativeTurnId).toBe('u_missed');
    expect(finishOutcome.hadSay).toBe(true);
    expect(dispatches).toEqual(['u_missed']);

    await runtime.beginRound({
      sessionId: paSessionId,
      userTurnId: 'u_missed',
      assistantTurnId: 'a1',
      rawPromptText: '这条模型没读到',
      freshAcpSession: false,
    });
    await runtime.ingestUserTurn(
      paSessionId,
      { userTurnId: 'u_after_stop', text: '停下后再看', timestamp: '2026-12-07T10:00:30.000Z' },
      { holdMs: 1800 }
    );
    const cancelOutcome = await runtime.finishRound({
      sessionId: paSessionId,
      cancelled: true,
      stopReason: 'cancelled',
    });
    expect(cancelOutcome.flushedUnreadCount).toBe(0);
    expect(dispatches).toEqual(['u_missed']);
    runtime.dispose();
  });

  it('seals active segment into seg_ node, resets headTurns to 0, and injects 6-section opening on next turn', async () => {
    const history: SessionHistoryInput[] = [
      {
        id: 'u1',
        role: 'user',
        timestamp: '2026-12-07T09:00:00.000Z',
        fileDiff: [],
        items: [{ type: 'text', text: '讨论部署方案' }],
      },
      {
        id: 'a1',
        role: 'assistant',
        userTurnId: 'u1',
        timestamp: '2026-12-07T09:00:10.000Z',
        fileDiff: [],
        items: [{ type: 'text', text: '建议把 hetz 设为纯 Hub。' }],
      },
    ];
    let resetArgs: { nodeId: string; title: string; openingText: string } | null = null;

    const runtime = new PaRuntime({
      workspaceId,
      hostMachineId,
      lineStore: store,
      callbacks: {
        readSessionHistory: async () => history,
        resetUnderlyingAcpSession: async ({ nodeId, title, openingText }) => {
          resetArgs = { nodeId, title, openingText };
        },
      },
    });

    const beforeTree = await runtime.readLineTree(paSessionId);
    expect(beforeTree.headTurns).toBe(1);

    const foldRes = await runtime.foldCurrentSegment(paSessionId, { trigger: 'manual' });
    expect(foldRes.ok).toBe(true);
    expect(foldRes.nodeId).toMatch(/^seg_[0-9a-f]{8}$/);
    expect(resetArgs?.title).toBe('Hebi8');
    expect(resetArgs?.openingText).toContain('lody_pa_say');

    const afterTree = await runtime.readLineTree(paSessionId);
    expect(afterTree.headTurns).toBe(0);
    expect(afterTree.nodes).toHaveLength(1);

    const nextRound = await runtime.beginRound({
      sessionId: paSessionId,
      userTurnId: 'u2',
      assistantTurnId: 'a2',
      rawPromptText: '继续下一步',
      freshAcpSession: false,
    });
    expect(nextRound.injectedOpening).toBe(true);
    expect(nextRound.promptText).toContain('lody_pa_line_expand');
    expect(nextRound.promptText).toContain('继续下一步');
    runtime.dispose();
  });
});
