# 整体 UI 框架：自绘科研工作台

本文是科研态界面的框架协议。组件属性与文件归属见 [科研工作台契约](research-workbench-contract.md)，产品定位见 [产品与智能体架构](product-and-agent-architecture.md)。

宿主事实以 [宿主契约速查表](dsh-host-contract.md) 为准。rc.5 上「遮蔽 sidebar + 自有 main 面板」已经实测可行；React 19 渲染根、作用域样式与浮层根以岛探针的报告为准，探针未通过前不把该做法写成已证实。

v0 的「寄生式科研态」「12 个标准槽位」「复用官方右栏」已作废。

---

## 1. 与 DSH 宿主的桥接

1. **客户端模块**：`packages/client/*` 的每个包编译出 `lib/client.js`，封装为 `window.__ModuleLoader__.load({ id, factory })`。
2. **两份 React**。npm `latest`（0.2.2-rc.5）给插件的 React 是 18.3.1，`alpha`（0.2.3-alpha.3）是 19.3.1。Agent-UI 组件按 React 19 编写（`ref` 是普通属性）。因此：
   - `ui-kit` 把 React 19 与 `react-dom` 打进自己的客户端产物，在宿主给的空容器上 `createRoot`。
   - `workbench` 的席位桥接件只用宿主的 React，并且只渲染空容器。进入时在容器上挂载渲染根，清理函数里先 `unmount`。
   - 左栏与舞台是同一棵 React 19 树的两个 portal，共用一份状态与主题。
3. **双态**：
   - **`dsh` 原生态（缺省）**：只注册一枚 `sidebar.footer.action` 入口。不插入样式，不注册其他席位。
   - **`science` 科研态**：以 `priority: -100` 遮蔽 `sidebar`；注册 `main` 键 `werden-science` 并 `ctx.layout.selectPanel('werden-science')`；订阅 `ctx.layout.panelInfo`，`activePanelId` 不再是这个键时自动退出。
4. **挂载契约**：`mountResearchSurface` 只在两个宿主容器都出现后开一个 React 19 渲染根，并传 `sidebarMode="host"`、宿主的 `collapsed`、`onToggleSidebar`（转发到 `ctx.layout.toggleSidebar()`，H02）、`onExit`（回到宿主面板）和 `colorMode`；容器卸载时立刻 `unmount`，重挂时对新容器重新开根。`createSurfaceHost`（`packages/client/workbench/src/client/surface-host.ts`）是这一行为唯一的实现，桥接件只做 React 外壳。
5. **数据缝**：`ResearchSurfaceData` 是 `userName`、`agents`、`topics`、`skillItems`、`materials`、`papers`、`checks` 等模块的并入点。桥接件在进入前读同源 `/werden/api/snapshot`（我方 `packages/core/bridge`，只放行 owner），把课题、画布节点与连线、会话绑定和 Preset 映射进 `topics` / `graphNodes` / `edges` / `agents`；读不到时**不传**这个对象，工作台保持 `demo` 降级与诚实提示。素材库、Skill / MCP 与环境清单尚无对应 Host 路由（H31 所指的缺口），继续演示。主输入舱与迷你输入坞共用同一条演示发送路径。以后接上真实服务时只填这个对象，不改工作台。
6. **退出顺序**：`selectPanel(null)` → 卸下渲染根 → 移除 `style[data-werden-style]` → dispose `main` 注册 → dispose `sidebar` 注册。任一步失败则整组回滚，不留下半套注册。插件 `dispose` 走同一条路径。
7. **样式插入**：rc.5 不注入 `meta.stylesheets`。两条基线都在进入时插入 `style[data-werden-style]`，退出时移除。不依赖打包器的样式元数据。
8. **明暗与外框色板对齐**：优先读 `ctx.theme.getTheme()` 并订阅 `theme/change`，只使用 `colorScheme`（`light` | `dark`）。科研态激活期间，若宿主提供 `ctx.theme.overrideTokens`（H53），将宿主外框底色（`--dsw-specific-sidebar-fill`、`--dsw-alias-bg-base`）与侧栏分隔线（`--dsw-alias-border-l3: transparent`）临时对齐到工作台当前皮肤的 `--sidebar` 令牌，使桌面窗口顶栏与 Web 分栏接缝融入 L 形外框，退出科研态时调用返回的 disposer 完整复原。不写宿主 `html` / `body` 的属性、class 或内联样式。
9. **不碰宿主的其余部分**：不选宿主私有类名，不用 `!important` 压宿主布局，不写 cookie，不注册全局快捷键，不改 `document.title`，不覆盖或禁用别人的 profile 行。官方设置弹窗在 sidebar 被遮蔽时打不开，所以科研态自带设置弹窗；返回原生态后宿主设置仍在。

