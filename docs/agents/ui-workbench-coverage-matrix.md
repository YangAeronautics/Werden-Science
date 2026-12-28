# UI 工作台设计覆盖与验收矩阵

> 范围：`docs/architecture/ui-framework-and-slots.md` 与 `docs/architecture/research-workbench-contract.md` 的要求。本文是审计清单，不替代 `pnpm run gate`、真实 DSH 宿主冒烟或人工视觉验收。状态按当前工作树可见证据填写；未执行项不得视为通过。
>
> 状态：`PASS` = 有源码与可复核测试/收据；`PARTIAL` = 有实现但证据不完整；`NOT_RUN` = 尚未执行；`EXTERNAL_REQUIRED` = 需要真实宿主、桌面环境、浏览器或外部凭据。

## 1. DSH 桥接、生命周期与安全

| ID | 要求（设计文档） | 源码路径 | 测试/收据 | 截图 | 状态 | 缺口/后续动作 |
|---|---|---|---|---|---|---|
| BR-01 | `packages/client/*` 输出 `window.__ModuleLoader__.load` 客户端闭包 | `packages/client/*/package.json`; `scripts/build-client-bundles.mjs` | `pnpm run gate -- --only pipeline` | — | NOT_RUN | 需构建产物与纯 Node/沙箱入口收据 |
| BR-02 | ui-kit 内置 React 19；workbench 桥接只用宿主 React；双 portal 共用状态 | `packages/client/ui-kit/src/client/registry/blocks/agent-ui/research-workbench/research-workbench.tsx`; `packages/client/workbench/src/client/surface-host.ts` | `packages/client/workbench/tests/surface-host.spec.ts`（需确认）；pipeline | — | PARTIAL | 需确认依赖外部化及双宿主基线 |
| BR-03 | dsh 态仅 `sidebar.footer.action`；science 态遮蔽 sidebar、注册/选择 main；面板切换自动退出 | `packages/client/workbench/src/client/*controller*`; `packages/bundle/science/cordis.patch.yml` | `scripts/smoke-science-host.mjs` `ui-enter-exit` | 入口/进入/退出 | EXTERNAL_REQUIRED | 真实 rc.5 UI 冒烟；alpha.3 当前兼容性记录为失败 |
| BR-04 | 两个宿主容器就绪后单一 React 根；卸载立即 unmount；重挂新根 | `packages/client/workbench/src/client/surface-host.ts` | `surface-host.spec.ts` | — | PARTIAL | 需执行测试并核对 `fiber.dispose()` 无残留 |
| BR-05 | snapshot 数据缝；失败/未启用/超时/无课题保持空壳，不填示例 | `packages/client/workbench/src/client/*`; `packages/core/bridge/src/*` | backend smoke / bridge tests | 空壳、降级 | NOT_RUN | 需收据覆盖 401/timeout/no-topic |
| BR-06 | 退出顺序 selectPanel→unmount→style 移除→main dispose→sidebar dispose，并回滚 | `packages/client/workbench/src/client/*controller*` | host smoke + lifecycle tests | 退出后 DOM | EXTERNAL_REQUIRED | 真宿主收据要求 `remainingRootsStylesAndSlots=0` |
| BR-07 | 进入/退出插入与删除 `style[data-werden-style]` | `packages/client/workbench/src/client/*`; `packages/client/ui-kit/src/client/*` | smoke + static style gate | 进入/退出 | NOT_RUN | 运行 `pnpm run gate -- --only cordis` 与 UI smoke |
| BR-08 | 主题跟随 `ctx.theme`；仅 colorScheme；frame token disposer 完整恢复 | `packages/client/workbench/src/client/*controller*`; `research-workbench.tsx` | controller tests / host smoke | light/dark | NOT_RUN | 需宿主 theme/change 收据 |
| BR-09 | 不写 html/body、cookie、全局快捷键、document.title；不覆盖 profile 行 | `research-workbench.tsx`; `research-settings.tsx`; bridge | cordis static checks; browser smoke | — | PARTIAL | 静态门禁未运行；真实宿主需检查 DOM 差异 |
| BR-10 | 宿主 sidebar 宽度由宿主决定；collapsed/toggle 转发；窄屏 drawer 不改 body | `surface-host.ts`; `research-workbench.tsx` | surface-host tests | 折叠、窄屏 | PARTIAL | 测试与真宿主截图待执行 |

