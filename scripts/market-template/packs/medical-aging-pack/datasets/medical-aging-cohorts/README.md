# 全球七大老年公共健康追踪队列知识与控制库（medical-aging-cohorts）

> 版本：`1.1.0`（对应工坊包 `medical-aging-pack` 1.1.0；本 README 已补齐「CLI 子命令与参数速查表」）。

## 概述

本数据库项目服务于**医学老年队列与公共卫生流行病学研究**，覆盖全球七大代表性老年公共追踪队列：

| 队列 | 全称 | 国家/地区 | 基线年 → 最新年 |
|---|---|---|---|
| CHARLS | 中国健康与养老追踪调查 | 中国 | 2011 → 2020 |
| HRS | 美国健康与退休研究 | 美国 | 1992 → 2020 |
| ELSA | 英国老年追踪研究 | 英国 | 2002 → 2018 |
| SHARE | 欧洲健康、老龄与退休调查 | 欧洲多国 | 2004 → 2019 |
| KLoSA | 韩国老年追踪调查 | 韩国 | 2006 → 2020 |
| LASI | 印度老年纵向研究 | 印度 | 2017 → 2021 |
| MHAS | 墨西哥健康与老龄研究 | 墨西哥 | 2001 → 2021 |

本库**只保存元数据、变量字典、表型配方、跨国可比性矩阵与隐私安全控制 CLI**，不内置、也不再分发任何个体级原始微数据（`.dta` / `.sav` / `.sas7bdat` / `.xpt` 等禁止入库）。研究者自行通过各队列官方入口申请数据授权后，在本地使用 `cli/aging_cohort_cli.py` 以**只读方式**绑定与提取。

包内结构：

```text
datasets/medical-aging-cohorts/
├── dataset.json                                  # 数据库卡片元数据
├── README.md                                     # 本文件
├── files/
│   ├── cohorts_manifest.yaml                     # 七库国家/波次/权重/官方申请入口
│   ├── harmonization_matrix.csv                  # 跨国跨库可比性对照表
│   ├── codebooks/
│   │   ├── aging_core_variables.csv              # 五层变量字典（真实代表性跨波次字段）
│   │   └── aging_core_variables_notes.json       # 缺失码与死亡结局编码说明
│   └── phenotypes/
│       └── core_phenotypes.yaml                  # 核心表型主定义 + 敏感性定义 + 参考文献
└── cli/
    └── aging_cohort_cli.py                       # 纯 Python 3 标准库控制 CLI（可选 pyreadstat）
```

**无个人绝对路径规范**：本包所有文档与代码只写包内相对路径（如 `cli/aging_cohort_cli.py`）或 `<UserScienceRoot>` 占位符，绝不写入当前机器真实用户绝对路径。

## CLI 子命令与参数速查表（以 `cli/aging_cohort_cli.py` 的 `argparse` 为准）

> 读完本节即可一步调用，不必再 grep 源码。所有子命令失败时向 stderr 打印 `{"error":"<CODE>","message":"...","detail":{...}}` 并以 **退出码 `2`** 返回；成功退出码 `0` 并在 stdout 打印 JSON 摘要。

### 子命令一览

| 子命令 | 用途 | 必填 flag | 可选 flag |
|---|---|---|---|
| `bind` | 只读登记本地原始数据目录（SHA-256，不修改原文件） | `--cohort`、`--raw-dir`、`--registry` | — |
| `search` | 跨 `files/codebooks/` 与 `harmonization_matrix.csv` 检索字段与可比性 | `--concept` | — |
| `lock-holdout` | 追加式不可变留出验证集锁（只增不删） | `--lock-file`、`--holdout` | — |
| `extract` | 提取分析底表 + STROBE 纳排日志 + 脱敏汇总 | `--input`、`--lock-file`、`--cohort-wave`、`--mode`、`--exposure-col`、`--exposure-wave-col`、`--baseline-wave`、`--outcome-col`、`--outcome-wave-col`、`--baseline-disease-col`、`--out`、`--exclusion-log` | `--no-exclude-prevalent`、`--allow-aux-columns` |

