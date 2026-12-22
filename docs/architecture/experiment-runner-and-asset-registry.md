# 实验执行器、实验室算力守卫与公共资产库架构设计（Plugin-First · Local-First）

> **状态**：已立项 & 已完成 `6.3 astra` 独立工程审阅修订（路线 A · 抓主要矛盾精简版，2026-12-13）  
> **适用范围**：`@werden-science/dsh-contracts`、`@werden-science/dsh-workspace`、`@werden-science/dsh-experiment`、可选独立插件 `@werden-science/dsh-compute-ssh`、`@werden-science/dsh-bridge`、`@werden-science/dsh-ui-kit`  
> **上位约束**：[AGENTS.md](../../AGENTS.md) · [dsh-host-contract.md](dsh-host-contract.md) · [ecosystem-roadmap.md](ecosystem-roadmap.md) · [object-topic-canvas-architecture.md](object-topic-canvas-architecture.md)

---

## 1. 背景与主要矛盾

当前 `@werden-science/dsh-experiment` 已经完成了学术严谨性的核心骨架（事前方案锁定 `lock_protocol`、产物指纹 `record_run`、结果表 `register_result_table`、L1–L3 证据链 `upsert_claim` 与独立审计 `audit_submit_report`），但在真实 ML/科学计算研究中仍存在 **三大断层**：

1. **执行层脆弱且无护栏**：实验分身只能通过裸 `shell` / 进程内 `tool-jobs` 运行脚本，宿主重启即失联（见 `dsh-host-contract.md` H35），缺乏实验室服务器的 GPU 总配额、原子占卡、目录边界和危险命令拦截。
2. **过程监控与证据链脱节**：缺少轻量化、跨学科通用的运行态指标流（loss/metric 曲线、多 Run 并排对比），训练完成后无法幂等、受版本校验地把超参、指标与产物 SHA-256 回流到 `ExperimentDocument`。
3. **外部模型与 Benchmark 缺乏公共资产台账**：外部模型/基准（如 `Juice-1`、`FrontierVideo`、`Qwen2.5-VL`、`Video-MME`）在调研与实验之间靠对话口头传递，无法复用官网/论文核验结论与各服务器的本地缓存路径。

---

## 2. 行业调研结论与架构拍板

综合调研 **OpenScience Workbench (`synthetic-sciences/openscience`)**、**AI-Scientist-v2**、**Agent Laboratory**、**OpenHands SDK**、**MLE-bench / RD-Agent** 及 **SwanLab / Aim / MLflow**，确立 **路线 A + 三条工程共识**：

1. **路线 A（Job Runner 算力派发模式）**：
   - 本地 Werden 工作台拥有唯一数据仓、课题图谱、方案与证据链；
   - 远端实验室服务器仅作为可插拔的 **Compute Target**，通过 `SSH` 派发托管任务并增量拉回日志、指标与轻量产物，不要求在远端部署全套宿主，也不把海量数据集拖回本地。
2. **共识 1 — File-as-Bus（文件即总线）**：
   - 所有受管运行统一以结构化文件作为状态与指标契约：`config.json`、`status.json`、`metrics.jsonl`、`stdout.log`、`summary.json`，杜绝脆弱的终端屏幕抓取。
3. **共识 2 — 本地与远端共用一套极简 Runner 契约**：
   - `ComputeRunner` 仅包含 5 个生命周期原语（`preflight`、`launch`、`status`、`logs`、`stop`）+ 1 个有界产物拉取原语（`fetchArtifact`），避免 SSH 文件系统逻辑泄漏到 `ManagedRunService`；
   - **先本地（`LocalComputeRunner`）跑通闭环，再插拔远端插件（`@werden-science/dsh-compute-ssh`）**，上层实验工具、策略守卫、证据回流与 UI 零改动。
4. **共识 3 — 零依赖 JSONL 底座 + 可插拔开源追踪适配器**：
   - 默认不绑死任何云端 SaaS 或重型数据库；任何语言/学科脚本只需向 `metrics.jsonl` 写一行 JSON 即可实时看曲线与多 Run 对比；
   - 后续通过独立可选插件（如 SwanLab 离线模式 / TensorBoard / MLflow）将第三方日志镜像到同一 `metrics.jsonl` 契约。

---

## 3. 插件化分层拓扑（严格遵守 L0–L3 单向依赖律）

