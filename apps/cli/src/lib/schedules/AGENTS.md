# Scheduled automation

`CLAUDE.md` is a symlink to this file.

- Encrypted workspaces sync definitions and Registry through the existing protected
  Repo. Generated turns use the ordinary verified-signer execution gate and shared
  userTurnId journal claim. Both handoff and actual start require the definition's
  verified original signer, and manual runs also require the request signer.
  Schedule ownership fields and machine-derived turn signatures never grant that
  authority by themselves. Local human CLI commands may sign declarations with the
  admitted machine key only for that same machine; cross-machine edits require a
  personal device. Pause preserves declarations without signing; resume signs the
  current definition again. Pause rotates activation to revoke older queued runs.
  Disabled definitions block automatic execution; a later human Run now retains
  the paused state and requires matching definition and manual-request signatures. [Origin contract](../../../../../.agents/notes/implemented/bug-fix/2026-10-28-e2ee-schedule-origin-authorization.md).
- Schedule definitions live in `schedule-<id>` Loro docs. The workspace `:sr`
  Flock Registry is the execution gate. A definition must match its published
  fingerprint; existence discovery must never republish or enable an orphan.
- `schedule-workspace.ts` owns subscriptions, clock wakeups and target facts;
  `schedule-engine.ts` owns serialized planning and handoff; `schedule-store.ts`
  owns the Host-local SQLite ledger. Cursor advancement and a run intent share
  an IMMEDIATE transaction. Preserve cursor/run ids across restarts.
- Session history goes through `sessionData` (`readSessionHistory` reads,
  `commands.appendTurn` appends missing entries); there is no whole-list rewrite.
- Freeze the task name in `userTurn.scheduleRun`, bound to the exact input id,
  for notification presentation; never infer scheduled execution from Session metadata.
- Freeze PreparedSessionInput before mutation. Its fixed Turn stays prepared until
  latestUserMsgId commits, after which the ordinary watcher owns execution. Never change
  Session/Turn ids, reset status/title, or unwind committed dispatch on retry.

- Disconnected cloud Registry blocks handoff. schedule-sync-gate.ts requires initial
  and current-connection sync; local bypasses only transport, never ownership/config checks.

- Due runs do not wait for other runs of the same Schedule or Agent configuration.
  Session dispatch owns conversation ordering; complete messages still defer while
  their destination chat's own Turns are busy. Delegated Operations the chat still
  awaits block run completion, never message admission, so a manager chat waiting on
  its children still receives the message. Preserve ledger completion and recovery tracking.
- Configuration unavailability is recoverable without consuming an attempt.
  Infrastructure failures use bounded backoff; all prehandoff work expires after
  its fixed dispatch age. Only unprepared pending automatic runs may be superseded.
- Commands are transport-neutral: local CLI/MCP uses the private daemon socket;
  cloud one-shot commands use the workspace Repo. MCP list/show/propose/propose_edit/pause
  are available to all Agent Sessions; create/edit/resume recheck Session ownership and cap
  stored/resulting definitions and existing-chat runs by the invoking permission tier
  (unknown requires a person; human CLI has no tier cap). Retry interval rules use the
  landed request anchor (`requestId` replay), recording `requesterSessionId` and one
  idempotent notice per write. Only the command client resolves `LODY_AGENT_SESSION_ID`
  from Agent/script children; human desktop terminals clear that marker. The
  service uses only the explicit requester and waits for workspace metadata before
  cloud Session-owner checks. Daemon environment never supplies request identity.
  These restrictions do not isolate arbitrary shell access.
- `propose` uses validated named rules (`ScheduleProposalRuleSchema`), never cron, and takes
  effect only after human confirmation; repeated `requestId` reports card outcome. Ask when
  prompt, rule or destination is unclear. `propose_edit` publishes a `schedule_edit_proposal`
  carrying only changed title/prompt/rule and `scheduleContentRevision`.
  [Decision](../../../../../.agents/notes/implemented/feature/2026-09-24-machine-owned-scheduled-tasks.md).
- Explicit `mcpServerIds` requires schedules v4: explicit selection (including `[]`) wins;
  absent inherits existing-chat choice or project then workspace defaults after confirming
  catalog baseline. Freeze before preparation, retain on retry; `null` clears on update,
  UI/proposal edits preserve it.
- Schedule v2 preserves string/boolean config. At handoff project exact legacy boolean
  literals for declared booleans and omitted semantic fast/fast-mode options; explicit select
  declarations retain strings. Never migrate definitions or ledger fingerprints.
  [Fast decision](../../../../../.agents/notes/implemented/bug-fix/2026-10-26-schedule-fast-compatibility.md).
- Use ordinary Session config defaults/validation plus the Agent tier bound. Never put
  credentials or provider exception text in Registry runtime rows or logs.
- Absent `definition.project` means chat-only: no lookup, target project, `repoFullName` or
  `baseBranch`. Validate present local projects against the owning machine's Flock. Keep
  production `prepareSessionInput` coverage in `schedule-session-preparation.test.ts`.
- Manual triggers have no next slot; Registry requests plan them. `new_session` derives one
  Session per run; `existing_session` requires the owner's unarchived same-Agent chat;
  `own_session` picks the first usable schedule/epoch/sequence id (skipping archived/deleted/
  Board-detached; sequence 0 keeps legacy identity). Persist selected Session with
  preparation; retries validate it. Archiving after prep fails `SESSION_UNAVAILABLE`; before
  prep blocks recoverably.
- Optional `boardId` belongs to definition and Registry fingerprint. Missing/archived Boards
  block with `BOARD_UNAVAILABLE`; existing destinations must be non-coordinator members.
  Created Sessions carry only `boardId`. Board schedules default to `own_session`.
  `_lodyScheduleId` follows scheduled input and Inbox continuations, producing passive
  `schedule` Board events. [Flow](README.md).
- A Role reference resolves at preparation via `resolveScheduleRunRole` on this machine,
  freezing target/config/revision/prompt; retries validate that Agent. Missing/ambiguous
  Roles block recoverably (`ROLE_NOT_FOUND`/`ROLE_INSTANCE_UNAVAILABLE`), never falling back
  to `definition.agent`. Prefix only new chats and record Role snapshot. Reject
  `existing_session` and machines without `scheduleAgentRoles`; explicit Agent clears it.
- Dispose Schedule workers before workspace teardown; timers/evaluations must not survive
  revocation. Tests use injected clocks, sync barriers and temporary SQLite.
- Complete messages require schedules v3 / `messageVersion: 1`, retaining full payload and
  staged attachment bytes in fingerprints/ledgers; busy destination chats defer without
  interruption. Cancellation waits for durable dispatch reconciliation.
- Skip only unprepared legacy Claude quota shortcuts without Turn association.
  [Decision](../../../../../.agents/notes/implemented/bug-fix/2026-10-30-discard-unassociated-quota-reservations.md).
- Retain terminal one-time messages for seven days from runtime projection, then purge
  document/Registry/runtime/manual rows and tombstone. Busy docs retry; generic Schedules
  are never swept. CRDT compaction is separate.
- A complete-message Schedule ID is consumed by durable dispatch across all later
  activations. Consult the persistent ledger before planning/processing another run;
  derive cross-activation sent state from that ledger, never a cached runtime row.
  Complete-message prompt reads derive from atomic input blocks, and their activation
  floor is the once instant so concurrent same-reservation creates share a fingerprint.
