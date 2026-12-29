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
- 删除前先解开 payload 内的目录符号链接 / 交接点。若仍有残留重解析点，清理脚本失败，NSIS 不会执行 `RMDir /r`，否则会删掉已装好的 Desktop profile
- 插件以单个自包含预构建包 `plugins\werden-science-bundle-<version>.tgz` 随包携带，内容是 `https://github.com/YangAeronautics/Werden-Science/archive/refs/tags/v<version>.tar.gz` 的原始字节
- 安装时用 Desktop CLI `plugin --profile desktop add <bundle>`，使用用户默认的 pnpm store。随后 `plugin-source` 步骤核对锁文件 integrity 与该包的 SHA-512 一致，并把 `package.json`、`pnpm-lock.yaml`、`node_modules\.pnpm\lock.yaml`、`node_modules\.modules.yaml` 中的临时 `file:` 来源改写为同一 GitHub 归档地址。这样 payload 删除后依赖仍可解析，应用内更新也能识别来源，且用户机器不需要 git
- 早期安装包（含 `0.2.0-preflight`）把 profile 绑定在 `%LOCALAPPDATA%\WerdenScience\Installer\` 下的私有 pnpm store。识别到这类 profile 时，`plugin-migrate` 步骤先把旧 `node_modules` 与锁文件移到 profile 内的备份目录，再用 `@werden-science/dsh-science@<bundle>` 在默认 store 中重建；失败时恢复备份，成功后删除备份和 `offline\`。profile 中的其他插件会按 `package.json` 重新解析安装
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

## 构建工具：NSIS 3.13（固定版本）

- **来源**：NSIS 官方 SourceForge 文件页 `https://sourceforge.net/projects/nsis/files/NSIS%203/3.13/` 上的便携包 `nsis-3.13.zip`。
- **校验值**（页面公布值，与本机下载核对一致）：
  - SHA-1 `db14f8af2ea346b786c6ae19343f61aaf5e09b8e`
  - MD5 `530e3623c077cba879ed2ae6e13be362`
  - SHA-256 `ba63dffc4410ee89193e1cb5a41989991bd77c61068da17e3156d136b7b0b3d8`
- **只解压，不安装**：不提权、不写注册表、不改 PATH，按完整路径调用 `makensis.exe`。winget 上的 `NSIS.NSIS` 只提供机器级安装器（需要 UAC），不采用。
- **CI（正式构建路径）**：`.github/workflows/windows-installer.yml` 在 `windows-latest` 上按同一 URL 下载，先核对 SHA-256，再用完整路径调用。
  - PR 和 push：跑 Pester，再用合成 payload 做一次编译冒烟。
  - 手动触发且 `full=true`：下载并校验官方 installer、Release 附件与 GitHub tag 归档，编译完整 exe。产物是未签名的内部 artifact，**不是发布产物**。
- 本机编译只算预检证据，不算发布产物。

## 构建

```powershell
# 1) 准备输入（CI 负责下载）：官方 installer、Release 附件目录、GitHub tag 归档、DSH LICENSE、NSIS 许可
#    scripts/plugin-bundle-archive.mjs 校验归档与 release-manifest 一致，并从归档生成第三方许可清单（需要 Node 24）
./build/New-InstallerPayload.ps1 -DshInstaller <exe> -ReleaseDir <dir> -PluginBundle <tgz> `
  -DshLicense <txt> -NsisLicense <txt> -OutDir build/payload
# 2) 编译
<nsis-3.13>\makensis.exe /DPRODUCT_VERSION=<x.y.z> /DPAYLOAD_DIR=<payload> nsis/WerdenScienceSetup.nsi
```

## 测试

```powershell
Invoke-Pester installer/windows/tests      # Pester 3.4（Windows PowerShell 5.1 自带）或 5.x
```

测试不会启动任何安装程序、Desktop 或 Desktop CLI。
