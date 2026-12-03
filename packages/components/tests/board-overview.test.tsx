import { beforeEach } from 'vitest';
import { SessionSubConversationConfirmationDialog as SessionArchiveConfirmationDialog } from '../src/components/sessions/session-sub-conversation-confirmation';
import { normalizeAgentRole } from '@lody/shared';
// @vitest-environment jsdom
import {
  useBoardSessionNavigation,
  boardSessionNavigationAtom,
} from '../src/components/boards/board-session-navigation';
import {
  SessionFileScope,
  SessionFileScopeHost,
  useThreadFileLinks,
} from '../src/components/sessions/session-file-scope';
import { SessionFileContentView } from '../src/components/sessions/session-file-content-view';
import { resolveSessionFileLinkOpen } from '../src/lib/session-file-link-open';
import {
  createFakeSessionFileProvider,
  type SessionFileProvider,
} from '../src/lib/session-file-provider';
import { BoardFileLinkPreview, BoardFilePreview } from '../src/components/boards/board-directory';
import { DocumentLinks, SessionFileLinkOpenContext } from '../src/components/boards/document-links';
import { BoardSessionFilePage } from '../src/components/boards/board-session-file-page';
import { ArticlePageView } from '../src/components/boards/board-article-page';
import { articleAnnotationsAtom } from '../src/components/boards/article-annotations';
import { SessionAgentFileLinkMenuProvider } from '../src/components/sessions/session-agent-file-link-menu';
import { OperationReplyCard } from '../src/components/ai-gui/operation-reply-card';
import {
  BoardMemberFileProvider,
  boardDocumentFilePath,
  resolveBoardFileLink,
} from '../src/lib/board-directory-file-provider';
import {
  MarkdownRenderer,
  AgentFileLinkOpenContext,
} from '../src/components/ai-gui/markdown-renderer';
import { SESSION_DEEP_LINK_EVENT } from '../src/lib/session-deep-link';
import { SessionLinkProvider } from '../src/components/ai-gui/session-link-context';
import { WORKING_HAND_OVER_MS } from '../src/ui/working-status-mark';
import { BoardThreadStatusCard } from '../src/components/boards/board-thread-status-card';
import { SessionRelationCard } from '../src/components/shared/session-relation-card';
import { Toast } from '@lody/ui';
import { toastManager } from '../src/lib/toast';
import { BoardThreadMark } from '../src/components/boards/board-thread-mark';
import { BoardThreadPaneView } from '../src/components/boards/board-panel-view';
import { act, Profiler, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { createStore, Provider } from 'jotai';
import { afterEach, describe, it, expect, vi } from 'vitest';
import { LoroRepo } from 'loro-repo';
import {
  getSessionRoomId,
  isLoroRepoDocDeleted,
  normalizeBoardMeta,
  readBoardMaintenance,
  readSessionOperationTargets,
  type AgentConfigId,
  type AgentConfigMeta,
  type BoardMeta,
  type LocalProjectId,
  type MachineId,
  type SessionHistoryInput,
  type SessionId,
  type SessionMeta,
  type SessionStatus,
  type SessionToCreate,
  type WorkspaceId,
} from '@lody/shared';
import {
  CLOUD_PLATFORM_CAPABILITIES,
  createStaticStore,
  type CloudApi,
  type PlatformProvider,
} from '@lody/platform';
import { PlatformContext } from '@lody/platform/react';
import { userAtom, currentWorkspaceIdAtom, currentWorkspaceSlugAtom } from '../src/atoms';
import { agentConfigMetaCacheAtom, sessionMetaCacheAtom } from '../src/atoms/doc-meta';
import {
  lodyPresenceNowMsAtom,
  lodyPresenceStatesAtom,
  lodyPresenceSyncStateAtom,
} from '../src/atoms/presence';
import { runtimeAtom, type WorkspaceRuntime } from '../src/atoms/runtime';
import {
  scheduleRowsForBoard,
  scheduleBoundSession,
  isScheduleBoardThread,
} from '../src/components/schedules/schedule-scope';
import {
  buildScheduleRegistryRow,
  ScheduleDefinitionSchema,
  scheduleOwnSessionId,
} from '@lody/shared';
import { CreateBoardDialog } from '../src/components/boards/create-board-dialog';
import { changeBoardMembership } from '../src/components/boards/board-membership-dialog';
import { BoardNotesEditor } from '../src/components/boards/board-notes-panel';
import { BoardSidePanel } from '../src/components/boards/board-side-panel';
import { BoardSettings, BoardSettingsDialog } from '../src/components/boards/board-settings-panel';
import {
  BoardThreadListView,
  foldedBoardThreadRoot,
  type BoardThreadItem,
} from '../src/components/boards/board-thread-list';
import { localProbeResultAtom } from '../src/atoms/local-probe';
import { setConversationOnScreenAtom } from '../src/atoms/low-stimulus-seen';
import { sessionSendStatusesAtom } from '../src/atoms/session-send-status';
import type { SessionSendStatus } from '../src/lib/session-send-status';
import { useBoardActions, useBoardLifecycle } from '../src/components/boards/board-lifecycle';
import { BoardRenameDialog } from '../src/components/boards/board-rename-dialog';
import {
  boardScopeNames,
  boardScopeOptionState,
  buildBoardScopeOptions,
  toggleBoardScopeOption,
  type BoardScopeLocalProject,
} from '../src/components/boards/board-project-scope';
import { BoardSidebar } from '../src/components/boards/board-sidebar-section';
import { SessionHeaderMenu } from '../src/components/sessions/session-chat-interface';
import {
  boardExperimentEnabledAtom,
  experimentalFeaturesEnabledAtom,
  lowStimulusExperimentEnabledAtom,
} from '../src/atoms/settings';
import {
  boardActivity,
  resolveBoardThreadPageNavigation,
  resolveBoardThreadParent,
  formatBoardSessionTitle,
  resolveSidebarBoardSelection,
  boardMemberEntrySearch,
  isBoardSession,
} from '../src/components/boards/board-threads';
import { closeSessionTab } from '../src/components/sessions/session-tab-close-target';
import { useSessionActions } from '../src/hooks/use-session-actions';
import { writeWorkspaceBoard } from '../src/lib/workspace-catalog-write';

const creation = vi.hoisted(() => ({
  machines: new Map<string, unknown>(),
  roles: [] as import('@lody/shared').AgentRole[],
  unavailableTargets: new Set<string>(),
  fileProviders: new Map<string, SessionFileProvider>(),
  fileIndexRevision: 0,
  fileIndexListeners: new Set<() => void>(),
  fileLeases: new Set<string>(),
  startSession: undefined as undefined | ((...args: unknown[]) => Promise<unknown>),
  /** The product language, as i18next names it. */
  language: 'en',
  /** The workspace catalog's Board rows. */
  boards: [] as BoardMeta[],
  /** The Board's shared notes. */
  notes: '# Shared',
}));
vi.mock('@/hooks/use-visible-machine-metas', () => ({
  useVisibleMachineMetas: () => ({
    machines: creation.machines,
    accessByMachineId: new Map(),
    isLoading: false,
  }),
}));
vi.mock('@/hooks/use-code-collab-requested-role', () => ({
  useCodeCollabRequestedRole: () => 'read',
}));
vi.mock('@/hooks/use-code-collab-session-file-provider', async (importOriginal) => {
  const { useEffect, useSyncExternalStore } = await import('react');
  const subscribe = (listener: () => void) => {
    creation.fileIndexListeners.add(listener);
    return () => {
      creation.fileIndexListeners.delete(listener);
    };
  };
  const noSubscription = () => () => {};
  return {
    ...(await importOriginal<object>()),
    useCodeCollabSessionFileProvider: ({
      sessionId,
      machineId,
      enabled,
    }: {
      sessionId: string;
      machineId: string;
      enabled: boolean;
    }) => {
      useSyncExternalStore(enabled ? subscribe : noSubscription, () =>
        enabled ? creation.fileIndexRevision : 0
      );
      useEffect(() => {
        if (!enabled) return undefined;
        creation.fileLeases.add(sessionId);
        return () => {
          creation.fileLeases.delete(sessionId);
        };
      }, [enabled, sessionId]);
      return {
        provider: enabled
          ? (creation.fileProviders.get(`${machineId}:${sessionId}`) ?? null)
          : null,
        status: enabled ? 'ready' : 'disabled',
        role: 'read',
      };
    },
  };
});
vi.mock('@/hooks/use-resolved-machine-meta', () => ({
  useResolvedMachineMeta: (id: string) => ({
    machine: creation.machines.get(id),
    machineFlockRows: {},
  }),
}));
vi.mock('@/components/sessions/session-monaco-text-viewer', () => ({
  SessionMonacoTextViewer: ({ text }: { text: string }) => <pre>{text}</pre>,
}));
// Visibility is its own concern; the panel reads every member from the real atoms.
vi.mock('@/hooks/use-visible-session-metas', async () => {
  const { useAtomValue: read } = await import('jotai');
  const { allActiveSessionsAtom: active, archivedSessionListAtom: archived } =
    await import('../src/atoms/doc-meta');
  const visibleMachineIds = new Set(['machine', 'remote', 'devnuc', 'machine-1']);
  const visibleLocalProjectKeys = new Set<string>();
  return {
    useVisibleMachineIdSet: () => ({ visibleMachineIds, ownedMachineIds: visibleMachineIds, isLoading: false }),
    useVisibleLocalProjectKeySet: () => ({ visibleLocalProjectKeys, isLoading: false }),
    useVisibleSessionMetas: () => ({ allActiveSessions: read(active) }),
    useVisibleArchivedSessionMetas: () => ({ archivedSessions: read(archived) }),
  };
});
vi.mock('@/hooks/use-machine-flock-rows', () => ({
  useMachineFlockRowsByMachineIds: () => new Map(),
  useMachineFlockRows: () => ({}),
}));
vi.mock('@/hooks/use-board-document', () => ({
  useBoardDocument: () => ({ document: { notes: creation.notes }, save: async () => {} }),
}));
vi.mock('@/hooks/use-machine-flock-agent-configs', () => ({
  useMachineFlockAgentConfigs: () => {},
}));
vi.mock('@/hooks/use-workspace-catalog', () => ({
  useWorkspaceCatalog: () => ({ servers: [], boards: creation.boards }),
}));
vi.mock('@/hooks/use-workspace-agent-roles', () => ({
  useWorkspaceAgentRoles: () => ({ roles: creation.roles }),
  useAgentRoleAvailability: () => ({
    resolveInstance: (target: { id: string }) =>
      creation.unavailableTargets.has(target.id)
        ? { kind: 'unavailable', reason: 'agent_config_missing' }
        : { kind: 'available' },
  }),
  useComposerAgentRoleNames: () => ({ machine: () => 'Desktop', unknownAgent: 'Unknown' }),
}));
// Archive, restore and rename are the real Session actions over the test runtime;
// only first-turn acceptance is held by the test.
vi.mock('@/hooks/use-session-actions', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/hooks/use-session-actions')>();
  return {
    ...actual,
    useSessionActions: () => ({
      ...actual.useSessionActions(),
      startSession: (...args: unknown[]) => creation.startSession?.(...args),
      requestSessionDispatch: async () => {},
    }),
  };
});
vi.mock('@/hooks/use-authenticated-convex', () => ({
  useAuthenticatedConvex: () => ({ isAuthenticated: false, requestAuthRecovery: () => {} }),
}));
vi.mock('@/components/schedules/schedule-agent-controls', () => ({
  ScheduleAgentControls: () => null,
}));
// The project picker is its own suite; here it only hands the dialog a repository.
vi.mock('@/components/shared/project-ref-selector', () => ({
  ProjectRefSelector: ({ onChange }: { onChange: (project: unknown) => void }) => (
    <button
      type="button"
      data-testid="pick-repository"
      onClick={() => onChange({ kind: 'github', repoFullName: 'owner/web', branch: 'main' })}
    />
  ),
}));
// GitHub answers the repository's default branch.
vi.mock('@/lib/github-token', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  withGitHubTokenRetry: async (_workspaceId: string, repoFullName: string) =>
    repoFullName === 'owner/web' ? 'release' : 'main',
}));
vi.mock('@/components/sessions/desktop-run-config-menu', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  DesktopMachineMenu: () => null,
}));
vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    i18n: { language: creation.language },
    t: (_key: string, fallback: string, values?: Record<string, unknown>) =>
      typeof fallback === 'string'
        ? fallback.replace(/{{(\w+)}}/g, (_match, key) => String(values?.[key] ?? ''))
        : _key,
  }),
}));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const makeSession = (id: string, extra: Partial<SessionMeta> = {}) =>
  ({
    id: id as SessionId,
    machineId: 'machine',
    userId: 'user',
    title: id,
    boardId: 'bd_test',
    createdAt: '2026-10-15T00:00:00Z',
    status: { type: 'running' },
    ...extra,
  }) as SessionMeta;

const testBoard = (extra: Partial<BoardMeta> = {}) => {
  const board = normalizeBoardMeta({
    version: 1,
    id: 'bd_test',
    name: 'Release',
    purpose: 'Ship it',
    coordinatorSessionId: 'coordinator',
    createdAtMs: 1,
    createdByUserId: 'user',
    ...extra,
  });
  if (!board) throw new Error('Invalid fixture');
  return board;
};

/** A catalog writer over an in-memory row map, the shape `WorkspaceCatalogWriteDeps` needs. */
function catalogRuntime(rows = new Map<string, { key: readonly unknown[]; value: unknown }>()) {
  const runtime = {
    workspaceId: 'ws',
    workspaceSlug: 'ws',
    accountId: 'user',
    repo: {
      openFlockDoc: async () => ({
        flock: { scan: () => rows.values() },
        syncOnce: async () => {},
      }),
    },
    writer: {
      flockRowPut: async (_doc: string, key: readonly unknown[], value: unknown) => {
        rows.set(JSON.stringify(key), { key, value });
      },
      flockRowDelete: async (_doc: string, key: readonly unknown[]) => {
        rows.delete(JSON.stringify(key));
      },
    },
  } as unknown as WorkspaceRuntime;
  const board = (id: string) => rows.get(JSON.stringify(['board', id]))?.value as BoardMeta;
  return { runtime, rows, board };
}

/** Session actions read the platform seam; nothing here reaches a hosted service. */
const testPlatform: PlatformProvider = {
  kind: 'cloud',
  identity: {
    session: createStaticStore({ status: 'authenticated', user: { id: 'user', name: 'User', email: 'user@example.com' } }),
    signOut: async () => {},
  },
  workspaces: {
    state: createStaticStore({ status: 'ready', workspaces: [], activeWorkspaceId: null }),
    setActive: async () => {},
  },
  capabilities: CLOUD_PLATFORM_CAPABILITIES,
  cloudApi: {
    useQuery: () => undefined,
    useMutation: () => async () => ({}),
    useAction: () => async () => undefined,
  } as unknown as CloudApi,
  sync: { mode: 'cloud' },
};

/**
 * A workspace runtime over real Session metadata (a `LoroRepo`) and in-memory
 * catalog rows. A metadata write to a room in `failing` is refused, the way a
 * full disk or a lost lease would.
 */
async function boardRuntime(sessions: readonly SessionMeta[]) {
  const repo = await LoroRepo.create({});
  for (const session of sessions) await repo.upsertDocMeta(getSessionRoomId(session.id), session);
  const catalog = catalogRuntime();
  const failing = new Set<string>();
  const runtime = {
    ...catalog.runtime,
    repo: {
      openFlockDoc: catalog.runtime.repo.openFlockDoc,
      listDoc: (query: Parameters<typeof repo.listDoc>[0]) => repo.listDoc(query),
      getDocMeta: (id: string) => repo.getDocMeta(id),
      flush: async () => {},
    },
    writer: {
      ...catalog.runtime.writer,
      upsertDocMeta: async (id: string, patch: Partial<SessionMeta>) => {
        if (failing.has(id)) throw new Error('disk full');
        await repo.upsertDocMeta(id, patch);
      },
      deleteDoc: (id: string) => repo.deleteDoc(id),
    },
    readSessionOperationTargets: (
      id: SessionId,
      operation: Parameters<WorkspaceRuntime['readSessionOperationTargets']>[1]
    ) => readSessionOperationTargets(repo, id, operation),
    ensureDocStream: async () => {},
    releaseSessionStore: async () => {},
  } as unknown as WorkspaceRuntime;
  return {
    runtime,
    board: catalog.board,
    failing,
    meta: async (id: string) =>
      (await repo.getDocMeta(getSessionRoomId(id as SessionId)))?.meta as SessionMeta,
    destroy: () => repo.destroy(),
  };
}

function workspaceStore(runtime: WorkspaceRuntime) {
  const store = createStore();
  store.set(runtimeAtom, runtime);
  store.set(userAtom, { id: 'user', name: 'User', email: 'user@example.com' });
  store.set(currentWorkspaceIdAtom, 'ws' as WorkspaceId);
  store.set(currentWorkspaceSlugAtom, 'ws');
  store.set(localProbeResultAtom, { ok: true, machineId: 'machine' });
  return store;
}

async function mount(node: React.ReactNode) {
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  await act(async () =>
    root.render(<PlatformContext.Provider value={testPlatform}>{node}</PlatformContext.Provider>)
  );
  return {
    host,
    async unmount() {
      await act(async () => root.unmount());
      host.remove();
    },
  };
}

/**
 * The desktop's IPC as this machine's agent service would answer it: Board
 * directory listings by area, and member files as `data:` URLs.
 */
function installIpc(answers: Record<string, unknown>) {
  const requests: { method?: string; params?: unknown }[] = [];
  const target = window as unknown as Record<string, unknown>;
  target.__LODY_ELECTRON__ = true;
  target.ipc = {
    invoke: async (channel: string, message: Record<string, unknown>) => {
      if (channel === 'machineRpc.send') {
        requests.push(message);
        const params = message.params as { area: string };
        return { ok: true, result: answers[`${String(message.method)}:${params.area}`] };
      }
      if (channel === 'machineRpc.openMemberFile') {
        requests.push({ method: 'openMemberFile', params: message });
        const body = answers[`file:${String(message.path)}`];
        return typeof body === 'string'
          ? { ok: true, url: `data:text/plain,${encodeURIComponent(body)}`, sizeBytes: body.length }
          : {
              ok: false,
              error: `ENOENT: no such file or directory, open '/data/boards/ws/bd_test/${String(message.path)}'`,
            };
      }
      if (channel === 'machineRpc.saveMemberFile') {
        requests.push({ method: 'saveMemberFile', params: message });
        return { ok: true, saved: true, path: `/downloads/${String(message.fileName)}` };
      }
      throw new Error(`unexpected IPC ${channel}`);
    },
    on: () => () => {},
    send: () => {},
  };
  return {
    requests,
    remove() {
      delete target.__LODY_ELECTRON__;
      delete target.ipc;
    },
  };
}

async function typeInto(input: HTMLInputElement | HTMLTextAreaElement, value: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(input), 'value')!.set!.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

async function submitForm() {
  await act(async () => {
    document
      .querySelector('form')!
      .dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
  });
}

const live = (session: SessionMeta, status: SessionStatus) => ({
  [session.id]: {
    kind: 'session' as const,
    sessionId: session.id,
    machineId: session.machineId,
    instanceId: 'instance' as never,
    updatedAt: 1000,
    status,
  },
});

