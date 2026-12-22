import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { crc32 } from 'node:zlib'
import { Context } from '@deepseek-ai/cordis'
import type { ToolRunContext } from '@deepseek-ai/dsh-tools'
import * as agents from '@werden-science/dsh-agents'
import * as workspace from '@werden-science/dsh-workspace'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import * as literature from '../src/index.ts'

function buildStoredZip(files: Readonly<Record<string, Buffer>>): Buffer {
  const localParts: Buffer[] = []
  const centralParts: Buffer[] = []
  let offset = 0
  for (const [name, data] of Object.entries(files)) {
    const nameBuf = Buffer.from(name, 'utf8')
    const crc = crc32(data) >>> 0
    const local = Buffer.alloc(30 + nameBuf.length)
    local.writeUInt32LE(0x04034b50, 0)
    local.writeUInt16LE(20, 4)
    local.writeUInt32LE(crc, 14)
    local.writeUInt32LE(data.length, 18)
    local.writeUInt32LE(data.length, 22)
    local.writeUInt16LE(nameBuf.length, 26)
    nameBuf.copy(local, 30)
    localParts.push(local, data)

    const central = Buffer.alloc(46 + nameBuf.length)
    central.writeUInt32LE(0x02014b50, 0)
    central.writeUInt16LE(20, 4)
    central.writeUInt16LE(20, 6)
    central.writeUInt32LE(crc, 16)
    central.writeUInt32LE(data.length, 20)
    central.writeUInt32LE(data.length, 24)
    central.writeUInt16LE(nameBuf.length, 28)
    central.writeUInt32LE(offset, 42)
    nameBuf.copy(central, 46)
    centralParts.push(central)
    offset += local.length + data.length
  }
  const centralBuf = Buffer.concat(centralParts)
  const eocd = Buffer.alloc(22)
  eocd.writeUInt32LE(0x06054b50, 0)
  eocd.writeUInt16LE(Object.keys(files).length, 8)
  eocd.writeUInt16LE(Object.keys(files).length, 10)
  eocd.writeUInt32LE(centralBuf.length, 12)
  eocd.writeUInt32LE(offset, 16)
  return Buffer.concat([...localParts, centralBuf, eocd])
}

function samplePdf(): Buffer {
  const stream = [
    'BT /F1 14 Tf 120 800 Td (Encoder) Tj ET',
    'BT /F1 14 Tf 320 800 Td (Gaussian) Tj ET',
    'BT /F1 14 Tf 520 800 Td (Decoder) Tj ET',
    'BT /F1 14 Tf 720 800 Td (Rasterizer) Tj ET',
  ].join('\n')
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Count 1 /Kids [3 0 R] >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 1000 1000] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ]
  let body = '%PDF-1.4\n'
  const offsets = [0]
  for (const [idx, obj] of objects.entries()) {
    offsets.push(body.length)
    body += `${idx + 1} 0 obj\n${obj}\nendobj\n`
  }
  const xref = body.length
  body +=
    'xref\n0 6\n0000000000 65535 f \n' +
    offsets.slice(1).map(n => `${String(n).padStart(10, '0')} 00000 n \n`).join('') +
    `trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`
  return Buffer.from(body)
}

function sampleMineruZip(): Buffer {
  const sentences = [
    'Early dense SLAM systems suffer from severe pose drift under rapid camera motion.',
    'Unlike implicit neural fields, explicit 3D Gaussians enable fast tile-based rasterization.',
    'We propose a motion-aware covariance regularizer to suppress outlier Gaussians during tracking.',
    'On Replica, MotionGS achieves 36.42 dB PSNR and 0.42 cm ATE RMSE at 45 fps.',
    'A limitation is higher memory usage when reconstructing city-scale outdoor environments.',
  ]
  const contentList = [
    ...sentences.map((text, idx) => ({
      type: 'text',
      page_idx: 0,
      bbox: [40, 40 + idx * 50, 900, 80 + idx * 50],
      text,
    })),
    {
      type: 'image',
      page_idx: 0,
      bbox: [50, 50, 900, 450],
      img_path: 'images/fig1.png',
      image_caption: ['Fig. 1. MotionGS tracking and mapping pipeline.'],
    },
  ]
  const pngStub = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82])
  return buildStoredZip({
    'doc/full.md': Buffer.from(sentences.join('\n\n'), 'utf8'),
    'doc/paper_content_list.json': Buffer.from(JSON.stringify(contentList), 'utf8'),
    'doc/images/fig1.png': pngStub,
  })
}

