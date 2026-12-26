# 智能体生态架构设计书：Orca 式外部 Agent 操控、3 层协作层级与自定义上传发布体系

> **历史设计草案（已入库留档，非事实源）：** 本文是「智能体生态」的设计原稿（记录于 2026-12-08），实施中已有偏离。当前事实以 [agent-ecosystem-rollout.md](agent-ecosystem-rollout.md)、[DSH 宿主契约速查表](dsh-host-contract.md) 与 `main` 代码为准；本文仅作背景参考，不授权任何代码改动。

> **状态：架构设计草案（待最终确认后分批编码）。** 本文不直接修改任何源码；所有工程改动在审阅确认后按第 8 节 Wave A–D 开立 Worktree 分批推进。
>
> 记录日期：2026-12-08。本文严格遵守主规则 [AGENTS.md](../../AGENTS.md)，宿主能力事实以 [DSH 宿主契约速查表](dsh-host-contract.md)（`H01–H61`）为准，单一数据仓与对象模型以 [Object–课题–画布–会话统一架构](object-topic-canvas-architecture.md) 为准，生态四层依赖律以 [插件生态路线图](ecosystem-roadmap.md) 为准。

## 已拍板四大基石（2026-12-08）

| 编号 | 决断项 | 拍板结论 |
| --- | --- | --- |
| **E-D1** | 推进方式 | 先完成架构与落地设计文档审阅，再按波次分批编码与前后端联调。 |
| **E-D2** | 外部 Agent 工作目录与隔离策略 | **混合策略**：默认在授权的课题/对象目录运行 + 硬守卫禁止写入 `.werden/` 与不可变 `versions/`；代码实验、形式化证明与并行竞赛类任务**按需启用可选的独立隔离目录或 Git Worktree**（兼顾 Orca 并发安全与 Werden 单一数据仓铁律）。 |
| **E-D3** | 自定义与「支持上传」范围 | **全链路生态闭环**：① 工作台内向导/就地自定义创建与克隆；② 本地上传导入（兼容 Werden `.md`/`.json`、Claude Code `.claude/agents/*.md`、含父子智能体树与技能的 `.werden-agent.zip`）与一键打包导出；③ 对接**远端社区仓库 / 智能体市场**的浏览安装与脱敏发布上传。 |
| **E-D4** | 智能体层级上限与混编 | **3 层有界树（`depth <= 2`）**：`L0 小准总控 → L1 领域总控 / 顶层自建与外部专家 → L2 子智能体`。层级成为一等数据模型，**任意父子节点间支持 `dsh-native` / `claude-code` / `codex` 跨底座自由混编**，强制 DAG 无环校验。 |

---

## 1. 现状诊断：仓内已有基础与四大断层

仓库已在 `PR #36`（团队配置岗位说明书）、`Issue #11`（数学三角色插件与 `depth <= 2` 域内派发）和早期外部底座探针中铺设了部分骨架，但对照生态目标仍存在四处阻断性断层：

| 维度 | 仓内现有实现（已核实） | 核心断层（为何当前不可用） |
| --- | --- | --- |
| **1. 外部 Agent 底座** | [adapters.ts](../../packages/core/agents/src/runtime/adapters.ts) 已定义 `ClaudeCodeAdapter`、`CodexCliAdapter`；[protocol.ts](../../packages/core/agents/src/runtime/protocol.ts) 已解析基础 JSONL；[run-log.ts](../../packages/core/agents/src/run-log.ts) 已做日志脱敏。 | ① 版本号死锁单版本（`^2.1.337$` 与 `^codex-cli 0.163.0$`），Windows 拒绝 npm 安装的 `.cmd` 包装器；<br/>② 参数写死只读与禁用工具（Claude `--tools ''`、Codex `--disable shell_tool/unified_exec/plugins/hooks`），外部 Agent 无法真实读写文件、跑代码或用工具；<br/>③ [orchestrator.ts](../../packages/core/agents/src/orchestrator.ts) 对非 `dsh-native` 直接抛 `EXTERNAL_RUNTIME_REQUIRED`，用户不能在工作台直聊外部底座成员；<br/>④ [delegate.ts](../../packages/core/agents/src/delegate.ts) 写死仅 `werden-supervisor` 可委派且强制已有 `objectId`，缺少 Orca 式的 `keep-open` 多轮续接、`send` 补充指令、`ask/reply` 阻塞反问、任务 DAG 与运行时逐项审批。 |
| **2. 自定义创建** | [team-editor.tsx](../../packages/client/ui-kit/src/client/team-editor.tsx) 与 [research-agent-hub.tsx](../../packages/client/ui-kit/src/client/registry/blocks/agent-ui/research-workbench/research-agent-hub.tsx) 支持点击「+ 自建智能体」创建空白岗位说明书并自动保存，支持 `agents/clone` 与 `agents/export`。 | 创建只能生成平级空白卡片，不能选模板、不能直接指定挂在哪个父智能体之下，也不能为外部底座配置工作区隔离策略或模型/推理参数。 |
| **3. 上传 / 导入 / 发布** | [agent-spec.ts](../../packages/core/contracts/src/agent-spec.ts) 已预留 `provenance` 字段，[team-hub.ts](../../packages/core/bridge/src/team-hub.ts) 已实现 `agents/review` 权限复核。 | [hub-operations.ts](../../packages/core/bridge/src/hub-operations.ts) 只有 `agents/export`（单文件导出），**完全没有本地上传导入 API/UI**，没有 `.claude/agents/*.md` 转译器，不支持打包上传「父子智能体 + 技能」套件，也没有远端社区仓库/市场发布通道。 |
| **4. 智能体层级** | [packages/math/core/src/index.ts](../../packages/math/core/src/index.ts) 通过 `SpecialistDomain.delegatablePresets: ['werden-math-explorer', 'werden-math-referee']` 硬编码数学域内子派发；[ecosystem-roadmap.md](ecosystem-roadmap.md) 定义了 `depth <= 2` 逻辑拓扑。 | ① 层级信息**不在 `WerdenAgentSpec` 中**，纯靠代码硬编码，用户无法自建带子智能体的父智能体，也无法给数学智能体增挂自定义子分身；<br/>② [research-agent-hub.tsx](../../packages/client/ui-kit/src/client/registry/blocks/agent-ui/research-workbench/research-agent-hub.tsx) 左侧名录按 `builtin / external / custom` 扁平渲染，`数学研究分身` 和它的两个子智能体并排平铺，看不出隶属关系；<br/>③ 原生派发（`Orchestrator.dispatch`）与外部委派（`Delegation.start`）两套通道割裂，L1 领域总控无法派发外部底座子智能体。 |

---

## 2. 总体架构：Orca 编排精髓 × Werden 单仓与 DSH 宿主

### 2.1 对标 Orca（`stablyai/orca`）的架构取舍矩阵

Orca 的核心贡献是将多终端外部 CLI Agent（Claude Code、Codex、OpenCode 等）从「孤立聊天窗口」升维为**有状态、可追踪、可通信、带门禁的工程团队**。本架构按 Werden-Science 主规则逐项吸收与适配：

