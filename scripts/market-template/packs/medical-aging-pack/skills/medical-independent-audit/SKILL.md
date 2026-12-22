---
name: medical-independent-audit
description: 独立只读医学科研质量审计：7 项致命错误码硬核查（UNKNOWN_VARIABLE、JOIN_ROW_INFLATION、TIME_REVERSAL_OR_PREVALENT_CASE、HOLDOUT_LEAKAGE、ZERO_EVENT_UNESTIMABLE、NUMBER_MISMATCH、CAUSAL_OVERCLAIM/PRIVACY_CELL_LT5），独立重算法验证 formal-json 与表图正文一致性并输出 werden_team_audit_submit 对齐裁决。
license: MIT
version: 1.1.0
when-to-use: 当需要对医学队列正式实验结果与手稿做只读隔离的独立复算质量审计、并阻断致命错误交付时加载。
---

# 独立只读质量审计（medical-independent-audit）

## 角色约束

- 审计官（`medical-auditor`）为 `permissions.default = restrict` 的只读隔离角色，**严禁**修改代码/数据/正文；
- 只允许运行确定性审计 CLI 与独立复算，直接调用 `werden_team_audit_submit` 与 `werden_report_to_supervisor` 上报裁决；
- 审计脚本必须用**独立代码重新实现**，不得 import 或复用 `epi_formal_models.py` 的求解逻辑；
- 审计产物（如 `--out-audit` 的 `audit.json`）只能落在当前课题的 `topics/<topic-slug>/work/` 目录，与 `.werden/`、`objects/`、`library/` 物理分隔；审计官严禁往 `draft/` 写自定义 `.json`。

## 调用方式

```bash
python skills/medical-independent-audit/scripts/medical_audit_cli.py \
  --raw-csv <UserScienceRoot>/topics/<topic-slug>/work/discovery.csv \
  --analytic-csv <UserScienceRoot>/topics/<topic-slug>/work/discovery.csv \
  --sap <UserScienceRoot>/topics/<topic-slug>/work/sap.json \
  --formal-json <UserScienceRoot>/topics/<topic-slug>/work/formal-results.json \
  --pilot-ledger <UserScienceRoot>/topics/<topic-slug>/work/pilot-ledger.json \
  --holdout-lock <UserScienceRoot>/topics/<topic-slug>/work/holdout-lock.json \
  --table-md <UserScienceRoot>/topics/<topic-slug>/work/table3.md \
  --manuscript-tex <UserScienceRoot>/topics/<topic-slug>/work/manuscript.tex \
  --out-audit <UserScienceRoot>/topics/<topic-slug>/work/audit.json
```

- `--pilot-ledger`、`--holdout-lock`、`--table-md`、`--manuscript-tex` 可选；提供即参与对应核查。

## 7 项硬核查（任一失败 → `overallStatus: "fail"`，`error_codes` 明确列出，退出码非 0）

| # | 错误码 | 判定规则 |
|---|---|---|
| 1 | `UNKNOWN_VARIABLE` | SAP 声明的暴露、结局、协变量在数据表头中缺失或虚构 |
| 2 | `JOIN_ROW_INFLATION` | `person_id` 存在一对多重复行膨胀（同波次/同 key 重复） |
| 3 | `TIME_REVERSAL_OR_PREVALENT_CASE` | 存在 `exposure_wave >= outcome_wave` 或 `baseline_disease == 1` 仍混入分析集（未剔除基线现患） |
| 4 | `HOLDOUT_LEAKAGE` | `holdout-lock` 锁定的保留验证队列出现在 `pilot-ledger` 探索记录中 |
| 5 | `ZERO_EVENT_UNESTIMABLE` | 任一暴露比较组终点事件数为 `0`（全 0 事件或某比较组 0 事件）却产出了有限 HR |
| 6 | `NUMBER_MISMATCH` | 审计脚本独立从 `analytic-csv` 重新拟合主模型复算 `n_total`、`n_events`、`hr`、`rd_per_100`，与 `formal-json` 及 `table-md` / `manuscript-tex` 中的汇报数字比对：样本量或事件数差 `>= 1`，或 HR 差 `> 0.05`（`rd_per_100` 差 `> 2.0`）即报错 |
| 7 | `CAUSAL_OVERCLAIM` / `PRIVACY_CELL_LT5` | 核查文稿未加限定的绝对因果措辞（如“证明…因果”“导致”“必定”），以及暴露 `<5` 的原始非零极小单元格 |

## 裁决输出（对齐 `werden_team_audit_submit` 的 payload 结构）

`--out-audit` 写出 JSON，至少包含：

```json
{
  "overallStatus": "pass | fail",
  "finalVerdict": "…",
  "checks": {
    "dataLeakage": {"status": "pass | fail", "detail": "…"},
    "metricSemantics": {"status": "pass | fail", "detail": "…"},
    "alignmentAndEdgeCases": {"status": "pass | fail", "detail": "…"},
    "formulaVsCode": {"status": "pass | fail", "detail": "…"}
  },
  "error_codes": ["…"],
  "recomputed": {"n_total": …, "n_events": …, "hr": …, "ci_low": …, "ci_high": …, "p_value": …, "rd_per_100": …}
}
```

- `overallStatus: "fail"` 时进程以非 0 退出码返回，直接阻断交付；
- 审计脚本只读输入文件，不修改任何输入。

## CLI 参数与 JSON 输入输出速查表（以 `medical_audit_cli.py` 的 `argparse` 为准）

### 命令行参数（无子命令）

