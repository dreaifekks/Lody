import { createContext, useContext } from 'react';
import type { PaMessageStyle, PaReplyTo } from '@lody/shared';

export interface PaToggleReactionInput {
  turnId: string;
  targetId: string;
  quote: string;
  emoji: string;
  active: boolean;
}

export interface PaConversationContextValue {
  readonly isPa: true;
  readonly messageStyle: PaMessageStyle;
  readonly displayName: string;
  readonly avatar: string;
  readonly quickReactions: readonly string[];
  readonly reactionsByTargetId: ReadonlyMap<string, string[]>;
  readonly userReactionsByTargetId: ReadonlyMap<string, string[]>;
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

export const PaConversationContext = createContext<PaConversationContextValue | null>(null);

export function usePaConversationContext(): PaConversationContextValue | null {
  return useContext(PaConversationContext);
}
