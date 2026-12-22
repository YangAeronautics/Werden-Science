import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import { expect, it, vi } from 'vitest'
import type { ToolRunContext } from '@deepseek-ai/dsh-tools'
import * as agents from '@werden-science/dsh-agents'
import * as manuscriptPlugin from '../src/index.ts'
import * as workspace from '../../../core/workspace/src/index.ts'
import { checkEvidence } from '../src/evidence.ts'
import { planMeaningDiffs, type MeaningInput, type MeaningDecision } from '../src/resolve.ts'
import { spawnRebuttal, syncStoryboard } from '../src/spawn.ts'
import type { FigureDocument, ManuscriptDocument, ObjectProvenance } from '@werden-science/dsh-contracts'

type MutableFixture<T> = { -readonly [P in keyof T]: MutableFixture<T[P]> }
const manuscript = (): MutableFixture<ManuscriptDocument> => ({
  schemaVersion: 1, stage: 'rebuttal',
  venueSelection: { docType: 'tech_paper', outputLanguage: 'en', sourceFormat: 'markdown', candidates: [], backupVenueNames: [] },
  story: { paperLevel: { tensionAndInsight: 'Tension', twoSentenceForOutsider: 'Insight' }, skeleton: {
    background: 'Background', limitations: ['Limit'], keyIdeaOrGoal: 'Goal', challenges: [], methodModules: [], contributions: [],
    consistencyChecks: { limitationsToKeyIdea: 'pass', keyIdeaToChallenges: 'pass', challengesToModules: 'pass', modulesToContributions: 'pass', introFirstSentenceCausalChain: 'pass' },
  }, antiPatternFlags: [] },
  figureTableStoryboard: [{ slotId: 'fig-1', kind: 'figure', targetSection: 'results', rhetoricalMessage: 'The method improves accuracy.', boundClaimIds: [], referenceMaterialIds: [], status: 'planned' }],
  libraryExemplars: [], evidenceMap: [], reverseOutline: [],
  meaningRiskDiffs: [{ diffId: 'd1', section: 'main', before: 'may improve', after: 'improves', reason: 'Evidence supports it', riskNote: 'Claim strength', decision: 'pending' }],
  rebuttalRounds: [{ roundId: 'R1', venueName: 'Journal', reviewers: [{ reviewerId: 'R1', concerns: [{ id: 'R1.W2', concernType: 'evidence_gap', summary: 'Need a baseline', strategyGuidance: 'Compare against baseline', needsNewExperiment: true, responseStatus: 'planned' }] }] }],
})

async function fixture(run: (ws: Context['werdenWorkspace'], ctx: Context) => Promise<void>) {
  const root = mkdtempSync(join(tmpdir(), 'werden-manuscript-'))
  const ctx = new Context()
  try {
    await ctx.plugin(workspace, { dataRoot: root }).await()
    ctx.werdenWorkspace.upsertTopic({ id: 't', slug: 't', title: 'topic', phase: 'writing', updatedAt: 0 })
    await run(ctx.werdenWorkspace, ctx)
  } finally {
    await ctx.fiber.dispose()
    expect(ctx.get('werdenObjects')).toBeUndefined()
    rmSync(root, { recursive: true, force: true })
  }
}

async function createManuscript(ws: Context['werdenWorkspace']) {
  const shell = await ws.createObject('manuscript', 't')
  await ws.objects.writeStructuredDoc(shell.id, 'manuscript', manuscript(), shell.draftRevision)
  return shell.id
}

const figureDocument = (overrides: Partial<FigureDocument> = {}): FigureDocument => ({
  schemaVersion: 1, renderMode: 'quantitative_py', dataBindingMode: 'live_bound',
  declaredSizeMm: { width: 85, height: 60 }, brief: {
    singleClaim: 'The method improves accuracy.', rhetoricalRole: 'results', lane: 'fast_direct',
    linkedClaimIds: [], referenceMaterialIds: [],
  }, dataBindings: [], styling: { journalPresetId: 'unselected', paletteId: 'default', templateIds: [], dualEncodingVerified: false },
  qualityAudit: {}, captionDraft: { firstSentenceFinding: 'The method improves accuracy.', detailsAndStats: '' },
  ...overrides,
})

