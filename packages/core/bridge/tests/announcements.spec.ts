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
import { ANNOUNCEMENTS_ASSET_PATH, serveAnnouncements } from '../src/announcements.ts'
import * as bridgePlugin from '../src/index.ts'

const tempDirs: string[] = []
afterEach(() => {
  while (tempDirs.length > 0) rmSync(tempDirs.pop()!, { recursive: true, force: true })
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

function fakeReq(method: 'GET' | 'HEAD' = 'GET'): IncomingMessage {
  return Object.assign(new EventEmitter(), { method, headers: {} }) as unknown as IncomingMessage
}

describe('announcements static route', () => {
  it('ships the verified v0.2.1 feed: release-v0.2.0 + r5/r4/r3, three links and forum announcement-24 (no next)', () => {
    // Content source: 内容与物料 announcements.v2.next.json (2026-12-26); facts confirmed by 发布与运维.
    // The released v0.2.0 asset (6 items) is untouched; this 0.2.1 feed adds release-v0.2.0 (pinned, r5
    // unpinned) and forum announcement discussion 24 from the real post.
    const parsed = JSON.parse(readFileSync(ANNOUNCEMENTS_ASSET_PATH, 'utf8')) as {
      schemaVersion?: unknown
      kind?: unknown
      updatedAt?: unknown
      channels?: { stable?: Record<string, unknown>; next?: unknown }
      items?: Array<Record<string, unknown>>
    }
    expect(parsed.schemaVersion).toBe(1)
    expect(parsed.kind).toBe('werden-research-announcements')
    expect(parsed.updatedAt).toBe('2026-12-26')
    expect(parsed.channels?.stable).toMatchObject({
      label: 'Stable',
      latestTag: 'v0.2.0',
      latestVersion: '0.2.0',
      url: 'https://github.com/YangAeronautics/Werden-Science/releases/tag/v0.2.0',
    })
    expect(parsed.channels?.next).toBeNull()

    const items = parsed.items ?? []
    expect(items).toHaveLength(8)
    expect(items.map(item => item.id)).toEqual([
      'release-v0.2.0',
      'release-v0.1.0-r5',
      'release-v0.1.0-r4',
      'release-v0.1.0-r3',
      'link-download-install',
      'link-progress',
      'link-community-forum',
      'announcement-24',
    ])
    expect(new Set(items.map(item => item.id)).size).toBe(8)
    expect(items.some(item => item.channel === 'next')).toBe(false)

    const releases = items.filter(item => item.type === 'release')
    const links = items.filter(item => item.type === 'link')
    const announcements = items.filter(item => item.type === 'announcement')
    expect(releases).toHaveLength(4)
    expect(links).toHaveLength(3)
    expect(announcements).toHaveLength(1)
    expect(releases.map(item => [item.id, item.channel, item.version, item.pinned])).toEqual([
      ['release-v0.2.0', 'stable', '0.2.0', true],
      ['release-v0.1.0-r5', 'stable', '0.1.0-r5', false],
      ['release-v0.1.0-r4', 'stable', '0.1.0-r4', false],
      ['release-v0.1.0-r3', 'stable', '0.1.0-r3', false],
    ])
    expect(releases.map(item => item.publishedAt)).toEqual([
      '2026-12-26T00:36:48Z',
      '2026-12-24T09:35:58Z',
      '2026-12-23T04:12:28Z',
      '2026-12-22T02:29:24Z',
    ])
    expect(items.filter(item => item.pinned).map(item => item.id)).toEqual(['release-v0.2.0'])
    for (const release of releases) {
      expect(release.url).toBe(`https://github.com/YangAeronautics/Werden-Science/releases/tag/v${String(release.version)}`)
      expect(typeof release.title).toBe('string')
      expect(String(release.title).length).toBeGreaterThan(0)
      expect(typeof release.body).toBe('string')
      expect(String(release.body).length).toBeGreaterThan(0)
    }
    expect(links.map(item => [item.id, item.publishedAt, item.url])).toEqual([
      ['link-download-install', '2026-12-24', 'https://research.werdenai.com/download/'],
      ['link-progress', '2026-12-24', 'https://research.werdenai.com/progress/'],
      ['link-community-forum', '2026-12-25', 'https://community.werdenai.com/'],
    ])
    // v0.2.0 link copy from 内容与物料 announcements.v2.next.json: the download page now says v0.2.0
    // and the forum summary no longer claims there are no official announcements (announcement-24 is live).
    expect(links.find(item => item.id === 'link-download-install')).toMatchObject({
      title: '下载与安装：v0.2.0 安装方式与兼容矩阵',
      summary: '查看 Web / Desktop 安装步骤、v0.2.0 与历史修订的安装兼容矩阵与验收证据。',
    })
    expect(links.find(item => item.id === 'link-community-forum')?.summary).toBe(
      '官方公告、使用经验、问题求助、产品建议与成果展示。',
    )

    // Forum announcement discussion 24: real title / URL / publishedAt, no channel or version.
    const announcement = announcements[0]!
    expect(announcement.id).toBe('announcement-24')
    expect(announcement.title).toBe('Werden Science v0.2.0 已发布：支持 DSH 0.3.0-rc.1–rc.5，新增公告栏与科研账号')
    expect(announcement.publishedAt).toBe('2026-12-26T05:05:14+00:00')
    expect(announcement.url).toBe(
      'https://community.werdenai.com/d/24-werden-science-v020-yi-fa-bu-zhi-chi-dsh-030-rc1-rc5xin-zeng-gong-gao-lan-yu-ke-yan-zhang-hao',
    )
    expect(announcement.pinned).toBe(false)
    expect(announcement.channel).toBeUndefined()
    expect(announcement.version).toBeUndefined()

    for (const item of items) {
      expect(typeof item.id).toBe('string')
      expect(typeof item.title).toBe('string')
      expect(Number.isFinite(Date.parse(String(item.publishedAt)))).toBe(true)
      expect(String(item.url)).toMatch(/^https:\/\//)
      if (item.type !== 'release') {
        expect(item.channel).toBeUndefined()
        expect(item.version).toBeUndefined()
      }
    }
  })

  it('serves the feed as same-origin JSON with no-store framing headers', async () => {
    const controller = new AbortController()
    const out = fakeResponse()
    const handled = await serveAnnouncements('announcements', fakeReq('GET'), out.res, controller.signal)
    expect(handled).toBe(true)
    expect(out.statusCode).toBe(200)
    expect(out.headers['Content-Type']).toBe('application/json; charset=utf-8')
    expect(out.headers['Cache-Control']).toBe('no-store')
    expect(out.headers['X-Content-Type-Options']).toBe('nosniff')
    expect(Number(out.headers['Content-Length'])).toBe(out.body().byteLength)
    const parsed = JSON.parse(out.body().toString('utf8')) as { schemaVersion?: unknown; items?: unknown }
    expect(parsed.schemaVersion).toBe(1)
    expect(Array.isArray(parsed.items)).toBe(true)
    expect(parsed.items).toHaveLength(8)

    const head = fakeResponse()
    const handledHead = await serveAnnouncements('announcements', fakeReq('HEAD'), head.res, controller.signal)
    expect(handledHead).toBe(true)
    expect(head.statusCode).toBe(200)
    expect(Number(head.headers['Content-Length'])).toBeGreaterThan(0)
    expect(head.body().byteLength).toBe(0)

    const other = fakeResponse()
    expect(await serveAnnouncements('snapshot', fakeReq('GET'), other.res, controller.signal)).toBe(false)
  })

  it('keeps the empty-state contract: an empty verified feed still serves 200 with items: []', async () => {
    const body = JSON.stringify({
      schemaVersion: 1,
      kind: 'werden-research-announcements',
      updatedAt: '2026-12-26',
      channels: { stable: null, next: null },
      items: [],
    })
    const out = fakeResponse()
    const handled = await serveAnnouncements(
      'announcements',
      fakeReq('GET'),
      out.res,
      new AbortController().signal,
      tempAsset(body),
    )
    expect(handled).toBe(true)
    expect(out.statusCode).toBe(200)
    expect(JSON.parse(out.body().toString('utf8')).items).toEqual([])
  })

  it('accepts a bare array manifest and preserves the authored bytes', async () => {
    const body = JSON.stringify([
      { id: 'r1', type: 'release', channel: 'next', title: '预览通道', publishedAt: '2026-12-24' },
    ])
    const out = fakeResponse()
    const handled = await serveAnnouncements(
      'announcements',
      fakeReq('GET'),
      out.res,
      new AbortController().signal,
      tempAsset(body),
    )
    expect(handled).toBe(true)
    expect(out.statusCode).toBe(200)
    expect(out.body().toString('utf8')).toBe(body)
  })

  it('reports missing or unreadable assets as 503 ANNOUNCEMENTS_UNAVAILABLE', async () => {
    const out = fakeResponse()
    const handled = await serveAnnouncements(
      'announcements',
      fakeReq('GET'),
      out.res,
      new AbortController().signal,
      join(tmpdir(), 'werden-announcements-missing', 'nope.json'),
    )
    expect(handled).toBe(true)
    expect(out.statusCode).toBe(503)
    expect(JSON.parse(out.body().toString('utf8')).code).toBe('ANNOUNCEMENTS_UNAVAILABLE')
  })

  it('reports malformed JSON or a wrong top-level shape as 503 ANNOUNCEMENTS_INVALID (never a fake empty feed)', async () => {
    for (const bad of ['{not json', '42', '"items"', '{"items":"nope"}', '{"version":1}', 'null']) {
      const out = fakeResponse()
      const handled = await serveAnnouncements(
        'announcements',
        fakeReq('GET'),
        out.res,
        new AbortController().signal,
        tempAsset(bad),
      )
      expect(handled).toBe(true)
      expect(out.statusCode, bad).toBe(503)
      expect(JSON.parse(out.body().toString('utf8')).code, bad).toBe('ANNOUNCEMENTS_INVALID')
    }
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
})

// ------------------------------------------------ mounted bridge HTTP handler

/**
 * Boot the real `werden-bridge` plugin behind a temporary HTTP server, the same way
 * `bridge.spec.ts` does: the plugin registers `/werden/api` and the test sends real requests
 * through the mounted handler. Direct calls to `serveAnnouncements` cannot catch a missing
 * route wiring in `src/index.ts`; this fixture can.
 */
async function withMountedBridge<T>(
  run: (api: {
    owner: (path: string, init?: RequestInit) => Promise<Response>
    anonymous: (path: string, init?: RequestInit) => Promise<Response>
  }) => Promise<T>,
): Promise<T> {
  const ctx = new Context()
  let handler: ((req: IncomingMessage, res: ServerResponse) => Promise<void>) | undefined
  const server = createServer((req, res) => (handler ? void handler(req, res) : res.writeHead(404).end()))
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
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
  const fiber = ctx.plugin(bridgePlugin)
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
        channels?: { next?: unknown }
        items?: Array<Record<string, unknown>>
      }
      expect(body.schemaVersion).toBe(1)
      expect(body.items).toHaveLength(8)
      expect(body.items?.map(item => item.id)).toEqual([
        'release-v0.2.0',
        'release-v0.1.0-r5',
        'release-v0.1.0-r4',
        'release-v0.1.0-r3',
        'link-download-install',
        'link-progress',
        'link-community-forum',
        'announcement-24',
      ])
      expect(body.channels?.next).toBeNull()
      expect(body.items?.some(item => item.channel === 'next')).toBe(false)
      expect(body.items?.filter(item => item.type === 'announcement')).toHaveLength(1)

      const head = await owner('announcements', { method: 'HEAD' })
      expect(head.status).toBe(200)
      expect(head.headers.get('content-type')).toBe('application/json; charset=utf-8')
      expect(head.headers.get('cache-control')).toBe('no-store')
      expect(head.headers.get('x-content-type-options')).toBe('nosniff')
      expect(head.headers.get('content-length')).toBe(String(Buffer.byteLength(text)))
      expect((await head.arrayBuffer()).byteLength).toBe(0)

      // The owner boundary is enforced before the announcements route is reached.
      expect((await anonymous('announcements')).status).toBe(401)

      // POST must not be answered 200 by the static feed route.
      const post = await owner('announcements', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: '{}',
      })
      expect([404, 405]).toContain(post.status)
      expect(post.status).not.toBe(200)

      // Paths that only share the prefix are unknown routes, never the feed.
      const nested = await owner('announcements/not-a-route')
      expect(nested.status).toBe(404)
      const padded = await owner('announcements/')
      expect(padded.status).toBe(404)

      // Existing routes keep working through the same mounted handler.
      const snapshot = await owner('snapshot')
      expect(snapshot.status).toBe(200)
      expect(await snapshot.json()).toMatchObject({ bindings: expect.any(Array) })
      expect((await owner('pdf-worker')).status).toBe(200)
    })
  })
})
