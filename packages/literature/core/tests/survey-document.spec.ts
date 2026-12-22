import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import type { ToolDefinition, ToolRunContext } from '@deepseek-ai/dsh-tools'
import type { SurveyDocument } from '@werden-science/dsh-contracts'
import * as workspace from '@werden-science/dsh-workspace'
import * as agents from '@werden-science/dsh-agents'
import * as literature from '../src/index.ts'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { researchTools } from '../src/research-tools.ts'
import { registerSurveyDecisions } from '../src/survey-decisions.ts'

type Mutable<T> = { -readonly [K in keyof T]: T[K] extends readonly (infer U)[] ? Mutable<U>[] : T[K] extends object ? Mutable<T[K]> : T[K] }

let root: string, ctx: Context, objectId: string, paperId: string, anchorId: string
const sentence = 'The randomised trial included 120 patients.'
beforeEach(async () => {
  root = mkdtempSync(join(tmpdir(), 'werden-survey-')); ctx = new Context()
  await ctx.plugin(workspace, { dataRoot: root }).await()
  const ws = ctx.werdenWorkspace
  ws.upsertTopic({ id: 't', title: 'trial', slug: 'trial', phase: 'surveying', updatedAt: 1 })
  ws.bindSession({ sessionId: 'owned', topicId: 't', presetId: 'werden-literature', title: 'session', state: 'active' })
  objectId = (await ctx.werdenObjects.create('survey', 't')).id
  ;({ paperId } = ws.paperCatalog.import({ source: 'crossref', sourceId: 'source', title: 'Trial', authors: [], year: null, doi: null, arxiv: null, pmid: null, url: '' }, 't'))
  ws.evidence.saveParse({ paperId, parseId: 'immutable', quality: 'layout', blocks: [{ kind: 'text', text: sentence, page: 3, bbox: null }] })
  anchorId = ws.evidence.anchors('immutable')[0]!.anchorId
})
afterEach(async () => {
  await ctx.fiber.dispose()
  expect(ctx.get('werdenObjects')).toBeUndefined()
  rmSync(root, { recursive: true, force: true })
})
const call = (name: string, args: Record<string, unknown>, id = 'owned') => researchTools(ctx).find(t => t.name === 'werden_' + name)!.execute(args, {
  rootCallId: 'call-2',
  agent: { id, session: { snapshotEvents: () => [
    { type: 'turn/start', seq: 42, data: { turn: 2 } }, { type: 'tool/call', seq: 46, data: { turn: 2, callId: 'call-2' } },
  ] } },
  signal: new AbortController().signal,
} as ToolRunContext) as Promise<Record<string, unknown>>
const base = (): Mutable<SurveyDocument> => ({
  schemaVersion: 1,
  brief: { mode: 'whale', domain: '超导量子比特退相干', researchQuestions: [{ id: 'q1', question: '主要退相干来源是什么？' }] },
  cognition: {
    taxonomy: {
      axes: [{ name: '材料', values: ['transmon', 'fluxonium'] }],
      branches: [{ id: 'b1', name: 'Transmon', definition: 'Transmon 量子比特', mechanismSummary: '大电容降低电荷噪声', limitations: '对磁通噪声敏感', paperIds: [paperId] }],
      milestones: [{ period: '2007', title: 'Transmon 提出', problemSolved: '电荷噪声', newBottleneck: '磁通噪声', keyPaperIds: [paperId] }],
      emptyCells: [{ id: 'e1', coords: { 材料: 'fluxonium' }, note: '少见系统性对比' }],
      straddlers: [{ paperId, crossedBranchIds: ['b1'], insight: '跨越两类工艺' }],
    },
    comparison: {
      fields: [{ key: 't2', label: '相干时间', description: 'T2 测量值' }],
      rows: [{ targetId: 'b1', targetKind: 'branch', label: 'Transmon', values: { t2: { text: '100 µs', status: 'reported', anchorId } } }],
    },
    insights: {
      consensus: [{ id: 'c1', claim: '退相干以磁通噪声为主', paperIds: [paperId], anchorIds: [anchorId], strength: 'moderate' }],
      contradictions: [],
      opportunities: [],
    },
  },
  papers: [{ paperId, role: 'seminal', readDepth: 'fulltext', branchId: 'b1', takeaway: '给出样本量与随访' }],
})
const doc = (over?: (d: Mutable<SurveyDocument>) => void) => {
  const d = structuredClone(base())
  over?.(d)
  return d as unknown as Record<string, unknown>
}
const opportunity = (over: Partial<Mutable<SurveyDocument>['cognition']['insights']['opportunities'][number]> = {}) => ({
  id: 'g1', kind: 'validated_gap', title: '空白', statement: '尚无系统对比', origin: 'empty_cell',
  whyItMatters: '决定工艺选型', ownership: 'ai_suggested',
  validation: { altPhrasingsSearched: ['A study', 'B 综述', 'C survey'], recentVenuesChecked: true, arxivChecked: true, evidenceOfAbsence: '近两年无同类工作', confidence: 'medium' },
  ...over,
}) as Mutable<SurveyDocument>['cognition']['insights']['opportunities'][number]

