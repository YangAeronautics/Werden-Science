import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import * as agents from '@werden-science/dsh-agents'
import * as workspace from '@werden-science/dsh-workspace'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import * as literature from '../src/index.ts'

function escapePdfText(s: string): string {
  return s.replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)')
}

function buildAcademicPdfWithVectorFigure(): Buffer {
  const ops = [
    'BT /F1 18 Tf 54 732 Td (Neural Dynamic Gaussian Splatting for Autonomous Scenes) Tj ET',
    'BT /F1 11 Tf 54 708 Td (Alice Zhang, Bob Chen) Tj ET',
    'BT /F1 9 Tf 54 690 Td (arXiv:2506.12345v1  2025) Tj ET',
    '0.18 0.32 0.55 RG 0.93 0.96 0.99 rg 1.5 w',
    '72 462 468 156 re S',
    '92 504 118 68 re B',
    '246 504 126 68 re B',
    '408 504 112 68 re B',
    '210 538 m 246 538 l S',
    '372 538 m 408 538 l S',
    '0 0 0 rg',
    'BT /F1 12 Tf 118 534 Td (Encoder) Tj ET',
    'BT /F1 12 Tf 264 534 Td (GaussianField) Tj ET',
    'BT /F1 12 Tf 430 534 Td (Rasterizer) Tj ET',
    `BT /F1 10 Tf 72 436 Td (${escapePdfText('Figure 1: Overall pipeline of DynamicGS for real-time 3D scene reconstruction.')}) Tj ET`,
    `BT /F1 10 Tf 54 374 Td (${escapePdfText('Early neural radiance fields require expensive per-ray network evaluations during rendering.')}) Tj ET`,
    `BT /F1 10 Tf 54 352 Td (${escapePdfText('Unlike implicit MLPs, explicit 3D Gaussian primitives allow fast differentiable tile rasterization.')}) Tj ET`,
    `BT /F1 10 Tf 54 330 Td (${escapePdfText('We introduce a motion-decoupled covariance regularizer to stabilize dynamic scene optimization.')}) Tj ET`,
    `BT /F1 10 Tf 54 308 Td (${escapePdfText('On Mip-NeRF360, DynamicGS achieves 31.85 dB PSNR and 0.912 SSIM at 92 fps.')}) Tj ET`,
    `BT /F1 10 Tf 54 286 Td (${escapePdfText('A limitation is increased GPU memory footprint on unbounded city-scale trajectories.')}) Tj ET`,
  ].join('\n')

  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Count 1 /Kids [3 0 R] >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    `<< /Length ${Buffer.byteLength(ops, 'utf8')} >>\nstream\n${ops}\nendstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ]
  let body = '%PDF-1.4\n'
  const offsets = [0]
  for (const [idx, obj] of objects.entries()) {
    offsets.push(Buffer.byteLength(body, 'utf8'))
    body += `${idx + 1} 0 obj\n${obj}\nendobj\n`
  }
  const xref = Buffer.byteLength(body, 'utf8')
  body +=
    'xref\n0 6\n0000000000 65535 f \n' +
    offsets.slice(1).map(n => `${String(n).padStart(10, '0')} 00000 n \n`).join('') +
    `trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`
  return Buffer.from(body, 'utf8')
}

describe('Production end-to-end paper import and cloud parse degradation', () => {
  beforeEach(() => {
    // Credentials and endpoint selection must not depend on the developer's shell.
    for (const key of [
      'WERDEN_LLM_API_KEY', 'VISION_API_KEY', 'DEEPSEEK_API_KEY', 'OPENAI_API_KEY', 'MINERU_API_KEY',
      'WERDEN_LLM_BASE_URL', 'VISION_API_BASE', 'DEEPSEEK_API_BASE', 'OPENAI_BASE_URL', 'VISION_MODEL',
    ]) vi.stubEnv(key, undefined)
  })
  afterEach(() => vi.unstubAllEnvs())

  it('auto-resolves DEEPSEEK/OPENAI LLM endpoints and retries transient 429/503 responses', async () => {
    const ctx = new Context()
    let credential = 'DEEPSEEK_API_KEY'
    ctx.provide('credentials', {
      describe: async () => ({ configured: true }),
      resolve: async (ref: unknown) =>
        JSON.stringify(ref).includes(credential) ? { value: 'test-api-key' } : undefined,
    } as never)

    const autoOptions = { visionEndpoint: '' }
    vi.stubEnv('OPENAI_BASE_URL', 'https://openai-gateway.example/v1')
    const resolved = await literature.resolveLiteratureLlmConfig(ctx, autoOptions)
    expect(resolved).toEqual({
      apiKey: 'test-api-key',
      endpoint: 'https://api.deepseek.com/v1',
      model: 'deepseek-chat',
      source: 'deepseek',
    })
    vi.stubEnv('DEEPSEEK_API_BASE', 'https://deepseek-gateway.example/v1')
    expect(await literature.resolveLiteratureLlmConfig(ctx, autoOptions)).toMatchObject({
      endpoint: 'https://deepseek-gateway.example/v1',
      source: 'deepseek',
    })
    vi.stubEnv('DEEPSEEK_API_BASE', undefined)
    vi.stubEnv('OPENAI_BASE_URL', undefined)

    credential = 'OPENAI_API_KEY'
    expect(await literature.resolveLiteratureLlmConfig(ctx, autoOptions)).toEqual({
      apiKey: 'test-api-key',
      endpoint: 'https://api.openai.com/v1',
      model: 'gpt-4o-mini',
      source: 'openai',
    })
    // An explicit model is the caller's choice; provider auto-selection must not replace it.
    expect(await literature.resolveLiteratureLlmConfig(ctx, { visionEndpoint: '', visionModel: 'deepseek-chat' })).toEqual({
      apiKey: 'test-api-key',
      endpoint: 'https://api.openai.com/v1',
      model: 'deepseek-chat',
      source: 'openai',
    })

    let attempts = 0
    const res = await literature.fetchWithTransientRetry(
      async () => {
        attempts += 1
        if (attempts === 1) return new Response('rate limit', { status: 429 })
        if (attempts === 2) return new Response('unavailable', { status: 503 })
        return Response.json({ ok: true })
      },
      `${resolved.endpoint}/chat/completions`,
      { method: 'POST' },
      new AbortController().signal,
      2,
    )
    expect(res.ok).toBe(true)
    expect(attempts).toBe(3)
  })

  it('follows safe *.arxiv.org HTTPS redirects and blocks cross-domain redirects during identifier import', async () => {
    const root = mkdtempSync(join(tmpdir(), 'werden-arxiv-redir-'))
    const ctx = new Context()
    ctx.provide('workspaceRegistry', { create: async () => ({ id: 'ws-redir' }) } as never)
    ctx.provide('sessionController', { create: async (r: unknown) => r } as never)
    const pdfBytes = buildAcademicPdfWithVectorFigure()

    const mockFetch: typeof fetch = async (input) => {
      const url = String(input)
      if (url.includes('export.arxiv.org/api/query') && url.includes('2506.12345')) {
        return new Response(
          `<feed><entry><id>http://arxiv.org/abs/2506.12345v1</id><title>DynamicGS Redirect Test</title><published>2025-06-01T00:00:00Z</published><author><name>Alice Zhang</name></author></entry></feed>`,
        )
      }
      if (url.includes('export.arxiv.org/api/query') && url.includes('2506.99999')) {
        return new Response(
          `<feed><entry><id>http://arxiv.org/abs/2506.99999v1</id><title>Blocked Redirect Test</title><published>2025-06-01T00:00:00Z</published><author><name>Mallory</name></author></entry></feed>`,
        )
      }
      if (url === 'https://arxiv.org/pdf/2506.12345') {
        return new Response(null, { status: 302, headers: { location: 'https://export.arxiv.org/pdf/2506.12345v1.pdf' } })
      }
      if (url === 'https://export.arxiv.org/pdf/2506.12345v1.pdf') {
        return new Response(Uint8Array.from(pdfBytes), { status: 200 })
      }
      if (url === 'https://arxiv.org/pdf/2506.99999') {
        return new Response(null, { status: 302, headers: { location: 'https://evil.example.org/malicious.pdf' } })
      }
      return new Response('not found', { status: 404 })
    }

    try {
      await ctx.plugin(workspace, { dataRoot: root }).await()
      await ctx.plugin(agents).await()
      await ctx.plugin(literature, { fetch: mockFetch, autoOrganize: false }).await()

      const out = await ctx.werdenPaperImport!.importPapers(
        { identifiers: ['arXiv:2506.12345', 'https://arxiv.org/abs/2506.99999'] },
        new AbortController().signal,
      )
      expect(out.importedCount).toBe(2)
      expect(out.pdfSavedCount).toBe(1)
      expect(out.results[0]).toMatchObject({ ok: true, hasPdf: true, title: 'DynamicGS Redirect Test' })
      expect(out.results[1]).toMatchObject({ ok: true, hasPdf: false })
    } finally {
      await ctx.fiber.dispose()
      rmSync(root, { recursive: true, force: true })
    }
  })

  it.each([
    [false, 'MINERU_NOT_CONFIGURED', true],
    [true, 'MINERU_AUTH', false],
  ])('imports a readable text-only fallback when credential configured=%s (%s)', async (configured, reason, embeddingAvailable) => {
    const root = mkdtempSync(join(tmpdir(), 'werden-prod-e2e-'))
    const ctx = new Context()
    const mineru = vi.fn<typeof fetch>().mockImplementation(async () => new Response('private provider diagnostic', { status: 401 }))
    ctx.provide('workspaceRegistry', { create: async () => ({ id: 'ws-prod-e2e' }) } as never)
    ctx.provide('sessionController', { create: async (r: unknown) => r } as never)
    ctx.provide('credentials', {
      resolve: async (ref: unknown) => configured && JSON.stringify(ref).includes('MINERU_API_KEY') ? { value: 'test-mineru-key' } : undefined,
    } as never)
    if (embeddingAvailable) ctx.provide('werdenRetriever', { indexSource: async () => ({ degraded: false, reason: null }) } as never)
    try {
      await ctx.plugin(workspace, { dataRoot: root }).await()
      await ctx.plugin(agents).await()
      const fiber = ctx.plugin(literature, { fetch: mineru, autoOrganize: false })
      await fiber.await()
      const rawPdf = buildAcademicPdfWithVectorFigure()
      const imported = await ctx.werdenPaperImport.importPapers({ files: [{ filename: 'dynamicgs.pdf', pdfBase64: rawPdf.toString('base64') }] }, AbortSignal.timeout(30_000))
      expect(imported).toMatchObject({ importedCount: 1, pdfSavedCount: 1 })
      const paperId = imported.results[0]!.paperId!
      const ws = ctx.werdenWorkspace
      const organizer = ctx.werdenLiterature.autoOrganizer
      await organizer.triggerScan(paperId)
      await organizer.waitForIdle()
      expect(ws.materialIngest.list()).toMatchObject([{ stage: 'degraded', parseDone: true, deriveDone: true, embedDone: embeddingAvailable, parseReason: reason, extractor: 'pdfjs-basic', errorCode: embeddingAvailable ? null : 'EMBEDDING_UNAVAILABLE' }])
      const parseId = ws.materialIngest.getSource(paperId)?.activeParseId
      expect(parseId).toBeTruthy()
      expect(ws.evidence.readParse(parseId!)).toMatchObject({ quality: 'text-only' })
      expect(ws.evidence.anchors(parseId!)).toMatchObject([{ page: 1, bbox: null, precision: 'page', text: expect.stringContaining('On Mip-NeRF360') }])
      const parseDir = join(ws.pathFor('libraryDerived'), paperId, 'parse', parseId!)
      const manifest = readFileSync(join(parseDir, 'manifest.json'), 'utf8')
      expect(JSON.parse(manifest)).toMatchObject({ degraded: true, quality: 'text-only', reason })
      expect(manifest).not.toContain('private provider diagnostic')
      expect(readFileSync(join(parseDir, 'full.md'), 'utf8')).toContain('On Mip-NeRF360')
      expect(readFileSync(join(ws.pathFor('librarySourcePapers'), paperId, 'source.pdf'))).toEqual(rawPdf)
      expect(ws.materialGallery.list().filter(figure => figure.paperId === paperId)).toHaveLength(0)
      expect(mineru).toHaveBeenCalledTimes(Number(configured))
      await fiber.dispose()
      expect(ctx.get('werdenIngest')).toBeUndefined()
    } finally {
      await ctx.fiber.dispose()
      rmSync(root, { recursive: true, force: true })
    }
  }, 45000)
})
