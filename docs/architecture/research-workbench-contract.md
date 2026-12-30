# 科研工作台契约（block-research-workbench）

本契约给 Agent-UI 里的「科研工作台」用，界面含义见 [UI 框架](ui-framework-and-slots.md)。实现按 Agent-UI 的 `AGENTS.md`：单向依赖、`data-slot`、语义令牌、`@container`、空态与骨架。

**事实源**：属性与数据类型的唯一事实源是同步下来的
`packages/client/ui-kit/src/client/registry/blocks/agent-ui/research-workbench/research-types.ts`
（由 `pnpm run ui:sync` 按 `ui-sync.lock.json` 锁定的 Agent-UI 提交同步，禁止手改）。本文只描述行为与宿主挂载契约；字段清单以该文件为准。

本仓用更严的 TypeScript 选项编译同步文件：`noUncheckedIndexedAccess`、`exactOptionalPropertyTypes`、`noUnusedLocals`、`noUnusedParameters`。新文件在这些选项下必须 0 报错。可选属性用 `prop?: T`，调用时省略该属性，不要传 `prop={undefined}`。

---

## 1. 文件与归属

路径都在 Agent-UI 的 `registry-web/` 下。

| 文件 | 归属 | 导出 |
| --- | --- | --- |
| `registry/ui/portal-container.tsx` | 原语 | `PortalContainerProvider`、`usePortalContainer` |
| `registry/ui/masonry.tsx` | 原语 | `Masonry`（按列分配、`ResizeObserver` 量宽） |
| `registry/ui/graph-canvas.tsx` | 原语 | `GraphCanvas` |
| `registry/blocks/agent-ui/research-workbench/research-types.ts` | 类型 | 本文引用的全部类型与块属性 |
| `.../research-sidebar.tsx` | 外壳 | `ResearchSidebar`（6 入口 + user-menu；第 6 项「论坛」`screen: "forum"`，图标 `MessageCircleMoreIcon`） |
| `.../research-topbar.tsx` | 外壳 | `ResearchTopbar`（外框条） |
| `.../research-agent-row.tsx` | 外壳 | `ResearchAgentRow`、`AgentMark`（药丸 + Preset 条） |
| `.../research-home.tsx` | 外壳 | `ResearchHome` |
| `.../research-onboarding.tsx` | 外壳 | `ResearchOnboarding` |
| `.../research-settings.tsx` | 外壳 | `ResearchSettings`（内联屏 + 域内模态） |
| `.../research-profile.tsx` | 外壳 | `ResearchProfile` |
| `.../research-dossier.tsx` | 外壳 | `ResearchDossier` |
| `.../research-skill-hub.tsx` | 外壳 | `ResearchSkillHub` |
| `.../research-canvas-view.tsx` | 画布 | `ResearchCanvasView` |
| `.../research-dock.tsx` | 画布 | `ResearchDock` |
| `.../research-mini-composer.tsx` | 输入 | `ResearchMiniComposer` |
| `.../research-detail.tsx` | 详情 | `ResearchDetail` |
| `.../research-library.tsx` | 详情 | `ResearchLibrary`（Masonry 瀑布流） |
| `.../research-capabilities.tsx` | 详情 | `ResearchCapabilities` |
| `.../research-workbench.tsx` | 集成 | `ResearchWorkbench` |

`registry/ui/*` 不导入 `registry/blocks/*`。块组件之间不互相导入。

---

## 2. 数据模型（以 `research-types.ts` 为准）

关键类型与含义：

