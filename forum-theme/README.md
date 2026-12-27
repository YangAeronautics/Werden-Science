# Werden Science 社区 · 本地主题工作目录

论坛主题「期刊目次」的本机工作区。暖纸底、宋体标题、钴蓝点缀；讨论列表是纸面卡片（v1.2 起），讨论详情顶部是纸底刊头，`/tags` 的「栏目」页保留点状引线。

- 线上论坛：<https://community.werdenai.com>（Flarum 2.1.0，`/opt/flarum`，服务器 `zhunxing-prod-01`）
- 交付物位置：上线记录、验收报告与截图证据在仓库根的 `deliverables/forum-account-20261225/`（按 `.gitignore` 约定仅保留在本机，不入库）；仓库内只维护主题源码、预览与工具。仓库级基线说明见 [`docs/architecture/forum-and-community.md`](../docs/architecture/forum-and-community.md)。
- 当前状态：**已部署到线上（2026-12-25）**。扩展包 `werden-science/theme` 线上现为 **v1.2.6**（2026-12-26 01:45 上线；v1.2.4 01:36 上线修复 W333——游客点「发起讨论」→ Keycloak → 浏览器「后退」返回时 bfcache 残留 `html.ws-oidc-redirecting` + `redirecting=true` 导致所有登录入口静默；同时游客点「发起讨论」在捕获阶段直接跳转并把意图存 sessionStorage，登录成功回原页后自动打开编辑器。v1.2.5/v1.2.6 补修回复等经 Flarum `.LogInModal` 入口跳 Keycloak 后浏览器「后退」被弹回 Keycloak（bfcache 恢复时残留弹窗 + `app.modal.close()` 异步重绘时序）；记录见 `deliverables/forum-account-20261225/forum-guest-click-bug-20261226/`、`forum-theme-v1.2.4-deploy-20261226.md` / `forum-theme-v1.2.5-deploy-20261226.md` / `forum-theme-v1.2.6-deploy-20261226.md`；直接登录：页头/抽屉登录与游客动作触发的 `.LogInModal` 直接整页跳 `https://accounts.werdenai.com/...`；v1.2.1 隐藏登录弹窗本地管理员表单 + v1.2.0 的列表纸面卡片、详情纸底刊头继续生效；Server 记录见 `deliverables/forum-account-20261225/forum-theme-v1.2.3-deploy-20261225.md`、v1.2.1 记录见 `deliverables/forum-account-20261225/forum-theme-v1.2.1-deploy-20261225.md`、v1.2.0 记录见 `deliverables/forum-account-20261225/forum-theme-v1.2-deploy-20261225.md`；v1.2.2 因普通 IIFE 缺 `module.exports` 导致 `bootExtensions` 报错已回滚，记录见 `deliverables/forum-account-20261225/forum-theme-v1.2.2-deploy-20261225.md`），并已启用 `fof/synopsis` 2.0.1 提供列表摘要（普通帖子也会出现 `.item-excerpt`，本主题 CSS 已适配）。v1.1.0 的 16 张墨线默认头像保留（规范见 `docs/default-avatars.md`），线上「已解决」标签实际 id=7（`.item-tag7` 已对齐）。本地 `theme/` 与线上一致（**v1.2.6**：`direct-login.js` 保留 `module.exports = { extend: [] }`，`js/forum.js` 为 12,054 bytes、SHA-256 `76610530…`；线上 `forum.js?v=ffe8f764`、`forum.css?v=d942156e`）。线上本地管理员账号已删除（`werdenadmin`、`werden_smoke`），官方管理员为 `admin@werdenai.com`（记录 `deliverables/forum-account-20261225/official-admin-account-20261225.md`）。预览页面见 `preview/pages/`，截图见 `preview/screenshots/v12-*.png`，交付说明见 `deliverables/forum-account-20261225/forum-theme-v1.2-preview/`。历史：v1.0.0 主题部署见 `deliverables/forum-account-20261225/forum-theme-deploy-20261225.md`；v1.1.0 默认头像见 `forum-avatar-deploy-20261225.md`；v1.1.1 LESS 斜杠热修见 `forum-theme-hotfix-1.1.1-20261225.md`。

