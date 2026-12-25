# 插件更新器设计/实施计划（交接研发工程）

> 状态：设计交接文档，**本轮未修改任何业务代码**。
> 目标：参考 DS Bot 的更新机制，为 Werden-Science 的 24 包分发实现 Stable / Next 两通道的插件自更新；在已验证的 DSH 0.3.0-rc.4 上经 `pluginManager` 来源识别与 profile 包事务完成“用户确认后原地升级、下次启动生效”（更早 rc.1–rc.3 需按支持区间实测；rc.5+ 尚未验证）。
> 事实依据：[release-channels-feasibility-2026-12.md](release-channels-feasibility-2026-12.md)、[dsh-host-contract.md](../architecture/dsh-host-contract.md) 的 H76–H78、DS Bot `Fei-Craft/DS-Bot@e818174f` 的 `ds-bot/src/host/update.js` 与 `app/src/updates.mjs`。

## 1. 边界与不做的事

- **本轮只给设计与验收清单**，不新建/修改任何业务包、`engines.dsh`、bundle patch 或前端代码；由研发工程在兼容迁移分支合入后实施。
- 不修改 DSH 内核，不绕过 `pluginManager` / profile 锁；不把用户引向 `--accept-risk` 版本豁免或手工删包。
- **不要用** DSH 内置 `updateBundle` 做自动更新（H77：tag 源被拒绝；HMR 下仍先 remove 再装），**不要**把 `installBundle(spec)` 当原子更新事务（git spec 变化不触发 `already-installed`，实验 1 中激活失败后文件已改写）；不要先卸载旧包（#2574 空窗）。
- 不自动安装、不静默降级、不改写已发布 tag/Release/npm 版本。
- npm 发布尚未启用；更新器先支持 GitHub Release/tag 源，registry 源可预留接口（日后 npm 发布后再启用）。

## 2. 版本、通道与来源模型

### 2.1 版本与 tag

- Stable：`X.Y.Z` ↔ `vX.Y.Z`；Next：`X.Y.Z-next.YYYYMMDD[.N]` ↔ `vX.Y.Z-next.YYYYMMDD[.N]`。
- 更新候选必须满足：
  1. tag 解析为上述合法版本，且与 Release 的 `tag_name` 精确一致（保留 `v`）；
  2. 源码发布 commit 的 `package.json` 版本等于 tag 版本（`runProfilePnpm` 的 `expected` 强制校验同包名/版本/bundle 声明）；
  3. **严格高于**当前已安装版本（用与 `scripts/release-version.mjs` 相同的 SemVer 规则；拒绝 downgrade 与同版本重装）；
  4. 通道规则：
     - Stable：拒绝任何 prerelease（`-next...`）；只接受 `X.Y.Z` 且严格更新；
     - Next：接受严格更新的 prerelease 或同核心稳定版晋升（例如 `0.2.0-next.20261225 → 0.2.0`）；仍拒绝降级与同版本。
- 通道切换：
  - 用户可在设置/About 面板选择 Stable 或 Next；默认：当前安装版本为 prerelease → Next，否则 Stable（参考 DS Bot `defaultUpdateChannel`）。
  - 切回 Stable 时，只能安装“当前稳定版或更高的稳定版”；若当前为 Next 且尚无同核心/更高的稳定版，则显示“暂无可用稳定版”，**不得**安装旧稳定版或 prerelease。
  - 切换通道后重新检查（不沿用旧通道的候选/下载状态）；任何升级都要再次用户确认。
- 旧 `v0.1.0-rN` tag：不作为 Stable/Next 自动更新候选（格式不合规），即使 Release 的 `prerelease=false` 也忽略；历史 Release 保留。

### 2.2 来源识别（兼容 rc.1–rc.4）

1. 首选 `ctx.get('pluginManager')?.listBundles({ names: [PKG.name] })`，读取条目 `source`（DSH 0.3.0-rc.4 实测存在；rc.1–rc.3 是否提供 `source` 尚未验证，H76 已标注）。
2. 若没有 `source`，回退读取 `profileContext.dir/package.json` 的 `dependencies[PKG.name]`（DS Bot `installSpecOf` 的 123–135 行范式）；不要通过猜测/私有字段拼 spec。
3. 解析来源：
   - `github:owner/repo#<ref>`（或等价 git URL）且 `<ref>` 是合法稳定/Next 版本 tag → 可自动更新的 **tag 源**；
   - 40 位 commit hash / 非版本 ref → **legacy 固定提交源**，不自动发现更新，仅提示迁移（见 §5）；
   - 本地路径/`link:`/`file:`/tarball/未知 → 不提供自动更新（只显示“本地/开发安装”）；
   - registry `name@version` → 预留（npm 发布后再启用；来源须为本包名且 version 合法）；
   - 其他组织/仓库 → 不提供更新，防止更新器从非官方 release 安装任意包。
