# 论文写作模块 · 三张决策对照表

> **状态**：v5.4 · **历史 R1、R2、R3 已完成整改；本轮新增 A1、A2、A3、A4、A5 五份独立评审已返回并完成源码复核**。A1、A2、A3、A5 的运行时模型 ID 均为 Astra；A4 的运行时模型为 `ymjj/claude-opus-5-5`，不是 Astra。评审计数区分「独立报告」与「可确认 Astra 报告」，不把非 Astra 报告冒充 Astra。**源码复核又推翻了两条历史评审意见**（R2 O9 的核心论断、R1 O11 的一个子项，均关于 checks 陈旧机制），并在 A4/A5 中新增了版本方向、句级溯源回滚、附属状态恢复和 action 级审批等缺口。**这说明评审意见同样需要回源码核，不能照单全收。** 三张表仍**不得**据此删表、删工具或改 schema（判据 6「结论可执行」未过，见 §5）。
> **生成日期**：2026-12-11（v3：2026-12-12 · v4：2026-12-12 · v5：2026-12-12 · v5.1：2026-12-12 · v5.2：2026-12-12 · v5.3：2026-12-12 · v5.4：2026-12-12）
> **分支基线**：`main` @ `ed2e430`（下称 **A**）· `feat/manuscript-backend` @ `79694ad`（下称 **B**）
> **⚠️ 两条线不同基线**：分叉点 `beba17f5`；A 的结构化文档层（`f2bf8d3` #62）在分叉**之后**才加入，**B 从未见过**。这不是「合并两份实现」，是「把 B 的后端移植到 A 的新基线」。详见 **§0.1** 与 **§7 移植前置依赖清单**。
> **交叉核对状态**：本轮 5 份跨表报告中有 4 份确认来自 Astra（A1、A2、A3、A5）。三张表各有 4 份 Astra 报告覆盖，达到数量要求；这不是 12 份不同报告，也不表示修订稿已获通过。历史记录和计数口径见 §6。
> **v5 的性质**：v5 不是「再修一轮」，而是**两份独立评审各自推翻了我此前版本的若干结论，同时我回源码核实又推翻了评审自己的两条意见**——最重的四条：① v4 写的「回滚后 `inputs` 置空 → 全部 `untracked` 且无法自愈」**是错的**（R2 E4，`directStale` 会回退到 `edge.stamp`）；② D14 的「两把锁互相饿死」**方向反了**（R2 O9 成立的部分）；③ v3 的「A 没有句级溯源」「A/B 素材 ID 空间不同」**两条前提与源码相反**（R1 E1/E2）；④ **R2 O9 的「`checks` 永不失效」与 R1 O11 的「回滚后 checks 静默陈旧」都不成立**——`projectChecksMap`（`service-helpers.ts:34-44,262`）做读时投影，`onObjectCommitted` 的 rollback 分支把 `rev` +1，**陈旧是派生值不是存量**。**仍有两个并发风险**：`runCheckOp` 的即时返回可能误报 fresh，`recordCheckResult` 还可能让晚到的旧检查覆盖新结果（D14）。
> **界面不在范围**：按用户指示，手稿界面留待后续整体规划，本表不含 UI 归属。

---

## 0. 背景与冲突

同一个插件身份在两条线上各有一份实现，无法并存。**但这两份实现没有共同的手稿祖先**——见 §0.1：

| | A | B |
|---|---|---|
| 路径 | `packages/manuscript/core` | `packages/writing/manuscript` |
| 包名 | `@werden-science/dsh-manuscript` | 同名 |
| 插件 id | `werden-manuscript` | 同名 |
| 手稿内容事实源 | `objects/<id>/draft/manuscript.json`（单文件，≤2 MiB） | `.werden/werden.db` 的 `manuscript_state.body_json` + `draft/` 工程文件 |
| 锁 | 单把 `draftRevision` | 双锁 `expectedRev` + `expectedDraftRevision` |
| workspace schema | v7 | v6 |
| 规模 | 5 源文件 / 4 工具 | 24 模块 7383 行 / 14+4 工具 / 2450 行测试 |
| **基线** | **新**（分叉后 49 提交，含结构化文档层） | **旧**（分叉后 24 提交，无结构化文档层） |

**冲突硬约束**：pnpm 工作区（`packages/*/*`）不允许同名包；`cordis.patch.yml` 要求每条 `- insert:` 有唯一稳定 `id`（AGENTS.md §3.2）。

**A 的实现方式**（三层协作，不靠专用工具）：
1. 技能层 `packages/core/skills/skills/manuscript/` 4 个 SKILL.md —— 提示词
2. 通用对象工具 `packages/core/agents/src/object-tools.ts` —— `werden_object_create/write_file/read_file/inspect/list/link/freeze/rollback`，模型用它整份写 `manuscript.json`
3. 专用工具 `packages/manuscript/core` 4 个 —— 只管权威动作

**A 的治理边界**：`packages/core/agents/src/object-tools-policy.ts:40-42` 规定通用工具不能改写 `preSubmissionAudit`、已决定的 `meaningRiskDiffs`、已登记的 `spawnedExperimentObjectId`；`checkDocumentChange` 用 `isDeepStrictEqual` 比对，任何改动抛 `OBJECT_DOMAIN_TOOL_REQUIRED`。

### 0.1 两条线不是同一基线（v2 新增，重大）

**本表 v1 与 v2 一直把 A、B 当成「同一基线上的两份手稿实现」。这是错的。** 已核：

| 事实 | 证据 |
|---|---|
| 分叉点 | `beba17f5c13f55affc8125baf9c3bc2e7dc725c0` |
| A自分叉后 | **49** 个提交 |
| B自分叉后 | **24** 个提交 |
| A 的结构化文档层（`object-docs/` + `object-tools.ts` + `object-tools-policy.ts`）由 `f2bf8d3`（feat(research): land object backend, 32-skill catalog, and four domain packages #62）引入 | `git log --diff-filter=A` |
| **`f2bf8d3` 不是分叉点的祖先** | `git merge-base --is-ancestor f2bf8d3 beba17f5` → 否 |

**即：A 的结构化文档层是分叉之后才加进 A 的，B 从未见过它。** B 的手稿后端建在一个**更旧的基线**上。

**B 完全缺失的 A 侧能力**（已逐个核，均为 0 命中）：

| 能力 | A | B |
|---|---|---|
| `packages/core/contracts/src/object-docs/`（结构化文档 schema） | ✅ | ❌ 目录不存在 |
| `isStructuredObjectKind` / `parseDocument` / `writeStructuredDoc` / `snapshotBody` | ✅ | ❌ 0 命中 |
| `packages/core/agents/src/object-tools.ts`（8 个通用对象工具） | ✅ | ❌ 文件不存在 |
| `object-tools-policy.ts`（权威字段保护） | ✅ | ❌ 文件不存在 |
| `role-tools.ts`（`rolePermitsTool` / `sharedReadNames`） | ✅ | ❌ 文件不存在 |
| `skill-isolation.ts` / `turn-provenance.ts` / `user-skills.ts` / `external-chat.ts` / `delivery.ts` | ✅ | ❌ 均不存在 |
| `computeUpstreamStale` / `InputStamp` / `upstreamStale`（上游陈旧追踪） | ✅ | ❌ 全仓 0 命中 |
| `Shell.inputs` / `versionBodies` / `versionInputs` | ✅ | ❌ B 的 `Shell`（`objects.ts:26-35`）无这 3 个字段 |
| `DEFAULT_APPROVAL_TOOLS`（冻结/回滚需确认） | ✅ `contracts/src/index.ts:42` | ❌ 全仓 0 命中；B 的 `core/workspace/src/agent-spec.ts:21` 是 `overrides: {}` |
| `object-paths.ts`（`safeRelPath` / `objectFile` / `objectFiles`） | ✅ | ❌ 文件不存在（B 的 `objects.ts:160-161` 自带 `plain` / `walk`） |
| `knowledge-store.ts` / `question-canvas-store.ts` / `external-chat-store.ts` | ✅ | ❌ 均不存在 |
| 整包 `packages/manuscript/` · `packages/global/` · `packages/ideation/` · `packages/math/` | ✅ | ❌ 4 个分组目录都不存在 |

**A 完全缺失的 B 侧能力**：

| 能力 | B | A |
|---|---|---|
| `manuscript-store.ts`（7 表 + 1 索引） | ✅ | ❌ 文件不存在 |
| `ObjectStoreHooks`（`onPrepare` / `onCommitted`） | ✅ `objects.ts:37-40` | ❌ 0 命中 |
| 目录级 Merkle `contentDigest` + `reconcileExternalDraft` | ✅ | ❌ |
| `writeProjectFiles`（多文件原子批处理） | ✅ `objects.ts:691` | ❌ |
| `shared-recall-tools.ts` + `shared-recall-helpers.ts` | ✅ | ❌ |
| 整包 `packages/writing/` | ✅ | ❌ 目录不存在 |

**这个发现推翻了三处既有表述**：

1. **§0 的「同一个插件身份在两条线上各有一份实现」** —— 准确说法是「B 在旧基线上新建了手稿后端，A 在新基线上新建了另一套手稿实现」。两者**没有共同的手稿祖先**，不是同一份代码的两个版本。
2. **表 2.2 的 `body_json` 裁决** —— `body_json` 之所以存在，是因为**B 没有任何结构化文档层**（B 的 `Shell.body` 只在 `objects.ts:338` 初始化为 `{}`，此后无写入路径）。A 的 `draft/manuscript.json` 是 A 的结构化文档层产物。**所以「两者存同一份手稿内容」这个前提本身不成立**——它们是两套互不知晓的存储。删列问题必须先解决 D7（A 的 schema 开不开口子），在此之前无解。
3. **「合并」这个词** —— 不是把两份手稿实现合并，而是**把 B 的手稿后端移植到 A 的新基线上**，移植时 B 的代码要第一次面对 A 的结构化文档层、权威字段保护、上游陈旧追踪与确认门禁。

**移植的新增风险（v1、v2 均未列）**：

- B 的 14 个工具全部通过 `registerSpecialistDomain` 注入（`service.ts:87-95`），**绕过了 A 的 `objectTools()` 通道**，因而绕过 `checkDocumentChange` 权威字段保护与 `objectTools()` 内部的 referee 只读收窄。**v4 修正：此处 v1/v2 写的「`DEFAULT_APPROVAL_TOOLS` 确认门禁被绕过」与「静默绕过」都不准确**——`rolePermitsTool`（`decorate.ts:125`）与名单级门禁（`decorate.ts:148`）对注入工具照样生效（表 3.3.6、3.1.2）。
- B 的 `Shell` 无 `inputs` / `versionBodies`，因此 B 的 `saveVersion` / `rollback` 不写 `versionInputs`；A 的 `recoverFreeze`（`objects.ts:209-215`）与 `recoverRollback`（`:219-231`）依赖这些字段。**移植后 B 的冻结/回滚路径会走到 A 的恢复逻辑里，行为未验证。v4 补充：A 侧本身也有缺陷——`recoverRollback` 的 `s.inputs = s.versionInputs?.[n] ?? {}`（`objects.ts:226`）会静默置空，导致上游没变也误报 `content_changed`（`edge.stamp` 兜底，非 `untracked`；R2 E4 已推翻 v4 初稿的 `untracked` 说法，表 3.2.1.1）。**
- B 的 `manuscript_runs` 幂等键依赖 `object_id` 外键，而 A 的 `computeUpstreamStale` 会因 `draftRevision` 变化标记下游陈旧。**B 的 `recordCheckResult` / `saveProposals` 不递增 `rev`（`manuscript-store.ts:311,325`），但 A 的每次 `writePayload` 必递增 `draftRevision`（`objects.ts:205`）——两条修订号在移植后的交互未验证。**

---

## 表 1 · 字段映射表

> **v3 · 2026-12-12 按表 1 首份独立评审重写。** 该评审判定「不通过」，给出 12 条事实错误（E1–E12）、8 条遗漏（O1–O8）、8 条过度简化（S1–S8）。**我已逐条核实，12 条事实错误全部成立**——其中 E1 我此前自查已改，其余 11 条是新错。
>
> **本表仍不是裁决**：按 §0.1，两侧来自不同基线、不同存储模型。在 canonical manuscript state 设计（D6）定稿前，「候选方案」列只是「若以 A 的 schema 为准，字段该往哪放」的草图。

**要回答的问题**：B 的检查链读 B 的 `ManuscriptBodyV1`；移植到 A 的基线后要读 A 的 `ManuscriptDocument`。哪些能映射、哪些要补、哪些是 A 独有必须保留？

**B 侧依赖强度（v3 修正，E9）**：`checks.ts` 对 `input.body.*` 的直接引用 —— polish **0** 处、verify **7** 处、format **9** 处（v1/v2 写 8，**少 1**）。**但这个数字严重低估**：`checks.ts:402` 把**整个 `input.body`** 传给 `evaluateVenueLimits`，后者在 `venue.ts` 另有 **9** 处 `body.` 读取（v3 写 8 处，漏了 `:251` 的 `const venue = body.venue`）：`:242` / `:251` / `:257` `body.abstract.text` / `:258` `body.title` / `:260` `body.storyline.figures.length` / `:262` `body.materials.bibKeys.length` / `:301,308,319` `body.project.entryFile`。**format 阶段对 body 的真实依赖约 18 处字段读取（9 + 9）。**

### 1.1 顶层字段

| # | B `ManuscriptBodyV1` | A `ManuscriptDocument` | 关系 | 候选方案（**非裁决**） |
|---|---|---|---|---|
| 1 | `schemaVersion` | `schemaVersion` | **字面量都是 1，但指代两种结构**（S8） | 迁移期需区分；不能简单「沿用 A」 |
| 2 | `title` | 无（标题在对象元数据 `facts.ts:306`） | **A 缺，且读写语义不对等**（E11） | 见 1.1.1 |
| 3 | `language` | `venueSelection.outputLanguage` | 枚举值完全一致、两侧都必填、**两侧都无任何逻辑读它**（S5） | 映射成立；但它是死字段 |
| 4 | `manuscriptType` | `venueSelection.docType` | **两侧都无代码消费者**（E4） | 见 1.4 —— 冲突被高估 |
| 5 | `brief`（5 个必填字符串） | 无（`story.paperLevel` 只有 2 个字段，仅 `coreContribution`↔`tensionAndInsight` 勉强可比，S6） | **A 缺** | 补进 A；「最接近」是误导，不能部分映射 |
| 6 | `journal` | `venueSelection` | 部分对应（见 1.2） | 映射 + 补字段 |
| 7 | `venue` | 无 | **A 缺**（A 只有候选刊的 `pageLimit` 裸文本） | 补进 A，或留作写作工程层运行时数据 |
| 8 | `materials` | 部分 `libraryExemplars` | **A 缺**（见 1.3） | 补进 A；**但 ID 空间不同**（O3） |
| 9 | `research` | 无（关系走对象边） | **A 缺** | 见 1.1.2 |
| 10 | `storyline` | `story` + `figureTableStoryboard` | 一对二（见 1.5） | 映射；**但 B 的确认/摘要层 A 完全没有**（O1） |
| 11 | `abstract` | 无 | **A 缺** | 补进 A；**同上带确认/摘要层**（O1） |
| 12 | `outline` | 无（A 只有 `reverseOutline`，是**成稿后逐段审计** vs B 的**写作前计划**，S7） | **A 缺** | 补进 A；**同上带确认/摘要层**（O1） |
| 13 | `project` | 无（A 把文件布局**硬编码**在 `resolve.ts:7-10` 与 `object-tools.ts:19`，S7） | **A 缺，且 A 侧硬编码** | 见 1.1.3 |
| — | 无 | `stage` | **B 缺** | 保留在 A |
| — | 无 | `evidenceMap` | **B 缺** | 保留在 A |
| — | 无 | `reverseOutline` | **B 缺** | 保留在 A |
| — | 无 | `meaningRiskDiffs` | **B 缺** | 保留在 A |
| — | 无 | `preSubmissionAudit` | **B 缺** | 保留在 A |
| — | 无 | `rebuttalRounds` | **B 缺** | 保留在 A |

**计数核对（v3）**：A 顶层 **11** 个（`object-docs/manuscript.ts:14,15,16,34,92,102,108,122,130,139,164`；**注意 `rebuttalRounds` 的定义体延伸到 `:181`，`14-164` 会截断**），B 顶层 13 个（`contracts/src/manuscript.ts:310-322`）。上表 13 + 6 = **19** 行。

**⚠️ 计数口径提醒**：「A 顶层 11 个」**不能**用来论证「A 已覆盖 B 的 13 个」——1.2、1.3、1.5 逐项核出子字段缺口，且 O1 证明 B 的确认/摘要/陈旧整套机制在 A 侧零对应。

### 1.1.1 `title`：A 创建后不可改（E11，已核）

v1/v2 写「标题在对象元数据 `facts.ts:306`，检查链改读对象元数据，不动 schema」。**行号对，结论错**：

- `facts.ts:306` 确实是唯一写入对象 title 的地方（`INSERT INTO objects ... JSON.stringify({ title })`）
- **全仓无任何 rename 路径**：`UPDATE objects SET doc` 只出现在 `facts.ts:627`（归档）；`object-tools.ts` 的 8 个工具 `grep -c rename` = **0**（title 只在 `werden_object_create` 的参数里）
- B 的 `title` **可 patch**（`service-helpers.ts:126` `nextTitle`）

**后果**：`checks.ts:313` 的 `TITLE_MISSING` 与 `venue.ts:258` 的标题字数限额会读到一个**创建后不可变**的字段。这不是「位置不同」，是**读写语义不对等**，不是「不动 schema」能解决的。

### 1.1.2 `research`：B 有孤儿字段，边 ID 方案也不同（O4）

v1/v2 写「建议不补——A 用对象边表达」。漏了两个事实：

- B 自己的 `syncResearchObjectEdges`（`service-helpers.ts:218-232`）只处理 5 个数组（`ideaIds` / `surveyIds` / `experimentIds` / `datasetIds` / `figureIds`）——**`experimentEntryIds`（`manuscript.ts:299`）被存下来但从不建边，是孤儿字段**
- **边 ID 方案不同**：B 用确定性 `` `ms-edge:${manuscriptId}:${relation}:${srcId}` ``（`service-helpers.ts:230`），A 用 `randomUUID()`（`spawn.ts:68,71,103,105`）。这直接影响幂等性与合并时的去重策略。

### 1.1.3 `project`：A 侧是硬编码（S7）

B 的 `project.{entryFile, bibFile, templateId, enginePreference}`（`manuscript.ts:302-307`）**可配置且被检查链实读**（`checks.ts:127,321`；`venue.ts:301,308,319`）。A 把文件布局**硬编码**在两处：

- `resolve.ts:7-10` —— `main.<ext>` / `sections/<section>.<ext>`
- `object-tools.ts:19` —— `primary.manuscript = 'main.tex'`（v3 写 `:20`，那是 `invalid` 辅助函数）

**这不是「补进 A」一句话能解决的**——要改的是 A 的写文件路径解析逻辑。

### 1.2 选刊：A `venueSelection` ↔ B `journal` + `venue`

| B | A | 差异 |
|---|---|---|
| `journal.selectedName: string \| null` | `venueSelection.primaryVenueName?`（**可选键**） | **可空字符串 vs 可选键**，`null` 与 `undefined` 处理不同（O8） |
| `journal.selectedIssn` | 无 | A 缺 |
| `journal.selectedAt` / `selectedPublisher` / `selectedSource` / `selectedRetrievedAt` / `selectedCoverUrl` | 无 | A 缺 |
| `journal.preferences`（targetPartition / openAccess / maxReviewWeeks / maxFee / disciplines / notes） | 无 | A 缺；**但这是检索筛选条件，A 的 `scopeFit`/`tier`/`keyRisk`/`rationale` 是选刊结论——两者处在流程的不同阶段**（O7） |
| `journal.candidates[].tier?: string \| null \| undefined`（种子填 `'中科院1区 Top'`） | `candidates[].tier: 'reach'\|'match'\|'safe'` | **不同量纲，不能直接映射**（E12）：B 是分区标签，A 是投稿梯度 |
| `venue`（`VenueProfileDto`：limits / requirements / sources / confidence / templateId / documentClass / bibliographyStyle） | 无 | **A 完全没有期刊限额与要求模型** |
| 无 | `venueSelection.backupVenueNames: array(text)`（`:32`） | **A 独有，v1/v2 均漏**（E12） |

B 的 `JournalCandidateDto`（`contracts/src/manuscript.ts:119-134`）有 14 个字段：必填 `name`、`source`、`retrievedAt`、`matchReasons`；可省但不接受 `null` 的 `id`、`matchScore`、`fee`、`reviewCycle`、`partition`；可省也可为 `null` 的 `issn`、`publisher`、`coverUrl`、`tier`、`jcr`。这是类型声明，不是运行时校验。D7 需分别验证缺省、显式 `null` 和有效值的迁移回读。

A 的候选刊字段（`object-docs/manuscript.ts:19-29`）：`venueName` / `tier`(reach·match·safe) / `scopeFit`(high·medium·low) / `pageLimit?` / `doubleBlind` / `deadline?` / `latexTemplateId?` / `keyRisk` / `rationale`。

**关键差异**：B 的 `VenueLimitSpec` 带 `confidence: 'verified' | 'unverified'` 和 `sourceId` + `excerpt` 溯源（`manuscript.ts:165-172`；v1/v2 引 `:163-172` **略偏**，163-164 是 `VenueSourceSpec` 尾部），`venue.ts:83-108` 强制 `verified` 必须有非空 `excerpt`。A 的 `pageLimit` 是裸文本，无溯源、无置信度。

### 1.3 素材：A `libraryExemplars` ↔ B `materials`

| B `materials` | A | 说明 |
|---|---|---|
| `pinnedTextEntryIds[]` | 无 | A 缺。**v3 的「ID 空间不同」不成立**（R1 E2，已核）：A 与 B **共享同一个 `TextMaterialEntry` 类型**（A `contracts/src/materials.ts:373-391` / B `:336-356`，B 只多 `venue?` `:340` 与 `issn?` `:341` 两个可选字段）、**同一张 `text_materials` 表**（两侧建表均在 `text-library.ts:85`）、**同一条 `getEntry` SQL**（A `:291,330` / B `:294,333`，`SELECT doc FROM text_materials WHERE entry_id = ?`）。**真正的 ID 差异在 A 内部**：`libraryExemplars[].materialId` 是 block 级（`evidence.ts:35` 的 `INSERT INTO materials`），`pinnedTextEntryIds` 是句子级（`text_materials.entry_id`）——**这是 A 自己的两套表，不是 A/B 之别**。**v3 引的 `materials.ts:373-374` 恰好是 A 的位置，疑似串侧** |
| `pinnedPaperIds[]` | 部分 `libraryExemplars[].paperId` | A 的语义是"学什么"，B 是"钉住引用" |
| `pinnedExperimentEntryIds[]` | 无 | A 缺 |
| `pinnedAnchorIds[]` | 部分 `evidenceMap[].witnesses[].sourceAnchorId` | 位置与语义均不同 |
| `bibKeys[]` | 无 | A 缺 |

**结论（评审确认成立）**：两者不是同一件事。A 的 `libraryExemplars`（`object-docs/manuscript.ts:102-107`：section / paperId / materialId? / whatToLearn）是**范本学习**；B 的 `materials` 是**引用钉住**。不能映射，需并存。**v4 修正：v3 支撑「ID 空间不同」的 O3 论证有误**（见上表），但结论不变——理由是**语义不同**（范本 vs 引用），不是 ID 空间不同。

**B 侧 `materials` 被实读**（评审已核）：`checks.ts:129,135-139`、`venue.ts:262`、`digests.ts:225-227`。**A 侧 `libraryExemplars` 只有 SKILL.md 提示词和测试读它，无代码消费者。**

### 1.4 枚举冲突（v3 大幅修正 —— 冲突被高估）

**v1/v2 写「两组枚举都不互相包含（仅 `survey` 重名但含义不同）」。这个论断三重错误（E3、E4、E5）**：

| 维度 | A | B | v3 修正 |
|---|---|---|---|
| 文类 | `tech_paper` / `new_problem_paper` / `benchmark_paper` / `survey_paper` / `non_stem_paper` / `thesis` / `grant_proposal`（7 个，`object-docs/manuscript.ts:3`） | `empirical` / `survey` / `methodology` / `system` / `theoretical` / `position` / `short`（7 个，`manuscript.ts:94`） | **`survey_paper` ≠ `survey`，字符串不等，不是「重名」**（E3）。且**两侧都没有任何代码消费者**（E4）——A 的 `docType` 只出现在 schema、类型、只读投影与测试；B 的 `manuscriptType` 只出现在校验与 patch 透传。**「含义不同」在源码里找不到依据** |
| 阶段 | `story_and_venue` / **`drafting`** / `polishing` / `auditing` / `submitted` / `rebuttal` / `camera_ready`（7 个，`:5`） | `storyline` / `journal` / `outline` / **`drafting`** / `checks` / `review` / `compile`（7 个，`manuscript.ts:39-47`） | **`drafting` 在两组里逐字相同**——「互不包含」被直接推翻（E3）。**更关键：B 的 `PAPER_STAGES` 是死常量**（E5）——在 B 的 `packages/writing/`、`core/workspace/`、`core/bridge/` 搜 `PAPER_STAGES` / `PaperStageId` **零命中**，唯一非契约引用是测试断言；且 **B 的 `ManuscriptBodyV1` 里根本没有 `stage` 字段** |
| 源格式 | `markdown` / `latex` | 继承 A（`project.enginePreference` 另管引擎） | 维持 |

**v3 结论**：D4 说的「schema 无法定稿」**对阶段维度不成立**——B 侧没有阶段字段要统一，只有一个没人用的常量。文类维度两侧都是死字段。**枚举冲突不是阻塞项**，应从 D4 降级。

### 1.5 图表：A `figureTableStoryboard` ↔ B `storyline.figures`（v3 修正）

**v1/v2 的论证方式错了**：只比 B plan ↔ A storyboard 槽位，漏了 A 的**第三份 schema —— figure 对象文档**（`object-docs/figure.ts`，由 `spawn.ts:56-66` 从槽位逐字段拷贝）。

