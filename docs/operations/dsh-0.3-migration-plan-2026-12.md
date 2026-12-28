# DSH 0.3 迁移范围与研发实施计划（2026-12-20）

> 状态：**计划 / 范围确认**，不是完成声明。当前检出 `chore/plugin-publication` HEAD `a4e48299`，`origin/main` `87ed895e`；尚未对 0.3 做任何代码/清单修改，也未执行 0.3 真宿主验证。
> 相关基线文档：[兼容策略](versioning-and-compatibility.md)、[成熟度评估](maturity-assessment-2026-12.md)、[发布与安装收尾](publishing.md)、[真实宿主 smoke 记录](../agents/science-host-smoke.md)。

## 结论

1. **迁移目标宿主：`0.3.0-rc.4`。** 2026-12-20 基线中 npm `latest`/`next` 均为 `0.3.0-rc.4`，GitHub Release `dsh-v0.3.0-rc.4` 发布于 2026-12-17。
2. **目标 Node：`^24.22.3 || >=26.13.1`。** DSH 0.3.0-rc.4 根 `package.json` 的 `engines.node` 明确如此；本机 PATH 当前为 Node `v24.14.0`、pnpm `10.28.2`，不满足目标宿主运行要求。
3. **建议兼容声明（仅在真宿主 smoke 通过后写入）：**
   - 24 个公开包统一 `engines.dsh: ">=0.3.0-rc.4 <0.4.0-0"`、`engines.node: "^24.22.3 || >=26.13.1"`；DSH `peerDependencies` 使用同一范围。
   - 所有 DSH `devDependencies` 固定为唯一构建基线 `0.3.0-rc.4`（与 peer 范围分离）。
   - 本仓 npm 从未发布，**建议 v0.1.0 不保留 0.2.2-rc.5 线**；若负责人要求保留旧线，则拆独立 release 分支与版本线，不在 0.1.0 宽范围里同时声称两条线。
   - 在完成 0.3.0-rc.4 真宿主验证前，不把 `>=0.3.0-rc.3` 或其他 0.3 范围写进对外兼容声明。
4. **当前 `release:check -- --dsh 0.3.0-rc.4` 仍失败：** 24 个公开包中 20 个被拒，共 41 条范围不匹配。这只是清单准入结果，不代表业务 API 已确认兼容或已确认不兼容。

## 一、清单、构建与门禁范围

- 24 个公开包锁步版本 `0.1.0`；现状只有入口 bundle `@werden-science/dsh-science` 声明 `engines.dsh`（`>=0.2.2-rc.5 <0.3.0-0`），其余 23 个包没有 `engines.dsh`。
- 19 个包在 `peerDependencies`/`devDependencies` 中写了 **40 处精确 `0.2.2-rc.5`**：`dsh-error` 18、`dsh-tools` 10、`dsh-credentials` 5、`dsh-llm` 4、`dsh-session` 1、`dsh-skill` 1、`dsh-jobs` 1。
- 另有 `dsh-scope`、`dsh-agent`、`dsh-system-prompt`、`dsh-user-approval` 仅出现在 `devDependencies`。
- 需要同步修改：
  - 根 `package.json` 与 24 个公开包的 `engines.node`/`engines.dsh`，全部 DSH peer 范围与 dev 精确基线；更新 `pnpm-lock.yaml`。
  - `scripts/dsh-gate.mjs` 的 `checkManifests()`：当前强制 DSH peer 与 dev 范围逐字相同，且不要求每个公开包都有 `engines.dsh`。迁移后改为「dev 固定构建基线、engines/peer 表达支持范围、范围必须包含 dev 基线、所有公开包统一 engines.dsh」，并保留无上界/`*` 拒绝。
  - `scripts/release-preflight.mjs` 继续按官方规则检查；新增/保留 `--dsh <version>` 验证，确保 `engines.dsh` 与所有 DSH peer 都接受目标版本。
  - `scripts/tests/dsh-gate.spec.ts` 中旧基线夹具（`node >=24.9.0`、`dsh >=0.2.2-rc.5 <0.3.0-0`）及 `release-preflight` 测试同步更新。
  - 新增离线准入测试：直接调用已安装 `@deepseek-ai/dsh-app-boot` 的 `evaluatePluginCompatibility()`，用每个公开包真实 manifest 对 `0.3.0-rc.4` 求值；联网版本探测继续放在每日 09:00 巡检，不让普通单测依赖网络。

