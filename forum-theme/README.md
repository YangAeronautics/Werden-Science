# Werden Science 社区 · 本地主题工作目录

论坛主题「期刊目次」的本机工作区。暖纸底、宋体标题、钴蓝点缀；讨论列表是纸面卡片（v1.2 起），讨论详情顶部是纸底刊头，`/tags` 的「栏目」页保留点状引线。

- 线上论坛：<https://community.werdenai.com>（Flarum 2.1.0，`/opt/flarum`，服务器 `zhunxing-prod-01`）
- 交付物位置：上线记录、验收报告与截图证据在仓库根的 `deliverables/forum-account-20261225/`（按 `.gitignore` 约定仅保留在本机，不入库）；仓库内只维护主题源码、预览与工具。仓库级基线说明见 [`docs/architecture/forum-and-community.md`](../docs/architecture/forum-and-community.md)。
- 当前状态：**已部署到线上**。扩展包 `werden-science/theme` 线上现为 **v1.2.7**（2026-12-26 21:54 上线：按用户指示开放本地注册与本地邮箱/密码登录，保留科研账号 OIDC；`forum.css?v=a01dd076`、`forum.js?v=38f792dc`；备份 `/root/werden-backups/forum-theme-v1.2.7-20261226-215415/`；记录见 `deliverables/forum-account-20261225/forum-signup-20261226/`）。v1.2.6（2026-12-26 01:45 上线；v1.2.4 01:36 上线修复 W333——游客点「发起讨论」→ Keycloak → 浏览器「后退」返回时 bfcache 残留 `html.ws-oidc-redirecting` + `redirecting=true` 导致所有登录入口静默；同时游客点「发起讨论」在捕获阶段直接跳转并把意图存 sessionStorage，登录成功回原页后自动打开编辑器。v1.2.5/v1.2.6 补修回复等经 Flarum `.LogInModal` 入口跳 Keycloak 后浏览器「后退」被弹回 Keycloak（bfcache 恢复时残留弹窗 + `app.modal.close()` 异步重绘时序）；记录见 `deliverables/forum-account-20261225/forum-guest-click-bug-20261226/`、`forum-theme-v1.2.4-deploy-20261226.md` / `forum-theme-v1.2.5-deploy-20261226.md` / `forum-theme-v1.2.6-deploy-20261226.md`；直接登录：页头/抽屉登录与游客动作触发的 `.LogInModal` 直接整页跳 `https://accounts.werdenai.com/...`；v1.2.1 隐藏登录弹窗本地管理员表单 + v1.2.0 的列表纸面卡片、详情纸底刊头继续生效；Server 记录见 `deliverables/forum-account-20261225/forum-theme-v1.2.3-deploy-20261225.md`、v1.2.1 记录见 `deliverables/forum-account-20261225/forum-theme-v1.2.1-deploy-20261225.md`、v1.2.0 记录见 `deliverables/forum-account-20261225/forum-theme-v1.2-deploy-20261225.md`；v1.2.2 因普通 IIFE 缺 `module.exports` 导致 `bootExtensions` 报错已回滚，记录见 `deliverables/forum-account-20261225/forum-theme-v1.2.2-deploy-20261225.md`），并已启用 `fof/synopsis` 2.0.1 提供列表摘要（普通帖子也会出现 `.item-excerpt`，本主题 CSS 已适配）。v1.1.0 的 16 张墨线默认头像保留（规范见 `docs/default-avatars.md`），线上「已解决」标签实际 id=7（`.item-tag7` 已对齐）。本地 `theme/` 与线上一致（**v1.2.7**：`direct-login.js` 保留 `module.exports = { extend: [] }`，扩展包 `js/forum.js` 为 10,032 bytes、SHA-256 `c3a86f23…`；`assets/forum.css` 合并后 38,457 bytes、SHA-256 `1a3f4953…`；线上 `forum.js?v=38f792dc`、`forum.css?v=a01dd076`）。线上本地管理员账号已删除（`werdenadmin`、`werden_smoke`），官方管理员为 `admin@werdenai.com`（记录 `deliverables/forum-account-20261225/official-admin-account-20261225.md`）。预览页面见 `preview/pages/`，截图见 `preview/screenshots/v12-*.png`，交付说明见 `deliverables/forum-account-20261225/forum-theme-v1.2-preview/`。历史：v1.0.0 主题部署见 `deliverables/forum-account-20261225/forum-theme-deploy-20261225.md`；v1.1.0 默认头像见 `forum-avatar-deploy-20261225.md`；v1.1.1 LESS 斜杠热修见 `forum-theme-hotfix-1.1.1-20261225.md`。

