# apps/cli/src/session

`CLAUDE.md` links here; edit this file.

The 1,500-word ceiling covers dispatch and commit identity, output lifetime, Roost isolation, authorization, execution and handover.

[Docs](README.md); [worktree rules](worktree/AGENTS.md).

## Identity

- Authorize machines through injected access with the source CLI token; MCP verifies the frozen Turn requester under [MCP rules](../mcp/AGENTS.md).

- Never send an untrusted requester through workspace Machine RPC: it authenticates no member identity.
- Live status is a target-daemon Machine RPC read; durable metadata never substitutes for it.
- Require frozen human identity and pre-launch `humanInputReceipts`; recover via receipts,
  never role/author. [Rules](../orchestration/AGENTS.md).
- Host-scope Machine/Provider credentials. Use frozen Turn identity for attribution,
  authorization and commits; trusted conversation owner for GitHub network auth.
- Git: the owner's repository identity, an approved requester, the owner's native config,
  then LodyAI. Only a decided identity is exported as env. Non-owners never read machine config.
  `CloudPort` profiles: 60s deadline, retry failures, reject placeholders.
  Attribution preserves ACP. Owner changes replace ACP before prompt submission.

- Non-owner sessions skip `RYUGI_HOSTS_CONFIG` injection ([spec](../../../../specs/ryugi-feedback-delivery.md)).

## Dispatch

