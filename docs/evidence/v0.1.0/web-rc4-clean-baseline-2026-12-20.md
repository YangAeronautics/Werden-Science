# 隔离环境准备：DSH 0.3.0-rc.4 Web 基线与 Desktop 安装包核验（2026-12-20）

- **执行时间**：2026-12-20 18:35–19:00（Asia/Shanghai）
- **执行范围**：独立临时前缀、独立 npm 缓存、临时 `DSH_HOME`/profile/科研数据根；仅做环境准备与未装插件基线核验。**未安装任何 Werden-Science 插件，未使用候选源码/旧包/本地样本替代分发产物。**
- **当前结论**：Web 隔离宿主已就绪并通过干净基线检查（`PASS`，仅环境基线）；Desktop 官方 rc.4 安装包签名/哈希已核验（`PASS`），但本机没有安全可用的独立 Windows 测试环境，Desktop 空白基线 `BLOCKED` / 未执行；正式双端插件安装 `NOT_RUN`，等待通过分发内容与许可审计的远端分发 SHA。

## 1. Web 隔离宿主（DSH 0.3.0-rc.4）

### 环境与身份

| 项 | 值 |
| --- | --- |
| 隔离根目录（仓外） | `<TEMP>\dsh-mHnPi7\werden-qa-rc4-web`（保留，未删除） |
| 宿主来源 | 官方 npm registry：`@deepseek-ai/dsh@0.3.0-rc.4`（665 packages） |
| 隔离缓存/配置 | `<root>\npm-cache`、`<root>\npmrc`（仅指向 `https://registry.npmjs.org/`；未读取或修改用户 npm 配置/凭据） |
| 运行时 Node | 官方 Desktop 自带 Node `v24.22.3`（`D:\AI\DeepSeek Harness\resources\runtime\primary-runtime\dependencies\node\bin\node.exe`），未改 PATH |
| 隔离 `DSH_HOME` | `<root>\dsh-home`；已移除/覆盖进程中 DS Bot 的 `DSH_PROFILE`/`DSH_PROFILE_DIR`/`DSH_SESSION_ID` 等环境变量 |
| 隔离 profile | `<root>\dsh-home\profiles\web`（由官方模板自动初始化） |
| 科研数据根 | `<root>\science-root`（未配置任何用户真实资料） |
| 安装方式说明 | 受限沙箱内 npm lifecycle 脚本 `spawn` 返回 `EPERM`，故以 `--ignore-scripts` 完成安装；宿主可启动且 UI/插件页可用，依赖生命周期脚本的原生能力未在本证据中验证 |

### 命令与结果

1. 安装（隔离目录、隔离缓存）：
   - `npm.cmd install --no-audit --no-fund --ignore-scripts --prefer-offline @deepseek-ai/dsh@0.3.0-rc.4`
   - 结果：`added 665 packages in 7m`，退出码 `0`；有 `EBADENGINE` 警告（npm 进程运行在 PATH Node `v24.14.0`），实际运行时使用 Node `v24.22.3`。
2. 版本确认：
   - `<node24.22.3> <root>\host\node_modules\@deepseek-ai\dsh\lib\bin.js --version` → 输出 `0.3.0-rc.4`，退出码 `0`。
3. 启动隔离 Web 宿主：
   - `node <bin> --profile web --host 127.0.0.1 --port 0 --no-open`（`DSH_HOME=<root>\dsh-home`）
   - 输出：`dsh web: http://127.0.0.1:9684/?token=<REDACTED>`（日志中的一次性本地 token 已脱敏）。
   - 宿主日志另有一条外部模型目录探测超时后降级：`[llm-deepseek-api-key] model listing from https://api.deepseek.com/models failed (LlmError: ... timed out after 5000 ms); using the bundled catalog`；未输入任何密钥或账号凭据。
