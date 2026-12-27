/**
 * F3 social & notification operations on the owner-only forum bridge.
 *
 * Every operation is "validate → pass through to Flarum JSON:API → normalize DTO":
 * it does not add product state and never returns a Keycloak/Flarum token or an
 * upstream response body. All token handling stays in `ForumService.flarumFetch`.
 */
import { ForumError } from './errors.ts'
import {
  normalizePost,
  parseUserResponse,
  type ForumNotificationListDto,
  type ForumPostDto,
} from './dto.ts'
import {
  isPositiveForumId,
  normalizeNotificationList,
  normalizeUserPosts,
  normalizeUserSearch,
  parseFlagBody,
  parseLikeBody,
  parseNotificationId,
  parseUserLookup,
  type ForumFlagCreateInput,
  type ForumLikeInput,
  type ForumSocialPageInput,
  type ForumUserDetailDto,
  type ForumUserPostsDto,
  type ForumUserSearchDto,
} from './social-dto.ts'
import type { ForumService } from './service.ts'

const MAX_USER_SEARCH_LENGTH = 64
const USER_SEARCH_LIMIT = 5

function assertPostId(postId: number): number {
  if (!isPositiveForumId(postId)) throw new ForumError(400, 'FORUM_INVALID_ID', 'Invalid post id.')
  return postId
}

function assertUserId(userId: number): number {
  if (!isPositiveForumId(userId)) throw new ForumError(400, 'FORUM_INVALID_ID', 'Invalid user id.')
  return userId
}

function clampPage(page: ForumSocialPageInput): ForumSocialPageInput {
  const offset = Number.isFinite(page.offset) ? Math.max(0, Math.trunc(page.offset)) : 0
  const limit = Number.isFinite(page.limit) ? Math.min(50, Math.max(1, Math.trunc(page.limit))) : 20
  return { offset, limit }
}

export class ForumSocialService {
  readonly #forum: ForumService

  constructor(forum: ForumService) {
    this.#forum = forum
  }

