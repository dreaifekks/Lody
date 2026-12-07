import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  isPaSession,
  type MachineId,
  type PaEnsureParams,
  type PaEnsureResult,
  type PaFlushHoldResult,
  type PaLegacyBoardsMode,
  type PaLineExpandResult,
  type PaLineFoldResult,
  type PaLinePinResult,
  type PaLineTreeResult,
  type PaSwitchHostResult,
  type PaUpdateSettingsResult,
  type SessionMeta,
  type WorkspaceHebi8PaSetting,
  type WorkspaceId,
} from '@lody/shared';
import { getIpcServices } from '@/lib/electron-ipc-client';

async function sendPaRpc<T>(
  workspaceId: WorkspaceId,
  machineId: MachineId,
  method:
    | 'pa/ensure'
    | 'pa/line-tree'
    | 'pa/line-expand'
    | 'pa/line-pin'
    | 'pa/line-fold'
    | 'pa/switch-host'
    | 'pa/flush-hold'
    | 'pa/update-settings',
  params: Record<string, unknown>
): Promise<T> {
  const send = getIpcServices()?.machineRpc.send;
  if (!send) {
    throw new Error('Local machine RPC is unavailable');
  }
  const response = await send({
    workspaceId,
    machineId,
    method,
    params,
  } as Parameters<typeof send>[0]);
  if (!response?.ok) {
    throw new Error(response?.error ?? `PA RPC ${method} failed`);
  }
  return response.result as T;
}

