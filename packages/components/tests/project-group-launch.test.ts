import { describe, expect, it } from 'vitest';
import {
  buildSessionProjectRun,
  type LocalProjectId,
  type LocalProjectMeta,
  type MachineId,
  type MachineViewMeta,
  type ProjectId,
  type ProjectMemberId,
  type SessionId,
  type SessionMeta,
  type WorkspaceProject,
} from '@lody/shared';
import { selectSidebarTaskSessions } from '@/components/sessions/session-list-rows';
import {
  buildProjectGroupProjectRef,
  buildProjectRepositoryCopyIndex,
  getProjectGroupMachineAvailability,
  resolveProjectGroupLaunchTarget,
} from '@/lib/project-group-launch';
import {
  buildSidebarLocalProjectLayout,
  placeProjectGroups,
  resolveLocalProjectSectionVisibility,
} from '@/lib/project-group-placement';
import type { VisibleLocalProjectEntry } from '@/lib/visible-local-project-index';

const id = (value: string) => value as ProjectMemberId;
const project: WorkspaceProject = {
  v: 1,
  id: '0b9a4a6e-6d2f-4f3a-9a53-0f3d1f0b2c11' as ProjectId,
  name: 'Shop',
  instructions: 'web is the frontend',
  ownerUserId: 'user-1',
  createdAtMs: 1,
  revision: 1,
  members: [
    {
      id: id('web'),
      source: {
        kind: 'local',
        machineId: 'machine-1' as MachineId,
        localProjectId: 'web' as LocalProjectId,
      },
      placement: { kind: 'root', dir: 'web' },
    },
    {
      id: id('api'),
      source: { kind: 'github', repoFullName: 'acme/api', baseBranch: 'develop' },
      placement: { kind: 'root', dir: 'api' },
    },
    {
      id: id('proto'),
      source: { kind: 'github', repoFullName: 'acme/proto' },
      placement: { kind: 'submodule', parent: id('api'), path: 'proto' },
    },
  ],
};

describe('project group launch', () => {
  it('launches every member, pinned to the machine of the local ones', () => {
    const target = resolveProjectGroupLaunchTarget(project);
    expect(target).toMatchObject({ kind: 'ready', machineId: 'machine-1' });
    // The whole group, submodules included: there is no per-conversation subset.
    expect(target.kind === 'ready' && target.members.map((member) => member.id)).toEqual([
      'web',
      'api',
      'proto',
    ]);
    expect(resolveProjectGroupLaunchTarget({ members: project.members.slice(1) })).toMatchObject({
      kind: 'ready',
      machineId: null,
    });
    const split: WorkspaceProject = {
      ...project,
      members: [
        project.members[0]!,
        {
          ...project.members[0]!,
          id: id('docs'),
          source: {
            kind: 'local',
            machineId: 'machine-2' as MachineId,
            localProjectId: 'docs' as LocalProjectId,
          },
          placement: { kind: 'root', dir: 'docs' },
        },
      ],
    };
    expect(resolveProjectGroupLaunchTarget(split)).toEqual({
      kind: 'machines_conflict',
      machineIds: ['machine-1', 'machine-2'],
    });
  });

  it('leaves one remaining member to an ordinary single-project conversation', () => {
    expect(buildSessionProjectRun(project, [project.members[0]!.id])).toBeUndefined();
    expect(buildProjectGroupProjectRef(project.members[0]!)).toEqual({
      kind: 'local',
      localProjectId: 'web',
      useWorktree: true,
    });
    expect(buildProjectGroupProjectRef(project.members[1]!)).toEqual({
      kind: 'github',
      repoFullName: 'acme/api',
      branch: 'develop',
    });
    // The legacy ProjectRef rejects an empty branch; HEAD is the placeholder
    // the daemon resolves to the default branch.
    expect(buildProjectGroupProjectRef(project.members[2]!)).toMatchObject({ branch: 'HEAD' });
  });

  it('offers a group on the machines it can run on and names what each lacks', () => {
    const m1 = 'machine-1' as MachineId;
    const m2 = 'machine-2' as MachineId;
    const copies = buildProjectRepositoryCopyIndex([
      { machineId: m1, project: { githubRepoFullName: 'Acme/Web' } },
      { machineId: m2, project: { githubRepoFullName: 'acme/web' } },
      { machineId: m2, project: { githubRepoFullName: 'acme/api' } },
      { machineId: m1, project: {} },
    ]);
    const portable: WorkspaceProject = {
      ...project,
      members: [
        {
          id: id('web'),
          source: { kind: 'github', repoFullName: 'acme/web', preferLocal: true },
          placement: { kind: 'root', dir: 'web' },
        },
        {
          id: id('api'),
          source: { kind: 'github', repoFullName: 'acme/api', preferLocal: true },
          placement: { kind: 'root', dir: 'api' },
        },
        // A plain GitHub member is always cloned; it is never "missing".
        {
          id: id('docs'),
          source: { kind: 'github', repoFullName: 'acme/docs' },
          placement: { kind: 'root', dir: 'docs' },
        },
      ],
    };
    const on = (machineId: MachineId | null, group = portable) =>
      getProjectGroupMachineAvailability(group, machineId, copies);
    expect(on(m2)).toEqual({ kind: 'available', missing: new Set() });
    expect(on(m1)).toEqual({ kind: 'available', missing: new Set([id('api')]) });
    expect(on(null)).toEqual({ kind: 'available', missing: new Set() });

    // The local web folder binds the original group to machine-1.
    expect(on(m2, project)).toEqual({ kind: 'elsewhere', machineId: m1 });
    expect(on(m1, project).kind).toBe('available');
    const split: WorkspaceProject = {
      ...project,
      members: [
        ...project.members,
        {
          id: id('ios'),
          source: { kind: 'local', machineId: m2, localProjectId: 'ios' as LocalProjectId },
          placement: { kind: 'root', dir: 'ios' },
        },
      ],
    };
    expect(on(m1, split)).toEqual({ kind: 'conflict' });
  });
});

