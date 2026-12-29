# werden-science/theme

Werden Science 社区 Flarum 2.1 主题扩展「期刊目次」+ 默认头像 + OIDC 邮箱冲突守卫 + 仅 OIDC 建号闸门 + **愿望清单 / 开发进度（v1.3.0）** + **AI 自动审查（v1.4.0）** + **后台「每日汇总」（v1.5.0）**。

## v1.6.0（W765，2026-12-29）：开发进度面板视觉层级重设计（大类 > 子项标题 > 备注/状态）

**背景**：用户反馈线上（深色模式）首页「开发进度」面板层级不清晰——大类节点与子项都是 13.5px/600 粗体，每条子项后跟同样的「● 计划开发」满色胶囊（长标题换行时胶囊被挤到下一行孤立成行），大类行同时出现分组计数「计划开发 4」与右侧「4 项」重复，备注与正文区分弱。本次只改 `js/wishes-progress.js` 的进度条目 HTML 结构与 `assets/wishes-progress.css` 的进度面板样式（含后台进度编辑行的小幅层级对齐），**保持暖纸/墨色/暗色令牌与既有风格，不新增配色体系**；**无迁移、无后端/接口/权限/数据变化**；W739 叶子计数口径（大类不计入 total/counts/pct/多色条/图例/分组计数）保持不变。

- **视觉层级（浅色与深色同一套令牌）**：
  - **大类（容器）节点**：浅底容器条（`--ws-paper-2` + 1px `--ws-line` 边框 + 10px 圆角，浅色 `#f7f4ec` / 深色 `#221f1b`，与面板底形成温和区分），标题用主题宋体 `--ws-serif` 15px/700 `--ws-ink`；「大类」徽章降级为描边安静小字（10px/500、letter-spacing .08em、`--ws-muted` 文字 + `--ws-line-strong` 描边、透明底），不再用强调色胶囊；**不再显示与分组标题重复的状态胶囊**；右侧「4 项」改为无边框/无底的元信息「**4 个子项**」（11px/500 `--ws-muted`），与分组标题的叶子计数「计划开发 4」语义区分、不再重复冲突。
  - **子项行**：13px/500 `--ws-ink-soft`（浅色 `#3a4556` / 深色 `#c4bcad`，比大类小 2px、轻两档、颜色退一级），缩进 + 分支线保留（线高与行高对齐、行间 gap 2px、连接线连续）；**状态标签移到右侧独立列 `.wp-item-side`**（`margin-left:auto; flex:none; align-items:flex-start`），长标题在左列自由换行、标签始终与标题首行同行靠右，不再被挤到下一行；标签改为轻量「圆点 + 灰字」（10.5px/500 `--ws-muted`、透明底无胶囊；圆点按状态着色 done 绿 / in_progress 蓝 / planned 琥珀 / unscheduled 灰），不再整行满色胶囊。
  - **顶级叶子条目**（无子项、也不属于大类，如「其他待开发问题…」「客户端右侧栏…」）：13.5px/600 `--ws-ink`，保留状态圆点，权重介于大类与子项之间。
  - **备注/说明**：`.wp-item-note` 11.5px/400 `--ws-muted`，行高 1.55，与正文用字号/字重/颜色三重区分，长备注自然换行。
  - **分组标题**保持不变（图标 + 组名 + 计数徽章 + 细线 + 折叠箭头），计数仍为叶子口径。
  - **后台 `/admin/werden` 进度页**：核对为独立的编辑表单（输入框 + `.wp-admin-row`），不复用前台只读面板组件；无同类「状态胶囊/多项计数」问题。顺手对齐层级：大类行标题 14px/700、子项行 `.wp-admin-row--child` 标题 13px/500 `--ws-ink-soft`、子项左边线改用 `--ws-line-strong`；未改后台任何交互/字段/接口。
- **JS 改动**（`js/wishes-progress.js` `renderProgressBody`）：新增 `.wp-item-line`（标题 + `来自愿望` 徽章同一行）与 `.wp-item-side`（子项状态标签独立列）；大类行移除 `statusChip(p.status)`、右侧 `.wp-tree-count` 文案改为 `${children.length} 个子项`；子项行把 `statusChip(child.status)` 从文本流移到 `.wp-item-side`；`leafRowHtml`/`childRowHtml`/`rootRowHtml` 的 `data-progress-*` 钩子全部保留（折叠/展开、愿望跳转、叶子计数回归不受影响）。
- **CSS 改动**（`assets/wishes-progress.css`）：重写「进度条目 / 树状父子条目 / 状态标签」相关规则；不改令牌定义、不动 `~"min(...)"`（仍 5 处）、不新增裸 `min()/max()/clamp()`；不改论坛其它区域与 `/admin/werden` 其它标签。
- **验证（本机运行）**：
  - 前端无头 Chrome `verify-wishes-frontend.mjs` 新增 W765 5 项断言：浅色层级（大类 15px/700 `--ws-ink`、容器浅底+边框、无重复状态胶囊、大类徽章 10px/500 透明底描边、右侧「4 个子项」11px/500 无边框无底；子项 13px/500 `--ws-ink-soft`；顶级叶子 13.5px/600；备注 11.5px/400 `--ws-muted`）、长标题（≥2 行）状态标签与首行同行且不落到标题下方、右侧不越出面板、状态标签在 `.wp-item-side` 内且透明底圆点按状态着色；深色模式颜色/对比度（大类标题 `rgb(236,230,218)`、子项 `rgb(196,188,173)`、备注 `rgb(163,155,140)`；对比度：大类 ≥10:1、子项 ≥7:1、状态/备注 ≥4.5:1）；手机 390px 底部抽屉无横向溢出、标签在右列且不孤立换行；截图 `screenshots-live/live-17-progress-hierarchy-light.png`、`live-18-progress-hierarchy-dark.png`、`live-19-progress-hierarchy-mobile.png`。
  - 改前/改后对比截图 + 样式探针：`deliverables/forum-wishes-progress-20261228/w765/`（`before-progress-{light,dark}-{desktop,mobile}.png`、`after-progress-{light,dark}-{desktop,mobile}.png`、`before-probe.json`、`after-probe.json`，同一套生产数据模拟 1 大类 + 4 子项 + 2 未排期叶子）。
  - 回归：W739 叶子计数（0/5 → 0/6、计划开发 4、还没排期 2/1、多色条/图例/aria/孤儿节点）全部通过（既有 mock 汇总 `1/7`、planned 4；W739 合成场景大类右侧断言更新为「4 个子项」）；`verify-wishes.php` 179 PASS、`verify-daily-summary.php` 120 PASS、`verify-logo-assets.php`（版本 1.6.0）、`verify-username-cjk.php`、OIDC 守卫/注册闸门、包内默认头像均通过。
- **部署（Server/本单已按授权流程上线）**：`composer require werden-science/theme:1.6.0` → `php flarum cache:clear` → `php flarum assets:publish`（无迁移、无数据变更）。线上复核：编译后 `forum.css` 含新规则、`forum.js` 含新结构；真实生产浅/深色 + 手机截图核对层级与计数；回滚：重装 `1.5.2` 包 → `cache:clear` → `assets:publish`。

## v1.5.2（W741，2026-12-28）：同步官方新 LOGO（蓝色渐变图形标 + 单行「Werden Science」横版 Lockup）

**背景**：用户更新官方 LOGO 为新蓝色渐变图形标 + 单行「Werden Science」横版 lockup（2603×538）。本次把两份新 PNG 纳入主题扩展并随 **v1.5.2** 发布；v1.5.2 基于最新 main（已含 W736 v1.4.2 中文用户名、W738 v1.5.0 每日汇总、W739 v1.5.1 叶子计数修复），**无迁移、无后端/接口/权限/数据改动**。

- **新增跟踪资产（原先扩展源码未跟踪 logo，旧 logo 仅来自 v1.2.8 基座包）**：
  - `assets/logo-light.png` — **207,602 B**，**SHA-256 `3a5ed59d63dc58cc4df74b51f65f4c061c6b7dbed9fa783c43e56234122acc85`**，2603×538（浅色页头用：蓝色图形标 + 蓝→青渐变字标）。
  - `assets/logo-dark.png` — **190,488 B**，**SHA-256 `49ea16fe0e5992e4da77974a9c3f5eba2e21023e21d11c376c6ff7df3bb37a7b`**，2603×538（深色页头用：图形标 + 浅蓝白字标）。
  - 两份与主仓 `docs/assets/brand/lockup/werden-science-lockup-{light,dark}-theme.png` 逐字节一致（构建脚本断言）；`extend.php` 仍为 `Extend\Theme()->logo(__DIR__.'/assets/logo-light.png')->logoDarkMode(__DIR__.'/assets/logo-dark.png')`；Flarum 按 `[data-theme^=dark]` 自动切换浅/深 Logo，深色高对比沿用深色版，浅色高对比沿用浅色版。
  - 旧基座包 Logo（1774×201，`logo-light.png` `aaec9a48…` / `logo-dark.png` `137a8a72…`）仅存在于 v1.2.8 构建基座；构建时被扩展目录中的新 Logo 覆盖，不再进入 1.5.2 包。
- **页头显示尺寸（`Header-logo`）**：新 Lockup 宽高比 4.84（旧 8.83）。沿用旧的 24px 高时仅 116×24px，字标约 10px 高、在 52px 页头内偏小难读；对比 24 / 32 / 36px 预览截图后取 **32px 高（约 155×32px，垂直居中 y=10，仍在 52px 页头内、与 36px 搜索框协调）**：
  - `forum-theme/theme/forum.css`（预览/设计源）：`.Header-logo { height: 32px; width: auto; max-height: none; }`。
  - `forum-theme/extension/assets/wishes-progress.css`（随扩展发布的论坛样式，追加节选）：`.Header-title .Header-logo { height: 32px; width: auto; max-height: none; }`（更高特异性覆盖基座 `assets/forum.css` 的 `.Header-logo{height:24px}`；**基座 `assets/forum.css` 保持逐字节不变**；未使用裸 `min()/max()/clamp()`，原 5 处 `~"min(` 不变）。
  - 手机端同样 32px（宽约 155px，小于旧 logo 的 212px 宽，不增加占位；预览页移动端页头为抽屉式，Logo 位于抽屉 `.Header-title` 内，270px 抽屉宽度可容纳）。
- **其它 LOGO 位置核对**：
  - `forum-theme/theme/assets/logo-{light,dark}.png`（`forum-theme/preview/pages/*.html` 本地预览页 header 引用）**一并更新为新 Logo**（与扩展资产同哈希），预览页 header 直接呈现新 Logo。
  - `/admin/werden` 自绘管理页无 Logo（仅文字标题「Werden 管理」）；Flarum 原生 `/admin` 的 `AdminHeader` 只渲染图标+标题（不读取论坛 Logo），故无后台 Logo 需同步。
  - **favicon**：本主题扩展与 v1.2.8 基座包均不含 favicon 资产（仓库内无 favicon 文件）；Flarum 的 favicon 是后台设置（`favicon_url`，通常单独上传），且本次品牌素材只有横版 Lockup（2603×538），未擅自裁切/生成方形图标；如需更换 favicon 建议另出方形品牌图标再由管理员在后台设置。
  - 历史快照 `forum-theme/live/**`、`forum-theme/preview/screenshots/**` 未改动（旧截图仅作历史记录）。