宿主 sidebar 列的宽度由宿主决定：展开约 280px，折叠约 56px，窄视口默认折叠。桥接件把 `collapsed` 传给左栏；宽度本身不归工作台管。这列收不到 0。

全局面板激活时，官方右栏宽度为 0 且 `ctx.sidebarRight` 不可用。科研态详情因此画在舞台内部。

---

## 2. 空间布局

Kimi 式左右独立分栏：左栏与舞台顶部的 `--sidebar` 外框条拼成 L 形；右侧详情栏是主舞台列的平级兄弟，直接紧贴外框顶栏。

```text
宿主 sidebar 列                         宿主 main 面板（werden-science）
┌──────────────────┐   ┌──────────────────────────────────────────────────────────┐
│ [收起]            │   │ [≡/侧栏键]        演示数据 · 对话尚未接通 DSH 会话  [返回] │
│                  │   ├────────────────────────────────────┬─────────────────────┤
│ ▢ 对话            │   │        ( 对话 | 画布 )  [详情展开]   │                     │
│ ▢ 智能体          │   │ 小准·总控  文献分身  写作分身  [添加] │ 详情栏（平级兄弟）   │
│ ▢ 素材库          │   ├────────────────────────────────────┤ 页签 · 并排宽度可拖 │
│ ▢ 科研能力库      │   │                                    │ 全宽时盖住主舞台     │
│                  │   │              舞台主列               │                     │
│                  │   │                                    │                     │
│ [头像 姓名 ···]   │   │  画布/全宽详情态：迷你输入坞在底部     │                     │
└──────────────────┘   └────────────────────────────────────┴─────────────────────┘
```

| 屏幕 | 主舞台列里有什么 | 详情栏 | 对话在哪 |
| --- | --- | --- | --- |
| 首页 | 问候、居中输入舱、起步胶囊、会话历史、灵感走廊 | 关，或并排 | 居中输入舱 |
| 对话 | 对话流占满余量，输入舱在底部 | 关，或并排 | 主舞台列 |
| 画布 | 有向图；空态有起步引导 | 关，或并排 | 迷你悬浮坞 |
| 详情全宽 | 详情铺满舞台 | 全宽 | 迷你悬浮坞 |
| 素材库、智能体、科研能力库、引导、档案 | 对应的一屏 | 仅素材库可并排 | 不显示输入舱 |

左栏与顶栏同属科研态表面，中间不另画一条把「顶栏」和「左栏」切开的装饰线。左栏底色用 `--sidebar`，舞台用 `--background`。

窄宽度（舞台容器小于 768px）时，左栏收起，顶栏左侧换成「打开导航」，导航层画在舞台内部，不用会改写 `document.body` 的对话框组件。

---

## 3. 左栏

宿主列展开时，自上而下：

1. **六个全局入口**（由工作台本身提供，按固定顺序，业务插件不新增）：`对话`（`home` / `stream` / `canvas` 三屏共用同一选中态）、`智能体`（`capabilities` 能力图）、`素材库`（`library` 瀑布流）、`科研能力库`（`skills`）、`工坊`（`workshop`，主舞台渲染 `workshopView`）、`论坛`（`forum`，主舞台渲染 `forumView`——社区论坛壳，数据经 owner-only 的 `/werden/api/forum/*` 桥）。「当前课题」下拉框在导航上方，不是一级入口。
2. **底部单行 user-menu**：头像、姓名和状态点在同一行，点开是浮层菜单——AI 贡献档案、设置（打开域内设置弹窗）、环境就绪引导、明暗切换、返回 DSH。菜单挂在工作台内的浮层根，不写宿主 `document.body`，不锁滚动。

