# 从 48 个 GitHub 开源绘图项目提炼的可集成 `.py` 模板蓝图

> 关联目录：[48 个 GitHub 开源绘图项目许可证核验清单](python-plotting-ecosystem.md) · 可执行库：[python/werden_plot/](../../packages/experiment/figure-studio/python/werden_plot/README.md) · 预览图目录：[python/werden_plot/previews/](../../packages/experiment/figure-studio/python/werden_plot/previews/)
>
> 原则：优先集成 **MIT / BSD / Apache / PSF 宽松许可**、能直接产出 **标准 Matplotlib `Figure`/`Axes`**（支持在右侧栏 Tavotto 中双击进入图内编辑）的模板；3D/亿级点云/系统架构图走「导出矢量 PDF/SVG 或高 DPI PNG → Tavotto 毫米拼版」；强 Copyleft（GPL/AGPL）与非商业（CC-BY-NC-SA）项目严格隔离。

---

## 1. 当前已实装的 29 款实绘 `.py` 模板（均已生成真实 PNG 预览并在工作台瀑布流展示）

- **16 款已接入右侧栏 Tavotto「一键生成并排版」**：`kinetics_ci`、`scatter_regression`、`raincloud`、`bar_significance`、`annotated_heatmap`、`volcano`、`kaplan_meier`、`roc_pr_curves`、`confusion_matrix`、`radar_ablation`、`broken_axis`、`contour_streamline`、`ternary_phase`、`bland_altman`、`forest_plot`、`multipanel_ab`。
- **13 款已内置于 `werden_plot` Python 库（可直接扩入右侧栏一键生成）**：`dual_axis`、`error_comparison`、`ecdf_qq`、`ridgeline`、`upset_matrix`、`circular_chord`、`calibration`、`training_curves`、`surface_3d`、`bode_response`、`sankey_flow`、`network_graph`、`block_diagram`。

---

## 2. 从 48 个 GitHub 项目中筛选出的 30 款高价值可集成 `.py` 模板 + 4 项许可隔离说明

### Tier 1：立即可集成（宽松许可 · 原生 Matplotlib · 100% 兼容 Tavotto 图内编辑，14 款）

| 优先级 | 建议新增模板 | 来源 GitHub 项目 | 许可证 | 依赖策略 | 典型科研场景 |
| --- | --- | --- | --- | --- | --- |
| P0 | 联合边际分布散点图（Joint Marginal） | `mwaskom/seaborn` | BSD-3-Clause | 纯 Matplotlib 或 `seaborn` | 相关性散点 + 顶部/右侧 KDE 与直方图边际分布 |
| P0 | 配对前后对照斜率图（Paired Slopegraph） | `faridrashidi/cnsplots` | BSD-3-Clause | 纯 Matplotlib | 同组样本治疗/优化前后连线 + 配对统计检验 |
| P0 | 自动显著性检验箱线/蜂群组合图 | `trevismd/statannotations` | MIT | `seaborn` + `statannotations` | 自动计算 Mann-Whitney / Welch t / Kruskal-Wallis 并防重叠排布括号 |
| P0 | 多子图共享色条 + 统一外置图例网格 | `Ultraplot/UltraPlot` | MIT | `ultraplot` 或 `FigureGrid` | 2×2 / 2×3 参数网格共享色条、自动编号 `(a)–(f)` |
| P0 | 自动避让标注散点 / Pareto 前沿图 | `Phlya/adjustText` | MIT | `adjustText`（已内置降级适配器） | 精度–延迟 / 升阻比–热流帕累托前沿，30+ 标注零重叠 |
| P0 | SHAP 特征归因蜂群图 + 单样本瀑布图 | `shap/shap` | MIT | `shap` | AI4Science / 医学预测可解释性顶刊标配图 |
| P0 | Crameri 感知均匀色带对比模板 | `callumrollo/cmcrameri` | MIT | `cmcrameri`（已内置降级适配器） | 替代彩虹色失真，`batlow` / `vik` / `roma` 灰度可读 |
| P1 | 2/3 集合面积加权韦恩图（Venn） | `konstantint/matplotlib-venn` | MIT | `matplotlib-venn` | 差异基因集、多数据源检出重叠面积比例图 |
| P1 | 华夫饼方格占比图（Waffle Chart） | `gyli/PyWaffle` | MIT | `pywaffle` 或纯 Matplotlib | 替代饼图呈现类别构成与比例 |
| P1 | 高维参数二维联合后验角落图（Corner） | `dfm/corner.py` | BSD-2-Clause | `corner` | 物理反演、参数标定与 MCMC 联合分布等值面 |
| P1 | 贝叶斯后验岭图 + 94% HDI 区间图 | `arviz-devs/arviz` | Apache-2.0 | `arviz` | 贝叶斯统计建模、后验预测校验与收敛诊断 |
| P1 | ML 残差 / 学习曲线 / 聚类轮廓系数图 | `DistrictDataLabs/yellowbrick` | Apache-2.0 | `yellowbrick` | 回归残差诊断、样本效率曲线、K-Means 选 K |
| P1 | 期刊样式切换器（SciencePlots + Aquarel JSON） | `garrettj403/SciencePlots` + `lgienapp/aquarel` | MIT | 可选（已内置降级适配器） | 一键切换 IEEE / Nature / APS / CJK 样式 |
| P2 | 高频传感 / 经济计量 OHLC 波动带图 | `matplotlib/mplfinance` | PSF-based | `mplfinance` | 能源负荷、经济计量、高频实验传感包络 |

