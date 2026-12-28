# werden-science/theme

Werden Science 社区 Flarum 2.1 主题扩展「期刊目次」+ 默认头像 + OIDC 邮箱冲突守卫 + 仅 OIDC 建号闸门 + **愿望清单 / 开发进度（v1.3.0）**。

## v1.3.0（W722，2026-12-28）：愿望清单 + 开发进度

沿用 v1.2.8 的主题、OIDC 守卫、建号闸门与默认头像；新增「愿望清单」（左侧）+「开发进度」（右侧）两个论坛内浮层。视觉与交互以 `deliverables/forum-wishes-progress-20261228/prototype/index.html`（W721 最终版）为准：两侧贴边签条、面板 z-index 700 浮在按钮之上并盖住按钮、桌面面板宽 `min(400px, 25vw)`、≤1023.98px 底部抽屉、紧凑愿望卡片（常规单卡 69px）、搜索/钉住/分组折叠/多色分段进度条与图例/树状父子。

- **新增 PHP**：`src/Wishes/{WishRules,WishException,WishStore,DbWishStore,WishService,WishServiceProvider}.php`、`src/Wishes/Api/*Controller.php`（14 个 handler 继承 `WishesHandler`）。
- **迁移**：`migrations/2026_12_28_000000_create_forum_wishes_tables.php`（`forum_wishes` / `forum_wish_votes`(PK wish_id+user_id) / `forum_progress_items`(parent_id 自引用、wish_id、position、seed_key)；全部 `hasTable` 幂等，down 逆序 drop）与 `migrations/2026_12_28_000001_seed_forum_wishes_progress_and_permission.php`（权限 `werden.wishes.manage` → admin 组 id 1；只种子用户明确给的 6 条进度节点：大类「UI美化（第一批）」+ 4 子项 = 计划开发，另 1 条「其他待开发问题：…」= 还没排期；以 `seed_key` 幂等；W712/W718 的其他占位草稿不上线。down 只删 `seed_key` 行与权限）。
- **路由**（`Extend\Routes('api')`，同源 `/api/werden/...`，复用 Flarum 认证/CSRF/actor 中间件）：
  - 公开只读：`GET /werden/wishes`（公开愿望 + 登录者自己的待审 `mine` + `meta.actor/today_count/day_limit`）、`GET /werden/progress`（全部节点 flat，按 position/id）。
  - 登录：`POST /werden/wishes`（标题 2–40、说明 4–80；服务端按 Asia/Shanghai 自然日校验每日 ≤3 条；初始 pending）、`POST|DELETE /werden/wishes/{id}/vote`（幂等；公开且未合并的愿望；每人每项一票）。
  - 管理员（`werden.wishes.manage` 或 `isAdmin()`）：`GET /werden/admin/state`、`POST /werden/admin/wishes/{id}/approve`、`POST /werden/admin/wishes/{id}/reject`（理由必填 ≤120）、`PATCH /werden/admin/wishes/{id}`（改状态并事务内联动进度项：planned/in_progress/shipped → 创建/更新关联进度项；observing/rejected → 移除关联进度项及其子项）、`POST|DELETE /werden/admin/wishes/{id}/merge`（`merged_into_id` 保留数据、公开查询过滤）、`POST /werden/admin/progress`、`PATCH /werden/admin/progress/{id}`、`DELETE /werden/admin/progress/{id}`（父子最多两级：父项必须顶级；有子项的大类不能移动；禁止自引用；删除大类级联子项；改状态时关联愿望状态同步 done→shipped / in_progress→in_progress / planned|unscheduled→planned；删除关联项时 in_progress/shipped 的愿望退回 planned）。
  - 错误统一 `{ "error": "CODE", "message": "中文提示" }`；401 未登录、403 无管理权限、404 不存在/不可见、400 无效编号、422 业务校验（`DAILY_LIMIT`、`INVALID_TITLE`、`INVALID_DESCRIPTION`、`INVALID_REASON`、`INVALID_STATUS`、`INVALID_PARENT`、`PARENT_NOT_ALLOWED`、`INVALID_MERGE`、`PROGRESS_NOT_FOUND`）。
