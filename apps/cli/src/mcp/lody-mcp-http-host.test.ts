import type { ScheduleCommand } from '@lody/shared';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type http from 'node:http';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Logger } from '@/utils/logger';
import { __lodyMcpServerInternals } from './lody-mcp-server';
import { createMcpHttpServer } from './lody-mcp-http-host';
import {
  MCP_HTTP_AGENT_TOOLS_HEADER,
  buildLodyMcpHttpHeaders,
  MCP_HTTP_MACHINE_ID_HEADER,
  MCP_HTTP_SESSION_ID_HEADER,
  MCP_HTTP_WORKDIR_B64_HEADER,
  MCP_HTTP_WORKSPACE_ID_HEADER,
} from './lody-mcp-http-protocol';

type DaemonScheduleRequest = {
  machineId: string;
  workspaceId: string;
  requesterSessionId?: string;
  command: ScheduleCommand;
};
const daemon = vi.hoisted(() => ({ call: vi.fn() }));
vi.mock('@lody/shared/node/local-ipc', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@lody/shared/node/local-ipc')>();
  const { Effect } = await import('effect');
  return {
    ...actual,
    makeLocalControlClientAuto: () => ({
      scheduleControl: (request: DaemonScheduleRequest) =>
        Effect.tryPromise({
          try: () => daemon.call(request),
          catch: (cause) => cause,
        }),
    }),
  };
});

vi.mock('@/lib/local-workspace-catalog', () => ({
  makeLocalWorkspaceCatalog: () => {
    throw new Error('MCP Schedule must use its session target, not discover a workspace');
  },
}));

/**
 * Wire-level contract of the MCP HTTP host, driven the way Grok's Rust `rmcp`
 * client drives it. That client reports a never-completing response as a
 * transport failure rather than as an MCP error, so every request must reach a
 * terminated response — including the ones the host refuses to serve.
 */

const TOKEN = 'test-token-0123456789abcdef';

const NOOP_LOGGER: Logger = {
  info: () => {},
  warn: () => {},
  error: () => {},
  success: () => {},
  debug: () => {},
  trace: () => {},
  setLevel: () => {},
  setDebug: () => {},
  child: () => NOOP_LOGGER,
  close: async () => {},
};

/** Grok/rmcp sends both media types on every request. */
const ACCEPT = 'application/json, text/event-stream';

const sessionContextHeaders = (): Record<string, string> => ({
  [MCP_HTTP_SESSION_ID_HEADER]: 'session-under-test',
  [MCP_HTTP_WORKSPACE_ID_HEADER]: 'workspace-under-test',
  [MCP_HTTP_MACHINE_ID_HEADER]: 'machine-under-test',
  [MCP_HTTP_WORKDIR_B64_HEADER]: Buffer.from('/tmp/workdir', 'utf8').toString('base64url'),
});

const INITIALIZE_BODY = JSON.stringify({
  jsonrpc: '2.0',
  id: 1,
  method: 'initialize',
  params: {
    protocolVersion: '2025-06-18',
    capabilities: {},
    clientInfo: { name: 'rmcp-like', version: '0.1.0' },
  },
});

const modernRequest = (id: number, method: string, params: Record<string, unknown> = {}) =>
  JSON.stringify({
    jsonrpc: '2.0',
    id,
    method,
    params: {
      ...params,
      _meta: {
        'io.modelcontextprotocol/protocolVersion': '2026-07-28',
        'io.modelcontextprotocol/clientCapabilities': {},
      },
    },
  });

