import { Context, FiberState } from '@deepseek-ai/cordis'
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import * as workspace from '@werden-science/dsh-workspace'
import * as pluginMod from '../src/index.ts'
import type { PluginInstallTicket, PluginMarketService } from '../src/index.ts'

const roots: Array<{ ctx: Context; root: string }> = []
afterEach(async () => {
  vi.useRealTimers()
  for (const item of roots.splice(0)) {
    await item.ctx.fiber.dispose()
    rmSync(item.root, { recursive: true, force: true })
  }
})

const labTicket: PluginInstallTicket = {
  id: 'community/lab/calc',
  version: '1.0.0',
  sha256: 'a'.repeat(64),
  runtime: 'dsh-bundle',
  packageName: '@lab/calc',
  spec: '@lab/calc@1.0.0',
  tools: ['calc_eval', 'calc_convert', 'calc_date'],
  permissions: { network: 'none', subprocess: false, credentials: [] },
}
const werdenCalcTicket: PluginInstallTicket = {
  ...labTicket,
  packageName: '@werden-science/dsh-calc',
  spec: '@werden-science/dsh-calc@0.2.0',
}

type Host = {
  inspect: ReturnType<typeof vi.fn>
  installBundle: ReturnType<typeof vi.fn>
  listBundles: ReturnType<typeof vi.fn>
  listPlugins: ReturnType<typeof vi.fn>
  removeBundle: ReturnType<typeof vi.fn>
  setBundleEnabled: ReturnType<typeof vi.fn>
  setPluginEnabled: ReturnType<typeof vi.fn>
}

function host(overrides: Partial<Host> = {}): Host {
  return {
    inspect: vi.fn(async () => ({ accepted: true, kind: 'registry', bundle: true })),
    installBundle: vi.fn(async () => ({ application: 'applied', changed: true })),
    listBundles: vi.fn(async () => []),
    listPlugins: vi.fn(async () => []),
    removeBundle: vi.fn(async () => ({ application: 'applied' })),
    setBundleEnabled: vi.fn(async () => ({ application: 'applied' })),
    setPluginEnabled: vi.fn(async () => ({ application: 'applied' })),
    ...overrides,
  }
}

async function mount(manager?: Host) {
  const ctx = new Context()
  const root = mkdtempSync(join(tmpdir(), 'ws-plugin-market-'))
  roots.push({ ctx, root })
  await ctx.plugin(workspace, { dataRoot: root }).await()
  if (manager) ctx.provide('pluginManager', manager)
  const fiber = ctx.plugin(pluginMod)
  await fiber.await()
  expect(fiber.state).toBe(FiberState.ACTIVE)
  return { ctx, root, fiber, market: ctx.werdenPluginMarket as PluginMarketService, ws: ctx.werdenWorkspace }
}

