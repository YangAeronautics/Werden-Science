---
name: medical-mvp-pilot
description: 医学队列 T0-T3 四级递进试跑、留出验证集硬锁、BH-FDR 多重检验校正、阴性全留痕与六维《选题建议书》规范。
license: MIT
version: 1.1.0
when-to-use: 当需要对医学候选研究问题进行真实队列可行性核验与多轮分层试跑筛选时加载。
---

# 医学 MVP 分层试跑（medical-mvp-pilot）

## 目标

在**不动用已锁定留出验证集**的前提下，用确定性脚本对 `idea` 候选池做 T0–T3 四级递进试跑，统一 BH-FDR 校正，100% 保留阴性结果，产出六维《选题建议书》供研究者拍板是否进入正式确认性实验。

## 一、留出集硬锁（试跑前先检，命中即停）

试跑第一步读取 `--lock-file`（由 `aging_cohort_cli.py lock-holdout` 写入的不可变锁）：

- 若当前 `--cohort-wave` 已锁定 → 立即 stdout 输出 `HOLDOUT_LOCKED` 并以**非 0 退出**；
- 若任何候选 `holdout` / `cohort_wave` / `cohortWave` 字段请求的分集在锁中 → 立即 `HOLDOUT_LOCKED` 非 0 退出；
- 锁文件支持多条累加、不允许删除；formal 确认性分析前不得查看已锁定分集结局。

## 二、调用确定性试跑脚本

```bash
python skills/medical-mvp-pilot/scripts/mvp_pilot_runner.py \
  --input <UserScienceRoot>/topics/<topic-slug>/work/sim_cohort.csv \
  --lock-file <UserScienceRoot>/topics/<topic-slug>/work/holdout-lock.json \
  --cohort-wave CHARLS:4 \
  --candidates <UserScienceRoot>/topics/<topic-slug>/work/candidates.json \
  --out-ledger <UserScienceRoot>/topics/<topic-slug>/work/pilot-ledger.json \
  --out-report <UserScienceRoot>/topics/<topic-slug>/work/pilot-report.md
```

- 仅依赖 **Python 3 标准库**（可选 numpy/scipy/statsmodels：有则优先用 scipy 求 t/χ² 分布 p 值，无则用内置纯 Python 牛顿迭代求解离散时间风险 cloglog/logistic 模型与正规方程迭代 p 值，绝不崩溃、绝不输出伪造常数）。
- 工作区隔离：脚本、候选 JSON、试跑台账与建议书统一写到当前课题的 `topics/<topic-slug>/work/` 目录，与 `.werden/`、`objects/`、`library/` 物理分隔。

## 三、T0–T3 四级递进试跑

### T0 可行性核验
- 变量存在性：`exposure_col`/`outcome_col`/`outcome_wave_col`/`exposure_wave_col`/`baseline_disease_col` 及辅助列 `subgroup_col`/`alt_outcome_col` 须存在于真实输入表头，否则记为 `UNKNOWN_VARIABLE` 淘汰；
- 时间序：剔除 `exposure_wave >= outcome_wave`（记 `T0_time_reversal`）的记录；
- 剔除基线现患（`baseline_disease_col == 1`，记 `T0_excluded_prevalent`）；
- 有效样本量 `T0_N` 与终点事件数 `T0_events`（二分结局取值 `>=0.5` 记为事件）；`T0_N < 5` 记 `TOO_FEW_SAMPLES`；事件全 0 / 全 1、任一比较组 0 事件或低/高四分位 0 事件记 `ZERO_EVENT_UNESTIMABLE` 淘汰，**严禁硬跑回归伪造系数**。

### T1 主效应初筛
- 离散时间风险模型（cLoglog 链接 `h = 1 - exp(-exp(β'z))`，与 Cox 比例风险对应的离散时间生存模型），调整自动识别的真实基线协变量（`age_years`/`age`/`sex`/`gender`/`childhood_education_years`/`education_years`/`body_mass_index`/`bmi`/`smoking_status`）；
- 必须真实输出：`T1_N`、`T1_events`、`effect_hr`、`ci_low`、`ci_high`、`p_value`、`rd_per_100`（每百人绝对风险差，单位为每 100 人的百分点）；
- 正规方程数值求解（Newton-Raphson / IRLS 迭代，`--max-iter` 默认 60），不收敛则记录 `fit_status: "not_converged"`，不得编造系数。

