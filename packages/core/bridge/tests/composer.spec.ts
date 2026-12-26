import { listenFetchSafeServer } from '../../../../scripts/test-support/fetch-safe-ports.ts'
import { Context } from '@deepseek-ai/cordis'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { describe, expect, it, vi } from 'vitest'
import * as bridge from '../src/index.ts'
import { composerCurrentModel, composerMcp, composerModels, composerPromptContent, composerSelectModel, composerUpload } from '../src/composer.ts'

const signal = new AbortController().signal
const chosen = { provider: 'account', model: 'm', reasoningEffort: 'high' }

it('admits only owner uploads to active managed sessions, passes their receipts to prompt, and unmounts the HTTP route', async () => {
  const ctx = new Context()
  let handler: ((req: IncomingMessage, res: ServerResponse) => Promise<void>) | undefined
  const server = createServer((req, res) => handler ? void handler(req, res) : res.writeHead(404).end())
  const uploadStream = vi.fn(async ({ sessionId, data }: { sessionId: string; data: AsyncIterable<Uint8Array> }) => {
    expect(sessionId).toBe('mine')
    let size = 0
    for await (const chunk of data) size += chunk.byteLength
    return { receiptId: 'staged', file: { bytes: size } }
  })
  const prompt = vi.fn(async () => ({ accepted: true }))
  const modelCatalog = vi.fn(async () => ({ groups: [] }))
  for (const [key, service] of Object.entries({
    webServer: { register: (route: { handler: typeof handler }) => { handler = route.handler; return () => { handler = undefined } } },
    connection: { fetch: { register: () => () => {} }, admit: (req: IncomingMessage) => req.headers.cookie === 'owner'
      ? { peer: { principal: { kind: 'owner' }, signal } } : { rejection: 401 } },
    werdenWorkspace: { getBinding: (id: string) => id === 'mine' ? { sessionId: id } : undefined },
    werdenObjects: {}, werdenAgents: {}, sessionController: { prompt, modelCatalog }, fileUploads: { uploadStream },
  })) ctx.provide(key as never, service as never)
  const fiber = ctx.plugin(bridge)
  try {
    await fiber.await()
    await listenFetchSafeServer(server)
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/werden/api/`
    expect((await fetch(base + 'models')).status).toBe(401)
    expect(modelCatalog).not.toHaveBeenCalled()
    const post = (route: string, body: string, type: string) => fetch(base + route, { method: 'POST', body,
      headers: { cookie: 'owner', 'content-type': type } })
    expect((await post('sessions/ordinary/upload', 'x', 'application/pdf')).status).toBe(404)
    expect(uploadStream).not.toHaveBeenCalled()
    const receipt = await (await post('sessions/mine/upload?name=paper.pdf', 'x'.repeat(300_000), 'application/pdf')).json()
    expect(receipt).toEqual({ receiptId: 'staged', file: { bytes: 300_000 } })
    expect((await post('sessions/mine/prompt', JSON.stringify({ receiptIds: [receipt.receiptId] }), 'application/json')).status).toBe(200)
    expect(prompt).toHaveBeenCalledWith(expect.objectContaining({ sessionId: 'mine', content: [{ type: 'file', receiptId: 'staged' }] }), expect.any(AbortSignal))
    await fiber.dispose()
    expect(handler).toBeUndefined()
    expect((await fetch(base + 'models', { headers: { cookie: 'owner' } })).status).toBe(404)
  } finally {
    await ctx.fiber.dispose()
    server.closeAllConnections()
    if (server.listening) await new Promise<void>(resolve => server.close(() => resolve()))
  }
})

describe('composer Host contracts', () => {
  it('reads the catalog from ctx.modelController.catalog when sessionController has no modelCatalog', async () => {
    const ctx = new Context()
    const catalog = { default: chosen, groups: [], failures: [] }
    const catalogFn = vi.fn(async () => catalog)
    try {
      ctx.provide('sessionController' as never, {} as never)
      ctx.provide('modelController' as never, { catalog: catalogFn } as never)
      expect(await composerModels({}, ctx)).toBe(catalog)
      expect(catalogFn).toHaveBeenCalledTimes(1)
    } finally {
      await ctx.fiber.dispose()
    }
  })

  it('returns the unmodified model catalog including provider failures, and selects only on the addressed Session', async () => {
    const catalog = { default: chosen, groups: [], failures: [{ id: 'offline', name: 'Offline', message: 'unreachable' }] }
    const host = { modelCatalog: vi.fn(async () => catalog), selectModel: vi.fn(async () => ({ selected: chosen })) }
    expect(await composerModels(host)).toBe(catalog)
    expect(await composerSelectModel(host, 'managed', { ...chosen, sessionId: 'ordinary' })).toEqual({ selected: chosen })
    expect(host.selectModel).toHaveBeenCalledWith({ ...chosen, sessionId: 'managed' })
    await expect(composerSelectModel(host, 'managed', { provider: 'account', model: ' ' })).rejects.toMatchObject({ status: 400 })
    expect(host.selectModel).toHaveBeenCalledTimes(1)
    await expect(composerModels({})).rejects.toMatchObject({ status: 503 })
  })
  it('reads only the sequenced next selection, not a cached hint, last model, or catalog default', async () => {
    for (const next of [chosen, null]) {
      const projections = vi.fn(async () => ({ kind: 'sequenced', values: { modelSelection: { next, lastUsed: chosen } } }))
      expect(await composerCurrentModel({ projections }, 'mine', signal)).toEqual({ selected: next })
      expect(projections).toHaveBeenCalledWith({ sessionId: 'mine' }, signal)
    }
    await expect(composerCurrentModel({ projections: async () => ({ kind: 'migration-required', values: { modelSelection: { next: chosen } } }) }, 'mine', signal)).rejects.toMatchObject({ status: 503 })
  })
  it('reports only public MCP status without probing and distinguishes absence from an empty fleet', () => {
    const manager = { list: () => [
      { name: 'lit', configured: false, status: { state: 'connected', toolCount: 0, connectedAt: 3 } },
      { name: 'data', configured: true, status: { state: 'waiting-credentials', lastError: 'private diagnostic' } },
    ], probe: vi.fn() }
    expect(composerMcp(manager)).toEqual({ servers: [
      { name: 'lit', configured: false, state: 'connected', toolCount: 0 },
      { name: 'data', configured: true, state: 'waiting-credentials' },
    ] })
    expect(manager.probe).not.toHaveBeenCalled()
    expect(composerMcp({ list: () => [] })).toEqual({ servers: [] })
    expect(() => composerMcp(undefined)).toThrow(expect.objectContaining({ status: 503 }))
  })
  it('streams files and images without copying bytes; never falls back from an unsupported image route to file', async () => {
    const bytes = (async function* () { yield new Uint8Array([1, 2, 3]) })()
    const uploads = { uploadStream: vi.fn(async () => ({ receiptId: 'f', file: { bytes: 3 } })),
      uploadImageStream: vi.fn(async () => ({ receiptId: 'i', image: { bytes: 3 } })) }
    expect(await composerUpload(uploads, 'mine', bytes, '调研.pdf', 'application/pdf', signal)).toEqual({ receiptId: 'f', file: { bytes: 3 } })
    expect(uploads.uploadStream).toHaveBeenCalledWith({ sessionId: 'mine', name: '调研.pdf', data: bytes, signal })
    expect(await composerUpload(uploads, 'mine', bytes, null, 'Image/PNG; charset=x', signal)).toMatchObject({ receiptId: 'i' })
    expect(uploads.uploadImageStream).toHaveBeenCalledWith({ sessionId: 'mine', mediaType: 'image/png', data: bytes, signal })
    await expect(composerUpload({ uploadStream: uploads.uploadStream }, 'mine', bytes, 'x.png', 'image/png', signal)).rejects.toMatchObject({ status: 503 })
    await expect(composerUpload(uploads, 'mine', bytes, '../evil', undefined, signal)).rejects.toMatchObject({ status: 400 })
    await expect(composerUpload(uploads, 'mine', bytes, null, undefined, AbortSignal.abort())).rejects.toMatchObject({ name: 'AbortError' })
    expect(uploads.uploadStream).toHaveBeenCalledTimes(1)
  })
  it('admits text, attachment-only, and mixed prompts without sending forged attachment objects to the Host', () => {
    expect(composerPromptContent({ text: ' note ' })).toEqual([{ type: 'text', text: ' note ' }])
    expect(composerPromptContent({ receiptIds: ['r'] })).toEqual([{ type: 'file', receiptId: 'r' }])
    expect(composerPromptContent({ text: 'see', receiptIds: ['i', 'f'] })).toEqual([
      { type: 'text', text: 'see' }, { type: 'file', receiptId: 'i' }, { type: 'file', receiptId: 'f' },
    ])
    for (const data of [{}, { text: ' ' }, { text: 2 }, { receiptIds: 'r' }, { receiptIds: [{}] }, { receiptIds: ['r', 'r'] }, { content: [{ type: 'image', data: 'bad' }] }]) {
      expect(() => composerPromptContent(data)).toThrow(expect.objectContaining({ code: 'INVALID_ARGS' }))
    }
  })
})
