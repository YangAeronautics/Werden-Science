import { ForumError } from './errors.ts'

/** Renderer-facing DTOs. None of them contains a Keycloak or Flarum token. */
export interface ForumUserDto {
  readonly id: number
  readonly username: string
  readonly displayName: string
  readonly avatarUrl: string | null
}

export interface ForumTagDto {
  readonly id: number
  readonly name: string
  readonly slug: string
}

export interface ForumDiscussionDto {
  readonly id: number
  readonly title: string
  readonly slug: string
  readonly commentCount: number
  readonly participantCount: number | null
  readonly createdAt: string | null
  readonly lastPostedAt: string | null
  readonly lastPostNumber: number | null
  readonly author: ForumUserDto | null
  readonly tags: readonly ForumTagDto[]
  readonly canReply: boolean | null
  readonly canRename: boolean | null
  readonly canDelete: boolean | null
  readonly canHide: boolean | null
}

export interface ForumPostDto {
  readonly id: number
  readonly number: number | null
  readonly contentType: string
  readonly contentHtml: string | null
  readonly createdAt: string | null
  readonly editedAt: string | null
  readonly canEdit: boolean | null
  readonly canDelete: boolean | null
  readonly canHide: boolean | null
  readonly author: ForumUserDto | null
  readonly isHidden: boolean | null
}

export interface ForumDiscussionListDto {
  readonly items: readonly ForumDiscussionDto[]
  readonly page: {
    readonly offset: number
    readonly limit: number
    readonly next: string | null
    readonly prev: string | null
    readonly total: number | null
  }
}

export interface ForumDiscussionDetailDto {
  readonly discussion: ForumDiscussionDto
  readonly posts: readonly ForumPostDto[]
  readonly postsPage: { readonly next: string | null }
}

export interface ForumBootstrapDto {
  readonly enabled: true
  readonly apiBase: string
  readonly authenticated: boolean
  readonly user: ForumUserDto | null
}

export interface ForumSessionResultDto {
  readonly authenticated: true
  readonly user: ForumUserDto | null
  readonly expiresIn: number | null
  readonly account?: string
}

export interface ForumLogoutResultDto {
  readonly ok: true
  readonly revoked: number
  readonly mode: 'keycloak' | 'flarum-token' | 'none'
}

export interface ForumCreateDiscussionInput {
  readonly title: string
  readonly content: string
  readonly tagIds: readonly number[]
}

export interface ForumReplyInput {
  readonly content: string
}

/** Internal result of a token exchange; `token` must stay host-side. */
export interface ForumExchangeResult {
  readonly token: string
  readonly user: ForumUserDto | null
  readonly expiresIn: number | null
  readonly account?: string
}

const MAX_TITLE_LENGTH = 80
const MIN_TITLE_LENGTH = 3
const MAX_CONTENT_LENGTH = 63_000
const MAX_TAG_IDS = 20

type JsonRecord = Record<string, unknown>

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

interface IncludedIndex {
  readonly users: Map<string, JsonRecord>
  readonly tags: Map<string, JsonRecord>
}

function indexIncluded(json: JsonRecord): IncludedIndex {
  const users = new Map<string, JsonRecord>()
  const tags = new Map<string, JsonRecord>()
  const included = Array.isArray(json.included) ? json.included : []
  for (const raw of included) {
    if (!isRecord(raw) || typeof raw.type !== 'string' || raw.id === undefined) continue
    const key = String(raw.id)
    if (raw.type === 'users') users.set(key, raw)
    else if (raw.type === 'tags') tags.set(key, raw)
  }
  return { users, tags }
}

function userDto(node: JsonRecord): ForumUserDto {
  const attributes = isRecord(node.attributes) ? node.attributes : {}
  const id = num(node.id)
  if (id === null) throw malformed('user id')
  const avatar = str(attributes.avatarUrl)
  const nickname = str(attributes.nickname)
  const displayName = str(attributes.displayName)
  return {
    id,
    username: str(attributes.username) ?? '',
    displayName: nickname ?? displayName ?? str(attributes.username) ?? '',
    avatarUrl: avatar !== null && avatar !== '' ? avatar : null,
  }
}

/** Adapter/probe user payloads are plain DTOs (not JSON:API resources). */
function plainUserDto(value: unknown): ForumUserDto {
  const node = asRecord(value, 'user')
  const id = num(node.id)
  if (id === null) throw malformed('user id')
  const username = str(node.username) ?? ''
  const avatar = str(node.avatarUrl)
  return {
    id,
    username,
    displayName: str(node.nickname) ?? str(node.displayName) ?? username,
    avatarUrl: avatar !== null && avatar !== '' ? avatar : null,
  }
}

