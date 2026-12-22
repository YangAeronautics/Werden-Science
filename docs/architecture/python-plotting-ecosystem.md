# Python 科研绘图开源生态调研与许可证核验清单（48 个 GitHub 项目）

> **调研与取证日期**：2026-12-07。
> **核验渠道**：GitHub REST API（`gh api repos/{owner}/{repo}`）与原始许可证正文抽样核对（`gh api repos/{owner}/{repo}/contents/{LICENSE*}`）。
> **配套可执行库**：本清单对应随子插件发布的 Python 绘图库 [python/werden_plot/](../../packages/experiment/figure-studio/python/werden_plot/README.md) 与 DSH 子插件 [packages/experiment/figure-studio/](../../packages/experiment/figure-studio/README.md)。
>
> **合规提示**：正式分发前须固定版本，复核代码、传递依赖、字体、模板与内置数据的许可条款；Copyleft（AGPL-3.0 / GPL-3.0 / GPL-2.0）与非商业/禁衍生（CC-BY-NC-SA-4.0、`Vivid Personal Non-Commercial 1.0`）项目严禁将源码、提示词或专有色表直接合入本仓 MIT 代码。

---

## 1. 分类总览与与 Tavotto 的协同策略

| 分类 | 代表开源项目 | 与 Tavotto 的协同路径 |
| --- | --- | --- |
| 核心底座 & 期刊主题 | `matplotlib`, `SciencePlots`, `cnsplots`, `pubfig`, `UltraPlot`, `Aquarel` | **原生图内编辑**：直接输出标准 Matplotlib `Figure`，Tavotto 双击即可在画布上逐元素修改 |
| 统计分布 & 显著性 | `seaborn`, `statannotations`, `PtitPrince`, `UpSetPlot`, `matplotlib-venn`, `joypy`, `PyWaffle`, `ArviZ`, `corner.py`, `mplfinance` | **原生图内编辑**：底层均为 Matplotlib `Axes` |
| 图形语法 | `plotnine`, `Lets-Plot` | `plotnine` 调 `.draw()` 获原生 Figure；`Lets-Plot` 导出 SVG/PDF 进 Tavotto 拼版 |
| 生物信息 & 复合热图 | `Marsilea`, `pyCirclize` | **原生图内编辑**：基于 Matplotlib 复合面板与极坐标 |
| 特殊坐标系 & 标签避让 | `adjustText`, `brokenaxes`, `mpltern` | **原生图内编辑**：直接作为 Matplotlib 投影或后处理钩子 |
| 科学色带与色板 | `cmcrameri`（MIT）, `PyPalettes`（GPL-3.0，仅用户侧可选） | 直接注册为 Matplotlib colormap |
| 机器学习可解释与诊断 | `SHAP`, `Yellowbrick` | **原生图内编辑**：Matplotlib 后端输出 |
| 交互式与亿级大数据 | `Vega-Altair`, `Plotly.py`, `Bokeh`, `HoloViews`, `hvPlot`, `Datashader`, `pyecharts` | `HoloViews` 可切 Matplotlib 后端；其余导出矢量 PDF/SVG 进 Tavotto 拼版 |
| 3D / CFD / 工程实时 | `PyVista`, `VisPy`, `PyQtGraph` | 离屏导出高 DPI PNG/SVG 进 Tavotto 加比例尺、放大框与 `(a)(b)` 角标 |
| 地理空间制图 | `Cartopy`, `GeoPandas`, `splot` | **原生图内编辑**：标准 Matplotlib 投影 Axes |
| 网络拓扑与机理示意图 | `NetworkX`, `python-igraph`（GPL-2.0）, `Schemdraw`, `Diagrams`, `Manim` | `NetworkX` / `Schemdraw` 原生 Matplotlib；`Diagrams` / `Manim` 导出矢量帧进 Tavotto |
| 科研图可视化排版器 | `Tavotto`（AGPL-3.0-only） | **未修改的外部进程**。已安装的本机 `tavotto` 优先；没有可用安装时，`@werden-science/dsh-figure-studio` 把官方 PyPI 包装进 `<UserScienceRoot>/.werden/runtimes/tavotto`，再嵌入右侧详情栏。源码不进本仓。 |

---

## 2. 48 个 GitHub 开源 Python 绘图项目核验清单

