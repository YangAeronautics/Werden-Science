# Werden Science · README Hero 候选图「品牌 / 事实」审查

- Reviewer：`facts`（独立只读审查；不是候选图设计者）
- 日期：2026-12-17
- Timeline：`tree-d774f9df82eb9304` / `task=hero-review`
- 范围：`gallery/index.json` 的 #01–#20，共 20 张 1440×900 成图
- 只读声明：未修改任何图片、README 或候选目录；只写 `review/`

## 审查基准

对照材料：

- `README.md` L2（品牌名）、L7–L9（MIT、DSH 版本徽章）、L14（标语）、L16（定位句）、L44/L149（One Coordinator, 14 Built-in Roles，及其 1 + 8 + 4 + setup helper 构成）、L142–L145（Evidence-first / Honest fallback / Researcher stays in charge）、L162（当前仅验证于 DSH 0.2.2-rc.5）
- `deliverables/readme-hero/brand-kit/brand-kit.md` §1–§5（只准用 README 事实；不引入 README 没有的数字/保证性宣称；Logo 允许白剪影用于深底）
- `deliverables/readme-hero/brand-kit/logo-1024.png`（官方轨道 + 上升笔尖「1」）
- 20 张原图：`deliverables/readme-hero/candidates/<family>/NN-*.png`

固定核对项（逐张）：

- 品牌名必须逐字为 `Werden Science`
- 标语必须逐字为 `Your open-source multi-agent research lab inside DeepSeek Harness.`（允许合理换行）
- 许可只能写 `MIT` / `OPEN SOURCE · MIT`（README L7）
- 其他辅助文案只允许 README 已有事实（`VISUAL RESEARCH CANVAS`、`EVIDENCE-FIRST`、`HONEST FALLBACK`、`Researcher stays in charge`、`ONE COORDINATOR, 14 BUILT-IN ROLES`、`Every claim cites its source.` 等）

方法：逐张 `read_image` 看原图 + Logo 局部放大（2–5×）+ 920px 宽预览检查 + 逐张 `magpie tool analyze_image` 全文转写再与像素比对。OCR 对 Logo 的「缺环」等描述经放大复核后未采信（#05、#08、#11 等实际两侧弧都在）。

## 结论概览

- **pass：17 张** — 01, 02, 03, 04, 05, 06, 07, 08, 10, 11, 13, 14, 15, 16, 17, 19, 20
- **warn：3 张** — 09（流程叙事与 README 不符）、12 与 18（Logo 右弧渐变/对比失真，近「缺半边」观感）
- **fail：0 张**
- **blockers：无**（没有错字、错名、错标语、明显杜撰的数字/功能/奖项，也没有 Logo 主体缺失）

**最重要的问题：** #09 把项目研究过程写成 `RESEARCH LIFECYCLE — 01 LITERATURE → 02 MATH → 03 EXPERIMENTS → 04 REVIEW` 的单向线性四步。README 没有这个流程；README 描述的是协调者并行调度文献、构想、数学、实验等专家，并有独立盲审（L16、L44–L56、L89–L104、L149–L153）。该图漏掉 Research Ideation，并把 Review 固定为实验之后的终点，属于画面自行概括的流程/能力叙事。建议改成中性标题（如去掉 `RESEARCH LIFECYCLE`，或改为非流程性 caption）后再对外使用。

**事实审 clean_top（17 张，与 pass 同）：** 01, 02, 03, 04, 05, 06, 07, 08, 10, 11, 13, 14, 15, 16, 17, 19, 20。
这些张的指定文字（Logo + Werden Science + 标语）与画面内其他文字均逐字正确，无虚假版本号/许可/功能宣称。若只看本审的口径，品牌元素最稳、可优先考虑：**04、05、06、07、14、16**（视觉排序请以 visual 审为准）。

**无错字确认：** 20/20 的 `Werden Science`、标语（含 `open-source` 连字符与句末句点）均正确；没有出现 `World Science`、`Warden`、`Deepseek`/`Deep Seek` 等错误写法；OCR 的「Werden 像拼错」均为模型对专名的误疑，像素上拼写正确。