| B `StorylineFigurePlan`（`manuscript.ts:210-232`，**21 个字段**，v1/v2 写 20 错，E2） | A storyboard 槽位（`object-docs/manuscript.ts:92-101`，8 字段） | **A figure 对象文档**（`object-docs/figure.ts`） |
|---|---|---|
| `id` | `slotId` | — |
| `title?` | 无 | — |
| `figureStatus`（planned / inspiration_bound / drafting / ready） | `status`（planned / drafting / ready / stale_after_rerun）——**枚举不同** | — |
| `inspirationMaterialIds[]` | `referenceMaterialIds?` | ✅ `brief.referenceMaterialIds`（`:22`，**同名同义**，E7） |
| `objectId?` / `figureVersion?` | `linkedFigureObjectId?`（无版本） | — |
| `figureStem?` / `projectPath?` / `previewPngPath?` | 无 | 无 |
| `assetSha256?` | 无 | ⚠️ **部分对应**：`inputStamp.docHash`（SHA-256，`objects.ts:63-68`）+ `computeUpstreamStale` 图表陈旧检测。**种类不同但不是没有**（E7）——A 是「上游边变化 → 图表 stale」，B 是「图表二进制 SHA 变化 → `FIGURE_ASSET_DRIFT`」 |
| `preflightPass?` | 无 | ✅ `qualityAudit.preflight.status`（`:44-53`，`pass`/`warning`/`fail`）；`FigureBody.preflightStatus` 投影（`:79`）。**v4 补正（R1 E3）：B 侧此字段恒为 `null`**（`Shell.body` 全仓无写入路径），真实来源是 figure-studio 的 `draft/preflight.json`，**A 侧同一读取也有且更强**（有 `werden_figure_record_audit` 写回 `qualityAudit.preflight`）。见 1.5 结论第 3 条 |
| `specStatus?` / `specNotes?` / `proofStatus?` / `proofNotes?` | 无 | 无 |
| `sourceExperimentIds?` / `sourceExperimentEntryIds?` | `boundClaimIds[]`——语义不同 | ✅ `dataBindings[].sourceObjectId` + `sourceKind:'experiment_result_table'` + `boundInputHash`（`:24-30`） |
| `claim?` | `rhetoricalMessage` | ✅ `brief.singleClaim`（`:16`）；`spawn.ts:56` 由 `slot.rhetoricalMessage` 填入（v3 写 `:61`，那是 `signal.throwIfAborted()`） |
| `captionDraft?` | 无 | ✅ `captionDraft.{firstSentenceFinding, detailsAndStats}`（`:62-65`）；`spawn.ts:57`（v3 写 `:66`，那是 `JSON.parse(...experiment.json)`） |
| `targetSectionId?` | `targetSection` | — |
| `required?` | 无 | 无 |
| 无 | `kind`（figure / table）——**B 只管图不管表** | — |
| 无 | `boundClaimIds[]` | `brief.linkedClaimIds`（`:20`） |

**v3 结论**：
- v1/v2 的「12 个字段 A 完全没有……不能靠映射得到」**不成立**——至少 5 个字段（`preflightPass` / `sourceExperimentIds` / `claim` / `captionDraft` / `inspirationMaterialIds`）在 `figure.ts` 里有直接对应，`assetSha256` 是部分对应（E7）
- **v1/v2 的「B 硬性禁入 `draft/figures/`」引错行号与机制**（E6）：`storyline.ts:216-222` 只是一条 `FIGURE_INSPIRATION_UNREALIZED` **warning，不是阻断**；全仓搜 `draft/figures` 在 B 的 `.ts` 源码里**零命中**（只在架构文档与测试 fixture 出现）。真正的强制点是**间接的**——`buildLatexFigureSnippet`（`storyline.ts:279-282`）在 `!fig.projectPath` 时抛 `INVALID_PAYLOAD`，而灵感图永远拿不到 `projectPath`（`:216-222` 直接 `continue`）
- **反向漏洞（O6）**：B **根本没有 figure 对象文档契约**——`figureDocument` / `validateObjectDocument` / `isStructuredObjectKind` 在 B 全仓 **0 命中**。**v4 补正（R1 E3，已核）：v3 说「`storyline.ts:171-173` 是无 schema 保障的读取」——实际比这更弱，是「保证读不到」。** B 的 `Shell.body` 声明在 `objects.ts:32`，唯一初始化在 `:338`（`body: {}`），**全仓无任何写入路径**（B 的 `updateBodyWithCas` 在 `manuscript-store.ts:266`，写的是 `manuscript_state.body_json`，不是 `Shell.body`）。所以 `storyline.ts:172-173` 读到的 `preflightPass` / `venueId` **永远为 `null`**，而 `:234-236` 的 `FIGURE_VENUE_MISMATCH` 分支条件是 `input.venue && resolved.venueId && ...` —— **`resolved.venueId` 恒 null，该分支永不触发**。**B 的真实 preflight 能力来自 figure-studio 的 fallback**：`service-ops.ts:84-90` 在 `preflightPass === null` 时调 `figureStudio.inspectFigureObject`，后者读 `draft/preflight.json`（B `figure-studio/src/index.ts:699-711`）
- **A 侧同一能力更强（R1 E3，已核）**：A 的 figure-studio 有**同一份** `preflight.json` 读取（`packages/experiment/figure-studio/src/index.ts:904-916`），且 A **额外**有 `werden_figure_record_audit` 工具（`figure-studio/src/tools.ts:464`；B 的 `tools.ts` 只有 `werden_figure_freeze` `:399`，无此工具），它把 preflight 结果**写进 `figure.json` 的 `qualityAudit.preflight`**（`index.ts:989-1014`，`writeStructuredDoc` 在 `:1009`）。**所以 `preflightPass` 不是「字段名与类型对不上」的映射难题，而是「A 已有更强实现，B 的读取路径应改为读 A 的 `qualityAudit.preflight.status` 或直接复用 A 的 figure-studio」。v3 把 A 的优势写成了缺口。**
- **表 1.5 内部矛盾已修**：v1/v2 里 `boundClaimIds[]` 既作映射目标又作「A 独有」出现

**A 独有的 figure 对象字段**（B 完全没有，O6）：`dataBindings[].boundInputHash`（`:29`）、`styling.dualEncodingVerified`（`:41`）、`qualityAudit.visualSelfCheck`（`:54-60`）、`brief.lane`（`:18`）、`brief.rhetoricalRole`（`:17`）。

### 1.6 A 独有的完整字段（B 完全没有）

| 字段 | 内容 | B 的替代 |
|---|---|---|
| `evidenceMap` | 每句主张的见证者：`kind`(experiment_claim / figure / library_paper / common_knowledge) / `refId` / `sourceAnchorId?` / `citationDepth?`(L0/L1/L2/L3) / `experimentMaxLevel?` / `staleWarning?`；条目 `status`(supported / weak_evidence / overclaim / missing / stale) | 见 1.6.1（B 也核验上游，只是不核验强度） |
| `reverseOutline` | 每段首句、是否离题、行数告警 | 无 |
| `meaningRiskDiffs` | 含义敏感润色的 before/after/风险/待决 | B 用 `proposals` + `approvalToken`，机制不同（见 1.7） |
| `preSubmissionAudit` | 七项 paperCheck7 + CRITICAL/MAJOR/MINOR findings + venueFit | B 的 `review-rubric.ts` 三方盲审是另一套 |
| `rebuttalRounds` | 审稿人、原子 concern、`needsNewExperiment`、`spawnedExperimentObjectId` | 无 |
| `libraryExemplars` | 范本学习 | 无 |
| `story.skeleton` | 六格骨架（background / limitations / keyIdeaOrGoal / challenges / methodModules / contributions，`:45-66`）+ **5 项自洽检查**（`:67-73`，v1/v2 写「四项」**数错**，E8）+ 反模式标记 | B 的 `storyline.text` 是自由文本，无结构化骨架 |
| `story.openingVariant` / `challengeVariant` / `runningExample` | 开篇与挑战写法变体 | 无 |
| **`story.grantBlueprint?`** | `agency` / `longTermVision` / `centralHypothesis` / `aims[]`（`:75-85`）——**v1/v2 漏**（O5） | 无 |
| **`story.antiPatternFlags`** | `laundry_list` / `incremental_patch` / `overclaim` / `module_pileup` / `protagonist_misalignment`（`:86-90`）——**v1/v2 漏**（O5） | 无 |

### 1.6.1 「B 不核验上游真实性」只对了一半（S1，已核）

v1/v2 写「B 的 `verify` 只做『同行有锚点』的正则检查，不核验上游真实性」。**B 在调用方接上 ports 时确实核验上游**——`service-ops.ts:165-176` 传了 4 个 port（`getAnchor: ws.evidence.anchor` / `getExperiment: ws.experimentLibrary.get` / `getTextMaterial: ws.textLibrary.getEntry` / `hasObject`），会报：

`ANCHOR_NOT_FOUND`（`checks.ts:197,206,260`）、`EXPERIMENT_ENTRY_NOT_FOUND`（`:222,238`）、`EXPERIMENT_PROVENANCE_STALE`（`:230`，`provenanceStatus === 'stale'`）、`MATERIAL_ENTRY_NOT_FOUND`（`:249`）、`UPSTREAM_OBJECT_NOT_FOUND`（`:271`）

**准确说法**：B 核验**存在性与溯源新鲜度**，A 核验**证据强度与阅读深度**（`evidence.ts:55-56` 的 `chainStatus` / `:58` 的 `computedMaxLevel` / `:87-91` 的 `depthRank` 比较；`depthRank` 常量定义在 `:19`，v3 写「`:47-98` 的 `depthRank`」越界）。两者不重叠，**不是「B 不核验」**。

### 1.7 人工确认机制（v3 修正 —— 有三档，不是两档）

| | A `meaningRiskDiffs` | B `proposals` + `approvalToken` |
|---|---|---|
| 触发条件 | **提示词级规则，不是代码约束**（S3）——「范围、比较对象、因果、时态、动词强度」出自 `skills/manuscript/academic-polish/SKILL.md:10`；schema 里 `meaningRiskDiffs` 只有自由文本 `reason` / `riskNote`，**没有任何代码判定什么算「含义敏感」** | **代码判定**：`detectResearchChanges`（`edit-proposals.ts:76-100`，数值多重集合差异 + `\includegraphics` 变更） |
| 存储 | `manuscript.json` 内 `meaningRiskDiffs[]` | `manuscript_state.proposals_json` + `manuscript_approvals` 表 |
| 确认方式 | 工具参数传 `decision: accepted/rejected` | 宿主 owner 签发 15 分钟一次性 `approvalToken` |
| 覆盖通道 | 专用工具 `resolve_meaning_diffs` | **仅提案通道**；`PUT /files`（bridge `manuscript.ts:334-345`）、`werden_manuscript_file`（`tools-core.ts:328-373`）都直走 `service.mutateFiles`，**无令牌校验** |
| 落盘顺序 | 先写 `draft/` 文件再写 `manuscript.json`，失败逆序回滚 | 先校验令牌 → 写 `draft/` → 事务内消费令牌；文件先落盘且**无回滚** |

**A 的回滚是有条件的，可能静默跳过（S2，已核）**：`resolve.ts:59-62` 的逆序回滚调 `restoreDraft`（`:12-16`），后者先 `if (await ws.objects.read(objectId, file) !== written) return`——注释明写 `never undo another writer's edit`。**并发写入时回滚会静默不执行**，留下 `manuscript.json` 已写而 `draft/` 未还原的不一致状态。v1/v2 写「失败逆序回滚」把它说成了无条件保证。

**v1/v2 的「需合并为一套，区分措辞/数值两档」掩盖了第三档（S4）**：B 还有 storyline / abstract / outline 的 `confirmed` 确认（见 O1），以及 `gate` 检查要求的「上游三项必须 fresh 且 baseRev 匹配」（`checks.ts:429-437`，否则抛 `UPSTREAM_STALE`）。**合并方案若只分两档，会漏掉「基线确认」这一档。**

### 1.8 B 独有的确认 / 摘要 / 陈旧机制（O1，v3 新增 —— 表 1 最大的遗漏；v4 按 R1 拆档）

**A 侧零对应物这一点成立**（已核）：对 A 的 `object-docs/` 与 `object-docs.ts` 搜 `confirmed|Digest|digest`，命中只有 `idea.ts:127` 的 `confirmedByUser`（**idea 对象**）、`schema.ts:18` 的 `hash` codec、`survey.ts:5,136` 与 `object-docs.ts:70` 的 `confirmedGapCount`（**survey**）——**A 的 manuscript schema 里没有任何 confirmed / digest 字段**。

**但 v3 的「8 行平铺」把活机制、死字段、零调用函数混在一起**（R1 O6/O7/O9，已核）。按 R1 拆成三档：

#### 1.8.1 活机制（有真实读写路径，移植才有意义）

| 层 | 字段 / 函数 | 证据 |
|---|---|---|
| 确认状态 | `ManuscriptStoryline.{confirmed, confirmedAt, confirmedDigest}` | `manuscript.ts:234-241`；写入 `service-helpers.ts:142-143` |
| 确认状态 | `ManuscriptAbstract.{confirmed, confirmedAt, confirmedDigest}` | `:243-249`；写入 `service-helpers.ts:152-153` |
| 确认状态 | `ManuscriptOutline.{confirmed, confirmedAt, outlineDigest, storylineDigest, abstractDigest, venueDigest}` | `:273-283`；写入 `:163-167` |
| 确认写入 | `confirmStoryline` / `confirmAbstract` / `outline.confirmed===true` **三条**路径 | `service-helpers.ts:135-173` |
| 确认写入（**v4 补，R1 O8**） | **第 4 条：`applyOutlineProposal`** 构造 `nextBody.outline` 时**重置确认**（`confirmed: false` / `confirmedAt: null`），但**保留** `outlineDigest` / `storylineDigest` / `abstractDigest` / `venueDigest` 四个摘要不变 | `edit-proposals.ts:361-370`（函数定义 `:331`） |
| 摘要原语（**v4 补，R1 O9**） | `venueDigestOf` / `storylineDigestOf` / `abstractDigestOf` / `outlineDigestOf` | `digests.ts:35-63` / `:65-89` / `:91-94` / `:96-117` |
| 摘要序列化（**v4 补，R1 O9**） | **`stableJson`**：过滤 `undefined`、键排序、数组内 `undefined→null` | `digests.ts:18-29` |
| 摘要组装（**v4 补**） | `computeManuscriptDigests` → `ManuscriptDigests`（含 `contentDigest`） | `digests.ts:178-189`；生产调用点 `service-helpers.ts:263` |
| 漂移检测 | `computeOutlineStaleness` → `OUTLINE_EDITED_AFTER_CONFIRM` / `STORYLINE_CHANGED` / `ABSTRACT_CHANGED` / `VENUE_CHANGED` | `digests.ts:132-173` |
| 派生状态 | `computeStaleFlags` → `ManuscriptStaleFlags` | `digests.ts:191-207`；`:404-411` |
| 派生状态 | `ManuscriptBasisSummary`（`STORYLINE_UNCONFIRMED` 等） | `:413-421` |
| 派生状态 | `FullDraftReadiness` | `:423-431` |
| 检查投影 | `projectChecksMap`：按 `res.baseRev === currentRev ? 'fresh' : 'stale'` 投影 4 份检查 | `service-helpers.ts:34-44` |

#### 1.8.2 死字段与零调用函数（v3 误列为待移植机制）

| 项 | 实际状态 | 证据 |
|---|---|---|
| `baseDigest`（`ManuscriptStoryline` / `ManuscriptAbstract`） | **零读写**。全仓非 lib 命中只有 4 处：声明 `:239` / `:248`、默认 `null` `:366` / `:374` | `manuscript.ts:239,248,366,374` |
| `outline.reconciliation` | **无生产写入路径**。唯一生产者 `computeOutlineBasis` 零生产调用方（命中只有定义 `storyline.ts:302` 与测试 `manuscript-digests-venue.spec.ts:23,247`）；`bridge/src/manuscript.ts:170` 只是校验外部 patch | `manuscript.ts:282`；`storyline.ts:302-355` |
| `manuscriptBasisConfirmed` | **零生产调用**（只有测试 `manuscript-digests-venue.spec.ts:7,49,73`） | `digests.ts:119-121` |
| `computeOutlineBasis` 的 `verifiedReferenceCount` / `insufficientReferences` / `INSUFFICIENT_REFERENCES` | 同上，零生产调用 | `storyline.ts:315-320` |

**移植死字段等于移植负担。** v3 的 D15 把 `baseDigest` 与 `confirmed` / `confirmedAt` / `confirmedDigest` 并列，是把 8 个字段 + 3 个函数的高估写成了「一套状态机」。

#### 1.8.3 摘要的字段覆盖边界（v4 补，R1 O5 —— canonical state 必须知道的输入）

**`storylineDigestOf` 只覆盖 `StorylineFigurePlan` 21 个字段中的 15 个**（`digests.ts:70-86` 取 `id` / `title` / `figureStatus` / `inspirationMaterialIds` / `objectId` / `figureVersion` / `figureStem` / `projectPath` / `assetSha256` / `claim` / `captionDraft` / `specStatus` / `proofStatus` / `targetSectionId` / `required`，外层加 `text`）。

**未纳入摘要的 6 个**：`previewPngPath`（`:219`）、`preflightPass`（`:221`）、`sourceExperimentIds`（`:222`）、`sourceExperimentEntryIds`（`:223`）、`specNotes`（`:227`）、`proofNotes`（`:229`）。

**后果**：改这 6 个字段**不会**让 storyline 变 stale（`computeOutlineStaleness` 的 `storylineStale` 与 `outlineUpstreamStorylineChanged` 都只比 `storylineDigestOf` 的输出，`digests.ts:138-159`）。**其中 `sourceExperimentIds` / `sourceExperimentEntryIds` 是溯源字段——改了图的实验来源，陈旧机制不报警。**

**对照**：`outlineDigestOf`（`digests.ts:96-117`）覆盖 `OutlineSectionDto` 全部 12 个字段，**无缺口**；`venueDigestOf`（`:35-63`）**未纳入** `shortName` / `sources` / `coverUrl` / `retrievedAt` / `limits[].sourceId|note|unit|max|min` / `requirements[].sourceId|description`。

#### 1.8.4 `applyOutlineProposal` 的确认状态机边界（v4 补，R1 O8）

重置 `confirmed` 后，`computeOutlineStaleness`（`digests.ts:149-159`）里 `outlineSelfChanged` 要求 `body.outline.confirmed && ...`，**不再触发**；但 `outlineUpstreamStorylineChanged`（`:154-156`）与 `outlineUpstreamAbstractChanged`（`:157-159`）**不检查 `confirmed`**，只检查 `storylineDigest` / `abstractDigest` 是否非空且与当前值不同——**所以陈旧摘要会残留**。这是「三条确认路径」之外的边界条件。

#### 1.8.5 `stableJson` 与 A 的哈希不可比（v4 补，R1 O9）

`stableJson` 决定「同一份 body 迁移前后摘要是否相同」。**A 侧无对应物**：A 的 `inputStamp` 是 `createHash('sha256').update(readFileSync(path))`（`objects.ts:64`）——**原始字节哈希，不做规范化**。两者不可比：迁移时若不逐字复现 `stableJson`（过滤 `undefined` + 键排序 + 数组内 `undefined→null`），**所有摘要全变**，全部已确认内容误判为 stale。

**v1/v2 把 `storyline` / `abstract` / `outline` 压成「A 缺 / 补进 A」一个词，把这层机制整个丢了。** 补字段不等于补能力——这层需要独立的确认状态机与摘要对账逻辑。

### 1.9 句级溯源 —— **v3 的前提与源码相反**（R1 E1，v4 重写）

**v3 写「A 侧只有 `evidenceMap[].witnesses[].sourceAnchorId` 这种主张级锚点，没有『草稿句子 ↔ 句库条目』的自动匹配」。这是错的，且与本文档 §3.3 自相矛盾**——§3.3 自己写着「A 的 `literature/core` 各自独立定义（`text-tools.ts:132,192`）」，而 `:192` 正是 `werden_text_provenance`。

**A 侧句级溯源五个环节齐全**（已核）：

| 环节 | A 侧位置 | 内容 |
|---|---|---|
| 类型 | `contracts/src/materials.ts:393-397` | `DraftSentenceProvenance { index, draftSentence, matchedEntries }` —— 与 B 的 `materials.ts:358-362` **逐字段相同** |
| 匹配算法（工具路径） | `literature/core/src/text-curator.ts:505-552` | `analyzeDraftProvenance`：按句切分 → 每句取 ≤6 个 token → `ws.textLibrary.recall` 逐 token 召回 → 去重 → `matchedEntries` |
| 匹配算法（bridge 路径） | `core/bridge/src/text-library.ts:229-259` | `recallForDraft`：分句 → token 重叠打分（`tagHits*3 + overlap/size*5 + overlap*0.25`）→ 排序截断 |
| 工具 | `literature/core/src/text-tools.ts:192` | `werden_text_provenance`，描述原文：「对论文写作草稿按句切分，并为每句匹配可溯源的原句素材列表，可选保存文稿」 |
| 落库 | `core/workspace/src/text-library.ts:496` | `saveDraft({ ..., sentenceProvenance })` → 写入 `manuscript_drafts.doc`（建表 `:97-103`） |

**真实缺口（比 v3 说的小得多、性质不同）**：A 的溯源按 `manuscript_drafts.draft_id` 存（`text-library.ts:97-103`），**不是**按手稿对象 + 章节聚合；B 的 `sentenceProvenanceBySection`（`manuscript.ts:767`）按章节键存进 `manuscript_state.sentence_provenance_json`（`manuscript-store.ts:133`），装配点 `service-helpers.ts:305`。

**v5.4 复核（A4/A5）：B 的 `saveUnifiedDraft` 有条件地双写**（B `core/workspace/src/index.ts:561-676`）：

- 未指定课题且无课题时只走 legacy；仅一个课题时自动选中；多个课题未指定时抛 `TOPIC_REQUIRED`。无效或已归档的课题抛 `UNKNOWN_TOPIC`。
- 对象路径按实际 `targetPath` 写章节正文和溯源，并以 `(topicId, draftId)` 绑定对象和章节。只有同名 legacy 草稿不存在、未绑定课题或属于当前课题，才同步写 `manuscript_drafts`。同名异课题时不覆盖旧稿。
- **待验收**：同一 `draftId` 跨课题、同一对象跨章节分别保存后，从两个读面核对内容与溯源；迁移前定义唯一事实源、冲突处理和派生方向（D16）。

**此外，B 的 `DraftSentenceProvenance` 只有 `index/draftSentence/matchedEntries`（B `materials.ts:358-362`），`matchedEntries` 是素材条目副本，不含 `SourceAnchor` 与不可变解析版本；这不能自动满足 AGENTS §1.4 的证据锚点契约，需另补 provenance 映射。**

**所以 D16 该问的是「要不要把 A 已有的按草稿溯源重新按手稿对象 + 章节聚合」，不是「要不要从零移植句级匹配」。按 v3 的表述执行会重复实现 A 已有能力。**

---

## 表 2 · 表格归属表

> **v2 · 2026-12-11 按评审意见重写。** v1 的三个「砍」全部不成立——评审逐列核出接手方不存在或不等价。详见文末「评审台账」。

**⚠️ 第 3 轮评审要求本表降级**：「留」这个字隐含「已可实施」，但 §0.1 已证明 B 的表建在旧基线上，A 的工程层缺 6 个 API（D5）、数据事实源未定（D6）。**本表的「留」一律读作「A 侧无等价物，删掉会丢能力」，不读作「可以直接建表」。** 实施顺序由 §7 的移植前置依赖清单决定，不由本表决定。

**要回答的问题**：B 的 7 张 `manuscript_*` 表，逐张判：A 侧有没有等价物、删掉会不会丢能力。

**裁决规则（v2 收紧）**：任何一行写"砍"，必须**逐列**给出接手方，且证明接手方**语义等价**——行号正确不算等价。给不出 → 不得砍。

### 2.1 侧表

| # | 表 | 裁决 | 理由 | 证据 |
|---|---|---|---|---|
| 1 | `manuscript_state` | **待验证**（v2 曾判「瘦身保留」，已撤回） | v1 判「砍」不成立；但 v2 判「砍 `body_json` 一列」**证据不足**。现有证据只支持「不应双写正文」，**不支持「两份数据等价」**——表 1.1 已列出 B 有、A 没有的 6 个字段（`brief` / `venue` / `materials` / `abstract` / `outline` / `project`）。删列前提见 2.2 | 见 2.2 逐列裁决 |
| 2 | `manuscript_versions` | **待验证**（`body_json` 同上；目录级摘要与状态列确定要补） | v1 判「砍」部分不成立。A 的 `saveVersion` 确实冻结 `draft/` 全目录（`cpSync` 递归），但**不含目录级摘要**、**无 pending/committed 状态列** | 见 2.3 |
| 3 | `manuscript_draft_links` | **A 无等价物** | v1 判「砍」**不成立**。A 的 `manuscript_drafts` 是文稿内容表，**无 `object_id`、无 `section_path`**，主键也不同（`draft_id` vs `topicId::draftId`）。B 靠 `link.objectId` 定位手稿对象 | 见 2.4 |
| 4 | `manuscript_builds` | **A 无等价物** | A 无承接。`main` 全仓搜 `buildId` **0 命中**、搜 `builds` 仅 4 处测试名 prose、无表无字段 | `compile-service.ts:263,277,305,312,316,330`（saveBuild / listBuilds / deleteBuild / pinBuild / getBuild） |
| 5 | `manuscript_approvals` | **A 无等价物** | A 无承接。`main` 全仓搜 `approvalToken` / `tokenHash` / `consumeApproval` **0 命中** | `manuscript-store.ts:179-186` 建表；`service-ops.ts:366` `consumeApproval` |
| 6 | `manuscript_runs` | **A 无等价物** | A 无承接。`scansci/jobs.ts` 搜 `requestKey` **0 命中**、搜 `inputVersion` **0 命中**、`:166` 每次 `randomUUID()`；A 的 `RunStore` 是 `agent_runs(id, agent, parent, started, doc)`，无 `request_key` / `input_version` / `object_id` | `session-tasks.ts:13,153-156,49`；A 侧 `run-store.ts:14-28` |
| 7 | `manuscript_reports` | **待定**（D1） | 取决于三方盲审去留 | `review-rubric.ts` 619 行；`manuscript-store.ts:146-155` |

**计数核对**：B 的 `manuscript-store.ts` 有 7 个 `CREATE TABLE`（`:126,137,146,157,170,179,187`）+ 1 个 `CREATE UNIQUE INDEX`（`:169` `manuscript_runs_req`，**是索引不是表**）。上表 7 行，一一对应。

**关于 `ctx.jobs`（v2 修正，评审指出）**：`main` 全仓搜 `ctx.jobs` 0 命中，**只能说明仓内没有调用点，不能证明宿主没有这个服务**。宿主契约速查表 H35 明确记载 `ctx.jobs.start(spec)` 存在（证据 `packages/jobs/jobs/README.md:44,57`，状态 SRC），只是**进程内、不耐久、重启即失**，不是任务队列。结论不变（`manuscript_runs` 仍留），但理由要改成「`ctx.jobs` 不耐久、给不了幂等键与输入版本钉死」，**不是「宿主没有」**。

### 2.2 `manuscript_state` 逐列裁决

v1 把 9 列表当 1 列处理，这是最严重的错误。逐列核：

