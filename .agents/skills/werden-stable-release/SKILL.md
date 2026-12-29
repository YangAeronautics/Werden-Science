---
name: werden-stable-release
description: Run a Werden-Science Stable release end to end. Use for Stable only, not Next. Covers the candidate, real Web and Desktop acceptance, GitHub Release, Windows installer and OBS upload. Does not merge or publish unless the user explicitly asks.
---

# Werden-Science Stable 发布

给后续智能体用的 Stable 发布技能。细节、工具表和历次复盘见 [stable-release-process.md](../../../docs/operations/stable-release-process.md)。文档副本：[docs/agents/skills/werden-stable-release/SKILL.md](../../../docs/agents/skills/werden-stable-release/SKILL.md)。

## 何时使用

- 用户要求准备或执行 **Stable**（`X.Y.Z`），不是 Next。
- 从最新 `origin/main` 开工。待发布的修复合入 `main` 后，再在其上准备候选。
- Next 只测右上角更新提示。Stable 要测 Web CLI、Web 提示词、Desktop CLI、Desktop 提示词、Windows 安装包，以及 Web 与 Desktop 上从旧版做应用内更新。

产品技能在 `packages/core/skills/`，不是本技能。

## 不能削弱的验收

- Web 必须启动真实浏览器并操作 Web UI。
- Desktop 必须控制真实 Desktop 应用，结束时干净退出。
- 兼容从最新官方 DSH 向下扩展，且必须先有真实 Web 与 Desktop PASS。CLI / `--dump-config` / 脚本冒烟不算 UI PASS。
- `0.4.0-alpha.3` 留在范围外，直到有官方 Desktop 安装包并且无豁免 Web+Desktop 验收通过。豁免不是兼容路径。
- 安装包 QA 必须在干净标准账户完成，然后才上传 OBS。
- 公开文案必须先与用户打磨再发布，除非用户明确授权自行完善。
- 每条安装路径都必须留下可应用内更新的来源。Web 与 Desktop 都要从上一个公开版本经铃铛一键更新。
- 合并 PR、打 tag、发布 Release、上传 OBS 都需要用户明确授权。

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

## 顺序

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
   上一个公开版本若仍用 `github:...#v<ver>` 更新，本机必须有 git，且启动宿主前清掉 `GIT_CONFIG_COUNT`、`GIT_CONFIG_KEY_*`、`GIT_CONFIG_VALUE_*`。0.3.1 起的新安装不需要 git；从 0.3.0 更新仍需要。
8. 发布说明：GitHub Release 正文就是铃铛里的更新说明，用户可读、写清更新方法和安装命令。
9. 合并候选 PR 到 `main`。在合并后的 `main` 上重打 pack/D，使分发提交记录的源码提交在 `main` 上。
10. 发布：annotated tag `v<ver>` 指向 D → 草稿 Release → 上传全部附件 → `release-artifacts.mjs verify-release` → 发布（非 Latest）→ 确认不可变 → 设为 Latest。
11. 发布后复测：用公开地址重跑四条安装路径和 Web、Desktop 应用内更新。
12. 安装包：下载公开的 `https://github.com/YangAeronautics/Werden-Science/archive/refs/tags/v<ver>.tar.gz` 作为 `--plugin-bundle`，字节必须与公开归档一致。
    `node scripts/installer-build.mjs --installer-root <repo> --repo-root <repo> --release-dir <dir> --plugin-bundle <tgz> --payload-dir <dir> --out-dir <dir> --dsh-installer <exe> --dsh-license <file> --nsis-license <file> --makensis <exe> --version <ver>`
    构建后自动跑 `scripts/installer-payload-preflight.mjs`。预检失败不准进 QA。
13. QA：`node scripts/qa-preflight.mjs --exe <exe> --expected-sha256 <sha> --account <qa-account>`
    在干净标准账户安装后：`node scripts/qa-installer-receipt.mjs --receipt-dir <dir> --plugin-version <ver> --exe <exe> --expected-sha256 <sha>`
    回执要求 profile 记录 GitHub 归档地址、使用默认 pnpm store、没有 payload 残留。然后打开真实 Desktop 工作台，退出并卸载：`node scripts/qa-installer-receipt.mjs --kind uninstall --receipt-dir <dir>`。开发账户不跑安装包。
    Windows PowerShell 5.1 在没有匹配进程时 `Get-Process` 退出码为 1。stdout 与 stderr 都为空时，这表示 Desktop 已退出。登录框先点 Add API Key，再点 Set up later；不要点 Close 或窗口 X。关掉主窗口只是收到托盘，完全退出用托盘菜单 Quit DeepSeek Harness。全黑截图不算视觉 PASS。真实外部模型不可用时，对话标 `EXTERNAL_REQUIRED`。
14. OBS：在 `main` 上触发 `windows-installer-publish.yml`。先 `stage-upload`，本地解开密封的 PUT 并上传 exe；再 `publish`，先 dry run 后正式写入。`dry_run` 默认勾选，正式写入必须取消勾选再跑一次。该流程同时写入插件包镜像 `plugins/<ver>/`。最后匿名读回 `latest.json` 和 `plugin-bundle.json`。匿名 HEAD 返回 403 表示对象还不存在。本机 DNS 若把 OBS 解析到 `198.18.0.0/15`，持续上传会在前几十 MB 后变慢，改到能解析到真实 OBS 地址的网络再传。
15. 同步 README 与 `docs/operations/publishing.md` 中的公开版本。
16. 每步立刻写回执：`node scripts/stable-release-receipt.mjs write --dir <receipts> --step <id> --status PASS --evidence <path>`。结束后写复盘：失败、延误、下次优化。

## 并行

完整 gate 与 pack 串行。Web 与 Desktop 在隔离 `DSH_HOME` 和不同端口上可并行。同一台 Windows 桌面上，真实 Desktop 与安装包 QA 串行。

不要保留或运行读取或写出 QA 口令的脚本。不要把 Temp/Public 脚本原样入库。
