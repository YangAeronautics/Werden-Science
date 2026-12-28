# r2 固定分发双端最终复验：Web / Desktop（2026-12-21）

- **执行时间**：2026-12-21 15:30–15:53（Asia/Shanghai）。
- **固定来源（唯一安装来源）**：
  - 安装 spec：`github:YangAeronautics/Werden-Science-Distribution#f34db87dd1a297b3cf8d916da2f8d0f6e44fef96`
  - 分发提交：`f34db87dd1a297b3cf8d916da2f8d0f6e44fef96`
  - 源码提交（`github-bundle-source.json` 实测）：`dfe9cced1f2c21490e8bf8fb11db45bfad180228`
  - 目标宿主：官方 DSH `0.3.0-rc.4`
- **模型**：项目离线脚本模型 `scripts/scripted-science-model.mjs`（SHA-256 `8223F518621C87DCE95434560859399DD818C0F56377AF8F4C5E95EA2CC3196C`），**测试替身，不是外部真实模型**；外部真实模型仍 `EXTERNAL_REQUIRED`。
- **总体结论（严格判定）**：
  - **Web**：安装/重启/入口、点击进入课题（`uiSession.sessionStatus` 修复）、自定义 Preset 加载（`tool-todo` 修复）与无新 `preset-rejected`、工作台最小科研路径（脚本模型工具链/产物/锚点）、返回 DSH 复原、刷新与冷重启持久化、卸载与数据保留、用户根未触碰，**全部 PASS**；`object-decisions` 浏览器能力 **PASS**。
  - **Desktop**：官方插件页安装/启用、重启激活、点击进入课题、自定义 Preset 加载与无新 `preset-rejected`、工作台最小科研路径（脚本模型工具链/产物/锚点）、返回 DSH 复原、刷新与冷重启持久化、官方插件页卸载与数据保留、日常环境恢复、用户根未触碰，**全部 PASS**；但**Desktop 应用内 `object-decisions` 能力 FAIL**（见 §5）。
  - **r2 发布门槛**：按本轮“含 Desktop `object-decisions` 能力”的全项要求，**r2 未达到最终放行门槛（未全项 PASS）**；除该子项外其余阶段 1 双端验收项均 PASS。建议在研发修复 Desktop `object-decisions` 同源判定或负责人明确接受为 Desktop 已知限制之前，不创建 `v0.1.0-r2` tag/Release。本轮质量未创建 tag/Release、未改已发布 `v0.1.0` 资产、未 npm publish。

## 1. 隔离环境与 pnpm store 纠正

| 项 | Web | Desktop |
| --- | --- | --- |
| 隔离根 | `<TEMP>\werden-r2-web`（全新） | `<TEMP>\werden-r2-desktop`（全新） |
| 宿主 | 隔离前缀官方 `@deepseek-ai/dsh@0.3.0-rc.4` | 受控官方 rc.4 应用 `<TEMP>\werden-w33-controlled\rc4-app\DeepSeek Harness.exe` |
| `DSH_HOME` / profile | `<web>\dsh-home` / `profiles\web` | `<desktop>\dsh-home` / `profiles\desktop` |
| 数据根 | `<web>\science-root`（`werden-workspace.dataRoot` 指向） | `<desktop>\science-root` |
| 文献导入目录 | `<web>\imports\scripted.pdf`（629 B 合成 PDF） | `<desktop>\imports\scripted.pdf`（同一 fixture 副本） |
| pnpm store（实测） | `<web>\pnpm-store\v11`（`--store-dir` 指定） | `<desktop>\pnpm-store\v11`（`pnpm_config_store_dir` 指定） |
| Node / pnpm | Node `v24.22.3` / pnpm `11.28.5` | 官方 Desktop 运行时 Node `v24.22.3` / pnpm `11.28.5` |
| 控制方式 | Chrome DevTools MCP 独立上下文 `werden-r2-web` | 受控实例 CDP `127.0.0.1:9225`（真实 UI/DOM 输入） |

