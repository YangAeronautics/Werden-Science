# Werden-Science 插件生态架构、外部吸纳规范与垂直领域开发指南

本文档定义 `Werden-Science` 在 DeepSeek Harness（DSH）之上的**四层插件生态体系**、**外部开源能力吸纳评估矩阵**与**垂直学科领域插件 8 步标准接入 SOP**，并以首个三角色垂直领域范例 `@werden-science/dsh-math` 为参考实现。

相关契约文档：
- 最高开发主规则：[AGENTS.md](../../AGENTS.md)
- DSH 宿主契约速查表：[dsh-host-contract.md](dsh-host-contract.md)
- 多包工作区拓扑与双端构建：[workspace-spec.md](workspace-spec.md)
- 产品路线与智能体编排：[product-and-agent-architecture.md](product-and-agent-architecture.md)
- 科研工作台与对象画布契约：[research-workbench-contract.md](research-workbench-contract.md) · [object-topic-canvas-architecture.md](object-topic-canvas-architecture.md)

---

## 1. 四层插件生态体系与单向依赖律（L0–L3）

`Werden-Science` 严格以标准 `@deepseek-ai/cordis` 插件群寄生于 DSH 宿主，通过单一可安装组合包 `@werden-science/dsh-science`（`packages/bundle/science/cordis.patch.yml`）按稳定 `id` 组装所有组件，并保证任意 L2/L3 业务插件设为 `disabled: true` 时核心工作台与其他业务域照常运行。

```mermaid
flowchart TD
    L0["L0: DSH Official Host (Read-Only Contract: Cordis / SessionController / AgentPresets / WebServer / Slots)"]
    L1C["L1 Core Contracts (@werden-science/dsh-contracts: 5 Domain Primitives + Object/Bridge Types + Personas)"]
    L1W["L1 Core Workspace (@werden-science/dsh-workspace: Single UserScienceRoot + SQLite Facts + Bounded Sub-Delegation)"]
    L1A["L1 Core Agents (@werden-science/dsh-agents: Orchestrator + Scoped Decorate + Domain Skills + Revision Policy)"]
    L1B["L1 Core Bridge & Client (@werden-science/dsh-bridge, dsh-plugin-market, dsh-skills, dsh-ui-kit, dsh-workbench)"]
    L2D["L2 Optional Global / Infra (@werden-science/dsh-retrieval-digup, dsh-calc, dsh-session-import)"]
    L3L["L3 Domain: Literature (@werden-science/dsh-literature — 21 Tools + Three-Library Auto-Organizer)"]
    L3M["L3 Domain: Math Reference (@werden-science/dsh-math — Coordinator + Explorer + Referee + 3-Tier Verifier)"]
    L3F["L3 Domain: Figure Studio (@werden-science/dsh-figure-studio — werden_plot + Tavotto Runtime)"]
    L3X["L3 Future Verticals (Aero/CFD, Bioinformatics, ML Experimentation, Materials...)"]

    L1C --> L0
    L1W --> L1C
    L1A --> L1W
    L1B --> L1A
    L2D --> L1W
    L3L --> L1A
    L3M --> L1A
    L3F --> L1A
    L3X --> L1A
    L3M -. "Zero-Import Runtime Probe (ctx.get('tools'))" .-> L2D
```

### 1.1 层级职责与依赖铁律

| 层级 | 包范围 | 核心职责 | 允许依赖 | 严禁行为 |
| --- | --- | --- | --- | --- |
| **L0 宿主内核** | `@deepseek-ai/dsh*`、`@deepseek-ai/cordis` | 原生会话、工具/技能调度、Preset 注册、WebServer、前端 Slot 宿主 | 宿主内部 | 严禁分叉或魔改；严禁依赖 `dsh-host-contract.md` 未证实的私有 API |
| **L1 核心底座** | `packages/core/*`、`packages/client/*` | 单一数据仓、有界多智能体互通（`depth <= 2`）、五大通用领域原语、自绘科研工作台、桥接 API，以及科研能力市场的插件编排器 `@werden-science/dsh-plugin-market` | L0 + 同层单向（`contracts → workspace → agents → bridge`） | 严禁反向强依赖任何 L2/L3 业务插件；严禁把领域专属逻辑硬编码进总控或 UI 壳 |
| **L2 全局辅助 / 检索** | `packages/retrieval/*`、`packages/global/*` | 跨领域无状态基础能力（本地检索 Sidecar、`@werden-science/dsh-calc` 精确有理数/符号计算、只读历史导入） | L0 + L1（仅所需契约/工作区） | 严禁污染普通 DSH 会话；严禁要求 L3 编译期强耦合 |
| **L3 垂直科研领域** | `packages/literature/*`、`packages/math/*`、`packages/experiment/*` 及未来学科组 | 领域专属多角色工作流、确定性门控、领域技能与可审计产物交付 | L0 + L1；**仅允许运行时零导入探测 L2** | 严禁 L3 ↔ L3 编译期互依赖；严禁卸载后遗留工具、技能、路由或定时器 |

