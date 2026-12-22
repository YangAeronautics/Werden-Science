import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { Context } from '@deepseek-ai/cordis'
import * as workspace from '@werden-science/dsh-workspace'
import { SqlExperimentV2Store } from '@werden-science/dsh-workspace'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  DEFAULT_EXP_V2_LLM_TIMEOUT_MS,
  filterSectionSentences,
  parseTableStructureFromAnchor,
  runExperimentV2Pipeline,
  scanNumericCellCandidates,
} from '../src/experiment-v2-pipeline.ts'

const roots: string[] = []
const dbs: DatabaseSync[] = []

function makeEnv(): { root: string; db: DatabaseSync; store: SqlExperimentV2Store } {
  const root = mkdtempSync(join(tmpdir(), 'werden-exp-v2-pipe-'))
  roots.push(root)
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
  `)
  const tx = <T>(body: () => T): T => {
    db.exec('BEGIN')
    try {
      const r = body()
      db.exec('COMMIT')
      return r
    } catch (e) {
      db.exec('ROLLBACK')
      throw e
    }
  }
  return { root, db, store: new SqlExperimentV2Store(db, tx) }
}

afterEach(() => {
  while (dbs.length > 0) dbs.pop()!.close()
  while (roots.length > 0) rmSync(roots.pop()!, { recursive: true, force: true })
})

const COMPLEX_TABLE_HTML = `Table 1. Quantitative benchmark on Replica.
<table>
  <tr><th rowspan="2">Method</th><th colspan="2">Replica</th><th rowspan="2">FPS</th></tr>
  <tr><th>PSNR ↑</th><th>ATE RMSE (m)</th></tr>
  <tr><td>NICE-SLAM</td><td>24.40</td><td>0.019</td><td>1.2</td></tr>
  <tr><td>MotionGS</td><td>**36.42** ± 0.12</td><td>0.0042</td><td>95</td></tr>
</table>
Notes: Evaluated on 8 scenes.`

describe('experiment-v2-pipeline', () => {
  it('expands HTML rowspan/colspan headers and scans numeric candidates deterministically', () => {
    const parsed = parseTableStructureFromAnchor({ text: COMPLEX_TABLE_HTML })
    expect(parsed).not.toBeNull()
    expect(parsed?.method).toBe('mineru_html')
    expect(parsed?.gridQuality).toBe('high')
    expect(parsed?.headerRows).toBe(2)
    expect(parsed?.colHeaderPaths.get(1)).toEqual(['Replica', 'PSNR ↑'])
    expect(parsed?.colHeaderPaths.get(2)).toEqual(['Replica', 'ATE RMSE (m)'])
    expect(parsed?.colHeaderPaths.get(3)).toEqual(['FPS'])

    const cands = scanNumericCellCandidates(parsed!)
    const motionPsnr = cands.find(c => c.rowHeader === 'MotionGS' && c.c === 1)
    expect(motionPsnr).toMatchObject({
      r: 3,
      c: 1,
      parsedValue: 36.42,
      parsedStd: 0.12,
      rawText: '**36.42** ± 0.12',
    })

    const mdParsed = parseTableStructureFromAnchor({
      text: 'Table 2. Text grid\n| Method | PSNR |\n| --- | --- |\n| Baseline | 31.2 |',
    })
    expect(mdParsed?.method).toBe('cell_grid')
    expect(mdParsed?.gridQuality).toBe('low')
  })

  it('runs S1-S5 with global text LLM (refs only, no LLM numbers), separates paper_explicit vs general_knowledge derivation, excludes References, and enforces hardware gates', async () => {
    const { root, db, store } = makeEnv()
    const ctx = new Context()
    await ctx.plugin(workspace, { dataRoot: root }).await()
    try {
      const ws = ctx.werdenWorkspace
      ws.upsertTopic({ id: 't1', slug: 'slam', title: 'SLAM', phase: 'experimenting', updatedAt: 1 })
      const paper = ws.paperCatalog.import(
        {
          source: 'arxiv', sourceId: '2504.00042', title: 'MotionGS: Dynamic 3D Gaussian SLAM',
          authors: ['Li'], year: 2025, doi: null, arxiv: '2504.00042', pmid: null, url: 'https://arxiv.org/abs/2504.00042',
        },
        't1',
      )
      ws.evidence.saveParse({
        paperId: paper.paperId,
        parseId: 'p-v2-1',
        quality: 'layout',
        blocks: [
          { kind: 'text', page: 3, bbox: null, text: '3. Method' },
          { kind: 'text', page: 3, bbox: null, text: 'MotionGS uses a sparse 3D Gaussian map with learning rate 1e-3 on 1x RTX 4090.' },
          { kind: 'text', page: 5, bbox: null, text: '4. Experiments' },
          { kind: 'text', page: 5, bbox: null, text: 'We compute PSNR as the per-scene average over 8 Replica RGB-D scenes using the official script.' },
          { kind: 'table', page: 6, bbox: null, text: COMPLEX_TABLE_HTML },
          { kind: 'text', page: 9, bbox: null, text: 'References' },
          { kind: 'text', page: 9, bbox: null, text: 'RefPaper reports PSNR = 99.9 dB on Replica.' },
        ],
      })
      const savedSents = ws.textLibrary.saveSentences('p-v2-1', 'chk-v2-1', [
        { sentenceId: 's-h1', paperId: paper.paperId, parseId: 'p-v2-1', documentChecksum: 'chk-v2-1', blockId: 'b1', page: 3, rects: null, charStart: 0, charEnd: 9, originalText: '3. Method', mappingMethod: 'intl-segmenter' },
        { sentenceId: 's-m1', paperId: paper.paperId, parseId: 'p-v2-1', documentChecksum: 'chk-v2-1', blockId: 'b2', page: 3, rects: null, charStart: 20, charEnd: 98, originalText: 'MotionGS uses a sparse 3D Gaussian map with learning rate 1e-3 on 1x RTX 4090.', mappingMethod: 'intl-segmenter' },
        { sentenceId: 's-h2', paperId: paper.paperId, parseId: 'p-v2-1', documentChecksum: 'chk-v2-1', blockId: 'b3', page: 5, rects: null, charStart: 120, charEnd: 134, originalText: '4. Experiments', mappingMethod: 'intl-segmenter' },
        { sentenceId: 's-e1', paperId: paper.paperId, parseId: 'p-v2-1', documentChecksum: 'chk-v2-1', blockId: 'b4', page: 5, rects: null, charStart: 150, charEnd: 245, originalText: 'We compute PSNR as the per-scene average over 8 Replica RGB-D scenes using the official script.', mappingMethod: 'intl-segmenter' },
        { sentenceId: 's-ref-h', paperId: paper.paperId, parseId: 'p-v2-1', documentChecksum: 'chk-v2-1', blockId: 'b6', page: 9, rects: null, charStart: 300, charEnd: 310, originalText: 'References', mappingMethod: 'intl-segmenter' },
        { sentenceId: 's-ref-1', paperId: paper.paperId, parseId: 'p-v2-1', documentChecksum: 'chk-v2-1', blockId: 'b7', page: 9, rects: null, charStart: 320, charEnd: 363, originalText: 'RefPaper reports PSNR = 99.9 dB on Replica.', mappingMethod: 'intl-segmenter' },
      ])
      for (const s of savedSents) {
        db.prepare('INSERT INTO paper_sentences VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)').run(
          s.sentenceId, s.paperId, s.parseId, s.blockId, s.page, s.charStart, s.charEnd, s.documentChecksum, JSON.stringify(s),
        )
      }
      expect(filterSectionSentences(savedSents).map(s => s.sentenceId)).not.toContain('s-ref-1')

      let callCount = 0
      const mockFetch: typeof fetch = async () => {
        callCount += 1
        if (callCount === 1) {
          return Response.json({
            choices: [{
              message: {
                content: JSON.stringify({
                  tables: [{
                    tableIndex: 0,
                    conditions: { split: '8-scene', modality: 'RGB-D', hardware: '1x RTX 4090' },
                    columns: [
                      { c: 1, dataset: 'Replica', metricKey: 'psnr', unit: 'dB' },
                      { c: 2, dataset: 'Replica', metricKey: 'ate_rmse', unit: 'm' },
                      { c: 3, dataset: 'Replica', metricKey: 'fps', unit: 'FPS' },
                    ],
                    rows: [
                      { r: 2, methodName: 'NICE-SLAM', isProposed: false, runKind: 'main' },
                      { r: 3, methodName: 'MotionGS', isProposed: true, runKind: 'main' },
                    ],
                  }],
                }),
              },
            }],
          })
        }
        return Response.json({
          choices: [{
            message: {
              content: JSON.stringify({
                methodName: 'MotionGS',
                archSummaryZh: '稀疏三维高斯建图与实时位姿优化',
                components: [{ role: 'map', name: 'Sparse 3DGS', src: 'explicit', sentenceId: 's-m1' }],
                hyperparams: [{ key: 'lr', label: '学习率', raw: '1e-3', num: 0.001, src: 'explicit', sentenceId: 's-m1' }],
                methodSentenceIds: ['s-m1', 'hallucinated-id'],
                conditions: { split: '8-scene', modality: 'RGB-D', hardware: '1x RTX 4090' },
                metricDerivations: [
                  { metricKey: 'psnr', zhSummary: '8 场景 RGB-D 均值', aggregation: 'per-scene average over 8 scenes', evalProtocol: 'official script', evidenceSentenceIds: ['s-e1'] },
                  { metricKey: 'ate_rmse', zhSummary: '伪造出处应被拒绝', evidenceSentenceIds: ['non-existent-id'] },
                ],
              }),
            },
          }],
        })
      }

      const res = await runExperimentV2Pipeline({
        ctx,
        ws,
        store,
        paperId: paper.paperId,
        parseId: 'p-v2-1',
        fetch: mockFetch,
        llmOptions: {
          globalSelection: { provider: 'deepseek', model: 'deepseek-chat' },
          globalApiKey: 'test-deepseek-key',
          globalEndpoint: 'https://api.deepseek.com/v1',
        },
      })

      expect(res.extractionMode).toBe('llm')
      expect(res.degraded).toBe(false)
      expect(res.tablesSaved).toBe(1)
      expect(res.metricsSaved).toBe(6)
      // Hallucinated 99.9 from References must never be ingested
      expect(res.metrics.some(m => m.rawValue === 99.9)).toBe(false)

      const motionMethod = store.listMethods(paper.paperId).find(m => m.name === 'MotionGS')!
      expect(motionMethod.profileLevel).toBe('rich')
      expect(motionMethod.methodSentenceIds).toEqual(['s-m1'])

      // Verify paper_explicit vs general_knowledge derivation & hardware hard gate
      const cmp = store.compareCrossPaper({
        dataset: 'Replica',
        runKind: 'main',
        ours: {
          methodName: 'Ours', dataset: 'Replica', split: '8-scene', modality: 'RGB-D', hardware: '1x A100',
          metrics: [
            { metricKey: 'psnr', value: 37.0, unit: 'dB' },
            { metricKey: 'ate_rmse', value: 0.3, unit: 'cm' },
            { metricKey: 'fps', value: 110, unit: 'FPS' },
          ],
        },
      })
      const motionRow = cmp.rows.find(r => r.method.name === 'MotionGS')!
      expect(motionRow.cells.psnr?.metric.canonicalValue).toBe(36.42)
      expect(motionRow.cells.psnr?.metric.derivation?.source).toBe('paper_explicit')
      expect(motionRow.cells.psnr?.comparability?.status).toBe('comparable_with_warning')
      expect(motionRow.cells.psnr?.delta).toBe(0.58)
      expect(motionRow.cells.ate_rmse?.metric.canonicalValue).toBe(0.42)
      expect(motionRow.cells.ate_rmse?.metric.canonicalUnit).toBe('cm')
      // Hallucinated derivation sentenceId was dropped -> falls back to general_knowledge
      expect(motionRow.cells.ate_rmse?.metric.derivation?.source).toBe('general_knowledge')
      // Efficiency metric FPS blocked by RTX 4090 vs A100 hardware mismatch
      expect(motionRow.cells.fps?.comparability?.status).toBe('not_comparable')
      expect(motionRow.cells.fps?.delta).toBeNull()
    } finally {
      await ctx.fiber.dispose()
    }
  })

  it('degrades explicitly to offline mode with name_only profiles when no LLM is configured', async () => {
    const { root, store } = makeEnv()
    const ctx = new Context()
    await ctx.plugin(workspace, { dataRoot: root }).await()
    const prevEnv: Record<string, string | undefined> = {}
    const envKeys = [
      'WERDEN_LLM_API_KEY', 'VISION_API_KEY', 'DEEPSEEK_API_KEY', 'OPENAI_API_KEY',
      'ANTHROPIC_API_KEY', 'GEMINI_API_KEY', 'GOOGLE_API_KEY', 'OPENROUTER_API_KEY',
      'DASHSCOPE_API_KEY', 'QWEN_API_KEY', 'ZHIPU_API_KEY', 'BIGMODEL_API_KEY', 'SILICONFLOW_API_KEY',
    ]
    for (const k of envKeys) {
      prevEnv[k] = process.env[k]
      delete process.env[k]
    }
    try {
      const ws = ctx.werdenWorkspace
      ws.upsertTopic({ id: 't2', slug: 'offline', title: 'Offline', phase: 'experimenting', updatedAt: 1 })
      const paper = ws.paperCatalog.import(
        {
          source: 'arxiv', sourceId: '2505.00011', title: 'OfflineGS: Table Test',
          authors: ['Wang'], year: 2025, doi: null, arxiv: '2505.00011', pmid: null, url: 'https://arxiv.org/abs/2505.00011',
        },
        't2',
      )
      ws.evidence.saveParse({
        paperId: paper.paperId,
        parseId: 'p-off-1',
        quality: 'layout',
        blocks: [{ kind: 'table', page: 4, bbox: null, text: COMPLEX_TABLE_HTML }],
      })

      const res = await runExperimentV2Pipeline({ ctx, ws, store, paperId: paper.paperId, parseId: 'p-off-1' })
      expect(res.extractionMode).toBe('offline')
      expect(res.degraded).toBe(true)
      expect(res.degradedReason).toBe('NO_MODEL_CONFIGURED')
      expect(res.metricsSaved).toBe(6)
      expect(res.metrics.find(m => m.metricKey === 'ate_rmse' && m.rawValue === 0.0042)?.canonicalValue).toBe(0.42)
      expect(res.methods.every(m => m.profileLevel === 'name_only' && m.archSummaryZh === '')).toBe(true)
      expect(res.runs.every(r => r.runKind === 'other' && r.extractionMode === 'offline' && r.hardware === '')).toBe(true)
    } finally {
      for (const k of envKeys) {
        if (prevEnv[k] === undefined) delete process.env[k]
        else process.env[k] = prevEnv[k]
      }
      await ctx.fiber.dispose()
    }
  })

  it('degrades cleanly to offline extraction on per-request LLM timeout without aborting the parent signal', async () => {
    expect(DEFAULT_EXP_V2_LLM_TIMEOUT_MS).toBe(45_000)
    const { root, store } = makeEnv()
    const ctx = new Context()
    await ctx.plugin(workspace, { dataRoot: root }).await()
    try {
      const ws = ctx.werdenWorkspace
      ws.upsertTopic({ id: 't3', slug: 'timeout', title: 'Timeout', phase: 'experimenting', updatedAt: 1 })
      const paper = ws.paperCatalog.import(
        {
          source: 'arxiv', sourceId: '2505.00099', title: 'TimeoutGS: Table Fallback',
          authors: ['Chen'], year: 2025, doi: null, arxiv: '2505.00099', pmid: null, url: '',
        },
        't3',
      )
      ws.evidence.saveParse({
        paperId: paper.paperId,
        parseId: 'p-timeout-1',
        quality: 'layout',
        blocks: [{ kind: 'table', page: 4, bbox: null, text: COMPLEX_TABLE_HTML }],
      })
      const hangingFetch = vi.fn<typeof fetch>((_input, init) => new Promise((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => reject(init.signal?.reason ?? new DOMException('timeout', 'TimeoutError')), { once: true })
      }))
      const parent = new AbortController()
      const started = Date.now()
      const res = await runExperimentV2Pipeline({
        ctx,
        ws,
        store,
        paperId: paper.paperId,
        parseId: 'p-timeout-1',
        fetch: hangingFetch,
        llmTimeoutMs: 40,
        signal: parent.signal,
        llmOptions: {
          globalSelection: { provider: 'deepseek', model: 'deepseek-chat' },
          globalApiKey: 'test-deepseek-key',
          globalEndpoint: 'https://api.deepseek.com/v1',
        },
      })
      expect(Date.now() - started).toBeLessThan(5_000)
      expect(parent.signal.aborted).toBe(false)
      expect(hangingFetch).toHaveBeenCalledTimes(1)
      expect(res.extractionMode).toBe('offline')
      expect(res.degraded).toBe(true)
      expect(res.degradedReason).toBe('LLM_REQUEST_TIMEOUT')
      expect(res.metricsSaved).toBe(6)
    } finally {
      await ctx.fiber.dispose()
    }
  })
})
