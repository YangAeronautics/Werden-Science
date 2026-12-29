# 发布与验收 Runbook（R1 / R2 / R7 / R8）

> 适用：Werden-Science 的 Stable / Next 发布、候选验收、Release 后口径同步与验收后清理。
> 状态：**2026-12-26 起执行**（把 v0.2.0 复盘台账 R1/R2/R7/R8 落为可执行 SOP；本文只约束流程与文档，不改业务代码、不改已发布 tag / Release / 产物、不改门禁阈值）。
> 配套：[publishing.md](publishing.md)、[release-automation.md](release-automation.md)、[versioning-and-compatibility.md](versioning-and-compatibility.md)、[acceptance-standards.md](../agents/acceptance-standards.md)。
> Stable 智能体技能与检查点流程：[werden-stable-release](../agents/skills/werden-stable-release/SKILL.md) · [stable-release-process.md](stable-release-process.md)。Stable 分正式发版和交接提示词两段；OBS、官网、论坛、公告默认交给下一个智能体。Next 不走 Stable 的五条安装路径和安装包 QA。

## 0. 角色与边界（R1 的前提）

| 角色 | 只负责 | 不负责 |
| --- | --- | --- |
| 科研智能体负责人 | 发布放行、对外口径与文案最终签收、重大例外决策 | 不直接写发布 payload / 不直接执行发布命令 |
| 内容与物料 | **定稿内容与正文**：标题、摘要、正文、亮点、已知限制、社区公告与 FAQ 口径；给出字段清单 | **不写 shell、不负责 JSON/HTML 包装、不执行对外发布**（无执行环境也不应成为瓶颈） |
| 发布与运维 | 冻结发布事实（T-2）；把已审核文案**包装成 JSON / Release Notes / feed 条目 / 官网事实卡**并校验；执行 GitHub Release、公告栏 feed PR、发布守卫、回执归档；协调网站/论坛收尾与清理核对 | 不改已批准正文措辞（除占位符回填）；不放宽门禁；不覆盖已发布不可变版本 |
| 网站设计 | 按同一份预审事实/payload 切换官网版本、兼容矩阵、FAQ、changelog 并验证线上 | 不自行改版本/区间事实 |
| 论坛与社区研发（及 Server） | 用预审公告正文在官方公告版块发帖；回传帖子 URL、discussionId、发布时间 | 不在正文里写未验证能力；不修改已发布产物 |
| 科研工作台研发 | 接收下一版公告栏 `release-<tag>` / `announcement-<discussionId>` 条目，更新静态 feed 与测试（随下一版发布） | 不修改已发布 tag / Release 内的冻结 feed |
| 质量与验收 | 独立审计、R8 清理核对（含 Server / 账号与身份只读项复核）、验收证据归档 | 不替代发布与运维执行发布 |

**硬规则**：对外内容先由内容与物料定稿、负责人预审签收；**包装与执行由发布与运维在审核通过后完成**。需要 shell/JSON 包装与对外发布的步骤，不要求内容与物料具备执行环境。

---

## 1. R1 审批外置与 payload 预生成

### 1.1 时间线（T-0 = GitHub Release publish 时刻）