describe('Board side panel', () => {
  it('leaves the card unmarked until its metadata belongs to a Board', async () => {
    const store = createStore();
    const thread = makeSession('thread', { boardId: undefined, lastMessageAt: 20, lastReadAt: 20 });
    const child = makeSession('child', {
      boardId: undefined,
      openedBySessionId: thread.id,
      awaitingUserSince: 30,
    });
    const view = await mount(
      <Provider store={store}>
        <BoardThreadStatusCard sessionId={thread.id} />
      </Provider>
    );
    const marks = () =>
      view.host.querySelector(
        '[data-session-row-indicator], svg.lucide-check, svg.lucide-circle-slash'
      );
    try {
      expect(marks()).toBeNull();
      await act(async () => {
        store.set(sessionMetaCacheAtom, {
          [getSessionRoomId(thread.id)]: thread,
          [getSessionRoomId(child.id)]: child,
        });
        store.set(lodyPresenceNowMsAtom, 1000);
        store.set(lodyPresenceSyncStateAtom, 'synced');
        store.set(lodyPresenceStatesAtom, {
          machine: {
            kind: 'machine',
            machineId: thread.machineId,
            instanceId: 'test' as never,
            updatedAt: 1000,
          },
        });
      });
      expect(marks()).toBeNull();
      await act(async () =>
        store.set(sessionMetaCacheAtom, {
          [getSessionRoomId(thread.id)]: { ...thread, boardId: 'bd_test' as never },
          [getSessionRoomId(child.id)]: child,
        })
      );
      expect(view.host.querySelector('svg.lucide-check')).not.toBeNull();
      await act(async () =>
        store.set(sessionMetaCacheAtom, {
          [getSessionRoomId(thread.id)]: thread,
          [getSessionRoomId(child.id)]: child,
        })
      );
      expect(marks()).toBeNull();
    } finally {
      await view.unmount();
    }
  });

  it('does not commit card renders for unrelated activity or unchanged family status', async () => {
    const store = createStore();
    const thread = makeSession('thread', { lastMessageAt: 20, lastReadAt: 20 });
    const child = makeSession('child', { openedBySessionId: thread.id });
    const unrelated = makeSession('unrelated');
    const outside = makeSession('outside', { boardId: undefined });
    const sessions = [thread, child, unrelated, outside];
    store.set(
      sessionMetaCacheAtom,
      Object.fromEntries(sessions.map((entry) => [getSessionRoomId(entry.id), entry]))
    );
    const online = {
      machine: {
        kind: 'machine' as const,
        machineId: thread.machineId,
        instanceId: 'test' as never,
        updatedAt: 1000,
      },
    };
    store.set(lodyPresenceNowMsAtom, 1000);
    store.set(lodyPresenceSyncStateAtom, 'synced');
    store.set(lodyPresenceStatesAtom, online);
    let commits = 0;
    const view = await mount(
      <Provider store={store}>
        <Profiler
          id="thread-card"
          onRender={() => {
            commits++;
          }}
        >
          <BoardThreadStatusCard sessionId={thread.id} />
        </Profiler>
      </Provider>
    );
    try {
      expect(view.host.querySelector('svg.lucide-check')).not.toBeNull();
      const initialCommits = commits;
      await act(async () =>
        store.set(lodyPresenceStatesAtom, {
          ...online,
          ...live(unrelated, { type: 'requestPermission' } as SessionStatus),
        })
      );
      expect(commits).toBe(initialCommits);
      for (const target of [outside, unrelated]) {
        await act(async () =>
          store.set(
            sessionMetaCacheAtom,
            Object.fromEntries(
              sessions.map((entry) => [
                getSessionRoomId(entry.id),
                entry.id === target.id ? { ...entry, title: 'New title' } : entry,
              ])
            )
          )
        );
        expect(commits).toBe(initialCommits);
      }
      expect(view.host.querySelector('svg.lucide-check')).not.toBeNull();
      await act(async () =>
        store.set(lodyPresenceStatesAtom, {
          ...online,
          ...live(child, { type: 'running' } as SessionStatus),
        })
      );
      expect(view.host.querySelector('[data-session-working-indicator]')).not.toBeNull();
      expect(view.host.querySelector('svg.lucide-check')).toBeNull();
      const workingCommits = commits;
      // A fresh presence object with the same rendered status must not commit again.
      await act(async () =>
        store.set(lodyPresenceStatesAtom, {
          ...online,
          ...live(child, { type: 'running' } as SessionStatus),
        })
      );
      expect(commits).toBe(workingCommits);
      await act(async () =>
        store.set(lodyPresenceStatesAtom, {
          ...online,
          ...live(child, { type: 'requestPermission' } as SessionStatus),
        })
      );
      expect(view.host.querySelector('[data-session-working-indicator]')).toBeNull();
      expect(view.host.querySelector('[data-session-row-indicator] svg')).not.toBeNull();
    } finally {
      await view.unmount();
    }
  });

  it('in low-stimulus mode moves a card only for the work of its own thread', async () => {
    const store = createStore();
    store.set(experimentalFeaturesEnabledAtom, true);
    store.set(lowStimulusExperimentEnabledAtom, true);
    const thread = makeSession('thread', { lastMessageAt: 20, lastReadAt: 20 });
    const child = makeSession('child', { openedBySessionId: thread.id });
    store.set(
      sessionMetaCacheAtom,
      Object.fromEntries([thread, child].map((entry) => [getSessionRoomId(entry.id), entry]))
    );
    const online = {
      machine: {
        kind: 'machine' as const,
        machineId: thread.machineId,
        instanceId: 'test' as never,
        updatedAt: 1000,
      },
    };
    store.set(lodyPresenceNowMsAtom, 1000);
    store.set(lodyPresenceSyncStateAtom, 'synced');
    store.set(lodyPresenceStatesAtom, {
      ...online,
      ...live(child, { type: 'running' } as SessionStatus),
    });
    const view = await mount(
      <Provider store={store}>
        <BoardThreadStatusCard sessionId={thread.id} />
      </Provider>
    );
    const mark = () =>
      view.host
        .querySelector('[data-session-working-indicator]')
        ?.getAttribute('data-session-working-indicator');
    try {
      expect(mark()).toBe('still');
      await act(async () =>
        store.set(lodyPresenceStatesAtom, {
          ...online,
          ...live(thread, { type: 'running' } as SessionStatus),
        })
      );
      expect(mark()).toBe('');
    } finally {
      await view.unmount();
      localStorage.clear();
    }
  });

  it('shows a card as complete only after its entire visible family settles', async () => {
    const store = createStore();
    const thread = makeSession('thread', { lastMessageAt: 20, lastReadAt: 20 });
    const child = makeSession('child', {
      openedBySessionId: thread.id,
      machineId: 'remote' as never,
    });
    const tab = makeSession('tab', { parentSessionId: child.id });
    const unrelated = makeSession('unrelated', { awaitingUserSince: 30 });
    const otherBoard = makeSession('other-board', {
      boardId: 'bd_other' as never,
      openedBySessionId: thread.id,
      awaitingUserSince: 30,
    });
    const sessions = [thread, child, tab, unrelated, otherBoard];
    const setSessions = (entries = sessions) =>
      store.set(
        sessionMetaCacheAtom,
        Object.fromEntries(entries.map((entry) => [getSessionRoomId(entry.id), entry]))
      );
    setSessions();
    const online = {
      machine: {
        kind: 'machine' as const,
        machineId: thread.machineId,
        instanceId: 'test' as never,
        updatedAt: 1000,
      },
      remote: {
        kind: 'machine' as const,
        machineId: child.machineId,
        instanceId: 'test' as never,
        updatedAt: 1000,
      },
    };
    store.set(lodyPresenceNowMsAtom, 1000);
    store.set(lodyPresenceSyncStateAtom, 'synced');
    store.set(lodyPresenceStatesAtom, online);
    vi.useFakeTimers();
    const view = await mount(
      <Provider store={store}>
        <BoardThreadStatusCard sessionId={thread.id} />
      </Provider>
    );
    const check = () => view.host.querySelector('svg.lucide-check');
    const working = () => view.host.querySelector('[data-session-working-indicator]');
    const waiting = () => view.host.querySelector('[data-session-row-indicator] svg');
    try {
      expect(check()).not.toBeNull();
      // Both opened sessions and their Tabs participate, including live phase changes.
      for (const member of [child, tab]) {
        for (const status of [
          { type: 'running' },
          { type: 'initializing' },
          { type: 'running', phase: 'finalizing' },
        ] as SessionStatus[]) {
          await act(async () =>
            store.set(lodyPresenceStatesAtom, { ...online, ...live(member, status) })
          );
          expect(check()).toBeNull();
          expect(working()).not.toBeNull();
        }
        await act(async () =>
          store.set(lodyPresenceStatesAtom, {
            ...online,
            ...live(thread, { type: 'running' } as SessionStatus),
            ...live(member, { type: 'requestPermission' } as SessionStatus),
          })
        );
        expect(check()).toBeNull();
        expect(waiting()).not.toBeNull();
        expect(working()).toBeNull();
      }
      await act(async () => {
        store.set(lodyPresenceStatesAtom, online);
        setSessions(
          sessions.map((member) =>
            member.id === child.id ? { ...member, awaitingUserSince: 30 } : member
          )
        );
      });
      expect(check()).toBeNull();
      expect(waiting()).not.toBeNull();
      await act(async () => vi.advanceTimersByTime(WORKING_HAND_OVER_MS));
      await act(async () =>
        setSessions(
          sessions.map((member) =>
            member.id === child.id ? { ...member, collaborationStopped: true } : member
          )
        )
      );
      expect(check()).toBeNull();
      expect(view.host.querySelector('svg.lucide-circle-slash')).not.toBeNull();
      await act(async () => setSessions());
      expect(check()).not.toBeNull();
      // Fresh heartbeats keep members online while the transport is not synced
      // (a local-only workspace stays idle).
      for (const state of ['idle', 'connecting', 'disconnected'] as const) {
        await act(async () => store.set(lodyPresenceSyncStateAtom, state));
        expect(check()).not.toBeNull();
      }
      await act(async () => {
        store.set(lodyPresenceSyncStateAtom, 'synced');
        store.set(lodyPresenceStatesAtom, { machine: online.machine });
      });
      expect(check()).toBeNull();
      await act(async () => store.set(lodyPresenceStatesAtom, online));
      expect(check()).not.toBeNull();
      await act(async () =>
        setSessions(
          sessions.map((member) =>
            member.id === thread.id
              ? {
                  ...member,
                  latestUserMsgId: 'later-receipt',
                  lastHandledUserMsgId: 'later-receipt',
                  lastMessageAt: 40,
                  lastReadAt: 40,
                }
              : member
          )
        )
      );
      expect(check()).not.toBeNull();
      await act(async () =>
        setSessions(
          sessions.map((member) =>
            member.id === child.id ? { ...member, lastMessageAt: 50 } : member
          )
        )
      );
      // Unopened child results do not hold the parent card's completion mark hostage.
      expect(check()).not.toBeNull();
      expect(view.host.querySelector('[data-session-unread-dot]')).toBeNull();
      await act(async () =>
        setSessions(
          sessions.map((member) =>
            member.id === thread.id ? { ...member, lastMessageAt: 50 } : member
          )
        )
      );
      expect(check()).toBeNull();
      expect(view.host.querySelector('[data-session-unread-dot]')).not.toBeNull();
    } finally {
      await view.unmount();
      vi.useRealTimers();
    }
  });

  it('lists members from metadata and presence, groups them, and opens one in the panel', async () => {
    const store = createStore();
    const coordinator = makeSession('coordinator', { boardRole: 'coordinator' });
    const root = makeSession('root', { lastMessageAt: 50 });
    const tab = makeSession('review', { parentSessionId: root.id });
    const waiting = makeSession('waiting', { awaitingUserSince: 20, lastMessageAt: 10 });
    const answered = makeSession('answered', {
      awaitingUserSince: 10,
      lastMessageAt: 20,
      lastReadAt: 10,
    });
    const stopped = makeSession('stopped-child', { openedBySessionId: 'halted' as SessionId });
    const halted = makeSession('halted', { boardId: undefined, collaborationStopped: true });
    const other = makeSession('other', { boardId: 'bd_other' as never });
    const sessions = [coordinator, root, tab, waiting, answered, stopped, halted, other];
    store.set(
      sessionMetaCacheAtom,
      Object.fromEntries(sessions.map((entry) => [getSessionRoomId(entry.id), entry]))
    );
    store.set(lodyPresenceNowMsAtom, 1000);
    store.set(lodyPresenceStatesAtom, live(root, { type: 'running' } as SessionStatus));
    const opened: (string | null)[] = [];
    function Panel() {
      const [openThreadId, setOpenThreadId] = useState<SessionId | null>(null);
      return (
        <BoardSidePanel
          board={testBoard()}
          openThreadId={openThreadId}
          onOpenThread={(thread) => {
            opened.push(thread?.id ?? null);
            setOpenThreadId(thread?.id ?? null);
          }}
          onShowInPage={() => {}}
          onOpenThreadFull={() => {}}
          renderThread={(thread, controls) => (
            <BoardThreadPaneView title={thread.title ?? ''} {...controls}>
              <p data-thread-surface={thread.id}>{thread.title}</p>
            </BoardThreadPaneView>
          )}
          onArchived={() => {}}
        />
      );
    }
    const view = await mount(
      <Provider store={store}>
        <Panel />
      </Provider>
    );
    try {
      const ids = () =>
        [...view.host.querySelectorAll('[data-scope-item="row"]')].map((row) =>
          row.getAttribute('data-id')
        );
      const groups = () =>
        [...view.host.querySelectorAll('button[aria-expanded]')].map(
          (button) => button.textContent
        );
      // The coordinator is the Board itself; a stopped opener stops its member;
      // stale durable status never reads as work. A thread and its Tab stay
      // together under the thread's strongest state.
      expect(ids()).toEqual(['stopped-child', 'waiting', 'root', 'review', 'answered']);
      expect(groups()).toEqual(['Needs you2', 'Working2', 'Idle1']);
      // Rows carry sidebar marks: ✋ waiting, the working grid, the unread dot.
      const mark = (id: string) => {
        const row = view.host.querySelector(`[data-id="${id}"]`);
        if (row?.querySelector('[data-session-working-indicator]')) return 'working';
        if (row?.querySelector('[data-session-unread-dot]')) return 'unread';
        if (row?.querySelector('[data-session-row-indicator] svg')) return 'waiting';
        return null;
      };
      expect(['waiting', 'root', 'answered', 'review'].map(mark)).toEqual([
        'waiting',
        'working',
        'unread',
        null,
      ]);
      const rootRow = view.host.querySelector('[data-id="root"]');
      await act(async () => store.set(lodyPresenceStatesAtom, {}));
      expect(groups()).toEqual(['Needs you2', 'Idle3']);
      // Finishing moves the row from Working to Idle without remounting it, so its
      // mark sees working end and collapses into the unread dot as a sidebar row does.
      expect(view.host.querySelector('[data-id="root"]')).toBe(rootRow);
      expect(mark('root')).toBe('unread');
      // Read: the dot goes, as a sidebar row's does.
      await act(async () =>
        store.set(sessionMetaCacheAtom, (cache) => ({
          ...cache,
          [getSessionRoomId(answered.id)]: { ...answered, lastReadAt: 20 },
        }))
      );
      expect(mark('answered')).toBeNull();
      await act(async () =>
        view.host.querySelector<HTMLButtonElement>('[data-id="review"]')?.click()
      );
      expect(opened).toEqual(['review']);
      expect(view.host.querySelector('[data-thread-surface="review"]')).not.toBeNull();
      await act(async () =>
        view.host.querySelector<HTMLButtonElement>('button[aria-label="Back to threads"]')?.click()
      );
      expect(view.host.querySelector('[data-thread-surface]')).toBeNull();
      const filesTab = [...view.host.querySelectorAll('[role="tab"]')].find(
        (node) => node.textContent === 'Board files'
      ) as HTMLElement;
      await act(async () => filesTab.click());
      await act(async () =>
        view.host.querySelector<HTMLButtonElement>('[data-id="notes"]')?.click()
      );
      expect(view.host.querySelector('textarea')?.value).toBe('# Shared');
    } finally {
      await view.unmount();
    }
  });

  it('shows a coordinator Tab in the page instead of a second conversation in the panel', async () => {
    const store = createStore();
    const coordinator = makeSession('coordinator', { boardRole: 'coordinator' });
    // Contained Tabs inherit the Board, so the coordinator's own Tabs are threads too.
    const coordinatorTab = makeSession('coordinator-tab', { parentSessionId: coordinator.id });
    const sideChat = makeSession('side-chat', {
      parentSessionId: coordinator.id,
      childSessionPlacement: 'side-panel',
    });
    const thread = makeSession('thread');
    store.set(
      sessionMetaCacheAtom,
      Object.fromEntries(
        [coordinator, coordinatorTab, sideChat, thread].map((entry) => [
          getSessionRoomId(entry.id),
          entry,
        ])
      )
    );
    /**
     * The coordinator's page as far as conversation surfaces go: it mounts the
     * coordinator, its Tabs and Side Chats, and shows the one selected; the
     * Board panel renders only what it opens itself.
     */
    function CoordinatorPage() {
      const [selected, setSelected] = useState<string>(coordinator.id);
      const [panelThreadId, setPanelThreadId] = useState<SessionId | null>(null);
      return (
        <>
          {[coordinator, coordinatorTab, sideChat].map((session) => (
            <section
              key={session.id}
              data-chat-surface={session.id}
              hidden={session.id !== selected}
            />
          ))}
          <BoardSidePanel
            board={testBoard()}
            openThreadId={panelThreadId}
            onOpenThread={(session) => setPanelThreadId(session?.id ?? null)}
            onShowInPage={(session) => setSelected(session.id)}
            onOpenThreadFull={() => {}}
            renderThread={(session) => <section data-chat-surface={session.id} />}
            requestedThreadId={null}
            onThreadRequestDone={() => {}}
            onArchived={() => {}}
          />
        </>
      );
    }
    const view = await mount(
      <Provider store={store}>
        <CoordinatorPage />
      </Provider>
    );
    const surfaces = (id: string) =>
      view.host.querySelectorAll(`[data-chat-surface="${id}"]`).length;
    const visible = () =>
      [...view.host.querySelectorAll('[data-chat-surface]:not([hidden])')].map((node) =>
        node.getAttribute('data-chat-surface')
      );
    const open = (id: string) =>
      act(async () => view.host.querySelector<HTMLButtonElement>(`[data-id="${id}"]`)?.click());
    try {
      await open(coordinatorTab.id);
      expect(surfaces(coordinatorTab.id)).toBe(1);
      expect(visible()).toEqual([coordinatorTab.id]);
      await open(sideChat.id);
      expect(surfaces(sideChat.id)).toBe(1);
      expect(visible()).toEqual([sideChat.id]);
      await open(thread.id);
      expect(surfaces(thread.id)).toBe(1);
      expect(visible()).toEqual([sideChat.id, thread.id]);
    } finally {
      await view.unmount();
    }
  });

  it('opens a palette entry where its row opens it, so a coordinator Tab is mounted once', async () => {
    const store = createStore();
    const coordinator = makeSession('coordinator', { boardRole: 'coordinator' });
    const coordinatorTab = makeSession('coordinator-tab', { parentSessionId: coordinator.id });
    const sideChat = makeSession('side-chat', {
      parentSessionId: coordinator.id,
      childSessionPlacement: 'side-panel',
    });
    const thread = makeSession('thread');
    store.set(
      sessionMetaCacheAtom,
      Object.fromEntries(
        [coordinator, coordinatorTab, sideChat, thread].map((entry) => [
          getSessionRoomId(entry.id),
          entry,
        ])
      )
    );
    const board = testBoard();
    /** The coordinator's page after the palette's `?board=1&boardThread=…` left the URL. */
    function CoordinatorPage({ boardThread }: { boardThread: string }) {
      const [selected, setSelected] = useState<string>(coordinator.id);
      const [panelThreadId, setPanelThreadId] = useState<SessionId | null>(null);
      const [request, setRequest] = useState<SessionId | null>(boardThread as SessionId);
      return (
        <>
          {[coordinator, coordinatorTab, sideChat].map((session) => (
            <section
              key={session.id}
              data-chat-surface={session.id}
              hidden={session.id !== selected}
            />
          ))}
          <BoardSidePanel
            board={board}
            openThreadId={panelThreadId}
            onOpenThread={(session) => setPanelThreadId(session?.id ?? null)}
            onShowInPage={(session) => setSelected(session.id)}
            onOpenThreadFull={() => {}}
            renderThread={(session) => <section data-chat-surface={session.id} />}
            requestedThreadId={request}
            onThreadRequestDone={() => setRequest(null)}
          />
        </>
      );
    }
    for (const [member, shown] of [
      [coordinatorTab, [coordinatorTab.id]],
      [sideChat, [sideChat.id]],
      [thread, [coordinator.id, thread.id]],
    ] as const) {
      const search = boardMemberEntrySearch(board, member.id);
      expect(search).toMatchObject({ board: true, boardThread: member.id });
      const view = await mount(
        <Provider store={store}>
          <CoordinatorPage boardThread={search.boardThread!} />
        </Provider>
      );
      try {
        expect(view.host.querySelectorAll(`[data-chat-surface="${member.id}"]`)).toHaveLength(1);
        expect(
          [...view.host.querySelectorAll('[data-chat-surface]:not([hidden])')].map((node) =>
            node.getAttribute('data-chat-surface')
          )
        ).toEqual(shown);
      } finally {
        await view.unmount();
      }
    }
  });

  it('shows the Board directory in the session file tree and previews a file through the local agent', async () => {
    // jsdom lays nothing out; give the tree's scroll viewport a height, as the
    // file tree's own suite does, so its virtual rows mount.
    vi.stubGlobal(
      'ResizeObserver',
      class {
        observe() {}
        unobserve() {}
        disconnect() {}
      }
    );
    const offsetHeight = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'offsetHeight');
    Object.defineProperty(HTMLElement.prototype, 'offsetHeight', {
      configurable: true,
      get(this: HTMLElement) {
        return this.hasAttribute('data-radix-scroll-area-viewport') ? 400 : 0;
      },
    });
    const store = createStore();
    store.set(currentWorkspaceIdAtom, 'ws' as WorkspaceId);
    store.set(localProbeResultAtom, { ok: true, machineId: 'laptop' });
    // No `files` row yet: the coordinator's machine keeps the directory.
    const coordinator = makeSession('coordinator', {
      boardRole: 'coordinator',
      machineId: 'devnuc',
    });
    store.set(sessionMetaCacheAtom, { [getSessionRoomId(coordinator.id)]: coordinator });
    const ipc = installIpc({
      'board/files-list:files': {
        entries: [
          { path: 'design/plan.md', sizeBytes: 22, modifiedAtMs: 1 },
          { path: 'design/mock.sketch', sizeBytes: 4096, modifiedAtMs: 1 },
        ],
        // The area holds more than the listing limit.
        truncated: true,
      },
      'file:files/design/plan.md': '# Plan\n\nShip it.',
    });
    const view = await mount(
      <Provider store={store}>
        <BoardSidePanel
          board={testBoard()}
          openThreadId={null}
          onOpenThread={() => {}}
          onShowInPage={() => {}}
          onOpenThreadFull={() => {}}
          renderThread={() => null}
          requestedThreadId={null}
          onThreadRequestDone={() => {}}
        />
      </Provider>
    );
    try {
      const filesTab = [...view.host.querySelectorAll('[role="tab"]')].find(
        (node) => node.textContent === 'Board files'
      ) as HTMLElement;
      await act(async () => filesTab.click());
      const treeRow = (name: string) =>
        [...view.host.querySelectorAll<HTMLButtonElement>('[role="treeitem"]')].find(
          (row) => row.textContent === name
        );
      // The shared notes lead; the directory follows as the session file tree,
      // its folders built from the listed paths.
      expect(view.host.querySelector('[data-id="notes"]')).not.toBeNull();
      await vi.waitFor(() => expect(treeRow('design')).toBeDefined());
      expect(view.host.textContent).toContain('Only the first 500 files are listed.');
      await act(async () => treeRow('design')?.click());
      expect(
        [...view.host.querySelectorAll('[role="treeitem"]')].map((row) => row.textContent)
      ).toEqual(['design', 'mock.sketch', 'plan.md']);
      await act(async () => treeRow('plan.md')?.click());
      await vi.waitFor(() => expect(view.host.querySelector('h1')?.textContent).toBe('Plan'));
      expect(ipc.requests).toContainEqual({
        method: 'openMemberFile',
        params: {
          workspaceId: 'ws',
          machineId: 'devnuc',
          sessionId: 'coordinator',
          boardId: 'bd_test',
          path: 'files/design/plan.md',
        },
      });

      // A file with no preview is saved to disk from the keeping machine instead.
      await act(async () =>
        view.host.querySelector<HTMLButtonElement>('button[aria-label="Back to files"]')?.click()
      );
      // The folder stays open on the way back.
      await vi.waitFor(() => expect(treeRow('mock.sketch')).toBeDefined());
      await act(async () => treeRow('mock.sketch')?.click());
      expect(view.host.textContent).toContain('No preview for this kind of file.');
      const download = [...view.host.querySelectorAll('button')].find(
        (button) => button.textContent === 'Download'
      ) as HTMLElement;
      await act(async () => download.click());
      expect(ipc.requests).toContainEqual({
        method: 'saveMemberFile',
        params: {
          workspaceId: 'ws',
          machineId: 'devnuc',
          sessionId: 'coordinator',
          boardId: 'bd_test',
          path: 'files/design/mock.sketch',
          fileName: 'mock.sketch',
        },
      });
    } finally {
      await view.unmount();
      ipc.remove();
      vi.unstubAllGlobals();
      if (offsetHeight) Object.defineProperty(HTMLElement.prototype, 'offsetHeight', offsetHeight);
      else delete (HTMLElement.prototype as { offsetHeight?: number }).offsetHeight;
    }
  });

  it('keeps the sessions a thread opened under it, lifted by the strongest state', async () => {
    const view = await mount(
      <BoardThreadListView
        now={new Date(0)}
        threads={[
          {
            id: 'idle',
            title: 'Idle thread',
            status: 'idle',
            detail: '',
            updatedLabel: '',
            updatedAt: 0,
          },
          {
            id: 'parent',
            title: 'Thread',
            status: 'idle',
            detail: '',
            updatedLabel: '',
            updatedAt: 0,
          },
          {
            id: 'reviewer',
            title: 'Reviewer',
            status: 'waiting_user',
            detail: '',
            updatedLabel: '',
            updatedAt: 0,
            depth: 1,
          },
        ]}
        onOpen={() => {}}
      />
    );
    try {
      const sections: [string | null, string[]][] = [];
      for (const node of view.host.querySelectorAll(
        'button[aria-expanded], [data-scope-item="row"]'
      )) {
        if (node.hasAttribute('aria-expanded')) sections.push([node.textContent, []]);
        else sections.at(-1)?.[1].push(node.getAttribute('data-id') ?? '');
      }
      expect(sections).toEqual([
        ['Needs you2', ['parent', 'reviewer']],
        ['Idle1', ['idle']],
      ]);
    } finally {
      await view.unmount();
    }
  });

  describe('low-stimulus mode', () => {
    const thread = (id: string, patch: Partial<BoardThreadItem> = {}): BoardThreadItem => ({
      id,
      title: id,
      status: 'idle',
      detail: '',
      updatedLabel: '',
      updatedAt: 100,
      ...patch,
    });
    const family = (child: Partial<BoardThreadItem>, root: Partial<BoardThreadItem> = {}) => [
      thread('root', { lastReadAt: 200, ...root }),
      thread('child', { depth: 1, ...child }),
    ];
    afterEach(() => localStorage.clear());
    async function mountList(
      threads: BoardThreadItem[],
      lowStimulus = true,
      sendStatuses: Record<string, SessionSendStatus> = {}
    ) {
      const store = createStore();
      store.set(experimentalFeaturesEnabledAtom, lowStimulus);
      store.set(lowStimulusExperimentEnabledAtom, lowStimulus);
      store.set(sessionSendStatusesAtom, sendStatuses);
      const view = await mount(
        <Provider store={store}>
          <BoardThreadListView now={new Date(0)} threads={threads} onOpen={() => {}} />
        </Provider>
      );
      const row = (id: string) => view.host.querySelector(`[data-sidebar-updated-id="${id}"]`);
      return {
        ...view,
        store,
        row,
        mark: (id: string) => row(id)?.querySelector('[data-session-row-indicator]') ?? null,
        headers: () =>
          [
            ...view.host.querySelectorAll(
              'button[aria-expanded]:not([data-session-opened-by-toggle])'
            ),
          ].map((header) => header.textContent),
      };
    }

    it('folds a family into its root, with the disclosure naming what it hides', async () => {
      const view = await mountList([...family({}), thread('child-2', { depth: 1 })]);
      try {
        expect(view.row('root')).not.toBeNull();
        expect(view.row('child')).toBeNull();
        expect(
          view
            .row('root')
            ?.querySelector('[data-session-opened-by-toggle]')
            ?.getAttribute('aria-label')
        ).toContain('2');
        expect(view.headers()).toEqual(['Idle1']);

        await act(async () => {
          view
            .row('root')
            ?.querySelector('[data-session-opened-by-toggle]')
            ?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
        });
        expect(view.row('child')).not.toBeNull();
        expect(view.headers()).toEqual(['Idle3']);
      } finally {
        await view.unmount();
      }
    });

    it('leaves a thread with no family as a plain row', async () => {
      const view = await mountList([thread('alone')]);
      try {
        expect(view.row('alone')?.querySelector('[data-session-opened-by-toggle]')).toBeNull();
      } finally {
        await view.unmount();
      }
    });

    it('draws what a member is waiting for on the root, in the group it lifts the family to', async () => {
      const view = await mountList(family({ status: 'waiting_user' }));
      try {
        expect(view.headers()).toEqual(['Needs you1']);
        expect(view.mark('root')?.querySelector('.lucide-hand')).not.toBeNull();
      } finally {
        await view.unmount();
      }
    });

    it('draws the work of a running member on the root, standing still, under Working', async () => {
      // Its output, older or newer than the root read, waits until it stops.
      for (const updatedAt of [150, 300]) {
        const view = await mountList(family({ status: 'running', unread: true, updatedAt }));
        try {
          expect(view.headers()).toEqual(['Working1']);
          expect(
            view.row('root')!.querySelector('[data-session-working-indicator="still"]')
          ).not.toBeNull();
          expect(view.row('root')!.querySelector('[data-session-unread-dot]')).toBeNull();
        } finally {
          await view.unmount();
        }
      }
    });

    it('moves the mark for the work of the root itself', async () => {
      const view = await mountList(family({}, { status: 'running' }));
      try {
        await act(async () => {
          view.store.set(lodyPresenceNowMsAtom, 1000);
          view.store.set(
            lodyPresenceStatesAtom,
            live(makeSession('root'), { type: 'running' } as SessionStatus)
          );
        });
        expect(
          view.row('root')!.querySelector('[data-session-working-indicator=""]')
        ).not.toBeNull();
      } finally {
        await view.unmount();
      }
    });

    it('draws a failed member on the root', async () => {
      const view = await mountList(family({ status: 'failed' }));
      try {
        expect(view.headers()).toEqual(['Needs you1']);
        expect(view.row('root')?.querySelector('[aria-label="Failed"]')).not.toBeNull();
      } finally {
        await view.unmount();
      }
    });

    it('draws the failed send of a hidden member on the root, above its own unread', async () => {
      const view = await mountList(family({ unread: true, updatedAt: 300 }), true, {
        child: {
          state: 'failed',
          progress: 0,
          sentBytes: 0,
          totalBytes: 0,
          unsentNewConversation: false,
        },
      });
      try {
        expect(view.mark('root')?.getAttribute('data-session-send-state')).toBe('failed');
      } finally {
        await view.unmount();
      }
    });

    it('drops a member unread the read of the root covers, and keeps a newer one', async () => {
      const covered = await mountList(family({ unread: true, updatedAt: 150 }));
      try {
        expect(covered.mark('root')).toBeNull();
      } finally {
        await covered.unmount();
      }
      const newer = await mountList(family({ unread: true, updatedAt: 300 }));
      try {
        expect(newer.mark('root')).not.toBeNull();
      } finally {
        await newer.unmount();
      }
    });

    it('clears newer member output once the root thread has been on screen', async () => {
      // A receipt stops at the root's own last message (100), whenever it was read.
      const view = await mountList(family({ unread: true, updatedAt: 300 }, { lastReadAt: 100 }));
      try {
        expect(view.mark('root')).not.toBeNull();
        await act(async () => view.store.set(setConversationOnScreenAtom, 'root', true, 400));
        expect(view.mark('root')).toBeNull();
        await act(async () => view.store.set(setConversationOnScreenAtom, 'root', false, 500));
        expect(view.mark('root')).toBeNull();
      } finally {
        await view.unmount();
      }
    });

    it('gives the root the strongest state and the output of every hidden member', () => {
      expect(foldedBoardThreadRoot(family({ status: 'running' }), 200).status).toBe('running');
      expect(foldedBoardThreadRoot(family({ status: 'failed' }), 200).status).toBe('failed');
      expect(
        foldedBoardThreadRoot(
          [...family({ status: 'failed' }), thread('child-2', { depth: 1, status: 'running' })],
          200
        ).status
      ).toBe('running');
      expect(
        foldedBoardThreadRoot(family({ status: 'running', unread: true, updatedAt: 300 }), 200)
          .unread
      ).toBe(true);
    });

    it('does not let an archived member speak for the family', () => {
      const root = foldedBoardThreadRoot(
        family({ status: 'waiting_user', archived: true, unread: false }),
        200
      );
      expect(root.status).toBe('idle');
    });

    it('without the mode lists every member flat with its own mark', async () => {
      const view = await mountList(family({ unread: true, updatedAt: 150 }), false);
      try {
        expect(view.row('child')).not.toBeNull();
        expect(view.mark('child')).not.toBeNull();
        expect(view.mark('root')).toBeNull();
        expect(view.row('root')?.querySelector('[data-session-opened-by-toggle]')).toBeNull();
        expect(view.headers()).toEqual(['Idle2']);
      } finally {
        await view.unmount();
      }
    });
  });

  it('keeps Board conversations out of outside lists while Boards are on', () => {
    const coordinator = makeSession('coordinator', { boardRole: 'coordinator' });
    const thread = makeSession('thread');
    const chat = makeSession('chat', { boardId: undefined });
    expect([coordinator, thread, chat].filter((s) => !isBoardSession(s, true))).toEqual([chat]);
    // With the experiment off threads are ordinary sessions again; the coordinator stays the Board's.
    expect([coordinator, thread, chat].filter((s) => !isBoardSession(s, false))).toEqual([
      thread,
      chat,
    ]);
  });

  it('in low-stimulus mode counts a folded family as its panel row does', () => {
    const board = testBoard();
    const root = makeSession('root', { lastMessageAt: 100, lastReadAt: 200 });
    const covered = makeSession('covered', {
      openedBySessionId: 'root' as SessionId,
      lastMessageAt: 150,
      lastReadAt: 100,
    });
    const newer = makeSession('newer', {
      openedBySessionId: 'root' as SessionId,
      lastMessageAt: 300,
      lastReadAt: 100,
    });
    const receiptOnly = (_rootId: string, rootLastReadAt: number | undefined) =>
      rootLastReadAt ?? -Infinity;
    const folded = { isFolded: () => true, readThrough: receiptOnly };
    const unfolded = { isFolded: () => false, readThrough: receiptOnly };
    expect(boardActivity(board, [root, covered], new Map(), folded).hasUnreadMessages).toBe(false);
    expect(boardActivity(board, [root, covered], new Map(), unfolded).hasUnreadMessages).toBe(true);
    expect(boardActivity(board, [root, newer], new Map(), folded).hasUnreadMessages).toBe(true);
    // The root's conversation was on screen after that newer output.
    const seenAfter = { isFolded: () => true, readThrough: () => 400 };
    expect(boardActivity(board, [root, newer], new Map(), seenAfter).hasUnreadMessages).toBe(false);
    // The coordinator's own unread lights the row whatever is folded.
    const coordinator = makeSession('coordinator', { lastMessageAt: 30, lastReadAt: 20 });
    expect(
      boardActivity(board, [coordinator, root, covered], new Map(), folded).hasUnreadMessages
    ).toBe(true);
    // Without the mode the member's own unread lights the row as before.
    expect(boardActivity(board, [root, covered], new Map()).hasUnreadMessages).toBe(true);
  });

  it('in low-stimulus mode counts the work of a folded family member on the Board row', () => {
    const board = testBoard();
    const root = makeSession('root', { lastMessageAt: 100, lastReadAt: 100 });
    const child = makeSession('child', {
      openedBySessionId: 'root' as SessionId,
      lastMessageAt: 300,
      lastReadAt: 100,
    });
    const receiptOnly = (_rootId: string, rootLastReadAt: number | undefined) =>
      rootLastReadAt ?? -Infinity;
    const folded = { isFolded: () => true, readThrough: receiptOnly };
    const live = (id: string, type: SessionStatus['type']) =>
      new Map<string, SessionStatus>([[id, { type } as SessionStatus]]);
    // Its work lights the row; its output newer than the root read counts, running or not.
    expect(boardActivity(board, [root, child], live('child', 'running'), folded)).toEqual({
      isWaitingPermission: false,
      isWorking: true,
      hasUnreadMessages: true,
    });
    expect(
      boardActivity(board, [root, child], live('child', 'requestPermission'), folded)
        .isWaitingPermission
    ).toBe(true);
    // Without the mode as well.
    expect(boardActivity(board, [root, child], live('child', 'running')).isWorking).toBe(true);
  });

  it('marks a Board by its strongest member state', () => {
    const board = testBoard();
    const working = makeSession('working');
    const waiting = makeSession('waiting', {
      awaitingUserSince: 20,
      lastMessageAt: 10,
      lastReadAt: 10,
    });
    const answered = makeSession('answered', {
      awaitingUserSince: 10,
      lastMessageAt: 20,
      lastReadAt: 20,
    });
    const elsewhere = makeSession('elsewhere', { boardId: 'bd_other' as never });
    const running = new Map<string, SessionStatus>([
      [working.id, { type: 'running' } as SessionStatus],
      [elsewhere.id, { type: 'requestPermission' } as SessionStatus],
    ]);
    const idle = { isWaitingPermission: false, isWorking: false, hasUnreadMessages: false };
    expect(boardActivity(board, [answered], new Map())).toEqual(idle);
    expect(boardActivity(board, [answered, working, elsewhere], running)).toEqual({
      ...idle,
      isWorking: true,
    });
    expect(boardActivity(board, [working, waiting], running)).toEqual({
      ...idle,
      isWaitingPermission: true,
      isWorking: true,
    });
    expect(
      boardActivity(
        board,
        [working],
        new Map([[working.id, { type: 'requestPermission' } as SessionStatus]])
      )
    ).toEqual({ ...idle, isWaitingPermission: true, isWorking: true });
    // Any member's unseen output lights the row, the coordinator's too; seen,
    // closed and other Boards' output does not.
    const unseen = makeSession('unseen', { lastMessageAt: 30, lastReadAt: 20 });
    const seen = makeSession('seen', { lastMessageAt: 30, lastReadAt: 30 });
    const closed = makeSession('closed', { lastMessageAt: 30, isTabClosed: true });
    const coordinator = makeSession('coordinator', {
      boardRole: 'coordinator',
      lastMessageAt: 40,
      lastReadAt: 10,
    });
    const foreign = makeSession('foreign', { boardId: 'bd_other' as never, lastMessageAt: 30 });
    expect(boardActivity(board, [seen, closed, foreign], new Map())).toEqual(idle);
    expect(boardActivity(board, [seen, unseen], new Map())).toEqual({
      ...idle,
      hasUnreadMessages: true,
    });
    expect(boardActivity(board, [seen, coordinator], new Map())).toEqual({
      ...idle,
      hasUnreadMessages: true,
    });
  });
});

