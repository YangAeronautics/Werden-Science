# W49 最小科研路径补验（Web / Desktop 分开，2026-12-21）

- **执行时间**：2026-12-21 12:52–13:35（Asia/Shanghai）。
- **候选来源（本轮唯一安装来源）**：
  - 安装 spec：`github:YangAeronautics/Werden-Science-Distribution#adfcbfc4d5462cf7185793f54a13b2ab01ebec97`
  - 分发提交：`adfcbfc4d5462cf7185793f54a13b2ab01ebec97`
  - 源码提交（`github-bundle-source.json` 实测）：`4b98a8e2301107b5f5385dad2051602c5e1a28b9`
  - 目标宿主：官方 DSH `0.3.0-rc.4`
- **模型**：项目既定离线脚本模型 `scripts/scripted-science-model.mjs`（SHA-256 `8223F518621C87DCE95434560859399DD818C0F56377AF8F4C5E95EA2CC3196C`），**测试替身，不是外部真实模型**；外部真实模型推理质量仍 `EXTERNAL_REQUIRED`。
- **总体结论**：
  - **W49 最小科研路径的“脚本模型 + 真实工具调用 + 产物/证据锚点”内核已在 Web 与 Desktop 真实宿主分别跑通**（PASS，脚本替身）。
  - **但两端的科研工作台“选择/打开课题”均触发新建客户端缺陷**：`Uncaught Error: cannot get property "uiSession.sessionStatus" without inject`。页面在选择课题后变空，故验收矩阵 W5/D4 的“工作台进入课题”要求 **FAIL / BLOCKED**；按 F 节口径 W5/D4 本轮不能记 PASS。
  - 外部真实模型：`EXTERNAL_REQUIRED`。
  - 本结果仅针对候选 `adfcbfc4` / 源码 `4b98a8e2`；最终分发提交待研发修复后由发布与运维重建，再对最终固定 spec 复验并更新验收文档。W48 证据与旧提交（`b5772139` 失败、`adfcbfc4` 安装/卸载）记录保留，不混用。

## 1. 环境与 pnpm 11 store 隔离纠正

| 项 | Web | Desktop |
| --- | --- | --- |
| 隔离根 | `<TEMP>\werden-w49-web` | `<TEMP>\werden-w49-desktop` |
| 宿主 | 隔离前缀官方 `@deepseek-ai/dsh@0.3.0-rc.4`（`...\dsh-mHnPi7\werden-qa-rc4-web\host`） | 受控官方 rc.4 应用 `<TEMP>\werden-w33-controlled\rc4-app\DeepSeek Harness.exe`（W48 已核验的官方安装包解包） |
| 临时 `DSH_HOME` | `<web>\dsh-home` | `<desktop>\dsh-home` |
| profile | `<web>\dsh-home\profiles\web` | `<desktop>\dsh-home\profiles\desktop` |
| 数据根 | `<web>\science-root`（`werden-workspace.dataRoot` 显式指向） | `<desktop>\science-root` |
| 文献导入目录 | `<web>\imports`（合成 `scripted.pdf`，629 B） | `<desktop>\imports`（同一合成 fixture 副本） |
| Node / pnpm | Node `v24.22.3` / pnpm `11.28.5` | 官方 Desktop 运行时 Node `v24.22.3` / pnpm `11.28.5` |
| 隔离 store（实测） | `<web>\pnpm-store\v11` | `<web>\pnpm-store\v11`（同一临时隔离 store，非默认用户 store） |
| 浏览器/控制 | Chrome DevTools MCP 独立上下文 `werden-w49-web-scripted` | CDP `127.0.0.1:9224` 控制受控 Desktop 窗口 |

**pnpm 11 store 隔离偏差纠正（W48 遗留）**：

- W48 设置 `npm_config_store_dir` 未生效，实际落到默认 `<USER_HOME>\AppData\Local\pnpm\store\v11`。
- 本轮实测：pnpm 11 忽略 `npm_config_store_dir`；`pnpm_config_store_dir` 环境变量有效；CLI 参数 `--store-dir` 有效。Web 安装使用显式 `--store-dir <web>\pnpm-store --cache-dir <web>\pnpm-cache`；Desktop 使用 `pnpm_config_store_dir=<web>\pnpm-store`。
- 两次安装日志均显示 `Content-addressable store is at: <TEMP>\werden-w49-web\pnpm-store\v11`；未再使用默认用户 store。两端共享同一个临时隔离 store（与用户日常 store 隔离），特此记录，不把共享临时 store 写成两套独立 store。

**Web 安装命令与收据**（`<web>\install.log`）：

