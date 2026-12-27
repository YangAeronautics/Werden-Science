import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { Context } from '@deepseek-ai/cordis'
import { afterEach, describe, expect, it } from 'vitest'
import { listenFetchSafeServer } from '../../../../scripts/test-support/fetch-safe-ports.ts'
import { ForumError } from '../src/errors.ts'
import { registerForumRoutes } from '../src/routes.ts'
import { ForumService, type ForumCredentialKey, type ForumCredentialStore, type ForumFetch } from '../src/service.ts'
import { ForumSocialService } from '../src/social-service.ts'

const KC = 'kc-social-token-0123456789abcdef'
const FLARUM_TOKEN = 'flarum-social-token-0123456789abcdef'

interface RecordedRequest {
  readonly method: string
  readonly url: URL
  readonly body: unknown
}

const USER_7 = { type: 'users', id: '7', attributes: { username: 'linxi', displayName: '林溪', avatarUrl: null, slug: 'linxi', joinTime: '2026-12-01T00:00:00Z', commentCount: 3, discussionCount: 1 } }
const USER_9 = { type: 'users', id: '9', attributes: { username: 'zhaoyun', displayName: '赵云', avatarUrl: null } }
const USER_15 = { type: 'users', id: '15', attributes: { username: 'werden-admin', displayName: 'Werden 团队', avatarUrl: 'https://community.werdenai.com/assets/a.png', slug: 'werden-admin', joinTime: '2026-12-20T00:00:00Z', commentCount: 8, discussionCount: 4, usesDefaultAvatar: true } }

function makeStore(seed: Partial<Record<ForumCredentialKey, string>> = {}): ForumCredentialStore {
  const map = new Map<ForumCredentialKey, string>([
    ['keycloakAccessToken', KC],
    ['flarumToken', FLARUM_TOKEN],
    ['sessionUser', JSON.stringify({ id: 7, username: 'linxi', displayName: '林溪', avatarUrl: null })],
    ...Object.entries(seed) as Array<[ForumCredentialKey, string]>,
  ])
  return {
    async get(key) { return map.get(key) ?? null },
    async set(key, value) { map.set(key, value) },
    async unset(key) { map.delete(key) },
  }
}

interface UpstreamState {
  readonly requests: RecordedRequest[]
  liked: boolean
  readonly posts: Map<number, { id: number; liked: boolean; attributes: Record<string, unknown> }>
  includeLikesFlagsRejected: boolean
  readonly notifications: Array<Record<string, unknown>>
  readonly users: Array<Record<string, unknown>>
  readonly userPosts: Array<Record<string, unknown>>
  failNext: { status: number; body: unknown } | null
  userSearchStatus: number | null
}