```mermaid
flowchart TB
    subgraph L1["L1 Core (Contracts / Workspace / Bridge / UI-Kit)"]
        C["dsh-contracts<br/>ComputeRunner · ComputePolicy · ManagedRun · ExternalAsset · ExperimentRunnerRegistry 接口"]
        W["dsh-workspace (werden.db Schema v12)<br/>external_assets · compute_targets · managed_runs（原子 GPU 预留）"]
        B["dsh-bridge & dsh-ui-kit<br/>动态探查 ctx.get('werdenExperimentRunner')（零 L1→L3 编译依赖）<br/>/werden/api/{assets,compute-targets,objects/:id/runs}"]
    end

    subgraph L3Core["L3 Experiment Core (@werden-science/dsh-experiment)"]
        P["ComputePolicyGuard<br/>全节点总 GPU 配额 · 目录白名单 · 时长 · 结构化命令校验"]
        R["ManagedRunService (provide werdenExperimentRunner)<br/>File-as-Bus 读写 · 脱敏 · 幂等证据转换回流"]
        LR["LocalComputeRunner (内置默认)<br/>跨平台监督包装器 · 进程身份核验 · 超时与进程树回收"]
        T["受管工具<br/>werden_asset_* · werden_compute_* · werden_run_*"]
    end

    subgraph L3Plug["可插拔算力 / 追踪插件 (独立开关，禁用不影响核心)"]
        SSH["@werden-science/dsh-compute-ssh<br/>SSH Config · execFile · 固定远端 Python 启动器 · nvidia-smi 单卡锁定 · tmux 托管"]
        TR["未来可选: dsh-compute-slurm / dsh-tracker-swanlab"]
    end

    L3Core --> C
    L3Core --> W
    L3Plug -. "ctx.effect 注册 ssh runner" .-> R
    B --> W
    B -. "可选运行时探查" .-> R
```

- **严格零反向依赖**：`ExperimentRunnerRegistry` 接口定义在 L1 `dsh-contracts`；`dsh-bridge` 通过 `ctx.get('werdenExperimentRunner')` 运行时可选读取，绝不在 `package.json` 依赖 `@werden-science/dsh-experiment` 或 `@werden-science/dsh-compute-ssh`。
- **可逆卸载与生成脚本一致**：`@werden-science/dsh-compute-ssh` 登记进 `packages/bundle/science/generate-patch.ts`、`package.json` 与 `tsconfig.host.json`；在 `cordis.patch.yml` 中禁用时，本地实验与核心工作台 100% 正常。

---

## 4. 核心数据模型与隔离运行目录（采纳审阅 P0/P1 修订）

### 4.1 SQLite 轻表扩展（统一 `werden.db`，Schema v11 → v12）

保留 `GRAPH_SCHEMA_VERSION = 8` 不变，仅将 `WORKSPACE_SCHEMA_VERSION` 升至 `12`（沿用 `VACUUM INTO` 升级前备份），新增 3 张轻表：

1. **`external_assets`**（公共素材库：外部模型卡 & Benchmark 卡）
   - `id`、`kind`（`'model' | 'benchmark'`）、`name`、`org_or_authors`、`released_ym`、`summary`
   - `source_url`、`paper_ref`、`official_metrics_json`、`caveats`、`paths_by_target_json`、`tags_json`、`created_at`、`updated_at`
2. **`compute_targets`**（算力节点与实验室规范注册表，**操作者配置、严禁存明文密码/私钥**）
   - `id`（内置默认 `local`，可注册如 `algolab`）、`label`、`kind`（`'local' | 'ssh'`）
   - `host_alias`（仅引用 `~/.ssh/config` 别名，如 `ALGOLab`）、`remote_base_dir`、`python_bin`
   - `policy_json`（`ComputePolicy` 结构化约束，含 `maxGpus`、`allowedGpuIds`、`allowedWorkDirs`、`readOnlyPaths`、`maxWalltimeMinutes`、`allowedSecretEnvNames`）
3. **`managed_runs`**（持久化受管运行台账 + **全节点原子 GPU 预留表**）
   - `run_id`、`object_id`、`topic_id`、`target_id`、`label`、`role`
   - `state`（`'queued' | 'running' | 'completed' | 'failed' | 'stopped' | 'lost'`）
   - `gpu_count`、`allocated_gpu_ids_json`（SQLite 事务原子校验：`SUM(gpu_count WHERE target_id=? AND state IN ('queued','running')) + requested <= policy.maxGpus`，彻底封堵并发双单卡越额！）
   - `handle_json`（`pid`、`supervisorPid`、`processToken`、`tmuxSession`、`remoteRunDir`、`runDir`）
   - `asset_ids_json`、`protocol_hash`、`synced_draft_revision`、`created_at`、`updated_at`、`finished_at`

### 4.2 可变运行目录严格移出 `draft/`（避免与 ObjectStore 版本冻结/回滚冲突）

