import { Immer, enablePatches, type Patch } from 'immer';
import type { AgentHistoryMutationPath } from '../acp/history-apply';
import { markAssistantTurnFinished } from './assistant-finalize';
import { planOperationProgress, planOperationCompletion } from './operation-progress';
import type { StoredLodyOperation } from '../session-orchestration';
import type { OperationProgressStatus } from '../session-orchestration';
import type { RequestPermissionRequest } from '@agentclientprotocol/sdk';
import {
  mergeToolCallWithPermission,
  buildToolCallFromPermissionRequest,
} from './permission-request';
import type { MessageContent } from '../ai';
import {
  extractPaSayFromToolCall,
  isPaSayToolCall,
  isProvisionalPaSay,
  paSayContentSignature,
  parsePaSayFromMeta,
  selectProvisionalPaSayMatchIndex,
  stampPaSayOntoMeta,
  type PaDeliveryState,
  type PaSayPayload,
} from '../hebi8-pa';
import type { SessionEntry, SessionTurnStatus } from './domain';
import {
  addSessionTurnTokenUsage,
  readSessionTurnTokenUsage,
  type SessionTurnTokenUsage,
} from './token-usage';

export type HistoryAction =
  | {
      kind: 'assistant-file-diff';
      turnId?: string;
      change: { kind: 'set'; value: import('./domain').SessionFileDiff[] } | { kind: 'clear' };
    }
  | {
      kind: 'operation-progress';
      operation: StoredLodyOperation;
      timestamp: string;
      statuses?: readonly (readonly [string, OperationProgressStatus])[];
    }
  | { kind: 'operation-completion'; operation: StoredLodyOperation; turn: SessionEntry }
  | {
      kind: 'operation-batch-status';
      turnId: string;
      batchId: string;
      status: 'prepared' | 'submitted' | 'unknown' | 'settled' | 'not_submitted';
    }
  | {
      kind: 'upsert-goal';
      goal: Extract<MessageContent, { type: 'goal' }>;
      targetTurnId?: string;
      fallback: SessionEntry;
    }
  | { kind: 'clear-goal'; threadId: string; updatedAt: number }
  | { kind: 'permission-request'; requestId: string; request: RequestPermissionRequest }
  | { kind: 'assistant-items'; turnId: string; mode: 'append' | 'replace'; items: MessageContent[] }
  | {
      kind: 'user-status';
      turnId: string;
      status: SessionTurnStatus;
      cancellationReason?: 'user_stop' | 'machine_update';
      requeueUndelivered?: boolean;
      onlyPendingApply?: boolean;
      /** Settle only input no execution has claimed: every copy is still pending or seen. */
      onlyAwaitingStart?: boolean;
      deliveredSteer?: boolean;
      /** Clear any previously stamped `_lodyDeliveryKind: 'steer'` marker when restoring PA dispatchability. */
      clearDeliveredSteer?: boolean;
      /** Execution-owned steer projection cannot regress a terminal or ordinary input. */
      steerProjection?: boolean;
    }
  | {
      kind: 'finish-assistant';
      turnId?: string;
      endedAt: number;
      permissionWaitMs?: number;
      force?: boolean;
    }
  | {
      kind: 'assistant-token-usage';
      turnId: string;
      /** Adds to the stored total, so a reopened or late-reporting turn keeps summing. */
      add: SessionTurnTokenUsage;
    }
  | { kind: 'upsert-turn'; turn: SessionEntry; beforeTurnId?: string; beforeLastUser?: boolean }
  | { kind: 'remove-turn'; turnId: string }
  | { kind: 'agent-warning'; turn: SessionEntry; message: string }
  | {
      kind: 'image-backfilled';
      localImageId: string;
      machineId: string;
      image: import('../ai').SessionImagePayload;
    }
  | {
      kind: 'file-backfilled';
      fileId: string;
      relayFileId: string;
      encryption?: import('../encrypted-attachment').EncryptedAttachment;
    }
  | {
      kind: 'pa-delivery';
      turnId: string;
      paDelivery: PaDeliveryState;
    }
  | {
      kind: 'pa-say-meta';
      turnId: string;
      toolCallId?: string;
      paSay: PaSayPayload;
    }
  | {
      kind: 'pa-user-reaction';
      turnId: string;
      targetId: string;
      emoji: string;
      active: boolean;
    };

