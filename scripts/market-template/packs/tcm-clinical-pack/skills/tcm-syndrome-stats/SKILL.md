---
name: tcm-syndrome-stats
description: 中医辨证队列证候分组与疗效统计（0<n<5 自动脱敏、缺失码处理、率与均值差含 95%CI）、确定性只读独立复算审计与 5 项硬性错误码核查规范。
license: MIT
version: 1.0.0
when-to-use: 当需要对中医临床辨证队列执行证候分组疗效统计、生成脱敏统计表或进行独立只读质量审计时加载。
---

# 中医辨证队列证候统计与独立审计（tcm-syndrome-stats）

## 前置条件（硬性）

1. **方案已确认**：`--sap` JSON 中必须 `confirmed == true` 且锁定证候分组与疗效口径，否则脚本直接报错非 0 退出；
2. **字段真实存在**：先用 `python cli/tcm_cohort_cli.py search --concept <词>`（见 `datasets/tcm-syndrome-cohort/`）核实证候编码与四诊字段；
3. **隐私脱敏**：任何 `0 < n < 5` 的单元格必须掩码为 `"<5"`；
4. **只读审计**：统计员完成后必须由只读审计官 `tcm_auditor` 独立复算通过方可交付。

## 调用方式

```bash
# 1) 证候分组 × 疗效二分类统计（自动 <5 脱敏）
python skills/tcm-syndrome-stats/scripts/tcm_efficacy_stats.py \
  --sap <UserScienceRoot>/work/sap.json \
  --csv <UserScienceRoot>/work/tcm_cohort.csv \
  --group-col main_syndrome \
  --outcome-col outcome_improved \
  --out-json <UserScienceRoot>/work/tcm-stats.json \
  --out-table-md <UserScienceRoot>/work/tcm-table.md

# 2) 连续结局（疗效量表）组间均值差
python skills/tcm-syndrome-stats/scripts/tcm_efficacy_stats.py \
  --sap <UserScienceRoot>/work/sap.json \
  --csv <UserScienceRoot>/work/tcm_cohort.csv \
  --group-col main_syndrome \
  --outcome-col outcome_scale_score \
  --out-json <UserScienceRoot>/work/tcm-stats-continuous.json \
  --out-table-md <UserScienceRoot>/work/tcm-table-continuous.md

# 3) 独立只读审计（只读运行，不改任何文件）
python skills/tcm-syndrome-stats/scripts/tcm_audit_cli.py \
  --raw-csv <UserScienceRoot>/work/tcm_cohort.csv \
  --result-json <UserScienceRoot>/work/tcm-stats.json \
  --table-md <UserScienceRoot>/work/tcm-table.md \
  --sap <UserScienceRoot>/work/sap.json \
  [--holdout-lock <UserScienceRoot>/work/holdout-lock.json] \
  [--pilot-ledger <UserScienceRoot>/work/pilot-ledger.json] \
  --out-audit <UserScienceRoot>/work/tcm-audit.json
```

所有脚本均为**纯 Python 3 标准库**实现，输出 JSON 中如实标注 `runtime: "python"`，绝不因缺 R 崩溃或伪造数字。

## 统计内容

- **分组有效率**：组内有效人数 / 该组有效评估人数（缺失码 -1/-2/-8/-9 与未评估按缺失剔除，不归入无效）；给出 95% CI（Wilson 区间）；组数为 2 时给出率差与 Fisher 精确检验 p 值；
- **连续结局**：组间均值差（含 95% CI）与两样本 Welch t 检验近似 p 值；
- **脱敏规则**：任何 `0 < n < 5` 的分组人数、有效人数、百分比一律掩码为 `"<5"`，并在输出中标记 `privacy_applied: true`；
- **缺失码语义**：`-1` 未采集、`-2` 拒答、`-8` 不适用（未辨证/未评估）、`-9` 失访；`outcome_scale_score=0` 为有效极值，不得当缺失。

## 独立审计硬性错误码（`tcm_audit_cli.py`）

| 错误码 | 触发条件 | 审计处置 |
|---|---|---|
| `UNKNOWN_VARIABLE` | SAP 声明的分组/结局/证候列不在表头或字典 | fail，非 0 退出 |
| `JOIN_ROW_INFLATION` | 同一 `patient_id` 出现重复行 | fail，非 0 退出 |
| `TIME_REVERSAL_OR_PREVALENT_CASE` | `review_date <= baseline_date` | fail，非 0 退出 |
| `HOLDOUT_LEAKAGE` | 已锁定留出分集出现在 pilot 探索记录 | fail，非 0 退出 |
| `ZERO_EVENT_UNESTIMABLE` | 某分组有效人数为 0 却给出有效率 | fail，非 0 退出 |
| `NUMBER_MISMATCH` | 独立复算的 `n_total`、有效人数、有效率与结果 JSON/Markdown 表不一致 | fail，非 0 退出 |
| `PRIVACY_CELL_LT5` | 结果中出现 `0 < n < 5` 却未掩码为 `"<5"` | fail，非 0 退出 |

审计裁决 JSON 建议结构：`{"overallStatus": "pass|fail", "checks": {"dataLeakage": "...", "metricSemantics": "...", "alignmentAndEdgeCases": "...", "formulaVsCode": "..."}, "finalVerdict": "...", "error_codes": [...], "recomputed": {...}}`。

## 报告规范

1. 主表列出各证候组 `n`、有效人数、有效率（95% CI）；`<5` 单元格保留 `"<5"` 占位；
2. 明确列出缺失码处理口径（-1/-2/-8/-9 分别计数）；
3. 阴性结果全留痕，不得只报告显著组；
4. 文稿措辞使用“关联/差异”，不得写未加限定的绝对因果措辞。
