import { SessionRelationCard } from '../src/components/shared/session-relation-card';
// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { createStore, Provider } from 'jotai';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getSessionRoomId, type SessionHistoryParsed, type SessionId } from '@lody/shared';

import {
  lodyPresenceStatesAtom,
  lodyPresenceNowMsAtom,
  lodyPresenceSyncStateAtom,
} from '../src/atoms/presence';
import { parseLodyPresenceStates, type OperationProgressContent } from '@lody/shared';
import { setDocMetaByRoomIdAtom } from '../src/atoms/doc-meta';
import {
  MessageRowView,
  buildChatVirtualRows,
  type ChatStreamItem,
} from '../src/components/ai-gui/view';

import { SessionInfoBar } from '../src/components/sessions/session-info-bar';
import { CurrentSessionRelationsChip } from '../src/components/sessions/session-relations-chip';
import { initI18n } from '../src/i18n';

// Keep real metadata/presence updates; access filtering has its own suites.
vi.mock('../src/hooks/use-visible-session-metas', async () => {
  const { useAtomValue } = await import('jotai');
  const { allActiveSessionsAtom, archivedSessionListAtom } = await import('../src/atoms/doc-meta');
  const visibleMachineIds = new Set(['machine', 'remote', 'devnuc', 'machine-1']);
  const visibleLocalProjectKeys = new Set<string>();
  return {
    useVisibleMachineIdSet: () => ({ visibleMachineIds, isLoading: false }),
    useVisibleLocalProjectKeySet: () => ({ visibleLocalProjectKeys, isLoading: false }),
    useVisibleSessionMetas: () => ({ allActiveSessions: useAtomValue(allActiveSessionsAtom) }),
    useVisibleArchivedSessionMetas: () => ({
      archivedSessions: useAtomValue(archivedSessionListAtom),
    }),
  };
});

// This suite exercises relation rendering and navigation; collaboration controls
// and their workspace-backed actions have their own behavioral suites.
vi.mock('../src/hooks/use-session-actions', () => ({
  useSessionActions: () => ({
    setTreeCollaborationStopped: async () => {
      throw new Error('Collaboration actions are outside this navigation fixture');
    },
  }),
}));

// The workspace Role catalog is a synced room; this suite supplies its readable rows.
const readableRoles = vi.hoisted(() => ({
  current: [] as { id: string; name: string; emoji?: string }[],
}));
vi.mock('../src/hooks/use-workspace-agent-roles', () => ({
  useWorkspaceAgentRoles: () => ({ roles: readableRoles.current, synced: true }),
}));