### T2 分层/趋势深化
- 按 `subgroup_col`（年龄组/性别等）做亚组一致性检验（每层单独拟合 `effect_hr`、`p_value`、`ci_low`、`ci_high`；层内事件为 0 或全事件记 `zero_event_subgroup`）；
- 剂量趋势检验：对连续暴露分 3 箱后做 Cuzick 加权趋势检验，输出 `trend_p` 与 `trend_beta`（`trend_note: "cuzick_3bin"`）。

### T3 替代定义稳健性
- 用替代结局（`alt_outcome_col`）或暴露截断值（`alt_exposure_cutoff`，>= 切点为暴露）复核效应方向是否与 T1 一致；输出 `alt_definition`、`alt_effect_hr`、`alt_p_value` 与 `robust_direction`（`same` / `opposite` / `not_applicable` / `zero_event_alt`）。

## 四、多重检验校正与阴性全留痕

- 对所有进入 T1 且成功拟合的候选，统一计算 **Benjamini-Hochberg FDR `q_value`**（按 `p_value` 升序，`q_i = min_{j>=i}(p_j * m / j)` 截断在 1）；
- `--out-ledger` JSON **100% 完整保留**：所有阳性、阴性、不显著、不收敛以及 T0 被淘汰（`UNKNOWN_VARIABLE` / `ZERO_EVENT_UNESTIMABLE` / `TRUE_REVERSAL` / `TOO_FEW_SAMPLES`）的候选记录，逐条含 `status`、`stage`、`reason` 与所有可用统计量，**严禁只保留阳性结果**。

## 五、六维《选题建议书》（`--out-report` Markdown）

报告必须包含以下六维 + 人工拍板事项：

1. **临床价值**（临床与公共卫生应用价值）
2. **文献新颖性**（PECO 空白与近邻文献差异）
3. **数据可行性**（T0_N、events、变量可用性、可比性等级）
4. **效应方向稳定性**（T1 方向 vs T3 替代定义方向、T2 亚组一致性）
5. **统计稳健性**（含 `p_value` 与 BH-FDR `q_value`、置信区间、`rd_per_100`）
6. **偏倚风险**（选择偏倚、现患剔除、缺失编码处理、失访、未测混杂）
7. **需人工拍板事项**（是否进入正式确认性实验、SAP 冻结、留出集解锁申请）

## 六、CLI 参数与 JSON 输入输出速查表（以 `mvp_pilot_runner.py` 的 `argparse` 为准）

### 6.1 命令行参数（无子命令）

| flag | 必填/可选 | 类型/默认 | 说明 |
|---|---|---|---|
| `--input` | 必填 | 路径 | 分析输入表 CSV/JSON（表头须含候选所需全部列） |
| `--lock-file` | 必填 | 路径 | 留出锁 JSON（`aging_cohort_cli.py lock-holdout` 生成）；命中即 `HOLDOUT_LOCKED` |
| `--cohort-wave` | 必填 | 字符串 | 当前分集，形如 `CHARLS:4`（规范化后比较是否被锁） |
| `--candidates` | 必填 | 路径 | 候选 JSON：列表 或 `{"candidates":[...]}` |
| `--out-ledger` | 必填 | 路径 | 试跑台账 JSON 输出路径 |
| `--out-report` | 必填 | 路径 | 六维《选题建议书》Markdown 输出路径 |
| `--max-iter` | 可选 | int，默认 `60` | IRLS/ Newton 最大迭代次数 |

退出码：`0` 成功；`2` 预期阻断，且 stdout 打印 `{"error":"<CODE>","message":"...","detail":{...}}`。

### 6.2 `--candidates` 输入 JSON 字段

```json
{
  "candidates": [
    {
      "id": "CAND01",
      "question": "童年逆境与老年失能关联",
      "exposure_col": "childhood_adversity_score",
      "exposure_wave_col": "exposure_wave",
      "outcome_col": "adl_disability",
      "outcome_wave_col": "outcome_wave",
      "baseline_disease_col": "baseline_adl_disability",
      "exposure_ref": 0,
      "exposure_wave": 1,
      "outcome_wave": 4,
      "baseline_wave": 1,
      "subgroup_col": "sex",
      "alt_outcome_col": "multimorbidity",
      "alt_exposure_cutoff": 5,
      "holdout": "HRS:15"
    }
  ]
}
```

