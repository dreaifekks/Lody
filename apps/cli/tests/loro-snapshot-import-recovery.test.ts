import fs from 'node:fs/promises';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { LoroDoc } from 'loro-crdt';
import {
  InMemoryRemoteCursorStore,
  type JsonObject,
  type RemoteCursor,
} from '@loro-dev/streams-crdt';
import { createLoroDocAdapter, StreamsCrdt } from '@loro-dev/streams-crdt/loro';
import { SqliteRepoStore } from 'loro-repo/storage/sqlite';

const createdDirs = new Set<string>();
const openStores = new Set<SqliteRepoStore>();

afterEach(async () => {
  for (const store of openStores) {
    store.close();
  }
  openStores.clear();

  await Promise.all(
    Array.from(createdDirs).map(async (dir) => {
      await fs.rm(dir, { recursive: true, force: true });
    })
  );
  createdDirs.clear();
});

/**
 * Generates two valid FastSnapshots (`r1Snap` subset of `r2Snap`) whose internal
 * Loro ChangeStore SSTable block boundaries differ for shared peers because each
 * replica persisted snapshots at different points during alternating two-peer writes.
 *
 * Without incremental-delta snapshot import, `LoroDoc.fromSnapshot(r1Snap).import(r2Snap)`
 * panics inside `loro-crdt` WASM (`change_store.rs: counter should be continuous`)
 * and poisons the single-threaded WASM mutex.
 */
function createMismatchedSnapshotPair(): {
  r1Snap: Uint8Array;
  r2Snap: Uint8Array;
  r1Version: Record<string, number>;
  r2Version: Record<string, number>;
  r2Json: unknown;
} {
  const peerA = new LoroDoc();
  peerA.setPeerId('1');
  const peerB = new LoroDoc();
  peerB.setPeerId('2');

  const updates: Uint8Array[] = [];
  try {
    for (let round = 0; round < 6; round++) {
      const beforeA = peerA.oplogVersion();
      try {
        const textA = peerA.getText('t');
        for (let i = 0; i < 50; i++) textA.insert(textA.length, `a${round}_${i};`);
        peerA.commit();
        const updateA = peerA.export({ mode: 'update', from: beforeA });
        updates.push(updateA);
        peerB.import(updateA);
      } finally {
        beforeA.free();
      }

      const beforeB = peerB.oplogVersion();
      try {
        const textB = peerB.getText('t');
        for (let i = 0; i < 50; i++) textB.insert(textB.length, `b${round}_${i};`);
        peerB.commit();
        const updateB = peerB.export({ mode: 'update', from: beforeB });
        updates.push(updateB);
        peerA.import(updateB);
      } finally {
        beforeB.free();
      }
    }

    let r1 = new LoroDoc();
    let r2 = new LoroDoc();
    try {
      for (let i = 0; i < 6; i++) {
        r1.import(updates[i]!);
        if (i === 0 || i === 3 || i === 5) {
          const snap = r1.export({ mode: 'snapshot' });
          r1.free();
          r1 = LoroDoc.fromSnapshot(snap);
        }
      }
      const r1Snap = r1.export({ mode: 'snapshot' });
      const r1Version = Object.fromEntries(r1.oplogVersion().toJSON());

      for (let i = 0; i < updates.length; i++) {
        r2.import(updates[i]!);
        if (i === 1 || i === 4 || i === 8 || i === 11) {
          const snap = r2.export({ mode: 'snapshot' });
          r2.free();
          r2 = LoroDoc.fromSnapshot(snap);
        }
      }
      const r2Snap = r2.export({ mode: 'snapshot' });
      const r2Version = Object.fromEntries(r2.oplogVersion().toJSON());
      const r2Json = r2.toJSON();

      return { r1Snap, r2Snap, r1Version, r2Version, r2Json };
    } finally {
      r1.free();
      r2.free();
    }
  } finally {
    peerA.free();
    peerB.free();
  }
}

function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
}

function decodeLengthPrefixedFrames(body: Uint8Array): Uint8Array[] {
  const frames: Uint8Array[] = [];
  const view = new DataView(body.buffer, body.byteOffset, body.byteLength);
  let offset = 0;
  while (offset < body.byteLength) {
    const length = view.getUint32(offset, false);
    offset += 4;
    frames.push(body.slice(offset, offset + length));
    offset += length;
  }
  return frames;
}

function versionRecord(doc: LoroDoc): Record<string, number> {
  const vv = doc.oplogVersion();
  try {
    return Object.fromEntries(vv.toJSON());
  } finally {
    vv.free();
  }
}

