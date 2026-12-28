# Web 端真实宿主验收：GitHub 固定分发源安装（2026-12-21）

- **执行时间**：2026-12-21 09:32–10:05（Asia/Shanghai）
- **验收结论**：**FAIL**。固定私有 GitHub 分发源在隔离 Web profile 中安装成功、插件行/入口激活成功、刷新与宿主重启后安装仍在、卸载与数据保留成功；但进入科研工作台时出现真实运行错误 `cannot get property "connection.authentication" without inject（BRIDGE_ERROR）`，`/werden/api/snapshot` 与 `/werden/api/pdf-worker` 返回 500，最小科研路径未能执行。Desktop 保持 `BLOCKED / NOT_RUN`。

## 1. 来源、宿主与隔离环境

| 项 | 值 |
| --- | --- |
| 安装 spec（唯一来源） | `github:YangAeronautics/Werden-Science-Distribution#b57721396959c58015cdd502a9efd8b7f31f64f4` |
| 分发提交 | `b57721396959c58015cdd502a9efd8b7f31f64f4`（profile `package.json`、`pnpm-lock.yaml` 均解析到该 commit） |
| 源码提交（发布与运维交付映射） | `64882e37b7c9b9d2bc02db62acb9dec699e0f348` |
| DSH 宿主 | 官方 npm `@deepseek-ai/dsh@0.3.0-rc.4`（隔离前缀） |
| Node | 官方 Desktop 自带 Node `v24.22.3` |
| pnpm | 官方 Desktop 自带 pnpm `11.28.5`（临时 wrapper；独立 `pnpm-store`/`pnpm-cache`） |
| 隔离根目录 | `<TEMP>\dsh-mHnPi7\werden-qa-rc4-web` |
| 临时 `DSH_HOME` | `<root>\dsh-home` |
| 隔离 Web profile | `werden-qa-web`（由 `web` 模板新建；非日常 profile） |
| 插件数据根 | `<root>\science-root`（经临时 profile `cordis.patch.yml` 的 `werden-workspace.dataRoot` 显式指向） |
| 浏览器 | Chrome DevTools MCP 独立浏览器上下文（`werden-qa-web-plugin` / `werden-qa-web-plugin2` / `werden-qa-web-after-uninstall`） |
| 凭据处理 | 使用本机已授权的 Git 凭据助手（gh keyring）；未把凭据写入 URL，未打印令牌；提权仅用于 `dsh plugin add/remove` 调用 pnpm/git 子进程，所有写入限隔离临时目录与临时 profile |

## 2. 验收状态表

| 阶段 | 状态 | 关键收据 |
| --- | --- | --- |
| 真实 `dsh plugin --profile werden-qa-web add <spec>` 安装 | **PASS** | 退出码 0；`+ @werden-science/dsh-science 0.1.0`；`Done in 9m 28.4s using pnpm v11.28.5` |
| profile 依赖/锁文件来源核对 | **PASS** | `package.json` 依赖为 `git+https://github.com/YangAeronautics/Werden-Science-Distribution.git#b5772139...`；`dsh.profile.bundles` 增加 `@werden-science/dsh-science`；lockfile resolution commit `b5772139...` |
| 插件数据根隔离 | **PASS（配置后）** | 首次启动默认回退 `~/WerdenScience` 报 `attempt to write a readonly database`（13 entries did not activate）；将 `werden-workspace.dataRoot` 指向临时 `science-root` 后再次启动无告警，DB 建于临时目录 |
| 宿主启动与插件行激活 | **PASS** | 第二次启动日志仅有 `dsh web: http://127.0.0.1:1553/?token=<REDACTED>` 与模型目录日志；无 `skipping profile bundle` / `disabling profile plugin` / `dsh: warning`；左下角入口按钮出现 |
| 浏览器进入科研工作台 | **FAIL** | 点击入口后显示 `cannot get property "connection.authentication" without inject（BRIDGE_ERROR）`；`/werden/api/snapshot`、`/werden/api/pdf-worker` 均 HTTP 500，响应体 `{"code":"BRIDGE_ERROR","message":"cannot get property \"connection.authentication\" without inject"}`；点击“重试”仍失败 |
| 最小科研路径（真实工具调用与产物） | **NOT_RUN（被 FAIL 阻塞）** | 工作台未能加载，未产生任何工具调用或科研产物；未用截图/模拟替代 |
| 浏览器刷新持久化 | **PASS（仅安装/入口）** | reload 后“科研工作台”入口仍在；刷新期间仍出现 2 次 500（同一 bridge 故障） |
| 宿主完整重启持久化 | **PASS（仅安装/入口）** | 停止并重启隔离宿主后入口仍在；再次进入工作台复现同一 `BRIDGE_ERROR`（见 §3.4） |
| 卸载清理 | **PASS** | `dsh plugin --profile werden-qa-web remove @werden-science/dsh-science` 退出码 0，`Done in 13.2s using pnpm v11.28.5`；profile 依赖与 bundle 移除；lockfile 无 werden 条目；无残留包（`@werden-science` 与 `.pnpm` 为空目录） |
| 卸载后宿主复原 | **PASS** | 重启日志无 skipped/disabled/告警；浏览器 DOM 检查 `hasWerdenEntry=false`、`hasWerdenRoot=false`、`hasWerdenStyle=false`；原生界面恢复 |
| 卸载数据保留 | **PASS** | 卸载及干净重启前后 `science-root` 11 个文件（含 `manifest.json`、`werden.db`、`werden.db-wal`、`telemetry.db`）逐文件 SHA-256 完全一致，`Compare-Object` 无差异；`manifest.json` rootId `82111e1d-04cd-485b-ad3b-9b65def532f0` 保留 |
| Desktop 安装/验收 | **BLOCKED / NOT_RUN** | 独立 Windows 测试环境未提供；不得以 Web 结果替代 |

