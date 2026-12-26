import { listenFetchSafeServer } from '../../../../scripts/test-support/fetch-safe-ports.ts'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { mkdtemp, rm } from 'node:fs/promises'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import * as workspace from '@werden-science/dsh-workspace'
import { expect, it, vi } from 'vitest'
import * as bridge from '../src/index.ts'

async function fixture() {
  const root = await mkdtemp(join(tmpdir(), 'werden-bridge-external-'))
  const ctx = new Context()
  await ctx.plugin(workspace, { dataRoot: root }).await()
  const ws = ctx.werdenWorkspace
  ws.upsertTopic({ id: 'study', slug: 'study', title: 'Study', phase: 'ideating', updatedAt: 0 })
  const spec = ws.agents.save({ ...ws.agents.get('werden-literature')!, id: 'codex-research', kind: 'custom', runtime: 'codex' }, 0)
  const ensureSession = vi.fn(async () => ws.bindSession({ sessionId: 'external', topicId: 'study', title: 'External', presetId: spec.id, state: 'active' }))
  const pinned = vi.fn((binding: workspace.SessionBinding) => ws.agents.get(binding.presetId, binding.agentRevision)!)
  let fence: workspace.ExternalChatTurnFence | undefined
  const prompt = vi.fn(async (binding: workspace.SessionBinding, _spec: unknown, text: string, signal: AbortSignal) => {
    signal.throwIfAborted()
    fence = ws.externalChat.begin(binding.sessionId, text)
    return { accepted: true }
  })
  const cancel = vi.fn((id: string) => {
    if (fence?.sessionId === id) ws.externalChat.finish(fence, { status: 'cancelled' })
    return { accepted: true }
  })
  const forbidden = vi.fn(() => { throw new Error('External session leaked into the native host') })
  const sessionController = Object.fromEntries(['state', 'events', 'projections', 'prompt', 'cancel', 'selectModel', 'fork', 'updateQueue', 'list'].map(name => [name, forbidden]))
  const credential = 'dsh_session=fixture-owner'
  const peer = new AbortController()
  let handler: ((req: IncomingMessage, res: ServerResponse) => Promise<void>) | undefined
  for (const [key, value] of Object.entries({
    webServer: { register: (route: { handler: typeof handler }) => { handler = route.handler; return () => { handler = undefined } } },
    connection: {
      fetch: { register: () => async () => {} },
      admit: (req: IncomingMessage) => req.headers.cookie === credential
        ? { peer: { principal: { kind: 'owner' }, signal: peer.signal } }
        : { rejection: 401 },
    },
    sessionController,
    fileUploads: { uploadStream: forbidden, uploadImageStream: forbidden },
    werdenAgents: { listDomains: () => [], ensureSession, pinned, externalChat: { prompt, cancel } },
  })) ctx.provide(key as never, value as never)
  const fiber = ctx.plugin(bridge)
  await fiber.await()
  const server = createServer((req, res) => handler ? void handler(req, res) : res.writeHead(404).end())
  await listenFetchSafeServer(server)
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/werden/api/`
  const http = (method: string, path: string, data?: unknown, headers: Record<string, string> = {}) => fetch(base + path, {
    method, signal: AbortSignal.timeout(4_000), headers: { cookie: credential, 'content-type': 'application/json', ...headers },
    ...(data === undefined ? {} : { body: JSON.stringify(data) }),
  })
  const ok = async (method: string, path: string, data?: unknown) => {
    const res = await http(method, path, data)
    const payload = await res.json()
    expect(res.status, JSON.stringify(payload)).toBe(200)
    return payload
  }
  return {
    http, ok, ws, fiber, forbidden, ensureSession, pinned, prompt, cancel,
    append: (delta: string) => ws.externalChat.appendAssistant(fence!, delta),
    assignProvider: () => ws.externalChat.assignProviderSession(fence!, 'private_provider_id'),
    close: async () => {
      try { await ctx.fiber.dispose() } finally {
        server.closeAllConnections()
        await new Promise<void>(resolve => server.close(() => resolve()))
        await rm(root, { recursive: true, force: true })
      }
    },
  }
}

const route = 'sessions/external'

it('rejects native-only operations and preserves archived external history', async () => {
  const f = await fixture()
  try {
    const binding = await open(f)
    const unsupported = [
      ['GET', 'model'], ['POST', 'model', {}], ['POST', 'upload'], ['POST', 'branch', {}],
      ['PATCH', 'queue/item', { text: 'edit' }], ['DELETE', 'queue/item'], ['POST', 'queue/item/steer', {}],
      ['POST', 'prompt', { text: 'queue', mode: 'queue' }], ['POST', 'prompt', { text: 'file', receiptIds: ['receipt'] }],
      ['POST', 'prompt', { text: 'foreign content', content: [] }],
    ] as const
    for (const [method, action, data] of unsupported) {
      const response = await f.http(method, `${route}/${action}`, data)
      expect(response.status, `${method} ${action}`).toBe(422)
      expect(await response.json()).toMatchObject({ code: 'EXTERNAL_CHAT_UNSUPPORTED' })
    }
    expect(f.prompt).not.toHaveBeenCalled()
    await f.ok('POST', `${route}/prompt`, { text: 'Keep this' })
    expect(f.append('Partial answer')).toBe(true)
    const next = frames(await f.http('GET', `${route}/stream`))
    expect(await next()).toMatchObject({ event: 'snapshot', data: { running: true } })
    expect((await f.http('DELETE', route, { expectedRevision: 0 })).status).toBe(409)
    expect(f.cancel).not.toHaveBeenCalled()
    await f.ok('DELETE', route, { expectedRevision: binding.revision })
    expect(f.cancel).toHaveBeenCalledExactlyOnceWith('external')
    expect(await next()).toMatchObject({ event: 'update', data: { binding: { state: 'archived' }, running: false } })
    expect((await f.http('GET', route)).status).toBe(404)
    expect((await f.http('GET', `${route}/stream`)).status).toBe(404)
    expect((await f.http('POST', `${route}/prompt?includeArchived=true`, { text: 'Too late' })).status).toBe(404)
    expect((await f.http('POST', `${route}/abort?includeArchived=true`, {})).status).toBe(404)
    const archived = await f.ok('GET', `${route}?includeArchived=true`)
    expect(archived).toMatchObject({ binding: { state: 'archived' }, running: false, messages: [
      { text: 'Keep this' }, { text: 'Partial answer', outcome: 'stopped' },
    ] })
    expect(await frames(await f.http('GET', `${route}/stream?includeArchived=true`))()).toMatchObject({ event: 'snapshot', data: archived })
    expect(f.prompt).toHaveBeenCalledTimes(1)
    expect(f.cancel).toHaveBeenCalledTimes(1)
    expect(f.forbidden).not.toHaveBeenCalled()
  } finally { await f.close() }
})
const open = (f: Awaited<ReturnType<typeof fixture>>) => f.ok('POST', 'sessions', { presetId: 'codex-research', topicId: 'study' })

it('opens, prompts and reads durable text through authenticated HTTP without native session APIs', async () => {
  const f = await fixture()
  try {
    expect((await f.http('POST', 'sessions', {}, { cookie: '' })).status).toBe(401)
    expect(f.ensureSession).not.toHaveBeenCalled()
    const binding = await open(f)
    expect(binding).toMatchObject({ sessionId: 'external', runtime: 'codex' })
    expect((await f.http('GET', route, undefined, { cookie: 'dsh_session=wrong' })).status).toBe(401)
    expect((await f.http('POST', `${route}/prompt`, { text: 'denied' }, { cookie: '' })).status).toBe(401)
    expect(f.prompt).not.toHaveBeenCalled()
    expect(await f.ok('GET', route)).toMatchObject({ binding, running: false, messages: [] })
    expect(await f.ok('POST', `${route}/prompt`, { text: 'Question', mode: 'steer', receiptIds: [] })).toEqual({ accepted: true })
    expect(f.prompt).toHaveBeenCalledWith(binding, expect.objectContaining({ revision: binding.agentRevision }), 'Question', expect.any(AbortSignal))
    expect(f.assignProvider()).toBe(true)
    expect(f.append('Answer')).toBe(true)
    const snapshot = await f.ok('GET', route)
    expect(snapshot).toMatchObject({ running: true, messages: [
      { role: 'user', text: 'Question' }, { role: 'assistant', text: 'Answer', parts: [{ type: 'text', text: 'Answer' }] },
    ], beforeSeq: null, hasMore: false })
    expect(snapshot).not.toHaveProperty('runningInputModes')
    expect(snapshot).not.toHaveProperty('capabilities')
    expect(JSON.stringify(snapshot)).not.toContain('private_provider_id')
    expect(f.forbidden).not.toHaveBeenCalled()
  } finally { await f.close() }
})

function frames(response: Response) {
  const reader = response.body!.pipeThrough(new TextDecoderStream()).getReader()
  let buffer = ''
  return async () => {
    while (!buffer.includes('\n\n')) {
      const next = await reader.read()
      if (next.done) return null
      buffer += next.value
    }
    const end = buffer.indexOf('\n\n')
    const raw = buffer.slice(0, end)
    buffer = buffer.slice(end + 2)
    const id = /^id: (\d+)$/m.exec(raw)?.[1]
    return { cursor: Number(id), event: /^event: (.+)$/m.exec(raw)?.[1], data: JSON.parse(/^data: (.+)$/m.exec(raw)![1]!) }
  }
}

it('refreshes the durable transcript through the existing SSE stream and restores it on reconnect', async () => {
  const f = await fixture()
  try {
    await open(f)
    expect((await f.http('GET', `${route}/stream`, undefined, { cookie: '' })).status).toBe(401)
    const response = await f.http('GET', `${route}/stream`)
    expect(response.headers.get('content-type')).toContain('text/event-stream')
    const next = frames(response)
    const snapshot = await next()
    expect(snapshot).toMatchObject({ event: 'snapshot', data: { running: false, messages: [] } })
    await f.ok('POST', `${route}/prompt`, { text: 'Live' })
    expect(await next()).toMatchObject({ event: 'update', data: { running: true, messages: [{ text: 'Live' }] } })
    // A foreign invalidation must never become a transcript update on this stream.
    f.ws.appendEvent('external-chat-updated', { sessionId: 'foreign' })
    expect(f.append('Partial')).toBe(true)
    const partial = await next()
    expect(partial).toMatchObject({ event: 'update', data: { running: true, messages: [{ text: 'Live' }, { text: 'Partial' }] } })
    expect(partial!.cursor).toBeGreaterThan(snapshot!.cursor)
    expect(await f.ok('POST', `${route}/abort`, {})).toEqual({ accepted: true })
    expect(f.cancel).toHaveBeenCalledExactlyOnceWith('external')
    const stopped = await next()
    expect(stopped).toMatchObject({ event: 'update', data: { running: false, messages: [{ text: 'Live' }, { text: 'Partial', outcome: 'stopped' }] } })
    const resumed = frames(await f.http('GET', `${route}/stream`, undefined, { 'last-event-id': String(partial!.cursor) }))
    expect(await resumed()).toMatchObject({ event: 'snapshot', cursor: stopped!.cursor, data: stopped!.data })
    expect(f.forbidden).not.toHaveBeenCalled()
    await f.fiber.dispose()
    expect(await next()).toBeNull()
    expect(await resumed()).toBeNull()
    expect((await f.http('GET', route)).status).toBe(404)
  } finally { await f.close() }
})
