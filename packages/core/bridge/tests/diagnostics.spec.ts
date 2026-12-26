import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import * as agents from '@werden-science/dsh-agents'
import * as workspace from '@werden-science/dsh-workspace'
import {
  DSH_DECLARED_RANGE,
  DSH_UNVERIFIED_NOTICE,
  DSH_VERIFIED_LABEL,
  DSH_VERIFIED_RANGE,
  DSH_VERIFIED_VERSIONS,
} from '@werden-science/dsh-contracts'
import { expect, it, vi } from 'vitest'
import * as bridge from '../src/index.ts'

it('reports only the display location of an isolated real root, its schema version and the engines actually loaded', async () => {
  const root = mkdtempSync(join(tmpdir(), 'diagnostics-route-'))
  const ctx = new Context()
  let catalogModels: Array<{ id: string; name: string; inputModalities?: string[] }> = [
    { id: 'deepseek-chat', name: 'DeepSeek Chat' },
  ]
  let handler: ((req: IncomingMessage, res: ServerResponse) => Promise<void>) | undefined
  const server = createServer((req, res) => handler ? void handler(req, res) : res.writeHead(404).end())
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  const request = (route: string, owner = true) => fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}/werden/api/${route}`, {
    headers: { cookie: owner ? 'owner' : '' },
  })
  ctx.provide('workspaceRegistry', {} as never)
  ctx.provide('webServer', { register: (r: { handler: typeof handler }) => { handler = r.handler; return () => { handler = undefined } } } as never)
  ctx.provide('connection', {
    fetch: { register: () => () => {} },
    admit: (req: IncomingMessage) => req.headers.cookie === 'owner'
      ? { peer: { principal: { kind: 'owner' }, signal: new AbortController().signal } }
      : { rejection: 401 },
  } as never)
  ctx.provide('sessionController', {
    state: async () => ({ running: false }),
    events: async () => ({ records: [], hasMore: false }),
    modelCatalog: async () => ({
      default: { provider: 'deepseek-official', model: 'deepseek-chat' },
      routableProviders: ['deepseek-official'],
      groups: [{ id: 'deepseek-official', name: 'DeepSeek', models: catalogModels }],
      failures: [],
    }),
  } as never)
  try {
    await ctx.plugin(workspace, { dataRoot: root }).await()
    await ctx.plugin(agents).await()
    const fiber = ctx.plugin(bridge)
    await fiber.await()

    expect((await request('diagnostics', false)).status).toBe(401)

    const first = await (await request('diagnostics')).json() as Record<string, unknown>
    const checksOf = (value: Record<string, unknown>) => value.checks as Array<Record<string, unknown>>
    expect(ctx.werdenWorkspace.dataRoot).toBe(root)
    expect(first.storageRoot).toBe('$DATA_ROOT')
    expect(first.storageRoot).toBe((await (await request('storage/locations')).json()).workspace)
    expect(checksOf(first).find(check => check.id === 'workspace')?.details).toContain(`事实账本：${workspace.SCIENCE_LAYOUT.database}`)
    expect(JSON.stringify(first)).not.toContain('diagnostics-route-')
    expect(first.schemaVersion).toBe(workspace.WORKSPACE_SCHEMA_VERSION)
    expect(first.layoutVersion).toBe(workspace.SCIENCE_LAYOUT_VERSION)
    expect(first.index).toEqual({ figures: 0, texts: 0 })
    expect(first.components).toEqual(['workspace', 'bridge', 'agents'])
    expect(checksOf(first).map(check => check.id)).toEqual(['workspace', 'dsh', 'model', 'mineru', 'vision', 'latex'])
    expect(first.dsh).toMatchObject({
      declaredRange: DSH_DECLARED_RANGE,
      verifiedRange: DSH_VERIFIED_RANGE,
      verifiedLabel: DSH_VERIFIED_LABEL,
      verifiedVersions: DSH_VERIFIED_VERSIONS,
    })
    const dshRow = checksOf(first).find(check => check.id === 'dsh')!
    expect(dshRow.details).toEqual(expect.arrayContaining([
      expect.stringContaining('当前 DSH 版本：'),
      `已验证范围：${DSH_VERIFIED_LABEL}（${DSH_VERIFIED_RANGE}）`,
      `声明兼容范围：${DSH_DECLARED_RANGE}`,
    ]))
    expect(checksOf(first).find(check => check.id === 'workspace')).toMatchObject({ status: 'ready' })
    expect(checksOf(first).find(check => check.id === 'model')).toMatchObject({ status: 'ready', summary: '可用模型 1 个' })
    // No credentials service and no configured CLI: MinerU and vision must be honest about degrading.
    expect(checksOf(first).find(check => check.id === 'mineru')).toMatchObject({ status: 'missing' })
    expect(checksOf(first).find(check => check.id === 'vision')).toMatchObject({ status: 'missing' })
    expect(first.degraded).toBe(true)
    expect(String(first.reason)).toContain('MinerU')

    // Declared-but-unverified version (0.3.0): load is allowed, diagnostics surface the non-blocking notice and ranges.
    const previousDshVersion = process.env.WERDEN_DSH_VERSION
    process.env.WERDEN_DSH_VERSION = '0.3.0'
    try {
      const unverified = await (await request('diagnostics')).json() as Record<string, unknown>
      expect(unverified.dsh).toMatchObject({
        status: 'unverified',
        version: '0.3.0',
        verifiedLabel: DSH_VERIFIED_LABEL,
        notice: DSH_UNVERIFIED_NOTICE,
      })
      const row = checksOf(unverified).find(check => check.id === 'dsh')!
      expect(row).toMatchObject({ status: 'missing', detail: expect.stringContaining(DSH_UNVERIFIED_NOTICE) })
      expect(row.details).toEqual(expect.arrayContaining([
        '当前 DSH 版本：0.3.0',
        `已验证范围：${DSH_VERIFIED_LABEL}（${DSH_VERIFIED_RANGE}）`,
      ]))
    } finally {
      if (previousDshVersion === undefined) delete process.env.WERDEN_DSH_VERSION
      else process.env.WERDEN_DSH_VERSION = previousDshVersion
    }

    const diagnostic = async (id: string) => checksOf(await (await request('diagnostics')).json()).find(check => check.id === id)
    const testMineru = vi.fn()
    const mineruTestStatus = vi.fn(async (): Promise<unknown> => undefined)
    const describe = vi.fn(async () => ({ configured: true, source: 'env', masked: 'private-credential' }))
    ctx.provide('credentials', { describe } as never)
    ctx.provide('werdenLiterature' as never, { testMineru, mineruTestStatus } as never)
    expect(await diagnostic('mineru')).toMatchObject({ status: 'missing', summary: '密钥已配置，云端解析未验证' })
    expect(await diagnostic('vision')).toMatchObject({
      status: 'missing', summary: '未找到可用的 DSH 多模态模型', action: { id: 'return-dsh' },
    })
    // Adding an image-input model to the DSH host catalog makes multimodal figure reading ready;
    // plugin credential presence plays no part.
    catalogModels = [
      { id: 'deepseek-chat', name: 'DeepSeek Chat' },
      { id: 'deepseek-multimodal', name: 'DeepSeek Multimodal', inputModalities: ['text', 'image'] },
    ]
    expect(await diagnostic('vision')).toMatchObject({
      status: 'ready',
      summary: expect.stringContaining('使用 DSH 多模态模型'),
      details: expect.arrayContaining([expect.stringContaining('deepseek-official/deepseek-multimodal')]),
    })
    catalogModels = [{ id: 'deepseek-chat', name: 'DeepSeek Chat' }]
    const checkedAt = 1_700_000_000_000
    mineruTestStatus.mockResolvedValueOnce({ verified: false, reason: 'MINERU_AUTH', checkedAt })
    const auth = await diagnostic('mineru')
    expect(auth).toMatchObject({ status: 'failed', summary: 'MINERU_AUTH', action: { id: 'open-engines' },
      detail: expect.stringContaining('API Token'), details: expect.arrayContaining([expect.stringContaining('启动环境')]) })
    expect(JSON.stringify(auth)).not.toContain('private-credential')
    describe.mockResolvedValueOnce({ configured: true, source: 'private-credential', masked: 'private-credential' })
    expect(JSON.stringify(await diagnostic('mineru'))).not.toContain('private-credential')
    for (const reason of ['MINERU_CREDENTIAL_UNAVAILABLE', 'MINERU_CREDENTIAL_INVALID']) {
      mineruTestStatus.mockResolvedValueOnce({ verified: false, reason, checkedAt })
      expect(await diagnostic('mineru')).toMatchObject({ status: 'failed', summary: reason, detail: expect.stringContaining('请') })
    }
    mineruTestStatus.mockResolvedValueOnce({ verified: false, reason: 'private-credential', checkedAt })
    expect(await diagnostic('mineru')).toMatchObject({ status: 'failed', summary: 'MinerU 测试失败' })
    mineruTestStatus.mockResolvedValueOnce({ verified: true, reason: null, checkedAt })
    expect(await diagnostic('mineru')).toMatchObject({ status: 'failed' }) // No layout receipt.
    mineruTestStatus.mockResolvedValueOnce({ verified: true, degraded: false, reason: null, checkedAt, extractor: 'mineru-precise', blockCount: 1 })
    expect(await diagnostic('mineru')).toMatchObject({ status: 'ready', details: expect.arrayContaining([`最近测试：${new Date(checkedAt).toISOString()}`]) })
    expect(await diagnostic('mineru')).toMatchObject({ status: 'missing' })
    mineruTestStatus.mockRejectedValueOnce(new Error('private-credential'))
    expect(await diagnostic('mineru')).toMatchObject({ status: 'failed', summary: '无法读取验证结果' })
    expect(testMineru).not.toHaveBeenCalled()

    // Optional engines appear only once they are loaded, and never as fake successes.
    ctx.provide('werdenRetriever' as never, ({
      status: () => ({ tier: 'R0', mode: 'keyword', degraded: true, reason: 'weights missing', indexedFigures: 0, indexedTexts: 7 }),
    }) as never)
    ctx.provide('werdenFigureStudio' as never, ({
      status: () => ({ state: 'stopped', installed: false, version: null, degraded: false, reason: '尚未启动', installSpec: 'tavotto[worker]==1.2.3' }),
    }) as never)
    ctx.provide('werdenMath' as never, ({ verifierOptions: { leanCommand: '', lakeProjectDir: '' } }) as never)

    const second = await (await request('diagnostics')).json() as Record<string, unknown>
    expect(second.index).toEqual({figures:0,texts:7})
    expect(second.components).toEqual(['workspace', 'bridge', 'agents', 'literature', 'digup', 'figure-studio', 'math'])
    expect(checksOf(second).map(check => check.id)).toEqual(['workspace', 'dsh', 'model', 'mineru', 'vision', 'latex', 'digup', 'tavotto', 'math'])
    expect(checksOf(second).find(check => check.id === 'digup')).toMatchObject({ status: 'missing', action: { id: 'open-engines' } })
    expect(JSON.stringify(second)).not.toContain('weights missing')
    expect(checksOf(second).find(check => check.id === 'tavotto')).toMatchObject({ status: 'missing' })
    expect(checksOf(second).find(check => check.id === 'math')).toMatchObject({
      status: 'missing', summary: '未配置 Tier 3', detail: expect.stringContaining('诊断不启动 Lean 或 Lake'),
    })

    const prefs = await fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}/werden/api/preferences`, {
      method: 'PUT', headers: { cookie: 'owner', 'content-type': 'application/json' },
      body: JSON.stringify({ claudeExecutable: 'claude', codexExecutable: 'codex.exe' }),
    })
    expect(prefs.status).toBe(200)
    expect(await diagnostic('external-cli')).toMatchObject({
      status: 'missing', summary: 'Claude Code、Codex CLI 已配置，尚未验证',
      details: expect.arrayContaining([
        expect.stringContaining('claude（命令名，尚未验证能否从 PATH 解析）'),
        expect.stringContaining('codex.exe（命令名，尚未验证能否从 PATH 解析）'),
      ]),
    })

    await fiber.dispose()
    expect(handler).toBeUndefined()
  } finally {
    await new Promise<void>(resolve => server.close(() => resolve()))
    await ctx.fiber.dispose()
    rmSync(root, { recursive: true, force: true })
  }
})

