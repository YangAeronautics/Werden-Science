import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createBackendHarness, type BackendHarness } from './backend-harness.ts'
import type { SurveyDocument } from '@werden-science/dsh-contracts'

const topicId = 'topic-research-flow'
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

function manuscriptDocument(experimentId: string) {
  return {
    schemaVersion: 1,
    stage: 'rebuttal',
    venueSelection: { docType: 'tech_paper', outputLanguage: 'en', sourceFormat: 'markdown', candidates: [], backupVenueNames: [] },
    story: {
      paperLevel: { tensionAndInsight: 'Reliable evidence is needed to choose a stable intervention.', twoSentenceForOutsider: 'We test a candidate intervention against measured drift.' },
      skeleton: {
        background: 'Drift limits reliable operation.', limitations: ['Existing evidence is incomplete.'], keyIdeaOrGoal: 'Measure the intervention under controlled conditions.',
        challenges: [], methodModules: [],
        contributions: [{ falsifiableStatement: 'The intervention reduces measured drift.', targetSection: 'results', boundClaimIds: [`${experimentId}#claim/CLM-01`] }],
        consistencyChecks: { limitationsToKeyIdea: 'pass', keyIdeaToChallenges: 'pass', challengesToModules: 'pass', modulesToContributions: 'pass', introFirstSentenceCausalChain: 'pass' },
      },
      antiPatternFlags: [],
    },
    figureTableStoryboard: [{ slotId: 'fig-1', kind: 'figure', targetSection: 'results', rhetoricalMessage: 'The intervention reduces measured drift.', boundClaimIds: [`${experimentId}#claim/CLM-01`], referenceMaterialIds: [], status: 'planned' }],
    libraryExemplars: [],
    evidenceMap: [{ entryId: 'ev-1', section: 'results', claimSentence: 'The intervention reduces measured drift.', witnesses: [{ kind: 'experiment_claim', refId: `${experimentId}#claim/CLM-01`, experimentMaxLevel: 2 }], status: 'supported' }],
    reverseOutline: [],
    meaningRiskDiffs: [],
    rebuttalRounds: [{ roundId: 'R1', venueName: 'Journal of Reproducible Science', reviewers: [{ reviewerId: 'R1', concerns: [{ id: 'R1.W2', concernType: 'evidence_gap', summary: 'Add a robustness experiment.', strategyGuidance: 'Repeat the measurement with an independent seed.', needsNewExperiment: true, responseStatus: 'planned' }] }] }],
  }
}

function surveyDocument(paperId: string, anchorId: string): SurveyDocument {
  return {
    schemaVersion: 1,
    brief: { mode: 'whale', domain: 'reproducible measurement of system drift', researchQuestions: [{ id: 'q1', question: 'Which intervention most reliably reduces drift?' }] },
    cognition: {
      taxonomy: { axes: [{ name: 'measurement', values: ['single-run', 'replicated'] }], branches: [{ id: 'b1', name: 'controlled trials', definition: 'Trials that vary one intervention', mechanismSummary: 'Compare measured drift', limitations: 'May miss seed sensitivity', paperIds: [paperId] }], milestones: [], emptyCells: [], straddlers: [] },
      comparison: { fields: [{ key: 'drift', label: 'Drift', description: 'Measured drift value' }], rows: [{ targetId: 'b1', targetKind: 'branch', label: 'controlled trials', values: { drift: { text: '0.12', status: 'reported', anchorId } } }] },
      insights: { consensus: [{ id: 'c1', claim: 'Replication is needed to estimate drift reliably.', paperIds: [paperId], anchorIds: [anchorId], strength: 'moderate' }], contradictions: [], opportunities: [] },
    },
    papers: [{ paperId, role: 'seminal', readDepth: 'fulltext', branchId: 'b1', takeaway: 'Reports replicated measurements and their variability.' }],
  } as SurveyDocument
}