## 目录

```
forum-theme/
├─ theme/
│  ├─ forum-tokens.css      设计令牌：唯一放色值 / 字体 / 尺寸的地方（浅色、深色、两种高对比）
│  ├─ forum.css             针对 Flarum 2.1 真实 DOM 的主题样式（改这里）
│  ├─ direct-login.js       v1.2.7 登录/注册弹窗增强（文件名沿用）：不再自动跳 Keycloak；记「发起讨论」意图并在登录后恢复、OIDC 按钮跳转等待态、bfcache 关残留弹窗（Server 打包为扩展 js/forum.js）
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
│  ├─ test-auth-signup.mjs + fixtures/auth-signup.html  v1.2.7 本地验收（登录/注册弹窗 CSS、浅/深/390 宽、OIDC 等待态、登录/注册后恢复「发起讨论」、bfcache）+ preview/screenshots/auth-signup-test-report.json、v127-*.png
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
5. 验 v1.2.7 登录/注册弹窗（自包含夹具 `tools/fixtures/auth-signup.html`，弹窗 DOM 照 2026-12-26 线上只读探测；Flarum 弹窗/会话由夹具脚本模拟，不连线上）：

   ```
   set OIL_CHROME_LIB=<oil-ui>/scripts/chrome.mjs && node tools/test-auth-signup.mjs
   ```

   检查（13 步）：`module.exports = { extend: [] }` 导出；页头「注册/登录」可见；登录弹窗本地表单（用户名或邮箱、密码、记住登录）+「立即注册」+ 隐藏「忘记密码」+ OIDC 按钮全宽；注册弹窗 用户名/邮箱/密码 三字段；深色 OIDC 按钮为亮钴蓝；390 宽不溢出；点 OIDC 按钮加 `html.ws-oidc-redirecting` 隐藏弹窗/遮罩且不阻止 floxum onclick、8 秒看门狗恢复；游客「发起讨论」不跳转、本地登录/注册成功后自动打开编辑器；`pageshow(persisted)` 关残留弹窗（模拟 60ms 异步关）不跳转；OIDC 整页返回后恢复「发起讨论」；无意外 `/auth/oidc` 请求、控制台无报错。输出 `preview/screenshots/auth-signup-test-report.json` 与 `v127-*.png`。
   旧的 `test-direct-login.mjs`（v1.2.2–v1.2.6 直接跳转行为）已随 v1.2.7 移除，其历史报告见 `deliverables/forum-account-20261225/forum-guest-click-bug-20261226/` 与 `preview/screenshots/direct-login-test-report.json`（历史快照）。

## 陷阱：Flarum 用 LESS 编译主题，会把样式里的 `/` 当除法

Flarum 打包主题时用 LESS 编译 `forum.css`（`forum-tokens.css` 被 `@import` 后一起编译），LESS 在值里遇到 `/` 会先按除法算，再输出 CSS。本地预览直接加载源 CSS、浏览器能正确解析，所以**这两种写法本地看不出来，只有打包/上线后才会坏**：

- **跨列不要写简写**：`grid-column: 1 / -1` 会被算成 `grid-column:-1`，网格列定义随之失效。v1.1.1 的登录弹窗本地表单曾因此变成 4 列（`50.75px 50.75px 52px 137.5px`）、输入框被挤到只剩几个字宽。跨列请写长写：`grid-column-start: 1; grid-column-end: -1;`。v1.2.1–v1.2.6 曾隐藏本地表单；v1.2.7 恢复本地注册/登录后已重写这段样式，不再使用跨列写法（当前 `forum.css` 没有 `grid-column` 规则）；以后写网格跨列仍请用长写。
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
- **登录 / 注册（v1.2.7，2026-12-26 用户指示开放本地注册）**：
  - 页头（桌面右上）与移动端抽屉露出「注册」「登录」入口；游客点「登录」「发起讨论」或回复等动作时照常打开 Flarum 原生弹窗，**不再**被脚本直接跳去 Keycloak。
  - **登录弹窗**：顶部是 floxum-oidc 注入的「使用 Werden 科研账号登录」（全宽主按钮），下面细线 +「或使用邮箱与密码」→ 本地表单（`用户名或邮箱` + `密码` + `记住我的登录状态` + 全宽「登录」按钮），底部「还没有账号？立即注册」。`忘记密码？` 暂时隐藏（`mail_driver=log`，重置邮件发不出去；待 SMTP 配好后再开放）。
  - **注册弹窗**：顶部同样是科研账号按钮；本地字段为 `用户名`、`邮箱`、`密码`（Flarum 2.1 默认只有这三个，无确认密码）；全宽「注册」按钮；底部「已有帐号？登录」。
  - 样式：`SignUpModal` / `LogInModal` 的 OIDC 按钮统一全宽（深色用亮钴蓝 `--ws-accent` 覆盖 floxum 的墨色行内样式），输入框 40px 高、主按钮 42px 全宽；390 宽下弹窗全宽不横向溢出。
  - **注册后无需邮箱验证**：Flarum 2.1.0 没有站点级「邮箱确认」设置，邮箱确认是账号级 `users.is_email_confirmed`（默认 false；未确认用户只有 guest 权限）。2026-12-26 Server 受控把该列默认值改为 `true`（`ALTER TABLE users ALTER COLUMN is_email_confirmed SET DEFAULT true;`，不改已有行），此后自助注册的新用户默认已确认、可立即发帖/回复。**若未来 Flarum 升级迁移重建 `users` 表，需复核该列默认值**。`allow_sign_up=1` 保持开启（OIDC 首登注册确认也依赖它）；未启用注册审核扩展（`flarum/approval` 只管帖子/讨论审核）。
  - 历史：v1.2.4–v1.2.6 曾把页头登录 / `.LogInModal` / 游客「发起讨论」直接整页跳 `/auth/oidc?provider=werden&returnTo=…`，并修过 bfcache 后退后入口静默、残留 `.LogInModal` 又被弹回 Keycloak、Mithril 异步关弹窗时序（W333/W348，`forum-guest-click-bug-20261226/`）。v1.2.7 不再自动跳转；bfcache 恢复时关闭残留弹窗的清理逻辑仍保留。
  - 降级：脚本未加载时，弹窗就是 Flarum 原生弹窗（本地表单 + 科研账号按钮），功能不受影响。
- **空态**：「还没有讨论」，下面一句写明第一帖从哪里发。手机端和桌面端各用各的指引。
- **深色、高对比**：各有一套独立取值。深色模式下主按钮改为亮钴蓝配深字。

## 登录 / 注册弹窗脚本（theme/direct-login.js，v1.2.7）

**行为**（文件名沿用 `direct-login.js`，但已不再直接跳转）

- 捕获阶段监听 `document` 的 `click`，不改任何按钮的默认行为、不阻止传播：
  - 命中 `.LogInButton--oidc`（floxum-oidc 的科研账号按钮）→ 给 `<html>` 加 `.ws-oidc-redirecting`（CSS 暂时隐藏 `.ModalManager` / `.Modal-backdrop`，跳转等待期不闪弹窗）；8 秒看门狗兜底移除。跳转本身由 floxum-oidc 的 `onclick`（`window.location.href = baseUrl + /auth/oidc?provider=...&returnTo=...`）完成。
  - 命中 `.IndexPage-newDiscussion` 且当前未登录 → 只写 `sessionStorage['werden-login-intent']`（`{action:"new-discussion", path, at}`，10 分钟有效）并启动本地登录轮询；**不拦截**，Flarum 照常打开登录弹窗。
- **登录后恢复「发起讨论」**：
  - 本地登录 / 注册成功（不刷新页面，`app.session.user` 出现）→ `resumeIntentAfterLocalLogin()` 每 250ms 检查，若意图未过期、路径未变且 `.IndexPage-newDiscussion` 存在，替用户 `click()` 一次打开编辑器并清掉意图。
  - OIDC 整页返回 / 刷新 → DOMContentLoaded 后 `resumeIntentAfterReload()`：意图存在、同路径且已登录 → 点一次；未登录（取消登录）/路径不符/超时 → 清掉意图，不自动触发别的动作。
- **bfcache（`pageshow` 且 `event.persisted`）**：移除 `html.ws-oidc-redirecting`；关闭残留弹窗（`.ModalManager .Modal`，优先 `app.modal.close()`，兜底移除 `.ModalManager` / `.Modal-backdrop`），因 Flarum 的 `app.modal.close()` 走 Mithril 异步重绘（DOM 不同步消失），250ms 后再补一次。恢复时不自动跳转、不替用户点任何按钮。`pagehide` 时移除跳转态，让 bfcache 存下干净页面。
- 只处理以上两类元素；不碰 `.ConfirmModal`、OIDC 首次登录的注册确认等其他弹窗。
- 保留 `module.exports = { extend: [] }`（Flarum 2.1 `Extend\Frontend->js()` 包装要求；v1.2.2 事故根因见下）。

**Server 打包（主题 v1.2.7）**

- 把 `forum-theme/theme/direct-login.js` 放进扩展包 `js/forum.js`；**v1.2.3 已修复（2026-12-25 22:30 上线）**：Flarum 2.1 的 `Extend\Frontend('forum')->js(...)` 会把该文件包进 `var module={}; … flarum.extensions['werden-science-theme']=module.exports;`，要求文件给 `module.exports` 赋对象。`direct-login.js` 末尾已补 `if (typeof module !== "undefined" && module && !module.exports) { module.exports = { extend: [] }; }`；v1.2.2 未赋值导致 `flarum.extensions[...]` 为 `undefined`、`bootExtensions` 报 `Cannot read properties of undefined (reading 'extend')`，已回滚（见 `forum-theme-v1.2.2-deploy-20261225.md`）。若后续再改该脚本，请保留模块导出（或改用扩展 webpack 打包），并重新跑线上验收。
- **v1.2.4 已于 2026-12-26 01:36 上线**（`forum.js?v=e8257c0e`；包 `werden-science-theme-1.2.4.zip` SHA-256 `8d76b683…`；`js/forum.js` 10,005 bytes `568fdf9e…`；CSS/extend.php 未变；备份 `/root/werden-backups/forum-theme-v1.2.4-20261225-173443/`；回滚包 1.2.3 仍在 artifact 仓库）。
- **v1.2.5 于 2026-12-26 01:40 上线 / v1.2.6 于 01:45 上线**（`forum.js?v=ffe8f764`；包 `werden-science-theme-1.2.6.zip` SHA-256 `05143ca6…`；`js/forum.js` 12,054 bytes `76610530…`；备份 `/root/werden-backups/forum-theme-v1.2.6-20261225-184510/`；回滚包 1.2.5 / 1.2.4 在 artifact 仓库）。
- `extend.php` 在现有 `Extend\Frontend('forum')` 上增加 `->js(...)`：

  ```php
  (new Extend\Frontend('forum'))
      ->css(__DIR__ . '/assets/forum.css')
      ->js(__DIR__ . '/js/forum.js'),
  ```

- **v1.2.7 于 2026-12-26 21:54 上线**（`forum.css?v=a01dd076` / `forum.js?v=38f792dc`；包 `werden-science-theme-1.2.7.zip` SHA-256 `d3d22eac…a7af`；`js/forum.js` 10,032 bytes `c3a86f23…`；`assets/forum.css` 38,457 bytes `1a3f4953…`；备份 `/root/werden-backups/forum-theme-v1.2.7-20261226-215415/`；部署记录 `deliverables/forum-account-20261225/forum-signup-20261226/theme-v1.2.7-deploy-20261226.md`；线上验收 `verify-signup-live-report.json` 14/14：注册 → 回复 → 退出 → 邮箱+密码重登 → OIDC 跳 Keycloak 并返回）。
- 上线后确认页面确实加载了该脚本；游客点「登录」/「注册」/回复 /「发起讨论」打开 Flarum 弹窗（本地表单 + 科研账号按钮），只有点击弹窗里的「使用 Werden 科研账号登录」才跳 `/auth/oidc?...` → 302 到 `accounts.werdenai.com`。

**本地验证**（v1.2.7）：`OIL_CHROME_LIB=... node tools/test-auth-signup.mjs`，**13/13 PASS**，报告 `preview/screenshots/auth-signup-test-report.json`，截图 `v127-login-modal-{light,dark,mobile}.png`、`v127-signup-modal-{light,dark,mobile}.png`、`v127-header-guest-light.png`、`v127-oidc-redirecting.png`、`v127-resume-after-{local-login,signup}.png`。**线上验证**（2026-12-26，`deliverables/forum-account-20261225/forum-signup-20261226/verify-signup-live.mjs` / `verify-signup-live-report.json`，**14/14 PASS**）：全新隔离 profile 游客看到「注册/登录」→ 注册弹窗（空提交显示校验提示）→ 用未注册邮箱 + 新用户名 + 密码注册成功（无需邮箱验证，`isEmailConfirmed=true`）→ 在 `/d/17` 真实回复成功 → 退出 → 错误密码提示「登录信息有误。」→ 邮箱 + 密码重登成功 → 深色/390 宽截图 → 弹窗里点「使用 Werden 科研账号登录」→ Keycloak（PKCE S256）→ 管理员登录返回论坛 → 控制台无预期外报错。旧版（v1.2.2–v1.2.6）直接跳转的本地/线上验收（`test-direct-login.mjs`、`verify-v124-live.mjs`、`verify-reply-guest.mjs` 及各自报告）保留在 `deliverables/forum-account-20261225/forum-guest-click-bug-20261226/`，仅作 ≤v1.2.6 的历史记录。

## 已知边界（v1.2）

- **两行摘要的数据来源（v1.2.0 上线后已解决）**：Flarum 2.1 默认只在「置顶 + 未读（或游客）」时由 `flarum-sticky` 输出 `.item-excerpt`；v1.2.0 上线时 Server 已安装并启用 `fof/synopsis` 2.0.1（首帖、纯文本、110 字），普通帖子也会输出 `.item-excerpt`，本 CSS 的两行截断直接生效（记录见 `deliverables/forum-account-20261225/forum-theme-v1.2-deploy-20261225.md`）。若以后停用该扩展，只有置顶未读帖会显示摘要，其余卡片为「头像 + 标题 + 作者/日期 + 底行回复数/标签」。
- **「精华」徽标**：Flarum 2.1 核心没有「精华」徽标数据；当前小徽标样式覆盖所有 `badges`（已实测置顶、锁定）。若「精华」是一个标签，它会照常出现在卡片右下的标签处；若要做成头像上的徽标，需要扩展提供 badge。
- **作者 / 日期行**：来自 Flarum 自己生成的 `DiscussionListItem-author-avatar` 的 `aria-label`（如「Werden 团队 发布于 6 天前」），不是额外数据字段；如果 Flarum 改了这段文案或去掉 `aria-label`，这一行会消失，届时改为扩展字段。
- **本地预览 vs 线上编译**：预览直接加载源 CSS；打包后仍要按「陷阱」一节检查编译产物，并由 Server 做线上浅 / 深色验收。
- **搜索页**：只改了两侧 `.DiscussionList:not(.DiscussionList--searchResults)`，搜索结果列表保持 Flarum 原样（去掉点状引线后的基础样式）。
- **科研账号登录（OIDC）依赖**：弹窗里的科研账号按钮与跳转由 floxum-oidc 注入的 `.LogInButton--oidc` 负责（`/auth/oidc?provider=werden&returnTo=…` → 302 到 `accounts.werdenai.com`，已核对）；`direct-login.js` 只在点击它时加跳转等待态类（`.ws-oidc-redirecting`）。如果以后更换 OIDC 扩展 / 按钮类名 / 登录路径，需要同步改脚本与 CSS 的 `.LogInButton--oidc` 选择器；脚本未加载时弹窗即 Flarum 原生弹窗（本地表单 + 科研账号按钮），功能不受影响。

## 上线需要的后台配置

主题由 Server 打包成 Flarum 主题扩展（建议名 `werden-science/theme`）：用 `Extend\Frontend` 注册 `theme/forum.css`（它会 `@import` 令牌文件，打包时可合并成一个文件），用 `Extend\Theme` 设置 Logo。**不改 `/opt/flarum` 核心文件。** 下表的值与 `preview/site.json` 一致：

| 位置 | 填什么 |
| --- | --- |
| 外观 → Logo / 深色 Logo | `theme/assets/logo-light.png` / `logo-dark.png` |
| 外观 → 主色 | `#1a2332` |
| 基础 → 欢迎横幅标题 | `开创自由、热爱与审美的学术新时代` |
| 基础 → 欢迎横幅说明 | `共建科研人真正需要的智能体：你提需求、交 PR，我们快速迭代上线。<span class="ws-guest-only">注册或登录即可参与。</span>`（v1.2.7 起；原为「登录科研账号即可参与。」） |
| 标签 | 6 个主标签：官方公告 `#1e3657`、问题求助 `#d0703c`、使用经验 `#40b5bf`、科研经验 `#8f6bb0`、成果展示 `#259675`、产品建议 `#b08a50`；副标签：已解决 `#6b7a3a`。图标和描述见 `tools/sample-data.mjs` |
| floxum-oidc 按钮 | 底色 `#1a2332`、文字 `#fdfcf8`、标题「使用 Werden 科研账号登录」、图标 `fas fa-right-to-bracket` |

