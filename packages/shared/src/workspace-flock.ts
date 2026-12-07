import { normalizeBoardMeta, type BoardMeta } from './board';
import {
  normalizeWorkspaceHebi8PaSetting,
  type ResolvedWorkspaceHebi8PaSetting,
  type WorkspaceHebi8PaSetting,
} from './hebi8-pa';
import type { BoardId } from './ids';
import {
  normalizeWorkspaceProject,
  type WorkspaceProject,
  type ProjectId,
} from './workspace-project';
import { normalizeAgentRole, serializeAgentRoleRow, type AgentRole } from './agent-role';
import type { AgentConfigId, AgentRoleId, MachineId, McpServerId, WorkspaceId } from './ids';
import { LODY_AGENT_TOOL_IDS, type LodyAgentToolId } from './lody-agent-tools';
import {
  isWorkspaceMcpServerMeta,
  isProjectMcpKey,
  normalizeProjectMcpDefault,
  type ProjectMcpDefault,
  type WorkspaceMcpServerMeta,
} from './workspace-mcp';
import { assertPublicMcpServer, publicMcpServer } from './mcp-authentication';
import { comparePinSections, normalizePinSection, type PinSection } from './pinned-sections';
import {
  normalizeMemberGitIdentityPreference,
  serializeMemberGitIdentityRow,
  type MemberGitIdentityPreference,
} from './git-commit-identity';

export const WORKSPACE_FLOCK_DOC_STREAM_SEGMENT = 'wf';
const WORKSPACE_FLOCK_DOC_NAME = 'workspace';

export const getWorkspaceFlockDocId = (workspaceId: WorkspaceId): string =>
  `${workspaceId}:${WORKSPACE_FLOCK_DOC_STREAM_SEGMENT}:${WORKSPACE_FLOCK_DOC_NAME}`;

export type WorkspaceFlockBoardKey = ['board', BoardId];
export type WorkspaceFlockMcpServerKey = ['mcpServer', McpServerId];
export type WorkspaceFlockAgentRoleKey = ['agentRole', AgentRoleId];
export type WorkspaceFlockProjectKey = ['project', ProjectId];
export type WorkspaceFlockProjectMcpDefaultKey = ['projectMcpDefault', string];
/** One row per workspace-wide setting. */
export type WorkspaceFlockVoiceSettingKey = ['setting', 'voice'];
export type WorkspaceFlockPromptSuggestionsSettingKey = ['setting', 'promptSuggestions'];
export type WorkspaceFlockAgentToolsSettingKey = ['setting', 'agentTools'];
export type WorkspaceFlockPinnedProjectsSettingKey = ['setting', 'pinnedProjects'];
export type WorkspaceFlockHebi8PaSettingKey = ['setting', 'hebi8Pa'];
export type WorkspaceFlockSettingKey =
  | WorkspaceFlockVoiceSettingKey
  | WorkspaceFlockPromptSuggestionsSettingKey
  | WorkspaceFlockAgentToolsSettingKey
  | WorkspaceFlockPinnedProjectsSettingKey
  | WorkspaceFlockHebi8PaSettingKey;
export type WorkspaceFlockPinSectionKey = ['pinSection', string];
export type WorkspaceFlockGitIdentityKey = ['gitId', string];
export type WorkspaceFlockKey =
  | WorkspaceFlockPinSectionKey
  | WorkspaceFlockProjectKey
  | WorkspaceFlockProjectMcpDefaultKey
  | WorkspaceFlockBoardKey
  | WorkspaceFlockMcpServerKey
  | WorkspaceFlockAgentRoleKey
  | WorkspaceFlockGitIdentityKey
  | WorkspaceFlockSettingKey;

/**
 * What every device of the workspace uses for experimental voice: a Codex
 * agent config (no `provider`, as every row written before Gemini), or Gemini
 * Live with the machine that signs its tokens. A Gemini row has no `configId`,
 * so clients that predate it ignore it rather than start a Codex call.
 */
