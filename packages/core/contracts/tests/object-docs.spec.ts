import { describe, expect, it } from 'vitest'
import {
  OBJECT_KIND_META, WERDEN_OBJECT_KINDS, canDispatchHypothesis, criteriaBlocker, deriveBodyFromDoc,
  isManuscriptSourceRange, isStructuredObjectKind, projectObjectDocument, validateObjectDocument,
  type HypothesisContract, type ObjectDocumentMap,
} from '../src/index.ts'

const hash = 'a'.repeat(64)
const na = { status: 'na', note: 'Not yet assessed' } as const
const docs = {
  idea: { schemaVersion: 1, context: { goal: 'Test the mechanism', stage: 'diverging' }, candidates: [], selected: [], scorecards: [], iterations: [] },
  survey: { schemaVersion: 1, brief: { mode: 'whale', domain: 'Astronomy', researchQuestions: [] }, cognition: {
    taxonomy: { axes: [], branches: [], milestones: [], emptyCells: [], straddlers: [] }, comparison: { fields: [], rows: [] },
    insights: { consensus: [], opportunities: [], contradictions: [] } }, papers: [{ paperId: 'p1', role: 'seminal', readDepth: 'abstract_only', takeaway: 'A conjecture' }] },
  experiment: { schemaVersion: 1, protocol: { kind: 'exploratory', objective: 'Characterize drift', variables: { independent: [], dependent: [], controlled: [] }, baselines: [],
    successAndKillCriteria: { primaryMetric: 'drift', expectedDirection: 'lower', killThreshold: 'No reduction' }, lock: { locked: false, postLockAmendments: [] } },
    runs: [], repoRefs: [], resultTables: [], evidenceChain: { claims: [], finalVerdict: { status: 'pending', summary: '' },
      evalIntegrityAudit: { auditorAgentId: 'werden-audit-referee', overallStatus: 'pending', checks: { dataLeakage: na, metricSemantics: na, alignmentAndEdgeCases: na, formulaVsCode: na, conversionPenaltyChecks: [] } } } },
  dataset: { schemaVersion: 1, datasheet: { originKind: 'synthetic', description: 'Clock samples', collectionProtocolSummary: 'Measured intervals',
    releasePolicy: 'private_restricted', containsHumanOrPrivateData: false }, storage: { mode: 'bundled_assets', manifestSha256: hash },
    cohortCounts: [{ unitName: 'clocks', count: 3, computedByScriptPath: 'scripts/count.py' }], columns: [], exclusionLog: [], qualityAudit: { duplicateCount: 0, warnings: [] } },
  figure: { schemaVersion: 1, renderMode: 'quantitative_py', dataBindingMode: 'live_bound', declaredSizeMm: { width: 80, height: 60 }, brief: { singleClaim: 'Clock drift scales with time',
    rhetoricalRole: 'trend', lane: 'fast_direct', linkedClaimIds: [], referenceMaterialIds: [] }, dataBindings: [{ bindingId: 'b1', sourceKind: 'experiment_result_table', sourceObjectId: 'exp1', resultTableId: 'RES-01', boundInputHash: hash }],
    styling: { journalPresetId: 'single', paletteId: 'mono', templateIds: [], dualEncodingVerified: false }, qualityAudit: {}, captionDraft: { firstSentenceFinding: '', detailsAndStats: '' } },
  manuscript: { schemaVersion: 1, stage: 'drafting', venueSelection: { docType: 'tech_paper', outputLanguage: 'en', sourceFormat: 'latex', candidates: [], backupVenueNames: [] },
    story: { paperLevel: { tensionAndInsight: 'Drift is predictable', twoSentenceForOutsider: '' }, skeleton: { background: '', limitations: [], keyIdeaOrGoal: '', challenges: [],
      methodModules: [], contributions: [], consistencyChecks: { limitationsToKeyIdea: 'fail', keyIdeaToChallenges: 'fail', challengesToModules: 'fail', modulesToContributions: 'fail', introFirstSentenceCausalChain: 'fail' } }, antiPatternFlags: [] },
    figureTableStoryboard: [], libraryExemplars: [], evidenceMap: [], reverseOutline: [], meaningRiskDiffs: [], rebuttalRounds: [] },
} as const satisfies ObjectDocumentMap