| 类型 | 说明 |
| --- | --- |
| `ResearchScreen` | `home` / `stream` / `canvas` / `library` / `capabilities` / `skills` / `workshop` / `forum` / `settings` / `profile` / `dossier` / `onboarding`。左栏 6 入口依次是 `home|stream|canvas`（对话）、`capabilities`（智能体）、`library`（素材库）、`skills`（科研能力库）、`workshop`（工坊，`workshopView`）、`forum`（论坛，`forumView`）。`forumView?: ReactNode` 与 `workshopView` 并列，只在真实工作台传入；缺省展示降级占位。 |
| `ResearchAgent` | `id`、`name`、`role`、`kind: auto|specialist|custom`、`description`、可选 `tone: 1..5`（星芒色阶，映射 `chart-1..5`）。 |
| `ResearchTopic` / `ResearchNode` / `ResearchSession` | 课题分别包含 `nodes` 和 `sessions`；节点是对象的课题投影，会话归课题。节点带 `id`、`topicId`、`title`、`kind`、`state`。 |
| `ResearchEdge` / `ResearchGraphNode` | 跨课题与课题内两种有向关系；图节点带布局坐标。 |
| `ResearchMaterial` | `kind: figure|table|method`、可选 `aspect` 控制瀑布流画幅、可选 `imageSrc`。 |
| `ResearchPaper` | `stage: ready|needs-fulltext|needs-parse`、`topicIds`。 |
| `ResearchSkillEntry` | `category`、`kind: skill|mcp|connector`、`enabled`、`status`、`tone`。 |
| `ResearchDetailTab` | 对内置种类见 `ResearchBuiltinTabKind`；宿主可通过 `renderDetailBody` 处理额外的种类。同一个 `(kind, address)` 只开一个页签，版本不是资源身份的一部分。 |
| `ResearchSourceAnchor` | 出处锚点：`page`、`precision: block|page|text-only`、可选 `quote`。 |
| `ReadinessCheck` | `status: ready|missing|failed` + `detail`。 |
| `ResearchPreferences` | 真实持久化偏好：证据纪律、通知细分、阅读字号、减少动效、画布建点策略、默认起步分身、模型槽、写作体例。 |
| `ResearchDiagnostics` | `GET /werden/api/diagnostics` 的真实自检：`storageRoot`（仅供展示的脱敏位置，不能传给文件系统）、Schema/布局版本、已加载 `components`、`checks`（每个引擎一条，带可选修复动作）与图表/原句 `index` 计数。 |

`ResearchEdgeKind` 的中文：derives 推导、evidences 佐证、tests 检验、questions 质疑、inspires 启发、cites 引用。组件内用尽联合时，`default` 赋给 `never`。

---

## 3. 组件行为

### 3.1 `ResearchSidebar`

- 展开态：顶部 48px（`h-12`）品牌「Werden Science」与折叠键行（与外框顶栏同基线、零底边分割）+ **6 个线性图标入口**，顺序固定：`对话`、`智能体`、`素材库`、`科研能力库`、`工坊`（`workshop`）、`论坛`（`forum`，`MessageCircleMoreIcon`；主舞台 `research-forum-view` 渲染 `forumView`）。间距对齐 `block-agent-workspace` 的导航行：`h-7`、`gap-1`，图标是 16px SVG，没有色块底座。`对话` 与 `home` / `stream` / `canvas` 共用选中态。折叠态图标轨的 `<ul>` 可纵向滚动兜底。
- 底部 `user-menu` 胶囊：常驻快捷返回按钮 + 圆角个人状态胶囊（头像、姓名、状态点、角色微标）；浮层里有 AI 贡献档案（落点 `profile`）、设置（落点 `workflow`）、环境就绪检查（落点 `storage`，存在未就绪项时亮状态点）、明暗切换、返回 DSH。设置与档案走 `onOpenSettings(tab)`（回落到 `profile` / `settings` 屏）。不再有独立的全屏「环境就绪引导」入口。
- 折叠态：顶部 48px 居中保留「展开左栏」按钮，底部保留「返回 DSH 对话」出口；其余图标隐藏。
- `data-slot="research-sidebar"`；折叠根带 `data-collapsed`。

### 3.2 `ResearchTopbar` 与 `ResearchAgentRow`

- L 形外框顶栏（`ResearchTopbar`）：高 48px（`h-12`）、`--sidebar` 底色、零边线分割，与左栏无缝拼合为 L 形应用外壳。左段放折叠/展开键（或窄屏导航键）、快捷返回及当前课题/页面面包屑（或子会话「回总控」层级导航）；正中放沉槽式分段视图切换胶囊；右段放屏幕动作、`demo` 诚实标记与详情展开键。
- 内嵌舞台智能体条（`ResearchAgentRow`）：`presetsOnly` 为真时仅在主工作屏（`home` / `stream` / `canvas`）渲染 40px（`h-10`）单行 Preset 直选条（星芒 + 名称 + 运行脉冲）与 `添加`。右上角是会话历史菜单（`sessionMenu`）；菜单里保留「新会话」。未传 `sessionMenu` 时仍可显示「新会话」按钮。置于四角圆角内嵌舞台 `stageSurface` 顶部。
- `data-slot="research-topbar"` / `research-agent-row` / `research-view-pill` / `research-agent-preset`。