/** Fail one final manuscript write after earlier section/figure writes, to exercise rollback. */
function failingManuscriptWrites(ws: Context['werdenWorkspace'], manuscriptId: string) {
  return new Proxy(ws, {
    get(target, prop) {
      if (prop !== 'objects') {
        const value = Reflect.get(target, prop, target)
        return typeof value === 'function' ? value.bind(target) : value
      }
      const store = Reflect.get(target, 'objects', target)
      return new Proxy(store, {
        get(objects, key) {
          const value = Reflect.get(objects, key, objects)
          if (key === 'writeStructuredDoc') {
            return (objectId: string, ...rest: unknown[]) => {
              if (objectId === manuscriptId) throw new Error('injected manuscript write failure')
              return value.call(objects, objectId, ...rest)
            }
          }
          return typeof value === 'function' ? value.bind(objects) : value
        },
      })
    },
  })
}

it('derives planned storyboard figures and connects evidence edges; rejects inconsistent story', () => fixture(async ws => {
  const id = await createManuscript(ws)
  const provenance: ObjectProvenance = { topicId: 't', sessionId: 'session-1', turnSeq: 7, agentId: 'werden-manuscript', createdAt: 1 }
  const result = await syncStoryboard(ws, id, 't', 1, ['fig-1'], new AbortController().signal, provenance)
  expect(result.figures).toHaveLength(1)
  expect((await ws.objects.inspect(id)).draftRevision).toBe(2)
  expect((await ws.objects.inspect(id)).provenance).toEqual(provenance)
  const figure = await ws.objects.inspect(result.figures[0]!)
  expect(figure.kind).toBe('figure')
  expect(figure.provenance).toEqual(provenance)
  expect(ws.topicObjectSnapshot('t').objectEdges).toEqual(expect.arrayContaining([
    expect.objectContaining({ fromObjectId: result.figures[0], toObjectId: id, relation: 'evidences' }),
  ]))
  await expect(syncStoryboard(ws, id, 't', 2, ['fig-1'], new AbortController().signal)).rejects.toMatchObject({ code: 'INVALID_SLOT_STATE' })
  await expect(syncStoryboard(ws, id, 't', 2, ['missing-slot'], new AbortController().signal)).rejects.toMatchObject({ code: 'SLOT_NOT_FOUND' })
  const invalid = manuscript()
  invalid.story.skeleton.consistencyChecks.modulesToContributions = 'fail'
  const other = await ws.createObject('manuscript', 't')
  await ws.objects.writeStructuredDoc(other.id, 'manuscript', invalid, 0)
  await expect(syncStoryboard(ws, other.id, 't', 1, ['fig-1'], new AbortController().signal)).rejects.toMatchObject({ code: 'STORY_INCONSISTENT' })
}), 30_000)
// Budget note: this case writes several objects and checks relation projections; it measured 3.9 s
// standalone and sits close to vitest's 5 s default under full-suite load (2026-12-11 acceptance run).
// Only this case's budget moves; every assertion above is unchanged.

it('checks figure stale and placeholder witnesses', () => fixture(async ws => {
  const figure = await ws.createObject('figure', 't')
  await ws.objects.writeStructuredDoc(figure.id, 'figure', figureDocument({ upstreamStale: true, dataBindingMode: 'placeholder_skeleton' }), figure.draftRevision)
  const doc = manuscript()
  doc.evidenceMap.push({ entryId: 'figure-entry', section: 'results', claimSentence: 'A claim', witnesses: [{ kind: 'figure', refId: figure.id }], status: 'weak_evidence' })
  const report = await checkEvidence(ws, doc, new AbortController().signal)
  expect(report.warnings.map(warning => warning.code)).toEqual(['stale', 'overclaim'])
  expect(report.source).toBe('draft')
  expect(Number.isFinite(Date.parse(report.checkedAt))).toBe(true)
  expect(report.sources).toEqual([{ objectId: figure.id, revision: 1, currentVersion: 0, source: 'draft', sha256: expect.stringMatching(/^[a-f0-9]{64}$/) }])
}))

