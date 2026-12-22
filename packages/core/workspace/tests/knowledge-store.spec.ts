import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import type { DomainInsightDraft, PaperCardDoc } from '@werden-science/dsh-contracts'
import { afterEach, describe, expect, it } from 'vitest'
import * as workspace from '../src/index.ts'
import { insightStatementKey } from '../src/knowledge-store.ts'

const cleanup: (() => void | Promise<void>)[] = []
afterEach(async () => { while (cleanup.length) await cleanup.pop()!() })

async function setup() {
  const root = mkdtempSync(join(tmpdir(), 'werden-knowledge-'))
  const ctx = new Context()
  const fiber = ctx.plugin(workspace, { dataRoot: root })
  await fiber.await()
  cleanup.push(() => rmSync(root, { recursive: true, force: true }))
  cleanup.push(async () => { await fiber.dispose() })
  const ws = ctx.werdenWorkspace
  ws.upsertTopic({ id: 't1', slug: 'diffusion', title: '扩散模型', phase: 'surveying', updatedAt: 0 })
  ws.upsertTopic({ id: 't2', slug: 'robotics', title: '机器人', phase: 'surveying', updatedAt: 0 })
  const paper = ws.paperCatalog.import({ source: 'crossref', sourceId: 'p1', title: 'Paper One', authors: [], year: 2024, doi: null, arxiv: null, pmid: null, url: '' }, 't1')
  const parse = ws.evidence.saveParse({ paperId: paper.paperId, parseId: 'parse-1', quality: 'text-only', blocks: [
    { text: 'Classifier-free guidance improves fidelity at high scale.', kind: 'text', page: 3, bbox: null },
    { text: 'Ablation shows the gain vanishes below 50 sampling steps.', kind: 'text', page: 5, bbox: null },
  ] })
  const other = ws.paperCatalog.import({ source: 'crossref', sourceId: 'p2', title: 'Paper Two', authors: [], year: 2023, doi: null, arxiv: null, pmid: null, url: '' }, 't2')
  const otherParse = ws.evidence.saveParse({ paperId: other.paperId, parseId: 'parse-2', quality: 'text-only', blocks: [{ text: 'Unrelated robot grasping result.', kind: 'text', page: 1, bbox: null }] })
  return { root, ctx, fiber, ws, paper, anchors: parse.blocks.map(b => b.anchorId), other, otherAnchor: otherParse.blocks[0]!.anchorId }
}

const card = (anchorIds: string[]): PaperCardDoc => ({
  problem: '扩散模型采样保真度不足', priorAssumption: '更多采样步数总能提升质量', authorBet: '无分类器引导可以替代分类器',
  methodGist: 'classifier-free guidance', keyResult: '高引导系数下 FID 显著下降', ablationSupportsBet: 'partial',
  negativeFindings: ['低步数时收益消失'], surprise: '引导过强反而损伤多样性', enables: '文本条件生成', obsoletes: '外部分类器引导',
  anchorIds, readDepth: 'body',
})

const method = (statement = '无分类器引导在高步数采样下稳定提升保真度'): DomainInsightDraft & { counterEvidenceStatus: { state: 'none-in-scope'; scope: string; checkedAt: number } } => ({
  statement, scope: '图像扩散模型', worksWhen: '采样步数不少于 50', cost: '推理时需要两次前向',
  implies: ['可降低外部分类器依赖'], searchHooks: { keywords: ['classifier-free guidance'], subClaims: ['高步数'], negations: ['低步数无收益'] },
  counterEvidenceStatus: { state: 'none-in-scope', scope: '本地 2 篇论文', checkedAt: 1 },
})

