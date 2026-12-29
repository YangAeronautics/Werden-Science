# Werden Science 科研工作台：启动、全界面遍历与 UI 审查准则

本文沉淀科研智能体 Web 工作台的日常启动方式、自动化全界面遍历脚本用法，以及统一的界面设计与审查原则，供开发者与审查智能体共同遵循。历史问题清单与分批整改记录见 [workbench-ui-optimization-plan.md](workbench-ui-optimization-plan.md)。

---

## 一、如何启动 Web 科研智能体

### 1. 一键脚本（推荐）

仓库提供开发专用 profile `werden-dev` 与一键启动入口（保留白名单 profile：`desktop`、`web`、`headless`、`acp`、`werden-dev`）：

```bat
:: 完整启动：必要时 pnpm install + 全量构建（含 typecheck）+ profile 准备 + 启动 + 打开浏览器
scripts\dev-profile.cmd start

:: 日常改代码快速重启：tsdown + client bundle 构建，跳过 typecheck（改代码前请先自行跑 tsc 与定向 vitest）
scripts\dev-profile.cmd start -Fast

:: 查看运行状态 / 停止实例 / 清理非白名单 profile
scripts\dev-profile.cmd status
scripts\dev-profile.cmd stop
scripts\dev-profile.cmd clean
```

常用参数（透传给 `scripts/dev-profile.ps1`）：

| 参数 | 取值与默认 | 说明 |
| --- | --- | --- |
| `-Port` | 默认 `3188` | Web 服务端口；被占用时脚本会检查或顺延选择可用端口 |
| `-DataMode` | `dev`（默认）/ `copy` / `main` | `dev` 使用 profile 独立数据根（`%USERPROFILE%\.dsh\profiles\werden-dev\science-data`）；`copy` 从主数据根快照复制后运行；`main` 直接读写主数据根 `%USERPROFILE%\WerdenScience`（要求未被其他实例锁定） |
| `-Fast` | 开关 | 跳过 typecheck 的快速构建；**若未先跑 typecheck，可能把编译错误的包重启上线**，因此 `start -Fast` 必须与 `tsc`、vitest 串联（前一步失败即中止） |
| `-NoBuild` | 开关 | 跳过构建，仅准备 profile 并启动（仅用于确认产物已是最新的场景） |

### 2. 获取带 token 的登录地址

未带 token 访问 `http://127.0.0.1:3188/` 返回 401 属正常现象（说明服务在线但缺少鉴权参数）。最新带 token 地址由宿主写入日志最后一行 `dsh web: http://...?token=...`：

```bat
powershell -NoProfile -Command "Get-Content $env:USERPROFILE\.dsh\profiles\werden-dev\web.out.log | Select-String 'dsh web:' | Select-Object -Last 1"
```

### 3. 进入科研工作台

1. 浏览器打开上面的带 token 地址；若出现宿主「预览版说明」等首屏模态，点「继续 / 知道了」关闭。
2. 点击宿主左下角入口 `[data-werden-entry]` 进入科研工作台（可逆切入，退出后宿主界面复原）。
3. 在「全部课题」页点击一个课题（如「中医知识图谱」）进入课题工作台，即可看到左侧全局导航（对话、智能体、素材库、科研能力库、工坊、论坛）与课题列表。

### 4. 修改代码后的标准生效闭环

1. 改源码并同步补测试（`src/` 行为变更必须同提交带 `tests/*.spec.ts`）。
2. 运行类型检查（`tsc -b tsconfig.client.json`）与定向 vitest（**单进程串行跑**，不要并行起多个 vitest 实例）。
3. 若改动命中 `packages/client/ui-kit/src/client/` 的同步锁文件，只更新 `ui-sync.lock.json` 中对应条目的 `synced` 为当前磁盘 sha256（**不改 `sha256` 字段**）。
4. 运行静态门禁（`hierarchy` / `manifests` / `cordis` / `docs-tests` / `git-hygiene`）。
5. `scripts\dev-profile.cmd start -Fast` 重建并重启，跑第二节的全界面遍历脚本复核。
   - 在自动化 shell 中后台/重定向调用时，务必关闭 stdin 并把输出重定向到文件（如 `> .tmp/start.log 2>&1 < /dev/null`），避免子进程继承管道句柄导致外层命令长时间挂起。
6. **客户端构建产物不会随 `git pull` 自动更新**：`packages/client/*/lib/` 是被忽略的构建产物，正在运行的 `werden-dev`（或 Desktop 开发实例）加载的是上一次构建的 `packages/client/ui-kit/lib/client.js`。拉到含客户端视觉/LOGO 改动的 `main` 后，必须重新构建并重启实例（`pnpm run build` 后重启，或 `scripts\dev-profile.cmd start -Fast`）。
   - 实例（2026-12-28）：#68（`c27364ae`）把工作台/侧栏 LOGO 换成新标；当晚用旧提交构建出的 `lib/client.js` 在本地更新 main 后未重建，仍显示旧标。`v0.2.0` 及更早的发行包/安装包也不含新标，需包含 #68 之后的新构建（例如 0.3.0 起的发行包）才会显示新标。

---

## 二、全界面遍历与 UI 审美自动审查

