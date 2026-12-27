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
  let lastReadPostNumber: number | null = null
  let subscription: 'follow' | 'ignore' | null = null
  const tags = [
    { type: 'tags', id: '1', attributes: { name: '官方公告', slug: 'announcements', color: '#1e3657', icon: 'fas fa-bullhorn', isPrimary: true, isHidden: false, discussionCount: 1, description: null, position: 1, canStartDiscussion: false, canAddToDiscussion: false } },
    { type: 'tags', id: '2', attributes: { name: '已解决', slug: 'solved', color: 'not-a-color', icon: null, isPrimary: false, isHidden: false, discussionCount: 0, description: '已解决', position: 7, canStartDiscussion: true, canAddToDiscussion: true } },
    { type: 'tags', id: '3', attributes: { name: '未标明权限', slug: 'legacy', isPrimary: false, isHidden: false, discussionCount: 0, description: null, position: 9 } },
  ]
  const metaAttributes = {
    welcomeTitle: '欢迎来到 Werden Science 社区',
    welcomeMessage: '共建科研人真正需要的智能体。<span class="ws-guest-only">登录科研账号即可参与。</span>',
    minPrimaryTags: 1, maxPrimaryTags: 1, minSecondaryTags: 0, maxSecondaryTags: 3, searchMinLength: 3,
    displayNameDriver: 'nickname', allowUsernameMentionFormat: true, canSearchUsers: false, canStartDiscussion: false,
    logoUrl: 'https://community.werdenai.com/assets/theme-logo-image-76c926cc.webp',
    logoDarkModeUrl: 'https://community.werdenai.com/assets/theme-logo-dark-mode-image-93d85f1b.webp',
  }
  return async (input, init) => {
  const url = new URL(input)
  const method = init?.method ?? 'GET'
  const header = new Headers(init?.headers).get('authorization') ?? ''
  const json = (status: number, body: unknown, headers: Record<string, string> = {}): Response =>
    new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } })
  const body = typeof init?.body === 'string' && init.body !== '' ? (JSON.parse(init.body) as Record<string, any>) : null // eslint-disable-line @typescript-eslint/no-explicit-any

  // Public (guest-readable) endpoints used by bootstrap / tags.
  if (url.pathname === '/api' && method === 'GET') {
    return json(200, { data: { type: 'forum', id: '1', attributes: metaAttributes } })
  }
  if (url.pathname === '/api/tags' && method === 'GET') {
    return json(200, { data: tags })
  }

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
    return json(200, {
      data: {
        type: 'discussions', id: '1',
        attributes: {
          title: createdTitle, slug: 'd-1', commentCount: 1, canReply: true, canDelete: false,
          isSticky: false, isLocked: false, isApproved: true, canTag: false,
          synopsisExcerpt: '摘要', subscription,
          ...(lastReadPostNumber === null ? {} : { lastReadPostNumber }),
        },
        relationships: { tags: { data: [] } },
      },
    })
  }
  if (url.pathname === '/api/discussions/1' && method === 'PATCH') {
    const attributes = (body?.data?.attributes ?? {}) as { title?: string; lastReadPostNumber?: number; subscription?: 'follow' | 'ignore' | null }
    if (typeof attributes.title === 'string') createdTitle = attributes.title
    if (typeof attributes.lastReadPostNumber === 'number') lastReadPostNumber = attributes.lastReadPostNumber
    if ('subscription' in attributes) subscription = attributes.subscription ?? null
    return json(200, { data: { type: 'discussions', id: '1', attributes: { title: createdTitle } } })
  }
  if (url.pathname === '/api/discussions/read' && method === 'POST') {
    return json(200, { data: null })
  }
  if (url.pathname === '/api/posts' && method === 'GET') return json(200, { data: [], included: [], links: {} })
  if (url.pathname === '/api/posts' && method === 'POST') {
    return json(201, { data: { type: 'posts', id: '100', attributes: { number: 2, contentType: 'comment', contentHtml: '<p>reply</p>', canEdit: true, canDelete: false, canHide: true } } })
  }
  const postMatch = /^\/api\/posts\/(\d+)$/.exec(url.pathname)
  if (postMatch !== null) {
    if (method === 'PATCH') {
      const content = String((body?.data?.attributes as { content?: string } | undefined)?.content ?? '')
      return json(200, { data: { type: 'posts', id: postMatch[1], attributes: {} } })
    }
    if (method === 'GET') {
      return json(200, {
        data: {
          type: 'posts', id: postMatch[1],
          attributes: { number: 2, contentType: 'comment', contentHtml: `<p>${url.searchParams.get('edited') ?? 'edited'}</p>`, content: 'edited body', editedAt: '2026-12-27T00:00:00Z', canEdit: true, canDelete: true, canLike: true, canFlag: false, isApproved: true, likesCount: 0 },
          relationships: { user: { data: { type: 'users', id: '7' } } },
        },
        included: [{ type: 'users', id: '7', attributes: { username: 'w219_p1_new', displayName: 'w219_p1_new', avatarUrl: null } }],
      })
    }
    if (method === 'DELETE') return json(200, {})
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
    expect(await bootstrap.json()).toEqual({
      enabled: true,
      apiBase: '/werden/api/forum',
      authenticated: false,
      user: null,
      welcome: { title: '欢迎来到 Werden Science 社区', message: '共建科研人真正需要的智能体。' },
      rules: {
        minPrimaryTags: 1, maxPrimaryTags: 1, minSecondaryTags: 0, maxSecondaryTags: 3,
        searchMinLength: 3, displayNameDriver: 'nickname', allowUsernameMentionFormat: true,
        canSearchUsers: false, canStartDiscussion: false,
      },
      guestNotice: '登录科研账号即可参与。',
      logoUrl: 'https://community.werdenai.com/assets/theme-logo-image-76c926cc.webp',
      logoDarkModeUrl: 'https://community.werdenai.com/assets/theme-logo-dark-mode-image-93d85f1b.webp',
    })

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

it('serves F1 shell routes: tags, read markers, mark-all-read and PATCH discussion', async () => {
  const f = await fixture()
  try {
    await f.post('/session', {})

    const tags = await f.request('/tags')
    expect(tags.status).toBe(200)
    const tagBody = await tags.json() as { items: Array<Record<string, unknown>> }
    expect(tagBody.items).toHaveLength(3)
    expect(tagBody.items[0]).toMatchObject({
      id: 1, name: '官方公告', slug: 'announcements', color: '#1e3657', isPrimary: true, discussionCount: 1,
      canStartDiscussion: false, canAddToDiscussion: false,
    })
    // A non-hex colour never reaches the renderer; per-actor tag permissions are passed through.
    expect(tagBody.items[1]).toMatchObject({
      id: 2, color: null, isPrimary: false, description: '已解决',
      canStartDiscussion: true, canAddToDiscussion: true,
    })
    // Payloads that omit the flags (older fixtures) stay selectable; the server still enforces the permission.
    expect(tagBody.items[2]).toMatchObject({ id: 3, canStartDiscussion: true, canAddToDiscussion: true })

    const read = await f.post('/discussions/1/read', { lastReadPostNumber: 2 })
    expect(read.status).toBe(200)
    expect(await read.json()).toMatchObject({
      ok: true,
      discussion: { id: 1, excerpt: '摘要', isSticky: false, isLocked: false, isApproved: true, lastReadPostNumber: 2, subscription: null },
    })

    for (const bad of [{ lastReadPostNumber: 0 }, { lastReadPostNumber: '2' }, {}]) {
      const rejected = await f.post('/discussions/1/read', bad)
      expect(rejected.status).toBe(400)
      expect(await rejected.json()).toMatchObject({ code: 'FORUM_INVALID_READ_POSITION' })
    }

    const markAll = await f.post('/read', { tag: 'announcements' })
    expect(markAll.status).toBe(200)
    expect(await markAll.json()).toEqual({ ok: true })

    const follow = await f.request('/discussions/1', { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ subscription: 'follow' }) })
    expect(follow.status).toBe(200)
    expect(await follow.json()).toMatchObject({ discussion: { id: 1, subscription: 'follow' } })

    const renamed = await f.request('/discussions/1', { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ title: 'Renamed title' }) })
    expect(renamed.status).toBe(200)
    expect(await renamed.json()).toMatchObject({ discussion: { id: 1, title: 'Renamed title', subscription: 'follow' } })

    const empty = await f.request('/discussions/1', { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({}) })
    expect(empty.status).toBe(400)
    expect(await empty.json()).toMatchObject({ code: 'FORUM_INVALID_BODY' })

    const badTitle = await f.request('/discussions/1', { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ title: 'x' }) })
    expect(badTitle.status).toBe(400)
    expect(await badTitle.json()).toMatchObject({ code: 'FORUM_INVALID_TITLE' })

    const badSubscription = await f.request('/discussions/1', { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ subscription: 'bogus' }) })
    expect(badSubscription.status).toBe(400)
    expect(await badSubscription.json()).toMatchObject({ code: 'FORUM_INVALID_SUBSCRIPTION' })

    const following = await f.request('/discussions?subscription=following&limit=5')
    expect(following.status).toBe(200)
    expect(await following.json()).toMatchObject({ items: [] })
  } finally {
    await f.close()
  }
})

