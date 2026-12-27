/**
 * F3 social & notification DTO helpers (forum shell).
 *
 * Appended alongside the frozen F1 DTOs; nothing here changes an F1 contract.
 * Every normalizer only maps upstream Flarum JSON:API payloads into renderer-safe
 * DTOs and never forwards upstream bodies, headers or tokens.
 */
import { ForumError } from './errors.ts'
import {
  normalizePost,
  parseUserResponse,
  userDto,
  type ForumNotificationDto,
  type ForumNotificationListDto,
  type ForumPostDto,
  type ForumUserDto,
} from './dto.ts'

export type ForumFlagReason = 'spam' | 'off_topic' | 'inappropriate' | 'other'

export interface ForumLikeInput {
  readonly liked: boolean
}

export interface ForumFlagCreateInput {
  readonly type: ForumFlagReason
  readonly reasonDetail?: string
}

export interface ForumUserSearchDto {
  readonly users: readonly ForumUserDto[]
}

export interface ForumUserDetailDto {
  readonly user: ForumUserDto
}

/** A post on the profile activity list; `discussion` is present when `include=discussion` returned its title. */
export interface ForumUserPostDto extends ForumPostDto {
  readonly discussion?: { readonly id: number; readonly title: string } | null
}

export interface ForumUserPostsDto {
  readonly items: readonly ForumUserPostDto[]
  readonly page: {
    readonly offset: number
    readonly limit: number
    readonly total: number | null
  }
}

export interface ForumSocialPageInput {
  readonly offset: number
  readonly limit: number
}

export type ForumUserLookup =
  | { readonly kind: 'id'; readonly id: number }
  | { readonly kind: 'username'; readonly username: string }

type JsonRecord = Record<string, unknown>

/** Flarum flags reasons (`FlagPostModal.flagReasons` in flarum/flags 2.x: off_topic / inappropriate / spam / other). */
export const FORUM_FLAG_REASONS: readonly ForumFlagReason[] = ['spam', 'off_topic', 'inappropriate', 'other']

const FLAG_REASON_SET: ReadonlySet<string> = new Set(FORUM_FLAG_REASONS)
const MAX_FLAG_DETAIL_LENGTH = 500
const MAX_USERNAME_LENGTH = 64

