import {
  buildSessionToolServer,
  runWithMcpSessionContext,
  TERMINAL_SESSION_ID,
  type McpSessionContext,
} from './lody-mcp-server';
import type { SessionToolHandlers } from './session-tool-router';
import {
  getSessionRoomId,
  isLoroRepoDocDeleted,
  SessionToolResultSchema,
  type SessionMeta,
} from '@lody/shared';
import {
  getDaemonWorkspace,
  getSessionCommandEnvironment,
} from '@/lib/session-command-environment';

// Registration is stateless (tools read scope from ALS), so build the handler table once.
let handlers: SessionToolHandlers | undefined;
const getHandlers = () => {
  if (!handlers) {
    handlers = new Map();
    void buildSessionToolServer(handlers);
  }
  return handlers;
};

/** Only explicitly registered Session/catalog tools cross this IPC boundary. */
export async function executeDaemonSessionTool(
  context: McpSessionContext,
  name: string,
  args: unknown
) {
  const daemon = getDaemonWorkspace();
  if (
    !daemon ||
    context.machineId !== daemon.machineId ||
    context.workspaceId !== daemon.workspaceId
  )
    throw new Error('Session tool scope mismatch');
  // Only the Turn driving this Session may invoke its tools: the registered Turn,
  // or the last uncancelled one while the same Agent keeps working after it
  // (background-task wake-up, ScheduleWakeup, cron). The local platform has one
  // user; on a shared cloud machine a collaborator may drive it.
  const invocation = daemon.readInvocation(context.sessionId);
  if (getSessionCommandEnvironment()) {
    if (!invocation.active || invocation.requesterUserId !== daemon.userId)
      throw new Error('Session tool requires an active local user Turn');
  } else if (!invocation.active) throw new Error('Session tool requires an active Turn');
  const frozenRequesterUserId = invocation.requesterUserId?.trim();
  if (!frozenRequesterUserId) throw new Error('Session tool requires an authenticated Turn user');
  const frozenContext: McpSessionContext = {
    ...context,
    frozenInvocation: {
      requesterUserId: frozenRequesterUserId,
      sourceTurnId: invocation.sourceTurnId,
    },
  };
  const row = await daemon.manager.repo.getDocMeta(getSessionRoomId(context.sessionId));
  if (
    !row?.meta ||
    isLoroRepoDocDeleted(row) ||
    (row.meta as SessionMeta).machineId !== daemon.machineId
  )
    throw new Error('Requester Session does not belong to this machine');
  const handler = getHandlers().get(name);
  if (!handler) throw new Error(`Unsupported daemon Session tool: ${name}`);
  const result = await runWithMcpSessionContext(frozenContext, () => handler(args));
  const paRuntime = getSessionCommandEnvironment()?.host.paRuntime;
  const unreadReminder =
    name !== 'lody_pa_read' && paRuntime
      ? paRuntime.consumeStepUnreadReminder(context.sessionId)
      : null;
  const finalResult =
    unreadReminder && Array.isArray(result.content)
      ? {
          ...result,
          content: [...result.content, { type: 'text' as const, text: unreadReminder }],
        }
      : result;
  return SessionToolResultSchema.parse({ type: 'session/tool-result', ...finalResult });
}

/**
 * Read-only tools a terminal on this machine may call. Each answers from the
 * workspace alone; none needs the Session or Turn an Agent call carries.
 */
export const TERMINAL_SESSION_TOOLS: ReadonlySet<string> = new Set([
  'lody_session_list',
  'lody_session_status_many',
  'lody_session_history',
  'lody_catalog',
]);

/**
 * A terminal command of this machine's user. The local control socket is
 * reachable only by that user, so the daemon's own identity is the requester.
 */
export async function executeDaemonTerminalTool(
  scope: { machineId: string; workspaceId: string },
  name: string,
  args: unknown
) {
  const environment = getSessionCommandEnvironment();
  if (
    !environment ||
    scope.machineId !== environment.auth.machineId ||
    scope.workspaceId !== environment.workspace.id
  )
    throw new Error('Session tool scope mismatch');
  if (!TERMINAL_SESSION_TOOLS.has(name))
    throw new Error(`${name} is not available from a terminal`);
  const handler = getHandlers().get(name);
  if (!handler) throw new Error(`Unsupported daemon Session tool: ${name}`);
  const result = await runWithMcpSessionContext(
    {
      ...scope,
      sessionId: TERMINAL_SESSION_ID,
      terminal: true,
      localControlSocketPath: undefined,
      workdir: process.cwd(),
    },
    () => handler(args)
  );
  return SessionToolResultSchema.parse({ type: 'session/tool-result', ...result });
}
