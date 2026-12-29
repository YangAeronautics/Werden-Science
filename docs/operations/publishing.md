# Werden-Science 的发布与安装收尾

> 初版核对：2026-12-17；2026-12-24 复核；2026-12-26 更新（v0.2.0）；**2026-12-30 更新（v0.3.1 Stable 已发布：包版本 `0.3.1`；公开安装源为 GitHub tag 归档；0.3.1 未发布 npm；OBS 安装包已更新到 0.3.1 并匿名读回）**。本文回答三件事：DSH 插件应该从哪里安装、当前验证到哪一步、每次发版应怎么做。

## 结论

1. **当前公开安装通道是 GitHub tag 归档，不是 npm。** 入口包是 `@werden-science/dsh-science`。0.3.1 共 26 个公开包。只安装入口 tarball、或直接安装源码 `main` 根目录，都会失败。
2. **当前公开分发修订是 `v0.3.1`（包内版本 `0.3.1`；源码提交 `13d958f64428c230e1bb32167cf69b8958fab4fa`；分发提交 `139ebea3bed459f00ef6bc65c39e714beeb4ff74`；tag / Release `v0.3.1`，Stable，Latest）：**
   - 公开安装源：`https://github.com/YangAeronautics/Werden-Science/archive/refs/tags/v0.3.1.tar.gz`。
   - 声明范围：`engines.dsh: ">=0.3.0-rc.1 <0.4.0-alpha.3 || >=0.4.0-rc.1 <=0.4.0-rc.1"`。已验证宿主：`0.3.0-rc.1`–`0.3.0-rc.5`、`0.4.0-alpha.1`、`0.4.0-alpha.2`、`0.4.0-rc.1`（Windows x64；编译基线 `0.3.0-rc.4`）。`0.4.0-alpha.3` 不在支持范围内。
   - 公开发布后，Web CLI、Web 提示词、Desktop CLI、Desktop 提示词，以及 `werden-qa-01` 上的 Windows 安装包安装/卸载（对象是上一轮 403,419,480 字节 / SHA-256 `5f041aec8f56b74982e73ea6c5ba49e37a5c04d2199a537466ff3552f9a68b06` 的构建），均在 DSH `0.3.0-rc.5` 上验收通过。从公开 0.3.0 到 0.3.1 的应用内更新在 Web 与 Desktop 上通过；0.3.0 更新器仍使用 `github:` 规格，因此这次更新需要本机有 git。
   - 0.3.1 **没有**发布到 npm。Windows 安装包没有挂到 GitHub Release。**OBS 安装包已更新到 0.3.1**：2026-12-30 00:21:39–00:22:06（Asia/Shanghai，即 2026-12-29T16:21:39Z–16:22:06Z）公网匿名读回 `https://werden-download.obs.cn-east-3.myhuaweicloud.com/werden-science/installer/latest.json` 为 `version=0.3.1`、`pluginVersion=0.3.1`、`bytes=403419467`、`sha256=0d4b8a2b6b017c95bc873e399c73e035e279410bc87a3e0e7c0af6720304e501`、`dshVersion=0.3.0-rc.5`、`signature=unsigned`、`publishedAt=2026-12-29T16:19:30.001Z`。匿名下载 `https://werden-download.obs.cn-east-3.myhuaweicloud.com/werden-science/installer/latest/WerdenScience-Setup.exe` 与 `https://werden-download.obs.cn-east-3.myhuaweicloud.com/werden-science/installer/versions/0.3.1/WerdenScience-Setup-0.3.1.exe` 均为 403,419,467 字节，SHA-256 与 `latest.json` 一致；`https://werden-download.obs.cn-east-3.myhuaweicloud.com/werden-science/installer/plugins/0.3.1/plugin-bundle.json` 可访问，`name=@werden-science/dsh-science`、`version=0.3.1`，同目录 `https://werden-download.obs.cn-east-3.myhuaweicloud.com/werden-science/installer/plugins/0.3.1/werden-science-bundle-0.3.1.tgz` 可下载（90,509,548 字节，SHA-256 `b70795837d633dfc4885969545e70788bd71b606fbac541c7bddd73e1adafdea`）；`https://werden-download.obs.cn-east-3.myhuaweicloud.com/werden-science/installer/versions/0.3.1/installer-manifest.json` 存在。该 OBS exe 是按公开 v0.3.1 归档在本机重打的未签名产物（403,419,467 字节 / `0d4b8a2b…`），与上轮 `werden-qa-01` 验收过的构建哈希不同；用户确认后直接使用该产物，**未对这份新哈希重新执行干净标准账户上的安装/卸载 QA（NOT_RUN）**。
   - 真实外部模型对话仍为 `EXTERNAL_REQUIRED`。
   - 下面保留 v0.2.0 的历史发布记录，不把它当作当前安装说明。
