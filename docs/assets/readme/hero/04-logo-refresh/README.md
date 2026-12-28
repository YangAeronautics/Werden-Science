# 04 · README Hero · 新 logo 刷新（2026-12-28）

根 README 的 [`docs/assets/readme/hero.png`](../../hero.png) 现在使用 **新图标 + 15B 字体** 的版本：

- 保留 15B 的 Didone 大标题：`Werden` 正体 + `Science` 斜体；深墨蓝 / 钴蓝雕刻 + guilloche。
- 新蓝色渐变羽毛轨道 `1` 图标与 `Werden Science` 大标题**同排**（图标在左、标题在右）。
- 用 Magpie `generate_image` / `beichenapi/gpt-image-2.6-flare` 生成 2K 16:10，再 LANCZOS 缩到 1440×900；zopfli 压缩后 **1,989,964 B**（< 2 MiB），带 sRGB ICC。
- 参考：15B 原件 + [`werden-science-lockup-dark-theme.png`](../../../brand/lockup/werden-science-lockup-dark-theme.png)。
- 源图与过程文件在 `deliverables/logo-v2/`；提示词见 [`prompt.txt`](prompt.txt)，元数据见 [`manifest.json`](manifest.json)。
- 2026-12-17 的 15B 原件仍在 [`../03-final/15B-cobalt-engraving.png`](../03-final/15B-cobalt-engraving.png)，未改。
