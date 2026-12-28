# Werden-Science 发布流程试跑记录（2026-12-27）

> 本文件是本轮流程试跑的唯一工作日志。每完成一步就更新，避免上下文过长后丢失事实。
> 本轮目标：按已拍板的 Next / Stable 流程尽量往下走，记录 PASS / FAIL / NOT_RUN / EXTERNAL_REQUIRED。
> 本轮不做对外真发：不打公开 tag、不发 GitHub Release、不切 Latest、不发 npm、不切 OBS latest、不改官网 / 论坛 / 公告栏。
> 2026-12-27 21:17 北京时间：`#49` 已合入 `main`（`464c042`）。随后确认 `main` 实际有 26 个公开包；本文件继续作为唯一工作日志，记录真发阻塞、安装包优化验收，以及后续正式 Stable 全流程要自动化的缺口。
> 2026-12-27 23:05 北京时间：下次 Stable 要把独立 calc bundle 一起发出去。社区 `werden-plugin.v2` 清单必须等这次发版、并用新版本复测 H83 之后才能上架。当前不真发，也不改 H83 / 市场就绪状态。
> 2026-12-28：`#51` 已合入 `main`（`6c297da`），`#50` 被 `#51` 取代并关闭。下文中 21:17 之后由 `#50` 试跑分支记录的内容保留为试跑证据；其中 26 包接线的剩余收尾（预构建审计计数、Release 资产检查、文档与本日志）并入收尾 PR（#52），当前 `main` 已包含全部 26 包发布接线。

核对起点：试跑开始时 `origin/main` = `60539bfc75fcbaf396097d0da81bbfe134c16c8d`（`ci(release): remove the Next Release schedule trigger (#45)`）。
2026-12-27 17:49 北京时间之后，`origin/main` 前进到 `108fed12e0923767b93008b102eb23d6737b28b1`（`#10`）。
2026-12-27 18:00 北京时间前后，`origin/main` 再前进到 `1d3e2cc5d8e82e3bc4f3bda85343c07709db1551`：`#10`、`#29`、`#46` 已合入。`#46` 带来 `windows-installer-publish.yml` 与 `scripts/obs-presign.mjs`。
2026-12-27 18:21 北京时间，`origin/main` 再前进到 `099188031e19a810a7d77a85662160debe1d38f4`（`#48`：安装包 publish 的 Summary 步不再把成功发布标成失败）。本分支发布接线文件与这些合入无重叠。
试跑分支：`cursor/release-process-trial-0cc9`。

## 已拍板的流程口径

| 项 | 决定 |
| --- | --- |
| 兼容测试 | 从最高已发布 DSH 向下测到声明下界 |
| Next 用户路径 | 只测界面右上角更新提示能否完成更新 |
| Stable 用户路径 | Web / Desktop 命令行与提示词、Windows 安装包，外加右上角更新提示 |
| 安装包分发 | 只有 Stable 上传华为云 OBS；官网固定 latest 地址 |
| 官网 / 论坛 / 公告栏 | 只有 Stable 更新；文案先和用户打磨 |
| 独立 calc bundle | 下次 Stable 与锁步包一起发新版本；不复用已发布的 `0.2.0`。社区清单等发版并复测 H83 后再上架 |
| 本轮范围 | 走通流程，不立刻对外真发 |

## 当前仓库事实（试跑开始时）

- 当前 Latest：`v0.2.0`。仓库尚无 Next Release。
- 0.2.1 候选曾在 DSH `0.3.0-rc.5` → `rc.1` 的 Web + Desktop 验收 PASS，但未发布。
- `main` 上 `@werden-science/dsh-science` 已依赖 `@werden-science/dsh-forum`，但 forum 仍是 `"private": true`。`release:check` 要求恰好 24 个公开包，且公开包不能依赖非公开内部包。
- Next / Stable workflow 目前都只能手动 `workflow_dispatch`，默认 `dry_run=true`。
- 本机默认 Node 是 `v22.24.0`，仓库要求 `^24.22.3 || >=26.13.1`。
- 本机没有 `dsh`、没有 `makensis`、没有 `node_modules`。Python `3.12.10` 可用。
- 开放 P0 / `release-blocker` issue：0。开放 issue 只有 `#3` 画布衍生连线。

## 开放 PR（2026-12-27 17:43 北京时间实时查询；18:00 复核；18:42 再核 main；18:43 再核开放列表）

