# Werden Science · README Hero 素材库（三层）

> **⚠️ 2026-12-28：品牌 LOGO 已更新为 Werden Science 新标识**（新图形图标 + 单行 `Werden Science` 字标）。当前官方 lockup 与深浅主题 PNG 见 [`docs/assets/brand/lockup/`](../../brand/lockup/README.md)。
> 根 README 的 `docs/assets/readme/hero.png` 已重制为「新 logo 版 15B」：**保留 15B 的 Didone 字标（`Werden` 正体 + `Science` 斜体）与深墨蓝 / 钴蓝雕刻 + guilloche 气质；新 logo 图标与 `Werden Science` 标题放在同一行，图标在左、标题在右**。用 **Magpie gpt-image-2.6-flare** 以 15B 原图 + 新官方深色 lockup 为参考生成（16:10 2K → 1440×900，1440×900 PNG · 1,989,964 B）；过程见 [`04-logo-refresh/`](04-logo-refresh/README.md)。本目录 `03-final/15B` 原件与 38 张探索/变体是旧标识时期的历史归档，保留原貌、未重绘。

> **最终选择：15B — Aureate Cobalt · Cobalt Engraving**（2026-12-17 旧标识原版）
> 归档原图：`03-final/15B-cobalt-engraving.png`（1440×900）；`docs/assets/readme/hero.png` 是它的新 logo 重制版。
> 归档原图规格：1440×900 PNG · < 2 MiB · 图像模型一次性生成（旧官方 logo + `Werden Science` 字标 + 逐字标语都在画面内）。

## 三层一览

| 层 | 目录 | 数量 | 内容 |
| --- | --- | --- | --- |
| 1 · 发散探索 | [`01-exploration/`](01-exploration/) | **20** | 五个风格族 × 4 张初稿（#01–#20） |
| 2 · 聚焦变体 | [`02-focus-variants/`](02-focus-variants/) | **18** | 用户选中的 6 张各做 a/b/c 三个配色变体 |
| 3 · 最终选择 | [`03-final/`](03-final/) | **1** | **15B — Aureate Cobalt · Cobalt Engraving** |

选择路径：20 张发散探索 → 用户选 **#01 #02 #07 #15 #19 #20** → 18 张聚焦配色变体 → 用户选 **15B** → `docs/assets/readme/hero.png`。

- 机器可读总索引：[`catalog.json`](catalog.json)
- 第一层目录：[`01-exploration/catalog.json`](01-exploration/catalog.json) · 联系表：[`contact-sheet.jpg`](01-exploration/contact-sheet.jpg)
- 第二层目录：[`02-focus-variants/catalog.json`](02-focus-variants/catalog.json) · 联系表：[`contact-sheet.jpg`](02-focus-variants/contact-sheet.jpg)
- 最终层：[`03-final/manifest.json`](03-final/manifest.json) · [`prompt.txt`](03-final/prompt.txt) · [`15B-cobalt-engraving.png`](03-final/15B-cobalt-engraving.png)
- 三路审查（品牌事实 / 项目契合 / 审美可读）：[`01-exploration/reviews/SUMMARY.md`](01-exploration/reviews/SUMMARY.md)

## 01 · 发散探索（20 张）

5 个风格族，编号 #01–#20 即总览联系表上的挑选编号：

| 编号 | 风格族 | 标题 |
| --- | --- | --- |
| 01–04 | A · 夜色山水 | 星河夜山 / 月夜墨岭 / 极光雪岭 / 青绿云海 |
| 05–08 | B · 深空科技 | Research Constellation / Glass Lab Canvas / Orbital Wordmark / Data Ridgeline |
| 09–12 | C · 纸感社论 | The Research Lifecycle, Surveyed / Naturalist's Plate / Ink-Wash Horizon / The Scholar's Working Notebook |
| 13–16 | D · 字体海报 | Marginalia / Quiet Orbit / Aureate / Grid Manifest |
| 17–20 | E · 超现实材质 | Prism Study / Paper Ridge / Star Trails / Night Lake |

- 文件命名：`NN-slug.png`（`NN` = #01–#20），同一层的 [`catalog.json`](01-exploration/catalog.json) 有标题、风格、概念与哈希。
- 每个风格族的原始生成记录（完整 prompt、模型、验证、指纹）在 `01-exploration/manifests/<family>.json`。
- 三路独立审查的原始报告：`01-exploration/reviews/`（`SUMMARY.md` 为合并结论；17 pass / 3 warn / 0 fail）。