- **验证（本机运行）**：
  - `tests/verify-logo-assets.php`（新增，源码 20 PASS；包内 19 PASS + 1 项 theme/forum.css SKIP）：两份 Logo 的 PNG 签名/尺寸 2603×538/字节数/SHA-256、light≠dark、`extend.php` 仅引用这两个 logo 路径、`theme/forum.css` 与扩展 CSS 的 32px 规则、32px→155px 宽且在 52px 页头内、LESS 安全（5 处 `~"min(`、无裸 min/max/clamp）、`composer.json` 1.5.2、README 记录哈希与规则、扩展不含 favicon/admin logo 资产。
  - 预览页无头 Chrome 核验（`w741-logo-preview/w741-probe.json` + 截图 `w741-header-{light,dark}-desktop.png`、`w741-home-{light,dark}-desktop.png`、`w741-header-{light,dark}-mobile.png`）：1440×900 下 header 52px 高、Logo 155×32 @ (168,10)、浅色激活 `logo-light.png`（natural 2603×538）/深色激活 `logo-dark.png`、另一版本隐藏、无横向溢出；24 / 32 / 36px 对比截图确认 32px 最平衡。
  - 回归：`verify-wishes.php` **179 PASS**、`verify-daily-summary.php` **120 PASS**、`verify-username-cjk.php`、OIDC 邮箱守卫/注册闸门、包内默认头像均通过；前端无头 Chrome harness `verify-wishes-frontend.mjs` **71/71 PASS**（`js/forum.js` 与 v1.5.1 逐字节相同：68,080 B，SHA-256 `5287fc56df5823d7a5db344b0ad9043a03676ff8d0175349668856209fb95802`）。
  - 构建包内 `assets/logo-light.png` / `assets/logo-dark.png` SHA-256 与上方新 PNG 完全一致；`assets/forum.css` 保持 v1.2.8 逐字节不变。
- **部署（Server）**：上传 `werden-science-theme-1.5.2.zip` 核对 SHA → `composer require werden-science/theme:1.5.2` →（若线上仍为 v1.4.1，需按 v1.5.0 记录执行 1 个 `forum_wishes.source_url` 迁移；若已部署 1.5.0/1.5.1 则无需迁移）→ `php flarum cache:clear` → **`php flarum assets:publish`（必须）**：Flarum 会重新发布主题 Logo 资源（logoUrl 指向新指纹文件，预期从旧 `theme-logo-image-76c926cc.webp` 变为新的 `theme-logo-image-<新hash>.webp`）。验收：`/api` 的 `logoUrl`/`logoDarkModeUrl` 变化；直接请求新 logo 资源（或截图核对）为 2603×538 新图；线上首页浅色/深色 header Logo 显示为 155×32、图形标+单行字标清晰、无遮挡/溢出；`/admin`、`/admin/werden` 正常；强制刷新/清 CDN 后生效。回滚：重装旧主题包 → `cache:clear` → `assets:publish`（Logo 资源随旧包重新发布）。
- **残留风险**：① 新 Logo 为横版 2603×538，页头高度从 24→32px 会使页头品牌区比旧版略高（仍居中于 52px 页头）；如希望更小/更大可改 `.Header-title .Header-logo` 高度一个值重出；② 深色字标（`logo-dark.png`）为浅蓝白渐变，浅色主题不会显示它（仅 `[data-theme^=dark]` 才显示）；③ 线上 Flarum 将 Logo 转成 `theme-logo-image-<hash>.webp` 缓存于 `assets` 目录，部署必须执行 `assets:publish` 才会更新，且浏览器/CDN 可能缓存旧图；④ favicon 未随本包更新（见上）；⑤ 未做真实线上部署（交 Server）。

## v1.5.1（W739，2026-12-28）：开发进度面板计数只统计叶子条目（大类父节点不再多算 1 项）

**根因**：`js/wishes-progress.js` 的 `renderProgressBody()` 用 `state.progress.length` 与 `state.progress.filter(p => p.status === g.status).length` 统计 `total` / `counts`——带子项的父级「大类」节点（例如「UI美化（第一批）」+ 4 个子项，全为 `planned`）被当成 1 项计入「计划开发」与总数，导致线上「计划开发」显示 5（实际 4）、顶部汇总「共 8 项」而叶子实际 7 项。`pct`、subtitle、`done/total`、多色进度条（flex / `data-count` / `title`）、图例、`aria-label`、分组标题计数 `data-wp-progress-group-count` 均由这两个数派生，一并受影响。

**修复（最小改动，`js/wishes-progress.js` 渲染分组逻辑不变）**：
- 新增 `isProgressLeaf(p)` / `leafProgress()`：**叶子 = 没有任何节点以 `parent_id` 指向它**；带子项的大类节点只是分组容器，不计入 `total`、`counts`、`pct`、subtitle、`done/total`、多色条分段（`flex`、`data-count`、`title`）、图例、`aria-label`、分组标题计数。无子项节点按叶子计。
- 大类行右侧「N 项」仍显示 `children.length`（子项数），大类行/子项行仍按现有分组渲染（`topProgress()` 按状态分组、`rootRowHtml` 绘制大类与子项），折叠/展开/来自愿望按钮等不变。
- **孤儿节点安全**：`hasValidParent(p)` 要求 `parent_id` 指向存在的节点且不是自身；`parent_id` 指向不存在节点（或自身）的孤儿节点按顶层节点处理（进入 `topProgress()`，渲染在对应状态分组中），无子项时按叶子计数；`progressChildren()` 排除自引用。不会崩溃，也不会因父项缺失而从面板消失。
- **管理后台核对**：`/admin/werden` 的「开发进度条目」tab 角标是 `state.progress.length`（树编辑器中全部行数：大类 + 子项），该页没有按状态的分组计数/百分比/进度条/图例汇总，属于编辑器条目数而非进度统计口径；本次未改动，无同类多算问题。
- **版本说明**：W736（v1.4.2）与 W738（v1.5.0）均已合并 main；本修复基于最新 main（v1.5.0）出 **v1.5.1**（`composer.json` 1.5.0 → 1.5.1），不复用已被 W736 占用的 1.4.2 版本号/包名；本包包含 v1.4.2 中文用户名、v1.5.0 每日汇总、v1.4.0 AI 审查、v1.4.1 仅首页显示等全部既有内容。**无迁移、无后端/接口/权限/数据变化**；`js/wishes-admin-page.js`、CSS、PHP 与 v1.5.0 逐字节相同（仅 `composer.json`/`README.md`/`js/wishes-progress.js`/测试变化）。
- **验证**：前端无头 Chrome `verify-wishes-frontend.mjs` 新增 3 项 W739 用例并更新既有进度汇总断言：① 1 个 planned 大类 + 4 个 planned 子项 + 1 个 unscheduled 叶子 → 「计划开发」计数 4、「还没排期」1、共 5 项、`0/5`、`0%`、多色条 planned `data-count=4`/`flex:4 1 0`/`title=计划开发 4 项`、unscheduled `data-count=1`、图例 4 色正确、`aria-label`=「开发进度分布：计划开发 4 项，还没排期 1 项」、大类行仍显示「4 项」；② 追加 `parent_id=999` 孤儿 planned 节点 → 顶层叶子渲染（非子项、无折叠按钮、位于 planned 分组顶层），计数变为「计划开发」5、共 6 项、`0/6`，不崩且无横向溢出；③ 既有 mock 数据汇总更新为 `1/7`、`已完成 1 · 共 7 项`、planned 4。回归 `verify-wishes.php` 179 PASS、lint、OIDC/用户名/头像测试，截图 `live-16-progress-leaf-count.png`。
- **部署 / 回滚（Server）**：无迁移、无数据变更。上传 `werden-science-theme-1.5.1.zip` 核对 SHA → `composer require werden-science/theme:1.5.1` → `cache:clear` → `assets:publish`。回滚：重装旧主题（如 1.5.0 / 线上实际版本）→ `cache:clear` → `assets:publish`。若线上仍是 v1.4.1，可直接部署 1.5.1（含 1.5.0 每日汇总，需按 v1.5.0 记录执行 1 个 `forum_wishes.source_url` 迁移）；若已部署 1.5.0 则本次无迁移。

## v1.5.0（W738，2026-12-28）：`/admin/werden` 新增首标签「每日汇总」+「一条线」帖子转愿望

**背景**：用户要求把每日论坛汇总直接做进管理员后台 `/admin/werden`，让「每日帖子情况 → 愿望管理 → 开发进度」成为一条线。**仅 Admin 组可用；新增 1 个只读 GET 接口 + 1 个管理员 POST 转换接口；新增 1 个可回滚小迁移（`forum_wishes.source_url` 可空列，无数据回填）；其余四标签/权限/接口/数据不变。**

- **入口与深链接**：`/admin/werden` 默认落在第一个标签「每日汇总」；支持 `/admin/werden?tab=daily`、`/admin/werden#daily`（`?tab=pending|wishes|progress|ai` 与 `#pending` 等同样直达）；切换标签用 `history.replaceState` 同步 `?tab=`（daily 省略 query），刷新/收藏保留当前标签；`hashchange` 监听同页切换。页头/导航/四标签原有功能不变（tabs 现为：每日汇总、待审核、愿望管理、开发进度条目、AI 审查）。
- **时间范围（Asia/Shanghai 自然日）**：顶部分段切换「今天 / 昨天 / 近 7 天」。今天 = 本地 00:00–24:00（UTC 前一日 16:00–当日 16:00）；昨天同理；近 7 天 = 含今天的 7 个本地自然日。所有区间在 UTC 比较（`DailyRules::resolveRange`）；生成时间按本地展示。
- **今日概览数字卡片**：新主题数（未隐藏 discussions.created_at）、新回复数（未隐藏、`type='comment'`、`number>1`，不含首帖/事件楼层）、新注册用户数（users.joined_at）、活跃作者数（新主题作者 + 评论作者去重）。
- **新帖清单**：标题（可点开 `/d/<id>`）、作者（`User::display_name` 回退 username；缺失用户显示「用户 #id」）、标签、回复数（comment_count−1）、本地发布时间、置顶/仅登录可见徽章、正文摘要（前 160 字），每帖带「转为愿望」按钮。超 100 条只列最新 100 条并提示总数。
- **新回复摘要**：谁在哪个帖子回复（作者 → 帖子链接）、本地时间、摘要。
- **各标签动态**：读取 Flarum tags（`discussion_tag`），列出**全部标签**（含 0 变化，按新主题+新回复总数降序、名称升序），每条 = 新主题数 / 新回复数（回复按所属主题的标签分别计数）。
- **需要关注**：
  - **无回复帖**：当前未隐藏且 `comment_count ≤ 1`，按「待关注 + 最久优先」排序；判定沿用 `analysis/forum-daily/collect-daily.mjs`：`问题求助` 标签无回复 → 待关注；否则非置顶、非 `官方公告` 且 ≥ 24 小时 → 待关注；置顶/官方公告/未满 24 小时列出但不计入待关注。另附说明文字。
  - **举报 / 待审**：`flarum/flags` 未处理举报（`flags` 表行数 + 最近 20 条，含举报人/原因/摘要/原帖链接）；`flarum/approval` 待审（`posts.is_approved=false` 未隐藏帖与 `discussions.is_approved=false` 未隐藏主题的计数 + 最近 20 条）；链接到论坛 `/flags`（Flarum 2.x FlagsPage）处理。扩展未启用/表列不存在时通过 `information_schema` 探测并显式返回 `available=false`（不报错）。
  - **AI 审查**（时间窗内，`forum_ai_review_log`）：通过/驳回/错误放行/超限放行/未配置放行 5 类计数与实际调用次数、近期驳回与异常放行条目（标题/作者/分类/理由/错误/时间），可跳转「AI 审查」标签。
  - **隐藏内容**（时间窗内）：`posts.hidden_at` / `discussions.hidden_at` 落在窗内的帖子/主题数 + 最近 20 条（操作人/时间/摘要）；**彻底删除的行不保留记录，未计入**（`deleted_trackable=false`，页面已注明；未接入 flarum/audit 日志）。
  - **愿望**：当前待审核/观察期/计划中/开发中/已上线/暂不采纳/已合并计数 + 今日新增（今天 00:00 起全部新愿望）。
  - **待处理提醒**：待审核愿望 → 跳「待审核」；未处理举报/待审帖子 → `/flags`；AI 驳回/异常放行 → 跳「AI 审查」；待关注无回复帖计数；全部为 0 时显示「当前没有待处理提醒」。
