import {
  isAgentSwitchedEntry,
  isBoardMaintenanceTurnId,
  isPaFoldTurnId,
  isSessionRolloverTurnId,
  type SessionHistoryInput,
} from '@lody/shared';
import { parseSessionRolloverCommand } from '@/session/session-rollover-opening';

type PaHistoryIdentity = {
  readonly id?: unknown;
  readonly role?: unknown;
  readonly userTurnId?: unknown;
  readonly status?: unknown;
  readonly paDelivery?: unknown;
};

const isMaintenanceId = (id: string) =>
  isPaFoldTurnId(id) || isBoardMaintenanceTurnId(id) || isSessionRolloverTurnId(id);

export const isPendingPaInput = (row: PaHistoryIdentity) =>
  row.role === 'user' && (row.paDelivery === 'holding' || row.paDelivery === 'queued_mid_round');

/** A slash command is control input. It never advances the sealed conversation boundary. */
export function isPaRolloverCommand(entry: SessionHistoryInput): boolean {
  return (
    entry.role === 'user' &&
    entry.items?.length === 1 &&
    entry.items[0]?.type === 'text' &&
    parseSessionRolloverCommand(entry.items[0].text).matched
  );
}

/**
 * One positional partition for replay, sealing and expansion. A duplicate id
 * keeps its first position. A late reply belongs to the segment of its user.
 */
export function paSegmentPositions(
  rows: readonly PaHistoryIdentity[],
  bounds: {
    afterTurnId?: string;
    excludeTurnId?: string;
    startTurnId?: string;
    endTurnId?: string;
    mode?: 'seal' | 'replay';
  }
): number[] {
  const first = new Map<string, number>();
  for (const [index, row] of rows.entries()) {
    if (typeof row.id === 'string' && !first.has(row.id)) first.set(row.id, index);
  }
  const { afterTurnId, startTurnId, endTurnId, excludeTurnId } = bounds;
  // Missing coverage is never permission to replay the entire trunk.
  const start = Math.max(
    afterTurnId ? (first.get(afterTurnId) ?? rows.length) + 1 : 0,
    startTurnId ? (first.get(startTurnId) ?? rows.length) : 0
  );
  let end = Math.min(
    endTurnId ? (first.get(endTurnId) ?? -1) + 1 : rows.length,
    excludeTurnId ? (first.get(excludeTurnId) ?? rows.length) : rows.length
  );
  if (bounds.mode === 'seal') {
    for (let i = start; i < end; i++) {
      const row = rows[i];
      if (row?.role !== 'user' || typeof row.id !== 'string' || first.get(row.id) !== i) continue;
      if (
        isPendingPaInput(row) ||
        row.status === 'pending' ||
        row.status === 'seen' ||
        row.status === 'prepared' ||
        row.status === 'pending_apply'
      ) {
        end = i;
        break;
      }
    }
    // Keep an interleaved user/reply pair together on the unsealed side.
    for (let i = rows.length - 1; i >= end; i--) {
      const row = rows[i];
      if (
        row?.role !== 'assistant' ||
        typeof row.id !== 'string' ||
        first.get(row.id) !== i ||
        typeof row.userTurnId !== 'string'
      )
        continue;
      const owner = first.get(row.userTurnId);
      if (owner !== undefined && owner >= start && owner < end) end = owner;
    }
  }
  const selected: number[] = [];
  for (let i = start; i < end; i++) {
    const row = rows[i];
    if (!row || typeof row.id !== 'string' || first.get(row.id) !== i || isMaintenanceId(row.id))
      continue;
    if (row.role === 'system' && (bounds.mode !== 'replay' || !isAgentSwitchedEntry(row))) continue;
    if (row.role === 'assistant' && typeof row.userTurnId === 'string') {
      const owner = first.get(row.userTurnId);
      if (
        isMaintenanceId(row.userTurnId) ||
        row.userTurnId === excludeTurnId ||
        (owner !== undefined && (owner < start || owner >= end))
      )
        continue;
    }
    selected.push(i);
  }
  return selected;
}
