# Werden-Science — 开发与贡献规则

本文件面向参与 Werden-Science 开发的人与编码智能体，规定仓库级架构边界、代码约定与验证要求。更细的说明按需查阅：

- 产品路线与智能体编排：[产品与智能体架构](docs/architecture/product-and-agent-architecture.md)
- 界面框架与科研工作台契约：[UI 框架](docs/architecture/ui-framework-and-slots.md) · [科研工作台契约](docs/architecture/research-workbench-contract.md)
- DSH 宿主契约速查表（宿主事实的唯一仓内事实源）：[dsh-host-contract.md](docs/architecture/dsh-host-contract.md)
- 工作区拓扑与构建链路：[workspace-spec.md](docs/architecture/workspace-spec.md)
- 插件生态与垂直领域接入：[ecosystem-roadmap.md](docs/architecture/ecosystem-roadmap.md)
- 验收标准与 Git/PR 流程：[acceptance-standards.md](docs/agents/acceptance-standards.md) · [git-workflow.md](docs/agents/git-workflow.md)
- 安装与发布：[publishing.md](docs/operations/publishing.md) · [versioning-and-compatibility.md](docs/operations/versioning-and-compatibility.md)
- 本地 web 科研智能体开发环境（唯一入口、一人一 profile、`dev-run` 工具链、`doctor`）：[docs/dev/README.md](docs/dev/README.md)
- Stable 发布技能：[werden-stable-release](docs/agents/skills/werden-stable-release/SKILL.md) · [`.agents/skills/werden-stable-release`](.agents/skills/werden-stable-release/SKILL.md)（正式发版之后用交接提示词把 OBS、官网、论坛、公告交给下一个智能体；科研工作台技能仍在 `packages/core/skills/`）

## 0. 产品与架构原则

1. **面向入门科研人员**：提供零配置门槛、全流程可追溯的科研工作台，覆盖「构想 → 证据 → 实验 → 质疑」闭环。每条学术结论应能回溯到文献原文或对象证据；外部依赖缺失时显式降级，绝不伪装成功。
2. **原生 DSH / Cordis 插件**：不分叉或魔改 `@deepseek-ai/dsh*` 内核；所有能力做成标准 Cordis 插件，可在 DSH 插件体系中安装、独立启停与卸载。
3. **宿主事实以证据为准**：宿主扩展点先查 [dsh-host-contract.md](docs/architecture/dsh-host-contract.md) 或官方源码/文档；证据不足时先补齐，不基于猜测的宿主 API 写业务代码。
4. **智能体必须是真实 DSH 会话**：内置分身是 bundle 里的原生 Preset；用户自定义 Preset 存于数据根并在启动时通过官方 `ctx.agentPresets.register` 注册。领域工具、技能与提示词只注入 Werden 会话，不污染普通 DSH 会话。
5. **全局唯一数据根**：由 `@werden-science/dsh-workspace` 统一解析 `<UserScienceRoot>`，子包不硬拼路径。控制面与事实位于 `.werden/`，论文与素材位于 `library/`，对象位于 `objects/<objectId>/`，`topics/<topic-slug>/` 仅用于按需导出。
6. **对象与画布模型**：仅阶段产物 Object 上画布，公共文献库为 Asset；对象通过关系边与挂载记录投影。引用原文使用统一 `SourceAnchor`，写入报告与结论前通过出处审计。

## 1. UI 与样式边界

1. 科研工作台从 DSH 左下角入口可逆切入；退出或插件卸载时释放全部注册与样式节点，宿主界面复原。左栏全局入口固定为六个：对话、智能体、素材库、科研能力库、工坊、论坛（第 6 项「论坛」点击后在主舞台 `forumView` 渲染社区论坛壳）；「当前课题」下拉框与底部 user-menu 不属于全局入口。
2. 主界面自绘，组件通过贡献点接入；不硬改宿主私有结构、不写 `!important` 覆盖宿主布局、不读写宿主 `html` / `body` 属性、不覆盖第三方 profile 行。
3. 客户端样式必须包裹在 `[data-werden-ui]` 作用域内，消费 `studio` / `caffeine` / `mono` OKLCH 语义令牌；`packages/client/*` 禁止裸 `:root { ... }` 或硬编码 `#hex` / `rgba(...)` 颜色。
4. `ui-kit` 自带 React 19 并打到客户端产物；宿主 React 仅用于席位桥接件。跨业务 Client 包之间只允许 `import type`（共享原语包 `@werden-science/dsh-ui-kit` 除外）。

