/**
 * Forum shell HTTP client. Every call goes through the owner-only host bridge
 * (`/werden/api/forum/*`, `hub-http.ts` request). The renderer never reads or
 * stores a Keycloak or Flarum token.
 */
import { request } from '../hub-http.ts'
import type {
  ForumBootstrapDto,
  ForumDiscussionDetailDto,
  ForumDiscussionDto,
  ForumDiscussionListDto,
  ForumFlagInput,
  ForumLogoutDto,
  ForumNotificationListDto,
  ForumPostDto,
  ForumSessionDto,
  ForumSubscription,
  ForumTagListDto,
  ForumUserDto,
  ForumUserPostsDto,
} from './forum-types.ts'

export interface ForumClientError {
  readonly code: string
  readonly message: string
  readonly status: number
  readonly retryAfterSeconds?: number
}

export function isForumClientError(value: unknown): value is ForumClientError {
  return typeof value === 'object' && value !== null
    && typeof (value as { code?: unknown }).code === 'string'
    && typeof (value as { status?: unknown }).status === 'number'
}

function toForumClientError(error: unknown): ForumClientError {
  if (isForumClientError(error)) return error
  const record = (typeof error === 'object' && error !== null ? error : {}) as { code?: unknown; status?: unknown; retryAfterSeconds?: unknown; message?: unknown }
  const status = typeof record.status === 'number' ? record.status : 0
  const code = typeof record.code === 'string' ? record.code : status === 0 ? 'FORUM_OFFLINE' : 'FORUM_UNKNOWN'
  const retryAfterSeconds = typeof record.retryAfterSeconds === 'number' && Number.isFinite(record.retryAfterSeconds) ? record.retryAfterSeconds : undefined
  return {
    code,
    status,
    message: typeof record.message === 'string' ? record.message : '社区论坛暂时不可用',
    ...(retryAfterSeconds !== undefined ? { retryAfterSeconds } : {}),
  }
}

/** Chinese UI copy for a bridge/network error. Never echoes upstream detail or tokens. */
export function forumErrorMessage(error: unknown): string {
  const normalized = toForumClientError(error)
  switch (normalized.code) {
    case 'FORUM_NOT_AUTHENTICATED':
    case 'FORUM_CREDENTIALS_UNAVAILABLE':
    case 'FORUM_REAUTH_REQUIRED':
      return '请先登录科研账号'
    case 'FORUM_RATE_LIMITED':
      return normalized.retryAfterSeconds !== undefined
        ? `操作太频繁，请 ${normalized.retryAfterSeconds} 秒后再试`
        : '操作太频繁，请稍后再试'
    case 'FORUM_INVALID_TITLE':
      return '标题需为 3–80 个字符'
    case 'FORUM_INVALID_CONTENT':
      return '正文不能为空，且不超过 63000 字'
    case 'FORUM_INVALID_TAGS':
      return '标签选择不符合要求'
    case 'FORUM_INVALID_FLAG_REASON':
      return '请填写举报说明'
    case 'FORUM_INVALID_READ_POSITION':
      return '已读位置无效'
    case 'FORUM_NOT_FOUND':
      return '内容不存在或已被删除'
    case 'FORUM_FORBIDDEN':
      return '没有权限执行该操作'
    case 'FORUM_CONFLICT':
    case 'FORUM_ACCOUNT_CONFLICT':
      return '该邮箱已注册论坛账号，请使用原科研账号登录'
    case 'FORUM_ACCOUNT_NOT_LINKED':
      return '当前科研账号尚未开通论坛身份，请先完成论坛登录'
    case 'FORUM_UPSTREAM_UNREACHABLE':
    case 'FORUM_UPSTREAM_UNAVAILABLE':
    case 'FORUM_UPSTREAM_ERROR':
    case 'FORUM_UPSTREAM_MALFORMED':
      return '论坛服务暂时不可用，请稍后重试'
    case 'FORUM_OFFLINE':
      return '网络已断开，请检查网络后重试'
    default:
      return normalized.status === 0 ? '网络已断开，请检查网络后重试' : '社区论坛暂时不可用，请稍后重试'
  }
}

function query(params: Readonly<Record<string, string | number | boolean | undefined>>): string {
  const search = new URLSearchParams()
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined || value === '' || value === false) continue
    search.set(key, String(value))
  }
  const text = search.toString()
  return text === '' ? '' : `?${text}`
}

