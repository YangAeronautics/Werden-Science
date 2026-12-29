# Stable 发布流程（检查点）

> 配套技能：[werden-stable-release](../agents/skills/werden-stable-release/SKILL.md)。
> 本文记录 0.3.0 试跑后应保留的流程与证据。**0.3.0 尚未发布。** 不削弱 [acceptance-standards.md](../agents/acceptance-standards.md) 与 [release-runbook.md](release-runbook.md)。

## 1. Next 与 Stable

| 通道 | 测什么 |
| --- | --- |
| Next | 只测右上角更新提示 |
| Stable | Web CLI、Web 提示词、Desktop CLI、Desktop 提示词、Windows 安装包新装，以及 Web 与 Desktop 从旧版做应用内更新 |

开工必须对齐当前 Stable 发布线。落后的 `main` 不能当工具箱：它仍可能调用已移除的 `ctx.connection.authenticatedUrl`，也没有 `installer/`。

## 2. 不能削弱的验收

1. Web 启动真实浏览器并操作 Web UI。
2. Desktop 控制真实 Desktop 应用。
3. 兼容从最新官方 DSH 向下；只有真实 Web 与 Desktop 都 PASS 才扩大已验证范围。
4. `0.4.0-alpha.3` 在官方 Desktop 安装包出现且无豁免双端验收通过前保持排除。豁免不是兼容路径。
5. 安装包 QA 在干净标准账户完成，然后才上传 OBS。
6. 公开文案先与用户打磨。
7. npm 与 GitHub 安装的用户都必须能在 Web 与 Desktop 一键更新。

脚本冒烟（`--backend-only --scripted-model`）只证明后端科研路径。登录 URL 走 H84 `webserver/entry-url`。

## 3. 相对 0.3.0 试跑删掉的重复劳动

这些步骤本轮证明可以去掉，验收门仍在：

- 文档-only 提交后重打 pack/D、重跑已通过宿主矩阵。
- 已验证范围文案变化后重做整条科研路径；改为只重测关于/更新页。
- 候选运行时未变时重做已 PASS 宿主。
- QA 前不做 payload 预检，靠多轮安装发现缺 cache、错误 metadata 文件名、缺 `--cache-dir`、reparse 删 profile、卸载 `--offline`、`file:` 悬空。
- 脚本冒烟调用 `ctx.connection.authenticatedUrl`。
- 从落后 `main` 复用旧冒烟。
- 把 Temp/Public 一次性脚本和读口令启动器带进下一轮。

## 4. 工具

| 工具 | 作用 |
| --- | --- |
| `scripts/gate-preflight.mjs` | Node、`node_modules`、锁步，外加 pnpm PATH 与 `TZ=UTC` |
| `scripts/release-pack-d.mjs` | pack/D；docs-only 且回执仍有效则跳过重打 |
| `scripts/host-web-auth.mjs` | H84 登录 URL |
| `scripts/smoke-science-host.mjs` | 脚本冒烟，不替代真机 |
| `scripts/web-acceptance.mjs` | 真实浏览器验收；`--mode about` 只重测关于/更新 |
| `scripts/desktop-acceptance.mjs` | 真实 Desktop CDP 验收：首启 overlay、关于/更新、退出工作台；`--clean-exit` 只结束隔离实例 |
| `scripts/installer-build.mjs` | 参数化 seed → payload → makensis → SHA256 → payload 预检 |
| `scripts/installer-payload-preflight.mjs` | **QA 前最高优先级**：检查 payload 与安装/卸载参数 |
| `scripts/qa-preflight.mjs` | 标准账户、非管理员、Desktop 已退出、exe 哈希 |
| `scripts/qa-installer-receipt.mjs` | 收集安装/卸载回执：`offline_*`、`science_spec`、`science_file_exists`、`desktop_running`、profile |
| `scripts/stable-release-receipt.mjs` | 写回执；掉线后 `resume` |

安装包源码仍在 PR #71，直到合入发布线。构建时把 `--installer-root` 指到该线，不要把 Temp 构建脚本原样入库。

保留、不要改口径的现有工具：`release-preflight` / pack / D 脚本、安装包 `New-InstallerPayload.ps1`、`Seed-OfflinePnpmMetadata.mjs`、安装/卸载/Pester。

不得保留：任何读取或写出口令的脚本、`*.secret`、把 QA 口令写进仓库或技能正文。

## 5. 并行

完整 gate 与 pack 串行。Web 矩阵、Desktop 矩阵、安装包 QA 在不共享同一桌面会话、同一 QA 账户、同一宿主端口时可以并行。同一台 Windows 桌面上，真实 Desktop 与安装包 QA 仍串行。

## 6. 0.3.0 检查点（未发布）

核对时发布线 head `8dac7a7d`（PR #70），安装包线 head `5f01858a`（PR #71）。

| 项 | 状态 |
| --- | --- |
| 已验证宿主 `0.3.0-rc.1`–`rc.5`、`0.4.0-alpha.1`、`0.4.0-alpha.2`、`0.4.0-rc.1` | 候选验收记录为 PASS；候选未发布 |
| Windows 安装包 QA（干净标准账户安装、真实 Desktop 工作台、卸载） | 候选记录为 PASS；OBS 未上传 |
| `0.4.0-alpha.3` | 声明与已验证范围外 |
| npm forum / plugin-market 首次发布 | `EXTERNAL_REQUIRED`（推迟） |
| 公开文案 | 草稿，`NOT_RUN` |
| 公开 v0.2.0 → 0.3.0 一键更新 | 发布前 `NOT_RUN` |
| OBS / tag / Release / npm 真发 | `NOT_RUN` |
| T15 全程断网 | `NOT_RUN` |
| Web / Desktop 提示词安装 | `NOT_RUN` |

本轮从 00:41 开工到 06:53 安装包 QA 日志 PASS 约 **6 小时 12 分**。拖慢主因是安装包缺陷连打、完整矩阵串行重跑、冒烟走了已移除 API、环境掉线。按本技能做首轮并行时，机器验收**估计**约 2–2.5 小时。该数字是根据本轮延误做的估计，不是实测。

## 7. 回执与续跑

每步结束立刻写：

```powershell
node scripts/stable-release-receipt.mjs write --dir <receipts> --step gate --status PASS --commit <sha> --evidence <path>
node scripts/stable-release-receipt.mjs resume --dir <receipts>
```

回执不得含口令、token 或带 launch token 的登录 URL。