function referencedUser(index: IncludedIndex, relationships: unknown, key: string): ForumUserDto | null {
  if (!isRecord(relationships)) return null
  const relation = relationships[key]
  if (!isRecord(relation) || !isRecord(relation.data)) return null
  const node = index.users.get(String(relation.data.id))
  return node ? userDto(node) : null
}

function referencedTags(index: IncludedIndex, relationships: unknown): ForumTagDto[] {
  if (!isRecord(relationships) || !isRecord(relationships.tags) || !Array.isArray(relationships.tags.data)) return []
  const result: ForumTagDto[] = []
  for (const raw of relationships.tags.data) {
    if (!isRecord(raw)) continue
    const node = index.tags.get(String(raw.id))
    if (!node) continue
    const id = num(node.id)
    if (id === null) continue
    const attributes = isRecord(node.attributes) ? node.attributes : {}
    result.push({ id, name: str(attributes.name) ?? '', slug: str(attributes.slug) ?? '' })
  }
  return result
}

function normalizeDiscussionNode(item: unknown, index: IncludedIndex): ForumDiscussionDto {
  const node = asRecord(item, 'discussion')
  const id = num(node.id)
  if (id === null) throw malformed('discussion id')
  const attributes = asRecord(node.attributes, 'discussion attributes')
  return {
    id,
    title: str(attributes.title) ?? '',
    slug: str(attributes.slug) ?? '',
    commentCount: num(attributes.commentCount) ?? 0,
    participantCount: num(attributes.participantCount),
    createdAt: str(attributes.createdAt),
    lastPostedAt: str(attributes.lastPostedAt),
    lastPostNumber: num(attributes.lastPostNumber),
    author: referencedUser(index, node.relationships, 'user'),
    tags: referencedTags(index, node.relationships),
    canReply: bool(attributes.canReply),
    canRename: bool(attributes.canRename),
    canDelete: bool(attributes.canDelete),
    canHide: bool(attributes.canHide),
  }
}

function normalizePostNode(item: unknown, index: IncludedIndex): ForumPostDto {
  const node = asRecord(item, 'post')
  const id = num(node.id)
  if (id === null) throw malformed('post id')
  const attributes = asRecord(node.attributes, 'post attributes')
  return {
    id,
    number: num(attributes.number),
    contentType: str(attributes.contentType) ?? 'comment',
    contentHtml: str(attributes.contentHtml),
    createdAt: str(attributes.createdAt),
    editedAt: str(attributes.editedAt),
    canEdit: bool(attributes.canEdit),
    canDelete: bool(attributes.canDelete),
    canHide: bool(attributes.canHide),
    author: referencedUser(index, node.relationships, 'user'),
    isHidden: bool(attributes.isHidden),
  }
}

function nextLink(json: JsonRecord): string | null {
  const links = isRecord(json.links) ? json.links : {}
  return str(links.next)
}

function prevLink(json: JsonRecord): string | null {
  const links = isRecord(json.links) ? json.links : {}
  return str(links.prev)
}

export function parseForumSessionResponse(json: unknown): ForumExchangeResult {
  const body = asRecord(json, 'session response')
  const token = str(body.token)
  if (token === null || token.length < 16 || token.length > 512) throw malformed('session token')
  const user: ForumUserDto | null = body.user === null || body.user === undefined ? null : plainUserDto(body.user)
  const expiresIn = num(body.expiresIn)
  const account = str(body.account) ?? undefined
  return { token, user, expiresIn, ...(account !== undefined ? { account } : {}) }
}

export function parseUserProbeResponse(json: unknown): ForumUserDto {
  const body = asRecord(json, 'user probe response')
  return plainUserDto(body.user)
}

export function parseUserResponse(json: unknown): ForumUserDto {
  const body = asRecord(json, 'user response')
  return userDto(asRecord(body.data, 'user resource'))
}

export function normalizeDiscussionList(json: unknown, page: { readonly offset: number; readonly limit: number }): ForumDiscussionListDto {
  const body = asRecord(json, 'discussion list')
  if (!Array.isArray(body.data)) throw malformed('discussion list data')
  const index = indexIncluded(body)
  const meta = isRecord(body.meta) ? body.meta : {}
  return {
    items: body.data.map((item) => normalizeDiscussionNode(item, index)),
    page: {
      offset: page.offset,
      limit: page.limit,
      next: nextLink(body),
      prev: prevLink(body),
      total: num(meta.total),
    },
  }
}

