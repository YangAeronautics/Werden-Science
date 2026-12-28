# 在临时 profile 复验科研工作台

> **当前目标（2026-12-29）：** 脚本默认目标仍为 `@deepseek-ai/dsh@0.3.0-rc.4`（编译基线；Node `^24.22.3 || >=26.13.1`）。`WERDEN_SMOKE_RELEASE` 允许列表为 `0.3.0-rc.1`–`0.3.0-rc.5`、`0.4.0-alpha.1`、`0.4.0-alpha.2`、`0.4.0-rc.1`；`0.4.0-alpha.3` 不在列表中。登录 URL 通过宿主 `webserver/entry-url` 收集（H84），不再调用已移除的 `ctx.connection.authenticatedUrl`。v0.2.0 已在真实 Web 与 Desktop 宿主对 DSH `0.3.0-rc.1`–`0.3.0-rc.5`（Windows x64）全部验收通过，单源已验证范围更新为 rc.1–rc.5（离线脚本模型 fixture；Web 使用官方 `github:` 固定 tag 安装，Desktop 使用官方 Windows x64 安装包矩阵；策略 B 警告 C8 双端均已验证）。当前公开分发修订 **v0.2.0** 已验证 `0.3.0-rc.1`–`0.3.0-rc.5`；旧 `v0.1.0-r5` 仍只验证 `0.3.0-rc.1`–`0.3.0-rc.4`。真实外部模型、npm 发布与 post-npm 安装、旧修订原地升级、TUI/headless 与其他平台仍未验证。`v0.1.0-r4` 仅声明 rc.2–rc.4、`v0.1.0-r3` 仅声明 rc.4；旧 `v0.1.0` / `v0.1.0-r2` 不再提供；npm 尚未发布。`0.3.0` 正式版及后续 0.3.x 属声明范围内未验证（显示不阻断警告）；`0.4.0-alpha.1`、`0.2.x` 以及低于 rc.1 的 `0.3.0-alpha.*`（无官方 Windows 安装包）不在声明范围/不支持。下文标注 `0.2.2-rc.5` / `0.2.3-alpha.3` 的历史段落仅作证据保留，不再代表当前支持范围。

脚本调用 npm 发行版 `@deepseek-ai/dsh@0.3.0-rc.4`（或显式 `WERDEN_SMOKE_RELEASE=0.3.0-rc.5` 的验收前缀）的 `runProfile`，从自带的 `web` 模板创建 profile，让 OS 在 `127.0.0.1` 分配端口。不是访问当前桌面 GUI，也不是在测试里拼一个 Cordis 替身。

## Windows 示例

```powershell
# WERDEN_SMOKE_INSTALL 是单独的 npm 安装前缀（不是 profile）；可复用以前的同版本临时安装。
$env:WERDEN_SMOKE_INSTALL = Join-Path $env:TEMP ('werden-host-cli-' + [guid]::NewGuid().ToString('N'))
npm install --prefix $env:WERDEN_SMOKE_INSTALL --no-audit --no-fund '@deepseek-ai/dsh@0.3.0-rc.4' 'playwright-core@1.57.0' 'node@24.22.3'
$rc5Prefix = $env:WERDEN_SMOKE_INSTALL
$env:WERDEN_SMOKE_BROWSER = 'C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe'
node scripts/smoke-science-host.mjs --baseline
node scripts/smoke-science-host.mjs --baseline --backend-only --native-job-probe
pnpm run build
node scripts/smoke-science-host.mjs --backend-only --scripted-model # includes same-session native parse completion, no external model
node scripts/smoke-science-host.mjs --backend-only  # 不启动 Chromium；UI 收据为 NOT_RUN
pnpm run smoke:science-host  # 包含 UI
```

Linux/macOS 同样设置两个环境变量；浏览器路径改为本机 Chromium 可执行文件。需要本机可运行该版本的 Node（推荐 24）。普通 `DEEPSEEK_API_KEY`、桌面凭据、仓库 `.env`、日常 profile 和已登录的浏览器均不继承。要运行外部模型路径，须另向启动进程提供专用的 `WERDEN_SMOKE_API_KEY`。不要将值传入命令参数、提交或粘进报告。

