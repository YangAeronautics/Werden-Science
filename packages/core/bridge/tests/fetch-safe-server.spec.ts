import type { AddressInfo } from 'node:net'
import { describe, expect, it } from 'vitest'
import { BLOCKED_FETCH_PORTS, isBlockedFetchPort, listenFetchSafe } from './fetch-safe-server.ts'

describe('fetch-safe localhost test server', () => {
  it('identifies the Node fetch blocked ports and accepts ordinary ephemeral ports', () => {
    for (const port of [6000, 6566, 6665, 6666, 6667, 6668, 6669, 6697, 10080]) {
      expect(isBlockedFetchPort(port)).toBe(true)
    }
    expect(isBlockedFetchPort(54321)).toBe(false)
    expect(isBlockedFetchPort(8080)).toBe(false)
    expect(BLOCKED_FETCH_PORTS.has(10080)).toBe(true)
  })

  it('re-binds when an ephemeral port is blocked and returns a server the real fetch client can call', async () => {
    let attempts = 0
    const server = await listenFetchSafe(
      (_request, response) => {
        response.writeHead(200, { 'content-type': 'text/plain' })
        response.end('ok')
      },
      {
        portIsBlocked: port => {
          attempts += 1
          return attempts === 1 || isBlockedFetchPort(port)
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
      await new Promise<void>((resolve, reject) => server.close(error => (error ? reject(error) : resolve())))
    }
  })

  it('gives up explicitly when every ephemeral port is reported blocked', async () => {
    await expect(
      listenFetchSafe(() => undefined, { maxAttempts: 2, portIsBlocked: () => true }),
    ).rejects.toThrow(/fetch-safe ephemeral port after 2 attempts/)
  })
})
