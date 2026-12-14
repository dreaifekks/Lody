// @vitest-environment jsdom
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { flushSync } from 'react-dom';
import { createRoot, type Root } from 'react-dom/client';
import { createStore, Provider } from 'jotai';
import {
  countUpdatedItemRoots,
  getVisibleUpdatedItems,
  UPDATED_BUCKET_PREVIEW_MAX,
  SidebarUpdatedSessionList,
  sortUpdatedItems,
  updatedBucketOverflowsPreview,
  type SidebarUpdatedItem,
} from '../src/components/sidebar-updated-session-list';
import { sidebarCollapsedOpenedBySessionsAtom } from '../src/atoms/focus-layer';
import { setConversationOnScreenAtom } from '../src/atoms/low-stimulus-seen';
import {
  experimentalFeaturesEnabledAtom,
  lowStimulusExperimentEnabledAtom,
} from '../src/atoms/settings';
import { sidebarShowBranchNamesAtom } from '../src/atoms/sidebar-state';
import { initI18n } from '../src/i18n';

function makeItem(overrides: Partial<SidebarUpdatedItem> & { id: string }): SidebarUpdatedItem {
  return {
    kind: 'chat',
    title: `Session ${overrides.id}`,
    sectionLabel: 'Chats',
    latestMessageAt: '2026-04-22T00:00:00.000Z',
    ...overrides,
  };
}

/** Opener + three opened independent Sessions, plus one unrelated row. */
function makeOpenerItems(): SidebarUpdatedItem[] {
  return [
    makeItem({ id: 'opener', latestMessageAt: '2026-04-22T10:00:00.000Z' }),
    makeItem({
      id: 'opened-1',
      openedBySessionId: 'opener',
      isWorking: true,
      latestMessageAt: '2026-04-22T09:30:00.000Z',
    }),
    makeItem({
      id: 'opened-2',
      openedBySessionId: 'opener',
      hasUnreadMessages: true,
      latestMessageAt: '2026-04-22T09:20:00.000Z',
    }),
    makeItem({
      id: 'opened-3',
      openedBySessionId: 'opener',
      latestMessageAt: '2026-04-22T09:10:00.000Z',
    }),
    makeItem({ id: 'unrelated', latestMessageAt: '2026-04-22T08:00:00.000Z' }),
  ];
}

describe('updated bucket opened-by tree', () => {
  it('ranks an opener by its freshest opened session, keeping Updated truly recency-ordered', () => {
    // The opener itself is the oldest row in the list, but it opened the newest
    // one — the whole group must still sort above the mid-aged standalone row.
    const ordered = sortUpdatedItems([
      makeItem({ id: 'standalone', latestMessageAt: '2026-04-22T09:00:00.000Z' }),
      makeItem({ id: 'stale-opener', latestMessageAt: '2026-04-20T00:00:00.000Z' }),
      makeItem({
        id: 'fresh-opened',
        openedBySessionId: 'stale-opener',
        latestMessageAt: '2026-04-22T11:00:00.000Z',
      }),
    ]);

    expect(getVisibleUpdatedItems(ordered, true, 0).map((item) => item.id)).toEqual([
      'stale-opener',
      'fresh-opened',
      'standalone',
    ]);
  });

  it('leaves an opened session top-level when its opener is in another section', () => {
    // Mirrors the pinned/updated split: this list holds the opened Session only.
    const ordered = sortUpdatedItems([
      makeItem({ id: 'opened', openedBySessionId: 'pinned-opener' }),
      makeItem({ id: 'other' }),
    ]);
    expect(getVisibleUpdatedItems(ordered, true, 0).map((item) => item.id)).toEqual([
      'opened',
      'other',
    ]);
    expect(countUpdatedItemRoots(ordered)).toBe(2);
  });

  it('measures the preview threshold in top-level rows', () => {
    const openerGroup = sortUpdatedItems([
      makeItem({ id: 'opener' }),
      ...Array.from({ length: UPDATED_BUCKET_PREVIEW_MAX }, (_unused, index) =>
        makeItem({ id: `opened-${index}`, openedBySessionId: 'opener' })
      ),
    ]);
    expect(updatedBucketOverflowsPreview(openerGroup)).toBe(false);
    expect(getVisibleUpdatedItems(openerGroup, true, 0)).toHaveLength(
      UPDATED_BUCKET_PREVIEW_MAX + 1
    );

    const flat = sortUpdatedItems(
      Array.from({ length: UPDATED_BUCKET_PREVIEW_MAX + 1 }, (_unused, index) =>
        makeItem({ id: `flat-${index}` })
      )
    );
    expect(updatedBucketOverflowsPreview(flat)).toBe(true);
    expect(getVisibleUpdatedItems(flat, true, 0)).toHaveLength(UPDATED_BUCKET_PREVIEW_MAX);
  });
});

