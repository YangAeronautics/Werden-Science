# W48 副作用只读评估：用户科研数据根 `~/WerdenScience`（2026-12-21）

- **评估对象**：`<USER_HOME>\WerdenScience`（用户科研数据根，下称“用户根”）。
- **触发事件**：W48 Web 卸载/重启流程中，插件短暂回退写入用户根；`.werden` 目录的写入时间为 2026-12-21 11:15:15–11:15:20（Asia/Shanghai）。
- **评估方式**：只读复制用户根关键状态到临时审计目录，与最近备份 `werden.db.v12.backup`、main-only DB、源码与用户自定义 pack 源文件比对；**未修改、未回滚、未删除用户根任何文件**。
- **审计副本**：`<TEMP>\werden-w48-userdata-audit-20261221`（复制后所有检查均在该副本/只读查询上完成）。
- **结论（摘要）**：W48 回退窗口**未发现任何测试课题、对象、会话、论文或锚点写入**；`werden.db` 完整性正常。窗口内实际变更仅为：
  1. `events` 追加 8 条 `preset-rejected` 事件（seq 647326–647333）；
  2. 由这 8 条事件派生的 `continuity_*` 投影与 continuity brief 重新计算；
  3. `.werden/agents/*.md` 8 个投影文件按 SQLite 权威状态重建（来自用户自定义 pack，不是默认模板）；
  4. `telemetry.db-wal` 为 0 字节，`telemetry.db` 主文件未变化；
  5. `manifest.json` 被原子重写但当前 `rootId` 有效，源码路径会复用已有 rootId，无证据显示 rootId 变化。
- **新缺陷（交研发工程）**：8 个用户自定义 Preset 在 DSH `0.3.0-rc.4` 下因 `tool-todo (@deepseek-ai/dsh-tool-todo)` 配置缺少必需项 `allowParallelInProgress` 被拒绝；这是 rc.4 兼容问题，不是数据损坏，但该 8 个自定义 Preset 目前无法加载。

## 1. 文件状态与哈希（复制时）

| 文件 | 大小（B） | SHA-256 | mtime（Asia/Shanghai） |
| --- | ---: | --- | --- |
| `.werden/manifest.json` | 86 | `8F0A8B33F39847F0CBA0D850D03D9D7A9F111AE0722BACF189A3FE17029EF166` | 11:15:15 |
| `.werden/werden.db` | 158732288 | `D8DF72510D28C4309BA1333DA2C46061A585A09FC1CD35452FF10ED34DBB886B` | 10:06:12 |
| `.werden/werden.db-wal` | 107152 | `72F53D0F8CC0E566799ED91DF14AD20386E983C4E2AA5020B94ED9C2AB1A4529` | 11:15:20 |
| `.werden/werden.db-shm` | 32768 | — | 11:15:15 |
| `.werden/insights/telemetry.db` | 2048000 | `62EBCD8AB445CABEF4EE3B98FB7D0AF4260095963A5CA0FF40EC531BC9A82F75` | 2026-12-15 11:02:45 |
| `.werden/insights/telemetry.db-wal` | 0（空文件） | `E3B0C44298FC1C149AFBF4C8996FB92427AE41E4649B934CA495991B7852B855` | 11:15:19 |
| `.werden/insights/telemetry.db-shm` | — | — | 11:15:19 |

`manifest.json` 内容：

```json
{"rootId":"0f2f0321-4e07-4122-b89d-98b318b48611","layoutVersion":1,"schemaVersion":13}
```

8 个 `.werden/agents/*.md`（均为用户自定义 `medical-aging-pack` / `tcm-clinical-pack`，不是默认模板；mtime 均为 11:15:15）：

| 文件 | 大小（B） |
| --- | ---: |
| `medical-auditor.md` | 3678 |
| `medical-cohort-lead.md` | 3605 |
| `medical-experimenter.md` | 3265 |
| `medical-ideator.md` | 3544 |
| `medical-mvp-pilot.md` | 3496 |
| `tcm-auditor.md` | 3301 |
| `tcm-experimenter.md` | 3098 |
| `tcm-study-lead.md` | 3150 |

## 2. 数据库完整性与内容比对

- **完整性**：当前副本（含 WAL）`PRAGMA integrity_check = ok`；main-only 副本 `ok`；最近备份 `werden.db.v12.backup` `ok`。
- **schema**：当前 `user_version = 13`；备份为 v12（评估时未执行迁移或写入）。
- **含 WAL 与 main-only 全表内容比较**：只有以下表不同：
  - `events`
  - `continuity_briefs`
  - `continuity_capture_cursor`
  - `continuity_checkpoints`
- **其余业务表内容哈希完全一致**：`topics`、`objects`、`session_bindings`、`agent_revisions`、`paper`、`anchors`、`membership`、`topic_objects` 等。
- **未新增科研数据**：W48 回退窗口内未新增测试课题、对象、会话、论文或锚点；没有发现数据损坏证据。
- **备份 v12 对照**：`topics=2`、`objects=6`、`session_bindings=23`、`membership=8`、`topic_objects=6` 与当前一致；`agent_revisions` 59→90、`events` 647258→647333 属 12-17 之后既有的用户活动，不能归因于 W48 回退窗口；无损坏证据。
- **WAL 追加内容**：`events` 新增恰好 8 行（seq 647326–647333），全部为 `preset-rejected`，对应上述 8 个用户自定义 Preset id。
- **continuity 投影**：`continuity_capture_cursor.seq` 647325→647333；`continuity_checkpoints` 两行（topic `5e1bf4a3-39bb-44a4-92d0-243dde40911d` 与 `:legacy-home:`）`last_seq` 647325→647333，`updated_at` 更新为 `2026-12-21 11:15:20.710 / .715 +08:00`；`continuity_briefs` 两行重新生成（新 briefId `803171d0-af33-48bd-a95d-9be935e7aa9f`、`66e48ed6-ed9c-4e98-94e7-c9aeb808bf62`，`as_of_seq=647333`，`generated_at` 同上）。

