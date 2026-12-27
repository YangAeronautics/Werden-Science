# 领域知识插件（`@werden-science/dsh-knowledge`）架构

本文固化本地跨论文浓缩引擎的落地形态：数据面、入库阶段、会话上下文、Bridge 接口、开关与降级。宿主能力一律以 [宿主契约速查表](dsh-host-contract.md) 为准，模型直调见 **H63**，默认模型目录见 **H52**，会话上下文贡献见 **H55**。

已拍板的三项决断：

1. **默认开启。** `domainKnowledgeAutoExtract` 与 `domainKnowledgeDefaultInChat` 缺省都按开启处理（字段缺失即 `true`）。没有洞察时会话零注入；没有可用模型时抽取记为 `skipped` 或 `degraded`，不报错、不阻断论文。
2. **不接外部 API。** 只做本地浓缩，没有 InsightPro 连接器，也没有 `external-api` 证据来源与相关开关。
3. **Wave 0–4 一次落地**，界面部分仍按跨仓纪律先在 Agent-UI 提 PR，再锁定提交号 `pnpm run ui:sync`。

净室说明：机制参考 InsightPro 的「二阶脉络浓缩、反例检索、活的洞察防漂移、死胡同沉淀」思路，代码与提示词全部重写，不引入其源码或数据集。

---

## 1. 分层与依赖方向

| 层 | 包 | 本线新增 |
| --- | --- | --- |
| L1 契约 | `core/contracts` | `knowledge.ts`：卡片、脉络、洞察、证据类型；`insightDraftDefects` 准入校验；`resolveSessionDomainKnowledge`；`normalizeKnowledgeModelSelection`；`DomainKnowledgeIngestProvider` / `DomainKnowledgeService` / `SessionContextContributor` 与 Cordis `Context` 增强 |
| L1 数据面 | `core/workspace` | Schema v7；`SqlKnowledgeStore`；`ingest_jobs` 的 `condensing` 阶段；`session_context_options` 表；四个偏好字段 |
| L1 编排 | `core/agents` | `Orchestrator.registerContextContributor` / `listContextContributors`；`decorate.ts` 为每个 Werden 会话挂上贡献者的上下文、工具与关闭态守卫 |
| L1 接口 | `core/bridge` | `knowledge/*`、`sessions/:id/context-options`、提示时 `domainKnowledge`、引擎设置与 `requeue-condensing` |
| L2 插件 | `global/knowledge` | 引擎、强弱模型调用、贡献卡抽取、课题蒸馏、反例审查、会话贡献者 |
| L3 队列 | `literature/core` | `IngestSupervisor` 的 `condensing` 零导入探针与队列空闲回调 |

L1 不依赖 L2。插件行 `werden-knowledge` 设为 `disabled: true` 时，工作台、提示、论文入库照常运行（`packages/bundle/science/tests/knowledge-disabled.spec.ts`）。

---

## 2. 数据面（`werden.db` Schema v7）

全部落在 `<UserScienceRoot>/.werden/` 的同一数据库里，不上画布，不写宿主会话日志。

- **`paper_cards`**：每个 `(paper_id, parse_id)` 一张贡献卡，绑定不可变解析版本。字段：问题、既有假设、作者押注、方法、关键结果、消融是否支持押注、负面发现、意外、使能、淘汰、`anchorIds`、`readDepth`（`abstract` / `body` / `full`，按实际读到的比例如实标注）。锚点必须属于该解析版本；内容过密钥扫描。`paper_cards_fts` 为 trigram 全文索引。
- **`research_threads`**：每课题最多 12 条，按名称保持 ID 稳定。含论文角色与趋势笔记（变化、不变、放弃的路线、张力、有效做法、异常、尚无人认领的下一步）。
- **`domain_insights`**：`topic_id` 可为空（跨课题通用）。`kind` ∈ `method / taste / dead_end / anomaly / tension`，`status` ∈ `draft / reviewed / disputed / needs_review / archived`。准入硬校验：`method` 必含 `worksWhen + cost`；`taste`、`tension` 必含 `priorBelief + rulesOut`；`dead_end` 必含 `revivalCondition`；`anomaly` 必含 `expectation + discrepancy`；落库时必须带 `counterEvidenceStatus`。同类同表述（规范化后）合并为证据追加，不重复建条。
- **`insight_evidence`**：`stance` ∈ `support / contradict`，`source_kind` ∈ `paper / local-experiment / author-claim`。论文证据必须带属于该论文的锚点；没有锚点的模型归纳降为 `author-claim`。
- **`knowledge_distill_state`**：每课题最近一次蒸馏的时间、结果、原因与新建条数。
- **`session_context_options`**：会话级覆盖位 `domainKnowledge: boolean | null`。单独成表，`bindSession` 的幂等比较不受影响。