describe('structured research documents v1', () => {
  it('allows a reason-only calibration exemption without weakening required probe validation', () => {
    const validate = (calibration: unknown) => validateObjectDocument('experiment', {
      ...docs.experiment, protocol: { ...docs.experiment.protocol, calibration },
    }).protocol.calibration
    const exempt = { required: false, notApplicableReason: 'External import' }
    expect(validate(exempt)).toEqual(exempt)
    expect(() => validate({ required: false })).toThrow('notApplicableReason')
    expect(() => validate({ ...exempt, notApplicableReason: '  ' })).toThrow('notApplicableReason')
    expect(() => validate({ ...exempt, attempted: -1 })).toThrow('attempted')
    expect(() => validate({ ...exempt, required: true })).toThrow('baseline')
  })
  it.each(Object.entries(docs))('%s validates deeply and projects without modifying the input', (kind, input) => {
    if (!isStructuredObjectKind(kind)) throw Error(`unexpected kind ${kind}`)
    const original = structuredClone(input)
    expect(validateObjectDocument(kind, input)).toEqual(original)
    const projected = projectObjectDocument(kind, input)
    expect(projected).toEqual({ kind, document: original, summary: deriveBodyFromDoc(kind, input) })
    expect(projected.document).not.toBe(input)
    expect(projected.summary).not.toHaveProperty('schemaVersion')
    expect(input).toEqual(original)
    for (const invalid of [[], null, { ...input, schemaVersion: 2 }, { ...input, unexpectedField: true }]) {
      expect(() => projectObjectDocument(kind, invalid)).toThrowError(expect.objectContaining({ code: 'INVALID_OBJECT_DOCUMENT' }))
      expect(() => deriveBodyFromDoc(kind, invalid)).toThrowError(expect.objectContaining({ code: 'INVALID_OBJECT_DOCUMENT' }))
    }
  })
  it('excludes deferred kinds and inherited property names', () => {
    for (const k of ['patent', 'deck', '__proto__', 'constructor', null]) expect(isStructuredObjectKind(k)).toBe(false)
  })
  it('never presents a missing citation audit or an abstract-only paper as verified', () => {
    expect(deriveBodyFromDoc('survey', docs.survey)).toMatchObject({ headline: 'Astronomy', fulltextCount: 0, paperCount: 1, unverifiedCiteCount: null })
    expect(() => validateObjectDocument('survey', { ...docs.survey, brief: { ...docs.survey.brief, mode: 'fishing' } })).toThrow('researchQuestions')
  })
  it('links explicit stances and conditions only to questions, papers and insights present in the same survey', () => {
    const source = { anchorId: 'a', paperId: 'p1', parseId: 'r1' }
    const row = { questionId: 'q', conditions: ['below freezing'], support: [source], oppose: [], contradictionIds: [], opportunityIds: [] }
    const linked = { ...docs.survey, brief: { ...docs.survey.brief, mode: 'fishing', researchQuestions: [{ id: 'q', question: 'why?' }] }, questionEvidence: [row] }
    expect(projectObjectDocument('survey', linked).document).toEqual(linked)
    for (const questionEvidence of [[row, row], [{ ...row, questionId: 'other' }], [{ ...row, conditions: [' '] }],
      [{ ...row, opportunityIds: ['absent'] }], [{ ...row, contradictionIds: ['absent'] }], [{ ...row, oppose: [source] }],
      [{ ...row, support: [{ ...source, parseId: '' }] }], [{ ...row, support: [{ ...source, paperId: 'other' }] }]]) {
      expect(() => validateObjectDocument('survey', { ...linked, questionEvidence })).toThrow('questionEvidence')
    }
  })
  it('summarizes the idea funnel and rejects malformed nested candidates', () => {
    const candidate = { id: 'c', title: 'Contender', lens: 'cross_pollination', originMode: 'problem_first', ifThenDraft: 'If A then B', summary: '', status: 'wildcard' }
    expect(deriveBodyFromDoc('idea', { ...docs.idea, candidates: [candidate] })).toMatchObject({ headline: 'Contender', candidateCount: 1, shortlistedCount: 1, verdictState: 'pending' })
    const iteration = { candidateId: 'c', round: 2, steelMan: 'strongest case', attacks: [] }
    const ideas = { ...docs.idea, candidates: [candidate, { ...candidate, id: 'd' }] }
    expect(deriveBodyFromDoc('idea', { ...ideas, iterations: [iteration, { ...iteration, candidateId: 'd' }] })).toMatchObject({ iterationRounds: 1 })
    expect(() => validateObjectDocument('idea', { ...ideas, iterations: [iteration, iteration] })).toThrow('idea.iterations')
    expect(() => validateObjectDocument('idea', { ...ideas, iterations: [{ ...iteration, candidateId: 'unknown' }] })).toThrow('idea.iterations')
    expect(() => validateObjectDocument('idea', { ...docs.idea, candidates: [{ ...candidate, lens: 'unknown' }] })).toThrow('idea.candidates[0].lens')
    expect(validateObjectDocument('idea', { ...docs.idea, context: { ...docs.idea.context, mode: 'refine' } }).context.mode).toBe('refine')
    expect(() => validateObjectDocument('idea', { ...docs.idea, context: { ...docs.idea.context, mode: 'unknown' } })).toThrow('idea.context.mode')
  })
  it('gates experiment dispatch on criteria that are complete and researcher-confirmed', () => {
    const contract = (extra: Partial<HypothesisContract> = {}): HypothesisContract => ({
      subkind: 'empirical',
      mainHypothesis: { statement: 's', scopeConditions: 'c', mechanism: 'm', predictedOutcome: 'p' },
      rivals: [],
      killCriterion: 'k',
      minimumDiscriminatingTest: 't',
      ...extra,
    })
    const selected = (hypothesisContract: HypothesisContract) => ({
      candidateId: 'c1', title: 'Chosen', contributionType: 'novel_method',
      twoSentenceStory: { problemAndConsequence: 'a', methodAndWhyItWorks: 'b' },
      l1ResearcherSignoff: { whoHurts: 'w', whoseDecisionChanges: 'd', stillCareIn3Years: true, confirmedByUser: true },
      hypothesisContract, outcomeState: 'ready_to_test',
    })
    const candidate = { id: 'c1', title: 'Chosen', lens: 'cross_pollination', originMode: 'problem_first', ifThenDraft: 'If A then B', summary: '', status: 'selected' } as const
    const withCandidate = { ...docs.idea, candidates: [candidate] }
    const criteria = { dataset: '长文本检索基准', metric: '召回率', method: '等预算对照' }

    expect(criteriaBlocker(undefined)).toBe('missing-criteria')
    expect(criteriaBlocker(contract())).toBe('missing-criteria')
    expect(criteriaBlocker(contract({ verificationCriteria: { dataset: ' ', metric: '', method: 'm' } }))).toBe('incomplete-criteria')
    // An agent may draft the criteria; only the researcher confirms them.
    expect(criteriaBlocker(contract({ verificationCriteria: criteria }))).toBe('unconfirmed-criteria')
    expect(criteriaBlocker(contract({ verificationCriteria: criteria, criteriaConfirmed: false }))).toBe('unconfirmed-criteria')
    expect(criteriaBlocker(contract({ verificationCriteria: criteria, criteriaConfirmed: true }))).toBeNull()
    expect(canDispatchHypothesis(contract({ verificationCriteria: criteria, criteriaConfirmed: true }))).toBe(true)
    expect(canDispatchHypothesis(contract({ verificationCriteria: criteria }))).toBe(false)

    // The projection carries the blocker so the canvas and dispatch tools read one rule.
    expect(deriveBodyFromDoc('idea', { ...withCandidate, selected: [selected(contract())] }).criteriaBlocker).toBe('missing-criteria')
    expect(deriveBodyFromDoc('idea', { ...withCandidate, selected: [selected(contract({ verificationCriteria: criteria }))] }).criteriaBlocker).toBe('unconfirmed-criteria')
    expect(deriveBodyFromDoc('idea', { ...withCandidate, selected: [selected(contract({ verificationCriteria: criteria, criteriaConfirmed: true }))] }).criteriaBlocker).toBeNull()
    // No selected hypothesis yet: nothing to dispatch, and nothing to warn about either.
    expect(deriveBodyFromDoc('idea', docs.idea).criteriaBlocker).toBeNull()

    // The fields are optional, so existing documents keep validating.
    expect(validateObjectDocument('idea', docs.idea)).toEqual(docs.idea)
    expect(() => validateObjectDocument('idea', { ...withCandidate, selected: [selected(contract({ verificationCriteria: { dataset: 1, metric: 'm', method: 'x' } } as never))] })).toThrow('verificationCriteria.dataset')
  })
  it('keeps evidence counters grounded and refuses an untraceable lock', () => {
    expect(deriveBodyFromDoc('experiment', docs.experiment)).toMatchObject({ totalRuns: 0, isProtocolLocked: false, claimSummary: { total: 0, verified: 0, maxEvidenceLevel: 0 } })
    expect(() => validateObjectDocument('experiment', { ...docs.experiment, protocol: { ...docs.experiment.protocol, lock: { locked: true, postLockAmendments: [] } } })).toThrow('experiment.protocol.lock')
  })
  it('reports overlap separately from unchecked datasets', () => {
    expect(deriveBodyFromDoc('dataset', docs.dataset)).toMatchObject({ primaryCountLabel: '3 clocks', leakageCheckStatus: 'pending' })
    const split = { strategy: 'grouped', groupKey: 'clock', splits: [], crossSplitOverlapCount: 1, preparedByScriptPath: 'scripts/split.py' }
    expect(deriveBodyFromDoc('dataset', { ...docs.dataset, splitManifest: split }).leakageCheckStatus).toBe('fail')
    expect(() => validateObjectDocument('dataset', { ...docs.dataset, splitManifest: { ...split, crossSplitOverlapCount: -1 } })).toThrow('crossSplitOverlapCount')
    expect(() => validateObjectDocument('dataset', { ...docs.dataset, storage: { ...docs.dataset.storage, manifestSha256: 'not a digest' } })).toThrow('manifestSha256')
  })
  it('does not promote a legacy zero count to a scan or derive row units from cohort totals', () => {
    const split = { strategy: 'random', splits: [{ name: 'train', count: 2, ratio: 0.5 }, { name: 'test', count: 2, ratio: 0.5 }], crossSplitOverlapCount: 0, preparedByScriptPath: 'draft/split.py' }
    const data = { ...docs.dataset, datasheet: { ...docs.dataset.datasheet, rowUnit: 'reading', hasHeader: false }, columns: [
      { name: 't', dtype: 'float', description: 'elapsed time', unit: 's', missingRate: 0, rangeOrSummary: '0–10' },
    ], splitManifest: split }
    expect(projectObjectDocument('dataset', data)).toMatchObject({ document: data, summary: { primaryCountLabel: '3 clocks', leakageCheckStatus: 'pending' } })
    const scan = { indexPath: 'draft/index.json', indexSha256: hash, scannedAt: '2026-01-01T00:00:00.000Z', overlapCount: 0, rowCount: 4 }
    expect(deriveBodyFromDoc('dataset', { ...data, splitManifest: { ...split, scan } }).leakageCheckStatus).toBe('pass')
    for (const malformed of [{ indexPath: 'draft/../outside' }, { indexSha256: '?' }, { scannedAt: 'soon' }, { overlapCount: 1 }, { rowCount: 3 }]) {
      expect(() => validateObjectDocument('dataset', { ...data, splitManifest: { ...split, scan: { ...scan, ...malformed } } })).toThrow('scan')
    }
  })
  it('requires a real source pointer for live figure bindings', () => {
    expect(deriveBodyFromDoc('figure', docs.figure)).toMatchObject({ preflightStatus: 'pending', declaredSizeMm: { width: 80, height: 60 } })
    expect(deriveBodyFromDoc('figure', { ...docs.figure, renderMode: 'ai_raster_to_svg', dataBindingMode: 'placeholder_skeleton', dataBindings: [] })).toMatchObject({ renderMode: 'ai_raster_to_svg', dataBindingMode: 'placeholder_skeleton' })
    expect(() => validateObjectDocument('figure', { ...docs.figure, dataBindings: [] })).toThrow('figure.dataBindings')
    expect(() => validateObjectDocument('figure', { ...docs.figure, declaredSizeMm: { width: NaN, height: 10 } })).toThrow('width')
  })
  it('accepts legacy manuscript diffs but requires complete, unique source ranges on new proposals', () => {
    const diff = { diffId: 'D', section: 'main', before: 'a🧠', after: 'b', reason: 'wording', riskNote: 'meaning', decision: 'pending' }
    const bound = { ...diff, sourceStart: 2, sourceEnd: 5, sourceSha256: hash }
    for (const row of [diff, bound]) expect(validateObjectDocument('manuscript', { ...docs.manuscript, meaningRiskDiffs: [row] }).meaningRiskDiffs).toEqual([row])
    for (const rows of [[bound, bound], [{ ...diff, sourceSha256: hash }], [{ ...bound, sourceEnd: 4 }]]) {
      expect(() => validateObjectDocument('manuscript', { ...docs.manuscript, meaningRiskDiffs: rows })).toThrow('meaningRiskDiffs')
    }
  })
  it('permits literal single-line prose selections but not split surrogates, formulas, links or code', () => {
    const valid = '正文🧠 abc'
    expect(isManuscriptSourceRange(valid, 0, valid.length)).toBe(true)
    expect(isManuscriptSourceRange(valid, 0, 3)).toBe(false)
    expect(isManuscriptSourceRange(valid, -1, 3)).toBe(false)
    expect(isManuscriptSourceRange('a\n\nb', 0, 4)).toBe(false)
    for (const text of ['`abc`', '```md\nabc\n```', '[abc](url)', '\\begin{align}\nabc\n\\end{align}', '$abc$', '$$\nabc\n$$', '\\(abc\\)']) {
      const start = text.indexOf('abc')
      expect(isManuscriptSourceRange(text, start, start + 3)).toBe(false)
    }
  })
  it('does not mark a manuscript ready until audited with no unresolved critical findings', () => {
    const audit = { auditedAt: '2026-01-01', auditorAgentId: 'werden-audit-referee', venueFitVerdict: 'strong_fit', venueFitNote: '',
      paperCheck7: { numbers: 'pass', terminology: 'pass', codeVsPaper: 'pass', formulasVsCode: 'pass', citations: 'pass', evalIntegrityInherited: 'pass', submissionAndAnonymity: 'pass' } }
    const finding = { id: 'F1', source: 'paper_check_7', severity: 'CRITICAL', location: 'table 1', quotedText: '', issue: 'count mismatch', suggestedFix: 'Recount' }
    expect(deriveBodyFromDoc('manuscript', docs.manuscript).auditSummary.readyToSubmit).toBe(false)
    const ready = { ...docs.manuscript, preSubmissionAudit: { ...audit, findings: [] }, storyApprovedAt: '2026-01-01',
      sectionPlans: [{ sectionId: 'intro', title: 'Intro', argumentGoal: 'Goal', paragraphs: [{ paragraphId: 'p1', topicClaim: 'Claim' }] }] }
    expect(deriveBodyFromDoc('manuscript', ready).auditSummary.readyToSubmit).toBe(true)
    for (const patch of [
      { preSubmissionAudit: { ...ready.preSubmissionAudit, auditorAgentId: 'werden-manuscript' } },
      { meaningRiskDiffs: [{ diffId: 'd', before: 'a', after: 'b', reason: '', riskNote: '', section: 'intro', decision: 'pending' }] },
      { managedAssetsManifest: [{ objectId: 't1', kind: 'table', targetRelPath: 'draft/tables/t.tex', syncedAt: 'now', stale: true }] },
      { figureTableStoryboard: [{ slotId: 'f1', kind: 'figure', targetSection: 'intro', rhetoricalMessage: '', boundClaimIds: [], status: 'stale_after_rerun' }] },
      ...['weak_evidence', 'missing', 'stale', 'overclaim', 'supported'].map(status => ({ evidenceMap: [
        { entryId: 'e', claimSentence: 'Claim', section: 'intro', status, witnesses: [{ kind: 'figure', refId: 'f', staleWarning: status === 'supported' }] },
      ] })),
    ]) expect(deriveBodyFromDoc('manuscript', { ...ready, ...patch }).auditSummary.readyToSubmit).toBe(false)
    expect(() => validateObjectDocument('manuscript', { ...ready, sectionPlans: [...ready.sectionPlans, ...ready.sectionPlans] })).toThrow()
    expect(deriveBodyFromDoc('manuscript', { ...docs.manuscript, preSubmissionAudit: { ...audit, findings: [] }, auditOutdated: true }).auditSummary.readyToSubmit).toBe(false)
    for (const resolved of [false, true]) {
      const body = deriveBodyFromDoc('manuscript', { ...docs.manuscript, preSubmissionAudit: { ...audit, findings: [{ ...finding, resolved }] } })
      expect(body.auditSummary).toMatchObject({ critical: resolved ? 0 : 1, readyToSubmit: resolved })
    }
  })
  it('provides non-empty OBJECT_KIND_META labels for every canonical object kind', () => {
    for (const kind of WERDEN_OBJECT_KINDS) {
      expect(OBJECT_KIND_META[kind].shortLabel.trim().length).toBeGreaterThan(0)
      expect(OBJECT_KIND_META[kind].fullLabel.trim().length).toBeGreaterThan(0)
    }
  })
  it('validates survey taxonomy cells and emptyCells against axes, papers, and collisions with actionable errors', () => {
    const valid = validateObjectDocument('survey', {
      ...docs.survey,
      cognition: {
        ...docs.survey.cognition,
        taxonomy: {
          ...docs.survey.cognition.taxonomy,
          axes: [{ name: '轴', values: ['A', 'B'] }],
          emptyCells: [{ id: 'E1', coords: { 轴: 'B' }, note: '缺口' }],
          cells: [{ coords: { 轴: 'A' }, paperIds: ['p1'] }],
        },
      },
    })
    expect(valid.cognition.taxonomy.cells).toHaveLength(1)
    // Collision between cells and emptyCells includes colliding coord JSON.
    expect(() => validateObjectDocument('survey', {
      ...docs.survey,
      cognition: {
        ...docs.survey.cognition,
        taxonomy: {
          ...docs.survey.cognition.taxonomy,
          axes: [{ name: '轴', values: ['A', 'B'] }],
          emptyCells: [{ id: 'E1', coords: { 轴: 'B' }, note: '缺口' }],
          cells: [{ coords: { 轴: 'B' }, paperIds: ['p1'] }],
        },
      },
    })).toThrow(/emptyCells.*"轴":"B"|"轴":"B".*emptyCells/)
    // Mismatched keys in cells[].coords report expected axis names vs received keys.
    expect(() => validateObjectDocument('survey', {
      ...docs.survey,
      cognition: {
        ...docs.survey.cognition,
        taxonomy: {
          ...docs.survey.cognition.taxonomy,
          axes: [{ name: '轴A', values: ['1'] }, { name: '轴B', values: ['2'] }],
          emptyCells: [],
          cells: [{ coords: { wrongAxis: '1' }, paperIds: ['p1'] }],
        },
      },
    })).toThrow(/expected axis keys \["轴A","轴B"\], received \["wrongAxis"\]/)
    // Mismatched keys in emptyCells[].coords are validated even when cells is absent.
    expect(() => validateObjectDocument('survey', {
      ...docs.survey,
      cognition: {
        ...docs.survey.cognition,
        taxonomy: {
          ...docs.survey.cognition.taxonomy,
          axes: [{ name: '轴A', values: ['1'] }],
          emptyCells: [{ id: 'E1', coords: { badKey: '1' }, note: '缺口' }],
        },
      },
    })).toThrow(/emptyCells\[0\]\.coords: expected axis keys \["轴A"\], received \["badKey"\]/)
  })
  it('exposes structured tool schemas with dict descriptions/examples, aggregates multiple codec errors with allowed keys, and normalizes numeric lifecycleMonths', async () => {
    const { objectDocumentToolSchema } = await import('../src/object-docs.ts')
    const { dict, text } = await import('../src/object-docs/schema.ts')
    expect(dict(text).schema).toEqual({
      type: 'object',
      additionalProperties: true,
      description: 'Record<string, string>',
    })
    const surveySchema = objectDocumentToolSchema('survey')
    expect('type' in surveySchema && surveySchema.type === 'object' && surveySchema.properties?.brief).toBeTruthy()
    const cognitionProps = surveySchema.type === 'object' ? surveySchema.properties?.cognition : undefined
    const taxonomyProps = cognitionProps && 'type' in cognitionProps && cognitionProps.type === 'object' ? cognitionProps.properties?.taxonomy : undefined
    const comparisonProps = cognitionProps && 'type' in cognitionProps && cognitionProps.type === 'object' ? cognitionProps.properties?.comparison : undefined
    const emptyCoords = taxonomyProps && 'type' in taxonomyProps && taxonomyProps.type === 'object' && taxonomyProps.properties?.emptyCells && 'items' in taxonomyProps.properties.emptyCells && 'properties' in taxonomyProps.properties.emptyCells.items
      ? taxonomyProps.properties.emptyCells.items.properties?.coords
      : undefined
    const cellCoords = taxonomyProps && 'type' in taxonomyProps && taxonomyProps.type === 'object' && taxonomyProps.properties?.cells && 'items' in taxonomyProps.properties.cells && 'properties' in taxonomyProps.properties.cells.items
      ? taxonomyProps.properties.cells.items.properties?.coords
      : undefined
    const rowValues = comparisonProps && 'type' in comparisonProps && comparisonProps.type === 'object' && comparisonProps.properties?.rows && 'items' in comparisonProps.properties.rows && 'properties' in comparisonProps.properties.rows.items
      ? comparisonProps.properties.rows.items.properties?.values
      : undefined
    for (const node of [emptyCoords, cellCoords, rowValues]) {
      expect(node).toMatchObject({ type: 'object', additionalProperties: true, description: expect.any(String), examples: expect.any(Array) })
    }
    expect(() => validateObjectDocument('survey', { schemaVersion: 1, bogusKey: true })).toThrow(/expected required field.*expected known field \(allowed:/)
    const candidate = { id: 'c1', title: 'Idea', lens: 'cross_pollination', originMode: 'problem_first', ifThenDraft: 'If A then B', summary: 's', status: 'raw' }
    const dim = { score: 4, reason: 'good' }
    const scorecard = {
      id: 'sc1', candidateId: 'c1', round: 1, reviewerAgentId: 'werden-ideation-referee',
      l0QuestionGate: { canWriteIfThen: true, falsifiableByData: true, verdict: 'pass', note: 'ok' },
      finer: { feasible: dim, interesting: dim, novel: dim, ethical: dim, relevant: dim, average: 4, minScore: 4, isWildcard: false },
      l2Novelty: { kind: 'mechanism_shift', closestPriorWorks: [{ title: 'Prior', differingAxis: 'mechanism', diffNote: 'diff' }], retrievalVerified: true },
      l1ImportancePrompts: { whoHurtsHint: 'users', decisionChangedHint: 'routing' },
      feasibility: { lifecycleMonths: 8, computeRisk: 'green', dataRisk: 'green', engineeringRisk: 'yellow', timelineRisk: 'green' },
      recommendation: 'shortlist',
    }
    const validated = validateObjectDocument('idea', { ...docs.idea, candidates: [candidate], scorecards: [scorecard] })
    expect(validated.scorecards[0]?.feasibility.lifecycleMonths).toBe('8')
  })
})
