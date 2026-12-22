import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it } from 'vitest'
import { SqlExperimentV2Store } from '../src/experiment-v2-store.ts'

const dbs: DatabaseSync[] = []

function openTestStore(): { db: DatabaseSync; store: SqlExperimentV2Store } {
  const db = new DatabaseSync(':memory:')
  dbs.push(db)
  db.exec(`
    PRAGMA foreign_keys = ON;
    CREATE TABLE paper_sentences (
      sentence_id TEXT PRIMARY KEY,
      paper_id TEXT NOT NULL,
      parse_id TEXT NOT NULL,
      block_id TEXT NOT NULL,
      page INTEGER,
      char_start INTEGER NOT NULL,
      char_end INTEGER NOT NULL,
      document_checksum TEXT NOT NULL,
      doc TEXT NOT NULL
    );
    CREATE TABLE experiment_entries (
      entry_id TEXT PRIMARY KEY,
      paper_id TEXT NOT NULL,
      parse_id TEXT NOT NULL,
      sentence_id TEXT NOT NULL,
      task_domain TEXT NOT NULL,
      dataset TEXT NOT NULL,
      published_ym TEXT NOT NULL,
      updated_at INTEGER NOT NULL,
      doc TEXT NOT NULL
    );
  `)
  const tx = <T>(body: () => T): T => {
    db.exec('BEGIN')
    try {
      const result = body()
      db.exec('COMMIT')
      return result
    } catch (err) {
      db.exec('ROLLBACK')
      throw err
    }
  }
  return { db, store: new SqlExperimentV2Store(db, tx) }
}

afterEach(() => {
  while (dbs.length > 0) dbs.pop()!.close()
})

