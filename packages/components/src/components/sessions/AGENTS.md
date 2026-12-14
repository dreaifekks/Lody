# components/sessions

Edit `AGENTS.md`, not its `CLAUDE.md` symlink; parent rules apply.
Read [README](README.md) and these rules.

## [Tabs](../../../../../.agents/docs/sessions-tabs-routing.md)

- One `SessionTabBar` gates traffic-light insets on `!useElectronFullscreen()`.
  Hide IDE/share pills below `SESSION_PAGE_HEADER_PILLS_MIN_WIDTH_PX`, retaining `⋯`.
- Tabs share `TAB_PILL_*_CLASS`, never `--tab-active`/`--tab-inactive`.
- One tab slot orders waiting > background > working > unseen failed > unread > agent icon.
  Test `isWaiting` first; `backgroundTaskState: background` shows the calm breathing ring.
  `sessionHasUnreadMessages` and `hasUnseenFailedLatestTurn` excludes closed/archived output.
- `?tab` owns selection, never mirrored state. Shared closure may select a neighbour
  or draft. Close writes only `isTabClosed`; reopen clears it without unarchiving.
- Read [Cmd/Ctrl+W rules](../../lib/commands/AGENTS.md).
- `Change owner` writes the OWNER `SessionMeta.userId`, never sharing;
  candidates need machine/project access.

## Opener provenance

- Keep `openedBySessionId` / `openerRootSessionId` (immutable creation provenance)
  distinct from `parentConversationId` / `openedByRowSessionId` (mutable logical parent
  row, where `null` detaches without falling back). `resolveSidebarLogicalParentRowId`
  and `resolveSidebarOpenerProvenanceRootId` live in `lib/session-opened-by-tree.ts`;
  `buildSidebarOpenerRowResolver` walks `parentSessionId` to root using sidebar
  `allActiveSessions`, never visible rows. Preserve the precise opener and independent
  child workspace; `parentSessionId` children stay out of `sessionListAtom` rows.

## [Shell](../../../../../.agents/docs/sessions-side-panel.md)

- File/diff/browser/PR viewers are closeable right-panel tabs, never conversation
  splits. `sidePanelTabs` owns order/close fallback.
  Registry, stacking-context (`desktopPanelShell`), and detached-window invariants live in
  [side-panel/AGENTS.md](side-panel/AGENTS.md).
- Side Chats are durable children using `childSessionPlacement: 'side-panel'`.
  They roll into the parent row, have no top/sidebar row and mount lazily.
  Only tab close deletes them.
- `openedBySessionId` is provenance, never `parentSessionId`, opener rollup or row
  filtering. Navigate with root/exact-tab IDs.
- Collapsed panels stay mounted; pause connections/polling while off screen.
  Mounting is not preview ownership; cleanup never releases endpoints/tunnels.

## [Browser](../../../../../.agents/docs/sessions-browser.md)

- Managed Preview accepts only agent-machine loopback. Other addresses need
  public-browser capability; no iframe/system-browser/CLI/gateway fallback exists.
- Approval never authorizes LAN preview. Agent-authored `fromPageContent` navigation
  cannot open private LAN; only the address bar may.
- Preload one bounded frame after live confirmation. Require atomic moves, no
  polling and cleanup that remains safe after Browser takeover.
- Static HTML uses policy-owned `srcdoc`; scripts follow `getExecutableHtmlPreviewSupport()` plus `scriptsOptedIn` via `useManagedPreviewFrame`, or consented desktop `local-html-preview.tsx` (see sessions-browser.md). Never preview partial text; frames die with their tab.
- Encrypted remote controls require protected host features/verified write role,
  never ordinary proofs. Disclose plaintext tunnel bytes.
- Comments use `runtime.writer.mutatePreviewVisualComments`, never `setState`.

## [Surface](../../../../../.agents/docs/sessions-surface.md)

- Mobile composers/questions lift for keyboards; other panels use `nativeKeyboardInset`.
  Wide sessions inherit root padding once.
- Message-list crashes preserve the composer and copy the shared report with original
  error/React stacks. Read receipts require `isVisible`, foreground and interaction.
- `useSessionActions` checks current Repo metadata for all affected
  targets, including contained/opened sessions, before effects.
- `RenameSessionDialog` and `ParentConversationPickerHost` mount zero hooks or active-list
  subscriptions when closed (`target == null`). `RenameSessionDialog` keeps AI title
  regeneration draft-only until explicit Save, treats unknown presence as non-offline,
  and fences/cancels in-flight generation on edit, dismiss, or target switch.
  `ParentConversationPickerDialog` computes cycles over `allActiveSessionsAtom`, filters
  displayed candidates through `useVisibleSessionMetas` (never leaking private or read-only
  sessions), captures `useModalContainer()` for mobile Vaul drawers, and closes on runtime
  switch or unmount. `CurrentSessionRelationsChip` hides `Parent…` when `readOnly` is true.
