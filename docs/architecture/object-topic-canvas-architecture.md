# Object–课题–画布–会话 统一架构设计方案

本方案将你拍板的五项核心决策收敛为一套自洽的领域模型、落盘结构与前端投影契约，用于统一指导 `Werden-Science`（Host 数据层 / 编排层 / Bridge）与 `Agent-UI`（`block-research-workbench`）的后续演进。

> [!IMPORTANT]
> **五大拍板基石（本方案唯一准则）**
> 1. **节点 === Object（严格限定为阶段性科研产物）**：画布节点与 `Object` 是同一个实体（同一主键 `objectId`），画布只是 `Object` 及其关系的实时可视化投影；公共文献库（单篇 `paper`、拆解素材 `material`、原文锚点 `anchor`、术语 `glossary`）属于**底层公共资产池（Asset）**，**不算 Object，也不上画布**。
> 2. **双层存储与按需可读导出**：`Object` 唯一真身存放在 `<UserScienceRoot>/objects/<objectId>/`（版本化文件）+ `.werden/werden.db`（轻量元数据与关系图）；`<UserScienceRoot>/topics/<topic-slug>/` 平时不双写，仅作**按需导出的人类可读课题交付包目录**。
> 3. **跨课题同时支持 A / B 双模式**：既支持**模式 A**（不同课题的两个 Object 跨课题连线，在单课题画布边缘渲染为半透明「外部幽灵引用卡」），也支持**模式 B**（同一个活 Object 同时挂载到多个课题，共享同一份内容与版本演进，在各课题画布拥有独立坐标）。
> 4. **首次打开必建课题，会话只挂课题、不挂节点**：所有会话（Session）一律归属具体 `topicId`（取消 `topicId = null` 的游离家会话，也取消 `Session ↔ Node` 归属绑定）。会话与 Object 之间通过**输入侧 `@Object` 上下文引用**与**输出侧版本溯源指针**松耦合联动。

---

## 1. 核心概念边界与本体划分

全系统严格区分 **4 类核心概念**，彻底消除当前代码里 `CanvasNode` 与 `ObjectRef` 双表双 ID 割裂的问题：

| 概念 | 本质定位 | 包含范围 | 生命周期与可见位置 |
| :--- | :--- | :--- | :--- |
| **公共资产池 (`Library Asset`)** | 跨课题全局去重的**原材料与引文证据底座**（**非 Object**） | `paper`（单篇论文 PDF 与题录）、`parse_run / block / anchor`（解析块与 `SourceAnchor`）、`material`（从论文拆出的原图/原表/方法切片）、`glossary`（术语） | 永不上画布；在「素材库」瀑布流、对话 `[[cite:anchorId]]` 引用胶囊及右栏文献/素材预览页中消费 |
| **科研对象 (`Object`)** | 经过加工沉淀的**阶段性科研产物**（**`Object === 画布节点`**） | **固定 8 类**：`survey`（文献调研报告）、`idea`（科研构想）、`experiment`（实验方案与记录）、`dataset`（阶段数据集/工况表）、`figure`（自产科研图表）、`manuscript`（论文手稿）、`patent`（专利交底书）、`deck`（学术演示 PPT） | 全局唯一 `objectId`；可挂载到 `1..N` 个课题画布上成为节点，点击在右栏打开对应类型的专属详情页 |
| **课题 (`Topic`)** | 某项研究工作的**作用域容器与上下文边界** | 挂载 `0..N` 个 `Object`（多对多）+ 拥有 `1..N` 个 `Session`（一对多） | 进入工作台先看「全部课题」，由用户选定课题 |
| **画布 (`Canvas`)** | **纯视图投影**（无独立存储文件或表） | **单课题画布**：当前课题挂载的 `Object` + 内部边 + 模式 A 外部幽灵卡<br/>**多课题总览画布**：所有 `Topic` 容器及由底层跨课题边/共享对象自动折叠出的课题连线 | 随 `werden.db` 图状态实时投影渲染 |

> [!NOTE]
> **易混点澄清：`library/materials` 里的图 vs `figure` Object**
> 从别人 PDF 论文里通过 MinerU 拆解出来的图片属于 **`material`（公共素材资产，不上画布）**；而在推进课题过程中，由实验数据或绘图引擎（如 `werden_plot`）生成的阶段性成图产物属于 **`figure` Object（阶段性科研产物，可上画布参与 `experiment --derives--> figure --evidences--> manuscript` 演进链）**。

