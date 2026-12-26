import { listenFetchSafeServer } from '../../../../scripts/test-support/fetch-safe-ports.ts'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { Context, Service } from '@deepseek-ai/cordis'
import { expect, it } from 'vitest'
import { registerForumRoutes } from '../src/routes.ts'
import { ForumService, type ForumCredentialKey, type ForumCredentialStore, type ForumFetch } from '../src/service.ts'

const KC = 'kc-valid-token-0123456789abcdef'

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

function makeStore(): { store: ForumCredentialStore; map: Map<ForumCredentialKey, string> } {
  const map = new Map<ForumCredentialKey, string>([['keycloakAccessToken', KC]])
  const store: ForumCredentialStore = {
    async get(key) { return map.get(key) ?? null },
    async set(key, value) { map.set(key, value) },
    async unset(key) { map.delete(key) },
  }
  return { store, map }
}

function makeMockFetch(): ForumFetch {
  let createdTitle = 'ok'
  return async (input, init) => {
  const url = new URL(input)
  const method = init?.method ?? 'GET'
  const header = new Headers(init?.headers).get('authorization') ?? ''
  const json = (status: number, body: unknown, headers: Record<string, string> = {}): Response =>
    new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } })
  const body = typeof init?.body === 'string' && init.body !== '' ? (JSON.parse(init.body) as Record<string, any>) : null // eslint-disable-line @typescript-eslint/no-explicit-any

  if (url.pathname === '/api/werden/forum/session' && method === 'POST') {
    if (header !== `Bearer ${KC}`) return json(401, { code: 'FORUM_AUTH_INVALID_TOKEN', reason: 'invalid_signature' })
    return json(200, {
      token: 'flarum-token-0000001', tokenType: 'Token', expiresIn: 3600, userId: 7, account: 'created',
      user: { id: 7, username: 'w219_p1_new', displayName: 'w219_p1_new', avatarUrl: null, groups: [] },
    })
  }
  if (url.pathname === '/api/werden/forum/logout' && method === 'POST') return json(200, { ok: true, revoked: 1 })
  if (header !== 'Token flarum-token-0000001') return json(401, { errors: [{ status: '401', code: 'not_authenticated' }] })

  if (url.pathname === '/api/werden/forum/me' && method === 'GET') {
    return json(200, { user: { id: 7, username: 'w219_p1_new', displayName: 'w219_p1_new', avatarUrl: null, groups: [] }, expiresIn: 3600 })
  }
  if (url.pathname === '/api/discussions' && method === 'GET') return json(200, { data: [], included: [], links: {}, meta: { total: 0 } })
  if (url.pathname === '/api/discussions' && method === 'POST') {
    const title = String((body?.data?.attributes as { title?: string } | undefined)?.title ?? '')
    createdTitle = title
    const resource = {
      type: 'discussions', id: '1',
      attributes: { title, slug: 'd-1', commentCount: 1, participantCount: 1, createdAt: '2026-12-25T05:00:00Z', lastPostedAt: '2026-12-25T05:00:00Z', lastPostNumber: 1, canReply: true, canRename: true, canDelete: false, canHide: true, contentHtml: '<p>ok</p>' },
      relationships: { tags: { data: [] } },
    }
    return json(201, { data: resource })
  }
  if (url.pathname === '/api/discussions/1' && method === 'GET') {
    return json(200, { data: { type: 'discussions', id: '1', attributes: { title: createdTitle, slug: 'd-1', commentCount: 1, canReply: true, canDelete: false }, relationships: { tags: { data: [] } } } })
  }
  if (url.pathname === '/api/posts' && method === 'GET') return json(200, { data: [], included: [], links: {} })
  if (url.pathname === '/api/posts' && method === 'POST') {
    return json(201, { data: { type: 'posts', id: '100', attributes: { number: 2, contentType: 'comment', contentHtml: '<p>reply</p>', canEdit: true, canDelete: false, canHide: true } } })
  }
  return json(404, { errors: [{ status: '404', code: 'not_found' }] })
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
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/werden/api/forum`
  ctx.provide('webServer', { register: (route: { path: string; auth?: string; handler: typeof handler }) => {
    routePath = route.path
    routeAuth = route.auth
    handler = route.handler
    return () => { handler = undefined }
  } } as never)
  let authentication!: TestConnectionAuthentication
  const authFiber = ctx.plugin({ name: 'test-forum-auth', apply(scope: Context) {
    authentication = new TestConnectionAuthentication(scope)
  } })
  await authFiber.await()
  const connectionFiber = ctx.plugin({ name: 'test-forum-connection', inject: ['connection.authentication'], apply(scope: Context) {
    new TestConnection(scope)
  } })
  await connectionFiber.await()
  const { store } = makeStore()
  const service = new ForumService({ flarumBaseUrl: 'https://forum.test', credentials: store, fetchImpl: makeMockFetch(), now: () => 1_000_000, defaultWriteCooldownMs: 10_000 })
  const unregister = registerForumRoutes(ctx, service)
  const ownerPeer: PeerLike = { principal: { kind: 'owner' }, signal: new AbortController().signal }
  const guestPeer: PeerLike = { principal: { kind: 'guest' }, signal: new AbortController().signal }
  activePeer = ownerPeer
  const request = (path: string, init?: RequestInit) => fetch(base + path, init)
  const post = (path: string, body: unknown, contentType = 'application/json') => request(path, {
    method: 'POST', headers: { 'content-type': contentType }, body: typeof body === 'string' ? body : JSON.stringify(body),
  })
  const close = async () => {
    unregister()
    await ctx.fiber.dispose()
    server.closeAllConnections()
    await new Promise<void>(resolve => server.close(() => resolve()))
  }
  return {
    request, post, ownerPeer, guestPeer, setPeer: (peer: PeerLike | undefined) => { activePeer = peer }, auth: authentication,
    route: () => ({ path: routePath, auth: routeAuth }), close,
  }
}

it('uses the WebServer-admitted owner peer for forum routes under DSH 0.3 nested connection.authentication', async () => {
  const f = await fixture()
  try {
    expect(f.route()).toEqual({ path: '/werden/api/forum', auth: 'required' })
    const bootstrap = await f.request('/bootstrap')
    expect(bootstrap.status).toBe(200)
    expect(await bootstrap.json()).toEqual({ enabled: true, apiBase: '/werden/api/forum', authenticated: false, user: null })

    const session = await f.post('/session', {})
    expect(session.status).toBe(200)
    const sessionText = await session.text()
    expect(JSON.parse(sessionText)).toMatchObject({ authenticated: true, user: { id: 7, username: 'w219_p1_new' } })
    expect(sessionText.includes('flarum-token')).toBe(false)
    expect(sessionText.includes(KC)).toBe(false)

    const me = await f.request('/me')
    expect(me.status).toBe(200)
    expect(await me.json()).toEqual({ user: { id: 7, username: 'w219_p1_new', displayName: 'w219_p1_new', avatarUrl: null } })

    const list = await f.request('/discussions?limit=5')
    expect(list.status).toBe(200)
    expect(await list.json()).toMatchObject({ items: [], page: { offset: 0, limit: 5, next: null, total: 0 } })
    expect(f.auth.calls).toBe(0)
  } finally {
    await f.close()
  }
})

it('rejects non-owner and unauthenticated callers before touching the forum service', async () => {
  const f = await fixture()
  try {
    f.setPeer(f.guestPeer)
    const guest = await f.request('/bootstrap')
    expect(guest.status).toBe(403)
    expect(await guest.json()).toEqual({ code: 'FORBIDDEN', message: 'Owner session required.' })
    expect(f.auth.calls).toBe(0)

    // No admitted Peer: falls back to connection.admit (cookie 'owner' only).
    f.setPeer(undefined)
    const rejected = await f.request('/bootstrap')
    expect(rejected.status).toBe(401)
    expect(f.auth.calls).toBe(1)

    // Fallback admission path for callers outside WebServer: cookie 'owner' admits.
    const admitted = await f.request('/bootstrap', { headers: { cookie: 'owner' } })
    expect(admitted.status).toBe(200)
    expect(f.auth.calls).toBe(2)
  } finally {
    await f.close()
  }
})

it('validates bodies, enforces the write cooldown as 429 + Retry-After, and maps unknown routes', async () => {
  const f = await fixture()
  try {
    await f.post('/session', {})

    const badTitle = await f.post('/discussions', { title: 'x', content: 'body' })
    expect(badTitle.status).toBe(400)
    expect(await badTitle.json()).toMatchObject({ code: 'FORUM_INVALID_TITLE' })

    const wrongType = await f.post('/discussions', { title: 'Good title', content: 'body' }, 'text/plain')
    expect(wrongType.status).toBe(415)
    expect(await wrongType.json()).toMatchObject({ code: 'FORUM_JSON_REQUIRED' })

    const oversized = await f.post('/discussions', { title: 'Good title', content: 'x'.repeat(70 * 1024) })
    expect(oversized.status).toBe(413)
    expect(await oversized.json()).toMatchObject({ code: 'FORUM_PAYLOAD_TOO_LARGE' })

    const created = await f.post('/discussions', { title: 'Hello P1', content: 'first post', tagIds: [1] })
    expect(created.status).toBe(201)
    expect(await created.json()).toMatchObject({ discussion: { id: 1, title: 'Hello P1' } })

    const tooSoon = await f.post('/discussions/1/posts', { content: 'reply' })
    expect(tooSoon.status).toBe(429)
    expect(tooSoon.headers.get('retry-after')).toBe('10')
    expect(await tooSoon.json()).toMatchObject({ code: 'FORUM_RATE_LIMITED', retryAfterSeconds: 10 })

    const unknown = await f.request('/nope')
    expect(unknown.status).toBe(404)
    expect(await unknown.json()).toEqual({ code: 'FORUM_ROUTE_NOT_FOUND' })

    const badId = await f.request('/discussions/abc')
    expect(badId.status).toBe(400)
    expect(await badId.json()).toMatchObject({ code: 'FORUM_INVALID_ID' })
  } finally {
    await f.close()
  }
})