## 2. 布局与导航

| ID | 要求 | 源码路径 | 测试/收据 | 截图 | 状态 | 缺口/后续动作 |
|---|---|---|---|---|---|---|
| LY-01 | L 形外框、sidebar/stage/详情平级兄弟 | `research-workbench.tsx`; `research-topbar.tsx`; `research-sidebar.tsx`; `research-detail.tsx` | UI tests | 首页/详情并排 | NOT_RUN | 需视觉收据 |
| LY-02 | 4 个全局入口 + 单行 user-menu；无第五入口 | `research-sidebar.tsx` | component tests | 入口/折叠 | NOT_RUN | 需断言入口数量与菜单动作 |
| LY-03 | 当前课题选择器在入口上方；搜索/切换/新建/全部课题 | `research-sidebar.tsx`; `research-types.ts` | UI tests | 课题索引 | NOT_RUN | 需课题导入场景截图 |
| LY-04 | 顶栏 48px、视图药丸、演示标记/返回 DSH、详情展开 | `research-topbar.tsx` | UI tests | 顶栏 | NOT_RUN | 需宿主视觉验证 |
| LY-05 | Preset 条默认小准 Auto，主屏显示，会话历史/新会话 | `research-agent-row.tsx`; `research-workbench.tsx` | UI tests | agent row | NOT_RUN | 需真实数据与空数据分别断言 |
| LY-06 | 窄屏 <768 收起左栏，内部导航层，不用 Sheet/body lock | `research-workbench.tsx`; `research-sidebar.tsx` | static + responsive tests | 375px/560px | NOT_RUN | 需 object-detail-visual 或等价收据 |
| LY-07 | 首页问候、输入舱、起步胶囊、历史、灵感走廊 | `research-home.tsx`; workbench integration | UI tests | 首页/走廊 | NOT_RUN | 需截图及草稿不发送断言 |
| LY-08 | 对话演示消息、可点击文献/文件、产物卡、流式→落定、诚实提示 | workbench integration; `research-dock.tsx` | UI tests | 对话 | NOT_RUN | 需消息状态与链接打开详情断言 |
| LY-09 | 画布节点/边、关系中文名、平移缩放、topic/global、空态进对话 | `research-canvas-view.tsx`; `graph-canvas.tsx` | UI tests | 画布空态/有内容 | NOT_RUN | 需图交互收据 |
| LY-10 | 素材瀑布流、论文 stage、检索 degraded reason、空态 | `research-library.tsx`; `masonry.tsx` | UI tests | 素材走廊 | NOT_RUN | 需降级与无材料两态 |
| LY-11 | 智能体模块装配图与演示编辑区 | `research-capabilities.tsx` | UI tests | 能力图 | NOT_RUN | 需“尚未写回预设”断言 |
| LY-12 | Skill/MCP/connector 分组、开关、ready 状态、跳能力图 | `research-skill-hub.tsx` | UI tests | 能力库 | NOT_RUN | 需禁用子组件降级 |
| LY-13 | 设置域内模态（profile/appearance/workflow/models/engines/storage），Esc/backdrop，皮肤/明暗/密度 | `research-settings.tsx`; `settings-primitives.tsx` | UI tests + static body safety | 设置 | NOT_RUN | 需确认 no body lock 与受控回调 |
| LY-14 | 引导清单准确标记 ready/missing/failed；不把缺失显示完成 | `research-onboarding.tsx` | UI tests | 引导 | NOT_RUN | 需三态截图/断言 |
| LY-15 | 画布/详情全宽沉浸坞；约 1/3 高流；主/迷你输入共用路径 | `research-dock.tsx`; `research-mini-composer.tsx`; workbench | UI tests | 全宽详情+坞 | NOT_RUN | 需重复坞、发送路径及返回对话断言 |