| 列 | 使用强度 | A 的等价物 | 裁决 |
|---|---:|---|---|
| `object_id` | — | 对象目录 | 保留（外键） |
| `rev` | 18 处 | A 的 `draftRevision` **语义不同**：B 的 `recordCheckResult` / `saveProposals` 不递增 `rev`（`manuscript-store.ts:311,325`），而 A 每次 `writePayload` 必递增（`objects.ts:205`） | **留**（乐观锁粒度不同，无法映射；交互待 D14） |
| `last_observed_content_digest` | 18 处 | **无**。A 的 `inputStamp` 只哈希 `draft/<kind>.json` **单个文件**（`objects.ts:61,64`），B 的是**目录级 Merkle 摘要**（遍历全目录逐文件 sha256 后按 `path:sha256\n` 串联，B `objects.ts:670-677`） | **留**（A 缺目录漂移侦测能力；归属待 D8） |
| `body_json` | 33 处 | `draft/manuscript.json` | **待验证**（v2 判「砍」，**已撤回**；见 §0.1、D6） |
| `checks_json` | 7 处 | **无**。A 的 schema 顶层 11 字段无 `checks` 槽位 | **留** |
| `proposals_json` | 7 处 | **无**。B 的审批流读它（`service-ops.ts:261,358`） | **留** |
| `sentence_provenance_json` | 7 处 | **无**。`saveWritingDraft` 写入（`index.ts:656` `setSentenceProvenance`） | **留** |
| `submission_json` | 8 处 | **无**。业务层**无写入**（`grep '\.submission\b'` 零命中），只有 store 层默认值；**但 B 的测试依赖它**（`tests/manuscript.spec.ts:92` `submission: {}`） | **留**（砍列会破测试） |
| `updated_at` | — | 可从 shell 推 | 保留 |

**`body_json` 为什么不能判「砍」（第 2 轮评审指出，我已核实）**：

现有证据只支持「不应双写正文」，不支持「两份数据等价」。表 1.1 已列出 B 有、A 没有的 6 个顶层字段（`brief` / `venue` / `materials` / `abstract` / `outline` / `project`），加 1.2 的 `journal.*` 6 个子字段、1.3 的 `materials.*` 5 个子字段、1.5 的 `storyline.figures` 12 个子字段。**删列的前提不是「A 有个同名文件」，而是逐字段证明迁到哪里、迁完不丢信息。**

**§0.1 让这一点更严重**：A 的 `draft/manuscript.json` 与 B 的 `manuscript_state.body_json` **不是同一份数据的两个副本**。B 没有任何结构化文档层（`isStructuredObjectKind` / `parseDocument` / `writeStructuredDoc` 在 B 全仓 0 命中；B 的 `Shell.body` 只在 `objects.ts:338` 初始化为 `{}`，此后无写入路径）。**两者是两套互不知晓的存储**，连「字段名对得上」都只是巧合。

删列前必须先过的验收（缺一不可）：

1. 取一份含 B 独有字段的旧稿，逐字段列出迁移目标（哪个 A 字段、哪个新侧表列、哪个运行时数据）
2. 迁移后能**读取**（`getManuscript` 等价物返回的值与迁移前逐字段相等）
3. 迁移后能**冻结**（`saveVersion` 产出的快照含全部字段）
4. 迁移后能**回滚**（`rollback` 到迁移前建的版本，字段不丢）
5. 冻结版本里的 `body_json` 与 `draft/manuscript.json` 不出现**两份不一致**的读路径

**A 的 schema 硬阻断**（评审 K1，我已核实）：`packages/core/contracts/src/object-docs/schema.ts:49-51` 对未知键直接报错：

```ts
for (const key of Object.keys(src)) {
  if (key.endsWith('?') || (!Object.hasOwn(fields, key) && !Object.hasOwn(fields, `${key}?`))) return bad(`${p}.${key}`, 'known field')
}
```

写入链路 `writeStructuredDoc`（`objects.ts:163-166`）→ `writePayload` → `parseDocument`（`:184`）→ `deriveBodyFromDoc`（`object-docs.ts:111-113`）→ `validateObjectDocument` 全部强校验。**把 `checks` / `proposals` 塞进 `manuscript.json` 会抛 `INVALID_OBJECT_DOCUMENT`，不是静默丢弃。**

**v1 的内部矛盾**：表 1.7 已写明 B 的提案存 `manuscript_state.proposals_json`，表 2.1 却砍掉该表而未给提案落点。

### 2.3 `manuscript_versions` 的能力缺口

| 能力 | A 的 `saveVersion` | B 的 `manuscript_versions` |
|---|---|---|
| 冻结 `draft/` 全目录 | ✅ `cpSync(..., {recursive:true})`（`objects.ts:216-217`） | ✅ |
| 目录级 `content_digest` | ❌ A 只有单文件 `docHash` | ✅ `onObjectCommitted` 写入（`manuscript-store.ts:451-503`） |
| `pending` / `committed` 状态列 | ❌ A 靠 `.freeze.json` 日志 + `recoverFreeze` 崩溃恢复（`objects.ts:209-215`）。**v5 修正（R2 E6）：v2–v4 写「状态不可查询」不准确**——A 的 `state()` 在**每次**读写时都调 `recoverFreeze`（`:111`），是「读取即恢复」，`inspect()`（`:53-58`）返回的 `versions` 一定与 `shell.currentVersion` 一致。**真正缺的是：A 的 `saveVersion` / `rollback` 不调 `onPrepare` / `onCommitted`**（A `objects.ts:217-218` 只有 `mutate` + `freeze`/`recoverRollback`），B 显式调（B `objects.ts:1110-1115,1124-1130` 调 `onPrepare`，`:1065-1073,1175-1183` 调 `onCommitted`）。**移植后若沿用 A 的冻结路径，`manuscript_versions` 可能缺行（两个钩子都未接）或停在 pending（只执行了准备阶段），而 B 的 `listVersions`（`manuscript-store.ts:577-589`）不过滤 `state`，返回时保留 `state`，但不排除 `pending`，`getVersion`（`:562-575`）同理** | ✅ 两阶段提交（`:439-447` 写 pending，`:484-486` 转 committed） |
| `body_json` | ⚠️ **v5 修正（R2 S2）：`versionBodies` 对 manuscript 恒为空**——`objects.ts:213` 是 `if(!derived)` 才写，而 manuscript 的 `derived = snapshotBody(dest, s.kind)`（`:210`）恒有值（`isStructuredObjectKind('manuscript')` 为 true）。**所以 A 的版本内容留存完全依赖 `cpSync` 目录快照，不含 body 级留存；表 2.3 把它当「A 已覆盖」的证据是错的** | ✅ |

**v5.4 补（A5）：`manuscript_versions` 不是完整状态快照。** B `manuscript-store.ts:137-145` 版本表只含 `object_id/version/state/content_digest/body_json/created_at`；回滚钩子（`:506-552`）优先取目标版本正文，缺目标行时回退到已有版本记录或默认正文；摘要优先使用 `ev.contentDigest`，再回退到目标版本、已有版本或空串。`service.ts:447-454` 没有另行恢复附属状态。

| 层次 | 源码行为 | 不能据此推断 |
|---|---|---|
| 已有状态行（`:535-543`） | 更新 `body_json`、`last_observed_content_digest`、`updated_at`，`rev` 加一；保留回滚前的 `checks_json`、`proposals_json`、`sentence_provenance_json`、`submission_json` | 四列属于目标版本 |
| 缺状态行（`:544-552`） | 直接插入 `rev=1` 的新行，四列依次初始化为 `{}`、`[]`、`{}`、`{}` | 空值是从目标版本恢复的 |
| 读取与投影 | `rowToState`（`:198-208`）解析当前行；`buildManuscriptDto`（B `service-helpers.ts:262,284-307`）按 `baseRev` 与当前 `rev` 投影 checks，沿用当前提案和章节溯源，未返回 `submission` | stale 等于恢复；DTO 可替代数据库四列核验 |

**验收要求**：冻结 v1 → 修改正文与四类附属状态 → 回滚 v1 → 分别读取正文、checks、proposals、句级溯源和 submission。若契约要求完整恢复，必须为四类状态新增同版本快照或关联快照，并定义恢复优先级；如果某类只允许 stale/重算，也必须显式声明，不能把当前行残留误作目标版本的值。

**裁决**：内容留存维度 A 靠 `cpSync` 递归冻结全目录覆盖（**不含 body 级留存**）。**但 `body_json` 与 `content_digest` 的裁决都受 D6 阻塞**——`body_json` 是「待验证」（见 2.2 与 §0.1），`content_digest` 的归属待 D8。**本节只确认「目录级摘要」与「可查询的版本状态」两项 A 无等价物、必须补**，不给删列结论。

### 2.4 `manuscript_draft_links` 与 `manuscript_drafts` 字段不兼容

| B `manuscript_draft_links`（`manuscript-store.ts:187-194`） | A `manuscript_drafts`（`text-library.ts:97-103`） |
|---|---|
| `scope_key TEXT PRIMARY KEY` = `${topicId}::${draftId}` | `draft_id TEXT PRIMARY KEY`（**无 scope 复合键**） |
| `topic_id NOT NULL REFERENCES topics(id)` | `topic_id`（**可空**，无外键） |
| **`object_id NOT NULL REFERENCES objects(id) ON DELETE CASCADE`** | **无** |
| **`section_path NOT NULL DEFAULT 'sections/draft.md'`** | **无** |
| `created_at` | `updated_at` |
| 无内容列 | `title` + `doc`（JSON 内容） |

**语义不同**：B 是「草稿 → 手稿对象 + 章节路径」的**绑定关系**；A 是「独立文稿」的**内容存储**。B 的 `index.ts:456,478,503` 靠 `link.objectId` 定位手稿对象，砍表即断裂。

**v1 的教训**：这一行我给了三个精确行号（`text-library.ts:97` / `:486` / `:516`），评审逐个核对**全部正确**——但接手方语义不等价。**行号对 ≠ 接手方等价。**

### 2.5 schema 归属与版本兼容性（v2 修正，评审指出结论过早；v5 按 R2 修正）

A 的侧表**不经版本号管理**：每个 Store 构造时自带 `CREATE TABLE IF NOT EXISTS`（如 `text-library.ts:73,85,97`），`facts.ts:170-191` 逐个 `new SqlXxxStore(...)`。**新增一个 Store 不触碰 `user_version`**。

| 项 | 结论 |
|---|---|
| 归属 | `werden.db`，与 A 的 `objects` / `topics` 同库 |
| 版本号 | **无需递增** `WORKSPACE_SCHEMA_VERSION`（保持 v7），与 `manuscript_drafts` 先例同构。`facts.ts:142` 的 `version > 7` 抛错**只在版本号真的变大时触发**，只加表不会触发 |

**但「不触发版本检查」≠「可回退」**（评审指出，v1 与 v2 都把这两件事混为一谈）。必须分开：

| 问题 | 答案 | 依据 |
|---|---|---|
| 旧代码能打开带新表的库吗？ | **能**（版本号仍是 7，`facts.ts:142` 不触发） | 已核。`facts.ts:159` 的 `this.#db.exec(schema)` 是幂等 `CREATE TABLE IF NOT EXISTS`，不碰新表；`:164-166` 的 `listOperations()` 与 `:169` 的 `repairProjections()` 对 B 的 7 张表无影响 |
| 旧代码写入后，新表还一致吗？ | **未知，未验证** | 旧代码不知道新表的存在，**既不会写也不会清**；但 A 的 `releaseObject` 会 `DELETE FROM objects WHERE id=?`（`facts.ts:377-383`），而 B 的 7 张表都带 `REFERENCES objects(id) ON DELETE CASCADE`（`manuscript-store.ts:127,138,147,158,171,180,191`）——**删除对象会级联清空新表，旧代码对此一无所知** |

**v5 补两个反向结论（R2 E3/O4，已核）；v5.2 补一条版本方向反例；v5.3 补 A4 的溯源恢复与审批反例**：

- **B 存量用户不是「旧代码只加表」场景**：B 的 `WORKSPACE_SCHEMA_VERSION = 6`（B `facts.ts:48`），A 打开 B 的 v6 库会走 A 的 v6→v7 备份与 `migrateGraph`（A `facts.ts:142-151,160`）；反向 B 打开 A 的 v7 库则在 B `facts.ts:132` 因 `version > 6` 抛 `UNSUPPORTED_SCHEMA`。因此版本兼容用例必须覆盖 B v6→A v7 及 A v7→B v6，不能只讨论「同一 v7 库加 7 张表」。


- **加表不改版本号 ⇒ 没有数据库备份**。A 的备份只在版本号变化时触发（`facts.ts:143-151`：`if (existing && version > 0 && version < WORKSPACE_SCHEMA_VERSION)` → `VACUUM INTO`）。**保持 v7 加 7 张表不会产生 `.v7.backup`。**
- **两侧都没有版本化的列迁移框架**。A 的既有 Store **不全是** `CREATE TABLE IF NOT EXISTS`，有三处手写 `ALTER`：`evidence.ts:19`（`ALTER TABLE parse_source_metadata ADD COLUMN parse_reason`）、`material-ingest-store.ts:72-74`（`DROP TABLE ingest_jobs; ALTER TABLE ingest_jobs_v7 RENAME TO ingest_jobs` + 另一处 `ADD COLUMN parse_reason`）、`facts.ts:155`（`DROP INDEX ...; ALTER TABLE session_bindings RENAME TO legacy_session_bindings`）；`facts.ts:257` 还有 `DROP TABLE IF EXISTS object_refs; edges; nodes`。**B 的 `manuscript-store.ts:125-195` 是纯 `CREATE TABLE IF NOT EXISTS`。** 所以 **D7 若要求往 `manuscript_state` 加列，或 B 的表移植后要加列，两侧都没有版本化的列迁移路径**——只能 `DROP TABLE` 重建（丢 `checks` / `proposals` / `sentence_provenance`）或手写 `ALTER`（无备份）。

**必须补的验收用例（缺一不可，v2 新增；v5 按 R2 改写第 2 条并补 3 条）**：

1. **新版写 → 旧版编辑 → 新版重开**：新版建手稿并写入 `checks` / `proposals` → 旧版代码打开同库、编辑该手稿正文 → 新版重开，核对 `checks` / `proposals` 是否仍在、`rev` 与 `draftRevision` 是否自洽。**v5 补（R2 O10）：另核「旧版用 legacy 画布路径（`upsertNode` + `upsertEdge`，`facts.ts:582-593`，不写 `sourceStamp`）建过同一条边后，新版 `computeUpstreamStale` 把该边判成 `untracked` 是否可接受」**——注意 `edgeId` 不同（B 用 `ms-edge:${manuscriptId}:${relation}:${srcId}`，A 用 `randomUUID()`，见 D19）
2. ~~**新版写 → 旧版删对象 → 新版重开**~~ **v5 改写（R2 E1，已核）：原用例在 A 侧不可达**——两个独立阻断：① A 的 `delete` 要求对象完全为空，否则抛 `OBJECT_NOT_EMPTY`（`objects.ts:233`：`if(s.currentVersion||['assets','draft','versions'].some(k=>readdirSync(...).length))`），而 B 的 `ensureManuscriptState`（B `index.ts:369-410`）仅在缺状态、缺 `main.tex` 且对象活跃时补写该文件。正常初始化后的非空稿件不满足删除条件，不能由此推断所有入口都必然写文件；② **A 全仓无 `ObjectStore.delete` 调用点**（grep `objects.delete(` / `store.delete(` / `.delete(id` 排除 lib 后，命中的全是 `Map.delete` / `Set.delete`）。**改写为：A 与 B 的 `delete` 可删性判定不一致**——A（`objects.ts:233`）只查 `assets`/`draft`/`versions`；B（B `objects.ts:1200-1207`）**额外查 `builds/`**。所以 A 能删掉一个 `draft`/`versions`/`assets` 全空但 `builds/` 有产物、且 `manuscript_builds` 有行的对象 → `rmSync(dir)` 删盘 + `releaseObject` CASCADE 清行，而 B 的 `getLatestExportableBuild`（`manuscript-store.ts:796-814`）返回的 `pdfRelPath` 指向已消失的文件，`readBuildPdf`（B `objects.ts:441-455`）**返回 `undefined` 而非报错**——静默降级
3. **新版写 → 旧版冻结 → 新版重开**：旧版 `saveVersion` 产出的快照不含目录级摘要，新版 `reconcileExternalDraft` 首次见到该版本时是否误判漂移
4. **v5 新增（R2 O5）：新版写 → 旧版归档课题 / 摘挂对象 → 新版重开**。B 的 `reconcileDraftInLock`（B `objects.ts:543-551`）在摘要不一致时**先查对象状态**：`if (!this.facts.isObjectActive(id) || shell.status === 'archived') reject('OBJECT_ARCHIVED', '对象已归档')`。而 B 的**每一个**手稿入口都无条件先调 `reconcileExternalDraft`（`service.ts:154,189,206,213,277,440,450`；`service-ops.ts:55,98,406`；`compile-service.ts:72`）。A 侧有两条把对象变 archived / 非 active 的路径（`facts.ts:641-647` 的 `archiveUnplacedObjects`；`facts.ts:420-433` 的 `removeTopicObject`，`:425-427` 归档、`:429` 删挂载行），**旧版代码完全不知道 B 的存在**。**核对：入口是否硬失败（不是「优雅降级」）、`manuscript_state` 行是否残留、残留行是否会在对象重新激活后复活旧 `checks` / `proposals`。** 注意这条只在摘要已漂移时触发（B `objects.ts:544`）
5. **v5 新增（R2 O6）：新版写 → 旧版重开 → `manuscript_runs` 状态机是否收敛**。B 的 `interruptRunningRuns`（`manuscript-store.ts:705-718`）把 `status='running'` 改成 `interrupted`，**唯一调用点**是 B 的 `ManuscriptService` 构造（`service.ts:85` 的 `this.taskQueue.reconcileOnRestart()`）。**旧版不调它** → `running` 行永久卡住。后果：B 的 `submitReviewReport`（`service-ops.ts:416`）拒绝终态 run，卡住的 `running` 不算终态所以能过；但幂等键去重（`session-tasks.ts:129-135` 的 `findRunByRequestKey` 命中即返回 `deduplicated:true`）会**把卡住的 running 行当成已完成**返回，任务实际未执行。**A 侧的 `RunStore` 构造确实会自动收敛 `agent_runs`（`run-store.ts:17-22`），但那是另一张表，对 `manuscript_runs` 无作用。**
6. **v5 新增（R2 O4）：加表后仍可安全演进**。因为无备份 + 两侧都无版本化列迁移框架，**必须先决定 B 的 7 张表在移植后若需加列/改约束怎么办**——`DROP TABLE` 重建（丢数据）还是手写 `ALTER`（无备份）
7. **v5.3 登记（A4）：双向版本兼容**。B v6 库 → A v7 必须验证 `migrateGraph` 与 7 张手稿表的保留/转换；A v7 库 → B v6 必须验证并明确预期为 `UNSUPPORTED_SCHEMA`，不能把“能打开带新表”泛化成双向可回退。
8. **v5.3 登记（A4）：回滚时句级溯源是否随版本恢复**。B rollback（`manuscript-store.ts:535-552`）对已有行保留原有章节溯源，缺行则初始化为空，均不从目标版本恢复 `sentence_provenance_json`；因此 checks 的读时 stale 机制不能代表句级溯源也一致。
9. **v5.3 新增（A4）：句级溯源必须绑定正文版本**。`sentenceProvenanceBySection` 若没有正文 hash 或对象 revision，修改章节后旧 provenance 仍可能被返回且没有 stale 标记；`DraftSentenceProvenance.matchedEntries` 也不能替代 `SourceAnchor` 与不可变解析版本。
10. **v5.3 新增（A4）：版本工具审批**。`_version` 的 freeze/rollback 若同级要求确认，可共用工具名强制 `ask`；若两者策略不同，须拆工具或按 action 判定。分别测试两种动作的允许、拒绝和取消路径。
11. **v5.4 新增（A5）：附属状态的回滚契约**。按 §2.3 分别覆盖已有状态行和缺状态行，核对数据库四列与 DTO 投影；另测缺目标版本记录时的回退，不能把默认值当成恢复成功。

**以上为待验收用例，未执行。** 已知 B 拒开 v7 库；同为 v7 可打开不代表旧版写入后能安全回退。没有版本化列迁移和自动备份时，不能承诺无损降级。

### 2.6 遗漏的移植项：B 的 workspace 工程层（评审 M3；v5 按 R2 O1/E2 修正）

**这是 v1 最大的结构性遗漏。** B 的 `objects.ts` 是 1214 行，A 的是 234 行——B 的 4 个「留/保留」模块所依赖的工程层 API 在 A 中**全部不存在**。

**v2–v4 列的「6 个 API + 2 个钩子」偏低**（R2 O1/E2，已核）。按公开面重列：

| API | A | B | 依赖它的模块 |
|---|---|---|---|
| `snapshotProjectTree` | ❌ 0 命中 | ✅ `objects.ts:507` | — |
| `inspectProjectWithBytes` | ❌ | ✅ `:567` | `compile-service.ts:73,220` |
| `reconcileExternalDraft` | ❌ | ✅ `:532` | `compile-service.ts:72`；`service-ops.ts:118` |
| `snapshotDraftSync` | ❌ | ✅ `:523` | `service-ops.ts:353`；`index.ts:655` |
| **`runInObjectLock`**（v5 补） | ❌ 0 命中 | ✅ `:307` | B `index.ts:377,636`；`service-ops.ts:56` |
| **`writeProjectFiles`**（v5 补） | ❌ | ✅ `:691` | B `bridge/src/management.ts:102` |
| **`writeProjectFilesInLock`**（v5 补） | ❌ | ✅ `:717` | B `index.ts:400,651`；`service-ops.ts:117,352`；`service.ts:246,424` |
| **`readProjectFile`**（v5 补） | ❌ | ✅ `:474` | B `bridge/src/manuscript.ts:327`；`bridge/src/management.ts:88`；`index.ts:437,443` |
| **`readProjectBytes`**（v5 补） | ❌ | ✅ `:486` | B `storyline.ts:143` |
| **`listDraftFiles`**（v5 补） | ❌ | ✅ `:498` | B `bridge/src/manuscript.ts:325,328`；`service.ts:207`；`storyline.ts:153` |
| **`readBuildPdf`**（v5 补） | ❌ | ✅ `:441` | B `bridge/src/manuscript.ts:228`；`topic-export.ts:42` |
| **`reconcileDraftInLock`**（v5 补） | ❌ | ✅ `:540` | B `index.ts:637` |
| **`safeProjectPath`**（模块级导出，v5 补） | ❌ | ✅ `:109` | B `bridge/src/manuscript.ts:326`；`index.ts:432,479,504,580,630,632`；`topic-export.ts:63` |
| `writeProjectFileLatest`（v5 补） | ❌ | ✅ `:702` | **只有测试调用**（`bridge/tests/manuscript-bridge.spec.ts:369`），可降级 |
| 对象生命周期钩子 `onPrepare` / `onCommitted` | ❌ 0 命中 | ✅ `index.ts:291-292` | 冻结前快照 pending 版本、外部写盘后自动 reconcile 摘要并 bump rev |

**v2–v4 的两处归属错误**（R2 E2，已核）：
- **`scanProjectFiles` 是 `private`**（B `objects.ts:607`），被 5 个公开 API 内部调用（`:503,511,528,542,575,735,901,1022,1064,1174`）。**它是实现细节，不是可移植的 API 面**——v2–v4 把它与公开 API 并列是错的
- **`ensureManuscriptState` 不在 `ObjectStore` 上**，在 `WerdenWorkspaceService`（B `index.ts:369`），实现依赖 `runInObjectLock`（`:377`）、`writeProjectFilesInLock`（`:400`）、`snapshotDraftSync`（`:403`）、`facts.manuscripts.upsertState`（`:406-410`）。**v2–v4 把它放在「B 的 `objects.ts` 1214 行 vs A 234 行」的语境下，位置描述不准**

**`ObjectFactsPort` 需要取并集**（R2 O2，已核）：A 的构造端口（`objects.ts:45`）是 12 项 `Pick<Facts, ...>`，**含 `incomingObjectEdges`**（上游陈旧追踪）；B 的 `ObjectFactsPort`（B `objects.ts:164-179`）是同 11 项**去掉 `incomingObjectEdges`**、**加上** `readonly manuscripts?: Pick<SqlManuscriptStore,'getState'|'reconcileDigest'>`。**移植后的端口是并集（12 项 + `manuscripts`）。且 B 的 `manuscripts` 是可选字段**——B 的 `reconcileDraftInLock`（`:543-551`）在 `manuscripts` 缺失时**静默跳过 `draftRevision++` 与摘要对账**，只返回 `reconciled:false`。**若移植时把 `manuscripts` 做成可选而 A 的 `Facts` 未挂上，漂移侦测会静默失效而非报错。**

**`runInObjectLock` / `writeProjectFilesInLock` / `reconcileDraftInLock` 是结构性依赖**（R2 O1）：B 的 `runInSyncedLock`（`service-ops.ts:44-65`）是三段式 `ensureManuscriptState` → `reconcileExternalDraft` → `runInObjectLock`。**不移植这 3 个，B 的 `mutateFiles` / `proposeEditOp` / `resolveProposalsOp` / `syncFiguresOp` / `applyImport` / `saveWritingDraft` 6 条路径全部无法落地。** D5 的「980 行、6 个 API」工作量估算因此偏低。

**路径规则不兼容**（R2 O3，已核）：A 的 `safeRelPath`（`object-paths.ts:5-18`）段字符集是 `/^[\w-][\w.-]{0,127}$/`（**`\w` 不含中文与空格**）、`maxDepth = 4`；B 的 `safeProjectPath`（B `objects.ts:109-139`）只禁 `[<>:"|?*]`、控制字符、首尾空格/点，**无深度限制**（只限全路径 ≤512、每段 ≤128），另拒 `.git` / `.latexmkrc` / `latexmkrc`。**破坏路径**：A 的 `freeze`（`objects.ts:216`）与 `rollback`（`:218`）第一行就是 `objectFiles(source, true)`，其 `snapshot=true` 分支对非法路径**直接抛 `INVALID_NAME`**（`object-paths.ts:53-58`）。**所以 B 用 `writeProjectFiles` 写出的 `sections/引言.tex` 或 5 层深路径，在 A 的 `saveVersion` 下冻结会抛 `INVALID_NAME`。** 要么放宽 A 的 `safeRelPath`（会连带影响 `managedGuard` 的正则与 `object-tools-policy.ts:57-64` 的 `checkedPath`），要么在 B 侧收紧到 A 的字符集。

**A 只有单文件原语**（`objectFile` / `objectFiles` / `plain` / `safeRelPath`）。

**影响**：表 2.3（现 2.7）说「保留模块」隐含假设「B 的 workspace 层 API 可用」，这个前提在 A 上不成立。**这 980 行的工程层差距本身是一个未列入的移植项**，必须单列为决策点。**v5 补：公开面是 16 个方法 + 1 个模块级导出 + 1 个构造参数（`hooks`）+ 1 个端口字段（`manuscripts`），不是「6 个 API + 2 个钩子」。**

### 2.7 B 的模块耦合度（决定可移植性）

**计数口径**：窄口径 = `ws.manuscripts` / `manuscripts.` / `manuscript_state` / `ManuscriptStore`；宽口径 = 追加 `Manuscript*Record` 类型引用。第 1 轮评审指出窄口径既漏报又混杂。

**⚠️ 「处理」列不是裁决**：第 3 轮评审指出，本表仍沿用「砍掉 `body_json` 后重写」的旧前提，而 `body_json` 已改为待验证（D6）。**在 D5（工程层）与 D6（数据事实源）定稿前，「重写」「保留」「直接搬」都只是耦合度描述，不是实施指令。**

