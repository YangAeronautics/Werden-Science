import { createHash } from 'node:crypto'
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import type { ToolRunContext } from '@deepseek-ai/dsh-tools'
import * as agents from '@werden-science/dsh-agents'
import * as workspace from '@werden-science/dsh-workspace'
import type { ReportCandidate, ReportGroupInput } from '@werden-science/dsh-contracts'
import { afterEach, beforeEach, expect, it } from 'vitest'
import * as experiment from '../src/index.ts'

const hash = (data: string) => createHash('sha256').update(data).digest('hex')
const sessionId = 'test-experiment', topicId = 'test-topic'
const scope = { topicId, kind: 'experiment' } as const
const csv = 'group,score\nA,1\n', toolName = 'werden_experiment_propose_report'
const na = { status: 'na', note: '' }
const document = {
  schemaVersion: 1, protocol: { kind: 'exploratory', objective: 'Check drift', variables: { independent: [], dependent: [], controlled: [] },
    baselines: [], successAndKillCriteria: { primaryMetric: 'drift', expectedDirection: 'lower', killThreshold: 'None' }, lock: { locked: false, postLockAmendments: [] } },
  runs: [], repoRefs: [], resultTables: [{ tableId: 't', title: 'Measured values', kind: 'summary_table', filePath: 'draft/results/data.csv',
    format: 'csv', rowCount: 1, columns: [], sourceRunIds: [], l1InputHash: hash(''), sha256: hash(csv) }],
  evidenceChain: { claims: [], finalVerdict: { status: 'pending', summary: '' }, evalIntegrityAudit: { auditorAgentId: 'werden-audit-referee',
    overallStatus: 'pending', checks: { dataLeakage: na, metricSemantics: na, alignmentAndEdgeCases: na, formulaVsCode: na, conversionPenaltyChecks: [] } } },
}
const signal = () => new AbortController().signal
let ctx: Context, root: string, id: string, dispose: () => Promise<void>, permission: string
const ws = () => ctx.werdenWorkspace
const decisions = () => ctx.werdenAgents.objectDecisions
const detail = () => ws().objects.readDetail(id, scope)
const tools = () => ctx.werdenAgents.listDomains().find(d => d.presetId === 'werden-experiment')!.tools
const ref = ({ kind, objectId, itemId, sha256 }: ReportCandidate) => ({ kind, objectId, itemId, sha256 })
const submit = (body: unknown) => decisions().report!(id, topicId, body, signal())
async function answer(decision: 'accept' | 'decline', pending = decisions().pending(sessionId)[0]!) {
  expect(pending).toBeDefined()
  return decisions().answer(sessionId, pending.id, { expectedRevision: pending.expectedRevision, decision, digest: pending.digest }, signal())
}
async function changes(custom?: readonly ReportGroupInput[]) {
  const d = await detail()
  const refs = [ref(d.report!.candidates[0]!)]
  return { sessionId, expectedRevision: d.draftRevision, layoutHash: d.report!.layoutHash,
    groups: custom ?? [{ id: 'a', heading: 'Results', refs }, { id: 'b', heading: 'Replication', refs }] }
}
function execution(outcome: string) {
  return { name: toolName, callId: 'call1', rootCallId: 'call1', signal: signal(), agent: { id: sessionId, session: { snapshotEvents: () => [
    { type: 'turn/start', seq: 1, data: { turn: 1 } }, { type: 'tool/call', seq: 2, data: { turn: 1, callId: 'call1', name: toolName } },
    { type: 'approval/asked', seq: 3, data: { id: 'ask1', toolName, callId: 'call1' } }, { type: 'approval/decided', seq: 4, data: { id: 'ask1', outcome } },
  ] } } } as unknown as ToolRunContext
}
async function open() {
  ctx = new Context()
  ctx.provide('workspaceRegistry', { create: async () => ({ id: 'experiment-ws' }) } as never)
  ctx.provide('sessionController', { create: async () => ({}), prompt: async () => ({}), cancel: async () => ({}), events: async () => ({ records: [], hasMore: false }), state: async () => ({ running: false }) } as never)
  ctx.provide('agents', { list: () => [], get: () => undefined } as never)
  await ctx.plugin(workspace, { dataRoot: root }).await()
  await ctx.plugin(agents).await()
  const fiber = ctx.plugin(experiment)
  await fiber.await()
  dispose = async () => { await fiber.dispose() }
  // This is an isolated fixture identity; production admission is installed only by the authenticated bridge.
  ctx.effect(() => decisions().attachAuthority(async () => permission))
}
beforeEach(async () => {
  permission = 'workspace-write'
  root = mkdtempSync(join(tmpdir(), 'werden-report-layout-'))
  await open()
  ws().upsertTopic({ id: topicId, slug: topicId, title: 'Experiment', updatedAt: 0, phase: 'experimenting' })
  ws().bindSession({ sessionId, presetId: 'werden-experiment', topicId, title: 'Researcher fixture' })
  ws().activateBinding(sessionId)
  id = (await ws().createObject('experiment', topicId, { title: 'Test experiment' })).id
  await ws().objects.writeDraft(id, 'results/data.csv', csv, 0)
  await ws().objects.writeStructuredDoc(id, 'experiment', document, 1)
})
afterEach(async () => {
  await ctx.fiber.dispose()
  expect(ctx.get('werdenAgents')).toBeUndefined()
  expect(ctx.get('werdenWorkspace')).toBeUndefined()
  rmSync(root, { recursive: true, force: true })
})

