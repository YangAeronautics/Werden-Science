import type { Context } from '@deepseek-ai/cordis'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { AccountError, type WerdenAccountService } from './service.ts'

const ROUTE_PREFIX = '/werden/api/account'

interface PeerLike {
  principal: { kind: string }
  signal: AbortSignal
}

interface ConnectionLike {
  admit(req: IncomingMessage):
    | { rejection: number }
    | { peer: PeerLike }
}

interface WebServerLike {
  register(route: {
    kind: 'prefix'
    path: string
    auth?: 'required'
    handler: (req: IncomingMessage, res: ServerResponse, peer?: PeerLike) => Promise<void>
  }): () => void
}

function sendJson(res: ServerResponse, status: number, payload: unknown): void {
  if (res.destroyed || res.writableEnded) return
  res
    .writeHead(status, {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    })
    .end(JSON.stringify(payload))
}

export function registerAccountRoutes(ctx: Context, account: WerdenAccountService): () => void {
  const webServer = ctx.get('webServer' as never) as WebServerLike | undefined
  const connection = ctx.get('connection' as never) as ConnectionLike | undefined
  if (!webServer || !connection) {
    return () => {
      // Host without webServer/connection (e.g. headless CLI) skips HTTP route registration cleanly.
    }
  }

  const lifetime = new AbortController()

  const handler = async (req: IncomingMessage, res: ServerResponse, peer?: PeerLike): Promise<void> => {
    const close = new AbortController()
    res.once('close', () => close.abort())
    try {
      // DSH 0.3 WebServer admits required routes through connection's authorize
      // waterfall and passes the selected Peer; keep direct admission only for
      // callers that invoke this handler outside WebServer.
      const admission = peer ? { peer } : connection.admit(req)
      if ('rejection' in admission || admission.peer.principal.kind !== 'owner') {
        sendJson(res, 'rejection' in admission ? admission.rejection : 403, {
          code: 'FORBIDDEN',
          message: '需要宿主所有者会话',
        })
        return
      }
      const signal = AbortSignal.any([close.signal, lifetime.signal, admission.peer.signal])
      signal.throwIfAborted()

      const url = new URL(req.url ?? '/', 'http://localhost')
      const subroute = url.pathname.slice(ROUTE_PREFIX.length).replace(/^\/+/, '')
      const method = req.method ?? 'GET'

      if (method === 'GET' && (subroute === '' || subroute === 'state')) {
        const state = await account.getSnapshotSummary(signal)
        sendJson(res, 200, state)
        return
      }

      if (method === 'POST' && subroute === 'logout') {
        const result = await account.logout()
        sendJson(res, 200, result)
        return
      }

      if (method === 'POST' && subroute === 'oidc/login') {
        const snapshot = await account.beginOidcLogin()
        sendJson(res, 200, snapshot)
        return
      }

      if (method === 'POST' && subroute === 'oidc/register') {
        const snapshot = await account.beginOidcRegistration()
        sendJson(res, 200, snapshot)
        return
      }

      if (method === 'POST' && subroute === 'oidc/cancel') {
        const snapshot = await account.cancelOidcLogin()
        sendJson(res, 200, snapshot)
        return
      }

      if (method === 'POST' && subroute === 'oidc/refresh') {
        const snapshot = await account.refreshOidcSession()
        sendJson(res, 200, snapshot)
        return
      }

      sendJson(res, 404, { code: 'NOT_FOUND', message: `未知账号路由: ${subroute || '/'}` })
    } catch (error) {
      if (res.destroyed || res.writableEnded) return
      if (error instanceof AccountError) {
        sendJson(res, error.status, { code: error.code, message: error.message })
        return
      }
      const err = error instanceof Error ? error : new Error(String(error))
      sendJson(res, 500, { code: 'ACCOUNT_ROUTE_ERROR', message: err.message })
    }
  }

  const unregister = webServer.register({ kind: 'prefix', path: ROUTE_PREFIX, auth: 'required', handler })
  return () => {
    lifetime.abort()
    unregister()
  }
}