## 对象详情：真实画布与公共实验库（历史：隔离 0.2.2-rc.5）

按上方示例准备独立安装前缀、Chromium 和当前检出的构建产物，再执行：

```powershell
pnpm run smoke:science-host --object-detail
```

也可使用 `node scripts/smoke-science-host.mjs --object-detail`。这是单独的离线场景，不能与 `--backend-only`、其他场景或 `WERDEN_SMOKE_API_KEY` 合用。缺少浏览器、对应的 `0.3.0-rc.4`/`0.3.0-rc.5` 隔离安装或 `playwright-core` 报 `EXTERNAL_REQUIRED`，非零退出。不要指向个人 profile 或连接正在使用的浏览器。

- 数据准备仅在新建的空科研根中进行。通过 `ctx.werdenWorkspace`、对象存储及问题画布公开服务写入标为测试的两课题、三个问题和八类对象；公共实验条目与实验对象特意使用相同 UUID，但来源为未锚定的合成条目。它们不是科研证据，不会进入个人科研根。未发布调研保持空白，不绕过审计发布。
- 脚本通过真实宿主签发的登录链接进入新浏览器，使用首启说明的「继续」和可选 Key 引导的「关闭」，不代答宿主审批。点击科研入口及画布节点，同时核对页面发起的鉴权请求、课题、类型、版本、角色和右栏内容。实验验证结构化方案与运行记录、经问题详情再次打开并仅带入引用；公共库从「素材库 → 实验指标 → 搜索测试条目 → 查看出处」进入另一条路由。演示验证多文件、v2 → v1 → 默认 → v1、原标签、窄栏、全宽与输入坞，取消冻结不写入。另查共享只读构想、CSV 样本、TeX 源文、未发布调研、空专利和 Tavotto 无成图状态。
- **通过口径**：命令退出 0 且 `object-detail-browser` 为 `PASS`，其中 `reads` 列实际核验的对象读路径；返回 DSH 后 `remainingRootsStylesAndSlots` 必须为 0、`entries` 为 1。失败时按具体收据定位，不能以 `host` 或 `science-bundle` 通过代替。`scripts/tests/object-detail-host-smoke.spec.ts` 只验证夹具、隔离及启动守卫，不是浏览器证据。此场景不证明模型调度、调研审计发布、实际版本写入、外部绘图服务、宿主插件热卸载或其他发行版兼容。

## 对象阅读：真实内容、首屏与窄屏（历史：隔离 0.2.2-rc.5）

`--object-detail` 仍独立验证上述八类、同一标签和版本隔离。六类新阅读器从「版本与操作」进入历史选择；专利与演示保留原有文件入口。另有两条独立命令，环境要求同上，不能合并执行或提供模型凭据：

```powershell
pnpm run smoke:science-host --object-detail-visual
pnpm run smoke:science-host --object-detail-content
```