## 二、API / 运行时代码影响面

已阅读官方 0.3.0-rc.1 发布说明及 `v0.2.3-alpha.1` → `v0.3.0-rc.3` 升级指南，并对照本仓源码。下列为**待类型检查与真宿主确认的高风险面**，不是已确认故障清单：

| 面 | 本仓位置 | 0.3 变化 / 迁移动作 |
| --- | --- | --- |
| Cordis 4.0.0-rc.12、Loader/Include、YAML/配置校验、`ctx.emit()` 聚合抛错 | 几乎所有包的 `apply`/Config 与事件监听（如 `packages/core/agents/src/custom-presets.ts` 的 `agent-preset/selected`） | 先用 0.3 依赖跑 typecheck/单测，按官方指南修正 Loader、配置校验与服务访问错误。 |
| Agent 创建/恢复统一走 `ctx.agents`；`dsh-agent-loop` 移除声明式 `agents` 配置与工厂创建方法 | `packages/core/agents/src/host-session.ts`、`packages/global/insights/src/analysis/native-runner.ts`、`packages/core/agents/src/custom-presets.ts`、`packages/core/agents/src/decorate.ts` | 核对 `ctx.agents.get/resume/create/createFromData`、`ctx.agents.list()`、`agentPresets.register/select/resolve/mount`、`ctx.sessions.flush/get` 的 0.3 签名；确保不依赖被移除的 `agent-loop` 方法/配置。 |
| Session 数据层拆分（`dsh-session-data` / `dsh-session-data-persisted`、`ctx.sessionData`、`Session.create` 等旧构造方式弃用） | `packages/core/resume-session/`（`history.ts`、测试中的 `Session.create`）、`packages/core/agents/src/host-session.ts`、`packages/core/topic-sources/` | 按 0.3 session-data 指南调整测试夹具与导入会话历史写入路径；核对 `Session` 接口与事件追加。 |
| 会话历史 `session/page` → `session/events`；fork 需完整历史与父来源 | 目前源码扫描未发现 `session/page`、`ctx.remote.session.page`、`fork(` 直接调用；`host-session.ts` 走 `sessionController.events` | 仍需在真实 0.3 宿主上验证 `sessionController.events/state/modelCatalog/create/cancel` 与 `sessionController.resolveAgent` 的可用性；不因旧 mock 通过而判定兼容。 |
| 模型目录/默认模型初始化接口 | `host-session.ts`（`modelCatalog`/`selectModel`）、`native-runner.ts`、`packages/global/knowledge/src/index.ts`、`packages/literature/core/src/llm-config.ts`、`packages/core/bridge/src/models` 路径 | 对照 0.3 类型与真实宿主响应调整；保留降级可见。 |
| 斜杠命令 | `packages/core/bridge/src/session-commands.ts`（`ctx.commands.find/execute`） | 0.3 调整命令/预设归属（goal/plan/compact 等），用 0.3 宿主命令目录复验 `find`/`execute` 形态与中文别名。 |
| 工具与错误 | 各包 `defineTool`、`HarnessError`/`ToolArgsError`、`@deepseek-ai/dsh-tools/pipeline` | 0.3 部分工具错误码改名；编译并单测确认导入与错误码，更新受影响的预期。 |
| 未发现直接依赖的 0.3 移除项 | `dsh-client-ui-rewind`、`dsh-cua-bundle`、`dsh-tool-exec-host`、`workflow-ralph` | 当前源码 grep 未发现直接使用；仍以完整 typecheck/宿主启动无 `disabling profile plugin` 为准。 |
| Node / 构建工具链 | 根 `engines.node >=24.9.0`、bundle `engines.node >=24.9.0`、本机 Node `v24.14.0` | 升级 Node 到 `24.22.3+`（或 `>=26.13.1`）；用新 Node 跑安装、构建、gate 与真实宿主 smoke。 |

