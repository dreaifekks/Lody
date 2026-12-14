import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {
  estimateTokenCount,
  getSessionRoomId,
  getMachineFlockDocId,
  getMachineRoomId,
  getWorkspaceFlockDocId,
  HEBI8_PA_DEFAULT_HOLD_MS,
  machineFlockKeys,
  writeWorkspaceHebi8PaSettingToFlock,
  type AgentConfigId,
  type MachineId,
  type SessionId,
  type SessionHistoryInput,
  type WorkspaceHebi8PaSetting,
  type WorkspaceId,
} from '@lody/shared';
import { describe, expect, it, vi } from 'vitest';
import type { LoroDocumentManager } from '../src/lib/loro/doc';
import { MessageHandler } from '../src/lib/message-handler';
import { PaLineStore } from '../src/lib/pa-line-store';
import type { PaRuntime } from '../src/session/pa-runtime';
import type { LodyOperationCoordinator } from '../src/orchestration/operation-coordinator';
import * as rollover from '../src/session/session-rollover-service';
import { withHistoryPort } from './history-port-fixture';
import type { SessionManager } from '../src/session/session-manager';
import type { Logger } from '../src/utils/logger';
import { createTestCloudPort } from './test-cloud-port';

const createSilentLogger = (): Logger => ({
  info: () => {},
  warn: () => {},
  error: () => {},
  success: () => {},
  debug: () => {},
  trace: () => {},
  setDebug: () => {},
  setLevel: () => {},
  child: () => createSilentLogger(),
  close: async () => {},
});

class MemoryFlock {
  private readonly rows = new Map<string, { key: readonly unknown[]; value: unknown }>();

  scan(options?: { prefix?: readonly unknown[] }) {
    return [...this.rows.values()].filter(
      ({ key }) => options?.prefix?.every((part, idx) => key[idx] === part) ?? true
    );
  }

  get(key: readonly unknown[]) {
    return this.rows.get(JSON.stringify(key))?.value;
  }

  set(key: readonly unknown[], value: unknown) {
    this.rows.set(JSON.stringify(key), { key, value });
  }

  delete(key: readonly unknown[]) {
    this.rows.delete(JSON.stringify(key));
  }

  commit() {
    return undefined;
  }
}

