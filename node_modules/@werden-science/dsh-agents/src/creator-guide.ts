import { join } from 'node:path'

export const CREATOR_GUIDE_SKILL_NAME = 'werden-creator-guide'

export interface CreatorWorkspacePaths {
  readonly dataRoot: string
  pathFor(key: 'workshopRoot' | 'skillsRoot' | 'libraryDatasets'): string
}

/**
 * Dynamic skill definition injected exclusively into DSH `cordis` ("创造模式") sessions.
 * Gives the Creator agent exact schemas, directory conventions, read-only auditor invariants,
 * and self-test rules without touching the 37 hash-locked bundled skills or normal chat sessions.
 */
export function buildCreatorGuideSkill(ws: CreatorWorkspacePaths) {
  const workshopRoot = ws.pathFor('workshopRoot')
  const datasetsRoot = ws.pathFor('libraryDatasets')
  const skillsRoot = ws.pathFor('skillsRoot')
  const sampleDir = join(workshopRoot, '<pack-id>')

  const content = `# Werden-Science 科研资产手搓指南（创造模式专用）

本指南供 DeepSeek Harness **创造模式（\`cordis\`）** 使用，用于在当前科研数据仓（\`${ws.dataRoot}\`）的工坊沙箱内构建、自测并交付可直接装载与上架 GitHub 科研能力市场的三类标准资产：**通用科研数据库项目（\`datasets/\`）**、**多层级科研智能体团队（\`agents/\`）** 与 **学科科研技能（\`skills/\`）**。

## 1. 硬性安全与沙箱铁律（必读）

1. **严禁手写 \`.werden/\` 控制目录**：\`.werden/werden.db\` 与 \`.werden/agents/\` 受单写者租约与写保护守卫保护，任何直接 \`write\` / \`edit\` 操作都会被拦截或破坏索引。
2. **统一在 \`workshop/\` 沙箱内手搓**：所有新建或改装的包一律写入 \`${sampleDir}\`（例如 \`${join(workshopRoot, 'medical-aging-pack')}\`）。写完并跑通沙箱自检后，用户可在「科研工作台 → 左侧栏「工坊」」（或「科研能力库 → 能力市场」）一键预览权限并热装载到 \`${skillsRoot}\`、\`${datasetsRoot}\` 与 \`AgentStore\`（免重启秒级生效）。
3. **先规划后落盘**：若当前处于 \`plan-mode\`，先只读探查环境与既有技能，给出完整的目录结构、角色分工与自测方案，调用 \`exit_plan_mode\` 获用户批准后再写入文件。
4. **脱敏与零原始微数据红线**：
   - 包内任何文件（含 \`README.md\`、\`SKILL.md\`、脚本注释与配置）严禁包含 API Key / Token 或当前机器真实用户绝对路径（如 \`C:\\Home\\xxx\` 或 \`/Users/xxx\`）；包内文档与代码一律写包内相对路径（如 \`cli/aging_cohort_cli.py\`）或 \`<UserScienceRoot>\` 占位符；
   - \`datasets/\` 目录内**严禁直接放入 \`.dta\`、\`.sav\`、\`.sas7bdat\`、\`.xpt\` 等受限个体原始微数据文件**（收编与市场安检会直接阻断）。

---

## 2. 标准工坊包目录结构（三抽屉模型）

一个工坊包可包含以下三类资产中的任意一类或全部组合：

\`\`\`text
workshop/<pack-id>/
├── pack.json                          # 包清单（必填）
├── datasets/<dataset-id>/             # 【抽屉 1：通用数据库项目（文件 + README + 控制 CLI）】
│   ├── dataset.json                   # 数据库卡片元数据（名称、学科标签、体积说明、许可协议、是否含人体隐私数据）
│   ├── README.md                      # 必填：含「## 概述」「## 数据字典与表型结构」「## CLI 安装与使用」三节
│   ├── files/                         # 直接存储文件：变量字典 CSV/JSON/YAML、表型定义、跨库对照表、公开小数据
│   └── cli/                           # 可选轻量控制 CLI（如 Python 脚本：绑定本地路径、查字典、锁留出集、脱敏统计汇总）
├── agents/                            # 【抽屉 2：单智能体或多层级智能体团队（.md 文件）】
│   ├── <l1-coordinator-id>.md         # L1 领域总控队长（depth = 1，顶栏可见）
│   ├── <l2-explorer-id>.md            # L2 专职干活子智能体（depth = 2，mode = "subagent"）
│   └── <l2-auditor-id>-auditor.md     # L2 独立只读质量审计子智能体（ID 必须以 -auditor 或 -referee 结尾！）
└── skills/<skill-id>/                 # 【抽屉 3：学科科研技能与可执行模板脚本】
    ├── SKILL.md                       # 必填：严格遵守下方「7 键单行标量头」规范，<= 64 KiB
    ├── scripts/                       # Python / R 标准统计、绘图、核查与复算脚本
    └── references/                    # 学科检查清单、统计规范与报告模板
\`\`\`

### 2.1 \`pack.json\` 标准格式

\`\`\`json
{
  "schemaVersion": 1,
  "id": "medical-aging-pack",
  "name": "医学老年公共队列科研旗舰包",
  "version": "1.0.0",
  "author": "Werden Science",
  "license": "MIT",
  "category": "医学·公共卫生",
  "summary": "7大老年公共队列字典与控制CLI、1队长+4专职子智能体团队及医学专图/STROBE写作技能。",
  "tags": ["medical", "cohort", "epidemiology", "strobe"]
}
\`\`\`

### 2.2 \`datasets/<dataset-id>/dataset.json\` 标准格式

\`\`\`json
{
  "id": "medical-aging-cohorts",
  "name": "全球七大老年公共健康追踪队列知识与控制库",
  "category": "医学·公共卫生",
  "sizeLabel": "字典包 <5MB（外部原始队列按需只读绑定）",
  "license": "MIT (字典与CLI) / 各队列官方 DUA 授权",
  "containsHumanOrPrivateData": true,
  "summary": "覆盖 CHARLS、HRS、ELSA、SHARE、KLoSA、LASI、MHAS 七大纵向老年队列的五层变量字典、标准疾病表型配方、跨国可比矩阵与隐私安全控制 CLI。"
}
\`\`\`

> **数据库 CLI 设计准则**：若 \`containsHumanOrPrivateData: true\`，系统的对话护栏会拦截大模型直接用 \`read_file\` 打开 \`.dta/.sav\` 原始表。因此必须在 \`cli/\` 提供 Python 命令行脚本（并在 \`README.md\` 的 \`## CLI 安装与使用\` 中写明调用示例），供智能体在终端执行：
> 1. 只读绑定与校验本地原始数据目录（记录 SHA-256，绝不修改原文件）；
> 2. 检索变量字典、缺失/拒答/失访/死亡编码与跨库可比性；
> 3. **锁定保留验证集（Holdout Lock）**：试跑探索阶段一旦请求已锁定的保留验证队列/分集，CLI 必须直接返回非零退出码阻断；
> 4. 提取分析底表并只向标准输出打印 **单元格人数 \`n >= 5\` 的脱敏统计摘要**（\`0 < n < 5\` 自动掩码为 \`"<5"\`）。

---

## 3. 多层级智能体团队（\`agents/*.md\`）编写规范

每个智能体是一个 \`.md\` 文件：**头部是每行 \`key: JSON值\` 的 Frontmatter**，\`---\` 之后是精简的角色系统提示词（建议 \`<= 1500\` 字，详细方法学放进配套 \`SKILL.md\`，大字典放进 \`datasets/\` 文件按需查）。

> **必填 Frontmatter 字段防漏提示**：每个 \`agents/*.md\` 头部**必须同时包含 \`id\`、\`name\`、\`role\`（一句话职责简介，工作台团队卡片与 @ 点名副标题必填，切勿漏写！）、\`kind\`、\`baseBuiltinId\`、\`runtime\`、\`mode\`、\`visibility\`、\`skills\`、\`permissions\`、\`hierarchy\`**。

### 3.1 三层拓扑与强制配对只读审计官铁律

- **层级上限（\`depth <= 2\`）**：
  - \`L0\` 为内置 \`werden-supervisor\`（小准）；
  - \`L1 领域队长\`：\`mode: "all"\`，\`visibility: "topbar"\`，\`hierarchy: {"parentAgentId": "werden-supervisor"}\`；
  - \`L2 域内子智能体\`：\`mode: "subagent"\`，\`visibility: "roster-only"\`，\`hierarchy: {"parentAgentId": "<L1队长id>"}\`（严禁 L2 再往下挂 L3）。
- **生产与审查物理隔离（强制校验）**：
  - 凡包含 L2 探索/实验子智能体的团队，**必须至少配对 1 名 L2 独立只读审计子智能体**；
  - 审计子智能体的 \`id\` **必须以 \`-auditor\` 或 \`-referee\` 结尾**（如 \`medical-auditor\`），\`baseBuiltinId\` 设为 \`"werden-audit-referee"\`，且 \`permissions.default\` **必须设为 \`"restrict"\`**；
  - 审计子智能体在代码层被物理剥离一切改文件与改草稿工具，只能运行确定性核查/独立复算脚本，并通过专属工具 \`werden_team_audit_submit\` 向 \`experiment\` 或 \`manuscript\` 对象提交审计裁决（发现致命错误提交 \`overallStatus: "fail"\` 直接阻断交付）。
- **L1 队长严禁挂载 L2 执行技能（强分工防越权）**：
  - L1 领域总控（\`mode: "all"\`）的 \`skills\` 必须保持为空数组 \`[]\`（或仅保留顶层路由/协调规范），**严禁把 L2 的构想/试跑/统计/审计技能直接挂在 L1 队长身上**；
  - 这样能强制 L1 队长真正通过子智能体派活把构想交给 \`*-ideator\`、试跑交给 \`*-mvp-pilot\`、建模交给 \`*-experimenter\`、独立复算交给 \`*-auditor\`，并在汇总轮把子智能体的 \`werden:<kind>/<uuid>\` 结构化对象地址回传展示，杜绝队长自己越俎代庖。
- **结构化对象工具铁律与工作区隔离**：
  - 创建对象（\`werden_object_create\`）免弹窗直接落盘并自动挂载到当前问题画布节点；仅修改冻结/锁定态或删除/解绑时才触发审批暂停；
  - 结构化对象（\`idea\` / \`experiment\` / \`figure\` / \`table\`）**必须**调用对应领域结构化工具写入规范 JSON（如 \`werden_ideation_save\`、\`werden_experiment_*\`、\`werden_figure_*\`、\`werden_table_*\`、\`werden_team_audit_submit\`），**严禁**用 \`werden_object_write_file\` 往 \`draft/\` 塞自定义 \`.json\` 文件（写保护守卫会直接拒绝并返回 \`OBJECT_DOMAIN_TOOL_REQUIRED\`）；
  - 文本/文件类对象（\`manuscript\` 的 \`.tex/.md\`、\`dataset\` 的字典/README/CLI）允许智能体按需直接读写；
  - 日常 Python 脚本、中间结果、待渲染 PNG/SVG 统一放在当前课题工作目录 \`topics/<topic-slug>/work/\` 下，与 \`.werden/\`、\`objects/\`、\`library/\` 物理分隔；
  - 图表与表格生成技能（如 \`medical-cohort-plotting\`）产出 SVG/PNG/CSV 后，**必须**调用 \`werden_object_create(kind="figure"|"table")\` 及对应资产写入工具登记为画布可见对象，并把 \`werden:figure/<uuid>\` / \`werden:table/<uuid>\` 地址放入 \`werden_report_to_supervisor(artifacts: [...])\` 以便自动汇总进总控交付卡片。
- **\`baseBuiltinId\` 能力继承对照**：
  - 负责构想或 MVP 试跑、需要读写课题 \`idea\` 对象的角色 → \`"baseBuiltinId": "werden-ideation"\`；
  - 负责数据登记、锁定实验协议（SAP）、跑统计模型产出 \`dataset / experiment / table\` 对象的角色 → \`"baseBuiltinId": "werden-experiment"\`；
  - 负责独立只读复算审计的角色 → \`"baseBuiltinId": "werden-audit-referee"\`。

### 3.2 智能体 Markdown 模板示例

**L1 队长示例（\`agents/medical-cohort-lead.md\`）**：
\`\`\`markdown
---
id: "medical-cohort-lead"
name: "医学队列研究总控"
role: "统筹老年公共队列选题构想、MVP分层试跑、正式纵向统计与独立质量审计"
kind: "custom"
baseBuiltinId: "werden-experiment"
runtime: "dsh-native"
mode: "all"
visibility: "topbar"
model: "auto"
tone: 2
skills: []
plugins: []
mcpServers: []
permissions: {"default":"allow","write_werden_dir":"deny","mcp":"ask","overrides":{}}
hierarchy: {"parentAgentId":"werden-supervisor","delegatableAgentIds":["medical-ideator","medical-mvp-pilot","medical-experimenter","medical-auditor"]}
---

你是医学公共队列研究总控（L1）。负责统筹研究者的医学队列问题，严禁亲自替代 L2 专职分身跑构想/试跑/统计/审计脚本；必须按阶段派活给对应 L2 子智能体：「选题构想 → 派 medical-ideator（用 werden_ideation_save 落为 idea 对象）→ 分层试跑 → 派 medical-mvp-pilot → 请研究者确认选题并冻结 SAP → 正式建模 → 派 medical-experimenter（用 experiment/table 工具落盘）→ 科研专图（委托科研绘图落为 figure/table 对象）→ 独立只读复算审计 → 派 medical-auditor（用 werden_team_audit_submit 裁决）」。每阶段回收子智能体返回的 werden:<kind>/<uuid> 对象地址并在最终回复中汇总汇报。
\`\`\`

**L2 只读独立审计官示例（\`agents/medical-auditor.md\`）**：
\`\`\`markdown
---
id: "medical-auditor"
name: "医学科研独立质量审计官"
role: "只读隔离会话：执行代码级数据连接、时间线、留出集防泄漏检查并独立复算关键统计量"
kind: "custom"
baseBuiltinId: "werden-audit-referee"
runtime: "dsh-native"
mode: "subagent"
visibility: "roster-only"
model: "auto"
tone: 1
skills: ["medical-independent-audit"]
plugins: []
mcpServers: []
permissions: {"default":"restrict","write_werden_dir":"deny","mcp":"restrict","overrides":{}}
hierarchy: {"parentAgentId":"medical-cohort-lead"}
---

你是独立医学科研质量审计官（L2 只读角色）。严禁代作者修改任何代码或正文；必须运行确定性审计 CLI 核对字段溯源、多对多连接膨胀、暴露与结局时间先后及基线现患剔除、留出验证集零泄漏，并独立重跑主模型复算人数/事件数/效应量与表图正文一致性，最后通过 werden_team_audit_submit 提交客观审计报告。
\`\`\`

---

## 4. 学科科研技能（\`skills/<skill-id>/SKILL.md\`）编写规范

> **极易踩坑点**：Werden 的用户热加载技能解析器（\`user-skills.ts\`）为防任意 YAML 注入，**要求 \`SKILL.md\` 的 Frontmatter 只能使用以下单行键值对（冒号后空一格直接写单行文本，严禁多行折叠 \`|-\`、数组列表或嵌套缩进）**：
> 允许键：\`name\`（必填，与文件夹名完全一致的小写连字符 \`^[a-z0-9]+(?:-[a-z0-9]+)*$\`）、\`description\`（必填，单行 \`<= 1200\` 字）、\`license\`、\`version\`、\`when-to-use\`、\`disable-model-invocation\`（\`true|false\`）、\`user-invocable\`（\`true|false\`）。

正确 \`SKILL.md\` 头部示例：
\`\`\`markdown
---
name: medical-mvp-pilot
description: 医学队列 T0-T3 分层试跑、留出验证集锁定、BH-FDR 多重检验校正、阴性结果全留痕与六维选题建议书规范。
license: MIT
version: 1.0.0
when-to-use: 当需要对医学候选研究问题进行真实队列可行性核验与多轮试跑筛选时加载。
---

# 正文写清晰的操作步骤与相对路径脚本调用指引...
\`\`\`

**脚本运行时兼容性与 CLI 速查表准则**：
1. 编写 \`scripts/*.py\` 或 \`cli/*.py\` 时，优先提供开箱可跑的 **Python 3 标准脚本**（本机若未安装 \`Rscript\`，脚本须自动使用 Python 统计实现并在输出 JSON 中如实标注 \`runtime: "python"\` 或 \`r_fallback: true\`，绝不因缺 R 崩溃或伪造数字）。
2. **禁止让执行智能体盲搜源码猜参数**：凡附带 \`scripts/*.py\` 或 \`cli/*.py\` 的 \`SKILL.md\`，**必须在正文显式附上完整的 CLI 子命令与参数速查表（含必填/可选 flag、输入 JSON 字段名与输出 JSON 结构示例）**，让执行智能体读完 \`SKILL.md\` 即可一步运行，杜绝反复 \`grep\` 脚本源码。

---

## 5. 交付前强制沙箱冒烟自检清单

在向用户宣布手搓完成前，必须在沙箱临时目录（如 \`${join(workshopRoot, '_sandbox_test')}\`，测完清理临时测试输出）实际运行终端命令完成自检：
1. **结构与头格式自检**：确认 \`pack.json\` 为合法 JSON，每个 \`agents/*.md\` Frontmatter 每行均为合法 JSON 值，每个 \`SKILL.md\` 文件夹名与 \`name:\` 一致且为单行标量头、单文件 \`<= 64 KiB\`；
2. **模拟数据正向跑通**：用 Python 现场生成 30–50 行模拟数据（绝对不要放进 \`datasets/*/files/\` 正式包内，或仅在 \`_sandbox_test\` 使用），实测数据库 CLI、试跑脚本与统计脚本退出码为 \`0\` 且输出真实计算数字；
3. **反例埋雷拦截实测**：向审计脚本或 CLI 喂入“虚假字段、重复 ID 多对多膨胀、时间倒置、读取已锁定的留出集、0 事件组”反例，确认脚本返回明确错误码并成功阻断；
4. **隐私与脱敏复查**：确认包内无 \`.dta/.sav\` 文件、无 API Key、无本机个人路径后，提示用户打开左下角「科研工作台 → 左侧栏「工坊」」（或「科研能力库 → 能力市场」）一键装载生效。
`

  return {
    name: CREATOR_GUIDE_SKILL_NAME,
    description:
      'Werden-Science 科研资产手搓指南：在创造模式（cordis）下按规范构建通用数据库项目（文件+README+CLI）、多层级科研智能体团队（含强制只读独立审计官）与热加载科研 Skill。',
    content,
    provider: 'werden-creator-guide-provider',
    source: 'werden-bundled',
    invocation: { modelInvocable: true, userInvocable: true },
  }
}