export function useHebi8Pa({
  workspaceId,
  localMachineId,
  setting,
  allSessions,
  unreadSessionIds,
  treeOpen,
}: {
  workspaceId: WorkspaceId | null;
  localMachineId: MachineId | null;
  setting: WorkspaceHebi8PaSetting | null;
  allSessions?: readonly SessionMeta[];
  unreadSessionIds?: ReadonlySet<string>;
  treeOpen?: boolean;
}) {
  const [tree, setTree] = useState<PaLineTreeResult | null>(null);
  const [treeLoading, setTreeLoading] = useState(false);
  const [folding, setFolding] = useState(false);
  const [switchingHost, setSwitchingHost] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [dismissedUnreadCount, setDismissedUnreadCount] = useState<number | null>(null);

  const targetMachineId = localMachineId ?? setting?.hostMachineId ?? null;

  const ensurePa = useCallback(
    async (params: PaEnsureParams = {}): Promise<PaEnsureResult | null> => {
      if (!workspaceId || !targetMachineId) return null;
      return await sendPaRpc<PaEnsureResult>(
        workspaceId,
        targetMachineId,
        'pa/ensure',
        params as Record<string, unknown>
      );
    },
    [targetMachineId, workspaceId]
  );

  const refreshTree = useCallback(async (): Promise<PaLineTreeResult | null> => {
    if (!workspaceId || !targetMachineId || !setting) return null;
    setTreeLoading(true);
    setError(null);
    try {
      const next = await sendPaRpc<PaLineTreeResult>(
        workspaceId,
        targetMachineId,
        'pa/line-tree',
        {}
      );
      setTree(next);
      return next;
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      return null;
    } finally {
      setTreeLoading(false);
    }
  }, [setting, targetMachineId, workspaceId]);

  useEffect(() => {
    if (!treeOpen || !setting) return;
    void refreshTree();
  }, [refreshTree, setting, treeOpen]);

  const expandNode = useCallback(
    async (
      nodeId: string,
      options?: { offset?: number; limit?: number; charOffset?: number }
    ): Promise<PaLineExpandResult> => {
      if (!workspaceId || !targetMachineId) {
        throw new Error('PA RPC unavailable');
      }
      return await sendPaRpc<PaLineExpandResult>(workspaceId, targetMachineId, 'pa/line-expand', {
        nodeId,
        ...(options?.offset !== undefined ? { offset: options.offset } : {}),
        ...(options?.limit !== undefined ? { limit: options.limit } : {}),
        ...(options?.charOffset !== undefined ? { charOffset: options.charOffset } : {}),
      });
    },
    [targetMachineId, workspaceId]
  );

  const setNodePinned = useCallback(
    async (nodeId: string, pinned: boolean): Promise<PaLinePinResult | null> => {
      if (!workspaceId || !targetMachineId) return null;
      const result = await sendPaRpc<PaLinePinResult>(
        workspaceId,
        targetMachineId,
        'pa/line-pin',
        { nodeId, pinned }
      );
      await refreshTree();
      return result;
    },
    [refreshTree, targetMachineId, workspaceId]
  );

  const foldCurrentSegment = useCallback(async (): Promise<PaLineFoldResult | null> => {
    if (!workspaceId || !targetMachineId || folding) return null;
    setFolding(true);
    setError(null);
    try {
      const result = await sendPaRpc<PaLineFoldResult>(
        workspaceId,
        targetMachineId,
        'pa/line-fold',
        { trigger: 'manual' }
      );
      await refreshTree();
      return result;
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      return null;
    } finally {
      setFolding(false);
    }
  }, [folding, refreshTree, targetMachineId, workspaceId]);

  const switchHost = useCallback(
    async (targetHostMachineId: MachineId): Promise<PaSwitchHostResult | null> => {
      if (!workspaceId || !targetMachineId || switchingHost) return null;
      setSwitchingHost(true);
      setError(null);
      try {
        const result = await sendPaRpc<PaSwitchHostResult>(
          workspaceId,
          targetMachineId,
          'pa/switch-host',
          { targetMachineId: targetHostMachineId }
        );
        await refreshTree();
        return result;
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err));
        return null;
      } finally {
        setSwitchingHost(false);
      }
    },
    [refreshTree, switchingHost, targetMachineId, workspaceId]
  );

  const flushHold = useCallback(async (): Promise<PaFlushHoldResult | null> => {
    if (!workspaceId || !targetMachineId) return null;
    return await sendPaRpc<PaFlushHoldResult>(workspaceId, targetMachineId, 'pa/flush-hold', {});
  }, [targetMachineId, workspaceId]);

  const updateSettings = useCallback(
    async (patch: {
      holdMs?: number;
      legacyBoardsMode?: PaLegacyBoardsMode;
    }): Promise<PaUpdateSettingsResult | null> => {
      if (!workspaceId || !targetMachineId) return null;
      return await sendPaRpc<PaUpdateSettingsResult>(
        workspaceId,
        targetMachineId,
        'pa/update-settings',
        patch
      );
    },
    [targetMachineId, workspaceId]
  );

  const unreadTopLevelSessions = useMemo(() => {
    if (!allSessions || !unreadSessionIds || unreadSessionIds.size === 0) return [];
    return allSessions.filter(
      (session) =>
        !session.isArchived &&
        !session.parentSessionId &&
        !isPaSession(session, setting) &&
        unreadSessionIds.has(session.id)
    );
  }, [allSessions, setting, unreadSessionIds]);

  const unreadCount = unreadTopLevelSessions.length;
  useEffect(() => {
    if (unreadCount === 0) {
      setDismissedUnreadCount(null);
    } else if (dismissedUnreadCount !== null && unreadCount > dismissedUnreadCount) {
      setDismissedUnreadCount(null);
    }
  }, [dismissedUnreadCount, unreadCount]);

  const visibleUnreadCount =
    unreadCount > 0 && dismissedUnreadCount !== unreadCount ? unreadCount : 0;

  const dismissUnreadChip = useCallback(() => {
    setDismissedUnreadCount(unreadCount);
  }, [unreadCount]);

  return {
    tree,
    treeLoading,
    folding,
    switchingHost,
    error,
    ensurePa,
    refreshTree,
    expandNode,
    setNodePinned,
    foldCurrentSegment,
    switchHost,
    flushHold,
    updateSettings,
    unreadTopLevelSessions,
    visibleUnreadCount,
    dismissUnreadChip,
  };
}