### 1.2 L1 五大通用领域原语（`@werden-science/dsh-contracts`）

为避免每个垂直学科插件重复造轮子，Wave 1 在 `packages/core/contracts/src/domain-primitives.ts` 沉淀了五组可跨学科复用的领域智能体原语：

1. **`ResearchBoard`**：共享研究发现白板契约——方向防重注册（覆盖活跃分支与历史死胡同）、带内部引用键（如 `[M-n]` / `[EXP-n]`）的结构化条目、硬字节上限（默认 44 KiB，满载拒写绝不静默丢弃）、两轮淘汰审稿裁决（`complete` / `minor_gap` / `fatal_gap` / `unverified_claim` + `gaps[]` + `finish: true` 封板与同级分支收敛清单）。
2. **`CompactStateSheet`**：原地覆写型紧凑现状表（默认 ≤60 行 `STATE.md`），防止长程推理/实验日志不断追加拖垮上下文窗口。
3. **`StaticGate`**：零执行静态反作弊与输入完整性门控接口（用于 Lean 4 反作弊、实验脚本安全静态检查、配置防篡改等）。
4. **`TieredVerifier` + P7 证据红线（`isFormallyAuditedEvidence`）**：显式分级核验协议（`tier1_static_referee` / `tier2_symbolic` / `tier3_lean_kernel`）与证据分级（`formal_verified` / `symbolic_checked` / `informal_unaudited`），强制要求任何非终验层级携带 `verified: false, degraded: true` 与显式降级原因。
5. **`CitedMemory` + 线性密钥扫描（`scanSecretsLinear`）**：按内部引用频次自动浓缩高价值课题记忆（显式标注是否包含未核验推理），并在任何持久落盘前以线性时间拦截疑似 API Key / Bearer Token / 私钥块泄漏。

### 1.3 有界多智能体互通闭环（`depth <= 2`）

```text
用户
 └─▶ 小准 · 课题总控 (werden-supervisor, depth 0)
      ├─▶ 文献情报分身 (werden-literature, depth 1)
      ├─▶ 数学研究分身 (werden-math, depth 1, delegatablePresets: [explorer, referee])
      │    ├─▶ 数学证明探索者 A (werden-math-explorer, mode: subagent, depth 2)
      │    ├─▶ 数学证明探索者 B (werden-math-explorer, mode: subagent, depth 2)
      │    └─▶ 数学独立审稿人   (werden-math-referee,  mode: subagent, depth 2)
      └─▶ 其他领域分身 (ideation / experiment / figures / manuscript / patent / presentation)
```

- **单向派发边界**：`werden-supervisor` 仅可见且仅可派发 `mode !== 'subagent'` 且依赖插件均已激活的顶层成员；领域总控仅可经 `werden_domain_dispatch` 派发自身白名单 `delegatablePresets` 中 `mode === 'subagent'` 的域内子分身；`depth === 2` 的子分身严禁继续向下派发（`NOT_SUPERVISOR` / `SESSION_DEPTH_LIMIT`）。
- **顶栏清爽与状态同步**：`/werden/api/snapshot` 与 `/werden/api/presets` 自动隐藏所有 `mode === 'subagent'` 的内部子分身，并在对应 L3 插件禁用时将其顶层入口标记为 `enabled: false`。
- **共享域自动解析**：`werden-math` 及其派出的探索者与审稿人自动共享 `<UserScienceRoot>/topics/<topic-slug>/math/<scopeId>/`，无需手动在提示词中传递路径，且所有并发写入经 `board.serialized()` 串行落盘。

---

## 2. 外部开源生态吸纳评估矩阵

引入任何外部科研框架、算法或运行时前，必须先从**三大吸纳模式**中选择最安全的一类，并逐项通过**四维准入审查**。

### 2.1 三大吸纳模式

