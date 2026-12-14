import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  estimateTokenCount,
  type SessionHistoryInput,
  type SessionId,
  type MachineId,
} from '@lody/shared';
import { PaLineStore } from '@/lib/pa-line-store';
import {
  PA_FOLD_OPENING_MAX_TOKENS,
  PA_LINE_EXPAND_MAX_BYTES,
  PA_NETWORK_DELTA_MAX_TOKENS,
  buildPaFallbackSegmentSummary,
  buildPaFoldOpening,
  buildPaNetworkDelta,
  expandPaLineNode,
  extractRecentPaContext,
} from './pa-fold-opening';

describe('PA fold opening, network_delta watermark, and <=32KiB node expand', () => {
  let tmpDir: string;
  let store: PaLineStore;
  const ws = 'ws_pa_opening';
  const paSessionId = 'sess-pa-main' as SessionId;

  beforeEach(async () => {
    tmpDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'lody-pa-open-'));
    store = new PaLineStore(() => tmpDir);
  });

  afterEach(async () => {
    await fs.promises.rm(tmpDir, { recursive: true, force: true });
  });

  it('builds 6-section opening strictly <= 14,000 tokens and prioritizes lody_pa_say text', async () => {
    for (let i = 1; i <= 6; i++) {
      await store.appendSegment(ws, {
        title: `Segment ${i}`,
        tags: ['work'],
        coversFrom: `2026-12-0${i}T08:00:00.000Z`,
        coversTo: `2026-12-0${i}T09:00:00.000Z`,
        summary: `Detailed notes ${i}: ${'alpha beta gamma '.repeat(400)}`,
        summaryQuality: 'written',
        outcome: 'rolled',
        turnRange: { startTurnId: `u${i}`, endTurnId: `a${i}`, turnCount: 4 },
      });
    }
    const tree = await store.readTree(ws);
    await store.setPinned(ws, tree.nodes[0]!.meta.id, true);
    const pinnedTree = await store.readTree(ws);

    const history: SessionHistoryInput[] = [
      {
        id: 'u1',
        role: 'user',
        timestamp: '2026-12-07T09:00:00.000Z',
        fileDiff: [],
        items: [{ type: 'text', text: '帮我查一下 devNuc' }],
      },
      {
        id: 'a1',
        role: 'assistant',
        userTurnId: 'u1',
        timestamp: '2026-12-07T09:00:05.000Z',
        fileDiff: [],
        items: [
          { type: 'thought', text: 'SECRET_THOUGHT_NOISE_NEVER_IN_OPENING' },
          { type: 'text', text: 'RAW_SCRATCH_TEXT_IGNORED' },
          {
            type: 'tool_call',
            toolCallId: 'tc-1',
            title: 'lody_pa_say',
            status: 'completed',
            _meta: {
              lody: {
                paSay: {
                  spokeId: 'say_aabbccdd',
                  parts: ['devNuc 一切正常，测试已通过。'],
                },
              },
            },
          },
        ],
      },
    ];

    const { recentUserMessages, recentExchanges } = extractRecentPaContext(history);
    expect(recentUserMessages).toHaveLength(1);
    expect(recentExchanges).toHaveLength(1);
    expect(recentExchanges[0]?.assistantText).toBe('devNuc 一切正常，测试已通过。');
    expect(recentExchanges[0]?.assistantText).not.toContain('SECRET_THOUGHT_NOISE');

    const opening = buildPaFoldOpening({
      paSessionId,
      tree: pinnedTree,
      recentUserMessages,
      recentExchanges,
      nowIso: '2026-12-07T10:00:00.000Z',
    });
    expect(estimateTokenCount(opening)).toBeLessThanOrEqual(PA_FOLD_OPENING_MAX_TOKENS);
    expect(opening).toContain('lody_pa_say');
    expect(opening).toContain('1–3 sentence');
    expect(opening).toContain('mid-round');
    expect(opening).toContain('lody_pa_read');
    expect(opening).toContain('lody_pa_line_expand');
    expect(opening).toContain('devNuc 一切正常，测试已通过。');
    expect(opening).not.toContain('SECRET_THOUGHT_NOISE');
  });

  it('reserves live handles and factual signatures ahead of recent data within the opening budget', async () => {
    const nowIso = '2026-12-07T10:00:00.000Z';
    const now = Date.parse(nowIso);
    const waits = Array.from({ length: 9 }, (_, i) => ({
      waitId: `00000000-0000-4000-8000-00000000000${i}`,
      key: `slot-${i}`,
      state: i === 0 ? 'checking' : 'waiting',
      reason: 'Observe job',
      registeredAt: now - 60_000,
    }));
    const session = {
      id: 'peer' as SessionId,
      machineId: 'mini',
      status: 'running',
      title: 'Active peer',
      updatedAtMs: 1,
    };
    const tree = await store.readTree(ws);
    const input = {
      tree,
      paSessionId,
      nowIso,
      recentExchanges: [],
      recentUserMessages: [{ turnId: 'u', timestamp: nowIso, text: 'History '.repeat(4000) }],
    };
    const opening = buildPaFoldOpening({
      ...input,
      workingSet: {
        waits: [...waits, { waitId: 'past', state: 'superseded', registeredAt: now }],
        operations: [
          {
            operationId: 'current-op',
            kind: 'session_chat',
            status: 'active',
            sessionIds: ['target-1'],
          },
        ],
        sessions: [
          session,
          { ...session, id: paSessionId, title: 'Excluded self' },
          {
            ...session,
            id: 'tab' as SessionId,
            parentSessionId: session.id,
            title: 'Excluded tab',
          },
          { ...session, id: 'archived' as SessionId, isArchived: true, title: 'Excluded archived' },
          { ...session, id: 'old' as SessionId, status: 'idle', title: 'Excluded quiet' },
          {
            ...session,
            id: 'recent' as SessionId,
            status: 'idle',
            updatedAtMs: now,
            title: 'Recent peer',
          },
        ],
      },
    });
    const card = opening.slice(opening.indexOf('### Active Working Set'));
    for (const wait of waits) expect(card).toContain(`waitId=${wait.waitId} ${wait.state}`);
    expect(card).toContain(
      'key="slot-0" registeredAt=2026-12-07T09:59:00.000Z reason="Observe job"'
    );
    expect(card).toContain('waitId=past superseded');
    expect(card).toContain('operationId=current-op session_chat active sessionIds=target-1');
    expect(card).toContain('sessionId=peer running machine=mini');
    expect(card).toContain('Recent peer');
    expect(card).not.toContain('Excluded');
    for (const name of [
      'pa_say',
      'pa_read',
      'pa_line_expand',
      'pa_line_pin',
      'session_create_options',
      'session_create',
      'session_chat',
      'session_history',
      'session_status_many',
      'automation',
      'catalog',
    ]) {
      expect(card).toContain(`lody_${name}({`);
    }
    expect(card).toContain(
      'call_mcp_tool Arguments accepts raw tool parameters without wrapper toolSummary'
    );
    expect(estimateTokenCount(card)).toBeLessThanOrEqual(900);
    expect(estimateTokenCount(opening)).toBeLessThanOrEqual(PA_FOLD_OPENING_MAX_TOKENS);

    const large = buildPaFoldOpening({
      ...input,
      workingSet: {
        waits: waits.map((wait) => ({ ...wait, reason: 'Large reason '.repeat(200) })),
        sessions: Array.from({ length: 1500 }, (_, i) => ({
          ...session,
          id: `session-${i}` as SessionId,
        })),
      },
    });
    expect(estimateTokenCount(large)).toBeLessThanOrEqual(PA_FOLD_OPENING_MAX_TOKENS);
    for (const wait of waits) expect(large).toContain(wait.waitId);
    expect(large).toContain('lody_catalog({');
  });

  it('generates <= 4,000 token <network_delta> only for updated non-PA top-level sessions', () => {
    const empty = buildPaNetworkDelta({
      paSessionId,
      watermarkMs: 1_000,
      sessions: [
        { id: paSessionId, title: 'Hebi8', updatedAtMs: 5_000 },
        {
          id: 'child-1' as SessionId,
          title: 'Child tab',
          parentSessionId: 'top-1' as SessionId,
          updatedAtMs: 5_000,
        },
        { id: 'old-1' as SessionId, title: 'Old task', updatedAtMs: 900 },
      ],
    });
    expect(empty.xml).toBeNull();
    expect(empty.nextWatermarkMs).toBe(1_000);

    const manySessions = Array.from({ length: 300 }, (_, i) => ({
      id: `sess-${String(i).padStart(3, '0')}` as SessionId,
      title: `Task ${i} ${'long-description-'.repeat(8)}`,
      machineId: 'mac-dev' as MachineId,
      projectLabel: 'lody',
      status: 'idle',
      updatedAtMs: 2_000 + i * 10,
    }));
    const page1 = buildPaNetworkDelta({
      paSessionId,
      watermarkMs: 1_000,
      sessions: manySessions,
    });
    expect(page1.xml).not.toBeNull();
    expect(estimateTokenCount(page1.xml!)).toBeLessThanOrEqual(PA_NETWORK_DELTA_MAX_TOKENS);
    expect(page1.changedSessionIds.length).toBeGreaterThan(0);
    expect(page1.changedSessionIds.length).toBeLessThan(300);
    expect(page1.omittedCount).toBe(300 - page1.changedSessionIds.length);
    const lastPage1Index = page1.changedSessionIds.length - 1;
    expect(page1.nextWatermarkMs).toBe(2_000 + lastPage1Index * 10);
    expect(page1.nextWatermarkSessionId).toBe(page1.changedSessionIds[lastPage1Index]);

    const page2 = buildPaNetworkDelta({
      paSessionId,
      watermarkMs: page1.nextWatermarkMs,
      watermarkSessionId: page1.nextWatermarkSessionId,
      sessions: manySessions,
    });
    expect(page2.xml).not.toBeNull();
    expect(page2.changedSessionIds[0]).toBe(
      `sess-${String(page1.changedSessionIds.length).padStart(3, '0')}`
    );
    expect(page2.changedSessionIds.some((id) => page1.changedSessionIds.includes(id))).toBe(false);
  });

  it('paginates expandPaLineNode strictly <= 32 KiB UTF-8 with charOffset continuation', async () => {
    const seg = await store.appendSegment(ws, {
      title: 'Huge segment',
      tags: ['test'],
      coversFrom: '2026-12-07T08:00:00.000Z',
      coversTo: '2026-12-07T09:00:00.000Z',
      summary: 'Summary text',
      summaryQuality: 'written',
      outcome: 'rolled',
      turnRange: { startTurnId: 'u_big', endTurnId: 'u_big', turnCount: 1 },
    });
    const tree = await store.readTree(ws);
    const hugeText = '你好世界'.repeat(12_000);
    const history: SessionHistoryInput[] = [
      {
        id: 'u_big',
        role: 'user',
        timestamp: '2026-12-07T08:30:00.000Z',
        fileDiff: [],
        items: [{ type: 'text', text: hugeText }],
      },
    ];
    const reader = {
      readHistoryCount: async () => history.length,
      readHistoryDirectory: async (offset: number, limit: number) =>
        history.slice(offset, offset + limit).map((entry) => ({
          state: 'ready',
          turnId: entry.id,
          scalars: { id: entry.id, role: entry.role, userTurnId: entry.userTurnId },
        })),
      readTurn: async (id: string) => {
        const found = history.find((e) => e.id === id);
        return found ? { state: 'ready', turn: found } : { state: 'missing' };
      },
    };

    const page1 = await expandPaLineNode({
      paSessionId,
      tree,
      nodeId: seg.meta.id,
      offset: 0,
      limit: 10,
      readHistory: async () => reader,
    });
    expect(Buffer.byteLength(JSON.stringify(page1), 'utf8')).toBeLessThanOrEqual(
      PA_LINE_EXPAND_MAX_BYTES
    );
    expect(page1.hasMore).toBe(true);
    expect(page1.nextCharOffset).toBeGreaterThan(0);

    const page2 = await expandPaLineNode({
      paSessionId,
      tree,
      nodeId: seg.meta.id,
      offset: 0,
      limit: 10,
      charOffset: page1.nextCharOffset,
      readHistory: async () => reader,
    });
    expect(Buffer.byteLength(JSON.stringify(page2), 'utf8')).toBeLessThanOrEqual(
      PA_LINE_EXPAND_MAX_BYTES
    );
    expect(page2.turns?.[0]?.charOffset).toBe(page1.nextCharOffset);
  });

  it('excludes unattributed _lodyAutomation wakes from recentUserMessages and fallback summaries while keeping explicit human pasted text', () => {
    const history: SessionHistoryInput[] = [
      {
        id: 'u-auto-no-author',
        role: 'user',
        timestamp: '2026-12-07T09:00:00.000Z',
        fileDiff: [],
        inputConfig: { _lodyAutomation: { ruleId: 'ext-check-1' } },
        items: [{ type: 'text', text: '普通巡检文本没有特殊前缀' }],
      },
      {
        id: 'u-human-pasted-sched',
        role: 'user',
        timestamp: '2026-12-07T09:01:00.000Z',
        fileDiff: [],
        author: { v: 1, kind: 'human', userId: 'me' },
        items: [{ type: 'text', text: 'Scheduled task: backup failed — 帮我看一下' }],
      },
      {
        id: 'pa-react-hidden',
        role: 'user',
        timestamp: '2026-12-07T09:02:00.000Z',
        fileDiff: [],
        items: [{ type: 'text', text: '[Reaction] 👍' }],
      },
    ];
    const { recentUserMessages } = extractRecentPaContext(history);
    expect(recentUserMessages.map((m) => m.turnId)).toEqual(['u-human-pasted-sched']);

    const fallback = buildPaFallbackSegmentSummary(
      history,
      '2026-12-07T09:00:00.000Z',
      '2026-12-07T09:02:00.000Z',
      1
    );
    expect(fallback.title).toContain('Scheduled task: backup failed');
    expect(fallback.summary).not.toContain('普通巡检文本没有特殊前缀');
  });
});
