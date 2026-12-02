# Archive snapshots across the Streams upgrade

Status: implemented
Translation: current

[中文](2026-11-19-archived-streams-snapshot-upgrade.zh.md)

## Abstract

Archived LAN sessions need explicit snapshots because their streams may never reach the automatic upload threshold. Updating to `loro-repo 0.25.1` and `streams-crdt 0.21.1` removed the patched snapshot-manager entry used by the fork, although the repository patch still applied. The fork retains a narrow `repair` entry in the pinned transport and calls it through the existing repository adapter. It bypasses automatic upload thresholds and the newer-snapshot comparison while retaining the capture safety checks; it changes no wire format.

## Responsibilities and decision

`StreamsTransportAdapter.uploadDocSnapshot` and `uploadFlockDocSnapshot` resolve the joined room. The transport snapshot manager owns permission checks, serialization, complete server cursors, absence of pending local writes, captured-version checks, and current/open room checks before upload. Archive-triggered repair also refuses an in-flight upload or an unfinished initial join.

Explicit archive uploads bypass the byte/foreign-writer thresholds and the `tailBytes <= snapshotBytes` check. Thus an unchanged tail can be re-uploaded, and a local cursor behind the hub snapshot can replace it with an earlier valid offset; the hub may retain more entries, as with the previous patch. Ordinary debounced uploads retain the upstream behavior. The runtime's `uploadSnapshotForTesting` helper is not used: it does not retain the same snapshot-manager admission and capture path.

Both versioned patches must travel together. Regenerating the repository patch alone cannot detect the missing private transport method. The same two patches also guard FastSnapshot imports onto non-empty `LoroDoc` replicas (`createLoroDocAdapter().applySnapshot` in `@loro-dev/streams-crdt`, plus `SqliteRepoStore.saveDocSnapshotBody` and `IndexedDBStorageAdaptor.mergeSnapshots` in `loro-repo`) by hydrating the snapshot in a temporary `LoroDoc` and importing an incremental `mode: 'update'` delta, avoiding `loro-crdt`'s `change_store.rs` (`counter should be continuous`) WASM panic when a lagging replica hits `410 Gone` after archive compaction or merges mismatched SSTable snapshots. The owning behavioral regressions are [archived-session-streams.test.ts](../../../../apps/cli/src/lib/archived-session-streams.test.ts) (archive snapshots and hub retention after restart), [loro-snapshot-import-recovery.test.ts](../../../../apps/cli/tests/loro-snapshot-import-recovery.test.ts) (`410 Gone` recovery and cross-instance SQLite merges), and [local-window-bootstrap.test.ts](../../../../packages/components/tests/local-window-bootstrap.test.ts) (cold/live bootstrap and IndexedDB merges). Tests against synthetic streams establish the pinned package combination; they do not establish compatibility with future private transport APIs.

Current behavior: [what the hub keeps](../../../docs/lan-host.md#what-the-hub-keeps).
