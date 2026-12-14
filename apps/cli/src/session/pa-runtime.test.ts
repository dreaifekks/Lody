import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, assert, beforeEach, describe, expect, it, vi } from 'vitest';
import { estimateTokenCount } from '@lody/shared';
import type {
  ACPSessionId,
  MachineId,
  PaDeliveryState,
  PaSayPayload,
  SessionHistoryInput,
  SessionId,
  SessionMeta,
  WorkspaceId,
} from '@lody/shared';
import { applyHistoryAction } from '@lody/shared/session-data';
import { AgentClient } from '@/agent/agent-client';
import type { Logger } from '@/utils/logger';
import { PaLineStore } from '@/lib/pa-line-store';
import { findNextDispatchableUserTurn } from './session-dispatch-logic';
import { PA_READ_MAX_BYTES, PaRuntime } from './pa-runtime';
import { createPaSummarizers } from './pa-summarizer';
import { createIsolatedColdRolloverSummarizer } from './session-rollover-service';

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
    let firstDispatchResolve!: () => void;
    const firstDispatchReady = new Promise<void>((resolve) => {
      firstDispatchResolve = resolve;
    });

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
          firstDispatchResolve();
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
    await firstDispatchReady;
    expect(dispatches).toEqual(['u1']);
    expect(deliveryUpdates).toContainEqual({
      userTurnId: 'u1',
      delivery: 'delivered',
      markHandled: undefined,
    });
    expect(
      deliveryUpdates.some((entry) => entry.userTurnId === 'u2' && entry.markHandled === true)
    ).toBe(false);

    const started = await runtime.beginRound({
      sessionId: paSessionId,
      userTurnId: 'u1',
      assistantTurnId: 'a1',
      rawPromptText: '第一句',
      freshAcpSession: false,
    });
    expect(started.promptText).toContain('第一句');
    expect(started.promptText).toContain('第二句补充');
    expect(started.coalescedExtraText).toContain('第二句补充');
    expect(started.primaryOverrideText).toBeNull();

    await runtime.confirmRoundDispatched(paSessionId, 'u1');
    expect(deliveryUpdates).toContainEqual({
      userTurnId: 'u2',
      delivery: 'delivered',
      markHandled: true,
    });
    expect(await store.readReleasedBatches(workspaceId)).toEqual([]);

    await runtime.finishRound({ sessionId: paSessionId, cancelled: false, stopReason: 'end_turn' });

    await runtime.ingestUserTurn(
      paSessionId,
      { userTurnId: 'u3', text: '手动立即发', timestamp: '2026-12-07T10:01:00.000Z' },
      { holdMs: 1800 }
    );
    const flushed = await runtime.flushHold(paSessionId);
    expect(flushed).toEqual({ flushedCount: 1, representativeTurnId: 'u3' });
    expect(dispatches).toEqual(['u1', 'u3']);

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

  it.each(['excluded', 'queued_mid_round', 'holding'] as const)(
    'leaves a %s input and its reply in the next segment without duplicate boundary rows',
    async (boundary) => {
      const timestamp = '2026-12-07T09:00:00.000Z';
      const turn = (id: string, userTurnId?: string): SessionHistoryInput => ({
        id,
        role: userTurnId ? 'assistant' : 'user',
        userTurnId,
        timestamp,
        fileDiff: [],
        items: [{ type: 'text', text: `Content of ${id}` }],
      });
      const next = turn('u2');
      if (boundary !== 'excluded') next.paDelivery = boundary;
      const history = [turn('u1'), turn('a1', 'u1'), next, turn('a1', 'u1')];
      const runtime = new PaRuntime({
        workspaceId,
        lineStore: store,
        callbacks: { readSessionHistory: async () => history },
      });
      const first = await runtime.foldCurrentSegment(
        paSessionId,
        boundary === 'excluded' ? { excludeTurnId: next.id } : undefined
      );
      expect((await store.readState(workspaceId)).activeSegmentAfterTurnId).toBe('a1');
      expect((await runtime.readLineTree(paSessionId)).headTurns).toBe(1);
      expect(await runtime.rebuildFoldOpening(paSessionId)).not.toContain('Content of u2');
      next.status = 'handled';
      next.paDelivery = 'delivered';
      history.push(turn('u1'), turn('late', 'u1'), turn('u2'), turn('a2', 'u2'), turn('a2', 'u2'));
      const second = await runtime.foldCurrentSegment(paSessionId);
      const tree = await store.readTree(workspaceId);
      expect(tree.segments.map((seg) => seg.meta.turnRange)).toEqual([
        { startTurnId: 'u1', endTurnId: 'a1', turnCount: 1 },
        { startTurnId: 'u2', endTurnId: 'a2', turnCount: 1 },
      ]);
      expect((await store.readState(workspaceId)).activeSegmentAfterTurnId).toBe('a2');
      for (const [nodeId, user, reply] of [
        [first.nodeId, 'u1', 'a1'],
        [second.nodeId, 'u2', 'a2'],
      ] as const) {
        assert.isDefined(nodeId);
        expect(await runtime.expandNode({ sessionId: paSessionId, nodeId })).toMatchObject({
          totalTurns: 2,
          turns: [{ id: user }, { id: reply, userTurnId: user }],
        });
      }
      await expect(runtime.foldCurrentSegment(paSessionId)).rejects.toThrow('PA_NOTHING_TO_FOLD');
      runtime.dispose();
    }
  );

  it('keeps a reply after an incoming turn with its own user and trims an overlapping legacy start', async () => {
    const timestamp = '2026-12-07T09:00:00.000Z';
    const turn = (id: string, userTurnId?: string): SessionHistoryInput => ({
      id,
      role: userTurnId ? 'assistant' : 'user',
      userTurnId,
      timestamp,
      fileDiff: [],
      items: [{ type: 'text', text: id }],
    });
    const history = [turn('u0'), turn('a0', 'u0'), turn('u1'), turn('u2'), turn('a1', 'u1')];
    const runtime = new PaRuntime({
      workspaceId,
      lineStore: store,
      callbacks: { readSessionHistory: async () => history },
    });
    const segment = await runtime.foldCurrentSegment(paSessionId, { excludeTurnId: 'u2' });
    assert.isDefined(segment.nodeId);
    expect((await store.readState(workspaceId)).activeSegmentAfterTurnId).toBe('a0');
    expect(
      await runtime.expandNode({ sessionId: paSessionId, nodeId: segment.nodeId })
    ).toMatchObject({
      turns: [{ id: 'u0' }, { id: 'a0' }],
    });
    history.push(turn('a2', 'u2'));
    const overlapping = await store.appendSegment(workspaceId, {
      title: 'Legacy',
      tags: [],
      coversFrom: timestamp,
      coversTo: timestamp,
      summary: 'Old range',
      summaryQuality: 'fallback',
      outcome: 'fallback',
      turnRange: { startTurnId: 'a0', endTurnId: 'a2', turnCount: 2 },
    });
    expect(
      await runtime.expandNode({ sessionId: paSessionId, nodeId: overlapping.meta.id })
    ).toMatchObject({
      totalTurns: 4,
      turns: [
        { id: 'u1' },
        { id: 'u2' },
        { id: 'a1', userTurnId: 'u1' },
        { id: 'a2', userTurnId: 'u2' },
      ],
    });
    expect((await runtime.readLineTree(paSessionId)).headTurns).toBe(0);
    runtime.dispose();
  });

  it.each(['unconfigured', 'malformed'] as const)(
    'uses a bounded visible source and a fallback leaf when %s',
    async (failure) => {
      const prompts: string[] = [];
      const timestamp = '2026-12-07T09:00:00.000Z';
      const runtime = new PaRuntime({
        workspaceId,
        lineStore: store,
        callbacks: {
          ...createPaSummarizers(async ({ prompt }) => {
            prompts.push(prompt);
            return '{"title":"Invalid","tags":[],"summary":false}';
          }),
          readSessionMeta: async () =>
            failure === 'unconfigured'
              ? undefined
              : ({ cliType: 'registry', agentType: 'antigravity-acp' } as SessionMeta),
          readSessionHistory: async () => [
            {
              id: 'human',
              role: 'user',
              timestamp,
              fileDiff: [],
              items: [{ type: 'text', text: 'Original request ' + 'large source '.repeat(7000) }],
            },
            {
              id: 'reply',
              role: 'assistant',
              userTurnId: 'human',
              timestamp,
              fileDiff: [],
              items: [
                { type: 'thought', text: 'PRIVATE' },
                { type: 'text', text: 'Visible reply' },
              ],
            },
          ],
        },
      });
      await runtime.foldCurrentSegment(paSessionId);
      if (failure === 'malformed') {
        const source = prompts[0] ?? '';
        expect(estimateTokenCount(source)).toBeLessThan(18_000);
        expect(source).toContain('Original request');
        expect(source).toContain('Visible reply');
        expect(source).not.toContain('PRIVATE');
      } else {
        expect(prompts).toEqual([]);
      }
      const tree = await store.readTree(workspaceId);
      expect(tree.segments[0]?.meta.summaryQuality).toBe('fallback');
      expect(tree.segments[0]?.summary).toContain('Visible reply');
      runtime.dispose();
    }
  );

  it.each(['timeout', 'abort'] as const)(
    'releases an isolated summary agent on %s and persists both fallback levels',
    async (failure) => {
      const timestamp = '2026-12-07T09:00:00.000Z';
      const history: SessionHistoryInput[] = [];
      for (let i = 0; i < 8; i++) {
        const id = `u-${i}`;
        history.push({
          id,
          role: 'user',
          timestamp,
          fileDiff: [],
          items: [{ type: 'text', text: `User input ${i}` }],
        });
        if (i < 7)
          await store.appendSegment(workspaceId, {
            title: `Prior ${i}`,
            summary: `Prior decision ${i}`,
            summaryQuality: 'written',
            tags: [],
            outcome: 'rolled',
            coversFrom: timestamp,
            coversTo: timestamp,
            turnRange: { startTurnId: id, endTurnId: id, turnCount: 1 },
          });
      }
      let notifyStarted: (signal: AbortSignal) => void = () => {};
      const started = new Promise<AbortSignal>((resolve) => {
        notifyStarted = resolve;
      });
      const resources = new Set<string>();
      const attempts: string[] = [];
      const cold = createIsolatedColdRolloverSummarizer({
        workspaceDocument: {
          getAgentConfigForMachineLaunch: async (id, machineId) => ({
            id,
            machineId,
            name: 'Test',
            description: undefined,
            cliType: 'registry',
            agentType: 'antigravity-acp',
            env: {},
          }),
        },
        workspaceId,
        machineId: hostMachineId,
        logger: { debug: () => {}, warn: () => {} } as Logger,
        timeoutMs: 200,
        prepareIsolation: async () => {
          resources.add('isolation');
          return {
            workdir: tmpDir,
            effectiveReadOnlyTools: false,
            usedSessionWorkdir: false,
            env: {},
            envTransform: (env) => env,
            terminalManager: {} as never,
            tempDirs: [],
            onRequestPermission: async () => ({ outcome: { outcome: 'cancelled' } }),
            cleanup: () => resources.delete('isolation'),
          };
        },
        startAgent: async (options) => {
          resources.add('agent');
          return {
            acpSessionId: 'cold',
            agentProcess: {},
            sessionResponse: {},
            client: {
              cancel: async () => {},
              prompt: async (_id: string, blocks: { text: string }[]) => {
                attempts.push(blocks[0]?.text ?? '');
                if (attempts.length > 1) return { stopReason: 'end_turn', text: 'invalid JSON' };
                if (options.signal) notifyStarted(options.signal);
                return new Promise(() => {});
              },
            },
          } as never;
        },
        shutdownAgent: async () => {
          resources.delete('agent');
        },
      });
      const runtime = new PaRuntime({
        workspaceId,
        lineStore: store,
        callbacks: {
          ...createPaSummarizers(cold),
          readSessionHistory: async () => history,
          readSessionMeta: async () =>
            ({
              cliType: 'registry',
              agentType: 'antigravity-acp',
              agentConfigId: 'agy',
            }) as SessionMeta,
        },
      });
      const abort = new AbortController();
      const folding = runtime.foldCurrentSegment(paSessionId, { signal: abort.signal });
      const signal = await started;
      expect(resources).toEqual(new Set(['agent', 'isolation']));
      if (failure === 'abort') abort.abort();
      else await vi.advanceTimersByTimeAsync(200);
      expect((await folding).ok).toBe(true);
      expect(signal.aborted).toBe(true);
      expect(resources.size).toBe(0);
      const tree = await store.readTree(workspaceId);
      expect(tree.segments.at(-1)?.meta.summaryQuality).toBe('fallback');
      expect(tree.segments.at(-1)?.summary).toContain('User input 7');
      expect(tree.folds).toMatchObject([
        { meta: { summaryQuality: 'fallback', coveredSegments: 5 } },
      ]);
      expect(tree.folds[0]?.summary).toContain('Prior decision 0');
      if (failure === 'timeout') expect(attempts.at(-1)).toContain('Prior decision 4');
      runtime.dispose();
    }
  );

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

  it('restores steer-marked mid-round turns to dispatchable pending before clearing unread-queue.json on end_turn', async () => {
    const dispatches: string[] = [];
    const queueSizesDuringRestore: number[] = [];
    let history: SessionHistoryInput[] = [
      {
        id: 'u_mid_steer',
        role: 'user',
        timestamp: '2026-12-07T10:00:05.000Z',
        status: 'pending_apply',
        inputConfig: {
          prompt: '桌面端推理中途插话',
          _lodyDeliveryKind: 'steer',
        },
        fileDiff: [],
        items: [{ type: 'text', text: '桌面端推理中途插话' }],
      },
    ];
    const meta = {
      id: paSessionId,
      machineId: hostMachineId,
      latestUserMsgId: 'u_mid_steer',
    } as SessionMeta;

    expect(findNextDispatchableUserTurn(history, meta)).toBeNull();

    const runtime = new PaRuntime({
      workspaceId,
      hostMachineId,
      lineStore: store,
      callbacks: {
        markUserTurnDelivery: async ({ userTurnId, delivery, restoreDispatchable }) => {
          if (restoreDispatchable) {
            const onDisk = await store.readUnreadQueue(workspaceId);
            queueSizesDuringRestore.push(onDisk.length);
            const updated = applyHistoryAction(history, {
              kind: 'user-status',
              turnId: userTurnId,
              status: 'pending',
              requeueUndelivered: true,
              clearDeliveredSteer: true,
            });
            history = updated.turns;
          }
          const deliveryUpdated = applyHistoryAction(history, {
            kind: 'pa-delivery',
            turnId: userTurnId,
            delivery,
          });
          history = deliveryUpdated.turns;
        },
        scheduleDispatch: (_sid, userTurnId) => {
          dispatches.push(userTurnId);
        },
      },
    });

    await runtime.beginRound({
      sessionId: paSessionId,
      userTurnId: 'u_active',
      assistantTurnId: 'a_active',
      rawPromptText: '正在处理',
      freshAcpSession: false,
    });
    await runtime.ingestUserTurn(
      paSessionId,
      {
        userTurnId: 'u_mid_steer',
        text: '桌面端推理中途插话',
        timestamp: '2026-12-07T10:00:05.000Z',
      },
      { holdMs: 1800 }
    );

    const outcome = await runtime.finishRound({
      sessionId: paSessionId,
      cancelled: false,
      stopReason: 'end_turn',
    });
    expect(outcome.flushedUnreadCount).toBe(1);
    expect(outcome.representativeTurnId).toBe('u_mid_steer');
    expect(queueSizesDuringRestore).toEqual([1]);
    expect(await store.readUnreadQueue(workspaceId)).toEqual([]);
    expect(dispatches).toEqual(['u_mid_steer']);

    const nextDispatchable = findNextDispatchableUserTurn(history, meta);
    expect(nextDispatchable?.id).toBe('u_mid_steer');
    expect(nextDispatchable?.status).toBe('pending');
    expect(nextDispatchable?.inputConfig?._lodyDeliveryKind).toBeUndefined();
    runtime.dispose();
  });

  it('batches concurrent holdMs=0 arrivals under queue-head representative without deadlocking', async () => {
    const handled: string[] = [];
    const runtime = new PaRuntime({
      workspaceId,
      hostMachineId,
      lineStore: store,
      callbacks: {
        markUserTurnDelivery: async ({ userTurnId, markHandled }) => {
          if (markHandled) handled.push(userTurnId);
        },
      },
    });

    const turns = [
      { userTurnId: 'uA', text: '第一条并发', timestamp: '2026-12-07T10:00:00.000Z' },
      { userTurnId: 'uB', text: '第二条并发', timestamp: '2026-12-07T10:00:00.100Z' },
    ];
    const firstPass = await runtime.ingestPendingBatch(paSessionId, turns, { holdMs: 0 });
    expect(firstPass).toEqual({ action: 'dispatch_now', representativeTurnId: 'uA' });

    const secondPass = await runtime.ingestPendingBatch(paSessionId, turns, { holdMs: 0 });
    expect(secondPass).toEqual({ action: 'dispatch_now', representativeTurnId: 'uA' });
    expect(handled).toEqual([]);

    const prepared = await runtime.beginRound({
      sessionId: paSessionId,
      userTurnId: 'uA',
      assistantTurnId: 'aA',
      rawPromptText: '第一条并发',
      freshAcpSession: false,
    });
    expect(prepared.coalescedExtraText).toContain('第二条并发');
    expect(handled).toEqual([]);

    await runtime.confirmRoundDispatched(paSessionId, 'uA');
    expect(handled).toEqual(['uB']);
    runtime.dispose();
  });

  it('keeps slash control commands separated from bursts and recovers persisted released batches across restarts', async () => {
    const runtime1 = new PaRuntime({
      workspaceId,
      hostMachineId,
      lineStore: store,
    });

    const res = await runtime1.ingestPendingBatch(
      paSessionId,
      [
        { userTurnId: 'u_text', text: '正文消息', timestamp: '2026-12-07T10:00:00.000Z' },
        { userTurnId: 'u_cmd', text: '/compact', timestamp: '2026-12-07T10:00:00.100Z' },
      ],
      { holdMs: 0 }
    );
    expect(res).toEqual({ action: 'dispatch_now', representativeTurnId: 'u_text' });

    const preparedSingle = await runtime1.beginRound({
      sessionId: paSessionId,
      userTurnId: 'u_text',
      assistantTurnId: 'a_text',
      rawPromptText: '正文消息',
      freshAcpSession: false,
    });
    expect(preparedSingle.coalescedExtraText).toBeNull();

    await runtime1.ingestUserTurn(
      paSessionId,
      { userTurnId: 'u_mid_cmd', text: '/compact', timestamp: '2026-12-07T10:00:05.000Z' },
      { holdMs: 1800 }
    );
    expect(runtime1.getUnreadCount(paSessionId)).toBe(0);

    await runtime1.confirmRoundDispatched(paSessionId, 'u_text');
    await runtime1.finishRound({
      sessionId: paSessionId,
      cancelled: false,
      stopReason: 'end_turn',
    });

    await runtime1.ingestPendingBatch(
      paSessionId,
      [
        { userTurnId: 'u_b1', text: '断电前第一条', timestamp: '2026-12-07T10:01:00.000Z' },
        { userTurnId: 'u_b2', text: '断电前第二条', timestamp: '2026-12-07T10:01:00.500Z' },
      ],
      { holdMs: 0 }
    );
    const persistedBeforeRestart = await store.readReleasedBatches(workspaceId);
    expect(persistedBeforeRestart).toHaveLength(1);
    expect(persistedBeforeRestart[0]?.memberTurnIds).toEqual(['u_b1', 'u_b2']);
    runtime1.dispose();

    const runtime2 = new PaRuntime({
      workspaceId,
      hostMachineId,
      lineStore: store,
    });
    const recovered = await runtime2.beginRound({
      sessionId: paSessionId,
      userTurnId: 'u_b1',
      assistantTurnId: 'a_b1',
      rawPromptText: '断电前第一条',
      freshAcpSession: false,
    });
    expect(recovered.coalescedExtraText).toContain('断电前第二条');
    runtime2.dispose();
  });

  it('keeps structured-attachment mid-round turns unconsumed in lody_pa_read and flushes them intact for next turn', async () => {
    const handled: string[] = [];
    const dispatches: string[] = [];
    const runtime = new PaRuntime({
      workspaceId,
      hostMachineId,
      lineStore: store,
      callbacks: {
        markUserTurnDelivery: async ({ userTurnId, markHandled }) => {
          if (markHandled) handled.push(userTurnId);
        },
        scheduleDispatch: (_sid, userTurnId) => {
          dispatches.push(userTurnId);
        },
      },
    });

    await runtime.beginRound({
      sessionId: paSessionId,
      userTurnId: 'u_start',
      assistantTurnId: 'a_start',
      rawPromptText: '开始',
      freshAcpSession: false,
    });

    await runtime.ingestUserTurn(
      paSessionId,
      {
        userTurnId: 'u_with_image',
        text: '看这张截图',
        timestamp: '2026-12-07T10:00:10.000Z',
        hasAttachments: true,
      },
      { holdMs: 1800 }
    );

    const read1 = await runtime.readUnread(paSessionId);
    expect(read1.unreadCount).toBe(1);
    expect(read1.deliveredTurnIds).toEqual([]);
    expect(read1.text).toContain('attachments_pending_next_turn');
    expect(handled).toEqual([]);
    expect(runtime.consumeStepUnreadReminder(paSessionId)).toBeNull();

    const read2 = await runtime.readUnread(paSessionId);
    expect(read2.unreadCount).toBe(0);
    expect(read2.text).toBe('No unread messages.');

    const finished = await runtime.finishRound({
      sessionId: paSessionId,
      cancelled: false,
      stopReason: 'end_turn',
    });
    expect(finished.flushedUnreadCount).toBe(1);
    expect(finished.representativeTurnId).toBe('u_with_image');
    expect(dispatches).toEqual(['u_with_image']);

    const nextPrepared = await runtime.beginRound({
      sessionId: paSessionId,
      userTurnId: 'u_with_image',
      assistantTurnId: 'a_next',
      rawPromptText: '看这张截图',
      freshAcpSession: false,
    });
    expect(nextPrepared.primaryOverrideText).toBeNull();
    runtime.dispose();
  });

  it('rolls back cleanly if beginRound fails before mutating inRound state', async () => {
    const runtime = new PaRuntime({
      workspaceId,
      hostMachineId,
      lineStore: store,
      callbacks: {
        readSessionHistory: async () => {
          throw new Error('DISK_READ_FAILED');
        },
      },
    });

    await expect(
      runtime.beginRound({
        sessionId: paSessionId,
        userTurnId: 'u_fail',
        assistantTurnId: 'a_fail',
        rawPromptText: '测试失败回滚',
        freshAcpSession: true,
      })
    ).rejects.toThrow(/DISK_READ_FAILED/);
    expect(runtime.isInRound(paSessionId)).toBe(false);

    const idleResult = await runtime.ingestUserTurn(
      paSessionId,
      { userTurnId: 'u_after', text: '后续消息', timestamp: '2026-12-07T10:00:05.000Z' },
      { holdMs: 0 }
    );
    expect(idleResult).toEqual({ action: 'dispatch_now', representativeTurnId: 'u_after' });
    runtime.dispose();
  });

  it('persists partial read offset across restarts and flushes only the unread tail on end_turn', async () => {
    const prefixMarker = 'START_PAGE_ONE_MARKER_';
    const tailMarker = '_END_TAIL_MARKER';
    const bigBody = `${prefixMarker}${'中'.repeat(7_500)}${tailMarker}`;

    const runtime1 = new PaRuntime({
      workspaceId,
      hostMachineId,
      lineStore: store,
    });

    await runtime1.beginRound({
      sessionId: paSessionId,
      userTurnId: 'u0',
      assistantTurnId: 'a0',
      rawPromptText: 'start',
      freshAcpSession: false,
    });
    await runtime1.ingestUserTurn(
      paSessionId,
      { userTurnId: 'u_long', text: bigBody, timestamp: '2026-12-07T10:00:01.000Z' },
      { holdMs: 1800 }
    );

    const page1 = await runtime1.readUnread(paSessionId);
    expect(page1.truncated).toBe(true);
    expect(page1.text).toContain(prefixMarker);

    const persistedQueue = await store.readUnreadQueue(workspaceId);
    expect(persistedQueue).toHaveLength(1);
    const savedOffset = persistedQueue[0]!.offset;
    expect(savedOffset).toBeGreaterThan(0);
    runtime1.dispose();

    const expectedTail = Array.from(bigBody).slice(savedOffset).join('');
    const runtime2 = new PaRuntime({
      workspaceId,
      hostMachineId,
      lineStore: store,
    });
    await runtime2.beginRound({
      sessionId: paSessionId,
      userTurnId: 'u_resume',
      assistantTurnId: 'a_resume',
      rawPromptText: 'resume',
      freshAcpSession: false,
    });
    const finishOutcome = await runtime2.finishRound({
      sessionId: paSessionId,
      cancelled: false,
      stopReason: 'end_turn',
    });
    expect(finishOutcome.flushedUnreadCount).toBe(1);
    expect(finishOutcome.representativeTurnId).toBe('u_long');

    const tailRound = await runtime2.beginRound({
      sessionId: paSessionId,
      userTurnId: 'u_long',
      assistantTurnId: 'a_tail',
      rawPromptText: bigBody,
      freshAcpSession: false,
    });
    expect(tailRound.primaryOverrideText).toBe(expectedTail);
    expect(tailRound.primaryOverrideText).not.toContain(prefixMarker);
    expect(tailRound.primaryOverrideText).toContain(tailMarker);
    runtime2.dispose();
  });

  it('keeps a replacement opening pending across late delivery from the previous ACP', async () => {
    const runtime = new PaRuntime({ workspaceId, lineStore: store });
    const old = 'old' as ACPSessionId;
    const active = 'active' as ACPSessionId;
    const begin = (acpSessionId: ACPSessionId) =>
      runtime.beginRound({
        sessionId: paSessionId,
        acpSessionId,
        freshAcpSession: false,
        userTurnId: 'input',
        assistantTurnId: 'reply',
        rawPromptText: 'Current input',
      });
    runtime.stageAcpOpening(paSessionId, old, null);
    runtime.stageAcpOpening(paSessionId, active, null);
    runtime.confirmAcpOpening(paSessionId, old);
    expect((await begin(old)).injectedOpening).toBe(false);
    await runtime.finishRound({ sessionId: paSessionId, cancelled: false });
    expect((await begin(active)).injectedOpening).toBe(true);
    await runtime.finishRound({ sessionId: paSessionId, cancelled: false, promptFailed: true });
    expect((await begin(active)).injectedOpening).toBe(true);
    runtime.confirmAcpOpening(paSessionId, active);
    await runtime.finishRound({ sessionId: paSessionId, cancelled: false });
    expect((await begin(active)).injectedOpening).toBe(false);
    runtime.dispose();
  });

  it('commits network_delta watermark only after confirmRoundDispatched and leaves it untouched on promptFailed', async () => {
    const runtime = new PaRuntime({
      workspaceId,
      hostMachineId,
      lineStore: store,
      callbacks: {
        listWorkspaceSessions: async () => [
          {
            id: 'sess-alpha' as SessionId,
            title: 'Alpha fix',
            statusType: 'idle',
            updatedAtMs: 5_000,
          },
        ],
      },
    });

    const round1 = await runtime.beginRound({
      sessionId: paSessionId,
      userTurnId: 'u1',
      assistantTurnId: 'a1',
      rawPromptText: '看看进展',
      freshAcpSession: false,
    });
    expect(round1.injectedNetworkDelta).toBe(true);
    expect((await store.readState(workspaceId)).lastDeliveredWatermarkMs).toBe(0);

    await runtime.finishRound({
      sessionId: paSessionId,
      cancelled: false,
      promptFailed: true,
    });
    expect((await store.readState(workspaceId)).lastDeliveredWatermarkMs).toBe(0);

    const round2 = await runtime.beginRound({
      sessionId: paSessionId,
      userTurnId: 'u2',
      assistantTurnId: 'a2',
      rawPromptText: '再看一次',
      freshAcpSession: false,
    });
    expect(round2.injectedNetworkDelta).toBe(true);
    await runtime.confirmRoundDispatched(paSessionId, 'u2');

    const committedState = await store.readState(workspaceId);
    expect(committedState.lastDeliveredWatermarkMs).toBe(5_000);
    expect(committedState.lastDeliveredWatermarkSessionId).toBe('sess-alpha');
    runtime.dispose();
  });

  it('triggers idle auto-fold at min(250_000, 40% of context budget) with 1M default budget', async () => {
    let usage = { used: 79_999, size: 200_000 };
    const runtime = new PaRuntime({
      workspaceId,
      hostMachineId,
      lineStore: store,
      callbacks: {
        readSessionMeta: async () =>
          ({ id: paSessionId, contextWindowUsage: usage }) as SessionMeta,
      },
    });

    const runCheck = async (used: number, size: number) => {
      usage = { used, size };
      await runtime.beginRound({
        sessionId: paSessionId,
        userTurnId: `u_${used}_${size}`,
        assistantTurnId: `a_${used}_${size}`,
        rawPromptText: 'check',
        freshAcpSession: false,
      });
      return await runtime.finishRound({
        sessionId: paSessionId,
        cancelled: false,
        stopReason: 'end_turn',
      });
    };

    expect((await runCheck(79_999, 200_000)).shouldAutoFold).toBe(false);
    expect((await runCheck(80_000, 200_000)).shouldAutoFold).toBe(true);
    expect((await runCheck(150_000, 1_000_000)).shouldAutoFold).toBe(false);
    expect((await runCheck(249_999, 1_000_000)).shouldAutoFold).toBe(false);
    expect((await runCheck(250_000, 1_000_000)).shouldAutoFold).toBe(true);
    expect((await runCheck(80_000, 0)).shouldAutoFold).toBe(false);
    expect((await runCheck(250_000, 0)).shouldAutoFold).toBe(true);
    runtime.dispose();
  });

  it('serializes beginHostTransfer / endHostTransfer and rejects host transfer while inRound', async () => {
    const runtime = new PaRuntime({
      workspaceId,
      hostMachineId,
      lineStore: store,
    });

    await runtime.beginRound({
      sessionId: paSessionId,
      userTurnId: 'u_busy',
      assistantTurnId: 'a_busy',
      rawPromptText: 'running',
      freshAcpSession: false,
    });
    await expect(runtime.beginHostTransfer(paSessionId)).rejects.toThrow(/PA_BUSY/);
    await runtime.finishRound({ sessionId: paSessionId, cancelled: false, stopReason: 'end_turn' });

    await runtime.beginHostTransfer(paSessionId);
    expect(runtime.isTransferringHost(paSessionId)).toBe(true);
    const heldDuringTransfer = await runtime.ingestUserTurn(
      paSessionId,
      {
        userTurnId: 'u_during_transfer',
        text: '迁移中消息',
        timestamp: '2026-12-07T10:05:00.000Z',
      },
      { holdMs: 0 }
    );
    expect(heldDuringTransfer.action).toBe('holding');

    await runtime.endHostTransfer(paSessionId, false);
    expect(runtime.isTransferringHost(paSessionId)).toBe(false);
    runtime.dispose();
  });

  it('deduplicates stale mid-round scans/RPCs after lody_pa_read consumed a turn and ignores late midRoundOnly calls after finishRound', async () => {
    const turnStatuses = new Map<string, { status: string; paDelivery?: string }>([
      ['u_mid_b', { status: 'pending', paDelivery: 'queued_mid_round' }],
    ]);
    const deliveryWrites: Array<{ userTurnId: string; delivery: string; markHandled?: boolean }> =
      [];
    const runtime = new PaRuntime({
      workspaceId,
      hostMachineId,
      lineStore: store,
      callbacks: {
        readUserTurnState: async ({ userTurnId }) =>
          turnStatuses.get(userTurnId) as
            | { status?: string; paDelivery?: 'holding' | 'queued_mid_round' | 'delivered' }
            | undefined,
        markUserTurnDelivery: async ({ userTurnId, delivery, markHandled }) => {
          deliveryWrites.push({ userTurnId, delivery, markHandled });
          if (markHandled) {
            turnStatuses.set(userTurnId, { status: 'handled', paDelivery: delivery });
          } else {
            const current = turnStatuses.get(userTurnId);
            turnStatuses.set(userTurnId, {
              status: current?.status ?? 'pending',
              paDelivery: delivery,
            });
          }
        },
      },
    });

    await runtime.beginRound({
      sessionId: paSessionId,
      userTurnId: 'u_main_a',
      assistantTurnId: 'a_main_a',
      rawPromptText: '主回合',
      freshAcpSession: false,
    });

    await runtime.ingestUserTurn(
      paSessionId,
      { userTurnId: 'u_mid_b', text: '中途补充 B', timestamp: '2026-12-07T10:10:00.000Z' },
      { holdMs: 1800 },
      { midRoundOnly: true }
    );
    expect(runtime.getUnreadCount(paSessionId)).toBe(1);

    const readRes = await runtime.readUnread(paSessionId);
    expect(readRes.deliveredTurnIds).toEqual(['u_mid_b']);
    expect(runtime.getUnreadCount(paSessionId)).toBe(0);
    expect(runtime.hasSeenOrConsumedInRound(paSessionId, 'u_mid_b')).toBe(true);

    const writesBeforeStaleScan = deliveryWrites.length;
    await runtime.ingestUserTurn(
      paSessionId,
      { userTurnId: 'u_mid_b', text: '中途补充 B', timestamp: '2026-12-07T10:10:00.000Z' },
      { holdMs: 1800 },
      { midRoundOnly: true }
    );
    expect(runtime.getUnreadCount(paSessionId)).toBe(0);
    expect(deliveryWrites.length).toBe(writesBeforeStaleScan);

    turnStatuses.set('u_already_handled', { status: 'handled', paDelivery: 'delivered' });
    await runtime.ingestUserTurn(
      paSessionId,
      {
        userTurnId: 'u_already_handled',
        text: '已读旧消息',
        timestamp: '2026-12-07T10:10:05.000Z',
      },
      { holdMs: 1800 },
      { midRoundOnly: true }
    );
    expect(runtime.getUnreadCount(paSessionId)).toBe(0);

    await runtime.finishRound({ sessionId: paSessionId, cancelled: false, stopReason: 'end_turn' });

    const lateDecision = await runtime.ingestUserTurn(
      paSessionId,
      { userTurnId: 'u_mid_b', text: '中途补充 B', timestamp: '2026-12-07T10:10:00.000Z' },
      { holdMs: 1800 },
      { midRoundOnly: true }
    );
    expect(lateDecision).toEqual({ action: 'ignored' });
    expect(runtime.getHoldingCount(paSessionId)).toBe(0);
    runtime.dispose();
  });

  it('remaps released-batches to next pending member when representative fails before confirmRoundDispatched', async () => {
    const turnStatuses = new Map<string, { status: string }>([
      ['u_rep_a', { status: 'pending' }],
      ['u_sib_b', { status: 'pending' }],
      ['u_sib_c', { status: 'pending' }],
    ]);
    const deliveryMarks: Array<{
      userTurnId: string;
      delivery: string;
      restoreDispatchable?: boolean;
    }> = [];
    const runtime = new PaRuntime({
      workspaceId,
      hostMachineId,
      lineStore: store,
      callbacks: {
        readUserTurnState: async ({ userTurnId }) => turnStatuses.get(userTurnId),
        markUserTurnDelivery: async ({ userTurnId, delivery, restoreDispatchable }) => {
          deliveryMarks.push({ userTurnId, delivery, restoreDispatchable });
        },
      },
    });

    const released = await runtime.ingestPendingBatch(
      paSessionId,
      [
        { userTurnId: 'u_rep_a', text: '第一句 A', timestamp: '2026-12-07T10:20:00.000Z' },
        { userTurnId: 'u_sib_b', text: '第二句 B', timestamp: '2026-12-07T10:20:01.000Z' },
        { userTurnId: 'u_sib_c', text: '第三句 C', timestamp: '2026-12-07T10:20:02.000Z' },
      ],
      { holdMs: 0 }
    );
    expect(released).toEqual({ action: 'dispatch_now', representativeTurnId: 'u_rep_a' });

    await runtime.beginRound({
      sessionId: paSessionId,
      userTurnId: 'u_rep_a',
      assistantTurnId: 'a_rep_a',
      rawPromptText: '第一句 A',
      freshAcpSession: false,
    });
    turnStatuses.set('u_rep_a', { status: 'failed' });
    await runtime.finishRound({
      sessionId: paSessionId,
      cancelled: false,
      promptFailed: true,
    });

    const persistedAfterFail = await store.readReleasedBatches(workspaceId);
    expect(persistedAfterFail).toHaveLength(1);
    expect(persistedAfterFail[0]?.representativeTurnId).toBe('u_sib_b');
    expect(persistedAfterFail[0]?.memberTurnIds).toEqual(['u_sib_b', 'u_sib_c']);
    expect(persistedAfterFail[0]?.extraText).toContain('第三句 C');
    expect(
      deliveryMarks.some(
        (m) => m.userTurnId === 'u_sib_b' && m.delivery === 'delivered' && m.restoreDispatchable
      )
    ).toBe(true);

    // Next dispatch check sees B at the head and is NOT deadlocked on failed A.
    const nextDecision = await runtime.ingestPendingBatch(
      paSessionId,
      [
        { userTurnId: 'u_sib_b', text: '第二句 B', timestamp: '2026-12-07T10:20:01.000Z' },
        { userTurnId: 'u_sib_c', text: '第三句 C', timestamp: '2026-12-07T10:20:02.000Z' },
      ],
      { holdMs: 1800 }
    );
    expect(nextDecision).toEqual({ action: 'dispatch_now', representativeTurnId: 'u_sib_b' });

    turnStatuses.set('u_sib_b', { status: 'canceled' });
    const remapOnIngest = await runtime.ingestPendingBatch(
      paSessionId,
      [{ userTurnId: 'u_sib_c', text: '第三句 C', timestamp: '2026-12-07T10:20:02.000Z' }],
      { holdMs: 1800 }
    );
    expect(remapOnIngest).toEqual({ action: 'dispatch_now', representativeTurnId: 'u_sib_c' });
    runtime.dispose();
  });

  it('rolls back inRound and restores holdingBatch when markUserTurnDelivery throws inside beginRound', async () => {
    let failOnQueuedMidRound = true;
    const runtime = new PaRuntime({
      workspaceId,
      hostMachineId,
      lineStore: store,
      callbacks: {
        markUserTurnDelivery: async ({ delivery }) => {
          if (delivery === 'queued_mid_round' && failOnQueuedMidRound) {
            throw new Error('LORO_WRITE_TRANSIENT_FAILURE');
          }
        },
      },
    });

    await runtime.ingestUserTurn(
      paSessionId,
      { userTurnId: 'u_hold_1', text: '暂存消息', timestamp: '2026-12-07T10:30:00.000Z' },
      { holdMs: 1800 }
    );
    expect(runtime.getHoldingCount(paSessionId)).toBe(1);

    await expect(
      runtime.beginRound({
        sessionId: paSessionId,
        userTurnId: 'u_other_rep',
        assistantTurnId: 'a_other',
        rawPromptText: '主消息',
        freshAcpSession: false,
      })
    ).rejects.toThrow(/LORO_WRITE_TRANSIENT_FAILURE/);

    expect(runtime.isInRound(paSessionId)).toBe(false);
    expect(runtime.getHoldingCount(paSessionId)).toBe(1);
    expect(runtime.getUnreadCount(paSessionId)).toBe(0);

    failOnQueuedMidRound = false;
    await runtime.beginRound({
      sessionId: paSessionId,
      userTurnId: 'u_other_rep',
      assistantTurnId: 'a_other',
      rawPromptText: '主消息',
      freshAcpSession: false,
    });
    expect(runtime.isInRound(paSessionId)).toBe(true);
    expect(runtime.getUnreadCount(paSessionId)).toBe(1);
    runtime.dispose();
  });

  it('blocks beginHostTransfer while released batches await beginRound and blocks beginRound during host transfer', async () => {
    const runtime = new PaRuntime({
      workspaceId,
      hostMachineId,
      lineStore: store,
    });

    await runtime.ingestUserTurn(
      paSessionId,
      {
        userTurnId: 'u_released_pending',
        text: '刚放行消息',
        timestamp: '2026-12-07T10:40:00.000Z',
      },
      { holdMs: 0 }
    );
    expect(runtime.isTurnReleased(paSessionId, 'u_released_pending')).toBe(true);
    await expect(runtime.beginHostTransfer(paSessionId)).rejects.toThrow(/PA_BUSY/);

    await runtime.confirmRoundDispatched(paSessionId, 'u_released_pending');
    expect(runtime.isTurnReleased(paSessionId, 'u_released_pending')).toBe(false);

    await runtime.beginHostTransfer(paSessionId);
    await expect(
      runtime.beginRound({
        sessionId: paSessionId,
        userTurnId: 'u_blocked_by_transfer',
        assistantTurnId: 'a_blocked',
        rawPromptText: '迁移期间',
        freshAcpSession: false,
      })
    ).rejects.toThrow(/PA_HOST_TRANSFERRING/);
    await expect(runtime.foldCurrentSegment(paSessionId)).rejects.toThrow(/PA_BUSY/);

    await runtime.endHostTransfer(paSessionId, true);
    runtime.dispose();
  });

  it('stamps ISO timestamps on multiple recordSay calls in one round and routes user reactions per reactionWakeMode', async () => {
    const stampedSays: PaSayPayload[] = [];
    const appliedReactions: Array<{
      sessionId: SessionId;
      turnId?: string;
      targetId: string;
      emoji: string;
      active: boolean;
    }> = [];
    const wakes: string[] = [];

    const runtime = new PaRuntime({
      workspaceId,
      hostMachineId,
      lineStore: store,
      callbacks: {
        stampPaSayMeta: async ({ payload }) => {
          stampedSays.push(payload);
        },
        applyUserReaction: async (args) => {
          appliedReactions.push(args);
        },
        wakeFromReaction: async ({ reactionLine }) => {
          wakes.push(reactionLine);
          return true;
        },
      },
    });

    await runtime.beginRound({
      sessionId: paSessionId,
      userTurnId: 'u-r1',
      assistantTurnId: 'a-r1',
      rawPromptText: '开始检查',
      freshAcpSession: false,
    });

    const say1 = await runtime.recordSay(paSessionId, { parts: ['第一条气泡'] });
    await vi.advanceTimersByTimeAsync(5_000);
    const say2 = await runtime.recordSay(paSessionId, { parts: ['第二条气泡'] });

    expect(say1.paSay.timestamp).toBe('2026-12-07T10:00:00.000Z');
    expect(say2.paSay.timestamp).toBe('2026-12-07T10:00:05.000Z');
    expect(say1.spokeId).not.toBe(say2.spokeId);
    expect(stampedSays.map((s) => s.spokeId)).toEqual([say1.spokeId, say2.spokeId]);

    const inRoundReact = await runtime.recordUserReaction(
      paSessionId,
      {
        turnId: 'a-r1',
        targetId: say1.spokeId,
        quote: '第一条气泡',
        emoji: '👀',
        active: true,
      },
      { reactionWakeMode: 'always' }
    );
    expect(inRoundReact).toEqual({ ok: true, queued: true, woke: false });
    expect(appliedReactions).toHaveLength(1);
    expect(runtime.consumeStepUnreadReminder(paSessionId)).toContain('lody_pa_read');

    const readRes = await runtime.readUnread(paSessionId);
    expect(readRes.text).toContain(`[Reaction] 用户对 ${say1.spokeId}`);
    expect(readRes.text).toContain('👀');
    expect(runtime.getPendingReactionCount(paSessionId)).toBe(0);

    await runtime.finishRound({
      sessionId: paSessionId,
      cancelled: false,
      stopReason: 'end_turn',
    });

    const silentRes = await runtime.recordUserReaction(
      paSessionId,
      {
        turnId: 'a-r1',
        targetId: say2.spokeId,
        quote: '第二条气泡',
        emoji: '👍',
        active: true,
      },
      { reactionWakeMode: 'silent' }
    );
    expect(silentRes).toEqual({ ok: true, queued: true, woke: false });
    expect(wakes).toEqual([]);

    const nextRound = await runtime.beginRound({
      sessionId: paSessionId,
      userTurnId: 'u-r2',
      assistantTurnId: 'a-r2',
      rawPromptText: '继续下一步',
      freshAcpSession: false,
    });
    expect(nextRound.promptText).toContain(`[Reaction] 用户对 ${say2.spokeId}`);
    expect(nextRound.promptText).toContain('👍');
    expect(runtime.getPendingReactionCount(paSessionId)).toBe(0);
    await runtime.finishRound({
      sessionId: paSessionId,
      cancelled: false,
      stopReason: 'end_turn',
    });

    const nonConfirm = await runtime.recordUserReaction(
      paSessionId,
      {
        turnId: 'a-r1',
        targetId: say1.spokeId,
        quote: '第一条气泡',
        emoji: '🤔',
        active: true,
      },
      { reactionWakeMode: 'confirm_only' }
    );
    expect(nonConfirm.woke).toBe(false);
    expect(wakes).toHaveLength(0);

    const confirmWake = await runtime.recordUserReaction(
      paSessionId,
      {
        turnId: 'a-r1',
        targetId: say1.spokeId,
        quote: '第一条气泡',
        emoji: '👌',
        active: true,
      },
      { reactionWakeMode: 'confirm_only' }
    );
    expect(confirmWake).toEqual({ ok: true, queued: false, woke: true });
    expect(wakes).toHaveLength(1);
    expect(wakes[0]).toContain('👌');

    const removed = await runtime.recordUserReaction(
      paSessionId,
      {
        turnId: 'a-r1',
        targetId: say1.spokeId,
        quote: '第一条气泡',
        emoji: '👌',
        active: false,
      },
      { reactionWakeMode: 'always' }
    );
    expect(removed).toEqual({ ok: true, queued: false, woke: false });
    runtime.dispose();
  });

  it('cancels unstarted reaction wake turn when user un-reacts and hands off pendingReactions across host switches', async () => {
    const dirA = path.join(tmpDir, 'host-a');
    const dirB = path.join(tmpDir, 'host-b');
    const storeA = new PaLineStore(() => dirA);
    const storeB = new PaLineStore(() => dirB);

    const canceledWakes: string[] = [];
    const runtimeA = new PaRuntime({
      workspaceId,
      hostMachineId,
      lineStore: storeA,
      callbacks: {
        wakeFromReaction: async () => 'pa-react-wake-1',
        cancelPendingReactionWake: async ({ userTurnId }) => {
          canceledWakes.push(userTurnId);
          return true;
        },
      },
    });
    const runtimeB = new PaRuntime({
      workspaceId,
      hostMachineId: 'mac-host-b' as MachineId,
      lineStore: storeB,
    });

    const woke = await runtimeA.recordUserReaction(
      paSessionId,
      {
        turnId: 'a-1',
        targetId: 'say_wake0001',
        quote: '请确认',
        emoji: '👍',
        active: true,
      },
      { reactionWakeMode: 'confirm_only' }
    );
    expect(woke).toEqual({ ok: true, queued: false, woke: true });

    await runtimeA.recordUserReaction(
      paSessionId,
      {
        turnId: 'a-1',
        targetId: 'say_wake0001',
        quote: '请确认',
        emoji: '👍',
        active: false,
      },
      { reactionWakeMode: 'confirm_only' }
    );
    expect(canceledWakes).toEqual(['pa-react-wake-1']);

    const staleDispatch = await runtimeA.ingestPendingBatch(
      paSessionId,
      [
        {
          userTurnId: 'pa-react-wake-1',
          text: '[Reaction] 用户对 say_wake0001 回应了 👍',
          timestamp: '2026-12-07T10:00:01.000Z',
          immediate: true,
        },
      ],
      { holdMs: 0 }
    );
    expect(staleDispatch).toEqual({ action: 'ignored' });

    await runtimeA.recordUserReaction(
      paSessionId,
      {
        turnId: 'a-2',
        targetId: 'say_handoff1',
        quote: '交接给 B',
        emoji: '🎉',
        active: true,
      },
      { reactionWakeMode: 'silent' }
    );
    await runtimeA.beginHostTransfer(paSessionId);
    const filesAToB = await storeA.listTransferableLineFiles(workspaceId);
    expect(filesAToB.some((file) => file.relativePath === 'pending-reactions.json')).toBe(true);
    for (const file of filesAToB) {
      await storeB.importLineFile(
        workspaceId,
        file.relativePath,
        fs.readFileSync(file.absolutePath, 'utf8')
      );
    }
    await runtimeA.endHostTransfer(paSessionId, true);
    expect(runtimeA.getPendingReactionCount(paSessionId)).toBe(0);

    await runtimeB.recordUserReaction(
      paSessionId,
      {
        turnId: 'a-2',
        targetId: 'say_handoff1',
        quote: '交接给 B',
        emoji: '🎉',
        active: false,
      },
      { reactionWakeMode: 'silent' }
    );
    await runtimeB.beginHostTransfer(paSessionId);
    const filesBToA = await storeB.listTransferableLineFiles(workspaceId);
    for (const file of filesBToA) {
      await storeA.importLineFile(
        workspaceId,
        file.relativePath,
        fs.readFileSync(file.absolutePath, 'utf8')
      );
    }
    await runtimeB.endHostTransfer(paSessionId, true);

    const roundAfterReturn = await runtimeA.beginRound({
      sessionId: paSessionId,
      userTurnId: 'u-after-return',
      assistantTurnId: 'a-after-return',
      rawPromptText: '回到 A 继续',
      freshAcpSession: false,
    });
    expect(roundAfterReturn.promptText).not.toContain('say_handoff1');
    expect(roundAfterReturn.promptText).not.toContain('🎉');

    runtimeA.dispose();
    runtimeB.dispose();
  });

  it('strips canceled reaction wake from an already-released batch before beginRound and drops solo-wake released batches', async () => {
    const dir = path.join(tmpDir, 'released-wake');
    const store = new PaLineStore(() => dir);
    let wakeSeq = 0;
    const runtime = new PaRuntime({
      workspaceId,
      hostMachineId,
      lineStore: store,
      callbacks: {
        wakeFromReaction: async () => `pa-react-batch-${(wakeSeq += 1)}`,
        cancelPendingReactionWake: async () => true,
      },
    });

    await runtime.recordUserReaction(
      paSessionId,
      {
        turnId: 'a-1',
        targetId: 'say_rel_1',
        quote: '确认执行',
        emoji: '👍',
        active: true,
      },
      { reactionWakeMode: 'confirm_only' }
    );

    const released = await runtime.ingestPendingBatch(
      paSessionId,
      [
        {
          userTurnId: 'u-normal-1',
          text: '顺便看下测试状态',
          timestamp: '2026-12-07T10:05:00.000Z',
        },
        {
          userTurnId: 'pa-react-batch-1',
          text: '[Reaction] 用户对 say_rel_1 回应了 👍',
          timestamp: '2026-12-07T10:05:01.000Z',
          immediate: true,
        },
      ],
      { holdMs: 1800 }
    );
    expect(released).toEqual({ action: 'dispatch_now', representativeTurnId: 'u-normal-1' });

    await runtime.recordUserReaction(
      paSessionId,
      {
        turnId: 'a-1',
        targetId: 'say_rel_1',
        quote: '确认执行',
        emoji: '👍',
        active: false,
      },
      { reactionWakeMode: 'confirm_only' }
    );

    const persistedBatches = await store.readReleasedBatches(workspaceId);
    expect(persistedBatches).toHaveLength(1);
    expect(persistedBatches[0]?.memberTurnIds).toEqual(['u-normal-1']);
    expect(persistedBatches[0]?.extraText).toBeUndefined();

    const round = await runtime.beginRound({
      sessionId: paSessionId,
      userTurnId: 'u-normal-1',
      assistantTurnId: 'a-normal-1',
      rawPromptText: '顺便看下测试状态',
      freshAcpSession: false,
    });
    expect(round.promptText).toContain('顺便看下测试状态');
    expect(round.promptText).not.toContain('pa-react-batch-1');
    expect(round.promptText).not.toContain('[Reaction]');
    expect(round.promptText).not.toContain('👍');

    await runtime.finishRound({ sessionId: paSessionId, cancelled: false });

    await runtime.recordUserReaction(
      paSessionId,
      {
        turnId: 'a-normal-1',
        targetId: 'say_rel_2',
        quote: '继续',
        emoji: '👌',
        active: true,
      },
      { reactionWakeMode: 'confirm_only' }
    );
    const soloReleased = await runtime.ingestPendingBatch(
      paSessionId,
      [
        {
          userTurnId: 'pa-react-batch-2',
          text: '[Reaction] 用户对 say_rel_2 回应了 👌',
          timestamp: '2026-12-07T10:06:00.000Z',
          immediate: true,
        },
      ],
      { holdMs: 1800 }
    );
    expect(soloReleased).toEqual({
      action: 'dispatch_now',
      representativeTurnId: 'pa-react-batch-2',
    });
    expect(runtime.isTurnReleased(paSessionId, 'pa-react-batch-2')).toBe(true);

    await runtime.recordUserReaction(
      paSessionId,
      {
        turnId: 'a-normal-1',
        targetId: 'say_rel_2',
        quote: '继续',
        emoji: '👌',
        active: false,
      },
      { reactionWakeMode: 'confirm_only' }
    );
    expect(runtime.isTurnReleased(paSessionId, 'pa-react-batch-2')).toBe(false);
    expect(await store.readReleasedBatches(workspaceId)).toEqual([]);

    runtime.dispose();
  });

  it('rejects recordUserReaction during transferringHost before mutating Loro history or local state', async () => {
    const dirA = path.join(tmpDir, 'xfer-a');
    const dirB = path.join(tmpDir, 'xfer-b');
    const storeA = new PaLineStore(() => dirA);
    const storeB = new PaLineStore(() => dirB);
    const appliedHistoryMutations: Array<{ emoji: string; active: boolean }> = [];

    const runtimeA = new PaRuntime({
      workspaceId,
      hostMachineId,
      lineStore: storeA,
      callbacks: {
        applyUserReaction: async ({ emoji, active }) => {
          appliedHistoryMutations.push({ emoji, active });
        },
      },
    });
    const runtimeB = new PaRuntime({
      workspaceId,
      hostMachineId: 'mac-host-b' as MachineId,
      lineStore: storeB,
    });

    await runtimeA.recordUserReaction(
      paSessionId,
      {
        turnId: 'a-xfer-1',
        targetId: 'say_xfer_1',
        quote: '待交接',
        emoji: '👍',
        active: true,
      },
      { reactionWakeMode: 'silent' }
    );
    expect(appliedHistoryMutations).toEqual([{ emoji: '👍', active: true }]);

    await runtimeA.beginHostTransfer(paSessionId);
    const files = await storeA.listTransferableLineFiles(workspaceId);
    for (const file of files) {
      await storeB.importLineFile(
        workspaceId,
        file.relativePath,
        fs.readFileSync(file.absolutePath, 'utf8')
      );
    }

    await expect(
      runtimeA.recordUserReaction(
        paSessionId,
        {
          turnId: 'a-xfer-1',
          targetId: 'say_xfer_1',
          quote: '待交接',
          emoji: '👍',
          active: false,
        },
        { reactionWakeMode: 'silent' }
      )
    ).rejects.toThrow(/PA_HOST_TRANSFERRING/);
    expect(appliedHistoryMutations).toEqual([{ emoji: '👍', active: true }]);

    await runtimeA.endHostTransfer(paSessionId, true);
    expect(await storeA.listTransferableLineFiles(workspaceId)).not.toEqual(
      expect.arrayContaining([expect.objectContaining({ relativePath: 'pending-reactions.json' })])
    );

    const roundB = await runtimeB.beginRound({
      sessionId: paSessionId,
      userTurnId: 'u-b-1',
      assistantTurnId: 'a-b-1',
      rawPromptText: '在 B 上继续',
      freshAcpSession: false,
    });
    expect(roundB.promptText).toContain('say_xfer_1');
    expect(roundB.promptText).toContain('👍');

    runtimeA.dispose();
    runtimeB.dispose();
  });

  it('cancels a pending reaction wake scanned mid-round that has not entered the active round', async () => {
    const canceledWakeIds: string[] = [];
    const turnStates = new Map<string, { status: 'pending' | 'handled' | 'canceled' }>();

    const runtime = new PaRuntime({
      workspaceId,
      hostMachineId,
      lineStore: store,
      callbacks: {
        wakeFromReaction: async () => {
          const wakeId = 'pa-react-midscan-1';
          turnStates.set(wakeId, { status: 'pending' });
          return wakeId;
        },
        cancelPendingReactionWake: async ({ userTurnId }) => {
          canceledWakeIds.push(userTurnId);
          turnStates.set(userTurnId, { status: 'canceled' });
          return true;
        },
        readUserTurnState: async ({ userTurnId }) => {
          const st = turnStates.get(userTurnId);
          return st ? { status: st.status } : { status: 'pending' };
        },
      },
    });

    await runtime.recordUserReaction(
      paSessionId,
      {
        turnId: 'a-prev',
        targetId: 'say_midscan',
        quote: '先贴表情',
        emoji: '👍',
        active: true,
      },
      { reactionWakeMode: 'always' }
    );
    expect(turnStates.get('pa-react-midscan-1')?.status).toBe('pending');

    await runtime.beginRound({
      sessionId: paSessionId,
      userTurnId: 'u-ordinary-1',
      assistantTurnId: 'a-ordinary-1',
      rawPromptText: '普通消息先进入当前回合',
      freshAcpSession: false,
    });

    const scanRes = await runtime.ingestPendingBatch(
      paSessionId,
      [
        {
          userTurnId: 'pa-react-midscan-1',
          text: '[Reaction] 用户对 say_midscan 回应了 👍',
          timestamp: '2026-12-07T12:20:00.000Z',
        },
      ],
      { holdMs: 0 },
      { midRoundOnly: true }
    );
    expect(scanRes).toEqual({ action: 'queued_mid_round' });

    await runtime.recordUserReaction(
      paSessionId,
      {
        turnId: 'a-prev',
        targetId: 'say_midscan',
        quote: '先贴表情',
        emoji: '👍',
        active: false,
      },
      { reactionWakeMode: 'always' }
    );
    expect(canceledWakeIds).toEqual(['pa-react-midscan-1']);

    const finishRes = await runtime.finishRound({
      sessionId: paSessionId,
      cancelled: false,
      stopReason: 'end_turn',
    });
    expect(finishRes.flushedUnreadCount).toBe(0);
    expect(finishRes.representativeTurnId).toBeUndefined();

    const afterFinish = await runtime.ingestPendingBatch(
      paSessionId,
      [
        {
          userTurnId: 'pa-react-midscan-1',
          text: '[Reaction] 用户对 say_midscan 回应了 👍',
          timestamp: '2026-12-07T12:20:00.000Z',
        },
      ],
      { holdMs: 0 }
    );
    expect(afterFinish).toEqual({ action: 'ignored' });

    runtime.dispose();
  });

  it('isolates non-human wakes from HoldMS and prevents coalescing with human bursts (idle & mid-round)', async () => {
    vi.setSystemTime(new Date('2026-12-07T14:00:00.000Z'));
    const deliveries: Array<{ userTurnId: string; delivery: string }> = [];
    const runtime = new PaRuntime({
      workspaceId,
      hostMachineId,
      lineStore: store,
      callbacks: {
        markUserTurnDelivery: async ({ userTurnId, delivery }) => {
          deliveries.push({ userTurnId, delivery });
        },
      },
    });

    const soloWake = await runtime.ingestPendingBatch(
      paSessionId,
      [
        {
          userTurnId: 'wake-auto-1',
          text: 'Automation external check',
          timestamp: '2026-12-07T14:00:00.000Z',
          isNonHumanWake: true,
        },
        {
          userTurnId: 'human-after-wake',
          text: '人类紧随其后的消息',
          timestamp: '2026-12-07T14:00:01.000Z',
        },
      ],
      { holdMs: 1800 }
    );
    expect(soloWake).toEqual({ action: 'dispatch_now', representativeTurnId: 'wake-auto-1' });
    expect(runtime.getHoldingCount(paSessionId)).toBe(0);
    const batch1 = await runtime.beginRound({
      sessionId: paSessionId,
      userTurnId: 'wake-auto-1',
      assistantTurnId: 'a-wake-1',
      rawPromptText: 'Automation external check',
      freshAcpSession: false,
    });
    expect(batch1.coalescedExtraText).toBeNull();
    await runtime.finishRound({ sessionId: paSessionId, cancelled: false, stopReason: 'end_turn' });

    const heldHuman = await runtime.ingestPendingBatch(
      paSessionId,
      [
        {
          userTurnId: 'human-held-1',
          text: '第一句人类消息',
          timestamp: '2026-12-07T14:01:00.000Z',
        },
      ],
      { holdMs: 1800 }
    );
    expect(heldHuman).toEqual({ action: 'holding', holdMs: 1800 });
    expect(runtime.getHoldingCount(paSessionId)).toBe(1);

    const flushHumanFirst = await runtime.ingestPendingBatch(
      paSessionId,
      [
        {
          userTurnId: 'human-held-1',
          text: '第一句人类消息',
          timestamp: '2026-12-07T14:01:00.000Z',
        },
        {
          userTurnId: 'wake-auto-2',
          text: 'Results returned by delegated work',
          timestamp: '2026-12-07T14:01:00.500Z',
          isNonHumanWake: true,
        },
      ],
      { holdMs: 1800 }
    );
    expect(flushHumanFirst).toEqual({
      action: 'dispatch_now',
      representativeTurnId: 'human-held-1',
    });
    expect(runtime.getHoldingCount(paSessionId)).toBe(0);
    const humanRound = await runtime.beginRound({
      sessionId: paSessionId,
      userTurnId: 'human-held-1',
      assistantTurnId: 'a-human-1',
      rawPromptText: '第一句人类消息',
      freshAcpSession: false,
    });
    expect(humanRound.coalescedExtraText).toBeNull();

    await runtime.ingestPendingBatch(
      paSessionId,
      [
        {
          userTurnId: 'mid-human',
          text: '中途人类补一句',
          timestamp: '2026-12-07T14:01:05.000Z',
        },
        {
          userTurnId: 'mid-wake',
          text: 'Scheduled task: 巡检',
          timestamp: '2026-12-07T14:01:06.000Z',
          isNonHumanWake: true,
        },
      ],
      { holdMs: 1800 }
    );
    const finished = await runtime.finishRound({
      sessionId: paSessionId,
      cancelled: false,
      stopReason: 'end_turn',
    });
    expect(finished.flushedUnreadCount).toBe(1);
    expect(finished.representativeTurnId).toBe('mid-human');
    expect(runtime.getUnreadCount(paSessionId)).toBe(1);

    runtime.dispose();
  });

  it('recordSay enforces strictly monotonic timestamps and splits oversized parts consistently before stamping', async () => {
    const fixedNow = Date.parse('2026-12-07T15:00:00.000Z');
    vi.setSystemTime(new Date(fixedNow));
    const stampedPayloads: Array<{ spokeId: string; parts: string[]; timestamp?: string }> = [];
    const runtime = new PaRuntime({
      workspaceId,
      hostMachineId,
      lineStore: store,
      callbacks: {
        stampPaSayMeta: async ({ payload }) => {
          stampedPayloads.push(payload);
        },
      },
    });

    const longPart = `${'第一段较长说明文字用于触发自动气泡拆段。'.repeat(12)}\n\n${'第二段较长说明文字用于验证落盘分段边界一致。'.repeat(12)}`;
    const first = await runtime.recordSay(paSessionId, { parts: [longPart] });
    const second = await runtime.recordSay(paSessionId, { parts: ['紧接着第二条 say'] });

    expect(first.paSay.parts.length).toBeGreaterThan(1);
    expect(stampedPayloads[0]?.parts).toEqual(first.paSay.parts);
    expect(Date.parse(first.paSay.timestamp!)).toBe(fixedNow);
    expect(Date.parse(second.paSay.timestamp!)).toBe(fixedNow + 1);

    runtime.dispose();
  });

  it('persists non-human wake identity across PaRuntime restart and backfills legacy unread-queue.json from history', async () => {
    const dispatched: string[] = [];
    const runtime1 = new PaRuntime({
      workspaceId,
      hostMachineId,
      lineStore: store,
      callbacks: {
        scheduleDispatch: (_sid, turnId) => {
          dispatched.push(turnId);
        },
      },
    });

    await runtime1.beginRound({
      sessionId: paSessionId,
      userTurnId: 'u-root',
      assistantTurnId: 'a-root',
      rawPromptText: '开始巡检',
      freshAcpSession: false,
    });
    await runtime1.ingestPendingBatch(
      paSessionId,
      [
        {
          userTurnId: 'u-h1',
          text: '第一句人类补充',
          timestamp: '2026-12-07T16:00:01.000Z',
          isNonHumanWake: false,
        },
        {
          userTurnId: 'u-auto-ext',
          text: '普通巡检文本没有特殊前缀',
          timestamp: '2026-12-07T16:00:02.000Z',
          isNonHumanWake: true,
        },
        {
          userTurnId: 'u-h2',
          text: '第二句人类补充',
          timestamp: '2026-12-07T16:00:03.000Z',
          isNonHumanWake: false,
        },
      ],
      { holdMs: 1800 }
    );
    runtime1.dispose();

    const persisted = await store.readUnreadQueue(workspaceId);
    expect(persisted.map((i) => [i.userTurnId, i.isNonHumanWake])).toEqual([
      ['u-h1', false],
      ['u-auto-ext', true],
      ['u-h2', false],
    ]);
    const rawQueueDisk = JSON.parse(
      await fs.promises.readFile(path.join(tmpDir, 'pa', workspaceId, 'unread-queue.json'), 'utf8')
    ) as { items: Array<Record<string, unknown>> };
    expect(rawQueueDisk.items.every((item) => !('isNonHumanWake' in item))).toBe(true);

    const runtime2 = new PaRuntime({
      workspaceId,
      hostMachineId,
      lineStore: store,
      callbacks: {
        scheduleDispatch: (_sid, turnId) => {
          dispatched.push(turnId);
        },
      },
    });
    await runtime2.beginRound({
      sessionId: paSessionId,
      userTurnId: 'u-root-2',
      assistantTurnId: 'a-root-2',
      rawPromptText: '恢复后回合',
      freshAcpSession: false,
    });
    const finish1 = await runtime2.finishRound({
      sessionId: paSessionId,
      cancelled: false,
      stopReason: 'end_turn',
    });
    expect(finish1.flushedUnreadCount).toBe(1);
    expect(finish1.representativeTurnId).toBe('u-h1');
    const releasedAfter1 = await store.readReleasedBatches(workspaceId);
    expect(releasedAfter1.find((b) => b.representativeTurnId === 'u-h1')?.memberTurnIds).toEqual([
      'u-h1',
    ]);
    runtime2.dispose();

    await store.writeUnreadQueue(workspaceId, [
      {
        id: 'u-leg-h1',
        userTurnId: 'u-leg-h1',
        userId: 'user',
        timestamp: '2026-12-07T16:10:01.000Z',
        text: '人类第一句',
        offset: 0,
      },
      {
        id: 'u-leg-auto',
        userTurnId: 'u-leg-auto',
        userId: 'user',
        timestamp: '2026-12-07T16:10:02.000Z',
        text: '普通巡检文本没有特殊前缀',
        offset: 0,
      },
      {
        id: 'u-leg-h2',
        userTurnId: 'u-leg-h2',
        userId: 'user',
        timestamp: '2026-12-07T16:10:03.000Z',
        text: '人类第二句',
        offset: 0,
      },
    ]);
    const legacyHistory: SessionHistoryInput[] = [
      {
        id: 'u-leg-h1',
        role: 'user',
        timestamp: '2026-12-07T16:10:01.000Z',
        fileDiff: [],
        author: { v: 1, kind: 'human', userId: 'me' },
        items: [{ type: 'text', text: '人类第一句' }],
      },
      {
        id: 'u-leg-auto',
        role: 'user',
        timestamp: '2026-12-07T16:10:02.000Z',
        fileDiff: [],
        inputConfig: { _lodyAutomation: { ruleId: 'ext-check' } },
        items: [{ type: 'text', text: '普通巡检文本没有特殊前缀' }],
      },
      {
        id: 'u-leg-h2',
        role: 'user',
        timestamp: '2026-12-07T16:10:03.000Z',
        fileDiff: [],
        author: { v: 1, kind: 'human', userId: 'me' },
        items: [{ type: 'text', text: '人类第二句' }],
      },
    ];
    const runtime3 = new PaRuntime({
      workspaceId,
      hostMachineId,
      lineStore: store,
      callbacks: {
        readSessionHistory: async () => legacyHistory,
        scheduleDispatch: (_sid, turnId) => {
          dispatched.push(turnId);
        },
      },
    });
    const finishLegacy = await runtime3.finishRound({
      sessionId: paSessionId,
      cancelled: false,
      stopReason: 'end_turn',
    });
    expect(finishLegacy.flushedUnreadCount).toBe(1);
    expect(finishLegacy.representativeTurnId).toBe('u-leg-h1');
    runtime3.dispose();
  });

  it('does not extend HoldMS timer when watcher rescans the same held human turn', async () => {
    const dispatched: string[] = [];
    let resolveDispatch!: () => void;
    const dispatchReady = new Promise<void>((resolve) => {
      resolveDispatch = resolve;
    });
    const runtime = new PaRuntime({
      workspaceId,
      hostMachineId,
      lineStore: store,
      callbacks: {
        scheduleDispatch: (_sid, turnId) => {
          dispatched.push(turnId);
          resolveDispatch();
        },
      },
    });

    const first = await runtime.ingestPendingBatch(
      paSessionId,
      [
        {
          userTurnId: 'u-hold-only',
          text: '等一下看还有没有补充',
          timestamp: '2026-12-07T17:00:00.000Z',
        },
      ],
      { holdMs: 1800 }
    );
    expect(first).toEqual({ action: 'holding', holdMs: 1800 });

    await vi.advanceTimersByTimeAsync(1700);
    expect(dispatched).toEqual([]);

    const rescan = await runtime.ingestPendingBatch(
      paSessionId,
      [
        {
          userTurnId: 'u-hold-only',
          text: '等一下看还有没有补充',
          timestamp: '2026-12-07T17:00:00.000Z',
        },
      ],
      { holdMs: 1800 }
    );
    expect(rescan).toEqual({ action: 'holding', holdMs: 1800 });

    await vi.advanceTimersByTimeAsync(150);
    await dispatchReady;
    expect(dispatched).toEqual(['u-hold-only']);

    runtime.dispose();
  });

  it('triggers 250k auto-fold when real AgentClient receives ACP usage_update omitting size', async () => {
    let latestUsage: { size: number; used: number } | undefined;
    const silentLogger: Logger = {
      debug: vi.fn(),
      trace: vi.fn(),
      info: vi.fn(),
      warn: vi.fn(),
      error: vi.fn(),
      success: vi.fn(),
      setLevel: vi.fn(),
      setDebug: vi.fn(),
      child: vi.fn(() => silentLogger),
      close: vi.fn(async () => undefined),
    };
    const client = new AgentClient({
      logger: silentLogger,
      sessionId: paSessionId,
      terminalManager: {} as never,
      onUpdateMessage: vi.fn(),
      onRequestPermission: vi.fn(),
      onContextWindowUsageUpdate: (usage) => {
        latestUsage = usage;
      },
    });

    const handleUsageUpdate = (
      client as unknown as { handleUsageUpdate: (update: unknown) => boolean }
    ).handleUsageUpdate.bind(client);

    expect(handleUsageUpdate({ sessionUpdate: 'usage_update', used: 250_000 })).toBe(true);
    expect(latestUsage).toEqual({ size: 0, used: 250_000 });

    const runtime = new PaRuntime({
      workspaceId,
      hostMachineId,
      lineStore: store,
      callbacks: {
        readSessionMeta: async () =>
          ({
            id: paSessionId,
            contextWindowUsage: latestUsage,
          }) as SessionMeta,
      },
    });
    const outcome = await runtime.finishRound({
      sessionId: paSessionId,
      cancelled: false,
      stopReason: 'end_turn',
    });
    expect(outcome.shouldAutoFold).toBe(true);

    expect(handleUsageUpdate({ sessionUpdate: 'usage_update', size: 200_000, used: 50_000 })).toBe(
      true
    );
    expect(latestUsage).toEqual({ size: 200_000, used: 50_000 });
    expect(handleUsageUpdate({ sessionUpdate: 'usage_update', used: 80_000 })).toBe(true);
    expect(latestUsage).toEqual({ size: 200_000, used: 80_000 });

    const outcome200k = await runtime.finishRound({
      sessionId: paSessionId,
      cancelled: false,
      stopReason: 'end_turn',
    });
    expect(outcome200k.shouldAutoFold).toBe(true);

    let docUsage: { size: number; used: number } | undefined = { size: 200_000, used: 80_000 };
    const syncToDocMeta = (usage: { size: number; used: number; resetSize?: boolean }) => {
      const resolvedSize =
        usage.size > 0
          ? usage.size
          : usage.resetSize
            ? 0
            : docUsage && docUsage.size > 0
              ? docUsage.size
              : usage.size;
      docUsage = { size: resolvedSize, used: usage.used };
      latestUsage = docUsage;
    };
    (
      client as unknown as {
        options: {
          onContextWindowUsageUpdate?: (u: {
            size: number;
            used: number;
            resetSize?: boolean;
          }) => void;
        };
      }
    ).options.onContextWindowUsageUpdate = syncToDocMeta;
    const applyConfigOptionsState = (
      client as unknown as {
        applyConfigOptionsState: (options: unknown[], replace: boolean) => void;
      }
    ).applyConfigOptionsState.bind(client);

    applyConfigOptionsState(
      [
        {
          id: 'model',
          name: 'Model',
          category: 'model',
          type: 'select',
          currentValue: 'model-200k',
          options: [
            { value: 'model-200k', name: 'Model 200k' },
            { value: 'model-1m', name: 'Model 1M' },
          ],
        },
      ],
      true
    );
    expect(handleUsageUpdate({ sessionUpdate: 'usage_update', size: 200_000, used: 50_000 })).toBe(
      true
    );
    expect(docUsage).toEqual({ size: 200_000, used: 50_000 });

    applyConfigOptionsState(
      [
        {
          id: 'model',
          name: 'Model',
          category: 'model',
          type: 'select',
          currentValue: 'model-1m',
          options: [
            { value: 'model-200k', name: 'Model 200k' },
            { value: 'model-1m', name: 'Model 1M' },
          ],
        },
      ],
      true
    );
    expect(handleUsageUpdate({ sessionUpdate: 'usage_update', used: 80_000 })).toBe(true);
    expect(docUsage).toEqual({ size: 0, used: 80_000 });
    expect(
      (
        await runtime.finishRound({
          sessionId: paSessionId,
          cancelled: false,
          stopReason: 'end_turn',
        })
      ).shouldAutoFold
    ).toBe(false);

    expect(handleUsageUpdate({ sessionUpdate: 'usage_update', used: 250_000 })).toBe(true);
    expect(
      (
        await runtime.finishRound({
          sessionId: paSessionId,
          cancelled: false,
          stopReason: 'end_turn',
        })
      ).shouldAutoFold
    ).toBe(true);

    runtime.dispose();
  });

  it('treats unknown-origin legacy unread items as solo batch boundaries when history turn is unavailable', async () => {
    await store.writeUnreadQueue(workspaceId, [
      {
        id: 'u-unavail-h1',
        userTurnId: 'u-unavail-h1',
        userId: 'user',
        timestamp: '2026-12-07T18:00:01.000Z',
        text: '人类首句',
        offset: 0,
      },
      {
        id: 'u-unavail-w',
        userTurnId: 'u-unavail-w',
        userId: 'user',
        timestamp: '2026-12-07T18:00:02.000Z',
        text: '普通外部检查内容',
        offset: 0,
      },
      {
        id: 'u-unavail-h2',
        userTurnId: 'u-unavail-h2',
        userId: 'user',
        timestamp: '2026-12-07T18:00:03.000Z',
        text: '人类次句',
        offset: 0,
      },
    ]);
    const partialRuntime = new PaRuntime({
      workspaceId,
      hostMachineId,
      lineStore: store,
      callbacks: {
        readSessionHistory: async () => [
          {
            id: 'u-unavail-h1',
            role: 'user',
            timestamp: '2026-12-07T18:00:01.000Z',
            fileDiff: [],
            author: { v: 1, kind: 'human', userId: 'me' },
            items: [{ type: 'text', text: '人类首句' }],
          },
          {
            id: 'u-unavail-h2',
            role: 'user',
            timestamp: '2026-12-07T18:00:03.000Z',
            fileDiff: [],
            author: { v: 1, kind: 'human', userId: 'me' },
            items: [{ type: 'text', text: '人类次句' }],
          },
        ],
      },
    });
    const partialDrain1 = await partialRuntime.finishRound({
      sessionId: paSessionId,
      cancelled: false,
      stopReason: 'end_turn',
    });
    expect(partialDrain1.flushedUnreadCount).toBe(1);
    expect(partialDrain1.representativeTurnId).toBe('u-unavail-h1');
    const partialDrain2 = await partialRuntime.finishRound({
      sessionId: paSessionId,
      cancelled: false,
      stopReason: 'end_turn',
    });
    expect(partialDrain2.flushedUnreadCount).toBe(1);
    expect(partialDrain2.representativeTurnId).toBe('u-unavail-w');
    const partialDrain3 = await partialRuntime.finishRound({
      sessionId: paSessionId,
      cancelled: false,
      stopReason: 'end_turn',
    });
    expect(partialDrain3.flushedUnreadCount).toBe(1);
    expect(partialDrain3.representativeTurnId).toBe('u-unavail-h2');
    partialRuntime.dispose();
  });
});
