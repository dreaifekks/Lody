# Streams 升级后的归档快照

Status: implemented
Translation: current

[English](2026-11-19-archived-streams-snapshot-upgrade.md)

## 摘要

LAN 会话归档后可能再也达不到自动上传阈值，因此需要显式上传快照。升级到 `loro-repo 0.25.1` 和 `streams-crdt 0.21.1` 后，fork 使用的快照管理器补丁入口消失，但仓库适配器补丁仍能应用。fork 在固定版本的传输层保留小范围的 `repair` 入口，由原有仓库适配器调用。显式归档绕过自动上传阈值和已有快照进度比较，保留捕获快照的安全检查，不改变线协议。

## 职责与决定

`StreamsTransportAdapter.uploadDocSnapshot` 和 `uploadFlockDocSnapshot` 负责找到已加入的房间。传输层快照管理器负责权限检查、串行执行、完整服务器游标、没有待上传本地写入、捕获版本检查，以及上传前房间仍然有效且未关闭的检查。归档修复还会拒绝正在上传或首次加入尚未完成的状态。

显式归档绕过字节阈值、外来写入者阈值以及 `tailBytes <= snapshotBytes` 检查。因此无增长时也可重传，本地游标落后于 hub 快照时也可用较早的合法 offset 替换快照；hub 最多多保留一些条目，与旧补丁一致。普通防抖上传保留上游行为。不采用运行时的 `uploadSnapshotForTesting`：它没有经过相同的快照管理器准入和捕获路径。

两个版本化补丁必须一起维护。单独重新生成仓库适配器补丁，无法发现私有传输方法已消失。这两个补丁同时负责保护非空 `LoroDoc` 导入 FastSnapshot 的路径（`@loro-dev/streams-crdt` 的 `createLoroDocAdapter().applySnapshot`，以及 `loro-repo` 的 `SqliteRepoStore.saveDocSnapshotBody` 和 `IndexedDBStorageAdaptor.mergeSnapshots`）：先用临时 `LoroDoc` 解包快照再导出增量 `mode: 'update'` 合并，避免落后副本在归档压缩触发 `410 Gone` 恢复或跨实例合并错位 SSTable 快照时命中 `loro-crdt` `change_store.rs`（`counter should be continuous`）的 WASM panic。归属行为回归测试包括 [archived-session-streams.test.ts](../../../../apps/cli/src/lib/archived-session-streams.test.ts)（归档快照与 hub 重启后保留条目）、[loro-snapshot-import-recovery.test.ts](../../../../apps/cli/tests/loro-snapshot-import-recovery.test.ts)（`410 Gone` 端到端恢复与 SQLite 跨实例合并）以及 [local-window-bootstrap.test.ts](../../../../packages/components/tests/local-window-bootstrap.test.ts)（冷/热窗口启动与 IndexedDB 合并）。合成流验证固定依赖组合，不证明未来私有传输 API 仍然兼容。

当前行为见 [hub 保留的数据](../../../docs/lan-host.md#what-the-hub-keeps)。