- **首屏取证**：`object-detail-visual-browser` 通过实际的用户菜单/设置切换 Studio、Caffeine、Mono 明暗和减少动效，读取容器的颜色模式与背景、视口、详情宽度、标题与正文间距、末项键盘焦点、内容滚动祖先、页签条可见和滚动尺寸。标准 1440×960 视口下，使用分隔条方向键以 24px 步长到约 575/400/287px；另在 796×805、560×805、375×805 的单页详情切换内容与回退或仅带入引用，检查非重复坞及视口不漂移。`object-detail-visual-targets` **单独判定**外溢、短标签闲置滚动条、焦点、控件遮挡、正文首次可读文本距栏顶等；任一失败都非零退出，不能以已经截图替代达标。`contentTop` 是指定样本文字或表格行的位置，`firstBodyTextTop` 是内容页内可见文本叶节点的首行，两者不等同；`focusVisible` 在调整宽度后可能指跨边界分隔条，页签焦点以 `last-tab` 采样为准。测量单位为 CSS px，不宣称代替人工目测或浏览器 200% 放大检查。
- **有内容的六类**：`object-detail-content-browser` 只替换外部模型流。复用真实宿主解析合成 PDF、冻结已审报告并核验同句两次引用；实验分身登记脚本生成的合成运行、CSV 结果与切分清单，通过真实服务校验文件和扫描指纹；独立构想审查会话只查合成题录并提出质疑，不签字、不选胜出者；手稿分身登记待复核差异，不改正文。图表为与同版结果绑定的 SVG 测试文件，不标预检通过。检查六类首开、证据反查与焦点、模板/精修入口与原位返回、列头说明、同一引文不同位置、延迟文件、选段仅入对话、以及真实浏览器会话自主发起的只读待决查询。此脚本不提供/重试外部模型、宿主许可、研究者签字、真实发布或外部工作室运行。出现需要人工授权的场景立即停下，不代为答复。
- **可选截图**：执行视觉或富内容命令前设置 `WERDEN_SMOKE_SCREENSHOTS` 为仓外且**尚不存在**的绝对目录，父目录必须存在；每次命令使用不同路径。默认不落图。只在已登录的独立页面中截当前完整视口，不含登录 URL、不拼接。视觉场景另输出 `layout.json`，与 `SMOKE` 收据一起保存。若未完成整条命令，留存的图片只用于定位，不能报通过。

## 验证 alpha.3（历史）

`WERDEN_SMOKE_RELEASE` 默认值为 `0.3.0-rc.4`（当前构建/编译基线），验收工具允许列表包含精确目标 `0.3.0-rc.4` 与 `0.3.0-rc.5`；浮动 tag 和与安装包版本不符的值均拒绝。v0.2.0 已在真实 Web/Desktop 验收 `0.3.0-rc.1`–`0.3.0-rc.5`（Windows x64，离线脚本模型 fixture；Web 使用官方 `github:` 安装、Desktop 使用官方 Windows x64 安装包矩阵；单源 verified 已到 rc.5）；旧 r5 仍只验证到 rc.4。DSH `0.3.0` 正式版及后续 0.3.x 属声明范围内未验证（界面显示不阻断警告）；`0.4.0-alpha.1`、`0.2.x` 及低于 rc.1 的 `0.3.0-alpha.*` 不在声明范围/不支持。用独立 npm 前缀和该发行版支持的 Node（`^24.22.3 || >=26.13.1`），不覆盖其他安装的依赖。下面的旧版本段落仅保留为历史记录，当前构建已不再声明支持 `0.2.2-rc.5` / `0.2.3-alpha.3`：

```powershell
$env:WERDEN_SMOKE_RELEASE = '0.2.3-alpha.3'
$env:WERDEN_SMOKE_INSTALL = Join-Path $env:TEMP ('werden-alpha-cli-' + [guid]::NewGuid().ToString('N'))
npm install --prefix $env:WERDEN_SMOKE_INSTALL --no-audit --no-fund '@deepseek-ai/dsh@0.2.3-alpha.3' 'node@24.22.3'
$alpha3Prefix = $env:WERDEN_SMOKE_INSTALL
& (Join-Path $env:WERDEN_SMOKE_INSTALL 'node_modules/node/bin/node.exe') scripts/smoke-science-host.mjs --backend-only
```

**实测结论（历史记录）：当时的构建不兼容 alpha.3，命令退出 1。** 使用上述独立 Node `v24.22.3` 与 `@deepseek-ai/dsh@0.2.3-alpha.3` 启动了真实 `science-smoke` 临时 profile。原生 Session `3e04a9f2-00db-4fcb-98d9-c39945975955`、`0fbb00e5-a398-412b-a630-b067707f25f3` 都完成 create/dispose/resume/dispose。宿主按 peer 兼容性规则禁用 `werden-workspace`（`dsh-error`）、`werden-agents`（`dsh-error/tools/llm`）与 `werden-literature`（`dsh-credentials/error/tools`）：三者各自的相关 peer 都精确锁在 `0.2.2-rc.5`。`werden-bridge` 因缺上游服务处于 pending，`werdenWorkspace` 未挂载。未放宽版本、未申请豁免；后续科研投递、证据、报告、HTTP 与 UI 均未验证。该结果证明当时的发布清单阻止激活，不能据此断言业务 API 本身不兼容。

