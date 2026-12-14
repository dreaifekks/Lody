# Shared contracts

`CLAUDE.md` symlinks here. Edit `AGENTS.md` only.

Discover archive/restore/delete from one ready Repo snapshot, never UI caches.
Archive uses `collectSessionArchiveTargets`; restore/delete keep direct containment.
Exact deletion bypasses discovery: [relations](../../specs/session-relations.md),
[parent/unread contracts](src/AGENTS.md#session-relations-and-unread).

Snapshot compression is available only through `@lody/shared/streams-snapshot-codec`. Keep its runtime imports out of the shared root so Convex isolate bundles can use protocol helpers without loading Node compression dependencies.

Meta/Flock catch-up keeps replica-bound checkpoints and merges into the live replica.
[Streams catch-up](../../.agents/docs/workspace-catalog-durability.md#streams-catch-up)
explains size selection and cursor-only timeout recovery.

Every workspace-owned Loro Streams stream ID must start with `{workspaceId}:` before any
feature discriminator; before adding or changing stream IDs, buckets, or token scopes,
read [Loro Streams UserSpace](../../.agents/docs/loro-streams-user-space.md).

Cloud auth callbacks reject credential failures; undefined permits anonymous transport requests.

## Session history

- `createSessionMirror` owns a local replica's history through one `HistoryWriter`, including
  legacy callbacks. No raw history writes or second writer; read flags never change ownership.
  Replica-less native documents: [session-data scope](src/session-data/AGENTS.md).
  UI/CLI business uses `SessionData`; follow its [scope](src/session-data/AGENTS.md).
- Writer and Loro reader id lookups (`locate`, `updateCopies`, progress cards, `readTurn`)
  use the per-document index in `history-id-index.ts`; never add a per-write full-list scan.
- Validate new turns and changed known fields before mutation. Invalid commands leave
  old values intact and throw content-free diagnostics. Preserve unknown string item
  types, stored extensions and unchanged opaque content without rewriting on open.
- Shared parsers retain JSON extension dictionaries, not arbitrary objects. `schema.ts`
  defines insertion layout: metadata strings stay primitive and only streaming fields
  use `LoroText`, including nested fields. Stored representations remain unchanged.
- Parser tests cover nested discriminators (`system_notice.name`) and correlated metadata.
  Fork regressions cross SessionDocument/HistoryWriter; mocked history updates are insufficient.
- Stored copies require writer-captured snapshots. Parse authored changes and new notices;
  external ACP imports are new input. Prepend without replacing initialization containers
  and reject colliding ids. Rollback covers only changed ranges, preserves other rows,
  and rejects identity/order edits except pending-to-seen on newly inserted user rows.
- Derive independent tool-field parsers from the tool schema. Validate changed fields
  and content blocks only; tool identity changes require the complete parser. Normalize
  legacy CLI selectors on new input only, preserving untouched historical values.
- ACP tool blocks and locations preserve declared `_meta` and extension keys. Unknown
  block types cannot bypass validation of known variants. Execution config stays closed.
- New writes and read normalization retain steer provenance for edit-and-resend.
- Scalar/fileDiff writes read only the requested field. Writer parsers retain schema
  refinements and filter/validate in one pass without mutating RPC schemas. `readStored`
  supplies detached hashing data, not copy provenance; keep `capture` protection.
- Streaming/mixed writes use indexed `updateTail`/`updateEntry` and child output windows.
  Preflight writes, preserve ownership/ids and invalidate stale indexes. Snapshot/progress
  never reads transcripts; full-history updates require structural or unwindowable work.
- Permission responses read request metadata and materialize only the matching turn;
  a supplied turn id restricts lookup. Preserve legacy JSON metadata.
- Pinned `loro-mirror` owns text-event optimization; schema and validation must not depend
  on a local patch. Subagent events preserve run identity and root ownership.
- External host inputs carry `kind: "external"` `author` metadata on queue and history rows.
- `src/session-agent-switch.ts` is the sole authority for agent identity comparison and switch boundaries (hydrated `agent_switched` notices and unhydrated `agent-switched:<turnId>` rows); `replay-prompt-builder.ts` produces bounded cross-provider replays (stripping thoughts and raw tool output without prose secret redaction), automatically downgrades `resume` replay when history crosses an `agent_switched` boundary, and `sessionAgentSwitch` in `MachineMeta.protocolCapabilities` gates per-turn `agentConfigId`.

Missing-history acknowledgements are exact-ID receipts; only the serialized host watcher adds them. `isMissingHistoryUserTurn`
reads the retained map and legacy scalar; new activation must not clear old acknowledgements.

Stopped queue rows retain paused drafts; explicit resends use new input identities.

## Machine protocol negotiation

- Sorbet management uses local RPC, owner-verified E2EE in encrypted workspaces, or the closed `machine/sorbet-control` allowlist in ordinary shared workspaces. Never forward arbitrary methods or credential values.

- Ask Question consumers must preserve Core note/replacement semantics and validate
  associations per the [notes contract](../../specs/ask-question-answer-notes.md).

- Independent Plan configuration uses Core's boolean `plan_mode`, including static
  capabilities, semantic dispatch, and UI toggles. Preserve `collaboration_mode`
  default/plan only for agents that advertise the legacy option; planning must not
  change permission policy.

- Session automation readers require `sessionAutomations` locally or `remoteAutomationControl` remotely; unsupported machines expose no controls, polling or connection warning.
- Before changing Code Collab diff methods or generation rows, read the
  [file-index contracts](src/AGENTS.md#code-collab).
- Daemon workflows gate on `MachineMeta.protocolCapabilities`, never CLI version.
  Missing means unsupported. Full-message schedules require v3 and `messageVersion: 1`;
  explicit per-schedule `definition.mcpServerIds` requires v4; on-demand AI title
  regeneration (`session/generate-title`) requires `sessionTitleRegeneration >= 1` and
  uses E2EE policy `{ lane: 'write', scope: 'session' }`.
- An ACP capability entry may carry the agent's advertised `authMethods`; absence means no probe
  has asked, and an empty list records that the agent advertises none. The same list is returned
  by a capability refresh. `methodId` on an authenticate `start` request is negotiated by
  `acpAuthenticationMethodSelection`, because the strict request schema rejects an unknown field
  on older daemons.
- ACP `cacheVersion` gates freshness, not readability. Preserve understood fields across
  versions and runtime-override matching; omit known-incompatible fields. Pre-v11 commands
  can contain project data: Machine Flock owns probe previews, Sessions own actual lists.
- Machine Flock retains complete `acpCapability` rows for older readers. Same-source
  option structures retain their stored current values; session selections live in Sessions.
  Per-model option rows may share a same-source shape across different current values.
  Quota deduplication compares reset jitter with the persisted baseline, never the last notification.
- Quota: share `src/subscription-quota.ts`; key `agentConfigId + limitId`.
  Bound Providers ignore legacy; delete scoped rows.

## Session goal control

- A goal action's transport follows what it does, not what the agent is. Status-only
  actions (`pause`, `clear`) use the `_lody/session/goal` request and must reach a
  goal whose prompt is still open; actions that start work (`set`, `resume`) run
  inside a Lody-owned prompt carrying `_meta.lody.goalControl`, because every unit of
  agent work needs a conversation entry to be attributed to. Never start goal work
  from the request path.
- Offer only the actions the runtime advertised in its ACP capability, never a
  provider name check. A goal turn carries no run configuration, so resuming cannot
  change model or mode. Behavior: [goal control Spec](../../specs/session-goal-control.md).

## Workspace MCP / Roles

Before changing MCP/Role catalogs, their UI consumers, per-turn selection, Role
creation/dispatch or authentication, read the [source contracts](src/AGENTS.md#workspace-mcp--roles).

Presence: E2EE requires UUID session IDs and bounded plaintext allowlists on publish/receive;
ordinary behavior stays unchanged. [Contract](../../.agents/docs/cli-lib-loro-presence.md).

Encrypted attachment manifests contain secret per-file keys and belong only in protected conversation content or local recovery receipts. Relay requests use opaque metadata and attachment-only grants; never publish a manifest or key in a URL. Format and recovery rationale: [attachment decision](../../.agents/notes/implemented/architecture/2026-10-28-encrypted-attachments.md).

Native `local_attachment` inputs require exact submission scope and explicit inheritance. Never backfill or silently discard them. [Contract](../../.agents/docs/cli-lib-session-files.md#native-local-references).

Shortcut sync preserves handled token/auth causes through SDK refresh, rather than producing new generic exceptions; [diagnostic ownership](../../.agents/notes/implemented/bug-fix/2026-11-17-shortcut-token-retry-diagnostics.md) remains with the client operation.

Session visibility rules live in `session-visibility.ts`; the renderer and Electron main share them.
