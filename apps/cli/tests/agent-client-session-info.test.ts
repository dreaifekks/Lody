import { describe, expect, it, vi } from 'vitest';
import type { ACPSessionId, SessionId } from '@lody/shared';
import type { PromptRequest, SessionNotification } from '@agentclientprotocol/sdk';

import { AgentClient, type AgentSessionTitleUpdate } from '../src/agent/agent-client';
import type { Logger } from '../src/utils/logger';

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

function createTestClient(agentType: string) {
  const onUpdateMessage = vi.fn();
  const onSessionTitleUpdate = vi.fn();
  const onAgentWarning = vi.fn();
  const client = new AgentClient({
    sessionId: 'test-session' as SessionId,
    logger: createSilentLogger(),
    terminalManager: {} as never,
    agentConfig: { cliType: 'builtin', agentType },
    onUpdateMessage,
    onRequestPermission: vi.fn(async () => ({ outcome: { outcome: 'cancelled' as const } })),
    onSessionTitleUpdate,
    onAgentWarning,
  });
  // @ts-expect-error - accessing private field for test setup
  client.acpSessionId = 'acp-test' as ACPSessionId;
  return { client, onUpdateMessage, onSessionTitleUpdate, onAgentWarning };
}

const sessionInfoNotification = (update: Record<string, unknown>): SessionNotification =>
  ({
    sessionId: 'acp-test',
    update: { sessionUpdate: 'session_info_update', ...update },
  }) as unknown as SessionNotification;

describe('AgentClient goal prompt transport', () => {
  it.each(['pause', 'clear'] as const)(
    'sends cold %s through the advertised prompt transport',
    async (action) => {
      const { client } = createTestClient('codex');
      const requests: PromptRequest[] = [];
      Object.assign(client, {
        transport: {
          kind: 'v1',
          lodyCapabilities: {
            goal: {
              version: 1,
              actions: ['set', 'pause', 'resume', 'clear'],
              controlActions: ['pause', 'clear'],
              promptActions: ['set', 'pause', 'resume', 'clear'],
            },
          },
          connection: {
            prompt: async (request: PromptRequest) => {
              requests.push(request);
              return { stopReason: 'end_turn' as const };
            },
          },
        },
      });
      expect(client.resolveGoalActionTransport(action)).toBe('request');
      await expect(
        client.prompt('acp-test' as ACPSessionId, [], { goalControl: { action } })
      ).resolves.toEqual({ stopReason: 'end_turn' });
      expect(requests).toEqual([
        {
          sessionId: 'acp-test',
          prompt: [],
          _meta: { lody: { goalControl: { version: 1, action } } },
        },
      ]);

      // Manual commands are still ordinary prompts, not rewritten as button metadata.
      await client.prompt('acp-test' as ACPSessionId, [{ type: 'text', text: '/goal Ship it' }]);
      expect(requests[1]).toEqual({
        sessionId: 'acp-test',
        prompt: [{ type: 'text', text: '/goal Ship it' }],
      });
    }
  );
});

