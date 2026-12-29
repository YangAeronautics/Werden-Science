# T15 真机清单：Desktop 自带 pnpm 能否离线安装插件及其第三方依赖

执行人：质量与验收。环境：新建的标准用户账户 `werden-qa-01`（非管理员），**全程断网**。
研发工程**不在开发机执行**本清单。

## 背景

- 安装包现在携带自包含的预构建分发包 `werden-science-bundle-<version>.tgz`，内部包和第三方依赖都在包内。
- 早期的「离线 pnpm store + `--offline`」方案已停用：私有 store 会让之后的插件操作报 `ERR_PNPM_UNEXPECTED_STORE`，`file:` 来源也无法应用内更新。
- Desktop rc.5 自带 pnpm 11.28.5（`resources/runtime/primary-runtime/dependencies/pnpm`）。
- `dsh plugin --profile desktop <args>` 会把剩余参数原样转给 profile 目录里的 pnpm。

## 准备（联网机器上完成，然后拷进 QA 账户）

1. 研发提供一个 payload 目录：`dsh\` 下是官方 rc.5 installer，`plugins\` 下是 `werden-science-bundle-<version>.tgz`、`SHA256SUMS` 和 `release-manifest.json`。
2. 在 `werden-qa-01` 中：先装好 rc.5 Desktop，首启一次后完全退出，确认 `%USERPROFILE%\.dsh\profiles\desktop\package.json` 已生成。
3. **断网**：拔网线或禁用网卡，并记录 `Test-NetConnection registry.npmjs.org -Port 443` 失败的输出。

## 步骤

| # | 操作 | 记录 | 通过标准 |
|---|---|---|---|
| S0 | 查看 rc.5 自带 pnpm 的版本：`resources\runtime\primary-runtime\dependencies\pnpm\package.json` | 版本号 | — |
| S1 | `"<Desktop>\resources\runtime\cli\bin\dsh.cmd" plugin --profile desktop add "<payload>\plugins\werden-science-bundle-<version>.tgz"` | 完整 stdout/stderr、退出码、耗时 | 退出码 0 |
| S2 | 用 payload 中的 `scripts\WerdenInstaller.psm1` 执行 `Set-WerdenPluginArchiveSource -ProfileDir <profile> -EntryTarball <tgz> -Version <version>` | 输出 | 返回 `https://github.com/YangAeronautics/Werden-Science/archive/refs/tags/v<version>.tar.gz` |
| S3 | 检查 `profiles\desktop\node_modules\@werden-science\dsh-science\package.json` 的版本，以及其 `node_modules` 中第三方依赖是否齐全（`pdfjs-dist`、`react`、`openid-client`） | 列表 | 版本一致，依赖齐全 |
| S4 | 启动 Desktop，确认左下角「科研工作台」入口出现，并且能进入 | 截图 | 能进入 |
| S5 | 全程检查网络连接：用 `Get-NetTCPConnection` 采样，或看防火墙日志 | 有无对外连接 | 无外连 |
| S6 | 失败时：保留 `profiles\desktop` 整个目录的压缩包，以及 `%LOCALAPPDATA%\pnpm` 日志 | 归档 | — |

结果请写入 `deliverables/windows-installer-20261227/qa/T15-<日期>.md`，并附上原始输出。
