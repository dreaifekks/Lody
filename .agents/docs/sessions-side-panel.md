# Session detail shell: side panel, side chats, opened sessions, browser mount

The outer session shell, its right-hand side panel, side chats, session-to-session relationships, and preview/browser mounting.

Scope: `packages/components/src/components/sessions`. Binding rules and the
pointer to this page live in
[that directory's AGENTS.md](../../packages/components/src/components/sessions/AGENTS.md);
this page is the full text of the rules summarised there.

The hosted PR detail panel displays GitHub's explicit stack membership and ordered
layers when available. Layer links open GitHub. A failed stack detail read leaves
membership visible; stack merge is delegated to GitHub rather than the legacy
synchronous merge endpoint. Local PR summary access still opens GitHub externally.
[Decision](../notes/implemented/feature/2026-11-02-github-pr-stack-view.md).

- `session-detail.tsx` — outer shell/tabs (desktop: `desktop-session-detail-layout.tsx`;
  mobile drill pages use `../mobile/mobile-drill-page-layout.tsx`). The desktop split's resize
  handle paints nothing at rest: hover shows one centred ink block, keyboard focus a darker and
  taller one, drag the darkest, and the block is a `ResizableHandle` child so it never shifts
  panel geometry ([decision](../notes/implemented/feature/2026-10-31-session-sidebar-resize-handle.md)).
  All Changes UI lives here via
  `session-changes-sidebar.tsx` (story: `SessionChangesSidebar.stories.tsx`). Desktop file/diff
  viewers never split the conversation surface: opt-in Files, All Changes, Browser, conditional PR,
  and file/attachment/conversation-diff/turn-diff tabs all live in the right panel under
  `session-side-panel-tab-bar.tsx`, and every tab is closeable. Panel kinds are declared in one
  registry (`side-panel/registry.ts`) that owns cardinality (`singleton` for `files`, `changes`,
  `pr`; `keyed` for `file`, `diff`, `attachment`, `session`; `multi` for `browser`,
  `ios-simulator`, `android-emulator`), split eligibility, detachability, and detached window sizing.
  Singleton and keyed panels focus their existing tab (or detached floating window) when reopened;
  multi-instance panels stay available in the `+` launcher so users can open multiple browsers or
  simulators in parallel (backed by multi-origin `LocalPreviewProxyManager`, multi-device
  `DevicePreviewService`, and per-instance `PublicBrowserService` views). Functional panels start
  from an empty state, are added through its launcher or `+` menu, and persist their open instances,
  unified custom `tabOrder`, split pair, and active selection per parent session in frontend local
  storage. Any tab can be dragged horizontally across the strip to reorder freely across kinds;
  `sidePanelTabs` is the SINGLE statement of strip order (ordered by `sidePanelTabOrder`) and every
  close handler takes its fallback neighbour from the derived `sidePanelTabIds`.
  The strip shrinks tab labels before it scrolls; the selected tab retains a wider minimum and a
  visible close button. Truncated labels keep their full accessible name and hover title. At the
  minimum widths the strip scrolls, and selecting a tab brings it into view.
  Any two splittable device previews (including two iOS Simulator instances, or iOS + Android) can
  be dragged onto each other's center zone to form a split: the tab bar draws the pair as one
  tray-and-key group, and selecting either member shows both side by side (`getFixedPanelPlacement`).
  A `SidePanelSplitHandle` between them resizes the halves within 25–75% (arrows step, double-click
  resets, a swap keeps each screen's width); the ratio is session-local, not persisted. Dragging a
  member clear of its group, detaching it, or closing either member dissolves the split; it persists
  with the open instances as `sidePanel.split` and is dropped on restore unless both members are
  still open. The unified drop rules live in `resolveSidePanelDropIntent`.
  Long-pressing or dragging any tab clear of the tab strip / outside the main window (or using its
  context menu) detaches it into an independent floating window (`DetachedPanelWindowPortal`, backed
  by Electron companion windows in `apps/electron/src/main/detached-panel-windows.ts` and live
  `WebContentsView` reparenting in `public-browser-service.ts`). `PopupWindowShell` (via
  `attachPopupDocumentMirror`) mirrors stylesheets in cascade order across both `head` and `body`
  (production `vite-boot-shell.ts` relocates entry `<link rel="stylesheet">` tags into `<body>`),
  propagates dynamic `<style>.textContent` mutations, mirrors `adoptedStyleSheets` and non-boot
  root `data-*` theme attributes, installs local `focus-modality`, `scrollbar-presence`, and
  `ResizeObserver` loop-error suppression, cleans up mirrored nodes/sheets on dispose, and waits
  for stylesheets to load before revealing Electron detached windows. `@pierre/diffs` is patched
  (`patches/@pierre__diffs@1.6.1.patch`) so `<diffs-container>` auto-registers in foreign popup
  windows and internal DOM checks / pointer listeners stay cross-realm safe; preserve those hunks
  when upgrading `@pierre/diffs`. Detached windows support Pin (always on top), informative deduplicated OS/Dock
  titles (`formatDetachedPanelWindowTitle`), in-window drill-down (`detachedDrillStacks` with Back
  navigation when opening files or diffs from detached Files, All Changes, or Side Chat windows),
  and Dock Back to the sidebar. Dock Back and detached window close promote any dirty drilled file
  into `viewerTabs` before clearing the drill stack, and closing a detached window re-docks durable
  Side Chats and dirty file editors instead of discarding them. Keep `desktopPanelShell` free of
  trapping stacking contexts (`isolation: 'isolate'` at `z-index: auto`) so the `z-index: 20` tab
  bar stays above Electron's `z-index: 10` `WindowDragStrip`.
  Opening a viewer dedupes by viewer id and expands that panel. Every desktop viewer activation
  path goes through `selectSidePanelTab`, so fixed panels, side chats, and viewers remain mutually
  exclusive even when content opens the viewer without a tab-strip click.
  `Side Chat` is the dynamic conversation-panel exception: each launch forks the mounted left-side
  conversation's latest forkable Assistant turn and may create another right-panel tab. Its durable
  child Session carries `childSessionPlacement: 'side-panel'`, so it stays out of the top child-tab
  strip and gets no sidebar row of its own, while otherwise using normal Session
  history/config/runtime behavior. It DOES still roll up into its parent's sidebar row
  (`buildChildSessionsByParent` in `session-list-rows.ts` groups by bare `parentSessionId`) — side
  chat activity and unread state are meant to surface on the parent conversation, so do not add a
  placement filter there.
  Do NOT confuse that with `SessionMeta.openedBySessionId` (immutable creation provenance) or
  `SessionMeta.parentConversationId` (`SessionId | null | undefined`, mutable logical parent).
  The opened or attached Session stays INDEPENDENT — own workspace, machine, project, lifecycle,
  sidebar row — and is only INDENTED under its logical parent by `lib/session-opened-by-tree.ts`.
  It must never be turned into a `parentSessionId`, never roll its own active-session activity
  into an expanded opener's row (only manually collapsed opener rows aggregate hidden child
  status into their trailing mark), and never be filtered out of the session list. The durable
  operation rules live in the [Session relation contract](../../specs/session-relations.md).
  While both endpoints exist, both directions of that link are navigable: the sidebar tree plus
  its "Go to Opener Session" row menu,
  `SessionHeaderMenu`'s `openedByRelations` ("Opened by …" / "Opened sessions"), and
  in-conversation relationship cards. A successful `session_create` Operation completion links to
  each exact `target.sessionId`; the opened Session's first scroll row links back to its exact
  `openedBySessionId` and shows the opener's live title. The latter is passed through
  `SessionChatStream.leadingContent`, never persisted as fake history. These are wired from
  `session-chat-interface.tsx` via `openedSessionsAtomFamily` — that atom excludes
  `parentSessionId` rows on purpose, so a Session is never presented in both relationships.
  An agent running inside a CHILD TAB can create one of these, so the opener is often a Tab with
  no sidebar row. `openedBySessionId` always keeps that PRECISE Tab, while new creates also persist
  `openedByRootSessionId` when a root route is required. Navigation must carry both dimensions
  (`SessionNavigationTarget`: root `sessionId` + exact `tabSessionId`) and encode the latter through
  `session-tab-url.ts`; opening only one id either loses the Tab or routes to a hidden child. For
  pre-existing data, `resolveOpenedByNavigationTarget` derives the root from the opener's
  `parentSessionId`. Sidebar indentation uses the same persisted root first, then the legacy
  `buildSidebarOpenerRowResolver` fallback (`SessionListRow.openedByRowSessionId`). Do not collapse
  the two ids into one field, and do not give the child Tab a sidebar row to nest under. Permanent
  deletion keeps surviving Sessions' `openedBy*` fields as historical provenance. After metadata
  hydration proves that the exact opener or its route root is gone, show that provenance without a
  navigation action; an id alone is not evidence that a route exists.
  Unlike a fixed panel, a side chat is a tab the moment it exists, so mounting every one of them
  would open a Loro session doc per side chat even for a user who never expands the panel: mount one
  when it is first selected (`mountedSideSessionIds`), plus any fork target still waiting to report
  durable history, and keep it mounted after that.
  A question clicked in an interactive widget (experimental) also opens a side chat: forked at the
  widget's own turn when that turn is forkable (else the latest), named by the question (a user
  title, so the agent's title updates keep it), with the question sent as its first message once its
  history is ready. The same widget and question again selects that tab while it is open
  (`readWidgetSideChat`, device-local per conversation); a question asked while that conversation is
  forking waits for the fork, then gets its own side chat; inside a side chat a click sends there.
  Without fork support the question only fills the composer. A question counts only against a real
  press the Electron main process saw land in that widget's frame (`before-mouse-event`, kept by
  `widget-clicks.ts`), and each press pays for one question: a sandboxed frame can move focus into
  itself, and the page sees no presses inside frames. Every press the page receives itself (something
  drawn over the widget, the composer where a clipped widget's box still runs) is disowned, so the box
  alone never credits a widget. Questions waiting for a fork stay with the conversation page they were
  asked on. Builds without the main process ask nothing.
  `useSessionForkCapabilities` resolves the bound Provider's runtime overrides for Tab,
  Side Chat and worktree fork availability, so Pi extension selections use their matching cache.
  Show the launcher only when the active conversation's provider has authoritative native-fork
  support; keep it visible but disabled when that conversation's machine is explicitly offline. That
  offline rule lives ONLY in `getSideChatLauncherState` — the shared fork entry point stays
  offline-clickable per `docs/acp-session-fork.md` §3.2.
  Right-panel selection, collapse, route changes, and component cleanup must never delete it. Only explicit
  tab close (× or the native close action) terminates the ACP runtime and then permanently deletes the Session doc; if either
  step fails, keep the tab so the user can retry. This doc cleanup supplies the exact side Session id
  and does not wait for the global metadata cache. Parent-session permanent deletion instead
  discovers direct `parentSessionId` children and requires the complete metadata cache before it
  selects that destructive set.
  Native fork handoff keeps the source conversation active after RPC acknowledgement while the
  new child tab mounts and syncs in the background; activate it only after its real chat surface
  reports durable history ready, so the user never sees the target's transient empty state.
  The header/mobile "More" menu forks the latest completed rendered assistant turn through the
  mounted active chat surface's ref; the split desktop toolbar must not mount or subscribe to a
  second session doc merely to discover that turn. Keep its capability, archive, pending/loading,
  and RPC path identical to the assistant-footer fork action.
  When the authoritative capability cache advertises worktree forking for a Git-backed project,
  those entry points first offer shared-workspace Tab or new-worktree Session. A worktree fork keeps
  the source route active after the accepted response, persists its target id locally so refresh can
  reattach, and navigates only after the target publishes committed root-Session meta. Dirty-source
  confirmation means committed `HEAD` only; never imply that uncommitted or untracked files move.
  Browser side-panel state and the mobile deep link are named `browser` / `?browser=1`; the removed
  `preview` values are not migrated. The iOS Simulator is a separate fixed panel beside it
  (`ios-simulator` / `?simulator=1`), offered only when the main conversation's target machine is a Mac;
  child tabs and Side Chats share that main conversation binding. It shares no state with Browser, stays mounted once opened like Browser, polls only while a
  preview is preparing and on screen, and tells its still-mounted viewer when it is hidden. Its rules live in
  [ios-simulator/AGENTS.md](../../packages/components/src/components/sessions/ios-simulator/AGENTS.md). Once opened, keep `SessionBrowserPanel` mounted while other fixed side-panel
  tabs are active so managed DOM state and Electron native-view history survive tab switches.
  The desktop layout also keeps the whole side panel mounted while COLLAPSED (it only hides it), so
  anything in there that polls or holds a connection must take an explicit on-screen prop and pause
  itself — `SessionBrowserPanel active` and `PrTabContainer visible` (which reaches
  `useGitHubPrDetails`, where it gates the same pause path as a hidden tab). Adding a poller to that
  subtree without such a prop silently keeps it running for collapsed sidebars.
  Panel mount is not preview ownership: never release a local endpoint or revoke a remote tunnel
  from component cleanup. The CLI owns local endpoints per `(sessionId, targetOrigin)` (LRU cap 8
  per session, serialized per origin with session/global close generations) and device previews per
  `(ownerSessionId, deviceKey)` (releasing local proxy endpoints by `(sessionId, endpointId)`),
  while active remote connections live in the session doc until revoke/expiry. The renderer
  retains logical Browser address/history for up to 80 `browserKey` entries and keeps at most ten
  Managed Preview iframes alive (`managed-preview-frame-cache.ts`: one LRU frame per `browserKey`,
  destroyed after 10min parked) so route/session switches preserve the page's browsing context.
  Shared `state-preserving-iframe-host.ts` drives `moveBefore` parking for both Managed Preview and
  device previews — a detach/attach pair rebuilds the browsing context, so on other engines parking
  + re-hosting costs two reloads and the module deliberately falls back to a fresh iframe per mount.
  Foreign-document hosts (`host.ownerDocument !== document`, i.e. detached floating windows) bypass
  the main-document parking lot (because `moveBefore` cannot cross `Document` boundaries), evict any
  parked main-document frame for that key, and mount an owned iframe directly in the detached window.
  A parked frame keeps its viewer URL and capability token live in this renderer, so it must die
  once that capability is no longer the session's current one; derive that from panel state (an open
  address with no managed `viewerUrl`) plus explicit revoke, and do not scatter new imperative
  `clearManagedPreviewFrame` calls at each release site. On a cache miss, reacquire the idempotent
  local endpoint or reuse a still-usable session connection without creating a new tunnel.
  `SessionBrowserPanel` keys its internal controller by `browserKey = toBrowserInstanceKey(session.id, instanceId)`
  (`publicBrowserId = toPublicBrowserId(session.id, instanceId)`) so state, effects, and
  `useSessionDoc` stay isolated per instance and never survive an in-place session switch.
  Electron public-browser restoration only reattaches the existing `WebContentsView`; it must not
  issue another navigation to the cached URL, which would silently reload and lose page state.