## 三、Client / UI 与入口 bundle 范围

- **React 19：** DSH 0.3 宿主提供 React 19.3，官方要求客户端插件 external `react`/`react-dom` 并删除自带副本。本仓 `packages/client/ui-kit` 目前声明 `react: 19.3.1` 并自带 React；`scripts/build-client-bundles.mjs` 有 `bundlesOwnReact` 分支。迁移需改为复用宿主 React 19 并更新相关构建/门禁假设。
- **动态客户端包：** DSH 0.2.3-alpha.2 起 `ui-slots`、`ui-primitives`、`ui-dockkit` 改为 `immediately: true` 动态插件包，推荐 `<包名>/client`；`scripts/client-host-modules.mjs`、`packages/client/*` 的 `dsh.client.external`/`inject` 与真实 Web 组合需按 0.3 核对。
- **样式与插槽隔离：** 0.3 标准化前端插件产物加载、样式由框架安装并加强脚本/样式隔离；继续遵守 `[data-werden-ui]` 沙箱，不依赖宿主私有 DOM 层级，需在 0.3 Web 真宿主重跑进入/退出无残留断言。
- **Bundle patch 行：** `packages/bundle/science/generate-patch.ts` 生成的 `cordis.patch.yml` 引用 `dsh-agent-preset`、`dsh-persona`、`dsh-tool-fs`/`fs-search`/`todo`/`web`/`ask-user`/`jobs`/`present`/`skill`、`dsh-bash-sandbox`/`pwsh-sandbox`、`dsh-tool-bash`/`pwsh`、`dsh-skill-office` 等行；已确认 rc.4 仓库仍包含对应包（如 `packages/fs/tool-fs` 的包名仍为 `@deepseek-ai/dsh-tool-fs@0.3.0-rc.4`）。迁移时需逐个核对包名、插件 id、配置字段与 Cordis 配置校验，并重新生成 patch。

## 四、测试与真宿主验收范围

- 当前测试文件 **345 个**（`packages` 与 `scripts` 下 `.spec.ts/.spec.tsx`，排除 `node_modules/lib/dist`）：core 153、client 77、literature 34、scripts 20、experiment 16、bundle 13、global 11、retrieval 9、math 5、manuscript 3、account 2、ideation 2。
- 必须更新并执行的命令链：
  1. `pnpm install`（0.3.0-rc.4 同源 DSH 依赖，更新 lockfile）。
  2. `pnpm run gate`（hierarchy → manifests → cordis → docs-tests → git-hygiene → pipeline：typecheck + vitest + tsdown + build-client-bundles + 双端产品冒烟）。
  3. `pnpm run release:check -- --dsh 0.3.0-rc.4`（目标 0 错误）。
  4. `pnpm run release:pack -- --dsh 0.3.0-rc.4`（24 包闭包、tarball 清单与依赖改写检查）。
  5. 真宿主 smoke：`scripts/smoke-science-host.mjs`、`scripts/agent-ecosystem-lab-core.mjs` 目前固定 `0.2.2-rc.5` / `0.2.3-alpha.3`，需改为支持 `0.3.0-rc.4` 的目标矩阵；`docs/agents/science-host-smoke.md` 同步更新证据。
- 真宿主矩阵（与质量与验收确认）：至少 `0.3.0-rc.4` 的 Web 隔离 profile（真实启动、无 `skipping profile bundle`/`disabling profile plugin`、入口与至少一条核心科研能力路径）与 Desktop 隔离验收（经宿主自己的 Plugins/`plugin_manager`，不能用 Web 结果代替）；若发布时已有更新的 0.3.x/stable，再评估是否追加列，不能提前声明。
- 离线兼容准入单测从 `@deepseek-ai/dsh-app-boot` 的真实求值器取值，不手抄规则；真实宿主 smoke 证据入库后才更新兼容矩阵。

## 五、GitHub PR / Issue 接收与推进建议