## 3. 详情、对象与数据安全

| ID | 要求 | 源码路径 | 测试/收据 | 截图 | 状态 | 缺口/后续动作 |
|---|---|---|---|---|---|---|
| DT-01 | 详情页签切换/关闭/整栏关闭/`+` 开始引导；无页签 Empty | `research-detail.tsx`; workbench `openTab/closeTabs` | UI tests | 空态/并排 | NOT_RUN | 需键盘与点击收据 |
| DT-02 | side/full、可拖宽、上下限、方向键、全宽底部 inset | `research-detail.tsx` | object-detail-visual | 并排/全宽 | EXTERNAL_REQUIRED | 需真实浏览器 visual targets |
| DT-03 | 同 `(kind,address)` 单页签、版本非身份；ghost/file/builtin 分支 | workbench `sameContent/openTab`; `research-detail.tsx` | object-detail browser | 多入口聚焦 | EXTERNAL_REQUIRED | 需 object-detail 场景 |
| DT-04 | owner Bridge 详情 API、topic/kind/activity/role 校验；共享只读与幽灵独立预览 | `packages/core/bridge/src/*`; workbench | object-detail browser | 共享/幽灵 | EXTERNAL_REQUIRED | 需真实 owner cookie/权限收据 |
| DT-05 | 版本来源区分；vN 从快照读；不可读/无权限/未生成分状态 | workbench detail callbacks; bridge | object-detail browser | 版本菜单 | EXTERNAL_REQUIRED | 需 v2→v1→默认→v1 收据 |
| DT-06 | 附件上限 8/4MiB；snapshotKey/fileId 重核对；Office 无 PDF 不预览 | detail/bridge file handlers | object-detail browser | 文件阅读 | EXTERNAL_REQUIRED | 需多文件与变更重读场景 |
| DT-07 | 领域对象首屏规则（survey/idea/experiment/dataset/figure/manuscript/patent/deck） | research-detail + domain renderers | object-detail-content | 对象详情 | EXTERNAL_REQUIRED | 需合成内容场景；真实模型 EXTERNAL_REQUIRED |
| DT-08 | layout/版本动作带 revision、冲突不覆盖；freeze/rollback 保护；图表专用路径 | bridge APIs; detail callbacks | object-detail content | 动作/冲突 | EXTERNAL_REQUIRED | 需宿主服务与写权限；未验证动作 |
| DT-09 | SourceAnchor 不可变解析版本、precision/quote；出处审计 | `research-types.ts`; literature/core packages | backend smoke | 引文/锚点 | PARTIAL | 有 backend 证据但本次未重跑；UI 回读待执行 |
| DT-10 | 普通文件/ghost/未接管资源保留默认阅读器 | research-detail; workbench | object-detail browser | 默认路径 | NOT_RUN | 需覆盖无接管分支 |

## 4. 样式沙箱、数据模型与贡献点

