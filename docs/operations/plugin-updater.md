# 应用内插件更新（Stable / Next）

> 状态：公开 `v0.2.0` → `v0.3.0` 的 GitHub tag 源一键更新已在隔离的 Web 与 Desktop 上通过。归档地址来源、OBS 插件镜像和安装失败后的换源重试从 `v0.3.0` 之后的版本开始生效。全新安装通过不能代替从已装旧版做应用内更新。

## 入口与操作路径

新版本通知只出现在科研工作台顶栏右侧铃铛。点击可更新条目会打开设置 → **关于与更新**（`packages/client/ui-kit/src/client/updater-settings-section.tsx`，挂在 `research-surface.tsx` 的 `settingsSections` `id: 'about-update'`），并触发检查；用户仍需点击「更新到 X」才会安装。

1. 打开「关于与更新」可以看到当前版本、安装来源/实际 profile、更新通道（Stable / Next）、当前 DSH 版本与兼容范围。
2. Stable 发现优先 GitHub Releases；GitHub 不可用时读取 npm 与 OBS，取两者中较新的合法 Stable。更新说明只读取对应版本的 GitHub Release 正文；读不到时显示「更新说明暂时无法获取。」，不改用 npm/OBS 或随包静态文案。
3. 点击「更新到 X」才会开始安装；**不自动安装、不静默更新**。安装前宿主会重新检查目标版本并做 DSH 兼容预检。下载优先匹配安装来源，失败再按 GitHub / npm / OBS 回退，且必须是同一 Stable 版本。某个下载源安装失败且旧版本完好恢复时，会自动改用下一个下载源重试同一版本。HTTP(S) 归档与 OBS 镜像传给 pnpm 时带上包名，避免 pnpm 在更换下载源时重新访问旧地址。
4. 安装中显示进度，可点「取消更新」；失败/取消/超时会恢复旧版本，旧版本在重启前仍由宿主内存持有、可继续运行。
5. 更新成功后显示「重启 DSH 后生效」；重启 DSH 后首次打开会显示一次性「已更新到 X」提示（点「知道了」关闭）。

## 版本与通道规则

- Stable：仅接受 `vX.Y.Z` 稳定标签，拒绝任何 prerelease、拒绝降级/同版本重装。
- Next：接受 `vX.Y.Z-next.YYYYMMDD[.N]` 以及用于晋升的合法稳定标签（例如 `0.2.0-next.20261225 → 0.2.0`），仍拒绝降级/同版本。
- 默认通道：已装版本为 Next prerelease 时默认 Next，否则默认 Stable；用户选择持久化在 `DSH_HOME/werden-updater/state.json`。
- 切回 Stable：只允许当前稳定版或更高的稳定版；当前为 Next 且尚无同核心/更高稳定版时显示「暂无可用稳定版」，不会安装旧稳定版或 prerelease。切换通道会立即重新检查，不沿用旧通道候选；切换本身不安装。
- 旧 `v0.1.0-rN` 标签永远不作为自动更新候选。
- legacy 固定提交源（例如 r5 的 40 位 commit 源）：显示迁移提示与 DSH CLI 命令，不提供普通「更新到 X」按钮；若当前通道存在更高的合法版本标签，需用户点击「迁移到版本标签源 X」并在确认卡片再次确认后，才复用同一锁内事务执行一次重装迁移。迁移成功后来源变为版本 tag，后续进入正常自动更新轨道。

## 点击更新后的事务与失败恢复

实现位于 `packages/core/bridge/src/updater-transaction.ts`，由 `updater.ts` 的 `UpdaterController` 驱动，宿主 API 解析见 `loadUpdaterOperations`：