/** Which actions can be committed by reading exactly one body. */
export function historyActionTarget(action: HistoryAction): string | undefined {
  return action.kind === 'operation-batch-status' ||
    action.kind === 'assistant-items' ||
    action.kind === 'user-status' ||
    action.kind === 'finish-assistant' ||
    action.kind === 'assistant-file-diff' ||
    action.kind === 'assistant-token-usage' ||
    action.kind === 'pa-delivery' ||
    action.kind === 'pa-say-meta' ||
    action.kind === 'pa-user-reaction'
    ? action.turnId
    : undefined;
}

const REQUEUEABLE_USER_STATUSES: readonly (SessionTurnStatus | undefined)[] = [
  'pending_apply',
  'pending',
  'seen',
];
const STEER_PROJECTABLE_USER_STATUSES: readonly (SessionTurnStatus | undefined)[] = [
  'pending_apply',
  'processing',
];
const userStatusRank = (status: SessionTurnStatus | undefined) =>
  status === 'processing'
    ? 1
    : status === 'handled' ||
        status === 'failed' ||
        status === 'canceled' ||
        status === 'delivery_unknown'
      ? 2
      : 0;

/**
 * Concurrent producers can store one user turn twice. The last copy decides the
 * logical state, matching targeted reads; every eligible copy is kept in step.
 */
function applyUserStatus(
  history: SessionEntry[],
  action: Extract<HistoryAction, { kind: 'user-status' }>
): boolean {
  const copies = history.filter((t) => t.id === action.turnId && t.role === 'user');
  const canonical = copies.at(-1);
  if (!canonical) return action.requeueUndelivered === true;
  const write = (entry: SessionEntry) => {
    entry.status = action.status;
    if (action.status === 'canceled' && action.cancellationReason)
      entry.cancellationReason = action.cancellationReason;
    entry.read = action.status !== 'pending' && action.status !== 'pending_apply';
    if (action.deliveredSteer)
      entry.inputConfig = { ...entry.inputConfig, _lodyDeliveryKind: 'steer' };
    if (action.clearDeliveredSteer && entry.inputConfig?._lodyDeliveryKind === 'steer') {
      const { _lodyDeliveryKind: _removed, ...restConfig } = entry.inputConfig;
      entry.inputConfig = restConfig;
    }
  };
  if (action.steerProjection) {
    // A projection records a verdict; it never regresses a terminal or ordinary input.
    if (!STEER_PROJECTABLE_USER_STATUSES.includes(canonical.status)) return false;
    for (const copy of copies)
      if (STEER_PROJECTABLE_USER_STATUSES.includes(copy.status)) write(copy);
    return true;
  }
  if (action.onlyAwaitingStart) {
    if (copies.some((copy) => copy.status !== 'pending' && copy.status !== 'seen')) return false;
    for (const copy of copies) write(copy);
    return true;
  }
  if (action.requeueUndelivered || action.onlyPendingApply) {
    // Requeueing grants execution again: any copy that started or settled vetoes it.
    if (copies.some((copy) => !REQUEUEABLE_USER_STATUSES.includes(copy.status))) return false;
    if (action.onlyPendingApply && canonical.status !== 'pending_apply') return false;
    for (const copy of copies) if (copy.status === 'pending_apply') write(copy);
    return true;
  }
  write(canonical);
  const rank = userStatusRank(action.status);
  for (const copy of copies.slice(0, -1)) if (userStatusRank(copy.status) <= rank) write(copy);
  return true;
}