---

## 2. 物理落盘与数据库模型（`<UserScienceRoot>`）

### 2.1 文件系统目录分工

```text
<UserScienceRoot>/                    # 所有 Werden 会话共享的唯一 DSH workspace 目录
├── .werden/                          # 系统控制面（对会话文件读写工具加写保护守卫）
│   ├── manifest.json                 # 布局版本与 schema 声明
│   ├── werden.db                     # 权威结构化事实库（SQLite WAL + .writer 单写者租约锁）
│   ├── dossier/                      # 个人科研画像
│   ├── agents/                       # 智能体团队配置与修订记录
│   └── indexes/                      # 可随时从事实库重建的检索索引（FTS5 / Sidecar）
├── library/                          # 【公共资产池 · 非 Object · 不上画布】
│   ├── papers/<paperId>/             # paper.json · source.pdf · parse/<parseId>/（不可变解析产物）
│   └── materials/<materialId>/       # 从文献提取的图表/方法素材资产
├── objects/                          # 【8 类阶段产物 Object 的唯一文件真身 · 与课题路径解耦】
│   └── <objectId>/                   # UUID 目录：跨课题共享或课题改名时路径永久稳定
│       ├── object.json               # 对象壳（id, kind, status, draftRevision, currentVersion, provenance）
│       ├── draft/                    # 当前工作稿（如 report.md, idea.md, main.tex, plot.py）
│       ├── versions/                 # 冻结的不可变阶段版本快照（1/, 2/, ... 支持对比与一键回滚）
│       └── assets/                   # 该阶段产物专属附件与渲染文件（如 figure.svg, result.csv）
├── working/                          # 【Tier 1 过程文档 · 非 Object · 默认不上画布】
│   └── <topicId>/<docId>/            # 推导、笔记、日志、STATE、结论卡与登记文件；由工具体写入
├── topics/                           # 【按需导出的人类可读课题交付包 · 平时绝不双写】
│   └── <topic-slug>/                 # 用户触发「导出课题交付物」时，按当前课题挂载对象生成可读目录
│       ├── 00-课题总览.md
│       ├── 01-文献调研-高超声速前缘热流机理.md
│       └── 02-科研构想-展向非均匀钝化方案.md
└── schedules/
```

### 2.3 过程文档（Tier 1）与正式 Object（Tier 2）

会话里的长内容不必都变成画布节点。系统把内容分成两层，物理隔离、工具分离：

| 层 | 位置 | 地址 | 谁写入 | 上画布 |
| --- | --- | --- | --- | --- |
| **Tier 1 过程文档** | `working/<topicId>/<docId>/<filename>` | `werden:doc/<docId>` | `werden_doc_upload` / `werden_doc_manage` | 否 |
| **Tier 2 正式 Object** | `objects/<objectId>/` | `werden:<kind>/<objectId>` | `werden_object_*` | 是 |

- **Tier 1 的用途**：推导长文、调研比对草表、实验排错日志、活页 STATE、结论卡，以及登记的工作区文件。文档有稳定 ID、可按行读取、可做全文检索，并且跨会话、跨分身可读；每轮把「置顶/最近的目录 + 活跃 STATE」注入上下文，正文按需用 `werden_doc_search` 读取，因此不依赖聊天记录也不会在 Compaction 后断链。
- **三条硬边界**：
  1. `werden_doc_*` 与宿主 `present` **永不写入** `objects/`；上传和声明都不会创建画布节点。
  2. `werden_object_*` **永不写入** `working/`。晋升为正式 Object 时，模型先读文档正文，再调 `werden_object_create(initialPrimaryText=…)`。
  3. `werden_doc_manage` 只写关联元数据（`linkedObjectId`），不改正文、不建节点、不上画布。
- **卡片**：`werden_doc_upload` 在 `present: true` 时输出 `werden:doc/<id>` 卡片；`werden_object_write_file` / `werden_object_freeze` 自出 `werden:<kind>/<id>` 卡片；宿主 `present` 声明的文件由投影层兼容为轻量文件卡片。三者都只是入口，点击进入右侧详情栏。
- **治理**：正文与登记文件都过密钥扫描；`state` 类每课题每 scope 只允许一份活跃文档（≤60 行）；写入使用乐观锁 `revision`；删除只做归档。

### 2.4 正式 Object 关系模型