it('writes the typed survey document and keeps the projected body in the same revision', async () => {
  const first = await call('survey_card_upsert', { objectId, document: doc(), expectedDraftRevision: 0 })
  expect(first).toMatchObject({
    file: 'survey.json', documentWritten: true, draftRevision: 1, currentVersion: 0,
    body: { mode: 'whale', headline: '超导量子比特退相干', paperCount: 1, fulltextCount: 1, branchCount: 1, confirmedGapCount: 0, contradictionCount: 0, unverifiedCiteCount: null },
  })
  expect(JSON.parse(await ctx.werdenObjects.read(objectId, 'survey.json'))).toEqual(doc())
  expect((await ctx.werdenObjects.inspect(objectId)).body).toEqual(first.body)
  const card = await call('survey_card_upsert', { objectId, markdown: '# 草稿\n结论尚待核验。', document: doc(), expectedDraftRevision: 1 })
  expect(card).toMatchObject({ file: 'card.md', documentWritten: true, draftRevision: 3, currentVersion: 0 })
  expect((await ctx.werdenObjects.inspect(objectId)).draftFiles).toEqual(expect.arrayContaining(['card.md', 'survey.json']))
  const preview = await ctx.werdenObjects.readDetail(objectId, { kind: 'survey', topicId: 't' })
  expect(preview).toMatchObject({
    source: 'draft', version: 0, versions: [], surveyAuditState: 'unaudited_working',
    workingState: { hasDraft: true, draftRevision: 3, paperCounts: { total: 1, fulltext: 1, abstractOnly: 0, pendingFulltext: 0 } },
    capabilities: { freeze: false, rollback: false },
  })
  expect(preview.files.map(file => file.name)).toEqual(['card.md'])
  expect(preview.files.some(file => file.name === 'report.md')).toBe(false)
  await expect(call('survey_card_upsert', { objectId, expectedDraftRevision: 3 })).rejects.toMatchObject({ code: 'INVALID_ARGS' })
  await expect(call('survey_card_upsert', { objectId, markdown: '   ', expectedDraftRevision: 3 })).rejects.toThrow('工作卡不得为空')
})

it('supports taxonomy cells, pending comparison cells, pending_fulltext in working drafts and rejects them on publish', async () => {
  const working = doc(d => {
    d.cognition.taxonomy.cells = [{ coords: { 材料: 'transmon' }, paperIds: [paperId] }]
    d.cognition.comparison.fields.push({ key: 'energy', label: '能耗代价', description: '待补列' })
    d.cognition.comparison.rows[0]!.values.energy = { text: '待补齐', status: 'pending' }
    d.papers[0]!.readDepth = 'pending_fulltext'
  })
  const saved = await call('survey_card_upsert', { objectId, document: working, expectedDraftRevision: 0 })
  expect(saved).toMatchObject({ documentWritten: true, draftRevision: 1 })
  const detail = await ctx.werdenObjects.readDetail(objectId, { kind: 'survey', topicId: 't' })
  expect(detail).toMatchObject({
    source: 'draft', surveyAuditState: 'unaudited_working',
    workingState: { hasDraft: true, paperCounts: { total: 1, fulltext: 0, abstractOnly: 0, pendingFulltext: 1 } },
  })
  // Publishing with pending comparison cell or pending_fulltext citation must fail strict audit.
  await expect(call('survey_report_write', {
    objectId, markdown: `报告正文 [[cite:${anchorId}]]`, document: working, expectedDraftRevision: 1,
  })).rejects.toThrow(/待补对比单元格|待补全文论文/)

  // Coordinates colliding with emptyCells must fail schema validation with colliding coord detail.
  const colliding = doc(d => {
    d.cognition.taxonomy.cells = [{ coords: { 材料: 'fluxonium' }, paperIds: [paperId] }]
  })
  await expect(call('survey_card_upsert', { objectId, document: colliding, expectedDraftRevision: 1 })).rejects.toThrow(/emptyCells/)

  // Parameter description explicitly reminds models about taxonomy coords and comparison row values.
  const upsertTool = researchTools(ctx).find(t => t.name === 'werden_survey_card_upsert')!
  const docParam = (upsertTool.parameters as unknown as { properties?: { document?: { description?: string } } }).properties?.document
    ?? (upsertTool.parameters as unknown as { document?: { description?: string } }).document
  expect(docParam?.description).toContain('taxonomy.cells[].coords')
  expect(docParam?.description).toContain('comparison.rows[].values')

  // Mismatched emptyCells coords keys fail with expected vs received axis names.
  const badEmpty = doc(d => {
    d.cognition.taxonomy.emptyCells = [{ id: 'e1', coords: { 错误轴: 'fluxonium' }, note: '坏键' }]
  })
  await expect(call('survey_card_upsert', { objectId, document: badEmpty, expectedDraftRevision: 1 })).rejects.toThrow(/expected axis keys \["材料"\], received \["错误轴"\]/)
})

