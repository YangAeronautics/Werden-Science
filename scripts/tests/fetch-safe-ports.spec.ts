import type { AddressInfo } from 'node:net'
import { createServer } from 'node:http'
import { describe, expect, it } from 'vitest'
import {
  BLOCKED_FETCH_PORTS,
  isBlockedFetchPort,
  listenFetchSafe,
  listenFetchSafeServer,
  reserveFetchSafePort,
} from '../test-support/fetch-safe-ports.ts'

function close(server: ReturnType<typeof createServer>): Promise<void> {
  return new Promise<void>((resolve, reject) => server.close(error => (error ? reject(error) : resolve())))
}

describe('shared fetch-safe localhost test ports helper', () => {
  it('identifies the full WHATWG/Node fetch blocked port list and accepts ordinary ports', () => {
    for (const port of [1, 1719, 2049, 5060, 6000, 6566, 6665, 6666, 6667, 6668, 6669, 6679, 6697, 10080]) {
      expect(isBlockedFetchPort(port)).toBe(true)
    }
    expect(isBlockedFetchPort(54321)).toBe(false)
    expect(isBlockedFetchPort(8080)).toBe(false)
    expect(BLOCKED_FETCH_PORTS.has(6679)).toBe(true)
    expect(BLOCKED_FETCH_PORTS.has(10080)).toBe(true)
  })

  it('listenFetchSafe re-binds after a blocked attempt and returns a server the real fetch client can call', async () => {
    let attempts = 0
    const server = await listenFetchSafe(
      (_request, response) => {
        response.writeHead(200, { 'content-type': 'text/plain' })
        response.end('ok')
      },
      {
        portIsBlocked: () => {
          attempts += 1
          return attempts === 1
        },
      },
    )
    try {
      expect(attempts).toBeGreaterThanOrEqual(2)
      const port = (server.address() as AddressInfo).port
      expect(isBlockedFetchPort(port)).toBe(false)
      const response = await fetch(`http://127.0.0.1:${port}/`)
      expect(response.status).toBe(200)
      expect(await response.text()).toBe('ok')
    } finally {
      await close(server)
    }
  })

  it('listenFetchSafeServer retries an existing server instance until its port is fetch-safe', async () => {
    let blocked = true
    const server = createServer((_request, response) => response.writeHead(204).end())
    try {
      const port = await listenFetchSafeServer(server, {
        portIsBlocked: port => {
          // Reject the first bound port only; accept the next one.
          if (blocked && port > 0) {
            blocked = false
            return true
          }
          return isBlockedFetchPort(port)
        },
      })
      expect(isBlockedFetchPort(port)).toBe(false)
      expect(server.listening).toBe(true)
      const response = await fetch(`http://127.0.0.1:${port}/`)
      expect(response.status).toBe(204)
    } finally {
      await close(server)
    }
  })

  it('reserveFetchSafePort returns a closed, fetch-safe port usable by a fixture listening afterwards', async () => {
    const port = await reserveFetchSafePort()
    expect(isBlockedFetchPort(port)).toBe(false)
    const server = createServer((_request, response) => response.writeHead(200).end('reserved'))
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject)
      server.listen(port, '127.0.0.1', () => resolve())
    })
    try {
      const response = await fetch(`http://127.0.0.1:${port}/`)
      expect(await response.text()).toBe('reserved')
    } finally {
      await close(server)
    }
  })

  it('gives up explicitly when every ephemeral port is reported blocked', async () => {
    await expect(
      listenFetchSafe(() => undefined, { maxAttempts: 2, portIsBlocked: () => true }),
    ).rejects.toThrow(/fetch-safe ephemeral port after 2 attempts/)
    await expect(
      reserveFetchSafePort({ maxAttempts: 2, portIsBlocked: () => true }),
    ).rejects.toThrow(/fetch-safe ephemeral port after 2 attempts/)
  })
})
