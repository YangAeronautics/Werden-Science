# DSH 兼容策略 B 决策记录与工程规范（2026-12-25）

- 状态：**已拍板（用户选定策略 B）**；本文只定义策略与工程规范，不代表已修改 manifest/业务代码或已发布新版本。
- 关联：[DSH 版本管理与兼容策略](versioning-and-compatibility.md)、[发布通道与更新机制可行性核实（2026-12）](release-channels-feasibility-2026-12.md)、[官网矩阵数据](../../deliverables/compat-capabilities-1222/release/r5-website-matrix/compatibility-matrix.json)。
- 当前事实：已发布 `v0.1.0-r5`（源码 `f9500e48…`，分发 `def56ed3…`，Release `495898401`），24 个公开包 `engines.dsh` 仍为 `>=0.3.0-rc.1 <=0.3.0-rc.4`；真实双端已验证范围为 `0.3.0-rc.1`–`0.3.0-rc.4`；官方 Desktop stable feed 已到 `0.3.0-rc.5`（`size=312752944`，sha512 见 feed/安装包实测）。

## 1. 策略 B：两个概念与可观察行为

### 1.1 声明可加载范围（engines.dsh / DSH peer）

- 是给 DSH 宿主的**准入范围**：宿主用 semver 判断是否允许 bundle/插件行加载；不在范围内的宿主会 `disabling profile plugin`。
- 策略 B 建议范围：**`>=0.3.0-rc.1 <0.4.0-0`**（所有公开包 `engines.dsh` 与 DSH `peerDependencies` 同一值）。
- 含义：只接受 0.3 这一小版本线（含 `0.3.0-rc.1`、`rc.2`…`rc.5`、`0.3.0` 正式版及后续 0.3.x）；`<0.4.0-0` 是排除全部 0.4.0 预发布/正式版的标准 semver 写法。
- 下界保留 `0.3.0-rc.1`：它是当前已验证的最低版本，也是官方 Windows x64 安装包可取得、可完成双端整包验收的下界；不为更低版本（`0.3.0-alpha.*`、`0.2.x`）声明可加载。
- 为什么不写 `<=0.3.0-rc.4`：会把尚未实测但已发布的 `0.3.0-rc.5` 等 0.3.x 拒绝在门外，正是策略 B 要避免的宿主阻断；为什么写 `<0.4.0-0` 而不是 `<0.4.0`：前者明确排除 `0.4.0-alpha.*` 等预发布版本，避免意外跨小版本线。

### 1.2 已验证范围（Verified range）

- 是本仓**真实 Web + Desktop 整包安装验收记录**，不是 manifest 准入范围，也不是 semver 推断。
- 由单一事实源维护；当前已验证范围：**`0.3.0-rc.1` – `0.3.0-rc.4`**（Windows x64，编译基线 `0.3.0-rc.4`）。在 rc.5 完成真实双端验收前，不得把 rc.5 写入已验证范围。
- 对外文档、Release Notes、官网矩阵只把已验证范围写成“已验证/支持”；不要把声明可加载范围写成“已验证”。

### 1.3 行为矩阵

| 宿主版本 | 是否在声明范围 `>=0.3.0-rc.1 <0.4.0-0` | 是否已验证 | 插件/界面行为 |
| --- | --- | --- | --- |
| `0.3.0-rc.1`–`0.3.0-rc.4` | 是 | 是（当前单点维护） | 正常加载；**不显示**未验证警告 |
| `0.3.0-rc.5`、`0.3.0` 正式版及后续 0.3.x | 是 | 否（直到真实验收通过并更新单点） | 仍允许加载；界面必须显示**不阻断警告**：“当前 DSH 版本尚未经过我们验证”；不承诺全部功能/不写成已验证 |
| `0.4.0-alpha.1` / `0.4.x` | 否 | 否 | 超出声明范围，由宿主禁用/拒绝（`disabling profile plugin`）；插件不做绕过 |
| `0.3.0-alpha.1` 及更低 / `0.2.x` | 否 | 否 | 同上，由宿主禁用/拒绝；不承诺、不提供版本豁免 |

- **不追溯**：`v0.1.0-r5`、`v0.1.0-r4`、`v0.1.0-r3` 等已发布版本不改 `engines.dsh`；策略 B 新范围只随**新版本**发布。已发布 r5 仍只允许 `<=0.3.0-rc.4`，在 rc.5 上会被宿主禁用；不要用新策略回溯改写旧版本。
- 警告必须是**非阻断**（不能阻止进入工作台），但不能省略；文案只从单一事实源读取，避免多处手写不同版本号/文案。

