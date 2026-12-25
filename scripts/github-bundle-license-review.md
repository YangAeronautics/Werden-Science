# 第三方许可补充与核对记录（W43，2026-12-21）

本记录处理 `release:pack` 24 包运行依赖闭包中曾缺少根许可文本的两个锁定包；不代替整体清权结论，也不代表未经发布审批即可公开分发。

## 1. `@napi-rs/canvas-win32-x64-msvc@0.1.100` — 已建立权威对应，作为许可 supplement

| 项目 | 核对结果 |
| --- | --- |
| 锁定身份 | `@napi-rs/canvas-win32-x64-msvc@0.1.100`，integrity `sha512-MyT1j3mHC2+Lu4pBi9mKyMJhtP6U7k7EldY7sj/uS5gJA65gTXt8MefJQXLJo5d/vZbuWmfxzkEUNc/urV3pHA==`（与最终候选 `64882e37` 锁文件 `pnpm-lock.yaml` 一致，闭包仍包含该包） |
| npm 元数据 | `https://registry.npmjs.org/@napi-rs%2fcanvas-win32-x64-msvc/0.1.100`：`license: MIT`、`repository.url: git+https://github.com/Brooooooklyn/canvas.git`、`gitHead: db337893b9b53483050ca7b24c6d306e4da06741` |
| 发布来源证明 | npm SLSA provenance（`https://registry.npmjs.org/-/npm/v1/attestations/@napi-rs%2fcanvas-win32-x64-msvc@0.1.100`）`resolvedDependencies` 的 `gitCommit` 同为 `db337893b9b53483050ca7b24c6d306e4da06741`；构建 workflow 为 `Brooooooklyn/canvas/.github/workflows/CI.yaml`（run 24946011177 attempt 2） |
| 上游版本核对 | `https://raw.githubusercontent.com/Brooooooklyn/canvas/db337893b9b53483050ca7b24c6d306e4da06741/package.json`：`@napi-rs/canvas` 版本 `0.1.100`；同 commit `npm/win32-x64-msvc/package.json`：`@napi-rs/canvas-win32-x64-msvc` 版本 `0.1.100`、`license: MIT` |
| 许可原文 | `https://raw.githubusercontent.com/Brooooooklyn/canvas/db337893b9b53483050ca7b24c6d306e4da06741/LICENSE`（2026-12-20 获取），1075 字节，SHA-256 `8802fecf9da4367bc23bcf20b21cc143785fc6c92b152f3fa7fbe6ce08d344d6`；MIT 全文，版权行 `Copyright (c) 2020 lynweklm@gmail.com`（与 npm 维护者邮箱一致） |
| 本地 supplement | `scripts/github-bundle-license-supplements.json`（SHA-256 `f8295c0fc58b422c33626237b73f5a84c7b176a7660b1fedd794b2c88087e592`）+ `scripts/github-bundle-license-supplements/napi-rs-canvas-win32-x64-msvc-0.1.100-LICENSE.txt`（与上游原文逐字节一致） |

处理方式：不改原 tarball 字节；构建时校验 supplement 清单哈希、目标 integrity、包名/版本、package.json 的 `license` 与 `repository`、许可文本 SHA-256，通过后把 `LICENSE` 写入该包在分发树中的目录（最终树 `node_modules/@napi-rs/canvas-win32-x64-msvc/LICENSE`，SHA-256 同上），并写入 `github-bundle-source.json` 的 `licenseSupplements`。该包 `license: MIT` 声明与实际许可文件一致。

## 2. `client-only@0.0.1` — 历史上无权威对应；最终候选已移出运行时闭包

| 项目 | 核对结果 |
| --- | --- |
| 锁定身份（W31 旧候选） | `client-only@0.0.1`，integrity `sha512-IV3Ou0jSMzZrd3pZ48nLkT9DA7Ag1pnPzaiQhpW7c3RbcqqzvzzVu+L8gfqMp/8IM2MQtSiqaCxrrcfu8I8rMA==` |
| npm 元数据 | `https://registry.npmjs.org/client-only/0.0.1`：仅 `license: MIT`、`homepage: https://reactjs.org/`、`bugs.url: https://github.com/facebook/react/issues`；无 `repository`、无 `author`、无 `gitHead`；维护者 `sebmarkbage`，发布时间 `2022-09-03T01:07:11.981Z` |
| 发布 tarball 内容 | 仅 `error.js`（144 字节）、`index.js`（0 字节）、`package.json`（467 字节），无 LICENSE、无 README、无版权行 |
| React 仓库核对 | `facebook/react` 现重定向到 `react/react`；`packages` 目录下没有 `client-only`（或 `server-only`），`commits?path=packages/client-only` 与 `commits?path=packages/server-only` 均为空 |
| 上游 issue | `https://github.com/facebook/react/issues/27242`（现 `https://github.com/react/react/issues/27242`，2023-08-18 提出，2024-04-14 被 stale bot 关闭）：请求为 `client-only@0.0.1` 增加 LICENSE 文件；评论中有社区成员称 React 根 LICENSE 覆盖 `facebook/react/packages`，但**没有维护者确认**该许可适用于 `0.0.1` 的三个字节文件或给出 copyright 行；2026-09/10 仍有第三方追问权威版权声明，截至本记录无维护者答复 |
| W31 旧依赖路径 | `@werden-science/dsh-ui-kit@0.1.0` → `react-aria-components@1.23.0` → `client-only@0.0.1`（当时为 `react-aria-components` 的普通 `dependencies`） |
| 最终候选 64882e37 处理 | 研发在 `64882e37`（`fix(ui-kit): move react-aria-components to build-time dependencies`）把 `react-aria-components` 移为 `ui-kit` 的 `devDependencies`；最终 `--plan` 只剩 103 个第三方归档，`client-only`、`react-aria-components` 均已不在运行时闭包。分发树及干净消费环境安装结果均确认二者不存在。 |
| 许可结论 | W31 阶段未建立权威对应，故没有为 `client-only` 伪造或添加 supplement；最终候选不再需要分发该包，因此运行时许可阻断解除。若未来运行依赖重新引入 `client-only`，仍须先取得适用于锁定版本的权威许可/版权声明，否则继续阻断。 |

## 3. 最终候选 64882e37 的许可与权利记录闭环

- 最终候选 `64882e37b7c9b9d2bc02db62acb9dec699e0f348` 的 24 包产物：`release-manifest.json` SHA-256 `e0cd6906e06ba3dcc4a6e119b9e4aeaeea22643deb3fcfc3c9ba9b2e15877724`，`pnpm-lock.yaml` SHA-256 `818e312c486f9a748890a67ca0127006207cd5b2ff4afdee0e352102fcaf7719`。
- 24 个内部包全部通过校验；103 个第三方归档全部通过安全解包、锁文件/integrity、许可/归属与导出检查；canvas 许可 supplement 通过校验并进入分发树。
- 最终候选 `packages/client/ui-kit/UI-DERIVATIONS.md` 已不再包含旧的 “Unresolved” 字样，而是记录权利持有人 A/B/C/D 确认、`ASSET-LICENSES.md` 与 `gist`/`open-in-browser` 两段代码的净室替换结论；工具相应更新为接受“未决权利”或“已记录权利确认与归属/净室替换”两种合规记录，但仍要求 `THIRD-PARTY-NOTICES.txt` 与 `UI-DERIVATIONS.md` 存在、非空且包含归属/权利上下文。
- 本工具只做结构与许可文本校验，不替代总负责人发布审批；真实 GitHub 匿名安装与 DSH Web/Desktop 宿主验收另行由质量与验收执行。