| 模块 | 窄 | 宽 | 实际耦合 | 耦合度分类（**非裁决**） |
|---|---:|---:|---|---|
| `service-ops.ts` | 16 | — | `manuscript_state` 状态机 | **高**——随 D6 定稿才知读写哪份 |
| `service.ts` | 13 | — | 同上 | **高**——同上 |
| `compile-service.ts` | 6 | — | **跨表**：`builds` + `ensureManuscriptState` 读 state（`:69`）。v1 说「只依赖 builds」**错误** | **高**——状态获取路径依赖 D6 |
| `service-helpers.ts` | 0 | 2 | **直接读 `manuscript_state`**：`:14,256` 类型；`:262` `state.checks`；`:280` `state.lastObservedContentDigest`。v1 标「0 依赖/辅助函数」**错误** | **高**——随 `service.ts` |
| `session-tasks.ts` | 2 | 9 | 只依赖 `manuscript_runs`（宽口径 9 处全是 `ManuscriptRunRecord` / `RunLedgerPort`） | **低**——单表，可独立搬运 |
| `tools-core.ts` | 0 | 4 | 4 处是演示数据/输出形状，**不碰表** | **低**——但工具归属待表 3 |
| `checks.ts` / `digests.ts` / `storyline.ts` | 0 | — | 纯函数，读 `ManuscriptBodyV1` | **低**——仅输入类型随 D7 变 |
| `tex-parse` / `tex-body` / `proposal-locate` / `edit-proposals` / `venue` / `journal` / `compile` / `compile-env` / `synctex` / `project-import` / `zip-reader` | 0 | — | 纯函数 | **无**——可直接搬 |
| `review-rubric.ts` | 0 | — | 纯函数 | **无**——待 D1 |
| `tools.ts` / `tool-summary.ts` / `index.ts` | 0 | — | 工具定义/入口 | **入口层**——必须重写（注入通道见 D12） |

**计数核对**：24 个模块 7383 行（第 1 轮评审 `wc -l` 实测，与我一致）。上表覆盖全部 24 个。

**与 §0.1 的一致性检查**：上表「直接搬」的三组纯函数（11 + 1 个模块）**确实不碰 A 缺失的能力**——不读 `manuscript_state`、不调 `snapshotProjectTree`、不依赖 `ObjectStoreHooks`。这是唯一可先落地的一类（见 §7 移植前置依赖清单）。

---

## 表 3 · 工具归属表

> **v4 · 2026-12-12 按独立评审 R3 重写；v5 未改本表结论，仅按 R2 E4 更正了 3.2.1.1 与 D13。** v2 的四关判据本身漏了两关（见下）。R3 判定 v2 **不通过**：6 条事实错误（E1–E6）、9 条遗漏（O1–O9）、5 条过度简化（S1–S5）。
>
> **逐条回源码核实的结果：E1–E6 全部成立；O2–O7、O9、S1–S5 成立；O8 不成立；O1、O5 部分成立。** O1 说「A 的三段恢复 B 只有后两段」——B 同样有三段，真差异是 B 多一类 `.project-write.json` 日志（3.7）；O5 说「B 没有 `turnProvenance` 这道门」——B 有，真差异是 B 的冻结不传 provenance（3.7）。**合计 20 条：17 条完全成立、2 条部分成立、1 条不成立。R3 本身也需要核实，不能直接照单全收。**
>
> **v1 → v2**：8 个「砍」中 6 个不成立（含 1 个我完全搞错了对象）。**v2 → v4**：v2 的问题不是结论错，是**判据不够**——四关只看「接手工具在不在」，没看「崩溃时行为是否一致」「注入后权限是否一致」。
>
> **本表的评审缺口（v5 自查）**：R1（数据无损）与 R2（存储与恢复）的视角都不覆盖「工具注册与权限」，所以**本表目前只有 R3 一份独立评审，未达用户要求的 3 份**。建议在 canonical state 设计评审时补一份「工具与权限」复审。

**⚠️ 本表的「留」一律读作「A 侧无等价工具，删掉会丢能力」，不读作「可以直接注册」。** 注入通道与权限对齐是落地前置条件（D12）。

**要回答的问题**：A 的 4 个治理工具 + B 的 14 个专属工具 + 4 个跨分支重名召回工具，每个归哪个包、A 侧有没有等价物。

**裁决规则（v4 · 六关）**：写「砍」必须同时过六关——① 接手工具**真的存在**；② 语义**等价**（不只参数名像）；③ 权限与锁**等价**（谁需要确认、乐观锁粒度）；④ 失败行为**等价**（降级/报错码）；⑤ **原子性与崩溃恢复等价**（R3 O1 新增）；⑥ **注入面与只读判定等价**（R3 O2 新增）。缺一即不得砍。

### 3.1 A 的 4 个治理工具（保留在对象治理层）

| 工具 | 归属 | 职责 | 证据 |
|---|---|---|---|
| `werden_manuscript_sync_storyboard` | 对象治理层 | 校验 Story 自洽，为 `planned` 槽位派生 figure 对象并连 `experiment--derives-->figure--evidences-->manuscript` 边 | `spawn.ts:36-87`；失败 `cleanupCreated` 逆序回滚 |
| `werden_manuscript_check_evidence_map` | 对象治理层 | 只读核验见证者：上游 `chainStatus`、图表是否 `placeholder_skeleton`、论文阅读深度四级 | `evidence.ts` `depthRank`；报 stale / overclaim / depth_exceeded / missing |
| `werden_manuscript_resolve_meaning_diffs` | 对象治理层（**待与 B 提案合并**） | 含义敏感润色的人工接受/拒绝，`before` 须唯一出现 | `resolve.ts:47-49` 唯一性校验；`:60-73` 逆序回滚 |
| `werden_manuscript_rebuttal_spawn` | 对象治理层 | 为审稿意见派生 experiment 对象并建 `tests` / `evidences` 边 | `spawn.ts:89-118` |

**A 独有，B 完全没有**：B 的 `packages/core/agents/src/` 下**没有** `object-tools.ts` / `object-tools-policy.ts` 任何文件（已核）。B 的 14 个工具全部靠 `registerSpecialistDomain` 注入 `werden-manuscript` 一个 Preset（`service.ts:87-95`），**没有 A 的通用对象工具层，也没有权威字段保护**（`preSubmissionAudit` / 已决 `meaningRiskDiffs` / `spawnedExperimentObjectId` 的 `isDeepStrictEqual` 拦截）。

#### 3.1.1 A 的第 5 个领域：`werden-manuscript-audit`（R3 O7，v2 漏）

`packages/manuscript/core/src/index.ts:122-144` 注册了**两个**领域（`:122` 作者域 `werden-manuscript`、`:136` 审稿域），不是一个：

```ts
ctx.werdenAgents.registerSpecialistDomain({
  presetId: 'werden-manuscript-audit',
  extendsPreset: 'werden-audit-referee',
  nodeKind: 'manuscript',
  promptSection: '在独立上下文中只读核验手稿证据与引用；只返回告警清单，不得代替作者修改科学主张或正文。',
  skills: [],
  tools: [tools.evidenceTool],   // 只有 check_evidence_map 一个
})
```

**含义**：B 的 14 个工具**全部**注入 `werden-manuscript`（`service.ts:87-95`），`extendsPreset` 一栏为空。移植后若照搬，`werden-audit-referee` 派生的审稿分身拿不到任何稿件工具；反之若把 14 个工具挂到 `werden-manuscript-audit` 上，审稿分身会拿到全部 14 个**写**工具——A 侧 `objectTools()` 的 `readonly` 收窄（见 3.1.3）对它不生效，因为它根本不走 `objectTools()`。

**裁决**：B 的工具必须按「读 / 写」拆成两个注入域，与 A 的 `werden-manuscript`（写）+ `werden-manuscript-audit`（只读）对齐。

#### 3.1.2 `DEFAULT_APPROVAL_TOOLS` 是 7 个，不是 2 个（R3 E1，v2 事实错误）

v2 写「A 的确认门禁含 `werden_object_freeze` / `werden_object_rollback`」，**少算了 5 个**。实际（`packages/core/contracts/src/index.ts:41-44`）：

```ts
export const DEFAULT_APPROVAL_TOOLS = Object.freeze([
  'werden_object_freeze', 'werden_object_rollback', 'werden_figure_freeze',
  'werden_idea_commit_winners', 'werden_experiment_lock_protocol',
  'werden_manuscript_resolve_meaning_diffs', 'werden_manuscript_rebuttal_spawn',
] as const)
```

**7 个里 4 个与稿件相关**：`werden_object_freeze` / `werden_object_rollback`（通用，但稿件冻结必经）+ `werden_manuscript_resolve_meaning_diffs` + `werden_manuscript_rebuttal_spawn`。v2 的 D9 只覆盖前两个，**漏掉了后两个**——而这两个恰是 B 的 `_resolve_edit`（消费 `approvalToken`，`service-ops.ts:311-370`）要对齐的机制。

**且门禁有第二道**（`decorate.ts:148`，v2 完全未提）：

```ts
// Old pins and custom presets predate these tool names. Do not silently grant a new milestone.
if (!Object.hasOwn(overrides, name) && DEFAULT_APPROVAL_TOOLS.some(tool => tool === name)) policies.push('ask')
```

**名单只在没有显式同名工具覆盖时追加 `ask`**。A `decorate.ts:125-152` 先校验角色，再按工具名、所属域或默认策略取值，最终按 `deny` → `restrict` → `ask` → `allow` 取最严格项。`overrides: {}` 且默认 `allow` 时，名单内工具仍须确认；B 的 `_version` / `_run` 等新名字不继承原工具的名单保护。只有角色允许、无适用覆盖且默认 `allow` 时，才按默认值直接放行。

#### 3.1.3 `objectTools()` 的第三个参数（v2 完全未提，R3 E4）

`packages/core/agents/src/object-tools.ts:23-27, 84-85`：

```ts
export function objectTools({ws}, b: SessionBinding, spec?: { readonly baseBuiltinId?: string | undefined }) {
  const base = (spec ?? ws.agents.get(b.presetId, b.agentRevision))?.baseBuiltinId ?? b.presetId
  const readonly = base.endsWith('-referee') || b.presetId.endsWith('-referee')
  ...
  if (readonly) return reads
}
```

**`spec` 参数驱动 referee 的只读收窄**。B 的 `decorate.ts` 里**没有** `objectTools` 调用（0 命中），所以 B 侧不存在这条收窄路径。移植时若不把 B 的工具接进 `objectTools()`（D12），`werden-audit-referee` / `werden-ideation-referee` 派生的分身将拿到全部写工具——**A 的只读收窄只保护 `objectTools()` 产出的 8 个工具，对 `registerSpecialistDomain` 注入的工具无效**。

### 3.2 B 的 14 个专属工具

| 工具 | 裁决 | 归属 | 理由 | 证据 |
|---|---|---|---|---|
| `_compile` | 留 | 写作工程层 | 真能力。宿主 `shell` 给不了沙箱、超时、`killTree`、`sanitizedEnv`、工具链缺失 `blocked` 降级 | `compile.ts:43-46` 参数；`:144` `spawn`；`:180` 超时；`compile-env.ts:173-185` |
| `_import` | 留 | 写作工程层 | 真能力。词法 + `realpath` 双重路径穿越校验、拒绝符号链接；ZIP 拒绝 ZIP64/加密/符号链接、校验 CRC32 | `tools.ts:31-59`；`zip-reader.ts` |
| `_propose_edit` | 留 | 写作工程层 | 真能力。无损 TeX AST 定位 + 数值多重集合差异检测 | `edit-proposals.ts:96`；`proposal-locate.ts` |
| `_resolve_edit` | 留 | 写作工程层 | 同上；含 `approvalToken` 消费 | `service-ops.ts:311-370` |
| `_check` | 留 | 写作工程层 | 真能力。四阶段确定性检查，宿主做不到 | `checks.ts` 453 行 |
| `_record` | **待定**（D1） | 写作工程层 | 机制真（递归拦截 18 个总分键），但"不许 AI 给总分"是产品主张 | `review-rubric.ts:71-83` |
| `_run` | 留 | 写作工程层 | 幂等键 + 版本钉死 + 会话校验 + 孤儿收敛。`ctx.jobs` 不耐久（契约 H35），给不了 | `session-tasks.ts:13,153,49` |
| `_version` | **待验证**（v1 判「砍」，已撤回） | — | 见 3.2.1 | — |
| `_create` | **待验证** | — | 见 3.2.2 | — |
| `_get` | **待验证** | — | 见 3.2.2 | — |
| `_list` | **待验证** | — | 见 3.2.2 | — |
| `_update` | **待验证** | — | 见 3.2.2 | — |
| `_file` | **留**（v1 判「砍（保留 merge_bib）」，已撤回） | 写作工程层 | 见 3.2.3 | — |
| `_figure_objects` | **留**（v1 判「砍」，**对象搞错**） | 写作工程层 | 见 3.2.4 | — |

### 3.2.1 `_version` 为什么不能判「砍」（评审指定的反例，已核）

**反例**：只改 `draft/main.tex`，不改 `draft/manuscript.json`。

| 步骤 | A 的替代路径（`werden_object_freeze`） | B 的 `_version` |
|---|---|---|
| 外部改 `main.tex` | A 的 `inputStamp` 只哈希 `draft/manuscript.json`（`objects.ts:61,64`）→ **发现不了** | `freezeVersion` 先 `reconcileExternalDraft`（`service.ts:440`）比对目录级摘要 → **发现** |
| 冻结前对账 | 无 | `ensureManuscriptState` + `reconcileExternalDraft`（`:439-440`） |
| 冻结后记摘要 | 无（`saveVersion` 只 `cpSync`） | `snapshotProjectTree` → `reconcileDigest`（`:442-443`） |
| 冻结/回滚需人工确认 | ✅ `DEFAULT_APPROVAL_TOOLS` 含 7 个（3.1.2） | ❌ B 的 `overrides: {}` |
| 回滚保护权威字段 | ✅ `werden_object_rollback` 调 `checkDocumentChange`（`object-tools.ts:139-140`） | ❌ B 直接 `ws.objects.rollback`（`service.ts:451`），**无权威字段保护** |

**结论**：A 的通用冻结**不能**替代 `_version`。两者互补——A 强在权限与权威字段保护，B 强在目录漂移侦测。裁决：**保留 `_version`，把 B 的对账能力（`reconcileExternalDraft` + 目录摘要）下沉到 A 的 `saveVersion`，同时保留 A 的确认门禁与权威字段保护。**

#### 3.2.1.1 第五关反例：B 的冻结日志不带 `body` / `inputs`（R3 S1，已核）

v2 只说「B 的 `Shell` 无 `inputs` / `versionBodies` / `versionInputs`」，**没说后果**。逐行对比两条 `recoverFreeze`：

| | A（`objects.ts:209-215`） | B（`objects.ts:1033-`） |
|---|---|---|
| 日志内容 | `{stage, version, revision, provenance, **body**, **inputs**}` | `{stage, version, revision, provenance, op?, targetVersion?}` |
| 恢复时写 `s.body` | `const derived = snapshotBody(dest, s.kind)`；`s.body = derived ?? pending.body ?? s.body` | **不写**——`s.body` 保持冻结前的值 |
| 恢复时写 `s.inputs` | `s.inputs = pending.inputs ?? s.inputs ?? {}` | **不写** |
| 写 `versionBodies` | `if (!derived) s.versionBodies = {...s.versionBodies, [pending.version]: s.body}` | **无此字段** |

**先排除两个假结论**：

1. **「回滚后 `body` 变空对象」不成立**。A 的 `recoverRollback` 先执行 `s.body = s.versionBodies?.[j.targetVersion] ?? {}`（`objects.ts:227`），**但紧接着调 `this.freeze(dir, s, draft)`，而 `freeze` → `recoverFreeze` 会算 `derived = snapshotBody(dest, s.kind)` 并执行 `s.body = derived ?? pending.body ?? s.body`**——回滚后的新版本目录里就有 `draft/<kind>.json`，所以 `derived` 有值，**`s.body` 被磁盘内容覆盖**。**R2 S2 补充：`versionBodies` 对 manuscript 恒为空**（`:213` 是 `if(!derived)` 才写，manuscript 的 `derived` 恒有值），所以表 2.3「`versionBodies` 存进 shell」对稿件是死代码——A 的版本内容留存**完全依赖 `cpSync` 目录快照**。
2. **「`inputs` 置空 → 每条入边判成 `untracked` 且无法自愈」也不成立**（**R2 E4 推翻我 v4 写的结论，已复核**）。`directStale`（`objects.ts:69-74`）在 `shell.inputs[edgeId]` 缺失时**回落到 `edge.stamp`**：
   ```ts
   const observed = shell.inputs?.[edge.edgeId]
   const old = observed?.objectId === edge.objectId ? observed : edge.stamp
   return !old ? 'untracked' : ...
   ```
   `edge.stamp` 来自 `incomingObjectEdges`（`facts.ts:597`）读的 `doc.sourceStamp`，由 `upsertObjectEdge` 每次建边时写入（`index.ts:353-355`）。**所以 `s.inputs = {}` 的实际后果是陈旧判定从「无变化」退化为 `version_changed` / `content_changed`（`edge.stamp` 里的 `revision`/`docHash` 已过时），不是 `untracked`。** `untracked` 只在 `sourceStamp` 也不存在时成立——即 legacy 画布边（`facts.ts:582-593` 的 `upsertEdge` 不写 stamp），或 `upsertObjectEdge` 时 `fromObjectId` 非 active（`index.ts:354` 的 `isObjectActive` 守卫）。
   **「无法自愈」也是错的**：`writePayload` 写规范结构化文档时会重算 `inputs`（`:182-186` → `inputs = this.inputStamps(id)` → `:203` `s.inputs = j.inputs ?? {}`）。**但自愈只对 `writeStructuredDoc` 成立**——写 `draft/` 下的其他文件（`main.tex` 等）不重算。

**真缺陷（修正后）**：`recoverRollback` 的 `s.inputs = s.versionInputs?.[j.targetVersion] ?? {}`（`objects.ts:226`）走到兜底时：

- **不导致 `untracked`，但导致陈旧判定退化**：`edge.stamp` 兜底使「上游没变」被误报为 `content_changed`（因为 stamp 是建边那一刻的旧值）。**这是误报方向——上游确实没变，稿件却被标成陈旧。**
- **回滚后第一次 `writeStructuredDoc` 才自愈**；只写 `main.tex` 不自愈
- `s.inputs` 的正常来源是 `writePayload`：只有写 `draft/<kind>.json` 时才 `inputs = this.inputStamps(id)`（`objects.ts:182-186`），其余写入 `inputs` 为 `undefined` → `recoverDraft` 里 `s.inputs = j.inputs ?? {}`（`:203`）**同样静默置空**
- `versionInputs` 在 `recoverFreeze` 里**无条件**写（`:214`），而 `recoverRollback` 触发的 `freeze` 传入的 `pending.inputs` 就是 `s.inputs` 本身——即「回滚前已经置空的值」被原样存档

**裁决**：D13 升级——① B 的冻结日志要补 `body` / `inputs`（否则 B 路径创建的版本在 A 的恢复逻辑里必然走 `?? {}`）；② **A 侧要给 `recoverRollback` 的 `?? {}` 加兜底或报错，不能静默置空**（后果是误报 `content_changed`，不是 `untracked`）；③ 先写崩溃恢复测试覆盖「回滚到 `versionInputs` 缺失的版本」这条路径。

### 3.2.2 `_create` / `_get` / `_list` / `_update` —— 4 个都要重判

v1 说「A 的通用对象工具已覆盖」。逐关核：

| 关 | `_create` | `_get` | `_list` | `_update` |
|---|---|---|---|---|
| ① 接手工具存在 | ✅ `werden_object_create` | ✅ `werden_object_inspect` | ✅ `werden_object_list` | ✅ `werden_object_write_file` |
| ② 语义等价 | ⚠️ B 会初始化 `main.tex` + `references.bib` + state（`service.ts:112-135`）；A 需模型自己传 `initialDoc` + `initialPrimaryText` | ❌ B 的 `_get` **自动对账外部改动**、返回 `checks` / `proposals` / `reviewSummary` / `basis` / `contentDigest`；A 的 `inspect` 无这些 | ⚠️ B 返回 `rev` + `draftRevision` 双锁号与核验摘要；A 返回 `draftRevision` + `currentVersion` | ❌ B 的 `patch` 是**字段级增量**（`applyBodyPatch`）；A 的 `write_file` 是**整份覆盖**。B 还支持 `syncFigures` / `syncEdges` 副作用（`service.ts:193-198`） |
| ③ 权限等价 | ✅ | ❌ **见 3.2.2.1** | ❌ **同左** | ⚠️ A 的 `write_file` 走 `checkDocumentChange` 权威字段拦截；B 的 `updateBodyWithCas` 无此拦截 |
| ④ 失败行为等价 | ✅ | ✅ | ✅ | ⚠️ 整份覆盖 vs 增量，并发下丢失更新的面不同 |
| ⑤ 原子性等价 | — | — | — | ⚠️ B 走 `applyProjectFilesInLock`（`objects.ts:726`）多文件原子；A 单文件 |
| ⑥ 注入面等价 | — | ❌ **被误判为只读** | ❌ **同左** | — |

#### 3.2.2.1 `_get` 与 `_list` 有条件写入，却被判为只读（R3 O2；Node 仅复验名称匹配）

A 的 `isReadOnlyTool`（`decorate.ts:90-100`）判定哪些工具算「纯读/查询」，其中一行是名字级正则（`:86`）：

```ts
const werdenReadToolRe = /^werden_(?:.*_(?:search|search_external|read|detail|list|get|status|catalog|audit|inspect|compare|lookup)|read_assignment|list_topic_sessions|knowledge_threads|text_recall|manuscript_check_evidence_map)$/
```

用 node 实测（**注意：不能用 `grep -E`，POSIX ERE 不支持 `(?:...)`，会得到假阴性**）：

```
READONLY  werden_manuscript_get          ← 误判
READONLY  werden_manuscript_list         ← 误判
READONLY  werden_manuscript_check_evidence_map
write     werden_manuscript_version
write     werden_manuscript_file / _update / _create / _run / _compile / _import
write     werden_manuscript_record / _propose_edit / _resolve_edit / _figure_objects
```

**`_get` 与 `_list` 匹配 `_(?:...|get|list)`，被判为只读。但它们都调写操作**（B `service.ts:153-154`）：

```ts
await this.ws.ensureManuscriptState(manuscriptId)      // 建表行
await this.ws.objects.reconcileExternalDraft(manuscriptId)  // → draftRevision++ 并写盘
```

`reconcileDraftInLock`（B `objects.ts:544-551`）在摘要不一致时执行 `shell.draftRevision++` → `this.publish(dir, shell)` → `this.facts.manuscripts!.reconcileDigest(id, snap.contentDigest, { bumpRev: true })`。`listManuscripts`（`service.ts:101-113`）对每个稿件调 `getManuscript`，**所以 `_list` 也是写路径**。

**先厘清这个判定在什么条件下才生效**——`isReadOnlyTool` 只在 `policy === 'restrict'` 时被查（`decorate.ts:236,329`）：

```ts
if(policy==='allow' || policy==='ask' && asked.delete(call) || policy==='restrict' && isReadOnlyTool(call.name)) return
```

`restrict`（只读）来自 Preset 的 `overrides`（按工具名或按 domain / MCP server 设定）或 `spec.permissions.default`。**所以「不需要审批」这个说法不准确**——在 `allow` / `ask` 策略下这个判定根本不参与；它只在某个 Preset 被设为「只读」时决定放不放行。

**风险成立的条件（A5）**：手稿工具已注入、角色允许且最终策略为 `restrict` 时，名称检查会放行查询；不能推断默认 referee 已有这些工具。首次初始化可能写入；已有状态时，活跃且未归档的对象只有在检测到外部草稿摘要变化后才走上述对账写入，持旧 `expectedDraftRevision` 的写入者可能遇到 `VERSION_CONFLICT`。摘要相同不会触发这次递增；有漂移但对象已归档或非 active 时抛 `OBJECT_ARCHIVED`。`allow` / `ask` 下仍可能有写副作用，但原因不是只读正则。

**待验收**：分别覆盖未注入、角色拒绝、已授权 `restrict`；对 `_get` 和多稿件 `_list` 分别比较首次读取、摘要相同、摘要变化和已归档时的文件、状态行与两个修订号。纯读路径不得写入。

**裁决**：这两个工具不能直接注册进 A。必须先决定——要么把对账从 `_get`/`_list` 里摘出去（改成独立的显式写工具），要么让它们走 `ask`。**不能保留「只读工具名 + 写副作用」的组合。**

#### 3.2.2.2 `_list` 丢 `upstreamStale`（R3 S2，已核）

B 的 `listManuscripts` 逐个调 `getManuscript`，而 `buildManuscriptDto` 返回的 `ManuscriptDto` 里**没有** `upstreamStale` 字段——B 全仓搜 `upstreamStale` / `computeUpstreamStale` **零命中**。A 的 `computeUpstreamStale`（`objects.ts:75-105`）是 BFS 上游陈旧传播（depth 1–3，按 `edgeId + upstreamObjectId` 去重）。

**后果**：B 的 `_list` 列表页看不出「这个稿件依赖的上游已变」，A 的画布能看出。移植后若用 B 的 `_list` 覆盖 A 的 `werden_object_list`，**画布上的陈旧标记会消失**。

**裁决**：`_list` 保留 B 的 `rev` / `draftRevision` 双锁号与核验摘要，但**必须叠加 A 的 `computeUpstreamStale`**。

### 3.2.3 `_file` 为什么不能判「砍（保留 merge_bib）」

v1 说「read/write/delete/list 宿主 `tool-fs` 已覆盖」。**`delete` 那一半是错的**：

- A 的 8 个通用对象工具里**没有任何删除草稿文件的工具**（已核：`object-tools.ts` 全文无 `delete`；`object-tools-policy.ts:16` 的注释明确写「A generic revision may preserve, but never issue, replace or **delete** an authoritative decision」）
- 宿主 `tool-fs` 的 `write: true, edit: true`（`cordis.patch.yml:396`）能删文件，但 A 的 `managedGuard`（`decorate.ts:114`）只拦 `object.json` / `versions/` / `draft/<kind>.json`——**`draft/` 下的普通文件（如 `main.tex`、`figures/x.png`）宿主工具可以随意改删，不走对象修订号、不留 provenance**
- B 的 `mutateFiles` 强制 `expectedDraftRevision`（`service.ts:226-228`），且支持**多文件原子批处理**（`writeProjectFiles` 走 `applyProjectFilesInLock`，B `objects.ts:691-735`）；A 的 `werden_object_write_file` 一次只写一个文件，**没有原子批处理**

**裁决**：**`_file` 整体留**。`merge_bib` 只是它的一个 op。真正的价值是：① `delete` 能力；② 多文件原子批处理；③ 修订号强校验。

#### 3.2.3.1 `managedGuard` 两条正则不等价（R3 O3，已核）

v2 只说「A 的 `managedGuard` 只拦三个路径」，**没做对照**：

| | A（`decorate.ts:114`） | B（`decorate.ts:26`） |
|---|---|---|
| 正则 | `\.werden(?:\/\|\\b)\|(?:^\|[\/"\s])objects\/[^/"\s]+\/(?:object\.json\|versions(?:\/\|\b)\|draft\/(?:idea\|experiment\|dataset\|survey\|figure\|manuscript)\.json)` | `\.werden(?:\/\|\\b)\|(?:^\|[\/"\s])objects\/[^/"\s]+\/(?:object\.json\|versions(?:\/\|\b)\|builds(?:\/\|\b)\|\.project-write\.json)` |
| 拦 `draft/<kind>.json` | ✅ 6 个 kind 逐个枚举 | ❌ **不拦** |
| 拦 `builds/` | ❌ 不拦（A 无 builds 目录） | ✅ |
| 拦 `.project-write.json` | ❌ | ✅ |