## 2. `.agents/worktrees/r5-account-forum-merge` 现状核对与要改的包/字段

核对对象：`.agents/worktrees/r5-account-forum-merge`（分支 `chore/r5-account-forum-integration`，HEAD `5b34cb34…`，只读核对）。`packages/` 下共 25 个 `@werden-science/*` manifest：**24 个公开包 + 1 个 `private: true` 的 `@werden-science/dsh-forum`**；公开发布闭包仍为 24 包。策略 B 的改动只针对公开 24 包与根 manifest；私有 `dsh-forum` 若以后进入 bundle/公开闭包，再同步其 manifest（当前其 `engines.dsh`/peer 也为旧区间）。

### 2.1 现状计数

- 根 `package.json`：`engines.dsh = ">=0.3.0-rc.1 <=0.3.0-rc.4"`；`engines.node = "^24.22.3 || >=26.13.1"`；`pnpm-lock.yaml` 记录当前区间。
- 24/24 公开包：`engines.dsh = ">=0.3.0-rc.1 <=0.3.0-rc.4"`。
- 19 个公开包共 **42 处** DSH `peerDependencies`，全部为 `>=0.3.0-rc.1 <=0.3.0-rc.4`；对应 **42 处**同名 `devDependencies` 镜像同区间（`scripts/dsh-gate.mjs` 要求 peer/dev 逐字相同）。
- 另有 **8 处**仅构建/测试使用、不在 peer 中的 DSH `devDependencies`，当前精确固定 `0.3.0-rc.4`（不得改成宽范围）：`@werden-science/dsh-agents` 的 `dsh-scope`、`dsh-skill`；`@werden-science/dsh-experiment` 的 `dsh-agent`、`dsh-llm`、`dsh-scope`、`dsh-session`、`dsh-system-prompt`、`dsh-user-approval`。
- `@deepseek-ai/cordis` (`~4.2.1`)、`@deepseek-ai/schemastery` (`^3.20.1`/peer)、`engines.node` 不改。

### 2.2 需要改的包与字段（公开闭包 + 根）

以下 24 个公开包的 **`engines.dsh`** 全部改为 `>=0.3.0-rc.1 <0.4.0-0`；有 DSH peer 的包同时把表中列出的每个 **`peerDependencies` 字段**及对应 **`devDependencies` 镜像字段**改为同一新范围（dev 镜像由门禁强制；合计 42+42 处）：

| 公开包 | `engines.dsh` | 要改的 DSH `peerDependencies` / dev 镜像字段 |
| --- | --- | --- |
| `@werden-science/dsh-account` | 改 | `dsh-credentials`、`dsh-error`、`dsh-llm` |
| `@werden-science/dsh-agents` | 改 | `dsh-error`、`dsh-tools`、`dsh-llm` |
| `@werden-science/dsh-bridge` | 改 | `dsh-credentials`、`dsh-error` |
| `@werden-science/dsh-calc` | 改 | `dsh-error`、`dsh-tools` |
| `@werden-science/dsh-compute-ssh` | 改 | `dsh-error` |
| `@werden-science/dsh-contracts` | 改 | 无 |
| `@werden-science/dsh-experiment` | 改 | `dsh-error`、`dsh-tools` |
| `@werden-science/dsh-figure-studio` | 改 | `dsh-credentials`、`dsh-error`、`dsh-tools` |
| `@werden-science/dsh-ideation` | 改 | `dsh-error`、`dsh-tools` |
| `@werden-science/dsh-insights` | 改 | `dsh-error` |
| `@werden-science/dsh-insights-view` | 改 | 无 |
| `@werden-science/dsh-knowledge` | 改 | `dsh-error`、`dsh-llm`、`dsh-tools` |
| `@werden-science/dsh-literature` | 改 | `dsh-credentials`、`dsh-error`、`dsh-jobs`、`dsh-tools` |
| `@werden-science/dsh-manuscript` | 改 | `dsh-error`、`dsh-tools` |
| `@werden-science/dsh-math` | 改 | `dsh-error`、`dsh-tools` |
| `@werden-science/dsh-resume-session` | 改 | `dsh-error`、`dsh-llm`、`dsh-session`、`dsh-session-data`、`dsh-session-store` |
| `@werden-science/dsh-retrieval-digup` | 改 | `dsh-error` |
| `@werden-science/dsh-scansci` | 改 | `dsh-credentials`、`dsh-error`、`dsh-tools` |
| `@werden-science/dsh-science` | 改 | 无 |
| `@werden-science/dsh-skills` | 改 | `dsh-skill` |
| `@werden-science/dsh-topic-sources` | 改 | `dsh-error` |
| `@werden-science/dsh-ui-kit` | 改 | 无 |
| `@werden-science/dsh-workbench` | 改 | 无 |
| `@werden-science/dsh-workspace` | 改 | `dsh-error` |