3. **历史修订 `v0.2.0`（包内版本 `0.2.0`；源码提交 `dda04d0d0a8b7f4c1da8dfaa87b5344f544eec08`；分发提交 `3287e7f00efeb41d9737ce38077d80c87752146d`；tag / Release `v0.2.0`）：**
   - `@werden-science/*` 的 24 个公开包已于 **2026-12-26 07:25 UTC** 以 `0.2.0` 发布到 npm（`latest=0.2.0`）。发布者是团队账号 `werdenai`，方式是本地 `npm stage publish` 后在 npmjs.com 用 2FA 批准（registry 元数据有 `approver`；每包另有 05:51–05:53 UTC 的 `0.0.0-stage` 占位版）。这次发布没有走 CI，**不带 provenance**。npm tarball 的运行时文件与 GitHub Release v0.2.0 附件逐文件一致，但 14/24 包的类型声明顺序或 `package.json` 键顺序不同，`dsh-ui-kit` 多 27 个旧构建类型文件，因此 shasum 只有 10/24 一致（核对证据：`deliverables/npm-publish-20261226/w489/REPORT.md`）。从 0.2.1 起改由 `stable-release.yml` 的 `npm-publish` job（见 [release-automation.md §3.4](release-automation.md)）用 OIDC 自动从 Release 附件原样发布，npm 与 Release 逐字节一致并带 provenance。
   - v0.2.0 兼容声明：24 个公开包统一 `engines.dsh: ">=0.3.0-rc.1 <0.4.0-0"`、`engines.node: "^24.22.3 || >=26.13.1"`；DSH `peerDependencies` 共 42 处均使用同一区间；与 peer 同名的 DSH `devDependencies` 镜像同一区间，仅构建/测试使用、不在 peer 中的 8 处 DSH `devDependencies` 精确固定 `0.3.0-rc.4`，锁文件统一解析为 `0.3.0-rc.4` 编译基线；Cordis/Schemastery 声明不变；仓库内私有 `@werden-science/dsh-forum` 版本同为 `0.2.0`（不随 24 个公开包发布）。
   - 公开安装源：`github:YangAeronautics/Werden-Science#v0.2.0`（tag / Release `v0.2.0`，annotated tag 指向审计预构建分发提交 `3287e7f00efeb41d9737ce38077d80c87752146d`）。
   - 版本关系：`v0.1.0-r5` 仍可访问，仅声明/验证 `0.3.0-rc.1`–`0.3.0-rc.4`，不自动升级；`v0.1.0-r4` 仅声明 `0.3.0-rc.2`–`0.3.0-rc.4`；`v0.1.0-r3` 仅声明 `0.3.0-rc.4`；旧 `v0.1.0` 与 `v0.1.0-r2` 发布物不在本仓提供；旧范围不追溯修改。
   - v0.2.0 支持 DSH **`0.3.0-rc.1`–`0.3.0-rc.5`（Windows x64；编译基线 `0.3.0-rc.4`）**；五版均已在真实 Web 与 Desktop 宿主用离线脚本模型 fixture 验收通过（C8 五版 verified 无警告；公告栏五版 Web 41/41 + Desktop 核心/重启持久化；安全边界、最小科研路径、卸载与数据保留）。
   - 已验证范围 `0.3.0-rc.1`–`0.3.0-rc.5` 的证据为 `S4=ac3f1b6a…` / `D3_final2=e4ea96a3…`（包版本 `0.1.0`）五版双端全量 + 公告栏 + 独立审计；v0.2.0 发布提交 `dda04d0d`（树与合并后 main `c327f079…` 相同）仅改 package.json version 与 CHANGELOG，并在该提交上重跑完整 gate、五版 release:check、release:pack、预构建/审计/扫描。`0.3.0` 正式版及后续 0.3.x 在声明范围内但未验证（显示不阻断警告）；`0.4.0-alpha.1`、`0.2.x`、低于 rc.1 的 `0.3.0-alpha.*` 不在声明范围/宿主禁用；其他 OS/架构、真实外部模型、npm 发布/post-npm 安装、旧修订原地升级、TUI/headless 仍未验证。
