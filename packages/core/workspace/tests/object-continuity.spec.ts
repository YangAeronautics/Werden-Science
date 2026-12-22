import { randomUUID } from 'node:crypto'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import { expect, it } from 'vitest'
import * as workspace from '../src/index.ts'

async function fixture(test: (ctx: Context, root: string) => Promise<void>) {
  const root = mkdtempSync(join(tmpdir(), 'werden-versions-')), ctx = new Context()
  try {
    await ctx.plugin(workspace, { dataRoot: root }).await()
    ctx.werdenWorkspace.upsertTopic({ id: 't', slug: 't', title: 'topic', phase: 'writing', updatedAt: 0 })
    await test(ctx, root)
  } finally {
    await ctx.fiber.dispose()
    expect(ctx.get('werdenObjects')).toBeUndefined()
    rmSync(root, { recursive: true, force: true })
  }
}
const events = (ctx: Context) => ctx.werdenWorkspace.eventsSince(0).filter(event =>
  ['object-version-frozen', 'object-rollback'].includes(event.type))
const secret = 'private research body'
const idea = (...ids: string[]) => ({ schemaVersion: 1, context: { goal: secret, stage: 'diverging' },
  candidates: ids.map(id => ({ id, title: secret, lens: 'problem_vs_solution', originMode: 'problem_first',
    ifThenDraft: secret, summary: secret, status: 'raw' })), scorecards: [], iterations: [], selected: [] })

it('uses frozen candidate IDs, not drafts, and records a rollback exactly once even after journal recovery', () => fixture(async (ctx, root) => {
  const store = ctx.werdenObjects, { id } = await store.create('idea', 't'), dir = join(root, 'objects', id)
  const ref = { kind: 'object' as const, objectId: id, version: 1, candidateId: 'c1' }
  await store.writeStructuredDoc(id, 'idea', idea('c1'), 0)
  expect(events(ctx)).toEqual([])
  await store.saveVersion(id, 1)
  expect(events(ctx)).toMatchObject([{ type: 'object-version-frozen', payload: { revision: 2, topicIds: ['t'], refs: [ref] } }])
  writeFileSync(join(dir, '.freeze.json'), JSON.stringify({ stage: `.version-${randomUUID()}`, version: 1, revision: 1 }))
  await store.inspect(id)
  await store.writeStructuredDoc(id, 'idea', idea('c2'), 2)
  expect(store.verifyContinuityRef(ref)).toBe(true)
  expect(store.verifyContinuityRef({ ...ref, candidateId: 'c2' })).toBe(false)
  await store.saveVersion(id, 3)
  expect(store.verifyContinuityRef(ref)).toBe(false)
  await store.rollback(id, 1, 4)
  writeFileSync(join(dir, '.rollback.json'), JSON.stringify({ token: randomUUID(), targetVersion: 1, version: 2, revision: 4 }))
  await store.inspect(id)
  expect(events(ctx)).toHaveLength(3)
  expect(events(ctx)[2]).toMatchObject({ type: 'object-rollback', payload: {
    revision: 5, targetVersion: 1, version: 3, refs: [{ ...ref, version: 3 }],
  } })
  expect(JSON.stringify(events(ctx))).not.toContain(secret)
  rmSync(join(dir, 'versions', '3', 'idea.json'))
  expect(store.verifyContinuityRef({ ...ref, version: 3 })).toBe(false)
}))

const hash = 'a'.repeat(64), check = { status: 'pass', note: secret }
const experiment = (locked: boolean) => ({ schemaVersion: 1, repoRefs: [],
  protocol: { kind: 'confirmatory', objective: secret, variables: { independent: [], dependent: [], controlled: [] }, baselines: [],
    successAndKillCriteria: { primaryMetric: secret, expectedDirection: 'higher', killThreshold: secret },
    lock: { locked, lockedAt: '2026-01-01', protocolHash: hash, postLockAmendments: [] } },
  runs: ['completed', 'invalidated'].map((status, i) => ({ runId: `r${i}`, label: secret, status, source: 'agent_run', role: 'main',
    executedAt: 'today', parameters: {}, environment: { summary: secret }, rawArtifacts: [], headlineMetrics: {} })),
  resultTables: [['r0'], ['r0', 'r1'], ['absent']].map((sourceRunIds, i) => ({ tableId: `table${i}`, title: secret,
    kind: 'summary_table', filePath: secret, format: 'csv', rowCount: 1, columns: [], sourceRunIds, l1InputHash: hash, sha256: hash })),
  evidenceChain: { evalIntegrityAudit: { auditorAgentId: secret, overallStatus: 'pass', checks: {
    dataLeakage: check, metricSemantics: check, alignmentAndEdgeCases: check, formulaVsCode: check, conversionPenaltyChecks: [],
  } }, finalVerdict: { status: 'supported', summary: secret },
  claims: ['verified', 'stale_after_rerun'].map((chainStatus, i) => ({ chainStatus, claimId: `claim${i}`, title: secret,
    l1Sources: { runIds: ['r0'], l1CombinedHash: hash }, l2Derived: { generationMode: 'script_generated', derivedValues: [] },
    l3Statement: { text: secret, computedMaxLevel: 1, claimedLevel: 1, verbAudit: { status: 'pass' }, basisMetrics: {
      settingsCount: 1, replicatesCount: 1, hasFairlyTunedBaseline: false, hasStatisticalCI: false, hasControlledAblation: false,
      hasMechanisticEvidence: false, hasBoundsAnalysis: false, hasPreregisteredReplication: false,
    } },
  })) },
})

it('requires locked criteria, completed source runs and verified claims; excludes invalidated or dangling result rows', () => fixture(async ctx => {
  const store = ctx.werdenObjects, { id } = await store.create('experiment', 't')
  await store.writeStructuredDoc(id, 'experiment', experiment(false), 0)
  await store.saveVersion(id, 1)
  expect(events(ctx)[0]?.payload.refs).toEqual([])
  await store.writeStructuredDoc(id, 'experiment', experiment(true), 2)
  await store.saveVersion(id, 3)
  const ref = { kind: 'object' as const, objectId: id, version: 2, runId: 'r0' }
  expect(events(ctx)[1]?.payload).toMatchObject({ protocolHash: hash, refs: [
    { ...ref, claimId: 'claim0' }, { ...ref, resultId: 'table0' },
  ] })
  expect(store.verifyContinuityRef({ ...ref, claimId: 'claim0' })).toBe(true)
  expect(store.verifyContinuityRef({ ...ref, resultId: 'table1' })).toBe(false)
  expect(store.verifyContinuityRef({ ...ref, runId: 'r1', resultId: 'table0' })).toBe(false)
  expect(JSON.stringify(events(ctx))).not.toContain(secret)
}))