合并原 [facts.ts](../../packages/core/workspace/src/facts.ts#L35-L45) 中割裂的 `nodes` 与 `object_refs`，引入 **`topic_objects`** 承载多对多挂载与各课题画布独立坐标，并将 **`session_bindings`** 简化为纯课题归属：

```mermaid
erDiagram
    TOPICS ||--o{ TOPIC_OBJECTS : "挂载并排版"
    OBJECTS ||--o{ TOPIC_OBJECTS : "出现在 1..N 个课题画布"
    TOPICS ||--o{ OBJECTS : "origin_topic_id 创建溯源"
    OBJECTS ||--o{ OBJECT_EDGES : "src / dst 客观科研关系"
    TOPICS ||--o{ SESSION_BINDINGS : "拥有 1..N 个课题会话"

    TOPICS {
        string id PK "课题唯一 ID"
        string slug UK "可读短标识 (导出目录名)"
        string doc "title, phase, summary, archived, revision, updatedAt"
    }

    OBJECTS {
        string id PK "全局唯一 objectId (对应 objects/<id>/)"
        string kind "survey|idea|experiment|dataset|figure|manuscript|patent|deck"
        string origin_topic_id FK "首次诞生时的源课题 ID"
        string state "pending(建目录中) | active | archived"
        string doc "title, summary, activityState, currentVersion, draftRevision, revision, updatedAt"
    }

    TOPIC_OBJECTS {
        string topic_id PK,FK "所属课题 ID"
        string object_id PK,FK "挂载的 Object ID"
        string role "primary(源课题主挂) | shared(跨课题共享引入)"
        float x "在该课题画布上的独立 X 坐标"
        float y "在该课题画布上的独立 Y 坐标"
        int revision "视图排版乐观锁修订号"
    }

    OBJECT_EDGES {
        string id PK "关系边唯一 ID"
        string src_object_id FK "起点 Object ID"
        string dst_object_id FK "终点 Object ID"
        string relation "derives|evidences|tests|questions|inspires|cites"
        string doc "rationale, anchorIds, createdInTopicId, archived, revision, updatedAt"
    }

    SESSION_BINDINGS {
        string id PK "预铸的 DSH sessionId"
        string topic_id FK "必填：所属课题 ID (无节点外键)"
        string preset_id "智能体 Preset ID (小准或各领域分身)"
        string parent_session_id "可选：小准派发子会话时的父会话 ID"
        string doc "title, state(pending|active|archived), agentRevision, runtime, revision"
    }
```

#### 关键数据不变量（Invariants）
1. **两阶段防崩溃落盘（保留并升级现有 [objects.ts](../../packages/core/workspace/src/objects.ts#L33-L35) 机制）**：新建 Object 时，在同一 SQLite 事务内写入 `objects(state='pending')` + `topic_objects(topic_id, object_id, role='primary', x, y)`（及可选初始 `object_edges`）；提交后在磁盘原子创建 `objects/<objectId>/{draft,versions,assets}` 与 `object.json`，最后将 `objects.state` 置为 `'active'`。进程中途崩溃重启后可自动补齐或回滚，绝不产生孤儿目录或空节点。
2. **禁止孤儿 Object**：每个 `active` 状态的 `Object` 至少在 `topic_objects` 中拥有 1 条关联记录。当用户从某课题画布「移除挂载」时：
   - 若该 Object 仍挂载在其他活跃课题下：仅移除当前课题的 `topic_objects` 行，不影响其他课题继续使用；
   - 若当前课题是它挂载的**最后一个活跃课题**：界面明确提示并转为执行「归档该 Object」（保留历史记录可查，不删物理数据）。
3. **跨课题共享下的归档引用计数**：归档 `课题 A` 时，凡同时挂载在活跃 `课题 B` 下的共享 `Object` **保持 `active` 可读写状态**；只有当挂载它的全部课题均已归档（或用户显式归档该 Object 本体）时，该 Object 才进入只读归档态。

---

## 3. 跨课题 A / B 双模式与画布投影规则

在这套表结构下，**模式 A（跨课题外部连线）**与**模式 B（多课题共属同一个活对象）**无需两套异构引擎，完全由 `topic_objects` 与 `object_edges` 的组合自然表达：

```mermaid
flowchart LR
    subgraph T1["课题 1 画布视图 (topic_id = T1)"]
        S1_T1["Survey-1 (共享 ×2)<br/>坐标 (100, 160)"]
        I1_T1["Idea-1 (仅属课题 1)<br/>坐标 (380, 160)"]
        S1_T1 -->|evidences 佐证| I1_T1
    end

    subgraph T2["课题 2 画布视图 (topic_id = T2)"]
        S1_T2["Survey-1 (共享 ×2 · 同一实例)<br/>坐标 (120, 120)"]
        Ghost_I1["👻 Idea-1 (外部引用 · 来自课题 1)<br/>半透明虚线幽灵卡"]
        I2_T2["Idea-2 (课题 2 新构想)<br/>坐标 (440, 260)"]
        E2_T2["Experiment-2<br/>坐标 (740, 260)"]

        S1_T2 -->|evidences 佐证| I2_T2
        Ghost_I1 -.->|inspires 跨课题启发| I2_T2
        I2_T2 -->|tests 检验| E2_T2
    end
```

### 3.1 模式 A：跨课题启发 / 引用连线（两个不同 Object）
- **数据形态**：`Idea-1` 只在 `topic_objects` 挂了 `T1`；`Idea-2` 只在 `topic_objects` 挂了 `T2`；`object_edges` 存在一条 `Idea-1 --inspires--> Idea-2`（或 `--cites-->`）。
- **单课题画布投影（以查看 `T2` 为例）**：
  1. 查询 `T2` 正式挂载的所有 Object；
  2. 查询任意一端属于 `T2` 挂载集合的活跃 `object_edges`；
  3. 发现 `Idea-1` 不在 `T2` 的 `topic_objects` 中 → 将 `Idea-1` 作为**「外部课题幽灵引用卡（Ghost Node）」**返回给前端：
     - **视觉**：半透明底色 + 虚线边框 + 顶部来源胶囊 `来自：课题 1` + 虚线有向连线 `启发 inspires`；
     - **交互**：单击在右栏只读预览 `Idea-1` 内容；**双击直接切换工作台上下文至 `课题 1` 画布并高亮聚焦 `Idea-1`**；右键或详情页提供**「引入并共享到本课题」**动作（一键在 `topic_objects` 插入 `(T2, Idea-1, 'shared')`，无缝升级为模式 B！）。

### 3.2 模式 B：同一个活 Object 挂载多个课题（共享实例）
- **数据形态**：同一个 `objectId`（例如 `Survey-1` 或交叉核心 `Idea-X`）在 `topic_objects` 中同时拥有 `(T1, obj, 'primary', x1, y1)` 与 `(T2, obj, 'shared', x2, y2)`。
- **读写与协同语义**：
  - **内容单源，写入受限**：两边读取同一个 `objects/<objectId>/`。只有活跃的 `primary` 挂载可在通过角色、修订和领域检查后写入，`shared` 挂载的详情只读。源课题升版后，共享侧重读可见新的版本号；已打开的旧快照不会因此被换成新内容。
  - **坐标各自独立**：在 `课题 1` 画布拖动节点只更新 `(T1, obj)` 的 `(x1, y1)`，绝不打乱 `课题 2` 画布的排版。
  - **显式共享感知**：只在有多个真实活跃挂载时显示共享计数。用户从主课题发起冻结或恢复时，确认说明须指出对共享课题的影响。共享数量和引用次数不是写入授权。
  - **连线自由**：既然该共享 Object 已正式挂载在 `课题 2` 画布内，它在 `课题 2` 里可以与 `课题 2` 的其他节点建立全部 6 种科研关系（`derives / evidences / tests / questions / inspires / cites`）。

### 3.3 多课题总览画布（Macro Overview）自动聚合
- 总览视图不需要用户手动画“课题连课题”的线：系统直接扫描 `object_edges`（跨课题边计数）与 `topic_objects`（共属同一 `objectId` 的交叉计数），自动在相关课题容器之间渲染聚合关系边（如 `共享 1 项调研 · 启发 2 项构想`），点击连线可高亮涉及的具体 Object，双击课题容器即下钻进入该课题画布。

---

## 4. 会话（Session）与课题、Object 的松耦合联动机制

取消 `Session ↔ Node` 绑定、且取消无课题游离会话后，交互链路大幅简化：

```mermaid
sequenceDiagram
    participant U as "用户"
    participant WB as "工作台 (当前激活: 课题 T)"
    participant S as "课题会话 (归属 T, 选定 Preset)"
    participant DB as "werden.db + ObjectStore"

    Note over U,WB: 1. 首次启动：引导创建首个课题 T0，自动开启 T0 下的「小准·课题总控」会话
    U->>WB: 在画布选中 Object A (或输入 @Object A + @Object B) 提问
    WB->>S: 发送消息，附带结构化上下文引用 [werden:idea/A, werden:survey/B]
    S->>DB: 读取 A、B 的正文与跨课题记忆库
    S->>WB: 工具产出 NodeProposalCard (提议新建实验 Object C，连线 tests -> A)
    U->>WB: 点击「确认上画布」
    WB->>DB: 事务写入 objects(C) + topic_objects(T, C, x, y) + object_edges(A -> C)
    S->>DB: 工具写入 Object C 草稿并冻结 v1 (版本记录 provenance: {sessionId, turnSeq, topicId: T})
    DB-->>WB: 推送事件：画布节点 C 从 updating 变为 completed，回合尾出现 C 的产物卡
```

### 4.1 四个关键交互闭环
1. **首启与课题切换**：
   - 进入先展示「全部课题」，卡片直达该课题对话，管理进入会话与来源；新建可手填或显式选择来源，无课题也可设置环境。
   - 工作台左栏导航上方提供「当前课题」下拉框。切题不打开猜测的会话，不沿用其他课题的草稿或附件。输入框旁是只读名称。画布默认当前课题，并保留跨课题总览。
   - **跨课题记忆不丢失**：虽然每个会话都有确定的 `topicId`，但 `小准 · 课题总控`（及检索工具）可按权限检索整个 `<UserScienceRoot>` 的公共 `library/` 与其他课题的 `objects/`，随时帮用户把旧课题成果以模式 A（引用连线）或模式 B（共享挂载）引入当前课题。
2. **从画布节点到对话（`@Object` 引用代替“节点专属会话”）**：
   - 画布节点和右栏详情页不再展示“本节点下的 N 个会话列表”；
   - 提问把 `werden:<kind>/<objectId>` 放入当前课题输入舱，用户决定何时发送。引用地址不指定版本，不得用它代表历史版或选中的原文位置。一个会话可串联多个 Object。
3. **从对话到画布节点（建点必确认 + 版本级溯源）**：
   - 新建 Object 一律走确认闭环（画布 Draw.io 顺延箭头弹窗，或对话流 `NodeProposalCard` 用户点确认），拒绝 AI 未经同意把画布塞满垃圾节点。
   - 有真实会话来源时，随工作稿或冻结版本写入 `provenance: { topicId, sessionId, turnSeq, agentId, createdAt }`。右栏只展示该版已记录的来源，不借用当前会话，不承诺精确回合跳转。对话产物卡和画布对象使用同一资源入口。
4. **节点运行态精准指示**：
   - 画布节点的运行态不再通过“折叠绑定 Session 的状态”间接猜测，而是由 Host 直接追踪**当前正在读写该 `objectId` 的活跃工具调用 / 后台任务**：有工具正在写该 Object 时节点亮 `updating` 脉冲，有待审提案/低证据度提醒时标 `needs-review`，其余时刻安静处于 `idle / completed`。

### 4.2 详情操作、领域决定与恢复边界

[工作台契约 §3.5](research-workbench-contract.md#35-researchdetail) 规定入口和界面。写入时以服务端事实为准：

| 意图 | 发生什么 | 不代表什么 |
| --- | --- | --- |
| 查看、切版、引用、选段 | 核对当前课题、对象和来源，按需读取原文；引用等待用户发送 | 不发布、不重跑实验、不自动改稿 |
| 调整实验报告的顺序 | 只改变发现组的编排，不复制原始数据。保存前重新核对基准摘要、来源和修订号 | 不把上游变化自动记为已更新，不改 Figure 或稿件图注 |
| 改变研究判断、替换一组来源或修改稿件含义 | 先保留提案和差异。由对应科研会话展示；研究者决定后，领域处理器重新核对权限、内容指纹和冲突，再写入并返回可核对的收据 | 允许工具运行不代表认可结论，批准也不代表写入成功 |
| 用户直接冻结或恢复 | 受影响的工作稿和共享范围须明确；恢复产生新版本，不能抹掉受保护的决定 | 不改旧快照，不签字，不替代调研的出处审计 |

**会话权限和研究者决定分别校验。** 模型参数、普通聊天文本、权限预设及外部运行批准都不是研究者签字。宿主拒绝或取消后不得转向另一写入入口。插件已停用、角色失效、当前修订或指纹变化时不重放旧操作。崩溃后不能由受管收据证明结果的操作保留待核对状态，不自动重试。

**记录位置和可见性**：SQLite schema 9 的 `object_decisions` 按会话、课题和提案摘要记录待决、决定和执行结果。由版本 8 升级时不重跑旧图迁移。工具原始参数不随通知广播；对话卡片传已有提案的 ID、摘要和期望修订，答复不得重定向对象。`accepted`、`applying` 还不是完成；只有 `applied` 是已核验写入。重启遇到中断时核对受管写入收据，缺失则标为 `unknown`，不重放。提案、拒绝及签字不记作 DSH 日志中的自定义事件。

**实验编排和原始数据分开**：`draft/report-layout.json` 是随实验冻结的有序发现组，不是新对象。来源对象在各自受管的 `.report-sources/` 留存引用证据；快照校验以真实字节和摘要为准，不能只看版本号。来源权限撤销、引用不匹配或证据不存在时停止展示对应内容。改变组序不改变上游输入基准；本处图注不覆盖来源对象。编排文件、来源保留区和内部决定收据不作为普通文件暴露。

**回退须同时保护记录和文件。** 旧版读取保留原记录，不把新证据写回已冻结的旧版本。升级前应停写并在同一时点备份工作区清单、SQLite 数据库和整个对象目录（含来源保留区）。数据库升级备份不含对象文件；不能只覆盖数据库或把新数据交给不识别新字段的旧写端。

---

## 5. 对现有仓库规则与代码的改造映射清单

方案确认后，将按以下边界有序落盘（保持 `pnpm run gate` 六门全绿）：

| 层级 | 涉及文件 / 模块 | 演进动作 |
| :--- | :--- | :--- |
| **主规则与架构文档** | [AGENTS.md](../../AGENTS.md)、[product-and-agent-architecture.md](product-and-agent-architecture.md) | 修订 §1 编排与图模型条款：废除 `D3=M1 节点绑会话` 与 `home` 无课题会话；写入「节点 === 8 类阶段产物 Object」、「公共文献库为 Asset 不上画布」、「A/B 跨课题双模式」与「`topics/` 仅作按需导出」 |
| **共享契约包** | [packages/core/contracts/src/index.ts](../../packages/core/contracts/src/index.ts) | 统一 `WERDEN_OBJECT_KINDS`（8 类）；`SessionBinding` 去掉 `nodeId` 与 `home|node` 角色，必填 `topicId`；新增 `TopicObjectPlacement`、`GhostObjectNode`、`ObjectProvenance` 类型 |
| **数据仓与图存储** | [packages/core/workspace/src/facts.ts](../../packages/core/workspace/src/facts.ts)、[objects.ts](../../packages/core/workspace/src/objects.ts)、[index.ts](../../packages/core/workspace/src/index.ts) | `werden.db` 升 `user_version = 6`（自动备份 v5 并平滑迁移既有节点/会话）：合并 `nodes` + `object_refs` 为 `objects` + `topic_objects` + `object_edges`；`ObjectStore` 补充版本 `provenance` 记录；新增 `exportTopicDeliverables(topicId)` 按需导出到 `topics/<slug>/` |
| **编排与 Bridge** | [packages/core/agents/src/](../../packages/core/agents/src/index.ts)、[packages/core/bridge/src/](../../packages/core/bridge/src/index.ts) | 子会话派发改为同 `topicId` 派发 + `@Object` 引用注入；`/werden/api/snapshot` 按当前 `topicId` 输出正式节点、跨课题 `ghostObjects` 与共享计数；`resources.ts` 统一按 `werden:<objectKind>/<objectId>`（8 类 Object）与 `werden:paper\|material\|anchor/<id>`（3 类公共资产）解析 |
| **前端工作台 (`Agent-UI`)** | `registry/blocks/agent-ui/research-workbench/*` → `pnpm run ui:sync` | 画布支持模式 B `共享 ×N` 徽标与模式 A 半透明虚线外部幽灵卡（双击跨课题跳转 + 一键共享引入）；移除节点下属会话列表，改为 `@Object` 引用带入当前课题对话；补齐首次进入新建首个课题引导与「导出课题可读交付包」入口 |
