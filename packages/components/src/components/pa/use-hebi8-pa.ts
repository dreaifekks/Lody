import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  hasFailedLatestTurn,
  isPaSession,
  type MachineId,
  type PaAttentionPromptScope,
  type PaEnsureParams,
  type PaEnsureResult,
  type PaFlushHoldResult,
  type PaLineExpandResult,
  type PaLineFoldResult,
  type PaLinePinResult,
  type PaLineTreeResult,
  type PaReactParams,
  type PaReactResult,
  type PaSwitchHostResult,
  type PaUpdateSettingsParams,
  type PaUpdateSettingsResult,
  type SessionMeta,
  type SessionStatus,
  type WorkspaceHebi8PaSetting,
  type WorkspaceId,
} from '@lody/shared';
import { getIpcServices } from '@/lib/electron-ipc-client';

export interface PaAttentionPromptItem {
  readonly id: 'blockers' | 'unread';
  readonly kind: 'blockers' | 'unread';
  readonly count: number;
  readonly label: string;
  readonly sessions: readonly SessionMeta[];
}

export function selectPaAttentionPrompts({
  setting,
  allSessions,
  unreadSessionIds,
  liveSessionStatuses,
  lowStimulusMode = true,
  familyReadThrough,
}: {
  setting: Pick<WorkspaceHebi8PaSetting, 'paSessionId' | 'attentionPromptScope'> | null | undefined;
  allSessions?: readonly SessionMeta[];
  unreadSessionIds?: ReadonlySet<string>;
  liveSessionStatuses?: ReadonlyMap<string, SessionStatus>;
  lowStimulusMode?: boolean;
  familyReadThrough?: (sessionId: string, lastReadAt: number | undefined) => number;
}): {
  blockerSessions: SessionMeta[];
  unreadStandaloneSessions: SessionMeta[];
  prompts: PaAttentionPromptItem[];
} {
  const scope: PaAttentionPromptScope = setting?.attentionPromptScope ?? 'low_stimulus';
  if (scope === 'off' || !allSessions || allSessions.length === 0) {
    return { blockerSessions: [], unreadStandaloneSessions: [], prompts: [] };
  }

  const isStandaloneTopLevel = (session: SessionMeta): boolean =>
    !session.isArchived &&
    !isPaSession(session, setting) &&
    !session.parentSessionId &&
    !session.openedBySessionId &&
    !session.boardId &&
    !session.scheduleId;

  const isDirectPaChild = (session: SessionMeta): boolean =>
    !session.isArchived &&
    !isPaSession(session, setting) &&
    Boolean(setting?.paSessionId && session.openedBySessionId === setting.paSessionId) &&
    !session.parentSessionId &&
    !session.boardId &&
    !session.scheduleId;

  const effectiveStatusOf = (session: SessionMeta): SessionStatus | undefined =>
    liveSessionStatuses?.get(session.id) ?? session.status;

  const blockerSessions: SessionMeta[] = [];
  const blockerIdSet = new Set<string>();
  let permissionBlockerCount = 0;
  let errorBlockerCount = 0;

  for (const session of allSessions) {
    const status = effectiveStatusOf(session);
    const isPermissionWait = status?.type === 'requestPermission';
    const isError = hasFailedLatestTurn(session);
    if (isStandaloneTopLevel(session) && (isPermissionWait || isError)) {
      blockerSessions.push(session);
      blockerIdSet.add(session.id);
      if (isPermissionWait) permissionBlockerCount += 1;
      if (isError) errorBlockerCount += 1;
    } else if (isDirectPaChild(session) && isPermissionWait) {
      blockerSessions.push(session);
      blockerIdSet.add(session.id);
      permissionBlockerCount += 1;
    }
  }

  const unreadStandaloneSessions: SessionMeta[] = [];
  if (scope === 'low_stimulus' && unreadSessionIds && unreadSessionIds.size > 0) {
    for (const session of allSessions) {
      if (blockerIdSet.has(session.id)) continue;
      if (!isStandaloneTopLevel(session)) continue;
      if (!unreadSessionIds.has(session.id)) continue;
      if (
        lowStimulusMode &&
        familyReadThrough &&
        typeof session.lastMessageAt === 'number' &&
        session.lastMessageAt <= familyReadThrough(session.id, session.lastReadAt)
      ) {
        continue;
      }
      unreadStandaloneSessions.push(session);
    }
  }

  const prompts: PaAttentionPromptItem[] = [];
  if (blockerSessions.length > 0) {
    const label =
      errorBlockerCount === 0
        ? `${blockerSessions.length} 个会话待确认权限`
        : permissionBlockerCount === 0
          ? `${blockerSessions.length} 个会话执行报错`
          : `${blockerSessions.length} 个会话需人工介入`;
    prompts.push({
      id: 'blockers',
      kind: 'blockers',
      count: blockerSessions.length,
      label,
      sessions: blockerSessions,
    });
  }
  if (unreadStandaloneSessions.length > 0) {
    prompts.push({
      id: 'unread',
      kind: 'unread',
      count: unreadStandaloneSessions.length,
      label: `${unreadStandaloneSessions.length} 个独立对话有新回复`,
      sessions: unreadStandaloneSessions,
    });
  }

  return { blockerSessions, unreadStandaloneSessions, prompts };
}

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
    | 'pa/update-settings'
    | 'pa/react',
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
  liveSessionStatuses,
  lowStimulusMode = true,
  familyReadThrough,
  treeOpen,
}: {
  workspaceId: WorkspaceId | null;
  localMachineId: MachineId | null;
  setting: WorkspaceHebi8PaSetting | null;
  allSessions?: readonly SessionMeta[];
  unreadSessionIds?: ReadonlySet<string>;
  liveSessionStatuses?: ReadonlyMap<string, SessionStatus>;
  lowStimulusMode?: boolean;
  familyReadThrough?: (sessionId: string, lastReadAt: number | undefined) => number;
  treeOpen?: boolean;
}) {
  const [tree, setTree] = useState<PaLineTreeResult | null>(null);
  const [treeLoading, setTreeLoading] = useState(false);
  const [folding, setFolding] = useState(false);
  const [switchingHost, setSwitchingHost] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [dismissedPromptCounts, setDismissedPromptCounts] = useState<
    Partial<Record<'blockers' | 'unread', number>>
  >({});

  const targetMachineId = localMachineId ?? setting?.hostMachineId ?? null;

  const clearError = useCallback(() => {
    setError(null);
  }, []);

  const ensurePa = useCallback(
    async (params: PaEnsureParams = {}): Promise<PaEnsureResult | null> => {
      if (!workspaceId || !targetMachineId) {
        setError('当前无可用宿主机，无法初始化 Hebi8');
        return null;
      }
      setError(null);
      try {
        return await sendPaRpc<PaEnsureResult>(workspaceId, targetMachineId, 'pa/ensure', {
          schemaVersion: 2,
          ...params,
        } as Record<string, unknown>);
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err));
        return null;
      }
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
      setError(null);
      try {
        const result = await sendPaRpc<PaLinePinResult>(
          workspaceId,
          targetMachineId,
          'pa/line-pin',
          {
            nodeId,
            pinned,
          }
        );
        await refreshTree();
        return result;
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err));
        return null;
      }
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
          { targetMachineId: targetHostMachineId, schemaVersion: 2 }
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
    try {
      return await sendPaRpc<PaFlushHoldResult>(workspaceId, targetMachineId, 'pa/flush-hold', {});
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      return null;
    }
  }, [targetMachineId, workspaceId]);

  const updateSettings = useCallback(
    async (patch: PaUpdateSettingsParams): Promise<PaUpdateSettingsResult | null> => {
      if (!workspaceId || !targetMachineId) {
        setError('当前无可用宿主机，设置未保存');
        return null;
      }
      setError(null);
      try {
        return await sendPaRpc<PaUpdateSettingsResult>(
          workspaceId,
          targetMachineId,
          'pa/update-settings',
          {
            schemaVersion: 2,
            ...patch,
          } as Record<string, unknown>
        );
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err));
        return null;
      }
    },
    [targetMachineId, workspaceId]
  );

  const sendReaction = useCallback(
    async (params: PaReactParams): Promise<PaReactResult | null> => {
      if (!workspaceId || !targetMachineId) return null;
      try {
        return await sendPaRpc<PaReactResult>(
          workspaceId,
          targetMachineId,
          'pa/react',
          params as Record<string, unknown>
        );
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err));
        return null;
      }
    },
    [targetMachineId, workspaceId]
  );

  const attention = useMemo(
    () =>
      selectPaAttentionPrompts({
        setting,
        allSessions,
        unreadSessionIds,
        liveSessionStatuses,
        lowStimulusMode,
        familyReadThrough,
      }),
    [
      allSessions,
      familyReadThrough,
      liveSessionStatuses,
      lowStimulusMode,
      setting,
      unreadSessionIds,
    ]
  );

  useEffect(() => {
    setDismissedPromptCounts((prev) => {
      let changed = false;
      const next: Partial<Record<'blockers' | 'unread', number>> = { ...prev };
      const currentCounts: Record<'blockers' | 'unread', number> = {
        blockers: attention.blockerSessions.length,
        unread: attention.unreadStandaloneSessions.length,
      };
      for (const kind of ['blockers', 'unread'] as const) {
        const dismissed = prev[kind];
        const current = currentCounts[kind];
        if (dismissed !== undefined && (current === 0 || current > dismissed)) {
          delete next[kind];
          changed = true;
        }
      }
      return changed ? next : prev;
    });
  }, [attention.blockerSessions.length, attention.unreadStandaloneSessions.length]);

  const visibleAttentionPrompts = useMemo(
    () => attention.prompts.filter((prompt) => dismissedPromptCounts[prompt.kind] !== prompt.count),
    [attention.prompts, dismissedPromptCounts]
  );

  const dismissAttentionPrompt = useCallback(
    (kind: 'blockers' | 'unread') => {
      const count =
        kind === 'blockers'
          ? attention.blockerSessions.length
          : attention.unreadStandaloneSessions.length;
      setDismissedPromptCounts((prev) => ({ ...prev, [kind]: count }));
    },
    [attention.blockerSessions.length, attention.unreadStandaloneSessions.length]
  );

  const visibleUnreadCount =
    attention.unreadStandaloneSessions.length > 0 &&
    dismissedPromptCounts.unread !== attention.unreadStandaloneSessions.length
      ? attention.unreadStandaloneSessions.length
      : 0;

  const dismissUnreadChip = useCallback(() => {
    dismissAttentionPrompt('unread');
  }, [dismissAttentionPrompt]);

  return {
    tree,
    treeLoading,
    folding,
    switchingHost,
    error,
    clearError,
    ensurePa,
    refreshTree,
    expandNode,
    setNodePinned,
    foldCurrentSegment,
    switchHost,
    flushHold,
    updateSettings,
    sendReaction,
    blockerSessions: attention.blockerSessions,
    unreadTopLevelSessions: attention.unreadStandaloneSessions,
    attentionPrompts: visibleAttentionPrompts,
    dismissAttentionPrompt,
    visibleUnreadCount,
    dismissUnreadChip,
  };
}
