# 素材库 v2 统一架构设计文档（Material Library v2）

> **状态**：已定稿（3 路 Neon 独立提案 + Claude 严谨对抗评审融合版）  
> **目标仓库**：`YangAeronautics/Werden-Science`（统一 `Facts` SQLite，`user_version: 5 → 6`，不另建第二数据库）  
> **规格变更声明（MODIFIED）**：修订 `openspec/changes/three-library-werden-integration/` 中「实验记录必须挂载正文原句」的旧约束，升级为「**每项自动抽取指标必须绑定 `table_cell`（单元格）或 `sentence`（原句）二选一的硬溯源锚点，禁止凑句造假**」。图表库与文字库现有底层存储保持不变，仅通过 ID 弱引用联动。
>
> **入库校对（2026-12-10，基于 `main@e37bff3`）**：
> - `packages/core/workspace/src/facts.ts` 当前 `WORKSPACE_SCHEMA_VERSION = 7`，下文所有「`user_version = 6` / v5 → v6」在实施时一律改读为 **v7 → v8**，迁移前按现有 `VACUUM INTO <path>.v7.backup` 机制备份。
> - 旧规格 `openspec/changes/three-library-werden-integration/` 不在本仓，本文即本仓内素材库 v2 的唯一设计事实源。
> - 待删除对象已核实存在：`packages/core/bridge/src/experiments.ts`（Bridge 重复抽取器）、`packages/literature/core/src/experiment-extractor.ts` 中的 `findBestTableSentence`、`packages/core/workspace/src/experiment-library.ts` 中的 `experiment_entries` 表。

---

## 0. 设计目标与核心铁律

1. **科研直觉优先**：实验库不再只存孤立跑分，必须同时回答四个问题——**用了什么架构、配了什么核心参数、在什么实验条件下跑的、指标到底是多少**，让研究者一眼能借鉴来设计自己的实验。
2. **LLM 只输出「引用」，绝不输出「数字」**：所有指标数值均由确定性代码直接从原表格单元格或原文句中复制并校验；LLM 只负责语义映射（哪列是哪项指标、哪行是哪个方法、哪句写了架构/超参/硬件），从根源消灭数字幻觉。
3. **只做单论文内方法建档，拒绝脆弱的跨论文自动合并**：避免把同名不同方法或他人复现版错合并到同一方法蓝图。
4. **未披露即留空，绝不伪造**：论文未写硬件、分辨率或超参时如实标记“未披露”，不靠 LLM 脑补填充。
5. **生产级后端可靠性**：单一抽取入口、持久化任务队列、流式上传、按厂商隔离凭据、SQL 下推过滤与游标分页。

---

## 1. 核心数据模型（Facts SQLite `user_version = 6`）

在现有 `Facts` SQLite 中新增 **6 张业务表 + 2 张任务运维表**，严禁跨库事务：

### 1.1 表格结构与双模硬溯源表
```sql
-- 1. 论文结构化表格（MinerU HTML 或零 MinerU PyMuPDF 还原结果）
table_structures (
  table_id TEXT PRIMARY KEY,
  paper_id TEXT NOT NULL,
  parse_id TEXT NOT NULL,
  doc_checksum TEXT NOT NULL,
  page INTEGER,
  caption TEXT NOT NULL,
  footnotes TEXT DEFAULT '',
  method TEXT NOT NULL,            -- 'mineru_html' | 'find_tables_lines' | 'find_tables_text' | 'cell_grid'
  header_rows INTEGER NOT NULL,
  cells_json TEXT NOT NULL,        -- [{ r, c, rs, cs, text, bbox?, span_inferred }]
  grid_quality TEXT NOT NULL,      -- 'high' | 'low'
  figure_material_id TEXT          -- 关联图表库中的 result_table 截图 ID
);

-- 2. 统一硬溯源表（单元格 / 原句二选一）
evidence (
  evidence_id TEXT PRIMARY KEY,
  paper_id TEXT NOT NULL,
  kind TEXT NOT NULL,              -- 'table_cell' | 'sentence'
  doc_checksum TEXT NOT NULL,
  status TEXT NOT NULL,            -- 'live' | 'stale' | 'unanchored'
  table_id TEXT,
  r INTEGER,
  c INTEGER,
  row_header TEXT,
  col_header_path_json TEXT,       -- 例如 ["Replica", "PSNR ↑"]
  raw_text TEXT NOT NULL,
  sentence_id TEXT,
  char_start INTEGER,
  char_end INTEGER
);
```

