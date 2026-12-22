import { awaitParsedPaper } from './parse-fixtures.ts'
import { ParseJobQueue } from '../src/parse-job-queue.ts'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import type { ToolRunContext } from '@deepseek-ai/dsh-tools'
import * as workspace from '@werden-science/dsh-workspace'
import { strToU8, zipSync } from 'fflate'
import { describe, expect, it } from 'vitest'
import { extractExperimentEntries } from '../src/experiment-extractor.ts'
import { experimentTools } from '../src/experiment-tools.ts'
import { parseTools } from '../src/parse-tools.ts'

function quantPdf(): Buffer {
  const lines = [
    'BT /F1 12 Tf 40 900 Td (On Replica, RTG-SLAM achieves PSNR = 34.5 dB and LPIPS = 0.041 at 125 FPS.) Tj ET',
    'BT /F1 12 Tf 40 860 Td (On TUM-RGBD, our method reaches ATE RMSE of 1.2 cm with lower memory.) Tj ET',
  ]
  const stream = lines.join('\n')
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Count 1 /Kids [3 0 R] >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 1000 1000] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ]
  let body = '%PDF-1.4\n'
  const offsets = [0]
  for (const [i, obj] of objects.entries()) {
    offsets.push(body.length)
    body += `${i + 1} 0 obj\n${obj}\nendobj\n`
  }
  const xref = body.length
  body +=
    'xref\n0 6\n0000000000 65535 f \n' +
    offsets
      .slice(1)
      .map(n => `${String(n).padStart(10, '0')} 00000 n \n`)
      .join('') +
    `trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`
  return Buffer.from(body)
}

function quantMineruZip(): Buffer {
  const contentList = [
    {
      type: 'text',
      page_idx: 0,
      text: 'On Replica, RTG-SLAM achieves PSNR = 34.5 dB and LPIPS = 0.041 at 125 FPS.',
    },
    {
      type: 'table',
      page_idx: 0,
      bbox: [50, 500, 900, 820],
      table_caption: ['Table 1. Quantitative results on Replica benchmark.'],
      table_body:
        '<table><tr><th>Method</th><th>PSNR</th><th>LPIPS</th><th>FPS</th></tr><tr><td>NICE-SLAM</td><td>24.4</td><td>0.23</td><td>1.2</td></tr><tr><td>SplaTAM</td><td>34.1</td><td>0.10</td><td>4.5</td></tr></table>',
    },
  ]
  return Buffer.from(
    zipSync({
      'doc/full.md': strToU8(
        'On Replica, RTG-SLAM achieves PSNR = 34.5 dB and LPIPS = 0.041 at 125 FPS.\n\nTable 1.',
      ),
      'doc/paper_content_list.json': strToU8(JSON.stringify(contentList)),
    }),
  )
}

