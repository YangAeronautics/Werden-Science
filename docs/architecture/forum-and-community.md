# 论坛与社区（Flarum）架构与现状基线

本文件是论坛与社区业务域在仓库内的入口说明。主题实现与预览细节见 [`forum-theme/README.md`](../../forum-theme/README.md)，Flarum 认证扩展见 [`forum-auth/README.md`](../../forum-auth/README.md)。

## 1. 定位与边界

- 学习文档统一在论坛维护，官网与工作台只做入口。
- 科研账号登录只走系统浏览器 + 标准 OIDC（Keycloak `werden` realm），不在应用内自造认证协议；2026-12-26 用户指示后，论坛同时开放 Flarum 原生本地注册/登录（邮箱 + 用户名 + 密码，免邮箱验证），两种身份并存。
- 发布与生产部署由发布与运维、Server 执行；本仓库只保有源码、预览与工具，不直接改生产配置。
- 上线记录、验收报告与截图证据保存在本机 `deliverables/forum-account-20261225/`。`deliverables/` 按仓库 `.gitignore` 约定不入库，因此本仓库内的文档只引用不依赖它。

## 2. 线上现状（截至 2026-12-26）

- 站点：`https://community.werdenai.com/`，Flarum 2.1.0（`/opt/flarum`，服务器 `zhunxing-prod-01`）。
- 主题扩展 `werden-science/theme` **v1.2.7**（2026-12-26 21:54 上线；`forum.css?v=a01dd076`、`forum.js?v=38f792dc`）：
  - 暖纸底、宋体标题、钴蓝点缀的「期刊目次」主题；讨论列表纸面卡片、详情纸底刊头。
  - **登录 / 注册（v1.2.7）**：页头与移动端抽屉露出「注册」「登录」；游客点「登录」/「发起讨论」/回复打开 Flarum 原生弹窗，不再被脚本直接跳去 Keycloak。登录弹窗 = 科研账号按钮（floxum-oidc）+「或使用邮箱与密码」+ 本地「用户名或邮箱 + 密码 + 记住我的登录状态 + 登录」+「还没有账号？立即注册」；注册弹窗 = 科研账号按钮 + 用户名/邮箱/密码 + 注册 +「已有帐号？登录」。「忘记密码？」暂隐藏（`mail_driver=log`）。登录后自动继续「发起讨论」；从 Keycloak 后退（bfcache）时关闭残留弹窗、不自动跳转。线上验收 14/14：`deliverables/forum-account-20261225/forum-signup-20261226/verify-signup-live-report.json`。
  - **免邮箱验证**：Flarum 2.1.0 无站点级邮箱确认设置；Server 已把 `users.is_email_confirmed` 列默认值改为 `true`（不改已有行），自助注册的新用户默认已确认、可立即发帖/回复。**Flarum 升级重建 `users` 表后需复核该默认值**。`allow_sign_up=1` 保持开启，未启用注册审核扩展。
  - 历史：v1.2.2–v1.2.6 曾直接跳 `/auth/oidc?provider=werden&returnTo=…` 并修过 bfcache 后退静默 / 残留 `.LogInModal` 回弹（W333/W348；记录 `deliverables/forum-account-20261225/forum-guest-click-bug-20261226/`）；v1.2.7 不再自动跳转，仅保留 bfcache 关残留弹窗逻辑。
  - 标签：6 个主标签（官方公告、问题求助、使用经验、科研经验、成果展示、产品建议）+「已解决」（id=7）+ 学习文档标签 `docs`=8 与副标签 `start`=9、`evidence`=10、`ai`=11；`fof/synopsis` 2.0.1 提供列表摘要；16 张墨线默认头像。
  - 线上数据（截至 2026-12-26 晚）：11 个标签、8 个讨论（7 篇学习文档 + v0.2.0 官方公告 discussion 24）、10 条 posts（8 条内容首帖 + 2 条置顶系统事件帖）、`users=1`（官方管理员）。
- 论坛扩展 `werden/forum-auth` v0.1.0 **当前不在线上**（P1 验证结束后已从生产清理并恢复原状；仅保留 `dsh-web` / `dsh-desktop` 的 `werden-forum` audience mapper）。

## 3. 仓库内容

| 路径 | 内容 |
| --- | --- |
| [`forum-theme/theme/`](../../forum-theme/theme/) | 主题源码：`forum-tokens.css`（唯一色值/字体/尺寸来源）、`forum.css`（Flarum 2.1 真实 DOM 样式）、`direct-login.js`（登录/注册弹窗增强脚本，文件名沿用）、Logo 与默认头像 |
| [`forum-theme/preview/`](../../forum-theme/preview/) | `index.html` 入口、`pages/*.html` 真实 Flarum 页面快照、`site.json` 后台配置、`screenshots/` |
| [`forum-theme/tools/`](../../forum-theme/tools/) | `render.mjs`（用线上 `forum.js` + 示例数据渲染预览）、`capture-previews.mjs`（无头 Chrome 截图）、`test-auth-signup.mjs` + `fixtures/auth-signup.html`（v1.2.7 登录/注册弹窗本地验收）、`sample-data.mjs` |
| [`forum-theme/docs/flarum-design.md`](../../forum-theme/docs/flarum-design.md) | 完整设计规范与背景参考 |
| [`forum-theme/live/`](../../forum-theme/live/) | 线上原始页面与 Flarum 前端脚本快照（测试账号邮箱/用户名已脱敏为 `redacted@example.com` / `example_user`） |
| [`forum-theme/archive/`](../../forum-theme/archive/) | v1 主题 CSS、v1 静态预览、早期概念稿 |
| [`forum-auth/`](../../forum-auth/) | Flarum 扩展 `werden/forum-auth` v0.1.0 源码（PHP）：校验 Keycloak JWT（JWKS、`iss`、`aud`、`azp`、角色、`typ`），签发/吊销 `werden-forum` 作用域的 Flarum token，首次登录自动建号（仅信任已验证邮箱或显式开启 `trust_unverified_email`）、限流与脱敏审计 |

