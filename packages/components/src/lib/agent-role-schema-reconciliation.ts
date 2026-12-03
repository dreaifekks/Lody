import {
  canManageAgentRole,
  getAgentRoleTargets,
  getWorkspaceFlockDocId,
  isAgentRoleContentEqual,
  normalizeAgentRole,
  reconcileAgentRoleRunConfig,
  withAgentRoleTargets,
  serializeAgentRoleRow,
  workspaceFlockKeys,
  type AcpCapabilityCacheEntry,
  type AgentRole,
  type AgentRoleInstanceId,
} from '@lody/shared';
import type { WorkspaceRuntime } from '@/atoms/runtime';
import { uploadWorkspaceCatalog } from './workspace-catalog-write';

/** Only a complete, freshly probed runtime schema may remove saved keys.
 * Values of existing fields, model and permission pins remain user decisions.
 * Each instance is its own agent on its own machine, so one probe reconciles
 * only the instance it was made for.
 */
export function reconcileAgentRoleSchema(
  role: AgentRole,
  instanceId: AgentRoleInstanceId,
  capability: AcpCapabilityCacheEntry
): AgentRole {
  const instance = getAgentRoleTargets(role).find((entry) => entry.id === instanceId);
  if (!instance) return role;
  const nextRunConfig = reconcileAgentRoleRunConfig(instance.runConfig, capability);
  if (nextRunConfig === instance.runConfig) return role;
  const next = { ...instance, runConfig: nextRunConfig };
  return withAgentRoleTargets(
    role,
    getAgentRoleTargets(role).map((entry) => (entry.id === instance.id ? next : entry))
  );
}

/**
 * Fence a delayed probe against editing, deletion, ownership and workspace changes.
 * `expected` is the Role bound to the probed machine; only that target changes,
 * and the row keeps its stored shape (v1 for a single-target Role).
 */
export async function persistReconciledAgentRole(
  runtime: WorkspaceRuntime,
  expected: AgentRole,
  instanceId: AgentRoleInstanceId,
  capability: AcpCapabilityCacheEntry,
  userId: string,
  now: number,
  isCurrent: () => boolean
): Promise<void> {
  const next = reconcileAgentRoleSchema(expected, instanceId, capability);
  if (next === expected) return;
  const changed = await runtime.writer.flockRowUpdate(
    getWorkspaceFlockDocId(runtime.workspaceId),
    workspaceFlockKeys.agentRole(expected.id),
    (current) => {
      const role = normalizeAgentRole(current);
      if (
        !isCurrent() ||
        !role ||
        !canManageAgentRole(role, userId) ||
        role.revision !== expected.revision ||
        !isAgentRoleContentEqual(role, expected)
      )
        return undefined;
      return serializeAgentRoleRow({
        ...next,
        revision: role.revision + 1,
        updatedAt: now,
      });
    }
  );
  if (changed) void uploadWorkspaceCatalog(runtime);
}
