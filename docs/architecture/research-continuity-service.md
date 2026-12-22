# 科研连续性服务设计

> 状态：第一期后端已接线，完整验收见第 11 节的目标，不代表已通过。
>
> 更新日期：2026-12-12
>
> 适用范围：WerdenSci 的课题长期管理、研究轨迹、里程碑与断点续接

## 1. 目标

WerdenSci 需要让研究者在数周或数月后重新打开同一课题时，仍能回答：

- 课题研究什么，当前处于什么阶段；
- 上次确认了什么，为什么改变路线；
- 哪个猜想由哪个观察或实验产生；
- 哪些路线失败、搁置或仍待复核；
- 下一步是什么，哪些事项需要研究者确认。

**画布负责可视化科研轨迹；科研连续性服务负责让轨迹可追溯、可恢复、可审计。** 本服务不另建画布、节点或 Object 体系。

### 1.1 第一期已实现的路径

1. `bridge` 在启动及收到提交后通知时，按活动课题从持久游标分页回放。只投影允许的字段；无关事件只推进游标，不能据此推断研究结论。序列缺口 `SEQ_GAP` 会停止该轮推进。
2. `workspace` 在同一数据仓维护审批记录。主控提出 `decision` 或 `milestone` 时，必须给出本题的 `sourceSeqs` 和对应 `refs`。引用可以是 Question 版本、冻结 Idea 的候选、冻结 Experiment 中锁定方案下的运行与结果表或已验证主张。冻结及回滚事件提供版本指针，不代替领域审计。
3. 研究者显式同意后，提议才从 `pending_confirmation` 变成 `confirmed`；拒绝为 `rejected`。更正用 `supersedesId` 指向旧记录，批准后旧记录为 `superseded`。引用失效时读侧提示 `needsReview`，不抹去历史。
4. 同题换主控会话后，`agents` 从现有课题摘要、投影与近期审批记录组合短版续接上下文。审批和工具契约见第 6 节。

下文的产品决策、领域事件清单与验收目标描述设计范围。**本期没有新增工作台确认卡、批量批准、主路线调度或跨课题记忆发布**；记录路线变化的决策不等于改变任务队列。

## 2. 产品决策

1. **保留完整探索历史**：失败路线、被否定的猜想、证据不足和搁置事项都保留；正式视图可折叠，不删除历史。
2. **自动记录，人工确认**：结构化事实自动登记；模型判断、研究方向变化、正式里程碑、正式决策和跨课题记忆必须经过确认。
3. **计划与实际并存**：既支持目标和验收标准，也支持从实际观察中形成转折；偏离计划必须保留原因。
4. **跨课题经验受审阅后共享**：候选经验默认只在来源课题可见，研究者审阅后才进入共享科研记忆。
5. **不把 Skill 当事实源**：Skill 负责行为路由；后端服务负责持久化、版本、权限、确认和降级。

## 3. 与现有模块的边界

| 模块 | 继续负责 | 连续性服务只做的连接 |
|---|---|---|
| `QuestionCanvas` | 科学问题、问题版本、问题边和 Object 投影 | 记录问题修订、提议采纳、版本引用 |
| `ObjectStore` | Object 正文、草稿修订、冻结版本、来源 | 保存 Object/版本指针，不复制正文 |
| `ideation` | 候选、评分、对抗审查、选定假设 | 记录候选/假设的确认变化 |
| `experiment` | 实验方案、运行、数据、证据链、审计 | 记录运行状态和结果引用，不代判科学结论 |
| `agents` | 真实 DSH Session、Preset、派发、运行状态 | 记录来源会话和派发事实 |
| `knowledge` | 证据、科研洞察、审阅和跨课题知识 | 生成共享记忆候选，不绕过知识审阅 |
| `workbench` | 画布、详情栏、确认卡、续接界面 | 消费 snapshot，不自行写事实 |

**禁止**：第二套画布节点、第二套 Object、完整对话副本、独立的项目状态 Markdown 事实库、把模型推断直接写成结论。

## 4. 服务职责

第一期不新增 `packages/core/research-continuity`、bundle 条目或 client 包。先复用现有 `core/workspace` 的 durable `facts.events` / `eventsSince`、`core/bridge` 的宿主事件安全投影，以及 `core/agents` 的 binding-aware context contributor。待事件词典和 DTO 稳定后，再按工作区两层拓扑决定是否抽成独立包。

**唯一事实源**：`facts.events` 是权威事件日志，使用其全局 `seq`、`latestEventSeq()` 和 `eventsSince()`。`werden-science/event` 只作唤醒通知，不能作为事实源。投影、checkpoint 和 brief 可重放；审批正文和修订记录则是同库业务事实，不是可丢弃的缓存。审批写入与 `continuity-review` 事件在同一事务中完成，事件仅含指针和状态，不含理由或候选正文；禁止另建第二套不可对齐的 `continuity_events` 权威日志。未来外部事件若必须进入，必须保留 `sourceSeq/sourceEventId`，并视为可重建 inbox。

