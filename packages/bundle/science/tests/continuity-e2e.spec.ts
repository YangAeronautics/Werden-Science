import { mkdtempSync, rmSync } from 'node:fs'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, vi } from 'vitest'
import * as bridge from '@werden-science/dsh-bridge'
import { createBackendHarness, type BackendHarness } from './backend-harness.ts'

const topicId = 'drift'
const supervisor = 'werden-supervisor'
// Same deterministic inputs as research-e2e. Exercise real author/referee and experiment tools,
// then let the object store publish version references. No synthetic workspace events.
const na = { status: 'na' as const, note: '' }

function experimentDocument() {
  return {
    schemaVersion: 1,
    protocol: {
      kind: 'confirmatory',
      objective: 'Measure whether the candidate intervention reduces drift.',
      variables: { independent: ['intervention'], dependent: ['drift'], controlled: ['seed'] },
      baselines: [],
      successAndKillCriteria: { primaryMetric: 'drift', expectedDirection: 'lower', killThreshold: 'No reduction versus baseline.' },
      lock: { locked: false, postLockAmendments: [] },
    },
    repoRefs: [],
    runs: [],
    resultTables: [],
    evidenceChain: {
      evalIntegrityAudit: {
        auditorAgentId: 'werden-audit-referee', overallStatus: 'pending',
        checks: { dataLeakage: na, metricSemantics: na, alignmentAndEdgeCases: na, formulaVsCode: na, conversionPenaltyChecks: [] },
      },
      claims: [], finalVerdict: { status: 'pending', summary: '' },
    },
  }
}

