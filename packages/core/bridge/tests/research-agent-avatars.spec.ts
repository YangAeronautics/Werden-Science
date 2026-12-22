import { existsSync, readFileSync } from 'node:fs'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { Writable } from 'node:stream'
import { describe, expect, it } from 'vitest'
import {
  RESEARCH_AGENT_AVATAR_IDS,
  RESEARCH_AGENT_AVATAR_LICENSE,
  resolveResearchAgentAvatarPath,
  serveResearchAgentAvatar,
} from '../src/research-agent-avatars.ts'

function createMockResponse() {
  let statusCode = 0
  let headers: Record<string, string | number> = {}
  const chunks: Buffer[] = []
  const stream = new Writable({
    write(chunk, _enc, cb) {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk))
      cb()
    },
  }) as unknown as ServerResponse & {
    getStatus: () => number
    getHeaders: () => Record<string, string | number>
    getBody: () => Buffer
  }
  stream.writeHead = ((code: number, hdrs?: Record<string, string | number>) => {
    statusCode = code
    if (hdrs) headers = hdrs
    return stream
  }) as ServerResponse['writeHead']
  stream.getStatus = () => statusCode
  stream.getHeaders = () => headers
  stream.getBody = () => Buffer.concat(chunks)
  return stream
}

describe('research-agent-avatars bridge static route', () => {
  it('ships all 16 research agent PNG avatars across packaged sizes and maps 512 to 256', () => {
    expect(RESEARCH_AGENT_AVATAR_IDS).toHaveLength(16)
    for (const id of RESEARCH_AGENT_AVATAR_IDS) {
      for (const size of ['32', '64', '128', '256', '512']) {
        const asset = resolveResearchAgentAvatarPath(size, `${id}.png`)
        expect(asset, `${size}/${id}.png`).not.toBeNull()
        expect(existsSync(asset!.path), asset!.path).toBe(true)
      }
    }
  })

  it('declares the rights-holder MIT authorization and ships its notice with the assets', () => {
    expect(RESEARCH_AGENT_AVATAR_LICENSE).toContain('MIT License')
    expect(RESEARCH_AGENT_AVATAR_LICENSE).not.toContain('All Rights Reserved')
    const notice = readFileSync(
      new URL('../assets/research-agent-avatars/NOTICE.txt', import.meta.url),
      'utf8',
    )
    expect(notice).toContain('Copyright (c) 2026 Werden Science Contributors')
    expect(notice).toContain('MIT License')
    expect(notice).toContain('Permission is hereby granted, free of charge')
    expect(notice).not.toContain('All Rights Reserved')
  })

  it('rejects path traversal and unknown avatar ids with 404', async () => {
    expect(resolveResearchAgentAvatarPath('128', '../package.json')).toBeNull()
    expect(resolveResearchAgentAvatarPath('999', 'coordinator.png')).toBeNull()
    expect(resolveResearchAgentAvatarPath('128', 'unknown-role.png')).toBeNull()

    const res = createMockResponse()
    const handled = await serveResearchAgentAvatar(
      'research-agent-avatars/128/unknown.png',
      { method: 'GET' } as IncomingMessage,
      res,
      new AbortController().signal,
    )
    expect(handled).toBe(true)
    expect(res.getStatus()).toBe(404)
  })

  it('streams PNG bytes with image/png headers on GET and supports HEAD', async () => {
    const resHead = createMockResponse()
    const handledHead = await serveResearchAgentAvatar(
      'research-agent-avatars/128/coordinator.png',
      { method: 'HEAD' } as IncomingMessage,
      resHead,
      new AbortController().signal,
    )
    expect(handledHead).toBe(true)
    expect(resHead.getStatus()).toBe(200)
    expect(resHead.getHeaders()['Content-Type']).toBe('image/png')

    const resGet = createMockResponse()
    const handledGet = await serveResearchAgentAvatar(
      'research-agent-avatars/128/coordinator.png',
      { method: 'GET' } as IncomingMessage,
      resGet,
      new AbortController().signal,
    )
    expect(handledGet).toBe(true)
    expect(resGet.getStatus()).toBe(200)
    const body = resGet.getBody()
    expect(body.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))).toBe(true)

    const resCached = createMockResponse()
    const handledCached = await serveResearchAgentAvatar(
      'research-agent-avatars/64/evidence-verification.png',
      { method: 'GET' } as IncomingMessage,
      resCached,
      new AbortController().signal,
    )
    expect(handledCached).toBe(true)
    expect(resCached.getStatus()).toBe(200)
    expect(resCached.getBody().byteLength).toBeGreaterThan(0)
  })
})
