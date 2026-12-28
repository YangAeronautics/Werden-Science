# T15 真机清单：Desktop 自带 pnpm 能否离线安装插件及其第三方依赖

执行人：质量与验收。环境：新建的标准用户账户 `werden-qa-01`（非管理员），**全程断网**。
研发工程**不在开发机执行**本清单。

## 背景

- v0.2.0 Release 的 tgz 中，内部包互相依赖精确版本，但第三方依赖仍是 npm 范围（`@deepseek-ai/schemastery`、`pdfjs-dist`、`react 19.3.1`、`openid-client`、`fflate`、`katex`、`radix-ui` 等）。所以只带 tgz 不够，必须同时带上离线 store。
- Desktop rc.2 自带 pnpm 11.28.5（`resources/runtime/primary-runtime/dependencies/pnpm`）；rc.5 的版本在 S0 里记录。
- `dsh plugin --profile desktop <args>` 会把剩余参数原样转给 profile 目录里的 pnpm。

## 准备（联网机器上完成，然后拷进 QA 账户）

1. 研发提供一个 payload 目录：`dsh\` 下是官方 rc.5 installer，`plugins\` 下是 24 个 tgz 加 `SHA256SUMS`，另有 `pnpm-store\`（离线 store）和 `pnpm-cache\`（离线 registry metadata）。
2. 在 `werden-qa-01` 中：先装好 rc.5 Desktop，首启一次后完全退出，确认 `%USERPROFILE%\.dsh\profiles\desktop\package.json` 已生成。
3. **断网**：拔网线或禁用网卡，并记录 `Test-NetConnection registry.npmjs.org -Port 443` 失败的输出。

## 步骤

| # | 操作 | 记录 | 通过标准 |
|---|---|---|---|
| S0 | 查看 rc.5 自带 pnpm 的版本：`resources\runtime\primary-runtime\dependencies\pnpm\package.json` | 版本号 | — |
| S1 | `"<Desktop>\resources\runtime\cli\bin\dsh.cmd" plugin --profile desktop add "%LOCALAPPDATA%\WerdenScience\Installer\offline\plugins\werden-science-dsh-science-0.2.0.tgz" --offline --store-dir "%LOCALAPPDATA%\WerdenScience\Installer\offline\pnpm-store" --cache-dir "%LOCALAPPDATA%\WerdenScience\Installer\offline\pnpm-cache"` | 完整 stdout/stderr、退出码、耗时 | 退出码 0 |
| S2 | 若 S1 因内部包（`@werden-science/dsh-*@0.2.0`）解析失败：在 profile 的 `package.json` 里加 `pnpm.overrides`，把 23 个内部包指向 `file:<payload>\plugins\<tgz>`，再重跑 S1 | 改动的 diff、输出 | 退出码 0 |
| S3 | 检查 `profiles\desktop\node_modules\@werden-science\dsh-science\package.json` 的版本，以及 `node_modules` 中第三方依赖是否齐全（`pdfjs-dist`、`react`、`openid-client`） | 列表 | 版本 0.2.0，依赖齐全 |
| S4 | 启动 Desktop，确认左下角「科研工作台」入口出现，并且能进入 | 截图 | 能进入 |
| S5 | 全程检查网络连接：用 `Get-NetTCPConnection` 采样，或看防火墙日志 | 有无对外连接 | 无外连 |
| S6 | 失败时：保留 `profiles\desktop` 整个目录的压缩包，以及 `%LOCALAPPDATA%\pnpm` 日志 | 归档 | — |

## 结论与后续

- **S1–S5 全部通过**：P1 采用「离线 store + `--offline`」方案，安装包约 390–410 MB。
- **S1 / S2 任一不能在断网下完成**：退回预构建分发树方案（负责人 01:52 已认可），安装包约 650 MB。研发把安装命令改为 `add <预构建树 tgz>`，再由 QA 重跑 S1、S3–S5。

结果请写入 `deliverables/windows-installer-20261227/qa/T15-<日期>.md`，并附上原始输出。