it('saves Board settings to the catalog row and renames the coordinator with the Board', async () => {
  const env = await boardRuntime([makeSession('coordinator', { boardRole: 'coordinator' })]);
  const store = workspaceStore(env.runtime);
  let closed = false;
  const view = await mount(
    <Provider store={store}>
      <BoardSettingsDialog board={testBoard()} onClose={() => (closed = true)} />
    </Provider>
  );
  try {
    await typeInto(
      document.querySelector<HTMLInputElement>('input[aria-label="Name"]')!,
      ' Launch '
    );
    expect(document.body.textContent).not.toContain('Archive Board');
    await submitForm();
    expect(closed).toBe(true);
    expect(env.board('bd_test')).toMatchObject({ name: 'Launch', purpose: 'Ship it' });
    expect((await env.meta('coordinator')).title).toBe('Launch');
  } finally {
    await view.unmount();
    await env.destroy();
  }
});

it('starts Board settings afresh on another Board, so a draft never saves into it', async () => {
  const boardA = testBoard();
  const boardB = testBoard({ id: 'bd_b' as never, name: 'Docs', coordinatorSessionId: 'coord-b' });
  const env = await boardRuntime([
    makeSession('coordinator', { boardRole: 'coordinator', title: 'Release' }),
    makeSession('coord-b', { boardId: 'bd_b' as never, boardRole: 'coordinator', title: 'Docs' }),
  ]);
  await writeWorkspaceBoard(env.runtime, boardA);
  await writeWorkspaceBoard(env.runtime, boardB);
  const store = workspaceStore(env.runtime);
  let showBoard!: (board: BoardMeta) => void;
  function Page() {
    const [board, setBoard] = useState(boardA);
    showBoard = setBoard;
    return <BoardSettings board={board} onClose={() => {}} onArchived={() => {}} />;
  }
  const view = await mount(
    <Provider store={store}>
      <Page />
    </Provider>
  );
  const nameInput = () => document.querySelector<HTMLInputElement>('input[aria-label="Name"]');
  try {
    await typeInto(nameInput()!, 'Draft for Release');
    // Browser history moves the page to Board B while A's settings are open.
    await act(async () => showBoard(boardB));
    expect(nameInput()?.value).toBe('Docs');
    await submitForm();
    expect(env.board('bd_b')).toMatchObject({ name: 'Docs' });
    expect(env.board('bd_test')).toMatchObject({ name: 'Release' });
    expect((await env.meta('coord-b')).title).toBe('Docs');
  } finally {
    await view.unmount();
    await env.destroy();
  }
});

