# 硬性验收标准与门禁矩阵

本文档定义 `Werden-Science` 所有插件与组合包在提交、PR 审查及发版前必须满足的**硬性验收标准**。所有可静态与自动化判定的条款均已沉淀至仓库 CLI 工具 [`scripts/dsh-gate.mjs`](../../scripts/dsh-gate.mjs)（通过 `pnpm run gate` 执行）。

Stable 发布的智能体操作顺序见 [`docs/agents/skills/werden-stable-release/SKILL.md`](skills/werden-stable-release/SKILL.md)。Web 必须真实浏览器，Desktop 必须真实应用；脚本冒烟不能替代这两项。

---

## 1. 六道自动化 CLI 门禁（`pnpm run gate`）

| 门禁代号 | 命令入口 | 硬性校验内容 | 失败判定 |
| --- | --- | --- | --- |
| `hierarchy` | `pnpm run gate -- --only hierarchy` | `pnpm-workspace.yaml` 合法性；严格两层 `packages/<group>/<pkg>` 拓扑（分组层禁放 `package.json`/源码，包层必含 `package.json`、`tsconfig.json`、`src/index.ts`）；每个包恰好归属 `tsconfig.host.json` 或 `tsconfig.client.json` 之一 | 任意目录越界或未纳入 TS Project References 即退出码 `1` |
| `manifests` | `pnpm run gate -- --only manifests` | 子包命名空间 `@werden-science/*`；版本与根 `package.json` 严格一致；ESM 入口与声明映射（`type: module`、`main`、`types`、`exports["."]`）；`@deepseek-ai/cordis` 及 `@deepseek-ai/dsh*` 对等依赖在 `peerDependencies` 与 `devDependencies` 同范围镜像；仓内依赖强制 `workspace:*`；`files` 白名单完整性；`locale/*.json` 结构合法性；`packages/bundle/*` 声明 `dsh.bundle` 与 `engines.dsh` | 任一字段缺失、错位或版本漂移即退出码 `1` |
| `cordis` | `pnpm run gate -- --only cordis` | `src/` 相对导入强制显式 `.ts`/`.tsx` 后缀；Host 与 Client 编译面边界隔离（禁止跨面非法导入与跨功能包运行时值导入）；严禁裸空 `catch {}` / `catch (_)` 及多语句空捕获；`waterfall` 监听器遗漏 `next()` 检查；禁止直接篡改 `process.env`；`cordis.patch.yml` 强制唯一稳定 `id` 且禁止相对源码路径 | 命中任一反模式即退出码 `1` |
| `docs-tests` | `pnpm run gate -- --only docs-tests` | 每个子包具备 `README.md` 且包含规范章节（`## Overview`、`## Model Experience`、`## Known Limitations and Deferred Work`）；每个子包 `tests/` 下至少包含 1 个 `*.spec.ts` 测试文件 | 缺文档章节或无测试文件即退出码 `1` |
| `git-hygiene` | `pnpm run gate:git` | 扫描已跟踪与暂存区文件，阻断密钥/凭据（`.env`、`*credentials*.json`、`*.pem`、硬编码 Token）、运行时临时目录（`.dsh-home/`、`tmp/`、`.tmp/`）、构建产物（`lib/`、`*.tsbuildinfo`）及超大二进制文件（> 2 MiB）；校验分支命名（含云端智能体的 `cursor/<kebab-topic>-<id>`）与 Conventional Commits；校验 `src/` 变更同步携带 `tests/` 变更 | 违规即退出码 `1` |
| `pipeline` | `pnpm run gate -- --only pipeline` | ① `tsc -b` 严格类型检查 → ② `vitest run` 源码级单元与生命周期测试 → ③ `tsdown` 构建 ESM 产物 → ④ **纯 Node 构建产物真实入口冒烟**（加载每个包 `lib/index.js`，拒绝意外 `default` 导出遮蔽，校验 `Config` schema 可调用性，在真实 Cordis `Context` 中挂载并验证无 `FAILED` Fiber 及 `dispose()` 干净退出）→ ⑤ 构建后 Git 工作树零漂移校验 | 任一阶段非零或遗留漂移即退出码 `1` |

支持参数：
- `--json`：输出结构化 JSON 验收报告（供 CI 或自动化 Agent 消费）。
- `--only <gates>` / `--skip <gates>`：按逗号分隔选择或跳过指定门禁。

---

## 2. 四维插件完成度验收矩阵

除 CLI 静态与构建流水线门禁外，业务组件交付须按以下四维证明真实可用性：

