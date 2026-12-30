import { listenFetchSafeServer } from '../../../../scripts/test-support/fetch-safe-ports.ts'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { EventEmitter } from 'node:events'
import { createServer } from 'node:http'
import type { IncomingMessage, ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { Writable } from 'node:stream'
import { Context } from '@deepseek-ai/cordis'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  ANNOUNCEMENTS_ASSET_PATH,
  resetAnnouncementFeedCache,
  serveAnnouncements,
  type AnnouncementFeedCache,
} from '../src/announcements.ts'
import { RELEASE_NOTES_UNAVAILABLE } from '../src/updater-model.ts'
import * as bridgePlugin from '../src/index.ts'

const API = 'https://api.github.test'
const RAW = 'https://raw.test'
const NPM = 'https://registry.npm.test'
const OBS = 'https://obs.test/latest.json'

const tempDirs: string[] = []
afterEach(() => {
  while (tempDirs.length > 0) rmSync(tempDirs.pop()!, { recursive: true, force: true })
  resetAnnouncementFeedCache()
})

function tempAsset(content: string): string {
  const dir = mkdtempSync(join(tmpdir(), 'werden-announcements-'))
  tempDirs.push(dir)
  const path = join(dir, 'announcements.json')
  writeFileSync(path, content, 'utf8')
  return path
}

function fakeResponse() {
  const chunks: Buffer[] = []
  let statusCode = 0
  let headers: Record<string, string | number> = {}
  const stream = new Writable({
    write(chunk, _encoding, callback) {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk))
      callback()
    },
  })
  const res = Object.assign(stream, {
    writeHead(code: number, h: Record<string, string | number> = {}) {
      statusCode = code
      headers = { ...headers, ...h }
      return res
    },
  }) as unknown as ServerResponse
  return {
    res,
    get statusCode() { return statusCode },
    get headers() { return headers },
    body: () => Buffer.concat(chunks),
  }
}

function fakeReq(method: 'GET' | 'HEAD' = 'GET', refresh = false): IncomingMessage {
  return Object.assign(new EventEmitter(), {
    method,
    headers: refresh ? { 'x-werden-announcements-refresh': '1' } : {},
  }) as unknown as IncomingMessage
}

function json(value: unknown, status = 200): Response {
  return new Response(JSON.stringify(value), { status, headers: { 'content-type': 'application/json' } })
}

function githubRelease(body: string, tag = 'v0.3.0') {
  return {
    tag_name: tag,
    name: `Werden Science ${tag}`,
    body,
    draft: false,
    prerelease: false,
    published_at: '2026-12-28T00:00:00Z',
    html_url: `https://github.com/YangAeronautics/Werden-Science/releases/tag/${tag}`,
  }
}

function liveOptions(fetchImpl: typeof fetch, cache: AnnouncementFeedCache, extra: Record<string, unknown> = {}) {
  return {
    fetchImpl,
    apiBaseUrl: API,
    rawBaseUrl: RAW,
    npmRegistryUrl: NPM,
    obsLatestUrl: OBS,
    timeoutMs: 500,
    cache,
    cacheTtlMs: 60_000,
    getCurrentVersion: () => '0.2.0',
    ...extra,
  }
}

async function serveLive(
  fetchImpl: typeof fetch,
  cache: AnnouncementFeedCache,
  options: { refresh?: boolean; extra?: Record<string, unknown> } = {},
) {
  const out = fakeResponse()
  const handled = await serveAnnouncements(
    'announcements',
    fakeReq('GET', options.refresh === true),
    out.res,
    new AbortController().signal,
    liveOptions(fetchImpl, cache, options.extra),
  )
  expect(handled).toBe(true)
  return { out, body: JSON.parse(out.body().toString('utf8')) as Record<string, unknown> }
}

describe('announcements packaged links', () => {
  it('ships only verified public links and never bakes release notes into the package', () => {
    const parsed = JSON.parse(readFileSync(ANNOUNCEMENTS_ASSET_PATH, 'utf8')) as {
      schemaVersion?: unknown
      kind?: unknown
      items?: Array<Record<string, unknown>>
    }
    expect(parsed.schemaVersion).toBe(1)
    expect(parsed.kind).toBe('werden-research-announcements')
    const items = parsed.items ?? []
    expect(items.every(item => item.type === 'link')).toBe(true)
    expect(items.some(item => item.type === 'release')).toBe(false)
    expect(items.map(item => item.id)).toEqual([
      'link-download-install',
      'link-progress',
      'link-community-forum',
      'announcement-27',
    ])
    expect(items.find(item => item.id === 'announcement-27')).toMatchObject({
      type: 'link',
      title: 'Werden Science v0.3.1 已发布：全渠道一键更新，安装改为 GitHub 版本归档',
      summary: expect.stringContaining('26 个 @werden-science/* 包升级至 0.3.1'),
      publishedAt: '2026-12-30',
      url: 'https://community.werdenai.com/d/27',
    })
    expect(JSON.stringify(parsed)).not.toContain('v0.1.0-r5 已发布')
  })
})

