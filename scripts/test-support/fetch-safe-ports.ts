import { createServer, type RequestListener, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'

/**
 * Shared test fixture helper: allocate/bind localhost ports that Node's WHATWG
 * `fetch` (undici) accepts.
 *
 * WHY: Node's global `fetch` rejects the Fetch-spec "bad ports" (6000, 6665-6669,
 * 6679, 10080, and the full list below) even on loopback. On hosts whose TCP
 * dynamic port range starts low (for example 1024-15000), a localhost test
 * fixture that calls listen(0) can randomly receive one of those ports, turning
 * an environment coincidence into a flaky gate failure.
 *
 * USAGE (tests only; not shipped):
 *   import { listenFetchSafe, listenFetchSafeServer, reserveFetchSafePort }
 *     from '<repo-root>/scripts/test-support/fetch-safe-ports.ts'
 * - listenFetchSafe(onRequest): create + bind a fetch-safe HTTP server.
 * - listenFetchSafeServer(server): bind an existing `createServer()` instance,
 *   retrying until it gets a fetch-safe port; returns the bound port.
 * - reserveFetchSafePort(): reserve a free fetch-safe port number (bind + close)
 *   for fixtures that must start their own server on a fixed port (e.g. OIDC).
 *
 * Change this file together with scripts/tests/fetch-safe-ports.spec.ts.
 */
export const BLOCKED_FETCH_PORTS: ReadonlySet<number> = new Set([
  1, 7, 9, 11, 13, 15, 17, 19, 20, 21, 22, 23, 25, 37, 42, 43, 53, 69, 77, 79, 87, 95,
  101, 102, 103, 104, 109, 110, 111, 113, 115, 117, 119, 123, 135, 137, 139, 143, 161, 179,
  389, 427, 465, 512, 513, 514, 515, 526, 530, 531, 532, 540, 548, 554, 556, 563, 587, 601,
  636, 989, 990, 993, 995, 1719, 1720, 1723, 2049, 3659, 4045, 4190, 5060, 5061, 6000, 6566,
  6665, 6666, 6667, 6668, 6669, 6679, 6697, 10080,
])

export function isBlockedFetchPort(port: number): boolean {
  return BLOCKED_FETCH_PORTS.has(port)
}

export interface FetchSafeListenOptions {
  readonly maxAttempts?: number
  readonly portIsBlocked?: (port: number) => boolean
}

const DEFAULT_MAX_ATTEMPTS = 8

function closeServer(server: Server): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    server.close(error => (error ? reject(error) : resolve()))
  })
}

function bindServer(server: Server): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    const onError = (error: Error) => {
      server.off('listening', onListening)
      reject(error)
    }
    const onListening = () => {
      server.off('error', onError)
      resolve()
    }
    server.once('error', onError)
    server.once('listening', onListening)
    server.listen(0, '127.0.0.1')
  })
}

/**
 * Bind an existing `createServer()` instance to a fetch-safe ephemeral port.
 * If the kernel hands out a blocked port, close and re-listen (up to maxAttempts).
 * The server must not be listening yet; caller owns server.close() afterwards.
 */
export async function listenFetchSafeServer(
  server: Server,
  options: FetchSafeListenOptions = {},
): Promise<number> {
  const maxAttempts = options.maxAttempts ?? DEFAULT_MAX_ATTEMPTS
  const portIsBlocked = options.portIsBlocked ?? isBlockedFetchPort
  for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
    await bindServer(server)
    const port = (server.address() as AddressInfo).port
    if (!portIsBlocked(port)) return port
    await closeServer(server)
  }
  throw new Error(`unable to bind a fetch-safe ephemeral port after ${maxAttempts} attempts`)
}

/**
 * Create and bind a localhost HTTP server on an ephemeral port that Node fetch
 * accepts. Caller owns server.close().
 */
export async function listenFetchSafe(
  onRequest: RequestListener,
  options: FetchSafeListenOptions = {},
): Promise<Server> {
  const maxAttempts = options.maxAttempts ?? DEFAULT_MAX_ATTEMPTS
  const portIsBlocked = options.portIsBlocked ?? isBlockedFetchPort
  for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
    const server = createServer(onRequest)
    try {
      await bindServer(server)
    } catch (error) {
      // Never leak a half-bound server when bind fails.
      if (server.listening) await closeServer(server)
      throw error
    }
    const port = (server.address() as AddressInfo).port
    if (!portIsBlocked(port)) return server
    await closeServer(server)
  }
  throw new Error(`unable to bind a fetch-safe ephemeral port after ${maxAttempts} attempts`)
}

/**
 * Reserve a currently free fetch-safe port number (bind on port 0, verify it is
 * not a fetch-blocked port, then close) for fixtures that must listen on a fixed
 * port later (e.g. OIDC callback URLs). There is an inherent TOCTOU window; call
 * this immediately before the fixture listens on the returned port.
 */
export async function reserveFetchSafePort(options: FetchSafeListenOptions = {}): Promise<number> {
  const server = await listenFetchSafe(() => undefined, options)
  try {
    return (server.address() as AddressInfo).port
  } finally {
    await closeServer(server)
  }
}
