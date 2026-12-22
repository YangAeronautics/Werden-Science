# 画布 Object 投影与双模式布局设计（v1）

> **状态**：设计定稿，待按包实施（2026-12-11）。
> **基线**：`main@ed2e430`。
> **承接**：[Object–课题–画布–会话统一架构](object-topic-canvas-architecture.md)（节点 === Object）、[多画布预览墙与跨画布连线](multi-canvas-taxonomy-and-cross-links.md)（总览）、[科研工作台契约](research-workbench-contract.md)（界面）。
> **范围**：单课题画布的数据模型、写入路径与两种布局模式；不含多画布预览墙、战役态与论文写作的 Object 内部设计。

---

## 0. 拍板基石

1. **节点 === Object，画布只是投影。** `objects/<objectId>/` 是唯一真身；画布不再保存任何"物"的副本（标题、摘要、状态、详情载荷）。
2. **节点上显示的一切来自 Object。** 文字来自 `object.json#body`（结构化文档派生）与版本 / 状态事实；画布不维护摘要。
3. **新建 Object 必须经研究者确认。** Agent 不直接往画布落盘新 Object；`attach_object` 只能挂载已存在的 Object。
4. **`proof` 升为第 9 类 Object**，先做文件型（与 `patent`、`deck` 同级）。
5. **单课题画布只有一种**：科学问题骨架 + Object 投影，提供两种布局模式（条目链表 / 图谱）。对象画布只保留"多课题总览"一档。

---

## 1. 现状与要解决的问题

| 现状（`main@ed2e430`） | 问题 |
| --- | --- |
| `question-canvas-store` 自带 `canvas_objects` 表（`title` / `status` / `metricLine` / `detailPayload` / `linkedObjectId`） | 与 `objects` + `topic_objects` + `object_edges`（`facts.ts` Schema v7）形成两套"物"；版本、溯源、共享、详情页各说各话 |
| `/werden/api/snapshot` 同时返回 `projectCanvas(...)` 与 `questionCanvas.snapshot(...)`；客户端 `research-surface` 靠 `linkedObjectId` 把 `graphNodes` 融合进问题画布 | 融合发生在客户端，字段口径不一是长期漂移源 |
| `acceptProposal(attach_object)` 会 `upsertObjectNode` 凭空造一个画布对象 | 绕过 Object 的两阶段落盘、版本与溯源；这类对象没有真身 |
| `CANVAS_OBJECT_KINDS` 9 类（含 `proof`），`WERDEN_OBJECT_KINDS` 8 类 | `proof` 只有画布记录，没有 Object |
| `projectCanvas` 只带 `title` / `kind` / `status` | 画布节点看不到 `body`（鲸吞 / 钓鱼、篇数、空白数、审计状态） |
| 画布有两套视图：`question-dag`（手写件）与 `object-graph`（同步件） | 单课题里有两张画布，入口与心智重复 |

---

## 2. 目标数据模型

### 2.1 Object 唯一真身

- `WERDEN_OBJECT_KINDS` 扩为 9 类（加 `proof`）；画布契约的 `CANVAS_OBJECT_KINDS` 改为从同一处导出，不再各自列举。
- `proof` 为**文件型 Object**：主文件 `proof.md`，不进 `ObjectDocumentMap`；`body` 经 `ObjectStore.updateBody` 写入（`lemmaCount` / `tool` / `verificationTier` / `status`）。
- `object-tools.ts` 的 `primary` 文件名映射补 `proof: 'proof.md'`。

### 2.2 画布侧只留"挂载 + 链接"

保留：`question_nodes`、`question_edges`、`object_question_links`、`canvas_proposals`、`topic_canvas_rules`。
移除：`canvas_objects`（迁移后只读一个版本，再删）。

`CanvasObjectNodeRecord` 由**派生投影** `CanvasObjectProjection` 取代：

```ts
export interface CanvasObjectProjection {
  readonly objectId: string
  readonly topicId: string
  readonly kind: ObjectKind
  readonly title: string
  readonly state: 'active' | 'archived'
  readonly body: Readonly<Record<string, unknown>>
  readonly currentVersion: number
  readonly draftRevision: number
  readonly placements: readonly TopicObjectPlacement[]
  readonly sharedTopicCount: number
  readonly activity: 'idle' | 'updating'
  readonly attention: 'none' | 'needs-review'
  readonly address: `werden:${string}/${string}`
}
```

