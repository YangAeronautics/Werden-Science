---
name: medical-cohort-plotting
description: 医学老年队列专图技能：调用 werden-figures 的医学队列模板（timeline.cohort_waves、flow.strobe_consort、curve.rcs_dose_response）与森林图（interval.forest），从分析底表/纳排日志/formal_results.json 一键生成 Table 1 基线特征表、跨波次时间轴、STROBE 纳排流程图、HR 森林图 + 每百人绝对风险差 RD 双栏效应图，并把图表强制登记为画布可见的 figure/table 对象、在对话流内联展示主图；源数据必须绑定冻结实验结果、严禁手填数字。
license: MIT
version: 1.1.0
when-to-use: 当需要为医学老年队列研究绘制投稿级专图（时间轴/STROBE 流程图/剂量反应曲线/森林图）与 Table 1 基线特征表，并需把图表登记为画布对象与内联展示时加载。
---

# 医学队列专图（medical-cohort-plotting）

## 目标

为医学老年队列研究生成**投稿级专图与 Table 1**，且**所有图表源数据必须绑定冻结的实验结果**（`formal_results.json` / 分析底表 CSV / 纳排日志 JSON），严禁人工手填数字。生成的每张正式图与 Table 1 **必须**落为画布可见的 `figure` / `table` 对象，并在回复正文中内联展示主图。

## 角色协作

`werden-figures` 智能体调用本技能时，必须通过以下 **3 个医学队列模板** 与 **1 个通用森林图模板**：

| 模板 key | 用途 | 对应产物 |
|---|---|---|
| `timeline.cohort_waves` | 跨波次暴露—基线—随访时间轴 | `fig1_wave_timeline.svg/.png` |
| `flow.strobe_consort` | STROBE 队列纳排流程图（含人数恒等校验） | `fig2_strobe_flow.svg/.png` |
| `curve.rcs_dose_response` | 剂量-反应曲线（RCS / 二次拟合） | 剂量反应图（可选） |
| `interval.forest` | HR 森林图 + 每百人绝对风险差 RD 双栏效应图 | `fig3_forest_rd.svg/.png` |

## 调用方式（一键脚本）

```bash
python skills/medical-cohort-plotting/scripts/cohort_plots.py \
  --analytic-csv <UserScienceRoot>/topics/<topic-slug>/work/analytic.csv \
  --exclusions <UserScienceRoot>/topics/<topic-slug>/work/exclusion-log.json \
  --formal-json <UserScienceRoot>/topics/<topic-slug>/work/formal-results.json \
  --out-dir <UserScienceRoot>/topics/<topic-slug>/work/figures \
  --exposure-col childhood_adversity_score \
  --exposure-cutoff 5 \
  --timeline-baseline 2011 --timeline-exposure 2011 --timeline-outcome 2018
```

生成的产物（写入 `--out-dir`，即 `topics/<topic-slug>/work/figures/`）：

- `table1_baseline.csv` 与 `table1_baseline.md`：**Table 1 基线特征表**，按暴露组分层统计均值±SD / 频数百分比，含组间标准化均数差 **SMD**；任何 `0 < n < 5` 单元格自动脱敏为 `"<5"`；
- `fig1_wave_timeline.svg` / `.png`：跨波次暴露—基线—随访时间轴（`timeline.cohort_waves`）；
- `fig2_strobe_flow.svg` / `.png`：STROBE 队列纳排流程图（`flow.strobe_consort`），**内置上下级人数恒等校验，人数加总不守恒直接抛 `STROBE_COUNT_MISMATCH` 并非 0 退出**；
- `fig3_forest_rd.svg` / `.png`：HR 森林图 + 每百人绝对风险差 RD 双栏效应图（`interval.forest`）。

## 图表与表格强制落为画布 Object + 对话流内联出图（硬性）

生成 Table 1 基线表以及波次时间轴、STROBE 流程图、HR+RD 森林图等**正式图表后**，除保存到 `topics/<topic-slug>/work/figures/` 外，**必须**执行下列动作：

