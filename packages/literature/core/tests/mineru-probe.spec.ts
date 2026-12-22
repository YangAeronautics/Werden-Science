import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import { credentialRef } from '@deepseek-ai/dsh-credentials'
import * as agents from '@werden-science/dsh-agents'
import * as workspace from '@werden-science/dsh-workspace'
import { strToU8, zipSync } from 'fflate'
import { describe, expect, it, vi } from 'vitest'
import * as literature from '../src/index.ts'
import { createMineruProbe, mineruCredentialFingerprint } from '../src/mineru-probe.ts'
import { parsePdf } from '../src/parse-tools.ts'

const sample = 'Werden Science parser verification sample'
const submitUrl = 'https://mineru.net/api/v4/file-urls/batch'
const uploadUrl = 'https://oss.aliyuncs.com/test-upload?signature=upload-fixture'
const pollUrl = 'https://mineru.net/api/v4/extract-results/batch/test-batch'
const downloadUrl = 'https://cdn-mineru.openxlab.org.cn/test-result.zip?signature=download-fixture'
const tokenA = 'test-mineru-credential-a'
const tokenB = 'test-mineru-credential-b'
const signal = () => new AbortController().signal
const session = () => Response.json({ code: 0, data: { batch_id: 'test-batch', file_urls: [uploadUrl] } })
const done = () => Response.json({ code: 0, data: { extract_result: [{ state: 'done', full_zip_url: downloadUrl }] } })
const block = { type: 'text', text: sample, page_idx: 0, bbox: [84, 70, 390, 93] }
function resultZip(content = JSON.stringify([block]), markdown = `# ${sample}`) {
  return new Response(Uint8Array.from(zipSync({
    'result/full.md': strToU8(markdown),
    'result/source_content_list.json': strToU8(content),
  })))
}

function protocol(download = () => resultZip()) {
  return vi.fn<typeof fetch>().mockImplementation(async (input) => {
    switch (String(input)) {
      case submitUrl: return session()
      case uploadUrl: return new Response(null, { status: 200 })
      case pollUrl: return done()
      case downloadUrl: return download()
      default: throw new Error(`Unexpected test endpoint: ${String(input)}`)
    }
  })
}

function credentials(ctx: Context, initial?: string) {
  let value = initial
  const resolve = vi.fn(async () => value === undefined ? undefined : { value })
  ctx.provide('credentials', { resolve } as never)
  return { resolve, set(next: string | undefined) { value = next } }
}

function fixture(network: typeof fetch, initial?: string) {
  const ctx = new Context()
  const credential = credentials(ctx, initial)
  const probe = createMineruProbe(ctx, network)
  return { ctx, credential, probe }
}

function waitingRequest() {
  const started = Promise.withResolvers<AbortSignal>()
  const network = vi.fn<typeof fetch>().mockImplementation((_, init) => {
    const active = init?.signal!
    started.resolve(active)
    return new Promise((_, reject) => {
      active.addEventListener('abort', () => reject(active.reason), { once: true })
    })
  })
  return { network, started: started.promise }
}

const failure = (reason: string) => ({ verified: false, degraded: true, reason, checkedAt: expect.any(Number) })