- `QuestionCanvasSnapshot.objects` 由 `topicObjectSnapshot(topicId)`（图与挂载）＋ `ObjectStore.list(topicId)`（shell 与 `body`）合成；`objectLinks.objectId` 指向真实 Object。
- 合成需要读盘，快照接口由同步改为异步；Object 多时按 `draftRevision` 缓存 shell。

### 2.3 孤儿、幽灵、共享

- **孤儿**：挂载在本课题、但没有任何 `object_question_links` 的 Object → 暂存带。
- **幽灵**：`topicObjectSnapshot.ghostObjects`（被跨课题边引用、未挂载）→ 暂存带第二段，半透明。
- **共享角标**分开：`×N 问题`（链接数）与 `共享 ×N 课题`（`activeReferenceCount`）。

### 2.4 状态与有效性

- **运行态**：`listOperations()` 中 `status === 'dispatching'` 且 `payload.objectId` 命中 ∪ `runs.runningObjectIds()` → `updating`。不读会话状态。
- **待审**：由 `body` 派生，不存状态。

  | kind | 条件 |
  | --- | --- |
  | `manuscript` | `auditSummary.critical > 0` 或 `readyToSubmit === false` |
  | `experiment` | `claimSummary.staleOrBroken > 0` |
  | `survey` | `unverifiedCiteCount > 0` |
  | `figure` | `upstreamStale === true` |
  | `dataset` | `leakageCheckStatus === 'fail'` |

- **有效性**（`fresh` / `needs_retest` / `historical` / `failed` / `orphan`）沿用现有纯函数；`orphan` 的定义改为"无链接"。
- 问题链接钉的是 `questionVersion`，Object 自身升版不影响它；Object↔Object 的陈旧由 `computeUpstreamStale` 负责。两者在节点上分别显示，不合并。

### 2.5 链内顺序

同一问题下的 Object 链：先按 `object_edges` 拓扑（`derives` / `evidences` / `tests` / `questions` / `inspires` / `cites`），kind 顺序兜底（上游 → 验证 → 交付）。object↔object 边不画线，悬停节点时高亮其上下游。

---

## 3. 写入路径

### 3.1 提议与确认

| 提议 | 接受后的副作用 |
| --- | --- |
| `attach_object` | 写一条 `object_question_links`；Object 未挂载在本课题时先挂载（`role: 'shared'`）。`payload.objectId` 必填 |
| `create_object`（新增） | `ObjectStore.create`（两阶段落盘）＋ `topic_objects` 落位 ＋ 可选链接。`payload`: `kind` / `title` / `questionId?` / `relation?` / `initialDoc?` |
| `create_question` / `revise_question` / `link_questions` / `shelve_question` | 不变 |

- Agent 侧 `werden_question_propose` 去掉 `objectKind` / `metricLine` 等凭空造物字段，新增 `create_object`。
- 确认卡用 Agent-UI 的 `CanvasProposalCard`（六类 + 编辑动作 + 紧凑密度，锁定提交 `cf6a76e`），出现在对话流回合末尾与画布浮层。
- 偏好 `canvasCreatePolicy`：`propose` 出确认卡；`draft-only` 只在对话里给草稿。

### 3.2 桥接路由

- `POST /werden/api/question-canvas/links`：只接受 `objectId`，不再接受 `object` 定义。
- `GET /werden/api/question-canvas`：返回合成快照（异步）。
- `GET /werden/api/snapshot`：保持 `projectCanvas`（总览用）＋ `questionCanvas`；`projectCanvas` 的节点补 `body` / `currentVersion` / `draftRevision`。

---

## 4. 布局双模式（客户端）

两种模式共用一份快照，布局是**无 DOM 依赖的纯函数**，便于单测。

**模式一 · 条目链表**（默认）

- 问题一行一个，自上而下；阶段不做硬泳道，只决定链内先后。
- 左侧链按「调研 → 数据 → 构想 → 问题」读，右侧链按「问题 → 实验 → 证明 → 图表 → 论文 / PPT / 专利」读；每侧最多 3 个，其余折成 `+k`。
- 问题之间的关系走问题列两侧的固定槽：左侧为向下细分与前置阻塞，右侧为向上拔高、竞争 / 权衡、灵感。

**模式二 · 图谱**

- 纵向层次承载拔高 / 细分；阻塞固定在目标左侧，权衡与竞争并排在同一行，灵感挂在来源右侧，搁置沉底。
- 跨层连线找空走廊绕行，不穿非端点卡片。