- **前端**：样式 `assets/wishes-progress.css`（自原型移植，约 47 KB，全部 `#wp-root` 作用域，`Extend\Frontend('forum')->css()` 追加）；脚本 `js/wishes-progress.js`（原生 IIFE，数据走同源 `/api/werden/...`，写请求带 `X-CSRF-Token`，兼容 Flarum 2 的 `flarum.core.app.session.csrfToken`；含管理台三个标签页：待审核 / 愿望管理 / 开发进度条目）。`extend.php` 仍只调一次 `->css(forum.css)->css(wishes-progress.css)->js(js/forum.js)`。
- **v1.3.0 打包（重要）**：Flarum 2.1 的 `Extend\Frontend::js()` 只有一个槽位，不能给 `wishes-progress.js` 再调一次 `->js()`（会覆盖 `js/forum.js`）。打包步骤：
  1. 复制线上 v1.2.8 主题包为 `werden-science-theme-1.3.0`（保留 `assets/forum.css`、`assets/avatars/**`、`assets/logo-*.png`、`js/forum.js` = v1.2.8 direct-login）。
  2. 用本目录 tracked 源覆盖：`composer.json`(1.3.0)、`extend.php`、`README.md`、`src/**`、`tests/**`、`migrations/**`、`js/wishes-progress.js`、`assets/wishes-progress.css`。
  3. 生成单一 `js/forum.js` = 旧 `js/forum.js`（direct-login）`\n;\n` + `js/wishes-progress.js`；随后可从包中移除 `js/wishes-progress.js`（组合脚本已包含全部代码，`module.exports = { extend: [] }` 仍在文件中、位于前半段）。
  4. 校验：`composer.json` version = 1.3.0；`js/forum.js` 同时含 `werden-login-intent` 与 `__werdenWishesBooted`；`assets/forum.css` 与 v1.2.8 逐字节一致。
  - 仓库外已提供脚本：`deliverables/forum-wishes-progress-20261228/build-extension-1.3.0.mjs`（一键生成 `build/werden-science-theme-1.3.0/` 与 `package-build-1.3.0.json`），zip 用 `Compress-Archive` 生成 `dist/werden-science-theme-1.3.0.zip`。
- **测试**：
  - `php tests/verify-wishes.php`：独立 PHP（无需 Flarum/DB）：stub Flarum/PSR/Laminas + 内存 `WishStore`（含事务回滚），109 条断言覆盖规则、权限、提交/每日 3 条（含 Asia/Shanghai 日界）、待审私有、投票/取消幂等、审核/拒绝、状态↔进度联动、合并/取消合并、进度树（两级/防环/父项约束/级联删除/关联愿望回退）、DTO 形状与 HTTP handler 状态码。
  - `node forum-theme/tools/verify-wishes-frontend.mjs`：无头 Chrome + `tests/frontend/harness.html` + mock `/api/werden`（同契约、校验 `X-CSRF-Token`）：31 条断言覆盖 boot/自动展开/面板 z-index 700 盖住按钮/宽 25vw/多色条与图例/树折叠/分组折叠/愿望卡片紧凑 69px/说明展开/投票 POST+DELETE/搜索/提交/游客只读/管理台批准与进度树新增/手机抽屉。
  - 原有 `verify-oidc-email-guard.php`、`verify-oidc-registration-gate.php` 保持 ALL PASS；`verify-default-avatars.php` 需在含 `assets/avatars/**` 的打包目录运行。
- **回滚**：重装 `werden-science-theme-1.2.8.zip` + `cache:clear` + `assets:publish`。新表与种子数据可保留（旧版不读取）；如需彻底回滚数据库，执行迁移 down（先删 `seed_key` 行与权限，再 drop 三张表——会丢失愿望/进度数据，须先备份）。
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
