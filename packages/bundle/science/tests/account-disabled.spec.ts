import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { AddressInfo } from 'node:net'
import { Context } from '@deepseek-ai/cordis'
import type { LlmAdapter } from '@deepseek-ai/dsh-llm'
import * as accountPlugin from '@werden-science/dsh-account'
import * as agents from '@werden-science/dsh-agents'
import * as bridge from '@werden-science/dsh-bridge'
import * as workspace from '@werden-science/dsh-workspace'
import { describe, expect, it } from 'vitest'

/**
 * Acceptance test for independent component toggling of `werden-account` (`disabled: true` in `cordis.patch.yml`):
 * - Bundle patch declares a stable `werden-account` row referencing `@werden-science/dsh-account`.
 * - Core workspace, orchestrator, and bridge boot cleanly without `@werden-science/dsh-account`.
 * - `/werden/api/snapshot` returns `account: null` when disabled, and has zero dependency on `dsh-account`.
 * - Dynamically enabling and disposing `@werden-science/dsh-account` registers no model provider,
 *   mounts/unmounts `/werden/api/account`, exposes only the OIDC account snapshot, and toggles
 *   `snapshot.account` with zero residual.
 */
describe('Independent component toggle: disabling @werden-science/dsh-account degrades gracefully', () => {
  it('declares werden-account in cordis.patch.yml and toggles cleanly without breaking core workbench', async () => {
    const patchText = readFileSync(new URL('../cordis.patch.yml', import.meta.url), 'utf8')
    expect(patchText).toContain('- id: werden-account')
    expect(patchText).toContain("name: '@werden-science/dsh-account'")

    const bridgeManifest = JSON.parse(
      readFileSync(new URL('../../../core/bridge/package.json', import.meta.url), 'utf8'),
    ) as { dependencies?: Record<string, string> }
    expect(bridgeManifest.dependencies?.['@werden-science/dsh-account']).toBeUndefined()

    const root = mkdtempSync(join(tmpdir(), 'werden-account-toggle-'))
    const ctx = new Context()
    const routes = new Map<string, (req: IncomingMessage, res: ServerResponse) => Promise<void>>()
    const server = createServer((req, res) => {
      const path = new URL(req.url ?? '/', 'http://127.0.0.1').pathname
      const match = [...routes.entries()]
        .sort((a, b) => b[0].length - a[0].length)
        .find(([prefix]) => path === prefix || path.startsWith(`${prefix}/`))
      if (match) void match[1](req, res)
      else res.writeHead(404).end()
    })
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
    const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`

    const registeredAdapters = new Map<string, LlmAdapter>()

    ctx.provide('webServer', {
      register: (route: { path: string; handler: (req: IncomingMessage, res: ServerResponse) => Promise<void> }) => {
        routes.set(route.path, route.handler)
        return () => {
          routes.delete(route.path)
        }
      },
    } as never)
    ctx.provide('connection', {
      fetch: { register: () => async () => {} },
      admit: () => ({ peer: { principal: { kind: 'owner' }, signal: new AbortController().signal } }),
    } as never)
    ctx.provide('workspaceRegistry', {
      create: async () => ({ id: 'account-toggle-ws' }),
    } as never)
    ctx.provide('sessionController', {
      create: async (req: { sessionId: string; agentPreset: string }) => req,
      prompt: async () => ({ ok: true }),
      cancel: async () => ({ ok: true }),
      state: async () => ({ running: false }),
      events: async () => ({ records: [], hasMore: false }),
    } as never)
    ctx.provide('llm' as never, {
      registerAdapter: (providers: readonly string[], adapter: LlmAdapter) => {
        for (const p of providers) registeredAdapters.set(p, adapter)
        return () => {
          for (const p of providers) registeredAdapters.delete(p)
        }
      },
    } as never)

    try {
      await ctx.plugin(workspace, { dataRoot: root }).await()
      await ctx.plugin(agents).await()
      await ctx.plugin(bridge).await()

      // 1. Disabled state: core snapshot works with `account: null`, no provider adapter, no account route
      const snapDisabled = await (await fetch(`${origin}/werden/api/snapshot`)).json()
      expect(snapDisabled.account).toBeNull()
      expect(registeredAdapters.size).toBe(0)
      expect((await fetch(`${origin}/werden/api/account/state`)).status).toBe(404)

      // 2. Dynamically enable `@werden-science/dsh-account`
      const accountFiber = ctx.plugin(accountPlugin, {})
      await accountFiber.await()

      const snapEnabled = await (await fetch(`${origin}/werden/api/snapshot`)).json()
      expect(snapEnabled.account).toMatchObject({
        status: 'unauthenticated',
        apiConfigured: true,
        oidc: { phase: 'unauthenticated' },
      })
      expect(snapEnabled.account.providerId).toBeUndefined()
      expect(registeredAdapters.size).toBe(0)
      const stateRes = await fetch(`${origin}/werden/api/account/state`)
      expect(stateRes.status).toBe(200)

      // 3. Dispose `@werden-science/dsh-account` -> zero residual
      await accountFiber.dispose()
      const snapAfterDispose = await (await fetch(`${origin}/werden/api/snapshot`)).json()
      expect(snapAfterDispose.account).toBeNull()
      expect(registeredAdapters.size).toBe(0)
      expect((await fetch(`${origin}/werden/api/account/state`)).status).toBe(404)
    } finally {
      await ctx.fiber.dispose()
      server.closeAllConnections()
      await new Promise<void>(resolve => server.close(() => resolve()))
      rmSync(root, { recursive: true, force: true })
    }
  })
})
