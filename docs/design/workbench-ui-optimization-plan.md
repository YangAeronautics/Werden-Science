# Werden Science 科研工作台 UI 统一与多皮肤优化计划

> **历史文档说明**：本文件是 2026-12-27/28 的 UI 优化方案与评审记录。文中出现的启动方式、固定端口 `3188` 与「Werden开发预览.cmd」等仅作当时记录（该桌面脚本仓库中不存在）。当前本地 web 科研智能体开发环境（唯一入口、一人一 profile、`dev-run` 工具链、`doctor`、worktree 初始化与清理）统一以 **[docs/dev/README.md](../dev/README.md)** 为准。

- **文档状态**：方案评审稿（待确认默认配色与排期后进入实施）
- **编写日期**：2026-12-27
- **代码基线**：`main` 分支 `464c0423`（远端最新提交）
- **实测环境**：开发专用 profile `werden-dev`（`http://127.0.0.1:3188/`），25 个 `@werden-science/*` 包全部 junction 链接本仓库源码
- **关联原则**：本计划将需求方补充的三条原则作为顶层验收准则，与走查中发现的工程/交互问题一并纳入：
  1. **原则① 整体 UI 设计统一**：同一套视觉语言、同一套页面骨架、同一套术语与状态表达；
  2. **原则② 消除多层嵌套容器**：主舞台直接承载内容，去掉外层套壳卡片与重复工具横带；
  3. **原则③ 配色与多皮肤体系**：主界面采用**低饱和度浅灰色**，**L 型顶栏和侧栏采用黑底（深色低饱和）**；将该「深框浅台」规律推广到 Agent-UI 多皮肤体系，并优化配色设定入口。

> 约束提醒：所有样式改动必须遵守根目录 `AGENTS.md` 第 1 节——包在 `[data-werden-ui]` 作用域内、消费 OKLCH 语义令牌，不写裸 `:root`、硬编码 `#hex` / `rgba(...)`，不用 `!important` 覆盖宿主布局，不改宿主 `html/body` 属性。本计划所有效果预览均基于运行时令牌覆盖实测，未修改产品源码。

---

## 目录

