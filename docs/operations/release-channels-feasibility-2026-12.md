# 发布通道与更新机制可行性核实（2026-12）

> 调研日期：2026-12-25。范围：只读调研 + 隔离 `DSH_HOME`/临时 profile 实验。
> 本轮**没有**发布任何版本、改任何生产配置、改业务代码、创建 workflow 文件，**没有**启动本机日常 Desktop，**没有**写用户日常 `$DSH_HOME`。
> 事实来源：官方 Desktop `0.3.0-rc.2`（本机已安装，`app.asar` 内 DSH `0.3.0-rc.2`）与官方 `0.3.0-rc.4` 安装包（rc.4 payload，内含 `@deepseek-ai/dsh@0.3.0-rc.4`）；参考实现为公开只读仓库 `Fei-Craft/DS-Bot@e818174f`；第三方 `DSH Desktop 0.9.1`（DataElement）仅作对照。

## 结论速览

| # | 核实事项 | 结论 | 状态 |
| --- | --- | --- | --- |
| 1 | 官方 DSH Desktop 自身的更新行为，以及能否固定 DSH 版本 | **自动检查=是；自动下载=否；退出时自动安装=否；受支持的 UI 设置不能关闭自动检查；官方 Desktop 内嵌 DSH runtime，不能在不改 DSH 的前提下固定 DSH 版本。** | **PASS**（代码/配置与 feed 实测；未启动日常 Desktop 做 UI 点击） |
| 2 | `pluginManager.installBundle` / `listBundles().source` 与 rc.4 原地升级 | rc.4 上两者存在且签名明确；DS Bot 式 `withFileLock + runProfilePnpm` 原地升级在我们的 24 包分发上实测成功（exit 0，`listBundles().source` 从 r4 变为 r5）。但 50ms 采样显示最后约 **15.1s** 存在 pnpm 重新链接的**部分文件空窗**（包目录与 `package.json` 仍在），不是严格零空窗的原子替换；且 `installBundle` 对改变 git spec 的更新不会触发 `already-installed` 分支。 | **PASS（有限制）** |
| 3 | 安装源改为版本 tag；tag 不可变；r5 用户是否需重装 | tag 安装（`github:...#v0.1.0-r5`）可行，`listBundles().source` 能识别为 tag；但 DSH **内置** `updateBundle` 明确拒绝 tag 源（`invalid-spec`），必须自研更新器。当前 tags 是 `v0.1.0-rN` 预发布且包版本仍是 `0.1.0`，不符合 DS Bot 的稳定通道/严格语义比较规则；需要改为**包版本与 tag 一致的 SemVer**（如 `v0.2.0`）。仓库当前 rulesets 为空，r3/r4/r5 Release 均为 `immutable=false`，不可变保障**尚未启用**。r5 提交直装用户**需要一次重装**到未来可识别且更高的 tag（DS Bot 既有逻辑需手动；自研兼容 legacy 提交源可做成用户确认后的自动迁移，但本质仍是一次重装）。 | **PASS（tag 安装可行性）**；**FAIL（DSH 内置 updateBundle 不支持 tag）**；**EXTERNAL_REQUIRED（tag/Release 不可变需管理员开启）** |
| 4 | 基于官方 DSH Desktop 的完整安装包怎么预置插件 | 未发现官方支持的预置开关或 profile 预置机制；**不改 DSH** 时能做到的是**链式安装**：验签官方 installer → 安装 → 首次启动官方 Desktop 初始化 `desktop` profile 并退出 → 用 Desktop 自带 CLI `dsh plugin --profile desktop add ...` 安装插件 → 正常启动。第三方 `DSH Desktop` 是自建壳 + 固定旧 DSH `0.1.5-rc.2` + 自带更新源，并**接管了更新**，不是官方预置方案。签名、MIT 许可附带、国内镜像均为前置条件。 | **PASS（调研结论）**；**EXTERNAL_REQUIRED（代码签名、许可、镜像、官方 installer 与用户环境落地）** |
| 5 | 发布自动化草案（Next 每日 / 稳定版一键） | 已依据 DS Bot workflow 写出两份草案：Next 无新提交跳过、预发布且不改 Latest；稳定版 P0 门禁 → 版本号/CHANGELOG → 发布 PR → 合并 → Release 附件全部成功后标 Latest。仅文档，未创建任何 workflow。 | **PASS（文档草案）**；**NOT_RUN（未创建工作流/未执行自动发布）** |

## 当前基线

- 本机官方 Desktop 安装：应用版本 `0.3.0-rc.2`（`app.asar!package.json`），内嵌 `@deepseek-ai/dsh@0.3.0-rc.2`。
- 官方 `stable` 更新源：`https://download.deepseek.com/dsh-desk/feeds/win-x64/stable.yml`，2026-12-25 实测 HTTP 200、547 字节：
  - `version: 0.3.0-rc.5`
  - 安装包 `deepseek-harness-0.3.0-rc.5-win-x64.exe`，`size: 312752944`，`sha512` 有值，`stagingPercentage: 100`，`releaseDate: '2026-12-23T08:50:19.803Z'`。
  - 即：官方 stable 通道已到 rc.5，**高于** r5 已真实验收的 DSH 上限 `0.3.0-rc.4`。
- 仓库当前（只读核对）：没有 `.github/workflows/`，没有 `CHANGELOG.md`，根 `package.json` 版本 `0.1.0`；npm `https://registry.npmjs.org/@werden-science%2fdsh-science` 返回 **404**。
- 仓库发布保护（`gh api repos/YangAeronautics/Werden-Science/rulesets`）：`[]`；GitHub Releases 的 `immutable` 字段：`v0.1.0-r5` / `v0.1.0-r4` / `v0.1.0-r3` 均为 `false`。
- 参考仓：`Fei-Craft/DS-Bot@e818174f`，只读浅克隆；后续行号均指该提交。

---

## 1. DSH Desktop 自身的更新行为

### 结论

| 行为 | 实测/代码结论 | 证据 |
| --- | --- | --- |
| 自动检查 | **是。** 应用启动末尾立即 `automaticCheck()`，`powerMonitor.resume` 也会触发；周期性轮询默认 **10 分钟**一次，带 20% 抖动与失败退避（默认上限 1 小时）。检查只拉 feed 元数据并更新内部状态。 | 官方 Desktop `lib/main.js`：`DesktopUpdateSchedule` 配置默认值 `intervalMs=6e5`、`maxBackoffMs=36e5`、`jitter=0.2`（第 22826–22836 行）；调度器 `setTimeout`/`check`（22838–22911）；`automaticCheck`（26980–26987）；`powerMonitor.on("resume")`（26988）；启动末尾 `automaticCheck()`（27531）。 |
| 自动下载 | **否。** `electron-updater` 的 `autoDownload` 被显式设为 `false`。只有用户触发更新流程后才调用 `downloadUpdate`。 | `DesktopUpdateCoordinator` 构造器：`autoUpdater`（20941）、`this.updater.autoDownload = false`（21022）、`this.updater.autoInstallOnAppQuit = false`（21023）；下载只在 `download()` 里的 `await this.updater.downloadUpdate(...)`（21121–21159）；手动检查路径在提示“New version available”后需点 “Download update”（26888–26901）；界面 IPC `updatesOpen` 与菜单项见 26721–26724、27076–27082。 |
| 退出时自动安装 | **否。** `autoInstallOnAppQuit=false`；`quitAndInstall(true, true)` 只在 `install()` 内，先经过 `beforeRestart` 的确认流程。 | 21023；`install`（21167–21197，`quitAndInstall` 在 21187）；`beforeRestart` 的确认框（26412–26433；有任务时按钮为“Stop tasks and update / Update later”，否则“Install and Restart”，`defaultId: 1`、`cancelId: 1`，即默认“Later”）。 |
| 用户能否关闭 | **不能通过受支持的设置关闭自动检查。** 设置 schema/存储只接受 `channel`（`nightly`/`stable`/`develop`）、`channelUnlocked` 与 `allowTestAuthPopupWindow`，没有“关闭自动更新/检查”开关。用户可以点“Later”/关闭提示来忽略，但不安装；另有强制更新政策机制（`dshMandatoryUpdatePolicy`）可要求“Update to continue”。 | 文档 schema `preferencesSchema` 只有 `allowTestAuthPopupWindow`、`channel`、`channelUnlocked`（7289–7297）；`DesktopUpdateSettings` 默认 `stable` 且只保存 channel/unlocked（7564–7638）；`DSH_DESKTOP_UPDATE_*` 环境变量（间隔、抖动、退避、HTTP 超时、journal 目录）是内部/未文档化测试钩子，不是产品设置；强制政策构造见 27480–27530，文案 `mandatoryTitle/mandatoryDetail` 见 19221–19222。 |
| 能否固定 DSH 版本 | **不能（在不改 DSH/不替换壳的前提下）。** 官方 Desktop 把 DSH runtime 与 shell 一起打包在 `app.asar`/`resources/runtime`；应用版本的更新会整体替换壳与内嵌 DSH。插件/ profile 只能通过 `engines.dsh` 做准入检查，不能选择或锁定宿主版本。 | 已安装 Desktop `app.asar!package.json` 版本 `0.3.0-rc.2`，内嵌 DSH `0.3.0-rc.2`；rc.4 payload 应用与 DSH 均为 `0.3.0-rc.4`。`resources/app-update.yml`：`provider: generic`、`url: https://download.deepseek.com/dsh-desk/feeds/win-x64/`、`channel: stable`、`updaterCacheDirName: '@deepseek-aidsh-desktop-updater'`、`publisherName` 为 DeepSeek 证书主体；`package.json` 固定 `dshDesktopUpdateChannel: "stable"`。`selectUpdateChannel` 设 `allowDowngrade=false`、`allowPrerelease=true`（20849–20853）。 |

