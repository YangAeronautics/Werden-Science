# 正式发版步骤

命令默认通过技能入口运行：

```powershell
node .agents/skills/werden-stable-release/scripts/run-stable-release.mjs run <id> -- <args>
```

掉线后续跑：`run receipt -- resume --dir <receipts>`。只补未 PASS 步骤。

## 1. 开工

1. `TZ=UTC`，Node 24 与 pnpm 在 PATH。
2. `run gate-preflight`。失败立即停。
3. `run receipt -- resume --dir <receipts>`。
4. 检查能否合并 PR、推送 tag、创建 GitHub Release、触发 `windows-installer-publish.yml`。缺任何一项，告诉用户并标 `EXTERNAL_REQUIRED`。
5. `run release-blockers`。有未关闭 P0 / release-blocker 则停。

## 2. 候选

```powershell
node .agents/skills/werden-stable-release/scripts/run-stable-release.mjs run release-version -- bump --version <ver> --write
node .agents/skills/werden-stable-release/scripts/run-stable-release.mjs run release-changelog -- generate --version <ver> --channel stable --from <上一版源码提交> --write
```

发布 tag 指向孤立分发提交，所以 `--from` 用上一版源码提交。提交后跑完整 `gate`。

## 3. pack/D

```powershell
node .agents/skills/werden-stable-release/scripts/run-stable-release.mjs run release-pack-d -- --root <repo> --receipt <receipts>/pack-d.json --dsh <latest-official> --compile-baseline <baseline> --vendor-dir <vendor>
```

复用上一轮 `--vendor-dir`。产物包括 `dist/release/<ver>/` 和预发布归档。文档、技能或验收脚本提交不重打 pack/D。

## 4. 冒烟与真机矩阵

脚本冒烟走 `webserver/entry-url`（H84），不能替代真实 Web 或 Desktop。

- Web：`node .agents/skills/werden-stable-release/scripts/run-stable-release.mjs run web-acceptance -- --url <login-url> --out-png <png> --out-json <json> --browser <browser> --playwright <playwright-core>`
- Desktop：`node .agents/skills/werden-stable-release/scripts/run-stable-release.mjs run desktop-acceptance -- --endpoint http://127.0.0.1:<port> --out-json <json> --out-png <png>`
- Desktop 结束：`node .agents/skills/werden-stable-release/scripts/run-stable-release.mjs run desktop-acceptance -- --clean-exit --user-data-dir <isolated-dir>`

候选运行时未变时复用已通过宿主回执。只改已验证范围文案时，只重测关于/更新页（`--mode about`）。回执不要写入带 token 的登录 URL。

兼容从最新官方 DSH 向下。只有真实 Web 与 Desktop 都 PASS 才扩大已验证范围。

## 5. 安装路径与应用内更新

```powershell
node .agents/skills/werden-stable-release/scripts/run-stable-release.mjs run install-instructions -- --version <ver> --dsh-range <range> --out-dir <dir>
```

四条路径都在隔离 `DSH_HOME` 上执行，并确认 profile 记录的是 GitHub 归档地址：

`https://github.com/YangAeronautics/Werden-Science/archive/refs/tags/v<ver>.tar.gz`

- Web 提示词交给独立编码智能体执行。
- Desktop 提示词在 Desktop 会话里经 `plugin_manager` 安装。没有模型密钥时可用本地模拟模型，并在回执注明。

应用内更新：在上一个公开版本打开铃铛，点新版本通知，再点「更新到 <ver>」。

```powershell
node .agents/skills/werden-stable-release/scripts/run-stable-release.mjs run update-acceptance -- (--url <login-url> --browser <browser> | --endpoint <cdp>) --playwright <dir> --dsh-home <home> --profile <web|desktop> --topic <topic> --version <ver> --out-dir <dir>
```

完成与否以 `<DSH_HOME>/werden-updater/journal.json` 为准。重启后用 `--mode verify`。上一版若仍用 `github:...#v<ver>` 更新，本机必须有 git，并清掉 `GIT_CONFIG_COUNT`、`GIT_CONFIG_KEY_*`、`GIT_CONFIG_VALUE_*`。

发布前可在隔离环境模拟新版本，做法见 `docs/operations/stable-release-process.md`。发布后必须用公开地址复测。

## 6. 发布说明与合并

GitHub Release 正文就是铃铛里的更新说明。先与用户打磨，除非用户授权自行完善。合并候选 PR 到 `main` 后，在合并后的 `main` 上重打 pack/D。

## 7. 发布

annotated tag `v<ver>` 指向 D → 草稿 Release → 上传全部 `.tgz`、`release-manifest.json`、`SHA256SUMS` → `node .agents/skills/werden-stable-release/scripts/run-stable-release.mjs run release-artifacts -- verify-release` → 以非 Latest 发布 → 确认不可变 → 设为 Latest。

安装包不是 Release 附件。`refs/tags/v*` 不能改、不能删。

## 8. 发布后复测

下载公开 tag 归档，记录字节数和 SHA-256。本地 `git archive` 与 GitHub 公开归档字节不同。用公开地址重跑四条安装路径和 Web、Desktop 应用内更新。

## 9. 文档与交接

同步 README 与 `docs/operations/publishing.md`。OBS 未读回成功时，文档写明安装包通道仍是旧版本。然后写交接提示词。

每步立刻写回执：

```powershell
node .agents/skills/werden-stable-release/scripts/run-stable-release.mjs run receipt -- write --dir <receipts> --step <id> --status PASS --evidence <path>
```
