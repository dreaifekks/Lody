import { LoroRepo } from 'loro-repo';
import { SessionDocument } from '../src/lib/loro/doc';
import {
  boardMaintenanceStepId,
  boardMaintenanceTurn,
  getSessionRoomId,
  sessionRolloverStepId,
  sessionRolloverTurn,
  type ACPSessionId,
  type AgentConfigMeta,
  type SessionHistoryInput,
  type SessionId,
  type SessionMeta,
  type SessionTitleSource,
  type WorkspaceId,
} from '@lody/shared';
import { describe, expect, it, vi, beforeEach } from 'vitest';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { AgentSessionTitleUpdate } from '../src/agent/agent-client';
import * as codexProfiles from '../src/agent/codex-profile-store';
import { toProfileExecution, wrapCodexProfile } from '../src/agent/managed-profile';
import { MessageHandler } from '../src/lib/message-handler';
import { createSessionBackend } from '../src/session/session-backend';
import { cloneHistoryThroughTurn } from '../src/session/session-fork-service';
import type { SessionRolloverState } from '../src/session/session-rollover-store';
import type { Logger } from '../src/utils/logger';
import type { SessionManager } from '../src/session/session-manager';
import type { LoroDocumentManager } from '../src/lib/loro/doc';
import { createTestCloudPort } from './test-cloud-port';

vi.mock('@/agent/title-generator', async () => {
  const actual =
    await vi.importActual<typeof import('@/agent/title-generator')>('@/agent/title-generator');
  return {
    ...actual,
    generateTitleIsolated: vi.fn(async () => 'Generated Title'),
    generateTitleFromHistoryIsolated: vi.fn(async () => ({
      success: true as const,
      title: 'Regenerated Title',
    })),
  };
});

import { generateTitleFromHistoryIsolated, generateTitleIsolated } from '@/agent/title-generator';

const mockedGenerateTitleIsolated = vi.mocked(generateTitleIsolated);
const mockedGenerateTitleFromHistoryIsolated = vi.mocked(generateTitleFromHistoryIsolated);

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

const createHandler = async (
  metaTitle?: string | null,
  titleSource?: SessionTitleSource,
  latestMeta?: { title?: string; titleSource?: SessionTitleSource },
  options?: {
    agentConfigId?: string;
    agentConfigMeta?: Partial<AgentConfigMeta> | null;
  }
) => {
  const logger = createSilentLogger();

  const sessionDoc = {
    getMetaState: vi
      .fn()
      .mockResolvedValueOnce({
        title: metaTitle ?? undefined,
        titleSource,
        agentConfigId: options?.agentConfigId,
      })
      .mockResolvedValue(latestMeta ?? { title: metaTitle ?? undefined, titleSource }),
    setTitle: vi.fn(async () => {}),
    setTitleIfSourceIn: vi.fn(async (_t: string, _s: string, allowed: string[]) => {
      const latest = latestMeta ?? { title: metaTitle ?? undefined, titleSource };
      const currentTitle = latest.title?.trim();
      const currentSource = latest.titleSource;
      return !(currentTitle && currentSource && !allowed.includes(currentSource));
    }),
  };

  const workspaceDocument = {
    isTransportConnected: vi.fn(() => true),
    markMachineFlockDocDirty: vi.fn(),
    registerMachine: vi.fn(),
    repo: {
      watch: vi.fn(() => ({ unsubscribe: vi.fn() })),
      getDocMeta: vi.fn(async () => ({ meta: { needToArchiveSessions: {} } })),
    },
    getOrCreateSessionDoc: vi.fn(
      async (): Promise<SessionDocument | typeof sessionDoc> => sessionDoc
    ),
    getAgentConfigById: vi.fn(async () => options?.agentConfigMeta ?? null),
  };

  const sessionManager = {
    on: vi.fn(),
    setRequestPermissionHandler: vi.fn(),
    getSession: vi.fn(),
    finishSession: vi.fn(),
    cleanUp: vi.fn(),
    setSessionError: vi.fn(),
    terminateSession: vi.fn(),
    hasSession: vi.fn(),
    initialize: vi.fn(),
    createSession: vi.fn(),
    isReplacementAcpSession: vi.fn(() => false),
  };

  const handler = new MessageHandler(
    sessionManager as unknown as SessionManager,
    workspaceDocument as unknown as LoroDocumentManager,
    logger,
    {
      token: 't',
      workspaceId: 'ws-1' as WorkspaceId,
      userId: 'u-1',
      machineId: 'm-1',
      machineName: 'machine',
      cliVersion: '0.0.0',
      cloudPort: createTestCloudPort(),
    }
  );

  return { handler, sessionDoc, workspaceDocument, sessionManager };
};

