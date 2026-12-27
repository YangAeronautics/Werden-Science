import type { Context } from '@deepseek-ai/cordis'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { ForumError } from './errors.ts'
import {
  parseCreateDiscussionBody,
  parseMarkAllReadBody,
  parsePositiveId,
  parsePositiveIntegerParam,
  parseReadBody,
  parseReplyBody,
  parseUpdateDiscussionBody,
  parseUpdatePostBody,
} from './dto.ts'
import type { ForumService } from './service.ts'
import { ForumSocialService } from './social-service.ts'
import { parseFlagBody, parseLikeBody, parseNotificationId } from './social-dto.ts'

export const FORUM_ROUTE_PREFIX = '/werden/api/forum'
const MAX_BODY_BYTES = 64 * 1024

interface PeerLike {
  readonly principal: { readonly kind: string }
  readonly signal: AbortSignal
}

interface ConnectionLike {
  admit(req: IncomingMessage):
    | { readonly rejection: number }
    | { readonly peer: PeerLike }
}

interface WebServerLike {
  register(route: {
    kind: 'prefix'
    path: string
    auth?: 'required'
    handler: (req: IncomingMessage, res: ServerResponse, peer?: PeerLike) => Promise<void>
  }): () => void
}

function sendJson(res: ServerResponse, status: number, payload: unknown, extraHeaders: Readonly<Record<string, string>> = {}): void {
  if (res.destroyed || res.writableEnded) return
  res
    .writeHead(status, {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      ...extraHeaders,
    })
    .end(JSON.stringify(payload))
}

async function readJsonBody(req: IncomingMessage): Promise<Record<string, unknown>> {
  const contentType = req.headers['content-type']?.split(';')[0]?.trim().toLowerCase()
  const chunks: Buffer[] = []
  let total = 0
  for await (const chunk of req) {
    const buf = Buffer.from(chunk as Uint8Array)
    total += buf.length
    if (total > MAX_BODY_BYTES) {
      throw new ForumError(413, 'FORUM_PAYLOAD_TOO_LARGE', 'Request body exceeds 64 KiB.')
    }
    chunks.push(buf)
  }
  const raw = Buffer.concat(chunks).toString('utf8').trim()
  if (raw === '') return {}
  if (contentType !== 'application/json') {
    throw new ForumError(415, 'FORUM_JSON_REQUIRED', 'Request body must be application/json.')
  }
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch (cause) {
    throw new ForumError(400, 'FORUM_INVALID_BODY', 'Request body is not valid JSON.', { cause })
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw new ForumError(400, 'FORUM_INVALID_BODY', 'Request body must be a JSON object.')
  }
  return parsed as Record<string, unknown>
}

function safeDecodeSegment(raw: string): string {
  try {
    return decodeURIComponent(raw)
  } catch (cause) {
    throw new ForumError(400, 'FORUM_INVALID_ID', 'Invalid path segment.', { cause })
  }
}

/**
 * Register the owner-only `/werden/api/forum/*` bridge on the DSH webServer.
 *
 * Mirrors `packages/account/core/src/routes.ts`: DSH 0.3 WebServer admits
 * `auth: 'required'` routes and passes the selected Peer to the handler; only
 * `principal.kind === 'owner'` may call the bridge. The route handler never
 * forwards a Keycloak or Flarum token to the caller.
 */