| ID | 要求 | 源码路径 | 测试/收据 | 截图 | 状态 | 缺口/后续动作 |
|---|---|---|---|---|---|---|
| SF-01 | 根 `data-werden-ui/data-theme/data-density/dark`；浮层根 `data-werden-portal` | `research-workbench.tsx`; `portal-container.tsx` | cordis static + UI tests | DOM snapshot | NOT_RUN | 需确认两根与 portal 清理 |
| SF-02 | 所有样式 scoped；无裸 `:root/html/body/*`；无 #hex/rgb/rgba/fixed palette；keyframes `werden-` | `packages/client/*` CSS/compiled | `pnpm run gate -- --only cordis` | — | NOT_RUN | 运行静态门禁并保存 JSON |
| SF-03 | OKLCH studio/caffeine/mono 令牌由 ui:sync 生成，不手改 | `packages/client/ui-kit/src/client/registry/styles/*`; `ui-sync.lock.json` | `pnpm run ui:sync -- --check --themes`; gate | 皮肤三态 | NOT_RUN | 需同步哈希与三皮肤视觉证据 |
| SF-04 | preflight/utility/keyframes 作用域化、图层顺序正确、reduced-motion | generated styles; workbench | style gate + responsive tests | 深色/动效 | NOT_RUN | 需编译 CSS 审计 |
| SF-05 | React 19 roots 与 host React 外部化边界 | ui-kit/workbench package manifests | manifests + pipeline | — | NOT_RUN | 需构建并查 bundle |
| SF-06 | 数据属性省略为空；无示例课题/会话/人名；demo 显式才显示演示标记 | research-types.ts; research-workbench.tsx | empty-data component tests | 空数据 | PARTIAL | 需运行测试并核对界面文案 |
| SF-07 | `ResearchSurfaceData` 数据缝映射 topics/graph/edges/agents 等 | `research-types.ts`; `surface-host.ts`; bridge | bridge/backend tests | 真实/空壳 | NOT_RUN | 需 snapshot 收据 |
| SF-08 | 贡献点仅 `ctx.werdenUi`；预期 home.quick-action 等，不复活 12 SeatId | `research-types.ts`; bundle/core contribution code | static search + tests | — | NOT_RUN | 需静态搜索旧 SeatId 与注册表边界 |

## 5. 宿主与发布验收

| ID | 要求 | 源码/脚本 | 测试/收据 | 状态 | 缺口/后续动作 |
|---|---|---|---|---|---|
| AC-01 | `pnpm run gate` 六道门禁全绿（含 typecheck/vitest/tsdown/真实产物冒烟/零漂移） | `scripts/dsh-gate.mjs` | `pnpm run gate` / `pnpm exec vitest run` attempts | NOT_RUN | Multiple verification agents report commands hanging >30s with empty logs/no exit code; retry on healthy runner and preserve JSON report; must run on clean committed tree |
| AC-02 | rc.5 真宿主 dsh→science→dsh，退出无残留；入口/首页/对话/画布/详情/素材/能力/设置/引导/折叠/窄屏/深色截图 | `scripts/smoke-science-host.mjs`; `docs/agents/science-host-smoke.md` | `pnpm run smoke:science-host` | EXTERNAL_REQUIRED | 独立 npm rc.5、Chromium、可见许可流程；截图需真实宿主 |
| AC-03 | alpha.3 基线记录兼容性 | `science-host-smoke.md` | backend smoke | EXTERNAL_REQUIRED | 文档记录当前 peer 不兼容，UI/业务未验证 |
| AC-04 | 桌面真机与模型密钥路径 | smoke scripts | desktop/model receipts | EXTERNAL_REQUIRED | 不得以脚本模型替代真实模型；密钥不得入报告 |
| AC-05 | 宿主替身/jsdom 截图仅低证据层，不可当兼容性证据 | acceptance standards | evidence review | PASS | 规则已写入文档；实际宿主证据仍缺 |

## 6. 当前缺口摘要

- **最高优先级**：在可用 runner 上运行 `pnpm run gate`，保存 `--json` 收据；当前多次 `pnpm exec vitest run`、typecheck/static/full gate 尝试均因环境/服务器命令挂起（>30s、空日志、无退出码），故仍为 `NOT_RUN`。补齐 `surface-host` 与工作台组件测试，尤其是卸载无残留、窄屏、设置无 body lock、空数据/降级态。
- **真实宿主**：按 `docs/agents/science-host-smoke.md` 在隔离 rc.5 profile 执行 UI smoke；入口许可阻塞时记录 `BLOCKED/NOT_RUN`，不得报 PASS。
- **视觉截图**：至少覆盖入口、首页、对话、画布空/有内容、详情 side/full+dock、素材、能力图、设置、引导、折叠、窄屏、深色；每张图关联命令、时间戳与证据层。
- **对象详情**：`--object-detail`、`--object-detail-visual`、`--object-detail-content` 分开执行；真实外部模型、MinerU、桌面环境按 `EXTERNAL_REQUIRED`。
- **同步红线**：任何产品源码行为变更须在同一 commit 携带 `tests/*.spec.ts`；同步 Agent-UI 文件不得手改。