it('allows confirming or rejecting sub_question opportunities via owner decision', async () => {
  ctx.provide('workspaceRegistry', { create: async () => ({ id: 'science-root' }) } as never)
  ctx.provide('sessionController', { create: async (r: unknown) => r } as never)
  await ctx.plugin(agents).await()
  await ctx.plugin(literature, { autoOrganize: false }).await()
  const ws = ctx.werdenWorkspace, decisions = ctx.werdenAgents.objectDecisions
  ctx.effect(() => decisions.attachAuthority(async () => 'workspace-write'))
  const sessionId = 'author-subq', name = 'werden_survey_confirm_gap', signal = new AbortController().signal
  ws.bindSession({ sessionId, topicId: 't', presetId: 'werden-literature', agentRevision: ws.agents.get('werden-literature')!.revision, runtime: 'dsh-native', title: 'author', state: 'active' })
  const withSubQ = doc(d => {
    d.cognition.insights.opportunities = [{
      id: 'sq-1', kind: 'sub_question', title: '子问题 A', statement: '待进一步钓鱼核查',
      origin: 'empty_cell', whyItMatters: '决定下一轮调研范围', ownership: 'ai_suggested',
    }]
  })
  await call('survey_card_upsert', { objectId, document: withSubQ, expectedDraftRevision: 0 })
  const callId = 'call-subq-reject'
  const proposal = await researchTools(ctx).find(t => t.name === name)!.execute(
    { objectId, expectedDraftRevision: 1, gapId: 'sq-1', decision: 'rejected' },
    {
      name, signal, callId, rootCallId: callId, agent: { id: sessionId, session: { snapshotEvents: () => [
        { type: 'turn/start', seq: 1, data: { turn: 1 } }, { type: 'tool/call', seq: 2, data: { turn: 1, name, callId } },
        { type: 'approval/asked', seq: 3, data: { id: callId, toolName: name, callId } }, { type: 'approval/decided', seq: 4, data: { id: callId, outcome: 'allowed-once' } },
      ] } },
    } as unknown as ToolRunContext,
  )
  expect(proposal).toMatchObject({ objectId, status: 'pending' })
  const [row] = decisions.pending(sessionId)
  expect(row!.detail).toContain('排除以下候选洞察')
  const applied = await decisions.answer(sessionId, row!.id, { decision: 'accept', expectedRevision: 1, digest: row!.digest }, signal)
  expect(applied).toMatchObject({ status: 'applied' })
  const after = JSON.parse(await ctx.werdenObjects.read(objectId, 'survey.json')) as SurveyDocument
  expect(after.cognition.insights.opportunities[0]?.ownership).toBe('rejected')
})

