import { listenFetchSafeServer } from '../../../../scripts/test-support/fetch-safe-ports.ts'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { Context, FiberState } from '@deepseek-ai/cordis'
import type { CredentialProvider, CredentialRecord } from '@deepseek-ai/dsh-credentials'
import type { LlmAdapter, LlmRuntime, StreamChunk } from '@deepseek-ai/dsh-llm'
import { describe, expect, it } from 'vitest'
import * as accountPlugin from '../src/index.ts'

function createInMemoryCredentials(envMap: Record<string, string> = {}): CredentialProvider & { dumpKeys: () => string[] } {
  const store = new Map<string, CredentialRecord>()
  const locks = new Map<string, Promise<void>>()

  const serialized = async <T>(key: string, fn: () => Promise<T>): Promise<T> => {
    const prev = locks.get(key) ?? Promise.resolve()
    let release!: () => void
    const next = new Promise<void>(resolve => {
      release = resolve
    })
    locks.set(key, prev.then(() => next))
    await prev
    try {
      return await fn()
    } finally {
      release()
    }
  }

  return {
    dumpKeys: () => [...store.keys()],
    resolve: async ref => {
      const value = envMap[ref.id]
      return value ? { value, source: 'env' } : undefined
    },
    readRecord: async key => store.get(key),
    modifyRecord: async (key, mutate) =>
      serialized(key, async () => {
        const current = store.get(key)
        const updated = await mutate(current)
        if (updated === undefined) return current
        if (updated === null) {
          store.delete(key)
          return undefined
        }
        store.set(key, updated)
        return updated
      }),
    deleteRecord: async key => {
      store.delete(key)
    },
  } as unknown as CredentialProvider & { dumpKeys: () => string[] }
}

interface MockCloudHarness {
  readonly baseUrl: string
  readonly gatewayMintCount: () => number
  readonly revokedSessions: () => number
  readonly revokedGatewayTokens: () => number
  readonly lastGatewayHeaders: () => Record<string, string | string[] | undefined>
  setForce401Once: (flag: boolean) => void
  setForce402: (flag: boolean) => void
  setOffline: (flag: boolean) => void
  close: () => Promise<void>
}

