# Werden Science · README Hero 品牌资产包

> **⚠️ 2026-12-28 历史归档说明：** 品牌 LOGO 已更换为 **Werden Science 新标识**（新图形图标 + 单行 `Werden Science` 字标），当前官方深浅主题 lockup 在 [`docs/assets/brand/lockup/`](../../../brand/lockup/README.md)。本 brand-kit 及下面的 logo 文件是 2026-12-17 旧标识时期的快照，供本目录历史 Hero 过程参考，不代表当前官方标识。

> **⚠️ 用户最新要求（2026-12-17，覆盖下文任何「先生成背景再叠字」的建议）**：Hero 必须由图像模型**一次性生成**完整画面——官方 logo、`Werden Science` 字标、标语，以及画面需要的注释/标注，都必须在生成图像里自然出现。**禁止**用 HTML/CSS 后贴 logo 或文字（用户认为会整体割裂）。可以把官方 logo PNG 通过 `generate_image --reference_images` 传给模型参考，但最终画面必须是一体生成的。
>
> 所有 Hero 候选必须包含：**官方 Logo + `Werden Science` 字标 + 标语**。
> 画布：**1440×900 PNG（16:10）**，README 中约以 920px 宽展示。

## 1. 事实核对（只准用 README 里的事实）

- 项目名：**Werden Science**（不是 "World Science"；拼写不许错）。
- 标语（README h3，逐字使用）：
  `Your open-source multi-agent research lab inside DeepSeek Harness.`
- 定位补充（READ me 第 16 行，按需节选，不可杜撰）：
  `Talk to one coordinator on a visual canvas while specialized agents run literature, blind review, math, GPU experiments, figures, and manuscripts in one local folder. Every claim cites its source, never faking verification.`
- 许可：MIT。可写 `Open source · MIT`。
- 已验证宿主：DeepSeek Harness `0.2.2-rc.5`。不要写别的版本号。
- 可选真实短语：`Evidence-first` · `Honest fallback` · `Researcher stays in charge` · `One coordinator, 14 built-in roles` · `Visual research canvas` · `Blind review` · `Lean 4` · `Reproducible figures`。
- **不要**引入 README 里没有的数字、奖项、客户、排名、保证性宣称（如 "10x faster"、"trusted by …"、"100% accurate"）。
- 文案用英文；不要出现中文水印 / "World Science" / 拼错的品牌名。
- 这是 README 顶部 Hero：标题与徽章已在图上方的 markdown 里，所以图内文案只需 logo + 字标 + 标语（可加 1 行很小的辅助标签）。

## 2. Logo 资产

| 文件 | 说明 |
| --- | --- |
| `logo-light.svg` / `logo-dark.svg` | 官方原版（来自 `docs/assets/readme/`），透明底，360×360 viewBox。 |
| `logo-1024.png` | 上面 `logo-light.svg` 的 1024×1024 透明 PNG。 |
| `logo-white-1024.png` | 同一路径数据的纯白剪影（深色背景可作发光版本用）。 |

- Logo 含义：一条蓝色渐变「轨道」+ 一支向上的「笔尖 / 升起」。**必须保持宽高比 1:1**，不得拉伸、旋转、裁剪、重画。
- 颜色渐变（官方）：orbit `#a8dcff → #8dceff → #58b1ff → #318cfa → #1565ea → #0d52d9 → #0e4dc6`；rise `#008ef5 → #0967e8 → #1957cf`。
- 推荐做法：直接把 SVG 内联进 HTML，然后 CSS `filter: drop-shadow(...)` 做辉光（蓝/白两三层）；需要白色时用 `logo-white-1024.png` 或 CSS `brightness(0) invert(1)`。
- 尺寸参考：1440 画布上 logo 约 96–180px；不要小于 64px。与 `Werden Science` 字标并排或上下叠放均可。

## 3. 配色与字体

- 品牌蓝：#1565ea / #318cfa / #58b1ff / #a8dcff；深墨：#071226 ~ #0b1b33；暖纸：#f7f2e8；墨字：#0e1b2c。可点缀暖金 #e6b45e、珊瑚 #ff7a59，但只做小面积点缀。
- 系统字体（本机已装，Chrome 可直接用）：
  - 衬线：`Georgia`、`Cambria`、`Constantia`、`Sitka`、`Times New Roman`
  - 无衬线：`Segoe UI`、`Bahnschrift`、`Segoe UI Semibold`
  - 等宽：`Cascadia Mono` / `Consolas`
- 字标：`Werden Science`（首字母大写）。字号在 1440 画布上建议 80–150px；标语建议 24–38px、字距略开，必须读得清。**在 920px 宽缩放下，标语必须仍然可读**（≥24px @1440）。
- 发光做法：`text-shadow: 0 0 24px rgba(120,190,255,.55), 0 0 80px rgba(21,101,234,.35);`

## 4. 生成通道（统一，已实测可用）

```powershell
magpie tool generate_image --prompt "<详细英文 prompt>" `
  --quality high --resolution 2K --size 16:10 `
  -o "<绝对路径>\raw\<name>.png"
```

- Magpie 网关：`127.0.0.1:3425`（在线）。默认模型 `beichenapi/gpt-image-2.6-flare`（**没有** Google Imagen；不要再试 Imagen）。
- 2K + 16:10 → 输出 2048×1280；然后裁/缩到 1440×900（同比例直接 resize）。
- 一次生成 20–60 秒，pwsh 调用请给 `timeoutMs: 300000`。并发别超过 2~3。
- **一次性生成完整画面（用户最新要求）**：prompt 里逐字写明要渲染的 logo、`Werden Science` 字标、标语，以及注释/标注等所有内容；把官方 logo PNG 通过 `--reference_images <绝对路径>` 传入做参考（logo-1024.png / logo-white-1024.png），让模型把 logo 画进同一张画面里。**禁止**生成无字背景后再用 HTML/CSS 叠字。
- 生成后必须逐字核对文字：`magpie tool analyze_image --image <path> --prompt "Transcribe every piece of text in this image exactly."` 或 `read_image` 放大确认。错字/乱码就调整 prompt 重新生成；不要用 HTML 后贴补救。
- Chrome headless 只可用于预览或把生成图缩放到 1440×900，不可用来往图里叠加文字。
- 允许给 `generate_image` 的 `--reference_images` 传官方 logo PNG 或其他参考图（仅作参考，让模型自然融入画面）。

## 5. 硬性产出规则

- 最终文件：**1440×900 PNG**，sRGB，尽量 ≤2 MiB（README 仓库有 >2MiB 二进制禁令；太大可 PNG 压缩或转 JPEG quality 90 另存后看是否能低于 2MiB）。
- 每个候选必须肉眼确认：logo 没变形、`Werden Science` 拼写正确、标语逐字正确、可读、没有乱码 / 多余 AI 伪文字 / 明显手指或画面错误。
- 只允许写自己名下的 `deliverables/readme-hero/candidates/<family>/` 目录；**不要**改 README.md、`docs/assets/readme/*`、别人的目录。
- 每个 family 目录里要有：4 张最终图 + `manifest.json` + （可选）`raw/` 背景原图与 `src/` HTML。
- `manifest.json` 每项含：file、title、style、concept（一句中文）、bg_prompt、model、fonts、canvas、notes。
- 回复给 lead 的总结要短：4 个绝对路径 + 每个一句概念 + 已知问题 + manifest 路径。**不要**贴图或长文。