- [1. 证据基线与走查方法](#1-证据基线与走查方法)
- [2. 顶层问题总览与优先级](#2-顶层问题总览与优先级)
- [3. 原则①：整体 UI 统一方案](#3-原则整体-ui-统一方案)
- [4. 原则②：消除多层嵌套容器方案](#4-原则消除多层嵌套容器方案)
- [5. 原则③：配色与多皮肤设定优化方案](#5-原则配色与多皮肤设定优化方案)
- [6. 各主界面问题与修改清单](#6-各主界面问题与修改清单)
- [7. 工程改动范围与仓库规范](#7-工程改动范围与仓库规范)
- [8. 分阶段实施计划（对应分支与 PR 拆分）](#8-分阶段实施计划对应分支与-pr-拆分)
- [9. 验收标准与视觉回归矩阵](#9-验收标准与视觉回归矩阵)
- [10. 本地开发预览方式](#10-本地开发预览方式)

---

## 1. 证据基线与走查方法

### 1.1 走查方法

- 使用本机 Playwright `chromium-1248` 启动**独立无头浏览器**（不干扰用户窗口），在 `http://127.0.0.1:3188/` 通过带令牌地址完成登录并进入科研工作台。
- 采集矩阵：
  - **1440×820 浅色全量**：对话首页、画布、会话库、智能体（团队配置 / 科研办公室）、素材库（论文库 / 图表素材 / 文字原句 / 实验指标）、科研能力库（能力目录 / 能力市场 / 科研能力市场）、工坊、论坛，共 14 张；
  - **深色主题** 1440×820 对话首页；
  - **1024×768 窄屏** 对话首页、智能体、科研能力库；
  - **多皮肤令牌小样** 与最终 **9 套「深框浅台」全尺寸渲染**。
- 同步采集量化指标：横向溢出容器（`scrollWidth > clientWidth`）、右侧越界裁剪节点、卡片边框嵌套最大深度（`maxNest`）、4xx/5xx 网络响应（`httpErrors`）以及计算后的背景色值。

### 1.2 与旧版 `v0.2.0` 截图对比（避免误把旧问题算到新代码头上）

走查前用户提供的 7 张截图来自 `v0.2.0` 发布包（当时 3180 由外部 DS Bot 会话加载 GitHub `v0.2.0` 打包副本）。在最新 `main`（`464c0423`）上对比：

| 项目 | `v0.2.0` 表现 | 最新 `main`（`464c0423`）实测 |
| --- | --- | --- |
| 左栏「论坛」 | 未显示（左栏只有 6 项含会话库） | 已显示，且「会话库」插槽同时存在，左栏共 **7 个**平级外观入口；但「论坛」通向未启用页 |
| 论文标题污染 | 出现 `<mml:math ...>` 原始标签 | 本次样本标题干净，未复现标签污染；但「刊名」列大面积空白，年份存在 2027 等异常值（数据清洗问题） |
| 科研能力市场读条 | 停在「正在读取社区索引…」单行灰字 | 需等到社区接口超时（504 `COMMUNITY_TIMEOUT`）后才出列表并弹**红色降级条**；超时前仍只有一行灰字 |
| 能力市场报错 | `GitHub 市场仓 ... 返回 HTTP 404` | 出现「连接超时」与「HTTP 404」两种远端失败，均回退本地镜像；默认远端仓库地址本身不可用 |

---

## 2. 顶层问题总览与优先级

优先级定义：**P0** = 影响基本可用性 / 第一眼明显损坏；**P1** = 违反三条顶层原则、造成认知混乱；**P2** = 细节打磨与文案/数据呈现优化。

| 编号 | 级别 | 关联原则 | 问题摘要 | 主要证据 |
| --- | --- | --- | --- | --- |
| `IA-01` | P1 | ① | 「科研能力库」顶部拼出 `能力目录 / 能力市场 / 科研能力市场` 三个页签，两个市场概念重叠，且「科研能力市场」降级后的列表与「能力目录」高度重复 | `before-skills-market.jpg`、`before-skills-research-market.jpg` |
| `IA-02` | P0 | ① | 「论坛」作为第 6 个固定全局入口展示在左栏，但 bundle 默认 `disabled: true`，点击进入大面积空白的「未启用」提示页，且使用宋体衬线与方角按钮 | `before-forum.jpg` |
| `IA-03` | P1 | ①③ | 论坛、`topic-intake` 会话库与工作台其余页面使用三套独立样式体系（`forum-*` / `wi-*` / Tailwind 语义类），换肤与明暗切换不一致 | `forum-ui.tsx`、`topic-intake/style.css` |
| `LD-01` | P0 | ① | 科研能力市场用 `Promise.allSettled` 等齐 5 个请求，本地 Skill 数据被远程市场超时扣住；加载态仅一行灰字无骨架；降级状态误用红色 `destructive` 错误样式 | `capability-market-panel.tsx`、`hub-http.ts` |
| `WK-01` | P1 | ①③ | 工坊页面直接复用市场头部，显示与本地 DIY 无关的数据库搜索框、GitHub 仓库输入框和 404/超时黄条，且占位符与仓库 slug 均被截断 | `before-workshop.jpg` |
| `NEST-01` | P1 | ② | 多个页面最外层套一个带约 15px 灰边距的圆角白底卡片壳，内层再套卡片，卡片内再套边框内容框，嵌套深度普遍 2 层、部分 3 层 | `before-agents-office-light.jpg`、`before-workshop.jpg` |
| `NEST-02` | P1 | ①② | 顶部横带过多：对话页 2 层顶栏 + 输入舱上方状态条 + 正文重复「会话历史」；画布页叠 3 条横栏且「关系图例」上下出现两次；会话库列表前叠 5 条标题/筛选横带 | `before-home-light.jpg`、`before-canvas-light.jpg`、`before-session-library-light.jpg` |
| `HOME-01` | P1 | ② | 分身横条 `research-agent-presets` 在 1440px 下可见宽 1017px、内容宽 1432px，隐藏滚动条且无箭头/渐隐提示，右侧「添加」与后续分身被藏；头像星标超出胶囊左上角 | `before-home-light.jpg` |
| `RESP-01` | P0 | ①② | 1024px 窄屏下品牌 `Werden Science` 在左栏头与顶栏左侧**同时出现两次**，且「会话历史」胶囊按钮直接压在分身名称上遮挡文字 | `before-narrow-1024.jpg` |
| `CLR-01` | P1 | ③ | 浅色默认皮肤下 L 型顶栏与侧栏同为 `oklch(0.954)` 浅灰、主卡片纯白 `oklch(1)`，L 框与主区只有细线分隔；深色模式下主舞台反而比侧栏更黑，黑色分身头像融进背景 | `before-home-light.jpg`、`before-dark-home.jpg` |
| `CLR-02` | P1 | ③ | 底层主题文件定义了 9 套皮肤，但 `ResearchSkin` 类型与设置面板写死只开放 3 套；且 `research-sidebar-root`、`research-workbench` 各自挂 `data-theme` 重复声明令牌，局部颜色不统一 | `agent-ui-themes.css`、`research-settings.tsx` |
| `SL-01` | P1 | ② | 会话库列表列被 CSS 固定为 `45%`（约 480px），标题大量省略并露出 `@"写作\\..."` 原始双反斜杠路径；右侧 55% 未选中时大片空白；页头 5 层横带 | `before-session-library-light.jpg` |
| `LIB-01` | P2 | ① | 文字原句先显示中文译文、英文原句截断为 `...` 并漏出 Markdown 转义反斜杠；底部 3 个操作无主次样式 | `before-library-quotes.jpg` |
| `LIB-02` | P1 | ② | 实验指标表实测宽 1500px > 容器 1110px，最后一列表头在右边界被硬裁断；英文原始 key 与中文混排；数值与单位折行、`0` 空值多，行高超过 110px | `before-library-metrics.jpg` |
| `SKL-01` | P2 | ① | 能力目录卡片右上角开关、底部左侧绿点「就绪」、底部右侧「未启用」三处状态表达并存，「就绪 / 未启用」字面互相矛盾 | `before-skills-catalog.jpg` |
| `AG-01` | P2 | ①② | 智能体列表 `<small>` 副标题截断约 45%（`scrollWidth 369 / clientWidth 199`），树形折线粗重，子项层级缩进不齐；科研办公室下半屏留白且全是 0 的统计板 | `before-agents-light.jpg`、`before-agents-office-light.jpg` |

---

## 3. 原则①：整体 UI 统一方案

### 3.1 收敛三套样式体系为一套语义体系

现状：
1. 主工作台与智能体页使用 Tailwind + shadcn/ui-kit 组件 + OKLCH 语义变量；
2. 课题与会话库（`packages/client/ui-kit/src/client/topic-intake/style.css`）使用独立的 `wi-*` 手写 CSS 类（`11px` 间距、`17px/21px` padding 等非标数值，自定义圆角与边框）；
3. 论坛（`packages/client/ui-kit/src/client/forum/forum-ui.tsx` + `werden-tokens.css` 的 `--forum-*` 变量）从社区 Flarum 主题移植，标题用 `--forum-serif`（宋体）、按钮用 `forum-button-ghost` 方角样式。

**整改方案**：
- 新建/复用统一包装组件 `ResearchPageShell`（放在 `research-workbench/` 内），所有主屏统一通过它渲染顶栏与内容舞台；业务视图只提供内容，不再自带整页外层圆角白壳。
- `ForumUnavailable`、`forum-login-guide` 等论坛壳层状态**改用 ui-kit 的 `Empty` / `Card` / `Button` 组件**（无衬线字体、`rounded-md` 按钮）；论坛已启用后的社区列表内容如保留 `forum-*` 类，必须把 `werden-tokens.css` 中的 `--forum-card`、`--forum-ink`、`--forum-card-border`、`--forum-serif` 映射为 `var(--card)`、`var(--foreground)`、`var(--border)` 与主无衬线字体栈。
- `topic-intake/style.css` 保留布局定位属性（grid/flex），把颜色、圆角、字号、间距全部对齐 Tailwind 刻度与 OKLCH 令牌（圆角统一 `var(--radius)` 或 `8px`，边框统一 `var(--border)`，背景统一 `var(--card)`，文字统一 `var(--foreground)` / `var(--muted-foreground)`），消除 `wi-panel`、`wi-box` 自带的第二层边框底色。

### 3.2 统一页面骨架：一屏最多「1 条全局顶栏 + 1 条内容工具栏」

现状各屏顶栏形态不一：
- 对话/画布：顶栏（品牌/切换/通知）+ 第二行分身胶囊横条；
- 智能体：外层 `团队配置 | 科研办公室` 胶囊 + 第二行 `导入文件 / 社区智能体 / 已归档` 工具条；
- 素材库：只有顶部 `论文库 / 图表素材...` 胶囊，无页面标题；
- 科研能力库：只有顶部 `能力目录 / 能力市场 / 科研能力市场` 胶囊；
- 会话库：独立整页 H1「会话库」+「← 返回」；
- 工坊：标题塞在页面里第一张白卡上；
- 论坛未启用页：无标题。

**统一骨架规范**：
1. 复用现有唯一顶栏槽位（`research-workbench` 顶部栏），禁止在顶栏下方再叠一整行同类导航横带：
   - **左侧**：品牌/课题上下文（窄屏只保留图标轨，不重复渲染品牌文字）；
   - **中部或左中**：当前页面的分段视图切换（`对话 | 画布`、或 `论文库 | 图表素材...`、或 `能力目录 | 能力市场`），统一使用同一种分段控件样式与高度（`h-7`）；
   - **右侧**：该屏唯一一组主操作（1 个主按钮 + 必要次按钮/通知/设置），不再把「会话历史」等大按钮悬浮压在横条右侧。
2. 内容区第一行为**可选的一条紧凑工具栏**（搜索、筛选、次要入口），高度 40–44px，与列表内容直接衔接、不再包卡片壳。
3. 除整页浮层（如 `topic.sessionLibrary` 会话库保留「← 返回」以符合返回语义）外，普通全局页不显示大字号孤立 H1 空占一行；如需要标题，标题放进顶栏左侧上下文位置。

### 3.3 左栏入口与「会话库」插槽的视觉归属

- 仓库契约（`docs/architecture/ui-framework-and-slots.md` 第 181 行及 `AGENTS.md` 第 1 节）规定固定全局入口为六个（`对话、智能体、素材库、科研能力库、工坊、论坛`），并允许 `topic.sessionLibrary` 动作紧跟「智能体」后面。**实现并未违反契约，但视觉上 7 个一模一样的平级按钮让用户以为全局入口是 7 个。**
- 整改：保持契约数据与行为不变，在 `ResearchSidebar` 中给 `topicSessionLibrary` 项增加**课题上下文子项样式**（稍小字号或左缩进/浅一档文字色，或归入「当前课题」上下文分组），让全局 6 入口与课题级入口在视觉上分层。注意 `AGENTS.md` 第 1 条要求六个入口固定，因此「论坛」不能在启用前简单从 `MAIN_ENTRIES` 永久删掉，正确做法是：**入口保留，未启用时页面用标准 `Empty` 组件提供「启用组件 / 去插件页」明确操作，或直接在当前环境启用论坛桥（见 §6.9）**。

### 3.4 统一术语、状态与四态表达

- **状态术语表**（写入组件常量与测试，禁止各页面自行造词）：
  - 环境可用性：`可用` / `待配置` / `异常`（替代容易误解的「就绪」字样，或副标签注明「运行环境可用」）；
  - 用户启用态：`已启用` / `未启用`（替代混用的「已装配 / 未启用」）；
  - 技能/分身指代统一：面向普通科研新手时统一用「智能体」作入口名，卡片副标可保留专业代号（如 `Skill`）。
- **四态规范（严格对齐 `AGENTS.md` 第 3.3 条）**：
  - 加载中 `loading`：使用骨架卡片或骨架行（与真实内容同轮廓），**不得**只画一行灰字；局部加载不阻塞其他已就绪分区；
  - 空态 `empty`：使用统一 `Empty` 组件（图标 + 标题 + 一句说明 + 主行动按钮）；
  - 降级 `degraded`：使用 **warning 琥珀色**提示条，明确写出「哪部分不可用、已用什么替代、是否可重试」，并提供「重试」按钮；
  - 失败 `failed`：才使用 `destructive` 红色错误条，附稳定错误码与可执行的恢复动作。

---

## 4. 原则②：消除多层嵌套容器方案

### 4.1 容器层级硬规范

定义三级视觉表面，**禁止超出这三级**：

| 层级      | 名称                     | 视觉规则                                                                                                          |
| ---     | ---                    | ---                                                                                                           |
| Level 0 | 主舞台（Stage）             | 低饱和浅灰（或当前皮肤舞台色）铺满整个右侧区域，**不加圆角、不加外框、不留 15px 灰边白壳**                                                            |
| Level 1 | 一级内容表面（Card / Section） | 近白卡片色 `--card`，1px `--border` 边框，`rounded-lg`（8–10px）圆角；同组并列卡片间距 `16px`；**不再多套一层白底外框**                        |
| Level 2 | 卡片内分组                  | 只用**分割线（`border-top: 1px solid var(--border)`）或留白（16–20px）**分组，**禁止**在卡片内再放带边框+圆角的整块背景盒（列表单行 chip、标签徽标、代码块除外） |
|         |                        |                                                                                                               |

### 4.2 嵌套深度实测对照与目标

- 现状实测 `maxNest`：科研能力市场、科研办公室 **3 层**；对话、画布、智能体、工坊、素材库 **2 层**。
- 目标：所有主屏外层容器 `maxNest ≤ 1`（只计带边框且圆角 ≥6px 的容器框，不含表格行与徽标）。

### 4.3 各页面「去壳与去横带」动作清单

| 页面 | 现状结构问题 | 去壳与合并动作 |
| --- | --- | --- |
| 对话首页 | 顶栏 + 分身胶囊行 + 输入舱上方贴合的课题状态小条 + 下方重复「会话历史」；「会话历史」在分身行右侧按钮与正文标题重复出现 | 分身选择收敛进顶栏左侧一个「当前分身选择器（下拉/弹出面板）」，横条不再单独占一行；课题状态胶囊合并进输入框卡片顶部工具行（去掉独立外框）；「会话历史」只保留正文区块标题（右侧保留「查看全部 / 会话库」文字链接），列表行副标题去掉与主标题重复的分身名 |
| 画布页 | 顶栏 + 分身行 + 第 3 行画布工具栏（课题铁律/关系图例/缩放/导出）+ 右上角统计胶囊；关系图例上下两处；底部小输入坞另起一层 | 画布工具栏与顶栏合一（或保留唯一一条紧凑画布工具行，删除分身横条）；「关系图例」只保留画布左下角浮层（顶部同名按钮改为打开/关闭该浮层的开关或直接移除）；节点下方标题允许 2 行换行（加宽节点标签最大宽度至 240–280px），节点图标按类型区分（文献/构想/问题/对象使用不同图标） |
| 会话库 | 返回、H1、已关联/源文件夹、客户端/搜索、时间筛选共 5 层横带；列表列宽固定 45%；标题塞原始 `@路径` | 返回与页面标题并入顶栏（`← 会话库` + 课题标签），已关联/源文件夹改为紧凑分段切换与右侧「添加已有会话」同一工具行；第二行只放搜索框 + 客户端筛选 + 时间筛选；列表列宽改为 `1fr 1fr`（50/50，宽屏可 `minmax(420px, 46%)`），**默认自动选中第一条会话展示右侧预览**，消灭右侧空等大留白；标题展示清洗后的摘要（剥离 `@"..."` 路径或把路径移到副行） |
| 智能体 - 团队配置 | `团队配置/科研办公室` 外层胶囊 + 导入/社区/归档工具条 + 左树/右详情 + 详情内边框指令框 + 底部状态栏 | 两行合并为一行：左侧分段 `团队配置 | 科研办公室`，右侧放 `导入文件`、`社区智能体`、`修订历史`；去掉外圈白壳，中间列表与右侧详情两个平级面板并排；系统指令 Markdown 正文区改为无边框内嵌滚动区（只保留顶部分段 `编辑 | 拼装预览` 与分割线） |
| 智能体 - 科研办公室 | 3 层卡片嵌套；下方近 300px 空白外框；全 0 仪表盘与「茶水间」命名跳脱 | 取消外圈大边框卡，左侧工位网格与右侧运行概览直接铺在浅灰舞台上（各自一级卡片，不再外套一层）；工位小卡内部去掉外框感、用行内徽标表达状态；无数据时统计区显示简洁空态文案而非一整排空灰柱 |
| 科研能力库 - 各页 | 外层大留白 + 居中的窄卡片组（`能力市场` 卡片只占约 2/3 宽，右侧空出近 300px 的位置） | 网格容器宽度撑满舞台可用宽度（`w-full`，最大宽度不超过 `1400px`），使用 `grid-cols-[repeat(auto-fill,minmax(300px,1fr))]` 自适应填满列数，避免 2 张卡只占左侧一小条 |

---

## 5. 原则③：配色与多皮肤设定优化方案

### 5.1 配色现状根因（源码定位）

1. **L 框没有对比度**：`agent-ui-themes.css:109` 浅色 `studio` 的 `--sidebar` 为 `oklch(0.954 0.002 260)`，顶栏 `research-topbar.tsx:168` 使用 `bg-sidebar` 与之同色，主舞台卡片又使用纯白 `--card: oklch(1 0 0)`——L 框浅灰、舞台纯白，顶栏与侧栏边界只能靠细线辨认。
2. **深色层次倒挂**：深色 `studio` 的 `--background: oklch(0.145)` 比侧栏 `--sidebar: oklch(0.115)` 亮，且卡片 `oklch(0.175)` 与舞台几乎同明度，叠加深色分身头像后前景与背景融为一体。
3. **皮肤数量断层**：`agent-ui-themes.css` 定义了 9 套 `data-theme`（`studio`、`caffeine`、`mono`、`aurora`、`carbon`、`ember`、`forest`、`ocean`、`sakura`），而 `research-types.ts:126` 的 `ResearchSkin` 只有 `"studio" | "caffeine" | "mono"`，`research-settings.tsx:197-220` 的 `SKIN_SAMPLE` / `SKIN_META` 也只写了这 3 套。
4. **多容器重复声明主题属性（本次换肤实测确认的隐藏 bug）**：DOM 中 `[data-slot="research-sidebar-root"]` 与 `[data-slot="research-workbench"]` 各自挂有 `data-theme="studio"` 并各自声明一遍主题变量，导致只在最外层修改 `data-theme` 时局部变量仍被内部节点覆盖。必须收敛为**单一主题声明根节点**。

### 5.2 「框架模式」三档与「皮肤」解耦

> **已被第 11 轮取代（2026-12-28）**：框架模式整体下线，外观只保留「皮肤 × 明暗」。本节与 §5.3、§5.4 保留为历史记录，不再是实现依据。

为避免把用户喜欢的「黑框浅台」强绑给所有人、又保证默认即是新配色，在「外观与阅读」引入两个独立维度：

1. **框架模式（Frame Mode，新增 `ResearchFrameMode`）**：
   - **`deep-frame`（深框浅台，推荐新默认）**：L 型顶栏 + 左侧栏 + 品牌栏 + 底部用户栏统一为深炭黑/黑底（`L≈0.165–0.185`），主舞台统一为低饱和浅灰（`L≈0.955`），卡片近白浮起。夜间长时间看「深框浅台」比全白刺眼或全黑压抑更平衡；
   - **`classic-light`（经典浅框）**：保留各皮肤原有的浅色 L 框（`--sidebar` 用原浅灰、主舞台浅灰/白）；
   - **`full-dark`（全深色）**：保留全暗模式，但重新拉开舞台/卡片/侧栏三级明度差（侧栏最深、舞台中暗、卡片最亮），解决深色糊成一片的问题。
2. **皮肤（Skin）**：扩展 `ResearchSkin` 为全部 9 套，仅决定**色相倾向与主题强调色（主按钮、品牌色、焦点环、图表色、L 框极轻微冷暖倾向）**。在 `deep-frame` 模式下 9 套共享「深框浅台」骨架，仅靠浅灰台的微冷暖与品牌强调色区分，保证整体高级、统一、不艳俗。
3. **持久化与默认值**：新增偏好字段 `frameMode`（默认 `deep-frame`）与扩展后的 `skin`（默认 `studio`）一同存入工作台偏好；旧用户只有 `skin` 字段时默认落入 `deep-frame`（本次需求方指定的方向），并提供一键切回 `classic-light` 的明确选项。

### 5.3 统一令牌梯度规范（`deep-frame` 模式下）

| 语义角色 | CSS 变量 / 消费处 | 规则（OKLCH） |
| --- | --- | --- |
| L 框底色 | `--sidebar`、`research-topbar` 背景、品牌栏与底部用户栏背景 | `L = 0.165–0.185`（Mono 纯黑 0.165，其余 0.185），`C = 0.005–0.018`（极低彩度色相倾向） |
| L 框文字 | `--sidebar-foreground` | `oklch(0.925 ...)` 浅白，次要图标 `opacity 0.72` 而非另设暗色 |
| L 框悬停/选中 | `--sidebar-accent` | 比框底色亮 `+0.065`（`L≈0.25`），激活项左边条用皮肤亮品牌色 |
| 主舞台底 | `--background`、`research-stage-surface`、各 screen 根节点背景 | `L = 0.955`（Mono 0.950），`C = 0.005–0.014`（严格低饱和浅灰） |
| 一级卡片/浮层 | `--card`、`--popover`、输入舱背景 | `L = 0.992`，`C = stageC * 0.45`，边框 `oklch(0.885)` |
| 文字与次级文字 | `--foreground`、`--muted-foreground` | `L = 0.20` / `L = 0.49`，`C = stageC * 1.5` |
| 主按钮 | `--primary` / `--primary-foreground` | 沿用各皮肤浅色原 `--primary`（Studio 近黑、Caffeine 咖、Forest 绿、Ocean 蓝等） |
| 品牌强调/链接/焦点 | `--glow`、`--ring`、`--info`、链接与开关激活色 | 取该皮肤主色色相，明度落在 `0.45–0.55`，在浅灰台上对比度 ≥ 4.5:1 |

### 5.4 九套「深框浅台」配色参数总表（已通过真实界面渲染验证）

预览总图（左上角深灰卡为方案名与色板；灰分隔线下方第一细条深色即 L 型顶栏，其下白色横条为分身条）：

![9 套深框浅台配色总览](assets/workbench-ui-plan/palettes-overview.jpg)

> 注：上图为**当前代码原样布局只改配色与去外壳**的效果；正式上线还会叠加第 3、4 节的分身条收纳与单顶栏合并。

| 方案 | L 框 `--sidebar` | 浅灰舞台 `--background` | 卡片 `--card` | 主按钮 `--primary` | 品牌强调色 |
| --- | --- | --- | --- | --- | --- |
| Studio 理性蓝（默认） | `oklch(0.185 0.018 263)` | `oklch(0.955 0.005 0)` | `oklch(0.992 0.002 0)` | `oklch(0.205 0.004 260)` | `oklch(0.55 0.22 263)` |
| Caffeine 暖纸咖啡 | `oklch(0.185 0.005 42)` | `oklch(0.955 0.005 75)` | `oklch(0.992 0.002 75)` | `oklch(0.434 0.039 42)` | `oklch(0.464 0.053 42)` |
| Mono 纯灰 | `oklch(0.165 0 0)` | `oklch(0.950 0 0)` | `oklch(0.992 0 0)` | `oklch(0.22 0 0)` | `oklch(0.25 0 0)` |
| Aurora 极光紫 | `oklch(0.185 0.018 288)` | `oklch(0.955 0.0095 285)` | `oklch(0.992 0.004 285)` | `oklch(0.47 0.20 288)` | `oklch(0.50 0.27 288)` |
| Carbon 石墨暖炭 | `oklch(0.185 0.011 84)` | `oklch(0.955 0.0057 85)` | `oklch(0.992 0.003 85)` | `oklch(0.225 0.008 80)` | `oklch(0.79 0.125 84)`（金色，L 框与浅色分别调校对比度） |
| Ember 余烬暖橙 | `oklch(0.185 0.016 38)` | `oklch(0.955 0.011 58)` | `oklch(0.992 0.005 58)` | `oklch(0.475 0.135 38)` | `oklch(0.505 0.182 38)` |
| Forest 松林绿 | `oklch(0.185 0.011 153)` | `oklch(0.955 0.010 138)` | `oklch(0.992 0.005 138)` | `oklch(0.42 0.09 153)` | `oklch(0.45 0.122 153)` |
| Ocean 深海青蓝 | `oklch(0.185 0.013 238)` | `oklch(0.955 0.0095 218)` | `oklch(0.992 0.004 218)` | `oklch(0.445 0.105 238)` | `oklch(0.475 0.142 238)` |
| Sakura 樱粉 | `oklch(0.185 0.016 352)` | `oklch(0.955 0.0076 340)` | `oklch(0.992 0.003 340)` | `oklch(0.49 0.135 352)` | `oklch(0.52 0.182 352)` |

九张 1440×820 全尺寸单图（点击展开）：

| Studio | Caffeine | Mono |
| --- | --- | --- |
| [![Studio](assets/workbench-ui-plan/scheme-studio.jpg)](assets/workbench-ui-plan/scheme-studio.jpg) | [![Caffeine](assets/workbench-ui-plan/scheme-caffeine.jpg)](assets/workbench-ui-plan/scheme-caffeine.jpg) | [![Mono](assets/workbench-ui-plan/scheme-mono.jpg)](assets/workbench-ui-plan/scheme-mono.jpg) |
| **Aurora** | **Carbon** | **Ember** |
| [![Aurora](assets/workbench-ui-plan/scheme-aurora.jpg)](assets/workbench-ui-plan/scheme-aurora.jpg) | [![Carbon](assets/workbench-ui-plan/scheme-carbon.jpg)](assets/workbench-ui-plan/scheme-carbon.jpg) | [![Ember](assets/workbench-ui-plan/scheme-ember.jpg)](assets/workbench-ui-plan/scheme-ember.jpg) |
| **Forest** | **Ocean** | **Sakura** |
| [![Forest](assets/workbench-ui-plan/scheme-forest.jpg)](assets/workbench-ui-plan/scheme-forest.jpg) | [![Ocean](assets/workbench-ui-plan/scheme-ocean.jpg)](assets/workbench-ui-plan/scheme-ocean.jpg) | [![Sakura](assets/workbench-ui-plan/scheme-sakura.jpg)](assets/workbench-ui-plan/scheme-sakura.jpg) |

> 实现位置建议：不要在 CSS 里再手写 9×3 套重复大段变量。在 `agent-ui-themes.css` 保留皮肤色相常量（或在 TS 中导出一份皮肤元数据 `SKIN_TOKENS`，由脚本生成 `[data-werden-ui][data-skin="..."][data-frame-mode="deep-frame"]` 规则），这样 `classic-light` / `full-dark` / `deep-frame` 三种框架模式共享同一套皮肤定义，维护成本最低，也能通过 `cordis` 样式纯净度门禁（OKLCH 令牌，无裸 hex）。注意 `agent-ui-themes.css` 需确认是否参与 `build-client-bundles.mjs` 的样式作用域与沙箱打包。

### 5.5 「外观与阅读」设置面板改造

- 现有 `AppearanceSection`（`research-settings.tsx:573-650`）：
  - 把 3 列皮肤卡改为 **3 列 × 3 行九宫格色板网格**（`grid-cols-3`），每张小卡内部缩略骨架按「深 L 框 + 浅灰台 + 白卡」真实比例绘制，右上角放选中勾，卡片下方显示中文名 + 一句特征描述（如「暖咖棕主色 · 燕麦浅灰台」）；
  - 增加 **框架模式** 分段控件（`深框浅台` / `经典浅框` / `全深色`），放在「明暗外观」上方或合并说明，避免「皮肤 `.dark`」与「框架模式」状态互相打架（`deep-frame` 与 `classic-light` 强制使用浅色文字令牌映射，L 框自身深底由 `--sidebar` 令牌独立承担）；
  - 提供「恢复默认（Studio · 深框浅台）」按钮；设置变更立即作用于当前工作台并持久化到偏好。

---

## 6. 各主界面问题与修改清单

### 6.1 对话首页（`home`）

![对话首页现状](assets/workbench-ui-plan/before-home-light.jpg)

- **问题**：顶栏 `对话|画布` 与下方分身横条分两层；分身条内容宽 1432px > 容器 1017px，`data-hide-scrollbar` 隐藏滚动条且无左右箭头，右侧「添加」与后 4 个分身不可见；卡通头像+星标超出胶囊左上角；输入舱上方叠了一条贴合的「课题状态横条」；正文与顶栏右侧重复「会话历史」；列表首行与副行重复分身名。
- **源码位置**：
  - 分身横条：`packages/client/ui-kit/src/client/registry/blocks/agent-ui/research-workbench/research-agent-row.tsx:401-407`（`overflow-x-auto pr-5` + `data-hide-scrollbar`）；
  - 顶栏：`research-topbar.tsx:166-170`。
- **改法**：分身切换改为顶栏左侧下拉选择器（含当前分身头像、名称、下拉网格展示全部分身与「添加/管理」入口）；移除独立分身横条后，画布/对话主内容区上移约 40px；课题上下文信息并入输入舱内部顶部；会话列表只保留一处标题，副标题展示最后一条消息摘要或时间而非重复分身名。

### 6.2 画布页（`canvas`）

![画布页现状](assets/workbench-ui-plan/before-canvas-light.jpg)

- **问题**：顶部叠 3 层横栏（约 130px 垂直空间被工具条吃掉）；「关系图例」顶部按钮与左下角图例栏重复；节点标签单行省略严重（实测 `span` 可见宽 160px、内容宽 407–701px，只显示约 22% 文字）；节点图标统一为准星样式，难以区分「问题 / 调研 / 构想 / 对象」；底部居中迷你输入坞过窄（约 445px）。
- **改法**：合并工具横带为一条；只保留左下角可折叠关系图例（顶部不再重复放同名按钮）；节点卡片改为统一宽度卡片节点（如 `220px` 宽圆角节点，标题最多 2 行，副行显示状态徽标），图标的类型色与皮肤 `--chart-1..5` / `--info` 对齐；底部输入坞宽度提至 `min(640px, 70%)`。

### 6.3 会话库（`topic.sessionLibrary`）

![会话库现状](assets/workbench-ui-plan/before-session-library-light.jpg)

- **问题**：顶部 5 条横带；列表列宽被 `style.css` 写死 45%（`packages/client/ui-kit/src/client/topic-intake/style.css:58`）；未选会话时右侧约 55% 全空；标题截断后充满 `@"写作\\..."` 原始路径；「已关联 / 源文件夹」用两个 ghost/secondary 按钮模拟 tab，选中态不明显（`library.tsx:364-367`）。
- **改法**：
  - 页头合并：`← 返回` + `会话库` 标题 + 右侧课题标签与「添加已有会话」主按钮（`library.tsx` 与外层 `topic-intake/index.tsx` 头部收敛）；
  - 「已关联 / 源文件夹」改用与全局一致的分段控件样式；筛选行合并为 1 行（客户端下拉 + 搜索框 flex-1 + 时间分段 + 结果计数右对齐）；「根据所选资料整理 · N」未选时隐藏或收进选择模式下出现，减少常驻置灰按钮噪音；
  - 网格列宽改为 `minmax(380px, 1fr) minmax(0, 1.2fr)`，进入页面**默认选中第一条**；标题用去路径后的首句摘要（`@路径` 放副行小字或 tooltip），副行保留来源客户端与时间。

### 6.4 智能体 - 团队配置（`capabilities`）

![智能体团队配置现状](assets/workbench-ui-plan/before-agents-light.jpg)

- **问题**：两行顶栏；外层圆角白壳套 3 列布局再套内部边框盒；子分身用粗 `└` 折线缩进（占位大、层级乱），副标题 `<small>` 截断约 45%（`sw 369 / cw 199`）；头像星标溢出左上角；`Markdown` 普通文字与「拼装预览」按钮样式并列不协调。
- **改法**：顶栏合并为一条（分段切换 `团队配置 | 科研办公室` + 右侧导入/社区/归档/修订历史）；去掉外层白壳，左列固定 `300–320px`（比当前 270px 略宽）并采用缩进竖向导轨线（1px 细线替代粗折线），名称与描述分行且描述允许 2 行省略；右列 `01 系统指令` 去掉内层背景框，仅保留标题行与正文区、底部操作分割线；星标徽章改为 `ring-2 ring-card` 标准徽标位置。

### 6.5 智能体 - 科研办公室

![科研办公室现状](assets/workbench-ui-plan/before-agents-office-light.jpg)

- **问题**：3 层边框卡套娃（外框卡 → 左/右面板卡 → 工位小卡）；页面下方 1/3 空白被外框包住；全 0 图表呈一排灰条；「茶水与灵感休息区」「D01 工位」等命名风格不一。
- **改法**：去外层套壳；左右各为独立一级卡片自适应高度，不留整屏空白外框；全 0 状态展示简洁空态（「今日暂无团队运行记录」+「派活给智能体」快捷入口）；文案统一专业易懂的表达（「灵感休息区」改为「未在岗 / 其余智能体」，`D01` 编号弱化为小号次要标签或直接去掉）。

### 6.6 素材库（`library` 四个子库）

- **论文库**（`before-library-papers-light.jpg`）：
  - 问题：右上角「论文写作」与工具栏中部「论文写作与句级溯源」入口重复；无「素材库」层级提示；「刊名」大面积空白，年份存在 2027 等异常数据；顶部导入进度条与统计胶囊样式不统一。
  - 改法：保留工具栏一个主按钮「论文写作与句级溯源」（或统一简称「论文写作」），右上角只放「导入文献」主按钮；表格「刊名」为空时显示 `—` 并弱化颜色，数据源侧补查刊名与去重年份异常（数据层任务另列，不在纯 UI PR 混入）。
- **图表素材**（`before-library-figures.jpg`）：
  - 问题：页签下方再叠两条横向信息条（`含 8 篇综述：精读《…》` 长按钮 + `14 篇论文待补全…`），综述标题截断 65%（320px vs 926px）；卡片右上角「参考模仿」按钮文案突兀。
  - 改法：把两条横条合并为工具栏右侧的一个「提示与筛选」下拉（综述开关与待补全提示收纳进筛选面板），或一行 compact 提示条（左侧一句可点击摘要 + 右侧「补全信息」）；「参考模仿」改为语义清晰的「查看用途 / 参考图」。
- **文字原句**（`before-library-quotes.jpg`）：
  - 问题：英文「原文」被截断且露出 `\_` 转义反斜杠，译文在前喧宾夺主；底部 `定位原文 | 送入写作 | 送入对话` 三个纯文本按钮视觉无主次，且三张卡片的底部出处标题一模一样全部截断为 `TCM-5CEval...Benchm…`。
  - 改法：**英文原句完整展示（或 4 行 line-clamp 可展开）作为主内容**，中文译文作为下方浅色次要折叠/对照行；输出前剥离 Markdown 转义符（`\\_` → `_` 等）；底部出处显示「短标题 + 年份」并给足宽度，三个动作改为 1 个主按钮（`送入写作` outline 或 primary）+ 2 个 ghost 小按钮/图标按钮（`定位`、`对话`），或放进「…」更多菜单保持整洁。
- **实验指标**（`before-library-metrics.jpg`）：
  - 问题：表宽 1500px 超出容器 1110px，末列表头 `single_choice_question_cou...` 被右边界硬裁断且看不到横向滚动提示；英文 key 列头直接外露；`70` 与 `questions` 折行导致行高过大、整屏只显示 4 行。
  - 改法：表格容器明确 `overflow-x-auto` 并显示底部可见滚动条/边缘渐隐；首列（方法与论文）`sticky left-0` 固定不随横向滚动消失；指标列头中文化/可读化（保留原始 key 于 tooltip），过长的下划线指标 key 自动换行成两行短词；单元格数值与单位同一行（`70` 加粗 + 小号 `questions` 后缀或单位统一放表头括号内 `question_count` → `题目数`），行高收敛到 `64–72px`；顶部 4 行筛选与横幅压缩为「1 行模式切换 + 1 行筛选条」，存量升级提示改为可关闭的 compact 警告条。

### 6.7 科研能力库（`skills`）

![能力目录与科研能力市场问题](assets/workbench-ui-plan/before-skills-research-market.jpg)
![能力市场页现状](assets/workbench-ui-plan/before-skills-market.jpg)

- **IA 收敛方案（重点）**：将顶层 3 页签收敛为 **2 页签**：
  1. **「能力目录」**（本机已安装/随包的 Skill、MCP、连接器——管理启停与装配）；
  2. **「能力市场」**（从社区/远端发现新 Skill、智能体、插件与科研包——负责预览与安装）。
  - 原 `MarketHubPanel` 的数据集/科研包浏览能力并入「能力市场」里的分类标签（`Skill` / `智能体` / `插件` / `数据集与科研包`），**移除「能力市场 / 科研能力市场」双市场并列**（`research-workbench.tsx:1423-1429` 与 `research-surface.tsx:3132` 贡献点 `capability.module` 改为直接注册到统一市场内部 tab 而非直接拼顶层同义 tab）。
  - 「能力目录」卡片去掉「就绪 + 未启用」双文案并排：右上角只保留启停开关；底部左侧显示「运行环境可用 / 待配置 / 异常」（对应原 `statusMeta`），右侧不再重复写「未启用」（开关已表达）。
- **加载与降级修复（`capability-market-panel.tsx:322-370,707-708`）**：
  - 把 5 个请求的 `Promise.allSettled` 拆成两组：本地组（`catalog/skills`、`skills/local-list`、`catalog/plugins-and-mcps`、`plugins/status`）先 `Promise.allSettled` 立即渲染；远程社区组（`community/market-search`）独立异步加载，顶部/首屏放独立骨架卡片区，不阻塞本地列表（若收敛后本地列表归「能力目录」，则市场页在远程超时期间直接显示骨架 + 倒计时说明，超时后明确降级空态或已缓存列表）；
  - 前端 `request` 增加默认超时（例如市场类请求 12–15s，`AbortSignal.timeout` 与外部 signal 合并），避免无限悬挂（`hub-http.ts:24`）；
  - 降级提示改用 warning 琥珀色样式，不再放进 `loadError` 红色 `destructive` 容器；卡片网格 `w-full` 自适应铺满舞台，取消右侧空白死角。

### 6.8 工坊（`workshop`）

![工坊现状](assets/workbench-ui-plan/before-workshop.jpg)

- **问题**：顶部第一行右侧塞着 `MarketHubPanel` 的数据库搜索框与 GitHub 仓库 slug 框，且占位文字与 slug 都截断；下方紧跟与本地工坊无关的「GitHub 市场仓 HTTP 404」黄条；外层圆角白壳包标题卡、再包说明卡、再包内部流程与代码 chip（多层嵌套 + 风格杂）。
- **源码位置**：`market-hub-panel.tsx:172-175,507-520`（`mode === 'workshop'` 复用头部与远端加载）。
- **改法**：
  - 拆分组件或按 `mode` 条件渲染头部：`mode === 'workshop'` 时**完全不触发**远端仓库拉取、不渲染 GitHub repo 输入框与远端 404 横幅（同时省去每次进工坊都白跑一次超时请求）；
  - 工坊头部用统一 `PageHeader`：左侧「工坊」标题与简短副标题，右侧一个「新建科研包（进入创造模式）」主按钮；本地草稿包搜索框只过滤下方本地包列表，宽度 `w-64` 以上且 placeholder 用「搜索本地科研包…」；
  - 去外圈白壳与说明卡内层边框，创造模式说明用浅灰底纯文本说明块（不加圆角套框，代码名用 `code` 徽标），下方两张包卡片并列自适应宽度，按钮组统一「主按钮：一键核验装载」+ 两个次级 outline 按钮。

### 6.9 论坛（`forum`）

![论坛未启用现状](assets/workbench-ui-plan/before-forum.jpg)

- **现状根因**：`packages/bundle/science/cordis.patch.yml:892-896` 注释写明 `werden-forum` 在 F1 阶段故意 `disabled: true`（等 F5 接线完成再打开），但左栏 `MAIN_ENTRIES` 已包含 `论坛`（`research-sidebar.tsx:50`），于是固定入口直达未接线页面。提示框样式来自 `werden-tokens.css:2945-2968` 的 `--forum-serif` 等私有变量，导致宋体标题 + 方角重试按钮，且文案没有引导操作（`forum-ui.tsx:75-87`）。
- **改法（二选一，推荐 B）**：
  - **A. 正式启用桥接（若 F5 依赖已就绪）**：完成 `dsh-forum` 的 owner-only `/werden/api/forum/*` 桥测试后，将 bundle patch 中 `disabled: true` 去掉（前提是 `bridge` 路由 `forum/bootstrap` 当前返回 404 的原因已排除——本次实测 `/werden/api/forum/bootstrap` 返回 404）；同时把论坛字体与按钮统一到工作台令牌。启用前需评估是否依赖外部社区服务可用性（不可用时应展示 warning 降级而非空白）。
  - **B. 默认隐藏空壳入口 + 标准空态兜底（最稳妥）**：既然契约规定全局入口固定为六个，**不删契约入口常量**，但当 `forumView` 未提供或后端桥未启用时，`forum-shell` 渲染与全局一致的 ui-kit `Empty` 组件（标题「社区论坛暂未开放」、说明当前版本状态、主按钮「前往插件管理查看」或「返回对话」），并把 `--forum-serif` 改为继承主字体；待 F5 完成后自动点亮为真实社区论坛，不再需要隐藏开关。

---

## 7. 工程改动范围与仓库规范

### 7.1 预计改动文件清单（均在 `packages/client/ui-kit` 与样式令牌内）

| 模块 | 主要文件 |
| --- | --- |
| 工作台顶栏与骨架 | `packages/client/ui-kit/src/client/registry/blocks/agent-ui/research-workbench/research-workbench.tsx`、`research-topbar.tsx`、`research-agent-row.tsx` |
| 左栏与会话库插槽样式 | `.../research-workbench/research-sidebar.tsx`（仅视觉分组，不改 `MAIN_ENTRIES` 六个契约入口） |
| 画布工具与图例 | `packages/client/ui-kit/src/client/` 下画布组件（通过 `renderCanvas` 挂载，实施前先 Grep 定位 `关系图例` 所在组件） |
| 智能体列表/详情/办公室 | `.../research-workbench/` 内 `research-agent-*` / capability 相关组件 |
| 素材库四个子库 | `packages/client/ui-kit/src/client/` 下素材库/图表/原句/实验指标面板组件（`hub-http.ts` 同目录周边，实施前按文案 Grep 精确定位） |
| 科研能力库与市场 | `.../research-workbench/research-skill-hub.tsx`、`research-skill-hub` 同级、`research-surface.tsx`（`capabilityModules` 注册处）、`market-hub-panel.tsx`、`capability-market-panel.tsx`、`hub-http.ts` |
| 论坛壳与私有色号 | `forum/forum-ui.tsx`、`packages/client/ui-kit/src/client/werden-tokens.css`（`--forum-*` 映射到语义令牌） |
| 会话库 `wi-*` | `topic-intake/library.tsx`、`topic-intake/index.tsx`、`topic-intake/style.css` |
| 皮肤令牌与类型 | `registry/styles/agent-ui-themes.css`、`research-workbench/research-types.ts`、`research-settings.tsx`、`research-sidebar.tsx` / `research-workbench.tsx` 中重复 `data-theme` 属性处、`theme-vars.generated.ts`（若为生成文件，改生成源脚本而非手改产物） |

### 7.2 必须遵守的仓库规则（自查红线）

1. 样式作用域：全部包在 `[data-werden-ui]` 下，颜色只用 OKLCH 语义变量，禁止裸 `:root`、硬编码 `#hex` / `rgba(...)` 颜色（见 `AGENTS.md` §1.3，`cordis` 门禁会扫 OKLCH 纯净度与样式沙箱）。预览脚本里临时用的 `!important` **只属于一次性截图验证手段，正式源码不引入覆盖宿主的 `!important`**。
2. `ui-kit` 自带 React 19 并打包进客户端产物；跨业务 Client 包之间只允许 `import type`；`src/` 内相对导入必须带显式 `.ts` / `.tsx` 后缀（`AGENTS.md` §1.4、§2.2）。
3. 跨包契约：业务插件接入页面只用工作台贡献点，不为「能力市场 / 科研能力市场」重复名字的问题新造顶层左栏入口。
4. 所有副作用走 `ctx.effect` 可逆，异步监听器清理完整；修改 `src/` 行为必须在**同一个提交**内包含 `packages/client/ui-kit/tests/*.spec.ts` 测试（覆盖正常路径、失败/降级路径、`dispose` 卸载无残留），不能只靠截图验收。
5. 不在仓库文件中写入本机绝对路径；提交前检查 `git status` 未跟踪文件，遵守 Conventional Commits（`feat(ui-kit): ...`）并通过 PR 合并，禁止直接推 `main`。

---

## 8. 分阶段实施计划（对应分支与 PR 拆分）

遵循 `docs/agents/git-workflow.md`「一个分支只做一件事、对应一个 PR」与 `main` 受保护规则，从最新 `origin/main` 切分支，拆成 **3 个顺序依赖但各自独立的 PR**，每个合并后你都可以用桌面脚本双击看真机效果。

### PR-1：`feat/workbench-shell-and-tokens`（去壳、统一骨架、框架与皮肤底座）

**范围**：
- 新增 `ResearchFrameMode` 与 `ResearchSkin` 全 9 套类型，完成「深框浅台（默认）/ 经典浅框 / 全深色」三档令牌体系与单一 `data-theme` 根节点收敛（修掉 `research-sidebar-root` / `research-workbench` 重复声明）。
- 设置页「外观与阅读」改 3×3 皮肤网格 + 框架模式开关 + 恢复默认按钮。
- 去掉主舞台外层圆角白壳与 15px 灰边，统一单顶栏结构；修复 1024 窄屏双品牌重复、「会话历史」按钮压字遮挡、分身横条改为顶栏下拉选择器。
- 论坛未启用兜底改用标准 `Empty` 组件，收敛 `--forum-serif` 等私有色号；`wi-*` 颜色/边框/字号映射语义令牌。
- 画布「关系图例」去重，合并顶部横带。

**测试要求**：为皮肤映射、框架模式默认值与回退、`MAIN_ENTRIES` 数量与顺序不变、顶栏紧凑模式渲染补 vitest 用例；快照/布局 DOM 测试不依赖像素截图库也可在 jsdom 中断言结构与类名。

### PR-2：`feat/workbench-market-and-workshop-ia`（能力库 IA 收敛与加载/降级修复）

**范围**：
- 「科研能力库」3 页签收敛为「能力目录 + 能力市场」，数据集/科研包归入统一市场分类，消除两个同名市场与重复 Skill 列表；同步调整 `research-surface.tsx` 中 `community-market` 贡献点的呈现位置（保持贡献点机制，改为市场内分区）。
- `MarketHubPanel` 在 `mode="workshop"` 下剥离远端 GitHub 搜索/repo 框/远端请求与 404 横幅；工坊只搜本地草稿包。
- `CapabilityMarketPanel` 请求解耦与本地先出、前端请求超时保护（`hub-http.ts`）、降级改 warning 琥珀色、加载骨架卡片、市场卡片网格宽度撑满。

**测试要求**：市场请求超时与部分失败降级测试、远端 404 下本地项仍渲染、workshop 模式不发远端仓库请求、`dispose` 后 Abort 生效无状态更新残留。

### PR-3：`feat/workbench-density-and-copy`（会话库、素材库、画布、能力卡片细节打磨）

**范围**：
- 会话库双列比例（默认选中第一条）、标题剥离 `@"..."` 路径、筛选横带从 5 层减到 2 层、tab 改统一分段控件。
- 文字原句英文原文优先完整展示并清理 `\_` 转义、卡片底部动作层级重排；实验指标表格 sticky 首列 + 横向可见滚动 + 指标名中文化 + 数值单行紧凑行高；图表素材顶部两条横带收纳、按钮文案优化；论文库重复「论文写作」入口去重。
- 画布节点加宽两行标题与类型化图标；智能体列表列宽与 2 行描述、科研办公室去 3 层壳与空态文案；能力卡片「环境可用性」与「开关状态」分离。

**测试要求**：标题清洗函数（剥离 `@路径` / 去 `\_` 转义）单测、实验指标格式化与长列名截断行为测试、会话库默认选中第一条的交互测试。

---

## 9. 验收标准与视觉回归矩阵

### 9.1 可量化验收指标（实施后复测）

- [ ] 所有主屏外层卡片边框嵌套最大深度 `maxNest ≤ 1`（只计带边框圆角容器），无 15px 灰边包白壳结构；
- [ ] 所有主屏顶部常驻横带 ≤ 2 条（全局顶栏 + 内容工具栏），画布页不再出现 3 层工具栏与两个「关系图例」；
- [ ] 1440px 与 1024px 视口下，`document.documentElement.scrollWidth <= window.innerWidth` 且不存在文字被右侧悬浮按钮遮挡的情况；
- [ ] 1024px 视口下只出现 **1 个** `Werden Science` 品牌文字；「会话历史」按钮不覆盖任何分身名称；
- [ ] 科研能力库顶层页签只有 `能力目录`、`能力市场` 两个；工坊页面 **0 次** `GitHub 市场仓` 请求与 404 横幅；
- [ ] 社区接口超时/失败时，本地 Skill 与插件列表在 **≤ 2s** 内先渲染，降级提示使用 warning 色而非红色错误样式；
- [ ] 实验指标表最后一列表头完整可见（有横向滚动时首列固定，表头不裁半字）；文字原句主区域展示完整英文原句且不含 `\_` 反斜杠；
- [ ] 外观设置可切换全部 **9 套皮肤 × 3 档框架模式**，切换后左栏、顶栏、主舞台、论坛兜底页、会话库颜色同步无残留旧色；刷新页面后设置持久化生效；
- [ ] 默认 `deep-frame` 模式下计算样式满足：侧栏背景亮度 `L ≈ 0.17–0.19`、主舞台背景亮度 `L ≈ 0.95–0.96`、卡片 `L ≈ 0.99`，对比符合「黑 L 框 + 低饱和浅灰主界面」。

### 9.2 自动化门禁命令

日常开发定向验证（在仓库根目录，使用满足 `engines` 的 Node ≥24.22.3 与 pnpm）：

```bash
pnpm run typecheck
pnpm exec vitest run packages/client/ui-kit/tests
pnpm run build
```

合并或发布前必须通过完整六道门禁（`AGENTS.md` §4.2）：

```bash
pnpm run gate
# hierarchy → manifests → cordis（含 [data-werden-ui] 样式沙箱与 OKLCH 纯净度）→ docs-tests → git-hygiene → pipeline
```

外部依赖项（如需真实模型回合或 GitHub 远端仓库连通）如实标记 `EXTERNAL_REQUIRED`，未执行项标 `NOT_RUN`，不得用截图冒充门禁通过。

### 9.3 视觉回归截图矩阵（每个 PR 合并前留存）

| 场景 | 视口 / 模式 | 覆盖页面 |
| --- | --- | --- |
| 主验收宽屏 | 1440×820，深框浅台 × Studio / Caffeine / Mono / Ocean（至少 4 套代表） | 对话、画布、智能体两 tab、素材库四 tab、能力库两 tab、工坊、会话库、论坛 |
| 全部皮肤色板 | 1440×820，深框浅台 × 全部 9 套 | 对话首页（生成同版式 3×3 总图供评审） |
| 经典/全暗兼容 | 1440×820，经典浅框 + 全深色（默认 Studio） | 对话首页、智能体、素材库、科研能力库（检查深色头像对比度） |
| 窄屏响应式 | 1024×768（必要时加 768×900） | 对话首页（查遮挡与双品牌）、能力库卡片网格、会话库（容器宽度 ≤780px 时按现有 container query 折为单列） |

---

## 10. 本地开发预览方式

当前本地 web 科研智能体开发环境（唯一入口、一人一 profile、端口规则、`dev-run` 工具链、worktree 初始化 5 步、`doctor`、`.env` 模板与清理）统一以 **[docs/dev/README.md](../dev/README.md)** 为准。

- 主实例：`scripts\dev-profile.cmd start`（默认 profile `werden-dev`，默认端口 `3188`）。
- worktree / 每个 Bot：`scripts\dev-profile.cmd start -Profile werden-dev-<name> -Fast`（自动在 `3190–3299` 选空闲端口）。
- 不再使用已不存在的「Werden开发预览.cmd」或固定 3188 / 顺延端口的旧说法；所有命令经 `scripts\dev-run.cmd` 使用 DSH Desktop 内置工具链。

---

## 附录：双智能体独立复审与修复闭环（2026-12-28）

在 `feat/workbench-ui-overhaul` 落地 PR-1/2/3 后，派发了两个相互独立的子智能体做真机复审（只读、补图互不覆盖、零服务端偏好污染），随后主智能体逐条核实并集中修复，结果如下：

### 复审规模与方法
- **复审员 A（视觉 / 配色 / 嵌套 / 响应式）**：覆盖 1440/1280/1024 三档视口、9 皮肤 × 3 框架模式与多类弹层；确认主屏 `maxNest` 普遍 0–1、9 套深框浅台令牌全部达标、`full-dark` 无大块浅色残留。提出 5 项 P1 + 6 项 P2（原报告 `.tmp/sub-a-visual-review.md`）。
- **复审员 B（用户视角文案与控件）**：逐屏核查 11 个设置页签与全部弹层/菜单，提出 57 条（P0 7 条、P1 42 条、P2 8 条，原报告 `.tmp/sub-b-copy-controls-review.md`），并按前端写死 UI 文案 vs 后端/包内数据分类标注。

### 已核实并修复的关键问题
1. **假开关与假按钮（P0）**：能力目录卡右上角写死 `enabled:false` 的全局开关删除（技能挂载本质是分身 Preset 级配置），改为真实「分配给智能体」入口跳转团队配置；能力市场卡片 `预览并导入` 改为视觉焦点主按钮（置于 `下载包` 之前），预览/插件确认/插件设置统一改为**居中模态弹层**（修复原内联面板插在列表顶部、点下方卡片时屏幕内完全看不见的 P0）；点击后按钮显示 `加载预览中…`，错误/消息改为浮动在视口右下角的可见提示卡；删除内容与卡片简介完全重复的随包卡「查看完整说明」假预览。
2. **多余控件与重复入口（P0/P1）**：删除与「刷新市场」调用同一 `load()` 的「搜索」按钮（输入框已实时过滤，回车仍可显式刷新）；「科研包与数据集」页签只保留数据集货架，去掉与「社区与插件」重复且状态打架的「智能体市场 / 科研技能」内层页签；素材库写作入口统一为顶栏唯一一枚「论文写作」（去掉页内另一名称按钮与顶栏重复「关键词检索」灰字）。
3. **误导文案与跳转不符**：工坊「去对话里制作」原来直接 `onExit` 关掉工作台退回普通会话，现已改为在工作台内切回对话首页并预填制作需求草稿（不自动发送），说明段同步改写；修正 `$DATA_ROOT` 占位符在复制框与品牌 tooltip 直出（不可复制占位路径，展示「数据根目录（由系统统一管理）」）；快填胶囊 `title` 不再塞入 400 字原始工具 SOP；统一 `检查并安装` / `本地检查通过` / `查看数据集详情` 等动词。
4. **视觉统一与表格硬伤**：分段/筛选控件统一为「浅前景 6% 轨道 + `bg-card` 选中块」规范（含设置 `SegmentedControl` 去掉双轨道、`full-dark` 下选中块变黑洞与顶栏 view-pill 选中块轮廓消失问题）；图表素材综述/补全提示并入主工具栏（按钮改「精读综述」避免英文断词截断）；论文表作者列加 `block` 修复 1024 下压字（实测溢出 28px → 不再越界）、空刊名/年份补 `—`、`获取全文` 在有真实回调处常驻显示不再靠悬停变身；实验指标表包一层 `bg-card` 一级表卡使 sticky 首列与表头同色、中文列名补齐并与下拉一致、方向 `—` 后缀去掉、分组标题横滚吸左；画布标签宽统一 `w-48` 留出 32px 沟槽、图例外壳改 `bg-card/95` 且 chip 去默认边框；会话库切「源文件夹」自动重选可见首项、计数单位改「个目录」、行内时间去掉与组头重复的日期。
5. **四态与可访问性**：`MarketHubPanel` 加载骨架、降级琥珀条加重试图标与按钮、远端同步失败改琥珀降级而非纯红报错；修复 `research-surface` 无样式裸 `<div>` portal 状态块；麦克风按钮显式 `disabled` 并带原因 tooltip；发送钮禁用态在彩色皮肤下改中性灰底；`full-dark` `--muted-foreground` 明度提升至 0.73；论坛未接入卡重试失败后显示明确琥珀原因说明而非闪一下回原点。

### 有意保留或转入后续迭代的事项
- **契约保留**：左栏六个全局入口（含「论坛」）与「会话库」次级入口不变；「鲸吞建库」等测试/产品约定的品牌快捷词名称保留（仅清理其 tooltip 与说明）；宿主插件卡保留安全声明短语（`不自行解压、执行或静默安装` 等由测试锁定）。
- **暂缓项（原因）**：①设置里 `文献解析与检索` / `本地工具与运行时` / `数据仓与环境诊断` 三个页签的运行时信息合并属较大信息架构重构，本轮只清理了黑话与重复标题；②模型下拉中的 `routing group` 路由池标签受宿主模型目录与测试断言约束，属数据目录层命名问题；③论文库「刊名」空白与 2027 年份属底层文献元数据抽取问题，不在纯 UI PR 混入；④`MarketHubPanel` 卡片卡片网格在仅 2 条数据时保留标准列宽留白，不做拉伸。

### 验证记录
- `tsc -b --force` typecheck 通过；静态门禁 `hierarchy` / `manifests` / `cordis` / `git-hygiene` 全部 PASS；`ui-sync.lock.json` 仅同步修改文件的 `synced` 哈希并保留上游 `sha256` 基线。
- vitest 分批覆盖全部 83+ 个相关 spec 文件与 `scripts/tests/sync-shadcn-ui.spec.ts`，最终回归全绿（含 `workbench-ui-overhaul.spec.ts` 新增 P0/P1 回归用例）。完整六道 `pnpm run gate` 中的全量 `pipeline` 串行测试未一次性跑完，标记 `NOT_RUN`。
- 真机开发实例 `http://127.0.0.1:3188/` 自动化验证（`.tmp/ui-after4/`）：下方卡片预览模态在视口内打开、工坊按钮留在工作台内填好草稿、会话库源文件夹自动选中且显示「个目录」、1024 作者列零越界、画布标签沟槽 32px、全深色分段轨道对比正常，全程 0 `pageerror`。验证环境服务端偏好已恢复为默认 `studio` + `deep-frame`。

### 收尾批次补充（Batch 4，2026-12-28 凌晨）

针对复审报告中剩余的 P1/P2 细节完成最后一批收尾：

1. **窄屏工具栏与卡片层级**：能力市场「投稿指南」移入「上传 / 投稿」展开面板，实测 1024×768 下工具栏回到单行（`refreshTop` 96 与页签 `tabTop` 98 对齐，链接不在主工具栏 DOM 内）；能力目录卡底部左侧状态文案统一为「随包内置」（绿点 + 文字），右侧「分配给智能体」升级为 `outline` 小按钮，不再像纯文本；写作意图卡右上角去重为意图胶囊（完整解释收进 `title`）。
2. **列表密度与会话可读性**：实验条件列 `line-clamp-2` + 悬浮全量，修复 5 行英文把表格行高撑到 110px 的问题；素材类型与图表视图切换统一为「6% 前景轨道 + `bg-card` 选中块」。首页输入舱课题条改为「画布 N 个节点」（去掉「待命」），非今日/昨日会话行右时间改为 `HH:mm`（不再重复组头日期）；会话列表标题与分身名相同或副行无增量信息时不再重复显示分身名与课题名。
3. **弹层、数据集与台账文案人话化**：顶栏分身下拉底部入口改「管理智能体团队…」，无简介分身仅当中文角色名时才显示副行（不外露英文内部 `role`）；分身库菜单项改「导出指令为 Markdown」；数据集详情页改「导入到当前课题」「命令行脚本（进阶）」、README 加导读、英文 slug 大封面改为图标块，工具栏标注「本地目录快照」；台账时间单位改「分钟」并去掉数值后重复的「（部分）」，列名改「首字耗时 / 生成速度」；设置账号页标题改「研究者档案」、说明去 `OIDC`，健康摘要通过 `friendlyHealthSummary` 把 `Sidecar stopped` / `Schema vN` / `Tier 3` 翻译成中文说明（原始技术串保留在 `<details>` 内供测试与排查）；看图对比去掉顶部与底部重复的说明段。
4. **契约回调验证**：`env-settings-section.tsx` 曾尝试把「声明兼容范围」折叠，触发 `env-settings-section.spec.ts` 契约断言，已恢复原样并复跑通过；说明受测试锁定的字符串不强行隐藏，避免削弱测试契约。
5. **本批验证**：`tsc -b --force tsconfig.host.json tsconfig.client.json` 通过（exit 0），`cordis` / `docs-tests` / `git-hygiene` 静态门禁 PASS；本批触及的 13 个 vitest spec 文件分批复跑全部通过（含 `workbench-ui-overhaul`、`research-surface` 69 用例、`env-settings-section` 与 `updater-settings-section` 24 用例、`composer-status-bar`）。真机 `http://127.0.0.1:3188/` 复验截图归档于 `docs/design/assets/workbench-ui-plan/final-*.jpg`，全程 `pageErrors: 0`。

### 第五批精准收尾与全量复核对照（Batch 5，2026-12-28 凌晨）

对照复审员 A（11 项缺陷）与复审员 B（57 条清单）逐条回查当前源码，确认前四批已覆盖其中约九成条目（例如分段器轨道、论文作者列截断、画布标签沟槽、指令区「完整提示词预览」按钮、办公室 StatCard 去灰盒与空态合并、推理深度中文档位、下载拼接 bug、会话库自动选中首项与目录计数、设置左导航同名组隐藏与 `pb-12` 等均已落地）。本批只针对源码中**真残留**的 7 组细节打补丁，不重复改已生效代码：

1. **实验录入黑话清理**：快速录入底部提示 `快速录入标记为 unanchored，不替代论文硬溯源。` 改为 `快速录入会标记为「未绑定原文出处」，不替代论文原文溯源。`（内部状态字段 `unanchored` 值保持不变，不影响数据契约）。
2. **导出命名与结果反馈闭环**：旧画布视图按钮 `导出课题交付物` 与设置存储卡按钮 `导出交付包` 统一为「导出课题交付包」（此前画布已是该文案，三处现已完全一致）；导出成功 toast 拆分为标题行 `已导出课题交付包` + 独立小字路径行（不折行、完整路径放 `title`），新增 `CanvasNoticeToast` 组件使「复制路径」只复制真实目录路径（不再把整句提示一起复制进剪贴板），点击后短暂显示「已复制」且定时器随组件卸载清理。
3. **首页 placeholder 去重**：`问问${activeAgentName}。输入 @ 点名…`（与顶栏选择器、`我是…` 胶囊形成第三遍同名重复）改为 `输入问题或指令，随时问问助手（输入 @ 点名，输入 / 调用技能）`——保留「问问」前缀满足 `research-surface.spec.ts` 断言，真机截图确认输入舱内完整显示。
4. **模型包就绪态信息减负**：`EngineSettings` 模型包卡片在 `status === 'ready'` 时不再重复显示 `已下载 X / 共 X`（卡片标题行已有体积标签与「已就绪」徽标），改显示 `模型文件已就绪，可直接使用`；下载中状态仍显示规范的 `已下载 A / 共 B`（无 `· / ` 拼接符）。
5. **智能体包导入弹窗**：错误提示里的 `180 KiB` 统一为 `180 KB`（与弹窗说明一致）；文件选择框下方补充来源指引 `智能体包可由自建智能体通过「分享智能体包」导出获得。`，真机弹窗截图与 DOM 文本已验证。
6. **会话库空态可操作**：当仅因勾选「最近 7 天」导致筛选结果为 0 时，`Browser` 新增 `emptyHint` 渲染位，显示「最近 7 天没有新的记录」与一键「查看全部时间」按钮（点击即 `setRecent(false)` 恢复列表，已有 10 天前会话自动重现），替代原先无行动指引的「更换筛选条件，或稍后添加来源」。
7. **宿主插件状态与详情降噪**：宿主插件卡原写法 `状态：运行中 · 已发现` 语义打架（运行中却又像刚扫描到文件），改为「状态：运行中（已发现）」/「状态：可用（已发现）」；保留括号内 `已发现` 字样以兼容 `capability-market-panel.spec.ts` 的状态断言。`not-ready` 琥珀框的 `<details>` 技术详情去掉重复的「未就绪 · 」前缀，保留测试断言需要的 `degraded:` / `reason:` 原始键值。

**本批确认继续保留不动的测试锁定契约**：`立即扫描` 按钮文案（`auto-organize-bar.spec.ts`）、`扫主图 / 扫结果基准图 / 自定义扫图` 模式名（`figure-library.spec.ts`）、`去官网申请 Key` 按钮文字（`runtime-auto-bootstrap-ui.spec.ts`）、公告 `链接` 类型徽章（`announcement-center.spec.ts`）、宿主卡 `不自行解压、执行或静默安装` 安全声明与模型路由未启用行的两个禁用选择器数量（`model-settings-configuration.spec.ts:178-185` 明确断言存在 3 个 combobox 且后两个 `disabled`）。

**本批验证记录**：
- `tsc -b tsconfig.client.json` 通过（exit 0）；静态门禁 `hierarchy` / `manifests` / `cordis` / `docs-tests` / `git-hygiene` 全部 PASS（`ui-sync.lock.json` 仅更新变更文件的 `synced` 哈希、保留上游 `sha256` 基线）。
- 定向 vitest 两批共 12 个 spec 文件 **191 个测试全部通过**（含新增 5 个行为测试与 `research-surface.spec.ts` placeholder 增强断言；`research-surface` 69 用例、`capability-market-panel` 23 用例、`agent-sharing`、`topic-intake-ui` 25 用例、`model-settings-*` 等全绿）。
- 真机实例 `http://127.0.0.1:3188/`（PID 46632）复验：新 placeholder 渲染正确、导入弹窗显示 `180 KB` 与来源指引、设置存储页导出按钮为唯一文案「导出课题交付包」，全程 `pageErrors: 0`。代表截图归档于 `docs/design/assets/workbench-ui-plan/b5-*.jpg`。完整 `pipeline` 全量串行门禁仍为 `NOT_RUN`。

### 新增第 4 框架模式「炭灰分层（charcoal）」（2026-12-28 早）

用户给出 ClawsGO 深色界面参考图希望换一套配色。像素采样确认其核心配色手法为**零彩度纯灰（OKLCH C≈0）+ 明度阶梯分层（弱描边）**：主舞台与内容区顶栏约 `L=0.205`（采样 `#171717`），侧栏与卡片容器约 `L=0.25`（采样 `#222`/`#202020`），弹出/次级表面约 `L=0.285`（采样 `#2a2a2a`），输入区约 `L=0.31`，侧栏选中态约 `L=0.335`，主操作按钮（发送圆钮）为浅灰白底深箭头。

落地方式（保留原默认「深框浅台」不变，新增可选项而非替换）：
- 新增 `frameMode: 'charcoal'`（标签「炭灰分层」），同步扩展 `BridgeFrameMode` 契约联合类型、`preferences.ts` `oneOf` 校验、`ResearchFrameMode` 类型与 `client/workbench` 签名；`resolveFrameColorMode('charcoal')` 返回 `'dark'`，复用既有暗色宿主主题联动。
- `research-frame-modes.css` 新增 `[data-werden-ui][data-frame-mode="charcoal"]` 令牌块：`--background: oklch(0.205 0 0)`、`--sidebar: oklch(0.25 0 0)`、`--card: oklch(0.255 0 0)`、`--popover: oklch(0.285 0 0)`、`--sidebar-accent: oklch(0.335 0 0)`、`--muted-foreground: oklch(0.71 0 0)`、`--border: oklch(1 0 0 / 7%)`（7% 极淡描边，靠明度差分层）；分段器轨道与顶栏 view-pill 轨道设为 `--background`（0.205）使 `bg-card` 选中块（0.255）保持 ≥0.05 明度差；`forum-shell` 暗色映射同步覆盖 `charcoal`。`computeHostFrameTokens` 为 `charcoal` 投影同套纯灰 L 框令牌到宿主侧栏；设置皮肤九宫格缩略图 `skinSample` 支持 `charcoal` 取色。
- 9 套皮肤均可叠加在 `charcoal` 上；与参考图最一致的日常搭配为 **`mono`（纯灰皮肤）+ `charcoal`**（主按钮自动继承 `mono.dark` 的 `oklch(0.92)` 浅灰白主钮）。
- 当前开发实例 `werden-dev`（`http://127.0.0.1:3188/`，PID 31148）已通过官方 `/werden/api/preferences` PUT 持久化切换为 `{ skin: 'mono', frameMode: 'charcoal' }`；代码级新 profile 默认值仍为 `deep-frame` 未改。

验证：`tsc -b --force tsconfig.host.json tsconfig.client.json` exit 0；`cordis` / `manifests` 门禁 PASS；contracts / preferences / workbench-ui-overhaul / research-settings / research-surface 相关测试 131 个通过（修复 CSS 注释中误写的 `#` 色值后单跑 `workbench-ui-overhaul` 22 用例全 PASS）；真机实测计算后令牌 `--background=0.205` / `--sidebar=0.25` / `--card=0.255` / `--primary=0.92` 精确生效，`pageErrors: 0`，截图见 `assets/workbench-ui-plan/charcoal-*.jpg`。

### 第 6 轮用户反馈修复与论坛正式打通（2026-12-28 上午）

1. **图标线宽统一**：`research-frame-modes.css` 增加 `[data-werden-ui] svg.lucide { stroke-width: 1.5 }`（CSS 规则覆盖 Lucide 默认 `stroke-width="2"` 表现属性，无需 `!important`），全工作台实测可见 Lucide 图标计算线宽统一为 `1.5px`。
2. **去掉首页输入框上方状态条**：`research-surface.tsx` 不再向 `statusTab` 传首页 `ComposerStatusBar`（对话进行中的紧凑 Token 上下文条保留），首页「课题名 · 画布 N 个节点」横条移除，同步更新 3 处测试断言。
3. **顶栏品牌块与左栏彻底隐藏 / 展开恢复**：移除 `ResearchTopbar` 中的 `TopbarBrand`（`Werden Science` 品牌块只保留在展开侧栏头部），顶栏左侧只留折叠/展开切换图标与分身选择器；`ResearchSidebar` `collapsed` 时直接返回 `null`（不再渲染 56px 图标轨）。针对宿主网页端折叠恒写内联 `grid-template-columns: 56px ...`（H02 无 0px API）的情况，抽出纯 DOM 工具 `research-host-grid.ts`（`pinCollapsedHostGrid` / `findHostSidebarGrid`）：折叠时在自己的 `sidebarHost` 祖先 grid 上可逆设置首列 `0px`，展开时恢复**展开前缓存的精确内联轨道宽度**（不用 MutationObserver 与宿主 React 样式提交竞争，不残留 56px 窄轨挤压）。真机实测：折叠 `hostW=0` 且无侧栏节点，展开恢复 `hostW≈280px`、条目完整显示。
4. **星标不挡脸 + 行高统一**：`ResearchAgentAvatar` 的 `featured` 徽标缩为 `size-3`（12px）、细环 `ring-1` 并移至 `-right-1.5 -bottom-1.5`（仅压最外角圆角区，不遮面部）。分身下拉 `ResearchAgentPresetSelect` 修复 `line-clamp-1 block` 冲突（改 `truncate`）、固定行高 `h-14` + **补 `shrink-0`**（此前 flex 子项在 `max-h-80` 容器内被压缩到 34px 导致行高错乱与文字溢出），并给 `PopoverContent` 传入 `usePortalContainer()` 使弹层回到 `[data-werden-ui]` 作用域内（否则 scoped Tailwind 类全部失效）；会话列表行统一 `h-14 shrink-0` 且副行 `flex-nowrap`。真机实测下拉 11 项行高全部 56px、会话行全部 56px。
5. **论坛配色修复与真实功能打通**：
   - 白底根因：`forum-entry.tsx` 内层重复挂无 `data-theme`/`data-frame-mode` 的 `data-werden-ui`，把外层暗色令牌重置为亮色；移除内层 `data-werden-ui` 让其继承工作台主题，并为 `charcoal` 补齐专属 `--forum-paper: oklch(0.205 0 0)` 等暗色中性令牌覆盖。实测论坛 `--forum-paper` 与背景均为 `oklch(0.205 0 0)`，无浅色纸底。
   - 启用插件：`cordis.patch.yml` 中 `werden-forum` 移除 `disabled: true`（原注释注明留待 F5 开启），上游 Flarum 社区 `https://community.werdenai.com` 实测可达。
   - 公开读放开：`service.ts` 新增 `publicRead()`，当本地既无 Flarum token 也无 Keycloak token（纯游客）时匿名 GET 公开讨论列表与详情（跳过 `filter[subscription]`）；有任一登录凭据时仍走 `flarumFetch` 保留自动交换、个性化 `liked`/`canReply` 与 401 重交换语义。写操作（发帖、回复、点赞、已读回执）仍走认证通道，未登录时由界面引导登录科研账号（`markRead` 失败在客户端静默忽略）。
   - 真机实测：`forum/bootstrap`、`forum/tags`、`forum/discussions`、`forum/discussions/24` 全部 HTTP 200，游客可直接浏览真实帖子列表并点开阅读全文，全程 `pageErrors: 0`。

验证：`tsc -b --force tsconfig.host.json tsconfig.client.json` exit 0；`hierarchy` / `manifests` / `cordis` / `docs-tests` / `git-hygiene` 全部 PASS；相关 vitest（`workbench-ui-overhaul`、`research-surface`、`research-workbench-drawer`、`announcement-center`、`composer-status-bar`、`forum-service` 含新增游客只读与写拒绝用例）分批全绿（含 `research-surface` 69 用例、`forum-service` 等 114 用例批次）；完整 `pipeline` 门禁仍标 `NOT_RUN`。

### 第 7 轮：全界面遍历扩充、自动 UI 审美审查机制与修复闭环（2026-12-28）

1. **全界面遍历脚本扩充（`scripts/ui-coverage-tour.mjs`）**：由原 23 检查点扩充至 **35 个检查点**，补齐此前未覆盖的交互入口与弹层：首页快捷能力胶囊（只填草稿并清空）、顶栏分身下拉、模型/推理档位面板、输入舱附加菜单/访问模式/领域知识三个弹层、会话历史菜单、公告与版本更新弹层、左栏收起 0 宽与展开恢复、左下角用户菜单与科研账号弹窗（只读打开不触发 OIDC）、课题切换/全部课题/新建课题弹窗、画布节点详情与引导页、智能体团队底座/完整提示词预览/技能目录/更多操作菜单、团队配置全套 5 类弹窗（按成员资格定位可导出自定义主智能体 `分享智能体包`）、科研办公室工位浮卡、会话库源文件夹/时间与来源筛选/只读预览/添加已有会话、论文库状态筛选与导入弹窗、图表素材自定义扫图高级筛选/灯箱/灯箱操作菜单/对比看图、文字原句定位原文、实验指标方法配方/快速录入抽屉/加入我的结果条/指标单元格抽屉、论文写作与句级溯源、能力目录分类筛选与技能详情弹窗、能力市场分区/类型切换与上传展开/数据集详情三页签、工坊复核弹窗取消与去对话预填草稿、论坛排序/标签筛选/搜索/游客引导弹窗/详情/标签页、设置 11 页签动态枚举/9 皮肤与炭灰模式/研究者档案编辑、首启引导弹层、退出宿主后校验工作台 DOM/样式残留 0 并重入。修复了桌面端搜索按钮被移动端隐藏控件超时、预览按钮文案与导出成员资格选择器问题。
2. **新增 UI 审美自动审查机制（`scripts/ui-aesthetic-audit.mjs` + `scripts/tests/ui-aesthetic-audit.spec.ts`）**：把 8 条设计原则落成可复现的静态 + 真机（1440×820 + 1024×768）自动审查：
   - 源码静态扫描复用 `dsh-gate` 检查色值/作用域/固定色板并独立检查 `!important`；新增 `scanClientVisibleCopy` 逐行提取 `<details>` 之外的 JSX 文本与中文字符串字面量，拦截 `degraded`、`SHA-256`、`OIDC`、`workshop/`、原始错误码、`KiB`、未翻译指标键等黑话。
   - 真机审查拦截 `/werden/api/preferences` 写请求本地回显，测量侧栏折叠/展开、Portal 归属、内层重复 `data-werden-ui`（精确到子节点）、卡片嵌套层数、Lucide 图标 1.5px 线宽、头像尺寸与角标、行高一致、分段控件对比度、窄屏溢出与孤字折行、弹窗内重名 `aria-label` 按钮、炭灰论坛令牌继承、工坊弹窗视口位置、能力目录假开关、游客论坛可读性、素材图 404 与运行时错误；新增账号/设置/工坊/论坛弹窗文案采样；输出 `report.json`（八原则加权得分 + 四类负面清单统计 + 逐页实测）、`summary.md`（级别/原则编号/页面位置/截图/实测/改法）与 `EXTERNAL_REQUIRED`/`NOT_RUN` 清单。
3. **本轮审查发现与源码修复**：
   - **[P2 原则 2] `agent-ui-motion.css:101` `!important`**：移除 `animation: none !important` 中的 `!important`（保留 `prefers-reduced-motion` 规则并同步 `ui-sync.lock.json` `globals.synced` 哈希，不改 `sha256` 基线）。
   - **[P2 原则 2] 论坛内层重复 `data-werden-ui` 重置主题令牌**：`forum-shell.tsx` 根节点仍无条件挂 `data-werden-ui` 导致工作台内出现嵌套主题根；新增 `embedded` 属性并由 `forum-entry.tsx` 传入 `embedded`，工作台内省略重复 `data-werden-ui`（独立预览与现有 fixture 单测仍保留默认 `data-werden-ui=""`）。同步将 `werden-tokens.css`（基础论坛令牌/容器查询、不可用态、危险色）与 `research-frame-modes.css`（`data-forum-state` 主题映射）中要求同节点属性的 4 处选择器扩展为 `[data-werden-ui] [data-slot="forum-shell"]` 后代兼容选择器，确保嵌入态完整继承 `--forum-*` 令牌与 `@container forum` 容器查询（否则桌面端标签筛选、发起讨论按钮与搜索框会因容器查询/令牌失效而隐藏或错版）。
   - **[P5 原则 5] 1024 窄屏图表素材工具栏右侧溢出 10px**：`research-library.tsx` 工具栏右侧组在 `<@3xl/library` 容器宽度下改为整行折行（`basis-full @3xl/library:basis-auto @3xl/library:flex-none @3xl/library:justify-end`），`legacy-upgrade-banner` 增加 `min-w-0 flex-wrap`，1024×768 实测无越界。
   - **[P7 原则 7] 实验指标表头与筛选胶囊直出英文键名 `bleu` / `specification`**：两份 `experiment-library-helpers.ts` 补齐 `bleu → BLEU 分数`、`specification → 规范符合度` 及常用评测指标中文映射，表头与筛选选项统一中文显示。
   - **[P6 原则 6] 设置弹窗重复 `关闭设置窗` 可交互按钮**：`research-settings.tsx` 外层遮罩按钮 `aria-label` 改为 `点击遮罩关闭设置`，与头部关闭按钮区分；审查脚本新增弹窗/遮罩重名 `aria-label` 通用检测。
   - **[P7 原则 7] 文案黑话与空态动作不闭环**：`market-hub-panel.tsx` 工坊空态改写为「还没有本地科研包草稿」并提供「去对话里制作」/「清空搜索」真实按钮，移除 `前往创造模式制作` 错位文案与 `workshop/` 路径；工坊打包回执与 `agent-sharing.tsx`、`capability-market-panel.tsx` 预览/确认弹窗中的 `SHA-256` 收进 `<details>`「技术详情（校验指纹）」；`capability-market-panel.tsx` 去除 `未就绪 · degraded:` 报错串与 `SHA-256` 进度提示、`64 KiB`/`32 KiB` 统一为 KB；`use-digup-setup.ts`、`model-settings.tsx`、`paper-reader-panel.tsx`、`object-detail-views/field-view.tsx` 的 `SHA-256` 界面文案改为「完整性/校验指纹」；`research-first-run-data.ts` / `research-settings.tsx` / `research-sidebar.tsx` 去掉「统一科研账号（OIDC）」括号直出。
   - **[P7 原则 7] 创造工坊安装复核弹窗仍直出 `SHA-256`**：迭代复跑真机弹窗文案采样在 `market-hub-panel.tsx:1109-1110`（`InstallReviewModal`）命中 `许可证：MIT · SHA-256：3e76c517…`；主行改为只保留来源与许可证，校验指纹移入 `<details>`「技术详情（校验指纹）」，修复后同一弹窗采样 0 命中。
4. **审查机制迭代**：
   - 修正 `raw-metric-key` 规则大小写误报（不再误伤英文论文标题 `Specification`）与窄屏品牌重复误报（改为只统计可见 `research-topbar-brand` 外框品牌，不统计帖子正文），修复跨行模板/JSX 文本字面量扫描误报。
   - `scanClientVisibleCopy` 新增 `jsxFragmentRe` 提取 `{表达式}` 之后的 JSX 文本片段（如 `{license} · SHA-256：{hash}`），使源码静态扫描与真机弹窗采样口径一致；补充 `classifyNegativeLists` 四类负面清单统计与 `scripts/tests/ui-aesthetic-audit.spec.ts`（8 个纯函数/扫描规则单测）。
   - 加固异步等待避免误报：遍历脚本 `mustVisible` 改为 `waitFor` 等待目标挂载/可见（最长 8–15 秒，不再因异步弹窗 700ms 未挂载而瞬时报错）；审查脚本等待工坊复核弹窗挂载（最长 8 秒）、论坛退出 `loading`（最长 12 秒）并等待工作台/课题列表实际渲染后再进入 32 屏采样；修复后工坊复核弹窗、论坛标签/发起讨论按钮均稳定可见并采到真实弹窗文案。
5. **验证记录（修复后最终构建）**：
   - `pnpm run build` 通过（`TypeScript project references check passed.` + tsdown + 3 个 DSH 客户端 bundle）；`node scripts/sync-shadcn-ui.mjs --check` 通过（`ui-sync lock matches synced files.`）。
   - 静态门禁 `hierarchy / manifests / cordis / docs-tests / git-hygiene` 全部 PASS。
   - 定向/分批 vitest 覆盖 15 个相关 spec 文件共 **158 个用例全部通过**（`workbench-ui-overhaul`、`forum-shell`、`ui-aesthetic-audit`、`research-settings`、`env-settings-section`、`capability-market-panel`、`market-hub-panel`、`object-detail-field-view`、`agent-sharing`、`account-ui-and-model-groups`、`figure-library`、`first-run-wiring`、`experiment-library-v2-ui`、`ui-sync-components`、`research-sidebar-oidc`）；后续追加 CSS 后代选择器/弹窗文案/扫描器断言后，复跑 `ui-aesthetic-audit` + `workbench-ui-overhaul` + `market-hub-panel` 3 文件 **38 个用例**与 `workbench-ui-overhaul` + `forum-shell` 2 文件 **44 个用例**全部通过。
   - 静态审查（`--static-only`）：330 个客户端源码 + 2 个编译样式 + 325 个源码可见文案文件 **0 命中**。
   - 最终真机遍历（`.tmp/ui-tour/`）：**35/35 PASS**，左栏 7/7（100%）、素材库 4/4（100%）、设置 11/11（100%）、34 个弹窗/菜单/浮层，拦截偏好写入 4 次，`pageErrors=0`；接口 5xx 1 条为外部社区索引 `/werden/api/community/market-search` 504（上游超时，界面降级展示）。
   - 最终真机审美审查（`.tmp/ui-audit/`，`--strict` 退出码 0）：**P0=0 · P1=0 · P2=1**，P1–P7 均 **100**、P8 **96**；32 屏/状态、18 份文案样本、拦截偏好写入 9 次、`pageErrors=0`、`api5xx=0`；四类负面清单均为 0。唯一剩余 P2 为开发数据根内 2 条失效素材原图 404（界面已展示「原图 加载失败」降级占位）。
   - 如实标注：`EXTERNAL_REQUIRED` 为真实 OIDC 登录/注册完成态、真实外部大模型推理回合、论坛登录态发帖/回复/点赞写操作（及外部社区市场索引上游 504）；`NOT_RUN` 为慢网/断网四态动态故障注入、桌面宿主系统窗口控制栏、完整 `pnpm run gate` 全量串行 `pipeline`、`scripts/tests/sync-shadcn-ui.spec.ts` 完整运行（已用 `sync-shadcn-ui.mjs --check` 核对锁文件）。

### 第 8 轮补充：首启全阶段、设置全页签与总览大图（2026-12-28 上午）

1. **全界面遍历扩充至 38 检查点（`scripts/ui-coverage-tour.mjs`）**：
   - 首启引导由原来单个弹层检查拆为 **4 个独立检查点**（34–37），只读遍历全部阶段：认识工作台 7 页展示 + 素材放大灯箱、账号与环境配置全部 10 项（账号/模型/文献解析/本地检索/机构全文下载/裁图与 OCR/绘图与 Tavotto/远程 GPU/专业领域工具/外部 Agent 接入）、研究者画像 8 张画像卡 + 复核页（9 步）、新建第一个课题 3 步（课题信息 / 关联资料 / 核对创建，只核验「创建课题」按钮存在并**不点击**），且检查每屏进度与阶段未串跳；退出重入步骤顺延为 38。
   - 设置弹窗保持 DOM 动态枚举全部 11 页签并逐一截图；首启与设置截图均带清晰步骤/页签标签。
   - 除 `/werden/api/preferences` 外，新增本地拦截 `/werden/api/first-run*` 与 `/werden/api/settings/engines*` 非 GET 写入（`auxWritesTrapped` 计数），避免遍历首启/设置时污染开发数据根。
   - 运行开始自动清理旧次残留截图，结束时自动生成总览大图并写入 `report.json`（`screenshotsIndex`、`contactSheet`、`firstRunCoverage`）与 `summary.md`。
2. **真机审美审查覆盖全部设置页签与首启 4 阶段（`scripts/ui-aesthetic-audit.mjs`）**：
   - 设置弹窗动态枚举全部 11 个页签，逐页截图、采集可见文案并检查内容区横向溢出与重名按钮；仍保留外观 9 皮肤与 4 框架模式令牌校验。
   - 新增首启引导 4 阶段全覆盖：认识工作台 7 页（含素材放大灯箱）、账号与环境配置 10 项、研究者画像 9 步、新建第一个课题 3 步；逐屏截图、采集文案并检查弹窗视口位置、横向溢出、Lucide 图标线宽与重名按钮；首启/引擎写请求同样本地拦截。
   - 运行开始清理旧截图，结束自动拼合总览大图；`report.json` / `summary.md` 新增设置页签覆盖、首启覆盖、写入保护与总览大图信息。
3. **新增总览大图拼接器（`scripts/ui-contact-sheet.mjs` + `scripts/tests/ui-contact-sheet.spec.ts`）**：
   - 参考 [feitangyuan/onetake](https://github.com/feitangyuan/onetake) 的 `scripts/stills.py` / `scripts/gallery.py` contact sheet 版式：深色底板、红色等宽编号与名称标签、网格卡片、顶部汇总标签；把脚本采集的全部截图拼成一张大图。
   - 提供纯函数 `escapeHtml`、`planContactSheetLayout`（预估高度超过 14500px 自动缩小 tile 宽度避免超出浏览器整页截图上限）、`renderContactSheetHtml`，以及 `buildContactSheet`（本地 HTTP 路由供图，避免大 HTML 内嵌 base64）与独立 CLI（`--dir` / `--report` / `--out` / `--cols` / `--tile-width`）。
   - 两个主脚本默认调用并输出 `contact-sheet.jpg`；新增 3 个单测验证 HTML 转义、布局自动缩放与全部 tile 渲染。
4. **验证记录（本轮仅改脚本、测试与文档，应用代码与构建产物未变，无需重启实例）**：
   - `node scripts/ui-aesthetic-audit.mjs --static-only --out .tmp/ui-audit-static-final`：0 项发现（330 客户端源码 + 2 编译样式 + 325 源码文案文件）。
   - `pnpm exec vitest run scripts/tests/ui-contact-sheet.spec.ts scripts/tests/ui-aesthetic-audit.spec.ts`：2 文件 **11 个用例全部通过**。
   - 扩充后真机遍历（`.tmp/ui-tour/`）：**38/38 PASS**；左栏 7/7、素材库 4/4、设置 11/11、首启 **7/10/9/3**；弹窗/菜单/浮层 **35 个**；偏好拦截 4 次 + 首启/引擎写入拦截 **13 次**；`pageErrors=0`、`api5xx=0`；总览大图 **116 张截图拼合，1864×9663，2339 KB**（`.tmp/ui-tour/contact-sheet.jpg`）。
   - 扩充后真机审美审查（`.tmp/ui-audit/`，`--strict` 退出码 0）：**P0=0 · P1=0 · P2=1**（P1–P7 均 100、P8 96），唯一剩余 P2 仍为开发数据根 2 条失效素材原图 404；**73 屏/状态、59 份文案样本**；设置页签 **11/11**、首启 **4 阶段（7/10/9/3）**；偏好拦截 9 次 + 首启/引擎写入拦截 13 次；`pageErrors=0`、`api5xx=0`；总览大图 **74 张截图拼合，1864×6389，1394 KB**（归档于 [r8-audit-contact-sheet.jpg](assets/workbench-ui-plan/r8-audit-contact-sheet.jpg)）。
   - 独立 CLI 验证：`node scripts/ui-contact-sheet.mjs --report .tmp/ui-audit/report.json --out <临时文件>` 输出 74 tiles / 1864×6366 / 1378 KB 后清理。
   - 静态门禁 `hierarchy / manifests / cordis / docs-tests / git-hygiene` 全部 PASS。
   - `EXTERNAL_REQUIRED` / `NOT_RUN` 同第 7 轮记录（真实 OIDC/LLM/论坛写操作与外部社区索引偶发 504；慢网断网故障注入、桌面宿主窗口控制栏、完整全量 `pnpm run gate` 串行 pipeline、`sync-shadcn-ui.spec.ts` 完整运行）。


### 第 9 轮补充：参考 ui-ux-pro-max-skill 完善可访问性与 UX 审查（2026-12-28）

1. **新增可访问性与 UX 自动审查库（`scripts/ui-a11y-audit.mjs` + `scripts/tests/ui-a11y-audit.spec.ts`）**：
   - 参考 [nextlevelbuilder/ui-ux-pro-max-skill](https://github.com/nextlevelbuilder/ui-ux-pro-max-skill) 的 10 类优先级与 Pre-Delivery Checklist，把可自动化项沉淀为纯函数与浏览器内审计：`parseCssColor`（`rgb/rgba/color(srgb)/oklch/oklab`）、`blendSrgb`、`relativeLuminance`、`contrastRatio`、`rectPassesSpacingException`（WCAG 2.5.8 24px 居中圆间距例外）、`auditA11yInPage`、`analyzeA11yFindings`（映射到 P2/P4/P6/P7）、`emptyA11yTotals` / `accumulateA11yTotals`。
   - 检查维度：WCAG AA 文本对比度（正常 ≥4.5:1 / 大号 ≥3:1，含 alpha 与多级 `opacity` 合成）、仅图标按钮可访问名、表单控件关联 `label`/`aria`（仅 placeholder 不算标签）、图片 `alt`、结构性 Emoji、Web 24×24 指针目标、正文字号 ≥12px、长段落行高 ≥1.3。
2. **集成进 `scripts/ui-aesthetic-audit.mjs`**：
   - 全部 62 次页面/弹窗采样（含设置 11 页签、首启 4 阶段 29 屏与账号/工坊/论坛弹窗）接入 `runA11yOnPage`；设置弹窗、首启引导、工坊安装复核 3 个模态接入真实键盘 Tab 30–40 次探测 `checkFocusTrap`；源码静态扫描新增 `prefers-reduced-motion` 动效降级缺失检查。
   - `report.json` 新增 `a11yAudit` / `focusTraps` 字段；`summary.md` 新增「参考 ui-ux-pro-max 的自动化 UX 覆盖（10 类优先级）」对照表。
3. **模态焦点陷阱（WCAG 2.4.3）**：新增 `packages/client/ui-kit/src/client/registry/hooks/use-modal-focus-trap.ts`（`MODAL_DIALOG_SELECTOR`、`handleModalTabKey`、`useModalFocusTrap`），在 `research-surface.tsx` 的 `HostSurface` 挂载文档级捕获监听：Tab/Shift+Tab 在最顶层模态内循环、从背景自动拉回焦点、跳过 `disabled` 与闭合 `<details>` 内非 `<summary>` 隐藏控件、卸载时移除监听；新增 `packages/client/ui-kit/tests/modal-focus-trap.spec.ts`（3 用例，含卸载清理与闭合 `<details>` 跳过）。
4. **本轮发现并修复的真实缺陷**：
   - **对比度（原则 2 / WCAG AA）**：补齐 `oklab()` 解析后，真机共检出 10 类低对比文本（会话库历史时间/计数 `opacity: .68/.75` 2.78–3.27:1；论文库 `MD`/`Wiki` 徽标 4.33:1；论文库 `—` 2.08:1 与 `/80` 统计 3.32–3.89:1；实验指标 `—` 2.60:1；团队配置 `Markdown` 2.97:1；文字原句「参考译文」3.89:1；能力市场「已安装」4.21:1；对话首页深色计数 4.09:1 等）。已去除 `topic-intake/style.css` 的 `.wi-history-time` / `.wi-history-count` 透明度、`paper-table.tsx` 徽标改 `bg-success/15 text-foreground` 并移除统计/空值 `/50`–`/80` 透明度、`experiment-library-panel.tsx` 空单元格去 `/60`、`research-agent-hub.tsx`「Markdown」与 `derived-library.tsx`「参考译文」改 `text-xs text-muted-foreground`、`research-library.tsx` 计数与搜索框占位去透明度、`session-list.tsx` 分组计数去 `/75`、`capability-market-panel.tsx`「已安装」改 `text-foreground`，以及 `research-detail.tsx`、`research-mini-composer.tsx`、`research-office.tsx`、`research-paper-detail.tsx`、`research-structured.tsx`、`composer-panel.tsx`、`composer-status-bar.tsx`、`agent-brand-row.tsx`、`agent-thinking.tsx`、`code-block.tsx`、`object-detail-views/batch1-panels.tsx` 中的低对比 muted 文字一并收敛。
   - **首启引导表单标签（原则 6）**：为 `research-first-run-flow.tsx` 中 10 个缺少关联标签的输入控件补齐 `htmlFor/id` 或 `aria-label`（MinerU 等密钥框、WebVPN 高校搜索、ScanSci 入口/邮箱、SSH 主机与远程目录、Lean 4/Lake 路径、通用路径输入、新建课题标题与初步核心问题）。
   - **24×24 可点击目标（原则 6 / WCAG 2.5.8）**：`research-settings.tsx` 恢复默认外观按钮补 `inline-flex min-h-6 items-center`；`model-settings.tsx`、`institutional-settings-section.tsx`、`env-settings-section.tsx` 折叠 `<summary>` 补 `min-h-6 py-1`（保持默认展开三角）；`updater-settings-section.tsx` summary 补 `min-h-6`；`topic-intake/style.css` `.wi-storage summary` 补 `min-height: 24px; padding-block: 2px`；`question-evolution-canvas.tsx` 两个浮动胶囊按钮补 `inline-flex min-h-6 items-center`。
   - **正文字号与行高（原则 7）**：`capability-market-panel.tsx` 4 处 `text-2xs` 提升为 `text-xs`（消除 298 处 10px 小字）；`topic-intake/style.css` `.wi-reader-note` 11px→12px；行高基线调整为 ≥1.3（12px/16px≈1.33 为紧凑可读下限，避免误伤 Tailwind `text-xs`）。
   - **审查规则去误报与去噪**：`ui-a11y-audit.mjs` 新增 `oklab()` 解析；闭合 `<details>` 内部隐藏节点不再计入可见按钮/目标审计，但 `<summary>` 保留对比度与目标检查；24px 间距例外忽略全视口模态遮罩关闭层（消除 4 个设置页签开关误报）。
5. **验证记录**：
   - `pnpm run build` 通过（TypeScript project references check passed. + tsdown + 3 个 DSH 客户端 bundle）；`node scripts/sync-shadcn-ui.mjs --check` 通过（`ui-sync lock matches synced files.`，`ui-sync.lock.json` 仅更新变更文件的 `synced` 哈希、保留 `sha256` 基线）。
   - 定向/分批 vitest 全部通过：首轮 14 个 spec 文件 **158 个用例**（`modal-focus-trap`、`workbench-ui-overhaul`、`first-run-wiring`、`capability-market-panel`、`research-settings`、`topic-intake-ui`、`paper-pdf-stage`、`question-evolution-canvas`、`ui-sync-components`、`updater-settings-section`、`institutional-settings-section`、`ui-a11y-audit`、`ui-aesthetic-audit`、`ui-contact-sheet`）；收敛对比度后复跑 `workbench-ui-overhaul` + `env-settings-section` + `model-settings-configuration` 3 文件 **48 个用例**、`modal-focus-trap` 单文件 **3 个用例**与 `modal-focus-trap` + `workbench-ui-overhaul` + `first-run-wiring` + `ui-a11y-audit` 4 文件 **40 个用例**全绿。
   - 最终真机严格审美审查（`.tmp/ui-audit/`，`--strict` 退出码 0）：**P0=0 · P1=0 · P2=2**；P1–P5、P7 均 **100**，P6/P8 **96**；静态扫描 331 个客户端源码、2 个编译样式 **0 命中**；73 屏/状态与 59 份文案样本，设置 11/11、首启 4 阶段（7/10/9/3）；拦截 9 次偏好写入 + 13 次首启/引擎写入；**8034 处文本对比度 0 违规**，图标按钮缺名 0、表单缺标签 0、图片缺 alt 0、Emoji 0、小字 0、行高不足 0，小目标 30（间距例外豁免 290，仅研究者档案 30 天趋势图日柱 22×260），焦点陷阱 **3/3（escapes=0）**；`pageErrors=0`、`api5xx=0`、`api4xx=2`（素材原图 404）；总览大图 74 张 · 1864×6389 · 1396 KB，归档于 `docs/design/assets/workbench-ui-plan/r9-audit-contact-sheet.jpg`（同时归档 11 张代表页 `r9-after-*.jpg`）。
   - 最终真机全界面遍历（`.tmp/ui-tour/`）：**38/38 PASS**（左栏 7/7、素材库 4/4、设置 11/11、首启 7/10/9/3、弹层 35）；写入拦截 4 + 13 次；`pageErrors=0`、`api5xx=0`；总览大图 116 张 · 1864×9663 · 2339 KB。
   - `ui-aesthetic-audit --static-only` 0 发现；静态门禁 `hierarchy / manifests / cordis / docs-tests / git-hygiene` 全部 PASS。
   - `EXTERNAL_REQUIRED`：真实 OIDC 登录/注册完成态、真实外部大模型推理回合、论坛登录态发帖/回复/点赞写操作。`NOT_RUN`：慢网/断网四态动态故障注入、桌面宿主系统窗口控制栏、完整 `pnpm run gate` 全量串行 `pipeline`、`scripts/tests/sync-shadcn-ui.spec.ts` 完整运行（已用 `node scripts/sync-shadcn-ui.mjs --check` 核对锁文件）。


### 第 10 轮补充：分册拼图板（避免巨图无法定位）与全流程 Skill 化（2026-12-28）

1. **总览图改为「分册拼图板 + 编号索引」（`scripts/ui-contact-sheet.mjs`）**：
   - 背景：单张 1864×9663（116 屏）巨图虽然省去了逐张翻图，但整图过长，人眼与视觉模型都会整体缩放，导致缩略字/控件无法辨认、难以把问题定位回具体页面。
   - 新默认行为：`buildContactSheets` 按模块分组把截图拆成多张 `contact-sheets/board-01.jpg …`（默认 `2 列 × 3 行 = 6 屏/板`、tile 宽 `640px`、单板最长边自动限制在 `1568px` 内）；每张截图分配全局连续编号 `#01…#NN`；同时生成 `<outDir>/contact-sheet-index.md` 与 `.json`，表格列出「板号 / 拼图板 / 分组 / 尺寸 / 编号范围」及「编号 → 原始截图文件 + 页面/检查点」映射，便于先扫板图定位编号、再按索引打开单图或裁剪局部复核。
   - 分组与兼容：`classifyContactSheetGroup` / `planContactSheetBoards` / `renderContactSheetIndexMarkdown` 为纯函数并加单测；保留 `--single` 与 `buildContactSheet` 兼容旧单图模式（默认缩高 14500px 自动缩 tile）。
2. **两套主脚本集成与遍历步骤稳定性修复**：
   - `scripts/ui-aesthetic-audit.mjs` 与 `scripts/ui-coverage-tour.mjs` 改用 `buildContactSheets`，`shot()` 写入 `group` 分组，`report.json` 记录 `contactSheets`（板数、每板尺寸/字节、索引文件、板图清单），`summary.md` 列出分册索引信息；CLI 新增 `--sheet-tiles`（默认 6）、`--sheet-max-dim`（默认 1568），`--sheet-cols`/`--sheet-width` 默认改为 `2`/`640`。
   - 修复遍历检查点稳定性：步骤 38（退出后重入科研工作台）补充等待、关闭残留 `.wi-panel` 浮层/首启弹层，并只点击真实课题卡片 `.wi-topic-open`（避免误点仍在惰性态的「继续整理」草稿按钮）；步骤 26（工坊安装复核弹窗）与步骤 30（论坛标签页）改用 `:visible` 定位 + 重试；步骤 23（技能详情弹窗）改为显式点击关闭图标；步骤 24（能力市场类型切换）增加 `:visible` 限定、3 次重试、`aria-selected` 选中态核验与失败诊断信息。
3. **全流程工作区 Skill（`.agents/skills/werden-ui-ux-audit/`）**：
   - `SKILL.md`：触发场景、只读安全约束、分册拼图板定位流程、标准闭环（启动 → 静态预检 → 真机严格审查 → 全界面遍历 → 看板图定位 → 修复补测 → 重建重启复验 → 门禁）。
   - `references/design-principles.md`：8 条设计原则可测量判据；`references/ui-ux-pro-max-checklist.md`：10 类优先级映射与误报排除口径；`references/coverage-and-triage.md`：38 检查点、分册板规范与分诊标准。
   - `scripts/run-ui-review.mjs`：一键编排 `--mode static|audit|tour|all`（默认 `all` 串行执行 static → audit --strict → tour），自动定位仓库根并透传 `--profile`/`--url`/分册参数，完成后打印报告与分册索引路径。
4. **验证记录**：
   - `node --check` 通过（`ui-contact-sheet.mjs`、`ui-aesthetic-audit.mjs`、`ui-coverage-tour.mjs`、`.agents/skills/werden-ui-ux-audit/scripts/run-ui-review.mjs`）；脚本单测 3 文件 **19 个用例全部通过**（`ui-contact-sheet.spec.ts` 扩充至 6 用例，覆盖分组分类、分册板规划/≤1568px 上限/全局编号、索引 Markdown 映射与 HTML 转义）。
   - 工作区 Skill 一键入口验证：`node .agents/skills/werden-ui-ux-audit/scripts/run-ui-review.mjs --mode static` 通过，静态预检 0 项发现。
   - 新版分册拼图板真机严格审查（`.tmp/ui-audit/`，`--strict` 退出码 0）：**P0=0 · P1=0 · P2=2**；**17 板 / 74 张截图**，单板最大 **1352×1492**（≤1568px），索引 `.tmp/ui-audit/contact-sheet-index.md`；8034 文本对比度 0 违规、焦点陷阱 3/3（escapes=0）、设置 11/11、首启 7/10/9/3；代表板归档至 `docs/design/assets/workbench-ui-plan/r10-audit-board-*.jpg`。
   - 最终新版真机全界面遍历（`.tmp/ui-tour/`，退出码 0）：**38/38 PASS**；左栏 **7/7（100%）**、素材库 **4/4（100%）**、设置 **11/11（100%）**、首启 **7/10/9/3**、弹层 **35**；`prefsTrapped=4`、`auxWrites=13`、`pageErrors=0`、`api5xx=0`；分册拼图板 **24 板 / 116 张截图**，单板最大 **1352×1492**、合计 **4673 KB**，索引 `.tmp/ui-tour/contact-sheet-index.md`（替代此前 116 张 1864×9663 单张巨图）。
   - 静态门禁 `hierarchy / manifests / cordis / docs-tests / git-hygiene` 全部 PASS；`ui-aesthetic-audit --static-only` 0 发现；`sync-shadcn-ui.mjs --check` 通过。


### 第 11 轮：外观收敛为「皮肤 × 明暗」，论坛并入工作台视觉（2026-12-28）

需求方决定：只保留深浅与皮肤两种设置，去掉框架模式；论坛风格与整体一致；首启引导保留现有独立风格。浅色采用 Agent-UI 原生浅色（浅灰左栏 + 近白舞台），深色采用各皮肤自带的 Agent-UI 深色。

1. **下线框架模式**：
   - 删除 `ResearchFrameMode` / `BridgeFrameMode`、偏好字段 `frameMode`、`RESEARCH_FRAME_MODE_*`、`DEEP_FRAME_PALETTES`、`resolveFrameColorMode` 与根节点 `data-frame-mode`；`resolveColorMode(colorMode, hostColorMode)` 只看用户选择或宿主。
   - 旧偏好文件里的 `frameMode` 在读取时按既有 `dropUnknown` 规则丢弃，下次保存即清除；`PUT` 再写 `frameMode` 返回无效字段。
   - 修复左栏深浅切换键无效：之前「深框浅台 / 经典浅框」强制浅色、「全深色 / 炭灰分层」强制深色，偏好写入成功但界面不变。现在点一下即整套切换，写入失败时保持原样不重绘。
   - 设置「外观与阅读」恢复「明暗外观」三档（跟随宿主 / 浅色 / 深色）；皮肤预览直接取生成的 Agent-UI 令牌（`skinPalette`），预览与实际同源；「恢复默认」改为 Studio · 跟随宿主。
   - `research-frame-modes.css` 删除约 400 行手写色板，剩余跨壳规则改名 `registry/styles/research-cross-shell.css`，只引用语义令牌。深色下 9 套皮肤不再被抹成同一种中性灰。
2. **论坛并入工作台视觉**：
   - `--forum-*` 全部别名到当前皮肤的语义令牌（`--forum-paper: var(--background)`、`--forum-ink: var(--foreground)`、`--forum-accent: var(--primary)` 等），去掉暖纸色板、宋体标题、双线刊头、字距、`2px` 圆角，改用工作台无衬线字体与 `--radius-md/lg`。
   - 按钮对齐 `Button`：主按钮 36px（h-9）、次按钮 32px（h-8）、14px/500；危险按钮用 `--destructive`。确认/举报弹窗对齐 `Dialog`：`foreground/35` 遮罩 + 4px 模糊、`rounded-lg`、`bg-background`、`shadow-lg`。
   - 深色下代码高亮改用 github-dark 配色，代码块底色取 `--muted`；字号吸附到 12/13/14/15/16/18/20px 刻度。
3. **首启引导**：保持固定 Carbon 深色舞台，不随皮肤或明暗变化。
4. **审查脚本**：`ui-aesthetic-audit.mjs` 与 `ui-coverage-tour.mjs` 改为遍历浅色/深色，深色校验 `sidebar < background < card < 0.4`；论坛深色检查改名 `forum-dark`；遍历步骤 32 断言「框架模式」控件不再出现，且选「深色」后根节点确有 `dark`。

5. **验证记录**：
   - `tsc --noEmit`：contracts / workspace / ui-kit / workbench 全部通过；定向 vitest（单进程串行）7 文件 **167/167** 通过，含新增「左栏切换键整套切换深浅、写入失败不重绘」回归用例与论坛令牌别名用例；`sync-shadcn-ui.mjs --check` 通过（只更新了 `block-research-workbench` 的 `synced` 哈希）。
   - 真机严格审美审查（`.tmp/ui-audit/`，`--strict` 退出码 0）：**P0=0 · P1=0 · P2=3**（研究者档案「完成」胶囊对比度 4.33、贡献日历柱宽 22px、两张图表素材原图 404，均与本轮改动无关）；深色实测 Aurora `sidebar 0.152 < background 0.195 < card 0.232`，论坛深色 `--forum-paper` 与工作台 `--background` 同为 `oklch(0.145 0.003 260)`。
   - 真机全界面遍历（`.tmp/ui-tour/`，退出码 0）：**38/38 PASS**，步骤 32 确认「框架模式」控件已不存在、选「深色」后根节点带 `dark`；`pageErrors=0`。
   - 静态门禁 `hierarchy / manifests / cordis / docs-tests` PASS（需 DSH 自带 Node v24.22.3，系统 Node v24.14.0 不满足 `engines.node`）。