### 3.3 `ResearchSettings`

- 同一组件两种形态：`embedded` 为内联屏；否则是域内模态（`open` / `onOpenChange`，Esc 与背板关闭，`absolute inset-0`）。
- 三组六页签：`profile`（研究者档案）、`appearance`（外观与阅读）｜`workflow`（科研偏好与严谨度）、`models`（只列 DSH 当前可用模型；无可用模型时引导至 DSH 设置页）、`engines`（文献解析与检索）｜`storage`（数据仓与环境诊断）。插件可经 `settingsSections` 追加「扩展设置」页签。
- 外观只有两个维度：皮肤（9 套，`ResearchSkin`）与明暗（跟随宿主 / 浅色 / 深色，`ResearchColorMode`）；`colorMode: 'system'` 由工作台按宿主色板解析（`resolveColorMode`）。已下线的框架模式（`frameMode` / `data-frame-mode`）不得恢复，旧偏好文件中的该字段读取时丢弃。
- `storage` 页签消费真实 `diagnostics`：只有后端能修的动作才画按钮，未启用的子组件不出现对应行；**不再有只读的「智能体与预设」页签**，默认起步分身归 `workflow`。
- **不调用 `useThemeConfig`**；**不写 `document.body`**，**不锁宿主滚动**。改动只经回调交给宿主桥。
- `data-slot="research-settings"`；模态背板 `research-settings-backdrop`；共享组合件见 `settings-primitives.tsx`。

### 3.4 `ResearchMiniComposer` 与 `ResearchDock`

- 迷你输入框：折叠/展开对话流、展开回对话屏、输入并提交。
- 坞收起态只占迷你输入框；展开态上方是约三分之一舞台高的毛玻璃对话流。`data-slot="research-dock"` / `research-mini-composer`。
- 出现条件：画布屏，或详情全宽。主输入舱与迷你输入坞共用同一条发送路径。

### 3.5 `ResearchDetail`

- 与主舞台列平级，顶端紧贴外框条；`mode: side|full`。并排时可拖动左缘或用方向键调宽，最小宽度 280px，上限随父容器变化。
- 页签可切换、可关闭、可关整栏；页签条末端 `+` 打开「开始」页签；没有页签时显示引导，没有可用引导时显示 `Empty`。
- `onOpenAddress` 打开 `werden:<kind>/<id>`。幽灵引用、工作区文件和内置阅读页有各自的优先分支；其余内容才交给 `renderBody`。
- 全宽时底部为迷你输入坞让出 `bottomInset` 高度。并排和全宽共用当前对象与版本。

#### 工作台内的 Object 详情

`ResearchWorkbench` 的 `renderEmbeddedDetail` 和 `renderDetailBody` 是宿主回调，不是另一个 DSH Slot 或插件注册表。六类领域对象走内嵌模式；没有接管时保留原有标题与阅读器。对象入口共用 `ResearchDetail` 的 `object-detail` 资源页签，不另做类型选择器。对话产物卡、画布和问题关联对象都按登记的 `werden:<kind>/<objectId>` 打开；问题本身不是对象。`werden:experiment/` 读实验对象，`werden:experiment-entry/` 读素材库中的实验指标条目；两者即使编号相同也不互相替代。