## 目录

```
forum-theme/
├─ theme/
│  ├─ forum-tokens.css      设计令牌：唯一放色值 / 字体 / 尺寸的地方（浅色、深色、两种高对比）
│  ├─ forum.css             针对 Flarum 2.1 真实 DOM 的主题样式（改这里）
│  ├─ direct-login.js       v1.2.2 直接登录：登录按钮 / 游客动作触发的 .LogInModal → /auth/oidc 直跳（Server 打包为扩展 js/forum.js）
│  └─ assets/               Logo 浅色 / 深色两版（来自 docs/assets/brand/lockup）
├─ preview/
│  ├─ index.html            打开它 → 跳到 pages/index.html
│  ├─ pages/*.html          渲染好的真实 Flarum 页面（首页、游客、空态、登录弹窗、编辑器、版块页、单个版块、讨论详情 detail.html）
│  ├─ site.json             预览用的后台配置（欢迎文案、Logo、主色、登录按钮色、标签颜色）
│  ├─ preview-switch.js     预览专用：地址后加 ?theme=dark 等切换显示模式
│  ├─ assets/               线上抓下来的 Flarum 基础 CSS 与图标字体
│  └─ screenshots/          live-*：线上默认主题；v2-*：上一版目次条目；v12-*：当前 v1.2（卡片 / 详情顶部 / 登录）
├─ tools/
│  ├─ render.mjs            用线上真实 forum.js + 示例数据在本机渲染页面，输出 preview/pages
│  ├─ capture-previews.mjs  用无头 Chrome 截 preview/pages 的浅/深/高对比/移动端图 + probe-report-v12.json
│  ├─ test-direct-login.mjs 无头 Chrome 验直接登录（点击 / baseUrl / observer / 非登录 modal / 降级）+ direct-login-test-report.json
│  ├─ sample-data.mjs       示例版块、用户、帖子（只用于预览；头像用主题的 16 张默认头像）
│  └─ base-payload.json / rev-manifest.json   从线上首页取的启动数据（邮箱、令牌已替换）
├─ live/actual-20261225/    线上原始页面、截图与 Flarum 前端脚本（js/）
├─ docs/flarum-design.md    完整设计规范 / 背景参考
├─ archive/                 theme-v1（上一版主题 CSS）、preview-v1（上一版静态快照）、concept-v1（早期概念稿）
└─ ego/                     早期采集脚本
```

## 怎么看、怎么改

1. 双击 `preview/index.html`。各页面在 `preview/pages/`；地址后加 `?theme=dark`、`?theme=light-hc`、`?theme=dark-hc` 看其他显示模式。
2. 改 `theme/forum.css` 或 `theme/forum-tokens.css` 后**刷新页面**即可，不用重新渲染。
   - 颜色只写进 `forum-tokens.css`，`forum.css` 里只用 `var(--ws-*)`。
   - 选择器以 Flarum 2.1 实际 DOM 为准；DOM 可以在 `preview/pages/*.html` 里直接搜。
3. 改了 `preview/site.json`（后台配置）或 `tools/sample-data.mjs`（示例帖子）后，重新渲染：

   ```
   node tools/render.mjs
   ```

   需要本机有 Chrome 或 Edge 和 Node 22+。第一次打开编辑器时会从线上取一次 Flarum 的编辑器分块，缓存到 `live/actual-20261225/js/chunks/`。
   渲染器通过环境变量 `OIL_CHROME_LIB` 指定 oil-ui 的 `scripts/chrome.mjs` 来启动浏览器（必填，未设置会直接报错退出）。
