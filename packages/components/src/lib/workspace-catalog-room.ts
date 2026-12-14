import {
  applyWorkspaceFlockRowEvents,
  getProjectMcpDefaults,
  getWorkspaceFlockDocId,
  getWorkspaceHebi8PaSetting,
  getWorkspacePinnedProjectKeys,
  getWorkspaceVoiceSetting,
  isWorkspacePromptSuggestionsEnabled,
  getWorkspaceMemberGitIdentities,
  listWorkspaceAgentRoles,
  listWorkspaceBoards,
  type BoardMeta,
  listWorkspaceMcpServers,
  listWorkspacePinSections,
  listWorkspaceProjects,
  normalizeWorkspaceHebi8PaSetting,
  readWorkspaceFlockRowsFromFlock,
  type AgentRole,
  type MemberGitIdentityPreference,
  type PinSection,
  type ProjectMcpDefault,
  type WorkspaceFlockEvent,
  type WorkspaceFlockRowMap,
  type WorkspaceHebi8PaSetting,
  type WorkspaceMcpServerMeta,
  type WorkspaceVoiceSetting,
  type WorkspaceProject,
} from '@lody/shared';
import type { WorkspaceRuntime } from '@/atoms/runtime';

/**
 * The workspace document's catalogs, as one snapshot.
 *
 * MCP servers, Agent Roles and Project groups are separate row families of the SAME Flock
 * document, so they are read through one room rather than one room each: a
 * second room would open the same document, join the same Loro room, and keep a
 * second copy of the same row map for a list of a few dozen entries.
 */
export type WorkspaceCatalogSnapshot = {
  boards: BoardMeta[];
  /** Singleton Hebi8 PA setting (`['setting', 'hebi8Pa']`), or `null` when uninitialized. */
  hebi8Pa: WorkspaceHebi8PaSetting | null;
  servers: WorkspaceMcpServerMeta[];
  roles: AgentRole[];
  /** The Codex agent every device uses for experimental voice, when shared. */
  voice: WorkspaceVoiceSetting | null;
  /** Experimental next-message suggestions for supported agents, shared by every device. */
  promptSuggestions: boolean;
  /** Machine-qualified keys of the local projects pinned atop their sidebar group. */
  pinnedProjects: readonly string[];
  /** Multi-repository Project groups, sorted by name. */
  projects: WorkspaceProject[];
  /** User pin sections in display order. */
  pinSections: PinSection[];
  /** Explicit per-project default MCP selections, keyed by `getProjectMcpKey`. */
  projectMcpDefaults: Readonly<Record<string, ProjectMcpDefault>>;
  /** Per-member Git commit identity preferences, keyed by userId. */
  memberGitIdentities: Readonly<Record<string, MemberGitIdentityPreference>>;
  /**
   * True once the local document has been read. Defaults derived before this
   * would be derived from nothing, so default-dependent sends wait for it.
   */
  loaded: boolean;
  /** Opening or reading the document failed; defaults cannot be resolved. */
  failed: boolean;
  /** True once the first remote sync landed, which makes an empty catalog authoritative. */
  synced: boolean;
};

type WorkspaceCatalogListener = (snapshot: WorkspaceCatalogSnapshot) => void;

const EMPTY_ROWS = Object.freeze({}) as WorkspaceFlockRowMap;

/** Every field of a voice row, so a change to any of them reaches Settings and calls. */
const voiceSettingKey = (setting: WorkspaceVoiceSetting) =>
  JSON.stringify([
    setting.provider ?? 'codex',
    setting.provider === 'gemini' ? null : setting.configId,
    setting.machineId,
    setting.voice ?? null,
  ]);

const hebi8PaSettingKey = (setting: WorkspaceHebi8PaSetting): string => {
  const resolved = normalizeWorkspaceHebi8PaSetting(setting);
  if (resolved) {
    return JSON.stringify([
      resolved.v,
      resolved.paSessionId,
      resolved.hostMachineId,
      resolved.legacyBoardsMode,
      resolved.holdMs,
      resolved.messageStyle,
      resolved.displayName,
      resolved.avatar,
      resolved.quickReactions,
      resolved.reactionWakeMode,
      resolved.attentionPromptScope,
    ]);
  }
  return JSON.stringify([
    setting.v,
    setting.paSessionId,
    setting.hostMachineId,
    setting.legacyBoardsMode,
    setting.holdMs,
    setting.messageStyle ?? 'lody',
    setting.displayName ?? null,
    setting.avatar ?? '',
    setting.quickReactions ?? null,
    setting.reactionWakeMode ?? 'silent',
    setting.attentionPromptScope ?? 'low_stimulus',
  ]);
};