describe('MessageHandler PA host eligibility and switch-host boundaries', () => {
  const workspaceId = 'ws-pa-host-test' as WorkspaceId;
  const hostA = 'mac-host-a' as MachineId;
  const hostB = 'mac-host-b' as MachineId;
  const hubOnly = 'mac-hub-only' as MachineId;
  const paSessionId = 'sess-pa-host-test' as SessionId;

  async function setupHandler(localMachineId: MachineId) {
    const docs = new Map<string, { docId: string; meta: Record<string, unknown> }>();
    const flocks = new Map<string, MemoryFlock>();
    const getOrCreateFlock = (docId: string) => {
      let flock = flocks.get(docId);
      if (!flock) {
        flock = new MemoryFlock();
        flocks.set(docId, flock);
      }
      return flock;
    };

    const repo = {
      watch: vi.fn(() => ({ unsubscribe: vi.fn() })),
      listDoc: vi.fn(async () => [...docs.values()]),
      getDocMeta: vi.fn(async (docId: string) => docs.get(docId)),
      upsertDocMeta: vi.fn(async (docId: string, patch: Record<string, unknown>) => {
        const existing = docs.get(docId);
        docs.set(docId, {
          docId,
          meta: { ...(existing?.meta ?? {}), ...patch },
        });
      }),
      openFlockDoc: vi.fn(async (docId: string) => ({ flock: getOrCreateFlock(docId) })),
    };

    await repo.upsertDocMeta(getMachineRoomId(hostA), {
      id: hostA,
      name: 'devNuc',
      ownerUserId: 'user-1',
      cliVersion: '0.119.0',
      os: 'linux',
      sessions: [],
      createdAt: '2026-12-01T00:00:00Z',
      lanHubRole: { hosting: false },
      lanAgents: [{ id: 'agy', name: 'Antigravity', status: 'ready' }],
    } as unknown as Record<string, unknown>);
    await repo.upsertDocMeta(getMachineRoomId(hostB), {
      id: hostB,
      name: 'Mac mini',
      ownerUserId: 'user-1',
      cliVersion: '0.119.0',
      os: 'darwin',
      sessions: [],
      createdAt: '2026-12-01T00:00:00Z',
      lanHubRole: { hosting: false },
      lanAgents: [{ id: 'codex', name: 'Codex', status: 'ready' }],
    } as unknown as Record<string, unknown>);
    await repo.upsertDocMeta(getMachineRoomId(hubOnly), {
      id: hubOnly,
      name: 'hetz',
      ownerUserId: 'user-1',
      cliVersion: '0.119.0',
      os: 'linux',
      sessions: [],
      createdAt: '2026-12-01T00:00:00Z',
      lanHubRole: { hosting: true },
      lanAgents: [],
    } as unknown as Record<string, unknown>);

    const hubFlock = getOrCreateFlock(getMachineFlockDocId(workspaceId, hubOnly));
    hubFlock.set(machineFlockKeys.agentConfig('cfg-stale-hub' as AgentConfigId), {
      id: 'cfg-stale-hub' as AgentConfigId,
      machineId: hubOnly,
      name: 'Stale Codex',
      cliType: 'builtin',
      agentType: 'codex',
      env: {},
    });

    const transferPaLineDirectory = vi.fn(async () => ({ transferredFiles: 4 }));
    const workspaceDocument = {
      isTransportConnected: vi.fn(() => true),
      markMachineFlockDocDirty: vi.fn(),
      registerMachine: vi.fn(),
      syncFlockDocOrThrow: vi.fn(async () => undefined),
      repo,
      getOrCreateSessionDoc: vi.fn(async () => ({})),
    };
    const sessionManager = {
      on: vi.fn(),
      setRequestPermissionHandler: vi.fn(),
      getSession: vi.fn(),
      finishSession: vi.fn(),
      cleanUp: vi.fn(),
      setSessionError: vi.fn(),
      terminateSession: vi.fn(),
      requestSessionTerminate: vi.fn(async () => 'not-found'),
      hasSession: vi.fn(),
      initialize: vi.fn(),
      createSession: vi.fn(),
      isReplacementAcpSession: vi.fn(() => false),
    };

    const handler = new MessageHandler(
      sessionManager as unknown as SessionManager,
      workspaceDocument as unknown as LoroDocumentManager,
      createSilentLogger(),
      {
        token: 't',
        workspaceId,
        userId: 'user-1',
        machineId: localMachineId,
        machineName: 'machine',
        cliVersion: '0.119.0',
        cloudPort: createTestCloudPort(),
        transferPaLineDirectory,
      }
    );

    return { handler, repo, getOrCreateFlock, transferPaLineDirectory, workspaceDocument };
  }

  it('writes semantic PA segments and a five-child rollup and refreshes the handoff from live host state', async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'lody-pa-host-'));
    vi.stubEnv('LODY_DATA_DIR', root);
    const sources: string[] = [];
    const cold = vi
      .spyOn(rollover, 'createIsolatedColdRolloverSummarizer')
      .mockReturnValue(async ({ prompt }) => {
        sources.push(prompt);
        const children = prompt.match(/seg_[0-9a-f]{8}/g);
        return JSON.stringify({
          title: children ? 'Combined decisions' : 'Leaf decision',
          tags: ['decision'],
          summary: children
            ? `Linked nodes ${children.join(', ')}`
            : `Decision ${sources.length} in src/entry.ts`,
        });
      });
    try {
      const { handler, repo, workspaceDocument } = await setupHandler(hostA);
      const { paRuntime: runtime, operationCoordinator } = handler as unknown as {
        paRuntime: PaRuntime;
        operationCoordinator: LodyOperationCoordinator;
      };
      const history: SessionHistoryInput[] = [];
      const doc = withHistoryPort({
        sessionId: paSessionId,
        getHistory: () => history,
        updateHistory: async (fn: (input: SessionHistoryInput[]) => SessionHistoryInput[]) => {
          history.splice(0, history.length, ...fn(history));
        },
      });
      workspaceDocument.getOrCreateSessionDoc.mockResolvedValue(doc);
      await repo.upsertDocMeta(getSessionRoomId(paSessionId), {
        id: paSessionId,
        userId: 'user-1',
        machineId: hostA,
        cliType: 'registry',
        agentType: 'antigravity-acp',
        agentConfigId: 'agy',
        contextWindowUsage: { used: 12000, size: 1000000 },
      });
      const peer = 'peer-session' as SessionId;
      await repo.upsertDocMeta(getSessionRoomId(peer), {
        id: peer,
        title: 'Active peer',
        machineId: hostB,
        status: { type: 'idle' },
        messageQueueUpdatedAt: 20,
        messageQueueCheckedAt: 10,
      });
      let waitId = 'original-wait';
      handler.getAutomationSessionAuthority().listWaitHandles = (sessionId) =>
        sessionId === paSessionId
          ? [{ waitId, key: 'activity', state: 'checking', registeredAt: 10 }]
          : [];
      const operations = vi
        .spyOn(operationCoordinator, 'listRequesterHandles')
        .mockImplementation((sid) =>
          sid === paSessionId
            ? [
                {
                  operationId: 'running-op',
                  kind: 'session_chat',
                  status: 'active',
                  sessionIds: [peer],
                },
              ]
            : []
        );
      for (let i = 1; i <= 8; i++) {
        const timestamp = `2026-12-0${i}T10:00:00.000Z`;
        history.push(
          {
            id: `u-${i}`,
            role: 'user',
            status: 'handled',
            timestamp,
            fileDiff: [],
            items: [{ type: 'text', text: `Decision from user ${i}` }],
          },
          {
            id: `a-${i}`,
            role: 'assistant',
            userTurnId: `u-${i}`,
            finished: true,
            timestamp,
            fileDiff: [{ filePath: 'src/entry.ts', add: 2, del: 1 }],
            items: [
              { type: 'thought', text: 'PRIVATE_NOISE' },
              { type: 'text', text: `Answer ${i}` },
            ],
          }
        );
        await runtime.foldCurrentSegment(paSessionId);
      }
      const tree = await new PaLineStore(() => root).readTree(workspaceId);
      const children = tree.segments.slice(0, 5).map((child) => child.meta.id);
      expect(tree.segments).toHaveLength(8);
      expect(tree.segments.every((node) => node.meta.summaryQuality === 'written')).toBe(true);
      expect(tree.folds).toMatchObject([
        {
          meta: { summaryQuality: 'written', level: 1, covers: children },
          summary: `Linked nodes ${children.join(', ')}`,
        },
      ]);
      expect(sources[0]).toContain('Decision from user 1');
      expect(sources[0]).toContain('src/entry.ts');
      expect(sources[0]).toContain('waitId=original-wait');
      expect(sources[0]).toContain('operationId=running-op');
      expect(sources[0]).not.toContain('PRIVATE_NOISE');
      expect(sources[1]).not.toContain('Decision from user 1');
      for (const n of [1, 2, 3, 4, 5])
        expect(sources.at(-1)).toContain(`Decision ${n} in src/entry.ts`);
      expect(sources.at(-1)).not.toContain('Decision 6 in src/entry.ts');
      const round = await runtime.beginRound({
        sessionId: paSessionId,
        userTurnId: 'current',
        assistantTurnId: 'reply',
        rawPromptText: 'Current request',
        freshAcpSession: true,
      });
      expect(round.prefixText?.match(/Active Working Set/g)).toHaveLength(1);
      expect(round.prefixText).toContain('waitId=original-wait');
      expect(round.prefixText).toContain('operationId=running-op');
      expect(round.prefixText).toContain('sessionId=peer-session queued machine=mac-host-b');
      expect(estimateTokenCount(round.prefixText ?? '')).toBeLessThanOrEqual(14000);
      waitId = 'replacement-wait';
      operations.mockImplementation(() => {
        throw new Error('Inbox unavailable');
      });
      const rebuilt = await runtime.rebuildFoldOpening(paSessionId);
      expect(rebuilt).toContain('waitId=replacement-wait');
      expect(rebuilt).not.toContain('waitId=original-wait');
      expect(rebuilt).toContain('Active peer');
      expect(estimateTokenCount(rebuilt)).toBeLessThanOrEqual(14000);
      runtime.dispose();
    } finally {
      cold.mockRestore();
      vi.unstubAllEnvs();
      await rm(root, { recursive: true, force: true });
    }
  });

  it('rejects --no-agent pure Hub in pa/ensure and pa/switch-host even when MachineFlock has stale agentConfigs', async () => {
    const { handler } = await setupHandler(hostA);
    const callPaRpc = (method: string, params: unknown) =>
      (
        handler as unknown as {
          handlePaRpcDirect: (m: string, p: unknown) => Promise<unknown>;
        }
      ).handlePaRpcDirect(method, params);

    await expect(callPaRpc('pa/ensure', { hostMachineId: hubOnly })).rejects.toThrow(
      /PA_HOST_HUB_ONLY/
    );

    const ensured = (await callPaRpc('pa/ensure', { hostMachineId: hostA })) as {
      setting: WorkspaceHebi8PaSetting;
      created: boolean;
    };
    expect(ensured.created).toBe(true);
    expect(ensured.setting.hostMachineId).toBe(hostA);

    await expect(callPaRpc('pa/switch-host', { targetMachineId: hubOnly })).rejects.toThrow(
      /PA_HOST_HUB_ONLY/
    );
  });

  it('fails closed and preserves old host ownership when forwarding pa/switch-host from a non-host machine fails', async () => {
    const { handler, getOrCreateFlock, transferPaLineDirectory } = await setupHandler(hostB);
    const wsFlock = getOrCreateFlock(getWorkspaceFlockDocId(workspaceId));
    const initialSetting: WorkspaceHebi8PaSetting = {
      v: 1,
      paSessionId,
      hostMachineId: hostA,
      legacyBoardsMode: 'readonly',
      holdMs: HEBI8_PA_DEFAULT_HOLD_MS,
    };
    writeWorkspaceHebi8PaSettingToFlock(
      wsFlock as unknown as Parameters<typeof writeWorkspaceHebi8PaSettingToFlock>[0],
      initialSetting
    );

    vi.spyOn(
      handler as unknown as {
        handleRemoteMachineRpcProxy: () => Promise<{ ok: boolean; error?: string }>;
      },
      'handleRemoteMachineRpcProxy'
    ).mockResolvedValue({ ok: false, error: 'REMOTE_HOST_OFFLINE' });

    const callPaRpc = (method: string, params: unknown) =>
      (
        handler as unknown as {
          handlePaRpcDirect: (m: string, p: unknown) => Promise<unknown>;
        }
      ).handlePaRpcDirect(method, params);

    await expect(callPaRpc('pa/switch-host', { targetMachineId: hostB })).rejects.toThrow(
      /REMOTE_HOST_OFFLINE/
    );
    expect(transferPaLineDirectory).not.toHaveBeenCalled();

    const readAfter = await (
      handler as unknown as {
        readWorkspacePaSetting: (opts?: {
          sync?: boolean;
        }) => Promise<WorkspaceHebi8PaSetting | null>;
      }
    ).readWorkspacePaSetting();
    expect(readAfter?.hostMachineId).toBe(hostA);
  });

  it('persists full Hebi8 appearance/reaction/attention settings via pa/update-settings and forwards pa/react from non-host to host', async () => {
    const { handler } = await setupHandler(hostA);
    const callPaRpc = (method: string, params: unknown) =>
      (
        handler as unknown as {
          handlePaRpcDirect: (m: string, p: unknown) => Promise<unknown>;
        }
      ).handlePaRpcDirect(method, params);

    const ensureV1 = (await callPaRpc('pa/ensure', { hostMachineId: hostA })) as {
      setting: WorkspaceHebi8PaSetting;
      created: boolean;
    };
    // Old 0.119.0-lan.2 clients omit schemaVersion and receive strict 5-field v1 shape.
    expect(Object.keys(ensureV1.setting).sort()).toEqual([
      'holdMs',
      'hostMachineId',
      'legacyBoardsMode',
      'paSessionId',
      'v',
    ]);

    const updatedV1 = (await callPaRpc('pa/update-settings', {
      messageStyle: 'telegram',
      displayName: 'Hebi8 小助手',
      avatar: '🐍',
      quickReactions: ['👍', '🚀', '👍'],
      reactionWakeMode: 'confirm_only',
      attentionPromptScope: 'blockers_only',
      holdMs: 1200,
    })) as { ok: true; setting: WorkspaceHebi8PaSetting };
    expect(updatedV1.ok).toBe(true);
    expect(Object.keys(updatedV1.setting).sort()).toEqual([
      'holdMs',
      'hostMachineId',
      'legacyBoardsMode',
      'paSessionId',
      'v',
    ]);

    const updated = (await callPaRpc('pa/update-settings', {
      schemaVersion: 2,
      messageStyle: 'telegram',
      displayName: 'Hebi8 小助手',
      avatar: '🐍',
      quickReactions: ['👍', '🚀', '👍'],
      reactionWakeMode: 'confirm_only',
      attentionPromptScope: 'blockers_only',
      holdMs: 1200,
    })) as { ok: true; setting: WorkspaceHebi8PaSetting };

    expect(updated.ok).toBe(true);
    expect(updated.setting).toMatchObject({
      hostMachineId: hostA,
      messageStyle: 'telegram',
      displayName: 'Hebi8 小助手',
      avatar: '🐍',
      quickReactions: ['👍', '🚀'],
      reactionWakeMode: 'confirm_only',
      attentionPromptScope: 'blockers_only',
      holdMs: 1200,
    });

    // Non-host calling pa/react forwards cleanly to the PA host machine.
    const nonHost = await setupHandler(hostB);
    const wsFlock = nonHost.getOrCreateFlock(getWorkspaceFlockDocId(workspaceId));
    writeWorkspaceHebi8PaSettingToFlock(
      wsFlock as unknown as Parameters<typeof writeWorkspaceHebi8PaSettingToFlock>[0],
      updated.setting
    );
    const proxySpy = vi
      .spyOn(
        nonHost.handler as unknown as {
          handleRemoteMachineRpcProxy: (
            targetMachineId: string,
            method: string,
            params: unknown
          ) => Promise<{ ok: boolean; result?: unknown; error?: string }>;
        },
        'handleRemoteMachineRpcProxy'
      )
      .mockResolvedValue({ ok: true, result: { ok: true, queued: true, woke: false } });

    const nonHostCall = (method: string, params: unknown) =>
      (
        nonHost.handler as unknown as {
          handlePaRpcDirect: (m: string, p: unknown) => Promise<unknown>;
        }
      ).handlePaRpcDirect(method, params);

    const reactResult = await nonHostCall('pa/react', {
      turnId: 'a-1',
      targetId: 'say_1234abcd',
      quote: '第一句',
      emoji: '👍',
      active: true,
    });
    expect(reactResult).toEqual({ ok: true, queued: true, woke: false });
    expect(proxySpy).toHaveBeenCalledWith(
      expect.objectContaining({
        workspaceId,
        machineId: hostA,
        method: 'pa/react',
        params: expect.objectContaining({ targetId: 'say_1234abcd', emoji: '👍', active: true }),
      })
    );
  });

  it('awaits an in-flight ACP flush before stamping pa-say-meta so real tool_call is not duplicated', async () => {
    const { handler } = await setupHandler(hostA);
    const order: string[] = [];
    let resolveInFlight!: () => void;
    const inFlightPromise = new Promise<void>((resolve) => {
      resolveInFlight = resolve;
    });

    const internal = handler as unknown as {
      store: {
        has: (id: SessionId) => boolean;
        get: (id: SessionId) => {
          acpUpdateBuffer: unknown[];
          acpFlushInFlight: Promise<void> | null;
        };
      };
      flushACPUpdatesNow: (id: SessionId) => Promise<void>;
      getSessionBackend: (doc: unknown) => Promise<{
        applyHistoryAction: (action: unknown) => Promise<{ matched: boolean }>;
      }>;
      paRuntime: {
        options: {
          callbacks: {
            stampPaSayMeta: (args: {
              sessionId: SessionId;
              assistantTurnId: string | null;
              payload: { spokeId: string; parts: string[] };
            }) => Promise<void>;
          };
        };
      };
    };

    const transientState = internal.store.get(paSessionId);
    transientState.acpUpdateBuffer = [];
    transientState.acpFlushInFlight = inFlightPromise;

    vi.spyOn(internal, 'flushACPUpdatesNow').mockImplementation(async () => {
      order.push('flush-wait-start');
      await inFlightPromise;
      transientState.acpFlushInFlight = null;
      order.push('flush-wait-done');
    });
    vi.spyOn(internal, 'getSessionBackend').mockResolvedValue({
      applyHistoryAction: async (action) => {
        order.push(`apply:${(action as { kind: string }).kind}`);
        return { matched: true };
      },
    });

    const stampPromise = internal.paRuntime.options.callbacks.stampPaSayMeta({
      sessionId: paSessionId,
      assistantTurnId: 'a-in-flight',
      payload: { spokeId: 'say_a1b2c3d4', parts: ['等待 in-flight 完成'] },
    });

    await Promise.resolve();
    expect(order).toEqual(['flush-wait-start']);
    resolveInFlight();
    await stampPromise;
    expect(order).toEqual(['flush-wait-start', 'flush-wait-done', 'apply:pa-say-meta']);
  });

  it('preserves existing contextWindowUsage.size (or falls back to 1M) on resetUnderlyingAcpSession', async () => {
    const { handler } = await setupHandler(hostA);
    const upserts: Array<Record<string, unknown>> = [];
    let currentWindowSize: number | undefined = 1_000_000;

    const internal = handler as unknown as {
      sessionManager: {
        requestSessionTerminate: (id: SessionId, force: boolean) => Promise<void>;
      };
      workspaceDocument: {
        repo: {
          getDocMeta: (docId: string) => Promise<{ meta?: Record<string, unknown> } | null>;
          upsertDocMeta: (docId: string, meta: Record<string, unknown>) => Promise<void>;
        };
      };
      getSessionBackend: (doc: unknown) => Promise<{
        appendHistoryTurn: (turn: unknown) => Promise<void>;
      }>;
      paRuntime: {
        options: {
          callbacks: {
            resetUnderlyingAcpSession: (args: {
              sessionId: SessionId;
              runId: string;
              nodeId: string;
              trigger: 'manual' | 'auto';
              openingText: string;
              usedBefore?: number;
              usedAfter?: number;
              title: string;
            }) => Promise<void>;
          };
        };
      };
    };

    vi.spyOn(internal.sessionManager, 'requestSessionTerminate').mockResolvedValue(undefined);
    vi.spyOn(internal, 'getSessionBackend').mockResolvedValue({
      appendHistoryTurn: async () => undefined,
    });
    vi.spyOn(internal.workspaceDocument.repo, 'getDocMeta').mockImplementation(async () => ({
      meta:
        currentWindowSize !== undefined
          ? { contextWindowUsage: { used: 260_000, size: currentWindowSize } }
          : {},
    }));
    vi.spyOn(internal.workspaceDocument.repo, 'upsertDocMeta').mockImplementation(
      async (_docId, patch) => {
        upserts.push(patch);
      }
    );

    await internal.paRuntime.options.callbacks.resetUnderlyingAcpSession({
      sessionId: paSessionId,
      runId: 'pa-fold-1',
      nodeId: 'seg_11112222',
      trigger: 'auto',
      openingText: 'opening',
      usedBefore: 260_000,
      usedAfter: 12_000,
      title: 'Hebi8',
    });
    expect(upserts[0]?.contextWindowUsage).toEqual({ used: 12_000, size: 1_000_000 });

    currentWindowSize = undefined;
    await internal.paRuntime.options.callbacks.resetUnderlyingAcpSession({
      sessionId: paSessionId,
      runId: 'pa-fold-2',
      nodeId: 'seg_33334444',
      trigger: 'manual',
      openingText: 'opening',
      usedBefore: 100_000,
      usedAfter: 11_000,
      title: 'Hebi8',
    });
    expect(upserts[1]?.contextWindowUsage).toEqual({ used: 11_000, size: 1_000_000 });
  });

  it('serves pa/telegram-status with ECDH secretPublicKey and encrypts botToken into botTokenEnvelope when forwarding across LAN', async () => {
    const hostSetup = await setupHandler(hostA);
    const callHostPaRpc = (method: string, params: unknown) =>
      (
        hostSetup.handler as unknown as {
          handlePaRpcDirect: (m: string, p: unknown) => Promise<unknown>;
        }
      ).handlePaRpcDirect(method, params);

    const ensured = (await callHostPaRpc('pa/ensure', { hostMachineId: hostA })) as {
      setting: WorkspaceHebi8PaSetting;
    };

    const initialStatus = (await callHostPaRpc('pa/telegram-status', {})) as {
      type: string;
      enabled: boolean;
      hasBotToken: boolean;
      secretPublicKey?: { alg: string; publicKey: string };
    };
    expect(initialStatus.type).toBe('pa/telegram-status');
    expect(initialStatus.enabled).toBe(false);
    expect(initialStatus.hasBotToken).toBe(false);
    expect(initialStatus.secretPublicKey?.publicKey).toBeTruthy();

    const nonHostSetup = await setupHandler(hostB);
    const nonHostInternal = nonHostSetup.handler as unknown as {
      lanWorkspace: boolean;
      forwardPaRpcToHost: (hostId: MachineId, method: string, params: unknown) => Promise<unknown>;
      prepareRemoteTelegramConfigureParams: (
        hostId: MachineId,
        rawParams: unknown
      ) => Promise<Record<string, unknown>>;
    };
    nonHostInternal.lanWorkspace = true;
    vi.spyOn(nonHostInternal, 'forwardPaRpcToHost').mockImplementation(async (_h, method, p) => {
      return await callHostPaRpc(method, p);
    });

    const rawToken = ['123456789', 'AAHfiqksKZ8WmR2z9X1vBcDeFgHiJkLmNoP'].join(':');
    const sealed = await nonHostInternal.prepareRemoteTelegramConfigureParams(hostA, {
      expectedHostMachineId: ensured.setting.hostMachineId,
      enabled: false,
      botToken: rawToken,
      allowedUserId: '9007199254740993',
      mirrorMode: 'all',
    });
    expect(sealed.botToken).toBeUndefined();
    expect(sealed.botTokenEnvelope).toBeDefined();

    const hostInternal = hostSetup.handler as unknown as {
      lanWorkspace: boolean;
      cleanup: () => Promise<void>;
    };
    hostInternal.lanWorkspace = true;
    try {
      const configured = (await callHostPaRpc('pa/telegram-configure', sealed)) as {
        type: string;
        ok: true;
        status: {
          hasBotToken: boolean;
          maskedBotToken?: string;
          allowedUserId: string;
          mirrorMode: string;
          enabled: boolean;
        };
      };
      expect(configured.ok).toBe(true);
      expect(configured.status).toMatchObject({
        hasBotToken: true,
        maskedBotToken: '...mNoP',
        allowedUserId: '9007199254740993',
        mirrorMode: 'all',
        enabled: false,
      });
    } finally {
      await callHostPaRpc('pa/telegram-configure', { botToken: null, enabled: false });
      await hostInternal.cleanup();
    }
  });

  it('reuses deterministic wakeTurnId in MessageHandler wakeFromReaction when turn already exists after flush retry', async () => {
    const setup = await setupHandler(hostA);
    const storedTurns = new Map<string, Record<string, unknown>>();
    let metaState: Record<string, unknown> = { id: paSessionId, machineId: hostA };
    let flushCalls = 0;
    let failFirstFlush = true;

    (setup.repo as unknown as { flush?: () => Promise<void> }).flush = async () => {
      flushCalls += 1;
      if (failFirstFlush) {
        failFirstFlush = false;
        throw new Error('simulated repo.flush failure');
      }
    };

    const publishUserTurnActivation = vi.fn(async (turnId: string) => {
      metaState = { ...metaState, latestUserMsgId: turnId };
    });
    const appendUserTurn = vi.fn(async (turn: Record<string, unknown>) => {
      storedTurns.set(String(turn.id), turn);
    });
    const recordHumanInputReceipt = vi.fn();

    const internal = setup.handler as unknown as {
      paRuntime: {
        options: {
          callbacks: {
            wakeFromReaction: (args: {
              sessionId: SessionId;
              targetId: string;
              emoji: string;
              reactionLine: string;
              channel?: 'lody' | 'telegram';
              tgMessageId?: string;
              wakeTurnId?: string;
            }) => Promise<string | boolean>;
          };
        };
      };
      workspaceDocument: {
        getOrCreateSessionDoc: ReturnType<typeof vi.fn>;
      };
      getSessionBackend: (doc: unknown) => Promise<unknown>;
      resolveDefaultAgentConfigForMachine: () => Promise<{ cliType: string; agentType: string }>;
      cleanup: () => Promise<void>;
    };

    internal.workspaceDocument.getOrCreateSessionDoc = vi.fn(async () => ({
      recordHumanInputReceipt,
    }));
    internal.resolveDefaultAgentConfigForMachine = async () => ({
      cliType: 'builtin',
      agentType: 'codex',
    });
    internal.getSessionBackend = async () => ({
      readTurn: async (id: string) =>
        storedTurns.has(id) ? { state: 'ready', turn: storedTurns.get(id) } : { state: 'missing' },
      appendUserTurn,
      publishUserTurnActivation,
      getMetaState: async () => metaState,
    });

    try {
      const wakeArgs = {
        sessionId: paSessionId,
        targetId: 'say_1234',
        emoji: '👍',
        reactionLine: '[tg:501] [Reaction] 用户对 say_1234 回应了 👍',
        channel: 'telegram' as const,
        tgMessageId: 'tg:501',
        wakeTurnId: 'pa-react-11111111-2222-5333-8444-555555555555',
      };

      await expect(internal.paRuntime.options.callbacks.wakeFromReaction(wakeArgs)).rejects.toThrow(
        /simulated repo\.flush failure/
      );
      expect(appendUserTurn).toHaveBeenCalledTimes(1);
      expect(storedTurns.size).toBe(1);

      const retried = await internal.paRuntime.options.callbacks.wakeFromReaction(wakeArgs);
      expect(retried).toBe(wakeArgs.wakeTurnId);
      expect(appendUserTurn).toHaveBeenCalledTimes(1);
      expect(storedTurns.size).toBe(1);
      expect(publishUserTurnActivation).toHaveBeenCalledWith(wakeArgs.wakeTurnId);
      expect(flushCalls).toBe(2);
    } finally {
      await internal.cleanup();
    }
  });
});
