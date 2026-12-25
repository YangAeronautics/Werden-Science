<p align="center">
  <a href="https://github.com/YangAeronautics/Werden-Science"><picture><source media="(prefers-color-scheme: dark)" srcset="../../docs/assets/brand/lockup/werden-science-lockup-dark-theme.png" /><img src="../../docs/assets/brand/lockup/werden-science-lockup-light-theme.png" alt="Werden Science" width="400" /></picture></a>
</p>

<p align="center">
  <strong>装进 DeepSeek Harness 的开源多智能体科研实验室。</strong><br />
  在可视化画布上只和一位总控对话，驱动 14 个内置科研与盲审角色完成文献、数学、GPU 实验、制图与写作，数据存于本地单一目录——结论直连原文，缺工具时如实降级。
</p>

<p align="center">
  <a href="#核心能力"><img src="https://img.shields.io/badge/%E2%9C%A6%20AI%20Research%20Lab-6e40c9?style=flat" alt="AI Research Lab" /></a>
  <a href="#兼容性"><img src="https://img.shields.io/badge/DSH-0.3.0--rc.1--rc.5-7c5cff?style=flat" alt="已在 DeepSeek Harness 0.3.0-rc.1 至 0.3.0-rc.5（Windows x64）验证" /></a>
  <a href="../../LICENSE"><img src="https://img.shields.io/badge/License-MIT-1f6feb?style=flat" alt="License: MIT" /></a>
  <a href="#wechat"><img src="https://img.shields.io/badge/%E5%BE%AE%E4%BF%A1%E7%BE%A4-%E6%89%AB%E7%A0%81%E5%8A%A0%E5%85%A5-2da44e?style=flat&amp;logo=wechat&amp;logoColor=white" alt="扫码加入 Werden Science 微信交流群" /></a>
</p>

<p align="center">
  <a href="../../README.md">English</a> &nbsp;·&nbsp; <strong>简体中文</strong>
</p>

<!-- Hero：最终选择 15B（Aureate Cobalt · Cobalt Engraving），来源见 ../../docs/assets/readme/hero/README.md -->
<p align="center"><a href="../../docs/assets/readme/hero.png"><img src="../../docs/assets/readme/hero.png" alt="Werden Science Hero：官方蓝渐变轨道笔尖 Logo 与 Werden Science 字标，深墨蓝底上的钴蓝雕刻轨道线，以及标语 Your open-source multi-agent research lab inside DeepSeek Harness." width="920" /></a></p>

<p align="center"><sub><a href="#在-deepseek-harness-中安装">安装与源码</a> · <a href="#兼容性">兼容性</a> · <a href="../README.md">架构文档</a> · <a href="../../packages/core/bridge/assets/onboarding/G01.gif">观看画布动图演示 ↗</a> · DSH <code>0.3.0-rc.1–rc.5</code> · Windows x64 已验证（Web 与 Desktop）· npm 尚未发布</sub></p>

## 核心能力

### 01 · Super Agent — 一位总控，多位助手分工协作

把问题交给 **小准 · 课题总控**。例如，想知道一种新方法是否值得做，小准可以让文献助手查先例，同时让构想助手提出对照实验，再交给独立评委挑出薄弱环节。你在时间轴上能看到谁在做什么、谁已经回传，以及哪一步需要你确认。

<p align="center">
  <a href="../assets/readme/features/f2-light.gif"><picture>
    <source media="(prefers-color-scheme: dark)" srcset="../assets/readme/features/f2-dark.gif" />
    <img src="../assets/readme/features/f2-light.gif" alt="总控并行派发文献检索和构想评审，时间轴展示各分身的回传与待确认事项" width="100%" />
  </picture></a>
</p>

<details>
<summary>查看专家团队配置与协作演示</summary>

每位分身在独立的 DeepSeek Harness 会话中工作。打开团队配置，就能查看和调整它的系统指令、技能与工具权限。

<p align="center">
  <a href="../assets/readme/features/f1-light.png"><picture>
    <source media="(prefers-color-scheme: dark)" srcset="../assets/readme/features/f1-dark.png" />
    <img src="../assets/readme/features/f1-light.png" alt="文献情报分身的系统指令、已启用技能和工具配置" width="100%" />
  </picture></a>