- 在 `withFileLock(profile/package.json, ..., { waitMs: 120000 })` 内先保存快照（`package.json`、`pnpm-lock.yaml`、已装包 `package.json`、入口哈希、`github-bundle-source.json`（若有）），写事务 journal 到 `DSH_HOME/werden-updater/`（不写 `DSH_HOME/storages`、不改科研数据根）。
- 调用 `runProfilePnpm(context, ['add', spec], { execution:'service', ...profile.packageManager, outputBytes:16384, signal, activateNewBundles:true, idleTimeoutMs:30*60_000, expected:{name,version} })`；**不先卸载旧包、不绕过 pluginManager、不使用 DSH 内置 `updateBundle` 处理 tag 源**。安装 spec 只由宿主构造：GitHub 源使用固定前缀 `github:YangAeronautics/Werden-Science#` + 已严格校验的 tag；本机没有 git，或当前来源本身是归档地址时，改用同一 tag 的归档地址 `https://github.com/YangAeronautics/Werden-Science/archive/refs/tags/<tag>.tar.gz`。npm 源使用 `@werden-science/dsh-science@目标版本`，仅当该 npm 版本 404 时回退到同一版本的官方 GitHub tag。OBS 源使用固定地址 `https://werden-download.obs.cn-east-3.myhuaweicloud.com/werden-science/installer/plugins/<version>/werden-science-bundle-<version>.tgz`，前提是同目录 `plugin-bundle.json` 的包名、版本、文件名与 DSH 范围均有效。客户端不能提交任意 spec。
- 成功后独立核验已装包名/版本、入口文件、bundle patch、receipt（若存在）、profile 依赖以及 `pluginManager.listBundles()` 的 version/source；全部通过才写 completed journal 并返回「重启生效」。
- 失败/取消/超时：持锁恢复快照的 `package.json`、`pnpm-lock.yaml` 与 receipt；如安装目录版本/入口/哈希不一致或缺失，则有界重试删除损坏目录并用旧 spec 重新安装修复（独立 2 分钟超时、`activateNewBundles:false`），再次核验旧版本/入口/来源。旧版本完整且未被破坏时只恢复 manifest，不重装。
- 修复失败：不谎称回滚成功；journal 标记 `repair-failed`、保留快照路径，界面给出安全诊断（错误码、profile 名、当前/目标版本，不暴露原始 pnpm 日志/凭据/本地完整路径）及手动修复命令 `dsh plugin --profile <实际profile> add <旧来源>`。GitHub 安装显示官方 tag spec；npm 安装即使 profile 里是裸版本 `0.2.0`，也改写成 `@werden-science/dsh-science@<旧版本>`，不把裸版本当作 CLI 参数。也可在 DSH Plugins 页面重装。
- 启动恢复：`initialize()` 非阻塞读取未完成 journal；completed 且实际版本等于目标版本时清理 journal 并显示一次性 updated 提示；installing 且新版本完整时收尾为 completed；installing 不完整时尝试从快照恢复旧版本，无法自动修复则标记 `repair-failed` 并提示 CLI/Plugins 修复。
- rc.4 的约 15.1s 文件重链接窗口仍然存在：本实现**不宣称零空窗原子替换**；旧版本进程内继续持有 + profile bundle 不提前卸载 + 快照/锁/回滚/修复是安全边界。

## DSH 版本门槛

- 检查更新时优先读取目标 tag 的 `packages/bundle/science/package.json`（源码树）；若该路径 404（经审计的预构建分发树根只含入口包 `package.json`），回退读取仓库根 `package.json`。两条路径都校验 `name === @werden-science/dsh-science`、`version === tag 版本`、`engines.dsh` 为合法范围、入口（`main`/`exports`）安全相对路径与 `dsh.bundle.patch` 安全相对路径；已存在但字段无效的清单直接拒绝，不静默回退掩盖损坏。
- 当前 DSH 低于目标要求的最低版本时：拒绝安装（`DSH_UPDATE_REQUIRED`），界面明确提示 **「需要先升级 DeepSeek Harness」**，并展示当前 DSH 版本、目标要求范围/最低版本与升级方法。不会添加版本豁免。
- 当前 DSH 高于/不符合目标范围但不属于“落后”时：拒绝安装并提示 DSH 与目标版本不兼容（`DSH_INCOMPATIBLE`），而不是误导用户升级。
- 当前 DSH 在声明范围内但尚未验证（如 `0.3.0` 正式版或后续 0.3.x；`0.3.0-rc.5` 已纳入 v0.2.0 verified）：沿用兼容策略 B，允许安装但显示「当前 DSH 版本尚未经过我们验证」的未验证提示（已验证范围以 `packages/core/contracts/src/dsh-compatibility.ts` 为单一事实源）。
- 当前 DSH 无法确认时保守拒绝（`DSH_VERSION_UNKNOWN`）并请用户确认/升级 DSH 后重试。