4. 干净 Web 基线验证（Chrome DevTools MCP，独立浏览器上下文 `werden-qa-rc4-clean`）：
   - 页面标题 `DeepSeek Harness`；关闭首次“预览版说明”弹窗后正常显示干净主界面（“探索未至之境”“选择工作区”“标准模式”等）；脱敏截图保存在临时证据目录 `<TEMP>\dsh-mHnPi7\werden-qa-rc4-web\clean-web-baseline.png`（154,316 字节；本轮沙箱禁止从会话向仓库目录复制二进制，故未入库；截图不含登录 URL、令牌或个人信息）。
   - DOM 断言结果：`hasWerdenEntry=false`、`hasWerdenRoot=false`、`hasWerdenStyle=false`、`hasWerdenText=false`、`hasResearchWorkbenchText=false`。
   - 点击“插件”进入插件页：加载完成 `插件 / 安装、启用和配置插件`，显示“内置插件配置”“实验性插件”，`addPluginButtonEnabled=true`，无任何 Werden 插件条目；页面检查 `hasWerdenText=false`。
   - 控制台：启动初期出现 1 条 `[connection] generation is still not ready after 3000ms` 警告（后端 generation 初始化较慢；期间 API POST 处于 pending），随后 API 返回 `200`、插件页完整加载；未观察到 error 级消息。注：首轮打开时曾因模型目录网络探测等待导致页面响应延迟。
5. profile 核对：
   - `<root>\dsh-home\profiles\web\package.json`：`dependencies: {}`；`dsh.profile.bundles` 仅 `@deepseek-ai/dsh-base`、`@deepseek-ai/dsh-web-app`；profile 文件中 `werden` 匹配数为 `0`。
6. 收尾：
   - 关闭隔离浏览器页面；停止隔离 Node 宿主进程（端口 `9684` 已确认关闭）；临时环境目录保留以便后续正式安装验收；未改动用户日常 profile、DS Bot 状态或宿主安装目录。

### 结论与限制

- **PASS（仅环境基线）**：官方 `@deepseek-ai/dsh@0.3.0-rc.4` 在独立临时前缀 + 临时 `DSH_HOME` + 独立浏览器上下文中可启动，浏览器可打开未安装插件的干净 Web 基线并完成插件页加载。
- **NOT_RUN**：插件安装/激活/入口/最小科研路径/卸载尚未执行——当前没有通过分发内容与许可审计的远端分发 SHA；不得以源码树、旧包或本地样本代替。
- 本证据不能证明任何 Werden 插件行为或兼容性，也不能替代 Desktop 证据。

## 2. Desktop 0.3.0-rc.4 安装包与独立环境核验

### 官方安装包可信性（只下载到临时目录核验，未安装、未运行）

| 项 | 结果 |
| --- | --- |
| 来源 | 官方更新源 `https://download.deepseek.com/dsh-desk/feeds/win-x64/stable.yml`（develop/nightly 同为该版本） |
| 安装包 URL | `https://download.deepseek.com/dsh-desk/bin/win-x64/stable/deepseek-harness-0.3.0-rc.4-win-x64.exe` |
| 字节数 | `312770288`（与 feed 一致） |
| SHA-512（base64） | `v17xQYa8xEJT+McY7D4PJmrMO/Rz+R2h447gAtECY1OVO8AWh10tzFqEKc9I43Xhi7uU5r9MXpazyGZEAhls2A==`（与 feed 一致） |
| Authenticode | `Status=Valid`；签名者 `CN="Hangzhou DeepSeek Artificial Intelligence Co., Ltd."`；颁发者 `GlobalSign GCC R45 EV CodeSigning CA 2020`；时间戳 `DigiCert SHA256 RSA4096 Timestamp Responder 2026 1`；证书链构建 `True` |
| 文件版本 | `FileVersion=0.3.0-rc.4`、`ProductVersion=0.3.0-rc.4`、`ProductName=DeepSeek Harness` |
| 安装包内嵌元数据 | 解出 `resources/runtime/primary-runtime/runtime.json`：`desktopVersion: 0.3.0-rc.4`、`platform: win32`、`arch: x64`、`node: 24.22.3`、`pnpm: 11.28.5` |
| 临时文件 | `<TEMP>\dsh-mHnPi7\werden-qa-rc4-desktop\deepseek-harness-0.3.0-rc.4-win-x64.exe`（保留）；仅用 7-Zip 解出元数据，未运行安装器或应用 |