describe('settings MinerU verification PDF', () => {
  it('runs the cloud protocol with the actual one-page sample and scopes auth to API requests', async () => {
    const network = protocol()
    const { ctx, credential, probe } = fixture(network, `  BeArEr ${tokenA}\n`)
    try {
      expect(await probe.status()).toBeUndefined()
      expect(network).not.toHaveBeenCalled()
      const receipt = await probe.test(signal())
      expect(receipt).toEqual({ verified: true, degraded: false, reason: null, checkedAt: expect.any(Number), extractor: 'mineru-precise', blockCount: 1 })
      credential.set(tokenA) // A pasted scheme is not a credential rotation.
      expect(await probe.status()).toEqual(receipt)
      expect(await probe.status()).not.toBe(receipt)
      expect(credential.resolve).toHaveBeenCalledWith(credentialRef('MINERU_API_KEY'))
      expect(network.mock.calls.map(([url, init]) => [url, init?.method ?? 'GET'])).toEqual([
        [submitUrl, 'POST'], [uploadUrl, 'PUT'], [pollUrl, 'GET'], [downloadUrl, 'GET'],
      ])
      const [, submission] = network.mock.calls[0]!
      const [, upload] = network.mock.calls[1]!
      const [, poll] = network.mock.calls[2]!
      const [, download] = network.mock.calls[3]!
      expect(JSON.parse(submission?.body as string)).toEqual({ files: [{ name: 'source.pdf' }], model_version: 'vlm' })
      for (const options of [submission, poll]) expect(new Headers(options?.headers).get('authorization')).toBe(`Bearer ${tokenA}`)
      for (const options of [upload, download]) expect(new Headers(options?.headers).has('authorization')).toBe(false)
      for (const [, options] of network.mock.calls) expect(options).toMatchObject({ redirect: 'error', signal: expect.any(AbortSignal) })
      // Independently decode the actual upload to prove it's the generated PDF, not arbitrary fixture bytes.
      const local = await parsePdf(Buffer.from(upload?.body as Uint8Array), {}, undefined, signal())
      expect(local.out.blocks).toEqual([{ text: sample, page: 1, bbox: null, kind: 'text' }])
    } finally { await ctx.fiber.dispose() }
  }, 30_000)

  it('does not send requests without a key and retains only a sanitized authentication failure', async () => {
    const network = vi.fn<typeof fetch>().mockResolvedValueOnce(new Response('private provider diagnostic', { status: 401 }))
    const { ctx, credential, probe } = fixture(network)
    try {
      expect(await probe.test(signal())).toEqual(failure('MINERU_NOT_CONFIGURED'))
      expect(network).not.toHaveBeenCalled()
      credential.set(tokenA)
      const receipt = await probe.test(signal())
      expect(receipt).toEqual(failure('MINERU_AUTH'))
      expect(await probe.status()).toEqual(receipt)
      expect(network).toHaveBeenCalledTimes(1)
    } finally { await ctx.fiber.dispose() }
  })

  it('invalidates a successful receipt on malformed credentials or store failure, without uploading again', async () => {
    const network = protocol()
    const { ctx, credential, probe } = fixture(network, tokenA)
    try {
      expect(await probe.test(signal())).toMatchObject({ verified: true })
      credential.set(`Bearer Bearer ${tokenA}`)
      expect(await probe.test(signal())).toEqual(failure('MINERU_CREDENTIAL_INVALID'))
      credential.set('   ')
      expect(await probe.test(signal())).toEqual(failure('MINERU_NOT_CONFIGURED'))
      credential.set(tokenA)
      expect(await probe.status()).toBeUndefined()
      expect(await probe.test(signal())).toMatchObject({ verified: true })
      credential.resolve.mockRejectedValueOnce(new Error('private store'))
      expect(await probe.test(signal())).toEqual(failure('MINERU_CREDENTIAL_UNAVAILABLE'))
      expect(await probe.status()).toBeUndefined()
      expect(network).toHaveBeenCalledTimes(8)
    } finally { await ctx.fiber.dispose() }
  })

  it('distinguishes API rejection from an unavailable service without exposing provider response text', async () => {
    const network = vi.fn<typeof fetch>().mockResolvedValueOnce(new Response('provider diagnostic', { status: 503 }))
    const { ctx, probe } = fixture(network, tokenA)
    try {
      expect(await probe.test(signal())).toEqual(failure('MINERU_UNAVAILABLE'))
      expect(await probe.status()).toEqual(failure('MINERU_UNAVAILABLE'))
      expect(network).toHaveBeenCalledTimes(1)
    } finally { await ctx.fiber.dispose() }
  })

  it('does not expose credential-provider failures in the settings receipt', async () => {
    const network = protocol()
    const { ctx, credential, probe } = fixture(network, tokenA)
    try {
      credential.resolve.mockRejectedValueOnce(new Error('private credential store diagnostic'))
      expect(await probe.test(signal())).toEqual(failure('MINERU_CREDENTIAL_UNAVAILABLE'))
      expect(await probe.status()).toBeUndefined()
      expect(network).not.toHaveBeenCalled()
    } finally { await ctx.fiber.dispose() }
  })

  it.each([
    ['empty layout', '[]', sample],
    ['malformed layout JSON', '[not-json', sample],
    ['unrelated text', JSON.stringify([{ ...block, text: 'A different document' }]), 'A different document'],
    ['unexpected Markdown', JSON.stringify([block]), 'A different document'],
    ['missing anchor', JSON.stringify([{ ...block, bbox: null }]), sample],
    ['zero-width anchor', JSON.stringify([{ ...block, bbox: [84, 70, 84, 93] }]), sample],
    ['wrong page', JSON.stringify([{ ...block, page_idx: 1 }]), sample],
  ])('rejects %s without a PDF.js success fallback', async (_, content, markdown) => {
    const network = protocol(() => resultZip(content, markdown))
    const { ctx, probe } = fixture(network, tokenA)
    try {
      expect(await probe.test(signal())).toEqual(failure('MINERU_INVALID_RESULT'))
      expect(await probe.status()).toEqual(failure('MINERU_INVALID_RESULT'))
      expect(network).toHaveBeenCalledTimes(4)
    } finally { await ctx.fiber.dispose() }
  })

  it('discards verification on observed credential rotation and refuses a result that raced rotation', async () => {
    const entered = Promise.withResolvers<void>()
    const reply = Promise.withResolvers<Response>()
    const network = protocol()
    const { ctx, credential, probe } = fixture(network, tokenA)
    try {
      expect(await probe.test(signal())).toMatchObject({ verified: true })
      credential.set(tokenB)
      expect(await probe.status()).toBeUndefined()
      credential.set(tokenA)
      expect(await probe.status()).toBeUndefined()
      network.mockImplementationOnce(async () => {
        entered.resolve()
        return reply.promise
      })
      const testing = probe.test(signal())
      await entered.promise
      credential.set(tokenB)
      reply.resolve(session())
      expect(await testing).toEqual(failure('MINERU_CREDENTIAL_CHANGED'))
      expect(await probe.status()).toBeUndefined()
      expect(await probe.test(signal())).toMatchObject({ verified: true })
      expect(new Headers(network.mock.calls[8]?.[1]?.headers).get('authorization')).toBe(`Bearer ${tokenB}`)
    } finally { await ctx.fiber.dispose() }
  })

  it('aborts in flight with the caller reason, never overlaps jobs, and permits another test', async () => {
    const { network, started } = waitingRequest()
    const { ctx, probe } = fixture(network, tokenA)
    try {
      const caller = new AbortController()
      const testing = probe.test(caller.signal)
      const active = await started
      expect(await probe.test(signal())).toEqual(failure('MINERU_TEST_BUSY'))
      expect(network).toHaveBeenCalledTimes(1)
      const reason = new Error('test request cancelled')
      const rejected = expect(testing).rejects.toBe(reason)
      caller.abort(reason)
      await rejected
      expect(active.reason).toBe(reason)
      expect(await probe.status()).toBeUndefined()
      network.mockImplementation(protocol())
      expect(await probe.test(signal())).toMatchObject({ verified: true })
    } finally { await ctx.fiber.dispose() }
  })

  it('cancels a running test, clears the previous receipt, and unregisters on literature fiber disposal', async () => {
    const ctx = new Context()
    const root = mkdtempSync(join(tmpdir(), 'mineru-probe-'))
    const { network, started } = waitingRequest()
    const request = protocol()
    ctx.provide('workspaceRegistry', { create: async () => ({ id: 'mineru-probe-workspace' }) })
    ctx.provide('sessionController', { create: async (request: { sessionId: string; agentPreset: string }) => request })
    credentials(ctx, tokenA)
    try {
      await ctx.plugin(workspace, { dataRoot: root }).await()
      await ctx.plugin(agents).await()
      const fiber = ctx.plugin(literature, { fetch: request, autoOrganize: false })
      await fiber.await()
      const service = ctx.werdenLiterature
      expect(await service.testMineru(signal())).toMatchObject({ verified: true })
      expect(await service.mineruTestStatus()).toMatchObject({ verified: true })
      expect(ctx.werdenIngest.getStatus().jobs).toEqual([])
      request.mockImplementation(network)
      const testing = service.testMineru(signal())
      const active = await started
      const rejected = expect(testing).rejects.toMatchObject({ name: 'AbortError' })
      await fiber.dispose()
      await rejected
      expect(active.aborted).toBe(true)
      expect(ctx.get('werdenLiterature')).toBeUndefined()
      expect(await service.mineruTestStatus()).toBeUndefined()
      await expect(service.testMineru(signal())).rejects.toMatchObject({ name: 'AbortError' })
      expect(request).toHaveBeenCalledTimes(5)
    } finally {
      await ctx.fiber.dispose()
      rmSync(root, { recursive: true, force: true })
    }
  })

  it('records a verified receipt from live cloudMineru success and invalidates on rotation or disposal', async () => {
    const network = vi.fn<typeof fetch>()
    const { ctx, credential, probe } = fixture(network, tokenA)
    try {
      expect(await probe.status()).toBeUndefined()
      probe.recordLiveSuccess(mineruCredentialFingerprint(tokenA), { extractor: 'mineru-precise', blockCount: 14 })
      const receipt = await probe.status()
      expect(receipt).toEqual({
        verified: true,
        degraded: false,
        reason: null,
        checkedAt: expect.any(Number),
        extractor: 'mineru-precise',
        blockCount: 14,
      })
      expect(network).not.toHaveBeenCalled()
      credential.set(tokenB)
      expect(await probe.status()).toBeUndefined()
      await ctx.fiber.dispose()
      probe.recordLiveSuccess(mineruCredentialFingerprint(tokenB), { extractor: 'mineru-precise', blockCount: 5 })
      expect(await probe.status()).toBeUndefined()
    } finally { await ctx.fiber.dispose() }
  })
})
