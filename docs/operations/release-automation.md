# 发布自动化与版本轨道（2026-12）

> 本轮落地的是**发布基础设施**：GitHub 仓库保护、严格 SemVer 版本/CHANGELOG 脚本、Next 每日自动出版 workflow、稳定版一键发布 workflow、r5 提交直装迁移说明与更新器设计交接。
> 目标下一版按 `0.2.0` 准备，但**本轮没有发布任何版本、没有创建任何 Next 自动出版、没有切 Latest、没有改 r5 已发布的 tag/Release、没有改任何业务代码或包版本**。npm 发布仍未启用，等待单独决策。

## 1. 仓库保护（已执行并回读）

### 1.1 Tag ruleset

已创建仓库级 ruleset：

```json
{
  "id": 30492969,
  "name": "protect-version-tags",
  "target": "tag",
  "enforcement": "active",
  "conditions": { "ref_name": { "include": ["refs/tags/v*"], "exclude": [] } },
  "rules": [{ "type": "deletion" }, { "type": "update" }],
  "bypass_actors": [],
  "current_user_can_bypass": "never"
}
```

- 效果：`refs/tags/v*` 创建仍然允许（发布 workflow 新建 `vX.Y.Z` / `vX.Y.Z-next.YYYYMMDD[.N]` 时不需要绕过）；**更新和删除被拒绝**。
- 没有设置管理员 bypass actor：任何通过该 ruleset 的推送（包括仓库管理员账号，`current_user_can_bypass=never`）都不能更新/删除匹配的 tag。仓库管理员仍可在仓库设置中编辑/删除整个 ruleset，这是 GitHub 规则集的固有能力；日常发布不依赖修改 ruleset。
- 已验证结果：`gh api repos/YangAeronautics/Werden-Science/rulesets/30492969` 回读与上述一致；既有的 r3/r4/r5 tag 均未修改。

### 1.2 Release immutability

- 启用前：`GET /repos/YangAeronautics/Werden-Science/immutable-releases` → `{"enabled":false,"enforced_by_owner":false}`。
- 已通过 `PUT /repos/YangAeronautics/Werden-Science/immutable-releases` 启用；启用后回读 → `{"enabled":true,"enforced_by_owner":false}`。接口返回成功，说明当前公开仓库套餐/令牌支持该设置，**没有套餐阻断**。
- 既有 `v0.1.0-r3`、`v0.1.0-r4`、`v0.1.0-r5` Release 回读仍为 `immutable=false`（各 27 个附件原样未动）；不可变保护只对启用后的新 Release 生效。**本轮未创建测试 Release，因此“新 Release 发布后 `immutable=true`”尚未做真实发布实测**（标记为 `NOT_RUN`，随首次正式发布验证）。
- 新 workflow 已遵守不可变发布顺序：**先建 draft（此时可增删附件）→ 上传全部附件 → 用 `release-artifacts.mjs verify-release` 校验名称/大小/标志 → publish（`make_latest=false`）→ 校验 `immutable=true` → 稳定版最后才设 `make_latest=true`**。发布后不修改附件、不移动/重建 tag、不覆盖既有 Release。

### 1.3 未改动的仓库设置

- 未改默认分支、合并选项、既有 Releases/tags/branches；未执行任何 `git push`/`gh release`/npm 操作（本轮提交只在本地工作分支，是否推送由协调人决定）。

## 2. 版本与 tag 轨道

### 2.1 规则

