import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import type { ToolDefinition, ToolRunContext } from '@deepseek-ai/dsh-tools'
import * as workspace from '@werden-science/dsh-workspace'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { researchTools, type MaterialAdapters } from '../src/research-tools.ts'

let root: string, ctx: Context, objectId: string, anchorId: string, materialId: string
const sentence = 'The randomised trial included 120 patients.'
beforeEach(async () => {
  root = mkdtempSync(join(tmpdir(), 'werden-audit-')); ctx = new Context()
  await ctx.plugin(workspace, { dataRoot: root }).await()
  const ws = ctx.werdenWorkspace
  ws.upsertTopic({ id: 't', title: 'trial', slug: 'trial', phase: 'surveying', updatedAt: 1 })
  ws.bindSession({ sessionId: 'owned', topicId: 't', presetId: 'werden-literature', title: 'session', state: 'active' })
  objectId = (await ctx.werdenObjects.create('survey', 't')).id
  const { paperId } = ws.paperCatalog.import({ source: 'crossref', sourceId: 'source', title: 'Trial', authors: [], year: null, doi: null, arxiv: null, pmid: null, url: '' }, 't')
  ws.evidence.saveParse({ paperId, parseId: 'immutable', quality: 'layout', blocks: [{ kind: 'table', text: sentence, page: 3, bbox: [1, 2, 10, 20] }] })
  ;({ anchorId, materialId } = ws.evidence.searchMaterials('trial')[0]!)
})
afterEach(async () => { await ctx.fiber.dispose(); expect(ctx.get('werdenObjects')).toBeUndefined(); rmSync(root, { recursive: true, force: true }) })
const tools = (adapters?: MaterialAdapters): readonly ToolDefinition[] => researchTools(ctx, adapters)
const call = (name: string, args: Record<string, unknown>, opts: { adapters?: MaterialAdapters; id?: string; signal?: AbortSignal; noTurn?: boolean } = {}) => tools(opts.adapters).find(t => t.name === 'werden_' + name)!.execute(args, { rootCallId: 'call-2', agent: { id: opts.id ?? 'owned', session: { snapshotEvents: () => opts.noTurn ? [] : [
  { type: 'turn/start', seq: 42, data: { turn: 2 } }, { type: 'tool/call', seq: 46, data: { turn: 2, callId: 'call-2' } },
] } }, signal: opts.signal ?? new AbortController().signal } as ToolRunContext)

it('reports actual R0/R1/R2 tiers; sidecar ids resolve to immutable local evidence', async () => {
  const args = { query: 'trial', limit: 3 }
  const materialResult = await call('material_search', args)
  const output = tools().find(t => t.name === 'werden_material_search')!.output.render(args, materialResult as never)
  expect(output).toEqual([{ type: 'text', text: expect.stringContaining(`${materialId} · ${anchorId} (p.3)`) }])
  expect(JSON.stringify(output)).not.toContain('bbox')
  await expect(call('material_search', args)).resolves.toMatchObject({ retrievalMode: 'R0', degraded: true, reason: expect.stringContaining('R2'), materials: [{ anchorId, materialId, page: 3, bbox: [1, 2, 10, 20], kind: 'table' }] })
  await expect(call('material_search', { ...args, retrievalMode: 'R0' })).resolves.toMatchObject({ retrievalMode: 'R0', degraded: false })
  const signal = new AbortController().signal, R1 = vi.fn(async () => [materialId]), R2 = vi.fn(async () => { throw new Error('offline') })
  await expect(call('material_search', args, { adapters: { R1, R2 }, signal })).resolves.toMatchObject({ retrievalMode: 'R1', degraded: true, reason: 'R2 检索失败' })
  expect(R1).toHaveBeenCalledWith('trial', 3, signal)
  await expect(call('material_search', args, { adapters: { R2: async () => [] } })).resolves.toMatchObject({ retrievalMode: 'R2', degraded: false, materials: [] })
  await expect(call('material_search', args, { adapters: { R2: async () => ['unknown'] } })).resolves.toMatchObject({ retrievalMode: 'R0', degraded: true })
  const stop = new DOMException('cancelled', 'AbortError')
  await expect(call('material_search', args, { adapters: { R2: async () => { throw stop } } })).rejects.toBe(stop)
})
it('sends zero-coverage evidence to the live service, enforces R1 ceiling, and propagates cancellation', async () => {
  const search = vi.fn(async () => ({ tier:'R1', mode:'semantic', degraded:false, reason:null, hits:[{ id:materialId, score:1, anchorId:'untrusted' }] }))
  ctx.provide('werdenRetriever', { search } as unknown as NonNullable<Context['werdenRetriever']>)
  const args = { query:'不同', retrievalMode:'R1' }, signal = new AbortController().signal
  await expect(call('material_search',args,{signal})).resolves.toMatchObject({ retrievalMode:'R1',materials:[{ materialId, anchorId }] })
  expect(search).toHaveBeenCalledWith('不同', [{id:materialId,coverage:0}], signal, 'R1')
  const stop = new DOMException('caller cancelled','AbortError')
  search.mockRejectedValueOnce(stop)
  await expect(call('material_search',args)).rejects.toBe(stop)
  search.mockRejectedValueOnce(new Error('offline'))
  await expect(call('material_search',{ query:'TRIAL patients' })).resolves.toMatchObject({ retrievalMode:'R0', degraded:true, materials:[{anchorId}], reason:expect.stringContaining('DigUp') })
  await expect(call('material_search',{ query:'TRIAL patients', retrievalMode:'R0' })).resolves.toMatchObject({ retrievalMode:'R0', degraded:false, materials:[{anchorId}] })
  expect(search).toHaveBeenCalledTimes(3)
})

