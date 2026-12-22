import { Context } from '@deepseek-ai/cordis'
import { describe, expect, it, vi } from 'vitest'
import { resolveHostModelCatalog } from '../src/model-catalog.ts'

describe('resolveHostModelCatalog', () => {
  it('prefers the official modelController.catalog() service without requiring a static inject', async () => {
    const ctx = new Context()
    const official = vi.fn(async () => ({ default: { provider: 'relay', model: 'm1' } }))
    const legacy = vi.fn(async () => ({ default: { provider: 'legacy', model: 'old' } }))
    const sessionHost = { modelCatalog: legacy }
    try {
      ctx.provide('sessionController' as never, sessionHost as never)
      ctx.provide('modelController' as never, { catalog: official } as never)
      const source = resolveHostModelCatalog<{ default: { provider: string; model: string } }>(ctx, sessionHost)
      expect(source?.service).toBe('modelController')
      expect(await source?.read()).toEqual({ default: { provider: 'relay', model: 'm1' } })
      expect(official).toHaveBeenCalledTimes(1)
      expect(legacy).not.toHaveBeenCalled()
      expect(ctx.get('modelController' as never)).toBeDefined()
    } finally {
      await ctx.fiber.dispose()
    }
  })

  it('falls back to the legacy sessionController.modelCatalog() when no official service exists', async () => {
    const ctx = new Context()
    const legacy = vi.fn(async () => ({ default: { provider: 'legacy', model: 'old' } }))
    const sessionHost = { modelCatalog: legacy }
    try {
      ctx.provide('sessionController' as never, sessionHost as never)
      const source = resolveHostModelCatalog<{ default: { provider: string; model: string } }>(ctx, sessionHost)
      expect(source?.service).toBe('sessionController')
      expect(await source?.read()).toEqual({ default: { provider: 'legacy', model: 'old' } })
      expect(legacy).toHaveBeenCalledTimes(1)
    } finally {
      await ctx.fiber.dispose()
    }
  })

  it('returns undefined only when neither host service exposes a catalog reader', () => {
    const ctx = new Context()
    expect(resolveHostModelCatalog(ctx, {})).toBeUndefined()
    expect(resolveHostModelCatalog(undefined, undefined)).toBeUndefined()
  })
})
