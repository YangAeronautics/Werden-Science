import { ForumError } from './errors.ts'

/** Renderer-facing DTOs. None of them contains a Keycloak or Flarum token. */
export interface ForumUserDto {
  readonly id: number
  readonly username: string
  readonly displayName: string
  readonly avatarUrl: string | null
  readonly slug?: string | null | undefined
  readonly joinTime?: string | null | undefined
  readonly commentCount?: number | undefined
  readonly discussionCount?: number | undefined
  readonly usesDefaultAvatar?: boolean | undefined
}

export interface ForumTagDto {
  readonly id: number
  readonly name: string
  readonly slug: string
  readonly color: string | null
  readonly icon: string | null
  readonly isPrimary: boolean
  readonly isHidden: boolean
  readonly discussionCount: number
  readonly description: string | null
  readonly position?: number | null | undefined
  /** Flarum tag permission for the current actor (`tag{id}.startDiscussion`): may start a discussion with this tag. */
  readonly canStartDiscussion: boolean
  /** Flarum tag permission for the current actor: may add this tag to an existing discussion. */
  readonly canAddToDiscussion: boolean
}

export type ForumSubscription = 'follow' | 'ignore' | null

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
  // F1 (forum shell): read-only list/detail facts.
  readonly isSticky: boolean
  readonly isLocked: boolean
  readonly isApproved: boolean
  readonly canTag: boolean | null
  readonly excerpt: string | null
  readonly subscription: ForumSubscription
  readonly lastReadPostNumber: number | null
  readonly lastReadAt: string | null
}

export interface ForumPostDto {
  readonly id: number
  readonly number: number | null
  readonly contentType: string
  readonly contentHtml: string | null
  /** Raw Markdown source for editing when the actor may edit (Flarum exposes it only to editors). */
  readonly rawContent: string | null
  readonly createdAt: string | null
  readonly editedAt: string | null
  readonly canEdit: boolean | null
  readonly canDelete: boolean | null
  readonly canHide: boolean | null
  readonly author: ForumUserDto | null
  readonly isHidden: boolean | null
  // F1/F3 (forum shell): engagement + moderation status (display only).
  readonly isApproved: boolean
  readonly canLike: boolean
  readonly canFlag: boolean
  readonly canApprove: boolean
  readonly mentionedByCount: number
  readonly renderFailed: boolean
  readonly likesCount: number
  readonly liked: boolean
  readonly likers: readonly ForumUserDto[]
  readonly flagged: boolean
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

export interface ForumRulesDto {
  readonly minPrimaryTags: number
  readonly maxPrimaryTags: number
  readonly minSecondaryTags: number
  readonly maxSecondaryTags: number
  readonly searchMinLength: number
  readonly displayNameDriver: string | null
  readonly allowUsernameMentionFormat: boolean
  readonly canSearchUsers: boolean
  readonly canStartDiscussion: boolean
}

export interface ForumWelcomeDto {
  readonly title: string
  readonly message: string
}

export interface ForumBootstrapDto {
  readonly enabled: true
  readonly apiBase: string
  readonly authenticated: boolean
  readonly user: ForumUserDto | null
  readonly welcome: ForumWelcomeDto | null
  readonly rules: ForumRulesDto | null
  readonly guestNotice: string | null
  readonly logoUrl: string | null
  readonly logoDarkModeUrl: string | null
}

export interface ForumTagListDto {
  readonly items: readonly ForumTagDto[]
}

export interface ForumNotificationDto {
  readonly id: string
  readonly contentType: string
  readonly content: Readonly<Record<string, unknown>>
  readonly createdAt: string | null
  readonly isRead: boolean
  readonly fromUser: ForumUserDto | null
  readonly subjectType: 'posts' | 'discussions' | null
  readonly subjectId: string | null
}

export interface ForumNotificationListDto {
  readonly items: readonly ForumNotificationDto[]
  readonly page: {
    readonly offset: number
    readonly limit: number
    readonly total: number | null
  }
}

export interface ForumReadInput {
  readonly lastReadPostNumber: number
}

export interface ForumMarkAllReadInput {
  readonly tag?: string
  readonly q?: string
  readonly subscription?: 'following'
}

export interface ForumUpdateDiscussionInput {
  readonly title?: string
  readonly tagIds?: readonly number[]
  readonly subscription?: ForumSubscription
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
  readonly flags: Map<string, JsonRecord>
}

function indexIncluded(json: JsonRecord): IncludedIndex {
  const users = new Map<string, JsonRecord>()
  const tags = new Map<string, JsonRecord>()
  const flags = new Map<string, JsonRecord>()
  const included = Array.isArray(json.included) ? json.included : []
  for (const raw of included) {
    if (!isRecord(raw) || typeof raw.type !== 'string' || raw.id === undefined) continue
    const key = String(raw.id)
    if (raw.type === 'users') users.set(key, raw)
    else if (raw.type === 'tags') tags.set(key, raw)
    else if (raw.type === 'flags') flags.set(key, raw)
  }
  return { users, tags, flags }
}

export function userDto(node: JsonRecord): ForumUserDto {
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
    slug: str(attributes.slug),
    joinTime: str(attributes.joinTime),
    commentCount: num(attributes.commentCount) ?? undefined,
    discussionCount: num(attributes.discussionCount) ?? undefined,
    usesDefaultAvatar: bool(attributes.usesDefaultAvatar) ?? undefined,
  }
}