### 4.1 研究事件

只登记可追溯的结构化变化：

- Object 版本发布、归档；
- Question 修订；
- Proposal 创建、采纳、拒绝；
- Idea 验证标准锁定；
- Experiment Run 开始、完成、失败、无效；
- Session 派发、确认和结束；
- 用户确认的决策、路线变化和阶段切换。

事件投影至少保留：`sourceSeq`、稳定事件类型、发生时间、可解析时的 `topicId/sessionId`、来源对象及版本、操作者和最小摘要。事件本身不重复写入事实日志；projection 更新必须以 `sourceSeq` 幂等，checkpoint 与投影更新同事务。对应结构化写入与事件若无法同事务完成，必须使用来源键重放，不得静默补写。

下表是事件对接目标，不表示每种来源已生成独立投影。当前版本引用与审批关联重点使用 `question-canvas-updated`、`object-version-frozen`、`object-rollback` 和 `continuity-review`。

| 来源事件 | 连续性用途 | 处理边界 |
|---|---|---|
| `object-ready/archived/deleted` | Object 生命周期与版本引用 | 删除/归档只标记 stale/degraded，不删除历史投影 |
| `topic-object-shared/moved/removed` | 当前课题挂载范围变化 | 重新按 topic 权限过滤，不复制另一课题决策 |
| `agent-activity` | 运行/派发 checkpoint | 区分 AgentRun 与实验文档 run，不复制 terminal/output |
| `session-message/status/stream-start/end` | 会话进展信号 | 仅绑定科研会话；delta 聚合后丢弃，不保存完整 transcript |
| `ingest-updated` | 素材/证据处理状态 | 只留 stage、状态和稳定错误码，不留路径或原文 |
| `knowledge-updated` | 已审阅洞察/证据索引变化 | 只引用 insight/card ID 与 revision |
| Question/Experiment/Idea store 事件 | 问题、实验、选题变化 | 必须先纳入事件词典；未知类型只返回 `UNKNOWN_EVENT_TYPE` degraded |

源事件缺少 topic/session/object 关联、无法通过绑定解析权限、schema 未知、序列 gap 或乱序时，不生成正式科研事实，标记稳定 `degraded.reason` 并要求 snapshot/replay。

### 4.2 待确认事项

以下是候选分类目标。P0 可捕获待核实的对话线索，但不为它们自动定性；审批队列仍只接受第 6 节的显式提议：

- 新观察；
- 新猜想候选；
- 可能的路线变化；
- 可能的里程碑；
- 可能的跨课题经验。

它们必须标记 `draft` 或 `pending_confirmation`，不得进入正式结论、正式周报或主路线。

### 4.3 决策与里程碑

正式决策回答“为什么选 A 而不是 B”；正式里程碑回答“发生了什么有意义的转折”。两者都引用已有事实，不复制对象正文。

里程碑字段方向：

- 标题、前后变化、发生时间；
- 关联 Question/Idea/Experiment/Object 的不可变版本引用；
- 证据和来源会话；
- 被排除方案、理由和下一步；
- `draft | pending_confirmation | confirmed | superseded` 状态；
- 确认人、确认时间和修订号。

后续交互设想：普通事实自动进入时间线；可能的转折合并成一张确认卡。一次阶段复盘可以批量确认多条，但每条里程碑保留独立状态和来源。

### 4.4 续接简报

`ContinuityBrief` 是派生缓存，不是新的事实源。以下是完整简报目标，并非当前 DTO 字段清单：

- 课题背景和核心问题的短版；
- 已确认目标、非目标和当前阶段；
- 最近确认转折；
- 活跃路线与路线状态；
- 当前阻塞、待复核和待确认；
- 下一步建议；
- 科研记忆命中数或未初始化状态。

背景不单独维护成第二套事实：由项目定义、已确认问题/目标和决策记录生成。只有项目定义或重大决策发生变化时才更新背景简报，不为每个普通事件反复编译。简报必须区分已确认内容、候选和模型建议。

## 5. 数据与版本原则

1. 事件保存结构化摘要、版本引用和最小原文片段指针；完整对话仍归 DSH 会话历史管理。
2. 引用精度至少达到：Question + version；Idea + frozen version + candidate；Experiment + plan version + run + result/claim。
3. 未冻结版本只能作为草稿依据，界面必须显示降级；缺少可靠来源时不能伪装成功。
4. 更正采用追加事件和新版本，不覆盖旧事实；旧里程碑必须能还原当时所见。
5. 幂等键防止重试重复生成事件或里程碑；过期确认和版本冲突必须拒绝。
6. 共享 Object 的两个课题共享正文版本，但不自动共享各自的决策、路线和未确认草稿。