1. **登记为真实画布可见对象**：调用 `werden_object_create(kind="figure")`（每张正式图一件）与 `werden_object_create(kind="table")`（Table 1 一件），再调用对应结构化/资产工具把规范内容与资产写入——`figure` 走 `werden_figure_*` / 资产上传工具并绑定 `topics/<topic-slug>/work/figures/<文件名>.png`，`table` 走 `werden_table_*` 写入 `table1_baseline.md`/`.csv` 内容。`werden_object_create` 已免审批且自动挂载到当前问题画布节点；
2. **地址上报**：把生成的 `werden:figure/<uuid>` 与 `werden:table/<uuid>` 对象地址写入 `werden_report_to_supervisor(artifacts: [...])`，便于总控自动汇总展示；
3. **对话流内联出图**：在回复正文中使用标准 Markdown 图片语法内联展示主图（例如 `![图1 跨波次暴露—基线—随访时间轴](topics/<topic-slug>/work/figures/fig1_wave_timeline.png)`、`![图2 STROBE 队列纳排流程](topics/<topic-slug>/work/figures/fig2_strobe_flow.png)`、`![图3 HR 森林图与每百人绝对风险差 RD](topics/<topic-slug>/work/figures/fig3_forest_rd.png)`），不得只在正文里写文件路径而不出图；
4. **严禁**只留 PNG 文件不登记 `figure`/`table` 对象，也**严禁**用 `werden_object_write_file` 往 `draft/` 写自定义 `.json` 替代结构化工具；工作区脚本与中间产物只落在 `topics/<topic-slug>/work/`，与 `.werden/`、`objects/`、`library/` 物理分隔。

## 铁律

1. **源数据绑定**：所有图表的数字必须直接读自冻结的 `formal_results.json`、分析底表 CSV 与纳排日志 JSON，严禁手填；
2. **STROBE 人数恒等校验**：`flow.strobe_consort` 必须满足 `输入人数 = Σ 各排除步骤 + 最终纳入分析样本`，不守恒立即 `STROBE_COUNT_MISMATCH` 报错（非 0 退出），不得静默画图；
3. **小样本脱敏**：Table 1 与图表标注中任何 `0 < n < 5` 的分组单元格一律输出 `"<5"`；
4. **图表必须落为画布对象并内联出图**：正式图 `figure`、Table 1 `table` 对象 + `werden_report_to_supervisor(artifacts)` 地址 + 正文 Markdown 图片内联，三者缺一不可；
5. **保密**：不把 `.dta/.sav` 等原始微数据拷进交付包；所有路径只用包内相对路径或 `<UserScienceRoot>` 占位符；
6. **不伪造**：matplotlib 不可用或数据缺失时明确报错，绝不用假数出图。

## CLI 参数与 JSON 输入输出速查表（以 `cohort_plots.py` 的 `argparse` 为准）

### 命令行参数（无子命令）

| flag | 必填/可选 | 类型/默认 | 说明 |
|---|---|---|---|
| `--analytic-csv` | 必填 | 路径 | 纳排后分析底表 CSV（含 `exposure_col` 与基线协变量） |
| `--exclusions` | 必填 | 路径 | 纳排日志 JSON（需含 `strobe_steps` 或 `steps` 数组，每步含 `step`/`label`/`n`） |
| `--formal-json` | 必填 | 路径 | 正式建模结果 JSON（取 `discovery` 主模型与竞争风险/替代截断值/外部验证/合并效应量） |
| `--out-dir` | 必填 | 路径 | 输出目录（约定 `topics/<topic-slug>/work/figures`） |
| `--exposure-col` | 必填 | 字符串 | 用于 Table 1 分组的暴露列名 |
| `--exposure-cutoff` | 可选 | float，默认 `5.0` | 暴露分组切点（`>=` 为高暴露组） |
| `--timeline-baseline` | 可选 | int，默认 `2011` | 时间轴基线年份 |
| `--timeline-exposure` | 可选 | int，默认 `2011` | 时间轴暴露年份 |
| `--timeline-outcome` | 可选 | int，默认 `2018` | 时间轴结局年份 |

退出码：`0` 成功；`2` 预期阻断（stderr 打印 `{"error":"<CODE>","message":"...","detail":{...}}`，如 `STROBE_COUNT_MISMATCH`、`INVALID_EXCLUSION_LOG`、`INVALID_FORMAL_JSON`、`INPUT_NOT_FOUND`、`MATPLOTLIB_REQUIRED`）。

### `--exclusions` 输入 JSON 字段（STROBE 纳排日志，`aging_cohort_cli.py extract` 产出可直接使用）

