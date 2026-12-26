import { listenFetchSafeServer } from '../../../../scripts/test-support/fetch-safe-ports.ts'
import { awaitParsedPaper } from '../../../literature/core/tests/parse-fixtures.ts'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { crc32 } from 'node:zlib'
import { Context } from '@deepseek-ai/cordis'
import type { ToolRunContext } from '@deepseek-ai/dsh-tools'
import * as agents from '@werden-science/dsh-agents'
import * as bridge from '@werden-science/dsh-bridge'
import * as literature from '@werden-science/dsh-literature'
import * as workspace from '@werden-science/dsh-workspace'
import { describe, expect, it, vi } from 'vitest'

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

function blankPagePdf(): Buffer {
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Count 1 /Kids [3 0 R] >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 600 800] >>',
  ]
  let body = '%PDF-1.4\n'
  const offsets = [0]
  for (const [i, obj] of objects.entries()) {
    offsets.push(body.length)
    body += `${i + 1} 0 obj\n${obj}\nendobj\n`
  }
  const xref = body.length
  body +=
    'xref\n0 4\n0000000000 65535 f \n' +
    offsets.slice(1).map(n => `${String(n).padStart(10, '0')} 00000 n \n`).join('') +
    `trailer\n<< /Size 4 /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`
  return Buffer.from(body)
}