4. 当前安装版本从已安装包 `package.json` / `listBundles().version` 读取，并用 `profileContext.dir/node_modules/<name>/package.json` 校验；当前版本不合法（非 SemVer）时明确报错、不尝试更新。

## 3. 发现机制（GitHub Releases）

- 公共 GitHub REST API，无需用户 token；设置短超时（例如 8s）与缓存/TTL（例如 10 分钟），失败静默记录（不弹错误除非用户手动检查）；处理 403/429 限流与网络错误，不把失败当“已是最新”。
- Stable：
  - 先 `GET /repos/<owner>/<repo>/releases/latest`（`draft=false`、`prerelease=false`，tag 必须匹配严格 `vX.Y.Z`）；若非合法 stable tag（如历史 `v0.1.0-r5`），回退分页扫描 releases 列表，寻找可用的最高合法 stable 候选（跳过 draft/prerelease/legacy tag）。
  - 比较严格更新；同版本/更低不提供更新。
- Next：
  - `GET /repos/<owner>/<repo>/releases?per_page=100`（按需翻页/以最新页为主），跳过 `draft`；接受 `prerelease=true` 且 tag 为 `vX.Y.Z-next...` 的候选，同时纳入合法稳定版候选用于 Next→Stable 晋升；按 SemVer 选最高且严格更新的候选。
  - 不依赖 GitHub `latest` 字段判断 Next。
- 只使用 HTTPS；校验返回的 `html_url` 属于 `https://github.com/<owner>/<repo>/releases/`（DS Bot 485–486 行的防跨仓库跳转做法）；显示 Release notes 前按纯文本/Markdown 清洗，不把远程内容当指令或拼进命令。
- 构造安装 spec 只用固定前缀 `github:YangAeronautics/Werden-Science#` + 已校验的 tag 名；不要拼接来自网络的其他字段。

## 4. UX 与状态机

建议状态：`idle → checking → available → installing → restart-required / updated / failed`，另有 `legacy-fixed-source` 与 `channel-unavailable` 状态。

- 自动检查：宿主启动稳定后延迟（例如 90s；可配置）+ 定时/TTL（10 分钟）；手动“检查更新”立即强制；检查期间显示 loading；发现版本后显示当前版本、可用版本、通道与 Release notes 摘要。
- **安装必须由用户显式确认**（按钮“下载并安装更新”/确认卡片），显示“更新完成后需重启 DSH 生效”；不允许后台自动安装。
- 安装开始时先做兼容预检（候选 manifest 的 `engines.dsh` 是否接受当前宿主版本；`runProfilePnpm` 也会预检）；不兼容时给出明确拒绝原因与迁移/支持信息，不自动开豁免。
- 成功后记录待生效版本与“上次更新 from→to”，提示重启；下次启动后验证实际加载版本并显示一次性“已更新到 X”。
- 失败/取消：显示安全诊断（错误码、profile 名称、当前版本/目标版本，不包含凭据或完整日志路径泄露到界面）；允许重试；保留旧版本可运行。
- legacy 固定提交源：显示迁移提示（见 §5），不显示普通“发现新版本”自动升级按钮，除非用户走迁移流程。
- 通道切换控件放在设置/About 区；显示当前通道、切换后的可用版本；切换本身不安装。

## 5. 原地升级事务（核心）

### 5.1 准备

- 需要 `profileContext.dir`、`installAnchor`、`packageManager`（Desktop 自带 pnpm；Web/CLI 使用 profile 配置的包管理器）。缺少这些能力时返回失败并提示用户在 DSH Plugins 页面或 `dsh plugin --profile <实际profile> add <spec>` 手动更新，**不能**退回先 remove 再装。
- 通过 DSH 模块加载器/相对包解析加载 `@deepseek-ai/dsh-plugin-manager/operations` 的 `runProfilePnpm` 与 `@deepseek-ai/dsh-atomic-write` 的 `withFileLock`（参考 DS Bot `update.js:554-604, 690-695`；本次交接需研发确认在 rc.4 宿主内可靠加载路径；`@deepseek-ai/dsh-plugin-manager` 的 exports 含 `./operations`）。
- 候选对象：`{ name, fromVersion, toVersion, spec:'github:YangAeronautics/Werden-Science#v...', channel }`。

### 5.2 锁内事务