export type WorkspaceVoiceSetting =
  | {
      version: 1;
      provider?: 'codex';
      configId: AgentConfigId;
      machineId: MachineId;
      /**
       * The voice calls use, a name the agent's Codex lists; absent follows Codex's
       * default. Optional so clients that predate it keep reading the row.
       */
      voice?: string;
    }
  | {
      version: 1;
      provider: 'gemini';
      machineId: MachineId;
      /** A Gemini voice, lower-cased (`kore`); absent follows the default. */
      voice?: string;
    };

/**
 * Next-message suggestions negotiated through the upstream ACP capability.
 * The row exists only while enabled; absence means off. Every machine reads
 * this workspace-wide setting when initializing the agent.
 */
export type WorkspacePromptSuggestionsSetting = { version: 1 };

/**
 * The experimental Lody MCP tools agents of this workspace are offered. Read by
 * each machine when it starts an agent; a tool missing here is not listed.
 */
export type WorkspaceAgentToolsSetting = {
  version: 1;
  tools: LodyAgentToolId[];
};

/**
 * The local projects pinned to the top of their machine group in the sidebar,
 * on every device. Keys are machine-qualified (`${machineId}:${localProjectId}`)
 * like the sidebar's own project order, because project ids are only unique
 * within their machine. The row exists only while something is pinned.
 */
export type WorkspacePinnedProjectsSetting = {
  version: 1;
  keys: string[];
};

const normalizePinnedProjects = (value: unknown): WorkspacePinnedProjectsSetting | null => {
  if (typeof value !== 'object' || value === null) return null;
  const record = value as Record<string, unknown>;
  if (record['version'] !== 1 || !Array.isArray(record['keys'])) return null;
  const keys: string[] = [];
  for (const key of record['keys'] as unknown[]) {
    if (typeof key !== 'string') continue;
    const trimmed = key.trim();
    if (!trimmed || keys.includes(trimmed)) continue;
    keys.push(trimmed);
  }
  return { version: 1, keys };
};

const normalizeAgentTools = (value: unknown): WorkspaceAgentToolsSetting | null => {
  if (typeof value !== 'object' || value === null) return null;
  const record = value as Record<string, unknown>;
  if (record['version'] !== 1 || !Array.isArray(record['tools'])) return null;
  return {
    version: 1,
    tools: LODY_AGENT_TOOL_IDS.filter((id) => (record['tools'] as unknown[]).includes(id)),
  };
};

const isVoiceName = (value: unknown): value is string =>
  typeof value === 'string' && /^[a-z0-9_-]{1,64}$/.test(value);

export const isWorkspaceVoiceSetting = (value: unknown): value is WorkspaceVoiceSetting => {
  if (typeof value !== 'object' || value === null) return false;
  const record = value as Record<string, unknown>;
  if (
    record['version'] !== 1 ||
    typeof record['machineId'] !== 'string' ||
    record['machineId'].length === 0
  ) {
    return false;
  }
  if (record['provider'] === 'gemini') return true;
  return (
    (record['provider'] === undefined || record['provider'] === 'codex') &&
    typeof record['configId'] === 'string' &&
    record['configId'].length > 0
  );
};

/**
 * Every family stored in the one workspace document.
 *
 * Agent Roles share this document with the MCP catalog rather than getting a
 * document of their own, and private/workspace Roles share one family rather
 * than two: sharing a Role is then an ordinary update of its own row, with no
 * data moved between documents and no window where a Role exists in both or
 * neither.
 */
export const WORKSPACE_FLOCK_ROW_FAMILIES = [
  'mcpServer',
  'agentRole',
  'board',
  'setting',
  'project',
  'projectMcpDefault',
  'pinSection',
  'gitId',
] as const;