- **近 7 天趋势**：7 行表格 + 横向条形：每天新主题/新回复/新用户（today 以今天为最后一天；yesterday 以昨天为最后一天；7d 与窗口相同）。
- **转为愿望（一条线）**：
  - 新帖行「转为愿望」打开管理页内弹窗：预填 标题（取帖子标题，超 40 字按 40 字截断加 `…`）、说明（取首帖正文纯文本摘要，缩到 ≤ 80 字）、来源帖子链接（`/d/<id>`，只读展示）、提交人说明（当前管理员，原帖作者另列）；可选状态：**默认「新提交（观察期）」（`observing`）**，或「已采纳（计划中）」（`planned`，同时生成关联开发进度项）。管理员可修改标题/说明后确认。
  - `POST /api/werden/admin/daily/convert`（仅 Admin，CSRF 走 Flarum API 中间件）：`{ discussion_id, title?, description?, status? }`（缺省时服务端按来源帖子生成建议标题/说明；`status` 仅 `observing|planned`，默认 `observing`）。服务端校验：来源帖子存在且未隐藏（否则 404 `DISCUSSION_NOT_FOUND`）、标题 2–40、说明 4–80、来源链接 `/d/<id>` 服务端生成（白名单格式，拒绝 `javascript:`/外链等 → 422 `INVALID_SOURCE`）。提交人与审核人记为执行管理员，**不占成员每日 3 条限额**；不写 `forum_wish_votes`。
  - 来源链接保存到新列 `forum_wishes.source_url`（varchar(500) 可空；迁移 `2026_12_28_000003_add_source_url_to_forum_wishes.php`，`up` 加列、`down` 删列，均有 `hasTable/hasColumn` 幂等保护；旧愿望保持 NULL）。愿望 DTO 新增 `source_url` 字段（公开/管理接口均返回；旧字段不变）；「愿望管理」标签行内显示「来源：原帖 /d/<id>」链接。后续状态流转仍由既有愿望管理/进度联动逻辑负责（观察期无进度项；改为计划中/开发中/已上线自动生成/同步进度项）。
- **接口**：`GET /api/werden/admin/daily?range=today|yesterday|7d`（只读；`range` 缺省 `today`，非法值 422 `INVALID_RANGE`）；`POST /api/werden/admin/daily/convert`。**权限**：游客 401 `AUTH_REQUIRED`，登录非管理员 403 `FORBIDDEN`（控制器内再次 `isGuest()/isAdmin()` 校验）；`/admin/werden` 页面仍由 Flarum admin 中间件 + `isAdmin()` 守卫。业务错误 JSON `{error, message}`（中文），不泄露 SQL/堆栈。
- **性能 / 兼容**：查询走 Illuminate 查询构建器（Flarum 连接自动加表前缀）；按 `posts(type, created_at)`、`forum_ai_review_log(created_at, result+created_at)`、`flags(created_at)` 等既有索引过滤；可选扩展（tags / sticky / flags / approval / forum_ai_review_log）通过 `information_schema.tables/columns`（`current_schemas(false)`）缓存探测，缺失时返回 `available=false` 而非 500。仪表盘 SQL 全部只读，无写库。新增 CSS 全部使用 flex/grid/固定宽度与 `calc(100vw - 24px)`，**不含裸 `min()/max()/clamp()`**，保持 LESS 兼容；桌面与 ≤860px / ≤520px 手机布局均可读。
- **验证（本机运行）**：`tests/verify-daily-summary.php` **120 PASS**（纯规则/时区边界/三范围汇总/标签/趋势/无回复判定/三区块/空数据与扩展不可用/转愿望成功与全部错误分支/接口 401·403·404·422/静态接线与只读检查）；`verify-wishes.php` **179 PASS**；前端无头 Chrome `verify-wishes-frontend.mjs` **68/68 PASS**（原 56 项 + 12 项新增 daily 检查，另有 2 项既有 shell 断言更新为 5 标签；新增覆盖默认落地与数字卡/区块/标签/提醒/要点、提醒跳转、7d 与 yesterday 切范围、转为愿望弹窗预填/取消/确认（planned 生成进度项）/刷新/愿望管理来源链接、`#pending` 与 `?tab=daily` 深链接、手机 390px 两列卡片与无横向溢出，截图 `live-12…15`）；OIDC/用户名/头像等既有测试回归。
- **部署（Server；需迁移）**：备份 → 上传 `werden-science-theme-1.5.0.zip` 核对 SHA-256 → `composer require werden-science/theme:1.5.0` → `php flarum migrate`（**执行 1 个新迁移：`forum_wishes.source_url` 可空列，幂等、无数据回填**）→ `php flarum cache:clear` → `php flarum assets:publish`。**线上当前为 v1.4.1（W737）**：本包同时包含 v1.4.2（W736 中文用户名主题侧）与 v1.4.0 AI 审查、v1.4.1 仅首页显示；若 forum-auth 仍为 0.1.0，应用内论坛壳中文首登仍需 forum-auth 0.1.1（与 W736 相同，不随本包）。回滚：重装 `werden-science-theme-1.4.1.zip`（或实际旧版）→ `cache:clear` → `assets:publish`；数据列可保留（旧代码不读）或按需执行该迁移 `down` 删除 `source_url` 列（已有来源链接会丢失）。回滚不删已转换的愿望/进度。
- **注意**：`v1.5.0` 需执行上述迁移后才能使用「转为愿望」（否则插入 `source_url` 列会失败）；只读汇总本身可在不转换时工作。
- **残留风险**：① 未接 `flarum/audit`，彻底删除内容无法统计（仅 hidden_at）；② 隐藏/私密内容在管理员汇总中计入（管理员可见），页面标记「仅登录可见」；③ 匿名/公开日报脚本口径与管理员后台口径略有差异（后台包含私密主题、且新回复按 comment 类型取数）；④ 活跃作者 = 新主题作者 + 评论作者（含首帖）去重，非独立注册活跃；⑤ 转为愿望的标题/说明受既有 40/80 字限制，超长自动截断，管理员可在弹窗修改；⑥ 转换时若原帖随后被删/隐藏，来源链接仍保留但打开 404；⑦ 本机未连真实 Flarum/PostgreSQL，`DbDailySummaryStore` 的 SQL 通过静态断言与接口契约 + 内存实现单测覆盖，需真机验收核对计数与标签/举报/待审实际数据。

## v1.4.2（W736，2026-12-28）：论坛用户名支持中文（与科研账号 Keycloak 对齐）

**背景**：W734 已把科研账号（Keycloak realm `werden`）用户名改为支持中文（U+4E00–U+9FFF、ASCII 字母/数字、`. _ @ -`，min 2、max 255）。W736 让论坛也保留中文用户名（如「寒江雪」「张三」「欧阳娜娜」），不再被拒或被清洗成 `member`。**无迁移、无数据变更、无接口/权限变更；已有账号不改名。**

- **核对到的两条线上首次登录建号路径（均已修）**：
  1. **浏览器 OIDC（floxum-oidc）**：新邮箱 → registration token → 前端 `SignUpModal` 预填 → `POST /api/users` 建号。Flarum 2.1 这里走 **`UserResource` 的 `username` 字段校验**（`regex:/^(?![0-9]*$)[a-z0-9_-]+$/i`、`minLength:3`、`maxLength:30`），中文被拒、2 字名被 min 拦。（W734 报告提到的 `UserValidator` 在 Flarum 2.1 只被 `SavePasswordController` 用于密码重置，不在建号/改名路径。）
  2. **应用内论坛壳（`werden/forum-auth`）**：`POST /api/werden/forum/session` → `AccountProvisioner` 直接写库；`AccountRules::usernameBase()` 用 `[^A-Za-z0-9_-]` 把中文清掉 → `member`/`member-xxxx`。已随 **forum-auth 0.1.1** 一并修复（同 PR）。