**防漂移**：自动流程只能追加证据、调整置信度、记录反例检索结论、追加衍生 ID、置 `needs_review`。改 `statement / scope / rulesOut`、置 `reviewed / disputed`、归档，只能经人工 `review` 并带 `expectedRevision`；过期修订返回 `VERSION_CONFLICT`。已审定的洞察一旦挂上反证，自动回到 `needs_review`。

**迁移**：SQLite 不能就地放宽 CHECK，`ingest_jobs` 在打开事务内复制重建一次；整库迁移沿用 v6 的自动备份。

---

## 3. 入库阶段：`parsing → deriving → embedding → condensing → ready`

- `condensing` 只对论文生效；上传件直接 `skipped`（`NOT_A_PAPER`）。
- `IngestSupervisor` 用 `ctx.get('werdenKnowledgeIngest')` 探测插件，不做编译期导入。插件缺席记 `KNOWLEDGE_DISABLED`，用户关闭自动抽取记 `AUTO_EXTRACT_OFF`，缺解析记 `KNOWLEDGE_PARSE_MISSING`（`degraded`）。
- 抽取失败或 120 秒看门狗超时只把该论文的 `condenseStatus` 记为 `degraded` 并保留原因；论文本身仍是 `ready`。
- 向量检索不可用时不再让论文停在 `degraded` 不动：`degradeEmbedding` 记下 `EMBEDDING_UNAVAILABLE`，论文继续走 `condensing`，最终以 `degraded` 结束并保留该错误。
- `requeue-condensing`（可选 `sourceId`）只重排已完成且卡片未落定（未做、跳过或降级）的论文，**不清空**任何前序检查点。
- 队列清空时把本轮产出卡片的课题交给 `onQueueIdle`；插件在某课题攒够 `distillThreshold`（默认 3）张新卡后防抖启动蒸馏。调度异常只记入 `lastError`，不打断入库。

---

## 4. 模型调用（H63）

- 后台调用直接走 `ctx.llm.prepareCall → stream → BlockAssembler`，不建 DSH Session，`purpose: 'werden-knowledge'`。
- **弱模型**：贡献卡抽取、反例立场判定。未指定推理档时经 `ConfigureCall` 取该路由的最低档。**强模型**：课题脉络与洞察蒸馏，沿用默认或用户指定档。
- 选择顺序：用户为该档指定的模型 → （弱档）强档的选择 → H52 `modelCatalog().default`。三者都没有时返回 `KNOWLEDGE_LLM_UNAVAILABLE`。
- 宿主服务不重试，插件按 `PreparedLlmCall.retryPolicy` 自行退避：`normal` 只重试 `retryableCodes`，尊重 `providerRetryAfterMs`，本地最多 `maxAttempts`（默认 3、上限 6）次。
- 凭据、配额、限流耗尽、上下文超限、未知模型、服务端或传输故障、空回复等码映射为带同名原因的降级；其余码视为本次抽取失败。调用方的取消原样传播，不报降级。

---

## 5. 会话上下文

`dsh-agents` 对每个已绑定、未归档、`dsh-native` 的 Werden 会话挂上全部已注册贡献者。普通 DSH 会话不受影响。

- **Layer A（每轮求值的上下文）**：`werden:contrib:werden-knowledge`，order 320。没有洞察也没有脉络时返回空串，零注入。有内容时按「已审定优先 → 死胡同/异常/张力/取舍优先于方法 → 净支持数 → 置信度」排序，硬预算 1,600 估算 token（CJK 字符各计 1，其余每 4 字符计 1），每行 `[ID前8位 | 类型 | 状态 | +支持/-反证 | 本课题/通用]`，并附使用纪律：这是二手浓缩索引，引用数值、公式或原话前须用 `werden_knowledge_inspect` 回查锚点。
- **Layer B（受控工具）**：`werden_knowledge_search`、`werden_knowledge_inspect`、`werden_knowledge_threads`、`werden_knowledge_record_dead_end`、`werden_knowledge_distill`。工具的课题一律取自会话绑定，不接受参数指定。
- **关闭态**：会话关掉领域知识后，上下文渲染为空串，自家工具经守卫返回 `CONTEXT_FEATURE_DISABLED` 并说明如何重新开启。渲染异常只降为一行「暂不可用」，不影响会话。
- 开关求值：`resolveSessionDomainKnowledge(会话覆盖位, 全局默认)`，覆盖位为 `null` 时跟随全局默认，全局默认缺省为开。