describe('announcements live route', () => {
  it('serves the current GitHub Release body and public links, not packaged v0.1.0 notes', async () => {
    const cache: AnnouncementFeedCache = { payload: null, cachedAt: null }
    const fetchImpl = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.endsWith('/releases/latest')) return json(githubRelease('First published notes'))
      if (url.includes('/packages/bundle/science/package.json') || url.includes('/raw.test/')) {
        return json({ message: 'Not Found' }, 404)
      }
      throw new Error(`unexpected fetch: ${url}`)
    }) as unknown as typeof fetch

    const { out, body } = await serveLive(fetchImpl, cache)
    expect(out.statusCode).toBe(200)
    expect(out.headers['Cache-Control']).toBe('no-store')
    expect(body.source).toBe('live-network')
    expect(body.notesSource).toBe('github-release-body')
    expect(body.discoverySource).toBe('github')
    expect(body.degraded).toBe(false)
    const items = body.items as Array<Record<string, unknown>>
    expect(items[0]).toMatchObject({
      id: 'release-v0.3.0',
      type: 'release',
      version: '0.3.0',
      body: 'First published notes',
      updateAvailable: true,
      notesAvailable: true,
    })
    expect(items.some(item => item.id === 'release-v0.1.0-r5')).toBe(false)
    expect(items.filter(item => item.type === 'link')).toHaveLength(4)

    const head = fakeResponse()
    await serveAnnouncements('announcements', fakeReq('HEAD'), head.res, new AbortController().signal, liveOptions(fetchImpl, cache))
    expect(head.statusCode).toBe(200)
    expect(head.body().byteLength).toBe(0)

    const other = fakeResponse()
    expect(await serveAnnouncements('snapshot', fakeReq('GET'), other.res, new AbortController().signal)).toBe(false)
  })

  it('shows edited GitHub notes on a later forced fetch without changing version identity', async () => {
    const cache: AnnouncementFeedCache = { payload: null, cachedAt: null }
    let notes = 'Original notes'
    const fetchImpl = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.endsWith('/releases/latest')) return json(githubRelease(notes))
      if (url.includes('/raw.test/')) return json({ message: 'Not Found' }, 404)
      throw new Error(`unexpected fetch: ${url}`)
    }) as unknown as typeof fetch

    const first = await serveLive(fetchImpl, cache)
    expect((first.body.items as Array<Record<string, unknown>>)[0]).toMatchObject({
      id: 'release-v0.3.0',
      version: '0.3.0',
      body: 'Original notes',
    })

    notes = 'Edited later on GitHub'
    const cached = await serveLive(fetchImpl, cache)
    expect((cached.body.items as Array<Record<string, unknown>>)[0]?.body).toBe('Original notes')

    const refreshed = await serveLive(fetchImpl, cache, { refresh: true })
    expect((refreshed.body.items as Array<Record<string, unknown>>)[0]).toMatchObject({
      id: 'release-v0.3.0',
      version: '0.3.0',
      body: 'Edited later on GitHub',
    })
  })

  it('refreshes cached notes after the TTL so a later GitHub edit is not stuck forever', async () => {
    const cache: AnnouncementFeedCache = { payload: null, cachedAt: null }
    let now = 1_000
    let notes = 'TTL original'
    const fetchImpl = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.endsWith('/releases/latest')) return json(githubRelease(notes))
      if (url.includes('/raw.test/')) return json({ message: 'Not Found' }, 404)
      throw new Error(`unexpected fetch: ${url}`)
    }) as unknown as typeof fetch

    await serveLive(fetchImpl, cache, { extra: { now: () => now, cacheTtlMs: 50 } })
    notes = 'TTL edited'
    now = 1_020
    const withinTtl = await serveLive(fetchImpl, cache, { extra: { now: () => now, cacheTtlMs: 50 } })
    expect((withinTtl.body.items as Array<Record<string, unknown>>)[0]?.body).toBe('TTL original')
    now = 1_080
    const afterTtl = await serveLive(fetchImpl, cache, { extra: { now: () => now, cacheTtlMs: 50 } })
    expect((afterTtl.body.items as Array<Record<string, unknown>>)[0]?.body).toBe('TTL edited')
  })

  it('falls back to npm for version identity and still reads GitHub notes when available', async () => {
    const cache: AnnouncementFeedCache = { payload: null, cachedAt: null }
    const fetchImpl = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.endsWith('/releases/latest')) return json({ message: 'rate' }, 403)
      if (url.includes('/releases?')) return json({ message: 'rate' }, 403)
      if (url === `${NPM}/@werden-science%2fdsh-science/latest`) {
        return json({ version: '0.3.0', engines: { dsh: '>=0.3.0-rc.1 <0.4.0-0' } })
      }
      if (url.endsWith('/releases/tags/v0.3.0')) return json(githubRelease('Notes from GitHub after npm discovery'))
      if (url.includes('/raw.test/')) return json({ message: 'Not Found' }, 404)
      throw new Error(`unexpected fetch: ${url}`)
    }) as unknown as typeof fetch

    const { body } = await serveLive(fetchImpl, cache)
    expect(body.discoverySource).toBe('npm')
    expect((body.items as Array<Record<string, unknown>>)[0]).toMatchObject({
      version: '0.3.0',
      body: 'Notes from GitHub after npm discovery',
      notesAvailable: true,
    })
  })

  it('says notes are temporarily unavailable when the version is known but GitHub notes cannot be fetched', async () => {
    const cache: AnnouncementFeedCache = { payload: null, cachedAt: null }
    const fetchImpl = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.includes('api.github.test')) return json({ message: 'rate' }, 403)
      if (url === `${NPM}/@werden-science%2fdsh-science/latest`) {
        return json({ version: '0.3.0', engines: { dsh: '>=0.3.0-rc.1 <0.4.0-0' } })
      }
      throw new Error(`unexpected fetch: ${url}`)
    }) as unknown as typeof fetch

    const { body } = await serveLive(fetchImpl, cache)
    expect(body.degraded).toBe(true)
    expect(body.reason).toBe(RELEASE_NOTES_UNAVAILABLE)
    expect((body.items as Array<Record<string, unknown>>)[0]).toMatchObject({
      version: '0.3.0',
      body: RELEASE_NOTES_UNAVAILABLE,
      notesAvailable: false,
    })
    expect(JSON.stringify(body)).not.toContain('v0.1.0-r5 已发布')
  })

  it('labels cached text when the network fails after a successful fetch', async () => {
    const cache: AnnouncementFeedCache = { payload: null, cachedAt: null }
    let online = true
    const fetchImpl = vi.fn(async (input: RequestInfo | URL) => {
      if (!online) throw new TypeError('fetch failed')
      const url = String(input)
      if (url.endsWith('/releases/latest')) return json(githubRelease('Cached notes'))
      if (url.includes('/raw.test/')) return json({ message: 'Not Found' }, 404)
      throw new Error(`unexpected fetch: ${url}`)
    }) as unknown as typeof fetch

    await serveLive(fetchImpl, cache)
    online = false
    const offline = await serveLive(fetchImpl, cache, { refresh: true })
    expect(offline.body.cached).toBe(true)
    expect(offline.body.degraded).toBe(true)
    expect(String(offline.body.reason)).toContain('缓存')
    expect((offline.body.items as Array<Record<string, unknown>>)[0]?.body).toBe('Cached notes')
  })

  it('returns an explicit degraded feed when every source fails and there is no cache', async () => {
    const cache: AnnouncementFeedCache = { payload: null, cachedAt: null }
    const fetchImpl = vi.fn(async () => {
      throw new TypeError('fetch failed')
    }) as unknown as typeof fetch
    const { out, body } = await serveLive(fetchImpl, cache)
    expect(out.statusCode).toBe(200)
    expect(body.degraded).toBe(true)
    expect(body.cached).toBe(false)
    expect((body.items as Array<Record<string, unknown>>).every(item => item.type === 'link')).toBe(true)
    expect(JSON.stringify(body)).not.toContain('release-v0.1.0-r5')
  })

  it('does not write a body when the request is already aborted', async () => {
    const controller = new AbortController()
    controller.abort()
    const out = fakeResponse()
    const handled = await serveAnnouncements('announcements', fakeReq('GET'), out.res, controller.signal)
    expect(handled).toBe(true)
    expect(out.statusCode).toBe(0)
    expect(out.body().byteLength).toBe(0)
  })

  it('does not offer an update when the installed version is unknown', async () => {
    const cache: AnnouncementFeedCache = { payload: null, cachedAt: null }
    const fetchImpl = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.endsWith('/releases/latest')) return json(githubRelease('Notes'))
      if (url.includes('/raw.test/')) return json({ message: 'Not Found' }, 404)
      throw new Error(`unexpected fetch: ${url}`)
    }) as unknown as typeof fetch
    const { body } = await serveLive(fetchImpl, cache, { extra: { getCurrentVersion: () => null } })
    expect((body.items as Array<Record<string, unknown>>)[0]).toMatchObject({
      version: '0.3.0',
      updateAvailable: false,
    })
    expect(String((body.items as Array<Record<string, unknown>>)[0]?.title)).not.toContain('可更新')
  })

  it('recomputes updateAvailable from the current installed version on a cache hit', async () => {
    const cache: AnnouncementFeedCache = { payload: null, cachedAt: null }
    let current = '0.2.0'
    const fetchImpl = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.endsWith('/releases/latest')) return json(githubRelease('Notes'))
      if (url.includes('/raw.test/')) return json({ message: 'Not Found' }, 404)
      throw new Error(`unexpected fetch: ${url}`)
    }) as unknown as typeof fetch
    const first = await serveLive(fetchImpl, cache, { extra: { getCurrentVersion: () => current } })
    expect((first.body.items as Array<Record<string, unknown>>)[0]).toMatchObject({ updateAvailable: true })
    current = '0.3.0'
    const cached = await serveLive(fetchImpl, cache, { extra: { getCurrentVersion: () => current } })
    expect((cached.body.items as Array<Record<string, unknown>>)[0]).toMatchObject({
      version: '0.3.0',
      updateAvailable: false,
    })
    expect(String((cached.body.items as Array<Record<string, unknown>>)[0]?.title)).not.toContain('可更新')
  })

  it('keeps GitHub semver ranges and profile placeholders in the live release body', async () => {
    const cache: AnnouncementFeedCache = { payload: null, cachedAt: null }
    const notes = [
      'engines.dsh: ">=0.3.0-rc.1 <0.4.0-0"',
      'dsh plugin --profile <你的 Web profile> add github:YangAeronautics/Werden-Science#v0.3.0',
      'x'.repeat(4500),
    ].join('\n')
    const fetchImpl = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.endsWith('/releases/latest')) return json(githubRelease(notes))
      if (url.includes('/raw.test/')) return json({ message: 'Not Found' }, 404)
      throw new Error(`unexpected fetch: ${url}`)
    }) as unknown as typeof fetch
    const { body } = await serveLive(fetchImpl, cache)
    const releaseBody = String((body.items as Array<Record<string, unknown>>)[0]?.body)
    expect(releaseBody).toContain('<0.4.0-0')
    expect(releaseBody).toContain('<你的 Web profile>')
    expect(releaseBody.length).toBeGreaterThan(4000)
  })

  it('still accepts a custom asset path for public links', async () => {
    const cache: AnnouncementFeedCache = { payload: null, cachedAt: null }
    const fetchImpl = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.endsWith('/releases/latest')) return json(githubRelease('Notes'))
      if (url.includes('/raw.test/')) return json({ message: 'Not Found' }, 404)
      throw new Error(`unexpected fetch: ${url}`)
    }) as unknown as typeof fetch
    const assetPath = tempAsset(JSON.stringify({
      items: [{ id: 'link-only', type: 'link', title: 'Only link', publishedAt: '2026-12-24', url: 'https://research.werdenai.com/' }],
    }))
    const { body } = await serveLive(fetchImpl, cache, { extra: { assetPath } })
    expect((body.items as Array<Record<string, unknown>>).map(item => item.id)).toEqual(['release-v0.3.0', 'link-only'])
  })
})