</p>

[时间轴回放](../../packages/core/bridge/assets/onboarding/G02.gif) · [并行派发](../../packages/core/bridge/assets/onboarding/G03.gif) · [委派给 Claude Code 和 Codex](../../packages/core/bridge/assets/onboarding/G04.gif) · [团队配置](../../packages/core/bridge/assets/onboarding/G05.gif)

[智能体编排](../architecture/product-and-agent-architecture.md) · [外部智能体接入](../architecture/agent-ecosystem-hierarchy-and-external-runtimes.md) · [编排参考：DSH Super Agent](https://github.com/deepseek-ai/dsh-superagent-prototype)

</details>

### 02 · 科研画布 — 沿着一张图，找回当时的判断

一个问题可以拆成几条研究路线。沿着画布上的连线，你可以查看每条路线参考了哪些文献、做过哪些实验、产出了哪些图表。助手提出的新方向先以草稿出现，你可以采纳、修改或退回。

<p align="center">
  <a href="../assets/readme/features/f3-light.gif"><picture>
    <source media="(prefers-color-scheme: dark)" srcset="../assets/readme/features/f3-dark.gif" />
    <img src="../assets/readme/features/f3-light.gif" alt="在画布上沿问题分支查看关联的研究成果" width="100%" />
  </picture></a>
</p>

[查看草稿如何变成画布节点](../../packages/core/bridge/assets/onboarding/G01.gif) · [画布与版本管理](../architecture/object-topic-canvas-architecture.md)

### 03 · 科研流程 — 从一个问题到一篇有据可查的手稿

查文献时留下出处，评审构想时写清什么结果会推翻假设。实验结束后，用结果表绘图，再把图表和证据带进手稿。如果结果不支持原来的判断，可以回到对应的假设，重新设计对照实验。

<p align="center">
  <a href="../assets/readme/features/f4-light.png"><picture>
    <source media="(prefers-color-scheme: dark)" srcset="../assets/readme/features/f4-dark.png" />
    <img src="../assets/readme/features/f4-light.png" alt="从拆解问题、查文献、评审构想到做实验、制图与成稿，实验结果也能引导研究者回头修订方案" width="100%" />
  </picture></a>
</p>

<details>
<summary>查看构想盲审、数学核验、实验、绘图与写作演示</summary>

[构想盲审](../../packages/core/bridge/assets/onboarding/G11.gif) · [Lean 4 核验](../../packages/core/bridge/assets/onboarding/G12.gif) · [本机与远程实验](../../packages/core/bridge/assets/onboarding/G13.gif) · [科研绘图](../../packages/core/bridge/assets/onboarding/G14.gif) · [手稿核查](../../packages/core/bridge/assets/onboarding/G15.gif)

- **独立核验**：提出构想和评审构想的助手使用不同会话。数学证明只有在本地 Lean 4 构建通过且没有 `sorry` 占位时，才标为形式化验证通过。
- **实验与交付**：先确定数据划分和评价指标，再在本机或远程 GPU 上运行。代码或数据变化后，检查受影响的图表与手稿数字。

[构想](../../packages/ideation/core/README.md) · [数学](../../packages/math/core/README.md) · [实验](../architecture/experiment-runner-and-asset-registry.md) · [绘图](../../packages/experiment/figure-studio/README.md) · [写作](../../packages/manuscript/core/README.md)

</details>

### 04 · 领域知识与素材库 — 读过的每篇论文，越攒越有用

记得一张消融实验表，却想不起论文标题？用自己的话描述它。配置好 **DigUp** 并建立本地索引后，就能从不同课题的材料中找回相关图表和段落，有页码的结果可以回到原文核对。

<p align="center">
  <a href="../assets/readme/features/f6-light.gif"><picture>
    <source media="(prefers-color-scheme: dark)" srcset="../assets/readme/features/f6-dark.gif" />
    <img src="../assets/readme/features/f6-light.gif" alt="DigUp 实机检索：从输入问题到查看匹配的原文段落、论文插图与实验结果" width="100%" />
  </picture></a>
</p>

<details>
<summary>查看论文如何进入图库、实验库和写作语料库</summary>

你可以导入已有 PDF，或通过 **ScanSci** 在授权范围内获取全文。**MinerU** 解析正文、公式、图表和版面，助手再按研究主题整理证据。只拿到摘要的文献会明确标注，不当作已核对全文。

<p align="center">
  <a href="../assets/readme/features/f5-light.png"><picture>
    <source media="(prefers-color-scheme: dark)" srcset="../assets/readme/features/f5-dark.png" />
    <img src="../assets/readme/features/f5-light.png" alt="论文解析流程：提取正文、插图和表格，分类整理，并保留原文位置" width="100%" />
  </picture></a>
</p>

[文献调研](../../packages/core/bridge/assets/onboarding/G06.gif) · [授权取文](../../packages/core/bridge/assets/onboarding/G07.gif) · [引文脉络](../../packages/core/bridge/assets/onboarding/G08.gif) · [本地检索](../../packages/core/bridge/assets/onboarding/G09.gif)

[精读插图](../../packages/core/bridge/assets/onboarding/G10a.gif) · [对比实验](../../packages/core/bridge/assets/onboarding/G10b.gif) · [查找图型参考](../../packages/core/bridge/assets/onboarding/G10c.gif) · [按章节找语料](../../packages/core/bridge/assets/onboarding/G10d.gif)

[文献工具](../../packages/literature/core/README.md) · [素材库设计](../architecture/material-library-v3-spec.md) · 上游项目：[ScanSci](https://github.com/Rimagination/scansci-pdf) · [MinerU](https://github.com/opendatalab/MinerU) · [DigUp](https://github.com/ARahim3/DigUp)

</details>

### 05 · 开源生态 — 组装你所在学科的科研助手

你可以为助手指定**角色与权限、研究方法、专业工具、协作分工**。例如，让数学助手调用 Lean 4 检查证明，或让实验助手按课题组的规范核对数据和指标。科研工具只在科研会话中启用，不影响日常 DSH 对话。

<p align="center">
  <a href="../assets/readme/features/f7-light.png"><picture>
    <source media="(prefers-color-scheme: dark)" srcset="../assets/readme/features/f7-dark.png" />
    <img src="../assets/readme/features/f7-light.png" alt="专业助手的四项配置：角色与权限、学科方法、专业工具和协作分工" width="100%" />
  </picture></a>
</p>

<details>
<summary>查看开源共建规划与 DSH 接入演示</summary>

**规划预览**：下图展示未来的插件安装与助手分享流程。社区智能体市场尚未上线，当前试用方式见[安装说明](#在-deepseek-harness-中安装)。

<p align="center">
  <a href="../assets/readme/features/f8-light.png"><picture>
    <source media="(prefers-color-scheme: dark)" srcset="../assets/readme/features/f8-dark.png" />
    <img src="../assets/readme/features/f8-light.png" alt="生态规划示意：安装、组装和分享科研助手；社区智能体市场尚未上线" width="100%" />
  </picture></a>
</p>

[切入与退出工作台](../../packages/core/bridge/assets/onboarding/G17.gif) · [社区规划](../../packages/core/bridge/assets/onboarding/G16.gif) · [参与共建](../../CONTRIBUTING.md) · [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness)

</details>

---

## 设计原则

- **证据先行：** 每条学术结论与数据都可回溯至 PDF 原文或保存的运行脚本，实测反例直报不迎合。
- **诚实降级：** 缺少全文、版面解析器、形式化核验工具或远程算力时如实提示，绝不伪装验证通过。
- **干净可逆：** 不改写 DSH 本体，卸载后 100% 恢复原样，不干扰你的日常聊天。
- **研究者掌舵：** 研究方向、最终选题拍板、目标刊会、可能改动科学原意的润色对照与 Rebuttal 定调始终由你决定。

## 内置科研团队

内置 **14 个科研智能体角色（Preset）**，按 **1 位总控 → 8 位领域专长分身 → 4 位独立审查与探索角色**（外加 1 位开题整理助手）分工协作，所有科研工具与方法手册均严格限定在科研工作台内，不进入日常对话：

- **总控（1 位）：** 小准 · 课题总控
- **领域专长分身（8 位）：** 文献情报分身 · 科研构想分身 · 数学研究分身 · 实验设计分身 · 科研图表分身 · 论文写作分身 · 专利交底分身 · 学术演示分身
- **独立审查与探索（4 位）：** 数学证明探索者 · 数学独立审稿人 · 构想盲审评委 · 证据链与投稿审计官
- **开题与外部生态：** 课题整理助手 · 外部智能体（Claude Code、Codex）· 可选引擎（MinerU 版面解析器、DigUp 本地语义检索、Lean 4、Linux SSH GPU + `tmux`、Tavotto 矢量编辑器、LaTeX）

**随包还附带：** [精确有理数计算器](../../packages/global/calc/README.md)（也可单独用于原生 DSH）、[导入续接 Claude Code / Codex 会话](../../packages/core/resume-session/README.md)、[本地资料只读开题整理](../../packages/core/topic-sources/README.md) 与 [本地科研轨迹洞察](../../packages/global/insights/README.md)。

---

## 在 DeepSeek Harness 中安装

> **发布状态（2026-12-26）：** `@werden-science/*` 尚未发布到 npm。当前公开分发修订仍是 **v0.1.0-r5**（包内版本 `0.1.0`，分发提交 `def56ed3a5586e0cc363acd0f506e41ed30524ae`，源码提交 `f9500e48c7f570dc15eee1ee7dc19e5a500895d0`，tag / Release `v0.1.0-r5`），已在 Windows x64 上对 `@deepseek-ai/dsh@0.3.0-rc.1`–`0.3.0-rc.4` 验证。**下一未发布候选**（包内版本仍为 `0.1.0`）声明 `engines.dsh: ">=0.3.0-rc.1 <0.4.0-0"`；其 rc.5 双端验收证据基线为源码 `4bcda948dc3e39dd9ada8bfdd18b5dfbad546a7a` / 临时分发 `b7a2b8cb3be8c07cab931f43ae0712bd22be0d32`，单源已验证范围已更新为 `0.3.0-rc.1`–`0.3.0-rc.5`；公告栏分支已并入，最终 `D3_final` 复验仍待完成，尚未发布。旧 `v0.1.0-r4`（rc.2–rc.4）与 `v0.1.0-r3`（rc.4）仍可访问且不追溯改范围。`0.3.0` 正式版属声明范围内未验证（显示不阻断警告）；真实外部模型、npm/post-npm 安装、原地升级、`0.4.0-alpha.1`、0.2 线、低于 rc.1 的 `0.3.0-alpha.*`、TUI/headless 与其他操作系统/架构均未验证或支持。

**前置环境：** [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) `0.3.0-rc.1`–`0.3.0-rc.5`（下一候选的已验证宿主范围；当前公开 r5 仍只验证到 rc.4）的 Windows x64、Node.js `^24.22.3 || >=26.13.1`、以及 `pnpm >= 10.0.0`（DSH `0.3.0-rc.4` 自带 pnpm 11.x；编译基线仍为 `0.3.0-rc.4`）。

> **DSH 版本前提：** DSH 会在加载插件前按插件声明的 `engines.dsh` 范围做准入。若当前 DSH 低于所安装插件版本声明的最低兼容版本，DSH 会直接禁用该插件，插件界面（包括应用内更新器）也无法给出升级提示。因此完整安装包/发布包必须保证携带或要求的 DSH 版本满足声明范围；安装要求更高 DSH 的插件版本前，请先通过 DSH 官方渠道升级 DSH。插件已在运行时，应用内更新器（**设置 → 关于与更新**）会在安装前把目标版本的 `engines.dsh` 与当前 DSH 比较，要求更高 DSH 时拒绝安装并展示当前 DSH 版本、要求版本与升级方法。详见 [docs/operations/plugin-updater.md](../../docs/operations/plugin-updater.md)。

**1. 隔离贡献者 smoke（目标 `0.3.0-rc.4`）：** `smoke:science-host` 运行在临时隔离安装的 `@deepseek-ai/dsh@0.3.0-rc.4` 上（需 Node.js `^24.22.3 || >=26.13.1`、`pnpm >= 10` 与本机 Chromium/Edge 预览界面；若加 `--backend-only --scripted-model` 则**无需 LLM API Key**，且**完全不改动你的日常 DSH 配置**；完整环境变量与命令见 [docs/agents/science-host-smoke.md](../agents/science-host-smoke.md)）。下一候选已在 `0.3.0-rc.1`–`0.3.0-rc.5`（Windows x64）的真实 Web 与 Desktop 宿主用离线脚本模型 fixture 验收通过（Web 使用官方 `github:` 固定提交安装，Desktop 使用官方 Windows x64 安装包矩阵；含已验证范围更新前 rc.5 的非阻断未验证提示）；当前公开 r5 仍只验证 rc.1–rc.4；真实外部模型未验证。这是贡献者 smoke，不是公开安装渠道：

```bash
git clone https://github.com/YangAeronautics/Werden-Science.git && cd Werden-Science
pnpm install && pnpm run build && pnpm run smoke:science-host
```

**2. 本地链接到临时 DSH Profile** — 使用你实际运行的 profile 名，或新建一个临时 profile 名（贡献者路径，非公开安装渠道）：

```bash
dsh plugin --profile <scratch-profile> add ./packages/bundle/science
```

<details>
<summary>当前发布安装（单仓发布分支）与计划中的 npm 安装</summary>

当前公开的 **v0.1.0-r5**（包内版本 `0.1.0`）由本仓专用发布分支分发为预构建、自包含的 DSH bundle，分发提交为 `def56ed3a5586e0cc363acd0f506e41ed30524ae`（tag / Release `v0.1.0-r5`）。下一候选（包版本 `0.1.0`；rc.5 双端证据基线 `4bcda948…` / 临时 `b7a2b8cb…`，公告栏分支已并入）已有 rc.1–rc.5 双端证据并更新已验证范围，但 **`D3_final` 复验与发布尚待完成**，当前不是公开安装源。上一修订 `v0.1.0-r4` 仍可访问，仅声明 `0.3.0-rc.2`–`0.3.0-rc.4`，不自动升级；`v0.1.0-r3` 仍可访问，仅声明 `0.3.0-rc.4`，不自动升级；旧 `v0.1.0` / `v0.1.0-r2` 不再在本仓提供。仓库根目录是 24 包 monorepo，**不能**直接作为 DSH 插件安装：

```bash
dsh plugin --profile <实际-profile> add github:YangAeronautics/Werden-Science#def56ed3a5586e0cc363acd0f506e41ed30524ae
```

DSH Desktop 请在 **插件** 页或通过宿主 `plugin_manager` 安装同一固定提交。Release 附件或单个入口 tarball 不是单文件离线安装包。

待 24 个包发布到 npm 后，入口包 **`@werden-science/dsh-science@<version>`** 会自动拉取其余 23 个配套包：

```bash
dsh plugin --profile <实际-profile> add @werden-science/dsh-science@<version>
```

在发布完成前，请勿假设 npm 上已有 `@werden-science/dsh-science`；详见 [docs/operations/publishing.md](../operations/publishing.md)。

</details>

### 首次上手 4 步流程

1. **干净进入：** 点击 DSH 左下角 **科研工作台** 入口（随时可从右上角无残留返回原生 DSH）。
2. **选定本地目录与默认项：** 选定一个本地文件夹存放全部课题与论文，确认对话模型、PDF 解析方式（**MinerU** 版面解析器或本地纯文本）以及检索方式（关键词或 **DigUp**）。
3. **开启首个课题：** 可以空白开题，或让课题整理助手只读扫描已有的论文目录或旧会话，自动带出处起草初始问题。
4. **画布掌舵推进：** 直接与 **小准 · 课题总控** 对话，在画布一键采纳或修改 AI 待确认草稿卡片，在右侧审阅版本化正式成果。

---

## 兼容性

| 项目 | 已验证基线 |
| --- | --- |
| 插件套件 | `@werden-science/dsh-science`（`0.1.0`，24 子包 · 14 角色 · 110 工具 · 34 方法手册） |
| 编译/构建基线 | **`@deepseek-ai/dsh@0.3.0-rc.4`** — 全部 24 个包使用这一单一基线构建与打包 |
| 支持宿主 | **`@deepseek-ai/dsh@0.3.0-rc.1`–`0.3.0-rc.5` 的 Windows x64** — 下一候选（S3/D3，包版本 `0.1.0`）已验证范围；五版均已在真实 Web 与 Desktop 宿主用离线脚本模型 fixture 验收通过；当前公开 **v0.1.0-r5** 仍只验证 rc.1–rc.4 |
| 上一修订 | **`v0.1.0-r4`** 仍可访问，仅声明 `0.3.0-rc.2`–`0.3.0-rc.4`，不自动升级；**`v0.1.0-r3`** 仍可访问，仅声明 `0.3.0-rc.4`，不自动升级；旧范围不追溯 |
| 其他宿主版本 | 声明范围内未验证（显示不阻断警告）：`0.3.0` 正式版及后续 0.3.x；不在声明范围/宿主禁用：`0.4.0-alpha.1`、0.2 线（含 `0.2.2-rc.5`、`0.2.3-alpha.3`）、低于 rc.1 的 `0.3.0-alpha.*`；其他操作系统/架构、原地升级、真实外部模型、npm 安装与 TUI/headless 未验证；详见 [发布状态](../operations/publishing.md) |
| Node.js | `^24.22.3 || >=26.13.1`（匹配 DSH `0.3.0-rc.4` 构建基线） |

### 演进路线

- **主干今日可用：** 可逆 DSH 科研工作台、可视化研究画布与实时团队时间轴、14 个内置角色、广谱扫库/精准查新文献与 ScanSci、三大复用素材库 + DigUp、构想盲审对抗、多分支数学 + Lean 4、本机与远程 SSH GPU 实验、Figure Studio + Tavotto、句句有据的手稿流程。
- **推进中：** 面向外部学科执行集群（如 OpenMathOS，不限于 Claude Code / Codex）的开放接入协议，以及面向成熟构想的直接打磨分支。
- **规划中：** 大规模入库文献的领域范式趋势看板与社区科研插件目录。

<details>
<summary>按模块独立开关（10 个可选子插件）</summary>

[`packages/bundle/science/cordis.patch.yml`](../../packages/bundle/science/cordis.patch.yml) 中每个子插件均有稳定 `id`。停用任意可选模块，核心工作台与其他领域均照常运行并优雅降级：

| 模块 `id` | 包名 | 可选能力 |
| --- | --- | --- |
| `werden-literature` | `@werden-science/dsh-literature` | 文献检索、引文核验、出处审计与共享文献库 |
| `werden-scansci` | `@werden-science/dsh-scansci` | 合规机构 PDF 批量获取与入库 |
| `werden-math` | `@werden-science/dsh-math` | 数学多分支探索、静态反作弊核查与 Lean 4 核验 |
| `werden-compute-ssh` | `@werden-science/dsh-compute-ssh` | 远程 Linux SSH GPU 实验运行器（`tmux`） |
| `werden-figure-studio` | `@werden-science/dsh-figure-studio` | 矢量科研绘图库与 Tavotto 编辑器联动 |
| `werden-retrieval-digup` | `@werden-science/dsh-retrieval-digup` | 本地多模态语义检索（DigUp） |
| `werden-account` | `@werden-science/dsh-account` | 可选账号与多协议模型中继 |
| `werden-calc` | `@werden-science/dsh-calc` | 独立精确有理数计算与单位换算插件 |
| `werden-resume-session` | `@werden-science/dsh-resume-session` | 导入 Claude Code / Codex 历史会话到 DSH |
| `werden-insights` / `werden-insights-view` | `@werden-science/dsh-insights*` | 本地科研轨迹洞察与工作台面板 |

</details>

<details>
<summary>可选工具与诚实降级行为（MinerU、Lean 4、DigUp、SSH GPU、Tavotto）</summary>

| 可选工具 | 已配置时 | 缺失时（诚实降级，绝不伪装通过） |
| --- | --- | --- |
| **MinerU**（PDF 版面解析器） | 版面级 PDF 解析（原图、表格与区域坐标） | 自动回退至本地纯文本 PDF 解析，并给出清晰提示 |
| **Lean 4 / Lake** | 本地形式化内核证明编译核验 | 停留在静态审稿或符号核验，绝不标注为形式化已验证 |
| **DigUp**（本地语义检索） | 面向图、表与文本块的自然语言语义检索 | 回退至本地全文关键词检索，并展示醒目提示条 |
| **SSH Linux GPU** | 远程 `tmux` 托管算力实验运行 | 仅使用本机执行，远程算力模块干净停用 |
| **Tavotto / Python 绘图** | 可编辑分层 SVG 与出版级 PDF/PNG 渲染 | 在 Figure Studio 就绪清单中如实标明缺失项 |

</details>

<details>
<summary>技术底层：插件架构、本地存储与安全隔离（面向开发者）</summary>

- **插件分层架构：** 基于 `@deepseek-ai/cordis` 的可组合套件（`packages/bundle/science/cordis.patch.yml`），按 `L0–L3` 四层单向依赖组织 24 个子包，提供 110 个标准 `defineTool` 科研工具与 34 项哈希锁 OpenScience 技能，严格限定在 Werden 会话内。
- **单一本地存储根：** 全部结构化事实（SQLite WAL 驱动的 `.werden/werden.db`）、跨课题去重文献与解析块（`library/`）、正式版本化 Object（`objects/`）与过程笔记/日志（`working/`）统一存放在 `<UserScienceRoot>` 下；过程文件落盘前经过线性时间密钥防泄漏扫描。
- **UI 与样式沙箱：** 客户端产物运行在独立 React 19 渲染根内，采用 `[data-werden-ui]` 作用域隔离的 OKLCH 主题令牌（`studio` / `caffeine` / `mono`），不触碰宿主二进制与 `Resources/app`。
- **可选多协议模型中继：** `@werden-science/dsh-account` 支持在原生 DSH 之外兼容 Anthropic Messages、OpenAI Responses 与 OpenAI Chat 协议。

</details>

---

## 社区与支持

<a id="wechat"></a>

- **微信交流群**：扫码加入 Werden Science 开源社区微信群。

  <img src="../assets/readme/wechat-qr.jpg" alt="Werden Science 微信交流群二维码" width="160" />

- **问题反馈与需求建议**：欢迎在 [GitHub Issues](https://github.com/YangAeronautics/Werden-Science/issues) 提交复现步骤或功能建议。
- **垂直学科插件与工作流交流**：欢迎在 [GitHub Discussions](https://github.com/YangAeronautics/Werden-Science/discussions) 分享经验与定制插件。
- **支持项目**：点亮 [Star](https://github.com/YangAeronautics/Werden-Science) 关注后续版本发布。

## 参与开发

阅读 [CONTRIBUTING.md](../../CONTRIBUTING.md)、[架构与 24 子包索引](../README.md)、[AGENTS.md](../../AGENTS.md)（AI 编码智能体必读）及 [垂直插件 SOP](../architecture/ecosystem-roadmap.md)（`pnpm run scaffold`）。

```bash
pnpm install && pnpm run hooks:install
pnpm run gate:static   # 秒级静态门禁（目录拓扑、包清单、Cordis/CSS 沙箱、文档）
pnpm run gate          # 全量六道硬性验收门禁（类型检查、单测、双端构建、产物冒烟）
```

<a href="https://github.com/YangAeronautics/Werden-Science/graphs/contributors"><img src="https://contrib.rocks/image?repo=YangAeronautics/Werden-Science&amp;max=200&amp;columns=20" alt="Werden Science 贡献者" /></a>

## 开源许可证

Werden Science 基于 [MIT License](../../LICENSE) 免费开源。