export const workspaceFlockKeys = {
  board: (id: BoardId): WorkspaceFlockBoardKey => ['board', id],
  project: (id: ProjectId): WorkspaceFlockProjectKey => ['project', id],
  projectMcpDefault: (projectKey: string): WorkspaceFlockProjectMcpDefaultKey => [
    'projectMcpDefault',
    projectKey,
  ],
  mcpServer: (id: McpServerId): WorkspaceFlockMcpServerKey => ['mcpServer', id],
  agentRole: (id: AgentRoleId): WorkspaceFlockAgentRoleKey => ['agentRole', id],
  voiceSetting: (): WorkspaceFlockVoiceSettingKey => ['setting', 'voice'],
  promptSuggestionsSetting: (): WorkspaceFlockPromptSuggestionsSettingKey => [
    'setting',
    'promptSuggestions',
  ],
  agentToolsSetting: (): WorkspaceFlockAgentToolsSettingKey => ['setting', 'agentTools'],
  pinnedProjectsSetting: (): WorkspaceFlockPinnedProjectsSettingKey => [
    'setting',
    'pinnedProjects',
  ],
  hebi8PaSetting: (): WorkspaceFlockHebi8PaSettingKey => ['setting', 'hebi8Pa'],
  pinSection: (id: string): WorkspaceFlockPinSectionKey => ['pinSection', id],
  gitId: (userId: string): WorkspaceFlockGitIdentityKey => ['gitId', userId],
} as const;

export type ParsedWorkspaceFlockKey =
  | { kind: 'board'; key: WorkspaceFlockBoardKey; boardId: BoardId }
  | { kind: 'pinSection'; key: WorkspaceFlockPinSectionKey; sectionId: string }
  | { kind: 'project'; key: WorkspaceFlockProjectKey; projectId: ProjectId }
  | { kind: 'projectMcpDefault'; key: WorkspaceFlockProjectMcpDefaultKey; projectKey: string }
  | {
      kind: 'mcpServer';
      key: WorkspaceFlockMcpServerKey;
      mcpServerId: McpServerId;
    }
  | {
      kind: 'agentRole';
      key: WorkspaceFlockAgentRoleKey;
      agentRoleId: AgentRoleId;
    }
  | {
      kind: 'voiceSetting';
      key: WorkspaceFlockVoiceSettingKey;
    }
  | {
      kind: 'promptSuggestionsSetting';
      key: WorkspaceFlockPromptSuggestionsSettingKey;
    }
  | {
      kind: 'agentToolsSetting';
      key: WorkspaceFlockAgentToolsSettingKey;
    }
  | {
      kind: 'pinnedProjectsSetting';
      key: WorkspaceFlockPinnedProjectsSettingKey;
    }
  | {
      kind: 'hebi8PaSetting';
      key: WorkspaceFlockHebi8PaSettingKey;
    }
  | {
      kind: 'gitId';
      key: WorkspaceFlockGitIdentityKey;
      userId: string;
    };

export const parseWorkspaceFlockKey = (
  key: readonly unknown[]
): ParsedWorkspaceFlockKey | undefined => {
  if (key.length !== 2 || typeof key[1] !== 'string') {
    return undefined;
  }
  const id = key[1].trim();
  if (!id) {
    return undefined;
  }
  if (key[0] === 'board') {
    const boardId = id as BoardId;
    return { kind: 'board', key: workspaceFlockKeys.board(boardId), boardId };
  }
  if (key[0] === 'pinSection') {
    return { kind: 'pinSection', key: workspaceFlockKeys.pinSection(id), sectionId: id };
  }
  if (key[0] === 'project') {
    const projectId = id as ProjectId;
    return { kind: 'project', key: workspaceFlockKeys.project(projectId), projectId };
  }
  if (key[0] === 'projectMcpDefault' && isProjectMcpKey(id)) {
    return {
      kind: 'projectMcpDefault',
      key: workspaceFlockKeys.projectMcpDefault(id),
      projectKey: id,
    };
  }
  if (key[0] === 'mcpServer') {
    const mcpServerId = id as McpServerId;
    return { kind: 'mcpServer', key: workspaceFlockKeys.mcpServer(mcpServerId), mcpServerId };
  }
  if (key[0] === 'agentRole') {
    const agentRoleId = id as AgentRoleId;
    return { kind: 'agentRole', key: workspaceFlockKeys.agentRole(agentRoleId), agentRoleId };
  }
  if (key[0] === 'setting' && id === 'voice') {
    return { kind: 'voiceSetting', key: workspaceFlockKeys.voiceSetting() };
  }
  if (key[0] === 'setting' && id === 'agentTools') {
    return { kind: 'agentToolsSetting', key: workspaceFlockKeys.agentToolsSetting() };
  }
  if (key[0] === 'setting' && id === 'pinnedProjects') {
    return { kind: 'pinnedProjectsSetting', key: workspaceFlockKeys.pinnedProjectsSetting() };
  }
  if (key[0] === 'setting' && id === 'hebi8Pa') {
    return { kind: 'hebi8PaSetting', key: workspaceFlockKeys.hebi8PaSetting() };
  }
  if (key[0] === 'setting' && id === 'promptSuggestions') {
    return {
      kind: 'promptSuggestionsSetting',
      key: workspaceFlockKeys.promptSuggestionsSetting(),
    };
  }
  if (key[0] === 'gitId') {
    return { kind: 'gitId', key: workspaceFlockKeys.gitId(id), userId: id };
  }
  return undefined;
};

