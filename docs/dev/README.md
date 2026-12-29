# 本地 web 科研智能体开发环境（唯一权威）

本文是本地启动、调试、巡检 **web 科研智能体**（DSH `--profile ... --no-open --port ...` + Werden-Science 插件）的唯一权威说明。其他文档只链接这里，不再重复维护启动命令。

**原则：一个入口、一套工具链、一人一 profile、一 profile 一端口一数据根。**

## 1. 唯一入口

只使用以下两个包装脚本（都在仓库 `scripts/` 下；`.cmd` 是 Windows 入口，PowerShell 可直接调用同名 `.ps1`）：

| 入口 | 用途 |
| --- | --- |
| `scripts\dev-profile.cmd start\|stop\|status\|doctor\|clean\|exec` | 启动 / 停止 / 查看 / 体检本地 web 科研智能体（DSH Desktop 宿主 + 本仓插件） |
| `scripts\dev-run.cmd [--proxy] [--] <命令…>` | 统一工具链包装：用 DSH Desktop 内置 Node/pnpm 执行 `pnpm`、`node`、`dsh`、vitest、`dsh-gate` 等命令 |

禁止的做法：

- 直接用 PATH 上的全局 `dsh`（可能是旧的 0.2.2-rc.5）或裸 `dsh web`；
- 自建 `run.cmd` / 自建 profile / 手写 DSH 启动参数；
- 在 `main` 工作树上为验证某个分支改动而启动实例（分支改动一律在 worktree 里用独立 profile）；
- 用 PATH 上的 Node 24.14.0 / pnpm 10.28.2 跑本仓的 `pnpm install`、`build`、`vitest`、`dsh-gate`、`release:check`（`engines` 不满足，`gate-preflight` 会拒绝或静默跑错版本）。

`dev-profile.cmd` 常用参数：

| 参数 | 含义 |
| --- | --- |
| `-Profile <name>` | 实例名。主实例默认 `werden-dev`；worktree/每个 Bot 用 `werden-dev-<name>`（只允许小写字母、数字、连字符） |
| `-Port auto\|<n>` | 端口。`werden-dev` 默认 `3188`；其它 profile 默认在 `3190–3299` 自动挑空闲端口（不抢 3188） |
| `-Fast` | 快速构建：`tsdown` + 客户端 bundle，跳过 typecheck（提交前仍需类型检查与定向测试） |
| `-NoBuild` | 跳过依赖安装与构建，仅准备 profile 并启动（确认产物已最新时用） |
| `-NoOpen` | 启动后不自动打开浏览器（自动化 / Bot 用；带 token 的 URL 只写入本 profile 日志） |
| `-DataMode dev\|copy\|main` | 默认 `dev`（各 profile 独立数据根）；`copy`（从主库快照）与 `main`（直接读写主库）只允许主实例 `werden-dev` 使用 |
| `-Port` 显式值 | 只使用指定端口；被其它进程或 profile 占用时直接报错并列出占用者，不会杀别的 profile |

## 2. 一人一 profile、一端口