- **主题扩展修复方式（不改 vendor core）**：新增 `src/User/UsernameRules.php`，并在 `extend.php` 用 Flarum 公开的 `Extend\ApiResource(UserResource::class)->field('username', [UsernameRules::class, 'configureField'])` 字段 mutator：`rules('string', true, true)` 重置原规则，再装回 `requiredOnCreateWithout(['token'])`（仅创建时必填，OIDC 注册 token 流程保持）、`unique('users','username', true)`（更新时忽略自身）、`regex(UsernameRules::PATTERN)`、`minLength(2)`、`maxLength(30)`，并覆盖 `username.regex` 的中文提示为「用户名只能包含中文、英文字母、数字、下划线和连字符（-），并以中文、英文字母或数字开头，长度 2–30 个字符。」；`description` 同步。`writable`/`set`（改名 `rename()`）不变；OIDC 注册闸门（`UserResource` Create endpoint 的 `visible`）与 `GuardedResponseFactory` 邮箱冲突守卫、默认头像字段均未改。
- **允许的字符与长度**（主题与 forum-auth 完全一致）：首字符 = 汉字（U+4E00–U+9FFF）/ ASCII 字母 / 数字；后续 = 汉字 / ASCII 字母 / 数字 / `_` / `-`；长度 **2–30 个字符**（按 Unicode 码点，mbstring）。空格、`<`、`>`、`&`、引号、emoji、全角标点、CJK 扩展 A、`.`、`@`、`·` 均不允许；Flarum API 路径直接 422 拒绝并显示中文提示；forum-auth 直接建号路径先清洗（去掉不允许字符、去首尾 `_-`、空则 `member`，单字补 `0`，按字符截断 30），再走原冲突后缀 `-xxxx` 逻辑（按字符预留后缀空间，30 个汉字=90 UTF-8 字节 ≤ `users.username` varchar(100)）。Keycloak 额外允许的 `.`/`@` 在论坛用户名中被去掉（避免与提及 `@` / 邮箱语法冲突）。
- **文件**：新 `src/User/UsernameRules.php`、`tests/verify-username-cjk.php`；改 `extend.php`、`composer.json`（**1.4.2**）、`README.md`。同 PR 改 `forum-auth`：`src/AccountRules.php`（MIN 2、保留汉字、`mb_*` 长度/截断、`USERNAME_PATTERN`、`isValidUsername()`）、`composer.json`（**0.1.1**）、`README.md`、`tests/phpunit/AccountRulesTest.php`、新增 `tests/verify-account-rules.php`。
- **测试**（本机运行）：
  - 主题 `php tests/verify-username-cjk.php`：`UsernameRules::isValid()` 接受/拒绝对照表（寒江雪/张三/李四/王小明/欧阳娜娜/中英混合/30 汉字 等；空/1 字/前导 `_- . @`/空格/`<> & 引号`/`.`/`@`/`·`/emoji/CJK 扩展 A/31 字 拒绝）、`configureField()` 的调用序列与重装规则（string 重置、required_without token、unique、regex、min2/max30、中文消息、返回同一 field）、`extend.php` 静态接线（保留 OIDC 闸门/头像/Guard、不碰 UserValidator）、与 `forum-auth` `AccountRules` 的 PATTERN/MIN/MAX/样本集合逐项一致。
  - `forum-auth` `php tests/verify-account-rules.php`：trustedEmail 回归、ASCII 清洗保持（`jane doe!`→`janedoe`、`a`→`a0`）、中文/2 字/中英混合/单字补 0/空格与 `<>·.@` 清洗/非法 UTF-8 兜底、30 码点截断（90 字节）、`isValidUsername` 接受/拒绝表、`usernameCandidate` 中文冲突后缀（`寒江雪-ab12`）与 30 码点/80 字节上限、`cdef` 截断；
  - 回归：主题包内 PHP lint、`verify-wishes.php` 179 PASS、OIDC 邮箱守卫/注册闸门/默认头像、前端 harness **56/56**（无前端改动）；`forum-auth` 其余测试文件 lint 通过（PHPUnit 需线上 Flarum autoload，未在本地跑，用等价独立脚本覆盖）。
- **部署 / 回滚（Server；无迁移、无数据变更）**：主题 `composer require werden-science/theme:1.4.2` + `composer require werden/forum-auth:0.1.1` → `cache:clear` → `assets:publish`（无迁移表）。回滚：主题重装 1.4.1、forum-auth 重装 0.1.0（`composer remove` + 恢复备份的 composer 文件或重装旧 zip）；均无数据库变更。真机验收：新中文用户名 Keycloak 账号首次经浏览器 OIDC（SignUpModal 预填中文→提交成功→Flarum username 保留中文）与经应用内论坛壳（direct provision→保留中文，冲突自动 `-xxxx`）两条路径；`/u/寒江雪` 个人页、显示名、回复显示；2 字名；含 `.`/`@` 的 Keycloak 名在论坛被去掉；非法字符仍被拒；既有账号/管理员登录/OIDC 守卫/注册闸门无回归；已有账号改名仍可用。
- **残留风险**：① Flarum mentions 的用户名格式正则仍是 ASCII（`@寒江雪` 不能按用户名解析；显示名格式 `@"寒江雪"#id` 可用，既有 @ 英文用户不受影响）——如需要中文 @ 需另改 mentions 扩展或设置；② 默认用户 slug 驱动为 `UsernameSlugDriver`，个人页 URL 为 `/u/百分号编码的中文`（UTF-8 路径），需真机确认路由/链接/返回正常；③ floxum-oidc 若不传 `preferred_username` 或自行清洗用户名，浏览器首登预填可能仍是别的值（需 staging 真机确认；本扩展已放开校验，用户可在弹窗中改为中文原名或原生壳路径自动保留）；④ 未改 `UserValidator`（Flarum 仅密码重置使用，与用户名无关）；⑤ 已有中文名的 Flarum 账号改名/保存时新规则可接受（不再被旧 ASCII 正则卡住）。
- **注意**：本版本基于 v1.4.1（含 v1.4.0 AI 审查、v1.4.1 仅首页显示与 admin 入口修复）；**同时需要部署 `werden/forum-auth` 0.1.1** 才能让应用内论坛壳首登也保留中文；只升主题则浏览器路径生效、forum-auth 路径仍是旧清洗逻辑。

## v1.4.1（W735，2026-12-28）：愿望清单/开发进度仅在论坛首页显示 + `/admin` 入口原生样式

**W735（用户新要求）**：左右两侧入口「愿望清单」「开发进度」及面板**只在论坛首页的讨论列表页**出现；进入讨论详情页（`/d/...`）及其他非首页页面后全部隐藏；正确处理 Flarum SPA 无刷新路由切换。另一并修复 W730 反馈的深色 `/admin` 侧栏入口对比度问题。**无后端/接口/权限/数据/迁移变化，`/admin/werden` 与 AI 审查逻辑不变。**

- **首页判定（按 Flarum 2.1 实际路由，URL 判定不写死）**：
  - 首页：核心 `index` 路由（`/`；默认 `/all` 被 `ForumApplication::mount()` 改写为 `/`）渲染 `IndexPage`；tags 扩展的标签筛选列表 `tag` 路由（`/t/:tags`）同样渲染 `IndexPage` → **保留显示**；若站点自定义默认首页路由仍由 `IndexPage` 渲染（如默认到某标签页），也按首页处理。
  - 非首页：讨论详情 `discussion` / `discussion.near`（`/d/:id`、`/d/:id/:near`）、标签目录 `tags`（`/tags`，`TagsPage`）、用户页 `/u/:username`、设置 `/settings`、通知 `/notifications`、`/posts` 等 → **全部隐藏**。
  - 实现：`isHomeListPage()` 以当前 `#content` 内渲染的 `.IndexPage` 元素为准（不依赖 boot 时一次的 URL 判断）；`startHomeWatcher()` 用 `MutationObserver`（观察 `#content`，缺失时 `body`）+ `window.popstate` / `hashchange` + `requestAnimationFrame` 合并，处理 Mithril 无刷新路由切换与浏览器后退/前进。支持 `window.__werdenWishes.home` / `.syncHome()` 验收钩子。
- **隐藏/恢复行为**：
  - 离开首页：`syncHomeVisibility()` 立即把 `#wp-root` 置 `data-wp-home="false"`、`hidden`、`aria-hidden="true"`（CSS `#wp-root[data-wp-home="false"] { display: none !important; }` 双保险）；`resetHomeDefaults()` 关闭可能打开的提交弹窗、移除 `html.wp-modal-open`、清空 modal host、隐藏 toast/scrim、收起/取消钉住两侧面板、清空搜索与折叠/展开状态；`applyPanels()` 在非首页强制所有面板关闭，无残留遮罩/占位/滚动锁/横向溢出。按钮、面板、弹窗、toast 都在 `#wp-root` 内，整体不显示。
  - 回到首页（含浏览器后退/链接返回）：`resetHomeDefaults()` 恢复默认——桌面端「开发进度」自动展开、「愿望清单」收起未钉住；手机端（≤1023.98px）两者均收起；搜索/分组折叠/说明展开/弹窗均复位；`renderAll()` 用已有/已加载数据重绘。SPA 切回不会整页刷新，也不重复初始化。
  - 断点变化：`onBreakpoint` 在非首页不再自动展开进度（`ui.progressOpen = homeActive === true`）；手机抽屉同样遵守仅首页。
- **`js/admin-nav.js`（W730 顺手修复）**：注入的入口由裸 `<a>` 改为原生结构 `<li id="werden-admin-nav-item" class="item-werden-admin"><a id="werden-admin-nav-link" class="LinkButton AdminNav-link werden-admin-nav" …>…</a></li>`，仍作为 `.Dropdown-menu` 的首个子元素并保持 MutationObserver 重绘补回。Flarum 原生规则 `.App-nav .AdminNav .Dropdown-menu > li > a { color: var(--text-color) }`、`> a:hover { background: var(--control-bg) }` 因此生效，深色 `/admin` 侧栏下文字对比度与 hover 高亮与原生菜单项一致（修复 W730 探测到的 `rgb(22,34,54)` 低对比；链接 id/href/data 属性不变）。
- **改动文件**：`js/wishes-progress.js`、`assets/wishes-progress.css`、`js/admin-nav.js`、`composer.json`（**1.4.1**）、`README.md`、`tests/frontend/harness.html`（加入模拟 Flarum SPA 的 `#content > .IndexPage/.DiscussionPage/.TagsPage/.UserPage/.SettingsPage` 与 `__harnessGo(path)` / popstate 切换）、`tools/verify-wishes-frontend.mjs`（更新 admin-nav 结构断言 + 新增 9 条 W735 断言，共 **56** 条）。**PHP / AI 审查 / 迁移 / 权限 / 数据均未改**；v1.4.0 的 AI 审查内容包含在基座中。
- **验证**：前端 `verify-wishes-frontend.mjs` **56/56 PASS**（`screenshots-live/verify-live-report.json`）：
  - 首页默认可见（progress 展开 / wishlist 收起 / 进度签条可见）；
  - 先打开并钉住愿望、打开提交弹窗，再 SPA 切到 `/d/24`（无刷新）：`#wp-root` display none / 尺寸 0 / 签条与面板 rect 0；`.wp-modal` 移除、`wp-modal-open` 类清除、scrim 隐藏、`ui.modal=null`、wish/progress 均关闭/取消钉住；无横向溢出；截图 `live-08-desktop-discussion-hidden.png`；
  - `history.back()` 回首页：root 恢复显示、进度面板默认展开且签条可见、愿望收起未钉住、无搜索/折叠残留、无弹窗/遮罩/滚动锁；截图 `live-09-desktop-return-home.png`；
  - `/t/help`（tags 的 `tag` 路由 IndexPage 标签筛选列表）→ 保持显示与进度面板展开；
  - `/tags`（TagsPage）、`/u/alice`（UserPage）、`/settings`（SettingsPage）→ 全部隐藏；`__harnessGo('/')` 回首页恢复默认；
  - 手机 390：从首页打开愿望抽屉 → `/d/24` 隐藏全部（root 尺寸 0、scrim 隐藏、无弹窗、无横向溢出，截图 `live-10-mobile-discussion-hidden.png`）；`history.back()` 回首页 → 两侧默认都收起、签条可见、无遮罩/溢出（截图 `live-11-mobile-return-home.png`）；
  - admin-nav 结构断言：`<li class="item-werden-admin">` 为 `.Dropdown-menu` 首个子元素，内为 `#werden-admin-nav-link`，模拟 Mithril 重绘移除 `li` 后 250ms 内重新置顶；
  - 原有 47 条（论坛/管理页三标签/AI 审查标签/侧栏/手机抽屉）全部保持通过。
  - 回归：包内 PHP lint 55/55、`verify-wishes.php` **179 PASS**、OIDC 守卫/建号闸门/默认头像全通过（`w735-php-tests.log`；后端未改，仅回归确认）。