- 根 `package.json` 的 `engines.dsh` 同步改为 `>=0.3.0-rc.1 <0.4.0-0`（或由单一事实源生成并校验）；同时更新 `pnpm-lock.yaml` 中受影响的 specifier，保持所有 DSH 包解析/锁定在编译基线 `0.3.0-rc.4`。
- **不要改**：8 处非 peer 的 DSH dev baseline 仍精确 `0.3.0-rc.4`；`engines.node`、Cordis/Schemastery、业务源码/测试/脚本均为本轮之外（除下列门禁/测试同步外）。
- 私有 `@werden-science/dsh-forum`（`private: true`，不在 24 包发布闭包）：当前也写旧范围；如保持私有且不进入 bundle，可不随本轮发布改动；若将进入 bundle/公开闭包，必须按同表同步（含它自己的 `engines.dsh` 与 `dsh-credentials` peer/dev）。

### 2.3 门禁、脚本与测试中的硬编码/假设

核对结果（均位于 `.agents/worktrees/r5-account-forum-merge`）：

1. **`scripts/release-preflight.mjs`**：无硬编码 `<=0.3.0-rc.4` 上限；`checkDshCompatibility` 直接用 manifest 的 `engines.dsh` 或 peer 范围做 `semver.satisfies(..., { includePrerelease: true })`。改完 manifest 后 `release:check -- --dsh 0.3.0-rc.5` 会按声明范围通过，但这只表示**可加载声明**，不能当作已验证证据。需同步：保留该命令作为声明/发布门禁；增加“声明范围有上界 `<0.4.0-0`、peer/engines 一致、verified 在 declared 内”的单源断言；如保留“engines 存在时只看 engines”的模拟，需额外单测所有 DSH peer 也接受 rc.5（防止 npm peer 警告假绿）。
2. **`scripts/dsh-gate.mjs`**：`boundedDshRange` 只要求是精确版本或带 `<` 的有界 range，新范围 `<0.4.0-0` 可通过；`checkManifests` 强制根/公开包 `engines.dsh` 与根一致、peer/dev 镜像一致、非 peer 的 DSH dev 必须精确基线；这些规则无需变宽。需要同步：`scaffoldPackage` 第 1313 行兜底默认 `rootPkg.engines?.dsh ?? '0.3.0-rc.4'` 应改为读取单源声明范围（不要把 `0.3.0-rc.4` 写死成新包默认）；`scripts/tests/dsh-gate.spec.ts` 现有 fixture 使用精确 `0.3.0-rc.4` 仅作测试夹具（不代表项目当前上限），需新增用例证明 `>=0.3.0-rc.1 <0.4.0-0` 被接受、无界 `>=0.3.0-rc.4` 仍被拒、`<0.4.0-0` 不误收 0.4.0-alpha。
3. **`scripts/tests/release-preflight.spec.ts`**：现有 `>=0.2.2-rc.5 <0.4.0-0` 示例仅用于验证越界/覆盖；需新增 `0.3.0-rc.5` 在 `>=0.3.0-rc.1 <0.4.0-0` 下通过、`0.4.0-alpha.1` 被拒，以及 verified 不得当 declared 的用例（若引入单源字段）。
4. **`scripts/agent-ecosystem-lab-core.mjs`**：`DEFAULT_DSH_RELEASE='0.3.0-rc.4'`、`SUPPORTED_DSH_RELEASES=[DEFAULT_DSH_RELEASE]` 使 `verifyDshInstall(prefix, '0.3.0-rc.5')` 直接抛 `Unsupported DSH release`。验证 rc.5 前必须把 `0.3.0-rc.5` 加入可验证列表（`DEFAULT_DSH_RELEASE` 可继续作为构建/默认 smoke 基线 `0.3.0-rc.4`，或明确改成 rc.5 但需同步所有相关测试）；同时检查第 169 行 `release === DEFAULT_DSH_RELEASE ? 'werden-host-cli-rc5' : ...` 的硬编码缓存目录名，避免 rc.4 与 rc.5 混淆。
5. **`scripts/smoke-science-host.mjs`**：`version='0.3.0-rc.4'` 与 `supportedReleases=[version]` 只允许 rc.4；验证 rc.5 需允许 `0.3.0-rc.5`（建议通过显式参数/允许列表，保留 rc.4 基线默认）；`scripts/tests/object-detail-host-smoke.spec.ts:111` 的 `requires 0.3.0-rc.4` 断言、以及脚本中 `--skills`/`--hub-runtime` 对 `version` 的等值断言（约 644/650 行）需随允许列表/默认值同步测试。
6. **其他**：`scripts/agent-ecosystem-lab.mjs`、`scripts/agent-package-lab.mjs`、`scripts/context-ab-bench/{runner,worker}.mjs` 通过 `DEFAULT_DSH_RELEASE` 使用 rc.4，默认值可与构建基线保持 rc.4，但允许列表/测试需覆盖 rc.5；`docs/README.md`、`README*`、`docs/operations/publishing.md`、`docs/agents/science-host-smoke.md` 等展示的“已验证 `0.3.0-rc.1`–`0.3.0-rc.4`”是事实记录，待 rc.5 真实验收通过并发布新版本后再更新，不得提前改成 rc.5。
7. 当前未发现其他脚本把 `<=0.3.0-rc.4` 当作硬上限；发布打包脚本 `release:pack` 不改范围语义，只验证打包清单。