### 逐参数说明

| 子命令 | flag | 类型/取值 | 说明 |
|---|---|---|---|
| `bind` | `--cohort` | 字符串 | 队列名：`CHARLS`/`HRS`/`ELSA`/`SHARE`/`KLoSA`/`LASI`/`MHAS`（自动大写） |
| `bind` | `--raw-dir` | 目录 | 本地原始数据目录（只读遍历，计算每个文件 SHA-256） |
| `bind` | `--registry` | 路径 | registry JSON 输出路径（已存在则追加登记） |
| `search` | `--concept` | 字符串 | 检索关键词，如 `disease`/`adl`/`grip`/`egfr`/`kidney` |
| `lock-holdout` | `--lock-file` | 路径 | 留出锁 JSON 路径（不存在则新建） |
| `lock-holdout` | `--holdout` | 字符串 | 留出分集，**须匹配 `^[A-Z0-9_-]+:[0-9]+$`**，如 `HRS:15`、`ELSA:9` |
| `extract` | `--input` | 路径 | 输入 CSV / JSON（JSON 须为行列表或 `{"rows":[...]}`）；`.dta/.sav/.sas7bdat/.xpt` 需 `pyreadstat` |
| `extract` | `--lock-file` | 路径 | 留出锁 JSON；`pilot` 模式命中已锁分集立即 `HOLDOUT_LOCKED` |
| `extract` | `--cohort-wave` | 字符串 | 当前分集 `COHORT:WAVE`（自动大写规范化） |
| `extract` | `--mode` | `pilot` \| `formal` | `pilot` 受留出锁拦截；`formal` 不做锁拦截 |
| `extract` | `--exposure-col` | 表头列名 | 暴露列（必须同时存在于表头与字典） |
| `extract` | `--exposure-wave-col` | 表头列名 | 暴露波次列（辅助列，只需在表头；可 `--allow-aux-columns` 放宽字典校验） |
| `extract` | `--baseline-wave` | int | 基线波次整数（写入分析底表 `baseline_wave` 列） |
| `extract` | `--outcome-col` | 表头列名 | 结局列（必须同时存在于表头与字典） |
| `extract` | `--outcome-wave-col` | 表头列名 | 结局波次列（辅助列） |
| `extract` | `--baseline-disease-col` | 表头列名 | 基线已患目标结局列（`==1` 视为现患病例） |
| `extract` | `--out` | 路径 | 输出分析底表 CSV，固定列：`person_id, wave, baseline_wave, exposure_col, exposure_value, exposure_wave, outcome_col, outcome_value, outcome_wave, baseline_disease, prevalent_case` |
| `extract` | `--exclusion-log` | 路径 | 输出 STROBE 纳排日志 JSON |
| `extract` | `--no-exclude-prevalent` | 开关（默认关闭） | 不自动剔除基线现患；**开启即触发 `TIME_REVERSAL_OR_PREVALENT_CASE` 阻断** |
| `extract` | `--allow-aux-columns` | 开关（默认关闭） | 允许表头中的本地派生辅助列（未进字典）通过字典校验，仅校验表头存在性 |

### 输入 / 输出 JSON 结构示例

`bind` 写入的 registry（`--registry`）：

```json
{
  "schema": "aging-cohort-registry", "version": "1.0.0",
  "cohorts": {
    "CHARLS": [{"cohort": "CHARLS", "raw_dir": "<UserScienceRoot>/raw-data/charls",
                "bound_at": "2025-01-01T00:00:00Z", "file_count": 2, "read_only": true,
                "files": [{"file_name": "charls_w1.csv", "relative_path": "charls_w1.csv", "size_bytes": 1234, "sha256": "..."}]}]
  }
}
```

`search` 的 stdout JSON：