仓库内置四套互补脚本：`scripts/ui-coverage-tour.mjs` 负责「走遍所有界面 / 弹窗 / 菜单 / 按钮并核验覆盖率」，`scripts/ui-aesthetic-audit.mjs` 负责对照第三节 8 条设计原则做可复现的静态 + 真机审美审查，`scripts/ui-a11y-audit.mjs`（参考 [nextlevelbuilder/ui-ux-pro-max-skill](https://github.com/nextlevelbuilder/ui-ux-pro-max-skill) 的 10 类优先级与 Pre-Delivery Checklist）把 WCAG AA 对比度、可访问名称、24×24 指针目标（含 WCAG 2.5.8 间距例外）、字号行高、Emoji 与模态 Tab 焦点陷阱落成自动化检查，`scripts/ui-contact-sheet.mjs`（参考 [feitangyuan/onetake](https://github.com/feitangyuan/onetake) 的 `scripts/stills.py` / `scripts/gallery.py` 拼图版式）把截图按模块拼成多张**分册拼图板**与编号索引，已被前两个脚本自动调用。整套「启动 → 静态预检 → 真机审查 → 全界面遍历 → 看分册板定位 → 修复复验」已封装为工作区 Skill：[`.agents/skills/werden-ui-ux-audit/SKILL.md`](../../.agents/skills/werden-ui-ux-audit/SKILL.md)，可一键运行 `node .agents/skills/werden-ui-ux-audit/scripts/run-ui-review.mjs --profile werden-dev --mode all`。

### 1. 全界面遍历脚本 `scripts/ui-coverage-tour.mjs`

脚本位置：`scripts/ui-coverage-tour.mjs`（Node ESM，无额外仓库依赖，自动复用本机 Playwright 缓存与 Chromium；也可用 `--playwright` / `--chrome` 显式指定）。

```bash
# 默认遍历 werden-dev（自动从 %USERPROFILE%\.dsh\profiles\werden-dev\web.out.log 读取最新 token 地址）
node scripts/ui-coverage-tour.mjs

# 指定输出目录（截图 + report.json + summary.md）
node scripts/ui-coverage-tour.mjs --profile werden-dev --out .tmp/ui-tour

# 遍历任意正在运行的实例（显式给带 token 的 URL）
node scripts/ui-coverage-tour.mjs --url "http://127.0.0.1:3188/?token=..." --out .tmp/ui-tour
```

其他参数：`--dsh-home <路径>`、`--width`（默认 1440）、`--height`（默认 820）、`--sheet-cols`（默认 2）、`--sheet-width`（默认 640）、`--sheet-tiles`（默认 6）、`--sheet-max-dim`（默认 1568）、`--playwright <模块路径>`、`--chrome <可执行文件路径>`。退出码：**全量覆盖且零未捕获异常为 `0`，否则为 `1`**（可直接接入 CI 或门禁）。运行开始时会清理输出目录中的旧截图，结束时自动把本次全部截图拼为 `contact-sheets/board-*.jpg` 分册板并写入 `contact-sheet-index.md/.json`。

覆盖清单（38 个检查点，找不到目标元素或点击超时直接判 FAIL，严禁静默跳过）：

1. **对话首页与顶栏弹层（01–10）**：首页与快捷能力胶囊（只填充草稿并清空，不发送）、顶栏分身下拉、模型与推理档位面板、输入舱附加菜单 / 访问模式 / 领域知识三个弹层、会话历史菜单、公告与版本更新弹层、左栏收起至 0 宽并恢复原宽、左下角用户菜单与科研账号弹窗（只读打开不触发 OIDC）、课题切换弹层 → 全部课题与管理 → 新建课题弹窗取消 → 返回课题。
2. **研究画布与详情（11–12）**：画布视图、图例开关、课题铁律面板；点击画布节点打开右侧详情栏、新页签引导页并收起。
3. **智能体（13–15）**：团队配置成员切换、运行底座、完整提示词预览、技能目录、更多操作菜单；团队配置弹窗全套（导入文件 / 社区智能体 / 已归档 / 修订历史 / 分享智能体包，按成员资格查找可导出自定义主智能体）；科研办公室与工位浮卡。
4. **会话库与素材库（16–22）**：会话库已关联/时间筛选/来源筛选弹层/源文件夹页签/添加已有会话视图/只读预览；论文库状态筛选与导入文献弹窗；图表素材视图模式、自定义扫图高级筛选、图表灯箱与操作菜单、对比看图；文字原句与定位原文详情；实验指标方法配方 / 快速录入抽屉 / 加入我的结果条 / 指标单元格抽屉；论文写作与句级溯源侧栏。
5. **科研能力库、工坊与论坛（23–30）**：能力目录分类筛选与技能详情弹窗；能力市场社区与插件（分区/类型切换 + 上传展开）；科研包与数据集（详情 overview/files/cli 三页签）；创造工坊（检查并安装复核弹窗取消 + 去对话里制作预填草稿）；社区论坛列表（排序/标签筛选/搜索）、游客登录引导弹窗、帖子详情与返回、标签列表与筛选。
6. **设置、首启与可逆退出（31–38）**：设置弹窗全部页签动态枚举（11 个页签逐一截图）、外观 9 套皮肤与浅色/深色切换（偏好写拦截回显；断言已下线的「框架模式」控件不再出现）、研究者档案编辑画像展开与取消；首启引导拆为 4 个独立检查点——认识工作台 7 页展示 + 素材灯箱、账号与环境配置 10 个配置项、研究者画像 8 张画像卡 + 复核页（9 步）、新建第一个课题 3 步（课题信息 / 关联资料 / 核对创建，只核验不提交）；最后返回 DSH 对话（校验 `[data-werden-ui]/[data-werden-style]/[data-werden-host]` 残留 0）并重入科研工作台。

覆盖核验口径（六类全部满足且 `pageErrors=0` 才判 `fullyCovered=true`）：

1. **检查点清单 100% 通过**（38/38）。
2. **左栏入口覆盖 100%**：遍历前从 DOM 动态枚举 `[data-slot="research-sidebar-item"][data-screen]` 加「会话库」入口，结束后比对访问集合 = 发现集合（7/7 = 100%）。
3. **素材库页签覆盖 100%**：论文库、图表素材、文字原句、实验指标 4 个页签逐一点击核对（4/4 = 100%）。
4. **设置页签覆盖 100%**：动态枚举可见且去重后的 `data-tab`（当前 11 个页签），断言访问集合等于发现集合。
5. **首启引导覆盖 100%**：4 阶段全部只读遍历，至少覆盖认识工作台 7/7 页、账号与环境配置 10/10 项、研究者画像 9/9 步、新建第一个课题 3/3 步（7/10/9/3）。
6. **运行时健康度**：全程 `pageerror = 0`；同时收集 `/werden/api/` 的 5xx 写入报告；报告记录 `dialogsVisited` 弹层清单、`preferencesWritesTrapped` 与 `auxWritesTrapped` 拦截计数、`firstRunCoverage`、`screenshotsIndex` 与 `contactSheets`（分册拼图板索引）信息。

安全保护（只读遍历）：

- 拦截 `/werden/api/preferences` 的非 GET 请求并在浏览器侧本地回显 200，**绝不修改服务端皮肤、明暗或其他用户偏好**；同时拦截 `/werden/api/first-run*` 与 `/werden/api/settings/engines*` 写入（本地回显），遍历首启 4 阶段与设置页签时不污染开发数据根。
- 不点击发送消息、删除、解除关联、确认导入/安装、创建课题、导出落盘、退出登录、OIDC 登录注册等副作用按钮；所有弹窗和菜单以 Escape 或取消/关闭按钮收起；失败步骤自动截图 `fail-*.jpg` 并尽量恢复现场，不中断后续检查点。

### 2. UI 审美自动审查脚本 `scripts/ui-aesthetic-audit.mjs`

脚本位置：`scripts/ui-aesthetic-audit.mjs`（复用本机 Playwright/Chromium 缓存，与 `scripts/dsh-gate.mjs` 的样式检查共享口径）。

```bash
# 完整审查（1440×820 主测 + 1024×768 窄屏复测，输出 report.json + summary.md + 截图）
node scripts/ui-aesthetic-audit.mjs --profile werden-dev --out .tmp/ui-audit

# 仅跑源码样式纯净度与可见文案静态扫描（无需运行实例）
node scripts/ui-aesthetic-audit.mjs --static-only --out .tmp/ui-audit-static

# 显式 URL 或严格门禁（存在 P0/P1 时退出码 1）
node scripts/ui-aesthetic-audit.mjs --url "http://127.0.0.1:3188/?token=..." --out .tmp/ui-audit --strict
```

审查机制与输出契约：

- **静态扫描**：遍历 `packages/client/*/src/**/*.{ts,tsx,css}` 与 `packages/client/*/lib/werden.css`，复用 `dsh-gate` 检查色值纯净度、作用域与固定色板，独立检查 `!important`；新增 `scanClientVisibleCopy` 逐行提取 `<details>` 之外的 JSX 文本（含 `>` 与 `}` 之后的片段，如 `{license} · SHA-256：{hash}`）与中文字符串字面量，拦截 `degraded`、`unanchored`、`SHA-256`、`OIDC`、内部路径 `workshop/`、原始错误码、`KiB`、「平均 N 分」与未翻译英文指标键。
- **真机浏览器审查**：拦截 `/werden/api/preferences`、`/werden/api/first-run*` 与 `/werden/api/settings/engines*` 写请求并本地回显；逐页测量左栏折叠/展开宽度、L 框底色连贯、Portal 归属、内层重复 `data-werden-ui`（精确到子节点）、嵌套带边框容器层数、Lucide 图标线宽（统一 1.5px）、头像尺寸与角标偏移、列表行高一致性、`line-clamp`/`truncate` 冲突、分段控件对比度、顶栏与正文重复标题、置灰按钮说明、弹窗内重复 `aria-label` 按钮、1024 窄屏溢出与按钮孤字折行、炭灰模式下论坛 `--forum-paper`/`--background` 令牌继承、工坊复核弹窗视口位置（等待弹窗真实挂载，最长 8 秒）、能力目录假开关、论坛游客可读性（等待论坛退出 `loading`，最长 12 秒）、`/werden/api/materials/*/image` 404 与运行时 `pageerror/5xx`。
- **设置全页签与首启全阶段覆盖**：动态枚举并逐一打开设置弹窗全部 11 个页签，逐页截图、收集可见文案并检查内容区横向溢出与重名按钮；打开首启引导后遍历 4 阶段共 29 屏（认识工作台 7 页 + 素材灯箱、账号与环境配置 10 项、研究者画像 9 步、新建第一个课题 3 步），逐屏截图、收集文案并检查弹窗视口位置、横向溢出、图标线宽与重名按钮。
- **弹窗文案与主题覆盖**：采样主屏、设置 11 页签、首启 29 屏与账号/设置外观/工坊安装复核/论坛游客引导等弹窗可见正文；验证 9 套皮肤色板，以及浅色/深色两种明暗下的关键令牌（深色 sidebar < background < card < 0.4），并检查深色下论坛跟随工作台不串白。
- **可访问性与 UX 基线（`scripts/ui-a11y-audit.mjs`，参考 ui-ux-pro-max-skill 10 类优先级）**：对全部主屏、设置 11 页签、首启 29 屏与主要弹窗执行浏览器内 DOM 审计（`auditA11yInPage`）：WCAG AA 文本对比度（正常 4.5:1 / 大号 3:1，支持 `rgb/rgba/color(srgb)/oklch/oklab` 与多级 `opacity` 合成）、图标按钮可访问名称（`aria-label/aria-labelledby/title/文本`）、表单控件关联 `label` 或 `aria`（仅 placeholder 不算标签）、图片 `alt`、结构性 Emoji、24×24 CSS px 指针目标（含 WCAG 2.5.8 24px 居中圆间距例外，并忽略全视口模态遮罩关闭层）、正文字号 ≥12px 与行高 ≥1.3；关闭 `<details>` 的内部隐藏节点不误报，但 `<summary>` 本身继续接受对比度与目标检查。三类核心模态（设置弹窗、首启引导、工坊安装复核）执行真实键盘 Tab 30–40 次探测焦点循环不逃逸（`escapes=0`）；静态源码扫描同时校验 `prefers-reduced-motion` 动效降级规则存在。
- **报告输出**：`report.json` 包含八条原则加权得分（`computePrincipleScores`：P0 扣 30、P1 扣 12、P2 扣 4）、四类负面清单专项统计（`classifyNegativeLists`：冗余文案 / 无效按钮 / 多余控件 / 不明所以的说明）、可访问性汇总 `a11yAudit` 与模态焦点探测 `focusTraps`、逐页实测 `screens`、设置页签与首启覆盖字段、`contactSheets`（分册板索引与板图清单）、`runtime`（含 `screenshotsIndex`、`contactSheets`、`auxWritesTrapped`）与 `EXTERNAL_REQUIRED`/`NOT_RUN` 列表；`summary.md` 逐条列出 `级别 + 原则编号 + 页面/位置 + 截图 + 实测 + 期望 + 具体改法`，并输出「参考 ui-ux-pro-max 的自动化 UX 覆盖（10 类优先级）」对照表。
- **规则单测**：`scripts/tests/ui-aesthetic-audit.spec.ts`、`scripts/tests/ui-a11y-audit.spec.ts`、`scripts/tests/ui-contact-sheet.spec.ts` 与 `packages/client/ui-kit/tests/modal-focus-trap.spec.ts` 覆盖静态/文案扫描、色值解析（含 oklch/oklab）、WCAG 对比度与 2.5.8 间距例外、得分与负面清单规则、截图分组/分册拼图板规划（最长边 ≤1568px 与全局编号）/编号索引/HTML 转义与模态焦点陷阱循环/卸载清理。

### 3. 分册拼图板与索引 `scripts/ui-contact-sheet.mjs`

参考 [feitangyuan/onetake](https://github.com/feitangyuan/onetake) 的 contact sheet（`scripts/stills.py` / `scripts/gallery.py`：深色底板、红色等宽编号标签、均匀网格拼合）：把小图按模块拼成多张**分册板**而不是一张超长巨图——减少逐张翻图时间，同时保证每屏与文字可辨、人眼和视觉模型都能准确定位问题。

```bash
# 默认生成分册拼图板 + 编号索引（推荐）
node scripts/ui-contact-sheet.mjs --report .tmp/ui-audit/report.json
node scripts/ui-contact-sheet.mjs --report .tmp/ui-tour/report.json

# 单独把目录里的截图重拼为分册板
node scripts/ui-contact-sheet.mjs --dir .tmp/ui-tour

# 兼容旧单图模式（不推荐常规审查使用）
node scripts/ui-contact-sheet.mjs --dir .tmp/ui-tour --single --out .tmp/ui-tour/contact-sheet.jpg
```

- 输出：`<outDir>/contact-sheets/board-01.jpg …`、`<outDir>/contact-sheet-index.md` 与 `.json`。
- 默认分册规则：按模块分组（对话与顶栏 / 画布与骨架 / 智能体 / 会话库与素材库 / 科研能力库 / 创造工坊 / 社区论坛 / 设置与换肤 / 首启引导 / 1024 窄屏复测 / 宿主重入）；每板 `2 列 × 3 行 = 6 屏`，单屏缩略宽 `640px`，单板最长边自动限制在 `1568px` 内（超过则等比缩小 tile，避免视觉模型缩放丢细节）。
- 每张截图带全局连续编号 `#01…#NN`；索引文件列出「板号 / 拼图板路径 / 分组 / 尺寸 / 编号范围」以及「逐屏编号 → 原截图文件 + 页面/检查点」对照，便于先看板图定位、再按编号打开单张原图或裁剪区域复核。
- 可配参数：`--cols`（默认 2）、`--tile-width`（默认 640）、`--tiles-per-board`（默认 6）、`--max-board-dimension`（默认 1568）、`--out-dir`、`--index-base`、`--quality`（默认 86）、`--title`、`--subtitle`；`--single` 切回单张大图（默认缩高上限 14500px）。
- 两套主脚本每次运行结束默认自动调用 `buildContactSheets` 并写入 `report.json`（`contactSheets`）与 `summary.md`；旧次截图与旧 `board-*.jpg` 会在运行开始时清理。

### 4. 最新实测结果（2026-12-28 第 10 轮分册板复验）

最终验证基于修复后重新构建并重启的 `werden-dev` 实例（`http://127.0.0.1:3188/`）：

- **全界面遍历（`scripts/ui-coverage-tour.mjs`，`.tmp/ui-tour/`）**：检查点 **38/38 PASS**；左栏入口 **7/7（100%）**、素材库页签 **4/4（100%）**、设置页签 **11/11（100%）**、首启引导 4 阶段（认识工作台 **7/7** 页、账号与环境配置 **10/10** 项、研究者画像 **9/9** 步、新建第一个课题 **3/3** 步）；覆盖弹窗/菜单/浮层 **35 个**；`preferencesWritesTrapped=4`、`auxWritesTrapped=13`（服务端偏好与开发数据零污染）；`pageErrors=0`、`api5xx=0`；分册拼图板 **24 板 / 116 张截图**，单板最大 **1352×1492**、合计 **4673 KB**（`.tmp/ui-tour/contact-sheets/board-01…24.jpg`，索引 `.tmp/ui-tour/contact-sheet-index.md`；原第 8/9 轮单张巨图 1864×9663 已于第 10 轮改为分册板）。
- **UI 审美审查（`scripts/ui-aesthetic-audit.mjs --strict`，`.tmp/ui-audit/`，退出码 0）**：**P0=0 · P1=0 · P2=2**；八条原则得分 **P1–P5、P7 均为 100，P6 与 P8 为 96**；静态扫描 331 个客户端源码、2 个编译样式、59 份可见文案样本 **0 命中**；真机采样 **73 屏/状态**、**62 次无障碍审计**，设置页签 **11/11**、首启覆盖 **4 阶段（7/10/9/3）**；拦截 9 次服务端偏好写入、13 次首启/引擎写入；`pageErrors=0`、`api5xx=0`、`api4xx=2`（均为素材原图 404）；分册拼图板 **17 板 / 74 张截图**（单板最大 **1352×1492**，索引 `.tmp/ui-audit/contact-sheet-index.md`；代表板归档：[对话与顶栏](assets/workbench-ui-plan/r10-audit-board-dialogue.jpg)、[设置与换肤](assets/workbench-ui-plan/r10-audit-board-settings.jpg)、[首启引导](assets/workbench-ui-plan/r10-audit-board-firstrun.jpg)、[素材库](assets/workbench-ui-plan/r10-audit-board-library.jpg)、[1024 窄屏复测](assets/workbench-ui-plan/r10-audit-board-narrow.jpg)）。
- **可访问性与 UX 基线（参考 ui-ux-pro-max-skill）**：8034 处文本 WCAG AA 对比度核查 **0 违规**；仅图标按钮缺可访问名 **0**、表单缺标签 **0**、图片缺 `alt` **0**、结构性 Emoji **0**、正文字号 <12px **0**、行高 <1.3 **0**；24×24 指针目标违规 **30**（间距例外豁免 **290**，均为研究者档案 30 天趋势图日柱 22×260）；3 个核心模态真实键盘 Tab 焦点探测 **3/3 通过**（`escapes=0`）；`prefers-reduced-motion` 已声明、动效静态发现 0。四类负面清单：冗余文案 0、无效按钮 / 假控件 0、多余控件 0、不明所以的说明 / 黑话 0。
- **审查轮次收敛与残余 P2**：本轮首轮真机审查 44 项（P0=0 / P1=11 / P2=33，含 3 类规则误报）→ 机制去误报与首轮修复后 12 项（P0=0 / P1=3 / P2=9）→ 收敛剩余低对比文本后 **2 项（P0=0 / P1=0 / P2=2）**。残余 P2：① 设置「研究者档案」30 天趋势图 30 根日柱宽 22×260（略低于 24px 下限，作为高密月视图待优化项）；② 开发数据根内 2 条失效素材原图索引返回 404（`/werden/api/materials/.../image`），界面已展示「原图 加载失败」降级占位（见 [r7-after-library-figures.jpg](assets/workbench-ui-plan/r7-after-library-figures.jpg)）；脚本 `--strict` 仅对 P0/P1 阻断。
- **归档截图**：[本轮总览大图](assets/workbench-ui-plan/r9-audit-contact-sheet.jpg)、[会话库（修复后）](assets/workbench-ui-plan/r9-after-session-library.jpg)、[论文库（修复后）](assets/workbench-ui-plan/r9-after-library-papers.jpg)、[实验指标（修复后）](assets/workbench-ui-plan/r9-after-library-metrics.jpg)、[图表素材（修复后）](assets/workbench-ui-plan/r9-after-library-figures.jpg)、[文字原句（修复后）](assets/workbench-ui-plan/r9-after-library-sentences.jpg)、[团队配置（修复后）](assets/workbench-ui-plan/r9-after-agents-team.jpg)、[能力市场（修复后）](assets/workbench-ui-plan/r9-after-skills-market.jpg)、[研究者档案设置](assets/workbench-ui-plan/r9-after-settings-profile.jpg)、[外观设置](assets/workbench-ui-plan/r9-after-settings-appearance.jpg)、[首启密钥输入（修复后）](assets/workbench-ui-plan/r9-after-firstrun-setup-03.jpg)、[首启新建课题（修复后）](assets/workbench-ui-plan/r9-after-firstrun-topic-01.jpg)。（保留第 7/8 轮归档截图 `r7-*.jpg`、`r8-audit-contact-sheet.jpg`。）
- **外部依赖与未执行项**：`EXTERNAL_REQUIRED`：真实 OIDC 登录/注册完成态、真实外部大模型推理回合、论坛登录态发帖/回复/点赞写操作（外部社区索引偶发上游 504 超时降级）；`NOT_RUN`：慢网/断网下的四态动态故障注入、桌面宿主系统窗口控制栏、完整 `pnpm run gate` 全量串行 `pipeline`（已执行静态门禁与定向/分批 vitest）、`scripts/tests/sync-shadcn-ui.spec.ts` 完整运行（已执行 `node scripts/sync-shadcn-ui.mjs --check` 通过）。

---

## 三、界面设计原则（即审查原则）

审查任何界面时按以下 8 条逐项核对。每条包含「规则」与「可执行审查判据」，审查输出必须附**截图 + 具体页面/控件定位 + 违反条目编号 + 修改建议**，禁止只给「不够美观」这类不可执行的描述。

### 原则 1：布局骨架与空间归属唯一
- **规则**：框架外框（顶栏 + 左栏 L 型框）与主舞台分层明确、连续一体；页面标题由顶栏统一承载，主内容区不重复印同名大标题；左栏收起即彻底隐藏（宽度 0），展开后完整恢复原有布局宽度与条目排布。
- **审查判据**：切换「展开 → 收起 → 展开」后实测宿主侧栏宽度分别为 `正常值 / 0 / 正常值`，展开态导航项无窄条挤压、文字竖排或残影；任意页面不出现上下两个同名标题。

### 原则 2：配色与换肤统一（低饱和、语义令牌、弹层不串色）
- **规则**：颜色只消费 OKLCH 语义令牌，外观只有「皮肤 × 明暗」两个维度，色值全部来自 `ui:sync -- --themes` 生成的 Agent-UI 主题，不手写色板；浅色下左栏浅灰、舞台与卡片近白，深色下 sidebar < stage < card 逐级提亮；分段器、卡片、选中态在所有皮肤下对比可读。
- **审查判据**：
  - 代码层面：`packages/client/*` 无裸 `:root`、无 hex/rgb 字面量（含 CSS 注释）、无 Tailwind 固定色板类、无 `!important`，样式全部包裹在 `[data-werden-ui]` 内。
  - 真机层面：切换皮肤或明暗后，逐个打开弹窗、下拉、Popover、论坛与第三方嵌页，背景不突兀变白/变黑——**弹层必须挂到工作台 `PortalContainer`（位于 `[data-werden-ui]` 内）**；子页面**禁止在内层重复挂 `data-werden-ui`** 导致令牌被重置（论坛白底即此类缺陷）。
  - 可访问性对比度：文本与关键控件满足 WCAG AA（正常文字 ≥ 4.5:1、大号文字 ≥ 3:1），浅/深/炭灰模式分别核验，包含 `opacity` 叠加后的实际对比度。

### 原则 3：容器层级收敛，拒绝多层套壳
- **规则**：主舞台外层不再包无意义白壳/边框壳；一级卡片 `rounded-lg bg-card` 浮于画布底色之上；卡片内部用留白与分割线组织信息，不「卡套灰盒再套输入框」。分段控件全局统一为「浅灰轨道 + 浮起选中块」一种视觉语言。
- **审查判据**：从视口根节点到正文文本的带背景/边框容器层数常规页面 ≤ 2、弹窗内 ≤ 3；相邻卡片圆角、内边距、边框粗细一致；不存在纯装饰性空壳 `div`。

### 原则 4：线条、图标与头像清晰一致
- **规则**：全工作台线性图标统一细线宽（与左侧栏一致，`stroke-width: 1.5`）；头像清晰可读、不被徽标遮挡；素材图自带的透明留白不能让人物缩成一小点。
- **审查判据**：
  - 抽查各页面 `svg` 计算样式 `stroke-width` 均为 `1.5px`。
  - 头像尺寸不低于可读阈值：会话列表/下拉项 ≥ 34px（推荐 34–36px）、会话行 36px、顶栏触发器 ≥ 26px；`<img>` 单层铺满容器（不套多层不同尺寸的圆框），素材边缘留白通过适度放大（如 `scale(1.28)`）裁掉，肉眼放大不糊。
  - 角标/徽标缩至外角（如 `size-3`、偏移外角 1–1.5 单位），不遮挡人脸五官或主体。

### 原则 5：行高与对齐节奏稳定，窄屏不破版
- **规则**：同类列表行等高且不被弹性布局压缩；副标题/副信息单行截断，无内容时保留占位行高；英文单词、链接、长题名不折出孤行或被硬切半个单词。
- **审查判据**：同类列表所有行的 `getBoundingClientRect().height` 完全一致（重点检查带 `max-h-*` 的 flex 下拉容器——**列表项必须加 `shrink-0`**，否则 11 项会被整体压扁）；副标题行统一 `truncate`（不要混用 `block` + `line-clamp-*` 造成 CSS 冲突）；在 1024px 窄视口下无横向滚动条、无按钮文字折成两行孤字。

### 原则 6：控件名实相符，交互有闭环（零假控件）
- **规则**：按钮承诺什么就执行什么；主次要动作层级清晰（如「安装」为主按钮、「下载 zip」为次按钮）；用户点击页面底部的卡片按钮后，反馈必须出现在当前视口内。
- **审查判据**：
  - 不存在写死不变的开关、只在 hover 才露出的假状态、无 `title` 说明的永久置灰按钮；尚未实现的入口要么接真实能力，要么显式标注「即将上线」并说明原因。
  - 点击底部按钮后，反馈以模态或浮动提示出现在视口可见区域内（不能只在页面顶部插入一条用户看不到的提示）；异步任务有 loading 态、防重复提交与失败提示。
  - 可访问性闭环：每个仅图标按钮具备可访问名称；每个输入/下拉/文本域关联可见 `label` 或 `aria-label`（仅 placeholder 不算标签）；模态弹窗 Tab/Shift+Tab 焦点循环不逃逸到背景（真实键盘探测 `escapes=0`）；指针目标 ≥24×24 CSS px 或满足 WCAG 2.5.8 间距例外。

### 原则 7：文案人话化、去重与信息密度克制
- **规则**：面向入门科研人员说人话，不暴露内部实现细节；同一信息在同一屏只出现一次；空态给出原因与下一步动作。
- **审查判据**：
  - 界面正文（含弹窗、空态、按钮 `aria-label`/`title`）无英文原始枚举值、`degraded`、内部 slug、`preset: cordis`、内部目录 `workshop/`、原始错误码、`SHA-256`、`OIDC` 括号术语等直出——技术诊断信息统一收进 `<details>`「技术详情」折叠区（测试锁定的配置键名除外）。自动审查同时跑**真机可见文案采样**与**源码可见文案静态扫描**（`scanClientVisibleCopy`），避免只采样一屏漏掉未展开弹窗。
  - 不重复印当前课题名、当前分身名、同一计数、日期分组重复标签；单位写中文全称（分钟 / KB / 题）；实验指标列头与筛选胶囊均走 `METRIC_ZH` 中文映射。
  - 空态模板统一为「为什么空 + 能做什么（可点击按钮）」（例如时间筛选无结果显示「查看全部时间」、工坊空态显示「去对话里制作」/「清空搜索」按钮，而非只写一句干巴巴的「暂无数据」）。
  - 每次审查由 `report.json` 的 `negativeLists` / `summary.md`「四类负面清单专项排查」单独输出**冗余文案、无效按钮、多余控件、不明所以的说明**四类统计，逐条决定去留，不做「保留以防万一」。
  - 排版可读性：正文/列表正文 ≥ 12px，长段落行高 ≥ 1.3（12px 配 16px 行高≈1.33 视为紧凑可读下限）；内容图片具备 `alt`（装饰图显式 `alt=""`），导航/按钮/标题不使用 Emoji 充当结构性图标。

### 原则 8：四态完备、数据真实、审查结果可复现
- **规则**：加载、空态、降级、就绪/错误四态分离且可辨识；公共只读内容不因游客身份强制报错；审查结论必须以真实运行证据为准。
- **审查判据**：
  - 加载态用骨架屏而非整块转圈或闪白；降级态用琥珀色提示条明确写出原因与影响，并给「重试」与替代路径（遵循 AGENTS.md 的 `degraded` + `reason` 契约，绝不伪装成功）；错误条带可读说明。素材原图接口 404 必须记录进报告并呈现降级占位。
  - 未登录状态下社区论坛等公开内容可正常浏览（公共只读接口匿名可读、写操作引导登录，不在列表区弹 401 报错）。
  - 审查覆盖率由四套脚本（`ui-coverage-tour.mjs` + `ui-aesthetic-audit.mjs` + `ui-a11y-audit.mjs` + `ui-contact-sheet.mjs`）协同计算并输出 `report.json` + `summary.md` + 逐页截图与分册拼图板/编号索引；**未执行的检查项必须标 `NOT_RUN`，外部依赖未就绪标 `EXTERNAL_REQUIRED`**，严禁用旧截图、手工抽几张图或未跑完的套件冒充全量通过。

---

## 四、第 7 轮审查发现与整改对照（2026-12-28）

| 页面 / 位置 | 违反条目 | 审查证据（修复前 → 修复后） | 具体改法 |
| --- | --- | --- | --- |
| 源码静态：`packages/client/ui-kit/src/client/registry/styles/agent-ui-motion.css:101` | 原则 2（P2） | 静态审查报告 `P1-01` 命中 `101: animation: none !important;` → 静态扫描（330 源码 + 2 编译样式 + 325 源码文案文件）**0 命中** | 移除 `animation: none !important` 的 `!important`，保留 `@media (prefers-reduced-motion: reduce)` 并在 `ui-sync.lock.json` 仅同步 `globals.synced`。 |
| 社区论坛（`forum` / `narrow-forum`）：`packages/client/ui-kit/src/client/forum/forum-shell.tsx:695` 与论坛根级选择器 | 原则 2（P2） | `report.json` 实测 `nestedWerdenUi: 1 → 0`，`forum-charcoal` `--forum-paper=oklch(0.205 0 0)` 保持暗色；截图 [r7-after-forum.jpg](assets/workbench-ui-plan/r7-after-forum.jpg) / [r7-after-forum-charcoal.jpg](assets/workbench-ui-plan/r7-after-forum-charcoal.jpg)（修复前后像素一致，因炭灰规则恰好由更高优先级选择器兜底，但重复主题根属结构违规，易在换肤或增量样式中复现串色） | `ForumShell` 新增 `embedded` 属性并由 `ForumEntry` 传入；工作台内不再挂载内层 `data-werden-ui=""`。同步把 `werden-tokens.css`（基础令牌/容器查询、不可用态、危险色）与 `research-frame-modes.css` 中依赖同节点属性的论坛选择器扩展为 `[data-werden-ui] [data-slot="forum-shell"]` 后代兼容选择器，确保嵌入态完整继承 `--forum-*` 令牌与 `@container forum` 查询，并在 `workbench-ui-overhaul.spec.ts` 增加回归断言。 |
| 1024px 窄屏 · 素材库 · 图表素材工具栏 `legacy-upgrade-banner` | 原则 5（P5） | `report.json` `narrow-library-figures.overRight`: `[{slot:"legacy-upgrade-banner", right:1034}]` → `[]`；截图 [r7-before-narrow-library-figures.jpg](assets/workbench-ui-plan/r7-before-narrow-library-figures.jpg) → [r7-after-narrow-library-figures.jpg](assets/workbench-ui-plan/r7-after-narrow-library-figures.jpg) | `research-library.tsx` 工具栏右侧组在 `<@3xl/library` 改整行折行（`basis-full` + `@3xl/library:basis-auto @3xl/library:flex-none`），升级提示条加 `min-w-0 flex-wrap`。 |
| 素材库 · 实验指标表头与筛选胶囊（`bleu` / `specification`） | 原则 7（P7） | `report.json` `library-metrics.tableHeaders`: 含 `"bleu"` / `"specification"` → `["BLEU 分数", "规范符合度"]`；截图 [r7-before-library-metrics.jpg](assets/workbench-ui-plan/r7-before-library-metrics.jpg) → [r7-after-library-metrics.jpg](assets/workbench-ui-plan/r7-after-library-metrics.jpg) | 两份 `experiment-library-helpers.ts` 的 `METRIC_ZH` 补齐 `bleu → BLEU 分数`、`specification → 规范符合度` 及常用评测指标映射；列头与筛选胶囊走 `metricColumnLabel`。 |
| 设置弹窗遮罩与头部按钮重名 `关闭设置窗` | 原则 6（P6） | 审查脚本设置关闭按钮计数 `2 → 1`，通用弹窗/遮罩重名 `aria-label` 检测 0 命中；截图 [r7-after-settings-appearance.jpg](assets/workbench-ui-plan/r7-after-settings-appearance.jpg) | `research-settings.tsx` 遮罩按钮 `aria-label` 改为 `点击遮罩关闭设置`；审查脚本新增跨弹窗/遮罩的重复可交互 `aria-label` 检测 `duplicateDialogAriaLabels`。 |
| 创造工坊空态 / 打包回执、能力市场确认与导入预览、模型包 / 论文阅读 / 对象摘要、科研账号文案 | 原则 7（P7） | 源码可见文案静态扫描 0 命中；18 份真机弹窗/页面文案采样 0 命中 | 工坊空态改为「还没有本地科研包草稿」+「去对话里制作」/「清空搜索」真实按钮，去除 `workshop/` 路径与错位按钮名；`SHA-256` 收进 `<details>`「技术详情（校验指纹）」；`未就绪 · degraded:` 改「尚未就绪：…」；`KiB` 统一 `KB`；`（OIDC）` 改为统一科研账号。 |
| 创造工坊 · 安装复核弹窗（`market-hub-panel.tsx:1109-1110` `InstallReviewModal`） | 原则 7（P7） | 迭代复跑真机弹窗采样命中 `许可证：MIT · SHA-256：3e76c517…` → 修复后同一弹窗采样 0 命中，见 [r7-after-workshop-install-dialog.jpg](assets/workbench-ui-plan/r7-after-workshop-install-dialog.jpg) | 弹窗头部主行仅保留来源与许可证，校验指纹移入 `<details>`「技术详情（校验指纹）」；同步增强 `scanClientVisibleCopy` 新增 `jsxFragmentRe` 覆盖 `{表达式}` 后的行内 JSX 片段（如 `{license} · SHA-256：{hash}`），并在 `scripts/tests/ui-aesthetic-audit.spec.ts` 增加用例。 |

### 补充轮：首启全阶段、设置全页签与总览大图（2026-12-28）

- **覆盖补全**：`scripts/ui-coverage-tour.mjs` 由 35 扩充至 **38 检查点**（首启引导拆为 34–37 四个检查点：认识工作台 7 页 + 素材灯箱、账号与环境配置 10 项、研究者画像 9 步、新建第一个课题 3 步；设置弹窗 11 页签继续动态枚举逐页截图）；`scripts/ui-aesthetic-audit.mjs` 同步覆盖设置全部 11 页签与首启 4 阶段 29 屏，真机采样由 32 屏/18 份文案提升至 **73 屏/状态、59 份文案样本**；首启/引擎写请求新增本地拦截（遍历 `auxWritesTrapped=13`，审查偏好 9 次 + 首启/引擎 13 次），开发数据零污染。
- **总览大图（参考 [feitangyuan/onetake](https://github.com/feitangyuan/onetake) contact sheet）**：新增 [scripts/ui-contact-sheet.mjs](../../scripts/ui-contact-sheet.mjs) 与 [scripts/tests/ui-contact-sheet.spec.ts](../../scripts/tests/ui-contact-sheet.spec.ts)，两个主脚本结束时自动把全部截图拼成一张带标题、汇总标签、红色等宽编号与说明的深色大图（自动清理旧次截图、超高自动缩放、支持独立 CLI `--dir` / `--report`）。遍历输出 `contact-sheet.jpg`（**116 张 · 1864×9663 · 2339 KB**，`.tmp/ui-tour/contact-sheet.jpg`）；审查输出 `contact-sheet.jpg`（**74 张 · 1864×6389 · 1394 KB**，归档：[r8-audit-contact-sheet.jpg](assets/workbench-ui-plan/r8-audit-contact-sheet.jpg)）。
- **复验结果**：扩充后遍历 **38/38 PASS**（首启 7/10/9/3、弹层 35、`pageErrors=0`、`api5xx=0`）；严格审美审查仍为 **P0=0 · P1=0 · P2=1**（仅开发数据根失效素材 404，P1–P7 均 100、P8 96）；脚本单测 2 文件 **11 个用例通过**，静态扫描 0 命中，静态门禁 5 道全部 PASS。


### 第 9 轮补充：参考 ui-ux-pro-max-skill 的可访问性与交互审查（2026-12-28）

- **机制增强**：新增 `scripts/ui-a11y-audit.mjs`（参考 [nextlevelbuilder/ui-ux-pro-max-skill](https://github.com/nextlevelbuilder/ui-ux-pro-max-skill) 的 10 类优先级与 Pre-Delivery Checklist），并在 `scripts/ui-aesthetic-audit.mjs` 接入全屏 DOM 审计与 3 个核心模态的真实键盘 Tab 焦点探测；`summary.md` 新增「参考 ui-ux-pro-max 的自动化 UX 覆盖（10 类优先级）」对照表，`report.json` 新增 `a11yAudit` 与 `focusTraps`。
- **审查轮次收敛**：初版真机审查 44 项（P0=0 · P1=11 · P2=33）→ 补齐 `oklab()` 解析、闭合 `<details>` 可见性、全视口遮罩排除与 1.3 行高基线并修复首启标签/对比度后降至 **12 项**（P0=0 · P1=3 · P2=9）→ 收敛其余低对比文本后最终通过：**P0=0 · P1=0 · P2=2**（P1–P5、P7 均 100，P6/P8 96；8034 处文本对比度核查 0 违规，图标按钮/表单标签/alt/Emoji/小字/行高违规全部归零，焦点陷阱 3/3）。
- **已修复缺陷对照**：

| 页面 / 位置 | 违反条目 | 审查证据（修复前 → 修复后） | 具体改法 |
| --- | --- | --- | --- |
| 设置弹窗 / 首启引导 / 工坊安装复核弹窗（模态键盘循环） | 原则 6（P6） | 真实键盘 Tab 30–40 次探测焦点逃逸 → 3/3 通过（`escapes=0`） | 新增 `use-modal-focus-trap.ts` 并在 `HostSurface` 挂载：Tab/Shift+Tab 在最顶层 `[role="dialog"][aria-modal="true"]` 内循环、背景焦点拉回、跳过 `disabled` 与闭合 `<details>` 隐藏控件、卸载移除监听；同步补 `modal-focus-trap.spec.ts`。 |
| 会话库历史时间/计数（`topic-intake/style.css`） | 原则 2（P2） | `report.json` 实测 `.wi-history-time` 2.78–2.86:1、`.wi-history-count` 3.27:1 → 0 对比度违规 | 移除 `opacity: .68` / `opacity: .75`，时间字号 10.5px→11px；只读原文说明 `.wi-reader-note` 11px→12px；`.wi-storage summary` 补 24px 最小高度。 |
| 素材库 · 论文库 / 图表素材 / 实验指标 / 文字原句 / 团队配置 / 能力市场 / 对话首页（低对比次要文字） | 原则 2（P2） | 第二次真机审查命中 10 类低对比（2.08–4.33:1，含 `text-muted-foreground/50`–`/80`、`MD` 徽标、`已安装` 徽标）→ 最终 8034 处文本对比度违规 **0** | `paper-table.tsx` 徽标改 `bg-success/15 text-foreground` 并去除 `/50`–`/80` 透明度；`experiment-library-panel.tsx`、`research-library.tsx`、`research-agent-hub.tsx`、`derived-library.tsx`、`session-list.tsx`、`capability-market-panel.tsx`、`composer-panel.tsx`、`research-detail.tsx`、`research-office.tsx`、`research-mini-composer.tsx` 等统一去除 `text-muted-foreground` 低透明度，统一 foreground 语义对比。 |
| 首启引导 · 账号与环境配置 / 新建第一个课题（`research-first-run-flow.tsx`） | 原则 6（P6） | 表单控件缺标签 10 个 → 0 | 为 MinerU 等密钥框、WebVPN 高校搜索、ScanSci 入口/邮箱、SSH 主机/远程目录、Lean 4/Lake 目录、通用路径输入、新建课题名称与核心问题补齐 `htmlFor/id` 或 `aria-label`。 |
| 设置 · 外观/科研偏好/模型路由/文献解析/机构授权/关于/工作区存储、研究画布（小目标） | 原则 6（P6） | 24×24 小目标 54 个（含 4 个开关遮罩误报）→ 30 个（均为研究者档案 30 天趋势图日柱 22×260；间距例外豁免 290 个） | 修正全视口遮罩关闭按钮的间距例外排除逻辑；外观恢复默认按钮补 `inline-flex min-h-6 items-center`；各 `<summary>` 补 `min-h-6 py-1`（保持展开三角）；画布浮动胶囊按钮补 `inline-flex min-h-6 items-center`。 |
| 能力市场卡片脚注 298 处 10px、首启/工作区多处 12px/16px（1.33）行高 | 原则 7（P7） | 小字 299 处、行高不足 18 处 → **0 / 0** | `capability-market-panel.tsx` 4 处 `text-2xs` 升 `text-xs`；行高基线由 1.35 调整为 1.3（12px 配 16px 行高属紧凑可读下限），不误伤 Tailwind `text-xs`。 |
| 审查误报（首启「创建课题」1.02:1、运行时设置 7 个隐藏按钮、4 个设置页签开关） | 机制（P2/P6） | 44 项误报 → 规则修正后误报 0 | `ui-a11y-audit.mjs` 补齐 `oklab()` 解析；闭合 `<details>` 隐藏节点不参与可见控件/目标审计（`<summary>` 保留）；24px 间距例外忽略全视口模态遮罩关闭层。 |

- **残余 P2**：设置「研究者档案」30 天趋势图 30 根日柱宽 22×260 CSS px（月视图高密柱状图，略低于 24px 宽度下限，作为已记录 P2 待优化）；开发数据根 2 条失效素材原图 404（界面已展示「原图 加载失败」降级占位）。最终审查总览图 74 张 · 1864×6389 · 1396 KB，归档：[r9-audit-contact-sheet.jpg](assets/workbench-ui-plan/r9-audit-contact-sheet.jpg)（第 9 轮单图历史归档；自第 10 轮起默认改为分册拼图板，见下节）。

### 第 10 轮补充：分册拼图板与全流程 Skill（2026-12-28）

- **默认输出改为「分册拼图板 + 编号索引」**（解决单张 1864×9663 巨图缩放后看不清小字、难以定位的问题）：`scripts/ui-contact-sheet.mjs` 重写为 `buildContactSheets`，按模块分组输出 `contact-sheets/board-01.jpg …`（默认 `2 列 × 3 行 = 6 屏/板`、单屏缩略宽 `640px`、单板最长边自动限制在 `1568px` 内），每张截图带全局连续编号 `#01…#NN`，同时生成 `contact-sheet-index.md` 与 `.json`（板号 / 分组 / 尺寸 / 编号范围 / 逐屏编号 → 原始截图文件与页面标签）。保留 `--single` 与 `buildContactSheet` 兼容旧单图模式（不推荐常规审查使用）。
- **两套主脚本集成与稳定性修复**：`scripts/ui-coverage-tour.mjs` 与 `scripts/ui-aesthetic-audit.mjs` 默认调用 `buildContactSheets`，`shot()` 写入 `group`，`report.json` 记录 `contactSheets`，`summary.md` 输出分册索引；CLI 新增 `--sheet-tiles`（默认 6）、`--sheet-max-dim`（默认 1568），`--sheet-cols`/`--sheet-width` 默认 `2`/`640`。同时加固异步交互步骤：退出重入后关闭残留 `.wi-panel`/首启弹层并只点击真实课题卡片 `.wi-topic-open`；工坊复核弹窗、论坛标签页与能力市场类型切换使用 `:visible` + 重试 + 选中态核验（技能详情弹窗优先显式点击关闭图标）。
- **全流程工作区 Skill**：新增 [`.agents/skills/werden-ui-ux-audit/`](../../.agents/skills/werden-ui-ux-audit/SKILL.md)（`SKILL.md`、3 份参考文档 `references/design-principles.md` / `ui-ux-pro-max-checklist.md` / `coverage-and-triage.md` 与一键编排脚本 `scripts/run-ui-review.mjs --mode static|audit|tour|all`），固化「启动/确认实例 → 静态预检 → 真机严格审查 → 全界面遍历 → 看分册板定位编号并回查单图 → 修复与同提交测试 → 重建重启复验 → 归档与门禁」闭环。
- **第 10 轮复验结果（2026-12-28）**：
  - 全界面遍历（`.tmp/ui-tour/`，退出码 0）：**38/38 PASS**；侧栏 **7/7（100%）**、素材库 **4/4（100%）**、设置 **11/11（100%）**、首启 **7/10/9/3**、弹层 **35**；`prefsTrapped=4`、`auxWrites=13`、`pageErrors=0`、`api5xx=0`；分册拼图板 **24 板 / 116 张截图**，单板最大 **1352×1492**，合计 **4673 KB**，索引 `.tmp/ui-tour/contact-sheet-index.md`。
  - 真机严格审美审查（`.tmp/ui-audit/`，`--strict` 退出码 0）：**P0=0 · P1=0 · P2=2**（P1–P5、P7 均 100，P6/P8 96）；8035 处文本对比度 0 违规、焦点陷阱 3/3、设置 11/11、首启 7/10/9/3；分册拼图板 **17 板 / 74 张截图**，单板最大 **1352×1492**，索引 `.tmp/ui-audit/contact-sheet-index.md`；代表板归档：[r10-audit-board-dialogue.jpg](assets/workbench-ui-plan/r10-audit-board-dialogue.jpg)、[r10-audit-board-settings.jpg](assets/workbench-ui-plan/r10-audit-board-settings.jpg)、[r10-audit-board-firstrun.jpg](assets/workbench-ui-plan/r10-audit-board-firstrun.jpg)、[r10-audit-board-library.jpg](assets/workbench-ui-plan/r10-audit-board-library.jpg)、[r10-audit-board-narrow.jpg](assets/workbench-ui-plan/r10-audit-board-narrow.jpg)。
  - 残余 P2 同第 9 轮：① 研究者档案 30 天趋势图日柱 22×260（30 处）；② 开发数据根 2 条失效素材原图 404（已展示降级占位）。
  - 脚本单测：`scripts/tests/ui-contact-sheet.spec.ts`、`ui-aesthetic-audit.spec.ts`、`ui-a11y-audit.spec.ts` 3 文件 **19 个用例全部通过**；工作区 Skill `run-ui-review.mjs --mode static` 通过（静态审查 0 项发现）。
