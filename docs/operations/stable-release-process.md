# Stable 发布流程（检查点）

> 配套技能：[werden-stable-release](../agents/skills/werden-stable-release/SKILL.md)。
> 本文记录 Stable 发布的流程、工具和历次复盘。不削弱 [acceptance-standards.md](../agents/acceptance-standards.md) 与 [release-runbook.md](release-runbook.md)。

## 1. Next 与 Stable

| 通道 | 测什么 |
| --- | --- |
| Next | 只测右上角更新提示 |
| Stable | Web CLI、Web 提示词、Desktop CLI、Desktop 提示词、Windows 安装包新装，以及 Web 与 Desktop 从旧版做应用内更新 |

## 2. 两部分

Stable 以后按两段跑。

| 段 | 谁跑 | 做到哪 |
| --- | --- | --- |
| 正式发版 | 第一智能体，可在 Cursor 里定时跑 | GitHub Release、公开发布后的四条安装路径和应用内更新、仓库公开版本文档、交接提示词 |
| 交接收尾 | 第二智能体 | 核对公开归档后重打安装包、按哈希决定是否重做 QA、OBS 上传与匿名读回、官网、论坛、公告静态链接 |

每周日 18:00 Asia/Shanghai 的代码定义在 [`.cursor/automations/terraform/main.tf`](../../.cursor/automations/terraform/main.tf)。用 Terraform 应用后才会按计划启动。定时启动本身不是合并、打 tag、发布 Release 或上传 OBS 的授权。

云电脑上的安装包不好传到另一台机器。第二智能体不接收上一台机器的 exe，而是下载公开 tag 归档，核对本轮已记录的字节数和 SHA-256，再打包。这是在取已经验过的打包输入，不重跑 Web、Desktop、四条安装路径和铃铛更新。新 exe 的字节数和 SHA-256 若都等于上一轮 QA 已 PASS 的那份，沿用那次 QA 并上传 OBS。哈希不同，新文件还没验收过，才在干净标准账户上重做 QA。

OBS、官网、论坛、公告默认交给第二智能体。第一智能体只有在用户明确授权、安装包就在上传机器上、并且 DNS 能解析到真实 OBS 地址时，才自己上传。

交接提示词的设计规则见技能 [references/handoff.md](../agents/skills/werden-stable-release/references/handoff.md)。填写用 [assets/handoff-prompt.template.md](../agents/skills/werden-stable-release/assets/handoff-prompt.template.md)。提示词必须自洽，第二智能体看不到上一轮对话。门禁、CLI、检查和测试目录见 [references/scripts.md](../agents/skills/werden-stable-release/references/scripts.md)。

## 3. 不能削弱的验收

1. Web 启动真实浏览器并操作 Web UI。
2. Desktop 控制真实 Desktop 应用。
3. 兼容从最新官方 DSH 向下；只有真实 Web 与 Desktop 都 PASS 才扩大已验证范围。
4. `0.4.0-alpha.3` 在官方 Desktop 安装包出现且无豁免双端验收通过前保持排除。豁免不是兼容路径。
5. 上传 OBS 的那份 exe，必须已经在干净标准账户上 QA 通过。新打出的 exe 若与已 PASS 的 exe 字节数和 SHA-256 都相同，沿用那次 QA。
6. 公开文案先与用户打磨，除非用户明确授权自行完善。Release 正文在正式发版段打磨；官网、论坛、公告在交接收尾段起草并确认。
7. 每条安装路径都留下可应用内更新的来源，Web 与 Desktop 都能经铃铛一键更新。

脚本冒烟（`--backend-only --scripted-model`）只证明后端科研路径。登录 URL 走 H84 `webserver/entry-url`。

## 4. 安装来源

公开安装统一使用 `https://github.com/YangAeronautics/Werden-Science/archive/refs/tags/v<ver>.tar.gz`。它不需要 git，CLI、插件页和 `plugin_manager` 都接受。

- 替换已有安装时用 `@werden-science/dsh-science@<归档地址>`。裸地址会让 pnpm 先探测旧来源，旧来源不可达时替换失败。
- 不要用 `file:`、本地 `.tgz` 或 Release 附件里的单个包作为用户安装来源。
- 更新发现顺序是 GitHub → npm → OBS；下载优先当前来源，失败后换同一版本的其他来源。
- 铃铛里的更新说明只来自 GitHub Release 正文。
- 已发布包里的 `announcements.json` 不回写。静态下载链接和论坛链接随下一版更新。

