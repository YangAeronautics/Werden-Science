# Werden-Science 发布流程试跑记录（2026-12-27）

> 本文件是本轮流程试跑的唯一工作日志。每完成一步就更新，避免上下文过长后丢失事实。
> 本轮目标：按已拍板的 Next / Stable 流程尽量往下走，记录 PASS / FAIL / NOT_RUN / EXTERNAL_REQUIRED。
> 本轮不做对外真发：不打公开 tag、不发 GitHub Release、不切 Latest、不发 npm、不切 OBS latest、不改官网 / 论坛 / 公告栏。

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
| [#49](https://github.com/YangAeronautics/Werden-Science/pull/49) | 开放，本试跑分支 | 从当前 `main` 重建 25 包接线，并保存本日志。提交 `41cb644` 的 Release Tooling 两道检查 PASS，`mergeable_state=clean`。不对外真发，本轮不合并。 |
| [#39](https://github.com/YangAeronautics/Werden-Science/pull/39) | 草稿，base 仍是旧分支 `feat/forum-shell-f2`，dirty | 把 dsh-forum 接成第 25 个公开包。不能直接合。本轮不关闭。 |
| [#31](https://github.com/YangAeronautics/Werden-Science/pull/31) | 草稿 | Windows 离线安装包。真机 D1 FAIL。本机已能跑其 Pester 与 NSIS 编译。 |
| [#24](https://github.com/YangAeronautics/Werden-Science/pull/24) / [#27](https://github.com/YangAeronautics/Werden-Science/pull/27) / [#30](https://github.com/YangAeronautics/Werden-Science/pull/30) / [#47](https://github.com/YangAeronautics/Werden-Science/pull/47) | 开放 | 插件市场功能链，不阻塞本轮发布试跑。 |
| [#25](https://github.com/YangAeronautics/Werden-Science/pull/25) | 开放 | dsh-calc 独立包，不阻塞本轮。 |
| [#26](https://github.com/YangAeronautics/Werden-Science/pull/26) | 开放 | 文档，不阻塞本轮。 |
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