- Metadata reconciliation keeps four global slots, filling free slots independently; close dead turns and acknowledge empty queues only with causal proof.
- [Queue promotion](README.md#queue-promotion) preserves frozen fields and author; remove only after history+activation succeed. Queue/history dispatch share normalized config; JS-only undefined fields cannot invalidate unchanged encrypted inputs. Hold missing metadata in the TTL-bounded RPC stash; subscribe before join/sync.
- Missing-history recovery keeps `lastHandledUserMsgId` unchanged, records `missingHistoryUserMsgIds`, and surfaces `chat_failed`. Retire terminal stale activations into `settledActivationUserMsgId`. Late history never replays; only `hasPendingUserTurnActivation` decides pending work. Keep Stop data in control docs and pointers in meta.
- Encrypted promotion marks the row `queuedInput` and copies the queue item's signed
  `e2eeIntent`; start verifies that signature, never the row's writer, and encrypted rows
  take their resume target from Session metadata. An encrypted start runs only its signed
  input config, never the row's unsigned items. Only the owner principal may name the
  machine account as requester
  ([evidence](../../../../.agents/notes/implemented/architecture/2026-11-10-e2ee-signed-execution-intent.md)).
- Encrypted requesters come from the verified signer; access is decided locally; row
  `userId` is display only ([decision](../../../../.agents/notes/implemented/bug-fix/2026-11-06-e2ee-verified-requester.md)).
- Absent meta is unknown, not foreign: hold the TTL-bounded RPC stash until meta lands or
  a definitive verdict.
- Subscribe to RPC offers BEFORE awaiting Doc Room join/sync and never dispatch from the RPC
  handler; history sync is the durable fallback.
- Missing-history recovery never advances `lastHandledUserMsgId`: retain failed IDs in
  `missingHistoryUserMsgIds`, read legacy acknowledgements, and surface `chat_failed`.
- Retire a terminal stale activation into `settledActivationUserMsgId`; never claim the
  marker or rewrite `latestUserMsgId`, and report settled only if none survives.
- Never replay late history; recovery is a new send. Use last row per ID; stop no-progress repairs.
- `hasPendingUserTurnActivation` is the ONLY pending-turn predicate; consumers never compare
  pointers.
- Cancel data (Stop/interrupt): control doc; meta: pointer (`sessionCancelPolicy` gates durable interrupt). Never scan old docs for work or change active presence
  here (`../lib/loro/session-active-presence.ts`).
- Bound reconciliation per README (no per-trigger scans/throttles); close
  [dead turns](README.md#dead-turns); ack empty queues only with causal proof.

## Execution

- Machine identity recovery seals actual Turn admission before restart. Recheck after
  pre-owner awaits; sealed requests retain pending history and Inbox inputs without
  marking them handled, failed or canceled. Registered Turns block recovery even
  before presence publication.
- Gate LIST writes on user-entry sync (`turn-history-gate.ts`, 60s), including pre-open
  writes, never status/meta. Timeout preserves live metadata creation; disposal aborts it and releases waiters.
- Goals obey [this contract](../../../../specs/session-goal-control.md).
- Stop ends steer waits, not the owner fiber. Drain raw ACP or confirm termination before
  reusing an Agent. If release fails, detach that Agent, return the turn slot and report
  bounded background cleanup; the next input creates a new ACP. [Inbox admission](../orchestration/AGENTS.md); execution IDs stay fixed.
  Assistant ids use `userTurnId`; `invocation` owns source/requester/config; steer replaces it.
- Only dispatch producers publish `latestUserMsgId`, with history in `appendUserTurn`
  or Roost's `accept_input_and_dispatch` writer queue. Save human provenance first;
  guard live history/meta and newer activation; keep producer-specific tombstones.
- Turn execution writes only `processingUserMsgId` and `lastHandledUserMsgId`; no start
  or terminal path may read-await-rewrite the other slots.
- Never steer after cancellation or infer delivery from it. Stop uses
  preserve/discard; paused drafts require explicit resends; Edit & Resend uses preserve/keep,
  access revocation preserve/discard. Limit create/restore fences to initialization.
- Promote only proven non-delivery via `steerTurnStatuses`, never producer pointers.
  Unknown never replays; RPC ACKs never revive history. Encrypted recovery preserves terminal
  decisions and newer pointers, closes partial replies with one notice, and isolates unrelated failures.
- MCP selection or mounted-configuration changes retire ACP between prompts; such steers become new turns.
- Config uses its owner signal; fence mutations after interrupt.
- Resume must REOPEN the in-progress assistant entry, clearing
  `finished`/`endedAt`/`permissionWaitMs` there only; never write `finished=false` from teardown.
- Keep JSON-RPC/transport matching in `acp-error-classification.ts`: disposed/stale `-32603` =
  `agent_disconnected`, Harness compression mismatch = `acp_session_storage_incompatible`.
- Stale ACP: retry once before any event; retire, retain cleanup, keep the turn. Never retry submitted
  Inbox inputs (human-plus-batch too).
- Completion publication follows [notification ownership](../lib/notifications/AGENTS.md).
  `TurnHandle` (`turn-control.ts`) scopes `settleOnCompletion` to the active `turnId`
  (cleared on `advanceTurn` steer), and `pendingCompletionSettles` bridges the
  post-release window into atomic completion `setLastMessageAt`.
- No content: `recordSilentTurnFailure`, not `setDispatchHandled`. Await
  `turnProducedVisibleOutput` before `finalizeTurn`; finalize, advance pointers, fail open.
- Turn summaries and diff content share CLI-local ACP evidence. Git statistics never populate turn history.
  Workspace totals follow [Code Collab rules](../lib/code-collab/AGENTS.md#invariants).

## Lifecycle

- Only committed archive transitions authorize [native synchronization](../../../../.agents/notes/proposed/feature/2026-11-03-agent-session-archive.md).
- Workspace-reading turn results finish before release under one bounded budget; timeout/shutdown cancels remaining stats and fences late writes. Presentation and turn-bound image uploads may follow with owned waits. Shutdown prioritizes release receipts; its final second bypasses stuck finalizers with failed Inbox releases and clears execution IDs (never during normal operation). All waits come from `turn-budgets.ts` with Desktop's larger grace. Only `freeTurnSlot` frees slots.
- [Roost](README.md#roost-history-paging): gate owner/backend. Writers forbid keyring/rotation/fallback, removed-history revival, uncertain steer replay/retry and log/receipt pruning. Atomic edits/digests/metadata; agent v2/renderer v3. Roost 0.4.0 `NodeLodyHistory` owns multi-writer input, `adoptPermissionOutcome` and `supersede`/`supersedeAndAppend` (rollback unsupported); local causes+RPC stage/code/ID. Native proofs gate path reuse/goal read elision; head/watch replaces Loro cursor. Scan catch-up receipts outside the writer queue, yield between body pages, verify retained bodies against one checkpoint (shared bounded repair cancels on retirement/shutdown), and sync Roost streams via Effect `makeDurableStream` on `{workspaceId}:sh:{sessionId}` (`lody`
  plaintext; `lody-ec` `LSCE v2` `roost-update` under `<encryptedRepositoryDirectory>/roost/`);
  remote-owned reads use read-only partial replicas (`roost-remote-cache.sqlite3` or encrypted `remote-read.sqlite3`).
- `Session.createAgent` gates ACP spawn; failures reject JSON-RPC. Terminals: argv (shell for unsplit lines only), direct exit and bounded drain. Managed Codex reused-refresh retries once after process cleanup, delay and live Provider recheck; other auth errors do not.
- Child tabs reuse parent workspace. Publish only `['dotlodyPath']` in `MachineMeta`; frontends derive session paths. `sandbox.spawn` returning output requires `captureOutput: true` and a 4 MiB cap; ACP stdio does not capture.
- Keep startup stderr: [rules](README.md#start-failures).
- Shutdown: `cleanUp({ keepWorkspaceDocumentOpen: true })`, MessageHandler's final flush, then `cleanUp()`; never close the doc first.

## Sagas

- ACP processes and worktrees start at dispatch, never while a draft is typed
  ([decision](../../../../.agents/notes/implemented/simplification/2026-10-16-remove-draft-session-preparation.md)).
- Credentials are runtime leases: a failed creation releases that generation; local has none.
- Nested child Sessions are rejected: ownership resolves one parent hop only.
- Resume/archive use `resolveSessionAcpTargetId` (never `pendingAcpFork`); fork uses `resolveForkableAcpOrigin`, and materialization clears `pendingAcpFork` via `setACPSessionId`. Source runtime config copies only at its user-turn fence.
- Fork commits at `persistPendingChanges()`, never cloud sync. Persist its placeholder
  before ACP; failed commits terminate and durably delete the target. Post-commit
  display projections stay outside compensation.
- Active-turn fork requires advertised `_meta.lody.forkAtTurn = { version: 1 }`; pass adapter
  `_meta.lody.turnId` unchanged as `acpTurnId`, and reuse source Git identity only for an exact requester.
  New-worktree forks require native support, persist target-doc `forkOperation` before return,
  publish target meta only after final commit, clean ACP/worktree/branch with a durable failed
  receipt, and stay idempotent on retry.
- Fork recovery fail-closes via machine-local markers under `withForkOperationLock`; never enumerate rooms or clean unowned docs ([details](README.md#fork-saga-recovery)).
- Edit-and-resend prepares `forkAtTurn` (`session/new` for the first User), cancels the exact
  turn, waits for release, then commits history/meta. Its barrier excludes queue promotion,
  dispatch and steer. Keep the queue, User attribution/config/attachments; use new turn/ACP ids.
  Never replay transcript or roll back files.
- [Mid-session agent switches](README.md#mid-session-agent-switch-handover) use session-agent-switch.ts Effect v4 preparation, runPromptWithHandover, and HandoverWriteFence. Validate targets, sync, and Automation native-session locks before retiring live runtimes; reuse matching live processes on clear_stale_marker; persist switched meta before writing agent_switched notices; and disable stale-ACP auto-retry on handovers or transport_ambiguous. Persist prompt_submitted before prompting, reverting provable non-submission with bounded notSubmittedAcpSessionIds flushes.

## Access

- Never write per-session `sessionLaunchConfig`: the first `session/create` payload is transient,
  and resume and dispatch resolve only from this machine's Agents and the project. Session
  metadata names the Agent; never take launch settings or scripts from it.
- Dispatch access: local policy, then optional-cloud three-state. The owner cache or a member
  allow confirmed <1h ago may allow offline; `remote_missing`/definitive `denied` fail the turn;
  `indeterminate` stays pending behind `verifyMachineAccessWithRetry()`. A throw is never denial.
- Only confirmed backend verdicts write caches (allow refreshes `verifiedAt`, deny clears,
  `indeterminate` nothing). Owner hits recheck with `forceBackendVerification`; member
  entries bind requester, project, CLI account and Machine.
