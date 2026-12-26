import { listenFetchSafeServer } from '../../../../scripts/test-support/fetch-safe-ports.ts'
import { createHash } from 'node:crypto'
import { closeSync, ftruncateSync, linkSync, mkdirSync, mkdtempSync, openSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import * as workspace from '@werden-science/dsh-workspace'
import { describe, expect, it } from 'vitest'
import * as bridge from '../src/index.ts'

describe('bridge text library reader, curation, recall, and writing routes', () => {
  it('enforces owner auth, lazy sentence segmentation, 400 curation guards, tag recall, and writing provenance', async () => {
    const root = mkdtempSync(join(tmpdir(), 'werden-bridge-text-'))
    const ctx = new Context()
    let handler: ((req: IncomingMessage, res: ServerResponse) => Promise<void>) | undefined
    const server = createServer((req, res) => (handler ? void handler(req, res) : res.writeHead(404).end()))
    await listenFetchSafeServer(server)
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/werden/api/`

    try {
      await ctx.plugin(workspace, { dataRoot: root }).await()
      const ws = ctx.werdenWorkspace
      ws.upsertTopic({ id: 't1', slug: 'slam', title: '3DGS SLAM', phase: 'writing', updatedAt: 1 })

      const unparsedNoPdf = ws.paperCatalog.import(
        {
          source: 'arxiv',
          sourceId: '2501.10001',
          title: 'Paper Without PDF',
          doi: null,
          pmid: null,
          arxiv: '2501.10001',
          authors: ['A'],
          year: 2025,
          url: 'https://arxiv.org/abs/2501.10001',
        },
        't1',
      )
      const unparsedWithPdf = ws.paperCatalog.import(
        {
          source: 'arxiv',
          sourceId: '2501.10002',
          title: '待解析论文 / Paper With PDF Pending Parse',
          doi: null,
          pmid: null,
          arxiv: '2501.10002',
          authors: ['B'],
          year: 2025,
          url: 'https://arxiv.org/abs/2501.10002',
        },
        't1',
      )
      const pdfDir = join(ws.pathFor('librarySourcePapers'), unparsedWithPdf.paperId)
      mkdirSync(pdfDir, { recursive: true })
      mkdirSync(ws.pathFor('libraryBlobs'), { recursive: true })
      const pdfBytes = '%PDF-1.4\n'
      const blob = join(ws.pathFor('libraryBlobs'), createHash('sha256').update(pdfBytes).digest('hex'))
      writeFileSync(blob, pdfBytes)
      linkSync(blob, join(pdfDir, 'source.pdf'))

      const readyPaper = ws.paperCatalog.import(
        {
          source: 'arxiv',
          sourceId: '2501.10003',
          title: 'MotionGS: Covariance Regularized 3DGS SLAM',
          doi: null,
          pmid: null,
          arxiv: '2501.10003',
          authors: ['Chen'],
          year: 2025,
          url: 'https://arxiv.org/abs/2501.10003',
        },
        't1',
      )
      ws.evidence.saveParse({
        paperId: readyPaper.paperId,
        parseId: 'parse-txt-1',
        quality: 'layout',
        blocks: [
          {
            kind: 'text',
            page: 1,
            bbox: [40, 80, 900, 180],
            text: 'Dynamic objects severely degrade pose tracking accuracy in monocular SLAM. We propose a motion-aware covariance regularizer to suppress outlier Gaussians.',
          },
          {
            kind: 'text',
            page: 6,
            bbox: [40, 200, 900, 320],
            text: 'On Replica, our method achieves 36.42 dB PSNR and reduces ATE RMSE by 18%.',
          },
        ],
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

      const fiber = ctx.plugin(bridge)
      await fiber.await()

      const get = (p: string) => fetch(base + p, { headers: { cookie: 'owner' } })
      const sendJson = (method: string, p: string, body: unknown) =>
        fetch(base + p, {
          method,
          headers: { cookie: 'owner', 'content-type': 'application/json' },
          body: JSON.stringify(body),
        })

      // 1. Auth gate
      expect((await fetch(`${base}papers/${readyPaper.paperId}/reader`)).status).toBe(401)
      expect((await fetch(`${base}text-materials/recall`)).status).toBe(401)

      // 2. Reader stages: needs-fulltext, needs-parse, ready (with lazy segmentation)
      const rNoPdf = (await (await get(`papers/${unparsedNoPdf.paperId}/reader`)).json()) as { stage: string; sentences: unknown[] }
      expect(rNoPdf.stage).toBe('needs-fulltext')
      expect(rNoPdf.sentences).toHaveLength(0)

      const rNeedsParse = (await (await get(`papers/${unparsedWithPdf.paperId}/reader`)).json()) as { stage: string }
      expect(rNeedsParse.stage).toBe('needs-parse')

      const rReady = (await (await get(`papers/${readyPaper.paperId}/reader`)).json()) as {
        stage: string
        parseId: string
        documentChecksum: string
        sentences: { sentenceId: string; originalText: string }[]
        textMaterials: unknown[]
      }
      expect(rReady.stage).toBe('ready')
      expect(rReady.parseId).toBe('parse-txt-1')
      expect(rReady.documentChecksum).toMatch(/^[0-9a-f]{64}$/)
      expect(rReady.sentences).toHaveLength(3)
      expect(rReady.sentences[0]!.originalText).toBe('Dynamic objects severely degrade pose tracking accuracy in monocular SLAM.')

      // 3. Curation guards (TEXT_QUOTE_MISMATCH & TEXT_PLACEHOLDER_TAG_FORBIDDEN)
      const targetSent = rReady.sentences[1]!
      const mismatchRes = await sendJson('POST', `papers/${readyPaper.paperId}/text-materials/curate`, {
        entries: [
          {
            sentenceId: targetSent.sentenceId,
            originalText: 'Altered sentence quote.',
            zhTranslation: '提出运动感知协方差正则化器。',
            sectionTag: 'Method',
            intentTag: '方法引出',
            topicTags: ['协方差正则', '动态建图'],
          },
        ],
      })
      expect(mismatchRes.status).toBe(400)
      expect((await mismatchRes.json()) as { code: string }).toMatchObject({ code: 'TEXT_QUOTE_MISMATCH' })

      const placeholderRes = await sendJson('POST', `papers/${readyPaper.paperId}/text-materials/curate`, {
        entries: [
          {
            sentenceId: targetSent.sentenceId,
            originalText: targetSent.originalText,
            zhTranslation: '提出运动感知协方差正则化器。',
            sectionTag: 'Method',
            intentTag: '方法引出',
            topicTags: ['协方差正则', 'todo'],
          },
        ],
      })
      expect(placeholderRes.status).toBe(400)
      expect((await placeholderRes.json()) as { code: string }).toMatchObject({ code: 'TEXT_PLACEHOLDER_TAG_FORBIDDEN' })

      // 4. Heuristic curation & explicit curation + recall
      const heuristicRes = await sendJson('POST', `papers/${readyPaper.paperId}/text-materials/curate`, {})
      expect(heuristicRes.status).toBe(200)
      const heuristicBody = (await heuristicRes.json()) as { entries: { originalText: string }[]; degraded: boolean }
      expect(heuristicBody.degraded).toBe(true)
      expect(heuristicBody.entries).toHaveLength(3)

      const curatedRes = await sendJson('POST', `papers/${readyPaper.paperId}/text-materials/curate`, {
        entries: [
          {
            sentenceId: targetSent.sentenceId,
            originalText: targetSent.originalText,
            zhTranslation: '提出运动感知协方差正则器以抑制动态高斯基元异常值。',
            sectionTag: 'Method',
            intentTag: '方法引出',
            topicTags: ['协方差正则', '高斯建图'],
          },
        ],
      })
      expect(curatedRes.status).toBe(200)
      const curatedBody = await curatedRes.json() as { entries: [{ entryId: string }] }
      const { entries: [curated] } = curatedBody
      const exactPath = `text-materials/${encodeURIComponent(curated.entryId)}`
      expect((await fetch(base + exactPath)).status).toBe(401)
      const detail = await get(exactPath)
      expect(detail.status).toBe(200)
      expect(await detail.json()).toEqual(curated)
      const missing = await get('text-materials/missing-entry')
      expect(missing.status).toBe(404)
      expect(await missing.json()).toMatchObject({ code: 'TEXT_ENTRY_NOT_FOUND' })
      expect((await sendJson('POST', exactPath, {})).status).toBe(405)

      const recallRes = (await (
        await get('text-materials/recall?sectionTag=Method&intentTag=%E6%96%B9%E6%B3%95%E5%BC%95%E5%87%BA&topicTag=%E5%8D%8F%E6%96%B9%E5%B7%AE%E6%AD%A3%E5%88%99')
      ).json()) as { entries: { sentenceId: string; originalText: string }[] }
      expect(recallRes.entries).toHaveLength(1)
      expect(recallRes.entries[0]!.sentenceId).toBe(targetSent.sentenceId)

      const filter = new URLSearchParams({ sectionTag:'Method', intentTag:'方法引出', topicTag:'协方差正则', limit:'1' })
      const search = async (q: string) => (await get(`text-materials/recall?${filter}&q=${encodeURIComponent(q)}`)).json()
      expect(await search('运动 协方差')).toMatchObject({tier:'R0',mode:'keyword',degraded:true,entries:[{sentenceId:targetSent.sentenceId}]})
      const target = curatedBody.entries[0]!
      let seen: readonly {id:string;coverage:number}[] = []
      ctx.provide('werdenRetriever', { search:async (_query:string, candidates:typeof seen) => {
        seen = candidates
        return {tier:'R1',mode:'semantic',degraded:true,reason:'text only',hits:[{id:'foreign-entry'},{id:target.entryId}]}
      }} as unknown as NonNullable<Context['werdenRetriever']>)
      expect(await search('无字面匹配')).toMatchObject({tier:'R1',degraded:true,entries:[{entryId:target.entryId,originalText:targetSent.originalText}]})
      expect(seen).toEqual([{id:target.entryId,coverage:0}])

      // 5. Draft PUT/GET & POST /writing/recall
      const draftPut = await sendJson('PUT', 'writing/drafts/draft-t1', {
        topicId: 't1',
        title: '方法章节草稿',
        content: 'We design a covariance regularizer for outlier Gaussians. Dynamic objects degrade pose tracking.',
      })
      expect(draftPut.status).toBe(200)
      const draftGet = (await (await get('writing/drafts/draft-t1')).json()) as { draftId: string; title: string }
      expect(draftGet).toMatchObject({ draftId: 'draft-t1', title: '方法章节草稿' })

      const writeRecall = (await (
        await sendJson('POST', 'writing/recall', {
          draftText: 'We design a covariance regularizer for outlier Gaussians. Dynamic objects degrade pose tracking.',
          topicTags: ['协方差正则'],
          limit: 3,
        })
      ).json()) as { sentenceProvenance: { index: number; draftSentence: string; matchedEntries: { sentenceId: string }[] }[] }
      expect(writeRecall.sentenceProvenance).toHaveLength(2)
      expect(writeRecall.sentenceProvenance[0]!.matchedEntries.some(e => e.sentenceId === targetSent.sentenceId)).toBe(true)

      // 6. Snapshot projects textMaterials
      const snap = (await (await get('snapshot')).json()) as { textMaterials: { sentenceId: string }[] }
      expect(snap.textMaterials.length).toBeGreaterThanOrEqual(3)

      // 7. Regression: heuristic curation fills >= 15 entries when total sentences >= 15 even if < 15 have length >= 20
      const shortHeavyPaper = ws.paperCatalog.import(
        {
          source: 'arxiv',
          sourceId: '2501.10004',
          title: 'Short-Sentence Heavy Paper',
          doi: null,
          pmid: null,
          arxiv: '2501.10004',
          authors: ['D'],
          year: 2025,
          url: 'https://arxiv.org/abs/2501.10004',
        },
        't1',
      )
      const shortSentences = Array.from({ length: 15 }, (_, idx) => `Claim #${idx + 1} holds.`).join(' ')
      const longSentences = [
        'We propose a unified geometric regularizer for dense SLAM.',
        'However, baseline pipelines suffer from drift under fast motion.',
        'Experiments demonstrate 35.10 dB PSNR across Replica scenes.',
      ].join(' ')
      ws.evidence.saveParse({
        paperId: shortHeavyPaper.paperId,
        parseId: 'parse-short-heavy',
        quality: 'layout',
        blocks: [{ kind: 'text', page: 1, bbox: null, text: `${longSentences} ${shortSentences}` }],
      })

      const shortCurateRes = await sendJson('POST', `papers/${shortHeavyPaper.paperId}/text-materials/curate`, {})
      expect(shortCurateRes.status).toBe(200)
      const shortCurateBody = (await shortCurateRes.json()) as { entries: { originalText: string }[] }
      expect(shortCurateBody.entries.length).toBeGreaterThanOrEqual(15)
      expect(shortCurateBody.entries.length).toBeLessThanOrEqual(35)

      expect((await fetch(`${base}papers/${unparsedWithPdf.paperId}/pdf`)).status).toBe(401)
      const pdf = await get(`papers/${unparsedWithPdf.paperId}/pdf`)
      expect(pdf.status).toBe(200)
      expect(pdf.headers.get('content-type')).toBe('application/pdf')
      expect(pdf.headers.get('content-disposition')).toBe(`inline; filename="Paper With PDF Pending Parse.pdf"; filename*=UTF-8''${encodeURIComponent('待解析论文 Paper With PDF Pending Parse.pdf')}`)
      expect(Buffer.from(await pdf.arrayBuffer()).toString()).toBe(pdfBytes)
      const download = await get(`papers/${unparsedWithPdf.paperId}/pdf?download=1`)
      expect(download.headers.get('content-disposition')).toBe(`attachment; filename="Paper With PDF Pending Parse.pdf"; filename*=UTF-8''${encodeURIComponent('待解析论文 Paper With PDF Pending Parse.pdf')}`)
      expect(Buffer.from(await download.arrayBuffer()).toString()).toBe(pdfBytes)
      expect((await get(`papers/${unparsedNoPdf.paperId}/pdf`)).status).toBe(404)
      const external = mkdtempSync(join(tmpdir(), 'werden-unregistered-hardlink-'))
      try {
        const outsidePdf = join(external, 'source.pdf')
        writeFileSync(outsidePdf, pdfBytes)
        const foreignDir = join(ws.pathFor('librarySourcePapers'), unparsedNoPdf.paperId)
        mkdirSync(foreignDir, { recursive: true })
        linkSync(outsidePdf, join(foreignDir, 'source.pdf'))
        expect((await get(`papers/${unparsedNoPdf.paperId}/pdf`)).status).toBe(403)
      } finally { rmSync(external, { recursive: true, force: true }) }
      expect((await get('papers/a.b/pdf')).status).toBe(400)

      const linked = ws.paperCatalog.import(
        {
          source: 'arxiv',
          sourceId: '2501.10005',
          title: 'Linked PDF',
          doi: null,
          pmid: null,
          arxiv: '2501.10005',
          authors: ['E'],
          year: 2025,
          url: 'https://arxiv.org/abs/2501.10005',
        },
        't1',
      )
      const linkDir = join(ws.pathFor('librarySourcePapers'), linked.paperId)
      const outside = mkdtempSync(join(tmpdir(), 'werden-bridge-external-pdf-'))
      try {
        const outsidePdf = join(outside, 'source.pdf')
        const linkedPdf = join(linkDir, 'source.pdf')
        writeFileSync(outsidePdf, '%PDF-1.4\n')
        mkdirSync(ws.pathFor('librarySourcePapers'), { recursive: true })
        if (process.platform === 'win32') {
          // A junction exercises real path containment without Windows symlink privileges.
          symlinkSync(outside, linkDir, 'junction')
        } else {
          mkdirSync(linkDir)
          symlinkSync(outsidePdf, linkedPdf, 'file')
        }
        expect(realpathSync(linkedPdf)).toBe(realpathSync(outsidePdf))
        const forbidden = await get(`papers/${linked.paperId}/pdf`)
        expect(forbidden.status).toBe(403)
        expect(await forbidden.json()).toMatchObject({ code: 'FORBIDDEN_PATH' })
      } finally {
        rmSync(outside, { recursive: true, force: true })
      }

      const huge = ws.paperCatalog.import(
        {
          source: 'arxiv',
          sourceId: '2501.10006',
          title: 'Huge PDF',
          doi: null,
          pmid: null,
          arxiv: '2501.10006',
          authors: ['F'],
          year: 2025,
          url: 'https://arxiv.org/abs/2501.10006',
        },
        't1',
      )
      const hugeDir = join(ws.pathFor('libraryPapers'), huge.paperId)
      mkdirSync(hugeDir, { recursive: true })
      const hugeFile = openSync(join(hugeDir, 'source.pdf'), 'w')
      ftruncateSync(hugeFile, 32 * 1024 * 1024 + 1)
      closeSync(hugeFile)
      expect((await get(`papers/${huge.paperId}/pdf`)).status).toBe(413)

      const junk = ws.paperCatalog.import(
        {
          source: 'arxiv',
          sourceId: '2501.10007',
          title: 'Not a PDF',
          doi: null,
          pmid: null,
          arxiv: '2501.10007',
          authors: ['G'],
          year: 2025,
          url: 'https://arxiv.org/abs/2501.10007',
        },
        't1',
      )
      const junkDir = join(ws.pathFor('libraryPapers'), junk.paperId)
      mkdirSync(junkDir, { recursive: true })
      writeFileSync(join(junkDir, 'source.pdf'), 'hello')
      expect((await get(`papers/${junk.paperId}/pdf`)).status).toBe(415)

      await fiber.dispose()
    } finally {
      await ctx.fiber.dispose()
      server.closeAllConnections()
      await new Promise<void>(r => server.close(() => r()))
      rmSync(root, { recursive: true, force: true })
    }
  }, 30_000)

  it('wires werdenTextCurator and werdenLiterature.curatePaperTextMaterials into POST /papers/:id/text-materials/curate when options.textCurator is absent', async () => {
    const root = mkdtempSync(join(tmpdir(), 'werden-bridge-text-curator-'))
    const ctx = new Context()
    let handler: ((req: IncomingMessage, res: ServerResponse) => Promise<void>) | undefined
    const server = createServer((req, res) => (handler ? void handler(req, res) : res.writeHead(404).end()))
    await listenFetchSafeServer(server)
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/werden/api/`

    try {
      await ctx.plugin(workspace, { dataRoot: root }).await()
      const ws = ctx.werdenWorkspace
      ws.upsertTopic({ id: 't1', slug: 'slam', title: '3DGS SLAM', phase: 'writing', updatedAt: 1 })
      const paper = ws.paperCatalog.import({
        source: 'arxiv',
        sourceId: '2501.20001',
        title: 'Curator Wiring Paper',
        doi: null,
        pmid: null,
        arxiv: '2501.20001',
        authors: ['Author'],
        year: 2025,
        url: 'https://arxiv.org/abs/2501.20001',
      }, 't1')
      ws.evidence.saveParse({
        paperId: paper.paperId,
        parseId: 'parse-curate-1',
        quality: 'layout',
        blocks: [{ kind: 'text', page: 1, bbox: [0, 0, 500, 100], text: 'We propose a unified neural scene representation for dynamic reconstruction.' }],
      })

      ctx.provide('webServer' as never, {
        register: (r: { path: string; handler: typeof handler }) => {
          handler = r.handler
          return () => { handler = undefined }
        },
      } as never)
      ctx.provide('connection' as never, {
        fetch: { register: () => async () => {} },
        admit: () => ({ peer: { principal: { kind: 'owner' }, signal: new AbortController().signal } }),
      } as never)
      ctx.provide('werdenAgents' as never, { listDomains: () => [] } as never)
      ctx.provide('sessionController' as never, {
        state: async () => ({ running: false }),
        prompt: async () => ({ opId: 'op' }),
        events: async () => ({ records: [], hasMore: false }),
      } as never)

      const fiber = ctx.plugin(bridge)
      await fiber.await()

      const curate = () => fetch(`${base}papers/${paper.paperId}/text-materials/curate`, {
        method: 'POST',
        headers: { cookie: 'owner', 'content-type': 'application/json' },
        body: JSON.stringify({}),
      })

      // 1. Uses werdenLiterature.curatePaperTextMaterials when provided
      let litCalls = 0
      const offLit = ctx.provide('werdenLiterature' as never, {
        curatePaperTextMaterials: async (paperId: string, parseId: string) => {
          litCalls++
          const sentence = ws.textLibrary.listSentences(parseId)[0]!
          const entries = ws.textLibrary.upsertCuratedEntries(paperId, parseId, [{
            sentenceId: sentence.sentenceId,
            originalText: sentence.originalText,
            zhTranslation: '由 literature 服务策展的中文译文。',
            sectionTag: 'Method',
            intentTag: '方法引出',
            topicTags: ['动态重建', '神经表示'],
          }])
          return { entries }
        },
      } as never)

      const fromLit = (await (await curate()).json()) as { degraded: boolean; entries: { zhTranslation: string }[] }
      expect(litCalls).toBe(1)
      expect(fromLit.degraded).toBe(false)
      expect(fromLit.entries[0]?.zhTranslation).toBe('由 literature 服务策展的中文译文。')
      offLit()

      // 2. Uses werdenTextCurator service when provided
      let curatorCalls = 0
      const offCurator = ctx.provide('werdenTextCurator' as never, {
        curatePaper: async (paperId: string, parseId: string) => {
          curatorCalls++
          const sentence = ws.textLibrary.listSentences(parseId)[0]!
          return ws.textLibrary.upsertCuratedEntries(paperId, parseId, [{
            sentenceId: sentence.sentenceId,
            originalText: sentence.originalText,
            zhTranslation: '由 werdenTextCurator 服务策展的中文译文。',
            sectionTag: 'Method',
            intentTag: '方法引出',
            topicTags: ['神经表示', '场景建模'],
          }])
        },
      } as never)

      const fromService = (await (await curate()).json()) as { degraded: boolean; entries: { zhTranslation: string }[] }
      expect(curatorCalls).toBe(1)
      expect(fromService.degraded).toBe(false)
      expect(fromService.entries[0]?.zhTranslation).toBe('由 werdenTextCurator 服务策展的中文译文。')
      offCurator()

      // 3. Gracefully falls back to heuristic curation when neither provider exists
      const fallback = (await (await curate()).json()) as { degraded: boolean; reason: string }
      expect(fallback).toMatchObject({ degraded: true, reason: 'HEURISTIC_LOCAL_CURATION' })

      await fiber.dispose()
      expect(handler).toBeUndefined()
    } finally {
      await ctx.fiber.dispose()
      server.closeAllConnections()
      await new Promise<void>(r => server.close(() => r()))
      rmSync(root, { recursive: true, force: true })
    }
  }, 30_000)
})
