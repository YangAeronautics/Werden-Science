import { describe, expect, it } from 'vitest'
import {
  CANVAS_OBJECT_KINDS,
  CANVAS_OBJECT_META,
  QUESTION_FOCUS_TIERS,
  QUESTION_RELATION_KINDS,
  QUESTION_RELATION_META,
  WERDEN_OBJECT_KINDS,
  builtinPersona,
  canvasLine,
  computeQuestionHeadStats,
  deriveCanvasAttention,
  deriveEdgeValidity,
  deriveObjectMicroState,
  deriveObjectValidity,
  getHeadQuestionVersion,
  type CanvasObjectProjection,
  type ObjectQuestionLink,
  type ScientificQuestionNode,
} from '../src/index.ts'

function sampleQuestion(currentVersion = 2): ScientificQuestionNode {
  return {
    id: 'q-1',
    topicId: 't-1',
    code: 'Q1',
    title: '如何在低显存下保持长上下文注意力精度？',
    focusTier: 'active',
    currentVersion,
    versions: [
      {
        version: 1,
        status: currentVersion > 1 ? 'superseded' : 'active',
        what: '验证动态滑窗稀疏注意力的显存下降幅度',
        why: '标准全注意力在 128k 序列下显存溢出',
        how: '对比 4k 滑窗与基线的 PPL',
        progress: 'v1 实验发现长程检索崩塌',
        triggeredBy: [],
        createdAt: 1_000,
      },
      ...(currentVersion >= 2
        ? [
            {
              version: 2,
              status: 'active' as const,
              what: '结合 Sink Token 与页式低秩 KV 压缩恢复长程检索',
              why: 'v1 消融证明纯局部滑窗丢失首段锚点注意力',
              how: '保留前 128 sink token 并对中段 KV 做 4-bit 量化',
              progress: '新实验正在验证 128k 检索召回',
              triggeredBy: [
                {
                  objectId: 'obj-exp-v1',
                  objectTitle: 'v1 滑窗长程消融实验',
                  objectKind: 'experiment' as const,
                  summary: '长程检索下降 34%',
                },
              ],
              createdAt: 2_000,
            },
          ]
        : []),
    ],
    updatedAt: 2_000,
  }
}

function projection(
  id: string,
  kind: CanvasObjectProjection['kind'],
  status: CanvasObjectProjection['status'] = 'completed',
  body: Record<string, unknown> = {},
): CanvasObjectProjection {
  return {
    id,
    objectId: id,
    topicId: 't-1',
    kind,
    title: id,
    state: 'active',
    status,
    body,
    currentVersion: 0,
    draftRevision: 0,
    metricLine: canvasLine(kind, body),
    sharedTopicCount: 1,
    address: `werden:${kind}/${id}`,
    updatedAt: 0,
  }
}

