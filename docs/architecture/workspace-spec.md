# 多组件科研 DSH 插件工作区拓扑与构建契约

本文档配合 [产品与智能体编排总览](product-and-agent-architecture.md) 与 [整体 UI 框架与贡献点规范](ui-framework-and-slots.md)，规定 `Werden-Science` 单仓多包（Monorepo）的物理目录拓扑、Host/Client 双端构建流水线、包清单契约与本地联调方式。

> 本文描述当前已入库的工作区骨架与构建契约；插件生态与垂直领域接入范式见 [插件生态路线图](ecosystem-roadmap.md)。

---

## 1. 当前工作区包拓扑

```text
Werden-Science/
├── .githooks/                     # 本地 pre-commit / commit-msg 自动门禁钩子
├── docs/
│   ├── architecture/
│   │   ├── assets/                # 架构图资产
│   │   ├── product-and-agent-architecture.md
│   │   ├── ui-framework-and-slots.md
│   │   ├── dsh-host-contract.md               # 宿主契约速查表（带证据）
│   │   ├── ecosystem-roadmap.md               # 插件生态四层架构、外部吸纳矩阵与垂直领域 8 步 SOP
│   │   └── workspace-spec.md
│   ├── agents/
│   │   ├── acceptance-standards.md
│   │   └── git-workflow.md
│   └── operations/                # 安装、发布与兼容策略
├── packages/                      # 严格两层结构：packages/<group>/<pkg>
│   ├── core/                      # 【核心底座组（Host）】
│   │   ├── contracts/             # @werden-science/dsh-contracts（共享契约、五大领域原语与规范 Persona）
│   │   ├── workspace/             # @werden-science/dsh-workspace（单一数据根目录 + SQLite 事实库 + 有界子派活）
│   │   ├── agents/                # @werden-science/dsh-agents（编排引擎、域内子派发、装饰器与多运行时委派）
│   │   ├── bridge/                # @werden-science/dsh-bridge（HTTP/RPC/SSE 桥接与 Turn 投影器）
│   │   ├── plugin-market/         # @werden-science/dsh-plugin-market（社区 v2 插件预览、确认安装、宿主探测与 .werden/plugins 状态）
│   │   └── skills/                # @werden-science/dsh-skills（哈希锁随包技能目录）
│   ├── client/                    # 【前端壳层与组件库组（Web Client）】
│   │   ├── ui-kit/                # @werden-science/dsh-ui-kit（OKLCH 三皮肤 + [data-werden-ui] 隔离令牌）
│   │   └── workbench/             # @werden-science/dsh-workbench（自绘科研工作台壳层与宿主可逆切入）
│   ├── literature/                # 【可独立开关业务组：文献情报】
│   │   └── core/                  # @werden-science/dsh-literature（21 工具、出处审计与三库自动整理）
│   ├── math/                      # 【可独立开关业务组：数学推演与形式化证明范例】
│   │   └── core/                  # @werden-science/dsh-math（三角色插件、静态反作弊、Protocol v3 与三层核验）
│   ├── experiment/                # 【可独立开关业务组：实验与科研绘图】
│   │   └── figure-studio/         # @werden-science/dsh-figure-studio（werden_plot + Tavotto 托管运行时）
│   ├── retrieval/                 # 【可选基础设施组：本地检索】
│   │   └── digup/                 # @werden-science/dsh-retrieval-digup（本地检索 Sidecar）
│   └── bundle/                    # 【可安装组合包组（dsh.bundle）】
│       └── science/               # @werden-science/dsh-science（顶层组合包 cordis.patch.yml，按稳定 id 组装各子组件）
│   └── global/                    # 【全局插件组（可独立安装或按 id 装配进 science 包）】
│       └── calc/                  # @werden-science/dsh-calc（calc_eval / calc_convert / calc_date）；禁止依赖任何 @werden-science/*。science 组合包继续装配 werden-calc。独立 calc 钉扎安装 spec 仍为 UNKNOWN（宿主契约 H83）
├── scripts/
│   ├── dsh-gate.mjs               # 硬性验收标准与子包脚手架 CLI
│   ├── build-client-bundles.mjs   # DSH 浏览器端 window.__ModuleLoader__.load 闭包打包器
│   ├── sync-shadcn-ui.mjs         # 从上游 Agent-UI/registry-web 同步组件源码（自动识别云端挂载与浅克隆位置）
│   └── tests/                     # 门禁 CLI 与同步脚本自身的正负例单元测试
├── AGENTS.md                      # 工作区唯一最高主规则
├── CONTRIBUTING.md                # 贡献指南与命令速查
├── package.json
├── pnpm-workspace.yaml
├── tsconfig.base.json
├── tsconfig.base.client.json
├── tsconfig.host.json
├── tsconfig.client.json
├── tsdown.config.ts
└── vitest.config.ts
```

