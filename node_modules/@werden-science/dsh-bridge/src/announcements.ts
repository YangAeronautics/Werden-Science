import { readFile } from 'node:fs/promises'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { fileURLToPath } from 'node:url'
import {
  RELEASE_NOTES_UNAVAILABLE,
  UPDATER_API_BASE,
  UPDATER_NPM_REGISTRY,
  UPDATER_OBS_LATEST_URL,
  discoverLatestStableRelease,
  type LatestStableRelease,
  type ReleaseDiscoverySource,
} from './updater-model.ts'
import { compareReleaseVersions, isValidReleaseVersion } from './updater-version.ts'

/**
 * Live announcement feed for the workbench bell.
 *
 * Version identity is discovered at runtime: GitHub Releases, then npm, then OBS.
 * Update copy always comes from the GitHub Release body when that body can be fetched.
 * Packaged `announcements.json` may still contribute non-release links, never the latest release text.
 */
export const ANNOUNCEMENTS_ASSET_PATH = fileURLToPath(new URL('../assets/announcements.json', import.meta.url))
export const ANNOUNCEMENTS_CACHE_TTL_MS = 60_000

export interface AnnouncementFeedCache {
  payload: Record<string, unknown> | null
  cachedAt: number | null
}

export interface AnnouncementServeOptions {
  readonly assetPath?: string
  readonly fetchImpl?: typeof fetch
  readonly apiBaseUrl?: string
  readonly rawBaseUrl?: string
  readonly npmRegistryUrl?: string
  readonly obsLatestUrl?: string
  readonly timeoutMs?: number
  readonly cacheTtlMs?: number
  readonly cache?: AnnouncementFeedCache
  readonly now?: () => number
  readonly getCurrentVersion?: () => string | null | Promise<string | null>
  readonly forceRefresh?: boolean
}

const defaultCache: AnnouncementFeedCache = { payload: null, cachedAt: null }

export function resetAnnouncementFeedCache(cache: AnnouncementFeedCache = defaultCache): void {
  cache.payload = null
  cache.cachedAt = null
}

function isAnnouncementManifest(value: unknown): value is { items: unknown[] } {
  return value !== null && typeof value === 'object' && Array.isArray((value as { items?: unknown }).items)
}

function replyJson(res: ServerResponse, status: number, body: unknown): void {
  if (res.destroyed || res.writableEnded) return
  const payload = Buffer.from(JSON.stringify(body), 'utf8')
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': payload.byteLength,
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  })
  res.end(payload)
}

function replyRaw(req: IncomingMessage, res: ServerResponse, body: unknown): void {
  if (res.destroyed || res.writableEnded) return
  const payload = Buffer.from(JSON.stringify(body), 'utf8')
  res.writeHead(200, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': payload.byteLength,
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  })
  res.end(req.method === 'HEAD' ? undefined : payload)
}

async function readStaticLinks(assetPath: string): Promise<Array<Record<string, unknown>>> {
  try {
    const parsed: unknown = JSON.parse(await readFile(assetPath, 'utf8'))
    if (!isAnnouncementManifest(parsed)) return []
    return parsed.items.filter((item): item is Record<string, unknown> => {
      if (item === null || typeof item !== 'object' || Array.isArray(item)) return false
      return (item as { type?: unknown }).type === 'link'
    })
  } catch (error) {
    void error
    return []
  }
}

function isNewerThanInstalled(latest: string, current: string | null): boolean {
  if (!current || !isValidReleaseVersion(current) || !isValidReleaseVersion(latest)) return false
  return compareReleaseVersions(latest, current) > 0
}

function releaseBaseTitle(title: unknown): string {
  const text = typeof title === 'string' ? title : ''
  return text.endsWith('（可更新）') ? text.slice(0, -'（可更新）'.length) : text
}

function withCurrentVersion(payload: Record<string, unknown>, currentVersion: string | null): Record<string, unknown> {
  const items = Array.isArray(payload.items) ? payload.items : []
  return {
    ...payload,
    items: items.map(item => {
      if (item === null || typeof item !== 'object' || Array.isArray(item)) return item
      const record = item as Record<string, unknown>
      if (record.type !== 'release' || typeof record.version !== 'string') return item
      const updateAvailable = isNewerThanInstalled(record.version, currentVersion)
      const title = releaseBaseTitle(record.title)
      return {
        ...record,
        title: updateAvailable ? `${title}（可更新）` : title,
        pinned: updateAvailable,
        updateAvailable,
      }
    }),
  }
}

function releaseItem(release: LatestStableRelease, updateAvailable: boolean): Record<string, unknown> {
  const summary = release.notesAvailable
    ? release.notes.split('\n').find(line => line.trim()) ?? release.notes
    : RELEASE_NOTES_UNAVAILABLE
  return {
    id: `release-v${release.version}`,
    type: 'release',
    channel: 'stable',
    version: release.version,
    title: updateAvailable ? `${release.title}（可更新）` : release.title,
    summary: summary.slice(0, 240),
    body: release.notesAvailable ? release.notes : RELEASE_NOTES_UNAVAILABLE,
    publishedAt: release.publishedAt ?? new Date().toISOString(),
    url: release.htmlUrl,
    pinned: updateAvailable,
    notesAvailable: release.notesAvailable,
    discoverySource: release.discoverySource,
    updateAvailable,
  }
}

