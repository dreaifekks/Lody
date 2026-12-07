import { describe, expect, it } from 'vitest';
import { Loro } from 'loro-crdt';
import { Mirror, schema } from 'loro-mirror';
import {
  HEBI8_PA_DEFAULT_HOLD_MS,
  HEBI8_PA_MAX_HOLD_MS,
  HEBI8_PA_TITLE,
  applyNotificationOnHistory,
  buildPendingUserHistoryEntry,
  deriveDeterministicPaSessionId,
  extractPaSaysFromHistoryItems,
  extractPaVisibleAssistantText,
  getWorkspaceHebi8PaSetting,
  isEligiblePaHostMachine,
  isPaFoldTurnId,
  isPaSession,
  normalizeWorkspaceHebi8PaSetting,
  paFoldRolloverTurn,
  parseWorkspaceFlockKey,
  readPaFoldRolloverNotice,
  readWorkspaceFlockRowsFromFlock,
  writeWorkspaceHebi8PaSettingToFlock,
  type AcpSessionNotification,
  type MachineId,
  type MachineMeta,
  type MessageContent,
  type SessionHistoryInput,
  type SessionId,
  type WorkspaceFlockKey,
  type WorkspaceFlockWritableFlock,
  type WorkspaceHebi8PaSetting,
} from '../src';
import { applyHistoryAction } from '../src/session-data/history-actions';
import { createSessionMirror } from '../src/session-mirror';

class FakeWorkspaceFlock implements WorkspaceFlockWritableFlock {
  readonly rows = new Map<string, { key: WorkspaceFlockKey; value: unknown }>();
  commits = 0;

  scan(options?: { prefix?: readonly unknown[] }) {
    return [...this.rows.values()].filter(
      ({ key }) => options?.prefix?.every((part, index) => key[index] === part) ?? true
    );
  }

  set(key: WorkspaceFlockKey, value: unknown): void {
    this.rows.set(JSON.stringify(key), { key: [...key] as WorkspaceFlockKey, value });
  }

  delete(key: WorkspaceFlockKey): void {
    this.rows.delete(JSON.stringify(key));
  }

  commit(): void {
    this.commits += 1;
  }
}

