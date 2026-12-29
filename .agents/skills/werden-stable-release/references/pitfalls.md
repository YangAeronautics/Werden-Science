# Stable 发版已知坑

- 本地 `git archive` 与 GitHub 公开 tag 归档字节不同。安装包必须用公开下载。
- 替换已有安装时用 `@werden-science/dsh-science@<归档地址>`。
- 上一版若仍用 `github:...#v<ver>` 更新，需要 git，且不能继承 `GIT_CONFIG_*`。
- Desktop 宿主不读 `NODE_OPTIONS`。
- 更新过程中工作台会卸载回宿主界面，完成与否看 updater journal。
- Desktop 登录框不要点 Close 或窗口 X。先点 Add API Key，再点 Set up later。
- 关主窗口只进托盘。完全退出用托盘菜单 Quit DeepSeek Harness。
- Windows PowerShell 5.1 在没有 DeepSeek Harness 进程时 `Get-Process` 退出码为 1。空输出表示已退出。
- 全黑截图不算视觉 PASS。
- 开发账户不跑安装包。QA 只在干净标准账户。
- NSIS 会把编译时间写进 exe。同一份 payload 重打后，exe 哈希通常会变，这不代表安装内容变了，也不因此要求重做 QA。沿用上一轮 QA 的条件改为：公开归档字节数/SHA-256、官方 Desktop pin、payload 预检与 payload-manifest.json 的 SHA-256 都与上一轮 QA 记录一致（用户 2026-12-30 最新规则）。
- payload 和输出放到短 ASCII 路径，避免 NSIS 超过 MAX_PATH。
- 云电脑 DNS 若把 OBS 解析到 `198.18.0.0/15`，持续上传会在前几十 MB 后变慢。停止并交接。
- 不要复用过期密封 PUT 或上一台机器的上传私钥。
- 匿名访问 OBS 对象返回 403 表示对象还不存在。
- 已发布 Release 不可变，不能事后补挂安装包。
- 真实外部模型不可用时，对话标 `EXTERNAL_REQUIRED`。
- 完整 gate 需要 Python 在 PATH 上。

## 0.3.1 OBS 读回与验收记录（2026-12-30）

- **重打**：第二智能体在本机按公开 `v0.3.1.tar.gz`（90,509,548 B，SHA-256 `b70795837d633dfc4885969545e70788bd71b606fbac541c7bddd73e1adafdea`）重打 0.3.1 安装包（PR #72 分支，payload 预检 PASS）：
  - 第 1 次：`WerdenScience-Setup-0.3.1.exe`，403,419,467 B，SHA-256 `0d4b8a2b6b017c95bc873e399c73e035e279410bc87a3e0e7c0af6720304e501`。
  - 相同输入第 2 次：403,419,469 B，SHA-256 `fc1ed36fdae25f53999a68a931d1541e74d469ad87cd8ecebd8c5ea1c164e33b`（确认 NSIS 结果非字节级可复现）。
  - 与上一轮 `werden-qa-01` 已验收的旧 exe（403,419,480 B，SHA-256 `5f041aec8f56b74982e73ea6c5ba49e37a5c04d2199a537466ff3552f9a68b06`）哈希不同；按用户 2026-12-30 最新规则，哈希不同不构成重做 QA 的理由，沿用上轮 QA 看输入与 `payload-manifest.json` 是否一致。
  - 本次重打的 `payload-manifest.json`：3,637 B，SHA-256 `cc203e56a57ceee8638c729dc4f479dbe6c5cd3f5eb8a1fafb0c8b3a57a1c796`（两次独立构建一致）；公开归档、官方 Desktop pin、payload 预检三项也都通过。
  - **基准缺口**：上一轮 0.3.1 QA 的 `payload-manifest.json` SHA-256 / 回执（含 `payloadSha256` 字段）没有记录在仓库、PR #72、提交历史或本机 deliverables 中（只有交接单与文档记载上轮 `werden-qa-01` QA PASS 及旧 exe 哈希），因此无法在本地证明「与上轮 QA 记录一致」；不编造基准，待上轮执行方/QA 记录补齐。
- **用户决定**：用户在 2026-12-30 明确指示「直接使用这个安装包」；OBS 已使用第 1 次重打产物（`0d4b8a2b…`）发布并读回。未对这份新哈希在干净标准账户重做安装/卸载 QA（`NOT_RUN`）；流程默认仍要求沿用上轮 QA 或重做 QA，本次属用户直接指示，不应写成 QA 对新 exe PASS。
- **OBS 上传（`windows-installer-publish.yml`，`main` = `153442d3ae842c2cebf49a59d271a34e94e47e9b`）**：
  - stage-upload：run `52561124586` 首次失败于 OIDC→STS（`STS5.2008`，4s 网络超时）；重试 run `52561338108` success，新 RSA 密钥对只留本机。
  - 本机 PUT：403,419,467 B，HTTP 200，约 71 秒。
  - publish dry-run：run `52561758224` success；正式 publish：run `52562028985` success（`publishedAt=2026-12-29T16:19:30.001Z`）。
- **公网匿名读回（2026-12-30 00:21:39–00:22:06 Asia/Shanghai / 2026-12-29T16:21:39Z–16:22:06Z）**：
  - `https://werden-download.obs.cn-east-3.myhuaweicloud.com/werden-science/installer/latest.json`：`version=0.3.1`、`pluginVersion=0.3.1`、`bytes=403419467`、`sha256=0d4b8a2b…e501`、`dshVersion=0.3.0-rc.5`、`signature=unsigned`。
  - `latest/WerdenScience-Setup.exe` 与 `versions/0.3.1/WerdenScience-Setup-0.3.1.exe` 匿名下载均 403,419,467 B，SHA-256 与 `latest.json` 一致。
  - `plugins/0.3.1/plugin-bundle.json`：`@werden-science/dsh-science` 0.3.1；同目录 `werden-science-bundle-0.3.1.tgz` 下载 90,509,548 B，SHA-256 `b7079583…fdea`。
  - `versions/0.3.1/installer-manifest.json` 可访问（HTTP 200），`source="v0.3.1 public archive installer rebuilt for OBS"`、`signature=unsigned`。
- **仓库收尾**：文档 PR #83（README、中文 README、docs/README.md、publishing.md 写入读回事实与 QA 豁免说明）已 squash 合入 `main`（`4041788dcf1055e33ddf528b0c8d6130ac0153ec`）；PR #72 本身待用户确认后合并。官网、论坛、应用内公告未发布。
