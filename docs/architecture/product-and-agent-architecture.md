# 科研智能体产品与智能体编排总览

本文档沉淀 `Werden-Science` 的产品路线、**「画布节点 ↔ 多会话 ↔ Preset」智能体编排**、**单一用户数据根目录模型**、**统一研究画布有向图**与**子组件拆分蓝图**。宿主事实以 [宿主契约速查表](dsh-host-contract.md) 为准，当前模块边界以本文与 [工作区规范](workspace-spec.md) 为准。界面以 [UI 框架](ui-framework-and-slots.md) 为准。

> v0 的「三层 Super-Agent」（个人总管家 / 课题主脑 / 六大执行分身，由 `registerSpecialistClone` 以进程内函数实现）已被本文取代。`assets/three-tier-agent-architecture.jpg` 仅作历史参考，不再代表当前架构。

---

## 1. 产品定位与分阶段演进路线

### 1.1 核心价值主张

面向科研入门者（本科生、低年级研究生）提供开箱即用的科研工作台，同时为高阶研究者提供按需调用的专业工具链：

1. **过程可信、出处可核**：优先跑通高可信的半自动闭环（`构想 → 证据 → 实验 → 质疑`），每条学术结论都能回溯到具体文献与原文位置；任何外部依赖缺失都显式降级，绝不伪装成功。
2. **全流程状态留存与单一数据仓**：所有科研过程收束进用户选定的**唯一数据文件夹**，课题进度、画布连线、解析产物与未竟对话跨会话持久保留，论文与素材跨课题共享去重。
3. **作为 DeepSeek Harness（DSH）组合插件一键安装**：复用宿主的会话内核与插件市场。科研态的主界面、对话流与详情栏自绘，详情栏参照官方右栏的页签、并排与全宽。砍掉上一代的 9 大菜单与各阶段重复列表页。

### 1.2 阶段划分

| 阶段 | 目标 | 准出 |
| --- | --- | --- |
| **Stage 0**（决断已拍板） | 源码级架构咬合审查、上一代后端净室迁移路线图、多智能体并行开发作战地图、决断清单 | 拍板记录 |
| **Stage 1** | 在真实 DSH 插件骨架上落地整体 UI 主壳：左下角切入与还原、智能体切换条、双视图药丸、四入口左栏与单行 user-menu、自建详情栏、沉浸对话流、首启引导、画布空态与首页灵感走廊 | 真宿主多状态截图 + `pnpm run gate` 全绿 |
| **Stage 2** | 首个真数据标杆切片：文献检索 / 导入 → MinerU 解析 → 素材走廊与文献调研卡（节点绑定文献 Preset 会话 + 文末产物卡 + 上画布 + 右栏打开调研报告） | 数据落盘、标准工具、显式降级、四种前端状态、门禁单测；真服务联调标 `EXTERNAL_REQUIRED` |
| **Stage 3** | Idea、实验、论文写作、专利交底、学术 PPT、科研能力图的高保真交互 Demo 与全套截图 | 界面如实区分演示态与已接线后端 |

---

## 2. 智能体编排：画布节点 ↔ 多会话（1..N）↔ Preset

### 2.1 产品定义

- 画布上的每一类科研节点（文献调研、Idea、实验、论文写作、专利交底、学术 PPT）绑定对应领域的智能体 Preset。
- 每个节点可挂载一个或多个 **真实的 DSH Session**；节点表面实时呈现运行状态，并支持一键续接或新开关联对话。
- 默认智能体是 **`小准 · 课题总控（Auto）`**：统筹派活、融合跨课题记忆与空闲静默归档，新手开口即用、无需挑选。
- 用户可随时在左上角切换器里手动锁定某个专业分身 Preset，或自己在「科研能力图」中改装出的自定义 Preset。

### 2.2 宿主事实带来的设计约束

| 宿主事实 | 设计结论 |
| --- | --- |
| Agent Preset 在会话首轮之后锁定（H27） | 「切换智能体」= 续接或新开一个绑定该 Preset 的会话，与「节点挂 1..N 个会话」同构 |
| SessionHeader 没有扩展位、仓外插件不能追加自定义事件（H20、H28） | 节点 ↔ 会话 ↔ Preset 的绑定事实只存我方数据根 |
| `sessionId` 可由调用方预铸（H28） | 先落绑定、再建会话，崩溃可恢复 |
| 子智能体可指定独立预设（H33） | 小准总控可以把任务派给以领域 Preset 运行的子会话 |
| 宿主没有 Preset 编辑器（H27） | 能力图的「可视化编辑」需要我方自己的可编辑层 |
| 官方不存在 `dsh-mnemon`，也没有全局空闲事件（H32） | 空闲静默归档由 Werden 自建（二期） |

### 2.3 拍板后的实现（D3 = M1，D4 = 原生预设）