**两侧各漏一半**。B 的 `builds/` 是编译产物目录（`objects.ts:446-448, 1200-1204`，且计入「对象非空」判定）；A 的 `draft/<kind>.json` 是结构化文档权威文件。

**冻结限额相同，扫描与冻结规则不同**：A 的 `objectFiles(..., true)`（`object-paths.ts:45-59`）与 B 的 `checkTree`（`objects.ts:143-161,1084,1123`）都限制 5000 个条目和 512 MiB，都拒绝符号链接（`OBJECT_LINK`）。B 的摘要扫描却会跳过并列出符号链接（`:631-633`），所以能算摘要不等于能冻结。A 快照还拒绝 `nlink !== 1` 的文件及非法路径，B 的 `checkTree` 没有同等检查，不能直接替换。

### 3.2.4 `_figure_objects` —— v1 完全搞错了对象

v1 写「砍，`werden_figure_list` 已有」。**这两个工具查的根本不是同一个库**（已核）：

| | `werden_figure_list`（A `figure-tools.ts:180-257`） | `werden_manuscript_figure_objects`（B `tools-core.ts:161-201`） |
|---|---|---|
| 数据源 | `ws.materialGallery.list()` —— **共享图表素材库**（从论文 PDF 里抽出来的图） | `ws.topicObjectSnapshot()` 过滤 `kind === 'figure'` —— **本课题自产的 figure 对象** |
| 返回 | `materialId` / `anchorId` / `paperId` / `caption` / `figureTaxonomy` | `objectId` / `currentVersion` / `versions` / `assets` / `draftFiles` / `preflightPass` / `address` |
| 用途 | 找参考文献里的图当范本 | 找自己画的图配进论文 |

**A 侧确实有等价物，但不是 `werden_figure_list`**：`werden_object_list` 传 `kind: 'figure'` 能列出 figure 对象（`object-tools.ts:51-68`）。但它**不返回 `preflightPass`**——A 的 figure 对象 schema 里是 `qualityAudit.preflight.status`（`object-docs/figure.ts:43-52`，`values('pass','warning','fail')`），而 B 读的是 `body.preflightPass`（布尔，`tools-core.ts:195`）。**字段名与类型都对不上**（三态 vs 二态）。

**裁决**：**留**，但改读 A 的 `qualityAudit.preflight.status`，并把 B 的二态布尔升级为三态。

### 3.3 4 个跨分支重名召回工具

**v1 说「B 重复定义了 `main` 已有的同名工具，必须删一份」——这个判断对，但描述不准。** 实际结构（已核）：

- B 的 `packages/core/agents/src/shared-recall-tools.ts`（440 行）定义 4 个工具：`werden_text_recall`（`:46`）/ `werden_text_provenance`（`:166`）/ `werden_figure_list`（`:299`）/ `werden_experiment_list`（`:379`）
- B 的 `literature/core` **不再自己定义**，而是 `...sharedRecallTools(ctx, {...}).filter(tool => tool.name === '...')`（`text-tools.ts:122-124`、`figure-tools.ts:107-109`、`experiment-tools.ts:157-159`）
- A 的 `literature/core` 则是**各自独立定义**（`text-tools.ts:132,192`、`figure-tools.ts:180`、`experiment-tools.ts:155`），A **没有** `shared-recall-tools.ts`

**所以不是「运行时重复注册」，而是「B 重构了 A 的散落定义」。** 合并方向应是采纳 B 的重构（收敛到一处），不是「删 B 份」。

**B 的独有价值（v1 已识别，保留）**：`main` 的 `text-library.ts` 搜 `venue` **0 命中**；B 从 OpenAlex / Crossref / PubMed / DBLP 采集 `venue` / `issn`（`sources.ts:40-95`），做 venue 加权召回 + `venueMatchedCount` 输出 + `degraded: 'VENUE_PAPERS_UNANNOTATED'` 显式降级。

#### 3.3.1 A 侧有两个同名不同义的 `boundTopic`（R3 E5，已核）

v2 说「A 用 `sharedReadTopic`，B 用 `boundTopic`，机制不同」——**A 侧其实两个都有，语义相反**：

| | `sharedReadTopic`（`literature/core/src/shared-reads.ts:6-14`） | `boundTopic`（`literature/core/src/text-tools.ts:44-51`，**局部函数**） |
|---|---|---|
| 允许谁 | `base === 'werden-literature' \|\| sharedReaders.has(base)` —— **1 + 6 个 Preset** | `b?.presetId !== 'werden-literature'` 即抛错 —— **只有 1 个** |
| 课题来源 | `binding.topicId` | `ws.topicOfSession(b.sessionId).id` |
| 归档/待定态 | 显式排除 `archived` / `pending` | 不排除 |
| 谁在用 | `werden_text_recall`（`text-tools.ts:161`） | `werden_text_curate`（`:94`）、`werden_text_provenance`（`:239`） |

**后果**：`werden_text_recall` 对 6 个 Preset 开放，`werden_text_provenance` 对 6 个 Preset **关闭**——而 B 的 `werden_text_provenance` 恰恰是被 `werden-manuscript` 用来写入稿件对象的那个（见 3.3.2）。**A 侧这两个工具的授权面本来就不一致**，不是移植引入的。

#### 3.3.2 `werden_text_provenance` 长出了一条写路径（R3 E6，已核）

B 的 `werden_text_provenance`（`shared-recall-tools.ts:166-`）比 A 多 3 个入参：`manuscriptId`（`:172`）/ `sectionPath`（`:173`）/ `venue`（`:177`）。带 `manuscriptId` 时的执行路径（`:240-288`）：

```ts
const manuscriptId = args.manuscriptId?.trim() || ''
if (manuscriptId) {
  scope = await ws.getActiveObjectScope(manuscriptId, topicId)
  if (!scope) throw new HarnessError(`未找到论文手稿：${manuscriptId}`, 'MANUSCRIPT_NOT_FOUND', { cause: error })
}
...
const saved = targetDraftId
  ? await ws.saveUnifiedDraft({ draftId: targetDraftId, topicId, sectionPath: ..., content: args.draftText, sentenceProvenance: analysis.sentences })
  : null
```

**一个名字叫 `provenance` 的召回工具，在传 `manuscriptId` 时会往稿件对象里写草稿。** 且：

- **不兼容**：`textEntrySchema` 在 `additionalProperties: false` 下新增了 `venue` 字段（`shared-recall-helpers.ts:18,38,60,71`；`shared-recall-tools.ts:62,184,188,201,316,395`）——旧调用方传 `venue` 会直接被 schema 拒绝
- **失败码新增** `MANUSCRIPT_NOT_FOUND`
- **依赖 A 侧不存在的 `ws.saveUnifiedDraft` 稿件写路径**

**裁决**：`werden_text_provenance` **不能按「召回工具」归类**。要么拆成「只读溯源」+「写入溯源」两个工具，要么明确它需要写权限并纳入审批。**v2 把它算进「4 个召回工具」是分类错误。**

#### 3.3.3 `TextRecallQuery` 与三项 workspace 能力缺失（R3 S4，已核）

| 能力 | A 现状 |
|---|---|
| `recallTextMaterials` | ❌ **A 侧无此自由函数**（A 全仓 `packages/core` / `packages/literature` 的 `src/` 0 命中）。A 的等价能力是 `SqlTextLibraryStore.recall(query)` / `listForRetrieval(query)`（`core/workspace/src/text-library.ts:426,434`）——**方法 vs 自由函数**。`packages/client/workbench/src/client/research-source.ts:622` 那个 `recallTextMaterials` 是**客户端 HTTP 包装**（打 `GET text-materials/recall`），与 B 从 `@werden-science/dsh-workspace` import 的那个（`shared-recall-tools.ts:12,156`）**不是同一个东西**，不能算「已存在」 |
| `analyzeDraftProvenance` | ✅ 存在于 `packages/literature/core/src/text-curator.ts:505`，A 的 `text-tools.ts:12,240` 在用 |
| `entryMatchesVenue` | ❌ A 全仓 0 命中。B 侧定义在 `core/workspace/src/text-recall.ts:116`（A **没有** `text-recall.ts`，只有 `text-library.ts`），`shared-recall-tools.ts:135` 在用 |

**所以 S4 的准确表述是**：B 的召回层依赖 `entryMatchesVenue`（A 无，且 A 缺 `text-recall.ts` 整个文件）+ `recallTextMaterials` 自由函数（A 只有同名方法的 `SqlTextLibraryStore.recall`，签名与语义不同）。**`analyzeDraftProvenance` 已有，不缺。**

**`TextRecallQuery` 差 3 个字段**（已核，A `contracts/src/materials.ts:408-419` vs B `:373-386`）：B 多 `venue` / `preferredPaperIds` / `allTopics`。A 的 `listForRetrieval` 不认这 3 个（`text-library.ts:434-` 只处理 `paperId` / `topicId` / `sectionTag` / `intentTag` / `provenanceStatus` / `topicTag(s)` / `query` / `limit`）。

#### 3.3.4 白名单机制对照（v2 已有，v4 补 R3 E3 的关键纠正）

**R3 E3 纠正了 v2 的 D11 前提**：v2 说「合并时取两者的并集」。**这个说法掩盖了一个事实——A 侧有 B 完全没有的注入机制**：

| | A | B |
|---|---|---|
| 共享读工具注册 | `registerSharedReadTools(tools)`（`orchestrator.ts:120`）——**把工具注册进 `sharedReads` 表，由 `domainFor` 统一注入** | ❌ 无此函数（0 命中） |
| 共享读白名单 | `sharedReadNames`（`role-tools.ts:4-10`）**7 个** + `sharedReaders` **6 个** | `sharedRecallTools(ctx, {allowedBases})` 参数传入，`LITERATURE_SHARED_BASES` **2 个** |
| 内置 Preset | `BUILTIN_PRESET_IDS` **13 个**（9 主 + `BUILTIN_SUBAGENT_PRESET_IDS` 4 个：`werden-math-explorer` / `werden-math-referee` / `werden-ideation-referee` / `werden-audit-referee`，`contracts/src/index.ts:16-21,35-39`） | **8 个**（`contracts/src/index.ts:12-15`），**无 `BUILTIN_SUBAGENT_PRESET_IDS`** |

**B 侧根本没有子智能体预设。** 所以 D11 不是「两个白名单取并集」，是「**在 A 的 13 预设 + `registerSharedReadTools` 机制上重建召回注入，B 的 `allowedBases` 只是其中 2 个 Preset 的取值**」。若直接采纳 B 的参数化，会把 4 个 Preset 的召回权限收掉，且 B 的实现无法表达 referee 角色。

#### 3.3.5 `rolePermitsTool` 的三条 referee 收窄路径（R3 O4，已核）

`role-tools.ts:22-31`：

```ts
export function rolePermitsTool(spec, name): boolean {
  const signer = reviewSubmitters.get(name)
  if (signer) return spec.kind === 'builtin' && spec.id === signer           // ① 签字工具锁死签署人
  const reviewRole = (id) => id === 'werden-ideation-referee' || id === 'werden-audit-referee'
  if (reviewRole(spec.id) || reviewRole(spec.baseBuiltinId)) return reviewReads.has(name)   // ② 审稿角色只读
  if (spec.id === 'werden-math-referee' || spec.baseBuiltinId === 'werden-math-referee') {
    if (name.startsWith('werden_object_')) return reviewReads.has(name)       // ③ 数学审稿只收窄 object_*
  }
  return true
}
```

`reviewReads`（`:12-20`）= `sharedReadNames` 7 个 + `werden_object_list/inspect/read_file` + `werden_read_assignment` / `werden_report_to_supervisor` / **`werden_manuscript_check_evidence_map`** + knowledge 三件套 + 宿主 `read`/`glob`/`grep`/`skill` 等。

**注意 ③ 只收窄 `werden_object_*` 前缀**：`werden-math-referee` 仍可调所有非 `object_` 工具。**B 的 14 个工具全部是 `werden_manuscript_*` 前缀，不在 ③ 的收窄范围内**——移植后 `werden-math-referee` 会拿到全部 14 个写工具。

#### 3.3.6 「静默绕过」不准确（R3 S3，已核）

v2 的 D12 写「A 的治理边界被静默绕过」。**「静默」是错的**：`rolePermitsTool`（`decorate.ts:125`）与 `revisionPolicy` 的名单级门禁（`decorate.ts:148`）对 `registerSpecialistDomain` 注入的工具**照样生效**，只有 `objectTools()` 内部的 `readonly` 收窄（3.1.3）与 `checkDocumentChange` 不生效。

**准确表述**：`registerSpecialistDomain` 绕过的是**对象工具层内部的**权威字段保护与 referee 只读收窄，**不绕过**角色白名单与审批名单。

### 3.4 跨分支重名工具全量核查

两条分支工具名去重后交集 33 个。逐个查定义位置：

- **4 个**是召回工具（见 3.3）—— **B 是重构不是重复**，合并方向是采纳 B 的收敛。**但其中 `werden_text_provenance` 已不是纯召回工具（3.3.2）**
- **1 个** `werden_evidence_audit` 两边都在 `literature/core/src/research-tools.ts` —— 同一份，非冲突
- **其余 28 个**（`werden_paper_*` / `werden_plot_*` / `werden_tavotto_*` / `werden_dispatch_session` 等）两边都在同一路径 —— B 分支从 A 分叉时继承，非重复定义

#### 3.4.1 运行时注入顺序决定谁胜出（R3 O6，已核）

A 的 `domainFor`（`orchestrator.ts:69-93`）用 `seenTools` 去重：

```ts
for (const domain of domains) {
  for (const tool of domain.tools) {
    if (!rolePermitsTool(spec, tool.name)) continue
    ...
    if (seenTools.has(tool.name)) continue      // ← 同名工具第二个被静默丢弃
    seenTools.add(tool.name)
    tools.push(tool)
  }
}
if (sharedReaders.has(base)) {
  for (const [name, tool] of this.sharedReads) {
    if (!seenTools.has(name)) tools.push(tool)  // ← sharedReads 只填空位
    ...
  }
}
```

**两个后果**：
1. **同名工具谁先注册谁胜出**，后注册的静默丢弃——`cordis.patch.yml` 的 `plugins` 数组顺序决定行为，**没有冲突告警**
2. **`sharedReads` 只填空位**：若某个 domain 已注册了同名工具，`sharedReads` 的版本被丢弃。**当前 4 个召回工具名与 B 的 14 个无交集，无碰撞**（已核），但移植后每新增一个工具都必须重查

### 3.5 通用对象工具（A 已有，不新增）

`werden_object_list` / `inspect` / `read_file` / `create` / `write_file` / `link` / `freeze` / `rollback` —— 8 个。**但按 3.2.1–3.2.4 与六关判据，它们不能替代 B 的 6 个工具**（`_version` / `_get` / `_update` / `_file` / `_figure_objects` 留，`_create` / `_list` 需补齐后覆盖，且 `_list` 要叠加 `computeUpstreamStale`、`_get`/`_list` 要先解决只读误判）。

### 3.6 工具计数（v2 修正，评审指出 v1 口径含混）

v1 写「22+4 工具」，口径不清。按去重后的实际归属重数：

| 分类 | 数量 | 工具 |
|---|---:|---|
| A 治理工具 | 4 | `sync_storyboard` / `check_evidence_map` / `resolve_meaning_diffs` / `rebuttal_spawn` |
| B 专属工具 | 14 | 见 3.2 |
| 跨分支重名召回 | 4 | `text_recall` / `text_provenance` / `figure_list` / `experiment_list`（**其中 `text_provenance` 含写路径，见 3.3.2**） |
| A 通用对象工具 | 8 | 见 3.5 |
| **合计（去重）** | **30** | — |

**v1 的「22+4」无法复现**：4 + 14 + 4 = 22 是把 8 个通用对象工具排除在外的口径，但 22 里又已含 4 个召回工具，再写「+4」就是重复计数。

### 3.7 R3 补充的两关 · 落地前必须回答（R3 O1 / O5 / O8 / O9）

| # | 问题 | 证据 | 归属决策点 |
|---|---|---|---|
| **O1** | **原子性与崩溃恢复等价**：B 的 `applyProjectFilesInLock`（`objects.ts:726`）与 `.project-write.json` 意图日志（写入 `:810`，恢复 `:914`），**A 侧无对应**——A 的 `werden_object_write_file` 走 `.write.json`（`objects.ts:191`），是单文件、无原子批处理。**两侧日志集合不同**：A 有 `.write.json` / `.freeze.json` / `.rollback.json` 三类；B 有 `.write.json` / `.project-write.json` / `.freeze.json` / `.rollback.json` 四类（`objects.ts:201`）。**R3 说「A 的三段恢复 B 只有后两段」不准确**——B 同样有 `recoverDraft`（`:862`）/ `recoverFreeze`（`:1033`）/ `recoverRollback`（`:1141`），`state()` 按同序调用（`:353-356`）。**真差异是 B 多了 `.project-write.json` 这一类，移植后要合并成一套日志语义** | 3.2.1.1、3.2.3.1 | D13 |
| **O5** | **B 的冻结/回滚不传 provenance**（R3 的表述需修正）：A 的 `werden_object_freeze` 调 `store.saveVersion(id, rev, provenance(b, exec))`（`object-tools.ts:133`），`werden_object_create` / `write_file` 同样传（`:95,110`）；**B 的 `freezeVersion` / `rollbackVersion` 不传本回合来源**（`service.ts:437-455`）。`saveVersion` 回退到 `s.provenance`，可能继承旧来源；`rollback(id, n, revision)` 没有来源参数，内部调用 `freeze` 时传 `undefined`。仅当 `pending.provenance` 存在时才写版本来源（B `objects.ts:1055-1057,1116,1120,1170`）。**且 `turnProvenance` 不是 A 独有**：B 的 `literature/core/src/research-tools.ts:48` 有同样的 `TURN_PROVENANCE_UNAVAILABLE` 硬失败（`research.spec.ts:84` 有对应用例）。**所以真差异是「B 的稿件冻结路径不产 provenance」，不是「B 没有这道门」** | A `object-tools.ts:95,110,133` vs B `service.ts:437-455` | 新增 D20 |
| **O8** | **`checkDocumentChange` 会校验目标版本的 schema**：`protectedState(kind, before/after)` 对 manuscript 投影 `audit` / `decisions` / `spawned`（`object-tools-policy.ts:40-43`）。**R3 说的「`null` vs 有值 → 死锁」不成立**——`fields(undefined)` 返回 `{}`，投影恒为 `{audit: null, decisions: [], spawned: []}`，不会变 `null`；且代码注释明确写「Apply the same projection to both sides of rollback, including versions without a document」，**跨权威决策回滚被拒是有意设计，不是死锁**。**但真问题在另一处**：`checkDocumentChange` 末尾对 `after`（= 回滚目标版本）跑 `validateObjectDocument`（`:50-53`），而 A 的 `obj()` 编解码器**硬拒未知键**（`schema.ts:49-51`）——**目标版本若写于另一个 schema 修订（D7 加/减字段），回滚直接抛错** | `object-tools.ts:139-140` | D7、D13 |
| **O9** | **失败码不一致**：B 用 `MANUSCRIPT_NOT_FOUND`（`shared-recall-tools.ts:248,253`）+ `getActiveObjectScope`（B `index.ts:314`）；A 的 `getActiveObjectScope`（`index.ts:302`）存在但 A 全仓 `manuscriptBinding` / `manuscript_*` 表 **0 命中**——A 没有稿件状态表，`getActiveObjectScope` 的稿件分支无实现 | `core/workspace/src/index.ts` | D6 |

---

## 4. 待决决策点