> **安装实测状态说明**：本机已实测安装并运行 `matplotlib==3.11.2`、`numpy==2.5.5`、`tavotto==0.21.3`（以及 `werden-plot` 28 类内置图表）；表中其余可选第三方库未在本机默认环境全部预装，标记为「未全量预装，按需 `pip install` 启用对应适配器」。

| 项目（仓库链接） | ★ Stars | 可借鉴之处 / 核心能力 | 使用边界 | 许可结论与依据 | 证据等级 | 接入分类 / Tavotto 兼容 |
| --- | ---: | --- | --- | --- | --- | --- |
| [matplotlib/matplotlib](https://github.com/matplotlib/matplotlib) | 23,620 | Python 科研绘图绝对底座，完整 Figure/Axes 与真矢量 PDF/SVG 渲染 | 宽松许可，允许商用与再分发，保留版权声明 | PSF-based Matplotlib License（[LICENSE/LICENSE](https://github.com/matplotlib/matplotlib/blob/main/LICENSE/LICENSE)） | 许可原文核对；本机已安装实测 | 核心必需依赖 / 原生 Matplotlib |
| [mwaskom/seaborn](https://github.com/mwaskom/seaborn) | 14,140 | 高级统计分布、回归、小提琴、分面联合图 | 允许商用与再分发，保留 BSD-3 声明 | BSD-3-Clause（[GitHub API](https://github.com/mwaskom/seaborn)） | 仓库元数据核对；可选安装 | 可直接接入 / 原生 Matplotlib |
| [garrettj403/SciencePlots](https://github.com/garrettj403/SciencePlots) | 9,461 | 学术论文最流行的 Matplotlib 期刊样式表（science/ieee/nature/cjk） | 允许商用与再分发；无 TeX 环境需叠加 `no-latex` | MIT（[GitHub API](https://github.com/garrettj403/SciencePlots)） | 仓库元数据核对；可选安装 | 可直接接入 / 原生 Matplotlib |
| [faridrashidi/cnsplots](https://github.com/faridrashidi/cnsplots) | 739 | Cell/Nature/Science 风格科研图表（生存、火山、生信、ML 评估） | 允许商用，保留 BSD-3 声明 | BSD-3-Clause（[GitHub API](https://github.com/faridrashidi/cnsplots)） | 仓库元数据核对；可选安装 | 可直接接入 / 原生 Matplotlib |
| [Galaxy-Dawn/pubfig](https://github.com/Galaxy-Dawn/pubfig) | 84 | 期刊栏宽感知的统计图（ECDF/QQ/Bland-Altman/校准曲线）与规范导出 | 允许商用，保留 MIT 声明 | MIT（[GitHub API](https://github.com/Galaxy-Dawn/pubfig)） | 仓库元数据核对；可选安装 | 可直接接入 / 原生 Matplotlib |
| [Ultraplot/UltraPlot](https://github.com/Ultraplot/UltraPlot) | 348 | ProPlot 活跃维护继任者，极简多子图布局、共享色条与自动编号 | 允许商用，保留 MIT 声明 | MIT（[GitHub API](https://github.com/Ultraplot/UltraPlot)） | 仓库元数据核对；可选安装 | 可直接接入 / 原生 Matplotlib |
| [proplot-dev/proplot](https://github.com/proplot-dev/proplot) | 1,148 | 经典多子图 Matplotlib 封装 | 允许商用；与新版 Matplotlib 3.9+ 存在兼容性问题，推荐用 UltraPlot | MIT（[GitHub API](https://github.com/proplot-dev/proplot)） | 仓库元数据核对；未安装实测 | 仅供参考 / 原生 Matplotlib |
| [lgienapp/aquarel](https://github.com/lgienapp/aquarel) | 876 | 轻量 Matplotlib 主题与 JSON 样式模板引擎 | 允许商用，保留 MIT 声明 | MIT（[GitHub API](https://github.com/lgienapp/aquarel)） | 仓库元数据核对；可选安装 | 可直接接入 / 原生 Matplotlib |
| [rougier/scientific-visualization-book](https://github.com/rougier/scientific-visualization-book) | 11,755 | Nicolas Rougier 开源科研可视化高阶技法与案例 | **书稿受 CC-BY-NC-SA-4.0 非商业限制**；未经授权不得将书稿内容复制到付费产品，仅作设计思路参考 | CC-BY-NC-SA-4.0（[LICENSE.txt](https://github.com/rougier/scientific-visualization-book/blob/master/LICENSE.txt)） | 许可原文核对；非安装包 | 仅供参考 / 原生 Matplotlib |
| [yjz211/vivid-illustration-skill](https://github.com/yjz211/vivid-illustration-skill) | 1,213 | 科研数据图与架构图 AI Skill（任务分流表、双基调与高表现力复合图构想参考） | **个人非商业且禁衍生二次开发许可**；本仓未复制其任何源码、提示词、SVG 资产或私有色表，仅对公有统计/几何图型概念进行 100% 独立净室 MIT 实现 | Vivid Personal Non-Commercial License 1.0（[LICENSE](https://github.com/yjz211/vivid-illustration-skill/blob/main/LICENSE)） | 许可原文核对；未安装 | 仅概念参考 / 净室独立实现 |
| [has2k1/plotnine](https://github.com/has2k1/plotnine) | 4,787 | Python 版 ggplot2 图形语法，图层组合与分面极强 | 允许商用，保留 MIT 声明 | MIT（[GitHub API](https://github.com/has2k1/plotnine)） | 仓库元数据核对；可选安装 | 可直接接入 / `.draw()` 原生 Matplotlib |
| [JetBrains/lets-plot](https://github.com/JetBrains/lets-plot) | 1,777 | JetBrains 跨平台图形语法，支持统计与地图 | 允许商用，保留 MIT 声明 | MIT（[GitHub API](https://github.com/JetBrains/lets-plot)） | 仓库元数据核对；可选安装 | 可直接接入 / 导出 PDF/SVG |
| [trevismd/statannotations](https://github.com/trevismd/statannotations) | 865 | 自动计算统计检验并在 Seaborn 图表绘制显著性星号括号 | 允许商用，保留 MIT 声明 | MIT（[LICENSE](https://github.com/trevismd/statannotations/blob/master/LICENSE)） | 许可原文核对；可选安装 | 可直接接入 / 原生 Matplotlib |
| [pog87/PtitPrince](https://github.com/pog87/PtitPrince) | 325 | 云雨图（Raincloud：半小提琴 + 箱线 + 散点）参考实现 | 允许商用；`werden_plot` 亦内置无额外依赖的纯 Matplotlib 实现 | MIT（[GitHub API](https://github.com/pog87/PtitPrince)） | 仓库元数据核对；可选安装 | 可直接接入 / 原生 Matplotlib |
| [jnothman/UpSetPlot](https://github.com/jnothman/UpSetPlot) | 384 | 多集合交集 UpSet 矩阵图，替代 4 集合以上韦恩图 | 允许商用，保留 BSD-3 声明 | BSD-3-Clause（[LICENSE](https://github.com/jnothman/UpSetPlot/blob/master/LICENSE)） | 许可原文核对；可选安装 | 可直接接入 / 原生 Matplotlib |
| [konstantint/matplotlib-venn](https://github.com/konstantint/matplotlib-venn) | 576 | 面积加权 2/3 集合韦恩图与欧拉图 | 允许商用，保留 MIT 声明 | MIT（[GitHub API](https://github.com/konstantint/matplotlib-venn)） | 仓库元数据核对；可选安装 | 可直接接入 / 原生 Matplotlib |
| [leotac/joypy](https://github.com/leotac/joypy) | 609 | 层叠山脊密度图（Ridgeline / Joyplot） | 允许商用，保留 MIT 声明 | MIT（[GitHub API](https://github.com/leotac/joypy)） | 仓库元数据核对；可选安装 | 可直接接入 / 原生 Matplotlib |
| [gyli/PyWaffle](https://github.com/gyli/PyWaffle) | 606 | 华夫饼方格占比图（清晰替代饼图） | 允许商用，保留 MIT 声明 | MIT（[GitHub API](https://github.com/gyli/PyWaffle)） | 仓库元数据核对；可选安装 | 可直接接入 / 原生 Matplotlib |
| [arviz-devs/arviz](https://github.com/arviz-devs/arviz) | 1,875 | 贝叶斯 MCMC 诊断、后验分布与森林图 | 允许商用，保留 Apache-2.0 声明 | Apache-2.0（[GitHub API](https://github.com/arviz-devs/arviz)） | 仓库元数据核对；可选安装 | 可直接接入 / 原生 Matplotlib |
| [dfm/corner.py](https://github.com/dfm/corner.py) | 582 | 高维参数空间二维联合后验角落图（Corner Plot） | 允许商用，保留 BSD-2 声明 | BSD-2-Clause（[GitHub API](https://github.com/dfm/corner.py)） | 仓库元数据核对；可选安装 | 可直接接入 / 原生 Matplotlib |
| [matplotlib/mplfinance](https://github.com/matplotlib/mplfinance) | 4,478 | 金融与高密度时序 OHLC / 成交量官方扩展 | 允许商用，保留 Matplotlib 许可声明 | PSF-based Matplotlib License（[LICENSE](https://github.com/matplotlib/mplfinance/blob/master/LICENSE)） | 许可原文核对；可选安装 | 可直接接入 / 原生 Matplotlib |
| [Marsilea-viz/marsilea](https://github.com/Marsilea-viz/marsilea) | 333 | 声明式复合多面板图（复杂注释热图、单细胞多组学、OncoPrint、序列徽标） | 允许商用，保留 MIT 声明 | MIT（[GitHub API](https://github.com/Marsilea-viz/marsilea)） | 仓库元数据核对；可选安装 | 可直接接入 / 原生 Matplotlib |
| [moshi4/pyCirclize](https://github.com/moshi4/pyCirclize) | 1,136 | 环形可视化（Circos 图、弦图 Chord、进化树、雷达图） | 允许商用，保留 MIT 声明 | MIT（[GitHub API](https://github.com/moshi4/pyCirclize)） | 仓库元数据核对；可选安装 | 可直接接入 / 原生 Matplotlib |
| [Phlya/adjustText](https://github.com/Phlya/adjustText) | 1,667 | 力导向自动避让 Matplotlib 重叠文本标注 | 允许商用，保留 MIT 声明 | MIT（[GitHub API](https://github.com/Phlya/adjustText)） | 仓库元数据核对；可选安装 | 可直接接入 / 原生 Matplotlib |
| [bendichter/brokenaxes](https://github.com/bendichter/brokenaxes) | 573 | Matplotlib X/Y 断轴封装，压缩跨数量级空白 | 允许商用，保留 MIT 声明 | MIT（[GitHub API](https://github.com/bendichter/brokenaxes)） | 仓库元数据核对；可选安装 | 可直接接入 / 原生 Matplotlib |
| [yuzie007/mpltern](https://github.com/yuzie007/mpltern) | 65 | 原生 Matplotlib projection 实现的三元相图 | 允许商用，保留 MIT 声明 | MIT（[GitHub API](https://github.com/yuzie007/mpltern)） | 仓库元数据核对；可选安装 | 可直接接入 / 原生 Matplotlib |
| [callumrollo/cmcrameri](https://github.com/callumrollo/cmcrameri) | 246 | Fabio Crameri 感知均匀、色盲友好科学色带（batlow/vik/lipari/romaO） | 允许商用，保留 MIT 声明 | MIT（[LICENSE.txt](https://github.com/callumrollo/cmcrameri/blob/main/LICENSE.txt)） | 许可原文核对；已集成采样色阶 | 可直接接入 / 原生 Matplotlib |
| [1313e/CMasher](https://github.com/1313e/CMasher) | 520 | 经 viscm 校验的科学感知均匀色带库（ocean/ember/amber/torch） | 允许商用，保留 BSD-3 声明 | BSD-3-Clause（[LICENSE](https://github.com/1313e/CMasher/blob/master/LICENSE)） | 许可原文核对；已集成采样色阶 | 可直接接入 / 原生 Matplotlib |
| [y-sunflower/pypalettes](https://github.com/y-sunflower/pypalettes) | 493 | 2500+ 色板集合（对标 R paletteer） | **整体 GPL-3.0 强传染许可**（且上游色板混合许可）；仅允许用户侧可选独立安装，严禁把源码或色板表拷入 MIT 仓 | GPL-3.0（[LICENSE.note](https://github.com/y-sunflower/pypalettes/blob/main/LICENSE.note)） | 许可原文核对；未安装实测 | 仅用户侧可选 / 原生 Matplotlib |
| [shap/shap](https://github.com/shap/shap) | 25,911 | ML 特征归因蜂群图、瀑布图、决策图与依赖图 | 允许商用，保留 MIT 声明 | MIT（[GitHub API](https://github.com/shap/shap)） | 仓库元数据核对；可选安装 | 可直接接入 / 原生 Matplotlib |
| [DistrictDataLabs/yellowbrick](https://github.com/DistrictDataLabs/yellowbrick) | 4,409 | scikit-learn 模型诊断可视化（残差、ROC、学习曲线、轮廓图） | 允许商用，保留 Apache-2.0 声明 | Apache-2.0（[GitHub API](https://github.com/DistrictDataLabs/yellowbrick)） | 仓库元数据核对；可选安装 | 可直接接入 / 原生 Matplotlib |
| [vega/altair](https://github.com/vega/altair) | 10,522 | Vega-Lite 声明式交互统计可视化 | 允许商用；静态矢量导出需 `vl-convert-python` | BSD-3-Clause（[GitHub API](https://github.com/vega/altair)） | 仓库元数据核对；可选安装 | 可直接接入 / 导出 PDF/SVG |
| [plotly/plotly.py](https://github.com/plotly/plotly.py) | 18,967 | 交互式 2D/3D/地图/桑基/平行坐标图 | 允许商用；静态矢量导出需 `kaleido` | MIT（[GitHub API](https://github.com/plotly/plotly.py)） | 仓库元数据核对；可选安装 | 可直接接入 / 导出 PDF/SVG |
| [bokeh/bokeh](https://github.com/bokeh/bokeh) | 20,499 | 浏览器端交互可视化与实验流数据仪表盘 | 允许商用，保留 BSD-3 声明 | BSD-3-Clause（[GitHub API](https://github.com/bokeh/bokeh)） | 仓库元数据核对；可选安装 | 可直接接入 / 导出 PDF/SVG |
| [holoviz/holoviews](https://github.com/holoviz/holoviews) | 2,921 | 数据驱动声明式可视化，支持 Matplotlib / Bokeh / Plotly 切换 | 允许商用，保留 BSD-3 声明 | BSD-3-Clause（[GitHub API](https://github.com/holoviz/holoviews)） | 仓库元数据核对；可选安装 | 可直接接入 / Matplotlib 后端原生 |
| [holoviz/hvplot](https://github.com/holoviz/hvplot) | 1,369 | pandas / xarray / dask 统一 `.hvplot()` 绘图接口 | 允许商用，保留 BSD-3 声明 | BSD-3-Clause（[GitHub API](https://github.com/holoviz/hvplot)） | 仓库元数据核对；可选安装 | 可直接接入 / 导出 PDF/SVG |
| [holoviz/datashader](https://github.com/holoviz/datashader) | 3,574 | 百万至十亿级点云与轨迹无遮挡失真光栅化渲染 | 允许商用，保留 BSD-3 声明 | BSD-3-Clause（[GitHub API](https://github.com/holoviz/datashader)） | 仓库元数据核对；可选安装 | 可直接接入 / 导出 PDF/SVG |
| [pyecharts/pyecharts](https://github.com/pyecharts/pyecharts) | 15,788 | ECharts Python 绑定，适合汇报大屏与行政区划地图 | 允许商用，保留 MIT 声明 | MIT（[GitHub API](https://github.com/pyecharts/pyecharts)） | 仓库元数据核对；可选安装 | 可直接接入 / 导出 PDF/SVG |
| [pyvista/pyvista](https://github.com/pyvista/pyvista) | 3,896 | VTK 3D 科学网格、CFD 流场、有限元云图与体积渲染 | 允许商用；离屏导出需 VTK 运行时 | MIT（[GitHub API](https://github.com/pyvista/pyvista)） | 仓库元数据核对；可选安装 | 可直接接入 / 导出高 DPI 进 Tavotto |
| [vispy/vispy](https://github.com/vispy/vispy) | 3,610 | OpenGL GPU 加速实时 2D/3D 科学可视化 | 允许商用，保留 BSD-3 声明 | BSD-3-Clause（[LICENSE.txt](https://github.com/vispy/vispy/blob/main/LICENSE.txt)） | 许可原文核对；可选安装 | 可直接接入 / 导出图像 |
| [pyqtgraph/pyqtgraph](https://github.com/pyqtgraph/pyqtgraph) | 4,452 | 极速科学仪器波形与工程 GUI 绘图 | 允许商用（需注意所选 Qt 绑定本身许可） | MIT（[LICENSE.txt](https://github.com/pyqtgraph/pyqtgraph/blob/master/LICENSE.txt)） | 许可原文核对；可选安装 | 可直接接入 / 导出图像 |
| [SciTools/cartopy](https://github.com/SciTools/cartopy) | 1,631 | 气象、海洋与地球科学地图投影（原生 Matplotlib） | 允许商用，保留 BSD-3 声明（依赖 PROJ/GEOS） | BSD-3-Clause（[GitHub API](https://github.com/SciTools/cartopy)） | 仓库元数据核对；可选安装 | 可直接接入 / 原生 Matplotlib |
| [geopandas/geopandas](https://github.com/geopandas/geopandas) | 5,325 | 地理空间矢量数据与分级设色地图 | 允许商用，保留 BSD-3 声明 | BSD-3-Clause（[GitHub API](https://github.com/geopandas/geopandas)） | 仓库元数据核对；可选安装 | 可直接接入 / 原生 Matplotlib |
| [pysal/splot](https://github.com/pysal/splot) | 102 | 空间计量自相关与 LISA 聚类图 | 允许商用，保留 BSD-3 声明 | BSD-3-Clause（[GitHub API](https://github.com/pysal/splot)） | 仓库元数据核对；可选安装 | 可直接接入 / 原生 Matplotlib |
| [networkx/networkx](https://github.com/networkx/networkx) | 17,446 | 复杂网络建模、图算法与拓扑绘制 | 允许商用，保留 BSD-3 声明 | BSD-3-Clause（[LICENSE.txt](https://github.com/networkx/networkx/blob/main/LICENSE.txt)） | 许可原文核对；可选安装 | 可直接接入 / 原生 Matplotlib |
| [igraph/python-igraph](https://github.com/igraph/python-igraph) | 1,469 | C 内核高性能大规模复杂网络布局与绘制 | **GPL-2.0 强传染许可**；仅允许用户侧可选外部安装，严禁内嵌源码 | GPL-2.0（[GitHub API](https://github.com/igraph/python-igraph)） | 仓库元数据核对；未安装实测 | 仅用户侧可选 / 原生 Matplotlib |
| [cdelker/schemdraw](https://github.com/cdelker/schemdraw) | 293 | 矢量电路原理图、信号流图、逻辑门与实验框图 | 允许商用，保留 MIT 声明 | MIT（[GitHub API](https://github.com/cdelker/schemdraw)） | 仓库元数据核对；可选安装 | 可直接接入 / 原生 Matplotlib & SVG |
| [mingrammer/diagrams](https://github.com/mingrammer/diagrams) | 42,843 | 代码即系统架构图（Diagram as Code） | 允许商用；需系统安装 Graphviz | MIT（[GitHub API](https://github.com/mingrammer/diagrams)） | 仓库元数据核对；可选安装 | 可直接接入 / 导出 PDF/SVG |
| [ManimCommunity/manim](https://github.com/ManimCommunity/manim) | 43,590 | 数学与机理动画引擎（3Blue1Brown 社区版） | 允许商用；动画渲染需 Cairo + FFmpeg | MIT（[GitHub API](https://github.com/ManimCommunity/manim)） | 仓库元数据核对；可选安装 | 可直接接入 / 导出矢量帧 |
| [Tavotto/Tavotto](https://github.com/Tavotto/Tavotto) | 790 | Matplotlib 图内双击编辑、毫米级多图拼版、期刊规范预检与矢量导出 | **AGPL-3.0-only + TRADEMARKS.md**；以未修改的官方进程运行。本机已有安装则直接用；否则把 PyPI 上的 `tavotto[worker]==0.21.3` 装进数据目录运行时。源码不进本仓，也不冒用官方商标。经右侧栏 iframe 嵌入 | AGPL-3.0-only（[LICENSE](https://github.com/Tavotto/Tavotto/blob/main/LICENSE)） | 许可原文与 API 核对；本机 `v0.21.3` 已安装实测 | 官方运行时 Sidecar / 右侧栏完整嵌入 |
