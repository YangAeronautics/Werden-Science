import { describe, expect, it } from 'vitest'
import { ForumError } from '../src/errors.ts'
import { parseCreateDiscussionBody, parseReplyBody } from '../src/dto.ts'
import { ForumService, type ForumCredentialKey, type ForumCredentialStore, type ForumFetch } from '../src/service.ts'

const KC_TOKEN = 'kc-valid-token-0123456789abcdef'

interface MockState {
  unlinked: boolean
  conflictCode: string | null
  issueCount: number
  exchangeCount: number
  validTokens: Set<string>
  nextDiscussionId: number
  nextPostId: number
  discussions: Map<number, Record<string, unknown>>
  posts: Map<number, Record<string, unknown>>
  upstream429: { retryAfterSeconds: number | null } | null
  calls: Array<{ method: string; path: string }>
}

function makeMockFlarum(): { state: MockState; fetchImpl: ForumFetch } {
  const state: MockState = {
    unlinked: false,
    conflictCode: null,
    issueCount: 0,
    exchangeCount: 0,
    validTokens: new Set(),
    nextDiscussionId: 1,
    nextPostId: 100,
    discussions: new Map(),
    posts: new Map(),
    upstream429: null,
    calls: [],
  }

  const json = (status: number, body: unknown, headers: Record<string, string> = {}): Response =>
    new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } })

  const headerOf = (init: RequestInit | undefined, name: string): string => new Headers(init?.headers).get(name) ?? ''

  const tokenOf = (init: RequestInit | undefined): string | null => {
    const header = headerOf(init, 'authorization')
    return header.startsWith('Token ') && state.validTokens.has(header.slice(6)) ? header.slice(6) : null
  }

  const user = { type: 'users', id: '7', attributes: { username: 'w219_p1_new', avatarUrl: null } }
  const tag = { type: 'tags', id: '1', attributes: { name: 'General', slug: 'general' } }

  const fetchImpl: ForumFetch = async (input, init) => {
    const url = new URL(input)
    const method = init?.method ?? 'GET'
    state.calls.push({ method, path: url.pathname })
    const body = typeof init?.body === 'string' && init.body.length > 0 ? (JSON.parse(init.body) as Record<string, any>) : null // eslint-disable-line @typescript-eslint/no-explicit-any

    if (url.pathname === '/api/werden/forum/session' && method === 'POST') {
      state.exchangeCount += 1
      if (headerOf(init, 'authorization') !== `Bearer ${KC_TOKEN}`) {
        return json(401, { code: 'FORUM_AUTH_INVALID_TOKEN', reason: 'invalid_signature' })
      }
      if (state.conflictCode !== null) {
        return json(409, { code: state.conflictCode, message: 'Conflict during provisioning.' })
      }
      if (state.unlinked) return json(404, { code: 'FORUM_ACCOUNT_NOT_LINKED' })
      const token = `flarum-token-${String(++state.issueCount).padStart(7, '0')}`
      state.validTokens.add(token)
      return json(200, {
        token,
        tokenType: 'Token',
        expiresIn: 3600,
        userId: 7,
        account: 'created',
        user: { id: 7, username: 'w219_p1_new', displayName: 'w219_p1_new', avatarUrl: null, groups: [] },
      })
    }
    if (url.pathname === '/api/werden/forum/logout' && method === 'POST') {
      const header = headerOf(init, 'authorization')
      if (header === `Bearer ${KC_TOKEN}`) {
        const revoked = state.validTokens.size
        state.validTokens.clear()
        return json(200, { ok: true, revoked })
      }
      if (header.startsWith('Token ')) {
        const revoked = state.validTokens.delete(header.slice(6)) ? 1 : 0
        return json(200, { ok: true, revoked })
      }
      return json(401, { code: 'FORUM_AUTH_INVALID_TOKEN', reason: 'missing_bearer' })
    }

    const token = tokenOf(init)
    if (token === null) return json(401, { errors: [{ status: '401', code: 'not_authenticated' }] })

    if (url.pathname === '/api/werden/forum/me' && method === 'GET') {
      return json(200, { user: { id: 7, username: 'w219_p1_new', displayName: 'w219_p1_new', avatarUrl: null, groups: [] }, expiresIn: 3600 })
    }
    if (url.pathname === '/api/tags' && method === 'POST') {
      return json(403, { errors: [{ status: '403', code: 'permission_denied', detail: 'You do not have permission to create tags.' }] })
    }
    if (url.pathname === '/api/discussions' && method === 'GET') {
      const q = url.searchParams.get('filter[q]')
      const items = [...state.discussions.values()].filter((d) => {
        const attrs = d.attributes as { title: string }
        return q === null || attrs.title.includes(q)
      })
      return json(200, { data: items, included: [user, tag], links: {}, meta: { total: items.length } })
    }
    if (url.pathname === '/api/discussions' && method === 'POST') {
      const id = state.nextDiscussionId++
      const attrs = (body?.data?.attributes ?? {}) as { title: string }
      const resource = {
        type: 'discussions',
        id: String(id),
        attributes: {
          title: attrs.title,
          slug: `d-${id}`,
          commentCount: 1,
          participantCount: 1,
          createdAt: '2026-12-25T05:00:00Z',
          lastPostedAt: '2026-12-25T05:00:00Z',
          lastPostNumber: 1,
          canReply: true,
          canRename: true,
          canDelete: false,
          canHide: true,
        },
        relationships: { user: { data: { type: 'users', id: '7' } }, tags: { data: [{ type: 'tags', id: '1' }] } },
      }
      state.discussions.set(id, resource)
      state.posts.set(++state.nextPostId, {
        type: 'posts',
        id: String(state.nextPostId),
        attributes: { number: 1, contentType: 'comment', contentHtml: '<p>hello</p>', createdAt: '2026-12-25T05:00:00Z', canEdit: false, canDelete: false, canHide: true },
        relationships: { user: { data: { type: 'users', id: '7' } }, discussion: { data: { type: 'discussions', id: String(id) } } },
      })
      return json(201, { data: resource })
    }
    const detailMatch = /^\/api\/discussions\/(\d+)$/.exec(url.pathname)
    if (detailMatch && method === 'GET') {
      const d = state.discussions.get(Number(detailMatch[1]))
      if (!d) return json(404, { errors: [{ status: '404', code: 'not_found' }] })
      return json(200, { data: d, included: [user, tag] })
    }
    if (detailMatch && method === 'DELETE') {
      const id = Number(detailMatch[1])
      if (!state.discussions.delete(id)) return json(404, { errors: [{ status: '404', code: 'not_found' }] })
      return new Response(null, { status: 204 })
    }
    if (url.pathname === '/api/posts' && method === 'GET') {
      const discussion = url.searchParams.get('filter[discussion]')
      const items = [...state.posts.values()].filter((p) => {
        const rel = p.relationships as { discussion: { data: { id: string } } }
        return rel.discussion.data.id === discussion
      })
      return json(200, { data: items, included: [user], links: {} })
    }
    if (url.pathname === '/api/posts' && method === 'POST') {
      if (state.upstream429 !== null) {
        const retryAfterSeconds = state.upstream429.retryAfterSeconds
        state.upstream429 = null
        return json(429, { errors: [{ status: '429', code: 'too_many_requests' }] }, retryAfterSeconds === null ? {} : { 'retry-after': String(retryAfterSeconds) })
      }
      const attrs = (body?.data?.attributes ?? {}) as { content?: string }
      const discussionId = String(body?.data?.relationships?.discussion?.data?.id)
      const resource = {
        type: 'posts',
        id: String(++state.nextPostId),
        attributes: { number: 2, contentType: 'comment', contentHtml: `<p>${attrs.content ?? ''}</p>`, createdAt: '2026-12-25T05:01:00Z', canEdit: true, canDelete: false, canHide: true },
        relationships: { user: { data: { type: 'users', id: '7' } }, discussion: { data: { type: 'discussions', id: discussionId } } },
      }
      state.posts.set(Number(resource.id), resource)
      const d = state.discussions.get(Number(discussionId))
      if (d) {
        const dAttrs = d.attributes as { commentCount: number; lastPostNumber: number }
        dAttrs.commentCount = 2
        dAttrs.lastPostNumber = 2
      }
      return json(201, { data: resource, included: [user] })
    }
    return json(404, { errors: [{ status: '404', code: 'not_found' }] })
  }

  return { state, fetchImpl }
}

