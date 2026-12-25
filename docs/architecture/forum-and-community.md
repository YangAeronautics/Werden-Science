# 论坛与社区（Flarum）架构与现状基线

本文件是论坛与社区业务域在仓库内的入口说明。主题实现与预览细节见 [`forum-theme/README.md`](../../forum-theme/README.md)，Flarum 认证扩展见 [`forum-auth/README.md`](../../forum-auth/README.md)。

## 1. 定位与边界

- 学习文档统一在论坛维护，官网与工作台只做入口。
- 论坛登录只走系统浏览器 + 标准 OIDC（Keycloak `werden` realm），不在应用内自造认证协议。
- 发布与生产部署由发布与运维、Server 执行；本仓库只保有源码、预览与工具，不直接改生产配置。
- 上线记录、验收报告与截图证据保存在本机 `deliverables/forum-account-20261225/`。`deliverables/` 按仓库 `.gitignore` 约定不入库，因此本仓库内的文档只引用不依赖它。

## 2. 线上现状（截至 2026-12-26）

- 站点：`https://community.werdenai.com/`，Flarum 2.1.0（`/opt/flarum`，服务器 `zhunxing-prod-01`）。
- 主题扩展 `werden-science/theme` **v1.2.6**（2026-12-26 01:45 上线；`forum.js?v=ffe8f764`）：
  - 暖纸底、宋体标题、钴蓝点缀的「期刊目次」主题；讨论列表纸面卡片、详情纸底刊头。
  - 登录入口与游客动作触发的 `.LogInModal` 直接跳 `/auth/oidc?provider=werden&returnTo=…` → Keycloak `accounts.werdenai.com`，不再停在只有一个按钮的登录弹窗。
  - **W333 修复**：游客点「发起讨论」→ Keycloak → 浏览器「后退」从 bfcache 返回时，旧的 `html.ws-oidc-redirecting` + `redirecting=true` 曾残留导致登录入口点了没反应；现 `pagehide/pageshow(persisted)` 还原跳转态、`go()` 带 8 秒看门狗；游客点「发起讨论」在捕获阶段直接跳转并记下意图，登录成功回原页后自动打开编辑器。线上验收见 `deliverables/forum-account-20261225/forum-guest-click-bug-20261226/`。
  - **v1.2.5/v1.2.6 补修（W348）**：回复等由 Flarum 打开 `.LogInModal` 的入口跳 Keycloak 后，bfcache 恢复时残留弹窗会被再次当触发器（后退被弹回 Keycloak）；现 `pageshow(persisted)` 先关残留弹窗（`app.modal.close()` 为 Mithril 异步重绘，250ms 补关）并以 `startObserver(false)` 只监听之后新增的弹窗。回复补测 9/9 通过。
  - 本地管理员表单已隐藏、本地管理员账号已删除；前台注册入口用 CSS 隐藏。
  - 6 个主标签（官方公告、问题求助、使用经验、科研经验、成果展示、产品建议）+「已解决」副标签（线上 id=7）；`fof/synopsis` 2.0.1 提供列表摘要；16 张墨线默认头像。
  - 线上数据：0 讨论、0 帖（公告区当前为空态）。
- 论坛扩展 `werden/forum-auth` v0.1.0 **当前不在线上**（P1 验证结束后已从生产清理并恢复原状；仅保留 `dsh-web` / `dsh-desktop` 的 `werden-forum` audience mapper）。

## 3. 仓库内容

| 路径 | 内容 |
| --- | --- |
| [`forum-theme/theme/`](../../forum-theme/theme/) | 主题源码：`forum-tokens.css`（唯一色值/字体/尺寸来源）、`forum.css`（Flarum 2.1 真实 DOM 样式）、`direct-login.js`（直接登录脚本）、Logo 与默认头像 |
| [`forum-theme/preview/`](../../forum-theme/preview/) | `index.html` 入口、`pages/*.html` 真实 Flarum 页面快照、`site.json` 后台配置、`screenshots/` |
| [`forum-theme/tools/`](../../forum-theme/tools/) | `render.mjs`（用线上 `forum.js` + 示例数据渲染预览）、`capture-previews.mjs`（无头 Chrome 截图）、`test-direct-login.mjs`（直接登录测试）、`sample-data.mjs` |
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
- 验直接登录：`node forum-theme/tools/test-direct-login.mjs`。
- 验 `forum-auth`：PHPUnit 与真实 Keycloak token 的 `verify-standalone.php` 见 `forum-auth/README.md`（需 Flarum vendor 自动加载，属 `EXTERNAL_REQUIRED`）。

## 5. 关键约束与陷阱

- **Flarum 用 LESS 编译 `forum.css`**：`grid-column: 1 / -1` 会被算成 `grid-column:-1`，`rgb(26 35 50 / 0.55)` 会被算成实色。跨列写 `grid-column-start: 1; grid-column-end: -1;`，半透明写逗号 `rgba(...)`；改动后需检查编译产物。
- **直接登录脚本**依赖 floxum-oidc 的 `/auth/oidc?provider=werden&returnTo=`，改路径/参数需同步 `LOGIN_PATH`；脚本未加载时回退到 v1.2.1 单按钮登录弹窗。
- **Flarum 2.1 扩展 JS 模块导出**：`Extend\Frontend('forum')->js(...)` 会把文件包进 `module.exports` 包装；脚本末尾必须保留 `module.exports = { extend: [] }`（v1.2.2 曾因缺失导致 `bootExtensions` 报错并回滚）。
- **不要关闭「允许注册」**：科研账号首次 OIDC 登录时 floxum-oidc 会打开 Flarum 注册确认框；前台注册入口已用 CSS 隐藏。

## 6. 已知缺口与后续

- **学习文档分区尚未建立**：线上目前只有 6 个通用标签，没有学习文档的版块/标签/展示方案。
- **原生论坛壳 P2/P3**：bundle 注册与发布清单、阅读/写入 UI、`contentHtml` 消毒与外链策略、分页元数据、主动续期、DSH Desktop 真机验收。
- **公告与进展呈现**：数据口径已定（取 Flarum「官方公告」标签下公开帖），待有内容后验证。
- **仓库治理**：线上部署记录与验收证据仍在 `deliverables/forum-account-20261225/`（本机）；如需长期留档，应把摘要或记录另行放入受版本控制的文档。