- 两次安装日志/操作日志均显示使用各自临时隔离 store（`...\werden-r2-web\pnpm-store\v11` 与 `...\werden-r2-desktop\pnpm-store\v11`），未回退默认用户 store。
- Web 卸载需同时传 `--store-dir`/`--cache-dir`；首次仅执行 `plugin remove` 因 `ERR_PNPM_UNEXPECTED_STORE` 失败（未改动 profile），补齐隔离 store 参数后成功。已记录为 pnpm 11 store 隔离操作注意事项。
- 两端的离线脚本模型测试夹具仅放在临时 profile 的 `node_modules`，用于验证脚本替身最小路径；不属于产品分发内容。

## 2. Web 端验收（r2 候选）

**命令与安装收据**（`<web>\install.log`）：

```powershell
node.exe <host>\lib\bin.js plugin --profile web add `
  github:YangAeronautics/Werden-Science-Distribution#f34db87dd1a297b3cf8d916da2f8d0f6e44fef96 `
  --store-dir <web>\pnpm-store --cache-dir <web>\pnpm-cache
```

```text
dsh: initialized profile web at <TEMP>\werden-r2-web\dsh-home\profiles\web
Content-addressable store is at: <TEMP>\werden-r2-web\pnpm-store\v11
+ @werden-science/dsh-science 0.1.0
Done in 2m 41.9s using pnpm v11.28.5
INSTALL_EXIT=0
```

- profile `package.json` 依赖固定 spec；lockfile tarball 为 `codeload.github.com/.../tar.gz/f34db87d...`；`github-bundle-source.json` 源码 `dfe9cced...`。
- 宿主启动日志仅 `dsh web: http://127.0.0.1:<port>/?token=<REDACTED>`；无 `skipping profile bundle` / `disabling profile plugin`。