4. 重新截图（浅色 / 深色 / 高对比 / 390 宽手机；写入 `preview/screenshots/v12-*.png` 与 `probe-report-v12.json`）：

   ```
   node tools/capture-previews.mjs
   ```

   改 `tools/render.mjs` 的 `PAGES` 后可加新页面；`detail.html` 用的是 `PAGES` 里的 `detail` + `render.mjs` 内置的 3 楼示例帖。
5. 验直接登录脚本（预览页是静态快照，脚本由测试服务注入）：

   ```
   node tools/test-direct-login.mjs
   ```

   检查：点击 `.item-logIn button` → `/auth/oidc?provider=werden&returnTo=…`；`flarum.core.app.forum.attribute('baseUrl')` 可用时用带 `baseUrl` 的绝对地址；动态插入 `.LogInModal` → `html.ws-oidc-redirecting` + `.ModalManager/.Modal-backdrop` 隐藏 + 跳转；`.ConfirmModal` 不触发；不加载脚本时单按钮弹窗仍正常。输出 `preview/screenshots/direct-login-test-report.json` 与 `v122-direct-login-*.png`。

## 陷阱：Flarum 用 LESS 编译主题，会把样式里的 `/` 当除法

Flarum 打包主题时用 LESS 编译 `forum.css`（`forum-tokens.css` 被 `@import` 后一起编译），LESS 在值里遇到 `/` 会先按除法算，再输出 CSS。本地预览直接加载源 CSS、浏览器能正确解析，所以**这两种写法本地看不出来，只有打包/上线后才会坏**：

- **跨列不要写简写**：`grid-column: 1 / -1` 会被算成 `grid-column:-1`，网格列定义随之失效。登录弹窗的本地账号表单曾因此变成 4 列（`50.75px 50.75px 52px 137.5px`）、输入框被挤到只剩几个字宽。跨列请写长写：`grid-column-start: 1; grid-column-end: -1;`。v1.2.1 已把该本地表单整块隐藏，但这两处长写规则仍留在 `theme/forum.css` 里，作为写法回归的防线（不要改回斜杠简写，也不要删掉后与旧版本混淆）。
- **半透明色不要写斜杠**：`rgb(26 35 50 / 0.55)` 会被算成实色 `rgb(26 35 90.90909091)`，弹窗遮罩失去透明。请写逗号形式：`rgba(26, 35, 50, 0.55)`。

改了主题 CSS 或令牌后，上线前后都要检查**编译产物**里的 `forum.css`：不应出现 `grid-column:-1` 或 `grid-column: 1 / -1`，应有 `grid-column-start` / `grid-column-end`；`--ws-overlay` 应为逗号形式 `rgba(...)`，不应残留 `rgb(.../...)` 斜杠写法。新写任何跨列 / 比例 / 颜色函数时同样避开 `/`。

## 这一版做了什么（相对线上默认主题）

- **品牌**：页头换成 Werden Science Lockup，浅色、深色各一版。
- **刊头**：深蓝通栏改成一行宋体标题加说明，下方一条双线。登录后不再提示「请登录」。
- **讨论列表（v1.2 起：纸面卡片；首页 / 版块页 / 标签页统一）**：
  - 圆角卡片（10px）+ 卡片间距（12px）+ 1px 边线；纸底不铺重投影。
  - 左上 48px 圆形头像（手机 40px）；置顶 / 锁定小徽标叠在头像右下角（钴蓝圆标）。
  - 宋体加粗大标题（最多两行），悬停变钴蓝；未读标题墨色、已读标题次级墨色，未读卡片左缘 3px 钴蓝条。
  - 标题下「作者 发布于 时间」：沿用 Flarum 写进头像链接 `aria-label` 的本地化文案（随相对时间更新），不另造数据。
  - 两行摘要槽位（`.item-excerpt`，`-webkit-line-clamp: 2`）；数据来源见「已知边界」。
  - 底行左回复数（气泡图标 + 数字；未读悬停变对勾，可点全部已读），右标签（彩色圆点 + 版块名，不铺色块）。
  - 头像字母块改为纸底墨字；墨线默认头像在深色下自动衬纸（`--ws-avatar-paper`）。
  - 手机卡片 40px 头像、更紧的内边距，标签换行不溢出。