it('does not upgrade an abstract anchor to body evidence or mix an upstream change into the current check', () => fixture(async ws => {
  const { paperId } = ws.paperCatalog.import({ source: 'crossref', sourceId: 'source', title: 'Trial', authors: [], year: null, doi: null, arxiv: null, pmid: null, url: '' }, 't')
  ws.evidence.saveParse({ paperId, parseId: 'abstract-only', quality: 'text-only', blocks: [{ kind: 'abstract', text: 'Summary only', page: null, bbox: null }] })
  const anchor = ws.evidence.anchors('abstract-only')[0]!
  const doc = manuscript(), signal = new AbortController().signal
  doc.evidenceMap.push({ entryId: 'e1', section: 'main', claimSentence: 'Claim.', status: 'weak_evidence', witnesses: [
    { kind: 'library_paper', refId: paperId, sourceAnchorId: anchor.anchorId, citationDepth: 'L1_fulltext' },
  ] })
  await expect(checkEvidence(ws, doc, signal, 't')).resolves.toMatchObject({ warnings: [{ code: 'depth_exceeded' }] })
  const figure = await ws.createObject('figure', 't')
  await ws.objects.writeStructuredDoc(figure.id, 'figure', figureDocument({ dataBindingMode: 'placeholder_skeleton' }), 0)
  doc.evidenceMap.push({ entryId: 'e2', section: 'main', claimSentence: 'Figure.', status: 'weak_evidence', witnesses: [{ kind: 'figure', refId: figure.id }] })
  const read = ws.objects.read.bind(ws.objects)
  vi.spyOn(ws.objects, 'read').mockImplementationOnce(async (id, file) => {
    const raw = await read(id, file)
    await ws.objects.writeDraft(id, 'revision.txt', 'new revision', 1)
    return raw
  })
  await expect(checkEvidence(ws, doc, signal, 't')).rejects.toMatchObject({ code: 'VERSION_CONFLICT' })
}))

const firstDiff = { diffId: 'd1', section: 'main', before: 'may improve', after: 'improves', reason: 'Evidence supports it', riskNote: 'Claim strength' }
const secondDiff = { ...firstDiff, diffId: 'd2', section: 'results', before: 'was slow', after: 'is faster' }

async function decisionFixture(ctx: Context, latex = false) {
  ctx.provide('workspaceRegistry', { create: async () => ({ id: 'science-root' }) } as never)
  ctx.provide('sessionController', { create: async (r: unknown) => r } as never)
  await ctx.plugin(agents).await()
  const fiber = ctx.plugin(manuscriptPlugin)
  await fiber.await()
  const ws = ctx.werdenWorkspace, sessionId = 'ms-owner', signal = new AbortController().signal
  ws.bindSession({ sessionId, topicId: 't', presetId: 'werden-manuscript', agentRevision: ws.agents.get('werden-manuscript')!.revision, runtime: 'dsh-native', title: 'Author', state: 'active' })
  const service = ctx.werdenAgents.objectDecisions
  ctx.effect(() => service.attachAuthority(async () => 'workspace-write'))
  const tools = manuscriptPlugin.createManuscriptTools(ctx)
  const doc = manuscript(), { id } = await ws.createObject('manuscript', 't')
  await ws.objects.writeStructuredDoc(id, 'manuscript', { ...doc, meaningRiskDiffs: [], venueSelection: { ...doc.venueSelection, sourceFormat: latex ? 'latex' : 'markdown' } }, 0)
  let turn = 0
  function exec(name: string, outcome = 'allowed-once') {
    const callId = `call-${++turn}`
    return { name, signal, callId, rootCallId: callId, agent: { id: sessionId, session: { snapshotEvents: () => [
      { type: 'turn/start', seq: 1, data: { turn } }, { type: 'tool/call', seq: 2, data: { turn, name, callId } },
      { type: 'approval/asked', seq: 3, data: { id: callId, toolName: name, callId } }, { type: 'approval/decided', seq: 4, data: { id: callId, outcome } },
    ] } } } as unknown as ToolRunContext
  }
  const register = (expectedDraftRevision: number, diffs: MeaningInput[]) => tools.proposeTool.execute({ objectId: id, expectedDraftRevision, diffs }, exec(tools.proposeTool.name))
  const request = (expectedDraftRevision: number, decisions: MeaningDecision[], outcome?: string) => tools.resolveTool.execute({ objectId: id, expectedDraftRevision, decisions }, exec(tools.resolveTool.name, outcome))
  const answer = (decision: 'accept' | 'decline') => {
    const [row] = service.pending(sessionId)
    expect(row!.detail).toContain('风险')
    return service.answer(sessionId, row!.id, { decision, digest: row!.digest, expectedRevision: row!.expectedRevision }, signal)
  }
  return { fiber, id, register, request, answer, signal }
}