```mermaid
flowchart LR
  User["用户（任意界面开口）"] --> Switcher["左上角智能体切换器<br/>小准·课题总控（Auto）｜锁定某个 Preset"]
  Switcher --> Home["小准家会话 / 课题主会话"]
  Home -->|派活或交接| NodeSession["节点会话（1..N）"]
  Node["画布节点<br/>文献调研·Idea·实验·写作·专利·PPT"] --- NodeSession
  Builtin["内置分身：bundle 静态预设行"] --> NodeSession
  Custom["用户自定义预设<br/>存在数据根，启动时 register"] --> NodeSession
  Bindings[(".werden/werden.db<br/>session_bindings")] --- NodeSession
```

- **绑定模型**：一个节点 1..N 个会话，一个会话至多属于一个节点；课题主会话与小准家会话不属于节点。
- **原生 Preset**：内置分身是 bundle 里的静态预设行。用户在科研能力图里改装的预设存在数据根，启动时经 `ctx.agentPresets.register` 注册。领域工具只进入选择了 Werden 预设的会话。
- **运行态**：节点状态由其会话的 `agent/status` 折叠得到，经事件流推给画布，以节点徽标呈现。
- **编排原型的取舍**（`dsh-superagent-prototype`）：吸收「先落库再执行」的耐久副作用队列、单写者状态、角色化窄接口、低打扰交互；摒弃「每个子会话一个目录 / git worktree」。

---

## 3. 单一用户数据根目录与统一画布图模型

### 3.1 废除「一课题一文件夹」

上一代每个课题一个带 `.zhunxing/` 的目录，切换课题要切工作区、同一篇文献在多个课题间重复拷贝解析、跨课题灵感无法打通。本代统一为**全局唯一的 `<UserScienceRoot>`**（同时是所有 Werden 会话共享的 DSH workspace 目录，由 [`@werden-science/dsh-workspace`](../../packages/core/workspace/src/index.ts) 解析路径）：

```text
<UserScienceRoot>/
├── .werden/                          # 控制面与结构化事实（只经公开服务访问）
│   ├── manifest.json                 # 布局版本
│   ├── werden.db                     # 权威事实库：课题 / 节点 / 边 / 会话绑定 / Preset / 论文 / 解析 / 素材 / 锚点 / 任务（D5 已拍板：自管 SQLite）
│   ├── dossier/                      # 个人画像
│   └── indexes/                      # 可随时从事实库重建的派生索引
├── library/                          # 跨课题去重共享的资产池
│   ├── papers/<paperId>/             # 论文 PDF 与不可变的解析版本（Markdown、高清图、结构化表、版面块）
│   └── materials/<materialId>/       # 素材卡（图表、表格、实验方法、总结）
├── topics/<topic-slug>/              # 面向人类清晰可读的各课题交付物
└── schedules/
```

详细的表结构、论文身份键与证据锚点见 [科学存储布局](science-storage-layout.md)。

### 3.2 统一研究画布有向图

- **课题容器（`TopicRecord`）**：标识课题所处节奏。
- **画布节点（`CanvasNode`）**：必带 `topicId` 与类型 `kind`，绑定默认 Preset，挂载 1..N 个会话，并指向其交付物或库内实体。
- **有向连线（`CanvasEdge`）**：课题内 `derives` / `evidences` / `tests` / `questions`；跨课题 `inspires` / `cites`。
- 画布支持「多课题关系总览 ↔ 单课题内部画布」缩放切换。

### 3.3 证据与降级

- 引用原文一律使用 `SourceAnchor`（绑定不可变的解析版本，标注可回溯精度：区域 / 页 / 仅引文）；报告写入前过出处审计。
- 检索、解析等存在降级路径的能力必须返回 `degraded` 与 `reason`，界面区分加载 / 空态 / 降级 / 就绪。

---

## 4. 子组件拆分规划

大插件通过 `@werden-science/dsh-science` 组合包组装，每个业务子包在 `cordis.patch.yml` 拥有独立 `id`，支持按需独立启用 / 禁用。

- **当前已有的包**（v0 骨架）：`core/workspace`、`core/agent-hierarchy`、`client/ui-kit`、`client/workbench`、`literature/core`、`bundle/science`。
- **目标包拓扑与接入约定**：见 [工作区规范](workspace-spec.md) 与 [插件生态路线图](ecosystem-roadmap.md)。

| 领域 | 阶段 | 对应节点 / Preset |
| --- | --- | --- |
| 文献情报（检索、导入、解析、素材、调研卡） | Stage 2 标杆 | 文献调研 |
| 素材库与多模态检索 | Stage 2（关键词底座）→ 二期（语义 Sidecar） | 供全部 Preset 调用的标准工具 |
| 选题与方案 | Stage 3 Demo → 二期 | Idea |
| 实验与图表 | Stage 3 Demo → 二期 | 实验 |
| 论文写作 / 专利交底 | Stage 3 Demo → 二期 | 论文写作 / 专利交底 |
| 学术演示 | Stage 3 Demo → 二期（需先完成引擎选型） | 学术 PPT |
| 科研能力图 | Stage 3 Demo → 二期 | 全部 Preset 的装配视图 |
| 画像、日程、社区、账号网关 | 二期或不迁移 | 小准 |