export type WorkspaceFlockMcpServerRow = {
  key: WorkspaceFlockMcpServerKey;
  value: WorkspaceMcpServerMeta;
};
export type WorkspaceFlockAgentRoleRow = {
  key: WorkspaceFlockAgentRoleKey;
  value: AgentRole;
};
export type WorkspaceFlockProjectRow = { key: WorkspaceFlockProjectKey; value: WorkspaceProject };
export type WorkspaceFlockProjectMcpDefaultRow = {
  key: WorkspaceFlockProjectMcpDefaultKey;
  value: ProjectMcpDefault;
};
export type WorkspaceFlockVoiceSettingRow = {
  key: WorkspaceFlockVoiceSettingKey;
  value: WorkspaceVoiceSetting;
};
export type WorkspaceFlockPromptSuggestionsSettingRow = {
  key: WorkspaceFlockPromptSuggestionsSettingKey;
  value: WorkspacePromptSuggestionsSetting;
};
export type WorkspaceFlockAgentToolsSettingRow = {
  key: WorkspaceFlockAgentToolsSettingKey;
  value: WorkspaceAgentToolsSetting;
};
export type WorkspaceFlockBoardRow = { key: WorkspaceFlockBoardKey; value: BoardMeta };
export type WorkspaceFlockPinnedProjectsSettingRow = {
  key: WorkspaceFlockPinnedProjectsSettingKey;
  value: WorkspacePinnedProjectsSetting;
};
export type WorkspaceFlockHebi8PaSettingRow = {
  key: WorkspaceFlockHebi8PaSettingKey;
  value: WorkspaceHebi8PaSetting;
};
export type WorkspaceFlockPinSectionRow = { key: WorkspaceFlockPinSectionKey; value: PinSection };
export type WorkspaceFlockGitIdentityRow = {
  key: WorkspaceFlockGitIdentityKey;
  value: MemberGitIdentityPreference;
};
export type WorkspaceFlockRow =
  | WorkspaceFlockPinSectionRow
  | WorkspaceFlockProjectRow
  | WorkspaceFlockProjectMcpDefaultRow
  | WorkspaceFlockBoardRow
  | WorkspaceFlockMcpServerRow
  | WorkspaceFlockAgentRoleRow
  | WorkspaceFlockGitIdentityRow
  | WorkspaceFlockVoiceSettingRow
  | WorkspaceFlockPromptSuggestionsSettingRow
  | WorkspaceFlockAgentToolsSettingRow
  | WorkspaceFlockPinnedProjectsSettingRow
  | WorkspaceFlockHebi8PaSettingRow;
export type WorkspaceFlockRowId = string & { __brand: 'WorkspaceFlockRowId' };
export type WorkspaceFlockRowMap = Record<WorkspaceFlockRowId, WorkspaceFlockRow>;

export type WorkspaceFlockScanRow = {
  readonly key: readonly unknown[];
  readonly value?: unknown;
};
export type WorkspaceFlockEvent = WorkspaceFlockScanRow;
export type WorkspaceFlockScanOptions = { readonly prefix?: readonly unknown[] };
export type WorkspaceFlockReadableFlock = {
  scan(options?: WorkspaceFlockScanOptions): Iterable<WorkspaceFlockScanRow>;
};
export type WorkspaceFlockWritableFlock = WorkspaceFlockReadableFlock & {
  set(key: WorkspaceFlockKey, value: unknown, timestamp?: number): void;
  delete(key: WorkspaceFlockKey, timestamp?: number): void;
  commit(): void;
};