## Board threads

The coordinator's Board panel selects a thread in `BoardSidePanel`. Its conversation
is the real `SessionChatInterface` with `headerVariant="board-thread"`: the same
`SessionHeaderMenu`, title/return/full-page controls, and the unchanged
`SessionChatInputArea`. Header launch/share pills use the normal 800px container
rule; model/mode/permission controls remain in the composer at every panel width.
Existing-session agent locks are unchanged. An open panel thread stays mounted while a
file viewer covers it; one on-screen condition gates `isVisible`, `syncEnabled` and
`aria-hidden`, including fixed-body coverage by viewers/side chats. Its registered chat
handle still receives HTML preview annotations. Closing the Board tab or selecting another
thread releases it.

The list renders the sidebar's memoized `UpdatedItemRow`, including its leading
menu and hover archive button with the same two-click confirmation. Threads can
be archived directly from their rows through `useSessionActions`.
Full-page return lives in `SessionTabBar.leftSlot`, before the sidebar toggle,
and navigates through `boardEntrySearch`. Re-entry clears the old panel thread.
Resizing the split has no separate full-screen thread state. Zen is cleared by
Board entry. The experiment-gated membership mark appears only in panel conversation headers
and full-page session tabs; sidebar and thread-list rows have no mark subscription.

The sidebar's Board row stays selected on a member's full page as well as in the
coordinator panel. `BoardSidebar` selects only the route and active Tab's `boardId`
from metadata; `resolveSidebarBoardSelection` matches that membership to the
visible catalog. Contained Tabs with a different Board select their own Board.
The existing selected fill is retained, and memoized Board rows get stable action
callbacks. No membership list or layout-level metadata subscription is added.