## 6. 会话与权限

### 6.1 科研会话

只有活跃、无父会话的 `werden-supervisor` 可用以下工具。执行时复核会话、课题、Preset 和调用方身份；课题及来源会话从绑定取得，不接受模型指定。子会话及非主控科研会话只注入课题阶段，普通 DSH 会话不注入。

- `werden_continuity_read`：无参，返回背景、`provisional`、阶段、阻塞、近期审批、至多 10 条未处理 `clues`、可用于提议的 `sources` 和降级状态，不返回全部日志。
- `werden_continuity_dismiss`：研究者要求忽略时提交 `clueId`、`expectedRevision`。只关闭本题线索，不撤回已确认记录。
- `werden_continuity_propose`：提交 `opId`、`kind`、`title`、`before`、`after`、`rationale`、`next`、`sourceSeqs`、`refs`，可附 `excluded`、`supersedesId` 和 `clueId`。关联线索不能免除版本证据校验；`clues[].sourceSeq` 指向对话结束，不是 `sources[].seq`。提议与关闭线索同事务，失败不关闭。成功返回确认标识、状态、修订号和降级字段。没有模型审批工具。

### 6.2 研究者审批

以下路径相对 `/werden/api/topics/:topicId/continuity`。由宿主 `connection.admit` 验证 owner；身份验证和查看记录都不等于同意。

| 请求 | 行为 |
|---|---|
| `GET /pending` | 返回 `{items}`，仅按待确认状态筛选；过期项仍可能在列，需检查 `expiresAt` 和 `needsReview`。 |
| `GET /reviews` | 返回 `{items}`，包括该课题已确认、被替代和被拒绝的记录。 |
| `POST /confirmations/:id/resolve` | 请求体只接受 `{opId, expectedRevision, decision}`，决定为 `approve` 或 `reject`，返回处理后的单条记录。 |

重试同一操作复用 `opId`。异参复用、旧修订或版本冲突返回 409；已过期返回 410。禁止在请求体中替换课题、确认标识或身份。

## 7. Skill 与后端协作

仓内 [project-manager](../../packages/core/skills/skills/supervisor/project-manager/SKILL.md) 是主控按需加载的路由 Skill，提示何时读取、提议、核实或说明降级，不修改用户原技能。即使未加载它，绑定检查、证据校验和审批仍由后端执行。

当前 `continuity` 贡献者为主控提供最多 1200 个 UTF-16 码元的短版上下文，不是固定 token 预算。近期已确认和待确认记录各取至多两条；需复核的记录不作为有效确认，下一步优先采用有效确认中的建议。

### 7.1 P0：背景与对话线索

- **读简报不调用模型。** 接管时简述目标、已确认转折的原因和下一步，日常不强制输出整份报告。优先读低频背景缓存，缺失时回退课题摘要。无项目摘要时，明确口述的研究背景可作为种子，必须标记 `provisional`（口述待核实），不改写正式目标。课题定义、已确认决策等输入按指纹去重，不随每条普通消息重新生成。
- **回合结束后异步检查。** [回合适配](../../packages/core/bridge/src/continuity-capture.ts) 依持久游标处理受管原生主控的 `turn/end`，按 `hostSeq` 定位宿主历史，仅从已完成回合的可见用户文本寻找信号。跳过私有、注入及敏感片段；同轮已有成功提议时抑制重复候选。无信号不触发该轮模型提取。规则可能漏掉隐晦表达，不保证发现所有变化。
- **只保留摘要和来源。** [抽取器](../../packages/core/bridge/src/continuity-extraction.ts) 按需使用宿主模型，不附完整历史、不给执行工具。线索按课题、会话与宿主回合末序号去重；简报仅展示至多两条待核实线索。用户可忽略，或补齐正式证据后显式提议。后台生成的摘要无权认定实验结论、改变路线或启动任务。

## 8. 资源动作与路线状态（后续设计）

第一期不自动改变正式主路线。系统可根据已确认的 Question/Idea/Experiment 关系生成路线集合初稿，由用户在确认卡中增删并形成路线快照。

当出现“先别在这个方向上花算力”等隐含变化信号时：

1. 进入 `route_change_pending`；
2. 暂停该路线新的派发和排队启动；
3. 已运行实验继续运行；
4. 生成确认卡，允许修正路线成员；
5. 用户确认后，才写正式决策/里程碑和正式路线状态。

中止正在运行的实验必须另行询问，不由隐含表达自动执行。