## 逐张结论表

| # | 裁定 | 具体问题 / 核验记录 |
|---|---|---|
| 01 | pass | Logo：顶部开口的白色轨道环 + 带旗「1」完整，左右弧俱在；深底白剪影是 brand-kit 允许的用法（模型重绘，非像素一致）。`Werden Science`、两行标语、`OPEN SOURCE · MIT` 全对，无其他文字。 |
| 02 | pass | Logo：白色轨道环顶部开口、带旗「1」完整，无明显走形。衬线字标、斜体标语、`OPEN SOURCE · MIT` 全对。 |
| 03 | pass | Logo：白色轨道环顶部开口、带旗「1」完整。字标、两行标语、`OPEN SOURCE · MIT` 全对。 |
| 04 | pass | Logo：彩色蓝渐变，轨道顶部开口、带旗「1」完整。字标、两行标语、`OPEN SOURCE · MIT` 全对。 |
| 05 | pass | Logo：蓝渐变轨道 + 带旗「1」完整，环左右两侧俱在（OCR 的「缺右半」是误判，放大可证）。`VISUAL RESEARCH CANVAS`、字标、两行标语全对。 |
| 06 | pass | Logo：蓝渐变轨道 + 带旗「1」完整。字标、四行标语、`Evidence-first`、`Researcher stays in charge` 全对（后两者是 README L145 原词）。 |
| 07 | pass | Logo：蓝渐变轨道 + 带旗「1」完整。字标、两行标语、`OPEN SOURCE · MIT` 全对。 |
| 08 | pass | Logo：蓝渐变轨道 + 带旗「1」完整。字标、`OPEN SOURCE · MIT`、`VISUAL RESEARCH CANVAS`、两行标语全对。 |
| 09 | **warn** | **问题：** 画面右上写 `RESEARCH LIFECYCLE` / `PLATE 01`，并以 `01 LITERATURE → 02 MATH → 03 EXPERIMENTS → 04 REVIEW` 单向四步呈现「研究生命周期」。README 没有这个线性流程：它写的是协调者并行调度 literature、ideation、math、experiments 等专家并有独立 blind review（L16、L44–L56、L89–L104、L149–L153）；此图漏掉 Research Ideation，还把 Review 固定为实验之后的终点。属自行概括的流程/能力叙事，建议把 `RESEARCH LIFECYCLE` 去掉或改为不带流程含义的中性 caption。其余文字拼写全对，Logo 蓝渐变完整。 |
| 10 | pass | Logo：蓝渐变，顶部开口轨道与带旗「1」完整（重绘边缘略软，不构成缺环）。字标、斜体标语、`PLATE II`、`GINKGO BILOBA` 全对；Ginkgo biloba 为正确物种名，属装饰题材，无功能/数字宣称。 |
| 11 | pass | Logo：蓝渐变轨道 + 带旗「1」完整（右弧浅蓝清晰）。字标、两行标语、`EVIDENCE-FIRST · OPEN SOURCE · MIT` 全对。 |
| 12 | **warn** | **问题：** Logo 右弧上段被重绘成灰色（实测约 RGB 106,132,158）并向纸色渐隐，官方的浅蓝渐变断裂；在 920px 宽预览中右半环很淡，观感接近缺半边。需将右弧重绘为官方浅蓝渐变。其余文字全对：字标、两行标语、`Every claim cites its source.`（README L16 原句节选）。 |
| 13 | pass | Logo：蓝渐变轨道 + 带旗「1」完整。字标、两行标语、`OPEN SOURCE · MIT`、`VISUAL RESEARCH CANVAS`、`EVIDENCE-FIRST · HONEST FALLBACK · TYPE STUDY 01 / 04` 全对。`TYPE STUDY` 为设计系列自标，不是产品事实/数字。 |
| 14 | pass | Logo：蓝渐变轨道 + 带旗「1」完整。`DEEPSEEK HARNESS`、`OPEN SOURCE · MIT`、两行字标、三行标语、`VISUAL RESEARCH CANVAS · EVIDENCE-FIRST · TYPE STUDY 02 / 04` 全对。 |
| 15 | pass | Logo：蓝渐变轨道 + 带旗「1」完整。`OPEN SOURCE · MIT`、字标、单行完整标语、`EVIDENCE-FIRST · HONEST FALLBACK`、`VISUAL RESEARCH CANVAS · TYPE STUDY 03 / 04` 全对；标语尾部略压金线但仍清晰可读。 |
| 16 | pass | Logo：蓝渐变轨道 + 带旗「1」完整。`OPEN SOURCE · MIT`、字标、四行完整标语、`ONE COORDINATOR, 14 BUILT-IN ROLES · EVIDENCE-FIRST · HONEST FALLBACK`、`VISUAL RESEARCH CANVAS · TYPE STUDY 04 / 04` 全对；`14 built-in roles` 与 README L44/L149 一致。 |
| 17 | pass | Logo：蓝渐变/发光重绘完整；右弧呈白蓝光，仍是同一标志。`OPEN SOURCE · MIT`、`STUDY 01 — PRISM`、字标、两行标语、`EVIDENCE-FIRST · VISUAL RESEARCH CANVAS`、`PLATE 01 / 04` 全对。 |
| 18 | **warn** | **问题：** Logo 右弧上段被重绘成近纸色的浅灰（实测约 RGB 189,200,205）并与纸纹相融；920px 宽预览下右半环若隐若现，观感接近缺半边/掉色。需恢复官方浅蓝右弧的对比。其余文字拼写全对（`Werden` 的 W 为压印做旧纹理，非错字）：字标、两行标语、`STUDY 02 — PAPER RIDGE`、`OPEN SOURCE · MIT · EVIDENCE-FIRST`、`PLATE 02 / 04`。 |
| 19 | pass | Logo：蓝白发光重绘完整。`EVIDENCE-FIRST`、`LONG EXPOSURE · STUDY 03`、两行字标、三行标语、`OPEN SOURCE · MIT · VISUAL RESEARCH CANVAS`、`PLATE 03 / 04` 全对；放大后未见 OCR 所说的 `STUDY 03` 重复字（是星轨噪点）。 |
| 20 | pass | Logo：单色蓝手绘版，顶部开口轨道环 + 带旗「1」完整，轮廓未明显走形（非官方蓝渐变，属重绘风格，品牌可辨）。`OPEN SOURCE · MIT`、两行字标、三行标语、`EVIDENCE-FIRST` 全对。 |