| 时点 | 负责人 | 动作 | 产物 / 状态 |
| --- | --- | --- | --- |
| **T-2**（候选冻结后、发布前 ≥1 个工作日） | 发布与运维 | 冻结事实表：`tag`、`channel`、包版本、入口包、分发提交 D、打包源码提交 S、DSH 已验证/声明区间与基线、平台、Node、安装命令、Release URL、附件数是否可提前确定、已知限制/阻断项 | 事实表（Work/消息或证据目录 `release-facts.json`），状态 `draft` |
| **T-2** | 内容与物料 | **只写文案与正文**（Release 摘要/正文、论坛公告、公告栏文案、已知限制与不得出现清单）；可按模板给出建议字段，但不要求 JSON/shell 封装 | 文案源（Markdown/纯文本），状态 `draft` |
| **T-2** | 发布与运维 | 把文案源**包装**为可发布 payload：Release Notes、公告栏 `release-<tag>` JSON、`announcements.next.json`、论坛公告定稿 Markdown、官网事实卡 JSON、README/兼容状态片段；冻结除后置占位符外的全部措辞；校验事实与 schema | 预生成 payload 包（带 SHA-256），状态 `pre-reviewed` |
| **T-1**（发布前） | 内容与物料 → 负责人 | 只读审核文案与事实；负责人签收文案与口径（**此时不写“已发布”**，仅内部状态 `approved`）；任何事实变化只对差异重审 | 预审通过记录（Work/消息引用、时间、版本/哈希） |
| **T-0** | 发布与运维 | 执行 Release 发布（tag → draft → 上传全部附件 → 校验 → publish → immutable → Latest）；**仅机械回填**后置事实（`__PUBLISHED_AT_UTC__`、`__PUBLISHED_AT_CST__`、`__ASSETS_COUNT__`、必要时 `__RELEASE_URL__`），不改已批准句子；跑发布守卫 | Release 已发布 + 回执 |
| **T-0** | 发布与运维 / 内容与物料 / 网站 / 论坛 / 研发 | 按 §3（R7）checklist 执行发布后收尾 | 各项证据与时间戳 |

### 1.2 规则

1. **内容与物料只定稿内容**：正文、标题、摘要、口径、限制清单。JSON 结构、HTML、Release Notes 排版、公告栏 feed 合并、表单字段、Release 附件清单、shell 执行均由发布与运维完成。
2. **payload 预生成并审核**：凡能在 Release 前固定的 payload（Release Notes、公告栏 release 条目、论坛公告文本、官网事实卡/JSON、README 状态行）必须在 **T-1 之前**包装完并审核/签收；Release 后只回填后置事实与执行，不把文案审批放到发布关键路径。
3. **只允许后置占位符**：`__PUBLISHED_AT_UTC__`、`__PUBLISHED_AT_CST__`、`__ASSETS_COUNT__`；URL 通常可提前固定，仅在未定稿时允许 `__RELEASE_URL__`。其余文字在预审通过后冻结；事实变化须停止发布、只对差异重审。
4. **不得提前断言完成态**：预审稿不得写“已发布 / 已上线 / 已验证通过”，除非真实 Release API 已返回 `draft=false` 且 `published_at` 存在。
5. **事实单一来源**：内容、官网、论坛、公告栏、README 中的数字/区间/安装命令均来自 T-2 事实表；发布后用真实 API 值回填。

### 1.3 标准 payload 模板与示例

内容与物料维护的权威素材目录（materials 仓库）：`06-对外宣发与社媒/深度文章与发版稿/R1-发布内容预审模板/`（`content-pre-review.template.json`、`release-content.pre-review.md`、`forum-announcement.template.md`）与已完成的 `v0.2.0/` 示例。**发布与运维确认采用该模板作为 R1 的标准 payload 模板**；最终 JSON 包装与校验以发布与运维产物为准。

**预审包最小文件集**（放在主仓 `deliverables/compat-capabilities-1222/release/<tag>-content/` 或素材目录，并在证据目录记录哈希）：

| 文件 | 作者 | 说明 |
| --- | --- | --- |
| `release-facts.json` | 发布与运维 | 冻结事实：tag/version/D/S/ranges/platform/node/install/URL/limits/assetCount 可确定性 |
| `release-notes.md` | 内容与物料写正文，发布与运维排版/校验 | GitHub Release 正文；批准后冻结措辞 |
| `app-entry.json` | 内容与物料给字段，**发布与运维包装** | 公告栏 `release-<tag>` 条目（`id/type/channel/version/title/summary/body/publishedAt/url/pinned`） |
| `announcements.next.json` | 发布与运维（基于内容定稿） | 下一版静态 feed；论坛帖发布后追加 `announcement-<discussionId>`；**不改已发布产物内 feed** |
| `forum-announcement.md` | 内容与物料 | 论坛官方公告正文（只保留三个后置占位符；发布守卫通过后执行） |
| `website-facts.json` | 发布与运维给事实，内容/网站用 | 官网版本/矩阵/FAQ/changelog 切换用同一事实 |
| `content-pre-review.md` | 内容与物料 | 预审单（状态 `draft → pre-reviewed → approved → released`，记录 Work/消息与时间） |

