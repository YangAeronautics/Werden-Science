---
name: medical-strobe-manuscript
description: 医学 IMRaD 成文与 STROBE 投稿打包：导入 medical-imrad 模板撰写 Title/Structured Abstract/Introduction/Methods/Results/Discussion/Limitations，规定关联性表述、werden_manuscript_check_evidence_map 与 medical_audit_cli.py 三方对账、22 项 STROBE 核对表，以及按 layout medical-01-08 导出 01-研究方案 至 08-投稿材料 八分册干净交付包（物理剥离原始微数据与 working 内部记录）。
license: MIT
version: 1.0.0
when-to-use: 当需要撰写医学观察性队列 IMRaD 手稿、完成 STROBE 22 项核对与表-图-正文数字三方对账，并按 medical-01-08 布局导出八分册投稿交付包时加载。
---

# 医学 IMRaD 成文与 STROBE 投稿打包（medical-strobe-manuscript）

## 目标

在独立审计通过后，把冻结的实验结果转化为投稿级 IMRaD 手稿与八分册交付包。

## 1. 导入 `medical-imrad` 模板撰写 IMRaD

`werden-manuscript` 智能体撰写手稿时必须导入 **`medical-imrad`** 模板，包含以下结构：

- **Title**：人群 + 暴露 + 结局 + 设计（避免因果措辞）
- **Structured Abstract**：Background / Methods / Results / Conclusions（含关键效应量与 CI）
- **Introduction**：背景、PECO 空白、研究假设（「如果…则…」）
- **Methods**：队列与波次、暴露/结局定义、协变量、统计分析计划 SAP、缺失与死亡编码处理、敏感性分析
- **Results**：样本纳排流程（STROBE flow）、Table 1、主模型 + 敏感性 + 外部验证
- **Discussion**：主要发现、与近邻文献比较、机制解释、实践意义
- **Limitations**：观察性设计、可测混杂、失访/选择偏倚、单次测量误差、外推性

## 2. 观察性队列的表述铁律（严禁因果夸大）

观察性队列研究**必须使用关联性表述**，严禁写成确定性因果或治疗结论：

| 禁用（因果/绝对） | 推荐（关联性） |
|---|---|
| 证明……导致…… | 与……相关 / associated with |
| 确定因果 | 提示存在关联 |
| 必然导致 / 必定 | higher hazard of / 风险更高 |
| 治愈 / 疗效确切 | associated with a higher hazard of |
| proves causal | was associated with an increased hazard |

## 3. 完稿前强制三方对账

完稿前**必须**运行两项检查，确认 **表—图—正文数字三方一致**：

1. `werden_manuscript_check_evidence_map`（核对正文每个数字都能映射到证据/结果源）；
2. `python skills/medical-independent-audit/scripts/medical_audit_cli.py ...`（独立复算 `n_total`/`n_events`/`hr`/`rd_per_100`，比对 `formal-json`、`table-md`、`manuscript-tex`；任何不一致报 `NUMBER_MISMATCH` 阻断）。

数字三方对账不一致时不得交付；`medical-auditor` 未通过不得冻结手稿。

## 4. 填妥 22 项 STROBE 核对表

按 `references/strobe_22_checklist.md` 逐项填写「报告项 / 位置（页/段/表图）/ 状态」，22 项全部覆盖后方可投稿。

## 5. 按 `layout: "medical-01-08"` 导出八分册干净交付包

按平台 `layout: "medical-01-08"` 导出以下八分册（`01`–`08`）：

| 分册 | 内容 |
|---|---|
| `01-研究方案` | 研究方案/SAP |
| `02-文献与PECO` | 近邻文献 PECO 对比矩阵 |
| `03-变量字典与可比性` | 字典、表型配方、可比性矩阵 |
| `04-试跑与选题建议书` | MVP 试跑台账与六维建议书 |
| `05-正式实验结果` | formal_results.json 与 Table 3 |
| `06-图表` | Table 1、时间轴、STROBE 流程、森林图 |
| `07-审计报告` | 独立审计裁决 JSON（PASS） |
| `08-投稿材料` | 手稿正文、STROBE 22 项核对表、投稿信 |

**干净交付包铁律**：导出时必须**物理剥离**一切原始微数据（`.dta` / `.sav` / `.sas7bdat` / `.xpt`）与 `working/` 内部试错记录，只保留可投稿的脱敏成果文件。

## 自检清单

- [ ] 使用 `medical-imrad` 模板（7 段齐全）
- [ ] 全文观察性关联性表述，无因果夸大
- [ ] `werden_manuscript_check_evidence_map` 已运行
- [ ] `medical_audit_cli.py` 三方对账通过（无 `NUMBER_MISMATCH`）
- [ ] STROBE 22 项核对表填妥
- [ ] 已按 `medical-01-08` 导出八分册，且无 `.dta/.sav` 与 `working/` 残留
- [ ] 无本机绝对路径