/** Deterministic fake Flarum upstream for the F3 social bridge tests. */
function makeUpstream(): { fetch: ForumFetch; state: UpstreamState } {
  const state: UpstreamState = {
    requests: [],
    liked: false,
    posts: new Map([[43, { id: 43, liked: false, attributes: {} }]]),
    includeLikesFlagsRejected: false,
    notifications: [],
    users: [USER_15],
    userPosts: [],
    failNext: null,
    userSearchStatus: null,
  }
  const json = (status: number, body: unknown): Response =>
    new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

  const postDoc = (id: number) => {
    const post = state.posts.get(id)
    if (post === undefined) return null
    const included = [USER_7]
    const likes = post.liked ? [{ type: 'users', id: '7' }] : []
    return {
      data: {
        type: 'posts',
        id: String(id),
        attributes: {
          number: 1,
          contentType: 'comment',
          contentHtml: '<p>你好论坛</p>',
          createdAt: '2026-12-26T05:00:00Z',
          editedAt: null,
          canEdit: false,
          canDelete: false,
          canHide: false,
          isHidden: false,
          isApproved: true,
          canLike: true,
          canFlag: true,
          canApprove: false,
          mentionedByCount: 0,
          renderFailed: false,
          likesCount: post.liked ? 1 : 0,
          ...post.attributes,
        },
        relationships: {
          user: { data: { type: 'users', id: '7' } },
          likes: { data: likes },
          flags: { data: [] },
        },
      },
      included,
    }
  }

  const fetch: ForumFetch = async (input, init) => {
    const url = new URL(input)
    const method = init?.method ?? 'GET'
    const body = typeof init?.body === 'string' && init.body !== '' ? (JSON.parse(init.body) as unknown) : null
    state.requests.push({ method, url, body })
    if (url.pathname === '/api/werden/forum/me' && method === 'GET') {
      return json(200, { user: { id: 7, username: 'linxi', displayName: '林溪', avatarUrl: null } })
    }
    if (state.failNext !== null) {
      const failure = state.failNext
      state.failNext = null
      return json(failure.status, failure.body)
    }

    if (url.pathname === '/api/posts' && method === 'GET' && url.searchParams.get('filter[user]') !== null) {
      return json(200, {
        data: state.userPosts,
        included: [{ type: 'discussions', id: '24', attributes: { title: 'Werden Science v0.2.0 已发布' } }, USER_15],
        meta: { page: { total: state.userPosts.length, offset: 0, limit: 10 } },
        links: { next: null },
      })
    }
    if (url.pathname === '/api/posts' && method === 'GET') {
      const id = Number(url.searchParams.get('id') ?? '43')
      const doc = postDoc(id)
      return doc === null ? json(404, { errors: [{ detail: 'not found' }] }) : json(200, doc)
    }
    const postMatch = /^\/api\/posts\/(\d+)$/.exec(url.pathname)
    if (postMatch !== null && method === 'GET') {
      const include = url.searchParams.get('include') ?? ''
      if (state.includeLikesFlagsRejected && include.includes('flags')) {
        return json(400, { errors: [{ detail: 'Invalid include [flags]' }] })
      }
      const doc = postDoc(Number(postMatch[1]))
      return doc === null ? json(404, { errors: [{ detail: 'not found' }] }) : json(200, doc)
    }
    if (postMatch !== null && method === 'PATCH') {
      const id = Number(postMatch[1])
      const post = state.posts.get(id)
      if (post === undefined) return json(404, { errors: [{ detail: 'not found' }] })
      const attrs = (body as { data?: { attributes?: { isLiked?: unknown } } } | null)?.data?.attributes
      if (typeof attrs?.isLiked === 'boolean') post.liked = attrs.isLiked
      return json(200, { data: { type: 'posts', id: String(id), attributes: { likesCount: post.liked ? 1 : 0 } } })
    }
    if (url.pathname === '/api/flags' && method === 'POST') {
      return json(201, { data: { type: 'flags', id: '77' } })
    }
    if (url.pathname === '/api/notifications' && method === 'GET') {
      return json(200, {
        data: state.notifications,
        included: [USER_15],
        meta: { page: { total: state.notifications.length } },
      })
    }
    if (url.pathname === '/api/notifications/read' && method === 'POST') {
      for (const item of state.notifications) item['isRead'] = true
      return new Response(null, { status: 204 })
    }
    if (url.pathname === '/api/notifications' && method === 'DELETE') {
      state.notifications.length = 0
      return new Response(null, { status: 204 })
    }
    const notificationMatch = /^\/api\/notifications\/(\d+)$/.exec(url.pathname)
    if (notificationMatch !== null && method === 'PATCH') {
      const target = state.notifications.find(item => String(item['id']) === notificationMatch[1])
      if (target !== undefined) target['isRead'] = true
      return json(200, { data: { type: 'notifications', id: notificationMatch[1] } })
    }
    if (url.pathname === '/api/users' && method === 'GET') {
      if (state.userSearchStatus !== null) return json(state.userSearchStatus, { errors: [{ detail: 'forbidden' }] })
      const included = [USER_15, USER_7, USER_9]
      return json(200, { data: state.users, included })
    }
    const userMatch = /^\/api\/users\/(\d+)$/.exec(url.pathname)
    if (userMatch !== null && method === 'GET') {
      const user = [USER_15, USER_7, USER_9].find(item => item.id === userMatch[1])
      return user === undefined ? json(404, { errors: [{ detail: 'not found' }] }) : json(200, { data: user, included: [] })
    }
    return json(404, { errors: [{ detail: `unhandled ${method} ${url.pathname}` }] })
  }
  return { fetch, state }
}