describe('@werden-science/dsh-plugin-market', () => {
  it('validates Config defaults and mounts with workspace', async () => {
    expect('default' in pluginMod).toBe(false)
    expect(pluginMod.Config({})).toEqual({ enabled: true })
    const { fiber } = await mount()
    await fiber.dispose()
    expect(fiber.state).toBe(FiberState.DISPOSED)
  })

  it('short-circuits already assembled werden-calc to ready without calling installBundle', async () => {
    const manager = host({
      listPlugins: vi.fn(async () => [{ entryId: 'include:werden-calc', moduleName: '@werden-science/dsh-calc', enabled: true, fiberPhase: 'active' }]),
    })
    const { market } = await mount(manager)
    const result = await market.confirmInstall(werdenCalcTicket, new AbortController().signal)
    expect(result).toMatchObject({ status: 'ready', label: '已就绪', assembled: true, degraded: false })
    expect(manager.installBundle).not.toHaveBeenCalled()
  })

  it('installs a pinned bundle and reports ready only after applied plus active probes', async () => {
    const manager = host()
    manager.installBundle.mockImplementation(async () => {
      manager.listBundles.mockResolvedValue([{ name: '@lab/calc', installed: true, enabled: true }])
      manager.listPlugins.mockResolvedValue([{ entryId: 'include:lab-calc', moduleName: '@lab/calc', enabled: true, fiberPhase: 'active' }])
      return { application: 'applied', changed: true }
    })
    const { market, ws } = await mount(manager)
    const result = await market.confirmInstall(labTicket, new AbortController().signal)
    expect(manager.installBundle).toHaveBeenCalledWith('@lab/calc@1.0.0', { saveExact: true })
    expect(result).toMatchObject({ status: 'ready', label: '已就绪', application: 'applied', degraded: false })
    const saved = JSON.parse(readFileSync(join(ws.pathFor('pluginsRoot'), 'state.json'), 'utf8')) as { plugins: Record<string, { status: string }> }
    expect(saved.plugins[labTicket.id]?.status).toBe('ready')
  })

  it('maps restart-required to configuring and does not report ready', async () => {
    const manager = host({
      installBundle: vi.fn(async () => ({ application: 'restart-required', restartReason: 'no-hmr', changed: true })),
    })
    const { market } = await mount(manager)
    const result = await market.confirmInstall(labTicket, new AbortController().signal)
    expect(result).toMatchObject({ status: 'configuring', label: '配置中', needsRestart: true, application: 'restart-required' })
    expect(result.status).not.toBe('ready')
  })

  it('degrades when the host pluginManager service is missing', async () => {
    const { market } = await mount()
    const result = await market.confirmInstall(labTicket, new AbortController().signal)
    expect(result).toMatchObject({ status: 'not-ready', label: '未就绪', degraded: true })
    expect(result.reason).toMatch(/pluginManager/)
  })

  it('marks standalone calc not-ready because no evidenced install spec exists', async () => {
    const manager = host()
    const { market } = await mount(manager)
    const result = await market.confirmInstall(werdenCalcTicket, new AbortController().signal)
    expect(result).toMatchObject({ status: 'not-ready', label: '未就绪', degraded: true })
    expect(result.reason).toMatch(/calc/)
    expect(manager.installBundle).not.toHaveBeenCalled()
  })

  it('degrades when inspect reports the spec is not an installable bundle', async () => {
    const manager = host({
      inspect: vi.fn(async () => ({ accepted: false, code: 'not-a-bundle' })),
    })
    const { market } = await mount(manager)
    const result = await market.confirmInstall(labTicket, new AbortController().signal)
    expect(result).toMatchObject({ status: 'not-ready', label: '未就绪', degraded: true })
    expect(result.reason).toMatch(/组合包|inspect/)
    expect(manager.installBundle).not.toHaveBeenCalled()
  })

  it('degrades when pluginManager is present but installBundle is missing', async () => {
    const manager = host()
    delete (manager as { installBundle?: unknown }).installBundle
    const { market } = await mount(manager)
    const result = await market.confirmInstall(labTicket, new AbortController().signal)
    expect(result).toMatchObject({ status: 'not-ready', degraded: true })
    expect(result.reason).toMatch(/installBundle/)
  })

  it('does not report ready when declared tools are missing from the host registry', async () => {
    const manager = host()
    manager.installBundle.mockImplementation(async () => {
      manager.listBundles.mockResolvedValue([{ name: '@lab/calc', installed: true, enabled: true }])
      manager.listPlugins.mockResolvedValue([{ entryId: 'include:lab-calc', moduleName: '@lab/calc', enabled: true, fiberPhase: 'active' }])
      return { application: 'applied', changed: true }
    })
    const { ctx, market } = await mount(manager)
    ctx.provide('tools', { get: () => undefined })
    const result = await market.confirmInstall(labTicket, new AbortController().signal)
    expect(result.status).not.toBe('ready')
    expect(result).toMatchObject({ status: 'not-ready', degraded: true })
  })

  it('refuses relative install specs and does not call installBundle', async () => {
    const manager = host()
    const { market } = await mount(manager)
    const result = await market.confirmInstall({ ...labTicket, spec: './probe-bundle' }, new AbortController().signal)
    expect(result).toMatchObject({ status: 'not-ready', degraded: true })
    expect(manager.installBundle).not.toHaveBeenCalled()
  })

  it('does not treat installBundle as an updater when the package is already installed', async () => {
    const manager = host({
      listBundles: vi.fn(async () => [{ name: '@lab/calc', installed: true, enabled: true }]),
      listPlugins: vi.fn(async () => [{ entryId: 'include:lab-calc', moduleName: '@lab/calc', enabled: true, fiberPhase: 'active' }]),
    })
    const { market } = await mount(manager)
    const result = await market.confirmInstall(labTicket, new AbortController().signal)
    expect(result.status).toBe('ready')
    expect(manager.installBundle).not.toHaveBeenCalled()
  })

  it('records host uninstall methods without claiming they are missing', async () => {
    const manager = host({
      listPlugins: vi.fn(async () => [{ entryId: 'include:werden-calc', moduleName: '@werden-science/dsh-calc', enabled: true, fiberPhase: 'active' }]),
    })
    const { market } = await mount(manager)
    await market.confirmInstall(werdenCalcTicket, new AbortController().signal)
    const settings = await market.settings(werdenCalcTicket.id, new AbortController().signal)
    expect(settings.uninstallAvailable).toBe(true)
    expect(settings.host.removeBundle).toBe(true)
    expect(settings.notes.join('')).toMatch(/removeBundle/)
    expect(settings.notes.join('')).not.toMatch(/宿主缺少/)
  })

  it('does not short-circuit a different ticket version onto an already active package', async () => {
    const manager = host()
    manager.installBundle.mockImplementation(async () => {
      manager.listBundles.mockResolvedValue([{ name: '@lab/calc', installed: true, enabled: true, source: '@lab/calc@1.0.0' }])
      manager.listPlugins.mockResolvedValue([{ entryId: 'include:lab-calc', moduleName: '@lab/calc', enabled: true, fiberPhase: 'active' }])
      return { application: 'applied', changed: true }
    })
    const { market } = await mount(manager)
    await market.confirmInstall(labTicket, new AbortController().signal)
    const next = await market.confirmInstall({
      ...labTicket, version: '2.0.0', sha256: 'b'.repeat(64), spec: '@lab/calc@2.0.0',
    }, new AbortController().signal)
    expect(next).toMatchObject({ status: 'not-ready', degraded: true, version: '2.0.0' })
    expect(next.reason).toMatch(/installBundle 不是更新器/)
    expect(manager.installBundle).toHaveBeenCalledTimes(1)
    const kept = await market.status(labTicket.id, new AbortController().signal)
    expect(kept.items[0]).toMatchObject({ status: 'ready', version: '1.0.0', spec: '@lab/calc@1.0.0' })
    const again = await market.confirmInstall(labTicket, new AbortController().signal)
    expect(again).toMatchObject({ status: 'ready', version: '1.0.0' })
  })

  it('promotes restart-required records to ready after the plugin row is active', async () => {
    const manager = host({
      installBundle: vi.fn(async () => ({ application: 'restart-required', restartReason: 'no-hmr', changed: true })),
    })
    const { market } = await mount(manager)
    const pending = await market.confirmInstall(labTicket, new AbortController().signal)
    expect(pending).toMatchObject({ status: 'configuring', needsRestart: true })
    manager.listBundles.mockResolvedValue([{ name: '@lab/calc', installed: true, enabled: true }])
    manager.listPlugins.mockResolvedValue([{ entryId: 'include:lab-calc', moduleName: '@lab/calc', enabled: true, fiberPhase: 'active' }])
    const view = await market.status(labTicket.id, new AbortController().signal)
    expect(view.items[0]).toMatchObject({ status: 'ready', label: '已就绪', needsRestart: false, application: 'applied' })
  })

  it('demotes stored ready records when the plugin row is no longer active', async () => {
    const manager = host()
    manager.installBundle.mockImplementation(async () => {
      manager.listBundles.mockResolvedValue([{ name: '@lab/calc', installed: true, enabled: true }])
      manager.listPlugins.mockResolvedValue([{ entryId: 'include:lab-calc', moduleName: '@lab/calc', enabled: true, fiberPhase: 'active' }])
      return { application: 'applied', changed: true }
    })
    const { market } = await mount(manager)
    await market.confirmInstall(labTicket, new AbortController().signal)
    manager.listPlugins.mockResolvedValue([{ entryId: 'include:lab-calc', moduleName: '@lab/calc', enabled: false, fiberPhase: null }])
    const view = await market.status(labTicket.id, new AbortController().signal)
    expect(view.items[0]).toMatchObject({ status: 'not-ready', degraded: true })
    expect(view.items[0]?.status).not.toBe('ready')
  })

  it('does not promote failed records to ready from an active row alone', async () => {
    const manager = host({
      installBundle: vi.fn(async () => ({ application: 'failed', error: { message: 'install failed' } })),
    })
    const { market } = await mount(manager)
    const failed = await market.confirmInstall(labTicket, new AbortController().signal)
    expect(failed.status).toBe('not-ready')
    manager.listBundles.mockResolvedValue([{ name: '@lab/calc', installed: true, enabled: true }])
    manager.listPlugins.mockResolvedValue([{ entryId: 'include:lab-calc', moduleName: '@lab/calc', enabled: true, fiberPhase: 'active' }])
    const view = await market.status(labTicket.id, new AbortController().signal)
    expect(view.items[0]).toMatchObject({ status: 'not-ready', application: 'failed' })
  })

  it('records the install result when abort happens after installBundle returns', async () => {
    const abort = new AbortController()
    const manager = host()
    manager.installBundle.mockImplementation(async () => {
      manager.listBundles.mockResolvedValue([{ name: '@lab/calc', installed: true, enabled: true }])
      manager.listPlugins.mockResolvedValue([{ entryId: 'include:lab-calc', moduleName: '@lab/calc', enabled: true, fiberPhase: 'active' }])
      abort.abort()
      return { application: 'applied', changed: true }
    })
    const { market, ws } = await mount(manager)
    await expect(market.confirmInstall(labTicket, abort.signal)).rejects.toMatchObject({ name: 'AbortError' })
    const saved = JSON.parse(readFileSync(join(ws.pathFor('pluginsRoot'), 'state.json'), 'utf8')) as { plugins: Record<string, { status: string; application: string | null }> }
    expect(saved.plugins[labTicket.id]?.status).not.toBe('configuring')
    expect(saved.plugins[labTicket.id]).toMatchObject({ status: 'ready', application: 'applied' })
  })

  it('does not treat another dsh-calc package as science calc', async () => {
    const labCalcTicket: PluginInstallTicket = {
      ...labTicket, id: 'community/lab/dsh-calc', packageName: '@lab/dsh-calc', spec: '@lab/dsh-calc@1.0.0',
    }
    const assembled = host({
      listPlugins: vi.fn(async () => [{ entryId: 'include:werden-calc', moduleName: '@werden-science/dsh-calc', enabled: true, fiberPhase: 'active' }]),
    })
    const first = await mount(assembled)
    const blocked = await first.market.confirmInstall(labCalcTicket, new AbortController().signal)
    expect(blocked.status).not.toBe('ready')
    expect(assembled.installBundle).toHaveBeenCalledWith('@lab/dsh-calc@1.0.0', { saveExact: true })

    const standalone = host()
    standalone.installBundle.mockImplementation(async () => {
      standalone.listBundles.mockResolvedValue([{ name: '@lab/dsh-calc', installed: true, enabled: true }])
      standalone.listPlugins.mockResolvedValue([{ entryId: 'include:lab-dsh-calc', moduleName: '@lab/dsh-calc', enabled: true, fiberPhase: 'active' }])
      return { application: 'applied', changed: true }
    })
    const second = await mount(standalone)
    const installed = await second.market.confirmInstall(labCalcTicket, new AbortController().signal)
    expect(installed).toMatchObject({ status: 'ready', application: 'applied' })
    expect(standalone.installBundle).toHaveBeenCalledWith('@lab/dsh-calc@1.0.0', { saveExact: true })
  })

  it('lists assembled werden-calc on unfiltered status even when another plugin is stored', async () => {
    const calcRow = { entryId: 'include:werden-calc', moduleName: '@werden-science/dsh-calc', enabled: true, fiberPhase: 'active' }
    const manager = host({
      listPlugins: vi.fn(async () => [calcRow]),
    })
    manager.installBundle.mockImplementation(async () => {
      manager.listBundles.mockResolvedValue([{ name: '@lab/calc', installed: true, enabled: true }])
      manager.listPlugins.mockResolvedValue([
        calcRow,
        { entryId: 'include:lab-calc', moduleName: '@lab/calc', enabled: true, fiberPhase: 'active' },
      ])
      return { application: 'applied', changed: true }
    })
    const { market } = await mount(manager)
    await market.confirmInstall(labTicket, new AbortController().signal)
    const listed = await market.status(undefined, new AbortController().signal)
    expect(listed.items.map(item => item.id).sort()).toEqual(['assembled/werden-calc', labTicket.id].sort())
    expect(listed.items.find(item => item.id === 'assembled/werden-calc')).toMatchObject({
      status: 'ready', label: '已就绪', assembled: true, degraded: false,
    })
    const confirmed = await market.confirmInstall(werdenCalcTicket, new AbortController().signal)
    expect(confirmed).toMatchObject({ status: 'ready', assembled: true })
    expect(manager.installBundle).toHaveBeenCalledTimes(1)
    const covered = await market.status(undefined, new AbortController().signal)
    expect(covered.items.filter(item => item.assembled && item.packageName === '@werden-science/dsh-calc').map(item => item.id)).toEqual([werdenCalcTicket.id])
  })

  it('does not refuse an already installed plugin just because host source is a range', async () => {
    const manager = host({
      listBundles: vi.fn(async () => [{ name: '@lab/calc', installed: true, enabled: true, source: '^1.0.0' }]),
      listPlugins: vi.fn(async () => [{ entryId: 'include:lab-calc', moduleName: '@lab/calc', enabled: true, fiberPhase: 'active' }]),
    })
    const { market } = await mount(manager)
    const result = await market.confirmInstall(labTicket, new AbortController().signal)
    expect(result).toMatchObject({ status: 'ready', version: '1.0.0' })
    expect(manager.installBundle).not.toHaveBeenCalled()
  })

  it('promotes an already installed inactive plugin after the row becomes active', async () => {
    const manager = host({
      listBundles: vi.fn(async () => [{ name: '@lab/calc', installed: true, enabled: true }]),
      listPlugins: vi.fn(async () => [{ entryId: 'include:lab-calc', moduleName: '@lab/calc', enabled: false, fiberPhase: null }]),
    })
    const { market } = await mount(manager)
    const pending = await market.confirmInstall(labTicket, new AbortController().signal)
    expect(pending).toMatchObject({ status: 'not-ready', application: null })
    manager.listPlugins.mockResolvedValue([{ entryId: 'include:lab-calc', moduleName: '@lab/calc', enabled: true, fiberPhase: 'active' }])
    const view = await market.status(labTicket.id, new AbortController().signal)
    expect(view.items[0]).toMatchObject({ status: 'ready', label: '已就绪' })
  })

  it('reports assembled science calc ready even after a stored standalone calc refusal', async () => {
    const manager = host()
    const { market } = await mount(manager)
    const refused = await market.confirmInstall(werdenCalcTicket, new AbortController().signal)
    expect(refused.status).toBe('not-ready')
    manager.listPlugins.mockResolvedValue([{ entryId: 'include:werden-calc', moduleName: '@werden-science/dsh-calc', enabled: true, fiberPhase: 'active' }])
    const view = await market.status(undefined, new AbortController().signal)
    expect(view.items.some(item => item.status === 'ready' && item.assembled && item.packageName === '@werden-science/dsh-calc')).toBe(true)
  })

  it('resolves the synthetic assembled calc id for status and settings', async () => {
    const manager = host({
      listPlugins: vi.fn(async () => [{ entryId: 'include:werden-calc', moduleName: '@werden-science/dsh-calc', enabled: true, fiberPhase: 'active' }]),
    })
    const { market } = await mount(manager)
    const listed = await market.status(undefined, new AbortController().signal)
    expect(listed.items[0]?.id).toBe('assembled/werden-calc')
    const one = await market.status('assembled/werden-calc', new AbortController().signal)
    expect(one.items[0]).toMatchObject({ id: 'assembled/werden-calc', status: 'ready', assembled: true })
    const settings = await market.settings('assembled/werden-calc', new AbortController().signal)
    expect(settings).toMatchObject({ id: 'assembled/werden-calc', status: 'ready' })
  })

  it('records the install result when abort happens during the post-install probe', async () => {
    const abort = new AbortController()
    const manager = host()
    let probes = 0
    manager.installBundle.mockImplementation(async () => {
      manager.listBundles.mockImplementation(async () => {
        probes += 1
        if (probes === 1) {
          abort.abort()
          throw Object.assign(new Error('aborted'), { name: 'AbortError' })
        }
        return [{ name: '@lab/calc', installed: true, enabled: true }]
      })
      manager.listPlugins.mockResolvedValue([{ entryId: 'include:lab-calc', moduleName: '@lab/calc', enabled: true, fiberPhase: 'active' }])
      return { application: 'applied', changed: true }
    })
    const { market, ws } = await mount(manager)
    await expect(market.confirmInstall(labTicket, abort.signal)).rejects.toMatchObject({ name: 'AbortError' })
    const saved = JSON.parse(readFileSync(join(ws.pathFor('pluginsRoot'), 'state.json'), 'utf8')) as { plugins: Record<string, { status: string }> }
    expect(saved.plugins[labTicket.id]?.status).not.toBe('configuring')
    expect(saved.plugins[labTicket.id]?.status).toBe('ready')
  })

  it('propagates AbortError and leaves no state writes, timers, or service after dispose', async () => {
    const manager = host({
      installBundle: vi.fn(async (_spec: string, _options: unknown, signal?: AbortSignal) => {
        signal?.throwIfAborted()
        throw Object.assign(new Error('aborted'), { name: 'AbortError' })
      }),
    })
    const { ctx, fiber, market, ws } = await mount(manager)
    const abort = new AbortController()
    abort.abort()
    await expect(market.confirmInstall(labTicket, abort.signal)).rejects.toMatchObject({ name: 'AbortError' })
    const stateFile = join(ws.pathFor('pluginsRoot'), 'state.json')
    const before = existsSync(stateFile) ? statSync(stateFile).mtimeMs : 0
    await fiber.dispose()
    expect(ctx.get('werdenPluginMarket')).toBeUndefined()
    await expect(market.confirmInstall(labTicket, new AbortController().signal)).rejects.toMatchObject({ code: 'PLUGIN_MARKET_DISPOSED' })
    const after = existsSync(stateFile) ? statSync(stateFile).mtimeMs : 0
    expect(after).toBe(before)
  })
})