async function setupBridge() {
  const root = mkdtempSync(join(tmpdir(), 'werden-challenger-'))
  const ctx = new Context()
  let handler: ((req: IncomingMessage, res: ServerResponse) => Promise<void>) | undefined
  const server = createServer((req, res) => (handler ? void handler(req, res) : res.writeHead(404).end()))
  await listenFetchSafeServer(server)
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/werden/api/`

  await ctx.plugin(workspace, { dataRoot: root }).await()
  ctx.provide('webServer' as never, {
    register: (r: { path: string; handler: typeof handler }) => {
      handler = r.handler
      return () => { handler = undefined }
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

  return {
    root,
    ctx,
    ws: ctx.werdenWorkspace,
    base,
    sendJson: (method: string, path: string, body: unknown) =>
      fetch(base + path, {
        method,
        headers: { cookie: 'owner', 'content-type': 'application/json' },
        body: JSON.stringify(body),
      }),
    get: (path: string) => fetch(base + path, { headers: { cookie: 'owner' } }),
    cleanup: async () => {
      await fiber.dispose()
      await ctx.fiber.dispose()
      server.closeAllConnections()
      await new Promise<void>(r => server.close(() => r()))
      rmSync(root, { recursive: true, force: true })
    },
  }
}

describe('Gate 2 Challenger Regression Probes (R1 / R2 / R3)', () => {
  it('R1: degrades gracefully when Python is unavailable + malformed/image-only PDF', async () => {
    literature.clearPythonCommandCacheForTests()
    const root = mkdtempSync(join(tmpdir(), 'werden-challenger-r1-'))
    // An absolute missing executable keeps Windows from finding ambient Python despite an empty PATH.
    const missingPython = join(root, 'missing-python')
    const pythonCandidates = [missingPython]
    const ctx = new Context()
    const mockFetch: typeof fetch = async (input, init) => {
      const url = String(input)
      if (init?.method === 'POST') return Response.json({ code: 0, data: { batch_id: 'b-img', file_urls: ['https://oss.aliyuncs.com/u'] } })
      if (init?.method === 'PUT') return new Response(null)
      if (url.includes('/b-img')) return Response.json({ code: 0, data: { extract_result: [{ state: 'done', full_zip_url: 'https://oss.aliyuncs.com/z.zip' }] } })
      if (url.includes('/z.zip')) {
        const contentList = [
          { type: 'text', page_idx: 0, bbox: [20, 20, 900, 60], text: 'Scanned image-only figure page.' },
          { type: 'image', page_idx: 0, bbox: [50, 80, 900, 500], image_caption: ['Fig. 1. Raster-only diagram without MinerU crop.'] },
        ]
        return new Response(Uint8Array.from(buildStoredZip({
          'doc/full.md': Buffer.from('Scanned image-only figure page.', 'utf8'),
          'doc/paper_content_list.json': Buffer.from(JSON.stringify(contentList), 'utf8'),
        })))
      }
      return new Response('not found', { status: 404 })
    }
    try {
      const cmd = await literature.resolvePythonCommand({ candidates: pythonCandidates })
      expect(cmd).toBeNull()
      const health = await literature.checkPythonOcrHealth({ candidates: pythonCandidates })
      expect(health.available).toBe(false)
      expect(health.ocrWarning).toBeTruthy()
      const ocrRes = await literature.extractOcrWithPython({
        imagePath: 'nonexistent.png',
        candidates: pythonCandidates,
      })
      expect(ocrRes.ok).toBe(false)
      expect(ocrRes.ocrWarning).toBeTruthy()

      ctx.provide('workspaceRegistry', { create: async () => ({ id: 'challenger-r1' }) } as never)
      ctx.provide('sessionController', {
        create: async (r: { sessionId: string; agentPreset: string }) => r,
        state: async () => ({ running: false }),
        prompt: async () => ({ opId: 'op-r1' }),
        cancel: async () => ({ ok: true }),
        events: async () => ({ records: [], hasMore: false }),
      } as never)
      ctx.provide('credentials' as never, {
        describe: async () => ({ configured: true }),
        resolve: async (ref: unknown) => JSON.stringify(ref).includes('MINERU') ? { value: 'tok' } : undefined,
      } as never)
      await ctx.plugin(workspace, { dataRoot: root }).await()
      await ctx.plugin(agents).await()
      await ctx.plugin(literature, { maxSearchResults: 20, allowCloudUpload: true, pythonCandidates, fetch: mockFetch }).await()
      const ws = ctx.werdenWorkspace
      ws.upsertTopic({ id: 't1', slug: 's', title: 'S', phase: 'reading', updatedAt: 1 })
      const badPaper = ws.paperCatalog.import({ source: 'arxiv', sourceId: '2501.90', title: 'Bad PDF', authors: ['A'], year: 2025, doi: null, arxiv: null, pmid: null, url: null }, 't1')
      const imgPaper = ws.paperCatalog.import({ source: 'arxiv', sourceId: '2501.91', title: 'Image Only', authors: ['A'], year: 2025, doi: null, arxiv: null, pmid: null, url: null }, 't1')
      ws.bindSession({ sessionId: 'sess-r1', topicId: 't1', presetId: 'werden-literature', title: 'R1' })
      const tools = ctx.werdenAgents.listDomains().find(d => d.presetId === 'werden-literature')!.tools
      const runCtx = { agent: { id: 'sess-r1' }, signal: new AbortController().signal } as ToolRunContext
      const run = (name: string, args: Record<string, unknown>) => tools.find(t => t.name === name)!.execute(args, runCtx)

      mkdirSync(join(ws.pathFor('libraryPapers'), badPaper.paperId), { recursive: true })
      writeFileSync(join(ws.pathFor('libraryPapers'), badPaper.paperId, 'source.pdf'), Buffer.from('%PDF-1.4\nmalformed-garbage'))
      const bad = await run('werden_paper_parse', {paperId:badPaper.paperId}) as { jobId: string }
      await vi.waitFor(async () => expect(await run('werden_paper_parse_status',{jobId:bad.jobId})).toMatchObject({status:'failed',errorCode:'PDF_READ_FAILED'}),{timeout:15_000})

      mkdirSync(join(ws.pathFor('libraryPapers'), imgPaper.paperId), { recursive: true })
      writeFileSync(join(ws.pathFor('libraryPapers'), imgPaper.paperId, 'source.pdf'), blankPagePdf())
      const parsed = await awaitParsedPaper(run, imgPaper.paperId)
      expect(parsed.parseId).toBeTruthy()
      const mats = ws.materialGallery.list({ limit: 20 }).filter(m => m.paperId === imgPaper.paperId)
      expect(mats).toHaveLength(1)
      expect(mats[0]!.deepExplanation?.degraded).toBe(true)
      expect(mats[0]!.deepExplanation?.reason).toContain('VISION_LLM_NOT_CONFIGURED')
      expect(mats[0]!.deepExplanation?.reason).toContain('Python')
    } finally {
      await ctx.fiber.dispose()
      rmSync(root, { recursive: true, force: true })
      literature.clearPythonCommandCacheForTests()
    }
  }, 15000)

  it('R1: enforces strict concurrent qa-distill idempotency, answer-only /qa, PATCH 400 validation, and image traversal guard', async () => {
    const h = await setupBridge()
    try {
      h.ws.upsertTopic({ id: 't1', slug: 'aero', title: 'Aero', phase: 'reading', updatedAt: 1 })
      const paper = h.ws.paperCatalog.import(
        { source: 'arxiv', sourceId: '2501.1', title: 'Shock Study', authors: ['Wu'], year: 2025, doi: null, arxiv: '2501.1', pmid: null, url: null },
        't1',
      )
      h.ws.evidence.saveParse({
        paperId: paper.paperId,
        parseId: 'p1',
        quality: 'layout',
        blocks: [{ kind: 'image', page: 1, bbox: [0, 0, 100, 100], text: 'Fig. 1. Flow field.' }],
      })
      const matId = h.ws.evidence.materialsForParse('p1')[0]!.materialId
      h.ws.materialGallery.upsertParsedFigure({
        materialId: matId,
        anchorId: 'a1',
        paperId: paper.paperId,
        parseId: 'p1',
        kind: 'figure',
        title: 'Fig 1',
        caption: 'Fig. 1. Flow field.',
        summaryTagZh: '流场图',
        paperType: 'method',
        figureTaxonomy: 'architecture',
        page: 1,
        imageName: 'fig1.png',
      })

      const unconfiguredQaRes = await h.sendJson('POST', `materials/${matId}/qa`, { question: 'Why shock?' })
      expect(unconfiguredQaRes.status).toBe(503)
      expect(h.ws.materialGallery.get(matId)!.qaInsights).toHaveLength(0)

      h.ctx.provide('werdenMaterialEnrich' as never, {
        enrichMaterial: async (id: string) => h.ws.materialGallery.get(id)!,
        answerMaterialQuestion: async () => ({
          answer: '弓形激波（Bow Shock，钝头体前方脱体的弧形激波面）拉大缓冲距离以降低热流。',
          degraded: false,
          reason: '',
        }),
      } as never)
      const qaRes = await h.sendJson('POST', `materials/${matId}/qa`, { question: 'Why shock?' })
      expect(qaRes.status).toBe(200)
      expect(h.ws.materialGallery.get(matId)!.qaInsights).toHaveLength(0)

      const concurrent = await Promise.all(
        Array.from({ length: 5 }, () =>
          h.sendJson('POST', `materials/${matId}/qa-distill`, {
            requestKey: 'rk-concurrent-1',
            questionSummary: 'Why shock?',
            distilledZh: '激波脱体降低驻点热流。',
          }),
        ),
      )
      expect(concurrent.every(r => r.status === 200)).toBe(true)
      const payloads = (await Promise.all(concurrent.map(r => r.json()))) as { deduplicated: boolean }[]
      expect(payloads.filter(p => !p.deduplicated)).toHaveLength(1)
      expect(payloads.filter(p => p.deduplicated)).toHaveLength(4)
      expect(h.ws.materialGallery.get(matId)!.qaInsights).toHaveLength(1)

      const badType = await h.sendJson('PATCH', `materials/${matId}`, { paperType: 'bogus_type' })
      expect(badType.status).toBe(400)
      expect((await badType.json()) as { code: string }).toMatchObject({ code: 'MATERIAL_PAPER_TYPE_INVALID' })

      const badTax = await h.sendJson('PATCH', `materials/${matId}`, { figureTaxonomy: 'bogus_tax' })
      expect(badTax.status).toBe(400)
      expect((await badTax.json()) as { code: string }).toMatchObject({ code: 'MATERIAL_TAXONOMY_INVALID' })

      const trav1 = await h.get('materials/%2e%2e/image')
      expect([400, 403, 404]).toContain(trav1.status)
      const trav2 = await h.get('materials/..%2f..%2fetc%2fpasswd/image')
      expect([400, 403, 404]).toContain(trav2.status)
    } finally {
      await h.cleanup()
    }
  })

  it('R2: validates quote verbatim, placeholder tags, tag count, duplicate sentence reanchoring, and Intl.Segmenter edge cases', async () => {
    const h = await setupBridge()
    try {
      h.ws.upsertTopic({ id: 't1', slug: 's', title: 'S', phase: 'reading', updatedAt: 1 })
      const paper = h.ws.paperCatalog.import(
        { source: 'arxiv', sourceId: '2501.2', title: 'Reanchor Test', authors: ['Li'], year: 2025, doi: null, arxiv: '2501.2', pmid: null, url: null },
        't1',
      )
      const dupSentence = 'Our solver converges within 50 iterations.'
      const removedSentence = 'Legacy grids fail near sharp corners.'
      h.ws.evidence.saveParse({
        paperId: paper.paperId,
        parseId: 'rp1',
        quality: 'layout',
        blocks: [
          { kind: 'text', page: 1, bbox: null, text: dupSentence },
          { kind: 'text', page: 2, bbox: null, text: removedSentence },
          { kind: 'text', page: 4, bbox: null, text: dupSentence },
        ],
      })
      const a1 = h.ws.evidence.anchors('rp1')
      const seg1 = literature.segmentParseSentences(paper.paperId, 'rp1', a1)
      h.ws.textLibrary.saveSentences('rp1', seg1.documentChecksum, seg1.sentences)
      const [sP1, sRemoved, sP4] = seg1.sentences

      expect(() =>
        h.ws.textLibrary.upsertCuratedEntries(paper.paperId, 'rp1', [{
          sentenceId: sP1!.sentenceId,
          originalText: 'Paraphrased solver sentence.',
          zhTranslation: '译文',
          sectionTag: 'Method',
          intentTag: '机理解释',
          topicTags: ['收敛性', '数值求解'],
        }]),
      ).toThrow(/TEXT_QUOTE_MISMATCH|逐字一致/)

      for (const badTags of [['tag1', '数值求解'], ['TODO', '数值求解'], ['占位', '数值求解'], ['唯一标签'], ['a1', 'b2', 'c3', 'd4', 'e5']]) {
        expect(() =>
          h.ws.textLibrary.upsertCuratedEntries(paper.paperId, 'rp1', [{
            sentenceId: sP1!.sentenceId,
            originalText: sP1!.originalText,
            zhTranslation: '译文',
            sectionTag: 'Method',
            intentTag: '机理解释',
            topicTags: badTags,
          }]),
        ).toThrow()
      }

      h.ws.textLibrary.upsertCuratedEntries(paper.paperId, 'rp1', [
        { entryId: 'e-p1', sentenceId: sP1!.sentenceId, originalText: sP1!.originalText, zhTranslation: '第1页译文', sectionTag: 'Introduction', intentTag: '方法引出', topicTags: ['第1页标签', '迭代收敛'] },
        { entryId: 'e-rem', sentenceId: sRemoved!.sentenceId, originalText: sRemoved!.originalText, zhTranslation: '将被移除句', sectionTag: 'Related Work', intentTag: '痛点批判', topicTags: ['旧网格', '奇异点'] },
        { entryId: 'e-p4', sentenceId: sP4!.sentenceId, originalText: sP4!.originalText, zhTranslation: '第4页译文', sectionTag: 'Results', intentTag: '实验涨点归因', topicTags: ['第4页标签', '迭代收敛'] },
      ])

      h.ws.evidence.saveParse({
        paperId: paper.paperId,
        parseId: 'rp2',
        quality: 'layout',
        blocks: [
          { kind: 'text', page: 1, bbox: null, text: dupSentence },
          { kind: 'text', page: 4, bbox: null, text: dupSentence },
        ],
      })
      const seg2 = literature.segmentParseSentences(paper.paperId, 'rp2', h.ws.evidence.anchors('rp2'))
      h.ws.textLibrary.saveSentences('rp2', seg2.documentChecksum, seg2.sentences)
      const reanchored = h.ws.textLibrary.reanchorAfterParse(paper.paperId, 'rp2')
      expect(reanchored.reanchored).toBe(2)
      expect(reanchored.stale).toBe(1)

      const e1 = h.ws.textLibrary.getEntry('e-p1')!
      const e4 = h.ws.textLibrary.getEntry('e-p4')!
      const er = h.ws.textLibrary.getEntry('e-rem')!
      expect(e1.page).toBe(1)
      expect(e1.topicTags).toEqual(['第1页标签', '迭代收敛'])
      expect(e1.zhTranslation).toBe('第1页译文')
      expect(e4.page).toBe(4)
      expect(e4.topicTags).toEqual(['第4页标签', '迭代收敛'])
      expect(e4.zhTranslation).toBe('第4页译文')
      expect(e1.sentenceId).not.toBe(e4.sentenceId)
      expect(er.provenanceStatus).toBe('stale')

      const edgeSeg = literature.segmentParseSentences(paper.paperId, 'rp2', [
        { anchorId: 'x1', kind: 'text', page: 1, bbox: null, text: '   \n\t  ' },
        { anchorId: 'x2', kind: 'text', page: 1, bbox: null, text: 'Smith et al. achieved 94.2% accuracy. As shown in Fig. 1, error drops.' },
      ])
      expect(edgeSeg.sentences.map(s => s.originalText)).toEqual([
        'Smith et al. achieved 94.2% accuracy.',
        'As shown in Fig. 1, error drops.',
      ])
    } finally {
      await h.cleanup()
    }
  })

  it('R3: rejects spoofed live provenance, invalid unanchored/metrics/ym, and computes mixed-direction compare deltas', async () => {
    const h = await setupBridge()
    try {
      h.ws.upsertTopic({ id: 't1', slug: 's', title: 'S', phase: 'reading', updatedAt: 1 })
      const paper = h.ws.paperCatalog.import(
        { source: 'arxiv', sourceId: '2501.3', title: 'SLAM Exp', authors: ['Chen'], year: 2025, doi: null, arxiv: '2501.3', pmid: null, url: null },
        't1',
      )
      h.ws.evidence.saveParse({
        paperId: paper.paperId,
        parseId: 'ep1',
        quality: 'layout',
        blocks: [{ kind: 'text', page: 3, bbox: null, text: 'Baseline reaches 35.0 dB PSNR and 0.50 cm ATE RMSE.' }],
      })
      const seg = literature.segmentParseSentences(paper.paperId, 'ep1', h.ws.evidence.anchors('ep1'))
      h.ws.textLibrary.saveSentences('ep1', seg.documentChecksum, seg.sentences)
      const s0 = seg.sentences[0]!

      const spoofQuote = await h.sendJson('POST', 'experiments', {
        paperId: paper.paperId,
        parseId: 'ep1',
        sentenceId: s0.sentenceId,
        documentChecksum: s0.documentChecksum,
        provenanceStatus: 'live',
        sentenceQuote: 'Spoofed quote!',
        publishedYm: '2025-01',
        methodName: 'Base',
        dataset: 'Replica',
        metrics: [{ metricName: 'PSNR', value: 35, direction: 'higher_better' }],
      })
      expect(spoofQuote.status).toBe(400)
      expect((await spoofQuote.json()) as { code: string }).toMatchObject({ code: 'EXPERIMENT_INVALID' })

      const spoofMissing = await h.sendJson('POST', 'experiments', {
        paperId: paper.paperId,
        parseId: 'ep1',
        sentenceId: 'nonexistent-sent',
        documentChecksum: s0.documentChecksum,
        provenanceStatus: 'live',
        sentenceQuote: s0.originalText,
        publishedYm: '2025-01',
        methodName: 'Base',
        dataset: 'Replica',
        metrics: [{ metricName: 'PSNR', value: 35, direction: 'higher_better' }],
      })
      expect(spoofMissing.status).toBe(400)
      expect((await spoofMissing.json()) as { code: string }).toMatchObject({ code: 'EXPERIMENT_INVALID' })

      const badUnanchored1 = await h.sendJson('POST', 'experiments', {
        provenanceStatus: 'unanchored',
        sourceCitation: 'arXiv 2025',
        sentenceQuote: 'Claims 36 dB PSNR.',
        publishedYm: '2025-02',
        methodName: 'Fast',
        dataset: 'Replica',
        metrics: [{ metricName: 'PSNR', value: 36, direction: 'higher_better' }],
      })
      expect(badUnanchored1.status).toBe(400)

      const badUnanchored2 = await h.sendJson('POST', 'experiments', {
        provenanceStatus: 'unanchored',
        unanchoredReason: 'preprint',
        sentenceQuote: 'Claims 36 dB PSNR.',
        publishedYm: '2025-02',
        methodName: 'Fast',
        dataset: 'Replica',
        metrics: [{ metricName: 'PSNR', value: 36, direction: 'higher_better' }],
      })
      expect(badUnanchored2.status).toBe(400)

      expect(() =>
        h.ws.experimentLibrary.upsert({
          provenanceStatus: 'unanchored',
          unanchoredReason: 'preprint',
          sourceUrl: 'https://arxiv.org/abs/2502.1',
          sentenceQuote: 'Claims NaN.',
          publishedYm: '2025-02',
          methodName: 'BadNum',
          dataset: 'Replica',
          metrics: [{ metricName: 'PSNR', value: Number.NaN, direction: 'higher_better' }],
        }),
      ).toThrow()

      expect(() =>
        h.ws.experimentLibrary.upsert({
          provenanceStatus: 'unanchored',
          unanchoredReason: 'preprint',
          sourceUrl: 'https://arxiv.org/abs/2502.1',
          sentenceQuote: 'Claims Inf.',
          publishedYm: '2025-02',
          methodName: 'BadInf',
          dataset: 'Replica',
          metrics: [{ metricName: 'PSNR', value: Number.POSITIVE_INFINITY, direction: 'higher_better' }],
        }),
      ).toThrow()

      const emptyMetrics = await h.sendJson('POST', 'experiments', {
        provenanceStatus: 'unanchored',
        unanchoredReason: 'preprint',
        sourceUrl: 'https://arxiv.org/abs/2502.1',
        sentenceQuote: 'No metrics.',
        publishedYm: '2025-02',
        methodName: 'EmptyM',
        dataset: 'Replica',
        metrics: [],
      })
      expect(emptyMetrics.status).toBe(400)

      const badYm = await h.sendJson('POST', 'experiments', {
        provenanceStatus: 'unanchored',
        unanchoredReason: 'preprint',
        sourceUrl: 'https://arxiv.org/abs/2502.1',
        sentenceQuote: 'Bad ym.',
        publishedYm: '2025-13',
        methodName: 'BadYm',
        dataset: 'Replica',
        metrics: [{ metricName: 'PSNR', value: 36, direction: 'higher_better' }],
      })
      expect(badYm.status).toBe(400)

      const okLive = await h.sendJson('POST', 'experiments', {
        paperId: paper.paperId,
        parseId: 'ep1',
        sentenceId: s0.sentenceId,
        documentChecksum: s0.documentChecksum,
        provenanceStatus: 'live',
        sentenceQuote: s0.originalText,
        publishedYm: '2025-01',
        methodName: 'BaselineX',
        dataset: 'Replica',
        metrics: [
          { metricName: 'PSNR', value: 35.0, unit: 'dB', direction: 'higher_better' },
          { metricName: 'ATE RMSE', value: 0.50, unit: 'cm', direction: 'lower_better' },
        ],
      })
      expect(okLive.status).toBe(200)

      const cmpRes = await h.sendJson('POST', 'experiments/compare', {
        myMethodName: 'Ours',
        dataset: 'Replica',
        myMetrics: [
          { metricName: 'PSNR', value: 36.25, direction: 'higher_better' },
          { metricName: 'ATE RMSE', value: 0.41, direction: 'lower_better' },
        ],
      })
      expect(cmpRes.status).toBe(200)
      const cmp = (await cmpRes.json()) as {
        rows: { deltas: { metricName: string; delta: number; outcome: string; badge: string }[] }[]
      }
      expect(cmp.rows[0]!.deltas).toEqual([
        expect.objectContaining({ metricName: 'PSNR', delta: 1.25, outcome: 'win', badge: '↑' }),
        expect.objectContaining({ metricName: 'ATE RMSE', delta: -0.09, outcome: 'win', badge: '↓' }),
      ])
    } finally {
      await h.cleanup()
    }
  })
})
