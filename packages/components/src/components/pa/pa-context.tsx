import { createContext, useContext } from 'react';
import type { PaMessageStyle, PaReactionsMap, PaReplyTo } from '@lody/shared';

export interface PaToggleReactionInput {
  turnId: string;
  targetId: string;
  quote: string;
  emoji: string;
  active: boolean;
}

export type PaOptimisticTurnReactions = ReadonlyMap<string, ReadonlyMap<string, boolean>>;

export interface PaConversationContextValue {
  readonly isPa: true;
  readonly messageStyle: PaMessageStyle;
  readonly displayName: string;
  readonly avatar: string;
  readonly quickReactions: readonly string[];
  readonly reactionsByTargetId: ReadonlyMap<string, string[]>;
  readonly userReactionsByTargetId: ReadonlyMap<string, string[]>;
  readonly optimisticUserReactionsByTurnId?: ReadonlyMap<string, PaOptimisticTurnReactions>;
  readonly usesPerTurnReactions?: boolean;
  readonly quoteLookupByTargetId: ReadonlyMap<string, { from: PaReplyTo['from']; quote: string }>;
  readonly userProfile?: {
    readonly name?: string | null;
    readonly image?: string | null;
  };
  readonly onReplyTo: (target: PaReplyTo) => void;
  readonly onToggleReaction: (input: PaToggleReactionInput) => void;
  readonly onFlushHold: () => void;
  readonly onFocusTreeNode: (nodeId: string) => void;
}

export function mergePaTurnUserReactions(
  baseReactions: PaReactionsMap | undefined,
  optimisticForTurn?: PaOptimisticTurnReactions,
  fallbackByTargetId?: ReadonlyMap<string, string[]>
): ReadonlyMap<string, string[]> {
  const merged = new Map<string, string[]>();
  if (fallbackByTargetId) {
    for (const [targetId, emojis] of fallbackByTargetId.entries()) {
      if (emojis.length > 0) merged.set(targetId, [...emojis]);
    }
  }
  if (baseReactions && typeof baseReactions === 'object') {
    for (const [targetId, emojis] of Object.entries(baseReactions)) {
      if (!Array.isArray(emojis) || emojis.length === 0) continue;
      const list = merged.get(targetId) ?? [];
      for (const emoji of emojis) {
        if (typeof emoji === 'string' && emoji.trim() && !list.includes(emoji)) {
          list.push(emoji);
        }
      }
      if (list.length > 0) merged.set(targetId, list);
    }
  }
  if (optimisticForTurn) {
    for (const [targetId, emojiStates] of optimisticForTurn.entries()) {
      const list = [...(merged.get(targetId) ?? [])];
      for (const [emoji, active] of emojiStates.entries()) {
        const idx = list.indexOf(emoji);
        if (active && idx === -1) {
          list.push(emoji);
        } else if (!active && idx !== -1) {
          list.splice(idx, 1);
        }
      }
      if (list.length > 0) {
        merged.set(targetId, list);
      } else {
        merged.delete(targetId);
      }
    }
  }
  return merged;
}

export const PaConversationContext = createContext<PaConversationContextValue | null>(null);

export function usePaConversationContext(): PaConversationContextValue | null {
  return useContext(PaConversationContext);
}