it('checks missing evidence, applies only approved, registered meaning changes and rejects stale revisions', () => fixture(async (ws, ctx) => {
  const { id, register, request, answer, signal, fiber } = await decisionFixture(ctx)
  const doc = manuscript()
  doc.evidenceMap.push({ entryId: 'e1', section: 'results', claimSentence: 'A claim', witnesses: [{ kind: 'figure', refId: 'missing-figure' }], status: 'missing' })
  const report = await checkEvidence(ws, doc, new AbortController().signal)
  expect(report).toMatchObject({ checkedWitnesses: 1, degraded: false, warnings: [{ code: 'missing', refId: 'missing-figure' }] })
  await ws.objects.writeDraft(id, 'main.md', 'This may improve performance.', 1)
  const action = { diffId: 'd1', decision: 'accepted' } as const
  await expect(request(2, [action])).rejects.toMatchObject({ code: 'DIFF_NOT_FOUND' })
  await register(2, [firstDiff])
  await expect(request(3, [action], 'rejected')).rejects.toMatchObject({ code: 'DECISION_FORBIDDEN' })
  await expect(request(3, [action, action])).rejects.toMatchObject({ code: 'DUPLICATE_DECISION' })
  await expect(request(3, [action])).resolves.toMatchObject({ result: { status: 'pending' } })
  expect(await ws.objects.read(id, 'main.md')).toBe('This may improve performance.')
  await expect(answer('decline')).resolves.toMatchObject({ status: 'declined' })
  expect((await ws.objects.inspect(id)).draftRevision).toBe(3)
  await request(3, [action])
  await expect(answer('accept')).resolves.toMatchObject({ status: 'applied', draftRevision: 4 })
  expect(await ws.objects.read(id, 'main.md')).toBe('This improves performance.')
  await expect(planMeaningDiffs(ws, id, 3, [action], signal)).rejects.toMatchObject({ code: 'VERSION_CONFLICT' })
  await expect(request(4, [action])).rejects.toMatchObject({ code: 'DIFF_ALREADY_RESOLVED' })
  await fiber.dispose()
  expect(ctx.get('werdenManuscript')).toBeUndefined()
  expect(ctx.werdenAgents.listDomains()).toEqual([])
}))

it.each(['sections/results.tex', 'sec/4_experiments.tex'])('writes LaTeX meaning decisions to main.tex and %s in a single revision', section => fixture(async (ws, ctx) => {
  const { id, register, request, answer } = await decisionFixture(ctx, true)
  await ws.objects.writeDraft(id, 'main.tex', 'This may improve performance.', 1)
  await ws.objects.writeDraft(id, section, 'The method was slow.', 2)
  await register(3, [firstDiff, secondDiff])
  await request(4, [{ diffId: 'd1', decision: 'accepted' }, { diffId: 'd2', decision: 'accepted' }])
  await expect(answer('accept')).resolves.toMatchObject({ status: 'applied', draftRevision: 5 })
  expect(await ws.objects.read(id, 'main.tex')).toBe('This improves performance.')
  expect(await ws.objects.read(id, section)).toBe('The method is faster.')
}))

