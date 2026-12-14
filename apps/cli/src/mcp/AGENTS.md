# Lody MCP rules

Parent rules apply; see [README](README.md).

- Route Session/catalog tools via `session/call-tool` to the daemon repo in every
  composition, never a second replica or child `lody` CLI. Reuse SDK-parsed arguments
  and validate daemon inputs in `session-tool-router.ts`; scope replica/identity with
  ALS in `session-command-environment.ts`. Require exact workspace/machine scope
  and an active Turn (local: its user). After a clean release, the same live Agent
  still acts for that Turn until Stop, its exit or the next Turn.
  Cloud keeps remote/collaborator auth and catch-up; same-machine owners use the daemon repo.
  `cli/call-tool` permits only read-only TERMINAL_SESSION_TOOLS under daemon identity.

- MCP sharing requires the active Turn user to equal the CLI authenticated account.
  Fail closed on shared-machine account mismatch; never substitute the machine owner.

- `lody_mcp_configure` derives the workspace from MCP context and reauthorizes with the
  daemon credential. Require an explicit human request for configuration/credentials.
  Create random ids without default selection; UI/CLI owns review, updates and selection.
  Credential fields allow only `${VAR}` or daemon passthrough; never echo connection values.
  Changes affect future starts, never the running Agent.
- End every HTTP response; answer `GET /mcp` with 405. Apply `withLoopbackNoProxy` last
  in `session.ts`/`acp-runner.ts` env assembly (`NO_PROXY` and `no_proxy`).
  [Rationale](README.md#http-and-loopback).
- Bound every Agent-authored persisted field, collection, complete configuration, and catalog.
  Serialize per-workspace Agent config writes before checking local name/count bounds;
  the shared CRDT is not a global CAS. Keep catalog writes locally durable while surfacing sync
  failures as unsynced.
- Explicit Role ids need no mention grant. Freeze target/config/prompt/revision.
  Local-project children stay on the caller machine; remote Roles use enabled linked
  GitHub repositories. Delegation requires both machine-owner and invoking-human access.

- Operation identity comes from active Host dispatch, never credentials or Session
  ownership. Freeze requester/source ids and notification origins; unresolved exact
  input provenance rejects retryably before acceptance. Recovery checks current access.
- Role creates accept stable `agentRoleInstanceId`, or a machine plus an unambiguous
  target. `agentRoleMachineId` and `machineId` must agree. Work context must match;
  no automatic fallback. Manual Agent/run-config overrides are ignored.
- Role/Schedule direct writes retain the [permission cap](../../../../packages/platform/AGENTS.md#agent-authored-configuration).
  Role proposals/CLI publish [review cards](README.md#agent-role-proposals);
  Save checks ownership and patches current text.

## Tools

- Align chain caps and MCP guidance; create/chat forbid courtesy, duplicate callbacks
  and depth-limit evasion. Reject new chats to the active input's Agent sender; isolate
  rejected batch items.
  Prefer the active Turn's frozen audience for sender checks; read exact input history
  only when the sender is unresolved. Sender provenance does not grant user authority.

- Single and batch chats default to `deliveryMode: "queue"` and steer only on `deliveryMode: "steer"`; recovery replay never steers. Never activate a steered or existing `pending_apply`
  turn. Uncertain delivery fails with `STEER_DELIVERY_UNKNOWN`, never a replay.
  [Contract](../../../../specs/session-orchestration.md#agent-chat-to-a-busy-session).

- Catalog uncertainty is retryable, not INVALID_ITEM. Agent defaults require fresh
  catalogs and inferred defaults rederive until authored; explicit access remains strict.
  Follow [freshness rules](README.md#machine-catalog-retry-guidance).

- `lody_session_manage` `pr_*` actions act only on the calling Session from MCP context,
  with source `agent`. `lody_simulator_preview` serves native apps (`ios` macOS-only, fixed
  at build); web previews use `lody_report_preview_candidate`. Bind local control to MCP
  context and resolve the user in the daemon; return operation handles, reuse existing owners.
- Share `lib/resource-discovery.ts`. Daemon catalogs report `catalog_syncing` before
  baseline; Role targets require fresh sync. Use active-Turn identity and `canReadAgentRole`.
  Preserve unavailable readable Roles, three-state presence and credential allowlists.
- MCP defaults wait <=1s for daemon baseline; cold cache requires persisted remote
  checkpoint, else retryable rejection. Freeze ids; `[]` bypasses defaults.

- Discovery shares `lib/resource-discovery.ts`: daemon caches are local-first (own/persisted Flocks stay usable; cold remote Machines degrade only their rows); Role target
  validation requires fresh sync. Standalone CLI
  syncs unless `--offline`. Use active Turn identity and `canReadAgentRole`;
  explicit creation keeps its separate grant contract. Keep unavailable readable Roles,
  three-state presence and credential allowlists.
- MCP defaults first wait up to one second for the daemon reader's baseline. On timeout,
  only a persisted remote checkpoint for that workspace Flock permits cached defaults;
  business rows alone are insufficient because they can be authored locally. Without
  evidence, return retryable `SYNC_UNAVAILABLE` before accepting an Operation. Freeze
  accepted IDs. Explicit selections bypass defaults. Session startup keeps complete
  local selected rows with a warning; cold missing rows fail. Waits never stop the reader.
- Directory cursors bind resource, workspace, user and filters. Operations additionally
  bind requester Session and query only that user's machine-local rows; list replies
  contain no canonical prompt or assistant output. See
  [discovery Spec](../../../../specs/resource-discovery.md).

- Canonicalize entity selectors to stable IDs before acceptance, failing closed with `Did
  you mean` restricted to `canReadAgentRole` and authorized targets ([selectors](README.md#entity-selector-resolution));
  keep strict schemas. Create/chat require caller-chosen Operation ids; create persists
  before availability checks, `resume: true` recovers without a prompt, completion delivers
  via Inbox (no wait tool; forbid new `wait=true`).
- Chat inherits omitted mode/model/options from target's last model turn, else last matching
  turn; explicit fields win; model changes drop old options. Validate effort/Fast against
  final model without probe-mismatch rejection. Drop incompatible inherited selectors; only
  explicit misses block. Fill builtin mode only if empty. [Rationale](README.md#chat-configuration).
- Create MCP order: explicit, `sourceTurnId` selection, project defaults, workspace defaults;
  chat uses target's latest choice. Preserve `[]` and freeze at acceptance.
- `lody_session_create_options` publishes modes/option ids/types/choices per config, never
  current values; stay sparse by default, expanding on explicit queries. Daemon reads use
  its replica without starting Streams sync (`SYNC_UNAVAILABLE` is retryable).
  [Freshness](README.md#machine-catalog-retry-guidance).
- Machine presence is online/offline/unknown via `classifyMachinePresence`: absence from an
  unsynced view is unknown; block dispatch/report `MACHINE_OFFLINE` only for definite offline, never on
  an RPC timeout. Unknown proceeds under its own deadline. Expose three-state liveness,
  never a boolean.
  Contract: `specs/loro-ephemeral-presence-channel.md`;
  [cold-start rationale](README.md#machine-presence).
- `session_list` defaults to 20 (max 100) and `session_history` to 10 (max 50,
  8,000-token default, 128 KiB cap, optional `compact` format);
  keep the MCP surface bounded though the CLI retains `session history --all`. `session_list`
  and `session_status_many` derive busy/idle from the same history, durable queue, presence, and
  Machine RPC snapshot. Other Machines' Sessions use [transient reads](../lib/loro/AGENTS.md#opening-a-doc-pulls-its-stream);
  an unreadable Session degrades only its own item.
  Operation rules: [orchestration/AGENTS.md](../orchestration/AGENTS.md).
- `session_history` pages through `SessionData.history.readVisiblePage`, never `getHistory()`:
  `limit` counts displayable turns, the cursor is the raw position from the previous page, and
  hidden/empty rows never shift it. A page reports `hasMore` from the underlying raw rows, so a
  scan budget never claims the history ended. Session mentions expand to
  `[@Title](lody://session/<id>?workspace=<id>)`; accept bare ids and legacy
  `session://` URIs too. Explicit workspace must match the tool context.
  ([contract](../../../../specs/deep-links.md))

- Keep one published tool per job ([catalog size](README.md#catalog-size)): a batch form
  is a mode of its single tool and a low-frequency family is an action tool, each validated
  by its own unchanged schema. Never put a read in a mutating tool's family when that drops
  its `readOnlyHint`; a name or read-only change updates the guards in `lody-mcp-server.test.ts`.
  Zod is the only schema for validation, catalog and help: mark legacy, batch and collapsed
  fields with the `tool-signature.ts` keys, and keep every field description reachable
  ([help](README.md#command-help)).

- Single create/chat attachments require durable Operations and the calling daemon's
  `sessionInputAttachments` capability. Resolve relative paths against the calling Session's
  authoritative workspace, never the daemon cwd or target workspace. Freeze references
  before acceptance; retries use stored references. Legacy wait and batch schemas reject
  attachment arguments. See [input Spec](../../../../specs/cli-session-attachments.md).

- The user-owned inherited `collaborationStopped` barrier rejects delegation. Agents and
  completion callbacks must never clear it; execution also fences setup and prompt dispatch.
- `lody_session_create` enforces mutual exclusion across `standalone`, `parentConversationId`,
  and `useCurrentSessionAsParent`, authorizes any named parent and its root via
  `resolveSessionRootConversationId` in both async and legacy wait paths, and skips the
  Role auto-Tab default when `standalone: true` or `parentConversationId` is set.
  `lody_session_manage` `set_parent` and `settle` run under `withMcpSessionManagementContext`,
  authorize target and parent/root before writing, and deduplicate batch ids after selector
  resolution. Standing guidance stays limited to the two owner-approved sentences in
  `lody-mcp-server.ts` ([details](README.md#hierarchy-standalone-creates-and-proactive-settle)).
