import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MachineId, MachineMeta } from '@lody/shared';
import { getLanHubWorkspaceId } from '@lody/shared/lan-hub';
import { LanFileHandoff } from './lan/lan-file-handoff';
import { lanPaLineFileClient } from './lan/lan-files';
import {
  PA_LINE_MAX_PINS,
  PaLineStore,
  isAllowedPaLineTransferPath,
  serializePaLineTreeNodes,
} from './pa-line-store';

describe('PaLineStore', () => {
  let tmpDir: string;
  let store: PaLineStore;
  const ws = 'ws_hebi8_test';

  beforeEach(async () => {
    tmpDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'lody-pa-line-test-'));
    store = new PaLineStore(() => tmpDir);
  });

  afterEach(async () => {
    await fs.promises.rm(tmpDir, { recursive: true, force: true });
  });

  const appendDummySegment = (index: number) =>
    store.appendSegment(ws, {
      title: `Segment ${index}`,
      tags: [`t${index}`],
      coversFrom: `2026-12-0${Math.min(9, index)}T08:00:00.000Z`,
      coversTo: `2026-12-0${Math.min(9, index)}T09:00:00.000Z`,
      summary: `Summary for segment ${index}`,
      summaryQuality: 'written',
      outcome: 'rolled',
      turnRange: {
        startTurnId: `u_${index}_1`,
        endTurnId: `a_${index}_2`,
        turnCount: 2,
      },
    });

  it('automatically folds oldest 5 unpinned segments into fld_ when reaching 8 unmerged L0 segments', async () => {
    const segIds: string[] = [];
    for (let i = 1; i <= 7; i++) {
      const seg = await appendDummySegment(i);
      segIds.push(seg.meta.id);
    }
    await store.setPinned(ws, segIds[1]!, true);
    expect(await store.autoFoldIfNeeded(ws)).toEqual([]);

    const seg8 = await appendDummySegment(8);
    segIds.push(seg8.meta.id);
    expect(await store.autoFoldIfNeeded(ws)).toEqual([]);

    const seg9 = await appendDummySegment(9);
    segIds.push(seg9.meta.id);

    const folds = await store.autoFoldIfNeeded(ws);
    expect(folds).toHaveLength(1);
    const fold = folds[0]!;
    expect(fold.meta.id).toMatch(/^fld_[0-9a-f]{8}$/);
    expect(fold.meta.level).toBe(1);
    expect(fold.meta.covers).toEqual([segIds[0], segIds[2], segIds[3], segIds[4], segIds[5]]);
    expect(fold.meta.covers).not.toContain(segIds[1]!);

    const tree = await store.readTree(ws);
    const serialized = serializePaLineTreeNodes(tree);
    expect(serialized.some((node) => node.id === fold.meta.id && node.kind === 'fold')).toBe(true);
    expect(tree.pins).toEqual([segIds[1]!]);
  });

  it('honors a new pin during summarization and keeps the selected children on a failed model call', async () => {
    const ids: string[] = [];
    for (let i = 1; i <= 8; i++) ids.push((await appendDummySegment(i)).meta.id);
    const pinned = ids[0];
    if (!pinned) throw new Error('Empty fixture');
    const stale = await store.autoFoldIfNeeded(ws, async () => {
      await store.setPinned(ws, pinned, true);
      return { title: 'Obsolete', summary: 'Includes the new pin', summaryQuality: 'written' };
    });
    expect(stale).toEqual([]);
    await appendDummySegment(9);
    const folds = await store.autoFoldIfNeeded(ws, async () => {
      throw new Error('Agent unavailable');
    });
    expect(folds).toMatchObject([
      { meta: { summaryQuality: 'fallback', covers: ids.slice(1, 6) } },
    ]);
    expect(folds[0]?.summary).toContain('Summary for segment 2');
    expect((await store.readTree(ws)).pins).toEqual([pinned]);
  });

  it('enforces maximum 8 pins limit', async () => {
    const segIds: string[] = [];
    for (let i = 1; i <= PA_LINE_MAX_PINS + 1; i++) {
      const seg = await appendDummySegment(i);
      segIds.push(seg.meta.id);
    }
    for (let i = 0; i < PA_LINE_MAX_PINS; i++) {
      await store.setPinned(ws, segIds[i]!, true);
    }
    await expect(store.setPinned(ws, segIds[PA_LINE_MAX_PINS]!, true)).rejects.toThrow(
      /PA_LINE_PIN_LIMIT/
    );
  });

  it('persists monotonic watermark state, unread queue, and validates LAN transfer paths', async () => {
    const s1 = await store.writeState(ws, {
      lastDeliveredWatermarkMs: 1_700_000_000_000,
      activeSegmentAfterTurnId: 'turn-10',
    });
    expect(s1.lastDeliveredWatermarkMs).toBe(1_700_000_000_000);
    expect(s1.activeSegmentAfterTurnId).toBe('turn-10');

    const s2 = await store.writeState(ws, { lastDeliveredWatermarkMs: 1_600_000_000_000 });
    expect(s2.lastDeliveredWatermarkMs).toBe(1_700_000_000_000);

    const seg = await appendDummySegment(1);
    const transferable = await store.listTransferableLineFiles(ws);
    expect(transferable.map((f) => f.relativePath)).toEqual(
      expect.arrayContaining(['state.json', `nodes/${seg.meta.id}.json`, `nodes/${seg.meta.id}.md`])
    );

    expect(isAllowedPaLineTransferPath('state.json')).toBe(true);
    expect(isAllowedPaLineTransferPath('pins.json')).toBe(true);
    expect(isAllowedPaLineTransferPath(`nodes/${seg.meta.id}.json`)).toBe(true);
    expect(isAllowedPaLineTransferPath('../secrets.json')).toBe(false);
    expect(isAllowedPaLineTransferPath('nodes/arbitrary.txt')).toBe(false);

    const targetDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'lody-pa-line-target-'));
    try {
      const targetStore = new PaLineStore(() => targetDir);
      for (const file of transferable) {
        const content = await fs.promises.readFile(file.absolutePath, 'utf8');
        await targetStore.importLineFile(ws, file.relativePath, content);
      }
      const importedTree = await targetStore.readTree(ws);
      expect(importedTree.byId.has(seg.meta.id)).toBe(true);
      const importedState = await targetStore.readState(ws);
      expect(importedState.lastDeliveredWatermarkMs).toBe(1_700_000_000_000);
    } finally {
      await fs.promises.rm(targetDir, { recursive: true, force: true });
    }
  });

  it('omits empty pending-reactions.json, skips empty rejection without inflating count, and blocks non-empty transfer to older hosts', async () => {
    const lanId = 'lan_hebi8_compat_test';
    const lanWorkspaceId = getLanHubWorkspaceId(lanId);
    const sourceMachine = 'mac-v2' as MachineId;
    const oldTargetMachine = 'mac-old-0119' as MachineId;

    await store.writeState(lanWorkspaceId, { lastDeliveredWatermarkMs: 1_700_000_001_000 });
    await store.writePendingReactions(lanWorkspaceId, { items: [], wakes: [] });
    const emptyFiles = await store.listTransferableLineFiles(lanWorkspaceId);
    expect(emptyFiles.map((file) => file.relativePath)).toEqual(['state.json']);

    const handoff = new LanFileHandoff({
      machineId: sourceMachine,
      logger: { debug: () => {}, info: () => {}, warn: () => {}, error: () => {} } as never,
      hubs: () => [{ id: lanId, token: 'test-token-1234' } as never],
      workspace: () =>
        ({
          readMachine: async () =>
            ({
              id: oldTargetMachine,
              name: 'Old Host',
              lanTerminal: { version: 1, host: '127.0.0.1', port: 9999 },
              protocolCapabilities: { lanFiles: 1 },
            }) as unknown as MachineMeta,
        }) as never,
      localSessions: () => null,
      paLineStore: store,
    });

    const putSpy = vi.spyOn(lanPaLineFileClient, 'put');
    try {
      putSpy.mockImplementation(async ({ path: relativePath }) => {
        if (relativePath === 'pending-reactions.json') {
          throw new Error('invalid_path:Disallowed PA line path "pending-reactions.json"');
        }
        return { ok: true, sizeBytes: 16 } as never;
      });

      const cleanSwitch = await handoff.transferPaLineDirectory(
        lanWorkspaceId,
        sourceMachine,
        oldTargetMachine
      );
      expect(cleanSwitch).toEqual({ transferredFiles: 1 });
      expect(putSpy.mock.calls.map((call) => call[0].path)).toEqual([
        'state.json',
        'pending-reactions.json',
      ]);

      const staleEmptyPath = path.join(
        tmpDir,
        'pa',
        lanWorkspaceId,
        'line',
        'pending-reactions.json'
      );
      await fs.promises.writeFile(
        staleEmptyPath,
        JSON.stringify({ v: 1, items: [], wakes: [] }),
        'utf8'
      );
      putSpy.mockClear();
      const skippedEmpty = await handoff.transferPaLineDirectory(
        lanWorkspaceId,
        sourceMachine,
        oldTargetMachine
      );
      expect(skippedEmpty).toEqual({ transferredFiles: 1 });

      await store.writePendingReactions(lanWorkspaceId, {
        items: [
          {
            targetId: 'say_pending1',
            emoji: '👍',
            timestamp: '2026-12-07T12:00:00.000Z',
          },
        ],
        wakes: [],
      });
      await expect(
        handoff.transferPaLineDirectory(lanWorkspaceId, sourceMachine, oldTargetMachine)
      ).rejects.toThrow(/PA_HOST_UPGRADE_REQUIRED/);

      await store.writePendingReactions(lanWorkspaceId, { items: [], wakes: [] });
      expect(fs.existsSync(staleEmptyPath)).toBe(false);

      putSpy.mockImplementation(async ({ path: relativePath }) => {
        if (relativePath === 'state.json') {
          throw new Error('invalid_path:Disallowed PA line path "state.json"');
        }
        return { ok: true, sizeBytes: 16 } as never;
      });
      await expect(
        handoff.transferPaLineDirectory(lanWorkspaceId, sourceMachine, oldTargetMachine)
      ).rejects.toThrow(/invalid_path:Disallowed PA line path "state\.json"/);
    } finally {
      putSpy.mockRestore();
    }
  });

  it('clears remote pending-reactions.json on retry after interrupted LAN transfer and local cancellation', async () => {
    const lanId = 'lan_retry_empty';
    const lanWorkspaceId = getLanHubWorkspaceId(lanId);
    const sourceMachine = 'mac-source' as MachineId;
    const targetMachine = 'mac-target-v2' as MachineId;
    const targetTmpDir = path.join(tmpDir, 'remote-target-v2');
    const targetStore = new PaLineStore(() => targetTmpDir);

    await store.writeState(lanWorkspaceId, { lastDeliveredWatermarkMs: 9_000 });
    await store.writePendingReactions(lanWorkspaceId, {
      items: [
        {
          targetId: 'say_interrupted',
          emoji: '👍',
          timestamp: '2026-12-07T12:10:00.000Z',
        },
      ],
      wakes: [],
    });

    const handoff = new LanFileHandoff({
      machineId: sourceMachine,
      logger: { debug: () => {}, info: () => {}, warn: () => {}, error: () => {} } as never,
      hubs: () => [{ id: lanId, token: 'test-token-5678' } as never],
      workspace: () =>
        ({
          readMachine: async () =>
            ({
              id: targetMachine,
              name: 'New Host B',
              lanTerminal: { version: 1, host: '127.0.0.1', port: 9998 },
              protocolCapabilities: { lanFiles: 1 },
            }) as unknown as MachineMeta,
        }) as never,
      localSessions: () => null,
      paLineStore: store,
    });

    const putSpy = vi.spyOn(lanPaLineFileClient, 'put');
    try {
      let failStateJsonOnce = true;
      putSpy.mockImplementation(async ({ path: relativePath, sourcePath }) => {
        if (relativePath === 'state.json' && failStateJsonOnce) {
          failStateJsonOnce = false;
          throw new Error('network_error:connection reset during state.json');
        }
        const content = await fs.promises.readFile(sourcePath, 'utf8');
        await targetStore.importLineFile(lanWorkspaceId, relativePath, content);
        return { ok: true, sizeBytes: Buffer.byteLength(content, 'utf8') } as never;
      });

      await expect(
        handoff.transferPaLineDirectory(lanWorkspaceId, sourceMachine, targetMachine)
      ).rejects.toThrow(/connection reset during state\.json/);
      expect((await targetStore.readPendingReactions(lanWorkspaceId)).items).toHaveLength(1);

      await store.writePendingReactions(lanWorkspaceId, { items: [], wakes: [] });

      const retryRes = await handoff.transferPaLineDirectory(
        lanWorkspaceId,
        sourceMachine,
        targetMachine
      );
      expect(retryRes).toEqual({ transferredFiles: 1 });
      expect(await targetStore.readPendingReactions(lanWorkspaceId)).toEqual({
        items: [],
        wakes: [],
      });
    } finally {
      putSpy.mockRestore();
    }
  });
});
