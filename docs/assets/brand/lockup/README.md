# Werden Science · 品牌 Lockup（2026-12-28 修订：单行英文）

按用户确认的 README 用法调整：**保留新图形图标，右侧只放一行英文 `Werden Science`**。不再使用上一版的 `WerdenAI` / `准有科技` 两行字标，也没有中文行。

- 左侧图标：用户提供的新 logo 左侧图形（蓝色渐变「开口轨道环 + 上升的 1 / 羽笔」），**几何不变**。
- 右侧字标：单行 `Werden Science`（HarmonyOS Sans SC Bold，277 px，-0.01 em），沿用原 logo 的蓝→青渐变。
- 几何/尺寸：2603×538，透明底 RGBA；alpha 内容盒 `(20, 20)–(2582, 517)`，四周 20 px 透明安全边。
- 图标盒：`(20, 20)–(441, 517)`；字标墨迹盒：`(542, 167)–(2582, 381)`。

来源：用户提供的浅色底矢量文件（复制件 `deliverables/logo-v2/Logo-WerdenAI-横版-浅色底用.svg`）。该源文件的 `WerdenAI` 与 `准有科技` 字标已移除，按用户要求重排为单行 `Werden Science`；图形 path 来自源文件。构建：`deliverables/logo-v2/build_lockup_v3.py`。

## 文件

| 文件 | 用途 |
| --- | --- |
| `werden-science-lockup-light-theme.png` | 浅色主题用，透明底 RGBA，2603×538（用用户提供的原始渐变） |
| `werden-science-lockup-dark-theme.png` | 深色主题用，透明底 RGBA，2603×538（同几何，渐变提亮） |
| `werden-science-lockup-light-theme.svg` / `werden-science-lockup-dark-theme.svg` | SVG 源（图标路径 + 单行英文已转为 path 轮廓，无字体依赖） |
| `preview-light-theme.png` / `preview-dark-theme.png` | 暖纸底 / 深墨底预览 |
| `preview-both-themes.png` | 上：浅色；下：深色 |
| `manifest.json` | 尺寸、哈希、来源、几何、颜色 |

## 主题差异

- **浅色**：字标渐变沿用新 logo 的原渐变（`#094AC9 → #0854CD → #056AD7 → #0280E0 → #0094E6 → #00A4E7 → #00B3E8 → #27C5F0 → #58D7FA`）。
- **深色**：同几何、同字标，仅把字标渐变提亮为 `#F2FAFF → #CDEBFF → #91DAFF → #52C7FF → #33B8F8 → #58D7FA`；图标蓝渐变同步提亮。

## 用法

```html
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/brand/lockup/werden-science-lockup-dark-theme.png" />
  <img src="docs/assets/brand/lockup/werden-science-lockup-light-theme.png" alt="Werden Science" width="400" />
</picture>
```

根 `README.md` 与 `docs/readme/README.zh-CN.md` 顶部均已同步（alt 为 `Werden Science`）。

> 历史：2026-12-17 的 B2 `Werden Science` 旧 lockup 已被本次替换。`docs/assets/readme/hero/` 的 15B Hero 与探索候选是旧标识时期的历史归档；当前 lockup 以本目录为准。
