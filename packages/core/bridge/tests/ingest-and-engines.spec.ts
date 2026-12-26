import { listenFetchSafeServer } from '../../../../scripts/test-support/fetch-safe-ports.ts'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import * as agents from '@werden-science/dsh-agents'
import * as workspace from '@werden-science/dsh-workspace'
import { expect, it, vi } from 'vitest'
import * as bridge from '../src/index.ts'

it('admits owners, validates mutations, projects safe engine settings and removes its routes on disposal', async () => {
  const root = mkdtempSync(join(tmpdir(), 'engine-routes-'))
  const ctx = new Context()
  let handler: ((req: IncomingMessage, res: ServerResponse) => Promise<void>) | undefined
  const server = createServer((req, res) => handler ? void handler(req, res) : res.writeHead(404).end())
  await listenFetchSafeServer(server)
  const request = (route: string, method = 'GET', body?: unknown, owner = true) => fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}/werden/api/${route}`, {
    method, headers: { cookie: owner ? 'owner' : '', 'content-type': 'application/json' }, body: typeof body === 'string' ? body : JSON.stringify(body),
  })
  ctx.provide('workspaceRegistry', {} as never)
  ctx.provide('sessionController', {} as never)
  ctx.provide('webServer', { register: (r: { handler: typeof handler }) => { handler = r.handler; return () => { handler = undefined } } } as never)
  ctx.provide('connection', { fetch: { register: () => () => {} }, admit: (req: IncomingMessage) => req.headers.cookie === 'owner' ? { peer: { principal: { kind: 'owner' }, signal: new AbortController().signal } } : { rejection: 401 } } as never)
  try {
    await ctx.plugin(workspace, { dataRoot: root }).await()
    await ctx.plugin(agents).await()
    const fiber = ctx.plugin(bridge)
    await fiber.await()
    const settings = 'settings/engines'
    const secret = 'test-confidential-value'
    expect((await request(settings, 'PUT', 'malformed', false)).status).toBe(401)
    expect(await (await request(settings)).json()).toMatchObject({ degraded: true, digupDownloadSource: 'hf-mirror', mineruApiKey: { configured: false } })
    expect((await request(settings, 'PUT', { mineruApiKey: secret })).status).toBe(503)
    const stored = new Map<string, string>()
    const set = vi.fn(async (ref: string, value: string) => { stored.set(ref, value) })
    const mineruTest = 'settings/mineru/test'
    expect((await request(mineruTest, 'GET')).status).toBe(405)
    expect((await request(mineruTest, 'POST', {}, false)).status).toBe(401)
    expect((await request(mineruTest, 'POST', { mineruApiKey: secret })).status).toBe(400)
    expect((await request(mineruTest, 'POST', {})).status).toBe(503)
    const receipt = { verified: true, degraded: false, reason: null, checkedAt: 1, blockCount: 2, extractor: 'mineru-precise' }
    const testMineru = vi.fn(async (): Promise<unknown> => receipt)
    ctx.provide('werdenLiterature' as never, { testMineru } as never)
    expect(await (await request(mineruTest, 'POST', {})).json()).toEqual(receipt)
    expect(testMineru).toHaveBeenCalledExactlyOnceWith(expect.any(AbortSignal))
    testMineru.mockResolvedValueOnce({ ...receipt, verified: false, degraded: true, reason: 'MINERU_AUTH', private: secret })
    const auth = await (await request(mineruTest, 'POST', {})).json()
    expect(auth).toEqual({ verified: false, degraded: true, reason: 'MINERU_AUTH', checkedAt: 1, detail: expect.stringContaining('API Token') })
    expect(JSON.stringify(auth)).not.toContain(secret)
    testMineru.mockResolvedValueOnce({ ...receipt, reason: secret, detail: secret })
    const invalid = await (await request(mineruTest, 'POST', {})).json()
    expect(invalid).toMatchObject({ verified: false, degraded: true, reason: 'MINERU_TEST_FAILED' })
    expect(JSON.stringify(invalid)).not.toContain(secret)
    testMineru.mockRejectedValueOnce(new Error(secret))
    const mineruError = await request(mineruTest, 'POST', {})
    expect(mineruError.status).toBe(503)
    expect(await mineruError.json()).toEqual({ code: 'MINERU_TEST_FAILED', message: '无法完成 MinerU 云端解析验证' })
    let ambient: 'env' | 'project-env' | 'user-env' | undefined
    const resolve = vi.fn(async (ref: string) => stored.has(ref) ? { value: stored.get(ref), source: 'file' }
      : ambient && ref === 'MINERU_API_KEY' ? { value: 'ambient-test-key', source: ambient } : undefined)
    const describe = vi.fn(async (ref: string) => {
      const fallback = ref === 'MINERU_API_KEY' && ambient
      return { configured: stored.has(ref) || !!fallback, writable: true, masked: secret, source: stored.has(ref) ? 'file' : fallback || secret }
    })
    const unset = vi.fn(async (ref: string) => { stored.delete(ref) })
    ctx.provide('credentials', { set, unset, resolve, describe } as never)
    const malformed = await request(settings, 'PUT', `{"mineruApiKey": ${secret}}`)
    expect(malformed.status).toBe(400)
    expect(await malformed.text()).not.toContain(secret)
    expect((await request(settings, 'PUT', { mineruApiKey: secret, autoIngest: false })).status).toBe(400)
    for (const value of [`Bearer Bearer ${secret}`, `${secret}\nX: a`, 'Bearer ']) {
      const badKey = await request(settings, 'PUT', { mineruApiKey: value })
      expect(badKey.status).toBe(400)
      expect(await badKey.json()).toMatchObject({ code: 'MINERU_CREDENTIAL_INVALID' })
    }
    describe.mockResolvedValueOnce({ configured: false, writable: false, source: secret, masked: secret })
    expect((await request(settings, 'PUT', { mineruApiKey: secret })).status).toBe(503)
    expect(set).not.toHaveBeenCalled()
    expect(resolve).not.toHaveBeenCalled()
    const changed = await request(settings, 'PUT', { visionApiKey: secret })
    expect(changed.status).toBe(200)
    const publicSettings = await changed.json()
    expect(publicSettings).toMatchObject({ degraded: false, visionApiKey: { configured: true, maskedHint: '••••••••' } })
    expect(JSON.stringify(publicSettings)).not.toContain(secret)
    expect(stored.get('VISION_API_KEY')).toBe(secret)
    set.mockRejectedValueOnce(new Error(secret))
    const failure = await request(settings, 'PUT', { mineruApiKey: secret })
    expect(failure.status).toBe(503)
    expect(await failure.text()).not.toContain(secret)
    expect(await (await request(settings, 'PUT', { visionApiKey: null })).json()).toMatchObject({ visionApiKey: { configured: false } })
    for (const source of ['env', 'project-env', 'user-env'] as const) {
      ambient = source
      resolve.mockClear()
      expect(await (await request(settings)).json()).toMatchObject({ mineruApiKey: { configured: true, source, writable: true } })
      expect(resolve).not.toHaveBeenCalled() // Read-only settings never resolve the secret.
      const saved = await (await request(settings, 'PUT', { mineruApiKey: ` \tBeArEr  ${secret}\n` })).json()
      expect(set).toHaveBeenLastCalledWith('MINERU_API_KEY', secret)
      expect(saved).toMatchObject({ mineruApiKey: { configured: true, source: 'file', maskedHint: '••••••••' } })
      expect(JSON.stringify(saved)).not.toContain(secret)
      const cleared = await (await request(settings, 'PUT', { mineruApiKey: null })).json()
      expect(cleared).toMatchObject({ mineruApiKey: { configured: true, source } })
      expect(JSON.stringify(cleared)).not.toContain('ambient-test-key')
    }
    set.mockResolvedValueOnce(undefined)
    const ignored = await request(settings, 'PUT', { mineruApiKey: secret })
    expect(ignored.status).toBe(409)
    expect(await ignored.json()).toMatchObject({ code: 'CREDENTIAL_WRITE_UNCONFIRMED' })
    ambient = undefined
    resolve.mockResolvedValueOnce({ value: secret, source: 'env' })
    expect((await request(settings, 'PUT', { mineruApiKey: secret })).status).toBe(409)
    resolve.mockResolvedValueOnce({ value: 'stale-token', source: 'file' })
    expect((await request(settings, 'PUT', { mineruApiKey: secret })).status).toBe(409)
    unset.mockResolvedValueOnce(undefined)
    expect((await request(settings, 'PUT', { mineruApiKey: null })).status).toBe(409)
    resolve.mockRejectedValueOnce(new Error(secret))
    const unreadable = await request(settings, 'PUT', { mineruApiKey: secret })
    expect(unreadable.status).toBe(409)
    expect(await unreadable.text()).not.toContain(secret)
    expect(await (await request(settings, 'PUT', { mineruApiKey: null })).json()).toMatchObject({ mineruApiKey: { configured: false } })
    expect((await request(settings, 'PUT', { mineruChannel: 'unsupported' })).status).toBe(400)
    expect(await (await request(settings, 'PUT', { autoIngest: false, mineruChannel: 'local' })).json()).toMatchObject({ autoIngest: false, mineruChannel: 'local' })
    // Advanced engine fields are allow-listed, validated, and echoed back without leaking anything.
    expect(await (await request(settings, 'PUT', { visionEndpoint: 'https://vision.example.edu/v1', localMineruCommand: '/opt/mineru', pythonCommand: '', scholarMailto: 'researcher@example.edu', maxSearchResults: 50 })).json())
      .toMatchObject({ visionEndpoint: 'https://vision.example.edu/v1', localMineruCommand: '/opt/mineru', maxSearchResults: 50 })
    expect(await (await request(settings, 'PUT', { imageGenApiKey: secret })).json())
      .toMatchObject({ imageGenApiKey: { configured: true, maskedHint: '••••••••' } })
    expect(stored.get('IMAGE_GEN_API_KEY')).toBe(secret)
    expect(await (await request(settings, 'PUT', { imageGenEndpoint: 'https://ip2.hackstart.org/v1', imageGenModel: 'gpt-image-2.5-sunburst', figureVectorizeModel: 'auto/gpt-6.3-astra', figureVectorizeEffort: 'xhigh' })).json())
      .toMatchObject({ imageGenEndpoint: 'https://ip2.hackstart.org/v1', imageGenModel: 'gpt-image-2.5-sunburst', figureVectorizeModel: 'auto/gpt-6.3-astra', figureVectorizeEffort: 'xhigh' })
    expect((await request(settings, 'PUT', { figureVectorizeEffort: 'invalid-effort' })).status).toBe(400)
    expect(await (await request(settings, 'PUT', { imageGenApiKey: null })).json())
      .toMatchObject({ imageGenApiKey: { configured: false } })
    expect((await request(settings, 'PUT', { maxSearchResults: 0 })).status).toBe(400)
    expect((await request(settings, 'PUT', { maxSearchResults: '50' })).status).toBe(400)
    expect((await request(settings, 'PUT', { visionEndpoint: 7 })).status).toBe(400)
    expect(readFileSync(join(root, '.werden', 'preferences.json'), 'utf8')).not.toContain(secret)
    expect(await (await request('models/digup/status')).json()).toMatchObject({ tier: 'R0', degraded: true })
    expect(await (await request('models/digup/status')).json()).toMatchObject({ indexedFigures: 0, indexedTexts: 0 })
    expect(await (await request('ingest/status')).json()).toMatchObject({ jobs: [], degraded: true, digup: { tier: 'R0' } })
    expect((await request('ingest/control', 'POST', { action: 'scan' })).status).toBe(503)
    expect((await request('models/digup/speed', 'POST', {})).status).toBe(503)
    const status = { paused: false, running: true, total: 1, done: 0, jobs: [], lastError: secret }
    const control = vi.fn(async () => status), retryEmbedding = vi.fn()
    ctx.provide('werdenIngest', { control, getStatus: () => status, retryEmbedding, reindex: () => 4 })
    const candidateProbe = 'models/digup/probe'
    expect((await request(candidateProbe, 'POST', { command: 'digup' })).status).toBe(503)
    const local = 'models/digup/import-local'
    expect((await request(local, 'POST', { directory: root }, false)).status).toBe(401)
    expect((await request(local, 'POST', { directory: root })).status).toBe(503)
    expect((await request(local)).status).toBe(405)
    const download = vi.fn(async (): Promise<{ degraded: boolean; reason: string | null }> => ({ degraded: false, reason: null }))
    const speedTest = vi.fn(async () => ({ degraded: false, reason: null, seconds: { text: 0.5, picture: 2.25 } }) as { degraded: boolean; reason: string | null; seconds?: Record<string, number> })
    const successfulProbe = (executable: string) => ({ tier: 'R2', mode: 'image', degraded: false, reason: null, executable, embeddingDimensions: 768 })
    const probeExecutable = vi.fn(async (command: string) => successfulProbe(command))
    const statusReading = vi.fn(async () => ({ tier: 'R2', mode: 'image', degraded: false, reason: null, indexedFigures: 3, indexedTexts: 7, packages: [{ id: 'text', state: 'failed', bytes: 12, total: 10, reason: secret }] }))
    const installed = ['text', 'media'].map(id => ({ id, state: 'ready', bytes: 12, total: 12, private: secret }))
    const importLocalModels = vi.fn(async (): Promise<unknown> => ({ verified: true, degraded: false, reason: null, packages: installed }))
    ctx.provide('werdenRetriever' as never, { status: statusReading, download, probeExecutable, importLocalModels, speed: speedTest } as never)
    for (const params of [{}, { directory: ' ' }, { directory: './relative' }, { directory: '//server/share' }, { directory: root, url: 'not-allowed' }]) {
      expect((await request(local, 'POST', params)).status).toBe(400)
    }
    expect(importLocalModels).not.toHaveBeenCalled()
    const imported = await (await request(local, 'POST', { directory: root })).json()
    expect(importLocalModels).toHaveBeenCalledExactlyOnceWith(root, expect.any(AbortSignal))
    expect(imported).toEqual({ verified: true, degraded: false, reason: null, packages: installed.map(({ id, state, bytes, total }) => ({ id, state, bytes, total })) })
    for (const packages of [[], [installed[0]], [installed[0], installed[0]], [installed[0], { ...installed[1], bytes: 11 }]]) {
      importLocalModels.mockResolvedValueOnce({ verified: true, degraded: false, reason: null, packages })
      expect(await (await request(local, 'POST', { directory: root })).json()).toEqual({ verified: false, degraded: true, reason: 'DIGUP_LOCAL_FAILED' })
    }
    importLocalModels.mockResolvedValueOnce({ verified: false, degraded: true, reason: 'DIGUP_LOCAL_INTEGRITY', detail: secret })
    expect(await (await request(local, 'POST', { directory: root })).json()).toEqual({ verified: false, degraded: true, reason: 'DIGUP_LOCAL_INTEGRITY' })
    importLocalModels.mockRejectedValueOnce(new Error(secret))
    const importError = await request(local, 'POST', { directory: root })
    expect(importError.status).toBe(503)
    expect(await importError.text()).not.toContain(secret)
    expect(download).not.toHaveBeenCalled()
    expect(probeExecutable).not.toHaveBeenCalled()
    expect(await (await request('models/digup/status')).json()).toMatchObject({indexedFigures:3,indexedTexts:7,packages:[{id:'text',state:'failed',bytes:10,total:10}]})
    // An explicit probe is fresher than the background cache: the queue projection must reuse it
    // instead of waiting for the next TTL (and must never block on a probe of its own).
    expect(await (await request('ingest/status')).json()).toMatchObject({ digup: { tier: 'R2', mode: 'image' } })
    for (const action of ['scan', 'pause', 'resume', 'retry-failed', 'prioritize', 'retry-one']) {
      const sourceId = action === 'prioritize' || action === 'retry-one' ? 'p1' : undefined
      const r = await request('ingest/control', 'POST', { action, sourceId })
      expect(r.status).toBe(200)
      const state = await r.json()
      expect(state).toMatchObject({ running: true, total: 1, digup: { tier: 'R2' }, mineruChannel: 'local' })
      expect(JSON.stringify(state)).not.toContain(secret)
      expect(control).toHaveBeenLastCalledWith(action, sourceId, expect.any(AbortSignal))
    }
    expect((await request('ingest/control', 'POST', { action: 'retry-one' })).status).toBe(400)
    expect((await request('ingest/control')).status).toBe(405)
    expect((await request('models/digup/download', 'POST', { source: 'file:///tmp' })).status).toBe(400)
    expect(await (await request('models/digup/download', 'POST', { source: 'mirror' })).json()).toEqual({ degraded: false, reason: null })
    expect(download).toHaveBeenCalledWith({ source: 'mirror' }, expect.any(AbortSignal))
    expect((await request('models/digup/download', 'POST', { source: 'official', package: 'media' })).status).toBe(200)
    expect(download).toHaveBeenCalledWith({ source: 'official', package: 'media' }, expect.any(AbortSignal))
    expect((await request('models/digup/download', 'POST', { source: 'official', package: '../other' })).status).toBe(400)
    download.mockResolvedValueOnce({ degraded: true, reason: '模型源重定向不在 HTTPS 白名单内' })
    expect(await (await request('models/digup/download', 'POST', { source: 'official' })).json()).toMatchObject({ degraded: true, reason: expect.stringContaining('本地工具与运行时') })
    expect(retryEmbedding).not.toHaveBeenCalled() // The retriever owns download completion and retry scheduling.
    expect(await (await request('models/digup/verify', 'POST', {})).json()).toMatchObject({ verified: false, degraded: true })
    expect((await request('models/digup/pause', 'POST', {})).status).toBe(503)
    expect(await (await request('models/digup/reindex', 'POST', {})).json()).toMatchObject({ queued: 4, degraded: false })
    expect(await (await request('models/digup/speed', 'POST', {})).json()).toEqual({ degraded: false, reason: null, seconds: { text: 0.5, picture: 2.25 } })
    expect(speedTest).toHaveBeenCalledExactlyOnceWith(expect.any(AbortSignal))
    speedTest.mockResolvedValueOnce({ degraded: true, reason: secret })
    const speed = await (await request('models/digup/speed', 'POST', {})).json()
    expect(speed).toMatchObject({ degraded: true })
    expect(JSON.stringify(speed)).not.toContain(secret)
    speedTest.mockResolvedValueOnce({ degraded: false, reason: null, seconds: { text: 1, picture: 0 } })
    expect(await (await request('models/digup/speed', 'POST', {})).json()).not.toHaveProperty('seconds')

    expect((await request(candidateProbe, 'POST', { command: 'digup' }, false)).status).toBe(401)
    expect((await request(candidateProbe, 'GET')).status).toBe(405)
    for (const payload of [{}, { command: ' ' }, { command: 'x'.repeat(1025) }, { command: 'digup', force: true }]) {
      expect((await request(candidateProbe, 'POST', payload)).status).toBe(400)
    }
    expect(probeExecutable).not.toHaveBeenCalled()
    const first = await request(candidateProbe, 'POST', { command: '  working-digup  ' })
    expect(first.status).toBe(200)
    expect(await first.json()).toEqual({ ...successfulProbe('working-digup'), verified: true, command: 'working-digup' })
    expect(probeExecutable).toHaveBeenCalledExactlyOnceWith('working-digup', expect.any(AbortSignal))
    for (const badResult of [
      { ...successfulProbe('candidate'), tier: 'R0', degraded: true, reason: secret },
      { ...successfulProbe('candidate'), executable: 'other-digup' },
      ...[0, 1, 767, 769, -1, 1.5, Infinity, NaN, Number.MAX_SAFE_INTEGER + 1].map(embeddingDimensions => ({ ...successfulProbe('candidate'), embeddingDimensions })),
    ]) {
      probeExecutable.mockResolvedValueOnce(badResult)
      const rejected = await request(candidateProbe, 'POST', { command: 'candidate' })
      expect(rejected.status).toBe(200)
      const outcome = await rejected.json()
      expect(outcome).toMatchObject({ verified: false, degraded: true })
      expect(JSON.stringify(outcome)).not.toContain(secret)
    }
    probeExecutable.mockRejectedValueOnce(new Error(secret))
    const processError = await request(candidateProbe, 'POST', { command: 'candidate' })
    expect(processError.status).toBe(503)
    expect(await processError.json()).toMatchObject({ code: 'DIGUP_PROBE_FAILED', message: '无法验证并保存 DigUp 路径' })
    expect(await (await request(settings)).json()).toMatchObject({ digupCommand: 'working-digup' })

    const started = Promise.withResolvers<void>()
    const finish = Promise.withResolvers<ReturnType<typeof successfulProbe>>()
    probeExecutable.mockImplementationOnce(() => { started.resolve(); return finish.promise })
    const pending = request(candidateProbe, 'POST', { command: 'new-digup' })
    try {
      await started.promise
      const busy = await request(candidateProbe, 'POST', { command: 'other-digup' })
      expect(busy.status).toBe(409)
      expect(await busy.json()).toMatchObject({ code: 'DIGUP_PROBE_BUSY' })
      expect(await (await request(settings)).json()).toMatchObject({ digupCommand: 'working-digup' })
    } finally {
      finish.resolve(successfulProbe('new-digup'))
    }
    expect(await (await pending).json()).toMatchObject({ verified: true, command: 'new-digup' })
    expect(await (await request(settings)).json()).toMatchObject({ digupCommand: 'new-digup' })

    const statusStarted = Promise.withResolvers<void>()
    const staleStatus = Promise.withResolvers<Awaited<ReturnType<typeof statusReading>>>()
    statusReading.mockImplementationOnce(() => { statusStarted.resolve(); return staleStatus.promise })
    const statusPending = request('models/digup/status')
    try {
      await statusStarted.promise
      expect(await (await request(candidateProbe, 'POST', { command: 'final-digup' })).json()).toMatchObject({ verified: true })
    } finally {
      staleStatus.resolve({ tier: 'R0', mode: 'keyword', degraded: true, reason: null, indexedFigures: 99, indexedTexts: 99, packages: [] })
    }
    expect(await (await statusPending).json()).toMatchObject({ degraded: true, indexedTexts: 0, reason: 'DigUp 路径已变更，请重新读取运行状态' })
    expect(await (await request('models/digup/status')).json()).toMatchObject({ tier: 'R2', indexedTexts: 7 })
    await fiber.dispose()
    expect((await request(settings)).status).toBe(404)
    expect((await request(candidateProbe, 'POST', { command: 'digup' })).status).toBe(404)
    expect((await request(local, 'POST', { directory: root })).status).toBe(404)
    expect((await request(mineruTest, 'POST', {})).status).toBe(404)
  } finally {
    await ctx.fiber.dispose()
    server.closeAllConnections()
    await new Promise<void>(resolve => server.close(() => resolve()))
    rmSync(root, { recursive: true, force: true })
  }
})