| 验收项 | 状态 | 证据 |
| --- | --- | --- |
| 真实安装（隔离 store） | **PASS** | exit 0；2m 41.9s；store 在 `<web>\pnpm-store\v11` |
| 启动/重启激活 | **PASS** | 首次启动、冷重启 1（加载自定义 Preset）、冷重启 2（最小路径后持久化）、卸载后启动均有日志；无 skipped/disabled/dsh warning |
| 工作台进入、课题列表 | **PASS** | 点击“科研工作台”进入“全部课题”，显示“r2 离线脚本最小科研路径 1 个科研会话 · 1 个产物” |
| **点击课题进入**（`uiSession` 修复） | **PASS** | 点击课题后正常进入工作台对话页；无 `cannot get property "uiSession.sessionStatus" without inject`；打印 `R2 自定义复核` 预设按钮 |
| **自定义 Preset 加载 / 无新 preset-rejected**（`tool-todo` 修复） | **PASS** | 临时 dataRoot 首次启动经 `workspace.agents.save` 种入自定义 Preset `werden-r2-reviewer`（克隆 `werden-ideation`，`kind:'custom'`, `runtime:'dsh-native'`）；冷重启后 `/werden/api/snapshot` 的 `presets` 含 `werden-r2-reviewer`；DB `events` 中 `preset-rejected` 计数 **0**；工作台预设条出现“R2 自定义复核” |
| **object-decisions 浏览器能力**（`isResearchBrowser` 修复） | **PASS** | 浏览器同源 `GET /werden/api/sessions/62289a7c-.../object-decisions` 返回 **200** `{"pending":[],"receipts":[]}`；`GET /werden/api/sessions/62289a7c-...` 的 `capabilities` 含 `objectDecisions:true` |
| **工作台最小科研路径（离线脚本模型）** | **PASS（脚本替身）** | 从课题对话输入框发送 `请调研随附的测试论文：第 1 页对于证据版本说了什么？请给出可核查的报告。`；`harness\receipt.jsonl` 记录 `stream:werden-supervisor` → `werden_dispatch_session` → `stream:werden-literature` → `werden_paper_import` / `werden_paper_fetch_fulltext` / `werden_paper_parse` / `werden_library_search` / `job_output` / `werden_paper_parse_status` / `werden_paper_read` / `werden_survey_report_write` / `werden_report_to_supervisor` → 主管 `reply:text`；无 `error:`；工作台显示主管总结 `主管总结（合成文献）：The cited observation belongs to one immutable version. 来源：werden:survey/8a15c8d1-2a28-479c-bf50-776661338fd1，第 1 页。` |
| 产物/证据锚点读取 | **PASS（脚本替身）** | `GET /werden/api/objects/8a15c8d1-2a28-479c-bf50-776661338fd1/detail?topicId=653eeea6-...&kind=survey&version=1` 返回 200：`address=werden:survey/8a15c8d1-...`，`versions=[1]`，`currentVersion=1`，`audited_published`，`degraded=false`；`report.md` 101 B，SHA-256 `6099934811973297D5314A7E80F1CF074FB80F1C0814947025683B1118C83AF6`，内容 `The cited observation belongs to one immutable version. [[cite:5732590c-ffa7-4fd3-810f-8d45e97e8d49]]`；anchor `werden:anchor/5732590c-...`，`precision=bbox`，`page=1`；`paperId=d2e42042-...`，`parseId=8bcf752f-...` |
| **返回 DSH 复原** | **PASS** | 通过工作台账户菜单“返回 DSH 对话”返回；DOM 断言 `hasWerdenRoot=false`、`werdenRoots=0`、`hasWerdenStyle=false`、`werdenStyles=0`、`entryVisible=true` |
| 刷新持久化 | **PASS** | reload 后原生 DSH 仍在、科研工作台入口可见、会话仍显示同一主管总结与产物 |
| 冷重启持久化 | **PASS** | 停止并重启宿主（新端口）；日志无 skipped/disabled；`/werden/api/snapshot` 返回 200 且 `presets` 含自定义 Preset、topic/bindings 仍在；session 200（6 条消息、最后为主管总结）、object detail 200（report/hash/anchor 不变）；`audit\web-restart-persistence.json` |
| 卸载与清理 | **PASS** | `dsh plugin --profile web remove @werden-science/dsh-science --store-dir <web>\pnpm-store --cache-dir <web>\pnpm-cache` → exit 0，`Done in 6s`；profile `dependencies` 移除、`bundles` 仅剩 `@deepseek-ai/dsh-base`/`@deepseek-ai/dsh-web-app`、lockfile 无 werden 条目 |
| 卸载后原生复原 | **PASS** | 卸载后启动日志干净（仅 URL 与模型目录 `loaded 2`）；浏览器新页面无“科研工作台”入口，原生 DSH 正常；测试夹具被 pnpm 移到 `.ignored`（非产品残留） |
| 卸载数据保留 | **PASS** | 卸载前后 `manifest.json` `FE27746A...`、`object.json` `408AD4C2...`、`versions/1/report.md` 与 `draft/report.md` `60999348...` 全部一致；DB 审计副本 `integrity_check=ok`（topics 1、objects 1、paper 1、parse_runs 2、anchors 2、blocks 2、events 192、preset-rejected 0） |

**Web 关键 ID**：topic `653eeea6-7e87-4659-acc8-acac6bf8b403`；object `8a15c8d1-2a28-479c-bf50-776661338fd1`；supervisor session `62289a7c-8410-4bc8-9b47-70fcb3292db4`；worker session `65af3794-4c28-4226-bae2-3a2aa41f7be9`；manifest rootId `98307ae5-...`（临时数据根）。  
**Web 证据路径**：`<web>\install.log`、`host-first.log`、`host-restart1.log`、`host-restart2.log`、`host-after-uninstall.log`、`harness\receipt.jsonl`、`audit\werden.db`、`audit\web-restart-persistence.json`、`web-workbench-scripted-summary.png`。

## 3. Desktop 端验收（r2 候选，独立证据）

**受控流程与安装**：

