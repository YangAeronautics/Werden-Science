// @vitest-environment jsdom
import { Context, Service } from '@deepseek-ai/cordis'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { MountedResearchSurface, MountResearchSurfaceOptions } from '@werden-science/dsh-ui-kit/client'

class Named extends Service {
  constructor(ctx: Context, name: string) { super(ctx, name) }
}

interface Harness {
  log: string[]
  /** The registered footer view rendered with the host owner props. */
  view: (props?: { wide?: boolean }) => EntryElement
  entry: () => void
  enter: () => Promise<void>
}

type EntryElement = { props: { onClick?: () => void } & Record<string, unknown> }

const baseSnapshot = {
  topics: [{ id: 'topic-real', title: '真实课题', summary: '来自 bridge', phase: 'survey', updatedAt: 1 }],
  nodes: [],
  edges: [],
  bindings: [],
  presets: [{ id: 'werden-supervisor', enabled: true, title: '小准 · 课题总控' }],
}

type StatusSnapshot = ReadonlyMap<string, { readonly pendingInteraction?: unknown }>

async function harness(options: { snapshot?: unknown | 'pending'; status?: number; remote?: boolean; fetchImpl?: (url: string) => Promise<unknown> } = {}): Promise<{
  ctx: Context
  fiber: ReturnType<Context['plugin']>
  fetched: string[]
  pluginCtx: () => Context
  statusState: { listeners: Set<() => void>; set(sessionId: string, pendingInteraction: unknown): void }
} & Harness> {
  const log: string[] = []
  const views = new Map<string, (props: { wide?: boolean }) => EntryElement>()
  let snapshot: StatusSnapshot = new Map()
  const statusListeners = new Set<() => void>()
  const kit = {
    werdenStylesheet: '[data-werden-ui]{color:inherit}',
    mountResearchSurface(options: MountResearchSurfaceOptions): MountedResearchSurface {
      return { unmount: () => log.push('unmount-surface'), setColorMode: () => undefined, setCollapsed: () => undefined }
    },
  }
  const fetched: string[] = []
  vi.stubGlobal('fetch', options.fetchImpl ?? (async (url: string) => {
    fetched.push(String(url))
    const snapshot = options.snapshot === undefined ? baseSnapshot : options.snapshot
    if (snapshot === 'pending') return new Promise(() => undefined)
    return { ok: (options.status ?? 200) < 400, json: async () => snapshot }
  }))

  const ctx = new Context()
  ctx.plugin(class extends Named {
    constructor(inner: Context) { super(inner, 'slots') }
    inject(_name: string, producer: () => () => void) { return producer() }
    register(spec: { name: string }, view: (props: { wide?: boolean }) => EntryElement) {
      log.push(`register:${spec.name}`)
      views.set(spec.name, view)
      return () => log.push(`unregister:${spec.name}`)
    }
  })
  ctx.plugin(class extends Named {
    constructor(inner: Context) { super(inner, 'layout') }
    selectPanel(id: string | null) { log.push(`panel:${id}`) }
    toggleSidebar() { log.push('toggle-sidebar') }
    panelInfo = {
      getSnapshot: () => ({ activePanelId: null }),
      subscribe: () => { log.push('watch-panel'); return () => log.push('unwatch-panel') },
    }
  })
  ctx.plugin(class extends Named {
    constructor(inner: Context) { super(inner, 'theme') }
    getTheme() { return { active: { colorScheme: 'light' } } }
  })
  ctx.plugin(class extends Named {
    constructor(inner: Context) { super(inner, 'uiSession') }
  })
  ctx.plugin(class extends Service {
    constructor(inner: Context) { super(inner, 'uiSession.sessionStatus') }
    getSnapshot() { return snapshot }
    subscribe(listener: () => void) {
      statusListeners.add(listener)
      return () => { statusListeners.delete(listener) }
    }
  })
  if (options.remote) {
    ctx.plugin(class extends Named {
      constructor(inner: Context) { super(inner, 'sessions') }
      scopeOf() { return undefined }
    })
    ctx.plugin(class extends Named {
      constructor(inner: Context) { super(inner, 'remote') }
      $on(event: string) {
        log.push(`listen:${event}`)
        return () => log.push(`remove:${event}`)
      }
    })
  }
  const { installWorkbench, inject } = await import('../src/client/index.ts')
  let pluginCtx: Context | undefined
  const fiber = ctx.plugin({ apply: (inner: Context) => { pluginCtx = inner; installWorkbench(inner, () => kit) }, inject })
  await fiber.await()
  const view = (props: { wide?: boolean } = {}) => views.get('sidebar.footer.action')?.(props) as EntryElement
  const entry = () => view().props.onClick?.()
  const enter = () => vi.waitFor(() => {
    expect(log).toContain('panel:werden-science')
  })
  const statusState = {
    listeners: statusListeners,
    set(sessionId: string, pendingInteraction: unknown) {
      const next = new Map(snapshot)
      next.set(sessionId, { pendingInteraction })
      snapshot = next
      for (const listener of [...statusListeners]) listener()
    },
  }
  return { ctx, fiber, log, fetched, entry, view, enter, statusState, pluginCtx: () => pluginCtx! }
}

