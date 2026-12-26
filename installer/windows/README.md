# Werden Science Windows 离线安装包（P1）

完整设计见 `deliverables/windows-installer-20261227/01-installer-design.md`（v2，仓库外交付目录）。本目录是实现。

- 本目录**不是** Cordis 插件，不进 pnpm workspace，也不放 `package.json`。
- 编排脚本兼容 Windows PowerShell 5.1，不依赖 PowerShell 7。
- **开发机上禁止运行安装包和卸载程序。** 真机执行交给 QA，在新建的标准用户账户（`werden-qa-01`）里进行。

## 冻结约定（QA 取证脚本依赖，改动必须同步 QA）

### 1. 日志路径

- 目录：`%LOCALAPPDATA%\WerdenScience\Installer\logs\`
- 每次运行生成两个文件：
  - `install-<yyyyMMdd-HHmmss>-<run-id 末 8 位>.log`：人读文本
  - 同名 `.json`：结构化记录。字段 `schema`、`kind`、`runId`、`startedAt`、`endedAt`、`exitCode`、`exitName`、`dshVersion`、`pluginVersion`、`payloadSha256`；`steps[]` 里每步记录 `name`、`startedAt`、`endedAt`、`ok`、`detail`
- 卸载同样生成 `uninstall-…`
- `latest.json`：`{kind, runId, json, log}`，指向最近一次运行
- 每种（install / uninstall）只保留最近 10 次
- 日志不记录密钥、令牌或环境变量的值

### 2. 退出码表

| 码 | 名称 | 含义 |
|---|---|---|
| 0 | Success | 成功 |
| 1 | UserCancelled | 用户取消 |
| 10 | AlreadyRunning | 已有安装或卸载程序在运行 |
| 20 | UnsupportedSystem | 非 Windows x64 |
| 21 | InsufficientDisk | 磁盘空间不足 |
| 30 | PayloadIntegrity | payload 完整性校验失败（`payload-manifest.json` 或 SHA256SUMS） |
| 31 | OfficialInstallerVerify | 官方 installer 校验失败（字节数、SHA-512、Authenticode 或签名主体） |
| 40 | OfficialInstallerFailed | 官方 installer 运行失败 |
| 41 | DesktopTooNew | 已装 Desktop 高于已验证区间 |
| 50 | ProfileInitFailed | 首启初始化失败 |
| 51 | DesktopNotExited | Desktop 未退出 |
| 60 | PluginInstallFailed | 插件安装或移除命令失败 |
| 61 | PluginVerifyFailed | 插件安装后校验失败 |
| 62 | PluginRollbackFailed | 插件升级失败且回滚失败 |
| 70 | UninstallEntryFailed | 写卸载项失败（功能已可用） |
| 99 | Unexpected | 未预期错误 |

单一事实源是 `scripts/WerdenInstaller.psm1` 中的 `$script:ExitCodes`，由 `tests/WerdenInstaller.Tests.ps1` 锁定。

### 3. 解包目录

- `%LOCALAPPDATA%\WerdenScience\Installer\payload\<run-id>\`，不使用 `%TEMP%`
- `run-id` 格式是 `yyyyMMddHHmmss` 加 4 位十六进制随机数
- 无论成功还是失败，结束时都删除该 run 的目录；`logs\` 保留
- 单实例锁：
  - 命名互斥体 `Local\WerdenScience.Installer`，安装与卸载共用
  - 兜底文件锁 `%LOCALAPPDATA%\WerdenScience\Installer\run.lock`，内容为 `{pid, runId, acquiredAt}`；若记录的 PID 已不存在，视为陈旧锁，可以接管

### 4. 卸载范围

- 只移除 Werden Science：用 Desktop CLI 执行 `plugin --profile desktop remove @werden-science/dsh-science`，再删除我方目录和 HKCU 卸载项 `WerdenScience`
- **不提供「一并卸载 DeepSeek Harness」**：不调用官方卸载器，也不显示这个勾选项
- 完成页只引导用户去系统设置的「应用」页（`ms-settings:appsfeatures`）自行卸载
- 不删除 `$DSH_HOME` 和科研数据

## QA 测试开关

| 开关 | 用法 | 预期 |
|---|---|---|
| 磁盘预检模拟阈值 | 运行安装包前设置用户环境变量 `WERDEN_INSTALLER_TEST_MODE=1` 和 `WERDEN_INSTALLER_TEST_REQUIRED_FREE_BYTES=<字节数>`（例如 `9223372036854775807`） | 退出码 21；日志中有 `TEST MODE: disk requirement overridden` |
| 坏包构建 | `build/New-InstallerPayload.ps1 … -Tamper dsh-installer\|plugin-tgz\|payload-file`，再用该 payload 跑 makensis | 安装退出码 30；payload 根目录有 `TAMPERED-FOR-QA.txt`，**不得发布** |

两个开关都只在测试时使用：没有 `WERDEN_INSTALLER_TEST_MODE=1`，阈值覆盖不生效；坏包目录会被显式标记。

## 构建

```powershell
# 1) 准备输入（CI 负责下载）：官方 installer、Release 附件目录、离线 pnpm store、DSH LICENSE、第三方许可清单、NSIS 许可
./build/New-InstallerPayload.ps1 -DshInstaller <exe> -ReleaseDir <dir> -PnpmStore <dir> `
  -DshLicense <txt> -ThirdPartyLicenses <txt> -NsisLicense <txt> -OutDir build/payload
# 2) 编译
makensis /DPRODUCT_VERSION=<x.y.z> /DPAYLOAD_DIR=..\build\payload nsis/WerdenScienceSetup.nsi
```

## 测试

```powershell
Invoke-Pester installer/windows/tests      # Pester 3.4（Windows PowerShell 5.1 自带）或 5.x
```

测试不会启动任何安装程序、Desktop 或 Desktop CLI。