/** Called on a private writer draft at commit time. */
export function applyHistoryAction(
  history: SessionEntry[],
  action: HistoryAction
): {
  turns: SessionEntry[];
  matched: boolean;
} {
  switch (action.kind) {
    case 'assistant-file-diff': {
      const entry = [...history]
        .reverse()
        .find((t) => t.role === 'assistant' && (!action.turnId || t.id === action.turnId));
      if (!entry) return { turns: history, matched: false };
      if (action.change.kind === 'clear') Reflect.deleteProperty(entry, 'fileDiff');
      else entry.fileDiff = action.change.value;
      return { turns: history, matched: true };
    }

    case 'operation-progress': {
      const turns = planOperationProgress(
        history,
        action.operation,
        action.timestamp,
        action.statuses
      );
      return { turns, matched: turns !== history };
    }
    case 'operation-batch-status': {
      let matched = false;
      const turns = history.map((entry) => {
        if (entry.id !== action.turnId || entry.role !== 'system') return entry;
        const items = entry.items?.map((item) => {
          if (
            item.type !== 'operation_completion_batch' ||
            item.batchId !== action.batchId ||
            item.deliveryStatus === action.status
          )
            return item;
          matched = true;
          return { ...item, deliveryStatus: action.status };
        });
        return items === entry.items ? entry : { ...entry, items };
      });
      return { turns: matched ? turns : history, matched };
    }
    case 'operation-completion': {
      const turns = planOperationCompletion(history, action.operation, action.turn);
      return { turns, matched: turns !== history };
    }
    case 'upsert-goal': {
      let replaced = false;
      for (const entry of history)
        entry.items = entry.items?.flatMap<MessageContent>((item) => {
          if (item.type === 'goal' && item.threadId === action.goal.threadId) {
            replaced = true;
            return [action.goal];
          }
          return item.type === 'goal' && item.status === 'cleared' ? [] : [item];
        });
      if (!replaced) {
        let target =
          history.find((t) => t.id === action.targetTurnId && t.role === 'assistant') ??
          [...history]
            .reverse()
            .find(
              (t) => t.role === 'assistant' && t.finished !== true && typeof t.endedAt !== 'number'
            );
        if (!target) {
          target = action.fallback;
          history.push(target);
        }
        target.items = [...(target.items ?? []), action.goal];
      }
      return { turns: history, matched: true };
    }
    case 'clear-goal': {
      let matched = false;
      for (const entry of history)
        for (const item of entry.items ?? [])
          if (
            item.type === 'goal' &&
            item.threadId === action.threadId &&
            item.status !== 'cleared'
          ) {
            item.status = 'cleared';
            item.updatedAt = action.updatedAt;
            matched = true;
          }
      return { turns: history, matched };
    }
    case 'permission-request': {
      let ownerFound = false;
      let matched = false;
      for (const entry of history)
        entry.items = entry.items?.map((item) => {
          if (item.type !== 'tool_call' || item.toolCallId !== action.request.toolCall.toolCallId)
            return item;
          ownerFound = true;
          if (entry.finished === true || typeof entry.endedAt === 'number') return item;
          matched = true;
          return mergeToolCallWithPermission(item, action.requestId, action.request);
        });
      const last = history.at(-1);
      if (
        !ownerFound &&
        last?.role === 'assistant' &&
        last.finished !== true &&
        typeof last.endedAt !== 'number'
      ) {
        last.items = [
          ...(last.items ?? []),
          buildToolCallFromPermissionRequest(action.requestId, action.request),
        ];
        matched = true;
      }
      return { turns: history, matched };
    }
    case 'assistant-items': {
      const entry = history.find((t) => t.id === action.turnId && t.role === 'assistant');
      if (!entry) return { turns: history, matched: false };
      if (action.mode === 'append') {
        entry.items = [...(entry.items ?? []), ...action.items];
      } else {
        const prevItems = entry.items ?? [];
        const prevAuthoritativeByToolCallId = new Map<
          string,
          ReturnType<typeof parsePaSayFromMeta>
        >();
        for (const prevItem of prevItems) {
          if (prevItem.type !== 'tool_call') continue;
          const prevSay = parsePaSayFromMeta(prevItem._meta);
          if (prevSay && !isProvisionalPaSay(prevSay, prevItem.toolCallId)) {
            prevAuthoritativeByToolCallId.set(prevItem.toolCallId, prevSay);
          }
        }

        const mergedItems: MessageContent[] = action.items.map((item) => {
          if (item.type !== 'tool_call') return item;
          const prevSay = prevAuthoritativeByToolCallId.get(item.toolCallId);
          if (!prevSay) return item;
          const incomingSay = extractPaSayFromToolCall(item);
          if (incomingSay && !isProvisionalPaSay(incomingSay, item.toolCallId)) {
            return item;
          }
          return {
            ...item,
            _meta: stampPaSayOntoMeta(item._meta, prevSay),
          };
        });

        const presentAuthoritativeSpokeIds = new Set<string>();
        const presentToolCallIds = new Set<string>();
        for (const item of mergedItems) {
          if (item.type !== 'tool_call') continue;
          presentToolCallIds.add(item.toolCallId);
          const parsed = extractPaSayFromToolCall(item);
          if (parsed && !isProvisionalPaSay(parsed, item.toolCallId)) {
            presentAuthoritativeSpokeIds.add(parsed.spokeId);
          }
        }

        const findItemIndex = (
          items: readonly MessageContent[],
          candidate: MessageContent
        ): number => {
          if (candidate.type !== 'tool_call') return -1;
          const candidateSpokeId = parsePaSayFromMeta(candidate._meta)?.spokeId;
          return items.findIndex((item) => {
            if (item.type !== 'tool_call') return false;
            if (item.toolCallId === candidate.toolCallId) return true;
            if (candidateSpokeId) {
              const itemSay = extractPaSayFromToolCall(item);
              if (itemSay?.spokeId === candidateSpokeId) return true;
            }
            return false;
          });
        };

        for (let prevIdx = 0; prevIdx < prevItems.length; prevIdx += 1) {
          const prevItem = prevItems[prevIdx]!;
          if (prevItem.type !== 'tool_call') continue;
          const prevSay = parsePaSayFromMeta(prevItem._meta);
          if (!prevSay || isProvisionalPaSay(prevSay, prevItem.toolCallId)) continue;
          if (
            presentAuthoritativeSpokeIds.has(prevSay.spokeId) ||
            presentToolCallIds.has(prevItem.toolCallId)
          ) {
            continue;
          }
          if (prevItem.toolCallId.startsWith('pa_say_')) {
            const prevSig = paSayContentSignature(prevSay);
            const matchingProvisionalIdx = mergedItems.findIndex((candidate) => {
              if (candidate.type !== 'tool_call' || candidate.status === 'failed') return false;
              if (candidate.toolCallId.startsWith('pa_say_') || !isPaSayToolCall(candidate)) {
                return false;
              }
              const candidateMetaSay = parsePaSayFromMeta(candidate._meta);
              if (candidateMetaSay && !isProvisionalPaSay(candidateMetaSay, candidate.toolCallId)) {
                return false;
              }
              const candidateSay = candidateMetaSay ?? extractPaSayFromToolCall(candidate);
              return candidateSay !== null && paSayContentSignature(candidateSay) === prevSig;
            });
            if (matchingProvisionalIdx >= 0) {
              const matched = mergedItems[matchingProvisionalIdx] as Extract<
                MessageContent,
                { type: 'tool_call' }
              >;
              mergedItems[matchingProvisionalIdx] = {
                ...matched,
                _meta: stampPaSayOntoMeta(matched._meta, prevSay),
              };
              presentAuthoritativeSpokeIds.add(prevSay.spokeId);
              continue;
            }
          }
          let insertAt = 0;
          for (let back = prevIdx - 1; back >= 0; back -= 1) {
            const anchorIdx = findItemIndex(mergedItems, prevItems[back]!);
            if (anchorIdx >= 0) {
              insertAt = anchorIdx + 1;
              break;
            }
          }
          mergedItems.splice(insertAt, 0, {
            ...prevItem,
            _meta: stampPaSayOntoMeta(prevItem._meta, prevSay),
          });
          presentAuthoritativeSpokeIds.add(prevSay.spokeId);
          presentToolCallIds.add(prevItem.toolCallId);
        }

        entry.items = mergedItems;
      }
      return { turns: history, matched: true };
    }
    case 'user-status':
      return { turns: history, matched: applyUserStatus(history, action) };
    case 'finish-assistant': {
      const matched = history.some(
        (t) => t.role === 'assistant' && (!action.turnId || t.id === action.turnId)
      );
      return { turns: markAssistantTurnFinished(history, action), matched };
    }
    case 'assistant-token-usage': {
      const entry = history.find((t) => t.role === 'assistant' && t.id === action.turnId);
      if (!entry) return { turns: history, matched: false };
      entry.tokenUsage = addSessionTurnTokenUsage(
        readSessionTurnTokenUsage(entry.tokenUsage),
        action.add
      );
      return { turns: history, matched: true };
    }
    case 'remove-turn':
      return {
        turns: history.filter((t) => t.id !== action.turnId),
        matched: history.some((t) => t.id === action.turnId),
      };
    case 'upsert-turn': {
      const index = history.findIndex((t) => t.id === action.turn.id);
      if (index >= 0) history[index] = action.turn;
      else {
        const before = action.beforeLastUser
          ? history.map((t) => t.role).lastIndexOf('user')
          : history.findIndex((t) => t.id === action.beforeTurnId);
        history.splice(before >= 0 ? before : history.length, 0, action.turn);
      }
      return { turns: history, matched: true };
    }
    case 'agent-warning': {
      if (
        history.some((t) =>
          t.items?.some(
            (item) =>
              item.type === 'system_notice' &&
              item.name === 'agent_warning' &&
              item.meta?.message === action.message
          )
        )
      )
        return { turns: history, matched: false };
      return { turns: [...history, action.turn], matched: true };
    }
    case 'image-backfilled': {
      let matched = false;
      for (const entry of history)
        for (const item of [...(entry.items ?? []), ...(entry.inputConfig?.inputBlocks ?? [])]) {
          if (
            item.type === 'image' &&
            item.localImageId === action.localImageId &&
            item.machineId === action.machineId &&
            item.storageSessionId === action.image.storageSessionId &&
            item.transport === 'local'
          ) {
            Object.assign(item, action.image);
            matched = true;
          }
        }
      return { turns: history, matched };
    }
    case 'file-backfilled': {
      let matched = false;
      for (const entry of history)
        for (const item of entry.items ?? []) {
          if (item.type === 'file' && item.fileId === action.fileId && item.transport === 'local') {
            item.fileId = action.relayFileId;
            if (action.encryption) item.encryption = action.encryption;
            item.transport = 'r2';
            delete item.machineId;
            matched = true;
          }
        }
      return { turns: history, matched };
    }
    case 'pa-delivery': {
      let matched = false;
      for (const entry of history) {
        if (entry.id !== action.turnId) continue;
        entry.paDelivery = action.paDelivery;
        matched = true;
      }
      return { turns: history, matched };
    }
    case 'pa-say-meta': {
      const target = history.find((entry) => entry.id === action.turnId);
      if (!target) return { turns: history, matched: false };
      target.items ??= [];
      const bySpokeId = target.items.find(
        (item): item is Extract<MessageContent, { type: 'tool_call' }> =>
          item.type === 'tool_call' &&
          parsePaSayFromMeta(item._meta)?.spokeId === action.paSay.spokeId
      );
      const byToolCallId =
        !bySpokeId && action.toolCallId !== undefined
          ? target.items.find(
              (item): item is Extract<MessageContent, { type: 'tool_call' }> =>
                item.type === 'tool_call' && item.toolCallId === action.toolCallId
            )
          : undefined;
      let byProvisional: Extract<MessageContent, { type: 'tool_call' }> | undefined;
      if (!bySpokeId && !byToolCallId && action.toolCallId === undefined) {
        const provisionalCandidates: Array<{
          item: Extract<MessageContent, { type: 'tool_call' }>;
          payload: PaSayPayload | null;
          isInProgress: boolean;
        }> = [];
        const existingSynthetics: PaSayPayload[] = [];
        for (let idx = 0; idx < target.items.length; idx += 1) {
          const item = target.items[idx]!;
          if (item.type !== 'tool_call' || item.status === 'failed') continue;
          const existingMetaSay = parsePaSayFromMeta(item._meta);
          if (item.toolCallId.startsWith('pa_say_')) {
            if (existingMetaSay) existingSynthetics.push(existingMetaSay);
            continue;
          }
          if (!isPaSayToolCall(item)) continue;
          if (existingMetaSay && !isProvisionalPaSay(existingMetaSay, item.toolCallId)) {
            continue;
          }
          const extracted = extractPaSayFromToolCall(item) ?? existingMetaSay;
          provisionalCandidates.push({
            item,
            payload: extracted,
            isInProgress: item.status !== 'completed',
          });
        }
        const pairedBySynthetic = new Set<number>();
        for (const syntheticSay of existingSynthetics) {
          const available = provisionalCandidates
            .map((candidate, idx) => ({ idx, candidate }))
            .filter(({ idx }) => !pairedBySynthetic.has(idx));
          const matchedLocal = selectProvisionalPaSayMatchIndex(
            available.map(({ candidate }) => candidate),
            syntheticSay,
            { allowPrefix: false }
          );
          if (matchedLocal >= 0) {
            pairedBySynthetic.add(available[matchedLocal]!.idx);
          }
        }
        const unclaimedCandidates = provisionalCandidates.filter(
          (_, idx) => !pairedBySynthetic.has(idx)
        );
        const matchIdx = selectProvisionalPaSayMatchIndex(unclaimedCandidates, action.paSay, {
          allowPrefix: true,
          allowSoleEmptyInProgress: true,
        });
        if (matchIdx >= 0) {
          byProvisional = unclaimedCandidates[matchIdx]!.item;
        }
      }
      const existing = bySpokeId ?? byToolCallId ?? byProvisional;
      const targetTurnMs = Date.parse(target.timestamp);
      let maxPriorSayMs = Number.NaN;
      for (const item of target.items) {
        if (item === existing) break;
        if (item.type !== 'tool_call') continue;
        const priorSay = parsePaSayFromMeta(item._meta);
        if (!priorSay?.timestamp) continue;
        const priorMs = Date.parse(priorSay.timestamp);
        if (
          Number.isFinite(priorMs) &&
          (!Number.isFinite(maxPriorSayMs) || priorMs > maxPriorSayMs)
        ) {
          maxPriorSayMs = priorMs;
        }
      }

      const resolveMonotonicTimestamp = (
        preferredStr: string | undefined,
        fallbackStr: string | undefined
      ): string | undefined => {
        const preferredMs = preferredStr ? Date.parse(preferredStr) : Number.NaN;
        const fallbackMs = fallbackStr ? Date.parse(fallbackStr) : Number.NaN;
        const usePreferred =
          Number.isFinite(preferredMs) &&
          (!Number.isFinite(targetTurnMs) || preferredMs >= targetTurnMs) &&
          (!Number.isFinite(fallbackMs) || preferredMs <= fallbackMs);
        let chosenStr = usePreferred ? preferredStr : fallbackStr;
        let chosenMs = usePreferred ? preferredMs : fallbackMs;
        if (
          Number.isFinite(maxPriorSayMs) &&
          Number.isFinite(chosenMs) &&
          chosenMs < maxPriorSayMs
        ) {
          chosenMs = maxPriorSayMs + 1;
          chosenStr = new Date(chosenMs).toISOString();
        }
        return chosenStr;
      };

      if (existing) {
        const existingMetaLody =
          existing._meta &&
          typeof existing._meta === 'object' &&
          'lody' in existing._meta &&
          existing._meta.lody &&
          typeof existing._meta.lody === 'object'
            ? (existing._meta.lody as Record<string, unknown>)
            : undefined;
        const existingSiblingTs =
          typeof existingMetaLody?.paSayTimestamp === 'string' &&
          existingMetaLody.paSayTimestamp.trim().length > 0
            ? existingMetaLody.paSayTimestamp.trim()
            : undefined;
        const existingRecordedTs =
          typeof existing.recordedAtMs === 'number' && Number.isFinite(existing.recordedAtMs)
            ? new Date(existing.recordedAtMs).toISOString()
            : undefined;
        const existingTs =
          parsePaSayFromMeta(existing._meta)?.timestamp ?? existingSiblingTs ?? existingRecordedTs;
        const resolvedTimestamp = resolveMonotonicTimestamp(existingTs, action.paSay.timestamp);
        const finalPayload: PaSayPayload = {
          ...action.paSay,
          ...(resolvedTimestamp ? { timestamp: resolvedTimestamp } : {}),
        };
        existing._meta = stampPaSayOntoMeta(existing._meta, finalPayload);
        return { turns: history, matched: true };
      }
      const resolvedTimestamp = resolveMonotonicTimestamp(undefined, action.paSay.timestamp);
      const finalPayload: PaSayPayload = {
        ...action.paSay,
        ...(resolvedTimestamp ? { timestamp: resolvedTimestamp } : {}),
      };
      const readable = finalPayload.parts.join('\n\n') || finalPayload.react || 'ok';
      target.items.push({
        type: 'tool_call',
        toolCallId: action.toolCallId ?? `pa_say_${finalPayload.spokeId}`,
        toolName: 'lody_pa_say',
        title: 'lody_pa_say',
        status: 'completed',
        content: [{ type: 'content', content: { type: 'text', text: readable } }],
        _meta: stampPaSayOntoMeta(undefined, finalPayload),
      });
      return { turns: history, matched: true };
    }
    case 'pa-user-reaction': {
      const target = history.find((entry) => entry.id === action.turnId);
      if (!target) return { turns: history, matched: false };
      const emoji = action.emoji.trim();
      const targetId = action.targetId.trim();
      if (!emoji || !targetId) return { turns: history, matched: false };
      const currentMap =
        target.paReactions && typeof target.paReactions === 'object'
          ? { ...target.paReactions }
          : {};
      const prevList = Array.isArray(currentMap[targetId]) ? [...currentMap[targetId]] : [];
      if (action.active) {
        if (prevList.includes(emoji)) return { turns: history, matched: true };
        if (prevList.length < 24) prevList.push(emoji);
        currentMap[targetId] = prevList;
        target.paReactions = currentMap;
      } else {
        const nextList = prevList.filter((item) => item !== emoji);
        if (nextList.length === prevList.length) return { turns: history, matched: true };
        if (nextList.length > 0) {
          currentMap[targetId] = nextList;
        } else {
          delete currentMap[targetId];
        }
        if (Object.keys(currentMap).length > 0) {
          target.paReactions = currentMap;
        } else {
          Reflect.deleteProperty(target, 'paReactions');
        }
      }
      return { turns: history, matched: true };
    }
  }
  const unreachable: never = action;
  throw new Error('Unsupported history action', { cause: unreachable });
}