- **主实例**：`-Profile werden-dev`（默认），固定优先使用 `3188`。如果 3188 被别的进程占用，脚本会报错并给出占用者；不会自动杀它，请先停用占用者或显式 `-Port <空闲端口>`。
- **worktree / 每个 Bot**：用 `werden-dev-<worktree-name>`（例：`werden-dev-dev-profile-multi-instance`、`werden-dev-ui-fix`）。默认 `-Port auto`，在 `3190–3299` 里挑第一个空闲端口。**不要用 3188 给 worktree**。
- `start` 只会停止**同一个 profile** 的旧实例；`stop` / `status` 只按精确的 `--profile <name>` 匹配（`werden-dev` 不会误匹配 `werden-dev-foo`），**不会杀别的 profile**。
- 每个 profile 的文件都在 `%DSH_HOME%\profiles\<profile>\`（默认 `%USERPROFILE%\.dsh\profiles\<profile>\`）：
  - `web.out.log`、`web.err.log`（含带 token 的 `dsh web:` 行，只在本地日志里，不要外传）
  - `run-dev.cmd`、`dev-instance.json`
  - `dev-instance.json` 记录：`Profile`、`RepoRoot`（worktree 绝对路径）、`Commit`、`Port`、`Pid`（监听进程）、`Pids`、`Url`、`DataMode`、`StartedAt`
  - `science-data\`（`-DataMode dev` 的独立数据根）
- **`DSH_HOME`**：脚本尊重环境变量 `DSH_HOME`，未设置时用 `%USERPROFILE%\.dsh`。注意：在 DS Bot 的 Agent shell 里，平台可能把 `DSH_HOME` 指向 `%USERPROFILE%\.ds-bot`；此时直接运行会把 profile 建到 DS Bot 状态目录里。用标准用户 profile 前请先在当前命令作用域显式设回：

  ```powershell
  $env:DSH_HOME = "$env:USERPROFILE\.dsh"
  ```

  或者在命令作用域用 `cmd /c "set DSH_HOME=%USERPROFILE%\.dsh&& scripts\dev-profile.cmd status -Profile werden-dev"`。不要把这个变量写进全局环境去影响 DS Bot。`DSH_HOME`、Desktop 安装路径和 profile 名需保持 ASCII（默认 `%USERPROFILE%\.dsh` 即可）；含非 ASCII 字符时启动脚本会直接报错并提示。
- **每个 worktree 同时只允许一个 Bot 的实例**；启动前先 `status -Profile <name>`。

## 3. 一套工具链：`dev-run.cmd`

```bat
scripts\dev-run.cmd pnpm install --frozen-lockfile
scripts\dev-run.cmd pnpm run build
scripts\dev-run.cmd pnpm run gate:static
scripts\dev-run.cmd --proxy pnpm install --frozen-lockfile
scripts\dev-run.cmd dsh --version
```

- 把 DSH Desktop 内置 Node 目录（`...\resources\runtime\primary-runtime\dependencies\node\bin`）和 Desktop CLI 目录（`...\resources\runtime\cli\bin`）放到 `PATH` 最前面；`pnpm` 一律用内置 `pnpm.mjs`（当前为 Node `24.22.3`、pnpm `11.28.5`，以 DSH Desktop 安装目录的 `resources\runtime\versions.json` 为准）。
- 启动子命令前校验：内置 Node 满足根 `package.json` 的 `engines.node`；DSH Desktop 版本（`dsh --version`）满足 `packages/bundle/science/package.json` 的 `engines.dsh`。不满足时直接失败并给出修复提示，不会沿用 PATH 上的旧工具链。
- `--proxy` 只在子进程环境里设置 `HTTPS_PROXY=http://127.0.0.1:7897` 与 `NO_PROXY=127.0.0.1,localhost`（用于 GitHub 安装/下载），不写死到业务脚本。
- 根目录 `.npmrc` 已设 `engine-strict=true`，用错 Node/pnpm 会立即报错。
- 也可以经 `scripts\dev-profile.cmd exec -- pnpm run gate:static` 调用同一个包装。
- 不满足 `engines` 时报错示例：`Node.js v24.14.0 does not satisfy engines.node "^24.22.3 || >=26.13.1". Run this command through scripts\dev-run.cmd...`
- 找不到官方 Desktop 或版本过旧时，安装/更新官方 **DeepSeek Harness Desktop**，或临时用 `WERDEN_DSH_DESKTOP_ROOT` 指向另一个 Desktop 安装根目录。

## 4. Worktree 初始化（标准 5 步）

```bat
git fetch origin
git worktree add .agents/worktrees/<name> -b <type>/<topic> origin/main
cd .agents/worktrees/<name>
scripts\dev-run.cmd pnpm install --frozen-lockfile
scripts\dev-profile.cmd doctor -Profile werden-dev-<name>
scripts\dev-profile.cmd start -Profile werden-dev-<name> -Fast
```

说明：

- 必须从最新 `origin/main` 建 worktree；确需基于 feature 分支叠加时，先在仓库根把 `pnpm-lock.yaml` 与 `package.json` 同步并提交，**不要把 `--no-frozen-lockfile` 当常规手段**（否则会踩 `ERR_PNPM_OUTDATED_LOCKFILE`）。
- `doctor` 第 4 项应显示目标端口在 `3190–3299` 空闲；失败按 `fix:` 一行的命令处理。
- 结束时先停本 profile，再移除 worktree，避免 profile 里的 junction 悬空：

```bat
scripts\dev-profile.cmd stop -Profile werden-dev-<name>
cd ..\..\..
git worktree remove .agents/worktrees/<name>
```

- 如果启动前浏览器已有旧页面：重新打开 `web.out.log` 里最新的 `dsh web:` 行地址（不要分享该 URL，它带本次登录 token）。

### 查看 / 停止 / 体检

```bat
scripts\dev-profile.cmd status -Profile werden-dev
scripts\dev-profile.cmd stop -Profile werden-dev-<name>
scripts\dev-profile.cmd doctor -Profile werden-dev-<name>
scripts\dev-profile.cmd clean -Profile werden-dev
```

