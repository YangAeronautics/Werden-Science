# 中医临床辨证队列标准证候与四诊字段库（tcm-syndrome-cohort）

## 概述

本数据库项目服务于**中医临床辨证队列与疗效评价研究**，提供：

- **标准证候分类**：八部分病性证候（气虚/血虚/阴虚/阳虚/痰湿/湿热/血瘀/气滞/寒湿/风热）与脏腑证候（肝郁气滞、脾虚湿困、心脾两虚、肝肾阴虚、脾肾阳虚、肺脾气虚、胃热、痰热扰心），参考 GB/T 16751.2 体系并可扩展；
- **四诊字段字典**：望诊（舌色/舌苔/舌形）、闻诊（声音呼吸）、问诊（主诉/兼症/症状计数）、切诊（脉象），统一取值编码与缺失语义；
- **临床评价与安全性字段**：疗效评分、疗效二分类、证候转归、随访月数、治疗组别、严重不良事件；
- **隐私安全 CLI**：纯 Python 3 标准库实现的字段检索与 `0 < n < 5` 自动脱敏分组统计。

本库**只保存字段字典与脱敏 CLI**，不内置、也不再分发任何个体级原始临床微数据（`.dta` / `.sav` / `.sas7bdat` / `.xpt` 等禁止入库）。研究者经机构伦理与数据使用协议审批后，在本地以**只读方式**使用 `cli/tcm_cohort_cli.py`。

包内结构：

```text
datasets/tcm-syndrome-cohort/
├── dataset.json                          # 数据库卡片元数据
├── README.md                             # 本文件
├── files/
│   └── tcm_syndrome_dictionary.csv       # 标准证候与四诊字段字典
└── cli/
    └── tcm_cohort_cli.py                 # 纯 Python 3 标准库检索与 <5 脱敏统计 CLI
```

**无个人绝对路径规范**：本包所有文档与代码只写包内相对路径（如 `cli/tcm_cohort_cli.py`）或 `<UserScienceRoot>` 占位符，绝不写入当前机器真实用户绝对路径。

## 数据字典与表型结构

### 字段分组

| 字段组 | 代表字段 | 说明 |
|---|---|---|
| 标识与设计 | `patient_id`、`visit_id`、`visit_date`、`visit_type` | 研究编号（非真实身份信息）、就诊日期与就诊场景 |
| 人口学 | `age_years`、`sex` | 年龄、性别 |
| 辨证 | `tcm_diagnosis`、`main_syndrome`、`syndrome_code`、`syndrome_definite`、`wuxing_pattern` | 中医病名、证候、证候编码与脏腑定位 |
| 四诊-望诊 | `tongue_color`、`tongue_coating`、`tongue_shape` | 舌象编码 |
| 四诊-闻诊 | `voice_breath` | 声音/呼吸/气味 |
| 四诊-问诊 | `inquiry_symptoms`、`symptom_count` | 主诉兼症与症状计数 |
| 四诊-切诊 | `pulse_type` | 脉象 |
| 临床评价 | `outcome_scale_score`、`outcome_improved`、`syndrome_change`、`follow_up_months` | 疗效与证候转归 |
| 治疗与安全 | `treatment_group`、`serious_adverse_event` | 组别与安全性 |

完整字段名、取值编码、推荐角色与缺失说明见 `files/tcm_syndrome_dictionary.csv`。

### 缺失编码规范（严禁把未知当“正常/无效”）

| 代码 | 名称 | 含义与处理 |
|---|---|---|
| `-1` | NOT_COLLECTED | 未采集，视为缺失；不得当作 0 或阴性 |
| `-2` | REFUSED | 拒答/拒填，视为缺失；与未采集分开报告 |
| `-8` | NOT_APPLICABLE | 不适用（如 `syndrome_definite=3` 未辨证），不得归入阴性组 |
| `-9` | LOST_TO_FOLLOWUP | 失访，用于随访分析删失处理，不得当作死亡或无效 |

> 关键规则：**“未辨证”不是“无证候”；“未评估”不是“无效”；“症状计数缺失”不是 0 条。** `outcome_scale_score=0` 是有效极值，不得与缺失混淆。

### 标准证候编码体系（`syndrome_code` 参考列表）

- 病性证候：`ZXGZ-001 气虚证`、`ZXGZ-002 血虚证`、`ZXGZ-003 阴虚证`、`ZXGZ-004 阳虚证`、`ZXGZ-005 痰湿证`、`ZXGZ-006 湿热证`、`ZXGZ-007 血瘀证`、`ZXGZ-008 气滞证`、`ZXGZ-009 寒湿证`、`ZXGZ-010 风热证`
- 脏腑证候：`ZXGZ-011 肝郁气滞证`、`ZXGZ-012 脾虚湿困证`、`ZXGZ-013 心脾两虚证`、`ZXGZ-014 肝肾阴虚证`、`ZXGZ-015 脾肾阳虚证`、`ZXGZ-016 肺脾气虚证`、`ZXGZ-017 胃热证`、`ZXGZ-018 痰热扰心证`

四诊字段分组：望诊 `inspection`、闻诊 `listening`、问诊 `interrogation`、切诊 `palpation`（可经 `search --concept 望` 等检索）。

## CLI 安装与使用

`cli/tcm_cohort_cli.py` 为**纯 Python 3 标准库**实现，无需安装依赖。请从包内路径调用，例如 `python cli/tcm_cohort_cli.py <子命令>`。

```bash
# 查看帮助
python cli/tcm_cohort_cli.py --help

# (a) search：检索字段字典与证候编码（JSON 输出）
python cli/tcm_cohort_cli.py search --concept syndrome
python cli/tcm_cohort_cli.py search --concept 舌
python cli/tcm_cohort_cli.py search --concept 脉
python cli/tcm_cohort_cli.py search --concept 气虚

# (b) stats：按主证候统计疗效（0<n<5 单元格自动脱敏为 "<5"）
python cli/tcm_cohort_cli.py stats \
  --input <UserScienceRoot>/work/tcm_cohort.csv \
  --group-by main_syndrome \
  --outcome outcome_improved

# (c) stats：仅汇总疗效分布
python cli/tcm_cohort_cli.py stats \
  --input <UserScienceRoot>/work/tcm_cohort.csv \
  --outcome outcome_improved
```

### stats 的安全阻断与脱敏规则

| 情形 | 输出错误码 | 退出码 | 说明 |
|---|---|---|---|
| 请求字段不在表头或字典中 | `UNKNOWN_VARIABLE` | 3 | 虚构字段立即阻断 |
| 同一 `patient_id` 出现重复行（多对多连接膨胀） | `JOIN_ROW_INFLATION` | 4 | 立即阻断，先修复连接键 |
| `review_date <= baseline_date`（时间倒置） | `TIME_REVERSAL_OR_PREVALENT_CASE` | 5 | 立即阻断，检查基线与复查先后 |
| 输入文件不存在 / 非 UTF-8 | `FILE_NOT_FOUND` / `INVALID_CSV` | 6 | 立即阻断 |

- **脱敏汇总**：标准输出打印 JSON；**任何 `0 < n < 5` 的分组人数与百分比一律掩码为字符串 `"<5"`**，防止小样本可识别性泄露。
- **原始文件只读**：CLI 只读访问输入 CSV，绝不修改；包内任何文档不写入真实本机路径。