describe('SqlExperimentV2Store', () => {
  it('creates all 6 V2+ tables and seeds built-in metric registry', () => {
    const { db, store } = openTestStore()
    const tables = (db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as { name: string }[]).map(r => r.name)
    expect(tables).toEqual(
      expect.arrayContaining(['table_structures', 'evidence', 'exp_methods', 'exp_runs', 'exp_metrics', 'metric_registry']),
    )
    expect(store.listMetricRegistry().length).toBeGreaterThanOrEqual(13)
    expect(store.resolveMetricRegistry('ATE RMSE')?.canonicalUnit).toBe('cm')
    expect(store.resolveMetricRegistry('VRAM')?.category).toBe('efficiency')
  })

  it('enforces table_cell and sentence hard provenance and rejects fabricated numbers or relative gains', () => {
    const { db, store } = openTestStore()
    const table = store.saveTableStructure({
      paperId: 'p1',
      parseId: 'parse-1',
      docChecksum: 'chk-1',
      page: 6,
      caption: 'Table 1. Quantitative results on Replica.',
      method: 'mineru_html',
      headerRows: 1,
      gridQuality: 'high',
      figureMaterialId: 'fig-tbl-1',
      cells: [
        { r: 0, c: 0, rs: 1, cs: 1, text: 'Method' },
        { r: 0, c: 1, rs: 1, cs: 1, text: 'PSNR' },
        { r: 1, c: 0, rs: 1, cs: 1, text: 'MotionGS' },
        { r: 1, c: 1, rs: 1, cs: 1, text: '**36.42** ± 0.15' },
      ],
    })
    const cellEv = store.saveEvidence({
      paperId: 'p1',
      kind: 'table_cell',
      docChecksum: 'chk-1',
      status: 'live',
      tableId: table.tableId,
      r: 1,
      c: 1,
      rowHeader: 'MotionGS',
      colHeaderPath: ['Replica', 'PSNR'],
      rawText: '**36.42** ± 0.15',
    })

    db.prepare('INSERT INTO paper_sentences VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)').run(
      'sent-gain', 'p1', 'parse-1', 'b1', 6, 0, 42, 'chk-1',
      JSON.stringify({ originalText: 'Our 3DGS method improves by 3 dB in Table 3.' }),
    )
    db.prepare('INSERT INTO paper_sentences VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)').run(
      'sent-abs', 'p1', 'parse-1', 'b2', 6, 0, 56, 'chk-1',
      JSON.stringify({ originalText: 'On Replica, MotionGS runs at 0.12 m ATE RMSE and 85 FPS.' }),
    )
    const gainEv = store.saveEvidence({
      paperId: 'p1', kind: 'sentence', docChecksum: 'chk-1', status: 'live',
      sentenceId: 'sent-gain', rawText: 'Our 3DGS method improves by 3 dB in Table 3.',
    })
    const absEv = store.saveEvidence({
      paperId: 'p1', kind: 'sentence', docChecksum: 'chk-1', status: 'live',
      sentenceId: 'sent-abs', rawText: 'On Replica, MotionGS runs at 0.12 m ATE RMSE and 85 FPS.',
    })

    const m = store.upsertMethod({ paperId: 'p1', name: 'MotionGS', isProposed: true, archSummaryZh: '动态 3D 高斯建图骨架' })
    const run = store.upsertRun({
      paperId: 'p1', methodId: m.methodId, runKind: 'main', dataset: 'Replica',
      split: '8-scene', modality: 'RGB-D', hardware: '1x RTX 4090', extractionMode: 'llm', publishedYm: '2025-02',
    })

    // Auto metric without evidence is rejected
    expect(() => store.upsertMetric({ runId: run.runId, metricKey: 'psnr', rawValue: 36.42, rawUnit: 'dB' })).toThrow(/evidenceId/)
    // Mismatched table cell number is rejected
    expect(() => store.upsertMetric({ runId: run.runId, metricKey: 'psnr', rawValue: 37.9, rawUnit: 'dB', evidenceId: cellEv.evidenceId })).toThrow(/不一致/)
    // Relative gain sentence is rejected
    expect(() => store.upsertMetric({ runId: run.runId, metricKey: 'psnr', rawValue: 3, rawUnit: 'dB', evidenceId: gainEv.evidenceId })).toThrow(/相对增量/)
    // Incompatible unit (SSIM in %) is rejected
    expect(() => store.upsertMetric({ runId: run.runId, metricKey: 'ssim', rawValue: 36.42, rawUnit: '%', evidenceId: cellEv.evidenceId })).toThrow(/不接受单位/)

    // Valid table_cell and sentence metrics pass & canonicalize
    const psnr = store.upsertMetric({
      runId: run.runId, metricKey: 'psnr', rawValue: 36.42, rawUnit: 'dB', std: 0.15, evidenceId: cellEv.evidenceId,
      derivation: { source: 'paper_explicit', zhSummary: '8 场景 RGB 渲染均值', evalProtocol: 'Replica official script', evidenceSentenceIds: ['sent-abs'] },
    })
    const ate = store.upsertMetric({
      runId: run.runId, metricKey: 'ATE RMSE', rawValue: 0.12, rawUnit: 'm', evidenceId: absEv.evidenceId,
    })
    expect(psnr.verified).toBe('exact')
    expect(psnr.derivation?.source).toBe('paper_explicit')
    expect(ate.canonicalValue).toBe(12)
    expect(ate.canonicalUnit).toBe('cm')
  })

  it('computes cross-paper compare with Ours, enforces 5/6 hard gates, aggregates recipes, reanchors and tracks legacy papers', () => {
    const { db, store } = openTestStore()
    const t1 = store.saveTableStructure({
      paperId: 'p1', parseId: 'parse-1', docChecksum: 'chk-1', page: 5,
      caption: 'Table 1. Replica results', method: 'mineru_html', headerRows: 1, gridQuality: 'high',
      cells: [
        { r: 0, c: 0, rs: 1, cs: 1, text: 'Method' },
        { r: 1, c: 0, rs: 1, cs: 1, text: 'AlphaGS' },
        { r: 1, c: 1, rs: 1, cs: 1, text: '35.0' },
        { r: 1, c: 2, rs: 1, cs: 1, text: '90' },
        { r: 1, c: 3, rs: 1, cs: 1, text: '14.2' },
      ],
    })
    const evPsnr = store.saveEvidence({ paperId: 'p1', kind: 'table_cell', docChecksum: 'chk-1', status: 'live', tableId: t1.tableId, r: 1, c: 1, rowHeader: 'AlphaGS', rawText: '35.0' })
    const evFps = store.saveEvidence({ paperId: 'p1', kind: 'table_cell', docChecksum: 'chk-1', status: 'live', tableId: t1.tableId, r: 1, c: 2, rowHeader: 'AlphaGS', rawText: '90' })
    const evParams = store.saveEvidence({ paperId: 'p1', kind: 'table_cell', docChecksum: 'chk-1', status: 'live', tableId: t1.tableId, r: 1, c: 3, rowHeader: 'AlphaGS', rawText: '14.2' })

    const m1 = store.upsertMethod({
      paperId: 'p1', name: 'AlphaGS', isProposed: true, archSummaryZh: '稀疏高斯表达与关键帧跟踪',
      components: [{ role: 'mapper', name: 'Sparse 3DGS', src: 'explicit' }],
      hyperparams: [{ key: 'lr', label: '学习率', raw: '1e-3', num: 0.001, src: 'explicit' }],
      archFigureId: 'fig-arch-1', methodSentenceIds: ['s-m1'],
    })
    const runMain = store.upsertRun({
      paperId: 'p1', methodId: m1.methodId, runKind: 'main', dataset: 'Replica',
      split: '8-scene', modality: 'RGB-D', hardware: '1x RTX 3090', extractionMode: 'llm', publishedYm: '2025-01',
    })
    const runAbl = store.upsertRun({
      paperId: 'p1', methodId: m1.methodId, runKind: 'ablation', variantLabel: 'w/o depth reg',
      dataset: 'Replica', split: '8-scene', modality: 'RGB-D', hardware: '1x RTX 3090', extractionMode: 'manual', publishedYm: '2025-01',
    })
    store.upsertMetric({ runId: runMain.runId, metricKey: 'psnr', rawValue: 35.0, rawUnit: 'dB', evidenceId: evPsnr.evidenceId })
    store.upsertMetric({ runId: runMain.runId, metricKey: 'fps', rawValue: 90, rawUnit: 'FPS', evidenceId: evFps.evidenceId })
    store.upsertMetric({ runId: runMain.runId, metricKey: 'params', rawValue: 14.2, rawUnit: 'M', evidenceId: evParams.evidenceId })
    store.upsertMetric({ runId: runAbl.runId, metricKey: 'psnr', rawValue: 33.4, rawUnit: 'dB' })

    // Compare Ours on RTX 4090 vs AlphaGS on RTX 3090:
    // PSNR (accuracy, 5 gates): comparable_with_warning -> computes delta (+1.5, win)
    // FPS (efficiency, 6 gates): hardware mismatch -> not_comparable (delta null!)
    // Params (neutral): comparable_with_warning -> computes delta, outcome strictly neutral
    const cmp = store.compareCrossPaper({
      dataset: 'Replica',
      runKind: 'main',
      ours: {
        methodName: 'Ours', dataset: 'Replica', split: '8-scene', modality: 'RGB-D', hardware: '1x RTX 4090',
        metrics: [
          { metricKey: 'psnr', value: 36.5, unit: 'dB' },
          { metricKey: 'fps', value: 120, unit: 'FPS' },
          { metricKey: 'params', value: 18.0, unit: 'M' },
        ],
      },
    })
    const row = cmp.rows[0]!
    expect(row.cells.psnr?.comparability?.status).toBe('comparable_with_warning')
    expect(row.cells.psnr?.delta).toBe(1.5)
    expect(row.cells.psnr?.outcome).toBe('win')
    expect(row.cells.psnr?.metric.derivation?.source).toBe('general_knowledge')
    expect(row.cells.fps?.comparability?.status).toBe('not_comparable')
    expect(row.cells.fps?.delta).toBeNull()
    expect(row.cells.fps?.outcome).toBe('not_comparable')
    expect(row.cells.params?.outcome).toBe('neutral')

    // Method recipe aggregates mainRuns and ablationRuns
    const recipes = store.listMethodRecipes('p1')
    expect(recipes).toHaveLength(1)
    expect(recipes[0]?.mainRuns).toHaveLength(1)
    expect(recipes[0]?.ablationRuns).toHaveLength(1)
    expect(recipes[0]?.method.archFigureId).toBe('fig-arch-1')

    // Re-parse without matching table marks evidence stale and blocks delta computation
    const reanchor = store.reanchorForPaper('p1', 'parse-2')
    expect(reanchor.staleCount).toBe(3)
    const cmpAfterStale = store.compareCrossPaper({
      dataset: 'Replica', runKind: 'main', metricKeys: ['psnr'],
      ours: { methodName: 'Ours', dataset: 'Replica', split: '8-scene', modality: 'RGB-D', hardware: '1x RTX 3090', metrics: [{ metricKey: 'psnr', value: 36.5, unit: 'dB' }] },
    })
    expect(cmpAfterStale.rows[0]?.cells.psnr?.comparability?.status).toBe('not_comparable')
    expect(cmpAfterStale.rows[0]?.cells.psnr?.delta).toBeNull()

    // Legacy migration summary detects old experiment_entries not yet in V2
    db.prepare('INSERT INTO experiment_entries VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)').run(
      'old-e1', 'p-legacy', 'p-old', 's-old', 'SLAM', 'Replica', '2024-05', 1, '{}',
    )
    const legacy = store.getLegacyMigrationSummary()
    expect(legacy.legacyEntryCount).toBe(1)
    expect(legacy.legacyPendingPaperIds).toEqual(['p-legacy'])
    expect(legacy.v2ReadyPaperIds).toEqual(['p1'])
    store.markPaperMigrationStatus('p1', 'legacy_pending')
    expect(store.getMethod(m1.methodId)?.migrationStatus).toBe('legacy_pending')
  })
})