`doctor` 固定检查 7 项，每项失败都给一行修复命令（全部通过退出码 0，有 FAIL 退出码 1）：

1. DSH Desktop 安装路径与宿主版本、内置 Node/pnpm 版本、Node 与 DSH `engines` 是否满足；
2. 当前目录属于哪个仓库/worktree、分支、HEAD、是否落后本地 `origin/main`（缓存引用；`git fetch` 后重新体检）；
3. `node_modules` 是否存在、lock 哈希戳是否一致、是否已构建（bundle/client/literature 产物）；
4. 目标 profile 是否已有实例（PID/端口/提交/worktree），目标端口是否被其它进程或 profile 占用（含其它 Dev profile 列表）；
5. `$DSH_HOME\profiles` 列表及每个 profile 的 `link:`/junction 目标是否有效（悬空链接）；
6. `.env` 是否存在、只列变量名并与 `.env.example` 比对缺失项（**不打印任何值**）；
7. `where bash` 第一条路径。

样例输出（2026-12-29，Windows x64，DSH Desktop 0.3.0-rc.5）：

```text
Doctor: profile=werden-dev port=auto repo=E:\...\Werden-Science
[PASS] DSH Desktop - found at C:\Users\...\AppData\Local\Programs\DeepSeek Harness
[PASS] Bundled toolchain - node=v24.22.3; pnpm=11.28.5; dsh=0.3.0-rc.5
[PASS] Node engine - Node.js v24.22.3 satisfies engines.node "^24.22.3 || >=26.13.1".
[PASS] DSH Desktop engine - DSH Desktop 0.3.0-rc.5 satisfies bundle engines.dsh ">=0.3.0-rc.1 <0.4.0-alpha.3 || >=0.4.0-rc.1 <=0.4.0-rc.1".
[PASS] Repository - path=...; branch=main; head=9d598fd5
[PASS] Behind origin/main - 0 commits behind local origin/main (cached ref; run git fetch to refresh)
[PASS] node_modules - present
...
Doctor finished: 0 failure(s), 0 warning(s).
```

## 5. UI 巡检脚本（按 profile 取日志）

`scripts/ui-coverage-tour.mjs`、`scripts/ui-aesthetic-audit.mjs` 和 `.agents/skills/werden-ui-ux-audit/scripts/run-ui-review.mjs` 都支持 `--profile <name>`（默认 `werden-dev`）：只从 `%DSH_HOME%\profiles\<profile>\web.out.log` 取该 profile 最新带 token 的地址，不会误连别人的 worktree。

```bat
:: 先启动当前 worktree 的实例
scripts\dev-profile.cmd start -Profile werden-dev-<name> -Fast

:: 一键审查（静态 → 审美 → 全界面遍历）
node .agents\skills\werden-ui-ux-audit\scripts\run-ui-review.mjs --profile werden-dev-<name> --mode all

:: 也可显式指定 DSH home（例如 DS Bot shell 里 DSH_HOME 指向 .ds-bot 时）
node .agents\skills\werden-ui-ux-audit\scripts\run-ui-review.mjs --profile werden-dev-<name> --dsh-home "%USERPROFILE%\.dsh" --mode all

:: 分步
node scripts\ui-aesthetic-audit.mjs --profile werden-dev-<name> --out .tmp\ui-audit --strict
node scripts\ui-coverage-tour.mjs --profile werden-dev-<name> --out .tmp\ui-tour
```

- 也可以用 `--url "http://127.0.0.1:<port>/?token=..."` 显式指定实例（token 不要提交/外传）。
- 改了 `packages/client/*/src` 后必须重建并**重启对应 profile** 才会生效（`lib/` 是被忽略的构建产物，`git pull` 不会更新它）：

  ```bat
  scripts\dev-run.cmd pnpm run build
  scripts\dev-profile.cmd start -Profile werden-dev-<name> -NoBuild -NoOpen
  ```

## 6. `.env` 模板

- 新增 `.env.example`：只列变量名、用途、是否必需；**全部为可选**，OIDC 账号/令牌走 DSH 凭据（`ctx.credentials`），不放进 `.env`。
- `.env` 不入库；worktree 需要时从 `.env.example` 复制（`copy .env.example .env`）并只填需要的项。
- `doctor` 只显示 `.env` 里的变量名，不显示值；缺项会给 WARN 和修复命令。
- 不要把 `DSH_HOME`、token、密钥写进全局环境或提交到仓库。