- **打包（v1.4.1）**：基座仍为线上 v1.2.8 包 + tracked 源；`js/forum.js` = direct-login + 本版 `wishes-progress.js`；`js/admin-nav.js`、`js/wishes-admin-page.js`、`views/admin-page.html`、`assets/wishes-*.css`、`src/**`（含 `AiReview`）、3 个迁移全部进包。构建脚本 `deliverables/forum-wishes-progress-20261228/build-extension-1.4.1.mjs`（输出 `build/werden-science-theme-1.4.1/` + `package-build-1.4.1.json`；新增 W735 静态守卫：`wishes-progress.js` 含 `isHomeListPage`/`data-wp-home`/`MutationObserver`/`popstate` 且不再无条件 `renderAll`、CSS 含 `#wp-root[data-wp-home="false"]`、`admin-nav.js` 生成 `item-werden-admin` 的 `li` 并保持 `insertBefore` 置顶、既有 AI/迁移/无 Key/CSS LESS 守卫保留）。
- **部署 / 回滚**：`composer require werden-science/theme:1.4.1` → `cache:clear` → `assets:publish`（**无迁移、无数据变更**；若线上尚为 1.3.1，则此包同时包含 v1.4.0 AI 审查：需执行其 1 个新迁移并在官方 AI → Connections 配 DeepSeek Key，见下方 v1.4.0 段）。回滚：重装 `werden-science-theme-1.4.0.zip`（或 1.3.1）、`cache:clear`、`assets:publish`；表/数据保留。**真实环境验收**：首页 `/` 与标签筛选列表 `/t/...` 显示两侧签条/面板；点进任意帖子 `/d/...` 两侧按钮与面板立即消失、无遮罩残留；浏览器后退/站内返回首页重新出现且进度默认展开、愿望默认收起；直接打开 `/d/...` 也不显示；手机同；深色 `/admin` 侧栏「Werden 管理」颜色与 hover 高亮与原生项一致。

## v1.4.0（W729，2026-12-28）：AI 自动审查（复用官方 flarum/ai，管理页第四标签）

在既有愿望清单/开发进度/`/admin/werden` 管理页之上新增 **AI 自动审查**：普通登录成员发布**新主题（标题+首帖正文）**或**新回复（正文）**时，在保存前把内容送官方 `flarum/ai` 已配置的连接（DeepSeek 官方 API）做合规审查；不合规**直接驳回、帖子不落库**并给用户中文提示；AI 不可用/超时/未配置/超上限时**默认放行并记录**（论坛不停摆）。**只写代码与测试，Key 由管理员在官方 AI 页面自行填；扩展不保存/不回显 Key。**

- **触发时机与拦截**：`src/AiReview/Listeners/ReviewPostOnSaving.php` 监听 `Flarum\Post\Event\Saving`（Flarum 2.1 的 `PostResource::saving()` 在保存前派发；新主题的 `DiscussionResource::saveModel()` 在同一事务里先建 discussion 再走 `PostResource` 创建首帖）。只拦截**新帖**（`$post->exists === false` 的 `CommentPost`）；用户编辑已发布帖子不重审。不合规抛 `Flarum\Foundation\ValidationException(['content' => '发布未通过 AI 合规审查（分类）：理由。请修改后重试。'])` → 422 `validation_error`，首帖场景事务回滚（discussion 不落库），用户端由 Flarum 报错提示展示中文理由。**豁免**：管理员（`isAdmin()`）与拥有 `discussion.hide` 或 `post.hide` 权限的版主；游客/无内容不审。监听器捕获除 `ValidationException` 外的所有异常并吞掉（fail-open），任何审查基础设施故障都不阻塞发帖。
- **复用官方 AI（不另存 Key）**：
  - `extend.php` 用 `(new \Flarum\Ai\Extend\Ai())->systemFeature('werden-science-theme.ai-review', 'Werden 内容合规审查', …)` 注册 systemFeature；调用走 `resolve(\Flarum\Ai\Ai::class)->feature('werden-science-theme.ai-review')->asSystem()->prompt(new ComplianceReviewAgent($policy), $userPrompt, [], $timeout)`。连接（默认连接或官方 AI 页面为该 feature 选的连接）、模型、Key、官方 token 限额与 `ai_usage` 台账全部沿用 `flarum/ai` + laravel/ai，不读写 `flarum-ai.connections` / Key 表。
  - 迁移 `migrations/2026_12_28_000002_create_ai_review_log_and_enable_feature.php`：建 `forum_ai_review_log`，并在 `flarum-ai.features` 设置里把本 systemFeature 默认置为 `enabled=true`（保留其它 feature 及已选的 connection/model/tokens；`temperature=0`, `max_tokens=300`）。因此管理员只需在 **Flarum 后台 → AI → Connections** 添加 **DeepSeek 官方 API Key** 并设置默认连接即可；在本页保存「总开关」也会同步官方功能启用标记。
  - 结构化提示词：内置中文默认提示词 `AiReviewRules::DEFAULT_PROMPT`（违法/色情低俗/暴力恐怖/人身攻击或辱骂/广告引流/诈骗/隐私泄露/恶意灌水 8 类；明确「不要误拦正常学术讨论与科研用语」「边界内容宁可放行」）；`ComplianceReviewAgent` 追加 JSON-only 输出要求（`{compliant: boolean, category: string, reason: string}`）；`AiReviewResponseParser` 宽容解析（去 markdown 围栏/前后说明、接受字符串布尔），缺字段/非法 JSON → `parse_error`（按错误放行）。
  - 管理页可编辑提示词并「恢复默认」（存 `werden-ai-review.prompt`，留空/与默认完全一致时删除覆盖）；自定义内容建议保留 JSON 输出要求。
- **失败与上限策略（稳健优先）**：
  - 调用超时 `werden-ai-review.timeout`（默认 **8 秒**，范围 3–30；传给 laravel/ai `prompt($agent,$prompt,[],$timeout)`）；API 错误 / 超时 / 模型输出无法解析时**最多重试 1 次**（共 ≤2 次尝试）；重试后仍失败 → **放行** + 写日志 `result=error`（`called=true`）。
  - 未配置 Key/连接（`NotConfiguredException`）、官方 AI 功能被关（`FeatureDisabledException`）、官方 token 限额用尽（`LimitReachedException`）→ **放行** + 写日志（`result=unconfigured` 或 `limit`，`called=false`），不计入本地每日调用次数；不重试。
  - 本地每日调用次数保护 `werden-ai-review.daily_limit`（默认 **300**，范围 1–5000；按 **Asia/Shanghai 自然日**，只计 `called=true` 的实际调用：通过/驳回/错误）；超出 → **放行** + 写日志 `result=limit`（`called=false`，`error_code=daily_limit`）。
  - 总开关 `werden-ai-review.enabled` 默认 **开**（`1`）；关闭时直接放行、不调用、不写日志。
  - 官方 `flarum/ai` 的 connection 月度 token 限额 / feature 日 token 限额 / 成员日限额仍然生效（由其 `EnforceLimits` 拦截，本扩展捕获 `LimitReachedException` 按上面放行并记录）。
- **审查日志表 `forum_ai_review_log`**（仅管理员可读；通过 `/api/werden/admin/ai-review/state` 返回最近 50 条 + 最近 10 条错误）：`id, user_id, username, discussion_id, kind(discussion/reply), title, excerpt(≤500 字原文摘要), result(passed/rejected/error/limit/unconfigured), category, reason, error_code, error, called(bool), model, connection, latency_ms, created_at(UTC)`；无 API Key、无完整模型回复。`user_id` 不做外键（用户删除后保留作者名快照）。
- **管理页「AI 审查」标签（第四个，仅 Admin 组）**：`js/wishes-admin-page.js` 新增 `ai` 标签 + `assets/wishes-admin-page.css` 的 `.wp-ai-*` 样式（不使用 CSS `min()/max()/clamp()` 函数，保持 LESS 兼容）。展示：运行状态（总开关、官方 AI 功能是否启用、连接/模型是否可用及原因、今日调用数/上限）、今日结果徽章（通过/驳回/错误放行/超限放行/未配置放行）、设置表单（总开关、本地每日调用上限、超时秒数、提示词 textarea + 保存 + 恢复默认）、最近错误、最近审查记录（时间、作者、类型、标题、结果、分类/理由/错误、模型/连接/耗时、可展开原文摘要）；提供直达官方 AI 设置页链接（`/admin#/extension/flarum-ai`）与「去 AI → Connections 配置 DeepSeek Key」说明。
- **接口（`Extend\Routes('api')`，仅 `isAdmin()`，非 Admin 401/403；`X-CSRF-Token` 由 Flarum API 中间件校验）**：
  - `GET /api/werden/admin/ai-review/state` → `{feature_key, settings, today, ai, logs, recent_errors, labels}`。
  - `PATCH /api/werden/admin/ai-review/settings` → 可传 `enabled`(bool)、`daily_limit`(1–5000)、`timeout`(3–30)、`prompt`(1–4000)；校验失败 422 `INVALID_SETTINGS`；保存后返回最新 state，并同步 `flarum-ai.features` 的 `enabled`。
  - `POST /api/werden/admin/ai-review/reset-prompt` → 删除自定义提示词，返回 state。
