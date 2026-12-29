---
name: werden-stable-release
description: Run a Werden-Science Stable release from the current release line. Use for Stable only, not Next. Keeps real Web/Desktop/installer acceptance and does not publish unless the user explicitly asks.
---

# Werden-Science Stable 发布

给后续智能体用的 Stable 检查点技能。0.3.0 **尚未发布**。长证据见 [stable-release-process.md](../../../docs/operations/stable-release-process.md)。文档副本：[docs/agents/skills/werden-stable-release/SKILL.md](../../../docs/agents/skills/werden-stable-release/SKILL.md)。

## 何时使用

- 用户要求准备或执行 **Stable**（`X.Y.Z`），不是 Next。
- **从当前 Stable 发布线开工**，不要从落后的 `main` 复用冒烟或安装包脚本。当前 `main` 仍调用已移除的 `ctx.connection.authenticatedUrl`，也没有 `installer/`。
- Next 只测右上角更新提示。Stable 才测：Web CLI、Web 提示词、Desktop CLI、Desktop 提示词、Windows 安装包，以及 Web 与 Desktop 上从旧版做应用内更新。

产品技能在 `packages/core/skills/`，不是本技能。

## 不能削弱的验收

- Web 必须启动真实浏览器并操作 Web UI。
- Desktop 必须控制真实 Desktop 应用，结束时干净退出。
- 兼容从最新官方 DSH 向下扩展，且必须先有真实 Web 与 Desktop PASS。CLI / `--dump-config` / 脚本冒烟不算 UI PASS。
- `0.4.0-alpha.3` 留在范围外，直到有官方 Desktop 安装包并且无豁免 Web+Desktop 验收通过。豁免不是兼容路径。
- 安装包 QA 必须在干净标准账户完成，然后才上传 OBS。
- 公开文案必须先与用户打磨再发布。
- 用户无论从 npm 还是 GitHub 安装，Web 与 Desktop 都必须能一键更新。

状态只用：`PASS` / `FAIL` / `NOT_RUN` / `EXTERNAL_REQUIRED`。

## 开工

```powershell
$env:TZ = 'UTC'
# 把 Node 24 与 pnpm 放到 PATH
node scripts/gate-preflight.mjs
node scripts/stable-release-receipt.mjs resume --dir <receipts>
```

掉线后续跑：只补 `resume` 列出的未 PASS 步骤。不要重做已 PASS 的 gate、矩阵或 QA。

## 顺序

1. 环境预检：Node 24、pnpm 在 PATH、`TZ=UTC`。`scripts/gate-preflight.mjs` 失败立即停。
2. 版本 bump、更新器、完整 `pnpm run gate`。完整 gate 与 pack 串行。
3. pack/D 仅在 pack 输入变化时重打：
   `node scripts/release-pack-d.mjs --root <repo> --receipt <receipts>/pack-d.json --dsh <latest-official> --compile-baseline <baseline>`
   文档、技能或验收脚本提交不重打 pack/D，也不重跑已通过的宿主矩阵。运行时、版本、兼容常量、notices、lock 一变仍必须重打。
4. 脚本冒烟必须走 `webserver/entry-url`（H84），禁止已移除的 `ctx.connection.authenticatedUrl`。冒烟不能替代真实 Web 或 Desktop。
5. 真实 Web 与 Desktop 矩阵。候选运行时未变时复用已通过宿主回执。若只改了已验证范围文案，只重测关于/更新页（`--mode about`）。
   - Web：`node scripts/web-acceptance.mjs --url <login-url> --out-png <png> --out-json <json> --browser <browser> --playwright <playwright-core>`
   - Desktop：`node scripts/desktop-acceptance.mjs --endpoint http://127.0.0.1:<port> --out-json <json> --out-png <png>`
   - Desktop 结束：`node scripts/desktop-acceptance.mjs --clean-exit --user-data-dir <isolated-dir>`。只结束本轮隔离实例。回执不要写入带 token 的登录 URL。
6. 安装包源码必须与候选同一发布线。记录 exe SHA256 和源提交。
7. **最高优先级：构建后、QA 前跑 payload 预检。**
   `node scripts/installer-build.mjs ...`（全部路径参数化）
   `node scripts/installer-payload-preflight.mjs --payload <payload> --installer-root <installer-root> --exe <exe> --expected-sha256 <sha>`
   检查：`pnpm-cache`、未发布 `@werden-science/<name>.jsonl`、`--cache-dir`、reparse 清理、持久 tarball、卸载不传 `--offline`。预检失败不准进 QA。
8. QA：`node scripts/qa-preflight.mjs --exe <exe> --expected-sha256 <sha> --account <qa-account>`
   要求 Desktop 完全退出、干净标准账户、非管理员。安装后：
   `node scripts/qa-installer-receipt.mjs --receipt-dir <dir> --plugin-version <ver> --exe <exe>`
   必须看到持久 `file:` 路径仍存在、真实 Desktop 工作台。卸载后：
   `node scripts/qa-installer-receipt.mjs --kind uninstall --receipt-dir <dir>`
   开发账户不跑安装包。
9. Web、Desktop、安装包在不共享同一桌面会话、QA 账户或宿主端口时可并行。完整 gate 与 pack 保持串行。同一台 Windows 桌面上，真实 Desktop 与安装包 QA 仍串行。
10. 发布后复测公开旧版 → 新 Stable 的 Web 与 Desktop 应用内更新。发布前只能做检查更新。
11. 每步立刻写回执：`node scripts/stable-release-receipt.mjs write --dir <receipts> --step <id> --status PASS --evidence <path>`
12. 本轮结束后写复盘：失败、延误、下次优化。

保留现有发布线工具：pack/D 脚本、`scripts/host-web-auth.mjs`、脚本冒烟、安装包 payload/build/install/uninstall/Pester。不要保留或运行读取或写出 QA 口令的脚本。不要把 Temp/Public 脚本原样入库。

## 0.3.0 检查点（未发布）

- 候选 PR [#70](https://github.com/YangAeronautics/Werden-Science/pull/70) head `8dac7a7d`；安装包 PR [#71](https://github.com/YangAeronautics/Werden-Science/pull/71) head `5f01858a`。
- 已验证宿主：`0.3.0-rc.1`–`rc.5`、`0.4.0-alpha.1`、`0.4.0-alpha.2`、`0.4.0-rc.1`。
- 安装包 QA 在干净标准账户完成安装、真实 Desktop 工作台与卸载；OBS 未上传。
- npm forum / plugin-market 首次发布推迟。
- 公开文案仍是草稿。
- 发布后更新复测仍为 `NOT_RUN`。

本轮从开工到安装包 QA 日志 PASS 约 6 小时 12 分。若按本技能首轮并行，机器验收**估计**约 2–2.5 小时。这是根据本轮延误做的估计，不是实测。
