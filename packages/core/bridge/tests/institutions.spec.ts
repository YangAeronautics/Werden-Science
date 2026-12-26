import { listenFetchSafeServer } from '../../../../scripts/test-support/fetch-safe-ports.ts'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import * as agents from '@werden-science/dsh-agents'
import * as workspace from '@werden-science/dsh-workspace'
import { expect, it } from 'vitest'
import * as bridge from '../src/index.ts'

async function withBridge(
  run: (ctx: Context, req: (route: string, init?: RequestInit) => Promise<Response>) => Promise<void>,
) {
  const root = mkdtempSync(join(tmpdir(), 'bridge-institutions-'))
  const ctx = new Context()
  let handler: ((req: IncomingMessage, res: ServerResponse) => Promise<void>) | undefined
  const server = createServer((req, res) => (handler ? void handler(req, res) : res.writeHead(404).end()))
  await listenFetchSafeServer(server)
  const req = (route: string, init: RequestInit = {}) =>
    fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}/werden/api/${route}`, {
      ...init,
      headers: {
        cookie: 'owner',
        ...(init.body ? { 'content-type': 'application/json' } : {}),
        ...(init.headers ?? {}),
      },
    })
  ctx.provide('workspaceRegistry', {} as never)
  ctx.provide('webServer', {
    register: (r: { handler: typeof handler }) => {
      handler = r.handler
      return () => {
        handler = undefined
      }
    },
  } as never)
  ctx.provide('connection', {
    fetch: { register: () => () => {} },
    admit: () => ({ peer: { principal: { kind: 'owner' }, signal: new AbortController().signal } }),
  } as never)
  ctx.provide('sessionController', {
    state: async () => ({ running: false }),
    events: async () => ({ records: [], hasMore: false }),
  } as never)
  try {
    await ctx.plugin(workspace, { dataRoot: root }).await()
    await ctx.plugin(agents).await()
    const fiber = ctx.plugin(bridge)
    await fiber.await()
    await run(ctx, req)
    await fiber.dispose()
    expect(handler).toBeUndefined()
  } finally {
    await new Promise<void>(resolve => server.close(() => resolve()))
    await ctx.fiber.dispose()
    rmSync(root, { recursive: true, force: true })
  }
}

it('degrades gracefully when werdenScansci is disabled and serves school directory when loaded', async () => {
  await withBridge(async (ctx, req) => {
    const degradedRes = await req('institutions/schools?q=%E6%B8%85%E5%8D%8E')
    expect(degradedRes.status).toBe(200)
    await expect(degradedRes.json()).resolves.toEqual({
      available: false,
      degraded: true,
      reason: 'SCANSCI_UNAVAILABLE',
      schools: [],
      total: 0,
      offset: 0,
      nextOffset: -1,
    })

    ctx.provide('werdenScansci' as never, {
      fetchFulltext: async () => ({ paperId: '', bytes: 0, sha256: '', degraded: true, reason: '' }),
      searchSchools: async (query: string, offset: number) => ({
        schools: query.includes('清华') ? [{ schoolId: '清华大学', entryUrl: 'https://webvpn.tsinghua.edu.cn/' }] : [],
        total: query.includes('清华') ? 1 : 0,
        offset,
        nextOffset: -1,
      }),
    } as never)

    const okRes = await req('institutions/schools?q=%E6%B8%85%E5%8D%8E&offset=0')
    expect(okRes.status).toBe(200)
    await expect(okRes.json()).resolves.toEqual({
      available: true,
      degraded: false,
      reason: '',
      schools: [{ schoolId: '清华大学', entryUrl: 'https://webvpn.tsinghua.edu.cn/' }],
      total: 1,
      offset: 0,
      nextOffset: -1,
    })

    expect((await req('institutions/schools', { method: 'POST', body: '{}' })).status).toBe(405)
    expect((await req('institutions/schools?offset=-1')).status).toBe(400)
    expect((await req(`institutions/schools?q=${'a'.repeat(81)}`)).status).toBe(400)

    const saved = await req('preferences', {
      method: 'PUT',
      body: JSON.stringify({
        institutionAllowInteractive: true,
        institutionMethod: 'webvpn',
        institutionSchoolId: '清华大学',
      }),
    })
    expect(saved.status).toBe(200)
    await expect(saved.json()).resolves.toMatchObject({
      institutionAllowInteractive: true,
      institutionMethod: 'webvpn',
      institutionSchoolId: '清华大学',
    })

    const badUrl = await req('preferences', {
      method: 'PUT',
      body: JSON.stringify({ institutionEntry: 'http://insecure.example.edu' }),
    })
    expect(badUrl.status).toBe(400)
  })
})

it('serves all 5 institutional login, session, status, cancel, and probe routes with graceful degradation and dispose cleanup', async () => {
  let cancelCalledOnDispose = 0
  await withBridge(async (ctx, req) => {
    // 1. Degraded behavior when werdenScansci is absent
    const degradedStatus = await req('institutions/status')
    expect(degradedStatus.status).toBe(200)
    await expect(degradedStatus.json()).resolves.toMatchObject({
      available: false,
      degraded: true,
      reason: 'SCANSCI_UNAVAILABLE',
      session: { authenticated: false, loginState: 'idle' },
    })

    const degradedProbe = await req('institutions/probe', { method: 'POST' })
    expect(degradedProbe.status).toBe(200)
    await expect(degradedProbe.json()).resolves.toMatchObject({
      available: false,
      degraded: true,
      reason: 'SCANSCI_UNAVAILABLE',
      channels: [],
    })

    const degradedLogin = await req('institutions/login', { method: 'POST', body: '{}' })
    expect(degradedLogin.status).toBe(503)

    // 2. Wire expanded werdenScansci service
    let state: 'idle' | 'launching' | 'authenticated' | 'cancelled' = 'idle'
    let authed = false
    const makeStatus = () => ({
      available: true,
      degraded: false,
      reason: '',
      session: {
        authenticated: authed,
        method: 'webvpn' as const,
        schoolId: '清华大学',
        entryUrl: 'https://webvpn.tsinghua.edu.cn/',
        savedAt: authed ? 1734230000000 : null,
        lastVerifiedAt: authed ? 1734230000000 : null,
        detectedBrowser: 'msedge',
        loginState: state,
        cookieCount: authed ? 4 : 0,
        lastErrorCode: null,
        lastErrorSummary: null,
      },
      runtime: {
        pythonOk: true,
        pythonVersion: '3.12.7',
        playwrightInstalled: true,
        browserAvailable: true,
        detectedBrowser: 'msedge',
        ready: true,
      },
      lastProbe: null,
    })

    ctx.provide('werdenScansci' as never, {
      fetchFulltext: async () => ({ paperId: '', bytes: 0, sha256: '', degraded: true, reason: '' }),
      searchSchools: async () => ({ schools: [], total: 0, offset: 0, nextOffset: -1 }),
      getStatus: async () => makeStatus(),
      startLogin: async (input?: { wait?: boolean }) => {
        state = input?.wait ? 'authenticated' : 'launching'
        authed = Boolean(input?.wait)
        return makeStatus()
      },
      cancelLogin: async () => {
        cancelCalledOnDispose += 1
        state = 'cancelled'
        authed = false
        return makeStatus()
      },
      clearSession: async () => {
        state = 'idle'
        authed = false
        return makeStatus()
      },
      probeChannels: async () => ({
        available: true,
        degraded: false,
        reason: '',
        probedAt: 1734230001000,
        method: 'webvpn',
        schoolId: '清华大学',
        entryUrl: 'https://webvpn.tsinghua.edu.cn/',
        sessionAuthenticated: authed,
        runtime: makeStatus().runtime,
        channels: [
          {
            id: 'institutional',
            category: 'institutional',
            label: '清华大学 WebVPN',
            status: authed ? 'ready' : 'auth_required',
            latencyMs: 32,
            code: authed ? 'SESSION_VALID' : 'SESSION_MISSING',
            summary: authed ? '会话有效' : '尚未登录',
            detail: '',
          },
        ],
      }),
    } as never)

    // GET /institutions/status
    const statusRes = await req('institutions/status?method=webvpn&schoolId=%E6%B8%85%E5%8D%8E%E5%A4%A7%E5%AD%A6')
    expect(statusRes.status).toBe(200)
    await expect(statusRes.json()).resolves.toMatchObject({
      available: true,
      session: { authenticated: false, method: 'webvpn', schoolId: '清华大学', loginState: 'idle' },
    })

    // Validation & method guards
    expect((await req('institutions/status', { method: 'POST', body: '{}' })).status).toBe(405)
    expect((await req('institutions/status?method=scihub')).status).toBe(400)
    expect((await req('institutions/login', { method: 'GET' })).status).toBe(405)
    expect((await req('institutions/login', { method: 'POST', body: JSON.stringify({ maxWaitSeconds: 5 }) })).status).toBe(400)
    expect((await req('institutions/probe', { method: 'POST', body: JSON.stringify({ timeoutSeconds: 99 }) })).status).toBe(400)
    expect((await req('institutions/session', { method: 'GET' })).status).toBe(405)

    // POST /institutions/login (non-blocking start -> launching)
    const loginStart = await req('institutions/login', {
      method: 'POST',
      body: JSON.stringify({ method: 'webvpn', schoolId: '清华大学', maxWaitSeconds: 300 }),
    })
    expect(loginStart.status).toBe(200)
    await expect(loginStart.json()).resolves.toMatchObject({
      session: { loginState: 'launching', authenticated: false },
    })

    // POST /institutions/login/cancel
    const loginCancel = await req('institutions/login/cancel', { method: 'POST' })
    expect(loginCancel.status).toBe(200)
    await expect(loginCancel.json()).resolves.toMatchObject({
      session: { loginState: 'cancelled', authenticated: false },
    })

    // POST /institutions/login (wait=true -> authenticated)
    const loginDone = await req('institutions/login', {
      method: 'POST',
      body: JSON.stringify({ method: 'webvpn', schoolId: '清华大学', wait: true }),
    })
    expect(loginDone.status).toBe(200)
    await expect(loginDone.json()).resolves.toMatchObject({
      session: { loginState: 'authenticated', authenticated: true, cookieCount: 4 },
    })

    // POST /institutions/probe
    const probeRes = await req('institutions/probe', {
      method: 'POST',
      body: JSON.stringify({ method: 'webvpn', schoolId: '清华大学', timeoutSeconds: 6 }),
    })
    expect(probeRes.status).toBe(200)
    await expect(probeRes.json()).resolves.toMatchObject({
      available: true,
      sessionAuthenticated: true,
      channels: [expect.objectContaining({ id: 'institutional', status: 'ready' })],
    })

    // DELETE /institutions/session
    const clearRes = await req('institutions/session?method=webvpn', { method: 'DELETE' })
    expect(clearRes.status).toBe(200)
    await expect(clearRes.json()).resolves.toMatchObject({
      session: { authenticated: false, loginState: 'idle' },
    })
  })
  // Bridge dispose should have triggered cancelActiveInstitutionLogin at least once after our explicit cancel
  expect(cancelCalledOnDispose).toBeGreaterThanOrEqual(2)
})
