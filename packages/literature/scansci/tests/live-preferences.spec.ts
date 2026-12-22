import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import type { ToolDefinition } from '@deepseek-ai/dsh-tools'
import * as workspace from '@werden-science/dsh-workspace'
import { expect, it } from 'vitest'
import { createDownloader, defaults } from '../src/download.ts'
import * as scansci from '../src/index.ts'
import { resetScansciPythonCache, resolveScansciPython } from '../src/python-resolver.ts'

it('reads pythonCommand and scholarMailto dynamically from workspace preferences', async () => {
  const root = mkdtempSync(join(tmpdir(), 'scansci-live-prefs-'))
  const ctx = new Context()
  try {
    await ctx.plugin(workspace, { dataRoot: root }).await()
    const ws = ctx.werdenWorkspace
    const topic = ws.upsertTopic({
      id: 'topic-scansci-live',
      slug: 'scansci-live',
      title: 'ScanSci Live Prefs',
      phase: 'literature',
      updatedAt: Date.now(),
    })
    ws.preferences.putPreferences({
      pythonCommand: '/opt/custom/bin/python3',
      scholarMailto: 'bob@lab.edu',
    })

    let seenPython = ''
    let seenEmail: string | undefined
    const download = createDownloader(
      ctx,
      { pythonCommand: 'python', timeoutMs: 5_000, importDirectory: '' },
      async (req, pythonCmd) => {
        seenPython = pythonCmd
        seenEmail = req.openAccess?.email
        throw new Error('STOP_AFTER_CAPTURE')
      },
    )

    await download('10.1000/test-doi', defaults, topic.id, new AbortController().signal)
    expect(seenPython).toBe('/opt/custom/bin/python3')
    expect(seenEmail).toBe('bob@lab.edu')
  } finally {
    await ctx.fiber.dispose()
    rmSync(root, { recursive: true, force: true })
  }
}, 20_000)

it('reads institutional access settings dynamically from workspace preferences and exposes searchSchools service', async () => {
  const root = mkdtempSync(join(tmpdir(), 'scansci-inst-prefs-'))
  const ctx = new Context()
  let tools: ToolDefinition[] = []
  ctx.provide('werdenAgents', {
    registerSpecialistDomain: (d: { tools: ToolDefinition[] }) => {
      tools = d.tools
      return () => {
        tools = []
      }
    },
  } as never)
  try {
    await ctx.plugin(workspace, { dataRoot: root }).await()
    const ws = ctx.werdenWorkspace
    ws.upsertTopic({ id: 't-inst', slug: 't-inst', title: 'Inst Test', phase: 'surveying', updatedAt: 0 })
    ws.bindSession({ sessionId: 's-inst', topicId: 't-inst', presetId: 'werden-literature', title: 's-inst' })
    const paper = ws.paperCatalog.import(
      {
        source: 'crossref',
        sourceId: '10.1000/inst',
        title: 'Institutional Paper',
        authors: [],
        doi: '10.1000/inst',
        arxiv: null,
        pmid: null,
        url: 'https://doi.org/10.1000/inst',
        year: 2025,
      },
      't-inst',
    )

    const fiber = ctx.plugin(scansci, {
      pythonCommand: 'python',
      unpaywallEmail: '',
      timeoutMs: 15_000,
      importDirectory: root,
      institutionMethod: 'carsi',
      institutionEntry: '',
      allowInteractive: false,
    })
    await fiber.await()

    const svc = ctx.get('werdenScansci') as {
      searchSchools?: (q: string, offset: number, signal: AbortSignal) => Promise<{ schools: Array<{ schoolId: string; entryUrl: string }>; total: number }>
      queueFulltext?: (paperIds: readonly string[], topicId: string, signal: AbortSignal) => Promise<{ jobId: string; total: number; status: string }>
    }
    expect(typeof svc?.searchSchools).toBe('function')
    expect(typeof svc?.queueFulltext).toBe('function')
    const hit = await svc.searchSchools!('清华大学', 0, new AbortController().signal)
    expect(hit.schools).toEqual([{ schoolId: '清华大学', entryUrl: 'https://webvpn.tsinghua.edu.cn/' }])

    const tool = tools[0]!
    const exec = { agent: { id: 's-inst' }, signal: new AbortController().signal } as Parameters<typeof tool.execute>[1]

    // Initially allowInteractive is false, so interactive download is rejected
    await expect(
      tool.execute({ action: 'download', paperId: paper.paperId, platform: 'carsi', interactive: true }, exec),
    ).rejects.toThrow(/交互采集须由管理员启用/)

    // Configuring WebVPN + schoolId in preferences dynamically resolves the pinned WebVPN login route
    // even with pythonCommand left completely blank (auto-discovered Python 3.11+).
    resetScansciPythonCache()
    const autoPy = await resolveScansciPython(undefined, 'python', false)
    expect(autoPy.length).toBeGreaterThan(0)

    ws.preferences.putPreferences({
      institutionMethod: 'webvpn',
      institutionSchoolId: '清华大学',
      institutionAllowInteractive: true,
    })
    const webvpnLogin = await tool.execute({ action: 'login' }, exec)
    expect(webvpnLogin).toMatchObject({
      status: 'action_required',
      routes: expect.arrayContaining([expect.objectContaining({ platform: 'webvpn', url: 'https://webvpn.tsinghua.edu.cn/' })]),
    })

    // Switching to EZproxy in preferences dynamically resolves the configured university EZproxy route
    ws.preferences.putPreferences({
      institutionMethod: 'ezproxy',
      institutionEntry: 'https://ezproxy.pku.edu.cn/login',
    })
    const ezproxyLogin = await tool.execute({ action: 'login', platform: 'ezproxy' }, exec)
    expect(ezproxyLogin).toMatchObject({
      status: 'action_required',
      routes: [{ platform: 'ezproxy', url: 'https://ezproxy.pku.edu.cn/login' }],
    })

    // Switching back to CARSI allows interactive download without explicit platform arg (defaults to effMethod='carsi')
    ws.preferences.putPreferences({
      institutionMethod: 'carsi',
      institutionAllowInteractive: true,
    })
    const preAborted = new AbortController()
    const carsiValidationTask = tool.execute(
      { action: 'download', paperId: paper.paperId, interactive: true },
      { agent: { id: 's-inst' }, signal: AbortSignal.abort(new DOMException('test-abort', 'AbortError')) } as Parameters<typeof tool.execute>[1],
    )
    void preAborted
    await expect(carsiValidationTask).rejects.toMatchObject({ name: 'AbortError' })

    await fiber.dispose()
    expect(ctx.get('werdenScansci')).toBeUndefined()
  } finally {
    await ctx.fiber.dispose()
    rmSync(root, { recursive: true, force: true })
  }
}, 30_000)
