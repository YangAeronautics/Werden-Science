import { createServer, type RequestListener, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'

/**
 * Node's global fetch refuses the Fetch-spec "bad ports" (6000, 6666, 10080, ...). On hosts whose TCP dynamic
 * range starts low (for example 1024-15000), a localhost test fixture that calls listen(0) can randomly receive one
 * of those ports, turning an environment coincidence into a flaky gate failure. Bind again until the kernel hands
 * out a port the real fetch client accepts.
 */
export const BLOCKED_FETCH_PORTS: ReadonlySet<number> = new Set([
  6000,
  6566,
  6665,
  6666,
  6667,
  6668,
  6669,
  6697,
  10080,
])

export function isBlockedFetchPort(port: number): boolean {
  return BLOCKED_FETCH_PORTS.has(port)
}

export interface ListenFetchSafeOptions {
  readonly maxAttempts?: number
  readonly portIsBlocked?: (port: number) => boolean
}

/** Start a localhost HTTP server on an ephemeral port that Node fetch will accept. Caller owns server.close(). */
export async function listenFetchSafe(
  onRequest: RequestListener,
  options: ListenFetchSafeOptions = {},
): Promise<Server> {
  const maxAttempts = options.maxAttempts ?? 8
  const portIsBlocked = options.portIsBlocked ?? isBlockedFetchPort
  for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
    const server = createServer(onRequest)
    await new Promise<void>((resolve, reject) => {
      const onError = (error: Error) => reject(error)
      server.once('error', onError)
      server.listen(0, '127.0.0.1', () => {
        server.off('error', onError)
        resolve()
      })
    })
    const port = (server.address() as AddressInfo).port
    if (!portIsBlocked(port)) return server
    await new Promise<void>((resolve, reject) => {
      server.close(error => (error ? reject(error) : resolve()))
    })
  }
  throw new Error(`unable to bind a fetch-safe ephemeral port after ${maxAttempts} attempts`)
}