Child rows and panel headers render `BoardThreadBreadcrumb` with the same title
format as the command palette. The direct contained parent takes precedence over
the precise opener, and a parent must be a thread in the same Board. Clicking its
name uses the row's navigation, without selecting the child through event bubbling.
On the full page, the parent link and separator sit immediately after Back; the
real child tab supplies the title. It uses `boardMemberEntrySearch` to enter the
parent as its Board row would. The page breadcrumb selects only parent identity,
title and membership from metadata; it does not load its document.

`resolveBoardThreadPageNavigation` owns the page's Back and parent-entry targets.
Coordinator pages (including their selected child Tabs) have neither control.
A thread's own contained Tab keeps Back but adds no duplicate parent breadcrumb.
Archive/Restore row failures use the sidebar's error toast; the row Open callback
reads the latest visible metadata through a ref, retaining its identity on updates.

The composed row title is a flex container, not one atomic inline ellipsis.
The breadcrumb gives its parent at most 30% (capped at 7em), with independent
ellipsis on parent and child. The child takes the remaining width. Parent buttons
use `Button.focusRing="inset"`, preserving focus inside clipped/paint-contained
rows. `ChildThreadRowsNarrow` fixes the manager preview at 900px (about a 310px
Board panel); direct `iframe.html` previews should use a 900px browser viewport.

