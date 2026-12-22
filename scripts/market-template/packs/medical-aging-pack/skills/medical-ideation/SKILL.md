---
name: medical-ideation
description: 医学老年队列选题构想方法：PubMed/Europe PMC/ClinicalTrials.gov 近邻文献 PECO 对比矩阵、aging_cohort_cli search 字段真实性核验、8 类老年队列研究范式发散与可证伪候选写入 idea 对象。
license: MIT
version: 1.0.0
when-to-use: 当需要把宽泛的医学/老年健康研究意图转化为可证伪、可落地的候选研究问题并写入 idea 对象时加载。
---

# 医学 Idea 构想（medical-ideation）

## 目标

把总控（`medical-cohort-lead`）交来的宽泛医学/老年健康研究问题，变成 **10–20 个可证伪、可落地、有区分度的候选研究问题**，写入课题 `idea` 对象，供后续 MVP 分层试跑（`medical-mvp-pilot`）筛选。

## 步骤一：近邻文献 PECO 对比矩阵（必做）

对每个候选思路，先至少检索以下三个来源，每条引用给出可核验标识（PMID / DOI / NCT 号），查不到就明确写“未检出”，**禁止编造文献**：

- **PubMed**（https://pubmed.ncbi.nlm.nih.gov/）
- **Europe PMC**（https://europepmc.org/）
- **ClinicalTrials.gov**（https://clinicaltrials.gov/）

为每篇近邻文献填写 PECO 矩阵（字段模板见 `references/peco_and_8_paradigms.md`）：

| 维度 | 需填写内容 |
|---|---|
| P 人群 | 队列/国家/年龄范围/样本量 |
| E 暴露 | 暴露定义、波次、测量方式 |
| C 对照 | 参照组/切点/对照来源 |
| O 结局 | 结局定义、随访时长、事件数 |
| 调整集 | 协变量列表 |
| 已知结论 | 方向、效应量、是否显著 |
| 空白 | 与本研究候选的差异（人群/波次/结局/机制） |

> 只有“空白”栏有明确依据（人群未覆盖、结局未研究、机制未检验、波次未更新等）的题目才进入候选池。

## 步骤二：字段真实性核验（必做，禁止臆造字段）

对每个候选研究问题，调用数据库 CLI 核实字段真实存在并检查跨国可比性：

```bash
python datasets/medical-aging-cohorts/cli/aging_cohort_cli.py search --concept <KEYWORD>
```

- 输出中 `codebook_hits` 给出真实字段名与来源队列；`harmonization_hits` 给出 `comparability_level`（`exact` / `approximate` / `incompatible` / `unverified`）。
- 必须阅读 `datasets/medical-aging-cohorts/files/harmonization_matrix.csv` 与 `files/codebooks/aging_core_variables.csv`。
- 字典中不存在的字段**不得写入**候选的“所需字段”；跨库候选必须标注每库可比性等级。
- 若题目需要“新派生变量”（如 `egfr_ml_min`、`multimorbidity`），须写明其主定义与敏感性定义（参见 `files/phenotypes/core_phenotypes.yaml`）。
- 缺失编码对照：`-1` 未采集 / `-2` 拒答 / `-8` 不适用 / `-9` 失访，与死亡结局（`vital_status`/`death_year`/`death_event`）严格区分，候选设计里须声明缺失处理口径。

## 步骤三：8 类老年队列研究范式（每类至少 1 个候选）

1. **单暴露-单结局纵向关联**：e.g. 童年逆境评分 → 晚年 ADL 失能。
2. **重复测量轨迹**：e.g. 握力/认知随波次下降轨迹的分组差异。
3. **器官/功能耦合**：e.g. 肾功能下降（eGFR<60）与肌少-认知耦合（心肾、肌少-认知）。
4. **慢病共病与死亡竞争风险**：e.g. 多病共存（>=2 种慢病）→ 死亡竞争结局。
5. **连续标志物非线性阈值**：e.g. eGFR 或 CES-D 与结局的 U 形/阈值关系。
6. **中介与交互修饰**：e.g. 抑郁作为童年逆境 → 失能的中介、性别/教育交互。
7. **目标试验模拟（target trial emulation）**：e.g. 以“开始某治疗/暴露”为时间零点模拟目标试验。
8. **跨国跨队列外部验证**：e.g. CHARLS 发现 → HRS/ELSA/SHARE 外部验证（必须先核对可比性等级）。

## 步骤四：写入 `idea` 对象（10–20 个候选题）

每个候选题的 JSON 结构（至少包含以下键）：

```json
{
  "id": "IDEA-01",
  "question": "一句话研究问题",
  "paradigm": "single_exposure_outcome | repeated_measures_trajectory | organ_function_coupling | multimorbidity_competing_risk | nonlinear_threshold | mediation_interaction | target_trial_emulation | cross_cohort_external_validation",
  "falsifiable_hypothesis": "如果……则……（可证伪）",
  "peco": {"P": "...", "E": "...", "C": "...", "O": "...", "followup": "...", "adjustment": "...", "gap": "..."},
  "clinical_public_health_value": "临床与公共卫生应用价值（必填，独立一栏）",
  "biological_mechanism_hypothesis": "生物学机制假说（必填，独立一栏）",
  "required_fields": ["person_id", "wave", "..."],
  "comparability_level": "exact | approximate | incompatible | unverified",
  "data_feasibility": "CHARLS|HRS|ELSA|SHARE|KLoSA|LASI|MHAS 可用性与波次",
  "expected_bias": "主要偏倚风险",
  "priority": "high | medium | low"
}
```

硬性规则：

- **10–20 个**候选题，覆盖 8 类范式（每类 ≥1 个），不得只给“好看”的阳性假设；
- 每题**必须**同时给出 `clinical_public_health_value` 与 `biological_mechanism_hypothesis` 两栏（不得合并或省略）；
- `falsifiable_hypothesis` 必须是「如果……则……」句式，且能被真实数据证伪；
- 所有 `required_fields` 必须在步骤二核验过确实存在于 `aging_core_variables.csv` 或 `harmonization_matrix.csv`；
- 同步把候选写入课题 `idea` 对象（若运行环境未提供 `idea` 写入工具，则以结构化 JSON 文本输出并注明待写入）。

## 输出自检清单

- [ ] 每题有 PubMed/Europe PMC/ClinicalTrials.gov 近邻文献依据（或明确标注未检出）
- [ ] 每题的 `required_fields` 经 `aging_cohort_cli.py search` 核验存在
- [ ] 8 类范式每类至少 1 个候选；总数 10–20
- [ ] 每题含「如果…则…」可证伪假设 + 临床与公共卫生应用价值 + 生物学机制假说
- [ ] 跨库候选标注了 `exact`/`approximate`/`incompatible`/`unverified`
- [ ] 无编造文献、无臆造字段、无本机绝对路径