上线后要在真实环境再核对以下几点：

- 主题 CSS 依赖讨论列表里副标签「已解决」的条目类名是 `item-tag7`。这个类名由标签 id 决定；**线上实际「已解决」标签 id = 7**，工作区 `theme/forum.css` 与扩展合并 CSS 均保留 `.item-tag7`（已对齐，无需改名）；若未来标签重建导致 id 变化，两处需同步修改。
- 保持 `allow_sign_up=1`（不要关闭）：本地注册入口已开放（v1.2.7），科研账号首次登录时 floxum-oidc 的注册确认框也依赖它。
- **注册免邮箱验证的现状（2026-12-26）**：Flarum 2.1.0 没有站点级「邮箱确认」设置；未确认用户只有 guest 权限。Server 已把 `users.is_email_confirmed` 列默认值改为 `true`（不改已有行；管理员 id 15 仍为已确认），自助注册的新用户默认已确认、可立即发帖/回复。**Flarum 升级迁移若重建 `users` 表，需要复核该列默认值**（否则新注册用户会停在未确认状态）。执行过：`ALTER TABLE users ALTER COLUMN is_email_confirmed SET DEFAULT true;`；回滚为 `SET DEFAULT false`（不删数据）。
- **忘记密码**：`mail_driver=log` 时重置邮件发不出去，登录弹窗的 `.LogInModal-forgotPassword` 仍 `display:none`；配好 SMTP 后可去掉该隐藏规则。注册时 Flarum 仍可能写激活邮件到日志（不影响账号已确认/可直接使用）。
- 在一台没装思源宋体的 Windows 上截图，确认宋体回退后标题仍然清楚。
- v1.2.7 线上验收要点：游客页头/移动端抽屉可见「注册」「登录」；登录弹窗（OIDC 按钮 + 「或使用邮箱与密码」+ 用户名或邮箱/密码/记住登录 + 登录 + 立即注册）、注册弹窗（用户名/邮箱/密码 + 注册 + 已有帐号登录）；空提交有校验提示（Flarum 文案 `username/email/password 不得为空。`）；注册后自动登录、无需邮箱验证；真实回复成功；退出后错误密码提示「登录信息有误。」、正确邮箱+密码可重登；点科研账号按钮跳 `accounts.werdenai.com`（PKCE S256）后可返回论坛登录；深色 OIDC 按钮为亮钴蓝；390 宽弹窗全宽不溢出；控制台无非预期报错。证据见 `deliverables/forum-account-20261225/forum-signup-20261226/verify-signup-live-report.json` 与 `screenshots/live-v127-*.png`。

## 线上路径参考（给 Server）

- Flarum 根：`/opt/flarum`；webroot：`/opt/flarum/public`
- PHP-FPM socket：`/run/php/php8.3-fpm-flarum.sock`
- nginx：`werden-community` / `werden-community-http`