## 2. 工作区与 Cordis 约定

1. 严格两层目录 `packages/<group>/<pkg>`；分组目录不放 `package.json` 或源码。新增包优先 `pnpm run scaffold`。
2. 统一 `@werden-science/*` 命名，根与全部子包版本保持一致。`@deepseek-ai/cordis` 与共享 `@deepseek-ai/dsh*` 包同时声明在 `peerDependencies` 与 `devDependencies`（同版本范围），不放 `dependencies`；仓内跨包依赖写 `workspace:*`；`src/` 内相对导入带显式 `.ts` / `.tsx` 后缀。
3. 组合包 `packages/bundle/science/cordis.patch.yml` 的每条 `- insert:` 使用唯一稳定 `id` 与裸包名；任一业务子组件 `disabled: true` 时核心底座与工作台必须照常运行并优雅降级。
4. 一切副作用必须可逆（`ctx.effect`）；有序异步清理放入同一个 disposer 串行 `await`；`waterfall` 观察型监听器必须 `return next()`；可调参数导出 Schemastery `Config` schema，机密凭据通过 `ctx.credentials.resolve` 在每次操作时解析。

## 3. 工具与错误处理

1. `defineTool` 的 `execute(args, exec)` 返回符合 `output.schema` 的 JSON；模型文本放 `output.render`，界面摘要放 `output.presentationMeta`；透传 `exec.signal` 让 `AbortError` 原样传播。
2. 预期业务失败抛出具稳定 `UPPER_SNAKE_CASE` `code` 的 `HarnessError` 子类（参数错误用 `ToolArgsError`）并保留 `cause`；严禁裸 `catch {}` 或多语句空捕获。
3. 降级路径必须在返回值与界面中显式标出 `degraded` 与 `reason`，区分加载 / 空态 / 降级 / 就绪。

## 4. 测试与验证

1. **代码与测试同提交**：任何 `src/` 行为变更必须在同一个 Commit 内包含对应 `tests/*.spec.ts`，覆盖正常路径、失败边界与 `fiber.dispose()` 卸载无残留。
2. **按范围优先验证**：日常运行定向测试、`pnpm run typecheck` 与必要构建；合并或发布前运行完整 `pnpm run gate`，六道门禁必须全部通过：
   `hierarchy` → `manifests` → `cordis`（含 `[data-werden-ui]` 样式沙箱与 OKLCH 纯净度）→ `docs-tests` → `git-hygiene` → `pipeline`（typecheck + vitest + tsdown + client bundle build + 产物冒烟 + 零构建漂移）。
3. 不削弱门禁标准，不用临时脚本或未验证结果冒充通过；外部依赖项明确标 `EXTERNAL_REQUIRED`，未执行项标 `NOT_RUN`。

## 5. Git 与提交约定

1. `main` 受保护，通过 PR 合并；分支命名使用 `feat|fix|docs|chore|refactor|test|perf|build|ci/<kebab-topic>`。改写已推送的个人分支只使用显式 `--force-with-lease`。
2. 提交使用 Conventional Commits：`type(scope): summary`。优先用显式路径暂存文件，提交前检查未跟踪文件与敏感信息。
3. 严禁提交密钥、`.env`、`*credentials*.json`、运行时目录（`.dsh-home/`、`tmp/`、`.tmp/`）、构建产物（`lib/`、`*.tsbuildinfo`）、超过 2 MiB 的大文件或本机绝对路径。
