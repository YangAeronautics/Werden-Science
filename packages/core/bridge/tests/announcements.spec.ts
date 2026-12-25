import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { EventEmitter } from 'node:events'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { Writable } from 'node:stream'
import { afterEach, describe, expect, it } from 'vitest'
import { ANNOUNCEMENTS_ASSET_PATH, serveAnnouncements } from '../src/announcements.ts'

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
  it('ships the verified v1 feed: three stable releases + three public links, no announcement or next entries', () => {
    // Content source: 内容与物料 announcements.v1.json (2026-12-26); facts confirmed by 发布与运维.
    // Only verified facts ship: v0.1.0-r5/r4/r3 stable releases and three public links.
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
      latestTag: 'v0.1.0-r5',
      latestVersion: '0.1.0-r5',
      url: 'https://github.com/YangAeronautics/Werden-Science/releases/tag/v0.1.0-r5',
    })
    expect(parsed.channels?.next).toBeNull()

    const items = parsed.items ?? []
    expect(items).toHaveLength(6)
    expect(items.map(item => item.id)).toEqual([
      'release-v0.1.0-r5',
      'release-v0.1.0-r4',
      'release-v0.1.0-r3',
      'link-download-install',
      'link-progress',
      'link-community-forum',
    ])
    expect(new Set(items.map(item => item.id)).size).toBe(6)
    expect(items.some(item => item.type === 'announcement')).toBe(false)
    expect(items.some(item => item.channel === 'next')).toBe(false)

    const releases = items.filter(item => item.type === 'release')
    const links = items.filter(item => item.type === 'link')
    expect(releases).toHaveLength(3)
    expect(links).toHaveLength(3)
    expect(releases.map(item => [item.id, item.channel, item.version, item.pinned])).toEqual([
      ['release-v0.1.0-r5', 'stable', '0.1.0-r5', true],
      ['release-v0.1.0-r4', 'stable', '0.1.0-r4', false],
      ['release-v0.1.0-r3', 'stable', '0.1.0-r3', false],
    ])
    expect(releases.map(item => item.publishedAt)).toEqual([
      '2026-12-24T09:35:58Z',
      '2026-12-23T04:12:28Z',
      '2026-12-22T02:29:24Z',
    ])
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
    // W316: the forum has seven public study discussions; the summary only claims no official announcements.
    expect(links.find(item => item.id === 'link-community-forum')?.summary).toBe(
      '官方公告、使用经验、问题求助、产品建议与成果展示；当前暂无官方公告。',
    )
    for (const item of items) {
      expect(typeof item.id).toBe('string')
      expect(typeof item.title).toBe('string')
      expect(Number.isFinite(Date.parse(String(item.publishedAt)))).toBe(true)
      expect(String(item.url)).toMatch(/^https:\/\//)
      if (item.type === 'link') {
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
    expect(parsed.items).toHaveLength(6)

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