it('keeps initial binding and local wording pending until accepted; only a move writes without a second decision', async () => {
  const first = await changes()
  const result = await submit(first)
  expect(result).toMatchObject({ status: 'pending', draftRevision: 2 })
  expect((await detail()).report?.groups).toEqual([])
  expect(await answer('decline')).toMatchObject({ status: 'declined' })
  expect((await detail()).draftRevision).toBe(2)
  await submit(first)
  const pending = decisions().pending(sessionId)[0]!
  expect(await answer('accept', pending)).toMatchObject({ status: 'applied', draftRevision: 3 })
  expect(await answer('accept', pending)).toMatchObject({ status: 'applied', draftRevision: 3 })
  const move = await changes([...first.groups].reverse())
  expect(await submit(move)).toEqual({ status: 'applied', draftRevision: 4 })
  expect(decisions().pending(sessionId)).toEqual([])
  await expect(submit(move)).rejects.toMatchObject({ code: 'VERSION_CONFLICT' })
  await ctx.fiber.dispose()
  await open()
  expect((await detail()).report!.groups.map(group => group.id)).toEqual(['b', 'a'])
  const proposal = await changes([{ ...move.groups[0]!, captionOverride: 'Local only', interpretation: 'No conclusion yet' }, move.groups[1]!])
  expect((await submit(proposal)).status).toBe('pending')
  expect((await detail()).report!.groups[0]).not.toHaveProperty('captionOverride')
  expect(decisions().pending(sessionId)[0]!.detail).toContain('No conclusion yet')
  expect(await answer('accept')).toMatchObject({ status: 'applied', draftRevision: 5 })
  expect((await detail()).report!.groups[0]).toMatchObject({ captionOverride: 'Local only', interpretation: 'No conclusion yet' })
  expect(JSON.parse(await ws().objects.read(id, 'experiment.json'))).toEqual(document)
})

it('checks the native tool before capture, excludes referees, attributes the approved revision and unregisters callbacks', async () => {
  const read = tools().find(tool => tool.name === 'werden_experiment_read_report')!
  const proposal = tools().find(tool => tool.name === toolName)!
  expect(ctx.werdenAgents.listDomains().find(d => d.presetId === 'werden-audit-referee')!.tools.map(t => t.name)).toEqual([
    'werden_audit_submit_report',
    'werden_team_audit_submit',
  ])
  expect(await read.execute({ objectId: id }, execution('allowed-once'))).toMatchObject({ editable: true, expectedRevision: 2 })
  const { groups, expectedRevision, layoutHash } = await changes()
  const args = { objectId: id, expectedRevision, layoutHash, groups }
  await expect(proposal.execute(args, execution('rejected'))).rejects.toMatchObject({ code: 'DECISION_FORBIDDEN' })
  await expect(proposal.execute({ ...args, confirmedByUser: true }, execution('allowed-once'))).rejects.toMatchObject({ code: 'INVALID_REPORT_LAYOUT' })
  expect(existsSync(join(root, 'objects', id, '.report-sources'))).toBe(false)
  expect(await proposal.execute(args, execution('allowed-once'))).toMatchObject({ status: 'pending' })
  expect(await answer('accept')).toMatchObject({ status: 'applied', draftRevision: 3 })
  expect((await detail()).provenance).toMatchObject({ sessionId, topicId, agentId: 'werden-experiment', turnSeq: 1 })
  await dispose()
  expect(decisions().report).toBeUndefined()
  expect(ctx.werdenAgents.listDomains().some(d => d.presetId === 'werden-experiment')).toBe(false)
})