```json
{
  "command": "search", "keyword": "egfr",
  "codebook_hits": [{"variable_name": "egfr_ml_min", "display_name": "eGFR", "layer": "生物学标志物层", "concept": "kidney_function", "description": "...", "source_cohorts": "CHARLS|HRS|ELSA|SHARE", "recommended_roles": "core_exposure", "special_missing_notes": "-1/-2/-8/-9"}],
  "harmonization_hits": [{"domain": "kidney_function", "concept": "egfr", "harmonized_variable": "egfr_ml_min", "comparability_level": "approximate", "per_cohort": {"CHARLS": "egfr_ml_min", "HRS": "...", "ELSA": "...", "SHARE": "...", "KLoSA": "...", "LASI": "...", "MHAS": "..."}, "notes": "..."}],
  "counts": {"codebook": 1, "harmonization": 1},
  "comparability_levels": ["approximate"]
}
```

`lock-holdout` 写入的锁文件（`--lock-file`）：

```json
{"schema": "holdout-lock", "version": "1.0.0", "immutable": true, "created_at": "2025-01-01T00:00:00Z",
 "locked": [{"cohort_wave": "HRS:15", "locked_at": "2025-01-01T00:00:00Z", "note": "不可变留出验证集锁；禁止删除，formal 确认性分析前不得查看该分集结局"}]}
```

`lock-holdout` 的 stdout JSON：`{"command":"lock-holdout","holdout":"HRS:15","already_locked":false,"total_locked":1,"locked_entries":["HRS:15"],"lock_file":"...","immutable":true,"status":"ok"}`

`extract` 写入的 STROBE 纳排日志（`--exclusion-log`，与 `skills/medical-cohort-plotting/scripts/cohort_plots.py --exclusions` 可直接对接）：

```json
{
  "schema": "strobe-exclusion-log", "version": "1.0.0", "generated_at": "2025-01-01T00:00:00Z",
  "cohort_wave": "CHARLS:4", "mode": "pilot", "parser": "csv",
  "input_file": "...", "output_file": "...", "lock_file": "...", "locked_holdouts": ["HRS:15"],
  "columns": {"exposure_col": "childhood_adversity_score", "exposure_wave_col": "exposure_wave",
              "outcome_col": "adl_disability", "outcome_wave_col": "outcome_wave",
              "baseline_disease_col": "baseline_adl_disability"},
  "baseline_wave": 1,
  "strobe_steps": [
    {"step": "1_person_wave_input", "label": "输入表初始 person-wave 记录数", "n": 48},
    {"step": "2_missing_wave_excluded", "label": "排除暴露/结局波次缺失记录", "n": 1},
    {"step": "3_time_reversal_excluded", "label": "排除暴露晚于/等于结局的时间倒置记录", "n": 2},
    {"step": "4_prevalent_case_excluded", "label": "排除基线已患目标结局（现患病例）", "n": 3},
    {"step": "5_missing_exposure_outcome_values", "label": "排除暴露/结局取值缺失记录", "n": 2},
    {"step": "6_analytic_sample", "label": "最终纳入分析样本", "n": 40}
  ],
  "strobe_population": {"num_steps": 48, "num_time_reversal": 2, "num_prevalent": 3, "num_prevalent_excluded": 3, "num_missing_exposure_outcome": 2, "num_analytic": 40}
}
```

`extract` 的 stdout 脱敏摘要：

```json
{"command":"extract","status":"ok","mode":"pilot","cohort_wave":"CHARLS:4","parser":"csv",
 "input_rows":48,"analytic_rows":40,
 "excluded":{"missing_wave":1,"time_reversal":2,"prevalent_case":3,"missing_exposure_outcome":2},
 "strobe_steps":[...],"exposure_value_levels":8,"outcome_value_levels":2,
 "output_csv":"...","exclusion_log":"...","privacy":"任何 0 < n < 5 的统计单元格已掩码为字符串 \"<5\""}
```

### 退出码与错误码速查