## 其他观察（不影响 verdict）

- 20 张均为 1440×900 PNG，全部 < 2 MiB（最大 #15 为 2,053,389 B）；#10、#12、#18、#20 为 P 模式调色板 PNG，其余为 RGB。无一张出现 README 未给出的版本号；README L162 的 `0.2.2-rc.5` 没有任何候选与之冲突。
- `TYPE STUDY 01 / 04` … `04 / 04`、`PLATE 01 / 04` … `04 / 04`、`STUDY 0x` 均为设计系列自指标签，不是产品功能或产品数字，本审不按虚假宣称处理；但对外发布稿若担心被误读为版本/稿号，可让设计线统一去掉。
- `EVIDENCE-FIRST`、`HONEST FALLBACK`、`VISUAL RESEARCH CANVAS`、`Researcher stays in charge`、`ONE COORDINATOR, 14 BUILT-IN ROLES`、`Every claim cites its source.` 都能在 README 找到对应原文（L16、L44、L142–L145、L149）。
- Logo 的官方特征：近圆轨道在正上方开口，左侧弧粗且深蓝、右侧弧细且浅蓝，内部「1」带左上旗、顶端高出轨道、底端斜切；20 张均为模型近似重绘（brand-kit 接受「近似」），本审只在 #12、#18 的右弧渐变/对比明显失真时记 warn；其余轻微笔形差异不记 issue。
- 视觉/版式类问题（例：小字在 920px 下过小、#15 标语压金线、#18 压印 W 磨损感、#16 logo 超尺寸参考）不属于本审的事实错误；见 `visual` 审。