| Orca 核心设计 | 本方案策略 | 在 Werden-Science 中的具体落法 |
| --- | --- | --- |
| **BYOS（Bring Your Own Subscription）** | **全面吸收** | 不代理用量结算、不强绑私有网关；复用用户本机已认证的 `claude` / `codex` CLI 及后续外部 Harness，按语义版本与能力探针动态适配，缺失时显式 `degraded` 降级。 |
| **结构化编排控制面（`Run / Task / Dispatch / Mailbox / Decision Gate` + SQLite `OrchestrationDb`）** | **全面吸收** | 落入 `<UserScienceRoot>/.werden/werden.db`（Schema v7，沿用现有 WAL + `.writer` 单写者锁），承载跨底座任务 DAG、派发记录、父子邮箱与人工决策门禁。 |
| **双向交互与保活（`keep-open`、`send`、`ask/reply`、`worker_done`）** | **全面吸收** | 持久化外部 `externalSessionId` / `threadId`，支持多轮 `--resume` 追发指令与中途取消；通过运行时注入轻量 **Werden 协作桥（MCP / stdio）** 让外部 Worker 主动 `ask` 阻塞反问或 `worker_done` 结构化回执。 |
| **结构化协议优先于 PTY 抓取** | **重点增强** | 相比 Orca 强依赖 Electron `node-pty` 终端窗格，DSH 插件运行在 Web/Desktop 共享宿主中，优先采用 **Claude Code `stream-json` 双向协议** 与 **Codex `app-server` JSON-RPC 2.0（`exec --json` 兜底）**，直接同构投影到工作台 `AgentChatThread` 与 `ApprovalTakeoverBar`，零 ANSI 屏幕抓取脆弱性。 |
| **一 Worker 一 Git Worktree** | **按 E-D2 改造为三档混合隔离** | 严守主规则 §1.2「废除一课题一文件夹」：常规文献/构想/写作/审查任务直接在授权的 `<UserScienceRoot>` 子范围运行（禁写 `.werden/` 与不可变 `versions/`）；仅代码实验、Lean 4 证明或并行竞赛按需启用 `isolated-dir` 或 `git-worktree`，收敛后审计并回流产物。 |
| **插件/生态社区仓（`orca-plugins` / `orca-community-plugins`）** | **吸收并升级为双通道** | 定义开放的 `Werden Agent Package v1` 规范，同时支持 **GitHub 社区生态仓（自动脱敏 + PR 投稿）** 与 **标准 HTTP 远端市场协议（支持课题组自建/官方市场）**。 |

### 2.2 全景分层架构图

```mermaid
flowchart TB
    subgraph UI["L1 Client · 科研工作台 (Agent-UI → ui-kit)"]
        Hub["团队配置 (ResearchAgentHub)<br/>3 层可折叠成员树 · 岗位说明书 · 创建/导入/发布向导"]
        Chat["同构对话流 (AgentChatThread + ApprovalTakeoverBar)<br/>直聊 DSH/Claude/Codex · 决策门禁 · 嵌套子任务卡"]
        Office["科研办公室 (ResearchOffice)<br/>父子协作连线 · 实时工位状态 · 外部 Run 日志尾"]
        Market["生态中心 / 能力库 (ResearchSkillHub)<br/>社区仓库浏览安装 · 本地上传导入 · 脱敏发布"]
    end

    subgraph Bridge["L1 Bridge · packages/core/bridge"]
        Api["/werden/api/* & Hub RPC<br/>agents/* · import/export · registry/* · sessions/* · runs/* · gates/*"]
        Proj["同构事件投影器 (turn-projector + external-projector)<br/>DSH SessionEvent & External Stream → 统一卡片/审批流"]
    end

    subgraph Core["L1 Orchestration & Workspace · packages/core/{contracts,workspace,agents}"]
        Spec["AgentStore (3 层树 DAG 校验)<br/>WerdenAgentSpec v2 + .werden/agents/*.md + .werden/user-skills/"]
        Orch["Unified Orchestrator (Run / Task / Dispatch / Mailbox / Gate)<br/>深度 <= 2 校验 · 统一路由原生与外部底座"]
        Reg["RegistryService<br/>本地 Zip/MD 转译 + 密钥门禁 + GitHub/HTTP 发布器"]
        DB[("<UserScienceRoot>/.werden/werden.db<br/>Schema v7 WAL")]
    end

    subgraph Runtimes["可插拔执行底座层 (AgentHarnessRegistry)"]
        DSH["L0 DSH Native Driver<br/>ctx.sessionController + decorate + Native Preset"]
        Claude["ClaudeCodeHarness<br/>stream-json 双向流 / --resume / BYOS"]
        Codex["CodexCliHarness<br/>app-server JSON-RPC / exec --json + resume / BYOS"]
        ExtBridge["Scoped Werden Orch Bridge (Ephemeral MCP)<br/>werden_orch_ask · werden_orch_report · context"]
    end

    UI <--> Bridge
    Bridge <--> Spec
    Bridge <--> Orch
    Bridge <--> Reg
    Spec <--> DB
    Orch <--> DB
    Orch --> DSH
    Orch --> Claude
    Orch --> Codex
    Claude -. "双向 ask/reply & worker_done" .-> ExtBridge
    Codex -. "双向 ask/reply & worker_done" .-> ExtBridge
    ExtBridge --> Orch
```

---

## 3. 一等公民的 3 层智能体层级体系（E-D4）

### 3.1 数据契约升级（`packages/core/contracts/src/agent-spec.ts`）

在完全向后兼容既有 `agent_revisions` 数据（旧记录缺省按顶层 L1 解释）的前提下，为 `WerdenAgentSpec` 引入层级、外部底座配置与包元数据三个可选一等字段：

```ts
export type AgentRuntimeId = 'dsh-native' | 'claude-code' | 'codex'
export type AgentIsolationMode = 'workspace-scoped' | 'isolated-dir' | 'git-worktree'
export type AgentVisibility = 'topbar' | 'roster-only'

export interface AgentHierarchyConfig {
  /**
   * 所属父智能体 ID：
   * - L0 总控（werden-supervisor）：null
   * - L1 顶层专家 / 自建主智能体：'werden-supervisor' 或 null（逻辑深度均为 1）
   * - L2 子智能体：指向具体 L1 父智能体 ID（如 'werden-math'）
   */
  parentAgentId?: string | null
  /**
   * 允许该智能体向下派发的子智能体 ID 白名单（可跨底座混编）。
   * 运行时与代码注册的 SpecialistDomain.delegatablePresets 取并集，再过滤已归档或缺失插件的成员。
   */
  delegatableAgentIds?: string[]
  /** 仅 L0/L1 有效：并发子任务上限与默认隔离策略。 */
  maxConcurrentChildren?: number
}

export interface ExternalRuntimeConfig {
  /** 工作区隔离策略（默认 workspace-scoped，严守单一数据仓）。 */
  isolation: AgentIsolationMode
  /** 外部 CLI 专属模型别名（如 claude sonnet/opus、codex o3/gpt-5-codex），'auto' 表示跟随本机 CLI 默认。 */
  externalModel?: string
  /** 推理强度（low / medium / high / xhigh，透传给支持该能力的外部底座）。 */
  reasoningEffort?: 'low' | 'medium' | 'high' | 'xhigh'
  /** 单回合最长执行时间（毫秒，默认 300_000，硬上界 1_800_000）。 */
  turnTimeoutMs?: number
  /** 会话结束后是否保持外部会话 ID 供多轮续接（对齐 Orca --keep-open，默认 true）。 */
  keepOpen?: boolean
  /** 是否在外部执行时自动注入只读科研上下文与 Werden 协作桥（ask/report）。 */
  enableOrchBridge?: boolean
  /** 是否允许外部 Agent 使用联网能力（默认 false，需显式开启或 ask 审批）。 */
  allowNetwork?: boolean
}

export interface AgentPackageMeta {
  version?: string          // SemVer，如 "1.0.0"
  author?: string
  license?: string          // 建议 SPDX，如 "MIT" / "Apache-2.0"
  tags?: string[]           // 如 ["math", "lean4", "codex"]
  homepage?: string
  registryId?: string       // 来自远端市场时的唯一包标识
}

export interface WerdenAgentSpec {
  id: string
  name: string
  role: string
  kind: 'builtin' | 'custom' | 'external'
  baseBuiltinId?: BuiltinPresetId
  runtime: AgentRuntimeId
  mode: 'primary' | 'subagent' | 'all'
  visibility?: AgentVisibility // 默认：mode==='subagent' 为 'roster-only'，其余为 'topbar'
  model: string
  tone: number
  skills: string[]
  plugins: string[]
  mcpServers: string[]
  permissions: {
    default: AgentPermission
    write_werden_dir: 'deny' // 不可变硬不变量
    mcp: AgentPermission
    overrides: Record<string, AgentPermission>
  }
  systemPrompt: string
  hierarchy?: AgentHierarchyConfig
  runtimeConfig?: ExternalRuntimeConfig
  packageMeta?: AgentPackageMeta
  provenance?: AgentProvenance
}
```