async function withMountedBridge<T>(
  run: (api: {
    owner: (path: string, init?: RequestInit) => Promise<Response>
    anonymous: (path: string, init?: RequestInit) => Promise<Response>
  }) => Promise<T>,
): Promise<T> {
  const ctx = new Context()
  let handler: ((req: IncomingMessage, res: ServerResponse) => Promise<void>) | undefined
  const server = createServer((req, res) => (handler ? void handler(req, res) : res.writeHead(404).end()))
  await listenFetchSafeServer(server)
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/werden/api/`
  const binding = { sessionId: 'mine', presetId: 'werden-supervisor', topicId: 'test-topic', title: 'Topic session' }
  const workspace = {
    evidence: { anchor: (id: string) => ({ anchorId: id, parseId: 'p1', page: 1, precision: 'page', bbox: null }) },
    listBindings: () => [binding],
    getBinding: (id: string) => (id === 'mine' ? binding : undefined),
    snapshot: () => ({ nodes: [{ id: 'n1', kind: 'literature' }], edges: [], topics: [] }),
    topicObjectSnapshot: () => ({ topics: [], objects: [], objectEdges: [], ghostObjects: [] }),
    canvasObjectGraph: () => ({ topics: [], objects: [], objectEdges: [], ghostObjects: [], topicCanvases: [] }),
    listOperations: () => [],
    runs: { runningObjectIds: () => [], listActive: () => [] },
    getActiveObjectScope: async (id: string) => (id === '99820000-0000-4000-8000-000000000001' ? { kind: 'survey' } : null),
    listCustomPresets: () => [],
    latestEventSeq: () => 0,
    eventsSince: () => [],
    appendEvent() {},
  }
  const send = vi.fn(async () => ({ opId: 'op-1' }))
  const state = vi.fn(async () => ({ running: false }))
  for (const [key, value] of Object.entries({
    webServer: {
      register: (r: { path: string; handler: typeof handler }) => {
        expect(r.path).toBe('/werden/api')
        handler = r.handler
        return () => {
          handler = undefined
        }
      },
    },
    connection: {
      fetch: { register: () => async () => {} },
      admit: (req: IncomingMessage) =>
        req.headers.cookie === 'owner'
          ? { peer: { principal: { kind: 'owner' }, signal: new AbortController().signal } }
          : { rejection: 401 },
    },
    werdenWorkspace: workspace,
    werdenObjects: { read: async (_id: string, file: string, n: number) => `${file}:${n}` },
    werdenAgents: { listDomains: () => [], sendToSession: send },
    sessionController: { state, prompt: send, events: async () => ({ records: [], hasMore: false }) },
  })) ctx.provide(key as never, value as never)
  const fiber = ctx.plugin(bridgePlugin, {
    fetchImpl: (async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.includes('/releases/latest')) return json(githubRelease('Mounted GitHub notes'))
      if (url.includes('package.json')) return json({ message: 'Not Found' }, 404)
      if (url.includes('registry.npmjs.org') || url.includes('myhuaweicloud.com')) return json({ message: 'Not Found' }, 404)
      throw new Error(`unexpected fetch: ${url}`)
    }) as typeof fetch,
    updater: { autoCheck: false },
  })
  await fiber.await()
  try {
    const request = (cookie?: string) => (path: string, init: RequestInit = {}) =>
      fetch(base + path, {
        ...init,
        headers: {
          ...(init.headers as Record<string, string> | undefined),
          ...(cookie ? { cookie } : {}),
        },
      })
    return await run({ owner: request('owner'), anonymous: request() })
  } finally {
    await ctx.fiber.dispose()
    server.closeAllConnections()
    await new Promise<void>(resolve => server.close(() => resolve()))
  }
}

describe('announcements through the mounted bridge HTTP handler', () => {
  it('serves GET/HEAD /werden/api/announcements and leaves other routes untouched', async () => {
    await withMountedBridge(async ({ owner, anonymous }) => {
      const get = await owner('announcements')
      expect(get.status).toBe(200)
      expect(get.headers.get('content-type')).toBe('application/json; charset=utf-8')
      expect(get.headers.get('cache-control')).toBe('no-store')
      expect(get.headers.get('x-content-type-options')).toBe('nosniff')
      const text = await get.text()
      expect(Number(get.headers.get('content-length'))).toBe(Buffer.byteLength(text))
      const body = JSON.parse(text) as {
        schemaVersion?: unknown
        notesSource?: unknown
        items?: Array<Record<string, unknown>>
      }
      expect(body.schemaVersion).toBe(1)
      expect(body.notesSource).toBe('github-release-body')
      expect(body.items?.[0]).toMatchObject({ id: 'release-v0.3.0', body: 'Mounted GitHub notes' })
      expect(body.items?.some(item => item.id === 'release-v0.1.0-r5')).toBe(false)

      const head = await owner('announcements', { method: 'HEAD' })
      expect(head.status).toBe(200)
      expect(head.headers.get('content-length')).toBe(String(Buffer.byteLength(text)))
      expect((await head.arrayBuffer()).byteLength).toBe(0)

      expect((await anonymous('announcements')).status).toBe(401)

      const post = await owner('announcements', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: '{}',
      })
      expect([404, 405]).toContain(post.status)
      expect(post.status).not.toBe(200)

      const nested = await owner('announcements/not-a-route')
      expect(nested.status).toBe(404)
      const padded = await owner('announcements/')
      expect(padded.status).toBe(404)

      const snapshot = await owner('snapshot')
      expect(snapshot.status).toBe(200)
      expect(await snapshot.json()).toMatchObject({ bindings: expect.any(Array) })
      expect((await owner('pdf-worker')).status).toBe(200)
    })
  })
})