## 3. 关键命令与输出

### 3.1 安装（提权执行一次，隔离前缀/缓存/store）

```powershell
node.exe <root>\host\node_modules\@deepseek-ai\dsh\lib\bin.js plugin --profile werden-qa-web add `
  'github:YangAeronautics/Werden-Science-Distribution#b57721396959c58015cdd502a9efd8b7f31f64f4' `
  --store-dir <root>\pnpm-store --cache-dir <root>\pnpm-cache
```

输出（`plugin-add-werden-qa-web.log`）：

```text
dependencies:
+ @werden-science/dsh-science 0.1.0

Done in 9m 28.4s using pnpm v11.28.5
```

退出码：`0`。安装后 profile `package.json`：

```json
{
  "dependencies": {
    "@werden-science/dsh-science": "git+https://github.com/YangAeronautics/Werden-Science-Distribution.git#b57721396959c58015cdd502a9efd8b7f31f64f4"
  },
  "dsh": { "profile": { "bundles": ["@deepseek-ai/dsh-base", "@deepseek-ai/dsh-web-app", "@werden-science/dsh-science"] } }
}
```

### 3.2 启动与激活

- 首次启动（未设 dataRoot）：日志出现 `dsh: warning: 13 entries did not activate`，`werden-workspace (@werden-science/dsh-workspace): Error: attempt to write a readonly database`，其余 12 个条目 pending；未写用户日常数据根（沙箱只读拒绝）。
- 在临时 profile `cordis.patch.yml` 设置：

```yaml
- id: werden-workspace
  config:
    dataRoot: '<TEMP>\dsh-mHnPi7\werden-qa-rc4-web\science-root'
```

- 再次启动（`web-host-plugin3.log`）：

```text
dsh web: http://127.0.0.1:1553/?token=<REDACTED>
[llm-deepseek-api-key] model listing from https://api.deepseek.com/models loaded 2 model(s), skipped 0 row(s)
```

无 `skipping profile bundle`、`disabling profile plugin` 或 `dsh: warning`。临时 `science-root\.werden\` 生成 `werden.db`、`manifest.json`、insights `telemetry.db` 等。

### 3.3 浏览器进入科研工作台（失败）

- 浏览器（隔离上下文 `werden-qa-web-plugin`）打开 `http://127.0.0.1:1553/`，关闭“预览版说明”后页面左下角出现按钮 **科研工作台**；点击后进入科研工作台外壳，但主区域显示：

```text
cannot get property "connection.authentication" without inject（BRIDGE_ERROR）
[重试]
```

- 页面上下文直接请求接口返回：

```json
{"snapshotStatus":500,"snapshotBody":"{\"code\":\"BRIDGE_ERROR\",\"message\":\"cannot get property \\\"connection.authentication\\\" without inject\"}","pdfStatus":500,"pdfBody":"{\"code\":\"BRIDGE_ERROR\",\"message\":\"cannot get property \\\"connection.authentication\\\" without inject\"}"}
```