| # | 决策点 | 影响 | 若不决 |
|---|---|---|---|
| **D1** | 三方盲审量表（`t7-rubric-v1`）留不留 | `review-rubric.ts` 619 行 + `manuscript_reports` 表 + `_record` 工具 + `t7-rubric-v1` 契约 | 表 2.1 第 7 行、表 3.2 `_record` 无法定稿 |
| **D2** | `verify` 阶段"同一行内必须有证据锚点"是否放宽 | `checks.ts:114-281`；可能大量误报（"如图 2 所示，准确率提升 3.2%" 跨行即漏检） | 检查链搬过来后可能不可用 |
| **D3** | 期刊限额数据要不要补（**v3 修正前提**） | **v1/v2 的「11 本种子刊限额多为 `null/unverified`」是事实错误**（E10）：B 有两套互不相干的种子——`JOURNAL_TIER_SEEDS`（`journal.ts:23`）11 条**根本没有限额字段**（`journal.ts` 里 `limits`/`requirements` **0 命中**）；`PAPER_VENUES`（`venue.ts:15`）类型是 `Record<'kbs', VenueProfileDto>`，**只有 1 本**（KBS），它的 3 条 limits 全 `max: null, confidence: 'unverified'`（`:54-56`），5 条 requirements 全 `unverified`（`:58-64`）。**真实情况：限额模型只有 1 本刊有数据，且全部未核实** | `venue.ts` 搬过来是摆设；`verified` 校验空转 |
| **D4** | ~~两组互不包含的枚举怎么统一~~ **v3 降级：不是阻塞项** | **v1/v2 的前提三重错误**（E3/E4/E5）：① `drafting` 在两组阶段枚举里**逐字相同**，「互不包含」被直接推翻；② `survey_paper` ≠ `survey`，**字符串不等，不是「重名」**；③ 两侧文类枚举**都没有任何代码消费者**，「含义不同」在源码里找不到依据。**更关键：B 的 `PAPER_STAGES` 是死常量**——在 B 的 `writing/`、`core/workspace/`、`core/bridge/` 搜 `PAPER_STAGES`/`PaperStageId` **零命中**，且 B 的 `ManuscriptBodyV1` **根本没有 `stage` 字段**。拿一个死常量去和 A 的字段做「统一」，是把不存在的冲突写成了阻塞项 | 仅剩「A 的 `stage` 要不要保留」，不阻塞 schema |
| **D5** | **B 的 workspace 工程层移植到什么程度**（v5 修正：不是「6 个 API」） | 表 2.6。**v2–v4 写「980 行、6 个 API、2 个钩子」偏低**（R2 O1/E2，已核）：公开面实际是 **16 个方法 + 1 个模块级导出（`safeProjectPath`）+ 1 个构造参数（`hooks`）+ 1 个端口字段（`manuscripts`）**；`scanProjectFiles` 是 `private` 实现细节不是 API；`ensureManuscriptState` 在 `WerdenWorkspaceService` 上不在 `ObjectStore` 上。**`runInObjectLock` / `writeProjectFilesInLock` / `reconcileDraftInLock` 是结构性依赖**——B 的 `runInSyncedLock`（`service-ops.ts:44-65`）是三段式，不移植则 `mutateFiles` / `proposeEditOp` / `resolveProposalsOp` / `syncFiguresOp` / `applyImport` / `saveWritingDraft` **6 条路径全部无法落地**。**另：`ObjectFactsPort` 要取并集**（12 项 + `manuscripts`），且 B 的 `manuscripts` 是**可选字段**——缺失时 `reconcileDraftInLock` **静默跳过** `draftRevision++` 与摘要对账（表 2.6）。**还必须先决路径规则不兼容**（R2 O3）：A 的 `safeRelPath` 段字符集 `/^[\w-][\w.-]{0,127}$/`（`\w` 不含中文与空格）+ `maxDepth = 4`；B 的 `safeProjectPath` 无深度限制——**B 写出的 `sections/引言.tex` 或 5 层深路径在 A 的 `saveVersion` 下抛 `INVALID_NAME`** | 无法估算工作量；表 2 与表 3 的「留」结论全部悬空；B 的合法工程在 A 上冻结失败 |
| **D6** | **`manuscript_state` 的 `body_json` 到底砍不砍**（**最高优先级**） | 表 2.2。裁决前置条件是 2.2 列的 5 条迁移验收；跑通前不得删列。**§0.1 已证明两者不是同一份数据的两个副本**。**v5 补（R2 S1）：缺口不止「适配层」**——B 的 `manuscript-store.ts:2-14` 从 `@werden-science/dsh-contracts` import 10 个契约，**A 侧只存在 `DraftSentenceProvenance`（`materials.ts:393`）与 `ObjectKind`，其余 8 个 0 命中**（`defaultManuscriptBody` / `CheckKey` / `CheckResultDto` / `EditProposalDto` / `ManuscriptBodyV1` / `ManuscriptBuildStatus` / `ManuscriptChecksMap` / `ManuscriptRunStatus`）；B 的 `contracts/src/manuscript.ts` 整个文件在 A 侧不存在。**`SqlManuscriptStore` 的每个方法签名都引用这些类型——这不是一层适配，是整个契约包要先落地** | `service.ts` / `service-ops.ts` / `service-helpers.ts` / `compile-service.ts` 重写范围无法估算 |
| **D7** | **A 的 schema 要不要开口子** | 表 1.1 有 6 个「补进 A」字段（`brief` / `venue` / `materials` / `abstract` / `outline` / `project`）；`schema.ts:49-51` 硬拒未知键，补字段即改 `object-docs/manuscript.ts` + `object-tools-policy.ts` 治理边界。**v5 补（R1 O1）：null 语义是硬前置**——A 的 `object-docs/schema.ts` 全部 codec（`text:12` / `num:13` / `bool:14` / `count:15` / `fraction:16` / `positive:17` / `hash:18` / `values:19` / `array:22` / `dict:32` / `obj:38` / `scalar:55` / `metric:56`）**没有一个接受 `null`**（`record()` 在 `:29` 是**拒绝** null 对象）；而 B 的 `manuscript.ts:93-431` body 子树有 **40 处** `\| null`。**逐字迁移会在每一个 null 上抛 `INVALID_OBJECT_DOCUMENT`，且写入链路（`writeStructuredDoc` → `writePayload` → `parseDocument` → `deriveBodyFromDoc` → `validateObjectDocument`）全链路强校验，无静默丢弃路径**。**v5 补（R2 E3/O4）：加列没有版本化迁移框架也没有备份**（表 2.5） | 表 1 无法定稿；D6 的迁移验收也无从做起；40 处 null 逐字迁移必然整体失败 |
| **D8** | **目录级摘要归属**：放 `manuscript_versions.content_digest`（B 的做法），还是给 A 的 `inputStamp` 扩成目录级 | 表 2.2、2.3。影响「外部改盘后侦测漂移」这一能力是否存在。**v5 补（R2 S3，已核）：不等价有 4 处，不是 1 处**——① **B 的 digest 有 stat cache 会漏检**：B `objects.ts:645-648` 在 `size` 与 `mtimeNs` 都不变时复用旧 `sha256`，外部工具回拨 mtime 或 mtimeNs 精度不足时改内容不被侦测；A 的 `inputStamp`（`objects.ts:59-65`）每次重算无 cache。**D8 若选「给 A 扩成目录级」，必须决定是否继承这个 cache——继承即继承漏检**；② **B 的 digest 不覆盖 `builds/`**：`scanProjectFiles` 只走 `draft/`（`:511,528,542,575,735`），而 `readBuildPdf` 读 `builds/<buildId>/main.pdf`（`:446-452`）——**编译产物被改/删不被任何摘要侦测到**，`getLatestExportableBuild`（`manuscript-store.ts:796-814`）照常返回 `pdfRelPath`，`readBuildPdf` 返回 `undefined` 静默降级；③ **摘要成功不保证可以冻结**：B `objects.ts:631-633` 扫描跳过并列出符号链接，但冻结时 `checkTree` 经 `plain` 拒绝（`:143-154,1084`）；A 快照同样拒绝符号链接，还拒绝硬链接（`object-paths.ts:49-52`）；④ **`checkTree` 与 `scanProjectFiles` 判定不一致**：B `checkTree`（`:154`）对特殊文件抛 `PROJECT_LIMIT`，而 `scanProjectFiles`（`:639`）`if (!stat.isFile()) continue` 静默忽略——**digest 与实际冻结内容可能不同源** | 冻结版本与外部同步无法对账；`_version` 的核心价值丢失；继承 cache 即继承漏检 |
| **D9** | **审批名单覆盖哪些工具**（v4 修正：v2 的「权限回归」前提错误） | 表 3.1.2。`DEFAULT_APPROVAL_TOOLS` 是 **7 个**，其中 **4 个与稿件相关**（`werden_object_freeze` / `werden_object_rollback` / `werden_manuscript_resolve_meaning_diffs` / `werden_manuscript_rebuttal_spawn`），v2 只列了前两个。`decorate.ts:125-152` 对无显式同名覆盖的名单项追加 `ask`，`deny` 和 `restrict` 优先。B 新名 `_version` / `_run` / `_file` 不继承旧名保护，须核对角色、工具和域覆盖及默认策略。若 freeze/rollback 同级确认，可将 `_version` 列入名单并测试同名覆盖；若不同级，见 D22 | AI 可无确认冻结/回滚并改写审查结论 |
| **D10** | **人工确认机制怎么合并 —— 有三档，不是两档**（v3 修正） | 表 1.7、1.8。v1/v2 的「区分措辞/数值两档」**漏了第三档「基线确认」**（S4）：B 还有 storyline / abstract / outline 的 `confirmed` 确认，以及 `gate` 检查要求的「上游三项必须 fresh 且 baseRev 匹配」（`checks.ts:429-437`，否则抛 `UPSTREAM_STALE`）。**另：A 的触发条件是提示词级（`academic-polish/SKILL.md:10`），B 的是代码判定（`detectResearchChanges`）——两者强制力不对等**（S3） | 合并方案漏掉基线确认档；A 侧「含义敏感」无代码强制力 |
| **D11** | **召回注入机制怎么重建**（v4 修正：不是「取并集」） | 表 3.3.4。v2 说「取两者并集」，**掩盖了 A 侧有 B 完全没有的机制**：`registerSharedReadTools`（`orchestrator.ts:120`）+ `sharedReadNames` 7 个 + `sharedReaders` 6 个；**B 的 `BUILTIN_PRESET_IDS` 只有 8 个且无 `BUILTIN_SUBAGENT_PRESET_IDS`，A 有 13 个**（9 主 + 4 子智能体）。B 的 `allowedBases` 只是其中 2 个 Preset 的取值，**无法表达 referee 角色**。直接采纳 B 会把 4 个 Preset 的召回权限收掉 | 合并后出现越权召回或误拒；referee 角色无法表达 |
| **D12** | **移植后 B 的工具走哪条注入通道**（§0.1 新增；v4 修正「静默」措辞） | B 的 14 个工具走 `registerSpecialistDomain`，绕过 A 的 `objectTools()`。**v2 写「静默绕过」不准确**（表 3.3.6）：`rolePermitsTool`（`decorate.ts:125`）与名单级门禁（`decorate.ts:148`）对注入工具**照样生效**；被绕过的只是 `objectTools()` 内部的 `readonly` 收窄（表 3.1.3）与 `checkDocumentChange`。**另：同名工具谁先注册谁胜出，后注册的静默丢弃**（`orchestrator.ts:81-83`，表 3.4.1），`cordis.patch.yml` 的 `plugins` 顺序决定行为 | 权威字段保护与 referee 只读收窄失效；工具冲突无告警 |
| **D13** | **冻结/回滚的崩溃恢复怎么共存**（§0.1 新增；v4 升级；v5 按 R2 补 3 条） | 表 3.2.1.1、3.7。**两侧都要改**：① B 的冻结日志不带 `body` / `inputs`，A 的带；② **A 的 `recoverRollback` 会静默清空 `inputs`**：`s.inputs = s.versionInputs?.[n] ?? {}`（`objects.ts:226`）走到兜底时置空 → **上游没变也误报 `content_changed`**（`directStale` 回落 `edge.stamp`，`objects.ts:72`；**R2 E4 推翻 v4 初稿的「判成 `untracked` 且无法自愈」**）。**注：`body` 不会变空**（`freeze` → `recoverFreeze` 用 `derived` 重新派生覆盖），但 `versionBodies` 对 manuscript 恒为空（R2 S2）；③ **回滚目标版本会被重新校验 schema**：`checkDocumentChange` 末尾对 `after` 跑 `validateObjectDocument`（`object-tools-policy.ts:50-53`），`obj()` 硬拒未知键（`schema.ts:49-51`）——**跨 schema 修订（D7 加/减字段）时回滚直接抛错**。**注：R3 的「O8 死锁」不成立**，见 3.7。**v5 补（R2 O7/O8/E6）**：④ **`.project-write.json` 在 A 的 `state()` 里没有恢复器**——A `objects.ts:111` 只调 3 个（`recoverDraft`/`recoverFreeze`/`recoverRollback`），B `objects.ts:353-356` 调 4 个（多 `recoverProjectWrite`）；B 的构造还会扫全部对象目录找 4 类 journal（`:196-205`），A 只 `materialize` pending 对象（`:45`）。**后果：崩溃后 B 的多文件批处理在 A 上静默丢写入（`draftRevision` 不递增、文件未落盘、`onCommitted` 不触发），并产生永久 `VERSION_CONFLICT`**；⑤ **`.rollback.json` 键名不兼容**：A 写 `targetVersion`（`objects.ts:218`）、读 `j.targetVersion`（`:226-227`）；B 写 `target`（B `objects.ts:1134`）。**A 的 `recoverRollback` 不校验这两个键**（`:221` 只校验 `token`/`revision`/`version`），所以 B 的 journal 能通过校验但 `j.targetVersion` 读到 `undefined` → `versionInputs[undefined]`、`versionBodies[undefined]`，**shell 里留下键名为字符串 `"undefined"` 的脏条目，且无任何 `OBJECT_RECOVERY_REQUIRED` 提示**；⑥ **A 的 `saveVersion` / `rollback` 不调 `onPrepare` / `onCommitted`**（A `objects.ts:217-218`），B 显式调（B `objects.ts:1110-1115,1124-1130` / `:1065-1073,1175-1183`）→ **移植后 `manuscript_versions` 可能缺行（两个钩子都未接）或停在 pending（只执行了准备阶段），而 B 的 `listVersions`（`manuscript-store.ts:577-589`）不过滤 `state`，返回 pending 行及其状态，调用方若不筛选可能误用** | 静默丢写入 + 永久 `VERSION_CONFLICT`；回滚语义静默丢失并留脏键；pending 行被当有效版本；跨 schema 修订无法回滚 |
| **D14** | **`rev` 与 `draftRevision` 的推进不同步**（§0.1 新增；v5 按 R2 O9 改写，**但 R2 O9 的核心论断经回源码核实不成立**，见右栏） | **v2–v4 写「两把锁互相饿死」——方向反了**（R2 这条成立）。**但 R2 O9 说「`checks` 永不失效，失效完全依赖 `runGateCheck` 的 `baseRev !== rev` 间接比较」——经核实不成立**：`projectChecksMap`（`service-helpers.ts:34-44`）在**每次**构建 DTO 时（`:262`）对**全部 4 个键**（polish / verify / format / gate）按 `res.baseRev === currentRev` 重算 `status`，**陈旧是读时派生的，不落库**；库里存的 `status` 恒为 `'fresh'`（`checks.ts:106,293,416,447` 硬编码）只是「未投影的原始值」。**R1 O11「回滚后 checks 静默陈旧」同样不成立**：`onObjectCommitted` 的 rollback 分支（`manuscript-store.ts:535-541`）**把 `rev` +1**，旧 check 的 `baseRev` 立刻不等于新 `rev`，下次读即投影为 `stale`。但这只解决**读时状态**；若旧检查晚于新检查完成，`recordCheckResult`（`manuscript-store.ts:303-316`）仍会无条件覆盖同一键，读时投影无法恢复被覆盖的新结果。**经核实成立的真问题只有两条**：① **A 的 `writePayload` 递增 `draftRevision` 但对 `manuscript_state.rev` 一无所知**——A 侧 `onCommitted` / `onPrepare` **全仓 0 命中**，而 B 的 `rev` 推进来自两处：`reconcileDraftInLock` 里的 `reconcileDigest(..., {bumpRev:true})`（B `objects.ts:551`）与 `onObjectCommitted`（`manuscript-store.ts:451-475` write/project-write、`:535-541` rollback）。**照搬 B 的 service 而不移植钩子 → A 侧写入永远不让 checks 变 stale**；② **`runCheckOp` 的即时返回值会谎报 fresh**：`runCheckOp`（`service-ops.ts:136`）**不走 `runInSyncedLock`**（该锁的 5 个调用点是 `service-ops.ts:107,207,246` 与 `service.ts:225,418`），T0 读 `latestState.rev=5` 算检查，T1 并发 `mutateFiles` 在锁内 `rev→6`，T2 `recordCheckResult`（`:198`）落库 `{status:'fresh', baseRev:5}`——**落库本身还存在覆盖竞态**：`recordCheckResult` 无条件更新同一键，旧检查晚到时可能覆盖新检查；即使下次读 `projectChecksMap` 能把存量结果投影成 `stale`，也无法恢复被覆盖的新结果。另一个独立问题是 `runCheckOp` 返回的 `result` 对象仍是 `status:'fresh'`，而 `werden_manuscript_check` 工具直接把这个对象返回给模型（`tools.ts:180`）→ **模型拿到「fresh」，而库里那条记录下一次读就是 `stale`**。另：`recordCheckResult`（`manuscript-store.ts:303-316`）不校验 `baseRev`、不递增 `rev`、无 CAS；`updateSubmission`（`:401-412`）零调用点（已核，全仓只有定义）；`saveProposals`（`:318-330`）的 3 个调用点（`service-ops.ts:235,270,380`）**全部在 `runInSyncedLock` 内**（`proposeEditOp:207` / `resolveProposalsOp:246`），不构成并发缺口 | ① 移植钩子前，A 侧写入不让 checks 失效；② 并发下 `werden_manuscript_check` 的**即时返回值**对模型谎报 fresh |
| **D15** | **B 的确认/摘要/陈旧机制要不要移植**（表 1 评审 O1，v3 新增；v5 按 R1 拆档） | 表 1.8。**v3 的「8 行平铺」把活机制、死字段、零调用函数混在一起**（R1 O6/O7/O9）：**死字段** `baseDigest`（零读写，全仓只有声明 `:239,248` 与默认 `null` `:366,374`）；**无生产写入** `outline.reconciliation`（唯一生产者 `computeOutlineBasis` 零生产调用）；**零生产调用** `manuscriptBasisConfirmed`（`digests.ts:119-121`）。**活机制**是 `confirmed`/`confirmedAt`/`confirmedDigest`（`service-helpers.ts:142-143,152-153,163-167` 有真实写入）+ 4 个摘要原语 + `stableJson` + `computeManuscriptDigests` + `computeOutlineStaleness` + `computeStaleFlags` + `projectChecksMap`。**且摘要只覆盖 15/21 个 `StorylineFigurePlan` 字段**（R1 O5）——未覆盖的 `sourceExperimentIds` / `sourceExperimentEntryIds` 是溯源字段，**改了图的实验来源陈旧机制不报警** | 「补进 A」只补了字段、不补能力；漂移检测与就绪判定全丢；按 v3 表述会把「移植一套状态机」高估成「移植 8 个字段 + 3 个函数」 |
| **D16** | **B 的句级溯源如何并入 A**（表 1 评审 O2，v3 新增；v5.3 按 A3/A4 复核） | 表 1.9。A 已有完整的**草稿级句子匹配**：`analyzeDraftProvenance`（`text-curator.ts:505-552`）→ `DraftSentenceProvenance`（`materials.ts:393-397`）→ `saveDraft({sentenceProvenance})`（`text-library.ts:486-506`）；B 的差异是按 `manuscriptId + sectionPath` 聚合到 `sentence_provenance_json`（B `manuscript.ts:767`、`manuscript-store.ts:133`）。**不能从零重写匹配算法**；应复用 A 的匹配能力，补「手稿对象 + 章节」聚合、迁移与版本冻结/回滚语义。新增硬约束：每个 `sentenceProvenanceBySection` 必须绑定对应正文的内容 hash 或对象 revision；修改 `sections/<sectionPath>` 后，旧 provenance 必须标记 stale、删除或强制重算，不能继续作为当前证据返回。B 的 rollback 不从目标版本恢复 `sentence_provenance_json`（已有行保留，缺行置空，见 §2.3），因此不能宣称句级溯源与正文版本一致。`DraftSentenceProvenance.matchedEntries` 只是素材条目副本，还不含 `SourceAnchor` 与不可变解析版本，必须定义到统一证据锚点的映射。B 的 `saveUnifiedDraft` 在对象路径下仅当同名 legacy 草稿不存在、无课题或同课题时才同步写 `manuscript_drafts`（§1.9）；须指定唯一事实源和派生方向，禁止两处各自可写。 | 若按旧 D16 从零移植，重复实现且可能丢掉 A 已有的句级能力；若只保留 A 的 `manuscript_drafts`，B 的章节级读取契约会断裂；若不绑定正文版本，正文修改后旧溯源会被误当成当前证据，回滚还会产生正文与溯源错配 |
| **D17** | **对象标题要不要可改**（表 1 评审 E11，v3 新增） | 表 1.1.1。A 的标题**创建后不可改**（全仓无 rename 路径），B 的可 patch。`checks.ts:313` `TITLE_MISSING` 与 `venue.ts:258` 标题字数限额会读到不可变字段 | 检查链迁过来后标题类检查失效 |
| **D18** | **A 的文件布局硬编码要不要参数化**（表 1 评审 S7，v3 新增） | 表 1.1.3。A 把布局硬编码在 `resolve.ts:7-10`（`main.<ext>` / `sections/<section>.<ext>`）与 `object-tools.ts:19`（`primary.manuscript = 'main.tex'`）；B 的 `project.{entryFile, bibFile, templateId, enginePreference}` 可配置且被检查链实读 | B 的 `project` 无处落地；要改 A 的路径解析逻辑 |
| **D19** | **边 ID 方案怎么统一**（表 1 评审 O4，v3 新增） | 表 1.1.2。B 用确定性 `` `ms-edge:${manuscriptId}:${relation}:${srcId}` ``（`service-helpers.ts:230`），A 用 `randomUUID()`（`spawn.ts:68,71,103,105`）。直接影响幂等性与去重策略。**另：B 的 `experimentEntryIds` 是孤儿字段**（存下来但从不建边） | 合并时重复建边或漏建边 |
| **D20** | **稿件冻结/回滚要不要产 provenance**（表 3 评审 O5，v4 新增；R3 表述已修正） | 表 3.7。A 的 `werden_object_freeze` / `create` / `write_file` 都传 `provenance(b, exec)`（`object-tools.ts:95,110,133`）；**B 的 `freezeVersion` / `rollbackVersion` 不传**（`service.ts:437-455`）。普通冻结可能继承旧的 `s.provenance`，回滚生成新版本时不传来源（B `objects.ts:1116,1170`）；两者均不能保证记录本次操作回合。**注：`turnProvenance` 硬失败不是 A 独有**，B 的 `research-tools.ts:48` 同样抛 `TURN_PROVENANCE_UNAVAILABLE` | 冻结版本无法回溯是谁在哪个回合产出的 |
| **D21** | **如何保证 `_get` / `_list` 只读** | §3.2.2.1。工具已注入、角色允许、最终策略为 `restrict` 时，`werdenReadToolRe` 按名称放行。首次初始化或活跃稿件的摘要漂移可能触发写入，并非每次查询都推进修订。应拆出显式初始化和对账写路径；若保留副作用，必须按写工具审批并排除出纯读集合。 | 只读查询可能推进修订号，导致并发写入遇到 `VERSION_CONFLICT` |
| **D22** | **读写域、角色与版本审批如何隔离** | §3.1.1、§3.3.5。A 的 `werden-manuscript-audit` 扩展 `werden-audit-referee`，仅带 `check_evidence_map`（`index.ts:136-143`）；B 的 14 个工具注册于 `werden-manuscript`，无 `extendsPreset`。`rolePermitsTool` 对数学 referee 的前缀限制只覆盖 `werden_object_*`（`role-tools.ts:22-30`），不覆盖 `werden_manuscript_*`。仅当手稿域实际选入且角色允许时，才可能暴露 `_update`、`_file`、`_resolve_edit`、`_run` 等写工具。**先 D21 后 D22**：确定纯读集合，再配置读写域和角色白名单。 | 不能只依赖 `objectTools()` 的 readonly。`_version` 按 `action: 'freeze' \| 'rollback'` 分派；同级确认可共用名单强制 `ask`，差异化策略才须拆工具或按 action 审批。两种动作都要测试（D9）。 |

## 5. 完整性自检（v4 重写；v5 按 R1 + R2 复核）

| 判据 | v1 自评 | v4 复核 | **v5 复核（R1 数据无损 / R2 存储与恢复）** |
|---|---|---|---|
| 1. 计数对得上 | ✅ | ❌ **v1/v2 数错 5 处**：A 顶层 11（v1 写 10）；表 1.1 是 19 行（v1 写 18）；**B `StorylineFigurePlan` 是 21 字段（v1/v2 写 20，E2）**；**format 依赖 9 处（v1/v2 写 8，E9，且真实依赖约 17 处）**；**A 自洽检查 5 项（v1/v2 写 4，E8）**。工具 30 个去重（v1 的「22+4」无法复现）。B 顶层 13 字段、B 7 表 + 1 索引、B 24 模块 7383 行 —— 维持。**v4 补：`DEFAULT_APPROVAL_TOOLS` 是 7 个不是 2 个（E1）；A 内置预设 13 个 vs B 8 个（E3）** | ⚠️ **v5 补两处**：**`venue.ts` 的 `body.` 读取是 9 处不是 8 处**（v3/v4 漏了 `:251`，R1 E5）；**表 1.1 第 13 行与 D18 引的 `object-tools.ts:20` 已改为 `:19`**（R1 E7，已在 v5 落实）。**v5.3 补：表 1.9 与 D16 的旧结论相互矛盾，已改为「A 已有草稿级句子匹配，缺的是按手稿对象+章节聚合」；D16 补入正文版本绑定、stale/invalidation、唯一事实源和统一证据锚点约束；D22 补入 `werden-math-referee` 对 `werden_manuscript_*` 写工具的权限缺口、D21→D22 依赖和 `_version` action 级审批缺口。**其余计数经 R1 复核无误 |
| 2. 每个"砍"都有接手方 + 证据 | ✅（自评） | ❌ **v1 自评错误，两张表都错**。表 2.1 的 3 个「砍」行号全对但接手方语义不等价；**表 3.2 的 8 个「砍」里 6 个不成立**。v2 全部撤回。**v4：判据从四关扩到六关（+原子性/崩溃恢复、+注入面/只读判定）** | ✅ **判据本身在 v5 再次被扩展**（R2）：新增「**移植后 A 侧既有能力不得退化**」与「**路径 / 命名 / 符号链接策略的兼容性必须逐条判定**」两关，理由见判据 14、15 |
| 3. 依赖已清点 | ✅ | ⚠️ **v1 漏报两层**：`service-helpers.ts` 标「0 依赖」实为直接读 `manuscript_state`；整个 B 的 workspace 工程层（980 行）未列入。v2 补为表 2.6。**v4 补：`entryMatchesVenue` A 全无（A 缺 `text-recall.ts`）；`recallTextMaterials` A 无自由函数，只有同名方法的 `SqlTextLibraryStore.recall`（`text-library.ts:426`），签名与语义不同（表 3.3.3）** | ❌ **v5：R2 判定 2.6 的「6 个 API」口径仍然漏报**——B 的可移植工程面是 **16 个方法 + 1 个模块级导出（`safeProjectPath`）+ 1 个构造参数（`hooks`）+ 1 个端口字段（`manuscripts`）**。且 **v2–v4 写「`scanProjectFiles` 是 6 个 API 之一」是错的：它是 `private`**（B `objects.ts:607`），不可移植；`ensureManuscriptState` 在 `WerdenWorkspaceService`（B `index.ts:369`）**不在 `ObjectStore` 上**；`ObjectFactsPort` 是 11 项联合且与 A 的不同；`runInObjectLock` 是结构性依赖（表 2.6 已按此重写） |
| 4. 无重名工具 | ✅ | ⚠️ **v1 描述不准**。4 个召回工具不是「运行时重复注册」，而是 **B 把 A 散落的三处定义重构收敛到一处**。结论不变，理由要改。**v4 补：`werden_text_provenance` 已不是纯召回工具——带 `manuscriptId` 时写稿件对象（表 3.3.2）；同名工具谁先注册谁胜出、后注册的静默丢弃（表 3.4.1）** | ✅ R1/R2 均未提出反例 |
| 5. 未决项单列 | ✅ D1–D5 | ⚠️ v1 漏 6 个（v2 补 D5–D11）；v2 漏 5 个（v3 补 D15–D19）；**v3 漏 3 个（v4 补 D20–D22）** | ⚠️ **R2 要求 D14 整条重写**（根因方向反了，见判据 6）；**R1 要求 D15 拆档**（活机制 / 死字段 / 零调用函数不能平铺）。两条均已落进 §4 |
| 6. 结论可执行 | —（v1 未列） | ❌ **未过**。表 2 的「留」依赖 D5；表 3 的「留」同样依赖 D5；表 1 的「补进 A」依赖 D7 与 D15；`body_json` 依赖 D6 的 5 条验收；**表 3 的「留」还额外依赖 D12（注入通道）、D21（只读误判）、D22（读写拆域）**。**本表尚不能直接作为实施依据** | ❌ **仍未过，且依赖面扩大**。v5 新增的硬依赖：**D14（双修订号推进不同步、检查即时返回失真、`recordCheckResult` 无 CAS）**、**路径规则不兼容（B 写的 `sections/引言.tex` 或 5 层深路径在 A 的 `saveVersion` 下抛 `INVALID_NAME`）**、**B 扫描跳过符号链接但冻结拒绝；A 冻结还拒绝硬链接**、**4 个 SQLite 列（`checks_json` / `proposals_json` / `sentence_provenance_json` / `submission_json`）在 `.werden/werden.db` 里、不进 `draft/`，A 的 `saveVersion` 冻结时只 `cpSync(draft)`，永远捕获不到**。**本表仍不能直接作为实施依据** |
| 7. 权限未回归 | —（v1 未列） | ❌ **v1 完全未查，v2 结论前提错误**。v2 说「按 B 的 `overrides: {}` 落地，冻结/回滚会退回『直接执行』」——**错**：没有显式同名覆盖时，`decorate.ts:148` 对名单项追加 `ask`，最终取最严格策略（§3.1.2）。**真正的风险是工具改名**（新名不继承名单保护；无覆盖且默认 `allow` 时才按默认放行）。**v4 新发现的真问题：`_get` / `_list` 被只读正则误判，却有写副作用（表 3.2.2.1）** | ✅ R1/R2 未提反例 |
| 8. 版本兼容性 | —（v1 未列） | ⚠️ v1 宣称「不能回退」**方向错**；v2 改为「能打开，但写入一致性未验证」，列出 3 条必跑用例。**v4 补：回滚目标版本会被 `validateObjectDocument` 重新校验，跨 schema 修订（D7）时直接抛错（表 3.7 O8）** | ❌ **v5：R2 判定「能打开」这个结论证据不足**。新增 4 条未验证项：**① `WORKSPACE_SCHEMA_VERSION` 7 vs 6，且 A 的侧表是 `CREATE TABLE IF NOT EXISTS`，没有版本化列迁移框架（A 只有 3 处手写 `ALTER`：`evidence.ts:19` / `material-ingest-store.ts:72-74` / `facts.ts:155`，外加 `facts.ts:257` 的 `DROP TABLE`）——加 7 张表不产生备份**（A 的备份只在版本变化时触发，`facts.ts:143-151` `VACUUM INTO`）；**② 回滚日志键名不兼容**（A 写 `targetVersion` 读 `j.targetVersion`；B 写 `target`）→ B 写的日志能通过 A 的校验（只校验 `token`/`revision`/`version`），但 `j.targetVersion` 是 `undefined`，壳里留下 `"undefined"` 字符串键且**不报 `OBJECT_RECOVERY_REQUIRED`**；**③ A 的 `saveVersion` / `rollback` 不调 `onPrepare` / `onCommitted`**，而 B 的 `listVersions`（`manuscript-store.ts:577-589`）不过滤 `state` → 查询会返回带状态的 pending 行，调用方须排除未提交版本；**④ B 的摘要不覆盖 `builds/`**（`scanProjectFiles` 只走 `draft/`），构建产物可被改/删而摘要不变，`readBuildPdf` 静默返回 `undefined` |
| 9. 两条线是否同基线 | —（v1、v2 均未列） | ❌ **v1、v2 都假设「同一基线上的两份实现」，错**。分叉点 `beba17f5`；A 的结构化文档层（`f2bf8d3` #62）在分叉**之后**才加入。**这不是「合并」，是「移植」**（§0.1） | ✅ R1/R2 均确认，并各自补充：B 从未见过 `object-docs/`（R1）；A 的 `state()` 只调 3 个恢复器、B 调 4 个（R2） |
| 10. 移植是否绕过 A 的治理 | —（v1、v2 均未列） | ❌ **未查**。B 走 `registerSpecialistDomain`，A 走 `objectTools()`。**v4 修正「静默绕过」措辞**（表 3.3.6）：`rolePermitsTool` 与名单级门禁对注入工具照样生效，被绕过的只是 `objectTools()` 内部的 `readonly` 收窄与 `checkDocumentChange` | ✅ R1/R2 未提反例 |
| 11. 映射有证据 | —（v1、v2 均未列） | ❌ **表 1 独立评审判定不通过**。阶段枚举「互不包含」被 `drafting` 直接推翻（E3）；`survey`「重名且含义不同」两处都错（E3/E4）；`storyline.ts:217` 不支持「硬性禁入 `draft/figures/`」（E6）；「12 字段 A 完全没有」有 5–6 个反例（E7）；D3 的「11 本刊限额」不存在（E10）；`title` 映射漏了不可变性（E11）。**表 3 独立评审判定不通过**：6 条事实错误（E1–E6）**已逐条核实全部成立** | ❌ **表 1 仍不通过**。**R1 的 8 条事实错误全部成立**：①**v3 的 1.9「A 没有句级匹配」与源码相反**——A 有完整 5 条链路（`text-curator.ts:505-552` `analyzeDraftProvenance` → `DraftSentenceProvenance`（`materials.ts:393-397`）→ `text-library.ts:496` `saveDraft({sentenceProvenance})` → `werden_text_provenance`（`text-tools.ts:192`）），且同文档 §3.3 与之自相矛盾；②**v3 的 1.3「A/B 素材 ID 空间不同」是错的**——两侧共用同一个 `TextMaterialEntry` 类型、同一张 `text_materials` 表、同一条 `getEntry` SQL，v3 引的 `materials.ts:373-374` 其实是 A 自己的行号（跨侧污染）；③**v3 的 1.5 把 `preflightPass` 判成「字段名与类型不匹配」是错的**——B 的 `Shell.body` 结构上恒为 `{}`（只声明 `objects.ts:32`、只初始化 `:338`、零写入路径），所以 `storyline.ts:172-173` 读到的永远是 `null`，`FIGURE_VENUE_MISMATCH`（`:234-236`）**永不触发**；A 的实现反而更强（`figure-studio/src/tools.ts:464` 有 B 没有的 `werden_figure_record_audit`，结果写进 `figure.json` 的 `qualityAudit.preflight`，`index.ts:989-1014`）；④–⑧ 5 处行号错误（`spawn.ts` `randomUUID` `:109,112`→`:103,105`；`object-tools.ts:20`→`:19`；`spawn.ts:61,66`→`:56,57`；`manuscript-store.ts:134`→`:133`；`depthRank` 在 `evidence.ts:47-98`→`:19`） |
| 12. 无遗漏 | —（v1、v2 均未列） | ❌ **表 1 独立评审判定不通过**。B 的确认/摘要/陈旧整套机制（O1，**最大遗漏**）、句级溯源（O2）、ID 空间不一致（O3）、`experimentEntryIds` 孤儿与边 ID 方案（O4）、`grantBlueprint`/`antiPatternFlags`（O5）、figure 对象契约（O6）、`journal.preferences` 阶段错位（O7）、必填/可选差异（O8）。**表 3 独立评审判定不通过**：9 条遗漏（O1–O9）+ 5 条过度简化（S1–S5），**O8 经核实不成立**（见 3.7） | ❌ **仍不通过**。**R1 补 11 条遗漏**：A 的 schema **没有 nullable codec**（13 个 codec 逐个核过：`text:12`/`num:13`/`bool:14`/`count:15`/`fraction:16`/`positive:17`/`hash:18`/`values:19`/`array:22`/`dict:32`/`obj:38`/`scalar:55`/`metric:56` 全拒 `null`，`record()` 在 `:29` 也拒 null），而 B 的 `manuscript.ts:93-431` body 子树有 **40 处 `\| null`** 声明——直接照搬会全部校验失败；A 的 `obj()` **硬拒未知键**（`schema.ts:49-51`）；A 对 `draft/` 文件有 **2 MiB 硬限**（4 个执行点 `objects.ts:39,63,160,177`），B 对 `body_json` **零大小校验**；A 有**两个读面**（`parseDocument` 返回 `{...deriveBodyFromDoc(kind,doc)}`，稿件只投影 **8 个字段**（`object-docs.ts:88-97`）；完整 11 字段只在 `draft/manuscript.json`；`werden_object_inspect` 仅在传 `includeStructuredDoc` 时才附 `structuredDoc`（`object-tools.ts:73,75`））；**4 个 SQLite 列不在快照里**；`OutlineSectionDto` 是 12 字段；~~回滚后 checks 静默陈旧~~（**v5 回源码核实后撤回**：`onObjectCommitted` rollback 分支 `manuscript-store.ts:535-541` 把 `rev` +1，checks 的 `status` 是读时派生（`projectChecksMap`，`service-helpers.ts:34-44,262`），旧 check 必被投影成 `stale`）；`storylineDigestOf` 只覆盖 **15/21** 个 `StorylineFigurePlan` 字段（未覆盖的含溯源字段 `sourceExperimentIds` / `sourceExperimentEntryIds`——**改图的实验来源，陈旧机制不报警**）；`stableJson`（`digests.ts:18-29`：滤 `undefined`、键排序、数组 `undefined→null`）与 A 的 `inputStamp`（`objects.ts:64`，原始字节 `createHash('sha256').update(readFileSync(path))`）**不可比**——复现不了 `stableJson` 的字节序，所有摘要作废；`PAPER_STAGES` 是死常量；B 的 `ManuscriptBodyV1` **没有 `stage` 字段**；`updateSubmission`（`manuscript-store.ts:401-412`）是零调用点的公开写入器、绕过 `rev` 与 CAS。**R2 补 9 条遗漏（其中 O9 核心论断经核实不成立，见 D14）**：B 的摘要带 **stat 缓存**（`objects.ts:645-648`：`size` + `mtimeNs` 不变就复用旧 sha256）→ 可能漏掉内容变化，而 A 的 `inputStamp` 每次重算；`checkTree`（`:154`）用 `PROJECT_LIMIT` 拒特殊文件而 `scanProjectFiles`（`:639`）静默跳过 → **摘要与冻结内容可能来自不同来源**；`runCheckOp` 不在 `runInSyncedLock` 内 → 读 `rev` 与落库之间有 TOCTOU；`interruptRunningRuns`（`manuscript-store.ts:705-718`）只有一个调用者（`ManuscriptService` 构造函数的 `reconcileOnRestart()`，`service.ts:85`）→ 旧版本重开后 `running` 行永久卡住，且幂等去重（`session-tasks.ts:129-135`）把它们当已完成；B 的 `freezeVersion` / `rollbackVersion`（`service.ts:437-455`）不带 provenance；`service.ts:101-113` 的 `listManuscripts` 对每行调 `getManuscript`（N+1）；`Shell.body` 恒 `{}`（见判据 11③） |
| 13. 只读判定是否可信 | —（v1–v3 均未列） | ❌ **v4 新增判据**。`werdenReadToolRe`（`decorate.ts:86`）是**名字级**正则，`_get` / `_list` 匹配但有写副作用（表 3.2.2.1）。**任何按工具名后缀判定读写的设计都会漏这类工具** | ✅ R1/R2 未提反例；R2 补充「`isReadOnlyTool` 只在 `policy === 'restrict'` 时被查（`decorate.ts:236,329`）」已在 3.2.2.1 采纳 |
| **14. A 侧既有能力是否退化**（v5 新增，R2） | — | —（v4 未列） | ❌ **新增判据，未过**。移植不得让 A 已有的能力变弱。已识别 5 处退化风险：① A 的 `inputStamp` 每次重算，B 的摘要带 stat 缓存 → 若以 B 的摘要替换 A 的，会漏内容变化；② A 的 `inputStamps` 只在写 canonical `draft/<kind>.json` 时填（`objects.ts:182-186`），`directStale` 靠 `edge.stamp` 回退（`:69-74`）——而 `edge.stamp` 来自 `incomingObjectEdges`（`facts.ts:597`）读的 `doc.sourceStamp`，只有 `upsertObjectEdge`（`index.ts:353-355`）写它；**legacy 画布边走 `upsertEdge`（`facts.ts:582-593`）不写 `sourceStamp`** → 这是 `untracked` 来源之一；建边时来源非 active 也可能缺 stamp（§3.2.1.1）；③ A 的 `delete` 要求对象完全为空（`objects.ts:233`）且**全仓无 `ObjectStore.delete` 调用点**——B 初始化活跃稿件时会按需补写 `draft/main.tex`（§2.5 用例 2），正常非空稿件不满足 A 的删除条件；④ A 的 `recoverDraft` 无 `onCommitted` 钩子；⑤ A 的 `state()` 只调 3 个恢复器，B 的 `.project-write.json` 在 A 无对应恢复器 |
| **15. 路径 / 命名 / 符号链接策略是否逐条兼容**（v5 新增，R2） | — | —（v4 未列） | ❌ **新增判据，未过**。① **路径规则不兼容**：A 的 `safeRelPath` 段字符集 `/^[\w-][\w.-]{0,127}$/`（`\w` 不含中文与空格）+ `maxDepth = 4`（`object-paths.ts:5-6`）；B 的 `safeProjectPath` 无深度限制 → **B 写出的 `sections/引言.tex` 或 5 层深路径，在 A 的 `saveVersion` 下抛 `INVALID_NAME`**；② **符号链接处理不能概括为两侧策略相反**：B 的摘要扫描会跳过并单独列出符号链接（`objects.ts:631-633`），但 B 的冻结 `checkTree` 对符号链接会拒绝；A 在 `snapshot=true` 时抛 `OBJECT_LINK`，并额外拒绝硬链接（`object-paths.ts:49-52`）；③ **回滚日志键名不兼容**（判据 8②）；④ 两侧冻结上限相同（5000 条目、512 MiB；A `object-paths.ts:45,59`，B `objects.ts:154`），不代表接受的文件集合相同 |

