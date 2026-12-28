# DSH 版本管理与兼容策略

> 初版核对：2026-12-18；2026-12-24 复核；**2026-12-26 更新（策略 B；v0.2.0 已发布：包版本 `0.2.0`，已验证范围 `0.3.0-rc.1`–`0.3.0-rc.5`）**；**2026-12-29 更新（0.3.0 候选声明范围扩到可加载的 0.4.0 预览；完整 Web/Desktop 验收与脚本模型路径通过后，已验证扩到 `0.4.0-alpha.1`、`0.4.0-alpha.2`、`0.4.0-rc.1`）**。这里讨论的是**插件版本**、**声明可加载范围**、**已验证范围**和**真实宿主验证矩阵**四件不同的事。

## 0.3.0 候选（未发布，2026-12-29）

- 锁步版本 `0.3.0`。已发布 `v0.2.0` 的范围与 README 不追溯修改。
- 声明可加载范围：`>=0.3.0-rc.1 <0.4.0-alpha.3 || >=0.4.0-rc.1 <=0.4.0-rc.1`。覆盖 0.3 线、`0.4.0-alpha.1`、`0.4.0-alpha.2` 与 `0.4.0-rc.1`。
- `0.4.0-alpha.3` 留在声明范围外：官方 Desktop 安装包当前无法取得，不能做真实 Desktop 验收；连续写成 `<=0.4.0-rc.1` 会误收该版本。
- 已验证范围：`0.3.0-rc.1`–`0.3.0-rc.5`、`0.4.0-alpha.1`、`0.4.0-alpha.2`、`0.4.0-rc.1`。依据：本地 D 无豁免完整 Web 真实浏览器与 Desktop 真实应用验收，以及 `--backend-only --scripted-model` 在上述宿主 PASS。`0.4.0-alpha.3` 仍不在声明或已验证范围。
- 声明范围内、尚未验证的版本（例如尚未发布的 `0.3.0` 正式版）允许加载，界面显示不阻断警告「当前 DSH 版本尚未经过我们验证」。

## 当前状态（2026-12-26）

- **当前已发布公开修订**：`v0.2.0`（包版本 `0.2.0`；源码 `dda04d0d0a8b7f4c1da8dfaa87b5344f544eec08`（发布 PR head，与合并后 main `c327f0790a46c01b4acfd54b66d71d27020a9738` tree 相同）；分发 `3287e7f00efeb41d9737ce38077d80c87752146d`；tag / Release `v0.2.0`）。其已发布 manifest 为 `engines.dsh: ">=0.3.0-rc.1 <0.4.0-0"`，真实 Web + Desktop 已验证范围为 `0.3.0-rc.1`–`0.3.0-rc.5`；**已发布版本不追溯改范围**。`v0.1.0-r5` 仍可访问、仅声明/验证 rc.1–rc.4；`v0.1.0-r4` 仅声明 rc.2–rc.4；`v0.1.0-r3` 仅声明 rc.4。
- **v0.2.0 包与声明**：根与 24 个公开包统一 `version=0.2.0`（仓库内私有 `@werden-science/dsh-forum` 同为 `0.2.0`、不随公开发布）；`engines.dsh` 与 42 处 DSH peer 均为 **`>=0.3.0-rc.1 <0.4.0-0`**；8 处非 peer 的构建/测试 DSH dev 仍精确固定 `0.3.0-rc.4`（编译基线 `0.3.0-rc.4`）；`engines.node: "^24.22.3 || >=26.13.1"`；Cordis/Schemastery 声明不变。
- **v0.2.0 单源 verified**（`packages/core/contracts/src/dsh-compatibility.ts`）：`DSH_VERIFIED_RANGE='>=0.3.0-rc.1 <=0.3.0-rc.5'`、`DSH_VERIFIED_VERSIONS=['0.3.0-rc.1'..'0.3.0-rc.5']`、`DSH_VERIFIED_LABEL='0.3.0-rc.1 ～ 0.3.0-rc.5'`。依据：最终候选 `S4=ac3f1b6a31f402c9900398a203ee56d3c47f8016` / 预构建证据 `D3_final2=e4ea96a3a9a481f737d1317c3059780d459aca93`（包版本 `0.1.0`）上 Web 与 Desktop `0.3.0-rc.1`–`rc.5` 五版全量验收 PASS（C8 五版 verified 无警告、公告栏双端、安全边界、最小科研路径、重启、卸载/数据保留），QA W399/W401 与兼容性 W400/W402 独立确认；随后的发布提交 `dda04d0d` 仅改 25+1 个 package.json version 与 CHANGELOG，五版 `release:check` 与发布门禁通过。
- **发布证据与历史边界**：作废的 `D3_final=3362f9ea516144ac92e1b30e5de6e9e2aa05cfa9` 因公告栏 API 404 产品缺陷无效（`b931ad9f` 修复，已保留证据）；重建后的 `D3_final2` 通过完整 gate、五版 Web/Desktop + 公告栏验收与独立审计；v0.2.0 发布后从公开 tag `v0.2.0` 做干净安装验收。`v0.2.0` 的 `0.2.0` 产物为版本 bump 后重新构建，字节与 `0.1.0` D3_final2 不同；证据绑定关系见 Release Notes。
- **npm**：24 个公开包 `0.2.0` 已于 2026-12-26 发布到 npm（`latest=0.2.0`，`werdenai` 人工 stage + 2FA 批准，无 provenance；详见 [publishing.md](publishing.md)）；可复现安装源仍是 `github:YangAeronautics/Werden-Science#v0.2.0`（tag / Release `v0.2.0`，指向审计预构建分发提交 `3287e7f00efeb41d9737ce38077d80c87752146d`）；旧 r5 固定提交 `def56ed3a5586e0cc363acd0f506e41ed30524ae` 仍可访问。