it('keeps the diagnostics route read-only and survives an unavailable model catalog', async () => {
  const root = mkdtempSync(join(tmpdir(), 'diagnostics-model-'))
  const ctx = new Context()
  let handler: ((req: IncomingMessage, res: ServerResponse) => Promise<void>) | undefined
  const server = createServer((req, res) => handler ? void handler(req, res) : res.writeHead(404).end())
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  const request = (method: string) => fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}/werden/api/diagnostics`, {
    method, headers: { cookie: 'owner' },
  })
  ctx.provide('workspaceRegistry', {} as never)
  ctx.provide('webServer', { register: (r: { handler: typeof handler }) => { handler = r.handler; return () => { handler = undefined } } } as never)
  ctx.provide('connection', {
    fetch: { register: () => () => {} },
    admit: () => ({ peer: { principal: { kind: 'owner' }, signal: new AbortController().signal } }),
  } as never)
  ctx.provide('sessionController', {
    state: async () => ({ running: false }),
    events: async () => ({ records: [], hasMore: false }),
    modelCatalog: async () => { throw new Error('host catalog offline') },
  } as never)
  try {
    await ctx.plugin(workspace, { dataRoot: root }).await()
    await ctx.plugin(agents).await()
    const fiber = ctx.plugin(bridge)
    await fiber.await()
    expect((await request('POST')).status).toBe(405)
    const body = await (await request('GET')).json() as Record<string, unknown>
    const model = (body.checks as Array<Record<string, unknown>>).find(check => check.id === 'model')
    expect(model).toMatchObject({ status: 'failed', action: { id: 'return-dsh' } })
    expect(JSON.stringify(body)).not.toContain('    at ')
    await fiber.dispose()
  } finally {
    await new Promise<void>(resolve => server.close(() => resolve()))
    await ctx.fiber.dispose()
    rmSync(root, { recursive: true, force: true })
  }
})

it('recognizes a persisted verified mineru-precise parse after restart while still honoring failed live probes', async () => {
  const root = mkdtempSync(join(tmpdir(), 'diagnostics-mineru-history-'))
  const ctx = new Context()
  let handler: ((req: IncomingMessage, res: ServerResponse) => Promise<void>) | undefined
  const server = createServer((req, res) => handler ? void handler(req, res) : res.writeHead(404).end())
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  const request = () => fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}/werden/api/diagnostics`, {
    headers: { cookie: 'owner' },
  })
  ctx.provide('workspaceRegistry', {} as never)
  ctx.provide('webServer', { register: (r: { handler: typeof handler }) => { handler = r.handler; return () => { handler = undefined } } } as never)
  ctx.provide('connection', {
    fetch: { register: () => () => {} },
    admit: () => ({ peer: { principal: { kind: 'owner' }, signal: new AbortController().signal } }),
  } as never)
  ctx.provide('sessionController', {
    state: async () => ({ running: false }),
    events: async () => ({ records: [], hasMore: false }),
    modelCatalog: async () => ({
      default: { provider: 'deepseek-official', model: 'deepseek-chat' },
      routableProviders: ['deepseek-official'],
      groups: [{ id: 'deepseek-official', name: 'DeepSeek', models: [{ id: 'deepseek-chat', name: 'DeepSeek Chat' }] }],
      failures: [],
    }),
  } as never)
  const describe = vi.fn(async () => ({ configured: true, source: 'file' }))
  const mineruTestStatus = vi.fn(async (): Promise<unknown> => undefined)
  ctx.provide('credentials', { describe } as never)
  ctx.provide('werdenLiterature' as never, { mineruTestStatus } as never)
  try {
    await ctx.plugin(workspace, { dataRoot: root }).await()
    await ctx.plugin(agents).await()
    const fiber = ctx.plugin(bridge)
    await fiber.await()

    const ws = ctx.werdenWorkspace
    ws.upsertTopic({ id: 't1', slug: 't1', title: 'T1', phase: 'surveying', updatedAt: 1 })
    const paper = ws.paperCatalog.import({
      source: 'arxiv', sourceId: '2501.00001', title: 'Verified MinerU Paper',
      authors: ['A'], year: 2025, doi: null, arxiv: '2501.00001', pmid: null, url: '',
    }, 't1')
    const sha = 'b'.repeat(64)
    ws.evidence.saveParse({
      paperId: paper.paperId,
      parseId: 'parse-mineru-1',
      quality: 'layout',
      sourceSha256: sha,
      extractor: 'mineru-precise',
      blocks: [{ text: 'Verified MinerU layout block.', page: 1, bbox: [0, 0, 100, 100], kind: 'text' }],
    })
    ws.materialIngest.enqueue({
      sourceId: paper.paperId, sourceKind: 'paper', blobSha256: sha, fileExt: '.pdf', byteSize: 512, title: paper.title,
    })
    ws.materialIngest.claim()
    ws.materialIngest.stageDone(paper.paperId, 'parsing', { extractor: 'mineru-precise', parseId: 'parse-mineru-1' }, sha)

    const mineruCheck = async () => ((await (await request()).json()).checks as Array<Record<string, unknown>>).find(c => c.id === 'mineru')
    // 1. After restart (mineruTestStatus === undefined) with configured key + verified parse -> ready
    expect(await mineruCheck()).toMatchObject({ status: 'ready', summary: expect.stringContaining('历史解析记录') })

    // 2. Live failed probe still overrides historical parse
    mineruTestStatus.mockResolvedValueOnce({ verified: false, reason: 'MINERU_AUTH', checkedAt: Date.now() })
    expect(await mineruCheck()).toMatchObject({ status: 'failed', summary: 'MINERU_AUTH' })

    // 3. Unconfigured key still reports missing even with historical parse
    describe.mockResolvedValueOnce({ configured: false, source: 'none' })
    expect(await mineruCheck()).toMatchObject({ status: 'missing' })

    await fiber.dispose()
    expect(handler).toBeUndefined()
  } finally {
    await new Promise<void>(resolve => server.close(() => resolve()))
    await ctx.fiber.dispose()
    rmSync(root, { recursive: true, force: true })
  }
})
