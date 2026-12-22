import { Context, FiberState } from '@deepseek-ai/cordis'
import { describe, expect, it } from 'vitest'
import * as plugin from '../src/index.ts'

describe('@werden-science/dsh-insights-view', () => {
  it('does not need host services or register host UI', async () => {
    const ctx = new Context()
    const fiber = ctx.plugin(plugin)
    try {
      await fiber.await()
      expect(fiber.state).toBe(FiberState.ACTIVE)
      expect(ctx.get('werdenUi' as never)).toBeUndefined()
      await fiber.dispose()
      expect(fiber.state).toBe(FiberState.DISPOSED)
    } finally { await ctx.fiber.dispose() }
  })
})