describe('SqlKnowledgeStore', () => {
  it('stores contribution cards per parse, validates anchors and searches with topic scope', async () => {
    const { ws, paper, anchors, other, otherAnchor } = await setup()
    const kn = ws.knowledge
    const stored = kn.upsertCard({ paperId: paper.paperId, parseId: 'parse-1', modelId: 'deepseek/deepseek-chat', doc: card(anchors) })
    expect(stored).toMatchObject({ paperId: paper.paperId, topicIds: ['t1'], distilled: false, doc: { readDepth: 'body', anchorIds: anchors } })
    expect(kn.upsertCard({ paperId: paper.paperId, parseId: 'parse-1', modelId: 'deepseek/deepseek-chat', doc: card(anchors) }).updatedAt).toBe(stored.updatedAt)
    expect(() => kn.upsertCard({ paperId: paper.paperId, parseId: 'parse-1', modelId: 'm', doc: card([otherAnchor]) })).toThrow(expect.objectContaining({ code: 'KNOWLEDGE_ANCHOR_INVALID' }))
    expect(() => kn.upsertCard({ paperId: paper.paperId, parseId: 'missing', modelId: 'm', doc: card([]) })).toThrow(expect.objectContaining({ code: 'KNOWLEDGE_PARSE_MISSING' }))
    expect(() => kn.upsertCard({ paperId: paper.paperId, parseId: 'parse-1', modelId: 'm', doc: { ...card([]), keyResult: '' } })).toThrow(expect.objectContaining({ code: 'KNOWLEDGE_OUTPUT_INVALID' }))
    expect(() => kn.upsertCard({ paperId: paper.paperId, parseId: 'parse-1', modelId: 'm', doc: { ...card([]), surprise: 'api_key=sk-abcdefghijklmnopqrstuvwxyz123456' } }))
      .toThrow(expect.objectContaining({ code: 'KNOWLEDGE_SECRET_DETECTED' }))
    kn.upsertCard({ paperId: other.paperId, parseId: 'parse-2', modelId: 'm', doc: { ...card([otherAnchor]), problem: '机械臂抓取泛化' } })

    expect(kn.searchCards('guidance').map(c => c.paperId).sort()).toEqual([paper.paperId, other.paperId].sort())
    expect(kn.searchCards('guidance', { topicId: 't2' }).map(c => c.paperId)).toEqual([other.paperId])
    expect(kn.searchCards('抓取').map(c => c.paperId)).toEqual([other.paperId])
    expect(kn.listCards({ topicId: 't1', distilled: false })).toHaveLength(1)
    expect(kn.markCardsDistilled([stored.cardId, stored.cardId])).toBe(1)
    expect(kn.stats('t1')).toMatchObject({ cardCount: 1, undistilledCardCount: 0 })
    expect(kn.stats(null)).toMatchObject({ cardCount: 2, undistilledCardCount: 1 })
  })

  it('enforces per-kind hard criteria and merges duplicate statements as evidence', async () => {
    const { ws, paper, anchors } = await setup()
    const kn = ws.knowledge
    const { insight, created } = kn.createInsight({ topicId: 't1', kind: 'method', draft: method(), confidence: 0.6,
      evidence: [{ stance: 'support', sourceKind: 'paper', paperId: paper.paperId, anchorId: anchors[0]!, readDepth: 'body', claim: '高引导下保真度提升' }] })
    expect(created).toBe(true)
    expect(insight).toMatchObject({ status: 'draft', revision: 1, supportCount: 1, contradictCount: 0, doc: { worksWhen: '采样步数不少于 50', history: [{ actor: 'auto', action: 'created' }] } })

    const { worksWhen: _drop, ...missing } = method('另一个方法')
    expect(() => kn.createInsight({ topicId: 't1', kind: 'method', draft: missing, confidence: 0.5 })).toThrow(/worksWhen 与 cost/)
    expect(() => kn.createInsight({ topicId: 't1', kind: 'dead_end', draft: method('死路'), confidence: 0.5 })).toThrow(/revivalCondition/)
    expect(() => kn.createInsight({ topicId: 't1', kind: 'anomaly', draft: method('异常'), confidence: 0.5 })).toThrow(/expectation 与 discrepancy/)
    expect(() => kn.createInsight({ topicId: 't1', kind: 'taste', draft: method('品味'), confidence: 0.5 })).toThrow(/priorBelief 与 rulesOut/)
    const { counterEvidenceStatus: _c, ...noCounter } = method('缺反例')
    expect(() => kn.createInsight({ topicId: 't1', kind: 'method', draft: noCounter as never, confidence: 0.5 })).toThrow(/counterEvidenceStatus/)
    expect(() => kn.createInsight({ topicId: 't1', kind: 'method', draft: method('置信度'), confidence: 2 })).toThrow(/置信度/)
    expect(() => kn.createInsight({ topicId: 't1', kind: 'method', draft: method('证据'), confidence: 0.5,
      evidence: [{ stance: 'support', sourceKind: 'paper', paperId: paper.paperId, claim: '缺锚点' }] })).toThrow(/原文锚点/)

    const duplicate = kn.createInsight({ topicId: 't1', kind: 'method', draft: method('无分类器引导，在高步数采样下稳定提升保真度！'), confidence: 0.9,
      evidence: [{ stance: 'support', sourceKind: 'paper', paperId: paper.paperId, anchorId: anchors[1]!, claim: '消融也支持' }] })
    expect(duplicate.created).toBe(false)
    expect(duplicate.insight).toMatchObject({ insightId: insight.insightId, supportCount: 2, confidence: 0.6, doc: { statement: insight.doc.statement } })
    expect(insightStatementKey('A, b！')).toBe('ab')
    expect(kn.listInsights({ topicId: 't1' })).toHaveLength(1)
    expect(kn.listInsights({ topicId: 't2' })).toHaveLength(0)
    expect(kn.searchInsights('保真度', { topicId: 't1' }).map(i => i.insightId)).toEqual([insight.insightId])
    expect(kn.searchInsights('classifier-free guidance').map(i => i.insightId)).toEqual([insight.insightId])
  })

  it('keeps automatic writes away from statements and requires user review with optimistic revisions', async () => {
    const { ws, paper, anchors } = await setup()
    const kn = ws.knowledge
    const base = kn.createInsight({ topicId: 't1', kind: 'method', draft: method(), confidence: 0.5 }).insight
    const accepted = kn.review(base.insightId, { action: 'accept' }, 1)
    expect(accepted).toMatchObject({ status: 'reviewed', revision: 2 })
    expect(() => kn.review(base.insightId, { action: 'dispute' }, 1)).toThrow(expect.objectContaining({ code: 'VERSION_CONFLICT' }))

    expect(kn.adjustConfidence(base.insightId, 0.8)).toMatchObject({ confidence: 0.8, revision: 2, status: 'reviewed' })
    expect(kn.appendSpawned(base.insightId, { ideaIds: ['idea-1', 'idea-1'], vetoIds: ['veto-1'] }).doc).toMatchObject({ spawnedIdeaIds: ['idea-1'], spawnedVetoIds: ['veto-1'] })
    const contradicted = kn.appendEvidence(base.insightId, [{ stance: 'contradict', sourceKind: 'local-experiment', claim: '本地 20 步实验没有提升', condition: '20 steps' }])
    expect(contradicted).toMatchObject({ status: 'needs_review', revision: 2, contradictCount: 1 })
    expect(kn.appendEvidence(base.insightId, [{ stance: 'contradict', sourceKind: 'local-experiment', claim: '本地 20 步实验没有提升', condition: '20 steps' }]).contradictCount).toBe(1)
    expect(kn.listEvidence(base.insightId)).toMatchObject([{ stance: 'contradict', sourceKind: 'local-experiment', paperId: null, anchorId: null }])
    expect(() => kn.appendEvidence(base.insightId, [{ stance: 'support', sourceKind: 'paper', paperId: 'ghost', anchorId: anchors[0]!, claim: 'x' }])).toThrow(/不在文献库里/)

    const edited = kn.review(base.insightId, { action: 'edit', scope: '图像扩散模型，采样步数 ≥ 50', note: '补充适用范围' }, 2)
    expect(edited).toMatchObject({ status: 'reviewed', revision: 3, doc: { scope: '图像扩散模型，采样步数 ≥ 50' } })
    expect(edited.doc.history.at(-1)).toMatchObject({ actor: 'user', action: 'edit', revision: 3, note: '补充适用范围' })
    expect(() => kn.review(base.insightId, { action: 'edit', worksWhen: '' } as never, 3)).toThrow(/至少修改一个字段/)
    expect(() => kn.review(base.insightId, { action: 'edit', statement: '' }, 3)).toThrow(/statement 不能为空/)
    expect(kn.recordCounterEvidence(base.insightId, { state: 'found', scope: '本地论文库', checkedAt: 2 })).toMatchObject({ status: 'needs_review', revision: 3 })
    expect(kn.markNeedsReview(base.insightId, 'again').status).toBe('needs_review')

    const archived = kn.review(base.insightId, { action: 'archive', note: '过时' }, 3)
    expect(archived).toMatchObject({ status: 'archived', revision: 4 })
    expect(kn.listInsights({ topicId: 't1' })).toHaveLength(0)
    expect(kn.listInsights({ topicId: 't1', includeArchived: true })).toHaveLength(1)
    expect(kn.markNeedsReview(base.insightId, 'ignored').status).toBe('archived')
    // An archived statement can be re-learned as a fresh draft later.
    expect(kn.createInsight({ topicId: 't1', kind: 'method', draft: method(), confidence: 0.4 }).created).toBe(true)
    expect(kn.stats('t1')).toMatchObject({ insightCount: 1, reviewedCount: 0 })
    expect(kn.getInsight('missing')).toBeNull()
    expect(() => kn.review('missing', { action: 'accept' }, 1)).toThrow(expect.objectContaining({ code: 'KNOWLEDGE_INSIGHT_NOT_FOUND' }))
    expect(paper.paperId).toBeTruthy()
  })

  it('replaces topic threads with stable ids and records distill state', async () => {
    const { ws, paper } = await setup()
    const kn = ws.knowledge
    const note = { whatChanges: '引导方式从分类器转向无分类器', whatStays: '去噪框架不变', abandoned: '外部分类器', tensions: '保真度与多样性', whatWorks: '高步数采样', anomalies: ['低步数无收益'], nextUnclaimed: ['自适应引导系数'] }
    const thread = (name: string) => ({ name, doc: { question: '如何提升采样保真度', paperRoles: [{ paperId: paper.paperId, role: 'origin' as const, note: '提出方法' }], trendNote: note, modelId: 'm' } })
    const first = kn.replaceThreads('t1', [thread('引导'), thread('采样')])
    const second = kn.replaceThreads('t1', [thread('引导')])
    expect(second).toHaveLength(1)
    expect(second[0]!.threadId).toBe(first[0]!.threadId)
    expect(() => kn.replaceThreads('t1', [{ ...thread('坏'), doc: { ...thread('坏').doc, trendNote: { ...note, anomalies: 'x' as never } } }])).toThrow(/字段不完整/)
    expect(() => kn.replaceThreads('ghost', [])).toThrow(expect.objectContaining({ code: 'UNKNOWN_TOPIC' }))
    expect(kn.distillState('t1')).toBeNull()
    kn.recordDistill('t1', { at: 5, status: 'degraded', reason: 'RATE_LIMIT', insightsCreated: 0 })
    expect(kn.distillState('t1')).toEqual({ at: 5, status: 'degraded', reason: 'RATE_LIMIT', insightsCreated: 0 })
  })

  it('persists session context options outside the binding and survives restart', async () => {
    const { ctx, root, ws } = await setup()
    ws.bindSession({ sessionId: 's1', presetId: 'werden-supervisor', topicId: 't1', title: 'S' })
    expect(ws.getSessionContextOptions('s1')).toEqual({ domainKnowledge: null })
    const before = ws.latestEventSeq()
    expect(ws.setSessionContextOptions('s1', { domainKnowledge: false })).toEqual({ domainKnowledge: false })
    expect(ws.setSessionContextOptions('s1', { domainKnowledge: false })).toEqual({ domainKnowledge: false })
    expect(ws.eventsSince(before).map(e => e.type)).toEqual(['session-context-options'])
    expect(ws.bindSession({ sessionId: 's1', presetId: 'werden-supervisor', topicId: 't1', title: 'S' }).revision).toBe(1)
    expect(() => ws.setSessionContextOptions('ghost', { domainKnowledge: true })).toThrow(expect.objectContaining({ code: 'INVALID_BINDING' }))
    expect(() => ws.setSessionContextOptions('s1', { domainKnowledge: 'yes' } as never)).toThrow(expect.objectContaining({ code: 'INVALID_ARGS' }))
    expect(() => ws.setSessionContextOptions('s1', { other: true } as never)).toThrow(expect.objectContaining({ code: 'INVALID_ARGS' }))
    await ctx.fiber.dispose()
    const next = new Context()
    const fiber = next.plugin(workspace, { dataRoot: root })
    await fiber.await()
    cleanup.push(async () => { await fiber.dispose() })
    expect(next.werdenWorkspace.getSessionContextOptions('s1')).toEqual({ domainKnowledge: false })
    expect(next.werdenWorkspace.setSessionContextOptions('s1', { domainKnowledge: null })).toEqual({ domainKnowledge: null })
  })

  it('validates and normalizes knowledge preferences and keeps them off the profile', async () => {
    const { ws } = await setup()
    const prefs = ws.preferences
    expect(prefs.getPreferences().domainKnowledgeDefaultInChat).toBeUndefined()
    const saved = prefs.putPreferences({ domainKnowledgeAutoExtract: false, knowledgeStrongModel: { provider: 'deepseek', model: ' deepseek-reasoner ', reasoningEffort: 'high' }, knowledgeWeakModel: null })
    expect(saved).toMatchObject({ domainKnowledgeAutoExtract: false, knowledgeStrongModel: { provider: 'deepseek', model: 'deepseek-reasoner', reasoningEffort: 'high' }, knowledgeWeakModel: null })
    expect(prefs.putPreferences({ knowledgeWeakModel: { provider: 'deepseek', model: 'deepseek-chat', reasoningEffort: '' } }).knowledgeWeakModel).toEqual({ provider: 'deepseek', model: 'deepseek-chat' })
    for (const bad of [{ provider: '', model: 'x' }, { provider: 'p' }, { provider: 'p', model: 'm', extra: 1 }, 'deepseek/chat', ['p', 'm']]) {
      expect(() => prefs.putPreferences({ knowledgeStrongModel: bad })).toThrow(/无效字段/)
    }
    expect(() => prefs.putPreferences({ domainKnowledgeDefaultInChat: 'yes' })).toThrow(/无效字段/)
    expect(prefs.getPreferences()).toMatchObject({ domainKnowledgeAutoExtract: false, knowledgeWeakModel: { provider: 'deepseek', model: 'deepseek-chat' } })
  })
})
