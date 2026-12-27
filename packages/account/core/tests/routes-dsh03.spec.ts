import { listenFetchSafeServer } from '../../../../scripts/test-support/fetch-safe-ports.ts'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { Context, Service } from '@deepseek-ai/cordis'
import { expect, it } from 'vitest'
import { registerAccountRoutes } from '../src/routes.ts'

interface PeerLike {
  readonly principal: { readonly kind: string }
  readonly signal: AbortSignal
}

declare module '@deepseek-ai/cordis' {
  interface Context {
    'connection.authentication': TestConnectionAuthentication
  }
}

class TestConnectionAuthentication extends Service {
  calls = 0
  constructor(ctx: Context) {
    super(ctx, 'connection.authentication')
  }
  authenticate(request: IncomingMessage) {
    this.calls += 1
    return request.headers.cookie === 'owner'
      ? { peer: { principal: { kind: 'owner' }, signal: new AbortController().signal } }
      : { rejection: 401 }
  }
}

class TestConnection extends Service {
  readonly authentication: TestConnectionAuthentication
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
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/werden/api/account/`
  ctx.provide('webServer', { register: (route: { path: string; auth?: string; handler: typeof handler }) => {
    routePath = route.path
    routeAuth = route.auth
    handler = route.handler
    return () => { handler = undefined }
  } } as never)
  let authentication!: TestConnectionAuthentication
  const authFiber = ctx.plugin({ name: 'test-account-auth', apply(scope: Context) {
    authentication = new TestConnectionAuthentication(scope)
  } })
  await authFiber.await()
  const connectionFiber = ctx.plugin({ name: 'test-account-connection', inject: ['connection.authentication'], apply(scope: Context) {
    new TestConnection(scope)
  } })
  await connectionFiber.await()
  const unregister = registerAccountRoutes(ctx, {} as never)
  const ownerPeer: PeerLike = { principal: { kind: 'owner' }, signal: new AbortController().signal }
  const guestPeer: PeerLike = { principal: { kind: 'guest' }, signal: new AbortController().signal }
  activePeer = ownerPeer
  const request = (path: string) => fetch(base + path)
  const close = async () => {
    unregister()
    await ctx.fiber.dispose()
    server.closeAllConnections()
    await new Promise<void>(resolve => server.close(() => resolve()))
  }
  return { request, ownerPeer, guestPeer, setPeer: (peer: PeerLike | undefined) => { activePeer = peer }, auth: authentication, route: () => ({ path: routePath, auth: routeAuth }), close }
}

it('uses the WebServer-admitted owner peer for account routes under DSH 0.3 nested connection.authentication', async () => {
  const f = await fixture()
  try {
    f.setPeer(f.ownerPeer)
    const response = await f.request('missing')
    expect(response.status).toBe(404)
    expect(await response.json()).toEqual({ code: 'NOT_FOUND', message: '未知账号路由: missing' })
    expect(f.auth.calls).toBe(0)
    expect(f.route()).toEqual({ path: '/werden/api/account', auth: 'required' })
  } finally {
    await f.close()
  }
})

it('rejects a non-owner WebServer peer for account routes without re-running authentication', async () => {
  const f = await fixture()
  try {
    f.setPeer(f.guestPeer)
    const response = await f.request('state')
    expect(response.status).toBe(403)
    expect(await response.json()).toEqual({ code: 'FORBIDDEN', message: '需要宿主所有者会话' })
    expect(f.auth.calls).toBe(0)
  } finally {
    await f.close()
  }
})