- **新增/修改文件**：`src/AiReview/{AiReviewRules,AiReviewOutcome,AiReviewResponseParser,ComplianceReviewAgent,AiReviewer,AiReviewInspector,FlarumAiReviewer,FlarumAiInspector,AiReviewSettingsStore,FlarumSettingsStore,AiReviewStore,DbAiReviewStore,AiReviewService,AiReviewServiceProvider}.php`、`src/AiReview/Listeners/ReviewPostOnSaving.php`、`src/AiReview/Api/{AiReviewAdminHandler,AiReviewStateController,AiReviewUpdateSettingsController,AiReviewResetPromptController}.php`、迁移 `2026_12_28_000002_create_ai_review_log_and_enable_feature.php`、`js/wishes-admin-page.js`、`assets/wishes-admin-page.css`、`extend.php`、`tests/verify-wishes.php`、`tools/verify-wishes-frontend.mjs`、`composer.json`(1.4.0)、`README.md`。**无新 composer 依赖**（依赖官方 `flarum/ai ^2.1`，Flarum 2.1 bundled，W725 已启用）。
- **打包（v1.4.0）**：基座仍为线上 v1.2.8 包 + tracked 源；`js/forum.js` 仍 = direct-login + wishes-progress.js；`js/admin-nav.js`、`js/wishes-admin-page.js`、`views/admin-page.html`、`assets/wishes-*.css`、`src/AiReview/**`、新迁移全部进包；admin 页脚本/CSS/模板由 `AdminPageController` 读取并内联。构建脚本 `deliverables/forum-wishes-progress-20261228/build-extension-1.4.0.mjs`（输出 `build/werden-science-theme-1.4.0/` + `package-build-1.4.0.json`；含 CSS LESS 兼容守卫、AISystemFeature/Listener/路由/迁移/文件存在断言、无 Key 存储静态断言）。旧的 1.3.0/1.3.1 脚本与 zip 保留为历史。
- **测试**：包内 `verify-wishes.php`（独立 PHP；现含 AI review 段）**179 PASS**：默认提示词 8 类+学术保护+JSON 字段、规则边界、解析器（通过/驳回/围栏/字符串布尔/非法）、Agent instructions/userPrompt 不可信内容包裹、默认/更新/恢复提示词、官方 `flarum-ai.features` 同步（保留他项与连接/模型/token）、豁免（管理员/两类版主/编辑/游客/空内容）、discussion/reply 判定与标题、驳回 `ValidationException`（字段 content + 中文提示）、重试 1 次（API 错误/parse_error）、最多 2 次尝试后放行、unconfigured/official limit/本地上限/零点重置（Asia/Shanghai）、总开关关闭、日志失败仍执行驳回、异常不阻塞、监听器拦截/忽略/失败吞掉、API 401/403/200/422、迁移与 extend 静态断言、无 Key 存储。前端 `verify-wishes-frontend.mjs` 的 `/admin-harness.html` mock `/admin/ai-review/*`（含 CSRF 校验）**47/47 PASS**：新增 AI 标签 shell（四标签、默认提示词、连接提示与官方链接、今日统计、日志 3 条/错误 1 条、原文摘要 details）、客户端校验、保存自定义提示词/上限/超时、恢复默认、总开关关/开与 CSRF；原有 41 项保持通过；截图 `live-07-desktop-admin-ai-review.png`。原有 OIDC 守卫/建号闸门/默认头像与 PHP lint 仍通过。
- **部署（交 Server；管理员之后填 Key）**：`composer require werden-science/theme:1.4.0` → `php flarum migrate`（只新增 1 个迁移：建 `forum_ai_review_log` + 开启官方 systemFeature；既有表/数据无变化）→ `cache:clear` → `assets:publish`（无新 CSS min 问题；admin bundle 含 `werden-admin-nav-link` 与 `/admin/werden`）。管理员：打开 `/admin/#/extension/flarum-ai` → **Connections** 添加 **DeepSeek 官方 API Key**（Base URL 默认 `https://api.deepseek.com`，模型如 `deepseek-chat`）并设为默认连接；回到 `/admin/werden` →「AI 审查」确认「连接/模型 可用」、总开关开。然后按 §真实环境验收 验证。
- **真实环境验收（Key 填入后由 QA/Server 做；本地无真实 Key、无 Flarum 宿主，NOT_RUN）**：① 普通账号发合规学术帖/回复 → 正常发布，`/admin/werden` 日志出现「通过」+ 今日调用 +1；② 发送明显违规内容（如含微信号广告引流）→ 发帖被拦、帖子/主题不落库、用户看到含分类与理由的中文提示、日志「驳回」；③ 超时/错误模拟或断网 → 放行且日志「错误放行」、不阻塞；④ 本地每日上限调小后第 N+1 条 → 放行且日志「超限放行」；⑤ 删除/清空官方 DeepSeek 连接 → 放行且日志「未配置放行」、管理页显示不可用原因；⑥ 管理员与版主发帖免审；⑦ 编辑旧帖不重审；⑧ 普通成员/游客访问 `/api/werden/admin/ai-review/*` 401/403；⑨ 管理员在官方 AI 页面可看到 systemFeature「Werden 内容合规审查」并调整连接/模型/官方限额；本页总开关同步其 enabled；⑩ 日志表 `forum_ai_review_log` 行数/字段与隐私（仅 admin 可读、excerpt ≤500 字）。回滚：重装 1.3.1（表可保留，旧版不读）或执行该迁移 down（删表并从 `flarum-ai.features` 摘除本 feature）。
- **待确认/已知边界**：触发仅覆盖新主题与新回复（编辑不重审）；未做「审核通过后再入队复核」或人工复审队列（用户要求为不合规直接驳回）；系统提示词/分类由模型按提示词判断，提示词可调；管理员与版主豁免；`/api/werden/admin/ai-review/*` 无独立限流（已有 Admin 组 + CSRF + 本地每日调用上限保护，模型调用本身还有官方 token 限额）；本地上限按 Asia/Shanghai 自然日，官方限额按 UTC 日/月（flarum/ai 原行为）。

## v1.3.1（W728，2026-12-28）：LESS 编译兼容 + /admin 入口置顶

线上 v1.3.0（W727）真实环境发现的两处问题的修复；页面、接口、权限（仅 Admin 组）、迁移与数据均不变，**无新迁移**。

- **`assets/wishes-progress.css` 5 处 `min(...)` 改为 Less 转义 `~"min(...)"`**（W727：Flarum 2.1 用 less.php 编译扩展 CSS，会把混合单位 CSS `min()` 当成 Less 内置函数求值并报 `incompatible types`，首次 `assets:publish` 失败；Server 已在线上安装目录热修并编译通过，源包未改）。位置：
  - `:root` 的 `--wp-panel-w: ~"min(400px, 25vw)"`（宽 25vw 上限）
  - 浮层/抽屉的 `max-width: ~"min(420px, calc(100vw - 32px))"`
  - `.wp-modal` 的 `width: ~"min(520px, 100%)"` 与 `max-height: ~"min(88vh, 820px)"`
  - `.wp-modal--wide` 的 `width: ~"min(880px, 100%)"`
  - Less 编译后原样输出为 CSS `min(...)`；前端 harness 在提供 CSS 时做 LESS 转义还原（等价编译产物），并新增静态断言：源 CSS 必须恰有 5 处 `~"min(`、不得有未转义的 `min(`/`max(`/`clamp(`。构建脚本 `build-extension-1.3.1.mjs` 同样带此检查，不会再产出有问题的 CSS。`assets/wishes-admin-page.css` 无 `min()/max()/clamp()` 函数调用。
- **`js/admin-nav.js` 注入位置改为侧栏顶部**：`#admin-navigation .Dropdown-menu` 里由 `appendChild`（W727 实测 1440×900 初始 y≈1783，需滚动到底才看见）改为 `insertBefore(a, menu.firstChild)`；重注入判断同时要求 `menu.firstElementChild === existing`，Mithril 重绘后仍保持在顶部。链接元素新增 `data-werden-admin-position="top"`。仅 admin 前端注入，`/admin/werden` 页面与权限（`isAdmin()`）不变。
- **版本与打包**：`composer.json` → **1.3.1**。打包基座仍为线上 v1.2.8 包（保留 `assets/forum.css`/头像/Logo/direct-login 前半段）；tracked 源覆盖本目录全部文件；`js/forum.js` 仍 = v1.2.8 direct-login + `\n;\n` + `js/wishes-progress.js`；`js/admin-nav.js`、`js/wishes-admin-page.js`、`views/admin-page.html`、`assets/wishes-*.css` 保持原路径。构建脚本改用 `deliverables/forum-wishes-progress-20261228/build-extension-1.3.1.mjs`（输出 `build/werden-science-theme-1.3.1/` + `package-build-1.3.1.json`）；旧 1.3.0 脚本与 1.3.0 zip 仅作历史记录保留。
- **验证**：包内 PHP lint 35/35；`verify-wishes.php` 109 PASS；前端 harness **41/41 PASS**（新增 CSS 转义静态断言 + 侧栏入口置顶/重绘后置顶断言）；OIDC 守卫/建号闸门/默认头像回归通过。本地未跑真实 less.php 编译（NOT_RUN，本机无 Flarum vendor 与 PHP less 编译器）；语法与 W727 线上已验证通过的 `~"min(...)"` 热修逐处一致，部署后由 Server 用 `assets:publish` 复核（`EXTERNAL_REQUIRED`）。
- **部署/回滚**：同 v1.3.0 流程（`composer require werden-science/theme:1.3.1` → `cache:clear` → `assets:publish` → 核对编译后 `forum.css` 含 `min(400px, 25vw)` 且无 LESS 报错、admin bundle 含 `werden-admin-nav-link` 且在侧栏顶部；无迁移、无数据变更）。回滚重装 1.2.8（新表可保留）或 1.3.0；若回装原始 1.3.0 包需再次应用 5 处 `min` 热修（或直接用 1.3.1）。

## v1.3.0（W722 + W726，2026-12-28）：愿望清单 + 开发进度（管理台在 Flarum /admin）

沿用 v1.2.8 的主题、OIDC 守卫、建号闸门与默认头像；在论坛新增「愿望清单」（左侧）+「开发进度」（右侧）两个浮层。视觉与交互以 `deliverables/forum-wishes-progress-20261228/prototype/index.html`（W721 最终版）为准：两侧贴边签条、面板 z-index 700 浮在按钮之上并盖住按钮、桌面面板宽 `min(400px, 25vw)`、≤1023.98px 底部抽屉、紧凑愿望卡片（常规单卡 69px）、搜索/钉住/分组折叠/多色分段进度条与图例/树状父子。

**W726 管理台位置（用户 12-28 拍板）**
- 管理台**只在 Flarum 原生 `/admin`**：新增页面 **`/admin/werden`**（`Extend\Routes('admin')->get('/werden', 'werden.admin.page', AdminPageController::class)`）。由 Flarum admin 中间件（RequireAdministrateAbility / StartSession / CSRF 等）保护，控制器内再强制 `User::isAdmin()`；**仅 Admin 组可见可用**。页面自包含：控制器读取并内联 `assets/wishes-progress.css` + `assets/wishes-admin-page.css` + `views/admin-page.html` + `js/wishes-admin-page.js`，注入 CSRF 与 `/api/werden` 基址，顶栏有「返回 Flarum 后台」「返回论坛」。功能：待审核（通过 / 拒绝并写理由）、愿望管理（改状态联动进度项、生成进度项、合并/取消合并）、开发进度条目（新增、大类/子项最多两级、编辑、删除大类级联子项）。
- **`/admin` 侧栏入口**：`Extend\Frontend('admin')->js(__DIR__ . '/js/admin-nav.js')`（admin 前端独立 bundle，只有一个 js 槽位；文件末尾 `module.exports = { extend: [] }`）。脚本在原生 `#admin-navigation` 的导航里注入「Werden 管理」链接 → `/admin/werden`（MutationObserver 在 SPA 重绘后重新补上）；仅 admin 前端加载，非管理员看不到。
- **论坛页面只保留快捷入口**：管理员在愿望清单头部看到「Werden 管理」链接（`<a href="{baseUrl}/admin/werden">`）；**不再有论坛内管理浮层/管理弹窗**，论坛前端也不再请求 `/admin/state`（论坛只读取公开愿望 + 本人待审，管理员在论坛上也只是普通用户视图 + 一个入口链接）。非管理员看不到入口。
- **权限**：管理接口与 `/admin/werden` 一律仅 Admin 组（`$actor->isAdmin()`）；不种子 `werden.wishes.manage` 权限，也不支持给非 Admin 组授权管理（W726）。登录用户可以提交/投票；游客只读。

