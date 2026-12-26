import { listenFetchSafeServer } from '../../../../scripts/test-support/fetch-safe-ports.ts'
import { mkdtempSync, rmSync } from 'node:fs'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import * as workspace from '@werden-science/dsh-workspace'
import { describe, expect, it } from 'vitest'
import * as bridge from '../src/index.ts'
import type { MaterialV3EnrichmentProvider } from '../src/materials.ts'

async function startBridgeHarness() {
  const root = mkdtempSync(join(tmpdir(), 'werden-bridge-v3-'))
  const ctx = new Context()
  let handler: ((req: IncomingMessage, res: ServerResponse) => Promise<void>) | undefined
  const server = createServer((req, res) => (handler ? void handler(req, res) : res.writeHead(404).end()))
  await listenFetchSafeServer(server)
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/werden/api/`

  await ctx.plugin(workspace, { dataRoot: root }).await()
  const ws = ctx.werdenWorkspace
  ctx.provide('webServer' as never, {
    register: (r: { path: string; handler: typeof handler }) => {
      handler = r.handler
      return () => {
        handler = undefined
      }
    },
  } as never)
  ctx.provide('connection' as never, {
    fetch: { register: () => async () => {} },
    admit: (req: IncomingMessage) =>
      req.headers.cookie === 'owner'
        ? { peer: { principal: { kind: 'owner' }, signal: new AbortController().signal } }
        : { rejection: 401 },
  } as never)
  ctx.provide('werdenAgents' as never, { listDomains: () => [] } as never)
  ctx.provide('sessionController' as never, {
    state: async () => ({ running: false }),
    prompt: async () => ({ opId: 'op' }),
    events: async () => ({ records: [], hasMore: false }),
  } as never)

  const fiber = ctx.plugin(bridge, { fetchImpl: async () => new Response('not found', { status: 404 }) })
  await fiber.await()

  const get = (p: string) => fetch(base + p, { headers: { cookie: 'owner' } })
  const sendJson = (method: string, p: string, body?: unknown) =>
    fetch(base + p, {
      method,
      headers: { cookie: 'owner', 'content-type': 'application/json' },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    })
  const cleanup = async () => {
    await fiber.dispose()
    await ctx.fiber.dispose()
    server.closeAllConnections()
    await new Promise<void>(r => server.close(() => r()))
    rmSync(root, { recursive: true, force: true })
  }
  return { root, ctx, ws, fiber, base, get, sendJson, cleanup }
}

describe('bridge Material Library V3 routes', () => {
  it('exposes honest V3 snapshot metadata, multi-dimensional filters, independent locks, candidate adoption, history, and custom purpose CRUD', async () => {
    const env = await startBridgeHarness()
    try {
      const { ws, get, sendJson } = env
      ws.upsertTopic({ id: 't-v3', slug: 'v3-bridge', title: 'V3 Bridge', phase: 'surveying', updatedAt: 1 })

      const pCvpr = ws.paperCatalog.import(
        { source: 'crossref', sourceId: 'cvpr-1', title: 'CVPR Paper', authors: ['A'], year: 2024, doi: '10.1000/c1', arxiv: null, pmid: null, url: '' },
        't-v3',
      )
      const pCvprw = ws.paperCatalog.import(
        { source: 'crossref', sourceId: 'cvprw-1', title: 'CVPRW Paper', authors: ['B'], year: 2024, doi: '10.1000/c2', arxiv: null, pmid: null, url: '' },
        't-v3',
      )
      const pUnverified = ws.paperCatalog.import(
        { source: 'arxiv', sourceId: '2503.00111', title: 'Preprint Only Paper', authors: ['C'], year: null, doi: null, arxiv: '2503.00111', pmid: null, url: '' },
        't-v3',
      )

      ws.paperCatalog.updateMetadataExt(pCvpr.paperId, {
        domains: ['3D Vision', 'SLAM'],
        venueAbbr: 'CVPR',
        venueFull: 'IEEE/CVF CVPR',
        publicationKind: 'conference',
        publishedYm: '2024-06',
        migrationStatus: 'v3_ready',
      })
      ws.paperCatalog.updateMetadataExt(pCvprw.paperId, {
        domains: ['Robotics'],
        venueAbbr: 'CVPRW',
        venueFull: 'CVPR Workshop on Embodied AI',
        publicationKind: 'workshop',
        publishedYm: '2024',
        migrationStatus: 'v3_ready',
      })
      ws.paperCatalog.updateMetadataExt(pUnverified.paperId, {
        domains: ['World Models'],
        publicationKind: 'preprint',
        preprintYm: '2025-03',
        migrationStatus: 'legacy_pending',
      })

      for (const [paper, parseId, text] of [
        [pCvpr, 'p-cvpr', 'Fig. 1. Architecture.'],
        [pCvprw, 'p-cvprw', 'Table 1. Quantitative results.'],
        [pUnverified, 'p-pre', 'Fig. 2. Preprint curve.'],
      ] as const) {
        ws.evidence.saveParse({ paperId: paper.paperId, parseId, quality: 'layout', blocks: [{ kind: 'image', page: 1, bbox: [0, 0, 500, 500], text }] })
      }
      const m1 = ws.evidence.materialsForParse('p-cvpr')[0]!
      const m2 = ws.evidence.materialsForParse('p-cvprw')[0]!
      const m3 = ws.evidence.materialsForParse('p-pre')[0]!

      ws.materialGallery.upsertParsedFigure({
        materialId: m1.materialId, anchorId: m1.anchorId, paperId: pCvpr.paperId, parseId: 'p-cvpr',
        kind: 'figure', title: 'Fig 1', caption: 'Fig. 1. Architecture.', summaryTagZh: '初版总概括',
        paperType: 'method', figureTaxonomy: 'architecture',
        purposePrimary: { l1: 'method_system', l2: '整体架构' },
        purposeSecondary: [{ l1: 'validation_analysis', l2: '消融实验' }],
        deepExplanation: { summaryZh: '初版第一段。\n\n初版第二段。', keyTakeaways: ['初版要点'] },
        analysisState: 'done', analysisModel: 'gpt-4o',
      })
      ws.materialGallery.upsertParsedFigure({
        materialId: m2.materialId, anchorId: m2.anchorId, paperId: pCvprw.paperId, parseId: 'p-cvprw',
        kind: 'table', title: 'Table 1', caption: 'Table 1. Quantitative results.', summaryTagZh: '工作坊定量结果',
        paperType: 'benchmark', figureTaxonomy: 'result_table',
        purposePrimary: { l1: 'results_comparison', l2: '主结果对比' },
      })
      ws.materialGallery.upsertParsedFigure({
        materialId: m3.materialId, anchorId: m3.anchorId, paperId: pUnverified.paperId, parseId: 'p-pre',
        kind: 'figure', title: 'Fig 2', caption: 'Fig. 2. Preprint curve.', summaryTagZh: '预印本曲线',
        paperType: 'method', figureTaxonomy: 'ablation_curve',
      })

      // 1. Snapshot does NOT fake venue as source.toUpperCase() or backfill current year
      const snap = (await (await get('snapshot')).json()) as {
        papers: Array<{ paperId: string; venue: string | null; venueAbbr: string | null; year: number | null; domains: string[]; migrationStatus: string }>
      }
      const snapUnverified = snap.papers.find(p => p.paperId === pUnverified.paperId)
      expect(snapUnverified).toMatchObject({ venue: null, venueAbbr: null, year: null, migrationStatus: 'legacy_pending' })
      const snapCvpr = snap.papers.find(p => p.paperId === pCvpr.paperId)
      expect(snapCvpr).toMatchObject({ venueAbbr: 'CVPR', domains: ['3D Vision', 'SLAM'], migrationStatus: 'v3_ready' })

      // 2. Multi-dimensional filtering: domains OR, venues separate vs venueQuery, date range + unknownMonth + preprints, purpose L1/L2
      const byDomains = (await (await get('materials?domains=SLAM&domains=Robotics')).json()) as { materials: { materialId: string }[] }
      expect(byDomains.materials.map(m => m.materialId).sort()).toEqual([m1.materialId, m2.materialId].sort())
      const byVenueSearch = (await (await get('materials?venueQuery=CVPR')).json()) as { materials: { materialId: string }[] }
      expect(byVenueSearch.materials).toHaveLength(2)
      const byExactVenue = (await (await get('materials?venues=CVPR')).json()) as { materials: { materialId: string }[] }
      expect(byExactVenue.materials.map(m => m.materialId)).toEqual([m1.materialId])
      const bySubYear = (await (await get('materials?publishedFrom=2024-03&publishedTo=2024-08')).json()) as { materials: { materialId: string }[] }
      expect(bySubYear.materials.map(m => m.materialId)).toEqual([m1.materialId])
      const bySubYearIncUnknown = (await (await get('materials?publishedFrom=2024-03&publishedTo=2024-08&includeUnknownMonth=true')).json()) as { materials: { materialId: string }[] }
      expect(bySubYearIncUnknown.materials).toHaveLength(2)
      const byPreprintOff = (await (await get('materials?publishedFrom=2025-01&publishedTo=2025-12')).json()) as { materials: { materialId: string }[] }
      expect(byPreprintOff.materials).toHaveLength(0)
      const byPreprintOn = (await (await get('materials?publishedFrom=2025-01&publishedTo=2025-12&includePreprints=true')).json()) as { materials: { materialId: string }[] }
      expect(byPreprintOn.materials.map(m => m.materialId)).toEqual([m3.materialId])
      const bySecondaryPurpose = (await (await get(`materials?purposeL1=validation_analysis&purposeL2=${encodeURIComponent('消融实验')}`)).json()) as { materials: { materialId: string }[] }
      expect(bySecondaryPurpose.materials.map(m => m.materialId)).toEqual([m1.materialId])
      expect((await get('materials?purposeL1=invalid_l1')).status).toBe(400)

      // 3. Custom purpose tags CRUD
      const createdTag = (await (await sendJson('POST', 'materials/purpose-tags', { l1: 'validation_analysis', l2: '跨传感器泛化' })).json()) as { tag: { tagId: string; l2: string } }
      expect(createdTag.tag.l2).toBe('跨传感器泛化')
      const listedTags = (await (await get('materials/purpose-tags?l1=validation_analysis')).json()) as { groups: unknown[]; customTags: { tagId: string }[] }
      expect(listedTags.groups).toHaveLength(6)
      expect(listedTags.customTags.map(t => t.tagId)).toContain(createdTag.tag.tagId)
      expect((await sendJson('POST', 'materials/purpose-tags', { l1: 'bad', l2: 'x' })).status).toBe(400)
      expect((await sendJson('DELETE', `materials/purpose-tags/${createdTag.tag.tagId}`)).status).toBe(200)
      expect((await sendJson('DELETE', 'materials/purpose-tags/missing-id')).status).toBe(404)

      // 4. Independent locks + auto candidate creation + per-segment adoption + history
      const locked = (await (
        await sendJson('PATCH', `materials/${m1.materialId}`, {
          summaryTitleZh: '人工锁定总概括',
          domainOverrides: ['Neural Rendering'],
          purposePrimary: { l1: 'method_system', l2: '模块设计' },
          deepExplanation: { summaryZh: '人工段一。\n\n人工段二。', keyTakeaways: ['人工要点'] },
        })
      ).json()) as { summaryLocked: boolean; domainsLocked: boolean; purposeLocked: boolean; analysisLocked: boolean }
      expect(locked).toMatchObject({ summaryLocked: true, domainsLocked: true, purposeLocked: true, analysisLocked: true })
      expect((await sendJson('PATCH', `materials/${m1.materialId}`, { purposePrimary: { l1: 'bad', l2: 'x' } })).status).toBe(400)

      const autoRun = (await (
        await sendJson('PATCH', `materials/${m1.materialId}`, {
          source: 'auto',
          summaryTitleZh: '自动标题不得覆盖',
          deepExplanation: { summaryZh: '候选段一。\n\n候选段二：消融提升 2.1 dB。', keyTakeaways: ['候选要点'] },
          analysisModel: 'gpt-4o-v2',
        })
      ).json()) as { summaryTitleZh: string; deepExplanation: { summaryZh: string }; analysisCandidate?: { model?: string } }
      expect(autoRun.summaryTitleZh).toBe('人工锁定总概括')
      expect(autoRun.deepExplanation.summaryZh).toBe('人工段一。\n\n人工段二。')
      expect(autoRun.analysisCandidate?.model).toBe('gpt-4o-v2')

      const adoptedSeg = (await (
        await sendJson('POST', `materials/${m1.materialId}/candidate/adopt`, { adoptParagraphIndices: [1], adoptTakeaways: true })
      ).json()) as { deepExplanation: { summaryZh: string; keyTakeaways: string[] } }
      expect(adoptedSeg.deepExplanation.summaryZh).toBe('人工段一。\n\n候选段二：消融提升 2.1 dB。')
      expect(adoptedSeg.deepExplanation.keyTakeaways).toEqual(['候选要点'])

      const adoptedAll = (await (
        await sendJson('POST', `materials/${m1.materialId}/candidate/adopt`, { adoptAll: true })
      ).json()) as { analysisCandidate?: unknown }
      expect(adoptedAll.analysisCandidate).toBeUndefined()
      expect((await sendJson('POST', `materials/${m1.materialId}/candidate/adopt`, { adoptAll: true })).status).toBe(404)

      const hist = (await (await get(`materials/${m1.materialId}/history`)).json()) as { history: { reason: string }[] }
      expect(hist.history.length).toBeGreaterThanOrEqual(2)
    } finally {
      await env.cleanup()
    }
  })

  it('handles V3 glossary define without boilerplate, same-paper cross-figure dialogue, legacy upgrade, and clean dispose', async () => {
    const env = await startBridgeHarness()
    try {
      const { ctx, ws, fiber, get, sendJson } = env
      ws.upsertTopic({ id: 't-dlg', slug: 'dlg-topic', title: 'Dialogue & Glossary', phase: 'surveying', updatedAt: 1 })
      const paper = ws.paperCatalog.import(
        { source: 'arxiv', sourceId: '2502.00001', title: 'Multi-View Diffusion', authors: ['Lin'], year: 2025, doi: null, arxiv: '2502.00001', pmid: null, url: '' },
        't-dlg',
      )
      ws.evidence.saveParse({
        paperId: paper.paperId,
        parseId: 'parse-d1',
        quality: 'layout',
        blocks: [
          { kind: 'image', page: 2, bbox: [0, 0, 500, 500], text: 'Fig. 1. Architecture.' },
          { kind: 'table', page: 5, bbox: [0, 0, 500, 500], text: 'Table 1. Quantitative results.' },
        ],
      })
      const [figMat, tblMat] = ws.evidence.materialsForParse('parse-d1')
      ws.materialGallery.upsertParsedFigure({
        materialId: figMat!.materialId, anchorId: figMat!.anchorId, paperId: paper.paperId, parseId: 'parse-d1',
        kind: 'figure', title: 'Fig 1', caption: 'Fig. 1. Architecture.', summaryTagZh: '扩散架构图', paperType: 'method', figureTaxonomy: 'architecture',
      })
      ws.materialGallery.upsertParsedFigure({
        materialId: tblMat!.materialId, anchorId: tblMat!.anchorId, paperId: paper.paperId, parseId: 'parse-d1',
        kind: 'table', title: 'Table 1', caption: 'Table 1. Quantitative results.', summaryTagZh: '定量结果表', paperType: 'method', figureTaxonomy: 'result_table',
      })

      // 1. Glossary define without provider -> explicit degraded, NEVER writes boilerplate
      const noModelDef = (await (
        await sendJson('POST', 'materials/glossary/define', { term: 'PSNR', materialId: figMat!.materialId })
      ).json()) as { term: null; degraded: boolean; reason: string }
      expect(noModelDef).toMatchObject({ term: null, degraded: true, reason: 'NO_MODEL_CONFIGURED' })
      expect(ws.glossary.get('PSNR')).toBeUndefined()

      // 2. Same-paper dialogue without provider -> 503 NO_MODEL_CONFIGURED
      expect((await get('materials/papers/missing-paper/dialogue')).status).toBe(404)
      const dlgMissingModel = await sendJson('POST', `materials/papers/${paper.paperId}/dialogue`, {
        question: '图 1 和表 1 怎么对应？',
        materialId: figMat!.materialId,
        figureLabel: 'Fig. 1',
      })
      expect(dlgMissingModel.status).toBe(503)
      expect((await dlgMissingModel.json()) as { code: string }).toMatchObject({ code: 'NO_MODEL_CONFIGURED' })

      // 3. Legacy upgrade status & missing provider 503 (unparsed metadata-only search hits must not inflate legacyPaperCount)
      const stubOnly = ws.paperCatalog.import(
        {
          source: 'openalex',
          sourceId: 'W-unparsed-search-stub',
          title: 'Unparsed Search Hit Without PDF Or Figures',
          authors: ['Bob'],
          year: 2025,
          doi: null,
          arxiv: null,
          pmid: null,
          url: 'https://openalex.org/W-unparsed-search-stub',
        },
        null,
      )
      const status = (await (await get('materials/upgrade-status')).json()) as {
        legacyPaperCount: number
        legacyFigureCount: number
        pendingPaperIds: string[]
      }
      expect(status.legacyPaperCount).toBe(1)
      expect(status.legacyFigureCount).toBe(2)
      expect(status.pendingPaperIds).toContain(paper.paperId)
      expect(status.pendingPaperIds).not.toContain(stubOnly.paperId)
      expect((await sendJson('POST', 'materials/upgrade-legacy', {})).status).toBe(503)

      // 4. Mount V3 provider -> glossary define, cross-figure dialogue, and legacy upgrade all succeed
      let upgradeCalls: Array<{ paperIds: readonly string[]; preserveManualLocks: true }> = []
      const dialogueSeenHistoryLens: number[] = []
      const provider: MaterialV3EnrichmentProvider = {
        enrichMaterial: async id => ws.materialGallery.get(id)!,
        answerMaterialQuestion: async () => ({ answer: 'fallback', degraded: false, reason: '' }),
        explainMaterialTerm: async term => {
          if (term === 'BROKEN_MODEL') {
            const err = new Error('model not configured') as Error & { code: string }
            err.code = 'NO_MODEL_CONFIGURED'
            throw err
          }
          return {
            zhShortTitle: '峰值信噪比',
            englishFullName: 'Peak Signal-to-Noise Ratio',
            zhExplanation: '衡量重建图像与参考真值之间像素级保真度的客观指标。',
            formula: '10 * log10(MAX^2 / MSE)',
            sourceLabel: 'IEEE Signal Processing Glossary',
            sourceUrl: 'https://example.org/ieee-psnr',
            activeModel: 'deepseek-chat',
            fallbackUsed: false,
          }
        },
        answerPaperDialogue: async (_paperId, question, _signal, context) => {
          dialogueSeenHistoryLens.push(context.history.length)
          const isTableTextOnly = context.figureLabel === 'Table 1'
          return {
            answer: `[${context.figureLabel ?? 'paper'}] 回答(${context.history.length}轮历史)：${question}`,
            degraded: isTableTextOnly,
            reason: isTableTextOnly ? 'TEXT_ONLY_QA' : '',
            activeModel: 'gpt-4o-vision',
            fallbackUsed: true,
            speculative: question.includes('假设'),
          }
        },
        upgradeLegacyPapers: async req => {
          upgradeCalls.push(req)
          return { queuedCount: req.paperIds.length, paperIds: req.paperIds, jobId: 'upgrade-job-1' }
        },
      }
      ctx.provide('werdenMaterialEnrich' as never, provider as never)

      const defined = (await (
        await sendJson('POST', 'materials/glossary/define', { term: 'PSNR' })
      ).json()) as {
        term: { englishFullName: string; formula: string; sourceLabel: string; sourceType: string }
        cached: boolean
        degraded: boolean
        activeModel: string
      }
      expect(defined).toMatchObject({
        cached: false,
        degraded: false,
        activeModel: 'deepseek-chat',
        term: {
          englishFullName: 'Peak Signal-to-Noise Ratio',
          formula: '10 * log10(MAX^2 / MSE)',
          sourceLabel: 'IEEE Signal Processing Glossary',
          sourceType: 'public_reference',
        },
      })
      const cachedHit = (await (await sendJson('POST', 'materials/glossary/define', { term: 'psnr' })).json()) as { cached: boolean }
      expect(cachedHit.cached).toBe(true)

      const providerFail = (await (
        await sendJson('POST', 'materials/glossary/define', { term: 'BROKEN_MODEL' })
      ).json()) as { term: null; degraded: boolean; reason: string }
      expect(providerFail).toMatchObject({ term: null, degraded: true, reason: 'NO_MODEL_CONFIGURED' })
      expect(ws.glossary.get('BROKEN_MODEL')).toBeUndefined()

      // Same-paper dialogue across Fig. 1 -> Table 1 shares continuous history
      const turn1 = (await (
        await sendJson('POST', `materials/papers/${paper.paperId}/dialogue`, {
          question: '图 1 输入是什么？',
          materialId: figMat!.materialId,
          figureLabel: 'Fig. 1',
        })
      ).json()) as { dialogue: { turns: unknown[] }; activeModel: string; fallbackUsed: boolean; degraded: boolean }
      expect(turn1).toMatchObject({ activeModel: 'gpt-4o-vision', fallbackUsed: true, degraded: false })
      expect(turn1.dialogue.turns).toHaveLength(2)

      const turn2 = (await (
        await sendJson('POST', `materials/papers/${paper.paperId}/dialogue`, {
          question: '请给一个假设分析表 1 为何下降？',
          materialId: tblMat!.materialId,
          figureLabel: 'Table 1',
        })
      ).json()) as {
        dialogue: { turns: { materialId?: string; speculative?: boolean }[] }
        speculative: boolean
        degraded: boolean
        reason: string
      }
      expect(turn2.speculative).toBe(true)
      expect(turn2.degraded).toBe(true)
      expect(turn2.reason).toBe('TEXT_ONLY_QA')
      expect(dialogueSeenHistoryLens).toEqual([0, 2])
      expect(turn2.dialogue.turns).toHaveLength(4)
      expect(turn2.dialogue.turns[3]).toMatchObject({ materialId: tblMat!.materialId, speculative: true })

      const cleared = await sendJson('DELETE', `materials/papers/${paper.paperId}/dialogue`)
      expect(cleared.status).toBe(200)
      const afterClear = (await (await get(`materials/papers/${paper.paperId}/dialogue`)).json()) as { turns: unknown[] }
      expect(afterClear.turns).toHaveLength(0)

      // Trigger legacy upgrade preserves manual locks
      const upgraded = (await (await sendJson('POST', 'materials/upgrade-legacy', {})).json()) as {
        queuedCount: number
        preserveManualLocks: boolean
        jobId: string
      }
      expect(upgraded).toMatchObject({ queuedCount: 1, preserveManualLocks: true, jobId: 'upgrade-job-1' })
      expect(upgradeCalls).toEqual([{ paperIds: [paper.paperId], preserveManualLocks: true }])

      // Clean dispose unregisters all V3 routes
      await fiber.dispose()
      expect((await get('materials/upgrade-status')).status).toBe(404)
      expect((await get('materials/purpose-tags')).status).toBe(404)
    } finally {
      await env.cleanup()
    }
  })
})