## 课题导入：双进程、合成来源、脚本模型（历史：0.2.2-rc.5 / 0.2.3-alpha.3）

使用上面各版本独立安装的 npm 前缀，先 `pnpm run build`。以下命令**不需要模型密钥、浏览器路径或 Playwright**。在无 `WERDEN_SMOKE_API_KEY` 和 `WERDEN_SMOKE_MINERU_API_KEY` 的终端运行；传入专用密钥或混用联网模式会直接拒绝。不要将 `WERDEN_SMOKE_INSTALL` 指向日常 profile。

```powershell
$env:WERDEN_SMOKE_RELEASE = '0.2.2-rc.5'
$env:WERDEN_SMOKE_INSTALL = $rc5Prefix   # 上方单独安装的 0.2.2-rc.5 前缀
node scripts/smoke-science-host.mjs --baseline --backend-only
node scripts/smoke-science-host.mjs --backend-only --scripted-model --topic-intake

$env:WERDEN_SMOKE_RELEASE = '0.2.3-alpha.3'
$env:WERDEN_SMOKE_INSTALL = $alpha3Prefix   # 上方单独安装的 alpha.3 前缀
$node = Join-Path $alpha3Prefix 'node_modules/node/bin/node.exe'
& $node scripts/smoke-science-host.mjs --baseline --backend-only
& $node scripts/smoke-science-host.mjs --backend-only --scripted-model --topic-intake
```

每条检查 `$LASTEXITCODE` 和 `SMOKE` 收据。每轮生成独立临时根；同一轮的两个 worker 顺序加载同一 profile，第二个进程不重建数据库或伪造历史。两版官方 `dsh-web-app` 在 `directory-picker` 行的说明均允许用 profile overlay 固定后端与客户端交互对；本场景固定官方 `browse`，不弹原生选择器。脚本在制备夹具前核对 `homedir()`、`HOME`、`USERPROFILE`、`dshHomePath()` 和科研根。它只通过本机宿主服务测试，不发 HTTP 请求、不取浏览器令牌、不读日常目录。在测试 profile 的 `agent-default-model` 行选择 `werden-smoke-offline / topic-intake-scripted`。通过官方 `LlmAdapter` 及宿主提供的离线适配器注册接缝接入此离线模型，提供真实的 `listModels`、`resolveModel`、`stream` 实现；`llm/stream` 只阻止其他路由，避免外部调用。由 DSH 原生 `sessionController.modelCatalog()` 确认可路由，不覆盖目录、不冒充其他提供商，不证明真实外部模型推理质量。两版发行包证据：`dsh-base/cordis.patch.yml:90–94`；`dsh-llm/src/index.ts`（rc.5 `223–318,416–445`；alpha.3 `190,383`）。

| 收据 | 通过条件 |
| --- | --- |
| `topic-intake-links` | 无历史许可时拒绝；仅对合成主目录开启测试许可。A 关联两条历史、两个同名异路径目录，B 为空；A 的来源不能在 B 查看。只读浏览、挂钩和建空课题均未触发模型或新增科研聊天。 |
| `topic-intake-seed` | 以上检查完成后，单独通过宿主正常创建一条普通 DSH 合成对话，脚本模型完成一轮并落盘，以便第二进程冷读；测试不手写宿主日志。 |
| `topic-intake-native-link` | 真实 DSH 合成对话在首阶段结束后按普通来源关联到课题 A；重启后 A 的来源数为五，B 仍无权查看。 |
| `topic-intake-source-tool` | 普通科研会话（非整理身份）通过与模型相同的 `werden-topic-sources` 工具列出并读取该 DSH 会话：工具只暴露 `werden_source_list`、`werden_source_outline`、`werden_source_read`、`werden_source_search`，不回放内部整理工具；读回的片段带回合号且不唤醒原 Agent、不包含被排除的消息。 |
| `topic-intake-source-tiers` | 同一会话上验证分层读取：`werden_source_outline` 返回 2 个回合（每回合至少 1 个片段、不带被排除消息）；`werden_source_read{mode:'tail',turns:1}` 只返回最后回合的 2 个片段并带上 `window.mode='tail'`；两种调用都不唤醒原 Agent。 |
| `topic-intake-history` | 重启后 A 仍有四个来源，B 仍无权查看。Codex、Claude Code、Pi 使用合成 JSONL；普通 DSH 用户和助手文本经官方可见历史接口读取，不唤醒该 Agent。 |
| `topic-intake-review` | 已有 A 和新建 C 用各自真实受管 Session，一次整理只允许三个限定工具；核验 `tool/call` 和对应成功的 `tool/result`。回指历史回合与文件第 2 行，未给出目标时留空，手填不造引文。确认前无根，确认后问题与画布一致，重复提交不增根不增聊。C 只有一个空闲的小准会话，未自动发送首条消息。 |
| `topic-intake-cold-resume` | 独立手动输入测试回合后，小准的请求只含本课题确认根，不含旧指令。检查内部会话不可从普通入口打开、解绑及撤销后访问被拒、原件 SHA-256 不变、公共事件不含敏感测试标记。 |