**最小示例（占位符版）**：

```json
{
  "schemaVersion": 1,
  "kind": "werden-release-content-pre-review",
  "status": "draft",
  "release": {
    "tag": "vX.Y.Z",
    "channel": "stable",
    "packageVersion": "X.Y.Z",
    "entryPackage": "@werden-science/dsh-science@X.Y.Z",
    "packageCount": 24,
    "distributionCommit": "<40-hex D>",
    "sourceCommit": "<40-hex S>",
    "dshVerifiedRange": ">=0.3.0-rc.1 <=0.3.0-rc.X",
    "dshDeclaredRange": ">=0.3.0-rc.1 <0.4.0-0",
    "dshBuildBaseline": "0.3.0-rc.4",
    "node": "^24.22.3 || >=26.13.1",
    "releaseUrl": "https://github.com/YangAeronautics/Werden-Science/releases/tag/vX.Y.Z",
    "postReleaseFacts": {
      "publishedAtUtc": "__PUBLISHED_AT_UTC__",
      "publishedAtCst": "__PUBLISHED_AT_CST__",
      "assetsCount": "__ASSETS_COUNT__"
    }
  },
  "content": {
    "forumAnnouncementTitle": "<标题>",
    "forumAnnouncementBodyFile": "forum-announcement.md",
    "appReleaseEntry": {
      "id": "release-vX.Y.Z",
      "type": "release",
      "channel": "stable",
      "version": "X.Y.Z",
      "title": "<标题>",
      "summary": "<1-2 行摘要>",
      "body": "<应用内正文，纯文本>",
      "publishedAt": "__PUBLISHED_AT_UTC__",
      "url": "https://github.com/YangAeronautics/Werden-Science/releases/tag/vX.Y.Z",
      "pinned": true
    },
    "announcementEntryRule": {
      "id": "announcement-<discussionId>",
      "type": "announcement",
      "pinned": false,
      "channel": null,
      "version": null,
      "url": "论坛公告 canonical URL",
      "publishedAt": "Flarum post createdAt"
    }
  }
}
```

**公告栏 release 条目字段与规则**：`id=release-<tag>`、`type=release`、`channel=stable|next`、`version`、`title`、`summary`、`body`（纯文本）、`publishedAt`（UTC，发布后回填）、`url`（Release URL，https）、`pinned`（仅最新 Stable 置顶）。公告帖条目：`id=announcement-<discussionId>`、`type=announcement`、`pinned=false`，无 `channel/version`。

**不得出现清单（内容/包装/发布均须检查）**：价格/试用/订阅/购买/在线支付；“公开注册已开放”；“npm 已发布”（只有 npm 回读确认本版本后才能写）；“自动升级已可用”；“真实外部模型已验证”；“其他 OS/架构已支持”；内部候选/gate/令牌/密钥/私有路径；未验证能力写成“已支持”。所有 URL 必须 `https://`。

### 1.4 发布后守卫（T-0，发布与运维执行）

