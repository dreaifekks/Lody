import { describe, expect, it, beforeAll, vi } from 'vitest';
import { CURRENT_MACHINE_PROTOCOL_CAPABILITIES, type MachineId } from '@lody/shared';

import { diffPromptLines } from '../src/components/schedules/schedule-prompt-diff';
import i18next, { type TFunction } from 'i18next';
import en from '../../../locales/en.json';
import {
  collectScheduleSaveBlockers,
  type ScheduleSaveContext,
} from '../src/components/schedules/schedule-save-blockers';
import { createManagedStoreCache } from '../src/providers/store-ref-tracker';
import { waitForScheduleWriteSync, withScheduleWrite } from '../src/providers/schedule-write-sync';
import { WorkspaceTargetRouter } from '../src/providers/workspace-target-router';
import { isNativeRoostLocalTarget } from '../src/providers/create-workspace-runtime';

describe('schedule-save-blockers', () => {
  let t: TFunction;
  beforeAll(async () => {
    t = await i18next.createInstance({ lng: 'en', resources: { en: { translation: en } } }).init();
  });

  const agentConfig = {
    id: 'agent',
    machineId: 'machine',
    name: 'Code reviewer',
    cliType: 'claude',
    agentType: 'claude',
  } as unknown as ScheduleSaveContext['agentConfig'];

  const machine = {
    id: 'machine',
    ownerUserId: 'owner',
    protocolCapabilities: CURRENT_MACHINE_PROTOCOL_CAPABILITIES,
    acpCapabilities: {
      agent: {
        modes: [{ id: 'safe', name: 'Ask each time' }],
        configOptions: [],
      },
    },
  } as unknown as ScheduleSaveContext['machine'];

  const ready = (overrides: Partial<ScheduleSaveContext> = {}): ScheduleSaveContext => ({
    workspaceReady: true,
    userId: 'owner',
    agent: { agentConfigId: 'agent' as never, modeId: 'safe' },
    agentConfig,
    machine,
    project: null,
    machineLocalProjectIds: new Set(),
    destination: { kind: 'new_session' },
    ...overrides,
  });

  describe('what stops a schedule from being saved', () => {
    it('requires a typed-config daemon before authoring schedules', () => {
      const context = ready({ machine: { ...machine, protocolCapabilities: { schedules: 1 } } });
      expect(collectScheduleSaveBlockers(context, t)).toContain(en['schedules.upgrade']);
      expect(collectScheduleSaveBlockers(ready(), t)).toEqual([]);
    });

    it('requires an Agent but not an explicit permission pin or capability cache', () => {
      expect(collectScheduleSaveBlockers(ready({ agent: null, agentConfig: null }), t)).toContain(
        en['schedules.requireAgent']
      );
      const agent = { agentConfigId: 'agent' as never };
      expect(collectScheduleSaveBlockers(ready({ agent }), t)).toEqual([]);
      expect(
        collectScheduleSaveBlockers(
          ready({ agent, machine: { ...machine!, acpCapabilities: {} } }),
          t
        )
      ).toEqual([]);
    });

    it('still requires an owned machine that supports schedules', () => {
      expect(collectScheduleSaveBlockers(ready({ machine: undefined }), t)).toContain(
        en['schedules.machineMissing']
      );
      expect(
        collectScheduleSaveBlockers(
          ready({ machine: { ...machine!, ownerUserId: 'somebody-else' } }),
          t
        )
      ).toContain(en['schedules.requireOwnedMachine']);
      expect(
        collectScheduleSaveBlockers(
          ready({
            machine: {
              ...machine!,
              ownerUserId: 'svc_ws_ws-1',
              protocolCapabilities: {
                ...machine!.protocolCapabilities,
                managedCloudSchedules: 1,
              },
            },
            machineIsReadyCloudMachine: true,
          }),
          t
        )
      ).toEqual([]);
      const { managedCloudSchedules: _omitted, ...legacyProtocolCapabilities } =
        machine!.protocolCapabilities ?? {};
      expect(
        collectScheduleSaveBlockers(
          ready({
            machine: {
              ...machine!,
              ownerUserId: 'svc_ws_ws-1',
              protocolCapabilities: legacyProtocolCapabilities,
            },
            machineIsReadyCloudMachine: true,
          }),
          t
        )
      ).toContain(en['cloudMachines.schedules.upgrade']);
      expect(
        collectScheduleSaveBlockers(
          ready({
            machine: {
              ...machine!,
              ownerUserId: 'owner',
              protocolCapabilities: legacyProtocolCapabilities,
            },
            machineIsCloudMachine: true,
          }),
          t
        )
      ).toContain(en['cloudMachines.schedules.upgrade']);
      expect(
        collectScheduleSaveBlockers(
          ready({ machine: { ...machine!, protocolCapabilities: {} } }),
          t
        )
      ).toContain(en['schedules.upgrade']);
    });

    it('requires a chosen local project to exist on the target machine', () => {
      const project = { kind: 'local', localProjectId: 'p1' } as ScheduleSaveContext['project'];
      expect(collectScheduleSaveBlockers(ready({ project }), t)).toContain(
        en['schedules.projectMachine']
      );
      expect(
        collectScheduleSaveBlockers(ready({ project, machineLocalProjectIds: new Set(['p1']) }), t)
      ).toEqual([]);
    });

    it('accepts a GitHub project without a machine-local check', () => {
      expect(
        collectScheduleSaveBlockers(
          ready({ project: { kind: 'github', repoFullName: 'loro-dev/lody', branch: 'main' } }),
          t
        )
      ).toEqual([]);
    });

    it('leads with the read-only reason and waits for the workspace', () => {
      expect(collectScheduleSaveBlockers(ready({ disabledReason: 'read only' }), t)[0]).toBe(
        'read only'
      );
      expect(collectScheduleSaveBlockers(ready({ workspaceReady: false }), t)).toContain(
        en['schedules.workspaceNotReady']
      );
    });
  });

  describe('sending runs into a chat', () => {
    it('locks the Agent and machine to the chat once one exists', () => {
      const own = ready({
        destination: { kind: 'own_session', epoch: 0 },
        destinationSession: { agentConfigId: 'writer', machineId: 'machine' },
      });
      expect(collectScheduleSaveBlockers(own, t)).toContain(
        en['schedules.destination.agentMismatch']
      );
      expect(
        collectScheduleSaveBlockers(
          ready({
            destination: { kind: 'own_session', epoch: 0 },
            destinationSession: { agentConfigId: 'agent', machineId: 'laptop' },
          }),
          t
        )
      ).toContain(en['schedules.destination.machineMismatch']);
      // Before the first run there is no chat yet, so nothing is locked.
      expect(
        collectScheduleSaveBlockers(ready({ destination: { kind: 'own_session', epoch: 0 } }), t)
      ).toEqual([]);
    });

    it('requires schedules v4 only when explicit mcpServerIds are configured', () => {
      const v3Machine = {
        ...machine!,
        protocolCapabilities: { schedules: 3 },
      };
      // Inheriting defaults stays compatible with v3 machines.
      expect(
        collectScheduleSaveBlockers(ready({ machine: v3Machine, mcpServerIds: undefined }), t)
      ).toEqual([]);
      // Explicit empty [] or non-empty selections require v4.
      expect(
        collectScheduleSaveBlockers(ready({ machine: v3Machine, mcpServerIds: [] }), t)
      ).toContain(en['schedules.mcp.upgrade']);
      expect(
        collectScheduleSaveBlockers(
          ready({ machine: v3Machine, mcpServerIds: ['mcp-github' as never] }),
          t
        )
      ).toContain(en['schedules.mcp.upgrade']);
      // Current protocol (v4) allows explicit selections.
      expect(
        collectScheduleSaveBlockers(ready({ mcpServerIds: ['mcp-github' as never] }), t)
      ).toEqual([]);
    });
  });
});