async function freezeEvidence(harness: BackendHarness) {
  const ws = harness.ctx.werdenWorkspace
  const call = <T>(preset: string, name: string, input: unknown) => harness.callTool(preset, name, input, { sessionId: harness.activatePreset(preset, topicId).sessionId }) as Promise<T>
  // Idea/referee: author and blind referee are different real preset bindings on the same object.
  const idea = await ws.createObject('idea', topicId, { title: 'Replicable drift intervention' })
  const lenses = ['problem_vs_solution', 'abstraction_ladder', 'tension_hunting', 'cross_pollination', 'what_changed', 'failure_boundary', 'simplicity_test', 'stakeholder_rotation', 'compose_decompose', 'two_sentence_test']
  const candidates = Array.from({ length: 10 }, (_, i) => ({ id: `I${i}`, title: `Candidate ${i}`, lens: lenses[i]!, originMode: 'problem_first', ifThenDraft: `If intervention ${i} is applied then measured drift ${i} changes.`, summary: 'A falsifiable intervention with a measurable outcome.', status: 'raw' }))
  const ideaDraft = await call<{ draftRevision: number }>('werden-ideation', 'werden_idea_upsert_candidates', {
    objectId: idea.id, expectedDraftRevision: idea.draftRevision, goal: 'Identify a falsifiable and reproducible way to reduce system drift.', candidates,
  })
  const scorecards = candidates.map((candidate, i) => ({
    id: `S${i}`, candidateId: candidate.id, round: 1, reviewerAgentId: 'untrusted-client-value',
    l0QuestionGate: { canWriteIfThen: true, falsifiableByData: true, verdict: 'pass', note: 'Falsifiable using measured drift.' },
    finer: Object.fromEntries(['feasible', 'interesting', 'novel', 'ethical', 'relevant'].map((dimension) => [dimension, { score: dimension === 'interesting' || dimension === 'novel' ? 5 : 4, reason: 'Specific feasibility and impact rationale.' }])),
    l2Novelty: { kind: 'mechanism_shift', closestPriorWorks: [1, 2, 3].map(n => ({ title: `Prior work ${n}`, differingAxis: 'object', diffNote: 'Uses a different controlled intervention.' })), retrievalVerified: true },
    l1ImportancePrompts: { whoHurtsHint: 'Operators', decisionChangedHint: 'Choose a robust intervention.' },
    feasibility: { lifecycleMonths: '3', computeRisk: 'green', dataRisk: 'green', engineeringRisk: 'green', timelineRisk: 'green' },
    recommendation: 'shortlist',
  }))
  const reviewedIdea = await call<{ draftRevision: number; stage: string }>('werden-ideation-referee', 'werden_idea_referee_submit', { objectId: idea.id, expectedDraftRevision: ideaDraft.draftRevision, scorecards })
  expect(reviewedIdea.stage).toBe('scoring')
  const attacked = await call<{ draftRevision: number; stage: string }>('werden-ideation-referee', 'werden_idea_referee_submit', {
    objectId: idea.id, expectedDraftRevision: reviewedIdea.draftRevision,
    iteration: { round: 1, candidateId: 'I0', steelMan: 'The controlled intervention could improve robustness across seeds.', attacks: [{ id: 'A1', severity: 'MAJOR', failureMode: 'Seed sensitivity', critique: 'A single seed may exaggerate the effect.', defenseHint: 'Compare multiple independent seeds.' }] },
  })
  expect(attacked.stage).toBe('iterating')
  const revised = await call<{ draftRevision: number }>('werden-ideation', 'werden_idea_upsert_candidates', {
    objectId: idea.id, expectedDraftRevision: attacked.draftRevision, candidateId: 'I0', round: 1,
    revisionResponse: { summaryOfChanges: 'Added independent-seed replication to the minimum test.', addressedAttackIds: ['A1'], remainingRisks: ['Limited to the specified operating range.'], updatedIfThen: 'If the intervention is effective, then drift decreases across three independent seeds.' },
  })
  const winner = {
    candidateId: 'I0', title: 'Replicable drift intervention', contributionType: 'novel_method',
    twoSentenceStory: { problemAndConsequence: 'Uncontrolled drift harms reliable operation.', methodAndWhyItWorks: 'A controlled intervention can reduce drift and replication can test robustness.' },
    l1ResearcherSignoff: { whoHurts: 'Operators', whoseDecisionChanges: 'Intervention selection', stillCareIn3Years: true, confirmedByUser: false },
    hypothesisContract: { subkind: 'empirical', mainHypothesis: { statement: 'The intervention reduces drift.', scopeConditions: 'Under the specified test conditions.', mechanism: 'The intervention stabilizes the measured process.', predictedOutcome: 'Lower drift.' }, rivals: [{ label: 'H0', kind: 'null', statement: 'The change is noise.', contrastingPrediction: 'No reproducible reduction.' }], killCriterion: 'No reduction after independent-seed replication.', minimumDiscriminatingTest: 'Compare three independent seeds against baseline.' },
    outcomeState: 'ready_to_test',
  }
  const owner = harness.activatePreset('werden-ideation', topicId).sessionId
  const decisions = harness.ctx.werdenAgents.objectDecisions
  const detach = decisions.attachAuthority(async sessionId => sessionId === owner ? 'workspace-write' : null)
  let confirmed: { status: string; objectId: string; draftRevision?: number }
  try {
    const proposalResult = await harness.callTool('werden-ideation', 'werden_idea_commit_winners', {
      objectId: idea.id, expectedDraftRevision: revised.draftRevision, winners: [winner],
    }, { sessionId: owner, fixtureToolOutcome: 'allowed-once' }) as { status: string; proposedCount: number }
    expect(proposalResult).toMatchObject({ status: 'pending', proposedCount: 1 })
    const [proposal] = decisions.pending(owner)
    expect(proposal?.objectId).toBe(idea.id)
    confirmed = await decisions.answer(owner, proposal!.id, {
      decision: 'accept', expectedRevision: revised.draftRevision, digest: proposal!.digest,
    }, new AbortController().signal)
  } finally {
    detach()
  }
  expect(confirmed).toMatchObject({ status: 'applied', objectId: idea.id })
  const committed = { draftRevision: confirmed.draftRevision!, selectedCount: 1 }
  expect(JSON.parse(await ws.objects.read(idea.id, 'idea.json'))).toMatchObject({ context: { stage: 'committed' }, selected: [{ candidateId: 'I0', l1ResearcherSignoff: { confirmedByUser: true } }] })
  // Experiment: register raw data, lock the protocol, derive RES-01 and verified CLM-01.
  const experiment = await ws.createObject('experiment', topicId, { title: 'Intervention drift experiment' })
  await ws.objects.writeStructuredDoc(experiment.id, 'experiment', experimentDocument(), experiment.draftRevision)
  let expRevision = (await ws.objects.inspect(experiment.id)).draftRevision
  const lock = await call<{ draftRevision: number }>('werden-experiment', 'werden_experiment_lock_protocol', { objectId: experiment.id, expectedDraftRevision: expRevision, payload: { protocol: experimentDocument().protocol } })
  expRevision = lock.draftRevision
  await ws.objects.writeAsset(experiment.id, 'raw.csv', Buffer.from('seed,drift\n1,0.12\n2,0.10\n3,0.11\n'), expRevision)
  expRevision = (await ws.objects.inspect(experiment.id)).draftRevision
  await ws.objects.writeDraft(experiment.id, 'scripts/aggregate.py', 'print("aggregate drift")\n', expRevision)
  expRevision = (await ws.objects.inspect(experiment.id)).draftRevision
  await ws.objects.writeDraft(experiment.id, 'results/scores.csv', 'seed,drift\n1,0.12\n2,0.10\n3,0.11\n', expRevision)
  expRevision = (await ws.objects.inspect(experiment.id)).draftRevision
  const runResult = await call<{ draftRevision: number }>('werden-experiment', 'werden_experiment_record_run', {
    objectId: experiment.id, expectedDraftRevision: expRevision,
    payload: { run: { runId: 'RUN-01', label: 'three-seed main run', source: 'agent_run', role: 'main', status: 'completed', executedAt: '2026-01-01T00:00:00.000Z', parameters: { seeds: 3 }, environment: { summary: 'E2E deterministic fixture' }, rawArtifacts: [{ label: 'raw measurements', pathOrDatasetId: 'assets/raw.csv' }], headlineMetrics: {} } },
  })
  const table = await call<{ draftRevision: number }>('werden-experiment', 'werden_experiment_register_result_table', {
    objectId: experiment.id, expectedDraftRevision: runResult.draftRevision,
    payload: { table: { tableId: 'RES-01', title: 'Per-seed drift', kind: 'per_replicate_table', filePath: 'draft/results/scores.csv', format: 'csv', sourceRunIds: ['RUN-01'], generatedByScriptPath: 'draft/scripts/aggregate.py' } },
  })
  const claim = await call<{ draftRevision: number; body: Record<string, unknown> }>('werden-experiment', 'werden_experiment_upsert_claim', {
    objectId: experiment.id, expectedDraftRevision: table.draftRevision,
    payload: { claim: { claimId: 'CLM-01', title: 'The intervention reduces measured drift', l1Sources: { runIds: ['RUN-01'] }, l2Derived: { generationMode: 'script_generated', scriptPath: 'draft/scripts/aggregate.py', derivedValues: [{ label: 'mean drift', value: '0.11' }] }, l3Statement: { text: 'The intervention reduces measured drift across three seeds.', basisMetrics: { settingsCount: 1, replicatesCount: 3, hasFairlyTunedBaseline: true, hasStatisticalCI: false, hasControlledAblation: false, hasMechanisticEvidence: false, hasBoundsAnalysis: false, hasPreregisteredReplication: false }, claimedLevel: 3 } } },
  })
  const frozenIdea = await ws.objects.saveVersion(idea.id, committed.draftRevision)
  const frozenExperiment = await ws.objects.saveVersion(experiment.id, claim.draftRevision)
  return { frozenIdea, frozenExperiment }
}