export const serializeWorkspaceFlockKey = (key: WorkspaceFlockKey): WorkspaceFlockRowId =>
  JSON.stringify(key) as WorkspaceFlockRowId;

export const parseWorkspaceFlockRow = (
  key: readonly unknown[],
  value: unknown
): WorkspaceFlockRow | undefined => {
  const parsedKey = parseWorkspaceFlockKey(key);
  if (!parsedKey) {
    return undefined;
  }
  if (parsedKey.kind === 'board') {
    const board = normalizeBoardMeta(value);
    return board && board.id === parsedKey.boardId
      ? { key: parsedKey.key, value: board }
      : undefined;
  }
  if (parsedKey.kind === 'pinSection') {
    const section = normalizePinSection(value);
    return section?.id === parsedKey.sectionId ? { key: parsedKey.key, value: section } : undefined;
  }
  if (parsedKey.kind === 'project') {
    const project = normalizeWorkspaceProject(value);
    return project?.id === parsedKey.projectId ? { key: parsedKey.key, value: project } : undefined;
  }
  if (parsedKey.kind === 'projectMcpDefault') {
    const preference = normalizeProjectMcpDefault(value);
    return preference ? { key: parsedKey.key, value: preference } : undefined;
  }
  if (parsedKey.kind === 'mcpServer') {
    if (!isWorkspaceMcpServerMeta(value) || value.id !== parsedKey.mcpServerId) {
      return undefined;
    }
    return { key: parsedKey.key, value: publicMcpServer(value) };
  }
  if (parsedKey.kind === 'agentToolsSetting') {
    const setting = normalizeAgentTools(value);
    return setting ? { key: parsedKey.key, value: setting } : undefined;
  }
  if (parsedKey.kind === 'pinnedProjectsSetting') {
    const setting = normalizePinnedProjects(value);
    return setting ? { key: parsedKey.key, value: setting } : undefined;
  }
  if (parsedKey.kind === 'hebi8PaSetting') {
    const setting = normalizeWorkspaceHebi8PaSetting(value);
    return setting ? { key: parsedKey.key, value: setting } : undefined;
  }
  if (parsedKey.kind === 'voiceSetting') {
    if (!isWorkspaceVoiceSetting(value)) return undefined;
    // A malformed voice is dropped, not the agent choice that carries it.
    const voice = isVoiceName(value.voice) ? { voice: value.voice } : {};
    return {
      key: parsedKey.key,
      value:
        value.provider === 'gemini'
          ? { version: 1, provider: 'gemini', machineId: value.machineId, ...voice }
          : { version: 1, configId: value.configId, machineId: value.machineId, ...voice },
    };
  }
  if (parsedKey.kind === 'promptSuggestionsSetting') {
    if (typeof value !== 'object' || value === null) return undefined;
    if ((value as Record<string, unknown>)['version'] !== 1) return undefined;
    return { key: parsedKey.key, value: { version: 1 } };
  }
  if (parsedKey.kind === 'gitId') {
    const preference = normalizeMemberGitIdentityPreference(value);
    return preference ? { key: parsedKey.key, value: preference } : undefined;
  }
  // Normalized rather than merely validated: an option key an older client
  // should never have written must not survive into a Session config just
  // because it is already in the document.
  const role = normalizeAgentRole(value);
  if (!role || role.id !== parsedKey.agentRoleId) {
    return undefined;
  }
  return { key: parsedKey.key, value: role };
};

const isMcpServerRow = (row: WorkspaceFlockRow): row is WorkspaceFlockMcpServerRow =>
  row.key[0] === 'mcpServer';

const isAgentRoleRow = (row: WorkspaceFlockRow): row is WorkspaceFlockAgentRoleRow =>
  row.key[0] === 'agentRole';