## 5. 工具

完整目录在技能 [references/scripts.md](../agents/skills/werden-stable-release/references/scripts.md)，源数据是 [scripts/catalog.mjs](../agents/skills/werden-stable-release/scripts/catalog.mjs)。开工用 `node .agents/skills/werden-stable-release/scripts/run-stable-release.mjs list` 列出，用 `run <id>` 调用仓库里的真实脚本。下面是正式发版最常用的入口。

| 工具 | 作用 |
| --- | --- |
| `scripts/gate-preflight.mjs` | Node、`node_modules`、锁步，外加 pnpm PATH 与 `TZ=UTC` |
| `scripts/release-version.mjs` / `scripts/release-changelog.mjs` | 锁步升版本、生成 CHANGELOG |
| `scripts/release-pack-d.mjs` | pack、审计分发提交 D、生成并校验预发布归档；pack 输入未变则跳过 |
| `scripts/plugin-bundle-archive.mjs` | 校验版本归档与 release manifest 一致，输出 `plugin-bundle.json` |
| `scripts/host-web-auth.mjs` | H84 登录 URL |
| `scripts/smoke-science-host.mjs` | 脚本冒烟，不替代真机 |
| `scripts/web-acceptance.mjs` | 真实浏览器验收；`--mode about` 只重测关于/更新 |
| `scripts/desktop-acceptance.mjs` | 真实 Desktop CDP 验收；`--clean-exit` 只结束隔离实例 |
| `scripts/install-instructions.mjs` | 生成四条安装路径的命令和提示词 |
| `scripts/update-acceptance.mjs` | 经铃铛一键更新，按 updater journal 判定完成；`--mode verify` 在重启后确认版本 |
| `scripts/release-artifacts.mjs` | 校验 pack 目录和 GitHub Release 附件 |
| `scripts/installer-build.mjs` | payload → makensis → SHA256 → payload 预检 |
| `scripts/installer-payload-preflight.mjs` | QA 前检查单个插件包、payload 哈希和安装/卸载脚本 |
| `scripts/qa-preflight.mjs` | 标准账户、非管理员、Desktop 已退出、exe 哈希 |
| `scripts/qa-installer-receipt.mjs` | 安装/卸载回执：归档来源、版本、默认 store、残留 |
| `scripts/obs-presign.mjs` | 解开密封的 OBS PUT |
| `scripts/stable-release-receipt.mjs` | 写回执；掉线后 `resume` |

不得保留：任何读取或写出口令的脚本、`*.secret`、把 QA 口令写进仓库或技能正文。

## 6. 发布前模拟新版本

发布前要在隔离环境里验证安装和更新，可以把新版本模拟出来。这些做法只用于测试，发布后必须用公开地址复测。

- **下载**：给测试 profile 的 `pnpm-workspace.yaml` 配置本地 `httpsProxy` 和 `cafile`，只对 `v<ver>` 或 D 的提交号返回预发布归档，其余请求转发。
- **发现**：在宿主进程里包装 `fetch`，为 `releases/latest`、`releases/tags/v<ver>` 和 `raw.githubusercontent.com/.../v<ver>/package.json` 返回候选数据。Desktop 宿主不读取 `NODE_OPTIONS`，可在测试 profile 的 `cordis.patch.yml` 里用 `!!js` 表达式在插件加载前装入包装。
- **git 来源**：旧版用 `github:...#v<ver>` 更新时，用 `GIT_CONFIG_GLOBAL` 指向带 `url.<本地裸仓库>.insteadOf` 的配置，裸仓库里放上一版和新版 tag。
- **提示词**：Desktop 提示词可把 `DEEPSEEK_BASE_URL` 指向本地 Anthropic 兼容模拟服务，由它调用 `plugin_manager`。模拟服务要忽略没有工具列表的标题生成请求。

## 7. 发布与 OBS

GitHub Release 顺序：annotated tag `v<ver>` → D、草稿、上传全部 `.tgz` 与 `release-manifest.json`、`SHA256SUMS`、校验、以非 Latest 发布、确认不可变、设为 Latest。安装包不挂到 Release。`refs/tags/v*` 受规则保护，不能修改或删除。

OBS 上传由 `windows-installer-publish.yml` 完成，环境 `windows-installer` 只允许 `main`：