- **新增 PHP**：`src/Wishes/{WishRules,WishException,WishStore,DbWishStore,WishService,WishServiceProvider}.php`、`src/Wishes/Api/WishesHandler.php` + 14 个 `*Controller.php`（含 `AdminPageController.php`）。
- **迁移**：`migrations/2026_12_28_000000_create_forum_wishes_tables.php`（`forum_wishes` / `forum_wish_votes`(PK wish_id+user_id) / `forum_progress_items`(parent_id 自引用、wish_id、position、seed_key)；全部 `hasTable` 幂等，down 逆序 drop）与 `migrations/2026_12_28_000001_seed_forum_wishes_progress_items.php`（只种子用户明确给的 6 条进度节点：大类「UI美化（第一批）」+ 4 子项 = 计划开发，另 1 条「其他待开发问题：…」= 还没排期；以 `seed_key` 幂等；不含权限行；W712/W718 的其他占位草稿不上线。down 只删 `seed_key` 行）。
- **接口**（`Extend\Routes('api')`，同源 `/api/werden/...`，复用 Flarum 认证/CSRF/actor 中间件）：
  - 公开只读：`GET /werden/wishes`（公开愿望 + 登录者自己的待审 `mine` + `meta.actor/today_count/day_limit`）、`GET /werden/progress`（全部节点 flat，按 position/id）。
  - 登录：`POST /werden/wishes`（标题 2–40、说明 4–80；服务端按 Asia/Shanghai 自然日校验每日 ≤3 条；初始 pending）、`POST|DELETE /werden/wishes/{id}/vote`（幂等；公开且未合并的愿望；每人每项一票）。
  - 管理员（**仅 `isAdmin()`**）：`GET /werden/admin/state`、`POST /werden/admin/wishes/{id}/approve`、`POST /werden/admin/wishes/{id}/reject`（理由必填 ≤120）、`PATCH /werden/admin/wishes/{id}`（改状态并事务内联动进度项：planned/in_progress/shipped → 创建/更新关联进度项；observing/rejected → 移除关联进度项及其子项）、`POST|DELETE /werden/admin/wishes/{id}/merge`（`merged_into_id` 保留数据、公开查询过滤）、`POST /werden/admin/progress`、`PATCH /werden/admin/progress/{id}`、`DELETE /werden/admin/progress/{id}`（父子最多两级：父项必须顶级；有子项的大类不能移动；禁止自引用；删除大类级联子项；改状态时关联愿望状态同步 done→shipped / in_progress→in_progress / planned|unscheduled→planned；删除关联项时 in_progress/shipped 的愿望退回 planned）。
  - 错误统一 `{ "error": "CODE", "message": "中文提示" }`；401 未登录、403 无管理权限（非 Admin 组，包括任何显式权限）、404 不存在/不可见、400 无效编号、422 业务校验（`DAILY_LIMIT`、`INVALID_TITLE`、`INVALID_DESCRIPTION`、`INVALID_REASON`、`INVALID_STATUS`、`INVALID_PARENT`、`PARENT_NOT_ALLOWED`、`INVALID_MERGE`、`PROGRESS_NOT_FOUND`）。
- **前端文件**：`assets/wishes-progress.css`（自原型移植，约 47 KB，全部 `#wp-root` 作用域）；`js/wishes-progress.js`（原生 IIFE：仅论坛浮层 + 提交弹窗 + 管理员快捷链接，不含管理台代码；写请求带 `X-CSRF-Token`，读 `flarum.core.app.session.csrfToken` 并接受响应头轮换）；`views/admin-page.html`（`/admin/werden` 模板）；`assets/wishes-admin-page.css`（后台页布局）；`js/wishes-admin-page.js`（`/admin/werden` 页面脚本）；`js/admin-nav.js`（admin 侧栏入口注入，带 `module.exports = { extend: [] }`）。`extend.php` 仍只对 forum 调一次 `->css(forum.css)->css(wishes-progress.css)->js(js/forum.js)`。
- **v1.3.0 打包（重要）**：Flarum 2.1 的 `Extend\Frontend::js()` 只有一个槽位，不能给 `wishes-progress.js` 再调一次 `->js()`（会覆盖 `js/forum.js`）；admin 前端同样是独立单槽位（`js/admin-nav.js`，不需要与 forum 合并）。打包步骤：
  1. 复制线上 v1.2.8 主题包为 `werden-science-theme-1.3.0`（保留 `assets/forum.css`、`assets/avatars/**`、`assets/logo-*.png`、`js/forum.js` = v1.2.8 direct-login）。
  2. 用本目录 tracked 源覆盖：`composer.json`(1.3.0)、`extend.php`、`README.md`、`src/**`、`tests/**`、`migrations/**`（含改名后的 `2026_12_28_000001_seed_forum_wishes_progress_items.php`，**不含旧权限迁移**）、`views/admin-page.html`、`assets/wishes-progress.css`、`assets/wishes-admin-page.css`、`js/wishes-progress.js`、`js/wishes-admin-page.js`、`js/admin-nav.js`。
  3. 生成单一 `js/forum.js` = 旧 `js/forum.js`（direct-login）`\n;\n` + `js/wishes-progress.js`；随后从包中移除 `js/wishes-progress.js`（已合并；`module.exports = { extend: [] }` 仍在 `js/forum.js` 前半段）。`js/admin-nav.js`、`js/wishes-admin-page.js` 保留各自文件名（`extend.php` / `AdminPageController` 按此路径读取）。
  4. 校验：`composer.json` version = 1.3.0；`js/forum.js` 同时含 `werden-login-intent` 与 `__werdenWishesBooted`、且不含管理台 `data-admin-` 代码；`assets/forum.css` 与 v1.2.8 逐字节一致；`views/admin-page.html`、`assets/wishes-admin-page.css`、`js/wishes-admin-page.js`、`js/admin-nav.js` 存在。
  - 仓库外一键脚本：`deliverables/forum-wishes-progress-20261228/build-extension-1.3.0.mjs`（生成 `build/werden-science-theme-1.3.0/` 与 `package-build-1.3.0.json`），zip 用 `Compress-Archive` 生成 `dist/werden-science-theme-1.3.0.zip`。
- **测试**：
  - `php tests/verify-wishes.php`：独立 PHP（无需 Flarum/DB）：stub Flarum/PSR/Laminas + 内存 `WishStore`（含事务回滚），109 条断言覆盖规则、权限、提交/每日 3 条（含 Asia/Shanghai 日界）、待审私有、投票/取消幂等、审核/拒绝、状态↔进度联动、合并/取消合并、进度树（两级/防环/父项约束/级联删除/关联愿望回退）、DTO 形状与 HTTP handler 状态码；其中显式断言：**非 Admin（即使带 `werden.wishes.manage` 权限）访问 admin 接口 → 403**。
  - `node forum-theme/tools/verify-wishes-frontend.mjs`：无头 Chrome + `tests/frontend/harness.html`（论坛，mock `/api/werden` 同契约并校验 `X-CSRF-Token`）+ 动态拼装的 `/admin-harness.html`（用真实 `views/admin-page.html` + 资源内联，模拟 `AdminPageController` 输出）：39 条断言。覆盖：boot/自动展开/面板 z-index 700 盖住按钮/宽 25vw/多色条与图例/树折叠/分组折叠/卡片紧凑 69px/说明展开/投票 POST+DELETE/搜索/提交/游客只读；论坛管理员只出现「Werden 管理」快捷链接（href `/admin/werden`）、无管理弹窗、且论坛不请求 `/admin/state`；`/admin/werden` 页面 shell（三个标签、待审 3 条）、拒绝空理由被拦、带理由拒绝、通过、愿望状态保存并联动进度项、合并/取消合并、进度树新增子项/改状态/删除；`js/admin-nav.js` 在 `#admin-navigation` 注入 `#werden-admin-nav-link`（href `/admin/werden`、含「Werden 管理」）并导出 `extend: []`；手机抽屉。
  - 原有 `verify-oidc-email-guard.php`、`verify-oidc-registration-gate.php` 保持 ALL PASS；`verify-default-avatars.php` 需在含 `assets/avatars/**` 的打包目录运行。
- **回滚**：重装 `werden-science-theme-1.2.8.zip` + `cache:clear` + `assets:publish`。新表与种子数据可保留（旧版不读取）；如需彻底回滚数据库，先备份再执行两迁移 `down`（先删 `seed_key` 行，再 drop 三张表；会丢失愿望/进度数据）。`/admin/werden` 与侧栏入口随扩展代码一同消失，无需清理其他配置。
- 其余 v1.2.8 说明如下（历史记录保留）。

> v1.2.8 基线 = 线上 v1.2.6 的 CSS/JS（只走科研账号；登录/回复/发起讨论直跳 Keycloak；注册入口隐藏），仅新增 PHP（守卫 + 方案 B 建号闸门）。v1.2.7（本地注册/本地登录）已按用户 2026-12-26 23:37 决定弃用，不再进入线上。

- 包名：`werden-science/theme`；Flarum 扩展 ID：`werden-science-theme`
- 入口 `extend.php`：
  - `Extend\Frontend('forum')->css(__DIR__.'/assets/forum.css')->js(__DIR__.'/js/forum.js')`（CSS 为合并单文件，tokens 在前，无运行时 `@import`；`js/forum.js` 为 v1.2.6 直接登录/bfcache 修复脚本，原样来自 `forum-theme/theme/direct-login.js`，普通 IIFE，不依赖 webpack / import）
  - `Extend\Theme()->logo(__DIR__.'/assets/logo-light.png')->logoDarkMode(__DIR__.'/assets/logo-dark.png')`
  - `Extend\User()->avatarDriver('werden-science-default', DefaultAvatarDriver::class)`：核心支持的 avatar driver；核心 `User::getAvatarUrlAttribute()` 仅在原始 `avatar_url` 为空时调用它，因此上传头像自动优先，不写数据库。
  - `Extend\ApiResource(UserResource::class)->fields(UserAvatarFields::class)`：额外输出只读布尔字段 `usesDefaultAvatar`。
  - `Extend\ServiceProvider()->register(GuardServiceProvider::class)`（v1.2.8）：把容器里的 `Flarum\Forum\Auth\ResponseFactory` 绑定到 `WerdenScience\Theme\Oidc\GuardedResponseFactory`，在 OIDC 回调中拦截「邮箱已属于既有 Flarum 账号」的首次登录/注册。
  - `Extend\ApiResource(UserResource::class)->endpoint(Create::class, …)`（v1.2.8 方案 B）：把 `POST /api/users`（含 `/register` 内部转发）Create 端点的 `visible` 闭包替换为 `OidcRegistrationGate::allows($context)`——`allow_sign_up=0` 时，除管理员与「携带有效 `oidc-*` registration token」的请求外一律拒绝。
- 默认头像（规范：`forum-theme/docs/default-avatars.md` v1）：
  - 输入 `werden-forum-avatar:v1:<userId>` → 32-bit FNV-1a → `hash % 16` → 16 张墨线头像文件名之一。
  - 图片随扩展发布：`assets/avatars/v1/{128,256}/<name>.png`，公开路径 `/assets/extensions/werden-science-theme/avatars/v1/{128,256}/<name>.png`；API `avatarUrl` 使用 256 档（绝对同源 URL）。
  - 需要将 Flarum 设置 `avatar_driver=werden-science-default`（部署时设置；停用扩展时恢复 `default`）。
  - 校验脚本：`php tests/verify-default-avatars.php`（无需 Flarum/DB）。