function buildPayload(options: {
  release: LatestStableRelease | null
  links: Array<Record<string, unknown>>
  currentVersion: string | null
  degraded: boolean
  cached: boolean
  reason: string | null
  discoverySource: ReleaseDiscoverySource | null
  nowIso: string
}): Record<string, unknown> {
  const items: Array<Record<string, unknown>> = []
  if (options.release) {
    items.push(releaseItem(options.release, isNewerThanInstalled(options.release.version, options.currentVersion)))
  }
  items.push(...options.links)
  return {
    schemaVersion: 1,
    kind: 'werden-research-announcements',
    updatedAt: options.nowIso,
    source: options.cached ? 'cached-network' : 'live-network',
    discoverySource: options.discoverySource,
    notesSource: 'github-release-body',
    degraded: options.degraded,
    cached: options.cached,
    reason: options.reason,
    channels: {
      stable: options.release
        ? {
            label: 'Stable',
            latestTag: options.release.tag,
            latestVersion: options.release.version,
            url: options.release.htmlUrl,
          }
        : null,
      next: null,
    },
    items,
  }
}

async function loadLiveFeed(options: AnnouncementServeOptions, signal: AbortSignal): Promise<Record<string, unknown>> {
  const cache = options.cache ?? defaultCache
  const now = options.now ?? (() => Date.now())
  const ttl = options.cacheTtlMs ?? ANNOUNCEMENTS_CACHE_TTL_MS
  const links = await readStaticLinks(options.assetPath ?? ANNOUNCEMENTS_ASSET_PATH)
  const currentVersion = options.getCurrentVersion ? await options.getCurrentVersion() : null
  const nowMs = now()

  if (
    !options.forceRefresh &&
    cache.payload &&
    cache.cachedAt !== null &&
    nowMs - cache.cachedAt < ttl
  ) {
    return withCurrentVersion(cache.payload, currentVersion)
  }

  try {
    const release = await discoverLatestStableRelease({
      channel: 'stable',
      currentVersion: currentVersion && isValidReleaseVersion(currentVersion) ? currentVersion : '0.0.0',
      fetchImpl: options.fetchImpl ?? fetch,
      apiBaseUrl: options.apiBaseUrl ?? UPDATER_API_BASE,
      rawBaseUrl: options.rawBaseUrl,
      npmRegistryUrl: options.npmRegistryUrl ?? UPDATER_NPM_REGISTRY,
      obsLatestUrl: options.obsLatestUrl ?? UPDATER_OBS_LATEST_URL,
      timeoutMs: options.timeoutMs ?? 8000,
      signal,
    })
    const payload = buildPayload({
      release,
      links,
      currentVersion,
      degraded: release !== null && !release.notesAvailable,
      cached: false,
      reason: release !== null && !release.notesAvailable ? RELEASE_NOTES_UNAVAILABLE : null,
      discoverySource: release?.discoverySource ?? null,
      nowIso: new Date(nowMs).toISOString(),
    })
    cache.payload = payload
    cache.cachedAt = nowMs
    return payload
  } catch (error) {
    if (signal.aborted) throw error
    const reason = error instanceof Error ? error.message : '无法连接更新源，请检查网络后重试。'
    if (cache.payload) {
      return {
        ...withCurrentVersion(cache.payload, currentVersion),
        cached: true,
        degraded: true,
        source: 'cached-network',
        reason: `当前离线或更新源不可用，以下为缓存内容。${reason}`,
      }
    }
    return buildPayload({
      release: null,
      links,
      currentVersion,
      degraded: true,
      cached: false,
      reason,
      discoverySource: null,
      nowIso: new Date(nowMs).toISOString(),
    })
  }
}

/**
 * Serve the live announcement feed at `GET/HEAD /werden/api/announcements`.
 *
 * Release items come from the network. Static links may still come from the packaged JSON.
 * Network failure returns 200 with `degraded: true` so the client can show an explicit offline state
 * without pretending the old static v0.1.0 feed is current.
 */
export async function serveAnnouncements(
  route: string,
  req: IncomingMessage,
  res: ServerResponse,
  signal: AbortSignal,
  assetPathOrOptions: string | AnnouncementServeOptions = {},
): Promise<boolean> {
  if (route !== 'announcements') return false
  const options: AnnouncementServeOptions =
    typeof assetPathOrOptions === 'string' ? { assetPath: assetPathOrOptions } : assetPathOrOptions

  try {
    signal.throwIfAborted()
    const forceRefresh = req.headers['x-werden-announcements-refresh'] === '1'
    const payload = await loadLiveFeed({ ...options, forceRefresh: options.forceRefresh || forceRefresh }, signal)
    signal.throwIfAborted()
    replyRaw(req, res, payload)
    return true
  } catch (error) {
    if (signal.aborted) return true
    void error
    replyJson(res, 503, { code: 'ANNOUNCEMENTS_UNAVAILABLE', message: '公告源暂不可用' })
    return true
  }
}
