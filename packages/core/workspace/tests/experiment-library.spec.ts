import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import { afterEach, describe, expect, it } from 'vitest'
import * as workspacePlugin from '../src/index.ts'

const roots: string[] = []

function tempRoot(): string {
  const dir = mkdtempSync(join(tmpdir(), 'werden-exp-ws-'))
  roots.push(dir)
  return dir
}

afterEach(() => {
  while (roots.length > 0) {
    rmSync(roots.pop()!, { recursive: true, force: true })
  }
})

describe('SqlExperimentStore', () => {
  it('validates live vs unanchored provenance, computes landscape & compare deltas, and reanchors on re-parse', async () => {
    const dataRoot = tempRoot()
    const ctx = new Context()
    const fiber = ctx.plugin(workspacePlugin, { dataRoot })
    await fiber.await()

    const ws = ctx.werdenWorkspace
    ws.upsertTopic({ id: 't1', slug: 'slam', title: '3DGS SLAM', phase: 'experimenting', updatedAt: 1 })
    const paper = ws.paperCatalog.import(
      {
        source: 'arxiv',
        sourceId: '2502.00010',
        title: 'MotionGS SLAM Benchmark',
        authors: ['Zhang'],
        year: 2025,
        doi: null,
        arxiv: '2502.00010',
        pmid: null,
        url: 'https://arxiv.org/abs/2502.00010',
      },
      't1',
    )

    ws.evidence.saveParse({
      paperId: paper.paperId,
      parseId: 'exp-parse-1',
      quality: 'layout',
      blocks: [
        { kind: 'text', page: 7, bbox: null, text: 'On Replica, MotionGS achieves 36.42 dB PSNR and 0.42 cm ATE RMSE.' },
      ],
    })
    ws.textLibrary.saveSentences('exp-parse-1', 'exp-chk-1', [
      {
        sentenceId: 'exp-sent-1',
        paperId: paper.paperId,
        parseId: 'exp-parse-1',
        documentChecksum: 'exp-chk-1',
        blockId: 'b1',
        page: 7,
        rects: null,
        charStart: 0,
        charEnd: 65,
        originalText: 'On Replica, MotionGS achieves 36.42 dB PSNR and 0.42 cm ATE RMSE.',
        mappingMethod: 'intl-segmenter',
      },
    ])

    // Reject live entry with mismatched quote or invalid publishedYm
    expect(() =>
      ws.experimentLibrary.upsert({
        paperId: paper.paperId,
        parseId: 'exp-parse-1',
        sentenceId: 'exp-sent-1',
        documentChecksum: 'exp-chk-1',
        sentenceQuote: 'Altered quote',
        provenanceStatus: 'live',
        publishedYm: '2025-02',
        taskDomain: '3DGS SLAM',
        methodName: 'MotionGS',
        dataset: 'Replica',
        metrics: [{ metricName: 'PSNR', value: 36.42, unit: 'dB', direction: 'higher_better' }],
      }),
    ).toThrow(/逐字一致/)

    expect(() =>
      ws.experimentLibrary.upsert({
        sentenceQuote: 'Preprint claims 37.1 dB PSNR.',
        provenanceStatus: 'unanchored',
        publishedYm: '2025/03',
        methodName: 'FastGS',
        dataset: 'Replica',
        metrics: [{ metricName: 'PSNR', value: 37.1, direction: 'higher_better' }],
        unanchoredReason: 'arXiv pre-print without PDF',
        sourceUrl: 'https://arxiv.org/abs/2503.99999',
      }),
    ).toThrow(/YYYY-MM/)

    expect(() =>
      ws.experimentLibrary.upsert({
        sentenceQuote: 'Preprint claims 37.1 dB PSNR.',
        provenanceStatus: 'unanchored',
        publishedYm: '2025-03',
        methodName: 'FastGS',
        dataset: 'Replica',
        metrics: [{ metricName: 'PSNR', value: 37.1, direction: 'higher_better' }],
      }),
    ).toThrow(/unanchoredReason/)

    const liveEntry = ws.experimentLibrary.upsert({
      entryId: 'exp-live-1',
      paperId: paper.paperId,
      parseId: 'exp-parse-1',
      sentenceId: 'exp-sent-1',
      documentChecksum: 'exp-chk-1',
      sentenceQuote: 'On Replica, MotionGS achieves 36.42 dB PSNR and 0.42 cm ATE RMSE.',
      provenanceStatus: 'live',
      publishedYm: '2025-02',
      taskDomain: '3DGS SLAM',
      methodName: 'MotionGS',
      dataset: 'Replica',
      setting: 'RGB-D 8 scenes',
      metrics: [
        { metricName: 'PSNR', value: 36.42, unit: 'dB', direction: 'higher_better' },
        { metricName: 'ATE RMSE', value: 0.42, unit: 'cm', direction: 'lower_better' },
      ],
      tags: ['核心基线', 'RGB-D'],
      conclusionZh: 'MotionGS 在 Replica 上渲染 PSNR 达 36.42 dB，轨迹误差 0.42 cm。',
    })
    expect(liveEntry.page).toBe(7)
    expect(liveEntry.topicIds).toEqual(['t1'])

    const preprintEntry = ws.experimentLibrary.upsert({
      entryId: 'exp-preprint-1',
      sentenceQuote: 'Our arXiv pre-print achieves 37.10 dB PSNR on Replica.',
      provenanceStatus: 'unanchored',
      unanchoredReason: '最新预印本尚无本地 PDF',
      sourceCitation: 'FastGS (arXiv 2025-03)',
      sourceUrl: 'https://arxiv.org/abs/2503.99999',
      publishedYm: '2025-03',
      taskDomain: '3DGS SLAM',
      methodName: 'FastGS',
      dataset: 'Replica',
      setting: 'RGB-D 8 scenes',
      metrics: [
        { metricName: 'PSNR', value: 37.1, unit: 'dB', direction: 'higher_better' },
        { metricName: 'ATE RMSE', value: 0.39, unit: 'cm', direction: 'lower_better' },
      ],
      tags: ['最新预印本'],
      conclusionZh: 'FastGS 预印本报告更高渲染 PSNR。',
    })
    expect(preprintEntry.provenanceStatus).toBe('unanchored')

    // Tag update & search
    ws.experimentLibrary.updateTags('exp-live-1', ['核心基线', '答辩对照'])
    expect(ws.experimentLibrary.list({ tag: '答辩对照', metricName: 'PSNR' }).map(e => e.entryId)).toEqual(['exp-live-1'])
    expect(ws.experimentLibrary.list({ query: 'FastGS' }).map(e => e.entryId)).toEqual(['exp-preprint-1'])

    // Landscape summary
    const landscape = ws.experimentLibrary.landscape({ taskDomain: '3DGS SLAM' })
    expect(landscape.totalEntries).toBe(2)
    expect(landscape.domains[0]?.datasets[0]?.latestYm).toBe('2025-03')
    const psnrTop = landscape.domains[0]?.datasets[0]?.topMetrics.find(m => m.metricName === 'PSNR')
    const ateTop = landscape.domains[0]?.datasets[0]?.topMetrics.find(m => m.metricName === 'ATE RMSE')
    expect(psnrTop?.bestValue).toBe(37.1)
    expect(ateTop?.bestValue).toBe(0.39)

    // Compare against baselines
    const rows = ws.experimentLibrary.compare({
      myMethodName: 'MySLAM-v2',
      dataset: 'Replica',
      myMetrics: [
        { metricName: 'PSNR', value: 37.84, unit: 'dB', direction: 'higher_better' },
        { metricName: 'ATE RMSE', value: 0.35, unit: 'cm', direction: 'lower_better' },
      ],
    })
    expect(rows).toHaveLength(2)
    const vsMotion = rows.find(r => r.entryId === 'exp-live-1')!
    expect(vsMotion.deltas[0]).toMatchObject({ metricName: 'PSNR', formattedDelta: '+1.42', outcome: 'win', badge: '↑' })
    expect(vsMotion.deltas[1]).toMatchObject({ metricName: 'ATE RMSE', formattedDelta: '-0.07', outcome: 'win', badge: '↓' })

    // Re-parse reanchors live entry and leaves unanchored untouched
    ws.evidence.saveParse({
      paperId: paper.paperId,
      parseId: 'exp-parse-2',
      quality: 'layout',
      blocks: [
        { kind: 'text', page: 8, bbox: null, text: 'On Replica, MotionGS achieves 36.42 dB PSNR and 0.42 cm ATE RMSE.' },
      ],
    })
    ws.textLibrary.saveSentences('exp-parse-2', 'exp-chk-2', [
      {
        sentenceId: 'exp-sent-2',
        paperId: paper.paperId,
        parseId: 'exp-parse-2',
        documentChecksum: 'exp-chk-2',
        blockId: 'b2',
        page: 8,
        rects: null,
        charStart: 15,
        charEnd: 80,
        originalText: 'On Replica, MotionGS achieves 36.42 dB PSNR and 0.42 cm ATE RMSE.',
        mappingMethod: 'intl-segmenter',
      },
    ])
    const reanchor = ws.experimentLibrary.reanchorAfterParse(paper.paperId, 'exp-parse-2')
    expect(reanchor.reanchored).toBe(1)
    expect(reanchor.stale).toBe(0)
    expect(ws.experimentLibrary.get('exp-live-1')?.sentenceId).toBe('exp-sent-2')
    expect(ws.experimentLibrary.get('exp-live-1')?.page).toBe(8)
    expect(ws.experimentLibrary.get('exp-preprint-1')?.provenanceStatus).toBe('unanchored')

    await fiber.dispose()
    await ctx.fiber.dispose()
  })
})
