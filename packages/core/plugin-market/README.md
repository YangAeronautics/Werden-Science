# @werden-science/dsh-plugin-market

## Overview

`@werden-science/dsh-plugin-market` 是科研能力市场的 Host 编排器。它消费 `werden-plugin.v2` 确认票据，按宿主证据调用 `pluginManager.installBundle`，再用 `listBundles` / `listPlugins` 探测就绪状态，并把结果写到数据根 `.werden/plugins/`。路径只通过 `@werden-science/dsh-workspace` 的 `SCIENCE_LAYOUT.pluginsRoot` 解析。

Bridge 只转发 `plugins/preview`、`plugins/confirm-install`、`plugins/status`、`plugins/settings`。确认安装必须先消费一次性 v2 票据；重放或过期返回 `410 IMPORT_PREVIEW_EXPIRED`。

宿主能力一律特性检测。缺少 `pluginManager` 或其安装/探测方法时，状态为 **未就绪**，并带 `degraded` 与 `reason`。`installBundle` 只用于首次安装，不当更新器。只有 `application === 'applied'` 且清单显示插件行 `enabled === true`、`fiberPhase === 'active'` 才报 **已就绪**。`restart-required` 记为 **配置中** / 需重启。

若 `werden-calc` 已由 science 组合包装配，编排器直接记为 **已就绪**，不再插入同一插件 id。当前没有可供市场调用的独立 calc 钉扎 spec；未装配时该插件标为 **未就绪**，并给出宿主安装说明。市场 spec 必须是 `inspect` 能接受的形态，禁止把相对路径传给 `installBundle`。

宿主公开提供 `removeBundle`、`setBundleEnabled`、`setPluginEnabled`。第一期产品仍不提供卸载按钮，但不会声称宿主缺少这些方法。

## Model Experience

本包不注册模型工具、不改提示词。安装与探测只服务市场确认流。

#### KV Cache effect

不改动模型提示词、工具目录或普通 DSH 会话的可复用前缀。

## Known Limitations and Deferred Work

- 独立 calc bundle 的钉扎 spec 仍为 UNKNOWN；补齐并复测宿主安装前保持降级。
- Desktop 壳上的 `pluginManager` 行为未实测，缺失方法时显式降级。
- 第一期不提供卸载按钮，尽管宿主已有公开卸载/停用方法。
- 市场界面的 **使用** / **设置** 由 `@werden-science/dsh-ui-kit` 调用本包的预览、确认、状态与设置路由。
