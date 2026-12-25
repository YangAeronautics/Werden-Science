import { awaitParsedPaper } from './parse-fixtures.ts'
import { ParseJobQueue } from '../src/parse-job-queue.ts'
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import type { ToolRunContext } from '@deepseek-ai/dsh-tools'
import * as agents from '@werden-science/dsh-agents'
import * as workspace from '@werden-science/dsh-workspace'
import { strToU8, zipSync } from 'fflate'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { deriveFiguresFromExtraction } from '../src/figure-extractor.ts'
import { layout } from '../src/mineru.ts'
import { enrichDerivedFigures } from '../src/figure-vision.ts'
import * as literature from '../src/index.ts'
import { figureTools } from '../src/figure-tools.ts'
import { parseTools } from '../src/parse-tools.ts'
import {
  checkPythonOcrHealth,
  clearPythonCommandCacheForTests,
  mergeOcrBlocksWithIou,
  resolvePythonCommand,
} from '../src/python-ocr.ts'

function vectorDiagramPdf(): Buffer {
  const stream = [
    'BT /F1 14 Tf 120 800 Td (Introduction) Tj ET',
    'BT /F1 14 Tf 320 800 Td (Background) Tj ET',
    'BT /F1 14 Tf 520 800 Td (Optimization) Tj ET',
    'BT /F1 14 Tf 720 800 Td (Robustness) Tj ET',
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

function mineruFigureZip(): Buffer {
  const contentList = [
    {
      type: 'image',
      page_idx: 0,
      bbox: [50, 50, 900, 550],
      img_path: 'images/fig1.png',
      image_caption: ['Fig. 1. Overall 3DGS-SLAM pipeline architecture with real-time FPS tracking.'],
    },
    { type: 'list', page_idx: 0, list_items: ['Evaluation protocol'] },
    {
      type: 'table',
      page_idx: 0,
      bbox: [50, 600, 900, 860],
      img_path: 'images/cloud.png',
      table_caption: ['Table 1. Quantitative PSNR, LPIPS and ATE RMSE comparison across benchmarks.'],
      table_body: '<table><tr><th>Method</th><th>PSNR</th><th>LPIPS</th><th>ATE RMSE</th></tr></table>',
      table_footnote: ['Notes: R=Replica; T=TUM; F2M=Frame-to-Model; RQ=Rendering Quality.'],
    },
  ]
  return Buffer.from(
    zipSync({
      'doc/full.md': strToU8('# 3DGS-SLAM Method\n\nNovel dense SLAM pipeline.'),
      'doc/paper_content_list.json': strToU8(JSON.stringify(contentList)),
      'doc/images/cloud.png': new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]),
      'doc/images/fig1.png': new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]),
    }),
  )
}

