import { Context } from '@deepseek-ai/cordis'
import { createHash } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'
import * as workspace from '@werden-science/dsh-workspace'
import * as pluginMarket from '@werden-science/dsh-plugin-market'
import { hubOperation } from '../src/hub-operations.ts'
import { clearPackagePreviews } from '../src/package-operations.ts'

const roots: Array<{ ctx: Context; root: string }> = []
afterEach(async () => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
  for (const item of roots.splice(0)) {
    await item.ctx.fiber.dispose()
    rmSync(item.root, { recursive: true, force: true })
  }
})

const calcManifest = {
  schemaVersion: 'werden-plugin.v2', id: 'community/lab/calc', name: 'Calc', version: '1.0.0',
  publisher: { id: 'lab', displayName: 'Lab' }, license: 'MIT', description: 'Pinned calculator bundle',
  compatibility: { dsh: '>=0.2.2-rc.5 <0.3.0-0' },
  source: { type: 'npm', package: '@lab/calc', url: 'https://www.npmjs.com/package/@lab/calc' },
  permissions: { network: 'none', subprocess: false, credentials: [] }, provenance: { source: 'local' },
  runtime: 'dsh-bundle', install: { packageName: '@lab/calc', spec: '@lab/calc@1.0.0' },
  tools: ['calc_eval', 'calc_convert', 'calc_date'], setup: { credentials: [] },
}
const calcV1 = {
  schemaVersion: 'werden-plugin.v1', id: 'community/lab/exporter', name: 'Exporter', version: '1.0.0',
  publisher: { id: 'lab', displayName: 'Lab' }, license: 'MIT', description: 'Export plugin metadata',
  compatibility: { dsh: '>=0.2.2-rc.5 <0.3.0-0' },
  source: { type: 'npm', package: '@lab/exporter', url: 'https://www.npmjs.com/package/@lab/exporter' },
  permissions: { network: 'none', subprocess: false, credentials: [] }, provenance: { source: 'local' },
}

function hash(bytes: Buffer) { return createHash('sha256').update(bytes).digest('hex') }
function pluginItem(manifest: object) {
  const bytes = Buffer.from(JSON.stringify(manifest))
  return {
    bytes,
    item: {
      kind: 'plugin', id: (manifest as { id: string }).id, version: '1.0.0',
      name: (manifest as { name: string }).name, description: (manifest as { description: string }).description,
      license: 'MIT', publisher: 'Lab', sha256: hash(bytes), bytes: bytes.length,
      path: `packages/lab/${(manifest as { id: string }).id.split('/')[2]}/1.0.0/plugin.werden-plugin.json`,
    },
  }
}

async function isolate(withMarket = true) {
  const ctx = new Context()
  const root = mkdtempSync(join(tmpdir(), 'ws-plugin-routes-'))
  roots.push({ ctx, root })
  await ctx.plugin(workspace, { dataRoot: root }).await()
  const manager = {
    inspect: vi.fn(async () => ({ accepted: true, bundle: true })),
    installBundle: vi.fn(async () => ({ application: 'applied', changed: true })),
    listBundles: vi.fn(async () => [{ name: '@lab/calc', installed: true, enabled: true }]),
    listPlugins: vi.fn(async () => [{ entryId: 'include:lab-calc', moduleName: '@lab/calc', enabled: true, fiberPhase: 'active' }]),
    removeBundle: vi.fn(), setBundleEnabled: vi.fn(), setPluginEnabled: vi.fn(),
  }
  ctx.provide('pluginManager', manager)
  if (withMarket) await ctx.plugin(pluginMarket).await()
  const deps: Record<string, unknown> = {
    werdenWorkspace: ctx.werdenWorkspace,
    werdenPluginMarket: withMarket ? ctx.werdenPluginMarket : undefined,
    pluginManager: manager,
  }
  const bridge = { get: (key: string) => deps[key] } as unknown as Context
  return { ctx, bridge, manager, root }
}

it('recognizes v2 upload-preview and issues a confirm ticket only for installable v2', async () => {
  const a = await isolate()
  const signal = new AbortController().signal
  const v2 = await hubOperation(a.bridge, 'plugins/upload-preview', { content: JSON.stringify(calcManifest) }, signal) as { canInstall: boolean; canConfirm: boolean }
  expect(v2).toMatchObject({ canConfirm: true, canInstall: true })
  const v1 = await hubOperation(a.bridge, 'plugins/upload-preview', { content: JSON.stringify(calcV1) }, signal) as { canInstall: boolean }
  expect(v1.canInstall).toBe(false)

  const remote = pluginItem(calcManifest)
  vi.stubGlobal('fetch', vi.fn(async (url: string) => url.endsWith('registry.json')
    ? Response.json({ schemaVersion: 2, items: [remote.item] })
    : new Response(remote.bytes)))
  const preview = await hubOperation(a.bridge, 'plugins/preview', { id: remote.item.id, version: remote.item.version, sha256: remote.item.sha256 }, signal) as { previewToken?: string; canInstall: boolean }
  expect(preview.canInstall).toBe(true)
  expect(preview.previewToken).toBeTruthy()
})

it('requires a consumed v2 ticket and rejects confirm replay with 410 IMPORT_PREVIEW_EXPIRED', async () => {
  const a = await isolate()
  const signal = new AbortController().signal
  const remote = pluginItem(calcManifest)
  vi.stubGlobal('fetch', vi.fn(async (url: string) => url.endsWith('registry.json')
    ? Response.json({ schemaVersion: 2, items: [remote.item] })
    : new Response(remote.bytes)))
  const preview = await hubOperation(a.bridge, 'plugins/preview', { id: remote.item.id, version: remote.item.version, sha256: remote.item.sha256 }, signal) as { previewToken: string }
  await expect(hubOperation(a.bridge, 'plugins/confirm-install', { previewToken: preview.previewToken, reviewed: false }, signal))
    .rejects.toMatchObject({ code: 'REVIEW_REQUIRED' })
  const installed = await hubOperation(a.bridge, 'plugins/confirm-install', { previewToken: preview.previewToken, reviewed: true }, signal) as { status: string }
  expect(installed.status).toBe('ready')
  await expect(hubOperation(a.bridge, 'plugins/confirm-install', { previewToken: preview.previewToken, reviewed: true }, signal))
    .rejects.toMatchObject({ status: 410, code: 'IMPORT_PREVIEW_EXPIRED' })
})

it('clears preview tickets on dispose and reports degraded status when the orchestrator is missing', async () => {
  const a = await isolate()
  const signal = new AbortController().signal
  const remote = pluginItem(calcManifest)
  vi.stubGlobal('fetch', vi.fn(async (url: string) => url.endsWith('registry.json')
    ? Response.json({ schemaVersion: 2, items: [remote.item] })
    : new Response(remote.bytes)))
  const preview = await hubOperation(a.bridge, 'plugins/preview', { id: remote.item.id, version: remote.item.version, sha256: remote.item.sha256 }, signal) as { previewToken: string }
  clearPackagePreviews(a.bridge)
  await expect(hubOperation(a.bridge, 'plugins/confirm-install', { previewToken: preview.previewToken, reviewed: true }, signal))
    .rejects.toMatchObject({ status: 410, code: 'IMPORT_PREVIEW_EXPIRED' })

  const missing = await isolate(false)
  const status = await hubOperation(missing.bridge, 'plugins/status', {}, signal) as { degraded: boolean; reason: string }
  expect(status).toMatchObject({ degraded: true, reason: '插件市场编排器不可用' })
})