it('creates a real storyboard table and reuses its link without changing table data', () => fixture(async ws => {
  const { id } = await ws.createObject('manuscript', 't')
  const doc = manuscript()
  const slot = { ...doc.figureTableStoryboard[0]!, kind: 'table' as const, slotId: 'tab1' }
  await ws.objects.writeStructuredDoc(id, 'manuscript', { ...doc, figureTableStoryboard: [slot] }, 0)
  const signal = new AbortController().signal
  const first = await syncStoryboard(ws, id, 't', 1, ['tab1'], signal)
  expect(first.figures).toEqual([])
  const linkedTableObjectId = first.tables[0]!
  expect((await ws.objects.inspect(linkedTableObjectId)).kind).toBe('table')
  expect(JSON.parse(await ws.objects.read(id, 'manuscript.json')).figureTableStoryboard[0]).toEqual({ ...slot, linkedTableObjectId, status: 'drafting' })
  await ws.objects.writeStructuredDoc(id, 'manuscript', { ...doc, figureTableStoryboard: [{ ...slot, linkedTableObjectId }] }, 2)
  expect((await syncStoryboard(ws, id, 't', 3, ['tab1'], signal)).tables).toEqual(first.tables)
  expect((await ws.objects.inspect(linkedTableObjectId)).draftRevision).toBe(1)
}))

it('keeps all sections intact on manuscript transaction failure', () => fixture(async (ws, ctx) => {
  const { id, register, request, answer } = await decisionFixture(ctx)
  await ws.objects.writeDraft(id, 'main.md', 'This may improve performance.', 1)
  await ws.objects.writeDraft(id, 'sections/results.md', 'The method was slow.', 2)
  await register(3, [firstDiff, secondDiff])
  await request(4, [{ diffId: 'd1', decision: 'accepted' }, { diffId: 'd2', decision: 'accepted' }])
  const write = vi.spyOn(ws.objects, 'writeManuscriptRevision').mockRejectedValueOnce(new Error('injected manuscript write failure'))
  await expect(answer('accept')).resolves.toMatchObject({ status: 'failed' })
  expect(write).toHaveBeenCalledTimes(1)
  write.mockRestore()
  expect((await ws.objects.inspect(id)).draftRevision).toBe(4)
  expect(await ws.objects.read(id, 'main.md')).toBe('This may improve performance.')
  expect(await ws.objects.read(id, 'sections/results.md')).toBe('The method was slow.')
}))

it('never guesses duplicated, missing, multi-line, code or formula selections and rejects overlapping replacements', () => fixture(async (ws, ctx) => {
  const { id, register, request } = await decisionFixture(ctx)
  const source = 'may improve and may improve\n\nand ababa\n\n$score$\n\n`demo`\n\nunique prose'
  await ws.objects.writeDraft(id, 'main.md', source, 1)
  for (const before of ['may improve', 'aba', 'missing', 'improve\n\nand', 'score', 'demo']) {
    await expect(register(2, [{ ...firstDiff, before }])).rejects.toMatchObject({ code: 'DIFF_TEXT_CONFLICT' })
  }
  await expect(register(2, [{ ...firstDiff, section: '../other' }])).rejects.toMatchObject({ code: 'DRAFT_SECTION_MISSING' })
  await expect(register(2, [secondDiff])).rejects.toMatchObject({ code: 'DRAFT_SECTION_MISSING' })
  await register(2, [{ ...firstDiff, before: 'unique prose' }, { ...firstDiff, diffId: 'd2', before: 'prose' }])
  await expect(request(3, [{ diffId: 'd1', decision: 'accepted' }, { diffId: 'd2', decision: 'accepted' }])).rejects.toMatchObject({ code: 'DIFF_TEXT_CONFLICT' })
  expect(await ws.objects.read(id, 'main.md')).toEqual(source)
}))