- **讨论详情顶部（v1.2）**：纸底刊头，不铺版块色；标签为细边胶囊 + 版块色圆点，宋体左对齐标题，下方双线；置顶徽标改钴蓝圆标。**右侧时间线（最早内容 / 1/N 条 / 最新回复）保持原样未动。**
- **版块**：列表和侧栏都只用彩色圆点标版块，不铺色块。「已解决」从版块中分开单列。版块页改成两栏「栏目」页。
- **单个版块页**：不再铺整块版块色，「发起讨论」按钮也不随版块变色。
- **页头**：桌面端常驻宽搜索框，点开仍是 Flarum 自带的搜索弹窗。语言切换只留地球图标。
- **登录（v1.2.2 起：直接登录）**：
  - 页头 / 移动端抽屉的「登录」按钮（`.item-logIn button`、`.item-logIn a`）和任何游客动作触发的 Flarum 原生 `.LogInModal` 都由 `theme/direct-login.js` 直接跳到 `/auth/oidc?provider=werden&returnTo=<encodeURIComponent(pathname + search)>`（科研账号登录页；floxum-oidc 会 302 到 Keycloak），不再停在只有一个按钮的登录弹窗。
  - 跳转等待期给 `<html>` 加 `.ws-oidc-redirecting`，CSS 隐藏 `.ModalManager` / `.Modal-backdrop`（不闪遮罩）；只认 `.LogInModal`，不拦截 OIDC 首次登录的注册确认等别的 modal；防重入标志保证只跳一次。
  - **v1.2.4（W333 修复）**：游客点「发起讨论」（首页 / 标签页 / 移动端头部同一 `.IndexPage-newDiscussion` 按钮）在捕获阶段直接跳 `/auth/oidc`（不再先渲染隐藏登录框），并把「new-discussion + 当前路径」写入 `sessionStorage['werden-login-intent']`（10 分钟有效）；登录成功回到原页且 `app.session.user` 可用时自动点一次该按钮打开编辑器，未登录 / 取消登录不触发并清掉意图。跳转后浏览器「后退」从 bfcache 恢复时，`pagehide` 已还原跳转态、`pageshow(persisted)` 再兜底还原并重启 observer；`go()` 另加 8 秒看门狗，导航被阻止时自动恢复可点击。
  - **v1.2.5 / v1.2.6（W348 补修：回复入口后退回弹）**：回复/点赞等由 Flarum 打开 `.LogInModal` 的入口，跳 Keycloak 时弹窗留在被冻结 DOM；`pageshow(persisted)` 恢复时先 `closeLeftoverLoginModal()`（优先 `app.modal.close()`），并因 Flarum 弹窗关闭走 Mithril **异步重绘**（DOM 不会同步消失），恢复时用 `startObserver(false)` 不在恢复当下检查"已存在的登录弹窗"、只在 250ms 后再补一次关闭，之后新增的 `.LogInModal` 仍照常直跳；看门狗同样走 `closeLeftoverLoginModal()` + `startObserver(false)`。
  - **降级**：脚本没加载 / 没执行时，仍是 v1.2.1 的单按钮登录弹窗（「登录」标题 +「使用 Werden 科研账号登录」主按钮 + 关闭）；CSS 不会永久隐藏 `.LogInModal`。
  - v1.2.1：弹窗内**本地管理员表单已从登录弹窗移除**（`.LogInModal .Modal-body > .Form` 整块 `display:none`，`::before` 文案、分隔线、输入框、按钮样式都不再渲染）。**本地管理员账号已删除，管理员也合并为 Werden 科研账号，不再保留本地账号兜底**；Flarum 核心仍可能渲染旧表单节点，由 CSS 隐藏（不占位、不可聚焦）。深色下 OIDC 按钮仍用亮钴蓝配深字。前台隐藏本地注册入口。