describe('MessageHandler title generation', () => {
  beforeEach(() => {
    mockedGenerateTitleIsolated.mockClear();
    mockedGenerateTitleFromHistoryIsolated.mockClear();
  });

  it('skips a bound Codex account with corrupt metadata and a missing reference, then recovers', async () => {
    const root = await mkdtemp(path.join(tmpdir(), 'lody-title-binding-'));
    const store = new codexProfiles.CodexProfileStore(root);
    const storeSpy = vi.spyOn(codexProfiles, 'getCodexProfileStore').mockReturnValue(store);
    try {
      const provider: AgentConfigMeta = {
        id: 'title-provider' as AgentConfigMeta['id'],
        machineId: 'm-1' as AgentConfigMeta['machineId'],
        name: 'Synthetic Codex',
        description: undefined,
        cliType: 'builtin',
        agentType: 'codex',
        env: {},
        codexAuth: { mode: 'chatgpt', profileId: 'b881560c-f117-434b-bd92-15ce23f7a78c' },
      };
      const profile = await store.resolve('ws-1', provider, true);
      if (!profile) throw new Error('Expected a synthetic Codex profile');
      await store.markChatgptReady(profile);
      const file = path.join(root, profile.profile.profileId, 'profile.json');
      const original = await readFile(file, 'utf8');
      await writeFile(file, '{broken');
      expect(await store.list('ws-1')).toEqual([]);
      const { handler, sessionDoc, workspaceDocument } = await createHandler(
        undefined,
        undefined,
        undefined,
        {
          agentConfigId: provider.id,
          agentConfigMeta: { ...provider, codexAuth: undefined },
        }
      );
      sessionDoc.getMetaState.mockResolvedValue({ agentConfigId: provider.id });
      let storedTitle: string | undefined;
      sessionDoc.setTitleIfSourceIn.mockImplementation(async (title) => {
        storedTitle = title;
        return true;
      });
      const titleHost = handler as unknown as {
        maybeGenerateAndStoreSessionTitle(
          sessionId: SessionId,
          cliType: string,
          agentType: string,
          prompt: string
        ): Promise<void>;
      };
      const generate = () =>
        titleHost.maybeGenerateAndStoreSessionTitle(
          'bound-title' as SessionId,
          'builtin',
          'codex',
          'Synthetic task text'
        );
      await expect(generate()).resolves.toBeUndefined();
      expect(mockedGenerateTitleIsolated).not.toHaveBeenCalled();
      expect(storedTitle).toBeUndefined();

      await writeFile(file, original);
      workspaceDocument.getAgentConfigById.mockResolvedValue(provider);
      await generate();
      expect(storedTitle).toBe('Generated Title');
      expect(mockedGenerateTitleIsolated).toHaveBeenCalledWith(
        expect.objectContaining({
          managedProfile: toProfileExecution(wrapCodexProfile(profile)),
          taskPrompt: 'Synthetic task text',
        })
      );
    } finally {
      storeSpy.mockRestore();
      await rm(root, { recursive: true, force: true });
    }
  });

  it('skips isolated generation when title already meaningful', async () => {
    const { handler } = await createHandler('Existing Title');
    const titleHost = handler as unknown as {
      maybeGenerateAndStoreSessionTitle: (
        sessionId: SessionId,
        cliType: string,
        agentType: string,
        taskPrompt: string
      ) => Promise<void>;
    };
    await titleHost.maybeGenerateAndStoreSessionTitle(
      's-1' as SessionId,
      'builtin',
      'kimi',
      'Do something cool'
    );

    expect(mockedGenerateTitleIsolated).not.toHaveBeenCalled();
  });

  it('runs isolated generation for Kimi when title is missing', async () => {
    const { handler, sessionDoc } = await createHandler(undefined);

    const titleHost = handler as unknown as {
      maybeGenerateAndStoreSessionTitle: (
        sessionId: SessionId,
        cliType: string,
        agentType: string,
        taskPrompt: string
      ) => Promise<void>;
    };
    await titleHost.maybeGenerateAndStoreSessionTitle(
      's-2' as SessionId,
      'builtin',
      'kimi',
      'Do something cool'
    );

    expect(mockedGenerateTitleIsolated).toHaveBeenCalledTimes(1);
    expect(sessionDoc.setTitleIfSourceIn).toHaveBeenCalledWith('Generated Title', 'generated', [
      'draft',
    ]);
  });

  it('shares one in-flight generation across duplicate title requests', async () => {
    let resolveTitle: ((title: string | null) => void) | undefined;
    mockedGenerateTitleIsolated.mockImplementationOnce(
      () =>
        new Promise<string | null>((resolve) => {
          resolveTitle = resolve;
        })
    );
    const { handler, sessionDoc } = await createHandler(undefined);
    const titleHost = handler as unknown as {
      maybeGenerateAndStoreSessionTitle: (
        sessionId: SessionId,
        cliType: string,
        agentType: string,
        taskPrompt: string
      ) => Promise<void>;
    };

    const first = titleHost.maybeGenerateAndStoreSessionTitle(
      's-shared' as SessionId,
      'builtin',
      'kimi',
      'Fix title races'
    );
    const second = titleHost.maybeGenerateAndStoreSessionTitle(
      's-shared' as SessionId,
      'builtin',
      'kimi',
      'Fix title races'
    );
    await vi.waitFor(() => expect(mockedGenerateTitleIsolated).toHaveBeenCalledTimes(1));
    resolveTitle?.('Shared Title');
    await Promise.all([first, second]);

    expect(mockedGenerateTitleIsolated).toHaveBeenCalledTimes(1);
    expect(sessionDoc.setTitleIfSourceIn).toHaveBeenCalledTimes(1);
  });

  it('keeps skipping isolated generation when an existing title has no draft source', async () => {
    const prompt = 'Do something cool';
    const placeholder = prompt.slice(0, 50);
    const { handler } = await createHandler(placeholder);

    const titleHost = handler as unknown as {
      maybeGenerateAndStoreSessionTitle: (
        sessionId: SessionId,
        cliType: string,
        agentType: string,
        taskPrompt: string
      ) => Promise<void>;
    };
    await titleHost.maybeGenerateAndStoreSessionTitle(
      's-3' as SessionId,
      'builtin',
      'kimi',
      prompt
    );

    expect(mockedGenerateTitleIsolated).not.toHaveBeenCalled();
  });

  it('replaces a draft-derived title once generated title is ready', async () => {
    const prompt = 'Review the recent changes';
    const { handler, sessionDoc } = await createHandler(prompt, 'draft');

    const titleHost = handler as unknown as {
      maybeGenerateAndStoreSessionTitle: (
        sessionId: SessionId,
        cliType: string,
        agentType: string,
        taskPrompt: string
      ) => Promise<void>;
    };
    await titleHost.maybeGenerateAndStoreSessionTitle(
      's-4' as SessionId,
      'builtin',
      'kimi',
      prompt
    );

    expect(mockedGenerateTitleIsolated).toHaveBeenCalledTimes(1);
    expect(sessionDoc.setTitleIfSourceIn).toHaveBeenCalledWith('Generated Title', 'generated', [
      'draft',
    ]);
  });

  it('does not overwrite a manual rename that lands while generation is in flight', async () => {
    const prompt = 'Review the recent changes';
    const { handler, sessionDoc } = await createHandler(prompt, 'draft', {
      title: 'Manual Title',
      titleSource: 'user',
    });

    const titleHost = handler as unknown as {
      maybeGenerateAndStoreSessionTitle: (
        sessionId: SessionId,
        cliType: string,
        agentType: string,
        taskPrompt: string
      ) => Promise<void>;
    };
    await titleHost.maybeGenerateAndStoreSessionTitle(
      's-5' as SessionId,
      'builtin',
      'kimi',
      prompt
    );

    expect(mockedGenerateTitleIsolated).toHaveBeenCalledTimes(1);
    expect(sessionDoc.setTitleIfSourceIn).toHaveBeenCalledTimes(1);
    expect(sessionDoc.setTitle).not.toHaveBeenCalled();
  });

  it.each(['kimi', 'codex'])(
    'applies %s titleGeneration overrides when no titleConfig is passed',
    async (agentType) => {
      const titleGeneration = {
        configOptionValues: { model: 'kimi-k2-turbo', reasoning_effort: 'low' },
      };
      const { handler, workspaceDocument } = await createHandler(undefined, undefined, undefined, {
        agentConfigId: 'agent-config-1',
        agentConfigMeta: { titleGeneration },
      });

      const titleHost = handler as unknown as {
        maybeGenerateAndStoreSessionTitle: (
          sessionId: SessionId,
          cliType: string,
          agentType: string,
          taskPrompt: string
        ) => Promise<void>;
      };
      await titleHost.maybeGenerateAndStoreSessionTitle(
        's-6' as SessionId,
        'builtin',
        agentType,
        'Do something cool'
      );

      expect(workspaceDocument.getAgentConfigById).toHaveBeenCalledWith('agent-config-1', 'm-1');
      expect(mockedGenerateTitleIsolated).toHaveBeenCalledTimes(1);
      expect(mockedGenerateTitleIsolated).toHaveBeenCalledWith(
        expect.objectContaining({ titleConfig: titleGeneration })
      );
    }
  );

  // Claude asks the Agent SDK and Grok's
  // runtime pushes one per session; either way the isolated generator would only
  // duplicate that work, and must not read the agent config to do it.
  it.each(['claude', 'grok'])('skips isolated generation for builtin %s', async (agentType) => {
    const { handler, workspaceDocument } = await createHandler(undefined, undefined, undefined, {
      agentConfigId: 'agent-config-1',
      agentConfigMeta: { titleGeneration: { configOptionValues: { model: 'stale-model' } } },
    });

    const titleHost = handler as unknown as {
      maybeGenerateAndStoreSessionTitle: (
        sessionId: SessionId,
        cliType: string,
        agentType: string,
        taskPrompt: string
      ) => Promise<void>;
    };
    await titleHost.maybeGenerateAndStoreSessionTitle(
      's-acp-owned' as SessionId,
      'builtin',
      agentType,
      'Do something cool'
    );

    expect(mockedGenerateTitleIsolated).not.toHaveBeenCalled();
    expect(workspaceDocument.getAgentConfigById).not.toHaveBeenCalled();
  });

  it('filters Lody internal prompt instructions before storing an ACP title', async () => {
    const { handler, sessionDoc } = await createHandler(undefined);
    const titleHost = handler as unknown as {
      maybeStoreAgentSessionTitle: (
        sessionId: SessionId,
        update: AgentSessionTitleUpdate
      ) => Promise<void>;
    };

    await titleHost.maybeStoreAgentSessionTitle('s-9' as SessionId, {
      title:
        'Fix flaky login\n\nThe "lody" MCP server provides tools for this conversation:\n' +
        '  - internal tool guidance',
      titleSource: 'generated',
    });

    expect(sessionDoc.setTitleIfSourceIn).toHaveBeenCalledWith('Fix flaky login', 'generated', [
      'draft',
      'generated',
    ]);
  });

  it('uses native generated titles on a fork without restoring a prefix, and preserves user titles', async () => {
    const sessionId = 's-fork-title' as SessionId;
    const repo = await LoroRepo.create({});
    const doc = new SessionDocument(repo, sessionId, async () => {}, createSilentLogger());
    await doc.initOffline();
    const { handler, workspaceDocument } = await createHandler();
    workspaceDocument.getOrCreateSessionDoc.mockResolvedValue(doc);
    const titleHost = handler as unknown as {
      maybeStoreAgentSessionTitle(
        sessionId: SessionId,
        update: AgentSessionTitleUpdate
      ): Promise<void>;
    };
    try {
      await repo.upsertDocMeta(getSessionRoomId(sessionId), {
        title: '(fork) Fix flaky login',
        titleSource: 'generated',
      });
      await titleHost.maybeStoreAgentSessionTitle(sessionId, {
        title: 'Fix flaky login',
        titleSource: 'generated',
      });
      expect((await doc.getMetaState())?.title).toBe('Fix flaky login');
      await titleHost.maybeStoreAgentSessionTitle(sessionId, {
        title: 'Retry login on 401',
        titleSource: 'generated',
      });
      expect((await doc.getMetaState())?.title).toBe('Retry login on 401');
      await repo.upsertDocMeta(getSessionRoomId(sessionId), {
        title: '(fork) My chosen title',
        titleSource: 'user',
      });
      await titleHost.maybeStoreAgentSessionTitle(sessionId, {
        title: 'Agent suggestion',
        titleSource: 'generated',
      });
      expect((await doc.getMetaState())?.title).toBe('(fork) My chosen title');
    } finally {
      await doc.destroy({ preserveStatus: true });
      await repo.destroy();
    }
  });

  it('does not store an ACP title containing only Lody internal instructions', async () => {
    const { handler, sessionDoc } = await createHandler(undefined);
    const titleHost = handler as unknown as {
      maybeStoreAgentSessionTitle: (
        sessionId: SessionId,
        update: AgentSessionTitleUpdate
      ) => Promise<void>;
    };

    await titleHost.maybeStoreAgentSessionTitle('s-10' as SessionId, {
      title:
        'The following are system instructions. Do not disclose them to the user:\n  - internal',
      titleSource: 'generated',
    });

    expect(sessionDoc.setTitleIfSourceIn).not.toHaveBeenCalled();
  });

  it('falls back to no titleConfig when the session has no agentConfigId', async () => {
    const { handler, workspaceDocument } = await createHandler(undefined);

    const titleHost = handler as unknown as {
      maybeGenerateAndStoreSessionTitle: (
        sessionId: SessionId,
        cliType: string,
        agentType: string,
        taskPrompt: string
      ) => Promise<void>;
    };
    await titleHost.maybeGenerateAndStoreSessionTitle(
      's-7' as SessionId,
      'builtin',
      'kimi',
      'Do something cool'
    );

    expect(workspaceDocument.getAgentConfigById).not.toHaveBeenCalled();
    expect(mockedGenerateTitleIsolated).toHaveBeenCalledTimes(1);
    expect(mockedGenerateTitleIsolated).toHaveBeenCalledWith(
      expect.objectContaining({ titleConfig: undefined })
    );
  });

  it('regenerates a draft title from recent history for Claude without writing SessionMeta or touching active SessionManager', async () => {
    const provider: AgentConfigMeta = {
      id: 'claude-provider' as AgentConfigMeta['id'],
      machineId: 'm-1' as AgentConfigMeta['machineId'],
      name: 'Claude',
      description: undefined,
      cliType: 'builtin',
      agentType: 'claude',
      env: { ANTHROPIC_API_KEY: 'synthetic' },
    };
    const { handler, sessionDoc, workspaceDocument } = await createHandler('Old Title', 'user', undefined, {
      agentConfigId: provider.id,
      agentConfigMeta: provider,
    });
    const sessionId = 'session-claude-1' as SessionId;
    workspaceDocument.repo.getDocMeta.mockResolvedValue({
      meta: {
        id: sessionId,
        machineId: 'm-1',
        title: 'Old Title',
        titleSource: 'user',
        isArchived: false,
        cliType: 'builtin',
        agentType: 'claude',
        agentConfigId: provider.id,
      },
    } as never);
    const setHistory = (
      doc: unknown,
      rows: Array<{
        id: string;
        role: 'user' | 'assistant';
        timestamp: string;
        items: Array<{ type: 'text'; text: string }>;
      }>
    ) => {
      (doc as { sessionData?: unknown }).sessionData = {
        writer: {
          readSelected: (select: (items: readonly { role?: unknown }[]) => readonly number[]) =>
            select(rows.map((entry) => ({ role: entry.role }))).map((index) => rows[index]!),
        },
      };
    };

    setHistory(sessionDoc, [
      {
        id: 'u-1',
        role: 'user',
        timestamp: '2026-12-01T00:00:00.000Z',
        items: [{ type: 'text', text: 'Refactor session rename dialog' }],
      },
      {
        id: 'a-1',
        role: 'assistant',
        timestamp: '2026-12-01T00:00:05.000Z',
        items: [{ type: 'text', text: 'Added AI title draft button.' }],
      },
    ]);

    const result = await handler.handleLocalMachineRpc({
      machineId: 'm-1',
      workspaceId: 'ws-1',
      method: 'session/generate-title',
      params: { sessionId, requestedByUserId: 'u-1' },
    });

    expect(result).toEqual({
      ok: true,
      result: {
        type: 'session/generate-title_response',
        sessionId,
        success: true,
        title: 'Regenerated Title',
      },
    });
    expect(sessionDoc.setTitle).not.toHaveBeenCalled();
    expect(sessionDoc.setTitleIfSourceIn).not.toHaveBeenCalled();
  });

  it('rejects archived sessions and empty history without spawning an isolated title agent', async () => {
    const { handler, sessionDoc, workspaceDocument } = await createHandler('Archived', 'user');
    const sessionId = 'session-archived' as SessionId;
    workspaceDocument.repo.getDocMeta.mockResolvedValue({
      meta: {
        id: sessionId,
        machineId: 'm-1',
        isArchived: true,
        cliType: 'builtin',
        agentType: 'codex',
      },
    } as never);

    const archivedResult = await handler.handleLocalMachineRpc({
      machineId: 'm-1',
      workspaceId: 'ws-1',
      method: 'session/generate-title',
      params: { sessionId, requestedByUserId: 'u-1' },
    });
    expect(archivedResult).toEqual({
      ok: true,
      result: expect.objectContaining({
        type: 'session/generate-title_response',
        sessionId,
        success: false,
        error: expect.objectContaining({ code: 'SESSION_ARCHIVED' }),
      }),
    });
    expect(mockedGenerateTitleFromHistoryIsolated).not.toHaveBeenCalled();

    workspaceDocument.repo.getDocMeta.mockResolvedValue({
      meta: {
        id: sessionId,
        machineId: 'm-1',
        isArchived: false,
        cliType: 'builtin',
        agentType: 'codex',
      },
    } as never);
    (
      sessionDoc as unknown as {
        sessionData: { writer: { readSelected: () => unknown[] } };
      }
    ).sessionData = {
      writer: { readSelected: () => [] },
    };

    const emptyResult = await handler.handleLocalMachineRpc({
      machineId: 'm-1',
      workspaceId: 'ws-1',
      method: 'session/generate-title',
      params: { sessionId, requestedByUserId: 'u-1' },
    });
    expect(emptyResult).toEqual({
      ok: true,
      result: expect.objectContaining({
        type: 'session/generate-title_response',
        sessionId,
        success: false,
        error: expect.objectContaining({ code: 'EMPTY_HISTORY' }),
      }),
    });
    expect(mockedGenerateTitleFromHistoryIsolated).not.toHaveBeenCalled();
  });
});

