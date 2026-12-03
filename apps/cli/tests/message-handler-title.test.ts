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
} from '@lody/shared';
import { describe, expect, it, vi, beforeEach } from 'vitest';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { AgentSessionTitleUpdate } from '../src/agent/agent-client';
import * as codexProfiles from '../src/agent/codex-profile-store';
import { MessageHandler } from '../src/lib/message-handler';
import type { SessionExecutionService } from '../src/session/session-execution-service';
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
  };
});

import { generateTitleIsolated } from '@/agent/title-generator';

const mockedGenerateTitleIsolated = vi.mocked(generateTitleIsolated);

const createSilentLogger = (): Logger => ({
  info: () => {},
  warn: () => {},
  error: () => {},
  success: () => {},
  debug: () => {},
  trace: () => {},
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
    getOrCreateSessionDoc: vi.fn(async () => sessionDoc),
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
      workspaceId: 'ws-1',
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
          codexProfile: { profile },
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

      expect(workspaceDocument.getAgentConfigById).toHaveBeenCalledWith('agent-config-1');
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
});

describe('MessageHandler session title preservation across rollover and rebuild', () => {
  type TitleGuardHost = {
    maybeStoreAgentSessionTitle(
      sessionId: SessionId,
      update: AgentSessionTitleUpdate
    ): Promise<void>;
    executionService: SessionExecutionService & {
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

  it('blocks generated "Ready." titles during :renew (pendingSwitch) and after :renew (generation > 0), including legacy untagged titleSource', async () => {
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
          title: 'Ready.',
          titleSource: 'generated',
          acpSessionId: 'acp-1' as ACPSessionId,
        });
        expect((await doc.getMetaState())?.title).toBe('Fix auth retry');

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
        expect((await doc.getMetaState())?.title).toBe('Fix auth retry');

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

  it('blocks generated titles using persisted rollover divider or hidden :renew entry when rollover store is empty', async () => {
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

  it('blocks generated titles across Board maintenance (persisted divider, hidden entry, and in-flight freshAgentSession)', async () => {
    const dividerId = 's-board-maint-divider' as SessionId;
    await withRealSessionDoc(
      dividerId,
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
        await host.maybeStoreAgentSessionTitle(dividerId, {
          title: 'Ready.',
          titleSource: 'generated',
          acpSessionId: 'acp-2' as ACPSessionId,
        });
        expect((await doc.getMetaState())?.title).toBe('Lody Lan Main');
      }
    );

    const entryId = 's-board-maint-entry' as SessionId;
    const stepId = boardMaintenanceStepId('bm-2', 'renew');
    await withRealSessionDoc(
      entryId,
      {
        meta: {
          title: 'Lody Lan Coordinator',
          titleSource: 'generated',
          acpSessionId: 'acp-2' as ACPSessionId,
        },
        history: [
          {
            id: `assistant:${stepId}`,
            role: 'assistant',
            userTurnId: stepId,
            timestamp: '2026-12-04T00:00:00.000Z',
            items: [{ type: 'text', text: 'Ready.' }],
            fileDiff: [],
          },
        ],
      },
      async ({ doc, host }) => {
        vi.spyOn(host.executionService, 'getSessionRolloverState').mockResolvedValue(undefined);
        await host.maybeStoreAgentSessionTitle(entryId, {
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
