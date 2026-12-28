import { ForumError } from './errors.ts'
import {
  ALLOWED_FORUM_SORTS,
  normalizeApiMeta,
  normalizeDiscussion,
  normalizeDiscussionDetail,
  normalizeDiscussionList,
  normalizePost,
  normalizeTagList,
  parseForumSessionResponse,
  parseUserProbeResponse,
  type ForumBootstrapDto,
  type ForumCreateDiscussionInput,
  type ForumDiscussionDetailDto,
  type ForumDiscussionDto,
  type ForumDiscussionListDto,
  type ForumExchangeResult,
  type ForumLogoutResultDto,
  type ForumMarkAllReadInput,
  type ForumPostDto,
  type ForumReplyInput,
  type ForumSessionResultDto,
  type ForumTagListDto,
  type ForumUpdateDiscussionInput,
  type ForumUserDto,
} from './dto.ts'

/** Logical host-credential entries. Tokens live only in the host credential store. */
export type ForumCredentialKey = 'keycloakAccessToken' | 'flarumToken' | 'sessionUser'

export interface ForumCredentialStore {
  get(key: ForumCredentialKey): Promise<string | null>
  set(key: ForumCredentialKey, value: string): Promise<void>
  unset(key: ForumCredentialKey): Promise<void>
}

export type ForumFetch = (input: string, init?: RequestInit) => Promise<Response>

export interface ForumServiceOptions {
  readonly flarumBaseUrl: string
  readonly credentials: ForumCredentialStore
  readonly fetchImpl?: ForumFetch
  readonly now?: () => number
  readonly timeoutMs?: number
  readonly defaultWriteCooldownMs?: number
  /** Renderer-visible base path for bootstrap facts (defaults to /werden/api/forum). */
  readonly apiBase?: string
}

export interface ForumListInput {
  readonly q?: string | undefined
  readonly tag?: string | undefined
  readonly subscription?: 'following' | undefined
  readonly offset?: number | undefined
  readonly limit?: number | undefined
  readonly sort?: string | undefined
}

interface UpstreamResult {
  readonly status: number
  readonly json: unknown
  readonly text: string
  readonly retryAfterSeconds: number | undefined
}

interface FlarumFetchOptions {
  readonly method?: 'GET' | 'POST' | 'PATCH' | 'DELETE'
  readonly query?: Readonly<Record<string, string | number | undefined>>
  readonly data?: unknown
  readonly retryOn401?: boolean
}

const JSON_HEADERS: Readonly<Record<string, string>> = Object.freeze({
  Accept: 'application/json',
  'Content-Type': 'application/json',
})

const DEFAULT_API_BASE = '/werden/api/forum'
const MAX_BODY_TEXT = 512 * 1024

function record(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : null
}

function parseRetryAfter(value: string | null): number | undefined {
  if (value === null || value.trim() === '') return undefined
  const seconds = Number(value)
  if (!Number.isFinite(seconds) || seconds <= 0) return undefined
  return Math.min(Math.ceil(seconds), 3_600)
}

function upstreamMessage(json: unknown): { detail?: string; code?: string } {
  const body = record(json)
  const errors = body && Array.isArray(body.errors) ? body.errors : []
  const first = record(errors[0])
  return {
    ...(typeof first?.detail === 'string' ? { detail: first.detail } : {}),
    ...(typeof first?.code === 'string' ? { code: first.code } : {}),
  }
}

/**
 * Host-side Flarum forum service.
 *
 * Security invariants:
 * - the Keycloak access token is read from the host credential store only when
 *   exchanging; it is never returned or attached to renderer responses;
 * - the Flarum token is stored in the host credential store and only sent to
 *   the Flarum origin over HTTPS;
 * - public GETs on Flarum fall back to a guest actor on an invalid token, so a
 *   cached token is validated through the protected `/api/werden/forum/me`
 *   probe before it is trusted, with one single-flight re-exchange on 401.
 */
export class ForumService {
  readonly #base: string
  readonly #apiBase: string
  readonly #credentials: ForumCredentialStore
  readonly #fetch: ForumFetch
  readonly #now: () => number
  readonly #timeoutMs: number
  readonly #defaultWriteCooldownMs: number
  readonly #writeCooldowns = new Map<string, number>()
  #exchangeInFlight: Promise<ForumExchangeResult> | null = null

