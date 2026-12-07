import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Duplex } from 'node:stream';
import {
  BoardFileAreaSchema,
  boardFilesMachineId,
  machineSupportsLanBoardFiles,
  machineSupportsLanFileRanges,
  machineSupportsLanFiles,
  type BoardFileEntry,
  type BoardFileList,
  type BoardFileScope,
  type BoardMeta,
  type LocalSessionControlResponse,
  type MachineId,
  type MachineMeta,
  type SessionFilePayload,
  type SessionFileReadLocalRequest,
  type SessionFileReadLocalResponse,
  type SessionFileSendLocalRequest,
  type SessionFileSendLocalResponse,
  type SessionId,
  type SessionMeta,
  type WorkspaceId,
} from '@lody/shared';
import type { LanFileRangeRequest, LocalFileRangeRequest } from '@lody/shared/lan-file-range';
import { getLanHubWorkspaceId } from '@lody/shared/lan-hub';
import { parseLanTerminalEndpoint } from '@lody/shared/lan-terminal';
import type { LanHub } from '@lody/shared/node/lan-hub';
import type { Logger } from '@/utils/logger';
import { formatErrorMessage } from '@/utils/format-error';
import { getSessionFileBlobPath } from '@/lib/session-file-blob-store';
import type { BoardDirectory } from '@/lib/board-directory';
import {
  isAllowedPaLineTransferPath,
  parsePendingReactionsFileContent,
  type PaLineStore,
} from '@/lib/pa-line-store';
import {
  fetchFileFromLanMember,
  lanBoardFileClient,
  lanPaLineFileClient,
  LanFileRangeAborted,
  relayFileRangeFromLanMember,
  sendFilesToLanMember,
  serveFileRange,
  type LanFileToRead,
  type ReceivedLanFile,
} from './lan-files';
import { deriveLanTerminalKey } from './lan-terminal';
import type { LanFileReceiver } from './lan-terminal-host';

/** What the handoff needs of the workspace one LAN carries on this machine. */
export type LanFileWorkspace = {
  /** `missing` for a session this machine has not heard of. */
  lookupSession: (
    sessionId: SessionId
  ) => Promise<{ type: 'found'; meta: SessionMeta } | { type: 'deleted' } | { type: 'missing' }>;
  readMachine: (machineId: MachineId) => Promise<MachineMeta | undefined>;
  /** Takes files into a session of this machine, as its desktop hands them over. */
  storeLocally: (request: SessionFileSendLocalRequest) => Promise<LocalSessionControlResponse[]>;
};

type SendFiles = typeof sendFilesToLanMember;
type FetchFile = typeof fetchFileFromLanMember;
type RelayRange = typeof relayFileRangeFromLanMember;
type BoardClient = typeof lanBoardFileClient;
type SessionLookup = LanFileWorkspace['lookupSession'];

/**
 * The files of a message between the members of a LAN. A desktop hands them
 * to the agent service of its own machine, which holds the credential of the
 * LAN: `send` takes them to the member that runs the session, and
 * `receiverFor` is what that member does with them.
 */
export class LanFileHandoff {
  constructor(
    private readonly options: {
      machineId: MachineId;
      logger: Logger;
      hubs: () => readonly LanHub[];
      /** `null` while this machine does not run the workspace. */
      workspace: (workspaceId: string) => LanFileWorkspace | null;
      /**
       * The sessions of any workspace this machine runs, LAN or not: a desktop
       * reads the files of its own machine's sessions whatever carries them.
       */
      localSessions: (workspaceId: string) => SessionLookup | null;
      /**
       * Where a file at a path is, for a session of a workspace this machine
       * runs. It throws the reason for a path the session's previews may not
       * read. Absent on a machine that gives no file by its path.
       */
      resolvePath?: (
        workspaceId: string,
        sessionId: string,
        filePath: string,
        rootId?: string
      ) => Promise<string>;
      /**
       * Where a file at a path of this machine is, for a link that names the
       * machine instead of a session. It throws the reason for a path this
       * machine's previews may not read.
       */
      resolveMachinePath?: (workspaceId: string, filePath: string) => Promise<string>;
      sendFiles?: SendFiles;
      fetchFile?: FetchFile;
      relayRange?: RelayRange;
      /**
       * Board shared directories: the ones this machine keeps, and the Board
       * rows of a workspace this machine runs.
       */
      boards?: {
        directory: BoardDirectory;
        readBoard: (workspaceId: string, boardId: string) => Promise<BoardMeta | null>;
        client?: BoardClient;
      };
      /** Hebi8 PA line store for idle host-switch transfer over LAN `files`. */
      paLineStore?: PaLineStore;
      /** Where this machine keeps the file of a block; the blob store by default. */
      keptPath?: typeof getSessionFileBlobPath;
    }
  ) {}