## Board conversation entries

`useBoardSessionNavigation` is the Board page's session entry point. Thread cards,
creation/opener cards, relation menus, Markdown session links, thread rows and parent
breadcrumbs use it; the mounted page also registers it for the global command palette.
Panel navigation to a member re-adds the Board tab if it was closed, then selects it.
Only members of the current Board open in its panel; other Boards and ordinary sessions
retain page navigation (the palette keeps Board entry searches). Direct coordinator Tabs/Side Chats select
the already mounted surface, and narrow windows or expanded thread pages navigate normally.
The explicit maximize control bypasses panel navigation. Global entries outside a Board
retain their existing routing, as do cross-workspace resource links. Resource links check
`destination(target)` first: only panel/coordinator destinations use the Board opener;
page destinations use `openSessionDeepLink`, preserving an explicit target tab and the
existing metadata wait/timeout. Cards, breadcrumbs and palette navigation are unchanged.

Conversation links into `boards/<current-workspace>/<board>/{files,memory}` open closeable file
viewer tabs. These tabs render `BoardFilePreview` and read/download with the requesting
member's id plus `boardId`; they never use the session file provider. Files-tree opens
remain inside the Board Files panel with the same preview. A linked path needs no listing
entry (the 500-entry tree limit is not an open gate); the daemon authorizes the member
and relative area path. Missing current-workspace Board rows show an unavailable preview,
never a session filesystem read. Paths with a different workspace segment remain ordinary
file paths, so repository paths such as `app/boards/[id]/[tab]/files/page.tsx` are not intercepted.