it('enforces fishing question counts, known papers and the validated-gap bar', async () => {
  const fishing = (n: number) => doc(d => {
    d.brief.mode = 'fishing'
    d.brief.researchQuestions = Array.from({ length: n }, (_, i) => ({ id: `q${i + 1}`, question: '问题' }))
  })
  for (const n of [0, 4]) await expect(call('survey_card_upsert', { objectId, document: fishing(n), expectedDraftRevision: 0 })).rejects.toThrow('1 to 3 questions for fishing mode')
  await expect(call('survey_card_upsert', { objectId, document: fishing(3), expectedDraftRevision: 0 })).resolves.toMatchObject({ documentWritten: true, body: { mode: 'fishing' } })
  await expect(call('survey_card_upsert', { objectId, document: doc(d => { d.papers[0]!.paperId = 'missing' }), expectedDraftRevision: 1 })).rejects.toThrow('素材库中无论文 missing')
  const gap = (over: Parameters<typeof opportunity>[0]) => doc(d => { d.cognition.insights.opportunities = [opportunity(over)] })
  const unvalidated = [
    { altPhrasingsSearched: ['A study', 'B 综述'] },
    { altPhrasingsSearched: ['A study', 'a STUDY', 'B 综述'] },
    { evidenceOfAbsence: '  ' },
    { recentVenuesChecked: false },
    { arxivChecked: false },
  ].map(over => (d: Mutable<SurveyDocument>) => { d.cognition.insights.opportunities = [opportunity({ validation: { ...opportunity().validation!, ...over } })] })
  for (const over of unvalidated) await expect(call('survey_card_upsert', { objectId, document: doc(over), expectedDraftRevision: 1 })).rejects.toThrow('三种不同表述的反搜')
  await expect(call('survey_card_upsert', { objectId, document: gap({}), expectedDraftRevision: 1 })).resolves.toMatchObject({ documentWritten: true })
})

it('refuses to fabricate, rewrite or delete the decisions the user owns', async () => {
  const confirmed = doc(d => { d.cognition.insights.opportunities = [opportunity({ ownership: 'user_confirmed' })] })
  await ctx.werdenObjects.writeStructuredDoc(objectId, 'survey', confirmed, 0) // the user's own client path
  await expect(call('survey_card_upsert', { objectId, document: doc(), expectedDraftRevision: 1 })).rejects.toThrow('不得代替用户确认')
  await expect(call('survey_card_upsert', { objectId, document: confirmed, expectedDraftRevision: 1 })).resolves.toMatchObject({ documentWritten: true, body: { confirmedGapCount: 1 } })
  const rewritten = doc(d => { d.cognition.insights.opportunities = [opportunity({ ownership: 'user_confirmed', title: 'agent 改写' })] })
  await expect(call('survey_card_upsert', { objectId, document: rewritten, expectedDraftRevision: 2 })).rejects.toThrow('不得代替用户确认')
  const dropped = doc(d => { d.cognition.insights.opportunities = [] })
  await expect(call('survey_card_upsert', { objectId, document: dropped, expectedDraftRevision: 2 })).rejects.toThrow('不得代替用户确认')
  const rejected = doc(d => { d.cognition.insights.contradictions = [{ id: 'x1', topic: '争议', sideA: { claim: 'A', conditions: '条件', paperIds: [paperId] }, sideB: { claim: 'B', conditions: '条件', paperIds: [paperId] }, conditionDiff: '样本量', ownership: 'rejected' }] })
  await expect(call('survey_card_upsert', { objectId, document: rejected, expectedDraftRevision: 2 })).rejects.toThrow('不得代替用户确认')
  const kept = doc(d => { d.brief.angle = '从退相干角度看'; d.cognition.insights.opportunities = [opportunity({ ownership: 'user_confirmed' })] })
  await expect(call('survey_card_upsert', { objectId, document: kept, expectedDraftRevision: 2 })).resolves.toMatchObject({ documentWritten: true, body: { headline: '从退相干角度看' } })
})