- **实时可变运行态**：统一落盘于 `SCIENCE_LAYOUT.experimentRunsRoot`（`<UserScienceRoot>/.werden/experiment-runs/<objectId>/<runId>/`），完全位于 `objects/<objectId>/draft/` 之外，避免触发 `ObjectStore` 的 2 MiB 单文件 / 512 MiB 快照 / 5000 条目上限，且回滚对象版本不会误删正在运行的实验！
- **File-as-Bus 文件契约**：
  - `config.json`（结构化执行参数、超参、种子、`assetIds`、`allocatedGpuIds`；**绝不写密钥**）
  - `status.json`（原子重命名更新 `state`、`pid`、`supervisorPid`、`runToken`、`tmuxSession?`、`startedAt`、`updatedAt`、`finishedAt?`、`exitCode?`、`errorTail?`）
  - `metrics.jsonl`（每行一条 JSON：`{"step": 1, "ts": "...", "metrics": {"loss": 0.42}}` 或扁平对象）
  - `stdout.log`（合并 stdout/stderr，全行脱敏后落盘，不截断于 16 KiB）
  - `summary.json`（最终主指标 `headlineMetrics` 与有界产物清单）
- **证据回流才进 `draft/results/`**：`werden_run_sync_evidence` 通过 `runner.fetchArtifact` 拉取有界最终产物，写入 `objects/<objectId>/draft/results/<runId>-summary.json` 及 `<runId>-metrics.csv`，经 `expectedDraftRevision` 乐观锁与显式转换函数同步写入 `ExperimentDocument`（`queued→planned`、`stopped/lost→failed` + `invalidationReason`），且幂等不重复追加；科学主张核验仍由 `werden_experiment_upsert_claim` 与 `werden-audit-referee` 独立把关。

---

## 5. 安全边界与实验室使用规范守卫（诚实边界 · 原子配额 · 零 Shell 注入）

1. **诚实声明执行边界**：`ComputePolicyGuard` 是**受管启动器与编排层硬门禁**，而非内核级 OS 沙箱（无法限制已获准 Python 脚本内部的任意 syscall）；真正硬隔离仍依赖远端账号 Linux 权限 / Slurm / cgroups。
2. **全节点总 GPU 原子预留（`ALGOLab maxGpus=1`）**：
   - 在 SQLite 单事务内计算该 `targetId` 所有 `queued`/`running` 任务的已占 GPU 总数，并发两次 1-GPU 请求时第二次直接拒绝（`POLICY_GPU_QUOTA_BUSY`）；
   - `gpuCount === 0` 时显式注入 `CUDA_VISIBLE_DEVICES=""` 防止 CPU 任务误占 GPU 0；
   - `gpuCount >= 1` 时由 `nvidia-smi` 按空闲显存排序自动选卡，且排除本台账已预留的卡号，强注入 `CUDA_VISIBLE_DEVICES=<id>`。
3. **结构化执行规格 + 跨平台监督包装器**：
   - `launch` 仅接收结构化 `{ executable, args[], scriptPath?, env? }`（**不接受裸 `sh -c` 命令串**），经 `execFile` 启动；
   - **Windows & Linux 本地运行**：由固定轻量 Node 监督包装器（`local-supervisor.mjs`）拉起子进程、写入唯一 `runToken` 环境变量、跨平台强制执行 `maxWalltimeMinutes` 超时、原子刷新 `status.json`；停止时先核验进程存活与 `runToken`（Windows 用 `taskkill /T /F` 杀整棵进程树，Linux 杀 `-pgid` 进程组），若 PID 已被复用/不可核验则标记 `lost` 而绝不误杀无关进程。
   - **Linux SSH 远端运行**：本地仅用 `execFile('ssh', ['-o', 'BatchMode=yes', '-o', 'ConnectTimeout=15', hostAlias, 'python3', '-'])`，将固定远端 Python 启动器与 JSON 载荷通过 stdin 传入（**零远端 Shell 拼接**）；远端以独立 `tmux` 会话（名称含 `werden_<runId>`）托管受管脚本、在远端执行 `timeout` 与 `status.json` 原子更新，停机仅关闭对应 `tmux` 会话。
4. **全行密钥脱敏与环境变量白名单**：
   - 仅允许 `policy.allowedSecretEnvNames`（如 `DEEPSEEK_API_KEY`）按名从宿主环境或 DSH 凭据服务解析并单次注入进程环境（SSH 经 stdin 管道传给远端启动器，不进 `ps` 命令行参数、不写 `config.json`）；
   - 日志与指标落盘/展示前执行全行正则脱敏（覆盖任意行长，不局限于 16 KiB）。