### 低于声明下界时的宿主行为（安装说明 / Release Notes 必读）

当当前 DSH **低于本插件版本声明的最低兼容版本**时，DSH 宿主会在加载插件前按 `engines.dsh` 禁用插件，**此时插件界面（包括本更新器）根本无法运行，也就无法在界面中提示“需要先升级 DSH”**。因此：

- 完整安装包 / 安装说明 / Release Notes 必须保证其携带或要求的 DSH 版本满足声明范围；
- 升级到新版插件的用户若当前 DSH 低于新版本要求，应先在 DSH 官方渠道升级 DSH；
- 本条已写入 `scripts/release-changelog.mjs` 生成的 Release Notes 标准说明，固定随每次发布输出。

## 来源识别与网络

- 来源优先级：`pluginManager.listBundles({names:['@werden-science/dsh-science']}).source`，缺失时回退读取 profile `package.json` 的 `dependencies`。
- 官方 GitHub tag 源（`github:YangAeronautics/Werden-Science#v...` 或等价 git URL）可检查更新；npm 注册表安装（`@werden-science/dsh-science`、`@werden-science/dsh-science@X.Y.Z`，以及 DSH 写入 profile 的裸版本如 `0.2.0`）同样可检查更新。点击更新时，GitHub 源继续安装官方 tag spec；npm 源优先安装 `@werden-science/dsh-science@目标版本`。若该版本尚未出现在 npm，则回退到同一版本的官方 GitHub tag，并在进度中写明。官方 GitHub tag 归档地址（Windows 安装包写入的来源）与官方 OBS 插件镜像地址同样按 tag 源处理。40 位 commit/非版本 ref 走 legacy 迁移提示；本地路径/`link:`/`file:`/其他 tarball 不提供应用内更新；其他组织/仓库或无法识别来源不更新；对外显示的来源会去除 URL 用户信息。
- 发现使用公共 GitHub REST API（无用户 token）：8 秒超时、10 分钟缓存/TTL；Stable 先 GitHub `/releases/latest`，若为非法稳定标签（如旧 `v0.1.0-r5`）回退分页 `/releases` 扫描；GitHub 不可用时读取 npm latest 与 OBS `latest.json` 的 `pluginVersion`，取较新者。目标 DSH 范围优先读 GitHub raw，其次 npm，再次 OBS `plugin-bundle.json`。下载前若 GitHub API 受限，改用 raw 清单确认该 tag。Next 仍只分页扫描 GitHub `/releases`。跳过 draft/非法 tag，校验 `html_url` 必须属于 `https://github.com/YangAeronautics/Werden-Science/releases/`；发布说明只按纯文本清洗并限长（保留 semver 范围与命令占位符中的尖括号），不作为指令执行。铃铛 feed 另有约 60 秒缓存；打开铃铛或点刷新会强制重新读取 GitHub 正文，因此事后编辑 Release body 不必发新插件版本。离线展示缓存时必须标明缓存。
- 限流 403/429、网络错误、超时、非 JSON、目标 manifest 缺失/不一致都作为**检查失败**返回，绝不显示“已是最新版本”；自动检查失败只记录检查状态，手动检查失败清除旧候选并显示重试。
- 自动检查在首次打开更新器后延迟 90 秒，此后约每 10 分钟按 TTL 检查；定时器 `unref()` 并由 `ctx.effect` 在卸载时清理。dispose 会中止网络检查、在有界时间内排空正在进行的更新/修复；更新器不阻塞宿主启动。