未并入 `main` 的关联线：

- 原生论坛壳 P1 桥 `packages/community/forum`（`@werden-science/dsh-forum`，owner-only `/werden/api/forum/*`；token 只存宿主 `ctx.credentials`）在分支 `feat/forum-p1-community`，`private: true`，未接 bundle、未进 24 包发布清单。
- 统一 OIDC 账号 UI 在分支 `feat/account-oidc-ui`；集成候选在 `chore/r5-account-forum-integration`。

## 4. 本地预览与验证

- 打开 `forum-theme/preview/index.html`；地址后加 `?theme=dark`、`?theme=light-hc`、`?theme=dark-hc` 切换显示模式。
- 重新渲染：`node forum-theme/tools/render.mjs`（Node 22+；需设置 `OIL_CHROME_LIB` 指向 oil-ui 的 `scripts/chrome.mjs`，未设置会直接报错退出）。
- 重新截图：`node forum-theme/tools/capture-previews.mjs`（同样需要 `OIL_CHROME_LIB`）。
- 验登录/注册弹窗（v1.2.7，需 `OIL_CHROME_LIB`）：`node forum-theme/tools/test-auth-signup.mjs`（13 步；旧的 `test-direct-login.mjs` 随 v1.2.7 移除，其历史报告见 `deliverables/.../forum-guest-click-bug-20261226/`）。
- 验 `forum-auth`：PHPUnit 与真实 Keycloak token 的 `verify-standalone.php` 见 `forum-auth/README.md`（需 Flarum vendor 自动加载，属 `EXTERNAL_REQUIRED`）。

## 5. 关键约束与陷阱

- **Flarum 用 LESS 编译 `forum.css`**：`grid-column: 1 / -1` 会被算成 `grid-column:-1`，`rgb(26 35 50 / 0.55)` 会被算成实色。跨列写 `grid-column-start: 1; grid-column-end: -1;`，半透明写逗号 `rgba(...)`；改动后需检查编译产物。
- **登录/注册弹窗脚本**：科研账号按钮与跳转由 floxum-oidc 注入的 `.LogInButton--oidc`（`/auth/oidc?provider=werden&returnTo=…`）负责；`direct-login.js` 只在点击它时加跳转等待态类 `.ws-oidc-redirecting`，不再拦截登录按钮 / `.LogInModal` /「发起讨论」，也不再自动跳转。换 OIDC 扩展或按钮类名时需同步改脚本与 CSS 的选择器。脚本未加载时弹窗即 Flarum 原生弹窗。
- **Flarum 2.1 扩展 JS 模块导出**：`Extend\Frontend('forum')->js(...)` 会把文件包进 `module.exports` 包装；脚本末尾必须保留 `module.exports = { extend: [] }`（v1.2.2 曾因缺失导致 `bootExtensions` 报错并回滚）。
- **不要关闭「允许注册」**：本地注册入口（v1.2.7 起）与科研账号首次 OIDC 登录的 floxum-oidc 注册确认框都依赖 `allow_sign_up=1`。
- **免邮箱验证靠 `users.is_email_confirmed` 列默认值 = true（2026-12-26 起）**：不是站点设置；Flarum 升级迁移若重建 `users` 表需复核。`mail_driver=log` 时忘记密码不可用（前台隐藏该入口）；本地账号与科研账号（OIDC）不自动合并。

## 6. 已知缺口与后续

- **学习文档**：已迁入论坛（`docs`=id 8 主标签 + `start`/`evidence`/`ai` 副标签，7 篇：目录置顶 23、install 17、capture 18、sync 19、experiment 20、ai 21、faq 22；官网 `/help*` 301 至论坛）；后续内容维护归内容与物料/论坛。
- **本地账号体系（v1.2.7）**：无邮箱验证、无人工审核、沿用 Flarum 自带限流（按要求不加额外门槛）；忘记密码依赖发信（`mail_driver=log`，暂不可用，登录弹窗隐藏该入口）；本地账号与科研账号（OIDC）不合并/不打通 SSO；本地密码账号与早期「OIDC 单一身份」口径不同——2026-12-26 用户明确指示优先本地注册。
- **原生论坛壳 P2/P3**：bundle 注册与发布清单、阅读/写入 UI、`contentHtml` 消毒与外链策略、分页元数据、主动续期、DSH Desktop 真机验收。
- **公告与进展呈现**：论坛「官方公告」版块已发布 v0.2.0 公告（discussion 24）；公告栏 `type:"announcement"` 条目与随包 feed 更新由内容与物料/科研工作台研发按各自排期维护。
- **仓库治理**：线上部署记录与验收证据仍在 `deliverables/forum-account-20261225/`（本机）；如需长期留档，应把摘要或记录另行放入受版本控制的文档。
