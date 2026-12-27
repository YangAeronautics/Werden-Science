import { listenFetchSafeServer } from '../../../../scripts/test-support/fetch-safe-ports.ts'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import type { BridgeRuntimeBootstrapStatus } from '@werden-science/dsh-contracts'
import * as agents from '@werden-science/dsh-agents'
import * as workspace from '@werden-science/dsh-workspace'
import { expect, it } from 'vitest'
import * as bridge from '../src/index.ts'
import type { RuntimeBootstrapRunners } from '../src/runtime-bootstrap.ts'

async function pollUntilIdle(req: (route: string, init?: RequestInit) => Promise<Response>): Promise<BridgeRuntimeBootstrapStatus> {
  for (let i = 0; i < 40; i++) {
    const status = (await (await req('runtime/bootstrap')).json()) as BridgeRuntimeBootstrapStatus
    if (!status.running && status.lastRunAt !== null) return status
    await new Promise(r => setTimeout(r, 15))
  }
  throw new Error('runtime/bootstrap did not settle in time')
}

it('scans local runtimes first, auto-downloads missing tools & weights, auto-matches profile school, and disposes cleanly', async () => {
  const root = mkdtempSync(join(tmpdir(), 'bridge-runtime-bootstrap-'))
  const ctx = new Context()
  let handler: ((req: IncomingMessage, res: ServerResponse) => Promise<void>) | undefined
  const server = createServer((req, res) => (handler ? void handler(req, res) : res.writeHead(404).end()))
  await listenFetchSafeServer(server)
  const req = (route: string, init: RequestInit = {}) =>
    fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}/werden/api/${route}`, {
      ...init,
      headers: {
        cookie: 'owner',
        ...(init.body ? { 'content-type': 'application/json' } : {}),
      },
    })

  let digupWeightsDownloaded = false
  let tavottoProvisioned = false

  ctx.provide('workspaceRegistry', {} as never)
  ctx.provide('webServer', {
    register: (r: { handler: typeof handler }) => {
      handler = r.handler
      return () => {
        handler = undefined
      }
    },
  } as never)
  ctx.provide('connection', {
    fetch: { register: () => () => {} },
    admit: () => ({ peer: { principal: { kind: 'owner' }, signal: new AbortController().signal } }),
  } as never)
  ctx.provide('sessionController', {
    state: async () => ({ running: false }),
    events: async () => ({ records: [], hasMore: false }),
  } as never)
  ctx.provide('werdenScansci' as never, {
    fetchFulltext: async () => ({ paperId: '', bytes: 0, sha256: '', degraded: true, reason: '' }),
    searchSchools: async () => ({
      schools: [
        { schoolId: '清华大学', entryUrl: 'https://webvpn.tsinghua.edu.cn/' },
        { schoolId: '北京航空航天大学', entryUrl: 'https://e.buaa.edu.cn/' },
      ],
      total: 2,
      offset: 0,
      nextOffset: -1,
    }),
  } as never)
  ctx.provide('werdenFigureStudio' as never, {
    status: async () => ({
      installed: tavottoProvisioned,
      version: tavottoProvisioned ? '0.21.3' : null,
      command: tavottoProvisioned ? '/managed/tavotto' : null,
      degraded: !tavottoProvisioned,
      reason: tavottoProvisioned ? '' : 'missing',
    }),
    provision: async () => {
      tavottoProvisioned = true
      return { installed: true, version: '0.21.3', command: '/managed/tavotto', degraded: false, reason: '' }
    },
  } as never)
  ctx.provide('werdenRetriever' as never, {
    status: async () => ({
      tier: digupWeightsDownloaded ? 'R2' : 'R0',
      degraded: !digupWeightsDownloaded,
      packages: [
        { id: 'text', state: digupWeightsDownloaded ? 'ready' : 'missing', bytes: 0, total: 100 },
        { id: 'media', state: digupWeightsDownloaded ? 'ready' : 'missing', bytes: 0, total: 200 },
      ],
    }),
    download: async (opts: { source: string }) => {
      expect(opts.source).toBe('mirror')
      digupWeightsDownloaded = true
      return { degraded: false, reason: null }
    },
  } as never)

  const runners: RuntimeBootstrapRunners = {
    python: async (_dir, _cfg, auto) =>
      auto
        ? { path: '/managed/python-env/bin/python', summary: '已自动补齐 Python 3.11+（PDF 裁图 & 系统浏览器驱动）', detail: 'ok', downloaded: true }
        : { path: '/usr/bin/python3.12', summary: '已发现 Python 3.11+（缺少 PDF 裁图或系统浏览器驱动包）', detail: 'missing pkg', downloaded: false },
    digupBinary: async (_dir, _cfg, auto) =>
      auto ? { path: '/managed/digup/digup', downloaded: true, detail: '/managed/digup/digup' } : { path: null, downloaded: false, detail: 'missing' },
    npmCli: async (_dir, name, _spec, _cfg, auto) =>
      name === 'claude'
        ? { path: '/usr/local/bin/claude', downloaded: false, detail: '/usr/local/bin/claude' }
        : auto
          ? { path: '/managed/npm-cli/bin/codex', downloaded: true, detail: '/managed/npm-cli/bin/codex' }
          : { path: null, downloaded: false, detail: 'missing' },
    lean: async (_dir, _cfg, auto) =>
      auto ? { path: '/managed/elan/bin/lake', downloaded: true, detail: '/managed/elan/bin/lake' } : { path: null, downloaded: false, detail: 'missing' },
  }

  try {
    await ctx.plugin(workspace, { dataRoot: root }).await()
    await ctx.plugin(agents).await()
    ctx.werdenWorkspace.preferences.putProfile({
      name: '研究者',
      role: '博士研究生',
      headline: '',
      interests: [],
      institution: '北京航空航天大学 · 气动热力学实验室',
    })

    const fiber = ctx.plugin(bridge, { runtimeBootstrapRunners: runners })
    await fiber.await()

    const initial = (await (await req('runtime/bootstrap')).json()) as BridgeRuntimeBootstrapStatus
    expect(initial.running).toBe(false)
    expect(initial.autoDownload).toBe(true)
    expect(initial.items).toHaveLength(7)

    expect((await req('runtime/bootstrap', { method: 'PUT', body: '{}' })).status).toBe(405)
    expect((await req('runtime/bootstrap', { method: 'POST', body: JSON.stringify({ autoDownload: 'yes' }) })).status).toBe(400)
    expect((await req('runtime/bootstrap', { method: 'POST', body: JSON.stringify({ only: ['invalid'] }) })).status).toBe(400)

    const started = await req('runtime/bootstrap', { method: 'POST', body: JSON.stringify({ autoDownload: true }) })
    expect(started.status).toBe(200)

    const settled = await pollUntilIdle(req)
    expect(settled.items.filter(item => item.id !== 'lean').every(item => item.state === 'ready')).toBe(true)
    expect(settled.items.find(item => item.id === 'lean')?.state).toBe('degraded')
    expect(digupWeightsDownloaded).toBe(true)
    expect(tavottoProvisioned).toBe(true)

    const prefsAfterStartup = ctx.werdenWorkspace.preferences.getPreferences()
    expect(prefsAfterStartup.leanCommand).toBeUndefined()
    expect(prefsAfterStartup).toMatchObject({
      pythonCommand: '/managed/python-env/bin/python',
      digupCommand: '/managed/digup/digup',
      claudeExecutable: '/usr/local/bin/claude',
      codexExecutable: '/managed/npm-cli/bin/codex',
      institutionMethod: 'webvpn',
      institutionSchoolId: '北京航空航天大学',
    })

    // Explicit on-demand install for Lean 4
    const leanStarted = await req('runtime/bootstrap', {
      method: 'POST',
      body: JSON.stringify({ autoDownload: true, only: ['lean'] }),
    })
    expect(leanStarted.status).toBe(200)
    const leanSettled = await pollUntilIdle(req)
    expect(leanSettled.items.every(item => item.state === 'ready')).toBe(true)
    expect(ctx.werdenWorkspace.preferences.getPreferences().leanCommand).toBe('/managed/elan/bin/lake')

    await fiber.dispose()
    expect(handler).toBeUndefined()
  } finally {
    await new Promise<void>(resolve => server.close(() => resolve()))
    await ctx.fiber.dispose()
    rmSync(root, { recursive: true, force: true })
  }
})