### 1.2 方法档案 × 评测运行 × 归一化指标（单论文内解耦）
```sql
-- 3. 单论文内的方法档案（架构 + 核心参数，一套方法只存 1 份，不随数据集重复拷贝）
exp_methods (
  method_id TEXT PRIMARY KEY,      -- sha256(paper_id | name_norm)
  paper_id TEXT NOT NULL,
  name TEXT NOT NULL,
  is_proposed INTEGER NOT NULL,    -- 1=本文方法, 0=同表基线方法
  arch_summary_zh TEXT,            -- 一句话中文架构骨架
  components_json TEXT NOT NULL,   -- [{ role, name, src:'explicit'|'inferred'|'user', evidence_id? }]
  hyperparams_json TEXT NOT NULL,  -- [{ key, label, raw, num?, unit?, src, evidence_id? }]
  arch_figure_id TEXT,             -- 关联图表库中同论文 architecture 架构图 ID
  method_sentence_ids_json TEXT NOT NULL, -- 关联文字库关键方法/实现原句 ID 列表
  profile_level TEXT NOT NULL      -- 'rich' | 'basic' | 'name_only'
);

-- 4. 实验运行记录（数据集 × 划分 × 实验类型 × 硬件/分辨率条件）
exp_runs (
  run_id TEXT PRIMARY KEY,         -- sha256(method_id | dataset | split | run_kind | variant_label)
  paper_id TEXT NOT NULL,
  method_id TEXT NOT NULL REFERENCES exp_methods(method_id),
  run_kind TEXT NOT NULL,          -- 'main' | 'ablation' | 'efficiency' | 'other'
  variant_label TEXT DEFAULT '',   -- 如 "w/o depth reg" 或 ""
  dataset TEXT NOT NULL,
  split TEXT DEFAULT '',
  modality TEXT DEFAULT '',        -- 如 RGB-D / Monocular
  resolution TEXT DEFAULT '',      -- 未披露留空
  hardware TEXT DEFAULT '',        -- 如 "1x RTX 4090"，未披露留空
  protocol TEXT DEFAULT '',
  extra_json TEXT DEFAULT '{}',    -- 预算/迭代步数等补充条件
  compare_key TEXT NOT NULL,       -- dataset|split|modality（用于快速同条件比对）
  extraction_mode TEXT NOT NULL,   -- 'llm' | 'offline' | 'manual'
  published_ym TEXT NOT NULL       -- YYYY-MM（仅年份时标记 ym_inferred）
);

-- 5. 结构化指标行（强制硬溯源 + 单位归一化）
exp_metrics (
  run_id TEXT NOT NULL REFERENCES exp_runs(run_id),
  metric_key TEXT NOT NULL,
  display_name TEXT NOT NULL,
  raw_value REAL NOT NULL,
  raw_unit TEXT DEFAULT '',
  std REAL,                        -- 如 32.1 ± 0.4 中的 0.4
  canonical_value REAL NOT NULL,
  canonical_unit TEXT DEFAULT '',
  direction TEXT NOT NULL,         -- 'higher_better' | 'lower_better' | 'neutral'
  verified TEXT NOT NULL,          -- 'exact' | 'rounded'
  evidence_id TEXT                 -- 自动抽取强制 NOT NULL；仅手动快录 Ours 允许为空并标 unanchored
);

-- 6. 标准指标与单位换算注册表
metric_registry (
  metric_key TEXT PRIMARY KEY,
  canonical_unit TEXT NOT NULL,
  direction TEXT NOT NULL,
  unit_rules_json TEXT NOT NULL,   -- 如 m→cm(×100), mm→cm(×0.1)；百分比仅限 acc/F1/mAP/IoU，绝不转换 SSIM/LPIPS
  kind TEXT NOT NULL               -- 'ratio01' | 'percent' | 'length' | 'time' | 'mem' | 'db' | 'count'
);
```