- **空态**：「还没有讨论」，下面一句写明第一帖从哪里发。手机端和桌面端各用各的指引。
- **深色、高对比**：各有一套独立取值。深色模式下主按钮改为亮钴蓝配深字。

## v1.2.8（2026-12-27，构建完成、待部署）：只走科研账号 + 仅 OIDC 建号闸门 + 邮箱冲突守卫

- 视觉与交互 = **线上 v1.2.6**（只走科研账号；登录/回复/发起讨论直跳 Keycloak；注册入口隐藏）。v1.2.7（本地注册/本地登录）已按用户 2026-12-26 23:37 决定撤回，PR #20 关闭，**不进入 v1.2.8**。
- v1.2.8 只动 PHP 与版本号：`extend.php` + `src/Oidc/{GuardedResponseFactory,GuardServiceProvider,OidcRegistrationGate}.php` + 两个独立测试；`composer.json` version → 1.2.8；`assets/forum.css`、`js/forum.js` 与 v1.2.6 逐字节相同（部署后线上 `forum.css?v=d942156e`、`forum.js?v=ffe8f764` 应不变）。
- **邮箱冲突守卫**（W514/W533）：OIDC 首次登录/注册时，若 IdP 声明邮箱已属于某个未绑定当前 sub 的 Flarum 账号 → HTTP 409 提示页（「该邮箱已注册论坛账号…使用原先登录该论坛账号的方式登录…联系管理员 hello@werdenai.com」+「返回论坛」）；不自动关联、不建重复号、不写 `login_providers`。v1.2.8 按「论坛只走科研账号」把旧文案里的「本地账号（邮箱+密码）」删掉。
- **仅 OIDC 建号闸门（方案 B）**：`allow_sign_up=0` 下保留游客 `POST /api/users`、`/register` 被拒（403；`GET /register` 405）；仅当请求 body `data.attributes.token` 是 `RegistrationToken::validOrFail` 通过（存在、<24h、未消费）且 provider 以 `oidc-` 开头的令牌时，`UserResource` Create 端点才对游客可见（`OidcRegistrationGate::allows`）。令牌由 Flarum 在 floxum-oidc 验签（签名/iss/aud/nonce/PKCE）后签发（40 位随机、入库、24h、建号成功即删），不可伪造；管理员不受影响。带 OIDC token 建号走 Flarum 原生 `applyToken/fulfillToken`：`is_email_confirmed=true`（trusted email `activate()`）、`login_providers(provider=oidc-werden, identifier=sub)`；同 sub 再登由 `LoginProvider::logIn` 直接命中、不建新号。
- **本地密码登录 `/login`**：按 Chief 决定不额外禁用。OIDC 新建账号无本地密码（Flarum 随机占位哈希），`POST /login` 对其无效；管理员 id 15 的本地密码保留作 Keycloak 故障应急（强度与暴力破解限流由 Server 复核）。
- 独立测试（无需 Flarum/DB）：`php tests/verify-oidc-email-guard.php`（守卫 9 组 + 文案）、`php tests/verify-oidc-registration-gate.php`（闸门：allow_sign_up/admin/空与畸形 body/未知·过期·已消费·非 oidc token/令牌位置/存储异常 fail-closed）；另需线上 A–E + 回归验收（账号与身份）。
- 回滚：重装 `werden-science-theme-1.2.6.zip`（SHA-256 `05143ca6…`）+ 清缓存/发布资源；无 DB 迁移、无设置变更。

## 直接登录脚本（theme/direct-login.js，v1.2.6）

**行为**

