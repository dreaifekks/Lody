import {
  getProjectBoundMachineId,
  machineSupportsLocalProjectRemovalProtocol,
  type LocalProjectMeta,
  type MachineId,
  type MachineViewMeta,
  type WorkspaceProject,
} from '@lody/shared';
import { partitionPinnedLocalProjects, sortLocalProjectsForSidebar } from '@/atoms/sidebar-state';
import {
  resolveMachineAccess,
  type MachineAccessVisibilityRow,
  type WorkspaceSecurityContext,
} from '@/lib/machine-access';
import { compareSidebarMachineOrder } from '@/components/sidebar-machine-order';
import type { VisibleLocalProjectEntry } from '@/lib/visible-local-project-index';

export type ProjectGroupBucket<State, Row> = { states: State[]; sessions: Row[] };

export type PendingSidebarLocalProjectRemoval = {
  key: string;
  machineId: MachineId;
  project: LocalProjectMeta;
};

export type SidebarLocalProjectSection = {
  kind: 'local' | 'remote';
  sectionKey: string;
  machineId: MachineId | null;
  sectionLabel: string;
  machineDisplayName: string | null;
  nameColor: string | undefined;
  canImport: boolean;
  canRemoveProject: boolean;
  registeredProjectCount: number;
  projects: LocalProjectMeta[];
};

export type SidebarLocalProjectLayout = {
  sections: SidebarLocalProjectSection[];
  pinned: Array<{ section: SidebarLocalProjectSection; project: LocalProjectMeta }>;
};

export function formatSidebarMachineLabel(name: string): string {
  return name.trim().replace(/\.local$/i, '');
}