## 7. 清理与维护

- 主工作树不留未跟踪垃圾（`x`、`{}`、`debug.log` 已确认是重定向/崩溃产物并清理）；`archive/`、`qa/`、`generated/`、`working files/`、`.references/`、`.mimosa/`、`.oil-ui/` 留给各所有者，不要在清理时动它们。
- `scripts\dev-profile.cmd clean -Profile <name>` 只停止当前 profile；**不会删除任何 profile 目录或用户文件**（内置 `desktop`/`web`/`headless`/`acp`、旧 `web` 与所有 `werden-dev*`/用户 profile 一律保留，删除与否由用户决定）。
- 删除 worktree 前必须先 `stop` 对应 profile，避免 profile 里的 `link:`/junction 悬空；顺序与 `doctor` 的修复提示一致：先 `scripts\dev-profile.cmd stop -Profile <name>`，再移除 worktree（`git worktree remove .agents/worktrees/<name>`）。
- **旧入口为历史/已废弃，保留原样、不删除任何用户文件**：
  - `%USERPROFILE%\dshweb\run.cmd`（端口 `3180`，调用 Desktop 的 `dsh.cmd web`，使用默认 `web` profile，启动的是裸 DSH，**不含科研智能体**）——历史/已废弃，不要再用。
  - 旧 `~/.dsh/profiles/web`（`%USERPROFILE%\.dsh\profiles\web`，2026-10-23）——历史/已废弃，不要再用。
  - 以上入口/profile 保留原样不删，是否删除由用户自行决定；日常主实例统一走 `scripts\dev-profile.cmd`（profile `werden-dev`，默认端口 `3188`）。

## 8. 常见故障与修复

| 现象 | 原因 / 修复 |
| --- | --- |
| `Doctor` 报 `DSH Desktop toolchain not found` 或 `DSH Desktop x.y.z does not satisfy bundle engines.dsh` | 安装/更新官方 DeepSeek Harness Desktop；或设 `WERDEN_DSH_DESKTOP_ROOT` 指向正确的 Desktop 安装根目录 |
| `Node.js v24.14.0 does not satisfy engines.node` | 不要直接用 PATH 的 `pnpm`/`node`；改用 `scripts\dev-run.cmd pnpm ...` |
| `doctor` 显示 `node_modules missing` / lock 哈希不一致 | `scripts\dev-run.cmd pnpm install --frozen-lockfile`；worktree 从最新 `origin/main` 建 |
| `doctor` 显示 `Build output missing` | `scripts\dev-run.cmd pnpm run build`（或 `dev-profile.cmd start -Profile <name> -Fast`） |
| `Port 3188 ... already in use by PID ... (profile ...)` | `werden-dev` 不自动顺延端口；停掉占用者或显式 `-Port <空闲端口>`。其它 profile 用 `-Port auto` 在 `3190–3299` 取空闲端口 |
| `doctor` 显示 `Dangling link` / `Profile links` 失败 | 该 profile 的 `link:`/junction 指向已不存在的 worktree 或目录。先 `scripts\dev-profile.cmd stop -Profile <name>`，再移除悬空 profile/junction，或重启该 profile 重新链接；**删除 worktree 前必须先 stop 对应 profile**。旧入口 `%USERPROFILE%\dshweb\run.cmd` 与旧 `web` profile 属历史/已废弃，保留原样，不删除用户文件 |
| `profile` 日志里找不到 `dsh web:` | 看本 profile 的 `web.err.log`；确认 `doctor` 全部通过、端口未被占、profile 名合法 |
| `UI 脚本找不到实例日志` | 确认 `--profile` 与启动的 profile 一致，并设置正确的 `DSH_HOME`/`--dsh-home`；或 `--url` 显式传入带 token 地址 |
| 改了 UI 代码但页面还是旧界面 | 重新 `scripts\dev-run.cmd pnpm run build`，再重启对应 profile（`lib/` 不会随 `git pull` 更新） |

相关文档：

- 贡献环境与命令： [CONTRIBUTING.md](../../CONTRIBUTING.md)
- 仓库规则： [AGENTS.md](../../AGENTS.md)
- UI 审查准则： [workbench-ui-design-and-review-guide.md](../design/workbench-ui-design-and-review-guide.md)
- UI 优化历史： [workbench-ui-optimization-plan.md](../design/workbench-ui-optimization-plan.md)
- UI 巡检 skill： [werden-ui-ux-audit/SKILL.md](../../.agents/skills/werden-ui-ux-audit/SKILL.md)