describe('Loro FastSnapshot import onto non-empty docs', () => {
  it('applies mismatched FastSnapshots via createLoroDocAdapter without WASM panic or mutex lockup', () => {
    const { r1Snap, r2Snap, r2Version, r2Json } = createMismatchedSnapshotPair();

    // Case 1: strict subset local doc merges remote superset snapshot with mismatched SSTable blocks
    const subsetDoc = LoroDoc.fromSnapshot(r1Snap);
    try {
      const adapter = createLoroDocAdapter(subsetDoc);
      const outcome = adapter.applySnapshot(r2Snap);

      expect(outcome).toEqual({ version: r2Version, complete: true });
      // Commit afterwards proves the single-threaded WASM mutex was not poisoned
      subsetDoc.setPeerId('10');
      subsetDoc.getMap('probe').set('ok', true);
      subsetDoc.commit();
      expect(subsetDoc.toJSON()).toEqual({ ...(r2Json as object), probe: { ok: true } });
    } finally {
      subsetDoc.free();
    }

    // Case 2: bidirectional divergence (local unuploaded peer 3 + remote superset snapshot)
    const divergedDoc = LoroDoc.fromSnapshot(r1Snap);
    try {
      divergedDoc.setPeerId('3');
      divergedDoc.getMap('local').set('unsent', 'keep-local');
      divergedDoc.commit();

      const adapter = createLoroDocAdapter(divergedDoc);
      const outcome = adapter.applySnapshot(r2Snap);

      // Remote version accounting must reflect the snapshot, not include unuploaded local peer 3
      expect(outcome).toEqual({ version: r2Version, complete: true });
      expect(divergedDoc.toJSON()).toEqual({
        ...(r2Json as object),
        local: { unsent: 'keep-local' },
      });
      expect(versionRecord(divergedDoc)).toEqual({ ...r2Version, '3': 1 });

      // Subsequent local commit succeeds
      divergedDoc.getMap('local').set('after', 'healthy');
      divergedDoc.commit();
      expect(divergedDoc.getMap('local').get('after')).toBe('healthy');
    } finally {
      divergedDoc.free();
    }
  });

  it('recovers end-to-end from 410 Gone via StreamsCrdt.sync() and preserves unuploaded local edits', async () => {
    const { r1Snap, r2Snap, r1Version, r2Version, r2Json } = createMismatchedSnapshotPair();
    const streamUrl = 'https://streams.example.invalid/ds/lody/ws:s:mismatched';
    const staleOffset = '00000000000000000500';
    const snapshotOffset = '00000000000000010000';
    let currentTail = 10_000;
    let goneResponses = 0;
    let bootstrapRequests = 0;
    const postedBodies: Uint8Array[] = [];

    const mockFetch: typeof fetch = async (input, init) => {
      const url = new URL(input instanceof Request ? input.url : String(input));
      const method = (
        init?.method ?? (input instanceof Request ? input.method : 'GET')
      ).toUpperCase();

      if (method === 'POST') {
        const rawBody =
          init?.body instanceof Uint8Array
            ? init.body
            : init?.body instanceof ArrayBuffer
              ? new Uint8Array(init.body)
              : new Uint8Array(await new Response(init?.body).arrayBuffer());
        postedBodies.push(rawBody);
        currentTail += rawBody.byteLength;
        const headers = new Headers(init?.headers);
        return new Response(null, {
          status: 200,
          headers: {
            'Producer-Epoch': headers.get('Producer-Epoch') ?? '0',
            'Producer-Seq': headers.get('Producer-Seq') ?? '0',
            'Stream-Next-Offset': String(currentTail).padStart(20, '0'),
            'Stream-Up-To-Date': 'true',
          },
        });
      }

      if (url.pathname.endsWith('/bootstrap')) {
        bootstrapRequests += 1;
        return new Response(
          new Blob([
            '--snap\r\nContent-Type: application/octet-stream\r\n\r\n',
            toArrayBuffer(r2Snap),
            '\r\n--snap--\r\n',
          ]),
          {
            status: 200,
            headers: {
              'Content-Type': 'multipart/mixed; boundary=snap',
              'Stream-Snapshot-Offset': snapshotOffset,
              'Stream-Next-Offset': String(currentTail).padStart(20, '0'),
              'Stream-Up-To-Date': 'true',
            },
          }
        );
      }

      const requestedOffset = url.searchParams.get('offset');
      if (requestedOffset === staleOffset) {
        goneResponses += 1;
        return new Response('offset is outside the readable retained range', {
          status: 410,
          headers: {
            'Stream-Earliest-Offset': snapshotOffset,
          },
        });
      }

      return new Response(null, {
        status: 200,
        headers: {
          'Content-Type': 'application/octet-stream',
          'Stream-Next-Offset': String(currentTail).padStart(20, '0'),
          'Stream-Up-To-Date': 'true',
        },
      });
    };

    const doc = LoroDoc.fromSnapshot(r1Snap);
    doc.setPeerId('3');
    doc.getMap('local').set('unsent', 'survives-410-recovery');
    doc.commit();

    const cursorStore = new InMemoryRemoteCursorStore<JsonObject>();
    const staleCursor: RemoteCursor<JsonObject> = {
      streamUrl,
      nextOffset: staleOffset,
      serverLowerBoundVersion: r1Version,
      updatedAtMs: 1_000,
    };
    await cursorStore.save(staleCursor);

    const transport = new StreamsCrdt({
      streamUrl,
      adapter: createLoroDocAdapter(doc),
      remoteCursorStore: cursorStore,
      fetch: mockFetch,
    });

    try {
      const result = await transport.sync();
      expect(result.ok).toBe(true);
      expect(goneResponses).toBe(1);
      // 1st bootstrap probes remote into isolated doc; 2nd bootstrap merges into live doc
      expect(bootstrapRequests).toBeGreaterThanOrEqual(2);

      // Live doc merged remote superset and preserved unuploaded local write
      expect(doc.toJSON()).toEqual({
        ...(r2Json as object),
        local: { unsent: 'survives-410-recovery' },
      });
      expect(versionRecord(doc)).toEqual({ ...r2Version, '3': 1 });

      // WASM mutex remains healthy after recovery
      doc.getMap('local').set('postRecovery', 'ok');
      doc.commit();
      expect(doc.getMap('local').get('postRecovery')).toBe('ok');

      // Local-only write was uploaded to the server during 410 recovery
      expect(postedBodies.length).toBeGreaterThan(0);
      const serverReplica = LoroDoc.fromSnapshot(r2Snap);
      try {
        for (const body of postedBodies) {
          for (const frame of decodeLengthPrefixedFrames(body)) {
            serverReplica.import(frame);
          }
        }
        expect(serverReplica.toJSON()).toEqual({
          ...(r2Json as object),
          local: { unsent: 'survives-410-recovery' },
        });
        expect(versionRecord(serverReplica)).toEqual({ ...r2Version, '3': 1 });
      } finally {
        serverReplica.free();
      }

      const savedCursor = await cursorStore.load(streamUrl);
      expect(savedCursor).not.toBeNull();
      expect(Number(savedCursor!.nextOffset)).toBeGreaterThan(Number(snapshotOffset));
    } finally {
      await transport.close();
      doc.free();
    }
  });

  it('covers empty doc first snapshot, shallow snapshot, idempotent re-apply, and update fallback', async () => {
    const { r2Snap, r2Version, r2Json } = createMismatchedSnapshotPair();

    // 1. Empty doc fast path with full snapshot + idempotent re-application (empty delta)
    const doc = new LoroDoc();
    try {
      const adapter = createLoroDocAdapter(doc);
      const first = await adapter.applySnapshot(r2Snap);
      expect(first).toEqual({ version: r2Version, complete: true });
      expect(doc.toJSON()).toEqual(r2Json);

      let subscriptionCalls = 0;
      const unsubscribe = doc.subscribe(() => {
        subscriptionCalls += 1;
      });
      const second = await adapter.applySnapshot(r2Snap);
      unsubscribe();

      expect(second).toEqual({ version: r2Version, complete: true });
      expect(subscriptionCalls).toBe(0);
      expect(doc.toJSON()).toEqual(r2Json);

      // 2. Non-empty doc applying a plain update blob falls back cleanly (no fromSnapshot error)
      const peer = LoroDoc.fromSnapshot(r2Snap);
      try {
        const before = peer.oplogVersion();
        peer.setPeerId('7');
        peer.getMap('extra').set('viaUpdate', true);
        peer.commit();
        const updateBlob = peer.export({ mode: 'update', from: before });
        before.free();

        const updateOutcome = await adapter.applySnapshot(updateBlob);
        expect(updateOutcome).toMatchObject({ complete: true });
        expect(doc.getMap('extra').get('viaUpdate')).toBe(true);
      } finally {
        peer.free();
      }

      doc.setPeerId('8');
      doc.getMap('extra').set('commitOk', true);
      doc.commit();
      expect(doc.getMap('extra').get('commitOk')).toBe(true);
    } finally {
      doc.free();
    }

    // 3. Empty doc importing a shallow snapshot keeps the direct fast path working
    const source = LoroDoc.fromSnapshot(r2Snap);
    const shallowTarget = new LoroDoc();
    try {
      const shallowBytes = source.export({
        mode: 'shallow-snapshot',
        frontiers: source.oplogFrontiers(),
      });
      const adapter = createLoroDocAdapter(shallowTarget);
      const outcome = await adapter.applySnapshot(shallowBytes);
      expect(outcome).toMatchObject({ complete: true });
      expect(shallowTarget.isShallow()).toBe(true);
      expect(shallowTarget.toJSON()).toEqual(r2Json);
    } finally {
      source.free();
      shallowTarget.free();
    }
  });

  it.each(['esm', 'cjs'] as const)(
    'merges mismatched FastSnapshots across %s SqliteRepoStore instances without WASM panic',
    async (entry) => {
      const StoreCtor: typeof SqliteRepoStore =
        entry === 'esm'
          ? SqliteRepoStore
          : (
              createRequire(import.meta.url)('loro-repo/storage/sqlite') as {
                SqliteRepoStore: typeof SqliteRepoStore;
              }
            ).SqliteRepoStore;

      const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), `lody-snap-merge-${entry}-`));
      createdDirs.add(tempDir);
      const dbPath = path.join(tempDir, 'repo.sqlite3');

      const { r1Snap, r2Snap, r2Version, r2Json } = createMismatchedSnapshotPair();

      // Add distinct local edits to both sides so we verify lossless bidirectional merge
      const leftDoc = LoroDoc.fromSnapshot(r1Snap);
      leftDoc.setPeerId('4');
      leftDoc.getMap('side').set('left', 'from-process-A');
      leftDoc.commit();
      const leftSnap = leftDoc.export({ mode: 'snapshot' });
      leftDoc.free();

      const rightDoc = LoroDoc.fromSnapshot(r2Snap);
      rightDoc.setPeerId('5');
      rightDoc.getMap('side').set('right', 'from-process-B');
      rightDoc.commit();
      const rightSnap = rightDoc.export({ mode: 'snapshot' });
      rightDoc.free();

      const storeA = new StoreCtor({ path: dbPath });
      const storeB = new StoreCtor({ path: dbPath });
      const storeC = new StoreCtor({ path: dbPath });
      openStores.add(storeA);
      openStores.add(storeB);
      openStores.add(storeC);

      // Process A writes base snapshot; Process B has no cached digest so saveDocSnapshotBody merges
      await storeA.storage.save({
        type: 'doc-snapshot',
        docId: 'session-mismatched',
        snapshot: leftSnap,
      });
      await storeB.storage.save({
        type: 'doc-snapshot',
        docId: 'session-mismatched',
        snapshot: rightSnap,
      });

      const loaded = await storeC.storage.loadDoc('session-mismatched');
      expect(loaded).toBeDefined();
      try {
        expect(loaded!.toJSON()).toEqual({
          ...(r2Json as object),
          side: { left: 'from-process-A', right: 'from-process-B' },
        });
        expect(versionRecord(loaded!)).toEqual({ ...r2Version, '4': 1, '5': 1 });

        // WASM mutex remains healthy after cross-instance merge
        loaded!.setPeerId('6');
        loaded!.getMap('side').set('postLoad', 'ok');
        loaded!.commit();
        expect(loaded!.getMap('side').get('postLoad')).toBe('ok');
      } finally {
        loaded?.free();
      }

      // Non-snapshot update payload still merges cleanly, and corrupt bytes still surface merge errors
      const extraPeer = LoroDoc.fromSnapshot(rightSnap);
      const beforeExtra = extraPeer.oplogVersion();
      extraPeer.setPeerId('9');
      extraPeer.getMap('side').set('viaUpdate', 'ok');
      extraPeer.commit();
      const extraUpdate = extraPeer.export({ mode: 'update', from: beforeExtra });
      beforeExtra.free();
      extraPeer.free();

      await storeA.storage.save({
        type: 'doc-snapshot',
        docId: 'session-mismatched',
        snapshot: extraUpdate,
      });
      const reloaded = await storeC.storage.loadDoc('session-mismatched');
      expect(reloaded?.getMap('side').get('viaUpdate')).toBe('ok');
      reloaded?.free();

      await expect(
        storeB.storage.save({
          type: 'doc-snapshot',
          docId: 'session-mismatched',
          snapshot: new Uint8Array([1, 2, 3, 4]),
        })
      ).rejects.toThrow(/Failed to merge doc-snapshot/);
    }
  );
});