it('rejects missing host permission, role and topic changes, cancellations and a changed draft while approval was pending', async () => {
  const data = await changes()
  permission = 'read-only'
  await expect(submit(data)).rejects.toMatchObject({ code: 'DECISION_FORBIDDEN' })
  permission = 'workspace-write'
  await expect(decisions().report!(id, 'wrong', data, signal())).rejects.toMatchObject({ code: 'DECISION_FORBIDDEN' })
  await expect(decisions().report!(id, topicId, data, AbortSignal.abort())).rejects.toMatchObject({ name: 'AbortError' })
  await submit(data)
  await ws().objects.writeDraft(id, 'note.txt', 'other work', 2)
  expect(await answer('accept')).toMatchObject({ status: 'conflict' })
  expect((await detail()).report?.groups).toEqual([])
  const binding = ws().getBinding(sessionId)!
  ws().archiveBinding(sessionId, binding.revision)
  await expect(submit(await changes())).rejects.toMatchObject({ code: 'DECISION_FORBIDDEN' })
})

it('removes the approval preview if the old source is revoked during a replacement, even if the new one is visible', async () => {
  const fig = (await ws().createObject('figure', topicId, { title: 'Shared figure' })).id
  const doc = { schemaVersion: 1, renderMode: 'quantitative_py', dataBindingMode: 'live_bound', declaredSizeMm: { width: 89, height: 50 },
    previewAssetPath: 'assets/show.svg', brief: { singleClaim: 'Test', rhetoricalRole: 'data', lane: 'fast_direct', linkedClaimIds: [], referenceMaterialIds: [] },
    dataBindings: [{ bindingId: 'b', sourceKind: 'experiment_result_table', sourceObjectId: id, resultTableId: 't', boundInputHash: hash('') }],
    styling: { journalPresetId: 'science', paletteId: 'mono', templateIds: [], dualEncodingVerified: false }, qualityAudit: {},
    captionDraft: { firstSentenceFinding: 'Figure caption', detailsAndStats: 'Source' } }
  await ws().objects.writeAsset(fig, 'show.svg', Buffer.from('<svg/>'), 0)
  await ws().objects.writeStructuredDoc(fig, 'figure', doc, 1)
  const figure = (await detail()).report!.candidates.find(c => c.kind === 'figure')!
  await submit(await changes([{ id: 'one', heading: 'Restricted source', refs: [ref(figure)] }]))
  expect(await answer('accept')).toMatchObject({ status: 'applied' })
  const table = (await detail()).report!.candidates.find(c => c.kind === 'resultTable')!
  const replace = await changes([{ id: 'one', heading: 'New source', refs: [ref(table)] }])
  await submit(replace)
  const item = decisions().pending(sessionId)[0]!
  expect(item.detail).toContain('Restricted source')
  ws().upsertTopic({ id: 'elsewhere', slug: 'elsewhere', title: 'Other', phase: 'writing', updatedAt: 1 })
  ws().shareObject('elsewhere', fig)
  ws().removeTopicObject(topicId, fig, 1)
  expect(decisions().pending(sessionId)).toEqual([])
  await expect(answer('accept', item)).rejects.toMatchObject({ code: 'DECISION_FORBIDDEN' })
  expect((await detail()).draftRevision).toBe(3)
  await expect(submit(replace)).rejects.toMatchObject({ code: 'OBJECT_NOT_FOUND' })
})
