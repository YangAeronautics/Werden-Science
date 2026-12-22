import { ParseJobQueue } from '../src/parse-job-queue.ts'
import { Context } from '@deepseek-ai/cordis'
import { describe, expect, it, vi } from 'vitest'
import { mkdtempSync, readFileSync, writeFileSync, rmSync, statSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { zipSync, strToU8 } from 'fflate'
import * as workspace from '@werden-science/dsh-workspace'
import * as agents from '@werden-science/dsh-agents'
import * as literature from '../src/index.ts'
import { DEFAULT_MINERU_TIMEOUT_MS, parseTools, parsePdf, runPaperParsePipeline } from '../src/parse-tools.ts'
import { cloudMineru, readZip } from '../src/mineru.ts'

// Write a standards-compliant PDF including byte offsets; extraction is the real PDF.js worker.
function pdf(text: string) {
  const stream = `BT /F1 12 Tf 30 90 Td (${text}) Tj ET`,
    objects = [
      '<< /Type /Catalog /Pages 2 0 R >>',
      '<< /Type /Pages /Count 1 /Kids [3 0 R] >>',
      '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 150] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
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
      .map((n) => `${String(n).padStart(10, '0')} 00000 n \n`)
      .join('') +
    `trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`
  return Buffer.from(body)
}
const signal = new AbortController().signal
const zip = () =>
  Buffer.from(
    zipSync({
      'doc/full.md': strToU8('# Layout\n\n![Original](images/a.png)\n\n<img src="images/a.png">'),
      'doc/a_content_list.json': strToU8(
        JSON.stringify([
          {
            type: 'image',
            image_caption: ['Figure A'],
            page_idx: 2,
            bbox: [10, 20, 30, 40],
          },
        ]),
      ),
      'doc/images/a.png': new Uint8Array([1]),
    }),
  )
describe('immutable PDF evidence', () => {
  it('keeps local PDF readable and uses the sole PDF.js text fallback when the MinerU credential is absent', async () => {
    const root = mkdtempSync(join(tmpdir(), 'd2-')),
      ctx = new Context(),
      network = vi.fn(() => {
        throw Error('unexpected upload')
      })
    try {
      await ctx.plugin(workspace, { dataRoot: root }).await()
      const w = ctx.werdenWorkspace
      const queue = new ParseJobQueue(ctx, w, { fetch: network })
      ctx.effect(() => () => queue.dispose())
      w.upsertTopic({
        id: 'a',
        slug: 'alpha',
        title: 'A',
        phase: 'surveying',
        updatedAt: 0,
      })
      w.bindSession({
        sessionId: 's',
        topicId: 'a',
        presetId: 'werden-literature',
        title: 'test',
      })
      const p = w.paperCatalog.import(
          {
            source: 'crossref',
            sourceId: 'test',
            title: 'sample',
            doi: null,
            pmid: null,
            arxiv: null,
            authors: [],
            year: null,
            url: '',
          },
          'a',
        ),
        tools = parseTools(ctx, { importDirectory: root, fetch: network }, queue),
        exec = { agent: { id: 's' }, signal } as Parameters<
          (typeof tools)[number]['execute']
        >[1]
      const run = (name: string, args: Record<string, unknown>) =>
        tools.find((t) => t.name === `werden_${name}`)!.execute(args, exec)
      for (const paperId of ['arXiv:2501.12345v2', '10.1234/example']) {
        await expect(run('paper_detail', { paperId })).rejects.toMatchObject({
          code: 'PAPER_NOT_FOUND', message: expect.stringMatching(/内部 paperId.*werden_library_search.*werden_paper_import/),
        })
      }
      await expect(run('paper_detail', { paperId: 'missing' })).rejects.toThrow(/^题录不存在$/)
      const a = { paperId: p.paperId }
      expect(await run('paper_detail', a)).toMatchObject({ hasPdf: false })
      expect(await run('parse_health', {})).toMatchObject({ credentialConfigured: false, degraded: true, reason: 'MINERU_NOT_CONFIGURED' })
      await expect(run('paper_fetch_fulltext', a)).rejects.toMatchObject({
        code: 'FULLTEXT_UNAVAILABLE',
      })
      const fetchFulltext = vi.fn(async (paperId: string) => ({ paperId, sha256: '', bytes: 0, degraded: true, reason: 'institution login required' }))
      ctx.provide('werdenScansci', { fetchFulltext })
      await expect(run('paper_fetch_fulltext', a)).rejects.toThrow('institution login required')
      expect(fetchFulltext).toHaveBeenCalledWith(p.paperId, signal)
      await expect(
        run('paper_fetch_fulltext', { ...a, filename: '../other.pdf' }),
      ).rejects.toThrow()
      const bytes = pdf('Validated local paper')
      writeFileSync(join(root, 'input.pdf'), bytes)
      const imported = await run('paper_fetch_fulltext', { ...a, filename: 'input.pdf' })
      expect(fetchFulltext).toHaveBeenCalledTimes(1) // Neither unsafe nor authorized explicit filenames fall through.
      expect(await run('paper_fetch_fulltext', a)).toEqual(imported)
      expect(fetchFulltext).toHaveBeenCalledTimes(1) // Existing PDF wins over the optional provider.
      const fetchOutput = tools.find(t => t.name === 'werden_paper_fetch_fulltext')!.output
      expect(fetchOutput.presentationMeta!(a, imported as never)).toMatchObject({ address: `werden:paper/${a.paperId}`, deliverableKind: 'paper', title: '已获取论文全文', summary: `PDF · ${bytes.length} 字节`, version: null, verifiedCount: 0, degradedReason: '' })
      expect(await run('paper_detail', a)).toMatchObject({ hasPdf: true })
      // Foreground and queue can each be the first subscriber. Cancelling either
      // must settle it before OCR completes, without canceling the survivor.
      for (const backgroundFirst of [false, true]) {
        for (const cancelFirst of [false, true]) {
          const controllers = [new AbortController(), new AbortController()] as const
          const stages: string[][] = [[], []]
          const progress = [vi.fn(), vi.fn()]
          const calls = controllers.map((ctl, i) => runPaperParsePipeline({
            ctx, ws: w, paperId: a.paperId, options: { fetch: network }, signal: ctl.signal,
            expectedSourceSha256: (imported as {sha256:string}).sha256,
            ...((i === 0) === backgroundFirst ? { sourceBytes: bytes } : {}),
            onStage: stage => stages[i]!.push(stage),
            onProgress: progress[i],
          }))
          const index = cancelFirst ? 0 : 1
          const reason = new Error('subscriber stopped')
          controllers[index].abort(reason)
          await expect(calls[index]).rejects.toBe(reason)
          expect(stages[1 - index]).toEqual([])
          await expect(calls[1 - index]).resolves.toMatchObject({ paperId: a.paperId })
          expect(stages[index]).toEqual([])
          expect(stages[1 - index]).toContain('parsing')
          expect(progress[index]).not.toHaveBeenCalled()
          expect(progress[1 - index]).toHaveBeenCalled()
        }
      }
      const receipt=await run('paper_parse',a) as {jobId:string}
      expect(receipt).toMatchObject({queued:true,alreadyActive:false,stage:'queued',reason:null})
      expect(receipt).not.toHaveProperty('parseId')
      const statusTool=tools.find(t=>t.name==='werden_paper_parse_status')!
      expect(statusTool.description).toContain('Werden 工作台显示完成通知')
      expect(statusTool.description).toContain('仅在发起会话仍存活时投递')
      expect(await run('paper_parse',a)).toMatchObject({queued:false,alreadyActive:true,jobId:receipt.jobId})
      const first = await vi.waitFor(async()=>{
        const result=await run('paper_parse_status',{jobId:receipt.jobId}) as {parseId:string;extractor:string;reason:string}
        expect(result).toMatchObject({status:'degraded',extractor:'pdfjs-basic',quality:'text-only',degraded:true,reason:'MINERU_NOT_CONFIGURED'})
        return result
      },{timeout:30000})
      const read = await run('paper_read', {
        parseId: first.parseId,
        offset: 10,
        limit: 5,
      })
      expect(read).toMatchObject({
        text: 'local',
        nextOffset: 15,
        anchors: [{ page: 1, bbox: null }],
      })
      const cloudQueue = new ParseJobQueue(ctx,w,{ fetch: async (input,init) => {
        if (init?.method === 'POST') return Response.json({ code: 0, data: { batch_id: 'b', file_urls: ['https://oss.aliyuncs.com/upload'] } })
        if (init?.method === 'PUT') return new Response(null)
        if (String(input).endsWith('/b')) return Response.json({ code: 0, data: { extract_result: [{ state: 'done', full_zip_url: 'https://cdn-mineru.openxlab.org.cn/result' }] } })
        return new Response(Uint8Array.from(zip()))
      } })
      ctx.effect(() => () => cloudQueue.dispose())
      await queue.dispose()
      const cloudTools=parseTools(ctx,{},cloudQueue)
      const resolve = vi.fn(async () => ({ value: 'test-key' }))
      ctx.provide('credentials', { resolve, describe: async () => { throw new Error('private credential diagnostic') } } as never)
      expect(await run('parse_health', {})).toEqual({ credentialConfigured: false, degraded: true, reason: 'MINERU_CREDENTIAL_UNAVAILABLE' })
      for (const reason of ['MINERU_CREDENTIAL_UNAVAILABLE', 'MINERU_CREDENTIAL_INVALID']) {
        if (reason === 'MINERU_CREDENTIAL_UNAVAILABLE') resolve.mockRejectedValueOnce(new Error('private credential diagnostic'))
        else resolve.mockResolvedValueOnce({ value: 'Bearer Bearer private-value' })
        const queued = await cloudTools.find(t => t.name === 'werden_paper_parse')!.execute(a, exec) as { jobId: string }
        await vi.waitFor(async () => {
          expect(await run('paper_parse_status', { jobId: queued.jobId })).toMatchObject({ status: 'degraded', reason, degraded: true, extractor: 'pdfjs-basic' })
        }, { timeout: 30000 })
      }
      const cloudReceipt=await cloudTools.find(t=>t.name==='werden_paper_parse')!.execute(a,exec) as {jobId:string}
      const cloud=await vi.waitFor(async()=>{
        const result=await run('paper_parse_status',{jobId:cloudReceipt.jobId}) as {parseId:string;extractor:string}
        expect(result).toMatchObject({ status:'completed', extractor:'mineru-precise' })
        return result
      },{timeout:30000})
      const parsedDir = join(w.pathFor('libraryDerived'), p.paperId, 'parse', cloud.parseId)
      expect(readFileSync(join(parsedDir, 'full.md'), 'utf8')).toContain('![Original](figures/a.png)')
      expect(readFileSync(join(parsedDir, 'full.md'), 'utf8')).toContain('<img src="figures/a.png">')
      expect(readFileSync(join(parsedDir, 'figures', 'a.png'))).toEqual(Buffer.from([1]))
      expect(existsSync(join(parsedDir, '.pipeline-pending'))).toBe(false)
      const deniedFetch = vi.fn<typeof fetch>().mockResolvedValue(new Response('private provider diagnostics', { status: 401 }))
      await expect(parsePdf(bytes, { fetch: deniedFetch }, 'token', signal)).resolves.toMatchObject({ reason: 'MINERU_AUTH', out: { extractor: 'pdfjs-basic' } })
      expect(deniedFetch).toHaveBeenCalledTimes(1)
      const reading = tools.find(t => t.name === 'werden_paper_read')!.output, readArgs = { parseId: first.parseId, offset: 10, limit: 5 }
      expect(reading.presentationMeta!(readArgs, read as never)).toEqual({ variant: 'read', ...a, parseId: first.parseId, anchorCount: 1, pageRange: 'p.1', passagePreview: 'local', degraded: true, reason: 'TEXT_ONLY_NO_LAYOUT' })
      const blocks = reading.render(readArgs, read as never)
      expect(blocks).toEqual([{ type: 'text', text: expect.stringContaining(`${w.evidence.anchors(first.parseId)[0]!.anchorId} (p.1, text)`) }])
      const rendered = JSON.stringify(blocks)
      for (const fragment of ['local', '[10, 15)', 'nextOffset=15', 'done=false', 'TEXT_ONLY_NO_LAYOUT']) expect(rendered).toContain(fragment)
      expect(rendered).not.toContain('bbox')
      expect(network).not.toHaveBeenCalled()
      const dir = join(w.pathFor('librarySourcePapers'), p.paperId)
      expect(readFileSync(join(dir, 'source.pdf'))).toEqual(bytes)
      const other = w.paperCatalog.import({...p,sourceId:'other-record',title:'Other edition'},'a')
      await run('paper_fetch_fulltext',{paperId:other.paperId,filename:'input.pdf'})
      const originalFile=statSync(join(dir,'source.pdf'),{bigint:true}),secondFile=statSync(join(w.pathFor('librarySourcePapers'),other.paperId,'source.pdf'),{bigint:true})
      expect(other.paperId).not.toBe(p.paperId);expect(originalFile.ino).toBe(secondFile.ino);expect(originalFile.nlink).toBeGreaterThanOrEqual(3n)
      expect(
        readFileSync(join(w.pathFor('libraryDerived'), p.paperId, 'parse', first.parseId, 'full.md'), 'utf8'),
      ).toEqual('Validated local paper')
      await expect(
        run('paper_read', { parseId: 'absent' }),
      ).rejects.toMatchObject({ code: 'PARSE_NOT_FOUND' })
      await expect(
        run('paper_read', { parseId: first.parseId, offset: 999 }),
      ).rejects.toThrow()
      expect(w.evidence.anchors(first.parseId)[0]?.precision).toBe('page')
    } finally {
      await ctx.fiber.dispose()
      rmSync(root, { recursive: true, force: true })
    }
  }, 70000)
  it('rejects an aborted run instead of returning a degraded success', async () => {
    const c = new AbortController()
    c.abort()
    await expect(
      parsePdf(pdf('test'), {}, undefined, c.signal),
    ).rejects.toMatchObject({ name: 'AbortError' })
  })
  it('rejects archive traversal and parses original page indices and boxes', () => {
    expect(readZip(zip()).blocks).toEqual([
      { text: 'Figure A', kind: 'image', page: 3, bbox: [10, 20, 30, 40] },
    ])
    expect(() =>
      readZip(Buffer.from(zipSync({ '../s.txt': new Uint8Array() }))),
    ).toThrow()
  })
  it('refuses to upload PDFs to the MinerU result-only CDN', async () => {
    const net = vi.fn<typeof fetch>().mockResolvedValue(Response.json({
      code: 0,
      data: { batch_id: 'b', file_urls: ['https://cdn-mineru.openxlab.org.cn/upload'] },
    }))
    await expect(cloudMineru(pdf('A'), 1, 'token', true, net, signal)).rejects.toThrow('无效的文件服务地址')
    expect(net).toHaveBeenCalledTimes(1)
  })
  it('retries transient cloud reads without replaying submit or upload', async () => {
    const net = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json({ code: 0, data: { batch_id: 'b', file_urls: ['https://oss.aliyuncs.com/upload'] } }))
      .mockResolvedValueOnce(new Response(null))
      .mockResolvedValueOnce(new Response(null, { status: 503 }))
      .mockResolvedValueOnce(Response.json({ code: 0, data: { extract_result: [{ state: 'done', full_zip_url: 'https://cdn-mineru.openxlab.org.cn/result' }] } }))
      .mockRejectedValueOnce(new TypeError('temporary network failure'))
      .mockResolvedValueOnce(new Response(Uint8Array.from(zip())))
    await expect(cloudMineru(pdf('A'), 1, 'token', true, net, signal)).resolves.toMatchObject({ extractor: 'mineru-precise' })
    expect(net.mock.calls.map(([, init]) => init?.method ?? 'GET')).toEqual(['POST', 'PUT', 'GET', 'GET', 'GET', 'GET'])
    expect(net.mock.calls[4]?.[1]).not.toHaveProperty('headers')
  })
  it('does not retry HTTP failures on submission and preserves caller cancellation', async () => {
    const submit = vi.fn<typeof fetch>().mockResolvedValue(new Response(null, { status: 503 }))
    await expect(cloudMineru(pdf('A'), 1, 'token', true, submit, signal)).rejects.toMatchObject({ code: 'HTTP_UNAVAILABLE' })
    expect(submit).toHaveBeenCalledTimes(1)
    const cancel = new AbortController()
    const reason = new DOMException('cancelled by caller', 'AbortError')
    const net = vi.fn<typeof fetch>().mockImplementation(async () => {
      cancel.abort(reason)
      throw new TypeError('network stopped')
    })
    await expect(cloudMineru(pdf('A'), 1, 'token', true, net, cancel.signal)).rejects.toBe(reason)
    expect(net).toHaveBeenCalledTimes(1)
  })
  it.each([
    ['Bearer Bearer key', 'MINERU_CREDENTIAL_INVALID'],
    ['Bearer ', 'MINERU_CREDENTIAL_INVALID'],
    ['key\r\nX: y', 'MINERU_CREDENTIAL_INVALID'],
    ['  ', 'MINERU_NOT_CONFIGURED'],
  ])('rejects malformed or blank credentials before making any request (%s)', async (key, code) => {
    const net = vi.fn<typeof fetch>()
    await expect(cloudMineru(pdf('A'), 1, key, true, net, signal)).rejects.toMatchObject({ code })
    expect(net).not.toHaveBeenCalled()
  })
  it.each([[401, 'MINERU_AUTH'], [403, 'MINERU_AUTH'], [429, 'MINERU_QUOTA']] as const)(
    'keeps HTTP %s separate from missing credentials and never retries a rejected job', async (status, reason) => {
      const net = vi.fn<typeof fetch>().mockResolvedValueOnce(new Response('sensitive provider diagnostic', { status }))
      const result = await parsePdf(pdf('test'), { fetch: net }, '  Bearer test-key\n', signal)
      expect(result).toMatchObject({ reason, out: { extractor: 'pdfjs-basic' } })
      expect(JSON.stringify(result)).not.toContain('sensitive')
      expect(net).toHaveBeenCalledTimes(1)
      expect(new Headers(net.mock.calls[0]?.[1]?.headers).get('authorization')).toBe('Bearer test-key')
    })
  it('downloads only authenticated MinerU layout without forwarding credentials to storage', async () => {
    const net = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json({ code: 0, data: { batch_id: 'b', file_urls: ['https://oss.aliyuncs.com/upload'] } }))
      .mockResolvedValueOnce(new Response(null))
      .mockResolvedValueOnce(Response.json({ code: 0, data: { extract_result: [{ state: 'done', full_zip_url: 'https://cdn-mineru.openxlab.org.cn/result' }] } }))
      .mockResolvedValueOnce(new Response(Uint8Array.from(zip())))
    await expect(cloudMineru(pdf('A'), 1, ' \tbEaReR   token  ', true, net, signal)).resolves.toMatchObject({ quality: 'layout', blocks: [{ page: 3 }] })
    expect(net.mock.calls.map(([, init]) => new Headers(init?.headers).get('authorization'))).toEqual(['Bearer token', null, 'Bearer token', null])
    await expect(cloudMineru(pdf('A'), 1, undefined, true, net, signal)).rejects.toMatchObject({ code: 'MINERU_NOT_CONFIGURED' })
    await expect(cloudMineru(pdf('A'), 1, 'token', false, net, signal)).rejects.toMatchObject({ code: 'CLOUD_UPLOAD_DISABLED' })
    expect(net).toHaveBeenCalledTimes(4)
  })
  it('uses a 120s default MinerU timeout and falls back cleanly to pdfjs-basic on timeout', async () => {
    expect(DEFAULT_MINERU_TIMEOUT_MS).toBe(120_000)
    const hangingFetch = vi.fn<typeof fetch>((_input, init) => new Promise((_resolve, reject) => {
      init?.signal?.addEventListener('abort', () => reject(init.signal?.reason ?? new DOMException('timeout', 'TimeoutError')), { once: true })
    }))
    const started = Date.now()
    const result = await parsePdf(pdf('Fast fallback text'), { fetch: hangingFetch, mineruTimeoutMs: 40 }, 'test-key', signal)
    expect(Date.now() - started).toBeLessThan(5_000)
    expect(result).toMatchObject({ reason: 'MINERU_TIMEOUT', out: { extractor: 'pdfjs-basic', quality: 'text-only' } })
    expect(hangingFetch).toHaveBeenCalledTimes(1)
  })
  it('sets active_parse_id, records a live MinerU verified receipt, and honors skipExperimentV2', async () => {
    const root = mkdtempSync(join(tmpdir(), 'parse-live-sync-'))
    const ctx = new Context()
    const llmFetch = vi.fn<typeof fetch>()
    const mineruFetch = vi.fn<typeof fetch>(async (input, init) => {
      const url = String(input)
      if (url.includes('/chat/completions')) return llmFetch(input, init)
      if (init?.method === 'POST') return Response.json({ code: 0, data: { batch_id: 'live-b', file_urls: ['https://oss.aliyuncs.com/upload'] } })
      if (init?.method === 'PUT') return new Response(null)
      if (url.endsWith('/live-b')) return Response.json({ code: 0, data: { extract_result: [{ state: 'done', full_zip_url: 'https://cdn-mineru.openxlab.org.cn/result' }] } })
      return new Response(Uint8Array.from(zip()))
    })
    ctx.provide('workspaceRegistry', { create: async () => ({ id: 'ws-live-sync' }) } as never)
    ctx.provide('sessionController', { create: async (r: unknown) => r } as never)
    ctx.provide('credentials', {
      describe: async () => ({ configured: true }),
      resolve: async (ref: unknown) => JSON.stringify(ref).includes('MINERU_API_KEY') ? { value: 'live-mineru-token' } : undefined,
    } as never)
    vi.stubEnv('WERDEN_LLM_API_KEY', 'test-llm-key')
    vi.stubEnv('WERDEN_LLM_BASE_URL', 'https://llm.invalid/v1')
    try {
      await ctx.plugin(workspace, { dataRoot: root }).await()
      await ctx.plugin(agents).await()
      const litFiber = ctx.plugin(literature, { fetch: mineruFetch, autoOrganize: false })
      await litFiber.await()
      const ws = ctx.werdenWorkspace
      ws.upsertTopic({ id: 't-live', slug: 'live', title: 'Live', phase: 'surveying', updatedAt: 1 })
      const paper = ws.paperCatalog.import(
        { source: 'arxiv', sourceId: '2604.11111', title: 'Live Sync Paper', authors: ['Ada'], year: 2026, doi: null, arxiv: '2604.11111', pmid: null, url: '' },
        't-live',
      )
      const bytes = pdf('On Replica our method achieves 36.5 dB PSNR at 60 fps.')
      expect(await ctx.werdenLiterature.mineruTestStatus()).toBeUndefined()

      const parsed = await runPaperParsePipeline({
        ctx,
        ws,
        paperId: paper.paperId,
        sourceBytes: bytes,
        skipExperimentV2: true,
        options: { fetch: mineruFetch, fetchImpl: mineruFetch },
        signal,
      })

      expect(parsed).toMatchObject({ extractor: 'mineru-precise', parseQuality: 'layout', degraded: false })
      expect(llmFetch).not.toHaveBeenCalled()
      expect(ws.materialIngest.getSource(paper.paperId)?.activeParseId).toBe(parsed.parseId)
      expect(ws.experimentV2.listMethods(paper.paperId)).toHaveLength(0)

      const receipt = await ctx.werdenLiterature.mineruTestStatus()
      expect(receipt).toMatchObject({
        verified: true,
        degraded: false,
        reason: null,
        extractor: 'mineru-precise',
        blockCount: parsed.blockCount,
      })

      await litFiber.dispose()
      expect(ctx.get('werdenLiterature')).toBeUndefined()
    } finally {
      vi.unstubAllEnvs()
      await ctx.fiber.dispose()
      rmSync(root, { recursive: true, force: true })
    }
  }, 30_000)

  it('werden_paper_detail exposes latestParseId, quality, and anchorCount when parsed', async () => {
    const root = mkdtempSync(join(tmpdir(), 'werden-detail-parse-'))
    const ctx = new Context()
    try {
      await ctx.plugin(workspace, { dataRoot: root }).await()
      const ws = ctx.werdenWorkspace
      ws.upsertTopic({ id: 't-detail', slug: 'detail', title: 'Detail', updatedAt: 1, phase: 'surveying' })
      ws.bindSession({ sessionId: 's-detail', topicId: 't-detail', presetId: 'werden-literature', title: 'S' })
      const p = ws.paperCatalog.import(
        { source: 'arxiv', sourceId: '2501.00001', title: 'Detail Parse Test', authors: ['Ada'], year: 2025, doi: null, arxiv: '2501.00001', pmid: null, url: '' },
        't-detail',
      )
      const detailTool = parseTools(ctx, { importDirectory: root }).find(t => t.name === 'werden_paper_detail')!
      const exec = { signal, agent: { id: 's-detail' } } as never

      const before = await detailTool.execute({ paperId: p.paperId }, exec) as Record<string, unknown>
      expect(before).toMatchObject({ year: 2025, arxiv: '2501.00001', latestParseId: '', anchorCount: 0, degraded: true, reason: 'FULLTEXT_UNAVAILABLE' })
      const beforeRender = detailTool.output!.render!({ paperId: p.paperId }, before as never)[0]!.text
      expect(beforeRender).toContain('(2025)')
      expect(beforeRender).toContain('arXiv：2501.00001')
      expect(beforeRender).not.toContain('标注 FULLTEXT_UNAVAILABLE')

      ws.evidence.saveParse({
        paperId: p.paperId,
        parseId: 'parse-detail-v1',
        quality: 'layout',
        blocks: [
          { kind: 'text', page: 1, bbox: [1, 1, 100, 20], text: 'Block one' },
          { kind: 'text', page: 2, bbox: [1, 30, 100, 60], text: 'Block two' },
        ],
      })

      const after = await detailTool.execute({ paperId: p.paperId }, exec) as Record<string, unknown>
      expect(after).toMatchObject({ latestParseId: 'parse-detail-v1', parseQuality: 'layout', anchorCount: 2, degraded: false, reason: '' })
      const rendered = JSON.stringify(detailTool.output.render({ paperId: p.paperId }, after as never))
      expect(rendered).toContain('parseId=parse-detail-v1')
      expect(rendered).toContain('werden_paper_read')
    } finally {
      await ctx.fiber.dispose()
      rmSync(root, { recursive: true, force: true })
    }
  })
})
