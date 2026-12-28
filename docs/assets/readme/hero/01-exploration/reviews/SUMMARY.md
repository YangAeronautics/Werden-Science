# Werden Science · README Hero 20 张候选 · 三审合并结论

审查：`facts`（品牌与事实，17 pass / 3 warn / 0 fail）、`fit`（项目实际契合）、`visual`（审美与可读性）。
综合分 = fit 与 visual 的算术平均（并非最终裁决；facts 为 warn 的候选不建议直接选）。

| # | 风格族 | 候选 | facts | fit | visual | 均值 | 主要问题 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| #06 | deep-space | Glass Lab Canvas | pass | 7.0 | 7.6 | 7.3 |  |
| #05 | deep-space | Research Constellation | pass | 6.3 | 7.5 | 6.9 |  |
| #13 | type-graphic | Marginalia — Didone Editorial | pass | 4.9 | 8.9 | 6.9 |  |
| #08 | deep-space | Data Ridgeline | pass | 5.8 | 7.5 | 6.65 |  |
| #16 | type-graphic | Grid Manifest — Swiss Constructivist | pass | 5.2 | 8.1 | 6.65 |  |
| #14 | type-graphic | Quiet Orbit — Minimal Geometry | pass | 4.0 | 8.6 | 6.3 |  |
| #07 | deep-space | Orbital Wordmark | pass | 4.6 | 6.8 | 5.7 |  |
| #02 | night-landscape | 月夜墨岭 · Moonlit Ink Peaks | pass | 3.0 | 8.0 | 5.5 |  |
| #11 | paper-editorial | Ink-Wash Horizon | pass | 2.4 | 8.2 | 5.3 |  |
| #19 | surreal-material | Star Trails / 星轨与光绘 | pass | 2.5 | 8.0 | 5.25 |  |
| #04 | night-landscape | 青绿云海 · Verdigris Cloud Sea | pass | 2.3 | 8.1 | 5.2 |  |
| #20 | surreal-material | Night Lake / 水粉夜湖 | pass | 2.2 | 8.1 | 5.15 |  |
| #10 | paper-editorial | Naturalist's Plate: Ginkgo biloba | pass | 1.5 | 8.5 | 5.0 |  |
| #15 | type-graphic | Aureate — Black & Gold Engraving | pass | 2.0 | 7.9 | 4.95 |  |
| #01 | night-landscape | 星河夜山 · Starlit Ridges | pass | 2.8 | 7.0 | 4.9 |  |
| #03 | night-landscape | 极光雪岭 · Aurora Snow Ridge | pass | 2.5 | 7.3 | 4.9 |  |
| #17 | surreal-material | Prism Study / 玻璃棱镜 | pass | 2.0 | 7.3 | 4.65 |  |
| #12 | paper-editorial | The Scholar's Working Notebook | warn | 4.3 | 7.7 | 6.0 | Logo 右弧上段被重绘成灰色（实测约 RGB 106,132,158）并向纸色渐隐，官方的浅蓝渐变断裂；在 920px 宽预览中右半环很淡，观感接近缺半边。需将右弧重绘为官方浅蓝渐变。 |
| #09 | paper-editorial | The Research Lifecycle, Surveyed | warn | 2.0 | 9.0 | 5.5 | 将研究过程表述为 01 LITERATURE → 02 MATH → 03 EXPERIMENTS → 04 REVIEW 的线性四步「RESEARCH LIFECYCLE」：README 没有此流程；README 写的是协调者并行调度 literature、ideation、math、experiments 等专家并有独立 blind review（L16、L44–L56、L89–L104、L1 |
| #18 | surreal-material | Paper Ridge / 纸雕山脊 | warn | 2.2 | 7.8 | 5.0 | Logo 右弧上段被重绘成近纸色的浅灰（实测约 RGB 189,200,205）并与纸纹相融；920px 宽预览下右半环若隐若现，观感接近缺半边/掉色。需恢复官方浅蓝右弧的对比。 |

## 三审的 top 与要点

- **facts 清洁推荐**：#01, #02, #03, #04, #05, #06, #07, #08, #10, #11, #13, #14, #15, #16, #17, #19, #20
- **facts 硬伤**：[]
- **fit top**：#06, #05, #08, #16, #13；bottom：#09, #10, #15, #17, #18
- **fit 摘要**：20 张均具备品牌元素且完成度不低，但没有一张完整呈现真实工作台、总控＋多角色并行、核心科研能力与原生 DSH 插件；它们只是品牌概念主视觉，Top 5 仅属相对排序。首选 06（最贴合证据与研究者掌控的叙事），05、08、16、13 为相对次选，均不应称作真实产品截图。09 的单向 research lifecycle 与项目 构想→证据→实验→质疑 闭环冲突，风险最高；10 是无关植物图版，15 的黑金奢华背离开源与低门槛，17、18 缺少研究针对性，建议不采用。
- **visual top**：#09, #13, #14, #10, #11
- **visual 摘要**：20 张原图缩到 920×575 后，主字标与标语均可读、拼写正确、无伪文字；差距在字重/对比余量与质感。纯视觉 Top5：09、13、14、10、11；审美首选 09（其四步流程标签的事实风险见 fit 审，若不能改则选 13，求稳选 14）。最值得改：模型重绘 logo 的保真（18/12/20/10 最明显）、8–10px 微型字与 TYPE STUDY/PLATE 自指标签、01 细字压星点、15 标语尾部压金线、18 字标白色缺口；06 胶囊低对比、16 蓝块与底部卖点字过小。

## 交叉结论（lead）

- 契合与审美共同靠前的：**#06、#05、#08、#16、#14**；其中 #09 审美最高但 facts/fit 流程标签有实质冲突。
- facts 唯一硬伤集中在 **#09**（把研究生命周期画成「文献→数学→实验→评审」单向流程，漏「构想」且 README 无此流程）与 **#12 / #18**（logo 右弧发灰近缺半边）。
- 全部候选的 wordmark、标语逐字正确、920px 可读；均无伪文字错字。

## 精修提醒（被选中后）

- 仍需用户选定方向。选定后把硬伤修掉：改 09 标签为中性/放回 README 的四阶段，或 12/18 的 logo 重画。
- 生成式 logo 是参照官方 PNG 的近似复绘（不是矢量级一致）；最终成品应据此审查。