1. 本地生成 RSA 密钥对，把公钥 PEM 做 base64。
2. `stage-upload`：填 `version` 和 `upload_pubkey_b64`，下载 `sealed-installer-put-<ver>`。
3. `node scripts/obs-presign.mjs open --sealed sealed-put.json --private-key <key.pem> --file <exe> --curl-config put.cfg`，然后 `curl.exe -K put.cfg`。
4. `publish`：填 `version`、`sha256`、`bytes`、`dsh_version`、`plugin_version`、`source`，先 `dry_run=true` 再 `dry_run=false`。
5. 匿名读回 `werden-science/installer/latest.json` 和 `plugins/<ver>/plugin-bundle.json`。缺失对象匿名访问返回 403。

上传机器必须能把 OBS 域名解析到真实地址。解析到 `198.18.0.0/15` 时停止上传，改走交接。

## 8. 并行

完整 gate 与 pack 串行。Web 与 Desktop 在隔离 `DSH_HOME` 和不同端口上可并行。同一台 Windows 桌面上，真实 Desktop 与安装包 QA 串行。

## 9. 复盘

### 0.3.0

- GitHub Release `v0.3.0` 已发布，公开 `v0.2.0` → `0.3.0` 的 Web 与 Desktop 应用内更新通过。
- 从开工到安装包 QA 通过约 6 小时 12 分。主要延误来自安装包缺陷反复出现、完整矩阵串行重跑、冒烟调用已移除的宿主 API 和环境掉线。
- 发布后发现：没有 git 的电脑、插件页安装和旧安装包无法应用内更新。

### 0.3.1

- 候选阶段修了全渠道应用内更新，安装包改为安装版本归档并记录归档地址。更新验收脚本曾在工作台卸载时提前结束，现按 updater journal 判定。Desktop 不读 `NODE_OPTIONS`，模拟发现由 profile patch 装入。
- 公开 GitHub Release `v0.3.1` 已发布且为 Latest，不可变。发布时间 2026-12-29 16:55 上海时间。源码提交 `13d958f64428c230e1bb32167cf69b8958fab4fa`，分发提交 `139ebea3bed459f00ef6bc65c39e714beeb4ff74`。公开 tag 归档 90509548 字节，SHA-256 `b70795837d633dfc4885969545e70788bd71b606fbac541c7bddd73e1adafdea`。本地 `git archive` 与公开归档字节不同，安装包必须用公开归档。
- 公开四条安装路径，以及有 git 且未继承 `GIT_CONFIG_*` 时的 Web、Desktop `0.3.0` → `0.3.1` 更新，均 PASS。没有 git 时，0.3.0 更新器失败并回滚。对话在「暂无可用模型」时为 `EXTERNAL_REQUIRED`。
- 公开安装包在 `werden-qa-01` 上预检、安装、真实工作台、卸载均 PASS。该 exe 留在当时的云电脑上，不能当作下一台机器的上传源。登录框用 Add API Key 再 Set up later。主窗口关闭只进托盘。
- Windows PowerShell 5.1 的 `Get-Process` 在进程不存在时退出码为 1。QA 脚本把空输出视为 Desktop 已退出。
- 云电脑 DNS 把 OBS 解析到 `198.18.0.0/15` 时，安装包上传在前几十 MB 后变慢。截至 2026-12-29 23:38 上海时间，匿名读回 `latest.json` 仍是 `0.2.0-preflight`。官网下载页和论坛官方公告仍写 v0.2.0。文档 PR #81 已把 README 与 publishing.md 改到 v0.3.1，并写明 OBS 尚未更新。npm 本轮跳过。
- 本轮把 Stable 收尾拆成正式发版和交接提示词。第二智能体核对公开归档后重打安装包。新 exe 哈希与已 QA 通过的那份相同时沿用该次 QA，不同时才在干净标准账户上重做 QA。然后做 OBS、官网、论坛和公告。技能 PR 在 OBS 读回写入前不合并。

## 10. 回执与续跑

每步结束立刻写：

```powershell
node .agents/skills/werden-stable-release/scripts/run-stable-release.mjs run receipt -- write --dir <receipts> --step gate --status PASS --commit <sha> --evidence <path>
node .agents/skills/werden-stable-release/scripts/run-stable-release.mjs run receipt -- resume --dir <receipts>
```

回执不得含口令、token 或带 launch token 的登录 URL。正式发版结束时写 `handoff-prompt`。OBS、官网、论坛、公告未完成时，这些步骤保持 `NOT_RUN` 或 `EXTERNAL_REQUIRED`。
