# Product surfaces (`src/components`)

Parent/child scopes apply. `CLAUDE.md` symlinks here; edit `AGENTS.md` only.

## Styling

- StyleX, not Tailwind; tokens/rules: `../../style/` and its `MIGRATION.md`.

## Sidebar and session rows

- Sidebar top-level groups (machines, GitHub Worktrees, Chats) all use
  `SIDEBAR_GROUP_LABEL_CLASS`, with no leading icon. Each top-level header sticks through
  `SIDEBAR_STICKY_SECTION_HEADER_CLASS` on a direct child of its own section container,
  so the next section pushes it out; project folders and repos pin below it through
  `SIDEBAR_STICKY_SUBSECTION_HEADER_CLASS` ([Spec](../../../../specs/sidebar-section-scrolling.md)).
  A pinned header box is exactly `sidebar.sectionHeaderHeight` tall; spacing is margin. Project, repo and conversation rows
  are 1em. A machine is identified by its Offline pill and hover card
  (`sidebar-machine-card.tsx`); never show "offline" while its status is unknown.

- Sidebar rows represent Sessions, never Tasks.
- Project view applies `resolveLocalProjectSectionVisibility` uniformly to local
  and remote LAN machines: every machine keeps its header, collapsed shows only
  active folders/project groups, expanded adds empty ones, and machines without
  empty projects omit the collapse toggle; pinned projects retain their
  independent order ([README](README.md)).
- Desktop Workspace, Local Project, Updated and Pinned rows support mention drag
  and Mark as unread (hidden when unread). Use `lib/session-mention-drag.ts` for
  conversation/landing drops; parent tabs and unpinned rows use HTML5 drag, child
  tabs and Pinned rows use dnd-kit via `dropSessionMentionAtPoint`.
  `startSessionMentionDrag` / `armSessionMentionDrag` must light
  `ConversationDropOverlay` before `dragenter`. Navigation overlays use
  `draggable={false}`; rows own `draggable`.
  Sidebar `DndContext`s keep `autoScroll={false}`;
  `use-session-drag-auto-scroll.ts` owns edge scrolling.
- Workspace selection navigates in place and preserves the current workspace's route
  on reselection. Browser `/chat` links retain native modified-click, middle-click and
  context-menu actions without switching the source page. Electron Cmd-click
  (Ctrl-click on Windows/Linux) and context menus open native workspace windows.
- Full-width sidebar stays mounted/inert with scroll. Cmd+B animates content width
  (zero under reduced motion); hidden eager-sync/keyboard-nav pauses. Compact/settings
  remounts restore scroll. Compact nav is modal: inert content, restore focus,
  nested Escape first. [Spec](../../../../specs/desktop-windows.md). It opens only once
  the synced compact state agrees; a close that never finishes is unmounted.
- Every list uses `lib/session-opened-by-tree.ts`; keyboard navigation uses
  `sidebar-navigation-model.ts`.