1. `gh api repos/<owner>/<repo>/releases/tags/<tag>`：`draft=false`、`prerelease=false`、`published_at` 非空、`immutable=true`、附件数与清单一致；`releases/latest` 指向本 tag。
2. `git ls-remote --tags origin "refs/tags/<tag>^{}"` 的 peeled commit = 分发提交 D；`git cat-file -p D` 为无父提交；与证据一致。
3. 回填占位符后，仅允许替换后置事实；核对最终 payload 与原批准稿的 diff 仅包含占位符/后置事实行（用脚本 diff 或逐字段比对）。
4. 论坛/官网/公告栏发布前再次确认“已发布”守卫，禁止提前写完成态。
5. **npm（每次 Stable 发布的固定步骤，全自动）**：`stable-release.yml` 在 Release 发布并标记 Latest 后，由同一 run 的 `npm-publish` job 用 OIDC 发布 24 个 Release 附件（`--provenance --access public`），无需人工批准。发布与运维确认该 job 成功，并独立回读：24 个包的 `npm view @werden-science/<pkg>@<version> dist.integrity dist.shasum` 与 Release 附件的 sha512/sha1 一致，`dist.attestations.provenance` 存在，`latest` 指向本版本；私有 `dsh-forum` 未出现在 npm。**npm job 失败时**：Release 已不可变，不回滚、不改写；job 会在 summary 写明“npm NOT in sync”。补发步骤：修复原因（例如某包 Trusted Publisher 未配置）→ 在该 run 上点 **Re-run failed jobs**（只重跑 npm job，release job 不重复）→ 已在 npm 的版本跳过、其余从同一批 Release 附件发布 → 回读再次执行。已存在的 npm 版本永不覆盖；如回读发现已存在版本与 Release 附件字节不一致，job 报错，按事故处理（不能覆盖，只能发新补丁版本）。在发布记录中写明 T+0 未同步的时长。

---

## 2. R2 重任务串行与长回合拆分（发布操作规范）

### 2.1 重任务串行

以下任务视为**重任务**，同一时刻全项目**只允许一条完整重任务运行**（不允许并行第二条完整 gate / 重型验收 / 预构建扫描）：

- 完整 `pnpm run gate`（六门，含全量 vitest/build/冒烟）；
- 重型验收：Web 五版全量、Desktop 五版矩阵、OIDC 真机、发布后完整安装验收；
- 预构建批量构建/审计/扫描（11k+ 文件）、`release:pack` + 校验 + 大附件上传/下载冒烟；
- 其他预计 >10 分钟、会争抢 CPU/IO/端口/宿主窗口的任务。

执行规则：
1. **开始前声明**：在业务组/相关 Bot 发一条“开始重任务（名称/预计时长/分支）”；确认当前没有其他 Bot 在跑完整 gate/重型验收。可在共享群里约定 lock；锁未释放前只做只读或轻量检查。
2. **运行期间**：不并行启动其他测试/构建/安装/宿主验收（遵守仓库规则“全量门禁期间不并行重活”）；其他会话只做只读检查或等待。**不得**为省时间调低/跳过门禁或阈值。
3. **发现争抢**：若估算明显变慢（例如 gate 从 ~16 分钟拉长），先查是否有其他 worktree 的 `next dev`/vitest/宿主进程并协调；记录实际耗时与归因，不静默归咎于代码，也不擅自杀其他 Bot 的进程。必要时重排窗口后重跑，不削弱门禁。
4. **一次一条**：一条失败后按归因处理（保留失败日志/attempt），再串行重跑；不重复运行已作废候选的无效验收。

### 2.2 长回合拆分与 checkpoint

1. **单 Bot 单回合 >60–90 分钟必须拆**：拆成子单、增援另一 Bot，或至少在 **≤45–60 分钟**给出一次 checkpoint；禁止 100 分钟以上无中间回报的单回合。
2. **发布/验收关键节点必发 checkpoint**（至少 5 条）：merge → gate+pack/prebuilt → tag → publish → 发布后验收/清理。每条含：当前提交/run id、结果、证据路径、下一步。
3. 长任务先在本地/证据目录积累中间产物与日志，再继续下一步；checkpoint 不需要等全部完成。
4. 发布执行期间的工具输出、失败 attempt、归因与时间戳都归档到证据目录，便于独立审计与中途接手。

| 阶段 | 建议硬上限 | 必要检查点 |
| --- | --- | --- |
| 合并/文档 PR | ≤30 分钟 | 合并后回读 main tree / PR 状态 |
| 完整 gate + 五版 check + pack | 单条门禁 ≤30 分钟（通常 15–18 分钟） | 启动时声明；结束时记录 exit/耗时/stderr |
| 预构建/审计/扫描 | ≤15 分钟 | 产出 D/tree/files/audit/scan 后立即回报 |
| tag + Release | ≤15 分钟 | tag peeled、Release id、assets、immutable/Latest |
| 发布后安装验收 | ≤60 分钟 | 安装来源/版本/入口/最小路径/卸载结论 |
| 清理与只读确认 | ≤1 个工作日 | R8 checklist 完成回执 |