it('rejects unbound legacy diffs and a changed document even if the original phrase stayed unique', () => fixture(async (ws, ctx) => {
  const id = await createManuscript(ws)
  await ws.objects.writeDraft(id, 'main.md', 'This may improve.', 1)
  const action = [{ diffId: 'd1', decision: 'accepted' }] as const
  await expect(planMeaningDiffs(ws, id, 2, action, new AbortController().signal)).rejects.toMatchObject({ code: 'DIFF_TEXT_CONFLICT' })
  const stable = await decisionFixture(ctx)
  await ws.objects.writeDraft(stable.id, 'main.md', 'This may improve.', 1)
  await stable.register(2, [firstDiff])
  await ws.objects.writeDraft(stable.id, 'main.md', 'Other subject may improve.', 3)
  await expect(planMeaningDiffs(ws, stable.id, 4, action, stable.signal)).rejects.toMatchObject({ code: 'DIFF_TEXT_CONFLICT' })
  expect((await ws.objects.inspect(stable.id)).draftRevision).toBe(4)
}))

it('uses literal replacement on the original snapshot and invalidates an earlier audit', () => fixture(async (ws, ctx) => {
  const { id, register, request, answer } = await decisionFixture(ctx)
  await ws.objects.writeDraft(id, 'main.md', 'This may improve performance.', 1)
  const doc = JSON.parse(await ws.objects.read(id, 'manuscript.json'))
  const preSubmissionAudit = { auditedAt: '2026-02-01', auditorAgentId: 'werden-audit-referee', venueFitVerdict: 'strong_fit', venueFitNote: 'prior audit',
    paperCheck7: { numbers: 'pass', terminology: 'pass', codeVsPaper: 'pass', formulasVsCode: 'pass', citations: 'pass', evalIntegrityInherited: 'pass', submissionAndAnonymity: 'pass' }, findings: [] }
  await ws.objects.writeStructuredDoc(id, 'manuscript', { ...doc, preSubmissionAudit }, 2)
  await register(3, [{ ...firstDiff, after: 'performance $&' }, { ...firstDiff, diffId: 'd2', before: 'performance', after: 'the endpoint' }])
  await request(4, [{ diffId: 'd1', decision: 'accepted' }, { diffId: 'd2', decision: 'accepted' }])
  await expect(answer('accept')).resolves.toMatchObject({ status: 'applied', draftRevision: 5 })
  expect(await ws.objects.read(id, 'main.md')).toBe('This performance $& the endpoint.')
  expect(JSON.parse(await ws.objects.read(id, 'manuscript.json'))).toMatchObject({ auditOutdated: true, preSubmissionAudit })
  expect((await ws.objects.inspect(id)).body).toMatchObject({ auditSummary: { readyToSubmit: false } })
}))

it('rolls back derived figures and graph edges if the storyboard commit fails', () => fixture(async ws => {
  const id = await createManuscript(ws)
  const before = ws.topicObjectSnapshot('t')
  const failing = failingManuscriptWrites(ws, id)
  await expect(syncStoryboard(failing as never, id, 't', 1, ['fig-1'], new AbortController().signal)).rejects.toThrow('injected manuscript write failure')
  expect((await ws.objects.inspect(id)).draftRevision).toBe(1)
  const after = ws.topicObjectSnapshot('t')
  expect(after.objects.filter(object => object.kind === 'figure')).toEqual([])
  expect(after.objectEdges).toEqual(before.objectEdges)
}))