---

## 6. 权限矩阵与「小准 ↔ 实验分身」调度闭环

### 6.1 工具清单与严格角色隔离

| 工具 | 授权角色 | 性质 | 职责 |
| --- | --- | --- | --- |
| `werden_asset_list` / `werden_asset_get` | 全部科研角色只读 | 纯本地只读 | 检索公共素材库中的模型卡与 Benchmark 卡 |
| `werden_asset_upsert` | `werden-supervisor`、`werden-literature`、`werden-ideation`、`werden-experiment` | 受管写入 | 登记/更新外部模型或基准（含官网核验结论与各节点本地路径） |
| `werden_compute_list` | `werden-supervisor`、`werden-experiment` | 纯本地只读 | 查看算力节点与策略红线（如 `algolab: maxGpus=1`） |
| `werden_run_status` / `werden_run_logs` | `werden-supervisor`、`werden-experiment`（`refresh` 仅 `werden-experiment`） | 缓存只读 / 远端刷新分离 | 查看单/多 Run 缓存状态、日志尾与 `metrics.jsonl` 曲线 |
| `werden_run_preflight` / `werden_run_launch` / `werden_run_stop` / `werden_run_sync_evidence` | **仅 `werden-experiment`** | 算力执行 / 证据导入 | 预检空卡、过策略启动、安全停机、幂等回流 `ExperimentDocument` |

- `compute_targets` 的策略与可执行文件配置归**操作者/工作台管理面**（HTTP Bridge / 设置），实验分身无权自行提高 `maxGpus` 或放宽目录白名单。
- 审稿人角色（`werden-audit-referee`、`werden-ideation-referee`）通过 `role-tools.ts` 保持严格只读，无法调用任何 `launch`/`stop`/`upsert`。

### 6.2 端到端协作闭环

1. 研究者向「小准」提出实验需求（如「在 ALGOLab 用最多 1 张卡在某 benchmark 上用 ds-flash 跑几组实验」）；
2. 小准调 `werden_asset_list` + `werden_compute_list` 确认已有资产与 `algolab (maxGpus=1)` 红线，在画布复用或提议创建 `experiment` Object，并派发 `werden-experiment`；
3. `werden-experiment` 调 `werden_run_preflight` 确认连通性与空卡 → 按 `ExperimentDocument` 登记/锁定方案（引用 `linkedAssetIds`）→ 编写遵循 File-as-Bus 的实验脚本 → 用 `werden_run_launch` 启动多组对照 → 监控 `status`/`logs`/`metrics.jsonl` → 调 `werden_run_sync_evidence` 幂等同步 L1 产物指纹与 `draft/results/` 结果表 → 调 `werden_experiment_upsert_claim` 并回报小准；
4. 小准只读核验后向研究者汇报，并可直接续派 `werden-figures` 读 `draft/results/` 出图。

---

## 7. 分期实施与强制验收门禁

1. **Phase 1（底座 + 本地优先 MVP）**：
   - `dsh-contracts`（新增 `experiment-runner.ts` + `experimentDocument.protocol.linkedAssetIds?`）
   - `dsh-workspace`（Schema v11→v12：`external_assets`、`compute_targets`、`managed_runs` + `SCIENCE_LAYOUT.experimentRunsRoot`）
   - `dsh-experiment`（`ComputePolicyGuard`、`LocalComputeRunner` + 跨平台监督包装器、`ManagedRunService`、全套工具与证据转换）
   - `dsh-bridge` + `dsh-ui-kit`（可选服务探查路由 + 实验对象 Runs & 曲线对比轻量面板）
2. **Phase 2（插件化 SSH 远端 + ALGOLab 1-GPU 实测）**：
   - 独立包 `packages/experiment/compute-ssh`（`@werden-science/dsh-compute-ssh`）+ `generate-patch.ts` 登记 + `compute-ssh-disabled.spec.ts`
3. **四类强制验收用例（单测 + 真机）**：
   - **Windows 本地**：运行中重启接管、停止整棵进程树、拒绝误杀已复用 PID（`lost` 状态）；
   - **ALGOLab 远端（`maxGpus=1`）**：并发双 1-GPU 拦截、2-GPU 拒绝、SSH 断连恢复与预留回收、真实多组对照实验跑通；
   - **证据回流**：重复同步幂等、并发草稿修订冲突拒绝、产物篡改 SHA-256 拒绝、运行中对象回滚不破坏实时任务；
   - **插件隔离**：禁用 `@werden-science/dsh-compute-ssh` 时本地实验正常；禁用 `@werden-science/dsh-experiment` 时其余工作台正常。
