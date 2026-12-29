# 贡献指南（CONTRIBUTING）

欢迎参与 **Werden-Science**（面向 DeepSeek Harness 的多组件科研智能体插件仓库）开发。开始编写任何组件前，请先阅读根目录 [AGENTS.md](AGENTS.md) 与工作区架构规范 [docs/architecture/workspace-spec.md](docs/architecture/workspace-spec.md)。

社区智能体包的用户操作、隐私检查、预览/确认、版本固定与恢复流程见 [社区智能体包使用指南](docs/community/README.md)。

## 1. 环境准备

> **Windows 本地开发环境（含 web 科研智能体启动、worktree、profile、doctor）统一以 [docs/dev/README.md](docs/dev/README.md) 为准。** 所有 `pnpm` / `node` / `dsh` 命令经 `scripts\dev-run.cmd` 执行：它使用官方 DSH Desktop 内置的 Node 24.22.3 / pnpm 11.28.5，并校验 `engines.node` 与 bundle `engines.dsh`；不要用 PATH 上的全局 Node 24.14.0 / pnpm 10.28.2，也不要直接 `dsh web`。

- **Node.js**：`^24.22.3 || >=26.13.1`（匹配目标宿主与构建要求）
- **pnpm**：`>= 10.0.0`（Windows 本地统一用 `scripts\dev-run.cmd pnpm …`，即 DSH Desktop 自带的 pnpm 11.28.5）
- **DeepSeek Harness（本地联调可选）**：`0.3.0-rc.1`–`0.3.0-rc.5`（Windows x64；v0.2.0 已在五版完成 Web 与 Desktop 真实验收，使用离线脚本模型 fixture；Web 使用官方 `github:` 安装、Desktop 使用官方 Windows x64 安装包矩阵；编译/构建基线仍为 `0.3.0-rc.4`；当前公开分发修订 `v0.2.0` 已验证 rc.1–rc.5，旧 `v0.1.0-r5` 仍只验证 rc.1–rc.4）。真实外部模型、npm 发布与 post-npm 安装、旧修订原地升级、TUI/headless 与其他平台未验证；`0.3.0` 正式版及后续 0.3.x 属声明范围内未验证（显示不阻断警告）；`0.4.0-alpha.1`、`0.2.x` 与低于 rc.1 的 `0.3.0-alpha.*` 不在声明范围/不支持；`v0.1.0-r4` 仅声明 `0.3.0-rc.2`–`0.3.0-rc.4`，`v0.1.0-r3` 仅声明 `0.3.0-rc.4`。

初始化工作区并安装本地 Git 钩子（Windows 用统一工具链包装；本地 web 实例的 profile/端口、worktree 初始化 5 步与 `doctor` 见 [docs/dev/README.md](docs/dev/README.md)）：

```bat
scripts\dev-run.cmd pnpm install --frozen-lockfile
scripts\dev-run.cmd pnpm run hooks:install
```

非 Windows 环境在满足 `engines.node` 的 Node 下使用等价命令：`pnpm install`、`pnpm run hooks:install`。

## 2. 常用研发命令速查

| 命令 | 说明 |
| --- | --- |
| `pnpm run gate` | **运行完整硬性验收门禁**（拓扑 + 包契约 + Cordis 静态规则 + 文档/测试齐备性 + Git 卫生 + 类型检查 + 单元测试 + 构建 + 产物冒烟 + 漂移检查） |
| `pnpm run gate:static` | 仅运行秒级静态门禁（跳过编译与测试流水线，适合快速自检） |
| `pnpm run gate:git` | 检查 Git 分支名、暂存区敏感文件/大文件及同步测试约束 |
| `pnpm run constraints` | 校验单仓多包目录拓扑、`package.json` 不变式、Cordis 规范与 README 结构 |
| `pnpm run typecheck` | 运行 TypeScript Project References 全量类型检查（`tsconfig.host.json` + `tsconfig.client.json`） |
| `pnpm run test` | 运行 Vitest 单元测试与生命周期清理测试（强制解析 `src/` 源码） |
| `pnpm run test:coverage` | 运行覆盖率检查 |
| `pnpm run build` | 生成类型声明（`lib/types/`）与 ESM 运行时包（`lib/index.js`） |
| `pnpm run release:check -- --dsh <version>` | 发布前检查公开包元数据、依赖闭包、构建产物与目标 DSH 兼容范围（不发布；v0.2.0 已验证范围 `0.3.0-rc.1`–`0.3.0-rc.5` 需对五版分别运行，流程见 [发布收尾](docs/operations/publishing.md)） |
| `pnpm run release:pack -- --dsh <version>` | 实际打包 24 个公开包，校验 tarball 清单并生成 `dist/release/<version>/`、`release-manifest.json` 与 `SHA256SUMS`（不发布；当前构建基线为 `0.3.0-rc.4`） |
| `pnpm run scaffold -- --group <group> --name <pkg> --role <plugin\|service\|provider\|tool\|bundle>` | 按工作区硬规范一键生成新子包骨架并自动注册 TS 引用 |

## 3. 新增科研组件包的标准流程

1. **先定角色与边界**：判断新能力是单一插件，还是需要拆分为 `Service Definition` / `Service Provider` / `Consumer` 三角色包；涉及宿主扩展点时先查 [宿主契约速查表](docs/architecture/dsh-host-contract.md)，目标包归属与拓扑见 [工作区规范](docs/architecture/workspace-spec.md)。
2. **切出独立开发线**：按 [docs/agents/git-workflow.md](docs/agents/git-workflow.md) 从最新 `main` 创建 `feat/<topic>` 分支；可选使用独立 git worktree 隔离并行工作。
3. **脚手架创建子包**：执行 `pnpm run scaffold` 在 `packages/<group>/<pkg>` 生成合规骨架。
4. **同步编写实现与测试**：实现公开 seam / 工具 / 服务，并在同一提交内编写 `tests/*.spec.ts`（必须包含正常路径、错误边界与 `fiber.dispose()` 副作用清理验证）。
5. **接入组合包（如需随套件默认挂载）**：在 `packages/bundle/science/package.json` 添加 `workspace:*` 依赖，并在 `packages/bundle/science/cordis.patch.yml` 添加带稳定 `id` 的 `- insert:` 条目。
6. **按改动范围验证**：日常优先定向测试、类型检查与必要构建；合并前运行 `pnpm run gate`（六道门禁必须退出码为 `0`）。

## 4. Pull Request 交付四段式模板

所有合入 `main` 的 PR 标题须符合 Conventional Commits（如 `feat(literature): add paper metadata service seam`），正文必须包含以下四段：

1. **改了什么（Summary & Seam）**：涉及的包名、Cordis 服务/事件/工具注册面、生命周期撤销面与配置项。
2. **怎么验证（Verification Evidence）**：实际执行的门禁/测试命令、退出码、执行时间及入库验证脚本路径（严禁以 `.tmp/` 临时脚本充当证据）。
3. **风险与回滚（Risks & Rollback）**：兼容性影响、外部依赖条件（`EXTERNAL_REQUIRED`）及按 PR Squash 回滚的安全性说明。
4. **关联单号（Issue Reference）**：如 `Closes #12`。