function socialFixture(): { social: ForumSocialService; service: ForumService; state: UpstreamState } {
  const upstream = makeUpstream()
  const service = new ForumService({ flarumBaseUrl: 'https://forum.test', credentials: makeStore(), fetchImpl: upstream.fetch, now: () => 1_000_000 })
  return { social: new ForumSocialService(service), service, state: upstream.state }
}

function notificationNode(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    type: 'notifications',
    id: '101',
    attributes: {
      contentType: 'postLiked',
      content: { discussionId: 24, replyNumber: 2 },
      createdAt: '2026-12-26T06:00:00Z',
      isRead: false,
    },
    relationships: {
      fromUser: { data: { type: 'users', id: '15' } },
      subject: { data: { type: 'posts', id: '43' } },
    },
    ...overrides,
  }
}

function postNode(): Record<string, unknown> {
  return {
    type: 'posts',
    id: '43',
    attributes: {
      number: 1,
      contentType: 'comment',
      contentHtml: '<p>主题帖</p>',
      createdAt: '2026-12-26T05:00:00Z',
      editedAt: null,
      canEdit: false,
      canDelete: false,
      canHide: false,
      isHidden: false,
      isApproved: true,
      canLike: true,
      canFlag: true,
      canApprove: false,
      mentionedByCount: 0,
      renderFailed: false,
      likesCount: 0,
    },
    relationships: {
      user: { data: { type: 'users', id: '15' } },
      discussion: { data: { type: 'discussions', id: '24' } },
      likes: { data: [] },
      flags: { data: [] },
    },
  }
}

describe('ForumSocialService — likes', () => {
  it('likes a post via PATCH isLiked and re-reads it with likes/flags included', async () => {
    const { social, state } = socialFixture()
    const result = await social.likePost(43, { liked: true })
    expect(result.post).toMatchObject({ id: 43, liked: true, likesCount: 1, canLike: true, flagged: false })
    expect(result.post.likers.map(user => user.id)).toEqual([7])
    const patch = state.requests.find(request => request.method === 'PATCH')
    expect(patch?.url.pathname).toBe('/api/posts/43')
    expect(patch?.body).toEqual({ data: { type: 'posts', id: '43', attributes: { isLiked: true } } })
    const get = state.requests.filter(request => request.method === 'GET' && request.url.pathname === '/api/posts/43').at(-1)
    expect(get?.url.searchParams.get('include')).toBe('likes,flags')
  })

  it('unlikes and falls back to include=likes when flags cannot be included', async () => {
    const { social, state } = socialFixture()
    state.includeLikesFlagsRejected = true
    state.posts.get(43)!.liked = true
    const result = await social.likePost(43, { liked: false })
    expect(result.post.liked).toBe(false)
    expect(result.post.likers).toEqual([])
    const gets = state.requests.filter(request => request.method === 'GET' && request.url.pathname === '/api/posts/43')
    expect(gets.map(request => request.url.searchParams.get('include'))).toEqual(['likes,flags', 'likes'])
  })

  it('rejects an invalid post id and maps an upstream failure', async () => {
    const { social, state } = socialFixture()
    await expect(social.likePost(0, { liked: true })).rejects.toMatchObject({ code: 'FORUM_INVALID_ID', status: 400 })
    state.failNext = { status: 403, body: { errors: [{ detail: 'nope' }] } }
    await expect(social.likePost(43, { liked: true })).rejects.toMatchObject({ code: 'FORUM_FORBIDDEN', status: 403 })
  })
})