```powershell
node.exe <host>\lib\bin.js plugin --profile web add `
  github:YangAeronautics/Werden-Science-Distribution#adfcbfc4d5462cf7185793f54a13b2ab01ebec97 `
  --store-dir <web>\pnpm-store --cache-dir <web>\pnpm-cache
```

```text
dsh: initialized profile web at <TEMP>\werden-w49-web\dsh-home\profiles\web
Content-addressable store is at: <TEMP>\werden-w49-web\pnpm-store\v11
+ @werden-science/dsh-science 0.1.0
Done in 3m 50.9s using pnpm v11.28.5
INSTALL_EXIT=0
```

**Desktop profile 准备**（本轮 W49 最小路径夹具；不是重跑 W48 安装渠道验收）：

```powershell
<rc4-app>\resources\runtime\cli\bin\dsh.cmd plugin --profile desktop add `
  github:YangAeronautics/Werden-Science-Distribution#adfcbfc4d5462cf7185793f54a13b2ab01ebec97
```

```text
Content-addressable store is at: <TEMP>\werden-w49-web\pnpm-store\v11
[WARN] Moving @werden-qa/w49-scripted-model to "node_modules\.ignored\..." (fixture 不在依赖树)
+ @werden-science/dsh-science 0.1.0
Done in 3m 19.8s using pnpm v11.28.5
DESKTOP_ADD_EXIT=0
```

- 安装后 `github-bundle-source.json` 核对源码 `4b98a8e2301107b5f5385dad2051602c5e1a28b9`；profile 依赖与 bundle 均含 `@werden-science/dsh-science`。
- `pnpm` 把非依赖的测试夹具 `@werden-qa/w49-scripted-model` 移入 `node_modules\.ignored`，随后手动移回 `node_modules\@werden-qa\w49-scripted-model`（仅测试夹具，不改产品包）。
- 测试夹具为临时 profile 中的离线脚本模型插件：注册 plain LLM adapter（provider `werden-w49-offline` / model `w49-scripted`），调用项目 `scripted-science-model.mjs` 的 `scienceReply`/`chunks`，并在临时数据根种子化课题/调研对象/主管会话；不修改产品代码。

## 2. Web 端结果（候选 `adfcbfc4`）

Web 挑战进程：`node <host>\lib\bin.js --profile web --host 127.0.0.1 --port 0 --no-open`，日志仅 `dsh web: http://127.0.0.1:8884/?token=<REDACTED>` 与模型目录日志；无 `skipping` / `disabling` / 警告。临时 profile 的 `cordis.patch.yml` 仅指向临时 `science-root` / `imports`、离线默认模型与夹具行。

| 项目 | 状态 | 证据 |
| --- | --- | --- |
| 固定来源真实安装（`--store-dir` 隔离） | **PASS** | exit 0；`Done in 3m 50.9s using pnpm v11.28.5`；store 在 `<web>\pnpm-store\v11` |
| profile/锁文件来源核对 | **PASS** | `package.json` 依赖固定 `adfcbfc4…`；lockfile tarball 为 codeload `adfcbfc4…`；`github-bundle-source.json` 源码 `4b98a8e2…` |
| 宿主启动与插件激活 | **PASS** | 无 skipped/disabled/warning；日志文件 `<web>\host.log` |
| 进入科研工作台、显示“全部课题” | **PASS** | 页面显示种子课题“离线脚本最小科研路径 1 个科研会话 · 1 个产物 · 0 个源文件夹 · 2026/12/21” |
| **点击课题进入对话** | **FAIL** | 控制台 `msgid=6 [error] Uncaught Error: cannot get property "uiSession.sessionStatus" without inject`；栈 `watchTopicPending` / `observeTopicPending`；页面随后变空。未修改产品代码 |
| 通过工作台完成最小路径 | **FAIL（被上述缺陷阻塞）** | 工作台无法打开课题；不拿原生会话或截图冒充工作台通过 |
| **原生 DSH 会话 + 离线脚本模型链路（对照证据）** | **PASS（脚本替身）** | 在临时 profile 种子化的主管会话（绑定课题与 `werden-supervisor`）通过 DSH composer 发送原问题；`harness\receipt.jsonl` 记录 `stream:werden-supervisor` → `reply:werden_dispatch_session` → `stream:werden-literature` → `werden_library_search` / `job_output` / `werden_paper_parse_status` / `werden_paper_read` / `werden_survey_report_write` / `werden_report_to_supervisor` → 主管 `reply:text`；无 `error:` 事件；会话数：主管 7 条消息、文献分身 4 条消息 |
| 读取产物/证据锚点（执行 owner 读取） | **PASS（脚本替身）** | `GET /werden/api/objects/1b5438d1-0aff-4f13-bc20-789a4889e7ea/detail?topicId=fc1e3b19-…&kind=survey&version=1` 返回 200：`address=werden:survey/1b5438d1-…`，`versions=[1]`，`currentVersion=1`，`report.md` 101 B，SHA-256 `F2062059…E6A99`，文本含 `[[cite:1893d381-03b4-4ff7-a7a3-b3adc880334c]]`；`anchors[0].address=werden:anchor/1893d381-…`，`paperId=80dae03d-…`，`parseId=d3c70ff7-…`，`precision=bbox`，`page=1`，`quote=The cited observation belongs to one immutable version.`；`degraded=false`；`surveyAuditState=audited_published` |
| 返回 DSH | **仅为重载恢复，非工作台按钮返回** | 工作台崩溃后通过浏览器 reload 回到 DSH 原生页；F 节第 5 项未按“返回 DSH”按钮完成，故不能记完整 PASS |
| 外部真实模型 | **EXTERNAL_REQUIRED** | 仅使用 `werden-w49-offline/w49-scripted` 脚本替身，未调用外部真实模型 |
| Web 卸载/重启（本轮 W49） | **NOT_RUN** | W48 的安装/重启/卸载证据独立保留；最终分发提交重建后需按最终候选复验 |

