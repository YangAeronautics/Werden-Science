---
name: werden-stable-release
description: Run a Werden-Science Stable release in two parts. Part 1 is the formal GitHub release and public install verification, suitable for a scheduled Cursor agent. Part 2 designs a self-contained handoff prompt for the next agent to rebuild the Windows installer, upload OBS, and update the website, forum, and announcements. Use for Stable only, not Next. Does not merge or publish unless the user explicitly asks.
---

# Werden-Science Stable 发布

给后续智能体用的 Stable 发布技能。本技能分两部分：

1. **正式发版**：候选、真实 Web / Desktop 验收、GitHub Release、公开发布后复测。适合在 Cursor 里定时自动跑。
2. **交接提示词**：把不好自动化的收尾交给下一个智能体。包括按公开归档重打安装包、QA、上传 OBS，以及官网、论坛、公告。

细节、工具表、历次复盘见 [stable-release-process.md](../../../docs/operations/stable-release-process.md)。交接模板见 [handoff-prompt.template.md](handoff-prompt.template.md)。文档副本：[docs/agents/skills/werden-stable-release/SKILL.md](../../../docs/agents/skills/werden-stable-release/SKILL.md)。

## 何时使用

- 用户要求准备或执行 **Stable**（`X.Y.Z`），不是 Next。
- 定时任务要求跑 Stable 发版。
- 正式发版已完成，需要生成交给下一个智能体的提示词。
- 从最新 `origin/main` 开工。待发布的修复合入 `main` 后，再在其上准备候选。
- Next 只测右上角更新提示。Stable 要测 Web CLI、Web 提示词、Desktop CLI、Desktop 提示词、Windows 安装包，以及 Web 与 Desktop 上从旧版做应用内更新。

产品技能在 `packages/core/skills/`，不是本技能。

## 分工

| 角色 | 负责 | 不负责 |
| --- | --- | --- |
| 第一智能体（定时正式发版） | 候选、gate、pack/D、真实 Web / Desktop、四条安装路径、应用内更新、GitHub Release、公开发布后复测、仓库公开版本文档、写出交接提示词 | 不把云电脑上的 exe 当作可移交产物；不在假 IP 网络上反复上传 OBS；不直接改官网、论坛、公告，除非用户明确要求本轮由它完成 |
| 第二智能体（交接收尾） | 按公开归档重打安装包、干净标准账户 QA、OBS 上传与匿名读回、官网、论坛、公告静态链接、OBS 读回后的文档句子 | 不改已发布 tag / Release；不发 npm，除非用户本轮明确要求；不把未验证项写成 PASS |

第一智能体若环境允许，可以在本机打安装包并做 QA，作为构建配方证据。那份 exe 的哈希只作参考。第二智能体必须重新下载公开归档、重打、重做 QA，再用新 exe 的字节数和 SHA-256 上传。

OBS、官网、论坛、公告默认进入交接。第一智能体只有在用户明确授权、网络能解析到真实 OBS 地址、并且安装包就在上传机器上时，才自己上传 OBS。上传在前几十 MB 后变慢，或 DNS 落到 `198.18.0.0/15`，立即停止并写入交接提示词。

## 不能削弱的验收

- Web 必须启动真实浏览器并操作 Web UI。
- Desktop 必须控制真实 Desktop 应用，结束时干净退出。
- 兼容从最新官方 DSH 向下扩展，且必须先有真实 Web 与 Desktop PASS。CLI / `--dump-config` / 脚本冒烟不算 UI PASS。
- `0.4.0-alpha.3` 留在范围外，直到有官方 Desktop 安装包并且无豁免 Web+Desktop 验收通过。豁免不是兼容路径。
- 安装包 QA 必须在干净标准账户完成，然后才上传 OBS。开发账户不跑安装包。
- 公开文案必须先与用户打磨再发布，除非用户明确授权自行完善。GitHub Release 正文属于正式发版；官网、论坛、公告正文属于交接，第二智能体先起草再给用户确认。
- 每条安装路径都必须留下可应用内更新的来源。Web 与 Desktop 都要从上一个公开版本经铃铛一键更新。
- 合并 PR、打 tag、发布 Release、上传 OBS 都需要用户明确授权。
- npm 是否发布以用户本轮指令为准。用户说跳过就跳过，并在交接提示词里写明。