| 模式 | 适用场景 | 典型样例 | 关键约束 |
| --- | --- | --- | --- |
| **模式 A：净室 TypeScript 重写（Clean-Room Port）** | 外部仓库为核心控制逻辑、规则引擎、评分协议或纯算法，且宿主/语言栈不同（如 Rust/Python → TS） | `openmathmodel/open-math-harness@687f2a20` 的静态反作弊门控、Protocol v3 评分与白板协议（→ `@werden-science/dsh-math`）；上代后端纯领域逻辑（→ `@werden-science/dsh-literature`） | 记录上游来源提交与许可证（如 Apache-2.0），按 Werden 架构净室实现并修复上游安全边界缺口；绝不照搬旧 UI/单课题目录/私有服务地址 |
| **模式 B：零导入运行时桥接（Zero-Import Runtime Bridge）** | 能力已由独立全局 DSH 插件或官方生态插件提供，多个 L3 领域按需复用 | `@werden-science/dsh-math` 通过 `ctx.get('tools')?.get('calc_eval')` 零编译耦合探测 `@werden-science/dsh-calc`（Tier 2 反例核验） | 禁止跨 L2/L3 添加 `package.json` 编译依赖；目标插件未安装时必须显式降级并给出清晰安装提示 |
| **模式 C：锁版本受管运行时 / Sidecar（Pinned Runtime / Sidecar）** | 依赖重型原生二进制、编译器内核或 Python 科学计算生态，无法在纯 Node 内复刻 | `DigUp` 本地向量检索（`@werden-science/dsh-retrieval-digup`）、`werden_plot`/`Tavotto` 绘图运行时（`@werden-science/dsh-figure-studio`）、本地 `lean` / `lake` Tier 3 形式化内核 | 必须使用 `execFile` 零 Shell 拼接传参、全链路透传 `AbortSignal` 与超时上限；工具缺失或未配置时显式降级为 Tier 1，绝不静默伪装通过 |

### 2.2 四维准入审查清单

| 维度 | 强制检查项 | 阻断红线 |
| --- | --- | --- |
| **1. 许可证与归属** | 核验上游许可证（MIT / Apache-2.0 / BSD 优先），在代码头与 `README.md` 标注参考来源与提交号 | 严禁引入 GPL/AGPL 传染源码进入核心包；严禁未核实许可证的灰色爬虫或盗版全文通道 |
| **2. 宿主契约与隔离** | 仅通过 `dsh-host-contract.md` 已证实的扩展点集成；所有工具、技能、路由与文件监听必须绑定到 `ctx.effect` 可逆卸载 | 严禁全局污染普通 DSH 会话；严禁在 `packages/core/skills/skills/` 破坏哈希锁 |
| **3. 安全边界与隐私** | 参数经 `Schema`/白名单校验；文件路径防 `..` 穿越与符号链接逃逸；落盘文本过 `scanSecretsLinear`；外部二进制用 `execFile` 且不含用户输入插值 | 严禁 `exec` / Shell 拼接；严禁未授权云端上传用户未确认文档；严禁提交或落盘凭据 |
| **4. P7 证据红线与降级可见性** | 任何非终验/无全文/无外部内核的输出必须返回 `degraded: true` 与稳定 `reason` 码；推理结论严禁伪造文献 `[[cite:anchorId]]` | 严禁将 Tier 1/2 推理或仅摘要结果包装成 `verified: true` 或正式文献出处 |

---

## 3. 垂直领域插件研发 8 步标准作业程序（SOP）

后续新增任何垂直科研领域插件（如 `packages/aero/core`、`packages/bio/core`、`packages/ml/core`），统一遵循以下 8 步标准流程（以 `packages/math/core` `@werden-science/dsh-math` 为蓝本）：

1. **定义两层包路径与分组登记**：
   - 在 `packages/<group>/<pkg>` 创建子包（新增 `<group>` 时同步登记至 `AGENTS.md` §3.1 与 `workspace-spec.md`），配置 `tsconfig.json`（含 `references` 至所依赖的 `packages/core/*`），并在 `tsconfig.base.json`、`tsconfig.host.json` 及 `packages/bundle/science/package.json` 登记。
2. **规划角色拓扑与工具物理隔离**：
   - 顶层入口 Preset 设为 `mode: 'all'`（进入顶栏与小准清单）；若领域内需要「生成/探索 vs 独立评测/审稿」对抗闭环，拆出 `mode: 'subagent'` 子分身并在 `SpecialistDomain.delegatablePresets` 声明白名单。
   - 探索/生成角色绝不挂载裁决/终签工具；评测/审稿角色绝不挂载写探索状态的工具。
3. **复用 L1 通用领域原语与单一数据仓**：
   - 将领域状态统一落盘在 `<UserScienceRoot>/topics/<topic-slug>/<domain>/<scopeId>/`（通过 `ws.topicDir(topic.slug)` 解析，严禁硬拼路径或另开文件夹），按需实现 `ResearchBoard`、`CompactStateSheet`、`StaticGate`、`TieredVerifier` 与 `CitedMemory`。
4. **落地三层显式降级核验器**：
   - Tier 1（零外部依赖默认可用）→ Tier 2（运行时 `ctx.get('tools')` 零耦合探测全局工具）→ Tier 3（管理员可选配置的本地编译器/仿真器/内核）。在代码层封死 P7 红线：未通过 Tier 3 时不可返回 `verified: true` 或满分。
