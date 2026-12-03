import { readSessionHistoryMetadata } from '@lody/shared/session-data';
import { SessionRunConfigValidationError } from '@/commands/session-catalog-read';
import {
  getAgentRoleTargets,
  composeAgentRolePrompt,
  getSessionRoomId,
  getWorkspaceFlockDocId,
  inputBlocksToHistoryItems,
  listAccessibleAgentRoles,
  listWorkspaceAgentRoles,
  readWorkspaceFlockRowsFromFlock,
  resolveScheduleAgentRole,
  resolveSessionMcpSelection,
  scheduleOwnSessionId,
  snapshotAgentRole,
  migrateLegacyAntigravityModeId,
  migrateLegacyAntigravityModeOption,
  normalizeLegacyScheduleAgent,
  normalizeBoardMeta,
  isLoroRepoDocDeleted,
  isScheduleBoardThread,
  workspaceFlockKeys,
  type BoardId,
  type BoardMeta,
  type AgentRole,
  type AgentRoleTarget,
  type ScheduleAgentRoleRef,
  type AgentConfigMeta,
  type LocalProjectId,
  type MachineMeta,
  type McpServerId,
  type ProjectRef,
  type ScheduleDefinition,
  type ScheduleDestination,
  type ScheduledMessage,
  type SessionId,
  type SessionMeta,
  type WorkspaceId,
} from '@lody/shared';
import type { PreparedSessionInput } from '../prepared-session-input';
import { WorkspaceSyncUnavailableError } from '../command-runtime';
import {
  readProjectDefaultMcpIds,
  syncMcpCatalog,
  waitForMcpDefaultCatalog,
} from '../workspace-mcp-store';
import { createSessionBackend } from '@/session/session-backend';
import {
  readRecordedSessionMcpSelection,
  resolveMcpSelectionOrWorkspaceDefault,
} from '../session-mcp-selection';
import { ScheduleConfigurationError } from './schedule-engine';
import { buildProjectOptions } from './schedule-project-options';

/**
 * The two decisions that turn a Schedule definition into one Session's inputs:
 * which selectors describe its workspace, and which target owns it.
 *
 * They are pure and separate from `schedule-workspace.ts` because this is where
 * "no project" has to hold: a chat-only schedule must reach `prepareSessionInput`
 * with no repository, local project, branch or worktree selector at all, and
 * with no `project` on the target — not with a default filled in behind it.
 */
export type ScheduleRunIdentity = {
  sessionId: SessionId;
  userTurnId: string;
  agentConfigId: string;
  title: string;
  boardId?: string;
  project?: ProjectRef;
  /** The Role this run resolved, recorded on the Session and its Turn as provenance. */
  role?: ScheduleRunRole;
};

/** A Role as one run resolved it: the Role then, and its instance on this machine. */
export type ScheduleRunRole = {
  role: AgentRole;
  instance: AgentRoleTarget;
  /** The instance's group name: its alias, else its agent's. */
  groupName?: string;
};

/**
 * The prompt a run sends. A Role's instruction belongs to the first Turn of a
 * chat it creates, so only the run that creates the chat carries it; a later
 * run into the same chat takes the Role's run config alone.
 */
export function buildScheduleRunPrompt(args: {
  prompt: string;
  role?: ScheduleRunRole;
  createsSession: boolean;
}): string {
  return args.role && args.createsSession
    ? composeAgentRolePrompt(args.role.role.promptPrefix, args.prompt)
    : args.prompt;
}

export function buildScheduleSessionCreateOptions(
  run: ScheduleRunIdentity
): Record<string, unknown> {
  return {
    agentConfig: run.agentConfigId,
    sessionId: run.sessionId,
    userTurnId: run.userTurnId,
    title: run.title,
    ...(run.boardId ? { boardId: run.boardId } : {}),
    // The Schedule engine has already refreshed workspace meta for this run.
    workspaceMetaPrewriteSatisfied: true,
    ...buildProjectOptions(run.project),
    ...(run.role
      ? {
          agentRoleId: run.role.role.id,
          agentRoleRevision: run.role.role.revision,
          agentRoleSnapshot: snapshotAgentRole(run.role.role, {
            id: run.role.instance.id,
            label: run.role.groupName,
          }),
        }
      : {}),
  };
}