describe('SidebarUpdatedSessionList opened-by rendering', () => {
  let root: Root | undefined;
  let container: HTMLDivElement | undefined;

  beforeEach(async () => {
    await initI18n('en');
  });

  afterEach(() => {
    if (root) {
      flushSync(() => {
        root?.unmount();
      });
    }
    root = undefined;
    container?.remove();
    container = undefined;
    localStorage.clear();
    vi.restoreAllMocks();
  });

  it('exposes loading instead of presenting an empty sidebar to assistive technology', () => {
    render([], { isLoading: true });
    expect(container?.querySelector('[role="status"]')?.textContent?.trim()).toBeTruthy();
    flushSync(() =>
      root?.render(
        <SidebarUpdatedSessionList
          items={[]}
          now={new Date('2026-04-22T12:00:00.000Z')}
          selectedItemId={null}
          onSelectItem={() => {}}
        />
      )
    );
    expect(container?.querySelector('[role="status"]')).toBeNull();
  });

  function render(
    items: SidebarUpdatedItem[],
    options: {
      isLoading?: boolean;
      collapsed?: Record<string, boolean>;
      selectedItemId?: string;
      lowStimulus?: boolean;
      showBranchNames?: boolean;
      showProjectContext?: boolean;
    } = {}
  ) {
    const store = createStore();
    store.set(sidebarCollapsedOpenedBySessionsAtom, options.collapsed ?? {});
    store.set(experimentalFeaturesEnabledAtom, options.lowStimulus === true);
    store.set(lowStimulusExperimentEnabledAtom, options.lowStimulus === true);
    store.set(sidebarShowBranchNamesAtom, options.showBranchNames ?? false);
    const onSelectItem = vi.fn();
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);

    const show = (list: SidebarUpdatedItem[]) =>
      flushSync(() => {
        root?.render(
          React.createElement(
            Provider,
            { store },
            React.createElement(SidebarUpdatedSessionList, {
              items: list,
              isLoading: options.isLoading,
              now: new Date('2026-04-22T12:00:00.000Z'),
              selectedItemId: options.selectedItemId ?? null,
              showProjectContext: options.showProjectContext,
              onSelectItem,
            })
          )
        );
      });
    show(items);

    return { onSelectItem, store, show };
  }

  function trunkVariantOf(id: string): string | null | undefined {
    const row = container?.querySelector(`[data-sidebar-updated-id="${id}"]`);
    return row
      ?.querySelector('[data-session-tree-connector="trunk"]')
      ?.getAttribute('data-session-tree-connector-variant');
  }

  function depthOf(id: string): string | null | undefined {
    const row = container?.querySelector(`[data-sidebar-updated-id="${id}"]`);
    return row?.closest('[data-session-tree-depth]')?.getAttribute('data-session-tree-depth');
  }

  it('indents opened sessions under their opener', () => {
    render(makeOpenerItems());
    expect(depthOf('opener')).toBe('0');
    expect(depthOf('opened-1')).toBe('1');
    expect(depthOf('opened-3')).toBe('1');
    expect(depthOf('unrelated')).toBe('0');
  });

  it('renders one disclosure toggle on the opener and collapses on click', () => {
    const { onSelectItem } = render(makeOpenerItems());
    const toggles = container?.querySelectorAll('[data-session-opened-by-toggle]') ?? [];
    expect(toggles).toHaveLength(1);

    flushSync(() => {
      toggles[0]?.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
    });

    expect(container?.querySelector('[data-sidebar-updated-id="opener"]')).not.toBeNull();
    expect(container?.querySelector('[data-sidebar-updated-id="opened-1"]')).toBeNull();
    // Toggling the tree must never navigate.
    expect(onSelectItem).not.toHaveBeenCalled();
  });

  it('keeps the disclosure under the pointer: an opener row never swaps it for ⋯', () => {
    render(makeOpenerItems());
    const opener = container?.querySelector('[data-sidebar-updated-id="opener"]');
    const toggle = opener?.querySelector('[data-session-opened-by-toggle]');
    expect(toggle).not.toBeNull();
    // More actions lives in the trailing slot, never competing with the leading disclosure.
    expect(toggle?.parentElement?.querySelector('button[aria-label="More actions"]')).toBeNull();
  });

  it('keeps the connectors on a working or unread child and puts status at the row end', () => {
    // `opened-1` is working and `opened-2` is unread: the rows most likely to be
    // watched are exactly the ones that used to lose their ├/└ to a status mark.
    render(makeOpenerItems());

    const rowOf = (id: string) => container?.querySelector(`[data-sidebar-updated-id="${id}"]`);

    for (const id of ['opened-1', 'opened-2', 'opened-3']) {
      expect(
        rowOf(id)
          ?.querySelector('[data-session-row-leading-slot]')
          ?.querySelectorAll('[data-session-tree-connector]')
      ).toHaveLength(2);
    }

    expect(
      rowOf('opened-1')?.querySelector(
        '[data-session-row-end-slot] [data-session-working-indicator]'
      )
    ).not.toBeNull();
    expect(
      rowOf('opened-2')?.querySelector('[data-session-row-end-slot] [data-session-row-indicator]')
    ).not.toBeNull();
    expect(
      rowOf('opened-3')?.querySelector('[data-session-row-end-slot] [data-session-row-indicator]')
    ).toBeNull();
  });

  describe('low-stimulus mode', () => {
    const rowOf = (id: string) => container?.querySelector(`[data-sidebar-updated-id="${id}"]`);
    const markOf = (id: string) =>
      rowOf(id)?.querySelector('[data-session-row-end-slot] [data-session-row-indicator]');
    const family = (
      child: Partial<SidebarUpdatedItem>,
      opener: Partial<SidebarUpdatedItem> = {}
    ) => [
      makeItem({ id: 'opener', latestMessageAt: 1_000, lastReadAt: 1_000, ...opener }),
      makeItem({ id: 'opened', openedBySessionId: 'opener', latestMessageAt: 900, ...child }),
    ];

    it('folds opened sessions by default, keeping one disclosure on the opener', () => {
      render(makeOpenerItems(), { lowStimulus: true });
      expect(rowOf('opener')).not.toBeNull();
      expect(rowOf('opened-1')).toBeNull();
      expect(rowOf('unrelated')).not.toBeNull();

      flushSync(() => {
        rowOf('opener')
          ?.querySelector('[data-session-opened-by-toggle]')
          ?.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
      });
      expect(rowOf('opened-1')).not.toBeNull();
    });

    it('leaves an unfolded family to its rows, each with its own mark', () => {
      render(family({ hasUnreadMessages: true }, { lastReadAt: 950 }), {
        lowStimulus: true,
        collapsed: { opener: false },
      });
      expect(markOf('opener')).toBeNull();
      expect(markOf('opened')).not.toBeNull();
    });

    it('draws a hidden session waiting for the user on the opener', () => {
      render(family({ isWaitingPermission: true, isWorking: true }), { lowStimulus: true });
      expect(markOf('opener')?.querySelector('.lucide-hand')).not.toBeNull();
    });

    it('draws a hidden running session on the opener', () => {
      render(family({ isWorking: true }), { lowStimulus: true });
      expect(markOf('opener')?.querySelector('[data-session-working-indicator]')).not.toBeNull();
    });

    it('drops a hidden unread the read of the opener covers, and keeps a newer one', () => {
      render(family({ hasUnreadMessages: true, latestMessageAt: 900 }), { lowStimulus: true });
      expect(markOf('opener')).toBeNull();

      flushSync(() => root?.unmount());
      container?.remove();
      render(family({ hasUnreadMessages: true, latestMessageAt: 1_100 }), { lowStimulus: true });
      expect(markOf('opener')).not.toBeNull();
    });

    it('clears newer hidden output once the opener has been on screen, until more follows', () => {
      // A receipt stops at the opener's own last message (1_000), whenever it was read.
      const newer = (latestMessageAt: number) =>
        family({ hasUnreadMessages: true, latestMessageAt });
      const { store, show } = render(newer(1_100), { lowStimulus: true });
      expect(markOf('opener')).not.toBeNull();

      flushSync(() => store.set(setConversationOnScreenAtom, 'opener', true, 1_200));
      expect(markOf('opener')).toBeNull();
      show(newer(1_250));
      expect(markOf('opener')).toBeNull();

      flushSync(() => store.set(setConversationOnScreenAtom, 'opener', false, 1_300));
      expect(markOf('opener')).toBeNull();
      show(newer(1_400));
      expect(markOf('opener')).not.toBeNull();
    });

    it('without the mode, an opener folded by the user draws what it hides as it is', () => {
      render(family({ isWaitingPermission: true }), { collapsed: { opener: true } });
      expect(rowOf('opened')).toBeNull();
      expect(markOf('opener')?.querySelector('.lucide-hand')).not.toBeNull();

      // Output the opener read covers still counts: only the mode narrows it.
      flushSync(() => root?.unmount());
      container?.remove();
      render(family({ hasUnreadMessages: true, latestMessageAt: 900 }), {
        collapsed: { opener: true },
      });
      expect(markOf('opener')?.querySelector('[data-session-unread-dot]')).not.toBeNull();
    });
  });

  it('offers collapse from the opener context menu', () => {
    render(makeOpenerItems());
    const opener = container?.querySelector('[data-sidebar-updated-id="opener"]');

    flushSync(() => {
      opener?.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
    });

    const collapseItem = Array.from(document.querySelectorAll('[role="menuitem"]')).find((item) =>
      item.textContent?.includes('Hide opened sessions')
    );
    expect(collapseItem).toBeDefined();

    flushSync(() => {
      collapseItem?.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
    });

    expect(container?.querySelector('[data-sidebar-updated-id="opened-1"]')).toBeNull();
  });

  it('routes an opener action through the root Session and restores its child Tab', () => {
    const { onSelectItem } = render([
      makeItem({ id: 'root' }),
      makeItem({
        id: 'opened-from-tab',
        openedBySessionId: 'child-tab',
        openedByRowSessionId: 'root',
      }),
    ]);
    const opened = container?.querySelector('[data-sidebar-updated-id="opened-from-tab"]');

    flushSync(() => {
      opened?.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
    });
    const openerItem = Array.from(document.querySelectorAll('[role="menuitem"]')).find((item) =>
      item.textContent?.includes('Go to Opener Session')
    );
    flushSync(() => {
      openerItem?.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
    });

    expect(onSelectItem).toHaveBeenCalledWith('root', 'child-tab');
  });

  it("sizes the first child's connector to the opener's rendered height under Show Branch", () => {
    // Show Branch is on, but the chat opener draws no meta line: the trunk
    // stays at the row boundary. The worktree opener's branch does draw one.
    render(
      [
        makeItem({ id: 'worktree-opener', kind: 'github', branchName: 'feat/tall' }),
        makeItem({ id: 'opened-tall', openedBySessionId: 'worktree-opener' }),
        makeItem({ id: 'chat-opener' }),
        makeItem({ id: 'opened-short', openedBySessionId: 'chat-opener' }),
      ],
      { showBranchNames: true }
    );
    expect(trunkVariantOf('opened-tall')).toBe('tall-opener');
    expect(trunkVariantOf('opened-short')).toBe('row');
  });

  it('climbs the second line when the opener renders a project line', () => {
    render([makeItem({ id: 'opener' }), makeItem({ id: 'opened', openedBySessionId: 'opener' })], {
      showProjectContext: true,
    });
    expect(trunkVariantOf('opened')).toBe('tall-opener');
  });

  it('renders an orphan opened session as a top-level row with no gutter', () => {
    render([makeItem({ id: 'orphan', openedBySessionId: 'elsewhere' }), makeItem({ id: 'plain' })]);
    expect(container?.querySelector('[data-session-tree-depth]')).toBeNull();
    expect(container?.querySelector('[data-sidebar-updated-id="orphan"]')).not.toBeNull();
  });
});