Panel-thread Markdown keeps the scoped Board opener. Ordinary file/image links and HTML
attachments use the same session-file resolver as the full page, with the thread's machine,
workspace and Code Collab provider. Their viewer tabs persist `ownerSessionId` and include
it in file identity; reads, file actions and subsequent opens retain that owner after the
thread panel closes or switches. The active-session fileId reconciliation skips other
owners. Missing links use the existing conversation-context probes and viewer errors.
The thread's file scope is a silent sibling that publishes into a ref, never a wrapper
around its conversation. Stable file/HTML callbacks read that ref at click time, and
only the first file interaction enables its index lease. Restored tabs without owner
metadata show the existing unavailable-file notice; they never use coordinator files.
  In Electron main, `companion-windows.ts` unifies Today and detached panel companion windows with
  per-owner loss fanout, lazy fresh theme options, navigation/redirect/nested-popup lockdown, a
  unified `app.companionFullscreen` push channel, quit-unload exclusion for owned companions, and
  reload suppression. `PublicBrowserService` tracks one service across windows with explicit
  `ownerWindow` vs `hostWindow`, rejects unknown `targetWindowName`s instead of falling back to
  `ownerWindow`, re-homes views on companion `close` before native teardown, and preserves existing
  healthy views if transient bounds normalization fails.