export function buildSidebarLocalProjectLayout(input: {
  machineMetaMap: ReadonlyMap<MachineId, MachineViewMeta>;
  visibleLocalProjectMap: ReadonlyMap<string, VisibleLocalProjectEntry>;
  pendingLocalProjectRemovals: ReadonlyMap<string, PendingSidebarLocalProjectRemoval>;
  localMachineId: MachineId | null;
  lastKnownLocalMachineId: MachineId | null;
  isElectron: boolean;
  userId: string | null;
  security?: WorkspaceSecurityContext;
  accessByMachineId?: ReadonlyMap<MachineId, MachineAccessVisibilityRow>;
  localProjectOrder: readonly string[];
  pinnedProjects: readonly string[];
  localProjectsFallbackLabel: string;
}): SidebarLocalProjectLayout {
  const {
    machineMetaMap,
    visibleLocalProjectMap,
    pendingLocalProjectRemovals,
    localMachineId,
    lastKnownLocalMachineId,
    isElectron,
    userId,
    localProjectOrder,
    pinnedProjects,
    localProjectsFallbackLabel,
  } = input;

  const projectEntries: VisibleLocalProjectEntry[] = [];
  for (const entry of visibleLocalProjectMap.values()) {
    if (entry.project.standaloneVisible === false) continue;
    projectEntries.push(entry);
  }
  for (const pending of pendingLocalProjectRemovals.values()) {
    if (visibleLocalProjectMap.has(pending.key)) continue;
    if (pending.project.standaloneVisible === false) continue;
    const machine = machineMetaMap.get(pending.machineId);
    if (!machine) continue;
    projectEntries.push({
      key: pending.key,
      machineId: pending.machineId,
      machine,
      project: pending.project,
      isMachineRegistered: true,
    });
  }

  const localProjects = localMachineId
    ? projectEntries.filter((entry) => entry.machineId === localMachineId)
    : [];
  const localMachineMeta =
    (localMachineId ? machineMetaMap.get(localMachineId) : undefined) ?? localProjects[0]?.machine;

  const remoteEntriesByMachineId = new Map<
    MachineId,
    { machine: MachineViewMeta; projects: LocalProjectMeta[] }
  >();
  for (const [machineId, machine] of machineMetaMap) {
    if (localMachineId && machineId === localMachineId) continue;
    remoteEntriesByMachineId.set(machineId, { machine, projects: [] });
  }
  for (const entry of projectEntries) {
    if (localMachineId && entry.machineId === localMachineId) continue;
    const existing = remoteEntriesByMachineId.get(entry.machineId);
    if (existing) {
      existing.projects.push(entry.project);
    } else {
      remoteEntriesByMachineId.set(entry.machineId, {
        machine: entry.machine,
        projects: [entry.project],
      });
    }
  }

  const localSection =
    localMachineId || (isElectron && localProjects.length > 0)
      ? {
          kind: 'local' as const,
          sectionKey: localMachineId ?? 'local',
          machineId: localMachineId,
          sectionLabel:
            typeof localMachineMeta?.name === 'string' && localMachineMeta.name.trim()
              ? formatSidebarMachineLabel(localMachineMeta.name)
              : localProjectsFallbackLabel,
          machineDisplayName:
            typeof localMachineMeta?.name === 'string' && localMachineMeta.name.trim()
              ? localMachineMeta.name.trim()
              : null,
          nameColor: localMachineMeta?.lanColor,
          canImport: isElectron,
          canRemoveProject: machineSupportsLocalProjectRemovalProtocol(localMachineMeta),
          projects: localProjects.map((entry) => entry.project),
        }
      : null;

  const remoteSections = Array.from(remoteEntriesByMachineId.entries())
    .sort((left, right) =>
      compareSidebarMachineOrder(
        left[1].machine,
        right[1].machine,
        lastKnownLocalMachineId,
        userId,
        input
      )
    )
    .map(([machineId, { machine, projects }]) => {
      const access = resolveMachineAccess({
        machineId,
        machineOwnerUserId: machine.ownerUserId,
        currentUserId: userId,
        localMachineId,
        security: input.security ?? { mode: 'unverified' },
        shareEvidence: { kind: 'visibility_row', access: input.accessByMachineId?.get(machineId) },
      });
      return {
        kind: 'remote' as const,
        sectionKey: machineId,
        machineId,
        sectionLabel: formatSidebarMachineLabel(machine.name),
        machineDisplayName:
          typeof machine.name === 'string' && machine.name.trim() ? machine.name.trim() : null,
        nameColor: machine.lanColor,
        canImport: false,
        canRemoveProject:
          access.canManageResources && machineSupportsLocalProjectRemovalProtocol(machine),
        projects,
      };
    });

  return partitionPinnedLocalProjects(
    [...(localSection ? [localSection] : []), ...remoteSections].map((section) => ({
      ...section,
      registeredProjectCount: section.projects.length,
      projects: sortLocalProjectsForSidebar(section.projects, section.machineId, localProjectOrder),
    })),
    pinnedProjects
  );
}

/**
 * Where each multi-repository project sits among the sidebar's projects.
 *
 * A project that needs a machine (it holds a folder without a GitHub remote)
 * sits under that machine with its folders, when the sidebar lists that
 * machine. Every other project runs wherever a copy is, so it sits with the
 * GitHub repositories, as do the conversations of a deleted project, which
 * no longer name a machine. There it is listed only while it has
 * conversations, like a repository.
 */
export function placeProjectGroups<
  State extends { projectId: string },
  Row extends { projectGroup?: { id: string } | null },
>(input: {
  projects: readonly Pick<WorkspaceProject, 'id' | 'members'>[];
  states: readonly State[];
  sessions: readonly Row[];
  listedMachineIds: ReadonlySet<MachineId>;
}): {
  byMachine: Map<MachineId, ProjectGroupBucket<State, Row>>;
  anywhere: ProjectGroupBucket<State, Row>;
} {
  const machineOf = new Map<string, MachineId>();
  for (const project of input.projects) {
    const bound = getProjectBoundMachineId(project.members);
    if (bound && bound !== 'conflict' && input.listedMachineIds.has(bound)) {
      machineOf.set(project.id, bound);
    }
  }
  const byMachine = new Map<MachineId, ProjectGroupBucket<State, Row>>();
  const anywhere: ProjectGroupBucket<State, Row> = { states: [], sessions: [] };
  const bucketOf = (projectId: string | undefined) => {
    const machineId = projectId ? machineOf.get(projectId) : undefined;
    if (!machineId) return anywhere;
    let bucket = byMachine.get(machineId);
    if (!bucket) {
      bucket = { states: [], sessions: [] };
      byMachine.set(machineId, bucket);
    }
    return bucket;
  };
  for (const state of input.states) bucketOf(state.projectId).states.push(state);
  for (const session of input.sessions) bucketOf(session.projectGroup?.id).sessions.push(session);
  // Beside the GitHub repositories a project is listed while it has
  // conversations, as a repository is: archiving them all hides it and
  // restoring one brings it back. Under a machine it stays, as its folders do.
  const active = new Set(anywhere.sessions.map((session) => session.projectGroup?.id));
  anywhere.states = anywhere.states.filter((state) => active.has(state.projectId));
  return { byMachine, anywhere };
}