只看到 `host` / `native-sessions` 不代表插件可用；无插件激活时保留 `science-bundle FAIL` 和 `topic-intake BLOCKED`，不改 peer 约束。要记录同一版本的稳定性，分别运行 **3 次**并保存版本、时间、每次退出码、两阶段收据；一项失败不能以此前成功替代。真实外部模型为 `EXTERNAL_REQUIRED`，UI 为 `NOT_RUN`；此命令不替代 Bridge owner 路由测试、全来源真机验证或原生系统目录选择测试。单独的 `--backend-only --scripted-model` 仍跑原科研派发场景，不被课题测试替代。

**一次实际后端收据（2026-12-12，非连续三次结论）**：两版原生 `--baseline --backend-only` 均退出 0。rc.5 / Node `v24.14.0` 在 `12:54:32 UTC` 完成 `night-run-v1` 两阶段测试，退出 0；冷读普通 DSH 会话 `session-3ce65370-170d-4cf8-9343-fcf145e8764e`。两个只负责整理的真实 Session 分别为 `3c0f9094-e42f-40a8-b97f-ce2f11078213`、`058e3711-45e0-47f6-abb3-bae3b2dfab7a`，C 的首条聊天为 `080aade6-41df-43c6-9d0d-f2e2714ff3cb`，确认根为 `q-cd0d66cc-1bfc-42fa-9bc9-407bc5b9019a`。此收据不包含 UI、真实模型或 alpha.3 插件运行结论。

### 可选：启动隔离 UI 供人工验收

选择对应发行版和 Node 后使用 `node scripts/smoke-science-host.mjs --topic-intake-ui`。此命令只启动新建的临时 DSH，输出 `topic-intake-ui INFO` 中的回环原点，不自动打开浏览器，不转发带令牌的 URL；收到 `stop` 加回车后退出并清理。需要宿主配对或许可时，由操作者在可见界面自行完成；未完成时记录阻塞，不能把启动收据算作 UI 通过。UI 场景不会预建课题、预置本机历史许可、提交整理或替用户确认。

只选脚本制作的合成资料：Codex「夜跑与睡眠 · 合成历史」、Claude Code「夜跑观测的测量时点」、Pi「运动与睡眠的观察记录」，以及临时主目录下同名的 `north/observations`、`south/observations`。选择 Codex 与北侧目录可复核核心问题及研究对象两个出处。脚本模型只按工具读到的指定合成文字回填，并不模拟真实推理。不得打开主目录之外的真实资料或提供日常账户凭据。

### 预设科研技能目录（历史：0.2.2-rc.5）

`node scripts/smoke-science-host.mjs --skills --backend-only` 连续启动两次隔离宿主，只替换模型流：第一次新建 `werden-supervisor` 会话，断言模型请求中的技能目录含有 `research-playbook`、`delegation`、`project-manager`、`evidence-discipline`、`acceptance-checks`，并让脚本化模型调用 `skill` 实际读取 `research-playbook`；第二次恢复同一会话，断言目录仍是这五项。退出 0 时 `preset-skill-catalog` 在 seed 与 resume 两个阶段都为 `PASS`。该模式只验证总控技能目录与会话恢复，文献、审查员等分身的名单仍由模块测试与各自会话检查覆盖。

