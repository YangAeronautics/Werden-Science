import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import * as workspace from '@werden-science/dsh-workspace'
import { afterEach, expect, it } from 'vitest'
import { maxPdf, ParseError } from '../src/fulltext.ts'
import { stripOcrDescenderSubTags } from '../src/mineru.ts'
import { extractPdfFrontmatter } from '../src/paper-importer.ts'
import { parsePdf } from '../src/parse-tools.ts'
import { curatePaperTextMaterials } from '../src/text-curator.ts'

function makeMinimalPdf(textLines: readonly string[]): Buffer {
  const stream = textLines
    .map((line, idx) => `BT /F1 12 Tf 60 ${760 - idx * 24} Td (${line.replace(/[()\\]/g, ' ')}) Tj ET`)
    .join('\n')
  const objs = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Count 1 /Kids [3 0 R] >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ]
  let pdf = '%PDF-1.4\n'
  const offsets = [0]
  for (let i = 0; i < objs.length; i++) {
    offsets.push(pdf.length)
    pdf += `${i + 1} 0 obj\n${objs[i]}\nendobj\n`
  }
  const xref = pdf.length
  pdf +=
    'xref\n0 6\n0000000000 65535 f \n' +
    offsets.slice(1).map(n => `${String(n).padStart(10, '0')} 00000 n \n`).join('') +
    `trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`
  return Buffer.from(pdf)
}

const tempDirs: string[] = []

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true, maxRetries: 4, retryDelay: 100 })
  }
})

it('raises maxPdf to 128 MiB and degrades gracefully to pdfjs-basic when MinerU reports FILE_TOO_LARGE', async () => {
  expect(maxPdf).toBeGreaterThanOrEqual(128 * 1024 * 1024)
  const pdf = makeMinimalPdf([
    '3D Gaussian Splatting for Real-Time Radiance Field Rendering',
    'We achieve real-time 1080p rendering at 135 FPS on Mip-NeRF 360.',
  ])
  const res = await parsePdf(
    pdf,
    {
      fetch: async () => {
        throw new ParseError('FILE_TOO_LARGE', '远端文件超过大小限制')
      },
    },
    'dummy-mineru-token',
    new AbortController().signal,
  )
  expect(res.out.extractor).toBe('pdfjs-basic')
  expect(res.reason).toBe('MINERU_FILE_TOO_LARGE')
  expect(res.out.blocks.length).toBeGreaterThan(0)
})

it('prefers arXiv ID and filename year (2024) over stray current-year numbers on Page 1 and filters #In stopword tags', async () => {
  const pdf = makeMinimalPdf([
    'Downloaded in 2026 from mirror archive',
    'arXiv:2401.03890v2 [cs.CV]',
    'A Survey on 3D Gaussian Splatting',
    'In this paper, we review 3DGS methods and SLAM benchmarks in detail.',
  ])
  const meta = await extractPdfFrontmatter(
    pdf,
    'Chen和Wang - 2024 - A survey on 3D gaussian splatting.pdf',
    new AbortController().signal,
  )
  expect(meta.year).toBe(2024)
  expect(meta.arxiv).toBe('2401.03890')

  const root = mkdtempSync(join(tmpdir(), 'werden-lit-tags-'))
  tempDirs.push(root)
  const ctx = new Context()
  try {
    await ctx.plugin(workspace, { dataRoot: root }).await()
    const ws = ctx.werdenWorkspace
    ws.upsertTopic({ id: '3dgs-topic', slug: '3dgs-topic', title: '3DGS', phase: 'surveying', updatedAt: 0 })
    const paper = ws.paperCatalog.import(
      {
        source: 'arxiv',
        sourceId: '2401.03890',
        title: 'A Survey on 3D Gaussian Splatting',
        authors: ['G. Chen', 'W. Wang'],
        year: 2024,
        doi: null,
        arxiv: '2401.03890',
        pmid: null,
        url: 'https://arxiv.org/abs/2401.03890',
      },
      '3dgs-topic',
    )
    ws.evidence.saveParse({
      paperId: paper.paperId,
      parseId: 'p-1',
      sourceSha256: 'a'.repeat(64),
      extractor: 'pdfjs-basic',
      quality: 'text-only',
      blocks: [
        {
          blockId: 'b-1',
          kind: 'text',
          page: 1,
          bbox: null,
          text: 'In this paper, we present a comprehensive survey on 3DGS rendering and SLAM tracking.',
        },
      ],
    })
    const curated = await curatePaperTextMaterials(ws, paper.paperId, { parseId: 'p-1' })
    expect(curated.entries.length).toBeGreaterThan(0)
    for (const entry of curated.entries) {
      expect(entry.topicTags).not.toContain('In')
      expect(entry.topicTags).not.toContain('We')
    }
    expect(stripOcrDescenderSubTags('We achieve hi<sub>g</sub>h-<sub>q</sub>ualit<sub>y</sub> rendering for H<sub>2</sub>O and x<sub>j</sub>.')).toBe(
      'We achieve high-quality rendering for H<sub>2</sub>O and x<sub>j</sub>.',
    )
  } finally {
    await ctx.fiber.dispose()
  }
})