export function buildScheduleRunTarget(target: {
  targetMachine: MachineMeta;
  agentConfig: AgentConfigMeta;
  project?: ProjectRef;
}): { targetMachine: MachineMeta; agentConfig: AgentConfigMeta; project?: ProjectRef } {
  return {
    targetMachine: target.targetMachine,
    agentConfig: target.agentConfig,
    ...(target.project ? { project: target.project } : {}),
  };
}

/**
 * The local project id a run requires on its owning machine before handoff, or
 * `undefined` when there is nothing to look up.
 */
export function scheduleRequiredLocalProjectId(
  project: ProjectRef | undefined
): LocalProjectId | undefined {
  return project?.kind === 'local' ? project.localProjectId : undefined;
}

/** The chat a destination sends into, or `undefined` for a fresh chat per run. */
export function scheduleDestinationSessionId(
  scheduleId: string,
  destination: ScheduleDestination
): SessionId | undefined {
  if (destination.kind === 'own_session')
    return scheduleOwnSessionId(scheduleId, destination.epoch);
  if (destination.kind === 'existing_session') return destination.sessionId as SessionId;
  return undefined;
}

export type DestinationSessionState =
  | { kind: 'absent' }
  | { kind: 'deleted' }
  | { kind: 'present'; meta: SessionMeta };

/**
 * Why a shared chat cannot take this schedule's runs, or `null` when it can.
 *
 * A chat the person picked must exist; a chat the schedule owns may not exist
 * yet (it is created by the first run). Either way, once it exists it must be
 * this owner's, on this machine, driven by this schedule's Agent — those are
 * exactly the fields `materializePreparedSessionInput` refuses to change, so
 * checking them here turns a late identity conflict into a named, recoverable
 * configuration problem.
 */
export function destinationSessionProblem(args: {
  destination: ScheduleDestination;
  session: DestinationSessionState;
  userId: string;
  machineId: string;
  agentConfigId: string;
  board?: BoardMeta;
}): 'SESSION_UNAVAILABLE' | null {
  const { destination, session } = args;
  if (session.kind === 'deleted') return 'SESSION_UNAVAILABLE';
  if (session.kind === 'absent')
    return destination.kind === 'existing_session' ? 'SESSION_UNAVAILABLE' : null;
  const meta = session.meta;
  return !meta.isArchived &&
    (!args.board || isScheduleBoardThread(meta, args.board)) &&
    meta.userId === args.userId &&
    meta.machineId === args.machineId &&
    meta.agentConfigId === args.agentConfigId
    ? null
    : 'SESSION_UNAVAILABLE';
}

/** Tombstones remain deleted even after their metadata has been removed. */
export function scheduleDestinationSessionState(
  record: { meta?: unknown; deleted?: boolean } | undefined
): DestinationSessionState {
  if (isLoroRepoDocDeleted(record)) return { kind: 'deleted' };
  return record?.meta ? { kind: 'present', meta: record.meta as SessionMeta } : { kind: 'absent' };
}

/** Skip retired owned chats. Zero preserves the original identity. */
export async function resolveScheduleDestinationSession(args: {
  scheduleId: string;
  destination: ScheduleDestination;
  plannedSessionId: SessionId;
  boardId?: string;
  readSession: (id: SessionId) => Promise<DestinationSessionState>;
}): Promise<{ sessionId: SessionId; session: DestinationSessionState }> {
  const { destination, readSession } = args;
  if (destination.kind !== 'own_session')
    return { sessionId: args.plannedSessionId, session: await readSession(args.plannedSessionId) };
  for (let sequence = 0; ; sequence++) {
    const sessionId = scheduleOwnSessionId(args.scheduleId, destination.epoch, sequence);
    const session = await readSession(sessionId);
    if (
      session.kind === 'absent' ||
      (session.kind === 'present' &&
        !session.meta.isArchived &&
        (!args.boardId || session.meta.boardId === args.boardId))
    )
      return { sessionId, session };
  }
}

/** Catalog reads are authoritative for both command validation and handoff. */
export async function readScheduleBoard(args: {
  manager: import('../loro/doc').LoroDocumentManager;
  workspaceId: WorkspaceId;
  boardId: string | undefined;
  localOnly: boolean;
}): Promise<BoardMeta | undefined> {
  if (!args.boardId) return undefined;
  const docId = getWorkspaceFlockDocId(args.workspaceId);
  if (!args.localOnly) await args.manager.syncFlockDocOrThrow(docId, { reason: 'schedule:board' });
  const catalog = await args.manager.repo.openFlockDoc(docId);
  const board = normalizeBoardMeta(
    catalog.flock.get(workspaceFlockKeys.board(args.boardId as BoardId))
  );
  if (!board || board.archivedAtMs !== undefined)
    throw new ScheduleConfigurationError('BOARD_UNAVAILABLE');
  return board;
}

