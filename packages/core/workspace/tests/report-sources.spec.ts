import { createHash } from 'node:crypto'
import { existsSync, linkSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import type { ExperimentReportRequest, ReportCandidate, ReportGroupInput } from '@werden-science/dsh-contracts'
import { afterEach, beforeEach, expect, it } from 'vitest'
import * as workspace from '../src/index.ts'

let root: string, ctx: Context, ws: workspace.WerdenWorkspaceService, store: workspace.ObjectStore, id: string, fig: string
const query = { topicId: 'a', kind: 'experiment' } as const
const hash = (value: string) => createHash('sha256').update(value).digest('hex')
const oldImage = '<svg><title>old</title></svg>', newImage = '<svg><title>new</title></svg>'
const csv = 'label,value\nA,42\n', script = 'print(42)', raw = 'measured'
const l1 = hash(hash(raw))
const na = { status: 'na', note: '' }
function measurement(table = csv, label = 'Original run') {
  return {
    schemaVersion: 1, protocol: { kind: 'exploratory', objective: 'Measurement', variables: { independent: [], dependent: [], controlled: [] },
      baselines: [], successAndKillCriteria: { primaryMetric: 'metric', expectedDirection: 'higher', killThreshold: 'None' }, lock: { locked: false, postLockAmendments: [] } },
    runs: [{ runId: 'run', label, source: 'agent_run', role: 'main', status: 'completed', executedAt: '2025-01-01T00:00:00Z', parameters: {},
      environment: { summary: 'fixture' }, rawArtifacts: [{ label: 'data', pathOrDatasetId: 'assets/raw.bin', sha256: hash(raw) }], headlineMetrics: { score: 42 } }],
    repoRefs: [], resultTables: [{ tableId: 't', title: 'Results', kind: 'summary_table', filePath: 'draft/results/values.csv',
      format: 'csv', rowCount: 1, columns: [{name:'value',role:'y_metric',unit:'m'}], sourceRunIds: ['run'],
      generatedByScriptPath: 'draft/compute.py', scriptSha256: hash(script), l1InputHash: l1, sha256: hash(table) }],
    evidenceChain: { claims: [{ claimId: 'claim', title: 'Recorded', chainStatus: 'verified', l1Sources: { runIds: ['run'], l1CombinedHash: l1 },
      l2Derived: { generationMode: 'script_generated', scriptPath: 'draft/compute.py', scriptSha256: hash(script), computedAgainstL1Hash: l1,
        derivedValues: [{ label: 'score', value: '42', unit: 'm' }] }, l3Statement: { text: 'An observation', computedMaxLevel: 2, claimedLevel: 1,
        basisMetrics: { settingsCount: 1, replicatesCount: 1, hasFairlyTunedBaseline: false, hasStatisticalCI: false, hasControlledAblation: false,
          hasMechanisticEvidence: false, hasBoundsAnalysis: false, hasPreregisteredReplication: false }, verbAudit: { status: 'pass' } } }],
      finalVerdict: { status: 'pending', summary: '' }, evalIntegrityAudit: { auditorAgentId: 'werden-audit-referee', overallStatus: 'pending',
        checks: { dataLeakage: na, metricSemantics: na, alignmentAndEdgeCases: na, formulaVsCode: na, conversionPenaltyChecks: [] } } },
  }
}
const figure = (caption = 'Shared caption') => ({ schemaVersion: 1, renderMode: 'quantitative_py', dataBindingMode: 'live_bound',
  declaredSizeMm: { width: 89, height: 50 }, previewAssetPath: 'assets/plot.svg', slotLabel: 'Figure 1',
  brief: { singleClaim: 'Measurement', rhetoricalRole: 'data', lane: 'fast_direct', linkedClaimIds: [], referenceMaterialIds: [] },
  dataBindings: [{ bindingId: 't', sourceKind: 'experiment_result_table', sourceObjectId: id, resultTableId: 't', boundInputHash: l1 }],
  styling: { journalPresetId: 'science', paletteId: 'mono', templateIds: [], dualEncodingVerified: false }, qualityAudit: {},
  captionDraft: { firstSentenceFinding: caption, detailsAndStats: 'Source note' } })
const signal = () => new AbortController().signal
const detail = (version?: number) => store.readDetail(id, query, version)
const ref = ({ kind, objectId, itemId, sha256 }: ReportCandidate) => ({ kind, objectId, itemId, sha256 })
const archive = (objectId: string) => join(root, 'objects', objectId, '.report-sources')
async function input(groups?: readonly ReportGroupInput[]): Promise<ExperimentReportRequest> {
  const d = await detail(), report = d.report!
  return { sessionId: 'fixture', expectedRevision: d.draftRevision, layoutHash: report.layoutHash,
    groups: groups ?? [{ id: 'one', heading: 'Measurement', captionOverride: 'Local only', interpretation: 'Old interpretation', refs: report.candidates.map(ref) }] }
}
/** The isolated test identity records a decision in the real SQLite journal. HTTP / host admission is tested separately. */
async function approved(data: ExperimentReportRequest, verifier = () => signal().throwIfAborted()) {
  const prepared = await store.reports.prepare(id, 'a', data, signal(), verifier)
  if (prepared.move) return prepared
  const draft = store.inputStamp(id)
  const pending = ws.objectDecisions.create({ action: 'experiment-report', objectId: id, topicId: 'a', sessionId: 'fixture', displaySessionId: 'fixture',
    presetId: 'werden-experiment', agentRevision: 1, headRevision: 1, expectedRevision: data.expectedRevision, summary: prepared.summary,
    payload: { digest: prepared.digest, request: prepared.request, sourceIds: prepared.sourceIds }, version: draft.version, documentHash: draft.docHash!,
    origin: 'report-editor', toolName: 'werden_experiment_propose_report', authorization: 'workspace-write' })
  const { record } = ws.objectDecisions.admit(pending, { decision: 'accept', expectedRevision: pending.expectedRevision, digest: pending.digest })
  const row = ws.objectDecisions.begin(record)
  const verify = Object.assign(verifier, { decision: { id: row.id, digest: row.digest, revision: data.expectedRevision + 1 } })
  const confirmed = await store.reports.prepare(id, 'a', data, signal(), verify, true)
  expect(confirmed.digest).toEqual(prepared.digest)
  return confirmed
}
async function open() {
  ctx = new Context()
  await ctx.plugin(workspace, { dataRoot: root }).await()
  ws = ctx.werdenWorkspace
  store = ws.objects
}
beforeEach(async () => {
  root = mkdtempSync(join(tmpdir(), 'werden-report-sources-'))
  await open()
  for (const topicId of ['a', 'b']) ws.upsertTopic({ id: topicId, slug: topicId, title: topicId, updatedAt: 1, phase: 'experimenting' })
  id = (await ws.createObject('experiment', 'a', { title: 'Experiment' })).id
  await store.writeDraft(id, 'results/values.csv', csv, 0)
  await store.writeDraft(id, 'compute.py', script, 1)
  await store.writeAsset(id, 'raw.bin', Buffer.from(raw), 2)
  await store.writeStructuredDoc(id, 'experiment', measurement(), 3)
  fig = (await ws.createObject('figure', 'a', { title: 'Figure' })).id
  await store.writeAsset(fig, 'plot.svg', Buffer.from(oldImage), 0)
  await store.writeStructuredDoc(fig, 'figure', figure(), 1)
})
afterEach(async () => {
  await ctx.fiber.dispose()
  expect(ctx.get('werdenWorkspace')).toBeUndefined()
  rmSync(root, { recursive: true, force: true })
})

it('retains identical immutable evidence once and cannot publish without a real approving receipt', async () => {
  const data = await input()
  expect(data.groups[0]!.refs.map(r => r.kind)).toEqual(['resultTable', 'claim', 'figure'])
  expect(existsSync(archive(id))).toBe(false)
  const prepared = await store.reports.prepare(id, 'a', data, signal(), () => signal().throwIfAborted())
  expect(() => prepared.publish()).toThrow()
  expect((await detail()).report!.groups).toEqual([])
  const files = readdirSync(archive(id))
  await store.reports.prepare(id, 'a', data, signal(), () => signal().throwIfAborted())
  expect(readdirSync(archive(id))).toEqual(files)
  const fake = Object.assign(() => signal().throwIfAborted(), { decision: { id: 'unissued', digest: hash('forged'), revision: 5 } })
  const unissued = await store.reports.prepare(id, 'a', data, signal(), fake, true)
  await expect(unissued.publish()).rejects.toMatchObject({ code: 'DECISION_NOT_FOUND' })
  expect((await store.inspect(id)).draftRevision).toBe(4)
})

async function rerun() {
  await (await approved(await input())).publish()
  await store.applyDetailAction(id, query, { action: 'freeze', expectedRevision: 5 })
  expect((await store.inspect(fig)).currentVersion).toBe(0)
  await store.writeAsset(fig, 'plot.svg', Buffer.from(newImage), 2)
  await store.writeStructuredDoc(fig, 'figure', figure('New shared caption'), 3)
  const changedCsv = 'label,value\nA,99\n'
  await store.writeDraft(id, 'results/values.csv', changedCsv, 6)
  await store.writeStructuredDoc(id, 'experiment', measurement(changedCsv, 'Rerun'), 7)
  return changedCsv
}

it('pins table, script, claim, runs and figure; a rerun never overwrites a prior finding, even after restart', async () => {
  await rerun()
  await ctx.fiber.dispose()
  await open()
  for (const version of [undefined, 1]) {
    const current = await detail(version), group = current.report!.groups[0]!
    expect(group).toMatchObject({ captionOverride: 'Local only', interpretation: 'Old interpretation', changed: !version,
      refs: [{ file: { text: csv }, script: { text: script }, runs: [{ label: 'Original run' }], sameRunIds: version ? ['run'] : [] },
        { claim: { l2Derived: { derivedValues: [{ value: '42', unit: 'm' }] } } }, { file: { text: oldImage }, caption: 'Shared caption\nSource note' }] })
    expect(JSON.stringify(group)).not.toContain(newImage)
    if (version) { expect(current.report!.candidates).toEqual([]); expect(current.report!.editable).toBe(false) }
    else expect(group.refs[2]!.changeSummary).toContain('成图、原图注')
  }
})

it('rejects partial replacements without publishing stale claims or stale images', async () => {
  const data = await input()
  await rerun()
  const refreshed = await input()
  const mixed = { ...refreshed, groups: [{ ...refreshed.groups[0]!, refs: [refreshed.groups[0]!.refs[0]!, data.groups[0]!.refs[2]!] }] }
  await expect(approved(mixed)).rejects.toMatchObject({ code: 'VERSION_CONFLICT' })
  expect((await store.inspect(id)).draftRevision).toBe(8)
})

it('refreshes a complete group without touching the previous frozen version or replacing its local caption', async () => {
  const changedCsv = await rerun()
  await (await approved(await input())).publish()
  expect((await detail()).report?.groups[0]).toMatchObject({ captionOverride: 'Local only', changed: false,
    refs: [{ file: { text: changedCsv } }, {}, { file: { text: newImage }, caption: 'New shared caption\nSource note' }] })
  expect((await detail(1)).report?.groups[0]?.refs[2]?.file?.text).toBe(oldImage)
  await expect(store.rollback(id, 1, 9)).rejects.toMatchObject({ code: 'OBJECT_DOMAIN_TOOL_REQUIRED' })
})

it('does not silently bind an unchanged rendering to a new table with the same input hash', async () => {
  const data = await input()
  await (await approved(data)).publish()
  const next = 'label,value\nB,13\n'
  await store.writeDraft(id, 'results/values.csv', next, 5)
  await store.writeStructuredDoc(id, 'experiment', measurement(next), 6)
  const report = (await detail()).report!
  expect(report.groups[0]!.refs[2]).toMatchObject({ changed: true, file: { text: oldImage }, changeSummary: expect.stringContaining('绑定表及输入') })
  expect(report.candidates.some(r => r.kind === 'figure')).toBe(false)
  expect(report.reason).toContain('重绘')
  const old = data.groups[0]!, refreshed = [...report.candidates.map(ref), { ...old.refs[2]!, sha256: report.groups[0]!.refs[2]!.currentSha256! }]
  await expect(approved(await input([{ ...old, refs: refreshed }]))).rejects.toMatchObject({ code: 'REPORT_SOURCE_UNAVAILABLE' })
})

it('cannot replace, preview or read the protected layout; lost or altered captures never fall back to a live attachment', async () => {
  await (await approved(await input())).publish()
  for (const name of ['report-layout.json', 'Report-Layout.JSON']) {
    await expect(store.writeDraft(id, name, '{}', 5)).rejects.toMatchObject({ code: 'OBJECT_DOMAIN_TOOL_REQUIRED' })
    await expect(store.writeAsset(id, name, Buffer.from('{}'), 5)).rejects.toMatchObject({ code: 'OBJECT_DOMAIN_TOOL_REQUIRED' })
    await expect(store.read(id, name)).rejects.toMatchObject({ code: 'OBJECT_DOMAIN_TOOL_REQUIRED' })
  }
  await expect(store.writeAsset(fig, '.report-sources/blob', Buffer.of(1), 2)).rejects.toMatchObject({ code: 'INVALID_NAME' })
  await store.saveVersion(id, 5)
  const frozen = await detail(1)
  expect(frozen.files.some(file => file.name.includes('report-layout'))).toBe(false)
  expect(frozen.fileIndex!.some(file => file.name.includes('report-layout'))).toBe(false)
  expect((await store.readDeliverable(id, 1, true)).files.some(f => f.name.includes('report-layout'))).toBe(false)
  const path = join(archive(fig), hash(oldImage))
  writeFileSync(path, newImage)
  expect((await detail(1)).report!.groups[0]!.refs[2]).toMatchObject({ available: false, reason: '此版来源不可取回' })
  rmSync(path)
  expect((await detail()).report!.groups[0]!.refs[2]).not.toHaveProperty('file')
  expect((await detail()).report!.editable).toBe(false)
  const original = join(root, 'objects', fig, 'assets', 'plot.svg')
  linkSync(original, path)
  expect((await detail(1)).report!.groups[0]!.refs[2]).not.toHaveProperty('file')
  rmSync(path)
  expect(readFileSync(original, 'utf8')).toBe(oldImage)
})

it('revokes source access on shared and primary placements, including a queued source replacement', async () => {
  const data = await input()
  await (await approved(data)).publish()
  ws.shareObject('b', id)
  const shared = () => store.readDetail(id, { topicId: 'b', kind: 'experiment' })
  expect(JSON.stringify((await shared()).report)).not.toMatch(/Old interpretation|Shared caption|Local only/)
  ws.shareObject('b', fig)
  expect((await shared()).report).toMatchObject({ editable: false, groups: [{ captionOverride: 'Local only' }] })
  const replace = await input([{ ...data.groups[0]!, refs: [data.groups[0]!.refs[0]!] }])
  const prepared = await approved(replace)
  ws.removeTopicObject('a', fig, 1)
  await expect(prepared.publish()).rejects.toMatchObject({ code: 'OBJECT_NOT_FOUND' })
  expect((await detail()).report).toMatchObject({ editable: false, groups: [{ heading: '此发现组的来源不可访问' }] })
  expect((await detail()).draftRevision).toBe(5)
})

it('rejects forged candidate digests, missing script provenance, tampered input and unsafe figure bindings', async () => {
  const data = await input(), row = data.groups[0]!
  const forged = { ...data, groups: [{ ...row, refs: [{ ...row.refs[0], sha256: '0'.repeat(64) }] }] }
  await expect(store.reports.prepare(id, 'a', forged, signal(), () => signal().throwIfAborted())).rejects.toMatchObject({ code: 'VERSION_CONFLICT' })
  const legacy = measurement()
  Reflect.deleteProperty(legacy.resultTables[0]!, 'scriptSha256')
  await store.writeStructuredDoc(id, 'experiment', legacy, 4)
  expect((await detail()).report!.candidates.map(c => c.kind)).toEqual(['claim'])
  await store.writeStructuredDoc(id, 'experiment', measurement(), 5)
  await store.writeStructuredDoc(fig, 'figure', { ...figure(), dataBindingMode: 'placeholder_skeleton' }, 2)
  expect((await detail()).report!.candidates.map(c => c.kind)).toEqual(['resultTable', 'claim'])
  await store.writeDraft(id, 'compute.py', 'new()', 6)
  expect((await detail()).report!.candidates).toEqual([])
  await store.writeDraft(id, 'compute.py', script, 7)
  await store.writeAsset(id, 'raw.bin', Buffer.from('altered'), 8)
  expect((await detail()).report!.candidates).toEqual([])
})

it('revalidates source bytes and cancellation immediately before publication', async () => {
  const initial = await input()
  const proposal = await approved(initial)
  await store.writeAsset(fig, 'plot.svg', Buffer.from(newImage), 2)
  await expect(proposal.publish()).rejects.toMatchObject({ code: 'VERSION_CONFLICT' })
  const aborted = new AbortController()
  const pending = store.reports.prepare(id, 'a', initial, aborted.signal, () => aborted.signal.throwIfAborted())
  aborted.abort()
  await expect(pending).rejects.toMatchObject({ name: 'AbortError' })
  expect((await store.inspect(id)).draftRevision).toBe(4)
})

it('refuses an oversized figure without reading its full bytes', async () => {
  await store.writeAsset(fig, 'plot.svg', Buffer.alloc(2 * 1024 * 1024 + 1), 2)
  const d = await detail()
  expect(d.report?.candidates.some(r => r.kind === 'figure')).toBe(false)
  expect(d.report?.reason).toContain('上限')
  expect(existsSync(archive(fig))).toBe(false)
})

it('retrieves an authorized overflow file, never substitutes a changed attachment and denies after revocation', async () => {
  const initial = await input(), binding = initial.groups[0]!.refs[2]!
  await (await approved({ ...initial, groups: [{ id: 'figure', heading: 'Figure', refs: [binding] }] })).publish()
  // Six unrelated notes plus the registered script and table occupy the eight inline slots.
  for (let n = 0; n < 6; n++) await store.writeDraft(id, `notes${n}.txt`, 'notes', 5 + n)
  const d = await detail(), evidence = d.report!.groups[0]!.refs[0]!
  expect(d.files).toHaveLength(8)
  expect(evidence).toMatchObject({ available: true, reason: expect.stringContaining('预览上限') })
  expect(evidence.file).toBeUndefined()
  expect(d.fileIndex!.some(f => f.archive && f.fileId === evidence.fileId && f.state === 'available')).toBe(true)
  const request = { fileId: evidence.fileId!, snapshotKey: d.snapshotKey! }
  await expect(store.readDetailPreview(id, query, request)).resolves.toMatchObject({ text: oldImage, fileId: request.fileId, sha256: hash(oldImage) })
  await expect(store.readDetailPreview(id, query, { ...request, fileId: hash(newImage) })).rejects.toMatchObject({ code: 'PREVIEW_NOT_FOUND' })
  await expect(store.readDetailPreview(id, query, request, AbortSignal.abort())).rejects.toMatchObject({ name: 'AbortError' })
  await store.writeAsset(fig, 'plot.svg', Buffer.from(newImage), 2)
  // An attachment change cannot replace a previously retained file, including via deferred loading.
  await expect(store.readDetailPreview(id, query, request)).resolves.toMatchObject({ text: oldImage })
  ws.shareObject('b', fig)
  ws.removeTopicObject('a', fig, 1)
  await expect(store.readDetailPreview(id, query, request)).rejects.toMatchObject({ code: 'OBJECT_NOT_FOUND' })
  expect((await detail()).fileIndex!.some(f => f.archive)).toBe(false)
})