### Tier 2：领域特色扩展模板（宽松许可 · 原生 Matplotlib · 按学科选装，10 款）

| 学科领域 | 建议新增模板 | 来源 GitHub 项目 | 许可证 | Tavotto 兼容 | 核心价值 |
| --- | --- | --- | --- | --- | --- |
| 生物信息 / 多组学 | 多轨道复合注释聚类热图 | `Marsilea-viz/marsilea` | MIT | 原生 Matplotlib | 顶/左/右挂接聚类树、分组条、箱线与柱状统计 |
| 生物信息 / 肿瘤 | 突变全景图（OncoPrint）+ 序列徽标 | `Marsilea-viz/marsilea` | MIT | 原生 Matplotlib | 样本突变负荷 + 基因突变频率多面板组合 |
| 生物信息 / 进化 | 多轨道基因组 Circos 环形图 | `moshi4/pyCirclize` | MIT | 原生 Matplotlib | 染色体刻度 + 多圈热图/折线 + 内圈共线性弦 |
| 生物信息 / 进化 | 圆形系统发育进化树 + 表型外环 | `moshi4/pyCirclize` | MIT | 原生 Matplotlib | 进化分支与外圈分类/表达热图一体化 |
| 材料 / 化学 / 地质 | 连续等值线三元相图 | `yuzie007/mpltern` | MIT | 原生 Matplotlib | 原生 Matplotlib 投影实现三组分相图与等值面 |
| 统计 / 社会科学 | ggplot2 语法多因子分面统计图 | `has2k1/plotnine` | MIT | `.draw()` 原生 Matplotlib | 声明式 `ggplot + geom + facet_grid` 组合 |
| 气象 / 海洋 / 地学 | 全球/区域投影气候等值与风场地图 | `SciTools/cartopy` | BSD-3-Clause | 原生 Matplotlib | Robinson/Lambert 投影、海岸线、经纬网 |
| 公共卫生 / 城市计算 | 分级设色地图（Choropleth）+ LISA 聚类 | `geopandas` + `pysal/splot` | BSD-3-Clause | 原生 Matplotlib | 行政区划填色 + Moran 空间自相关聚类 |
| 电子 / 物理 / 自动化 | 矢量电路原理图 / 传感器与光路框图 | `cdelker/schemdraw` | MIT | 原生 Matplotlib / SVG | 元件标准符号、矢量字号与论文曲线统一 |
| 复杂系统 / 引文分析 | 社区着色 + 中心性力导向网络图 | `networkx/networkx` | BSD-3-Clause | 原生 Matplotlib | 引文网、PPI、电网与知识图谱结构图 |

### Tier 3：导出矢量/高 DPI 进 Tavotto 毫米拼版的重型/交互模板（6 款）

| 建议新增模板 | 来源 GitHub 项目 | 许可证 | 交接 Tavotto 方式 | 适用场景 |
| --- | --- | --- | --- | --- |
| 3D CFD 流场切片 + 流管 + 等值面离屏图 | `pyvista/pyvista` | MIT | 离屏高 DPI PNG / SVG | 气动外形、有限元应力、医学体渲染 |
| 亿级点云 / 轨迹零遮挡光栅图 | `holoviz/datashader` + `holoviews` | BSD-3-Clause | Matplotlib 后端或高 DPI PNG | 百万级单细胞 UMAP、天文星表、轨迹密度 |
| 平行坐标 / 多级桑基 / 3D 交互转静态图 | `plotly/plotly.py` | MIT | `kaleido` 导出 PDF / SVG | 超参数搜索平行坐标、多级转化流向 |
| 探索式交互统计图转静态矢量 | `vega/altair` + `JetBrains/lets-plot` | BSD-3 / MIT | 导出 PDF / SVG | 从笔记本探索平滑转投稿图 |
| 代码生成系统 / 智能体架构图 | `mingrammer/diagrams` | MIT | 导出 SVG / PNG（需 Graphviz） | 计算机系统、分布式与多智能体架构图 |
| 数学机理关键帧与学术答辩动画帧 | `ManimCommunity/manim` | MIT | 导出高分静态帧 / SVG | 几何推导、张量变换示意图与补充视频 |

### 明确隔离 / 不直接拷入源码的 4 项（许可证红线）

1. **`y-sunflower/pypalettes`（GPL-3.0）**：强传染许可且上游色板混合许可；仅允许用户在个人环境按需安装，严禁将色板源码拷入本仓（已用自建 MIT 顶刊色板 `palettes.py` + MIT `cmcrameri` 替代）。
2. **`igraph/python-igraph`（GPL-2.0）**：强传染许可；仅允许用户侧可选独立安装，常规网络图由 BSD-3 的 `networkx` 覆盖。
3. **`rougier/scientific-visualization-book`（CC-BY-NC-SA-4.0）**：书稿含非商业条款；严禁直接复制书稿代码或插图，仅作视觉设计原则参考。
4. **`Tavotto/Tavotto`（AGPL-3.0-only + `TRADEMARKS.md`）**：不拷入源码、不冒用官方商标，已通过本机未修改 Sidecar 进程安全嵌入右侧栏。