设置不再占一个左栏入口，也不占独立屏幕：user-menu 打开的是 `ResearchSettings` 的模态形态（`open` / `onOpenChange`），左右分栏的导航 + 内容，Esc 或背板关闭。画布与全宽详情态下工作台的迷你输入坞仍然可用。

宿主列折叠时（网页端约 56px 图标轨）只留一个「展开左栏」按钮，其余图标完全隐藏；宿主没有把该列收到 0 的 API，工作台只发 `onToggleSidebar` 请求，由宿主 `ctx.layout.toggleSidebar()` 决定轨道宽窄。

---

## 4. 顶栏与主舞台头部

**顶栏（L 形外框横臂，`ResearchTopbar`，`--sidebar` 底色，高 48px）**：与左栏顶部 48px 品牌折叠行共享同一像素基线与 `--sidebar` 底色，零边线分割。左段放收起/展开左栏键（折叠或窄屏时出现）及当前课题/屏幕面包屑标题；正中放沉槽式分段视图切换胶囊（`对话 | 画布`、`团队配置 | 科研办公室`、`素材瀑布流 | 论文库`、`能力目录 | 外部收编`）；右段放屏幕轻量动作、诚实演示提示与「展开右侧详情栏」按钮。

**内嵌圆角舞台与智能体条（`stageSurface` + `ResearchAgentRow`）**：
- `stageSurface` 在真宿主分栏与独立预览下统一以 `--background` 四角圆角卡片（`rounded-2xl`）内嵌于 `--sidebar` L 形外框之中。
- 主工作屏（首页 / 对话 / 画布）在 `stageSurface` 顶部渲染单行精简 Preset 直选条（星芒标识 + 名称 + 后台运行脉冲点、`添加`），右上角是会话历史，默认选中 `小准 · 课题总控（Auto）`；非主工作屏不再重复渲染舞台内顶行。

详情栏是主舞台列的平级兄弟，紧贴外框条右侧；主舞台头部只属于左列，不横跨详情栏。

---

## 5. 舞台

- **首页**：问候用用户名。居中输入舱。下面一排起步胶囊，点下去只填入草稿。输入舱旁只读显示课题名。切换、搜索和新建从左栏「当前课题」下拉框进入；画布默认聚焦当前课题，仍可切换至多课题总览。再下面是会话历史：每张卡片只有分身标识、标题、时间和是否在运行，点开进入该会话。底部一条毛玻璃把灵感走廊和上面分开；继续下滑，走廊展开成案例卡片。点一张案例，进入对应课题的对话。
- **对话**：`AgentChatThread` 显示演示消息，含推理、任务、一次待审批的工具调用、一个产物卡片，以及正文里的文献链接。点产物卡片或文献链接，打开详情栏的对应页签。输入舱是 `ComposerPanel`。发送后追加一条演示回复，先处于流式，再落定。界面顶部或输入舱旁写明「演示数据 · 对话尚未接通 DSH 会话」，并有「返回 DSH 会话」。
- **画布**：有向图。节点带类型、运行状态和会话数。边覆盖 `derives`、`evidences`、`tests`、`questions`、`inspires`、`cites`，线上有可读的关系名。可平移、缩放。有「多课题总览 / 单课题画布」两级。点节点打开详情。没有节点的课题显示空态，空态上的动作进入对话。
- **素材库**：材料瀑布流（`Masonry`，图、表、方法三种卡片，按画幅自然错落）与论文清单。有空态。演示数据带一条降级说明：「语义检索不可用，当前是关键词结果」。可并排打开详情栏。
- **智能体**：一架可点的模块装配图。舱段是人格，机翼是写作，挂架是 Skill 与 MCP。点一个模块，旁边打开说明与一个标明「演示，尚未写回预设」的编辑区。
- **科研能力库**：Skill / MCP / 连接器的分组清单，带启用开关与就绪状态；可跳到智能体蓝图。
- **设置弹窗**：由 user-menu 打开，域内模态（`absolute inset-0`，不锁宿主滚动）。含个人档案、通用、外观（9 套皮肤、明暗 跟随宿主 / 浅色 / 深色、密度 compact / default / comfortable；不设框架模式）、存储、智能体。改动只作用在 `[data-werden-ui]` 根上。个人画像与科研档案是其中的分页。
- **引导**：环境清单。演示数据里工作区已就绪、模型凭据未配置、解析服务不可用。未就绪的项写明缺什么，不显示成已完成。

