import { createHash } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import type { ToolRunContext } from '@deepseek-ai/dsh-tools'
import {
  validateObjectDocument,
  type ExperimentDocument,
  type TableDocument,
} from '@werden-science/dsh-contracts'
import * as agents from '@werden-science/dsh-agents'
import * as workspace from '@werden-science/dsh-workspace'
import { afterEach, describe, expect, it } from 'vitest'
import * as experimentPlugin from '../src/index.ts'
import {
  aggregateTableTool,
  computeExperimentL1InputHash,
  materializeExperimentResultTable,
  projectExperimentResultTable,
} from '../src/index.ts'
import { transformExperiment } from '../src/engines.ts'

const sha256 = (data: Buffer | string) => createHash('sha256').update(data).digest('hex')
const na = { status: 'na' as const, note: '' }

function makeExperimentDoc(overrides: Partial<ExperimentDocument> = {}): ExperimentDocument {
  return {
    schemaVersion: 1,
    protocol: {
      kind: 'confirmatory',
      objective: 'Compare sparse attention kernels',
      variables: {
        independent: ['method'],
        dependent: ['throughput', 'p_value'],
        controlled: ['seed'],
      },
      baselines: [
        { name: 'Dense', tuningStatus: 'fairly_tuned_verified' },
      ],
      successAndKillCriteria: {
        primaryMetric: 'throughput',
        expectedDirection: 'higher',
        killThreshold: 'throughput < 1.1x',
      },
      lock: { locked: true, lockedAt: '2026-12-01T00:00:00Z', protocolHash: sha256('protocol'), postLockAmendments: [] },
    },
    repoRefs: [],
    runs: [],
    resultTables: [],
    evidenceChain: {
      evalIntegrityAudit: {
        auditorAgentId: 'werden-audit-referee',
        overallStatus: 'pending',
        checks: {
          dataLeakage: na,
          metricSemantics: na,
          alignmentAndEdgeCases: na,
          formulaVsCode: na,
          conversionPenaltyChecks: [],
        },
      },
      claims: [],
      finalVerdict: { status: 'pending', summary: '' },
    },
    ...overrides,
  }
}

function makeRun(runId: string, artifactSha: string): ExperimentDocument['runs'][number] {
  return {
    runId,
    label: runId,
    source: 'agent_run',
    role: 'main',
    status: 'completed',
    executedAt: '2026-12-01T01:00:00Z',
    parameters: { seed: 42 },
    environment: { summary: 'cuda-12.4' },
    rawArtifacts: [
      { label: `${runId}-raw`, pathOrDatasetId: `assets/${runId}.bin`, sha256: artifactSha },
    ],
    headlineMetrics: {},
  }
}

function makeToolExec(sessionId: string, signal = new AbortController().signal): ToolRunContext {
  return {
    signal,
    rootCallId: 'call-agg-1',
    callId: 'call-agg-1',
    name: 'werden_experiment_aggregate_table',
    agent: {
      id: sessionId,
      session: {
        snapshotEvents: () => [
          { seq: 1, type: 'turn/start', data: { turn: 1 } },
          { seq: 2, type: 'tool/call', data: { turn: 1, callId: 'call-agg-1' } },
        ],
      },
    },
  } as unknown as ToolRunContext
}

