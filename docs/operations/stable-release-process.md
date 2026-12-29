# Stable 发布流程（检查点）

> 配套技能：[werden-stable-release](../agents/skills/werden-stable-release/SKILL.md)。
> 本文记录 Stable 发布的流程、工具和历次复盘。不削弱 [acceptance-standards.md](../agents/acceptance-standards.md) 与 [release-runbook.md](release-runbook.md)。

## 1. Next 与 Stable

| 通道 | 测什么 |
| --- | --- |
| Next | 只测右上角更新提示 |
| Stable | Web CLI、Web 提示词、Desktop CLI、Desktop 提示词、Windows 安装包新装，以及 Web 与 Desktop 从旧版做应用内更新 |

## 2. 不能削弱的验收

1. Web 启动真实浏览器并操作 Web UI。
2. Desktop 控制真实 Desktop 应用。
3. 兼容从最新官方 DSH 向下；只有真实 Web 与 Desktop 都 PASS 才扩大已验证范围。
4. `0.4.0-alpha.3` 在官方 Desktop 安装包出现且无豁免双端验收通过前保持排除。豁免不是兼容路径。
5. 安装包 QA 在干净标准账户完成，然后才上传 OBS。
6. 公开文案先与用户打磨，除非用户明确授权自行完善。
7. 每条安装路径都留下可应用内更新的来源，Web 与 Desktop 都能经铃铛一键更新。

脚本冒烟（`--backend-only --scripted-model`）只证明后端科研路径。登录 URL 走 H84 `webserver/entry-url`。

## 3. 安装来源

公开安装统一使用 `https://github.com/YangAeronautics/Werden-Science/archive/refs/tags/v<ver>.tar.gz`。它不需要 git，CLI、插件页和 `plugin_manager` 都接受。

- 替换已有安装时用 `@werden-science/dsh-science@<归档地址>`。裸地址会让 pnpm 先探测旧来源，旧来源不可达时替换失败。
- 不要用 `file:`、本地 `.tgz` 或 Release 附件里的单个包作为用户安装来源。
- 更新发现顺序是 GitHub → npm → OBS；下载优先当前来源，失败后换同一版本的其他来源。
- 铃铛里的更新说明只来自 GitHub Release 正文。

## 4. 工具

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

## 5. 发布前模拟新版本

发布前要在隔离环境里验证安装和更新，可以把新版本模拟出来。这些做法只用于测试，发布后必须用公开地址复测。

- **下载**：给测试 profile 的 `pnpm-workspace.yaml` 配置本地 `httpsProxy` 和 `cafile`，只对 `v<ver>` 或 D 的提交号返回预发布归档，其余请求转发。
- **发现**：在宿主进程里包装 `fetch`，为 `releases/latest`、`releases/tags/v<ver>` 和 `raw.githubusercontent.com/.../v<ver>/package.json` 返回候选数据。Desktop 宿主不读取 `NODE_OPTIONS`，可在测试 profile 的 `cordis.patch.yml` 里用 `!!js` 表达式在插件加载前装入包装。
- **git 来源**：旧版用 `github:...#v<ver>` 更新时，用 `GIT_CONFIG_GLOBAL` 指向带 `url.<本地裸仓库>.insteadOf` 的配置，裸仓库里放上一版和新版 tag。
- **提示词**：Desktop 提示词可把 `DEEPSEEK_BASE_URL` 指向本地 Anthropic 兼容模拟服务，由它调用 `plugin_manager`。模拟服务要忽略没有工具列表的标题生成请求。

## 6. 发布与 OBS

GitHub Release 顺序：annotated tag `v<ver>` → D、草稿、上传 26 个 `.tgz` 与 `release-manifest.json`、`SHA256SUMS`、校验、以非 Latest 发布、确认不可变、设为 Latest。`refs/tags/v*` 受规则保护，不能修改或删除。

OBS 上传由 `windows-installer-publish.yml` 完成，环境 `windows-installer` 只允许 `main`：

1. 本地生成 RSA 密钥对，把公钥 PEM 做 base64。
2. `stage-upload`：填 `version` 和 `upload_pubkey_b64`，下载 `sealed-installer-put-<ver>`。
3. `node scripts/obs-presign.mjs open --sealed sealed-put.json --private-key <key.pem> --file <exe> --curl-config put.cfg`，然后 `curl -K put.cfg`。
4. `publish`：填 `version`、`sha256`、`bytes`、`dsh_version`、`plugin_version`、`source`，先 `dry_run=true` 再 `dry_run=false`。
5. 匿名读回 `werden-science/installer/latest.json` 和 `plugins/<ver>/plugin-bundle.json`。缺失对象匿名访问返回 403。

## 7. 并行

完整 gate 与 pack 串行。Web 与 Desktop 在隔离 `DSH_HOME` 和不同端口上可并行。同一台 Windows 桌面上，真实 Desktop 与安装包 QA 串行。

## 8. 复盘

### 0.3.0

- GitHub Release `v0.3.0` 已发布，公开 `v0.2.0` → `0.3.0` 的 Web 与 Desktop 应用内更新通过。
- 从开工到安装包 QA 通过约 6 小时 12 分。主要延误来自安装包缺陷反复出现、完整矩阵串行重跑、冒烟调用已移除的宿主 API 和环境掉线。
- 发布后发现：没有 git 的电脑、插件页安装和旧安装包无法应用内更新。

### 0.3.1

- 候选阶段修了全渠道应用内更新，安装包改为安装版本归档并记录归档地址。更新验收脚本曾在工作台卸载时提前结束，现按 updater journal 判定。Desktop 不读 `NODE_OPTIONS`，模拟发现由 profile patch 装入。
- 公开 GitHub Release `v0.3.1` 已发布且为 Latest，不可变。源码提交 `13d958f64428c230e1bb32167cf69b8958fab4fa`，分发提交 `139ebea3bed459f00ef6bc65c39e714beeb4ff74`。公开 tag 归档与本地 `git archive` 字节不同，安装包必须用公开归档。
- 公开四条安装路径，以及有 git 且未继承 `GIT_CONFIG_*` 时的 Web、Desktop `0.3.0` → `0.3.1` 更新，均 PASS。没有 git 时，0.3.0 更新器失败并回滚。对话在「暂无可用模型」时为 `EXTERNAL_REQUIRED`。
- 公开安装包在 `werden-qa-01` 上预检、安装、真实工作台、卸载均 PASS。登录框用 Add API Key 再 Set up later。主窗口关闭只进托盘。
- Windows PowerShell 5.1 的 `Get-Process` 在进程不存在时退出码为 1。QA 脚本把空输出视为 Desktop 已退出。
- 云电脑 DNS 把 OBS 解析到 `198.18.0.0/15` 时，安装包上传在前几十 MB 后变慢。OBS 上传改由维护者在可直连 OBS 的网络完成；匿名读回 `latest.json` 为 `0.3.1` 之前，不把 OBS 标 PASS。npm 本轮跳过。

## 9. 回执与续跑

每步结束立刻写：

```powershell
node scripts/stable-release-receipt.mjs write --dir <receipts> --step gate --status PASS --commit <sha> --evidence <path>
node scripts/stable-release-receipt.mjs resume --dir <receipts>
```

回执不得含口令、token 或带 launch token 的登录 URL。