const isGitIdentityRow = (row: WorkspaceFlockRow): row is WorkspaceFlockGitIdentityRow =>
  row.key[0] === 'gitId';

export const readWorkspaceFlockRowsFromFlock = (
  flock: WorkspaceFlockReadableFlock
): WorkspaceFlockRowMap => {
  const rows: WorkspaceFlockRowMap = {};
  for (const family of WORKSPACE_FLOCK_ROW_FAMILIES) {
    for (const row of flock.scan({ prefix: [family] })) {
      const parsed = parseWorkspaceFlockRow(row.key, row.value);
      if (parsed) {
        rows[serializeWorkspaceFlockKey(parsed.key)] = parsed;
      }
    }
  }
  return rows;
};

export const getWorkspaceMcpCatalog = (
  rows: WorkspaceFlockRowMap
): Record<McpServerId, WorkspaceMcpServerMeta> => {
  const catalog = {} as Record<McpServerId, WorkspaceMcpServerMeta>;
  for (const row of Object.values(rows)) {
    if (isMcpServerRow(row)) {
      catalog[row.key[1]] = row.value;
    }
  }
  return catalog;
};

export const getWorkspaceVoiceSetting = (
  rows: WorkspaceFlockRowMap
): WorkspaceVoiceSetting | null => {
  const row = rows[serializeWorkspaceFlockKey(workspaceFlockKeys.voiceSetting())];
  return row && row.key[0] === 'setting' ? (row.value as WorkspaceVoiceSetting) : null;
};

export const isWorkspacePromptSuggestionsEnabled = (rows: WorkspaceFlockRowMap): boolean =>
  rows[serializeWorkspaceFlockKey(workspaceFlockKeys.promptSuggestionsSetting())] !== undefined;

/** The experimental agent tools the workspace offers; none when the row is absent. */
export const getWorkspaceAgentTools = (rows: WorkspaceFlockRowMap): LodyAgentToolId[] => {
  const row = rows[serializeWorkspaceFlockKey(workspaceFlockKeys.agentToolsSetting())];
  return row && row.key[1] === 'agentTools' ? (row.value as WorkspaceAgentToolsSetting).tools : [];
};

/** Machine-qualified keys of the pinned local projects; none when the row is absent. */
export const getWorkspacePinnedProjectKeys = (rows: WorkspaceFlockRowMap): string[] => {
  const row = rows[serializeWorkspaceFlockKey(workspaceFlockKeys.pinnedProjectsSetting())];
  return row && row.key[1] === 'pinnedProjects'
    ? (row.value as WorkspacePinnedProjectsSetting).keys
    : [];
};

/** Singleton workspace PA setting (`['setting', 'hebi8Pa']`), or `null` when absent. */
export const getWorkspaceHebi8PaSetting = (
  rows: WorkspaceFlockRowMap
): ResolvedWorkspaceHebi8PaSetting | null => {
  const row = rows[serializeWorkspaceFlockKey(workspaceFlockKeys.hebi8PaSetting())];
  return row && row.key[0] === 'setting' && row.key[1] === 'hebi8Pa'
    ? normalizeWorkspaceHebi8PaSetting(row.value)
    : null;
};

export const writeWorkspaceHebi8PaSettingToFlock = (
  flock: WorkspaceFlockWritableFlock,
  setting: WorkspaceHebi8PaSetting
): boolean => writeWorkspaceFlockRow(flock, workspaceFlockKeys.hebi8PaSetting(), setting);

export const listWorkspaceMcpServers = (rows: WorkspaceFlockRowMap): WorkspaceMcpServerMeta[] =>
  Object.values(rows)
    .filter(isMcpServerRow)
    .map((row) => row.value)
    .sort((left, right) => left.name.localeCompare(right.name) || left.id.localeCompare(right.id));

export const listWorkspaceAgentRoles = (rows: WorkspaceFlockRowMap): AgentRole[] =>
  Object.values(rows)
    .filter(isAgentRoleRow)
    .map((row) => row.value)
    .sort((left, right) => left.name.localeCompare(right.name) || left.id.localeCompare(right.id));

