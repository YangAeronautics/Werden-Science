import { Context } from '@deepseek-ai/cordis'
import { expect, it, vi } from 'vitest'
import { createNativeRunner } from '../src/analysis/native-runner.ts'

function provideHost(ctx: Context, catalog?: { modelController?: unknown; session?: unknown }) {
  ctx.provide('agentPresets' as never, {
    register: async () => async () => {},
    mount: async () => {},
  } as never)
  ctx.provide('agents' as never, { create: async () => { throw new Error('not used') } } as never)
  ctx.provide('workspaceRegistry' as never, { archiveSession: async () => {} } as never)
  if (catalog?.modelController) ctx.provide('modelController' as never, catalog.modelController as never)
  if (catalog?.session) ctx.provide('sessionController' as never, catalog.session as never)
}

it('routes the native analyst through ctx.modelController.catalog when sessionController has no modelCatalog', async () => {
  const ctx = new Context()
  const catalog = vi.fn(async () => ({ default: { provider: 'relay', model: 'm1' } }))
  try {
    provideHost(ctx, { modelController: { catalog } })
    const runner = await createNativeRunner(ctx)
    try {
      expect(await runner.route()).toEqual({ provider: 'relay', model: 'm1' })
      expect(catalog).toHaveBeenCalledTimes(1)
    } finally {
      await runner.dispose()
    }
  } finally {
    await ctx.fiber.dispose()
  }
})

it('keeps the legacy sessionController.modelCatalog fallback and rejects hosts with neither catalog', async () => {
  const legacy = new Context()
  try {
    provideHost(legacy, { session: { modelCatalog: async () => ({ default: { provider: 'legacy', model: 'old' } }) } })
    const runner = await createNativeRunner(legacy)
    try {
      expect(await runner.route()).toEqual({ provider: 'legacy', model: 'old' })
    } finally {
      await runner.dispose()
    }
  } finally {
    await legacy.fiber.dispose()
  }
  const missing = new Context()
  try {
    provideHost(missing)
    await expect(createNativeRunner(missing)).rejects.toMatchObject({ code: 'INSIGHT_HOST_UNAVAILABLE' })
  } finally {
    await missing.fiber.dispose()
  }
})