describe('project placement in the sidebar', () => {
  it('puts a machine-bound project under its listed machine and the rest with GitHub', () => {
    const m1 = 'machine-1' as MachineId;
    const portable = {
      id: 'portable' as ProjectId,
      members: [
        {
          id: id('web'),
          source: { kind: 'github' as const, repoFullName: 'acme/web', preferLocal: true as const },
          placement: { kind: 'root' as const, dir: 'web' },
        },
      ],
    };
    // `project` holds a local folder on machine-1.
    const offList = {
      id: 'elsewhere' as ProjectId,
      members: [
        {
          id: id('ios'),
          source: {
            kind: 'local' as const,
            machineId: 'machine-9' as MachineId,
            localProjectId: 'ios' as LocalProjectId,
          },
          placement: { kind: 'root' as const, dir: 'ios' },
        },
      ],
    };
    const state = (projectId: string) => ({ projectId });
    const row = (sessionId: string, projectGroupId: string) => ({
      sessionId,
      projectGroup: { id: projectGroupId },
    });
    const placed = placeProjectGroups({
      projects: [project, portable, offList],
      states: [state(project.id), state(portable.id), state(offList.id)],
      sessions: [
        row('a', project.id),
        row('b', portable.id),
        row('c', 'deleted'),
        row('d', offList.id),
      ],
      listedMachineIds: new Set([m1]),
    });
    expect(placed.byMachine.get(m1)).toEqual({
      states: [state(project.id)],
      sessions: [row('a', project.id)],
    });
    // A machine the sidebar does not list cannot hold it; a deleted project's
    // conversations have no machine either.
    expect(placed.anywhere).toEqual({
      states: [state(portable.id), state(offList.id)],
      sessions: [row('b', portable.id), row('c', 'deleted'), row('d', offList.id)],
    });
  });

  it('resolves compact and expanded visibility uniformly across local and remote machines', () => {
    const mLocal = 'machine-local' as MachineId;
    const mRemoteMixed = 'machine-remote-mixed' as MachineId;
    const mRemoteEmpty = 'machine-remote-empty' as MachineId;
    const mGroupOnlyEmpty = 'machine-group-only-empty' as MachineId;
    const mAllActive = 'machine-all-active' as MachineId;
    const mZeroProjects = 'machine-zero' as MachineId;

    const sections = [
      {
        sectionKey: mLocal,
        machineId: mLocal,
        projects: [{ id: 'web' }, { id: 'scratch' }],
      },
      {
        sectionKey: mRemoteMixed,
        machineId: mRemoteMixed,
        projects: [{ id: 'notes' }],
      },
      {
        sectionKey: mRemoteEmpty,
        machineId: mRemoteEmpty,
        projects: [{ id: 'old' }, { id: 'archive-lab' }],
      },
      {
        sectionKey: mGroupOnlyEmpty,
        machineId: mGroupOnlyEmpty,
        projects: [{ id: 'active-folder' }],
      },
      {
        sectionKey: mAllActive,
        machineId: mAllActive,
        projects: [{ id: 'core' }],
      },
      {
        sectionKey: mZeroProjects,
        machineId: mZeroProjects,
        projects: [],
      },
    ];

    const sessions = new Map([
      [`${mLocal}:web`, 2],
      [`${mGroupOnlyEmpty}:active-folder`, 1],
      [`${mAllActive}:core`, 3],
    ]);
    const buckets = new Map<
      MachineId,
      {
        states: Array<{ projectId: string }>;
        sessions: Array<{ sessionId: string; projectGroup?: { id: string } | null }>;
      }
    >([
      [
        mRemoteMixed,
        {
          states: [{ projectId: 'group-active' }, { projectId: 'group-empty' }],
          sessions: [{ sessionId: 's-group', projectGroup: { id: 'group-active' } }],
        },
      ],
      [
        mGroupOnlyEmpty,
        {
          states: [{ projectId: 'group-idle' }],
          sessions: [],
        },
      ],
    ]);

    const resolve = (expandedKeys: ReadonlySet<string>) =>
      resolveLocalProjectSectionVisibility({
        sections,
        isExpanded: (sectionKey) => expandedKeys.has(sectionKey),
        sessionCountOf: (machineId, projectId) => sessions.get(`${machineId}:${projectId}`) ?? 0,
        projectGroupBucketOf: (machineId) => buckets.get(machineId),
      });

    // Compact default: every machine keeps its header; active projects and active
    // bound groups show, empty folders and empty bound groups stay hidden.
    const compact = resolve(new Set());
    expect(compact).toHaveLength(sections.length);
    expect(compact[0]).toMatchObject({
      hasEmptyProjects: true,
      expanded: false,
      visibleProjects: [{ id: 'web' }],
      visibleProjectGroups: undefined,
      hasVisibleRows: true,
    });
    expect(compact[1]).toMatchObject({
      hasEmptyProjects: true,
      expanded: false,
      visibleProjects: [],
      visibleProjectGroups: {
        states: [{ projectId: 'group-active' }],
        sessions: [{ sessionId: 's-group', projectGroup: { id: 'group-active' } }],
      },
      hasVisibleRows: true,
    });
    expect(compact[2]).toMatchObject({
      hasEmptyProjects: true,
      expanded: false,
      visibleProjects: [],
      visibleProjectGroups: undefined,
      hasVisibleRows: false,
    });
    // Even when every local folder is active, an empty machine-bound project group
    // marks the machine expandable.
    expect(compact[3]).toMatchObject({
      hasEmptyProjects: true,
      expanded: false,
      visibleProjects: [{ id: 'active-folder' }],
      visibleProjectGroups: undefined,
      hasVisibleRows: true,
    });
    expect(compact[4]).toMatchObject({
      hasEmptyProjects: false,
      expanded: false,
      visibleProjects: [{ id: 'core' }],
      visibleProjectGroups: undefined,
      hasVisibleRows: true,
    });
    expect(compact[5]).toMatchObject({
      hasEmptyProjects: false,
      expanded: false,
      visibleProjects: [],
      visibleProjectGroups: undefined,
      hasVisibleRows: false,
    });

    // Expanded: reveals empty folders and empty bound groups; machines with no
    // empty projects stay non-expandable (`expanded: false`, Scheme 2A).
    const allExpanded = resolve(new Set(sections.map((section) => section.sectionKey)));
    expect(allExpanded[0]).toMatchObject({
      hasEmptyProjects: true,
      expanded: true,
      visibleProjects: [{ id: 'web' }, { id: 'scratch' }],
      hasVisibleRows: true,
    });
    expect(allExpanded[1]).toMatchObject({
      hasEmptyProjects: true,
      expanded: true,
      visibleProjects: [{ id: 'notes' }],
      visibleProjectGroups: {
        states: [{ projectId: 'group-active' }, { projectId: 'group-empty' }],
        sessions: [{ sessionId: 's-group', projectGroup: { id: 'group-active' } }],
      },
      hasVisibleRows: true,
    });
    expect(allExpanded[2]).toMatchObject({
      hasEmptyProjects: true,
      expanded: true,
      visibleProjects: [{ id: 'old' }, { id: 'archive-lab' }],
      hasVisibleRows: true,
    });
    expect(allExpanded[3]).toMatchObject({
      hasEmptyProjects: true,
      expanded: true,
      visibleProjects: [{ id: 'active-folder' }],
      visibleProjectGroups: {
        states: [{ projectId: 'group-idle' }],
        sessions: [],
      },
      hasVisibleRows: true,
    });
    expect(allExpanded[4]).toMatchObject({
      hasEmptyProjects: false,
      expanded: false,
      visibleProjects: [{ id: 'core' }],
      hasVisibleRows: true,
    });
    expect(allExpanded[5]).toMatchObject({
      hasEmptyProjects: false,
      expanded: false,
      visibleProjects: [],
      hasVisibleRows: false,
    });
  });

  it('builds production sidebar catalog to visible rows across 0-project machines, pinned last folders, and member-only folders', () => {
    const makeMachine = (
      machineId: string,
      name: string,
      extra: Partial<MachineViewMeta> = {}
    ): MachineViewMeta => ({
      id: machineId as MachineId,
      name,
      os: 'darwin',
      cliVersion: '1.0.0',
      ownerUserId: 'user-1',
      sessions: [],
      localProjects: {},
      raceLimits: {},
      ...extra,
    });
    const makeFolder = (
      folderId: string,
      name: string,
      extra: Partial<LocalProjectMeta> = {}
    ): LocalProjectMeta => ({
      id: folderId as LocalProjectId,
      name,
      rootPath: `/work/${name}`,
      createdAtMs: 1,
      ...extra,
    });
    const makeEntry = (
      machine: MachineViewMeta,
      folder: LocalProjectMeta
    ): VisibleLocalProjectEntry => ({
      key: `${machine.id}:${folder.id}`,
      machineId: machine.id,
      machine,
      project: folder,
      isMachineRegistered: true,
    });

    const mLocal = makeMachine('machine-local', 'Mac Studio.local');
    const mRemoteZero = makeMachine('machine-remote-zero', 'devNuc.local', { lanColor: 'teal' });
    const mRemotePinned = makeMachine('machine-remote-pinned', 'Mac mini.local', {
      lanColor: 'orange',
    });
    const mRemoteMemberOnly = makeMachine('machine-remote-member', 'GTi15');

    const localActiveFolder = makeFolder('lody', 'lody', { createdAtMs: 10 });
    const localHiddenMember = makeFolder('hidden-member', 'hidden-member', {
      createdAtMs: 20,
      standaloneVisible: false,
    });
    const localHiddenPending = makeFolder('hidden-pending', 'hidden-pending', {
      createdAtMs: 25,
      standaloneVisible: false,
    });
    const remotePinnedLastFolder = makeFolder('solo', 'solo', { createdAtMs: 30 });
    const remoteHiddenMember = makeFolder('remote-hidden-member', 'remote-hidden-member', {
      createdAtMs: 40,
      standaloneVisible: false,
    });

    const machineMetaMap = new Map<MachineId, MachineViewMeta>([
      [mLocal.id, mLocal],
      [mRemoteZero.id, mRemoteZero],
      [mRemotePinned.id, mRemotePinned],
      [mRemoteMemberOnly.id, mRemoteMemberOnly],
    ]);

    const visibleLocalProjectMap = new Map<string, VisibleLocalProjectEntry>(
      [
        makeEntry(mLocal, localActiveFolder),
        makeEntry(mLocal, localHiddenMember),
        makeEntry(mRemotePinned, remotePinnedLastFolder),
        makeEntry(mRemoteMemberOnly, remoteHiddenMember),
      ].map((entry) => [entry.key, entry])
    );

    const pendingLocalProjectRemovals = new Map([
      [
        `${mLocal.id}:${localHiddenPending.id}`,
        {
          key: `${mLocal.id}:${localHiddenPending.id}`,
          machineId: mLocal.id,
          project: localHiddenPending,
        },
      ],
    ]);

    const layout = buildSidebarLocalProjectLayout({
      machineMetaMap,
      visibleLocalProjectMap,
      pendingLocalProjectRemovals,
      localMachineId: mLocal.id,
      lastKnownLocalMachineId: mLocal.id,
      isElectron: true,
      userId: 'user-1',
      localProjectOrder: [],
      pinnedProjects: [`${mRemotePinned.id}:${remotePinnedLastFolder.id}`],
      localProjectsFallbackLabel: 'Local Projects',
    });

    expect(layout.sections.map((section) => section.machineId)).toEqual([
      mLocal.id,
      mRemoteZero.id,
      mRemoteMemberOnly.id,
      mRemotePinned.id,
    ]);
    expect(layout.pinned.map((row) => `${row.section.machineId}:${row.project.id}`)).toEqual([
      `${mRemotePinned.id}:${remotePinnedLastFolder.id}`,
    ]);

    const byId = new Map(layout.sections.map((section) => [section.machineId!, section]));
    expect(byId.get(mLocal.id)).toMatchObject({
      kind: 'local',
      sectionLabel: 'Mac Studio',
      canImport: true,
      registeredProjectCount: 1,
      projects: [localActiveFolder],
    });
    expect(byId.get(mRemoteZero.id)).toMatchObject({
      kind: 'remote',
      sectionLabel: 'devNuc',
      nameColor: 'teal',
      canImport: false,
      registeredProjectCount: 0,
      projects: [],
    });
    expect(byId.get(mRemoteMemberOnly.id)).toMatchObject({
      kind: 'remote',
      sectionLabel: 'GTi15',
      registeredProjectCount: 0,
      projects: [],
    });
    expect(byId.get(mRemotePinned.id)).toMatchObject({
      kind: 'remote',
      sectionLabel: 'Mac mini',
      registeredProjectCount: 1,
      projects: [],
    });

    const groupPinnedActive: WorkspaceProject = {
      ...project,
      id: 'group-pinned-active' as ProjectId,
      name: 'Pinned Active Group',
      members: [
        {
          id: id('p1'),
          source: {
            kind: 'local',
            machineId: mRemotePinned.id,
            localProjectId: remotePinnedLastFolder.id,
          },
          placement: { kind: 'root', dir: 'solo' },
        },
      ],
    };
    const groupPinnedEmpty: WorkspaceProject = {
      ...project,
      id: 'group-pinned-empty' as ProjectId,
      name: 'Pinned Empty Group',
      members: [
        {
          id: id('p2'),
          source: {
            kind: 'local',
            machineId: mRemotePinned.id,
            localProjectId: remotePinnedLastFolder.id,
          },
          placement: { kind: 'root', dir: 'solo' },
        },
      ],
    };
    const groupMemberOnlyActive: WorkspaceProject = {
      ...project,
      id: 'group-member-active' as ProjectId,
      name: 'Member-Only Group',
      members: [
        {
          id: id('m1'),
          source: {
            kind: 'local',
            machineId: mRemoteMemberOnly.id,
            localProjectId: remoteHiddenMember.id,
          },
          placement: { kind: 'root', dir: 'member' },
        },
      ],
    };

    const placed = placeProjectGroups({
      projects: [groupPinnedActive, groupPinnedEmpty, groupMemberOnlyActive],
      states: [
        { projectId: groupPinnedActive.id },
        { projectId: groupPinnedEmpty.id },
        { projectId: groupMemberOnlyActive.id },
      ],
      sessions: [
        { sessionId: 's-pinned', projectGroup: { id: groupPinnedActive.id } },
        { sessionId: 's-member', projectGroup: { id: groupMemberOnlyActive.id } },
      ],
      listedMachineIds: new Set(
        layout.sections.flatMap((section) => (section.machineId ? [section.machineId] : []))
      ),
    });

    expect(placed.anywhere).toEqual({ states: [], sessions: [] });
    expect(placed.byMachine.get(mRemotePinned.id)).toEqual({
      states: [{ projectId: groupPinnedActive.id }, { projectId: groupPinnedEmpty.id }],
      sessions: [{ sessionId: 's-pinned', projectGroup: { id: groupPinnedActive.id } }],
    });
    expect(placed.byMachine.get(mRemoteMemberOnly.id)).toEqual({
      states: [{ projectId: groupMemberOnlyActive.id }],
      sessions: [{ sessionId: 's-member', projectGroup: { id: groupMemberOnlyActive.id } }],
    });

    const localSessionCounts = new Map([[`${mLocal.id}:${localActiveFolder.id}`, 1]]);
    const resolveAll = (expandedKeys: ReadonlySet<string>) =>
      new Map(
        resolveLocalProjectSectionVisibility({
          sections: layout.sections,
          isExpanded: (sectionKey) => expandedKeys.has(sectionKey),
          sessionCountOf: (machineId, projectId) =>
            localSessionCounts.get(`${machineId}:${projectId}`) ?? 0,
          projectGroupBucketOf: (machineId) => placed.byMachine.get(machineId),
        }).map((entry) => [entry.section.machineId!, entry])
      );

    const compact = resolveAll(new Set());
    expect(compact.get(mLocal.id)).toMatchObject({
      hasEmptyProjects: false,
      expanded: false,
      visibleProjects: [localActiveFolder],
      visibleProjectGroups: undefined,
      hasVisibleRows: true,
    });
    expect(compact.get(mRemoteZero.id)).toMatchObject({
      hasEmptyProjects: false,
      expanded: false,
      visibleProjects: [],
      visibleProjectGroups: undefined,
      hasVisibleRows: false,
    });
    expect(compact.get(mRemoteMemberOnly.id)).toMatchObject({
      hasEmptyProjects: false,
      expanded: false,
      visibleProjects: [],
      visibleProjectGroups: {
        states: [{ projectId: groupMemberOnlyActive.id }],
        sessions: [{ sessionId: 's-member', projectGroup: { id: groupMemberOnlyActive.id } }],
      },
      hasVisibleRows: true,
    });
    expect(compact.get(mRemotePinned.id)).toMatchObject({
      hasEmptyProjects: true,
      expanded: false,
      visibleProjects: [],
      visibleProjectGroups: {
        states: [{ projectId: groupPinnedActive.id }],
        sessions: [{ sessionId: 's-pinned', projectGroup: { id: groupPinnedActive.id } }],
      },
      hasVisibleRows: true,
    });

    const expanded = resolveAll(new Set(layout.sections.map((section) => section.sectionKey)));
    expect(expanded.get(mLocal.id)).toMatchObject({
      hasEmptyProjects: false,
      expanded: false,
      visibleProjects: [localActiveFolder],
    });
    expect(expanded.get(mRemoteMemberOnly.id)).toMatchObject({
      hasEmptyProjects: false,
      expanded: false,
      visibleProjects: [],
    });
    expect(expanded.get(mRemotePinned.id)).toMatchObject({
      hasEmptyProjects: true,
      expanded: true,
      visibleProjects: [],
      visibleProjectGroups: {
        states: [{ projectId: groupPinnedActive.id }, { projectId: groupPinnedEmpty.id }],
        sessions: [{ sessionId: 's-pinned', projectGroup: { id: groupPinnedActive.id } }],
      },
      hasVisibleRows: true,
    });
  });

  it('keeps an empty local machine section with its import action when localMachineId is present', () => {
    const mLocal: MachineViewMeta = {
      id: 'machine-local-empty' as MachineId,
      name: 'MacBook Pro.local',
      os: 'darwin',
      cliVersion: '1.0.0',
      ownerUserId: 'user-1',
      sessions: [],
      localProjects: {},
      raceLimits: {},
    };
    const layout = buildSidebarLocalProjectLayout({
      machineMetaMap: new Map([[mLocal.id, mLocal]]),
      visibleLocalProjectMap: new Map(),
      pendingLocalProjectRemovals: new Map(),
      localMachineId: mLocal.id,
      lastKnownLocalMachineId: mLocal.id,
      isElectron: true,
      userId: 'user-1',
      localProjectOrder: [],
      pinnedProjects: [],
      localProjectsFallbackLabel: 'Local Projects',
    });

    expect(layout.sections).toHaveLength(1);
    expect(layout.sections[0]).toMatchObject({
      kind: 'local',
      sectionKey: mLocal.id,
      machineId: mLocal.id,
      sectionLabel: 'MacBook Pro',
      canImport: true,
      registeredProjectCount: 0,
      projects: [],
    });

    const resolved = resolveLocalProjectSectionVisibility({
      sections: layout.sections,
      isExpanded: () => true,
      sessionCountOf: () => 0,
      projectGroupBucketOf: () => undefined,
    });
    expect(resolved[0]).toMatchObject({
      hasEmptyProjects: false,
      expanded: false,
      visibleProjects: [],
      visibleProjectGroups: undefined,
      hasVisibleRows: false,
    });
  });

  it('keeps ordinary pinned sessions reachable in sidebar task lists when a project-group-referenced folder hides its standalone entry', () => {
    const mLocal: MachineViewMeta = {
      id: 'machine-local' as MachineId,
      name: 'Mac Studio.local',
      os: 'darwin',
      cliVersion: '1.0.0',
      ownerUserId: 'user-1',
      sessions: [],
      localProjects: {},
      raceLimits: {},
    };
    const folderId = 'lp-referenced' as LocalProjectId;
    const folderKey = `${mLocal.id}:${folderId}`;
    const pinnedOrdinarySession = {
      id: 'session-pinned-ordinary' as SessionId,
      machineId: mLocal.id,
      project: { kind: 'local', localProjectId: folderId },
      isPinned: true,
    } as unknown as SessionMeta;

    const standaloneVisibleEntry: VisibleLocalProjectEntry = {
      key: folderKey,
      machineId: mLocal.id,
      machine: mLocal,
      project: { id: folderId, name: 'shared-repo', addedAt: 1 },
      isMachineRegistered: true,
    };
    const beforeMap = new Map<string, VisibleLocalProjectEntry>([
      [folderKey, standaloneVisibleEntry],
    ]);
    const beforeLayout = buildSidebarLocalProjectLayout({
      machineMetaMap: new Map([[mLocal.id, mLocal]]),
      visibleLocalProjectMap: beforeMap,
      pendingLocalProjectRemovals: new Map(),
      localMachineId: mLocal.id,
      lastKnownLocalMachineId: mLocal.id,
      isElectron: true,
      userId: 'user-1',
      localProjectOrder: [],
      pinnedProjects: [],
      localProjectsFallbackLabel: 'Local Projects',
    });

    // While the folder is standalone-visible, its standalone row hosts the session.
    expect(beforeLayout.sections[0]?.projects.map((p) => p.id)).toEqual([folderId]);
    expect(selectSidebarTaskSessions([pinnedOrdinarySession], beforeMap, true)).toEqual([]);
    expect(selectSidebarTaskSessions([pinnedOrdinarySession], beforeMap, false)).toEqual([]);

    // After removing the standalone entry while a project group still references the registration,
    // the daemon marks standaloneVisible: false. The standalone folder row disappears without
    // triggering a phantom expand chevron, while the pinned ordinary session stays reachable in
    // Chats / Updated / Status / Pinned.
    const hiddenEntry: VisibleLocalProjectEntry = {
      ...standaloneVisibleEntry,
      project: { ...standaloneVisibleEntry.project, standaloneVisible: false },
    };
    const afterMap = new Map<string, VisibleLocalProjectEntry>([[folderKey, hiddenEntry]]);
    const afterLayout = buildSidebarLocalProjectLayout({
      machineMetaMap: new Map([[mLocal.id, mLocal]]),
      visibleLocalProjectMap: afterMap,
      pendingLocalProjectRemovals: new Map(),
      localMachineId: mLocal.id,
      lastKnownLocalMachineId: mLocal.id,
      isElectron: true,
      userId: 'user-1',
      localProjectOrder: [],
      pinnedProjects: [],
      localProjectsFallbackLabel: 'Local Projects',
    });
    const afterResolved = resolveLocalProjectSectionVisibility({
      sections: afterLayout.sections,
      isExpanded: () => true,
      sessionCountOf: () => 0,
      projectGroupBucketOf: () => undefined,
    });

    expect(afterLayout.sections[0]?.projects).toEqual([]);
    expect(afterResolved[0]?.hasEmptyProjects).toBe(false);
    expect(selectSidebarTaskSessions([pinnedOrdinarySession], afterMap, true)).toEqual([
      pinnedOrdinarySession,
    ]);
    expect(selectSidebarTaskSessions([pinnedOrdinarySession], afterMap, false)).toEqual([
      pinnedOrdinarySession,
    ]);
  });
});