describe('ForumSocialService — flags', () => {
  it('maps the F3 flag type to the upstream reason and keeps reasonDetail', async () => {
    const { social, state } = socialFixture()
    await expect(social.flagPost(43, { type: 'other', reasonDetail: '重复广告' })).resolves.toEqual({ flagged: true })
    const call = state.requests.find(request => request.url.pathname === '/api/flags')
    expect(call?.method).toBe('POST')
    expect(call?.body).toEqual({
      data: {
        type: 'flags',
        attributes: { reason: null, reasonDetail: '重复广告' },
        relationships: { post: { data: { type: 'posts', id: '43' } } },
      },
    })

    await social.flagPost(43, { type: 'spam' })
    const second = state.requests.filter(request => request.url.pathname === '/api/flags').at(-1)
    expect(second?.body).toEqual({
      data: {
        type: 'flags',
        attributes: { reason: 'spam' },
        relationships: { post: { data: { type: 'posts', id: '43' } } },
      },
    })
  })

  it('requires a detail for "other" and rejects unknown types or oversized detail', async () => {
    const { social, state } = socialFixture()
    await expect(social.flagPost(43, { type: 'other' })).rejects.toMatchObject({ code: 'FORUM_INVALID_FLAG_REASON', status: 400 })
    await expect(social.flagPost(43, { type: 'spam', reasonDetail: 'x'.repeat(501) })).rejects.toMatchObject({ code: 'FORUM_INVALID_BODY', status: 400 })
    await expect(social.flagPost(43, { type: 'nonsense' as never })).rejects.toBeInstanceOf(ForumError)
    await expect(social.flagPost(-1, { type: 'spam' })).rejects.toMatchObject({ code: 'FORUM_INVALID_ID' })
    expect(state.requests.some(request => request.url.pathname === '/api/flags')).toBe(false)
  })
})

describe('ForumSocialService — notifications', () => {
  it('normalizes the notification list, derives fromUser/subject and forwards paging', async () => {
    const { social, state } = socialFixture()
    state.notifications.push(notificationNode())
    state.notifications.push(notificationNode({
      id: '102',
      attributes: { contentType: 'newPost', content: { discussionId: 24 }, createdAt: '2026-12-25T05:00:00Z', isRead: true },
      relationships: { fromUser: { data: { type: 'users', id: '15' } }, subject: { data: { type: 'posts', id: '45' } } },
    }))
    const page = await social.notifications({ offset: 5, limit: 10 })
    expect(page.page).toEqual({ offset: 5, limit: 10, total: 2 })
    expect(page.items).toHaveLength(2)
    expect(page.items[0]).toMatchObject({
      id: '101', contentType: 'postLiked', isRead: false,
      content: { discussionId: 24, replyNumber: 2 },
      subjectType: 'posts', subjectId: '43',
    })
    expect(page.items[0]?.fromUser).toMatchObject({ id: 15, username: 'werden-admin', displayName: 'Werden 团队' })
    const call = state.requests.find(request => request.url.pathname === '/api/notifications')!
    expect(call.url.searchParams.get('page[offset]')).toBe('5')
    expect(call.url.searchParams.get('page[limit]')).toBe('10')
  })

  it('clamps paging, marks one/all read and clears', async () => {
    const { social, state } = socialFixture()
    await social.notifications({ offset: -3, limit: 500 })
    const clampCall = state.requests.find(request => request.url.pathname === '/api/notifications')!
    expect(clampCall.url.searchParams.get('page[offset]')).toBe('0')
    expect(clampCall.url.searchParams.get('page[limit]')).toBe('50')

    expect(await social.markNotificationRead('101')).toEqual({ ok: true })
    const patch = state.requests.find(request => request.method === 'PATCH')!
    expect(patch.url.pathname).toBe('/api/notifications/101')
    expect(patch.body).toEqual({ data: { type: 'notifications', id: '101', attributes: { isRead: true } } })
    await expect(social.markNotificationRead('1/2')).rejects.toMatchObject({ code: 'FORUM_INVALID_ID', status: 400 })

    expect(await social.markAllNotificationsRead()).toEqual({ ok: true })
    expect(state.requests.some(request => request.method === 'POST' && request.url.pathname === '/api/notifications/read')).toBe(true)

    expect(await social.clearNotifications()).toEqual({ ok: true })
    expect(state.requests.some(request => request.method === 'DELETE' && request.url.pathname === '/api/notifications')).toBe(true)
  })
})

