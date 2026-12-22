---
name: medical-epi-stats
description: 医学老年队列正式纵向/跨队列统计建模引擎：SAP 冻结校验、离散时间风险 cloglog/Cox 主模型、绝对风险差 rd_per_100 含 95%CI、死亡竞争风险敏感性分析、非线性剂量反应、替代截断值、跨队列外部验证与逆方差加权合并 I2、脱敏三线表输出。
license: MIT
version: 1.1.0
when-to-use: 当需要在已冻结 SAP 与研究者确认后，对医学队列执行正式纵向或跨队列确认性统计建模并产出脱敏三线表时加载。
---

# 医学队列正式统计建模（medical-epi-stats）

## 前置条件（硬性）

1. **SAP 已冻结**：`--sap` JSON 中必须 `locked == true`，否则脚本直接报错非 0 退出，绝不在未冻结状态下建模；
2. **研究者已确认选题**（由总控把关）；
3. **留出验证集已锁定**（由 `aging_cohort_cli.py lock-holdout` 写入的不可变锁），正式建模不得使用已锁分集做探索；
4. **工作区隔离**：调用脚本、SAP、分析底表与输出统一写入当前课题的 `topics/<topic-slug>/work/` 目录，与 `.werden/`、`objects/`、`library/` 物理分隔。

## 调用方式

```bash
python skills/medical-epi-stats/scripts/epi_formal_models.py \
  --sap <UserScienceRoot>/topics/<topic-slug>/work/sap.json \
  --discovery-csv <UserScienceRoot>/topics/<topic-slug>/work/discovery.csv \
  --validation-csv <UserScienceRoot>/topics/<topic-slug>/work/validation.csv \
  --out-json <UserScienceRoot>/topics/<topic-slug>/work/formal-results.json \
  --out-table-csv <UserScienceRoot>/topics/<topic-slug>/work/table3.csv \
  --out-table-md <UserScienceRoot>/topics/<topic-slug>/work/table3.md
```

- `--validation-csv` 可选（如外部验证队列 SHARE）。
- 纯 Python 3 标准库即可运行（可选 numpy/scipy/statsmodels；若本机存在 `Rscript` 会在输出 JSON 中标注 `r_available: true`，否则 `false`，`runtime` 如实标注为 `"python"`）。

## 统计内容

### 主模型（离散时间风险 cloglog / Cox）
- 离散时间风险模型：`cloglog` 链接 `h = 1 - exp(-exp(β'z))`，等价于离散时间 Cox 比例风险模型；
- 协变量：基线年龄、性别、教育、经济（自动使用数据中真实存在的列；若 `sap.covariates` 为列表则仅用其中在表头存在的列），`sample_weight` 抽样权重在表头存在时默认启用（`sap.use_sample_weight: false` 可关闭）；
- 真实输出：`n_total`、`n_events`、`hr`、`ci_low`、`ci_high`、`p_value`；
- **随访期每百人绝对风险差 `rd_per_100`**：标准人群/样本内反事实预测（暴露=1 vs 暴露=0）之差 × 100，并给出 95% CI（Delta 法或 bootstrap）。

### 敏感性分析
- **死亡竞争风险**：区分“新发失能/共病”事件与“随访死亡”竞争事件，报告竞争风险下的主效应（Fine-Gray 类加权近似或原因别风险模型对比）；
- **剂量-反应非线性**：二次项/样条项检验（似然比检验或 Wald 检验），报告 `p_nonlinear`；
- **替代截断值**：按 SAP 指定的替代切点（未指定则取中位数）复核方向一致性。

### 跨队列外部验证（提供 `--validation-csv` 时）
- 在发现队列（如 CHARLS）建模，在外部验证队列（如 SHARE）验证；
- 双队列逆方差加权合并 **`pooled_hr`**，并计算异质性 **`I2`**；
- 报告两队列 `hr` 与 `pooled_hr`、`I2`、`p_heterogeneity`。

## 输出（脱敏）
- `--out-json`：完整统计结果 JSON（含 `runtime`、`r_available`、主模型、敏感性、外部验证、`pooled_hr`、`I2`）；
- `--out-table-csv` 与 `--out-table-md`：三线表（Table 3）CSV 与 Markdown；
- **任何 `0 < n < 5` 的单元格自动掩码为字符串 `"<5"`**（隐私安全，防止小样本可识别性泄露）。

## CLI 参数与 JSON 输入输出速查表（以 `epi_formal_models.py` 的 `argparse` 为准）

### 命令行参数（无子命令）

| flag | 必填/可选 | 类型/默认 | 说明 |
|---|---|---|---|
| `--sap` | 必填 | 路径 | 已冻结 SAP JSON（`locked: true` 才可运行） |
| `--discovery-csv` | 必填 | 路径 | 发现队列分析底表 CSV |
| `--validation-csv` | 可选 | 路径，默认 `null` | 外部验证队列分析底表 CSV（如 SHARE） |
| `--out-json` | 必填 | 路径 | 完整统计结果 JSON 输出路径 |
| `--out-table-csv` | 必填 | 路径 | 三线表 Table 3 CSV 输出路径 |
| `--out-table-md` | 必填 | 路径 | 三线表 Table 3 Markdown 输出路径 |

