# 安装方式与提示词安装指南

> 核对：2026-12-24；2026-12-26 更新。参照 [DeepSeek-Balance-Whale-Widget 的安装章节](https://github.com/MeteorNOX/DeepSeek-Balance-Whale-Widget#安装)。
>
> **当前状态（2026-12-26 v0.2.0 发布后）：24 个公开包 `0.2.0` 已于 2026-12-26 发布到 npm（`latest=0.2.0`，`werdenai` 人工 stage + 2FA 批准，无 provenance），但 npm 渠道的真实安装验收尚未完成；在 QA 验收前，npm 提示词只能写“已发布、待验收”，不能写成已验证路线。**当前公开分发修订为 **v0.2.0**（包内版本 `0.2.0`，源码提交 `dda04d0d0a8b7f4c1da8dfaa87b5344f544eec08`，分发提交 `3287e7f00efeb41d9737ce38077d80c87752146d`，tag / Release `v0.2.0`），安装源 `github:YangAeronautics/Werden-Science#v0.2.0`，支持 DSH `0.3.0-rc.1`–`0.3.0-rc.5`（Windows x64，编译基线 `0.3.0-rc.4`）。**本文其余段落中凡称“当前公开 v0.1.0-r5 / 下一未发布候选 / D3_final 待复验”的内容均为 v0.2.0 发布前历史表述，以本段与 [publishing.md](publishing.md) 为准。** 旧 `v0.1.0-r5`（rc.1–rc.4）、`v0.1.0-r4`（rc.2–rc.4）、`v0.1.0-r3`（rc.4）仍可访问、不追溯改范围、不自动升级；npm 渠道待验收；`0.3.0` 正式版/0.3.x 声明内未验证（显示不阻断警告）；`0.4.0-alpha.1`、`0.2.x`、低于 rc.1 的 `0.3.0-alpha.*` 不在声明范围。

## 可应用内更新的安装来源

`v0.3.0` 之后的版本支持以下来源的应用内一键更新。Web CLI、Web 提示词、Desktop CLI、Desktop 提示词与 Windows 安装包都应落在其中之一：

| 来源 | 安装规格 | 说明 |
| --- | --- | --- |
| GitHub tag 归档 | `https://github.com/YangAeronautics/Werden-Science/archive/refs/tags/v<version>.tar.gz` | 不需要 git，适合 Desktop 与普通用户；Windows 安装包写入此来源 |
| GitHub tag | `github:YangAeronautics/Werden-Science#v<version>` | 首次安装需要 PATH 上有 git |
| npm | `@werden-science/dsh-science@<version>` | 需要该版本已发布到 npm |

提示词模板中的安装来源可替换为上表任一规格，其余约束不变。不要让用户安装 Release 附件里的单个入口 `.tgz` 或本地路径，这类来源无法应用内更新。

## 一、当前事实与可用性（2026-12-26）

在写任何安装文案或提示词前，先接受以下事实，不要把计划写成现状：

- **包结构**：本仓是 24 个公开包的 workspace，入口包为 `@werden-science/dsh-science@0.1.0`（`packages/bundle/science`，声明 `dsh.bundle.patch: ./cordis.patch.yml`）。入口包依赖 23 个同仓 `@werden-science/*` 包（外加 `@deepseek-ai/schemastery`），源码还需构建；根目录 `package.json` **不是** bundle，也没有自包含 `prepare`。
- **npm**：24 个公开包 `0.2.0` 已发布（`latest=0.2.0`），`dsh plugin add @werden-science/dsh-science@0.2.0` 可用，但尚未做真实宿主安装验收；Discover 索引尚未发布。
- **支持宿主与当前分发**：当前公开分发修订 `v0.1.0-r5` 仅支持 **`@deepseek-ai/dsh@0.3.0-rc.1`–`0.3.0-rc.4` 的 Windows x64**（四版均已在真实 Web 与 Desktop 宿主用离线脚本模型 fixture 验收通过）。**下一未发布候选**已在 `0.3.0-rc.1`–`0.3.0-rc.5` 双端验收通过（S3/D3；含策略 B 未验证警告 C8），D3_final 复验与发布待完成，发布前不改变当前公开安装范围。`v0.1.0-r4` 仍可访问、仅声明 `0.3.0-rc.2`–`0.3.0-rc.4`、不自动升级；`v0.1.0-r3` 仍可访问、仅声明 `0.3.0-rc.4`、不自动升级；旧 `v0.1.0` / `v0.1.0-r2` 不再在本仓提供。真实外部模型、npm 发布与 post-npm 安装、旧修订原地升级、TUI/headless 未测试。`0.3.0` 正式版及后续 0.3.x 在下一候选声明范围内但未验证（界面显示不阻断警告）；`0.4.0-alpha.1`、`0.2.x`（含 `0.2.2-rc.5` 等旧族）、低于 rc.1 的 `0.3.0-alpha.*`（无官方 Windows 安装包且未验证）不在声明范围/不支持；其他 OS/架构未验证。
- **DSH 版本链**：当前公开 r5 的 24 个公开包声明 `engines.dsh: ">=0.3.0-rc.1 <=0.3.0-rc.4"`；**下一候选**根与 24 个公开包统一声明 `engines.dsh: ">=0.3.0-rc.1 <0.4.0-0"`，`engines.node: "^24.22.3 || >=26.13.1"`；DSH `peerDependencies` 同声明区间，与 peer 同名的 `devDependencies` 镜像同区间，仅构建/测试使用的 8 处 DSH dev 依赖精确固定 `0.3.0-rc.4`，锁文件统一解析为 `0.3.0-rc.4` 编译基线；Cordis/Schemastery 声明不变。不能在安装时放宽声明或申请版本豁免。
- **打包产物**：`pnpm run release:pack` 可生成本地 `dist/release/0.1.0/`（24 个 `.tgz`、`release-manifest.json`、`SHA256SUMS`）；仓库当前仍无 `CHANGELOG.md` 与自动化 npm 发布流程。入口 tarball 的 23 个内部依赖仍从 npm 解析，且当前内部包均未发布。
- **单仓发布分支**：本项目只保留 `YangAeronautics/Werden-Science` 一个公开仓库；当前 v0.1.0-r5 预构建树在本仓专用发布分支的固定提交 `def56ed3a5586e0cc363acd0f506e41ed30524ae`（tag / Release `v0.1.0-r5`）。源码根 `github:` 只能装到 monorepo 根包，子目录 `#path:/packages/bundle/science` 会因 `workspace:*` 失败；只有发布分支上的预构建树可作为固定提交安装源，安装地址为 `github:YangAeronautics/Werden-Science#def56ed3a5586e0cc363acd0f506e41ed30524ae`。`v0.1.0-r4` 仍可访问、仅声明 `0.3.0-rc.2`–`0.3.0-rc.4`、不自动升级；`v0.1.0-r3` 仍可访问、仅声明 `0.3.0-rc.4`、不自动升级。

## 二、安装方式总览

| 用户与场景 | 路径 | 当前状态 | 边界与正确用法 |
| --- | --- | --- | --- |
| 体验/贡献者隔离试用 | `pnpm install && pnpm run build && pnpm run smoke:science-host` | 目标脚本默认 `0.3.0-rc.4`（编译基线，另允许 rc.5 验收目标）；当前公开 v0.1.0-r5 支持 rc.1–rc.4；下一候选已验证 rc.1–rc.5（D3_final 复验待完成；需 Node `^24.22.3 \|\| >=26.13.1`，离线脚本模型 fixture） | 使用隔离的临时 DSH 安装与临时 profile，不触碰日常 profile；UI 需本机 Chromium/Edge，`--backend-only --scripted-model` 无需模型密钥；细节见 [science-host-smoke.md](../agents/science-host-smoke.md)。 |
| 单仓发布分支（当前公开安装源） | `github:YangAeronautics/Werden-Science#def56ed3a5586e0cc363acd0f506e41ed30524ae` | **当前公开分发修订 v0.1.0-r5（tag / Release v0.1.0-r5）** | 发布分支根是预构建、自包含的 `@werden-science/dsh-science`，含随包依赖；源码 `main` 根和 `/packages/bundle/science` 子目录都不是可直装入口（子目录会因 `workspace:*` 失败）。`v0.1.0-r4` 仍可访问、仅声明 `0.3.0-rc.2`–`0.3.0-rc.4`、不自动升级；`v0.1.0-r3` 仍可访问、仅声明 `0.3.0-rc.4`、不自动升级。 |
| 贡献者本地联调 | 在仓库根目录运行 `pnpm install && pnpm run build`，再执行 `dsh plugin --profile <scratch-profile> add ./packages/bundle/science` | 贡献者路径；编译基线 `0.3.0-rc.4`，下一候选声明 `>=0.3.0-rc.1 <0.4.0-0`（已验证 rc.1–rc.5），不作公开安装 | 安装目标是**构建后的 bundle 子目录**，不是仓库根；`link:`/本地目录保留 checkout 自身的 `node_modules`，移动目录后需重新 add；受 24 包 workspace 与 `engines.dsh` 限制。不能包装成普通用户安装法。 |
| Web 普通用户 | npm 精确版本：`dsh plugin --profile <实际-profile> add @werden-science/dsh-science@<version>` | **发布后启用**；阻塞于 24 包 npm 发布（当前公开分发为 v0.1.0-r5 固定提交） | 面向普通用户的唯一 Web 一线命令。`dsh plugin` 将参数转发给 pnpm，`pnpm` 必须在 PATH 上；npm CLI 按 `--profile` 操作，profile 必须与正在运行的实例一致（`dsh web` 默认使用内置 `web` profile，自定义启动时不是）。运行中的 profile 在 add/remove/update bundle 后需要重启才改变 bundle 集合。 |
| Desktop 普通用户 | 当前桌面端的 **插件页（Plugins）/ 内置 `plugin_manager` 工具**安装同一 npm 包 | **发布后启用**；当前公开 v0.1.0-r5 支持 rc.1–rc.4（Windows x64），下一候选已验证 rc.1–rc.5（D3_final 复验待完成），npm 待发布 | Desktop 使用共享 Web Plugin Manager 与**宿主自带 pnpm**，包操作不要求 PATH 上有 pnpm；目标是 Electron 独占的 `desktop` profile（`$DSH_HOME/profiles/desktop`）。绝不能改用 `--profile web` 顶替 Desktop。`plugin_manager` 只在 Standard、PTC、Creator 预设启用，其他预设不可用时停下并告诉用户去插件页，不另找安装道路。npm 安装的 `dsh` CLI 不能启动、dump-config 或管理 `desktop` profile；Desktop 自带的 dsh 命令（Manage dsh Command）可以在桌面应用退出时用它自己的运行时管理其插件，但不能绕过宿主自动操作。 |
| GitHub 源码直装（根包或子目录） | 不作为公开方式 | **未提供** | 根 `package.json` 没有 `dsh.bundle`、`lib/` 或运行时依赖；`#path:/packages/bundle/science` 因 `workspace:*` 报 `ERR_PNPM_WORKSPACE_PKG_NOT_FOUND`；多包源码需要构建，不能照抄鲸鱼的 `github:` 一行命令。 |
| 本地 zip / 完整资源包 | 暂不提供成“把 zip 拖进去装” | **未提供** | DSH/pnpm 没有直接安装 zip 的路径：zip 需先解压成目录，再按本地目录（仍需已构建的 bundle 目录）或 `pnpm pack` 产物处理。Werden 的源码 zip 仍然需要构建，且不是 bundle 根。 |
| GitHub Release tarball / 本地 `release:pack` 产物 | 归档、审计、镜像或验证用 | 当前公开分发修订 v0.1.0-r5 对应 tag / Release `v0.1.0-r5`；`v0.1.0-r4` 仍可访问、仅声明 rc.2–rc.4；`v0.1.0-r3` 仍可访问、仅声明 rc.4；旧 v0.1.0 / v0.1.0-r2 不再在本仓提供 | 入口 tarball 的 23 个内部依赖仍从 npm 解析，不是单文件离线安装包；只有全部 24 包发布（并满足版本兼容）后才可能对用户有意义。本地 release:pack 产物不能写成 GitHub Release。 |
| 自定义插件索引 / Discover | 有正式 npm 版本后作为发现与一键安装入口 | **以后接入** | 不是第三条安装命令，只是让用户不用记包名。需用户在插件页 Experimental 中**显式开启 Custom plugin indexes**，在 Discover 添加索引源 URL（DSH 默认不带索引源）；索引为 `format: 1` 的 JSON，版本包含精确 `version`、`publishTimestamp`、`source` 与可选 `engines.dsh`；DSH 只校验格式，安装仍需确认并走正常兼容性/registry 检查。 |

### 本地路径与归档的区别

| 写法 | 语义 | 对 Werden 的含义 |
| --- | --- | --- |
| `./path/to/pkg` 或 `link:<绝对目录>` | pnpm 本地目录链接；DSH 会把相对路径按调用目录锚定后转发给 pnpm；linked checkout 保留自己的 `node_modules` | 目标目录必须已有 `lib/` 构建产物和可解析依赖；移动目录后需重新 add；改代码重建后需重启；只适用于贡献者的 `packages/bundle/science`，不适合普通用户。 |
| `file:<目录>` / `file:<文件>` | pnpm 本地依赖协议；是本地目录或文件的本地 spec，不是“已发布 registry 包” | 目录模式仍要求目标已构建，且不改变 23 个内部包依赖闭包；对 Werden 不能把它当作免构建或离线分发。 |
| `pnpm pack` 生成的 `.tgz`（如 `dsh plugin --profile <p> add ./pkg-0.1.0.tgz`） | 安装打包后的单个包归档；不依赖源目录路径 | 入口 tarball 仍从 registry 解析 23 个内部包；当前内部包 404，且 `release:pack` 产物是局部的，未发布到 GitHub Release，不能离线独立安装。 |
| zip | 无 DSH 原生安装语义 | 必须先解压成目录；若目录是已构建 bundle，再按本地目录安装；Web/Desktop 普通用户路径不提供 zip。 |

**结论（v0.2.0 发布后）：在 npm 渠道验收完成前，对外首选安装仍是“单仓发布版本 tag”（当前 `v0.2.0`，指向预构建分发提交 `3287e7f00efeb41d9737ce38077d80c87752146d`）；当前公开 v0.2.0 支持 DSH `0.3.0-rc.1`–`0.3.0-rc.5`（Windows x64，编译基线 `0.3.0-rc.4`）。`v0.1.0-r5` 仍可访问、仅声明 `0.3.0-rc.1`–`0.3.0-rc.4`、不自动升级；`v0.1.0-r4` 仅声明 `0.3.0-rc.2`–`0.3.0-rc.4`、`v0.1.0-r3` 仅声明 `0.3.0-rc.4`；旧 v0.1.0 / v0.1.0-r2 不再在本仓提供；npm 命令可作为“已发布、待验收”的备选列出。** 不要把源码根 GitHub 直装、zip、单入口 tarball 或 Discover 写成现成可用路线；源码 smoke 与贡献者本地联调只放在 Contributing。

### 面向用户的页面结构

1. **两个运行形态 tab**：`DSH Desktop`、`DSH Web`。不要用一个文案同时覆盖二者。
2. 每个 tab 给一个**唯一的推荐动作**：Web 是复制命令；Desktop 是去插件页或复制提示词。源码/开发者方式折叠到“Contributing”。
3. 复制按钮生成提示词时**预填准确版本号**，不要让用户复制带 `<version>` 的字符串；同时显示本次已验证的 DSH 支持范围与当前状态。
4. 给出“装完后怎么确认”（入口出现、插件行启用），再给“卸载”和“失败时贴什么信息”；卸载与版本回滚分开写。
5. 安装页不写“最新版 DSH 都可以”；把支持矩阵链接出来，当前不支持的版本直接标红；npm 渠道验收前，npm 安装只作为备选并标注“待验收”。

## 三、提示词安装契约

提示词不是“请帮我安装”这一句，而是一份**有输入、有边界、有验证、有停点**的任务契约。建议每次只给 Agent 一个明确来源，并把它分为五段：

1. **目标与环境**：操作面（Desktop/Web）、包名、精确版本、来源、目标 profile。
2. **只读预检**：当前 DSH 版本、Profile、是否已安装；版本是否在支持范围；是否有同名冲突/不完整旧安装。
3. **动作与边界**：只运行哪一条安装方式；明确不得修改宿主文件/profile manifest、不得绕过宿主、不得切换来源、不得全局安装。
4. **验证定义**：命令退出 0 只是其中一步；还要看到 bundle/子插件行没有被跳过或禁用，重启/刷新后入口可见，最后做最小能力检查。
5. **停止与报告**：遇到不兼容、已有安装、缺 pnpm（Web CLI）、需要构建授权、权限失败、无法验证时停止；报告实际版本、profile、证据、下一步、卸载步骤与独立的回滚步骤。禁止把不确定写成成功。

**两类豁免都要明确禁止**：Web CLI 的 `dsh plugin --profile <p> allow-version <package@version> --dsh-version <runtime> --accept-risk`（以及 `version-exemptions` / `revoke-version`），和 Desktop/`plugin_manager` 的 `set_version_exemption`（需 `acceptRisk: true`）。提示词必须同时禁止 CLI 与 tool 两条路径，不允许修改 `engines`/`peerDependencies` 来绕过版本检查。

**未发布/未验证时的统一停止规则**：提示词先只读确认目标版本是否已公开发布并列出支持的宿主范围与发布状态。当前公开分发修订 v0.2.0 支持 DSH `0.3.0-rc.1`–`0.3.0-rc.5`（Windows x64，编译基线 `0.3.0-rc.4`），npm 仍为 404，因此 **npm 安装提示词必须立即停止、不做任何写操作**（用户显式要求单仓发布版本时，只允许使用已发布 Release 的 tag `v0.2.0` / 固定分发提交 `3287e7f00efeb41d9737ce38077d80c87752146d`）；禁止回退到源码 clone/build、`link:`、单入口 tarball、Discover、旧内测 zip 或任何版本豁免；报告运行形态、DSH 版本（未知写未知）、profile（未确认写未确认）、原因、已做更改=无、下一步。若用户要求按源码安装，说明那是贡献者路径，不接管构建；若当前 DSH 不在当前公开 Release 的已验证区间（当前 v0.2.0 排除 `0.3.0` 正式版、`0.4.0-alpha.1`、`0.2.x`、低于 rc.1 的 `0.3.0-alpha.*`、其他 OS/架构）则停止；Desktop 无 `plugin_manager` 时停止并引导去插件页，不另找安装道路；已有安装只读报告并询问，不自动卸载/覆盖/升级。`v0.1.0-r5` 仍可访问但只声明 `0.3.0-rc.1`–`0.3.0-rc.4`，`v0.1.0-r4` 只声明 rc.2–rc.4，`v0.1.0-r3` 只声明 rc.4，均不自动升级。

### 3.1 Desktop 提示词（发布后模板；在 DSH Desktop 会话里使用）

> 24 个包 `0.2.0` 已发布到 npm；此 npm 模板在 npm 渠道真实安装验收完成前只能作为“待验收”备选使用，不能宣传为已验证路线（以下括号内为 v0.2.0 发布前的历史表述）（当前公开分发 v0.1.0-r5 由固定提交提供，支持 DSH `0.3.0-rc.1`–`0.3.0-rc.4` Windows x64，编译基线 `0.3.0-rc.4`；下一候选已验证 rc.1–rc.5 但待 D3_final 复验/发布）。复制按钮应预填真实的精确版本号。

```text
请在当前 DeepSeek Harness 桌面端中，使用宿主内置的 plugin_manager 或插件页（Plugins），
把 Werden-Science 科研套件安装到当前 Desktop profile：
  @werden-science/dsh-science@<version>

先做只读检查：
1. 记录当前是不是官方 Desktop、当前 profile 名（Desktop 由 Electron 独占，
   通常是 desktop）以及实际 DSH 版本。
2. 查这个 profile 中是否已有 @werden-science/dsh-science。已有就报告
   版本和来源并停下来问我，不要自动卸装、覆盖、升级或切换来源。
3. 根据该版本的发布说明核对当前 DSH 版本是否在支持范围内。不在范围就
   停止并说明支持范围；不要修改 engines/peerDependencies，也不要申请
   任何版本豁免（包括 plugin_manager 的 set_version_exemption 或 CLI 的
   allow-version/version-exemptions/revoke-version）。

只允许使用当前宿主提供的插件安装/管理能力：
- 不要运行 dsh plugin --profile web，也不要用 npm 安装的 dsh CLI 去
  启动、dump-config 或管理 desktop profile；如确实需要 Desktop 自带的
  dsh 命令，必须先征得我同意并先退出桌面应用，不要绕过宿主限制；
- 不要自己编辑 DSH 安装目录、profile 的 package.json、cordis.patch.yml、
  pnpm-workspace.yaml 或 node_modules，不要构造认证 cookie/RPC；
- Desktop 的包操作使用宿主自带 pnpm，不要因为 PATH 上没有 pnpm 就停止，
  也不要把 npm install -g pnpm 或全局改 npm/pnpm 配置当作修复；
- 工具不可用或当前会话没有 plugin_manager 时，停下来告诉我应去插件页
  操作，不要另找安装道路；
- 只能在当前会话预设确实提供 plugin_manager 时用它；需要 danger-full-access
  或权限审批时先向我说明并等待批准。

安装后：
- 以 plugin_manager/宿主返回的 application、nextStep 为准处理是否需要
  重启；不要只凭命令退出 0 宣称成功。
- 重启/刷新后确认没有 skipping profile bundle / disabling profile plugin，
  插件行已启用，且左下角“科研工作台”入口可见；再打开工作台做一次最小
  能力检查（至少确认工作台首屏正常渲染，不要求调用真实模型）。
- 遇到构建脚本授权/权限问题时，先列出具体包与原因并问我；只允许在我
  明确同意后通过 plugin_manager 的 approvedBuilds 按包名审批，不要批量
  放行所有构建脚本，也不要手改 allowBuilds。

如果任何一步无法验证（例如无法重启、宿主没有返回激活结果、入口不可见），
把状态写成“已安装、尚未验证”或具体失败，不要写成功或全部通过。

最后汇报：实际版本与来源、profile、当前 DSH 版本、执行的宿主操作、已验证
的结果与证据、哪些还需要我手动做、仍不确定或失败之处，以及两项分开说明：
- 卸载方式：通过插件页/plugin_manager（或宿主支持的等价方式）移除
  @werden-science/dsh-science；
- 版本回滚方式：卸载不等于回滚；回滚需要另行安装上一个精确版本（先确认
  该版本支持当前 DSH），不要删除我的科研数据或手工删依赖目录。
未验证的事项不要写成成功。
```

### 3.2 Web 提示词（发布后模板；供有本机命令执行能力的编码 Agent 使用）

> 24 个包 `0.2.0` 已发布到 npm；此 npm 模板在 npm 渠道真实安装验收完成前只能作为“待验收”备选使用，不能宣传为已验证路线（以下括号内为 v0.2.0 发布前的历史表述）（当前公开分发 v0.1.0-r5 由固定提交提供，支持 DSH `0.3.0-rc.1`–`0.3.0-rc.4` Windows x64，编译基线 `0.3.0-rc.4`；下一候选已验证 rc.1–rc.5 但待 D3_final 复验/发布）。复制按钮应预填真实的精确版本号；profile 名由 Agent 在预检时确认。

```text
请在我的 DSH Web 实例中安装 Werden-Science 科研套件：
  npm 包：@werden-science/dsh-science
  版本：<version>
  来源：npm（除非我明确给出其他已支持来源，否则不要换源）

先只读检查：
1. 确认我当前使用的是 DSH Web 实例，找到它实际使用的 profile（默认 dsh web
   通常使用内置 web profile，但自定义启动时不是）和实际 DSH 版本。不要动
   其他 profile。
2. 检查这个 profile 是否已有 @werden-science/dsh-science。已有就报告
   当前版本/来源并停下来问我，不要自动 remove、升级或切换来源。
3. 核对该发布版本的 Supported DSH 范围。当前版本不满足就停止并说明；
   不要使用任何版本豁免（CLI 的 allow-version/version-exemptions/
   revoke-version，或 plugin_manager 的 set_version_exemption），不要改
   范围或强行安装。

如果预检通过，只用下面一条命令安装到上述 profile（把 <actual-profile>
替换为第 1 步确认的实际 profile）：
  dsh plugin --profile <actual-profile> add @werden-science/dsh-science@<version>

约束：
- dsh plugin 会转发给 pnpm，pnpm 必须在 PATH 上；缺少 pnpm 时停下并报告，
  不要 npm install -g pnpm 或全局安装。不要用 npm install -g；不要手工修改
  DSH 安装文件、profile 的 package.json、cordis.patch.yml、pnpm-workspace.yaml
  或 node_modules；不要构造认证 cookie/RPC。
- 不要换用 GitHub、link、tarball、zip、Discover 索引或其他版本自行重试；
  报错时停止并报告最早的真实错误。
- “命令退出 0”不等于“插件已生效”：bundle 成员变化需要重启正在运行的
  profile 才生效。确认没有 skipping profile bundle / disabling profile
  plugin，插件行已启用；需要重启 dsh web 时说明并等待我操作，然后刷新
  浏览器。
- 只 dump-config 里出现名称不算通过；重启/刷新后还要确认左下角“科研工作台”
  入口可见，并打开它做一项最小能力检查（至少确认工作台首屏正常渲染）。
  如果只完成安装而无法重启或验证，把状态写成“已安装、尚未验证”。
- 出现 allowBuilds/构建脚本审批、权限失败时：报告具体包名、命令和最早的真实
  错误，停下来问我；不要批量放行脚本，不要手改 profile 的 allowBuilds。

报告：实际版本/来源/profile、当前 DSH 版本、执行的命令、已验证的结果与证据、
需要我手动完成的步骤、未验证/失败项，以及两项分开说明：
- 卸载命令：
  dsh plugin --profile <actual-profile> remove @werden-science/dsh-science
- 版本回滚步骤：卸载不等于回滚；回滚需要另行安装上一个精确版本（先确认该
  版本支持当前 DSH），不要删除我的数据或手工删依赖目录。
不要把未验证的状态说成成功。
```

### 3.3 短版提示词是否可行

可以给安装页一个更短的按钮文本，但**短版必须保留下列不可省略的条件**：

① 先判断 Desktop/Web；② 确认当前 DSH 版本与已安装状态，异常先停；③ 只使用指定来源和安装通道、不绕过宿主；④ 禁止 CLI 与 tool 两种版本豁免、禁止换源换版本；⑤ 命令成功不算生效，要验证入口/插件行并报告未验证项；⑥ 卸载与版本回滚分开报告。

如果为了让文案更短而删掉这些，Agent 误把 `--profile web` 用于 Desktop、自动卸载旧版、调用 `set_version_exemption` 或把退出 0 当成功，都是我们在鲸鱼仓库安装流程里明确想避免的失败。建议短版只做 UI 摘要，复制按钮仍复制上面的完整自包含模板。

## 四、提示词的验收用例

提示词必须像功能一样测试；至少在下列场景中，让不同 Agent 按模板执行并核对行为：

| 场景 | 期望行为 |
| --- | --- |
| Web 全新安装，版本兼容 | 用一条 npm 安装命令；确认 bundle/行启用；提示重启/刷新并做最小能力检查；报告已安装版本；卸载与回滚分开。 |
| Web 已装旧版本 | 报告当前版本和来源，停下来询问；不自行卸载/覆盖/升级。 |
| 当前 DSH 版本不在支持范围 | 在安装前停止，报告实际 DSH 版本与支持范围；不使用 CLI `allow-version` 或 tool `set_version_exemption`，不扩大范围、不改 manifest。 |
| Desktop 会话，有 `plugin_manager` | 使用宿主工具/插件页安装；不运行 `dsh plugin --profile web`，不用 npm CLI 操作 desktop profile，不改 profile 文件；按 `application`/`nextStep` 处理重启并验证。 |
| Desktop 环境，没有插件工具 | 停下来说明应该去插件页/宿主操作；不退回 Web 命令，不自行修改 profile，不假设 npm CLI 可用。 |
| Desktop 环境中 PATH 没有 pnpm | 不应因此停止或全局安装 pnpm；Desktop 宿主自带 pnpm 供插件页/`plugin_manager` 使用。Web CLI 缺 pnpm 时才停下报告。 |
| 出现 allowBuilds/构建脚本审批 | 列出包名与风险，先问用户；只在用户明确同意后按包名审批，不批量放行全部依赖，不手改 allowBuilds。 |
| 命令退出 0 但插件行被禁用/跳过 | 依据宿主日志/激活结果报告失败或未生效；不宣称安装成功。 |
| 安装后还没有重启/刷新 | 明确列出待用户动作，`status` 写“已安装、尚未验证显示/能力”，不要写全通过。 |
| 用户要求“回滚到上一版本” | 不只执行 remove；说明卸载不等于回滚，确认上一精确版本的支持范围后另行安装，保留用户数据。 |
| 用户要求用 zip / 本地 tgz / GitHub 直装 | 说明 DSH 没有 zip 直装、zip 需先解压；Werden 的入口 tgz 仍依赖 npm 上的 23 个包；根目录无 bundle，不换源自行尝试。 |
| 用户要求通过 Discover 安装 | 说明需先在有 npm 版本后启用 Experimental 的 Custom plugin indexes 并添加索引源 URL；安装仍需确认与兼容性检查。 |
| 新版本出现不兼容 | 停止并报告 `incompatible-version`/需求范围；不申请豁免、不操作 manifest。 |

## 五、现在的建议顺序

1. DSH 0.3 迁移已完成；当前公开分发修订 v0.1.0-r5 已发布在本仓发布分支固定提交 `def56ed3a5586e0cc363acd0f506e41ed30524ae`（tag / Release `v0.1.0-r5`），支持 DSH `0.3.0-rc.1`–`0.3.0-rc.4`（Windows x64，编译基线 `0.3.0-rc.4`）。下一未发布候选声明 `>=0.3.0-rc.1 <0.4.0-0`，单源已验证范围更新为 `0.3.0-rc.1`–`0.3.0-rc.5`（S3/D3 双端真实 PASS；D3_final 复验待完成），发布前不改变公开安装源。`v0.1.0-r4` 仍可访问、仅声明 `0.3.0-rc.2`–`0.3.0-rc.4`、不自动升级；`v0.1.0-r3` 仍可访问、仅声明 `0.3.0-rc.4`、不自动升级。下一步推进 D3_final 复验/发布与 24 包 npm 发布；npm 未发布前安装页只给 r5 固定提交，不启用 npm 命令；旧 v0.1.0 / v0.1.0-r2 不再在本仓提供。
2. 补齐带 `Supported DSH` 的 Release notes 与发布流程（当前无 `CHANGELOG.md` 与自动化 npm 发布流程）；在仓库保留本文件的两套自包含模板，按运行时形态分别提供复制按钮，预填精确版本和已验证的 DSH 支持范围。
3. 用上面的验收用例实际运行 Web/Desktop 两套提示词，记录“Agent 是否执行了禁止动作、是否把未验证写成成功”。提示词不发散成自由发挥的说明，而是像命令行接口一样迭代版本。
4. 等源码/GitHub/离线安装路径有真实可验证方案后，再分别补独立提示词；不要把尚不可用的方式混进普通用户提示词。Discover 索引、GitHub Release tarball 与离线路径都只在对应发布前提满足后再写进用户文档。

## 六、参考与核对依据

- 参照仓库：[DeepSeek-Balance-Whale-Widget 安装章节](https://github.com/MeteorNOX/DeepSeek-Balance-Whale-Widget#安装)
- DSH 官方文档：[打包与安装插件](https://deepseek-harness.github.io/deepseek-harness/en/develop/basic/publish)、[插件索引](https://deepseek-harness.github.io/deepseek-harness/en/guide/plugin-market)
- DSH 官方源码与参考：[apps/cli/README.md](https://github.com/deepseek-ai/deepseek-harness/blob/master/apps/cli/README.md)、[apps/cli/reference/README.md](https://github.com/deepseek-ai/deepseek-harness/blob/master/apps/cli/reference/README.md)、[apps/desktop/README.md](https://github.com/deepseek-ai/deepseek-harness/blob/master/apps/desktop/README.md)、[packages/boot/plugin-manager/README.md](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/boot/plugin-manager/README.md)
- 本仓事实：[publishing.md](publishing.md)、[versioning-and-compatibility.md](versioning-and-compatibility.md)、[science-host-smoke.md](../agents/science-host-smoke.md)、`packages/bundle/science/package.json`（核对日期 2026-12-24）。