describe('LibraryAutoOrganizer background three-library organization', () => {
  beforeEach(() => {
    for (const key of [
      'WERDEN_LLM_API_KEY', 'VISION_API_KEY', 'DEEPSEEK_API_KEY', 'OPENAI_API_KEY', 'MINERU_API_KEY',
      'WERDEN_LLM_BASE_URL', 'VISION_API_BASE', 'DEEPSEEK_API_BASE', 'OPENAI_BASE_URL', 'VISION_MODEL',
    ]) vi.stubEnv(key, undefined)
  })
  afterEach(() => vi.unstubAllEnvs())

  it('automatically scans existing downloaded PDFs and newly fetched PDFs to populate Figure, Text, and Experiment libraries idempotently', async () => {
    const root = mkdtempSync(join(tmpdir(), 'werden-auto-org-'))
    const ctx = new Context()
    let mineruCalls = 0
    const mockFetch: typeof fetch = async (input, init) => {
      const url = String(input)
      if (init?.method === 'POST') {
        mineruCalls += 1
        return Response.json({ code: 0, data: { batch_id: 'batch-auto', file_urls: ['https://oss.aliyuncs.com/upload'] } })
      }
      if (init?.method === 'PUT') return new Response(null)
      if (url.includes('/batch-auto')) {
        return Response.json({
          code: 0,
          data: { extract_result: [{ state: 'done', full_zip_url: 'https://oss.aliyuncs.com/auto.zip', markdown_url: 'https://oss.aliyuncs.com/auto.zip' }] },
        })
      }
      if (url.includes('auto.zip')) return new Response(Uint8Array.from(sampleMineruZip()))
      return new Response('not found', { status: 404 })
    }

    ctx.provide('workspaceRegistry', { create: async () => ({ id: 'auto-ws' }) } as never)
    ctx.provide('sessionController', {
      create: async (r: { sessionId: string; agentPreset: string }) => r,
      state: async () => ({ running: false }),
      prompt: async () => ({ opId: 'op' }),
      cancel: async () => ({ ok: true }),
      events: async () => ({ records: [], hasMore: false }),
    } as never)
    ctx.provide('credentials', {
      describe: async () => ({ configured: true }),
      resolve: async (ref: unknown) => (JSON.stringify(ref).includes('MINERU') ? { value: 'tok' } : undefined),
    } as never)

    try {
      await ctx.plugin(workspace, { dataRoot: root }).await()
      await ctx.plugin(agents).await()
      const ws = ctx.werdenWorkspace
      ws.upsertTopic({ id: 't1', slug: 'slam', title: '3DGS SLAM', phase: 'surveying', updatedAt: 1 })
      ws.bindSession({
        sessionId: 'sess-auto',
        topicId: 't1',
        presetId: 'werden-literature',
        title: 'Auto Session',
      })

      // Seed 1 paper with pre-downloaded source.pdf and 1 paper without PDF BEFORE literature service boots
      const existingPdfPaper = ws.paperCatalog.import(
        { source: 'arxiv', sourceId: '2505.00001', title: 'Pre-downloaded MotionGS', doi: null, pmid: null, arxiv: '2505.00001', authors: ['Peng'], year: 2025, url: '' },
        't1',
      )
      ws.paperCatalog.import(
        { source: 'arxiv', sourceId: '2505.00002', title: 'Metadata-only Survey', doi: null, pmid: null, arxiv: '2505.00002', authors: ['Li'], year: 2025, url: '' },
        't1',
      )
      const existingDir = join(ws.pathFor('libraryPapers'), existingPdfPaper.paperId)
      mkdirSync(existingDir, { recursive: true })
      writeFileSync(join(existingDir, 'source.pdf'), samplePdf())

      await ctx
        .plugin(literature, {
          importDirectory: root,
            fetch: mockFetch,
          fetchImpl: mockFetch,
          autoOrganize: true,
          autoOrganizeDelayMs: 20,
          autoOrganizePollMs: 0,
        })
        .await()

      const organizer = ctx.werdenLiterature.autoOrganizer
      await new Promise(resolve => setTimeout(resolve, 60))
      const afterBoot = await organizer.waitForIdle()

      expect(afterBoot.totalPdfPapers).toBe(1)
      expect(afterBoot.completedPapers).toBe(1)
      expect(afterBoot.failedPapers).toBe(0)
      expect(ws.materialGallery.list({ limit: 20 }).some(m => m.paperId === existingPdfPaper.paperId)).toBe(true)
      const firstTexts = ws.textLibrary.listForPaper(existingPdfPaper.paperId)
      expect(firstTexts.length).toBeGreaterThan(0)
      expect(firstTexts.every(e => !e.zhTranslation.includes('Early dense SLAM'))).toBe(true)
      expect(ws.experimentLibrary.list({ paperId: existingPdfPaper.paperId }).length).toBeGreaterThan(0)
      expect(mineruCalls).toBe(1)

      organizer.setTranslationLookup(en =>
        en.includes('MotionGS achieves 36.42 dB')
          ? '在 Replica 数据集上，MotionGS 以 45 帧/秒的实时速率取得了 36.42 dB 的峰值信噪比与 0.42 cm 的绝对轨迹误差。'
          : undefined,
      )

      // Idempotency: manual triggerScan does not re-parse already organized PDF
      await organizer.triggerScan()
      await organizer.waitForIdle()
      expect(mineruCalls).toBe(1)

      // Fetching fulltext for a second paper automatically triggers background organization without calling werden_paper_parse
      const fetchedPaper = ws.paperCatalog.import(
        { source: 'arxiv', sourceId: '2505.00003', title: 'Newly Fetched MotionGS II', doi: null, pmid: null, arxiv: '2505.00003', authors: ['Chen'], year: 2025, url: '' },
        't1',
      )
      writeFileSync(join(root, 'new-fetched.pdf'), samplePdf())
      const domain = ctx.werdenAgents.listDomains().find(d => d.presetId === 'werden-literature')!
      const fetchTool = domain.tools.find(t => t.name === 'werden_paper_fetch_fulltext')!
      const execCtx: ToolRunContext = { agent: { id: 'sess-auto' }, signal: new AbortController().signal }
      await fetchTool.execute({ paperId: fetchedPaper.paperId, filename: 'new-fetched.pdf' } as never, execCtx)

      await new Promise(resolve => setTimeout(resolve, 60))
      const afterFetch = await organizer.waitForIdle()
      expect(afterFetch.totalPdfPapers).toBe(2)
      expect(afterFetch.completedPapers).toBe(2)
      const fetchedTexts = ws.textLibrary.listForPaper(fetchedPaper.paperId)
      expect(fetchedTexts.length).toBeGreaterThan(0)
      expect(fetchedTexts.some(e => e.zhTranslation.includes('峰值信噪比与 0.42 cm'))).toBe(true)
      expect(ws.experimentLibrary.list({ paperId: fetchedPaper.paperId }).length).toBeGreaterThan(0)
      expect(ws.paperCatalog.get(fetchedPaper.paperId)).toMatchObject({
        publicationKind: 'preprint',
        preprintYm: '2025-05',
        publishedPrecision: 'unknown',
        migrationStatus: 'v3_ready',
      })
      expect(ws.experimentV2.listMethodRecipes(fetchedPaper.paperId).length).toBeGreaterThan(0)
      expect(ctx.get('werdenExperimentExtractor')).toBeDefined()

      // Seed a legacy_pending paper with manually locked domains & figure summary/analysis and run batch upgrade
      const legacyPaper = ws.paperCatalog.import(
        { source: 'crossref', sourceId: 'doi:10.9/legacy', title: 'Legacy Method', doi: '10.9/legacy', pmid: null, arxiv: null, authors: ['Z'], year: 2024, url: '' },
        't1',
      )
      ws.paperCatalog.updateMetadataExt(legacyPaper.paperId, { domains: ['3D Vision'], domainsLocked: true, migrationStatus: 'legacy_pending' })
      ws.evidence.saveParse({
        paperId: legacyPaper.paperId, parseId: 'p-leg', quality: 'layout',
        blocks: [{ text: 'Fig. 1. Legacy architecture.', page: 1, bbox: [0, 0, 100, 100], kind: 'image' }],
      })
      const legMat = ws.evidence.materialsForParse('p-leg')[0]!
      ws.materialGallery.upsertParsedFigure({
        materialId: legMat.materialId, anchorId: legMat.anchorId, paperId: legacyPaper.paperId, parseId: 'p-leg',
        kind: 'figure', title: 'Old', caption: 'Fig. 1. Legacy architecture.', summaryTagZh: 'Old', paperType: 'method', figureTaxonomy: 'architecture',
      })
      ws.materialGallery.updateMeta(legMat.materialId, {
        summaryTitleZh: '人工锁定标题',
        deepExplanation: { summaryZh: '人工锁定解读' },
      })
      const enrichProvider = ctx.get('werdenMaterialEnrich') as {
        upgradeLegacyPapers?: (req: { paperIds: readonly string[]; preserveManualLocks: true }, signal: AbortSignal) => Promise<{ queuedCount: number; paperIds: readonly string[] }>
      } | undefined
      expect(enrichProvider?.upgradeLegacyPapers).toBeDefined()
      const upg = await enrichProvider!.upgradeLegacyPapers!(
        { paperIds: [legacyPaper.paperId], preserveManualLocks: true },
        new AbortController().signal,
      )
      expect(upg.queuedCount).toBe(1)
      expect(ws.paperCatalog.get(legacyPaper.paperId)).toMatchObject({
        domains: ['3D Vision'],
        domainsLocked: true,
        migrationStatus: 'v3_ready',
      })
      expect(ws.materialGallery.get(legMat.materialId)).toMatchObject({
        summaryTitleZh: '人工锁定标题',
        deepExplanation: { summaryZh: '人工锁定解读' },
      })
      expect(mineruCalls).toBe(2)

      const emptyBatch = await literature.extractOcrBatchWithPython({ items: [] })
      expect(emptyBatch.size).toBe(0)
    } finally {
      await ctx.fiber.dispose()
      expect(ctx.get('werdenExperimentExtractor')).toBeUndefined()
      rmSync(root, { recursive: true, force: true })
    }
  }, 30000)
})
