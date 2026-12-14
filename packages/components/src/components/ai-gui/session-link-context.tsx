'use client';

import { createContext, useContext, type ReactNode } from 'react';
import { useStore } from 'jotai';
import { currentWorkspaceIdAtom } from '@/atoms';
import { boardSessionNavigationAtom } from '../boards/board-session-navigation';
import { useStableCallback } from '@/hooks/use-stable-callback';
import {
  openAppActionDeepLink,
  openSessionDeepLink,
  openTodayDeepLink,
} from '@/lib/session-deep-link';
import {
  parseAppActionLink,
  parseSessionLink,
  type AppActionLink,
  type SessionLink,
  type TodayLink,
} from '@lody/shared/session-link';
import type { SessionId } from '@lody/shared';
import type { SessionNavigationTarget } from '@/lib/session-navigation';

/**
 * Recognize current resource links and historical session:// references.
 */
export function parseSessionLinkHref(href: string): SessionId | null {
  return (parseSessionLink(href)?.sessionId as SessionId | undefined) ?? null;
}

export function parseAppActionLinkHref(href: string): AppActionLink | null {
  if (!href.includes('://')) return null;
  return parseAppActionLink(href);
}

/**
 * Enables live in-workspace resource navigation (sessions, app actions, Today).
 * False outside a live workspace (share pages, settings), where chips render inert.
 */
const SessionLinkContext = createContext<
  ((target: SessionNavigationTarget & Pick<SessionLink, 'workspaceId'>) => void) | null
>(null);
const ResourceLinksEnabledContext = createContext<boolean>(false);

export function SessionLinkProvider({
  enabled,
  children,
}: {
  enabled: boolean;
  children: ReactNode;
}) {
  // Resource links always select their exact target, including in this workspace.
  // Ordinary related-session navigation may instead restore the last active tab.
  // Only panel/coordinator destinations are handled inside the mounted Board page.
  const store = useStore();
  const navigate = useStableCallback(
    (target: SessionNavigationTarget & Pick<SessionLink, 'workspaceId'>) => {
      const boardNavigation = store.get(boardSessionNavigationAtom);
      if (
        boardNavigation &&
        (!target.workspaceId || target.workspaceId === store.get(currentWorkspaceIdAtom)) &&
        boardNavigation.destination(target) !== 'page'
      ) {
        boardNavigation.open(target);
      } else openSessionDeepLink(target);
    }
  );
  return (
    <SessionLinkContext.Provider value={enabled ? navigate : null}>
      <ResourceLinksEnabledContext.Provider value={enabled}>
        {children}
      </ResourceLinksEnabledContext.Provider>
    </SessionLinkContext.Provider>
  );
}

export function useSessionLinkNavigator():
  | ((target: SessionNavigationTarget & Pick<SessionLink, 'workspaceId'>) => void)
  | null {
  return useContext(SessionLinkContext);
}

export function useAppActionLinkNavigator(): ((target: AppActionLink) => void) | null {
  return useContext(ResourceLinksEnabledContext) ? openAppActionDeepLink : null;
}

export function useTodayLinkNavigator(): ((target: TodayLink) => void) | null {
  return useContext(ResourceLinksEnabledContext) ? openTodayDeepLink : null;
}
