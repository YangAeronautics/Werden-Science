---
name: werden-stable-release
description: Run a Werden-Science Stable release in two parts. Part 1 is the formal GitHub release and public install verification, suitable for a scheduled Cursor agent. Part 2 writes a self-contained handoff prompt so the next agent can rebuild the Windows installer, upload OBS, and update the website, forum, and announcements. Use for Stable releases, weekly Stable runs, installer QA, OBS upload, or when asked to hand remaining release work to another agent. Not for Next.
---

# Werden-Science Stable 发布

按 Agent Skills 结构组织：本文件只保留流程。门禁、CLI、检查、共享代码和测试见 [references/scripts.md](references/scripts.md)。详细步骤按需打开对应 reference，不要一次读完全部附件。

仓库级技能入口：[.agents/skills/werden-stable-release/SKILL.md](../../../../.agents/skills/werden-stable-release/SKILL.md)。

## 何时使用

- 用户要求准备或执行 Stable（`X.Y.Z`），或定时任务要求跑 Stable 发版。每周日 18:00 Asia/Shanghai 的代码定义在 `.cursor/automations/terraform/main.tf`。
- 正式发版已完成，需要写交给下一个智能体的提示词。
- 不要用于 Next。Next 只测右上角更新提示。

产品技能在 `packages/core/skills/`，不是本技能。

## 目录

| 路径 | 用途 |
| --- | --- |
| [scripts/catalog.mjs](scripts/catalog.mjs) | 门禁、CLI、检查、共享代码、测试、安装包文件和 workflow 的源目录 |
| [scripts/run-stable-release.mjs](scripts/run-stable-release.mjs) | 列出并运行本技能收录的门禁、CLI、检查和测试 |
| [references/scripts.md](references/scripts.md) | 脚本、共享代码、安装包文件、workflow 目录 |
| [references/gates.md](references/gates.md) | 六道门禁和预检 |
| [references/formal-release.md](references/formal-release.md) | 正式发版逐步命令 |
| [references/handoff.md](references/handoff.md) | 如何设计交接提示词 |
| [references/pitfalls.md](references/pitfalls.md) | 0.3.1 踩过的坑 |
| [assets/handoff-prompt.template.md](assets/handoff-prompt.template.md) | 交接提示词模板 |

开工先跑：

```powershell
node .agents/skills/werden-stable-release/scripts/run-stable-release.mjs check-catalog
node .agents/skills/werden-stable-release/scripts/run-stable-release.mjs run gate-preflight
node .agents/skills/werden-stable-release/scripts/run-stable-release.mjs run receipt -- resume --dir <receipts>
```

## 分工

第一智能体做正式发版：候选、gate、pack/D、真实 Web / Desktop、四条安装路径、应用内更新、GitHub Release、公开发布后复测、仓库公开版本文档、交接提示词。

第二智能体做交接收尾：核对公开归档后重打安装包、按哈希决定是否重做 QA、OBS 上传与匿名读回、官网、论坛、公告静态链接。

云电脑上的 exe 不移交。第二智能体下载公开归档并核对已记录的字节数和 SHA-256，这是在取已经验过的打包输入，不重跑 Web、Desktop、四条安装路径和铃铛更新。打出新 exe 后，若字节数和 SHA-256 都等于上一轮 QA 已 PASS 的那份，就沿用那次 QA 并上传 OBS。哈希不同，新文件还没验收过，才在干净标准账户上重做 QA。OBS、官网、论坛、公告默认交接。第一智能体只有在用户明确授权、安装包就在上传机器上、并且 DNS 能解析到真实 OBS 地址时，才自己上传。

## 不能削弱的验收

- Web 必须启动真实浏览器并操作 Web UI。Desktop 必须控制真实 Desktop 应用。
- 兼容从最新官方 DSH 向下扩展，且必须先有真实 Web 与 Desktop PASS。CLI、`--dump-config`、脚本冒烟不算 UI PASS。
- `0.4.0-alpha.3` 留在范围外，直到有官方 Desktop 安装包并且无豁免双端验收通过。
- 上传 OBS 的那份 exe，必须已经在干净标准账户上 QA 通过。新打出的 exe 若与已 PASS 的 exe 字节数和 SHA-256 都相同，沿用那次 QA。开发账户不跑安装包。
- 公开文案先与用户打磨，除非用户明确授权自行完善。
- 每条安装路径都留下可应用内更新的来源。Web 与 Desktop 都要从上一个公开版本经铃铛一键更新。
- 合并 PR、打 tag、发布 Release、上传 OBS 都需要用户明确授权。
- npm 是否发布以用户本轮指令为准。

状态只用：`PASS` / `FAIL` / `NOT_RUN` / `EXTERNAL_REQUIRED`。

## 第一部分：正式发版

按 [references/formal-release.md](references/formal-release.md) 执行。摘要：

1. 预检、权限检查、回执续跑。缺发布权限标 `EXTERNAL_REQUIRED`，继续做不依赖它的步骤。
2. 升版本、写 CHANGELOG、完整 `gate`。
3. `release-pack-d`。文档、技能或验收脚本提交不重打 pack/D。
4. 脚本冒烟后，做真实 Web 与 Desktop 矩阵。
5. 四条安装路径，以及从上一个公开版本经铃铛做应用内更新。
6. 与用户打磨 GitHub Release 正文。合并候选后，在 `main` 上重打 pack/D。
7. 打 annotated tag、草稿 Release、上传附件、校验、非 Latest 发布、确认不可变、设为 Latest。安装包不是 Release 附件。
8. 用公开 tag 归档复测四条安装路径和双端更新，并记录归档字节数与 SHA-256。
9. 同步 README 与 publishing.md。OBS 未读回前，文档写明安装包通道仍是旧版本。
10. 写出交接提示词。不要把 OBS、官网、论坛、公告标成 PASS，除非本轮已按完成定义核对过。

## 第二部分：交接提示词

正式发版结束后，只要 QA、OBS、官网、论坛或公告还不是 PASS，就按 [references/handoff.md](references/handoff.md) 填写 [assets/handoff-prompt.template.md](assets/handoff-prompt.template.md)。提示词必须自洽，第二智能体看不到上一轮对话。填完交给用户转发。回执步骤名是 `handoff-prompt`。

## 并行与收尾

完整 gate 与 pack 串行。Web 与 Desktop 可在隔离环境并行。同一台 Windows 桌面上，真实 Desktop 与安装包 QA 串行。掉线后只补回执里未 PASS 的步骤。不要读写 QA 口令。结束后写复盘：失败、延误、下次优化。已知坑见 [references/pitfalls.md](references/pitfalls.md)。
