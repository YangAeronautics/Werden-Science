# PECO 对比矩阵模板与 8 类老年队列研究范式

## 一、PECO 对比矩阵模板（每篇近邻文献一行）

| 字段 | 填写要求 |
|---|---|
| 文献标识 | PMID / DOI / NCT 号（三选一必填）；查不到写“未检出（已检索 PubMed/Europe PMC/ClinicalTrials.gov）” |
| 年份 · 期刊 | 发表年份与期刊名 |
| P 人群 | 队列（CHARLS/HRS/ELSA/SHARE/KLoSA/LASI/MHAS 或其它）、国家、年龄范围、样本量 |
| E 暴露 | 暴露定义、波次、测量方式（自报/体检/实验室） |
| C 对照 | 参照组 / 切点 / 对照来源 |
| O 结局 | 结局定义、随访时长、事件数 |
| 调整集 | 协变量列表（年龄/性别/教育/BMI/吸烟等） |
| 已知结论 | 方向、效应量（HR/OR/β）、是否显著、置信区间 |
| 空白 | 与本研究候选的差异：人群未覆盖 / 结局未研究 / 机制未检验 / 波次未更新 / 跨库未验证 |

**检索入口**：
- PubMed：`https://pubmed.ncbi.nlm.nih.gov/?term=<关键词>`
- Europe PMC：`https://europepmc.org/search?query=<关键词>`
- ClinicalTrials.gov：`https://clinicaltrials.gov/search?term=<关键词>`

## 二、8 类老年队列研究范式（每类至少 1 个候选）

| # | 范式 | 定义 | 示例（七队列语境） | 典型字段（已核验） |
|---|---|---|---|---|
| 1 | 单暴露-单结局纵向关联 | 一个基线暴露与一个随访结局的关联 | 童年逆境评分 → 晚年 ADL 失能 | `childhood_adversity_score`, `adl_disability` |
| 2 | 重复测量轨迹 | 同一指标多波次重复测量的变化轨迹分组差异 | 握力/认知下降轨迹按年龄性别分组 | `grip_strength_kg`, `cognition_memory_score`, `wave` |
| 3 | 器官/功能耦合 | 两个器官系统或功能域的相互关联 | 肾功能下降（eGFR<60）与肌少-认知耦合 | `egfr_ml_min`, `grip_strength_kg`, `cognition_tics_score` |
| 4 | 慢病共病与死亡竞争风险 | 多病共存及其与死亡竞争结局的关系 | >=2 种慢病 → 死亡竞争结局 | `multimorbidity`, `chronic_disease_count`, `vital_status`, `death_event` |
| 5 | 连续标志物非线性阈值 | 连续暴露与结局的非线性/阈值/剂量反应关系 | eGFR 或 CES-D 与失能的阈值关系 | `egfr_ml_min`, `cesd_score`, `adl_disability` |
| 6 | 中介与交互修饰 | 中介变量分解路径或效应修饰（交互） | 抑郁中介童年逆境→失能；性别/教育交互 | `cesd_score`, `childhood_adversity_score`, `adl_disability` |
| 7 | 目标试验模拟 | 以“开始某暴露/治疗”为时间零点，按目标试验方案模拟因果效应 | 模拟“开始降压治疗”对认知下降的影响 | `chronic_disease_count`, `cognition_memory_score`, `wave` |
| 8 | 跨国跨队列外部验证 | 在发现队列建模后，在其它队列外部验证 | CHARLS 发现 → HRS/ELSA/SHARE 验证 | 需先在 `harmonization_matrix.csv` 核对可比性等级 |

## 三、可证伪假设书写模板

> **如果**「在 CHARLS 2011 基线无 ADL 失能的 45+ 人群中，童年逆境评分每升高 1 个标准差」**，则**「2018 年随访时 ADL 失能累积发生率显著更高（调整年龄、性别、教育、BMI、吸烟后 HR>1 且 95%CI 不含 1）」**，反之则假设被证伪。**

要求：
- 必须写清「如果在什么人群/暴露/对照/结局/调整集下，则出现什么方向、什么强度的结果」；
- 必须给出可被数据明确推翻的条件（例如“CI 跨过 1 或方向相反即证伪”）；
- 必须分列两栏：
  - **临床与公共卫生应用价值**：对临床决策、老年照护、公共卫生政策/筛查的具体意义；
  - **生物学机制假说**：候选的生理/病理/心理社会机制通路（可被检验）。

## 四、字段真实性核验命令（禁止臆造字段）

```bash
python datasets/medical-aging-cohorts/cli/aging_cohort_cli.py search --concept <KEYWORD>
```

- `codebook_hits[].variable_name` 为字典中真实存在的字段；
- `harmonization_hits[].comparability_level` 取值：`exact` / `approximate` / `incompatible` / `unverified`；
- 跨库研究必须逐库标注可比性等级，`incompatible` 不得进入正式候选。

## 五、候选池写入格式（10–20 个）

每个候选至少含下列键：

```json
{
  "id": "IDEA-01",
  "question": "…",
  "paradigm": "…",
  "falsifiable_hypothesis": "如果…则…",
  "peco": {"P":"…","E":"…","C":"…","O":"…","followup":"…","adjustment":"…","gap":"…"},
  "clinical_public_health_value": "…",
  "biological_mechanism_hypothesis": "…",
  "required_fields": ["…"],
  "comparability_level": "exact|approximate|incompatible|unverified",
  "data_feasibility": "…",
  "expected_bias": "…",
  "priority": "high|medium|low"
}
```