describe('R3 experiment library extraction, provenance, re-anchoring, and tools pipeline', () => {
  it('auto-extracts structured metrics with live sentence provenance on parse and supports list/upsert', async () => {
    const root = mkdtempSync(join(tmpdir(), 'werden-exp-pipe-'))
    const ctx = new Context()
    const mockFetch: typeof fetch = async (input, init) => {
      const url = String(input)
      if (init?.method === 'POST') {
        return Response.json({
          code: 0,
          data: { batch_id: 'exp-b1', file_urls: ['https://oss.aliyuncs.com/upload'] },
        })
      }
      if (init?.method === 'PUT') return new Response(null)
      if (url.endsWith('/exp-b1')) {
        return Response.json({
          code: 0,
          data: {
            extract_result: [
              {
                state: 'done',
                full_zip_url: 'https://oss.aliyuncs.com/result.zip',
                markdown_url: 'https://oss.aliyuncs.com/result.zip',
              },
            ],
          },
        })
      }
      return new Response(Uint8Array.from(quantMineruZip()))
    }

    try {
      ctx.provide('credentials', {
        describe: async () => ({ configured: true }),
        resolve: async () => ({ value: 'mineru-token' }),
      })
      await ctx.plugin(workspace, { dataRoot: root }).await()
      const ws = ctx.werdenWorkspace
      ws.upsertTopic({ id: 't-exp', slug: 'exp-lab', title: 'Exp Lab', phase: 'experimenting', updatedAt: 1 })
      ws.bindSession({
        sessionId: 'sess-exp',
        topicId: 't-exp',
        presetId: 'werden-literature',
        title: 'Lit Session',
      })
      const paper = ws.paperCatalog.import(
        {
          source: 'arxiv',
          sourceId: '2503.00009',
          title: 'RTG-SLAM: High-Speed 3D Gaussian SLAM',
          doi: null,
          pmid: null,
          arxiv: '2503.00009',
          authors: ['Peng Z.'],
          year: 2025,
          url: 'https://arxiv.org/abs/2503.00009',
        },
        't-exp',
      )

      writeFileSync(join(root, 'quant.pdf'), quantPdf())
      const parseOptions = { importDirectory: root, fetch: mockFetch }
      const queue = new ParseJobQueue(ctx, ws, parseOptions)
      ctx.effect(() => () => queue.dispose())
      const pTools = parseTools(ctx, parseOptions, queue)
      const eTools = experimentTools(ctx)
      const exec: ToolRunContext = { agent: { id: 'sess-exp' }, signal: new AbortController().signal }
      const runParse = (name: string, args: Record<string, unknown>) =>
        pTools.find(t => t.name === name)!.execute(args as never, exec)
      const runExp = (name: string, args: Record<string, unknown>) =>
        eTools.find(t => t.name === name)!.execute(args as never, exec)

      await runParse('werden_paper_fetch_fulltext', { paperId: paper.paperId, filename: 'quant.pdf' })
      const parse1 = (await awaitParsedPaper(runParse, paper.paperId)) as { parseId: string }

      const listed = (await runExp('werden_experiment_list', { dataset: 'Replica' })) as {
        entries: {
          entryId: string
          methodName: string
          dataset: string
          publishedYm: string
          sentenceId: string
          sentenceQuote: string
          provenanceStatus: string
          metrics: { metricName: string; value: number; direction: string }[]
        }[]
      }
      const card = (name: string, value: unknown) => eTools.find(t => t.name === name)!.output.presentationMeta!({} as never, value as never)
      expect(card('werden_experiment_list', listed)).toMatchObject({ totalHits: listed.entries.length, deliverable: false })
      expect(card('werden_experiment_list', await runExp('werden_experiment_list', { dataset: 'absent-dataset' }))).toMatchObject({ totalHits: 0, deliverable: false })
      expect(listed.entries.length).toBeGreaterThanOrEqual(2)
      const rtg = listed.entries.find(e => e.methodName === 'RTG-SLAM')
      expect(rtg).toBeDefined()
      expect(rtg?.provenanceStatus).toBe('live')
      expect(ws.textLibrary.getSentence(rtg!.sentenceId)?.originalText).toBe(rtg!.sentenceQuote)
      expect(rtg?.sentenceQuote).toContain('RTG-SLAM')
      expect(rtg?.sentenceQuote).toContain('34.5')
      expect(rtg?.metrics).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ metricName: 'PSNR', value: 34.5 }),
          expect.objectContaining({ metricName: 'LPIPS', value: 0.041 }),
          expect.objectContaining({ metricName: 'FPS', value: 125 }),
        ]),
      )

      // NICE-SLAM must bind strictly to its own table block text containing NICE-SLAM & 24.4, never RTG-SLAM prose
      const nice = listed.entries.find(e => e.methodName === 'NICE-SLAM')
      expect(nice).toBeDefined()
      expect(nice?.publishedYm).toBe('2025-03')
      expect(nice?.provenanceStatus).toBe('live')
      expect(ws.textLibrary.getSentence(nice!.sentenceId)?.originalText).toBe(nice!.sentenceQuote)
      expect(nice?.sentenceQuote).not.toContain('RTG-SLAM')
      expect(nice?.sentenceQuote).toContain('NICE-SLAM')
      expect(nice?.sentenceQuote).toContain('24.4')
      expect(nice?.metrics).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ metricName: 'PSNR', value: 24.4 }),
          expect.objectContaining({ metricName: 'LPIPS', value: 0.23 }),
          expect.objectContaining({ metricName: 'FPS', value: 1.2 }),
        ]),
      )

      // Re-parse and ensure anchors update to parse2 cleanly
      const parse2 = (await awaitParsedPaper(runParse, paper.paperId)) as { parseId: string }
      expect(parse2.parseId).not.toBe(parse1.parseId)
      const reExtracted = (await runExp('werden_experiment_extract', { paperId: paper.paperId })) as {
        parseId: string
        count: number
        entries: { entryId: string }[]
      }
      expect(reExtracted.parseId).toBe(parse2.parseId)
      expect(reExtracted.count).toBeGreaterThanOrEqual(2)
      expect(card('werden_experiment_extract', reExtracted)).toMatchObject({ address: `werden:experiment-entry/${reExtracted.entries[0]!.entryId}`, version: null, verifiedCount: 0, deliverableKind: 'material' })
      expect(ws.experimentLibrary.get(rtg!.entryId)?.parseId).toBe(parse2.parseId)
      expect(ws.experimentLibrary.get(rtg!.entryId)?.provenanceStatus).toBe('live')
      expect(ws.experimentLibrary.get(nice!.entryId)?.parseId).toBe(parse2.parseId)
      expect(ws.experimentLibrary.get(nice!.entryId)?.sentenceQuote).not.toContain('RTG-SLAM')

      // Fast unanchored pre-print upsert
      const fastUpsert = (await runExp('werden_experiment_upsert', {
        provenanceStatus: 'unanchored',
        unanchoredReason: 'arXiv 预印本尚未导入全文',
        sourceCitation: 'FastGS-SLAM (arXiv:2506.00001)',
        publishedYm: '2025-06',
        taskDomain: '3D Reconstruction / SLAM',
        methodName: 'FastGS-SLAM',
        dataset: 'Replica',
        setting: 'Main Benchmark',
        sentenceQuote: 'FastGS-SLAM achieves 35.1 dB PSNR on Replica.',
        metrics: [{ metricName: 'PSNR', value: 35.1, unit: 'dB', direction: 'higher_better' }],
        tags: ['Replica', 'Preprint'],
        conclusionZh: '预印本最新方法在 Replica 上刷新 PSNR 至 35.1 dB。',
      })) as { entry: { entryId: string; provenanceStatus: string; publishedYm: string; methodName: string } }
      expect(ws.experimentLibrary.get(fastUpsert.entry.entryId)?.methodName).toBe('FastGS-SLAM')
      expect(card('werden_experiment_upsert', fastUpsert)).toMatchObject({ address: `werden:experiment-entry/${fastUpsert.entry.entryId}`, deliverableKind: 'material', version: null, verifiedCount: 0 })
      expect(fastUpsert.entry).toMatchObject({
        provenanceStatus: 'unanchored',
        publishedYm: '2025-06',
        methodName: 'FastGS-SLAM',
      })
    } finally {
      await ctx.fiber.dispose()
      rmSync(root, { recursive: true, force: true })
    }
  }, 30000)

  it('never fabricates a live sentence anchor from unrelated prose or sentences[0] for table rows', async () => {
    const root = mkdtempSync(join(tmpdir(), 'werden-exp-no-fab-'))
    const ctx = new Context()
    try {
      await ctx.plugin(workspace, { dataRoot: root }).await()
      const ws = ctx.werdenWorkspace
      ws.upsertTopic({ id: 't-nf', slug: 'nf', title: 'No Fab', phase: 'experimenting', updatedAt: 1 })
      const paper = ws.paperCatalog.import(
        {
          source: 'arxiv',
          sourceId: '2505.00077',
          title: 'RTG-SLAM: High-Speed 3D Gaussian SLAM',
          doi: null,
          pmid: null,
          arxiv: '2505.00077',
          authors: ['Peng Z.'],
          year: 2025,
          url: 'https://arxiv.org/abs/2505.00077',
        },
        't-nf',
      )
      ws.evidence.saveParse({
        paperId: paper.paperId,
        parseId: 'p-nf-1',
        quality: 'layout',
        blocks: [
          { kind: 'text', page: 1, bbox: null, text: 'On Replica, RTG-SLAM achieves PSNR = 34.5 dB.' },
          {
            kind: 'table',
            page: 1,
            bbox: null,
            text: '<table><tr><th>Method</th><th>PSNR</th></tr><tr><td>NICE-SLAM</td><td>24.4</td></tr></table>',
          },
        ],
      })
      // Only the RTG-SLAM prose sentence exists in paper_sentences (no table-block sentence)
      ws.textLibrary.saveSentences('p-nf-1', 'chk-nf-1', [
        {
          sentenceId: 'sent-rtg-only',
          paperId: paper.paperId,
          parseId: 'p-nf-1',
          documentChecksum: 'chk-nf-1',
          blockId: 'b-prose',
          page: 1,
          rects: null,
          charStart: 0,
          charEnd: 45,
          originalText: 'On Replica, RTG-SLAM achieves PSNR = 34.5 dB.',
          mappingMethod: 'intl-segmenter',
        },
      ])

      const extracted = extractExperimentEntries(ws, paper.paperId, { parseId: 'p-nf-1' })
      const nice = extracted.entries.find(e => e.methodName === 'NICE-SLAM')
      expect(nice).toBeDefined()
      expect(nice?.provenanceStatus).toBe('unanchored')
      expect(nice?.sentenceQuote).not.toContain('RTG-SLAM')
      expect(nice?.sentenceQuote).not.toContain('34.5')
      expect(nice?.sentenceQuote).toContain('NICE-SLAM')
      expect(nice?.sentenceQuote).toContain('24.4')
      expect(nice?.metrics).toEqual([expect.objectContaining({ metricName: 'PSNR', value: 24.4 })])
    } finally {
      await ctx.fiber.dispose()
      rmSync(root, { recursive: true, force: true })
    }
  })
})