- 全新 `DSH_HOME=<desktop>\dsh-home`、`--user-data-dir=<desktop>\user-data`，官方 rc.4 应用由受控解包目录启动；测试前备份 `HKCU\Software\Classes\dsh`（SHA-256 `F32910ED5FD87A9516C9ACB21BD38654892F3C8D88A45D13C2DB1EA3A6EC3992`），暂停日常 Desktop，测试后恢复。
- 安装前已在临时 profile `cordis.patch.yml` 将 `werden-workspace.dataRoot` 指向 `<desktop>\science-root`、`werden-literature.importDirectory` 指向 `<desktop>\imports`（避免 W48 用户根回退写入）。
- **官方 Plugins 页安装**（添加插件 → 输入固定 GitHub spec → 安装）：操作日志 `stage install settled application applied changed true version 0.1.0`；`pnpm.log` 显示 store 为 `<desktop>\pnpm-store\v11`，`Done in 6m 17.7s using pnpm v11.28.5`；随后点击“立即启用”，操作日志 `stage enable settled applied changed true`，profile `bundles` 加入 `@werden-science/dsh-science`；`github-bundle-source.json` 源码 `dfe9cced...`。
- 重启导入脚本夹具后收到 `adapter-registered`/`custom-preset-saved`/`seeded`：topic `48b92698-5135-4e73-a08a-7bf510afa4f3`、object `f65fc163-2b60-4284-bab3-569dcfa327d9`、supervisor `fc1fe6d8-85d1-4145-bdde-08c1f771d28d`、自定义 Preset `werden-r2-reviewer`。再冷重启一次（新端口 `127.0.0.1:9683`）加载自定义 Preset。

| 验收项 | 状态 | 证据 |
| --- | --- | --- |
| Desktop 官方插件页安装/启用 | **PASS** | `operations.jsonl` install settled 15:40:35，bundle enable settled 15:41:18，均 `application:"applied", changed:true`；profile 依赖与 bundle 已写入 |
| 官方 rc.4 启动/重启/激活 | **PASS** | restart1/restart2/restart3 与卸载后重启 stdout/stderr 仅更新检查与 URL/DevTools 行；restart3 与卸载后重启统计 `skipping=0 disabling=0 warning=0` |
| 工作台进入、课题列表 | **PASS** | 点击侧栏“科研工作台”进入“全部课题”，显示“r2 离线脚本最小科研路径 1 个科研会话 · 1 个产物” |
| **点击课题进入**（`uiSession` 修复） | **PASS** | 点击课题正常进入工作台对话页，无 `uiSession.sessionStatus` 异常；页面显示预设条含“R2 自定义复核” |
| **自定义 Preset 加载 / 无新 preset-rejected**（`tool-todo` 修复） | **PASS** | 冷重启后渲染器 `/werden/api/snapshot` 的 `presets` 含 `werden-r2-reviewer`；DB 审计 `preset-rejected` 计数 **0**；工作台出现“R2 自定义复核” |
| 工作台最小科研路径（离线脚本模型） | **PASS（脚本替身）** | 从工作台输入框发送同一问题；receipt 记录 supervisor dispatch → literature `werden_paper_import` / `werden_paper_fetch_fulltext` / `werden_paper_parse` / `werden_library_search` / `job_output` / `werden_paper_parse_status` / `werden_paper_read` / `werden_survey_report_write` / `werden_report_to_supervisor` → 主管 text；工作台显示主管总结 `... 来源：werden:survey/f65fc163-2b60-4284-bab3-569dcfa327d9，第 1 页。` |
| 产物/证据锚点读取 | **PASS（脚本替身）** | Desktop 渲染器 `/werden/api/objects/f65fc163-.../detail?...` 返回 200：`address=werden:survey/f65fc163-...`、`audited_published`、`degraded=false`；`report.md` 101 B，SHA-256 `AA85593399CF1AF87115ECEB9E7D81CF66A99FCDB337BAF5A1B69C33661C6A7B`；anchor `8eb083c9-c144-470b-95a8-e108cdc4d2e9`（`werden:anchor/8eb083c9-...`，`precision=page`，`page=1`，`quote=The cited observation belongs to one immutable version.`；paper `ed596d63-...`，parse `935bf07d-...`） |
| **返回 DSH 复原** | **PASS** | 通过工作台账户菜单“返回 DSH 对话”返回；DOM 断言 `hasWerdenRoot=false`、`werdenRoots=0`、`hasWerdenStyle=false`、`werdenStyles=0`、`entryVisible=true` |
| 刷新持久化 | **PASS** | CDP reload 后 native DSH 正常、入口可见；renderer 读取 detail 200（同一 address/audit/anchor/reportSha）、session 200（7 条消息、最后为主管总结）、snapshot 含自定义 Preset |
| 冷重启持久化 | **PASS** | 停止并重启受控 rc.4（restart3）；`skipping=0 disabling=0 warning=0`；renderer detail 200、session 200（7 条消息）、snapshot 含 `werden-r2-reviewer` |
| 官方插件页卸载 | **PASS** | 插件详情“卸载”→确认弹窗“卸载”；操作日志 `stage remove settled application applied changed true`；profile `dependencies` 移除、`bundles` 仅剩 `@deepseek-ai/dsh-base`/`dsh-web-app`/`dsh-desktop-host`；页面无 Werden Science 插件卡片与“科研工作台”入口 |
| 卸载后原生复原 | **PASS** | 清理测试夹具 patch 行后重启受控应用；stdout/stderr `skipping=0 disabling=0 warning=0`；页面无科研工作台入口、原生 DSH 正常；部署前已保存的 science-root 报告保留 |
| 卸载数据保留 | **PASS** | 卸载后重启前后 `manifest.json` `793804C0...`、`object.json` `D79429B0...`、`versions/1/report.md` 与 `draft/report.md` `AA855933...` 全部一致 |