---

## 3. R7 Release 后口径同步 checklist 与时限

**计时起点**：GitHub Release `published_at`（T-0）。**预审要求**：下列各项内容/正文/payload 均按 §1 在 Release 前预审、预打包；Release 后只做后置事实回填、符号执行与验证，避免文案审批卡在关键路径。目标时限与实测参考（v0.2.0：官网约 25 分钟、论坛公告 4 小时 24 分钟）：

| 项 | 目标时限 | 负责 | 输入/预审 | 完成定义（验证） |
| --- | --- | --- | --- | --- |
| npm 24 包 | **T+0（与 Release 同步，同一 run 自动发布）** | 发布与运维 | `stable-release.yml` dry-run（含 npm `--dry-run`）通过；24 包 Trusted Publisher 已配置 | `npm-publish` job 成功；24 包 `npm view` 可见；`dist.integrity`/`dist.shasum` 与 Release 附件一致；provenance 存在；`latest` 指向本版本；`dsh-forum` 未发布 |
| Release 与 Release Notes | **T+0（发布时）** | 发布与运维 | 预审 Release Notes + 事实表 | Release live、`draft=false`、`published_at` 存在、`immutable=true`、附件 26/清单一致；body = 预审稿（仅回填后置事实） |
| README / 兼容 / 安装文档 | **≤30 分钟** | 发布与运维 | 预审状态行 + 事实表 | PR 合入 main；回读 main 的 README/README.zh-CN 中版本、verified 区间、安装 tag/commit 与 Release 一致（v0.2.0 实际约 8 分钟） |
| 官网切换（下载/兼容矩阵/FAQ/changelog） | **≤30 分钟** | 网站设计（内容与物料给文案、发布与运维给事实） | 官网事实卡/预审文案 | 线上页面 HTTP 200，版本、verified 区间、安装命令、下载链接与 Release/事实表一致；记录 URL + 检查时间 + 截图/哈希（v0.2.0 参考 ~25 分钟） |
| 论坛官方公告 | **≤60 分钟** | 论坛与社区研发（内容与物料定稿、发布与运维核事实） | 预审 `forum-announcement.md` + 发布守卫（API `published_at` 存在且非 draft） | 官方公告版块帖可公开访问；回传 URL、discussionId、发布时间；正文与此前批准一致（仅占位符回填）；无未验证宣称（v0.2.0 实际 4h24m → 目标收紧到 ≤1 小时） |
| 公告栏 `release` / `announcement` 条目 | 文案 Release 前预审；Release 后 **≤4 小时**完成 JSON 包装、测试与 PR 合入 main（随下一补丁版本发布；不改已发布 tag/Release 的冻结 feed）；论坛帖发布后 ≤4 小时追加 `announcement-<discussionId>` | 内容与物料（文案）/ 发布与运维（JSON 包装、校验、PR）/ 科研工作台研发（下一版构建与测试） | `app-entry.json`、`announcements.next.json`、feed 测试 | 发布与运维完成 JSON 包装并校验字段/URL/`pinned`/时间；PR 合入 main 且 feed/测试通过；**若要求随当次版本发布**，必须 T-1 前预审并纳入发布提交，发布前不得声称已发布；已发布产物不追溯修改 |
| 清理与只读确认 | **≤1 个工作日** | 质量与验收 + Server + 账号与身份 + 发布与运维 | R8 checklist | 清理回执：token=0、计数不变、备份可恢复、临时账号/secret/分支/凭据已清、证据归档；负责人签收 |
| 负责人收口 | 上述齐备后当日 | 科研智能体负责人 | 全部证据 | 签收；任何项未完成记 `OPEN`，不得写“已同步” |