it('requests a real owner decision for a specific recorded gap, then publishes only through the citation auditor', async () => {
  ctx.provide('workspaceRegistry', { create: async () => ({ id: 'science-root' }) } as never)
  ctx.provide('sessionController', { create: async (r: unknown) => r } as never)
  await ctx.plugin(agents).await()
  const fiber = ctx.plugin(literature, { autoOrganize: false })
  await fiber.await()
  const ws = ctx.werdenWorkspace, decisions = ctx.werdenAgents.objectDecisions
  ctx.effect(() => decisions.attachAuthority(async () => 'workspace-write'))
  const sessionId = 'author', name = 'werden_survey_confirm_gap', signal = new AbortController().signal
  ws.bindSession({ sessionId, topicId: 't', presetId: 'werden-literature', agentRevision: ws.agents.get('werden-literature')!.revision, runtime: 'dsh-native', title: 'author', state: 'active' })
  const args = { objectId, gapId: 'g1', expectedDraftRevision: 1 }
  const propose = (callId: string) => researchTools(ctx).find(t => t.name === name)!.execute(args, {
    name, signal, callId, rootCallId: callId, agent: { id: sessionId, session: { snapshotEvents: () => [
      { type: 'turn/start', seq: 1, data: { turn: 1 } }, { type: 'tool/call', seq: 2, data: { turn: 1, name, callId } },
      { type: 'approval/asked', seq: 3, data: { id: callId, toolName: name, callId } }, { type: 'approval/decided', seq: 4, data: { id: callId, outcome: 'allowed-once' } },
    ] } },
  } as unknown as ToolRunContext)
  const document = doc(d => { d.cognition.insights.opportunities = [opportunity()] })
  await call('survey_card_upsert', { objectId, expectedDraftRevision: 0, document })
  for (const decision of ['decline', 'accept'] as const) {
    await expect(propose(decision)).resolves.toMatchObject({ status: 'pending' })
    const [row] = decisions.pending(sessionId)
    expect(row!.detail).toContain('尚无系统对比')
    expect(await ws.objects.inspect(objectId)).toMatchObject({ draftRevision: 1, currentVersion: 0 })
    const answer = { decision, expectedRevision: 1, digest: row!.digest }
    await expect(decisions.answer(sessionId, row!.id, answer, signal)).resolves.toMatchObject({ status: decision === 'accept' ? 'applied' : 'declined' })
  }
  expect(await ws.objects.inspect(objectId)).toMatchObject({ draftRevision: 2, currentVersion: 0, body: { confirmedGapCount: 1, unverifiedCiteCount: null } })
  await expect(call('survey_report_write', { objectId, expectedDraftRevision: 2, markdown: 'missing' })).rejects.toMatchObject({ code: 'UNSOURCED' })
  await expect(call('survey_report_write', { objectId, expectedDraftRevision: 2, markdown: `> ${sentence} [[cite:${anchorId}]]` })).resolves.toMatchObject({ currentVersion: 1, body: { confirmedGapCount: 1, unverifiedCiteCount: 0 } })
  await fiber.dispose()
  expect(ctx.get('werdenLiterature')).toBeUndefined()
  expect(ctx.werdenAgents.listDomains()).toEqual([])
})

it('publishes only exact question-anchor links; mismatched papers, parse IDs and read depths leave no draft', async () => {
  const ws = ctx.werdenWorkspace
  const other = ws.paperCatalog.import({ source: 'crossref', sourceId: 'other', title: 'Different trial', authors: [], year: null, doi: null, arxiv: null, pmid: null, url: '' }, 't')
  ws.evidence.saveParse({ paperId: other.paperId, parseId: 'abstract', quality: 'text-only', blocks: [{ kind: 'abstract', text: 'Different conclusion.', page: null, bbox: null }] })
  const opposite = ws.evidence.anchors('abstract')[0]!.anchorId
  const evidence = { questionId: 'q1', conditions: ['small cohorts'], support: [{ anchorId, paperId, parseId: 'immutable' }],
    oppose: [{ anchorId: opposite, paperId: other.paperId, parseId: 'abstract' }], contradictionIds: [], opportunityIds: ['g1'] }
  const linked = (change?: (d: Mutable<SurveyDocument>) => void) => doc(d => {
    d.brief.mode = 'fishing'
    d.cognition.insights.opportunities = [opportunity()]
    d.papers.push({ paperId: other.paperId, readDepth: 'abstract_only', role: 'critic', takeaway: 'Opposite' })
    d.questionEvidence = [structuredClone(evidence)]
    change?.(d)
  })
  const report = (document: unknown) => call('survey_report_write', { objectId, expectedDraftRevision: 0, document, markdown: `对照 [[cite:${anchorId},werden:anchor/${opposite}]]` })
  for (const invalid of [
    linked(d => { d.questionEvidence![0]!.support[0]!.paperId = other.paperId }),
    linked(d => { d.questionEvidence![0]!.support[0]!.parseId = 'other' }),
    linked(d => { d.questionEvidence![0]!.support[0]!.anchorId = 'missing' }),
    linked(d => { d.papers[1]!.readDepth = 'fulltext' }),
    linked(d => { d.papers[0]!.readDepth = 'abstract_only' }),
  ]) await expect(report(invalid)).rejects.toMatchObject({ code: 'INVALID_ARGS' })
  expect(await ws.objects.inspect(objectId)).toMatchObject({ draftRevision: 0, currentVersion: 0 })
  await expect(report(linked())).resolves.toMatchObject({ currentVersion: 1, body: { fulltextCount: 1, paperCount: 2 } })
  expect(JSON.parse(await ws.objects.read(objectId, 'survey.json', 1)).questionEvidence).toEqual([evidence])
})

