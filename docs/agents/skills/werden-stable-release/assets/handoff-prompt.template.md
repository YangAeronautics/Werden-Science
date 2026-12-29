# Stable 发版交接提示词模板

第一智能体在正式发版结束后填写本模板，把尖括号和“本轮填写”全部换成实测值，再把完整正文交给用户，转给第二智能体。不要留下未替换的占位符。不要写入 QA 口令、私钥、密封 PUT、token 或带 launch token 的登录 URL。

```text
你接手 Werden-Science Stable <ver> 的收尾。上一轮已经完成正式发版中可自动执行的部分。安装包如果还在上一台云电脑上，不要传输那份 exe。你必须在自己的 Windows 机器上核对公开归档后重新打包。新 exe 的字节数和 SHA-256 若都等于上一轮 QA 已 PASS 的那份，沿用那次 QA 并上传 OBS。哈希不同，才在干净标准账户上重新 QA。随后同步官网、论坛和应用内公告静态链接。核对公开归档只确认打包输入，不要重跑已经 PASS 的 Web、Desktop、四条安装路径和铃铛更新。

仓库：https://github.com/YangAeronautics/Werden-Science
当前 main：<main-sha>
时区按 Asia/Shanghai 报告。状态只用 PASS / FAIL / NOT_RUN / EXTERNAL_REQUIRED。不要把未执行项写成 PASS。

## 已经完成，不要重做

- GitHub Release <tag> 状态：<draft/published>，Stable / Latest / 不可变：<是或否>
- Release：https://github.com/YangAeronautics/Werden-Science/releases/tag/<tag>
- 发布时间（上海时间）：<published-at>
- tag 指向分发提交：<D>
- 源码提交：<S>
- 公开安装源：https://github.com/YangAeronautics/Werden-Science/archive/refs/tags/<tag>.tar.gz
- 该公开归档本轮核对值：<archive-bytes> 字节，SHA-256 <archive-sha256>
- 本地 git archive 与 GitHub 公开归档字节不同。安装包必须使用公开下载。
- 公开包数量：<package-count>。npm：<已发布或本轮跳过>
- 声明范围：<dsh-declared-range>
- 已验证宿主（Windows x64）：<verified-hosts>。编译基线：<compile-baseline>。排除：<excluded-hosts>
- 公开发布后复测：Web CLI <status>；Web 提示词 <status>；Desktop CLI <status>；Desktop 提示词 <status>
- 从上一公开版 <previous-ver> 到 <ver> 的 Web 应用内更新：<status>；Desktop：<status>
- 上一版更新是否仍需要 git：<是或否>。本版新安装是否需要 git：<是或否>
- 第一智能体是否打过安装包：<是或否>。若打过，已 QA 的 exe 哈希 <old-exe-sha256>，大小 <old-exe-bytes>。不要传输那份 exe。你打出的新 exe 若字节数和 SHA-256 都与这两项相同，沿用上一轮 QA。
- 第一智能体安装包 QA：<status>。只有新 exe 哈希不同，或上一轮 QA 不是 PASS，才重新 QA。
- 仓库文档是否已改到 <ver>：<是或否>。OBS 句子当前写法：<obs-docs-sentence>
- 真实外部模型对话：<status>
- 不要改已发布的 tag、Release 正文或 Release 附件。
- 不要合并技能 PR <skill-pr>，直到 OBS 匿名读回成功并把结果写进 skill。

## 当前未完成

1. 在你自己的 Windows 机器上核对公开归档并重打 <ver> 安装包。新 exe 哈希与已 PASS 的那份不同时，才在干净标准账户 <qa-account> 上重新 QA。
2. 把已被 QA 覆盖的安装包上传到华为云 OBS，并匿名读回。哈希与已 PASS 的 exe 相同时，沿用上一轮 QA。
3. OBS 成功后，更新仓库文档里的 OBS 句子，把读回事实写入 Stable 发版 skill。技能 PR 是否合并，等用户明确说。
4. 更新官网、论坛公告、应用内公告静态链接。公开文案先给用户看，用户确认后再发布。

截至 <checked-at> 上海时间：
- OBS latest.json：version=<obs-version>，pluginVersion=<obs-plugin-version>，file=<obs-file>
- versions/<ver> 的 exe 匿名访问：<status-or-http>
- plugins/<ver>/plugin-bundle.json 匿名访问：<status-or-http>
- 官网首页：<site-home-status>
- 官网下载页：<site-download-status>
- 官网进展页 / FAQ / 版本页：<site-other-status>
- 论坛官方公告：<forum-status>
- 应用内 announcements.json 静态链接：<announcements-status>

## 必须遵守

- 开工先读 AGENTS.md、docs/operations/publishing.md、docs/operations/stable-release-process.md，以及 .agents/skills/werden-stable-release/SKILL.md。需要门禁、CLI、检查或测试时，打开该技能的 references/scripts.md，并用 scripts/run-stable-release.mjs 运行。
- 构建脚本所在分支：<installer-script-branch>。若 scripts/installer-build.mjs 还不在 main，检出该分支取脚本。OBS workflow 仍从 main 触发。
- 不要用与本版 payload 不符的旧构建流程。本轮特别禁止：<forbidden-build-paths>
- 开发账户禁止运行安装包。需要重做 QA 时，只在干净标准账户 <qa-account> 上进行。用户若明确允许改用另一个没装过科研智能体、也不是管理员的标准账户，按用户说的账户做。不要打印、保存或提交 QA 口令。
- 上传 OBS 必须在能直连华为云 OBS 的网络上进行。如果 DNS 把 werden-download.obs.cn-east-3.myhuaweicloud.com 解析到 198.18.0.0/15，持续上传会在前几十 MB 后停住，换网络再传。
- 不要复用过期的密封 PUT，也不要复用上一台机器上的上传私钥。每次重新生成 RSA 密钥对。
- windows-installer-publish.yml 只能从 main 触发，环境是 windows-installer。
- Web 验收要开真实浏览器操作页面。Desktop 验收要控制真实 Desktop。CLI、dump-config、只打开页面都不算 PASS。
- Desktop 登录框不要点 Close 或窗口 X。先点 Add API Key，再点 Set up later。关主窗口只会收到托盘，完全退出用托盘菜单 Quit DeepSeek Harness。
- Windows PowerShell 5.1 在没有 DeepSeek Harness 进程时，Get-Process 退出码为 1。stdout 和 stderr 都为空时，视为 Desktop 已退出。
- 官网、论坛、公告的最终公开文案先发给用户确认。用户确认前不要上线。
- OBS 读回成功前，不要把官网安装包写成 <ver>，也不要把下载按钮改到新安装包。

## 任务 1：重新打包安装包

在 Windows x64 上工作。payload 和输出放到短 ASCII 路径，例如 C:\wi\r-<ver>。

1. 下载并核对这些输入：
   - 公开插件归档：https://github.com/YangAeronautics/Werden-Science/archive/refs/tags/<tag>.tar.gz
     期望 SHA-256：<archive-sha256>
     期望大小：<archive-bytes>
   - Release 审计材料，只用于校验，不作为安装源：
     https://github.com/YangAeronautics/Werden-Science/releases/download/<tag>/release-manifest.json
     https://github.com/YangAeronautics/Werden-Science/releases/download/<tag>/SHA256SUMS
     以及该 Release 的全部 .tgz
   - 官方 Desktop 安装包，版本必须是 <dsh-version>：
     <dsh-installer-url>
     期望大小 <dsh-installer-bytes>
     期望 SHA-512 Base64：<dsh-installer-sha512>
     签名主体 CN：<dsh-signer-cn>
   - NSIS <nsis-version> 便携包，只解压不安装：
     SHA-256 <nsis-zip-sha256>
2. 用公开归档核对 release-manifest：
   node scripts/plugin-bundle-archive.mjs inspect --archive <公开归档> --release-manifest <release-manifest.json>
3. 构建：

node scripts/installer-build.mjs --installer-root <仓库根> --repo-root <仓库根> --release-dir <Release附件目录> --plugin-bundle <公开归档> --payload-dir C:\wi\r-<ver>\payload --out-dir C:\wi\r-<ver>\installer --dsh-installer <官方Desktop安装包> --dsh-license <DSH LICENSE> --nsis-license <NSIS COPYING> --makensis <makensis.exe> --version <ver>

4. 构建脚本会自动跑 payload 预检。预检失败就停，不要进入 QA 或 OBS。
5. 记录新 exe 的路径、字节数、SHA-256。
6. 把新 exe 的字节数和 SHA-256 与上一轮 QA 已 PASS 的 <old-exe-bytes>、<old-exe-sha256> 比对。两项都相同，跳过任务 2，直接做任务 3，OBS 用这组相同的值。任一不同，或上一轮 QA 不是 PASS，新文件还没验收过，进入任务 2。NSIS 会把编译时间写进 exe，同一份内容重打后哈希通常会变。

## 任务 2：仅在新 exe 未被已有 QA 覆盖时，在干净标准账户上重新 QA

哈希与已 PASS 的 exe 相同时，整段跳过，回执写明沿用上一轮 QA。

1. 以 <qa-account> 运行：
   node scripts/qa-preflight.mjs --exe <新exe> --expected-sha256 <新sha256> --account <qa-account>
   预检要确认该账户是标准用户、不是管理员，并且 Desktop 已完全退出。
2. 在该账户静默安装。安装日志在 %LOCALAPPDATA%\WerdenScience\Installer\logs\。
3. 安装回执：
   node scripts/qa-installer-receipt.mjs --receipt-dir <dir> --plugin-version <ver> --exe <新exe> --expected-sha256 <新sha256>
   回执必须证明：profile 记录的是公开归档地址，版本是 <ver>，使用默认 pnpm store，没有离线 store，没有旧备份，没有 payload 残留。
4. 打开真实 Desktop，进入科研工作台，打开关于与更新，确认版本 <ver>、安装来源是公开归档、当前已是最新。全黑截图不算视觉 PASS。没有真实模型时，对话标 EXTERNAL_REQUIRED。
5. 用托盘菜单完全退出，再卸载：
   node scripts/qa-installer-receipt.mjs --kind uninstall --receipt-dir <dir>
6. 任一步失败就停，不要上传 OBS。

## 任务 3：上传 OBS

新 exe 已被 QA 覆盖后，在能直连 OBS 的机器上操作。覆盖方式是：新 exe 哈希与已 PASS 的那份相同，或任务 2 重做 QA 已 PASS。exe 用任务 1 新打出来的文件。

1. 在上传机器生成新的 RSA 密钥对。把公钥 PEM 做 base64。私钥留在这台机器，不要发到聊天或仓库。
2. 打开 https://github.com/YangAeronautics/Werden-Science/actions/workflows/windows-installer-publish.yml
   分支选 main。
   action=stage-upload
   version=<ver>
   upload_pubkey_b64=<新公钥的 base64>
3. 下载产物 sealed-installer-put-<ver>。密封大约 55 分钟内有效。
4. 在上传机器执行：
   node scripts/obs-presign.mjs open --sealed sealed-put.json --private-key <私钥.pem> --file <新exe> --curl-config put.cfg
   curl.exe -K put.cfg
5. 再跑同一 workflow，action=publish。先保持 dry_run=true。通过后取消勾选再跑一次。参数：
   version=<ver>
   sha256=<新exe的SHA-256>
   bytes=<新exe的字节数>
   dsh_version=<dsh-version>
   plugin_version=<ver>
   source=<tag> public archive installer rebuilt for OBS
6. publish 会写入安装包，并同时写入插件镜像。不要手工另传一份来路不明的插件包。
7. 匿名读回，全部满足才算 OBS PASS：
   - latest.json 的 version 是 <ver>，pluginVersion 是 <ver>，sha256 和 bytes 等于新 exe
   - https://werden-download.obs.cn-east-3.myhuaweicloud.com/werden-science/installer/versions/<ver>/WerdenScience-Setup-<ver>.exe 可下载，哈希一致
   - https://werden-download.obs.cn-east-3.myhuaweicloud.com/werden-science/installer/latest/WerdenScience-Setup.exe 可下载，哈希一致
   - https://werden-download.obs.cn-east-3.myhuaweicloud.com/werden-science/installer/plugins/<ver>/plugin-bundle.json 可访问，版本是 <ver>
   - 同目录 werden-science-bundle-<ver>.tgz 可下载

## 任务 4：OBS 成功后的仓库收尾

1. 从最新 main 开文档分支，把 README、中文 README、docs/operations/publishing.md 里仍写旧 OBS 版本的句子改成读回事实：版本、exe 哈希、字节数、latest URL、plugin-bundle URL。不要改已发布 tag。
2. 在技能分支上写入 <ver> OBS 读回结果。若 main 已前进，先把该分支更新到最新 main。
3. 文档检查通过后，把结果交给用户。用户没有明确说合并前，不要合并技能 PR。
4. 不要把 npm、真实外部模型写成已完成，除非本轮确实完成并核对过。

## 任务 5：官网

先起草，给用户确认，再改线上页面。

需要改的页面：
- https://research.werdenai.com/
- https://research.werdenai.com/download/
- https://research.werdenai.com/progress/
- https://research.werdenai.com/faq/
- 新建 https://research.werdenai.com/versions/<tag>
- 保留上一版 https://research.werdenai.com/versions/<previous-tag> 作为历史页

对外统一使用这些事实：
- 当前版本 <tag>，Stable，<release-date>
- 安装源 https://github.com/YangAeronautics/Werden-Science/archive/refs/tags/<tag>.tar.gz
- Web：dsh plugin --profile web add https://github.com/YangAeronautics/Werden-Science/archive/refs/tags/<tag>.tar.gz
- Desktop 插件页粘贴同一地址；命令行先完全退出 Desktop，再执行 Desktop 自带 dsh
- 完整提示词以 GitHub Release 正文为准
- 声明范围、已验证宿主、公开包数量、npm 状态、分发提交、源码提交，都用上文数字
- 已知限制保留本轮仍未验证的项：<known-limits>

OBS 成功后，下载页安装包卡片改为正式 <ver>，按钮指向：
https://werden-download.obs.cn-east-3.myhuaweicloud.com/werden-science/installer/latest/WerdenScience-Setup.exe
并写明文件名、大小、SHA-256。删掉任何“测试版安装包”或“安装插件会失败”的旧说明。

改完后逐页打开核对：版本号、安装命令、下载链接、兼容范围、Release 链接都指向 <tag>。

## 任务 6：论坛公告

发到官方公告版块。先把正文给用户确认。

标题可用：
<forum-title>

正文至少包括：
- 这是 Stable 版本，以及本版用户能感知的变化
- Release 链接、发布日期、分发提交、源码提交
- 公开归档安装源，以及 Web / Desktop 命令
- 已装上一版的用户如何用右上角铃铛更新；若这次更新仍需要 git，必须写明
- 兼容范围、npm 状态、真实外部模型是否已测
- OBS 未完成前，不要写官网安装包已是 <ver>
- 请用户反馈时附插件版本、DSH 精确版本、Web 或 Desktop、系统和复现步骤；不要粘贴密钥或科研数据

发布后把新帖置顶，上一版公告取消置顶但保留。记录帖子 URL、discussionId、发布时间。

## 任务 7：应用内公告

已发布的 <ver> 安装包不会改。铃铛里的版本通知会在运行时读取 GitHub Release。

main 上的 packages/core/bridge/assets/announcements.json 静态链接若仍指向旧版本或“暂无官方公告”，这些改动留给下一版，不要回写已发布的 <ver>。你可以先开 PR 更新 main：
- 下载链接标题和摘要改成 <tag>
- 论坛摘要在新帖发布后改成已有官方公告
- 如需在铃铛出现公告条目，再追加 announcement-<discussionId>
- 跑 packages/core/bridge/tests/announcements.spec.ts
用户确认后再合并。

## 交付

结束时给出一份清单，每项标明 PASS / FAIL / NOT_RUN / EXTERNAL_REQUIRED，并附：
- 新安装包路径、字节数、SHA-256，以及是否与已 PASS 的 exe 相同
- QA 回执路径；哈希相同时写明沿用上一轮 QA
- OBS 读回的 latest.json、exe 哈希、plugin-bundle.json
- 文档 PR 和技能 PR 的状态
- 官网各页核对结果
- 论坛帖 URL
- 公告 JSON 是否已改、是否已随下一版安排
- 仍未完成的事项

不要声称完整发版已经结束，除非 OBS 读回、官网、论坛都已按上面的完成定义核对过。
```