- 24 个公开包与根 `package.json` 始终 **lockstep**（同一个版本号；`workspace:*` 内部依赖不改写）。
- **稳定版**：严格 `X.Y.Z`；带新功能升 `minor`、只修 bug 升 `patch`；tag 为 `vX.Y.Z`。
- **Next 预览版**：使用“下一个稳定版的号 + 日期后缀”：`X.Y.Z-next.YYYYMMDD`（UTC 日期）；同一天需要重复出版时追加 `.N`：`X.Y.Z-next.YYYYMMDD.1`、`.2`……；tag 为 `vX.Y.Z-next.YYYYMMDD[.N]`。这是 SemVer 合法预发布版本，按 SemVer 严格递增；`X.Y.Z-next... < X.Y.Z`，Next 用户升级到同核心稳定版时稳定版严格更新；稳定通道永远拒绝预发布。
- **停止** `v0.1.0-rN` 作为自动更新轨道：版本脚本显式拒绝 `-rN` 格式（只允许上述稳定/Next 格式）；历史 `v0.1.0-r3/r4/r5` tag/Release 保留不改。
- 目标下一版按 `0.2.0` 准备；本轮**没有改任何 `package.json` 版本**，避免与研发工程的 24 包 `engines.dsh` 改动冲突。实际发版在合并后由 workflow/PR 完成。

### 2.2 工具脚本

| 脚本 | 用途 | 示例/安全边界 |
| --- | --- | --- |
| [`scripts/release-version.mjs`](../../scripts/release-version.mjs) | 读取 lockstep 版本、校验版本格式、生成版本升级计划/应用、计算 Next 日期版本、按 Conventional Commits 计算下一稳定 base | `current`、`bump --version X.Y.Z[-next.YYYYMMDD[.N]] [--write]`、`next-version --base-version X.Y.Z [--date YYYYMMDD]`、`next-base`。**默认 dry-run**；只有 `--write` 改根 + 24 包；永不提交/打 tag/发布。 |
| [`scripts/release-changelog.mjs`](../../scripts/release-changelog.mjs) | 从 Git 历史生成 CHANGELOG 段落与 Release notes（Conventional Commits 分组） | `generate --version ... --channel stable|next [--from REF] [--to REF] [--write] [--notes-file FILE]`。默认只打印；`--write` 幂等插入/替换同版本段落；不提交/发布。 |
| [`scripts/release-blockers.mjs`](../../scripts/release-blockers.mjs) | 发布门禁：查询开放 issues，禁止未关闭 `P0` / `release-blocker` 标签 | `--repo owner/name`（读 `GH_TOKEN`/`GITHUB_TOKEN`）或 `--fixture FILE` 离线；标签大小写不敏感，排除 PR 与 closed；有阻塞则 exit 1；绝不打印 token。 |
| [`scripts/release-artifacts.mjs`](../../scripts/release-artifacts.mjs) | 校验本地 pack 目录与 GitHub Release API JSON 的附件/大小/SHA-256/标志 | `verify-dir --dir dist/release/<version> --version <v>`；`verify-release --tag v... --version ... --dir ... [--expect-draft true|false] [--expect-prerelease ...] [--expect-immutable ...] < release.json`。 |
| [`scripts/github-bundle-delivery.mjs`](../../scripts/github-bundle-delivery.mjs) | 从 24 包 pack 输出生成自包含预构建分发树（策略 B：peer=声明范围、dev=精确编译基线） | 固定输入哈希、干净源提交、离线 vendor 与许可 supplement；详见 [`README-github-bundle-delivery.md`](../../scripts/README-github-bundle-delivery.md)。 |
| [`scripts/validate-github-bundle-tool.mjs`](../../scripts/validate-github-bundle-tool.mjs) | 预构建工具规则自检（范围/基线、策略 B host 规则、资产路径、源 git 身份） | 无参数运行，exit 0 为通过；`release-tooling.yml` 与 Next/Stable workflow 均会运行。 |
| [`scripts/audit-prebuilt.mjs`](../../scripts/audit-prebuilt.mjs) | 审计预构建分发树（全树 SHA-256、来源身份、24 包/依赖闭包/许可/策略 B 声明） | `node scripts/audit-prebuilt.mjs <树> <audit.sha256sums> <range> <baseline> <sourceCommit> <manifestSha> <lockSha>`；失败 exit 1。 |