**Desktop `object-decisions` 能力（isResearchBrowser 修复）—— FAIL**：

- Desktop 渲染器（`dsh-app://app/`）同源 `fetch('/werden/api/sessions/fc1fe6d8-.../object-decisions')` 返回 **403** `{"code":"DECISION_FORBIDDEN","message":"请使用当前宿主工作台中的研究者会话"}`；`GET /werden/api/sessions/fc1fe6d8-...` 的 `capabilities` **没有** `objectDecisions`（仅有 `queueEdit`、`manuscriptSelection`）。
- CDP Network 捕获显示该请求 URL 为 `dsh-app://app/werden/api/.../object-decisions`，请求头仅 `User-Agent`、`Referer: ""`，未携带满足 `isSameOriginDecisionRequest` 的 `Sec-Fetch-Site: same-origin`。
- 对照：直接向同一 Desktop 宿主（`http://127.0.0.1:9683`）用 token 登录 cookie + `Sec-Fetch-Site: same-origin` 请求同一 route → **200**，`pending:[], receipts:[]`，session `capabilities.objectDecisions:true`；不带该 header 的 token cookie 请求 → 403 且 capability 缺失。
- 判读：`isResearchBrowser(peer)` 的 owner/answer Peer 判定本身已修复（Web 200；Desktop token 浏览器 peer + 同源头可 200），但 **Desktop 应用自定义协议 `dsh-app://` 的请求不满足 `isSameOriginDecisionRequest` 的 `sec-fetch-site` 条件**，导致 Desktop 工作台实际拿不到 `objectDecisions` 能力、决定路由 403。该子项本轮标记 **FAIL**；需要研发工程决定修复（如让 Desktop 宿主/桥接请求携带可信同源标记或按 Desktop 协议接纳），或由负责人明确接受为 Desktop 已知限制后再放行。

**Desktop 其他观察**：工作台在脚本替身模型下显示 `模型目录暂未就绪 ... MODEL_CATALOG_UNAVAILABLE`，但最小科研路径仍通过 DSH 默认模型（脚本替身）正常执行；这属于离线夹具/模型目录提示，不阻断脚本替身路径，外部真实模型仍 `EXTERNAL_REQUIRED`。Web 首次发送时也出现一次 503 资源错误（未阻断，具体为模型目录/夹具相关；最小路径完成、产物/锚点可读）。

