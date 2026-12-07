import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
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
});
