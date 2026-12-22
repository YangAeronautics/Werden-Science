import { describe, expect, it } from 'vitest'
import { transformExperiment } from '../src/engines.ts'
import type { ExperimentDocument } from '@werden-science/dsh-contracts'

const hash = 'a'.repeat(64)
const na = { status: 'na' as const, note: '' }
const base = (): ExperimentDocument => ({ schemaVersion: 1, protocol: { kind: 'exploratory', objective: 'Measure drift', variables: { independent: [], dependent: ['drift'], controlled: [] }, baselines: [], successAndKillCriteria: { primaryMetric: 'drift', expectedDirection: 'lower', killThreshold: 'none' }, lock: { locked: false, postLockAmendments: [] } }, repoRefs: [], runs: [], resultTables: [], evidenceChain: { evalIntegrityAudit: { auditorAgentId: 'audit', overallStatus: 'pending', checks: { dataLeakage: na, metricSemantics: na, alignmentAndEdgeCases: na, formulaVsCode: na, conversionPenaltyChecks: [] } }, claims: [], finalVerdict: { status: 'pending', summary: '' } } })
const reader = async (files: Record<string, string>) => async (path: string) => {
  if (!(path in files)) throw new Error(`missing ${path}`)
  return Buffer.from(files[path]!)
}
const run = (id: string, sha = hash) => ({ runId: id, label: id, source: 'agent_run' as const, role: 'main' as const, status: 'completed' as const, executedAt: '2026-01-01T00:00:00Z', parameters: {}, environment: { summary: 'test' }, rawArtifacts: [{ label: 'raw', pathOrDatasetId: 'assets/raw.bin', sha256: sha }], headlineMetrics: {} })

