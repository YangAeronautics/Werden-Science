# 下载验收记录

基线：ScanSci `0132972fe749aa497fdadba3c1ca76c7ab366916`，Python 3.12.7，Windows。对照清单见 [upstream-contract.json](upstream-contract.json)。代码覆盖率、功能覆盖、来源访问权和实网成功率是不同的指标。

| 场景 | 可复跑证据 | 已验证边界 |
| --- | --- | --- |
| 工具 → 下载 → 共享库 → 重新打开 | `node scripts/smoke-scansci-download.mjs`（先构建） | 独立临时数据根、已构建的 Cordis 组件、绑定课题的文献工具；PLOS DOI `10.1371/journal.pone.0000308`，91,408 B，SHA-256 `b52ca44dfd09d240543b80315f0cd43fe9ba7946f2b5650d5580213ed5d9186c`。不是 GUI 安装回执。 |
| 正文缓存后再补附件与引用 | 同一脚本对相同 paperId 二次调用 | 不重新下载正文，已重新打开 BibTeX、RIS、EndNote、Markdown、补充材料 ZIP 五个入库文件；`artifactReason` 为空。网络中断的尝试曾明确报告 `NETWORK_ERROR`/`ATTACHMENTS_UNAVAILABLE` 而不是成功。 |
| 批量与撤销注册 | 同一脚本 + [作业测试](tests/jobs.spec.ts) | 一条已有正文、一条不可用：一成一败；成功项文件不变。卸载后，新工具不再出现。离线验证任务隔离、取消、恢复、坏行和可重试失败。 |
| 输入清单与来源保护 | [输入测试](tests/intake.spec.ts)、[工作进程测试](tests/worker.spec.ts) | BibTeX、APA、DOI、TXT、TSV、CSV、XLSX；真实工作簿结构、歧义、越界与大小限制。 |
| arXiv、开放出版方、机构仓储 | [运行说明](python/README.md)、[Open Access 记录](python/open_access/PROVENANCE.md) | `arXiv:1706.03762` 正文与 Markdown；OpenAlex 到 JOSS 和机构仓储两个真实 DOI 的字节和摘要在记录中。公开机构仓储不等于付费校园订阅。 |
| 机构与中文入口 | [机构测试与限制](python/institutional/README.md)、[入库测试](tests/download.spec.ts) | 真实 Chromium + 本地测试站点跑通隔离授权交互、文件下载事件和二次确认；140 校目录仅为入口。真实校园账号、Elsevier 订阅凭据、Unpaywall 联系邮箱等均需单独验收：`EXTERNAL_REQUIRED`，没有将首页返回 200 或显示登录入口计作获得全文。 |

**预合并结果（2026-12-09，主干 `b05574b`）：** 新组件 5 个测试文件、44/44 通过；在相同的分离头预合并树构建后，真实工具全产物冒烟退出 0。全仓 `pnpm run gate` 前 5 道通过，第 6 道未通过：705/710，模型菜单两项断言、一个 Windows 文件符号链接权限、一个图表提取超时、一个图像裁切断言。在未加任何 ScanSci 改动的相同主干上，模型菜单两项与符号链接失败可单独复现。单独串行复跑图表提取和生产导入两组时，8 项中 7 项通过：图表提取不再超时；生产导入仍在 `production-import.spec.ts:254` 检查裁图文件存在性时失败。进一步对照生产发布逻辑：新裁图实际写在 `libraryDerived/<paperId>/parse/<parseId>/figures/`，失败断言检查的是旧布局；临时对照新路径后，裁图及 OCR 断言通过，但后续恢复凭据后的 `captionZh` 仍为 `undefined`。诊断改动已撤销，不把后一个失败隐藏在路径更正后。单项复跑不改变全仓结果。未改动这些测试或将其标为通过，未合入、未安装到运行中的 GUI。

工具内置于科研 bundle；Python 解释器及可选机构浏览器不随 npm 包分发。标准下载无需另行安装上游插件，缺环境或权限时应使用工具返回的状态，不应以本记录代替当前环境的检查。