**Web 关键对象/收据**：

- 课题：`fc1e3b19-a443-47c2-9001-9a2976c84616`；调研对象：`1b5438d1-0aff-4f13-bc20-789a4889e7ea`；主管会话：`0ee48353-316b-4480-9877-4e21cb97eafe`；文献分身会话：`4a148e84-35f1-49b5-ab12-a7e5fc815b07`。
- 产物文件：`<web>\science-root\objects\1b5438d1-0aff-4f13-bc20-789a4889e7ea\versions\1\report.md`（及 `draft\report.md`）；内容 `The cited observation belongs to one immutable version. [[cite:1893d381-03b4-4ff7-a7a3-b3adc880334c]]`；`object.json` provenance 指向文献分身 `4a148e84-…`。
- 独立审计 DB 副本：`<web>\audit\werden.db`（含 WAL 复制）：`PRAGMA integrity_check=ok`；`topics=1`、`objects=1`、`paper=1`、`parse_runs=2`、`anchors=2`、`blocks=2`、`events=182`、`topic_objects=1`；`anchors` 含 `1893d381-03b4-4ff7-a7a3-b3adc880334c`。
- 临时数据根 `manifest.json` rootId：`98307ae5-cfc1-4e18-90f4-a8d2235f1637`。
- 截图：`<web>\web-native-scripted-summary.png`（原生会话最终总结；工作台崩溃页未保留截图，保留控制台收据）。
- 工作台崩溃为 DSH 0.3 客户端嵌套服务注入问题；与服务端 bridge 无关：本轮 `/werden/api/snapshot`、`/werden/api/sessions/:id`、对象 detail 均返回 200，未见 W48 旧版 `connection.authentication` 错误。

## 3. Desktop 端结果（候选 `adfcbfc4`）

**受控流程与隔离**：

- 备份注册表 `HKCU\Software\Classes\dsh` 到 `<desktop>\backup\dsh-protocol-handler.reg`，SHA-256 `F32910ED5FD87A9516C9ACB21BD38654892F3C8D88A45D13C2DB1EA3A6EC3992`。
- 测试前暂停日常 Desktop（关闭日常进程，确认仅剩受控 rc.4 进程），以临时 `DSH_HOME=<desktop>\dsh-home`、`--user-data-dir=<desktop>\user-data`、`--remote-debugging-port=9224` 启动受控官方 rc.4 应用；stdout 记录 `dsh web: http://127.0.0.1:10070/?token=<REDACTED>`，stderr 记录 `DevTools listening on ws://127.0.0.1:9224/...`。
- 启动后 receipt 记录 `adapter-registered` 与 `seeded`：课题 `d0846c7a-8a6e-4c37-ae7b-3bf269b202aa`，调研对象 `3ba7943c-9852-40e9-9792-054cba379d04`，主管会话 `47e2d53b-b54b-4825-bd61-86c9afd03569`；模型选择器显示“离线脚本模型（测试替身，非外部模型）”。