| flag | 必填/可选 | 类型/默认 | 说明 |
|---|---|---|---|
| `--raw-csv` | 必填 | 路径 | 原始（纳排前）数据表 CSV，供隐私单元格 `<5` 检查 |
| `--analytic-csv` | 必填 | 路径 | 纳排后分析底表 CSV，供独立复算与连接/时间线核查 |
| `--sap` | 必填 | 路径 | 冻结 SAP JSON（含 `exposure_col/outcome_col/exposure_wave_col/outcome_wave_col/baseline_disease_col/covariates`） |
| `--formal-json` | 必填 | 路径 | 正式建模结果 JSON（`epi_formal_models.py` 的 `--out-json` 产物） |
| `--pilot-ledger` | 可选 | 路径，默认 `null` | 试跑台账 JSON（配合 `--holdout-lock` 做 HOLDOUT_LEAKAGE 检查） |
| `--holdout-lock` | 可选 | 路径，默认 `null` | 留出锁 JSON（`aging_cohort_cli.py lock-holdout` 产物） |
| `--table-md` | 可选 | 路径，默认 `null` | 三线表 Markdown（解析 `n_total/n_events/hr` 与复算值比对，并做因果措辞与 `<5` 文本检查） |
| `--manuscript-tex` | 可选 | 路径，默认 `null` | 手稿 LaTeX（解析 `n_total= / n_events= / HR= / rd_per_100=` 与复算值比对） |
| `--out-audit` | 必填 | 路径 | 审计裁决 JSON 输出路径 |

退出码：`0` = `overallStatus: "pass"`；`2` = 审计判定 fail（`error_codes` 非空）；`3` = 内部异常（写出 `AUDIT_INTERNAL_ERROR`）。

### 关键输入 JSON 结构

`--holdout-lock`（留出锁）：

```json
{"schema": "holdout-lock", "version": "1.0.0", "immutable": true,
 "locked": [{"cohort_wave": "HRS:15", "locked_at": "2025-01-01T00:00:00Z", "note": "不可变留出验证集锁"}]}
```

`--pilot-ledger`（试跑台账，仅读取 `records[].candidate.holdout/cohort_wave` 与顶层 `cohort_wave`）：

```json
{"schema": "mvp-pilot-ledger", "cohort_wave": "CHARLS:4",
 "records": [{"id": "CAND01", "candidate": {"holdout": "HRS:15"}}]}
```

`--formal-json`（取 `discovery.n_total/n_events/hr/rd_per_100` 与 `discovery.hr` 供 ZERO_EVENT_UNESTIMABLE 判定）：

```json
{"discovery": {"n_total": 40, "n_events": 12, "hr": 1.8234, "rd_per_100": 12.345}}
```

### `--out-audit` 输出 JSON 示例

```json
{
  "schema": "medical-audit-verdict",
  "version": "1.0.0",
  "generated_at": "2025-01-01T00:00:00Z",
  "overallStatus": "pass",
  "finalVerdict": "通过独立复算与 7 项硬核查",
  "checks": {
    "dataLeakage": {"status": "pass", "detail": "no holed-out data used"},
    "metricSemantics": {"status": "pass", "detail": "metrics consistent"},
    "alignmentAndEdgeCases": {"status": "pass", "detail": "edge cases ok"},
    "formulaVsCode": {"status": "pass", "detail": "recomputation matches"}
  },
  "error_codes": [],
  "recomputed": {"n_total": 40, "n_events": 12, "hr": 1.8234, "ci_low": 1.1021, "ci_high": 3.0159, "p_value": 0.0193, "rd_per_100": 12.345},
  "inputs": {"raw_csv": "...", "analytic_csv": "...", "sap": "...", "formal_json": "...", "pilot_ledger": null, "holdout_lock": null, "table_md": null, "manuscript_tex": null}
}
```

- fail 示例：`"overallStatus": "fail"`, `"error_codes": ["JOIN_ROW_INFLATION","NUMBER_MISMATCH"]`, `"finalVerdict": "未通过独立审计，阻断交付：JOIN_ROW_INFLATION, NUMBER_MISMATCH"`；
- stdout 摘要：`{"command":"medical-audit","overallStatus":"pass","error_codes":[],"recomputed":{...},"out_audit":"..."}`。

### 审计后必须执行的上报（硬性）

1. 调用 `werden_team_audit_submit` 向 `experiment` 或 `manuscript` 对象提交与 `--out-audit` 完全对齐的裁决 JSON（`overallStatus`、`finalVerdict`、`checks` 四键、`error_codes`、`recomputed`）；致命错误提交 `overallStatus: "fail"`；
2. 调用 `werden_report_to_supervisor(artifacts: [...])`，把本阶段创建/更新的全部真实 `werden:<kind>/<uuid>` 对象地址（含审计裁决目标 `experiment`/`manuscript` 对象地址，以及只读生成的 `audit` 对象地址，如为对象）写入 `artifacts` 数组，便于总控自动汇总展示。

## 自检清单

- [ ] 独立复算未复用实验脚本的拟合代码
- [ ] 7 项错误码均执行且结果写入 `error_codes`
- [ ] `overallStatus` 与 `error_codes` 一致（有致命错误必为 fail）
- [ ] 输出 JSON 对齐 `werden_team_audit_submit` payload 结构
- [ ] 已调用 `werden_team_audit_submit` 与 `werden_report_to_supervisor(artifacts)` 上报
- [ ] 无本机绝对路径；无 `.dta/.sav` 文件