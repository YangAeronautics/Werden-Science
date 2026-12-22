import { EventEmitter } from 'node:events'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { describe, expect, it } from 'vitest'
import { resolveSkillEffectAssetPath, serveSkillEffect } from '../src/skill-effects.ts'
import { projectTurns } from '../src/turn-projector.ts'

class MockResponse extends EventEmitter {
  statusCode = 0
  headers: Record<string, string | number> = {}
  chunks: Buffer[] = []
  writableEnded = false
  destroyed = false

  writeHead(status: number, headers: Record<string, string | number>) {
    this.statusCode = status
    this.headers = headers
    return this
  }

  write(chunk: Buffer | string) {
    this.chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk))
    return true
  }

  end(chunk?: Buffer | string) {
    if (chunk !== undefined) this.write(chunk)
    this.writableEnded = true
    this.emit('finish')
    return this
  }

  destroy() {
    this.destroyed = true
    this.emit('close')
    return this
  }

  bodyBuffer() {
    return Buffer.concat(this.chunks)
  }
}

function mockReq(method = 'GET', headers: Record<string, string> = {}): IncomingMessage {
  return { method, headers } as unknown as IncomingMessage
}

describe('skill-effects asset route', () => {
  it('resolves paper-whale and legacy whale-ingest assets and ignores unrelated routes', async () => {
    const resolved = resolveSkillEffectAssetPath('paper-whale')
    expect(resolved?.contentType).toBe('video/mp4')
    expect(resolveSkillEffectAssetPath('whale-ingest')?.contentType).toBe('video/mp4')
    expect(resolveSkillEffectAssetPath('../package.json')).toBeNull()

    const res = new MockResponse()
    const handled = await serveSkillEffect(
      'snapshot',
      mockReq('GET'),
      res as unknown as ServerResponse,
      new AbortController().signal,
    )
    expect(handled).toBe(false)
  })

  it('serves full mp4 (200), HEAD, byte-range (206), invalid range (416), and unknown id (404)', async () => {
    const signal = new AbortController().signal

    const headRes = new MockResponse()
    expect(await serveSkillEffect('skill-effects/paper-whale', mockReq('HEAD'), headRes as unknown as ServerResponse, signal)).toBe(true)
    expect(headRes.statusCode).toBe(200)
    expect(headRes.headers['Content-Type']).toBe('video/mp4')
    expect(headRes.headers['Accept-Ranges']).toBe('bytes')
    const totalSize = Number(headRes.headers['Content-Length'])
    expect(totalSize).toBeGreaterThan(100_000)
    expect(totalSize).toBeLessThan(2 * 1024 * 1024)

    const rangeRes = new MockResponse()
    expect(
      await serveSkillEffect(
        'skill-effects/paper-whale',
        mockReq('GET', { range: 'bytes=0-1023' }),
        rangeRes as unknown as ServerResponse,
        signal,
      ),
    ).toBe(true)
    expect(rangeRes.statusCode).toBe(206)
    expect(rangeRes.headers['Content-Range']).toBe(`bytes 0-1023/${totalSize}`)
    expect(rangeRes.bodyBuffer().length).toBe(1024)

    const badRangeRes = new MockResponse()
    expect(
      await serveSkillEffect(
        'skill-effects/whale-ingest',
        mockReq('GET', { range: `bytes=${totalSize + 10}-${totalSize + 20}` }),
        badRangeRes as unknown as ServerResponse,
        signal,
      ),
    ).toBe(true)
    expect(badRangeRes.statusCode).toBe(416)

    const missingRes = new MockResponse()
    expect(
      await serveSkillEffect(
        'skill-effects/unknown-fx',
        mockReq('GET'),
        missingRes as unknown as ServerResponse,
        signal,
      ),
    ).toBe(true)
    expect(missingRes.statusCode).toBe(404)
  })

  it('preserves public skill name on skill-invocation context-injection records', () => {
    const turns = projectTurns(
      [
        {
          event: {
            seq: 1,
            type: 'user/message',
            data: {
              source: { kind: 'skill-invocation', name: 'paper-whale', form: 'instructions' },
              content: [{ type: 'text', text: '<skill_content>private body</skill_content>' }],
            },
          },
        },
      ],
      'topic-1',
    )
    expect(turns).toHaveLength(1)
    const part = turns[0]!.parts[0]
    expect(part?.type).toBe('context-injection')
    if (part?.type === 'context-injection') {
      expect(part.kind).toBe('skill-invocation')
      expect(part.producer).toBe('paper-whale')
      expect(part.summary).toBe('激活技能：paper-whale')
      expect(part.details.join(' ')).not.toContain('private body')
    }
  })
})