**v0.2.0 实测（用于改进对照）**：官网切换约 25 分钟（PASS，≤30 分钟目标）；论坛公告 4 小时 24 分钟（未达新目标 ≤60 分钟）；公告栏 v0.2.0 条目按“发布后补条目→下一版 feed”路径处理；README 文档更新约 8 分钟合入。

**执行要求**：
- 发布前把官网/论坛/公告栏/README 所需 payload 预生成并审核（至少 Release Notes、论坛公告正文、公告栏条目、官网事实卡、README 状态行）。
- 发布后 T+0 起按上表并行推进（网站设计、论坛与社区研发、发布与运维各自执行），每项完成后在业务组/证据目录回一条短回执（结果+URL/PATH+时间）。
- 任一项超时未完成：在 ≤ 目标时限时报告阻塞原因与预计完成时间，并记 `OPEN`；负责人决定是否延后收口。
- 发布后定期（如下一个发布复盘）更新实测耗时；目标可随证据收紧或调整，但须负责人确认。

---

## 4. R8 验收后清理 checklist

适用于每次发布/验收后的清理确认，也是验收报告的收尾章节。每项必须留下证据（时间戳、只读查询结果/计数、命令或回执路径）；不打印任何口令/令牌。

- [ ] **Flarum / 论坛**：`access_tokens=0`；论坛计数与清理前一致：`users`、`login_providers`、`tags`、`discussions`、`posts`、`group_user`、`notifications`；无 QA/OIDC 临时用户或映射残留；未修改任何帖子/用户数据。若验收使用过管理员/验收会话：立即通知 Server 精确清理并只读复核 `access_tokens=0`。
- [ ] **Keycloak / 账号与身份**：临时验收账号（如 `qa-oidc@werdenai.com` / 对应 sub）不存在；realm 仅剩既有预期用户；无临时会话残留。
- [ ] **凭据与临时目录**：本机与 ECS 上的 QA 凭据文件/临时目录已删除（如 `/root/werden-qa` 为空）；无凭据写入仓库/证据/日志（做敏感模式扫描）。
- [ ] **GitHub 侧**：临时环境（如 `qa-oidc`）已删（environments 计数符合预期）；验收用 secret 已删（secrets 计数仅保留已批准项，如无则 0）；临时/已合并分支已删、被取代 PR 已关；保留必要的 distribution 分支、可复用验收分支与证据；`main`、tag、Release 身份回读一致；旧 tag/Release 未动。
- [ ] **备份可恢复**：清理/迁移若涉及任何可能删除或改写数据/配置的操作，执行前必须做备份，并在副本上验证可恢复（例如恢复临时 DB 后核对关键表计数/管理员行哈希一致）；记录备份路径、时间、大小、SHA-256 与恢复验证结果。若本轮为纯只读/NOOP、无破坏性操作，记录 `backup: N/A（无删除/变更操作）` 及理由，不得省略。
- [ ] **宿主与进程**：隔离测试宿主已停止；临时 profile/data 目录已清理；后台任务/进程无残留；日常环境基线未被触碰。
- [ ] **证据归档**：证据目录含 `REPORT.md`、`acceptance-summary.json`、`ARTIFACTS.sha256` 且自检通过；清理回执（含上述各项结果与时间戳）写入证据目录；负责人签收。

**清理回执模板（示例）**：

```json
{
  "schemaVersion": 1,
  "kind": "werden-release-cleanup-receipt",
  "recordedAt": "YYYY-MM-DDTHH:mm:ss+08:00",
  "release": "vX.Y.Z",
  "checks": {
    "forum": { "accessTokens": 0, "countsUnchanged": true, "snapshot": { "users": 1, "login_providers": 1, "tags": 11, "discussions": 7, "posts": 8, "group_user": 1, "notifications": 0 }, "noop": true, "verifiedAt": "..." },
    "keycloak": { "temporaryAccountAbsent": true, "expectedUsersOnly": true, "verifiedAt": "..." },
    "credentials": { "localFilesRemoved": true, "ecsDirEmpty": true, "verifiedAt": "..." },
    "github": { "secretsCount": 0, "environmentsCount": 0, "tempBranchesDeleted": [], "keptBranches": [], "verifiedAt": "..." },
    "backup": { "status": "N/A", "reason": "read-only cleanup; no destructive change" },
    "evidence": { "report": "REPORT.md", "artifactsSha256": "...", "checked": true }
  }
}
```

