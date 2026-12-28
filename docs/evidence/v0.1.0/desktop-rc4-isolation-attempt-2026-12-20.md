# Desktop 0.3.0-rc.4 临时隔离尝试（2026-12-20）

- **执行时间**：2026-12-20 20:10–20:25（Asia/Shanghai）
- **目标**：在不改动本机日常 `0.3.0-rc.2` 安装、日常 profile 和用户环境的前提下，尝试把官方 rc.4 安装包解包到临时目录，以独立 `DSH_HOME`/userData 启动并通过电脑控制确认空白 Desktop 基线。
- **结论**：**BLOCKED / NOT_RUN（未启动 Desktop）**。官方 rc.4 解包应用的启动代码在 `app.isPackaged` 时会调用 `app.setAsDefaultProtocolClient("dsh")`，会把用户级 `dsh://` 协议处理器指向临时目录的可执行文件；本机无 Windows Sandbox/VM/提升权限可隔离注册表，无法满足“所有写入限于临时目录、不干扰日常环境”。因此未启动解包应用，Desktop 空白基线与插件安装均未执行。

## 1. 解包核验（仅解出到临时目录，未执行）

解包目录：`<TEMP>\dsh-mHnPi7\werden-qa-rc4-desktop\extract\payload`

| 项 | 结果 |
| --- | --- |
| `DeepSeek Harness.exe` | `246,534,640` 字节；Authenticode `Status=Valid`；签名者 `CN="Hangzhou DeepSeek Artificial Intelligence Co., Ltd."`，颁发者 `GlobalSign GCC R45 EV CodeSigning CA 2020`；`FileVersion=0.3.0-rc.4`、`ProductVersion=0.3.0.0`、`CompanyName=Hangzhou DeepSeek Artificial Intelligence Co., Ltd.` |
| `resources\app.asar` | `244,857,701` 字节；`package.json` → `@deepseek-ai/dsh-desktop 0.3.0-rc.4` |
| 内嵌 DSH | `dsh/node_modules/@deepseek-ai/dsh/package.json` → `@deepseek-ai/dsh 0.3.0-rc.4`；`dsh-desktop-host` → `0.3.0-rc.4` |
| 内嵌元数据 | `resources\runtime\primary-runtime\runtime.json` → `desktopVersion: 0.3.0-rc.4`、`platform: win32`、`arch: x64`、`node: 24.22.3`、`pnpm: 11.28.5`；`dsh/desktop-runtime.json` 的 `release.version=0.3.0-rc.4`、`hostProtocolVersion=5`、`nodeVersion=24.22.3`、`pnpmVersion=11.28.5` |
| 解包命令 | `7z.exe x app-64.7z -o<payload> -y 'DeepSeek Harness.exe' 'resources\app.asar' 'resources\runtime\primary-runtime\runtime.json'`（对解出的 app-64.7z；未运行安装器/应用） |

## 2. 隔离可行性核对（读取 rc.4 `app.asar/lib/main.js`）

- **可行的隔离点**：`DSH_HOME` 可覆盖 Harness home，Desktop profile 解析为 `<DSH_HOME>\profiles\desktop`（`resolveDesktopPaths(dshHome = resolveDshHome())`）；Electron `userData` 独立于 `DSH_HOME`。若启动，可通过临时 `DSH_HOME` + 独立 `APPDATA`/`LOCALAPPDATA`（或 `--user-data-dir`）隔离 profile 与 Electron 数据。
- **阻断性的非临时写入**：rc.4 `lib/main.js` 启动路径包含：

  ```js
  if (app.isPackaged || process.env.DSH_DESKTOP_DEV_APP === "1") app.setAsDefaultProtocolClient("dsh");
  ```

  解包后的应用 `app.isPackaged` 为真，启动时会在 HKCU 注册/更新 `dsh://` 协议处理器，且没有环境变量或命令行开关可在打包态跳过。