it('saves the Board instructions from the General page and lists the agents memory', async () => {
  const env = await boardRuntime([makeSession('coordinator', { boardRole: 'coordinator' })]);
  await writeWorkspaceBoard(env.runtime, testBoard());
  const store = workspaceStore(env.runtime);
  const ipc = installIpc({
    'board/files-list:memory': {
      entries: [
        { path: 'decisions.md', sizeBytes: 10, modifiedAtMs: 1 },
        { path: 'MEMORY.md', sizeBytes: 20, modifiedAtMs: 2 },
      ],
      truncated: false,
    },
  });
  // i18next names Chinese `zh_CN`, which Intl does not take as a tag.
  creation.language = 'zh_CN';
  const view = await mount(
    <Provider store={store}>
      <BoardSettings board={env.board('bd_test')} onClose={() => {}} onArchived={() => {}} />
    </Provider>
  );
  try {
    // The instructions sit on General, the page the dialog opens on.
    await typeInto(
      document.querySelector<HTMLTextAreaElement>('textarea[aria-label="Instructions"]')!,
      'Check nmem first.'
    );
    expect(document.body.textContent).toContain('17 / 16,000');
    const memoryPage = [...document.querySelectorAll('nav button')].find(
      (button) => button.textContent === 'Memory'
    ) as HTMLElement;
    await act(async () => memoryPage.click());
    expect(document.querySelector('textarea[aria-label="Instructions"]')).toBeNull();
    // MEMORY.md, the index, leads the memory files.
    expect(
      [...document.querySelectorAll('[data-scope-item="row"]')].map((row) =>
        row.getAttribute('data-id')
      )
    ).toEqual(['MEMORY.md', 'decisions.md']);
    expect(ipc.requests).toContainEqual(
      expect.objectContaining({
        method: 'board/files-list',
        params: { boardId: 'bd_test', sessionId: 'coordinator', area: 'memory' },
      })
    );
    await submitForm();
    expect(env.board('bd_test')).toMatchObject({ instructions: 'Check nmem first.' });
  } finally {
    creation.language = 'en';
    await view.unmount();
    ipc.remove();
    await env.destroy();
  }
});

it('archives and restores a Board with its members, and keeps it where it was when a member fails', async () => {
  const sessions = [
    makeSession('coordinator', { boardRole: 'coordinator' }),
    makeSession('root'),
    makeSession('review', { parentSessionId: 'root' as SessionId }),
    makeSession('second'),
    makeSession('other', { boardId: 'bd_other' as never }),
  ];
  const env = await boardRuntime(sessions);
  await writeWorkspaceBoard(env.runtime, testBoard());
  const store = workspaceStore(env.runtime);
  let lifecycle!: ReturnType<typeof useBoardLifecycle>;
  function Probe() {
    lifecycle = useBoardLifecycle();
    return null;
  }
  const view = await mount(
    <Provider store={store}>
      <Probe />
    </Provider>
  );
  const archived = async () => {
    const metas = await Promise.all(sessions.map((session) => env.meta(session.id)));
    return metas.filter((meta) => meta.isArchived === true);
  };
  const archivedIds = async () => (await archived()).map((meta) => meta.id);
  try {
    // A member refuses: the Board and its coordinator stay active, so every entry
    // (the page's menu follows the coordinator) still offers Archive.
    env.failing.add(getSessionRoomId('second' as SessionId));
    await act(async () => {
      await expect(lifecycle.archiveBoard(testBoard(), sessions)).rejects.toThrow('disk full');
    });
    expect(env.board('bd_test')).not.toHaveProperty('archivedAtMs');
    expect(await archivedIds()).not.toContain('coordinator');
    env.failing.clear();
    await act(async () => lifecycle.archiveBoard(testBoard(), sessions));
    expect(env.board('bd_test').archivedAtMs).toEqual(expect.any(Number));
    expect(await archivedIds()).toEqual(['coordinator', 'root', 'review', 'second']);

    // Restore stops at the refusing member: the Board stays in Archive with its Restore.
    env.failing.add(getSessionRoomId('second' as SessionId));
    const toRestore = await archived();
    await act(async () => {
      await expect(lifecycle.restoreBoard(env.board('bd_test'), toRestore)).rejects.toThrow(
        'disk full'
      );
    });
    expect(env.board('bd_test').archivedAtMs).toEqual(expect.any(Number));
    expect(await archivedIds()).toEqual(['coordinator', 'second']);
    env.failing.clear();
    await act(async () => lifecycle.restoreBoard(env.board('bd_test'), await archived()));
    expect(env.board('bd_test')).not.toHaveProperty('archivedAtMs');
    expect(await archivedIds()).toEqual([]);
  } finally {
    await view.unmount();
    await env.destroy();
  }
});

it('creates a Board from a name alone, with a coordinator that has not been sent anything', async () => {
  const env = await boardRuntime([]);
  const store = workspaceStore(env.runtime);
  store.set(userAtom, { id: 'user', name: 'User', email: 'user@example.com' });
  store.set(agentConfigMetaCacheAtom, {
    config: {
      id: 'config',
      machineId: 'machine',
      cliType: 'builtin',
      agentType: 'claude',
      name: 'Agent',
      prompt: '',
    } as AgentConfigMeta,
  });
  creation.machines = new Map([
    ['machine', { id: 'machine', name: 'Desktop', ownerUserId: 'user' }],
  ]);
  const created: BoardMeta[] = [];
  let actions!: Pick<
    ReturnType<typeof useSessionActions>,
    'deleteSessions' | 'setSessionTabClosed'
  >;
  function Probe() {
    actions = useSessionActions();
    return null;
  }
  const view = await mount(
    <Provider store={store}>
      <Probe />
      <CreateBoardDialog onClose={() => {}} onCreated={(entry) => created.push(entry)} />
    </Provider>
  );
  try {
    expect(document.querySelectorAll('input[type="number"]')).toHaveLength(0);
    await typeInto(document.querySelector('input')!, 'Ship the Board home');
    await submitForm();
    expect(created).toHaveLength(1);
    const board = env.board(created[0]!.id);
    expect(board).toMatchObject({
      name: 'Ship the Board home',
      purpose: '',
      rules: { maxRoundsPerThread: 4, reportHumanTurns: false, executorConstraints: '' },
      files: { machineId: 'machine' },
    });
    // The coordinator exists, belongs to the Board, and has no first message:
    // the user speaks first.
    const coordinator = await env.meta(board.coordinatorSessionId);
    expect(coordinator).toMatchObject({
      boardId: board.id,
      boardRole: 'coordinator',
      title: 'Ship the Board home',
      machineId: 'machine',
    });
    expect(coordinator).not.toHaveProperty('lastMessageAt');

    // Closing its tab keeps it, and the Board with it: a coordinator is never an
    // empty tab to delete, while an ordinary empty tab still is.
    const close = (id: SessionId) =>
      closeSessionTab(id, {
        runtime: env.runtime,
        deleteSessions: actions.deleteSessions,
        setSessionTabClosed: actions.setSessionTabClosed,
      });
    expect(await close(board.coordinatorSessionId)).toBe('closed');
    expect(await env.meta(board.coordinatorSessionId)).toMatchObject({
      boardRole: 'coordinator',
      isTabClosed: true,
    });
    expect(env.board(board.id)).toMatchObject({ coordinatorSessionId: board.coordinatorSessionId });
    await env.runtime.writer.upsertDocMeta(
      getSessionRoomId('empty-tab' as SessionId),
      makeSession('empty-tab', { parentSessionId: board.coordinatorSessionId })
    );
    expect(await close('empty-tab' as SessionId)).toBe('deleted');
    expect(
      isLoroRepoDocDeleted(
        await env.runtime.repo.getDocMeta(getSessionRoomId('empty-tab' as SessionId))
      )
    ).toBe(true);
  } finally {
    await view.unmount();
    creation.machines.clear();
    await env.destroy();
  }
});

it('joins and removes a session through real metadata without altering its ordinary fields', async () => {
  const repo = await LoroRepo.create({});
  const session = makeSession('membership', { boardId: undefined });
  const board = normalizeBoardMeta({
    version: 1,
    id: 'bd_join',
    name: 'Join',
    purpose: 'Ship',
    coordinatorSessionId: 'coordinator',
    createdAtMs: 1,
    createdByUserId: 'user',
  });
  if (!board) throw new Error('Invalid fixture');
  const runtime = {
    repo,
    writer: {
      upsertDocMeta: (id: string, patch: Record<string, unknown>) => repo.upsertDocMeta(id, patch),
    },
  } as Parameters<typeof changeBoardMembership>[0];
  try {
    await repo.upsertDocMeta(getSessionRoomId(session.id), session);
    await changeBoardMembership(runtime, session, board, 100);
    expect((await repo.getDocMeta(getSessionRoomId(session.id)))?.meta).toMatchObject({
      title: session.title,
      boardId: board.id,
      boardJoinedAtMs: 100,
    });
    await changeBoardMembership(runtime, session);
    const meta = (await repo.getDocMeta(getSessionRoomId(session.id)))?.meta;
    expect(meta?.title).toBe(session.title);
    expect(meta).not.toHaveProperty('boardId');
    expect(meta).not.toHaveProperty('boardJoinedAtMs');
    await repo.upsertDocMeta(getSessionRoomId(session.id), {
      boardId: board.id,
      boardRole: 'coordinator',
    });
    await expect(changeBoardMembership(runtime, session)).rejects.toThrow(
      'BOARD_COORDINATOR_FIXED'
    );
    expect((await repo.getDocMeta(getSessionRoomId(session.id)))?.meta?.boardId).toBe(board.id);
  } finally {
    await repo.destroy();
  }
});

it('edits and previews shared notes and retains an unsaved draft on write failure', async () => {
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  let saved = '';
  const onSave = async (text: string) => {
    saved = text;
    throw new Error('disk full');
  };
  try {
    await act(async () => root.render(<BoardNotesEditor notes="# Original" onSave={onSave} />));
    const input = container.querySelector('textarea')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(
        input,
        '# Updated'
      );
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    const button = (label: string) =>
      [...container.querySelectorAll('button')].find((b) => b.textContent === label)!;
    await act(async () => button('Preview').click());
    expect(container.querySelector('h1')?.textContent).toBe('Updated');
    await act(async () => button('Save notes').click());
    expect(saved).toBe('# Updated');
    expect(container.querySelector('[role="alert"]')?.textContent).toContain('draft is retained');
    await act(async () => button('Edit').click());
    expect(container.querySelector('textarea')?.value).toBe('# Updated');
  } finally {
    await act(async () => root.unmount());
    container.remove();
  }
});

/** Fills in and submits "+ New thread"; returns what was handed to `startSession`. */
async function submitNewBoardThread(
  options: { pickRepository?: boolean; roleState?: 'selected' | 'missing' | 'unavailable' } = {}
) {
  const store = createStore();
  const board = normalizeBoardMeta({
    version: 1,
    id: 'bd_new_thread',
    name: 'Release',
    purpose: 'Ship',
    coordinatorSessionId: 'coordinator',
    createdAtMs: 1,
    createdByUserId: 'user',
  });
  if (!board) throw new Error('Invalid fixture');
  store.set(userAtom, { id: 'user', name: 'User', email: 'user@example.com' });
  store.set(currentWorkspaceIdAtom, 'ws' as WorkspaceId);
  store.set(currentWorkspaceSlugAtom, 'ws');
  store.set(runtimeAtom, { workspaceId: 'ws', workspaceSlug: 'ws' } as WorkspaceRuntime);
  const config = {
    id: 'config',
    machineId: 'machine',
    cliType: 'builtin',
    agentType: 'claude',
    name: 'Agent',
    prompt: 'Agent instructions',
  } as AgentConfigMeta;
  store.set(agentConfigMetaCacheAtom, { config });
  creation.machines = new Map([
    ['machine', { id: 'machine', name: 'Desktop', ownerUserId: 'user' }],
  ]);
  if (options.roleState) {
    localStorage.setItem(
      'lody-board-last-agent',
      JSON.stringify({
        machineId: 'machine',
        agent: { agentConfigId: 'config', modelId: 'saved-agent' },
        instanceId: 'target-second',
      })
    );
    creation.roles =
      options.roleState === 'missing'
        ? []
        : [
            normalizeAgentRole({
              v: 2,
              id: 'synthetic-role',
              name: 'Reviewer',
              ownerUserId: 'user',
              visibility: 'private',
              revision: 4,
              createdAt: 1,
              updatedAt: 1,
              targets: [
                {
                  id: 'target-first',
                  machineId: 'machine',
                  agentConfigId: 'config',
                  runConfig: {
                    modelId: 'first-model',
                    memory: { providerId: 'nowledge-mem', memoryId: 'first-memory' },
                  },
                },
                {
                  id: 'target-second',
                  alias: 'Second',
                  machineId: 'machine',
                  agentConfigId: 'config',
                  runConfig: {
                    modelId: 'second-model',
                    memory: { providerId: 'nowledge-mem', memoryId: 'second-memory' },
                  },
                },
              ],
            })!,
          ];
    if (options.roleState === 'unavailable') creation.unavailableTargets.add('target-second');
  }
  const accepted: { payload: SessionToCreate; history: Omit<SessionHistoryInput, 'id'> }[] = [];
  creation.startSession = async (...args: unknown[]) => {
    const [payload, history] = args as [SessionToCreate, Omit<SessionHistoryInput, 'id'>];
    accepted.push({ payload, history });
    return { sessionId: payload.sessionId, historyEntry: { ...history, id: 'first-turn' } };
  };
  function NewThread() {
    const [created, setCreated] = useState(false);
    return created ? (
      <p>Thread accepted</p>
    ) : (
      <CreateBoardDialog
        existingBoard={board!}
        onClose={() => {}}
        onCreated={() => setCreated(true)}
      />
    );
  }
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  try {
    await act(async () =>
      root.render(
        <PlatformContext.Provider value={testPlatform}>
          <Provider store={store}>
            <NewThread />
          </Provider>
        </PlatformContext.Provider>
      )
    );
    await act(async () => {
      const name = document.querySelector('input')!;
      const task = document.querySelector('textarea')!;
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(
        name,
        'Implement notes'
      );
      name.dispatchEvent(new Event('input', { bubbles: true }));
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(
        task,
        'Build shared notes'
      );
      task.dispatchEvent(new Event('input', { bubbles: true }));
    });
    if (options.pickRepository)
      await act(async () => {
        document.querySelector<HTMLButtonElement>('[data-testid="pick-repository"]')!.click();
      });
    await act(async () => {
      document
        .querySelector('form')!
        .dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });
    if (options.roleState === 'missing' || options.roleState === 'unavailable') {
      expect(document.querySelector('[role="alert"]')?.textContent).toContain(
        'The selected Role target is missing or unavailable.'
      );
      expect(accepted).toEqual([]);
    } else expect(container.textContent).toBe('Thread accepted');
    return { board, accepted };
  } finally {
    await act(async () => root.unmount());
    container.remove();
    creation.startSession = undefined;
    creation.machines.clear();
    creation.roles = [];
    creation.unavailableTargets.clear();
    localStorage.removeItem('lody-board-last-agent');
  }
}

it('submits a new Board thread as chat without the coordinator role', async () => {
  const { board, accepted } = await submitNewBoardThread();
  expect(accepted).toHaveLength(1);
  expect(accepted[0]?.payload).toMatchObject({
    boardId: board.id,
    title: 'Implement notes',
    machineId: 'machine',
  });
  expect(accepted[0]?.payload).not.toHaveProperty('boardRole');
  expect(accepted[0]?.payload).not.toHaveProperty('project');
  expect(accepted[0]?.payload.sessionId).not.toBe(board.coordinatorSessionId);
  expect(accepted[0]?.history.inputConfig?.prompt).toContain('Build shared notes');
});

it.each(['selected', 'missing', 'unavailable'] as const)(
  'keeps a Board thread pinned to its exact Role target (%s)',
  async (roleState) => {
    const { accepted } = await submitNewBoardThread({ roleState });
    if (roleState !== 'selected') return;
    expect(accepted[0]?.payload).toMatchObject({
      agentRoleId: 'synthetic-role',
      agentRoleInstanceId: 'target-second',
    });
    expect(accepted[0]?.history.inputConfig).toMatchObject({
      modelId: 'second-model',
      memory: { providerId: 'nowledge-mem', memoryId: 'second-memory' },
      agentRoleSnapshot: { instanceId: 'target-second', revision: 4 },
    });
  }
);

