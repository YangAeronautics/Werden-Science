import { listenFetchSafeServer } from '../../../../scripts/test-support/fetch-safe-ports.ts'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import * as workspace from '@werden-science/dsh-workspace'
import { describe, expect, it } from 'vitest'
import * as bridge from '../src/index.ts'
import { handleMaterialsAndGlossary } from '../src/materials.ts'
import type { MaterialRetriever } from '@werden-science/dsh-contracts'

describe('bridge figure library, image stream, glossary lookup, and QA routes', () => {
  it('ranks every eligible figure before applying the response limit', async () => {
    const root = mkdtempSync(join(tmpdir(), 'werden-full-gallery-')), ctx = new Context()
    try {
      await ctx.plugin(workspace, { dataRoot:root }).await()
      const ws = ctx.werdenWorkspace
      ws.upsertTopic({ id:'t', slug:'whole-library', title:'Whole library', phase:'surveying', updatedAt:0 })
      const { paperId } = ws.paperCatalog.import({ source:'crossref', sourceId:'a', title:'Paper', authors:[], year:null, doi:null, arxiv:null, pmid:null, url:'' }, 't')
      ws.evidence.saveParse({ paperId, parseId:'p', quality:'text-only', blocks:Array.from({length:301}, (_, i) => ({kind:'image',text:`Image ${i}`,page:i+1,bbox:null})) })
      const originals = ws.evidence.materialsForParse('p')
      ws.transaction(() => {
        for (const m of originals) ws.materialGallery.upsertParsedFigure({ ...m,kind:'figure',title:m.text,caption:m.text,summaryTagZh:'图',paperType:'method',figureTaxonomy:'architecture',page:m.page! })
      })
      const recentIds = new Set(ws.materialGallery.list({ limit:300 }).map(m => m.materialId))
      const oldest = originals.find(m => !recentIds.has(m.materialId))!
      const signal = new AbortController().signal
      const search: MaterialRetriever['search'] = async (_, candidates, receivedSignal) => {
        expect(receivedSignal).toBe(signal)
        expect(candidates).toHaveLength(301)
        expect(candidates).toContainEqual({ id:oldest.materialId, coverage:0 })
        return {tier:'R1',mode:'semantic',degraded:false,reason:null,hits:[{id:oldest.materialId,anchorId:oldest.anchorId,score:1}]}
      }
      const route = (service: Pick<MaterialRetriever, 'search'>, cancellation = signal) => handleMaterialsAndGlossary(ws,'materials','GET',new URLSearchParams({ q:'无词面重合', kind:'figure', limit:'1' }),async () => ({}),cancellation,fetch,undefined,service as MaterialRetriever)
      await expect(route({search})).resolves.toMatchObject({ tier:'R1', materials:[{materialId:oldest.materialId}] })
      const stop = new DOMException('cancelled', 'AbortError')
      await expect(route({search:async () => { throw stop }})).rejects.toBe(stop)
      await expect(route({search},AbortSignal.abort(stop))).rejects.toBe(stop)
    } finally { await ctx.fiber.dispose(); rmSync(root,{recursive:true,force:true}) }
  })

  it('serves owner-gated materials, safe images, Baidu/context glossary, idempotent QA, and unregisters on dispose', async () => {
    const root = mkdtempSync(join(tmpdir(), 'werden-bridge-mat-'))
    const ctx = new Context()
    let handler: ((req: IncomingMessage, res: ServerResponse) => Promise<void>) | undefined
    const server = createServer((req, res) => (handler ? void handler(req, res) : res.writeHead(404).end()))
    await listenFetchSafeServer(server)
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/werden/api/`

    const mockExternalFetch: typeof fetch = async input => {
      const url = String(input)
      if (url.includes('baike.baidu.com/item/SLAM')) {
        return new Response(
          '<html><head><meta name="description" content="同步定位与建图（SLAM）是机器人在未知环境中边估计自身位姿边构建三维地图的核心技术。"></head></html>',
          { status: 200, headers: { 'Content-Type': 'text/html; charset=utf-8' } },
        )
      }
      return new Response('not found', { status: 404 })
    }

    try {
      await ctx.plugin(workspace, { dataRoot: root }).await()
      const ws = ctx.werdenWorkspace
      ws.upsertTopic({ id: 't1', slug: 'slam-topic', title: '3DGS SLAM', phase: 'surveying', updatedAt: 10 })
      ws.upsertTopic({ id: 't2', slug: 'embodied-nav', title: 'Embodied Navigation', phase: 'ideating', updatedAt: 11 })

      const methodPaper = ws.paperCatalog.import(
        {
          source: 'arxiv',
          sourceId: '2404.01',
          title: 'RTG-SLAM: Real-time 3DGS SLAM',
          doi: null,
          pmid: null,
          arxiv: '2404.01',
          authors: ['Peng Z.'],
          year: 2024,
          url: 'https://arxiv.org/abs/2404.01',
        },
        't1',
      )
      const surveyPaper = ws.paperCatalog.import(
        {
          source: 'arxiv',
          sourceId: '2501.99',
          title: 'A Comprehensive Survey on 3D Gaussian Splatting SLAM',
          doi: null,
          pmid: null,
          arxiv: '2501.99',
          authors: ['Li H.'],
          year: 2025,
          url: 'https://arxiv.org/abs/2501.99',
        },
        't1',
      )

      ws.evidence.saveParse({
        paperId: methodPaper.paperId,
        parseId: 'parse-m1',
        quality: 'layout',
        blocks: [
          { kind: 'image', text: 'Fig 1 architecture', page: 2, bbox: [10, 10, 400, 220] },
          { kind: 'table', text: 'Table 1 PSNR ATE', page: 6, bbox: [10, 300, 400, 500] },
        ],
      })
      ws.evidence.saveParse({
        paperId: surveyPaper.paperId,
        parseId: 'parse-s1',
        quality: 'layout',
        blocks: [{ kind: 'image', text: 'Fig 2 taxonomy', page: 3, bbox: [20, 20, 500, 260] }],
      })

      const [figMat, tblMat] = ws.evidence.materialsForParse('parse-m1')
      const [surveyMat] = ws.evidence.materialsForParse('parse-s1')

      const pngBytes = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 1, 2, 3, 4])
      const imgDir = join(ws.pathFor('libraryPapers'), methodPaper.paperId, 'parse', 'parse-m1', 'images')
      mkdirSync(imgDir, { recursive: true })
      writeFileSync(join(imgDir, 'fig1.png'), pngBytes)

      ws.materialGallery.upsertParsedFigure({
        materialId: figMat!.materialId,
        anchorId: figMat!.anchorId,
        paperId: methodPaper.paperId,
        parseId: 'parse-m1',
        kind: 'figure',
        title: '双线程跟踪架构',
        caption: 'Fig. 1. Dual-thread SLAM architecture.',
        captionZh: '图 1：双线程 SLAM 系统架构。',
        summaryTagZh: '双线程跟踪建图总架构',
        paperType: 'method',
        figureTaxonomy: 'architecture',
        page: 2,
        imageName: 'fig1.png',
        deepExplanation: {
          summaryZh: '左侧跟踪相机位姿，右侧关键帧池优化高斯基元。',
          metricDirections: [{ metric: 'ATE RMSE', direction: 'lower_better', symbol: '↓', noteZh: '轨迹误差越低越准' }],
        },
      })
      ws.materialGallery.upsertParsedFigure({
        materialId: tblMat!.materialId,
        anchorId: tblMat!.anchorId,
        paperId: methodPaper.paperId,
        parseId: 'parse-m1',
        kind: 'table',
        title: 'Replica 定量结果表',
        caption: 'Table 1. Quantitative PSNR and ATE comparison.',
        summaryTagZh: 'Replica/TUM 定量基准表',
        paperType: 'method',
        figureTaxonomy: 'result_table',
        page: 6,
        imageName: '../escape.png',
        tableNotes: {
          notesOriginal: 'Notes: F2M=Frame-to-Model.',
          abbreviations: [{ abbr: 'F2M', expansionEn: 'Frame-to-Model', expansionZh: '帧到模型跟踪' }],
        },
      })
      ws.materialGallery.upsertParsedFigure({
        materialId: surveyMat!.materialId,
        anchorId: surveyMat!.anchorId,
        paperId: surveyPaper.paperId,
        parseId: 'parse-s1',
        kind: 'figure',
        title: '综述技术脉络树',
        caption: 'Fig. 2. Overall taxonomy of 3DGS-SLAM.',
        summaryTagZh: '综述分类脉络树',
        paperType: 'survey',
        figureTaxonomy: 'taxonomy_tree',
        page: 3,
      })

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

      const fiber = ctx.plugin(bridge, { fetchImpl: mockExternalFetch })
      await fiber.await()

      const get = (p: string) => fetch(base + p, { headers: { cookie: 'owner' } })
      const sendJson = (method: string, p: string, body: unknown) =>
        fetch(base + p, {
          method,
          headers: { cookie: 'owner', 'content-type': 'application/json' },
          body: JSON.stringify(body),
        })

      // 1. Auth gate
      expect((await fetch(base + 'materials')).status).toBe(401)
      expect((await fetch(`${base}materials/${figMat!.materialId}/image`)).status).toBe(401)

      // 2. Snapshot projection (plus a catalog-only paper with no stored PDF)
      const catalogOnly = ws.paperCatalog.import({ source: 'crossref', sourceId: 'catalog-only', title: 'Catalog Only Record', authors: [], year: null, doi: null, arxiv: null, pmid: null, url: '' }, 't1')
      const snap = (await (await get('snapshot')).json()) as {
        materials: { materialId: string }[]
        papers: { paperId: string; stage: string; paperType: string; hasPdf: boolean }[]
        experiments: unknown[]
        experimentLandscape: { totalEntries: number; domains: unknown[] }
        textMaterials: unknown[]
        retrieval: { mode: string; degraded: boolean }
      }
      expect(snap.materials).toHaveLength(3)
      expect(snap.papers.find(p => p.paperId === surveyPaper.paperId)).toMatchObject({
        stage: 'ready',
        paperType: 'survey',
        hasPdf: true,
      })
      // A catalog-only paper has no stored PDF: the pane must not offer open/download.
      expect(snap.papers.find(p => p.paperId === catalogOnly.paperId)).toMatchObject({
        stage: 'needs-fulltext',
        hasPdf: false,
      })
      expect(Array.isArray(snap.experiments)).toBe(true)
      expect(snap.experimentLandscape).toMatchObject({ totalEntries: 0, domains: [] })
      expect(Array.isArray(snap.textMaterials)).toBe(true)
      expect(snap.retrieval).toMatchObject({ mode: 'keyword', degraded: true })

      // 3. 4-view filtering (overview hides survey figures by default)
      const ov = (await (await get('materials?viewMode=overview')).json()) as { materials: { materialId: string }[] }
      expect(ov.materials.map(m => m.materialId)).toEqual([figMat!.materialId])
      const ovWithSurvey = (await (await get('materials?viewMode=overview&includeSurveys=true')).json()) as {
        materials: { materialId: string }[]
      }
      expect(ovWithSurvey.materials).toHaveLength(2)

      const keyword = await (await get(`materials?q=${encodeURIComponent('架构 Fig')}&kind=figure&paperType=method`)).json()
      expect(keyword).toMatchObject({ tier: 'R0', degraded: true, reason: expect.stringContaining('DigUp'), materials: [{ materialId: figMat!.materialId }] })
      const note = await (await get('materials?q=Frame-to-Model&kind=table')).json()
      expect(note).toMatchObject({ materials: [{ materialId: tblMat!.materialId }] })
      expect(await (await get('materials?kind=table&q=taxonomy')).json()).toMatchObject({materials:[]})

      // 4. Safe binary image streaming & path traversal rejection
      const imgRes = await get(`materials/${figMat!.materialId}/image`)
      expect(imgRes.status).toBe(200)
      expect(imgRes.headers.get('content-type')).toBe('image/png')
      expect(Buffer.from(await imgRes.arrayBuffer())).toEqual(pngBytes)
      const derivedDir = join(ws.pathFor('libraryDerived'), methodPaper.paperId, 'parse', 'parse-m1', 'figures')
      mkdirSync(derivedDir, { recursive: true })
      const derivedBytes = Buffer.concat([pngBytes, Buffer.from([99])])
      writeFileSync(join(derivedDir, 'fig1.png'), derivedBytes)
      expect(Buffer.from(await (await get(`materials/${figMat!.materialId}/image`)).arrayBuffer())).toEqual(derivedBytes)
      expect((await get(`materials/${tblMat!.materialId}/image`)).status).toBe(400)

      // 5. PATCH manual tags, taxonomy lock, 400 validation & cross-topic linkTopic
      const badPaperType = await sendJson('PATCH', `materials/${figMat!.materialId}`, { paperType: 'bogus_type' })
      expect(badPaperType.status).toBe(400)
      expect((await badPaperType.json()) as { code: string }).toMatchObject({ code: 'MATERIAL_PAPER_TYPE_INVALID' })

      const badTaxonomy = await sendJson('PATCH', `materials/${figMat!.materialId}`, { figureTaxonomy: 'bad_tax' })
      expect(badTaxonomy.status).toBe(400)
      expect((await badTaxonomy.json()) as { code: string }).toMatchObject({ code: 'MATERIAL_TAXONOMY_INVALID' })

      const patched = (await (
        await sendJson('PATCH', `materials/${figMat!.materialId}`, {
          starred: true,
          topicId: 't2',
          manualTags: ['核心架构', '添加到PPT'],
        })
      ).json()) as { starred: boolean; manualTags: string[]; topicIds?: string[] }
      expect(patched).toMatchObject({ starred: true, manualTags: ['核心架构', '添加到PPT'] })
      expect(patched.topicIds).toContain('t1')
      expect(patched.topicIds).toContain('t2')
      const t2Materials = (await (await get('materials?topicId=t2')).json()) as { materials: { materialId: string }[] }
      expect(t2Materials.materials.some(m => m.materialId === figMat!.materialId)).toBe(true)

      // 6. Glossary resolve: table notes, Baidu Baike, and offline paper-context fallback
      const abbrResolved = (await (
        await sendJson('POST', 'glossary/resolve', { term: 'F2M', materialId: tblMat!.materialId })
      ).json()) as { term: { sourceType: string; zhShortTitle: string } }
      expect(abbrResolved.term).toMatchObject({ sourceType: 'table_notes', zhShortTitle: '帧到模型跟踪' })

      const baiduResolved = (await (
        await sendJson('POST', 'glossary/resolve', { term: 'SLAM', materialId: figMat!.materialId })
      ).json()) as { term: { sourceType: string; zhExplanation: string }; cached: boolean }
      expect(baiduResolved.cached).toBe(false)
      expect(baiduResolved.term.sourceType).toBe('baidu_baike')
      expect(baiduResolved.term.zhExplanation).toContain('同步定位与建图')

      const baiduCached = (await (await sendJson('POST', 'glossary/resolve', { term: 'slam' })).json()) as {
        cached: boolean
      }
      expect(baiduCached.cached).toBe(true)

      const fallbackResolved = (await (
        await sendJson('POST', 'glossary/resolve', { term: 'AdaptiveGaussianPool', materialId: figMat!.materialId })
      ).json()) as { term: null; degraded: boolean; reason: string }
      expect(fallbackResolved).toMatchObject({
        degraded: true,
        reason: 'NO_MODEL_CONFIGURED',
        term: null,
      })
      expect(ws.glossary.get('AdaptiveGaussianPool')).toBeUndefined()

      // 7. Answer-only /qa (no double-write), sole idempotent /qa-distill, and 503 /enrich when provider absent
      const enrichMissing = await sendJson('POST', `materials/${figMat!.materialId}/enrich`, {})
      expect(enrichMissing.status).toBe(503)
      expect((await enrichMissing.json()) as { code: string }).toMatchObject({ code: 'ENRICHMENT_UNAVAILABLE' })

      const qaMissingRes = await sendJson('POST', `materials/${figMat!.materialId}/qa`, {
        question: 'ATE 指标怎么看？',
      })
      expect(qaMissingRes.status).toBe(503)
      expect((await qaMissingRes.json()) as { code: string }).toMatchObject({ code: 'MATERIAL_LLM_UNAVAILABLE' })
      const afterQa = (await (await get(`materials/${figMat!.materialId}`)).json()) as { qaInsights: unknown[] }
      expect(afterQa.qaInsights).toHaveLength(0)

      const distill1 = (await (
        await sendJson('POST', `materials/${figMat!.materialId}/qa-distill`, {
          requestKey: 'req-qa-1',
          questionSummary: 'ATE 指标怎么看？',
          distilledZh: '轨迹精度校验专用术语。',
        })
      ).json()) as { deduplicated: boolean; material: { qaInsights: unknown[] } }
      expect(distill1.deduplicated).toBe(false)
      expect(distill1.material.qaInsights).toHaveLength(1)
      const qaText = (distill1.material.qaInsights[0] as { distilledZh: string }).distilledZh
      expect(await (await get(`materials?q=${encodeURIComponent(qaText)}`)).json()).toMatchObject({materials:[{materialId:figMat!.materialId}]})

      const distill2 = (await (
        await sendJson('POST', `materials/${figMat!.materialId}/qa-distill`, {
          requestKey: 'req-qa-1',
          questionSummary: 'ATE 指标怎么看？',
          distilledZh: '轨迹精度校验专用术语。',
        })
      ).json()) as { deduplicated: boolean; material: { qaInsights: unknown[] } }
      expect(distill2.deduplicated).toBe(true)
      expect(distill2.material.qaInsights).toHaveLength(1)

      // 7b. Mounted werdenMaterialEnrich provider handles /enrich & /qa
      ctx.provide('werdenMaterialEnrich' as never, {
        enrichMaterial: async (materialId: string) =>
          ws.materialGallery.updateMeta(materialId, {
            deepExplanation: {
              summaryZh: '重新多模态解析：双线程跟踪与高斯建图协同。',
              keyTakeaways: ['位姿优化与地图更新解耦'],
            },
          }),
        answerMaterialQuestion: async (
          _materialId: string,
          question: string,
          _signal: AbortSignal,
          history?: readonly { role: string; content: string }[],
        ) => ({
          answer: `多模态问答(${history?.length ?? 0}轮历史)：${question} -> 位姿精度优先看 ATE RMSE。`,
          degraded: false,
          reason: '',
        }),
      } as never)

      const enrichedRes = await sendJson('POST', `materials/${figMat!.materialId}/enrich`, {})
      expect(enrichedRes.status).toBe(200)
      const enrichedMat = (await enrichedRes.json()) as { deepExplanation?: { summaryZh: string } }
      expect(enrichedMat.deepExplanation?.summaryZh).toContain('重新多模态解析')

      const providerQa = (await (
        await sendJson('POST', `materials/${figMat!.materialId}/qa`, {
          question: '关注哪个误差指标？',
          history: [{ role: 'user', content: '什么是 GT？' }, { role: 'assistant', content: '真实基准值。' }],
        })
      ).json()) as { answer: string; degraded: boolean }
      expect(providerQa).toMatchObject({
        degraded: false,
        answer: '多模态问答(2轮历史)：关注哪个误差指标？ -> 位姿精度优先看 ATE RMSE。',
      })

      // 8. Plugin disposal unregisters routes
      await fiber.dispose()
      expect((await get('materials')).status).toBe(404)
    } finally {
      await ctx.fiber.dispose()
      server.closeAllConnections()
      await new Promise<void>(r => server.close(() => r()))
      rmSync(root, { recursive: true, force: true })
    }
  })
})