| 错误码 | 触发子命令 | 说明 |
|---|---|---|
| `FILE_NOT_FOUND` / `INPUT_NOT_FOUND` / `EMPTY_INPUT` | 通用 | 输入文件缺失或为空 |
| `INVALID_ARGUMENT` | `bind`/`search`/`extract` | 必填参数为空或格式错误 |
| `RAW_DIR_NOT_FOUND` | `bind` | `--raw-dir` 不存在或不是目录 |
| `INVALID_HOLDOUT_FORMAT` | `lock-holdout` | `--holdout` 不匹配 `COHORT:WAVE` |
| `HOLDOUT_LOCKED` | `extract` | `pilot` 模式请求已锁定留出分集 |
| `UNKNOWN_VARIABLE` | `extract` | 请求列不在表头或字典（暴露/结局必须在字典） |
| `JOIN_ROW_INFLATION` | `extract` | `person_id`（按 `wave`）重复膨胀 |
| `TIME_REVERSAL_OR_PREVALENT_CASE` | `extract` | 暴露波次 >= 结局波次，或 `--no-exclude-prevalent` |
| `PYREADSTAT_REQUIRED` | `extract` | 读取 `.dta/.sav` 缺 `pyreadstat` |
| `UNSUPPORTED_INPUT` | `extract` | 不支持的输入格式扩展名 |

## 七大队列五层变量字典与缺失/死亡编码规范

### 五层变量结构

| 层级 | 名称 | 核心字段 |
|---|---|---|
| 第一层 | 身份与设计层 | `person_id`（唯一人员 ID）、`household_id`、`spouse_id`、`wave`、`interview_year` |
| 第二层 | 抽样与权重层 | `sample_weight`（个人/家庭抽样权重） |
| 第三层 | 暴露与心理/功能层 | `childhood_adversity_score`（童年逆境）、`cesd_score`、`cesd_cutoff_depressed`、`grip_strength_kg` |
| 第四层 | 生物标志物层 | `creatinine_serum`（血清肌酐）、`cystatin_c`（胱抑素 C）、`egfr_ml_min`（eGFR） |
| 第五层 | 临床结局层 | `adl_disability`（6 项 ADL/IADL 失能）、`chronic_disease_count` / `multimorbidity`（7 种慢病共病）、`kidney_disease_chronic`、`cognition_memory_score`、`cognition_tics_score`、`vital_status` / `death_year` / `death_event`、`frailty_index` |

另有协变量/混杂层：`childhood_education_years`、`smoking_status`、`body_mass_index`、`age_years`。

完整字典见 `files/codebooks/aging_core_variables.csv`（字段名、类型、取值语义、来源队列、推荐角色、缺失说明）。

### 缺失/死亡编码规范（严禁混为一谈）

数值型字段的**特殊缺失码**（身份/字符串字段以空字符串表示缺失）：

| 代码 | 名称 | 含义 | 处理规范 |
|---|---|---|---|
| `-1` | NOT_COLLECTED | **未采集 / 未提问**（结构性缺失，该波或子样本无此变量） | 视为缺失；不得当作 0 或正常值 |
| `-2` | REFUSED | **拒答**（信息性缺失） | 视为缺失；报告与未采集分开的缺失机制 |
| `-8` | NOT_APPLICABLE | **不适用**（跳转逻辑不适用，如未满年龄、已透析） | 视为缺失；不得归入阴性组 |
| `-9` | LOST_TO_FOLLOWUP | **失访 / 未随访到** | 视为失访；生存分析按删失处理，**不得**当作死亡 |
| — | DEATH OUTCOME | **死亡结局**（`vital_status=2` / `death_event=1` / `death_year`） | 随访累积的真实临床结局，**不是缺失码**；生存分析中为事件 |

> 关键规则：**死亡结局 ≠ 任何缺失码**。禁止把 `vital_status=2` 或 `death_event=1` 与 `-1/-2/-8/-9` 混用；`-9` 失访与 `-1` 未采集在分析中均作缺失，但缺失机制与报告口径不同；退出/拒访（`vital_status=3`）按删失而非死亡处理。

### 核心表型（详见 `files/phenotypes/core_phenotypes.yaml`）

每个表型均给出 **主定义（primary）+ 敏感性分析替代定义（sensitivity）+ 参考文献**：

- **童年逆境评分** `childhood_adversity`：回顾性条目加总（缺失 -1 不作 0）
- **ADL 失能（6 项）** `adl_disability`：任一 ADL 项受限即失能
- **慢病多病共存（>=2 种）** `multimorbidity`：7 种慢病中 >=2 种（敏感性用 >=3）
- **肾功能下降（eGFR < 60）** `kidney_function_decline`：CKD-EPI 方程 eGFR < 60
- **衰弱指数** `frailty_index`：缺陷累积比例 0..1（敏感性用 >0.21 二分 / Fried 表型）