### 2.1 8 条 `preset-rejected` 的原因（rc.4 兼容缺陷）

8 条事件的 `reason` 均为：

```text
HarnessError: tool-todo (@deepseek-ai/dsh-tool-todo): invalid config:
  - $.allowParallelInProgress missing required value (at allowParallelInProgress)
```

判读：W48 启动 rc.4 时，这 8 个用户自定义 Preset 的 `tool-todo` 配置不满足 rc.4 的必需字段要求而被拒绝。事件是兼容性拒绝回执，不是测试数据写入或数据库损坏；但这些 Preset 当前在 rc.4 下不可加载。建议研发工程在新分发前修复自定义 Preset 的 `tool-todo` 配置迁移/兼容（补齐 `allowParallelInProgress` 或按 rc.4 schema 迁移），并在新分发宿主中验证加载。无需删除这 8 条审计事件。

## 3. `agents/*.md` 是否为默认模板重写

**结论：不是默认模板重写，而是用户自定义 pack 投影在 SQLite 权威状态下的启动重建。**

- 8 个文件对应 `medical-aging-pack` / `tcm-clinical-pack`，provenance 为 `local-workshop`，导入时间 `2026-12-18T07:47:12Z`。
- 数据库 `agent_revisions` 中 8 个 agent 记录均为 revision 2，`created_at` 为 `2026-12-18T07:47:12.797–833Z`；WAL 未修改 `agent_revisions`。
- 仓库 `packages/core/workspace/README.md` 说明：SQLite 为权威来源，启动时从 `agent_revisions` 重建 `.werden/agents/<id>.md`。因此 W48 启动只按同一 DB 状态重写了投影文件（mtime 更新），未用默认模板覆盖。
- 当前投影与用户 `~/WerdenScience/workshop/.../agents/*.md` 源文件存在差异（导入时 pack codec/白名单权限与文案归一化导致 hash 不同；例如 `medical-auditor` workshop `15871776…` vs projected `AE716B71…`；`tcm-study-lead` diff 23 行、`medical-auditor` diff 49 行）。
- 风险边界：如果用户在两次启动之间直接手改过 `.werden/agents/*.md`，此类直接编辑会在下次启动被 SQLite 投影覆盖；本次审计没有事故前副本，无法证明是否存在此类直接编辑，也未发现默认模板覆盖证据。若怀疑存在，可从用户编辑器历史或 `workshop` 源恢复投影（最终仍以 SQLite 为准）。

## 4. `manifest.json` rootId

- 源码 `packages/core/workspace/src/root-manifest.ts` 的 `initializeRoot` 读取已有合法 manifest 并复用 `rootId`（`readRootId(...) ?? randomUUID()`），随后用临时文件 rename 重写文件。因此 mtime 更新不必然代表 rootId 变化。
- 当前 `rootId` 为 `0f2f0321-4e07-4122-b89d-98b318b48611`，格式与 schema 有效。
- 审计没有事故前 manifest 副本可逐字节对比；**没有发现 rootId 变化的证据**，根据源码路径应保留原 rootId。不能把“mtime 更新”写成“rootId 已变化”。

## 5. `insights/telemetry` 写入

- `telemetry.db-wal` 为 0 字节；`telemetry.db` 主文件 mtime 仍为 2026-12-15 11:02:45、大小未变。
- 表内最大时间戳均为 2026-12-10：`trace_sessions.started_at` max `2026-12-10T10:35:44.203Z`、`updated_at` max `2026-12-10T15:59:09.930Z`、`trace_steps.created_at` max `2026-12-10T16:02:20.233Z`、`trace_signals.created_at` max `2026-12-10T15:24:55.449Z`。
- 11:15:19 只触碰 `-shm`/writer-journal（打开与租约），未新增 telemetry 行。

## 6. 最小安全修复建议（本轮未执行）

1. **不要手工删除 WAL、SHM 或原 DB**；当前含 WAL 与 main-only 完整性均为 `ok`，数据无损坏证据。下次正常打开宿主时会自然 checkpoint。
2. 若需留档，仅在**整个宿主停止**状态下冷备份整个 `.werden/`（含 `werden.db-wal`、`werden.db-shm`），不要原地编辑数据库。
3. 把 `tool-todo` 的 `allowParallelInProgress` 兼容问题交研发工程；在新分发宿主中验证 8 个自定义 Preset 可加载，再决定是否需要迁移用户 Preset 配置。不要删除 8 条 `preset-rejected` 事件。
4. 若用户担心手工编辑过的 `agents/*.md` 丢失，优先从编辑器历史或 `workshop` 源恢复投影；不要绕过 SQLite 权威源。
5. 后续隔离验收继续强制把 `werden-workspace.dataRoot` 指向临时目录并检查启动日志，避免再次写回用户根。

## 7. 未执行范围

- 未修改/回滚/删除用户根；未重新打开用户根执行数据库迁移；未清理 WAL；未修复 `tool-todo` 配置；未对用户自定义 Preset 做写入。
- 以上证据来自只读审计副本与源码阅读；用户根后续状态可能随用户正常使用变化。
