import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import { afterEach, describe, expect, it } from 'vitest'
import * as workspacePlugin from '../src/index.ts'

const roots: string[] = []

function tempRoot(): string {
  const dir = mkdtempSync(join(tmpdir(), 'werden-mat-v3-'))
  roots.push(dir)
  return dir
}

afterEach(() => {
  while (roots.length > 0) {
    const dir = roots.pop()!
    rmSync(dir, { recursive: true, force: true })
  }
})

describe('Material Library V3 workspace stores', () => {
  it('persists paper_metadata_ext, enforces domain manual lock, and supports V3 multi-dimensional filtering', async () => {
    const dataRoot = tempRoot()
    const ctx = new Context()
    const fiber = ctx.plugin(workspacePlugin, { dataRoot })
    await fiber.await()

    const ws = ctx.werdenWorkspace
    ws.upsertTopic({ id: 'topic-v3', slug: 'v3-topic', title: 'Material V3', phase: 'surveying', updatedAt: 1 })

    const pCvpr = ws.paperCatalog.import(
      {
        source: 'crossref',
        sourceId: 'cvpr-2024-1',
        title: 'Gaussian Splatting for 3D Perception',
        authors: ['Alice'],
        year: 2024,
        doi: '10.1109/cvpr.2024.0001',
        arxiv: null,
        pmid: null,
        url: 'https://example.org/cvpr1',
      },
      'topic-v3',
    )
    const pCvprw = ws.paperCatalog.import(
      {
        source: 'crossref',
        sourceId: 'cvprw-2024-2',
        title: 'Workshop Benchmark on Dynamic Scenes',
        authors: ['Bob'],
        year: 2024,
        doi: '10.1109/cvprw.2024.0002',
        arxiv: null,
        pmid: null,
        url: 'https://example.org/cvprw2',
      },
      'topic-v3',
    )
    const pPreprint = ws.paperCatalog.import(
      {
        source: 'arxiv',
        sourceId: '2503.01234',
        title: 'Preprint World Model Scaling',
        authors: ['Carol'],
        year: 2025,
        doi: null,
        arxiv: '2503.01234',
        pmid: null,
        url: 'https://arxiv.org/abs/2503.01234',
      },
      'topic-v3',
    )

    // All newly imported papers start as legacy_pending until upgraded
    expect(pCvpr.migrationStatus).toBe('legacy_pending')
    expect(ws.paperCatalog.listLegacyPending()).toHaveLength(3)

    // Invalid metadata rejected cleanly
    expect(() => ws.paperCatalog.updateMetadataExt(pCvpr.paperId, { publishedYm: '2024-13' })).toThrow(/YYYY/)
    expect(() => ws.paperCatalog.updateMetadataExt(pCvpr.paperId, { publicationKind: 'blog' as never })).toThrow(/无效的发表类型/)
    expect(() => ws.paperCatalog.updateMetadataExt('missing-paper', { domains: ['CV'] })).toThrow(/not found/)

    // Manual update locks domains and auto-infers precision
    const updatedCvpr = ws.paperCatalog.updateMetadataExt(pCvpr.paperId, {
      domains: ['3D Vision', 'SLAM'],
      venueAbbr: 'CVPR',
      venueFull: 'IEEE/CVF Conference on Computer Vision and Pattern Recognition',
      publicationKind: 'conference',
      publishedYm: '2024-06',
      volumeYm: '2024-07',
      migrationStatus: 'v3_ready',
    })
    expect(updatedCvpr.domains).toEqual(['3D Vision', 'SLAM'])
    expect(updatedCvpr.domainsLocked).toBe(true)
    expect(updatedCvpr.publishedPrecision).toBe('month')
    expect(updatedCvpr.migrationStatus).toBe('v3_ready')

    // Auto update respects domainsLocked while updating unlocked fields
    const afterAutoPaper = ws.paperCatalog.updateMetadataExt(
      pCvpr.paperId,
      { domains: ['Overwritten Domain'], preprintYm: '2024-01' },
      { source: 'auto' },
    )
    expect(afterAutoPaper.domains).toEqual(['3D Vision', 'SLAM'])
    expect(afterAutoPaper.preprintYm).toBe('2024-01')

    // Searchable by venueAbbr and domain
    expect(ws.paperCatalog.search('CVPR', null).map(p => p.paperId)).toContain(pCvpr.paperId)

    ws.paperCatalog.updateMetadataExt(pCvprw.paperId, {
      domains: ['Robotics'],
      venueAbbr: 'CVPRW',
      venueFull: 'CVPR Workshops',
      publicationKind: 'workshop',
      publishedYm: '2024',
      migrationStatus: 'v3_ready',
    })
    ws.paperCatalog.updateMetadataExt(pPreprint.paperId, {
      domains: ['World Models'],
      venueAbbr: 'arXiv',
      publicationKind: 'preprint',
      preprintYm: '2025-03',
      migrationStatus: 'v3_ready',
    })
    expect(ws.paperCatalog.listLegacyPending()).toHaveLength(0)

    // Register parsed materials for all three papers
    for (const [paper, parseId, text] of [
      [pCvpr, 'parse-cvpr', 'Fig. 1. Architecture pipeline.'],
      [pCvprw, 'parse-cvprw', 'Table 1. Quantitative benchmark.'],
      [pPreprint, 'parse-pre', 'Fig. 2. Failure cases on long horizon.'],
    ] as const) {
      ws.evidence.saveParse({
        paperId: paper.paperId,
        parseId,
        quality: 'layout',
        blocks: [{ kind: 'image', page: 1, bbox: [0, 0, 500, 500], text }],
      })
    }

    const mCvpr = ws.evidence.materialsForParse('parse-cvpr')[0]!
    const mCvprw = ws.evidence.materialsForParse('parse-cvprw')[0]!
    const mPre = ws.evidence.materialsForParse('parse-pre')[0]!

    // Custom purpose tag creation, dedupe & listing
    const customTag = ws.materialGallery.addCustomPurposeTag('validation_analysis', '跨域泛化测试')
    const customTagDup = ws.materialGallery.addCustomPurposeTag('validation_analysis', '跨域泛化测试')
    expect(customTagDup.tagId).toBe(customTag.tagId)
    expect(ws.materialGallery.listCustomPurposeTags('validation_analysis')).toHaveLength(1)
    expect(() => ws.materialGallery.addCustomPurposeTag('bad' as never, 'x')).toThrow(/无效的研究用途/)

    ws.materialGallery.upsertParsedFigure({
      materialId: mCvpr.materialId,
      anchorId: mCvpr.anchorId,
      paperId: pCvpr.paperId,
      parseId: 'parse-cvpr',
      kind: 'figure',
      title: 'Fig 1',
      caption: 'Fig. 1. Architecture pipeline.',
      summaryTagZh: '三维感知整体架构',
      paperType: 'method',
      figureTaxonomy: 'architecture',
      purposePrimary: { l1: 'method_system', l2: '整体架构' },
      purposeSecondary: [{ l1: 'validation_analysis', l2: '跨域泛化测试' }],
      analysisState: 'done',
      analysisModel: 'gpt-4o',
    })
    ws.materialGallery.upsertParsedFigure({
      materialId: mCvprw.materialId,
      anchorId: mCvprw.anchorId,
      paperId: pCvprw.paperId,
      parseId: 'parse-cvprw',
      kind: 'table',
      title: 'Table 1',
      caption: 'Table 1. Quantitative benchmark.',
      summaryTagZh: '动态场景定量对比',
      paperType: 'benchmark',
      figureTaxonomy: 'result_table',
      purposePrimary: { l1: 'results_comparison', l2: '主结果对比' },
    })
    // Preprint figure kept without purposePrimary -> legacy_pending
    ws.materialGallery.upsertParsedFigure({
      materialId: mPre.materialId,
      anchorId: mPre.anchorId,
      paperId: pPreprint.paperId,
      parseId: 'parse-pre',
      kind: 'figure',
      title: 'Fig 2',
      caption: 'Fig. 2. Failure cases on long horizon.',
      summaryTagZh: '长时程失败案例',
      paperType: 'method',
      figureTaxonomy: 'other',
    })

    // Effective domains inherit paper domains & support multi-select OR
    expect(ws.materialGallery.list({ domains: ['SLAM', 'Robotics'] }).map(m => m.materialId).sort()).toEqual(
      [mCvpr.materialId, mCvprw.materialId].sort(),
    )
    // Venue search 'CVPR' hits both CVPR and CVPRW, while exact multi-select separates them
    expect(ws.materialGallery.list({ venueQuery: 'CVPR' })).toHaveLength(2)
    expect(ws.materialGallery.list({ venues: ['CVPR'] }).map(m => m.materialId)).toEqual([mCvpr.materialId])
    expect(ws.materialGallery.list({ venues: ['CVPRW'] }).map(m => m.materialId)).toEqual([mCvprw.materialId])

    // Date range: sub-year excludes year-only unless includeUnknownMonth; full-year auto-includes year-only
    expect(
      ws.materialGallery.list({ publishedFromYm: '2024-03', publishedToYm: '2024-08' }).map(m => m.materialId),
    ).toEqual([mCvpr.materialId])
    expect(
      ws.materialGallery
        .list({ publishedFromYm: '2024-03', publishedToYm: '2024-08', includeUnknownMonth: true })
        .map(m => m.materialId)
        .sort(),
    ).toEqual([mCvpr.materialId, mCvprw.materialId].sort())
    expect(
      ws.materialGallery
        .list({ publishedFromYm: '2024-01', publishedToYm: '2024-12' })
        .map(m => m.materialId)
        .sort(),
    ).toEqual([mCvpr.materialId, mCvprw.materialId].sort())

    // Preprint excluded on 2025 range unless includePreprints=true
    expect(ws.materialGallery.list({ publishedFromYm: '2025-01', publishedToYm: '2025-12' })).toHaveLength(0)
    expect(
      ws.materialGallery
        .list({ publishedFromYm: '2025-01', publishedToYm: '2025-12', includePreprints: true })
        .map(m => m.materialId),
    ).toEqual([mPre.materialId])

    // Purpose L1 + secondary custom L2 match
    expect(ws.materialGallery.list({ purposeL1: 'validation_analysis', purposeL2: '跨域泛化测试' }).map(m => m.materialId)).toEqual([
      mCvpr.materialId,
    ])
    expect(ws.materialGallery.listLegacyPending().map(m => m.materialId)).toEqual([mPre.materialId])
    expect(ws.materialGallery.removeCustomPurposeTag(customTag.tagId)).toBe(true)

    // Paper without venueAbbr must keep venue undefined (never leak ARXIV / CROSSREF / LOCAL)
    const pNoVenue = ws.paperCatalog.import(
      {
        source: 'arxiv',
        sourceId: '2504.99999',
        title: 'No Venue Yet Paper',
        authors: ['Dan'],
        year: null,
        doi: null,
        arxiv: '2504.99999',
        pmid: null,
        url: '',
      },
      'topic-v3',
    )
    ws.evidence.saveParse({
      paperId: pNoVenue.paperId,
      parseId: 'parse-novenue',
      quality: 'layout',
      blocks: [{ kind: 'image', page: 1, bbox: [0, 0, 200, 200], text: 'Fig. 1. Unverified venue.' }],
    })
    const mNoVenue = ws.evidence.materialsForParse('parse-novenue')[0]!
    const savedNoVenue = ws.materialGallery.upsertParsedFigure({
      materialId: mNoVenue.materialId,
      anchorId: mNoVenue.anchorId,
      paperId: pNoVenue.paperId,
      parseId: 'parse-novenue',
      kind: 'figure',
      title: 'Fig 1',
      caption: 'Fig. 1. Unverified venue.',
      summaryTagZh: '未核实刊会测试图',
      paperType: 'method',
      figureTaxonomy: 'other',
    })
    expect(savedNoVenue.venue).toBeUndefined()
    expect(ws.materialGallery.list({ limit: 50 }).find(m => m.materialId === mNoVenue.materialId)?.venue).toBeUndefined()

    await fiber.dispose()
    await ctx.fiber.dispose()
  })

  it('protects manual locks, archives history, supports per-segment candidate adoption, cross-figure dialogue, glossary V3, and reload', async () => {
    const dataRoot = tempRoot()
    const ctx = new Context()
    const fiber = ctx.plugin(workspacePlugin, { dataRoot })
    await fiber.await()

    const ws = ctx.werdenWorkspace
    ws.upsertTopic({ id: 'topic-lock', slug: 'lock-topic', title: 'Lock & Dialogue', phase: 'surveying', updatedAt: 1 })
    const paper = ws.paperCatalog.import(
      {
        source: 'crossref',
        sourceId: 'lock-paper-1',
        title: 'Unified Radiance Field Architecture',
        authors: ['Chen'],
        year: 2025,
        doi: '10.1000/lock.2025.1',
        arxiv: null,
        pmid: null,
        url: 'https://example.org/lock1',
      },
      'topic-lock',
    )
    ws.paperCatalog.updateMetadataExt(paper.paperId, {
      domains: ['Paper Default Domain'],
      venueAbbr: 'ICCV',
      publicationKind: 'conference',
      publishedYm: '2025-10',
      migrationStatus: 'v3_ready',
    })

    ws.evidence.saveParse({
      paperId: paper.paperId,
      parseId: 'parse-v1',
      quality: 'layout',
      blocks: [
        { kind: 'image', page: 2, bbox: [10, 20, 900, 400], text: 'Fig. 1. Architecture and ablation.' },
        { kind: 'table', page: 5, bbox: [10, 30, 900, 500], text: 'Table 1. Quantitative results.' },
      ],
    })
    const [figMat, tblMat] = ws.evidence.materialsForParse('parse-v1')

    const initial = ws.materialGallery.upsertParsedFigure({
      materialId: figMat!.materialId,
      anchorId: figMat!.anchorId,
      paperId: paper.paperId,
      parseId: 'parse-v1',
      kind: 'figure',
      title: 'Fig 1',
      caption: 'Fig. 1. Architecture and ablation.',
      summaryTagZh: '自动初稿标题',
      paperType: 'method',
      figureTaxonomy: 'architecture',
      page: 2,
      purposePrimary: { l1: 'method_system', l2: '整体架构' },
      deepExplanation: {
        summaryZh: '初版第一段输入说明。\n\n初版第二段输出说明。',
        keyTakeaways: ['初版要点'],
      },
      analysisModel: 'model-v1',
      analysisState: 'done',
    })
    expect(initial.effectiveDomains).toEqual(['Paper Default Domain'])

    // Manual edits acquire independent locks and archive prior explanation
    const locked = ws.materialGallery.updateMeta(figMat!.materialId, {
      summaryTitleZh: '人工精修总概括：架构与消融全貌',
      domainOverrides: ['3DGS', 'Neural Rendering'],
      purposePrimary: { l1: 'validation_analysis', l2: '消融实验' },
      purposeSecondary: [{ l1: 'method_system', l2: '整体架构' }],
      deepExplanation: {
        summaryZh: '人工第一段：保留我写的架构说明。\n\n人工第二段：等待补充消融数据。',
        keyTakeaways: ['人工要点'],
      },
    })
    expect(locked.summaryLocked).toBe(true)
    expect(locked.domainsLocked).toBe(true)
    expect(locked.purposeLocked).toBe(true)
    expect(locked.analysisLocked).toBe(true)
    expect(locked.effectiveDomains).toEqual(['3DGS', 'Neural Rendering'])
    expect(ws.materialGallery.listAnalysisHistory(figMat!.materialId)).toHaveLength(1)
    expect(ws.materialGallery.listAnalysisHistory(figMat!.materialId)[0]?.reason).toBe('manual_edit')

    // Auto update does NOT overwrite locked fields; creates analysisCandidate instead
    const afterAuto = ws.materialGallery.updateMeta(
      figMat!.materialId,
      {
        summaryTitleZh: '后台重算标题不应覆盖',
        domainOverrides: ['Wrong Auto Domain'],
        purposePrimary: { l1: 'data_setup', l2: '数据样本' },
        deepExplanation: {
          summaryZh: '新版第一段：模型重写架构。\n\n新版第二段：消融显示去噪提升 1.8 dB PSNR。',
          keyTakeaways: ['新版要点 A', '新版要点 B'],
        },
        analysisModel: 'model-v2',
        analysisSources: [{ kind: 'sentence', page: 4, label: 'Sec 4.2', quote: 'improves PSNR by 1.8 dB' }],
      },
      { source: 'auto' },
    )
    expect(afterAuto.summaryTitleZh).toBe('人工精修总概括：架构与消融全貌')
    expect(afterAuto.effectiveDomains).toEqual(['3DGS', 'Neural Rendering'])
    expect(afterAuto.purposePrimary).toEqual({ l1: 'validation_analysis', l2: '消融实验' })
    expect(afterAuto.deepExplanation?.summaryZh).toContain('人工第二段：等待补充消融数据')
    expect(afterAuto.analysisCandidate?.model).toBe('model-v2')

    // Adopt ONLY paragraph index 1 + takeaways from candidate, keeping manual paragraph 0 intact
    const partialAdopted = ws.materialGallery.adoptAnalysisCandidate(figMat!.materialId, {
      adoptParagraphIndices: [1],
      adoptTakeaways: true,
    })
    expect(partialAdopted.deepExplanation?.summaryZh).toBe(
      '人工第一段：保留我写的架构说明。\n\n新版第二段：消融显示去噪提升 1.8 dB PSNR。',
    )
    expect(partialAdopted.deepExplanation?.keyTakeaways).toEqual(['新版要点 A', '新版要点 B'])
    expect(partialAdopted.analysisCandidate?.adoptedSegments).toEqual(['para:1', 'takeaways'])

    // Dismiss remaining candidate
    const dismissed = ws.materialGallery.adoptAnalysisCandidate(figMat!.materialId, { dismissCandidate: true })
    expect(dismissed.analysisCandidate).toBeUndefined()
    expect(() => ws.materialGallery.adoptAnalysisCandidate(figMat!.materialId, { adoptAll: true })).toThrow(/无待采纳候选/)

    // Re-parse on a new parseId still preserves all locks and queues a fresh candidate
    ws.evidence.saveParse({
      paperId: paper.paperId,
      parseId: 'parse-v2',
      quality: 'layout',
      blocks: [{ kind: 'image', page: 2, bbox: [10, 20, 900, 400], text: 'Fig. 1. Architecture and ablation.' }],
    })
    const reparsedMat = ws.evidence.materialsForParse('parse-v2')[0]!
    const afterReparse = ws.materialGallery.upsertParsedFigure({
      materialId: reparsedMat.materialId,
      anchorId: reparsedMat.anchorId,
      paperId: paper.paperId,
      parseId: 'parse-v2',
      kind: 'figure',
      title: 'Fig 1 v2',
      caption: 'Fig. 1. Architecture and ablation.',
      summaryTagZh: '重解析自动标题',
      paperType: 'method',
      figureTaxonomy: 'architecture',
      page: 2,
      purposePrimary: { l1: 'background_problem', l2: '研究动机' },
      deepExplanation: { summaryZh: '重解析新候选正文。', keyTakeaways: ['重解析要点'] },
      analysisModel: 'model-v3',
    })
    expect(afterReparse.summaryTitleZh).toBe('人工精修总概括：架构与消融全貌')
    expect(afterReparse.effectiveDomains).toEqual(['3DGS', 'Neural Rendering'])
    expect(afterReparse.purposePrimary).toEqual({ l1: 'validation_analysis', l2: '消融实验' })
    expect(afterReparse.analysisCandidate?.deepExplanation?.summaryZh).toBe('重解析新候选正文。')

    // Adopt all clears candidate and archives previous version
    const adoptedAll = ws.materialGallery.adoptAnalysisCandidate(reparsedMat.materialId, { adoptAll: true })
    expect(adoptedAll.deepExplanation?.summaryZh).toBe('重解析新候选正文。')
    expect(adoptedAll.analysisCandidate).toBeUndefined()
    expect(ws.materialGallery.listAnalysisHistory(reparsedMat.materialId)[0]?.reason).toBe('candidate_adopt')

    // Same-paper cross-figure dialogue persisted per paperId
    expect(ws.materialGallery.getPaperDialogue(paper.paperId).turns).toHaveLength(0)
    ws.materialGallery.appendPaperDialogueTurn(paper.paperId, {
      role: 'user',
      content: '图 1 的去噪模块对表 1 指标有什么影响？',
      materialId: reparsedMat.materialId,
      figureLabel: 'Fig. 1',
    })
    const dlg = ws.materialGallery.appendPaperDialogueTurn(paper.paperId, {
      role: 'assistant',
      content: '结合表 1 可见 PSNR 提升 1.8 dB；对收敛速度的影响文中未说明（假设 / 待验证）。',
      materialId: tblMat!.materialId,
      figureLabel: 'Table 1',
      model: 'gpt-4o',
      speculative: true,
    })
    expect(dlg.turns).toHaveLength(2)
    expect(dlg.turns[0]?.materialId).toBe(reparsedMat.materialId)
    expect(dlg.turns[1]?.materialId).toBe(tblMat!.materialId)
    expect(dlg.turns[1]?.speculative).toBe(true)
    expect(() => ws.materialGallery.appendPaperDialogueTurn('missing', { role: 'user', content: 'hi' })).toThrow(/未找到论文/)

    // Glossary V3 fields + priority protection against table_notes downgrade
    const term = ws.glossary.upsert({
      canonicalTerm: 'PSNR',
      englishFullName: 'Peak Signal-to-Noise Ratio',
      zhShortTitle: '峰值信噪比',
      zhExplanation: '衡量重建图像与参考真值之间像素级保真度的经典客观指标。',
      formula: '10 * log10(MAX^2 / MSE)',
      sourceLabel: 'IEEE Signal Processing Glossary',
      sourceUrl: 'https://example.org/psnr',
      sourceType: 'ai_global',
    })
    expect(term.englishFullName).toBe('Peak Signal-to-Noise Ratio')
    expect(term.formula).toContain('log10')
    expect(ws.glossary.search('Peak Signal-to-Noise')).toHaveLength(1)
    expect(ws.glossary.matchInText('We evaluate Peak Signal-to-Noise Ratio on Replica.').map(t => t.termKey)).toEqual(['psnr'])

    ws.glossary.upsertFromTableAbbreviations([{ abbr: 'PSNR', expansionEn: 'Peak Signal-to-Noise Ratio' }])
    expect(ws.glossary.get('PSNR')?.sourceType).toBe('ai_global')

    // Dispose and reopen workspace to verify durability across restart
    await fiber.dispose()
    await ctx.fiber.dispose()

    const ctx2 = new Context()
    const fiber2 = ctx2.plugin(workspacePlugin, { dataRoot })
    await fiber2.await()
    expect(ctx2.werdenWorkspace.materialGallery.getPaperDialogue(paper.paperId).turns).toHaveLength(2)
    expect(ctx2.werdenWorkspace.glossary.get('PSNR')?.formula).toBe('10 * log10(MAX^2 / MSE)')
    ctx2.werdenWorkspace.materialGallery.clearPaperDialogue(paper.paperId)
    expect(ctx2.werdenWorkspace.materialGallery.getPaperDialogue(paper.paperId).turns).toHaveLength(0)
    await fiber2.dispose()
    await ctx2.fiber.dispose()
  })
})