async function withBridge<T = void>(
  root: string,
  test: (host: BackendHarness, api: string, before: T) => Promise<void>,
  beforeBridge?: (host: BackendHarness) => Promise<T>,
) {
  const host = await createBackendHarness({ root, disabledPlugins: ['literature', 'figure-studio', 'manuscript'] })
  const { ctx } = host
  let handler: ((req: IncomingMessage, res: ServerResponse) => Promise<void>) | undefined
  const server = createServer((req, res) => handler ? void handler(req, res) : res.writeHead(404).end())
  try {
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject)
      server.listen(0, '127.0.0.1', resolve)
    })
    const address = server.address()
    if (!address || typeof address === 'string') throw new Error('Missing test server port')
    ctx.provide('webServer' as never, {
      register(route: { handler: typeof handler }) {
        handler = route.handler
        return () => { handler = undefined }
      },
    } as never)
    ctx.provide('connection' as never, {
      fetch: { register: () => async () => {} },
      admit: (req: IncomingMessage) => req.headers.cookie === 'owner'
        ? { peer: { principal: { kind: 'owner' }, signal: new AbortController().signal } }
        : { rejection: 401 },
    } as never)
    const before = (beforeBridge ? await beforeBridge(host) : undefined) as T
    const fiber = ctx.plugin(bridge)
    try {
      await fiber.await()
      await test(host, `http://127.0.0.1:${address.port}/werden/api/`, before)
    } finally { await fiber.dispose() }
    expect(handler).toBeUndefined()
  } finally {
    server.closeAllConnections()
    await new Promise<void>(resolve => server.close(() => resolve()))
    await host.dispose()
  }
}