it('starts a new Board thread in a repository from its default branch', async () => {
  const { accepted } = await submitNewBoardThread({ pickRepository: true });
  expect(accepted[0]?.payload.project).toEqual({
    kind: 'github',
    repoFullName: 'owner/web',
    branch: 'release',
  });
});

/** A Board with contained and independently opened members, plus catalog and cached metadata. */
async function boardWithMembers() {
  const sessions = [
    makeSession('coordinator', { boardRole: 'coordinator', title: 'Release' }),
    makeSession('root'),
    makeSession('review', { parentSessionId: 'root' as SessionId }),
    makeSession('opened', { openedBySessionId: 'root' as SessionId }),
  ];
  const env = await boardRuntime(sessions);
  await writeWorkspaceBoard(env.runtime, testBoard());
  const store = workspaceStore(env.runtime);
  store.set(experimentalFeaturesEnabledAtom, true);
  store.set(boardExperimentEnabledAtom, true);
  store.set(
    sessionMetaCacheAtom,
    Object.fromEntries(sessions.map((session) => [getSessionRoomId(session.id), session]))
  );
  const archivedIds = async () =>
    (await Promise.all(sessions.map((session) => env.meta(session.id))))
      .filter((meta) => meta.isArchived === true)
      .map((meta) => meta.id);
  return { env, store, archivedIds };
}

function menuItem(label: string) {
  return [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find(
    (item) => item.textContent === label
  );
}

async function renameTo(name: string) {
  await typeInto(document.querySelector<HTMLTextAreaElement>('[role="dialog"] textarea')!, name);
  const save = [...document.querySelectorAll<HTMLButtonElement>('[role="dialog"] button')].find(
    (button) => button.textContent === 'Save'
  )!;
  await act(async () => save.click());
}

it('renames and archives the whole Board from its page header menu', async () => {
  const { env, store, archivedIds } = await boardWithMembers();
  let left = false;
  // The coordinator page's wiring: the menu's rename and archive act on its Board.
  function Header() {
    const { archive } = useBoardActions();
    const [renaming, setRenaming] = useState<BoardMeta | null>(null);
    return (
      <>
        <SessionHeaderMenu
          session={makeSession('coordinator', { boardRole: 'coordinator' })}
          owner={{ members: [], ownerUserId: 'user', onChangeOwner: () => {} }}
          onCopyUrl={() => {}}
          onRename={() => setRenaming(env.board('bd_test'))}
          onArchive={async () => {
            left = await archive(env.board('bd_test'));
          }}
          t={(_key: string, fallback: string) => fallback}
        />
        <BoardRenameDialog board={renaming} onClose={() => setRenaming(null)} />
      </>
    );
  }
  const view = await mount(
    <Provider store={store}>
      <Header />
    </Provider>
  );
  const openMenu = async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'requestAnimationFrame'] });
    try {
      await act(async () => {
        document
          .querySelector('button[aria-label="More actions"]')!
          .dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0 }));
        await vi.advanceTimersByTimeAsync(40);
      });
    } finally {
      vi.useRealTimers();
    }
  };
  try {
    await openMenu();
    // A Board has no owner of its own, and the menu names the Board.
    expect(menuItem('Change owner')).toBeUndefined();
    expect(menuItem('Rename Chat')).toBeUndefined();
    await act(async () => menuItem('Rename Board')!.click());
    // Another window saves instructions while the rename is open; the rename keeps them.
    await writeWorkspaceBoard(env.runtime, { ...env.board('bd_test'), instructions: 'Use nmem.' });
    await renameTo('Launch');
    expect(env.board('bd_test')).toMatchObject({
      name: 'Launch',
      purpose: 'Ship it',
      instructions: 'Use nmem.',
    });
    expect((await env.meta('coordinator')).title).toBe('Launch');

    await openMenu();
    expect(menuItem('Archive session')).toBeUndefined();
    await act(async () => menuItem('Archive Board')!.click());
    expect(left).toBe(true);
    expect(env.board('bd_test').archivedAtMs).toEqual(expect.any(Number));
    expect(await archivedIds()).toEqual(['coordinator', 'root', 'review', 'opened']);
  } finally {
    await view.unmount();
    await env.destroy();
  }
});

it('asks for a new conversation with the agent chosen in its dialog', async () => {
  const { env, store } = await boardWithMembers();
  const appended: SessionHistoryInput[] = [];
  Object.assign(env.runtime.writer, {
    appendSessionHistory: async (_id: SessionId, turn: SessionHistoryInput) => {
      appended.push(turn);
    },
  });
  const view = await mount(
    <Provider store={store}>
      <SessionHeaderMenu
        session={makeSession('coordinator', { boardRole: 'coordinator' })}
        coordinatorAgent={{
          agentConfigId: 'claude-config' as AgentConfigId,
          modelId: 'claude-opus-5-5',
          configOptionValues: { effort: 'max' },
          memory: { providerId: 'nowledge-mem', memoryId: 'coordinator-memory' },
        }}
        onCopyUrl={() => {}}
        t={(_key: string, fallback: string) => fallback}
      />
    </Provider>
  );
  try {
    vi.useFakeTimers({ toFake: ['setTimeout', 'requestAnimationFrame'] });
    try {
      await act(async () => {
        document
          .querySelector('button[aria-label="More actions"]')!
          .dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0 }));
        await vi.advanceTimersByTimeAsync(40);
      });
    } finally {
      vi.useRealTimers();
    }
    await act(async () => menuItem('Start a new conversation')!.click());
    // Nothing is asked until the user confirms the agent.
    expect(appended).toEqual([]);
    const start = [...document.querySelectorAll<HTMLButtonElement>('[role="dialog"] button')].find(
      (button) => button.textContent === 'Start'
    )!;
    await act(async () => start.click());
    // The divider names the agent and its settings; the memory stays with the turns.
    expect(appended.map(readBoardMaintenance)).toEqual([
      {
        boardId: 'bd_test',
        kind: 'new_conversation',
        trigger: 'manual',
        status: 'requested',
        agent: {
          agentConfigId: 'claude-config',
          modelId: 'claude-opus-5-5',
          configOptionValues: { effort: 'max' },
        },
      },
    ]);
    expect(document.querySelector('[role="dialog"]')).toBeNull();
  } finally {
    await view.unmount();
    await env.destroy();
  }
});

it('shares, renames and archives a Board from its sidebar row controls', async () => {
  const { env, store, archivedIds } = await boardWithMembers();
  creation.boards = [env.board('bd_test')];
  const copied: string[] = [];
  const archived: string[] = [];
  const opened: string[] = [];
  const view = await mount(
    <Provider store={store}>
      <BoardSidebar
        routeSessionId="coordinator"
        boards={[
          {
            id: 'bd_test',
            name: 'Release',
            coordinatorSessionId: 'coordinator' as SessionId,
            activity: { isWaitingPermission: false, isWorking: false, hasUnreadMessages: false },
          },
        ]}
        collapsed={false}
        onToggleCollapsed={() => {}}
        onOpen={(board) => opened.push(board.id)}
        onCreate={() => {}}
        onCopyUrl={(board) => copied.push(board.coordinatorSessionId)}
        onArchived={(board) => archived.push(board.id)}
      />
    </Provider>
  );
  const openRowMenu = async () => {
    await act(async () => {
      document
        .querySelector('[data-id="bd_test"]')!
        .dispatchEvent(
          new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 8, clientY: 8 })
        );
    });
  };
  const press = async (element: Element) => {
    await act(async () => {
      element.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })
      );
    });
  };
  try {
    // Enter on the row opens the Board; on ⋯ inside it, it stays with the button.
    await press(document.querySelector('[data-id="bd_test"] button[aria-label="More actions"]')!);
    expect(opened).toEqual([]);
    await press(document.querySelector('[data-id="bd_test"]')!);
    expect(opened).toEqual(['bd_test']);

    await openRowMenu();
    await act(async () => menuItem('Copy Board URL')!.click());
    expect(copied).toEqual(['coordinator']);

    // Sharing a Board opens the share editor on its coordinator's conversation.
    await openRowMenu();
    await act(async () => menuItem('Share')!.click());
    expect(document.querySelector('[role="dialog"]')?.textContent).toContain('Release');
    await act(async () => {
      document
        .querySelector('[role="dialog"]')!
        .dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });
    expect(document.querySelector('[role="dialog"]')).toBeNull();

    await openRowMenu();
    await act(async () => menuItem('Rename Board')!.click());
    await renameTo('Launch');
    expect(env.board('bd_test').name).toBe('Launch');

    const archiveButton = view.host.querySelector<HTMLButtonElement>(
      '[data-id="bd_test"] button[aria-label="Archive Board"]'
    )!;
    await act(async () => archiveButton.click());
    expect(await archivedIds()).toEqual([]);
    await act(async () => archiveButton.click());
    expect(archived).toEqual(['bd_test']);
    expect(await archivedIds()).toEqual(['coordinator', 'root', 'review', 'opened']);
  } finally {
    creation.boards = [];
    await view.unmount();
    await env.destroy();
  }
});

it.each([false, true])(
  'uses shared archive choice for Board threads (include opened: %s)',
  async (includeOpened) => {
    const sessions = [
      makeSession('coordinator', { boardRole: 'coordinator' }),
      makeSession('root', { openedBySessionId: 'coordinator' as SessionId }),
      makeSession('tab', { parentSessionId: 'root' as SessionId }),
      makeSession('opened', { openedBySessionId: 'root' as SessionId }),
      makeSession('other'),
    ];
    const env = await boardRuntime(sessions);
    const store = workspaceStore(env.runtime);
    store.set(experimentalFeaturesEnabledAtom, true);
    store.set(boardExperimentEnabledAtom, true);
    store.set(
      sessionMetaCacheAtom,
      Object.fromEntries(sessions.map((session) => [getSessionRoomId(session.id), session]))
    );
    let selected: string | null = null;
    let shownInPage: string | null = null;
    const view = await mount(
      <Provider store={store}>
        <SessionArchiveConfirmationDialog />
        <BoardSidePanel
          board={testBoard()}
          openThreadId={null}
          onOpenThread={(session) => {
            selected = session?.id ?? null;
          }}
          onShowInPage={(session) => {
            shownInPage = session.id;
          }}
          onOpenThreadFull={() => {}}
          renderThread={() => null}
          requestedThreadId={null}
          onThreadRequestDone={() => {}}
        />
      </Provider>
    );
    const row = () => view.host.querySelector<HTMLElement>('[data-id="root"]')!;
    const openMenu = () =>
      act(async () =>
        row().dispatchEvent(
          new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 8, clientY: 8 })
        )
      );
    try {
      expect(row().querySelector('[aria-label="Board thread"]')).toBeNull();
      await act(async () =>
        row()
          .querySelector('button[aria-label="More actions"]')!
          .dispatchEvent(
            new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })
          )
      );
      expect(selected).toBeNull();
      await openMenu();
      await act(async () => menuItem('Rename')!.click());
      await renameTo('Renamed thread');
      expect((await env.meta('root')).title).toBe('Renamed thread');
      expect((await env.meta('coordinator')).title).toBe('coordinator');
      await openMenu();
      expect(menuItem('Pin Session')).toBeUndefined();
      expect(menuItem('Unpin Session')).toBeUndefined();
      expect((await env.meta('root')).boardId).toBe('bd_test');
      await openMenu();
      await act(async () => menuItem('Go to Opener Session')!.click());
      expect(shownInPage).toBe('coordinator');
      expect(selected).toBeNull();
      await openMenu();
      await act(async () => menuItem('Archive Session')!.click());
      const archivedIds = async () =>
        (await Promise.all(sessions.map((session) => env.meta(session.id))))
          .filter((session) => session.isArchived)
          .map((session) => session.id);
      const answer = async (label: string) =>
        act(async () => {
          const button = [
            ...document.querySelectorAll<HTMLButtonElement>('[role="alertdialog"] button'),
          ].find((button) => button.textContent === label);
          expect(button).toBeDefined();
          button!.click();
        });
      expect(await archivedIds()).toEqual([]);
      await answer('Cancel');
      expect(await archivedIds()).toEqual([]);
      await openMenu();
      await act(async () => menuItem('Archive Session')!.click());
      await answer(includeOpened ? 'Archive all' : 'Archive this only');
      expect(
        (await Promise.all(sessions.map((session) => env.meta(session.id))))
          .filter((session) => session.isArchived)
          .map((session) => session.id)
      ).toEqual(includeOpened ? ['root', 'tab', 'opened'] : ['root', 'tab']);
      expect(selected).toBeNull();
      // The shared restore action restores only the root and contained Tabs.
      await act(async () =>
        store.set(
          sessionMetaCacheAtom,
          Object.fromEntries(
            await Promise.all(
              sessions.map(async (session) => [
                getSessionRoomId(session.id),
                await env.meta(session.id),
              ])
            )
          )
        )
      );
      await act(async () =>
        [...view.host.querySelectorAll<HTMLButtonElement>('button[aria-expanded]')]
          .find((button) => button.textContent?.startsWith('Archived'))!
          .click()
      );
      await openMenu();
      expect(menuItem('Archive Session')).toBeUndefined();
      await act(async () => menuItem('Restore')!.click());
      expect((await env.meta('root')).isArchived).toBe(false);
      expect((await env.meta('tab')).isArchived).toBe(false);
      expect((await env.meta('opened')).isArchived === true).toBe(includeOpened);
      const otherArchive = view.host.querySelector<HTMLButtonElement>(
        '[data-id="other"] button[aria-label="Archive session"]'
      )!;
      await act(async () => otherArchive.click());
      expect((await env.meta('other')).isArchived).not.toBe(true);
      expect(selected).toBeNull();
      await act(async () =>
        view.host
          .querySelector<HTMLButtonElement>(
            '[data-id="other"] button[aria-label="Confirm Archive session"]'
          )!
          .click()
      );
      expect((await env.meta('other')).isArchived).toBe(true);
      expect(selected).toBeNull();
    } finally {
      await view.unmount();
      await env.destroy();
    }
  }
);

it('keeps the Board selected through its coordinator, threads and contained Tabs', () => {
  const boards = [
    testBoard(),
    testBoard({ id: 'bd_other' as never, coordinatorSessionId: 'other-coordinator' as SessionId }),
  ];
  const selection = (routeSessionId: string | null, routeBoardId?: string, tabBoardId?: string) =>
    resolveSidebarBoardSelection({
      boards,
      routeSessionId,
      routeBoardId,
      tabBoardId,
      tabSessionId: tabBoardId === undefined ? undefined : 'tab',
    });
  // Opening inside the panel leaves the coordinator route unchanged.
  expect(selection('coordinator')).toBe('bd_test');
  expect(selection('thread', 'bd_test')).toBe('bd_test');
  // Opened descendants and contained Tabs are members by their own boardId.
  expect(selection('grandchild', 'bd_test')).toBe('bd_test');
  expect(selection('thread', 'bd_test', 'bd_test')).toBe('bd_test');
  expect(selection('chat', undefined, 'bd_test')).toBe('bd_test');
  expect(selection('thread', 'bd_test', 'bd_other')).toBe('bd_other');
  expect(
    resolveSidebarBoardSelection({
      boards,
      routeSessionId: 'thread',
      routeBoardId: 'bd_test',
      tabSessionId: 'detached-tab',
    })
  ).toBeUndefined();
  expect(selection('chat')).toBeUndefined();
  expect(selection('thread', 'bd_missing')).toBeUndefined();
  expect(selection(null, undefined, 'bd_test')).toBeUndefined();
});

it("opens a child's same-Board parent from both its row and panel header", async () => {
  const parent = makeSession('parent', { title: 'Parent thread' });
  const child = makeSession('child', { title: 'Review', openedBySessionId: parent.id });
  const contained = makeSession('contained', {
    parentSessionId: parent.id,
    openedBySessionId: 'coordinator' as SessionId,
  });
  const coordinator = makeSession('coordinator', { boardRole: 'coordinator' });
  const byId = new Map([parent, child, contained, coordinator].map((entry) => [entry.id, entry]));
  expect(resolveBoardThreadParent(child, (id) => byId.get(id))).toBe(parent);
  expect(resolveBoardThreadParent(contained, (id) => byId.get(id))).toBe(parent);
  expect(
    resolveBoardThreadParent({ ...child, boardId: 'bd_other' as never }, (id) => byId.get(id))
  ).toBeUndefined();
  expect(
    resolveBoardThreadParent({ ...child, openedBySessionId: coordinator.id }, (id) => byId.get(id))
  ).toBeUndefined();
  expect(resolveBoardThreadParent(child, () => undefined)).toBeUndefined();
  expect(formatBoardSessionTitle(parent.title!, child.title!)).toBe('Parent thread › Review');
  const store = createStore();
  store.set(experimentalFeaturesEnabledAtom, true);
  store.set(boardExperimentEnabledAtom, true);
  store.set(
    sessionMetaCacheAtom,
    Object.fromEntries([...byId.values()].map((entry) => [getSessionRoomId(entry.id), entry]))
  );
  function Panel() {
    const [open, setOpen] = useState<SessionId | null>(child.id);
    return (
      <BoardSidePanel
        board={testBoard()}
        openThreadId={open}
        onOpenThread={(entry) => setOpen(entry?.id ?? null)}
        onShowInPage={() => {}}
        onOpenThreadFull={() => {}}
        requestedThreadId={null}
        onThreadRequestDone={() => {}}
        renderThread={(entry, controls) => (
          <BoardThreadPaneView title={entry.title!} {...controls}>
            <p data-open-thread={entry.id}>{entry.title}</p>
          </BoardThreadPaneView>
        )}
      />
    );
  }
  const view = await mount(
    <Provider store={store}>
      <Panel />
    </Provider>
  );
  try {
    expect(view.host.textContent).toContain('Parent thread›Review');
    await act(async () =>
      view.host
        .querySelector<HTMLButtonElement>('[aria-label="Open parent thread: Parent thread"]')!
        .click()
    );
    expect(view.host.querySelector('[data-open-thread="parent"]')).not.toBeNull();
    await act(async () =>
      view.host.querySelector<HTMLButtonElement>('[aria-label="Back to threads"]')!.click()
    );
    const childRow = view.host.querySelector<HTMLElement>('[data-id="child"]')!;
    expect(childRow.textContent).toContain('Parent thread›Review');
    await act(async () =>
      childRow
        .querySelector<HTMLButtonElement>('[aria-label="Open parent thread: Parent thread"]')!
        .click()
    );
    expect(view.host.querySelector('[data-open-thread="parent"]')).not.toBeNull();
    expect(view.host.querySelector('[data-open-thread="child"]')).toBeNull();
  } finally {
    await view.unmount();
  }
});

it('resolves page navigation without duplicating coordinator or parent tabs', () => {
  const board = testBoard();
  const coordinator = makeSession('coordinator', { boardRole: 'coordinator' });
  const thread = makeSession('thread', { openedBySessionId: coordinator.id });
  const tab = makeSession('tab', { parentSessionId: thread.id });
  const child = makeSession('child', { openedBySessionId: thread.id });
  const resolve = (
    pageSession: SessionMeta,
    selectedSession: SessionMeta = pageSession,
    enabled = true
  ) => resolveBoardThreadPageNavigation({ enabled, boards: [board], pageSession, selectedSession });
  const back = { sessionId: coordinator.id, search: { board: true, tab: 'session:coordinator' } };
  expect(resolve(thread)).toEqual({ back, parent: null });
  expect(resolve(thread, thread, false)).toBeNull();
  expect(resolve(makeSession('chat', { boardId: undefined }))).toBeNull();
  expect(resolve(coordinator)).toBeNull();
  expect(
    resolve(coordinator, makeSession('coordinator-tab', { parentSessionId: coordinator.id }))
  ).toBeNull();
  // The catalog id also excludes a coordinator route before its role metadata arrives.
  expect(resolve({ ...coordinator, boardRole: undefined }, tab)).toBeNull();
  expect(resolve(thread, tab)).toEqual({ back, parent: null });
  expect(resolve(child)).toEqual({
    back,
    parent: {
      sessionId: coordinator.id,
      search: { board: true, tab: 'session:coordinator', boardThread: thread.id },
    },
  });
});

