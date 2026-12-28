import { Context, Service } from '@deepseek-ai/cordis'
import { describe, expect, it } from 'vitest'
import {
  openScience,
  SCIENCE_PANEL_KEY,
  type Disposer,
  type ScienceBindings,
} from '../src/client/science-controller.ts'

function bindings(log: string[], active: { id: string | null } = { id: null }): ScienceBindings & { fire: (id: string | null) => void } {
  const listeners: Array<(id: string | null) => void> = []
  return {
    registerSidebar: () => {
      log.push('sidebar')
      return () => log.push('dispose-sidebar')
    },
    registerMain: () => {
      log.push('main')
      return () => log.push('dispose-main')
    },
    selectPanel: id => {
      log.push(`panel:${String(id)}`)
      active.id = id
    },
    watchPanel: listener => {
      log.push('watch')
      listeners.push(listener)
      return () => {
        log.push('unwatch')
      }
    },
    readColorMode: () => 'light',
    installStylesheet: () => {
      log.push('style')
      return () => log.push('dispose-style')
    },
    fire: id => {
      for (const listener of listeners) listener(id)
    },
  }
}

describe('science surface controller', () => {
  it('enters in order and leaves in reverse, once', () => {
    const log: string[] = []
    const host = bindings(log)
    const session = openScience(host, {
      stylesheet: '.x{}',
      sidebarView: () => null,
      mainView: () => null,
    })
    expect(log).toEqual(['style', 'sidebar', 'main', 'watch', `panel:${SCIENCE_PANEL_KEY}`])
    session.close()
    session.close()
    expect(log).toEqual([
      'style', 'sidebar', 'main', 'watch', `panel:${SCIENCE_PANEL_KEY}`,
      'panel:null', 'unwatch', 'dispose-main', 'dispose-sidebar', 'dispose-style',
    ])
  })

  it('rolls back the steps that already ran when a later step throws', () => {
    const log: string[] = []
    const host = bindings(log)
    host.registerMain = () => {
      log.push('main-fail')
      throw new Error('main rejected')
    }
    expect(() => openScience(host, {
      stylesheet: '',
      sidebarView: () => null,
      mainView: () => null,
    })).toThrow('main rejected')
    expect(log).toEqual(['style', 'sidebar', 'main-fail', 'dispose-sidebar', 'dispose-style'])
  })

  it('exits when the host selects another panel', () => {
    const log: string[] = []
    const host = bindings(log)
    openScience(host, { stylesheet: '', sidebarView: () => null, mainView: () => null })
    host.fire(SCIENCE_PANEL_KEY)
    expect(log).not.toContain('unwatch')
    host.fire('plugins')
    expect(log.at(-1)).toBe('dispose-style')
    host.fire('plugins')
    expect(log.filter(step => step === 'dispose-style')).toHaveLength(1)
  })

  it('still removes its own registrations when selectPanel(null) throws', () => {
    const log: string[] = []
    const host = bindings(log)
    host.selectPanel = id => {
      log.push(`panel:${String(id)}`)
      if (id === null) throw new Error('already clear')
    }
    const session = openScience(host, { stylesheet: '', sidebarView: () => null, mainView: () => null })
    session.close()
    expect(log).toContain('dispose-style')
    expect(log).toContain('dispose-sidebar')
  })

  it('installs and rolls back optional host theme overrides in reverse order', () => {
    const log: string[] = []
    const host = bindings(log)
    host.installThemeOverrides = () => {
      log.push('theme-override')
      return () => log.push('dispose-theme-override')
    }
    const session = openScience(host, { stylesheet: '', sidebarView: () => null, mainView: () => null })
    expect(log).toEqual(['style', 'theme-override', 'sidebar', 'main', 'watch', `panel:${SCIENCE_PANEL_KEY}`])
    session.close()
    expect(log).toEqual([
      'style', 'theme-override', 'sidebar', 'main', 'watch', `panel:${SCIENCE_PANEL_KEY}`,
      'panel:null', 'unwatch', 'dispose-main', 'dispose-sidebar', 'dispose-theme-override', 'dispose-style',
    ])
  })
})

class NamedService extends Service {
  constructor(ctx: Context, name: string) {
    super(ctx, name)
  }
}

describe('@werden-science/dsh-workbench client entry', () => {
  it('registers only the footer entry until something asks to enter', async () => {
    const { apply, inject } = await import('../src/client/index.ts')
    const ctx = new Context()
    const registered: string[] = []
    ctx.plugin(class extends NamedService {
      constructor(inner: Context) { super(inner, 'slots') }
      inject(_name: string, producer: () => Disposer) { return producer() }
      register(spec: { name: string }) {
        registered.push(spec.name)
        return () => undefined
      }
    })
    ctx.plugin(class extends NamedService {
      constructor(inner: Context) { super(inner, 'layout') }
      selectPanel() { return undefined }
      panelInfo = { getSnapshot: () => ({ activePanelId: null }), subscribe: () => () => undefined }
    })
    ctx.plugin(class extends NamedService {
      constructor(inner: Context) { super(inner, 'theme') }
      getTheme() { return { active: { colorScheme: 'light' } } }
    })
    ctx.plugin(class extends NamedService {
      constructor(inner: Context) { super(inner, 'uiSession') }
    })
    ctx.plugin(class extends Service {
      constructor(inner: Context) { super(inner, 'uiSession.sessionStatus') }
      getSnapshot() { return new Map() }
      subscribe() { return () => undefined }
    })
    const fiber = ctx.plugin({ apply, inject })
    await fiber.await()
    expect(registered).toEqual(['sidebar.footer.action'])
    await fiber.dispose()
    await ctx.fiber.dispose()
  })
})

describe('host frame token projection', () => {
  it('seeds frame tokens from the host light/dark scheme and installs them only while science is active', async () => {
    const { createScienceBindings } = await import('../src/client/index.ts')
    const calls: Array<[string | undefined, string | undefined]> = []
    const installed: Array<{ source: string; tokens: Record<string, { light: string; dark: string }> }> = []
    let released = 0
    const kit = {
      mountResearchSurface: () => { throw new Error('not mounted in this test') },
      // Appearance is skin × light/dark only: the bridge passes the host scheme and nothing else.
      buildHostFrameTokenOverrides: (skin?: string, mode?: string, ...rest: unknown[]) => {
        expect(rest).toEqual([])
        calls.push([skin, mode])
        return { '--dsw-specific-sidebar-fill': { light: `fill-${mode}`, dark: `fill-${mode}` } }
      },
    }
    const ctx = {
      slots: { register: () => () => undefined, inject: () => () => undefined },
      layout: { selectPanel: () => undefined, toggleSidebar: () => undefined, panelInfo: { getSnapshot: () => ({ activePanelId: null }), subscribe: () => () => undefined } },
      theme: {
        getTheme: () => ({ active: { colorScheme: 'dark' } }),
        setTheme: () => undefined,
        overrideTokens: (source: string, tokens: Record<string, { light: string; dark: string }>) => {
          installed.push({ source, tokens })
          return () => { released += 1 }
        },
      },
      on: () => () => undefined,
    }
    const { bindings } = createScienceBindings(ctx as never, kit as never)
    expect(calls).toEqual([['studio', 'dark']])
    expect(installed).toEqual([])

    const release = bindings.installThemeOverrides?.()
    expect(installed).toEqual([{ source: 'werden-science', tokens: { '--dsw-specific-sidebar-fill': { light: 'fill-dark', dark: 'fill-dark' } } }])
    release?.()
    expect(released).toBe(1)
  })
})