- `openedBySessionId` and `openerRootSessionId` carry immutable creation provenance;
  `openedByRowSessionId` carries the resolved mutable logical parent (`parentConversationId`
  tri-state `null` vs `undefined`, resolved via `resolveSidebarLogicalParentRowId` and read
  via `resolveSidebarRowParentId`). "Go to Opener Session" reads `resolveSidebarRowOpenerRootId`
  (never mutable `openedByRowSessionId` when `openerRootSessionId` is populated).
  `buildSidebarOpenerRowResolver` walks `parentSessionId` to root using `allActiveSessions`,
  never visible rows. Preserve openers/child workspaces; exclude contained children from
  `sessionListAtom`. Read [provenance rules](sessions/AGENTS.md#opener-provenance).
- Opener/unrelated top-level rows keep flat alignment. In the leading slot, an opener
  shows disclosure and a child `├`/`└`; the `⋯` menu reveals in the end slot before
  Archive, with no fill. Draw nesting regardless of activity. Children alone widen
  14px→26px (12px title indent without moving backgrounds) in `session-row-leading-slot.tsx`.
- Conversation titles stay `font-normal`; pin with the glyph, never weight.
- Sidebar row radius, inset, ink, hover/selected fill and title clipping use
  `sidebar-surface.ts` / `sidebar.tokens.stylex.ts` on conversation, repo and nav rows.
  Compose overrides in the owner; native group/data hooks drive menu-open and focus states.
- Desktop work/wait/unread/send status belongs only in `SessionRowStatusIndicator`
  inside `SidebarRowEndSlot`, never the leading slot; it replaces resting `Mergeable`,
  worktree, PR icon or mobile time with one 14px mark. +/- totals: hover card only.
  Mobile: [mobile/AGENTS.md](mobile/AGENTS.md). Folded groups and folded opener rows use
  `summarizeSidebarGroupActivity` / `buildFoldedChildrenActivityMap` and
  `sidebarGroupActivityToStatusFlags`, with no inline counts ([why](../../../../.agents/notes/implemented/feature/2026-09-26-sidebar-folded-group-status.md)).
  `data-session-failed-turn` stamps only when the failed-turn mark actually renders.
- `ParentConversationPickerHost` is mounted once in `AuthenticatedWorkspaceContent`; sidebar
  rows, headers, mobile menus, and `SessionRelationsChip` open it through
  `useOpenParentConversationPicker` and run inline detaches through
  `detachSessionParentWithToast` (never mounting per-row dialogs or double-toasting).
- Missing, cross-section, cyclic or deeper-than-one-level openers render top-level.
  `placeWorkspaceSessionsWithOpeners` moves Sessions into their opener's group; pinned
  openers bring visible descendants into Pinned without changing pin flags.
  `MAX_VISIBLE_SESSIONS` / `UPDATED_BUCKET_PREVIEW_MAX` count top-level rows. Pass
  `rootRank` everywhere; rank openers by their freshest opened Session.
- `sidebarCollapsedOpenedBySessionsAtom` defaults expanded (folded in low-stimulus mode:
  `lib/low-stimulus.ts`); a folded opener draws its whole family's mark
  (`sidebar-folded-family.ts`). Keep both navigation directions, row "Go to Opener
  Session", `SessionHeaderMenu.openedByRelations` and create/opener cards. Mobile:
  same two fields, per-bucket tree ([mobile/AGENTS.md](mobile/AGENTS.md)).
- Follow the [Session relation Spec](../../../../specs/session-relations.md): archive
  includes Tabs and optionally opened Sessions via `useArchiveSessionWithConfirmation`.
  Restore/delete include direct child Tabs only; nested children are unsupported.
  `deleteArchivedSession` requires complete metadata; `deleteSessions(ids)` deletes
  exact ids without discovery. Preserve opener provenance; expose reverse navigation
  only after opener/root hydration. See
  [tree rules](../../../../.agents/docs/components-sidebar-session-tree.md).

## Entry points, drafts, and layout

- iOS divisions separate workspace panes; never save the temporary sidebar width. [Decision](../../../../.agents/notes/implemented/bug-fix/2026-10-28-ios-vertical-division.md).
- Keep the touch resize grip and narrower navigation sidebar minimum scoped to wide mobile Web layouts.
- The window is `bg-sidebar`; pages use one inset `WorkspaceCard`. Keep the sidebar on the
  window, never floating. See [layout docs](../../../../.agents/docs/components-package.md).
- `handleSendDraft` in `sessions/session-detail.tsx` uses ordinary `startSession`
  acceptance to persist Session meta and the first user turn before promoting a
  child draft. `requestSessionDispatch` only accelerates the durable pointer.
  Never create then hand off through pending-turn refs or post-mount flushes.
  Preserve composer text through the draft cache, not refs. Close persists
  `isTabClosed`; legacy archives share the closed list and restore through the
  lifecycle. Surface failed writes.
- Login handoff: confirm account; retain PKCE/channel on switch; allowlisted schemes only.
- Desktop changelogs open in-app as sanitized Markdown with raw HTML off. Only
  missing notes fall back to the website, via `getChangelogUrl` and
  `openExternalUrl`, never a hardcoded link.
- The live agent status shimmer, `ZoomableImageViewer`, and Electron image preview
  copy/save keep their own rules in [shared/AGENTS.md](shared/AGENTS.md);
  `ZoomableImageViewer` is the ONE image viewer; never add a second.
- `web-workspace-layout.tsx` owns top/side safe-area insets for desktop surfaces,
  including the iPad native shell. The bottom inset belongs to the adjacent surface
  (the composer uses `env(safe-area-inset-bottom)`); mobile insets per surface.

## Conversation access

- `session-sharing.tsx` owns the shared header control. Its button states Private,
  Team read-only or Team can edit. The panel offers Private and Team read-only;
  shared-machine editing links to machine settings. Only the machine owner can
  change session access; other members see disabled choices with a reason.
  Public links remain a separate section and a busy publisher keeps the panel open.
  Authoritative access comes through the platform `sessionAccess` port, never
  SessionMeta. [Contract](../../../../specs/session-access.md).

## Local projects

- Project rows follow visibility: shared projects navigate and offer New chat;
  removal is restricted to the machine owner or a shared workspace cloud machine.
- Adding folders is workspace-scoped: say "Add folder"; the picker chooses the
  machine. Settings > Projects lists every addable machine, including empty ones,
  and passes `initialMachineId`. `useAddLocalProjectMachines` owns the addable set
  and `ownership`. Onboarding alone uses the this-machine desktop picker.
- Directory registration and standalone display are independent. Missing
  `standaloneVisible` means visible. Standalone lists filter hidden registrations;
  member resolution, repository-copy selection and session access retain them.
- Local-project deletion uses the existing action without confirmation or dependency
  UI. Retain referenced registrations and sessions; delete unreferenced ones normally.
  Explicit Add restores standalone display and identity.
- Direct folder selection is draft-only until save. Gate read-only inspection on
  `projectFolderSelection`; register missing directories before saving the complete
  Project. Retried saves reuse registrations; source paths stay out of definitions.

E2EE/terminals: read [rules](e2ee/AGENTS.md).

## Crash diagnostics

ErrorBoundary uploads one fixed-vocabulary exception per failure episode, including retries, until healthy content commits.

## Automation markers

Before changing workspace readiness or control identity markers, read
[sessions/automation/AGENTS.md](sessions/automation/AGENTS.md#control-and-readiness-markers).