  receiverFor(workspaceId: string): LanFileReceiver | null {
    if (!this.options.workspace(workspaceId)) return null;
    return {
      admit: async ({ sessionId }) => {
        await this.admit(workspaceId, sessionId as SessionId);
      },
      store: async (file) => await this.store(workspaceId, file),
      read: async ({ sessionId, fileId }) => await this.kept(workspaceId, sessionId, fileId),
      locate: async (file) => await this.locate(workspaceId, file),
      ...(this.options.boards
        ? {
            board: {
              list: async (scope) => await this.listKeptBoardFiles(workspaceId, scope),
              admit: async (file) => {
                const directory = await this.keptBoard(workspaceId, file);
                await directory.resolve(workspaceId, file.boardId, file.area, file.path);
              },
              put: async (file, receivedPath) =>
                await this.putKeptBoardFile(workspaceId, file, receivedPath),
            },
          }
        : {}),
      ...(this.options.paLineStore
        ? {
            paLine: {
              list: async () => {
                const files =
                  await this.options.paLineStore!.listTransferableLineFiles(workspaceId);
                return files.map((file) => ({
                  relativePath: file.relativePath,
                  sizeBytes: file.sizeBytes,
                }));
              },
              read: async (relativePath) => {
                if (!isAllowedPaLineTransferPath(relativePath)) {
                  throw new Error(`invalid_path:Disallowed PA line path "${relativePath}"`);
                }
                const files =
                  await this.options.paLineStore!.listTransferableLineFiles(workspaceId);
                const match = files.find((item) => item.relativePath === relativePath);
                if (!match) {
                  throw new Error(`not_found:PA line file "${relativePath}" does not exist`);
                }
                const hash = crypto.createHash('sha256');
                if (match.sizeBytes > 0) {
                  for await (const chunk of fs.createReadStream(match.absolutePath)) {
                    hash.update(chunk as Buffer);
                  }
                }
                return {
                  path: match.absolutePath,
                  sizeBytes: match.sizeBytes,
                  sha256: hash.digest('hex'),
                };
              },
              admitPut: async (relativePath) => {
                if (!isAllowedPaLineTransferPath(relativePath)) {
                  throw new Error(`invalid_path:Disallowed PA line path "${relativePath}"`);
                }
              },
              put: async (relativePath, receivedPath) => {
                const content = await fs.promises.readFile(receivedPath, 'utf8');
                await this.options.paLineStore!.importLineFile(workspaceId, relativePath, content);
              },
            },
          }
        : {}),
    };
  }