function isRecord(value: unknown): value is JsonRecord {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function str(value: unknown): string | null {
  return typeof value === 'string' ? value : null
}

function num(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value
  if (typeof value === 'string' && value.trim() !== '' && Number.isFinite(Number(value))) return Number(value)
  return null
}

function bool(value: unknown): boolean | null {
  return typeof value === 'boolean' ? value : null
}

function malformed(what: string): ForumError {
  return new ForumError(502, 'FORUM_UPSTREAM_MALFORMED', `The forum backend returned an unexpected ${what}.`)
}

function asRecord(value: unknown, what: string): JsonRecord {
  if (!isRecord(value)) throw malformed(what)
  return value
}

export function isPositiveForumId(value: number): boolean {
  return Number.isSafeInteger(value) && value > 0
}

/** `POST /posts/:id/like` body: `{ liked: boolean }`. */
export function parseLikeBody(body: unknown): ForumLikeInput {
  if (!isRecord(body)) throw new ForumError(400, 'FORUM_INVALID_BODY', 'Request body must be a JSON object.')
  if (typeof body.liked !== 'boolean') {
    throw new ForumError(400, 'FORUM_INVALID_BODY', 'liked must be a boolean.')
  }
  return { liked: body.liked }
}

/**
 * `POST /posts/:id/flag` body: `{ type, reasonDetail? }`.
 *
 * Flarum's flag create contract (flarum/flags 2.x `FlagResource` + `FlagPostModal`):
 * `attributes.reason` takes `spam|off_topic|inappropriate|other` (null for "other"),
 * `attributes.reasonDetail` is required when `reason` is null and max 500 chars here.
 */
export function parseFlagBody(body: unknown): ForumFlagCreateInput {
  if (!isRecord(body)) throw new ForumError(400, 'FORUM_INVALID_BODY', 'Request body must be a JSON object.')
  const rawType = body.type
  if (typeof rawType !== 'string' || !FLAG_REASON_SET.has(rawType)) {
    throw new ForumError(400, 'FORUM_INVALID_BODY', 'type must be spam, off_topic, inappropriate or other.')
  }
  const type = rawType as ForumFlagReason
  let detail: string | undefined
  if (body.reasonDetail !== undefined && body.reasonDetail !== null) {
    if (typeof body.reasonDetail !== 'string') {
      throw new ForumError(400, 'FORUM_INVALID_BODY', 'reasonDetail must be a string.')
    }
    const trimmed = body.reasonDetail.trim()
    if (trimmed.length > MAX_FLAG_DETAIL_LENGTH) {
      throw new ForumError(400, 'FORUM_INVALID_BODY', 'reasonDetail must be at most 500 characters.')
    }
    if (trimmed !== '') detail = trimmed
  }
  if (type === 'other' && detail === undefined) {
    throw new ForumError(400, 'FORUM_INVALID_FLAG_REASON', 'reasonDetail is required when type is "other".')
  }
  return { type, ...(detail !== undefined ? { reasonDetail: detail } : {}) }
}

/** Notification ids are upstream numeric ids; never let a path-like value through. */
export function parseNotificationId(raw: string): string {
  const id = raw.trim()
  if (!/^\d{1,20}$/.test(id)) throw new ForumError(400, 'FORUM_INVALID_ID', 'Invalid notification id.')
  return id
}

/** A numeric id is fetched via `/api/users/{id}`; any other safe slug is looked up by `filter[q]`. */
export function parseUserLookup(raw: string): ForumUserLookup {
  const value = raw.trim()
  if (/^\d{1,20}$/.test(value)) {
    const id = Number(value)
    if (isPositiveForumId(id)) return { kind: 'id', id }
  }
  if (/^[A-Za-z0-9_.-]{1,64}$/.test(value)) return { kind: 'username', username: value.slice(0, MAX_USERNAME_LENGTH) }
  throw new ForumError(400, 'FORUM_INVALID_ID', 'Invalid user identifier.')
}

function includedUsers(json: JsonRecord): Map<string, JsonRecord> {
  const users = new Map<string, JsonRecord>()
  const included = Array.isArray(json.included) ? json.included : []
  for (const raw of included) {
    if (isRecord(raw) && raw.type === 'users' && raw.id !== undefined) users.set(String(raw.id), raw)
  }
  return users
}

function userFromRelationship(node: JsonRecord, key: string, users: ReadonlyMap<string, JsonRecord>): ForumUserDto | null {
  const relationships = isRecord(node.relationships) ? node.relationships : null
  if (relationships === null) return null
  const relation = relationships[key]
  if (!isRecord(relation)) return null
  const data = relation.data
  if (!isRecord(data) || data.id === undefined) return null
  const included = users.get(String(data.id))
  return included ? userDto(included) : null
}

/**
 * Normalize `GET /api/notifications`.
 *
 * Only the already-frozen notification DTO fields leave the bridge: `content` stays an opaque
 * object for numeric ids, and no upstream-rendered text is copied into a renderer text field.
 */
export function normalizeNotificationList(json: unknown, page: ForumSocialPageInput): ForumNotificationListDto {
  const body = asRecord(json, 'notification list')
  if (!Array.isArray(body.data)) throw malformed('notification list data')
  const users = includedUsers(body)
  const items: ForumNotificationDto[] = []
  for (const raw of body.data) {
    if (!isRecord(raw)) continue
    if (raw.id === undefined) throw malformed('notification id')
    const attributes = isRecord(raw.attributes) ? raw.attributes : {}
    const relationships = isRecord(raw.relationships) ? raw.relationships : {}
    const subjectRelation = isRecord(relationships.subject) ? relationships.subject : null
    const subjectData = subjectRelation !== null && isRecord(subjectRelation.data) ? subjectRelation.data : null
    let subjectType: 'posts' | 'discussions' | null = null
    let subjectId: string | null = null
    if (subjectData !== null && subjectData.id !== undefined && typeof subjectData.type === 'string') {
      if (subjectData.type === 'posts' || subjectData.type === 'discussions') subjectType = subjectData.type
      subjectId = String(subjectData.id)
    }
    items.push({
      id: String(raw.id),
      contentType: str(attributes.contentType) ?? '',
      content: isRecord(attributes.content) ? attributes.content : {},
      createdAt: str(attributes.createdAt),
      isRead: bool(attributes.isRead) ?? false,
      fromUser: userFromRelationship(raw, 'fromUser', users),
      subjectType,
      subjectId,
    })
  }
  const meta = isRecord(body.meta) ? body.meta : {}
  const pageMeta = isRecord(meta.page) ? meta.page : {}
  return {
    items,
    page: { offset: page.offset, limit: page.limit, total: num(pageMeta.total) ?? null },
  }
}

/** Normalize `GET /api/users` (search and username lookup share the same JSON:API list shape). */
export function normalizeUserSearch(json: unknown): ForumUserSearchDto {
  const body = asRecord(json, 'user list')
  if (!Array.isArray(body.data)) throw malformed('user list data')
  const users: ForumUserDto[] = []
  for (const raw of body.data) {
    if (!isRecord(raw) || raw.type !== 'users') continue
    users.push(userDto(raw))
  }
  return { users }
}

/**
 * Normalize `GET /api/posts?filter[user]=…&include=user,discussion` for the profile activity list.
 * Reuses the F1 post normalizer for every item and attaches the included discussion title when present.
 */
export function normalizeUserPosts(json: unknown, page: ForumSocialPageInput, currentUserId: number | null = null): ForumUserPostsDto {
  const body = asRecord(json, 'post list')
  if (!Array.isArray(body.data)) throw malformed('post list data')
  const included = Array.isArray(body.included) ? body.included : []
  const discussionTitles = new Map<string, string>()
  for (const raw of included) {
    if (isRecord(raw) && raw.type === 'discussions' && raw.id !== undefined) {
      const attributes = isRecord(raw.attributes) ? raw.attributes : {}
      discussionTitles.set(String(raw.id), str(attributes.title) ?? '')
    }
  }
  const items: ForumUserPostDto[] = []
  for (const raw of body.data) {
    if (!isRecord(raw)) continue
    const post = normalizePost({ data: raw, included }, currentUserId)
    const relationships = isRecord(raw.relationships) ? raw.relationships : {}
    const discussionRelation = isRecord(relationships.discussion) ? relationships.discussion : null
    const discussionData = discussionRelation !== null && isRecord(discussionRelation.data) ? discussionRelation.data : null
    let discussion: { readonly id: number; readonly title: string } | null = null
    if (discussionData !== null && discussionData.id !== undefined) {
      const id = num(discussionData.id)
      if (id !== null) discussion = { id, title: discussionTitles.get(String(discussionData.id)) ?? '' }
    }
    items.push({ ...post, discussion })
  }
  const meta = isRecord(body.meta) ? body.meta : {}
  const pageMeta = isRecord(meta.page) ? meta.page : {}
  return {
    items,
    page: { offset: page.offset, limit: page.limit, total: num(pageMeta.total) ?? null },
  }
}

export { parseUserResponse }