- **范围**：走同源 owner Bridge 的 `GET /werden/api/objects/:id/detail?topicId=…&kind=…[&version=N]`。服务端核对课题挂载、类型和活动状态；知道地址或拿到 `inspect` 结果不等于获得读写权限。共享挂载只读。未挂载的外部引用保留独立的幽灵预览和来源课题入口，不读源课题工作稿。
- **版本**：「默认预览」按响应的 `source` 区分工作稿、已冻结版本、附件和空对象。除调研和图表外优先当前稿；空稿才看最近快照或附件。只列服务端返回的版本号。选 `vN` 必须从这个快照读正文、结构化文档、溯源与文件，不借当前稿填空。版本不可读、无权限、未生成内容是不同状态。对象摘要不充当正文，锚点可定位不等于结论已核验。
- **文件**：默认内联最多 8 份、原始内容合计 4 MiB。没有内联不等于文件不存在。按需读取使用该次详情返回的 `snapshotKey`、`fileId` 和原始课题、对象、种类、版本；服务器重新核对来源，文件变更时重新读取详情。标识不能授权其他文件，也不能转交通用工作区读取器。没有 PDF 转换结果的 Office 文件不直接预览，外部存储指针不当作下载链接。当前附件不随工作稿冻结或恢复，不能补入历史预览。
- **布局**：沿用 [Agent-UI #88](https://github.com/YangAeronautics/Agent-UI/pull/88) 的内嵌入口，`RecordBar` 第一行显示类型、标题、只读状态和已获准的提问动作，第二行按需显示 `StageTabs` 和版本菜单。窄栏或无页签时将版本移到标题侧。正文独立滚动，宽表和脚本只在局部横滚；切至单页时提供返回来源的操作，临时全宽使用 `detailReturn`，不同时展示多个可交互输入坞。普通文件、幽灵和未接管的资源保留默认路径。
- **导航**：多个可读区块才出现内层页签。显式定位优先，其次是同会话、课题、对象和版次内的手动选择，再按领域规则选择首屏。切换版本要清理旧文件、选段、未验证的展开状态及迟到请求，不以空区块占位。并排宽度与画布镜头独立；从图表精修返回时重读，不能把返回当成保存、冻结或预检通过。
- **动作**：提问引用的是对象地址而非版本，不自动发送。稿件选段只能用于能重新核验其精确原文位置的受管会话。冻结、恢复按服务端能力与实际挂载角色开放，写前确认影响；冲突时重读，不自动重试覆盖。恢复从旧快照创建新版本，不改写历史。研究判断在对话中处理，不在右栏代签或重复批准，见[领域决定与恢复边界](object-topic-canvas-architecture.md#42-详情操作领域决定与恢复边界)。
- **领域交互**：编排请求走 `POST /werden/api/objects/:id/report-layout?topicId=…`，携带 `sessionId`、`expectedRevision`、`layoutHash` 和有序发现组。保存与提交建议分开显示；冲突不覆盖本地差异。`werden-decision` 仅在对应会话处理，和 `dsh-remote`、`werden-run` 分开。审批卡只有单次答复，不支持“始终允许”；请求携带待决 ID、决定、修订与摘要，不能附带新的目标或任意写入参数。
- **版本提交**：通用版本动作向同一详情路径 `POST`，发送 `action: freeze|rollback` 与 `expectedRevision`（当前 `draftRevision`，不是 `vN` 的编号），恢复时另传 `version`。恢复不能越过领域工具的保护规则去替换或删除签字、审计或锁板决定。图表继续走 `figure-studio` 专用路径而非通用写接口；右栏冻结、恢复或向已有图表套用模板时也必须带课题和修订号。

| 对象 | 可展示的内容与限制 |
| --- | --- |
| `survey` | 仅显示经审计发布的版本。鲸吞先看研究路线和空白，钓鱼先看逐问回答与有明确关系的正反证据。没有发现时先读综述，无发布版即空态。引文以该解析版与原文位置为准。 |
| `idea` | 发散和评分先看候选，质疑阶段先看争议与回应，已选定才优先展示假设及最小实验。迭代轮次不当作对象版本；缺分不补分。 |
| `experiment` | 有实际结果表或可追溯发现才优先结果，否则先看方案。计划、进行中、失败或作废记录不当作测量结果。发现组关联同版数据、图、脚本与运行；来源变化时保留原记录，无法取回就明确标注。 |
| `dataset` | 有样本先看原表和取样范围，列义和行单位只读已有登记。跨集重叠先列风险；没有扫描来源的零值不证明无泄漏。 |
| `figure` | 优先成图与图注，按需查看来源、脚本和质量问题。无成图不借用旧图；当前主挂载按真实能力进入 Tavotto。历史与共享只读，不挂载可写工作室。 |
| `manuscript` | 构思中先看叙事与选刊，有稿时只读正文，审计与返修阶段先看真实待处理事项。选段、已登记差异及批准后的处理结果不是编辑器；原文不唯一或已过期时不自动改写。 |
| `patent` / `deck` | 文件型预览。没有结构化文档时不推断权项、法律状态、幻灯片总数或导出能力。 |

上述八类与同步组件 `RESEARCH_OBJECT_KINDS` 对齐。画布契约另有文件型 `proof`，沿用原有资源路径，不作为以上任一类型读取。复验入口及证据范围见[隔离宿主冒烟手册](../agents/science-host-smoke.md)中的 `--object-detail` 场景。

### 3.6 `ResearchLibrary`（Masonry）

- 材料瀑布流：`Masonry` 按容器宽度分列，卡片按 `aspect` 自然错落；有真实图片时渲染图片，否则用令牌色矢量科研示意。
- `retrieval.degraded` 为真时在顶部显示 `reason`（演示数据：「语义检索不可用，当前是关键词结果」）。没有材料时 `Empty`。
- 论文清单带 `stage` 徽标。

### 3.7 `ResearchSkillHub`

- Skill / MCP / 连接器分组清单：启用开关、就绪状态点、色阶标识；可跳到智能体蓝图。

### 3.8 `ResearchWorkbench`

- 数据属性省略时是空列表或空字符串，不填示例课题、示例会话或示例人名。状态属性省略时组件自持（起始 `home`、`kind === "auto"` 的智能体、`studio`、`light`、`default`、详情关、宽度 400、画布 `topic`）。传入了就受控，变化只通过回调向外说。
- `sidebarHost` 与 `stageHost` 都是元素时：左栏 portal 到前者，舞台（含详情栏兄弟）portal 到后者，组件本身返回 `null`。缺一个就在原地画完整一框（画廊用这个）。
- 根上设置 `data-werden-ui`、`data-theme`、`data-density`，深色加 `dark`。浮层根是根内部的一个空 `div`，交给 `PortalContainerProvider`。
- `demo` 缺省为假。顶栏始终提供「返回 DSH 会话」，不显示演示数据标记。
- 舞台容器用 `@container/stage` + `container-type: size`；宽度低于 768px 时收起左栏，顶栏放出「打开导航」，导航层画在工作台内部，不用 `Sheet`。
- `data-slot="research-workbench"`。

---

## 4. 宿主桥接挂载契约（`packages/client/ui-kit/src/client/research-surface.tsx`）

```ts
export interface MountResearchSurfaceOptions {
  sidebar: HTMLElement
  stage: HTMLElement
  colorMode: 'light' | 'dark'
  collapsed?: boolean
  onToggleSidebar?: () => void
  onExit: () => void
  data?: ResearchSurfaceData
}

export interface MountedResearchSurface {
  unmount(): void
  setColorMode(mode: 'light' | 'dark'): void
  setCollapsed(collapsed: boolean): void
}
```

- **双 Portal**：两个宿主容器就绪后开一个 React 19 渲染根，以 `sidebarMode="host"` 挂 `ResearchWorkbench`；容器消失即 `unmount`，重挂对新容器重新开根。
- **宿主输入**：`collapsed` 来自宿主 sidebar 槽位属性；`onToggleSidebar` 由桥接件转发到 `ctx.layout.toggleSidebar()`（宿主契约 H02）；`onExit` 回到宿主面板；`colorMode` 跟随 `ctx.theme` 的 `theme/change`。
- **数据缝** `ResearchSurfaceData`：`userName`、`userRole`、`agents`、`topics`、`edges`、`graphNodes`、`quickActions`、`inspirations`、`materials`、`papers`、`retrieval`、`modules`、`skillItems`、`checks`、`dossierHeadline`、`dossierInterests`。对象缺省时对应区块为空。「返回 DSH」在左栏 user-menu，顶栏也有返回。
- **当前接线现状**：点击进入后立刻挂上科研面板，并在后台读取同源 `/werden/api/snapshot`（`packages/core/bridge`，只放行宿主 owner），把课题、画布节点与连线、会话绑定和启用中的 Preset 映射成 `topics` / `graphNodes` / `edges` / `agents`。`werden-bridge` 行未启用、请求被拒、超时（10s）或快照里没有课题时，工作台保持空壳，不填示例内容。画布按对象类型映射，旧的 `literature` 与 `presentation` 名称分别兼容为 `survey` 与 `deck`；不从素材推断对象。快照在进入后填充，并跟随事件流刷新。
- 本包内 `createSurfaceHost`（`packages/client/workbench/src/client/surface-host.ts`）实现「两个容器 → 一个根」的生命周期，并用测试覆盖挂载、折叠转发、卸载无残留与重挂。

---

## 5. 嵌入安全

工作台及其子组件禁止：

- 写 `document.documentElement`、`document.body` 的属性、class、内联样式。
- 写 `document.cookie`、`localStorage`、`sessionStorage`。
- 在 `window` 上注册快捷键。
- 调用 `useThemeConfig`。
- 使用会给 `body` 加 `data-scroll-locked` 的 `Sheet` 或 `Dialog`。窄导航与设置弹窗都用工作台自己的定位层。

主题类名只出现在带 `data-werden-ui` 的根上。浮层挂到 `PortalContainerProvider` 的容器（`data-werden-portal`），不挂 `document.body`。

---

## 6. 空数据

省略的列表、人名和档案句都是空的。检索缺省为关键词模式并标明「检索尚未就绪」。未接通的能力写明尚未接通，不用示例课题、示例会话或示例问答填充。布局测试用的问题图画在 `packages/client/ui-kit/tests/fixtures/`，不进入客户端包。

---

## 7. 准入

在 Agent-UI 的 `registry-web` 目录：

1. `pnpm typecheck`。
2. `pnpm registry:build`（产物入库，禁止手改 `public/r/*.json`）。
3. `pnpm lint`，警告数不超过现有上限。

回到本仓：`pnpm run ui:sync -- --item block-research-workbench` 后跑 `pnpm run gate`；同步文件在 `noUncheckedIndexedAccess` / `exactOptionalPropertyTypes` 下必须 0 报错。若同步文件因更严选项报错，先回 Agent-UI 修正并重新锁定提交，不手改同步文件。

## 从课题开始、补挂与核对

左栏六个一级入口上方放「当前课题」下拉框（折叠为图标），支持搜索、同名辨识、新建和返回全部课题。它只选择工作范围，不是一级入口。输入框旁不提供切换动作。画布默认当前课题，另可打开跨课题总览。

真实入口的 `initialView: 'topics'` 不恢复到猜测的第一条聊天。整页课题和会话页的顶栏只保留「返回 DSH 会话」；环境引导与 DSH 模型选择（只列 DSH 当前可用模型；未配置时引导至 DSH 设置页）从全部课题的空态和首次使用提示进入，存储位置在工作台设置中查看。点课题卡片直接进入该课题科研主界面，不经过管理页，不隐式创建会话；仅当首次进入「对话」首页、真实快照已就绪且当前课题已有小准（`werden-supervisor`）会话时，自动进入小准对话流（优先该课题中运行中的会话，否则最近活动的一条；当前课题没有小准会话时不跳到其他课题）。每个工作台挂载周期只自动进入一次：之后用户主动点「对话」或从对话流返回首页不再强制跳转；刷新或重新打开工作台按首次进入处理。重新进入同一课题时保留已打开的对话和输入草稿；换课题则清除旧会话状态，回到所选课题的科研首页。卡片右侧「管理」独立打开课题会话列表、问题卡与来源管理；左栏智能体下方的会话库默认只显示当前课题只读关联。跨客户端选择器不调用旧的续接接口。仅挂钩时不发模型请求；只有明确「整理」才授权本次不可变范围、默认模型与受限任务。关闭窗口可稍后继续，明确停止及撤权会终止读取。确认卡片前不创建正式问题、不自动派活。资料与模型条件缺失时仍能建空课题或手工填写。

`storageRoot` 是显示标签，不能当成真实磁盘路径。位置分工和双根处理见[科研目录](science-storage-layout.md)。仅普通会话切换使用「会话历史」；原文检索与模型使用范围绑定到课题及导入批次。正式卡片采用已存在的科学问题节点，研究目标、研究对象独立于 why/how。来源回指不是学术引文，不能代替文献锚点。