it('gates the conversation-header Board mark on the experiment', async () => {
  const store = createStore();
  store.set(experimentalFeaturesEnabledAtom, true);
  store.set(boardExperimentEnabledAtom, true);
  const view = await mount(
    <Provider store={store}>
      <BoardThreadMark />
    </Provider>
  );
  try {
    expect(view.host.querySelector('[aria-label="Board thread"]')).not.toBeNull();
    await act(async () => store.set(boardExperimentEnabledAtom, false));
    expect(view.host.querySelector('[aria-label="Board thread"]')).toBeNull();
  } finally {
    await view.unmount();
  }
});

it('reports archive and removed-project restore failures without changing lifecycle state', async () => {
  const active = makeSession('active');
  const archived = makeSession('archived-local', {
    isArchived: true,
    project: { kind: 'local', localProjectId: 'removed' } as SessionMeta['project'],
  });
  const env = await boardRuntime([active, archived]);
  const store = workspaceStore(env.runtime);
  store.set(sessionMetaCacheAtom, {
    [getSessionRoomId(active.id)]: active,
    [getSessionRoomId(archived.id)]: archived,
  });
  env.failing.add(getSessionRoomId(active.id));
  const view = await mount(
    <Toast.Provider manager={toastManager} timeout={0}>
      <Provider store={store}>
        <BoardSidePanel
          board={testBoard()}
          openThreadId={null}
          onOpenThread={() => {}}
          onShowInPage={() => {}}
          onOpenThreadFull={() => {}}
          renderThread={() => null}
          requestedThreadId={null}
          onThreadRequestDone={() => {}}
        />
      </Provider>
    </Toast.Provider>
  );
  const openMenu = (id: string) =>
    act(async () =>
      view.host
        .querySelector(`[data-id="${id}"]`)!
        .dispatchEvent(
          new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 8, clientY: 8 })
        )
    );
  try {
    await openMenu(active.id);
    await act(async () => menuItem('Archive Session')!.click());
    expect(document.body.textContent).toContain('disk full');
    expect((await env.meta(active.id)).isArchived).not.toBe(true);
    await act(async () =>
      [...view.host.querySelectorAll<HTMLButtonElement>('button[aria-expanded]')]
        .find((button) => button.textContent?.startsWith('Archived'))!
        .click()
    );
    await openMenu(archived.id);
    await act(async () => menuItem('Restore')!.click());
    expect(document.body.textContent).toContain(
      'Re-add this local project to restore its conversations.'
    );
    expect((await env.meta(archived.id)).isArchived).toBe(true);
  } finally {
    await view.unmount();
    await env.destroy();
  }
});

describe('Board schedule scope', () => {
  const definition = (scheduleId: string, boardId?: string) =>
    buildScheduleRegistryRow({
      definition: ScheduleDefinitionSchema.parse({
        scheduleId,
        boardId,
        title: scheduleId,
        ownerId: 'user',
        machineId: 'machine',
        enabled: true,
        activationId: 'activation',
        activeFrom: 0,
        trigger: { kind: 'manual' },
        misfirePolicy: { kind: 'run_once' },
        overlapPolicy: 'queue_one',
        agent: { agentConfigId: 'agent' },
        destination: { kind: 'own_session', epoch: 0 },
        retryPolicy: { dispatchMaxAttempts: 5, dispatchMaxAgeMs: 86400000 },
        createdAt: 0,
        updatedAt: 0,
        createdBy: 'user',
      }),
      prompt: 'Synthetic schedule',
      timeline: [],
    });
  it('lists each schedule only in its owning global or Board surface', () => {
    const global = definition('global');
    const own = definition('own', 'bd_test');
    const other = definition('other', 'bd_other');
    const rows = [global, own, other];
    expect(scheduleRowsForBoard(rows)).toEqual([global]);
    expect(scheduleRowsForBoard(rows, 'bd_test')).toEqual([own]);
    expect(scheduleRowsForBoard(rows, 'bd_other')).toEqual([other]);
  });
  it('selects the first usable deterministic id in the current epoch, ignoring unrelated scheduleId matches', () => {
    const row = definition('own', 'bd_test');
    const zeroId = scheduleOwnSessionId('own', 0);
    const nextId = scheduleOwnSessionId('own', 0, 1);
    const old = makeSession(zeroId, { scheduleId: 'own', isArchived: true });
    const next = makeSession(nextId, { scheduleId: 'own', createdAt: '2026-10-16T00:00:00Z' });
    const unrelated = makeSession('unrelated', {
      scheduleId: 'own',
      createdAt: '2026-10-17T00:00:00Z',
    });
    const sessions = [old, next, unrelated];
    const deleted = new Set<SessionId>();
    const isDeleted = (id: SessionId) => deleted.has(id);
    expect(scheduleBoundSession(row, sessions, isDeleted)).toBe(next);
    expect(
      scheduleBoundSession(
        { ...row, destination: { kind: 'own_session', epoch: 1 } },
        sessions,
        isDeleted
      )
    ).toBeUndefined();
    old.isArchived = false;
    expect(scheduleBoundSession(row, sessions, isDeleted)).toBe(old);
    old.boardId = undefined;
    expect(scheduleBoundSession(row, sessions, isDeleted)).toBe(next);
    deleted.add(zeroId);
    expect(scheduleBoundSession(row, [next, unrelated], isDeleted)).toBe(next);
    expect(scheduleBoundSession(row, [unrelated], isDeleted)).toBeUndefined();
    expect(isScheduleBoardThread(makeSession('coordinator'), testBoard())).toBe(false);
    expect(
      isScheduleBoardThread(makeSession('foreign', { boardId: 'bd_other' as never }), testBoard())
    ).toBe(false);
    expect(isScheduleBoardThread(next, testBoard())).toBe(true);
  });
});

describe('Board conversation navigation', () => {
  it.each([
    { mode: 'side', narrow: false, boardPage: true, destination: 'panel' },
    { mode: 'narrow', narrow: true, boardPage: true, destination: 'page' },
    { mode: 'expanded thread page', narrow: false, boardPage: false, destination: 'page' },
  ])(
    'opens cards and nested links in the $mode destination',
    async ({ narrow, boardPage, destination }) => {
      const deepLinks: string[] = [];
      const recordDeepLink = (event: Event) =>
        deepLinks.push((event as CustomEvent<string>).detail);
      window.addEventListener(SESSION_DEEP_LINK_EVENT, recordDeepLink);
      const store = createStore();
      store.set(currentWorkspaceIdAtom, 'ws' as WorkspaceId);
      const coordinator = makeSession('coordinator', { boardRole: 'coordinator' });
      const thread = makeSession('thread');
      const external = [
        makeSession('other-coordinator', {
          boardId: 'bd_other' as never,
          boardRole: 'coordinator',
        }),
        makeSession('other-thread', { boardId: 'bd_other' as never }),
        makeSession('ordinary', { boardId: undefined }),
      ];
      const child = makeSession('child', { openedBySessionId: thread.id });
      const tab = makeSession('tab', { parentSessionId: coordinator.id });
      const side = makeSession('side', {
        parentSessionId: coordinator.id,
        childSessionPlacement: 'side-panel',
      });
      store.set(
        sessionMetaCacheAtom,
        Object.fromEntries(
          [coordinator, thread, child, tab, side, ...external].map((session) => [
            getSessionRoomId(session.id),
            session,
          ])
        )
      );
      const board = testBoard();
      function Page() {
        const [shown, setShown] = useState('coordinator');
        const open = useBoardSessionNavigation({
          board: boardPage ? board : null,
          narrow,
          openPanel: (id) => setShown(`panel:${id}`),
          showInCoordinatorPage: (target) =>
            setShown(`coordinator:${target.tabSessionId ?? target.sessionId}`),
          openPage: (target) => setShown(`page:${target.tabSessionId ?? target.sessionId}`),
        });
        return (
          <SessionLinkProvider enabled>
            <output>{shown}</output>
            <BoardThreadStatusCard sessionId={thread.id} onNavigateSession={open} />
            <SessionRelationCard
              relation="opened-by"
              label="Opener"
              sessionTitle="thread"
              actionLabel="Open parent"
              onAction={() => open({ sessionId: thread.id })}
            />
            <MarkdownRenderer text="[Nested child](lody://session/child?workspace=ws)" />
            {external.map((session) => (
              <MarkdownRenderer
                key={session.id}
                text={`[${session.title}](lody://session/${session.id}?workspace=ws)`}
              />
            ))}
            <button onClick={() => open({ sessionId: coordinator.id, tabSessionId: tab.id })}>
              Contained tab
            </button>
            <button onClick={() => open({ sessionId: side.id })}>Side chat</button>
          </SessionLinkProvider>
        );
      }
      const view = await mount(
        <Provider store={store}>
          <Page />
        </Provider>
      );
      try {
        await act(async () =>
          view.host.querySelector<HTMLButtonElement>('[data-board-thread-card] button')!.click()
        );
        expect(view.host.querySelector('output')!.textContent).toBe(`${destination}:thread`);
        await act(async () =>
          view.host.querySelector<HTMLButtonElement>('[data-session-relation-card] button')!.click()
        );
        expect(view.host.querySelector('output')!.textContent).toBe(`${destination}:thread`);
        if (boardPage) {
          await act(async () =>
            view.host.querySelector<HTMLButtonElement>('button[data-session-link]')!.click()
          );
          if (narrow) expect(deepLinks.at(-1)).toBe('lody://session/child?workspace=ws');
          else expect(view.host.querySelector('output')!.textContent).toBe('panel:child');
          // The palette uses exactly the mounted page's navigation, including nested targets.
          await act(async () =>
            store.get(boardSessionNavigationAtom)!.open({ sessionId: thread.id })
          );
          expect(view.host.querySelector('output')!.textContent).toBe(`${destination}:thread`);
          for (const session of external) {
            await act(async () =>
              view.host
                .querySelector<HTMLButtonElement>(`button[data-session-link="${session.id}"]`)!
                .click()
            );
            expect(deepLinks.at(-1)).toBe(`lody://session/${session.id}?workspace=ws`);
            await act(async () =>
              store.get(boardSessionNavigationAtom)!.open({ sessionId: session.id })
            );
            expect(view.host.querySelector('output')!.textContent).toBe(`page:${session.id}`);
          }
        }
        for (const [label, id] of [
          ['Contained tab', 'tab'],
          ['Side chat', 'side'],
        ]) {
          await act(async () =>
            [...view.host.querySelectorAll('button')]
              .find((button) => button.textContent === label)!
              .click()
          );
          expect(view.host.querySelector('output')!.textContent).toBe(
            `${boardPage && !narrow ? 'coordinator' : 'page'}:${id}`
          );
        }
      } finally {
        window.removeEventListener(SESSION_DEEP_LINK_EVENT, recordDeepLink);
        await view.unmount();
      }
      expect(store.get(boardSessionNavigationAtom)).toBeNull();
    }
  );
});

it.each(['files', 'memory'] as const)(
  'opens a linked Board %s file through member reads and exposes read failures',
  async (area) => {
    const board = testBoard();
    const store = createStore();
    store.set(currentWorkspaceIdAtom, 'ws' as WorkspaceId);
    const coordinator = makeSession('coordinator', {
      boardRole: 'coordinator',
      machineId: 'devnuc',
    });
    store.set(sessionMetaCacheAtom, { [getSessionRoomId(coordinator.id)]: coordinator });
    const href = `/data/boards/ws/bd_test/${area}/plan%20one.md:12`;
    const ipc = installIpc({ [`file:${area}/plan one.md`]: '# Shared plan\n\nAuthorized bytes.' });
    function FileTabs() {
      const [file, setFile] = useState<ReturnType<typeof resolveBoardFileLink>>(null);
      return (
        <>
          <AgentFileLinkOpenContext.Provider
            value={(link) => {
              const target = resolveBoardFileLink(link, 'ws', [board]);
              return target ? () => setFile(target) : undefined;
            }}
          >
            <MarkdownRenderer
              text={`[Plan](${href}) [Missing](/data/boards/ws/bd_test/${area}/missing.md) [Workspace](src/main.ts)`}
            />
          </AgentFileLinkOpenContext.Provider>
          {file && (
            <section aria-label="File tab">
              <BoardFileLinkPreview
                key={file.filePath}
                target={file}
                memberSessionId={'thread' as SessionId}
                onClose={() => setFile(null)}
              />
            </section>
          )}
        </>
      );
    }
    const view = await mount(
      <Provider store={store}>
        <FileTabs />
      </Provider>
    );
    try {
      const button = (text: string) =>
        [...view.host.querySelectorAll('button')].find((item) => item.textContent === text)!;
      expect(button('Workspace').getAttribute('aria-label')).toContain('Copy agent file path');
      expect(button('Plan').getAttribute('aria-label')).toContain('Open agent file');
      await act(async () => button('Plan').click());
      await vi.waitFor(() =>
        expect(view.host.querySelector('[aria-label="File tab"] h1')?.textContent).toBe(
          'Shared plan'
        )
      );
      expect(view.host.textContent).toContain('Authorized bytes.');
      expect(ipc.requests).toContainEqual({
        method: 'openMemberFile',
        params: {
          workspaceId: 'ws',
          machineId: 'devnuc',
          sessionId: 'thread',
          boardId: 'bd_test',
          path: `${area}/plan one.md`,
        },
      });
      await act(async () =>
        view.host.querySelector<HTMLButtonElement>('[aria-label="Close tab"]')!.click()
      );
      expect(view.host.querySelector('[aria-label="File tab"]')).toBeNull();
      await act(async () => button('Missing').click());
      expect(view.host.textContent).toContain('ENOENT');
    } finally {
      await view.unmount();
      ipc.remove();
    }
  }
);

it("shows a Board document's images from the Board directory, not the renderer origin", async () => {
  const board = testBoard();
  const store = createStore();
  store.set(currentWorkspaceIdAtom, 'ws' as WorkspaceId);
  store.set(localProbeResultAtom, { ok: true, machineId: 'devnuc' });
  const coordinator = makeSession('coordinator', { boardRole: 'coordinator', machineId: 'devnuc' });
  store.set(sessionMetaCacheAtom, { [getSessionRoomId(coordinator.id)]: coordinator });
  const ipc = installIpc({
    'file:memory/report.md': [
      'Screens are in `files/shots/`; the final one is `plot.png`.',
      '',
      '![Beside](beside.png) ![Up](../files/shots/up.png) <img src="/data/boards/ws/bd_test/files/shots/abs.png" alt="Absolute">',
      '',
      '![Elsewhere](/home/me/elsewhere.png)',
    ].join('\n'),
    'file:memory/beside.png': 'png',
    'file:files/shots/plot.png': 'png',
    'file:files/shots/up.png': 'png',
    'file:files/shots/abs.png': 'png',
  });
  const view = await mount(
    <Provider store={store}>
      <BoardFilePreview
        board={board}
        area="memory"
        entry={{ path: 'report.md' }}
        onBack={() => {}}
        backLabel="Back"
      />
    </Provider>
  );
  try {
    await vi.waitFor(() => expect(view.host.querySelectorAll('img')).toHaveLength(4));
    const reads = ipc.requests
      .filter((request) => request.method === 'openMemberFile')
      .map((request) => (request.params as { path: string }).path);
    expect(reads).toEqual(
      expect.arrayContaining([
        'memory/beside.png',
        'files/shots/up.png',
        'files/shots/abs.png',
        'memory/plot.png',
        'files/shots/plot.png',
      ])
    );
    expect(reads.some((path) => path.includes('elsewhere'))).toBe(false);
    expect(view.host.textContent).toContain('Image could not be loaded');
  } finally {
    await view.unmount();
    ipc.remove();
  }
});

it("maps a Board document's image paths into that Board only", () => {
  expect(boardDocumentFilePath('files/shots/a.png', 'ws', 'bd_test')).toBe('files/shots/a.png');
  expect(boardDocumentFilePath('/data/boards/ws/bd_test/memory/a.png', 'ws', 'bd_test')).toBe(
    'memory/a.png'
  );
  // The canonical spelling the article window reads Board files by.
  expect(boardDocumentFilePath('boards/ws/bd_test/files/ui/shot.png', 'ws', 'bd_test')).toBe(
    'files/ui/shot.png'
  );
  for (const path of [
    '../outside.png',
    'shots/a.png',
    'files/../memory/a.png',
    '/data/boards/ws/bd_other/files/a.png',
    '/data/boards/other/bd_test/files/a.png',
    '/home/me/a.png',
    'boards/ws/bd_other/files/a.png',
    'boards/ws/bd_test/a.png',
  ])
    expect(boardDocumentFilePath(path, 'ws', 'bd_test')).toBeNull();
});

it("serves a Board's files to the file viewer from the machine that keeps them", async () => {
  const bytes: Record<string, Uint8Array> = {
    'files/ui/plan.md': new TextEncoder().encode('# Plan ü'),
    'files/ui/shot.png': new Uint8Array([137, 80, 78, 71]),
    'files/ui/data.bin': new Uint8Array([0xff, 0xfe, 0x00, 0x81]),
    'memory/big.md': new TextEncoder().encode('a'.repeat(1024 * 1024 + 10)),
  };
  const reads: string[] = [];
  const provider = new BoardMemberFileProvider('ws', 'bd_test', async (path) => {
    reads.push(path);
    const body = bytes[path];
    return body
      ? { ok: true, url: `lody-resource://member/${path}`, sizeBytes: body.length }
      : { ok: false, error: `ENOENT: no such file or directory, open '${path}'` };
  });
  // The member resource honours a byte range, as the desktop's protocol does.
  const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    const body = bytes[String(input).slice('lody-resource://member/'.length)]!;
    const headers = init?.headers as Record<string, string> | undefined;
    const range = /bytes=0-(\d+)/.exec(headers?.Range ?? '');
    return new Response(range ? body.slice(0, Number(range[1]) + 1) : body);
  });
  try {
    expect(await provider.openFile('boards/ws/bd_test/files/ui/plan.md')).toMatchObject({
      status: 'ready',
      snapshot: { kind: 'text', text: '# Plan ü' },
    });
    expect(await provider.openFile('boards/ws/bd_test/files/ui/shot.png')).toMatchObject({
      status: 'ready',
      snapshot: { kind: 'binary', url: 'lody-resource://member/files/ui/shot.png' },
    });
    // Bytes that are not UTF-8 are a binary file, whatever the name says.
    expect(await provider.openFile('boards/ws/bd_test/files/ui/data.bin')).toMatchObject({
      status: 'ready',
      snapshot: { kind: 'binary' },
    });
    const big = await provider.openFile('boards/ws/bd_test/memory/big.md');
    expect(big).toMatchObject({ status: 'ready', snapshot: { kind: 'text', truncated: true } });
    expect(big.status === 'ready' && big.snapshot.kind === 'text' && big.snapshot.text.length).toBe(
      1024 * 1024
    );
    expect(await provider.openFile('boards/ws/bd_test/files/gone.md')).toMatchObject({
      status: 'unavailable',
      reason: 'deleted',
    });
    // Nothing outside this Board's areas is asked for.
    expect(await provider.openFile('boards/ws/bd_other/files/ui/plan.md')).toMatchObject({
      status: 'unavailable',
      reason: 'permission-denied',
    });
    expect(reads).toEqual([
      'files/ui/plan.md',
      'files/ui/shot.png',
      'files/ui/data.bin',
      'memory/big.md',
      'files/gone.md',
    ]);
  } finally {
    fetchMock.mockRestore();
  }
});