## 策略 B：声明可加载范围 ≠ 已验证范围

### 声明可加载范围（engines.dsh / DSH peer）

- 给 DSH 宿主的准入 semver 范围；宿主用 `semver.satisfies(..., { includePrerelease: true })` 判断是否允许 bundle/插件行加载。
- 策略 B：声明可加载范围与已验证范围分开。`v0.2.0` 已发布声明仍是 **`>=0.3.0-rc.1 <0.4.0-0`**（覆盖整个 0.3 线；`<0.4.0-0` 排除所有 0.4.0 预发布/正式版）。
- 未发布 `0.3.0` 候选声明：**`>=0.3.0-rc.1 <0.4.0-alpha.3 || >=0.4.0-rc.1 <=0.4.0-rc.1`**。`0.4.0-alpha.3` 因无法取得官方 Desktop 安装包而不纳入。
- 下界保留 `0.3.0-rc.1`（最低已验证且官方 Windows 安装包可取得、可双端验收的下界）；不为 `0.3.0-alpha.*` 或 0.2.x 声明可加载。
- 不使用 `<=0.3.0-rc.4`（会阻断 rc.5），不使用 `*`、无上界 `>=` 或 `<0.4.0`（可能误收未验收的 0.4 预发布）。

### 已验证范围（Verified range）

- 只记录真实 Web + Desktop 整包安装验收通过的版本；不是 semver 推断，不是组件/单测/夹具或旧候选证据。已发布 `v0.2.0` 单源仍为 `0.3.0-rc.1`–`0.3.0-rc.5`。未发布 `0.3.0` 候选单源为 `0.3.0-rc.1`–`0.3.0-rc.5`、`0.4.0-alpha.1`、`0.4.0-alpha.2`、`0.4.0-rc.1`。
- 对外 README、安装文档、Release Notes、官网矩阵只把已验证范围写成“已验证/支持”；旧 r5 仍只写 rc.1–rc.4。

### 行为矩阵（策略 B）

`v0.2.0` 已发布行为矩阵（声明范围 `>=0.3.0-rc.1 <0.4.0-0`）：

| 宿主版本 | 声明范围 | 已验证 | 行为 |
| --- | --- | --- | --- |
| `0.3.0-rc.1`–`0.3.0-rc.5` | 是 | 是（当前单源） | 正常加载；不显示未验证警告 |
| `0.3.0` 正式版及后续 0.3.x | 是 | 否 | 允许加载；界面显示不阻断警告“当前 DSH 版本尚未经过我们验证”；不承诺完整功能/不写成已验证 |
| `0.4.0-alpha.1` / 0.4.x | 否 | 否 | 超出声明范围，由宿主禁用/拒绝（`disabling profile plugin`）；不提供豁免 |
| `0.3.0-alpha.1` 及更低 / `0.2.x` | 否 | 否 | 同上，由宿主禁用/拒绝 |