/** Accept only a plain hex colour from Flarum tags; anything else falls back to null. */
function tagColor(value: unknown): string | null {
  const raw = str(value)
  return raw !== null && /^#[0-9a-fA-F]{3,8}$/.test(raw) ? raw : null
}

function tagDto(node: JsonRecord): ForumTagDto | null {
  const id = num(node.id)
  if (id === null) return null
  const attributes = isRecord(node.attributes) ? node.attributes : {}
  const description = str(attributes.description)
  return {
    id,
    name: str(attributes.name) ?? '',
    slug: str(attributes.slug) ?? '',
    color: tagColor(attributes.color),
    icon: str(attributes.icon),
    isPrimary: bool(attributes.isPrimary) ?? false,
    isHidden: bool(attributes.isHidden) ?? false,
    discussionCount: num(attributes.discussionCount) ?? 0,
    description: description !== null && description.trim() !== '' ? description : null,
    position: num(attributes.position),
    // Flarum computes these per actor. If an older payload omits them, keep the
    // previous behaviour (selectable) — the server still enforces the permission.
    canStartDiscussion: bool(attributes.canStartDiscussion) ?? true,
    canAddToDiscussion: bool(attributes.canAddToDiscussion) ?? true,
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
    const dto = tagDto(node)
    if (dto !== null) result.push(dto)
  }
  return result
}

function subscriptionOf(value: unknown): ForumSubscription {
  return value === 'follow' || value === 'ignore' ? value : null
}

function normalizeDiscussionNode(item: unknown, index: IncludedIndex): ForumDiscussionDto {
  const node = asRecord(item, 'discussion')
  const id = num(node.id)
  if (id === null) throw malformed('discussion id')
  const attributes = asRecord(node.attributes, 'discussion attributes')
  const excerpt = str(attributes.synopsisExcerpt) ?? str(attributes.firstPostExcerpt) ?? null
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
    isSticky: bool(attributes.isSticky) ?? false,
    isLocked: bool(attributes.isLocked) ?? false,
    isApproved: bool(attributes.isApproved) ?? true,
    canTag: bool(attributes.canTag),
    excerpt: excerpt !== null && excerpt.trim() !== '' ? excerpt : null,
    subscription: subscriptionOf(attributes.subscription),
    lastReadPostNumber: num(attributes.lastReadPostNumber),
    lastReadAt: str(attributes.lastReadAt),
  }
}

/** Up to four likers (the current user comes first upstream) from the included `likes` relation. */
function referencedLikers(index: IncludedIndex, relationships: unknown): ForumUserDto[] {
  if (!isRecord(relationships) || !isRecord(relationships.likes) || !Array.isArray(relationships.likes.data)) return []
  const result: ForumUserDto[] = []
  for (const raw of relationships.likes.data) {
    if (!isRecord(raw)) continue
    const node = index.users.get(String(raw.id))
    if (!node) continue
    result.push(userDto(node))
    if (result.length >= 4) break
  }
  return result
}

/**
 * `flagged` means "the current user has flagged this post" for regular members:
 * Flarum's flag visibility scopes a member's view to their own flags, so a
 * non-empty `flags` relation is their own flag. (Moderators are out of scope.)
 */
function referencedFlagged(relationships: unknown): boolean {
  if (!isRecord(relationships) || !isRecord(relationships.flags) || !Array.isArray(relationships.flags.data)) return false
  return relationships.flags.data.length > 0
}