### 1.3 持久化任务队列与文件指纹表（替换 `.auto-organized.json` 与内存失败集合）
```sql
paper_file_fingerprints (
  paper_id TEXT PRIMARY KEY,
  size_bytes INTEGER NOT NULL,
  mtime_ms INTEGER NOT NULL,
  sha256 TEXT NOT NULL,
  checked_at INTEGER NOT NULL
);

pipeline_jobs (
  job_id TEXT PRIMARY KEY,
  paper_id TEXT NOT NULL,
  pdf_sha256 TEXT NOT NULL,
  stage TEXT NOT NULL,             -- 'parse' | 'figures' | 'texts' | 'experiments'
  status TEXT NOT NULL,            -- 'queued' | 'running' | 'succeeded' | 'degraded' | 'retry_wait' | 'dead_letter'
  attempts INTEGER NOT NULL DEFAULT 0,
  max_attempts INTEGER NOT NULL DEFAULT 3,
  lease_until INTEGER,             -- 单论文互斥租约到期时间（崩溃后自动回收）
  next_retry_at INTEGER,           -- 指数退避重试时间戳
  last_error TEXT,
  updated_at INTEGER NOT NULL
);
-- 部分唯一索引：确保同一 paper_id 同一时刻最多只有 1 个 running 任务
CREATE UNIQUE INDEX IF NOT EXISTS idx_jobs_running_paper
  ON pipeline_jobs(paper_id) WHERE status = 'running';
```

---

## 2. 双模硬溯源规则（彻底消灭假出处）

1. **`table_cell` 溯源**：
   - 入库前规整 `raw_text`（剔除 `±`、加粗/下划线标记、上标符号），验证解析出的数值严格等于 `raw_value`。
   - 论文重新解析后按三元组 `(表题归一, 行头归一, 表头路径归一)` 重锚；无法唯一命中直接标 `stale`，绝不乱猜。
   - 当 `grid_quality = 'low'` 时照常落库，前端展示「结构为自动重建」提示并附带表格原图截图供人工核对。
2. **`sentence` 溯源**：
   - 复用 `paper_sentences` 的 `doc_checksum` + 字符区间。
   - 数值必须在 `sentenceQuote` 中按**严格词边界**命中（排除 `3DGS` 拆出 `3`、`Table 3` 拆出 `3`）。
   - 仅扫描白名单章节（Abstract 仅作辅助提示、Experiments / Results / Evaluation / Implementation 为主），**硬排除 References / Acknowledgments / Related Work**；命中增量词（`+`、`Δ`、`improves by`、`gain of`）的句子一律拒绝作为绝对指标入库。
3. **硬禁令**：彻底删除 `findBestTableSentence` 与「拿全文第 1 句兜底」逻辑；找不到合法锚点的自动抽取结果直接丢弃，绝不冒充 `live`。

---

## 3. 统一抽取与降级管线（唯一入口 `runPaperMaterialPipeline`）

**删除 `packages/core/bridge/src/experiments.ts` 中重复且随机生成 ID 的正则抽取器**，Bridge 只负责鉴权、校验与转发。每篇论文串行经过 6 步（最多 2 次 Text LLM 调用）：

- **S0 解析与章节路由**：输出全文块、切分 `paper_sentences`，并按标题标注章节角色（`method` / `implementation` / `experiments` / `references` 等）。
- **S1 表格结构还原（兼容零 MinerU）**：优先级 `MinerU HTML（完整展开 rowspan/colspan）→ PyMuPDF find_tables(lines) → find_tables(text) → cell_grid`；多级表头采用「左/上继承」填充路径并标记 `span_inferred`。
- **S2 代码候选生成**：确定性代码扫描每个数值单元格生成候选坐标及表头路径，LLM 不接触原始手抄数字。
- **S3 Text LLM 调用 1（结果表语义映射）**：将全篇表格压缩为 1 次调用，输出「列 → `(dataset, metric_key, unit)`」与「行 → `(method_name, is_proposed, run_kind, variant_label)`」，**仅返回坐标引用**。
- **S4 Text LLM 调用 2（方法档案抽取）**：仅输入 `Method / Implementation` 章节句子，输出本文方法的 `arch_summary_zh`、核心 `components`、关键 `hyperparams` 与 `hardware`，**仅返回句 ID 引用与 `explicit/inferred` 来源标记**。
- **S5 确定性护栏**：按坐标从 S1/S2 原文复制数值并做精确核验；查 `metric_registry` 归一化单位（未知指标不强行换算，仅限同原单位比较）；拦截相对增量与非法实体。
- **离线降级**：未配置 Text LLM 时仅跑 `S0 → S1 → S2 → S5`，按表头匹配注册表，`run_kind='other'`、`profile_level='name_only'`、`extraction_mode='offline'`，诚实告知用户。