未发布 `0.3.0` 候选：`0.4.0-alpha.1`、`0.4.0-alpha.2`、`0.4.0-rc.1` 已纳入已验证范围；`0.4.0-alpha.3` 与 `0.4.0` 正式版仍在声明范围外。`0.3.0` 正式版及后续 0.3.x 仍是声明内未验证。

- 警告必须**不阻断**进入工作台，但不能省略；文案取单源 `DSH_UNVERIFIED_NOTICE`，不要多处手写。
- **不追溯**：已发布 r3/r4/r5 的范围、README/Release Notes、历史矩阵不改；策略 B 新范围/verified 更新只随新版本发布。

## DSH 实际如何判定兼容性

官方兼容求值器 [plugin-compatibility.ts](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/boot/app-boot/src/plugin-compatibility.ts)：

1. 有 `engines.dsh` 时**只**检查该范围，忽略 `peerDependencies` 中 DSH 范围；没有时才逐个检查 DSH peer。
2. 使用 `semver.satisfies(..., { includePrerelease: true })`；`^0.2.2-rc.5` 不跨 0.3，`<0.4.0-0` 才是排除 0.4.0 预发布的正确上界。
3. `engines.dsh` 为空、非法、`workspace:` 或非字符串判为不兼容；完全没声明会放行任何版本。
4. 检查两层：bundle 在 profile 装载时检查；bundle patch 中每个插件行组合前也按自己的包 manifest 检查；不通过的行会 `disabled`，stderr 出现 `dsh: disabling profile plugin ...`。因此 24 个可能成为插件行的包都要有合格声明；不能只改入口包。
5. `engines.dsh` 只是粗粒度准入；DSH 公开 API 仍是 pre-stable。真实宿主验收与界面警告不能由 semver 替代。

## 推荐配置

### 1. 声明范围：所有公开包统一

把声明范围放在单一事实源，24 个公开包 `engines.dsh`、根 `package.json`、42 处 DSH peer 及同名 dev 镜像必须逐字一致（由 `scripts/dsh-gate.mjs` / `scripts/release-preflight.mjs` 校验）：

```json
{
  "engines": {
    "dsh": ">=0.3.0-rc.1 <0.4.0-alpha.3 || >=0.4.0-rc.1 <=0.4.0-rc.1",
    "node": "^24.22.3 || >=26.13.1"
  }
}
```

### 2. 已验证范围与构建基线分开

- `engines.dsh` / DSH peer 是声明可加载范围（可含未验证的 0.3.x）；**已验证范围**是 `packages/core/contracts/src/dsh-compatibility.ts` 的单源常量（当前 rc.1–rc.5），只有同一候选真实双端验收通过后才更新。
- `devDependencies`/lockfile 中仅构建/测试使用、不在 peer 中的 8 处 DSH dev 固定精确 `0.3.0-rc.4`（编译基线）；与 peer 同名的 dev 镜像 peer 声明范围。不要为了“支持多版本”把非 peer dev 改成宽范围。
- 不把已验证范围写进 `engines.dsh`；不把声明范围写成已验证/支持。

### 3. 版本号规则

- 24 包锁步版本（当前 `0.2.0`；仓库内私有 forum 包与 root 同步为 `0.2.0`）；修 bug 用补丁版本，新增 DSH 小版本线保留旧线用 minor；删除线/不兼容改动用更高版本并标 `Breaking`。
- 不把 `0.3.0-rc.X` 当插件版本号一部分；已发布版本不改范围；不靠 npm dist-tag 冒充兼容匹配。
- 发布/命名版本与包内版本必须一致后再对外宣称；v0.2.0 的发布 tag、Release、预构建分发与包内版本均为 `0.2.0`。

### 4. 真实宿主矩阵与滚动窗口