describe('figure & table extraction, OCR, glossary, and vision enrichment pipeline', () => {
  beforeEach(() => {
    for (const key of [
      'WERDEN_LLM_API_KEY', 'VISION_API_KEY', 'DEEPSEEK_API_KEY', 'OPENAI_API_KEY', 'MINERU_API_KEY',
      'WERDEN_LLM_BASE_URL', 'VISION_API_BASE', 'DEEPSEEK_API_BASE', 'OPENAI_BASE_URL', 'VISION_MODEL',
    ]) vi.stubEnv(key, undefined)
  })
  afterEach(() => vi.unstubAllEnvs())

  it('only maps page spans onto exact table crops, never onto arbitrary cloud images or HTML', () => {
    const raw = { type: 'table', page_idx: 0, bbox: [100, 200, 500, 600], img_path: 'images/cloud.png',
      table_caption: 'Table 1', table_body: '<table><tr><td>Placeholder text</td></tr></table>' }
    const extraction = layout(JSON.stringify([raw]), '', new Map([['cloud.png', Buffer.from('cloud')]]), 'mineru')
    const params = {
      paperId: 'p', paperTitle: 'Example', parseId: 'parse', extraction,
      materials: [{ ...extraction.blocks[0]!, materialId: 'm', anchorId: 'a' } as workspace.MaterialRecord],
      pageSpansByPage: new Map([[1, [
        { text: 'Measured', bbox: [140, 240, 300, 280] as const },
        { text: 'Outside', bbox: [140, 601, 300, 609] as const },
      ]]]),
    }
    const [cloud] = deriveFiguresFromExtraction(params)
    expect(cloud?.imageName).toBe('cloud.png')
    expect(cloud?.ocrBlocks).toBeUndefined()
    extraction.images.clear()
    const [missing] = deriveFiguresFromExtraction(params)
    expect(missing?.imageName).toBeUndefined()
    expect(missing?.ocrBlocks).toBeUndefined()
    const [crop] = deriveFiguresFromExtraction({ ...params,
      prePublishCrops: new Map([['1:table:100,200,500,600', { imageName: 'crop.png' }]]),
    })
    expect(crop?.imageName).toBe('crop.png')
    expect(crop?.ocrBlocks).toEqual([{ id: 'ocr-1', text: 'Measured', bbox: [100, 100, 500, 200] }])
  })

  it('reports missing vision configuration for a figure without a prior explanation', async () => {
    const figure = { kind: 'figure', title: 'Figure 1', caption: 'A test figure' } as const
    const fetchImpl = vi.fn<typeof fetch>()
    try {
      for (const key of ['WERDEN_LLM_API_KEY', 'VISION_API_KEY', 'DEEPSEEK_API_KEY', 'OPENAI_API_KEY']) vi.stubEnv(key, undefined)
      const [result] = await enrichDerivedFigures({
        figures: [figure as never],
        paperTitle: 'Test',
        images: new Map(),
        options: { fetchImpl },
        signal: new AbortController().signal,
      })
      expect(result?.deepExplanation).toEqual({ summaryZh: '', degraded: true, reason: 'VISION_LLM_NOT_CONFIGURED' })
      expect(fetchImpl).not.toHaveBeenCalled()
    } finally {
      vi.unstubAllEnvs()
    }
  })

  it('preserves a prior deep explanation when vision enrichment is unconfigured', async () => {
    const prior = { summaryZh: '已有深度解读', degraded: false }
    const figure = { kind: 'figure', title: 'Figure 1', caption: 'A test figure', deepExplanation: prior } as const
    const fetchImpl = vi.fn<typeof fetch>()
    try {
      for (const key of ['WERDEN_LLM_API_KEY', 'VISION_API_KEY', 'DEEPSEEK_API_KEY', 'OPENAI_API_KEY']) vi.stubEnv(key, undefined)
      const [result] = await enrichDerivedFigures({
        figures: [figure as never],
        paperTitle: 'Test',
        images: new Map(),
        options: { fetchImpl },
        signal: new AbortController().signal,
      })
      expect(result?.deepExplanation).toEqual(prior)
      expect(fetchImpl).not.toHaveBeenCalled()
    } finally {
      vi.unstubAllEnvs()
    }
  })
  it('projects enriched material cards with bounded single-line text and an explicit degradation reason', async () => {
    const ctx = new Context()
    try {
      const output = figureTools(ctx, {}).find(t => t.name === 'werden_figure_enrich')!.output
      const args = { materialId: 'figure-id' }
      const value = { ...args, summaryTagZh: '架构图', explanationZh: '跟踪\n与建图', captionZh: '', degraded: false, reason: '' }
      expect(output.presentationMeta!(args, value as never)).toMatchObject({ address: 'werden:material/figure-id', deliverableKind: 'material', title: '架构图', summary: '跟踪 与建图', degradedReason: '', version: null, verifiedCount: 0 })
      expect(output.presentationMeta!(args, { ...value, degraded: true, reason: 'NON_VISION_MODEL_FALLBACK' } as never)).toMatchObject({ degradedReason: 'NON_VISION_MODEL_FALLBACK', degraded: true })
    } finally { await ctx.fiber.dispose() }
  })
  it('derives OCR blocks, table abbreviations, honest degradation, and vision enrichment end-to-end', async () => {
    const root = mkdtempSync(join(tmpdir(), 'werden-fig-pipe-'))
    const ctx = new Context()
    let visionKey: string | undefined
    let rejectVisionImageOnce = false

    const mockFetch: typeof fetch = async (input, init) => {
      const url = String(input)
      if (url.includes('vision.example.local')) {
        const parsedBody = JSON.parse(String(init?.body ?? '{}')) as {
          messages?: { role: string; content: unknown }[]
        }
        const userContent = parsedBody.messages?.find(m => m.role === 'user')?.content
        if (rejectVisionImageOnce && Array.isArray(userContent)) {
          rejectVisionImageOnce = false
          return new Response('vision unsupported', { status: 400 })
        }
        return Response.json({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  summaryTagZh: '3DGS-SLAM 双线程跟踪建图总架构',
                  captionZh: '图 1：具备实时 FPS 跟踪能力的 3DGS-SLAM 总体管线架构。',
                  notesZh: '注：R=Replica 数据集；T=TUM 数据集；F2M=帧到模型跟踪；RQ=渲染质量。',
                  abbreviationZhMap: { R: 'Replica 室内重建数据集', F2M: '帧到模型位姿跟踪策略' },
                  ocrBlocks: [{ text: 'Raster Block SLAM', bbox: [120, 140, 360, 210] }],
                  structuredTranslation: {
                    hasDenseText: true,
                    titleZh: '3DGS-SLAM 架构分区翻译',
                    sections: [
                      { label: '区域 1', sourceText: 'Introduction', zhText: '简介模块' },
                      { label: '区域 2', sourceText: 'Optimization', zhText: '优化模块' },
                    ],
                  },
                  deepExplanation: {
                    summaryZh: '从左至右依次执行相机位姿跟踪、自适应高斯稠密化与光栅化回环优化。',
                    keyTakeaways: ['前端采用帧到模型光度加几何残差跟踪', '后端关键帧池维持高 FPS 与低显存'],
                  },
                }),
              },
            },
          ],
        })
      }
      if (init?.method === 'POST') {
        return Response.json({
          code: 0,
          data: { batch_id: 'batch-1', file_urls: ['https://oss.aliyuncs.com/upload'] },
        })
      }
      if (init?.method === 'PUT') return new Response(null)
      if (url.endsWith('/batch-1')) {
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
      return new Response(Uint8Array.from(mineruFigureZip()))
    }

    try {
      ctx.provide('credentials', {
        describe: async () => ({ configured: true }),
        resolve: async (ref: unknown) => {
          const serialized = JSON.stringify(ref)
          if (serialized.includes('MINERU')) return { value: 'mineru-token' }
          if (serialized.includes('VISION') && visionKey) return { value: visionKey }
          return undefined
        },
      })
      await ctx.plugin(workspace, { dataRoot: root }).await()
      const ws = ctx.werdenWorkspace
      ws.upsertTopic({ id: 't-3dgs', slug: '3dgs-slam', title: '3DGS SLAM', phase: 'surveying', updatedAt: 1 })
      ws.bindSession({
        sessionId: 'sess-lit',
        topicId: 't-3dgs',
        presetId: 'werden-literature',
        title: 'Lit Session',
      })
      const imported = ws.paperCatalog.import(
        {
          source: 'arxiv',
          sourceId: '2404.00001',
          title: 'RTG-SLAM: Real-time 3D Gaussian Splatting SLAM',
          doi: null,
          pmid: null,
          arxiv: '2404.00001',
          authors: ['Peng Z.'],
          year: 2024,
          url: 'https://arxiv.org/abs/2404.00001',
        },
        't-3dgs',
      )
      writeFileSync(join(root, 'paper.pdf'), vectorDiagramPdf())

      const parseOptions = {
        importDirectory: root,
        fetch: mockFetch,
        visionEndpoint: 'https://vision.example.local/v1',
      }
      const queue = new ParseJobQueue(ctx, ws, parseOptions)
      ctx.effect(() => () => queue.dispose())
      const pTools = parseTools(ctx, parseOptions, queue)
      const fTools = figureTools(ctx, {
        visionEndpoint: 'https://vision.example.local/v1',
        fetchImpl: mockFetch,
      })
      const exec: ToolRunContext = { agent: { id: 'sess-lit' }, signal: new AbortController().signal }
      const runParse = (name: string, args: Record<string, unknown>) =>
        pTools.find(t => t.name === name)!.execute(args as never, exec)
      const runFig = (name: string, args: Record<string, unknown>) =>
        fTools.find(t => t.name === name)!.execute(args as never, exec)

      await runParse('werden_paper_fetch_fulltext', { paperId: imported.paperId, filename: 'paper.pdf' })
      const parsedRun = await awaitParsedPaper(runParse, imported.paperId)
      expect(parsedRun).toMatchObject({ quality: 'layout', degraded: false })

      const overviewRes = (await runFig('werden_figure_list', { viewMode: 'overview' })) as {
        figures: { materialId: string; figureTaxonomy: string; explanationDegraded: boolean; explanationReason: string }[]
        degraded: boolean
      }
      expect(overviewRes.figures).toHaveLength(1)
      expect(overviewRes.figures[0]).toMatchObject({
        figureTaxonomy: 'architecture',
        explanationDegraded: true,
      })
      expect(overviewRes.figures[0]?.explanationReason).toContain('VISION_LLM_NOT_CONFIGURED')
      expect(overviewRes.degraded).toBe(true)

      const figDetail = ws.materialGallery.get(overviewRes.figures[0]!.materialId)!
      expect(figDetail.ocrBlocks?.map(b => b.text)).toEqual([
        'Introduction',
        'Background',
        'Optimization',
        'Robustness',
      ])
      for (const blk of figDetail.ocrBlocks ?? []) {
        for (const coord of blk.bbox) {
          expect(coord).toBeGreaterThanOrEqual(0)
          expect(coord).toBeLessThanOrEqual(1000)
        }
      }
      expect(figDetail.structuredTranslation?.hasDenseText).toBe(true)
      expect(figDetail.structuredTranslation?.sections.every(s => s.zhText === '')).toBe(true)
      expect('paletteTone' in (figDetail as unknown as Record<string, unknown>)).toBe(false)

      const benchRes = (await runFig('werden_figure_list', { viewMode: 'benchmark' })) as {
        figures: { materialId: string; figureTaxonomy: string }[]
      }
      expect(benchRes.figures).toHaveLength(1)
      const tblDetail = ws.materialGallery.get(benchRes.figures[0]!.materialId)!
      expect(tblDetail.parseId).toBe(parsedRun.parseId)
      expect(tblDetail.figureTaxonomy).toBe('result_table')
      expect(tblDetail).not.toHaveProperty('tableHtml')
      expect(figDetail).not.toHaveProperty('tableHtml')
      expect(tblDetail.ocrBlocks ?? []).toEqual([])
      expect(tblDetail.deepExplanation?.metricDirections?.map(m => `${m.metric} ${m.symbol}`)).toEqual(
        expect.arrayContaining(['PSNR ↑', 'LPIPS ↓', 'ATE RMSE ↓']),
      )
      expect(tblDetail.tableNotes?.abbreviations).toEqual(
        expect.arrayContaining([
          { abbr: 'R', expansionEn: 'Replica' },
          { abbr: 'F2M', expansionEn: 'Frame-to-Model' },
        ]),
      )
      expect(ws.glossary.get('F2M')?.zhExplanation).toContain('Frame-to-Model')

      // Upsert custom domain term via tool
      const termOut = (await runFig('werden_glossary_upsert', {
        canonicalTerm: '3DGS',
        zhShortTitle: '三维高斯泼溅',
        zhExplanation: '利用显式各向异性三维高斯基元实现实时可微光栅化渲染的场景表征方法。',
        aliases: ['3D Gaussian Splatting'],
        sourceType: 'paper_context',
        sourcePaperId: imported.paperId,
      })) as { baiduUrl: string; termKey: string }
      expect(termOut.termKey).toBe('3dgs')
      expect(termOut.baiduUrl).toContain('baike.baidu.com/item/3DGS')

      // Enrich with vision API key: first verify non-vision fallback on HTTP 400, then full multimodal
      visionKey = 'sk-test-vision'
      rejectVisionImageOnce = true
      const fallbackEnrich = (await runFig('werden_figure_enrich', {
        materialId: figDetail.materialId,
      })) as { degraded: boolean; reason: string; captionZh: string }
      expect(fallbackEnrich).toMatchObject({
        degraded: true,
        reason: 'NON_VISION_MODEL_FALLBACK',
        captionZh: '图 1：具备实时 FPS 跟踪能力的 3DGS-SLAM 总体管线架构。',
      })

      const fullEnrich = (await runFig('werden_figure_enrich', {
        materialId: figDetail.materialId,
      })) as { degraded: boolean; reason: string; explanationZh: string }
      expect(fullEnrich.degraded).toBe(false)
      expect(fullEnrich.reason).toBe('')
      expect(fullEnrich.explanationZh).toContain('自适应高斯稠密化')
      const enrichedDetail = ws.materialGallery.get(figDetail.materialId)!
      expect(enrichedDetail.structuredTranslation?.titleZh).toBe('3DGS-SLAM 架构分区翻译')
      expect(enrichedDetail.structuredTranslation?.sections[0]?.zhText).toBe('简介模块')

      await runFig('werden_figure_enrich', { materialId: tblDetail.materialId })
      expect(ws.materialGallery.get(tblDetail.materialId)?.tableNotes?.notesZh).toContain('Replica 数据集')

      expect(ws.materialGallery.get(tblDetail.materialId)?.ocrBlocks ?? []).toEqual([])
      // Even with a cloud image and notes, prefer an exact original PDF crop.
      const health = await checkPythonOcrHealth()
      if (health.available) {
        expect(tblDetail.imageName).toBeTruthy()
        expect(tblDetail.imageName).toMatch(/^p0001_table_[\w-]+\.png$/i)
        expect(
          existsSync(join(ws.pathFor('libraryDerived'), imported.paperId, 'parse', tblDetail.parseId, 'figures', tblDetail.imageName!)),
        ).toBe(true)
      }
    } finally {
      await ctx.fiber.dispose()
      rmSync(root, { recursive: true, force: true })
    }
  }, 60000)

  it('provides Cordis MaterialEnrichmentProvider preserving manual locks and handles OCR IoU + degradation', async () => {
    clearPythonCommandCacheForTests()
    const merged = mergeOcrBlocksWithIou(
      [{ id: 'v1', text: 'Encoder', bbox: [100, 100, 300, 150] }],
      [
        { id: 'p1', text: 'Encoder', bbox: [105, 102, 298, 148] },
        { id: 'p2', text: 'Decoder', bbox: [500, 100, 700, 150] },
      ],
      'pdfjs-native',
      0.65,
    )
    expect(merged.engine).toBe('hybrid')
    expect(merged.blocks.map(b => b.text)).toEqual(['Encoder', 'Decoder'])

    const missingHealth = await checkPythonOcrHealth({ candidates: ['__missing_werden_python__'] })
    expect(missingHealth.available).toBe(false)
    expect(missingHealth.ocrWarning).toContain('PyMuPDF')
    const resolved = await resolvePythonCommand({ pythonCommand: '__missing_werden_python__' })
    expect(resolved === null || typeof resolved === 'string').toBe(true)
    if (process.env.WERDEN_PYTHON) {
      expect(resolved).toBe(process.env.WERDEN_PYTHON)
    }

    const root = mkdtempSync(join(tmpdir(), 'werden-enrich-seam-'))
    const ctx = new Context()
    try {
      ctx.provide('workspaceRegistry', { create: async () => ({ id: 'science-root' }) })
      ctx.provide('sessionController', { create: async (r: { sessionId: string; agentPreset: string }) => r })
      await ctx.plugin(workspace, { dataRoot: root }).await()
      await ctx.plugin(agents).await()
      const litFiber = ctx.plugin(literature, {
        visionEndpoint: '',
        visionModel: 'deepseek-vl',
      })
      await litFiber.await()
      const ws = ctx.werdenWorkspace
      ws.upsertTopic({ id: 't1', slug: 't1', title: 'T1', phase: 'surveying', updatedAt: 1 })
      const paper = ws.paperCatalog.import(
        {
          source: 'crossref',
          sourceId: 'doi:10.1000/1',
          title: 'Test Method Paper',
          doi: '10.1000/1',
          pmid: null,
          arxiv: null,
          authors: ['A'],
          year: 2025,
          url: '',
        },
        't1',
      )
      ws.evidence.saveParse({
        paperId: paper.paperId,
        parseId: 'p1',
        quality: 'layout',
        blocks: [{ text: 'Fig. 1. Architecture diagram.', page: 1, bbox: [10, 10, 200, 200], kind: 'image' }],
      })
      const mat = ws.evidence.materialsForParse('p1')[0]!
      ws.materialGallery.upsertParsedFigure({
        materialId: mat.materialId,
        anchorId: mat.anchorId,
        paperId: paper.paperId,
        parseId: 'p1',
        kind: 'figure',
        title: '架构图',
        caption: 'Fig. 1. Architecture diagram.',
        summaryTagZh: '架构图',
        paperType: 'method',
        figureTaxonomy: 'architecture',
      })
      ws.materialGallery.updateMeta(mat.materialId, {
        manualTags: ['核心架构'],
        figureTaxonomy: 'qualitative',
      })
      ws.materialGallery.appendQaInsight(mat.materialId, {
        requestKey: 'k1',
        questionSummary: '主要模块？',
        distilledZh: '包含编码器与解码器。',
      })

      const provider = ctx.get('werdenMaterialEnrich')
      expect(provider).toBeDefined()
      const ac = new AbortController()
      const enriched = await provider!.enrichMaterial(mat.materialId, ac.signal)
      expect(enriched.manualTags).toEqual(['核心架构'])
      expect(enriched.manualTaxonomyLocked).toBe(true)
      expect(enriched.figureTaxonomy).toBe('qualitative')
      expect(enriched.qaInsights).toHaveLength(1)

      await expect(
        provider!.answerMaterialQuestion(mat.materialId, '图1展示了什么？', ac.signal),
      ).rejects.toMatchObject({ code: 'MATERIAL_LLM_UNAVAILABLE' })
      await expect(
        provider!.explainMaterialTerm!('PoseEstimation', mat.materialId, ac.signal),
      ).rejects.toMatchObject({ code: 'MATERIAL_LLM_UNAVAILABLE' })

      await litFiber.dispose()
      expect(ctx.get('werdenMaterialEnrich')).toBeUndefined()
    } finally {
      await ctx.fiber.dispose()
      rmSync(root, { recursive: true, force: true })
    }
  }, 30000)

  it('answers material questions via configured LLM endpoint and validates real Python crop/OCR when available', async () => {
    const root = mkdtempSync(join(tmpdir(), 'werden-qa-ocr-'))
    const ctx = new Context()
    let capturedBody: { messages?: { role: string; content: unknown }[] } | null = null
    const qaFetch: typeof fetch = async (_input, init) => {
      capturedBody = JSON.parse(String(init?.body ?? '{}')) as { messages?: { role: string; content: unknown }[] }
      const sys = String(capturedBody.messages?.find(m => m.role === 'system')?.content ?? '')
      if (sys.includes('科研论文术语解释助手')) {
        return Response.json({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  zhShortTitle: '相机位姿估计',
                  zhExplanation: '根据输入图像推算相机在三维空间中的位置与朝向，本图中用于前端关键帧位姿优化。',
                }),
              },
            },
          ],
        })
      }
      return Response.json({
        choices: [{ message: { content: '图1展示了双分支编码器（Dual Encoder，提取几何与外观特征的并行主干）与多尺度融合模块。' } }],
      })
    }

    try {
      ctx.provide('workspaceRegistry', { create: async () => ({ id: 'science-root' }) })
      ctx.provide('sessionController', { create: async (r: { sessionId: string; agentPreset: string }) => r })
      ctx.provide('credentials', {
        describe: async () => ({ configured: true }),
        resolve: async (ref: unknown) =>
          JSON.stringify(ref).includes('VISION') ? { value: 'sk-test-qa-key' } : undefined,
      })
      await ctx.plugin(workspace, { dataRoot: root }).await()
      await ctx.plugin(agents).await()
      await ctx.plugin(literature, {
        visionEndpoint: 'https://vision.example.local/v1',
        visionModel: 'deepseek-vl',
        fetchImpl: qaFetch,
      }).await()

      const ws = ctx.werdenWorkspace
      ws.upsertTopic({ id: 't2', slug: 't2', title: 'T2', phase: 'surveying', updatedAt: 1 })
      const paper = ws.paperCatalog.import(
        {
          source: 'crossref',
          sourceId: 'doi:10.1000/2',
          title: 'QA Test Paper',
          doi: '10.1000/2',
          pmid: null,
          arxiv: null,
          authors: ['B'],
          year: 2025,
          url: '',
        },
        't2',
      )
      ws.evidence.saveParse({
        paperId: paper.paperId,
        parseId: 'p2',
        quality: 'layout',
        blocks: [{ text: 'Fig. 1. Dual encoder.', page: 1, bbox: [10, 10, 200, 200], kind: 'image' }],
      })
      const mat = ws.evidence.materialsForParse('p2')[0]!
      ws.materialGallery.upsertParsedFigure({
        materialId: mat.materialId,
        anchorId: mat.anchorId,
        paperId: paper.paperId,
        parseId: 'p2',
        kind: 'figure',
        title: '双分支编码器',
        caption: 'Fig. 1. Dual encoder.',
        summaryTagZh: '双分支编码器',
        paperType: 'method',
        figureTaxonomy: 'architecture',
      })

      const promptSample = literature.buildVisionPrompt(
        {
          materialId: mat.materialId,
          anchorId: mat.anchorId,
          paperId: paper.paperId,
          parseId: 'p2',
          kind: 'figure',
          title: '双分支编码器',
          caption: 'Fig. 1. Dual encoder.',
          summaryTagZh: '双分支编码器',
          paperType: 'method',
          figureTaxonomy: 'architecture',
          page: 1,
        },
        'QA Test Paper',
      )
      expect(promptSample).toContain('研究用途分类与按用途动态组织解读规范')
      expect(promptSample).toContain('所查段落未解释')
      expect(promptSample).toContain('hasNewInsights')
      expect(promptSample).not.toContain('三维高斯基元')

      const longWall =
        '视觉动线：左上输入彩色图像（RGB，仅含颜色通道的图像）经过运动滤波（Motion Filter，筛选运动关键帧）后进入位姿估计（Pose Estimation，推算相机位置与朝向），利用光度误差直接优化位姿。随后数据流进入信息滤波（Information Filter，筛选信息增益帧）与滑动窗口联合优化三维高斯基元。核心设计机制是通过双滤波降低冗余并实现紧凑建图。'
      const segmented = literature.normalizeExplanationParagraphs(longWall)
      expect(segmented.split('\n\n')).toHaveLength(3)
      expect(segmented.split('\n\n')[2]).toContain('核心设计机制')

      const provider = ctx.get('werdenMaterialEnrich')!
      const qa = await provider.answerMaterialQuestion(
        mat.materialId,
        '架构核心是什么？',
        new AbortController().signal,
        [{ role: 'user', content: '上一轮问题' }, { role: 'assistant', content: '上一轮回答' }],
      )
      expect(qa.degraded).toBe(true)
      expect(qa.reason).toBe('TEXT_ONLY_QA')
      expect(qa.answer).toContain('双分支编码器')
      expect(capturedBody?.messages?.some(m => m.role === 'assistant' && m.content === '上一轮回答')).toBe(true)

      // A table may carry a rendered crop (imageName), but table dialogue must stay text-only: never send image_url.
      const tableFigureDir = join(ws.pathFor('libraryDerived'), paper.paperId, 'parse', 'p2', 'figures')
      mkdirSync(tableFigureDir, { recursive: true })
      writeFileSync(
        join(tableFigureDir, 'table.png'),
        Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/p9sAAAAASUVORK5CYII=', 'base64'),
      )
      ws.materialGallery.upsertParsedFigure({
        materialId: mat.materialId,
        anchorId: mat.anchorId,
        paperId: paper.paperId,
        parseId: 'p2',
        kind: 'table',
        title: '结果对比表',
        caption: 'Table 1. Results comparison.',
        summaryTagZh: '结果对比表',
        paperType: 'method',
        figureTaxonomy: 'result_table',
        imageName: 'table.png',
      })
      capturedBody = null
      const tableQa = await provider.answerPaperDialogue!(
        paper.paperId,
        '表 1 的主要结果是什么？',
        new AbortController().signal,
        { materialId: mat.materialId, figureLabel: 'Table 1' },
      )
      expect(tableQa.degraded).toBe(true)
      expect(tableQa.reason).toBe('TEXT_ONLY_QA')
      expect(tableQa.answer).toContain('双分支编码器')
      const tableUserContent = capturedBody?.messages?.find(m => m.role === 'user')?.content
      expect(typeof tableUserContent).toBe('string')
      expect(JSON.stringify(tableUserContent)).not.toContain('image_url')

      const termExp = await provider.explainMaterialTerm!(
        'PoseEstimation',
        mat.materialId,
        new AbortController().signal,
      )
      expect(termExp).toMatchObject({
        zhShortTitle: '相机位姿估计',
        zhExplanation: '根据输入图像推算相机在三维空间中的位置与朝向，本图中用于前端关键帧位姿优化。',
      })

      const health = await checkPythonOcrHealth()
      if (health.available) {
        const pdfPath = join(root, 'sample.pdf')
        const layoutPath = join(root, 'layout.json')
        const outDir = join(root, 'crops')
        writeFileSync(pdfPath, vectorDiagramPdf())
        writeFileSync(
          layoutPath,
          JSON.stringify([{ type: 'image', page_idx: 0, bbox: [50, 50, 900, 550], image_caption: ['Fig. 1'] }]),
        )
        const { cropLayoutFromPdf, extractOcrWithPython, runMaterialMediaWorker } = await import('../src/python-ocr.ts')
        const cropped = await cropLayoutFromPdf({ pdfPath, layoutPath, outDir, dpi: 150 })
        expect(cropped.ok).toBe(true)
        expect(cropped.items).toHaveLength(1)
        expect(cropped.items[0]!.filename).toMatch(/^[\w-]+\.png$/i)
        const ocrRes = await extractOcrWithPython({
          pdfPath,
          pageIndex: 0,
          bbox: [50, 50, 900, 550],
          mode: 'fitz',
        })
        expect(ocrRes.ok).toBe(true)
        expect(ocrRes.engine).toBe('fitz-native')
        expect(ocrRes.blocks.map(b => b.text).join(' ')).toContain('Introduction')

        const badCmd = await runMaterialMediaWorker({ command: 'unknown-cmd', pad: 'x'.repeat(8192) })
        expect(badCmd.ok).toBe(false)
        expect(badCmd.code).toBe('INVALID_REQUEST')
      }
    } finally {
      await ctx.fiber.dispose()
      rmSync(root, { recursive: true, force: true })
    }
  }, 30000)

  it('preserves OCR warnings alongside VISION_LLM_NOT_CONFIGURED instead of shadowing', async () => {
    const root = mkdtempSync(join(tmpdir(), 'werden-ocr-warn-'))
    const ctx = new Context()
    const mockFetch: typeof fetch = async (input, init) => {
      const url = String(input)
      if (init?.method === 'POST') {
        return Response.json({
          code: 0,
          data: { batch_id: 'warn-b1', file_urls: ['https://oss.aliyuncs.com/upload'] },
        })
      }
      if (init?.method === 'PUT') return new Response(null)
      if (url.endsWith('/warn-b1')) {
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
      return new Response(Uint8Array.from(mineruFigureZip()))
    }

    try {
      ctx.provide('credentials', {
        describe: async () => ({ configured: true }),
        resolve: async (ref: unknown) =>
          JSON.stringify(ref).includes('MINERU') ? { value: 'mineru-token' } : undefined,
      })
      await ctx.plugin(workspace, { dataRoot: root }).await()
      const ws = ctx.werdenWorkspace
      ws.upsertTopic({ id: 't-warn', slug: 't-warn', title: 'Warn', phase: 'surveying', updatedAt: 1 })
      ws.bindSession({
        sessionId: 'sess-warn',
        topicId: 't-warn',
        presetId: 'werden-literature',
        title: 'Warn Session',
      })
      const paper = ws.paperCatalog.import(
        {
          source: 'arxiv',
          sourceId: '2404.99999',
          title: 'OCR Warning Paper',
          doi: null,
          pmid: null,
          arxiv: '2404.99999',
          authors: ['C'],
          year: 2024,
          url: '',
        },
        't-warn',
      )
      writeFileSync(join(root, 'paper.pdf'), vectorDiagramPdf())
      const parseOptions = {
        importDirectory: root,
        fetch: mockFetch,
        pythonCandidates: ['__missing_werden_python__'],
      }
      const queue = new ParseJobQueue(ctx, ws, parseOptions)
      ctx.effect(() => () => queue.dispose())
      const pTools = parseTools(ctx, parseOptions, queue)
      const exec: ToolRunContext = { agent: { id: 'sess-warn' }, signal: new AbortController().signal }
      const runParse = (name: string, args: Record<string, unknown>) =>
        pTools.find(t => t.name === name)!.execute(args as never, exec)

      await runParse('werden_paper_fetch_fulltext', { paperId: paper.paperId, filename: 'paper.pdf' })
      await awaitParsedPaper(runParse, paper.paperId)

      const figures = ws.materialGallery.list({ viewMode: 'custom' })
      expect(figures.length).toBeGreaterThanOrEqual(1)
      for (const fig of figures) {
        expect(fig.deepExplanation?.degraded).toBe(true)
        expect(fig.deepExplanation?.reason).toContain('VISION_LLM_NOT_CONFIGURED')
        expect(fig.deepExplanation?.reason).toContain('PyMuPDF')
      }
    } finally {
      await ctx.fiber.dispose()
      rmSync(root, { recursive: true, force: true })
    }
  }, 30000)
})