export const EMPTY_WORKSPACE_CATALOG: WorkspaceCatalogSnapshot = Object.freeze({
  servers: Object.freeze([]) as unknown as WorkspaceMcpServerMeta[],
  roles: Object.freeze([]) as unknown as AgentRole[],
  boards: Object.freeze([]) as unknown as BoardMeta[],
  hebi8Pa: null,
  voice: null,
  promptSuggestions: false,
  pinnedProjects: Object.freeze([]) as readonly string[],
  projects: Object.freeze([]) as unknown as WorkspaceProject[],
  pinSections: Object.freeze([]) as unknown as PinSection[],
  projectMcpDefaults: Object.freeze({}),
  memberGitIdentities: Object.freeze({}),
  loaded: false,
  failed: false,
  synced: false,
});

type SharedCatalogRoom = {
  refCount: number;
  inFlight: boolean;
  retryDelay: number;
  retryTimer?: ReturnType<typeof setTimeout>;
  cancelled: boolean;
  rows: WorkspaceFlockRowMap;
  snapshot: WorkspaceCatalogSnapshot;
  listeners: Set<WorkspaceCatalogListener>;
  teardown: Set<() => void>;
};

// The catalog is ONE document per workspace, but the composer mounts a consumer
// per visible session (plus every hidden child tab and side chat) and settings
// mounts another. Opening a doc, joining a room, and keeping a row map per
// mount meant N leases and N duplicate re-renders for a single small list, so
// every consumer of a runtime shares one room here — the same reason
// `use-machine-flock-rows.ts` ref-counts its rooms.
const ROOMS = new WeakMap<WorkspaceRuntime, SharedCatalogRoom>();

/**
 * Synchronously peeks an already-opened workspace catalog snapshot so freshly
 * mounted composers/landings do not wait an extra effect commit before submit
 * controls become ready.
 */
export function peekWorkspaceCatalog(
  runtime: WorkspaceRuntime | null | undefined
): WorkspaceCatalogSnapshot | undefined {
  if (!runtime) return undefined;
  return ROOMS.get(runtime)?.snapshot;
}

/**
 * Keep the previous array when a family's contents did not move.
 *
 * The two families share a document, so every Role write re-lists the MCP
 * servers as well. Handing out a fresh `servers` identity for that would
 * invalidate the MCP selection memos on an edit they have nothing to do with
 * (and vice versa). Rows are identity-stable across
 * `applyWorkspaceFlockRowEvents`, so element identity is the whole comparison.
 */
const reuseUnchanged = <T>(previous: T[], next: T[]): T[] =>
  previous.length === next.length && previous.every((item, index) => item === next[index])
    ? previous
    : next;

/** The same, for the project-default family: keyed rows, identity-stable values. */
const reuseUnchangedRecord = <T>(
  previous: Readonly<Record<string, T>>,
  next: Record<string, T>
): Readonly<Record<string, T>> => {
  const previousKeys = Object.keys(previous);
  return previousKeys.length === Object.keys(next).length &&
    previousKeys.every((key) => previous[key] === next[key])
    ? previous
    : next;
};

function emit(room: SharedCatalogRoom, snapshot: WorkspaceCatalogSnapshot): void {
  room.snapshot = snapshot;
  for (const listener of room.listeners) {
    listener(room.snapshot);
  }
}

function publish(room: SharedCatalogRoom, rows: WorkspaceFlockRowMap, synced: boolean): void {
  const previous = room.snapshot;
  if (room.rows === rows && previous.loaded && previous.synced === synced) return;
  room.rows = rows;
  const servers = reuseUnchanged(room.snapshot.servers, listWorkspaceMcpServers(rows));
  const boards = reuseUnchanged(room.snapshot.boards, listWorkspaceBoards(rows));
  const nextHebi8Pa = getWorkspaceHebi8PaSetting(rows);
  const hebi8Pa =
    nextHebi8Pa &&
    room.snapshot.hebi8Pa &&
    hebi8PaSettingKey(nextHebi8Pa) === hebi8PaSettingKey(room.snapshot.hebi8Pa)
      ? room.snapshot.hebi8Pa
      : nextHebi8Pa;
  const roles = reuseUnchanged(room.snapshot.roles, listWorkspaceAgentRoles(rows));
  const nextVoice = getWorkspaceVoiceSetting(rows);
  // Every field counts: a row that only changes `voice` must reach Settings and calls.
  const voice =
    nextVoice && room.snapshot.voice && voiceSettingKey(nextVoice) === voiceSettingKey(room.snapshot.voice)
      ? room.snapshot.voice
      : nextVoice;
  const promptSuggestions = isWorkspacePromptSuggestionsEnabled(rows);
  const nextPinnedProjects = getWorkspacePinnedProjectKeys(rows);
  const pinnedProjects =
    nextPinnedProjects.length === room.snapshot.pinnedProjects.length &&
    nextPinnedProjects.every((key, index) => key === room.snapshot.pinnedProjects[index])
      ? room.snapshot.pinnedProjects
      : nextPinnedProjects;
  const projects = reuseUnchanged(previous.projects, listWorkspaceProjects(rows));
  const pinSections = reuseUnchanged(previous.pinSections, listWorkspacePinSections(rows));
  const projectMcpDefaults = reuseUnchangedRecord(
    previous.projectMcpDefaults,
    getProjectMcpDefaults(rows)
  );
  const memberGitIdentities = reuseUnchangedRecord(
    previous.memberGitIdentities,
    getWorkspaceMemberGitIdentities(rows)
  );
  if (
    boards === room.snapshot.boards &&
    hebi8Pa === room.snapshot.hebi8Pa &&
    servers === room.snapshot.servers &&
    roles === room.snapshot.roles &&
    voice === room.snapshot.voice &&
    promptSuggestions === room.snapshot.promptSuggestions &&
    pinnedProjects === room.snapshot.pinnedProjects &&
    projects === previous.projects &&
    pinSections === previous.pinSections &&
    projectMcpDefaults === previous.projectMcpDefaults &&
    memberGitIdentities === previous.memberGitIdentities &&
    previous.loaded &&
    previous.synced === synced
  ) {
    return;
  }
  emit(room, {
    boards,
    hebi8Pa,
    voice,
    promptSuggestions,
    pinnedProjects,
    servers,
    roles,
    projects,
    pinSections,
    projectMcpDefaults,
    memberGitIdentities,
    loaded: true,
    failed: false,
    synced,
  });
}

