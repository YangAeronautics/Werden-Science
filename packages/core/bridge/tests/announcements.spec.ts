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
  it('ships a valid default feed with no fabricated announcements', () => {
    // Real announcements are supplied by 内容与物料 + 发布与运维. Until then the bundled
    // feed must stay empty so first-run clients see the empty state, never sample content.
    const text = readFileSync(ANNOUNCEMENTS_ASSET_PATH, 'utf8')
    const parsed = JSON.parse(text) as { version?: unknown; items?: unknown }
    expect(parsed.version).toBe(1)
    expect(Array.isArray(parsed.items)).toBe(true)
    expect(parsed.items).toEqual([])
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
    const parsed = JSON.parse(out.body().toString('utf8')) as { version?: unknown; items?: unknown }
    expect(parsed.version).toBe(1)
    expect(Array.isArray(parsed.items)).toBe(true)

    const head = fakeResponse()
    const handledHead = await serveAnnouncements('announcements', fakeReq('HEAD'), head.res, controller.signal)
    expect(handledHead).toBe(true)
    expect(head.statusCode).toBe(200)
    expect(Number(head.headers['Content-Length'])).toBeGreaterThan(0)
    expect(head.body().byteLength).toBe(0)

    const other = fakeResponse()
    expect(await serveAnnouncements('snapshot', fakeReq('GET'), other.res, controller.signal)).toBe(false)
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