| PR | 状态 | 对本轮试跑的意义 |
| --- | --- | --- |
| [#46](https://github.com/YangAeronautics/Werden-Science/pull/46) | 已合入 `main`（`1d3e2cc`） | OBS 上传 workflow 现已在 `main`。本环境仍不能 `workflow_dispatch`。 |
| [#48](https://github.com/YangAeronautics/Werden-Science/pull/48) | 已合入 `main`（`0991880`） | 修正 publish Summary 步在 `dry_run=false` 时误失败。 |
| [#49](https://github.com/YangAeronautics/Werden-Science/pull/49) | 已合入 `main`（`464c042`，21:17 北京时间） | 25 包接线与本日志已进 `main`。合入后 `main` 实际是 26 个公开包，因为插件市场包也已公开。 |
| [#50](https://github.com/YangAeronautics/Werden-Science/pull/50) | 已关闭，未合并（被 `#51` 取代） | 26 包接线草稿。`#51` 合入 `main` 后已补上 25→26 发布脚本与 `plugin-market` 预构建目录表；其余收尾由 #52 承接。本日志的 calc 发版顺序与试跑记录保留在此。 |
| [#39](https://github.com/YangAeronautics/Werden-Science/pull/39) | 已关闭，未合并 | 旧 25 包草稿。关闭动作不是本试跑执行的。 |
| [#31](https://github.com/YangAeronautics/Werden-Science/pull/31) | 草稿，仍开放 | 旧 Windows 离线安装包。真机 D1 FAIL。不要把它当成正式 Stable 安装包。 |
| [#24](https://github.com/YangAeronautics/Werden-Science/pull/24) / [#25](https://github.com/YangAeronautics/Werden-Science/pull/25) / [#26](https://github.com/YangAeronautics/Werden-Science/pull/26) / [#27](https://github.com/YangAeronautics/Werden-Science/pull/27) / [#30](https://github.com/YangAeronautics/Werden-Science/pull/30) / [#47](https://github.com/YangAeronautics/Werden-Science/pull/47) | 已合入 `main` | 插件市场与独立 calc 包已在 `main`。因此公开包从 25 变成 26。 |
| [#29](https://github.com/YangAeronautics/Werden-Science/pull/29) | 已合入 `main`（`fd115d1`） | 论坛 OIDC 注册门。 |
| [#10](https://github.com/YangAeronautics/Werden-Science/pull/10) | 已合入 `main`（`108fed1`） | 论坛主题/auth 源。 |

本轮不关闭任何 PR。`#39` 的发布接线已在 `#49` 上按当前 `main` 重做。

## 步骤账本

状态只用：`PASS` / `FAIL` / `NOT_RUN` / `EXTERNAL_REQUIRED` / `IN_PROGRESS`。

### 共用前半段

| 步 | 动作 | 状态 | 证据 / 备注 |
| --- | --- | --- | --- |
| 0 | 建立本日志 | PASS | 本文件 |
| 1 | 取最新 main、查 P0 | PASS | 起点 main `60539bf`；复核时已到 `0991880`。P0 = 0 |
| 2 | 准备 Node 24 与依赖 | PASS | 便携 Node `v24.24.0`；`pnpm install --frozen-lockfile` 完成 |
| 3 | 在当前 main 上复现 pack 失败 | FAIL（预期） | `release:check`：`dsh-science` 依赖非公开的 `dsh-forum`；同时缺 build 产物。公开包计数当时仍是 24，因为 forum 还是 private |
| 4 | 从当前 main 重建 25 包发布接线 | PASS | forum 已公开；release / npm / 预构建计数改为 25。`werden-forum` 仍 `disabled: true`。`pnpm run build` PASS。补审 `highlight.js` BSD-3-Clause 与 `dompurify` 双许可证（本分发取 Apache-2.0），并重写 `THIRD-PARTY-NOTICES.txt` |
| 5 | gate / release:check / pack | PASS | 干净工作树、`TZ=UTC`、Node 24、matplotlib 可用时，`pnpm run gate` 六道门禁全部 PASS（pipeline 741793ms）。`release:check` 五版 rc.1–rc.5 PASS。Next `0.3.0-next.20261227` 与 Stable `0.3.0` 均在隔离 worktree pack PASS：25 tarball + manifest + SHA256SUMS，`verify-dir` 27 文件，含 `dsh-forum`。 |
| 6 | Windows 预构建分发提交 D | PASS | 先因入口依赖计数仍写 23 而 FAIL。改为 24 后：Next 本地 D `232448c499e0d3028969352afb8d5f6d5c514b43`（源 `83dc411`，12752 文件）；Stable 本地 D `9cfea2945e993f74c26cb2567ef1c5a930131c49`（源 `312a730`）。均未推送。D 树含 24 个 `@werden-science` 内部包，含 `dsh-forum` |
| 7 | 推临时验收引用 | NOT_RUN | 本轮不对外发布；若只做 dry-run，可停在本地 D |
| 8 | 最高 DSH 向下真机矩阵 | PASS | 公开 `v0.2.0` 的 Web CLI：DSH `0.3.0-rc.5` → `rc.1` 五个隔离 profile 上 `plugin add github:...#v0.2.0` 均退出 0，`--dump-config` 出现 science bundle。rc.4–rc.1 安装 DSH 时用了 `--ignore-scripts`。这只证明当前公开 Stable 的 CLI 安装/配置合成，不是新候选，也不是 Desktop / 真机 UI |

### Next 后半段

| 步 | 动作 | 状态 | 证据 / 备注 |
| --- | --- | --- | --- |
| N1 | Next dry-run 计划与 pack | PASS | 隔离 worktree 从 `152361e` 盖戳本地提交 `83dc411`（未推送）：版本 `0.3.0-next.20261227`，changelog 用 `--from dda04d0`。`release:check` / `release:pack` / `verify-dir` PASS，25 包。本地 D 树在 rc.5 隔离 profile `plugin add` 退出 0，安装版本 `0.3.0-next.20261227`，`werden-forum` 仍 `disabled: true`。GitHub `workflow_dispatch` 仍 `EXTERNAL_REQUIRED`。workflow 自身仍会因找不到 merged stable tag 而不传 `--from` |
| N2 | 打 Next tag / 发 prerelease | NOT_RUN | 本轮不真发 |
| N3 | 右上角更新提示 | NOT_RUN | 需要已发布的 Next Release 和已装旧版环境 |

### Stable 后半段

| 步 | 动作 | 状态 | 证据 / 备注 |
| --- | --- | --- | --- |
| S1 | Web / Desktop 命令行与提示词安装 | IN_PROGRESS | 当前公开 `v0.2.0`：GitHub tag 在 rc.5→rc.1 隔离 profile 安装退出 0。Web 提示词契约：隔离 `DSH_HOME`、DSH `0.3.0-rc.5`、profile `web`，执行 `dsh plugin --profile web add @werden-science/dsh-science@0.2.0` 退出 0；`--dump-config` 出现 science bundle，无 skipping/disabling。随后 `dsh --profile web` 打开 UI：左下角「科研工作台」可见，工作台首页「全部课题 / 新建课题」渲染 PASS。新 Stable 候选本地 D `0.3.0` 与 Next 本地 D 在 rc.5 `plugin add` 退出 0，`--dump-config` 中 `werden-forum` 仍 `disabled: true`。`@werden-science/dsh-forum@0.3.0` 的 `npm publish --dry-run` 退出 0（提示未登录）。`npm view @werden-science/dsh-forum` 仍 404。Desktop 未安装，Desktop CLI / 提示词 NOT_RUN。新候选未公开发布。这是当前公开 0.2.0 的 Web 路径，不是新 Stable 候选的公开安装 |
| S2 | 打 Windows 安装包 | PASS（本地试编译） | 本机已装 NSIS 3.13。`#31` 工作树 Pester 48/48 PASS。合成 payload 的 smoke exe 编译 PASS（115248 字节，不可发布）。官方 DSH Desktop rc.5 安装包 pins PASS：312752944 字节、SHA-512 与 Authenticode 主体匹配。用本地 Stable `0.3.0` 的 25 个 tarball + 官方安装包打出未签名 `WerdenScienceSetup-0.3.0.exe`：632498782 字节，sha256 `15e9cbe8c8366a5d0d63994e1472ca114265a45b397da2823ba34eb882b6bd8a`。`#31` 未合入 `main`。未运行该 exe |
| S3 | 安装包真机 | NOT_RUN | `#31` README 要求开发机不运行安装包。上次预检 D1 FAIL。本轮未在干净 QA 账户安装 |
| S4 | 上传 OBS versions/ | EXTERNAL_REQUIRED | 本 Agent 未 dispatch、未上传本轮 `0.3.0` 试编译包。主人先跑通 [stage-upload #52091902310](https://github.com/YangAeronautics/Werden-Science/actions/runs/52091902310)（`0.2.0-preflight`）。随后 [publish #52092724892](https://github.com/YangAeronautics/Werden-Science/actions/runs/52092724892) 已写入 versions/、latest/、latest.json。`latest.json` 版本是 `0.2.0-preflight`，sha256 `76650e673029d1813b1e8de741379fe5b94be030fc8cd7283834a31d84794334`，614303616 字节。manifest 写明 `NOT field-accepted, link-verification only` |
| S5 | 文案打磨 | NOT_RUN | 需用户一起改 |
| S6 | Stable tag / Release / npm | NOT_RUN | 本轮不真发。额外阻塞：`@werden-science/dsh-forum` 尚未在 npm 上存在。npm Trusted Publishing 只能给已存在的包配置，OIDC 不能创建新包。Stable `dry_run=false` 在 bootstrap 完成前会失败。本分支给 npm job 加了存在性检查：dry-run 只警告，真发直接失败 |
| S7 | 切 OBS latest 并用固定地址复验 | PASS（哈希复验） | 主人已把 latest 指到 `0.2.0-preflight`。本试跑下载版本化 exe，字节 614303616，sha256 与 `SHA256SUMS` / `latest.json` 一致。未运行安装包。这不是新 Stable 安装包验收 |
| S8 | 右上角更新提示 | NOT_RUN | 当前公开 0.2.0 Web UI 未见更新提示。要从 v0.2.0 更到新 Next/Stable，需先有对应 Release |
| S9 | 官网 / GitHub / 论坛 / 公告栏 | NOT_RUN | 仅 Stable，且需用户确认文案 |

## 版本规划事实

- 从 `v0.2.0` 到当前 `main` 有 `feat` 提交（论坛 F1–F3、账号注册入口等），`release-version.mjs next-base` 自动算出 **`0.3.0`**，不是此前口头说的 `0.2.1`。以源码提交 `dda04d0d` 为 `--from` 时同样得到 `0.3.0`。
- 当前 lockstep 版本仍是 `0.2.0`（根 + 25 公开包，0 个 private）。
- 仓库尚无 Next tag。UTC 日期本轮为 `20261227`。若按自动 base，Next 版本会是 `0.3.0-next.20261227`。
- `v0.2.0` 是 annotated tag，指向孤儿分发提交 `3287e7f00efeb41d9737ce38077d80c87752146d`，**不是** `main` 的祖先。`git tag --merged HEAD` 为空。Next workflow 因此走 fallback：用根版本 `0.2.0` 且 **不传 `--from`**，changelog 会吃进全部历史。这是流程缺陷，本轮先记录。
- 源码提交 `dda04d0d0a8b7f4c1da8dfaa87b5344f544eec08` 默认 clone/`fetch --tags` 后本地没有，需要显式 `git fetch origin <sha>`。它也不是 `main` 祖先（v0.2.0 是 squash 合入）。
- npm 上 `@deepseek-ai/dsh` 最高已发布是 `0.4.0-rc.1`，超出声明范围 `>=0.3.0-rc.1 <0.4.0-0`。范围内最高已发布是 `0.3.0-rc.5`。兼容测试从范围内最高版向下。
- 开放 P0 / `release-blocker`：0。开放 issue 仍只有 `#3`。`release-blockers.mjs` 本地因缺 `GH_TOKEN` 失败；P0 结论改用 GitHub API 只读查询。
- Actions Variables 列表本集成账号 403，无法确认 `RELEASE_NEXT_BASE` / `RELEASE_DSH_TARGET`。

## 阻塞与环境缺口

1. 当前 main 上 `dsh-forum` 仍 private。本分支已改公开；rebase 后接线提交是 `fbb05de`。
2. 本机默认 Node 22；试跑命令改用便携 Node `v24.24.0`。`pnpm` 仍可能报 Node 22 警告，发布脚本直接用 Node 24 执行。
3. DSH CLI 已能装。Desktop 与干净 QA 账户仍没有。本机无 Visual Studio nmake，DSH 的 koffi 源码重编会失败，需 `--ignore-scripts`。官方 Desktop rc.5 安装包已下载并核对 pins，但未安装。
4. 安装包脚本在 #31，未进 main；上次真机 D1 FAIL。本机现已有 NSIS 3.13，本地能编译 smoke 与完整未签名 exe，但仍未做真机安装。
5. OBS 上传 workflow 已随 `#46` 进入 `main`。主人已把 `0.2.0-preflight` 写到 versions/ 与 latest。本 Agent 不能 dispatch。该 preflight 安装包此前真机 D1 FAIL，不能当成 Stable 安装包验收通过。本轮本地 `0.3.0` 试编译包未上传。
6. 本 Agent 不能用 `gh` 写操作触发 workflow；本地能跑的步骤本地跑，GitHub 手动发布记 `EXTERNAL_REQUIRED` 或 `NOT_RUN`。
7. ui-kit 第三方声明原先未覆盖论坛引入的 `highlight.js` / `dompurify`。本分支已补审并重写 notices；这不是完整权利清算。
8. 本机缺 `vcruntime`/`msvcp140` 系统运行库时，matplotlib 的 kiwisolver 无法加载。gate 跑的过程中不要改工作树，否则会报 build drift。
9. `@werden-science/dsh-forum` 在 npm 上仍 404。npm 文档要求先有包才能在 Settings 里加 Trusted Publisher；OIDC 不能做新包的首次发布。真发 Stable 前需要维护者 bootstrap 该包并配置 trusted publisher。

## 时间线

- 2026-12-27 17:43 北京时间：开始试跑。已 fetch main，核对开放 PR / issue，创建分支 `cursor/release-process-trial-0cc9`，写下本日志。
- 2026-12-27 17:50 北京时间：装好 Node 24.24.0 与依赖。`gate-preflight` PASS。当前 main 的 `release:check` FAIL，关键错误是 `@werden-science/dsh-science: dependencies.@werden-science/dsh-forum is not a public package in this release`。
- 2026-12-27 17:55 北京时间：开始在本分支重建 25 包接线。未关闭 #39。论坛插件默认仍禁用。
- 2026-12-27 18:05 北京时间：`pnpm run build` PASS。`release:check` 五版 rc.1–rc.5 PASS。`next-base` = `0.3.0`。首次 pack 在 `dsh-ui-kit` 停下：`highlight.js@11.13.0: BSD-3-Clause`。其余 24 个 tarball 已生成，含 `dsh-forum`。
- 2026-12-27 18:10 北京时间：补审 BSD-3-Clause 与 DOMPurify 双许可证，重写 notices。第二次 `release:pack` PASS，25 包，`verify-dir` 27 文件。
- 2026-12-27 18:12 北京时间：装好 DSH CLI `0.3.0-rc.5`。OBS latest exe / latest.json 匿名 HEAD 仍 403。Next 计划 dry-run 得到 `0.3.0-next.20261227`。发现 `v0.2.0` tag 不在 main 历史上，Next workflow 的 `tag --merged HEAD` 找不到稳定 tag。
- 2026-12-27 18:13 北京时间：隔离 profile 安装公开 `github:YangAeronautics/Werden-Science#v0.2.0` PASS，`--dump-config` 出现 science bundle。完整 gate 仍在跑。
- 2026-12-27 18:00 北京时间（机器钟 02:00 PST）：完整 `pnpm run gate` 结束，pipeline FAIL，3 个测试失败。同期 `origin/main` 已到 `1d3e2cc`（`#10` `#29` `#46`）。开放 PR 现为 `#39` `#31` `#24` `#27` `#30` `#25` `#26`。开放 issue 仍只有 `#3`，P0 = 0。
- 2026-12-27 18:14 北京时间：npm 隔离安装 `@werden-science/dsh-science@0.2.0` 退出 0，`--dump-config` 出现 science bundle。`@werden-science/dsh-forum` 仍 404。
- 2026-12-27 18:02 北京时间：试跑分支 rebase 到 `origin/main` `1d3e2cc`，无冲突。`main` 上 forum 仍 private，preflight 仍要求 24 包。已安装 gate Python 依赖。论坛日期测试在 `TZ=UTC` 下 PASS。
- 2026-12-27 18:02 北京时间：医学包测试在补齐 matplotlib/`msvcp140.dll` 后 PASS。提交 `a12482c`：25 包接线 + 本日志。
- 2026-12-27 18:01 北京时间：主人 dispatch 的 Windows Installer Publish `52091902310` 成功，仅为 `0.2.0-preflight` 的 stage-upload。
- 2026-12-27 18:04 北京时间：Next 计划复核仍为 `0.3.0-next.20261227`。OBS latest 仍 403。
- 2026-12-27 18:15 北京时间：第二次 gate 因改日志触发 build drift FAIL。DSH rc.4 隔离安装公开 `v0.2.0` PASS。
- 2026-12-27 18:27 北京时间：干净树重跑 `pnpm run gate` 全部 PASS。
- 2026-12-27 18:22 北京时间：公开 `v0.2.0` 在 DSH rc.3 / rc.2 / rc.1 隔离 profile 安装 PASS。
- 2026-12-27 18:29 北京时间：Next dry-run pack `0.3.0-next.20261227` PASS。随后 vendor 因入口包内部依赖计数仍写 23 而 FAIL。
- 2026-12-27 18:12 北京时间：主人 publish run `52092724892` 已把 `0.2.0-preflight` 写到 OBS latest；workflow 因 Summary 步失败。`#48` 随后合入。
- 2026-12-27 18:36 北京时间：修好 24 内部包计数后，Next 本地 D `232448c` PASS；本地 D 树在 rc.5 安装 PASS。
- 2026-12-27 18:41 北京时间：Stable dry-run `0.3.0` pack PASS；`dsh-forum` npm dry-run PASS；Stable 本地 D `9cfea29` PASS；本地 D 树在 rc.5 安装 PASS。
- 2026-12-27 18:42 北京时间：OBS latest / latest.json / 版本化 preflight exe 匿名访问均为 200。`origin/main` = `0991880`。
- 2026-12-27 18:43 北京时间：试跑分支 rebase 到 `0991880`，无冲突。本地 dry-run 盖戳提交仍是 rebase 前 worktree 里的对象，未推送。
- 2026-12-27 18:43 北京时间：推送 `cursor/release-process-trial-0cc9`，打开 [#49](https://github.com/YangAeronautics/Werden-Science/pull/49)。开放列表新增 `#47`（插件市场文档，不阻塞本轮）。
- 2026-12-27 18:44 北京时间：`#31` Pester 48/48 PASS。winget 装好 NSIS 3.13。官方 DSH Desktop rc.5 安装包 pins PASS。
- 2026-12-27 18:45 北京时间：下载 OBS `0.2.0-preflight` 安装包，614303616 字节，sha256 `76650e67...` 与指针一致。未运行安装包。
- 2026-12-27 18:46 北京时间：按 Web 提示词契约把 npm `0.2.0` 装进隔离 `web` profile，退出 0。UI 上「科研工作台」入口与首页 PASS。未见右上角更新提示。
- 2026-12-27 18:49 北京时间：本地打出未签名 `WerdenScienceSetup-0.3.0.exe`，632498782 字节。未运行。
- 2026-12-27 18:57 北京时间：`npm view @werden-science/dsh-forum` 仍 404。确认 Trusted Publishing 不能创建新包。Stable npm job 增加存在性检查。
- 2026-12-27 19:01 北京时间：[#49](https://github.com/YangAeronautics/Werden-Science/pull/49) 提交 `41cb644` 的 [Release Tooling #52098311576](https://github.com/YangAeronautics/Werden-Science/actions/runs/52098311576) 两道检查全部 PASS。Validate prebuilt bundle tooling：5 个测试文件、69 个测试 PASS。Gate Python deps and runner specs：20/20 PASS。PR `mergeable_state=clean`。本轮仍不合并、不真发。Bugbot 对 OIDC 首次发布的意见已回复：dry-run 警告，真发失败；`dsh-forum` bootstrap 仍是维护者步骤。
- 2026-12-27 21:17 北京时间：负责人合并 `#49`。`main` = `464c042`。随后 [Release Tooling #52114327438](https://github.com/YangAeronautics/Werden-Science/actions/runs/52114327438) PASS。`#39` 已关闭未合并。开放 PR 只剩草稿 `#31`。
- 2026-12-27 23:05 北京时间：核对下次 Stable 的独立 calc 口径。当前 `main` calc 源码已是 bundle。本地 pack tarball 含 `dsh.bundle.patch`、`cordis.patch.yml` 和 `lib/`。已发布 npm `0.2.0` 不是 bundle，不能复用。forum / plugin-market 仍 404。H83 与市场继续 UNKNOWN / 未就绪。社区仓尚无 calc 清单。本轮不真发、不改 H83、不上架社区清单。

## `#49` 合入后的当前事实（2026-12-27 21:29 北京时间）

- `main` 上 26 个 `packages/*/*/package.json` 全部公开，0 个 `private: true`。
- 新增公开包：`@werden-science/dsh-forum`、`@werden-science/dsh-plugin-market`。
- `@werden-science/dsh-science` 依赖 25 个内部 `@werden-science/*` 包。
- `werden-forum` 仍 `disabled: true`。`werden-plugin-market` 已在 bundle patch 中启用。
- 合入后的发布脚本仍按 25 包 / 24 个内部依赖写死，且预构建清单没有 `plugin-market`。按当时的 `main` 打包会失败。
- 试跑分支把计数改成 26 / 25，并把 `plugin-market` 补进预构建目录表。`#51` 合入后 `main` 已含这些改动；#52 再补上预构建审计计数、Release 资产检查与文档。
- 试跑分支验证：定向测试 60/60 PASS；`validate-github-bundle-tool` 36/36 PASS；`typecheck` PASS；`pnpm run build` PASS；`release:check --dsh 0.3.0-rc.5` PASS（26 公开包）；`release:pack` PASS（26 tarball，含 `dsh-forum` 与 `dsh-plugin-market`）；`verify-dir` PASS（28 文件）。预构建 D 本步 `NOT_RUN`。
- 当前 `main` 与试跑分支的 `@werden-science/dsh-calc` 已声明 `dsh.bundle.patch: ./cordis.patch.yml`，`files` 含 `cordis.patch.yml`。`#25` 已合入，不用再单独开 calc 准备 PR。

## 为什么现在还不能真发

上一轮不能真发，首先是因为当时拍板“只试流程、不对外发布”。即便现在改口要真发，下面这些硬阻塞仍在。以后要定期自动发布，必须先把它们变成可重复步骤，不能靠口头绕过。

| 阻塞 | 状态 | 为什么挡住真发 / 自动化 | 谁来处理 |
| --- | --- | --- | --- |
| 公开包计数 25 / 预构建清单缺 `dsh-plugin-market` | 已修 | `#51` 已把 26 包接线合入 `main`；#52 补齐预构建审计计数、Release 资产检查与文档（此前 `main` 上 `release:check` / pack / 预构建 D 会失败；试跑分支 `release:check` 与 pack 已 PASS） | 已完成 |
| `@werden-science/dsh-forum` 在 npm 上 404 | EXTERNAL_REQUIRED | OIDC Trusted Publishing 不能创建新包。Stable `dry_run=false` 会在存在性检查失败 | 维护者在 npm 先发一个占位/首版，再给该包配置 trusted publisher：`Werden-Science` / `stable-release.yml` / environment `npm-publish` / `npm publish` |
| `@werden-science/dsh-plugin-market` 在 npm 上 404 | EXTERNAL_REQUIRED | 同上。26 包真发前两个新包都要 bootstrap | 同上 |
| 本 Agent 不能 `workflow_dispatch`，`gh` 只读 | EXTERNAL_REQUIRED | 不能替你点 Next/Stable/OBS workflow，也不能写 tag / Release / npm / OBS | 负责人 dispatch，或以后给自动化一条可写、可审计的发布通道 |
| Next 定时触发已在 `#45` 去掉 | 现状 | 现在 Next 也不会自己每天发。要恢复定期自动出版，需要重新打开 schedule，并先修好 `v0.2.0` tag 不在 `main` 历史上导致 changelog 不传 `--from` 的问题 | 仓库 workflow |
| Windows 安装包脚本不在 `main` | 现状 | `#31` 仍是草稿，且是旧的 24 包 + 解包 `pnpm-store` 方案。正式 Stable 不能拿它当安装包 | 先把已验收的提速安装包源码合入，再按 26 包 / 新版本重打 |
| 当前 OBS `latest` 仍是 `0.2.0-preflight` | 现状 | 该包 614303616 字节，且旧方案真机 D1 FAIL。不能当成新 Stable 安装包 | 新包装好并真机通过后再上传 versions/，最后才切 latest |
| Desktop CLI / 提示词、干净机安装、右上角更新 | NOT_RUN | 正式 Stable 要求这些用户路径。本环境没有 Desktop 真机矩阵，也还没有新 Release 可测更新提示 | QA / 发布后验收 |
| 官网 / 论坛 / 公告栏文案 | NOT_RUN | 只在 Stable 更新，且必须先和用户打磨确认 | 用户确认后才能改 |

结论：现在缺的是“能重复执行的真发条件”，包括 26 包接线、两个新 npm 包 bootstrap、可 dispatch 的发布权限、已合入并验收的安装包。流程试跑本身已经证明 pack / 本地 D / 公开 0.2.0 Web 安装可以走通。

## 安装包优化验收（用户提供的 `REPORT.md`，0.2.1-fast）

这是 `WerdenScienceSetup-0.2.1-fast.exe` 的真机报告，不是 `#31` 旧包，也不是本试跑本地打的 `0.3.0` 试编译包。

| 项 | 事实 |
| --- | --- |
| 被测包 | `WerdenScienceSetup-0.2.1-fast.exe`，371645211 字节，sha256 `1c1ac7f1e2fa2aa9379e6d81c2331565c43b830ac1ab9f8999869ce4180ae2b8`，未签名 |
| 内置内容 | 官方 DSH `0.3.0-rc.5` + Werden 插件 `0.2.0`（报告写 24 个包） |
| 对照旧包 | `0.2.0-preflight` 614303616 字节；新包小 39.5% |
| 提速做法 | 去掉约 433 MB 解包 `pnpm-store`；payload 改为 24 个插件 tgz + 99 个外部依赖 tgz；安装时临时 overrides + `--offline` |
| 真机主路径 | A1 / A2 / A4 / Final / D7 PASS。已装 DSH 时 Keep，不改 DSH；卸载保留 DSH 和科研数据 |
| 已修缺陷 | D1 离线安装失败、D4 解包/清理过慢和 snapshots 残留、D7 完成页不能立即启动 |
| 仍开放 | D2 取消无效、D3 先解包后查磁盘、D5 坏包英文弹窗、D6 重复启动无日志 |
| 未跑 | N1/N2 干净机、A3 旧版升级、A6–A11 最终包回归、签名 / SmartScreen 复测 |
| 源码位置 | 报告指向测试机本地 `installer-src-0.2.1-fast/`，不在当前 `main`，也不在 `#31` |

对正式 Stable 的含义：

1. 旧 `#31` / OBS `0.2.0-preflight` 不能再当候选。D1 已在 0.2.1-fast 上修好，但那是 0.2.0 / 24 包安装包。
2. 正式 Stable 需要用同一套提速方案，按当时的公开包数和新版本重打。`main` 现在是 26 包，不能继续按 24 包 payload 验收。
3. 干净机一键安装（没装 DSH）仍是 NOT_RUN。报告还写明 NSIS 未传 `-SilentDesktopInstall`，无 DSH 时会弹出官方安装向导。
4. 安装包仍未签名。A8 SmartScreen 要用最终包复测。
5. 本仓库目前拿不到 0.2.1-fast 源码，所以还不能在仓库内重打正式安装包。

## 下次 Stable 的独立 calc bundle（2026-12-27 23:05 北京时间）

用户拍板：下次 Stable 把独立 calc bundle 一起发出去。社区清单要等这次发版之后才能上架。本轮仍不真发。

| 核对项 | 状态 | 证据 |
| --- | --- | --- |
| 当前 `main` 的 calc 源码已是 bundle | PASS | `packages/global/calc/package.json` 有 `dsh.bundle.patch: ./cordis.patch.yml`，`files` 含 `cordis.patch.yml`。`packages/global/calc/cordis.patch.yml` 插入 `id: werden-calc` / `name: '@werden-science/dsh-calc'`。不用再单独开 calc 准备 PR |
| 试跑分支本地 pack 的 calc tarball | PASS | `dist/release/0.2.0/werden-science-dsh-calc-0.2.0.tgz` 含 `package/cordis.patch.yml`、`package/lib/index.js`、`package/lib/types/index.d.ts`；打包后的 `package.json` 含 `dsh.bundle.patch: ./cordis.patch.yml`。这是当前源码的本地 0.2.0 试打包，不是即将发布的 Stable 版本 |
| 已发布 npm `@werden-science/dsh-calc@0.2.0` | 不能复用 | `npm pack` 2026-12-27：30 个文件，无 `cordis.patch.yml`；发行 `package.json` 无 `dsh.bundle`。`latest` 仍是 `0.2.0`。下次 Stable 必须发新版本 |
| `@werden-science/dsh-forum` / `@werden-science/dsh-plugin-market` | EXTERNAL_REQUIRED | 2026-12-27 23:02 北京时间 `npm view` 仍 404。OIDC 不能创建新包，真发前必须先 bootstrap 并配置 trusted publisher |
| 新版本上 npm 后复测 `inspect` / `installBundle` | NOT_RUN | 必须用发版后的精确版本复测，并把结果写回宿主契约 H83 |
| 社区仓 `werden-plugin.v2` calc 清单 | NOT_RUN | `YangAeronautics/werden-science-community` 当前 `registry.json` 没有 plugin 条目。复测通过前不上架 |
| 独立 calc 安装 spec / 市场就绪 | 保持 UNKNOWN / 未就绪 | H83 仍写独立 calc spec 为 `UNKNOWN`。市场 README 与编排器仍把未装配的独立 calc 标为未就绪。本轮不改这些文件 |

H83 里有一句已经过时：它仍写“本仓 `packages/global/calc/package.json` 都没有 `dsh.bundle`”。当前 `main` 源码已经有 `dsh.bundle`。在新版本发布并复测之前，不改 H83 正文，也不把市场 spec 从 `UNKNOWN` 改掉。已发布的 `0.2.0` 仍然不是 bundle，这条失败证据继续有效。

下次 Stable 的 calc 顺序：

1. 发版打包时确认 calc tarball 含 `dsh.bundle.patch`、`cordis.patch.yml` 和构建后的 `lib/`。缺一项就停，不能拿已发布的 `0.2.0` 顶上。
2. npm 正式发布前，先在 npm 建好 `@werden-science/dsh-forum` 与 `@werden-science/dsh-plugin-market`，并配好 trusted publisher。否则 OIDC 发不了新包。
3. 新版本上 npm 之后，用这个精确版本复测宿主 `inspect` 和 `installBundle`，把结果写回 H83。
4. 复测通过后，再提交社区仓的 `werden-plugin.v2` calc 清单。
5. 在此之前，独立 calc 的安装 spec 继续标为 `UNKNOWN`，市场里保持未就绪。

## 正式 Stable 全流程前还要具备的条件

用户下一步会先处理各种 PR，再正式跑一次 Stable 全流程，并继续改这份 MD，好让以后能自动化。建议顺序：

1. 先合入 26 包发布接线，确认 `release:check` / pack / 预构建 D 在当前 `main` 能过。
2. 维护者 bootstrap `dsh-forum` 与 `dsh-plugin-market`，并配置 trusted publisher。
3. 把 0.2.1-fast 安装包源码合入，按 26 包和新版本重打，再做真机 A1/A2/A4 与干净机 N1/N2。
4. 再 dispatch Stable `dry_run=true`，核对 pack、D、npm dry-run。打包时确认 calc tarball 含 `dsh.bundle.patch`、`cordis.patch.yml` 和构建后的 `lib/`，且版本不是已发布的 `0.2.0`。
5. 用户确认后，才 `dry_run=false` 真发 tag / Release / npm / OBS，并做五条 Stable 用户路径和右上角更新。独立 calc bundle 随这次 Stable 的新版本一起上 npm。
6. 新版本上 npm 后，用该精确版本复测 `inspect` / `installBundle`，把结果写回 H83。复测通过后再提交社区仓 `werden-plugin.v2` calc 清单。在此之前市场保持未就绪。
7. 官网 / 论坛 / 公告栏文案必须先和用户打磨。

自动化缺口（写进后续 MD 优化清单）：

- 发布 Agent 需要可审计的 workflow dispatch 与只读回读，不能只靠本地 dry-run。
- 新包首次出现时，流程要自动停在 bootstrap，而不是让 OIDC 半发布。
- Stable pack 后自动检查 calc tarball 是否含 `dsh.bundle.patch`、`cordis.patch.yml` 和构建后的 `lib/`，并拒绝把已发布的非 bundle `0.2.0` 当成独立 calc 发行物。
- 新 calc 版本上 npm 后，H83 的 `inspect` / `installBundle` 复测和社区清单上架必须排在发版之后，不能提前改市场就绪状态。
- 安装包构建、真机验收、OBS versions/ → latest 必须串进 Stable，且 Next 不走安装包。
- Next 若要恢复定期出版，先恢复 schedule，并修好稳定 tag 不在 `main` 历史上的 changelog 起点。
- 每一步继续只在本文件记账，状态仍只用 PASS / FAIL / NOT_RUN / EXTERNAL_REQUIRED / IN_PROGRESS。

## Stable 0.3.0 候选（2026-12-29，未发布）

工作树：`C:\agent\repos\Werden-Science-wt-stable-030`，分支 `cursor/stable-0-3-0-release-0cc9`。起点 `origin/main` = `3e052614f8fb570743864f03606da197fb262581`。公开 Latest 仍是 `v0.2.0`。npm `@deepseek-ai/dsh` latest/next 仍是 `0.4.0-rc.1`，alpha 是 `0.4.0-alpha.3`。本轮不打 tag、不发 Release、不发 npm、不上传 OBS、不改官网 / 论坛 / 公告栏。

验证口径：Web 必须真实浏览器操作界面；Desktop 必须控制真实 Desktop 应用。CLI、`--dump-config`、curl 或只拉 HTML 不算 PASS。先前工作台打开截图只是冒烟，不是完整 Stable 验收。完整验收要求：隔离安装 → dump-config（仅诊断）→ 真实启动且不跳过/禁用 → 工作台进入/退出 → 最小科研路径 → 重启/刷新 → 卸载与残留检查。

| 项 | 状态 | 证据 / 备注 |
| --- | --- | --- |
| 锁步版本 0.3.0 | PASS | 根与公开包已 bump。calc 作为独立 0.3.0 bundle，不复用已发布 npm `0.2.0` |
| 应用内更新 npm + GitHub 路径 | PASS（代码） | `a7fe6df2` 允许 npm 与 GitHub 源。`47c673be` 修复 npm 恢复命令改写与 dispose 期间探测中止。Bugbot 两条线程已按该提交关闭。候选把 npm 裸版本识别为 registry，单测覆盖 `0.3.0` → `0.3.1` |
| 脚本模型最小科研路径 | PASS | 冒烟改为从 `webserver/entry-url` 收集登录 URL（`8dbe01e6`）。rc.1–rc.5、`0.4.0-alpha.1`、`0.4.0-alpha.2`、`0.4.0-rc.1` 的 `--backend-only --scripted-model` 均 PASS。真实外部模型对话仍为 EXTERNAL_REQUIRED |
| 已验证范围扩到通过验收的 0.4 预览 | PASS | `eec612b5` 将 verified 扩为 `0.3.0-rc.1`–`0.3.0-rc.5`、`0.4.0-alpha.1`、`0.4.0-alpha.2`、`0.4.0-rc.1`。`0.4.0-alpha.3` 仍在声明与已验证范围外 |
| PR #70 CI | PASS | head `bff64d7f7dbc035718f82076f08acbbb8c8f1f6f`：[Release Tooling #52407562832](https://github.com/YangAeronautics/Werden-Science/actions/runs/52407562832) 两道检查全部 SUCCESS。Gate Python deps and runner specs 用时 2m57s；Validate prebuilt bundle tooling 用时 20s。PR `mergeable=MERGEABLE`。本条记账提交之后需再核对该记账提交的 CI。本轮仍不合并 |
| PR #71 CI | PASS | head `5f01858ae9668d53ddba1111f89f7d80297e816b`：Pester + NSIS compile smoke SUCCESS（32s）。Full offline exe (manual) SKIPPED。Bugbot 三条线程已按该提交关闭。PR `mergeable=MERGEABLE`。本轮仍不合并 |
| pack / 预构建 D | PASS | 与 head `eec612b5` 一致。26 tarball。manifest SHA256 `928c8ed870b507b1fc6ab6ac7a58f6c3657eb0e8958b2e476fdab3ba76555ee5`。本地 D `082e2788f037ce50e9fff57d9b8e41c89956aa9b`，tree `f0d54cf821586989baf2e2899eaf3792777df860`，12803 文件，未推送。`github-bundle-source.json` 的 source commit 为 `eec612b5` |
| 0.4 宿主按已验证重装复测 | PASS | 用上述 D 无豁免重装。真实 Edge 与真实 Desktop：`0.4.0-rc.1`、`0.4.0-alpha.2`、`0.4.0-alpha.1` 首启与重启的关于与更新均显示已验证范围 `0.3.0-rc.1 ～ 0.3.0-rc.5、0.4.0-alpha.1 ～ 0.4.0-alpha.2、0.4.0-rc.1` 与「已验证」，`sawUnverified=false`。卸载后 Web / Desktop 入口消失。本地/link 安装仍显示不提供应用内自动更新 |
| rc.5→rc.1 完整 Web+Desktop UI 验收 | PASS（界面） | 先前对 D `22f0b1e9` / 源 `47c673be` 的完整矩阵仍有效。rc.1–rc.5 当时已显示已验证。本轮未重做该五版矩阵 |
| 真实外部模型对话 | EXTERNAL_REQUIRED | 各宿主界面均为「暂无可用模型」/「请选择模型」，无专用密钥 |
| 0.4.0-alpha.3 Web 无豁免安装 | FAIL（预期拒绝） | `dsh plugin add` 退出 1：`engines.dsh` 不含 `0.4.0-alpha.3`。未申请豁免 |
| 0.4.0-alpha.3 Desktop | NOT_RUN | 官方安装包与 GitHub Release 均无可用 Desktop 资产 |
| Web CLI 安装本地 0.3.0 候选 | PASS | 完整 Web 矩阵用本地 D 树 `dsh plugin --profile web add`，无豁免 |
| Desktop CLI 安装本地 0.3.0 候选 | PASS | 完整 Desktop 矩阵用 Desktop 自带 CLI `plugin --profile desktop add`，无豁免 |
| Web / Desktop 提示词安装 | NOT_RUN | 公开 0.3.0 尚未发布，提示词必须先停。本地候选提示词执行需要模型，当前界面为「暂无可用模型」 |
| Windows 安装包构建 | PASS | 未签名 `WerdenScienceSetup-0.3.0.exe` 已从 `eec612b5` pack 与安装包分支 `cursor/windows-installer-offline-store-0cc9` head `5f01858` 重建。payload 插件 `release-manifest.json` SHA256 与 pack 一致，为 `928c8ed870b507b1fc6ab6ac7a58f6c3657eb0e8958b2e476fdab3ba76555ee5`。安装包源码在 PR https://github.com/YangAeronautics/Werden-Science/pull/71 ，不在本 PR。当前 exe 672574076 字节，SHA256 `F2811812B6ECDDD4C73085C988DF5362B6277C0387BAD90C954EC9443D36D0AE`。payload 同时带 pnpm 11 v11 store 与 `pnpm-cache`，并为尚未发布的 `@werden-science/*@0.3.0` 写入离线 metadata。安装后 profile 的 `file:` 规格指向持久目录 `Installer\offline\plugins\werden-science-dsh-science-0.3.0.tgz` |
| Windows 安装包真机验收 | PASS | 仅在 `werden-qa-01` 运行，未改 Docker 的 Desktop `0.3.0-rc.5`，也未动 `dsh-web-prompt` pid 4592。首轮失败是 packaging：`--offline` 读用户 cache，payload 当时只带 store；随后补 cache、未发布包 metadata、registry 键 store。第四轮安装日志成功，但 NSIS `RMDir /r` 跟随 pnpm `projects` 符号链接，删掉了 QA profile。run8 安装日志成功且真实 QA Desktop 打开了科研工作台，但 profile 仍指向已删除 payload tarball。`ebb6aed` / `5f01858` 把 tarball 持久化到 offline plugins 后：安装 `install-20261228-151159-1128c935.log` 退出 0，离线 add 下载 0，`science_spec=file:.../Installer/offline/plugins/werden-science-dsh-science-0.3.0.tgz` 且文件仍在，payload 已清理。真实 QA Desktop 经 Set up later 后打开科研工作台，可见 `科研工作台`、`全部课题`、`新建课题`、`返回 DSH 对话` 与首启引导。卸载 `uninstall-20261228-152033-20332a51.log` 退出 0，science 已移除，QA Desktop 仍在，Werden 安装目录与持久 offline 目录已删。T15 全程断网仍为 NOT_RUN：本机不能断网，否则会中断 standing 会话 |
| OBS 上传 | NOT_RUN | 本轮禁止上传 |
| 公开 v0.2.0 GitHub 源：Web 检查更新 | PASS（检查） | DSH `0.3.0-rc.5` 真实 Edge。来源 `github:YangAeronautics/Werden-Science#v0.2.0`，当前版本 `0.2.0`，检查后「已是最新版本」，未提供 0.3.0 |
| 公开 v0.2.0 GitHub 源：Desktop 检查更新 | PASS（检查） | 真实 Desktop `0.3.0-rc.5`，profile `desktop`。同样显示已是最新版本。Desktop CDP 截图为黑屏，以 JSON/DOM 回执为准 |
| 公开 0.2.0 npm 源：Web / Desktop 检查更新 | PASS（观察限制） | 两端均显示「当前为 npm 注册表安装；npm 发布通道尚未启用，暂不提供应用内更新」。这是已发布 0.2.0 更新器的已知限制，不是 0.3.0 候选更新器行为 |
| 公开 Latest → 0.3.0 一键更新 | NOT_RUN | GitHub Latest 仍是 `v0.2.0`。候选发现源只有公开 GitHub Releases，生产代码没有 API 覆盖。当前没有比已装公开版更新的合法 Release，发布前不能做检查 → 点击更新 → 重启。禁止为制造该路径而发布公开 Release。`v0.3.0` 发布后需复测：公开 v0.2.0 GitHub 源在 Web 与 Desktop 走完整更新；并在 npm 出现 0.3.0 后，确认 npm 安装的 0.3.0 能一键更新到后续 Release |
| npm 0.3.0 一键更新 | PASS（代码） / EXTERNAL_REQUIRED（实装） | 候选更新器把 registry 安装视为可更新。真实 npm `@werden-science/dsh-science@0.3.0` 仍 404，无法做实装复测 |
| npm forum / plugin-market 首次发布 | EXTERNAL_REQUIRED | 按指示推迟，不假装 26 包已发布 |
| 公开文案 | NOT_RUN | 下方仅为草稿，等用户打磨后再发。未改官网 / 论坛 / 公告栏 |

### 公开文案草稿（未发布，待用户打磨）

状态：`draft`。不得写成已发布、已上线或已验证通过。

**标题草稿：** Werden Science 0.3.0

**摘要草稿：** 科研工作台 0.3.0 候选把锁步包升到 0.3.0，并把独立 calc 做成可安装 bundle。声明可加载的 DSH 范围为 `>=0.3.0-rc.1 <0.4.0-alpha.3 || >=0.4.0-rc.1 <=0.4.0-rc.1`。已验证范围是 Windows x64 上的 `0.3.0-rc.1`–`0.3.0-rc.5`、`0.4.0-alpha.1`、`0.4.0-alpha.2`、`0.4.0-rc.1`。`0.4.0-alpha.3` 不在声明范围内。

**安装草稿（发布后才能使用）：**
- GitHub：`dsh plugin --profile <实际profile> add github:YangAeronautics/Werden-Science#v0.3.0`
- npm：需等 26 个公开包都出现在 registry 后，再使用 `@werden-science/dsh-science@0.3.0`。`@werden-science/dsh-forum` 与 `@werden-science/dsh-plugin-market` 的首次 npm 发布仍推迟。
- 从公开 `v0.2.0` GitHub 安装升级：发布后应能在「设置 → 关于与更新」检查并更新。从公开 `0.2.0` npm 安装升级：已发布 0.2.0 更新器不提供 npm 源应用内更新，需要先手动升级到 0.3.0。

**已知限制草稿：**
- 真实外部模型对话本轮未验收。
- Windows 安装包已在 `werden-qa-01` 完成安装、真实 Desktop 工作台打开与卸载验收，但本轮未上传 OBS。T15 全程断网仍未跑。
- 公开 Latest 到 0.3.0 的一键更新要等 Release 发布后复测。