async function experimentWithClaims(ws: Context['werdenWorkspace']) {
  const claim = (claimId: string, chainStatus: string, computedMaxLevel: number) => ({
    claimId, title: claimId,
    l1Sources: { runIds: ['run-1'], l1CombinedHash: 'a'.repeat(64) },
    l2Derived: { generationMode: 'script_generated', derivedValues: [] },
    l3Statement: {
      text: claimId,
      basisMetrics: { settingsCount: 1, replicatesCount: 1, hasFairlyTunedBaseline: false, hasStatisticalCI: false, hasControlledAblation: false, hasMechanisticEvidence: false, hasBoundsAnalysis: false, hasPreregisteredReplication: false },
      computedMaxLevel, claimedLevel: computedMaxLevel, verbAudit: { status: 'pass' },
    },
    chainStatus,
  })
  const experiment = await ws.createObject('experiment', 't')
  await ws.objects.writeStructuredDoc(experiment.id, 'experiment', {
    schemaVersion: 1, protocol: { kind: 'confirmatory', objective: 'objective', variables: { independent: [], dependent: [], controlled: [] }, baselines: [], successAndKillCriteria: { primaryMetric: 'accuracy', expectedDirection: 'higher', killThreshold: 'below baseline' }, lock: { locked: false, postLockAmendments: [] } }, repoRefs: [], runs: [], resultTables: [],
    evidenceChain: { evalIntegrityAudit: { auditorAgentId: 'werden-audit-referee', overallStatus: 'pending', checks: { dataLeakage: { status: 'na', note: '' }, metricSemantics: { status: 'na', note: '' }, alignmentAndEdgeCases: { status: 'na', note: '' }, formulaVsCode: { status: 'na', note: '' }, conversionPenaltyChecks: [] } }, claims: [claim('c1', 'stale_after_rerun', 4), claim('c2', 'verified', 2), claim('c3', 'verified', 4)], finalVerdict: { status: 'pending', summary: '' } },
  } as never, experiment.draftRevision)
  return experiment.id
}

it('reuses the aggregate for the experiment runs behind a storyboard claim', () => fixture(async ws => {
  const experimentId = await experimentWithClaims(ws)
  const aggregate = await ws.createObject('table', 't')
  const experiment = JSON.parse(await ws.objects.read(experimentId, 'experiment.json'))
  const result = { tableId: 'results', tableObjectId: aggregate.id, title: 'Accuracy', kind: 'summary_table', filePath: 'draft/results.csv',
    format: 'csv', rowCount: 1, columns: [], sourceRunIds: ['run-1'], l1InputHash: 'a'.repeat(64), sha256: 'b'.repeat(64) }
  const unrelated = await ws.createObject('table', 't')
  await ws.objects.writeStructuredDoc(experimentId, 'experiment', { ...experiment, resultTables: [
    { ...result, tableId: 'main', tableObjectId: unrelated.id, sourceRunIds: ['other-run'] }, result,
  ] }, 1)
  const doc = manuscript(), { id } = await ws.createObject('manuscript', 't')
  const slot = { ...doc.figureTableStoryboard[0], kind: 'table', slotId: 'main', boundClaimIds: [`${experimentId}#claim/c2`] }
  await ws.objects.writeStructuredDoc(id, 'manuscript', { ...doc, figureTableStoryboard: [slot] }, 0)
  const synced = await syncStoryboard(ws, id, 't', 1, ['main'], new AbortController().signal)
  expect(synced.tables).toEqual([aggregate.id])
  expect(synced.figures).toEqual([])
}))

it('reports stale, overclaim and depth_exceeded against live upstream objects', () => fixture(async ws => {
  const experiment = { id: await experimentWithClaims(ws) }
  const doc = manuscript()
  doc.evidenceMap.push({
    entryId: 'e1', section: 'results', claimSentence: 'A claim', status: 'weak_evidence',
    witnesses: [
      { kind: 'experiment_claim', refId: `${experiment.id}#claim/c1`, experimentMaxLevel: 4 },
      { kind: 'experiment_claim', refId: `${experiment.id}#claim/c2`, experimentMaxLevel: 3 },
      { kind: 'experiment_claim', refId: `${experiment.id}#claim/c3`, experimentMaxLevel: 3 },
      { kind: 'experiment_claim', refId: 'malformed-ref' },
      { kind: 'common_knowledge', refId: 'uncatalogued-paper', citationDepth: 'L1_fulltext' },
    ],
  })
  const report = await checkEvidence(ws, doc, new AbortController().signal)
  expect(report.checkedWitnesses).toBe(5)
  expect(report.warnings.map(warning => `${warning.code}:${warning.refId}`)).toEqual([
    `stale:${experiment.id}#claim/c1`,
    `overclaim:${experiment.id}#claim/c2`,
    'missing:malformed-ref',
    'depth_exceeded:uncatalogued-paper',
  ])
}))