it('anchors Board files to the current workspace while preserving canonical filenames', () => {
  const board = testBoard();
  expect(
    resolveBoardFileLink('/data/boards/ws/bd_test/memory/a%2520b.md#L2', 'ws', [board])?.path
  ).toBe('a%20b.md');
  expect(
    resolveBoardFileLink('/data/boards/ws/bd_test/memory/a%20b.md', 'ws', [board], 'canonical')
      ?.path
  ).toBe('a%20b.md');
  expect(resolveBoardFileLink('/data/boards/other/bd_test/files/a.md', 'ws', [board])).toBeNull();
  expect(resolveBoardFileLink('/data/boards/ws/bd_other/files/a.md', 'ws', [board])).toMatchObject({
    board: undefined,
  });
  expect(resolveBoardFileLink('app/boards/[id]/[tab]/files/page.tsx', 'ws', [board])).toBeNull();
  expect(resolveBoardFileLink('app/boards/[id]/[tab]/memory/page.tsx', 'ws', [board])).toBeNull();
  expect(resolveBoardFileLink('/data/boards/ws/bd_test/secrets/a.md', 'ws', [board])).toBeNull();
});

it('keeps an unavailable Board file in its preview until the catalog row arrives', async () => {
  const store = createStore();
  store.set(currentWorkspaceIdAtom, 'ws' as WorkspaceId);
  const coordinator = makeSession('coordinator', { boardRole: 'coordinator', machineId: 'devnuc' });
  store.set(sessionMetaCacheAtom, { [getSessionRoomId(coordinator.id)]: coordinator });
  const ipc = installIpc({ 'file:files/plan.md': '# Ready' });
  const host = document.createElement('div');
  // Use the same mounted preview while metadata arrives.
  const viewRoot = createRoot(host);
  const render = (boards: BoardMeta[]) =>
    act(async () =>
      viewRoot.render(
        <Provider store={store}>
          <BoardFileLinkPreview
            target={resolveBoardFileLink('/data/boards/ws/bd_test/files/plan.md', 'ws', boards)!}
            memberSessionId={'thread' as SessionId}
            onClose={() => {}}
          />
        </Provider>
      )
    );
  try {
    await render([]);
    expect(host.textContent).toBe('Board not found.');
    await render([testBoard()]);
    await vi.waitFor(() => expect(host.querySelector('h1')?.textContent).toBe('Ready'));
  } finally {
    await act(async () => {
      viewRoot.unmount();
    });
    ipc.remove();
  }
});

/** A link inside rendered Markdown, by its text. */
const linkButton = (host: HTMLElement, text: string) =>
  [...host.querySelectorAll<HTMLButtonElement>('button')].find(
    (button) => button.textContent === text
  );

it("follows a Board document's links in place, a session's file as well", async () => {
  const store = createStore();
  store.set(currentWorkspaceIdAtom, 'ws' as WorkspaceId);
  store.set(currentWorkspaceSlugAtom, 'ws');
  store.set(localProbeResultAtom, { ok: true, machineId: 'laptop' });
  const coordinator = makeSession('coordinator', { boardRole: 'coordinator', machineId: 'devnuc' });
  store.set(sessionMetaCacheAtom, { [getSessionRoomId(coordinator.id)]: coordinator });
  // The coordinator's machine has the guide the Board document names from the project root.
  const probes: string[] = [];
  store.set(runtimeAtom, {
    workspaceId: 'ws',
    workspaceSlug: 'ws',
    accountId: 'user',
    requestFilePreview: async (_machineId: string, request: { path: string }) => {
      probes.push(request.path);
      return request.path === 'docs/guide.md'
        ? { status: 'error', code: 'too_large', path: request.path }
        : { status: 'error', code: 'file_not_found' };
    },
  } as unknown as WorkspaceRuntime);
  creation.machines.set('devnuc', { id: 'devnuc' });
  creation.fileProviders.set(
    'devnuc:coordinator',
    createFakeSessionFileProvider({
      files: [{ path: 'docs/guide.md', kind: 'text', sourceState: 'live-readonly' }],
      snapshots: { 'docs/guide.md': { kind: 'text', text: '# Guide\n\nThe API.' } },
    })
  );
  creation.boards = [testBoard()];
  const ipc = installIpc({
    'board/files-list:files': {
      entries: [{ path: 'drafts/plan.md', sizeBytes: 22, modifiedAtMs: 1 }],
      truncated: false,
    },
    'file:files/drafts/plan.md':
      '# Plan\n\nSee [the notes](notes.md) and [the guide](docs/guide.md).',
    'file:files/drafts/notes.md': '# Notes\n\nBack to [the plan](plan.md).',
  });
  const opened: unknown[] = [];
  const view = await mount(
    <Provider store={store}>
      <BoardSidePanel
        board={testBoard()}
        documentLinks={{
          owner: {
            session: coordinator,
            workspacePath: null,
            preserveWorktreePath: false,
            fileProvider: null,
          },
          renderSessionFile: (page) => (
            <BoardSessionFilePage {...page} active onOpenInTab={() => opened.push(page.target)} />
          ),
        }}
        openThreadId={null}
        onOpenThread={() => {}}
        onShowInPage={() => {}}
        onOpenThreadFull={() => {}}
        renderThread={() => null}
        requestedThreadId={null}
        onThreadRequestDone={() => {}}
      />
    </Provider>
  );
  try {
    const filesTab = [...view.host.querySelectorAll('[role="tab"]')].find(
      (node) => node.textContent === 'Board files'
    ) as HTMLElement;
    await act(async () => filesTab.click());
    const treeRow = (name: string) =>
      [...view.host.querySelectorAll<HTMLButtonElement>('[role="treeitem"]')].find(
        (row) => row.textContent === name
      );
    await vi.waitFor(() => expect(treeRow('drafts')).toBeDefined());
    await act(async () => treeRow('drafts')?.click());
    await act(async () => treeRow('plan.md')?.click());
    await vi.waitFor(() => expect(view.host.querySelector('h1')?.textContent).toBe('Plan'));
    const backLabel = () =>
      view.host.querySelector('button[aria-label^="Back"]')?.getAttribute('aria-label');
    expect(backLabel()).toBe('Back to files');

    // A link to another Board file is the next page in the panel, with the way back.
    await act(async () => linkButton(view.host, 'the notes')!.click());
    await vi.waitFor(() => expect(view.host.querySelector('h1')?.textContent).toBe('Notes'));
    expect(backLabel()).toBe('Back');
    await act(async () =>
      view.host.querySelector<HTMLButtonElement>('button[aria-label="Back"]')!.click()
    );
    await vi.waitFor(() => expect(view.host.querySelector('h1')?.textContent).toBe('Plan'));
    expect(backLabel()).toBe('Back to files');

    // The Board folder does not hold the guide; the coordinator's workspace does,
    // and the guide is the next page in the panel too.
    await act(async () => linkButton(view.host, 'the guide')!.click());
    await vi.waitFor(() => expect(view.host.querySelector('h1')?.textContent).toBe('Guide'));
    expect(ipc.requests).toContainEqual({
      method: 'openMemberFile',
      params: {
        workspaceId: 'ws',
        machineId: 'devnuc',
        sessionId: 'coordinator',
        boardId: 'bd_test',
        path: 'files/drafts/docs/guide.md',
      },
    });
    expect(probes).toEqual(['docs/guide.md']);
    // Its menu moves it to a side tab of the page.
    vi.useFakeTimers({ toFake: ['setTimeout', 'requestAnimationFrame'] });
    try {
      await act(async () => {
        view.host
          .querySelector('button[aria-label="File actions"]')!
          .dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0 }));
        await vi.advanceTimersByTimeAsync(40);
      });
    } finally {
      vi.useRealTimers();
    }
    await act(async () => menuItem('Open in side tab')!.click());
    expect(opened).toEqual([
      { source: { kind: 'session', sessionId: 'coordinator' }, path: 'docs/guide.md' },
    ]);
    await act(async () =>
      view.host.querySelector<HTMLButtonElement>('button[aria-label="Back"]')!.click()
    );
    await vi.waitFor(() => expect(view.host.querySelector('h1')?.textContent).toBe('Plan'));
  } finally {
    await view.unmount();
    ipc.remove();
    creation.boards = [];
    creation.fileProviders.clear();
    creation.machines.delete('devnuc');
  }
});

it('keeps an unsaved notes draft while a page its link opened is on top', async () => {
  const store = createStore();
  store.set(currentWorkspaceIdAtom, 'ws' as WorkspaceId);
  store.set(currentWorkspaceSlugAtom, 'ws');
  const coordinator = makeSession('coordinator', { boardRole: 'coordinator', machineId: 'devnuc' });
  store.set(sessionMetaCacheAtom, { [getSessionRoomId(coordinator.id)]: coordinator });
  creation.boards = [testBoard()];
  const ipc = installIpc({
    'board/files-list:files': { entries: [], truncated: false },
    'file:files/plan.md': '# Plan',
  });
  const view = await mount(
    <Provider store={store}>
      <BoardSidePanel
        board={testBoard()}
        documentLinks={{
          owner: {
            session: coordinator,
            workspacePath: null,
            preserveWorktreePath: false,
            fileProvider: null,
          },
          renderSessionFile: () => null,
        }}
        openThreadId={null}
        onOpenThread={() => {}}
        onShowInPage={() => {}}
        onOpenThreadFull={() => {}}
        renderThread={() => null}
        requestedThreadId={null}
        onThreadRequestDone={() => {}}
      />
    </Provider>
  );
  const shownHeading = () =>
    [...view.host.querySelectorAll('h1')].find((heading) => !heading.closest('[hidden]'))
      ?.textContent;
  const button = (text: string) =>
    [...view.host.querySelectorAll<HTMLButtonElement>('button')].find(
      (node) => node.textContent === text && !node.closest('[hidden]')
    );
  try {
    const filesTab = [...view.host.querySelectorAll('[role="tab"]')].find(
      (node) => node.textContent === 'Board files'
    ) as HTMLElement;
    await act(async () => filesTab.click());
    await act(async () => view.host.querySelector<HTMLElement>('[data-id="notes"]')!.click());
    const draft = '# Draft\n\nSee [the plan](files/plan.md).';
    await typeInto(view.host.querySelector('textarea')!, draft);
    await act(async () => button('Preview')!.click());
    expect(shownHeading()).toBe('Draft');

    await act(async () => linkButton(view.host, 'the plan')!.click());
    await vi.waitFor(() => expect(shownHeading()).toBe('Plan'));
    await act(async () =>
      view.host.querySelector<HTMLButtonElement>('button[aria-label="Back"]')!.click()
    );
    // The draft is still the one on screen, unsaved, in the same preview.
    expect(shownHeading()).toBe('Draft');
    await act(async () => button('Edit')!.click());
    expect(view.host.querySelector('textarea')!.value).toBe(draft);
  } finally {
    await view.unmount();
    ipc.remove();
    creation.boards = [];
  }
});

it('drops a link still being looked up once the reader has gone back', async () => {
  const store = createStore();
  store.set(currentWorkspaceIdAtom, 'ws' as WorkspaceId);
  const thread = makeSession('thread', { machineId: 'remote' });
  store.set(sessionMetaCacheAtom, { [getSessionRoomId(thread.id)]: thread });
  // Each lookup waits until the test answers it.
  const lookups: { path: string; answer: () => void }[] = [];
  store.set(runtimeAtom, {
    workspaceId: 'ws',
    workspaceSlug: 'ws',
    accountId: 'user',
    requestFilePreview: (_machineId: string, request: { path: string }) =>
      new Promise((resolve) =>
        lookups.push({
          path: request.path,
          answer: () => resolve({ status: 'error', code: 'too_large', path: request.path }),
        })
      ),
  } as unknown as WorkspaceRuntime);
  const opened: unknown[] = [];
  const owner = {
    session: thread,
    workspacePath: null,
    preserveWorktreePath: false,
    fileProvider: null,
  };
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const show = (path: string) =>
    act(async () =>
      root.render(
        <PlatformContext.Provider value={testPlatform}>
          <Provider store={store}>
            <DocumentLinks
              document={{ source: { kind: 'session', sessionId: thread.id }, path }}
              owner={owner}
              onOpen={(target) => opened.push(target)}
            >
              <MarkdownRenderer text="[Setup](setup.md)" />
            </DocumentLinks>
          </Provider>
        </PlatformContext.Provider>
      )
    );
  try {
    await show('docs/next.md');
    await act(async () => linkButton(host, 'Setup')!.click());
    await vi.waitFor(() => expect(lookups.map((lookup) => lookup.path)).toEqual(['docs/setup.md']));
    // Back to the page before, then the machine answers: the reader stays where they went.
    await show('docs/guide.md');
    await act(async () => lookups[0]!.answer());
    expect(opened).toEqual([]);
    // A click on the page now on screen still opens.
    await act(async () => linkButton(host, 'Setup')!.click());
    await vi.waitFor(() => expect(lookups).toHaveLength(2));
    await act(async () => lookups[1]!.answer());
    await vi.waitFor(() =>
      expect(opened).toEqual([
        { source: { kind: 'session', sessionId: 'thread' }, path: 'docs/setup.md' },
      ])
    );
  } finally {
    await act(async () => root.unmount());
    host.remove();
  }
});

it("reads the Board panel's Markdown and HTML in the article window, other files in place", async () => {
  const store = createStore();
  store.set(currentWorkspaceIdAtom, 'ws' as WorkspaceId);
  store.set(currentWorkspaceSlugAtom, 'ws');
  store.set(localProbeResultAtom, { ok: true, machineId: 'laptop' });
  const coordinator = makeSession('coordinator', { boardRole: 'coordinator', machineId: 'devnuc' });
  store.set(sessionMetaCacheAtom, { [getSessionRoomId(coordinator.id)]: coordinator });
  creation.boards = [testBoard()];
  creation.notes = '# Shared\n\nThe [current plan](files/review/plan.md).';
  const ipc = installIpc({
    'board/files-list:files': {
      entries: [
        { path: 'review/plan.md', sizeBytes: 6, modifiedAtMs: 1 },
        { path: 'review/page.html', sizeBytes: 6, modifiedAtMs: 1 },
        { path: 'review/notes.txt', sizeBytes: 5, modifiedAtMs: 1 },
      ],
      truncated: false,
    },
    'file:files/review/notes.txt': 'plain',
  });
  const articles: unknown[] = [];
  const view = await mount(
    <Provider store={store}>
      <BoardSidePanel
        board={testBoard()}
        documentLinks={{
          owner: {
            session: coordinator,
            workspacePath: null,
            preserveWorktreePath: false,
            fileProvider: null,
          },
          renderSessionFile: () => null,
          openArticle: (target) => articles.push(target),
        }}
        openThreadId={null}
        onOpenThread={() => {}}
        onShowInPage={() => {}}
        onOpenThreadFull={() => {}}
        renderThread={() => null}
        requestedThreadId={null}
        onThreadRequestDone={() => {}}
      />
    </Provider>
  );
  try {
    const filesTab = [...view.host.querySelectorAll('[role="tab"]')].find(
      (node) => node.textContent === 'Board files'
    ) as HTMLElement;
    await act(async () => filesTab.click());
    const treeRow = (name: string) =>
      [...view.host.querySelectorAll<HTMLButtonElement>('[role="treeitem"]')].find(
        (row) => row.textContent === name
      );
    await vi.waitFor(() => expect(treeRow('review')).toBeDefined());
    await act(async () => treeRow('review')?.click());
    const inBoard = (path: string) => ({ source: { kind: 'board', boardId: 'bd_test' }, path });
    await act(async () => treeRow('plan.md')?.click());
    await act(async () => treeRow('page.html')?.click());
    expect(articles).toEqual([inBoard('files/review/plan.md'), inBoard('files/review/page.html')]);
    // The panel stays on its tree; a text file still previews in it.
    await act(async () => treeRow('notes.txt')?.click());
    await vi.waitFor(() => expect(view.host.textContent).toContain('plain'));
    await act(async () =>
      view.host.querySelector<HTMLButtonElement>('button[aria-label="Back to files"]')!.click()
    );
    // A link in the shared notes reads the same way.
    await act(async () => view.host.querySelector<HTMLButtonElement>('[data-id="notes"]')?.click());
    const preview = [...view.host.querySelectorAll<HTMLButtonElement>('button')].find(
      (button) => button.textContent === 'Preview'
    );
    await act(async () => preview?.click());
    await vi.waitFor(() => expect(linkButton(view.host, 'current plan')).toBeDefined());
    await act(async () => linkButton(view.host, 'current plan')!.click());
    await vi.waitFor(() => expect(articles).toHaveLength(3));
    expect(articles[2]).toEqual(inBoard('files/review/plan.md'));
  } finally {
    await view.unmount();
    ipc.remove();
    creation.boards = [];
    creation.notes = '# Shared';
  }
});

it("shows a Board's file as an article the Board comments on, whoever reads it", async () => {
  const store = createStore();
  store.set(currentWorkspaceIdAtom, 'ws' as WorkspaceId);
  store.set(currentWorkspaceSlugAtom, 'ws');
  store.set(localProbeResultAtom, { ok: true, machineId: 'laptop' });
  const coordinator = makeSession('coordinator', { boardRole: 'coordinator', machineId: 'devnuc' });
  const thread = makeSession('thread', { machineId: 'remote' });
  store.set(sessionMetaCacheAtom, {
    [getSessionRoomId(coordinator.id)]: coordinator,
    [getSessionRoomId(thread.id)]: thread,
  });
  creation.boards = [testBoard()];
  creation.machines.set('remote', { id: 'remote' });
  // A comment on the Board's file, written while another member read it.
  store.set(articleAnnotationsAtom, [
    {
      id: 'note-1',
      threadId: thread.id,
      ownerThreadId: coordinator.id,
      path: 'boards/ws/bd_test/files/review/plan.md',
      quote: 'Ship it',
      comment: 'When?',
      block: { index: 0, text: 'Plan' },
    },
  ]);
  const ipc = installIpc({
    'file:files/review/plan.md': '# Plan\n\nShip it. See [the notes](notes.md).',
  });
  // jsdom lays nothing out; a comment's mark asks where its line ends.
  Object.defineProperty(Range.prototype, 'getClientRects', {
    configurable: true,
    value: () => [],
  });
  const opened: unknown[] = [];
  const view = await mount(
    <Provider store={store}>
      <ArticlePageView
        page={{
          target: { source: { kind: 'board', boardId: 'bd_test' }, path: 'files/review/plan.md' },
          readerId: thread.id,
        }}
        annotationThreadId={thread.id}
        onOpenLink={(scope, target) => opened.push({ reader: scope.session.id, target })}
        onOpenInTab={() => {}}
        className={undefined}
      />
    </Provider>
  );
  try {
    await vi.waitFor(() => expect(view.host.querySelector('h1')?.textContent).toBe('Plan'));
    // Read from the Board's machine, asked in the Board's name.
    expect(ipc.requests).toContainEqual({
      method: 'openMemberFile',
      params: {
        workspaceId: 'ws',
        machineId: 'devnuc',
        sessionId: 'coordinator',
        boardId: 'bd_test',
        path: 'files/review/plan.md',
      },
    });
    expect(view.host.querySelector('[data-article-annotation-marker]')).not.toBeNull();
    // No copy of a session path: the file is not in the reader's workspace.
    expect(view.host.querySelector('button[aria-label="Copy relative path"]')).toBeNull();
    // Its links stay in the Board first, for the member reading it.
    await act(async () => linkButton(view.host, 'the notes')!.click());
    await vi.waitFor(() => expect(opened).toHaveLength(1));
    expect(opened[0]).toEqual({
      reader: 'thread',
      target: { source: { kind: 'board', boardId: 'bd_test' }, path: 'files/review/notes.md' },
    });
  } finally {
    await view.unmount();
    ipc.remove();
    store.set(articleAnnotationsAtom, []);
    delete (Range.prototype as Partial<Range>).getClientRects;
    creation.boards = [];
    creation.machines.delete('remote');
  }
});