function normalizePostNode(item: unknown, index: IncludedIndex, currentUserId: number | null = null): ForumPostDto {
  const node = asRecord(item, 'post')
  const id = num(node.id)
  if (id === null) throw malformed('post id')
  const attributes = asRecord(node.attributes, 'post attributes')
  const likers = referencedLikers(index, node.relationships)
  return {
    id,
    number: num(attributes.number),
    contentType: str(attributes.contentType) ?? 'comment',
    contentHtml: str(attributes.contentHtml),
    rawContent: str(attributes.content),
    createdAt: str(attributes.createdAt),
    editedAt: str(attributes.editedAt),
    canEdit: bool(attributes.canEdit),
    canDelete: bool(attributes.canDelete),
    canHide: bool(attributes.canHide),
    author: referencedUser(index, node.relationships, 'user'),
    isHidden: bool(attributes.isHidden),
    isApproved: bool(attributes.isApproved) ?? true,
    canLike: bool(attributes.canLike) ?? false,
    canFlag: bool(attributes.canFlag) ?? false,
    canApprove: bool(attributes.canApprove) ?? false,
    mentionedByCount: num(attributes.mentionedByCount) ?? 0,
    renderFailed: bool(attributes.renderFailed) ?? false,
    likesCount: num(attributes.likesCount) ?? 0,
    liked: currentUserId !== null && likers.some((liker) => liker.id === currentUserId),
    likers,
    flagged: referencedFlagged(node.relationships),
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

export function normalizeDiscussionDetail(discussionJson: unknown, postsJson: unknown, currentUserId: number | null = null): ForumDiscussionDetailDto {
  const discussion = normalizeDiscussion(discussionJson)
  const postsBody = asRecord(postsJson, 'post list')
  if (!Array.isArray(postsBody.data)) throw malformed('post list data')
  const index = indexIncluded(postsBody)
  return {
    discussion,
    posts: postsBody.data.map((item) => normalizePostNode(item, index, currentUserId)),
    postsPage: { next: nextLink(postsBody) },
  }
}

export function normalizePost(json: unknown, currentUserId: number | null = null): ForumPostDto {
  const body = asRecord(json, 'post')
  return normalizePostNode(body.data, indexIncluded(body), currentUserId)
}

/** Normalize `GET /api/tags`. Hidden tags stay in the list (the shell filters them) so counts stay stable. */
export function normalizeTagList(json: unknown): ForumTagListDto {
  const body = asRecord(json, 'tag list')
  if (!Array.isArray(body.data)) throw malformed('tag list data')
  const items: ForumTagDto[] = []
  for (const raw of body.data) {
    if (!isRecord(raw) || raw.type !== 'tags') continue
    const dto = tagDto(raw)
    if (dto !== null) items.push(dto)
  }
  return { items }
}

function stripTags(html: string): string {
  return html.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim()
}

/**
 * Facts from the public `GET /api` payload: welcome copy (split into the
 * logged-in message and the guest-only span), composer rules, and the guest
 * notice. Members/guests share the same endpoint (the actor changes 4 flags).
 */
export function normalizeApiMeta(json: unknown): {
  readonly welcome: ForumWelcomeDto | null
  readonly rules: ForumRulesDto | null
  readonly guestNotice: string | null
  readonly logoUrl: string | null
  readonly logoDarkModeUrl: string | null
} {
  if (!isRecord(json) || !isRecord(json.data) || !isRecord(json.data.attributes)) {
    return { welcome: null, rules: null, guestNotice: null, logoUrl: null, logoDarkModeUrl: null }
  }
  const attributes = json.data.attributes
  const logoUrl = str(attributes.logoUrl)
  const logoDarkModeUrl = str(attributes.logoDarkModeUrl)
  const rawTitle = str(attributes.welcomeTitle)
  const rawMessage = str(attributes.welcomeMessage) ?? ''
  const guestMatch = /<span[^>]*class="[^"]*ws-guest-only[^"]*"[^>]*>([\s\S]*?)<\/span>/i.exec(rawMessage)
  const guestNoticeRaw = guestMatch?.[1] !== undefined ? stripTags(guestMatch[1]) : null
  const message = stripTags(rawMessage.replace(/<span[^>]*class="[^"]*ws-guest-only[^"]*"[^>]*>[\s\S]*?<\/span>/gi, ''))
  const welcome: ForumWelcomeDto | null = rawTitle !== null && rawTitle.trim() !== ''
    ? { title: rawTitle.trim(), message }
    : null
  const searchMin = num(attributes.searchMinLength)
  const rules: ForumRulesDto | null = searchMin === null
    ? null
    : {
        minPrimaryTags: num(attributes.minPrimaryTags) ?? 0,
        maxPrimaryTags: num(attributes.maxPrimaryTags) ?? 0,
        minSecondaryTags: num(attributes.minSecondaryTags) ?? 0,
        maxSecondaryTags: num(attributes.maxSecondaryTags) ?? 0,
        searchMinLength: searchMin,
        displayNameDriver: str(attributes.displayNameDriver),
        allowUsernameMentionFormat: bool(attributes.allowUsernameMentionFormat) ?? false,
        canSearchUsers: bool(attributes.canSearchUsers) ?? false,
        canStartDiscussion: bool(attributes.canStartDiscussion) ?? false,
      }
  return {
    welcome,
    rules,
    guestNotice: guestNoticeRaw !== null && guestNoticeRaw !== '' ? guestNoticeRaw : null,
    logoUrl: logoUrl !== null && logoUrl !== '' ? logoUrl : null,
    logoDarkModeUrl: logoDarkModeUrl !== null && logoDarkModeUrl !== '' ? logoDarkModeUrl : null,
  }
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

/** Validate `PATCH /posts/:id` (edit own post body; same limits as a reply). */
export function parseUpdatePostBody(body: unknown): ForumReplyInput {
  return parseReplyBody(body)
}

/** Validate `POST /discussions/:id/read` (`lastReadPostNumber` is 1-based). */
export function parseReadBody(body: unknown): ForumReadInput {
  if (!isRecord(body)) throw new ForumError(400, 'FORUM_INVALID_BODY', 'Request body must be a JSON object.')
  const value = body.lastReadPostNumber
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 1 || value > 1_000_000) {
    throw new ForumError(400, 'FORUM_INVALID_READ_POSITION', 'lastReadPostNumber must be a positive integer.')
  }
  return { lastReadPostNumber: value }
}

/** Validate `POST /read` (mark every discussion in the current filter as read). */
export function parseMarkAllReadBody(body: unknown): ForumMarkAllReadInput {
  if (!isRecord(body)) throw new ForumError(400, 'FORUM_INVALID_BODY', 'Request body must be a JSON object.')
  const result: { tag?: string; q?: string; subscription?: 'following' } = {}
  if (body.tag !== undefined && body.tag !== null) {
    if (typeof body.tag !== 'string') throw new ForumError(400, 'FORUM_INVALID_BODY', 'tag must be a string.')
    const tag = body.tag.trim()
    if (tag !== '') result.tag = tag.slice(0, 64)
  }
  if (body.q !== undefined && body.q !== null) {
    if (typeof body.q !== 'string') throw new ForumError(400, 'FORUM_INVALID_BODY', 'q must be a string.')
    const q = body.q.trim()
    if (q !== '') result.q = q.slice(0, 200)
  }
  if (body.subscription !== undefined && body.subscription !== null) {
    if (body.subscription !== 'following') {
      throw new ForumError(400, 'FORUM_INVALID_BODY', 'subscription must be "following".')
    }
    result.subscription = 'following'
  }
  return result
}

/** Validate `PATCH /discussions/:id` for title / tagIds / subscription (any subset, at least one). */
export function parseUpdateDiscussionBody(body: unknown): ForumUpdateDiscussionInput {
  if (!isRecord(body)) throw new ForumError(400, 'FORUM_INVALID_BODY', 'Request body must be a JSON object.')
  const result: { title?: string; tagIds?: number[]; subscription?: ForumSubscription } = {}
  if (body.title !== undefined) {
    if (typeof body.title !== 'string') throw new ForumError(400, 'FORUM_INVALID_TITLE', 'title must be a string.')
    const title = body.title.trim()
    if (title.length < MIN_TITLE_LENGTH || title.length > MAX_TITLE_LENGTH) {
      throw new ForumError(400, 'FORUM_INVALID_TITLE', `title must be ${MIN_TITLE_LENGTH}-${MAX_TITLE_LENGTH} characters.`)
    }
    result.title = title
  }
  if (body.tagIds !== undefined) {
    if (!Array.isArray(body.tagIds)) throw new ForumError(400, 'FORUM_INVALID_TAGS', 'tagIds must be an array of tag ids.')
    result.tagIds = integerArray(body.tagIds)
  }
  if ('subscription' in body) {
    if (body.subscription !== null && body.subscription !== 'follow' && body.subscription !== 'ignore') {
      throw new ForumError(400, 'FORUM_INVALID_SUBSCRIPTION', 'subscription must be "follow", "ignore" or null.')
    }
    result.subscription = body.subscription
  }
  if (result.title === undefined && result.tagIds === undefined && !('subscription' in result)) {
    throw new ForumError(400, 'FORUM_INVALID_BODY', 'Provide at least one of title, tagIds or subscription.')
  }
  return result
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