/**
 * What a Schedule's Role reference resolves to on its machine, from the catalog
 * and Agent configs as this daemon holds them now. Callers that need them
 * current sync first. Only a Role the owner can read counts.
 */
export async function readScheduleAgentRole(args: {
  manager: import('../loro/doc').LoroDocumentManager;
  workspaceId: WorkspaceId;
  machineId: MachineMeta['id'];
  userId: string;
  ref: ScheduleAgentRoleRef;
}): Promise<ReturnType<typeof resolveScheduleAgentRole<AgentConfigMeta>>> {
  const { manager, workspaceId, machineId, ref } = args;
  const { readMergedAgentConfigById } = await import('../agent-config-machine-flock');
  const catalog = await manager.repo.openFlockDoc(getWorkspaceFlockDocId(workspaceId));
  const roles = listAccessibleAgentRoles(
    listWorkspaceAgentRoles(readWorkspaceFlockRowsFromFlock(catalog.flock)),
    args.userId
  ).filter((role) => role.id === ref.roleId);
  // Only the Role's own Agents on this machine can run it: read those, by id.
  const agents: AgentConfigMeta[] = [];
  for (const agentConfigId of new Set(
    roles.flatMap((role) =>
      getAgentRoleTargets(role)
        .filter((instance) => instance.machineId === machineId)
        .map((instance) => instance.agentConfigId)
    )
  )) {
    const { config } = await readMergedAgentConfigById(
      manager.repo,
      workspaceId,
      machineId,
      agentConfigId
    );
    if (config) agents.push(config);
  }
  return resolveScheduleAgentRole({ ref, machineId, roles, agents });
}

/**
 * The Role one run resolves, or `undefined` for a Schedule without one. A Role
 * that is gone, or has no instance to run on this machine, blocks the run under
 * its own code; the Agent saved beside the reference is never run instead.
 */
export async function resolveScheduleRunRole(
  args: Omit<Parameters<typeof readScheduleAgentRole>[0], 'ref'> & {
    ref: ScheduleAgentRoleRef | undefined;
  }
) {
  const { ref } = args;
  if (!ref) return undefined;
  const resolved = await readScheduleAgentRole({ ...args, ref });
  if (!resolved.ok)
    throw new ScheduleConfigurationError(
      resolved.problem === 'role_not_found' ? 'ROLE_NOT_FOUND' : 'ROLE_INSTANCE_UNAVAILABLE'
    );
  return resolved;
}

/**
 * Map deterministic Session run-config rejections to recoverable Schedule
 * configuration codes, leaving transient/infrastructure errors retryable.
 */
export function mapSchedulePrepareError(error: unknown): unknown {
  if (error instanceof SessionRunConfigValidationError) {
    return new ScheduleConfigurationError(
      error.category === 'permission' ? 'PERMISSION_UNAVAILABLE' : 'OWNER_OR_AGENT_UNAVAILABLE'
    );
  }
  return error;
}

/** Adapt legacy persisted values only at the Schedule-to-Session boundary. */
export async function resolveScheduleAgentRunConfig(
  manager: import('../loro/doc').LoroDocumentManager,
  workspaceId: WorkspaceId,
  machineId: MachineMeta['id'],
  saved: ScheduleDefinition['agent']
): Promise<ScheduleDefinition['agent']> {
  // A schedule saved with Lody's former Antigravity Auto Review runs in agy's `auto`.
  const agent = saved.modeId
    ? { ...saved, modeId: migrateLegacyAntigravityModeId(saved.modeId) }
    : saved;
  if (!agent.configOptionValues) return agent;
  const { readAgentAcpCapability } = await import('@/commands/session');
  const capability = await readAgentAcpCapability({
    manager,
    workspaceId,
    machineId,
    agentConfigId: agent.agentConfigId as AgentConfigMeta['id'],
    localOnly: true,
  });
  return normalizeLegacyScheduleAgent(
    { ...agent, configOptionValues: migrateLegacyAntigravityModeOption(agent.configOptionValues) },
    capability?.configOptions
  );
}