it('freezes the audited report and the typed document together with a server-issued citation audit', async () => {
  const markdown = `> ${sentence} [[cite:${anchorId}]]`
  const result = await call('survey_report_write', { objectId, markdown, document: doc(d => { d.citationAudit = { unverifiedCiteCount: 42 } }), expectedDraftRevision: 0 })
  expect(result).toMatchObject({ file: 'report.md', currentVersion: 1, draftRevision: 3, body: { unverifiedCiteCount: 0 } })
  expect(await ctx.werdenObjects.read(objectId, 'report.md', 1)).toBe(markdown)
  const frozen = JSON.parse(await ctx.werdenObjects.read(objectId, 'survey.json', 1))
  expect(frozen).toMatchObject({ citationAudit: { unverifiedCiteCount: 0 }, brief: { domain: '超导量子比特退相干' } })
  expect(frozen).not.toMatchObject({ citationAudit: { unverifiedCiteCount: 42 } })
  const write = vi.spyOn(ctx.werdenObjects, 'writeStructuredDoc'), freeze = vi.spyOn(ctx.werdenObjects, 'saveVersion')
  await expect(call('survey_report_write', { objectId, markdown: 'unsourced', document: doc(), expectedDraftRevision: 3 })).rejects.toMatchObject({ code: 'UNSOURCED' })
  expect(write).not.toHaveBeenCalled()
  expect(freeze).not.toHaveBeenCalled()
  // A subsequent working card updates the draft and its shell, not the published view.
  await call('survey_card_upsert', { objectId, markdown: 'private card', expectedDraftRevision: 3,
    document: doc(d => { d.brief.domain = 'unpublished revision' }) })
  for (const version of [undefined, 1]) {
    const detail = await ctx.werdenObjects.readDetail(objectId, { kind: 'survey', topicId: 't' }, version)
    expect(detail).toMatchObject({ source: 'version', version: 1, versions: [1], currentVersion: 1,
      files: [{ name: 'report.md', format: 'markdown', text: markdown }], document: frozen,
      provenance: { sessionId: 'owned', turnSeq: 42 }, summary: { headline: frozen.brief.domain, unverifiedCiteCount: 0 },
      anchors: [{ id: anchorId, address: `werden:anchor/${anchorId}`, precision: 'page', page: 3, parseId: 'immutable', paperId, quote: sentence }],
      capabilities: { freeze: false, rollback: false } })
    expect(JSON.stringify(detail)).not.toMatch(/private card|unpublished revision/)
  }
})

it('keeps a legacy markdown-only draft readable and audits it without inventing a document', async () => {
  const legacy = await call('survey_card_upsert', { objectId, markdown: '旧草稿', expectedDraftRevision: 0 })
  expect(legacy).toMatchObject({ file: 'card.md', documentWritten: false, draftRevision: 1, body: {} })
  const audit = await call('evidence_audit', { objectId, markdown: `> ${sentence} [[cite:${anchorId}]]` })
  expect(audit).toMatchObject({ objectId, evidence: [{ anchorId, quote: sentence }] })
  await expect(call('survey_report_write', { objectId, markdown: `> ${sentence} [[cite:${anchorId}]]`, expectedDraftRevision: 1 }))
    .resolves.toMatchObject({ currentVersion: 1, body: {} })
  const published = await ctx.werdenObjects.readDetail(objectId, { kind: 'survey', topicId: 't' })
  expect(published).toMatchObject({ source: 'version', documentReason: expect.any(String), files: [{ name: 'report.md' }] })
  expect(published).not.toHaveProperty('document')
  expect(JSON.stringify(published)).not.toContain('旧草稿')
})