状态只用：`PASS` / `FAIL` / `NOT_RUN` / `EXTERNAL_REQUIRED`。

## 开工

```powershell
$env:TZ = 'UTC'
# 把 Node 24 与 pnpm 放到 PATH
node scripts/gate-preflight.mjs
node scripts/stable-release-receipt.mjs resume --dir <receipts>
```

掉线后续跑：只补 `resume` 列出的未 PASS 步骤。不要重做已 PASS 的 gate、矩阵或 QA。

**先确认发布权限。** 开工时就检查能否合并 PR、推送 tag、创建 GitHub Release、触发 `windows-installer-publish.yml`。缺任何一项，立即告诉用户并标 `EXTERNAL_REQUIRED`，同时继续做不依赖它的步骤。

## 第一部分：正式发版

1. 环境预检：Node 24、pnpm 在 PATH、`TZ=UTC`。`scripts/gate-preflight.mjs` 失败立即停。
2. 候选：`node scripts/release-version.mjs bump --version <ver> --write`，`node scripts/release-changelog.mjs generate --version <ver> --channel stable --from <上一版源码提交> --write`。发布 tag 指向孤立的分发提交，所以 `--from` 用上一版的源码提交。提交后跑完整 `pnpm run gate`。
3. pack/D：
   `node scripts/release-pack-d.mjs --root <repo> --receipt <receipts>/pack-d.json --dsh <latest-official> --compile-baseline <baseline> --vendor-dir <vendor>`
   复用上一轮的 `--vendor-dir` 可省去重新下载。产物包括 `dist/release/<ver>/` 和预发布用的 `werden-science-bundle-<ver>.tgz`。文档、技能或验收脚本提交不重打 pack/D。
4. 脚本冒烟走 `webserver/entry-url`（H84）。冒烟不能替代真实 Web 或 Desktop。
5. 真实 Web 与 Desktop 矩阵。候选运行时未变时复用已通过宿主回执。若只改了已验证范围文案，只重测关于/更新页（`--mode about`）。
   - Web：`node scripts/web-acceptance.mjs --url <login-url> --out-png <png> --out-json <json> --browser <browser> --playwright <playwright-core>`
   - Desktop：`node scripts/desktop-acceptance.mjs --endpoint http://127.0.0.1:<port> --out-json <json> --out-png <png>`
   - Desktop 结束：`node scripts/desktop-acceptance.mjs --clean-exit --user-data-dir <isolated-dir>`。只结束本轮隔离实例。回执不要写入带 token 的登录 URL。
6. 安装路径：`node scripts/install-instructions.mjs --version <ver> --dsh-range <range> --out-dir <dir>` 生成命令和提示词。四条路径都在隔离的 `DSH_HOME` 上执行，并确认 profile 记录的是 GitHub 归档地址。
   - Web 提示词交给一个独立的编码智能体执行。
   - Desktop 提示词在 Desktop 会话里执行，经 `plugin_manager` 的 `list_bundles` 和 `install_bundle` 安装。没有模型密钥时可用本地模拟模型驱动这两个调用，并在回执里注明。
7. 应用内更新：在上一个公开版本上打开铃铛、点击新版本通知、点击「更新到 <ver>」。
   `node scripts/update-acceptance.mjs (--url <login-url> --browser <browser> | --endpoint <cdp>) --playwright <dir> --dsh-home <home> --profile <web|desktop> --topic <topic> --version <ver> --out-dir <dir>`
   更新过程中工作台会卸载回宿主界面，完成与否以 `<DSH_HOME>/werden-updater/journal.json` 为准。重启宿主后用 `--mode verify` 确认版本。发布前可在隔离环境模拟新版本，做法见流程文档。
   上一个公开版本若仍用 `github:...#v<ver>` 更新，本机必须有 git，且启动宿主前清掉 `GIT_CONFIG_COUNT`、`GIT_CONFIG_KEY_*`、`GIT_CONFIG_VALUE_*`。