---

## 6. 右侧详情栏

自建，参照官方右栏已经有的三种能力：页签、并排、全宽。Kimi 式布局里它是主舞台列的**平级兄弟**，左缘紧贴主舞台列，顶端与外框条齐平，不参与主舞台头部的布局。

- 页签条，可切换，可关闭单个页签，可关掉整栏。
- 并排时挤占舞台右侧，宽度可拖，有下限与上限。
- 全宽时盖住舞台，主舞台列的迷你输入坞仍在底部。
- 没有页签时显示「开始」引导或空态；页签条末端的 `+` 打开「开始」页签。
- 本次没有分屏，没有浮窗，界面上也不留这两项的按钮。

工作台从画布、对话产物卡和资源链接打开同一对象时，聚焦已有资源页签；版本和内容区块在页签内切换。正文来自登记对象的可读文件，领域视图只读同一版本的已校验数据，缺失时明确区分空态、失败与降级。具体入口、版本和操作限制见[科研工作台契约 §3.5](research-workbench-contract.md#35-researchdetail)。

---

## 7. 沉浸坞与迷你输入坞

出现条件：当前屏是画布，或详情栏处于全宽。

- 收起态只占一只极简迷你输入框（`ResearchMiniComposer`）：左上角切换对话流、右侧展开键，输入框内可发送。
- 展开后上方是一块约占舞台高度三分之一的毛玻璃对话流，下面是同一只输入条；再点展开或「回到对话」回到对话屏。
- 主输入舱与迷你输入坞共用同一份演示发送路径；两条路都只追加演示消息，并在界面上保留「对话尚未接通 DSH 会话」。

首页、素材库、智能体、科研能力库、引导、档案不显示迷你输入坞。

---

## 8. 样式沙箱

根节点带 `data-werden-ui`、`data-theme="studio|caffeine|mono"`、`data-density="compact|default|comfortable"`。深色时根节点带 `dark` class，不把 `dark` 加到 `documentElement`。

令牌来自 Agent-UI 的三套主题（OKLCH）。组件只用语义类（`bg-background`、`text-muted-foreground`、`bg-primary/15` 这类）。禁止 `#hex`、`rgb()`、`rgba()`、`bg-black`、`text-white` 以及 `bg-zinc-*` 这类固定调色板类。

编译后的样式表：

- 普通选择器都在 `[data-werden-ui]` 之下；单个类选择器同时产出后代形式与复合形式（`[data-werden-ui] .h-full, [data-werden-ui].h-full`），因为工作台的两个根节点本身就是作用域元素，且布局类写在它们身上。
- 没有作用于 `html`、`body` 或裸 `*` 的规则。
- `@keyframes` 名称带 `werden-` 前缀。
- 与预览站同一套图层顺序：Tailwind theme → preflight → utilities → `tw-animate-css` → 生成的令牌表 → Werden 基础层 → 动效表。preflight 会编译进来，但每条规则都已被改写到作用域内，宿主页面收到的仍是零规则；预览站 `globals.css` 的基础层（中文字体栈、标题行高、阅读行距、`border-border` 默认边框色、列表去标记）以作用域化写法补在 `werden-tokens.css` 里。
- 外观只有「皮肤 × 明暗」两个维度。语义令牌映射与 9 套皮肤的浅色、深色色板由 `pnpm run ui:sync -- --themes` 从锁定提交生成：`@theme inline` 取自 `app/globals.css` §1，色值取自 `registry.json` 的 `registry:theme` 条目，输出到 `registry/styles/agent-ui-themes.css` 与类型化模块 `theme-vars.generated.ts`。两者都不手抄、不手改；`--check` 会校验哈希。跨壳样式 `registry/styles/research-cross-shell.css` 只引用语义令牌，不再声明任何皮肤色板；社区论坛壳的 `--forum-*` 令牌同样别名到当前皮肤（`werden-tokens.css`），随皮肤与明暗切换。首启引导层固定 Carbon 深色，属有意例外。
- 动效类（`fx-thinking-*`、`fx-mic-bar`）与 `[data-werden-ui]` 域内细滚动条、`[data-hide-scrollbar]` 规则由 `pnpm run ui:sync` 从 Agent-UI `registry-web/app/globals.css` §5 及其后的区间按锁定提交切片同步到 `registry/styles/agent-ui-motion.css`，不手抄。滚动条规则只用 `color-mix(...)` 与 `var(--border)` / `var(--muted-foreground)`，编译后仍是 `[data-werden-ui]` 后代选择器。
- 浮层挂到工作台内的浮层根（`data-werden-portal`），不挂到 `document.body`。

动效只保留流式光标、折叠过渡和节点运行指示，并遵守 `prefers-reduced-motion`。不用全屏着色器背景。

---

## 9. 本次骨架与以后的贡献点

本次各屏用演示数据直接画在工作台里。`ctx.werdenUi` 的贡献点注册表、真实会话适配、SQLite 与预设注册都不在这次。

v0 的 12 个 `WerdenSeatId` 不要复活。以后业务子插件只通过工作台的贡献点注册，预期的点是：`home.quick-action`、`home.inspiration`、`canvas.node-kind`、`detail.tab`、`artifact.card`、`mention.source`、`settings.section`、`capability.module`。左栏的六个入口（对话、智能体、素材库、科研能力库、工坊、论坛）与底部 user-menu 属于工作台本身，业务插件不新增入口。

---

## 10. 组件从哪来

交互组件都进 Agent-UI（`registry-web/registry/`），按该仓的 `AGENTS.md` 与 `component-ingestor` 流水线入库。本仓 `pnpm run ui:sync` 按锁定的提交号把闭包同步进 `packages/client/ui-kit`，同步来的文件不手改。

科研工作台的块是 `block-research-workbench`。属性、状态与文件清单在 [契约](research-workbench-contract.md)。

---

## 11. 这次要看见的证据

真宿主无头冒烟（证据层 A），rc.5 必须通过，alpha 记录结果：

- 原生态只有一枚入口；进入后左栏与舞台换成科研工作台；退出后宿主 DOM 回到进入前的结构（宿主自己改动的属性单独列出）。
- 禁用插件后，样式节点、`[data-werden-ui]`、浮层根都不留。
- 截图覆盖：入口、首页、对话、画布空态、画布有内容、详情并排、详情全宽加沉浸坞、素材走廊、能力图、设置、引导、折叠左栏、窄屏、深色。

桌面版真机，以及需要模型密钥的真实回合，标 `EXTERNAL_REQUIRED`。没跑的标 `NOT_RUN`。

## 课题级导入入口

从 `sidebar.footer.action` 进入真实科研面时优先投影「全部课题」。课题列表和某课题的会话列表整页挂在既有 `shell.overlay` 中，若暂不可用则降级到自有 `stage`。两页均不挂载原舞台侧栏、输入舱或详情，退出仍由科研面板原有的逆序释放处理；不改写 DSH 的路由、窗口列宽或 `body`。

六个全局入口不变（工坊 `workshop` 与论坛 `forum` 是静态入口，不走贡献点）；当前课题的 `topic.sessionLibrary` 动作紧跟「智能体」后面，不复用 `library`（素材库），也不是右侧栏列表。品牌键返回整页课题索引。工作台保留当前对话和草稿，打开会话库时隐藏该舞台并取消输入接管。只读会话、源文件夹与原生 Session 分开，返回对话或切换课题要重新核对绑定的 `topicId`。