CHANGELOG 处理细节：

- 按 `feat` → Features、`fix` → Fixes、`!` 或 `BREAKING CHANGE` → Breaking Changes、其余 → Other Changes 分组；`release` / `chore(release)` 类发布提交跳过。
- 新版本段落包含 `- Channel: Stable|Next` 与根 `engines.dsh` 的 `Supported DSH` 提示（不伪造未验证边界；发版前仍需真实宿主验收）。
- 仓库当前没有 `CHANGELOG.md`；首次运行 release 流程时自动创建 `# Changelog` 并写入第一段；后续版本插入顶部已有段落上方，重复运行同版本会替换该段（可安全重试）。脚本不会自动写入未实际验收的结果。

### 2.3 首次 Next base 的说明

`release-version.mjs next-base` 按 Conventional Commits 计算：有 `feat`（或 breaking）升 minor，否则升 patch。当前 `main` 只有 fix/docs/chore 历史时，纯计算会得到 `0.1.1`。由于本轮的下一版明确按 `0.2.0` 准备，推荐二者之一：

- 在仓库 Actions Variables 设置 `RELEASE_NEXT_BASE=0.2.0`；或
- 手动 `workflow_dispatch` 时传 `base_version=0.2.0`。

（本轮未替用户创建 Actions Variables；当前 `actions/variables` 列表为空，见 §6。）

## 3. 发布 workflows

`next-release.yml` 只负责 Next 的 GitHub tag/Release；`stable-release.yml` 负责 Stable 的 tag/Release，并在 Release 发布后由同一 run 的 `npm-publish` job 把同一批附件发布到 npm（§3.4）。

### 3.1 [`.github/workflows/next-release.yml`](../../.github/workflows/next-release.yml)

- **触发**：每天 02:00 UTC 的 `schedule`（正常自动出版）；`workflow_dispatch` 手动（`dry_run` 默认 `true`）。
- **Plan**：
  - 读 `origin/main` 最新提交与 tag；
  - 找最新 `v*-next.*` tag，解析其 commit 的 `Next-Source-Sha:` trailer（没有则用父提交）作为上次 Next 来源；如果 `main` 相对该来源没有新提交（`git rev-list --count prev..main == 0`）且未设 `force=true` → `should_run=false`，后续全部跳过，**不消耗构建资源、不发布**；
  - 校验 DSH target（`workflow_dispatch` 的 `dsh_version` 或仓库变量 `RELEASE_DSH_TARGET`；两者都没有则失败并提示配置）；
  - base 版本优先级：`workflow_dispatch` 的 `base_version` → 仓库变量 `RELEASE_NEXT_BASE` → `next-base` 根据 Conventional Commits 自动计算；
  - 用 `release-version.mjs next-version` 生成唯一 Next 版本与 tag（拒绝已存在 tag）。
- **门禁与构建**：
  - `release-blockers.mjs --repo ...` 检查 `P0`/`release-blocker` 开放 issue 为 0；
  - `pnpm install --frozen-lockfile`；
  - 在本地 release commit（不在 main 上推送）写入根+24 包版本、生成/写入 CHANGELOG 与 notes；校验只改允许的 manifest/CHANGELOG 文件；
  - `pnpm run gate`、`pnpm run release:check -- --dsh "$DSH_TARGET"`、`pnpm run release:pack -- --dsh "$DSH_TARGET"`、`release-artifacts.mjs verify-dir`；
  - 随后用 `github-bundle-vendor.mjs` 按锁文件 SHA-512 准备离线第三方归档，再用 `github-bundle-distribute.mjs` 构建并审计预构建树、创建无父分发提交（source commit 为该 release commit；根包为入口 `@werden-science/dsh-science`；输出分发提交/树/文件数/字节/审计哈希）；
  - 手动 `dry_run=true` 到此停止（仅本地构建/审计预构建提交对象，不推 tag、不建 Release）；scheduled run 为实际发布模式（`inputs.dry_run` 为空视为 false）。