const workspaceFlockRowsEqual = (
  left: WorkspaceFlockRow | undefined,
  right: WorkspaceFlockRow | undefined
): boolean => {
  if (left === right) return true;
  if (!left || !right) return false;
  return JSON.stringify(left) === JSON.stringify(right);
};

export const writeWorkspaceMcpServerToFlock = (
  flock: WorkspaceFlockWritableFlock,
  entry: WorkspaceMcpServerMeta
): boolean => {
  assertPublicMcpServer(entry);
  return writeWorkspaceFlockRow(flock, workspaceFlockKeys.mcpServer(entry.id), entry);
};

export const deleteWorkspaceMcpServerFromFlock = (
  flock: WorkspaceFlockWritableFlock,
  id: McpServerId
): boolean => deleteWorkspaceFlockRow(flock, workspaceFlockKeys.mcpServer(id));

export const writeWorkspaceAgentRoleToFlock = (
  flock: WorkspaceFlockWritableFlock,
  role: AgentRole
): boolean => writeWorkspaceFlockRow(flock, workspaceFlockKeys.agentRole(role.id), role);

export const deleteWorkspaceAgentRoleFromFlock = (
  flock: WorkspaceFlockWritableFlock,
  id: AgentRoleId
): boolean => deleteWorkspaceFlockRow(flock, workspaceFlockKeys.agentRole(id));

const writeWorkspaceFlockRow = (
  flock: WorkspaceFlockWritableFlock,
  key: WorkspaceFlockKey,
  value: unknown
): boolean => {
  const row = parseWorkspaceFlockRow(key, value);
  if (!row) {
    return false;
  }
  const rowId = serializeWorkspaceFlockKey(row.key);
  const previous = readSingleRow(flock, row.key)[rowId];
  if (workspaceFlockRowsEqual(previous, row)) {
    return false;
  }
  flock.set(
    row.key,
    isAgentRoleRow(row)
      ? serializeAgentRoleRow(row.value)
      : isGitIdentityRow(row)
        ? serializeMemberGitIdentityRow(row.value)
        : row.value
  );
  flock.commit();
  return true;
};

const deleteWorkspaceFlockRow = (
  flock: WorkspaceFlockWritableFlock,
  key: WorkspaceFlockKey
): boolean => {
  const rowId = serializeWorkspaceFlockKey(key);
  if (!readSingleRow(flock, key)[rowId]) {
    return false;
  }
  flock.delete(key);
  flock.commit();
  return true;
};

export const applyWorkspaceFlockRowEvents = (
  previous: WorkspaceFlockRowMap,
  events: readonly WorkspaceFlockEvent[]
): WorkspaceFlockRowMap => {
  let next: WorkspaceFlockRowMap | null = null;
  const mutableNext = (): WorkspaceFlockRowMap => {
    next ??= { ...previous };
    return next;
  };

  for (const event of events) {
    const parsedKey = parseWorkspaceFlockKey(event.key);
    if (!parsedKey) continue;
    const rowId = serializeWorkspaceFlockKey(parsedKey.key);
    const current = next ?? previous;
    if (event.value === undefined) {
      if (Object.prototype.hasOwnProperty.call(current, rowId)) {
        delete mutableNext()[rowId];
      }
      continue;
    }
    const parsed = parseWorkspaceFlockRow(event.key, event.value);
    if (!parsed) {
      if (Object.prototype.hasOwnProperty.call(current, rowId)) {
        delete mutableNext()[rowId];
      }
      continue;
    }
    if (!workspaceFlockRowsEqual(current[rowId], parsed)) {
      mutableNext()[rowId] = parsed;
    }
  }
  return next ?? previous;
};

const readSingleRow = (
  flock: WorkspaceFlockReadableFlock,
  key: WorkspaceFlockKey
): WorkspaceFlockRowMap => {
  const rows: WorkspaceFlockRowMap = {};
  for (const candidate of flock.scan({ prefix: key })) {
    const row = parseWorkspaceFlockRow(candidate.key, candidate.value);
    if (row) rows[serializeWorkspaceFlockKey(row.key)] = row;
  }
  return rows;
};