| 项 | 状态（2026-12-20） | 研发处理建议 / 优先级 |
| --- | --- | --- |
| **PR #131** `chore/plugin-publication` | OPEN，MERGEABLE/CLEAN；远端 head `d80f57c2`（4 commits，127 files，+1708/-76）；本地同名分支 HEAD `a4e48299` 另有 2 个未推送提交（`1bf97464` 成熟度评估、`a4e48299` 安装提示设计），工作区还有未提交的 `docs/README.md` 修改与未跟踪文档/素材 | **P0 发布文档基线。** 先核对/整理本地 2 个提交与未跟踪素材的归属，拆出纯文档提交，基于最新 `origin/main` 复跑 `pnpm run gate` 后合并；不把 DSH 0.3 代码迁移混入该 PR。 |
| **PR #136** `docs/whale-fulltext-receipts` | OPEN，CONFLICTING/DIRTY；+10/-7，3 files（`packages/core/skills` 2 + `docs/agents/active-lines.md`） | **P1 低风险。** 重放到最新 main、补门禁后合入。 |
| **PR #122** 双图对比/PDF 原文/长草稿 | OPEN，CONFLICTING/DIRTY；+934/-446，25 files（以 `packages/client/ui-kit` 18 为主） | **P2** 与 0.3 迁移并行风险高，建议 v0.1.0 冻结期后置或拆小重提；若纳入需独立 UI 回归与门禁。 |
| **PR #124** scansci 机构认证/论文摄取 | OPEN，CONFLICTING/DIRTY；+3554/-456，48 files（client/ui-kit 20、scansci 4、literature/core 3；含 `Werden-report-v0.1/*.log/aux` 生成物） | **P1/P2 待评估。** 先 rebase 并清理报告生成物，拆分核心修复；不与 0.3 迁移同 PR，合入前跑 gate + 真宿主。 |
| **PR #123** DSH 创造模式 DIY/能力市场/医学队列 v1.1.0 | OPEN，mergeable 未计算；+14455/-192，105 files（`scripts/market-template/packs` 34、agents 13、client/ui-kit 12 等） | **P2 后置。** 体量过大且超出 v0.1.0 发布准备范围；建议冻结期不合入，后续拆分为可独立验收的 PR。 |
| **PR #134** workbench UI polish/workflow states | OPEN，DRAFT；+1702/-271，61 files（ui-kit 25、literature/core 10、bridge 8 等） | **P2 后置。** 仍为草稿，不进入 v0.1.0 发布门禁。 |
| **Issue #112** 配置问题（2026-12-14，用户希望开机自动扫描配置） | OPEN，无评论/标签 | **产品改进项，非发布阻断。** 建议由负责人/内容与物料回复并归入后续 UX 需求，不塞进 0.3 迁移 PR。 |
| Issues #9–#18（旧四线路线图/规格） | OPEN，最近更新 2026-12-06/08 | **Backlog，非 v0.1.0 阻断项。** 发布阶段只在需要时引用，不阻塞本阶段。 |

## 六、研发实施计划（优先级与顺序）

**P0（发布阻断，先做）**

1. **准备运行环境与迁移分支。** 安装/切换到 Node `24.22.3+`（或 `>=26.13.1`）与可用 pnpm；从最新 `origin/main` 开独立迁移分支，不混入 PR #131 的文档改动。
2. **迁移清单与门禁。** 更新 24 包 + 根 manifest、lockfile、`checkManifests` 不变式、`release:preflight`/测试；补齐 `evaluatePluginCompatibility` 离线准入测试。
3. **适配代码与 Client。** 按 `pnpm run typecheck`/`vitest` 结果逐项修复第二节 API 面与第三节 Client/bundle patch 变化；同提交补 `tests/*.spec.ts`（含卸载无残留）。
4. **跑通门禁与真实宿主。** `pnpm run gate` → `release:check -- --dsh 0.3.0-rc.4` → `release:pack -- --dsh 0.3.0-rc.4` → 更新 smoke 脚本并做 Web 真宿主 smoke；Desktop 由质量与验收在真实 0.3 Desktop 上独立验收（`EXTERNAL_REQUIRED`/证据分开）。未通过前不更新对外“支持 0.3”声明。

**P1（发布准备，P0 并行/之后）**