describe('ForumSocialService — users', () => {
  it('returns an empty search for a blank query without touching upstream', async () => {
    const { social, state } = socialFixture()
    await expect(social.searchUsers('   ')).resolves.toEqual({ users: [] })
    expect(state.requests).toHaveLength(0)
  })

  it('searches users with filter[q] and a limit of 5', async () => {
    const { social, state } = socialFixture()
    state.users.length = 0
    state.users.push(USER_7, USER_9)
    const result = await social.searchUsers(' 林 ')
    expect(result.users.map(user => user.id)).toEqual([7, 9])
    const call = state.requests.find(request => request.url.pathname === '/api/users' && request.url.searchParams.get('filter[q]') !== null)!
    expect(call.url.searchParams.get('filter[q]')).toBe('林')
    expect(call.url.searchParams.get('page[limit]')).toBe('5')
  })

  it('surfaces an upstream 403 on user search as FORUM_FORBIDDEN', async () => {
    const { social, state } = socialFixture()
    state.userSearchStatus = 403
    await expect(social.searchUsers('lin')).rejects.toMatchObject({ code: 'FORUM_FORBIDDEN', status: 403 })
  })

  it('reads a user by numeric id and resolves a username through the user search', async () => {
    const { social, state } = socialFixture()
    const byId = await social.getUser(15)
    expect(byId.user).toMatchObject({ id: 15, username: 'werden-admin', joinTime: '2026-12-20T00:00:00Z', commentCount: 8, discussionCount: 4 })

    state.users.length = 0
    state.users.push(USER_7)
    const byName = await social.getUser('linxi')
    expect(byName.user).toMatchObject({ id: 7, username: 'linxi', displayName: '林溪' })
    const nameCall = state.requests.filter(request => request.url.pathname === '/api/users').at(-1)!
    expect(nameCall.url.searchParams.get('filter[q]')).toBe('linxi')

    await expect(social.getUser('nobody')).rejects.toMatchObject({ code: 'FORUM_NOT_FOUND', status: 404 })
    await expect(social.getUser('../etc')).rejects.toMatchObject({ code: 'FORUM_INVALID_ID', status: 400 })
  })

  it('lists a user posts with the discussion title attached', async () => {
    const { social, state } = socialFixture()
    state.userPosts.push(postNode())
    const page = await social.userPosts(15, { offset: 0, limit: 10 })
    expect(page.page).toEqual({ offset: 0, limit: 10, total: 1 })
    expect(page.items).toHaveLength(1)
    expect(page.items[0]).toMatchObject({ id: 43, likesCount: 0, discussion: { id: 24, title: 'Werden Science v0.2.0 已发布' } })
    expect(page.items[0]?.discussion).toEqual({ id: 24, title: 'Werden Science v0.2.0 已发布' })
    const call = state.requests.find(request => request.url.pathname === '/api/posts' && request.url.searchParams.get('filter[user]') !== null)!
    expect(call.url.searchParams.get('filter[user]')).toBe('15')
    expect(call.url.searchParams.get('include')).toBe('user,discussion')
    expect(call.url.searchParams.get('sort')).toBe('-createdAt')
  })
})

interface PeerLike {
  readonly principal: { readonly kind: string }
  readonly signal: AbortSignal
}