  /**
   * Like / unlike a post (`POST /posts/:id/like`).
   *
   * Upstream: `PATCH /api/posts/{id}` with `attributes.isLiked` (flarum/likes 2.x
   * `PostResourceFields`: `isLiked` is write-only and idempotent), then re-read the
   * post with `include=likes,flags` to return `liked / likesCount / likers / flagged`.
   * Both `likes` and `flags` are includable post relations in Flarum 2.x; if the
   * deployment rejects the combined include we retry once with `include=likes`
   * (the flags-derived `flagged` then stays false until the next full read).
   * No write cooldown is applied here (only new posts/replies are throttled).
   */
  async likePost(postId: number, input: ForumLikeInput): Promise<{ readonly post: ForumPostDto }> {
    const id = assertPostId(postId)
    const parsed = parseLikeBody(input)
    await this.#forum.flarumFetch(`/api/posts/${id}`, {
      method: 'PATCH',
      data: { data: { type: 'posts', id: String(id), attributes: { isLiked: parsed.liked } } },
    })
    const currentUserId = await this.#forum.currentUserId()
    const json = await this.#readPostForSocial(id)
    return { post: normalizePost(json, currentUserId) }
  }

  async #readPostForSocial(postId: number): Promise<unknown> {
    try {
      return await this.#forum.flarumFetch(`/api/posts/${postId}`, { query: { include: 'likes,flags' } })
    } catch (cause) {
      // Flarum maps a rejected include to 400 -> the bridge maps 400 to 502 FORUM_UPSTREAM_ERROR.
      if (cause instanceof ForumError && cause.code === 'FORUM_UPSTREAM_ERROR') {
        return await this.#forum.flarumFetch(`/api/posts/${postId}`, { query: { include: 'likes' } })
      }
      throw cause
    }
  }

  /**
   * Flag a post (`POST /posts/:id/flag`).
   *
   * Upstream: `POST /api/flags` (flarum/flags 2.x `FlagResource` + `FlagPostModal`):
   * `reason` is `spam | off_topic | inappropriate | other` (sent as null for "other"),
   * `reasonDetail` carries the free-text detail, and the `post` relationship is required.
   * Withdrawing a flag is NOT exposed: `DELETE /api/posts/{id}/flags` asserts `viewFlags`
   * on the discussion (`DeleteFlagsHandler`), which regular members do not hold.
   */
  async flagPost(postId: number, input: ForumFlagCreateInput): Promise<{ readonly flagged: true }> {
    const id = assertPostId(postId)
    const parsed = parseFlagBody(input)
    await this.#forum.flarumFetch('/api/flags', {
      method: 'POST',
      data: {
        data: {
          type: 'flags',
          attributes: {
            reason: parsed.type === 'other' ? null : parsed.type,
            ...(parsed.reasonDetail !== undefined ? { reasonDetail: parsed.reasonDetail } : {}),
          },
          relationships: { post: { data: { type: 'posts', id: String(id) } } },
        },
      },
    })
    return { flagged: true }
  }

  /** `GET /api/notifications` (default include already carries fromUser/subject). */
  async notifications(page: ForumSocialPageInput): Promise<ForumNotificationListDto> {
    const { offset, limit } = clampPage(page)
    const json = await this.#forum.flarumFetch('/api/notifications', {
      query: { 'page[offset]': offset, 'page[limit]': limit },
    })
    return normalizeNotificationList(json, { offset, limit })
  }

  /** `PATCH /api/notifications/{id}` `{ isRead: true }`. */
  async markNotificationRead(id: string): Promise<{ readonly ok: true }> {
    const notificationId = parseNotificationId(id)
    await this.#forum.flarumFetch(`/api/notifications/${notificationId}`, {
      method: 'PATCH',
      data: { data: { type: 'notifications', id: notificationId, attributes: { isRead: true } } },
    })
    return { ok: true }
  }

  /** `POST /api/notifications/read` (mark all as read). */
  async markAllNotificationsRead(): Promise<{ readonly ok: true }> {
    await this.#forum.flarumFetch('/api/notifications/read', { method: 'POST', data: {} })
    return { ok: true }
  }

  /** `DELETE /api/notifications` (clear all). */
  async clearNotifications(): Promise<{ readonly ok: true }> {
    await this.#forum.flarumFetch('/api/notifications', { method: 'DELETE' })
    return { ok: true }
  }

  /**
   * `GET /users/search?q=` → upstream `GET /api/users?filter[q]=…&page[limit]=5`.
   * Short queries return an empty list without touching upstream. A guest/forbidden
   * upstream is surfaced as FORUM_FORBIDDEN so the shell can hide mention suggestions.
   */
  async searchUsers(query: string): Promise<ForumUserSearchDto> {
    const q = typeof query === 'string' ? query.trim().slice(0, MAX_USER_SEARCH_LENGTH) : ''
    if (q === '') return { users: [] }
    const json = await this.#forum.flarumFetch('/api/users', {
      query: { 'filter[q]': q, 'page[limit]': USER_SEARCH_LIMIT },
    })
    return normalizeUserSearch(json)
  }

  /**
   * `GET /users/:idOrUsername` → numeric ids use `GET /api/users/{id}` (anonymous 200 verified
   * 2026-12-27, `.ref/probe-w619-user15.json`); usernames use the same public user search
   * (`filter[q]`) and require an exact username match, 404 otherwise.
   */
  async getUser(idOrUsername: string | number): Promise<ForumUserDetailDto> {
    const lookup = parseUserLookup(String(idOrUsername))
    if (lookup.kind === 'id') {
      const json = await this.#forum.flarumFetch(`/api/users/${lookup.id}`)
      return { user: parseUserResponse(json) }
    }
    const json = await this.#forum.flarumFetch('/api/users', {
      query: { 'filter[q]': lookup.username, 'page[limit]': USER_SEARCH_LIMIT },
    })
    const users = normalizeUserSearch(json).users
    const wanted = lookup.username.toLowerCase()
    const match = users.find(user => user.username.toLowerCase() === wanted)
    if (match === undefined) throw new ForumError(404, 'FORUM_NOT_FOUND', 'The requested forum user was not found.')
    return { user: match }
  }

  /**
   * `GET /users/:id/posts` → `GET /api/posts?filter[user]=id&include=user,discussion`
   * (anonymous `/api/posts` 200 verified 2026-12-27; `include=discussion` carries titles).
   */
  async userPosts(userId: number, page: ForumSocialPageInput): Promise<ForumUserPostsDto> {
    const id = assertUserId(userId)
    const { offset, limit } = clampPage(page)
    const json = await this.#forum.flarumFetch('/api/posts', {
      query: {
        'filter[user]': id,
        'page[offset]': offset,
        'page[limit]': limit,
        sort: '-createdAt',
        include: 'user,discussion',
      },
    })
    return normalizeUserPosts(json, { offset, limit }, await this.#forum.currentUserId())
  }
}