4. **单仓发布 tag 归档是当前公开安装源：** 本项目只保留 `YangAeronautics/Werden-Science` 一个公开仓库。当前公开分发修订 `v0.3.1` 的 tag 指向预构建分发提交 `139ebea3bed459f00ef6bc65c39e714beeb4ff74`（由发布提交 `13d958f64428c230e1bb32167cf69b8958fab4fa` 构建并审计）；用户以 `https://github.com/YangAeronautics/Werden-Science/archive/refs/tags/v0.3.1.tar.gz` 安装。源码 `main` 根是 26 包 `private` monorepo，不含 `dsh.bundle` 与 `lib/`，**不能**直接作为 DSH 插件安装；`github:YangAeronautics/Werden-Science#<commit>&path:/packages/bundle/science` 会因 `workspace:*` 报 `ERR_PNPM_WORKSPACE_PKG_NOT_FOUND`。

版本号、`engines.dsh`/peer 范围、多宿主线策略与 CI 矩阵见 [DSH 版本管理与兼容策略](versioning-and-compatibility.md)。

安装方式矩阵与给 Agent 的安装提示词草案见 [安装方式与提示词安装设计](install-prompt-design.md)。

## DSH 的几种安装方式怎么选

官方说明见 [Package and install a plugin](https://deepseek-harness.github.io/deepseek-harness/en/develop/basic/publish) 与 [Plugin indexes](https://deepseek-harness.github.io/deepseek-harness/en/guide/plugin-market)。

| 方式 | 何时用 | 对 Werden-Science 的含义 |
| --- | --- | --- |
| **npm 包（长期推荐）** | 常规用户安装、升级 | `dsh plugin --profile <实际profile> add @werden-science/dsh-science@<version>`。需要入口包和全部 23 个内部依赖已经公开在同一 registry。0.2.0 已发布（见上文第 1 条）；0.2.1 起与 GitHub Release 同步发布。 |
| **单仓发布分支（可复现安装源）** | 固定复现预构建修订；npm 不可用时的备用安装源 | `github:YangAeronautics/Werden-Science#def56ed3a5586e0cc363acd0f506e41ed30524ae`（tag / Release `v0.1.0-r5`）。发布分支根就是预构建、自包含的 `@werden-science/dsh-science` 树（含随包依赖）；不要用源码 `main` 根或 `/packages/bundle/science` 子目录。上一修订 `v0.1.0-r4` 仍可访问，仅声明 `0.3.0-rc.2`–`0.3.0-rc.4`，不自动升级；`v0.1.0-r3` 仍可访问，仅声明 `0.3.0-rc.4`，不自动升级。 |
| **GitHub Release tarball** | 固定复现某个版本、审计或镜像 | 24 个 `.tgz` 与 `release-manifest.json`/`SHA256SUMS` 是镜像/审计材料；入口 tarball 仍依赖完整 24 包闭包，不能单独离线安装。 |
| **自定义插件索引（Discover）** | 有 npm 版本后做站内发现与一键安装 | 发布一个静态 `format: 1` 的 `index.json`，每个版本声明精确 SemVer、`publishTimestamp` 与 npm 来源。索引只是发现入口，不代替 npm 发布，也不改变 `engines.dsh` 检查。 |
| **本地目录 / `link:`** | 开发联调 | 在仓库里 `pnpm install && pnpm build` 后把 `packages/bundle/science` 链入隔离 profile。适合贡献者，不适合作为对外安装说明。 |
| **Git 源码直装（monorepo 根或子目录）** | 不适合 | 根 `github:` 只装到 `werden-science` 根包（无 `dsh`/`main`/`exports`/`lib`，无运行时依赖）；子目录 `#path:` 因 `workspace:*` 失败。源码仓库需要先构建，只有专用发布分支上的预构建树可直装。 |

### 不要把这些说法写进用户文档

- “在 Discover 搜 `@werden-science/dsh-science` 就能装”：需要先有可访问的索引与已发布的 npm 版本。
- “只下载入口 tgz 即可安装”：入口 tgz 的依赖并不在包里。
- “一键安装到当前 DSH”：没有确认用户的真实 profile 就写死 `web` 会把插件装到另一份 profile；Desktop 常用的是 `desktop`。
- “支持最新 DSH”或扩大兼容范围：当前公开 v0.2.0 已验证到 **`0.3.0-rc.5`（Windows x64）**；`0.3.0` 正式版及后续 0.3.x 属声明范围内未验证（显示不阻断警告）；`0.4.0-alpha.1`、`0.2.x`、低于 rc.1 的 `0.3.0-alpha.*` 与其他平台不得写成已支持。
- “`github:YangAeronautics/Werden-Science#<commit>` 就是插件安装”：源码根不是 bundle；必须使用固定发布 tag/提交（当前 v0.2.0 为 `v0.2.0` / `3287e7f00efeb41d9737ce38077d80c87752146d`）。

## 本仓库已经完成的收尾

- **DSH 0.3 基线与当前分发（v0.2.0）**：24 个公开包统一 `engines.dsh: ">=0.3.0-rc.1 <0.4.0-0"`、DSH peer 同区间、与 peer 同名的 dev 镜像同区间且 8 处仅构建/测试 DSH 依赖精确固定 `0.3.0-rc.4`、Node `^24.22.3 || >=26.13.1`；锁文件解析基线 `0.3.0-rc.4`。发布提交 `dda04d0d0a8b7f4c1da8dfaa87b5344f544eec08`（发布 PR #12 head；合并后 main `c327f0790a46c01b4acfd54b66d71d27020a9738` tree 相同）完成完整 `pnpm run gate`（六门 PASS，1650.1s，Node v24.22.3）、`release:check` 五版（rc.1–rc.5）均 exit 0、`release:pack -- --dsh 0.3.0-rc.5`（24 个公开包 0.2.0）与 verify-dir（26 文件/24 包）通过；预构建分发提交 `3287e7f00efeb41d9737ce38077d80c87752146d`（11,026 文件/304,844,358 字节，audit failures=0，scan 良性命中 28 项）已审计并作为 tag `v0.2.0` 指向对象；Release 已发布（draft=false、immutable=true、Latest）。旧 `v0.1.0-r5`/`r4`/`r3` 仍可访问且不追溯改范围。
- **权利与依赖闭包**：A/C/D 资产按 MIT 公开，B 类服务标识作公开可见标识记录；两段第三方代码已 clean-room 替换；`client-only` 已从 24 包运行时闭包移除（`react-aria-components` 为构建期 devDependency）。
- **发布前检查与打包**：
  - `pnpm run release:check` 检查 24 个公开包的元数据、版本一致性、公开依赖闭包、构建产物与源清单 `workspace:*`。
  - `pnpm run release:pack` 对每个包执行真实 `pnpm pack`，重新读取 tarball 内 `package.json`、`files`、`exports`、`cordis.patch.yml` 与依赖范围，生成 `dist/release/<version>/`、带 SHA-256 的 `release-manifest.json` 与 `SHA256SUMS`。
  - `--dsh <version>` 按 DSH 规则模拟安装时的兼容性判断；v0.2.0 声明范围已分别验证 `0.3.0-rc.5`、`0.3.0-rc.4`、`0.3.0-rc.3`、`0.3.0-rc.2`、`0.3.0-rc.1`（五版均 exit 0）。它只做 manifest 准入，不能证明宿主能启动。
  - 实际 tarball 校验包含 `package/LICENSE` 与仓库 MIT 全文逐字节一致、拒绝 `__pycache__`/`.pyc`、必需文件/导出/依赖闭包检查；相关测试在 `scripts/tests/release-preflight.spec.ts`。

## 发布前剩下的硬门槛

### 1. DSH 兼容基线（当前公开 v0.2.0）

- 当前公开 v0.2.0 的 24 个公开包声明 `engines.dsh: ">=0.3.0-rc.1 <0.4.0-0"`，已验证区间 `0.3.0-rc.1`–`0.3.0-rc.5`（仅 Windows x64；编译基线 `0.3.0-rc.4`）。旧 `v0.1.0-r5` 仍只声明/验证 rc.1–rc.4（不追溯修改）。
- v0.2.0 的已验证范围来自最终候选 `S4=ac3f1b6a…` / `D3_final2=e4ea96a3…`（包版本 `0.1.0`）五版 Web + Desktop 全量验收（含公告栏、C8 5/5 verified 无警告、安全、重启、卸载/数据保留）与 QA W399/W401、兼容性 W400/W402 独立确认；随后 `chore(release): v0.2.0` 仅改 26 个 package.json 的 version 与新增 CHANGELOG，并重跑完整 gate/五版 release:check/pack/预构建/审计/扫描；发布后从公开 tag `v0.2.0` 做干净安装验收。真实外部模型、npm 发布与 post-npm 安装、旧修订原地升级、`0.3.0` 正式版、`0.4.0-alpha.1`、`0.2.x`、低于 rc.1 的 `0.3.0-alpha.*`、TUI/headless 与其他平台未验证。
- 已验证范围扩大必须基于同一候选真实双端验收，不能只改常量或 manifest；作废的 `D3_final=3362f9ea…` 因公告栏 API 404 缺陷无效（W398 `b931ad9f` 修复），修复后重建 `D3_final2`（`e4ea96a3…`）完成五版双端 + 公告栏 + 独立审计。发布后若需补公告栏 v0.2.0 条目，须按发布后内容更新流程另提交并同步测试，不追溯修改已发布 tag/Release。

### 2. npm 发布身份与 scope

- 需要一个能发布 `@werden-science/*` 的 npm 账号/组织身份，并给所有 24 个包授权。当前尚未配置 npm 发布身份；在没有明确授权前不要实际执行 publish。
- 公开 release 可以手工 `npm login` 后用 `pnpm -r publish`，或在 GitHub Actions 里用受保护的 npm token / OIDC trusted publishing。不要把 token 写进仓库。
- 首发前先在仓库根运行 `pnpm run release:check -- --dsh 0.3.0-rc.5`、`--dsh 0.3.0-rc.4`、`--dsh 0.3.0-rc.3`、`--dsh 0.3.0-rc.2`、`--dsh 0.3.0-rc.1` 与 `pnpm run release:pack -- --dsh 0.3.0-rc.4`，确认清单与 tarball 检查通过；不能靠“本地 `pnpm build` 成功”替代发布清单验证。

### 3. 单仓发布分支迁移验收

- 当前 v0.2.0 已发布在本仓版本 tag（`v0.2.0` → 分发提交 `3287e7f00efeb41d9737ce38077d80c87752146d`），并已通过 Web/Desktop 在 `0.3.0-rc.1`–`0.3.0-rc.5` 的真实安装验收（离线脚本模型 fixture）与发布后 `github:...#v0.2.0` 安装验收。旧 `v0.1.0-r5` 仍可访问（固定提交 `def56ed3…`，tag/Release `v0.1.0-r5`，仅验证 rc.1–rc.4）。按发布流程仍应使用**匿名隔离环境**验证目标 tag/提交：全新 HOME/store、无凭据、空 Git 配置，确认 pnpm 安装退出 0、入口 `@werden-science/dsh-science` 可加载、全部内部包可解析、产物语法检查通过、禁止包 0。未验证项不得写成 PASS。
- 新 Release 只归档对应已发布修订的镜像/审计材料；不要移动或覆盖已发布 tag/附件，也不要把旧分发历史当作新的安装源。

### 4. 发布后必须做隔离安装验收

发布是对外的不可逆动作，发布后至少从干净环境执行一次真实安装并保存结果：

```powershell
# 示例：profile 名以用户实际运行的实例为准；不要指向你的日常 profile
$profile = 'werden-release-check'
dsh plugin --profile $profile add github:YangAeronautics/Werden-Science#def56ed3a5586e0cc363acd0f506e41ed30524ae
dsh --profile $profile --dump-config
```

- `--dump-config` 必须出现 bundle 层；仅“pnpm 安装成功”不算通过。
- 在声明支持的 DSH `0.3.0-rc.1`–`0.3.0-rc.5`（v0.2.0 已验证区间；Windows x64）上，确认插件行没有因 `engines.dsh`/peer 范围被拒绝，并走一次真实宿主 smoke。
- npm 0.2.0 已发布，但 npm 渠道的真实安装验收尚未执行；QA 完成前本条对 npm 渠道仍是 `EXTERNAL_REQUIRED`，不是通过；发布后 npm 安装验收与真实外部模型仍为 `EXTERNAL_REQUIRED`，旧修订原地升级、TUI/headless 与其他平台为 `NOT_RUN`/未验证。

## 每次发版的操作顺序

> 完整可执行 SOP（R1 审批外置与 payload 预生成、R2 重任务串行/长回合拆分、R7 发布后口径同步时限、R8 验收后清理 checklist）见 [release-runbook.md](release-runbook.md)。

1. 更新版本：根与全部公开子包以及私有 workspace 包保持同一个版本（门禁会检查）；由 `release-changelog.mjs` 生成/更新 `CHANGELOG.md`，并在 Release 前预审 Release Notes（见 [release-runbook.md](release-runbook.md)）。
2. `pnpm install --frozen-lockfile`，按改动范围运行定向测试/typecheck/build；需要全链路准入时再运行 `pnpm run gate`。
3. `pnpm run release:check -- --dsh 0.3.0-rc.5`、`--dsh 0.3.0-rc.4`、`--dsh 0.3.0-rc.3`、`--dsh 0.3.0-rc.2`、`--dsh 0.3.0-rc.1`；必须均为 0。
4. `GITHUB_SHA=<发布提交> pnpm run release:pack -- --dsh 0.3.0-rc.5`（当前已验证目标；以实际 `DSH_TARGET` 为准）；拿到 `dist/release/<version>/`、24 个 `.tgz` 与 `release-manifest.json`。
5. 检查 `release-manifest.json` 的版本、依赖改写、SHA-256，以及 bundle tarball 里确有 `cordis.patch.yml`、locale、`lib/index.js` 与全部运行时资源。
6. 在专用发布分支放入预构建分发树并固定提交；在干净隔离前缀/profile 执行匿名安装与模块加载验收。
7. 使用有权限的 npm 身份发布全部公开包（待 npm 身份就绪后）；pnpm 递归发布会按依赖拓扑处理内部包，并把 `workspace:*` 改写为实际版本；如果中途失败，先比较 registry 上已有的 tarball 与本地哈希，再续发，不要用 `--force` 覆盖已发布的不可变版本。
8. 创建与版本一致的 Git tag / GitHub Release，附上 tarball 与 manifest；发布说明给出精确安装命令（固定发布分支提交）、已声明的 DSH 连续区间、平台与未验证项。已发布 tag/附件保持不可变。
9. 在干净隔离 profile 执行上面的安装验收；如果当前环境没有 npm 发布权限，至少把等待中的上线验收写进 release notes 并如实标 `EXTERNAL_REQUIRED`。

## 参考：成熟 DSH 插件仓库的做法

| 仓库 | 发布入口与验证方式 | 对 Werden-Science 的启发 |
| --- | --- | --- |
| [`dsh-market/dsh-market`](https://github.com/dsh-market/dsh-market) | npm 包 `dshmarket`；`release.yml` 由 tag 触发，先跑 check/test/preflight，再发布并把 tarball 挂到 GitHub Release；使用 npm trusted publishing，严格区分 prerelease 的 dist-tag。 | 发布前必须编译/检查；`latest` 不要被预发布自动覆盖；Release 附 tarball 是便捷路径，不是替代 npm。 |
| [`ZSeven-W/dsh-openpencil`](https://github.com/ZSeven-W/dsh-openpencil) | 根包 + 6 个平台包，`release:publish` 脚本保证“先平台包、后根包”，跳过已发布且 tarball 相同的版本，并在干净环境做选择性安装验证。 | 多包仓库不能只发入口包；需要哈希一致的幂等续发与真实安装验收。我们现在的 24 包 workspace 更接近这一情形。 |
| [`sixtysevenlf/dsh-blender-plugin`](https://github.com/sixtysevenlf/dsh-blender-plugin) | npm 是 README 的第一安装路径；手动 CD 先门禁/打包，再发布 draft release、附校验和，显式阀门控制 npm 发布。 | “可发布产物”和“真正发布”分两步；对外文档需说明外部运行时前置条件。 |
| [`ZSeven-W/dsh-android`](https://github.com/ZSeven-W/dsh-android) | README 只给 npm 精确版本安装；有 `check.yml`/`release.yml`；包内自带客户端与 runtime assets。 | 用户首先看到的是“一句安装命令”；前提是单包内自带所有运行资源。 |
| [`dshplugin/dsh-plugin-hub`](https://github.com/dshplugin/dsh-plugin-hub) | npm 包、`prepublishOnly`/`prepack` 检查、CI 跑 typecheck/test/build。 | 发布校验应自动绑定在产物生成之前，而不是发布者记忆。 |
| [`iJetLi/dsh-providers-hub`](https://github.com/iJetLi/dsh-providers-hub) | 因未发 npm，README 主路径是 git 安装，需让用户先失败获取包名、写入 `allowBuilds`、再重装，且用 commit/tag 固定。 | 这就是为什么首装应优先 npm/预构建产物；git 安装不应是普通用户默认路径。 |

## 证据与边界

- 官方文档已阅读正文：[Bundle 发布与安装](https://deepseek-harness.github.io/deepseek-harness/en/develop/basic/publish)、[插件索引](https://deepseek-harness.github.io/deepseek-harness/en/guide/plugin-market)；对应源文件在官方仓库 [`docs/user/develop/basic/publish.md`](https://github.com/deepseek-ai/deepseek-harness/blob/master/docs/user/develop/basic/publish.md) 与 [`docs/user/guide/plugin-market.md`](https://github.com/deepseek-ai/deepseek-harness/blob/master/docs/user/guide/plugin-market.md)。
- 2026-12-26：`@deepseek-ai/dsh` 的 npm `0.3.0-rc.5` 公开可用（`engines.node=^24.22.3 || >=26.13.1`；Cordis `~4.2.1`、Schemastery `~3.20.1`）；官方 Windows stable feed 为 `0.3.0-rc.5`（安装包 312,752,944 字节，SHA-512 已在 Desktop 验收/guards 核验）。当前公开 v0.2.0 的 24 包 `engines.dsh` 为 `>=0.3.0-rc.1 <0.4.0-0`，DSH peer 同区间，与 peer 同名的 dev 镜像同区间且 8 处仅构建/测试 DSH 依赖固定 `0.3.0-rc.4`，Node `^24.22.3 || >=26.13.1`；旧 r5 为 `>=0.3.0-rc.1 <=0.3.0-rc.4`。
- 源码提交 `f9500e48c7f570dc15eee1ee7dc19e5a500895d0` 已完成完整 `pnpm run gate`（六门 PASS，1453.5s），并通过 r5 的 `release:check` 四版与 `release:pack`；当前公开分发修订 v0.1.0-r5 的分发提交为 `def56ed3a5586e0cc363acd0f506e41ed30524ae`（Release tag `v0.1.0-r5`）。Web 与 Desktop 两端在 r5 的 rc.1–rc.4 真实安装验收均 PASS。
- **v0.2.0（2026-12-26 发布）**：发布提交 `dda04d0d0a8b7f4c1da8dfaa87b5344f544eec08`（发布 PR #12 head；合并后 main `c327f0790a46c01b4acfd54b66d71d27020a9738` tree 相同）、预构建分发提交 `3287e7f00efeb41d9737ce38077d80c87752146d`（11,026 文件/304,844,358 字节，audit failures=0，scan PASS_WITH_BENIGN_MATCHES 28 项良性）；发布提交上完整 gate PASS（六门，1650.1s，Node v24.22.3）、`release:check` 五版 exit 0、`release:pack` 24 包 + verify-dir ok；tag `v0.2.0` peeled 到分发提交；Release id `497875694` 26 附件、verify draft/published、immutable=true、Latest。发布后从公开 `github:YangAeronautics/Werden-Science#v0.2.0` 做干净安装验收（见发布证据 `v020-postrelease-acceptance`）。
- 未执行/未验证项：npm 实际发布与 post-npm 安装验收（`EXTERNAL_REQUIRED`）、真实外部模型（`EXTERNAL_REQUIRED`）、旧修订（r4/r3 或更早）原地升级（`NOT_RUN`）、TUI/headless、其他 OS/架构、`0.3.0` 正式版、`0.4.0-alpha.1`、`0.2.x`（含 `0.2.2-rc.5` 等旧族，历史阻断记录保留）、低于 rc.1 的 `0.3.0-alpha.*`（无官方 Windows 安装包且未验证）。这些不应被写成 `PASS`。