1. 获取 `withFileLock(join(profile.dir, 'package.json'), ..., { waitMs: 120000 })`，并在进程内保证同一时刻只有一个更新事务。
2. 快照（持锁内读取）：`package.json`、`pnpm-lock.yaml`（若存在）的原始文本；已安装包 `node_modules/<name>/package.json`、`github-bundle-source.json`（若存在）、入口文件信息/哈希（至少判断 `lib/index.js` 或包实际入口是否存在）。
3. 写事务 journal（建议放 DSH_HOME 下独立数据目录，不放在 `node_modules`，避免被 pnpm 清理）记录 `{ phase:'installing', fromVersion, toVersion, spec, snapshotPath, startedAt }`；界面显示进度。
4. 调用：
   ```text
   runProfilePnpm(context, ['add', spec], {
     execution: 'service',
     ...(profile.packageManager ?? { command: managerPnpm ?? 'pnpm' }),
     outputBytes: 16384,
     signal: lifetimeSignal,
     activateNewBundles: true,
     idleTimeoutMs: 30 * 60_000,          // 静默超时，避免慢网络误杀
     expected: { name, version: toVersion },
   })
   ```
   - `context`: `{ profile: profile.name, dir: profile.dir, installAnchor, cwd: profile.cwd ?? profile.dir, ...(profile.home ? {home: profile.home} : {}) }`。
   - 不使用 `installBundle`/`updateBundle`；不在调用前 remove 或修改 bundle 列表。
   - 将 pnpm 输出限制在内存/有界日志，不直接暴露原始路径/凭据到界面；`runProfilePnpm` 已负责 profile 锁内的 package.json/lock 恢复与 `expected` 校验。
5. 成功判定：`exitCode === 0 && !timedOut && !signal.aborted`，并独立复核：
   - 已安装 `package.json.version === toVersion` 且 `name` 正确；
   - entry/`lib` 存在，receipt/manifest 完整；
   - `listBundles({names:[name]})` 的 `source` 为新 tag spec、`version` 为候选版本；
   - 才写 `phase:'completed'` journal，返回 `application:'restart-required'`；明确告知新代码在下次 DSH 启动生效。
6. 失败/取消/超时处理（持锁内，不能依赖已中止 signal）：
   - 恢复快照中的 `package.json` 与 `pnpm-lock.yaml`（原子写）；
   - 若此时安装目录版本/入口与快照不一致或文件缺失，删除损坏的安装目录（Windows 文件句柄可能有延迟，做有界重试），用旧 spec/恢复后的 lock 重新安装修复（独立 2 分钟超时、`activateNewBundles:false`），再次校验旧版本/入口/来源；
   - 修复失败：journal 记录诊断，明确告知“包不完整，需在 DSH Plugins 或 CLI 修复”，保留快照路径供排查；不要静默宣称回滚成功；
   - 取消/超时必须在界面上区分，旧版本在重启前仍应由宿主内存持有。

### 5.3 rc.4 的 15.1s 文件重链接窗口

隔离实验（完整 Web profile，r4→r5，50ms 采样；见[发布通道可行性报告](release-channels-feasibility-2026-12.md)）：`node_modules/@werden-science/dsh-science` 顶层目录与 `package.json` 全程存在（未先 remove bundle），但 pnpm 最后重链接阶段约 **15.1s** 内 `lib` 入口与 receipt 暂时缺失，随后才完整出现 r5。因此：

- 把“旧版本进程内继续持有 + profile bundle 未被卸载”和“磁盘文件零空窗”分开表述；**不要宣称零空窗原子替换**。
- 事务必须保留快照、锁、回滚与修复；成功验收必须检查 entry/receipt/version，而不仅是 pnpm exit 0。
- 推荐 journal 落盘在安装目录之外；在宿主启动阶段的更新器初始化中检查未完成事务：
  - 若 phase 为 `installing` 且安装目录不完整/版本不符：尝试在后台（带清晰状态）按快照修复或提示用户运行 CLI 修复；不要让损坏的包静默留在 profile；
  - 若 phase 为 `completed` 且实际加载版本等于 toVersion：标记“updated once”并清理 journal；
  - 若宿主因损坏的包无法加载插件，更新器本身可能无法运行：因此需提供独立恢复入口（文档化的 `dsh plugin --profile <实际profile> add <旧/新 spec>` 或一个随包提供的修复脚本/命令），并在发布/更新文档中写明；验收需覆盖在重链接窗口内强杀进程后下次启动的恢复路径。
- 测试建议：注入延迟/在窗口内杀 pnpm 子进程；验证快照恢复、损坏目录清理、旧版本修复与新版本重试；统计耗时并断言不先删除 profile bundle。