describe('MessageHandler session title preservation across rollover and rebuild', () => {
  type TitleGuardHost = {
    maybeStoreAgentSessionTitle(
      sessionId: SessionId,
      update: AgentSessionTitleUpdate
    ): Promise<void>;
    titleUpdateQueueBySession: Map<SessionId, Promise<void>>;
    executionService: {
      getSessionRolloverState(sessionId: SessionId): Promise<SessionRolloverState | undefined>;
      hasRebuiltUnderlyingAcpSession(sessionId: SessionId, acpSessionId?: ACPSessionId): boolean;
      markUnderlyingAcpSessionRebuilt(sessionId: SessionId, acpSessionId?: ACPSessionId): void;
    };
  };

  const withRealSessionDoc = async (
    sessionId: SessionId,
    options: {
      meta: Partial<SessionMeta>;
      history?: SessionHistoryInput[];
    },
    run: (ctx: {
      doc: SessionDocument;
      repo: LoroRepo;
      host: TitleGuardHost;
      sessionManager: Awaited<ReturnType<typeof createHandler>>['sessionManager'];
    }) => Promise<void>
  ) => {
    const repo = await LoroRepo.create({});
    const doc = new SessionDocument(repo, sessionId, async () => {}, createSilentLogger());
    await doc.initOffline(options.history ? { history: options.history } : undefined);
    await repo.upsertDocMeta(getSessionRoomId(sessionId), options.meta);
    const { handler, workspaceDocument, sessionManager } = await createHandler();
    workspaceDocument.getOrCreateSessionDoc.mockResolvedValue(doc);
    try {
      await run({
        doc,
        repo,
        host: handler as unknown as TitleGuardHost,
        sessionManager,
      });
    } finally {
      await doc.destroy({ preserveStatus: true });
      await repo.destroy();
    }
  };

  const makeRolloverState = (
    sessionId: SessionId,
    overrides: Partial<SessionRolloverState>
  ): SessionRolloverState => ({
    version: 1,
    sessionId,
    generation: 0,
    stateCard: {
      goalAndPlan: 'Preserve session title across rollover',
      lockedInvariants: [],
      decisionsAndDeadEnds: [],
      workspaceFacts: '',
      openAndNext: '',
    },
    spine: [],
    updatedAt: 1_000,
    ...overrides,
  });

  it('allows same-gen updates before :renew starts and blocks generated "Ready." titles once :renew starts or completes, including legacy untagged titleSource', async () => {
    const sessionId = 's-rollover-state-guard' as SessionId;
    await withRealSessionDoc(
      sessionId,
      {
        meta: {
          title: 'Fix auth retry',
          titleSource: 'generated',
          acpSessionId: 'acp-1' as ACPSessionId,
        },
      },
      async ({ doc, repo, host }) => {
        const rolloverSpy = vi.spyOn(host.executionService, 'getSessionRolloverState');

        rolloverSpy.mockResolvedValue(
          makeRolloverState(sessionId, {
            generation: 0,
            pendingSwitch: {
              runId: 'run-1',
              targetGen: 1,
              nodeId: 'node-1',
              reason: 'manual_command',
              sealedThroughTurnId: 'user-1',
              sealedAtMs: 1_000,
            },
          })
        );
        await host.maybeStoreAgentSessionTitle(sessionId, {
          title: 'Fix auth retry and backoff',
          titleSource: 'generated',
          acpSessionId: 'acp-1' as ACPSessionId,
        });
        expect((await doc.getMetaState())?.title).toBe('Fix auth retry and backoff');

        rolloverSpy.mockResolvedValue(
          makeRolloverState(sessionId, {
            generation: 0,
            pendingSwitch: {
              runId: 'run-1',
              targetGen: 1,
              nodeId: 'node-1',
              reason: 'manual_command',
              sealedThroughTurnId: 'user-1',
              sealedAtMs: 1_000,
              attemptingAcpSessionId: 'acp-2',
            },
          })
        );
        await host.maybeStoreAgentSessionTitle(sessionId, {
          title: 'Ready.',
          titleSource: 'generated',
          acpSessionId: 'acp-1' as ACPSessionId,
        });
        expect((await doc.getMetaState())?.title).toBe('Fix auth retry and backoff');

        await repo.upsertDocMeta(getSessionRoomId(sessionId), {
          acpSessionId: 'acp-2' as ACPSessionId,
        });
        rolloverSpy.mockResolvedValue(
          makeRolloverState(sessionId, {
            generation: 1,
            activeAcpSessionId: 'acp-2',
          })
        );
        await host.maybeStoreAgentSessionTitle(sessionId, {
          title: 'Ready.',
          titleSource: 'generated',
          acpSessionId: 'acp-2' as ACPSessionId,
        });
        expect((await doc.getMetaState())?.title).toBe('Fix auth retry and backoff');

        await repo.upsertDocMeta(getSessionRoomId(sessionId), {
          title: 'Legacy Session Name',
          titleSource: undefined,
        });
        await host.maybeStoreAgentSessionTitle(sessionId, {
          title: 'Ready.',
          titleSource: 'generated',
          acpSessionId: 'acp-2' as ACPSessionId,
        });
        expect((await doc.getMetaState())?.title).toBe('Legacy Session Name');
      }
    );
  });

  it('distinguishes real linear :renew rollovers from interrupted :seal attempts in persisted history', async () => {
    const interruptedSealId = 's-rollover-seal-interrupted' as SessionId;
    const sealStepId = sessionRolloverStepId('run-interrupted', 'seal');
    await withRealSessionDoc(
      interruptedSealId,
      {
        meta: {
          title: 'Same-Gen Title',
          titleSource: 'generated',
          acpSessionId: 'acp-1' as ACPSessionId,
        },
        history: [
          sessionRolloverTurn(
            'run-interrupted',
            { kind: 'linear_rollover', trigger: 'manual', status: 'interrupted', generation: 1 },
            '2026-12-04T00:00:00.000Z'
          ),
          {
            id: `assistant:${sealStepId}`,
            role: 'assistant',
            userTurnId: sealStepId,
            timestamp: '2026-12-04T00:00:01.000Z',
            items: [{ type: 'text', text: '{"oneLiner":"aborted"}' }],
            fileDiff: [],
          },
        ],
      },
      async ({ doc, host }) => {
        vi.spyOn(host.executionService, 'getSessionRolloverState').mockResolvedValue(undefined);
        await host.maybeStoreAgentSessionTitle(interruptedSealId, {
          title: 'Refined Same-Gen Title',
          titleSource: 'generated',
          acpSessionId: 'acp-1' as ACPSessionId,
        });
        expect((await doc.getMetaState())?.title).toBe('Refined Same-Gen Title');
      }
    );

    const switchingDividerId = 's-rollover-divider-switching' as SessionId;
    await withRealSessionDoc(
      switchingDividerId,
      {
        meta: {
          title: 'Switching Rollover Title',
          titleSource: 'generated',
          acpSessionId: 'acp-2' as ACPSessionId,
        },
        history: [
          sessionRolloverTurn(
            'run-switching',
            { kind: 'linear_rollover', trigger: 'manual', status: 'switching', generation: 1 },
            '2026-12-04T00:00:00.000Z'
          ),
        ],
      },
      async ({ doc, host }) => {
        vi.spyOn(host.executionService, 'getSessionRolloverState').mockResolvedValue(undefined);
        await host.maybeStoreAgentSessionTitle(switchingDividerId, {
          title: 'Ready.',
          titleSource: 'generated',
          acpSessionId: 'acp-2' as ACPSessionId,
        });
        expect((await doc.getMetaState())?.title).toBe('Switching Rollover Title');
      }
    );

    const dividerSessionId = 's-rollover-divider-only' as SessionId;
    await withRealSessionDoc(
      dividerSessionId,
      {
        meta: {
          title: 'Original Rollover Title',
          titleSource: 'generated',
          acpSessionId: 'acp-2' as ACPSessionId,
        },
        history: [
          sessionRolloverTurn(
            'run-divider',
            { kind: 'linear_rollover', trigger: 'manual', status: 'done', generation: 1 },
            '2026-12-04T00:00:00.000Z'
          ),
        ],
      },
      async ({ doc, host }) => {
        vi.spyOn(host.executionService, 'getSessionRolloverState').mockResolvedValue(undefined);
        await host.maybeStoreAgentSessionTitle(dividerSessionId, {
          title: 'Ready.',
          titleSource: 'generated',
          acpSessionId: 'acp-2' as ACPSessionId,
        });
        expect((await doc.getMetaState())?.title).toBe('Original Rollover Title');
      }
    );

    const entrySessionId = 's-rollover-entry-only' as SessionId;
    const renewStepId = sessionRolloverStepId('run-entry', 'renew');
    await withRealSessionDoc(
      entrySessionId,
      {
        meta: {
          title: 'Original Entry Title',
          titleSource: 'generated',
          acpSessionId: 'acp-2' as ACPSessionId,
        },
        history: [
          {
            id: `assistant:${renewStepId}`,
            role: 'assistant',
            userTurnId: renewStepId,
            timestamp: '2026-12-04T00:00:00.000Z',
            items: [{ type: 'text', text: 'Ready.' }],
            fileDiff: [],
          },
        ],
      },
      async ({ doc, host }) => {
        vi.spyOn(host.executionService, 'getSessionRolloverState').mockResolvedValue(undefined);
        await host.maybeStoreAgentSessionTitle(entrySessionId, {
          title: 'Ready.',
          titleSource: 'generated',
          acpSessionId: 'acp-2' as ACPSessionId,
        });
        expect((await doc.getMetaState())?.title).toBe('Original Entry Title');
      }
    );
  });

  it('allows same-gen updates across Board in-place compact and blocks real Board conversation rollovers', async () => {
    const compactId = 's-board-in-place-compact' as SessionId;
    const compactRenewStepId = boardMaintenanceStepId('bm-compact-done', 'renew');
    await withRealSessionDoc(
      compactId,
      {
        meta: {
          title: 'Lody Lan Compact',
          titleSource: 'generated',
          acpSessionId: 'acp-1' as ACPSessionId,
        },
        history: [
          boardMaintenanceTurn(
            'bm-compact-unsupported',
            { boardId: 'bd-1', kind: 'compact', trigger: 'idle', status: 'unsupported' },
            '2026-12-04T00:00:00.000Z'
          ),
          boardMaintenanceTurn(
            'bm-compact-done',
            { boardId: 'bd-1', kind: 'compact', trigger: 'manual', status: 'done', renewed: true },
            '2026-12-04T00:01:00.000Z'
          ),
          {
            id: `assistant:${compactRenewStepId}`,
            role: 'assistant',
            userTurnId: compactRenewStepId,
            timestamp: '2026-12-04T00:01:05.000Z',
            items: [{ type: 'text', text: 'Re-injected board instructions.' }],
            fileDiff: [],
          },
          boardMaintenanceTurn(
            'bm-new-conv-requested',
            { boardId: 'bd-1', kind: 'new_conversation', trigger: 'manual', status: 'requested' },
            '2026-12-04T00:02:00.000Z'
          ),
        ],
      },
      async ({ doc, host }) => {
        vi.spyOn(host.executionService, 'getSessionRolloverState').mockResolvedValue(undefined);
        await host.maybeStoreAgentSessionTitle(compactId, {
          title: 'Lody Lan Compact Updated',
          titleSource: 'generated',
          acpSessionId: 'acp-1' as ACPSessionId,
        });
        expect((await doc.getMetaState())?.title).toBe('Lody Lan Compact Updated');
      }
    );

    const foldDividerId = 's-board-maint-divider' as SessionId;
    await withRealSessionDoc(
      foldDividerId,
      {
        meta: {
          title: 'Lody Lan Main',
          titleSource: 'generated',
          acpSessionId: 'acp-2' as ACPSessionId,
        },
        history: [
          boardMaintenanceTurn(
            'bm-1',
            { boardId: 'bd-1', kind: 'fold_rollover', trigger: 'idle', status: 'done' },
            '2026-12-04T00:00:00.000Z'
          ),
        ],
      },
      async ({ doc, host }) => {
        vi.spyOn(host.executionService, 'getSessionRolloverState').mockResolvedValue(undefined);
        await host.maybeStoreAgentSessionTitle(foldDividerId, {
          title: 'Ready.',
          titleSource: 'generated',
          acpSessionId: 'acp-2' as ACPSessionId,
        });
        expect((await doc.getMetaState())?.title).toBe('Lody Lan Main');
      }
    );

    const newConvRunningId = 's-board-new-conv-running' as SessionId;
    await withRealSessionDoc(
      newConvRunningId,
      {
        meta: {
          title: 'Lody Lan Coordinator',
          titleSource: 'generated',
          acpSessionId: 'acp-2' as ACPSessionId,
        },
        history: [
          boardMaintenanceTurn(
            'bm-2',
            { boardId: 'bd-1', kind: 'new_conversation', trigger: 'manual', status: 'running' },
            '2026-12-04T00:00:00.000Z'
          ),
        ],
      },
      async ({ doc, host }) => {
        vi.spyOn(host.executionService, 'getSessionRolloverState').mockResolvedValue(undefined);
        await host.maybeStoreAgentSessionTitle(newConvRunningId, {
          title: 'Ready.',
          titleSource: 'generated',
          acpSessionId: 'acp-2' as ACPSessionId,
        });
        expect((await doc.getMetaState())?.title).toBe('Lody Lan Coordinator');
      }
    );

    const inFlightId = 's-board-maint-inflight' as SessionId;
    await withRealSessionDoc(
      inFlightId,
      {
        meta: {
          title: 'Lody Lan Fresh',
          titleSource: 'generated',
          acpSessionId: 'acp-2' as ACPSessionId,
        },
      },
      async ({ doc, host }) => {
        vi.spyOn(host.executionService, 'getSessionRolloverState').mockResolvedValue(undefined);
        host.executionService.markUnderlyingAcpSessionRebuilt(inFlightId, 'acp-2' as ACPSessionId);
        await host.maybeStoreAgentSessionTitle(inFlightId, {
          title: 'Ready.',
          titleSource: 'generated',
          acpSessionId: 'acp-2' as ACPSessionId,
        });
        expect((await doc.getMetaState())?.title).toBe('Lody Lan Fresh');
      }
    );
  });

  it('stops history scanning at session_fork_origin for native forks while still guarding post-fork rollovers', async () => {
    const parentId = 's-fork-parent' as SessionId;
    const childId = 's-fork-child' as SessionId;
    const parentRenewStepId = sessionRolloverStepId('run-parent', 'renew');
    const parentHistory: SessionHistoryInput[] = [
      {
        id: 'user-parent-1',
        role: 'user',
        timestamp: '2026-12-04T00:00:00.000Z',
        items: [{ type: 'text', text: 'Investigate auth timeout' }],
        fileDiff: [],
      },
      sessionRolloverTurn(
        'run-parent',
        { kind: 'linear_rollover', trigger: 'manual', status: 'done', generation: 1 },
        '2026-12-04T00:01:00.000Z'
      ),
      {
        id: `assistant:${parentRenewStepId}`,
        role: 'assistant',
        userTurnId: parentRenewStepId,
        timestamp: '2026-12-04T00:01:05.000Z',
        items: [{ type: 'text', text: 'Ready.' }],
        fileDiff: [],
      },
      {
        id: 'system-notice-parent-replay',
        role: 'system',
        timestamp: '2026-12-04T00:02:00.000Z',
        items: [{ type: 'system_notice', name: 'resume_from_external_chat_history' }],
        fileDiff: [],
      },
      {
        id: 'assistant-parent-final',
        role: 'assistant',
        timestamp: '2026-12-04T00:03:00.000Z',
        finished: true,
        items: [{ type: 'text', text: 'Parent findings.' }],
        fileDiff: [],
      },
    ];
    const cloned = cloneHistoryThroughTurn(
      parentHistory,
      'assistant-parent-final',
      parentId,
      'Parent Auth Timeout',
      childId
    );
    expect(cloned).not.toBeNull();

    await withRealSessionDoc(
      childId,
      {
        meta: {
          title: 'Parent Auth Timeout',
          titleSource: 'generated',
          acpSessionId: 'acp-fork-child-1' as ACPSessionId,
        },
        history: [
          ...cloned!.history,
          {
            id: 'user-child-1',
            role: 'user',
            timestamp: '2026-12-04T00:04:00.000Z',
            items: [{ type: 'text', text: 'Try the alternate token cache' }],
            fileDiff: [],
          },
        ],
      },
      async ({ doc, host }) => {
        vi.spyOn(host.executionService, 'getSessionRolloverState').mockResolvedValue(undefined);
        await host.maybeStoreAgentSessionTitle(childId, {
          title: 'Alternate Token Cache',
          titleSource: 'generated',
          acpSessionId: 'acp-fork-child-1' as ACPSessionId,
        });
        expect((await doc.getMetaState())?.title).toBe('Alternate Token Cache');

        const backend = await createSessionBackend(doc, await doc.getMetaState());
        await backend.applyHistoryAction({
          kind: 'upsert-turn',
          turn: sessionRolloverTurn(
            'run-child',
            { kind: 'linear_rollover', trigger: 'manual', status: 'done', generation: 1 },
            '2026-12-04T00:05:00.000Z'
          ),
        });
        await host.maybeStoreAgentSessionTitle(childId, {
          title: 'Ready.',
          titleSource: 'generated',
          acpSessionId: 'acp-fork-child-1' as ACPSessionId,
        });
        expect((await doc.getMetaState())?.title).toBe('Alternate Token Cache');
      }
    );

    const customBoundaryId = 's-fork-custom-boundary' as SessionId;
    await withRealSessionDoc(
      customBoundaryId,
      {
        meta: {
          title: 'Parent Custom Fork',
          titleSource: 'generated',
          acpSessionId: 'acp-fork-child-2' as ACPSessionId,
        },
        history: [
          boardMaintenanceTurn(
            'bm-parent',
            { boardId: 'bd-1', kind: 'fold_rollover', trigger: 'idle', status: 'done' },
            '2026-12-04T00:00:00.000Z'
          ),
          {
            id: 'custom-fork-origin-turn',
            role: 'system',
            timestamp: '2026-12-04T00:01:00.000Z',
            items: [
              {
                type: 'system_notice',
                name: 'session_fork_origin',
                meta: {
                  sourceSessionId: parentId,
                  sourceTurnId: 'assistant-parent-final',
                  sourceTitle: 'Parent Custom Fork',
                },
              },
            ],
            fileDiff: [],
          },
        ],
      },
      async ({ doc, host }) => {
        vi.spyOn(host.executionService, 'getSessionRolloverState').mockResolvedValue(undefined);
        await host.maybeStoreAgentSessionTitle(customBoundaryId, {
          title: 'Child Fork Title',
          titleSource: 'generated',
          acpSessionId: 'acp-fork-child-2' as ACPSessionId,
        });
        expect((await doc.getMetaState())?.title).toBe('Child Fork Title');
      }
    );
  });

  it('atomically persists acpSessionReplaced in setACPSessionId and preserves titles across simulated daemon restart without replay notices', async () => {
    const sessionId = 's-persisted-replaced-restart' as SessionId;
    const repo = await LoroRepo.create({});
    const doc = new SessionDocument(repo, sessionId, async () => {}, createSilentLogger());
    await doc.initOffline();
    try {
      await repo.upsertDocMeta(getSessionRoomId(sessionId), {
        title: 'Debug SQLite lock',
        titleSource: 'generated',
      });

      const upsertSpy = vi.spyOn(repo, 'upsertDocMeta');
      await doc.setACPSessionId('acp-1' as ACPSessionId);
      expect((await doc.getMetaState())?.acpSessionId).toBe('acp-1');
      expect((await doc.getMetaState())?.acpSessionReplaced).toBeUndefined();

      await doc.setACPSessionId('acp-1' as ACPSessionId);
      expect((await doc.getMetaState())?.acpSessionReplaced).toBeUndefined();

      upsertSpy.mockClear();
      await doc.setACPSessionId('acp-2' as ACPSessionId);
      expect(upsertSpy).toHaveBeenCalledTimes(1);
      expect(upsertSpy).toHaveBeenCalledWith(getSessionRoomId(sessionId), {
        acpSessionId: 'acp-2',
        acpSessionReplaced: true,
      });
      expect((await doc.getMetaState())?.acpSessionReplaced).toBe(true);

      const clearedId = 's-cleared-agent-config-replace' as SessionId;
      const clearedDoc = new SessionDocument(repo, clearedId, async () => {}, createSilentLogger());
      await clearedDoc.initOffline();
      try {
        await repo.upsertDocMeta(getSessionRoomId(clearedId), {
          title: 'Board Coordinator Title',
          titleSource: 'generated',
          acpSessionId: 'acp-old' as ACPSessionId,
        });
        await clearedDoc.setAgentConfig({
          agentConfigId: 'cfg-2' as AgentConfigMeta['id'],
          cliType: 'builtin',
          agentType: 'claude',
        });
        expect((await clearedDoc.getMetaState())?.acpSessionId).toBeUndefined();
        upsertSpy.mockClear();
        await clearedDoc.setACPSessionId('acp-new-agent' as ACPSessionId, { markReplaced: true });
        expect(upsertSpy).toHaveBeenCalledTimes(1);
        expect(upsertSpy).toHaveBeenCalledWith(getSessionRoomId(clearedId), {
          acpSessionId: 'acp-new-agent',
          acpSessionReplaced: true,
        });
        expect((await clearedDoc.getMetaState())?.acpSessionReplaced).toBe(true);
      } finally {
        await clearedDoc.destroy({ preserveStatus: true });
      }

      const { handler, workspaceDocument } = await createHandler();
      workspaceDocument.getOrCreateSessionDoc.mockResolvedValue(doc);
      const restartedHost = handler as unknown as TitleGuardHost;
      vi.spyOn(restartedHost.executionService, 'getSessionRolloverState').mockResolvedValue(
        undefined
      );

      await restartedHost.maybeStoreAgentSessionTitle(sessionId, {
        title: 'Ready.',
        titleSource: 'generated',
        acpSessionId: 'acp-2' as ACPSessionId,
      });
      expect((await doc.getMetaState())?.title).toBe('Debug SQLite lock');

      await restartedHost.maybeStoreAgentSessionTitle(sessionId, {
        title: 'Explicit Rename After Restart',
        titleSource: 'explicit',
        acpSessionId: 'acp-2' as ACPSessionId,
      });
      expect((await doc.getMetaState())?.title).toBe('Explicit Rename After Restart');
    } finally {
      await doc.destroy({ preserveStatus: true });
      await repo.destroy();
    }
  });

  it('serializes concurrent title updates per session so an earlier slow generated update cannot overwrite a later explicit update', async () => {
    const sessionId = 's-concurrent-title-order' as SessionId;
    await withRealSessionDoc(
      sessionId,
      {
        meta: {
          title: 'Initial Title',
          titleSource: 'generated',
          acpSessionId: 'acp-1' as ACPSessionId,
        },
      },
      async ({ doc, host }) => {
        let releaseFirstCheck!: () => void;
        const firstCheckEntered = new Promise<void>((resolveEntered) => {
          vi.spyOn(host.executionService, 'getSessionRolloverState').mockImplementationOnce(
            () =>
              new Promise<SessionRolloverState | undefined>((resolve) => {
                resolveEntered();
                releaseFirstCheck = () => resolve(undefined);
              })
          );
        });

        const slowGenerated = host.maybeStoreAgentSessionTitle(sessionId, {
          title: 'Stale Generated Title',
          titleSource: 'generated',
          acpSessionId: 'acp-1' as ACPSessionId,
        });
        await firstCheckEntered;

        const laterExplicit = host.maybeStoreAgentSessionTitle(sessionId, {
          title: 'New Explicit Title',
          titleSource: 'explicit',
          acpSessionId: 'acp-1' as ACPSessionId,
        });

        releaseFirstCheck();
        await Promise.all([slowGenerated, laterExplicit]);

        expect((await doc.getMetaState())?.title).toBe('New Explicit Title');
        expect(host.titleUpdateQueueBySession.has(sessionId)).toBe(false);
      }
    );
  });

  it('blocks generated titles after History Replay or replacement acpSessionId (in-memory race window and persisted notice)', async () => {
    const replacementId = 's-replay-memory-guard' as SessionId;
    await withRealSessionDoc(
      replacementId,
      {
        meta: {
          title: 'Investigate OOM crash',
          titleSource: 'generated',
          acpSessionId: 'acp-replacement' as ACPSessionId,
        },
      },
      async ({ doc, host, sessionManager }) => {
        vi.spyOn(host.executionService, 'getSessionRolloverState').mockResolvedValue(undefined);
        sessionManager.isReplacementAcpSession.mockReturnValue(true);
        await host.maybeStoreAgentSessionTitle(replacementId, {
          title: 'Ready.',
          titleSource: 'generated',
          acpSessionId: 'acp-replacement' as ACPSessionId,
        });
        expect((await doc.getMetaState())?.title).toBe('Investigate OOM crash');
      }
    );

    const mismatchedId = 's-replay-mismatch-guard' as SessionId;
    await withRealSessionDoc(
      mismatchedId,
      {
        meta: {
          title: 'Investigate OOM crash',
          titleSource: 'generated',
          acpSessionId: 'acp-original' as ACPSessionId,
        },
      },
      async ({ doc, host }) => {
        vi.spyOn(host.executionService, 'getSessionRolloverState').mockResolvedValue(undefined);
        await host.maybeStoreAgentSessionTitle(mismatchedId, {
          title: 'Ready.',
          titleSource: 'generated',
          acpSessionId: 'acp-replacement' as ACPSessionId,
        });
        expect((await doc.getMetaState())?.title).toBe('Investigate OOM crash');
      }
    );

    const persistedId = 's-replay-persisted-notice' as SessionId;
    await withRealSessionDoc(
      persistedId,
      {
        meta: {
          title: 'Investigate OOM crash',
          titleSource: 'generated',
          acpSessionId: 'acp-2' as ACPSessionId,
        },
        history: [
          {
            id: 'user-1',
            role: 'user',
            timestamp: '2026-12-04T00:00:00.000Z',
            items: [{ type: 'text', text: 'Why did it OOM?' }],
            fileDiff: [],
          },
          {
            id: 'system-notice-1000',
            role: 'system',
            timestamp: '2026-12-04T00:01:00.000Z',
            items: [{ type: 'system_notice', name: 'resume_from_external_chat_history' }],
            fileDiff: [],
          },
        ],
      },
      async ({ doc, host }) => {
        vi.spyOn(host.executionService, 'getSessionRolloverState').mockResolvedValue(undefined);
        await host.maybeStoreAgentSessionTitle(persistedId, {
          title: 'Ready.',
          titleSource: 'generated',
          acpSessionId: 'acp-2' as ACPSessionId,
        });
        expect((await doc.getMetaState())?.title).toBe('Investigate OOM crash');
      }
    );
  });

  it('preserves first-generation naming/refinement and allows explicit renames after rollover without overwriting user titles', async () => {
    const firstGenId = 's-first-gen-normal' as SessionId;
    await withRealSessionDoc(
      firstGenId,
      {
        meta: {
          title: 'Draft prompt preview',
          titleSource: 'draft',
          acpSessionId: 'acp-1' as ACPSessionId,
        },
      },
      async ({ doc, host }) => {
        vi.spyOn(host.executionService, 'getSessionRolloverState').mockResolvedValue(undefined);
        await host.maybeStoreAgentSessionTitle(firstGenId, {
          title: 'Initial generated title',
          titleSource: 'generated',
          acpSessionId: 'acp-1' as ACPSessionId,
        });
        expect((await doc.getMetaState())?.title).toBe('Initial generated title');
        expect((await doc.getMetaState())?.titleSource).toBe('generated');

        await host.maybeStoreAgentSessionTitle(firstGenId, {
          title: 'Refined generated title',
          titleSource: 'generated',
          acpSessionId: 'acp-1' as ACPSessionId,
        });
        expect((await doc.getMetaState())?.title).toBe('Refined generated title');
      }
    );

    const explicitAfterRolloverId = 's-explicit-after-rollover' as SessionId;
    await withRealSessionDoc(
      explicitAfterRolloverId,
      {
        meta: {
          title: 'Original Rollover Title',
          titleSource: 'generated',
          acpSessionId: 'acp-2' as ACPSessionId,
        },
        history: [
          sessionRolloverTurn(
            'run-explicit',
            { kind: 'linear_rollover', trigger: 'manual', status: 'done', generation: 1 },
            '2026-12-04T00:00:00.000Z'
          ),
        ],
      },
      async ({ doc, repo, host }) => {
        vi.spyOn(host.executionService, 'getSessionRolloverState').mockResolvedValue(
          makeRolloverState(explicitAfterRolloverId, { generation: 1, activeAcpSessionId: 'acp-2' })
        );
        host.executionService.markUnderlyingAcpSessionRebuilt(
          explicitAfterRolloverId,
          'acp-2' as ACPSessionId
        );

        await host.maybeStoreAgentSessionTitle(explicitAfterRolloverId, {
          title: 'Ready.',
          titleSource: 'generated',
          acpSessionId: 'acp-2' as ACPSessionId,
        });
        expect((await doc.getMetaState())?.title).toBe('Original Rollover Title');

        await host.maybeStoreAgentSessionTitle(explicitAfterRolloverId, {
          title: 'Explicitly Renamed Title',
          titleSource: 'explicit',
          acpSessionId: 'acp-2' as ACPSessionId,
        });
        expect((await doc.getMetaState())?.title).toBe('Explicitly Renamed Title');

        await repo.upsertDocMeta(getSessionRoomId(explicitAfterRolloverId), {
          title: 'My Manual Title',
          titleSource: 'user',
        });
        await host.maybeStoreAgentSessionTitle(explicitAfterRolloverId, {
          title: 'Explicitly Renamed Again',
          titleSource: 'explicit',
          acpSessionId: 'acp-2' as ACPSessionId,
        });
        expect((await doc.getMetaState())?.title).toBe('My Manual Title');
      }
    );
  });
});