## 实测记录（历史：隔离 0.2.2-rc.5）

扩展后的 `--backend-only` **退出 0**：分身 `4184e2d9-55e9-4728-924b-60a0d6fbf95e` 通过作用域工具解析了本地生成的测试 PDF。解析版本 `1fae7aee-bc1c-4605-b1d8-6a9b6a42e3d0`，第 1 页锚点 `14b80dea-8ae1-4edd-8cb0-a7feaf112742`；未配置 MinerU，实际返回 `text-only / degraded / MINERU_NOT_CONFIGURED`。报告 `werden:survey/491454a8-42b6-4629-b9dc-497ccc0e8df1` 第 1 版生成后，回报 `8872bd65-88fe-40f7-a68f-5f6db6e637c2` 进入主管 `b675387c-9526-4c11-a4d5-3160c7bf6fc8` 的原生 inbox。写入不同正文的第 2 版后，以宿主签发的 owner cookie 分别取得第 1 版原文、第 2 版新文和原解析锚点；匿名请求返回 401。没有使用模型生成回报，未运行浏览器。

先前仅验证服务派送的 `--backend-only` 运行同样退出 0。主管 `636a8613-c7ed-4b8e-806a-b713577f6fd1` 向文献分身 `5fa511ad-59d3-4ede-b944-7e78c774be7b` 派活；操作 `78936b55-e63d-42ac-a57f-5a28e1ac27db` 的标记进入分身 inbox。脚本发起进度回报 `43e80fd8-9e93-435f-a714-4ef9678148a9`，标记进入主管 inbox。无模型凭据，该运行的模型自主产物与回报是 `EXTERNAL_REQUIRED`，浏览器检查是 `NOT_RUN`。

另一次启用 Chromium 的完整运行中，后端重复通过。浏览器已看见科研入口，但真宿主首次启动的“预览版说明／继续”对话框拦截点击；`ui-enter-exit` 为 `FAIL`（整条命令退出 1），未观察到进入和退出后的实际状态。不是已证实 UI 恢复，也不是已证实科研退出逻辑有缺陷。

### 确定性模型回合（历史：0.2.2-rc.5）

使用不带 `WERDEN_SMOKE_API_KEY` 的 `node scripts/smoke-science-host.mjs --backend-only --scripted-model`，Node `v24.14.0` 下退出 0。此模式仅用固定响应替代外部模型流；主管、分身、工具执行及会话消息均由真实宿主管理。主管 `1a1de1ca-61c7-4c26-b09d-da7aeaf882ca` 派给分身 `347f455c-60e4-476f-a768-d7c7f7d961e7`；派送 `de393235-8199-4808-a923-62a62101e4c3`，回传 `e0b0868e-6cb8-4c96-a050-8dc1d877c5d0`。宿主日志确认分身六个工具调用成功。解析 `7ed30470-f963-4802-9c95-d8cf83d47e40` 第 1 页锚点 `278a42b1-c385-402c-be0c-3d5d8135d82e`；PDF.js 文本降级，`MINERU_NOT_CONFIGURED`。主管在回传后的最终助手消息中复述测试原文“The cited observation belongs to one immutable version.”，指向 `werden:survey/205aac48-c7e3-4cff-92e3-9a6f2583b688` 的 v1 与第 1 页。该收据证明会话回合闭环，不证明任一种外部模型的决策质量。UI `NOT_RUN`；真实外部模型 `EXTERNAL_REQUIRED`。

## 怎样读结果

