# Werden Science · 品牌 Lockup（选定 B2 精修版）

用户从 16 个 Lockup 探索方案里选定了 **B2 · Prism & Crystal**，并做了三条修正：
左 Logo 的「底」简化为**纯色圆角方框**、右侧 **`Werden Science` 单行**、**图标与字标等高**；去掉横线 / 背景等其余元素，背景 **透明**。
另补：原 B2 的 `Werden` 是深墨蓝，在暗色主题下看不清 → 本目录同时提供 **light-theme / dark-theme 两个透明版本**。

## 文件

| 文件 | 用途 |
| --- | --- |
| `werden-science-lockup-light-theme.png` | 浅色主题用，透明底 RGBA，1774×201（已裁去透明多余边，留 16px 安全边） |
| `werden-science-lockup-dark-theme.png` | 深色主题用，透明底 RGBA，1774×201（`Werden` 改为冰白、`Science` 渐变提亮） |
| `preview-light-theme.png` / `preview-dark-theme.png` | 分别放在暖纸底 / 深墨底上的效果预览 |
| `preview-both-themes.png` | 两版叠在一起的总览（上：浅色，下：深色） |
| `manifest.json` | 机器可读的几何、颜色、文件哈希与来源信息 |

## 设计

- **左**：`#1C45E0` 纯色圆角方框（167×167，裁后画布 1774×201）+ 官方 Logo 的白色剪影（轨道 + 上升笔尖；形状来自官方 SVG，未重画）。
- **右**：单行 `Werden Science`，Artifakt Element Black 风格，字距收紧；
  - 浅色主题：`Werden` = `#0C1733`；`Science` = 钴蓝→紫→玫红→珊瑚渐变（`#1C45E0 → #4B3DF0 → #8439EF → #C33DCE → #F24593 → #FF6A66`）。
  - 深色主题：`Werden` = 白→冰蓝竖向渐变（`#FFFFFF → #CFE5FF`）；`Science` = 提亮的蓝→紫→玫红→珊瑚渐变（`#5BB4FF → #7388FF → #A87AFF → #F06CDE → #FF7C8A → #FFA36F`）。
- **等高**：alpha 实测 tile box `(17,17)–(183,183)` 与 wordmark box `(234,17)–(1756,183)`，两者 ink 高度均为 **167 px**，上下沿对齐。水平间距 48 px。已从 2048×512 画布裁到 1774×201（内容 bbox 1742×169 + 16px 透明留边）。
- 其余元素（原先的渐变背景、grain、细横线、阴影、多余小字）已全部去掉；背景 alpha=0。

## 来源（可复核）

- 选题：`deliverables/brand-lockup/proposals/tech/B2-prism-crystal.png`（用户选定 B2）。
- 用 **Magpie `generate_image` / `beichenapi/gpt-image-2.6-flare`** 按等高 Layout guide 生成：`deliverables/brand-lockup/final/gpt-b2-equal-v6.png`（2048×768，纯白底；prompt 在 `deliverables/brand-lockup/final/gpt-b2-equal-v6-prompt.txt`）。
- 生成后用脚本做**技术性收尾**（非设计重做）：白底 → alpha 抠图（修掉 gpt-image 透明通道的抖动/半透明问题），补白 tile 内的白色 Logo 透明洞，对 tile 等比例缩放至与字标 ink 高度一致，并按暗色主题重着色。脚本：`deliverables/brand-lockup/final/make_final_lockup.py`。
- 定稿日期：2026-12-17。

## 用法（后续接入时）

```html
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/brand/lockup/werden-science-lockup-dark-theme.png" />
  <img src="docs/assets/brand/lockup/werden-science-lockup-light-theme.png" alt="Werden Science" width="520" />
</picture>
```

> 本目录只是选定 Lockup 的成品。16 个探索方案与四组 manifest 仍在 gitignored 的 `deliverables/brand-lockup/proposals/`（未纳入 git）。