async function startMockCloudServer(): Promise<MockCloudHarness> {
  let promoMicroCny = 5_000_000 // ¥5.00
  let cashMicroCny = 0
  let mintCounter = 0
  let revokeSessionCounter = 0
  let revokeGwCounter = 0
  let force401Once = false
  let force402 = false
  let offline = false
  let lastHeaders: Record<string, string | string[] | undefined> = {}
  const activeTokens = new Set<string>()

  const buildWallet = () => ({
    promoMicroCny,
    planMicroCny: 0,
    cashMicroCny,
    totalMicroCny: cashMicroCny + promoMicroCny,
    invoiceableMicroCny: cashMicroCny,
  })

  const orgs = [
    { id: 'org-personal', name: '个人空间', kind: 'personal' as const, role: 'owner' as const },
    { id: 'org-lab', name: '量子计算课题组', kind: 'lab' as const, role: 'member' as const, monthlyQuotaCapMicroCny: 50_000_000 },
  ]

  const server = createServer((req: IncomingMessage, res: ServerResponse) => {
    if (offline) {
      res.destroy()
      return
    }
    const chunks: Buffer[] = []
    req.on('data', c => chunks.push(Buffer.from(c)))
    req.on('end', () => {
      const url = new URL(req.url ?? '/', 'http://127.0.0.1')
      const raw = Buffer.concat(chunks).toString('utf8')
      const body = raw ? (JSON.parse(raw) as Record<string, unknown>) : {}

      if (req.method === 'POST' && url.pathname === '/api/v1/auth/register') {
        res.writeHead(201, { 'Content-Type': 'application/json' }).end(JSON.stringify({ ok: true }))
        return
      }
      if (req.method === 'POST' && url.pathname === '/api/v1/auth/login') {
        res.writeHead(200, { 'Content-Type': 'application/json' }).end(
          JSON.stringify({ token: 'werden-sess-token-01', expiresAt: new Date(Date.now() + 86_400_000).toISOString() }),
        )
        return
      }
      if (req.method === 'GET' && url.pathname === '/api/v1/me') {
        if (req.headers.authorization !== 'Bearer werden-sess-token-01') {
          res.writeHead(401, { 'Content-Type': 'application/json' }).end(JSON.stringify({ error: { code: 'UNAUTHORIZED', message: 'invalid session' } }))
          return
        }
        res.writeHead(200, { 'Content-Type': 'application/json' }).end(
          JSON.stringify({
            user: { id: 'u-1', email: 'researcher@uni.edu.cn', username: 'researcher', accountTier: 'regular', emailVerified: true },
            activeOrg: orgs[0],
            orgs,
            wallet: buildWallet(),
            usageSyncedAt: new Date().toISOString(),
            paymentCapabilities: { redeemCode: true, offlineTransfer: true, wechatPay: false, alipay: false },
          }),
        )
        return
      }
      if (req.method === 'POST' && url.pathname === '/api/v1/billing/redeem') {
        if (body.code === 'WERDEN-100CNY') {
          cashMicroCny += 100_000_000
          res.writeHead(200, { 'Content-Type': 'application/json' }).end(
            JSON.stringify({
              redeemed: true,
              creditedMicroCny: 100_000_000,
              bucket: 'cash',
              invoiceable: true,
              wallet: buildWallet(),
            }),
          )
          return
        }
        res.writeHead(400, { 'Content-Type': 'application/json' }).end(JSON.stringify({ error: { code: 'INVALID_REDEEM_CODE', message: '无效兑换码' } }))
        return
      }
      if (req.method === 'POST' && url.pathname === '/api/v1/me/gateway-token') {
        mintCounter += 1
        const key = `werden-gw-short-${mintCounter}`
        activeTokens.add(key)
        res.writeHead(200, { 'Content-Type': 'application/json' }).end(
          JSON.stringify({
            key,
            tokenName: `werden-${mintCounter}`,
            gatewayTokenId: mintCounter,
            expiresAt: new Date(Date.now() + 30 * 60_000).toISOString(),
          }),
        )
        return
      }
      if (req.method === 'POST' && url.pathname === '/api/v1/me/gateway-token/revoke') {
        revokeGwCounter += 1
        activeTokens.clear()
        res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ revoked: true }))
        return
      }
      if (req.method === 'POST' && url.pathname === '/api/v1/auth/logout') {
        revokeSessionCounter += 1
        res.writeHead(204).end()
        return
      }
      if (req.method === 'GET' && url.pathname === '/api/v1/models') {
        res.writeHead(200, { 'Content-Type': 'application/json' }).end(
          JSON.stringify({ models: accountPlugin.DEFAULT_CLOUD_MODEL_CATALOG }),
        )
        return
      }

      // Gateway streaming endpoints
      if (url.pathname === '/v1/messages' || url.pathname === '/v1/chat/completions' || url.pathname === '/v1/responses') {
        lastHeaders = { ...req.headers }
        if (force401Once) {
          force401Once = false
          res.writeHead(401, { 'Content-Type': 'application/json' }).end(JSON.stringify({ error: { message: 'token_expired' } }))
          return
        }
        if (force402) {
          res.writeHead(402, { 'Content-Type': 'application/json' }).end(JSON.stringify({ error: { code: 'WALLET_EMPTY', message: '余额不足，请兑换充值码' } }))
          return
        }
        res.writeHead(200, { 'Content-Type': 'text/event-stream' })
        if (url.pathname === '/v1/messages') {
          res.end(
            [
              'event: message_start\ndata: {"type":"message_start","message":{"usage":{"input_tokens":50,"cache_read_input_tokens":400,"output_tokens":0}}}\n',
              'event: content_block_start\ndata: {"type":"content_block_start","index":0,"content_block":{"type":"text","text":"Hello Claude"}}\n',
              'event: content_block_stop\ndata: {"type":"content_block_stop","index":0}\n',
              'event: message_delta\ndata: {"type":"message_delta","delta":{"stop_reason":"end_turn"},"usage":{"output_tokens":12}}\n',
            ].join('\n'),
          )
          return
        }
        if (url.pathname === '/v1/responses') {
          res.end(
            [
              'data: {"type":"response.output_text.delta","delta":"Hello GPT"}\n',
              'data: {"type":"response.completed","response":{"usage":{"input_tokens":60,"input_tokens_details":{"cached_tokens":20},"output_tokens":10}}}\n',
            ].join('\n'),
          )
          return
        }
        res.end(
          'data: {"choices":[{"delta":{"content":"Hello DeepSeek"},"finish_reason":"stop"}],"usage":{"prompt_tokens":100,"prompt_cache_hit_tokens":80,"completion_tokens":8}}\n\ndata: [DONE]\n\n',
        )
        return
      }

      res.writeHead(404).end()
    })
  })

  await listenFetchSafeServer(server)
  const baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`

  return {
    baseUrl,
    gatewayMintCount: () => mintCounter,
    revokedSessions: () => revokeSessionCounter,
    revokedGatewayTokens: () => revokeGwCounter,
    lastGatewayHeaders: () => lastHeaders,
    setForce401Once: flag => {
      force401Once = flag
    },
    setForce402: flag => {
      force402 = flag
    },
    setOffline: flag => {
      offline = flag
    },
    close: async () => {
      server.closeAllConnections()
      await new Promise<void>(resolve => server.close(() => resolve()))
    },
  }
}

describe('@werden-science/dsh-account Cordis plugin E2E lifecycle', () => {
  it('exposes compliant named exports and mounts/disposes cleanly on a bare Context with zero optional host services', async () => {
    expect('default' in accountPlugin).toBe(false)
    expect(accountPlugin.name).toBe('werden-account')
    expect(typeof accountPlugin.Config).toBe('function')

    const ctx = new Context()
    const fiber = ctx.plugin(accountPlugin, {})
    await fiber.await()
    expect(fiber.state).toBe(FiberState.ACTIVE)
    expect(ctx.get('werdenAccount' as never)).toBeDefined()

    const summary = await ctx.werdenAccount.getSnapshotSummary()
    expect(summary.status).toBe('unauthenticated')
    expect(summary.apiConfigured).toBe(false)

    await fiber.dispose()
    expect(fiber.state).toBe(FiberState.DISPOSED)
    expect(ctx.get('werdenAccount' as never)).toBeUndefined()
    await ctx.fiber.dispose()
  })

  it('completes register, login, redeem, concurrent gateway token mutex, 3-protocol streaming, 401 refresh, 402 quota, org switch, dual-revoke logout, and zero-residual dispose', async () => {
    const cloud = await startMockCloudServer()
    const ctx = new Context()
    const credentials = createInMemoryCredentials()
    const adapters = new Map<string, LlmAdapter>()
    const configurableProviders: string[] = []
    let accountHandler: ((req: IncomingMessage, res: ServerResponse) => Promise<void>) | undefined
    const routeServer = createServer((req, res) =>
      accountHandler ? void accountHandler(req, res) : res.writeHead(404).end(),
    )
    await listenFetchSafeServer(routeServer)
    const localBase = `http://127.0.0.1:${(routeServer.address() as AddressInfo).port}/werden/api/account`

    ctx.provide('credentials' as never, credentials as never)
    ctx.provide('llm' as never, {
      registerAdapter: (providers: readonly string[], adapter: LlmAdapter) => {
        for (const p of providers) adapters.set(p, adapter)
        return () => {
          for (const p of providers) adapters.delete(p)
        }
      },
      registerConfigurableProviders: (entries: ReadonlyArray<{ provider: string }>) => {
        const ids = entries.map(e => e.provider)
        configurableProviders.push(...ids)
        return () => {
          for (const id of ids) {
            const idx = configurableProviders.indexOf(id)
            if (idx >= 0) configurableProviders.splice(idx, 1)
          }
        }
      },
    } as unknown as LlmRuntime)
    ctx.provide('webServer' as never, {
      register: (route: { path: string; handler: typeof accountHandler }) => {
        expect(route.path).toBe('/werden/api/account')
        accountHandler = route.handler
        return () => {
          accountHandler = undefined
        }
      },
    } as never)
    ctx.provide('connection' as never, {
      admit: (req: IncomingMessage) =>
        req.headers.cookie === 'owner-cookie'
          ? { peer: { principal: { kind: 'owner' }, signal: new AbortController().signal } }
          : { rejection: 403 },
    } as never)

    // Pin clock to Beijing off-peak (Wednesday 19:00 Beijing = 11:00 UTC) to verify live DeepSeek off-peak badge
    const offPeakNow = () => new Date('2026-06-10T11:00:00Z')
    const fiber = ctx.plugin(accountPlugin, {
      apiBaseUrl: cloud.baseUrl,
      gatewayBaseUrl: cloud.baseUrl,
      now: offPeakNow,
    })

    const ownerFetch = (path: string, init: RequestInit = {}) =>
      fetch(`${localBase}${path}`, {
        ...init,
        headers: {
          cookie: 'owner-cookie',
          ...(init.body ? { 'Content-Type': 'application/json' } : {}),
          ...(init.headers as Record<string, string> | undefined),
        },
      })

    try {
      await fiber.await()
      const adapter = adapters.get('werden-cloud')
      expect(adapter).toBeDefined()
      expect(configurableProviders).toContain('werden-cloud')

      // 1. Non-owner rejected 403 on local route
      expect((await fetch(`${localBase}/state`)).status).toBe(403)

      // 2. Unauthenticated stream throws ACCOUNT_SIGN_IN_REQUIRED
      const drain = async (iter: AsyncIterable<StreamChunk>) => {
        const out: StreamChunk[] = []
        for await (const c of iter) out.push(c)
        return out
      }
      await expect(
        drain(
          adapter!.stream({
            provider: 'werden-cloud',
            model: 'claude-opus-5-5-thinking',
            messages: [{ role: 'user', content: [{ type: 'text', text: 'Hi' }] }],
          }),
        ),
      ).rejects.toMatchObject({ code: 'ACCOUNT_SIGN_IN_REQUIRED' })

      // 3. Model catalog shows live DeepSeek official off-peak badge, NOT on Claude
      const models = await adapter!.listModels('werden-cloud')
      const dsModel = models.find(m => m.id === 'deepseek-chat')
      const claudeModel = models.find(m => m.id === 'claude-opus-5-5-thinking')
      expect(dsModel?.badge).toMatchObject({ tone: 'success' })
      expect(JSON.stringify(dsModel?.badge?.text)).toContain('官方闲时5折')
      expect(JSON.stringify(claudeModel?.badge?.text ?? '')).not.toContain('闲时')

      // 4. Register & login through owner HTTP routes; response must NEVER leak raw tokens
      const regRes = await ownerFetch('/register', {
        method: 'POST',
        body: JSON.stringify({ email: 'researcher@uni.edu.cn', username: 'researcher', password: 'StrongPassword123!' }),
      })
      expect(regRes.status).toBe(201)

      const loginRes = await ownerFetch('/login', {
        method: 'POST',
        body: JSON.stringify({ email: 'researcher@uni.edu.cn', password: 'StrongPassword123!' }),
      })
      expect(loginRes.status).toBe(200)
      const loginJson = await loginRes.json()
      expect(loginJson.status).toBe('authenticated')
      expect(loginJson.wallet.totalMicroCny).toBe(5_000_000)
      expect(JSON.stringify(loginJson)).not.toContain('werden-sess-token-01')
      expect(credentials.dumpKeys()).toContain('werden-account/session')

      // 5. Redeem code adds ¥100.00 cash (invoiceable)
      const redeemRes = await ownerFetch('/redeem', {
        method: 'POST',
        body: JSON.stringify({ code: 'WERDEN-100CNY' }),
      })
      expect(redeemRes.status).toBe(200)
      const redeemJson = await redeemRes.json()
      expect(redeemJson.wallet.totalMicroCny).toBe(105_000_000)
      expect(redeemJson.wallet.invoiceableMicroCny).toBe(100_000_000)

      // 6. Concurrent gateway token acquisition shares one modifyRecord lock -> exactly 1 server mint
      const [g1, g2, g3] = await Promise.all([
        ctx.werdenAccount.getValidGatewayToken(),
        ctx.werdenAccount.getValidGatewayToken(),
        ctx.werdenAccount.getValidGatewayToken(),
      ])
      expect(g1.bearerToken).toBe('werden-gw-short-1')
      expect(g2.bearerToken).toBe('werden-gw-short-1')
      expect(g3.bearerToken).toBe('werden-gw-short-1')
      expect(cloud.gatewayMintCount()).toBe(1)

      // 7. Stream across all 3 protocols (Claude Messages, GPT Responses, DeepSeek Chat)
      const claudeChunks = await drain(
        adapter!.stream({
          provider: 'werden-cloud',
          model: 'claude-opus-5-5-thinking',
          messages: [{ role: 'user', content: [{ type: 'text', text: 'Ping Claude' }] }],
        }),
      )
      expect(claudeChunks.some(c => c.type === 'text-delta' && c.text === 'Hello Claude')).toBe(true)
      expect(cloud.lastGatewayHeaders()['x-werden-org-id']).toBe('org-personal')
      expect(cloud.lastGatewayHeaders()['idempotency-key']).toBeTruthy()
      expect(cloud.lastGatewayHeaders()['x-api-key']).toBe('werden-gw-short-1')

      const gptChunks = await drain(
        adapter!.stream({
          provider: 'werden-cloud',
          model: 'gpt-6.2',
          messages: [{ role: 'user', content: [{ type: 'text', text: 'Ping GPT' }] }],
        }),
      )
      expect(gptChunks.some(c => c.type === 'text-delta' && c.text === 'Hello GPT')).toBe(true)

      // 8. Single 401 auto-refresh retry mints token #2 and succeeds transparently
      cloud.setForce401Once(true)
      const dsChunks = await drain(
        adapter!.stream({
          provider: 'werden-cloud',
          model: 'deepseek-chat',
          messages: [{ role: 'user', content: [{ type: 'text', text: 'Ping DeepSeek' }] }],
        }),
      )
      expect(dsChunks.some(c => c.type === 'text-delta' && c.text === 'Hello DeepSeek')).toBe(true)
      expect(cloud.gatewayMintCount()).toBe(2)

      // 9. Switch org clears cached gateway token and sends new X-Werden-Org-Id
      const orgRes = await ownerFetch('/org', {
        method: 'POST',
        body: JSON.stringify({ orgId: 'org-lab' }),
      })
      expect(orgRes.status).toBe(200)
      await drain(
        adapter!.stream({
          provider: 'werden-cloud',
          model: 'deepseek-chat',
          messages: [{ role: 'user', content: [{ type: 'text', text: 'Lab turn' }] }],
        }),
      )
      expect(cloud.lastGatewayHeaders()['x-werden-org-id']).toBe('org-lab')
      expect(cloud.gatewayMintCount()).toBe(3)

      // 10. Balance depletion (HTTP 402) maps cleanly to ACCOUNT_QUOTA
      cloud.setForce402(true)
      await expect(
        drain(
          adapter!.stream({
            provider: 'werden-cloud',
            model: 'deepseek-chat',
            messages: [{ role: 'user', content: [{ type: 'text', text: 'No balance' }] }],
          }),
        ),
      ).rejects.toMatchObject({ code: 'ACCOUNT_QUOTA', failure: { status: 402 } })
      cloud.setForce402(false)

      // 11. Dual-revoke logout clears both server tokens and local credential records
      const logoutRes = await ownerFetch('/logout', { method: 'POST' })
      expect(logoutRes.status).toBe(200)
      const logoutJson = await logoutRes.json()
      expect(logoutJson).toMatchObject({ loggedOut: true, gatewayRevoked: true })
      expect(cloud.revokedGatewayTokens()).toBe(1)
      expect(cloud.revokedSessions()).toBe(1)
      expect(credentials.dumpKeys()).toEqual([])

      // 12. Dispose removes adapter, configurable provider, route, and service with zero residual
      await fiber.dispose()
      expect(adapters.has('werden-cloud')).toBe(false)
      expect(configurableProviders).not.toContain('werden-cloud')
      expect(accountHandler).toBeUndefined()
      expect(ctx.get('werdenAccount' as never)).toBeUndefined()
    } finally {
      await ctx.fiber.dispose()
      routeServer.closeAllConnections()
      await new Promise<void>(resolve => routeServer.close(() => resolve()))
      await cloud.close()
    }
  })
})