---

## 5. 快速检查清单

**发布前（T-1）**
- [ ] 事实表已由发布与运维冻结并核对（tag/version/D/S/ranges/命令/限制/URL/附件数）
- [ ] 内容与物料文案源已定稿；发布与运维已完成 JSON/Release Notes/feed/论坛/官网 payload 包装
- [ ] 负责人已预审签收；payload 哈希与批准记录已归档；未提前写“已发布”
- [ ] 已确认重任务窗口（无并行 gate/重型验收）；长回合已拆分/安排 checkpoint
- [ ] npm：24 包 Trusted Publisher（`YangAeronautics` / `Werden-Science` / `stable-release.yml` / `npm-publish` / 允许 `npm publish`）已配置；GitHub Environment `npm-publish` 存在；`stable-release.yml` dry-run 的 npm job 24/24 `--dry-run` 通过

**发布时（T-0）**
- [ ] Release：draft → 上传全部附件 → 校验 → publish → immutable → Latest，回读一致
- [ ] npm：同一 run 的 `npm-publish` job 成功 → 独立回读 24 包 version / integrity / shasum / provenance / `latest`，与 Release 附件逐一比对；`dsh-forum` 不在 npm
- [ ] 回填后置事实；核对最终 payload 与批准稿仅差占位符
- [ ] 发 checkpoint（tag / publish）

**发布后（R7 / R8）**
- [ ] 官网 ≤30 分钟、论坛公告 ≤60 分钟、README/文档 ≤30 分钟、公告栏条目 ≤4 小时、清理确认 ≤1 个工作日（或记 `OPEN` 与预计时间）
- [ ] 发布后公开安装验收（至少目标宿主 Web，由 QA 独立执行）与不可变产物冒烟 PASS
- [ ] R8 清理 checklist 全部勾选并归档回执；负责人签收

## 6. 台账映射与当前遗留

| 台账 | 落地位置 | 状态 |
| --- | --- | --- |
| R1 审批外置 | §1（角色边界/时间线/预生成 payload/标准模板/守卫） | 已写入本 runbook；流程自下一次发布生效 |
| R2 重任务串行/长回合拆分 | §2（重任务清单/串行规则/长回合上限/checkpoint） | 已写入；违反时按发布流程返工并记录 |
| R7 发布口径同步 | §3（时限表/分工/验证/预审预打包） | 已写入；目标：官网 ≤30 分钟、论坛公告 ≤60 分钟、README ≤30 分钟、公告栏条目 ≤4 小时（下一版发布前预审，发布后 PR 随下一补丁版本）、清理 ≤1 个工作日 |
| R8 验收后清理 | §4（checklist + 回执模板） | 已写入；下次验收/发布起逐项归档 |

**仍未落实/后续**：
- 内容与物料 `R1-发布内容预审模板` 仍为 v1 提案；本 runbook 已确认采用其结构作为标准模板，后续如需变更 schema 由双方在同一次文档 PR 中更新。
- 公告栏静态 feed 仍随插件包发布，`release-<tag>`/`announcement-<id>` 不能追溯写入已发布 tag/Release；默认按“Release 前预审文案、发布后 ≤4 小时合入 main、随下一补丁版本发布”执行，若需同版携带必须在 T-1 前纳入发布提交（发布前不得声称已发布）。
- 本地 `docs/readme/github-preview.html` 为未跟踪的 README 预览镜像（且其余基线内容停留在 2026-12-17 旧版）；W432 仅同步角色口径；完整镜像重新生成/是否入库需另行决定。
- README 角色口径的 13 角色修正已随同一文档 PR 提交；产品内首启文案（`research-first-run-data.ts`）由科研工作台研发另行处理，不在本 runbook 范围。