export function registerForumRoutes(ctx: Context, service: ForumService, apiBase: string = FORUM_ROUTE_PREFIX): () => void {
  const webServer = ctx.get('webServer' as never) as WebServerLike | undefined
  const connection = ctx.get('connection' as never) as ConnectionLike | undefined
  if (!webServer || !connection) {
    // Host without webServer/connection (e.g. headless CLI) skips HTTP routes cleanly.
    return () => {}
  }

  const lifetime = new AbortController()
  const social = new ForumSocialService(service)

  const handler = async (req: IncomingMessage, res: ServerResponse, peer?: PeerLike): Promise<void> => {
    const close = new AbortController()
    res.once('close', () => close.abort())
    try {
      const admission = peer ? { peer } : connection.admit(req)
      if ('rejection' in admission || admission.peer.principal.kind !== 'owner') {
        sendJson(res, 'rejection' in admission ? admission.rejection : 403, {
          code: 'FORBIDDEN',
          message: 'Owner session required.',
        })
        return
      }
      const signal = AbortSignal.any([close.signal, lifetime.signal, admission.peer.signal])
      signal.throwIfAborted()

      const url = new URL(req.url ?? '/', 'http://localhost')
      if (!url.pathname.startsWith(apiBase)) {
        sendJson(res, 404, { code: 'FORUM_ROUTE_NOT_FOUND' })
        return
      }
      const route = url.pathname.slice(apiBase.length).replace(/\/+$/, '') || '/'
      const method = req.method ?? 'GET'

      if (method === 'GET' && route === '/bootstrap') {
        sendJson(res, 200, await service.bootstrap())
        return
      }

      if (method === 'POST' && route === '/session') {
        await readJsonBody(req)
        sendJson(res, 200, await service.startSession())
        return
      }

      if (method === 'POST' && route === '/logout') {
        await readJsonBody(req)
        sendJson(res, 200, await service.logout())
        return
      }

      if (method === 'GET' && route === '/me') {
        sendJson(res, 200, { user: await service.me() })
        return
      }

      if (method === 'GET' && route === '/tags') {
        sendJson(res, 200, await service.listTags())
        return
      }

      if (method === 'POST' && route === '/read') {
        const body = await readJsonBody(req)
        const input = parseMarkAllReadBody(body)
        sendJson(res, 200, await service.markAllRead(input))
        return
      }

      if (method === 'GET' && route === '/discussions') {
        const subscriptionParam = url.searchParams.get('subscription')
        const result = await service.listDiscussions({
          q: url.searchParams.get('q') ?? undefined,
          tag: url.searchParams.get('tag') ?? undefined,
          ...(subscriptionParam === 'following' ? { subscription: 'following' as const } : {}),
          offset: parsePositiveIntegerParam(url.searchParams.get('offset'), 0, 0, 1_000_000),
          limit: parsePositiveIntegerParam(url.searchParams.get('limit'), 20, 1, 50),
          sort: url.searchParams.get('sort') ?? undefined,
        })
        sendJson(res, 200, result)
        return
      }

      if (method === 'POST' && route === '/discussions') {
        const body = await readJsonBody(req)
        const input = parseCreateDiscussionBody(body)
        sendJson(res, 201, { discussion: await service.createDiscussion(input) })
        return
      }

      const discussionMatch = /^\/discussions\/([^/]+)$/.exec(route)
      if (discussionMatch !== null && method === 'GET') {
        const id = parsePositiveId(discussionMatch[1] ?? '')
        const limit = parsePositiveIntegerParam(url.searchParams.get('limit'), 30, 1, 50)
        sendJson(res, 200, await service.getDiscussion(id, { limit }))
        return
      }
      if (discussionMatch !== null && method === 'DELETE') {
        const id = parsePositiveId(discussionMatch[1] ?? '')
        await service.deleteDiscussion(id)
        sendJson(res, 200, { ok: true })
        return
      }
      if (discussionMatch !== null && method === 'PATCH') {
        const id = parsePositiveId(discussionMatch[1] ?? '')
        const body = await readJsonBody(req)
        const input = parseUpdateDiscussionBody(body)
        sendJson(res, 200, { discussion: await service.updateDiscussion(id, input) })
        return
      }

      const postsMatch = /^\/discussions\/([^/]+)\/posts$/.exec(route)
      if (postsMatch !== null && method === 'POST') {
        const id = parsePositiveId(postsMatch[1] ?? '')
        const body = await readJsonBody(req)
        const input = parseReplyBody(body)
        sendJson(res, 201, { post: await service.reply(id, input) })
        return
      }

      const readMatch = /^\/discussions\/([^/]+)\/read$/.exec(route)
      if (readMatch !== null && method === 'POST') {
        const id = parsePositiveId(readMatch[1] ?? '')
        const body = await readJsonBody(req)
        const input = parseReadBody(body)
        sendJson(res, 200, await service.markRead(id, input.lastReadPostNumber))
        return
      }

      const postMatch = /^\/posts\/([^/]+)$/.exec(route)
      if (postMatch !== null && method === 'PATCH') {
        const id = parsePositiveId(postMatch[1] ?? '')
        const body = await readJsonBody(req)
        const input = parseUpdatePostBody(body)
        sendJson(res, 200, { post: await service.updatePost(id, input.content) })
        return
      }
      if (postMatch !== null && method === 'DELETE') {
        const id = parsePositiveId(postMatch[1] ?? '')
        await service.deletePost(id)
        sendJson(res, 200, { ok: true })
        return
      }

      // ---- F3 social & notifications (append-only; no write cooldown) ----------------------

      const likeMatch = /^\/posts\/([^/]+)\/like$/.exec(route)
      if (likeMatch !== null && method === 'POST') {
        const id = parsePositiveId(likeMatch[1] ?? '')
        const input = parseLikeBody(await readJsonBody(req))
        sendJson(res, 200, await social.likePost(id, input))
        return
      }

      const flagMatch = /^\/posts\/([^/]+)\/flag$/.exec(route)
      if (flagMatch !== null && method === 'POST') {
        const id = parsePositiveId(flagMatch[1] ?? '')
        const input = parseFlagBody(await readJsonBody(req))
        sendJson(res, 200, await social.flagPost(id, input))
        return
      }

      if (method === 'GET' && route === '/notifications') {
        const offset = parsePositiveIntegerParam(url.searchParams.get('offset'), 0, 0, 1_000_000)
        const limit = parsePositiveIntegerParam(url.searchParams.get('limit'), 20, 1, 50)
        sendJson(res, 200, await social.notifications({ offset, limit }))
        return
      }

      if (method === 'POST' && route === '/notifications/read') {
        await readJsonBody(req)
        sendJson(res, 200, await social.markAllNotificationsRead())
        return
      }

      if (method === 'DELETE' && route === '/notifications') {
        sendJson(res, 200, await social.clearNotifications())
        return
      }

      const notificationReadMatch = /^\/notifications\/([^/]+)\/read$/.exec(route)
      if (notificationReadMatch !== null && method === 'POST') {
        const id = parseNotificationId(notificationReadMatch[1] ?? '')
        await readJsonBody(req)
        sendJson(res, 200, await social.markNotificationRead(id))
        return
      }

      if (method === 'GET' && route === '/users/search') {
        sendJson(res, 200, await social.searchUsers(url.searchParams.get('q') ?? ''))
        return
      }

      const userPostsMatch = /^\/users\/([^/]+)\/posts$/.exec(route)
      if (userPostsMatch !== null && method === 'GET') {
        const id = parsePositiveId(safeDecodeSegment(userPostsMatch[1] ?? ''))
        const offset = parsePositiveIntegerParam(url.searchParams.get('offset'), 0, 0, 1_000_000)
        const limit = parsePositiveIntegerParam(url.searchParams.get('limit'), 20, 1, 50)
        sendJson(res, 200, await social.userPosts(id, { offset, limit }))
        return
      }

      const userMatch = /^\/users\/([^/]+)$/.exec(route)
      if (userMatch !== null && method === 'GET') {
        sendJson(res, 200, await social.getUser(safeDecodeSegment(userMatch[1] ?? '')))
        return
      }

      sendJson(res, 404, { code: 'FORUM_ROUTE_NOT_FOUND' })
    } catch (error) {
      if (res.destroyed || res.writableEnded) return
      if (error instanceof ForumError) {
        const headers: Record<string, string> = {}
        if (error.status === 429 && error.retryAfterSeconds !== undefined) {
          headers['Retry-After'] = String(error.retryAfterSeconds)
        }
        sendJson(res, error.status, error.toJSON(), headers)
        return
      }
      sendJson(res, 500, { code: 'FORUM_INTERNAL_ERROR' })
    }
  }

  const unregister = webServer.register({ kind: 'prefix', path: apiBase, auth: 'required', handler })
  return () => {
    lifetime.abort()
    unregister()
  }
}