## 02 · 聚焦变体（18 张）

对用户选中的 6 张基础图各做 a/b/c 三张，**键名 = 原图号 + 字母**：

| 原图 | a | b | c |
| --- | --- | --- | --- |
| #01 星河夜山 | 01A Cobalt Nocturne | 01B Ink & Silver | 01C Blue Hour Champagne |
| #02 月夜墨岭 | 02A Ink & Silver | 02B Moonlight Champagne | 02C Celadon Ink |
| #07 轨道光带 | 07A Quiet Cobalt | 07B Frozen Silver | 07C Daylight Orbit |
| #15 黑金雕刻 | 15A Midnight Navy & Champagne | **15B Aureate Cobalt — Cobalt Engraving** | 15C Ivory Letterpress |
| #19 星轨光绘 | 19A Arctic Silver | 19B Cobalt Night | 19C Dawn Indigo |
| #20 水粉夜湖 | 20A Blue & Bone | 20B Indigo & Ochre | 20C Celadon Wash |

- 文件命名：`<key>-slug.png`，例如 `15B-cobalt-engraving.png`。
- 配色方向与色板见 [`02-focus-variants/catalog.json`](02-focus-variants/catalog.json) 与各 family 的 `manifests/*.json`。
- 这一层修正了配色协调问题：如 #15 的黑金 + 高饱和蓝 logo 被统一成同一蓝族（15B），#01 的白色剪影 logo 换回官方蓝渐变。

## 03 · 最终选择 — 15B

**Aureate Cobalt — Cobalt Engraving**（基于 #15「Aureate — Black & Gold Engraving」的 b 变体）

- 设计：全蓝单色证书式铜版雕刻 —— 深墨蓝底（#04101f → #071c3a）、钴蓝 / 冰蓝 guilloche 轨道线稿、冷白–冰蓝 Didone 字标（`Werden` 正体 + `Science` 斜体）；官方蓝渐变 logo 落在左上角。
- 关键信息：1440×900 · PNG · 2,049,484 bytes · sha256 `acddd14d5d622af39a48bd70e07f1243317a4addf6e87926e5a98951bee69fae`。
- 画内文字（OCR）：`Werden Science` · `Your open-source multi-agent research lab inside DeepSeek Harness.` · `OPEN SOURCE · MIT` · `EVIDENCE-FIRST · HONEST FALLBACK` · `VISUAL RESEARCH CANVAS`。
- 详情与色板：[`03-final/manifest.json`](03-final/manifest.json)；生成 prompt：[`03-final/prompt.txt`](03-final/prompt.txt)。

## 生成与来源

- 2026-12-17，通过本机 Magpie 的 `generate_image`（`beichenapi/gpt-image-2.6-flare`，2K / 16:10 / high）生成；输出 2048×1280 后 LANCZOS 缩到 1440×900。Magpie 中没有 Google Imagen 系列模型。
- 每张都是**一次性完整画面**：官方 logo（以 brand-kit 的官方 PNG 作 `--reference_images`）、字标、逐字标语与画内小标签均由模型画进同一张图，没有 HTML/CSS 后贴字或后贴 logo。
- 品牌资产副本在 [`brand-kit/`](brand-kit/)；原始工作过程（raw 尝试、prompt、验证日志）在 gitignored 的 `deliverables/readme-hero/`。
- **限制**：logo 与字形是模型参照官方 PNG 的近似重绘（非矢量级）；文字是不可编辑的生成像素层。README 中另有 G01 画布动图截图保留在后续功能演示区，本素材库只负责 Hero。

## 维护约定

- 换 Hero：替换 `docs/assets/readme/hero.png`（≤2 MiB），并把 `03-final/` 的 manifest / prompt 与这份 README 的“最终选择”同步更新；同时更新根 `README.md` 与 `docs/readme/README.zh-CN.md` 的图片引用。
- 单文件 > 2 MiB 会被 `git-hygiene` 门禁拒绝；联系表因此用质量 88 的 JPEG，原始 PNG 联系表留在 `deliverables/readme-hero/gallery/`。
- `catalog.json` 为单一机器可读索引，三层目录内各有一份 `catalog.json` / `manifest.json`。