export function normalizeDiscussion(json: unknown): ForumDiscussionDto {
  const body = asRecord(json, 'discussion')
  return normalizeDiscussionNode(body.data, indexIncluded(body))
}

export function normalizeDiscussionDetail(discussionJson: unknown, postsJson: unknown): ForumDiscussionDetailDto {
  const discussion = normalizeDiscussion(discussionJson)
  const postsBody = asRecord(postsJson, 'post list')
  if (!Array.isArray(postsBody.data)) throw malformed('post list data')
  const index = indexIncluded(postsBody)
  return {
    discussion,
    posts: postsBody.data.map((item) => normalizePostNode(item, index)),
    postsPage: { next: nextLink(postsBody) },
  }
}

export function normalizePost(json: unknown): ForumPostDto {
  const body = asRecord(json, 'post')
  return normalizePostNode(body.data, indexIncluded(body))
}

function integerArray(value: unknown): number[] {
  if (!Array.isArray(value)) return []
  const ids: number[] = []
  for (const raw of value) {
    const id = num(raw)
    if (id !== null && Number.isSafeInteger(id) && id > 0 && !ids.includes(id)) ids.push(id)
  }
  return ids.slice(0, MAX_TAG_IDS)
}

/** Validate the renderer's POST /discussions body before it reaches Flarum. */
export function parseCreateDiscussionBody(body: unknown): ForumCreateDiscussionInput {
  if (!isRecord(body)) throw new ForumError(400, 'FORUM_INVALID_BODY', 'Request body must be a JSON object.')
  const rawTitle = body.title
  const rawContent = body.content
  if (typeof rawTitle !== 'string') throw new ForumError(400, 'FORUM_INVALID_TITLE', 'title must be a string.')
  const title = rawTitle.trim()
  if (title.length < MIN_TITLE_LENGTH || title.length > MAX_TITLE_LENGTH) {
    throw new ForumError(400, 'FORUM_INVALID_TITLE', `title must be ${MIN_TITLE_LENGTH}-${MAX_TITLE_LENGTH} characters.`)
  }
  if (typeof rawContent !== 'string' || rawContent.trim() === '') {
    throw new ForumError(400, 'FORUM_INVALID_CONTENT', 'content must be a non-empty string.')
  }
  if (rawContent.length > MAX_CONTENT_LENGTH) {
    throw new ForumError(400, 'FORUM_INVALID_CONTENT', 'content is too long.')
  }
  return { title, content: rawContent, tagIds: integerArray(body.tagIds) }
}

/** Validate the renderer's POST /discussions/:id/posts body. */
export function parseReplyBody(body: unknown): ForumReplyInput {
  if (!isRecord(body)) throw new ForumError(400, 'FORUM_INVALID_BODY', 'Request body must be a JSON object.')
  const rawContent = body.content
  if (typeof rawContent !== 'string' || rawContent.trim() === '') {
    throw new ForumError(400, 'FORUM_INVALID_CONTENT', 'content must be a non-empty string.')
  }
  if (rawContent.length > MAX_CONTENT_LENGTH) {
    throw new ForumError(400, 'FORUM_INVALID_CONTENT', 'content is too long.')
  }
  return { content: rawContent }
}

export function parsePositiveId(value: string): number {
  const id = Number(value)
  if (!Number.isSafeInteger(id) || id <= 0) throw new ForumError(400, 'FORUM_INVALID_ID', 'Invalid discussion id.')
  return id
}

export function parsePositiveIntegerParam(value: string | null, fallback: number, min: number, max: number): number {
  if (value === null || value.trim() === '') return fallback
  const parsed = Number(value)
  if (!Number.isFinite(parsed)) return fallback
  return Math.min(Math.max(Math.trunc(parsed), min), max)
}

/** Whitelist sort keys accepted by the bridge. */
export const ALLOWED_FORUM_SORTS: ReadonlySet<string> = new Set([
  '-lastPostedAt',
  '-commentCount',
  '-createdAt',
  'lastPostedAt',
  'commentCount',
  'createdAt',
])

export function isJsonObject(value: unknown): value is JsonRecord {
  return isRecord(value)
}