---

## 6. Bridge 接口

| 路由 | 方法 | 说明 |
| --- | --- | --- |
| `knowledge/summary?topicId=` | GET | 插件停用时也返回 200：`ready: false`、`degradedReason: 'KNOWLEDGE_DISABLED'`，计数为 0，不编造 |
| `knowledge/insights?topicId=&kind=&status=&limit=` | GET | 带课题时同时返回脉络；插件停用返回 503 `KNOWLEDGE_UNAVAILABLE` |
| `knowledge/insights/:id` | GET | 洞察与全部证据 |
| `knowledge/insights/:id/review` | POST | `{ action: accept \| dispute \| archive \| edit, expectedRevision, note?, statement?, scope?, rulesOut? }`；过期修订 409 |
| `knowledge/distill` | POST | `{ topicId, force? }`，立即返回 `started / running / idle / degraded` |
| `sessions/:id/context-options` | GET / PUT | `{ domainKnowledge: boolean \| null }`，回显 `effective`；外部直聊会话不支持 |
| `sessions/:id/prompt` | POST | 可选 `domainKnowledge: boolean`，在宿主开始本轮之前写入覆盖位；不透传给宿主 |
| `settings/engines`、`preferences` | GET / PUT | 新增两个开关与 `knowledgeWeakModel` / `knowledgeStrongModel`；模型须在 H52 目录的可路由提供方里存在，推理档须被该模型支持，`null` 表示跟随宿主 |
| `ingest/status`、`ingest/control` | GET / POST | 任务带 `condenseDone / condenseStatus / condenseReason`；控制新增 `requeue-condensing`（可选 `sourceId`） |

---

## 7. 界面契约（Agent-UI → `ui:sync`）

落在 Agent-UI 的 `block-model-settings`（「领域知识与强弱模型」卡片）、`block-ingest-queue`（`condensing` 阶段与单篇重抽）、`block-composer-panel`（胶囊与弹层）三个注册项，利弊文案由共享的 `domain-knowledge-tradeoffs` 库提供，设置卡与输入舱展示同一份文字。

- **设置 · 模型与解析配置 ·「领域知识与强弱模型」卡片**：强、弱模型下拉（数据来自 `GET models`，含推理档，缺省「跟随宿主」），入库自动抽取开关与「补抽历史论文」按钮，新会话默认启用开关，以及并列好处与代价的说明。
- **输入舱 ·「领域知识」胶囊**：四态 `on / off / pending / unavailable`，分别对应「开（N 洞察）」「关」「抽取中 / 待抽取」「未就绪（原因 + 去设置）」。弹层含本会话开关（注明是覆盖还是跟随默认，可一键恢复）、当前课题概览与「立即蒸馏」，以及固定的利弊提醒：
  - 好处：跨论文脉络视野；自动带入反例与死胡同；约 1.5K token 的高信噪比索引。
  - 代价与建议关闭的场景：额外的抽取与上下文 token；二阶浓缩会丢细节，数值和公式仍须回查原文；可能形成先入为主的锚定，或滞后于最新预印本。做逐字原文核查、纯原始数据分析、从零发散或极限省 token 时建议关闭。
- 「前往设置」通过工作台的 `settingsRequest`（`nonce + tab`）打开设置弹窗的 `models` 页签，宿主无需额外路由。
- 样式只用 `[data-werden-ui]` 作用域与 OKLCH 语义令牌。

---

## 8. 验收与已知边界

- 单测：`core/workspace`（存储、迁移、准入与防漂移）、`core/agents`（贡献者挂载、守卫、卸载零残留）、`global/knowledge`（模拟 `ctx.llm` 的成功、`RATE_LIMIT` 重试、`MISSING_CREDENTIAL` 降级与端到端队列）、`literature/core`（`condensing` 探针与补抽）、`core/bridge`（全部路由）、`bundle/science`（插件行停用与热启停）。
- 离线冒烟：`scripts/scripted-knowledge-model.mjs`。
- **EXTERNAL_REQUIRED**：真实外部模型的抽取与蒸馏质量、真实 DSH 宿主里 `ctx.llm` 的端到端调用，需要宿主凭据，不以单测或替身页替代。
- 估算 token 不是宿主分词器的计数；预算按保守估算执行。
- 反例检索是本地关键词检索加可选 R1 向量重排，检索范围会写进 `counterEvidenceStatus.scope`，不把「未检索到」说成「不存在反例」。