## 3. 将 `0.3.0-rc.5` 纳入“已验证范围”的验证要求

不能只做 semver 判定或 `release:check -- --dsh 0.3.0-rc.5`。必须由质量与验收对**同一个新候选**（含新声明范围/单源 verified 字段）完成以下真实证据后，才能把单一事实源的 verified 上界从 `rc.4` 改为 `rc.5`：

1. **官方材料核验**：从官方 stable feed 读取 rc.5 安装包 URL/字节/SHA-512/签名者/FileVersion；只读下载核验并记录（当前 feed 信息：`0.3.0-rc.5`，`deepseek-harness-0.3.0-rc.5-win-x64.exe`，`size=312752944`、sha512 以实际 feed/安装包为准）；核验 Node `24.22.3`/pnpm `11.28.5` 等 payload 运行时与 `dsh`/Cordis/Schemastery 版本；校验 npm metadata 和宿主 API/升级指南差异。
2. **完整门禁与打包**：新候选通过一次完整 `pnpm run gate`（六门），`release:check -- --dsh 0.3.0-rc.5` 及窗口内旧版本均通过，`release:pack` 24 包，预构建树审计通过；证据绑定新 S/D 与 tarball/manifest 摘要。
3. **连续区间真实 Web + Desktop**：在 `0.3.0-rc.1`、`rc.2`、`rc.3`、`rc.4`、`rc.5` 五个版本上，对同一新候选分别完成真实 Web 与真实 Desktop 整包安装验收。Web 用官方 `github:` 固定分发提交安装（隔离前缀/profile/浏览器/科研根）；Desktop 用官方 Windows x64 安装包在 fresh 隔离环境执行（不能本机日常 Desktop）——覆盖安装、入口/工作台、模型目录 200、发送、审批 g1 允许/g2 拒绝、冷重启持久化、官方卸载与数据保留、安全边界与无残留。`rc.5` 必须至少通过同样完整路径（脚本模型 fixture，不使用外部真实模型冒充）；任一版本任一端失败即不把 rc.5 写入 verified，区间保持 `rc.1`–`rc.4`，按失败归因处理。
4. **证据与状态**：保存每版安全收据/失败码/证据路径；对照 `PASS/FAIL/BLOCKED/NOT_RUN` 分级；不接受仅组件/单测/夹具/旧候选/旧版本证据。只有五个版本连续双端 PASS，才更新单一事实源 verified 为 `min=0.3.0-rc.1, max=0.3.0-rc.5`，同步新版本 Release Notes、README、官网矩阵（rc.5 列从 `unverified` 改为 `verified` 仅当对应修订有真实证据；旧 r5/r4/r3 行因未对 rc.5 验证仍保持 `unverified`，不追溯改旧行）。
5. **警告策略验证**：在新候选上对 rc.5（未验证时）确认界面显示不阻断警告“当前 DSH 版本尚未经过我们验证”，且仍可进入工作台；通过后（verified 更新后）确认警告消失；对 `0.4.0-alpha.1` 确认仍在声明范围外被宿主禁用。该 UI 行为也需纳入验收证据，不能只测 CLI。

