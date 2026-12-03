import {
  getShortcutResourceStreamId,
  getWorkspaceShortcutIndexStreamId,
  type ShortcutResource,
  type WorkspaceShortcutResource,
} from './access';
import { PromptShortcutCatalog } from './catalog';
import type { PromptShortcutRuntime, ShortcutPublicationPort } from './runtime';
import type { ShortcutStreamGrant, ShortcutSyncLease } from './sync';

/**
 * Shortcuts shared through a Streams gateway whose members are all one user,
 * as the members of a LAN are. Whoever reaches the gateway may read and write
 * the workspace's shortcut index and body rooms directly.
 */

const RETRY_MS = 30_000;

/** The gateway's credential is fixed; it never expires. */
export function getSingleUserShortcutGrant(
  gateway: { gatewayBaseUrl: string; token: string },
  resource: ShortcutResource
): ShortcutStreamGrant {
  return {
    token: gateway.token,
    gatewayBaseUrl: gateway.gatewayBaseUrl,
    expiresIn: Number.POSITIVE_INFINITY,
    streamId: getShortcutResourceStreamId(resource),
  };
}

export function createSingleUserShortcutPublication(
  sync: Pick<ShortcutPublicationPort, 'acquire' | 'dispose'>
): ShortcutPublicationPort {
  return {
    acquire: (resource, write) => sync.acquire(resource, write),
    dispose: () => sync.dispose(),
  };
}

/**
 * Re-publishes acknowledged local shortcuts the workspace index has never seen
 * (for example, shortcuts saved offline before the gateway carried shortcuts or
 * after a hub backup restore), and re-uploads bodies the hub may have lost.
 * Retries opening the workspace index while the gateway is unreachable.
 */
export class SingleUserShortcutDirectory {
  private opening: Promise<void> | null = null;
  private close: (() => Promise<void>) | null = null;
  private retryTimer: ReturnType<typeof setTimeout> | undefined;
  private disposed = false;

  constructor(
    private readonly runtime: PromptShortcutRuntime,
    private readonly acquire: (
      resource: WorkspaceShortcutResource,
      write: boolean
    ) => Promise<ShortcutSyncLease>
  ) {}

  /** Opens the index room; a room that failed to open is tried again. */
  start(): Promise<void> {
    if (this.disposed || this.close) return Promise.resolve();
    clearTimeout(this.retryTimer);
    this.opening ??= this.open()
      .catch(() => {
        if (!this.disposed) this.retryTimer = setTimeout(() => void this.start(), RETRY_MS);
      })
      .finally(() => {
        this.opening = null;
      });
    return this.opening;
  }

  private async open() {
    const workspaceId = this.runtime.workspaceId;
    const id = getWorkspaceShortcutIndexStreamId(workspaceId);
    const sync = await this.acquire({ kind: 'workspace-index', workspaceId }, true);
    const lease = await this.runtime.store.repo
      .acquireFlockDoc(id)
      .catch(async (error: unknown) => {
        await sync.release();
        throw error;
      });
    let unsubscribe: (() => void) | undefined;
    const close = async () => {
      unsubscribe?.();
      await sync.release();
      await lease.release();
    };
    try {
      await sync.sync();
      await sync.join();
      if (this.disposed) throw new Error('Shortcut directory disposed');
      // A failed publication is tried again with the next change of the index.
      unsubscribe = lease.flock.subscribe(() => void this.publish(lease.flock).catch(() => {}));
      this.close = close;
    } catch (error) {
      await close();
      throw error;
    }
    await this.runtime.start();
    await this.publish(lease.flock, true);
  }

  /** `opened`: the room has just opened, and the hub may have lost bodies or
   * missed publications while it was away. */
  private async publish(flock: PromptShortcutCatalog['flock'], opened = false) {
    if (this.disposed) return;
    const { runtime } = this;
    const catalog = new PromptShortcutCatalog(flock);
    const entries = catalog.list();
    const known = new Set<string>([...entries.map((entry) => entry.id), ...catalog.deletedIds()]);
    const records = runtime.store.list().filter((record) => !record.deleted && !record.operation);
    const unpublished = records.filter((record) => !known.has(record.entry.id));
    // The index can come back from this machine's own copy while the hub lost
    // the body it points to; uploading a body the hub holds sends nothing new.
    const listed = new Set(entries.map((entry) => entry.bodyDocId));
    const bodies = opened
      ? records.flatMap((record) =>
          record.published && listed.has(record.published.bodyDocId)
            ? [record.published.bodyDocId]
            : []
        )
      : [];
    for (const bodyDocId of bodies) {
      if (this.disposed) return;
      const body = await this.acquire(
        { kind: 'workspace-body', workspaceId: runtime.workspaceId, bodyDocId },
        true
      );
      try {
        await body.sync();
      } finally {
        await body.release();
      }
    }
    if (this.disposed) return;
    for (const record of unpublished) await runtime.store.republish(record.entry.id);
    if (opened || unpublished.length > 0) await runtime.flush();
  }

  async dispose() {
    this.disposed = true;
    clearTimeout(this.retryTimer);
    await this.opening;
    await this.close?.();
    this.close = null;
  }
}
