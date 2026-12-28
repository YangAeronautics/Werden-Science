# Git 预构建分发工具（github-bundle-delivery）

把 `pnpm run release:pack` 产生的 **26 个已打包 tarball**（`release-manifest.json`、`SHA256SUMS` 与实际 `.tgz`）转成一个独立的、可放入 Git 仓库固定提交或版本 tag 的预构建分发树。用于 `github:<owner>/<repo>#<ref>` 安装路径；工具本身不发布 npm、不创建远程仓库、不打 tag、不执行任何包内代码或构建脚本，也不修改输入目录。

## 文件

- `github-bundle-delivery.mjs`：入口（校验输入与来源提交 → 安全解包 → 校验包 → 按布局写出新目录）。
- `github-bundle-runtime.mjs`：离线运行时依赖规划：按 `pnpm-lock.yaml` v9 精确快照解析第三方依赖，拒绝 host（`@deepseek-ai/dsh*`、`@deepseek-ai/cordis`）与带安装钩子的包；同名多版本按嵌套 `node_modules` 共存（如 `pdfjs-dist` 4.10.38 / 5.4.624 与 `fflate` 0.8.2 / 0.8.3），不会粗暴合并。
- `github-bundle-unpack.py`：只用 Python 标准库，验证 SHA-512/SHA-256 后手工按成员解包；拒绝符号链接/硬链接、设备文件、`..` 或绝对路径、大小写冲突、`node_modules` 嵌套、`__pycache__`/`.pyc`、凭据与密钥类文件，并限制压缩与展开体积。
- `github-bundle-license-supplements.json` 与 `github-bundle-license-supplements/`：经上游 commit 与原文 SHA-256 核对的许可 supplement 清单和文本（当前仅 `@napi-rs/canvas-win32-x64-msvc@0.1.100`）。
- `github-bundle-license-review.md`：许可 supplement 核对记录与未决项（含 `client-only@0.0.1` 的精确缺口）。
- `github-bundle-vendor.mjs`：按锁文件 SHA-512 精确下载/校验离线第三方归档到 `--vendor-dir`（从 npm registry 获取元数据与 tarball，暂存后原子写入，不执行包脚本）。
- `github-bundle-distribute.mjs`：串联构建预构建树 → `audit-prebuilt.mjs` 审计 → 用临时 Git index 在工作树对象库中创建无父提交的分发提交（不创建 ref、tag 或 push）；输出分发提交/tree/文件数/字节/审计哈希。
- `audit-prebuilt.mjs`：对生成的分发树做独立全树 SHA-256 清单、来源/工具身份、包闭包、许可、策略 B host 声明核对。
- `validate-github-bundle-tool.mjs`：工具自检（版本/范围/基线、策略 B host 规则、资产路径、来源 git/身份、旧版放宽规则拒绝等）。
- `tests/github-bundle-delivery.spec.ts`：策略 B 与版本规则回归测试。

## 输入与固定来源

`release-manifest.json` 必须声明规范 SemVer `version`（稳定版 `X.Y.Z` 或 Next `X.Y.Z-next.YYYYMMDD[.N]`，不接受 build metadata）、`commit` 等于传入的 `--source-commit`（40 位小写 SHA-1，不能全 0）、`dsh` 等于 `--dsh-range` 且为显式上下界并覆盖 `--compile-baseline`（当前 `0.3.0` 候选声明的可加载范围为 `>=0.3.0-rc.1 <0.4.0-alpha.3 || >=0.4.0-rc.1 <=0.4.0-rc.1`，编译基线为 `0.3.0-rc.4`；已发布 `v0.2.0` 仍是 `>=0.3.0-rc.1 <0.4.0-0`）、`node: ^24.22.3 || >=26.13.1`、仓库为 `git+https://github.com/YangAeronautics/Werden-Science.git`，并恰好列出 26 个 `@werden-science/dsh-*` 包，目录与 `packages/*` 对应表一致。`SHA256SUMS` 与 manifest 中的 SHA-256 必须与实际 `.tgz` 一致（tarball 名按 manifest 版本校验）；额外文件或缺失文件都会被拒绝。

兼容策略 B 的 host 声明规则：所有 `@werden-science/*` 的 `engines.dsh` 与 `@deepseek-ai/dsh*` 的 `peerDependencies` 必须等于声明的可加载范围（有界且覆盖编译基线）；`@deepseek-ai/dsh*` 的 `devDependencies` 必须全部是精确编译基线（包括同时声明 peer 的包，不再要求 dev 镜像 peer 范围）；`@deepseek-ai/cordis` 仍保持 peer/dev 同范围；host 包不得进入运行时 `dependencies`。`--source-git-dir` 必须是干净的源提交检出（HEAD 等于 `--source-commit` 且 status 干净）。

`--manifest-sha256` 与 `--lock-sha256` 由调用方提供，用于把本次输入钉死到已知哈希（工具本身不信任 manifest 里的 commit 字段作为唯一来源）。