- 网络记录：`GET /werden/api/pdf-worker [500]`、`GET /werden/api/snapshot [500]`；控制台记录多次 `Failed to load resource: the server responded with a status of 500`（进入工作台时 14 次，重试后继续增加）；截图 `workbench-bridge-error.png`（93,949 字节，临时目录，脱敏）。
- 定位线索（只读代码核对，未修改代码）：安装包 `dsh-bridge/lib/index.js` 的 HTTP 处理器执行 `const connection = ctx.get("connection"); const admission = connection.admit(req);`（约 12467–12468 行），其插件 `inject` 列表含 `"connection"` 但不含 `"connection.authentication"`。DSH `0.3.0-rc.4` 的 `@deepseek-ai/dsh-client-connection` 将认证注册表作为独立嵌套服务 `connection.authentication`（`HostConnectionService` 通过 `ctx["connection.authentication"]` 访问）；Cordis 对未 inject 的嵌套服务访问抛出上述错误。需研发工程复核是否在 `dsh-bridge` 的 `inject` 增补 `connection.authentication` 或改用 DSH 0.3 认可的请求入口；本证据不宣称修复方案已验证。

### 3.4 刷新与宿主重启

- 浏览器 reload 后左侧“科研工作台”入口仍在（同时记录 2 次 500，同一 bridge 故障）。
- 停止宿主（端口 1553 关闭）并以相同隔离 profile/`DSH_HOME` 重启（`web-host-plugin4.log`，端口 6628），无 skipped/disabled/告警；打开页面后入口仍在；点击入口再次出现同一 `BRIDGE_ERROR`，点击“重试”仍失败。

### 3.5 卸载、复原与数据保留

```powershell
node.exe <root>\host\node_modules\@deepseek-ai\dsh\lib\bin.js plugin --profile werden-qa-web remove `
  '@werden-science/dsh-science' --store-dir <root>\pnpm-store --cache-dir <root>\pnpm-cache
```

输出（`plugin-remove-werden-qa-web.log`）：

```text
dependencies:
- @werden-science/dsh-science 0.1.0

Done in 13.2s using pnpm v11.28.5
```

- 退出码 `0`；profile `package.json` 的 `dependencies` 已移除，`dsh.profile.bundles` 仅剩 `@deepseek-ai/dsh-base`、`@deepseek-ai/dsh-web-app`；`pnpm-lock.yaml` 中 `werden-science`/`b5772139` 匹配数为 0；`node_modules/@werden-science` 与 `.pnpm` 无包条目（空目录）。
- 恢复测试用 `cordis.patch.yml` 为 `[]` 后重启宿主（`web-host-after-uninstall.log`）：日志仅 URL 与模型目录加载，无告警。
- 浏览器（独立上下文 `werden-qa-web-after-uninstall`）检查：`hasWerdenEntry=false`、`hasWerdenRoot=false`、`hasWerdenStyle=false`，按钮列表恢复为原生 DSH 入口（新建会话、插件、自动化任务、选择工作区、标准模式等）。
- 数据保留：`science-root` 卸载前 11 个文件与卸载+干净重启后 11 个文件 SHA-256 全量一致（`Compare-Object` 为空）；`manifest.json` 的 `rootId` 保持不变。

## 4. 证据文件（临时目录，仓外保留）

- 根目录：`<TEMP>\dsh-mHnPi7\werden-qa-rc4-web`
- 日志：`plugin-add-werden-qa-web.log`、`plugin-remove-werden-qa-web.log`、`web-host-plugin.log`（首次 dataRoot 失败）、`web-host-plugin3.log`、`web-host-plugin4.log`、`web-host-after-uninstall.log`
- 数据保留基线：`science-root-before-uninstall.txt`
- 截图：`workbench-bridge-error.png`（工作台错误）、`clean-web-baseline.png`（未装插件基线，昨日）
- 隔离环境保留：`host/`、`dsh-home/`、`pnpm-store/`、`pnpm-cache/`、`science-root/`（宿主已停止，端口已关闭）

## 5. 阻塞与下一步

1. **Web 发布阻断（FAIL）**：DSH `0.3.0-rc.4` 下进入科研工作台触发 `connection.authentication without inject（BRIDGE_ERROR）`，`/werden/api/snapshot` 与 `/werden/api/pdf-worker` 500；需研发工程修复并产出新的固定分发提交/源码提交，随后重新走完整 Web 安装、入口激活、最小科研路径、刷新/重启持久化与卸载验收。
2. **最小科研路径（NOT_RUN）**：因工作台加载失败未执行真实工具调用/产物；待修复后必须重新验证，不得以截图或模拟替代。
3. **Desktop（BLOCKED / NOT_RUN）**：独立 Windows 测试环境未就绪；保持独立验收，不以 Web 结果替代。
4. 首次启动默认回退 `~/WerdenScience` 的行为在本次沙箱内因只读被拒绝；隔离验收已通过临时 profile `dataRoot` 指向临时目录。正式用户环境下的数据根行为不以此处的隔离配置为结论。

> 本轮仅新增本证据文档，未修改业务代码、未改用户日常 profile/安装、未发布、未创建 tag/Release。
