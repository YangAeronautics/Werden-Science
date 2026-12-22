import { createHash } from 'node:crypto'
import { existsSync, linkSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import type { ManuscriptDocument } from '@werden-science/dsh-contracts'
import { stageManuscript } from '../src/object-detail-manuscript.ts'
import { afterEach, beforeEach, expect, it } from 'vitest'
import * as workspace from '../src/index.ts'

let root: string, ctx: Context, ws: workspace.WerdenWorkspaceService, store: workspace.ObjectStore
beforeEach(async () => {
  root = mkdtempSync(join(tmpdir(), 'werden-detail-'))
  ctx = new Context()
  await ctx.plugin(workspace, { dataRoot: root }).await()
  ws = ctx.werdenWorkspace
  store = ctx.werdenObjects
  for (const id of ['a', 'b']) ws.upsertTopic({ id, slug: id, title: id, phase: 'writing', updatedAt: 1 })
})
afterEach(async () => {
  await ctx.fiber.dispose()
  expect(ctx.get('werdenObjects')).toBeUndefined()
  expect(ctx.get('werdenWorkspace')).toBeUndefined()
  rmSync(root, { recursive: true, force: true })
})
const scope = { topicId: 'a', kind: 'idea' } as const
const idea = (goal: string, stage = 'diverging') => ({ schemaVersion: 1, context: { goal, stage }, candidates: [], scorecards: [], iterations: [], selected: [] })
const stamp = (turnSeq: number) => ({ topicId: 'a', sessionId: 'session', turnSeq, agentId: 'werden-ideation', createdAt: 1 })
const sha = (text: string) => createHash('sha256').update(text).digest('hex')

it('serializes content, metadata, provenance and restore against competing edits', async () => {
  const { id } = await ws.createObject('idea', 'a', { title: 'Traceable' })
  await store.writeStructuredDoc(id, 'idea', idea('original'), 0, stamp(1))
  await store.writeDraft(id, 'idea.md', 'text 1', 1, stamp(1))
  const read = store.readDetail(id, scope)
  const frozen = store.applyDetailAction(id, scope, { action: 'freeze', expectedRevision: 2 })
  const conflicting = store.writeDraft(id, 'idea.md', 'failed', 2)
  await expect(read).resolves.toMatchObject({ source: 'draft', draftRevision: 2, currentVersion: 0,
    document: idea('original'), files: [{ text: 'text 1', address: `werden:file/object-preview/${id}/draft-2/idea.md` }] })
  await expect(frozen).resolves.toEqual({ objectId: id, draftRevision: 3, currentVersion: 1 })
  await expect(conflicting).rejects.toMatchObject({ code: 'VERSION_CONFLICT' })
  await store.writeDraft(id, 'idea.md', 'text 2', 3, stamp(2))
  await store.writeStructuredDoc(id, 'idea', idea('next'), 4, stamp(2))
  await store.writeAsset(id, 'later.md', Buffer.from('attachment'), 5)
  const history = await store.readDetail(id, scope, 1)
  expect(history).toMatchObject({ source: 'version', version: 1, document: idea('original'), summary: { headline: 'original' },
    provenance: stamp(1), capabilities: { rollback: true }, files: [{ text: 'text 1' }] })
  expect(history).not.toHaveProperty('staleReasons')
  expect(JSON.stringify(history)).not.toMatch(/next|text 2|attachment/)
  await store.applyDetailAction(id, scope, { action: 'rollback', expectedRevision: 6, version: 1 })
  for (const version of [undefined, 1, 2]) {
    expect(await store.readDetail(id, scope, version)).toMatchObject({ provenance: stamp(1), document: idea('original'), files: [{ text: 'text 1' }] })
  }
})

it('preserves protected decisions even when the target lacks a document and never emits malformed JSON as a preview', async () => {
  const { id } = await store.create('idea', 'a')
  await store.writeDraft(id, 'notes.md', 'old', 0)
  await store.saveVersion(id, 1)
  await store.writeStructuredDoc(id, 'idea', idea('reviewed', 'scoring'), 2)
  expect((await store.readDetail(id, scope, 1)).capabilities.rollback).toBe(false)
  const action = { action: 'rollback', expectedRevision: 3, version: 1 } as const
  await expect(store.applyDetailAction(id, scope, action)).rejects.toMatchObject({ code: 'OBJECT_READ_ONLY' })
  writeFileSync(join(root, 'objects', id, 'draft', 'idea.json'), '{"secret":"malformed"}')
  const detail = await store.readDetail(id, scope)
  expect(detail).toMatchObject({ degraded: true, documentReason: expect.stringContaining('校验'), capabilities: { freeze: false } })
  expect(JSON.stringify(detail)).not.toMatch(/secret|reviewed/)
  expect((await store.readDetail(id, scope, 1)).capabilities.rollback).toBe(false)
  await expect(store.applyDetailAction(id, scope, action)).rejects.toMatchObject({ code: 'OBJECT_READ_ONLY' })
  expect((await store.inspect(id)).currentVersion).toBe(1)
})

it('checks active membership after queueing, hides off-topic stale paths and rejects hard links', async () => {
  const { id } = await store.create('idea', 'a')
  const foreign = await store.create('experiment', 'b'), local = await store.create('dataset', 'a')
  ws.upsertObjectEdge({ id: 'outer', fromObjectId: foreign.id, toObjectId: id, createdInTopicId: 'a', relation: 'cites' })
  ws.upsertObjectEdge({ id: 'local', fromObjectId: local.id, toObjectId: id, createdInTopicId: 'a', relation: 'cites' })
  await store.writeStructuredDoc(id, 'idea', idea('first'), 0)
  await store.writeDraft(local.id, 'data.csv', 'x', 0)
  await store.writeDraft(foreign.id, 'plan.md', 'y', 0)
  expect((await store.readDetail(id, scope)).staleReasons).toMatchObject([{ edgeId: 'local', reason: 'content_changed' }])
  const outside = join(root, 'other.md'), file = join(root, 'objects', id, 'draft', 'extra.md')
  writeFileSync(outside, 'outside')
  linkSync(outside, file)
  await expect(store.readDetail(id, scope)).rejects.toMatchObject({ code: 'OBJECT_LINK' })
  rmSync(file)
  ws.shareObject('b', id)
  const read = store.readDetail(id, scope)
  const write = store.applyDetailAction(id, scope, { action: 'freeze', expectedRevision: 1 })
  ws.removeTopicObject('a', id, 1)
  await expect(read).rejects.toMatchObject({ code: 'OBJECT_NOT_FOUND' })
  await expect(write).rejects.toMatchObject({ code: 'OBJECT_NOT_FOUND' })
  expect(await store.readDetail(id, { ...scope, topicId: 'b' })).toMatchObject({ currentVersion: 0, role: 'shared', capabilities: { freeze: false } })
})

it('verifies current bundled sample hashes, never reuses attachments in history or follows an external URI', async () => {
  const { id } = await store.create('dataset', 'a')
  const query = { topicId: 'a', kind: 'dataset' } as const
  const csv = 'col1,col2\n1,2\n', path = 'assets/rows.csv'
  const document = { schemaVersion: 1, datasheet: { originKind: 'synthetic', description: 'Sample', collectionProtocolSummary: 'Generated',
    releasePolicy: 'private_restricted', containsHumanOrPrivateData: false }, cohortCounts: [], columns: [], exclusionLog: [], qualityAudit: { duplicateCount: 0, warnings: [] },
    storage: { mode: 'bundled_assets', bundledPaths: [path], manifestSha256: sha(JSON.stringify([{ path, sha256: sha(csv) }])) } }
  await store.writeAsset(id, 'rows.csv', Buffer.from(csv), 0)
  await store.writeStructuredDoc(id, 'dataset', document, 1)
  expect(await store.readDetail(id, query)).toMatchObject({ document, files: [{ name: path, format: 'csv', text: csv }] })
  await store.saveVersion(id, 2)
  expect(await store.readDetail(id, query, 1)).toMatchObject({ document, files: [], degraded: true })
  await store.writeAsset(id, 'rows.csv', Buffer.from('other'), 3)
  expect(await store.readDetail(id, query)).toMatchObject({ files: [], degraded: true, reason: expect.stringContaining('清单') })
  await store.writeStructuredDoc(id, 'dataset', { ...document, storage: { mode: 'external_pointer', manifestSha256: '0'.repeat(64),
    externalPointer: { uriOrPath: 'https://example.invalid/data.csv', totalSizeHuman: '20 MiB' } } }, 4)
  expect((await store.readDetail(id, query)).files).toEqual([])
})

it('does not turn declared zero or a stale index into a passing scan, including cached canvas state', async () => {
  const { id } = await store.create('dataset', 'a'), query = { topicId: 'a', kind: 'dataset' } as const
  const data = 'value\n1\n2', index = '[{"id":"1","split":"train"},{"id":"2","split":"test"}]'
  const document = { schemaVersion: 1, datasheet: { originKind: 'synthetic', description: 'Sample', collectionProtocolSummary: 'Source',
    releasePolicy: 'private_restricted', containsHumanOrPrivateData: false }, cohortCounts: [], columns: [], exclusionLog: [], qualityAudit: { duplicateCount: 0, warnings: [] },
    storage: { mode: 'bundled_assets', bundledPaths: ['assets/data.csv'], manifestSha256: sha(JSON.stringify([{ path: 'assets/data.csv', sha256: sha(data) }])) },
    splitManifest: { strategy: 'random', preparedByScriptPath: 'draft/split.py', splits: [{ name: 'train', count: 1, ratio: 0.5 }, { name: 'test', count: 1, ratio: 0.5 }], crossSplitOverlapCount: 0 } }
  await store.writeAsset(id, 'data.csv', Buffer.from(data), 0)
  await store.writeDraft(id, 'index.json', index, 1)
  await store.writeDraft(id, 'split.py', 'split()', 2)
  await store.writeStructuredDoc(id, 'dataset', document, 3)
  const dir = join(root, 'objects', id), manifest = join(dir, 'object.json')
  const cached = JSON.parse(readFileSync(manifest, 'utf8'))
  cached.body.leakageCheckStatus = 'pass'
  writeFileSync(manifest, JSON.stringify(cached))
  expect((await store.list('a'))[0]?.body.leakageCheckStatus).toBe('pending')
  expect(JSON.parse(readFileSync(manifest, 'utf8')).body.leakageCheckStatus).toBe('pass')
  const audited = { ...document, splitManifest: { ...document.splitManifest, scan: { indexPath: 'draft/index.json', indexSha256: sha(index),
    scannedAt: '2026-12-12T00:00:00.000Z', rowCount: 2, overlapCount: 0 } } }
  await store.writeStructuredDoc(id, 'dataset', audited, 4)
  expect((await store.readDetail(id, query)).summary?.leakageCheckStatus).toBe('pass')
  await expect(store.writeAsset(id, 'data.csv', Buffer.from('new'), 5)).rejects.toMatchObject({ code: 'OBJECT_DOMAIN_TOOL_REQUIRED' })
  await expect(store.writeDraft(id, 'INDEX.JSON', '[]', 5)).rejects.toMatchObject({ code: 'OBJECT_DOMAIN_TOOL_REQUIRED' })
  await store.saveVersion(id, 5)
  expect((await store.readDetail(id, query, 1)).summary?.leakageCheckStatus).toBe('pending')
  writeFileSync(join(dir, 'draft', 'index.json'), '[]')
  expect(await store.readDetail(id, query)).toMatchObject({ degraded: true, summary: { leakageCheckStatus: 'pending' },
    issues: expect.arrayContaining([{ code: 'SPLIT_SOURCE_UNAVAILABLE', scope: 'evidence', message: expect.any(String) }]) })
  expect((await store.inspect(id)).body.leakageCheckStatus).toBe('pending')
})

const manuscript = (before: string): ManuscriptDocument => ({
  schemaVersion: 1, stage: 'drafting', venueSelection: { docType: 'tech_paper', outputLanguage: 'en', sourceFormat: 'markdown', candidates: [], backupVenueNames: [] },
  story: { paperLevel: { tensionAndInsight: 'Test', twoSentenceForOutsider: 'Text' }, skeleton: {
    background: '', limitations: [], keyIdeaOrGoal: 'Goal', challenges: [], methodModules: [], contributions: [],
    consistencyChecks: { limitationsToKeyIdea: 'pass', keyIdeaToChallenges: 'pass', challengesToModules: 'pass', modulesToContributions: 'pass', introFirstSentenceCausalChain: 'pass' },
  }, antiPatternFlags: [] }, figureTableStoryboard: [], libraryExemplars: [], evidenceMap: [], reverseOutline: [], rebuttalRounds: [],
  meaningRiskDiffs: [{ diffId: 'd1', section: 'main', before: 'may', after: 'can', reason: 'Test', riskNote: 'Meaning', decision: 'pending',
    sourceSha256: sha(before), sourceStart: 0, sourceEnd: 3 }],
})

it('cannot apply an admitted decision to a note or a different document using the same receipt', async () => {
  const { id } = await store.create('idea', 'a')
  await store.writeStructuredDoc(id, 'idea', idea('fixture'), 0)
  const provenance = stamp(1)
  const pending = ws.objectDecisions.create({ objectId: id, topicId: 'a', action: 'idea-winner', origin: 'tool', sessionId: 'session',
    displaySessionId: 'session', presetId: provenance.agentId, agentRevision: 1, headRevision: 1, authorization: 'workspace-write',
    toolName: 'werden_idea_commit_winners', toolCall: { id: 'test', rootCallId: 'test', seq: 2, turnSeq: 1 }, expectedRevision: 1,
    documentHash: store.inputStamp(id).docHash!, version: 0, payload: { provenance, winners: [] }, summary: 'Negative storage fixture' })
  ws.objectDecisions.begin(ws.objectDecisions.admit(pending, { decision: 'accept', digest: pending.digest, expectedRevision: 1 }).record)
  const verify = Object.assign(() => { expect(ws.objectDecisions.get(pending.id, 'session', 'a').status).toBe('applying') },
    { decision: { id: pending.id, digest: pending.digest, revision: 2 } })
  await expect(store.writeDraft(id, 'notes.md', 'unrelated', 1, provenance, verify)).rejects.toMatchObject({ code: 'DECISION_FORBIDDEN' })
  await expect(store.writeStructuredDoc(id, 'idea', idea('same token, changed data'), 1, provenance, verify))
    .rejects.toMatchObject({ code: 'OBJECT_DOMAIN_TOOL_REQUIRED' })
  expect(store.decisionStamp(id)).toBeUndefined()
  expect((await store.inspect(id)).draftRevision).toBe(1)
})

it('retains the upstream baseline when registering a pending manuscript suggestion', async () => {
  const { id } = await store.create('manuscript', 'a'), input = await store.create('experiment', 'a')
  ws.upsertObjectEdge({ id: 'input', fromObjectId: input.id, toObjectId: id, relation: 'cites' })
  const doc = manuscript('may improve')
  await store.writeStructuredDoc(id, 'manuscript', { ...doc, meaningRiskDiffs: [] }, 0)
  await store.writeDraft(input.id, 'plan.md', 'new', 0)
  await store.writeStructuredDoc(id, 'manuscript', doc, 1)
  expect(await store.computeUpstreamStale(id)).toMatchObject([{ upstreamObjectId: input.id, reason: 'content_changed' }])
})

it('projects grouped, repeated, immutable references and resolves uncited paper titles separately', async () => {
  const { id } = await store.create('survey', 'a')
  const paper = ws.paperCatalog.importInbox(sha('primary'), 'Primary title')
  const secondary = ws.paperCatalog.importInbox(sha('secondary'), 'Abstract without quoted text')
  const parsed = ws.evidence.saveParse({ paperId: paper.paperId, parseId: 'immutable', quality: 'layout', blocks: [
    { text: 'First', kind: 'text', bbox: null, page: 1 }, { text: 'Second', kind: 'text', bbox: null, page: 2 },
  ] })
  const first = parsed.blocks[0]!.anchorId, second = parsed.blocks[1]!.anchorId
  const report = `First [[cite:${first}, werden:anchor/${second}]]\r\nSecond [[cite:${second}]]`
  await store.writeDraft(id, 'report.md', report, 0)
  await store.writeStructuredDoc(id, 'survey', { schemaVersion: 1, brief: { mode: 'fishing', domain: 'Reading', researchQuestions: [{ id: 'q', question: 'What?' }] },
    cognition: { taxonomy: { axes: [], branches: [], milestones: [], emptyCells: [], straddlers: [] }, comparison: { fields: [], rows: [] },
      insights: { consensus: [], contradictions: [], opportunities: [] } },
    papers: [{ paperId: paper.paperId, role: 'seminal', readDepth: 'fulltext', takeaway: 'Primary' },
      { paperId: secondary.paperId, role: 'supporting', readDepth: 'abstract_only', takeaway: 'Related' }],
    questionEvidence: [{ questionId: 'q', conditions: [], support: [{ anchorId: first, paperId: paper.paperId, parseId: parsed.parseId }],
      oppose: [], contradictionIds: [], opportunityIds: [] }], citationAudit: { unverifiedCiteCount: 0 } }, 1)
  await store.saveVersion(id, 2)
  const detail = await store.readDetail(id, { topicId: 'a', kind: 'survey' })
  expect(detail.anchors).toMatchObject([{ id: first, page: 1 }, { id: second, page: 2 }])
  expect(detail.paperRefs).toMatchObject([{ title: paper.title, readDepth: 'fulltext', occurrences: [
    { anchorId: first, line: 1 }, { anchorId: second, line: 1 }, { anchorId: second, line: 2 }] },
    { title: secondary.title, readDepth: 'abstract_only', occurrences: [] }])
})

it.each(['staged', 'backed-up', 'published'] as const)('restores a %s manuscript transaction as exactly one new revision after restart', async phase => {
  const { id } = await store.create('manuscript', 'a'), before = 'may improve', doc = manuscript(before)
  await store.writeDraft(id, 'main.md', before, 0)
  const shell = await store.writeStructuredDoc(id, 'manuscript', doc, 1)
  const next: ManuscriptDocument = { ...doc, meaningRiskDiffs: [{ ...doc.meaningRiskDiffs[0]!, decision: 'accepted' }] }
  const edit = { file: 'main.md', before, after: 'can improve' }
  const decision = { id: 'integration-test', digest: sha('test'), revision: 3 }
  const verify = Object.assign(() => { expect(shell.draftRevision).toBe(2) }, { decision })
  const dir = join(root, 'objects', id)
  stageManuscript(dir, shell, next, [edit], undefined, verify)
  const { token } = JSON.parse(readFileSync(join(dir, '.manuscript.json'), 'utf8'))
  if (phase !== 'staged') renameSync(join(dir, 'draft'), join(dir, `.manuscript-old-${token}`))
  if (phase === 'published') renameSync(join(dir, `.manuscript-next-${token}`), join(dir, 'draft'))
  await ctx.fiber.dispose()
  ctx = new Context()
  await ctx.plugin(workspace, { dataRoot: root }).await()
  store = ctx.werdenObjects
  expect(store.decisionStamp(id)).toEqual(decision)
  expect(await store.read(id, 'main.md')).toBe(edit.after)
  expect(await store.readDetail(id, { topicId: 'a', kind: 'manuscript' })).toMatchObject({ draftRevision: 3, document: next })
  expect(await store.inspect(id)).not.toHaveProperty('decision')
  expect((await store.list('a'))[0]).not.toHaveProperty('decision')
  expect((await store.saveVersion(id, 3))).not.toHaveProperty('decision')
  expect(store.decisionStamp(id)).toEqual(decision)
})

it('rejects stale manuscript source files and authorization withdrawn just before the commit intent', async () => {
  const { id } = await store.create('manuscript', 'a'), doc = manuscript('may improve')
  const next: ManuscriptDocument = { ...doc, meaningRiskDiffs: [{ ...doc.meaningRiskDiffs[0]!, decision: 'accepted' }] }
  await store.writeDraft(id, 'main.md', 'may improve', 0)
  await store.writeStructuredDoc(id, 'manuscript', doc, 1)
  const patch = { file: 'main.md', before: 'may improve', after: 'can improve' }
  await expect(store.writeManuscriptRevision(id, next, [patch], 2, undefined, () => undefined)).rejects.toMatchObject({ code: 'DECISION_FORBIDDEN' })
  const shell = await store.inspect(id)
  let calls = 0
  expect(() => stageManuscript(join(root, 'objects', id), shell, next, [patch], undefined, () => {
    if (++calls === 2) throw new Error('revoked')
  })).toThrow('revoked')
  expect(await store.read(id, 'main.md')).toBe('may improve')
  writeFileSync(join(root, 'objects', id, 'draft', 'main.md'), 'may improve now')
  await expect(store.writeManuscriptRevision(id, next, [{ ...patch, before: 'may improve now', after: 'can improve now' }], 2, undefined,
    () => { throw new Error('must not reach the write') })).rejects.toMatchObject({ code: 'DIFF_TEXT_CONFLICT' })
  expect((await store.inspect(id)).draftRevision).toBe(2)
})

it('shows only actual typed text and binary previews; a current empty figure never revives an older one', async () => {
  const { id } = await store.create('figure', 'a')
  const query = { topicId: 'a', kind: 'figure' } as const
  await store.writeDraft(id, 'plot.svg', '<svg/>', 0)
  await store.saveVersion(id, 1)
  rmSync(join(root, 'objects', id, 'draft', 'plot.svg'))
  expect(await store.readDetail(id, query)).toMatchObject({ source: 'empty', files: [], capabilities: { studioFreeze: false } })
  expect(await store.readDetail(id, query, 1)).toMatchObject({ source: 'version', files: [{ format: 'svg', text: '<svg/>' }] })
  const deck = await store.create('deck', 'a')
  await store.writeAsset(deck.id, 'slides.pptx', Buffer.from('binary'), 0)
  await store.writeAsset(deck.id, 'slides.pdf', Buffer.from('%PDF-1.7\n'), 1)
  await store.writeAsset(deck.id, 'invalid.md', Buffer.from([0xff, 0, 1]), 2)
  const result = await store.readDetail(deck.id, { topicId: 'a', kind: 'deck' })
  expect(result).toMatchObject({ source: 'assets', files: [{ name: 'slides.pdf', format: 'pdf', base64: Buffer.from('%PDF-1.7\n').toString('base64') }],
    degraded: true, reason: expect.stringContaining('Office'), capabilities: { freeze: false } })
  expect(result.primary).not.toHaveProperty('base64')
  expect(result).not.toHaveProperty('document')
  await store.writeDraft(deck.id, 'deck.md', 'outline', 3)
  await store.saveVersion(deck.id, 4)
  const deckScope = { topicId: 'a', kind: 'deck' } as const
  expect((await store.readDetail(deck.id, deckScope)).files.map(f => f.name)).toEqual(['deck.md', 'assets/slides.pdf'])
  expect((await store.readDetail(deck.id, deckScope, 1)).files.map(f => f.name)).toEqual(['deck.md'])
})

it('never grants freeze for an attachment alone and disambiguates a draft with the same relative name', async () => {
  const { id } = await store.create('deck', 'a')
  const query = { topicId: 'a', kind: 'deck' } as const
  await store.writeDraft(id, 'source.pptx', 'not previewable', 0)
  await store.writeAsset(id, 'slides.pdf', Buffer.from('%PDF-1.7\nattachment'), 1)
  const result = await store.readDetail(id, query)
  expect(result).toMatchObject({ files: [{ name: 'assets/slides.pdf' }], capabilities: { freeze: false } })
  await store.writeDraft(id, 'assets/slides.pdf', '%PDF-1.7\ndraft', 2)
  expect(await store.readDetail(id, query)).toMatchObject({ reason: expect.stringContaining('冲突'), capabilities: { freeze: true },
    files: [{ name: 'assets/slides.pdf', base64: Buffer.from('%PDF-1.7\ndraft').toString('base64') }] })
})

it('keeps experiment results bound to their registered digest and protects locked protocols', async () => {
  const { id } = await store.create('experiment', 'a')
  const query = { topicId: 'a', kind: 'experiment' } as const
  const rows = 'input,result\n1,2\n', na = { status: 'na', note: '' }
  const document = { schemaVersion: 1, protocol: { kind: 'exploratory', objective: 'Check drift', variables: { independent: [], dependent: [], controlled: [] },
    baselines: [], successAndKillCriteria: { primaryMetric: 'drift', expectedDirection: 'lower', killThreshold: 'No reduction' },
    lock: { locked: false, postLockAmendments: [] } }, runs: [], repoRefs: [], resultTables: [{ tableId: 'test', title: 'Measured values',
      kind: 'summary_table', filePath: 'draft/results/data.csv', format: 'csv', rowCount: 1, columns: [], sourceRunIds: [],
      l1InputHash: sha(''), sha256: sha(rows) }], evidenceChain: { claims: [], finalVerdict: { status: 'pending', summary: '' },
    evalIntegrityAudit: { auditorAgentId: 'werden-audit-referee', overallStatus: 'pending', checks: {
      dataLeakage: na, metricSemantics: na, alignmentAndEdgeCases: na, formulaVsCode: na, conversionPenaltyChecks: [] } } } }
  await store.writeStructuredDoc(id, 'experiment', document, 0)
  await store.writeDraft(id, 'results/data.csv', rows, 1)
  await store.saveVersion(id, 2)
  await store.writeDraft(id, 'results/data.csv', 'unrecorded', 3)
  const locked = { ...document, protocol: { ...document.protocol, lock: { ...document.protocol.lock, locked: true, lockedAt: 't', protocolHash: sha('test') } } }
  await store.writeStructuredDoc(id, 'experiment', locked, 4)
  expect(await store.readDetail(id, query)).toMatchObject({ files: [], degraded: true, reason: expect.stringContaining('指纹不符') })
  expect(await store.readDetail(id, query, 1)).toMatchObject({ document, files: [{ text: rows }], capabilities: { rollback: false } })
  await expect(store.applyDetailAction(id, query, { action: 'rollback', version: 1, expectedRevision: 5 })).rejects.toMatchObject({ code: 'OBJECT_READ_ONLY' })
})

it.each([['manuscript', 'main.tex', 'tex'], ['experiment', 'data.tsv', 'tsv'], ['patent', 'patent.md', 'markdown']] as const)(
  'chooses actual %s source format, even if the other files exceed the preview budget', async (kind, name, format) => {
    const { id } = await store.create(kind, 'a')
    await store.writeDraft(id, name, 'first', 0)
    for (let n = 0; n < 9; n++) await store.writeDraft(id, `other-${n}.txt`, `note ${n}`, n + 1)
    const detail = await store.readDetail(id, { kind, topicId: 'a' })
    expect(detail.files).toHaveLength(8)
    expect(detail).toMatchObject({ primary: { name, format }, degraded: true, reason: expect.stringContaining('上限') })
  },
)

it('exposes Scheme B survey working drafts to primary topics only and never leaks unaudited report.md', async () => {
  const { id } = await store.create('survey', 'a')
  await store.writeDraft(id, 'card.md', '# working card', 0)
  await store.writeDraft(id, 'report.md', 'unaudited report leak', 1)
  ws.shareObject('b', id)
  const primary = await store.readDetail(id, { kind: 'survey', topicId: 'a' })
  expect(primary).toMatchObject({
    source: 'draft', surveyAuditState: 'unaudited_working',
    workingState: { hasDraft: true, draftRevision: 2 },
    capabilities: { freeze: false, rollback: false },
  })
  expect(primary.files.map(f => f.name)).toEqual(['card.md'])
  const shared = await store.readDetail(id, { kind: 'survey', topicId: 'b' })
  expect(shared).toMatchObject({ source: 'empty', surveyAuditState: 'none', files: [] })
  expect(shared.workingState).toBeUndefined()
  await expect(store.readDetail(id, { kind: 'survey', topicId: 'b' }, undefined, undefined, 'working'))
    .rejects.toMatchObject({ code: 'OBJECT_READ_ONLY' })
})

it('ignores Tavotto internal draft/tavottofile/ sidecar tree on figure detail reads and freezes without copying it into versions (BUG-W6-01)', async () => {
  const { id } = await ws.createObject('figure', 'a', { title: 'Tavotto Figure' })
  const figureQuery = { topicId: 'a', kind: 'figure' } as const
  const figureDoc = {
    schemaVersion: 1,
    renderMode: 'quantitative_py',
    dataBindingMode: 'placeholder_skeleton',
    declaredSizeMm: { width: 89, height: 55 },
    previewAssetPath: 'draft/fig1.svg',
    slotLabel: 'Figure 1',
    brief: { singleClaim: 'Ablation throughput scales cleanly', rhetoricalRole: 'data', lane: 'fast_direct', linkedClaimIds: [], referenceMaterialIds: [] },
    dataBindings: [],
    styling: { journalPresetId: 'nature', paletteId: 'okabe_ito', templateIds: [], dualEncodingVerified: false },
    qualityAudit: {},
    captionDraft: { firstSentenceFinding: 'Throughput scales with sparsity.', detailsAndStats: 'n = 3 seeds.' },
  }
  await store.writeStructuredDoc(id, 'figure', figureDoc, 0)
  await store.writeDraft(id, 'fig1.svg', '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><rect width="10" height="10"/></svg>', 1)

  // Simulate Tavotto creating a depth-6 internal sidecar tree inside draft/tavottofile/
  const draftDir = join(root, 'objects', id, 'draft')
  mkdirSync(join(draftDir, 'tavottofile', 'versions', 'd_test.vx', 's'), { recursive: true })
  mkdirSync(join(draftDir, 'tavottofile', 'versions', 'thumbs', 'd_test'), { recursive: true })
  writeFileSync(join(draftDir, 'tavottofile', 'versions', 'd_test.vx', 's', 'v1-hash.json'), '{"layers":[]}')
  writeFileSync(join(draftDir, 'tavottofile', 'versions', 'thumbs', 'd_test', 'v1.webp'), 'RIFF....WEBP')

  // Detail read and inspect must succeed cleanly and omit tavottofile/**
  const inspected = await store.inspect(id)
  expect(inspected.draftFiles).toEqual(['fig1.svg', 'figure.json'])

  const detail = await store.readDetail(id, figureQuery)
  expect(detail).toMatchObject({
    objectId: id,
    kind: 'figure',
    source: 'draft',
    document: figureDoc,
    degraded: false,
    capabilities: { studioFreeze: true },
  })
  expect(detail.files.map(f => f.name)).toContain('fig1.svg')
  expect(detail.files.some(f => f.name.includes('tavottofile'))).toBe(false)

  // Freeze must succeed and must NOT copy tavottofile/ into versions/1/
  const frozen = await store.saveVersion(id, inspected.draftRevision, undefined, { topicId: 'a' })
  expect(frozen.currentVersion).toBe(1)
  const v1Dir = join(root, 'objects', id, 'versions', '1')
  expect(existsSync(join(v1Dir, 'figure.json'))).toBe(true)
  expect(existsSync(join(v1Dir, 'fig1.svg'))).toBe(true)
  expect(existsSync(join(v1Dir, 'tavottofile'))).toBe(false)

  const frozenDetail = await store.readDetail(id, figureQuery, 1)
  expect(frozenDetail).toMatchObject({ source: 'version', version: 1, document: figureDoc, degraded: false })
  expect(frozenDetail.files.map(f => f.name)).toContain('fig1.svg')
  expect(frozenDetail.files.some(f => f.name.includes('tavottofile'))).toBe(false)

  // Non-figure kinds still reject depth > 4 directories in snapshot mode
  const other = await ws.createObject('idea', 'a', { title: 'Strict Depth Idea' })
  const otherDraft = join(root, 'objects', other.id, 'draft')
  mkdirSync(join(otherDraft, 'tavottofile', 'versions', 'd_test.vx', 's'), { recursive: true })
  writeFileSync(join(otherDraft, 'tavottofile', 'versions', 'd_test.vx', 's', 'v1-hash.json'), '{}')
  await expect(store.readDetail(other.id, { topicId: 'a', kind: 'idea' })).rejects.toMatchObject({ code: 'INVALID_NAME' })
})