describe('experiment deterministic engines', () => {
  it('requires an explicit first objective after pre-run sync but allows amendments to inherit it', async () => {
    const doc = base()
    doc.protocol = { ...doc.protocol, objective: '实验 exp-1' }
    const read = await reader({})
    for (const fields of [{}, { objective: '  ' }, { objective: 42 }]) {
      await expect(transformExperiment('lock_protocol', doc, { protocol: { kind: 'confirmatory', ...fields } }, read))
        .rejects.toThrow('payload.protocol.objective')
    }
    const locked = await transformExperiment('lock_protocol', doc, { protocol: { objective: 'Measure drift' } }, read)
    await expect(transformExperiment('lock_protocol', locked, {
      protocol: { kind: 'confirmatory' }, amendmentReason: 'Design finalized', diffSummary: 'Updated kind',
    }, read)).resolves.toMatchObject({ protocol: { objective: 'Measure drift', kind: 'confirmatory' } })
  })
  it('locks a protocol by canonical hash and requires an amendment reason for later changes', async () => {
    const first = await transformExperiment('lock_protocol', base(), { protocol: { objective: 'Measure drift' }, timestamp: '2026-01-01T00:00:00Z' }, await reader({}))
    expect(first.protocol.lock).toMatchObject({ locked: true, lockedAt: '2026-01-01T00:00:00Z' })
    expect(first.protocol.lock.protocolHash).toMatch(/^[a-f0-9]{64}$/)
    await expect(transformExperiment('lock_protocol', first, { protocol: { objective: 'changed' } }, await reader({}))).rejects.toThrow('amendmentReason')
    const amended = await transformExperiment('lock_protocol', first, { protocol: { objective: 'changed' }, amendmentReason: 'safety issue', diffSummary: 'objective adjusted' }, await reader({}))
    expect(amended.protocol.lock.postLockAmendments).toHaveLength(1)
    expect(amended.protocol.lock.postLockAmendments[0]?.reason).toBe('safety issue')
  })

  it('hashes raw artifacts and marks claims stale when an existing run is revised', async () => {
    const doc = base(); doc.runs = [run('RUN-01')]
    doc.evidenceChain.claims = [{ claimId: 'CLM-01', title: 'claim', l1Sources: { runIds: ['RUN-01'], l1CombinedHash: hash }, l2Derived: { generationMode: 'manual_unbacked', derivedValues: [] }, l3Statement: { text: 'we observe drift', basisMetrics: { settingsCount: 1, replicatesCount: 1, hasFairlyTunedBaseline: false, hasStatisticalCI: false, hasControlledAblation: false, hasMechanisticEvidence: false, hasBoundsAnalysis: false, hasPreregisteredReplication: false }, computedMaxLevel: 1, claimedLevel: 1, verbAudit: { status: 'pass' } }, chainStatus: 'verified' }]
    const changed = await transformExperiment('record_run', doc, { run: { ...run('RUN-01'), rawArtifacts: [{ label: 'raw', pathOrDatasetId: 'assets/raw.bin' }] } }, await reader({ 'assets/raw.bin': 'new bytes' }))
    expect(changed.runs[0]?.rawArtifacts[0]?.sha256).not.toBe(hash)
    expect(changed.evidenceChain.claims[0]?.chainStatus).toBe('stale_after_rerun')
    await expect(transformExperiment('record_run', doc, { run: { ...run('RUN-01'), rawArtifacts: [{ label: 'raw', pathOrDatasetId: '../secrets' }] } }, await reader({}))).rejects.toMatchObject({ code: 'INVALID_EXPERIMENT_EVIDENCE' })
  })

  it('registers parsed CSV rows, columns, script and content hashes', async () => {
    const csv = 'group,score\nA,0.9\nB,0.8\n'
    const updated = await transformExperiment('register_result_table', base(), { table: { tableId: 'RES-01', title: 'Scores', kind: 'summary_table', filePath: 'draft/results/scores.csv', format: 'csv', sourceRunIds: [], generatedByScriptPath: 'draft/scripts/aggregate.py' } }, await reader({ 'draft/results/scores.csv': csv, 'draft/scripts/aggregate.py': 'print(1)' }))
    expect(updated.resultTables[0]).toMatchObject({ rowCount: 2, sha256: expect.stringMatching(/^[a-f0-9]{64}$/), scriptSha256: expect.stringMatching(/^[a-f0-9]{64}$/), columns: [{ name: 'group', role: 'meta' }, { name: 'score', role: 'meta' }] })
    await expect(transformExperiment('register_result_table', base(), { table: updated.resultTables[0] }, await reader({ 'draft/results/scores.csv': csv, 'draft/scripts/aggregate.py': 'print(2)' }))).rejects.toThrow('script SHA-256 mismatch')
    await expect(transformExperiment('register_result_table', base(), { table: { tableId: 'RES-02', title: 'bad', kind: 'summary_table', filePath: 'draft/results/bad.csv', format: 'csv', sourceRunIds: [] } }, await reader({ 'draft/results/bad.csv': 'a,b\n1' }))).rejects.toThrow('row 2')
  })

  it('refuses model-submitted lab signatures, protects prior records and gates strength levels sequentially', async () => {
    const doc = base(); doc.runs = [run('RUN-01')]
    const metrics = { settingsCount: 1, replicatesCount: 1, hasFairlyTunedBaseline: false, hasStatisticalCI: false, hasControlledAblation: false, hasMechanisticEvidence: false, hasBoundsAnalysis: false, hasPreregisteredReplication: false }
    const manual = { claimId: 'CLM-MANUAL', title: 'manual', l1Sources: { runIds: ['RUN-01'] }, l2Derived: { generationMode: 'manual_lab_log', manualLabLogEvidence: { notebookScanAssetPath: 'assets/scan.pdf', signedByUser: true, signedAt: '2026-12-10T02:40:00Z' }, derivedValues: [] }, l3Statement: { text: 'drift decreased', basisMetrics: metrics, claimedLevel: 1 } }
    await expect(transformExperiment('upsert_claim', doc, { claim: manual }, await reader({ 'assets/scan.pdf': 'signed scan' }))).rejects.toMatchObject({ code: 'LAB_LOG_SIGNATURE_REQUIRED' })
    doc.evidenceChain.claims = [manual as never]
    await expect(transformExperiment('upsert_claim', doc, { claim: { ...manual, l2Derived: { generationMode: 'manual_unbacked', derivedValues: [] } } }, await reader({}))).rejects.toMatchObject({ code: 'LAB_LOG_SIGNATURE_REQUIRED' })
    doc.evidenceChain.claims = []

    const gated = { ...manual, claimId: 'CLM-GATED', l2Derived: { generationMode: 'script_generated', scriptPath: 'draft/test.py', derivedValues: [] }, l3Statement: { ...manual.l3Statement, text: 'drift decreased', basisMetrics: { ...metrics, settingsCount: 2, replicatesCount: 5, hasFairlyTunedBaseline: true, hasStatisticalCI: true, hasMechanisticEvidence: true, hasBoundsAnalysis: true, hasPreregisteredReplication: true }, claimedLevel: 8 } }
    const blocked = await transformExperiment('upsert_claim', doc, { claim: gated }, await reader({ 'draft/test.py': 'measure()' }))
    expect(blocked.evidenceChain.claims[0]).toMatchObject({ l3Statement: { computedMaxLevel: 4 } })
    expect(blocked.evidenceChain.claims[0]?.chainStatus).toBe('overclaim_violation')
  })

  it('does not treat an artifact on a failed run as supporting a verified claim', async () => {
    const doc = { ...base(), runs: [{ ...run('failed'), status: 'failed' as const }] }
    const claim = { claimId: 'test', title: 'claim', l1Sources: { runIds: ['failed'] },
      l2Derived: { generationMode: 'script_generated', scriptPath: 'draft/compute.py', derivedValues: [] },
      l3Statement: { text: 'An observation', basisMetrics: { settingsCount: 1, replicatesCount: 1 }, claimedLevel: 1 } }
    const result = await transformExperiment('upsert_claim', doc, { claim }, await reader({ 'draft/compute.py': 'compute()' }))
    expect(result.evidenceChain.claims[0]?.chainStatus).toBe('unverified_l1')
  })

  it('honors cancellation during evidence reading and refuses a protected layout as an artifact', async () => {
    const cancellation = new AbortController()
    await expect(transformExperiment('record_run', base(), { run: run('r') }, async () => {
      cancellation.abort()
      return Buffer.from('ignored')
    }, cancellation.signal)).rejects.toMatchObject({ name: 'AbortError' })
    const invalid = { ...run('r'), rawArtifacts: [{ label: 'bad', pathOrDatasetId: 'draft/report-layout.json' }] }
    await expect(transformExperiment('record_run', base(), { run: invalid }, await reader({}))).rejects.toMatchObject({ code: 'INVALID_EXPERIMENT_EVIDENCE' })
  })

  it('normalizes a frozen claim payload without mutating the caller object', async () => {
    const doc = base(); doc.runs = [run('RUN-01')]
    const claim = { claimId: 'CLM-01', title: 'claim', l1Sources: { runIds: ['RUN-01'] }, l2Derived: { generationMode: 'script_generated', scriptPath: 'draft/scripts/agg.py', derivedValues: [] }, l3Statement: { text: 'The intervention reduces drift.', basisMetrics: { settingsCount: 1, replicatesCount: 3, hasFairlyTunedBaseline: false, hasStatisticalCI: false, hasControlledAblation: false, hasMechanisticEvidence: false, hasBoundsAnalysis: false, hasPreregisteredReplication: false }, claimedLevel: 2 } }
    const frozen = Object.freeze({ claim: Object.freeze({ ...claim, l2Derived: Object.freeze({ ...claim.l2Derived }), l3Statement: Object.freeze({ ...claim.l3Statement, basisMetrics: Object.freeze({ ...claim.l3Statement.basisMetrics }) }) }) })
    const updated = await transformExperiment('upsert_claim', doc, frozen, await reader({ 'draft/scripts/agg.py': 'aggregate()' }))
    expect(updated.evidenceChain.claims[0]).toMatchObject({ chainStatus: 'verified', l2Derived: { scriptSha256: expect.stringMatching(/^[a-f0-9]{64}$/) } })
    expect(frozen.claim.l2Derived).not.toHaveProperty('scriptSha256')
    const basisMetrics = { ...claim.l3Statement.basisMetrics, taskCount: 3, seedCount: 3, independentRuns: 1, hasFairlyTunedBaseline: true }
    const limited = await transformExperiment('upsert_claim', doc, {
      claim: { ...claim, l3Statement: { ...claim.l3Statement, basisMetrics, claimedLevel: 3 } },
    }, await reader({ 'draft/scripts/agg.py': 'aggregate()' }))
    expect(limited.evidenceChain.claims[0]).toMatchObject({
      chainStatus: 'overclaim_violation', l3Statement: { computedMaxLevel: 2, basisMetrics },
    })
  })

  it('computes claim strength, audits verbs, and rejects untrusted script paths', async () => {
    const doc = base(); doc.runs = [run('RUN-01')]
    const claim = { claimId: 'CLM-01', title: 'claim', l1Sources: { runIds: ['RUN-01'] }, l2Derived: { generationMode: 'script_generated', scriptPath: 'draft/scripts/agg.py', derivedValues: [] }, l3Statement: { text: 'Our method proves superiority', basisMetrics: { settingsCount: 2, replicatesCount: 5, hasFairlyTunedBaseline: true, hasStatisticalCI: true, hasControlledAblation: true, hasMechanisticEvidence: false, hasBoundsAnalysis: false, hasPreregisteredReplication: false }, claimedLevel: 8 } }
    const updated = await transformExperiment('upsert_claim', doc, { claim }, await reader({ 'draft/scripts/agg.py': 'aggregate()' }))
    expect(updated.evidenceChain.claims[0]).toMatchObject({ chainStatus: 'overclaim_violation', l3Statement: { computedMaxLevel: 5, verbAudit: { status: 'overclaim', flaggedPhrases: ['proves'] } } })
    await expect(transformExperiment('upsert_claim', doc, { claim: { ...claim, l2Derived: { ...claim.l2Derived, scriptPath: 'assets/evil.py' } } }, await reader({}))).rejects.toThrow('safe draft/ or assets/')
  })
})