退出码：`0` 成功；`2` 预期阻断（stderr 打印 `{"error":"<CODE>","message":"...","detail":{...}}`，如 `SAP_NOT_LOCKED`、`INVALID_SAP`、`UNKNOWN_VARIABLE`、`INSUFFICIENT_SAMPLES`）。

### `--sap` 输入 JSON 字段

```json
{
  "locked": true,
  "exposure_col": "childhood_adversity_score",
  "outcome_col": "adl_disability",
  "exposure_wave_col": "exposure_wave",
  "outcome_wave_col": "outcome_wave",
  "baseline_disease_col": "baseline_adl_disability",
  "exposure_ref": 0,
  "covariates": ["age_years", "sex", "childhood_education_years", "body_mass_index", "smoking_status"],
  "alt_exposure_cutoff": 5,
  "use_sample_weight": true
}
```

- 必填：`locked`（须为 `true`）、`exposure_col`、`outcome_col`、`exposure_wave_col`、`outcome_wave_col`、`baseline_disease_col`；缺任一项报 `INVALID_SAP`。
- 可选：`exposure_ref`（二分类暴露参照水平，默认低值）、`covariates`（列表，仅使用表头存在的列；缺省自动识别常见基线协变量）、`alt_exposure_cutoff`（替代截断值，缺省取中位数）、`use_sample_weight`（默认 `true`，表头含 `sample_weight` 时启用）。

### `--out-json` 输出 JSON 结构示例

```json
{
  "schema": "medical-epi-formal-results",
  "version": "1.0.0",
  "generated_at": "2025-01-01T00:00:00Z",
  "runtime": "python",
  "r_available": false,
  "sap_locked": true,
  "sap": {},
  "covariates": ["age_years", "sex"],
  "discovery": {
    "status": "ok",
    "n_total": 40, "n_events": 12,
    "hr": 1.8234, "ci_low": 1.1021, "ci_high": 3.0159,
    "p_value": 0.0193,
    "rd_per_100": 12.345, "rd_ci_low": 4.1, "rd_ci_high": 20.6,
    "covariates": ["age_years", "sex"],
    "model": "discrete_time_cloglog",
    "covariate_estimates": {"sex": {"beta": 0.12, "se": 0.31}},
    "build_meta": {"time_reversal": 5, "prevalent_excluded": 3, "wave_missing": 0, "value_missing": 0},
    "competing_risk": {"status": "ok", "n_competing_deaths": 2,
      "cause_specific": {"n_total": 38, "n_events": 12, "hr": 1.9, "ci_low": 1.1, "ci_high": 3.3, "p_value": 0.02}},
    "nonlinear": {"status": "ok", "p_nonlinear": 0.31, "quadratic_beta": 0.02, "quadratic_se": 0.05},
    "alt_cutoff": {"status": "ok", "cutoff": 5, "hr": 2.1, "ci_low": 1.2, "ci_high": 3.7, "p_value": 0.008}
  },
  "validation": {"status": "ok", "n_total": 50, "n_events": 15, "hr": 1.6, "ci_low": 0.9, "ci_high": 2.8, "p_value": 0.11},
  "pooled": {"pooled_hr": 1.71, "pooled_ci_low": 1.12, "pooled_ci_high": 2.61,
             "pooled_p_value": 0.012, "I2_percent": 0.0, "Q": 0.08, "p_heterogeneity": 0.78}
}
```

### 三线表输出

`--out-table-csv` / `--out-table-md` 固定列：`Outcome, Model, n_total, n_events, HR (95%CI), P, rd_per_100 (95%CI)`；模型行依次为「主模型 (discrete time cloglog)」、竞争风险原因别模型（如有）、替代截断值（如有）、外部验证（如有）、双队列逆方差加权合并（如有）。任何 `0 < n < 5` 单元格掩码为 `"<5"`。

stdout 摘要：`{"command":"epi-formal-models","status":"ok","runtime":"python","r_available":false,"n_total":40,"n_events":12,"hr":1.8234,"rd_per_100":12.345,"pooled_hr":1.71,"I2":0.0,"out_json":"...","out_table_csv":"...","out_table_md":"..."}`。

## 输出自检清单

- [ ] `sap.locked == true` 已校验
- [ ] `runtime` 与 `r_available` 如实标注
- [ ] `n_total`、`n_events`、`hr`、`ci_low`、`ci_high`、`p_value`、`rd_per_100`（含 95%CI）真实计算
- [ ] 竞争风险、非线性、替代截断值、外部验证（如有）均已输出
- [ ] `pooled_hr` 与 `I2` 已计算（如有验证队列）
- [ ] 三线表 CSV/MD 中小于 5 的正整数单元格已掩码为 `"<5"`
- [ ] 无伪常数、无本机绝对路径
- [ ] 正式 `experiment` 对象（`werden_experiment_*`）与 `table` 对象（`werden_table_*`）已落盘并把 `werden:<kind>/<uuid>` 写入 `werden_report_to_supervisor(artifacts)`