### 3.2 内置 3 层标准树与数学子智能体显式化

[packages/core/workspace/src/agent-spec.ts](../../packages/core/workspace/src/agent-spec.ts) 中的 `builtinSpecs` 显式声明层级关系，不再依赖 `packages/math/core` 隐藏的运行时硬编码：

```text
L0 (depth 0)  werden-supervisor（小准 · 课题总控）
 ├── L1 (depth 1)  werden-literature（文献情报分身）
 ├── L1 (depth 1)  werden-math（数学研究分身 · delegatableAgentIds: [explorer, referee]）
 │    ├── L2 (depth 2)  werden-math-explorer（数学证明探索者 · parentAgentId: werden-math · mode: subagent）
 │    └── L2 (depth 2)  werden-math-referee（数学独立审稿人 · parentAgentId: werden-math · mode: subagent）
 ├── L1 (depth 1)  werden-ideation（科研构想）
 ├── L1 (depth 1)  werden-experiment（实验设计）
 ├── L1 (depth 1)  werden-figures（科研图表）
 ├── L1 (depth 1)  werden-manuscript（论文写作）
 ├── L1 (depth 1)  werden-patent（专利交底）
 ├── L1 (depth 1)  werden-presentation（学术演示）
 └── L1 (depth 1)  <用户自建或导入的顶层智能体 / 外部 Claude Code · Codex 专家>
      └── L2 (depth 2)  <用户挂载的任意子智能体，可混编 DSH / Claude Code / Codex>
```

**跨底座混编范例**：
- 研究者可以在 `数学研究分身`（L1，DSH 原生）下直接点击 `+ 添加子智能体`，新增一个运行在 **Codex 底座** 的 `Lean 4 形式化编码员`（L2）或把 `数学独立审稿人` 克隆改为 **Claude Code 底座**；
- `数学研究分身` 通过统一工具 `werden_domain_dispatch` 派发时，无需关心下属是 DSH 原生还是外部 CLI——编排器自动按目标成员的 `runtime` 路由执行，并把结果统一回传给 `数学研究分身`。

### 3.3 层级不变量与校验规则（`AgentStore` 写入层强制）

每次 `agents.save` / `agents.import` / `agents.clone` 均在同一 SQLite 事务内执行 5 条图校验，违背即抛出 `INVALID_HIERARCHY`：

1. **禁止自引用与环路**：沿 `parentAgentId` 向上追溯绝不允许回到自身或出现环。
2. **严格 3 层深度上限（`depth <= 2`）**：
   - `werden-supervisor` 恒为 L0（`depth = 0`，禁止设置非空 `parentAgentId`）；
   - 普通顶层成员（`parentAgentId` 为 `null` / `undefined` / `'werden-supervisor'`）为 L1（`depth = 1`）；
   - `parentAgentId` 指向 L1 成员的为 L2（`depth = 2`，自动约束 `mode = 'subagent'`、`visibility = 'roster-only'`，且 `delegatableAgentIds` 必须为空）；
   - 禁止向 L2 成员再挂子节点（拒绝 `depth >= 3`）。
3. **父子双向一致性**：当子智能体声明 `parentAgentId = P` 时，若用户未显式从 `P.hierarchy.delegatableAgentIds` 中移除，系统在查询有效下属清单时自动纳入 `parentAgentId === P` 的活跃 L2 成员（与 `P.hierarchy.delegatableAgentIds`、`SpecialistDomain.delegatablePresets` 联合解析，并支持在父节点显式禁用某个下属）。
4. **删除/归档保护**：归档仍有活跃 L2 子智能体的 L1 成员时，默认拒绝（`HAS_ACTIVE_CHILDREN`）或由前端提示用户选择「一并归档子智能体 / 将子智能体解绑为顶层自定义成员」。
5. **顶栏清爽约束**：`/werden/api/presets` 仅返回 `visibility !== 'roster-only'` 且 `mode !== 'subagent'` 的 L0/L1 成员；L2 子智能体在团队配置树、父级岗位说明书和对话派活卡中可见，不挤占顶栏切换条。

---

## 4. Orca 式外部 Agent 操控架构（Codex / Claude Code 及可扩展 Harness SPI）

### 4.1 统一执行底座 SPI（`ExternalAgentHarness`）

废除当前 [adapters.ts](../../packages/core/agents/src/runtime/adapters.ts) 中“死锁版本号 + 禁用工具 + 一次性文本管道”的原型设计，升级为可扩展的插件化 Harness SPI，使 Claude Code、Codex 与未来其他外部 CLI Agent（如 OpenCode、Gemini CLI）共享同一套控制面：

```ts
export interface HarnessCapabilities {
  streamingJson: boolean          // 结构化流式事件
  multiTurnResume: boolean        // 支持基于 externalSessionId 续接多轮
  interactiveApproval: boolean    // 支持运行中双向工具审批回调
  liveSteer: boolean              // 支持运行中追发指令或优雅中断重发
  modelSelection: boolean         // 支持指定模型/推理等级
  workspaceSandbox: boolean       // 原生支持只读/工作区写沙箱
}

export interface HarnessProbeResult {
  id: ExternalRuntime
  available: boolean
  degraded: boolean
  executablePath?: string
  version?: string                // 如 "2.1.x (Claude Code)" / "codex-cli 0.16x.x"
  authStatus: 'authenticated' | 'unauthenticated' | 'unknown'
  authIdentity?: string           // 脱敏账号提示（如 "ChatGPT Plus" / "Claude Pro"，不含 token）
  capabilities: HarnessCapabilities
  reason?: string                 // 不可用或降级时的中文可操作引导
  installHint?: string
}

export interface HarnessTurnRequest {
  runId: string
  dispatchId: string
  externalSessionId?: string      // 有值则 --resume / thread/resume，无值则新建会话
  cwd: string                     // 经安全解析后的工作目录（单仓授权目录或隔离目录/worktree）
  allowedWriteRoots: readonly string[] // 显式写白名单（绝不包含 .werden/ 与 objects/*/versions/）
  prompt: string
  systemPrompt?: string
  skillPaths?: readonly string[]  // 挂载技能文件目录（只读）
  permissionProfile: 'restrict' | 'ask' | 'allow'
  model?: string
  reasoningEffort?: 'low' | 'medium' | 'high' | 'xhigh'
  allowNetwork: boolean
  orchBridge?: {                  // 仅委派模式注入的 Orca 式双向协作桥
    mcpCommand: readonly string[]
    env: Readonly<Record<string, string>> // 含一次性 nonce token、runId、dispatchId
  }
  signal: AbortSignal
}

export interface ExternalAgentHarness {
  readonly id: ExternalRuntime
  probe(signal?: AbortSignal): Promise<HarnessProbeResult>
  runTurn(
    req: HarnessTurnRequest,
    callbacks: {
      onSessionBound(externalSessionId: string): void
      onEvent(event: NormalizedExternalEvent): void
      onApprovalRequest(req: ExternalApprovalRequest): Promise<'allowed-once' | 'rejected'>
    },
  ): Promise<HarnessTurnResult>
}
```