### 补充说明

- 当前本机官方 Desktop 是 rc.2，stable feed 已经指向 rc.5。按上述代码，它会在启动后自动检查到 rc.5；用户点更新并确认后，Desktop 会整体升级到 rc.5，内嵌 DSH 也随之离开我们已验收的 `<=0.3.0-rc.4` 区间。**不能靠插件 manifest 或 Desktop 设置把宿主钉在 rc.4。**
- 如果强行删除/改写 `app-update.yml`、阻断更新域名，或用内部环境变量把检查间隔改得极大，都属于修改 DSH/不受支持的做法，且会破坏官方签名/升级一致性；本报告不建议。
- 本项未启动本机日常 Desktop 实际点击更新弹窗；结论由官方发行包内代码、配置与 stable feed 实测共同得出。若要求“UI 弹窗逐字复现”证据，应在隔离的临时 `userData`/`DSH_HOME` 上另做一次受控录屏/截图验收（本轮只读调研没有做）。

---

## 2. DSH 0.3.0-rc.4 的 pluginManager 与原地升级

### API 与签名（rc.4 发行包内源码）

证据包：`@deepseek-ai/dsh-plugin-manager@0.3.0-rc.4`，位于 rc.4 `app.asar!dsh/node_modules/@deepseek-ai/dsh-plugin-manager/`；该包在 npm 分发中同时带有 `src/*.ts`。

| 接口 | 签名/字段 | 证据 |
| --- | --- | --- |
| Cordis 服务 | `declare module '@deepseek-ai/cordis' { interface Context { pluginManager: PluginManager } }`；`class PluginManager extends TypertRemoteService`，`static inject = ['loader', 'profileContext']`；构造器 `super(ctx, 'pluginManager')`。 | `src/index.ts:320-329, 328, 380-381` |
| `listBundles` | `@Remote listBundles(options?: ListBundlesOptions): Promise<BundleInfo[]>`；`ListBundlesOptions = { names?: readonly string[] }`。 | `src/index.ts:525-529`；`src/types.ts:227-233` |
| `BundleInfo.source` | `source?: string`，仅当 profile 依赖且非安装自带包（`owned = installed && !shipped`）时返回，值由 `dependencySpec(...)` 从 `package.json` 记录的依赖生成（去掉 http(s) 用户信息、相对路径转绝对等）。 | `src/types.ts:75-121`（`source` 在 97-101）；`src/index.ts:600-604`；`src/install-spec.ts:135-158` |
| `BundleInfo.update` | 仅当 `updateRefusal` 识别为 registry 源或 **完整 40 位 commit 固定**的 Git 源时为 `'registry' | 'git'`，否则缺省。 | `src/index.ts:190-208, 531-537`；`src/types.ts:108-114` |
| `installBundle` | `@Remote installBundle(spec: string, options?: InstallBundleOptions): Promise<ChangeResult>`；`ChangeResult.application` 为 `applied | restart-required | overridden | failed | cancelled`，含 `stage/target/error/packageResult/version` 等。 | `src/index.ts:1033-1048`；`src/types.ts:173-224` |
| `updateBundle` | `@Remote updateBundle(name: string, version: string, options?: UpdateBundleOptions): Promise<PluginUpdateResult>`；不支持 tag 源；HMR 下先 `removeBundle` 再安装。 | `src/index.ts:791-816, 843-878, 888-897`；`src/types.ts:339-370` |
| 包导出 | `exports` 包含 `.`、`./operations`、`./tools`、`./types`、`./src/*` 等；`runProfilePnpm` 从 `operations` 导出；`@deepseek-ai/dsh-atomic-write` 提供 `withFileLock`。 | rc.4 包 `package.json`；`src/operations.ts:289-309`；DS Bot `ds-bot/src/host/update.js:24-25` |

### `installBundle` 与 `already-installed` 的细节

- 源码注释与实现（`src/index.ts:1033-1046, 1059-1064`）：在 HMR 存在且“已安装”时抛 `ManagementFailure('already-installed')`；但这里的“已安装”由 `specPackageName(spec, before, profile.dir)` 判断（`src/index.ts:268-275`）：
  - registry spec 直接返回 `parsed.name`，因此 `name@newVersion` 会命中 `already-installed`；
  - path spec 读目录 `package.json` 的 name；
  - git spec 需要与 profile 的 `dependencies` 中保存的 spec **字符串相等**（或 SSH/等价格式）才返回包名。
- 因此当已装包是 `github:...#e9d756c0…`，而更新 spec 是 `github:...#def56ed3…`（commit 变化）或 tag 变化时，`specPackageName` 找不到同名项，`already-installed` **不会触发**，`installBundle` 会直接执行 `pnpm add`。这是隔离实验 1 中实际观察到的行为（见下）。

### 隔离实验 1（探索性，profile 不完整；不作为最终结论）

- 环境：隔离 `DSH_HOME` 下只有 `@deepseek-ai/dsh-base` bundle 的临时 profile；用 rc.4 的真实 `runProfile` 启动（`hmr=true`，`pluginManager` 与 `installBundle`/`listBundles` 均为 function）。
- `pluginManager.installBundle(r4Spec)` 耗时 196,257ms；包与 profile 依赖确实落盘为 r4，但返回 `application:"failed"`、`error.code:"operation-error"`，诊断显示 25 个条目 pending（缺 `sessionController`/`workspaceRegistry`/`webServer` 等服务，因为只装了 base）。
- 随后 `pluginManager.installBundle(r5Spec)` **没有**返回 `already-installed`；它执行了 `pnpm add`，把 profile 依赖与安装包改成 r5，随后同样在激活阶段因缺服务失败（`application:"failed"`, `operation-error`）。
- 结论：这是 profile 不完整导致的“装上了但激活失败”，同时揭示 `installBundle` 不是“激活失败就完整回滚”的原子 API（本次失败后依赖与文件保留为 r5），因此**不能**单凭 `installBundle` 作为升级/回滚事务；最终结论改用完整 Web profile + DS Bot 式 profile package 事务重新实验。

### 隔离实验 2（有效：完整 Web profile，仅走 DS Bot 原地升级路径）

设置：

- 在**隔离** `DSH_HOME` 下，用 rc.4 Desktop 自带 CLI 的 `--from-default-profile web` 初始化临时 profile（默认 web 模板：`@deepseek-ai/dsh-base` + `@deepseek-ai/dsh-web-app`），再用 CLI `plugin --profile <临时profile> add` 安装 r4 分发包（`github:YangAeronautics/Werden-Science#e9d756c0…`）。CLI 安装包 0.1.0，`engines.dsh: ">=0.3.0-rc.2 <=0.3.0-rc.4"`，receipt `source.commit=0fb71949…`。
- 以隔离 Electron Node 模式调用 rc.4 的 `runProfile`（`--no-open --host 127.0.0.1 --port 0`），`profileContext.packageManager` 使用 Desktop 自带 pnpm。启动 5,866ms，`hmr=true`，`sessionController`/`webServer` 等服务存在。
- 升级前调用 `pluginManager.listBundles({names:['@werden-science/dsh-science']})`；然后**不调用** `installBundle`，直接执行 DS Bot 同款事务：`withFileLock(profile/package.json, () => runProfilePnpm(context, ['add', r5Spec], runOptions), {waitMs:120000})`，其中 `runOptions` 含 `execution:'service'`、Desktop pnpm、`activateNewBundles:true`、`idleTimeoutMs: 30min`、`expected:{name:'@werden-science/dsh-science', version:'0.1.0'}`。期间每 50ms 采样安装目录的 `package.json`、`github-bundle-source.json` 与入口文件。
- r5 分发包：`github:YangAeronautics/Werden-Science#def56ed3…`；包版本同为 `0.1.0`；`engines.dsh: ">=0.3.0-rc.1 <=0.3.0-rc.4"`；receipt `source.commit=f9500e48…`。