## 6. Legacy 固定提交源迁移

- 检测到 `source` 为 `github:...#<40 位 commit>`（或没有版本 ref）时：
  - 状态显示 `legacy-fixed-source`，说明“当前为固定提交安装，无法自动发现后续版本”；
  - 若当前发布通道上存在更高的合法版本化 tag（例如 `v0.2.0` 或 `v0.2.0-next...`），显示明确的迁移提示与一次迁移按钮；
  - 用户确认后构造 tag spec，复用 §5 的事务完成一次“重装/迁移”；成功后新 source 为 tag，后续进入正常自动更新；不需要卸载 DSH，也不删除用户数据；
  - 如果用户选择暂不迁移，不反复弹窗、不自动执行。不要尝试在无用户确认时用“自动迁移”静默改来源。
- 迁移说明文本与命令面向用户见 [r5-to-tag-install-migration.md](r5-to-tag-install-migration.md)；更新器内的提示应使用当前 profile/Desktop 场景，不写死 `web`。
- 兼容范围：rc.1–rc.3 若没有 `listBundles().source`，回退读取 `profileContext.dir/package.json` 依赖；读取失败时显示不可用，不尝试写 profile 私有结构。

## 7. 与现有系统/异步生命周期的约束

- 更新器作为 Host 侧服务/后台逻辑运行，不阻塞宿主启动；自动检查不阻止进程退出；启动延迟计时器 `unref`。
- 持久化只放 DSH_HOME 的独立数据/日志目录或插件自己的 DSH data 位置；不写入 `$DSH_HOME/storages` 的结构化控制面（H36）；不改用户科研数据。
- 宿主 dispose/退出时：中止网络检查；正在进行的 pnpm 更新按 DS Bot 模式做有界 drain（回滚修复不能被立即取消杀死，也不能无限阻塞退出）；日志脱敏。
- 单实例：profile 锁 + 进程内互斥；不同 profile 互不影响；不要并发执行同一 profile 的更新/CLI 操作。
- 所有定时器/监听器/子进程都通过 `ctx.effect` 登记，卸载时清理，零残留（仓库硬规则）。

## 8. 测试与验收清单（实施时）

单元测试：
- 版本解析/SemVer 比较/通道资格：stable 拒绝 prerelease；Next 接受更晚的 `next.YYYYMMDD[.N]` 与同核心 stable；同版本/更低拒绝；legacy `-rN` 拒绝。
- 来源解析：GitHub tag、40 位 commit、本地路径、registry、非官方仓库、缺失 source（回退 profile 依赖）。
- Release 发现：stable 跳过 draft/prerelease/legacy tag；Next 取最高合法；限流/超时/非 JSON 失败不误报最新。
- 通道切换：Next→Stable 只许同核心/更高稳定版；稳定版不装 Next；切换后重新检查。
- Legacy 迁移状态与文案。
- 事务：mock `runProfilePnpm` 成功/非零/超时/取消/`expected` 失败；快照恢复内容；损坏目录删除与修复调用；journal 状态迁移；修复失败错误路径。
- 状态机/日志脱敏/卸载 disposer 清理。

真实宿主集成（隔离 `DSH_HOME` + 临时 profile，禁止碰用户日常 profile）：
1. rc.4（及当前支持区间内最低 rc.1，若升级器依赖 source 需分别验证）安装 r4 tag/commit → 检查发现 r5 版本化 tag → 用户确认 → 事务 → 不先移除 bundle、旧版本保持加载；采样确认并记录 15.1s 窗口；exit 0、版本/receipt/entry/source 更新；重启后加载新版本并清理“updated”提示。
2. 强制失败注入：在重链接窗口内杀子进程/断网/取消；验证下次启动前的恢复路径与旧/新版本完整性，不出现静默半装。
3. Legacy commit 源 → 提示迁移 → 用户确认迁移到 tag → 后续自动更新可用。
4. Next→Stable 晋升与 Stable→ Next 切换（只提示允许版本，不降级）。
5. Desktop rc.4 真实宿主 + Web profile 各一次；记录 `skipping profile bundle`/`disabling profile plugin` 为 0。
6. 真实 GitHub Release API 的 stable/Next 候选；不发布真实版本（可用只读公开仓库/本地 HTTP fixture 模拟）。

> 实施归属：研发工程。发布/运维侧提供：[release-automation.md](release-automation.md)、[r5-to-tag-install-migration.md](r5-to-tag-install-migration.md)、[release-channels-feasibility-2026-12.md](release-channels-feasibility-2026-12.md) 及 H76–H78 实测边界。
