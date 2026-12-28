# v0.1.0 验收环境只读预检（DSH 0.3.0-rc.4）

- **执行时间**：2026-12-20 17:02–17:12（Asia/Shanghai）
- **执行方式**：只读检查；未安装、未升级、未替换宿主，未启动/停止 GUI，未改动日常 profile、PATH 或全局配置。
- **候选状态**：仓库分支 `chore/plugin-publication`，HEAD `a4e48299`；根 `package.json` 仍声明 `engines.dsh: ">=0.2.2-rc.5 <0.3.0-0"`、`engines.node: ">=24.9.0"`，DSH 0.3 迁移代码/清单尚未落地，当前无 0.3.0-rc.4 候选构建或打包产物。因此真机验收项全部记 `NOT_RUN` / `BLOCKED`。

## 1. 本机宿主来源与版本（实测）

| 来源 | 位置 | 版本 | 备注 |
| --- | --- | --- | --- |
| PATH `dsh` | `d:\agent\dsh.cmd` → `d:\agent\node_modules\@deepseek-ai\dsh\lib\bin.js` | `0.2.2-rc.5` | 非目标版本；PATH Node `v24.14.0`、pnpm `10.28.2`，Node 不满足 `0.3.0-rc.4` 的 `^24.22.3 \|\| >=26.13.1` |
| 官方 Desktop（已安装） | `D:\AI\DeepSeek Harness`（进程运行中） | `@deepseek-ai/dsh-desktop` `0.3.0-rc.2`；内嵌 `@deepseek-ai/dsh` `0.3.0-rc.2` | `resources/primary-runtime/runtime.json` 记录 desktopVersion `0.3.0-rc.2`，自带 Node `24.22.3`、pnpm `11.28.5`；随包 CLI `resources/runtime/cli/bin/dsh.cmd --version` 输出 `0.3.0-rc.2` |
| DS Bot 内嵌宿主 | `D:\AI\DS Bot`（进程运行中；应用 `0.4.13`） | 内嵌 `@deepseek-ai/dsh` `0.2.2-rc.5` | 自带运行时 Node `24.21.0`；不是目标测试宿主，未读取/改动其 profile、凭据或数据库 |
| 隔离 npm 前缀 | 临时目录中未发现已有 `@deepseek-ai/dsh` 前缀 | — | `npm view` 在受限环境下因默认缓存目录写入 `EPERM` 失败；未修改全局 npm 配置 |

## 2. 官方 0.3.0-rc.4 发行资产核对

