import { listenFetchSafeServer } from '../../../../scripts/test-support/fetch-safe-ports.ts'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { AddressInfo } from 'node:net'
import { Context } from '@deepseek-ai/cordis'
import * as agents from '@werden-science/dsh-agents'
import * as bridge from '@werden-science/dsh-bridge'
import * as mathPlugin from '@werden-science/dsh-math'
import * as workspace from '@werden-science/dsh-workspace'
import { describe, expect, it } from 'vitest'

/**
 * Acceptance test for independent component toggling (`werden-math` set to `disabled: true` in `cordis.patch.yml`):
 * - Core workspace, orchestrator, bridge, and supervisor boot cleanly without `@werden-science/dsh-math`.
 * - Topbar `/werden/api/snapshot` shows `werden-math` as `enabled: false`, NEVER leaks internal subagents
 *   (`werden-math-explorer`, `werden-math-referee`), and keeps other active domains operational.
 * - Supervisor roster omits disabled `werden-math` and always omits internal subagents; direct dispatch rejects with `SPECIALIST_DISABLED`.
 * - Hot-enabling and disposing `@werden-science/dsh-math` cleanly toggles `enabled` and leaves zero residual.
 */
describe('Independent component toggle: disabling @werden-science/dsh-math degrades gracefully', () => {
  it('keeps core workbench and supervisor operational when werden-math is disabled, hides subagents from topbar, and toggles cleanly', async () => {
    const root = mkdtempSync(join(tmpdir(), 'werden-toggle-check-'))
    const ctx = new Context()
    let handler: ((req: IncomingMessage, res: ServerResponse) => Promise<void>) | undefined
    const server = createServer((req, res) => (handler ? void handler(req, res) : res.writeHead(404).end()))
    await listenFetchSafeServer(server)
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/werden/api/`

    const contexts: Array<{ name: string; text: () => string }> = []
    const supAgent = {
      id: 'sup-session',
      ctx: {
        on: () => () => {},
        tools: { register: () => () => {}, guard: () => () => {}, get: () => undefined },
        skills: { register: () => () => {} },
        systemPrompt: {
          section: () => () => {},
          context: (entry: { name: string; text: () => string }) => {
            contexts.push(entry)
            return () => {
              const i = contexts.indexOf(entry)
              if (i >= 0) contexts.splice(i, 1)
            }
          },
        },
      } as unknown as Context,
    }

    ctx.provide('webServer', {
      register: (route: { handler: typeof handler }) => {
        handler = route.handler
        return () => {
          handler = undefined
        }
      },
    } as never)
    ctx.provide('connection', {
      fetch: { register: () => async () => {} },
      admit: () => ({ peer: { principal: { kind: 'owner' }, signal: new AbortController().signal } }),
    } as never)
    ctx.provide('workspaceRegistry', {
      create: async () => ({ id: 'toggle-ws' }),
    } as never)
    ctx.provide('sessionController', {
      create: async (req: { sessionId: string; agentPreset: string }) => req,
      prompt: async () => ({ ok: true }),
      cancel: async () => ({ ok: true }),
      state: async () => ({ running: false }),
      events: async () => ({ records: [], hasMore: false }),
    } as never)
    ctx.provide('agents', { list: () => [supAgent] } as never)

    try {
      await ctx.plugin(workspace, { dataRoot: root }).await()
      await ctx.plugin(agents).await()
      await ctx.plugin(bridge).await()

      // Simulate `werden-literature` enabled while `werden-math` is DISABLED (not loaded).
      const litOff = ctx.werdenAgents.registerSpecialistDomain({
        presetId: 'werden-literature',
        nodeKind: 'survey',
        promptSection: 'literature ready',
        skills: [],
        tools: [],
      })

      ctx.werdenWorkspace.upsertTopic({
        id: 't-toggle',
        slug: 'toggle-check',
        title: '组件启停回归测试',
        phase: 'surveying',
        updatedAt: Date.now(),
      })
      ctx.werdenWorkspace.bindSession({
        sessionId: 'sup-session',
        topicId: 't-toggle',
        presetId: 'werden-supervisor',
        state: 'active',
        title: '小准',
      })
      ;(ctx as unknown as { emit(ev: string, payload: unknown): void }).emit('agent/created', { agent: supAgent })

      const fetchPresets = async () => {
        const res = await fetch(`${base}snapshot`)
        expect(res.status).toBe(200)
        const json = (await res.json()) as { presets: Array<{ id: string; enabled: boolean; title: string }> }
        return json.presets
      }

      // 1. With `werden-math` disabled:
      const disabledPresets = await fetchPresets()
      expect(disabledPresets.find(p => p.id === 'werden-literature')?.enabled).toBe(true)
      expect(disabledPresets.find(p => p.id === 'werden-math')?.enabled).toBe(false)
      expect(disabledPresets.some(p => p.id === 'werden-math-explorer')).toBe(false)
      expect(disabledPresets.some(p => p.id === 'werden-math-referee')).toBe(false)

      const supTextDisabled = contexts.map(c => c.text()).join('\n')
      expect(supTextDisabled).toContain('- werden-literature（')
      expect(supTextDisabled).not.toContain('- werden-math')

      expect(() =>
        ctx.werdenAgents.dispatch('sup-session', {
          presetId: 'werden-math',
          topicId: 't-toggle',
          task: '禁用状态下尝试派活',
        }),
      ).toThrow(expect.objectContaining({ code: 'SPECIALIST_DISABLED' }))

      // 2. Dynamically enable `@werden-science/dsh-math`:
      const mathFiber = ctx.plugin(mathPlugin, {})
      await mathFiber.await()

      const enabledPresets = await fetchPresets()
      expect(enabledPresets.find(p => p.id === 'werden-math')).toMatchObject({
        id: 'werden-math',
        enabled: true,
        title: '数学研究分身',
      })
      // Internal subagents remain hidden from topbar strip even when plugin is active!
      expect(enabledPresets.some(p => p.id === 'werden-math-explorer')).toBe(false)
      expect(enabledPresets.some(p => p.id === 'werden-math-referee')).toBe(false)

      const supTextEnabled = contexts.map(c => c.text()).join('\n')
      expect(supTextEnabled).toContain('werden-math（数学研究分身')
      expect(supTextEnabled).not.toContain('werden-math-explorer')
      expect(supTextEnabled).not.toContain('werden-math-referee')

      // 3. Dispose `@werden-science/dsh-math` -> returns cleanly to disabled state with zero residual.
      await mathFiber.dispose()
      const afterDisposePresets = await fetchPresets()
      expect(afterDisposePresets.find(p => p.id === 'werden-math')?.enabled).toBe(false)
      expect(contexts.map(c => c.text()).join('\n')).not.toContain('- werden-math')
      litOff()
    } finally {
      await ctx.fiber.dispose()
      server.closeAllConnections()
      await new Promise<void>(resolve => server.close(() => resolve()))
      rmSync(root, { recursive: true, force: true })
    }
  })
})