enablePatches();
const actionImmer = new Immer({ autoFreeze: false, useStrictShallowCopy: true });
/** Private write planning; the established mutating action semantics stay shared. */
export function planHistoryAction(
  history: SessionEntry[],
  action: HistoryAction
): {
  turns: SessionEntry[];
  matched: boolean;
  changes: AgentHistoryMutationPath[];
} {
  const owned = structuredClone(action);
  let matched = false,
    patches: Patch[] = [];
  const turns = actionImmer.produce(
    history,
    (draft) => {
      const result = applyHistoryAction(draft as SessionEntry[], owned);
      matched = result.matched;
      if (result.turns === draft) return;
      for (const [index, entry] of result.turns.entries()) {
        const current = draft[index];
        if (!current || current.id !== entry.id) {
          draft[index] = entry;
          continue;
        }
        for (const key of new Set([...Object.keys(current), ...Object.keys(entry)])) {
          if (Reflect.get(current, key) === Reflect.get(entry, key)) continue;
          if (Object.hasOwn(entry, key)) Reflect.set(current, key, Reflect.get(entry, key));
          else Reflect.deleteProperty(current, key);
        }
      }
      draft.length = result.turns.length;
    },
    (recorded) => {
      patches = recorded;
    }
  );
  const changes: AgentHistoryMutationPath[] = [];
  for (const patch of patches) {
    const index = patch.path[0];
    const entry = typeof index === 'number' ? turns[index] : undefined;
    if (entry) changes.push({ turnId: entry.id, path: patch.path.slice(1) });
  }
  return { turns, matched, changes };
}