- **发布**（仅非 dry-run）：
  - 打附注 tag `vX.Y.Z-next.YYYYMMDD[.N]` 指向**经审计的预构建分发提交**（不是源码 release commit；先校验无父提交与 tree 匹配），推送一次并回读远端 peeled commit == 分发提交；
  - 创建 **draft prerelease**（`--draft --prerelease --latest=false --verify-tag`），上传 `dist/release/<version>/*`（24 tgz + manifest + SHA256SUMS，共 26 个文件）；
  - 读取 Release API JSON，`release-artifacts.mjs verify-release --expect-draft true --expect-prerelease true --expect-immutable false` 验证全部附件；
  - PATCH `draft=false, make_latest=false` 发布；重试校验 `draft=false, prerelease=true, immutable=true`；最后确认 `releases/latest` 不是该 tag（**绝不改 Latest**）。
- **npm**：本 workflow 暂不发 npm；是否把 Next 也发到 npm `next` dist-tag 待 Chief 决定。`RELEASE_BOT_TOKEN` 可选（缺省用 `github.token`；Next 单 workflow 不需要 PR 触发下游）。

### 3.2 [`.github/workflows/stable-release.yml`](../../.github/workflows/stable-release.yml)

- **触发**：仅 `workflow_dispatch`。输入：`version`（必填 `X.Y.Z`）、`dsh_version`（必填）、`previous_ref`（可选 CHANGELOG 起点）、`dry_run`（**默认 true**）、`auto_publish`（默认 false）。
- **输入/权限校验**：严格 stable 版本格式；`v<version>` 远端 tag 不存在；`chore/release-v<version 点号换横线>`（如 `chore/release-v0-2-1`，满足 gate `BRANCH_RE`） 远端分支不存在；`auto_publish=true` 要求 `dry_run=false` 且 `secrets.RELEASE_BOT_TOKEN` 存在（否则 fail-fast，明确提示需要可触发 PR checks 的 token，不绕过）；默认 `github.token` 可用于准备分支/PR 的普通模式。
- **流水线**：
  1. `P0/release-blocker` 门禁（`release-blockers.mjs`）；
  2. `pnpm install --frozen-lockfile`；
  3. 从 main 切 `chore/release-v<version 点号换横线>`，`release-version.mjs bump --write` 同步根 + 24 包版本；`release-changelog.mjs generate --channel stable --write --notes-file ...`；显式暂存并校验只包含 `package.json` / `CHANGELOG.md` / 24 个公开包 manifest；提交 `release: v<version>`；
  4. `pnpm run gate` → `pnpm run release:check -- --dsh "$DSH_TARGET"` → `pnpm run release:pack -- --dsh "$DSH_TARGET"` → `release-artifacts.mjs verify-dir`；随后 `github-bundle-vendor.mjs` + `github-bundle-distribute.mjs` 构建/审计预构建树并创建无父分发提交（source commit 为 release PR head commit，manifest commit 同步为该提交）；
  5. `dry_run=true` 到此停止（本地构建/审计预构建提交对象，零推送、零 PR/tag/Release）；否则推送 release 分支并创建/更新 PR `release: v<version>`，记录 PR head SHA；
  6. 仅 `auto_publish=true`：等待 PR checks 注册；若存在 checks 则 `gh pr checks --watch`；`gh pr merge --squash --match-head-commit <已验证头>`；合并后回读 `origin/main` 并确认合并树等于已验证树；
  7. 在确认合并后的 main tree 等于已验证 tree 之后，创建附注 tag `vX.Y.Z` 指向经审计的预构建分发提交并推送一次，校验远端 peeled commit == 分发提交；
  8. 创建 **draft Release**（`--draft --latest=false --verify-tag`），上传全部 26 个附件；`verify-release --expect-draft true --expect-prerelease false --expect-immutable false`；
  9. PATCH `draft=false, make_latest=false` 发布；重试校验 `immutable=true` 和附件；**确认全部成功后** PATCH `make_latest=true` 并验证 `releases/latest == vX.Y.Z`；
  10. 输出发布摘要。失败时不会提前标记 Latest；不移动/重建 tag，不覆盖已发布不可变 Release。
