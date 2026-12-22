import { describe, expect, it } from 'vitest'
import {
  DOMAIN_INSIGHT_KINDS,
  INSIGHT_TEXT_LIMIT,
  estimateTokens,
  insightDraftDefects,
  normalizeKnowledgeModelSelection,
  resolveSessionDomainKnowledge,
  type DomainInsightDraft,
  type IngestStage,
  type InsightRetrievalResult,
} from '../src/index.ts'

const draft = (patch: Partial<DomainInsightDraft> = {}): DomainInsightDraft => ({
  statement: '在低雷诺数下前缘钝化会削弱热流峰值。',
  scope: '高超声速钝头体，Ma 6–8',
  revivalCondition: '若激波干涉主导换热则重新评估。',
  implies: ['钝化半径可作为热流抑制变量'],
  searchHooks: { keywords: ['钝头体', '热流'], subClaims: ['钝化降低峰值'], negations: ['钝化加剧热流'] },
  counterEvidenceStatus: { state: 'not-searched', scope: '本地文献库' },
  ...patch,
})

describe('session domain knowledge default', () => {
  it('lets a session override win and otherwise follows the global default (on by default)', () => {
    expect(resolveSessionDomainKnowledge(true, false)).toBe(true)
    expect(resolveSessionDomainKnowledge(false, true)).toBe(false)
    expect(resolveSessionDomainKnowledge(null, false)).toBe(false)
    expect(resolveSessionDomainKnowledge(undefined, undefined)).toBe(true)
    expect(resolveSessionDomainKnowledge(null, undefined)).toBe(true)
  })
})

describe('knowledge model selection', () => {
  it('normalizes valid picks, keeps null as follow-host and rejects extra keys', () => {
    expect(normalizeKnowledgeModelSelection({ provider: ' p ', model: ' m ' })).toEqual({ provider: 'p', model: 'm' })
    expect(normalizeKnowledgeModelSelection({ provider: 'p', model: 'm', reasoningEffort: '' })).toEqual({ provider: 'p', model: 'm' })
    expect(normalizeKnowledgeModelSelection({ provider: 'p', model: 'm', reasoningEffort: 'high' })).toEqual({ provider: 'p', model: 'm', reasoningEffort: 'high' })
    expect(normalizeKnowledgeModelSelection(null)).toBeNull()
    expect(normalizeKnowledgeModelSelection({ provider: 'p', model: 'm', extra: 1 })).toBeUndefined()
    expect(normalizeKnowledgeModelSelection({ provider: '', model: 'm' })).toBeUndefined()
    expect(normalizeKnowledgeModelSelection({ provider: 'p', model: 'm'.repeat(257) })).toBeUndefined()
    expect(normalizeKnowledgeModelSelection([{ provider: 'p', model: 'm' }])).toBeUndefined()
    expect(normalizeKnowledgeModelSelection('p/m')).toBeUndefined()
  })
})

describe('insight admission', () => {
  it('accepts a complete dead end and lists every missing field', () => {
    expect(insightDraftDefects('dead_end', draft())).toEqual([])
    const missing = { ...draft(), statement: ' ' }
    delete missing.revivalCondition
    expect(insightDraftDefects('dead_end', missing)).toEqual([
      'statement 不能为空',
      'dead_end 必须写明 revivalCondition',
    ])
  })

  it('enforces kind-specific fields and text limits', () => {
    expect(insightDraftDefects('method', draft())).toEqual(['method 必须写明 worksWhen 与 cost'])
    expect(insightDraftDefects('taste', draft())).toEqual(['taste 必须写明 priorBelief 与 rulesOut'])
    expect(insightDraftDefects('anomaly', draft())).toEqual(['anomaly 必须写明 expectation 与 discrepancy'])
    expect(insightDraftDefects('dead_end', draft({ scope: 'x'.repeat(INSIGHT_TEXT_LIMIT + 1) }))).toEqual([
      `scope 必须是不超过 ${INSIGHT_TEXT_LIMIT} 字的文本`,
    ])
    expect(insightDraftDefects('dead_end', draft({ searchHooks: { keywords: [], subClaims: [], negations: [] } }), { requireCounterEvidence: false })).toEqual([])
  })

  it('requires counter evidence unless the caller explicitly waives it', () => {
    const without = draft()
    delete without.counterEvidenceStatus
    expect(insightDraftDefects('dead_end', without)).toEqual(['counterEvidenceStatus 不能为空：须写明找到的反例，或已检索的范围'])
    expect(insightDraftDefects('dead_end', without, { requireCounterEvidence: false })).toEqual([])
    expect(insightDraftDefects('dead_end', draft({ counterEvidenceStatus: { state: 'none-in-scope', scope: '' } }))).toEqual([
      'counterEvidenceStatus 需要明确状态与检索范围',
    ])
  })

  it('pins the insight kinds and token estimate used by the context budget', () => {
    expect(DOMAIN_INSIGHT_KINDS).toEqual(['method', 'taste', 'dead_end', 'anomaly', 'tension'])
    expect(estimateTokens('')).toBe(0)
    expect(estimateTokens('中文四个字符')).toBe(6)
    expect(estimateTokens('abcdefgh')).toBe(2)
  })
})

describe('condensing stage', () => {
  it('is part of the ingest stage union', () => {
    const stages: IngestStage[] = ['queued', 'parsing', 'deriving', 'embedding', 'condensing', 'ready', 'degraded', 'failed', 'paused']
    expect(stages).toContain('condensing')
  })
})

it('keeps retrieved draft identity separate from its optional live source anchor', () => {
  const result: InsightRetrievalResult = {tier:'R1',mode:'semantic',degraded:false,reason:null,
    hits:[{kind:'insight',insightId:'i1',status:'draft',anchorId:null,score:0.8}]}
  expect(result.hits[0]).toMatchObject({kind:'insight',insightId:'i1',status:'draft',anchorId:null})
})