it("opens a previewed document's links beside it instead of copying them", async () => {
  const store = createStore();
  store.set(currentWorkspaceIdAtom, 'ws' as WorkspaceId);
  store.set(currentWorkspaceSlugAtom, 'ws');
  const thread = makeSession('thread', { machineId: 'remote' });
  store.set(sessionMetaCacheAtom, { [getSessionRoomId(thread.id)]: thread });
  store.set(runtimeAtom, {
    workspaceId: 'ws',
    workspaceSlug: 'ws',
    accountId: 'user',
    requestFilePreview: async (_machineId: string, request: { path: string }) =>
      request.path === 'README.md'
        ? { status: 'error', code: 'too_large', path: request.path }
        : { status: 'error', code: 'file_not_found' },
  } as unknown as WorkspaceRuntime);
  creation.machines.set('remote', { id: 'remote' });
  creation.fileProviders.set(
    'remote:thread',
    createFakeSessionFileProvider({
      files: [
        { path: 'docs/guide.md', kind: 'text', sourceState: 'live-readonly' },
        { path: 'docs/setup.md', kind: 'text', sourceState: 'live-readonly' },
      ],
      snapshots: {
        'docs/guide.md': {
          kind: 'text',
          text: '# Guide\n\n[Setup](setup.md), [the readme](README.md) and docs/setup.md',
        },
      },
    })
  );
  const opened: unknown[] = [];
  const backs: number[] = [];
  const view = await mount(
    <Provider store={store}>
      <SessionFileScope sessionId={thread.id}>
        {(scope) => (
          <DocumentLinks
            document={{ source: { kind: 'session', sessionId: thread.id }, path: 'docs/guide.md' }}
            owner={scope}
            onOpen={(target) => opened.push(target)}
          >
            <SessionFileContentView
              sessionId={scope.session.id}
              session={scope.session}
              filePath="docs/guide.md"
              fileProvider={scope.fileProvider}
              fileProviderPending={scope.fileProviderPending}
              article={{
                onOpenInTab: () => {},
                annotationThreadId: null,
                onBack: () => backs.push(1),
              }}
            />
          </DocumentLinks>
        )}
      </SessionFileScope>
    </Provider>
  );
  try {
    await vi.waitFor(() => expect(view.host.querySelector('h1')?.textContent).toBe('Guide'));
    // Links read as openable: no copy mark, an "open" name.
    const setup = linkButton(view.host, 'Setup')!;
    expect(setup.getAttribute('aria-label')).toBe('Open agent file: setup.md');
    expect(linkButton(view.host, 'docs/setup.md')?.getAttribute('aria-label')).toBe(
      'Open agent file: docs/setup.md'
    );
    // Beside the document first: its folder holds setup.md.
    await act(async () => setup.click());
    await vi.waitFor(() => expect(opened).toHaveLength(1));
    expect(opened[0]).toEqual({
      source: { kind: 'session', sessionId: 'thread' },
      path: 'docs/setup.md',
    });
    // Not in its folder: the workspace root, where the machine finds it.
    await act(async () => linkButton(view.host, 'the readme')!.click());
    await vi.waitFor(() => expect(opened).toHaveLength(2));
    expect(opened[1]).toEqual({
      source: { kind: 'session', sessionId: 'thread' },
      path: 'README.md',
    });
    // The article header goes back to the page the reader came from.
    await act(async () =>
      view.host.querySelector<HTMLButtonElement>('button[aria-label="Back"]')!.click()
    );
    expect(backs).toEqual([1]);
  } finally {
    await view.unmount();
    creation.fileProviders.clear();
    creation.machines.delete('remote');
  }
});

it("opens a reply card's file links in the session that replied", async () => {
  const store = createStore();
  store.set(currentWorkspaceIdAtom, 'ws' as WorkspaceId);
  const parent = makeSession('parent', { machineId: 'remote', title: 'Parent' });
  const reviewer = makeSession('reviewer', { machineId: 'remote', title: 'Review' });
  store.set(sessionMetaCacheAtom, {
    [getSessionRoomId(parent.id)]: parent,
    [getSessionRoomId(reviewer.id)]: reviewer,
  });
  creation.machines.set('remote', { id: 'remote', workspacePaths: { reviewer: '/remote/rev' } });
  const indexed = (path: string) =>
    createFakeSessionFileProvider({
      files: [{ path, kind: 'text', sourceState: 'live-readonly' }],
    });
  creation.fileProviders.set('remote:parent', indexed('plan.md'));
  creation.fileProviders.set('remote:reviewer', indexed('notes/review.md'));
  const opened: { sessionId: string; workspacePath: string | null; path: string }[] = [];
  const reply =
    'Done.\n\nThe findings are in [the report](notes/review.md), beside [the plan](plan.md).';
  const view = await mount(
    <Provider store={store}>
      <SessionAgentFileLinkMenuProvider session={parent} workspaceId="ws">
        <SessionFileLinkOpenContext.Provider
          value={(scope, path, options) => {
            opened.push({ sessionId: scope.session.id, workspacePath: scope.workspacePath, path });
            expect(options?.linkContext?.()).toEqual({ mentions: [reply], outputs: [] });
          }}
        >
          <OperationReplyCard sessionId={reviewer.id} status="succeeded" reply={reply} />
        </SessionFileLinkOpenContext.Provider>
      </SessionAgentFileLinkMenuProvider>
    </Provider>
  );
  try {
    await act(async () =>
      view.host.querySelector<HTMLButtonElement>('button[title="View full reply"]')!.click()
    );
    // The reply's paths are the reviewer's: the conversation showing it lends none of its files.
    await vi.waitFor(() => expect(linkButton(document.body, 'the report')).toBeDefined());
    expect(linkButton(document.body, 'the plan')).toBeUndefined();
    await act(async () => linkButton(document.body, 'the report')!.click());
    expect(opened).toEqual([
      { sessionId: 'reviewer', workspacePath: '/remote/rev', path: 'notes/review.md' },
    ]);
    // The reply's dialog makes way for the file.
    await vi.waitFor(() => expect(linkButton(document.body, 'the report')).toBeUndefined());
  } finally {
    await view.unmount();
    creation.fileProviders.clear();
    creation.machines.delete('remote');
  }
});

// The shell keeps the coordinator active; only file ownership crosses to the panel thread.
it.each([
  ['polish-2/report.md', 'polish-2/report.md', undefined],
  ['/remote/chats/thread/polish-2/report.md#L12-L14', 'polish-2/report.md', 12],
  ['polish-2/report.md:7', 'polish-2/report.md', 7],
  ['polish-2/chart.png', 'polish-2/chart.png', undefined],
  ['report.md', 'polish-2/report.md', undefined],
  ['missing.md', 'missing.md', undefined],
  ['polish-2/result.html', 'polish-2/result.html', undefined],
] as const)(
  'opens the panel thread link %s using its own file provider',
  async (href, expectedPath, line) => {
    const store = createStore();
    const coordinator = makeSession('coordinator', { machineId: 'devnuc' });
    const thread = makeSession('thread', { machineId: 'remote' });
    store.set(currentWorkspaceIdAtom, 'ws' as WorkspaceId);
    store.set(sessionMetaCacheAtom, {
      [getSessionRoomId(coordinator.id)]: coordinator,
      [getSessionRoomId(thread.id)]: thread,
    });
    creation.machines.set('remote', {
      id: 'remote',
      workspacePaths: { thread: '/remote/chats/thread' },
    });
    creation.fileProviders.set(
      'remote:thread',
      createFakeSessionFileProvider({
        files: [
          {
            path: 'polish-2/report.md',
            fileId: 'report',
            kind: 'text',
            sourceState: 'live-readonly',
          },
          { path: 'polish-2/chart.png', kind: 'binary', sourceState: 'live-readonly' },
          { path: 'polish-2/result.html', kind: 'text', sourceState: 'live-readonly' },
        ],
        snapshots: {
          'polish-2/report.md': {
            kind: 'text',
            text: '# Thread report\n\nRead from the thread machine.',
          },
          'polish-2/result.html': { kind: 'text', text: '<h1>Read from the thread machine.</h1>' },
          'polish-2/chart.png': {
            kind: 'binary',
            url: 'lody-resource://member/thread-chart',
            mimeType: 'image/png',
          },
        },
      })
    );
    creation.fileProviders.set(
      'devnuc:coordinator',
      createFakeSessionFileProvider({
        files: [
          {
            path: 'polish-2/report.md',
            fileId: 'report',
            kind: 'text',
            sourceState: 'live-readonly',
          },
        ],
        snapshots: { 'polish-2/report.md': { kind: 'text', text: 'Wrong coordinator file' } },
      })
    );
    const probes: unknown[] = [];
    const runtime = {
      requestFilePreview: async (
        machineId: string,
        request: { sessionId: string; path: string },
        options: unknown
      ) => {
        probes.push({ machineId, request, options });
        return request.path === 'polish-2/report.md'
          ? { status: 'error', code: 'too_large', path: request.path }
          : { status: 'error', code: 'file_not_found' };
      },
    } as unknown as WorkspaceRuntime;
    function ThreadFiles() {
      const [tab, setTab] = useState<
        | (Awaited<ReturnType<typeof resolveSessionFileLinkOpen>> & {
            ownerSessionId: SessionId;
            htmlPreviewRequestSeq?: number;
          })
        | null
      >(null);
      return (
        <>
          <SessionFileScope sessionId={thread.id}>
            {(scope) => (
              <MarkdownRenderer
                text={`[Report](${href})`}
                onAgentFileLinkClick={(path) => {
                  void resolveSessionFileLinkOpen(
                    path,
                    {
                      ...(href.endsWith('.html')
                        ? { pathKind: 'canonical' as const, previewHtml: true }
                        : {}),
                      linkContext: () => ({ mentions: ['polish-2/report.md'], outputs: [] }),
                    },
                    scope,
                    runtime
                  ).then((target) =>
                    setTab({
                      ...target,
                      ownerSessionId: scope.session.id,
                      filePath: target.filePath,
                      fileId: target.fileId,
                      startLine: target.startLine,
                      ...(href.endsWith('.html') ? { htmlPreviewRequestSeq: 1 } : {}),
                    })
                  );
                }}
              />
            )}
          </SessionFileScope>
          {tab && (
            <section aria-label="File tab" data-line={tab.startLine} data-path={tab.filePath}>
              <SessionFileScope sessionId={tab.ownerSessionId!}>
                {(scope) => (
                  <SessionFileContentView
                    sessionId={scope.session.id}
                    session={scope.session}
                    filePath={tab.filePath}
                    fileId={tab.fileId}
                    fileProvider={scope.fileProvider}
                    fileProviderPending={scope.fileProviderPending}
                    htmlPreviewRequestSeq={tab.htmlPreviewRequestSeq}
                  />
                )}
              </SessionFileScope>
            </section>
          )}
        </>
      );
    }
    const view = await mount(
      <Provider store={store}>
        <ThreadFiles />
      </Provider>
    );
    try {
      const button = (name: string) =>
        [...view.host.querySelectorAll('button')].find((b) => b.textContent === name)!;
      await act(async () => button('Report').click());
      await vi.waitFor(() =>
        expect(view.host.querySelector('[aria-label="File tab"]')).not.toBeNull()
      );
      const tab = view.host.querySelector('[aria-label="File tab"]')!;
      expect(tab.getAttribute('data-path')).toBe(expectedPath);
      expect(tab.getAttribute('data-line')).toBe(line === undefined ? null : String(line));
      if (expectedPath.endsWith('.png')) {
        await vi.waitFor(() =>
          expect(tab.querySelector('img')?.getAttribute('src')).toBe(
            'lody-resource://member/thread-chart'
          )
        );
      } else if (expectedPath.endsWith('.html')) {
        await vi.waitFor(() =>
          expect(tab.querySelector('iframe')?.getAttribute('srcdoc')).toContain(
            'Read from the thread machine.'
          )
        );
      } else if (expectedPath !== 'missing.md') {
        await vi.waitFor(() => expect(tab.textContent).toContain('Read from the thread machine.'));
      } else {
        await vi.waitFor(() => expect(tab.textContent).toMatch(/not found|not available/i));
      }
      expect(tab.textContent).not.toContain('Wrong coordinator file');
      if (href === 'report.md') {
        expect(probes).toContainEqual({
          machineId: 'remote',
          request: { sessionId: 'thread', path: 'polish-2/report.md', maxBytes: 1 },
          options: { ownerSessionId: 'thread', timeoutMs: 2500 },
        });
      }
    } finally {
      await view.unmount();
      creation.fileProviders.clear();
      creation.machines.delete('remote');
    }
  }
);

it('keeps file subscriptions in a silent leaf and enables them only after a thread file click', async () => {
  const thread = makeSession('file-thread', { machineId: 'remote' });
  const store = createStore();
  store.set(currentWorkspaceIdAtom, 'ws' as WorkspaceId);
  store.set(sessionMetaCacheAtom, { [getSessionRoomId(thread.id)]: thread });
  const firstProvider = createFakeSessionFileProvider();
  creation.fileProviders.set('remote:file-thread', firstProvider);
  const opens: {
    provider: SessionFileProvider | null;
    title: string | undefined;
    path: string;
    options: unknown;
  }[] = [];
  let chatCommits = 0;
  function ThreadSurface() {
    const links = useThreadFileLinks(thread.id, (scope, path, options) => {
      opens.push({ provider: scope.fileProvider, title: scope.session.title, path, options });
    });
    return (
      <>
        <SessionFileScopeHost
          sessionId={thread.id}
          enabled={links.enabled}
          scopeRef={links.scopeRef}
        />
        <Profiler
          id="chat"
          onRender={() => {
            chatCommits += 1;
          }}
        >
          <button onClick={() => links.onFilePathClick('report.md')}>Open report</button>
          <button onClick={() => links.onOpenHtmlFile('preview.html')}>Open HTML</button>
        </Profiler>
      </>
    );
  }
  const view = await mount(
    <Provider store={store}>
      <ThreadSurface />
    </Provider>
  );
  try {
    expect(creation.fileLeases.has(thread.id)).toBe(false);
    await act(async () => view.host.querySelector('button')!.click());
    expect(opens[0]).toMatchObject({ provider: null, path: 'report.md' });
    expect(creation.fileLeases.has(thread.id)).toBe(true);
    const beforeIndexUpdate = chatCommits;
    const nextProvider = createFakeSessionFileProvider();
    await act(async () => {
      creation.fileProviders.set('remote:file-thread', nextProvider);
      creation.fileIndexRevision += 1;
      for (const listener of creation.fileIndexListeners) listener();
      store.set(sessionMetaCacheAtom, {
        [getSessionRoomId(thread.id)]: { ...thread, title: 'Latest thread' },
      });
    });
    expect(chatCommits).toBe(beforeIndexUpdate);
    await act(async () => view.host.querySelectorAll('button')[1]!.click());
    expect(opens[1]).toEqual({
      provider: nextProvider,
      title: 'Latest thread',
      path: 'preview.html',
      options: { pathKind: 'canonical', source: 'html_attachment', previewHtml: true },
    });
  } finally {
    await view.unmount();
    creation.fileProviders.clear();
  }
  expect(creation.fileLeases.has(thread.id)).toBe(false);
});

it('shows the existing unavailable-file notice for an unhydrated or deleted viewer owner', async () => {
  const store = createStore();
  const thread = makeSession('restored-thread');
  store.set(currentWorkspaceIdAtom, 'ws' as WorkspaceId);
  const view = await mount(
    <Provider store={store}>
      <SessionFileScope sessionId={thread.id}>
        {() => <span>Owner available</span>}
      </SessionFileScope>
    </Provider>
  );
  try {
    expect(view.host.textContent).toContain('File content is not available');
    expect(creation.fileLeases.has(thread.id)).toBe(false);
    await act(async () =>
      store.set(sessionMetaCacheAtom, { [getSessionRoomId(thread.id)]: thread })
    );
    expect(view.host.textContent).toBe('Owner available');
    await act(async () => store.set(sessionMetaCacheAtom, {}));
    expect(view.host.textContent).toContain('File content is not available');
    expect(creation.fileLeases.has(thread.id)).toBe(false);
  } finally {
    await view.unmount();
  }
});

describe('Board project scope picker', () => {
  const project = (machine: string, name: string): BoardScopeLocalProject => ({
    machineId: `m-${machine}` as MachineId,
    machineName: machine,
    localProjectId: `p-${name}-${machine}` as LocalProjectId,
    name,
  });
  const localProjects = [
    project('n100', 'lody-ios'),
    project('devnuc', 'lody-ios'),
    project('mba', 'lody-ios'),
    project('devnuc', 'Lody'),
  ];

  it('merges a project of one name across machines into one row', () => {
    const options = buildBoardScopeOptions({
      localProjects,
      repositories: ['owner/web'],
      scope: [],
    });
    expect(
      options.map((option) =>
        option.kind === 'local'
          ? [option.name, option.projects.map((entry) => entry.machineName)]
          : [option.repoFullName]
      )
    ).toEqual([['Lody', ['devnuc']], ['lody-ios', ['devnuc', 'mba', 'n100']], ['owner/web']]);
  });

  it('ticks every machine of a row, reads a machine added later as partial and completes it', () => {
    const before = buildBoardScopeOptions({
      localProjects: localProjects.filter((entry) => entry.machineName !== 'mba'),
      repositories: [],
      scope: [],
    });
    const ios = before.find((option) => option.key === 'local:lody-ios');
    if (!ios) throw new Error('Expected the lody-ios row');
    const scope = toggleBoardScopeOption([], ios);
    expect(scope).toEqual([
      {
        kind: 'local',
        machineId: 'm-devnuc',
        localProjectId: 'p-lody-ios-devnuc',
        name: 'lody-ios',
      },
      { kind: 'local', machineId: 'm-n100', localProjectId: 'p-lody-ios-n100', name: 'lody-ios' },
    ]);
    expect(boardScopeNames(scope)).toEqual(['lody-ios']);
    // mba adds the same repository: it does not join the scope by itself.
    const after = buildBoardScopeOptions({ localProjects, repositories: [], scope });
    const grown = after.find((option) => option.key === 'local:lody-ios');
    if (!grown) throw new Error('Expected the lody-ios row');
    expect(boardScopeOptionState(grown, scope)).toBe('partial');
    const completed = toggleBoardScopeOption(scope, grown);
    expect(completed).toHaveLength(3);
    expect(boardScopeOptionState(grown, completed)).toBe('checked');
    expect(toggleBoardScopeOption(completed, grown)).toEqual([]);
  });

  it('keeps a row for a scoped project nobody sees any more, so it can be removed', () => {
    const gone = {
      kind: 'local' as const,
      machineId: 'm-old' as MachineId,
      localProjectId: 'p-old' as LocalProjectId,
      name: 'retired',
    };
    const options = buildBoardScopeOptions({ localProjects: [], repositories: [], scope: [gone] });
    expect(options).toMatchObject([
      { kind: 'local', name: 'retired', projects: [{ machineName: 'm-old' }] },
    ]);
    const [row] = options;
    if (!row) throw new Error('Expected the retired row');
    expect(toggleBoardScopeOption([gone], row)).toEqual([]);
  });
});

beforeEach(() => {
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    }
  );
});