afterEach(() => {
  vi.unstubAllGlobals()
  for (const style of document.head.querySelectorAll('style[data-werden-style],style[data-werden-entry-style]')) style.remove()
})

describe('workbench client entry', () => {
  it('watches topic pending interactions through injected uiSession.sessionStatus and clears them on return to DSH', async () => {
    const { createTakeoverBridge } = await import('../src/client/takeover-bridge.ts')
    const { ctx, fiber, log, entry, enter, pluginCtx, statusState } = await harness()
    entry()
    await enter()

    const summary: unknown[] = []
    const takeovers: unknown[] = []
    const bridge = createTakeoverBridge(pluginCtx(), () => true, items => { takeovers.push(items) })
    bridge.select('science')
    expect(statusState.listeners.size).toBeGreaterThan(0)
    const release = bridge.observe(['science'], items => { summary.push(items) })
    expect(summary.at(-1)).toEqual([])

    statusState.set('science', {
      key: 'approval-1', sessionId: 'science', kind: 'approval', toolName: 'write', answerable: true,
      answer: async () => undefined,
    })
    expect(summary.at(-1)).toEqual([{ sessionId: 'science', label: 'write' }])
    expect(takeovers.at(-1)).toEqual([expect.objectContaining({ type: 'approval' })])

    // Returning to DSH releases every pending-interaction subscription.
    release()
    bridge.dispose()
    expect(statusState.listeners.size).toBe(0)
    log.length = 0
    entry()
    expect(log).toContain('panel:null')
    await fiber.dispose()
    await ctx.fiber.dispose()
  })

  it('opens the science panel on the click and reads the owner snapshot without blocking that open', async () => {
    const { ctx, fiber, log, fetched, entry, enter } = await harness()
    entry()
    await enter()

    expect(fetched).toEqual(['/werden/api/snapshot'])
    expect(log).toEqual([
      'register:sidebar.footer.action', 'register:sidebar', 'register:main', 'register:shell.overlay', 'watch-panel', 'panel:werden-science',
    ])
    expect(document.head.querySelectorAll('style[data-werden-style]')).toHaveLength(1)
    await fiber.dispose()
    await ctx.fiber.dispose()
  })

  it('leaves the host and the document clean when the plugin is disposed mid-session', async () => {
    const { ctx, fiber, log, entry, enter } = await harness()
    entry()
    await enter()
    log.length = 0

    await fiber.dispose()
    expect(log.slice(0, 5)).toEqual([
      'panel:null', 'unwatch-panel', 'unregister:shell.overlay', 'unregister:main', 'unregister:sidebar',
    ])
    expect(log).not.toContain('unmount-surface')
    expect(document.head.querySelectorAll('style[data-werden-style]')).toHaveLength(0)
    await ctx.fiber.dispose()
  })

  it('installs H61 listeners only in science mode and removes both on fiber disposal', async () => {
    const { ctx, fiber, log, entry, enter } = await harness({ remote: true })
    expect(log).not.toContain('listen:approval/request')
    entry()
    await enter()
    expect(log).toContain('listen:approval/request')
    expect(log).toContain('listen:user-questions/request')
    log.length = 0
    await fiber.dispose()
    expect(log.slice(0, 4)).toEqual(['panel:null', 'remove:user-questions/request', 'remove:approval/request', 'unwatch-panel'])
    expect(document.head.querySelector('[data-werden-style]')).toBeNull()
    await ctx.fiber.dispose()
  })

  it('still enters when the snapshot route refuses, leaving the workbench on demo data', async () => {
    const { ctx, fiber, log, entry, enter } = await harness({ snapshot: { code: 'FORBIDDEN' }, status: 403 })
    entry()
    await enter()
    expect(log).toContain('panel:werden-science')
    await fiber.dispose()
    await ctx.fiber.dispose()
  })

  it('reprobes after a cold start and stops probing once disposed', async () => {
    const { ctx, fiber, entry, enter, fetched } = await harness({ status: 503 })
    vi.useFakeTimers()
    try {
      entry()
      await enter()
      expect(fetched).toHaveLength(1)
      await vi.advanceTimersByTimeAsync(300)
      expect(fetched).toHaveLength(2)
      await fiber.dispose()
      await vi.advanceTimersByTimeAsync(60_000)
      expect(fetched).toHaveLength(2)
    } finally {
      vi.useRealTimers()
      await ctx.fiber.dispose()
    }
  })

  it('retries on a fresh signal when the mount attempt is aborted', async () => {
    let calls = 0
    const { ctx, fiber, entry } = await harness({
      fetchImpl: async () => {
        calls += 1
        // The host can abort the in-flight mount read when it re-syncs client entries.
        if (calls === 1) throw new DOMException('The operation was aborted.', 'AbortError')
        return { ok: true, json: async () => ({ topics: [], nodes: [], edges: [] }) }
      },
    })
    entry()
    await vi.waitFor(() => expect(calls).toBeGreaterThanOrEqual(2), { timeout: 3_000 })
    await fiber.dispose()
    await ctx.fiber.dispose()
  })

  it('opens before the snapshot arrives and leaves if the user exits while it is still loading', async () => {
    const { ctx, fiber, log, entry } = await harness({ snapshot: 'pending' })
    entry()
    expect(log).toContain('panel:werden-science')
    entry()
    expect(log).toContain('panel:null')
    expect(log.filter(item => item === 'panel:werden-science')).toHaveLength(1)
    await fiber.dispose()
    await ctx.fiber.dispose()
  })

  it('exits on the second entry click and unregisters in reverse order', async () => {
    const { ctx, fiber, log, entry, enter } = await harness()
    entry()
    await enter()
    log.length = 0
    entry()
    expect(log).toEqual(['panel:null', 'unwatch-panel', 'unregister:shell.overlay', 'unregister:main', 'unregister:sidebar'])
    expect(document.head.querySelectorAll('style[data-werden-style]')).toHaveLength(0)
    await fiber.dispose()
    await ctx.fiber.dispose()
  })

  it('forwards the host drawer flag from the sidebar slot props instead of dropping it', async () => {
    const { syncSidebarHostState } = await import('../src/client/index.ts')
    const host = { setCollapsed: vi.fn(), setDrawer: vi.fn() }

    // The host hands `drawer` down beside `collapsed` (AppFrame.tsx:289-294); the bridge
    // used to read only `collapsed`, so the surface never learned it was under a drawer.
    syncSidebarHostState(host, { collapsed: false, drawer: true, width: 320 })
    expect(host.setDrawer).toHaveBeenLastCalledWith(true)
    expect(host.setCollapsed).toHaveBeenLastCalledWith(false)

    // Absent prop is "not a drawer", not "unknown": the closed state is the safe default.
    syncSidebarHostState(host, {})
    expect(host.setDrawer).toHaveBeenLastCalledWith(false)
    expect(host.setCollapsed).toHaveBeenLastCalledWith(false)
  })

  it('renders the shell.overlay host container with pointer-events none and transparent background', async () => {
    const { hostContainerStyle } = await import('../src/client/index.ts')
    expect(hostContainerStyle('overlay')).toEqual({
      position: 'absolute',
      inset: 0,
      pointerEvents: 'none',
      background: 'transparent',
    })
    expect(hostContainerStyle('stage')).toEqual({ height: '100%', minHeight: 0 })
  })
})