| 项目 | 状态 | 证据 |
| --- | --- | --- |
| 受控 rc.4 宿主启动、插件加载 | **PASS** | stdout 正常 Web URL；`<desktop>\harness\receipt.jsonl` 有 `adapter-registered`/`seeded` |
| 进入 Desktop“科研工作台”、显示全部课题 | **PASS** | 侧栏入口点击后显示“全部课题”；种子课题“离线脚本最小科研路径 1 个科研会话 · 1 个产物 · 0 个源文件夹 · 2026/12/21” |
| **Desktop 点击课题进入对话** | **FAIL** | CDP `Runtime.exceptionThrown`: `Error: cannot get property "uiSession.sessionStatus" without inject`；栈 `watchTopicPending` / `observeTopicPending`（`@werden-science/dsh-workbench/client.js`）；页面 body 变空。证据 `<desktop>\desktop-workbench-ui-error.txt` |
| 通过 Desktop 工作台完成最小路径 | **FAIL（被同一缺陷阻塞）** | 不借用 Web 结果，也不以原生会话替代工作台通过 |
| **Desktop 原生会话 + 离线脚本模型链路（独立对照证据）** | **PASS（脚本替身）** | 在受控 Desktop 原生会话 composer 输入同一问题并发送；receipt 记录 `stream:werden-supervisor` → `reply:werden_dispatch_session` → `stream:werden-literature` → `werden_paper_import` / `werden_paper_fetch_fulltext` / `werden_paper_parse` / `werden_library_search` / `job_output` / `werden_paper_parse_status` / `werden_paper_read` / `werden_survey_report_write` / `werden_report_to_supervisor` → 主管 `reply:text`；无 `error:`；最终消息 `主管总结（合成文献）：The cited observation belongs to one immutable version. 来源：werden:survey/3ba7943c-9852-40e9-9792-054cba379d04，第 1 页。`；主管 7 条消息、文献分身 4 条消息 |
| 读取 Desktop 产物/证据锚点 | **PASS（脚本替身）** | 从 Desktop 宿主 owner bridge 读取 200：`address=werden:survey/3ba7943c-…`；`report.md` 101 B，SHA-256 `F9AF47FE…BC2CC8`；`anchors[0]={id:'741dd46c-8fdc-425d-970d-8858fcf5d1a5', address:'werden:anchor/741dd46c-…', precision:'page', page:1, quote:'The cited observation belongs to one immutable version.'}`；`surveyAuditState=audited_published`；`degraded=false`。完整收据 `<desktop>\audit\desktop-bridge-receipt.json` |
| 返回 DSH | **仅为重载恢复，非工作台按钮返回** | 工作台崩溃后仅在 CDP 中 reload 回原生页；未按工作台“返回 DSH”按钮完成复原断言，F 节第 5 项不记完整 PASS |
| 外部真实模型 | **EXTERNAL_REQUIRED** | 仅离线脚本模型；未调用外部真实模型 |
| Desktop 卸载/重启（本轮 W49） | **NOT_RUN** | W48 安装/卸载证据保留；最终分发提交重建后需复验 |

**Desktop 文件/DB 收据**：

- 对象：`3ba7943c-9852-40e9-9792-054cba379d04`；报告：`<desktop>\science-root\objects\3ba7943c-9852-40e9-9792-054cba379d04\versions\1\report.md`，内容 `The cited observation belongs to one immutable version. [[cite:741dd46c-8fdc-425d-970d-8858fcf5d1a5]]`；`object.json` provenance 的 worker session 为 `a9f63860-e8a7-4096-9817-8578600a5bdc`。
- 独立审计 DB 副本 `<desktop>\audit\werden.db`：`integrity_check=ok`；`topics=1`、`objects=1`、`topic_objects=1`、`paper=1`、`parse_runs=2`、`anchors=2`、`blocks=2`、`events=182`；`anchors` 含 `741dd46c-8fdc-425d-970d-8858fcf5d1a5`；manifest rootId `fe1c3c12-64ec-40fe-8d0e-2223f0d2af1a`。
- 截图：`<desktop>\desktop-native-scripted-summary.png`。

**受控环境恢复证据**：

- 受控 rc.4 进程已停止；重新启动日常 Desktop（`D:\AI\DeepSeek Harness\DeepSeek Harness.exe`，清空测试用 `DSH_*`/`ELECTRON_RUN_AS_NODE` 环境后启动），`tasklist /V` 显示日常窗口 `版画风格网站插图生成 — DeepSeek Harness` 正在运行。
- 注册表已从备份恢复：`HKCU\Software\Classes\dsh\shell\open\command = "D:\AI\DeepSeek Harness\DeepSeek Harness.exe" "%1"`。
- 日常 profile 哈希未变（与 W48 基线一致）：
  - `<USER_HOME>\.dsh\profiles\desktop\package.json`：`D006A90747A9CF7775CCD28BAA90396EF4C25109775F928BF511746E8DEBAC9D`
  - `<USER_HOME>\.dsh\profiles\desktop\cordis.patch.yml`：`33CE1F82BCAF0646302C86BC5BD26A4DBE6900894F2CA943506D36C42A74313B`