| 验收维度 | 必须证明的事实 |
| --- | --- |
| **1. 包与装配契约（Manifest & Bundle）** | 包名、版本、依赖分区、`exports`、`files`、`cordis.patch.yml` 唯一 `id` 均通过 `manifests` 门禁；`dsh --profile <test> --dump-config` 能正确解析组合包配置层。 |
| **2. 运行时生命周期（Lifecycle & HMR）** | 激活（`ACTIVE`）、缺失依赖等待（`PENDING`）、非法配置快速报错（`FAILED`）、热重载与卸载（`DISPOSED`）行为可复现；卸载后监听器、工具、定时器、后台任务（`ctx.jobs`）与打开的存储领域（`Domain.close()`）全部干净释放，无悬挂句柄。 |
| **3. 模型与工具契约（Tools, Prompt & Errors）** | `defineTool` 的参数校验、规范 JSON 返回值、`output.render` 文本渲染、`exec.signal` 取消传播（`AbortError`）及 `HarnessError` 稳定错误码（`error.name` + `error.code`）均有断言覆盖；涉及模型可见输入变更时如实更新包 `README.md` 的 `Model Experience`（含 Token 与 KV Cache 影响）。 |
| **4. UI 与安全隔离（Client Slots & Credentials）** | 若包含 Web Client 扩展：在真实浏览器中验证 Slot/右栏 Tab 挂载、Session 切换隔离、错误回退与插件禁用后的卸载清理；凭据一律经 `ctx.credentials` 按操作动态解析，绝不落入普通配置文件或前端日志。 |

---

## 3. 测试同步与验收证据分级纪律

### 3.1 代码与测试同提交（Test Sync）

1. **同提交硬约束**：任何新增能力、参数变更、行为修改或缺陷修复，必须在**同一个 Commit** 内提交测试；PR 中有源码行为改动而无对应测试的，直接退回。
2. **红绿节奏与公开 Seam**：修 Bug 先写能复现失败（变红）的测试再修复到全绿；测试只针对公开服务方法、`ctx.tools.execute()` 流水线或 Loader 组合，不耦合私有辅助函数，预期值使用独立字面量而非复用被测实现重算。
3. **参数面兼容锁**：修改已公开工具或服务的参数结构时，必须保留或显式断言旧调用形态的兼容/迁移行为。

### 3.2 证据可复核与状态诚实分级

1. **脚本必须入库**：作为 PR 验收证据的端到端脚本或活网探针脚本必须提交进 `scripts/` 或对应包的 `tests/`；`.tmp/` 一次性脚本或手工截取的终端片段**不构成有效证据**，一律视为 `NOT_RUN`。
2. **预合并树取红绿**：验收必须在最新 `main` 切出的独立预合并树（detached worktree + PR delta）上运行 `pnpm run gate`，防止旧分支基线掩盖冲突或语义回归。
3. **诚实标注外部条件**：
   - `PASS`：当前源码批次实跑通过，附精确命令、退出码 `0` 与时间戳。
   - `EXTERNAL_REQUIRED`：逻辑与本地 Mock 门禁已全绿，但真实外部学术 API 密钥、算力节点或桌面宿主环境在当前机器未配置，须明确列出所需外部条件。
   - `SKIP` / `BLOCKED` / `NOT_RUN`：**严禁伪装成 `PASS`**，必须在交付报告中单独列出原因与后续动作。
4. **界面证据必须标注证据层**：真实 DSH 宿主上的无头冒烟、宿主替身页截图、jsdom 测试能证明的事情不同；**宿主替身页的截图不构成宿主兼容性证据**；桌面版 DSH 真机联调一律标 `EXTERNAL_REQUIRED`。真实宿主验证方法见 [science-host-smoke.md](science-host-smoke.md)。
5. **运行前提**：`pipeline` 末尾的零漂移校验要求工作树干净，全量门禁须在提交之后运行。

---

## 4. 验收后清理门禁（R8）

每次验收/发布收尾必须完成 [release-runbook.md](../operations/release-runbook.md) §4 的 R8 清理 checklist，并把清理回执归档到证据目录：

1. **论坛/账号**：Flarum `access_tokens=0`、关键计数与清理前一致（users / login_providers / tags / discussions / posts / group_user / notifications）、无 QA 临时用户或映射残留；Keycloak realm 仅既有预期用户；临时账号与凭据文件/目录已清。
2. **GitHub/证据**：验收用 environment 与 secret 已删（secrets/environments 计数符合预期）、临时/已合并分支已删、被取代 PR 已关；保留 distribution 与可复用验收分支及必要证据；`main`、tag、Release 身份回读一致，旧 tag/Release 未被改动。
3. **备份可恢复**：任何可能删除或改写数据的清理/迁移前必须备份并验证可恢复（记录路径、时间、大小、SHA-256 与恢复验证结果）；纯只读/NOOP 须记录 `backup: N/A` 及原因。
4. **诚实记录**：上述任一项未完成即记 `OPEN`，不得在验收/发布报告中声称已全部清理；回执含时间戳与只读查询结果，不打印令牌/口令。
