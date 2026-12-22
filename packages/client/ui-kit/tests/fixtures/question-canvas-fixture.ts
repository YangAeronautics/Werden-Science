import {
  canvasLine,
  type CanvasObjectKind,
  type CanvasObjectProjection,
  type ObjectQuestionLink,
  type QuestionCanvasSnapshot,
  type QuestionRelationKind,
  type QuestionTopologyEdge,
  type ScientificQuestionNode,
} from '../../src/client/question-canvas-types.ts'

/**
 * Flagship demo dataset for the two-mode question canvas.
 * Demonstrates:
 * - Time axis: `Q1 v1 -> v2` triggered by a negative ablation, flagging the v1 experiment as `needs_retest`
 * - Space axis: all 6 question relation kinds
 * - Focus tiers: `active`, `horizon`, `spark`, `shelved`
 * - All 9 Object kinds projected from `object.json#body`, one orphan, and a pending Ghost Proposal
 */
export function buildDemoQuestionCanvasSnapshot(topicId = 'topic-waverider'): QuestionCanvasSnapshot {
  const now = 1_765_000_000_000
  const version = (
    n: number,
    what: string,
    why: string,
    how: string,
    progress: string,
    triggeredBy: ScientificQuestionNode['versions'][number]['triggeredBy'] = [],
  ) => ({ version: n, status: 'active' as const, what, why, how, progress, triggeredBy, createdAt: now - 86_400_000 * (10 - n) })
  const question = (
    id: string,
    code: string,
    title: string,
    focusTier: ScientificQuestionNode['focusTier'],
    currentVersion: number,
    versions: ScientificQuestionNode['versions'],
    extra: Partial<ScientificQuestionNode> = {},
  ): ScientificQuestionNode => ({ id, topicId, code, title, focusTier, currentVersion, versions, updatedAt: now, ...extra })

  const questions: ScientificQuestionNode[] = [
    question('q0-horizon', 'Q0', '高超声速乘波体气动性能与热防护极限如何协同突破？', 'horizon', 1, [
      version(1, '建立马赫 5–8 宽速域下气动升阻比与前缘热流耦合的统一设计框架', '气动与热防护长期割裂优化', '由子课题逐层拆解', '已由 Q1 与 Q2a/Q2b 承担核心攻关'),
    ]),
    question('q-pre-mesh', 'Q_pre', '驻点区 y+<1 边界层网格与湍流模型是否保证热流收敛？', 'active', 1, [
      version(1, '验证三套加密网格在驻点热流峰值上的偏差是否低于 2%', '粗网格会系统性低估驻点热流', '对比 SST k-ω 与 SA', '14M 加密网格已完成收敛核验'),
    ]),
    question('q1-main', 'Q1', '前缘钝化引入脱体激波后，升阻比非线性损失的主导机理是什么？', 'active', 2, [
      { ...version(1, '假设升阻比损失主要由波阻线性增加引起', '经典牛顿理论预测波阻随钝化半径近似线性上升', 'R = 0.5 / 1 / 2 / 4 mm 参数化 CFD 扫描', 'v1 扫描发现 R>2mm 后升阻比骤降'), status: 'superseded' },
      version(2, '揭示激波溢流诱发下表面高压泄漏的二次非线性损失机理', 'v1 扫描与流场云图证实溢流破坏乘波条件', '推导无量纲溢流判据并开展 v2 复测', 'v2 机理推导已完稿，v1 扫描结果已标为待复测', [
        { objectId: 'obj-exp-v1', objectTitle: 'Ma=6 钝化半径参数扫描 (v1)', objectKind: 'experiment', summary: 'R>2mm 升阻比骤降' },
      ]),
    ]),
    question('q2a-thermal', 'Q2a', '最小钝化半径约束下驻点热流能否压到材料许用值以下？', 'active', 1, [
      version(1, '在 R≥2mm 约束下量化驻点热流与升阻比的帕累托边界', '热防护材料许用热流是硬约束', '多目标参数扫描', '帕累托前沿初步成形'),
    ]),
    question('q2b-stability', 'Q2b', '前缘修型是否会放大边界层转捩提前的风险？', 'active', 1, [
      version(1, '评估修型对转捩起始位置的影响', '转捩提前会抵消修型收益', '线性稳定性分析', '分析进行中'),
    ]),
    question('q-spark-transient', 'Q_spark', '能否用等离子体激励主动抑制激波溢流？', 'spark', 1, [
      version(1, '等离子体激励可能改变脱体激波位置', '主线之外的衍生方向', '待定', '灵感种子'),
    ]),
    question('q-shelved-old', 'Q_shelved', '全烧蚀碳碳前缘是否更现实？', 'shelved', 1, [
      version(1, '烧蚀前缘可承受更高热流', '与可重复使用目标冲突', '已对比', '搁置'),
    ], { shelvedReason: '与可重复使用目标冲突，消融对比后搁置' }),
  ]

  const edge = (id: string, from: string, to: string, relation: QuestionRelationKind, label?: string): QuestionTopologyEdge => ({
    id, topicId, fromQuestionId: from, toQuestionId: to, relation, ...(label ? { label } : {}), createdAt: now - 3_600_000,
  })
  const questionEdges: QuestionTopologyEdge[] = [
    edge('e-q1-q0', 'q1-main', 'q0-horizon', 'generalizes', '气动损失机理'),
    edge('e-q2a-q0', 'q2a-thermal', 'q0-horizon', 'generalizes'),
    edge('e-q1-q2a', 'q1-main', 'q2a-thermal', 'decomposes', '拆解热流约束'),
    edge('e-q1-q2b', 'q1-main', 'q2b-stability', 'decomposes', '拆解转捩风险'),
    edge('e-pre-q1', 'q-pre-mesh', 'q1-main', 'blocks', '网格未收敛前结论不可信'),
    edge('e-q2a-q2b', 'q2a-thermal', 'q2b-stability', 'trades_off', '热流 vs 转捩裕度'),
    edge('e-q1-spark', 'q1-main', 'q-spark-transient', 'sparks', '溢流抑制灵感'),
    edge('e-shelved-q2a', 'q-shelved-old', 'q2a-thermal', 'competes', '烧蚀路线竞争'),
  ]

  const object = (
    id: string,
    kind: CanvasObjectKind,
    title: string,
    body: Record<string, unknown>,
    status: CanvasObjectProjection['status'] = 'completed',
  ): CanvasObjectProjection => ({
    id,
    objectId: id,
    topicId,
    kind,
    title,
    state: 'active',
    status,
    body,
    currentVersion: 1,
    draftRevision: 1,
    metricLine: canvasLine(kind, body),
    sharedTopicCount: 1,
    address: `werden:${kind}/${id}`,
    updatedAt: now,
  })
  const objects: CanvasObjectProjection[] = [
    object('obj-survey-whale', 'survey', '乘波体前缘钝化 2020–2026 全景', { mode: 'whale', headline: '四条主流路线', paperCount: 14, fulltextCount: 5, branchCount: 4, confirmedGapCount: 2, contradictionCount: 1, unverifiedCiteCount: 0 }),
    object('obj-idea-1', 'idea', '局部非对称钝化思路', { stage: 'scoring', headline: '内收修型', candidateCount: 14, selectedCount: 2 }),
    object('obj-data-mesh', 'dataset', '三套加密网格热流数据集', { originKind: 'experiment', releasePolicy: 'project', storageMode: 'inline', primaryCountLabel: '1280 行', leakageCheckStatus: 'pass' }),
    object('obj-exp-v1', 'experiment', 'Ma=6 钝化半径参数扫描 (v1)', { kind: 'compute', headline: '负结果', claimSummary: { total: 3, verified: 2, staleOrBroken: 1, maxEvidenceLevel: 4 } }),
    object('obj-exp-mesh', 'experiment', 'y+<1 网格无关性验证', { kind: 'compute', headline: '收敛', claimSummary: { total: 2, verified: 2, staleOrBroken: 0, maxEvidenceLevel: 5 } }, 'running'),
    object('obj-exp-cfd', 'experiment', 'v2 修型复测仿真', { kind: 'simulation', headline: '复测中', claimSummary: { total: 2, verified: 1, staleOrBroken: 0, maxEvidenceLevel: 4 } }, 'running'),
    object('obj-proof', 'proof', '定理与无量纲推导', { lemmaCount: 4, tool: 'Lean 4', status: 'verified' }),
    object('obj-fig-pareto', 'figure', '热流–升阻比帕累托前沿', { renderMode: 'code', dataBindingMode: 'live_bound', preflightStatus: 'pass', slotLabel: 'Fig.2', upstreamStale: false }),
    object('obj-fig-stab', 'figure', '转捩起始位置对比', { renderMode: 'code', dataBindingMode: 'static', preflightStatus: 'pass', slotLabel: 'Fig.3', upstreamStale: true }),
    object('obj-ms', 'manuscript', '乘波体前缘钝化论文初稿', { docType: 'tech_paper', stage: 'drafting', sourceFormat: 'latex', outputLanguage: 'en', primaryVenueName: 'AIAA', headline: '初稿', storyboardProgress: { planned: 6, ready: 4, stale: 1 }, auditSummary: { critical: 1, major: 2, minor: 3, readyToSubmit: false } }),
    object('obj-deck', 'deck', '组会汇报 PPT', {}),
    object('obj-patent', 'patent', '前缘内收修型专利交底', {}),
    object('obj-orphan', 'figure', '未挂载的示意图草稿', { renderMode: 'manual', dataBindingMode: 'static', preflightStatus: 'pending', slotLabel: '—', upstreamStale: false }),
  ]

  const link = (id: string, objectId: string, questionId: string, questionVersion: number, relation: ObjectQuestionLink['relation']): ObjectQuestionLink => ({
    id, topicId, objectId, questionId, questionVersion, relation, createdAt: now - 7_200_000,
  })
  const objectLinks: ObjectQuestionLink[] = [
    link('l-survey-q0', 'obj-survey-whale', 'q0-horizon', 1, 'motivates'),
    link('l-survey-q1', 'obj-survey-whale', 'q1-main', 1, 'informs'),
    link('l-idea-q1', 'obj-idea-1', 'q1-main', 2, 'informs'),
    link('l-idea-q2b', 'obj-idea-1', 'q2b-stability', 1, 'motivates'),
    link('l-data-pre', 'obj-data-mesh', 'q-pre-mesh', 1, 'informs'),
    link('l-data-q2a', 'obj-data-mesh', 'q2a-thermal', 1, 'informs'),
    link('l-expv1-q1', 'obj-exp-v1', 'q1-main', 1, 'validates'),
    link('l-expmesh-pre', 'obj-exp-mesh', 'q-pre-mesh', 1, 'validates'),
    link('l-expcfd-q1', 'obj-exp-cfd', 'q1-main', 2, 'validates'),
    link('l-proof-q2b', 'obj-proof', 'q2b-stability', 1, 'validates'),
    link('l-fig-q2a', 'obj-fig-pareto', 'q2a-thermal', 1, 'validates'),
    link('l-fig-q2b', 'obj-fig-stab', 'q2b-stability', 1, 'validates'),
    link('l-ms-q1', 'obj-ms', 'q1-main', 1, 'delivers'),
    link('l-deck-q1', 'obj-deck', 'q1-main', 2, 'delivers'),
    link('l-patent-q2a', 'obj-patent', 'q2a-thermal', 1, 'delivers'),
  ]

  return {
    topicId,
    rules: [
      { id: 'rule-1', category: 'goal', text: '目标：在 Ma=6 黏性工况下给出钝化半径 R 与升阻比 / 驻点热流的定量机理公式' },
      { id: 'rule-2', category: 'constraint', text: '铁律：所有热流结论必须满足驻点边界层 y+ < 1 网格无关性验证' },
    ],
    questions,
    questionEdges,
    objects,
    objectLinks,
    proposals: [
      {
        id: 'prop-gas-effect',
        topicId,
        level: 'L4',
        kind: 'create_question',
        status: 'pending',
        summary: '新增子问题 Q2d：Ma≥7 高温真实气体离解效应是否前移热流边界？',
        rationale: '文献分身刚扫描到高温化学非平衡会改变激波脱体距 11%',
        targetQuestionId: 'q2b-stability',
        payload: { id: 'q2d-realgas', code: 'Q2d', title: 'Ma≥7 高温真实气体离解是否显著改变热流权衡边界？', focusTier: 'spark', fromQuestionId: 'q2b-stability', relation: 'sparks' },
        createdAt: now - 1_800_000,
      },
    ],
  }
}