/** The run's MCP choice, frozen on the prepared turn before the engine persists it. */
export async function resolveScheduleMcpSelection(args: {
  manager: import('../loro/doc').LoroDocumentManager;
  workspaceId: WorkspaceId;
  localOnly: boolean;
  machineId?: string;
  definition: Pick<ScheduleDefinition, 'destination' | 'mcpServerIds' | 'project'>;
  sessionId: SessionId;
}): Promise<McpServerId[]> {
  const { manager, definition, sessionId } = args;
  let selection = definition.mcpServerIds as McpServerId[] | undefined;
  if (definition.destination.kind === 'existing_session') {
    const session = await manager.getOrCreateSessionDoc(sessionId);
    const record = await manager.repo.getDocMeta(getSessionRoomId(sessionId));
    const backend = await createSessionBackend(session, record?.meta as SessionMeta);
    selection = readRecordedSessionMcpSelection(await readSessionHistoryMetadata(backend.history));
  }
  return await resolveMcpSelectionOrWorkspaceDefault({
    manager,
    workspaceId: args.workspaceId,
    localOnly: args.localOnly,
    selection,
    project: definition.project,
    machineId: args.machineId,
  });
}

/**
 * Resolve the concrete MCP server selection frozen into one scheduled run.
 *
 * Precedence:
 * 1. Complete scheduled-message payload (`message.mcpServerIds`, including `[]`).
 * 2. Explicit schedule selection (`definition.mcpServerIds`, including `[]`).
 * 3. Inherited default (`definition.mcpServerIds === undefined`):
 *    - Existing destination chat (`existing_session`, or `own_session` after its
 *      first run) inherits that chat's recorded selection.
 *    - New chat (`new_session`, or `own_session` before its first run) resolves
 *      the project/workspace default after confirming the catalog baseline.
 */
export async function resolveScheduleRunMcpServerIds(args: {
  manager: import('../loro/doc').LoroDocumentManager;
  workspaceId: WorkspaceId;
  machineId: MachineMeta['id'];
  definition: Pick<ScheduleDefinition, 'scheduleId' | 'destination' | 'project' | 'mcpServerIds'>;
  message?: ScheduledMessage;
  sessionId?: SessionId;
  localOnly: boolean;
}): Promise<McpServerId[]> {
  if (args.message?.mcpServerIds !== undefined) {
    return [...args.message.mcpServerIds] as McpServerId[];
  }
  if (args.definition.mcpServerIds !== undefined) {
    return [...args.definition.mcpServerIds];
  }
  const destinationSessionId =
    args.sessionId ??
    scheduleDestinationSessionId(args.definition.scheduleId, args.definition.destination);
  if (destinationSessionId) {
    const sessionRecord = await args.manager.repo.getDocMeta(
      getSessionRoomId(destinationSessionId)
    );
    if (sessionRecord?.meta && !isLoroRepoDocDeleted(sessionRecord)) {
      const session = await args.manager.getOrCreateSessionDoc(destinationSessionId);
      const backend = await createSessionBackend(session, sessionRecord.meta as SessionMeta);
      const [history, queue] = await Promise.all([
        readSessionHistoryMetadata(backend.history),
        backend.getMessageQueue(),
      ]);
      return resolveSessionMcpSelection(history, queue);
    }
  }
  if (!args.localOnly) {
    try {
      if (args.manager.hasWorkspaceCatalogReader?.()) {
        await waitForMcpDefaultCatalog(args.manager, args.workspaceId);
      } else {
        await syncMcpCatalog(args.manager, args.workspaceId);
      }
    } catch (error) {
      if (error instanceof WorkspaceSyncUnavailableError) {
        throw new ScheduleConfigurationError('MCP_CATALOG_UNAVAILABLE');
      }
      throw error;
    }
  }
  return readProjectDefaultMcpIds(
    args.manager.repo,
    args.workspaceId,
    args.definition.project,
    args.machineId
  );
}

/** Keep display content and frozen execution input identical before the ledger takes custody. */
export function withScheduledMessageInput(
  prepared: PreparedSessionInput,
  message: ScheduledMessage
): PreparedSessionInput {
  if (!prepared.userTurn.inputConfig)
    throw new Error('Scheduled message has no execution configuration');
  return {
    ...prepared,
    userTurn: {
      ...prepared.userTurn,
      items: inputBlocksToHistoryItems(message.inputBlocks),
      inputConfig: { ...prepared.userTurn.inputConfig, inputBlocks: message.inputBlocks },
    },
  };
}