- 手动 `dry_run=false, auto_publish=false` 只生成 PR，不合并/不发布；适合人工审查。稳定版一键发布用 `dry_run=false, auto_publish=true`。
- **npm**：Stable Release 发布并标记 Latest 后，同一次 run 的 `npm-publish` job 用 OIDC 发布同一批附件到 `latest`，T+0 与 Release 同步（见 §3.4）。

### 3.4 npm 发布（`stable-release.yml` 的 `npm-publish` job）

用户决定（2026-12-26）：npm 全自动发布，不走 stage 人工批准。npm 是每次 Stable 发布的固定步骤，与 GitHub Release 在 T+0 同步。

- **位置**：`stable-release.yml` 的第二个 job `npm-publish`，`needs: stable-release`。只在 `dry_run=true` 或 `auto_publish=true` 时运行；`dry_run=false, auto_publish=false`（只开 PR 的人工路径）不碰 npm。job 绑定 GitHub Environment `npm-publish`。
- **权限**：顶层 `contents: read`；只有这个 job 加 `id-token: write`，release job 不带。不用 `NPM_TOKEN`/`NODE_AUTH_TOKEN`，环境里出现任一即失败。使用 Node 24（npm ≥ 11.5.1，满足 [trusted publishing](https://docs.npmjs.com/trusted-publishers) 的版本要求，并在 job 里校验）。
- **dry_run=true**：release job 把刚 pack 出来的 24 个 tgz、`release-manifest.json`、`SHA256SUMS` 作为 workflow artifact 交给 npm job；npm job 校验后逐包执行 `npm publish <tgz> --dry-run --provenance --access public`，不写 npm。
- **真实发布**：在 Release 发布并标记 Latest 之后运行。要求 Release 非 draft、非 prerelease 且 `immutable=true` → 下载 Release 的 24 个附件 → `sha256sum --check --strict` → `scripts/npm-publish-plan.mjs` 交叉核对 manifest 并按内部依赖排序（入口 `dsh-science` 最后）→ 逐包执行 `npm publish <tgz> --provenance --access public --tag latest`，已在 npm 上的版本跳过，可以安全重跑 → `npm-publish-plan.mjs --verify-registry` 回读 24 个包的 version、`dist.integrity`、`dist.shasum` 与 provenance，必须全部与 Release 附件一致，最多重试 6 次以等 registry 传播。
- **私有包**：`@werden-science/dsh-forum` 不在 `release:pack` 的 24 包里；npm job 发现任何 `dsh-forum` 附件即失败。
- **为什么不重新构建**：发布内容就是 Release 附件本身，npm 与 GitHub Release 逐字节一致，避免 0.2.0 那种另行打包的漂移。
- **为什么不用 pnpm**：仓库 workflow 固定 pnpm 10.28.2；发布的是现成 tgz，直接用 npm CLI 即可。
- **Next 渠道**：暂不发 npm（评估待 Chief 决定）。
- **npmjs.com 配置**：24 个包逐个添加 Trusted Publisher：`YangAeronautics` / `Werden-Science` / `stable-release.yml` / environment `npm-publish` / 允许操作勾选 `npm publish`（2026-09-03 后新建的配置默认只允许 `npm stage publish`，必须手动勾选）。首次 OIDC 发布成功后，把各包 Publishing access 改为 “Require two-factor authentication and disallow tokens”。
- **补发既有不可变 Release**：对已经发布且不可变的 `vX.Y.Z`（例如 v0.3.1，发布时跳过了 npm），用同一个 `stable-release.yml` dispatch：`version=X.Y.Z`、`dsh_version=<已验证版本>`、`backfill_release=true`、`dry_run=false`。三个构建/发布 job 会跳过，只有 `npm-publish` 用同一个 OIDC environment 和同一批 Release 附件补发；仍需 `dry_run=false`，否则 backfill guard 会失败。这是补发入口，不是复用/改写 tag；已在 npm 上的同版本包会跳过并在回读时校验字节与 provenance。

### 3.3 预构建分发工具持久化（2026-12-25）

- 预构建工具及回归已从 gitignored `deliverables/` 持久化到 tracked `scripts/`：`github-bundle-delivery.mjs`、`github-bundle-runtime.mjs`、`github-bundle-unpack.py`、`github-bundle-license-supplements.json` + `github-bundle-license-supplements/`、`audit-prebuilt.mjs`、`validate-github-bundle-tool.mjs`、`tests/github-bundle-delivery.spec.ts`、`README-github-bundle-delivery.md`、`github-bundle-license-review.md`。
- 新增 `.github/workflows/release-tooling.yml`（PR/main push/手动，`contents: read`）；`next-release.yml` 与 `stable-release.yml` 在 `pnpm install --frozen-lockfile` 之后、gate 之前运行 `node scripts/validate-github-bundle-tool.mjs`。
- **已接入发布 tagging（2026-12-25 W280）**：Next/Stable workflow 在 pack 后运行 `github-bundle-vendor.mjs` + `github-bundle-distribute.mjs`，构建并审计预构建树、创建无父分发提交；`dry_run=true` 只在本地构建/审计/生成提交对象（不推送），真实发布时版本 tag 指向该分发提交（不再指向源码树），tag 指向的树根 `package.json` 即入口 bundle `@werden-science/dsh-science`，可用 `github:…#tag` 安装。Release 附件仍为 26 个 pack 文件；发布仍保持 draft → 附件全部校验 → publish → immutable → 最后 Latest。
- 更新器读取目标 manifest 时优先源码路径 `packages/bundle/science/package.json`，404 时回退到预构建树根 `package.json`（B2，研发分支 `fix/updater-prebuilt-root` 已合入候选），因此两种 tag 树均可发现；B2 与 B1/B3 共同构成新的冻结候选，真实“点击更新”需等合并 main 后按候选 E2E 方案执行。
- 首次 stable 在未配置 `RELEASE_BOT_TOKEN` 时走 `dry_run=false, auto_publish=false` 人工路径：workflow 只创建发布 PR（本地构建/审计预构建提交但不推 tag/Release）；人工合并后需按同一工具在合并后的源码上重新生成/校验预构建分发提交，再创建 tag 与 Release（已获总负责人授权，操作前逐项核对）。

## 4. 验证与 dry-run 证据（2026-12-25）

- **脚本语法**：`node --check scripts/release-version.mjs` / `release-changelog.mjs` / `release-blockers.mjs` / `release-artifacts.mjs` 均 exit 0。
- **单元测试**：`node node_modules/vitest/vitest.mjs run scripts/tests/release-tooling.spec.ts` → `Tests 12 passed (12)`，覆盖版本格式/拒绝 `-rN`/lockstep bump/next-version 同日 `.N` 递增/Conventional Commits 分组/真实临时 git 仓库收集/CHANGELOG 幂等插入替换/blockers 标签与 PR 排除/本地 artifact SHA 校验/Release JSON 校验。
- **脚本 dry-run**：
  - `node scripts/release-version.mjs current` → `[PASS] 25 manifests are lockstep at 0.1.0`（根 + 24 公开包）；
  - `node scripts/release-version.mjs bump --version 0.2.0` → `[dry-run] bump 0.1.0 -> 0.2.0: root + 24 public package manifests`（没有写文件）；
  - `node scripts/release-version.mjs next-version --base-version 0.2.0 --date 20261225` → `0.2.0-next.20261225`；
  - `node scripts/release-changelog.mjs generate --version 0.2.0 --channel stable --from v0.1.0-r3 --date 2026-12-25` 正常输出分组 Markdown 段落（未写文件）；
  - `node scripts/release-blockers.mjs --repo YangAeronautics/Werden-Science --json`（使用已登录 `gh` 令牌，未打印令牌）→ `"ok": true, "checkedIssues": 4, "blockers": []`；当前开放 issue 中只有 #3（无阻塞标签），`p0`/`release-blocker` 为 0。
- **Workflow 静态校验**：
  - `js-yaml` 解析两份 YAML 成功（jobs/steps/on 结构正确）；
  - `actionlint 1.7.12`（release 资产 `actionlint_1.7.12_windows_amd64.zip`，SHA-256 核对通过）对两份 workflow 运行 **exit 0**。本机未安装 `shellcheck`，actionlint 未执行 shellcheck 扩展层检查（外部工具缺失，不是 workflow 报错）。
- **未执行项（`NOT_RUN`）**：没有实际 dispatch 任何 workflow；没有推 tag/创建 Release；没有跑完整 `pnpm run gate`/`release:pack`（耗时且会构建，本轮只做脚本、测试、静态与 dry-run 验证）；没有创建测试 Release 验证 immutable 生效；npm 发布未涉及。
- **工作区边界**：worktree 只改了文档/新增脚本/workflow/tests；**没有改** 任何 `package.json` 版本、`engines.dsh`、业务源码、既有 tag/Release。

## 5. 首次发版建议操作顺序

> 发布/验收执行、发布后口径同步与清理的通用 SOP（R1/R2/R7/R8）见 [release-runbook.md](release-runbook.md)。

1. 等研发工程的 DSH `engines.dsh` 兼容分支合入 main 后，在本基础设施分支 rebase（由协调人决定合并顺序）；先合并本基础设施分支，再准备 `0.2.0`。
2. 配置 GitHub Actions Variables：`RELEASE_DSH_TARGET`（已验证的 DSH 版本，例如 R&D 合并后的目标版本）；首次 Next 若要固定 `0.2.0` 基础版本，设置 `RELEASE_NEXT_BASE=0.2.0`（或每次 dispatch 传 `base_version=0.2.0`）。
3. 先用 `workflow_dispatch` 对 Next 跑 `dry_run=true`（`base_version=0.2.0`, `dsh_version=<已验证版本>`），核对摘要与 artifacts 校验；确认后 schedule 才会真正自动出版（`dry_run` 只影响手动 dispatch，schedule 默认真实出版）。
4. 稳定版 `0.2.0`：手动 dispatch `dry_run=true` 先验证；再 `dry_run=false, auto_publish=true` 执行一键发布（需配置 `secrets.RELEASE_BOT_TOKEN`）。
5. 发布后核对：`gh api repos/.../releases/latest` 指向 `v0.2.0`；`gh api repos/.../releases/latest --jq .immutable` 为 true；`ruleset` 与 tag 未被移动。

## 6. 待决/需协调事项

- **GitHub Actions Variables（2026-12-26 回读）**：`RELEASE_DSH_TARGET=0.3.0-rc.5`、`RELEASE_NEXT_BASE=0.2.0` 已于 2026-12-25 21:01 UTC 设置。`RELEASE_NEXT_BASE` 建议改为 `0.2.1`：`v0.2.0` 已发布，继续用 0.2.0 会生成排序低于正式版的 `0.2.0-next.*`；v0.2.0 之后 main 只有 docs 提交，按 Conventional Commits 应为 patch。改值需负责人确认，本轮未改。
- **`secrets.RELEASE_BOT_TOKEN`（已配置）**：用户于 **2026-12-26 19:11 CST** 写入；fine-grained PAT，仅授权本仓库；Contents、Pull requests 读写，Actions、Commit statuses、Metadata 只读；**到期 2027-03-26**，**2027-03-12（到期前 14 天）前必须轮换**并重跑 stable dry-run 回读 `HAS_RELEASE_BOT_TOKEN=true`。workflow 中 checkout/push、PR、merge、tag、Release 创建/上传/发布/Latest 全部走该令牌（`secrets.RELEASE_BOT_TOKEN || github.token`）。令牌未授予 Issues/Checks 读权限，`release-blockers` 读 issue 与 `gh pr checks` 依赖仓库公开；仓库若转私有须补 Issues: Read 与 Checks: Read。发布提交和 tag 指向的预构建提交都不含 `.github/workflows/` 改动，当前不需要 Workflows 权限。
- **stable / next workflow 依赖顺序缺陷（2026-12-26 发现）**：两个 workflow 都在 `pnpm install` 之前调用 `scripts/release-version.mjs`，它经 `scripts/dsh-gate.mjs` 导入 `js-yaml`，导致 stable dry-run run `51939734918` 与 Next scheduled run `51919656181` 都在第一个校验步骤失败（`ERR_MODULE_NOT_FOUND`）。修复方案（把 Install dependencies 移到校验前，或让版本校验不依赖 dsh-gate）待研发/负责人排期。修复前 `auto_publish` 无法使用。
- **分支保护/必需检查**：当前仓库 `main` 未启用分支保护（历史状态）；稳定版 workflow 会等待 PR 上已注册的 checks（若存在），并在没有 checks 时打印 warning 后依赖本地 gate + 可合并性。建议后续启用 main 保护（squash-only + required checks）并把 `stable-release.yml` 的检查等待改为强制；这是额外的仓库设置决策，本轮未改。
- **npm 发布**：`@werden-science/*` 的 24 个公开包已于 **2026-12-26 07:25 UTC** 以 `0.2.0` 发布到 npm（`latest=0.2.0`）。发布者是团队账号 `werdenai`，方式是本地 `npm stage publish` 后在 npmjs.com 用 2FA 批准（registry 元数据有 `approver`；每包另有 05:51–05:53 UTC 的 `0.0.0-stage` 占位版）。这次发布没有走 CI，**不带 provenance**。npm tarball 的运行时文件与 GitHub Release v0.2.0 附件逐文件一致，但 14/24 包的类型声明顺序或 `package.json` 键顺序不同，`dsh-ui-kit` 多 27 个旧构建类型文件，因此 shasum 只有 10/24 一致（核对证据：`deliverables/npm-publish-20261226/w489/REPORT.md`）。从 0.2.1 起改由 `stable-release.yml` 的 `npm-publish` job（见 §3.4）从 Release 附件原样发布，npm 与 Release 逐字节一致并带 provenance。GitHub Environment `npm-publish` 已于 2026-12-27 创建。待办：用户在 npmjs.com 为 24 个包配置 Trusted Publisher（§3.4）；QA 做一次 npm 渠道真实安装验收；`0.0.0-stage` 占位版建议 `npm deprecate`（可撤销，不要 unpublish）。
- **旧 `v0.1.0-rN` tag/Release**：保持不动（r5 已发布不可变设置之前的历史 Release `immutable=false`）；它们不进入新自动更新轨道。
- **r5 固定提交用户迁移**：见 [r5-to-tag-install-migration.md](r5-to-tag-install-migration.md)；首个版本化 tag 发布后需通知这类用户重装一次。
- **更新器实现**：设计交接见 [updater-implementation-plan.md](updater-implementation-plan.md)；本轮不修改业务代码，等待研发工程排期。

已完成设置回执：ruleset id `30492969`（`protect-version-tags`，`refs/tags/v*`，active，禁止 update/deletion，无 bypass，`current_user_can_bypass=never`）；`immutable-releases.enabled=true`；既有 r3/r4/r5 Release 未改动。