**共同约束**

- 纯函数 `computeRowsLayout(snapshot)` / `computeGraphLayout(snapshot)`；单测断言：节点两两不重叠、边不穿非端点节点、标题不被裁到 1 字以下、缩放下限 0.55（不足则纵向滚动）。
- 器物 SVG 沿用 `question-canvas-glyphs`；问题详情沿用 `question-canvas-detail-panes` 的问题面板；**object 面板退役**，点节点打开真实 Object 详情。
- 节点第二行由纯函数 `canvasLine(kind, body)` 生成（每类 ≤ 24 字）。
- 画布视图：`canvasLayer` 去掉单课题的 `object-graph` 入口，对象画布只在 `scope === 'global'` 使用。

---

## 5. 决策引擎与回执

每轮结束后在 `turn-projector` 按规则判定该轮对画布做了什么，结果挂在该轮消息的 `canvasIntent` 上：

- **`L0`（`none`）**：没有画布相关工具调用。不出回执，画布不动。
- **`L1`（`focus`）**：只读工具引用了已有节点（问题图、对象列表 / 详情 / 文件）。
- **`L3`–`L5`（`ghost`）**：提议工具真的返回了提议编号。`attach_object` 为 L3，其余为 L4，提议自报 L5 时为 L5。

判定只看事实（工具名、是否出错、是否返回提议编号），不看模型的文字；失败或被拒绝的调用不计。

因为 A 包之后画布的每次写入都是待确认提议，所以没有"直接提交"这一档，也不需要撤销。"片段升格"要改对话流组件（Agent-UI 上游），不在本包内。

对话视图顶部显示最近一轮的回执（有改动或引用时才显示），可一键去画布或关闭。

---

## 6. 环校验

`question_edges` 写入时做 DAG 校验：`generalizes` / `decomposes` / `blocks` / `sparks` 参与判环，`competes` / `trades_off` 是对称关系、不参与。层级关系的两个方向按"子 → 父"统一比较：父子之间同时写 `decomposes` 与 `generalizes` 只是冗余，不算环；"A 在 B 之下"与"B 在 A 之下"同时成立才算环。违规抛 `QUESTION_EDGE_CYCLE`。当前 store 无此校验。

---

## 7. 迁移

1. Schema v7 → v8，沿用既有 `werden.db.v{n}.backup` 备份；整段迁移在单事务内完成，失败回滚。
2. 旧 `canvas_objects`：
   - 有 `linkedObjectId` → `object_question_links.objectId` 改指该 Object；
   - 无 → 补建真 Object（`kind` / `title`；`metricLine` 写入 `body`），再改指；
   - `detailPayload` 丢弃（详情由 Object 承担）。
3. 迁移后 `canvas_objects` 只读保留一个版本，下一版删除。

---

## 8. 分包与验收

| 包 | 范围 | 测试 |
| --- | --- | --- |
| **A · 数据层** | `core/contracts`（9 类）、`core/workspace`（去 `canvas_objects`、合成快照、迁移）、`core/bridge`（links 路由、投影带 `body`）、`core/agents`（工具字段） | contracts / store / bridge 单测 + 迁移测试 |
| **B · 布局** | `client/ui-kit`：`question-canvas-layout` 重写、`question-evolution-canvas`、`research-surface` 接线 | 布局纯函数单测（零重叠、不穿节点）、组件测试 |
| **C · 决策引擎** | `core/bridge`（`turn-projector`）、`client/ui-kit`（回执条） | 判定表单测 |
| **D · 环校验** | `core/workspace` | 单测 |

每包代码与测试同提交，`pnpm run gate` 六门全绿；Agent-UI 侧改动先上游，再 `pnpm run ui:sync` 锁定提交同步。

---

## 9. 风险与回滚

- 删表不可逆：保留 v7 备份与还原步骤。
- 旧画布对象没有 `body` → 节点第二行退化为类型标签。
- 两套画布并存期：单课题的 `object-graph` 入口保留一个版本再移除。

---

## 10. 待确认

1. `werden_object_create` 是否改为"只出提议"（建议：是；受管会话里不再直接落盘新 Object）。
2. `proof` 的主文件与 `body` 字段（建议 `proof.md` + `lemmaCount` / `tool` / `verificationTier` / `status`）。
3. 数学分身派发的节点类型是否从 `idea` 改为 `proof`。