当第三方 tarball 缺少根许可文本时，只能通过 `--license-supplements <json>` 与 `--license-supplements-sha256 <sha256>` 引入经核对的 supplement，不从网络抓取、不修改原 tarball 字节。supplement 清单本身必须钉哈希；每项必须匹配目标包的精确 `name@version`、锁定 integrity、`package.json` 的 `license`/`repository`，并记录上游仓库、40 位 commit、原文 URL、许可文本 SHA-256、获取日期与核对方法。没有补充依据仍按缺许可拒绝。

## 用法

```powershell
# 1) 只列出需要离线准备的第三方 tarball（按锁文件 integrity 对应的 SHA-512 十六进制文件名命名）
node scripts/github-bundle-delivery.mjs --plan `
  --release-dir dist/release/0.1.0 --source-commit <40位源码提交> `
  --manifest-sha256 <sha256> --lock-file pnpm-lock.yaml --lock-sha256 <sha256> `
  --dsh-range ">=0.3.0-rc.1 <0.4.0-alpha.3 || >=0.4.0-rc.1 <=0.4.0-rc.1" --compile-baseline 0.3.0-rc.4

# 2) 生成新的分发目录（--out 必须不存在，且位于输入目录之外）
node scripts/github-bundle-delivery.mjs `
  --release-dir dist/release/0.1.0 --source-commit <40位源码提交> `
  --manifest-sha256 <sha256> --lock-file pnpm-lock.yaml --lock-sha256 <sha256> `
  --source-git-dir <干净源提交检出> --dsh-range ">=0.3.0-rc.1 <0.4.0-alpha.3 || >=0.4.0-rc.1 <=0.4.0-rc.1" --compile-baseline 0.3.0-rc.4 `
  --vendor-dir <离线第三方 tarball 目录> --out <新目录> --python <Python 3.12+ 可执行文件> `
  --license-supplements scripts/github-bundle-license-supplements.json `
  --license-supplements-sha256 f8295c0fc58b422c33626237b73f5a84c7b176a7660b1fedd794b2c88087e592

# 3) 独立审计生成树（失败时 exit 1）
node scripts/audit-prebuilt.mjs <新目录> <audit.sha256sums> ">=0.3.0-rc.1 <0.4.0-alpha.3 || >=0.4.0-rc.1 <=0.4.0-rc.1" 0.3.0-rc.4 `
  <40位源码提交> <manifest-sha256> <lock-sha256>

# 4) 下载/校验离线 vendor，然后一键构建 + 审计 + 创建无父分发提交
node scripts/github-bundle-vendor.mjs `
  --release-dir dist/release/0.2.0 --source-commit <40位源码提交> `
  --manifest-sha256 <sha256> --lock-file pnpm-lock.yaml --lock-sha256 <sha256> `
  --dsh-range ">=0.3.0-rc.1 <0.4.0-alpha.3 || >=0.4.0-rc.1 <=0.4.0-rc.1" --compile-baseline 0.3.0-rc.4 `
  --source-git-dir <干净源提交检出> --vendor-dir <vendor 目录>

node scripts/github-bundle-distribute.mjs `
  --release-dir dist/release/0.2.0 --source-commit <40位源码提交> `
  --manifest-sha256 <sha256> --lock-file pnpm-lock.yaml --lock-sha256 <sha256> `
  --dsh-range ">=0.3.0-rc.1 <0.4.0-alpha.3 || >=0.4.0-rc.1 <=0.4.0-rc.1" --compile-baseline 0.3.0-rc.4 `
  --source-git-dir <干净源提交检出> --vendor-dir <vendor 目录> `
  --python <Python 3.12+ 可执行文件> --work-dir <不存在的新工作目录> --repo-dir <当前 Git 仓库> `
  --out-json <结果 JSON>
```

需要 Node 24.22.3+（与 manifest node 约束一致）+ `js-yaml` + `semver`（仓内 devDependencies）与 Python 3.12+ 标准库；`github-bundle-delivery.mjs`/`audit-prebuilt.mjs` 本身不联网，只有 `github-bundle-vendor.mjs` 按锁文件哈希从 `--registry`（默认 `https://registry.npmjs.org`，必须 HTTPS）下载精确归档并校验 SHA-512。调用子进程时请使用显式 Python 3.12+ 路径，避免命中非 3.12 的 `python` 别名。

## 输出内容

- 根目录为入口包 `@werden-science/dsh-science` 的完整清单与文件，`dependencies` 为提升后的精确锁定版本；`bundleDependencies` 列出全部提升包（24 个内部包 + 提升的第三方包），`files` 显式加入 `node_modules` 与 `github-bundle-source.json`，让 Git 安装的打包闭包带上整棵预构建依赖树。
- `node_modules/@werden-science/<pkg>`：24 个内部包的真实物理文件；第三方依赖按“根目录提升一个版本、冲突版本嵌套在被依赖包下”的隔离式布局写出，因此 pnpm 安装时无需任何构建脚本或 `allowBuilds`。
- 通过许可 supplement 补齐的包，其 `LICENSE` 写入该包在分发树中的目录，并记录在 `github-bundle-source.json` 的 `licenseSupplements`（路径、SHA-256、来源 URL、commit、获取日期与核对方法）；原输入 tarball 字节不变。
- `github-bundle-source.json`：源码仓库/提交、manifest 与 lock 哈希、许可 supplement 清单哈希、工具身份、兼容元数据（`compat.dshRange`/`compat.compileBaseline`）、目标平台（os/cpu/libc）、第三方依赖清单与布局，便于复核；它属于分发改动，不应复制回源码主检出。
- 所有第三方包声明为普通 `dependencies`（非可选之外无特殊标记）；host peer 保留声明的有界范围但标记为 optional，避免安装器自动再拉一份宿主。