- 后台配置（主色、欢迎文案、OIDC 按钮、标签、`avatar_driver`）见线上部署记录与 `forum-theme/README.md`。
- 主题 CSS + JS 说明：v1.2.2 更新 `assets/forum.css`（由 `forum-theme/theme/forum-tokens.css` + 去掉 `@import` 的 `forum.css` 合并，参考合并稿见 `deliverables/forum-account-20261225/forum-theme-v1.2-preview/forum.css.v1.2.2-merged.css`，37,372 bytes）并新增 `js/forum.js`（直接登录脚本，4,214 bytes）：
- **v1.2.8（Chief W514：邮箱冲突守卫 + 方案 B「仅 OIDC 建号闸门」合并版；基线 = v1.2.6 CSS/JS）**：
  - **A. 邮箱冲突守卫**（`src/Oidc/GuardServiceProvider.php` 绑定 `Flarum\Forum\Auth\ResponseFactory` → `GuardedResponseFactory`）：
    - 规则：同一 email 已在 Flarum 存在、且未绑定当前 Keycloak `sub` 时，首次 OIDC 登录/注册必须拒绝并提示联系管理员（`hello@werdenai.com`）；不按 email 自动关联/接管既有账号，也不新建同邮箱重复账号。
    - 原因：Flarum 2.1 的 `ResponseFactory::findUserToLink()` 会用可信邮箱（`provideTrustedEmail`）找到既有 Flarum 用户并直接写入 `login_providers` 后登录；floxum-oidc 在 `email_verified=true`（或 `trust_unverified_email` 且无 `email_verified` 声明）时走这条自动关联路径。
    - 覆盖 `make()`：非 `oidc-*` provider 或 provider+sub 已绑定 → 原样交给 Flarum；provider+sub 未绑定且 IdP 声明邮箱（可信或仅建议，大小写不敏感）已属于某个 Flarum 账号 → 直接返回 **HTTP 409** 独立提示页（不写 `login_providers`、不建用户、不调用父类 `findUserToLink`；文案「该邮箱已注册论坛账号」「请…使用原先登录该论坛账号的方式登录」「联系管理员 hello@werdenai.com」+「返回论坛」站内相对链接；v1.2.8 起文案不再提「本地账号」，因为论坛自 v1.2.6 已只走科研账号）；新邮箱 → 原样交给 Flarum 走注册流程（`_flarum_auth` → SignUpModal）。
  - **B. 仅 OIDC 建号闸门（方案 B）**（`src/Oidc/OidcRegistrationGate.php` + `extend.php` 的 `ApiResource(UserResource::class)->endpoint(Create::class, …)`）：
    - 保留 `allow_sign_up=0`：游客 `POST /api/users`（含 `/register` 的内部转发、带伪造/过期/已消费 token）仍 403、`GET /register` 405；管理员始终可建用户（原逻辑）。
    - 仅当请求 body 的 `data.attributes.token` 是「`RegistrationToken::validOrFail` 通过（存在、<24h、未消费）且 `provider` 以 `oidc-` 开头」的令牌时，Create 端点才对游客可见。令牌由 Flarum 在 floxum-oidc 完成 ID Token 验签（签名/iss/aud/nonce/PKCE）后签发（40 位随机、入库、24h、建号成功即删），不是可伪造的请求头/query；Gate 只读 body 的 `data.attributes.token`。
    - 建号后的原生流程不变：`applyToken()` 写 user_attributes、trusted email → `activate()`（`is_email_confirmed=true`）、`fulfillToken()` 写 `login_providers(provider='oidc-werden', identifier=sub)` 并删除 token；同 sub 再登录由 `LoginProvider::logIn` 直接命中、不建新号。OIDC 建的账号**没有本地密码**（Flarum 给随机占位哈希），因此 `POST /login`（本地密码登录）对它无效；管理员 id 15 的本地密码保留作应急（Chief 决定不禁用 `/login`）。
    - 攻击面/边界：并发消费同一 token 非原子（上游行为，需已持有效 token，概率极低，列为残余风险）；令牌仅出现在回跳 URL 的 `_flarum_auth` 参数（floxum JS 立即 `replaceState` 清除），`/api/registration-token` 用 POST body。
    - 与守卫的衔接：守卫在前（OIDC 回调层，拦截同邮箱接管、不给冲突邮箱签发 token）→ Gate 在后（建号端点层，只认有效 OIDC token）→ Flarum 原生建号。
  - 校验（独立 PHP，无需 Flarum/DB）：`php tests/verify-oidc-email-guard.php`（stub 复刻 Flarum 2.1 `ResponseFactory` 语义，9 组场景 + 文案断言）与 `php tests/verify-oidc-registration-gate.php`（stub 复刻 `Context`/`RegistrationToken`/`app()`，覆盖 allow_sign_up/admin/空与畸形 body/未知、过期、已消费、非 oidc token/令牌位置/存储异常 fail-closed 等）。
  - 回滚：重装 `werden-science-theme-1.2.6.zip` + 清缓存/发布资源 → 回到「`allow_sign_up=0` 全部游客建号被拒（含 OIDC 首登 403）」、无冲突提示页；无 DB 迁移、无设置变更、无需改 floxum-oidc 或 Flarum 核心。
  - 前端/样式（CSS、`js/forum.js`）、头像、Logo 与 **v1.2.6** 逐字节相同（线上 `forum.css?v=d942156e`、`forum.js?v=ffe8f764` 不变）；`composer.json` 依赖未变，仅 version → 1.2.8。
- **v1.2.4（W333：bfcache 返回后登录入口静默 + 登录后恢复原始操作）**：
  - 修复：游客点「发起讨论」→ 跳 Keycloak → 浏览器「后退」返回时，页面从 bfcache 恢复但仍带着 `<html>` 上的 `ws-oidc-redirecting` 与模块内 `redirecting=true`，`.ModalManager/.Modal-backdrop` 被 CSS 永久隐藏、`go()` 又直接 `return`，因此所有需要登录的入口都点了没反应。
  - 现在：`pagehide` 时还原跳转态（写入 bfcache 的是干净页面）；`pageshow(persisted)` 时再还原并重启 observer；`go()` 增加 8 秒看门狗（导航被阻止/中断时自动恢复可点击）。
  - 游客点击「发起讨论」（首页、标签页、移动端头部同一 `.IndexPage-newDiscussion` 按钮）在捕获阶段直接拦下，不再先开隐藏登录弹窗；意图写入 `sessionStorage['werden-login-intent']`（10 分钟有效），登录成功回到原页且 `app.session.user` 可用时自动点一次该按钮打开编辑器（恢复原操作）；未登录/取消登录不自动触发并清掉意图。
  - 登录按钮、`.LogInModal` observer、`module.exports = { extend: [] }` 模块导出、CSS 均保持不变；未改头像/Logo/设置/`composer.json` 依赖（仅 version → 1.2.4）。
  - **v1.2.3（模块导出修复）**：`js/forum.js` 更新为修复后的 `theme/direct-login.js`（4,864 bytes），末尾增加 Flarum 2.1 扩展模块导出：`if (typeof module !== "undefined" && module && !module.exports) { module.exports = { extend: [] }; }`。修复 v1.2.2（已回滚、不可复用）普通 IIFE 未赋值 `module.exports` 导致 `flarum.extensions['werden-science-theme']=undefined`、`bootExtensions` 读 `undefined.extend` 抛 TypeError 的线上启动事故；直接登录行为逻辑不变。
  - **v1.2.2（直接登录）**：`js/forum.js` 在捕获阶段拦截 `.item-logIn button, .item-logIn a` 点击，并用 `MutationObserver` 监听 `.LogInModal` 出现 → `preventDefault/stopPropagation/stopImmediatePropagation` → 给 `<html>` 加 `ws-oidc-redirecting` → 整页跳 `baseUrl + /auth/oidc?provider=werden&returnTo=<encodeURIComponent(pathname + search)>`；防重入、只认 `.LogInModal`（不拦截注册确认等 modal）；CSS 新增 `html.ws-oidc-redirecting .ModalManager, html.ws-oidc-redirecting .Modal-backdrop { display: none !important; }` 隐藏跳转等待期遮罩；脚本未加载时 v1.2.1 单按钮弹窗仍可兜底。
  - **v1.2.1**：登录弹窗隐藏本地管理员表单（`.LogInModal .Modal-body > .Form { display: none; }`，不显示/不占位/不可聚焦）；`.Modal-body` padding 收紧（`18px 22px`）、`.LogInButtons .LogInButton { margin-bottom: 0; }`、OIDC 按钮 `align-items: center; margin: 0`；登录弹窗只留「登录」标题 + 「使用 Werden 科研账号登录」+ 关闭。配合线上已删除本地管理员账号（本地无兜底）。
  - v1.2.0：讨论列表纸面卡片（`.DiscussionList:not(.DiscussionList--searchResults)` 作用域，卡面/边线/圆角/头像/徽标/标题/作者日期/两行摘要槽位/回复数与标签）；讨论详情顶部纸底刊头（`.Hero .DiscussionHero-title`、标签胶囊、3px 双线；右侧时间线未改）；
  - 保留 v1.1.1 的 LESS 斜杠修复：`grid-column-start: 1; grid-column-end: -1` 两处、`--ws-overlay` 两处逗号 `rgba(...)`；合并 CSS 无 `@import`、无值内 `/`；`forum-tokens.css` 未变；
  - v1.2.2 新增 `js/forum.js` 并在 `extend.php` 的论坛入口注册 `->js(...)`；v1.2.3 仅更新 `js/forum.js` 的 `module.exports` 导出；v1.2.4 修复 bfcache 返回后的静默并补登录后恢复「发起讨论」；v1.2.5 修复 bfcache 恢复时残留登录弹窗导致后退又弹回 Keycloak；v1.2.6 补上 Flarum 异步关弹窗的时序（恢复时不因已存在弹窗再跳、250ms 补关）；未改头像逻辑/Logo/设置/`composer.json` 依赖（version 1.2.6）；v1.2.7 恢复本地注册/本地登录并保留 OIDC（version 1.2.7）。
- 历史说明（v1.1.1 已包含在 v1.2.3 中）：修复 Flarum 的 LESS 编译把 CSS 斜杠当除法的两类线上问题：
  - 登录弹窗 `.LogInModal .Modal-body > .Form::before` 与 `.Form-group:nth-child(3)` 的 `grid-column` 斜杠简写被算成单值 `-1`，网格变 4 列、管理员表单被挤坏（「用户名或邮箱」截断、说明文字飘右、记住登录挤在同一行）。改为 `grid-column-start: 1; grid-column-end: -1;` 长写 + `text-align: start`。
  - `--ws-overlay` 的 `rgb(a b c / x)` 被算坏（实测线上 `rgb(26 35 90.90909091)`），改为 `rgba(...)` 逗号写法。
  - v1.2.0 已合入 `forum-theme/theme/` 的列表卡片与详情顶部改版；v1.2.1 隐藏登录弹窗本地管理员表单；v1.2.2 新增直接登录脚本并将登录按钮 / 游客动作直接整页跳转到 Werden 科研账号登录页；v1.2.3 补齐 Flarum 2.1 模块导出（`module.exports = { extend: [] }`）；v1.2.4 修复 bfcache 返回后的登录入口静默，并在登录成功后恢复原「发起讨论」操作；不含头像/Logo/设置变更。
