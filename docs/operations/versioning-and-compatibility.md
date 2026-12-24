# DSH 版本管理与兼容策略

> 初版核对：2026-12-18；2026-12-24 更新（当前公开分发修订 v0.1.0-r5）。这里讨论的是**插件版本**、**DSH 宿主兼容范围**和**真实宿主验证矩阵**三件不同的事。

## 当前状态（2026-12-24，v0.1.0-r5）

- 24 个公开包统一版本 `0.1.0`；`engines.dsh` 统一为 `>=0.3.0-rc.1 <=0.3.0-rc.4`；DSH `peerDependencies` 共 42 处均使用同一区间；与 peer 同名的 `devDependencies` 镜像同一区间，仅构建/测试使用、不在 peer 中的 8 处 DSH `devDependencies` 精确固定 `0.3.0-rc.4`，锁文件统一解析为 `0.3.0-rc.4` 编译基线；`engines.node` 为 `^24.22.3 || >=26.13.1`；Cordis/Schemastery 声明不变。
- 当前连续支持区间：**`0.3.0-rc.1 → 0.3.0-rc.4`**，仅 **Windows x64**；Web 与 Desktop 两端在四版真实宿主均验收 PASS（使用离线脚本模型 fixture；Web 使用官方 `github:` 固定提交安装、Desktop 使用官方 Windows x64 安装包矩阵；Web `/werden/api/models` 200、发送、g1/g2 审批、冷重启持久化、严格卸载、数据保留等均通过）。当前公开分发修订为 **v0.1.0-r5**（包内版本 `0.1.0`，源码提交 `f9500e48c7f570dc15eee1ee7dc19e5a500895d0`，分发提交 `def56ed3a5586e0cc363acd0f506e41ed30524ae`，tag / Release `v0.1.0-r5`）；`v0.1.0-r4` 仍可访问、仅声明 `0.3.0-rc.2`–`0.3.0-rc.4`、不自动升级；`v0.1.0-r3` 仍可访问、仅声明 `0.3.0-rc.4`、不自动升级；旧的 `v0.1.0` / `v0.1.0-r2` 不再在本仓提供。
- 未验证且不声明：`0.3.0-rc.5`、`0.3.0` 正式版、`0.4.0-alpha.1`、`0.2.x`（含 `0.2.2-rc.5` 等旧族，历史阻断记录保留）、低于 rc.1 的 `0.3.0-alpha.*`（无官方 Windows 安装包且未验证）、其他操作系统/架构、真实外部模型、npm 发布与 post-npm 安装、从旧修订原地升级、TUI/headless。
- npm 尚未发布；按单仓发布分支策略，公开安装源为 `github:YangAeronautics/Werden-Science#def56ed3a5586e0cc363acd0f506e41ed30524ae`（tag / Release `v0.1.0-r5`）。源码根不是安装源；本版本不保留未发布的 0.2 线；扩大支持区间只能按本文规则逐版本真实验收。

## 先记住结论

1. **插件有自己的 SemVer，不要把它绑成 DSH 的版本号。** `@werden-science/dsh-science@0.2.0` 可以声明支持多个 DSH 小版本线，也可以在支持新宿主线时只升插件版本。
2. **宿主兼容性写在每个包的 manifest 里，不是写在 README 的表格里。** 推荐用所有包共享的 `engines.dsh` 作为套件级准入范围；`peerDependencies` 仍用于声明实际需要宿主提供的包，但必须同步覆盖目标范围。
3. **范围只能在真实宿主验证后扩大。** 声明范围是准入门槛，不是“应该能跑”的承诺。每一条纳入范围的小版本线至少要有一次真实 DSH 安装、启动和插件行激活验证。
4. **多宿主线同时维护时，保留旧 npm 版本并发新版本，不要原地修改旧版本的范围。** 插件索引按每个版本的 `engines.dsh` 选最高兼容版本；npm dist-tag 只是发布渠道，不是兼容匹配器。

## DSH 实际如何判定兼容性

官方兼容求值器 [plugin-compatibility.ts](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/boot/app-boot/src/plugin-compatibility.ts) 的规则是：