## 会拒绝的情况

- 缺件/多件/哈希不符/版本或目录不符；`workspace:` 协议；缺失或篡改资源、locale、客户端 bundle、许可或 NOTICE；技能与绘图预览清单与文件不一致；源提交/HEAD 不一致或检出有未提交改动。
- 策略 B host 声明不符：`engines.dsh` 或 `@deepseek-ai/dsh*` peer 不等于声明的有界可加载范围、范围缺上界/下界或不覆盖编译基线、任一 `@deepseek-ai/dsh*` dev 不是精确编译基线（包括旧的 peer 镜像 dev 范围）、peer 缺对应 dev、`@deepseek-ai/cordis` 未保持 peer/dev 镜像或 host 包出现在运行时依赖。
- 压缩包内链接、非法路径、超限（单包 >128 MiB、单文件 ≥100 MiB 以适配 Git，总展开 >1.5 GiB、条目过多）；已存在的输出目录；输入目录内的嵌套输出。
- 第三方包缺锁文件快照/integrity、需要安装钩子、声明嵌套 bundle/gypfile/engines.runtime、属于平台不匹配却非可选、属于 host 包，或多个同版本出现不同 peer 上下文（需要人工评审）；缺少有效 license 字段或根许可/notice 文本也会拒绝。已发布第三方包清单里遗留的惰性 `workspaces` 字段不视为安装协议（内部包仍拒绝）。
- 许可 supplement 清单哈希不符、重复/错配包名或 integrity、缺少 40 位上游 commit 或安全路径、原文 SHA-256 不符、与 `package.json` 的 license/repository 不一致、目标包原本已有许可文本或 supplement 未被使用都会拒绝。
- 本工具不判断真实运行是否通过，也不替代 `pnpm run gate`、真实宿主 smoke 或发布审批。

## 回归与 CI/发布流水线

```powershell
node scripts/validate-github-bundle-tool.mjs
pnpm exec vitest run scripts/tests/github-bundle-delivery.spec.ts --reporter=dot
```

`validate-github-bundle-tool.mjs` 覆盖范围/基线、策略 B host 规则（peer=声明范围、dev=精确基线，拒绝旧 peer 镜像 dev 范围、缺 dev、无界/不覆盖基线、host 运行时依赖）、资产路径（含 `jose` 通配符导出）、源 git 身份。`tests/github-bundle-delivery.spec.ts` 覆盖同一组策略 B 正负例及补充审计统计逻辑。

- `.github/workflows/release-tooling.yml` 在相关脚本/测试/workflow 变更的 PR、main push 与手动触发时运行语法检查、`validate-github-bundle-tool.mjs` 与 vitest 回归。
- `next-release.yml` 与 `stable-release.yml` 在 `pnpm install --frozen-lockfile` 之后、仓库 gate 之前运行 `node scripts/validate-github-bundle-tool.mjs`；发布 pack 后运行 `github-bundle-vendor.mjs`、`github-bundle-distribute.mjs` 生成并审计预构建树/无父分发提交，最后把 Next/Stable 的版本 tag 指向该分发提交（不是源码树），并回读远端 peeled commit 校验。`dry_run=true` 只做本地构建/审计/提交对象，不推 tag、不建 Release。
- 工具与测试是持久化事实源；macOS/Linux 与 Windows 的调用都需 Node 24.22.3+ 与 Python 3.12+（CI 中显式安装 Python 3.12 并用 `--python python` 传入）。真实发布仍遵守 `draft → 校验全部附件 → publish → immutable → 最后 Latest` 流程。

## 当前边界

- 本工具仅生成/审计预构建分发树，不判断真实宿主运行是否通过，也不替代 `pnpm run gate`、真实宿主 smoke、发布审批或不可变 tag/Release 流程。
- 2026-12-25 的策略 B 修复已用干净的 `f20d6de8` 源提交与正确 release identity 生成分发树（10,988 文件 / 304,026,658 字节）并通过 `audit-prebuilt.mjs`（0 failures，24/24 engines、42/42 DSH peer 范围、42/42 DSH peer dev 基线、50/50 host dev 基线）。该证据属于发布候选验收材料，具体输入哈希与输出指纹以对应发布证据包为准。
- 许可清权与整体公开分发仍以发布审批为准；本工具不自动创建 npm 发布、远程 tag 或公开分发分支（发布 workflow 负责推 tag，候选验收用的临时分发分支需单独授权后推送）。
- `github-bundle-distribute.mjs` 只在 `--repo-dir` 的对象库写入 tree/commit 对象，不修改分支/索引/工作树；若中途失败不会创建 ref，可由 workflow 在创建 tag 前重新生成。