跨库跨指标可比性（`exact` / `approximate` / `incompatible` / `unverified`）见 `files/harmonization_matrix.csv`，任何跨本研究前必须先核对。

## CLI 安装与使用

`cli/aging_cohort_cli.py` 为**纯 Python 3 标准库**实现（读取 `.dta` / `.sav` 时可选 `pyreadstat`：`pip install pyreadstat`），无需额外依赖即可运行。请从包内路径调用，例如 `python cli/aging_cohort_cli.py <子命令>`。

```bash
# 查看帮助
python cli/aging_cohort_cli.py --help

# (a) bind：只读登记本地原始数据目录（计算 SHA-256，绝不修改原文件）
python cli/aging_cohort_cli.py bind \
  --cohort CHARLS \
  --raw-dir <UserScienceRoot>/raw-data/charls \
  --registry <UserScienceRoot>/work/aging-registry.json

# (b) search：跨 files/codebooks/ 与 harmonization_matrix.csv 检索字段与可比性等级（JSON 输出）
python cli/aging_cohort_cli.py search --concept disease
python cli/aging_cohort_cli.py search --concept grip
python cli/aging_cohort_cli.py search --concept egfr

# (c) lock-holdout：写入不可变留出验证集锁（追加式，支持多条累加，不许删除）
python cli/aging_cohort_cli.py lock-holdout \
  --lock-file <UserScienceRoot>/work/holdout-lock.json \
  --holdout HRS:15
python cli/aging_cohort_cli.py lock-holdout \
  --lock-file <UserScienceRoot>/work/holdout-lock.json \
  --holdout ELSA:9

# (d) extract：提取分析底表 + STROBE 纳排日志 + 脱敏汇总
python cli/aging_cohort_cli.py extract \
  --input <UserScienceRoot>/work/sim_cohort.csv \
  --lock-file <UserScienceRoot>/work/holdout-lock.json \
  --cohort-wave CHARLS:4 \
  --mode pilot \
  --exposure-col childhood_adversity_score \
  --exposure-wave-col exposure_wave \
  --baseline-wave 1 \
  --outcome-col adl_disability \
  --outcome-wave-col outcome_wave \
  --baseline-disease-col baseline_adl_disability \
  --out <UserScienceRoot>/work/analytic_table.csv \
  --exclusion-log <UserScienceRoot>/work/exclusion-log.json
```

### extract 的安全阻断与脱敏规则

| 情形 | 输出错误码 | 退出码 | 说明 |
|---|---|---|---|
| pilot 请求已锁定留出分集 | `HOLDOUT_LOCKED` | 非 0 | 立即阻断，保护留出验证集零泄漏 |
| person_id 同波/连接后重复（一对多膨胀） | `JOIN_ROW_INFLATION` | 非 0 | 立即阻断，先修复连接键 |
| 暴露波次 ≥ 结局波次，或基线现患未剔除 | `TIME_REVERSAL_OR_PREVALENT_CASE` | 非 0 | 默认自动剔除基线现患并记入 STROBE；`--no-exclude-prevalent` 或检出时间倒置即阻断 |
| 请求列不在输入表头或字典中 | `UNKNOWN_VARIABLE` | 非 0 | 虚构字段立即阻断 |

- **STROBE 纳排日志**：逐步记录输入人数、波次缺失排除、时间倒置排除、基线现患排除、暴露/结局取值缺失排除与最终纳入分析样本数，写入 `--exclusion-log` 指定的 JSON。
- **脱敏汇总**：标准输出打印 JSON 汇总；**任何 `0 < n < 5` 的分组单元格一律掩码为字符串 `"<5"`**，防止小样本可识别性泄露。
- **原始文件只读**：`bind` 只计算 SHA-256 并登记本地路径，绝不修改原文件；包内任何文档不写入真实本机路径。
