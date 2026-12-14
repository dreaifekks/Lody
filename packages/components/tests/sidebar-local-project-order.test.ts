import { createStore } from 'jotai';
import { describe, expect, it } from 'vitest';
import type { MachineId, WorkspaceId } from '@lody/shared';
import { compareSidebarMachineOrder } from '../src/components/sidebar-machine-order';

import {
  localProjectOrderAtom,
  moveLocalProjectOrder,
  partitionPinnedLocalProjects,
  sortLocalProjectsForSidebar,
} from '../src/atoms/sidebar-state';
import { currentWorkspaceIdAtom } from '../src/atoms/workspace-context';

const workspaceId = (value: string) => value as WorkspaceId;

describe('sidebar local project order', () => {
  it('orders the desktop, owned machines, then teammate machines with deterministic ties', () => {
    const machines = [
      { id: 'team' as MachineId, name: 'A', ownerUserId: 'user-2' },
      { id: 'own-z' as MachineId, name: 'B', ownerUserId: 'user-1' },
      { id: 'local' as MachineId, name: 'Z', ownerUserId: 'user-1' },
      { id: 'own-b' as MachineId, name: 'A', ownerUserId: 'user-1' },
      { id: 'own-a' as MachineId, name: 'A', ownerUserId: 'user-1' },
    ];
    expect(
      machines
        .sort((left, right) =>
          compareSidebarMachineOrder(left, right, 'local' as MachineId, 'user-1')
        )
        .map((machine) => machine.id)
    ).toEqual(['local', 'own-a', 'own-b', 'own-z', 'team']);
  });

  it('keeps shared workspace cloud machines before personal teammate machines in plaintext and demotes them in E2EE or when unshared', () => {
    const machines = [
      { id: 'team-personal' as MachineId, name: 'A-Team', ownerUserId: 'user-2' },
      { id: 'other-ws-cloud' as MachineId, name: 'A-OtherCloud', ownerUserId: 'svc_ws_ws-2' },
      { id: 'ws-cloud' as MachineId, name: 'Z-Cloud', ownerUserId: 'svc_ws_ws-1' },
      { id: 'own' as MachineId, name: 'M-Own', ownerUserId: 'user-1' },
    ];
    const sharedAccess = new Map([
      ['ws-cloud' as MachineId, { ownerUserId: 'svc_ws_ws-1', sharedWithTeam: true, updatedAt: 1 }],
      [
        'other-ws-cloud' as MachineId,
        { ownerUserId: 'svc_ws_ws-2', sharedWithTeam: true, updatedAt: 1 },
      ],
    ]);
    expect(
      [...machines]
        .sort((left, right) =>
          compareSidebarMachineOrder(left, right, null, 'user-1', {
            security: { mode: 'plaintext', workspaceId: workspaceId('ws-1') },
            accessByMachineId: sharedAccess,
          })
        )
        .map((machine) => machine.id)
    ).toEqual(['own', 'ws-cloud', 'other-ws-cloud', 'team-personal']);

    expect(
      [...machines]
        .sort((left, right) =>
          compareSidebarMachineOrder(left, right, null, 'user-1', {
            security: { mode: 'e2ee' },
            accessByMachineId: sharedAccess,
          })
        )
        .map((machine) => machine.id)
    ).toEqual(['own', 'other-ws-cloud', 'team-personal', 'ws-cloud']);
  });

  it('moves visible peers while retaining temporarily hidden and other-machine entries', () => {
    expect(
      moveLocalProjectOrder(
        ['machine-a:project-1', 'machine-a:hidden', 'machine-a:project-2', 'machine-b:project-1'],
        ['machine-a:project-1', 'machine-a:project-2'],
        'machine-a:project-2',
        'machine-a:project-1'
      )
    ).toEqual([
      'machine-a:project-2',
      'machine-a:project-1',
      'machine-a:hidden',
      'machine-b:project-1',
    ]);
  });

  it('keeps an independent machine-qualified order for each workspace', () => {
    const store = createStore();

    store.set(currentWorkspaceIdAtom, workspaceId('workspace-a'));
    store.set(localProjectOrderAtom, ['machine-a:project-2', 'machine-a:project-1']);

    store.set(currentWorkspaceIdAtom, workspaceId('workspace-b'));
    expect(store.get(localProjectOrderAtom)).toEqual([]);
    store.set(localProjectOrderAtom, ['machine-b:project-1']);

    store.set(currentWorkspaceIdAtom, workspaceId('workspace-a'));
    expect(store.get(localProjectOrderAtom)).toEqual([
      'machine-a:project-2',
      'machine-a:project-1',
    ]);

    store.set(currentWorkspaceIdAtom, workspaceId('workspace-b'));
    expect(store.get(localProjectOrderAtom)).toEqual(['machine-b:project-1']);
  });

  it('orders a machine group by the saved drag order, then creation time and name', () => {
    const projects = [
      { id: 'older', name: 'Older', createdAtMs: 1 },
      { id: 'newer', name: 'Newer', createdAtMs: 2 },
      { id: 'dragged-first', name: 'Dragged first', createdAtMs: 3 },
      { id: 'unranked', name: 'Unranked', createdAtMs: 0 },
    ];
    const savedOrder = ['machine-a:dragged-first', 'machine-a:older', 'machine-a:newer'];
    expect(
      sortLocalProjectsForSidebar(projects, 'machine-a', savedOrder).map((project) => project.id)
    ).toEqual(['dragged-first', 'older', 'newer', 'unranked']);
    // Another machine's saved order says nothing about this group.
    expect(
      sortLocalProjectsForSidebar(projects, 'machine-b', savedOrder).map((project) => project.id)
    ).toEqual(['unranked', 'older', 'newer', 'dragged-first']);
    expect(projects.map((project) => project.id)).toEqual([
      'older',
      'newer',
      'dragged-first',
      'unranked',
    ]);
  });

  it('lifts pinned projects out of their machine groups in pin order', () => {
    const sections = [
      {
        machineId: 'machine-a',
        label: 'This Mac',
        projects: [{ id: 'lody' }, { id: 'loro' }, { id: 'docs' }],
      },
      { machineId: 'machine-b', label: 'MacBook', projects: [{ id: 'lody' }] },
      { machineId: null, label: 'No machine', projects: [{ id: 'lody' }] },
    ];
    const { sections: remaining, pinned } = partitionPinnedLocalProjects(sections, [
      'machine-b:lody',
      'machine-a:gone',
      'machine-a:docs',
      'nope',
    ]);

    // Pin order wins over group order; unknown keys leave no gap.
    expect(pinned.map(({ section, project }) => `${section.label}/${project.id}`)).toEqual([
      'MacBook/lody',
      'This Mac/docs',
    ]);
    expect(pinned[0]?.section.machineId).toBe('machine-b');
    // A pinned project appears once; a group emptied by pinning stays listed
    // with an empty project array so its machine header and machine-bound
    // project groups remain anchored, while a section without a machine id
    // cannot hold pins and stays as it is.
    expect(remaining.map((section) => [section.label, section.projects.map((p) => p.id)])).toEqual([
      ['This Mac', ['lody', 'loro']],
      ['MacBook', []],
      ['No machine', ['lody']],
    ]);
    expect(remaining[2]).toBe(sections[2]);
    expect(sections[0]?.projects).toHaveLength(3);
  });

  it('returns the groups untouched when nothing is pinned', () => {
    const sections = [{ machineId: 'machine-a', projects: [{ id: 'lody' }] }];
    const result = partitionPinnedLocalProjects(sections, []);
    expect(result.pinned).toEqual([]);
    expect(result.sections[0]).toBe(sections[0]);
  });
});