### 4.2 Claude Code 与 Codex CLI 真实协议适配规范

#### 1) BYOS 探测与跨平台可执行解析（解决 Windows 与版本号卡死）
- **版本检测改用语义范围下限**：不再写死精确版本号字符串，改为解析 SemVer（如 Claude Code `>= 1.0.0`、Codex CLI `>= 0.1.0`）并按实际探测到的 CLI `--help` 能力开关动态协商协议（例如探测是否支持 `codex app-server`、`--input-format stream-json`），旧版自动降级到单向流模式并在 `HarnessProbeResult` 如实标注 `degraded` 与能力差异。
- **Windows 安全执行策略**：优先解析原生 `.exe`；当用户通过 `npm i -g @anthropic-ai/claude-code` 或 `@openai/codex` 安装为 `.cmd` 时，**严禁调用 `shell: true` 拼接命令行**，改为解析 `.cmd` 指向的 JS 入口脚本后经 `process.execPath`（或宿主 `node`）+ `execFile` 零 Shell 拼接启动（具体路径经 `realpath` 与非网络 UNC 校验；不可解析时明确提示用户配置原生可执行路径）。
- **认证检查**：执行只读状态查询（Claude `auth status --json`、Codex `login status`），读取并脱敏登录状态，绝不触碰或拷贝用户的 `~/.claude` / `~/.codex` 凭据文件。

#### 2) Claude Code Harness（双模式协议）
- **优先模式（双向 `stream-json` 控制流，支持运行中审批与多轮保活）**：
  - 启动：`claude -p --input-format stream-json --output-format stream-json --verbose`
  - 多轮续接：携带 `--resume <externalSessionId>`（首轮从 `system` / `result` 事件捕获 `session_id` 持久化至 `external_sessions`）；
  - 系统提示词：写入临时只读文件并传 `--append-system-prompt-file <tmpPromptFile>`（保留 Claude Code 核心编码/工具推理能力，叠加 Werden 角色职责与证据红线）；
  - 权限档位映射：
    - `restrict` → `--permission-mode plan`（或限制 `--allowedTools Read,Glob,Grep`）；
    - `ask` → `--permission-mode default` + 通过双向 `stream-json` `control_request` 将工具写/命令执行实时桥接到工作台 `ApprovalTakeoverBar`（仅暴露 `allowed-once` / `rejected`）；
    - `allow` → `--permission-mode acceptEdits`（在授权目录或隔离目录/worktree 内自主改文件，高危破坏性命令仍由前置守卫与沙箱约束）；
  - 协作桥挂载：当 `orchBridge` 启用时，生成临时的 `--mcp-config <ephemeral.json>`（配合 `--strict-mcp-config` 避免意外带入无关个人 MCP），将 `werden_orch_ask` / `werden_orch_report` 暴露给该 Worker。
- **降级模式（旧版 CLI）**：单向 `claude -p --output-format stream-json --verbose [--resume <id>]`，前置 Decision Gate 审批后按选定档位运行。

#### 3) Codex CLI Harness（双模式协议）
- **优先模式（`codex app-server` stdio JSON-RPC 2.0，最贴合 Orca 体验）**：
  - 进程受管启动 `codex app-server`（支持空闲超时回收与 `ctx.effect` 清理）；
  - 标准握手 `initialize` → `initialized`；
  - `thread/start`（首次）或 `thread/resume`（续接，附带持久化 `threadId`）→ `turn/start`；
  - 实时接收 `item/started` / `item/delta` / `item/completed` 流式事件，以及**原生双向审批请求**（命令执行 / 文件修改 → 映射至工作台 `ApprovalTakeoverBar`）；
  - 权限档位映射：
    - `restrict` → `sandbox: 'read-only'` + `approvalPolicy: 'on-request'`；
    - `ask` → `sandbox: 'workspace-write'` + `approvalPolicy: 'on-request'`（每次写/执行弹工作台审批）；
    - `allow` → `sandbox: 'workspace-write'` + `approvalPolicy: 'never'`（仅限授权工作区或隔离 worktree，且强制关闭 `danger-full-access` 除非后续单独安全审查批准）。
- **降级模式（`codex exec --json` + `codex exec resume`）**：
  - 首轮：`codex -a <policy> exec --json --sandbox <mode> -C <cwd> -`（捕获 `thread.started.thread_id`）；
  - 后续轮：`codex -a <policy> exec resume <thread_id> --json ...`；
  - 禁用 `--no-daemon` 跨会话串扰风险（吸收 Orca 已知踩坑经验），每个受管运行显式绑定 `cwd` 与 `thread_id`。

### 4.3 混合工作区隔离与安全守卫（E-D2 核心落地）

| 隔离档位 | 适用场景 | 物理目录位置 | 写入边界与回流机制 |
| --- | --- | --- | --- |
| **`workspace-scoped`（默认）** | 日常分析、文献代码复核、撰写/修改单个对象草稿 | `<UserScienceRoot>/objects/<objectId>/draft/`（绑定对象时）或 `<UserScienceRoot>/topics/<topicSlug>/work/`（课题级工作目录） | ① 通过 CLI 沙箱 + 路径守卫**禁止任何方式写入 `.werden/` 与 `objects/*/versions/`**；<br/>② 回合结束自动计算文件变更摘要（`git status` 或 mtime/hash Diff），产出 `diff` 卡片供用户或上级审阅。 |
| **`isolated-dir`（按需隔离目录）** | 试探性脚本、数据处理、防止污染课题主稿的沙盒试跑 | `<UserScienceRoot>/.werden/sandboxes/<runId>/`（从目标草稿浅拷贝输入文件） | 外部 Agent 在独立副本内自由读写与运行测试；完成后生成变更补丁与产物清单，由用户或上级总控确认后「采纳回写」至目标 `objects/<id>/draft/`，收尾自动回收沙箱。 |
| **`git-worktree`（按需并行 Worktree，借鉴 Orca）** | 课题绑定的代码仓库/实验工程/Lean 4 Lake 项目，尤其适合**多路并行探索**（如数学 2 个探索者或实验多组消融并发改代码） | `<repoRoot>/.werden-worktrees/<runId>`（分支 `werden/run-<shortId>`） | 仅当目标工作目录本身是合法 Git 仓库时激活；每路并发 Worker 独占一个 worktree 互不踩踏；收敛后在工作台查看统一 Diff，用户确认后合并或摘取成果文件，自动 `git worktree remove` 清理（崩溃重启后由启动回收器扫描孤儿 worktree）。 |