## 9. 失败边界与恢复

必须覆盖以下失败场景：

- source sequence gap、重复、乱序、checkpoint 与投影不一致；
- 事实写入后投影前崩溃；恢复后按 checkpoint 重放；
- brief 使用过期 `asOfSeq`；必须标注 stale，不冒充最新；
- 并发确认、`expectedRevision` 冲突和过期 proposal；拒绝旧确认；
- Object/Question 版本修改、实验标准修改、证据撤回后的 `needs_retest`；
- `experiment` 的 failed/invalidated 与 `agent_runs` 的 interrupted 分开表达；
- owner/session binding/preset/topic 不匹配、归档课题、插件 disabled；
- 敏感字段、凭据、runtime/developer 原文或完整 transcript 泄漏。

共享 Object 在两个课题间只能共享正文版本；任何课题决策、路线、未确认草稿都必须按 topic 隔离。

## 10. 降级行为

当前主控读工具用 `degraded` 与 `reason` 表示尚无投影（`NOT_PROJECTED`）、简报落后（`STALE_BRIEF`）或来源不可用（`SOURCE_UNAVAILABLE`）等情况；短版上下文提示核对来源。越权、业务冲突和取消直接报错，不当作正常空结果。审批接口按 HTTP 状态和错误码返回失败。

P0 对历史读取失败、模型不可用和抽取异常保留稳定原因。主控读工具通过 `captureReason` 单独提示背景或线索问题，即使主投影同时过期也能区分；不能将降级提示当作研究者原话。存储不可读时不把内部报错原文塞进提示词。

以下为完整产品要求，尚无独立服务开关或新增客户端降级界面。连续性服务不可用或被禁用时：

- 普通对话和已有领域工具继续可用；
- 模型和界面明确显示“未写入长期课题连续性记忆”；
- 不把临时日志或 Markdown 静默当作第二事实源；
- 恢复后只补写有可靠来源的事实；无法补写的部分标记为未记录。

任何检索、解析或续接降级都必须返回 `degraded` 与 `reason`，不得显示为成功。

## 11. 第一阶段范围与验收

第一阶段端到端验收目标如下。第 1.1 节的后端接线不等于每一环都已自动化，也不代表真实宿主或完整门禁已通过：

```text
Question
  -> confirmed Idea / hypothesis
  -> locked verification criteria
  -> Experiment Run
  -> result / observation
  -> candidate new Idea
  -> confirmed route change
  -> confirmed milestone
  -> next-session ContinuityBrief
```

验收必须覆盖：

- 新猜想能找到触发实验的具体观察和当时标准；
- 实验失败、假设被证伪、证据不足三者不混淆；
- 一个实验检验多个猜想时分别记录关联和状态；
- 修改标准、重跑或撤回证据后，旧里程碑仍可还原并提示复核；
- 重试不重复记账，过期确认不能覆盖新证据；
- 换会话后可恢复背景、最近转折、阻塞和下一步；
- 未确认提议不进入正式结论；
- 服务停用时明确降级，画布和普通科研工具不崩溃。

第一阶段不包含：全量历史自动回填、第二张画布、日历/甘特图、全自动跨课题记忆、自动中止运行任务。

### 11.1 P0 验证路径

在仓库根目录运行 `pnpm exec vitest run packages/core/agents/tests/continuity.spec.ts packages/core/workspace/tests/continuity-capture.spec.ts packages/core/bridge/tests/continuity-extraction.spec.ts packages/bundle/science/tests/continuity-p0.spec.ts --no-cache`。分开核对以下行为：

1. 普通对话不增加模型调用；口述背景仅作待核实资料。重放同一轮不重复创建线索，换主控后能找回本题线索，其他课题及分身不泄露内容。
2. 缺少版本依据不得晋升；有依据的提议仍待审批；忽略、拒绝和正式确认是三种不同动作。
3. 模型不可用、读取失败、过期绑定和插件卸载不产生虚假的正式结论；控制台错误不得泄露原文。

上述命令是复验入口，不是验证结果。替身模型可验证调用次数和降级分支，不能证明真实模型提取质量或真实宿主兼容性；后者需另列宿主版本、所用模型、实测步骤和结果。无授权模型时记 `EXTERNAL_REQUIRED`。

## 12. 后续阶段

- **第二阶段**：路线资源闸门、阶段出口、阶段复盘导出、并行任务汇总。
- **第三阶段**：跨课题经验审阅、结题归档、历史比较和更丰富的画布时间投影。

以上边界以现有 `QuestionCanvas`、Object、Idea、Experiment、Agents 和 Knowledge 契约为基础；实现前应先与画布负责人对齐新增 DTO 和事件类型，不直接修改现有画布布局。