describe('Hebi8 PA shared contracts & cross-client backward compatibility', () => {
  it('normalizes WorkspaceHebi8PaSetting and round-trips through WorkspaceFlock', () => {
    const flock = new FakeWorkspaceFlock();

    const setting: WorkspaceHebi8PaSetting = {
      v: 1,
      paSessionId: 'sess-pa-1' as SessionId,
      hostMachineId: 'mac-dev' as MachineId,
      legacyBoardsMode: 'readonly',
      holdMs: HEBI8_PA_DEFAULT_HOLD_MS,
    };

    writeWorkspaceHebi8PaSettingToFlock(flock, setting);
    const rows = readWorkspaceFlockRowsFromFlock(flock);
    expect(getWorkspaceHebi8PaSetting(rows)).toEqual(setting);

    expect(
      normalizeWorkspaceHebi8PaSetting({
        v: 1,
        paSessionId: 'sess-pa-1',
        hostMachineId: 'mac-dev',
        holdMs: 99_999,
      })
    ).toEqual({
      v: 1,
      paSessionId: 'sess-pa-1',
      hostMachineId: 'mac-dev',
      legacyBoardsMode: 'readonly',
      holdMs: HEBI8_PA_MAX_HOLD_MS,
    });

    expect(parseWorkspaceFlockKey('setting:futureFeatureX')).toBeUndefined();
    expect(isPaSession({ id: 'sess-pa-1' as SessionId }, setting)).toBe(true);
    expect(isPaSession({ id: 'sess-other' as SessionId }, setting)).toBe(false);
  });

  it('rejects --no-agent Hub-only machines even with protocolCapabilities and derives deterministic RFC UUIDs', () => {
    const pureHub = {
      id: 'mac-hetz' as MachineId,
      lanHubRole: { hosting: true },
      lanAgents: [],
      protocolCapabilities: { lanFiles: true },
    } as unknown as MachineMeta;
    expect(isEligiblePaHostMachine(pureHub, 0)).toBe(false);
    expect(isEligiblePaHostMachine(pureHub)).toBe(false);
    expect(isEligiblePaHostMachine(pureHub, 3)).toBe(false);

    const pureHubNoLanAgentsField = {
      id: 'mac-hetz-legacy' as MachineId,
      lanHubRole: { hosting: true },
    } as unknown as MachineMeta;
    expect(isEligiblePaHostMachine(pureHubNoLanAgentsField, 2)).toBe(false);
    expect(isEligiblePaHostMachine(pureHubNoLanAgentsField)).toBe(false);

    const zeroConfigNonHub = {
      id: 'mac-empty' as MachineId,
      lanHubRole: { hosting: false },
      lanAgents: [],
    } as unknown as MachineMeta;
    expect(isEligiblePaHostMachine(zeroConfigNonHub, 0)).toBe(false);

    const agentHost = {
      id: 'mac-dev' as MachineId,
      lanHubRole: { hosting: false },
      lanAgents: [{ id: 'agy', name: 'Antigravity', status: 'ready' }],
    } as unknown as MachineMeta;
    expect(isEligiblePaHostMachine(agentHost, 2)).toBe(true);

    const hybridHost = {
      id: 'mac-hybrid' as MachineId,
      lanHubRole: { hosting: true },
      lanAgents: [{ id: 'codex', name: 'Codex', status: 'ready' }],
    } as unknown as MachineMeta;
    expect(isEligiblePaHostMachine(hybridHost, 1)).toBe(true);

    const uuidRe = /^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
    const idA1 = deriveDeterministicPaSessionId('ws-alpha');
    const idA2 = deriveDeterministicPaSessionId('ws-alpha');
    const idB = deriveDeterministicPaSessionId('ws-beta');
    expect(idA1).toMatch(uuidRe);
    expect(idA1).toBe(idA2);
    expect(idA1).not.toBe(idB);
  });

  it('deduplicates provisional in_progress lody_pa_say and updates it in place on pa-say-meta', () => {
    const initialHistory: SessionHistoryInput[] = [
      {
        id: 'u-1',
        role: 'user',
        timestamp: '2026-12-07T10:00:00.000Z',
        status: 'processing',
        inputConfig: { _lodyDeliveryKind: 'steer', prompt: 'hello' },
        items: [{ type: 'text', text: 'hello' }],
        fileDiff: [],
      },
    ];
    const inProgressHistory = applyNotificationOnHistory(initialHistory, [
      {
        sessionId: 'sess-pa-1',
        update: {
          sessionUpdate: 'tool_call',
          toolCallId: 'tc-live-1',
          title: 'lody_pa_say',
          status: 'in_progress',
          rawInput: { parts: ['只出现一次的气泡'] },
        },
      },
    ] as unknown as AcpSessionNotification[]);

    const assistantEntry = inProgressHistory.find((e) => e.role === 'assistant')!;
    const stamped = applyHistoryAction(inProgressHistory, {
      kind: 'pa-say-meta',
      turnId: assistantEntry.id,
      paSay: { spokeId: 'say_deadbeef', parts: ['只出现一次的气泡'] },
    });
    expect(stamped.matched).toBe(true);
    const updatedAssistant = stamped.turns.find((e) => e.id === assistantEntry.id)!;
    const toolCalls = (updatedAssistant.items ?? []).filter((item) => item.type === 'tool_call');
    expect(toolCalls).toHaveLength(1);
    const says = extractPaSaysFromHistoryItems(updatedAssistant.items as MessageContent[]);
    expect(says).toHaveLength(1);
    expect(says[0]?.spokeId).toBe('say_deadbeef');

    const withDuplicateSynthetic: MessageContent[] = [
      ...(updatedAssistant.items as MessageContent[]),
      {
        type: 'tool_call',
        toolCallId: 'pa_say_say_deadbeef',
        toolName: 'lody_pa_say',
        title: 'lody_pa_say',
        status: 'completed',
        _meta: { lody: { paSay: { spokeId: 'say_deadbeef', parts: ['只出现一次的气泡'] } } },
      },
    ];
    expect(extractPaSaysFromHistoryItems(withDuplicateSynthetic)).toHaveLength(1);

    const restored = applyHistoryAction(stamped.turns, {
      kind: 'user-status',
      turnId: 'u-1',
      status: 'pending',
      clearDeliveredSteer: true,
    });
    const u1 = restored.turns.find((e) => e.id === 'u-1')!;
    expect(u1.status).toBe('pending');
    expect(u1.inputConfig?._lodyDeliveryKind).toBeUndefined();
  });

  it('preserves _meta.lody.paSay in history-apply and extracts visible text with 0-say fallback', () => {
    const sayPayload = {
      spokeId: 'say_12ab34cd',
      parts: ['第一句气泡', '第二句气泡'],
      replyTo: 'u-1',
      react: '👍',
    };
    const sayMeta = { lody: { paSay: sayPayload } };
    const initialHistory: SessionHistoryInput[] = [
      {
        id: 'u-1',
        role: 'user',
        timestamp: '2026-12-07T10:00:00.000Z',
        items: [{ type: 'text', text: '帮我看下状态' }],
        fileDiff: [],
      },
    ];
    const notifications = [
      {
        sessionId: 'sess-pa-1',
        update: {
          sessionUpdate: 'agent_thought_chunk',
          content: { type: 'text', text: 'internal reasoning' },
        },
      },
      {
        sessionId: 'sess-pa-1',
        update: {
          sessionUpdate: 'agent_message_chunk',
          content: { type: 'text', text: 'scratch non-say text' },
        },
      },
      {
        sessionId: 'sess-pa-1',
        update: {
          sessionUpdate: 'tool_call',
          toolCallId: 'tc-1',
          title: 'lody_pa_say',
          status: 'in_progress',
          rawInput: { parts: ['第一句气泡', '第二句气泡'], replyTo: 'u-1', react: '👍' },
        },
      },
      {
        sessionId: 'sess-pa-1',
        update: {
          sessionUpdate: 'tool_call_update',
          toolCallId: 'tc-1',
          status: 'completed',
          content: [
            {
              type: 'content',
              content: {
                type: 'text',
                text: JSON.stringify({ ok: true, spokeId: 'say_12ab34cd', paSay: sayPayload }),
              },
            },
          ],
        },
      },
    ] as unknown as AcpSessionNotification[];

    const updated = applyNotificationOnHistory(initialHistory, notifications);
    const assistant = updated.find((e) => e.role === 'assistant');
    expect(assistant).toBeDefined();
    const items = (assistant?.items ?? []) as MessageContent[];
    const toolItem = items.find((i) => i.type === 'tool_call');
    expect(toolItem && toolItem.type === 'tool_call' ? toolItem._meta : undefined).toEqual(sayMeta);

    const extracted = extractPaSaysFromHistoryItems(items);
    expect(extracted).toHaveLength(1);
    expect(extracted[0]?.spokeId).toBe('say_12ab34cd');
    expect(extracted[0]?.parts).toEqual(['第一句气泡', '第二句气泡']);
    expect(extracted[0]?.react).toBe('👍');

    expect(extractPaVisibleAssistantText(items)).toBe('第一句气泡\n\n第二句气泡');

    expect(
      extractPaVisibleAssistantText([
        { type: 'thought', text: 'secret thought' },
        { type: 'text', text: '普通直出回复' },
      ])
    ).toBe('普通直出回复');
  });

  it('builds and parses pa_fold_rollover system notice cleanly', () => {
    const turn = paFoldRolloverTurn(
      'run-1',
      {
        kind: 'pa_fold_rollover',
        trigger: 'manual',
        status: 'done',
        nodeId: 'seg_a1b2c3d4',
        usedBefore: 146_000,
        usedAfter: 11_000,
      },
      '2026-12-07T10:00:00.000Z'
    );
    expect(isPaFoldTurnId(turn.id)).toBe(true);
    const parsed = readPaFoldRolloverNotice(turn);
    expect(parsed).toEqual({
      kind: 'pa_fold_rollover',
      trigger: 'manual',
      status: 'done',
      nodeId: 'seg_a1b2c3d4',
      usedBefore: 146_000,
      usedAfter: 11_000,
    });
  });

  it('allows an older client without paDelivery/paReplyTo schema to open and write a PA SessionDocument', () => {
    const paSessionId = 'sess-pa-compat' as SessionId;

    const writerDoc = new Loro();
    writerDoc.setPeerId('1');
    const writerMirror = createSessionMirror({
      doc: writerDoc,
      initialState: { session: { id: paSessionId }, history: [] },
    });

    const userEntry = buildPendingUserHistoryEntry({
      userId: 'user-1',
      inputBlocks: [{ type: 'text', text: '连打消息' }],
      timestamp: '2026-12-07T10:00:00.000Z',
      paDelivery: 'holding',
      paReplyTo: {
        targetId: 'say_11223344',
        from: 'pa',
        quote: '上次的回复内容',
      },
    });
    expect(userEntry).not.toBeNull();

    const dividerEntry = paFoldRolloverTurn(
      'run-compat',
      {
        kind: 'pa_fold_rollover',
        trigger: 'manual',
        status: 'done',
        nodeId: 'seg_12345678',
        usedBefore: 146_000,
        usedAfter: 11_000,
      },
      '2026-12-07T10:00:01.000Z'
    );

    writerMirror.setState((state) => ({
      ...state,
      session: { id: paSessionId },
      history: [
        { id: 'u-1', ...userEntry! },
        dividerEntry,
      ] as typeof state.history,
    }));
    const snapshot = writerDoc.export({ mode: 'snapshot' });
    writerMirror.dispose();

    const legacyHistorySchema = schema.LoroMap({
      id: schema.String(),
      role: schema.String(),
      timestamp: schema.String(),
      items: schema.LoroList(schema.Any({ defaultLoroText: false })),
      fileDiff: schema.LoroList(schema.Any({ defaultLoroText: false })),
    });
    const legacyDocSchema = schema({
      session: schema.LoroMap({ id: schema.String() }),
      history: schema.LoroList(legacyHistorySchema, (e) => e.id),
    });

    const legacyDoc = new Loro();
    legacyDoc.setPeerId('2');
    legacyDoc.import(snapshot);
    const legacyMirror = new Mirror({
      doc: legacyDoc,
      schema: legacyDocSchema,
      inferOptions: { defaultLoroText: false },
      ignoreUnknownProperties: true,
      validateUpdates: false,
    });

    expect(() => {
      legacyMirror.setState((state) => ({
        ...state,
        history: [
          ...state.history,
          {
            id: 'u-legacy',
            role: 'user',
            timestamp: '2026-12-07T10:01:00.000Z',
            items: [{ type: 'text', text: `from legacy iOS to ${HEBI8_PA_TITLE}` }],
            fileDiff: [],
          },
        ],
      }));
    }).not.toThrow();

    const state = legacyMirror.getState();
    expect(state.history.map((e) => e.id)).toEqual(['u-1', dividerEntry.id, 'u-legacy']);
    legacyMirror.dispose();
  });
});