const contributor = (host: BackendHarness) => host.ctx.werdenAgents.listContextContributors().find(c => c.id === 'continuity')!
const headers = { cookie: 'owner', 'content-type': 'application/json' }
const next = 'Repeat with independent seeds'
const title = 'Drift checkpoint'
const rationale = 'private-review-reason'

it('resumes owner-approved frozen evidence in a fresh supervisor after a full restart', async () => {
  const root = mkdtempSync(join(tmpdir(), 'continuity-bundle-'))
  try {
    await withBridge(root, async (host, api, { first, frozenIdea, frozenExperiment }) => {
      const ws = host.ctx.werdenWorkspace
      const sources = ws.continuityReview.sources(topicId, 16)
      const refs = sources.flatMap(source => source.refs)
      expect(refs).toEqual(expect.arrayContaining([
        { kind: 'question', questionId: 'q1', version: 1 },
        expect.objectContaining({ objectId: frozenIdea.id, version: frozenIdea.currentVersion, candidateId: 'I0' }),
        expect.objectContaining({ objectId: frozenExperiment.id, version: frozenExperiment.currentVersion, runId: 'RUN-01', resultId: 'RES-01' }),
        expect.objectContaining({ objectId: frozenExperiment.id, version: frozenExperiment.currentVersion, runId: 'RUN-01', claimId: 'CLM-01' }),
      ]))
      const proposal = contributor(host).tools(first).find(t => t.name === 'werden_continuity_propose')!
      const pending = await proposal.execute({ opId: 'propose-1', kind: 'milestone', title, next, rationale,
        before: 'Baseline', after: 'Three seeds', sourceSeqs: sources.map(s => s.seq), refs } as never,
        { agent: { id: first.sessionId }, signal: new AbortController().signal } as never) as { revision: number; confirmationId: string }
      expect(pending).toMatchObject({ status: 'pending_confirmation' })
      expect(await contributor(host).render(first)).not.toContain(next)
      const path = `${api}topics/${topicId}/continuity/confirmations/${pending.confirmationId}/resolve`
      const body = JSON.stringify({ opId: 'approve-1', expectedRevision: pending.revision, decision: 'approve' })
      expect((await fetch(path, { method: 'POST', body })).status).toBe(401)
      expect(ws.continuityReview.list(topicId)[0]?.status).toBe('pending_confirmation')
      for (let attempt = 0; attempt < 2; attempt++) {
        const response = await fetch(path, { method: 'POST', headers, body })
        expect(await response.json()).toMatchObject({ status: 'confirmed', confirmedBy: 'owner' })
      }
      const log = await (await fetch(`${api}events?after=0`, { headers })).json() as { events: { type: string }[] }
      expect(log.events.filter(e => e.type === 'continuity-review')).toHaveLength(2)
      expect(JSON.stringify(log.events)).not.toContain(rationale)
      ws.archiveBinding(first.sessionId, ws.getBinding(first.sessionId)!.revision!)
    }, async host => {
      const ws = host.ctx.werdenWorkspace
      ws.upsertTopic({ id: topicId, slug: topicId, title: 'Drift study', phase: 'experimenting', updatedAt: 1 })
      const first = host.activatePreset(supervisor, topicId)
      ws.questionCanvas.upsertQuestion({ id: 'q1', topicId, code: 'Q1', title: 'Can drift decrease?',
        focusTier: 'active', what: 'Measure drift', why: 'Stability', how: 'Repeat', progress: 'Baseline' })
      const frozen = await freezeEvidence(host)
      return { first, ...frozen }
    })
    await withBridge(root, async host => {
      const ws = host.ctx.werdenWorkspace
      const second = { sessionId: 'second', topicId, presetId: supervisor }
      ws.bindSession({ ...second, title: 'Resume', state: 'active' })
      ws.activateBinding(second.sessionId)
      const other = host.activatePreset(supervisor, 'other')
      await vi.waitFor(() => expect(ws.continuity.read(topicId).checkpoint?.lastSeq).toBe(ws.latestEventSeq()), { timeout: 5000 })
      const context = contributor(host)
      const brief = await context.render(second)
      expect(brief).toContain(title)
      expect(brief).toContain(next)
      expect(ws.continuityReview.list(topicId)).toHaveLength(1)
      expect(await context.render(other)).not.toContain(title)
      expect(context.isEnabled({ ...second, sessionId: 'ordinary' })).toBe(false)
    })
  } finally { rmSync(root, { recursive: true, force: true }) }
}, 30000)