export const listWorkspaceBoards = (rows: WorkspaceFlockRowMap): BoardMeta[] =>
  Object.values(rows)
    .filter((row): row is WorkspaceFlockBoardRow => row.key[0] === 'board')
    .map((row) => row.value)
    .sort((a, b) => b.createdAtMs - a.createdAtMs || a.id.localeCompare(b.id));

export const listWorkspaceProjects = (rows: WorkspaceFlockRowMap): WorkspaceProject[] =>
  Object.values(rows)
    .filter((row): row is WorkspaceFlockProjectRow => row.key[0] === 'project')
    .map((row) => row.value)
    .sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
export const writeWorkspaceProjectToFlock = (
  flock: WorkspaceFlockWritableFlock,
  project: WorkspaceProject
): boolean => writeWorkspaceFlockRow(flock, workspaceFlockKeys.project(project.id), project);
export const deleteWorkspaceProjectFromFlock = (
  flock: WorkspaceFlockWritableFlock,
  id: ProjectId
): boolean => deleteWorkspaceFlockRow(flock, workspaceFlockKeys.project(id));

export const getProjectMcpDefaults = (
  rows: WorkspaceFlockRowMap
): Record<string, ProjectMcpDefault> => {
  const defaults: Record<string, ProjectMcpDefault> = {};
  for (const row of Object.values(rows)) {
    if (isProjectMcpDefaultRow(row)) defaults[row.key[1]] = row.value;
  }
  return defaults;
};

const isProjectMcpDefaultRow = (
  row: WorkspaceFlockRow
): row is WorkspaceFlockProjectMcpDefaultRow => row.key[0] === 'projectMcpDefault';

const isPinSectionRow = (row: WorkspaceFlockRow): row is WorkspaceFlockPinSectionRow =>
  row.key[0] === 'pinSection';

/** User pin sections in display order. */
export const listWorkspacePinSections = (rows: WorkspaceFlockRowMap): PinSection[] =>
  Object.values(rows)
    .filter(isPinSectionRow)
    .map((row) => row.value)
    .sort(comparePinSections);

export const getWorkspaceMemberGitIdentities = (
  rows: WorkspaceFlockRowMap
): Record<string, MemberGitIdentityPreference> => {
  const preferences: Record<string, MemberGitIdentityPreference> = {};
  for (const row of Object.values(rows)) {
    if (isGitIdentityRow(row)) {
      preferences[row.key[1]] = row.value;
    }
  }
  return preferences;
};

export const getWorkspaceMemberGitIdentity = (
  rows: WorkspaceFlockRowMap,
  userId: string
): MemberGitIdentityPreference | undefined => {
  const normalizedUserId = userId.trim();
  if (!normalizedUserId) return undefined;
  const row = rows[serializeWorkspaceFlockKey(workspaceFlockKeys.gitId(normalizedUserId))];
  return row && isGitIdentityRow(row) ? row.value : undefined;
};

export const readWorkspaceMemberGitIdentityFromFlock = (
  flock: WorkspaceFlockReadableFlock,
  userId: string
): MemberGitIdentityPreference | undefined => {
  const normalizedUserId = userId.trim();
  if (!normalizedUserId) return undefined;
  const key = workspaceFlockKeys.gitId(normalizedUserId);
  return getWorkspaceMemberGitIdentity(readSingleRow(flock, key), normalizedUserId);
};

export const writeWorkspaceMemberGitIdentityToFlock = (
  flock: WorkspaceFlockWritableFlock,
  userId: string,
  preference: MemberGitIdentityPreference
): boolean => {
  const normalizedUserId = userId.trim();
  if (!normalizedUserId) return false;
  return writeWorkspaceFlockRow(flock, workspaceFlockKeys.gitId(normalizedUserId), preference);
};

export const deleteWorkspaceMemberGitIdentityFromFlock = (
  flock: WorkspaceFlockWritableFlock,
  userId: string
): boolean => {
  const normalizedUserId = userId.trim();
  if (!normalizedUserId) return false;
  return deleteWorkspaceFlockRow(flock, workspaceFlockKeys.gitId(normalizedUserId));
};
