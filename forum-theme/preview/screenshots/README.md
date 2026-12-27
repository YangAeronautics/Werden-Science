# 预览截图 · 目录说明

这些图都用 `tools/render.mjs` 生成的 `preview/pages/*.html` + `theme/forum.css` 源样式，在无头 Chrome 里截取（不访问线上）。

| 前缀 | 版本 |
| --- | --- |
| `live-*` | 线上默认主题（2026-12-25 初抓取，对照用） |
| `v2-*` | 主题第一版「期刊目次」：目次条目列表 |
| `v12-*` | 主题 v1.2.x：讨论列表纸面卡片 + 讨论详情纸底刊头 + 登录弹窗（v1.2.1 起弹窗只剩 OIDC 按钮） |
| `v122-*` | **v1.2.2 直接登录**：跳转等待期遮罩隐藏、无脚本时的降级弹窗（`tools/test-direct-login.mjs` 生成） |

## v12 截图清单

桌面视口 1440×1000（DPR 1），移动端 390×844（DPR 2）；登录弹窗 1280×900（DPR 2）。截图脚本：`tools/capture-previews.mjs`；逐图指标：`probe-report-v12.json`。

| 文件 | 内容 |
| --- | --- |
| `v12-home-light.png` / `v12-home-dark.png` | 首页卡片列表（浅色 / 深色）——首屏 |
| `v12-home-full-light.png` / `v12-home-full-dark.png` | 首页整页（10 张卡片） |
| `v12-home-light-hc.png` / `v12-home-dark-hc.png` | 首页高对比模式的卡片列表 |
| `v12-home-guest-light.png` | 游客首页：置顶未读帖显示两行摘要（其余卡片暂无摘要数据，见 README「已知边界」） |
| `v12-tag-help-light.png` / `v12-tag-help-dark.png` | 版块 / 标签筛选页（同一套卡片） |
| `v12-detail-light.png` / `v12-detail-dark.png` | 讨论详情页顶部：纸底刊头、标签胶囊、宋体标题、双线；右侧时间线保持 Flarum 原样 |
| `v12-login-light.png` / `v12-login-dark.png` | 登录弹窗（浅色 / 深色）：**v1.2.1 起只有「登录」标题 +「使用 Werden 科研账号登录」按钮 + 关闭**，本地管理员表单已隐藏；背景即卡片列表 |
| `v12-home-mobile-light.png` / `v12-home-mobile-dark.png` | 手机首页卡片（40px 头像；摘要两行截断） |
| `v12-detail-mobile-light.png` / `v12-detail-mobile-dark.png` | 手机讨论详情顶部 |
| `v12-login-mobile-light.png` | 手机登录弹窗（v1.2.1：标题 + OIDC 按钮 + 关闭） |

## v1.2.2 直接登录测试（`tools/test-direct-login.mjs`）

| 文件 | 内容 |
| --- | --- |
| `direct-login-test-report.json` | 6 项检查：click / baseUrl / observer / cssHide / nonLoginModal / fallback 的目标 URL、`returnTo`、类名与计算样式（`allOk: true`） |
| `v122-direct-login-redirecting.png` | 给 `<html>` 加 `ws-oidc-redirecting` 后的等待期：登录弹窗与遮罩已隐藏（`display:none`） |
| `v122-direct-login-fallback.png` | 不加载 `direct-login.js` 时的降级：单按钮登录弹窗仍正常（OIDC 按钮居中，表单仍为 `display:none`） |

跳转目标形如 `/auth/oidc?provider=werden&returnTo=%2Fpreview%2Fpages%2Findex-guest.html%3F...`（本地静态服务用占位页代替 Keycloak，只验证目标地址；线上 floxum-oidc 会 302 到 `accounts.werdenai.com`）。

## 注意

- 本地预览直接加载 `theme/forum.css` / `theme/forum-tokens.css` 源文件，浏览器能正确解析 `grid-column: 1 / -1` 和 `rgb(a b c / x)`；**Flarum 打包时用 LESS 编译会把 `/` 当除法**，所以这两种写法已在源里改成 `grid-column-start/end` 和逗号 `rgba(...)`。打包后仍要检查编译产物，见 `../README.md`「陷阱」一节。
- 两行摘要的槽位（`.item-excerpt`，两行截断）已做；v1.2.0 上线时 Server 已启用 `fof/synopsis` 2.0.1，普通帖也会输出 `.item-excerpt`（见 `../README.md`「已知边界（v1.2）」）。
- 预览示例数据：`tools/sample-data.mjs`（头像用主题的 16 张墨线默认头像；置顶帖示例改为未读并带 100 字摘要，用来验证两行截断）。`detail.html` 的 3 楼示例帖在 `tools/render.mjs` 的 `DETAIL_POSTS` 里。