export type LocalProjectSectionVisibility<
  Section extends {
    sectionKey: string;
    machineId?: MachineId | null;
    projects: readonly { id: string }[];
  },
  GroupState extends { projectId: string },
  GroupRow extends { projectGroup?: { id: string } | null },
> = {
  section: Section;
  /** True when the machine has >= 1 empty folder or >= 1 empty machine-bound project group. */
  hasEmptyProjects: boolean;
  /** Effective expanded state (meaningful only when hasEmptyProjects is true). */
  expanded: boolean;
  /** Projects rendered under this machine header in the current state. */
  visibleProjects: Section['projects'][number][];
  /** Machine-bound project group bucket rendered under this machine header (if any). */
  visibleProjectGroups: ProjectGroupBucket<GroupState, GroupRow> | undefined;
  /** True when >= 1 project row or project group row/session renders beneath the header. */
  hasVisibleRows: boolean;
};

/**
 * Resolves each machine section's two-state Project-view visibility.
 * Every catalog section stays listed so its header never disappears: compact
 * default shows only folders and machine-bound project groups with visible
 * conversations; expanding a machine reveals its empty folders and empty bound
 * project groups too. Local and remote LAN machines follow the exact same rule.
 */
export function resolveLocalProjectSectionVisibility<
  Section extends {
    sectionKey: string;
    machineId?: MachineId | null;
    projects: readonly { id: string }[];
  },
  GroupState extends { projectId: string },
  GroupRow extends { projectGroup?: { id: string } | null },
>(input: {
  sections: readonly Section[];
  isExpanded: (sectionKey: string) => boolean;
  sessionCountOf: (machineId: MachineId | null | undefined, projectId: string) => number;
  projectGroupBucketOf: (
    machineId: MachineId
  ) => ProjectGroupBucket<GroupState, GroupRow> | undefined;
}): LocalProjectSectionVisibility<Section, GroupState, GroupRow>[] {
  return input.sections.map((section) => {
    const activeProjects = section.projects.filter(
      (project) => input.sessionCountOf(section.machineId, project.id) > 0
    );
    const bucket = section.machineId ? input.projectGroupBucketOf(section.machineId) : undefined;
    const allGroupStates = bucket?.states ?? [];
    const groupSessions = bucket?.sessions ?? [];
    const activeGroupIds = new Set(groupSessions.map((row) => row.projectGroup?.id));
    const activeGroupStates = allGroupStates.filter((state) => activeGroupIds.has(state.projectId));

    const hasEmptyProjects =
      activeProjects.length < section.projects.length ||
      activeGroupStates.length < allGroupStates.length;
    const expanded = hasEmptyProjects && input.isExpanded(section.sectionKey);
    const visibleProjects = expanded ? [...section.projects] : activeProjects;
    const visibleGroupStates = expanded ? [...allGroupStates] : activeGroupStates;
    const visibleProjectGroups =
      visibleGroupStates.length > 0 || groupSessions.length > 0
        ? { states: visibleGroupStates, sessions: [...groupSessions] }
        : undefined;
    const hasVisibleRows = visibleProjects.length > 0 || Boolean(visibleProjectGroups);

    return {
      section,
      hasEmptyProjects,
      expanded,
      visibleProjects,
      visibleProjectGroups,
      hasVisibleRows,
    };
  });
}