function makeStore(initial: Partial<Record<ForumCredentialKey, string>> = {}): { store: ForumCredentialStore; map: Map<ForumCredentialKey, string> } {
  const map = new Map<ForumCredentialKey, string>(Object.entries(initial) as Array<[ForumCredentialKey, string]>)
  const store: ForumCredentialStore = {
    async get(key) { return map.get(key) ?? null },
    async set(key, value) { map.set(key, value) },
    async unset(key) { map.delete(key) },
  }
  return { store, map }
}

function makeService() {
  const mock = makeMockFlarum()
  const { store, map } = makeStore({ keycloakAccessToken: KC_TOKEN })
  let now = 1_000_000
  const service = new ForumService({
    flarumBaseUrl: 'https://forum.test',
    credentials: store,
    fetchImpl: mock.fetchImpl,
    now: () => now,
    defaultWriteCooldownMs: 10_000,
  })
  return { mock, service, map, advance: (ms: number) => { now += ms } }
}

describe('@werden-science/dsh-forum host service', () => {
  it('exchanges host-held Keycloak token for a Flarum token without returning it', async () => {
    const { mock, service, map } = makeService()
    const session = await service.startSession()
    expect(session.authenticated).toBe(true)
    expect(session.user).toEqual({ id: 7, username: 'w219_p1_new', displayName: 'w219_p1_new', avatarUrl: null })
    expect(map.get('flarumToken')).toBe('flarum-token-0000001')
    const serialized = JSON.stringify(session)
    expect(serialized.includes('flarum-token')).toBe(false)
    expect(serialized.includes(KC_TOKEN)).toBe(false)

    const bootstrap = await service.bootstrap()
    expect(bootstrap.authenticated).toBe(true)
    expect(bootstrap.apiBase).toBe('/werden/api/forum')
    expect(JSON.stringify(bootstrap).includes('flarum-token')).toBe(false)
    expect(mock.state.exchangeCount).toBe(1)
  })

  it('validates discussion/reply bodies before upstream calls', () => {
    expect(parseCreateDiscussionBody({ title: '  Hello W223  ', content: 'body', tagIds: [1, '2', -1, 1] })).toEqual({
      title: 'Hello W223', content: 'body', tagIds: [1, 2],
    })
    expect(() => parseCreateDiscussionBody({ title: 'x', content: 'body' })).toThrowError(ForumError)
    expect(() => parseCreateDiscussionBody({ title: 'x', content: 'body' })).toThrowError(/title must be/)
    expect(() => parseCreateDiscussionBody({ title: 'Hello', content: '   ' })).toThrowError(/content must be a non-empty string/)
    expect(() => parseCreateDiscussionBody(null)).toThrowError(/Request body must be a JSON object/)
    expect(parseReplyBody({ content: 'ok' })).toEqual({ content: 'ok' })
    expect(() => parseReplyBody({ content: '' })).toThrowError(/content must be a non-empty string/)
  })

  it('re-exchanges once on 401 and surfaces FORUM_REAUTH_REQUIRED when Keycloak rejects', async () => {
    const { mock, service, map } = makeService()
    await service.startSession()
    mock.state.validTokens.clear()
    const list = await service.listDiscussions()
    expect(list.items).toEqual([])
    expect(mock.state.exchangeCount).toBe(2)

    map.set('keycloakAccessToken', 'kc-invalid-token')
    mock.state.validTokens.clear()
    await expect(service.listDiscussions()).rejects.toMatchObject({ status: 401, code: 'FORUM_REAUTH_REQUIRED' })
  })

  it('maps unlinked/conflict provisioning errors from the adapter', async () => {
    const { mock, service } = makeService()
    mock.state.unlinked = true
    await expect(service.exchangeSession()).rejects.toMatchObject({ status: 409, code: 'FORUM_ACCOUNT_NOT_LINKED' })
    mock.state.unlinked = false
    mock.state.conflictCode = 'FORUM_ACCOUNT_CONFLICT'
    await expect(service.exchangeSession()).rejects.toMatchObject({ status: 409, code: 'FORUM_ACCOUNT_CONFLICT' })
    mock.state.conflictCode = 'FORUM_EMAIL_NOT_VERIFIED'
    await expect(service.exchangeSession()).rejects.toMatchObject({ status: 409, code: 'FORUM_EMAIL_NOT_VERIFIED' })
  })

  it('enforces a client-side write cooldown with retryAfterSeconds and respects upstream Retry-After', async () => {
    const { mock, service, advance } = makeService()
    const created = await service.createDiscussion({ title: 'Cooldown test', content: 'first', tagIds: [1] })
    expect(created.id).toBe(1)
    await expect(service.reply(1, { content: 'too soon' })).rejects.toMatchObject({ status: 429, code: 'FORUM_RATE_LIMITED', retryAfterSeconds: 10 })

    advance(10_000)
    // Upstream 429 with Retry-After: 7 must win over the fallback.
    mock.state.upstream429 = { retryAfterSeconds: 7 }
    await expect(service.reply(1, { content: 'upstream limit' })).rejects.toMatchObject({ status: 429, retryAfterSeconds: 7 })
    await expect(service.reply(1, { content: 'still cooling' })).rejects.toMatchObject({ status: 429, retryAfterSeconds: 7 })

    advance(7_000)
    const reply = await service.reply(1, { content: 'second' })
    expect(reply.number).toBe(2)
    expect(reply.author?.username).toBe('w219_p1_new')
  })

  it('supports read/write lifecycle, permission mapping and logout revocation', async () => {
    const { mock, service, map, advance } = makeService()
    const created = await service.createDiscussion({ title: 'Hello W219', content: 'first post', tagIds: [1] })
    expect(created.tags[0]?.slug).toBe('general')
    advance(10_000)
    const reply = await service.reply(created.id, 'a reply')
    expect(reply.number).toBe(2)

    const detail = await service.getDiscussion(created.id)
    expect(detail.posts).toHaveLength(2)
    expect(detail.posts[0]?.contentHtml).toBe('<p>hello</p>')

    const list = await service.listDiscussions({ q: 'W219', tag: 'general', limit: 1 })
    expect(list.items).toHaveLength(1)
    expect(list.page.limit).toBe(1)

    await expect(service.flarumFetch('/api/tags', { method: 'POST', data: { data: { type: 'tags' } } })).rejects.toMatchObject({
      status: 403, code: 'FORUM_FORBIDDEN', upstreamStatus: 403,
    })

    const tokenBefore = map.get('flarumToken')
    const logout = await service.logout()
    expect(logout).toMatchObject({ ok: true, revoked: 1, mode: 'keycloak' })
    expect(mock.state.validTokens.has(tokenBefore ?? '')).toBe(false)
    expect(map.has('flarumToken')).toBe(false)
    expect(map.has('sessionUser')).toBe(false)

    // Next call re-exchanges from the still-held Keycloak token.
    const after = await service.listDiscussions()
    expect(after.items).toHaveLength(1)
  })


  it('lets anonymous guests read public discussions and details while writes still require login', async () => {
    const { store } = makeStore({})
    const seenAuth: Array<string | null> = []
    const fetchImpl: ForumFetch = async (input, init) => {
      const url = new URL(String(input))
      seenAuth.push(new Headers(init?.headers).get('authorization'))
      const method = init?.method ?? 'GET'
      const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
      if (method === 'GET' && url.pathname === '/api/discussions') {
        return json(200, { data: [{ type: 'discussions', id: '11', attributes: { title: '公开讨论', commentCount: 1 } }], links: {} })
      }
      if (method === 'GET' && url.pathname === '/api/discussions/11') {
        return json(200, { data: { type: 'discussions', id: '11', attributes: { title: '公开讨论' } } })
      }
      if (method === 'GET' && url.pathname === '/api/posts') {
        return json(200, { data: [{ type: 'posts', id: '101', attributes: { number: 1, contentHtml: '<p>正文</p>' } }] })
      }
      return json(403, { errors: [{ status: '403' }] })
    }
    const service = new ForumService({
      flarumBaseUrl: 'https://forum.test',
      credentials: store,
      fetchImpl,
      now: () => 1_000_000,
      defaultWriteCooldownMs: 10_000,
    })
    const list = await service.listDiscussions({ subscription: 'following' })
    expect(list.items[0]?.title).toBe('公开讨论')
    const detail = await service.getDiscussion(11)
    expect(detail.posts.length).toBeGreaterThanOrEqual(1)
    expect(seenAuth.every(a => a === null)).toBe(true)
    await expect(service.reply(11, '匿名回复')).rejects.toMatchObject({ status: 401, code: 'FORUM_NOT_AUTHENTICATED' })
  })

  it('never exposes tokens through bootstrap/me/list responses', async () => {
    const { service, map } = makeService()
    await service.startSession()
    const me = await service.me()
    const list = await service.listDiscussions()
    const hidden = [map.get('flarumToken') ?? '', KC_TOKEN].filter((value) => value.length > 8)
    const payload = JSON.stringify({ me, list, bootstrap: await service.bootstrap() })
    for (const secret of hidden) expect(payload.includes(secret)).toBe(false)
  })
})