(
  globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

const openerSessionId = 'opener-session' as SessionId;
const createdSessionId = 'created-session' as SessionId;

const completionMessage: SessionHistoryParsed = {
  id: 'create-completion',
  role: 'system',
  timestamp: '2026-08-14T12:00:00.000Z',
  read: true,
  items: [
    {
      type: 'operation_completion',
      deliveryId: 'operation:create-child:completion',
      operationId: 'create-child',
      operationKind: 'session_create',
      completion: {
        type: 'result',
        value: {
          items: [
            {
              status: 'succeeded',
              label: 'Fallback operation label',
              target: { sessionId: createdSessionId, userTurnId: 'user-turn' },
              assistantTurnId: 'assistant-turn',
            },
          ],
        },
      },
    },
  ],
};

describe('Session relation cards', () => {
  let root: Root;
  let container: HTMLDivElement;

  beforeEach(async () => {
    await initI18n('en');
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
    readableRoles.current = [];
  });

  it('names the Agent Role or provider running each created Session', async () => {
    const store = createStore();
    const childMeta = (id: string, title: string, extra: Record<string, unknown>) =>
      store.set(setDocMetaByRoomIdAtom, getSessionRoomId(id as SessionId), {
        id,
        machineId: 'machine-1',
        userId: 'user-1',
        createdAt: '2026-08-14T12:00:00.000Z',
        cliType: 'builtin',
        agentType: 'codex',
        title,
        ...extra,
      });
    childMeta('role-child', 'Review PR security', { agentRoleId: 'role-ui' });
    childMeta('plain-child', 'Fix flaky test', {});
    childMeta('gone-role-child', 'Role was deleted', { agentRoleId: 'role-deleted' });
    readableRoles.current = [{ id: 'role-ui', name: 'UI Designer', emoji: '🎨' }];

    await act(async () =>
      root.render(
        <Provider store={store}>
          <MessageRowView
            sessionId={openerSessionId}
            message={{
              id: 'identity-progress',
              role: 'system',
              read: true,
              timestamp: '2026-08-14T12:00:00.000Z',
              items: [
                {
                  type: 'operation_progress',
                  operationId: 'identity',
                  operationKind: 'session_create_many',
                  items: ['role-child', 'plain-child', 'gone-role-child', 'unsynced-child'].map(
                    (id) => ({
                      status: 'running' as const,
                      label: `Label ${id}`,
                      target: { sessionId: id as SessionId, userTurnId: `turn-${id}` },
                    })
                  ),
                },
              ],
            }}
          />
        </Provider>
      )
    );

    const cards = Array.from(container.querySelectorAll('[data-session-relation-card="opened"]'));
    const agentOf = (index: number) =>
      cards[index]?.querySelector('[data-created-session-agent]') ?? null;
    expect(agentOf(0)?.getAttribute('data-created-session-agent')).toBe('role');
    // A Role shows its own emoji, not the provider's icon.
    expect(agentOf(0)?.textContent).toBe('🎨UI Designer');
    expect(agentOf(0)?.querySelector('svg')).toBeNull();
    expect(cards[0]?.querySelector('button')?.getAttribute('aria-label')).toBe(
      'View session: UI Designer (Agent Role) · Codex · Review PR security'
    );
    expect(agentOf(1)?.getAttribute('data-created-session-agent')).toBe('provider');
    expect(agentOf(1)?.textContent).toBe('Codex');
    expect(agentOf(1)?.querySelector('svg')).not.toBeNull();
    // A Role the reader can no longer see falls back to the provider, never its id.
    expect(agentOf(2)?.textContent).toBe('Codex');
    expect(container.textContent).not.toContain('role-deleted');
    // Before the target's metadata syncs there is no identity to state.
    expect(agentOf(3)).toBeNull();
    expect(cards[3]?.textContent).toContain('Label unsynced-child');
  });

  it('renders a mixed Inbox batch with compact Board events, live titles and navigation', async () => {
    const store = createStore();
    store.set(setDocMetaByRoomIdAtom, getSessionRoomId(createdSessionId), {
      id: createdSessionId,
      machineId: 'machine-1',
      userId: 'user-1',
      createdAt: '2026-10-16T00:00:00Z',
      title: 'Review findings',
    });
    const events = ['finished', 'failed', 'waiting_user', 'notice'] as const;
    const message: SessionHistoryParsed = {
      ...completionMessage,
      items: [
        {
          type: 'operation_completion_batch',
          batchId: 'board-batch',
          memberCount: 5,
          members: [
            completionMessage.items[0] as Extract<
              import('@lody/shared').MessageContent,
              { type: 'operation_completion' }
            >,
            ...events.map((kind) => ({
              type: 'operation_completion' as const,
              deliveryId: `board-${kind}`,
              operationId: `board-${kind}`,
              operationKind: 'board_report' as const,
              completion: {
                type: 'result' as const,
                value: {
                  items: [],
                  boardReport: {
                    boardId: 'bd_test' as import('@lody/shared').BoardId,
                    events: [
                      {
                        kind,
                        sessionId: createdSessionId,
                        machineId: 'remote' as import('@lody/shared').MachineId,
                        turnId: 'review',
                        at: 1,
                        origin: 'system' as const,
                        title: 'Old title',
                        output: { text: 'Original review conclusion\nDetails in the session.' },
                      },
                    ],
                  },
                },
              },
            })),
          ],
        },
      ],
    };
    let opened: unknown;
    await act(async () =>
      root.render(
        <Provider store={store}>
          <MessageRowView
            message={message}
            sessionId={openerSessionId}
            onNavigateSession={(target) => {
              opened = target;
            }}
          />
        </Provider>
      )
    );
    expect(container.querySelectorAll('[data-session-relation-card="opened"]')).toHaveLength(5);
    expect(container.textContent).toContain('Waiting for you');
    expect(container.textContent).toContain('Notice');
    expect(container.textContent).not.toContain('Old title');
    expect(container.querySelectorAll('[data-session-creation-status="notice"]')).toHaveLength(1);
    await act(async () =>
      container
        .querySelector<HTMLButtonElement>('[data-session-creation-status="notice"]')
        ?.closest('button')
        ?.click()
    );
    expect(opened).toEqual({ sessionId: createdSessionId });
    expect(container.querySelectorAll('details')).toHaveLength(0);
  });
  it('shows a Board main session each assigned thread as it is now, and no long receipt', async () => {
    const store = createStore();
    const online = parseLodyPresenceStates({
      machine: { kind: 'machine', machineId: 'devnuc', instanceId: 'test', updatedAt: 1000 },
    });
    store.set(lodyPresenceNowMsAtom, 1000);
    store.set(lodyPresenceSyncStateAtom, 'synced');
    store.set(lodyPresenceStatesAtom, online);
    store.set(setDocMetaByRoomIdAtom, getSessionRoomId(openerSessionId), {
      id: openerSessionId,
      machineId: 'machine-1',
      userId: 'user-1',
      createdAt: '2026-10-16T00:00:00Z',
      boardId: 'bd_test',
      boardRole: 'coordinator',
    });
    const thread = {
      id: createdSessionId,
      machineId: 'devnuc',
      userId: 'user-1',
      createdAt: '2026-10-16T00:00:00Z',
      title: 'Implement the dispatcher',
      agentType: 'codex',
      boardId: 'bd_test',
      isWorktree: true,
      lastMessageAt: 20,
      lastReadAt: 10,
      latestUserMsgId: 'user-turn',
      lastHandledUserMsgId: 'user-turn',
    };
    store.set(setDocMetaByRoomIdAtom, getSessionRoomId(createdSessionId), thread);
    const progress: SessionHistoryParsed = {
      id: 'create-progress',
      role: 'system',
      read: true,
      timestamp: '2026-08-14T12:00:00.000Z',
      items: [
        {
          type: 'operation_progress',
          operationId: 'create-child',
          operationKind: 'session_create',
          items: [
            {
              // The creating Operation finished long ago; the card follows the thread.
              status: 'succeeded',
              label: 'Created child',
              target: { sessionId: createdSessionId, userTurnId: 'user-turn' },
            },
          ],
        },
      ],
    };
    const onNavigateSession = vi.fn();
    const render = (message: SessionHistoryParsed) =>
      act(async () =>
        root.render(
          <Provider store={store}>
            <MessageRowView
              message={message}
              sessionId={openerSessionId}
              onNavigateSession={onNavigateSession}
            />
          </Provider>
        )
      );
    await render(progress);
    const card = container.querySelector(`[data-board-thread-card="${createdSessionId}"]`);
    expect(container.querySelector('[data-session-relation-card]')).toBeNull();
    expect(card?.textContent).toContain('Implement the dispatcher');
    expect(card?.textContent).toContain('devnuc');
    expect(card?.textContent).toContain('Worktree');
    expect(card?.querySelector('[data-session-unread-dot]')).not.toBeNull();
    await act(async () => card?.querySelector('button')?.click());
    expect(onNavigateSession).toHaveBeenLastCalledWith({ sessionId: createdSessionId });
    // The thread asks the user something: the same card turns to ✋.
    await act(async () =>
      store.set(setDocMetaByRoomIdAtom, getSessionRoomId(createdSessionId), {
        ...thread,
        lastReadAt: 20,
        awaitingUserSince: 30,
      })
    );
    expect(card?.querySelector('[data-session-unread-dot]')).toBeNull();
    expect(card?.querySelector('[data-session-row-indicator] svg')).not.toBeNull();
    // A completed, read thread keeps one quiet check in the leading status slot.
    await act(async () =>
      store.set(setDocMetaByRoomIdAtom, getSessionRoomId(createdSessionId), {
        ...thread,
        lastReadAt: 20,
      })
    );
    const check = card?.querySelector('svg.lucide-check');
    expect(check).not.toBeNull();
    expect(check?.getAttribute('width')).toBe('14');
    expect(check?.parentElement).toBe(card?.querySelector('button > span')?.firstElementChild);
    const setThread = (patch: Record<string, unknown>) =>
      act(async () =>
        store.set(setDocMetaByRoomIdAtom, getSessionRoomId(createdSessionId), {
          ...thread,
          lastReadAt: 20,
          ...patch,
        })
      );
    // Even an old, unfinished creation record follows the tree's current state.
    {
      const content = progress.items[0] as OperationProgressContent;
      await render({
        ...progress,
        items: [
          { ...content, items: content.items.map((item) => ({ ...item, status: 'created' })) },
        ],
      });
      expect(card?.querySelector('svg.lucide-check')).not.toBeNull();
    }
    await render(progress);
    expect(card?.querySelector('svg.lucide-check')).not.toBeNull();
    // Follow-ups, child receipts and scheduled turns no longer invalidate the check forever.
    await setThread({ latestUserMsgId: 'followup', lastHandledUserMsgId: 'followup' });
    expect(card?.querySelector('svg.lucide-check')).not.toBeNull();
    await setThread({ collaborationStopped: true });
    expect(card?.querySelector('svg.lucide-check')).toBeNull();
    await setThread({});
    // Fresh heartbeats keep members online while the transport is not synced
    // (a local-only workspace stays idle).
    for (const state of ['idle', 'connecting', 'disconnected'] as const) {
      await act(async () => store.set(lodyPresenceSyncStateAtom, state));
      expect(card?.querySelector('svg.lucide-check')).not.toBeNull();
    }
    await act(async () => {
      store.set(lodyPresenceSyncStateAtom, 'synced');
      store.set(lodyPresenceStatesAtom, {});
    });
    expect(card?.querySelector('svg.lucide-check')).toBeNull();
    await act(async () => store.set(lodyPresenceStatesAtom, online));
    expect(card?.querySelector('svg.lucide-check')).not.toBeNull();
    // A fresh idle session has not completed anything yet.
    await act(async () =>
      store.set(setDocMetaByRoomIdAtom, getSessionRoomId(createdSessionId), {
        ...thread,
        lastMessageAt: undefined,
        lastReadAt: undefined,
        latestUserMsgId: undefined,
        lastHandledUserMsgId: undefined,
      })
    );
    expect(card?.querySelector('svg.lucide-check')).toBeNull();
    await setThread({});
    // Mixed system rows and legacy standalone completions carry the same exact result.
    await render({ ...progress, items: [...progress.items, { type: 'text', text: 'Context' }] });
    expect(container.querySelector('[data-board-thread-card] svg.lucide-check')).not.toBeNull();
    await render(completionMessage);
    expect(container.querySelector('[data-board-thread-card] svg.lucide-check')).not.toBeNull();
    // Results that went along with a message are one line, not replies.
    await render({
      id: 'batch',
      role: 'system',
      read: true,
      timestamp: '2026-08-14T12:00:00.000Z',
      items: [
        {
          type: 'operation_completion_batch',
          batchId: 'board-batch',
          memberCount: 2,
          members: [
            completionMessage.items[0] as Extract<
              import('@lody/shared').MessageContent,
              { type: 'operation_completion' }
            >,
          ],
        },
      ],
    });
    expect(container.querySelector('[data-board-updates-attached]')?.textContent).toContain(
      'thread updates went to the main session'
    );
    expect(container.querySelector('[data-session-relation-card]')).toBeNull();
    expect(container.querySelector('[data-board-thread-card]')).toBeNull();
  });

  it('turns a successful session_create completion into a live Session card', async () => {
    const store = createStore();
    store.set(setDocMetaByRoomIdAtom, getSessionRoomId(createdSessionId), {
      id: createdSessionId,
      machineId: 'machine-1',
      userId: 'user-1',
      createdAt: '2026-08-14T12:00:00.000Z',
      title: 'Generated child conversation title',
    });
    const onNavigateSession = vi.fn();

    await act(async () => {
      root.render(
        <Provider store={store}>
          <MessageRowView
            message={completionMessage}
            sessionId={openerSessionId}
            onNavigateSession={onNavigateSession}
          />
        </Provider>
      );
    });

    expect(container.textContent).toContain('Generated child conversation title');
    expect(container.textContent).not.toContain('Fallback operation label');

    await act(async () => {
      Array.from(container.querySelectorAll<HTMLButtonElement>('button'))
        .find((button) => button.getAttribute('aria-label')?.startsWith('View session:'))
        ?.click();
    });
    expect(onNavigateSession).toHaveBeenCalledWith({ sessionId: createdSessionId });
  });

  it('shows the reply a message Operation received, instead of its id and counts', async () => {
    const store = createStore();
    store.set(setDocMetaByRoomIdAtom, getSessionRoomId(createdSessionId), {
      id: createdSessionId,
      machineId: 'machine-1',
      userId: 'user-1',
      createdAt: '2026-08-14T12:00:00.000Z',
      title: 'Portal selection regression',
    });
    const onNavigateSession = vi.fn();
    const chatCompletion: SessionHistoryParsed = {
      ...completionMessage,
      items: [
        {
          type: 'operation_completion',
          deliveryId: 'operation:pr789:completion',
          operationId: 'pr789-fix-regression-test-portal-selection-20260917',
          operationKind: 'session_chat',
          completion: {
            type: 'result',
            value: {
              items: [
                {
                  status: 'succeeded',
                  target: { sessionId: createdSessionId, userTurnId: 'user-turn' },
                  assistantTurnId: 'assistant-turn',
                  output: { text: 'Fixed the portal\n\nselection test; CI is green.' },
                },
              ],
            },
          },
        },
      ],
    };

    await act(async () => {
      root.render(
        <Provider store={store}>
          <MessageRowView
            message={chatCompletion}
            sessionId={openerSessionId}
            onNavigateSession={onNavigateSession}
          />
        </Provider>
      );
    });

    const text = container.textContent ?? '';
    expect(text).toContain('Reply received');
    expect(text).toContain('Portal selection regression');
    // The card carries the reply's opening only; the rest lives in the dialog.
    expect(text).toContain('Fixed the portal');
    expect(text).not.toContain('CI is green');
    expect(text).not.toContain('pr789-fix-regression-test-portal-selection-20260917');
    expect(text).not.toMatch(/items ·/);
    await act(async () => {
      Array.from(container.querySelectorAll<HTMLButtonElement>('button'))
        .find((button) => button.textContent?.includes('View session'))
        ?.click();
    });
    expect(onNavigateSession).toHaveBeenCalledWith({ sessionId: createdSessionId });
  });

  it('shows a navigable card before completion and updates the same card through target states', async () => {
    const store = createStore();
    const onNavigateSession = vi.fn();
    let card: Element | null = null;
    for (const status of ['created', 'running', 'succeeded', 'failed', 'cancelled'] as const) {
      const message: SessionHistoryParsed = {
        id: 'create-progress',
        role: 'system',
        read: true,
        timestamp: '2026-08-14T12:00:00.000Z',
        items: [
          {
            type: 'operation_progress',
            operationId: 'create-child',
            operationKind: 'session_create',
            items: [
              {
                status,
                label: 'Created child Tab',
                target: { sessionId: createdSessionId, userTurnId: 'user-turn' },
              },
            ],
          },
        ],
      };
      await act(async () => {
        root.render(
          <Provider store={store}>
            <MessageRowView
              message={message}
              sessionId={openerSessionId}
              onNavigateSession={onNavigateSession}
            />
          </Provider>
        );
      });
      const current = container.querySelector('[data-session-relation-card="opened"]');
      expect(current).not.toBeNull();
      if (card) expect(current).toBe(card);
      card = current;
      expect(
        container.querySelector('[role="status"]')?.getAttribute('data-session-creation-status')
      ).toBe(status);
      expect(container.textContent).toContain('Created child Tab');
      const button = container.querySelector<HTMLButtonElement>('button');
      expect(button?.disabled).toBe(false);
      await act(async () => button?.click());
      expect(onNavigateSession).toHaveBeenLastCalledWith({ sessionId: createdSessionId });
    }
  });

  it('renders independent batch target states without waiting for the whole batch', async () => {
    await act(async () =>
      root.render(
        <Provider store={createStore()}>
          <MessageRowView
            sessionId={openerSessionId}
            message={{
              id: 'batch-progress',
              role: 'system',
              read: true,
              timestamp: '2026-08-14T12:00:00.000Z',
              items: [
                {
                  type: 'operation_progress',
                  operationId: 'batch',
                  operationKind: 'session_create_many',
                  items: [
                    {
                      status: 'running',
                      label: 'Still working',
                      target: { sessionId: createdSessionId, userTurnId: 'turn-1' },
                    },
                    {
                      status: 'succeeded',
                      label: 'Already finished',
                      target: { sessionId: 'second-child' as SessionId, userTurnId: 'turn-2' },
                    },
                  ],
                },
              ],
            }}
          />
        </Provider>
      )
    );
    expect(container.querySelectorAll('[data-session-relation-card="opened"]')).toHaveLength(2);
    expect(container.querySelector('[data-session-creation-status="running"]')).not.toBeNull();
    expect(container.querySelector('[data-session-creation-status="succeeded"]')).not.toBeNull();
  });

  it('groups separate creation records, retains their turn range, and keeps navigation live when toggled', async () => {
    const items: ChatStreamItem[] = Array.from({ length: 8 }, (_, index) => ({
      type: 'message',
      sessionId: openerSessionId,
      turnIndex: index + 3,
      message: {
        id: `progress-${index}`,
        role: 'system',
        read: true,
        timestamp: '2026-10-11T00:00:00Z',
        items: [
          {
            type: 'operation_progress',
            operationId: `operation-${index}`,
            operationKind: 'session_create',
            items: [
              {
                status: 'running',
                label: `Child ${index + 1}`,
                target: { sessionId: `child-${index}` as SessionId, userTurnId: `turn-${index}` },
              },
            ],
          },
        ],
      },
    }));
    const rows = buildChatVirtualRows({ items, lastAssistantMessageId: null, expansionVersion: 0 });
    expect(rows).toHaveLength(1);
    expect(
      buildChatVirtualRows({
        items,
        lastAssistantMessageId: null,
        expansionVersion: 0,
        groupCreatedSessions: false,
      })
    ).toHaveLength(8);
    const row = rows[0]!;
    if (row.type !== 'standard' || row.item.type !== 'message')
      throw new Error('Expected creation row');
    expect(row.messageIndex).toBe(3);
    const onNavigateSession = vi.fn();
    await act(async () =>
      root.render(
        <Provider store={createStore()}>
          <MessageRowView
            message={row.item.type === 'message' ? row.item.message : completionMessage}
            sessionId={openerSessionId}
            onNavigateSession={onNavigateSession}
          />
        </Provider>
      )
    );
    const toggle = container.querySelector<HTMLButtonElement>('button[aria-expanded]')!;
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    expect(container.querySelectorAll('[data-session-relation-card="opened"]')).toHaveLength(8);
    await act(async () => toggle.click());
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    await act(async () =>
      container.querySelector<HTMLButtonElement>('button[title="Child 8"]')!.click()
    );
    expect(onNavigateSession.mock.calls.at(-1)?.[0]).toEqual({ sessionId: 'child-7' });
    await act(async () => toggle.click());
    expect(toggle.getAttribute('aria-expanded')).toBe('false');

    const boundary: ChatStreamItem = {
      type: 'message',
      sessionId: openerSessionId,
      turnIndex: 7,
      message: {
        ...completionMessage,
        id: 'boundary',
        role: 'user',
        items: [{ type: 'text', text: 'Continue' }],
      },
    };
    const split = buildChatVirtualRows({
      items: [...items.slice(0, 4), boundary, ...items.slice(4)],
      lastAssistantMessageId: null,
      expansionVersion: 0,
    });
    expect(split).toHaveLength(3);
  });

  it('renders session_chat progress as sent messages, groups chat calls separately from create calls, and keeps chat reply cards on completion', async () => {
    const store = createStore();
    store.set(setDocMetaByRoomIdAtom, getSessionRoomId(createdSessionId), {
      id: createdSessionId,
      machineId: 'machine-1',
      userId: 'user-1',
      createdAt: '2026-08-14T12:00:00.000Z',
      cliType: 'builtin',
      agentType: 'codex',
      title: 'Existing worker session',
    });
    const onNavigateSession = vi.fn();

    let card: Element | null = null;
    for (const status of ['created', 'running', 'succeeded', 'failed', 'cancelled'] as const) {
      const message: SessionHistoryParsed = {
        id: 'chat-progress',
        role: 'system',
        read: true,
        timestamp: '2026-08-14T12:00:00.000Z',
        items: [
          {
            type: 'operation_progress',
            operationId: 'chat-follow-up',
            operationKind: 'session_chat',
            items: [
              {
                status,
                label: 'Fallback chat label',
                target: { sessionId: createdSessionId, userTurnId: 'chat-turn-1' },
              },
            ],
          },
        ],
      };
      await act(async () => {
        root.render(
          <Provider store={store}>
            <MessageRowView
              message={message}
              sessionId={openerSessionId}
              onNavigateSession={onNavigateSession}
            />
          </Provider>
        );
      });
      expect(container.querySelector('[data-sent-message-list]')).not.toBeNull();
      expect(container.querySelector('[data-created-session-list]')).toBeNull();
      expect(container.textContent).toContain('1 sent message');
      expect(container.textContent).toContain('Existing worker session');
      expect(container.textContent).toContain('Codex');
      const current = container.querySelector('[data-session-relation-card="opened"]');
      expect(current).not.toBeNull();
      if (card) expect(current).toBe(card);
      card = current;
      const statusNode = container.querySelector('[role="status"]');
      expect(statusNode?.getAttribute('data-session-creation-status')).toBe(status);
      if (status === 'created') {
        expect(statusNode?.textContent).toBe('Sent');
      }
      const button = container.querySelector<HTMLButtonElement>('button');
      await act(async () => button?.click());
      expect(onNavigateSession).toHaveBeenLastCalledWith({ sessionId: createdSessionId });
    }

    const createItem: ChatStreamItem = {
      type: 'message',
      sessionId: openerSessionId,
      turnIndex: 0,
      message: {
        id: 'create-before-chat',
        role: 'system',
        read: true,
        timestamp: '2026-10-11T00:00:00Z',
        items: [
          {
            type: 'operation_progress',
            operationId: 'op-create',
            operationKind: 'session_create',
            items: [
              {
                status: 'running',
                label: 'Created child',
                target: { sessionId: 'child-a' as SessionId, userTurnId: 't-a' },
              },
            ],
          },
        ],
      },
    };
    const chatItems: ChatStreamItem[] = Array.from({ length: 6 }, (_, index) => ({
      type: 'message',
      sessionId: openerSessionId,
      turnIndex: index + 1,
      message: {
        id: `chat-progress-${index}`,
        role: 'system',
        read: true,
        timestamp: '2026-10-11T00:00:01Z',
        items: [
          {
            type: 'operation_progress',
            operationId: `op-chat-${index}`,
            operationKind: index === 0 ? 'session_chat_many' : 'session_chat',
            items: [
              {
                status: index % 2 === 0 ? 'succeeded' : 'running',
                label: `Chat target ${index + 1}`,
                target: { sessionId: `worker-${index}` as SessionId, userTurnId: `ct-${index}` },
              },
            ],
          },
        ],
      },
    }));
    const chatCompletionItem: ChatStreamItem = {
      type: 'message',
      sessionId: openerSessionId,
      turnIndex: 7,
      message: {
        id: 'chat-completion-after-progress',
        role: 'system',
        read: true,
        timestamp: '2026-10-11T00:00:02Z',
        items: [
          {
            type: 'operation_completion',
            deliveryId: 'delivery-chat-0',
            operationId: 'op-chat-0',
            operationKind: 'session_chat',
            progressMessageId: 'chat-progress-0',
            completion: {
              type: 'result',
              value: {
                items: [
                  {
                    status: 'succeeded',
                    target: { sessionId: createdSessionId, userTurnId: 'chat-turn-1' },
                    assistantTurnId: 'assistant-reply',
                    output: { text: 'Finished reviewing the follow-up task.' },
                  },
                ],
              },
            },
          },
        ],
      },
    };

    const groupedRows = buildChatVirtualRows({
      items: [createItem, ...chatItems, chatCompletionItem],
      lastAssistantMessageId: null,
      expansionVersion: 0,
    });
    expect(groupedRows).toHaveLength(3);

    await act(async () =>
      root.render(
        <Provider store={store}>
          {groupedRows.map((row) =>
            row.type === 'standard' && row.item.type === 'message' ? (
              <MessageRowView
                key={row.key}
                message={row.item.message}
                sessionId={openerSessionId}
                onNavigateSession={onNavigateSession}
              />
            ) : null
          )}
        </Provider>
      )
    );
    expect(container.querySelectorAll('[data-created-session-list]')).toHaveLength(1);
    expect(container.querySelectorAll('[data-sent-message-list]')).toHaveLength(1);
    const sentPanel = container.querySelector('[data-sent-message-list]')!;
    const sentToggle = sentPanel.querySelector<HTMLButtonElement>('button[aria-expanded]')!;
    expect(sentToggle.getAttribute('aria-expanded')).toBe('false');
    expect(sentToggle.textContent).toContain('Expand · 6 sent messages');
    await act(async () => sentToggle.click());
    expect(sentToggle.getAttribute('aria-expanded')).toBe('true');
    expect(sentToggle.textContent).toContain('Collapse · 6 sent messages');
    expect(container.querySelector('[data-operation-reply-card="succeeded"]')?.textContent).toContain(
      'Finished reviewing the follow-up task.'
    );

    await act(async () =>
      root.render(
        <Provider store={store}>
          <MessageRowView
            sessionId={openerSessionId}
            message={{
              id: 'mixed-progress-turn',
              role: 'system',
              read: true,
              timestamp: '2026-10-11T00:00:03Z',
              items: [
                {
                  type: 'operation_progress',
                  operationId: 'mixed-create',
                  operationKind: 'session_create',
                  items: [
                    {
                      status: 'running',
                      label: 'Mixed create child',
                      target: { sessionId: 'mixed-c' as SessionId, userTurnId: 'mc-1' },
                    },
                  ],
                },
                {
                  type: 'operation_progress',
                  operationId: 'mixed-chat',
                  operationKind: 'session_chat',
                  items: [
                    {
                      status: 'created',
                      label: 'Mixed chat target',
                      target: { sessionId: 'mixed-m' as SessionId, userTurnId: 'mm-1' },
                    },
                  ],
                },
              ],
            }}
            onNavigateSession={onNavigateSession}
          />
        </Provider>
      )
    );
    expect(container.querySelectorAll('[data-created-session-list]')).toHaveLength(1);
    expect(container.querySelectorAll('[data-sent-message-list]')).toHaveLength(1);
    expect(
      container.querySelector('[data-sent-message-list] [role="status"]')?.textContent
    ).toBe('Sent');
  });

  it('keeps legacy failure summaries outside grouped successful creations', async () => {
    const completion = completionMessage.items[0]!;
    if (completion.type !== 'operation_completion' || completion.completion.type !== 'result')
      throw new Error('fixture');
    const success = completion.completion.value.items[0]!;
    const failed: SessionHistoryParsed = {
      ...completionMessage,
      id: 'failed',
      items: [
        {
          ...completion,
          completion: {
            type: 'result',
            value: {
              items: [
                success,
                {
                  status: 'failed',
                  label: 'Unavailable child',
                  error: { code: 'UNAVAILABLE', message: 'Target offline', retryable: true },
                },
              ],
            },
          },
        },
      ],
    };
    const rows = buildChatVirtualRows({
      lastAssistantMessageId: null,
      expansionVersion: 0,
      items: [completionMessage, { ...completionMessage, id: 'second-success' }, failed].map(
        (message, turnIndex) => ({
          type: 'message',
          sessionId: openerSessionId,
          turnIndex,
          message,
        })
      ),
    });
    expect(rows).toHaveLength(2);
    await act(async () =>
      root.render(
        <Provider store={createStore()}>
          {rows.map((row) =>
            row.type === 'standard' && row.item.type === 'message' ? (
              <MessageRowView
                key={row.key}
                message={row.item.message}
                sessionId={openerSessionId}
              />
            ) : null
          )}
        </Provider>
      )
    );
    expect(container.querySelectorAll('[data-session-relation-card="opened"]')).toHaveLength(3);
    expect(container.textContent).toContain('Target offline');
    expect(container.querySelector('[data-created-session-list]')?.textContent).not.toContain(
      'Target offline'
    );
  });

  it('does not duplicate target cards on completion when progress was published', async () => {
    const completion = completionMessage.items[0];
    if (completion.type !== 'operation_completion') throw new Error('Expected completion fixture');
    await act(async () =>
      root.render(
        <MessageRowView
          message={{
            ...completionMessage,
            items: [{ ...completion, progressMessageId: 'create-progress' }],
          }}
          sessionId={openerSessionId}
        />
      )
    );
    expect(container.querySelector('[data-session-relation-card="opened"]')).toBeNull();
    expect(container.textContent).toBe('');
  });

  it('retains delivery uncertainty even when every preview member is hidden', async () => {
    const completion = completionMessage.items[0];
    if (completion.type !== 'operation_completion') throw new Error('fixture');
    await act(async () =>
      root.render(
        <MessageRowView
          sessionId={openerSessionId}
          message={{
            ...completionMessage,
            items: [
              {
                type: 'operation_completion_batch',
                batchId: 'uncertain-batch',
                memberCount: 1,
                deliveryStatus: 'unknown',
                members: [{ ...completion, progressMessageId: 'progress' }],
              },
            ],
          }}
        />
      )
    );
    expect(container.textContent).toContain('model delivery is uncertain');
    expect(container.textContent).not.toContain('orchestration.operationCompleted');
  });

  it('retains targetless failure details alongside published creation progress', async () => {
    const completion = completionMessage.items[0];
    if (completion.type !== 'operation_completion') throw new Error('fixture');
    await act(async () =>
      root.render(
        <MessageRowView
          sessionId={openerSessionId}
          message={{
            ...completionMessage,
            items: [
              {
                ...completion,
                progressMessageId: 'progress',
                completion: {
                  type: 'result',
                  value: {
                    items: [
                      {
                        status: 'failed',
                        label: 'Unavailable target',
                        error: {
                          code: 'TARGET_FAILED',
                          message: 'Target unavailable',
                          retryable: false,
                        },
                      },
                    ],
                  },
                },
              },
            ],
          }}
        />
      )
    );
    expect(container.textContent).toContain('Target unavailable');
    expect(container.textContent).toContain('Operation failed');
    expect(container.textContent).not.toContain('Operation completed');
  });

  it.each([false, true])(
    'counts successful targets even when progress hides their cards (%s)',
    async (withProgress) => {
      const completion = completionMessage.items[0];
      if (completion.type !== 'operation_completion') throw new Error('fixture');
      await act(async () =>
        root.render(
          <MessageRowView
            sessionId={openerSessionId}
            message={{
              ...completionMessage,
              items: [
                {
                  ...completion,
                  ...(withProgress ? { progressMessageId: 'progress' } : {}),
                  completion: {
                    type: 'result',
                    value: {
                      items: [
                        {
                          status: 'succeeded',
                          target: { sessionId: createdSessionId, userTurnId: 'user-turn' },
                          assistantTurnId: 'assistant-turn',
                        },
                        {
                          status: 'failed',
                          label: 'Unavailable',
                          error: {
                            code: 'INVALID_ITEM',
                            message: 'Synthetic failure',
                            retryable: false,
                          },
                        },
                      ],
                    },
                  },
                },
              ],
            }}
          />
        )
      );
      expect(container.textContent).toContain('1 succeeded · 1 failed · 0 cancelled');
      expect(container.textContent).toContain('Synthetic failure');
      expect(container.textContent).not.toContain('Operation completed');
    }
  );

  it('keeps a long reply to its opening line and shows all of it in a dialog', async () => {
    const opening =
      'I will first read the failing Tests log and re-check the portal selection logic.';
    const middle = Array.from({ length: 6 }, (_, i) => `Detail paragraph ${i + 1}.`).join('\n\n');
    const conclusion = 'Conclusion: the portal test now waits for mount, and CI is green.';
    const reply = `${opening}\n\n${middle}\n\n${conclusion}`;
    await act(async () => {
      root.render(
        <Provider store={createStore()}>
          <MessageRowView
            message={{
              ...completionMessage,
              items: [
                {
                  type: 'operation_completion',
                  deliveryId: 'operation:long:completion',
                  operationId: 'long-reply',
                  operationKind: 'session_chat',
                  completion: {
                    type: 'result',
                    value: {
                      items: [
                        {
                          status: 'succeeded',
                          target: { sessionId: createdSessionId, userTurnId: 'user-turn' },
                          assistantTurnId: 'assistant-turn',
                          output: { text: reply },
                        },
                      ],
                    },
                  },
                },
              ],
            }}
            sessionId={openerSessionId}
          />
        </Provider>
      );
    });

    const card = container.querySelector('[data-operation-reply-card="succeeded"]');
    expect(card?.textContent).toContain(opening);
    expect(card?.textContent).not.toContain('Detail paragraph');
    expect(card?.textContent).not.toContain(conclusion);
    expect(document.querySelector('[role="dialog"]')).toBeNull();

    await act(async () =>
      Array.from(card?.querySelectorAll<HTMLButtonElement>('button') ?? [])
        .find((button) => button.textContent === opening)
        ?.click()
    );
    const dialog = document.querySelector('[role="dialog"]');
    expect(dialog?.textContent).toContain('Detail paragraph 6.');
    expect(dialog?.textContent).toContain(conclusion);
  });

  it('opens the whole related-Sessions tree from the info-bar chip and routes Tabs by root', async () => {
    const store = createStore();
    const meta = (id: string, title: string, extra: Record<string, unknown> = {}) =>
      store.set(setDocMetaByRoomIdAtom, getSessionRoomId(id as SessionId), {
        id,
        machineId: 'machine-1',
        userId: 'user-1',
        createdAt: '2026-08-14T12:00:00.000Z',
        cliType: 'builtin',
        agentType: 'codex',
        title,
        ...extra,
      });
    // top ─ opener[tab] ─ created (current)
    meta('top', 'Top');
    meta(openerSessionId, 'Opener', { openedBySessionId: 'top' });
    meta('opener-tab', 'Opener tab', {
      parentSessionId: openerSessionId,
      openedBySessionId: openerSessionId,
      createdAt: '2026-08-14T12:01:00.000Z',
    });
    meta(createdSessionId, 'Created', {
      openedBySessionId: 'opener-tab',
      openedByRootSessionId: openerSessionId,
    });
    const opened: unknown[] = [];

    await act(async () => {
      root.render(
        <Provider store={store}>
          <SessionInfoBar
            status={null}
            relations={
              <CurrentSessionRelationsChip
                sessionId={createdSessionId}
                onOpenSession={(target) => opened.push(target)}
              />
            }
          />
        </Provider>
      );
    });

    const chip = container.querySelector<HTMLButtonElement>('button[aria-haspopup="dialog"]');
    expect(chip?.textContent).toBe('3');
    await act(async () => chip?.click());

    const rows = Array.from(document.querySelectorAll('[data-session-relation-row]'));
    expect(rows.map((row) => row.textContent)).toEqual(['Top', 'Opener', 'Opener tab', 'Created']);
    expect(
      document
        .querySelector(`[data-session-relation-row="${createdSessionId}"]`)
        ?.getAttribute('aria-current')
    ).toBe('page');

    await act(async () =>
      document.querySelector<HTMLButtonElement>('[data-session-relation-row="opener-tab"]')?.click()
    );
    expect(opened).toEqual([{ sessionId: openerSessionId, tabSessionId: 'opener-tab' }]);
  });
});