  /**
   * Synchronize all Hebi8 PA `line/` files from `sourceMachineId` to `targetMachineId`
   * over the LAN `files` channel during an idle host switch.
   */
  async transferPaLineDirectory(
    workspaceId: string,
    sourceMachineId: MachineId,
    targetMachineId: MachineId
  ): Promise<{ transferredFiles: number }> {
    const paLineStore = this.options.paLineStore;
    if (!paLineStore) {
      throw new Error('PA_LINE_STORE_UNAVAILABLE:PA line store is not configured on this machine');
    }
    if (sourceMachineId === targetMachineId) {
      return { transferredFiles: 0 };
    }
    const resolveMember = async (machineId: MachineId) => {
      const hub = this.options
        .hubs()
        .find((candidate) => getLanHubWorkspaceId(candidate.id) === workspaceId);
      const workspace = this.options.workspace(workspaceId);
      if (!hub || !workspace) {
        throw new Error('remote_unreachable:no LAN reaches the PA host machine');
      }
      const machine = await workspace.readMachine(machineId);
      const endpoint = parseLanTerminalEndpoint(machine?.lanTerminal);
      if (!endpoint || !machineSupportsLanFiles(machine)) {
        throw new Error(
          `remote_unreachable:${machine?.name?.trim() || machineId} does not accept LAN files`
        );
      }
      return {
        endpoint,
        lanId: hub.id,
        key: deriveLanTerminalKey(hub.token),
        machineId,
      };
    };

    const tempDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'lody-pa-switch-'));
    try {
      let localFiles: Array<{ relativePath: string; sourcePath: string }>;
      if (sourceMachineId === this.options.machineId) {
        const listed = await paLineStore.listTransferableLineFiles(workspaceId);
        localFiles = listed.map((file) => ({
          relativePath: file.relativePath,
          sourcePath: file.absolutePath,
        }));
      } else {
        const sourceRemote = await resolveMember(sourceMachineId);
        const listed = await lanPaLineFileClient.list(sourceRemote);
        localFiles = [];
        for (const item of listed) {
          if (!isAllowedPaLineTransferPath(item.relativePath)) continue;
          const destPath = path.join(tempDir, item.relativePath);
          await fs.promises.mkdir(path.dirname(destPath), { recursive: true, mode: 0o700 });
          await lanPaLineFileClient.read({
            ...sourceRemote,
            path: item.relativePath,
            destinationPath: destPath,
          });
          localFiles.push({ relativePath: item.relativePath, sourcePath: destPath });
        }
      }

      let transferredFiles = 0;
      if (targetMachineId === this.options.machineId) {
        let importedPendingReactions = false;
        for (const file of localFiles) {
          const content = await fs.promises.readFile(file.sourcePath, 'utf8');
          await paLineStore.importLineFile(workspaceId, file.relativePath, content);
          if (file.relativePath === 'pending-reactions.json') {
            importedPendingReactions = true;
          }
          transferredFiles += 1;
        }
        if (!importedPendingReactions) {
          await paLineStore.writePendingReactions(workspaceId, { items: [], wakes: [] });
        }
      } else {
        const targetRemote = await resolveMember(targetMachineId);
        const filesToPush: Array<{
          relativePath: string;
          sourcePath: string;
          syntheticEmpty?: boolean;
        }> = [...localFiles];
        if (!localFiles.some((file) => file.relativePath === 'pending-reactions.json')) {
          const emptyReactionsPath = path.join(tempDir, '__empty_pending_reactions.json');
          await fs.promises.writeFile(
            emptyReactionsPath,
            `${JSON.stringify({ v: 1, items: [], wakes: [] })}\n`,
            { encoding: 'utf8', mode: 0o600 }
          );
          filesToPush.push({
            relativePath: 'pending-reactions.json',
            sourcePath: emptyReactionsPath,
            syntheticEmpty: true,
          });
        }
        for (const file of filesToPush) {
          try {
            await lanPaLineFileClient.put({
              ...targetRemote,
              path: file.relativePath,
              sourcePath: file.sourcePath,
            });
            if (!file.syntheticEmpty) {
              transferredFiles += 1;
            }
          } catch (error) {
            const message = error instanceof Error ? error.message : String(error);
            if (
              file.relativePath === 'pending-reactions.json' &&
              (message.includes('invalid_path') || message.includes('PA_PATH_OUTSIDE'))
            ) {
              const content = await fs.promises.readFile(file.sourcePath, 'utf8').catch(() => null);
              const parsed = content !== null ? parsePendingReactionsFileContent(content) : null;
              if (parsed && parsed.items.length === 0 && parsed.wakes.length === 0) {
                continue;
              }
              throw new Error(
                'PA_HOST_UPGRADE_REQUIRED:Target host CLI is too old to transfer pending Hebi8 reactions. Consume or remove pending reactions first, or upgrade the target host before switching.'
              );
            }
            throw error;
          }
        }
      }
      return { transferredFiles };
    } finally {
      await fs.promises.rm(tempDir, { recursive: true, force: true }).catch(() => undefined);
    }
  }

  private boardsOrThrow() {
    if (!this.options.boards) throw new Error('invalid_request:this machine keeps no Board files');
    return this.options.boards;
  }

  /**
   * The Board a member asks about and the machine that keeps its directory.
   * Only a member of the Board may ask: the session must be one this machine
   * has heard of, and carry the Board.
   */
  private async boardOf(
    workspaceId: string,
    scope: Pick<BoardFileScope, 'boardId' | 'sessionId'>
  ): Promise<{ board: BoardMeta; host: MachineId | undefined }> {
    const boards = this.boardsOrThrow();
    const lookup = this.options.localSessions(workspaceId);
    if (!lookup) throw new Error('remote_unreachable:this machine does not run that workspace');
    const session = await lookup(scope.sessionId as SessionId);
    if (session.type !== 'found' || session.meta.boardId !== scope.boardId)
      throw new Error('BOARD_NOT_MEMBER:that session is not a member of the Board');
    const board = await boards.readBoard(workspaceId, scope.boardId);
    if (!board) throw new Error('BOARD_NOT_FOUND:this machine knows no such Board');
    const coordinator = await lookup(board.coordinatorSessionId);
    return {
      board,
      host: boardFilesMachineId(board, coordinator.type === 'found' ? coordinator.meta : undefined),
    };
  }

  /** A Board directory this machine keeps, as a member may use it. */
  private async keptBoard(
    workspaceId: string,
    scope: Pick<BoardFileScope, 'boardId' | 'sessionId'>
  ) {
    const { host } = await this.boardOf(workspaceId, scope);
    if (host !== this.options.machineId)
      throw new Error('BOARD_FILES_ELSEWHERE:another machine keeps this Board directory');
    return this.boardsOrThrow().directory;
  }

  private async listKeptBoardFiles(workspaceId: string, scope: BoardFileScope) {
    const directory = await this.keptBoard(workspaceId, scope);
    return await directory.list(workspaceId, scope.boardId, scope.area);
  }

  private async putKeptBoardFile(
    workspaceId: string,
    file: BoardFileScope & { path: string },
    sourcePath: string
  ): Promise<BoardFileEntry> {
    const directory = await this.keptBoard(workspaceId, file);
    return await directory.put(workspaceId, file.boardId, file.area, file.path, sourcePath);
  }

  /** The member that keeps a Board directory, when it is another machine of a LAN. */
  private async boardRemote(workspaceId: string, host: MachineId | undefined) {
    const hub = this.options
      .hubs()
      .find((candidate) => getLanHubWorkspaceId(candidate.id) === workspaceId);
    const workspace = this.options.workspace(workspaceId);
    if (!host || !hub || !workspace)
      throw new Error(
        'remote_unreachable:another machine keeps the Board directory, and no LAN of this machine reaches it'
      );
    const machine = await workspace.readMachine(host);
    const endpoint = parseLanTerminalEndpoint(machine?.lanTerminal);
    if (!endpoint || !machineSupportsLanBoardFiles(machine))
      throw new Error(
        `unsupported:${machine?.name?.trim() || host} keeps no Board files for the other machines of ${hub.name}`
      );
    return {
      endpoint,
      lanId: hub.id,
      key: deriveLanTerminalKey(hub.token),
      machineId: host,
      client: this.boardsOrThrow().client ?? lanBoardFileClient,
    };
  }

  /** Lists an area of a Board directory, wherever it is kept. */
  async listBoardFiles(workspaceId: string, scope: BoardFileScope): Promise<BoardFileList> {
    const { host } = await this.boardOf(workspaceId, scope);
    if (host === this.options.machineId) return await this.listKeptBoardFiles(workspaceId, scope);
    const remote = await this.boardRemote(workspaceId, host);
    return await remote.client.list({ ...remote, scope });
  }

  /** Copies a file of a Board directory to `destinationPath`, which must not exist yet. */
  async readBoardFile(
    workspaceId: string,
    scope: BoardFileScope,
    filePath: string,
    destinationPath: string
  ): Promise<{ sizeBytes: number }> {
    const { host } = await this.boardOf(workspaceId, scope);
    if (host === this.options.machineId) {
      return await this.boardsOrThrow().directory.read(
        workspaceId,
        scope.boardId,
        scope.area,
        filePath,
        destinationPath
      );
    }
    const remote = await this.boardRemote(workspaceId, host);
    return await remote.client.read({ ...remote, scope, path: filePath, destinationPath });
  }

  /** Puts a file of this machine into a Board directory, wherever it is kept. */
  async putBoardFile(
    workspaceId: string,
    scope: BoardFileScope,
    filePath: string,
    sourcePath: string
  ): Promise<BoardFileEntry> {
    const { host } = await this.boardOf(workspaceId, scope);
    if (host === this.options.machineId)
      return await this.putKeptBoardFile(workspaceId, { ...scope, path: filePath }, sourcePath);
    const remote = await this.boardRemote(workspaceId, host);
    return await remote.client.put({ ...remote, scope, path: filePath, sourcePath });
  }

  /** Where the file of a `range` request is on this machine. */
  private async locate(workspaceId: string, file: LanFileRangeRequest): Promise<string> {
    if ('machinePath' in file) {
      if (!this.options.resolveMachinePath)
        throw new Error('invalid_request:this machine gives no file by its path');
      return await this.options.resolveMachinePath(workspaceId, file.machinePath);
    }
    if (file.boardId !== undefined) {
      // `files/…` or `memory/…`, relative to the Board directory.
      const [area, ...rest] = (file.path ?? '').split('/');
      const parsedArea = BoardFileAreaSchema.safeParse(area);
      if (!parsedArea.success)
        throw new Error('BOARD_PATH_OUTSIDE:the path leaves the Board directory');
      const directory = await this.keptBoard(workspaceId, {
        boardId: file.boardId,
        sessionId: file.sessionId,
      });
      return await directory.resolve(workspaceId, file.boardId, parsedArea.data, rest.join('/'));
    }
    if (file.fileId !== undefined) {
      return (await this.kept(workspaceId, file.sessionId, file.fileId)).path;
    }
    if (!this.options.resolvePath) {
      throw new Error('invalid_request:this machine gives no file by its path');
    }
    return await this.options.resolvePath(
      workspaceId,
      file.sessionId,
      file.path ?? '',
      file.rootId
    );
  }

  /**
   * Answers the desktop of this machine with part of a file, on the connection
   * it asked on: from this machine, or passed on from the member of a LAN that
   * has the file. The connection ends with the answer.
   */
  async range(message: LocalFileRangeRequest, to: Duplex): Promise<void> {
    const { workspaceId, machineId, ...request } = message;
    try {
      if (machineId === this.options.machineId) {
        await serveFileRange(to, request, await this.locate(workspaceId, request));
      } else {
        const hub = this.options
          .hubs()
          .find((candidate) => getLanHubWorkspaceId(candidate.id) === workspaceId);
        const workspace = this.options.workspace(workspaceId);
        if (!hub || !workspace) {
          throw new Error(
            'remote_unreachable:another machine has the file, and no LAN of this machine reaches it'
          );
        }
        const machine = await workspace.readMachine(machineId as MachineId);
        const endpoint = parseLanTerminalEndpoint(machine?.lanTerminal);
        const supported =
          'boardId' in request && request.boardId !== undefined
            ? machineSupportsLanBoardFiles(machine)
            : machineSupportsLanFileRanges(machine);
        if (!endpoint || !supported) {
          throw new Error(
            `unsupported:${machine?.name?.trim() || machineId} gives no part of a file to the other machines of ${hub.name}`
          );
        }
        await (this.options.relayRange ?? relayFileRangeFromLanMember)({
          endpoint,
          lanId: hub.id,
          key: deriveLanTerminalKey(hub.token),
          machineId,
          request,
          to,
        });
      }
      to.end();
    } catch (error) {
      const reason = formatErrorMessage(error);
      this.options.logger.debug(`[lan-files] no part of a file from ${machineId}: ${reason}`);
      if (error instanceof LanFileRangeAborted) {
        to.destroy();
        return;
      }
      to.end(
        `${JSON.stringify({
          type: 'error',
          code: /^([a-z][a-z0-9_]*):/.exec(reason)?.[1] ?? 'file_read_failed',
          message: reason,
        })}\n`
      );
    }
  }

  /** A file this machine keeps for a session, as a block of its history names it. */
  private async kept(
    workspaceId: string,
    sessionId: string,
    fileId: string
  ): Promise<LanFileToRead> {
    const lookup = this.options.localSessions(workspaceId);
    if (!lookup) throw new Error('remote_unreachable:this machine does not run that workspace');
    const session = await lookup(sessionId as SessionId);
    if (session.type === 'deleted') throw new Error(`session_deleted:${sessionId}`);
    if (session.type === 'missing') throw new Error(`session_not_found:${sessionId}`);
    let filePath: string;
    try {
      filePath = (this.options.keptPath ?? getSessionFileBlobPath)({
        workspaceId,
        sessionId,
        fileId,
      });
    } catch {
      throw new Error('invalid_request:that is not the name of a file');
    }
    const stat = await fs.promises.stat(filePath).catch(() => null);
    if (!stat?.isFile()) throw new Error(`file_not_found:this machine does not keep ${fileId}`);
    return { path: filePath, sizeBytes: stat.size };
  }

  /**
   * Writes the bytes of a file block to where the desktop asked: from this
   * machine's own store, or from the member of a LAN that keeps the file.
   */
  async read(message: SessionFileReadLocalRequest): Promise<SessionFileReadLocalResponse> {
    const answer = (
      response: Omit<SessionFileReadLocalResponse, 'type' | 'sessionId' | 'workspaceId'>
    ): SessionFileReadLocalResponse => ({
      type: 'session/file-read-local_response',
      sessionId: message.sessionId,
      workspaceId: message.workspaceId,
      ...response,
    });
    const refused = (error: unknown, prefix = '') => {
      const reason = formatErrorMessage(error);
      return answer({
        success: false,
        error: /^([a-z][a-z0-9_]*):/.exec(reason)?.[1] ?? 'file_read_failed',
        message: `${prefix}${reason}`,
      });
    };
    const { workspaceId, targetMachineId } = message;
    if (!targetMachineId || targetMachineId === this.options.machineId) {
      try {
        const file = await this.kept(workspaceId, message.sessionId, message.fileId);
        await copyChecked(file, message);
        return answer({ success: true });
      } catch (error) {
        return refused(error);
      }
    }

    const hub = this.options
      .hubs()
      .find((candidate) => getLanHubWorkspaceId(candidate.id) === workspaceId);
    const workspace = this.options.workspace(workspaceId);
    if (!hub || !workspace) {
      return answer({
        success: false,
        error: 'remote_unreachable',
        message: 'Another machine keeps the file, and no LAN of this machine reaches it',
      });
    }
    const machine = await workspace.readMachine(targetMachineId);
    const name = machine?.name?.trim() || targetMachineId;
    const endpoint = parseLanTerminalEndpoint(machine?.lanTerminal);
    if (!endpoint || !machineSupportsLanFiles(machine)) {
      return answer({
        success: false,
        error: 'remote_unreachable',
        message: `${name} gives no files to the other machines of ${hub.name}. Update it, and check that its terminals are open to them.`,
      });
    }
    try {
      await (this.options.fetchFile ?? fetchFileFromLanMember)({
        endpoint,
        lanId: hub.id,
        key: deriveLanTerminalKey(hub.token),
        machineId: targetMachineId,
        sessionId: message.sessionId,
        fileId: message.fileId,
        sizeBytes: message.sizeBytes,
        sha256: message.sha256,
        destinationPath: message.destinationPath,
      });
      return answer({ success: true });
    } catch (error) {
      this.options.logger.debug(
        `[lan-files] ${name} did not give ${message.fileId}: ${formatErrorMessage(error)}`
      );
      return refused(error, `${name}: `);
    }
  }

  /**
   * Whether this machine takes a file for a session. The files of the first
   * message of a conversation arrive before the conversation does, so a
   * session nobody has heard of is taken for one about to be created here.
   */
  private async admit(workspaceId: string, sessionId: SessionId): Promise<LanFileWorkspace> {
    const workspace = this.options.workspace(workspaceId);
    if (!workspace) throw new Error('remote_unreachable:this machine does not run that LAN yet');
    const lookup = await workspace.lookupSession(sessionId);
    if (lookup.type === 'deleted') throw new Error(`session_deleted:${sessionId}`);
    if (lookup.type === 'found') {
      if (lookup.meta.isArchived) throw new Error(`session_archived:${sessionId}`);
      const owner: unknown = lookup.meta.machineId;
      if (typeof owner === 'string' && owner !== '' && owner !== this.options.machineId) {
        throw new Error(`session_machine_mismatch:${sessionId}:${owner}`);
      }
    }
    return workspace;
  }

  private async store(workspaceId: string, file: ReceivedLanFile): Promise<SessionFilePayload> {
    const sessionId = file.sessionId as SessionId;
    // Asked again: the session may have been archived while the file travelled.
    const workspace = await this.admit(workspaceId, sessionId);
    const responses = await workspace.storeLocally({
      type: 'session/file-send-local',
      machineId: this.options.machineId,
      sessionId,
      workspaceId: workspaceId as WorkspaceId,
      paths: [file.path],
    });
    const response = responses.find(
      (candidate): candidate is SessionFileSendLocalResponse =>
        candidate.type === 'session/file-send-local_response'
    );
    const stored = response?.success ? response.files?.[0] : undefined;
    if (!stored) {
      const code = response?.error ?? 'local_handoff_failed';
      throw new Error(`${code}:${response?.message ?? 'the file was not stored'}`);
    }
    return stored;
  }

  /** Takes the files of a message to the member that runs its session. */
  async send(
    message: SessionFileSendLocalRequest & { targetMachineId: MachineId }
  ): Promise<SessionFileSendLocalResponse> {
    const answer = (
      response: Omit<SessionFileSendLocalResponse, 'type' | 'sessionId' | 'workspaceId'>
    ): SessionFileSendLocalResponse => ({
      type: 'session/file-send-local_response',
      sessionId: message.sessionId,
      ...(message.workspaceId ? { workspaceId: message.workspaceId } : {}),
      ...response,
    });
    const { workspaceId } = message;
    const hub = workspaceId
      ? this.options.hubs().find((candidate) => getLanHubWorkspaceId(candidate.id) === workspaceId)
      : undefined;
    const workspace = workspaceId ? this.options.workspace(workspaceId) : null;
    if (!hub || !workspace) {
      return answer({
        success: false,
        error: 'remote_unreachable',
        message: 'The session runs on another machine, and no LAN of this machine reaches it',
      });
    }
    const machine = await workspace.readMachine(message.targetMachineId);
    const name = machine?.name?.trim() || message.targetMachineId;
    const endpoint = parseLanTerminalEndpoint(machine?.lanTerminal);
    if (!endpoint || !machineSupportsLanFiles(machine)) {
      return answer({
        success: false,
        error: 'remote_unreachable',
        message: `${name} takes no files from the other machines of ${hub.name}. Update it, and check that its terminals are open to them.`,
      });
    }
    try {
      const files = await (this.options.sendFiles ?? sendFilesToLanMember)({
        endpoint,
        lanId: hub.id,
        key: deriveLanTerminalKey(hub.token),
        machineId: message.targetMachineId,
        sessionId: message.sessionId,
        files: message.paths.map((filePath) => ({
          path: filePath,
          fileName: path.basename(filePath),
        })),
      });
      return answer({ success: true, files });
    } catch (error) {
      const reason = formatErrorMessage(error);
      this.options.logger.debug(`[lan-files] ${name} did not take the files: ${reason}`);
      return answer({
        success: false,
        error: /^([a-z][a-z0-9_]*):/.exec(reason)?.[1] ?? 'local_handoff_failed',
        message: `${name} did not take the files: ${reason}`,
      });
    }
  }
}

/** Copies a kept file where it was asked for, if it is the one the block names. */
async function copyChecked(
  file: LanFileToRead,
  wanted: { sizeBytes: number; sha256: string; destinationPath: string }
): Promise<void> {
  if (file.sizeBytes !== wanted.sizeBytes) {
    throw new Error('invalid_file:this machine keeps another file under that name');
  }
  const handle = await fs.promises.open(wanted.destinationPath, 'wx', 0o600);
  let complete = false;
  try {
    const hash = crypto.createHash('sha256');
    for await (const chunk of fs.createReadStream(file.path, { end: file.sizeBytes - 1 })) {
      hash.update(chunk as Buffer);
      await handle.write(chunk as Buffer);
    }
    if (hash.digest('hex') !== wanted.sha256.toLowerCase()) {
      throw new Error('invalid_file:this machine keeps another file under that name');
    }
    complete = true;
  } finally {
    await handle.close();
    if (!complete) await fs.promises.rm(wanted.destinationPath, { force: true });
  }
}