- **当前注册表值（只读核对）**：`HKCU:\Software\Classes\dsh\shell\open\command` 的默认值为 `"D:\AI\DeepSeek Harness\DeepSeek Harness.exe" "%1"`。若启动临时解包版，会把日常 `dsh://` 处理器改写到临时 exe，属于修改用户环境；本机没有注册表虚拟化/沙箱可隔离（见下）。
- **本机隔离条件复核**：当前用户无提升权限（Administrators 为 deny-only）；Windows Sandbox/可选功能查询提示“请求的操作需要提升”；`vmms`（Hyper-V 服务）不存在；VirtualBox 7.2.22 存在但 `VBoxManage list vms` 返回 `E_ACCESSDENIED (0x80070005)`；日常 `DeepSeek Harness.exe`（0.3.0-rc.2）仍在当前交互会话运行。无法提供独立的注册表/桌面会话隔离。
- **未执行**：没有启动解包后的 `DeepSeek Harness.exe`，没有执行安装器，没有写入注册表，没有触碰日常 install/profile；Desktop 空白基线未确认。

## 3. 电脑控制通道检查

- 按 `orca-computer-use` 指引解析 CLI：`ORCA_CLI_COMMAND` 未设置，`orca` 不在 PATH，但本机存在 `<USER_HOME>\AppData\Local\Programs\Orca\resources\bin\orca.cmd`。
- `orca.cmd --help` 可用（输出命令列表）；`orca.cmd status --json` 返回 `app.running=false`、`runtime.state="not_running"`、`runtime.reachable=false`、`graph.state="not_running"`（启动日志有 crashpad `CreateFile: 拒绝访问 (0x5)`）。
- 因 Desktop 启动已被注册表副作用阻断，未运行 `orca open`/启动 Orca runtime（会把 Orca 窗口带到用户前台）；当前没有可用的已运行电脑控制 runtime。即使启动 Orca，也无法绕过上述注册表写入。

## 4. 状态与最小解除条件

| 项 | 状态 | 说明 |
| --- | --- | --- |
| 官方 rc.4 安装包/解包 exe/app.asar 可信性与版本 | PASS | 签名 Valid；安装包与内嵌包均为 0.3.0-rc.4；Node 24.22.3 |
| Desktop rc.4 空白基线（电脑控制） | BLOCKED / NOT_RUN | 启动会写 HKCU `dsh://` 协议处理器；无独立注册表/会话隔离环境 |
| Desktop 插件安装/入口/最小路径/卸载 | NOT_RUN | 依赖空白基线和通过审计的远端分发 SHA |
| Web 隔离宿主保留 | 保留 | `<TEMP>\dsh-mHnPi7\werden-qa-rc4-web`（宿主进程已停，端口 9684 已关闭；前缀/临时 DSH_HOME/缓存保留） |

最小解除条件（需要用户或平台提供其一）：

1. **推荐**：提供一台独立的 Windows 测试机/VM，或启用可用的 Windows Sandbox/独立 Windows 测试用户会话；在其中安装官方 rc.4（或解包到临时目录），使用临时 `DSH_HOME` 与独立 userData，并允许运行已授权的 GUI/电脑控制。
2. 提供可用的 Orca runtime 或其它已批准的 GUI 控制工具（独立环境内）；用于确认空白 Desktop 基线和后续插件安装验收。
3. 若必须在当前会话测试，需要用户明确批准临时修改 HKCU `dsh://` 协议处理器并接受备份/恢复方案（且停止日常 Desktop 进程）；这不满足“所有写入限于临时目录”，默认不做。

## 5. 命令与输出摘录

- `Get-AuthenticodeSignature <extracted DeepSeek Harness.exe>` → `Status=Valid`、签名者 Hangzhou DeepSeek Artificial Intelligence Co., Ltd.、`FileVersion=0.3.0-rc.4`。
- `app.asar` 解析 → `@deepseek-ai/dsh-desktop 0.3.0-rc.4`、`@deepseek-ai/dsh 0.3.0-rc.4`、`dsh-desktop-host 0.3.0-rc.4`、`release={"version":"0.3.0-rc.4","hostProtocolVersion":5,"nodeVersion":"24.22.3","pnpmVersion":"11.28.5"}`。
- `app.asar/lib/main.js` 匹配 → `if (app.isPackaged || process.env.DSH_DESKTOP_DEV_APP === "1") app.setAsDefaultProtocolClient("dsh");`。
- 注册表只读查询 → `HKCU:\Software\Classes\dsh\shell\open\command` 默认值 `"D:\AI\DeepSeek Harness\DeepSeek Harness.exe" "%1"`。
- `VBoxManage list vms` → `E_ACCESSDENIED (0x80070005)`；Windows 可选功能查询 → “请求的操作需要提升”。
- `orca.cmd status --json` → `app.running=false`、`runtime.state=not_running`、`reachable=false`。