describe('workbench footer entry chrome', () => {
  const selectorsOf = (css: string) => css.split('\n')
    .map(line => line.trim())
    .filter(line => line.endsWith('{') && !line.startsWith('@'))
    .map(line => line.slice(0, -1).trim())

  it('renders the labeled host row instead of a bare browser button', async () => {
    const { ENTRY_LABEL } = await import('../src/client/entry.ts')
    const { ctx, fiber, view } = await harness()
    const element = view({ wide: true })

    expect(element.props['data-werden-entry']).toBe('')
    expect(element.props['data-werden-entry-mode']).toBe('wide')
    // The visible label is the accessible name; rail mode supplies aria-label instead.
    expect(element.props['aria-label']).toBeUndefined()
    // The permanent host-side node must stay outside the science style sandbox,
    // or the exit smoke would find a Werden root still mounted in the host.
    expect(element.props['data-werden-ui']).toBeUndefined()
    const children = element.props.children as [{ props: Record<string, unknown> }, { props: { children: string } }]
    expect(children[0].props['data-werden-entry-icon']).toBe('')
    expect(children[1].props['data-werden-entry-label']).toBe('')
    expect(children[1].props.children).toBe(ENTRY_LABEL)

    await fiber.dispose()
    await ctx.fiber.dispose()
  })

  it('collapses to an icon-only rail button that keeps its accessible name', async () => {
    const { ENTRY_LABEL } = await import('../src/client/entry.ts')
    const { ctx, fiber, view } = await harness()
    const element = view({ wide: false })

    expect(element.props['data-werden-entry-mode']).toBe('rail')
    expect(element.props['aria-label']).toBe(ENTRY_LABEL)
    expect(element.props.title).toBe(ENTRY_LABEL)
    const children = element.props.children as unknown[]
    expect(children).toHaveLength(2)
    expect(children[1]).toBeNull()

    await fiber.dispose()
    await ctx.fiber.dispose()
  })

  it('scopes every entry rule to its own attribute and stays off the host tokens it cannot own', async () => {
    const { ENTRY_STYLESHEET } = await import('../src/client/entry.ts')
    const selectors = selectorsOf(ENTRY_STYLESHEET)
    expect(selectors.length).toBeGreaterThan(0)
    for (const selector of selectors) {
      expect(selector.startsWith('[data-werden-entry')).toBe(true)
    }
    expect(selectors).toContain('[data-werden-entry-mode="rail"]')
    expect(selectors).toContain('[data-werden-entry]:focus-visible')
    // Global roots and hardcoded colors are what the client gate blocks; keep the
    // one host-seat sheet just as clean so it can never restyle the host shell.
    expect(ENTRY_STYLESHEET).not.toMatch(/:root|\bhtml\b|\bbody\b/)
    expect(ENTRY_STYLESHEET).not.toMatch(/#[0-9a-fA-F]{3,8}\b/)
    expect(ENTRY_STYLESHEET).not.toMatch(/\brgba?\s*\(/)
  })

  it('attaches the entry stylesheet while the plugin lives and removes it on disposal', async () => {
    const { ctx, fiber } = await harness()
    expect(document.head.querySelector('style[data-werden-entry-style]')).not.toBeNull()
    expect(document.querySelector('[data-werden-ui]')).toBeNull()

    await fiber.dispose()
    expect(document.head.querySelector('style[data-werden-entry-style]')).toBeNull()
    await ctx.fiber.dispose()
  })
})