**已知缺口（v5 更新）**：
- 表 1.2 的 `JournalCandidateDto` 字段已逐项核对（`manuscript.ts:119-135`）；但 `null` 与缺省值的迁移语义、校验与回读仍需验收
- 表 1.5 的 `assetSha256`：已核为**部分对应**——A 有 `inputStamp.docHash` + `computeUpstreamStale`，但种类不同（A 是「上游边变化 → 图表 stale」，B 是「图表二进制 SHA 变化 → `FIGURE_ASSET_DRIFT`」）。**B 侧 `figureDocument` / `validateObjectDocument` 全仓 0 命中，`storyline.ts:171-173` 读的是无类型的 `body: Record<string, unknown>`**（v5：且该 `body` 结构上恒 `{}`，见判据 11③）
- **`rev` 与 `draftRevision` 的并发行为仍未验证**（v4 写「两把锁是否互相饿死」——R2 指出方向错，改为「`rev` 与 `draftRevision` 推进不同步 + `recordCheckResult` 无 `baseRev`/CAS」；`saveProposals` 的已核调用点均在同步锁内，`updateSubmission` 当前为零调用点；仍未跑并发测试）
- §2.5 的 11 项验收用例**尚未执行**。源码已明确 B 拒开 v7 库；B v6 → A v7 的数据保留、同版本回退和附属状态恢复仍待实测。
- **A 的 `recoverRollback` 在回滚后清空 `inputs` 的缺陷尚未修**（表 3.2.1.1）——**这是 A 侧既有缺陷，不是移植引入的**。**v5 更正后果描述**：v4 写的「`untracked` 且无法自愈」**是错的**（R2 E4）；真实后果是 `directStale` 回退到 `edge.stamp`，把「上游没变」误报成 `content_changed`，且 `writeStructuredDoc` 可自愈。**我一度把这条误写成「`body` 变空对象」，也已核出是假结论**（`freeze` → `recoverFreeze` 会用 `derived` 从磁盘重新派生覆盖）
- ~~B 的 `registerSpecialistDomain` 14 个工具全量注入，未核 A 的 `domainFor` 去重是否会静默丢弃~~ **已核，无碰撞**：A 的 `domainFor`（`orchestrator.ts:69-93`）用 `seenTools` 去重，同名工具第二个会被静默丢弃（`:81-83`），且 `sharedReads` 只填空位（`:86-93`）。A 的 4 个治理工具名与 B 的 14 个**无交集**。**当前无碰撞，合并后新增工具时必须重查（表 3.4.1）**
- **评审方无法核实项**：B 的 `survey` 与 A 的 `survey_paper` 语义差异（两侧均无消费者，E4）；表 1.7 引的「架构文档 §4.2 自承」评审方未读该文档，但绕过通道已从源码独立证实
- **R3 的 O8「死锁」经核实不成立**（表 3.7）：`fields(undefined)` 返回 `{}`，投影不会变 `null`。已在 3.7 与 D13 更正为「回滚目标版本被重新校验 schema」
- **v5 新增未验证项（R1）**：A 的 schema 无 nullable codec，B 的 body 子树有 40 处 `| null`——**「B 的类型能否直接落进 A 的 schema」从未跑过校验**，这是 D7 的最大未知；`stableJson` 与 A 的 `inputStamp` 不可比——**「能否字节级复现 `stableJson`」未验证**，失败则所有摘要作废
- **v5 新增未验证项（R2）**：加 7 张表后 A 的备份不触发（无版本化列迁移框架）；`interruptRunningRuns` 只有构造函数一个调用者——**旧版本重开后 `running` 行卡死的场景未复现**；B 的 stat 缓存漏内容变化的场景未复现
- **A 侧回归覆盖仍有限**：A3 已抽查句级溯源、冻结钩子与工具授权；建议在后续设计评审中深查严格 schema、文件限制、路径与摘要缓存，见 §8.2 的 R4。

---

## 6. 评审台账

**计数依据**：A1、A2、A3、A5 的运行记录均为 `group/auto-gpt-6-3-astra`，A4 为 `ymjj/claude-opus-5-5`。同一报告在每张实际覆盖的表中只计一次，不按发现数或模型别名拆分。历史 `advisor` 三轮沿用当时的标签，单列备查，不算本轮独立报告；自查、超时、限流和没有报告的调用均不计。下文「整改」指修订对照表，不表示已改业务代码或通过验收。

| 轮次 | 对象 | 结论 | 处置 |
|---|---|---|---|
| 第 1 轮 Astra | 表 2（v1） | **不通过**。3 个「砍」全部缺有效接手方；2 个模块分类与源码矛盾 | 已核实 5 条全部成立 → 表 2 重写为 v2 |
| 第 2 轮 Astra | 表 2（v2） | **不通过**。4 条：撤回 `body_json` 可砍的定论；版本兼容结论过早；表 3 的「砍」需按同一标准重审；统计数字有误 | 已核实 4 条全部成立 → 表 2 再改 + **表 3 整体重写** + 新增 D9–D11 |
| 第 3 轮 Astra | v2 全表 | **不通过**。6 条：先做事实一致性检查；从「表格裁决」切到「迁移前置条件 + canonical state」；B 代码分三类；工具逐个确认权限与失败行为；区分独立评审与自查；评审前冻结文档 | 已核实 → §7 移植前置依赖清单 + §8 冻结声明 + 清除 5 处沿用旧结论的句子 |
| 自查 | §0.1 基线关系 | — | 按第 2 轮「用反例检查」要求自查时发现：**A 的结构化文档层在分叉点之后才加入，B 从未见过**。B 侧 12 类能力 0 命中。补 §0.1 与 D12–D14 |
| **独立 subagent** | **表 1（1.1–1.7）** | **不通过**。**12 条事实错误（E1–E12）、8 条遗漏（O1–O8）、8 条过度简化（S1–S8）**；三条判据（计数 / 映射有证据 / 无遗漏）全部不通过 | **已逐条核实，12 条事实错误全部成立**（E1 此前自查已改，其余 11 条是新错）→ 表 1 重写为 v3（新增 1.1.1–1.1.3、1.6.1、1.8、1.9，修正 1.4/1.5/1.7）+ 新增 D15–D19 + 修正 D3/D4/D10 |
| — | 表 3（v1） | **无产出**。评审方超时失败 | 未获独立评审；第 2 轮 Astra 点名要求重审，我按收紧规则自查推翻 6 个「砍」 |
| **R3 独立 subagent** | **表 3（v2）** | **不通过**。**6 条事实错误（E1–E6）、9 条遗漏（O1–O9）、5 条过度简化（S1–S5）** | **已逐条回源码核实：E1–E6 全部成立；O2–O7、O9、S1–S5 成立；O1、O5 部分成立；O8 不成立**（`fields(undefined)` 返回 `{}`，不会变 `null`，代码注释表明是有意设计）→ **表 3 重写为 v4**（新增 3.1.1–3.1.3 / 3.2.1.1 / 3.2.2.1–3.2.2.2 / 3.2.3.1 / 3.3.1–3.3.6 / 3.4.1 / 3.7；判据四关扩为六关）+ 新增 D20–D22 + 修正 D9 / D11 / D12 / D13 + §5 补判据 13 |
| **R1 独立 subagent** | **数据无损与 schema 迁移**（表 1 全域 + canonical state 前置） | **不通过**。**8 条事实错误（E1–E8）、11 条遗漏（O1–O11）、10 条过度简化（S1–S10）** | **已逐条回源码核实：E1–E8 全部成立；O11 部分成立**（O11 的「回滚后 checks 静默陈旧」子项不成立，与 R2 O9 同源，见 R2 行）；其余遗漏成立。**E1–E8 这 8 条事实错误是逐条对着源码核的，但 O 系列只核了与 D7 / D15 相关的部分**——`OutlineSectionDto` 12 字段、40 处 `\| null` 的逐处清单未逐个打开看。其中 3 条推翻我此前版本的结论：**E1**（v3 的 1.9「A 没有句级匹配」与源码相反，A 有完整 5 条链路，且同文档 §3.3 自相矛盾）、**E2**（v3 的 1.3「ID 空间不同」是错的，两侧共用类型/表/SQL，引的行号是 A 自己的）、**E3**（v3 的 1.5 把 `preflightPass` 判成字段名不匹配是错的，B 的 `Shell.body` 恒 `{}` 使该字段恒 `null`、`FIGURE_VENUE_MISMATCH` 永不触发，A 反而更强）。E4–E8 为 5 处行号错误（`venue.ts` 8→9 处 `body.` 读取；`object-tools.ts:20`→`:19`；`spawn.ts` 4 处；`manuscript-store.ts:134`→`:133`；`depthRank` `evidence.ts:47-98`→`:19`）→ **v5**：1.3 / 1.5 / 1.9 重写；1.8 拆为 1.8.1 活机制 / 1.8.2 死字段与零调用函数 / 1.8.3 摘要字段覆盖边界 / 1.8.4 `applyOutlineProposal` 边界 / 1.8.5 `stableJson` 不可比；D15 拆档；§5 判据 1 / 11 / 12 补 R1 条目 |
| **R2 独立 subagent** | **存储、崩溃恢复与版本兼容**（表 2 全域 + D13 / D14） | **不通过**。**6 条事实错误（E1–E6）、9 条遗漏（O1–O9）、4 条过度简化（S1–S4）** | **已逐条回源码核实：E1–E6 全部成立；O1–O8、S1–S4 成立；O9 部分成立（核心论断不成立）**。**E4 推翻了我 v4 自己写的结论**（v4 写「回滚后 `inputs` 置空 → 每条入边 `untracked` 且无法自愈」——错，`directStale` 会回退到 `edge.stamp`，真实后果是误报 `content_changed`，且 `writeStructuredDoc` 可自愈）。**O9 的核心论断被源码推翻**：R2 说「`checks` 永不失效，失效完全依赖 `runGateCheck` 的 `baseRev !== rev` 比较」——实际 `projectChecksMap`（`service-helpers.ts:34-44,262`）对全部 4 个键做读时投影，陈旧不落库；库里 `status:'fresh'` 是硬编码的未投影原始值（`checks.ts:106,293,416,447`）。**R1 O11「回滚后 checks 静默陈旧」同源，一并撤回**（rollback 分支 `manuscript-store.ts:535-541` 把 `rev` +1）。**O9 中成立的部分**：`runCheckOp` 不在 `runInSyncedLock` 内 → 即时返回值对模型谎报 fresh（`tools.ts:180` 直接返回该对象）；`recordCheckResult` 无 `baseRev` 校验、无 CAS。**E1**（§2.5 用例 2 在 A 侧不可达）、**E2**（`scanProjectFiles` 是 `private`；`ensureManuscriptState` 在 service 不在 store）、**E6**（「状态不可查询」错，A 是读后恢复）、**O1**（可移植工程面是 16 方法 + 1 导出 + 1 构造参数 + 1 端口字段）→ **v5**：2.3 / 2.5 / 2.6 重写；3.2.1.1 排除两条假结论并更正 `edge.stamp` 回退；D5–D8 扩展；**D14 重写并标注 R2 O9 的不成立部分**；D13 补 3 项；§5 补判据 14、15 |
| **A1 独立评审** | **字段无损 / schema / 端到端读写**（表 1、2、3，各覆盖一处） | **不通过**。模型标注 `auto/gpt-6.3-astra`；4 条最重要反例 | **已核 4 条：**① `schemaVersion=1` 但 A/B 结构不同，A `obj()` 严拒未知键（`schema.ts:38-52`），B 仅 JSON.parse + 类型断言（B `manuscript-store.ts:198-208`）→ B body 不能直写 A；② `storylineDigestOf` 漏 6/21 字段，尤其实验来源（B `digests.ts:65-89`）；③ A 冻结钩子缺失导致 pending/committed 风险（A `objects.ts:216-218`，B `manuscript-store.ts:439-503`）；④ `_get/_list` 只读误判（A `decorate.ts:86-100`，B `service.ts:101-155`） |
| **A2 独立评审** | **存储 / 并发 / 恢复**（表 1、2、3，各覆盖一处） | **不通过**。模型标注 `auto/gpt-6.3-astra`；4 条最重要反例 | **已核 4 条：**① 同一冻结钩子与 pending 版本问题；② `_get/_list` 会 reconcile 写盘；③ B 冻结/回滚未传 provenance（B `service.ts:437-455`）；④ `runCheckOp` 读 rev 后异步执行，`recordCheckResult` 无 baseRev/CAS（B `service-ops.ts:136-198`，`manuscript-store.ts:303-316`） |
| **A3 独立评审** | **A 侧回归 / 权限 / 工具注入**（表 1、2、3，各覆盖一处） | **不通过**。运行时模型 `group/auto-gpt-6-3-astra`（报告自报 `auto/gpt-6.3-astra`）；4 条最重要反例 | **已核 4 条：**① D16 与 §1.9 自相矛盾：A 已有草稿级句子匹配（`text-curator.ts:505-552` → `text-library.ts:486-506`），缺的是手稿对象+章节聚合；② 冻结/回滚 hook 风险；③ `_get/_list` 写副作用；④ `werden-math-referee` 的 `rolePermitsTool` 只收窄 `werden_object_*`，若手稿域实际选入且角色允许，`werden_manuscript_*` 写工具可能暴露（A `role-tools.ts:22-30`，B `service.ts:87-96`） |
| **A4 独立评审** | **跨版本、溯源恢复与 action 级权限**（表 1、2、3，各覆盖一处） | **不通过**。运行时模型 `ymjj/claude-opus-5-5`，明确不是 Astra。**已核 5 条新增反例：**① B v6 → A v7 与 A v7 → B v6 的兼容方向不同，后者预期抛 `UNSUPPORTED_SCHEMA`；② B rollback 不恢复 `sentence_provenance_json`；③ `saveUnifiedDraft` 在 §1.9 所列条件下双写章节溯源与 `manuscript_drafts`，迁移必须先定义唯一事实源；④ `matchedEntries` 不含 `SourceAnchor` 与不可变解析版本；⑤ `_version` 用 action 枚举复用工具名，而审批按工具名匹配，无法做 action 级区分 | **已逐条回源码核验；成立项已写入 §2.5、D16、D22 与 §8.1/§8.2；不计作 Astra** |
| **A5 独立评审** | **三表交叉复核：字段/存储恢复/权限副作用**（表 1、2、3，各覆盖一处） | **不通过**。运行时模型 `group/auto-gpt-6-3-astra`（报告自报 `auto/gpt-6.3-astra`）。**已核 3 条关键反例：**① `saveUnifiedDraft` 不是无条件双写，而是在课题/对象/章节 scope 与 legacy 草稿条件满足时写入，迁移仍须定义章节溯源与 `manuscript_drafts` 的唯一事实源；② 对已有 `manuscript_state` 行，B rollback 更新正文、摘要并递增 `rev`，不从目标版本恢复四类附属状态；缺行时新建空附属状态。checks 有读时 stale 投影，当前 `buildManuscriptDto` 不返回 `submission`（§2.3）；③ 在工具已注入、角色已授权且策略为 `restrict` 的场景，外部草稿摘要发生变化等条件满足时，`_get` / `_list` 的对账路径会写盘并推进修订号 | **已逐条回源码核验；成立项已写入 §2.3、D16、D21 与 §8.1/§8.2；计入 Astra** |
| **自查（v5）** | 判据 14 的 A 侧退化面 | — | `upsertObjectEdge`（A `index.ts:353-355`）对 active 来源写入 stamp；legacy `upsertEdge`（`facts.ts:582-593`）不写。缺少 `inputs` 时还要检查 `edge.stamp`，见 §3.2.1.1。 |

**评审义务进度（每个环节至少 3 份独立 Astra 评审）**：

| 表 | 历史记录（不计入本轮） | 本轮独立报告 | 其中运行时确认 Astra | 评审结论 |
|---|---|---:|---:|---|
| 表 1 · 字段 | 首轮独立报告、R1 | 5（A1–A5） | **4**（A1、A2、A3、A5） | 不通过 |
| 表 2 · 存储 | 历史咨询 2 轮、R2 | 5（A1–A5） | **4**（A1、A2、A3、A5） | 不通过 |
| 表 3 · 工具 | R3 | 5（A1–A5） | **4**（A1、A2、A3、A5） | 不通过 |

**v5.4：评审数量达标，实施条件未满足。** A1–A5 是跨表抽查，不是对每行的五次验收；历史第 3 轮是全表流程建议。判据 6 仍未过，不能据此删表、删工具或改 schema。

---

## 7. 移植前置依赖清单（第 3 轮评审要求，v2 新增）

**为什么需要这张表**：§0.1 证明这是「移植」不是「合并」。第 3 轮评审指出，文档已暴露基线差异，却仍在给「留/砍」结论——**正确做法是先把 B 的代码按依赖分三类，只有第三类可以先落地**。

### 7.1 第一类 · 必须先移植（缺了则第二、三类无法运行）

