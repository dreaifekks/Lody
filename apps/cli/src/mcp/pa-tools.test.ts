import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { McpServer } from '@modelcontextprotocol/server';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  HEBI8_PA_DEFAULT_HOLD_MS,
  getSessionRoomId,
  workspaceFlockKeys,
  type MachineId,
  type SessionId,
  type SessionMeta,
  type WorkspaceId,
} from '@lody/shared';
import { PaLineStore } from '@/lib/pa-line-store';
import {
  runWithDaemonWorkspace,
  runWithSessionCommandEnvironment,
  type DaemonWorkspace,
  type SessionCommandEnvironment,
} from '@/lib/session-command-environment';
import { PaRuntime } from '@/session/pa-runtime';
import { executeDaemonSessionTool } from './daemon-session-tools';
import { runWithMcpSessionContext, type McpSessionContext } from './lody-mcp-server';
import { registerPaTools } from './pa-tools';
import { createSessionToolRegistrar, type SessionToolHandlers } from './session-tool-router';

const WORKSPACE = 'ws_pa_tools' as WorkspaceId;
const MACHINE = 'machine-dev' as MachineId;
const PA_SESSION = 'sess-pa-singleton' as SessionId;
const OTHER_SESSION = 'sess-regular-1' as SessionId;

describe('PA MCP tools daemon authorization & step-wise unread reminder', () => {
  let tmpDir: string;
  let lineStore: PaLineStore;
  let paRuntime: PaRuntime;
  let handlers: SessionToolHandlers;
  let currentSessionId: SessionId;
  let environment: SessionCommandEnvironment;
  let daemonWorkspace: DaemonWorkspace;

  beforeEach(async () => {
    tmpDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'lody-pa-tools-test-'));
    lineStore = new PaLineStore(() => tmpDir);
    paRuntime = new PaRuntime({
      workspaceId: WORKSPACE,
      hostMachineId: MACHINE,
      lineStore,
    });
    currentSessionId = PA_SESSION;

    const settingRow = {
      key: workspaceFlockKeys.hebi8PaSetting(),
      value: {
        v: 1,
        paSessionId: PA_SESSION,
        hostMachineId: MACHINE,
        legacyBoardsMode: 'readonly',
        holdMs: HEBI8_PA_DEFAULT_HOLD_MS,
      },
    };

    const sessions: Record<string, SessionMeta> = {
      [PA_SESSION]: {
        id: PA_SESSION,
        machineId: MACHINE,
        title: 'Hebi8',
      } as SessionMeta,
      [OTHER_SESSION]: {
        id: OTHER_SESSION,
        machineId: MACHINE,
        title: 'Regular session',
      } as SessionMeta,
    };

    const fakeManager = {
      syncFlockDocOrThrow: async () => {},
      repo: {
        openFlockDoc: async () => ({
          flock: {
            scan: () => [settingRow],
          },
        }),
        getDocMeta: async (roomId: string) => {
          for (const [sid, meta] of Object.entries(sessions)) {
            if (getSessionRoomId(sid as SessionId) === roomId) {
              return { docId: roomId, meta };
            }
          }
          return null;
        },
        listDocMetas: async () => [],
      },
    };

    environment = {
      workspace: { id: WORKSPACE },
      auth: { machineId: MACHINE, userId: 'user-1' },
      manager: fakeManager,
      host: {
        paLineStore: lineStore,
        paRuntime,
        readInvocation: () => ({
          active: true,
          requesterUserId: 'user-1',
          sourceTurnId: 'turn-1',
        }),
      },
    } as unknown as SessionCommandEnvironment;

    daemonWorkspace = {
      machineId: MACHINE,
      workspaceId: WORKSPACE,
      userId: 'user-1',
      manager: fakeManager,
      readInvocation: () => ({
        active: true,
        requesterUserId: 'user-1',
        sourceTurnId: 'turn-1',
      }),
    } as unknown as DaemonWorkspace;

    handlers = new Map();
    const fakeServer = { registerTool: () => {} } as unknown as McpServer;
    const register = createSessionToolRegistrar(
      fakeServer,
      async (_name, _args, execute) => execute(),
      handlers
    );
    registerPaTools(register, () => ({
      sessionId: currentSessionId,
      machineId: MACHINE,
      workspaceId: WORKSPACE,
      workdir: tmpDir,
    }));
  });

  afterEach(async () => {
    await fs.promises.rm(tmpDir, { recursive: true, force: true });
  });

  it('rejects non-PA caller sessions with PA_SESSION_REQUIRED and authorizes the singleton PA session', async () => {
    await runWithSessionCommandEnvironment(environment, async () => {
      currentSessionId = OTHER_SESSION;
      const denied = await handlers.get('lody_pa_say')!({ parts: ['hi'] });
      expect(denied.isError).toBe(true);
      expect(denied.content[0]?.type === 'text' ? denied.content[0].text : '').toContain(
        'PA_SESSION_REQUIRED'
      );

      currentSessionId = PA_SESSION;
      const okSay = await handlers.get('lody_pa_say')!({
        parts: ['主线第一条消息'],
        react: '👍',
      });
      expect(okSay.isError).toBeUndefined();
      const parsedSay = JSON.parse(
        okSay.content[0]?.type === 'text' ? okSay.content[0].text : '{}'
      );
      expect(parsedSay.ok).toBe(true);
      expect(parsedSay.spokeId).toMatch(/^say_[0-9a-f]{8}$/);
      expect(parsedSay.paSay.parts).toEqual(['主线第一条消息']);
      expect(parsedSay.paSay.timestamp).toBeUndefined();
      expect(typeof parsedSay.paSayTimestamp).toBe('string');

      const seg = await lineStore.appendSegment(WORKSPACE, {
        title: 'Pinned Segment',
        tags: ['p'],
        coversFrom: '2026-12-07T08:00:00.000Z',
        coversTo: '2026-12-07T08:10:00.000Z',
        summary: 'Pinned summary',
        summaryQuality: 'written',
        outcome: 'rolled',
        turnRange: { startTurnId: 'u-1', endTurnId: 'a-1', turnCount: 2 },
      });

      const pinRes = await handlers.get('lody_pa_line_pin')!({
        nodeId: seg.meta.id,
        pinned: true,
      });
      expect(pinRes.isError).toBeUndefined();
      const parsedPin = JSON.parse(
        pinRes.content[0]?.type === 'text' ? pinRes.content[0].text : '{}'
      );
      expect(parsedPin.pins).toEqual([seg.meta.id]);

      const expandRes = await handlers.get('lody_pa_line_expand')!({
        nodeId: seg.meta.id,
      });
      expect(expandRes.isError).toBeUndefined();
    });
  });

  it('appends a single factual unread reminder on non-lody_pa_read daemon tool calls and clears it via lody_pa_read', async () => {
    await paRuntime.beginRound({
      sessionId: PA_SESSION,
      userTurnId: 'u-0',
      assistantTurnId: 'a-0',
      rawPromptText: '开始',
      freshAcpSession: false,
    });
    const queued = await paRuntime.ingestUserTurn(
      PA_SESSION,
      {
        userTurnId: 'u-mid-1',
        text: '中途补充一句',
        timestamp: '2026-12-07T10:01:00.000Z',
      },
      { holdMs: 0 }
    );
    expect(queued.action).toBe('queued_mid_round');

    const ctx: McpSessionContext = {
      sessionId: PA_SESSION,
      machineId: MACHINE,
      workspaceId: WORKSPACE,
      workdir: tmpDir,
      isPaSession: true,
    };

    await runWithDaemonWorkspace(daemonWorkspace, async () => {
      await runWithSessionCommandEnvironment(environment, async () => {
        await runWithMcpSessionContext(ctx, async () => {
          const sayResult = await executeDaemonSessionTool(ctx, 'lody_pa_say', {
            parts: ['处理中'],
          });
          const sayTexts = sayResult.content
            .filter((b): b is { type: 'text'; text: string } => b.type === 'text')
            .map((b) => b.text);
          expect(sayTexts).toHaveLength(2);
          expect(sayTexts[1]).toContain('Unread user messages waiting: 1');

          const sayResult2 = await executeDaemonSessionTool(ctx, 'lody_pa_say', {
            parts: ['继续'],
          });
          expect(sayResult2.content).toHaveLength(1);

          const readResult = await executeDaemonSessionTool(ctx, 'lody_pa_read', {});
          expect(readResult.content).toHaveLength(1);
          const readText = readResult.content[0]?.type === 'text' ? readResult.content[0].text : '';
          expect(readText).toContain('中途补充一句');
          expect(readText).not.toContain('unread user message');
        });
      });
    });
  });
});