1. 如果 manifest 有 `engines.dsh`，**只**检查这个范围，`peerDependencies` 里的 DSH 范围被忽略。
2. 如果没有 `engines.dsh`，检查 `peerDependencies` 中每一个 `@deepseek-ai/dsh` 或 `@deepseek-ai/dsh-*` 的范围。`@deepseek-ai/cordis`、`@deepseek-ai/schemastery` 不是这套版本门槛的一部分。
3. 宿主使用 `semver.satisfies(..., { includePrerelease: true })`。因此 `^0.2.2-rc.5` 不是跨 0.3 的宽范围：按 semver，它到 `<0.3.0-0` 就结束；`>=0.2.2-rc.5 <0.3.0-0` 也不包含 `0.3.0-rc.3`。
4. `engines.dsh` 为空、非法、`workspace:` 或非字符串会被判为不兼容；完全没有要求声明则会放行任何版本。

更关键的是它检查**两层**：

- bundle 本身在 profile 装载时检查（[profile.ts](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/boot/app-boot/src/profile.ts) 的 `evaluatePluginCompatibility(bundleManifest, …)`）；
- **bundle patch 里的每个插件行**在组合前也按自己的包 manifest 检查（[compatibility-preflight.ts](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/boot/app-boot/src/compatibility-preflight.ts)）；不通过的行会被设置 `disabled`，stderr 出现 `dsh: disabling profile plugin ...`。

所以对 Werden-Science 这种“一个 bundle 里放多个 `@werden-science/*` 包”的结构，**只改入口包的 `engines.dsh` 不够**。被 bundle 插入的每个包都是下一层的插件行，必须有自己的合格声明。