- 捕获阶段监听 `document` 的 `click`：命中 `.item-logIn button, .item-logIn a` → `preventDefault` + 阻止传播（含 `stopImmediatePropagation`）→ 直接跳转。
- 游客命中 `.IndexPage-newDiscussion`（首页 / 标签页 / 移动端头部）同样在捕获阶段拦下 → 写 `sessionStorage['werden-login-intent']` → 直接跳转；已登录用户不拦截（交给 Flarum 打开编辑器）。
- `MutationObserver`（`document.documentElement`，`childList + subtree`）盯新增节点里的 `.LogInModal`（页面加载时已存在也会检查一次）→ 立刻加 `html.ws-oidc-redirecting` 并跳转；`redirecting` 标志防重入，触发后断开 observer。
- 跳转地址：`baseUrl + '/auth/oidc?provider=werden&returnTo=' + encodeURIComponent(location.pathname + location.search)`。`baseUrl` 先读 `flarum.core.app.forum.attribute('baseUrl')`，Flarum 2 的全局实例 `window.app.forum.attribute('baseUrl')` 也兜底；都取不到就用空串（同源相对路径）；末尾斜杠会去掉。
- 只认 `.LogInModal`：`.ConfirmModal` 等别的 modal（包括 OIDC 首次登录的注册确认）不会触发，也不影响它们。
- **bfcache 返回**：`pagehide` 时还原跳转态（移除 `html.ws-oidc-redirecting`、`redirecting=false`、断开 observer），写入 bfcache 的是干净页面；`pageshow`（`event.persisted`）时再还原并重启 observer。`go()` 另有 8 秒看门狗：导航被阻止/中断仍停留在本页时自动恢复可点击，避免静默。
- **登录后恢复原操作**：加载完成（DOMContentLoaded）时若 `sessionStorage['werden-login-intent']` 存在且 action=`new-discussion`、path 等于当前 `pathname + search` 且未过期（10 分钟），则等 `flarum.core.app.session.user` 可用且 `.IndexPage-newDiscussion` 存在后替用户 `click()` 一次（打开编辑器）并清掉意图；若未登录（取消登录）/路径不匹配/超时则清掉意图、不自动触发。
- 降级：脚本没加载 / 被禁用时保持 v1.2.1 的单按钮登录弹窗；跳转等待期隐藏遮罩只发生在 `html.ws-oidc-redirecting` 下，是临时状态，不是永久隐藏 `.LogInModal`。

**Server 打包（主题 v1.2.6，直接登录）**

- 把 `forum-theme/theme/direct-login.js` 放进扩展包 `js/forum.js`；**v1.2.3 已修复（2026-12-25 22:30 上线）**：Flarum 2.1 的 `Extend\Frontend('forum')->js(...)` 会把该文件包进 `var module={}; … flarum.extensions['werden-science-theme']=module.exports;`，要求文件给 `module.exports` 赋对象。`direct-login.js` 末尾已补 `if (typeof module !== "undefined" && module && !module.exports) { module.exports = { extend: [] }; }`；v1.2.2 未赋值导致 `flarum.extensions[...]` 为 `undefined`、`bootExtensions` 报 `Cannot read properties of undefined (reading 'extend')`，已回滚（见 `forum-theme-v1.2.2-deploy-20261225.md`）。若后续再改该脚本，请保留模块导出（或改用扩展 webpack 打包），并重新跑线上验收。
- **v1.2.4 已于 2026-12-26 01:36 上线**（`forum.js?v=e8257c0e`；包 `werden-science-theme-1.2.4.zip` SHA-256 `8d76b683…`；`js/forum.js` 10,005 bytes `568fdf9e…`；CSS/extend.php 未变；备份 `/root/werden-backups/forum-theme-v1.2.4-20261225-173443/`；回滚包 1.2.3 仍在 artifact 仓库）。
- **v1.2.5 于 2026-12-26 01:40 上线 / v1.2.6 于 01:45 上线**（`forum.js?v=ffe8f764`；包 `werden-science-theme-1.2.6.zip` SHA-256 `05143ca6…`；`js/forum.js` 12,054 bytes `76610530…`；备份 `/root/werden-backups/forum-theme-v1.2.6-20261225-184510/`；回滚包 1.2.5 / 1.2.4 在 artifact 仓库）。
- `extend.php` 在现有 `Extend\Frontend('forum')` 上增加 `->js(...)`：

  ```php
  (new Extend\Frontend('forum'))
      ->css(__DIR__ . '/assets/forum.css')
      ->js(__DIR__ . '/js/forum.js'),
  ```