- 受控测试的写入仅限 `werden-w49-desktop` 临时目录；无产品代码修改。

## 4. 按验收矩阵 F 节（W5/D4 共用口径）逐项判定

| F 节要求 | Web（候选 adfcbfc4） | Desktop（候选 adfcbfc4） |
| --- | --- | --- |
| 1. 从真实宿主进入科研工作台，确认当前课题/新建课题 | **部分**：进入工作台并看到课题列表 PASS；点击课题进入 FAIL（`uiSession.sessionStatus` 注入错误） | **部分**：进入工作台并看到课题列表 PASS；点击课题进入 FAIL（同错误） |
| 2. 一轮真实宿主 Session 对话完成（标注脚本替身） | **PASS（原生会话，脚本替身）**，但非从工作台发起，不能替代工作台路径 | **PASS（原生会话，脚本替身）**，同样不能替代工作台路径 |
| 3. 至少一次科研工具执行成功并落库 | **PASS**（文献 import/fetch/parse/read、survey report write、report_to_supervisor 等；DB 与产物存在） | **PASS**（同类工具链；DB 与产物存在） |
| 4. 至少一个可回溯产物或证据锚点可读取 | **PASS**（report v1 + anchor `1893d381…`，audited_published） | **PASS**（report v1 + anchor `741dd46c…`，audited_published） |
| 5. 返回 DSH 后原生界面复原、无残留 | **NOT_COMPLETE**：仅崩溃后 reload，未从工作台按钮返回 | **NOT_COMPLETE**：仅崩溃后 reload，未从工作台按钮返回 |
| **W5 / D4 总判定** | **FAIL / BLOCKED**（工作台路径被新客户端缺陷阻塞；脚本模型内核 PASS） | **FAIL / BLOCKED**（同缺陷；Desktop 独立证据，不借用 Web） |

## 5. 新缺陷与责任分派（本轮未改产品代码）

1. **DSH 0.3 客户端嵌套服务注入缺陷（阻断 W5/D4）**：
   - 位置：`packages/client/workbench/src/client/takeover-bridge.ts` 通过 `ctx.get?.('uiSession')` 取得 `uiSession`，传给 `native-pending.ts` 的 `watchTopicPending` / `watchNativePending`；访问 `uiSession.sessionStatus`/嵌套服务时未满足 Cordis 4.2 的注入要求。
   - 现象：Web 与 Desktop 均在点击课题卡片后抛出 `cannot get property "uiSession.sessionStatus" without inject`；页面变空。栈：`watchTopicPending` → `observeTopicPending` → React layout effect。
   - 需求：研发工程按 DSH 0.3 客户端嵌套服务契约修复（显式注入 `uiSession.sessionStatus` 或通过正确注入上下文访问），补客户端回归测试；产出新源码 SHA 与固定分发提交后，由质量与验收在隔离 Web/Desktop 重新执行 W5/D4 及返回 DSH 复原断言。
2. **W48 用户数据 `preset-rejected`（8 个自定义 Preset）**：`tool-todo` 配置缺 `allowParallelInProgress`；详见 `w48-user-root-impact-assessment-2026-12-21.md`。需研发在新分发中处理兼容，避免用户自定义 Preset 在 rc.4 无法加载。
3. **已知待核查项**：`isResearchBrowser` 按 `connection.browserPeer` 判断浏览器/`object-decisions` 的 rc.4 行为仍由研发工程核查；本轮 W49 未验证 `object-decisions`，不把未验证项写成支持。

## 6. 版本边界与下一步

- 本文件仅记录 `adfcbfc4` / `4b98a8e2` 候选在 `0.3.0-rc.4` 的 W49 补验；W48 的 `b5772139` 失败记录与 `adfcbfc4` 安装/卸载/旧收据在 W48 文档/工作树中保留，不混淆版本。
- 最终分发提交尚未产生（待研发工程处理 `uiSession.sessionStatus` 及必要的 `isResearchBrowser` 风险后，由发布与运维重建固定分发 spec）。届时需在 **新的隔离 Web 与 Desktop profile** 对最终固定 spec 重新走 W5/D4 全路径（含工作台选择课题、返回 DSH 复原、至少一个工具调用与产物/锚点、重启/刷新/卸载回归），再更新验收矩阵与最终版本说明。
- 外部真实模型质量、MinerU 云端解析、DigUp、Lean 4、SSH GPU、Tavotto 成图：`EXTERNAL_REQUIRED`，不由本轮脚本模型结果代替。