- Read-only sessions require authoritative root grants matching the current Meta machine. Mount only the independent reader, preserving preferences, Markdown and references. Never expose machine controls or management. [Boundary](../../../../../specs/session-access.md).
- Window-top headers use shared drag regions, exempting controls.
- Retain question drafts through navigation/IME Enter and show failures.
- Copy uses `buildConversationMarkdown`, never `buildReplayPromptFromHistory`.
  Preserve prose, cap thinking, report omissions and include selected messages
  without requiring ACP fork support.
- Use `useResolvedMachineMeta()` capabilities and `useSessionAcpSelectorContext()`
  selectors; never recompute in composers.
- Rendering belongs mainly in `../ai-gui/view.tsx`. Conversation `VList` scrolls
  vertically only; wide content owns its scroller.
- Optimistic forks live in `optimisticForkRegistryAtom` (`use-optimistic-session-fork.ts`): wait on both `docReady` and `metaReady`, abort Send Gate on unmount, and mint fresh IDs on worktree-saga retries.

## [Run config](../../../../../.agents/docs/sessions-run-config.md)

- `buildComposerAgentRoleItems` lists every Role group flat by instance, this machine
  first. Unrunnable entries remain disabled with reasons. Drafts authorize instances;
  existing sessions apply only their run config.
- Roles own config. Other knobs are inert; permission pins hide
  `DesktopPermissionModeButton`. Knob changes unname Roles, retaining values.
- Derive selection through `useAcpSessionConfigSelectionState`, never stored resolved
  state or effect reconciliation.
- Freeze Role ID/revision/instance in Turn `inputConfig` (`agentRoleSnapshot`).
  Never rewrite `SessionMeta.agentRoleId`/`agentRoleInstanceId`.
- Apply accepted/queued Turn `inputConfig` and `userTurnId`-fenced
  `SessionDoc.acpRuntimeConfig` only to unedited fields. Permission clicks never infer
  runtime config; explicit execution freezes a non-Plan mode.
- Only `AgentRoleDetailPane` shows pins; `AgentRoleEditorDialog` edits.
  Narrow `ComposerAgentRolePanel` rows put agent/model on the second line.
- Mid-session agent switching flows through `useSessionAgentSwitch` and `ComposerAgentState`, scopes Role drafts per switch target, clears staged switches on scheduled send, resolves base identity (`pendingSends > mq > history > SessionMeta`), locks `queuedEdit` to its agent/commands, and derives `forkBlockedByAgentSwitch` in `useSessionDocSyncState`.

## [Dispatch](../../../../../.agents/docs/sessions-live-status.md)

- Presence owns Working/Waiting, never `SessionMeta.status`, `lastRunningSeen` or
  CLI pointers. Derive only dispatched-but-not-started activity from durable turn
  time, capped at 30s. Without presence, queue behind unfinished turns, never relight
  Working. Busy composers without authoritative steer use Queue.
- Interrupt-and-send uses `{ interrupt: true }`, never Stop identity (Stop retains paused drafts).
- Follow the [upload contract](../../../../../specs/composer-send-during-upload.md).
- Coordinators retain Board maintenance; ordinary sessions use negotiated automations.

## [Info bar](../../../../../.agents/docs/sessions-info-bar.md)

Follow the linked composer contract for cluster visibility, stage interaction,
preview admission, repository-action priority and workspace diff presentation.

## [Status slot](../../../../../.agents/docs/sessions-auto-review.md)

- One slot orders browser-offline > machine-removed > machine-offline. Never stack
  statuses, block sends for offline machines or restore doc-stream degradation.

## [Render cost](../../../../../.agents/docs/sessions-render-cost.md)

- Reuse controllers; mount child bodies lazily.
- Page-level `activeSession` and message rows never subscribe to file-index Flock or
  full `sessionMetaAtomFamily`; select only used fields.
- Session switches reset during `session-detail.tsx` render, without a second effect.
- Restored panels never animate. Bump `sidebarRestoreSeq` with non-user `isSidebarOpen`.
- Current branch reads only `SessionMeta.branchName`.
- PR summaries use shared lifecycle reads, never UI writes/API grants; local PRs open externally.

## [File surfaces](../../../../../.agents/docs/sessions-file-surfaces.md)

- Visible Changes lists fetch the complete Branch manifest on opening; hidden lists
  cancel paging, and file bodies load on demand.
- Share `hooks/use-session-file-actions.ts` and `lib/session-file-actions.ts`
  capability checks. Hide unavailable local-host actions.
- Failed conversation indexes release optional leases and pause until shown;
  Files/Changes recover independently.
- Mobile Changes starts at the shared list; exact file/comment links open diffs.
  Preserve diffs/drafts/expansion/focus on Back. Viewport-gate bodies, pause hidden
  reads and use shared parse Workers for multi-file cache misses.
- Local paths use the owning machine's root plus relative path;
  `lib/session-local-file-path.ts` rejects absolute/`..`. LAN preview/download retains
  `rootId` through transport/cache identity.
- Keep static shells; load Office on activation/idle and pause hidden video. PDFs
  use 64 KiB ranges/8 MP canvases; retain bundled Worker entry/export.

## [Stories](../../../../../.agents/docs/sessions-stories.md)

- Stories stay minimal and use real components/mocked data. Keep appearance in
  production and verify UI in the app.
- Follow [automation identity rules](automation/AGENTS.md).