function signal() {
  let resolve = () => {};
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

describe('MCP HTTP host wire behavior', () => {
  let server: http.Server;
  let baseUrl: string;

  beforeEach(async () => {
    daemon.call.mockReset().mockRejectedValue(new Error('Unexpected daemon tool call'));
    server = createMcpHttpServer(TOKEN, NOOP_LOGGER);
    const port = await new Promise<number>((resolve, reject) => {
      server.once('error', reject);
      server.listen(0, '127.0.0.1', () => {
        const address = server.address();
        if (address === null || typeof address === 'string') {
          reject(new Error('did not bind a TCP port'));
          return;
        }
        resolve(address.port);
      });
    });
    baseUrl = `http://127.0.0.1:${port}`;
  });

  afterEach(async () => {
    await new Promise<void>((resolve) => {
      server.closeAllConnections();
      server.close(() => resolve());
    });
    vi.restoreAllMocks();
  });

  const callTool = (
    version: string,
    sessionId: string,
    name: string,
    args: Record<string, unknown>,
    abort?: AbortSignal
  ) => {
    const params = { name, arguments: args };
    return fetch(`${baseUrl}/mcp`, {
      method: 'POST',
      headers: {
        accept: ACCEPT,
        'content-type': 'application/json',
        authorization: `Bearer ${TOKEN}`,
        'mcp-protocol-version': version,
        'mcp-method': 'tools/call',
        'mcp-name': name,
        ...sessionContextHeaders(),
        [MCP_HTTP_SESSION_ID_HEADER]: sessionId,
        [MCP_HTTP_WORKSPACE_ID_HEADER]: `workspace-${sessionId}`,
        [MCP_HTTP_MACHINE_ID_HEADER]: `machine-${sessionId}`,
        [MCP_HTTP_WORKDIR_B64_HEADER]: Buffer.from(`/tmp/${sessionId}`).toString('base64url'),
      },
      body:
        version === '2026-07-28'
          ? modernRequest(10, 'tools/call', params)
          : JSON.stringify({ jsonrpc: '2.0', id: 10, method: 'tools/call', params }),
      signal: abort,
    });
  };

  it('serves complete directory and Tab guidance through lody_help for lody_session_create', async () => {
    const response = await callTool('2025-06-18', 'help-reader', 'lody_help', {
      command: 'lody_session_create',
      detail: 'full',
    });
    expect(response.status).toBe(200);
    const payload = await response.json();
    const help = JSON.parse(payload.result.content[0].text) as {
      description: string;
      signature: string;
    };
    for (const rule of [
      'workContext omitted: non-Role independent = chat',
      'shared Tab only if parent selector also omitted; false yields chat',
      'Tabs require same machine, forbid workContext and nesting',
      'New worktrees do not copy uncommitted files',
      'branch = preferred base, not new branch name',
      'History is never copied, even for Tabs',
      'agentRoleInstanceId',
      'Omitted MCPs inherit the invoking turn selection',
    ])
      expect(help.description).toContain(rule);
    expect(help.description).not.toContain('overrides manual machineId');
    expect(help.signature).toContain('Do not omit: some Role creates otherwise default to a Tab');
  });

  it.each([undefined, '/synthetic/explicit.sock'])(
    'accepts HTTP MCP context without daemon metadata on Windows (override=%s)',
    async (override) => {
      const descriptor = Object.getOwnPropertyDescriptor(process, 'platform');
      const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'lody-mcp-http-direct-'));
      vi.stubEnv('LODY_DATA_DIR', directory);
      vi.stubEnv('LODY_MCP_SOCKET_PATH', override ?? '');
      try {
        Object.defineProperty(process, 'platform', { value: 'win32' });
        daemon.call.mockImplementation(async () => ({
          ok: true,
          result: { context: __lodyMcpServerInternals.getSessionContext() },
        }));
        const response = await callTool('2026-07-28', 'session-direct', 'lody_catalog', {
          action: 'schedules',
        });
        expect(response.status).toBe(200);
        const payload = await response.json();
        expect(payload.result.isError).not.toBe(true);
        const result = JSON.parse(payload.result.content[0].text);
        expect(result.context.sessionId).toBe('session-direct');
        expect(result.context.localControlSocketPath).toBe(override);
      } finally {
        if (descriptor) Object.defineProperty(process, 'platform', descriptor);
        vi.unstubAllEnvs();
        fs.rmSync(directory, { recursive: true, force: true });
      }
    }
  );

  it.each(['2025-06-18', '2026-07-28'])(
    'isolates concurrent contexts and survives an aborted %s request',
    async (version) => {
      const startedA = signal();
      const startedB = signal();
      const releaseA = signal();
      const releaseB = signal();
      const finishedA = signal();
      daemon.call.mockImplementation(async (request: DaemonScheduleRequest) => {
        const before = __lodyMcpServerInternals.getSessionContext();
        if (request.requesterSessionId === 'session-a') {
          startedA.resolve();
          await releaseA.promise;
          finishedA.resolve();
        } else if (request.requesterSessionId === 'session-b') {
          startedB.resolve();
          await releaseB.promise;
        }
        return {
          ok: true,
          result: {
            request,
            before,
            after: __lodyMcpServerInternals.getSessionContext(),
          },
        };
      });
      const abort = new AbortController();
      const requestA = callTool(
        version,
        'session-a',
        'lody_catalog',
        { action: 'schedules' },
        abort.signal
      );
      // Observe both outcomes immediately. An early MCP error must fail here,
      // not leave an unhandled rejects assertion waiting on a start that never happened.
      const outcomeA = requestA.then(
        (response) => ({ kind: 'response' as const, response }),
        (error: unknown) => ({ kind: 'error' as const, error })
      );
      try {
        const firstA = await Promise.race([
          startedA.promise.then(() => ({ kind: 'started' as const })),
          outcomeA,
        ]);
        if (firstA.kind === 'response')
          throw new Error(`MCP replied before daemon submission: ${await firstA.response.text()}`);
        expect(firstA).toEqual({ kind: 'started' });
        const requestB = callTool(version, 'session-b', 'lody_catalog', {
          action: 'schedules',
          arguments: { query: 'second' },
        });
        expect(
          await Promise.race([
            startedB.promise.then(() => ({ kind: 'started' })),
            requestB.then((response) => ({ kind: 'response', response })),
          ])
        ).toEqual({ kind: 'started' });
        abort.abort();
        expect(await outcomeA).toMatchObject({ kind: 'error', error: { name: 'AbortError' } });
        // Request close does not establish completion of uncooperative raw work.
        releaseA.resolve();
        await finishedA.promise;
        releaseB.resolve();
        const response = await requestB;
        expect(response.status).toBe(200);
        const payload = await response.json();
        expect(payload.result.isError).not.toBe(true);
        const context = {
          sessionId: 'session-b',
          workspaceId: 'workspace-session-b',
          machineId: 'machine-session-b',
          workdir: '/tmp/session-b',
        };
        expect(JSON.parse(payload.result.content[0].text)).toMatchObject({
          request: {
            requesterSessionId: 'session-b',
            workspaceId: context.workspaceId,
            machineId: context.machineId,
            command: { action: 'list', query: 'second', limit: 30 },
          },
          before: context,
          after: context,
        });
        const next = await callTool(version, 'session-c', 'lody_schedule', {
          action: 'propose',
          arguments: {
            requestId: 'proposal-c',
            title: '  Trimmed title  ',
            prompt: 'Synthetic task',
            rule: { kind: 'manual' },
          },
        });
        const nextPayload = await next.json();
        expect(nextPayload.result.isError).not.toBe(true);
        expect(JSON.parse(nextPayload.result.content[0].text)).toMatchObject({
          request: {
            command: { action: 'propose', title: 'Trimmed title', rule: { kind: 'manual' } },
          },
          before: { sessionId: 'session-c' },
          after: { sessionId: 'session-c' },
        });
        const edit = await callTool(version, 'session-c', 'lody_schedule', {
          action: 'propose_edit',
          arguments: { scheduleId: 'schedule-c', requestId: 'edit-c', prompt: 'Revised task' },
        });
        expect(JSON.parse((await edit.json()).result.content[0].text)).toMatchObject({
          request: {
            command: {
              action: 'propose_edit',
              scheduleId: 'schedule-c',
              requestId: 'edit-c',
              patch: { prompt: 'Revised task' },
            },
          },
        });
      } finally {
        abort.abort();
        releaseA.resolve();
        releaseB.resolve();
        await outcomeA;
      }
    }
  );

  it.each(['2025-06-18', '2026-07-28'])(
    'retains shared schema validation on the %s wire',
    async (version) => {
      const cases: [string, Record<string, unknown>][] = [
        ['lody_catalog', { action: 'schedules', arguments: { limit: 0 } }],
        ['lody_catalog', { action: 'schedules', arguments: { scheduleId: 'bad/id' } }],
        ['lody_schedule', { action: 'pause', arguments: { scheduleId: 'valid', requestId: '' } }],
        [
          'lody_schedule',
          {
            action: 'propose_edit',
            arguments: {
              scheduleId: 'valid',
              requestId: 'valid',
              destination: { kind: 'own_session' },
            },
          },
        ],
        [
          'lody_schedule',
          {
            action: 'propose',
            arguments: {
              requestId: 'valid',
              title: '   ',
              prompt: 'task',
              rule: { kind: 'manual' },
            },
          },
        ],
        ['lody_catalog', { action: 'agent_configs', arguments: { id: '  ' } }],
        ['lody_catalog', { action: 'agent_roles', arguments: { id: 'valid', unexpected: true } }],
        [
          'lody_session_manage',
          {
            action: 'share',
            arguments: { requestId: 'valid', purpose: 'share', workspaceId: 'other' },
          },
        ],
        ['lody_operation', { action: 'batch', arguments: { batchId: 'not-a-uuid' } }],
      ];
      for (const [name, args] of cases) {
        const response = await callTool(version, 'validation-session', name, args);
        expect(response.status).toBe(200);
        expect(await response.json()).toMatchObject({
          result: {
            isError: true,
            content: [
              expect.objectContaining({
                type: 'text',
                text: expect.stringContaining('Input validation error'),
              }),
            ],
          },
        });
      }
    }
  );

  it('answers a Grok-shaped initialize with a JSON-RPC result', async () => {
    const response = await fetch(`${baseUrl}/mcp`, {
      method: 'POST',
      headers: {
        accept: ACCEPT,
        'content-type': 'application/json',
        authorization: `Bearer ${TOKEN}`,
        ...sessionContextHeaders(),
      },
      body: INITIALIZE_BODY,
    });

    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toContain('application/json');
    const payload = (await response.json()) as {
      jsonrpc: string;
      id: number;
      result?: { serverInfo?: { name?: string } };
      error?: unknown;
    };
    expect(payload.error).toBeUndefined();
    expect(payload.jsonrpc).toBe('2.0');
    expect(payload.id).toBe(1);
    expect(payload.result?.serverInfo?.name).toBe('lody');
  });

  it('discovers the modern revision and lists tools without initialize', async () => {
    const headers = {
      accept: ACCEPT,
      'content-type': 'application/json',
      authorization: `Bearer ${TOKEN}`,
      'mcp-protocol-version': '2026-07-28',
      ...sessionContextHeaders(),
    };
    const discover = await fetch(`${baseUrl}/mcp`, {
      method: 'POST',
      headers: { ...headers, 'mcp-method': 'server/discover' },
      body: modernRequest(1, 'server/discover'),
    });
    expect(discover.status).toBe(200);
    expect(await discover.json()).toMatchObject({
      id: 1,
      result: {
        resultType: 'complete',
        supportedVersions: ['2026-07-28'],
        capabilities: { tools: {} },
      },
    });

    const list = await fetch(`${baseUrl}/mcp`, {
      method: 'POST',
      headers: { ...headers, 'mcp-method': 'tools/list' },
      body: modernRequest(2, 'tools/list'),
    });
    expect(list.status).toBe(200);
    expect(await list.json()).toMatchObject({
      result: {
        resultType: 'complete',
        tools: expect.arrayContaining([expect.objectContaining({ name: 'lody_feedback' })]),
      },
    });
  });

  it.each(['2025-06-18', '2025-11-25'])(
    'keeps %s tool results in the legacy wire shape',
    async (version) => {
      const response = await fetch(`${baseUrl}/mcp`, {
        method: 'POST',
        headers: {
          accept: ACCEPT,
          'content-type': 'application/json',
          authorization: `Bearer ${TOKEN}`,
          'mcp-protocol-version': version,
          ...sessionContextHeaders(),
        },
        body: JSON.stringify({ jsonrpc: '2.0', id: 4, method: 'tools/list', params: {} }),
      });
      expect(response.status).toBe(200);
      const payload = await response.json();
      expect(payload).toMatchObject({
        result: {
          tools: expect.arrayContaining([expect.objectContaining({ name: 'lody_feedback' })]),
        },
      });
      expect(payload.result).not.toHaveProperty('resultType');
    }
  );

  describe('experimental agent tools', () => {
    const legacyCall = async (body: unknown, extraHeaders: Record<string, string> = {}) => {
      const response = await fetch(`${baseUrl}/mcp`, {
        method: 'POST',
        headers: {
          accept: ACCEPT,
          'content-type': 'application/json',
          authorization: `Bearer ${TOKEN}`,
          'mcp-protocol-version': '2025-06-18',
          ...sessionContextHeaders(),
          ...extraHeaders,
        },
        body: JSON.stringify(body),
      });
      return (await response.json()) as {
        result?: {
          tools?: Array<{ name: string; description?: string; inputSchema?: unknown }>;
          content?: unknown[];
        };
        error?: unknown;
      };
    };
    const listNames = async (extraHeaders: Record<string, string> = {}) =>
      (
        (
          await legacyCall(
            { jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} },
            extraHeaders
          )
        ).result?.tools ?? []
      ).map((tool) => tool.name);
    const AGENT_TOOLS = ['lody_notify_user', 'lody_request_review', 'lody_show_widget'];

    it('carries the startup Board header through the HTTP host to its tool catalog', async () => {
      const headers = Object.fromEntries(
        buildLodyMcpHttpHeaders(
          { url: baseUrl, token: TOKEN },
          {
            sessionId: 'session-under-test',
            workspaceId: 'workspace-under-test',
            machineId: 'machine-under-test',
            workdir: '/tmp/workdir',
            boardId: 'bd_http',
          }
        ).map(({ name, value }) => [name.toLowerCase(), value])
      );
      expect(await listNames(headers)).toEqual(
        expect.arrayContaining([
          'lody_board_get',
          'lody_board_notes_append',
          'lody_board_notes_replace',
        ])
      );
      expect((await listNames()).filter((name) => name.startsWith('lody_board_'))).toEqual([]);
    });

    it('lists every command with an open input schema for a compact session', async () => {
      const headers = Object.fromEntries(
        buildLodyMcpHttpHeaders(
          { url: baseUrl, token: TOKEN },
          {
            sessionId: 'session-under-test',
            workspaceId: 'workspace-under-test',
            machineId: 'machine-under-test',
            workdir: '/tmp/workdir',
            compactTools: true,
          }
        ).map(({ name, value }) => [name.toLowerCase(), value])
      );
      const list = async (extraHeaders: Record<string, string> = {}) =>
        (
          await legacyCall(
            { jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} },
            extraHeaders
          )
        ).result?.tools ?? [];
      const compact = await list(headers);
      expect(compact.map((tool) => tool.name)).toEqual((await list()).map((tool) => tool.name));
      for (const tool of compact.filter((tool) => tool.name !== 'lody_help')) {
        expect(tool.inputSchema).toEqual({ type: 'object' });
      }
      const full = (await list()).find((tool) => tool.name === 'lody_session_create');
      expect(full?.inputSchema).toMatchObject({ properties: { workContext: expect.anything() } });

      const help = await legacyCall(
        {
          jsonrpc: '2.0',
          id: 2,
          method: 'tools/call',
          params: { name: 'lody_help', arguments: { command: 'lody_session_create' } },
        },
        headers
      );
      expect(JSON.stringify(help.result?.content)).toContain('workContext');
    });

    it('lists none of them while the experiments are off', async () => {
      const names = await listNames();
      expect(names).toContain('lody_feedback');
      expect(names.filter((name) => AGENT_TOOLS.includes(name))).toEqual([]);
      const refused = await legacyCall({
        jsonrpc: '2.0',
        id: 2,
        method: 'tools/call',
        params: { name: 'lody_show_widget', arguments: { title: 'x', widget_code: '<svg/>' } },
      });
      expect(JSON.stringify(refused)).toMatch(/not found|isError/i);
    });

    it('lists exactly the offered ones, each saying when to use it', async () => {
      const response = await legacyCall(
        { jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} },
        { [MCP_HTTP_AGENT_TOOLS_HEADER]: 'review,widget' }
      );
      const tools = (response.result?.tools ?? []).filter((tool) =>
        AGENT_TOOLS.includes(tool.name)
      );
      expect(tools.map((tool) => tool.name).sort()).toEqual([
        'lody_request_review',
        'lody_show_widget',
      ]);
      for (const tool of tools) expect(tool.description?.trim().length ?? 0).toBeGreaterThan(0);
      const help = async (command: string) => {
        const result = await legacyCall(
          {
            jsonrpc: '2.0',
            id: 2,
            method: 'tools/call',
            params: { name: 'lody_help', arguments: { command } },
          },
          { [MCP_HTTP_AGENT_TOOLS_HEADER]: 'review,widget' }
        );
        return JSON.stringify(result.result?.content);
      };
      expect(await help('lody_request_review')).toContain('END YOUR TURN');
      const widgetHelp = await help('lody_show_widget');
      expect(widgetHelp).toContain('sendPrompt');
      expect(widgetHelp).toContain('cdn.jsdelivr.net');
    });

    it('answers a review request at once without blocking the agent', async () => {
      const response = await legacyCall(
        {
          jsonrpc: '2.0',
          id: 3,
          method: 'tools/call',
          params: {
            name: 'lody_request_review',
            arguments: { title: 'Plan', markdown: '# Plan\n\n1. Step' },
          },
        },
        { [MCP_HTTP_AGENT_TOOLS_HEADER]: 'review' }
      );
      expect(JSON.stringify(response.result?.content)).toMatch(/End your turn now/);
    });
  });

  it('returns a modern tool validation error without executing the tool', async () => {
    const response = await fetch(`${baseUrl}/mcp`, {
      method: 'POST',
      headers: {
        accept: ACCEPT,
        'content-type': 'application/json',
        authorization: `Bearer ${TOKEN}`,
        'mcp-protocol-version': '2026-07-28',
        'mcp-method': 'tools/call',
        'mcp-name': 'lody_feedback',
        ...sessionContextHeaders(),
      },
      body: modernRequest(5, 'tools/call', { name: 'lody_feedback', arguments: {} }),
    });
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      id: 5,
      result: {
        resultType: 'complete',
        isError: true,
        content: [
          expect.objectContaining({ type: 'text', text: expect.stringContaining('feedback') }),
        ],
        _meta: { 'io.modelcontextprotocol/serverInfo': { name: 'lody', version: '0.1.0' } },
      },
    });
  });

  it('rejects a mismatched modern method header before dispatch', async () => {
    const response = await fetch(`${baseUrl}/mcp`, {
      method: 'POST',
      headers: {
        accept: ACCEPT,
        'content-type': 'application/json',
        authorization: `Bearer ${TOKEN}`,
        'mcp-protocol-version': '2026-07-28',
        'mcp-method': 'tools/list',
        ...sessionContextHeaders(),
      },
      body: modernRequest(3, 'tools/call', { name: 'lody_feedback', arguments: {} }),
    });
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({
      id: 3,
      error: { code: -32020 },
    });
  });

  it('rejects GET with 405 instead of holding a stream open', async () => {
    // Awaiting the response IS the assertion: handed to the SDK, this request
    // becomes an SSE stream that never ends and this line never returns.
    const response = await fetch(`${baseUrl}/mcp`, {
      method: 'GET',
      headers: {
        accept: ACCEPT,
        authorization: `Bearer ${TOKEN}`,
        ...sessionContextHeaders(),
      },
    });

    expect(response.status).toBe(405);
    expect(response.headers.get('allow')).toBe('POST');
    await response.arrayBuffer();
  });

  it('answers 400 when the session context headers are missing', async () => {
    const response = await fetch(`${baseUrl}/mcp`, {
      method: 'POST',
      headers: {
        accept: ACCEPT,
        'content-type': 'application/json',
        authorization: `Bearer ${TOKEN}`,
      },
      body: INITIALIZE_BODY,
    });

    expect(response.status).toBe(400);
    const payload = (await response.json()) as { error?: { message?: string } };
    expect(payload.error?.message).toContain('session context headers');
  });

  it('answers 401 for a bad bearer token', async () => {
    const response = await fetch(`${baseUrl}/mcp`, {
      method: 'POST',
      headers: {
        accept: ACCEPT,
        'content-type': 'application/json',
        authorization: 'Bearer not-the-token',
        ...sessionContextHeaders(),
      },
      body: INITIALIZE_BODY,
    });

    expect(response.status).toBe(401);
    const payload = (await response.json()) as { error?: { message?: string } };
    expect(payload.error?.message).toBe('Unauthorized');
  });
});