it('pins a public material to the topic without creating canvas nodes or edges', async () => {
  const ws = ctx.werdenWorkspace, before = ws.topicObjectSnapshot('t')
  const first = await call('material_pin', { materialId })
  expect(first).toEqual({ topicId: 't', materialId, anchorId, address: `werden:material/${materialId}` })
  const meta = tools().find(t => t.name === 'werden_material_pin')!.output.presentationMeta!({ materialId }, first as never)
  expect(meta).toMatchObject({
    kind: 'artifact',
    artifactType: 'material',
    address: `werden:material/${materialId}`,
    deliverableKind: 'material',
    title: '已固定文献素材',
    summary: expect.any(String),
    version: null,
    verifiedCount: 0,
    degradedReason: '',
  })
  expect(ws.eventsSince(0)).toContainEqual(expect.objectContaining({ type: 'material-pinned', payload: first }))
  expect(ws.topicObjectSnapshot('t')).toEqual(before)
  await expect(call('material_pin', { materialId: 'missing' })).rejects.toMatchObject({ code: 'MATERIAL_NOT_FOUND' })
})
it('rejects unbound sessions, foreign objects and stale revisions', async () => {
  const args = { objectId, expectedDraftRevision: 0, markdown: 'work in progress' }
  await expect(call('survey_card_upsert', args, { id: 'outside' })).rejects.toThrow('文献会话')
  await expect(call('survey_card_upsert', { ...args, objectId: 'foreign' })).rejects.toThrow('挂载于当前课题')
  await expect(call('survey_card_upsert', args, { noTurn: true })).rejects.toMatchObject({ code: 'TURN_PROVENANCE_UNAVAILABLE' })
  const saved = await call('survey_card_upsert', args)
  expect(saved).toMatchObject({ draftRevision: 1, currentVersion: 0 })
  const meta = tools().find(t => t.name === 'werden_survey_card_upsert')!.output.presentationMeta!(args, saved as never)
  expect(meta).toMatchObject({ deliverable: false, summary: '草稿修订 1 · 待核验' })
  expect(meta).not.toHaveProperty('address')
  expect(await ctx.werdenObjects.read(objectId, 'card.md')).toBe(args.markdown)
  await expect(call('survey_card_upsert', args)).rejects.toMatchObject({ code: 'VERSION_CONFLICT' })
})
it('refuses every unsourced report before draft or version mutation', async () => {
  const cite = `[[cite:${anchorId}]]`, write = vi.spyOn(ctx.werdenObjects, 'writeDraft'), freeze = vi.spyOn(ctx.werdenObjects, 'saveVersion')
  for (const markdown of ['', '# 只有标题\n---', 'unsupported', cite, `> invented ${cite}`, `声称“篡改后的直接摘录内容” ${cite}`, `The authors wrote "invented quotation" ${cite}`, `“${sentence}” 和 “another fake quote” ${cite}`, `无出处的归纳句\n| --- | --- |\n结论 ${cite}`,  `${sentence} [[cite:missing]]`, `${sentence} ${cite}\nunsupported`, `${sentence} ${cite} [[cite:missing]]`, `${sentence} [[cite:]]`]) {
    await expect(call('evidence_audit', { objectId, markdown })).rejects.toMatchObject({ code: 'UNSOURCED' })
    await expect(call('survey_report_write', { objectId, markdown, expectedDraftRevision: 0 })).rejects.toMatchObject({ code: 'UNSOURCED' })
  }
  expect(write).not.toHaveBeenCalled(); expect(freeze).not.toHaveBeenCalled()
})
it('audits Markdown structure, cited syntheses and direct quotations against all cited anchors', async () => {
  const ws = ctx.werdenWorkspace, { paperId } = ws.evidence.anchor(anchorId)!
  const other = 'Follow-up lasted twelve months.'
  ws.evidence.saveParse({ paperId, parseId: 'second', quality: 'text-only', blocks: [{ kind: 'text', page: 1, bbox: null, text: other }] })
  const second = ws.evidence.anchors('second')[0]!.anchorId
  const refs = `[[cite:${anchorId}]] [[cite:${second}]]`
  const markdown = ['# 调研', '', '***', '___', '---', '| 研究 | 发现 |', '| :--- | ---: |',
    `| 试验 | 研究报告了样本量与随访时间。 ${refs} |`,
    `原文“${sentence}”和 "${other}"。 ${refs}`, `> Follow-up  lasted twelve months. ${refs}`].join('\n')
  const args = { objectId, markdown }, result = await call('evidence_audit', args)
  expect(result).toMatchObject({ evidence: [
    { line: 8, anchorId }, { line: 8, anchorId: second },
    { line: 9, anchorId, quote: sentence }, { line: 9, anchorId: second, quote: other },
    { line: 10, anchorId: second },
  ] })
  const output = tools().find(t => t.name === 'werden_evidence_audit')!.output
  expect(output.presentationMeta!(args, result as never)).toEqual({ variant: 'audit', checked: 5, checkedClaims: 5, passedClaims: 5, objectId })
  expect(JSON.stringify(output.render(args, result as never))).not.toContain('bbox')
})

