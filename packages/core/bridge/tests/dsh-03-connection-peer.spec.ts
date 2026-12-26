import { listenFetchSafeServer } from '../../../../scripts/test-support/fetch-safe-ports.ts'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { Context, Service } from '@deepseek-ai/cordis'
import { expect, it, vi } from 'vitest'
import * as plugin from '../src/index.ts'

interface PeerLike {
  readonly principal: { readonly kind: string }
  readonly interactions?: string
  readonly signal: AbortSignal
}

declare module '@deepseek-ai/cordis' {
  interface Context {
    'connection.authentication': TestConnectionAuthentication
  }
}

/** Mirrors DSH 0.3's independent nested connection.authentication service. */
class TestConnectionAuthentication extends Service {
  calls = 0
  constructor(ctx: Context) {
    super(ctx, 'connection.authentication')
  }
  authenticate(request: IncomingMessage) {
    this.calls += 1
    return request.headers.cookie === 'owner'
      ? { peer: { principal: { kind: 'owner' }, interactions: 'answer', signal: new AbortController().signal } }
      : { rejection: 401 }
  }
  register() {
    return () => {}
  }
}

/** Mirrors HostConnectionService: admit reads the nested authentication service. */
class TestConnection extends Service {
  readonly authentication: TestConnectionAuthentication
  readonly browserPeer: PeerLike = { principal: { kind: 'owner' }, interactions: 'answer', signal: new AbortController().signal }
  readonly fetch = { register: () => async () => undefined }
  constructor(ctx: Context) {
    super(ctx, 'connection')
    this.authentication = ctx['connection.authentication']
  }
  admit(request: IncomingMessage) {
    return this.authentication.authenticate(request)
  }
}

async function fixture() {
  const ctx = new Context()
  let handler: ((req: IncomingMessage, res: ServerResponse, peer?: PeerLike) => Promise<void> | void) | undefined
  let routePath: string | undefined
  let routeAuth: string | undefined
  let activePeer: PeerLike | undefined
  const server = createServer((req, res) => handler ? void handler(req, res, activePeer) : res.writeHead(404).end())
  await listenFetchSafeServer(server)
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/werden/api/`
  const events: { seq: number; type: string; payload: Record<string, unknown> }[] = []
  const binding = { sessionId: 'mine', presetId: 'werden-supervisor', topicId: 'test-topic', title: 'Topic session', runtime: 'dsh-native', state: 'active' }
  const workspace = {
    evidence: { anchor: (id: string) => ({ anchorId: id, parseId: 'p1', page: 1, precision: 'page', bbox: null }) },
    listBindings: () => [binding],
    getBinding: (id: string) => id === 'mine' ? binding : undefined,
    snapshot: () => ({ nodes: [{ id: 'n1', kind: 'literature' }], edges: [], topics: [] }),
    topicObjectSnapshot: () => ({ topics: [], objects: [], objectEdges: [], ghostObjects: [] }),
    canvasObjectGraph: () => ({ topics: [], objects: [], objectEdges: [], ghostObjects: [], topicCanvases: [] }),
    listOperations: () => [],
    runs: { runningObjectIds: () => [], listActive: () => [] },
    getActiveObjectScope: async (id: string) => id === '99820000-0000-4000-8000-000000000001' ? { kind: 'survey' } : null,
    listCustomPresets: () => [],
    latestEventSeq: () => events.length,
    eventsSince: (n: number) => events.slice(n),
    appendEvent(type: string, payload: Record<string, unknown>) {
      const event = { seq: events.length + 1, type, payload }
      events.push(event)
      ctx.emit('werden-science/event', event)
    },
  }
  const send = vi.fn(async () => ({ opId: 'op-1' }))
  const state = vi.fn(async () => ({ running: false }))
  const ensureSession = vi.fn(async () => binding)
  ctx.provide('webServer', { register: (route: { path: string; auth?: string; handler: typeof handler }) => {
    routePath = route.path
    routeAuth = route.auth
    handler = route.handler
    return () => { handler = undefined }
  } } as never)
  ctx.provide('werdenWorkspace', workspace as never)
  ctx.provide('werdenObjects', { read: async (_id: string, file: string, n: number) => `${file}:${n}` } as never)
  ctx.provide('werdenAgents', { listDomains: () => [], sendToSession: send, ensureSession } as never)
  ctx.provide('sessionController', { state, prompt: send, events: async () => ({ records: [], hasMore: false }) } as never)
  let authentication!: TestConnectionAuthentication
  const authFiber = ctx.plugin({ name: 'test-connection-authentication', apply(scope: Context) {
    authentication = new TestConnectionAuthentication(scope)
  } })
  await authFiber.await()
  const connectionFiber = ctx.plugin({ name: 'test-connection', inject: ['connection.authentication'], apply(scope: Context) {
    new TestConnection(scope)
  } })
  await connectionFiber.await()
  const fiber = ctx.plugin(plugin)
  await fiber.await()
  const ownerPeer: PeerLike = { principal: { kind: 'owner' }, interactions: 'answer', signal: new AbortController().signal }
  const guestPeer: PeerLike = { principal: { kind: 'guest' }, interactions: 'answer', signal: new AbortController().signal }
  activePeer = ownerPeer
  const request = (path: string) => fetch(base + path, { headers: { cookie: 'owner' } })
  const close = async () => {
    await ctx.fiber.dispose()
    server.closeAllConnections()
    await new Promise<void>(resolve => server.close(() => resolve()))
  }
  return { request, ownerPeer, guestPeer, setPeer: (peer: PeerLike | undefined) => { activePeer = peer }, auth: authentication, route: () => ({ path: routePath, auth: routeAuth }), close }
}

it('uses the WebServer-admitted owner peer under DSH 0.3 nested connection.authentication without re-admitting', async () => {
  const f = await fixture()
  try {
    f.setPeer(f.ownerPeer)
    const response = await f.request('pdf-worker')
    expect(response.status).toBe(200)
    expect(Number(response.headers.get('content-length'))).toBeGreaterThan(100_000)
    expect(f.auth.calls).toBe(0)
    expect(f.route()).toEqual({ path: '/werden/api', auth: 'required' })
  } finally {
    await f.close()
  }
})

it('rejects a non-owner WebServer peer before touching bridge state or re-running authentication', async () => {
  const f = await fixture()
  try {
    f.setPeer(f.guestPeer)
    const response = await f.request('pdf-worker')
    expect(response.status).toBe(403)
    expect(await response.json()).toEqual({ code: 'FORBIDDEN', message: '需要宿主所有者会话' })
    expect(f.auth.calls).toBe(0)
  } finally {
    await f.close()
  }
})