8. 发布说明：GitHub Release 正文就是铃铛里的更新说明，用户可读、写清更新方法和安装命令。先与用户打磨，除非用户授权自行完善。
9. 合并候选 PR 到 `main`。在合并后的 `main` 上重打 pack/D，使分发提交记录的源码提交在 `main` 上。
10. 发布：annotated tag `v<ver>` 指向 D → 草稿 Release → 上传全部附件 → `release-artifacts.mjs verify-release` → 发布（非 Latest）→ 确认不可变 → 设为 Latest。安装包不是 Release 附件。`refs/tags/v*` 不能改、不能删。
11. 发布后复测：下载公开的 `https://github.com/YangAeronautics/Werden-Science/archive/refs/tags/v<ver>.tar.gz`，记录字节数和 SHA-256。本地 `git archive` 与 GitHub 公开归档字节不同，后续安装包必须用公开归档。用公开地址重跑四条安装路径和 Web、Desktop 应用内更新。
12. 同步 README 与 `docs/operations/publishing.md` 中的公开版本。OBS 尚未读回成功时，文档必须写明安装包通道仍是旧版本。
13. 若本机具备 Windows、NSIS 和干净 QA 账户，可打安装包并 QA，作为配方证据。命令见第二部分。QA 通过也不把该 exe 交给下一台机器。
14. 每步立刻写回执：`node scripts/stable-release-receipt.mjs write --dir <receipts> --step <id> --status PASS --evidence <path>`。
15. 正式发版能完成的步骤结束后，进入第二部分，写出交接提示词。不要把 OBS、官网、论坛、公告标成 PASS，除非本轮已经按完成定义核对过。

## 第二部分：如何设计交接提示词

正式发版结束后，第一智能体必须交出一份**可直接粘贴**的提示词。第二智能体没有上一轮对话，提示词必须自洽。

### 何时交接

每次 Stable 正式发版结束后都要写交接提示词，只要下面任一项还不是 PASS：

- Windows 安装包在干净标准账户上的 QA
- OBS `latest.json` 匿名读回为本版本
- 官网下载页、首页、进展页、FAQ、版本页
- 论坛官方公告
- 应用内公告静态链接（随下一版发布，不回写已发布包）

用户只要提示词、不要第二智能体立刻开工时，只交付提示词。

### 设计规则

1. 用本轮实测数字填空。版本、提交、归档哈希、Release URL、已验证宿主、OBS 当前 `latest.json`、官网和论坛现状都写成具体值。不要把 `<ver>` 留给第二智能体自己猜。
2. 固定分成这些段：任务、已完成且不要重做、当前未完成、必须遵守、重打安装包、QA、OBS、仓库收尾、官网、论坛、公告、交付清单。
3. 安装包默认要求第二智能体在自己的 Windows 机器上按公开归档重打。写明公开归档 URL、本轮测得的字节数和 SHA-256。不要要求传输上一台云电脑上的 exe。
4. 若第一智能体打过安装包，旧哈希只能标成参考。写明重打后必须重新 QA，OBS 使用新 exe 的字节数和 SHA-256。
5. 写明构建脚本所在分支。`scripts/installer-build.mjs` 若还不在 `main`，让第二智能体检出含该脚本的分支；`windows-installer-publish.yml` 仍从 `main` 触发。
6. 不要用会打出另一类安装包的旧流程。若某条 CI 仍默认旧 tag，或仍制作与本版不符的 payload，提示词里写明不要用它当发布构建。
7. 不写 QA 口令、私钥、密封 PUT、token、带 launch token 的登录 URL、本机绝对密钥路径。
8. OBS 读回成功前，官网安装包卡片不得写成新版本，下载按钮不得改到新安装包。
9. 官网、论坛、公告正文先给用户确认。用户确认前不要上线。
10. 已发布版本的 `announcements.json` 不回写。铃铛里的版本通知在运行时读 GitHub Release。静态下载/论坛链接随下一版更新。
11. 技能 PR 在 OBS 读回事实写入之前不合并。
12. 完成定义必须可核对：匿名读回 URL、页面上应出现的版本和安装命令、论坛帖 URL、状态标签。
13. 写明停止条件：归档哈希不符、payload 预检失败、QA 失败、OBS 网络落到假 IP、公开文案未经确认。
14. 模板里的每一项都要填。本轮没有的项写 `NOT_RUN` 或 `EXTERNAL_REQUIRED`，不要删段落后让第二智能体以为已经做完。