### 独立 Windows 测试环境检查结果（只读）

- 当前用户为 `<HOST>\<USER>`（普通本地账号），`BUILTIN\Administrators` 在令牌中为 deny-only（无提升权限）；查询 Windows Sandbox/可选功能返回“请求的操作需要提升”。
- `vmms`（Hyper-V 管理服务）不存在；未发现 Hyper-V 可用 VM。
- VirtualBox `7.2.22r175245` 已安装，但 `VBoxManage list vms` / `list runningvms` 均报错 `E_ACCESSDENIED (0x80070005), component VirtualBoxClientWrap`，无法访问/创建独立 VM。
- 本机官方 Desktop 仅安装 `0.3.0-rc.2`，且运行在当前用户日常交互会话中；升级/覆盖为 `0.3.0-rc.4` 属于禁止的日用环境修改。没有可用的第二独立 Windows 桌面会话/虚拟机/沙箱；也未发现可用的独立计算机控制通道（`orca` CLI 不在 PATH）。
- 因此**未安装、未启动** Desktop 0.3.0-rc.4，也未通过电脑控制确认 Desktop 空白基线——没有满足“安全隔离”的条件。

### 结论与确切阻碍

- **PASS**：官方 Desktop 0.3.0-rc.4 Windows x64 安装包来源、哈希、数字签名、版本及内嵌运行时元数据核验通过。
- **BLOCKED / NOT_RUN**：Desktop 干净基线验收未执行。确切阻碍：① 无提升权限，Windows Sandbox/Hyper-V 不可用；② VirtualBox 存在但无权访问/无可用 VM；③ 仅当前日常交互会话，安装 rc.4 会覆盖日用环境；④ 缺安全独立的 GUI/电脑控制通道。解除条件：提供可用的独立 Windows 环境（VM、独立会话或经批准的隔离测试机），或由负责人明确授权在备份/可回滚前提下处理 Desktop 测试环境。
- **NOT_RUN**：Desktop 插件安装/激活/入口/最小科研路径/卸载，以及 Web 的插件安装与验收，均等待通过分发内容与许可审计的远端分发 SHA；当前不拿源码树 `f33f6d58`、旧包或本地样本替代。

## 3. 状态汇总

| 项目 | 状态 | 依据 |
| --- | --- | --- |
| 官方 rc.4 Web 隔离宿主安装与启动（临时前缀/缓存/DSH_HOME） | PASS | 版本 `0.3.0-rc.4` 输出、宿主启动日志、临时 profile |
| Web 干净基线（未装插件）浏览器控制确认 | PASS | 独立浏览器上下文 DOM 断言 + 截图 `web-rc4-clean-baseline-2026-12-20.png` |
| 官方 Desktop rc.4 安装包可信性（哈希/签名/版本） | PASS | SHA-512 与 feed 一致、Authenticode Valid、runtime.json |
| Desktop 独立 Windows 测试环境与空白基线 | BLOCKED / NOT_RUN | 无提升权限、无可用 VM/沙箱、日常 Desktop 运行中、无隔离 GUI 通道 |
| 双端插件安装/重启/入口/最小科研路径/卸载回归 | NOT_RUN | 尚无通过分发内容与许可审计的远端分发 SHA |

## 4. 下一步

1. 等发布与运维交付通过内容与许可审计的远端分发 SHA（`github:<owner>/<repo>#<40位SHA>`）后，在已就绪的隔离 Web 前缀/临时 `DSH_HOME` 中执行真实安装、重启/刷新、入口激活、最小科研路径与卸载验收并单独留证。
2. Desktop 侧先补齐安全独立的 Windows 测试环境（VM/独立会话/经批准测试机），再安装官方 rc.4 并通过宿主插件页面/`plugin_manager` 验证空白基线及后续插件安装；不得以 Web 结果替代，也不得改动用户日常 Desktop。
3. 兼容区间验证仍从 `0.3.0-rc.4` 目标版本开始，目标通过后再按版本顺序向下验证，遇首个不兼容版本停止。