function startRoom(runtime: WorkspaceRuntime, room: SharedCatalogRoom): void {
  if (room.cancelled || room.inFlight) return;
  clearTimeout(room.retryTimer);
  room.inFlight = true;
  void (async () => {
    try {
      const handle = await runtime.repo.openFlockDoc(getWorkspaceFlockDocId(runtime.workspaceId));
      if (room.cancelled) return;

      publish(room, readWorkspaceFlockRowsFromFlock(handle.flock), room.snapshot.synced);
      const unsubscribeFlock = handle.flock.subscribe((batch) => {
        if (room.cancelled) return;
        const events = (batch as { events?: WorkspaceFlockEvent[] }).events ?? [];
        if (events.length > 0) {
          publish(room, applyWorkspaceFlockRowEvents(room.rows, events), room.snapshot.synced);
        }
      });
      room.teardown.add(unsubscribeFlock);

      const subscription = await handle.joinRoom();
      if (room.cancelled) {
        subscription.unsubscribe();
        return;
      }
      room.teardown.add(() => subscription.unsubscribe());
      await subscription.firstSyncedWithRemote;
      if (room.cancelled) return;

      // The first remote sync may arrive as a snapshot. Replace the local view
      // wholesale so remotely deleted rows cannot survive in the UI cache.
      publish(room, readWorkspaceFlockRowsFromFlock(handle.flock), true);
    } catch (error) {
      if (room.cancelled) return;
      console.error('Failed to sync workspace catalog', error);
      // Only a document that was never read is a failure to resolve defaults: a
      // read snapshot stays usable while the remote room is unavailable.
      if (!room.snapshot.loaded) {
        emit(room, { ...room.snapshot, failed: true });
        room.retryTimer = setTimeout(() => startRoom(runtime, room), room.retryDelay);
        room.retryDelay = Math.min(room.retryDelay * 2, 30_000);
      }
    } finally {
      room.inFlight = false;
    }
  })();
}

/** Retry an unread catalog without opening a second room for its consumers. */
export function retryWorkspaceCatalog(runtime: WorkspaceRuntime): void {
  const room = ROOMS.get(runtime);
  if (room?.snapshot.failed) startRoom(runtime, room);
}

/**
 * Join the workspace's shared catalog room. The returned snapshot is the
 * current shared state; `listener` receives every later one until `release`.
 */
export function acquireWorkspaceCatalog(
  runtime: WorkspaceRuntime,
  listener: WorkspaceCatalogListener
): { snapshot: WorkspaceCatalogSnapshot; release: () => void } {
  let room = ROOMS.get(runtime);
  if (!room) {
    room = {
      refCount: 0,
      inFlight: false,
      retryDelay: 1_000,
      cancelled: false,
      rows: EMPTY_ROWS,
      snapshot: EMPTY_WORKSPACE_CATALOG,
      listeners: new Set(),
      teardown: new Set(),
    };
    ROOMS.set(runtime, room);
    startRoom(runtime, room);
  }

  const joined = room;
  joined.refCount += 1;
  joined.listeners.add(listener);

  let released = false;
  return {
    snapshot: joined.snapshot,
    release: () => {
      if (released) return;
      released = true;
      joined.listeners.delete(listener);
      joined.refCount -= 1;
      if (joined.refCount > 0) return;
      joined.cancelled = true;
      clearTimeout(joined.retryTimer);
      if (ROOMS.get(runtime) === joined) {
        ROOMS.delete(runtime);
      }
      for (const stop of joined.teardown) {
        stop();
      }
      joined.teardown.clear();
    },
  };
}