---

## 4. 三库联动与生产级后端可靠性

1. **三库轻量联动（只存 ID，零冗余拷贝）**：
   - `exp_methods.arch_figure_id` → 图表库同论文 `architecture` 切图；`table_structures.figure_material_id` → 图表库 `result_table` 切图；`method_sentence_ids` / `evidence.sentence_id` → 文字库 `paper_sentences`。
2. **消除磁盘空转**：后台扫描优先比对 `paper_file_fingerprints` 的 `(size_bytes, mtime_ms)`，变化时才重算 `sha256`（并辅以低频抽样校验）；换新 PDF 必定触发新 `pdf_sha256` 任务重跑。
3. **单论文互斥与子进程硬超时**：通过 `idx_jobs_running_paper` 防止后台整理与手动解析并发覆盖；Python 子进程统一设硬超时，超时强杀整棵进程树（Windows 用 `taskkill /T /F`），输出缓冲上限 4MB。
4. **流式上传与身份/课题安全**：新增 `POST /werden/api/papers/upload` 二进制流式落盘（边收边验 `%PDF-` 魔数与 256MB 上限并算哈希，原子重命名），旧 Base64 接口标记 `deprecated` 平滑过渡；首页元数据解析明确坐标系（`pdfjs` 左下原点 vs `PyMuPDF` 左上原点），按页眉/标题区白名单提取、排除 zenodo/figshare 数据集 DOI，且标题 Jaccard 相似度 ≥ 0.45 才绑定远端身份；未知 `topicId` 返回 400，未传显式归入 `topic-library-inbox`。
5. **按角色隔离凭据与 SQL 分页**：拆分 `text_llm`（文本/表格/方法抽取）与 `vision_vlm`（识图解读）两个角色，每个厂商 `(apiKey, endpoint, model)` 绑定为原子凭据包经 DSH 凭据服务读取，绝不跨厂商混拼或拿纯文本模型识图；列表查询全部下推 SQL 并使用游标分页，返回 `totalCount` 与 `truncated`。

---

## 5. 前端极简三视图展示（不新增 Tab）

沿用现有的 **`总览` / `查指标` / `做对比`** 三视图，自然融入「架构 + 参数 + 条件 + 指标」：
- **总览**：`任务领域 × 数据集` 矩阵，每格仅统计 `run_kind='main'` 的最优值（中性指标不参与极值竞优），附带一句话架构胶囊。
- **查指标（方法配方卡列表）**：卡片头部为「方法名 · 论文 · 年月」，主体依次展示：① 一句话架构骨架与核心组件胶囊；② 关键超参标签；③ 实验条件标签（硬件/分辨率/划分，未披露标「未披露」）；④ 指标数值 + 硬溯源徽章（如 `Table 1 · R5C2 ✓` 或 `P.6 原句 ✓`）。点击展开抽屉可看高亮单元格原表截图、关联架构图与同方法消融行。
- **做对比**：行是方法、列是归一化指标，自带条件比对红绿灯（**绿=同条件可直接比 / 黄=硬件或分辨率有差异 / 灰=数据集或单位不可比，灰色不计算差值**）。

---

## 6. 分期落地计划（每期均须通过全套 6 道门禁）

- **M1（后端底座）**：`Facts` 升至 v6，`pipeline_jobs` + `paper_file_fingerprints` + 单论文互斥 + Python 超时强杀 + 流式上传 + 凭据角色隔离 + SQL 游标分页。
- **M2（表格与硬溯源）**：`table_structures` + `evidence` + 零 MinerU 多级表头还原 + 双模重锚。
- **M3（统一抽取与数据迁移）**：上线 `runPaperMaterialPipeline`（删除 Bridge 重复正则）、`exp_methods / exp_runs / exp_metrics / metric_registry`；旧 `experiment_entries` 置只读，按论文入队重抽后切换。
- **M4（前端三视图升级）**：升级 `ExperimentLibraryPanel` 展示方法架构、核心参数、实验条件、单元格截图高亮溯源与条件比对徽章。
