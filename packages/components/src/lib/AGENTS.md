# Shared UI helpers and file surfaces

Callers follow these rules. [Background](../../../../.agents/docs/components-package.md).

- Ordinary uploads require trusted account/workspace mode admission, not provisional
  runtimes. Protected failures never permit ordinary HTTP/plaintext local fallback.

- Send/cancel/RPC await local commits, never Repo flush; interrupt follows turn write. Save `humanInputReceipts` before activation; RPC is redundant.
- Encrypted sends refuse a host-verified machine withdrawal before any write. [Gate](../../../../.agents/notes/proposed/architecture/2026-10-28-e2ee-machine-sharing.md#sender-withdrawal-gate).
- Retry immutable Roost input; absent receipts stay unknown. Direct browser Roost writes follow [conversation-view rules](conversation-view/AGENTS.md).
- Remote Roost uses Streams exclusively. Refusal ends access and preserves encrypted replicas and pending writes.

- A sign-out or account switch in any tab withholds this tab's session from every consumer, never the stored login. Store the account snapshot before its token. [Flow](../../../../.agents/docs/e2ee-workspace-bootstrap.md).
- Markdown caches hold bounded raw ASTs per grammar; clone per use; skip streams.

Organization queries require matching authenticated sessions.

Plain-text copy/paste uses `clipboard.ts`, never `navigator.clipboard`: native
shells supply `window.__LODY_CLIPBOARD__` (Android WebView denies the web API).

## Electron IPC types

- `electron-ipc-client.ts` imports main's `ElectronIpcServices` with `import type`
  only. Browser/mobile erase it; shared UI has no Node APIs/Electron runtime dependency.

- Keep `experimentalDecorators`/direct catalog-pinned `@types/node`. Constructors
  own invoke signatures; never duplicate them in contracts/Specs/ports. Resolve
  erasure here or reconsider ownership. Push/one-way types use `@lody/shared/electron-ipc`.

## Crash recovery and diagnostics

- E2EE repair archives originals and uses account-bound native reads; keep conflicts.
  Readable evidence skips native work. Isolate bad intents.

- `ErrorBoundary`'s fallback shows the real error and one-click full-report copy on every
  build, details visible (`showErrorDetails` opts out); `error-boundary-report.ts` builds it.
- Error/not-found screens use `components/status-page.tsx`; pre-React `boot-failure.ts`
  copies its V2 tokens into plain DOM, never React/StyleX/Tailwind.
- Crash screens never reload/restart/reset themselves. `resetKeys` must not clear a captured
  error; the copyable fallback stays until the user presses a recovery button.
- Cloud queries never throw backend errors into render; surfaces that need explicit
  failure/retry UI read `useCloudQueryState` instead of relying on an `ErrorBoundary`.
- `lib/clear-local-cache.ts` owns `restartIntoCacheClear` (recoverable `lody*` caches,
  still signed in; reloads one window) and `startHardReset` (full wipe/sign-out,
  host-native first, own confirmation). Defer deletes to next boot; clear synchronous
  storage BEFORE the flag. Record a clear's result; never re-run it unasked.
- Ordinary IndexedDB cache clearing deletes only the known rebuildable cache names
  and replica/cursor families in `clear-local-cache.ts`. Apply that policy to
  enumerated and caller-supplied names alike. Preserve unknown databases, custody,
  installation receipts and unresolved originals; new caches need an explicit entry.
  Reserve disposable replica/cursor name families for caches, never durable host stores.
- Cache clearing uses a localStorage DELETE list, never a keep-allowlist. Include
  connection caches (Streams JWT/gateway, cursor-bypass, workspace-info) and new
  `lody:*` cache keys; retain auth tokens and preferences.
- Reports copy the `lib/session-render-trace.ts` tail; writers append one compact line,
  never drive behavior from it; surface mount/unmount uses a layout effect.
- Record crashes and unretried failures in `client-log.ts` (sent with bug reports):
  events and ids, never prompts, history or file content.
- `maybeClearLodyCacheOnBoot` runs once per page load; `RuntimeProvider` awaits it
  before opening repo IndexedDB.
- Route waits use `BlockingWaitPlaceholder` with recovery at 30s, never bare
  `LoadingPlaceholder`/`BootShell`. Failures use `RouteMessage` with `gate` (`null`
  is not failure). `MainLayout`'s `stuck-connection-banner.tsx` opens the same
  recovery page after 45s loading. Never clear replicas automatically.

## File Preview and Code Collab

- Remote file surfaces read owner file-index Flock. Local trees/All Changes first
  use `code-collab/get-file-index` Machine RPC, then Flock subscriptions. Failed/late
  subscriptions never block IPC or fall back to cloud. CLI reconciliation converges
  stale joins. Exact content/save/LSP/diffs also use Machine RPC.

- `openFile` uses File Preview v3 without watches, All Changes recomputation or
  Flock writes. Electron verifies disk identity and reads IPC independently of
  daemon/index readiness. Unknown targets never use Streams; confirmed remotes
  use restricted, bounded `file/preview`.

- Encrypted remote roles come from verified ledger status, never organization
  listings. Before signing, refuse non-reader-list methods for non-writers and all
  remote file methods without host feature RPC, with non-retryable copy. The machine
  still authorizes. [Decision](../../../../.agents/notes/implemented/feature/2026-10-28-e2ee-file-preview-availability.md#browser-and-mobile-consumers).

- Only small local text enters full-document editors/caches. `paged-text` is readonly
  and bounded; never use it for saves, executable HTML, rendered Markdown/SVG or
  full copy/download. Hidden viewers abort reads; virtual rows plus one page bound
  memory independently of file size. Local binary previews use resource URLs, never
  base64; neither local nor remote binaries enter text-open caches.

- Indexes never gate opens: send unindexed paths and leave binary
  `unavailableReason` unset. `external: true` forces readonly; saves stay in the
  Session workspace.

- Shared Zod helpers validate index rows. Preserve lazy-directory structures;
  `@file` initializes directories before refreshing.
- Turn diffs use only CLI-local evidence, never disk, All Changes or removed v1
  capture. Cross-render file/diff concurrency limits release slots only on settlement.

- Preview/More shell actions share `useSessionFileActions`, available only to
  same-machine Electron. Preserve explicit absolute artifact paths; never launch
  remote paths on the viewer's machine.

- Native sharing uses authorized bytes, never paths. Preserve
  limits; isolate caches and clean on handoff/failure/cancel. Distinguish cancellation
  while retaining preview/selection.
- Diff blobs require negotiation, current manifests, verified bytes and bounded caches.
  Protected/local blobs never persist; hidden diffs cancel paging.

- Before changing conversation Markdown/PNG exports, read the
  [conversation export rules](../AGENTS.md#conversation-exports).

## File identity, caching, and errors

- `session-file-open-target.ts` owns normalization: canonical paths travel verbatim;
  Markdown hrefs decode URL/line suffixes and host roots; local Electron preserves
  other worktrees. Conversation links use `resolveDirectMarkdownFileOpenTarget`
  to retain explicit absolute or index-confirmed paths without discovery. Copy
  preserves the authored path independently of resolution. Anchors remain fields.
- Cache resolved opens under BOTH `response.path` (the save identity) and the requested
  path (viewer/change-check identity). After save, refresh EVERY `cacheKeys` alias.
  Preview reads are case-tolerant; `save-text` writes are case-exact.
- Before reason mapping in `session-file-error-state.tsx`, classify restricted or outside-workspace
  messages as policy rejections, not "Access denied"; CLI keeps "File path is restricted".
  Classify "owner session mismatch" as a startup race and advise "try again".
- Known gaps and their repair constraints: [path provenance and skipped entries](../../../../.agents/docs/components-file-paths.md#known-gaps).
  When repairing skipped entries, distinguish directory read failures and account for
  `openFile` retaining index `readonly`; an openable result must not become uneditable.

## Dropped files and folders

- `file-drop.ts` splits OS `files`/`directories` via `webkitGetAsEntry().isDirectory`;
  folders never upload. Only `dropped-local-path.ts` bridges Electron
  `webUtils.getPathForFile` to absolute forward-slash paths. Web/mobile directory
  drops insert nothing. Commit all paths together via `mentionActionsRef.insertPathMentions`,
  one `dir` range each, preserving POSIX/Windows roots (`/`, `C:/`).

## ACP dispatch

- Independent Plan toggles retain Roles; match other pins.

- Role cleanup requires fresh matching runtime schema/owner access. Conditional
  transactions retain concurrent edits and model/permission pins.
  [Contract](../../../../specs/agent-role-schema-reconciliation.md).

- `formatAgentRateLimitWindowLabel` shows every reported window with localized
  duration, even when duration/utilization/reset match.

## Machine access and Cloud Machine permissions

- `lib/machine-access.ts` owns Cloud Machine privilege resolution across four tiers: signed-in members in a verified plaintext workspace manage folders, default MCP, worktree scripts, workflows, connected resources, wake, schedules, and plaintext plugins on shared `svc_ws_<workspaceId>` Cloud Machines; admins/owners manage Cloud Machine compute (`sleep`, `updateSpec`, `remove`); personal daemon controls and share toggles remain owner-only; E2EE and `unverified` boot contexts fail closed.
- Client guards are not security boundaries: Workspace Machine RPC does not authenticate caller user IDs, so Convex and the CLI daemon must enforce exact `svc_ws_<workspaceId>` matching (never `startsWith`) in sync with this module.
- `visible-local-project-index.ts` passes `requireRegistered: true` (`updatedAt > 0 && sharedWithTeam === true`) for non-owner Cloud Machine visibility, separate from `updatedAt === 0` owner fallbacks.

- Before creating any session, call `filterAcpSessionConfigOptionValues()`
  so cached values outside current selector schema are neither dispatched nor persisted.

Attachments: [workspace ownership](../providers/AGENTS.md#attachment-transfer-ownership).