## 验证状态与未验证项

已自动化覆盖（见 `packages/core/bridge/tests/updater-*.spec.ts` 与 `packages/client/ui-kit/tests/updater-settings-section.spec.ts`）：

- 版本规则/通道资格/legacy `-rN` 拒绝；来源解析（含 npm 裸版本 `0.2.0`）；GitHub Release 发现（Stable fallback、Next 晋升、draft/prerelease/非官方 URL/限流/超时/非 JSON/manifest 不一致）；从已装 `0.2.0` 发现并安装更新的 Stable 候选（GitHub tag 与 npm 两条路径）。
- 兼容预检：verified（含 rc.1–rc.5、`0.4.0-alpha.1`、`0.4.0-alpha.2`、`0.4.0-rc.1`）、declared-unverified（如 `0.3.0` 正式版/后续 0.3.x）、needs-dsh（低于要求，含当前/要求/升级方法）、incompatible（过新）、unknown、invalid-target。
- 事务：成功（锁内、无卸载先删、独立核验）、非零失败/超时/取消/expected/兼容失败回滚、损坏修复、修复失败诚实上报与恢复命令、lock 超时、journal 启动恢复（completed/installing/缺失快照）。
- 控制器/路由/UI 状态机：通道切换与不降级、通道不可用、legacy 迁移（无普通更新按钮、需二次确认）、安装/进度/取消/重启提示/一次性 updated 确认、安全错误诊断、轮询清理与 dispose 清理。

未验证 / NOT_RUN：

- **从已装旧版做 Web 与 Desktop 应用内更新**：这是每次 Stable 的必测项。必须先装旧版，再在出现更新的 Next 或 Stable 后走检查 → 点击更新 → 重启；全新安装通过不能代替本项。公开 `v0.2.0` → `v0.3.0` 已通过。生产更新器只发现公开发布源，没有 API 覆盖；不能为制造该路径而发布公开 Release。
- **OBS 插件镜像**：由 `windows-installer-publish.yml` 的 publish 在写入 `latest.json` 之前上传。首次真实上传前为 `NOT_RUN`。
- **npm 安装的 0.3.0 一键更新**：候选代码与单测已把 registry 安装视为可更新。真实 `@werden-science/dsh-science@0.3.0` 尚未出现在 npm，实装复测为 `EXTERNAL_REQUIRED`。
- **已发布 `v0.2.0` GitHub 源的检查更新（0.3.0 候选发布前）**：在 DSH `0.3.0-rc.5` 上，Web 真实 Edge 与 Desktop 真实应用均装入 `github:YangAeronautics/Werden-Science#v0.2.0`，打开「关于与更新」并点击「检查更新」。两端当前版本为 `0.2.0`，结果为「已是最新版本」，没有提供 `0.3.0`。这只证明旧版检查路径可用，不是 Latest → 0.3.0 更新。
- **已发布 `0.2.0` 更新器对 npm 源的限制**：公开 `0.2.0` 会把 npm 安装标为不可应用内更新。2026-12-29 在 Web 与 Desktop 实机复核：npm `@werden-science/dsh-science@0.2.0` 安装后，界面显示「当前为 npm 注册表安装；npm 发布通道尚未启用，暂不提供应用内更新」。GitHub tag 安装的 `0.2.0` 在 `v0.3.0` 发布后应能走旧更新器；npm 安装的 `0.2.0` 要等用户先升到带本修复的版本后，后续更新才走 npm/GitHub 回退路径。
- 真实网络 GitHub 限流行为未实测。