describe('schedule-write-sync', () => {
  const deferred = () => {
    let resolve!: () => void;
    const promise = new Promise<void>((done) => {
      resolve = done;
    });
    return { promise, resolve };
  };

  describe('Schedule authored write synchronization', () => {
    it('opens an unopened document before writing and retains it through offline idle cleanup until acknowledgement', async () => {
      const ack = deferred();
      const dispose = vi.fn();
      const create = vi.fn(async () => ({
        dispose,
        waitUntilSynced: () => ack.promise,
        getState: () => ({}),
        firstSynced: Promise.resolve(),
      }));
      const cache = createManagedStoreCache({ create, releaseDelayMs: 60_000 });
      const write = vi.fn(() => {
        expect(create).toHaveBeenCalledWith('schedule');
        return 'saved locally';
      });
      expect(await withScheduleWrite(cache, 'schedule', write)).toBe('saved locally');
      await cache.releaseIdle();
      expect(dispose).not.toHaveBeenCalled();
      ack.resolve();
      await ack.promise;
      await cache.releaseIdle();
      expect(dispose).toHaveBeenCalledOnce();
      await cache.disposeAll();
    });

    it('does not accept an acknowledgement from an old connection generation', async () => {
      let status = 'joined';
      let notify = () => {};
      const old = deferred();
      const current = deferred();
      const waitUntilSynced = vi
        .fn()
        .mockReturnValueOnce(old.promise)
        .mockReturnValueOnce(current.promise);
      const off = vi.fn();
      const binding = {
        get status() {
          return status;
        },
        waitUntilSynced,
        onStatusChange: (listener: () => void) => {
          notify = listener;
          return off;
        },
      };
      const abort = new AbortController();
      const done = vi.fn();
      const result = waitForScheduleWriteSync(binding as never, abort.signal).then(done);
      status = 'detached';
      notify();
      status = 'joined';
      notify();
      old.resolve();
      await old.promise;
      expect(done).not.toHaveBeenCalled();
      expect(waitUntilSynced).toHaveBeenCalledTimes(2);
      current.resolve();
      await result;
      expect(done).toHaveBeenCalledOnce();
      expect(off).toHaveBeenCalledOnce();
    });
  });

  it('waits for a missing definition to hydrate before mutating a Registry-only schedule', async () => {
    const hydrate = deferred();
    const cache = createManagedStoreCache({
      releaseDelayMs: 60_000,
      create: async () => ({
        dispose() {},
        getState: () => null,
        firstSynced: hydrate.promise,
        waitUntilSynced: async () => {},
      }),
    });
    const write = vi.fn(() => 'paused');
    const pending = withScheduleWrite(cache, 'unopened', write);
    await cache.get('unopened');
    expect(write).not.toHaveBeenCalled();
    hydrate.resolve();
    expect(await pending).toBe('paused');
    await cache.disposeAll();
  });
  it('creates a new definition offline without waiting for remote hydration', async () => {
    const cache = createManagedStoreCache({
      releaseDelayMs: 60_000,
      create: async () => ({
        dispose() {},
        getState: () => null,
        firstSynced: new Promise<void>(() => {}),
        waitUntilSynced: async () => {},
      }),
    });
    expect(await withScheduleWrite(cache, 'new', () => 'created', { create: true })).toBe(
      'created'
    );
    await cache.disposeAll();
  });

  it('evicts the oldest idle stores immediately when idleCap is exceeded while keeping active stores', async () => {
    const disposed: string[] = [];
    const cache = createManagedStoreCache({
      releaseDelayMs: 60_000,
      idleCap: 2,
      create: async (key: string) => ({
        dispose() {
          disposed.push(key);
        },
      }),
    });
    await cache.acquire('active');
    await cache.acquire('s1');
    await cache.acquire('s2');
    await cache.acquire('s3');
    cache.releaseRef('s1');
    cache.releaseRef('s2');
    expect(disposed).toEqual([]);
    cache.releaseRef('s3');
    await Promise.resolve();
    await Promise.resolve();
    expect(disposed).toEqual(['s1']);
    expect(cache.peek('active')).toBeDefined();
    expect(cache.peek('s2')).toBeDefined();
    expect(cache.peek('s3')).toBeDefined();
    await cache.disposeAll();
  });

  it('resolves native Roost local-target routing dynamically via targetRouter plane and local machine id', () => {
    const repo = { getDocMeta: vi.fn(async () => undefined) };
    const dualRouter = new WorkspaceTargetRouter({ repo, syncMode: 'dual' });
    const machineLocal = 'machine-local' as MachineId;
    const machineRemote = 'machine-remote' as MachineId;

    expect(isNativeRoostLocalTarget(machineLocal, null, dualRouter)).toBe(false);
    dualRouter.setLocalMachineId(machineLocal);
    expect(isNativeRoostLocalTarget(machineLocal, null, dualRouter)).toBe(true);
    expect(isNativeRoostLocalTarget(machineRemote, null, dualRouter)).toBe(false);

    const localOnlyRouter = new WorkspaceTargetRouter({ repo, syncMode: 'local' });
    expect(isNativeRoostLocalTarget(machineRemote, null, localOnlyRouter)).toBe(true);

    const cloudRouter = new WorkspaceTargetRouter({ repo, syncMode: 'cloud' });
    expect(isNativeRoostLocalTarget(machineLocal, null, cloudRouter)).toBe(false);
    expect(isNativeRoostLocalTarget(machineLocal, machineLocal, cloudRouter)).toBe(true);
    expect(isNativeRoostLocalTarget(machineRemote, machineLocal, cloudRouter)).toBe(false);
  });
});

describe('the prompt diff on an edit proposal card', () => {
  const kinds = (before: string, after: string) =>
    diffPromptLines(before, after)?.map((line) => `${line.kind}:${line.text}`);

  it('marks changed lines and folds unchanged text away from them', () => {
    const before = ['one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight'].join('\n');
    expect(kinds(before, before.replace('seven', 'SEVEN'))).toEqual([
      'gap:',
      'same:five',
      'same:six',
      'del:seven',
      'add:SEVEN',
      'same:eight',
    ]);
  });

  it('shows a prompt that only grew or shrank, and gives no diff when equal or too long', () => {
    expect(kinds('keep', 'keep\nnew rule')).toEqual(['same:keep', 'add:new rule']);
    expect(kinds('keep\nold rule', 'keep')).toEqual(['same:keep', 'del:old rule']);
    const long = 'line\n'.repeat(2500);
    expect(diffPromptLines(long, `${long}more`)).toBe(null);
    expect(diffPromptLines('same\ntext', 'same\ntext')).toBe(null);
  });
});