describe('question-canvas contracts & validity derivations', () => {
  it('defines distinct visual metadata for all 6 question relations and the 10 object kinds', () => {
    expect(QUESTION_FOCUS_TIERS).toEqual(['active', 'horizon', 'spark', 'shelved'])
    expect(QUESTION_RELATION_KINDS).toHaveLength(6)
    expect(CANVAS_OBJECT_KINDS).toHaveLength(10)
    expect(CANVAS_OBJECT_KINDS).toBe(WERDEN_OBJECT_KINDS)

    for (const kind of QUESTION_RELATION_KINDS) {
      const meta = QUESTION_RELATION_META[kind]
      expect(meta.labelZh.length).toBeGreaterThan(0)
      expect(meta.badgeZh).toContain(meta.labelZh)
      expect(meta.meaningZh.length).toBeGreaterThan(6)
    }
    expect(QUESTION_RELATION_META.blocks.markerKind).toBe('tbar-blocker')
    expect(QUESTION_RELATION_META.generalizes.markerKind).toBe('chevron-up')
    expect(QUESTION_RELATION_META.trades_off.bidirectional).toBe(true)
    expect(QUESTION_RELATION_META.competes.bidirectional).toBe(true)
    expect(QUESTION_RELATION_META.sparks.markerKind).toBe('spark-star')

    for (const objKind of CANVAS_OBJECT_KINDS) {
      expect(CANVAS_OBJECT_META[objKind].labelZh.length).toBeGreaterThan(0)
    }
  })

  it('prevents false green lights when a question advances from v1 to v2', () => {
    const q = sampleQuestion(2)
    expect(getHeadQuestionVersion(q)?.version).toBe(2)

    const expV1 = projection('obj-exp-v1', 'experiment')
    const surveyV1 = projection('obj-survey-v1', 'survey')
    const expV2 = projection('obj-exp-v2', 'experiment', 'running')
    const orphanFig = projection('obj-orphan', 'figure')

    const links: ObjectQuestionLink[] = [
      {
        id: 'l-1',
        topicId: 't-1',
        objectId: expV1.id,
        questionId: q.id,
        questionVersion: 1,
        relation: 'validates',
        createdAt: 1_100,
      },
      {
        id: 'l-2',
        topicId: 't-1',
        objectId: surveyV1.id,
        questionId: q.id,
        questionVersion: 1,
        relation: 'informs',
        createdAt: 1_050,
      },
      {
        id: 'l-3',
        topicId: 't-1',
        objectId: expV2.id,
        questionId: q.id,
        questionVersion: 2,
        relation: 'validates',
        createdAt: 2_100,
      },
    ]
    const qMap = new Map([[q.id, q]])

    // v1 validation on a v2 question must become needs_retest (warn), never fresh (ok)
    expect(deriveEdgeValidity(links[0]!, q, expV1)).toBe('needs_retest')
    expect(deriveObjectValidity(expV1, links, qMap)).toBe('needs_retest')
    expect(deriveObjectMicroState(expV1, 'needs_retest')).toBe('warn')

    // v1 upstream survey remains historical provenance, not needs_retest
    expect(deriveEdgeValidity(links[1]!, q, surveyV1)).toBe('historical')
    expect(deriveObjectValidity(surveyV1, links, qMap)).toBe('historical')

    // v2 running experiment is fresh + running micro-badge
    expect(deriveEdgeValidity(links[2]!, q, expV2)).toBe('fresh')
    expect(deriveObjectMicroState(expV2, 'fresh')).toBe('running')

    // unlinked object is orphan + warn
    expect(deriveObjectValidity(orphanFig, links, qMap)).toBe('orphan')
    expect(deriveObjectMicroState(orphanFig, 'orphan')).toBe('warn')

    // Head stats count ONLY v2 objects under currentTotal, separating v1 needsRetest & historical
    const stats = computeQuestionHeadStats(q, [expV1, surveyV1, expV2, orphanFig], links)
    expect(stats.currentVersion).toBe(2)
    expect(stats.currentTotal).toBe(1)
    expect(stats.currentFresh).toBe(0)
    expect(stats.currentRunning).toBe(1)
    expect(stats.needsRetestCount).toBe(1)
    expect(stats.historicalCount).toBe(1)
    expect(stats.byKind).toEqual({ experiment: 1 })
  })

  it('marks an explicitly resolved v1 validation link as historical instead of needs_retest', () => {
    const q = sampleQuestion(2)
    const expV1 = projection('obj-exp-v1', 'experiment')
    const resolvedLink: ObjectQuestionLink = {
      id: 'l-resolved',
      topicId: 't-1',
      objectId: expV1.id,
      questionId: q.id,
      questionVersion: 1,
      relation: 'validates',
      resolvedAtVersion: 2,
      createdAt: 1_000,
    }
    expect(deriveEdgeValidity(resolvedLink, q, expV1)).toBe('historical')
  })

  it('derives the node second line and attention only from the object body', () => {
    expect(canvasLine('survey', { mode: 'whale', paperCount: 14, branchCount: 4, confirmedGapCount: 2 })).toBe('14 篇 · 4 流派 · 2 空白')
    expect(canvasLine('survey', { mode: 'fishing', paperCount: 6, confirmedGapCount: 1 })).toBe('钓鱼 · 6 篇 · 1 空白')
    expect(canvasLine('experiment', { claimSummary: { total: 3, verified: 2, staleOrBroken: 1, maxEvidenceLevel: 5 } })).toBe('Lv.5 · 2/3 主张')
    expect(canvasLine('manuscript', { stage: 'drafting', primaryVenueName: 'Joule', auditSummary: { critical: 2, major: 1, minor: 0, readyToSubmit: false } })).toBe('Joule · 2 项待解')
    expect(canvasLine('proof', { lemmaCount: 4, tool: 'Lean 4' })).toBe('4 引理 · Lean 4')
    expect(canvasLine('deck', {})).toBe('')
    expect([...canvasLine('dataset', { primaryCountLabel: '1280 条样本记录'.repeat(6), leakageCheckStatus: 'pass' })].length).toBeLessThanOrEqual(24)

    // The idea line states the dispatch gate in words, so it never depends on colour alone.
    expect(canvasLine('idea', { candidateCount: 3, selectedCount: 0 })).toBe('3 候选 · 0 胜出')
    expect(canvasLine('idea', { candidateCount: 3, selectedCount: 0, criteriaBlocker: 'missing-criteria' })).toBe('3 候选 · 0 胜出')
    expect(canvasLine('idea', { candidateCount: 1, selectedCount: 1, criteriaBlocker: 'missing-criteria' })).toBe('1 候选 · 1 胜出 · 标准未定')
    expect(canvasLine('idea', { candidateCount: 1, selectedCount: 1, criteriaBlocker: 'incomplete-criteria' })).toBe('1 候选 · 1 胜出 · 标准未定')
    expect(canvasLine('idea', { candidateCount: 1, selectedCount: 1, criteriaBlocker: 'unconfirmed-criteria' })).toBe('1 候选 · 1 胜出 · 标准待确认')
    expect(canvasLine('idea', { candidateCount: 1, selectedCount: 1, criteriaBlocker: null })).toBe('1 候选 · 1 胜出')
    expect(canvasLine('idea', { candidateCount: 2, selectedCount: 1, criteriaBlocker: 'unconfirmed-criteria', dispatchable: true })).toBe('2 候选 · 1 胜出 · 标准待确认')

    expect(deriveCanvasAttention('manuscript', { auditSummary: { critical: 1, major: 0, minor: 0, readyToSubmit: false } })).toBe('needs-review')
    expect(deriveCanvasAttention('manuscript', { auditSummary: { critical: 0, major: 0, minor: 3, readyToSubmit: true } })).toBe('none')
    expect(deriveCanvasAttention('experiment', { claimSummary: { total: 2, verified: 1, staleOrBroken: 1, maxEvidenceLevel: 4 } })).toBe('needs-review')
    expect(deriveCanvasAttention('survey', { unverifiedCiteCount: 2 })).toBe('needs-review')
    expect(deriveCanvasAttention('survey', { unverifiedCiteCount: null })).toBe('none')
    expect(deriveCanvasAttention('figure', { upstreamStale: true })).toBe('needs-review')
    expect(deriveCanvasAttention('dataset', { leakageCheckStatus: 'fail' })).toBe('needs-review')
    expect(deriveCanvasAttention('proof', { status: 'needs-review' })).toBe('needs-review')
    expect(deriveCanvasAttention('deck', {})).toBe('none')
  })

  it('guides the supervisor persona to use werden_question_graph and werden_question_propose for connected DAG skeletons', () => {
    const prompt = builtinPersona('werden-supervisor')
    expect(prompt).toContain('werden_paper_whale')
    expect(prompt).toContain('题录入库后排队获取全文')
    expect(prompt).toContain('werden_paper_download')
    expect(prompt).toContain('禁用 web_fetch 判权')
    expect(prompt).toContain('werden_question_graph')
    expect(prompt).toContain('werden_question_propose')
    expect(prompt).toContain('连成完整 DAG')
    expect(prompt).toContain('一键采纳全部')
    expect(prompt).toContain('werden_dispatch_session')
    expect(prompt).toContain('禁越级派 L2')
    // Landing the routing rewrite beside the whale bullet must not drop either guidance line.
    expect(prompt).toContain('按阶段派对应 L1')
    expect(prompt).toContain('鲸吞')
    expect(prompt.length).toBeLessThan(2600)
  })
})
