import { createContext, useContext } from 'react';
import type { PaReplyTo } from '@lody/shared';

export interface PaConversationContextValue {
  readonly isPa: true;
  readonly reactionsByTargetId: ReadonlyMap<string, string[]>;
  readonly quoteLookupByTargetId: ReadonlyMap<string, { from: PaReplyTo['from']; quote: string }>;
  readonly onReplyTo: (target: PaReplyTo) => void;
  readonly onFlushHold: () => void;
  readonly onFocusTreeNode: (nodeId: string) => void;
}

export const PaConversationContext = createContext<PaConversationContextValue | null>(null);

export function usePaConversationContext(): PaConversationContextValue | null {
  return useContext(PaConversationContext);
}