---

## 2. Host 与 Web Client 双端构建流水线

执行 `pnpm run build` 时按严格顺序完成三阶段产物构建：

1. **阶段 1：TypeScript Project References 声明与类型检查（`node scripts/dsh-gate.mjs typecheck`）**
   - 对 `tsconfig.host.json` 与 `tsconfig.client.json` 执行 `tsc -b`，在各子包 `lib/types/` 下生成 `.d.ts` 与 `.d.ts.map`（保留源码跳转能力）。
2. **阶段 2：Node Host ESM 运行时打包（`tsdown`）**
   - 将每个子包 `src/index.ts` 编译为 `lib/index.js` + `lib/index.js.map`，所有 `@deepseek-ai/*` 与 `@werden-science/*` 依赖保持外部引用，杜绝多实例污染。
3. **阶段 3：Web Client 浏览器闭包工厂打包（`node scripts/build-client-bundles.mjs`）**
   - 扫描所有声明 `dsh.client.platform = "web"` 的 `packages/client/*` 子包，使用 `esbuild` 将 `src/client/index.ts(x)` 编译为 `lib/client.js` + `lib/client.js.map`，外包 `window.__ModuleLoader__.load({ id, factory: (require) => ... })`。
   - 宿主只为 11 个共享模块提供运行时解析（见 [宿主契约速查表](dsh-host-contract.md) H40：`react`、`react/jsx-runtime`、`react-dom`、`react-dom/client`、`@deepseek-ai/cordis`、`zod`、`@tanstack/react-virtual`、`@deepseek-ai/dsh-client-store`、`…-ui-slots`、`…-ui-primitives`、`…-ui-dockkit`）；其余依赖必须内联，宿主的其他能力经 Cordis 服务取得。**当前脚本的 externals 清单比这更宽、且会丢弃 CSS，是已登记的缺口（R01、R02），在 Stage 1 的 W0 修复。**

### 运行时基线

- 门禁、单测与真实 DSH 宿主验证统一使用与目标宿主匹配的 Node.js `^24.22.3 || >=26.13.1`（DSH `0.3.0-rc.4`）。

---

## 3. 新增业务子组件的标准接入范式

当后续新增业务模块时（完整 8 步垂直领域插件 SOP 见 [插件生态路线图 §3](ecosystem-roadmap.md)）：

1. **生成包骨架**：运行 `pnpm run scaffold -- --group <group> --name <pkg> --role plugin`；
2. **注册后端能力与领域 Preset**：在 Host `apply(ctx)` 中挂载领域 Service 与 `defineTool`，并向智能体编排服务登记该领域的 Preset 能力（工具、技能、提示词段只进入 Werden 会话；卸载时经 disposer 撤回）。具体接口以拍板后的契约包为准；
3. **注册前端贡献**：在对应的 `packages/client/<ui-pkg>` 中通过 `ctx.werdenUi` 的贡献点（节点类型、详情页签、文末产物卡、工具卡片等，见 [UI 框架文档 §4](ui-framework-and-slots.md)）贡献界面，不直接向宿主席位注册；
4. **登记至组合包 Patch**：在 `packages/bundle/science/cordis.patch.yml` 的 `insert` 中追加带稳定唯一 `id` 的配置行，确保用户在 DSH 插件页将该行设为 `disabled: true` 时系统其余组件依然 100% 正常工作。
