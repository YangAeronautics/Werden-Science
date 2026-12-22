import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context, FiberState } from '@deepseek-ai/cordis'
import { describe, expect, it } from 'vitest'
import * as experimentMod from '../../../experiment/core/src/index.ts'
import * as workspace from '../../../core/workspace/src/index.ts'
import * as pluginMod from '../src/index.ts'

interface RegisteredDomain { readonly presetId: string; readonly extendsPreset?: string }

/** Mirror the orchestrator contract: a preset id may only be registered once, and contributors are idempotently removable. */
function installAgents(ctx: Context) {
  const domains = new Map<string, RegisteredDomain>()
  const decisions = new Set<string>()
  const contributors = new Set<string>()
  ctx.provide('werdenAgents' as never, {
    objectDecisions: { register(action: string) {
      if (decisions.has(action)) throw Error('Duplicate object decision handler')
      decisions.add(action)
      return () => { decisions.delete(action) }
    } },
    get: () => undefined,
    registerContextContributor: () => () => {},
    registerSpecialistDomain: (domain: RegisteredDomain) => {
      if (domains.has(domain.presetId)) {
        throw Object.assign(new Error(`Specialist domain ${domain.presetId} already registered`), { code: 'DOMAIN_EXISTS' })
      }
      domains.set(domain.presetId, domain)
      return () => { domains.delete(domain.presetId) }
    },
    registerContextContributor: (contributor: { id: string }) => {
      if (contributors.has(contributor.id)) throw Error('Duplicate context contributor')
      contributors.add(contributor.id)
      return () => { contributors.delete(contributor.id) }
    },
  } as never)
  return { domains, decisions, contributors }
}

async function withWorkspace(run: (ctx: Context, domains: Map<string, RegisteredDomain>, contributors: Set<string>) => Promise<void>) {
  const root = mkdtempSync(join(tmpdir(), 'werden-manuscript-mount-'))
  const ctx = new Context()
  try {
    await ctx.plugin(workspace, { dataRoot: root }).await()
    const { domains, decisions, contributors } = installAgents(ctx)
    await run(ctx, domains, contributors)
    expect([...decisions]).toEqual([])
    expect([...contributors]).toEqual([])
  } finally {
    await ctx.fiber.dispose()
    rmSync(root, { recursive: true, force: true })
  }
}

describe('@werden-science/dsh-manuscript', () => {
  it('validates Config defaults and mounts/disposes addon-only cleanly in Cordis', async () => {
    expect('default' in pluginMod).toBe(false)
    expect(pluginMod.Config({})).toEqual({})

    await withWorkspace(async (ctx, domains) => {
      const fiber = ctx.plugin(pluginMod)
      await fiber.await()
      expect(fiber.state).toBe(FiberState.ACTIVE)
      expect([...domains.keys()]).toEqual(['werden-manuscript', 'werden-manuscript-audit'])
      expect(domains.get('werden-manuscript-audit')?.extendsPreset).toBe('werden-audit-referee')

      await fiber.dispose()
      expect(fiber.state).toBe(FiberState.DISPOSED)
      expect([...domains.keys()]).toEqual([])
    })
  })

  it('co-loads with the experiment plugin without colliding on the base audit domain', async () => {
    await withWorkspace(async (ctx, domains, contributors) => {
      const experiment = ctx.plugin(experimentMod)
      await experiment.await()
      expect(domains.has('werden-audit-referee')).toBe(true)
      // The experiment plugin also contributes per-turn assets/runs context; the stub must accept and later release it.
      expect([...contributors]).toEqual(['werden-experiment-assets-and-runs'])

      const manuscript = ctx.plugin(pluginMod)
      await manuscript.await()
      expect([...domains.keys()]).toEqual([
        'werden-experiment',
        'werden-audit-referee',
        'werden-manuscript',
        'werden-manuscript-audit',
      ])

      await manuscript.dispose()
      await experiment.dispose()
      expect([...domains.keys()]).toEqual([])
      expect([...contributors]).toEqual([])
    })
  })
})
