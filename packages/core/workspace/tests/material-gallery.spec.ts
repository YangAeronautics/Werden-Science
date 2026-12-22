import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import { afterEach, describe, expect, it } from 'vitest'
import * as workspacePlugin from '../src/index.ts'

const roots: string[] = []

function tempRoot(): string {
  const dir = mkdtempSync(join(tmpdir(), 'werden-mat-ws-'))
  roots.push(dir)
  return dir
}

afterEach(() => {
  while (roots.length > 0) {
    const dir = roots.pop()!
    rmSync(dir, { recursive: true, force: true })
  }
})

describe('SqlMaterialGalleryStore & SqlGlossaryStore', () => {
  it('supports 4-view filtering, survey diversion, re-parse manual lock preservation, idempotent QA distillation, glossary matching, and clean fiber.dispose()', async () => {
    const dataRoot = tempRoot()
    const ctx = new Context()
    const fiber = ctx.plugin(workspacePlugin, { dataRoot })
    await fiber.await()

    const ws = ctx.werdenWorkspace
    ws.upsertTopic({ id: 'topic-slam', slug: 'slam-topic', title: '3DGS SLAM', phase: 'surveying', updatedAt: 1 })

    const methodPaper = ws.paperCatalog.import(
      {
        source: 'arxiv',
        sourceId: '2404.00001',
        title: 'MotionGS: Dynamic 3DGS SLAM',
        authors: ['Zhang', 'Li'],
        year: 2025,
        doi: null,
        arxiv: '2404.00001',
        pmid: null,
        url: 'https://arxiv.org/abs/2404.00001',
      },
      'topic-slam',
    )
    const surveyPaper = ws.paperCatalog.import(
      {
        source: 'arxiv',
        sourceId: '2601.00002',
        title: 'A Survey on 3DGS-SLAM',
        authors: ['Wang'],
        year: 2026,
        doi: null,
        arxiv: '2601.00002',
        pmid: null,
        url: 'https://arxiv.org/abs/2601.00002',
      },
      'topic-slam',
    )

    ws.evidence.saveParse({
      paperId: methodPaper.paperId,
      parseId: 'parse-method-1',
      quality: 'layout',
      blocks: [
        { kind: 'image', page: 2, bbox: [40, 60, 920, 420], text: 'Fig. 1. Overall pipeline of MotionGS SLAM.' },
        { kind: 'table', page: 6, bbox: [50, 120, 900, 560], text: 'Table 1. Quantitative PSNR and ATE RMSE on Replica.' },
      ],
    })
    ws.evidence.saveParse({
      paperId: surveyPaper.paperId,
      parseId: 'parse-survey-1',
      quality: 'layout',
      blocks: [{ kind: 'image', page: 2, bbox: [30, 80, 950, 480], text: 'Fig. 2. Overall structure of the survey.' }],
    })

    const methodMats = ws.evidence.materialsForParse('parse-method-1')
    const surveyMats = ws.evidence.materialsForParse('parse-survey-1')
    expect(methodMats).toHaveLength(2)
    expect(surveyMats).toHaveLength(1)

    const archRec = ws.materialGallery.upsertParsedFigure({
      materialId: methodMats[0]!.materialId,
      anchorId: methodMats[0]!.anchorId,
      paperId: methodPaper.paperId,
      parseId: 'parse-method-1',
      kind: 'figure',
      title: 'MotionGS 整体流水线主图',
      caption: 'Fig. 1. Overall pipeline of MotionGS SLAM.',
      captionZh: '图 1：MotionGS 动态 SLAM 的整体架构流程。',
      summaryTagZh: 'MotionGS 动态重建整体架构图',
      paperType: 'method',
      figureTaxonomy: 'architecture',
      page: 2,
      bbox: [40, 60, 920, 420],
      imageName: 'fig1.png',
      ocrBlocks: [
        { id: 'ocr-1', text: 'Motion Filter Module', bbox: [100, 120, 320, 180] },
      ],
      structuredTranslation: {
        hasDenseText: true,
        titleZh: 'MotionGS 架构模块详解',
        sections: [
          { label: 'Input', sourceText: 'RGB-D Frames', zhText: 'RGB-D 序列输入' },
        ],
      },
      deepExplanation: {
        summaryZh: '从左至右展示运动滤波与可微高斯建图闭环。',
        keyTakeaways: ['联合优化相机位姿与动态掩码'],
      },
    })
    const tblRec = ws.materialGallery.upsertParsedFigure({
      materialId: methodMats[1]!.materialId,
      anchorId: methodMats[1]!.anchorId,
      paperId: methodPaper.paperId,
      parseId: 'parse-method-1',
      kind: 'table',
      title: 'Replica 定量基准表',
      caption: 'Table 1. Quantitative PSNR and ATE RMSE on Replica.',
      captionZh: '表 1：Replica 数据集上的渲染与定位定量对比。',
      summaryTagZh: 'Replica 渲染与跟踪基准结果表',
      paperType: 'method',
      figureTaxonomy: 'result_table',
      page: 6,
      tableNotes: {
        notesOriginal: 'Notes: R=Replica; F2M=Frame-to-Model.',
        notesZh: '注：R=Replica 数据集；F2M=帧到模型配准。',
        abbreviations: [
          { abbr: 'R', expansionEn: 'Replica', expansionZh: 'Replica 数据集' },
          { abbr: 'F2M', expansionEn: 'Frame-to-Model', expansionZh: '帧到模型配准' },
        ],
      },
      deepExplanation: {
        summaryZh: '对比各类 RGB-D SLAM 方法的渲染与定位指标。',
        metricDirections: [
          { metric: 'PSNR', direction: 'higher_better', symbol: '↑', noteZh: '越高越好' },
          { metric: 'ATE RMSE', direction: 'lower_better', symbol: '↓', noteZh: '越低越好' },
        ],
      },
    })
    const surveyRec = ws.materialGallery.upsertParsedFigure({
      materialId: surveyMats[0]!.materialId,
      anchorId: surveyMats[0]!.anchorId,
      paperId: surveyPaper.paperId,
      parseId: 'parse-survey-1',
      kind: 'figure',
      title: '综述结构框图',
      caption: 'Fig. 2. Overall structure of the survey.',
      captionZh: '图 2：3DGS-SLAM 综述章节脉络。',
      summaryTagZh: '综述章节整体架构图',
      paperType: 'survey',
      figureTaxonomy: 'architecture',
      page: 2,
    })

    // 4-view filtering & survey diversion
    expect(ws.materialGallery.list({ viewMode: 'overview' }).map(x => x.materialId)).toEqual([archRec.materialId])
    expect(ws.materialGallery.list({ viewMode: 'overview', includeSurveys: true })).toHaveLength(2)
    expect(ws.materialGallery.list({ viewMode: 'benchmark' }).map(x => x.materialId)).toEqual([tblRec.materialId])
    expect(ws.materialGallery.list({ viewMode: 'compare', ids: [tblRec.materialId, archRec.materialId] }).map(x => x.materialId)).toEqual([
      tblRec.materialId,
      archRec.materialId,
    ])
    const fetchedArch = ws.materialGallery.get(archRec.materialId)
    expect(fetchedArch?.structuredTranslation?.hasDenseText).toBe(true)
    expect(fetchedArch?.structuredTranslation?.sections[0]?.zhText).toBe('RGB-D 序列输入')
    expect(ws.materialGallery.list({ query: 'Motion Filter Module' }).map(m => m.materialId)).toEqual([archRec.materialId])

    // Reject invalid taxonomy
    expect(() => ws.materialGallery.updateMeta(tblRec.materialId, { figureTaxonomy: 'bad' as never })).toThrow(/无效的图表分类/)

    // Manual tagging, taxonomy lock & idempotent QA distillation survive re-parse
    ws.materialGallery.updateMeta(tblRec.materialId, {
      figureTaxonomy: 'method_table',
      manualTags: ['答辩主表', '核心基线'],
      starred: true,
    })
    const qa1 = ws.materialGallery.appendQaInsight(tblRec.materialId, {
      requestKey: 'req-f2m-1',
      questionSummary: 'F2M 有何优势',
      distilledZh: 'F2M 相比逐帧配准显著抑制长程漂移。',
    })
    expect(qa1.deduplicated).toBe(false)
    const qaDup = ws.materialGallery.appendQaInsight(tblRec.materialId, {
      requestKey: 'req-f2m-1',
      questionSummary: '重复请求',
      distilledZh: '不应重复追加',
    })
    expect(qaDup.deduplicated).toBe(true)
    expect(qaDup.record.qaInsights).toHaveLength(1)

    // Re-parse methodPaper -> preserves manualTags, starred, locked figureTaxonomy, and qaInsights
    ws.evidence.saveParse({
      paperId: methodPaper.paperId,
      parseId: 'parse-method-2',
      quality: 'layout',
      blocks: [{ kind: 'table', page: 6, bbox: [50, 120, 900, 560], text: 'Table 1. Quantitative PSNR and ATE RMSE on Replica.' }],
    })
    const newTblMat = ws.evidence.materialsForParse('parse-method-2')[0]!
    const afterReparse = ws.materialGallery.upsertParsedFigure({
      materialId: newTblMat.materialId,
      anchorId: newTblMat.anchorId,
      paperId: methodPaper.paperId,
      parseId: 'parse-method-2',
      kind: 'table',
      title: 'Replica 定量基准表',
      caption: 'Table 1. Quantitative PSNR and ATE RMSE on Replica.',
      summaryTagZh: '自动重算标签',
      paperType: 'method',
      figureTaxonomy: 'result_table',
      page: 6,
    })
    expect(afterReparse.figureTaxonomy).toBe('method_table')
    expect(afterReparse.manualTags).toEqual(['答辩主表', '核心基线'])
    expect(afterReparse.starred).toBe(true)
    expect(afterReparse.qaInsights).toHaveLength(1)
    expect(ws.materialGallery.list({ viewMode: 'custom', tag: '答辩主表' })).toHaveLength(1)

    // Glossary store: Baidu precedence + word-boundary matching
    ws.glossary.upsert({
      canonicalTerm: 'SLAM',
      aliases: ['Simultaneous Localization and Mapping'],
      zhShortTitle: '即时定位与地图构建',
      zhExplanation: '机器人在未知环境中同步估计自身位姿并增量构建环境地图。',
      sourceType: 'baidu_baike',
    })
    ws.glossary.upsertFromTableAbbreviations(tblRec.tableNotes?.abbreviations ?? [], {
      paperId: methodPaper.paperId,
      paperTitle: methodPaper.title,
    })
    const hits = ws.glossary.matchInText('Overall pipeline of MotionGS SLAM using F2M tracking (not ISLAMIC).')
    expect(hits.map(h => h.termKey).sort()).toEqual(['f2m', 'slam'])
    expect(surveyRec.paperTitle).toBe('A Survey on 3DGS-SLAM')

    // Cross-topic linkTopic without duplicating paper rows
    ws.upsertTopic({ id: 'topic-nerf', slug: 'nerf-topic', title: 'NeRF', phase: 'ideating', updatedAt: 2 })
    const paperCountBefore = ws.paperCatalog.count()
    const linked = ws.paperCatalog.linkTopic(methodPaper.paperId, 'topic-nerf')
    expect(linked.topicIds).toEqual(['topic-slam', 'topic-nerf'])
    expect(ws.paperCatalog.linkTopic(methodPaper.paperId, 'topic-nerf').topicIds).toEqual(['topic-slam', 'topic-nerf'])
    expect(ws.paperCatalog.count()).toBe(paperCountBefore)
    expect(ws.paperCatalog.list('topic-nerf').map(p => p.paperId)).toEqual([methodPaper.paperId])
    expect(() => ws.paperCatalog.linkTopic(methodPaper.paperId, 'topic-missing')).toThrow(/unknown topic/)

    // Dispose releases SQLite writer lease so a second workspace instance can open cleanly
    await fiber.dispose()
    await ctx.fiber.dispose()

    const ctx2 = new Context()
    const fiber2 = ctx2.plugin(workspacePlugin, { dataRoot })
    await fiber2.await()
    expect(ctx2.werdenWorkspace.glossary.search('SLAM')).toHaveLength(1)
    await fiber2.dispose()
    await ctx2.fiber.dispose()
  })
})