5. **编写角色隔离 `defineTool` 与客观产物卡**：
   - `execute(args, exec)` 只返回规范 JSON，全程检查并透传 `exec.signal`；所有预期失败抛出带稳定 `UPPER_SNAKE_CASE` 错误码的 `HarnessError` 子类；结论卡工具由服务端实时计算核验状态，禁止信任 LLM 自报 `verified: true` 或伪造 `[[cite:...]]`。
6. **实现标准 Cordis 插件入口与域内技能**：
   - 导出命名 `name`、`inject`、Schemastery `Config`、`Service` 类与 `export async function apply(ctx, config)`（禁 `export default`）；通过 `SpecialistDomain.skills` 贡献领域专属技能，在单一 `ctx.effect` 中按逆序释放全部注册。
7. **声明原生 Preset 并生成 `cordis.patch.yml`**：
   - 在 `packages/core/contracts/src/{index,personas}.ts`、`packages/core/workspace/src/agent-spec.ts`、`packages/core/agents/src/orchestrator.ts` 与 `packages/bundle/science/generate-patch.ts` 登记 Preset，执行 `node packages/bundle/science/generate-patch.ts` 生成 `cordis.patch.yml`（随包技能组引用现有已审核组如 `[disciplines, shared]`，不破坏 `skills-integrity.spec.ts` 哈希锁）。
8. **同步补齐四类强制验收测试与门禁证据**：
   - ① 纯领域算法与安全边界单测；② 真实 Cordis 多会话互通、物理隔离与 `fiber.dispose()` 零残留集成测试；③ `packages/bundle/science/tests/<domain>-disabled.spec.ts` 独立关闭降级测试；④ `scripts/scripted-<domain>-model.mjs` 离线真宿主脚本化冒烟夹具。同提交跑通 `pnpm run gate`（含构建产物 Node/沙箱双端冒烟），需要外部密钥或本地工具链的项实名标注 `EXTERNAL_REQUIRED`。

---

## 4. 多 Issue 协同边界与演进路线图

| 路线 / Issue | 归属层级 | 核心交付与互通边界 | 当前基线状态 |
| --- | --- | --- | --- |
| **Issue #11（Line 3）** | L1 + L3 范例 | 五大通用领域原语、深度 `<= 2` 有界域内子派发、首个三角色数学插件 `@werden-science/dsh-math`、独立开关测试、生态路线图与数学真宿主脚本化冒烟 | Wave 1–3 落地中 |
| **Issue #18（PR #22）** | L2 全局插件 | `@werden-science/dsh-calc`（`calc_eval` / `calc_convert` / `calc_date`）与只读会话导入；`@werden-science/dsh-math` 已预留零导入运行时探测无缝对接 Tier 2。science 组合包继续装配 `werden-calc` | 已入库；独立 calc 钉扎安装 spec 仍为 UNKNOWN（宿主契约 H83） |
| **科研能力市场插件第一期** | L1 + 社区 | `werden-plugin.v2` 钉扎清单、社区预览确认、`plugin-market` 编排器、市场 **使用** / **设置**。v1 清单只展示。社区仓仍只托管 JSON，代码钉在可安装源上 | 本阶段打通确认后安装闭环；calc 独立安装 spec 在 H83 复测前保持降级 |
| **文献三库与检索线（PR #32 / #34）** | L2 + L3 | `packages/literature/core` 21 工具、三库自动整理、`@werden-science/dsh-retrieval-digup` 本地检索 Sidecar | `origin/main` 已合流主干 |
| **图表工坊线（PR #33 / #34）** | L3 | `packages/experiment/figure-studio`（`werden_plot` + Tavotto 托管运行时） | `origin/main` 已合流主干 |
| **前端工作台与画布线（Line 4A/4B / PR #35）** | L1 Client | `packages/client/{ui-kit,workbench}` 自绘主界面、问题演进画布；`agent-options.ts` 已为 `werden-math` 预留一级能力席位 | 严格写隔离，无直接依赖冲突 |
| **投递重试修复（PR #31）** | L1 Agents | `packages/core/agents/src/{delivery,host-session}.ts` 投递未入箱重试 | 严格避开修改文件，无冲突 |
| **后续学科与社区插件（Issue #12 / #13 / #15 / #17）** | L3 / 社区 | 按本文 §3 8 步 SOP 接入实验自动化、学科专用仿真/分析、日程提醒。社区插件走 `werden-plugin.v2` 钉扎清单与市场确认安装 | 复用 L1 原语、`dsh-math` 范例与第一期 `dsh-bundle` 运行时 |