it('audits grouped and prefixed citations while ignoring code examples and retaining CRLF source positions', async () => {
  const ws = ctx.werdenWorkspace, { paperId } = ws.evidence.anchor(anchorId)!
  ws.evidence.saveParse({ paperId, parseId: 'other', quality: 'text-only', blocks: [{ kind: 'text', page: 1, bbox: null, text: 'Other result.' }] })
  const second = ws.evidence.anchors('other')[0]!.anchorId
  const markdown = ['# Report', '```md', '[[cite:not-a-source]]', '```', `比较 [[cite:${anchorId}, werden:anchor/${second}]]`, `> ${sentence} [[cite:werden:anchor/${anchorId}]]`].join('\r\n')
  await expect(call('evidence_audit', { objectId, markdown })).resolves.toMatchObject({ evidence: [
    { line: 5, anchorId }, { line: 5, anchorId: second }, { line: 6, anchorId, quote: sentence },
  ] })
  for (const text of [`正文 \`[[cite:${anchorId}]]\``, `正文 [[cite:${anchorId},missing]]`, `正文 [[cite:${anchorId},]]`, `正文 [[cite:${anchorId}]] [[cite:unfinished`]) {
    await expect(call('survey_report_write', { objectId, expectedDraftRevision: 0, markdown: text })).rejects.toMatchObject({ code: 'UNSOURCED' })
  }
  expect(await ws.objects.inspect(objectId)).toMatchObject({ draftRevision: 0, currentVersion: 0 })
})