5. **收口发布文档 PR。** 整合 PR #131 与本地发布文档提交；清理/归属未跟踪素材；复跑 docs-tests/gate。
6. **PR 清理与 triage。** 推进 #136、评估并拆解 #124/#122；回复/归类 #112；在 `active-lines.md` 记录本迁移线。PR #123/#134 明确延期到 v0.1.0 之后。
7. **发布门禁协作。** 与发布与运维衔接 npm 24 包发布 dry-run、CI/Release 流程与凭证前置条件；与质量与验收对齐 Web/Desktop 验收矩阵与通过口径（本阶段不实际 publish/tag/公开仓库/改服务器）。

**P2（发布后）**

8. PR #123/#134 拆分落地；升级 skill/自动化版本守卫；长期兼容矩阵与旧线政策。

## 七、阻塞与需要拍板的事项

1. **Node 运行时不满足：** 本机 `v24.14.0`，目标宿主 `0.3.0-rc.4` 要求 `^24.22.3 || >=26.13.1`。需要允许安装/使用隔离的 Node 24.22.3+（现有 smoke 文档已有在临时前缀安装 `node@24.22.3` 的做法），否则无法跑 0.3 构建/宿主验收。
2. **当前会话沙箱权限限制：** `npm view` 写 npm cache 报 EPERM，`git fetch` 写 `.git/FETCH_HEAD` 被拒，`.tmp` 创建被拒；更新 lockfile/安装依赖/推送分支前需在可写环境或经批准后执行。
3. **Desktop 真宿主环境：** 本机/可用 Desktop 是否为 `0.3.0-rc.4` 需与质量与验收确认；当前记录 Desktop 为 `0.3.0-rc.2`，不能直接当作 0.3.0-rc.4 证据。
4. **需负责人确认：** v0.1.0 是否确认只面向 DSH 0.3 线、放弃未发布的 0.2.2-rc.5 线；以及 v0.1.0 范围冻结口径（#123/#134 后置，#122/#124 是否延期/拆分）。

## 八、本次核对证据（2026-12-20）

- `node -v` → `v24.14.0`；`pnpm -v` → `10.28.2`。
- `gh api repos/deepseek-ai/deepseek-harness/releases` → `dsh-v0.3.0-rc.4` 发布 `2026-12-17T11:51:53Z`；`dsh-v0.3.0-rc.3` `2026-12-16`、`rc.2` `2026-12-14`、`rc.1` `2026-12-12`。
- `gh api .../contents/package.json?ref=dsh-v0.3.0-rc.4` → `engines.node = "^24.22.3 || >=26.13.1"`、`packageManager = "pnpm@11.28.5"`；`@deepseek-ai/dsh-tool-fs` 在该 tag 为 `0.3.0-rc.4`。
- `node scripts/release-preflight.mjs --dsh 0.3.0-rc.4 --json` → exit 1，`errors=41`、`packagesRejected=20`，`declaredDsh=">=0.2.2-rc.5 <0.3.0-0"`。
- 包清单统计（Node 脚本扫描 `packages/*/*/package.json`）→ 24 个公开包；`engines.dsh` 仅 1 个；40 处精确 DSH peer（`dsh-error` 18、`dsh-tools` 10、`dsh-credentials` 5、`dsh-llm` 4、`dsh-session`/`dsh-skill`/`dsh-jobs` 各 1）。
- `gh pr list --state open` / `gh pr view <n>` → 6 个开放 PR（#131/#134/#136/#124/#123/#122）及上表合并状态；`gh issue list --state open` → 10 个开放 Issue（#112 及旧路线图 #9–#18）。
- 测试文件统计（Node 脚本遍历 `packages`、`scripts`，排除 `node_modules/lib/dist`）→ 345 个 `.spec.ts/.spec.tsx`。
- 官方升级指南（GitHub tag `dsh-v0.3.0-rc.4` 的 `docs/upgrade-guide/`）与 `dsh-v0.3.0-rc.1` 发布说明已读：React 19、`ctx.agents`/声明式 `agents` 移除、`session-data`、动态客户端包、exec-host 改名、`session/events`、`workflow-ralph` 移除等。