实测结果（原始 JSON 暂存本机临时目录，关键字段如下）：

```json
{
  "bootMs": 5866,
  "hmrPresent": true,
  "before": [{
    "name": "@werden-science/dsh-science",
    "version": "0.1.0",
    "source": "github:YangAeronautics/Werden-Science#e9d756c0db5531ca365e4c977d3407adb6a6c99d",
    "update": "git"
  }],
  "installedBefore": {
    "version": "0.1.0",
    "enginesDsh": ">=0.3.0-rc.2 <=0.3.0-rc.4",
    "sourceCommit": "0fb71949d08d887852484e9f20320d9470e90ae8",
    "libEntryPresent": true
  },
  "inPlaceUpgrade": {
    "elapsedMs": 147958,
    "error": null,
    "result": {
      "exitCode": 0,
      "timedOut": false,
      "truncated": false,
      "outputTail": "... Packages: +1 ... Done in 2m 26.7s using pnpm v11.28.5"
    },
    "monitor": {
      "intervalMs": 50,
      "missingObserved": false,
      "transitions": [
        { "tMs": 477, "exists": true, "version": "0.1.0", "enginesDsh": ">=0.3.0-rc.2 <=0.3.0-rc.4", "sourceCommit": "0fb71949d08d887852484e9f20320d9470e90ae8", "libEntryPresent": true },
        { "tMs": 131915, "exists": true, "version": "0.1.0", "enginesDsh": ">=0.3.0-rc.2 <=0.3.0-rc.4", "sourceCommit": null, "libEntryPresent": false },
        { "tMs": 147049, "exists": true, "version": "0.1.0", "enginesDsh": ">=0.3.0-rc.1 <=0.3.0-rc.4", "sourceCommit": "f9500e48c7f570dc15eee1ee7dc19e5a500895d0", "libEntryPresent": true }
      ]
    }
  },
  "installedAfter": {
    "version": "0.1.0",
    "enginesDsh": ">=0.3.0-rc.1 <=0.3.0-rc.4",
    "sourceCommit": "f9500e48c7f570dc15eee1ee7dc19e5a500895d0",
    "libEntryPresent": true
  },
  "after": [{
    "name": "@werden-science/dsh-science",
    "version": "0.1.0",
    "source": "github:YangAeronautics/Werden-Science#def56ed3a5586e0cc363acd0f506e41ed30524ae",
    "update": "git"
  }],
  "profilePackageAfter": {
    "dependency": "github:YangAeronautics/Werden-Science#def56ed3a5586e0cc363acd0f506e41ed30524ae",
    "bundles": ["@deepseek-ai/dsh-base", "@deepseek-ai/dsh-web-app", "@werden-science/dsh-science"]
  }
}
```

结论：

1. **可用。** rc.4 的 `pluginManager` 服务、`listBundles().source`、`installBundle` 均存在；完整 Web profile 上，DS Bot 式 `withFileLock + runProfilePnpm` 能完成我们的 24 包分发的原地升级：exit 0，profile 依赖从 r4 spec 变为 r5 spec，`listBundles().source` 同步更新，`update` 仍为 `'git'`，安装版本控制范围按新包更新。
2. **没有“先卸载/先从 bundle 列表移除”的步骤。** 事务期间一直保留 `@werden-science/dsh-science` 这个 profile bundle；宿主进程内旧版本代码继续持有；升级完成只标记下次 DSH 启动加载新版本（DS Bot 的对应注释与 `restart-required` 结论一致，见 `update.js:548-553, 682-695, 729-731`）。
3. **但“旧版本全程在磁盘上完整存在”不成立。** 采样显示 t≈131,915ms 到 t≈147,049ms 的约 **15.1s** 内，顶层包目录与 `package.json` 仍存在（`missingObserved:false`），但 `libEntryPresent=false`、`github-bundle-source.json` 缺失，随后才完整出现 r5；这是 pnpm 完成硬链接/重命名阶段的文件系统窗口。**因此不能宣称零空窗原子替换**；若进程在这段时间崩溃/被启动，仍需要 DS Bot 式快照、锁内恢复与 node_modules 修复（`update.js:605-661`）。生产更新器应保留这些回滚/修复逻辑，并在真实升级中记录该窗口。
4. **不要把 `installBundle` 当成更新事务。** 对 git/tag spec 变化它的 `already-installed` 检查不会命中；本次实验 1 中它直接把包改写为新版本后才在激活阶段失败，未回到旧版本。用 `updateBundle` 也不行：在 HMR 下它显式 `removeBundle` 后再装（`src/index.ts:843-878`），正是 DS Bot 要规避的 #2574 先删后装空窗。

**本项判定：PASS（有限制）**——API 存在且签名明确；原地升级路径在 rc.4 + 完整 Web profile 上实测成功；但存在约 15.1s 的文件系统重链接窗口，且 `installBundle` 的 git-spec 行为不能替代事务。

---

## 3. 安装源改为版本 tag

### 3.1 tag 安装在 rc.4 上可行，但 DSH 内置更新不支持

隔离 Web profile 实测（在上一步升级后，用 rc.4 CLI 将插件依赖改为 `github:YangAeronautics/Werden-Science#v0.1.0-r5`，重新以 rc.4 `runProfile` 启动并调用 `pluginManager`）：

```json
{
  "bundles": [{
    "name": "@werden-science/dsh-science",
    "version": "0.1.0",
    "availability": "profile",
    "installed": true,
    "enabled": true,
    "source": "github:YangAeronautics/Werden-Science#v0.1.0-r5"
  }],
  "updateBundle": {
    "from": "",
    "to": "0.1.1",
    "step": "check",
    "result": {
      "changed": false,
      "application": "failed",
      "error": {
        "code": "invalid-spec",
        "diagnostic": "@werden-science/dsh-science is installed neither from a registry under its own name nor from a Git commit"
      }
    }
  },
  "bundlesAfter": [{
    "name": "@werden-science/dsh-science",
    "version": "0.1.0",
    "availability": "profile",
    "installed": true,
    "enabled": true,
    "source": "github:YangAeronautics/Werden-Science#v0.1.0-r5"
  }],
  "profileDependency": "github:YangAeronautics/Werden-Science#v0.1.0-r5",
  "ok": true
}
```

对应源码依据：

- `listBundles().update` 由 `updateRefusal` 计算；只有 `pinnedGitOrigin(source)` 成功（`src/install-spec.ts:96-128`：fragment 必须恰是一个 40 位 hex commit，可再带至多一个 `path:`），或 registry 源，才给出 `update:'git'|'registry'`。tag 源不是完整 commit，因此 `update` 缺省。
- `updateBundle` 首先 `updateRefusal(...)`，若为字符串则返回 `invalid-spec`，`changed:false`，不会删除/安装（`src/index.ts:802-808, 888-897`）。
- 结论：**tag 可作为安装源（pnpm 可装、`source` 可读、GitHub tag 可识别）但 DSH 0.3.0-rc.4 内置 `updateBundle` 不能对 tag 源执行自动更新**；要像 DS Bot 那样自动更新，必须由插件自己实现更新逻辑，再走 profile 包事务（如实验 2 的 `withFileLock + runProfilePnpm`）。

### 3.2 DS Bot 的插件更新判定（可借鉴设计，不可直接当库）

只读参考 `ds-bot/src/host/update.js`：

- `sourceOf(spec)`：解析 `github:owner/repo#fragment`；仅当 `cleanVersion(ref)` 成功（`VERSION = /^v?(\d+\.\d+\.\d+(?:-[\w.]+)?)(?:\+[\w.]+)?$/`，26–29 行）时才记录 `ref`；**40 位 commit 不是合法版本号，因此不会记录 `ref`**（81–99 行）。`newestFromGitHub(source)` 首先要求 `source.ref`，否则返回 `null`（442–443 行）。
- 稳定通道（stable）：调用 GitHub `/releases/latest`，取 `tag_name` 构造 `github:...#<tag_name>`（480–488 行）；`isEligiblePluginUpdate` 拒绝任何带 prerelease 后缀的候选，也拒绝降级/同版本（44–73 行）。`newestFromRegistry` 稳定通道只查 `latest` dist-tag（419–440 行）。
- alpha/预览通道：列出 releases（`per_page=100`，跳过 draft，接受 prerelease），在满足 `isEligiblePluginUpdate`（严格更新、允许 prerelease）的候选里取最高版本（444–478 行）。
- 安装侧：`installSpecOf(ctx)` 优先读 `pluginManager.listBundles()` 的 `own.source`，旧 DSH 没有 `source` 时回退读 profile `package.json` 依赖（123–135 行）；先尝试 `installBundle(chosen.spec)`，仅在错误码为 `already-installed` 时走 `upgradeInPlace`（734–755 行）；原地事务使用 `withFileLock` + `runProfilePnpm`，带快照/回滚/修复（548–731 行）。
- 对本仓的启示：可以直接借鉴其**通道语义、来源识别、快照/锁/回滚事务、错误边界**，但需要自己实现（不能依赖 DS Bot 的私有插件运行时），并针对 §2 的 `installBundle` 细节不要盲抄“先 `installBundle` 再 fallback”的条件。