  constructor(options: ForumServiceOptions) {
    this.#base = options.flarumBaseUrl.replace(/\/+$/, '')
    this.#apiBase = options.apiBase ?? DEFAULT_API_BASE
    this.#credentials = options.credentials
    this.#fetch = options.fetchImpl ?? ((input, init) => globalThis.fetch(input, init))
    this.#now = options.now ?? (() => Date.now())
    this.#timeoutMs = options.timeoutMs ?? 20_000
    this.#defaultWriteCooldownMs = options.defaultWriteCooldownMs ?? 10_000
  }

  get flarumBaseUrl(): string {
    return this.#base
  }

  /** One upstream HTTP exchange; never logs headers or tokens. */
  async #request(url: string, init: { readonly method?: string; readonly headers?: Readonly<Record<string, string>>; readonly body?: string } = {}): Promise<UpstreamResult> {
    let response: Response
    try {
      response = await this.#fetch(url, {
        method: init.method ?? 'GET',
        headers: { ...JSON_HEADERS, ...init.headers },
        ...(init.body === undefined ? {} : { body: init.body }),
        signal: AbortSignal.timeout(this.#timeoutMs),
        redirect: 'error',
      })
    } catch (cause) {
      const name = cause instanceof Error ? cause.name : 'Error'
      throw new ForumError(503, 'FORUM_UPSTREAM_UNREACHABLE', 'The forum backend could not be reached.', { cause, reason: name })
    }

    let text = ''
    try {
      text = await response.text()
    } catch (cause) {
      throw new ForumError(503, 'FORUM_UPSTREAM_UNREACHABLE', 'The forum backend response could not be read.', { cause })
    }
    if (text.length > MAX_BODY_TEXT) {
      throw new ForumError(502, 'FORUM_UPSTREAM_MALFORMED', 'The forum backend returned an oversized response.')
    }
    let json: unknown = null
    if (text.length > 0) {
      try {
        json = JSON.parse(text)
      } catch {
        json = null
      }
    }
    const retryAfterSeconds = parseRetryAfter(response.headers.get('retry-after'))
    return { status: response.status, json, text, retryAfterSeconds }
  }

  async #keycloakToken(): Promise<string | null> {
    return await this.#credentials.get('keycloakAccessToken')
  }

  async #flarumToken(): Promise<string | null> {
    return await this.#credentials.get('flarumToken')
  }

  /** Exchange the host-held Keycloak access token for a scoped Flarum token (single-flight). */
  exchangeSession(): Promise<ForumExchangeResult> {
    if (this.#exchangeInFlight === null) {
      this.#exchangeInFlight = this.#doExchange().finally(() => {
        this.#exchangeInFlight = null
      })
    }
    return this.#exchangeInFlight
  }

  async #doExchange(): Promise<ForumExchangeResult> {
    const keycloak = await this.#keycloakToken()
    if (keycloak === null || keycloak === '') {
      throw new ForumError(401, 'FORUM_NOT_AUTHENTICATED', 'No unified account session is held by the host.')
    }

    const result = await this.#request(`${this.#base}/api/werden/forum/session`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${keycloak}` },
      body: '{}',
    })

    if (result.status === 200) {
      const exchanged = parseForumSessionResponse(result.json)
      await this.#credentials.set('flarumToken', exchanged.token)
      if (exchanged.user !== null) await this.#credentials.set('sessionUser', JSON.stringify(exchanged.user))
      return {
        token: exchanged.token,
        user: exchanged.user,
        expiresIn: exchanged.expiresIn,
        ...(exchanged.account !== undefined ? { account: exchanged.account } : {}),
      }
    }

    // A stale Flarum token must not survive a failed re-exchange.
    await this.#credentials.unset('flarumToken')

    const body = record(result.json)
    const code = typeof body?.code === 'string' ? body.code : undefined
    const message = typeof body?.message === 'string' ? body.message : undefined
    const reason = typeof body?.reason === 'string' ? body.reason : undefined

    if (result.status === 404 && code === 'FORUM_ACCOUNT_NOT_LINKED') {
      throw new ForumError(409, 'FORUM_ACCOUNT_NOT_LINKED', 'No Flarum account is linked to this unified account yet.')
    }
    if (result.status === 409 && code !== undefined) {
      throw new ForumError(409, code, message ?? 'The forum account could not be linked or created.', { upstreamStatus: 409, upstreamCode: code })
    }
    if (result.status === 403 && code !== undefined) {
      throw new ForumError(403, code, message ?? 'The linked forum account cannot use the forum.', { upstreamStatus: 403, upstreamCode: code })
    }
    if (result.status === 401) {
      throw new ForumError(401, 'FORUM_REAUTH_REQUIRED', 'The unified account token was rejected by the forum.', {
        ...(reason !== undefined ? { reason } : {}),
        upstreamStatus: 401,
      })
    }
    if (result.status === 429) {
      throw new ForumError(429, 'FORUM_RATE_LIMITED', 'The forum is rate limiting sign-in attempts.', {
        upstreamStatus: 429,
        ...(result.retryAfterSeconds !== undefined ? { retryAfterSeconds: result.retryAfterSeconds } : {}),
      })
    }
    throw new ForumError(502, 'FORUM_AUTH_EXCHANGE_FAILED', 'The forum authentication exchange failed.', { upstreamStatus: result.status })
  }

  /**
   * Ensure a valid Flarum session token exists: absent -> exchange once;
   * present -> validate it on the protected `/api/werden/forum/me` probe
   * (Flarum public GETs silently degrade an invalid token to a guest) and
   * re-exchange once on 401.
   */
  async ensureSession(): Promise<void> {
    const token = await this.#flarumToken()
    if (token === null || token === '') {
      await this.exchangeSession()
      return
    }
    const probe = await this.#request(`${this.#base}/api/werden/forum/me`, { headers: { Authorization: `Token ${token}` } })
    if (probe.status === 200) return
    if (probe.status === 401) {
      await this.#credentials.unset('flarumToken')
      await this.exchangeSession()
      return
    }
    throw new ForumError(502, 'FORUM_UPSTREAM_ERROR', 'The forum session probe failed.', { upstreamStatus: probe.status })
  }

  /**
   * Public read-only Flarum GET: guests read public boards anonymously without forcing OIDC exchange;
   * when a Flarum token is already held, reuse `flarumFetch` so personalization and 401 re-exchange stay intact.
   */
  async publicRead(path: string, options: FlarumFetchOptions = {}): Promise<unknown> {
    const token = await this.#flarumToken()
    const keycloak = token ? null : await this.#keycloakToken()
    if ((token !== null && token !== '') || (keycloak !== null && keycloak !== '')) return this.flarumFetch(path, options)

    const url = new URL(`${this.#base}${path}`)
    for (const [name, value] of Object.entries(options.query ?? {})) {
      if (value === undefined || value === null || value === '') continue
      if (name === 'filter[subscription]') continue // guest has no subscription scope
      url.searchParams.set(name, String(value))
    }
    const result = await this.#request(url.toString(), { method: 'GET' })
    if (result.status >= 200 && result.status < 300) return result.json
    if (result.status === 401 || result.status === 403) {
      throw new ForumError(401, 'FORUM_NOT_AUTHENTICATED', 'Sign in to view restricted forum content.', { upstreamStatus: result.status })
    }
    if (result.status === 404) {
      throw new ForumError(404, 'FORUM_NOT_FOUND', 'The requested forum resource was not found.', { upstreamStatus: 404 })
    }
    if (result.status === 429) {
      throw new ForumError(429, 'FORUM_RATE_LIMITED', 'The forum is rate limiting requests. Try again later.', {
        upstreamStatus: 429,
        ...(result.retryAfterSeconds !== undefined ? { retryAfterSeconds: result.retryAfterSeconds } : {}),
      })
    }
    throw new ForumError(502, 'FORUM_UPSTREAM_ERROR', 'The forum backend returned an unexpected response.', { upstreamStatus: result.status })
  }

  /** Authenticated Flarum JSON:API call; re-exchanges once on 401 and maps upstream errors. */
  async flarumFetch(path: string, options: FlarumFetchOptions = {}): Promise<unknown> {
    await this.ensureSession()

    const attempt = async (): Promise<UpstreamResult> => {
      const token = await this.#flarumToken()
      if (token === null || token === '') {
        throw new ForumError(401, 'FORUM_NOT_AUTHENTICATED', 'No forum session is held by the host.')
      }
      const url = new URL(`${this.#base}${path}`)
      for (const [name, value] of Object.entries(options.query ?? {})) {
        if (value !== undefined && value !== null && value !== '') url.searchParams.set(name, String(value))
      }
      return await this.#request(url.toString(), {
        method: options.method ?? 'GET',
        headers: {
          Authorization: `Token ${token}`,
          ...(options.data === undefined ? {} : { 'Content-Type': 'application/json' }),
        },
        ...(options.data === undefined ? {} : { body: JSON.stringify(options.data) }),
      })
    }

    const retryOn401 = options.retryOn401 ?? true
    let result = await attempt()

    if (result.status === 401 && retryOn401) {
      await this.#credentials.unset('flarumToken')
      await this.exchangeSession()
      result = await attempt()
    }

    if (result.status === 401) {
      await this.#credentials.unset('flarumToken')
      await this.#credentials.unset('sessionUser')
      const err = upstreamMessage(result.json)
      throw new ForumError(401, 'FORUM_REAUTH_REQUIRED', 'The forum session has expired. Sign in again.', {
        ...(err.code !== undefined ? { reason: err.code } : {}),
        upstreamStatus: 401,
      })
    }
    if (result.status === 403) {
      const err = upstreamMessage(result.json)
      throw new ForumError(403, 'FORUM_FORBIDDEN', err.detail ?? 'The forum denied this action for the current account.', {
        upstreamStatus: 403,
        ...(err.code !== undefined ? { upstreamCode: err.code } : {}),
      })
    }
    if (result.status === 404) {
      throw new ForumError(404, 'FORUM_NOT_FOUND', 'The requested forum resource was not found.', { upstreamStatus: 404 })
    }
    if (result.status === 429) {
      throw new ForumError(429, 'FORUM_RATE_LIMITED', 'The forum is rate limiting requests. Try again later.', {
        upstreamStatus: 429,
        ...(result.retryAfterSeconds !== undefined ? { retryAfterSeconds: result.retryAfterSeconds } : {}),
      })
    }
    if (result.status >= 500 || (result.status >= 300 && result.status < 400)) {
      throw new ForumError(502, 'FORUM_UPSTREAM_ERROR', 'The forum backend returned an unexpected response.', { upstreamStatus: result.status })
    }
    if (result.status < 200 || result.status >= 300) {
      const err = upstreamMessage(result.json)
      throw new ForumError(502, 'FORUM_UPSTREAM_ERROR', err.detail ?? 'The forum rejected this request.', {
        upstreamStatus: result.status,
        ...(err.code !== undefined ? { upstreamCode: err.code } : {}),
      })
    }
    return result.json
  }

  /** Bootstrap facts without calling upstream; never returns a token. */
  async bootstrap(): Promise<ForumBootstrapDto> {
    const stored = await this.#credentials.get('sessionUser')
    let user: ForumUserDto | null = null
    if (stored !== null) {
      try {
        const parsed: unknown = JSON.parse(stored)
        if (record(parsed) !== null && typeof (parsed as Record<string, unknown>).id === 'number' && typeof (parsed as Record<string, unknown>).username === 'string') {
          user = parsed as ForumUserDto
        }
      } catch {
        user = null
      }
    }
    const token = await this.#flarumToken()
    const meta = await this.#apiMeta()
    return {
      enabled: true,
      apiBase: this.#apiBase,
      authenticated: Boolean(user !== null && token !== null && token !== ''),
      user,
      welcome: meta.welcome,
      rules: meta.rules,
      guestNotice: meta.guestNotice,
      logoUrl: meta.logoUrl,
      logoDarkModeUrl: meta.logoDarkModeUrl,
    }
  }

  /** Anonymous public `/api` metadata (welcome copy, composer rules); failures degrade to nulls. */
  async #apiMeta(): Promise<Pick<ForumBootstrapDto, 'welcome' | 'rules' | 'guestNotice' | 'logoUrl' | 'logoDarkModeUrl'>> {
    const empty = { welcome: null, rules: null, guestNotice: null, logoUrl: null, logoDarkModeUrl: null }
    try {
      const result = await this.#request(`${this.#base}/api`)
      if (result.status !== 200) return empty
      return normalizeApiMeta(result.json)
    } catch {
      return empty
    }
  }

  /** Current linked Flarum user id from the cached session user (for `liked` derivation). */
  async #currentUserId(): Promise<number | null> {
    const stored = await this.#credentials.get('sessionUser')
    if (stored === null) return null
    try {
      const parsed: unknown = JSON.parse(stored)
      const id = record(parsed)?.id
      return typeof id === 'number' && Number.isSafeInteger(id) ? id : null
    } catch {
      return null
    }
  }

  /** Public accessor for the cached linked forum user id (F3 social DTO derivation: `liked`). */
  async currentUserId(): Promise<number | null> {
    return await this.#currentUserId()
  }

  /** Exchange and return only the renderer-safe session payload. */
  async startSession(): Promise<ForumSessionResultDto> {
    const exchanged = await this.exchangeSession()
    return {
      authenticated: true,
      user: exchanged.user,
      expiresIn: exchanged.expiresIn,
      ...(exchanged.account !== undefined ? { account: exchanged.account } : {}),
    }
  }

  /** Current linked forum user, validated through the protected probe. */
  async me(): Promise<ForumUserDto> {
    const json = await this.flarumFetch('/api/werden/forum/me')
    const user = parseUserProbeResponse(json)
    await this.#credentials.set('sessionUser', JSON.stringify(user))
    return user
  }

  async listDiscussions(input: ForumListInput = {}): Promise<ForumDiscussionListDto> {
    const sort = input.sort !== undefined && ALLOWED_FORUM_SORTS.has(input.sort) ? input.sort : '-lastPostedAt'
    const limit = Math.min(Math.max(Number.isFinite(input.limit) ? Math.trunc(input.limit ?? 20) : 20, 1), 50)
    const offset = Math.max(Number.isFinite(input.offset) ? Math.trunc(input.offset ?? 0) : 0, 0)
    const json = await this.publicRead('/api/discussions', {
      query: {
        include: 'user,tags,lastPostedUser',
        'page[limit]': limit,
        'page[offset]': offset,
        sort,
        'filter[q]': typeof input.q === 'string' && input.q.trim() !== '' ? input.q.trim() : undefined,
        'filter[tag]': typeof input.tag === 'string' && input.tag.trim() !== '' ? input.tag.trim() : undefined,
        'filter[subscription]': input.subscription === 'following' ? 'following' : undefined,
      },
    })
    return normalizeDiscussionList(json, { offset, limit })
  }

  async getDiscussion(id: number, options: { readonly limit?: number } = {}): Promise<ForumDiscussionDetailDto> {
    if (!Number.isSafeInteger(id) || id <= 0) throw new ForumError(400, 'FORUM_INVALID_ID', 'Invalid discussion id.')
    const detail = await this.publicRead(`/api/discussions/${id}`, { query: { include: 'user,tags,lastPostedUser' } })
    const limit = Math.min(Math.max(Number.isFinite(options.limit) ? Math.trunc(options.limit ?? 30) : 30, 1), 50)
    const posts = await this.publicRead('/api/posts', {
      query: { include: 'user', 'filter[discussion]': id, 'page[limit]': limit, sort: 'number' },
    })
    return normalizeDiscussionDetail(detail, posts, await this.#currentUserId())
  }

  /** All tags (public). Hidden tags stay in the payload; the shell decides whether to show them. */
  async listTags(): Promise<ForumTagListDto> {
    // Public read: a guest actor may read tags even when no unified session is held.
    const result = await this.#request(`${this.#base}/api/tags`)
    if (result.status !== 200) {
      if (result.status === 429) {
        throw new ForumError(429, 'FORUM_RATE_LIMITED', 'The forum is rate limiting requests.', {
          upstreamStatus: 429,
          ...(result.retryAfterSeconds !== undefined ? { retryAfterSeconds: result.retryAfterSeconds } : {}),
        })
      }
      throw new ForumError(502, 'FORUM_UPSTREAM_ERROR', 'The forum backend returned an unexpected response.', { upstreamStatus: result.status })
    }
    return normalizeTagList(result.json)
  }

  /** Persist the reader's position in a discussion (`PATCH /api/discussions/{id}` lastReadPostNumber). */
  async markRead(id: number, lastReadPostNumber: number): Promise<{ ok: true; discussion: ForumDiscussionDto }> {
    if (!Number.isSafeInteger(id) || id <= 0) throw new ForumError(400, 'FORUM_INVALID_ID', 'Invalid discussion id.')
    if (!Number.isInteger(lastReadPostNumber) || lastReadPostNumber < 1) {
      throw new ForumError(400, 'FORUM_INVALID_READ_POSITION', 'lastReadPostNumber must be a positive integer.')
    }
    await this.flarumFetch(`/api/discussions/${id}`, {
      method: 'PATCH',
      data: { data: { type: 'discussions', id: String(id), attributes: { lastReadPostNumber } } },
    })
    const full = await this.flarumFetch(`/api/discussions/${id}`, { query: { include: 'user,tags,lastPostedUser' } })
    return { ok: true, discussion: normalizeDiscussion(full) }
  }

  /** Mark every discussion in the current filter as read (Flarum core `POST /api/discussions/read`). */
  async markAllRead(input: ForumMarkAllReadInput = {}): Promise<{ ok: true }> {
    await this.flarumFetch('/api/discussions/read', {
      method: 'POST',
      query: {
        'filter[tag]': input.tag,
        'filter[q]': input.q,
        'filter[subscription]': input.subscription === 'following' ? 'following' : undefined,
      },
      data: {},
    })
    return { ok: true }
  }

  /**
   * Update title / tagIds / subscription. Only send the attributes present in the
   * patch so a subscription write never re-sends title or tags.
   */
  async updateDiscussion(id: number, patch: ForumUpdateDiscussionInput): Promise<ForumDiscussionDto> {
    if (!Number.isSafeInteger(id) || id <= 0) throw new ForumError(400, 'FORUM_INVALID_ID', 'Invalid discussion id.')
    const attributes: Record<string, unknown> = {}
    if (patch.title !== undefined) attributes.title = patch.title
    if ('subscription' in patch) attributes.subscription = patch.subscription ?? null
    const relationships = patch.tagIds === undefined
      ? undefined
      : { tags: { data: patch.tagIds.map((tagId) => ({ type: 'tags', id: String(tagId) })) } }
    await this.flarumFetch(`/api/discussions/${id}`, {
      method: 'PATCH',
      data: {
        data: {
          type: 'discussions',
          id: String(id),
          ...(Object.keys(attributes).length > 0 ? { attributes } : {}),
          ...(relationships === undefined ? {} : { relationships }),
        },
      },
    })
    const full = await this.flarumFetch(`/api/discussions/${id}`, { query: { include: 'user,tags,lastPostedUser' } })
    return normalizeDiscussion(full)
  }

  #setWriteCooldown(action: string, delayMs: number): void {
    if (delayMs <= 0) return
    this.#writeCooldowns.set(action, this.#now() + delayMs)
  }

  /**
   * Client-side write cooldown. Flarum throttles post creations/content edits
   * to one per 10 seconds for regular members and does not emit Retry-After;
   * the bridge returns 429 with retryAfterSeconds instead of hammering upstream.
   */
  async #withWriteCooldown<T>(action: string, run: () => Promise<T>): Promise<T> {
    const until = this.#writeCooldowns.get(action) ?? 0
    const current = this.#now()
    if (until > current) {
      const retryAfterSeconds = Math.max(1, Math.ceil((until - current) / 1_000))
      throw new ForumError(429, 'FORUM_RATE_LIMITED', 'Please wait before posting again.', { retryAfterSeconds })
    }
    try {
      const result = await run()
      this.#setWriteCooldown(action, this.#defaultWriteCooldownMs)
      return result
    } catch (cause) {
      if (cause instanceof ForumError && cause.status === 429) {
        const seconds = cause.retryAfterSeconds ?? Math.max(1, Math.ceil(this.#defaultWriteCooldownMs / 1_000))
        this.#setWriteCooldown(action, seconds * 1_000)
        if (cause.retryAfterSeconds === undefined) {
          throw new ForumError(429, 'FORUM_RATE_LIMITED', 'Please wait before posting again.', {
            upstreamStatus: cause.upstreamStatus ?? 429,
            ...(cause.upstreamCode !== undefined ? { upstreamCode: cause.upstreamCode } : {}),
            retryAfterSeconds: seconds,
          })
        }
      }
      throw cause
    }
  }

  /** Create a discussion (Flarum JSON:API) and return the re-read normalized DTO. */
  async createDiscussion(input: ForumCreateDiscussionInput): Promise<ForumDiscussionDto> {
    // Shared 'write' cooldown: Flarum's PostCreationThrottler covers both new
    // discussions and replies in one 10s window.
    return await this.#withWriteCooldown('write', async () => {
      const relationships = input.tagIds.length > 0
        ? { tags: { data: input.tagIds.map((id) => ({ type: 'tags', id: String(id) })) } }
        : undefined
      const created = await this.flarumFetch('/api/discussions', {
        method: 'POST',
        data: {
          data: {
            type: 'discussions',
            attributes: { title: input.title, content: input.content },
            ...(relationships === undefined ? {} : { relationships }),
          },
        },
      })
      const body = record(created)
      const data = body ? record(body.data) : null
      const id = data ? Number(data.id) : Number.NaN
      if (!Number.isSafeInteger(id) || id <= 0) {
        throw new ForumError(502, 'FORUM_UPSTREAM_MALFORMED', 'The forum backend returned an unexpected created discussion.')
      }
      const full = await this.flarumFetch(`/api/discussions/${id}`, { query: { include: 'user,tags,lastPostedUser' } })
      return normalizeDiscussion(full)
    })
  }

  async reply(discussionId: number, input: ForumReplyInput): Promise<ForumPostDto> {
    if (!Number.isSafeInteger(discussionId) || discussionId <= 0) throw new ForumError(400, 'FORUM_INVALID_ID', 'Invalid discussion id.')
    return await this.#withWriteCooldown('write', async () => {
      const created = await this.flarumFetch('/api/posts', {
        method: 'POST',
        data: {
          data: {
            type: 'posts',
            attributes: { content: input.content },
            relationships: { discussion: { data: { type: 'discussions', id: String(discussionId) } } },
          },
        },
      })
      return normalizePost(created, await this.#currentUserId())
    })
  }

  async deleteDiscussion(id: number): Promise<void> {
    if (!Number.isSafeInteger(id) || id <= 0) throw new ForumError(400, 'FORUM_INVALID_ID', 'Invalid discussion id.')
    await this.flarumFetch(`/api/discussions/${id}`, { method: 'DELETE' })
  }

  /** Edit one of your own posts; re-reads the post so `contentHtml`/`editedAt` come from Flarum. */
  async updatePost(id: number, content: string): Promise<ForumPostDto> {
    if (!Number.isSafeInteger(id) || id <= 0) throw new ForumError(400, 'FORUM_INVALID_ID', 'Invalid post id.')
    await this.flarumFetch(`/api/posts/${id}`, {
      method: 'PATCH',
      data: { data: { type: 'posts', id: String(id), attributes: { content } } },
    })
    const full = await this.flarumFetch(`/api/posts/${id}`, { query: { include: 'user' } })
    return normalizePost(full, await this.#currentUserId())
  }

  /** Delete one of your own posts (Flarum decides soft delete vs hide by permission). */
  async deletePost(id: number): Promise<void> {
    if (!Number.isSafeInteger(id) || id <= 0) throw new ForumError(400, 'FORUM_INVALID_ID', 'Invalid post id.')
    await this.flarumFetch(`/api/posts/${id}`, { method: 'DELETE' })
  }

  /**
   * Revoke native-shell Flarum tokens then drop host-side forum credentials.
   * Prefers the Keycloak-bearer logout (revokes every `werden-forum` token of
   * the linked user; browser session tokens stay untouched) and falls back to
   * revoking the current Flarum token by `Token` header.
   */
  async logout(): Promise<ForumLogoutResultDto> {
    const keycloak = await this.#keycloakToken()
    const token = await this.#flarumToken()
    let revoked = 0
    let mode: ForumLogoutResultDto['mode'] = 'none'

    if (keycloak !== null && keycloak !== '') {
      const result = await this.#request(`${this.#base}/api/werden/forum/logout`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${keycloak}` },
        body: '{}',
      })
      const body = record(result.json)
      if (result.status === 200 && body?.ok === true) {
        revoked = typeof body.revoked === 'number' && Number.isFinite(body.revoked) ? body.revoked : 0
        mode = 'keycloak'
      }
    }

    if (revoked === 0 && token !== null && token !== '') {
      const result = await this.#request(`${this.#base}/api/werden/forum/logout`, {
        method: 'POST',
        headers: { Authorization: `Token ${token}` },
        body: '{}',
      })
      const body = record(result.json)
      if (result.status === 200 && body?.ok === true) {
        revoked = typeof body.revoked === 'number' && Number.isFinite(body.revoked) ? body.revoked : 0
        mode = 'flarum-token'
      }
    }

    await this.#credentials.unset('flarumToken')
    await this.#credentials.unset('sessionUser')
    return { ok: true, revoked, mode }
  }
}