describe('AgentClient session title updates', () => {
  it.each([
    [
      'builtin',
      'claude',
      false,
      undefined,
      { title: 'Accepted', titleSource: 'generated', acpSessionId: 'acp-test' },
    ],
    [
      'builtin',
      'grok',
      false,
      undefined,
      { title: 'Accepted', titleSource: 'generated', acpSessionId: 'acp-test' },
    ],
    [
      'builtin',
      'antigravity',
      false,
      undefined,
      { title: 'Accepted', titleSource: 'generated', acpSessionId: 'acp-test' },
    ],
    [
      'registry',
      'antigravity-acp',
      false,
      undefined,
      { title: 'Accepted', titleSource: 'generated', acpSessionId: 'acp-test' },
    ],
    ['builtin', 'codex', false, { codex: { titleSource: 'explicit' } }, undefined],
    ['builtin', 'codex', false, undefined, undefined],
    ['builtin', 'kimi', false, undefined, undefined],
    [
      'custom',
      'custom',
      true,
      { lody: { titleSource: 'generated' } },
      { title: 'Accepted', titleSource: 'generated', acpSessionId: 'acp-test' },
    ],
    [
      'custom',
      'custom',
      true,
      { lody: { titleSource: 'explicit' } },
      { title: 'Accepted', titleSource: 'explicit', acpSessionId: 'acp-test' },
    ],
    [
      'custom',
      'custom',
      false,
      { lody: { titleSource: 'explicit' } },
      { title: 'Accepted', titleSource: 'explicit', acpSessionId: 'acp-test' },
    ],
    ['custom', 'custom', true, { lody: { titleSource: 'fallback' } }, undefined],
    ['custom', 'custom', true, { lody: { titleSource: 'unset' } }, undefined],
    ['custom', 'custom', true, undefined, undefined],
    ['custom', 'custom', false, { lody: { titleSource: 'generated' } }, undefined],
    ['builtin', 'claude', true, { lody: { titleSource: 'fallback' } }, undefined],
    ['builtin', 'claude', true, undefined, undefined],
    [
      'builtin',
      'codex',
      true,
      { lody: { titleSource: 'fallback' }, codex: { titleSource: 'explicit' } },
      undefined,
    ],
    ['builtin', 'claude', false, { lody: { titleSource: 'unknown' } }, undefined],
  ] as const)(
    'routes %s/%s title with capability=%s and metadata=%j',
    async (cliType, provider, advertised, meta, expected) => {
      const titles: AgentSessionTitleUpdate[] = [];
      const { client } = createTestClient(provider);
      Object.assign(client, {
        transport: {
          kind: 'v1',
          lodyCapabilities: advertised ? { sessionTitle: { version: 1 } } : {},
        },
      });
      // Observe the title consumer's resulting state, not callback counts.
      Object.assign(client, {
        options: {
          // @ts-expect-error private options are only read for this boundary fixture
          ...client.options,
          agentConfig: {
            cliType,
            agentType: provider,
          },
          onSessionTitleUpdate: (update: AgentSessionTitleUpdate) => titles.push(update),
        },
      });
      await client.sessionUpdate(sessionInfoNotification({ title: '  Accepted  ', _meta: meta }));
      expect(titles).toEqual(expected ? [expected] : []);
      await client.sessionUpdate(sessionInfoNotification({ title: '   ', _meta: meta }));
      await client.sessionUpdate({
        ...sessionInfoNotification({ title: 'Other session', _meta: meta }),
        sessionId: 'different-session',
      });
      expect(titles).toEqual(expected ? [expected] : []);
    }
  );

  it('falls back to the active acpSessionId when notification sessionId is empty', async () => {
    const titles: AgentSessionTitleUpdate[] = [];
    const { client } = createTestClient('antigravity');
    Object.assign(client, {
      acpSessionId: null,
      options: {
        // @ts-expect-error private options are only read for this boundary fixture
        ...client.options,
        agentConfig: { cliType: 'builtin', agentType: 'antigravity' },
        onSessionTitleUpdate: (update: AgentSessionTitleUpdate) => titles.push(update),
      },
    });
    await client.sessionUpdate({
      sessionId: '   ',
      update: { sessionUpdate: 'session_info_update', title: 'Untagged Title' },
    } as unknown as SessionNotification);
    expect(titles).toEqual([{ title: 'Untagged Title', titleSource: 'generated' }]);

    Object.assign(client, { acpSessionId: 'acp-active' as ACPSessionId });
    (
      client as unknown as {
        handleAgentSessionTitleUpdate(notification: SessionNotification): void;
      }
    ).handleAgentSessionTitleUpdate({
      sessionId: '',
      update: {
        sessionUpdate: 'session_info_update',
        title: 'Explicit Fallback ID',
        _meta: { lody: { titleSource: 'explicit' } },
      },
    } as unknown as SessionNotification);
    expect(titles).toEqual([
      { title: 'Untagged Title', titleSource: 'generated' },
      { title: 'Explicit Fallback ID', titleSource: 'explicit', acpSessionId: 'acp-active' },
    ]);
  });
});

describe('AgentClient agent warning updates', () => {
  it('forwards Core notices from structured _meta', async () => {
    const { client, onUpdateMessage, onAgentWarning } = createTestClient('codex');

    await client.sessionUpdate(
      sessionInfoNotification({
        _meta: {
          lody: {
            notice: {
              level: 'warning',
              source: 'warning',
              message: 'Skill descriptions were shortened to fit the 2% skills context budget.',
            },
          },
        },
      })
    );

    expect(onAgentWarning).toHaveBeenCalledWith({
      source: 'warning',
      message: 'Skill descriptions were shortened to fit the 2% skills context budget.',
    });
    // The notification itself still flows through the normal pipeline (ignored by history).
    expect(onUpdateMessage).toHaveBeenCalledTimes(1);
  });

  it('ignores provider-namespaced warning metadata', async () => {
    const { client, onAgentWarning } = createTestClient('codex');

    await client.sessionUpdate(
      sessionInfoNotification({ _meta: { codex: { warning: { message: 'something' } } } })
    );

    expect(onAgentWarning).not.toHaveBeenCalled();
  });
});