### 3.3 与当前版本/tag 方案的冲突

当前 24 个包版本全部是 `0.1.0`；已发布 tag 是 `v0.1.0-r3`、`v0.1.0-r4`、`v0.1.0-r5`（附注标签；`v0.1.0-r5` 指向分发提交 `def56ed3…`）。在 DS Bot 的版本规则下：

- `v0.1.0-r5` 的 `cleanVersion` 为 `0.1.0-r5`，带有 prerelease；稳定通道 `isEligiblePluginUpdate('0.1.0-r5', '0.1.0', 'stable')` 直接返回 `false`。
- 即使走 alpha 通道，`0.1.0-r5` 与已装版本 `0.1.0` 比也不是严格更新（`0.1.0-r5 < 0.1.0`，`newer` 44–57 行），仍会被拒绝。
- 因此**当前 `v0.1.0-rN` 标签方案不能作为 tag 自动更新的正式轨道**。如果决定采用 tag 自动更新，应让包版本与 tag 版本一致并严格递增：
  - 稳定版：24 包版本与根版本同步为 `X.Y.Z`，tag 为 `vX.Y.Z`；
  - Next 预览版：24 包版本与根版本同步为 `X.Y.Z-next.N`，tag 为 `vX.Y.Z-next.N`（例如 `0.2.0-next.1` / `v0.2.0-next.1`）；
  - 每次发布必须更新 24 个 `package.json`（锁步版本）并重新打包；tag 名解析出的版本必须等于 manifest 版本，否则 `expected` 校验/后续比较会出错。
- 如果不改现有 `rN` 命名，则只能自研“按 tag 序号而不是 SemVer”的比较逻辑；这会与 DS Bot、npm dist-tag、SemVer 生态都不兼容，**不建议**。

### 3.4 tag/Release 不可变保障

当前仓库状态（只读核对）：

- `gh api repos/YangAeronautics/Werden-Science/rulesets` → `[]`（没有 ruleset）。
- `gh api repos/YangAeronautics/Werden-Science/releases` → `v0.1.0-r3`、`v0.1.0-r4`、`v0.1.0-r5` 的 `immutable` 都是 `false`。
- 远端 tags 为附注标签（`v0.1.0-r3` tag 对象 `490ac927…` → commit `38ef3152…`；r4 `d885480f…` → `e9d756c0…`；r5 `8f3836e9…` → `def56ed3…`），目前没有 tag 保护规则，管理员/有写权限者理论上可移动或删除。

建议（需要仓库管理员操作，不在本轮执行）：