describe('science backend: full research flow in one real host', () => {
  let harness: BackendHarness

  beforeEach(async () => {
    harness = await createBackendHarness()
    harness.activatePreset('werden-literature', topicId)
    harness.activatePreset('werden-ideation', topicId)
    harness.activatePreset('werden-ideation-referee', topicId)
    harness.activatePreset('werden-experiment', topicId)
    harness.activatePreset('werden-audit-referee', topicId)
    harness.activatePreset('werden-manuscript', topicId)
  })

  afterEach(async () => {
    await harness?.dispose()
  })

  const call = <T>(preset: string, name: string, input: unknown) => harness.callTool(preset, name, input, { sessionId: harness.activatePreset(preset, topicId).sessionId }) as Promise<T>

  // Budget note: one host drives survey -> idea/referee -> dataset -> experiment -> figure -> audit.
  // Measured body 1.5-2.8 s standalone (2026-12-11 acceptance runs), but a loaded full suite pushed it
  // past vitest 5 s default once. Only the budget moves; every assertion below is unchanged.
  it('persists survey → idea/referee → dataset → experiment → figure → stale propagation → audit/rebuttal', async () => {
    const ws = harness.ctx.werdenWorkspace

    // Survey: actual literature tools persist both the typed card and citation-audited report.
    const survey = await ws.createObject('survey', topicId, { title: 'Research landscape' })
    expect(ws.topicObjectSnapshot(topicId).objects, 'created survey must be active and placed on this topic').toEqual(expect.arrayContaining([expect.objectContaining({ objectId: survey.id, kind: 'survey', state: 'active' })]))
    const sentence = 'The controlled study measured drift across three independent seeds.'
    const { paperId } = ws.paperCatalog.import({ source: 'crossref', sourceId: 'research-flow-paper', title: 'Controlled Drift Study', authors: [], year: 2024, doi: null, arxiv: null, pmid: null, url: '' }, topicId)
    ws.evidence.saveParse({ paperId, parseId: 'research-flow-parse', quality: 'layout', blocks: [{ kind: 'text', text: sentence, page: 2, bbox: null }] })
    const anchorId = ws.evidence.anchors('research-flow-parse')[0]!.anchorId
    const surveyWrite = await call<{ draftRevision: number }>('werden-literature', 'werden_survey_card_upsert', {
      objectId: survey.id, document: surveyDocument(paperId, anchorId), markdown: '# Research landscape\nA controlled study reports replicated drift measurements.', expectedDraftRevision: survey.draftRevision,
    })
    const surveyReport = await call<{ currentVersion: number; draftRevision: number }>('werden-literature', 'werden_survey_report_write', {
      objectId: survey.id, markdown: `> ${sentence} [[cite:${anchorId}]]`, expectedDraftRevision: surveyWrite.draftRevision,
    })
    expect(surveyReport.currentVersion).toBe(1)
    expect(JSON.parse(await ws.objects.read(survey.id, 'survey.json', 1))).toMatchObject({ brief: { domain: 'reproducible measurement of system drift' }, citationAudit: { unverifiedCiteCount: 0 } })
    expect(await ws.objects.read(survey.id, 'report.md', 1)).toContain(`[[cite:${anchorId}]]`)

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
      l1ResearcherSignoff: { whoHurts: 'Operators', whoseDecisionChanges: 'Intervention selection', stillCareIn3Years: true, confirmedByUser: true },
      hypothesisContract: { subkind: 'empirical', mainHypothesis: { statement: 'The intervention reduces drift.', scopeConditions: 'Under the specified test conditions.', mechanism: 'The intervention stabilizes the measured process.', predictedOutcome: 'Lower drift.' }, rivals: [{ label: 'H0', kind: 'null', statement: 'The change is noise.', contrastingPrediction: 'No reproducible reduction.' }], killCriterion: 'No reduction after independent-seed replication.', minimumDiscriminatingTest: 'Compare three independent seeds against baseline.' },
      outcomeState: 'ready_to_test',
    }
    // Synthetic owner and host events only inside this disposable backend fixture. The real
    // decision journal, policy, handler, receipt and structured object writer stay active.
    const owner = harness.activatePreset('werden-ideation', topicId).sessionId
    const service = harness.ctx.werdenAgents.objectDecisions
    harness.ctx.effect(() => service.attachAuthority(async sessionId => sessionId === owner ? 'workspace-write' : null))
    const proposeWinner = (candidate: typeof winner, fixtureToolOutcome: 'allowed-once' | 'rejected') =>
      harness.callTool('werden-ideation', 'werden_idea_commit_winners', {
        objectId: idea.id, expectedDraftRevision: revised.draftRevision, winners: [candidate],
      }, { sessionId: owner, fixtureToolOutcome })
    const unsigned = { ...winner, l1ResearcherSignoff: { ...winner.l1ResearcherSignoff, confirmedByUser: false } }
    await expect(proposeWinner(winner, 'allowed-once')).rejects.toThrow('不得代替研究者确认')
    await expect(proposeWinner(unsigned, 'rejected')).rejects.toMatchObject({ code: 'DECISION_FORBIDDEN' })
    expect(service.pending(owner)).toEqual([])
    expect((await ws.objects.inspect(idea.id)).draftRevision).toBe(revised.draftRevision)
    await expect(proposeWinner(unsigned, 'allowed-once')).resolves.toMatchObject({ status: 'pending', proposedCount: 1 })
    expect(JSON.parse(await ws.objects.read(idea.id, 'idea.json'))).toMatchObject({ context: { stage: 'iterating' }, selected: [] })
    const [proposal] = service.pending(owner)
    expect(proposal?.objectId).toBe(idea.id)
    const confirmed = await service.answer(owner, proposal!.id, { decision: 'accept', expectedRevision: revised.draftRevision,
      digest: proposal!.digest }, new AbortController().signal)
    expect(confirmed).toMatchObject({ status: 'applied', objectId: idea.id, draftRevision: revised.draftRevision + 1 })
    const committed = (await ws.objects.inspect(idea.id)).body
    expect(committed.selectedCount).toBe(1)
    expect(JSON.parse(await ws.objects.read(idea.id, 'idea.json'))).toMatchObject({ context: { stage: 'committed' }, selected: [{ candidateId: 'I0', l1ResearcherSignoff: { confirmedByUser: true } }] })

    // Dataset: register a bundled asset whose bytes and manifest are checked by the real tool.
    const dataset = await ws.createObject('dataset', topicId, { title: 'Drift measurements dataset' })
    const datasetAsset = 'sample,seed,drift\na,1,0.12\nb,2,0.10\nc,3,0.11\n'
    await ws.objects.writeAsset(dataset.id, 'measurements.csv', Buffer.from(datasetAsset), dataset.draftRevision)
    let datasetRevision = (await ws.objects.inspect(dataset.id)).draftRevision
    await ws.objects.writeDraft(dataset.id, 'prepare.py', 'print("dataset prepared")\n', datasetRevision)
    datasetRevision = (await ws.objects.inspect(dataset.id)).draftRevision
    const registeredDataset = await call<{ draftRevision: number; body: Record<string, unknown> }>('werden-experiment', 'werden_dataset_register', {
      objectId: dataset.id, expectedDraftRevision: datasetRevision,
      payload: {
        schemaVersion: 1,
        datasheet: { originKind: 'self_collected', description: 'Three controlled drift measurements.', collectionProtocolSummary: 'One measurement for each independent seed.', releasePolicy: 'public_now', containsHumanOrPrivateData: false },
        storage: { mode: 'bundled_assets', bundledPaths: ['assets/measurements.csv'], manifestSha256: '0'.repeat(64) },
        cohortCounts: [], columns: [{ name: 'seed', dtype: 'integer', missingRate: 0, rangeOrSummary: '1–3' }, { name: 'drift', dtype: 'number', missingRate: 0, rangeOrSummary: '0.10–0.12' }],
        exclusionLog: [], qualityAudit: { duplicateCount: 0, physicalBoundsCheck: 'pass', warnings: [] },
      },
    })
    expect(registeredDataset.body).toMatchObject({ storageMode: 'bundled_assets', primaryCountLabel: expect.any(String) })
    expect(JSON.parse(await ws.objects.read(dataset.id, 'dataset.json'))).toMatchObject({ storage: { bundledPaths: ['assets/measurements.csv'], manifestSha256: expect.stringMatching(/^[a-f0-9]{64}$/) } })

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
    expect(claim.body).toMatchObject({ claimSummary: { total: 1, verified: 1 } })
    expect(JSON.parse(await ws.objects.read(experiment.id, 'experiment.json'))).toMatchObject({ resultTables: [{ tableId: 'RES-01' }], evidenceChain: { claims: [{ claimId: 'CLM-01', chainStatus: 'verified', l3Statement: { computedMaxLevel: 3 } }] } })

    // Manuscript sync creates the real experiment → figure → manuscript graph. Then scaffold binds the figure to RES-01.
    const manuscript = await ws.createObject('manuscript', topicId, { title: 'Intervention drift manuscript' })
    await ws.objects.writeStructuredDoc(manuscript.id, 'manuscript', manuscriptDocument(experiment.id), manuscript.draftRevision)
    const sync = await call<{ draftRevision: number; result: { figures: string[] } }>('werden-manuscript', 'werden_manuscript_sync_storyboard', { objectId: manuscript.id, expectedDraftRevision: (await ws.objects.inspect(manuscript.id)).draftRevision, slotIds: ['fig-1'] })
    const figureId = sync.result.figures[0]!
    const scaffold = await call<{ objectId: string; draftRevision: number; dataBindingMode: string; l1InputHash: string; figureDocumentWritten: boolean }>('werden-experiment', 'werden_plot_scaffold', {
      objectId: figureId, templateId: 'line.ci_band', filename: 'fig1_drift.py', journal: 'nature', palette: 'okabe_ito', sourceExperimentId: experiment.id, resultTableId: 'RES-01', singleClaim: 'The intervention reduces measured drift.',
    })
    expect(scaffold).toMatchObject({ objectId: figureId, dataBindingMode: 'live_bound', figureDocumentWritten: true, l1InputHash: expect.stringMatching(/^[a-f0-9]{64}$/) })
    const figureRevision = (await ws.objects.inspect(figureId)).draftRevision
    const preflight = { journal: 'nature', pass: true, geometry: { width_mm: 85, height_mm: 60, pass: true }, fonts: { min_pt: 8, max_pt: 12, fonttype: 42, pass: true }, lines: { pass: true }, color: { palette: 'okabe_ito', cvd_status: 'pass', pass: true }, warnings: [], errors: [] }
    await ws.objects.writeDraft(figureId, 'preflight.json', JSON.stringify(preflight), figureRevision)
    const figureAudit = await call<{ preflightStatus: string; degraded: boolean }>('werden-experiment', 'werden_figure_record_audit', { objectId: figureId, noTextOverlap: true, honestAxisRange: true, noChartjunk: true, notes: 'Verified in the deterministic E2E fixture.' })
    expect(figureAudit).toMatchObject({ preflightStatus: 'pass', degraded: false })
    const figureFreeze = await call<{ version: number; preflightPass: string }>('werden-experiment', 'werden_figure_freeze', { objectId: figureId, expectedDraftRevision: (await ws.objects.inspect(figureId)).draftRevision, note: 'E2E reproducible figure' })
    expect(figureFreeze).toMatchObject({ version: 1, preflightPass: 'pass' })
    expect((await ws.objects.computeUpstreamStale(figureId, { topicId })).length).toBe(0)

    // A rerun with changed raw bytes invalidates CLM-01 and should propagate through both downstream graph edges.
    const rerunBytes = 'seed,drift\n1,0.15\n2,0.13\n3,0.14\n'
    await ws.objects.writeAsset(experiment.id, 'raw.csv', Buffer.from(rerunBytes), (await ws.objects.inspect(experiment.id)).draftRevision)
    const rerun = await call<{ draftRevision: number }>('werden-experiment', 'werden_experiment_record_run', {
      objectId: experiment.id, expectedDraftRevision: (await ws.objects.inspect(experiment.id)).draftRevision,
      payload: { run: { runId: 'RUN-01', label: 'three-seed main run', source: 'agent_run', role: 'main', status: 'completed', executedAt: '2026-01-02T00:00:00.000Z', parameters: { seeds: 3 }, environment: { summary: 'E2E deterministic fixture, rerun' }, rawArtifacts: [{ label: 'raw measurements', pathOrDatasetId: 'assets/raw.csv' }], headlineMetrics: {} } },
    })
    expect(rerun.draftRevision).toBeGreaterThan(claim.draftRevision)
    expect(JSON.parse(await ws.objects.read(experiment.id, 'experiment.json'))).toMatchObject({ evidenceChain: { claims: [{ claimId: 'CLM-01', chainStatus: 'stale_after_rerun' }] } })
    const figureStale = await ws.objects.computeUpstreamStale(figureId, { topicId })
    const manuscriptStale = await ws.objects.computeUpstreamStale(manuscript.id, { topicId })
    expect(figureStale).toEqual(expect.arrayContaining([expect.objectContaining({ upstreamObjectId: experiment.id, reason: 'content_changed', depth: 1, path: [figureId, experiment.id] })]))
    expect(manuscriptStale).toEqual(expect.arrayContaining([expect.objectContaining({ upstreamObjectId: experiment.id, reason: 'upstream_stale', depth: 2, path: [manuscript.id, figureId, experiment.id] })]))
    const evidenceAfterRerun = await call<{ result: { warnings: { code: string; refId: string }[] } }>('werden-manuscript', 'werden_manuscript_check_evidence_map', { objectId: manuscript.id })
    expect(evidenceAfterRerun.result.warnings).toEqual(expect.arrayContaining([expect.objectContaining({ code: 'stale', refId: `${experiment.id}#claim/CLM-01` })]))

    // Independent audit-referee records the actual manuscript findings; the author then spawns the requested rebuttal experiment.
    const audit = await call<{ draftRevision: number; body: Record<string, unknown> }>('werden-audit-referee', 'werden_audit_submit_report', {
      objectId: manuscript.id, expectedDraftRevision: (await ws.objects.inspect(manuscript.id)).draftRevision,
      payload: { auditedAt: '2026-01-03T00:00:00.000Z', auditorAgentId: 'werden-audit-referee', venueFitVerdict: 'strong_fit', venueFitNote: 'The manuscript scope matches the target venue.', paperCheck7: { numbers: 'warning', terminology: 'pass', codeVsPaper: 'pass', formulasVsCode: 'pass', citations: 'pass', evalIntegrityInherited: 'warning', submissionAndAnonymity: 'pass' }, findings: [{ id: 'A-1', source: 'paper_check_7', severity: 'MAJOR', location: 'Results', quotedText: 'reduces measured drift', issue: 'Claim must reflect rerun evidence.', suggestedFix: 'Resolve after robustness experiment.', resolved: false }] },
    })
    expect(JSON.parse(await ws.objects.read(manuscript.id, 'manuscript.json'))).toMatchObject({ preSubmissionAudit: { auditorAgentId: 'werden-audit-referee', findings: [{ id: 'A-1', severity: 'MAJOR' }] } })
    const rebuttal = await call<{ result: { objectId: string; reviewerId: string; commentId: string } }>('werden-manuscript', 'werden_manuscript_rebuttal_spawn', { objectId: manuscript.id, expectedDraftRevision: audit.draftRevision, round: 0, commentId: 'R1.W2' })
    expect(rebuttal.result).toMatchObject({ reviewerId: 'R1', commentId: 'R1.W2' })
    expect(await ws.objects.inspect(rebuttal.result.objectId)).toMatchObject({ kind: 'experiment' })
    expect(JSON.parse(await ws.objects.read(manuscript.id, 'manuscript.json'))).toMatchObject({ rebuttalRounds: [{ reviewers: [{ concerns: [{ id: 'R1.W2', spawnedExperimentObjectId: rebuttal.result.objectId }] }] }] })

    // Every stage is a real tool surface and its persisted artifact remains inspectable.
    expect(harness.hasTool('werden-literature', 'werden_survey_card_upsert')).toBe(true)
    expect(harness.hasTool('werden-ideation-referee', 'werden_idea_referee_submit')).toBe(true)
    expect(harness.hasTool('werden-experiment', 'werden_dataset_register')).toBe(true)
    expect(harness.hasTool('werden-experiment', 'werden_plot_scaffold')).toBe(true)
    expect(harness.hasTool('werden-audit-referee', 'werden_audit_submit_report')).toBe(true)
    expect(harness.hasTool('werden-manuscript', 'werden_manuscript_rebuttal_spawn')).toBe(true)
  })
}, 30_000)
