// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { createStore, Provider } from 'jotai';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  getLodyMachinePresenceKey,
  getServerNow,
  type LodyPresenceInstanceId,
  type MachineId,
} from '@lody/shared';
import type { LanHubRole } from '@lody/shared/lan-hub-role';
import { lodyPresenceStatesAtom, lodyPresenceSyncStateAtom } from '../src/atoms/presence';
import {
  SidebarMachineHoverCard,
  SidebarMachineOfflinePill,
} from '../src/components/sidebar-machine-card';
import { SidebarSectionHeader } from '../src/components/sidebar-row-shared';
import { initI18n } from '../src/i18n';

const machineId = 'machine-sidebar-card' as MachineId;
const instanceId = 'instance-sidebar-card' as LodyPresenceInstanceId;

/** jsdom has no PointerEvent; React maps these mouse-shaped events. */
function pointer(type: string, target: EventTarget, init: MouseEventInit = {}) {
  target.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, ...init }));
}

describe('sidebar machine group', () => {
  let container: HTMLDivElement;
  let root: Root;
  let store: ReturnType<typeof createStore>;

  beforeEach(async () => {
    await initI18n('en');
    store = createStore();
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
    vi.useRealTimers();
  });

  const render = async (node: React.ReactNode) => {
    await act(async () => {
      root.render(<Provider store={store}>{node}</Provider>);
    });
  };

  it('marks only a known-offline machine, never one whose status is still unknown', async () => {
    await render(<SidebarMachineOfflinePill machineId={machineId} />);
    // Presence not synced yet: the machine must not flash "Offline".
    expect(container.textContent).toBe('');

    await act(async () => store.set(lodyPresenceSyncStateAtom, 'synced'));
    expect(container.textContent).toBe('Offline');

    // A fresh heartbeat: online is the resting state and shows nothing.
    await act(async () =>
      store.set(lodyPresenceStatesAtom, {
        [getLodyMachinePresenceKey(machineId, instanceId)]: {
          kind: 'machine',
          machineId,
          instanceId,
          updatedAt: getServerNow(),
        },
      })
    );
    expect(container.textContent).toBe('');
  });

  it("keeps the card off the header's action buttons, whose own menus open there", async () => {
    vi.useFakeTimers();
    store.set(lodyPresenceSyncStateAtom, 'synced');
    await render(
      <SidebarSectionHeader
        label="Ark"
        collapsed={false}
        onToggleCollapsed={() => undefined}
        toggleLabel="Toggle Ark"
        wrapToggle={(toggle) => (
          <SidebarMachineHoverCard
            machine={{
              machineId,
              name: 'Ark.local',
              isOwn: true,
              isCurrent: true,
              os: 'darwin',
              projectCount: 5,
            }}
          >
            {toggle}
          </SidebarMachineHoverCard>
        )}
        action={<button type="button">View options</button>}
      />
    );
    const cardShown = () =>
      [...document.body.children].some(
        (node) => node !== container && node.textContent?.includes('Ark.local')
      );

    const action = container.querySelector('button') as HTMLElement;
    await act(async () => {
      pointer('pointerover', action, { relatedTarget: document.body });
    });
    await act(async () => {
      vi.advanceTimersByTime(1000);
    });
    expect(cardShown()).toBe(false);

    const toggle = container.querySelector('[aria-label="Toggle Ark"]') as HTMLElement;
    await act(async () => {
      pointer('pointerover', toggle, { relatedTarget: document.body });
    });
    await act(async () => {
      vi.advanceTimersByTime(1000);
    });
    expect(cardShown()).toBe(true);
  });

  it.each<[string, LanHubRole, string | null]>([
    ['hosts it', { capable: true, hosting: true, hubRttMs: 0, term: 3 }, 'Hosts the hub'],
    [
      'keeps the standby copy',
      { capable: true, hosting: false, hubRttMs: 5, snapshotAt: '2026-09-30T23:55:00.000Z' },
      'Hub standby',
    ],
    // A machine that only could host the hub takes no part in it worth a row.
    ['only could host it', { capable: true, hosting: false, hubRttMs: 5 }, null],
  ])("names a machine's part in keeping the hub when it %s", async (_part, hubRole, said) => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-10-01T00:00:00.000Z'));
    store.set(lodyPresenceSyncStateAtom, 'synced');
    await render(
      <SidebarSectionHeader
        label="Nuc"
        collapsed={false}
        onToggleCollapsed={() => undefined}
        toggleLabel="Toggle Nuc"
        wrapToggle={(toggle) => (
          <SidebarMachineHoverCard
            machine={{
              machineId,
              name: 'nuc',
              isOwn: true,
              isCurrent: false,
              os: 'linux',
              projectCount: 1,
              hubRole,
            }}
          >
            {toggle}
          </SidebarMachineHoverCard>
        )}
      />
    );

    const trigger = container.querySelector('[aria-label="Toggle Nuc"]') as HTMLElement;
    await act(async () => {
      pointer('pointerover', trigger, { relatedTarget: document.body });
    });
    await act(async () => {
      vi.advanceTimersByTime(1000);
    });

    const card = [...document.body.children].find((node) => node !== container);
    expect(card?.textContent).toContain('1 project');
    if (said) expect(card?.textContent).toContain(said);
    else expect(card?.textContent).not.toMatch(/hub/i);
    // How often the hub moved is not said at a glance.
    expect(card?.textContent).not.toContain('Term');
  });

  it("draws the hidden Sessions' status on a folded section header only", async () => {
    const activity = { waiting: 1, working: 3, unread: 0 };
    await render(
      <SidebarSectionHeader
        label="GitHub Worktrees"
        collapsed={false}
        activity={activity}
        onToggleCollapsed={() => undefined}
      />
    );
    // Expanded: its rows are on screen and carry their own marks.
    expect(container.querySelector('[data-sidebar-group-activity]')).toBeNull();

    await render(
      <SidebarSectionHeader
        label="GitHub Worktrees"
        collapsed
        activity={activity}
        onToggleCollapsed={() => undefined}
      />
    );
    const mark = container.querySelector('[data-sidebar-group-activity]');
    // Waiting outranks working, exactly as on a row.
    expect(mark?.querySelector('.lucide-hand')).not.toBeNull();
    expect(mark?.querySelector('[data-working-grid]')).toBeNull();
    expect(mark?.getAttribute('aria-label')).toBe('1 waiting for approval · 3 working');

    // Folded while everything is read: nothing to say.
    await render(
      <SidebarSectionHeader
        label="GitHub Worktrees"
        collapsed={false}
        onToggleCollapsed={() => undefined}
      />
    );
    await render(
      <SidebarSectionHeader
        label="GitHub Worktrees"
        collapsed
        activity={{ waiting: 0, working: 0, unread: 0 }}
        onToggleCollapsed={() => undefined}
      />
    );
    expect(container.querySelector('[data-session-row-indicator]')).toBeNull();
  });

  it('overlays a desktop section menu over the folded activity mark and keeps mark clicks toggling', async () => {
    const onToggleCollapsed = vi.fn();
    await render(
      <SidebarSectionHeader
        label="Ops"
        collapsed
        activity={{ failed: 0, waiting: 0, working: 0, sending: 0, unread: 2 }}
        menu={<button type="button">Section actions</button>}
        onToggleCollapsed={onToggleCollapsed}
      />
    );

    const menuButton = Array.from(container.querySelectorAll('button')).find(
      (button) => button.textContent === 'Section actions'
    );
    const mark = container.querySelector('[data-sidebar-group-activity]');
    expect(menuButton).toBeDefined();
    expect(mark).not.toBeNull();
    expect(mark?.closest('[role="button"]')).toBeNull();
    expect(mark?.closest('.group\\/section-menu')).toBe(
      menuButton?.closest('.group\\/section-menu')
    );

    await act(async () => {
      mark?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    expect(onToggleCollapsed).toHaveBeenCalledOnce();
  });

  it('hides the chevron and toggle role when a machine has no empty projects, while keeping its hover card and action active', async () => {
    vi.useFakeTimers();
    store.set(lodyPresenceSyncStateAtom, 'synced');
    const onAddFolder = vi.fn();
    await render(
      <SidebarSectionHeader
        label="Studio"
        collapsed
        toggleLabel="Toggle Studio"
        wrapToggle={(toggle) => (
          <SidebarMachineHoverCard
            machine={{
              machineId,
              name: 'Studio.local',
              isOwn: true,
              isCurrent: true,
              os: 'darwin',
              projectCount: 3,
            }}
          >
            {toggle}
          </SidebarMachineHoverCard>
        )}
        action={
          <button type="button" onClick={onAddFolder}>
            Add folder
          </button>
        }
      />
    );

    const header = container.querySelector('[data-sidebar-section-header]') as HTMLElement;
    expect(header.querySelector('.lucide-chevron-down')).toBeNull();
    expect(header.querySelector('[role="button"]')).toBeNull();
    expect(header.querySelector('[aria-expanded]')).toBeNull();

    const addButton = Array.from(container.querySelectorAll('button')).find(
      (button) => button.textContent === 'Add folder'
    ) as HTMLElement;
    await act(async () => {
      addButton.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    expect(onAddFolder).toHaveBeenCalledOnce();

    const labelSpan = Array.from(header.querySelectorAll('span')).find(
      (node) => node.textContent === 'Studio'
    ) as HTMLElement;
    await act(async () => {
      pointer('pointerover', labelSpan, { relatedTarget: document.body });
    });
    await act(async () => {
      vi.advanceTimersByTime(1000);
    });
    const card = [...document.body.children].find((node) => node !== container);
    expect(card?.textContent).toContain('Studio.local');
    expect(card?.textContent).toContain('3 projects');
  });
});