it('spawns a reviewer-requested experiment and links it; rejects non-experiment requests', () => fixture(async ws => {
  const id = await createManuscript(ws)
  const result = await spawnRebuttal(ws, id, 't', 1, 0, 'R1.W2', new AbortController().signal)
  expect(result).toMatchObject({ roundId: 'R1', commentId: 'R1.W2' })
  expect((await ws.objects.inspect(result.objectId)).kind).toBe('experiment')
  expect(ws.topicObjectSnapshot('t').objectEdges).toEqual(expect.arrayContaining([
    expect.objectContaining({ fromObjectId: id, toObjectId: result.objectId, relation: 'tests' }),
    expect.objectContaining({ fromObjectId: result.objectId, toObjectId: id, relation: 'evidences' }),
  ]))
  const fresh = await ws.objects.inspect(id)
  await expect(spawnRebuttal(ws, id, 't', fresh.draftRevision, 0, 'unknown', new AbortController().signal)).rejects.toMatchObject({ code: 'CONCERN_NOT_FOUND' })
}))

it('forbids werden-audit-referee from calling mutating manuscript tools directly while allowing evidence checks', async () => {
  const root = mkdtempSync(join(tmpdir(), 'werden-ms-scope-'))
  const ctx = new Context()
  try {
    await ctx.plugin(workspace, { dataRoot: root }).await()
    const ws = ctx.werdenWorkspace
    ws.upsertTopic({ id: 't', slug: 't', title: 'Scope test', phase: 'writing', updatedAt: 1 })
    const id = await createManuscript(ws)
    const msSpec = ws.agents.get('werden-manuscript')!
    ws.bindSession({ sessionId: 'sess-ms', topicId: 't', presetId: msSpec.id, agentRevision: msSpec.revision, state: 'active', title: 'Manuscript Owner' })
    const auditSpec = ws.agents.get('werden-audit-referee')!
    ws.bindSession({ sessionId: 'sess-ref', topicId: 't', presetId: auditSpec.id, agentRevision: auditSpec.revision, parentSessionId: 'sess-ms', state: 'active', title: 'Audit' })
    const exec = {
      signal: new AbortController().signal,
      rootCallId: 'call-ref',
      agent: { id: 'sess-ref', session: { snapshotEvents: () => [{ seq: 1, type: 'turn/start', data: { turn: 1 } }, { seq: 2, type: 'tool/call', data: { turn: 1, callId: 'call-ref' } }] } },
    } as never
    const { createManuscriptTools } = await import('../src/index.ts')
    const { syncTool, evidenceTool, resolveTool, spawnTool } = createManuscriptTools(ctx)
    const rev = (await ws.objects.inspect(id)).draftRevision
    await expect(evidenceTool.execute({ objectId: id }, exec)).resolves.toMatchObject({ objectId: id })
    await expect(syncTool.execute({ objectId: id, expectedDraftRevision: rev, slotIds: ['fig-1'] }, exec)).rejects.toMatchObject({ code: 'MANUSCRIPT_SCOPE_DENIED' })
    await expect(resolveTool.execute({ objectId: id, expectedDraftRevision: rev, decisions: [{ diffId: 'd1', decision: 'rejected' }] }, exec)).rejects.toMatchObject({ code: 'MANUSCRIPT_SCOPE_DENIED' })
    await expect(spawnTool.execute({ objectId: id, expectedDraftRevision: rev, round: 0, commentId: 'R1.W2' }, exec)).rejects.toMatchObject({ code: 'MANUSCRIPT_SCOPE_DENIED' })
  } finally {
    await ctx.fiber.dispose()
    rmSync(root, { recursive: true, force: true })
  }
})