- 上线后确认页面确实加载了该脚本；点击页头登录 / 触发游客动作后应直接到 `/auth/oidc?...` → 302 到 `accounts.werdenai.com`，不再出现只有按钮的弹窗。

**本地验证**（`OIL_CHROME_LIB=... node tools/test-direct-login.mjs`，无头 Chrome，全部通过）见 `preview/screenshots/direct-login-test-report.json`；截图 `v122-direct-login-redirecting.png`（跳转等待期登录弹窗、遮罩已隐藏）与 `v122-direct-login-fallback.png`（不加载脚本时的降级弹窗）。v1.2.4 起新增 6 个步骤：游客点「发起讨论」直跳并写意图、跳转后浏览器「后退」(bfcache `persisted=true`) 再点仍跳转、`pageshow(persisted)` 清理残留类、登录后自动恢复编辑器（仅已登录 + 同页 + 有意图）、游客带旧意图不自动点击、键盘 Enter/空格触发；全部通过。线上验收脚本与报告见 `deliverables/forum-account-20261225/forum-guest-click-bug-20261226/verify-v124-live.mjs` / `verify-v124-report.json`（v1.2.6：14/14）。回复入口补测（v1.2.6）：`verify-reply-guest.mjs` / `verify-reply-report.json` 9/9——`/d/17` 的三个桌面回复入口 + 移动端 → Keycloak、后退（bfcache）干净且可再次跳转、登录后回 `/d/17-jie-ru-werden-science`、登录后再点回复打开编辑器（未发帖）。v1.2.6 的本地测试含 `leftoverModalOnBack`（模拟 Flarum 异步关弹窗 60ms 后再移除 DOM：恢复时不跳转、弹窗被关，之后新弹窗仍直跳）。

## 已知边界（v1.2）

- **两行摘要的数据来源（v1.2.0 上线后已解决）**：Flarum 2.1 默认只在「置顶 + 未读（或游客）」时由 `flarum-sticky` 输出 `.item-excerpt`；v1.2.0 上线时 Server 已安装并启用 `fof/synopsis` 2.0.1（首帖、纯文本、110 字），普通帖子也会输出 `.item-excerpt`，本 CSS 的两行截断直接生效（记录见 `deliverables/forum-account-20261225/forum-theme-v1.2-deploy-20261225.md`）。若以后停用该扩展，只有置顶未读帖会显示摘要，其余卡片为「头像 + 标题 + 作者/日期 + 底行回复数/标签」。
- **「精华」徽标**：Flarum 2.1 核心没有「精华」徽标数据；当前小徽标样式覆盖所有 `badges`（已实测置顶、锁定）。若「精华」是一个标签，它会照常出现在卡片右下的标签处；若要做成头像上的徽标，需要扩展提供 badge。
- **作者 / 日期行**：来自 Flarum 自己生成的 `DiscussionListItem-author-avatar` 的 `aria-label`（如「Werden 团队 发布于 6 天前」），不是额外数据字段；如果 Flarum 改了这段文案或去掉 `aria-label`，这一行会消失，届时改为扩展字段。
- **本地预览 vs 线上编译**：预览直接加载源 CSS；打包后仍要按「陷阱」一节检查编译产物，并由 Server 做线上浅 / 深色验收。
- **搜索页**：只改了两侧 `.DiscussionList:not(.DiscussionList--searchResults)`，搜索结果列表保持 Flarum 原样（去掉点状引线后的基础样式）。
- **直接登录依赖**：`direct-login.js` 依赖 floxum-oidc 的 `/auth/oidc?provider=werden` 入口与 `returnTo` 参数（已核对线上 302 到 `accounts.werdenai.com`）。如果以后更换 OIDC 扩展 / 参数名 / 登录路径，需要同步改脚本里的 `LOGIN_PATH`；若 JS 未加载或被禁用，降级为 v1.2.1 的单按钮登录弹窗。