describe('forum bridge — F3 routes', () => {
  const open: Array<() => Promise<void>> = []
  afterEach(async () => {
    while (open.length > 0) await open.pop()!()
  })

  it('serves the social routes to an owner and keeps the shared validation/JSON guards', async () => {
    // Route harness with a mutable owner/guest peer.
    const upstream = makeUpstream()
    const service = new ForumService({ flarumBaseUrl: 'https://forum.test', credentials: makeStore(), fetchImpl: upstream.fetch, now: () => 1_000_000 })
    const ctx = new Context()
    let handler: ((req: IncomingMessage, res: ServerResponse, peer?: PeerLike) => Promise<void> | void) | undefined
    let peer: PeerLike = { principal: { kind: 'owner' }, signal: new AbortController().signal }
    const server = createServer((req, res) => handler ? void handler(req, res, peer) : res.writeHead(404).end())
    await listenFetchSafeServer(server)
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/werden/api/forum`
    ctx.provide('webServer', { register: (route: { handler: typeof handler }) => { handler = route.handler; return () => { handler = undefined } } } as never)
    ctx.provide('connection', { admit: () => ({ peer }) } as never)
    const unregister = registerForumRoutes(ctx, service)
    open.push(async () => {
      unregister()
      await ctx.fiber.dispose()
      server.closeAllConnections()
      await new Promise<void>(resolve => server.close(() => resolve()))
    })
    const request = (path: string, init?: RequestInit) => fetch(base + path, init)
    const send = (method: string, path: string, body?: unknown) => request(path, {
      method,
      ...(body === undefined ? {} : { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }),
    })

    const liked = await send('POST', '/posts/43/like', { liked: true })
    expect(liked.status).toBe(200)
    expect(await liked.json()).toMatchObject({ post: { id: 43, liked: true, likesCount: 1, likers: [{ id: 7 }] } })

    const badLike = await send('POST', '/posts/43/like', { liked: 'yes' })
    expect(badLike.status).toBe(400)
    expect(await badLike.json()).toMatchObject({ code: 'FORUM_INVALID_BODY' })

    const flagged = await send('POST', '/posts/43/flag', { type: 'other', reasonDetail: '重复广告' })
    expect(flagged.status).toBe(200)
    expect(await flagged.json()).toEqual({ flagged: true })

    const badFlag = await send('POST', '/posts/43/flag', { type: 'other' })
    expect(badFlag.status).toBe(400)
    expect(await badFlag.json()).toMatchObject({ code: 'FORUM_INVALID_FLAG_REASON' })

    // Withdrawing a flag is not exposed (upstream requires viewFlags for regular members).
    const withdraw = await send('DELETE', '/posts/43/flag')
    expect(withdraw.status).toBe(404)
    expect(await withdraw.json()).toEqual({ code: 'FORUM_ROUTE_NOT_FOUND' })

    upstream.state.notifications.push(notificationNode())
    const notifications = await request('/notifications?offset=0&limit=999')
    expect(notifications.status).toBe(200)
    expect(await notifications.json()).toMatchObject({ items: [{ id: '101', contentType: 'postLiked', isRead: false }], page: { offset: 0, limit: 50 } })

    const oneRead = await send('POST', '/notifications/101/read', {})
    expect(oneRead.status).toBe(200)
    expect(await oneRead.json()).toEqual({ ok: true })
    const badRead = await send('POST', '/notifications/abc/read', {})
    expect(badRead.status).toBe(400)

    const allRead = await send('POST', '/notifications/read', {})
    expect(allRead.status).toBe(200)
    expect(await allRead.json()).toEqual({ ok: true })

    const cleared = await send('DELETE', '/notifications')
    expect(cleared.status).toBe(200)
    expect(await cleared.json()).toEqual({ ok: true })

    const emptySearch = await request('/users/search?q=')
    expect(emptySearch.status).toBe(200)
    expect(await emptySearch.json()).toEqual({ users: [] })

    const user = await request('/users/15')
    expect(user.status).toBe(200)
    expect(await user.json()).toMatchObject({ user: { id: 15, username: 'werden-admin' } })

    upstream.state.userPosts.push(postNode())
    const posts = await request('/users/15/posts?offset=0&limit=10')
    expect(posts.status).toBe(200)
    expect(await posts.json()).toMatchObject({ items: [{ id: 43, discussion: { id: 24, title: 'Werden Science v0.2.0 已发布' } }], page: { total: 1 } })

    // Shared owner gate still applies to the appended routes.
    peer = { principal: { kind: 'guest' }, signal: new AbortController().signal }
    const guest = await request('/notifications')
    expect(guest.status).toBe(403)

    // No token/upstream body leaks into any renderer-visible response.
    for (const path of ['/notifications', '/users/15']) {
      peer = { principal: { kind: 'owner' }, signal: new AbortController().signal }
      const text = await (await request(path)).text()
      expect(text.includes(KC)).toBe(false)
      expect(text.includes(FLARUM_TOKEN)).toBe(false)
    }
  })
})
