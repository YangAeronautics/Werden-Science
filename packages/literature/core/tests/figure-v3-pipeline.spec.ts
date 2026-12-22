import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import * as workspace from '@werden-science/dsh-workspace'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  extractPaperFormalMetadata,
  inferFigureTaxonomy,
  inferPaperCategory,
  retrieveFigureContextSnippets,
} from '../src/figure-extractor.ts'
import {
  answerPaperFigureQuestion,
  buildVisionPrompt,
  defineGlossaryTermWithGlobalLlm,
} from '../src/figure-vision.ts'
import { ParseError } from '../src/fulltext.ts'
import { askPaperFigureAndPersist, enrichMaterialRecord, enrichPaperFiguresBatch } from '../src/figure-tools.ts'

const ENV_KEYS = [
  'WERDEN_LLM_API_KEY', 'VISION_API_KEY', 'DEEPSEEK_API_KEY', 'OPENAI_API_KEY',
  'WERDEN_LLM_BASE_URL', 'VISION_API_BASE', 'DEEPSEEK_API_BASE', 'OPENAI_BASE_URL', 'VISION_MODEL',
] as const

describe('Material Library V3 figure extraction, analysis, glossary, and cross-figure dialogue', () => {
  beforeEach(() => {
    for (const key of ENV_KEYS) vi.stubEnv(key, undefined)
  })
  afterEach(() => vi.unstubAllEnvs())

  it('fixes coarse paperType/table taxonomy misclassifications, retrieves body context, and extracts honest formal metadata', () => {
    expect(inferPaperCategory('Adaptive Sparse Gaussian SLAM', 'We evaluate our method on the Replica dataset and TUM benchmark.')).toBe('method')
    expect(inferPaperCategory('A Comprehensive Survey on Neural Radiance Fields')).toBe('survey')
    expect(inferPaperCategory('ScanNet++: A High-Fidelity 3D Benchmark')).toBe('benchmark')

    expect(inferFigureTaxonomy('table', '表 2. 模型超参数与训练配置明细', 'method')).toBe('method_table')
    expect(inferFigureTaxonomy('table', 'Table 3. List of included scenes', 'method')).toBe('other')
    expect(inferFigureTaxonomy('table', 'Table 1. Quantitative PSNR and LPIPS comparison on Replica', 'method')).toBe('result_table')

    const snippets = retrieveFigureContextSnippets({
      caption: 'Fig. 2. Overall pipeline (a) encoder and (b) ablation results.',
      kind: 'figure',
      sentences: [
        { sentenceId: 's-cap', page: 3, originalText: 'Fig. 2. Overall pipeline (a) encoder and (b) ablation results.' },
        { sentenceId: 's-body-1', page: 4, originalText: 'As shown in Fig. 2(a), the dual encoder fuses depth and color before tracking.' },
        { sentenceId: 's-body-2', page: 5, originalText: 'Figure 2b confirms removing the pruning step drops FPS by 18%.' },
        { sentenceId: 's-other', page: 5, originalText: 'Fig. 12 shows unrelated qualitative scenes.' },
      ],
    })
    expect(snippets.map(s => s.sentenceId)).toEqual(['s-body-1', 's-body-2'])
    expect(snippets[0]?.page).toBe(4)

    expect(extractPaperFormalMetadata({ source: 'crossref', year: null, venue: '' })).toEqual({
      publicationKind: 'unknown',
      publishedPrecision: 'unknown',
    })
    expect(extractPaperFormalMetadata({ source: 'arxiv', arxiv: '2404.01234', year: 2024 })).toEqual({
      venueAbbr: 'arXiv',
      venueFull: 'arXiv',
      publicationKind: 'preprint',
      publishedPrecision: 'unknown',
      preprintYm: '2024-04',
    })
    expect(extractPaperFormalMetadata({ venue: 'CVPR Workshop 2024', publishedDate: '2024-06-17' })).toMatchObject({
      venueAbbr: 'CVPRW',
      publicationKind: 'workshop',
      publishedYm: '2024-06',
      publishedPrecision: 'month',
    })
  })

  it('builds dynamic V3 prompts, handles done_no_addition, protects manual locks with candidates, and archives history', async () => {
    const root = mkdtempSync(join(tmpdir(), 'werden-fig-v3-'))
    const ctx = new Context()
    const capturedPrompts: string[] = []
    let figCallCount = 0
    const mockFetch: typeof fetch = async (_input, init) => {
      const body = JSON.parse(String(init?.body ?? '{}')) as { messages?: { role: string; content: unknown }[] }
      const userText = String(body.messages?.find(m => m.role === 'user')?.content ?? '')
      capturedPrompts.push(userText)
      if (userText.includes('Table 2')) {
        return Response.json({
          choices: [{
            message: {
              content: JSON.stringify({
                summaryTitleZh: '训练超参数配置表',
                purposePrimary: { l1: 'data_setup', l2: '参数配置' },
                purposeStatus: 'confirmed',
                hasNewInsights: false,
                captionZh: '表 2：模型训练超参数配置。',
                deepExplanation: { summaryZh: '' },
              }),
            },
          }],
        })
      }
      figCallCount += 1
      return Response.json({
        choices: [{
          message: {
            content: JSON.stringify({
              summaryTitleZh: figCallCount === 1 ? '方法架构与噪声消融组合图' : '新版候选：架构流程与鲁棒性对比',
              purposePrimary: { l1: 'method_system', l2: '整体架构' },
              purposeSecondary: [{ l1: 'validation_analysis', l2: '消融实验' }],
              purposeStatus: 'confirmed',
              hasNewInsights: true,
              captionZh: '图 2：整体流程与消融结果。',
              analysisSources: [{ kind: 'sentence', page: 4, sentenceId: 's-1', label: '正文 p.4', quote: 'As shown in Fig. 2(a)...' }],
              deepExplanation: {
                summaryZh: figCallCount === 1
                  ? '该组合图展示架构流程与消融结果。\n\n(a) 输入图像经编码器进入优化；(b) 去掉滤波后误差上升，所查段落未解释具体收敛步数。'
                  : '新版候选解读：补充了子图 (b) 的消融边界说明。',
                keyTakeaways: ['组合图覆盖架构与消融', '文中未说明收敛步数'],
              },
            }),
          },
        }],
      })
    }

    try {
      ctx.provide('credentials', {
        describe: async () => ({ configured: true }),
        resolve: async (ref: unknown) => (JSON.stringify(ref).includes('DEEPSEEK_API_KEY') ? { value: 'ds-key' } : undefined),
      } as never)
      ctx.provide('sessionController' as never, {
        modelCatalog: async () => ({
          default: { provider: 'deepseek-official', model: 'deepseek-chat' },
          routableProviders: ['deepseek-official'],
          groups: [{ id: 'deepseek-official', models: [{ id: 'deepseek-chat' }] }],
        }),
      } as never)
      await ctx.plugin(workspace, { dataRoot: root }).await()
      const ws = ctx.werdenWorkspace
      ws.upsertTopic({ id: 't-v3', slug: 't-v3', title: 'V3 Topic', phase: 'surveying', updatedAt: 1 })
      const paper = ws.paperCatalog.import({
        source: 'crossref', sourceId: 'doi:10.1/v3', title: 'V3 Paper', doi: '10.1/v3',
        pmid: null, arxiv: null, authors: ['A'], year: 2025, url: '',
      }, 't-v3')
      ws.evidence.saveParse({
        paperId: paper.paperId, parseId: 'p-v3', quality: 'layout',
        blocks: [
          { text: 'Fig. 2. (a) Architecture and (b) ablation.', page: 3, bbox: [0, 0, 500, 500], kind: 'image' },
          { text: 'Table 2. Hyperparameter settings.', page: 4, bbox: [0, 0, 500, 300], kind: 'table' },
        ],
      })
      ws.textLibrary.saveSentences('p-v3', 'chk', [{
        sentenceId: 's-1', paperId: paper.paperId, parseId: 'p-v3', documentChecksum: 'chk',
        blockId: 'b-1', page: 4, rects: null, charStart: 0, charEnd: 60,
        originalText: 'As shown in Fig. 2(a), the encoder feeds directly into optimization.',
        mappingMethod: 'intl-segmenter',
      }])
      const mats = ws.evidence.materialsForParse('p-v3')
      ws.materialGallery.upsertParsedFigure({
        materialId: mats[0]!.materialId, anchorId: mats[0]!.anchorId, paperId: paper.paperId, parseId: 'p-v3',
        kind: 'figure', title: 'Fig. 2', caption: 'Fig. 2. (a) Architecture and (b) ablation.',
        summaryTagZh: 'Fig. 2', paperType: 'method', figureTaxonomy: 'architecture', page: 3,
      })
      ws.materialGallery.upsertParsedFigure({
        materialId: mats[1]!.materialId, anchorId: mats[1]!.anchorId, paperId: paper.paperId, parseId: 'p-v3',
        kind: 'table', title: 'Table 2', caption: 'Table 2. Hyperparameter settings.',
        summaryTagZh: 'Table 2', paperType: 'method', figureTaxonomy: 'method_table', page: 4,
      })

      const interrupted = new AbortController()
      await expect(enrichPaperFiguresBatch({
        ctx, ws, paperId: paper.paperId, signal: interrupted.signal,
        options: { visionAnalyzer: async () => {
          interrupted.abort(new ParseError('INGEST_TIMEOUT', '素材入库阶段超时'))
          throw interrupted.signal.reason
        } },
      })).rejects.toMatchObject({ code: 'INGEST_TIMEOUT' })
      expect(ws.materialGallery.get(mats[0]!.materialId)?.analysisState).toBe('queued')
      let progress = 0
      const batch = await enrichPaperFiguresBatch({
        onProgress: () => { progress += 1 },
        ctx, ws, paperId: paper.paperId, options: { fetchImpl: mockFetch }, signal: new AbortController().signal,
      })
      expect(progress).toBe(2)
      expect(batch).toMatchObject({ total: 2, done: 1, doneNoAddition: 1, failed: 0, unconfigured: 0 })
      const figPrompt = capturedPrompts.find(p => p.includes('Fig. 2.'))
      expect(figPrompt).toContain('As shown in Fig. 2(a)')
      expect(figPrompt).not.toContain('三维高斯基元')

      const fig1 = ws.materialGallery.get(mats[0]!.materialId)!
      const tbl2 = ws.materialGallery.get(mats[1]!.materialId)!
      expect(fig1.purposePrimary).toEqual({ l1: 'method_system', l2: '整体架构' })
      expect(fig1.purposeSecondary).toEqual([{ l1: 'validation_analysis', l2: '消融实验' }])
      expect(fig1.analysisState).toBe('done')
      expect(fig1.analysisModel).toBe('deepseek-official/deepseek-chat')
      expect(fig1.analysisSources?.some(s => s.sentenceId === 's-1')).toBe(true)
      expect(tbl2.analysisState).toBe('done_no_addition')
      expect(tbl2.deepExplanation?.summaryZh).toBe('')

      // Manual edit locks title, purpose, and analysis -> re-analysis writes analysisCandidate only
      ws.materialGallery.updateMeta(fig1.materialId, {
        summaryTitleZh: '人工精修标题',
        purposePrimary: { l1: 'validation_analysis', l2: '消融实验' },
        deepExplanation: { summaryZh: '人工精修解读正文' },
      })
      const afterReEnrich = await enrichMaterialRecord({
        ctx, ws, materialId: fig1.materialId, options: { fetchImpl: mockFetch }, signal: new AbortController().signal,
      })
      expect(afterReEnrich.summaryTitleZh).toBe('人工精修标题')
      expect(afterReEnrich.purposePrimary).toEqual({ l1: 'validation_analysis', l2: '消融实验' })
      expect(afterReEnrich.deepExplanation?.summaryZh).toBe('人工精修解读正文')
      expect(afterReEnrich.analysisCandidate?.deepExplanation?.summaryZh).toContain('新版候选解读')
      expect(ws.materialGallery.listAnalysisHistory(fig1.materialId).length).toBeGreaterThanOrEqual(1)

      const promptCheck = buildVisionPrompt(fig1, 'V3 Paper')
      expect(promptCheck).toContain('background_problem')
      expect(promptCheck).toContain('所查段落未解释')
    } finally {
      await ctx.fiber.dispose()
      rmSync(root, { recursive: true, force: true })
    }
  })

  it('defines generic glossary terms without boilerplate and supports same-paper cross-figure dialogue + NO_MODEL_CONFIGURED', async () => {
    const root = mkdtempSync(join(tmpdir(), 'werden-chat-v3-'))
    const ctx = new Context()
    const seenBodies: Array<{ messages: { role: string; content: unknown }[] }> = []
    let returnBoilerplate = false
    const mockFetch: typeof fetch = async (_input, init) => {
      const body = JSON.parse(String(init?.body ?? '{}')) as { messages: { role: string; content: unknown }[] }
      seenBodies.push(body)
      const sys = String(body.messages.find(m => m.role === 'system')?.content ?? '')
      if (sys.includes('科研论文术语解释助手')) {
        return Response.json({
          choices: [{
            message: {
              content: JSON.stringify(returnBoilerplate
                ? { zhShortTitle: 'PSNR', zhExplanation: '该术语用于指代文中对应的核心模块、数据集或评测指标。' }
                : {
                    zhShortTitle: '峰值信噪比',
                    englishFullName: 'Peak Signal-to-Noise Ratio',
                    zhExplanation: '衡量重建图像与参考图像像素级保真度的客观指标，数值越高失真越小。',
                    formula: 'PSNR = 10 log10(MAX^2 / MSE)',
                    sourceLabel: 'IEEE Signal Processing',
                    sourceUrl: 'https://en.wikipedia.org/wiki/Peak_signal-to-noise_ratio',
                  }),
            },
          }],
        })
      }
      return Response.json({
        choices: [{ message: { content: '所查段落未解释具体耗时来源。\n\n假设 / 待验证：可能由高分辨率光栅化开销引起。' } }],
      })
    }

    try {
      const emptyCtx = new Context()
      await expect(defineGlossaryTermWithGlobalLlm({ ctx: emptyCtx, term: 'PSNR', signal: new AbortController().signal }))
        .rejects.toMatchObject({ code: 'NO_MODEL_CONFIGURED' })
      await emptyCtx.fiber.dispose()

      ctx.provide('credentials', {
        describe: async () => ({ configured: true }),
        resolve: async (ref: unknown) => (JSON.stringify(ref).includes('DEEPSEEK_API_KEY') ? { value: 'ds-key' } : undefined),
      } as never)
      ctx.provide('sessionController' as never, {
        modelCatalog: async () => ({
          default: { provider: 'deepseek-official', model: 'deepseek-chat' },
          routableProviders: ['deepseek-official'],
        }),
      } as never)

      const def = await defineGlossaryTermWithGlobalLlm({
        ctx, term: 'PSNR', options: { fetchImpl: mockFetch }, signal: new AbortController().signal,
      })
      expect(def).toMatchObject({
        zhShortTitle: '峰值信噪比',
        englishFullName: 'Peak Signal-to-Noise Ratio',
        formula: 'PSNR = 10 log10(MAX^2 / MSE)',
        sourceType: 'public_reference',
        activeModel: 'deepseek-chat',
      })
      returnBoilerplate = true
      await expect(defineGlossaryTermWithGlobalLlm({
        ctx, term: 'PSNR', options: { fetchImpl: mockFetch }, signal: new AbortController().signal,
      })).rejects.toMatchObject({ code: 'MATERIAL_LLM_UNAVAILABLE' })

      await ctx.plugin(workspace, { dataRoot: root }).await()
      const ws = ctx.werdenWorkspace
      ws.upsertTopic({ id: 't-chat', slug: 't-chat', title: 'Chat Topic', phase: 'surveying', updatedAt: 1 })
      const paper = ws.paperCatalog.import({
        source: 'crossref', sourceId: 'doi:10.1/chat', title: 'Chat Paper', doi: '10.1/chat',
        pmid: null, arxiv: null, authors: ['B'], year: 2025, url: '',
      }, 't-chat')
      ws.evidence.saveParse({
        paperId: paper.paperId, parseId: 'p-chat', quality: 'layout',
        blocks: [
          { text: 'Fig. 1. Architecture.', page: 2, bbox: [0, 0, 100, 100], kind: 'image' },
          { text: 'Table 1. Speed comparison.', page: 5, bbox: [0, 0, 100, 100], kind: 'table' },
        ],
      })
      const mats = ws.evidence.materialsForParse('p-chat')
      ws.materialGallery.upsertParsedFigure({
        materialId: mats[0]!.materialId, anchorId: mats[0]!.anchorId, paperId: paper.paperId, parseId: 'p-chat',
        kind: 'figure', title: 'Fig. 1', caption: 'Fig. 1. Architecture.', summaryTagZh: '架构图', paperType: 'method', figureTaxonomy: 'architecture',
      })
      ws.materialGallery.upsertParsedFigure({
        materialId: mats[1]!.materialId, anchorId: mats[1]!.anchorId, paperId: paper.paperId, parseId: 'p-chat',
        kind: 'table', title: 'Table 1', caption: 'Table 1. Speed comparison.', summaryTagZh: '速度对比表', paperType: 'method', figureTaxonomy: 'result_table',
      })

      const unconfCtx = new Context()
      await expect(answerPaperFigureQuestion({
        ctx: unconfCtx, material: ws.materialGallery.get(mats[0]!.materialId)!, question: '为什么慢？', signal: new AbortController().signal,
      })).rejects.toMatchObject({ code: 'NO_MODEL_CONFIGURED' })
      await unconfCtx.fiber.dispose()

      const turn1 = await askPaperFigureAndPersist({
        ctx, ws, materialId: mats[0]!.materialId, question: '图 1 编码器怎么连的？',
        options: { fetchImpl: mockFetch }, signal: new AbortController().signal,
      })
      expect(turn1.dialogue.turns).toHaveLength(2)
      const turn2 = await askPaperFigureAndPersist({
        ctx, ws, materialId: mats[1]!.materialId, question: '为什么表 1 速度变慢了？',
        options: { fetchImpl: mockFetch }, signal: new AbortController().signal,
      })
      expect(turn2.answer.speculative).toBe(true)
      expect(turn2.dialogue.turns).toHaveLength(4)
      expect(turn2.dialogue.turns[3]?.speculative).toBe(true)
      const lastReq = seenBodies.at(-1)!
      expect(JSON.stringify(lastReq.messages)).toContain('已切换至同篇论文的另一张图表：Table 1')
      expect(JSON.stringify(lastReq.messages)).toContain('[当前聚焦图表：Fig. 1]')
    } finally {
      await ctx.fiber.dispose()
      rmSync(root, { recursive: true, force: true })
    }
  })

  it('never misclassifies arXiv preprints mentioning Computer Science or in nature as Nature/Science journals', () => {
    const csPreprint = extractPaperFormalMetadata({
      source: 'arxiv',
      arxiv: '2503.12345',
      markdown: 'ObjectGS: 3D Scene Segmentation\nDepartment of Computer Science, University X\nObjects in nature exhibit complex geometry.',
    })
    expect(csPreprint).toMatchObject({
      venueAbbr: 'arXiv',
      publicationKind: 'preprint',
      publishedPrecision: 'unknown',
      preprintYm: '2025-03',
    })

    const explicitNature = extractPaperFormalMetadata({
      source: 'crossref',
      venue: 'Nature',
      publishedDate: '2025-04',
    })
    expect(explicitNature).toMatchObject({
      venueAbbr: 'Nature',
      publicationKind: 'journal',
      publishedYm: '2025-04',
      publishedPrecision: 'month',
    })

    const explicitScience = extractPaperFormalMetadata({
      source: 'crossref',
      venue: 'Science Robotics',
      publishedDate: '2024-11',
    })
    expect(explicitScience).toMatchObject({
      venueAbbr: 'Science',
      publicationKind: 'journal',
      publishedYm: '2024-11',
      publishedPrecision: 'month',
    })
  })
})