**P7 证据红线（铁律不松动）**：
- 外部 Agent（Claude Code / Codex）运行产出的分析结论、代码测试结果或数学证明草稿，其来源元数据强制标注 `runtime: 'claude-code' | 'codex'` 与 `evidenceGrade`（如未过 Lean 4 内核或出处审计，一律标记 `informal_unaudited` / `degraded`），**严禁伪造文献 `[[cite:anchorId]]` 锚点或冒充形式化终验通过**。

### 4.4 Orca 式编排控制面与数据库演进（`werden.db` Schema v7）

在 [packages/core/workspace/src/facts.ts](../../packages/core/workspace/src/facts.ts) 将 `WORKSPACE_SCHEMA_VERSION` 从 `6` 升至 `7`（沿用既有的自动 `VACUUM INTO werden.db.v6.backup` 平滑迁移机制），新增 5 张轻量控制表，对齐 Orca 的 `OrchestrationDb`：

```mermaid
erDiagram
    TOPICS ||--o{ ORCHESTRATION_TASKS : "课题内任务 DAG"
    ORCHESTRATION_TASKS ||--o{ ORCHESTRATION_DISPATCHES : "1..N 次执行派发"
    ORCHESTRATION_TASKS ||--o{ TASK_DEPS : "前置依赖边"
    ORCHESTRATION_DISPATCHES ||--o{ ORCHESTRATION_MAILBOX : "双向消息 / ask-reply"
    ORCHESTRATION_DISPATCHES ||--o{ DECISION_GATES : "人工或上级决策门禁"
    SESSION_BINDINGS ||--o| EXTERNAL_SESSIONS : "直聊或保活外部会话映射"

    ORCHESTRATION_TASKS {
        string task_id PK
        string topic_id FK
        string parent_session_id "派发方会话 (L0 或 L1)"
        string parent_task_id "可选：L1 转派 L2 时的上级任务"
        int depth "0 / 1 / 2，强制 <= 2"
        string target_agent_id "目标成员 ID"
        string object_id "可选：关联科研对象"
        string status "pending|ready|dispatched|waiting_gate|waiting_reply|completed|failed|cancelled"
        string doc "spec, isolation, artifacts, summary, createdAt, updatedAt"
    }

    ORCHESTRATION_DISPATCHES {
        string dispatch_id PK
        string task_id FK
        string run_id FK "关联既有 agent_runs"
        string runtime "dsh-native|claude-code|codex"
        string child_session_id "DSH 原生子会话 ID 或合成外部会话 ID"
        string external_session_id "Claude session_id / Codex thread_id"
        string workdir "实际运行目录（含 worktree 路径）"
        int keep_open "1=完成后保持可续接"
        string status "starting|running|waiting_gate|idle_open|completed|failed|interrupted"
    }

    ORCHESTRATION_MAILBOX {
        string msg_id PK
        string dispatch_id FK
        string direction "parent_to_worker|worker_to_parent"
        string kind "task|instruction|ask|reply|progress|worker_done"
        string status "pending|delivered|answered"
        string doc "body, artifacts, question, correlationId, createdAt"
    }

    DECISION_GATES {
        string gate_id PK
        string dispatch_id FK
        string session_id "推送到哪个工作台会话的 ApprovalTakeoverBar"
        string kind "launch_external|tool_write|tool_shell|network|merge_worktree"
        string status "pending|allowed_once|rejected|expired"
        string doc "title, summary, commandOrDiff, requestedAt, resolvedAt"
    }

    EXTERNAL_SESSIONS {
        string session_id PK "对应 session_bindings.id"
        string runtime "claude-code|codex"
        string external_session_id "底层 CLI 的 session_id / thread_id"
        string workdir
        string isolation_mode
        string doc "turnsJsonRef, model, updatedAt"
    }
```

### 4.5 统一双入口：委派协作 vs 工作台直聊外部 Agent

1. **受管委派模式（L0/L1 → L1/L2，支持跨底座）**：
   - 将现有 [tools.ts](../../packages/core/agents/src/tools.ts) 的 `delegate_agent`、`werden_dispatch_session`、`werden_domain_dispatch` 底层收敛到统一的 `Orchestrator.dispatchTask()`：
     - 目标为 `dsh-native`：走既有 DSH 子会话预铸 + `delivery` 收件箱投递；
     - 目标为 `claude-code` / `codex`：创建 `orchestration_tasks` + `orchestration_dispatches`；若权限为 `ask` 且未预批准则创建 `DECISION_GATES` 推送至当前会话的 `ApprovalTakeoverBar`；批准后调用对应 `ExternalAgentHarness.runTurn()`；
     - **Orca 式双向交互**：外部 Worker 调用注入的 `werden_orch_ask` 工具时，写入 `orchestration_mailbox(kind='ask')` 并挂起该工具调用，同时 `steer` 唤醒上级智能体（或在直聊/办公室中标为「需要你回复」）；上级调用 `werden_reply_to_worker`（或用户回复）后，解除阻塞继续运行；
     - **保活追发（`keep-open`）**：Worker 调用 `werden_orch_report(status='completed')` 或自然结束回合后，若 `keep_open=1`，上级可通过 `werden_send_to_session` / `werden_domain_send` 无缝按 `external_session_id` 续接追问或要求返工。