it('serves F2 write routes: PATCH and DELETE own posts', async () => {
  const f = await fixture()
  try {
    await f.post('/session', {})
    const jsonHeaders = { 'content-type': 'application/json' }

    const edited = await f.request('/posts/100', { method: 'PATCH', headers: jsonHeaders, body: JSON.stringify({ content: 'edited body' }) })
    expect(edited.status).toBe(200)
    expect(await edited.json()).toMatchObject({
      post: { id: 100, rawContent: 'edited body', canEdit: true, canDelete: true, canLike: true, author: { id: 7, username: 'w219_p1_new' } },
    })

    const empty = await f.request('/posts/100', { method: 'PATCH', headers: jsonHeaders, body: JSON.stringify({ content: '   ' }) })
    expect(empty.status).toBe(400)
    expect(await empty.json()).toMatchObject({ code: 'FORUM_INVALID_CONTENT' })

    const tooLong = await f.request('/posts/100', { method: 'PATCH', headers: jsonHeaders, body: JSON.stringify({ content: 'x'.repeat(64 * 1024) }) })
    expect(tooLong.status).toBe(413)

    const removed = await f.request('/posts/100', { method: 'DELETE' })
    expect(removed.status).toBe(200)
    expect(await removed.json()).toEqual({ ok: true })

    const badId = await f.request('/posts/abc', { method: 'DELETE' })
    expect(badId.status).toBe(400)
    expect(await badId.json()).toMatchObject({ code: 'FORUM_INVALID_ID' })

    const noBody = await f.request('/posts/100', { method: 'PATCH' })
    expect(noBody.status).toBe(400)
    expect(await noBody.json()).toMatchObject({ code: 'FORUM_INVALID_CONTENT' })
  } finally {
    await f.close()
  }
})