- 滚动窗口：最近约 4–5 个已发布 DSH 版本（当前 `0.3.0-rc.1`–`0.3.0-rc.5`）× 最近约 5 个插件分发修订；窗口内每版在独立 DSH 前缀/临时 profile/临时科研根做真实 Web + Desktop 整包验收：安装 → 启动/激活（无 `skipping profile bundle`/`disabling profile plugin`）→ 入口/工作台 → 最小科研路径（离线脚本模型 fixture，非外部模型）→ 安全边界 → 重启持久化 → 卸载/数据保留 → 策略 B 警告行为；窗口外不承诺、不无限下探。
- 当前生效矩阵：已发布 `v0.2.0` 的 DSH `0.3.0-rc.1`–`rc.5` Web 与 Desktop 均真实验收 PASS。未发布 `0.3.0` 候选已在 `0.4.0-rc.1`、`0.4.0-alpha.2`、`0.4.0-alpha.1` 与 rc.5–rc.1 上完成无豁免完整 Web 真实浏览器与 Desktop 真实应用验收，且 `--backend-only --scripted-model` PASS。`0.4.0-alpha.3` Web 无豁免安装被宿主拒绝；其 Desktop 无法取得官方安装包，保持 NOT_RUN。`0.3.0` 正式版/后续 0.3.x 仍在声明范围内但未验证。
- `scripts/smoke-science-host.mjs` / `scripts/agent-ecosystem-lab-core.mjs` 默认目标仍为编译基线 `0.3.0-rc.4`，允许列表同时包含 `0.3.0-rc.5` 作为验收目标；这只是验收工具允许列表，不等于扩大声明范围。

### 5. 两层 CI 守卫

**离线单元/门禁（每次提交）**

- 调用宿主 `evaluatePluginCompatibility`（或 `scripts/release-preflight.mjs`）校验每个公开包/每个插件行；断言声明范围有上界（拒绝 `*`、无上界 `>=`）、`engines.dsh` 与 peer/dev 镜像一致、非 peer dev 精确基线。
- 断言单源 verified 范围/版本是 declared 的子集，并有测试覆盖：`0.3.0-rc.5` 与 `0.4.0-rc.1` 为 verified、`0.3.0`/`0.3.1-rc.1` 为 unverified（不阻断警告）、`0.4.0-alpha.3`/`0.2.x`/`0.3.0-alpha.1` 为 outside。
- 不把 `0.3.0-rc.4` 写成硬编码上限；新增测试要区分“声明可加载”和“已验证”。

**联网版本探测（定时/手动）**

- 查询 npm dist-tags/stable feed 是否有新 0.3.x；报告是否在声明范围、是否需要真实双端验收；不要让普通单测因上游发版自动变红。rc.5 已按 S3/D3 真实验收纳入 verified；后续新版本（如 0.3.0 正式版/新补丁）在真实双端通过前只能显示未验证警告。

## 当前验证与发布流程

1. 目标 DSH 版本及其官方材料（npm/Windows 安装包 URL、大小、SHA-512、签名、Node/pnpm 运行时）核验。
2. 冻结候选完成完整 `pnpm run gate`、五版 `release:check`、`release:pack` 24 包与预构建审计/扫描；生成临时公开分发 D3；记录 S/D3 身份。
3. Web（质量与验收）与 Desktop（发布与运维 CI + 质量与验收）在 D3 上分别对五版做真实安装验收；策略 B 警告 C8 需双端真实 UI 证据（rc.5 unverified 非阻断；rc.1–rc.4 无警告）。失败先归因产品 vs harness；harness 修复保留 attempt，产品改码需新候选重验。
4. PASS 后更新单源 verified（本次 rc.1–rc.5），重建最终候选 D3_final 并复验（至少 rc.5 双端全项 + 公告栏；建议 rc.1–rc.4 同候选完整回归），之后才更新 README/安装文档/Release Notes/官网矩阵并发布。
5. 未通过时不更新 verified；rc.5 保持“声明范围内未验证”，界面显示未验证警告；对外不写成支持；P0 问题必须修复或暂缓发布，不能用策略 B 掩盖。

## 参考

- DSH 官方发布/安装说明：<https://deepseek-harness.github.io/deepseek-harness/en/develop/basic/publish>
- DSH 官方插件索引说明：<https://deepseek-harness.github.io/deepseek-harness/en/guide/plugin-market>
- DSH 兼容求值器源码：[plugin-compatibility.ts](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/boot/app-boot/src/plugin-compatibility.ts)、[profile.ts](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/boot/app-boot/src/profile.ts)、[compatibility-preflight.ts](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/boot/app-boot/src/compatibility-preflight.ts)
- [DSH Stable API policy（proposed）](https://github.com/deepseek-ai/deepseek-harness/blob/master/.agents/notes/proposed/process/2026-11-05-stable-api-policy.md)
- [发布通道与更新机制可行性核实（2026-12）](release-channels-feasibility-2026-12.md)、[发布与安装收尾](publishing.md)、[安装提示词设计](install-prompt-design.md)、[应用内更新](plugin-updater.md)