2. **工作台直聊模式（用户直接点选外部底座成员对话）**：
   - 解除 [orchestrator.ts](../../packages/core/agents/src/orchestrator.ts#L197) 对 `runtime !== 'dsh-native'` 的阻断：
     - `POST /werden/api/sessions` 为外部底座成员同样创建一条标准 `session_bindings`（归属当前 `topicId`）+ 一条 `external_sessions` 记录；
     - `POST /werden/api/sessions/:id/prompt` 与 `GET /werden/api/sessions/:id/stream` 识别到 `binding.runtime !== 'dsh-native'` 时，路由至 `ExternalSessionDriver`：
       - 将用户输入与 `@Object` / `@Asset` 上下文切片传给 `ExternalAgentHarness.runTurn()`；
       - 将外部 CLI 吐出的推理文本、工具调用（Bash/Read/Edit/Search/Web）、文件 Diff 和审批请求，经 **同构投影器** 转换为与 DSH 完全相同的 `BridgeTurn` / `ToolResultView` / `pendingTakeovers` SSE 事件流，落盘至私有运行事件日志供刷新重放；
       - 前端 `AgentChatThread`、`ComposerPanel`、`ApprovalTakeoverBar` **零特判即可直接渲染外部 Agent 对话**！

---

## 5. 自定义创建、本地上传导入与远端社区发布体系（E-D3）

### 5.1 开放包规范：`Werden Agent Package v1`

为兼容单人分享、多智能体家族（含父子层级 + 技能）以及主流外部生态，定义双形态标准包：

#### 形态 A：单智能体 Markdown 文件（`<agent-id>.md`）
直接演进自现有 [renderAgentMarkdown](../../packages/core/workspace/src/agent-spec.ts#L118-L124)，兼容双向导出与导入：
```markdown
---
schema: "werden-agent.v1"
id: "custom-lean4-prover"
name: "Lean 4 形式化证明员"
role: "将数学证明草图编译为无 sorry 的 Lean 4 代码"
kind: "custom"
runtime: "codex"
mode: "subagent"
visibility: "roster-only"
hierarchy: {"parentAgentId": "werden-math"}
runtimeConfig: {"isolation": "git-worktree", "keepOpen": true, "allowNetwork": false}
skills: ["formal-lean4-check"]
plugins: ["werden-math-explorer"]
mcpServers: []
permissions: {"default": "ask", "write_werden_dir": "deny", "mcp": "ask", "overrides": {}}
packageMeta: {"version": "1.0.0", "author": "alice", "license": "MIT", "tags": ["math", "lean4"]}
---

你是专攻 Lean 4 形式化验证的证明子智能体……
```

#### 形态 B：完整套件压缩包（`<slug>.werden-agent.zip`）
适用于分享「一个 L1 领域总控 + 多个 L2 子智能体 + 配套用户自定义技能」的整套生态能力：
```text
math-lean4-pack.werden-agent.zip
├── manifest.json              # schema: "werden-agent-bundle.v1", name, version, author, license, entryAgentId, agents[], skills[]
├── NOTICE.md                  # 许可证与第三方归属说明
├── agents/
│   ├── math-lead.md           # L1 父智能体（declares delegatableAgentIds）
│   ├── lean4-coder.md         # L2 子智能体（runtime: codex, parentAgentId: math-lead）
│   └── lean4-referee.md       # L2 子智能体（runtime: claude-code, parentAgentId: math-lead）
└── skills/
    └── lean4-tactics/
        ├── SKILL.md           # 落盘至 <UserScienceRoot>/.werden/user-skills/，不触碰随包哈希锁！
        └── references/
```

> **随包技能隔离红线**：用户上传导入的自定义技能一律落盘在 `<UserScienceRoot>/.werden/user-skills/<skillId>/`，通过独立的运行时 `UserSkillProvider`（遵循宿主契约 H57 `ctx.skills.registerProvider`）注册进 Werden 受管会话，**绝不写入 `packages/core/skills/skills/`**，彻底保护随包技能的 SHA-256 哈希锁（`skills-integrity.spec.ts`）与普通 DSH 会话纯净度。

### 5.2 多生态格式自动转译器（Converters）

上传入口自动识别以下 4 类输入格式，统一转为 `ImportCandidate[]`：

| 输入格式 | 识别特征 | 转译规则与安全降格 |
| --- | --- | --- |
| **Werden 原生 `.md` / `.json`** | `schema: "werden-agent.v1"` 或含标准 `WerdenAgentSpec` 键 | 无损保留提示词、层级、技能与外部底座建议；外来工具权限默认降格至 `ask`（`write_werden_dir` 锁死 `deny`）。 |
| **Werden 套件 `.werden-agent.zip`** | 根目录含 `manifest.json`（`werden-agent-bundle.v1`） | 整体解析整棵父子智能体树与附带 `skills/`；自动做全树 DAG 深度 `<= 2` 校验。 |
| **Claude Code Subagent `.md`** | `.claude/agents/*.md` 格式（frontmatter 含 `name`、`description`、`tools`、`model`） | 自动映射：`name`→`name`、`description`→`role`、body→`systemPrompt`、`runtime` 默认建议 `claude-code`（用户可在预览页改选 `dsh-native`）；`tools` 白名单映射为权限建议并标记 `permissionsMapped: false` 强制人工复核。 |
| **Codex / Orca Agent 定义（`.json` / `.toml` / `.md`）** | 含 Codex/Orca 角色配置字段 | 转译提示词、建议底座 `codex`、沙箱模式映射到 `permissions` + `runtimeConfig.isolation`，同样强制预览复核。 |

### 5.3 两阶段安全上传导入流水线（Bridge API）

在 [packages/core/bridge/src/hub-operations.ts](../../packages/core/bridge/src/hub-operations.ts) 新增以下路由（复用 owner 鉴权与请求体预算）：

| 路由 | 方法 | 职责与安全门禁 |
| --- | --- | --- |
| `agents/import-preview` | POST（上限 16 MiB） | 接收上传文件内容（Base64 或文本 + 文件名），执行：① Zip 防穿越 / 禁符号链接 / 防解压炸弹（总解压 ≤ 32 MiB、文件数 ≤ 200）；② 全文 `scanSecretsLinear` 拦截凭据泄漏；③ 格式识别与转译；④ ID 冲突检测（对比现有成员）、父节点存在性与深度 `<= 2` 校验、缺失依赖插件/外部底座提示；⑤ 返回只读 `ImportPreviewReport` + 短期有效 `previewToken`（不写盘）。 |
| `agents/import-confirm` | POST | 提交 `previewToken`、冲突解决策略（`rename` / `overwrite-revision` / `skip`）、目标挂靠父节点覆盖（可选把上传的单智能体直接挂到某个 L1 下作 L2）、以及用户逐项复核后的 `permissions`；在同一事务内落盘 `AgentStore`（写入 `provenance`）+ 落盘 `.werden/user-skills/` + 广播 `agent-revised` 事件。 |
| `agents/export-bundle` | POST | 将指定智能体（可选勾选「包含其下属子智能体与关联用户技能」）打包导出为标准 `.werden-agent.zip`（含自动脱敏检测与 `NOTICE.md`）。 |

### 5.4 远端社区仓库与智能体市场发布架构（A3 核心扩展）

严守主规则「不绑定硬编码私有服务地址、密钥走 `ctx.credentials.resolve`、未确认绝不静默上传」：设计可插拔的 **`AgentRegistryProvider`** 接口，内置两种标准实现：

```ts
export interface RegistryPackageSummary {
  registryId: string
  packageId: string
  name: string
  version: string
  summary: string
  author: string
  license: string
  tags: string[]
  runtimes: AgentRuntimeId[]
  agentCount: number          // >1 表示含父子层级套件
  hasBundledSkills: boolean
  downloadUrl: string
  sha256: string
  updatedAt: string
}

export interface AgentRegistryProvider {
  readonly id: string
  readonly kind: 'github-repo' | 'http-registry'
  readonly label: string
  listPackages(query: { q?: string; tag?: string; runtime?: AgentRuntimeId }, signal: AbortSignal): Promise<{
    items: RegistryPackageSummary[]
    degraded: boolean
    reason?: string
  }>
  fetchPackageBundle(pkg: RegistryPackageSummary, signal: AbortSignal): Promise<Uint8Array> // 下载并校验 sha256
  publishBundle(input: PublishRequest, signal: AbortSignal): Promise<PublishReceipt>
}
```

#### 双远端通道落法
1. **通道 A · GitHub 开源社区仓库（默认公共生态，对标 Orca `orca-community-plugins`）**
   - 索引读取：拉取配置仓库（如 `YangAeronautics/werden-science-agents`，可在设置页改为任意社区/课题组仓库）的 `registry/index.json`，本地做短 TTL 缓存；断网或限流时显式 `degraded: true` 返回缓存或空态。
   - **安装流程**：拉取目标压缩包 → 核验 `sha256` → **无缝送入第 5.3 节同一条 `agents/import-preview` → `agents/import-confirm` 安全复核管线**，绝不绕过权限审查。
   - **发布上传流程（PR 投稿，安全可审计）**：
     1. **发布前强制脱敏审计（Pre-Publish Gate）**：扫描提示词、配置与附带技能——若命中 `scanSecretsLinear`（API Key / Token / 私钥）或发现本机绝对路径（`<home>/...`）或私有课题 ID，**直接阻断并高亮标红**，必须清理后才能发布；
     2. **元数据补全**：填写包名、SemVer 版本、SPDX 开源许可证（默认 MIT）、学科标签、是否携带下属子智能体树与自定义技能；
     3. **提交流程**：通过 `ctx.credentials.resolve(credentialRef('GITHUB_TOKEN'))`（或可选本机已登录 `gh` CLI）自动 Fork 目标社区仓库 → 新建分支 `submit/<packageId>-v<version>` → 提交打包文件与 `index` 片段 → 创建 Pull Request，返回 PR 链接作为 `PublishReceipt`。若未配置任何远端凭据，**显式降级**为「导出标准 `.werden-agent.zip` + 复制 PR 提交说明」，不把用户卡死。
2. **通道 B · 标准 HTTP 智能体市场（课题组内网 / 企业 / 未来官方市场）**
   - 用户/管理员在设置中配置任意符合开放协议的 Registry URL + 凭据引用名（经 `ctx.credentials.resolve` 实时解析，不落明文）：
     - `GET <base>/v1/index.json`（检索列表）
     - `GET <base>/v1/packages/<id>/<version>.zip`（下载包体 + SHA-256 头）
     - `POST <base>/v1/packages`（`multipart/form-data` 上传经脱敏门禁的 `.werden-agent.zip` + 签名元信息，返回审核/发布回执 URL）。

对应新增 Bridge 路由：`registry/sources`、`registry/search`、`registry/install-preview`、`registry/publish-check`、`registry/publish`。

---

## 6. UI / 交互设计规范（`Agent-UI` 同步演进，严守岗位说明书美学）

所有界面改造遵循 [AGENTS.md](../../AGENTS.md) §0.4 与 [科研工作台契约](research-workbench-contract.md)：先在 `YangAeronautics/Agent-UI`（`registry-web/`）按严格 TypeScript 选项与 `[data-werden-ui]` 令牌纪律修改并提 PR，再用锁定提交号的 `pnpm run ui:sync` 同步至本仓 `packages/client/ui-kit`。

### 6.1 团队配置左栏：从平铺升级为「3 层可折叠成员树」

延续既定的克制风格（无杂乱卡片墙、空闲不显状态点）：

```text
团队成员                                   [导入] [社区]
────────────────────────────────────────────────────────
内置科研团队
  [准] 小准 · 课题总控                       ● 运行中
  [文] 文献情报分身
  ▾ [数] 数学研究分身                        2 下属  [+]
      ├─ [探] 数学证明探索者                 DSH
      └─ [审] 数学独立审稿人                 Claude
  [构] 科研构想
  [实] 实验设计                              [+]
  [图] 科研图表
  ...

自定义与外部智能体
  ▾ [气] 气动实验总控                        DSH     [+]
      ├─ [算] CFD 算例编写员                 Codex
      └─ [核] 统计复核员                     Claude
  [注] 气动笔记                              Claude

+ 自建智能体 · ↑ 上传智能体文件
```

- **树形折叠与视觉层级**：有下属的 L1 成员左侧显示轻量折叠三角 `▾/▸` 与下属计数微标；L2 子智能体缩进 `1.25rem` 并带细竖导引线，右侧以极简等宽微标区分运行底座（`DSH` 默认省略保持清爽，外部底座显 `Claude` / `Codex`）。
- **行内挂载子智能体**：悬停任意 L1 成员时尾部浮现轻按钮 `+`（添加子智能体），点击可直接在该父智能体下新建空白 L2、克隆现有成员为 L2，或上传文件挂为 L2。

### 6.2 岗位说明书（`DossierPaper`）：增量新增两处，不破坏「点哪改哪」主流程

1. **元信息行增强**：
   - 继续在标题下方一行内承载：`职责定位 · @id · [层级胶囊：顶层成员 / 隶属于：数学研究分身] · [运行底座切换：DSH / Claude Code / Codex] · [模型与推理等级]`；
   - 选择外部底座时，元信息行旁提供轻入口「运行隔离：授权目录 ▾」（可原地切换 `授权目录` / `独立实验目录` / `Git Worktree`，并显示当前底座探针就绪/未登录诊断与修复提示）。
2. **新增「四、它能调度的子智能体」（仅 L0 / L1 成员显示）**：
   - 延续「一、它被告知什么 / 二、它会哪些技能 / 三、它能用哪些工具」的统一编号文档排版；
   - 逐行列出可派发的下属（名称、底座微标、状态、点击直跳该子智能体岗位说明书、一键移除解绑）；底部提供 `+ 新建子智能体` 与 `+ 挂载已有成员`。
3. **「更多（···）」菜单扩展**：
   - 保留 `克隆为新智能体`、`导出为 Markdown`、`恢复默认`、`删除`；
   - 新增 **`打包导出套件（含子智能体与技能）`** 与 **`发布到社区 / 市场…`**（弹出脱敏体检 + 元数据填写 + 提交 PR / 市场回执的域内模态）。

### 6.3 上传导入弹窗与生态市场流

- **上传入口**：左栏底部 `↑ 上传智能体文件`（支持拖拽或点选 `.md` / `.json` / `.werden-agent.zip`，兼容直接拖入 `.claude/agents/*.md`）。
- **导入预览与权限复核弹窗（域内模态，挂入 `PortalContainerProvider`，绝不锁宿主 `body`）**：
  - 展示识别出的来源格式、即将导入的智能体层级预览树、附带技能清单、缺失依赖警告、密钥扫描结果；
  - 逐行展示工具/MCP/外部底座权限（外部包默认降格为 `先确认` 或 `只读`），提供 ID 冲突处理选项与挂靠父节点选择器；点击「确认导入」完成落库并自动选中新成员。
- **社区仓库 / 市场视图**：在「科研能力库」或团队配置顶部的「社区」轻入口展示可检索的社区智能体卡片（标注学科、底座、是否含多智能体层级树、许可证），点击「预览并安装」直接复用同一套导入复核弹窗。

### 6.4 对话流与科研办公室的层级 & 外部 Agent 呈现

- **直聊外部 Agent**：用户选中 `Claude Code` 或 `Codex` 底座的智能体点击「去对话」，直接进入同构 `AgentChatThread`；工具调用以 `terminal` / `diff` / `read` 卡呈现，运行中触发的 `Decision Gate` 直接呈现在输入舱上方 `ApprovalTakeoverBar`（`允许一次` / `拒绝`）。
- **跨层调用链**：当 `小准 → 数学研究分身 → 探索者(Codex)` 运行时，对话流的 `SubagentDispatchCard` / `SubagentParallelGroup` 标注底座标识与层级深度，支持下钻查看子会话或外部 Run 实时流；[ResearchOffice](../../packages/client/ui-kit/src/client/registry/blocks/agent-ui/research-workbench/research-office.tsx) 中父子工位显示协同连线与「等待回复（`ask`）」/「等待审批（`gate`）」高亮提示。

---

## 7. DSH 宿主契约对齐与前置取证清单

本方案严格限于 [dsh-host-contract.md](dsh-host-contract.md) 已核实能力，不引入任何未证实私有 API；以下 4 项宿主/外部 CLI 实机细节在编码前标为 `UNKNOWN` / `EXTERNAL_REQUIRED`，需在 Wave B 首批探针中实测补录进 `dsh-host-contract.md`：

| 编号 | 待核实项 | 影响模块 | 核实方法与降级兜底 |
| --- | --- | --- | --- |
| **X1** | DSH `ctx.subprocess.spawn`（H38）在 `0.2.2-rc.5` 与 `alpha` 上是否支持**持久双向可写 `stdin` 流**（`stdio: { stdin: 'pipe' }`），还是仅支持一次性 `{ data: string }`（如当前 [adapters.ts](../../packages/core/agents/src/runtime/adapters.ts#L11) 声明）。 | Claude Code 双向 `stream-json` 与 Codex `app-server` | 若宿主 `ctx.subprocess` 不支持持续可写 `stdin` 管道，则在 `werden-agents` 内通过受管 `node:child_process.spawn`（带父进程心跳/Job 清理 + 环境变量凭据清洗 + `ctx.effect` 逆序终止）封装受控外部 Harness 进程，或优先走单轮 `--resume` 降级模式。 |
| **X2** | DSH `ctx.sandbox.confine`（Windows 桌面版 / Web 版）在 `workspace-write` 模式下是否可用（当前代码强要求 `enforcement === 'full'` 且 `mode: 'read-only'`）。 | 外部底座隔离执行 | 实测 Windows/macOS/Linux 三平台 `ctx.sandbox` 行为；若宿主仅支持只读或部分约束，**明确以外部 CLI 自身沙箱（Codex `--sandbox workspace-write` / Claude `--permission-mode`）+ Werden 路径守卫 + 可选 `isolated-dir`/`git-worktree` 承担写边界**，并在 UI 诚实标注隔离级别，绝不静默假称 OS 级全隔离。 |
| **X3** | `ctx.credentials.resolve`（H37）在未安装凭证存储插件时的行为，以及用户能否在科研设置中安全配置远端 Registry / GitHub Token 引用名。 | 社区发布上传（通道 A/B） | 缺凭证时自动降级为离线打包导出（`.werden-agent.zip` + 手动提交指引）。 |
| **X4** | 当前主流公开发行版 `claude` 与 `codex` CLI 在 Windows 下的真实 `--version`、`auth status`、`stream-json` 与 `app-server` 帧结构实机兼容测试。 | `ClaudeCodeHarness` / `CodexCliHarness` | 单元与门禁测试使用确定性脚本化假 CLI 夹具（`scripts/`）；真实外部 CLI 联调按验收标准标注 `EXTERNAL_REQUIRED`。 |

---

## 8. 分阶段落地路线图（Wave A–D）与验收门禁

为保持每批次改动边界清晰、全程满足 `pnpm run gate` 六门全绿且零文件冲突，拆分为 4 个有序波次：

| 波次 | 核心交付范围（独占写入包） | 验收标准（同提交带单测） |
| --- | --- | --- | --- |
| **Wave A · 一等 3 层层级与统一派发底座** | `packages/core/contracts`（`WerdenAgentSpec` v2 层级/运行配置/包元信息）<br/>`packages/core/workspace`（`agent-spec.ts` 内置数学树、`agent-store.ts` DAG 无环与 `depth<=2` 校验、归档子检查）<br/>`packages/core/agents`（合并 `Orchestrator` 与 `Delegation` 授权边界，支持 L1 领域总控派发自定义 L2）<br/>`packages/core/bridge`（`presets` 过滤与 `agents/list` 返回完整层级字段） | ① 数学三角色树形数据化；② 环路 / `depth >= 3` / 非法父节点拦截单测；③ 自定义 L1 创建 L2 并成功派发与 `fiber.dispose()` 无残留；④ `pnpm run gate` 全绿。 |
| **Wave B · Orca 式外部 Agent 运行时（Codex / Claude Code）** | `packages/core/workspace`（`facts.ts` Schema v7 + v6 备份迁移：`orchestration_tasks/dispatches/mailbox`、`decision_gates`、`external_sessions`）<br/>`packages/core/agents/src/runtime/`（`ExternalAgentHarness` SPI、BYOS 语义版本与 Windows 解析器、`ClaudeCodeHarness`、`CodexCliHarness`、三档隔离器含 `isolated-dir`/`git-worktree`、受管协作桥 `werden_orch_ask/report`）<br/>`packages/core/bridge`（外部 Agent 直聊路由 + 同构流式投影 + Decision Gate 审批闭环） | ① 假 Claude/Codex 双向流夹具覆盖首轮、`--resume` 多轮、`ask/reply` 阻塞回复、Decision Gate 允许/拒绝、中途 `abort`、孤儿 worktree 清理；② `.werden/` 与 `versions/` 写保护测试；③ 真机 Claude/Codex 联调单列 `EXTERNAL_REQUIRED`；④ `pnpm run gate` 全绿。 |
| **Wave C · 本地上传导入、用户技能隔离与远端社区发布** | `packages/core/workspace`（`UserSkillStore` 落盘 `.werden/user-skills/`，零触碰随包哈希锁）<br/>`packages/core/agents/src/registry/`（`Werden Agent Package v1` 编解码、Zip 安全校验、Claude Code `.claude/agents/*.md` 转译器、`AgentRegistryProvider` 的 GitHub PR 与 HTTP 市场双实现、发布前脱敏扫描门禁）<br/>`packages/core/bridge`（`agents/import-preview`、`agents/import-confirm`、`agents/export-bundle`、`registry/*` 路由） | ① Zip-Slip / 符号链接 / 炸弹 / 密钥泄漏阻断测试；② `.claude/agents/*.md` 与含父子树的 `.zip` 完整往返导入导出测试；③ GitHub PR & HTTP Registry Mock 发布与无凭据降级测试；④ `skills-integrity.spec.ts` 与 `pnpm run gate` 全绿。 |
| **Wave D · UI 树形岗位说明书、导入发布弹窗与办公室联动** | **先在 `Agent-UI`**：改造 `ResearchAgentHub`（3 层可折叠树、行内 `+ 添加子智能体`、岗位说明书「四、可调度下属」、外部运行隔离配置）、新增 `AgentImportDialog`、`AgentPublishDialog`、`AgentMarketDrawer`、增强 `ResearchOffice` 父子连线与待回复徽标；<br/>**再在本仓**：`pnpm run ui:sync` 锁提交同步，接线 `team-editor.tsx`、`research-surface.tsx` 与 `office-view.tsx`。 | ① `Agent-UI` `typecheck` + `registry:build` + `lint` 0 报错；② 本仓 `ui-kit` 严格 TS 选项 0 报错 + `[data-werden-ui]` 样式沙箱与卸载零残留测试；③ 真宿主多状态截图（数学树展开、自建子智能体、上传预览、外部底座直聊审批、社区发布）；④ `pnpm run gate` 六门全绿。 |

---

## 9. 审阅确认清单（动代码前请核对）

若对以下 3 个细粒度工程约定无异议，我即可按 **Wave A → Wave B → Wave C → Wave D** 顺序开立 Worktree 逐步落地：

1. **默认社区仓库目标**：GitHub 社区生态通道默认指向 `YangAeronautics/werden-science-agents`（允许用户在设置页切换为任意自有 GitHub 仓库或自建 HTTP Registry Endpoint）——是否认可该默认仓名？
2. **外部 Agent 协议优先级**：Claude Code 优先双向 `stream-json`（单向 `--resume` 兜底），Codex 优先 `app-server` JSON-RPC 2.0（`exec --json` + `resume` 兜底），**不引入 `node-pty` 原生 C++ 依赖**（避免跨 Node 24/Electron ABI 编译破碎）——是否同意？
3. **内置子智能体可见性**：内置 `数学证明探索者` 与 `数学独立审稿人` 在团队配置左栏折叠收纳在 `数学研究分身` 之下、不出现在对话页顶栏 Preset 切换条，且允许用户点击它们的岗位说明书查看/调整提示词、甚至切换其运行底座为 Codex 或 Claude Code——是否符合预期？