- 必填：`exposure_col`、`exposure_wave_col`、`outcome_col`、`outcome_wave_col`、`baseline_disease_col`（缺失列为 `UNKNOWN_VARIABLE`）；`id`（缺省 `CAND`）；
- 可选：`exposure_ref`（二分类参照水平，默认低值）、`exposure_wave`/`outcome_wave`（指定波次筛选，`baseline_wave` 仅记录）、`subgroup_col`、`alt_outcome_col`、`alt_exposure_cutoff`、`holdout`/`cohort_wave`/`cohortWave`（命中锁即阻断）、`question`/`name`（报告标题）。

### 6.3 `--out-ledger` 输出 JSON 结构示例

```json
{
  "schema": "mvp-pilot-ledger",
  "version": "1.0.0",
  "generated_at": "2025-01-01T00:00:00Z",
  "cohort_wave": "CHARLS:4",
  "mode": "pilot",
  "lock_file": "topics/<slug>/work/holdout-lock.json",
  "locked_holdouts": ["HRS:15"],
  "input_rows": 48,
  "covariates": ["age_years", "sex"],
  "candidates_total": 1,
  "estimated_total": 1,
  "eliminated_total": 0,
  "negative_retained": true,
  "records": [
    {
      "id": "CAND01",
      "candidate": {"exposure_col": "childhood_adversity_score"},
      "status": "estimated",
      "stage": "T1",
      "reason": null,
      "T0_N": 40, "T0_events": 12,
      "T0_excluded_prevalent": 3, "T0_time_reversal": 5,
      "fit_status": "converged",
      "T1_N": 40, "T1_events": 12,
      "effect_hr": 1.8234, "ci_low": 1.1021, "ci_high": 3.0159,
      "p_value": 0.0193, "rd_per_100": 12.345,
      "model": "discrete_time_cloglog",
      "covariates": ["age_years", "sex"],
      "T2": {"subgroups": [{"level": "1", "N": 20, "events": 6, "effect_hr": 2.1, "p_value": 0.04, "ci_low": 1.1, "ci_high": 4.0, "fit_status": "converged"}],
             "trend_p": 0.031, "trend_beta": 0.21, "trend_note": "cuzick_3bin"},
      "T3": {"alt_definition": "outcome:multimorbidity", "alt_effect_hr": 1.65, "alt_p_value": 0.05, "robust_direction": "same"},
      "q_value": 0.0193
    },
    {
      "id": "CAND02",
      "status": "eliminated",
      "stage": "T0",
      "reason": "ZERO_EVENT_UNESTIMABLE",
      "T0_N": 40, "T0_events": 0,
      "T0_excluded_prevalent": 3, "T0_time_reversal": 5,
      "unknown": null,
      "q_value": null
    }
  ]
}
```

- 失败路径（T0 `eliminated`）记录仅含 `status/stage/reason/T0_*/unknown/q_value:null`；`not_converged` 记录统计量为 `null` 且不参与 BH-FDR。
- stdout 摘要：`{"command":"mvp-pilot","status":"ok","cohort_wave":"...","candidates_total":N,"estimated_total":M,"eliminated_total":K,"ledger":"...","report":"..."}`。

## 七、输出自检清单

- [ ] 试跑前先检 `--lock-file`，命中已锁分集立即 `HOLDOUT_LOCKED` 非 0 退出
- [ ] T0 对未知字段/0 事件/时间倒置全部正确淘汰并记录
- [ ] T1 真实输出 `N`、`events`、`effect_hr`、`ci_low`、`ci_high`、`p_value`、`rd_per_100`
- [ ] T2 亚组一致性与剂量趋势检验、T3 替代定义稳健性均已输出
- [ ] 所有进入 T1 候选均得到 BH-FDR `q_value`
- [ ] ledger 完整保留全部阴性/淘汰/不收敛记录
- [ ] 报告含六维 + 人工拍板事项；无伪常数、无本机绝对路径
- [ ] 试跑脚本与产物写在 `topics/<topic-slug>/work/`；结构化 `table`/`experiment` 对象走领域工具并把 `werden:<kind>/<uuid>` 写入 `werden_report_to_supervisor(artifacts)`