describe('experiment table projection & materialization', () => {
  const tempRoots: string[] = []
  const disposers: Array<() => Promise<void>> = []

  afterEach(async () => {
    while (disposers.length) {
      const dispose = disposers.pop()!
      await dispose()
    }
    while (tempRoots.length) {
      const root = tempRoots.pop()!
      rmSync(root, { recursive: true, force: true })
    }
  })

  async function setupWorkspaceEnv() {
    const root = mkdtempSync(join(tmpdir(), 'werden-exp-table-'))
    tempRoots.push(root)
    const ctx = new Context()
    ctx.provide('workspaceRegistry', { create: async () => ({ id: 'ws-table-test' }) } as never)
    ctx.provide('sessionController', {
      create: async () => ({}),
      prompt: async () => ({}),
      cancel: async () => ({}),
      events: async () => ({ records: [], hasMore: false }),
      state: async () => ({ running: false }),
    } as never)
    ctx.provide('agents', { list: () => [], get: () => undefined } as never)
    await ctx.plugin(workspace, { dataRoot: root }).await()
    await ctx.plugin(agents).await()
    const expFiber = ctx.plugin(experimentPlugin)
    await expFiber.await()
    disposers.push(async () => {
      await ctx.fiber.dispose()
    })

    const ws = ctx.werdenWorkspace
    ws.upsertTopic({
      id: 'topic-main',
      slug: 'topic-main',
      title: 'Sparse Attention Benchmarks',
      phase: 'experimenting',
      updatedAt: 100,
    })

    const expSpec = ws.agents.get('werden-experiment')!
    ws.bindSession({
      sessionId: 'sess-exp',
      topicId: 'topic-main',
      presetId: expSpec.id,
      agentRevision: expSpec.revision,
      state: 'active',
      title: 'Experimenter',
    })

    const refSpec = ws.agents.get('werden-audit-referee')!
    ws.bindSession({
      sessionId: 'sess-ref',
      topicId: 'topic-main',
      presetId: refSpec.id,
      agentRevision: refSpec.revision,
      parentSessionId: 'sess-exp',
      state: 'active',
      title: 'Referee',
    })

    return { ctx, ws, expFiber, sessionId: 'sess-exp', refereeSessionId: 'sess-ref', topicId: 'topic-main' }
  }

  describe('computeExperimentL1InputHash & projectExperimentResultTable', () => {
    it('computes deterministic L1 input hash independent of run order and rejects unknown runIds', () => {
      const h1 = '1'.repeat(64)
      const h2 = '2'.repeat(64)
      const doc = makeExperimentDoc({
        runs: [makeRun('run-a', h1), makeRun('run-b', h2)],
      })

      const forward = computeExperimentL1InputHash(doc, ['run-a', 'run-b'])
      const reversed = computeExperimentL1InputHash(doc, ['run-b', 'run-a'])
      expect(forward).toMatch(/^[a-f0-9]{64}$/)
      expect(forward).toBe(reversed)
      expect(forward).toBe(sha256(`${h1}:${h2}`))
      expect(computeExperimentL1InputHash(doc, [])).toBe(sha256(''))

      expect(() => computeExperimentL1InputHash(doc, ['missing-run'])).toThrowError(
        expect.objectContaining({ code: 'INVALID_EXPERIMENT_EVIDENCE' }),
      )
    })

    it('deterministically projects CSV bytes (with BOM & quoted cells) into a script_generated TableDocument', () => {
      const csvText = '\uFEFFmethod,throughput,p_value,notes\n"Dense, baseline",100.0,1.000,"baseline ""v1"""\nSparse-v2,142.5,0.003,best\n'
      const dataBytes = Buffer.from(csvText, 'utf8')
      const scriptSha = sha256('aggregate.py')
      const l1Hash = sha256('raw-1')
      const contentSha = sha256(dataBytes)

      const resultTable: ExperimentDocument['resultTables'][number] = {
        tableId: 'tbl-main',
        title: 'Main Benchmark',
        kind: 'summary_table',
        filePath: 'draft/results/main.csv',
        format: 'csv',
        rowCount: 2,
        columns: [
          { name: 'method', role: 'group' },
          { name: 'throughput', unit: 'tok/s', role: 'y_metric' },
          { name: 'p_value', role: 'p_value' },
          { name: 'notes', role: 'meta' },
        ],
        sourceRunIds: ['run-1', 'run-2'],
        generatedByScriptPath: 'draft/scripts/agg.py',
        scriptSha256: scriptSha,
        l1InputHash: l1Hash,
        sha256: contentSha,
      }

      const first = projectExperimentResultTable({
        experimentObjectId: 'exp-uuid-1',
        resultTable,
        dataBytes,
        slotLabel: 'Tab.1',
        headlineFinding: 'Sparse-v2 improves throughput by 42.5%',
        decimals: 1,
        highlightBest: true,
        baselineRowId: 'row-1',
        bestRowId: 'row-2',
        columnMeta: [
          { key: 'method', label: 'Method' },
          { key: 'throughput', label: 'Throughput' },
        ],
      })
      const second = projectExperimentResultTable({
        experimentObjectId: 'exp-uuid-1',
        resultTable,
        dataBytes,
        slotLabel: 'Tab.1',
        headlineFinding: 'Sparse-v2 improves throughput by 42.5%',
        decimals: 1,
        highlightBest: true,
        baselineRowId: 'row-1',
        bestRowId: 'row-2',
        columnMeta: [
          { key: 'method', label: 'Method' },
          { key: 'throughput', label: 'Throughput' },
        ],
      })

      expect(first).toEqual(second)
      expect(first).toMatchObject({
        schemaVersion: 1,
        kind: 'summary_table',
        sourceMode: 'script_generated',
        slotLabel: 'Tab.1',
        headlineFinding: 'Sparse-v2 improves throughput by 42.5%',
        captionDraft: {
          title: 'Main Benchmark',
          footnotes: '来源运行：run-1, run-2',
        },
        presentation: {
          decimals: 1,
          highlightBest: true,
          baselineRowId: 'row-1',
          bestRowId: 'row-2',
        },
        provenance: {
          sourceKind: 'experiment',
          sourceObjectId: 'exp-uuid-1',
          sourceRunIds: ['run-1', 'run-2'],
          generatedByScriptPath: 'draft/scripts/agg.py',
          scriptSha256: scriptSha,
          l1InputHash: l1Hash,
          contentSha256: contentSha,
        },
      })
      expect(first.columns).toEqual([
        { key: 'method', label: 'Method', role: 'group' },
        { key: 'throughput', label: 'Throughput', unit: 'tok/s', role: 'metric' },
        { key: 'p_value', label: 'p_value', role: 'p_value' },
        { key: 'notes', label: 'notes', role: 'meta' },
      ])
      expect(first.rows).toEqual([
        {
          id: 'row-1',
          label: 'Dense, baseline',
          values: {
            method: 'Dense, baseline',
            throughput: '100.0',
            p_value: '1.000',
            notes: 'baseline "v1"',
          },
        },
        {
          id: 'row-2',
          label: 'Sparse-v2',
          values: {
            method: 'Sparse-v2',
            throughput: '142.5',
            p_value: '0.003',
            notes: 'best',
          },
        },
      ])
    })

    it('deterministically projects JSON tables (both array and { rows }) and preserves existingTable presentation', () => {
      const jsonBytes = Buffer.from(
        JSON.stringify({
          rows: [
            { config: 'k=32', acc: 0.88, meta: { tag: 'a' } },
            { config: 'k=64', acc: 0.91, meta: null },
          ],
        }),
        'utf8',
      )
      const scriptSha = sha256('sweep.py')
      const l1Hash = sha256('raw-sweep')
      const resultTable: ExperimentDocument['resultTables'][number] = {
        tableId: 'tbl-sweep',
        title: 'Parameter Sweep',
        kind: 'parameter_sweep',
        filePath: 'draft/results/sweep.json',
        format: 'json',
        rowCount: 2,
        columns: [
          { name: 'config', role: 'group' },
          { name: 'acc', unit: '%', role: 'y_metric' },
        ],
        sourceRunIds: ['run-sweep'],
        generatedByScriptPath: 'draft/scripts/sweep.py',
        scriptSha256: scriptSha,
        l1InputHash: l1Hash,
        sha256: sha256(jsonBytes),
      }

      const existingTable: TableDocument = {
        schemaVersion: 1,
        kind: 'parameter_sweep',
        sourceMode: 'script_generated',
        slotLabel: 'Tab.2',
        headlineFinding: 'Curated finding preserved',
        captionDraft: { title: 'Edited Title', footnotes: 'Edited footnote' },
        presentation: { decimals: 3, highlightBest: true, baselineRowId: 'row-1', bestRowId: 'row-2' },
        provenance: {
          sourceKind: 'experiment',
          sourceObjectId: 'exp-uuid-1',
          sourceRunIds: ['run-sweep'],
          generatedByScriptPath: 'draft/scripts/sweep.py',
          scriptSha256: scriptSha,
          l1InputHash: l1Hash,
          contentSha256: sha256('old-json'),
        },
        columns: [
          { key: 'config', label: 'Block Size', role: 'group' },
          { key: 'acc', label: 'Accuracy', unit: '%', role: 'metric' },
          { key: 'meta', label: 'Metadata', role: 'meta' },
        ],
        rows: [],
      }

      const projected = projectExperimentResultTable({
        experimentObjectId: 'exp-uuid-1',
        resultTable,
        dataBytes: jsonBytes,
        existingTable,
      })

      expect(projected.kind).toBe('parameter_sweep')
      expect(projected.slotLabel).toBe('Tab.2')
      expect(projected.headlineFinding).toBe('Curated finding preserved')
      expect(projected.captionDraft).toEqual({ title: 'Edited Title', footnotes: 'Edited footnote' })
      expect(projected.presentation).toEqual({
        decimals: 3,
        highlightBest: true,
        baselineRowId: 'row-1',
        bestRowId: 'row-2',
      })
      expect(projected.columns).toEqual([
        { key: 'config', label: 'Block Size', role: 'group' },
        { key: 'acc', label: 'Accuracy', unit: '%', role: 'metric' },
        { key: 'meta', label: 'Metadata', role: 'meta' },
      ])
      expect(projected.rows).toEqual([
        { id: 'row-1', label: 'k=32', values: { config: 'k=32', acc: '0.88', meta: '{"tag":"a"}' } },
        { id: 'row-2', label: 'k=64', values: { config: 'k=64', acc: '0.91', meta: '' } },
      ])

      const emptyArrayBytes = Buffer.from('[]', 'utf8')
      const emptyProjected = projectExperimentResultTable({
        experimentObjectId: 'exp-uuid-1',
        resultTable: { ...resultTable, rowCount: 0, sha256: sha256(emptyArrayBytes) },
        dataBytes: emptyArrayBytes,
      })
      expect(emptyProjected.columns.map(c => c.key)).toEqual(['config', 'acc'])
      expect(emptyProjected.rows).toEqual([])
    })

    it('rejects SHA-256 mismatch, parquet format, and malformed CSV/JSON', () => {
      const csvBytes = Buffer.from('a,b\n1,2\n', 'utf8')
      const baseEntry: ExperimentDocument['resultTables'][number] = {
        tableId: 'tbl-err',
        title: 'Err',
        kind: 'summary_table',
        filePath: 'draft/results/err.csv',
        format: 'csv',
        rowCount: 1,
        columns: [],
        sourceRunIds: [],
        l1InputHash: sha256(''),
        sha256: sha256(csvBytes),
      }

      expect(() =>
        projectExperimentResultTable({
          experimentObjectId: 'exp-1',
          resultTable: baseEntry,
          dataBytes: Buffer.from('a,b\n1,999\n', 'utf8'),
        }),
      ).toThrowError(expect.objectContaining({ code: 'INVALID_EXPERIMENT_EVIDENCE' }))

      const parquetBytes = Buffer.from('PAR1', 'utf8')
      expect(() =>
        projectExperimentResultTable({
          experimentObjectId: 'exp-1',
          resultTable: { ...baseEntry, format: 'parquet', sha256: sha256(parquetBytes) },
          dataBytes: parquetBytes,
        }),
      ).toThrowError(expect.objectContaining({ code: 'INVALID_EXPERIMENT_EVIDENCE' }))

      const malformedJson = Buffer.from('{bad-json', 'utf8')
      expect(() =>
        projectExperimentResultTable({
          experimentObjectId: 'exp-1',
          resultTable: { ...baseEntry, format: 'json', sha256: sha256(malformedJson) },
          dataBytes: malformedJson,
        }),
      ).toThrowError(expect.objectContaining({ code: 'INVALID_EXPERIMENT_EVIDENCE' }))
    })
  })

  describe('materializeExperimentResultTable', () => {
    it('creates a table object, sets tableObjectId, adds derives edge, and refreshes script_generated values via allowTableValues guard', async () => {
      const { ws, topicId } = await setupWorkspaceEnv()
      const expShell = await ws.createObject('experiment', topicId, { title: 'Attention Exp' })
      const rawBytes = Buffer.from('raw-trace-v1', 'utf8')
      const rawSha = sha256(rawBytes)
      const csvV1 = 'method,throughput\nDense,100\nSparse,140\n'
      const scriptV1 = 'print("v1")\n'

      let rev = expShell.draftRevision
      rev = (await ws.objects.writeAsset(expShell.id, 'raw-r1.bin', rawBytes, rev)).draftRevision
      rev = (await ws.objects.writeDraft(expShell.id, 'results/main.csv', csvV1, rev)).draftRevision
      rev = (await ws.objects.writeDraft(expShell.id, 'scripts/agg.py', scriptV1, rev)).draftRevision

      const expDoc = makeExperimentDoc({ runs: [makeRun('run-1', rawSha)] })
      rev = (await ws.objects.writeStructuredDoc(expShell.id, 'experiment', expDoc, rev)).draftRevision

      const first = await materializeExperimentResultTable(ws, {
        experimentObjectId: expShell.id,
        expectedExperimentDraftRevision: rev,
        tableId: 'tbl-main',
        title: 'Main Latency Table',
        filePath: 'draft/results/main.csv',
        format: 'csv',
        sourceRunIds: ['run-1'],
        generatedByScriptPath: 'draft/scripts/agg.py',
        slotLabel: 'Tab.1',
        decimals: 1,
        highlightBest: true,
        bestRowId: 'row-2',
      })

      expect(first.createdTableObject).toBe(true)
      expect(first.tableId).toBe('tbl-main')
      expect(first.experimentDraftRevision).toBe(rev + 1)
      expect(first.tableDocument.sourceMode).toBe('script_generated')
      expect(first.tableDocument.provenance).toMatchObject({
        sourceKind: 'experiment',
        sourceObjectId: expShell.id,
        sourceRunIds: ['run-1'],
        generatedByScriptPath: 'draft/scripts/agg.py',
        scriptSha256: sha256(scriptV1),
        l1InputHash: sha256(rawSha),
        contentSha256: sha256(csvV1),
      })
      expect(first.body).toMatchObject({
        kind: 'summary_table',
        sourceMode: 'script_generated',
        slotLabel: 'Tab.1',
        rowCount: 2,
        colCount: 2,
        hasScriptProvenance: true,
      })

      const persistedExp = validateObjectDocument(
        'experiment',
        JSON.parse(await ws.objects.read(expShell.id, 'experiment.json')),
      )
      expect(persistedExp.resultTables[0]?.tableObjectId).toBe(first.tableObjectId)

      const persistedTable = validateObjectDocument(
        'table',
        JSON.parse(await ws.objects.read(first.tableObjectId, 'table.json')),
      )
      expect(persistedTable.rows[1]?.values.throughput).toBe('140')

      const snapshot = ws.topicObjectSnapshot(topicId)
      expect(snapshot.objectEdges).toContainEqual(expect.objectContaining({
        fromObjectId: expShell.id,
        toObjectId: first.tableObjectId,
        relation: 'derives',
        createdInTopicId: topicId,
      }))

      // Direct writeStructuredDoc without allowTableValues guard must fail on script_generated numeric values
      await expect(
        ws.objects.writeStructuredDoc(
          first.tableObjectId,
          'table',
          {
            ...persistedTable,
            rows: persistedTable.rows.map((r, i) => (i === 1 ? { ...r, values: { ...r.values, throughput: '999' } } : r)),
          },
          first.tableDraftRevision,
        ),
      ).rejects.toMatchObject({ code: 'TABLE_VALUES_READONLY' })

      // Updating presentation/captionDraft without changing values IS allowed directly
      const styled = await ws.objects.writeStructuredDoc(
        first.tableObjectId,
        'table',
        {
          ...persistedTable,
          captionDraft: { ...persistedTable.captionDraft, title: 'Styled Title' },
          presentation: { ...persistedTable.presentation, decimals: 3 },
        },
        first.tableDraftRevision,
      )

      // Update underlying CSV + script and refresh via materializeExperimentResultTable (allowTableValues: true)
      const csvV2 = 'method,throughput\nDense,100\nSparse,165\n'
      const scriptV2 = 'print("v2")\n'
      let nextExpRev = first.experimentDraftRevision
      nextExpRev = (await ws.objects.writeDraft(expShell.id, 'results/main.csv', csvV2, nextExpRev)).draftRevision
      nextExpRev = (await ws.objects.writeDraft(expShell.id, 'scripts/agg.py', scriptV2, nextExpRev)).draftRevision

      const refreshed = await materializeExperimentResultTable(ws, {
        experimentObjectId: expShell.id,
        expectedExperimentDraftRevision: nextExpRev,
        tableId: 'tbl-main',
        expectedTableDraftRevision: styled.draftRevision,
      })

      expect(refreshed.createdTableObject).toBe(false)
      expect(refreshed.tableObjectId).toBe(first.tableObjectId)
      expect(refreshed.tableDraftRevision).toBe(styled.draftRevision + 1)
      expect(refreshed.tableDocument.captionDraft.title).toBe('Styled Title')
      expect(refreshed.tableDocument.presentation.decimals).toBe(3)
      expect(refreshed.tableDocument.rows[1]?.values.throughput).toBe('165')
      expect(refreshed.tableDocument.provenance.scriptSha256).toBe(sha256(scriptV2))
      expect(refreshed.tableDocument.provenance.contentSha256).toBe(sha256(csvV2))

      // No duplicate derives edges created on refresh
      const derivesEdges = ws.topicObjectSnapshot(topicId).objectEdges.filter(
        e => e.fromObjectId === expShell.id && e.toObjectId === first.tableObjectId && e.relation === 'derives',
      )
      expect(derivesEdges).toHaveLength(1)
    })

    it('refuses to overwrite manual_entry, survey_extracted, mismatched source experiment, or conflicting tableObjectId', async () => {
      const { ws, topicId } = await setupWorkspaceEnv()
      const expA = await ws.createObject('experiment', topicId, { title: 'Exp A' })
      const expB = await ws.createObject('experiment', topicId, { title: 'Exp B' })

      const csv = 'k,v\nx,1\n'
      let revA = expA.draftRevision
      revA = (await ws.objects.writeDraft(expA.id, 'results/t.csv', csv, revA)).draftRevision
      revA = (await ws.objects.writeStructuredDoc(expA.id, 'experiment', makeExperimentDoc(), revA)).draftRevision

      // 1. Refuse manual_entry target table
      const manualTable = await ws.createObject('table', topicId, { title: 'Manual Table' })
      const manualDoc: TableDocument = {
        schemaVersion: 1,
        kind: 'summary_table',
        sourceMode: 'manual_entry',
        headlineFinding: 'Manual numbers',
        captionDraft: { title: 'Manual', footnotes: '' },
        presentation: { decimals: 2, highlightBest: false },
        provenance: { sourceKind: 'manual', sourceRunIds: [] },
        columns: [{ key: 'k', label: 'k', role: 'group' }, { key: 'v', label: 'v', role: 'metric' }],
        rows: [{ id: 'row-1', label: 'x', values: { k: 'x', v: '1' } }],
      }
      await ws.objects.writeStructuredDoc(manualTable.id, 'table', manualDoc, manualTable.draftRevision)

      await expect(
        materializeExperimentResultTable(ws, {
          experimentObjectId: expA.id,
          expectedExperimentDraftRevision: revA,
          tableId: 'tbl-1',
          tableObjectId: manualTable.id,
          filePath: 'draft/results/t.csv',
        }),
      ).rejects.toMatchObject({ code: 'TABLE_SOURCE_MODE_MISMATCH' })

      // 2. Refuse survey_extracted target table
      const surveyTable = await ws.createObject('table', topicId, { title: 'Survey Table' })
      await ws.objects.writeStructuredDoc(
        surveyTable.id,
        'table',
        { ...manualDoc, kind: 'literature_comparison', sourceMode: 'survey_extracted', provenance: { sourceKind: 'survey', sourceRunIds: [] } },
        surveyTable.draftRevision,
      )
      await expect(
        materializeExperimentResultTable(ws, {
          experimentObjectId: expA.id,
          expectedExperimentDraftRevision: revA,
          tableId: 'tbl-1',
          tableObjectId: surveyTable.id,
          filePath: 'draft/results/t.csv',
        }),
      ).rejects.toMatchObject({ code: 'TABLE_SOURCE_MODE_MISMATCH' })

      // 3. Refuse script_generated table owned by a different experiment
      const ownedByB = await ws.createObject('table', topicId, { title: 'Exp B Table' })
      await ws.objects.writeStructuredDoc(
        ownedByB.id,
        'table',
        {
          ...manualDoc,
          sourceMode: 'script_generated',
          provenance: {
            sourceKind: 'experiment',
            sourceObjectId: expB.id,
            sourceRunIds: [],
            l1InputHash: sha256(''),
            contentSha256: sha256(csv),
          },
        },
        ownedByB.draftRevision,
        undefined,
        Object.assign(() => {}, { allowTableValues: true as const }),
      )
      await expect(
        materializeExperimentResultTable(ws, {
          experimentObjectId: expA.id,
          expectedExperimentDraftRevision: revA,
          tableId: 'tbl-1',
          tableObjectId: ownedByB.id,
          filePath: 'draft/results/t.csv',
        }),
      ).rejects.toMatchObject({ code: 'TABLE_SOURCE_MISMATCH' })

      // 4. Materialize cleanly then refuse rebinding to another tableObjectId
      const created = await materializeExperimentResultTable(ws, {
        experimentObjectId: expA.id,
        expectedExperimentDraftRevision: revA,
        tableId: 'tbl-bound',
        filePath: 'draft/results/t.csv',
      })
      const otherTable = await ws.createObject('table', topicId, { title: 'Other Table' })
      await expect(
        materializeExperimentResultTable(ws, {
          experimentObjectId: expA.id,
          expectedExperimentDraftRevision: created.experimentDraftRevision,
          tableId: 'tbl-bound',
          tableObjectId: otherTable.id,
        }),
      ).rejects.toMatchObject({ code: 'TABLE_OBJECT_CONFLICT' })
    })

    it('preserves backward compatibility when resultTables[].tableObjectId is unset and propagates AbortError', async () => {
      const { ws, topicId } = await setupWorkspaceEnv()
      const exp = await ws.createObject('experiment', topicId, { title: 'Legacy Exp' })
      const csv = 'arm,score\nctrl,0.50\ntreat,0.75\n'

      let rev = exp.draftRevision
      rev = (await ws.objects.writeDraft(exp.id, 'results/legacy.csv', csv, rev)).draftRevision

      // Legacy experiment.json where resultTables[0] omits tableObjectId
      const legacyDoc = makeExperimentDoc({
        resultTables: [
          {
            tableId: 'legacy-tbl',
            title: 'Legacy Results',
            kind: 'summary_table',
            filePath: 'draft/results/legacy.csv',
            format: 'csv',
            rowCount: 2,
            columns: [{ name: 'arm', role: 'group' }, { name: 'score', role: 'y_metric' }],
            sourceRunIds: [],
            l1InputHash: sha256(''),
            sha256: sha256(csv),
          },
        ],
      })
      expect(() => validateObjectDocument('experiment', legacyDoc)).not.toThrow()
      rev = (await ws.objects.writeStructuredDoc(exp.id, 'experiment', legacyDoc, rev)).draftRevision

      // Re-registering legacy table without tableObjectId preserves unset field cleanly
      const reRegistered = await transformExperiment(
        'register_result_table',
        legacyDoc,
        {
          table: {
            tableId: 'legacy-tbl',
            title: 'Legacy Results',
            kind: 'summary_table',
            filePath: 'draft/results/legacy.csv',
            format: 'csv',
            sourceRunIds: [],
          },
        },
        async () => Buffer.from(csv, 'utf8'),
      )
      expect(reRegistered.resultTables[0]?.tableObjectId).toBeUndefined()

      // Aborted signal must propagate AbortError without mutating workspace
      const aborted = new AbortController()
      aborted.abort()
      await expect(
        materializeExperimentResultTable(
          ws,
          {
            experimentObjectId: exp.id,
            expectedExperimentDraftRevision: rev,
            tableId: 'legacy-tbl',
          },
          aborted.signal,
        ),
      ).rejects.toMatchObject({ name: 'AbortError' })

      // Non-aborted call materializes the legacy entry into a first-class table and backfills tableObjectId
      const materialized = await materializeExperimentResultTable(ws, {
        experimentObjectId: exp.id,
        expectedExperimentDraftRevision: rev,
        tableId: 'legacy-tbl',
      })
      expect(materialized.createdTableObject).toBe(true)
      expect(materialized.tableDocument.rows).toHaveLength(2)

      // Subsequent transformExperiment('register_result_table') preserves linked tableObjectId
      const expAfter = validateObjectDocument(
        'experiment',
        JSON.parse(await ws.objects.read(exp.id, 'experiment.json')),
      )
      const keptLink = await transformExperiment(
        'register_result_table',
        expAfter,
        {
          table: {
            tableId: 'legacy-tbl',
            title: 'Legacy Results Updated',
            kind: 'summary_table',
            filePath: 'draft/results/legacy.csv',
            format: 'csv',
            sourceRunIds: [],
          },
        },
        async () => Buffer.from(csv, 'utf8'),
      )
      expect(keptLink.resultTables[0]?.tableObjectId).toBe(materialized.tableObjectId)
    })
  })

  describe('werden_experiment_aggregate_table tool & fiber.dispose() cleanup', () => {
    it('executes aggregate tool with provenance, rejects unauthorized callers/stale revisions, and cleans up on fiber.dispose()', async () => {
      const { ctx, ws, expFiber, sessionId, refereeSessionId, topicId } = await setupWorkspaceEnv()

      // Plugin registration check before dispose
      const expDomain = ctx.werdenAgents.listDomains().find(d => d.presetId === 'werden-experiment')
      expect(expDomain).toBeDefined()
      const registeredTool = expDomain!.tools.find(t => t.name === 'werden_experiment_aggregate_table')
      expect(registeredTool).toBeDefined()
      expect(ctx.get('werdenExperimentRunner')).toBeDefined()

      const expObj = await ws.createObject('experiment', topicId, { title: 'Tool Aggregate Exp' })
      const csv = 'model,f1\nBase,0.72\nOurs,0.84\n'
      const script = 'compute_f1()\n'
      let rev = expObj.draftRevision
      rev = (await ws.objects.writeDraft(expObj.id, 'results/f1.csv', csv, rev)).draftRevision
      rev = (await ws.objects.writeDraft(expObj.id, 'scripts/f1.py', script, rev)).draftRevision
      rev = (await ws.objects.writeStructuredDoc(expObj.id, 'experiment', makeExperimentDoc(), rev)).draftRevision

      const tool = aggregateTableTool(ctx)

      // Invalid decimals rejected as ToolArgsError
      await expect(
        tool.execute(
          {
            objectId: expObj.id,
            expectedDraftRevision: rev,
            tableId: 'tbl-f1',
            filePath: 'draft/results/f1.csv',
            decimals: 4,
          } as never,
          makeToolExec(sessionId),
        ),
      ).rejects.toMatchObject({ name: 'ToolArgsError' })

      // Referee role cannot call aggregate tool
      await expect(
        tool.execute(
          {
            objectId: expObj.id,
            expectedDraftRevision: rev,
            tableId: 'tbl-f1',
            filePath: 'draft/results/f1.csv',
          },
          makeToolExec(refereeSessionId),
        ),
      ).rejects.toMatchObject({ name: 'ToolArgsError' })

      // Stale revision throws VERSION_CONFLICT
      await expect(
        tool.execute(
          {
            objectId: expObj.id,
            expectedDraftRevision: rev - 1,
            tableId: 'tbl-f1',
            filePath: 'draft/results/f1.csv',
          },
          makeToolExec(sessionId),
        ),
      ).rejects.toMatchObject({ code: 'VERSION_CONFLICT' })

      // Valid execution creates table object + deliverable presentationMeta
      const result = (await tool.execute(
        {
          objectId: expObj.id,
          expectedDraftRevision: rev,
          tableId: 'tbl-f1',
          title: 'F1 Summary',
          filePath: 'draft/results/f1.csv',
          generatedByScriptPath: 'draft/scripts/f1.py',
          slotLabel: 'Tab.3',
          decimals: 2,
          highlightBest: true,
        },
        makeToolExec(sessionId),
      )) as {
        experimentObjectId: string
        experimentDraftRevision: number
        tableId: string
        tableObjectId: string
        tableDraftRevision: number
        createdTableObject: boolean
        title: string
        body: Record<string, unknown>
      }

      expect(result).toMatchObject({
        experimentObjectId: expObj.id,
        experimentDraftRevision: rev + 1,
        tableId: 'tbl-f1',
        createdTableObject: true,
        title: 'F1 Summary',
        body: {
          kind: 'summary_table',
          sourceMode: 'script_generated',
          slotLabel: 'Tab.3',
          rowCount: 2,
          colCount: 2,
          hasScriptProvenance: true,
        },
      })

      const meta = tool.output.presentationMeta?.(
        { objectId: expObj.id, expectedDraftRevision: rev, tableId: 'tbl-f1' },
        result,
      )
      expect(meta).toMatchObject({
        kind: 'artifact',
        deliverable: true,
        deliverableKind: 'table',
        address: `werden:table/${result.tableObjectId}`,
        objectId: result.tableObjectId,
        experimentObjectId: expObj.id,
        tableId: 'tbl-f1',
        title: 'F1 Summary',
      })

      const inspectedTable = await ws.objects.inspect(result.tableObjectId)
      expect(inspectedTable.provenance).toMatchObject({
        topicId,
        sessionId,
        agentId: 'werden-experiment',
        turnSeq: 1,
      })

      // Disposing experiment plugin fiber cleans up domain & runner service with zero remnants
      await expFiber.dispose()
      expect(ctx.werdenAgents.listDomains().find(d => d.presetId === 'werden-experiment')).toBeUndefined()
      expect(ctx.werdenAgents.listDomains().find(d => d.presetId === 'werden-audit-referee')).toBeUndefined()
      expect(ctx.get('werdenExperimentRunner')).toBeUndefined()
    })
  })
})