1. **Tag ruleset**：新建 tag ruleset，目标 `refs/tags/v*`，启用“Restrict creations / Restrict updates / Restrict deletions”（至少阻止更新与删除；创建可限制到发布自动化/管理员并设置 bypass）。GitHub 文档：[Available rules for rulesets](https://docs.github.com/en/enterprise-cloud@latest/repositories/configuring-branches-and-merges-in-your-repository/managing-rulesets/available-rules-for-rulesets)。这样即使版本 tag 被误推/误删也能阻断；再配合规则 `Require signed commits`/签名 tag 校验（可选）提高来源可信度。
2. **Immutable Releases**：在仓库/组织设置启用 “Enable release immutability”（GitHub 文档：[Immutable releases](https://docs.github.com/en/code-security/concepts/supply-chain-security/immutable-releases)；[Changelog: GA](https://github.blog/changelog/2025-10-28-immutable-releases-are-now-generally-available/)）。启用后：
   - 发布（publish）后的 Release 资产不可增删改，关联 Git tag 不可移动/删除（删除 Release 后才可删 tag，且不允许复用同名 tag）；
   - 推荐流程是**先建 draft → 上传全部资产 → 再 publish**（发布前完成附件；发布后仍可改标题/正文/prerelease/Latest 标记，但资产和 tag 锁定）；
   - 当前 r3/r4/r5 都是先创建 Release 再上传资产且 `immutable=false`；**启用前必须先把发布流程改为 draft 阶段上传全部附件（含 mapping）+ 校验，再 publish**，否则启用后无法补传/修改。
3. **发布证据**：保留 tag→commit、Release id/URL/publishedAt、附件 SHA-256、`release-source-mapping.json`、CI run 记录与审计摘要；若启用不可变 Release，可利用 GitHub 自动生成的 release attestation 进一步校验。
4. 以上都是**仓库管理员权限**动作，且不修改既有 tag 指向/既有 Release 内容；本轮只读核实，未执行。

### 3.5 r5 用户是否需要手动重装一次

**需要。** 当前 r5 的安装来源是 `github:...#def56ed3a5586e0cc363acd0f506e41ed30524ae`（40 位提交）：

- 在 DS Bot 式逻辑下 `sourceOf` 不会把 40 位 commit 记为可更新 `ref`，`newestFromGitHub` 返回 `null` → 不会发现任何新版本。
- 即使把当前 tag `v0.1.0-r5` 重新装入，按 §3.3 它在 stable/alpha 下都不是可更新的更高版本（且是 prerelease，stable 拒绝）。
- 因此按 DS Bot 现有逻辑，已装 r5 的提交版本用户**需要手动重装一次**到“版本号已提升、tag 为合法 SemVer 的首次版本”（例如下一次发布 `v0.2.0` 时执行一次 `dsh plugin --profile <实际profile> add github:YangAeronautics/Werden-Science#v0.2.0`；Desktop 则经 Plugins/pluginManager 安装同一 spec），之后才能进入“自动发现后续 tag”的轨道。
- 如果自研更新器主动兼容“无 ref 的 40 位 commit 源”，可以在用户确认后由更新器执行这一次迁移重装（本质上仍是一次重新安装，但不必要求用户手敲命令）；若沿用 DS Bot 的 `sourceOf/newestFromGitHub` 原逻辑，则必须手动重装。无论哪种实现，都需要先有下一个更高、可识别的 SemVer tag，并且升级完成后才能自动发现后续版本。
- 更友好的迁移方案：在插件内更新器检测 `source` 为“无 ref 的 git commit”时，不静默失败，而是显式提示用户“当前为固定提交安装，升级到版本 tag 轨道需要手动重装一次”，并给出对应 surfaces 的精确命令；但这只是 UX 补充，不能自动替用户改安装源。
- 我们的 package 版本当前仍是 `0.1.0`，而要触发自动更新还需要“下一个更高版本 tag + 24 包版本号同步提升”；这是 §5 发布自动化的版本策略前置项。

**本项判定：PASS（tag 安装技术可行，实测）/ FAIL（DSH 内置 `updateBundle` 不能更新 tag 源）/ EXTERNAL_REQUIRED（ruleset 与 immutable release 未启用，需管理员）/ PASS（r5 提交直装用户需要一次重装才能进入自动更新轨道；DS Bot 既有逻辑为手动，已据源码确认；自研兼容 legacy 可做成用户确认后的自动迁移）。**

---

## 4. 完整安装包：基于官方 DSH Desktop 不改 DSH 的预置方式

### 4.1 官方 Desktop 的 profile 机制与 CLI 限制

- 官方 Desktop 主进程在启动时调用 `createPluginProfile` / `initProfile`：创建 `$DSH_HOME/profiles/desktop/package.json`，默认 bundles 为 `WEB_PROFILE.bundles + ['@deepseek-ai/dsh-desktop-host']`（已安装 `app.asar!lib/main.js:16043-16044, 16083-16089, 16128-16139`）；已有 profile 时保留其依赖与 bundle，只补 `desktop-host`（16130-16138）。随后由 `dsh-desktop-host` 用 `runProfile` 加载该 profile（`app.asar!dsh/node_modules/@deepseek-ai/dsh-desktop-host/lib/index.js:709-745`）。说明 profile 是 Desktop 运行期创建的用户数据，预置插件必须进入这个 profile 依赖列表。
- 官方 Desktop 自带 CLI `resources/runtime/cli/bin/dsh.cmd` → `app.asar/dsh/node_modules/@deepseek-ai/dsh-desktop-host/lib/cli.js`，它调用 `runCli({ manageDesktopProfile: true, packageManager: {...Desktop pnpm...} })`（`cli.js:57-69`），因此允许管理保留的 `desktop` profile。
- 但在 `desktop` profile 未初始化前，rc.4 CLI 会明确拒绝：
  - 源码 `dsh/node_modules/@deepseek-ai/dsh/lib/plugin-Faq1Np55.js:11-13, 64-70, 91-94`：`requireDesktopProfile(dir)` 检查 `profile/package.json` 是否存在，否则报错并要求先启动 Desktop 一次并完全退出。
  - 实测（隔离空 `DSH_HOME`）：`resources/runtime/cli/bin/dsh.cmd plugin --profile desktop add github:YangAeronautics/Werden-Science#v0.1.0-r5` 输出 `dsh: Error: Open DeepSeek Harness Desktop once to initialize its profile, then fully quit it before running dsh plugin --profile desktop.`，`exit=1`，且没有创建 `profiles/desktop` 目录。
- 官方 Desktop 主进程/profile 初始化代码与公开 CLI 中**没有**发现“预装第三方插件”的开关、目录扫描或 post-install hook；`createPluginProfile` 只写入内置 bundle 名单，不处理第三方分布包。官方也没有“在安装器中附加 profile 依赖”的公开 API。官方 installer 的 NSIS 脚本本次未做完整逆向（其静默开关等另需实施前测试）。

### 4.2 不改 DSH 的可行方案：链式安装 + 首次启动引导 + Desktop CLI

在不分叉、不修改官方安装包/`app.asar`、不替换壳的前提下，可落地的流程只能是**包装器/引导器**：

1. **校验官方安装包**：从官方 stable feed 获取当前 `stable.yml`，校验 HTTPS 来源、文件大小、SHA-512，以及 Authenticode 签名主体（我们桌面验收自动化曾按此口径校验：`Get-AuthenticodeSignature` 状态有效 + 签名主体匹配 + 版本号匹配）。绝不修改或重打包官方安装包。
2. **链式安装官方 Desktop**：由我们的安装器调用/引导用户运行官方 installer；静默参数和多用户/自定义安装目录行为需在实施前单独实测（本轮未验证官方 installer 的静默开关，不在此假定）。
3. **首次启动官方 Desktop 并退出**：由官方应用自己初始化 `$DSH_HOME/profiles/desktop`（写入 `desktop` profile 与内置 bundle）；若用户自定义了 `DSH_HOME`，安装器必须读取同一个环境变量/用户配置，不能硬编码默认目录。此步涉及 GUI 首次启动/欢迎页，可能需要用户确认或由包装器启动后等待初始化完成并关闭；必须尊重用户数据与已有 profile。
4. **通过 Desktop 自带 CLI 安装我们的插件**：完全退出 Desktop 后，使用安装目录内的 `resources/runtime/cli/bin/dsh.cmd` 执行：
   ```powershell
   dsh plugin --profile desktop add github:YangAeronautics/Werden-Science#v<version>
   ```
   其中 `<DSH_HOME>` 与上一步一致，pnpm 由 Desktop 自带。该 CLI 用 `withFileLock` 串行化 profile 写操作（`plugin-Faq1Np55.js:91-94`）；`requireDesktopProfile` 此时通过。若插件已安装，需要像 §2 那样用原地升级（或先让用户在 Plugins 页更新），不要先 remove 造成空窗。
   > 本仓既有桌面验收自动化已经真实走通同一链路：`deliverables/compat-capabilities-1222/rc-pilot/desktop-acceptance-automation/ci/scripts/ci/desktop-acceptance/run-desktop-acceptance.ps1:657-747` —— 启动官方 Desktop 初始化隔离 `desktop` profile → 停止进程 → 用官方 CLI `plugin --profile desktop add <spec>` 安装插件。它证明链式机制在测试中可行，但不等于官方 installer/面向最终用户的受支持预置 API。
5. **再次启动 Desktop**：加载刚安装的插件；之后插件自身更新可通过 §2/§3 的方案，Desktop 更新仍由官方更新器独立进行。
6. **卸载/升级/回滚**：包装器安装器应保留官方卸载入口与用户数据；插件升级需兼容 DSH 范围检查；若官方 Desktop 升级后 DSH 版本超出插件 `engines.dsh` 区间，必须提前验证或在安装器/文档中明确告警，而不是改宿主来迁就插件。

局限：

- 这不是官方支持的“一键预置”契约，属于基于公开 CLI/profile 行为的**编排**；DSH 升级可能改 profile 格式或 CLI 行为，包装器需持续维护并做回归。
- 它必然写用户 `$DSH_HOME/profiles/desktop`（需要用户对安装器授权/或由用户手动执行 CLI），无法做到“只读/不改用户环境”。
- 首次启动 GUI 是初始化 `desktop` profile 的前置步骤；没有发现官方 headless “只初始化 profile”开关。通过手工伪造 `desktop/package.json` 再运行 CLI 属于绕过 `requireDesktopProfile` 的未公开行为，不建议作为产品方案。
- 不改 DSH 就不能固定内嵌 DSH 版本（§1）；若要求“安装包锁定在 rc.4”，只能选择不分叉官方 Desktop 的独立运行时（自行分发/集成 `@deepseek-ai/dsh` 的 Web/CLI 或另一套壳），这已超出“官方 DSH Desktop 完整包”的范围，需要用户明确选择。

### 4.3 第三方 `DSH Desktop 0.9.1`（DataElement）的对照

本机安装的第三方 `DSH Desktop`（DataElement `dsh-desktop@0.9.1`）是第三方整合版，不是官方 DSH Desktop：

- `resources/app/package.json`：`name: dsh-desktop`、`version: 0.9.1`、`author: DataElement`、`license: MIT`，依赖 `@deepseek-ai/dsh: 0.1.5-rc.2`（旧的固定 DSH）及自有的 `dsh-desktop-client-ui`、`dsh-desktop-market-installer`、`dsh-desktop-hmr-fallback`、`dsh-desktop-preset-transfer`、`dsh-ppt*` 等本地包。
- 更新：`resources/app-update.yml` 指向 `https://dshdesktop.com/updates/latest/`（`provider: generic`，`updaterCacheDirName: dsh-desktop-updater`）；`out/main/index.js` 自己 import `electron-updater`（27 行），`startUpdateManager` 用启动延迟 + `setInterval` + `powerMonitor.resume` 自动检查（17725–17742），`checkForUpdates` 先走自己的 `checkDesktopUpdate` 政策再 `setFeedURL`（17744–17786），`autoDownload = false`（17857）、`autoInstallOnAppQuit = AUTO_INSTALL_ON_APP_QUIT`（17859）、`allowPrerelease = false`（17860），并支持 `updates:skip` 跳过版本（17699、17707–17724）与 `updates:install-version` 指定/降级版本（17800–17833）。**它完全接管了更新，不是官方 DSH Desktop 的更新器。**
- 预置插件方式：它用自建壳启动 bundled DSH，并通过 `--patch` 追加自己的补丁文件（`out/main/index.js:2613-2617, 2763-2785`）：默认 `resources/dsh-desktop.patch.yml`，profile 声明 `dshmarket` 时再加 `resources/dsh-desktop-market.patch.yml`（`profileBootsMarket` 检查 `dsh.profile.bundles` 含 `dshmarket`，2682–2683），安全模式用 `resources/dsh-desktop-safe.patch.yml` 并限制 bundles（2423–2456）。`dsh-desktop.patch.yml` 插入 log bridge、desktop-client-ui、market-installer、ppt-composer、hmr-fallback、preset-transfer；market patch 给 `dsh-market` 注入 `{profile: web, allowRestart: false}`；另有 `resources/harness-node-entry.mjs` 负责在 Electron 中调用 DSH 入口（`harness-node-entry.mjs:15-17, 79-101`）。
- 结论：它是**自维护的壳 + 固定旧版 DSH + 自有更新源 + patch 注入**的完整整合版，不是“不改 DSH 的官方预置方案”。可借鉴的是它用 `--patch` 注入自有 UI 扩展的做法；不能把它的更新源/壳当作官方 Desktop 的解决方案，也不能据此宣称官方支持预置插件。

### 4.4 前置条件清单

1. **代码签名与来源信任**：官方安装包与 Desktop 二进制由 DeepSeek 的 Authenticode 证书签名；我们的包装器/安装器/脚本需要自己的代码签名证书（建议 EV/带时间戳）与密钥管理、构建可复现、签名后校验；否则 SmartScreen 信誉与系统信任不足。绝不复用/篡改官方签名文件。插件包（tarball/zip）也应有 SHA-256 清单与签名/来源证明。
2. **DSH MIT 许可证与品牌**：官方 Desktop/DSH 包 manifest 为 MIT（`@deepseek-ai/dsh@0.3.0-rc.4` 与 Desktop package `license: MIT`）。再分发官方安装包时须附带其 LICENSE 与版权 notice，保留 MIT 条款；我们的包装器许可证要兼容；不得暗示 DeepSeek 官方背书或使用其名称/标识误导用户；若整合方式涉及商标使用需法务审核。插件本身也有自己的 LICENSE/NOTICE 要一并携带。
3. **国内下载镜像**：官方安装包约 313MB（rc.5 feed），插件分发包约 300MB 级；GitHub/npm 访问不稳定时需国内 CDN/对象存储。要求：HTTPS、固定内容哈希（按 SHA-512/SHA-256 校验）、支持断点续传/分片、镜像同步任务校验与上游 feed/文件一致、缓存和回源策略、发布不可变路径（版本化 URL）、访问日志与限额；自建/租用中国大陆 CDN 需按服务商与法务要求完成备案等合规手续（需法务确认，不在本报告自行判断具体资质）。镜像元数据也应带签名/哈希清单，避免镜像被替换。
4. **与官方 Desktop 更新共存**：包装器不能锁定或关闭官方更新（§1）；应检测/提示 DSH 版本变化，提前把我们的支持区间验证到 rc.5 或明确告警；否则官方 stable 更新后插件可能因 `engines.dsh` 不兼容被跳过/禁用。
5. **权限与卸载**：安装器需处理 UAC、per-user/per-machine、已有 Desktop 安装与用户数据；卸载时不默认删除 `$DSH_HOME` 用户数据/科研数据；插件卸载/升级要可回滚、无残留。
6. **真实 Windows 验收**：在干净 Windows 虚拟机/用户上做“官方安装包验签 → 安装 → 首次启动初始化 → CLI 安装插件 → 重启加载 → 卸载/升级”完整验收，并有失败/回滚证据；本轮未执行完整安装器（NOT_RUN）。

**本项判定：PASS（调研结论：无官方预置开关，只能链式包装；第三方为自建壳整合）/ EXTERNAL_REQUIRED（代码签名、许可证附带、国内镜像、官方 installer 与用户环境落地）。**

---

## 5. 发布自动化草案（仅文档，不创建 workflow 文件）

### 5.1 参考 DS Bot 的要点

只读参考 `Fei-Craft/DS-Bot@e818174f`：

| 参考点 | DS Bot 做法与证据 |
| --- | --- |
| 每日预发布 | `alpha-release.yml` 每日两次 cron（02:00、10:30 UTC）+ `workflow_dispatch`（16–30 行）；`plan` job 计算版本与比较 dev 是否有新提交；无新提交且上次 Alpha Release 已存在则 `should_run=false`（96–114 行），无新提交/孤儿 tag 复用逻辑在 103–113 行；版本盖在独立 detached commit 上（729–749 行）；预发布用 `gh release create/edit --prerelease --latest=false`（771–789 行），不会改动稳定 Latest/main（3–11 行注释）。 |
| 稳定版准备 | `cut-release.yml` 由 `workflow_dispatch` 触发（13–37 行）；`mode=stable` 检查 Milestone 0 open items，`mode=daily` 只阻止 `release-blocker`/P0（4–7、20–22 行）；`check-release-milestone.mjs` 定义 `release-blocker` 与 `p0` 标签（43–44 行），daily-train 输出 `Daily release train ... blocked by ... open release-blocker/P0` 或通过（889–916 行）；构建后提交并开 `release: v...` PR 到 main（342–515 行）；等待 PR checks、`--match-head-commit` 合并（527–546 行）。 |
| 稳定版 Release 与 Latest | `cut-release.yml` 创 Release 时 `--latest=false`（573–577 行）；`release.yml` 的 `downloads` job 需要所有构建/publish job 成功（747–757 行），先上传全部资产（823–830 行）、更新正文（831–833 行），**最后** `gh release edit "$TAG" --latest`（834–837 行）；release.yml 顶部注释明确“发布时关闭 Set as latest，downloads job 在 npm/Windows/macOS arm64/Linux（及 Android）成功后才标 Latest”（19–22 行）。 |
| 通道语义 | `app/src/updates.mjs` 的 `isEligibleUpdate`：stable 拒绝 prerelease，alpha 接受严格更新的版本；`isNewer` 按 SemVer（含 prerelease 数字比较）（143–194 行）；`watchUpdates` 设置 `autoDownload=auto`、`autoInstallOnAppQuit=auto && !disarmed`、`allowDowngrade=false`（448–592 行）。 |
| 通道感知 feed | `app/src/updater-channel-provider.mjs`：预发布首选 `alpha*.yml` 再回退默认 `latest*.yml`（127–141 行）；GitHub 稳定通道优先 `/releases/latest` 并做 release notes 回填（587–657 行）；alpha 列出 releases API 并排序选择（355–413 行）；generic 通道 alpha 读 `alpha.yml`+`latest.yml`，stable 只读默认文件（674–712 行）。 |

### 5.2 Next 每日自动出版草案

目标：每天自动产出 Next 预览版；**main 没有新提交时零成本跳过**；只改 Next dist-tag/预发布通道，**绝不移动稳定 `Latest`**。

**触发**：`schedule`（建议每日一次，如 02:00 UTC / 10:00 Asia/Shanghai）+ `workflow_dispatch`（`force` 可强制即使无新提交也运行）。

**阶段 0：preflight/plan（只读）**
1. checkout main 全历史与 tags；读取上一个 Next Release/tag，取其源码提交（detached stamp commit 的 parent，或 tag 直接指向的 main 提交）与本次 `main` SHA 比较；如果 `main` 相比上次 Next 无新提交，或 `main` 相对上次 Next 没有代码/文档变化（可只忽略发布元数据）→ 设置 `should_run=false`，后续 jobs 全部跳过，输出摘要，退出 0。
2. 检查发布阻塞：开放 issue 中 `P0`/`release-blocker` 数量必须为 0（与 DS Bot daily-train 同口径）；若不为 0，失败并列出编号（不发版）。是否对 Next 也启用 P0 门禁是本文建议，用户可决定是否放宽。
3. 计算下一个版本 `X.Y.Z-next.N`：以上一个稳定版本/Next 标签和版本脚本为准；校验 SemVer、tag 与 24 包版本一致；不覆盖已有 tag，不移动任何旧 tag。

**阶段 1：校验与构建（不改 main、不写外部）**
1. 在 `main`（或未来决定发布提交）上运行 `pnpm install --frozen-lockfile`、`pnpm run gate`，再运行现有的 `pnpm run release:check -- --dsh <当前支持的实测目标>`；随后 `pnpm run release:pack` 生成 24 个 tarball、`release-manifest.json`、`SHA256SUMS`（当前仓库脚本口径见 `docs/operations/publishing.md`；实现前确认脚本名/参数）。
2. 可选但推荐：在可承受成本下加一条真实宿主 smoke/安装回放（至少 rc.1/rc.4 或当前支持区间端点）；完整 matrix 成本高时可先只做 pack+manifest gate，由发布前人工/定时任务补充。
3. 记录构建产物哈希与来源 commit；若构建/打包失败，不创建 tag/Release。

**阶段 2：盖版本、打 tag、草稿 Release、上传**
1. 在 `main` 顶部生成一个**detached release commit**（仅改根与 24 个 `package.json` 版本、锁文件/发布元数据，`git commit` 带 `Next-Source-Sha: <main sha>` 说明，不改写 main 历史），由该 commit 打 tag `vX.Y.Z-next.N`（SemVer 预发布）。tag 只在全部构建/打包成功后推送；若远端已有同名 tag，校验其指向一致才复用（参照 DS Bot alpha 的 orphan tag 复用逻辑），否则失败，绝不移动旧 tag。
2. 创建 **draft** GitHub Release（`--draft --prerelease --latest=false`），上传 24 tgz + manifest + SHA256SUMS（如启用 source-mapping，也一并上传）；核对附件数量与 SHA-256、manifest 版本/来源 commit。
3. 校验通过后 publish 草稿，保持 `prerelease=true`、`latest=false`。不要使用 `--latest`；GitHub 本身不会把 prerelease 设为 Latest，但仍显式 `--latest=false`。
4. 可选（待 npm 权限就绪）：按依赖拓扑发布 24 个包到 npm 的 `next` dist-tag，先确认版本在 npm 尚不存在，使用 OIDC Trusted Publishing/受保护环境；任何包已存在则对比哈希后跳过或失败，不得覆盖不可变 npm 版本。当前 npm 404 且无授权，因此这一步现在只能是 `EXTERNAL_REQUIRED` / 未执行。

**阶段 3：发布后验证与回执**
- 下载远端附件核对哈希与数量；检查 GitHub Release `prerelease=true`、`draft=false`；确认稳定 `Latest` 未变；写发布回执与来源映射（source main SHA、stamped commit、tag、附件清单、支持 DSH 区间、未验证边界）；Next 更新器通道只接受 prerelease/Next 版本且严格递增（SemVer），不回退降级。

**失败策略**：构建/pack 失败 → 不推 tag、不发 Release；tag 已推但 Release 上传失败 → 保持 draft 或按 DS Bot orphan tag 复用逻辑重试，不移动 tag；publish 后失败 → 不删改已发布附件（尤其启用 immutable release 后），发修复 Next 版本。

### 5.3 稳定版一键发版草案

目标：一键入口，**先检查无未关闭 P0 → 改版本号 → 写 CHANGELOG → 发布 PR → 合并 → 发布 GitHub Release → 所有附件成功后再标 Latest**。

**触发**：仅 `workflow_dispatch`；输入 `version`（不含 `v` 的 SemVer，如 `0.2.0`）、可选 `source_ref`（默认 main，或指定已验证的 Next tag/提交）；`auto_publish` 默认关闭，首次实现先只生成发布 PR；开启自动合并/发布时使用受保护环境令牌（或全由单一 workflow 完成，避免用 `github.token` 创建事件后无法触发下游的限制；DS Bot 在 `cut-release.yml:72-74` 明确提示需要 `RELEASE_BOT_TOKEN`）。

**步骤 0：预检（只读，任一失败立即停止）**
1. 校验调用分支/目标 ref 为 main（或允许的发布基准），版本输入合法、大于当前稳定版本；`v<version>` tag 尚不存在，`v<version>` Release 尚不存在；当前 main 上必需检查全部通过。
2. **P0 门禁**：查询开放 issues，按标签 `P0`、`release-blocker`（大小写/别名在本仓实现时固定并在脚本中断言）统计，必须为 0；同时按仓库稳定发布策略执行 Milestone gate（等价 DS Bot `check-release-milestone.mjs` 的 stable 模式）。输出证据到 job summary，失败即终止。
3. 检查版本一致性/兼容声明：24 包版本待提升到 `version`；`engines.dsh` 与当前真实验证区间一致（不要为了发版虚增支持范围）；npm 是否已有同版本（若 npm 通道启用，已有则失败/跳过，不可覆盖）。

**步骤 1：版本号 + CHANGELOG + 发布 PR**
1. 从基准切出发布分支（如 `release/v<version>` 或 `chore/release-v<version>`）；在分支中同步改根 `package.json` 与 24 个公开包版本、锁文件（按仓库锁步规则），更新 README 版本徽标/必要兼容矩阵。
2. 生成/更新 `CHANGELOG.md` 的 `## [<version>]` 段落：优先从上次稳定 tag 到本次基准的合并 PR 标题/Conventional Commits 生成；允许人工发布说明覆盖；必须包含“Supported DSH”“Breaking/Upgrade notes”“Known limitations/未验证边界”，不要编造验收结果。当前仓库没有 `CHANGELOG.md`，实现前需先建文件并确定格式。
3. 在发布分支上运行完整门禁与打包：`pnpm install --frozen-lockfile`、`pnpm run gate`、`pnpm run release:check -- --dsh <目标>`、`pnpm run release:pack`；核对 24 tarball、manifest、SHA256SUMS 与版本一致；如用真实宿主验收，使用干净隔离环境并在 PR 中附证据。
4. 用显式路径提交（中性身份 `YangAeronautics <YangAeronautics@users.noreply.github.com>`），推送发布分支一次（不 force），向 main 开 PR，标题 `release: v<version>`，正文含 P0 门禁证据、版本/兼容范围、changelog 摘要、验收与未验证边界、回滚说明。PR 创建一个合并快照（head SHA）并记录。

**步骤 2：合并**
- 等待必需检查全部通过；用 `--match-head-commit` 绑定已验证的 head（DS Bot `cut-release.yml:543-546` 的做法）；本仓 `main` 采用 squash-only 规则时按 squash 合并；核对合并后 main 树与发布分支已验证树一致（不含额外提交）；如果分支在检查后被推新提交，拒绝合并/重新验证。
- 记录合并提交 SHA、PR 编号；该 SHA 即后续 tag 的目标（不得再对它推提交）。

**步骤 3：tag + Release（附件先于 Latest）**
1. 在合并提交上创建附注 tag `v<version>`（当前仓库既有 tag 为附注未签名；可逐步改签名 tag；不覆盖/移动已有 tag），推送一次并解引用核对。
2. 创建 GitHub Release 为 **draft**（`gh release create v<version> --draft --title ... --notes-file ... --latest=false`；此时不要 publish）；从已通过门禁的 pack 产物上传 24 tgz + `release-manifest.json` + `SHA256SUMS`（如启用 source-mapping 也上传），所有路径显式、不可变内容寻址；核对附件数量、哈希、manifest 与 notes 哈希。
3. **全部附件成功后**：先 `gh release edit v<version> --draft=false --prerelease=false --latest=false` 发布（非 Latest）；确认附件已锁定/可见后，再执行 `gh release edit v<version> --latest` 标为 Latest。若中途失败，不得提前标 Latest；仍为 draft 时允许修正后再发，已发布后不删改/不移动 tag。
4. 可选：若启用 npm 发布，按内部依赖拓扑发布 24 个包（入口包最后），先检查版本不存在、使用 OIDC/受保护环境，记录每个包 tarball 哈希；`latest` dist-tag 仅在稳定版本发布时更新（预发布走 `next`）；npm 版本不可变，不覆盖。当前 npm 未授权/未发布 → 该步骤保持 `EXTERNAL_REQUIRED`，不影响以 GitHub 稳定 tag 通道先行，但用户须知首次安装来源。
5. 写发布回执：PR 编号/合并提交、tag→commit、Release id/URL/publishedAt、附件清单与 SHA-256、notes 哈希、是否 Latest、是否 immutable、npm 发布状态、回滚/边界说明。

**失败与回滚**
- 构建/门禁/PR 失败：停止，无 tag/Release；不得绕过 P0。
- tag 已推但 draft 上传失败：保留 draft/修复上传；不移动 tag；若远端已发布后才发现严重问题：不要重写历史/覆盖 Release/覆盖 npm；撤下 Latest（把 Latest 指回上一个稳定 Release 或发布修复版），在 npm deprecate 问题版本并发布新补丁版本；保留完整审计证据。
- 所有改造（模板、CHANGELOG、脚本、workflow、权限、OIDC）都需用户明确批准后再实施；本轮**未创建任何 workflow 文件**。

### 5.4 实施前置与当前阻断

- 仓库目前没有 `.github/workflows`、`CHANGELOG.md`；要落地自动化，需要先设计并评审 workflow 文件、版本脚本、P0/milestone 检查脚本、发布回执模板；本轮按要求仅出草案。
- 当前 npm 发布身份与 scope 授权仍缺失（`@werden-science/dsh-science` registry 404；无可用发布凭据）→ npm 自动发布 `EXTERNAL_REQUIRED`。
- GitHub Actions 缺失/需确认仓库允许 Actions、工作流权限、环境保护与 required checks；若使用自建 runner 或额外 secrets 需用户批准；发布 token 使用 OIDC/受保护环境，不硬编码密钥。
- 当前 `v0.1.0-rN` tag/包版本不满足自动更新语义（§3.3），稳定版/Next 的版本与 dist-tag 策略需要用户先拍板。
- 官方 Desktop stable feed 已是 rc.5（高于验证上限 rc.4）；在扩大支持范围前，完整安装包/自动更新可能把用户推到未验证宿主，需先安排 rc.5 兼容核实或明确用户告警。

**本项判定：PASS（文档草案）；NOT_RUN（未创建 workflow、未执行自动化发布）；EXTERNAL_REQUIRED（npm 身份/scope、GitHub Actions 配置与权限）。**

---

## 6. 最终结论、阻塞项与需要用户决定的事项

### 最终结论

1. **官方 DSH Desktop 不能在不改 DSH 的前提下固定内嵌 DSH 版本。** 它会自动检查更新（默认 10 分钟 + 启动/resume），但不会未经用户确认自动下载，也不会退出时自动安装；受支持的 UI 设置没有关闭自动检查的开关。官方 stable feed 已是 `0.3.0-rc.5`，而当前已验收 DSH 上限是 `0.3.0-rc.4`。
2. **rc.4 的 `pluginManager` API 存在且可用，DS Bot 式原地升级适用于我们的分发，但存在 15.1s 文件重链接窗口。** `listBundles().source` 能识别 commit/tag 源；`withFileLock + runProfilePnpm` 可完成 r4→r5 原地升级并保持 profile bundle 不先移除；但不要依赖 `installBundle` 做原子升级/回滚（git spec 变化不触发 `already-installed`，且激活失败不一定回滚文件），`updateBundle` 在 HMR 下仍先删后装。
3. **tag 安装源技术可行，但必须同时换版本体系并启用不可变保护。** DSH 内置 `updateBundle` 不支持 tag（实测 `invalid-spec`），所以自动更新需插件自研（参考 DS Bot 的 SemVer 通道、来源识别、原地事务与回滚）；当前 `0.1.0` + `v0.1.0-rN` 预发布 tag 不符合语义，需要包版本与 tag 同步提升；r5 提交直装用户需要一次重装进入新轨道（按 DS Bot 既有逻辑需手动重装；若自研更新器兼容 legacy 提交源，可在用户确认后自动迁移，但本质仍是一次重装），且必须先有更高、可识别的 SemVer tag。规则集/不可变 Release 当前未启用。
4. **完整安装包没有官方预置开关。** 现实方案是 wrapper：验签官方 installer → 安装 → 首次启动初始化 desktop profile 并退出 → Desktop 自带 CLI 安装插件 → 启动；第三方 `DSH Desktop` 是固定旧 DSH 的自建壳并接管更新，不是不改 DSH 的预置方案。代码签名、DSH MIT 许可附带、国内镜像/合规、rc.5 兼容风险都是硬前置。
5. **发布自动化草案已给出**（Next 每日无新提交跳过 + 稳定版一键发布，附件全成功后才 Latest），但没有创建 workflow 文件、没有执行发布；当前 npm 未发布/无凭据、仓库无 `.github/workflows`/CHANGELOG，需用户批准后实施。

### 阻塞项

1. **rc.5 兼容缺口**：官方 Desktop stable 通道已到 `0.3.0-rc.5`，高已验收 `rc.4`；官方 Desktop 自动更新会整体带入新 DSH。未验证/适配 rc.5 前，不能承诺“基于官方 Desktop 的完整包/桌面用户升级后仍兼容”。
2. **tag/Release 不可变未启用**：仓库 rulesets=`[]`，现有 r3–r5 Release `immutable=false`；tag 自动更新在供应链上要求 tag 不移动，且启用 immutable Release 需要把现有“先发布后上传资产”的流程改为“draft 上传完再发布”。
3. **版本与 tag 体系未对齐**：24 包版本仍是 `0.1.0`，tags 为 `v0.1.0-rN`；不先解决，任何 DS Bot 式自动更新都无法正确判定“下一版”。
4. **npm 身份与 scope 缺失**：npm registry 404、发布身份/授权未就绪；npm dist-tag 渠道与 npm 安装方式无法启用。
   > **2026-12-26 更正**：本条已过时。`@werden-science` scope 归团队账号 `werdenai`，24 个包 `0.2.0` 已发布；后续 CI 发布见 [release-automation.md §3.4](release-automation.md)。
5. **无官方预置/签名/镜像**：官方 installer 无预置 hook；包装器需自备代码签名、许可证/notice、国内下载镜像/合规与真实 Windows 验收，本轮均未执行。
6. **原地升级文件系统窗口**：15.1s 重新链接窗口要求生产更新器具有快照/锁/修复；`installBundle` 在 git spec 变化时不能当安全事务；该路径需在真实分发上继续验收（包括崩溃恢复与重启后加载）。
7. **自动化基础设施缺失**：无 `.github/workflows`、无 `CHANGELOG.md`、无已实现的版本/P0/Release 自动化脚本；GitHub Actions 可用性与权限需确认。

### 需要用户决定的事项

1. **官方 Desktop 升级策略**：是否先做 `0.3.0-rc.5` 的兼容迁移/真实 Web+Desktop 验收，再把插件支持区间扩到 rc.5？还是在未验证前明确告知用户不要更新官方 Desktop、仅支持 rc.2–rc.4？（无法用官方 Desktop 受支持设置锁版本。）
2. **完整安装包形态**：是否批准做“链式安装 + 首次启动 + Desktop CLI 安装插件”的自有包装器？若做，谁提供代码签名证书、采用 per-user 还是 per-machine、首次 GUI 引导如何处理、谁承担国内镜像/CDN 与备案合规？若暂不做，是否先采用“官方安装器 + 安装引导文档”的零包装器方案？
3. **不可变保障**：是否批准启用 tag ruleset（至少禁止 `refs/tags/v*` 的更新与删除）和仓库/org 的 release immutability？需决定允许的 bypass 对象（发布自动化机器人/管理员）以及把发布流程改为 draft→上传全部附件→publish。
4. **版本与 tag 轨道**：是否把 24 包版本和根版本同步提升到下一个 SemVer（如 `0.2.0`），稳定版用 `vX.Y.Z`，Next 用 `vX.Y.Z-next.N`，并停止用 `v0.1.0-rN` 作为自动更新轨道？是否接受 r5 commit 直装用户“手动重装一次”到下一版本 tag，并决定是否增加迁移提示？
5. **更新器架构**：是否采用 DS Bot 式插件内更新器（检查通道与来源、用户确认后原地升级、快照+锁+回滚+修复、下次 DSH 启动生效），而不是依赖 DSH 内置 `updateBundle`？Next 通道语义是否映射为 SemVer prerelease（stable 不装预发布、不降级）？
6. **发布自动化与 npm**：是否批准新建 `.github/workflows`、CHANGELOG、版本/P0/Release 脚本并启用 GitHub Actions？npm 发布采用 OIDC Trusted Publishing 还是受保护 token，谁负责 `@werden-science` scope 授权？Next 的 P0 门禁是否与稳定版一样严格（建议一样阻止 `P0`/`release-blocker`）？

---

## 附录：证据清单与复现说明

- 官方 Desktop 代码：本机已安装官方 Desktop 的 `resources/app.asar!lib/main.js`（0.3.0-rc.2）与 rc.4 payload `resources/app.asar!lib/main.js`（0.3.0-rc.4）；上述更新行号在两份中一致（已提取核对）。配置文件：已安装 `resources/app-update.yml` 与 rc.4 `resources/app-update.yml`；`package.json` 中 `dshDesktopUpdateChannel: "stable"`。
- stable feed：`curl.exe -sS https://download.deepseek.com/dsh-desk/feeds/win-x64/stable.yml`（2026-12-25，HTTP 200/547 字节，内容见 §当前基线）。
- rc.4 插件管理器源码：rc.4 `resources/app.asar!dsh/node_modules/@deepseek-ai/dsh-plugin-manager/{package.json,src/index.ts,src/types.ts,src/operations.ts,src/install-spec.ts}`；`dsh` CLI 源码 `app.asar!dsh/node_modules/@deepseek-ai/dsh/lib/plugin-Faq1Np55.js`；Desktop host `app.asar!dsh/node_modules/@deepseek-ai/dsh-desktop-host/lib/{index.js,cli.js}`。
- 隔离实验：完整 Web profile、隔离 `DSH_HOME`、rc.4 `runProfile`；实验 2 结果与 tag 探针输出的关键字段已内嵌 §2/§3；原始 JSON 暂存本机临时目录（未入库，不作为公开链接）。实验期间未写用户日常 profile；探索性实验 1 使用了不完整 base-only profile，仅用于发现 `installBundle` 边界，不能当作“原地升级成功”证据。
- DS Bot 参考：`Fei-Craft/DS-Bot@e818174f` 浅克隆只读；引用文件与行号见 §3.2 与 §5.1。
- 第三方 DSH Desktop：本机第三方 `DSH Desktop`（DataElement `dsh-desktop@0.9.1`）的 `resources/app/package.json`、`resources/app-update.yml`、`resources/dsh-desktop*.patch.yml`、`resources/harness-node-entry.mjs`、`resources/app/out/main/index.js` 行号见 §4.3。
- GitHub 远程只读核对：`gh api repos/YangAeronautics/Werden-Science/rulesets` 返回 `[]`；`gh api repos/.../releases?per_page=10` 的 r3/r4/r5 `immutable=false`；`git ls-remote --tags` 见 §3.4。
- 未执行/未验证项：官方 Desktop UI 更新弹窗点击、rc.5 兼容真实启动、官方 installer 静默参数、包装器代码签名/国内镜像、npm 发布、GitHub Actions 实跑、生产更新器崩溃恢复。以上均未标为 PASS。