按 [handoff-prompt.template.md](handoff-prompt.template.md) 填写。填完后把完整提示词交给用户，由用户转给下一个智能体。回执步骤名是 `handoff-prompt`。

### 第二智能体的安装包与 OBS（写入提示词的操作摘要）

第二智能体按提示词执行，不靠第一智能体的本地路径。

1. 下载公开归档并核对本轮哈希。
2. 用含 `scripts/installer-build.mjs` 的树构建：

```text
node scripts/installer-build.mjs --installer-root <repo> --repo-root <repo> --release-dir <dir> --plugin-bundle <公开归档> --payload-dir <短ASCII路径> --out-dir <短ASCII路径> --dsh-installer <exe> --dsh-license <file> --nsis-license <file> --makensis <exe> --version <ver>
```

payload 和输出放到短 ASCII 路径，例如 `C:\wi\...`。构建后自动跑 payload 预检。预检失败不准进 QA。

3. QA：`node scripts/qa-preflight.mjs --exe <exe> --expected-sha256 <sha> --account <qa-account>`
   安装后：`node scripts/qa-installer-receipt.mjs --receipt-dir <dir> --plugin-version <ver> --exe <exe> --expected-sha256 <sha>`
   回执要求 profile 记录 GitHub 归档地址、使用默认 pnpm store、没有 payload 残留。然后打开真实 Desktop 工作台，退出并卸载：`node scripts/qa-installer-receipt.mjs --kind uninstall --receipt-dir <dir>`。
   Windows PowerShell 5.1 在没有匹配进程时 `Get-Process` 退出码为 1。stdout 与 stderr 都为空时，这表示 Desktop 已退出。登录框先点 Add API Key，再点 Set up later；不要点 Close 或窗口 X。关掉主窗口只是收到托盘，完全退出用托盘菜单 Quit DeepSeek Harness。全黑截图不算视觉 PASS。真实外部模型不可用时，对话标 `EXTERNAL_REQUIRED`。
4. OBS：在能直连 OBS 的网络、从 `main` 触发 `windows-installer-publish.yml`。本地生成新的 RSA 密钥对。先 `stage-upload`，再 `node scripts/obs-presign.mjs open --sealed sealed-put.json --private-key <key.pem> --file <exe> --curl-config put.cfg`，然后 `curl.exe -K put.cfg`。再 `publish`，先 `dry_run=true` 后正式写入。`dry_run` 默认勾选，正式写入必须取消勾选再跑一次。该流程同时写入插件包镜像 `plugins/<ver>/`。最后匿名读回 `latest.json` 和 `plugin-bundle.json`。匿名访问返回 403 表示对象还不存在。不要复用过期密封 PUT，不要复用上一台机器的上传私钥。
5. OBS 读回成功后，再改官网安装包卡片，并更新文档里“OBS 仍是旧版本”的句子。然后把读回事实写入本技能复盘。

## 并行

完整 gate 与 pack 串行。Web 与 Desktop 在隔离 `DSH_HOME` 和不同端口上可并行。同一台 Windows 桌面上，真实 Desktop 与安装包 QA 串行。第一智能体写交接提示词时，第二智能体尚未开工。

不要保留或运行读取或写出 QA 口令的脚本。不要把 Temp/Public 脚本原样入库。正式发版结束后写复盘：失败、延误、下次优化。