**Desktop 证据路径**：`<desktop>\user-data\plugin-operations\operations.jsonl`、`<desktop>\dsh-home\profiles\desktop\.plugin-manager\logs\operation-YyOwRw\pnpm.log`、`desktop-restart1-stdout.txt`、`desktop-restart2-stdout.txt`、`desktop-restart3-stdout.txt`、`desktop-restart3-stderr.txt`、`desktop-after-uninstall-stdout.txt`、`desktop-after-uninstall-stderr.txt`、`harness\receipt.jsonl`、`audit\werden.db`、`desktop-workbench-scripted-summary.png`。

## 4. 用户根 `~/WerdenScience` 只读核对与 Desktop 日常环境恢复

- **用户根未被触碰**：本轮开始与结束后 `<USER_HOME>\WerdenScience\.werden` 关键文件 SHA-256 完全一致：
  - `manifest.json` `8F0A8B33...EF166`
  - `werden.db` `D8DF7251...B886B`
  - `werden.db-wal` `72F53D0F...1A4529`
  - `insights\telemetry.db` `62EBCD8A...A82F75`
  - `insights\telemetry.db-wal` 空文件 `E3B0C442...B855`
  - 8 个 `agents/*.md` 哈希全部与 W48/W49 基线一致；关键 mtime 仍为 `2026-12-21 11:15:15–20`（未出现新写入）。
- **Desktop 受控环境恢复**：
  - 受控 rc.4 进程 `controlled_remaining=0`。
  - 注册表已恢复：`HKCU\Software\Classes\dsh\shell\open\command = "D:\AI\DeepSeek Harness\DeepSeek Harness.exe" "%1"`。
  - 日常 Desktop 已重开并运行（5 个 `D:\AI\DeepSeek Harness\DeepSeek Harness.exe` 进程，窗口标题 `DeepSeek Harness`）。
  - 日常 profile 哈希与基线一致：`package.json` `D006A907...AC9D`；`cordis.patch.yml` `33CE1F82...4313B`。
  - Web 受控宿主已停止（无 r2 `--profile web` node 进程）；所有测试写入仅在 `werden-r2-web` / `werden-r2-desktop` 临时目录。

## 5. r2 发布门槛判定

- **通过项**：r2 固定来源 Web/Desktop 独立安装、启动/重启激活、无 skipping/disabling、点击课题（`uiSession` 修复）、自定义 Preset 加载（`tool-todo` 修复）且无新 `preset-rejected`、工作台离线脚本模型最小路径（工具调用/产物/锚点/返回 DSH 复原）、刷新与冷重启持久化、卸载与数据保留、用户根未触碰、Desktop 日常环境恢复：**Web PASS / Desktop PASS**（脚本替身；外部真实模型 `EXTERNAL_REQUIRED`）。
- **未通过项**：Desktop 应用内 `object-decisions` 能力 **FAIL**（403；`capabilities.objectDecisions` 缺失；根因是 Desktop `dsh-app://` 请求缺少 `sec-fetch-site` 同源标记，而同宿主 token+同源头请求可 200，说明 `isResearchBrowser` peer 判定已修复）。
- **结论**：按本轮负责人明确要求验证的“相关 object-decisions 能力可用（isResearchBrowser 修复）”作为阶段 1 放行门槛的一部分，**r2 未达到最终发布门槛**，暂不建议由发布与运维创建 `v0.1.0-r2` tag/Release 或切换默认分支；请研发工程评估修复 Desktop 决策路由同源判定/头部，或负责人明确将该点记为 Desktop 已知限制并授权带限制放行。若该点按已知限制接受，则其余验收项已全部 PASS。
- 本轮未修改产品代码、未改已发布 `v0.1.0` / `adfcbfc4` 资产、未创建 tag/Release、未 npm publish；npm 24 包发布仍为独立发布阻断。
