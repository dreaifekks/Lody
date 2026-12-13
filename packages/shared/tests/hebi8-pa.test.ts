import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { Loro } from 'loro-crdt';
import { Mirror, schema } from 'loro-mirror';
import {
  HEBI8_PA_DEFAULT_HOLD_MS,
  HEBI8_PA_DEFAULT_QUICK_REACTIONS,
  HEBI8_PA_MAX_HOLD_MS,
  HEBI8_PA_TITLE,
  PA_SAY_MAX_SPLIT_PARTS,
  PaSayPayloadSchema,
  WorkspaceHebi8PaSettingSchema,
  applyNotificationOnHistory,
  buildPendingUserHistoryEntry,
  classifyPaUserTurn,
  deriveDeterministicPaSessionId,
  doesProvisionalPaSayMatchAuthoritative,
  extractDelegationCardsFromToolCall,
  extractPaSaysFromHistoryItems,
  extractPaVisibleAssistantText,
  formatPaSettingForSchemaVersion,
  getWorkspaceHebi8PaSetting,
  isEligiblePaHostMachine,
  isPaFoldTurnId,
  isPaNativeAssistantItem,
  isPaSayToolCall,
  isPaSession,
  isPaSurfaceToolCall,
  matchPaToolCall,
  normalizeWorkspaceHebi8PaSetting,
  paFoldRolloverTurn,
  paSayPartTargetId,
  parsePaSayFromMeta,
  parseStreamingPaSayInput,
  parseWorkspaceFlockKey,
  readPaFoldRolloverNotice,
  readWorkspaceFlockRowsFromFlock,
  resolvePaSayTimelineItems,
  splitOversizedPaSayParts,
  splitTelegramTextByUtf16,
  stampPaSayOntoMeta,
  stripPaSayForV1Wire,
  TELEGRAM_REACTION_EMOJI_LIST,
  TELEGRAM_REACTION_EMOJI_SET,
  formatCanonicalTelegramMsgId,
  formatInvalidTelegramReactionError,
  formatPaOutboundTextForTelegram,
  formatPaStickerFallbackText,
  formatPaStickerPromptEnvelope,
  isValidTelegramReactionEmoji,
  LoroPaTelegramConfigureParamsSchema,
  maskTelegramBotToken,
  normalizePaSayWithStickerFallback,
  normalizeSessionTurnInputConfig,
  normalizeTelegramAllowedUserId,
  normalizeTelegramBotToken,
  normalizeTelegramReactionEmoji,
  parseCanonicalTelegramMsgId,
  queuedInputEvidence,
  redactTelegramBotToken,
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
    expect(getWorkspaceHebi8PaSetting(rows)).toEqual({
      ...setting,
      messageStyle: 'lody',
      displayName: HEBI8_PA_TITLE,
      avatar: '',
      quickReactions: [...HEBI8_PA_DEFAULT_QUICK_REACTIONS],
      reactionWakeMode: 'silent',
      attentionPromptScope: 'low_stimulus',
    });

    expect(
      normalizeWorkspaceHebi8PaSetting({
        v: 1,
        paSessionId: 'sess-pa-1',
        hostMachineId: 'mac-dev',
        holdMs: 99_999,
        messageStyle: 'telegram',
        displayName: '  小蛇助手  ',
        avatar: ' 🐍 ',
        quickReactions: ['🔥', '🔥', '  ', '✅'],
        reactionWakeMode: 'confirm_only',
        attentionPromptScope: 'blockers_only',
      })
    ).toEqual({
      v: 1,
      paSessionId: 'sess-pa-1',
      hostMachineId: 'mac-dev',
      legacyBoardsMode: 'readonly',
      holdMs: HEBI8_PA_MAX_HOLD_MS,
      messageStyle: 'telegram',
      displayName: '小蛇助手',
      avatar: '🐍',
      quickReactions: ['🔥', '✅'],
      reactionWakeMode: 'confirm_only',
      attentionPromptScope: 'blockers_only',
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
    expect(toolItem && toolItem.type === 'tool_call' ? toolItem._meta : undefined).toMatchObject(
      sayMeta
    );
    expect(
      toolItem && toolItem.type === 'tool_call'
        ? (toolItem._meta as { lody?: { paSay?: unknown; paSayTimestamp?: unknown } } | undefined)
            ?.lody?.paSay
        : undefined
    ).toEqual(sayPayload);
    expect(
      typeof (toolItem && toolItem.type === 'tool_call'
        ? (toolItem._meta as { lody?: { paSayTimestamp?: unknown } } | undefined)?.lody
            ?.paSayTimestamp
        : undefined)
    ).toBe('string');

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
      history: [{ id: 'u-1', ...userEntry! }, dividerEntry] as typeof state.history,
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

  it('recognizes Antigravity single-underscore MCP PA tools and never overwrites earlier bubbles across same-turn multi-say streaming flushes', () => {
    expect(isPaSayToolCall({ toolName: 'mcp_lody_lody_pa_say', title: 'Send reply' })).toBe(true);
    expect(matchPaToolCall({ toolName: 'mcp_lody_lody_pa_read', title: 'Read unread' })).toBe(
      'read'
    );
    expect(
      matchPaToolCall({ toolName: 'mcp_lody_lody_pa_line_expand', title: 'Expand fold' })
    ).toBe('lineExpand');
    expect(matchPaToolCall({ toolName: 'mcp_lody_lody_pa_line_pin', title: 'Pin node' })).toBe(
      'linePin'
    );
    expect(isPaSayToolCall({ toolName: 'mcp__lody__lody_pa_say', title: 'Send reply' })).toBe(true);
    expect(isPaSayToolCall({ toolName: 'lody:lody_pa_say', title: 'Send reply' })).toBe(true);
    expect(isPaSayToolCall({ toolName: 'lody/lody_pa_say', title: 'Send reply' })).toBe(true);
    expect(isPaSayToolCall({ toolName: 'lody_pa_say', title: 'Send reply' })).toBe(true);
    expect(isPaSayToolCall({ toolName: 'mcp_other_lody_pa_say', title: 'Send reply' })).toBe(false);

    const initial: SessionHistoryInput[] = [
      {
        id: 'u-1',
        role: 'user',
        timestamp: '2026-12-07T10:00:00.000Z',
        items: [{ type: 'text', text: '先回复我一句，再查下进度后回第二句' }],
        fileDiff: [],
      },
    ];
    const say1Payload = {
      spokeId: 'say_1111aaaa',
      parts: ['第一条气泡，先告诉你收到'],
      timestamp: '2026-12-07T10:00:02.000Z',
    };
    const afterSay1 = applyNotificationOnHistory(initial, [
      {
        sessionId: 'sess-pa-1',
        update: {
          sessionUpdate: 'tool_call',
          toolCallId: 'tc-agy-say-1',
          title: 'Send reply',
          status: 'in_progress',
          rawInput: { parts: ['第一条气泡，先告诉你收到'] },
          _meta: { lody: { toolName: 'mcp_lody_lody_pa_say' } },
        },
      },
      {
        sessionId: 'sess-pa-1',
        update: {
          sessionUpdate: 'tool_call_update',
          toolCallId: 'tc-agy-say-1',
          status: 'completed',
          content: [
            {
              type: 'content',
              content: {
                type: 'text',
                text: JSON.stringify({ ok: true, spokeId: 'say_1111aaaa', paSay: say1Payload }),
              },
            },
          ],
        },
      },
    ] as unknown as AcpSessionNotification[]);

    const assistantTurn = afterSay1.find((e) => e.role === 'assistant')!;
    const beforeStamp2Items = structuredClone(assistantTurn.items as MessageContent[]);
    const afterSay1Says = extractPaSaysFromHistoryItems(beforeStamp2Items);
    expect(afterSay1Says).toHaveLength(1);
    expect(afterSay1Says[0]).toEqual(say1Payload);

    const say2Payload = {
      spokeId: 'say_2222bbbb',
      parts: ['第二条气泡，进度核对完了'],
      timestamp: '2026-12-07T10:00:08.000Z',
    };
    const afterStamped2 = applyHistoryAction(afterSay1, {
      kind: 'pa-say-meta',
      turnId: assistantTurn.id,
      paSay: say2Payload,
    });
    expect(afterStamped2.matched).toBe(true);

    const staleStreamItems: MessageContent[] = [
      ...beforeStamp2Items,
      {
        type: 'tool_call',
        toolCallId: 'tc-agy-read-1',
        toolName: 'mcp_lody_lody_pa_read',
        title: 'Read unread',
        status: 'completed',
      },
    ];
    const afterReplaceFlush = applyHistoryAction(afterStamped2.turns, {
      kind: 'assistant-items',
      turnId: assistantTurn.id,
      mode: 'replace',
      items: staleStreamItems,
    });
    expect(afterReplaceFlush.matched).toBe(true);

    const survivingAssistant = afterReplaceFlush.turns.find((e) => e.id === assistantTurn.id)!;
    const survivingSays = extractPaSaysFromHistoryItems(
      survivingAssistant.items as MessageContent[]
    );
    expect(survivingSays.map((s) => s.spokeId)).toEqual(['say_1111aaaa', 'say_2222bbbb']);
    expect(survivingSays.map((s) => s.parts[0])).toEqual([
      '第一条气泡，先告诉你收到',
      '第二条气泡，进度核对完了',
    ]);
    expect(survivingSays.map((s) => s.timestamp)).toEqual([
      '2026-12-07T10:00:02.000Z',
      '2026-12-07T10:00:08.000Z',
    ]);

    const downgradedFlush = applyHistoryAction(afterReplaceFlush.turns, {
      kind: 'assistant-items',
      turnId: assistantTurn.id,
      mode: 'replace',
      items: [
        {
          type: 'tool_call',
          toolCallId: 'tc-agy-say-1',
          toolName: 'mcp_lody_lody_pa_say',
          title: 'Send reply',
          status: 'in_progress',
          rawInput: { parts: ['第一条气泡，先告诉你收到'] },
        },
      ],
    });
    const downgradedSays = extractPaSaysFromHistoryItems(
      downgradedFlush.turns.find((e) => e.id === assistantTurn.id)!.items as MessageContent[]
    );
    expect(downgradedSays.map((s) => s.spokeId)).toEqual(['say_1111aaaa', 'say_2222bbbb']);
  });

  it('persists and toggles user emoji reactions via pa-user-reaction history action', () => {
    const history: SessionHistoryInput[] = [
      {
        id: 'a-1',
        role: 'assistant',
        timestamp: '2026-12-07T10:00:05.000Z',
        items: [],
        fileDiff: [],
      },
    ];
    const added = applyHistoryAction(history, {
      kind: 'pa-user-reaction',
      turnId: 'a-1',
      targetId: 'say_1111aaaa',
      emoji: '👍',
      active: true,
    });
    expect(added.matched).toBe(true);
    expect(added.turns[0]?.paReactions).toEqual({ say_1111aaaa: ['👍'] });

    const dup = applyHistoryAction(added.turns, {
      kind: 'pa-user-reaction',
      turnId: 'a-1',
      targetId: 'say_1111aaaa',
      emoji: '👍',
      active: true,
    });
    expect(dup.turns[0]?.paReactions).toEqual({ say_1111aaaa: ['👍'] });

    const addedSecond = applyHistoryAction(dup.turns, {
      kind: 'pa-user-reaction',
      turnId: 'a-1',
      targetId: 'say_1111aaaa',
      emoji: '🎉',
      active: true,
    });
    expect(addedSecond.turns[0]?.paReactions).toEqual({ say_1111aaaa: ['👍', '🎉'] });

    const removedOne = applyHistoryAction(addedSecond.turns, {
      kind: 'pa-user-reaction',
      turnId: 'a-1',
      targetId: 'say_1111aaaa',
      emoji: '👍',
      active: false,
    });
    expect(removedOne.turns[0]?.paReactions).toEqual({ say_1111aaaa: ['🎉'] });

    const removedLast = applyHistoryAction(removedOne.turns, {
      kind: 'pa-user-reaction',
      turnId: 'a-1',
      targetId: 'say_1111aaaa',
      emoji: '🎉',
      active: false,
    });
    expect(removedLast.turns[0]?.paReactions).toBeUndefined();
  });

  it('preserves Antigravity lody_show_widget (stripping toolSummary) and lody_session_create cards in history', () => {
    const initial: SessionHistoryInput[] = [
      {
        id: 'u-surface',
        role: 'user',
        timestamp: '2026-12-07T11:00:00.000Z',
        items: [{ type: 'text', text: '把面板拉出来并开一个回归会话' }],
        fileDiff: [],
      },
    ];
    const applied = applyNotificationOnHistory(initial, [
      {
        sessionId: 'sess-pa-1',
        update: {
          sessionUpdate: 'tool_call',
          toolCallId: 'tc-widget-1',
          title: 'Show status widget',
          status: 'in_progress',
          rawInput: {
            title: 'Cluster Status',
            widget_code: '<div>All nodes healthy</div>',
            toolSummary: 'Show status widget',
          },
          _meta: { lody: { toolName: 'mcp_lody_lody_show_widget' } },
        },
      },
      {
        sessionId: 'sess-pa-1',
        update: {
          sessionUpdate: 'tool_call_update',
          toolCallId: 'tc-widget-1',
          status: 'completed',
        },
      },
      {
        sessionId: 'sess-pa-1',
        update: {
          sessionUpdate: 'tool_call',
          toolCallId: 'tc-create-1',
          title: 'Create regression session',
          status: 'in_progress',
          rawInput: {
            title: 'devNuc · PA Regression',
            toolSummary: 'Create regression session',
          },
          _meta: { lody: { toolName: 'mcp_lody_lody_session_create' } },
        },
      },
      {
        sessionId: 'sess-pa-1',
        update: {
          sessionUpdate: 'tool_call_update',
          toolCallId: 'tc-create-1',
          status: 'completed',
          rawOutput: {
            sessionId: 'sess-child-regression',
            title: 'devNuc · PA Regression',
            status: 'running',
          },
        },
      },
    ] as unknown as AcpSessionNotification[]);

    const assistantTurn = applied.find((entry) => entry.role === 'assistant')!;
    const toolCalls = (assistantTurn.items as MessageContent[]).filter(
      (item): item is Extract<MessageContent, { type: 'tool_call' }> => item.type === 'tool_call'
    );
    expect(toolCalls).toHaveLength(2);
    const widgetTool = toolCalls[0]!;
    expect(widgetTool.rawInput).toEqual({
      title: 'Cluster Status',
      widget_code: '<div>All nodes healthy</div>',
    });
    expect(isPaSurfaceToolCall(widgetTool)).toBe(true);
    expect(isPaNativeAssistantItem(widgetTool)).toBe(true);

    const createTool = toolCalls[1]!;
    expect(isPaNativeAssistantItem(createTool)).toBe(true);
    expect(extractDelegationCardsFromToolCall(createTool)).toEqual([
      {
        kind: 'create',
        sessionId: 'sess-child-regression',
        title: 'devNuc · PA Regression',
        status: 'running',
      },
    ]);
  });

  it('keeps _meta.lody.paSay strictly v1 5-field shape with sibling paSayTimestamp and tolerates future fields', () => {
    const history: SessionHistoryInput[] = [
      {
        id: 'a-v1-compat',
        role: 'assistant',
        timestamp: '2026-12-07T12:00:00.000Z',
        items: [],
        fileDiff: [],
      },
    ];
    const stamped = applyHistoryAction(history, {
      kind: 'pa-say-meta',
      turnId: 'a-v1-compat',
      paSay: {
        spokeId: 'say_a1b2c3d4',
        parts: ['兼容 0.119.0-lan.2 旧客户端'],
        timestamp: '2026-12-07T12:00:03.000Z',
      },
    });
    const toolItem = stamped.turns[0]!.items![0] as Extract<MessageContent, { type: 'tool_call' }>;
    const lodyMeta = (toolItem._meta as { lody: Record<string, unknown> }).lody;
    expect(Object.keys(lodyMeta.paSay as Record<string, unknown>).sort()).toEqual([
      'parts',
      'spokeId',
    ]);
    expect(lodyMeta.paSayTimestamp).toBe('2026-12-07T12:00:03.000Z');
    expect(parsePaSayFromMeta(toolItem._meta)).toEqual({
      spokeId: 'say_a1b2c3d4',
      parts: ['兼容 0.119.0-lan.2 旧客户端'],
      timestamp: '2026-12-07T12:00:03.000Z',
    });

    expect(
      parsePaSayFromMeta({
        lody: {
          paSay: {
            spokeId: 'say_11223344',
            parts: ['旧内嵌时间戳'],
            timestamp: '2026-12-07T12:00:04.000Z',
            futureV3Flag: true,
          },
        },
      })
    ).toEqual({
      spokeId: 'say_11223344',
      parts: ['旧内嵌时间戳'],
      timestamp: '2026-12-07T12:00:04.000Z',
    });

    expect(
      PaSayPayloadSchema.safeParse({
        spokeId: 'say_abcd1234',
        parts: ['ok'],
        futureField: 'v3',
      }).success
    ).toBe(true);
    expect(
      WorkspaceHebi8PaSettingSchema.safeParse({
        v: 1,
        paSessionId: 'sess-pa',
        hostMachineId: 'mac-a',
        legacyBoardsMode: 'readonly',
        holdMs: 1800,
        futureV3Option: 42,
      }).success
    ).toBe(true);

    const full = normalizeWorkspaceHebi8PaSetting({
      v: 1,
      paSessionId: 'sess-pa',
      hostMachineId: 'mac-a',
      legacyBoardsMode: 'readonly',
      holdMs: 1200,
      messageStyle: 'telegram',
      displayName: 'Hebi8',
      avatar: '🐍',
    })!;
    expect(Object.keys(formatPaSettingForSchemaVersion(full)).sort()).toEqual([
      'holdMs',
      'hostMachineId',
      'legacyBoardsMode',
      'paSessionId',
      'v',
    ]);
    expect(formatPaSettingForSchemaVersion(full, 2)).toEqual(full);
    expect(stripPaSayForV1Wire({ spokeId: 'say_11112222', parts: ['a'], timestamp: 't' })).toEqual({
      spokeId: 'say_11112222',
      parts: ['a'],
    });
    expect(paSayPartTargetId('say_a1b2c3d4', 0)).toBe('say_a1b2c3d4');
    expect(paSayPartTargetId('say_a1b2c3d4', 1)).toBe('say_a1b2c3d4:1');
  });

  it('merges synthetic pa_say_<8hex> with real provisional ACP calls 1-to-1 and ignores failed say calls', () => {
    const items: MessageContent[] = [
      {
        type: 'tool_call',
        toolCallId: 'pa_say_say_deadbeef',
        toolName: 'lody_pa_say',
        title: 'lody_pa_say',
        status: 'completed',
        _meta: {
          lody: {
            paSay: { spokeId: 'say_deadbeef', parts: ['重复同文确认'] },
            paSayTimestamp: '2026-12-07T12:01:00.000Z',
          },
        },
      },
      {
        type: 'tool_call',
        toolCallId: 'tc-real-1',
        toolName: 'mcp_lody_lody_pa_say',
        title: 'lody_pa_say',
        status: 'completed',
        rawInput: { parts: ['重复同文确认'] },
      },
      {
        type: 'tool_call',
        toolCallId: 'tc-real-2-in-progress',
        toolName: 'mcp_lody_lody_pa_say',
        title: 'lody_pa_say',
        status: 'in_progress',
        rawInput: { parts: ['重复同文确认'] },
      },
      {
        type: 'tool_call',
        toolCallId: 'tc-failed-say',
        toolName: 'mcp_lody_lody_pa_say',
        title: 'lody_pa_say',
        status: 'failed',
        rawInput: { parts: ['这条失败了绝不能渲染'] },
      },
    ];

    const timeline = resolvePaSayTimelineItems(items);
    expect(timeline).toHaveLength(2);
    expect(timeline[0]).toMatchObject({
      itemIndex: 0,
      say: {
        spokeId: 'say_deadbeef',
        parts: ['重复同文确认'],
        timestamp: '2026-12-07T12:01:00.000Z',
      },
    });
    expect(timeline[1]).toMatchObject({
      itemIndex: 2,
      toolCallId: 'tc-real-2-in-progress',
      say: { parts: ['重复同文确认'] },
    });
    expect(extractPaSaysFromHistoryItems(items).map((s) => s.parts[0])).toEqual([
      '重复同文确认',
      '重复同文确认',
    ]);

    const replaced = applyHistoryAction(
      [
        {
          id: 'a-merge',
          role: 'assistant',
          timestamp: '2026-12-07T12:01:00.000Z',
          items: [items[0]!],
          fileDiff: [],
        },
      ],
      {
        kind: 'assistant-items',
        turnId: 'a-merge',
        mode: 'replace',
        items: [items[1]!],
      }
    );
    const mergedItems = replaced.turns[0]!.items as MessageContent[];
    expect(mergedItems).toHaveLength(1);
    expect((mergedItems[0] as Extract<MessageContent, { type: 'tool_call' }>).toolCallId).toBe(
      'tc-real-1'
    );
    expect(extractPaSaysFromHistoryItems(mergedItems)).toEqual([
      {
        spokeId: 'say_deadbeef',
        parts: ['重复同文确认'],
        timestamp: '2026-12-07T12:01:00.000Z',
      },
    ]);
  });

  it('extracts operationId on delegation cards from rawOutput and rawInput', () => {
    const cards = extractDelegationCardsFromToolCall({
      type: 'tool_call',
      toolCallId: 'tc-chat-op',
      toolName: 'mcp_lody_lody_session_chat',
      title: 'Send to worker',
      status: 'failed',
      rawInput: {
        operationId: 'op-chat-failed-2',
        sessionId: 'sess-worker-1',
        prompt: 'rerun tests',
      },
      rawOutput: {
        operationId: 'op-chat-failed-2',
        sessionId: 'sess-worker-1',
        status: 'failed',
        error: 'Worker machine offline',
      },
    });
    expect(cards).toEqual([
      {
        kind: 'chat',
        sessionId: 'sess-worker-1',
        operationId: 'op-chat-failed-2',
        title: 'rerun tests',
        status: 'failed',
        detail: 'Worker machine offline',
      },
    ]);
  });

  it('keeps _meta.lody.paSay strictly v1 5-field shape across tool_call_update without rawInput and duplicate tool_call merges', () => {
    const legacyStrictV1PaSaySchema = z
      .object({
        spokeId: z.string().trim().min(1).max(128),
        parts: z.array(z.string().max(64 * 1024)).max(32),
        replyTo: z.string().trim().min(1).max(256).optional(),
        react: z.string().trim().min(1).max(32).optional(),
        end: z.boolean().optional(),
      })
      .strict();

    const stamped = applyHistoryAction(
      [
        {
          id: 'u-agy-1',
          role: 'user',
          timestamp: '2026-12-07T12:00:00.000Z',
          items: [{ type: 'text', text: 'hi' }],
          fileDiff: [],
        },
        {
          id: 'a-agy-1',
          role: 'assistant',
          timestamp: '2026-12-07T12:00:01.000Z',
          items: [
            {
              type: 'tool_call',
              toolCallId: 'tc-agy-1',
              toolName: 'mcp_lody_lody_pa_say',
              title: 'mcp_lody_lody_pa_say',
              status: 'in_progress',
              rawInput: { parts: ['hello'] },
            },
          ],
          fileDiff: [],
        },
      ],
      {
        kind: 'pa-say-meta',
        turnId: 'a-agy-1',
        toolCallId: 'tc-agy-1',
        paSay: {
          spokeId: 'say_11223344',
          parts: ['hello'],
          timestamp: '2026-12-07T12:00:02.000Z',
        },
      }
    );

    const afterUpdate = applyNotificationOnHistory(stamped.turns, [
      {
        sessionId: 'sess-pa',
        update: {
          sessionUpdate: 'tool_call_update',
          toolCallId: 'tc-agy-1',
          title: 'mcp_lody_lody_pa_say',
          status: 'completed',
        },
      },
      {
        sessionId: 'sess-pa',
        update: {
          sessionUpdate: 'tool_call',
          toolCallId: 'tc-agy-1',
          title: 'mcp_lody_lody_pa_say',
          status: 'completed',
        },
      },
    ] as unknown as AcpSessionNotification[]);

    const assistant = afterUpdate.find((entry) => entry.id === 'a-agy-1');
    const toolItem = assistant?.items?.find(
      (item): item is Extract<MessageContent, { type: 'tool_call' }> =>
        item.type === 'tool_call' && item.toolCallId === 'tc-agy-1'
    );
    expect(toolItem).toBeDefined();
    const lodyMeta = (toolItem?._meta as { lody?: Record<string, unknown> } | undefined)?.lody;
    expect(lodyMeta?.paSayTimestamp).toBe('2026-12-07T12:00:02.000Z');
    const legacyParsed = legacyStrictV1PaSaySchema.safeParse(lodyMeta?.paSay);
    expect(legacyParsed.success).toBe(true);
    if (legacyParsed.success) {
      expect(legacyParsed.data.parts).toEqual(['hello']);
      expect(legacyParsed.data.spokeId).toBe('say_11223344');
    }
    expect(parsePaSayFromMeta(toolItem?._meta)).toEqual({
      spokeId: 'say_11223344',
      parts: ['hello'],
      timestamp: '2026-12-07T12:00:02.000Z',
    });
  });

  it('incrementally parses incomplete streaming lody_pa_say JSON across escapes, envelopes, and objects', () => {
    expect(
      parseStreamingPaSayInput('{"toolSummary":"say","parts":["第一句\\n换行","正在查\\u4e2d')
    ).toEqual({
      parts: ['第一句\n换行', '正在查中'],
    });
    expect(parseStreamingPaSayInput('{"parts":["截断裸反斜杠\\')).toEqual({
      parts: ['截断裸反斜杠'],
    });
    expect(parseStreamingPaSayInput('{"parts":["截断半个unicode\\u4e')).toEqual({
      parts: ['截断半个unicode'],
    });
    expect(parseStreamingPaSayInput('{"parts":["截断代理对高半部\\uD83D')).toEqual({
      parts: ['截断代理对高半部'],
    });
    expect(parseStreamingPaSayInput('{"parts":["截断代理对低半部\\uD83D\\uDC')).toEqual({
      parts: ['截断代理对低半部'],
    });
    expect(parseStreamingPaSayInput('{"parts":["完整代理对\\uD83D\\uDC4D","再加一句')).toEqual({
      parts: ['完整代理对👍', '再加一句'],
    });
    expect(parseStreamingPaSayInput('{"parts":["hello"],"replyTo":"turn-u-1')).toEqual({
      parts: ['hello'],
    });
    expect(parseStreamingPaSayInput('{"parts":["hello"],"replyTo":"turn-u-1","react":"👍')).toEqual(
      {
        parts: ['hello'],
        replyTo: 'turn-u-1',
      }
    );
    expect(
      parseStreamingPaSayInput({
        server: 'lody',
        tool: 'lody_pa_say',
        arguments: '{"parts":["Codex 流式输出中',
      })
    ).toEqual({ parts: ['Codex 流式输出中'] });
    expect(
      parseStreamingPaSayInput({
        argumentsJson: '{"parts":["JSON 包装流式输出',
      })
    ).toEqual({ parts: ['JSON 包装流式输出'] });
    expect(
      parseStreamingPaSayInput({
        parts: ['对象输入'],
        toolSummary: 'ignored',
        end: true,
      })
    ).toEqual({ parts: ['对象输入'], end: true });
  });

  it('safely splits oversized lody_pa_say parts without breaking fences, lists, tables, blockquotes, or 16-part cap', () => {
    const shortPart = '一句简短回复。\n\n第二段依然很短。';
    expect(splitOversizedPaSayParts([shortPart])).toEqual([shortPart]);

    const longSingleParagraph = '没有双换行的长段内容'.repeat(40);
    expect(splitOversizedPaSayParts([longSingleParagraph])).toEqual([longSingleParagraph]);

    const fencedWithBlankLines = [
      '先给你看排查背景说明。'.repeat(16),
      '```ts\nfunction alpha() {\n\n  return 42;\n}\n```',
      '~~~bash\necho hi\n\necho bye\n~~~',
      '1. 宽松列表第一项说明。'.repeat(6),
      '   第一项的缩进补充段落。',
      '2. 宽松列表第二项说明。'.repeat(6),
      '> 第一段引用内容。\n>\n> 第二段引用延续。',
      '| 节点 | 状态 |\n| --- | --- |\n| devNuc | online |',
      '收尾结论段落。'.repeat(18),
    ].join('\n\n');

    const split = splitOversizedPaSayParts([fencedWithBlankLines]);
    expect(split.length).toBeGreaterThan(2);
    expect(split.some((p) => p.includes('```ts\nfunction alpha() {\n\n  return 42;\n}\n```'))).toBe(
      true
    );
    expect(split.some((p) => p.includes('~~~bash\necho hi\n\necho bye\n~~~'))).toBe(true);
    const listBubble = split.find((p) => p.includes('1. 宽松列表第一项说明'));
    expect(listBubble).toContain('第一项的缩进补充段落');
    expect(listBubble).toContain('2. 宽松列表第二项说明');
    const quoteBubble = split.find((p) => p.includes('> 第一段引用内容'));
    expect(quoteBubble).toContain('> 第二段引用延续');

    const manyParagraphs = Array.from(
      { length: 25 },
      (_, idx) => `第 ${idx + 1} 段超长说明文本：${'甲乙丙丁戊己庚辛'.repeat(24)}`
    ).join('\n\n');
    const capped = splitOversizedPaSayParts([manyParagraphs]);
    expect(capped.length).toBeLessThanOrEqual(PA_SAY_MAX_SPLIT_PARTS);
    expect(capped.join('\n\n')).toContain('第 25 段');
  });

  it('classifies PA user turns across reaction_wake, continue, system_wake sources, and human input', () => {
    expect(classifyPaUserTurn({ id: 'pa-react-abc', role: 'user' })).toEqual({
      kind: 'reaction_wake',
    });
    expect(
      classifyPaUserTurn({
        id: 'u-cont',
        role: 'user',
        inputConfig: { _lodyDeliveryKind: 'continue' },
      })
    ).toEqual({ kind: 'continue' });
    expect(
      classifyPaUserTurn({
        id: 'u-auto',
        role: 'user',
        inputConfig: {
          _lodyAutomation: { ruleId: 'external-check-1', eventRef: 'evt-1' },
        },
      })
    ).toEqual({ kind: 'system_wake', label: '外部检查' });
    expect(
      classifyPaUserTurn({
        id: 'u-sched',
        role: 'user',
        inputConfig: { _lodyScheduleId: 'sched-1' },
        scheduleRun: { title: '每日巡检' },
      })
    ).toEqual({ kind: 'system_wake', label: '定时任务 · 每日巡检' });
    expect(
      classifyPaUserTurn({
        id: 'inbox:completion:12',
        role: 'user',
        items: [{ type: 'text', text: 'Results returned by delegated work' }],
      })
    ).toEqual({ kind: 'system_wake', label: '子任务回执' });
    expect(
      classifyPaUserTurn({
        id: 'u-agent',
        role: 'user',
        items: [
          {
            type: 'text',
            text: '[Lody] This message was sent by another agent, not by a human.\nSource Session: "LAN Hub 排查" (sess-1), Codex\n\n已修复',
          },
        ],
      })
    ).toEqual({ kind: 'system_wake', label: 'LAN Hub 排查' });
    expect(
      classifyPaUserTurn({
        id: 'u-human',
        role: 'user',
        author: { v: 1, kind: 'human', userId: 'u-1' },
        items: [{ type: 'text', text: '帮我查一下日志' }],
      })
    ).toEqual({ kind: 'human' });
  });

  it('streams rawInput strings, preserves first-seen paSayTimestamp across pa-say-meta without duplicate bubbles, and leaves historical authoritative parts intact', () => {
    const tTurn = '2026-12-07T13:00:00.000Z';
    const tFirstSeen = '2026-12-07T13:00:02.000Z';
    const tSecondChunk = '2026-12-07T13:00:05.000Z';
    const tCommit = '2026-12-07T13:00:08.000Z';

    const baseHistory: SessionHistoryInput[] = [
      {
        id: 'a-stream',
        role: 'assistant',
        timestamp: tTurn,
        fileDiff: [],
        items: [],
      },
    ];

    const chunk1 = applyNotificationOnHistory(
      baseHistory,
      [
        {
          sessionId: 'sess-pa',
          update: {
            sessionUpdate: 'tool_call',
            toolCallId: 'tc-stream-1',
            toolName: 'mcp_lody_lody_pa_say',
            title: 'lody_pa_say',
            status: 'in_progress',
            rawInput: '{"parts":["正在排查 devNuc\\u4e',
          },
        },
      ] as unknown as AcpSessionNotification[],
      undefined,
      { targetAssistantEntryId: 'a-stream', now: () => tFirstSeen }
    );

    const streamingTimeline1 = resolvePaSayTimelineItems(chunk1[0]?.items);
    expect(streamingTimeline1).toHaveLength(1);
    expect(streamingTimeline1[0]?.authoritative).toBe(false);
    expect(streamingTimeline1[0]?.say.parts).toEqual(['正在排查 devNuc']);
    expect(streamingTimeline1[0]?.say.timestamp).toBe(tFirstSeen);

    const chunk2 = applyNotificationOnHistory(
      chunk1,
      [
        {
          sessionId: 'sess-pa',
          update: {
            sessionUpdate: 'tool_call_update',
            toolCallId: 'tc-stream-1',
            toolName: 'mcp_lody_lody_pa_say',
            title: 'lody_pa_say',
            status: 'in_progress',
            rawInput: '{"parts":["正在排查 devNuc 节点日志',
          },
        },
      ] as unknown as AcpSessionNotification[],
      undefined,
      { targetAssistantEntryId: 'a-stream', now: () => tSecondChunk }
    );
    const streamingTimeline2 = resolvePaSayTimelineItems(chunk2[0]?.items);
    expect(streamingTimeline2[0]?.say.parts).toEqual(['正在排查 devNuc 节点日志']);
    expect(streamingTimeline2[0]?.say.timestamp).toBe(tFirstSeen);

    const committed = applyHistoryAction(chunk2 as never, {
      kind: 'pa-say-meta',
      turnId: 'a-stream',
      paSay: {
        spokeId: 'say_a1b2c3d4',
        parts: ['正在排查 devNuc 节点日志，稍后同步结果。'],
        timestamp: tCommit,
      },
    });
    const finalTimeline = resolvePaSayTimelineItems(committed.turns[0]?.items);
    expect(finalTimeline).toHaveLength(1);
    expect(finalTimeline[0]?.toolCallId).toBe('tc-stream-1');
    expect(finalTimeline[0]?.authoritative).toBe(true);
    expect(finalTimeline[0]?.say.spokeId).toBe('say_a1b2c3d4');
    expect(finalTimeline[0]?.say.timestamp).toBe(tFirstSeen);

    const outOfOrderItems: MessageContent[] = [
      {
        type: 'tool_call',
        toolCallId: 'tc-race-1',
        toolName: 'mcp_lody_lody_pa_say',
        title: 'lody_pa_say',
        status: 'in_progress',
        rawInput: { parts: ['先发前半句'] },
      },
      {
        type: 'tool_call',
        toolCallId: 'pa_say_say_race9999',
        toolName: 'lody_pa_say',
        title: 'lody_pa_say',
        status: 'completed',
        _meta: {
          lody: {
            paSay: { spokeId: 'say_race9999', parts: ['先发前半句，再补后半句。'] },
            paSayTimestamp: tCommit,
          },
        },
      },
    ];
    expect(
      doesProvisionalPaSayMatchAuthoritative(
        { spokeId: 'say_tc-race-1', parts: ['先发前半句'] },
        { spokeId: 'say_race9999', parts: ['先发前半句，再补后半句。'] }
      )
    ).toBe(true);
    const dedupedRace = resolvePaSayTimelineItems(outOfOrderItems);
    expect(dedupedRace).toHaveLength(1);
    expect(dedupedRace[0]?.toolCallId).toBe('tc-race-1');
    expect(dedupedRace[0]?.authoritative).toBe(true);
    expect(dedupedRace[0]?.say.spokeId).toBe('say_race9999');

    const oversizedHistorical = `${'第一段历史长文本内容。'.repeat(20)}\n\n${'第二段历史长文本内容。'.repeat(20)}`;
    const historicalResolved = resolvePaSayTimelineItems([
      {
        type: 'tool_call',
        toolCallId: 'tc-legacy-1',
        toolName: 'lody_pa_say',
        title: 'lody_pa_say',
        status: 'completed',
        _meta: {
          lody: {
            paSay: { spokeId: 'say_legacy11', parts: [oversizedHistorical] },
          },
        },
      },
    ]);
    expect(historicalResolved[0]?.say.parts).toEqual([oversizedHistorical]);
  });

  it('terminates in linear time on malformed brackets and parses serialized Codex envelopes while isolating toolSummary', () => {
    expect(parseStreamingPaSayInput('{"parts":["ok", }]}')).toEqual({ parts: ['ok'] });
    expect(parseStreamingPaSayInput('{"parts":["ok", ]}')).toEqual({ parts: ['ok'] });
    expect(parseStreamingPaSayInput('{"parts":["ok", , }')).toEqual({ parts: ['ok'] });
    expect(parseStreamingPaSayInput('{"end":}')).toBeNull();
    expect(parseStreamingPaSayInput('{"unknown":]}')).toBeNull();

    expect(
      parseStreamingPaSayInput(
        JSON.stringify({
          server: 'lody',
          tool: 'lody_pa_say',
          toolSummary: 'should never become part',
          arguments: {
            parts: ['序列化对象包络正文'],
            toolSummary: 'nested summary ignored',
          },
        })
      )
    ).toEqual({ parts: ['序列化对象包络正文'] });

    expect(
      parseStreamingPaSayInput(
        '{"server":"lody","tool":"lody_pa_say","arguments":"{\\"parts\\":[\\"双层序列化流式\\u4e'
      )
    ).toEqual({ parts: ['双层序列化流式'] });

    expect(
      parseStreamingPaSayInput(
        JSON.stringify({
          server: 'lody',
          tool: 'lody_pa_say',
          toolSummary: 'only summary',
        })
      )
    ).toBeNull();
  });

  it('preserves loose-list continuation indentation and 4-space indented code blocks when splitting oversized parts', () => {
    const looseListLongItem = `- ${'超长宽松列表项说明文字，用于触发 280 字符阈值，确保列表项本身已超过单气泡预算。'.repeat(6)}`;
    const looseListContinuation =
      '  这段是两空格缩进的列表续段，必须和上一条列表项留在同一气泡内并保留缩进。';
    const conclusion = '列表结束后的普通收尾段落。'.repeat(16);
    const listSplit = splitOversizedPaSayParts([
      `${looseListLongItem}\n\n${looseListContinuation}\n\n${conclusion}`,
    ]);
    expect(listSplit).toHaveLength(2);
    expect(listSplit[0]).toContain(looseListLongItem);
    expect(listSplit[0]).toContain(`\n\n${looseListContinuation}`);
    expect(listSplit[1]).toBe(conclusion);

    const intro = '先说明一下缩进代码块的背景逻辑。'.repeat(20);
    const indentedCodeA = '    const a = 1;\n    const b = 2;';
    const indentedCodeB = '    return a + b;';
    const codeSplit = splitOversizedPaSayParts([
      `${intro}\n\n${indentedCodeA}\n\n${indentedCodeB}`,
    ]);
    expect(codeSplit).toHaveLength(2);
    expect(codeSplit[0]).toBe(intro);
    expect(codeSplit[1]).toBe(`${indentedCodeA}\n\n${indentedCodeB}`);
  });

  it('never misclaims ambiguous concurrent in-progress says and preserves earlier first-seen timestamps on merge', () => {
    const t0 = '2026-12-07T10:00:00.000Z';
    const t1 = '2026-12-07T10:00:01.000Z';
    const t2 = '2026-12-07T10:00:02.000Z';
    const t3 = '2026-12-07T10:00:03.000Z';
    const t4 = '2026-12-07T10:00:04.000Z';

    const baseHistory: SessionHistory[] = [
      {
        id: 'a-conc',
        role: 'assistant',
        timestamp: t0,
        fileDiff: [],
        items: [],
      },
    ];

    const step1 = applyNotificationOnHistory(
      baseHistory,
      [
        {
          sessionId: 'sess-pa',
          update: {
            sessionUpdate: 'tool_call',
            toolCallId: 'tc-a',
            toolName: 'mcp_lody_lody_pa_say',
            title: 'lody_pa_say',
            status: 'in_progress',
            rawInput: '{"parts":["正在',
          },
        },
      ] as unknown as AcpSessionNotification[],
      undefined,
      { targetAssistantEntryId: 'a-conc', now: () => t1 }
    );
    const step2 = applyNotificationOnHistory(
      step1,
      [
        {
          sessionId: 'sess-pa',
          update: {
            sessionUpdate: 'tool_call',
            toolCallId: 'tc-b',
            toolName: 'mcp_lody_lody_pa_say',
            title: 'lody_pa_say',
            status: 'in_progress',
            rawInput: '{"parts":["正',
          },
        },
      ] as unknown as AcpSessionNotification[],
      undefined,
      { targetAssistantEntryId: 'a-conc', now: () => t2 }
    );

    const step3 = applyHistoryAction(step2 as never, {
      kind: 'pa-say-meta',
      turnId: 'a-conc',
      paSay: {
        spokeId: 'say_aaaa1111',
        parts: ['正在查配置'],
        timestamp: t3,
      },
    });
    const tcBAfterStep3 = step3.turns[0]?.items.find(
      (item) => item.type === 'tool_call' && item.toolCallId === 'tc-b'
    );
    expect(
      tcBAfterStep3?.type === 'tool_call' && parsePaSayFromMeta(tcBAfterStep3._meta)?.spokeId
    ).not.toBe('say_aaaa1111');
    const step3Timeline = resolvePaSayTimelineItems(step3.turns[0]?.items);
    expect(step3Timeline).toHaveLength(2);
    expect(step3Timeline.map((item) => item.toolCallId)).toEqual(['tc-a', 'tc-b']);

    const emptyAStep = applyHistoryAction(
      [
        {
          id: 'a-empty-conc',
          role: 'assistant',
          timestamp: '2026-12-07T14:00:00.000Z',
          finished: false,
          fileDiff: [],
          items: [
            {
              type: 'tool_call',
              toolCallId: 'tc-empty-a',
              toolName: 'mcp_lody_lody_pa_say',
              title: 'lody_pa_say',
              status: 'in_progress',
              recordedAtMs: Date.parse(t1),
            },
            {
              type: 'tool_call',
              toolCallId: 'tc-stream-b',
              toolName: 'mcp_lody_lody_pa_say',
              title: 'lody_pa_say',
              status: 'in_progress',
              rawInput: { parts: ['正在'] },
              recordedAtMs: Date.parse(t2),
            },
          ],
        },
      ] as never,
      {
        kind: 'pa-say-meta',
        turnId: 'a-empty-conc',
        paSay: {
          spokeId: 'say_empty1111',
          parts: ['正在查配置'],
          timestamp: t3,
        },
      }
    );
    const emptyAMidTimeline = resolvePaSayTimelineItems(emptyAStep.turns[0]?.items);
    expect(emptyAMidTimeline).toHaveLength(1);
    expect(emptyAMidTimeline[0]).toMatchObject({
      toolCallId: 'tc-stream-b',
      authoritative: false,
      interactive: false,
      say: { parts: ['正在'] },
    });
    const emptyAResolvedItems = [
      ...(emptyAStep.turns[0]?.items ?? []).map((item) =>
        item.type === 'tool_call' && item.toolCallId === 'tc-stream-b'
          ? { ...item, rawInput: { parts: ['正在查日志'] } }
          : item
      ),
    ];
    const emptyADisambiguated = resolvePaSayTimelineItems(emptyAResolvedItems);
    expect(emptyADisambiguated).toHaveLength(2);
    expect(emptyADisambiguated[0]).toMatchObject({
      toolCallId: 'tc-empty-a',
      authoritative: true,
      interactive: true,
      say: { spokeId: 'say_empty1111', parts: ['正在查配置'], timestamp: t1 },
    });
    expect(emptyADisambiguated[1]).toMatchObject({
      toolCallId: 'tc-stream-b',
      authoritative: false,
      interactive: false,
      say: { parts: ['正在查日志'] },
    });

    const step4 = applyNotificationOnHistory(
      step3.turns as unknown as SessionHistory[],
      [
        {
          sessionId: 'sess-pa',
          update: {
            sessionUpdate: 'tool_call_update',
            toolCallId: 'tc-a',
            toolName: 'mcp_lody_lody_pa_say',
            title: 'lody_pa_say',
            status: 'completed',
            rawInput: '{"parts":["正在查配置"]}',
          },
        },
      ] as unknown as AcpSessionNotification[],
      undefined,
      { targetAssistantEntryId: 'a-conc', now: () => t3 }
    );
    const midTimeline = resolvePaSayTimelineItems(step4[0]?.items);
    expect(midTimeline).toHaveLength(2);
    expect(midTimeline[0]?.toolCallId).toBe('tc-a');
    expect(midTimeline[0]?.say.spokeId).toBe('say_aaaa1111');
    expect(midTimeline[0]?.say.parts).toEqual(['正在查配置']);
    expect(midTimeline[0]?.say.timestamp).toBe(t1);
    expect(midTimeline[1]?.toolCallId).toBe('tc-b');
    expect(midTimeline[1]?.authoritative).toBe(false);
    expect(midTimeline[1]?.say.parts).toEqual(['正']);
    expect(midTimeline[1]?.say.timestamp).toBe(t2);

    const step5 = applyNotificationOnHistory(
      step4,
      [
        {
          sessionId: 'sess-pa',
          update: {
            sessionUpdate: 'tool_call_update',
            toolCallId: 'tc-b',
            toolName: 'mcp_lody_lody_pa_say',
            title: 'lody_pa_say',
            status: 'completed',
            rawInput: '{"parts":["正好顺便看下日志"]}',
          },
        },
      ] as unknown as AcpSessionNotification[],
      undefined,
      { targetAssistantEntryId: 'a-conc', now: () => t4 }
    );
    const step6 = applyHistoryAction(step5 as never, {
      kind: 'pa-say-meta',
      turnId: 'a-conc',
      paSay: {
        spokeId: 'say_bbbb2222',
        parts: ['正好顺便看下日志'],
        timestamp: t4,
      },
    });
    const finalTimeline = resolvePaSayTimelineItems(step6.turns[0]?.items);
    expect(finalTimeline).toHaveLength(2);
    expect(finalTimeline[0]).toMatchObject({
      toolCallId: 'tc-a',
      authoritative: true,
      interactive: true,
      say: { spokeId: 'say_aaaa1111', parts: ['正在查配置'], timestamp: t1 },
    });
    expect(finalTimeline[1]).toMatchObject({
      toolCallId: 'tc-b',
      authoritative: true,
      interactive: true,
      say: { spokeId: 'say_bbbb2222', parts: ['正好顺便看下日志'], timestamp: t2 },
    });
  });

  it('trusts explicit human author over system/schedule/delegation text prefixes in classifyPaUserTurn', () => {
    const humanAuthor = { v: 1, kind: 'human', userId: 'me' };
    expect(
      classifyPaUserTurn({
        id: 'u-paste-sched',
        role: 'user',
        author: humanAuthor,
        items: [{ type: 'text', text: 'Scheduled task: backup failed at 03:00' }],
      })
    ).toEqual({ kind: 'human' });
    expect(
      classifyPaUserTurn({
        id: 'u-paste-receipt',
        role: 'user',
        author: humanAuthor,
        items: [{ type: 'text', text: 'Results returned by delegated work:\n- ok' }],
      })
    ).toEqual({ kind: 'human' });
    expect(
      classifyPaUserTurn({
        id: 'u-paste-agent',
        role: 'user',
        author: humanAuthor,
        items: [
          {
            type: 'text',
            text: '[Lody] This message was sent by another agent, not by a human.\nSource Session: "Demo"',
          },
        ],
      })
    ).toEqual({ kind: 'human' });

    expect(
      classifyPaUserTurn({
        id: 'u-legacy-receipt',
        role: 'user',
        items: [{ type: 'text', text: 'Results returned by delegated work:\n- ok' }],
      })
    ).toEqual({ kind: 'system_wake', label: '子任务回执' });
  });

  it('preserves original part indices and interactive flag on completed legacy rawInput-only says while still deduplicating synthetics', () => {
    const oversizedPart0 = `${'第一段历史长文本第一句。'.repeat(16)}\n\n${'第一段历史长文本第二句。'.repeat(16)}`;
    const part1 = '原来的第二段内容，应该继续保持 :1 索引。';

    const completedLegacy = resolvePaSayTimelineItems([
      {
        type: 'tool_call',
        toolCallId: 'call_abcd1234',
        toolName: 'lody_pa_say',
        title: 'lody_pa_say',
        status: 'completed',
        rawInput: { parts: [oversizedPart0, part1] },
      },
    ]);
    expect(completedLegacy).toHaveLength(1);
    expect(completedLegacy[0]?.authoritative).toBe(false);
    expect(completedLegacy[0]?.interactive).toBe(true);
    expect(completedLegacy[0]?.say.spokeId).toBe('say_abcd1234');
    expect(completedLegacy[0]?.say.parts).toEqual([oversizedPart0, part1]);

    const liveStreaming = resolvePaSayTimelineItems([
      {
        type: 'tool_call',
        toolCallId: 'call_abcd1234',
        toolName: 'lody_pa_say',
        title: 'lody_pa_say',
        status: 'in_progress',
        rawInput: { parts: [oversizedPart0, part1] },
      },
    ]);
    expect(liveStreaming).toHaveLength(1);
    expect(liveStreaming[0]?.interactive).toBe(false);
    expect(liveStreaming[0]?.say.parts.length).toBe(3);

    const dedupedWithSynthetic = resolvePaSayTimelineItems([
      {
        type: 'tool_call',
        toolCallId: 'call_abcd1234',
        toolName: 'lody_pa_say',
        title: 'lody_pa_say',
        status: 'completed',
        rawInput: { parts: [oversizedPart0, part1] },
        _meta: { lody: { paSayTimestamp: '2026-12-07T10:00:01.000Z' } },
      },
      {
        type: 'tool_call',
        toolCallId: 'pa_say_say_server99',
        toolName: 'lody_pa_say',
        title: 'lody_pa_say',
        status: 'completed',
        _meta: {
          lody: {
            paSay: {
              spokeId: 'say_server99',
              parts: splitOversizedPaSayParts([oversizedPart0, part1]),
            },
            paSayTimestamp: '2026-12-07T10:00:04.000Z',
          },
        },
      },
    ]);
    expect(dedupedWithSynthetic).toHaveLength(1);
    expect(dedupedWithSynthetic[0]?.toolCallId).toBe('call_abcd1234');
    expect(dedupedWithSynthetic[0]?.say.spokeId).toBe('say_server99');
    expect(dedupedWithSynthetic[0]?.say.timestamp).toBe('2026-12-07T10:00:01.000Z');
    expect(dedupedWithSynthetic[0]?.say.parts.length).toBe(3);
  });

  it('validates 73-emoji Telegram ReactionTypeEmoji whitelist and strips U+FE0F variation selectors', () => {
    expect(TELEGRAM_REACTION_EMOJI_LIST).toHaveLength(73);
    expect(TELEGRAM_REACTION_EMOJI_SET.size).toBe(73);
    for (const emoji of TELEGRAM_REACTION_EMOJI_LIST) {
      expect(emoji.includes('\ufe0f')).toBe(false);
      expect(isValidTelegramReactionEmoji(emoji)).toBe(true);
    }

    expect(normalizeTelegramReactionEmoji(' ❤️ ')).toBe('❤');
    expect(normalizeTelegramReactionEmoji('❤️‍🔥')).toBe('❤‍🔥');
    expect(normalizeTelegramReactionEmoji('⚡️')).toBe('⚡');
    expect(normalizeTelegramReactionEmoji('✍️')).toBe('✍');
    expect(normalizeTelegramReactionEmoji('☃️')).toBe('☃');
    expect(normalizeTelegramReactionEmoji('🤷‍♂️')).toBe('🤷‍♂');
    expect(normalizeTelegramReactionEmoji('🤷‍♀️')).toBe('🤷‍♀');

    expect(isValidTelegramReactionEmoji('❤️')).toBe(true);
    expect(isValidTelegramReactionEmoji('❤️‍🔥')).toBe(true);
    expect(isValidTelegramReactionEmoji('👨‍💻')).toBe(true);
    expect(isValidTelegramReactionEmoji('🚀')).toBe(false);
    expect(isValidTelegramReactionEmoji('✅')).toBe(false);
    expect(isValidTelegramReactionEmoji('')).toBe(false);

    const err = formatInvalidTelegramReactionError('🚀');
    expect(err).toContain('PA_SAY_INVALID_TELEGRAM_REACT');
    expect(err).toContain('"🚀"');
    expect(err).toContain('73 ReactionTypeEmoji');
  });

  it('splits outbound Telegram text safely by UTF-16 units without breaking surrogate pairs and prefers newline cuts past midpoint', () => {
    expect(splitTelegramTextByUtf16('')).toEqual([]);
    expect(splitTelegramTextByUtf16('\r\n\n')).toEqual([]);
    expect(splitTelegramTextByUtf16('hello\r\nworld\n\n')).toEqual(['hello\nworld']);

    const emojiWall = 'a' + '🐍'.repeat(3000);
    const chunks = splitTelegramTextByUtf16(emojiWall, 4096);
    expect(chunks.length).toBe(2);
    for (const chunk of chunks) {
      expect(chunk.length).toBeLessThanOrEqual(4096);
      expect(
        /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/.test(chunk)
      ).toBe(false);
    }
    expect(chunks.join('')).toBe(emojiWall);

    const line1 = 'A'.repeat(2600);
    const line2 = 'B'.repeat(2000);
    const newlineSplit = splitTelegramTextByUtf16(`${line1}\n${line2}`, 4096);
    expect(newlineSplit).toEqual([`${line1}\n`, line2]);

    const earlyLine = `${'A'.repeat(500)}\n${'B'.repeat(4000)}`;
    const hardSplit = splitTelegramTextByUtf16(earlyLine, 4096);
    expect(hardSplit[0]?.length).toBe(4096);
    expect(hardSplit.join('')).toBe(earlyLine);
  });

  it('rewrites internal lody:// URIs and Markdown links for Telegram while preserving external URLs', () => {
    const input = [
      '请看 [紧急排障](lody://session/abcdef1234567890) 和裸链 lody://session/9876543210fedcba',
      '以及 [主看板](lody://board/112233445566) 与 https://example.com/docs?x=1',
    ].join('\n');
    expect(formatPaOutboundTextForTelegram(input)).toBe(
      [
        '请看 紧急排障 [会话 #abcdef12] 和裸链 [会话 #98765432]',
        '以及 主看板 [#11223344] 与 https://example.com/docs?x=1',
      ].join('\n')
    );
  });

  it('validates 64-bit positive Telegram IDs, masks/redacts Bot Tokens across URL/encoded/raw forms, and blocks plaintext token on Streams wire', () => {
    expect(normalizeTelegramAllowedUserId('1')).toBe('1');
    expect(normalizeTelegramAllowedUserId(' 9223372036854775807 ')).toBe('9223372036854775807');
    expect(normalizeTelegramAllowedUserId('0')).toBeNull();
    expect(normalizeTelegramAllowedUserId('-42')).toBeNull();
    expect(normalizeTelegramAllowedUserId('012345')).toBeNull();
    expect(normalizeTelegramAllowedUserId('9223372036854775808')).toBeNull();
    expect(normalizeTelegramAllowedUserId('12.34')).toBeNull();

    expect(formatCanonicalTelegramMsgId('9007199254740993')).toBe('tg:9007199254740993');
    expect(parseCanonicalTelegramMsgId('tg:9007199254740993')).toBe('9007199254740993');
    expect(parseCanonicalTelegramMsgId('tg:0')).toBeNull();

    const secretPart = 'AAHfiqksKZ8WmR2z9X1vBcDeFgHiJkLmNoP';
    const token = `123456789:${secretPart}`;
    expect(normalizeTelegramBotToken(` ${token} `)).toBe(token);
    expect(normalizeTelegramBotToken('invalid-token')).toBeNull();
    expect(maskTelegramBotToken(token)).toEqual({
      hasBotToken: true,
      maskedBotToken: '...mNoP',
      botId: '123456789',
    });
    expect(maskTelegramBotToken(null)).toEqual({ hasBotToken: false });

    const leaked = [
      `POST https://api.telegram.org/bot${token}/sendMessage failed`,
      `GET https://api.telegram.org/file/bot123456789%3A${secretPart}/stickers/file_0.webp`,
      `raw_secret=${secretPart} other=99887766:ZZYxWvUtSrQpOnMlKjIhGfEdCbA`,
    ].join(' | ');
    const redacted = redactTelegramBotToken(leaked, [token]);
    expect(redacted).not.toContain(token);
    expect(redacted).not.toContain(secretPart);
    expect(redacted).not.toContain('ZZYxWvUtSrQpOnMlKjIhGfEdCbA');

    expect(
      LoroPaTelegramConfigureParamsSchema.safeParse({
        botToken: token,
        allowedUserId: '12345',
      }).success
    ).toBe(false);
    expect(
      LoroPaTelegramConfigureParamsSchema.safeParse({
        botToken: null,
        enabled: false,
      }).success
    ).toBe(true);
  });

  it('maintains v1 5-field paSay wire compatibility for sticker payloads and includes PA Telegram fields in queuedInputEvidence', () => {
    const sticker = {
      fileId: 'CAACAgIAAxkBAAIB',
      uniqueId: 'AgAD1234',
      emoji: '🐍',
      setName: 'HebiPack',
      kind: 'static' as const,
    };
    expect(formatPaStickerFallbackText(sticker)).toBe('[贴纸 🐍 · HebiPack]');
    expect(formatPaStickerPromptEnvelope(sticker)).toBe(
      '[Sticker emoji=🐍 set=HebiPack sticker_id=CAACAgIAAxkBAAIB unique_id=AgAD1234 kind=static]'
    );

    const normalizedSolo = normalizePaSayWithStickerFallback({
      spokeId: 'say_sticker01',
      parts: [],
      sticker,
    });
    expect(normalizedSolo.parts).toEqual(['[贴纸 🐍 · HebiPack]']);
    expect(normalizedSolo.sticker).toMatchObject({
      fileId: 'CAACAgIAAxkBAAIB',
      syntheticFallbackPart: true,
      syntheticFallbackPartIndex: 0,
    });

    const fullPayload = {
      spokeId: 'say_sticker02',
      parts: ['给你看个贴纸'],
      sticker,
      replyTo: 'u-tg-1',
      tgReplyTo: 'tg:778899',
      quote: '原话片段',
      react: '❤',
      timestamp: '2026-12-13T01:00:00.000Z',
    };
    const v1Wire = stripPaSayForV1Wire(fullPayload);
    expect(Object.keys(v1Wire).sort()).toEqual(['parts', 'react', 'replyTo', 'spokeId']);
    expect(v1Wire.parts).toEqual(['给你看个贴纸', '[贴纸 🐍 · HebiPack]']);

    const stampedMeta = stampPaSayOntoMeta({}, fullPayload);
    const lodyMeta = stampedMeta.lody as Record<string, unknown>;
    expect(Object.keys(lodyMeta.paSay as Record<string, unknown>).sort()).toEqual([
      'parts',
      'react',
      'replyTo',
      'spokeId',
    ]);
    expect(lodyMeta.paSayTgReplyTo).toBe('tg:778899');
    expect(lodyMeta.paSayQuote).toBe('原话片段');
    expect(parsePaSayFromMeta(stampedMeta)).toMatchObject({
      spokeId: 'say_sticker02',
      parts: ['给你看个贴纸', '[贴纸 🐍 · HebiPack]'],
      replyTo: 'u-tg-1',
      tgReplyTo: 'tg:778899',
      quote: '原话片段',
      react: '❤',
      timestamp: '2026-12-13T01:00:00.000Z',
      sticker: expect.objectContaining({
        fileId: 'CAACAgIAAxkBAAIB',
        syntheticFallbackPartIndex: 1,
      }),
    });

    const cfgA = normalizeSessionTurnInputConfig({
      cliType: 'builtin',
      agentType: 'codex',
      prompt: 'hi',
      paChannel: 'telegram',
      paTgMessageId: 'tg:9007199254740993',
      paReplyTo: { targetId: 'tg:99', from: 'pa', quote: 'earlier' },
      paSticker: sticker,
    });
    const cfgAOtherReply = normalizeSessionTurnInputConfig({
      cliType: 'builtin',
      agentType: 'codex',
      prompt: 'hi',
      paChannel: 'telegram',
      paTgMessageId: 'tg:9007199254740993',
      paReplyTo: { targetId: 'tg:100', from: 'pa', quote: 'different' },
      paSticker: sticker,
    });
    const cfgBaseline = normalizeSessionTurnInputConfig({
      cliType: 'builtin',
      agentType: 'codex',
      prompt: 'hi',
    });
    const cfgLodyPlain = normalizeSessionTurnInputConfig({
      cliType: 'builtin',
      agentType: 'codex',
      prompt: 'hi',
      paChannel: 'lody',
    });
    const cfgLodyWithReply = normalizeSessionTurnInputConfig({
      cliType: 'builtin',
      agentType: 'codex',
      prompt: 'hi',
      paReplyTo: { targetId: 'say_12ab34cd:0', from: 'pa', quote: '桌面引用' },
    });
    const cfgLodyExplicitChannelWithReply = normalizeSessionTurnInputConfig({
      cliType: 'builtin',
      agentType: 'codex',
      prompt: 'hi',
      paChannel: 'lody',
      paReplyTo: { targetId: 'say_12ab34cd:0', from: 'pa', quote: '桌面引用' },
    });
    expect(cfgA?.paChannel).toBe('telegram');
    expect(cfgA?.paTgMessageId).toBe('tg:9007199254740993');
    expect(queuedInputEvidence(cfgA)).not.toBe(queuedInputEvidence(cfgBaseline));
    expect(queuedInputEvidence(cfgA)).not.toBe(queuedInputEvidence(cfgAOtherReply));
    expect(queuedInputEvidence(cfgLodyPlain)).toBe(queuedInputEvidence(cfgBaseline));
    expect(queuedInputEvidence(cfgLodyWithReply)).toBe(queuedInputEvidence(cfgBaseline));
    expect(queuedInputEvidence(cfgLodyExplicitChannelWithReply)).toBe(
      queuedInputEvidence(cfgBaseline)
    );
  });
});
