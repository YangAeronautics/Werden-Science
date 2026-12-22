import { readFileSync } from 'node:fs'
import { Context, FiberState } from '@deepseek-ai/cordis'
import { describe, expect, it } from 'vitest'
import * as scienceBundle from '../src/index.ts'

describe('@werden-science/dsh-science bundle plugin', () => {
  it('publishes a static patch with its preset-scoped skill provider as a package dependency', () => {
    const manifest = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'))
    expect(manifest.files).toContain('cordis.patch.yml')
    expect(manifest.dependencies['@werden-science/dsh-skills']).toBe('workspace:*')
  })

  it('exposes named Cordis plugin exports without a default export trap', () => {
    expect('default' in scienceBundle).toBe(false)
    expect(scienceBundle.name).toBe('werden-science')
    expect(typeof scienceBundle.apply).toBe('function')
    expect(typeof scienceBundle.Config).toBe('function')
  })

  it('validates Config defaults and rejects invalid configuration loudly', () => {
    const resolved = scienceBundle.Config({})
    expect(resolved).toEqual({ emitLifecycleEvents: true })
    expect(() => scienceBundle.Config({ emitLifecycleEvents: 'yes' as unknown as boolean })).toThrow()
  })

  it('mounts into Cordis, supports restart, and cleans up effects on dispose (HMR safe)', async () => {
    const ctx = new Context()
    const events: string[] = []

    ctx.on('werden-science/bundle-ready', meta => {
      events.push(`ready:${meta.version}`)
    })
    ctx.on('werden-science/bundle-disposed', () => {
      events.push('disposed')
    })

    const fiber = ctx.plugin(scienceBundle)
    await fiber.await()
    expect(fiber.state).toBe(FiberState.ACTIVE)
    expect(events).toEqual([`ready:${scienceBundle.BUNDLE_VERSION}`])

    await fiber.restart()
    expect(fiber.state).toBe(FiberState.ACTIVE)
    expect(events).toEqual([
      `ready:${scienceBundle.BUNDLE_VERSION}`,
      'disposed',
      `ready:${scienceBundle.BUNDLE_VERSION}`,
    ])

    await fiber.dispose()
    expect(fiber.state).toBe(FiberState.DISPOSED)
    expect(events).toEqual([
      `ready:${scienceBundle.BUNDLE_VERSION}`,
      'disposed',
      `ready:${scienceBundle.BUNDLE_VERSION}`,
      'disposed',
    ])

    await ctx.fiber.dispose()
  })

  it('respects emitLifecycleEvents: false configuration', async () => {
    const ctx = new Context()
    const events: string[] = []
    ctx.on('werden-science/bundle-ready', () => events.push('ready'))
    ctx.on('werden-science/bundle-disposed', () => events.push('disposed'))

    const fiber = ctx.plugin(scienceBundle, { emitLifecycleEvents: false })
    await fiber.await()
    expect(fiber.state).toBe(FiberState.ACTIVE)

    await fiber.dispose()
    expect(events).toEqual([])
    await ctx.fiber.dispose()
  })
})