## 4. 给研发工程的最小接口建议（单一事实源与警告）

不引入新框架，只做一个小常量 + 一个状态函数 + 现有界面提示：

1. **单一事实源**：在已有共享包 `@werden-science/dsh-contracts`（已被 `ui-kit`/`workbench` 依赖）增加一个极小模块，例如 `packages/core/contracts/src/dsh-support.ts`，导出：
   ```ts
   export const DSH_DECLARED_RANGE = '>=0.3.0-rc.1 <0.4.0-0'
   export const DSH_VERIFIED_RANGE = { min: '0.3.0-rc.1', max: '0.3.0-rc.4' } // 单点维护；当前已实测范围
   export const DSH_UNVERIFIED_WARNING = '当前 DSH 版本尚未经过我们验证'
   export function evaluateDshCompatibility(hostVersion: string) {
     // 只用 semver.satisfies(..., { includePrerelease: true })；不要用字符串/硬编码 rc.4 比较
     // 返回 { state: 'verified' | 'unverified' | 'unsupported', hostVersion, declaredRange, verifiedRange, message }
   }
   ```
   - 不要求新建服务/框架。`scripts/dsh-gate.mjs` 与 `scripts/release-preflight.mjs` 可通过共享 JSON/AST 读取同一常量（或在构建时生成一份只读 JSON），断言根与 24 公开包 `engines.dsh`/42 个 DSH peer/dev 镜像都等于 `DSH_DECLARED_RANGE`，并断言 `DSH_VERIFIED_RANGE` 是 `DSH_DECLARED_RANGE` 的子区间；建议门禁新增“声明范围必须带 `<` 上界、verified 不得超出 declared”的断言。
   - 当前 `engines.dsh`/peer 是发布时静态字段；单源常量是唯一手写处，manifest 由小脚本/生成检查同步，避免“文档写一个范围、manifest 写另一个”。
2. **状态与文案从哪里取**：在 host 侧（已有 bridge/workspace 入口）解析当前宿主版本（优先使用宿主提供的版本元数据；无则从当前解析的 `@deepseek-ai/dsh/package.json` 读取；不在客户端硬编码或猜测），调用 `evaluateDshCompatibility(hostVersion)`；把 `dshCompatibility` 作为现有快照/状态字段传给工作台（避免新增大型 API）。工作台在已有的顶部/入口提示层渲染：`state==='unverified'` → 非阻断警告条，文案取 `DSH_UNVERIFIED_WARNING`（可附当前版本与已验证范围）；`verified` → 不显示；`unsupported` 若意外加载则显示不支持提示但宿主本应已禁用。
3. **不要做的事**：不要把 `DSH_VERIFIED_RANGE` 写进 `engines.dsh`（否则会阻断 rc.5 加载，违背 B）；不要在 manifest 中把未验证版本写成 verified；不要用 `*`/无上界 `>=`/无 `<0.4.0-0` 的宽范围；不要改已发布 r3/r4/r5 的范围。

## 5. 遗留风险

- 策略 B 允许未验证 0.3.x 加载，若警告 UI 未随宿主版本正确触发，用户可能误以为已完整验证；需要把 warning 纳入新版本 Web/Desktop 真实验收（含 rc.5 与 0.4.0 负例）。
- rc.5 官方 installer 的 SHA-512/签名者/FileVersion/运行时尚未在本轮重新下载核验（仅依据 feed 元数据；执行验收时需重新只读核验并记录）。
- 工作树 `.agents/worktrees/r5-account-forum-merge` 中的 `docs/operations/versioning-and-compatibility.md` 仍是 B 前文本；研发工程实现 B 时应与本主仓决策记录和策略文档同步（本轮不改该工作树的业务代码/manifest）。
- 安装提示词与 `werden-dsh-install` Skill 当前仍以“已验证范围”作为安装准入门槛；策略 B 的新版本发布时需同步为“声明范围内可安装，未验证版本显示不阻断警告”，避免安装侧仍把 rc.5 直接判为不可安装。
- 其余未验证边界仍成立：真实外部模型 `EXTERNAL_REQUIRED`、npm 发布/post-npm 安装 `EXTERNAL_REQUIRED`、从旧修订原地升级 `NOT_RUN`、其他 OS/架构/TUI/headless、0.3.0 stable、0.4.0-alpha.1、0.2.x、低于 rc.1 的 alpha 均未验证，不因策略 B 变成“支持”。