- **npm（官方 registry）**：`@deepseek-ai/dsh@0.3.0-rc.4` 存在（HTTP 200），`engines.node` 为 `^24.22.3 || >=26.13.1`，tarball `https://registry.npmjs.org/@deepseek-ai/dsh/-/dsh-0.3.0-rc.4.tgz`。`@deepseek-ai/dsh-desktop` 在 npm 为 404。
- **GitHub Release**：`dsh-v0.3.0-rc.4`（2026-12-17 发布，tag commit `22a53e17...`）`assets` 为空，GitHub 不提供 Desktop 安装包。来源：[GitHub Releases API](https://api.github.com/repos/deepseek-ai/deepseek-harness/releases?per_page=10)。
- **官方 Desktop 更新源（Windows x64）**：本机应用 `resources/app-update.yml` 指向 `https://download.deepseek.com/dsh-desk/feeds/win-x64/`（channel `stable`）。读取 `stable.yml`、`develop.yml`、`nightly.yml` 均为 `version: 0.3.0-rc.4`：
  - installer：`https://download.deepseek.com/dsh-desk/bin/win-x64/stable/deepseek-harness-0.3.0-rc.4-win-x64.exe`
  - size：`312770288` 字节；releaseDate：`2026-12-17T12:00:43.452Z`；`HEAD` 请求返回 HTTP 200、`application/vnd.microsoft.portable-executable`。
  - `latest.yml` 返回 404，不代表无产物。
- **结论**：官方 **Windows x64 Desktop 0.3.0-rc.4 安装包存在且可达**，但本机已安装的是 `0.3.0-rc.2`，没有可直接使用的 Desktop 0.3.0-rc.4 测试环境。

## 3. 隔离启动方式与最小补齐条件

### Web（0.3.0-rc.4，当前未建立 → `NOT_RUN`）

- 可补齐路径：在临时目录建独立 npm 前缀安装 `@deepseek-ai/dsh@0.3.0-rc.4`，使用官方 Desktop 自带 Node `24.22.3`（或另装合格 Node）运行，并设临时 `DSH_HOME`、临时 profile 与临时科研数据根；使用隔离 npm 缓存（如临时 `npm_config_cache`）避免默认缓存目录 EPERM。
- 最小条件：① 允许在仓外临时目录安装该版本（本轮按要求未安装）；② 迁移候选产物构建/打包完成；③ 若验证公开安装路径，还需 24 包 npm 已发布（当前 npm 发布身份/scope 未就绪，`EXTERNAL_REQUIRED`）。

### Desktop（0.3.0-rc.4，当前未建立 → `BLOCKED`）

- 现有 `0.3.0-rc.2` 内嵌 DSH 不是目标版本，不能代替 `0.3.0-rc.4` 验收；Desktop 的 `desktop` profile 归 Electron 所有，官方 CLI 拒绝 `--profile desktop` 的启动/配置导出与插件管理。
- 隔离线索（从已安装应用 `resources/app.asar/lib/main.js` 只读核对）：Desktop 通过环境变量 `DSH_HOME` 解析 Harness home，profile 位于 `<DSH_HOME>\profiles\desktop`；Electron `userData` 独立于 `DSH_HOME`。目标版本上可用独立 `DSH_HOME` + 独立 `--user-data-dir`（或独立 Windows 用户/VM）隔离启动，但需在 0.3.0-rc.4 真机实测确认。
- 最小补齐条件：① 取得官方 Windows x64 0.3.0-rc.4 安装包，在经批准的隔离 Windows 环境（独立用户/VM，或另行授权升级现有应用）安装，不覆盖用户日常 profile；② 校验安装后内嵌 `@deepseek-ai/dsh` 精确为 `0.3.0-rc.4`；③ 以临时 `DSH_HOME` 与独立 userData 启动，使用 Desktop 插件页面/`plugin_manager` 安装候选产物（禁止 `--profile web`、不手改 profile）；④ 迁移候选产物与打包产物就绪。

## 4. 真机验收项状态（本轮）

| 验收项（DSH 0.3.0-rc.4） | 状态 | 依据 |
| --- | --- | --- |
| Web 隔离安装 / 启动 / 刷新 / 入口 / 最小科研路径 / 卸载 | NOT_RUN（环境补齐受迁移产物阻塞） | 迁移未完成、无 0.3.0-rc.4 候选构建；本轮禁止安装，隔离前缀尚未创建 |
| Desktop 隔离安装 / 重启 / 入口 / 最小科研路径 / 卸载 | BLOCKED | 本机官方 Desktop 为 0.3.0-rc.2，非目标版本；官方 0.3.0-rc.4 Windows 安装包存在但未安装、未建隔离环境 |
| 公开 npm 安装路径验收 | EXTERNAL_REQUIRED | 24 包 npm 未发布、发布身份/scope 未就绪 |
| DSH 0.3 兼容区间自目标向下逐版验证 | NOT_RUN | 目标版本本身尚未完成真实宿主验收 |

## 5. 下一步

1. 研发工程完成 0.3.0-rc.4 迁移并产出候选构建与 `dist/release/0.1.0` 打包产物，且 `pnpm run gate` / `release:check -- --dsh 0.3.0-rc.4` / `release:pack` 通过。
2. 经授权后在仓外临时目录建立隔离 Web 前缀（Node 24.22.3+），先执行 Web 安装、启动、入口、最小科研路径与卸载验收并留证。
3. 在隔离 Windows 环境安装官方 Desktop 0.3.0-rc.4，用临时 `DSH_HOME` + 独立 userData 建立隔离 Desktop profile，单独执行并留证；不得以 Web 结果代替。
4. 目标版本通过后，再按连续兼容区间策略逐个向旧版本验证，遇首个不兼容版本停止。