```json
{
  "schema": "strobe-exclusion-log",
  "strobe_steps": [
    {"step": "1_person_wave_input", "label": "输入表初始 person-wave 记录数", "n": 48},
    {"step": "2_missing_wave_excluded", "label": "排除暴露/结局波次缺失记录", "n": 1},
    {"step": "3_time_reversal_excluded", "label": "排除时间倒置记录", "n": 2},
    {"step": "4_prevalent_case_excluded", "label": "排除基线现患", "n": 3},
    {"step": "5_missing_exposure_outcome_values", "label": "排除暴露/结局缺失", "n": 2},
    {"step": "6_analytic_sample", "label": "最终纳入分析样本", "n": 40}
  ]
}
```

- 恒等校验：`strobe_steps[0].n == strobe_steps[-1].n + Σ strobe_steps[1:-1].n`；`"<5"` 掩码值会跳过该项数值校验。

### `--formal-json` 输入 JSON 字段（`epi_formal_models.py` 的 `--out-json` 产物）

`cohort_plots.py` 读取：`discovery.{hr,ci_low,ci_high,p_value,rd_per_100,rd_ci_low,rd_ci_high}`、`discovery.competing_risk.cause_specific.{hr,ci_low,ci_high,p_value}`、`discovery.alt_cutoff.{hr,ci_low,ci_high,p_value}`、`validation.{hr,ci_low,ci_high,p_value,rd_per_100,rd_ci_low,rd_ci_high}`、`pooled.{pooled_hr,pooled_ci_low,pooled_ci_high,pooled_p_value}`。

### stdout 摘要 JSON 示例

```json
{
  "command": "cohort-plots",
  "status": "ok",
  "out_dir": "topics/<slug>/work/figures",
  "table1_csv": "topics/<slug>/work/figures/table1_baseline.csv",
  "table1_md": "topics/<slug>/work/figures/table1_baseline.md",
  "figures": {
    "timeline": {"svg": "topics/<slug>/work/figures/fig1_wave_timeline.svg", "png": "topics/<slug>/work/figures/fig1_wave_timeline.png", "template": "timeline.cohort_waves"},
    "strobe_flow": {"svg": "topics/<slug>/work/figures/fig2_strobe_flow.svg", "png": "topics/<slug>/work/figures/fig2_strobe_flow.png", "template": "flow.strobe_consort", "steps": 6, "count_identity_ok": true},
    "forest_rd": {"svg": "topics/<slug>/work/figures/fig3_forest_rd.svg", "png": "topics/<slug>/work/figures/fig3_forest_rd.png", "template": "interval.forest"}
  },
  "group_counts": {"low": 22, "high": 18},
  "privacy": "任何 0 < n < 5 单元格已掩码为 \"<5\""
}
```

### `--out-dir` 输出文件清单

| 文件 | 内容 |
|---|---|
| `table1_baseline.csv` / `.md` | Table 1 基线特征表（列：Characteristics、Low exposure (n=…)、High exposure (n=…)、SMD） |
| `fig1_wave_timeline.svg` / `.png` | 跨波次暴露—基线—随访时间轴 |
| `fig2_strobe_flow.svg` / `.png` | STROBE 队列纳排流程图（人数守恒校验） |
| `fig3_forest_rd.svg` / `.png` | HR 森林图（log 轴）+ 每百人绝对风险差 RD 双栏效应图 |

## 自检清单

- [ ] `table1_baseline.csv/.md` 含分组均值±SD、频数%、SMD，`0<n<5` 已掩码为 `"<5"`
- [ ] `fig1_wave_timeline.svg/.png` 来自 `timeline.cohort_waves`
- [ ] `fig2_strobe_flow.svg/.png` 来自 `flow.strobe_consort` 且人数恒等通过
- [ ] `fig3_forest_rd.svg/.png` 来自 `interval.forest`，含 HR 与 `rd_per_100`
- [ ] 图表数字与 `formal_results.json` 一致（不手填）
- [ ] Table 1 已通过 `werden_table_*` 登记为 `table` 对象，三张主图已通过 `werden_figure_*`/资产工具登记为 `figure` 对象（`werden_object_create(kind="figure"|"table")` 免审批）
- [ ] 所有 `werden:figure/<uuid>` / `werden:table/<uuid>` 地址已写入 `werden_report_to_supervisor(artifacts)`
- [ ] 回复正文已用 `![图题](topics/<topic-slug>/work/figures/<文件名>.png)` 内联展示主图
- [ ] 无本机绝对路径；无 `.dta/.sav`