- `--baseline` 只测发行版。`host` 校验版本、临时 profile、绑定地址。`native-sessions` 对两个不同 UUID 各执行真实 `agents.create → dispose → resume → dispose`，不证明科研插件已装配。
- 默认模式从仓库构建产物复制各包，挂载真正的 science bundle。`ui-enter-exit` 从真实页面点击入口和“返回 DSH”，验证科研根、样式和 Slot 容器都消失，且原生入口恢复。浏览器使用 Chromium 自动生成的独立用户目录。
- `managed-dispatch` 要求真实主管与文献 Session 的 header 都存着临时科研目录及各自的原生 Preset，且目标 Agent 真实发出 `agent/inbox/inserted`。测试还检查文献笔记工具对主管及全局不可见。`worker-evidence-report` 不依赖专用 key， 从文献分身的真实作用域工具表取定义并执行，而非调用替身或冒充一次模型工具调用。脚本在获准的临时导入目录生成单页文本 PDF，经题录导入、全文获取、解析、读取、出处审计发布和工具回报后，观察主管原生 inbox；再发布内容不同的第二版，通过 owner cookie 读取第一版、第二版及锚点，检查匿名读取被拒。这不证明外部检索、OCR、云端解析或模型推理可用。有 key 时，另开一个文献会话，等待真实模型保存课题内的笔记、显式汇报及主管接收。
- 任何 `FAIL`、`NOT_RUN`、`EXTERNAL_REQUIRED` 都不能算该项通过。退出码和逐项 JSON 收据一起留证；缺 key 不应掩盖 UI 或派送验证。脚本只复制构建文件、不发布 npm 包，所以不替代正式 npm 安装测试。临时数据根、DSH_HOME 和 profile 在 `finally` 中清理，只保留独立 npm 安装以供再跑。

### 真实 MinerU 公共 PDF（显式外传同意）

`node scripts/smoke-science-host.mjs --mineru-public-pdf` 是单独模式。将 `WERDEN_SMOKE_PUBLIC_PDF` 设为确认为公开、获准上传且不含私密内容的本地 PDF；此模式只提交这一个 PDF 给配置的 MinerU 云端服务。通过进程环境提供专用 `WERDEN_SMOKE_MINERU_API_KEY`（不传给命令参数或普通配置）；只有本模式把它交给隔离宿主的环境凭据提供器。普通 `MINERU_API_KEY` 不自动继承。可选 `WERDEN_SMOKE_PUBLIC_TITLE` 只影响题录标题。使用 `WERDEN_SMOKE_INSTALL` 指向已安装的 0.2.2-rc.5 前缀；先执行 `pnpm run build`。

断言正常导入队列选择真实的 MinerU 云端提取器并发布 layout 级解析，PDF SHA-256 与活跃不可变解析绑定。全链路另需 `WERDEN_SMOKE_API_KEY`。临时 profile 把自动蒸馏阈值设为 1（产品默认仍是 3）；不直接调用凝练或蒸馏。可用 `WERDEN_SMOKE_KNOWLEDGE_STRONG_MODEL` 指定同一提供方目录中区别于宿主默认模型的强模型 ID；弱模型取该目录的默认模型。脚本检查可路由性并回读实际入库的两级模型 ID，不改用户日常设置。未指定时两级跟随宿主。

- `mineru-distillation`：一张同论文、同解析的贡献卡已处理，待蒸馏数为 0，新增洞察数大于 0 且与该课题实存数一致。失败仅显示稳定原因码与计数，不打印模型回复。
- `mineru-insight`：至少一条同课题草稿的正向论文证据逐字命中原文。证据行不冗存 `parseId`，须经 `anchorId` 回读论文、不可变解析版本与原文，再与当前活跃版本核对。反证或未核实的作者主张不能替代正向证据。
- `mineru-material-vector` 与 `mineru-insight-vector`：需本机经核验的 DigUp helper 与模型，可显式提供 `WERDEN_SMOKE_DIGUP_EXE` 和 `WERDEN_SMOKE_DIGUP_MODELS`。用已存陈述查询宿主鉴权接口，要求非降级语义结果、有穷分数、同一课题、Insight ID 及修订号，并再次核对返回的支持锚点。当前 Insight 使用文本 R1，素材可用 R2。该回读验证索引，不代表任意改写查询的召回率。

缺少条件的阶段按收据标记，不记作通过；单独的 `mineru-cloud-parse PASS` 不等于端到端 PASS。