官方文档参见 [Package and install a plugin](https://deepseek-harness.github.io/deepseek-harness/en/develop/basic/publish) 与 [Plugin indexes](https://deepseek-harness.github.io/deepseek-harness/en/guide/plugin-market)。官方另有 [Stable API policy（proposed）](https://github.com/deepseek-ai/deepseek-harness/blob/master/.agents/notes/proposed/process/2026-11-05-stable-api-policy.md)：截至该提案，DSH 的公开 API 仍是 **pre-stable**，没有稳定的 API seam 版本号可供插件声明。`engines.dsh` 只是粗粒度的准入检查，不能证明 API 行为没有变。

## Werden-Science 的现状与影响

- 当前 v0.1.0-r5 现状（2026-12-24）：24 个公开包同一版本 `0.1.0`；根、bundle 与全部公开包的 `engines.dsh` 均为 `>=0.3.0-rc.1 <=0.3.0-rc.4`；DSH `peerDependencies` 同区间，与 peer 同名的 `devDependencies` 镜像同一区间，仅构建/测试使用的 8 处 DSH `devDependencies` 精确固定 `0.3.0-rc.4`；`engines.node` 为 `^24.22.3 || >=26.13.1`。本候选仅 manifest 与锁文件范围更新，无业务源码、测试或脚本改动。
- 迁移前（2026-12-20）曾有 19 个包写 **40 处精确的 `0.2.2-rc.5`** peer，导致 `pnpm run release:check -- --dsh 0.3.0-rc.4` 拒绝 24 个包中的 20 个（41 条不匹配）。DSH 0.3 迁移已消除这些旧声明，并通过 `release:check` 对 `0.3.0-rc.4` / `0.3.0-rc.3` / `0.3.0-rc.2` / `0.3.0-rc.1` 与 `release:pack -- --dsh 0.3.0-rc.4`；历史记录不再代表当前状态，当前分发修订为 v0.1.0-r5。
- `engines.node` 也属于兼容面：DSH `0.3.0-rc.4` 要求 Node `^24.22.3 || >=26.13.1`，本仓已同步到该范围。
- 我们自己的 `scripts/release-preflight.mjs --dsh <version>` 复现了官方的 `engines.dsh` / peer 判定，继续作为发布前检查；但它只模拟 manifest 准入，不能证明宿主能启动。

## 推荐配置

### 1. 所有公开包使用同一个 DSH 支持范围

不要让 24 个包各自写不同区间，也不要把 `devDependencies` 的精确构建基线和兼容范围混为一谈。当前 v0.1.0-r5 声明 `0.3.0-rc.1`–`0.3.0-rc.4`（Windows x64，编译基线 `0.3.0-rc.4`），因此 24 个公开包统一声明：

```json
{
  "engines": {
    "dsh": ">=0.3.0-rc.1 <=0.3.0-rc.4",
    "node": "^24.22.3 || >=26.13.1"
  }
}
```

只有从当期目标版本开始、逐版本完成真实 Web/Desktop 验收后，才可把 `engines.dsh` 与所有 DSH peer 同步扩大为覆盖“最低连续通过版本 → 目标版本”的区间；不得仅凭 semver 预推未来版本或其他平台。

只有为**每个可能成为插件行的包**声明 `engines.dsh`（最省心的办法是 24 个公开包统一写同一段范围）才真正覆盖整个套件；只给入口 bundle 加 `engines.dsh` 不行。不要停留在只有入口包有 `engines.dsh` 的状态。

### 2. 把构建基线和兼容范围分开

- `peerDependencies` 中的 DSH 包范围要覆盖声明支持的所有宿主小版本线。
- `devDependencies`/lockfile 中与 peer 同名的 DSH 依赖镜像同一区间；仅构建/测试使用（不在 peer 中）的 DSH 包固定在同一构建基线（当前为 `0.3.0-rc.4`），锁文件统一解析到 `0.3.0-rc.4`，避免不同 DSH 包版本混装。
- 当前 24 个公开包的 DSH peer 与 `engines.dsh` 表达已验证区间 `>=0.3.0-rc.1 <=0.3.0-rc.4`；与 peer 同名的 dev 镜像同一区间，仅构建/测试使用、不在 peer 中的 8 处 DSH dev 依赖固定 `0.3.0-rc.4`；`checkManifests` 与 `release:preflight` 共同校验同源一致，并断言 dev 构建基线位于声明区间内。
- 既然 `engines.dsh` 存在时 DSH 会忽略 peer 范围，发布检查仍要单独验证 **所有 DSH peer 也接受目标版本**，否则可能出现 `engines.dsh` 通过而 npm peer 警告仍指向旧版本的“假绿”。

### 3. 版本号规则

24 个包继续**锁步版本**：包内 `workspace:*` 在打包时变成同一个版本号，避免入口包引用一个不存在或过时的内部包。

- 修 bug、保持宿主范围不变：补丁版本，例如 `0.2.1 → 0.2.2`。
- 增加一个新 DSH 小版本线，仍保留旧线：插件 minor 版本，并写清支持矩阵；不要修改已发布版本的 `engines.dsh`。
- 删除一个 DSH 支持线、或需要不兼容地更改插件 API：pre-1.0 的 minor / 1.0 后的 major 版本；release notes 标 `Breaking`。
- 如果两条 DSH 线的运行时 API 无法由同一个构建同时兼容，**拆两条发布线**（例如 `0.1.x` 给 0.2.2、`0.2.x` 给 0.3），旧版本保留在 npm。插件索引会按 `engines.dsh` 选择最高兼容版本；npm 的 `latest`/`next` dist-tag 不参与这件事，不要用 dist-tag 冒充兼容匹配。
- 不要把 `0.3.0-rc.3` 这类宿主版本当作插件版本号的一部分；否则宿主升到正式版或下一 rc 时，插件会被迫跟着改号，并把插件自身 API 的语义弄乱。

### 4. 真实宿主矩阵，而不是只做 semver 运算

当前生效的验证基线（2026-12-24）：

| 列 | 当前值 | 说明 |
| --- | --- | --- |
| 目标/支持版本 | `0.3.0-rc.1`、`0.3.0-rc.2`、`0.3.0-rc.3`、`0.3.0-rc.4`（Windows x64） | v0.1.0-r5 声明的连续区间 `0.3.0-rc.1 → 0.3.0-rc.4`；编译基线 `0.3.0-rc.4`；Web 与 Desktop 两端在四版均 PASS（离线脚本模型 fixture；Web 使用官方 `github:` 安装、Desktop 使用官方 Windows x64 安装包矩阵） |
| 上一修订 | `v0.1.0-r4`：`0.3.0-rc.2`–`0.3.0-rc.4`；`v0.1.0-r3`：仅 `0.3.0-rc.4`（Windows x64） | 两者均仍可访问、不自动升级 |
| 上游 `latest` / `next` / `alpha` | `latest=0.3.0-rc.4`、`next=0.3.0-rc.5`、`alpha=0.4.0-alpha.1` | 2026-12-24 实查；后续新版本发布不自动进入支持区间 |
| 未验证/不声明 | `0.3.0-rc.5`、`0.3.0` 正式版、`0.4.0-alpha.1`、`0.2.x`（含 `0.2.2-rc.5` 等旧族）、低于 rc.1 的 `0.3.0-alpha.*`（无官方 Windows 安装包）、其他 OS/架构、真实外部模型、npm 发布与 post-npm 安装、旧修订原地升级、TUI/headless | 其中 `0.2.2-rc.5` / `0.2.3-alpha.3` 等 0.2 旧记录仅保留历史；DSH `0.3.0-rc.5` 未验证且不支持 |

每一列都在**独立 DSH 前缀和临时 profile** 上做真实宿主验证：安装 DSH 本身 → 从固定安装源安装 `@werden-science/dsh-science` → 启动 Web/Desktop → 检查 stderr 没有 `skipping profile bundle` / `disabling profile plugin` → 确认关键插件行真的激活，并跑至少一条能力冒烟。`--dump-config` 只能证明组合层存在，不是加载成功。

本仓 `scripts/smoke-science-host.mjs` 与 `scripts/agent-ecosystem-lab-core.mjs` 默认目标已切到 `0.3.0-rc.4`（编译基线）；当前公开分发修订为 v0.1.0-r5，`v0.1.0-r4` 仍可访问、仅声明 `0.3.0-rc.2`–`0.3.0-rc.4`、不自动升级，`v0.1.0-r3` 仍可访问、仅声明 `0.3.0-rc.4`、不自动升级，旧 `v0.1.0` / `v0.1.0-r2` 不再在本仓提供。后续扩大支持区间时，必须按版本顺序逐个执行真实 Web/Desktop 验证，不能只更新版本字符串。

### 5. 两层 CI 守卫

**离线单元守卫（每次提交）**

- 直接调用已安装的 `@deepseek-ai/dsh-app-boot` 的 `evaluatePluginCompatibility()`，传入**每个**公开包的真实 manifest 与开发基线版本；不要只检查入口包或手抄范围算法。
- 断言每个 DSH peer/engines 范围各自覆盖开发基线；要求有上界；拒绝 `*`、无上界 `>=` 和非法/空范围。
- 断言 `src/` 里值导入的每个 `@deepseek-ai/dsh*` 都声明在 `peerDependencies`，仅类型导入至少在 `devDependencies`；并断言所有 DSH 开发依赖与 `dsh-app-boot` 的实际安装版本同源。
- 这些断言不应依赖网络版本号，也不应写死“当前 latest 是多少”——它应随升级开发基线自动改变。

**联网版本探测（定时 / 手动）**

- 查询 `@deepseek-ai/dsh*` 与 `dsh-app-boot` 的 npm dist-tags，报告是否有新版本；
- 有新版本时给出升级命令与待改的 manifest 字段，**不要让普通单测因为上游发版而变红**。

`dsh-providers-hub` 的做法值得直接借鉴：离线用例调用宿主自己的 `evaluatePluginCompatibility`，联网脚本专门做“上游有没有更新”的探测。`dsh-market` 则展示了更重的方案：在 CI 中用真实 DSH 矩阵跑安装和 Web e2e，并把兼容矩阵公开在官网；对新插件不必一上来复制 13 个版本 × 2 个 OS，但“至少覆盖最低支持线、latest、next，且做真实启动”的原则应照做。

## 成熟插件怎么做（截至本次核对）

| 仓库 / 配置 | 做法 | 对 Werden-Science 的取舍 |
| --- | --- | --- |
| [dsh-market](https://github.com/dsh-market/dsh-market) `1.88.3` | 没有 `engines.dsh`；用 `peerDependencies["@deepseek-ai/dsh-settings"]` 的显式 OR 区间覆盖 0.1–0.3；CI 真实宿主矩阵包含 13 个 DSH 版本（Linux 全量、Windows 选几条），并在站点展示兼容矩阵。 | **吸收**：显式按 minor 线写范围、真实宿主矩阵、对外公布支持表。**不必照抄**：13 个版本全矩阵成本很高。 |
| [dsh-providers-hub](https://github.com/iJetLi/dsh-providers-hub) | `peerDependencies` 用 OR 范围；单测调用 `evaluatePluginCompatibility` 对真实 manifest + 实际安装版本做准入守卫，检查上界、声明完整性和依赖同源；联网 `check:dsh-versions` 与离线单测分离。 | **最推荐吸收**：官方求值器测试、dev 与兼容范围分离、离线/联网分离。 |
| [dsh-openpencil](https://github.com/ZSeven-W/dsh-openpencil) `0.1.0-rc.15` | 有意不声明任何 `@deepseek-ai/dsh*` peer；宿主包只在 devDependencies；用惰性文档字段 `dshHostRuntime` 说明所需的 service/package。测试验证宿主 gate 会接受该 manifest。 | **只在插件只依赖很薄、很稳定的接口时可考虑**。Werden 直接使用 Session、Slot、Preset、Tools、Bridge 等深层能力，不能靠“没有范围就不会被拒”来冒充兼容。 |
| [dsh-blender-plugin](https://github.com/sixtysevenlf/dsh-blender-plugin) `3.1.0-alpha.1` | 对 `dsh-llm`、`dsh-tools` 等 peer 使用很宽的 `>=0.0.1-rc <2`；兼容面集中在少数 Cordis 基础和独立协议/扩展版本上。 | **不要照抄宽范围**。它的 API 面积窄且有自己的协议版本；我们的 24 包套件一旦宿主 API 变动，宽范围只会把崩溃推迟到运行时。可借鉴的是把插件、协议/扩展的版本分开管理。 |
| [dsh-plugin-hub](https://github.com/dshplugin/dsh-plugin-hub) `2.4.5` | manifest 不列 DSH peer（只约束 `cordis`），兼容性更像由安装器和运行时诊断承担。 | 证明“宿主不一定拒绝你”，不能证明运行正确；不作为我们的兼容契约。 |

## 对 Werden-Science 的落地结果与后续

1. **不再保留未发布的 0.2 线。** v0.1.0-r5 支持 DSH `0.3.0-rc.1`–`0.3.0-rc.4`（Windows x64），24 个公开包不再声明 `0.2.2-rc.5`；`v0.1.0-r4` 仍可访问、仅声明 `0.3.0-rc.2`–`0.3.0-rc.4`、不自动升级；`v0.1.0-r3` 仍可访问、仅声明 `0.3.0-rc.4`、不自动升级；旧 `v0.1.0` / `v0.1.0-r2` 不再在本仓提供。
2. **0.3 API 迁移与构建验证已完成：** 源码提交 `f9500e48c7f570dc15eee1ee7dc19e5a500895d0` 已完成完整 `pnpm run gate`（六门 PASS，1453.5s），并通过 `release:check -- --dsh 0.3.0-rc.4`、`--dsh 0.3.0-rc.3`、`--dsh 0.3.0-rc.2`、`--dsh 0.3.0-rc.1` 与 `release:pack -- --dsh 0.3.0-rc.4`（24 包，tarball 合计 36,525,034 字节）；当前公开分发修订 v0.1.0-r5 的分发提交为 `def56ed3a5586e0cc363acd0f506e41ed30524ae`。本候选无业务源码/测试/脚本改动，仅 manifest 与锁文件范围更新。
3. **24 包清单统一落盘：** 根与 24 个公开包均声明 `engines.dsh: ">=0.3.0-rc.1 <=0.3.0-rc.4"`、`engines.node: "^24.22.3 || >=26.13.1"`；DSH peer 使用同一区间，与 peer 同名的 dev 镜像同一区间，仅构建/测试使用的 8 处 DSH dev 依赖精确固定 `0.3.0-rc.4`；`release:preflight` 与离线准入测试继续校验声明一致性。
4. **当前公开分发修订 v0.1.0-r5：** 支持 DSH `0.3.0-rc.1`–`0.3.0-rc.4`（Windows x64，编译基线 `0.3.0-rc.4`）；Web 与 Desktop 两端在四版真实宿主均验收 PASS（离线脚本模型 fixture；Web 使用官方 `github:` 安装、Desktop 使用官方 Windows x64 安装包矩阵；Web `/werden/api/models` 200、发送、g1/g2 审批、冷重启持久化、严格卸载、数据保留等均通过）。真实外部模型、npm 发布与 post-npm 安装、旧修订原地升级、`0.3.0-rc.5`、`0.3.0` 正式版、`0.4.0-alpha.1`、`0.2.x`、低于 rc.1 的 `0.3.0-alpha.*`、TUI/headless 等仍为未验证。`v0.1.0-r4` 仍可访问、仅声明 rc.2–rc.4、不自动升级；`v0.1.0-r3` 仍可访问、仅声明 rc.4、不自动升级；旧 `v0.1.0` / `v0.1.0-r2` 不再在本仓提供。
5. **扩大支持区间或添加新宿主版本时：** 从当期目标版本重新开始，逐版本完成真实 Web/Desktop 验收后再更新 manifest、README、兼容说明与 Release notes；发布新版本而不修改已发布版本的范围。
6. **当前发布状态：** 当前公开分发修订 v0.1.0-r5 已通过本仓 Release `v0.1.0-r5`（固定提交 `def56ed3a5586e0cc363acd0f506e41ed30524ae`）提供；`v0.1.0-r4` 仍可访问、仅声明 rc.2–rc.4、不自动升级；`v0.1.0-r3` 仍可访问、仅声明 rc.4、不自动升级；npm 24 包发布身份/scope 仍待处理；旧 `v0.1.0` / `v0.1.0-r2` 不再在本仓提供。

### 参考

- DSH 官方发布/安装说明：<https://deepseek-harness.github.io/deepseek-harness/en/develop/basic/publish>
- DSH 官方插件索引说明：<https://deepseek-harness.github.io/deepseek-harness/en/guide/plugin-market>
- DSH 兼容求值器源码：[plugin-compatibility.ts](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/boot/app-boot/src/plugin-compatibility.ts)、[profile.ts](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/boot/app-boot/src/profile.ts)、[compatibility-preflight.ts](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/boot/app-boot/src/compatibility-preflight.ts)
- [DSH 插件索引服务说明](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/boot/plugin-market/README.md)
- [DSH Stable API policy（proposed）](https://github.com/deepseek-ai/deepseek-harness/blob/master/.agents/notes/proposed/process/2026-11-05-stable-api-policy.md)
- [dsh-market CI 宿主矩阵](https://github.com/dsh-market/dsh-market/blob/main/.github/workflows/ci.yml)、[包兼容字段](https://github.com/dsh-market/dsh-market/blob/main/package.json)
- [dsh-providers-hub 版本准入守卫](https://github.com/iJetLi/dsh-providers-hub/blob/master/tests/unit/dsh-version-admission.spec.ts)、[联网版本探测](https://github.com/iJetLi/dsh-providers-hub/blob/master/scripts/check-dsh-versions.mjs)
- [dsh-openpencil 的 host peer 策略测试](https://github.com/ZSeven-W/dsh-openpencil/blob/main/tests/package-compatibility.test.mjs)、[dsh-blender-plugin 版本 ADR](https://github.com/sixtysevenlf/dsh-blender-plugin/blob/main/docs/adr/0013-version-and-compatibility.md)