| 项 | A 现状 | B 实现 | 被谁依赖 |
|---|---|---|---|
| 对象工程 API：`snapshotProjectTree` / `inspectProjectWithBytes` / `reconcileExternalDraft` / `scanProjectFiles` / `snapshotDraftSync` / `ensureManuscriptState` | ❌ 6 个全无 | B `objects.ts:507 / 567 / 532 / 607 / 523`；`ensureManuscriptState` 在 B `index.ts:369` | `compile-service.ts` / `service-ops.ts` / `service.ts` / `_version` / `_file` / `_get` / `_list` |
| 目录级 Merkle `contentDigest` | ❌ A 只有单文件 `docHash` | `objects.ts:670-677` | 同上 + `_check` 的 `FIGURE_ASSET_DRIFT` |
| 生命周期钩子 `onPrepare` / `onCommitted` | ❌ 0 命中 | `objects.ts:37-40`；注册于 `index.ts:291-292` | 冻结前快照 pending 版本、外部写盘后 reconcile |
| 多文件原子批处理 `writeProjectFiles` | ❌ A 的 `werden_object_write_file` 一次一个 | `objects.ts:691-735` | `_file` / `_create` |
| **结构化文档适配层**（B 侧完全没有） | ✅ A 有 `object-docs/` + `object-tools-policy.ts` | ❌ B 全仓 0 命中 | **所有读 `ManuscriptBodyV1` 的模块**——B 的 `body_json` 与 A 的 `manuscript.json` 需要一层双向适配才能共存 |
| **`entryMatchesVenue`**（v4 新增） | ❌ A 全仓 0 命中 | B `shared-recall-tools.ts:135` | B 的 `werden_text_recall` venue 加权召回与 `venueMatchedCount` |
| **`recallTextMaterials` 自由函数 + `TextRecallQuery` 的 3 个新字段**（v4 新增） | ❌ A 无此自由函数；等价能力是 `SqlTextLibraryStore.recall` 方法（`text-library.ts:426`）。`TextRecallQuery` 缺 `venue` / `preferredPaperIds` / `allTopics`（A `materials.ts:408-419` vs B `:373-386`） | B `shared-recall-tools.ts:12,156` 从 `@werden-science/dsh-workspace` import | B 的 4 个召回工具；venue 加权召回 |
| **`OutlineSectionDto` 的 12 个字段**（v5 新增，R1 O10） | ⚠️ A 侧未逐字段核对 | B `manuscript.ts` outline 子树 | `applyOutlineProposal`（`edit-proposals.ts:331`）、`outlineDigestOf`（`digests.ts:96-117`，覆盖全部 12 字段）、`computeOutlineStaleness` |
| **版本化列迁移框架 / 备份触发**（v5 新增，R2 O7） | ❌ A 无框架：侧表靠 `CREATE TABLE IF NOT EXISTS`，全仓只有 3 处手写 `ALTER`（`evidence.ts:19` / `material-ingest-store.ts:72-74` / `facts.ts:155`）外加 `facts.ts:257` 的 `DROP TABLE`；**A 的备份只在版本变化时触发（`facts.ts:143-151` `VACUUM INTO`）** | B 加 7 张表到 v7 | **加表本身不触发备份**——升级后的首次崩溃存在状态丢失风险，但是否丢失全部稿件状态取决于崩溃时机、SQLite 持久化和既有备份；当前没有自动回滚路径。这是「第一类」而非「可独立搬运」的原因：框架必须在加表之前存在 |
| **A 的 `ObjectStore` 恢复器覆盖**（v5 新增，R2 O8） | ❌ A 的 `state()` 只调 3 个恢复器（`recoverDraft` / `recoverFreeze` / `recoverRollback`，`objects.ts:111`）；A 的构造器只物化 pending 对象（`:45`） | B 调 4 个（`objects.ts:353-356`，多 `recoverProjectWrite`）；B 的构造器扫全部对象目录的 4 类日志（`:196-205`） | B 的 `.project-write.json`（`objects.ts:810`）在 A 无恢复器 → 崩溃后写盘状态不可恢复 |

### 7.2 第二类 · 必须重新设计（不能照搬，也不能先落地）

| 项 | 为什么不能照搬 | 决策点 |
|---|---|---|
| `manuscript_state.body_json` | A 的 `draft/manuscript.json` 与它**不是同一份数据的两个副本**——B 无结构化文档层，两者是互不知晓的两套存储。删任一方前必须先有 canonical manuscript state 设计。**v5 补（R1 O3）：A 有两个读面且投影不同**——`parseDocument` 返回 `{...deriveBodyFromDoc(kind, doc)}`，稿件只投影 **8 个字段**（`object-docs.ts:88-97`），完整 11 字段只在 `draft/manuscript.json`；`werden_object_inspect` 仅在传 `includeStructuredDoc` 时才附 `structuredDoc`（`object-tools.ts:73,75`）。这证明存在两个不同的读取投影，不等于存在两份权威状态；**canonical state 必须指定「哪个读面是权威、其他读面如何从它派生」**，否则同一个对象在两条读路径下返回不同内容 | **D6（最高优先级）** |
| **A 的 schema 无 nullable codec**（v5 新增，R1 O1） | 逐个核过 A 的 13 个 codec：`text:12` / `num:13` / `bool:14` / `count:15` / `fraction:16` / `positive:17` / `hash:18` / `values:19` / `array:22` / `dict:32` / `obj:38` / `scalar:55` / `metric:56` —— **没有一个接受 `null`**；`record()` 在 `schema.ts:29` 也拒 null。而 B 的 `manuscript.ts:93-431` body 子树有 **40 处 `\| null`** 声明。**不能逐字照搬**：只有实际写入 `null` 的字段会触发失败，字段缺省或有效值不等价于 `null`。必须逐字段决定：给 A 加 `nullable()` codec，还是把 B 的 null 语义改成「字段缺省」并补迁移测试 | **D7** |
| **A 的 `obj()` 硬拒未知键**（v5 补，R1 O2） | `schema.ts:49-51` 遇到未知键返回 `'known field'` 错误。B 的 6 个顶层字段 + 23 个子字段要落点，**且 `textEntrySchema` 在 `additionalProperties: false` 下新增了 `venue`，不向后兼容**（表 3.3.2） | D7 |
| **A 对 `draft/` 有 2 MiB 硬限**（v5 新增，R1 O4） | A 在 4 个点执行大小校验（`objects.ts:39,63,160,177`）；**B 对 `body_json` 零大小校验**。移植后必须决定：稿件正文（LaTeX + 图表引用 + 溯源）是否会超 2 MiB，超了是抛错还是分片 | D6、D7 |
| **4 个 SQLite 列不在快照里**（v5 新增，R1 O11） | `checks_json` / `proposals_json` / `sentence_provenance_json` / `submission_json`（`manuscript-store.ts:132-135`）在 `.werden/werden.db`，**不在 `draft/`**；A 的 `saveVersion` 只 `cpSync(this.folder(dir,'draft'))`，**冻结永远捕获不到这 4 列** → 冻结一个版本后回滚，检查结果 / 提案 / 句级溯源 / 投稿状态全部与该版本脱钩。**这直接决定 canonical state 把这 4 类数据放在文件还是数据库** | **D6**、D20 |
| ~~**回滚后 checks 静默陈旧**~~（v5 曾按 R1 O11 写入，**回源码核实后撤回**） | ~~回滚把 `body` 换回旧版本，但 `checks_json` 里的结果仍带旧 `baseRev`~~——**不成立**。`onObjectCommitted` 的 rollback 分支（`manuscript-store.ts:535-541`）把 `rev` +1；checks 的 `status` 是**读时派生**的（`projectChecksMap`，`service-helpers.ts:34-44,262`），库里的 `'fresh'` 只是未投影的原始值（`checks.ts:106,293,416,447` 硬编码）。**回滚后旧 check 必然被投影成 `stale`**。**真正残留的缺口是 D14 的第 ② 条**：`runCheckOp` 的即时返回值不在锁内，会对模型谎报 fresh | D14 |
| `rev` + `draftRevision` 双锁 | **v5 按 R2 O9 重写，但 R2 O9 的核心论断经核实不成立**。**成立的部分**：v4 写的「两把锁互相饿死」方向反了；A 的 `writePayload` 递增 `draftRevision` 但对 `manuscript_state.rev` 一无所知，**A 侧 `onCommitted` / `onPrepare` 全仓 0 命中**，而 B 的 `rev` 推进来自 `reconcileDraftInLock` 的 `reconcileDigest(..., {bumpRev:true})`（B `objects.ts:551`）与 `onObjectCommitted`（`manuscript-store.ts:451-475`、`:535-541`）——**照搬 B 的 service 而不移植钩子，A 侧写入永远不让 checks 变 stale**；`runCheckOp`（`service-ops.ts:136`）不在 `runInSyncedLock` 内（该锁的 5 个调用点是 `service-ops.ts:107,207,246` 与 `service.ts:225,418`）。**不成立的部分**：R2 说「`checks` 永不失效、失效只靠 `runGateCheck` 的 `baseRev !== rev` 比较」——错，`projectChecksMap`（`service-helpers.ts:34-44,262`）对全部 4 个键做**读时投影**，陈旧不落库。**「三个绕过 `rev` 的写入器」也要打折**：`saveProposals`（`:318-330`）的 3 个调用点（`service-ops.ts:235,270,380`）**全在 `runInSyncedLock` 内**；`updateSubmission`（`:401-412`）零调用点（已核）；只有 `recordCheckResult`（`:303-316`，无 `baseRev` 校验、无 CAS）是真缺口。**验收标准**：① 移植钩子后，A 侧写入必须让 checks 投影为 stale；② `werden_manuscript_check` 返回给模型的结果**必须是投影后的 `status`**，不能返回 `runCheckOp` 的原始对象（并发下会谎报 fresh，`tools.ts:180` 直接返回该对象） | **D14** |
| **摘要的覆盖面与缓存**（v5 新增，R2 O4/O5/O6） | ① `storylineDigestOf` 只覆盖 **15/21** 个 `StorylineFigurePlan` 字段，**未覆盖的含溯源字段 `sourceExperimentIds` / `sourceExperimentEntryIds`——改图的实验来源，陈旧机制不报警**；② B 的摘要带 **stat 缓存**（`objects.ts:645-648`：`size` + `mtimeNs` 不变就复用旧 sha256）→ 可能漏内容变化，而 A 的 `inputStamp` 每次重算；③ B 的摘要**不覆盖 `builds/`**（`scanProjectFiles` 只走 `draft/`）→ 构建产物可被改/删而摘要不变，`readBuildPdf` 静默返回 `undefined`；④ `checkTree`（`:154`）用 `PROJECT_LIMIT` 拒特殊文件，而 `scanProjectFiles`（`:639`）静默跳过 → **摘要与冻结内容可能来自不同来源** | D15、D20 |
| **`stableJson` 与 A 的 `inputStamp` 不可比**（v5 新增，R1 O5） | `stableJson`（`digests.ts:18-29`）滤 `undefined`、键排序、数组 `undefined→null`；A 的 `inputStamp` 是**原始字节** `createHash('sha256').update(readFileSync(path))`（`objects.ts:64`）。**复现不了 `stableJson` 的字节序，所有摘要作废**——这是 D15 移植的硬前提，未验证 | **D15** |
| **路径 / 命名 / 符号链接规则不兼容**（v5 新增，R2 O2/O3） | ① A 的 `safeRelPath` 段字符集 `/^[\w-][\w.-]{0,127}$/`（**`\w` 不含中文与空格**）+ `maxDepth = 4`（`object-paths.ts:5-6`）；B 的 `safeProjectPath` 无深度限制 → **B 写出的 `sections/引言.tex` 或 5 层深路径，在 A 的 `saveVersion` 下抛 `INVALID_NAME`**；② 两侧冻结均限制 5000 条目、512 MiB；③ B 摘要扫描跳过并列出符号链接，但冻结时两侧都拒绝；A 还拒绝硬链接（见 §3.2.3.1） | D6、D20 |
| 版本冻结 / 回滚 | **两侧都要改**（表 3.2.1.1）：B 的冻结日志不带 `body` / `inputs`；普通冻结可能继承旧 provenance，回滚生成新版本时不传本次来源（表 3.7 O5）；**A 的 `recoverRollback` 在回滚后清空 `inputs`（`objects.ts:226`）→ 上游没变也误报 `content_changed`**（`body` 不受影响，见表 3.2.1.1；**v5 更正：不是 `untracked`，`directStale` 会回退到 `edge.stamp`**）；回滚目标版本会被 `validateObjectDocument` 重新校验。**v5 补（R2）**：B 的 `.project-write.json` 在 A 无恢复器；**`.rollback.json` 键名不兼容**（A 写 `targetVersion` 读 `j.targetVersion`，B 写 `target`；A 的 `recoverRollback` 只校验 `token`/`revision`/`version`，B 的日志能通过校验但 `j.targetVersion` 是 `undefined`，壳里留下 `"undefined"` 字符串键且**不报 `OBJECT_RECOVERY_REQUIRED`**）；**A 的 `saveVersion` / `rollback` 不调 `onPrepare` / `onCommitted`，而 B 的 `listVersions`（`manuscript-store.ts:577-589`）不过滤 `state` → 查询会返回带状态的 pending 行，调用方须排除未提交版本** | D9、D13、D20 |
| **`interruptRunningRuns` 只有一个调用者**（v5 新增，R2 O10） | `manuscript-store.ts:705-718` 的唯一调用者是 `ManuscriptService` 构造函数的 `reconcileOnRestart()`（`service.ts:85`）→ **旧版本重开后 `running` 行永久卡住**，且幂等去重（`session-tasks.ts:129-135`）把它们当已完成。移植后必须决定：冻结/回滚是否也要调它 | D14、D20 |
| 工具注入通道 | B 走 `registerSpecialistDomain`，绕过 A 的 `objectTools()` 内部的 `readonly` 收窄与 `checkDocumentChange`；**且 B 的 14 个工具全注入 `werden-manuscript`、无 `extendsPreset`**，A 有只读的 `werden-manuscript-audit` 领域 | D12、D22 |
| **只读判定**（v4 新增） | `werdenReadToolRe`（`decorate.ts:86`）是名字级正则，`_get` / `_list` 匹配但有写副作用（`draftRevision++`、写盘）。**v5 补：该判定只在 `policy === 'restrict'` 时被查（`decorate.ts:236,329`）**，所以风险不是「无审批」而是「只读权限档位被突破」 | D21 |
| **B 的 `listManuscripts` 是 N+1**（v5 新增，R2 O11） | `service.ts:101-113` 对 `listManuscripts` 的每一行调 `getManuscript` | 移植时顺手改，不是阻塞项 |

**第二类未定之前，不得接工具入口。** 理由：接了入口就等于开放了绕过 `objectTools()` 内部治理的写入路径（D12），且已注入、角色允许的 `_get` / `_list` 在 `restrict` 下可能因摘要漂移推进修订号（D21）。

### 7.3 第三类 · 可独立搬运（不碰第一、二类，可先落地）

**判据**：不读 `manuscript_state`、不调 7.1 的 8 项、不依赖 `ObjectStoreHooks`、不写对象 `draft/`。已逐个核过（表 2.7 的「无」耦合组）：

| 模块 | 行数 | 依赖 |
|---|---:|---|
| `tex-parse.ts` / `tex-body.ts` | — | 纯函数，字符串入字符串出 |
| `proposal-locate.ts` / `edit-proposals.ts` | — | 纯函数（`edit-proposals.ts:96` 数值多重集合差异） |
| `journal.ts` | — | 纯种子数据（**v4 修正：`venue.ts` 已移出本类**，见下） |
| `compile.ts` / `compile-env.ts` / `synctex.ts` | — | 纯函数 + 子进程调用 |
| `project-import.ts` / `zip-reader.ts` | — | 纯函数，路径穿越校验 |
| `checks.ts`（453 行） | 453 | 读 `ManuscriptBodyV1`——**类型待 D7**，但函数体本身不碰存储。**注意：它调 `evaluateVenueLimits`（`:402` 传整个 `input.body`），而 `venue.ts` 另有 9 处 `body.` 读取**——`venue.ts` 不是纯函数层的一部分，它读 body |
| `digests.ts` / `storyline.ts` | — | 同上。**`digests.ts` 承载 O1 的整套确认/摘要/陈旧机制（`computeOutlineStaleness` / `computeStaleFlags`），`storyline.ts` 读 figure 对象的 `body.preflightPass`（无类型）——这两个不是「纯函数」，依赖 D15 / D6** |

**不在此列**：`session-tasks.ts` 虽只依赖 `manuscript_runs` 单表，但该表在 A 侧不存在（表 2.1 第 6 行），**属第一类**。`review-rubric.ts` 待 D1。**`digests.ts` / `storyline.ts` / `venue.ts` 读 body 或 figure 对象，v2 误列为「可直接搬」，v3 移出第三类。**

**注意**：`checks.ts` / `digests.ts` / `storyline.ts` 虽不碰存储，但读 `ManuscriptBodyV1`。**在 D7（A 的 schema 开不开口子）定稿前，它们的输入类型无法确定**——可以先搬函数体，不能先定签名。

### 7.4 落地顺序建议（v5 按 R1 / R2 重排）

1. **先写 canonical manuscript state 设计**（D6 + D7 + **D15**）——这是所有其他决策的前置。**v5 明确它必须回答的 6 个问题**（R1/R2 各自独立指出的）：① 权威读面是哪一个（A 有两个读面，稿件只投影 8 字段，完整 11 字段在 `draft/manuscript.json`）；② `checks` / `proposals` / `sentenceProvenance` / `submission` 这 4 类数据放文件还是数据库，逐类定义随版本恢复、失效或重算的规则（现有快照不含四列，见 §2.3）；③ null 语义（A 无 nullable codec vs B 的 40 处 `| null`）；④ 2 MiB 单文件上限对稿件正文够不够；⑤ 路径规则（中文路径与 4 层深度上限）与符号链接策略取哪一侧；⑥ 摘要口径——`stableJson` 与 A 的 `inputStamp` 不可比，必须先定一套
2. **先修 A 侧既有缺陷**（v4 新增）：`recoverRollback` 回滚后清空 `inputs`（表 3.2.1.1；**v5 更正后果：是误报 `content_changed`，不是 `untracked`，只有 `edge.stamp` 也缺失时才可能是 `untracked`**）+ 补崩溃恢复测试。**这不是移植引入的，不修则第 6 步的迁移验收测不出来**
3. **先补版本化列迁移框架 + 备份触发**（v5 新增，R2 O7）：A 无框架，加 7 张表不产生备份。**必须排在加表之前**，否则不能保证升级中断后可恢复；不能由缺少自动备份推断必然丢失全部状态
4. 补 A 的对象工程层（7.1 的全部项 + 目录摘要 + 钩子 + `recoverProjectWrite`），带测试。**v5 更正口径：不是「8 项」，是 16 方法 + 1 模块级导出（`safeProjectPath`）+ 1 构造参数（`hooks`）+ 1 端口字段（`manuscripts`）；`scanProjectFiles` 是 private 不可移植；`ensureManuscriptState` 在 service 不在 store**（表 2.6）
5. 搬第三类纯函数（7.3），`checks.ts` 等先搬函数体、签名留空
6. 先按 D21 区分纯读和显式写入，再按 D22 限定读写域和角色白名单；按 D9 核对新工具名与 `_version` 两个动作所需审批级别。接入口前补权威字段保护，并按 D14 防止检查结果过期和晚到覆盖。
7. 执行 §2.5 的 11 项验收、§2.2 的 5 项 `body_json` 迁移验收及 D14 并发用例（旧结果不得覆盖新结果，返回状态必须与实际修订一致）。
8. **后续各环节独立送审**：每个环节至少 3 份独立 Astra 评审，覆盖数据无损、存储恢复、工具权限和 A 侧回归。本轮三表的报告不得挪作后续设计或实现的评审。

**第 1 步不做，第 2–8 步都会返工。第 3 步必须早于第 4 步的加表动作。**

---

## 8. 版本与送审状态

**当前版本：v5.4**。本轮跨表评审及源码复核已登记；未取得修订稿通过结论。

### 8.1 版本沿革

| 版本 | 日期 | 变更 | 送审状态 |
|---|---|---|---|
| v1 | 2026-12-11 | 三张表初稿 | 表 2 第 1 轮 Astra「不通过」；表 1 / 表 3 评审方超时失败 |
| v2 | 2026-12-11 | 表 2 逐列裁决；表 3 整体重写；补 §0.1 基线发现、§7 移植清单、§8 冻结声明 | 表 2 第 2 轮 Astra「不通过」→ 整改；第 3 轮 Astra 要求「从表格裁决切到迁移前置条件」→ 整改 |
| v3 | 2026-12-12 | **表 1 按独立 subagent 评审重写**（12 条事实错误 + 8 条遗漏 + 8 条过度简化，逐条核实成立）；新增 1.1.1–1.1.3 / 1.6.1 / 1.8 / 1.9；修正 1.4 / 1.5 / 1.7；新增 D15–D19；修正 D3 / D4 / D10；§7.3 移出 3 个误列模块 | R3 针对本版的表 3 评审「不通过」 |
| v4 | 2026-12-12 | **表 3 按 R3 独立评审重写**（6 事实错误 + 9 遗漏 + 5 过度简化，逐条核实；**O8 不成立**）；判据四关扩为**六关**；新增 3.1.1–3.1.3 / 3.2.1.1 / 3.2.2.1–3.2.2.2 / 3.2.3.1 / 3.3.1–3.3.6 / 3.4.1 / 3.7；新增 D20–D22；**修正 D9 / D11 / D12 / D13**；§5 补判据 13；§7.1 补 2 项；§7.2 补 1 项；§7.4 插入「先修 A 侧既有缺陷」 | R1、R2 针对本版评审「不通过」 |
| v5 | 2026-12-12 | **按 R1（8 事实错误 + 11 遗漏 + 10 过度简化）与 R2（6 事实错误 + 9 遗漏 + 4 过度简化）重写**。**R1 推翻 3 条**：1.9「A 没有句级溯源」与源码相反（A 有完整 5 条链路）；1.3「ID 空间不同」是错的（两侧共用类型/表/SQL）；1.5 `preflightPass` 不是字段名不匹配（B 的 `Shell.body` 恒 `{}` 使其恒 `null`，A 反而更强）。**R2 推翻 1 条（我自己 v4 写的）**：3.2.1.1「回滚后 `untracked` 且无法自愈」是错的。**表 1**：1.3 / 1.5 / 1.9 重写；1.8 拆为 1.8.1–1.8.5；D15 拆档。**表 2**：2.3 / 2.5 / 2.6 重写（用例 2 改为「在 A 侧不可达」；工程面改为 16 方法 + 1 导出 + 1 构造参数 + 1 端口字段；`scanProjectFiles` 是 private）。**表 3**：3.2.1.1 更正 `edge.stamp` 回退；D13 补 3 项。**§4**：**D14 整条重写**（根因方向反了）、D5–D8 扩展。**§5**：判据 1 / 3 / 5 / 6 / 8 / 11 / 12 补 R1+R2 条目；**新增判据 14「A 侧既有能力是否退化」、判据 15「路径/命名/符号链接策略是否逐条兼容」**；已知缺口新增 3 条（含评审矩阵缺「A 侧回归」视角）。**§7**：7.1 补 3 项；7.2 补 9 项；7.4 重排为 8 步（新增「先补版本化列迁移框架 + 备份触发」，必须早于加表） | **历史三份独立评审已完成**；**v5.1 源码复核又推翻了评审自己的两条意见**（R2 O9 核心论断、R1 O11 子项，均关于 checks 陈旧机制——`projectChecksMap` 是读时投影，陈旧不落库） |
| v5.1 | 2026-12-12 | 复核历史评审，区分 checks 存储值、读时投影与即时返回值 | 撤回 R2 O9 核心论断和 R1 O11 的一个子项 |
| v5.2 | 2026-12-12 | 纳入 A1–A3：schema、摘要遗漏、冻结钩子、并发与角色隔离 | 三份均不通过 |
| v5.3 | 2026-12-12 | 纳入 A4：双向版本兼容、句级溯源版本绑定、D21 → D22 与审批粒度 | A4 不通过；非 Astra |
| v5.4 | 2026-12-12 | 纳入 A5：条件双写、四类附属状态回滚、已授权查询的写副作用；核定模型、统一计数并纠正链接与限额说明 | A5 不通过；三表各有 4 份 Astra 覆盖，不代表整改后已通过 |

### 8.2 固定视角与新增独立评审

| # | 视角 | 重点找什么反例 | 状态 |
|---|---|---|---|
| **R1** | 数据无损与 schema 迁移 | 表 1 的字段映射有没有丢字段；表 1.8 的确认/摘要机制有没有漏项；`body_json` 与 `manuscript.json` 的 5 条验收够不够；canonical state 设计缺了什么 | **已完成 → 不通过 → v5 整改**（8 E + 11 O + 10 S；E1–E8 已核；O11 部分不成立，见 §6） |
| **R2** | 存储、崩溃恢复与版本兼容 | 表 2.5 的 3 条用例够不够；`recoverFreeze` / `recoverRollback` 与 B 的冻结路径共存（D13）；`rev` / `draftRevision` 交互（D14） | **已完成 → 不通过 → v5 整改**（6 E + 9 O + 4 S；E1–E6 全部成立；**O9 核心论断经核实不成立**；E4 推翻 v4 自身结论） |
| **R3** | 工具注册、权限与治理边界 | 表 3 的四关判据有没有漏；D12 的注入通道；D9 的确认门禁；D11 的白名单并集 | **已完成 → 不通过 → 表 3 重写为 v4**（6 E + 9 O + 5 S；O8 不成立） |
| **A1** | **字段无损 / schema / 端到端读写** | 表 1 的 schemaVersion、字段迁移、摘要；表 2 的冻结钩子；表 3 的 `_get/_list` | **已完成**（模型标注 `auto/gpt-6.3-astra`）→ 4 条已核发现，已整改 |
| **A2** | **存储 / 并发 / 恢复** | 表 1 的摘要覆盖；表 2 的 pending/committed；表 3 的 `_get/_list` 与检查并发 | **已完成**（模型标注 `auto/gpt-6.3-astra`）→ 4 条已核发现，已整改 |
| **A3** | **A 侧回归 / 权限 / 工具注入** | 表 1 的句级溯源；表 2 的冻结 hook；表 3 的 referee/domain 权限 | **不通过**（`group/auto-gpt-6-3-astra`）；已核 4 条 |
| **A4** | **跨版本、溯源恢复与 action 级权限** | 表 1 的版本绑定与条件双写；表 2 的 v6↔v7 和 rollback；表 3 的 `_version` 审批与 D21→D22 依赖 | **不通过**（`ymjj/claude-opus-5-5`，非 Astra）；已核 5 条 |
| **A5** | **跨表一致性** | 表 1 的课题与章节范围；表 2 的四类附属状态；表 3 的 `restrict` 查询与条件写入 | **不通过**（`group/auto-gpt-6-3-astra`）；已核 3 条，见 §1.9、§2.3、§3.2.2.1 |
| **R4（建议补）** | **A 侧回归深审**（v5 自查发现的缺口） | A 现有的结构化文档层被 B 的工程层侵入后会怎样：`obj()` 硬拒未知键与 B 的 40 处 `\| null`；2 MiB 上限与稿件正文；`safeRelPath` 的中文/深度限制与 LaTeX 工程；`OBJECT_LINK` 与 B 的符号链接跳过；A 的 `inputStamp` 与 B 的 stat 缓存 | **未开** |

**评审后判据本身被扩展两次**：四关 → **六关**（R3：+原子性/崩溃恢复等价、+注入面/只读判定等价）→ **八关**（v5：+A 侧既有能力不退化、+路径/命名/符号链接策略逐条兼容）。**判据随评审增长是这份文档的主要产出**——三张表的裁决本身反而是次要的。

### 8.3 当前状态

- **评审覆盖已达标**：本轮共 5 份跨表独立报告，其中 A1、A2、A3、A5 为 Astra，各表均有 4 份覆盖。A4 为非 Astra。五份报告均为「不通过」，未对 v5.4 作通过背书。
- **已按源码修正文档**：A 有句级匹配，B 有条件地双写；回滚不恢复四类附属状态，检查结果可投影为 stale，但新结果仍可能被晚到的旧检查覆盖；已授权的查询可能因初始化或对账而写入。迁移、恢复、并发和权限用例均未据此判为通过。
- **本文件仍不得作为实施依据**：判据 6「结论可执行」未过，依赖 D5 / D6 / D7 / D12 / D13 / D14 / D15 / D20 / D21 / D22。
- **下一步是 §7.4 第 1 步**：写 canonical manuscript state 设计文档（D6 + D7 + D15，并回答 §7.4 列出的 6 个问题），写完同样送至少 3 份明确标注 `auto/gpt-6.3-astra` 的独立评审。
- 冻结期内只允许小修；出现结构性新发现则重新编号并重新送审。