async function call<T>(route: string, init?: { body?: unknown; method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'; signal?: AbortSignal | undefined }): Promise<T> {
  try {
    return await request<T>(route, init?.body, init?.signal, init?.method)
  } catch (error) {
    throw toForumClientError(error)
  }
}

export interface ForumListQuery {
  readonly q?: string
  readonly tag?: string
  readonly subscription?: 'following'
  readonly offset?: number
  readonly limit?: number
  readonly sort?: string
}

export const forumHttp = {
  bootstrap: (signal?: AbortSignal) => call<ForumBootstrapDto>('forum/bootstrap', { signal }),
  tags: (signal?: AbortSignal) => call<ForumTagListDto>('forum/tags', { signal }),
  discussions: (params: ForumListQuery = {}, signal?: AbortSignal) =>
    call<ForumDiscussionListDto>(`forum/discussions${query({
      q: params.q,
      tag: params.tag,
      subscription: params.subscription,
      offset: params.offset,
      limit: params.limit,
      sort: params.sort,
    })}`, { signal }),
  discussion: (id: number, params: { limit?: number } = {}, signal?: AbortSignal) =>
    call<ForumDiscussionDetailDto>(`forum/discussions/${id}${query({ limit: params.limit })}`, { signal }),
  createDiscussion: (input: { title: string; content: string; tagIds: number[] }) =>
    call<{ discussion: ForumDiscussionDto }>('forum/discussions', { body: input, method: 'POST' }),
  reply: (id: number, input: { content: string }) =>
    call<{ post: ForumPostDto }>(`forum/discussions/${id}/posts`, { body: input, method: 'POST' }),
  deleteDiscussion: (id: number) => call<{ ok: true }>(`forum/discussions/${id}`, { method: 'DELETE' }),
  updateDiscussion: (id: number, patch: { title?: string; tagIds?: number[]; subscription?: ForumSubscription }) =>
    call<{ discussion: ForumDiscussionDto }>(`forum/discussions/${id}`, { body: patch, method: 'PATCH' }),
  markRead: (id: number, lastReadPostNumber: number) =>
    call<{ ok: true; discussion?: ForumDiscussionDto }>(`forum/discussions/${id}/read`, { body: { lastReadPostNumber }, method: 'POST' }),
  markAllRead: (filter: { tag?: string; q?: string; subscription?: 'following' } = {}) =>
    call<{ ok: true }>('forum/read', { body: filter, method: 'POST' }),
  updatePost: (id: number, input: { content: string }) =>
    call<{ post: ForumPostDto }>(`forum/posts/${id}`, { body: input, method: 'PATCH' }),
  deletePost: (id: number) => call<{ ok: true }>(`forum/posts/${id}`, { method: 'DELETE' }),
  likePost: (id: number, liked: boolean) =>
    call<{ post: ForumPostDto }>(`forum/posts/${id}/like`, { body: { liked }, method: 'POST' }),
  flagPost: (id: number, input: ForumFlagInput) =>
    call<{ flagged: true }>(`forum/posts/${id}/flag`, { body: input, method: 'POST' }),
  unflagPost: (id: number) => call<{ ok: true }>(`forum/posts/${id}/flag`, { method: 'DELETE' }),
  notifications: (params: { offset?: number; limit?: number } = {}, signal?: AbortSignal) =>
    call<ForumNotificationListDto>(`forum/notifications${query({ offset: params.offset, limit: params.limit })}`, { signal }),
  markNotificationRead: (id: string) =>
    call<{ ok: true }>(`forum/notifications/${encodeURIComponent(id)}/read`, { body: {}, method: 'POST' }),
  markAllNotificationsRead: () => call<{ ok: true }>('forum/notifications/read', { body: {}, method: 'POST' }),
  clearNotifications: () => call<{ ok: true }>('forum/notifications', { method: 'DELETE' }),
  user: (idOrUsername: string | number, signal?: AbortSignal) =>
    call<{ user: ForumUserDto }>(`forum/users/${encodeURIComponent(String(idOrUsername))}`, { signal }),
  userPosts: (id: number, params: { offset?: number; limit?: number } = {}, signal?: AbortSignal) =>
    call<ForumUserPostsDto>(`forum/users/${id}/posts${query({ offset: params.offset, limit: params.limit })}`, { signal }),
  searchUsers: (q: string, signal?: AbortSignal) =>
    call<{ users: ForumUserDto[] }>(`forum/users/search${query({ q })}`, { signal }),
  session: () => call<ForumSessionDto>('forum/session', { body: {}, method: 'POST' }),
  logout: () => call<ForumLogoutDto>('forum/logout', { body: {}, method: 'POST' }),
  me: (signal?: AbortSignal) => call<{ user: ForumUserDto }>('forum/me', { signal }),
}

export type ForumHttp = typeof forumHttp
