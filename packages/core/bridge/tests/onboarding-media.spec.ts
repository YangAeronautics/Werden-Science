import { existsSync, statSync } from 'node:fs'
import { EventEmitter } from 'node:events'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { Writable } from 'node:stream'
import { describe, expect, it } from 'vitest'
import {
  ONBOARDING_MEDIA_ASSETS,
  ONBOARDING_MEDIA_CODES,
  resolveOnboardingMediaPath,
  serveOnboardingMedia,
} from '../src/onboarding-media.ts'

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

describe('onboarding media static route', () => {
  it('ships all 40 whitelisted GIF and poster PNG assets under 2 MiB each', () => {
    expect(ONBOARDING_MEDIA_CODES).toHaveLength(20)
    const keys = Object.keys(ONBOARDING_MEDIA_ASSETS)
    expect(keys).toHaveLength(40)
    for (const key of keys) {
      const resolved = resolveOnboardingMediaPath(key)
      expect(resolved).not.toBeNull()
      expect(existsSync(resolved!.path)).toBe(true)
      const size = statSync(resolved!.path).size
      expect(size).toBeGreaterThan(0)
      expect(size).toBeLessThanOrEqual(2 * 1024 * 1024)
    }
  })

  it('serves a whitelisted GIF and poster PNG with strict framing headers', async () => {
    const controller = new AbortController()
    const gifRes = fakeResponse()
    const handledGif = await serveOnboardingMedia('onboarding-media/G01.gif', fakeReq('GET'), gifRes.res, controller.signal)
    expect(handledGif).toBe(true)
    expect(gifRes.statusCode).toBe(200)
    expect(gifRes.headers['Content-Type']).toBe('image/gif')
    expect(gifRes.headers['X-Content-Type-Options']).toBe('nosniff')
    expect(String(gifRes.headers['Cache-Control'])).toContain('no-transform')
    expect(gifRes.body().subarray(0, 6).toString('ascii')).toMatch(/^GIF8[79]a$/)

    const headRes = fakeResponse()
    const handledHead = await serveOnboardingMedia('onboarding-media/G01-poster.png', fakeReq('HEAD'), headRes.res, controller.signal)
    expect(handledHead).toBe(true)
    expect(headRes.statusCode).toBe(200)
    expect(headRes.headers['Content-Type']).toBe('image/png')
    expect(Number(headRes.headers['Content-Length'])).toBeGreaterThan(0)
    expect(headRes.body().byteLength).toBe(0)
  })

  it('rejects unknown names and traversal attempts with 404 JSON', async () => {
    const controller = new AbortController()
    for (const bad of ['onboarding-media/..%2Fwhale-ingest-fx.mp4', 'onboarding-media/unknown.gif']) {
      const out = fakeResponse()
      const handled = await serveOnboardingMedia(bad, fakeReq('GET'), out.res, controller.signal)
      expect(handled).toBe(true)
      expect(out.statusCode).toBe(404)
      expect(JSON.parse(out.body().toString('utf8')).code).toBe('ONBOARDING_MEDIA_NOT_FOUND')
    }
    const other = fakeResponse()
    expect(await serveOnboardingMedia('snapshot', fakeReq('GET'), other.res, controller.signal)).toBe(false)
  })
})