## 上线需要的后台配置

主题由 Server 打包成 Flarum 主题扩展（建议名 `werden-science/theme`）：用 `Extend\Frontend` 注册 `theme/forum.css`（它会 `@import` 令牌文件，打包时可合并成一个文件），用 `Extend\Theme` 设置 Logo。**不改 `/opt/flarum` 核心文件。** 下表的值与 `preview/site.json` 一致：

| 位置 | 填什么 |
| --- | --- |
| 外观 → Logo / 深色 Logo | `theme/assets/logo-light.png` / `logo-dark.png` |
| 外观 → 主色 | `#1a2332` |
| 基础 → 欢迎横幅标题 | `开创自由、热爱与审美的学术新时代` |
| 基础 → 欢迎横幅说明 | `共建科研人真正需要的智能体：你提需求、交 PR，我们快速迭代上线。<span class="ws-guest-only">登录科研账号即可参与。</span>` |
| 标签 | 6 个主标签：官方公告 `#1e3657`、问题求助 `#d0703c`、使用经验 `#40b5bf`、科研经验 `#8f6bb0`、成果展示 `#259675`、产品建议 `#b08a50`；副标签：已解决 `#6b7a3a`。图标和描述见 `tools/sample-data.mjs` |
| floxum-oidc 按钮 | 底色 `#1a2332`、文字 `#fdfcf8`、标题「使用 Werden 科研账号登录」、图标 `fas fa-right-to-bracket` |

上线后要在真实环境再核对以下几点：

- 主题 CSS 依赖讨论列表里副标签「已解决」的条目类名是 `item-tag7`。这个类名由标签 id 决定；**线上实际「已解决」标签 id = 7**，工作区 `theme/forum.css` 与扩展合并 CSS 均保留 `.item-tag7`（已对齐，无需改名）；若未来标签重建导致 id 变化，两处需同步修改。
- 不要关闭「允许注册」。科研账号首次登录时，floxum-oidc 会自动打开 Flarum 的注册确认框，关掉开关可能挡住这一步。前台的注册入口已经用 CSS 隐藏。
- 在一台没装思源宋体的 Windows 上截图，确认宋体回退后标题仍然清楚。
- v1.2.1 登录弹窗：只应看到「登录」标题 +「使用 Werden 科研账号登录」按钮 + 关闭；本地管理员账号已删除，无本地用户名/密码兜底；若 Flarum 核心仍渲染旧的 `.LogInModal .Form` 节点，必须被 `display:none` 隐藏（不占位、不可聚焦）；深色按钮为亮钴蓝、移动端弹窗仅标题 + 按钮 + 关闭。
- v1.2.2 直接登录：页头登录 / 移动端抽屉登录 / 游客动作（发起讨论、回复、点赞等）→ 浏览器直接跳 `/auth/oidc?provider=werden&returnTo=…` → 302 到 `accounts.werdenai.com`；中途不闪现登录弹窗 / 遮罩；`returnTo` 能回到原页面（查询串保留）；OIDC 首次登录的注册确认弹窗不被拦截；脚本未加载或禁用 JS 时回退到单按钮登录弹窗。

## 线上路径参考（给 Server）

- Flarum 根：`/opt/flarum`；webroot：`/opt/flarum/public`
- PHP-FPM socket：`/run/php/php8.3-fpm-flarum.sock`
- nginx：`werden-community` / `werden-community-http`