it('leaves the topic binding untouched and accepts only active primary survey placements', async () => {
  const ws = ctx.werdenWorkspace, before = ws.getBinding('owned')
  ws.upsertTopic({ id: 'other', title: 'Other', slug: 'other', phase: 'surveying', updatedAt: 1 })
  const out = await ctx.werdenObjects.create('survey', 'other')
  const args = { objectId: out.id, markdown: 'draft', expectedDraftRevision: 0 }
  await expect(call('survey_card_upsert', args)).rejects.toMatchObject({ code: 'INVALID_ARGS' })
  const figure = await ctx.werdenObjects.create('figure', 't')
  await expect(call('survey_card_upsert', { ...args, objectId: figure.id })).rejects.toMatchObject({ code: 'INVALID_ARGS' })
  await expect(call('survey_card_upsert', { markdown: 'draft', expectedDraftRevision: 0 })).rejects.toMatchObject({ code: 'INVALID_ARGS' })
  ws.shareObject('t', out.id)
  await expect(call('survey_card_upsert', args)).rejects.toThrow('共享仅供阅读')
  await expect(call('survey_report_write', { ...args, markdown: `> ${sentence} [[cite:${anchorId}]]` })).rejects.toThrow('共享仅供阅读')
  expect(await ws.objects.inspect(out.id)).toMatchObject({ draftRevision: 0, currentVersion: 0 })
  expect(ws.getBinding('owned')).toEqual(before)
})
it('leaves the graph unchanged for pending or archived sessions and lets any active topic session read', async () => {
  const ws = ctx.werdenWorkspace, seed = ws.getBinding('owned')!
  ws.bindSession({ ...seed, sessionId: 'waiting', state: 'pending' })
  ws.bindSession({ sessionId: 'general', topicId: 't', presetId: 'werden-supervisor', title: '课题' })
  ws.archiveBinding(seed.sessionId, seed.revision)
  const before = ws.topicObjectSnapshot('t')
  for (const id of ['waiting', 'owned']) {
    await expect(call('material_search', { query: 'trial' }, { id })).rejects.toMatchObject({ code: 'INVALID_ARGS' })
  }
  await expect(call('material_search', { query: 'trial' }, { id: 'general' })).resolves.toMatchObject({ retrievalMode: 'R0' })
  expect(ws.topicObjectSnapshot('t')).toEqual(before)
})
it('freezes exactly the audited bytes, triggers optional object indexing, and returns original source coordinates and a card', async () => {
  const indexObject = vi.fn(async () => ({ degraded: false, reason: null }))
  ctx.provide('werdenRetriever', { search: vi.fn(), indexObject } as unknown as NonNullable<Context['werdenRetriever']>)
  const markdown = `> ${sentence} [[cite:${anchorId}]]`, args = { objectId, markdown, expectedDraftRevision: 0 }
  const result = await call('survey_report_write', args)
  expect(indexObject).toHaveBeenCalledWith(objectId)
  const evidence = [{ line: 1, quote: sentence, anchorId, parseId: 'immutable', page: 3, precision: 'bbox', bbox: [1, 2, 10, 20] }]
  expect(result).toMatchObject({ topicId: 't', objectId, draftRevision: 2, currentVersion: 1, evidence })
  expect(await ctx.werdenObjects.read(objectId, 'report.md', 1)).toBe(markdown)
  expect(await ctx.werdenObjects.inspect(objectId)).toMatchObject({ provenance: { topicId: 't', sessionId: 'owned', turnSeq: 42, agentId: 'werden-literature' } })
  await expect(call('evidence_audit', { objectId })).resolves.toMatchObject({ objectId, evidence })
  expect(tools().find(t => t.name === 'werden_survey_report_write')!.output.presentationMeta!(args, result as never)).toMatchObject({
    kind: 'artifact',
    objectId,
    checked: 1,
    version: 1,
    verifiedCount: 1,
    degradedReason: '',
    title: '文献综述报告',
    summary: '已冻结第 1 版 · 已核对 1 条出处',
    address: `werden:survey/${objectId}`,
    deliverableKind: 'survey',
  })
})

it('caps werden_material_search output.render to 10 items with (+N more) while keeping full structured output', () => {
  const searchTool = tools().find(t => t.name === 'werden_material_search')!
  const fakeMaterials = Array.from({ length: 14 }, (_, i) => ({
    materialId: `mat-${i}`,
    anchorId: `anc-${i}`,
    paperId: 'p1',
    parseId: 'parse-1',
    precision: 'bbox',
    kind: 'paragraph',
    page: i + 1,
    bbox: [0, 0, 10, 10],
    text: `Material excerpt #${i} `.repeat(10),
  }))
  const rendered = searchTool.output.render({ query: 'test' }, {
    materials: fakeMaterials,
    retrievalMode: 'R0',
    degraded: false,
    reason: '',
  } as never) as Array<{ type: string; text: string }>
  expect(rendered[0]!.text).toContain('[paragraph] paper=p1 · mat-0 · anc-0 (p.1)')
  expect(rendered[0]!.text).toContain('... (+4 更多)')
  expect(rendered[0]!.text).not.toContain('mat-10 · anc-10')
  // Default snippet renders up to 500 chars (not truncated at 100)
  const longText = 'A'.repeat(320) + 'TAIL_MARKER'
  const longRendered = searchTool.output.render({ query: 'test' }, {
    materials: [{ ...fakeMaterials[0]!, text: longText }],
    retrievalMode: 'R0', degraded: false, reason: '',
  } as never) as Array<{ type: string; text: string }>
  expect(longRendered[0]!.text).toContain('TAIL_MARKER')
})

it('filters werden_material_search by kind and paperIds', async () => {
  const byKind = await call('material_search', { query: 'trial', retrievalMode: 'R0', kind: 'table' }) as { materials: Array<{ kind: string; paperId: string }> }
  expect(byKind.materials).toHaveLength(1)
  const missKind = await call('material_search', { query: 'trial', retrievalMode: 'R0', kind: 'figure' }) as { materials: unknown[] }
  expect(missKind.materials).toHaveLength(0)
  const targetPaperId = byKind.materials[0]!.paperId
  const byPaper = await call('material_search', { query: 'trial', retrievalMode: 'R0', paperIds: [targetPaperId] }) as { materials: unknown[] }
  expect(byPaper.materials).toHaveLength(1)
  const missPaper = await call('material_search', { query: 'trial', retrievalMode: 'R0', paperIds: ['other-paper'] }) as { materials: unknown[] }
  expect(missPaper.materials).toHaveLength(0)
})
