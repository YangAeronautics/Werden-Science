import type { IncomingMessage, ServerResponse } from 'node:http'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import { INTAKE_PRESET, type IntakeDraft, type IntakeValues, type SourceRecord, type TopicSources } from '@werden-science/dsh-contracts'
import * as workspace from '@werden-science/dsh-workspace'
import { expect, it, vi } from 'vitest'
import * as bridge from '../src/index.ts'
import { listenFetchSafe } from '../../../../scripts/test-support/fetch-safe-ports.ts'
import type { HostModelCatalog } from '../src/models.ts'

const sessionId = 'session-selection-0123456789'
const folderId = 'folder-selection-0123456789'
const token = 'picker-credential-0123456789'
const fileId = 'file-selection-0123456789'
const fragmentId = 'fragment-selection-0123456789'
const privatePath = 'C:\\synthetic-only\\private-path'
const rawText = 'SYNTHETIC-PRIVATE-EVIDENCE'
const model = { provider: 'provider', model: 'default' }
const catalog: HostModelCatalog = {
  default: { ...model, reasoningEffort: 'high' }, routableProviders: [model.provider], failures: [],
  groups: [{ id: model.provider, name: 'Provider', models: [{ id: model.model, name: 'Default' }] }],
}
const record = (id: string): SourceRecord => ({
  ref: { id, source: id === folderId ? 'folder' : 'dsh', kind: id === folderId ? 'folder' : 'session', title: '测试来源', readable: true, revision: 'v1' },
  locator: privatePath,
})
const fragment = { id: fragmentId, sourceId: sessionId, label: '测试来源 · 第 1 回合', revision: 'v1', text: rawText, turnId: '1' }
const card: IntakeValues = { title: '课题甲', coreQuestion: '', goal: '', subject: '' }
const patch = (draft: IntakeDraft, sourceIds = [sessionId]) => ({ expectedRevision: draft.revision, values: card, sourceIds, excluded: [] })
const commit = (draft: IntakeDraft, requestId: string) => ({ requestId, expectedRevision: draft.revision, values: draft.values, confirmQuestion: false, startChat: false })
const organize = (draft: IntakeDraft, requestId: string) => ({ requestId, expectedRevision: draft.revision, model })

/** Real Cordis plugin, real prefix HTTP transport and real workspace SQL. No user data, model or DSH credentials. */
async function fixture() {
  const ctx = new Context()
  const root = await mkdtemp(join(tmpdir(), 'werden-intake-bridge-'))
  await ctx.plugin(workspace, { dataRoot: root }).await()
  const ws = ctx.werdenWorkspace
  const peer = new AbortController()
  const principal = (req: IncomingMessage) => req.headers.cookie === 'none' ? { rejection: 401 } :
    { peer: { principal: { kind: req.headers.cookie }, signal: peer.signal } }
  let handler: ((req: IncomingMessage, res: ServerResponse) => Promise<void>) | undefined
  const server = await listenFetchSafe((req, res) => {
    if (handler) void handler(req, res)
    else res.writeHead(404).end()
  })
  const origin = `http://127.0.0.1:${(server.address() as { port: number }).port}`
  const base = `${origin}/werden/api/`
  type Route = { path: string; fetch(request: Request): Promise<Response> }
  const rpc = new Map<string, Route>()
  const controller = { modelCatalog: vi.fn(async () => catalog), state: vi.fn(), prompt: vi.fn(), events: vi.fn() }
  const agents = { listDomains: () => [], intake: { start: vi.fn(), cancel: vi.fn() },
    ensureSession: vi.fn(async ({ sessionId }: { sessionId: string; topicId: string }, signal: AbortSignal) => {
      signal.throwIfAborted()
      return ws.activateBinding(sessionId)
    }) }
  const importer = { import: vi.fn(async () => ({ importedTurns: 1 })) }
  const sources = {
    picker: vi.fn((): 'browse' | null => 'browse'), clear: vi.fn(),
    search: vi.fn<TopicSources['search']>(async () => ({
      items: [{ ...record(sessionId).ref, locator: privatePath }], sources: [], degraded: false, reason: null, privatePath,
    })),
    pick: vi.fn<TopicSources['pick']>(async input => input.confirm
      ? { kind: 'browse', folder: record(folderId).ref, privatePath }
      : { kind: 'browse', entries: [{ token, name: '目录', path: privatePath }] }),
    resolve: vi.fn<TopicSources['resolve']>(async id => record(id)),
    preview: vi.fn<TopicSources['preview']>(async row => ({
      fragments: [{ ...fragment, sourceId: row.ref.id, locator: row.locator }], degraded: false, reason: null, privatePath,
    })),
    collect: vi.fn<TopicSources['collect']>(),
  } satisfies TopicSources
  for (const [service, instance] of Object.entries({
    webServer: { register: (entry: { handler: typeof handler }) => { handler = entry.handler; return () => { handler = undefined } } },
    connection: { admit: principal, fetch: { register: (entry: Route) => { rpc.set(entry.path, entry); return async () => { rpc.delete(entry.path) } } } },
    sessionController: controller, werdenAgents: agents, foreignSessionImport: importer,
  })) ctx.provide(service as never, instance as never)
  const provider = ctx.plugin((context: Context) => { context.provide('werdenTopicSources' as never, sources as never) })
  await provider.await()
  const fiber = ctx.plugin(bridge)
  await fiber.await()
  const request = (path: string, method = 'GET', body?: unknown, headers: Record<string, string> = {}) => fetch(base + path, {
    method, headers: { cookie: 'owner', origin, 'content-type': 'application/json', ...headers },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  })
  const ok = async (path: string, method = 'GET', data?: unknown) => {
    const response = await request(path, method, data)
    const payload = await response.json()
    expect(response.status, JSON.stringify(payload)).toBe(200)
    expect(JSON.stringify(payload)).not.toContain(JSON.stringify(privatePath).slice(1, -1))
    return payload
  }
  const post = (path: string, data: unknown = {}) => ok(path, 'POST', data)
  const rpcCall = async (action: string, payload: unknown) => {
    const method = `werden/agents/${action}`, path = `/api/${method}`
    const response = await rpc.get(path)!.fetch(new Request(`${origin}${path}`, { method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ type: 'client-request', rpcId: 'test', method, payload }) }))
    return (await response.json()).result
  }
  const selected = async (topicId?: string): Promise<IntakeDraft> => {
    await post('source-catalog/consent', { enabled: true })
    await post('source-catalog/search')
    const draft = await post('intake/drafts', topicId ? { topicId } : {})
    return ok(`intake/drafts/${draft.id}`, 'PATCH', patch(draft))
  }
  const close = async () => {
    try {
      await fiber.dispose()
      expect(rpc.size).toBe(0)
      expect((await request('intake/overview')).status).toBe(404)
    } finally {
      await ctx.fiber.dispose()
      server.closeAllConnections()
      await new Promise<void>(resolve => server.close(() => resolve()))
      await rm(root, { recursive: true, force: true })
    }
  }
  return { ctx, ws, root, peer, provider, fiber, controller, agents, importer, sources, base, request, ok, post, rpcCall, selected, close }
}

it('admits only same-authority owners and rejects malformed, oversized, extra or path-shaped input before side effects', async () => {
  const f = await fixture()
  try {
    const path = 'source-catalog/consent'
    const allow = { enabled: true }
    expect((await f.request(path, 'POST', allow, { cookie: 'none' })).status).toBe(401)
    expect((await f.request(path, 'POST', allow, { cookie: 'member' })).status).toBe(403)
    for (const origin of ['https://unrelated.invalid', 'null', 'file:///', 'not-a-url']) {
      expect((await f.request(path, 'POST', allow, { origin })).status).toBe(403)
    }
    expect((await f.request(path, 'POST', allow, { 'sec-fetch-site': 'cross-site' })).status).toBe(403)
    expect((await f.request(path, 'POST', allow, { 'content-type': 'text/plain' })).status).toBe(415)
    expect((await fetch(f.base + path, { method: 'POST', headers: { cookie: 'owner', 'content-type': 'application/json' }, body: '{' })).status).toBe(400)
    expect((await f.request(path, 'POST', { query: 'a'.repeat(260 * 1024) })).status).toBe(413)
    expect((await f.request('source-catalog/search?query=not-allowed', 'POST', {})).status).toBe(400)
    expect((await f.request('intake/capabilities', 'POST', {})).status).toBe(405)
    expect((await f.request('intake/drafts/missing/unknown')).status).toBe(404)
    for (const [route, data] of [
      [path, []], [path, { enabled: 'true' }], [path, { ...allow, path: privatePath }], ['intake/drafts', { id: 'forged' }],
      ['source-catalog/search', { cursor: '../elsewhere' }], ['source-catalog/search', { refresh: 1 }],
      ['source-catalog/preview', { sourceId: folderId, fileId: privatePath }], ['intake/drafts/x/folders/pick', { path: privatePath }],
      ['intake/drafts/x/organize', { expectedRevision: 0, requestId: 'r', model: { ...model, credentials: 'hidden' } }],
      ['intake/drafts/x/organize', { expectedRevision: 0, requestId: 'r', model, continuation: 'yes' }],
      ['intake/drafts/x/commit', { expectedRevision: 0, requestId: 'r', values: { ...card, refs: [] }, confirmQuestion: true, startChat: false }],
      ['intake/runs/run/cancel', { runId: 'other' }], ['source-catalog/clear', { path: privatePath }],
    ] as const) {
      const response = await f.request(route, 'POST', data)
      expect(response.status, route).toBe(400)
      expect(await response.json()).toMatchObject({ code: 'INVALID_ARGS' })
    }
    expect(f.ws.intake.consent()).toBe(false)
    expect(f.sources.pick).not.toHaveBeenCalled()
    expect(f.sources.search).not.toHaveBeenCalled()
    expect(f.sources.resolve).not.toHaveBeenCalled()
    expect(f.controller.modelCatalog).not.toHaveBeenCalled()
  } finally { await f.close() }
})

it('reports real display locations and model availability; no provider is needed to create a manual topic', async () => {
  const f = await fixture()
  try {
    expect(await f.ok('storage/locations')).toEqual({ origin: 'configured', workspace: '$DATA_ROOT', user: '$DATA_ROOT/.werden', history: null, degraded: false, reason: null })
    expect(await f.ok('intake/capabilities')).toEqual({ enabled: true, consent: false, model, picker: 'browse', degraded: false, reason: null })
    f.sources.picker.mockReturnValueOnce(null)
    expect(await f.ok('intake/capabilities')).toMatchObject({ picker: null, degraded: true, reason: 'PICKER_UNAVAILABLE' })
    f.controller.modelCatalog.mockResolvedValueOnce({ ...catalog, routableProviders: [] })
      .mockResolvedValueOnce({ ...catalog, groups: [{ ...catalog.groups[0]!, id: 'other-provider' }] })
      .mockRejectedValueOnce(new Error(privatePath))
    for (let i = 0; i < 3; ++i) expect(await f.ok('intake/capabilities')).toMatchObject({ model: null, degraded: true, reason: 'MODEL_UNAVAILABLE' })
    await f.provider.dispose()
    expect(await f.ok('intake/capabilities')).toMatchObject({ enabled: false, picker: null, degraded: true, reason: 'PLUGIN_ABSENT' })
    expect((await f.request('source-catalog/search', 'POST', {})).status).toBe(503)
    const draft = await f.post('intake/drafts', { title: card.title })
    const saved = await f.post(`intake/drafts/${draft.id}/commit`, commit(draft, 'manual'))
    expect(saved).toMatchObject({ rootId: null, sessionId: null })
    expect(await f.ok(`topics/${saved.topicId}/root-question`)).toEqual({ root: null, candidates: [], objects: [] })
    expect(await f.ok('intake/overview')).toMatchObject({ topics: [{ id: saved.topicId, title: card.title, question: '', sessionCount: 0 }], drafts: [] })
    expect(f.agents.ensureSession).not.toHaveBeenCalled()
    expect(f.agents.intake.start).not.toHaveBeenCalled()
  } finally { await f.close() }
})

it('separates consent, global read-only offers, persisted selection and final topic authorization; no legacy import', async () => {
  const f = await fixture()
  try {
    const preview = { sourceId: sessionId, fragmentId }
    expect((await f.request('source-catalog/search', 'POST', {})).status).toBe(403)
    expect(f.sources.search).not.toHaveBeenCalled()
    expect(await f.post('source-catalog/consent', { enabled: true })).toMatchObject({ consent: true })
    expect((await f.request('source-catalog/preview', 'POST', preview)).status).toBe(403)
    const query = { query: '摘要', source: 'dsh', fullText: true, refresh: false }
    expect(await f.post('source-catalog/search', query)).toMatchObject({ items: [record(sessionId).ref] })
    expect(f.sources.search).toHaveBeenCalledWith(query, expect.any(AbortSignal))
    expect(await f.post('source-catalog/preview', preview)).toMatchObject({ fragments: [fragment] })
    expect((await f.request('source-catalog/preview', 'POST', { sourceId: folderId })).status).toBe(403)
    const draft = await f.post('intake/drafts')
    const path = `intake/drafts/${draft.id}`
    expect((await f.request(`${path}/preview`, 'POST', preview)).status).toBe(404)
    const selected = await f.ok(path, 'PATCH', patch(draft))
    expect(await f.ok(path)).toEqual(selected)
    expect(await f.post(`${path}/preview`, preview)).toMatchObject({ fragments: [fragment] })
    expect((await f.request(path, 'PATCH', patch(draft))).status).toBe(409)
    expect((await f.request(path, 'PATCH', { ...patch(selected), excluded: [privatePath] })).status).toBe(400)
    expect(await f.post('source-catalog/clear')).toMatchObject({ consent: true })
    expect((await f.request('source-catalog/preview', 'POST', preview)).status).toBe(403)
    const saved = await f.post(`${path}/commit`, commit(selected, 'link-only'))
    const linked = `topics/${saved.topicId}/sources`
    expect(await f.ok(linked)).toEqual({ revision: 1, items: [record(sessionId).ref] })
    expect(await f.post(`${linked}/preview`, preview)).toMatchObject({ fragments: [fragment] })
    const other = await f.post('topics', { title: '课题乙' })
    expect((await f.request(`topics/${other.id}/sources/preview`, 'POST', preview)).status).toBe(404)
    expect((await f.request(`topics/${other.id}/sources`, 'PATCH', { expectedRevision: 0, ids: [sessionId] })).status).toBe(403)
    expect(await f.post('source-catalog/consent', { enabled: false })).toMatchObject({ consent: false })
    expect((await f.request(`${linked}/preview`, 'POST', preview)).status).toBe(403)
    await f.provider.dispose()
    expect(await f.ok(linked, 'PATCH', { expectedRevision: 1, ids: [] })).toEqual({ items: [], revision: 2 })
    expect(f.importer.import).not.toHaveBeenCalled()
    expect(f.controller.prompt).not.toHaveBeenCalled()
    expect(f.agents.ensureSession).not.toHaveBeenCalled()
    expect(f.agents.intake.start).not.toHaveBeenCalled()
    expect(f.ws.listBindings(true)).toEqual([])
    const events = JSON.stringify(f.ws.eventsSince(0))
    expect(events).not.toContain(rawText)
    expect(events).not.toContain('private-path')
    expect(events).not.toContain('摘要')
  } finally { await f.close() }
})

it('requires same-draft picker tickets for new directories, makes replacement atomic and expires choices independently', async () => {
  const f = await fixture()
  try {
    const topic = await f.post('topics', { title: 'A' })
    const other = await f.post('topics', { title: 'B' })
    const draft = await f.post('intake/drafts', { topicId: topic.id })
    const second = await f.post('intake/drafts', { topicId: other.id })
    const path = `intake/drafts/${draft.id}`, another = `intake/drafts/${second.id}`
    const chosen = { token, confirm: true }
    const selection = { sourceId: folderId, fileId }
    expect((await f.request(`${path}/folders/pick`, 'POST', chosen)).status).toBe(403)
    expect(await f.post(`${path}/folders/pick`)).toEqual({ kind: 'browse', entries: [{ token, name: '目录' }] })
    expect((await f.request(`${another}/folders/pick`, 'POST', chosen)).status).toBe(403)
    expect(await f.post(`${path}/folders/pick`, chosen)).toEqual({ kind: 'browse', folder: record(folderId).ref })
    expect((await f.ok(path)).revision).toBe(draft.revision)
    expect(await f.post(`${path}/preview`, selection)).toMatchObject({ fragments: [{ sourceId: folderId }] })
    expect(f.sources.preview).toHaveBeenLastCalledWith(record(folderId), { fileId }, expect.any(AbortSignal))
    expect((await f.request(`${another}/preview`, 'POST', selection)).status).toBe(404)
    expect((await f.request(another, 'PATCH', patch(second, [folderId]))).status).toBe(403)
    const update = { draftId: draft.id, expectedRevision: 0, ids: [folderId] }
    const linked = `topics/${topic.id}/sources`
    expect((await f.request(`topics/${other.id}/sources`, 'PATCH', update)).status).toBe(403)
    expect((await f.request(linked, 'PATCH', { ...update, draftId: undefined })).status).toBe(403)
    expect(await f.ok(linked, 'PATCH', update)).toEqual({ items: [record(folderId).ref], revision: 1 })
    expect((await f.request(linked, 'PATCH', update)).status).toBe(409)
    expect((await f.request(`${path}/preview`, 'POST', selection)).status).toBe(409)
    expect(await f.ok(path, 'DELETE', { expectedRevision: draft.revision })).toEqual({ discarded: true })
    expect((await f.request(path)).status).toBe(404)
    expect(await f.post(`${linked}/preview`, selection)).toMatchObject({ fragments: [{ sourceId: folderId }] })
    expect(f.ws.intake.consent()).toBe(false)
    await f.post(`${another}/folders/pick`)
    const time = vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 20 * 60_000)
    try {
      expect((await f.request(`${another}/folders/pick`, 'POST', chosen)).status).toBe(403)
    } finally { time.mockRestore() }
    expect(f.agents.intake.start).not.toHaveBeenCalled()
    expect(f.agents.ensureSession).not.toHaveBeenCalled()
    expect(f.ws.intake.links(topic.id).items).toHaveLength(1)
  } finally { await f.close() }
})

it('reserves work only for the confirmed catalog model, never exposes the internal chat, and redacts event projections', async () => {
  const f = await fixture()
  try {
    const draft = await f.selected()
    const path = `intake/drafts/${draft.id}`
    const input = organize(draft, 'run-once')
    const rejected = await f.request(`${path}/organize`, 'POST', { ...input, model: { ...model, model: 'new-default' } })
    expect(rejected.status).toBe(422)
    expect(await rejected.json()).toMatchObject({ code: 'MODEL_UNAVAILABLE' })
    expect(f.agents.intake.start).not.toHaveBeenCalled()
    const pending = await f.post(`${path}/organize`, input)
    const run = pending.run
    expect(await f.ok(`intake/runs/${run.id}`)).toEqual(run)
    expect(await f.post(`${path}/organize`, input)).toEqual(pending)
    expect(f.agents.intake.start).toHaveBeenCalledExactlyOnceWith(run.id)
    expect(f.ws.intake.isInternal(run.sessionId)).toBe(true)
    expect(await f.ok('sessions?includeArchived=true')).toEqual([])
    expect(await f.ok('topics?includeArchived=true')).toEqual([])
    expect(await f.ok('snapshot')).toMatchObject({ topics: [], bindings: [], runningSessionIds: [] })
    expect((await f.ok('presets?includeArchived=true')).some((row: { id: string }) => row.id === INTAKE_PRESET)).toBe(false)
    expect((await f.post('agents/list', { includeArchived: true })).some((row: { id: string }) => row.id === INTAKE_PRESET)).toBe(false)
    expect((await f.request('sessions', 'POST', { topicId: run.topicId, presetId: INTAKE_PRESET })).status).toBe(403)
    expect((await f.request('sessions', 'POST', { sessionId: run.sessionId })).status).toBe(404)
    expect((await f.request('presets', 'POST', { id: INTAKE_PRESET, spec: { name: 'not allowed' } })).status).toBe(403)
    expect((await f.request(`presets/${INTAKE_PRESET}?includeArchived=true`)).status).toBe(404)
    for (const action of ['get', 'export', 'clone']) {
      const data = { id: INTAKE_PRESET, ...(action === 'clone' ? { newId: 'duplicate', name: 'Duplicate' } : {}) }
      expect((await f.request(`agents/${action}`, 'POST', data)).status).toBe(404)
      expect(await f.rpcCall(action, data)).toMatchObject({ ok: false, error: { code: 'AGENT_NOT_FOUND' } })
    }
    for (const [subpath, method, data] of [
      ['?includeArchived=true', 'GET'], ['/stream?includeArchived=true', 'GET'], ['/model?includeArchived=true', 'GET'],
      ['/prompt', 'POST', { text: 'not allowed' }], ['/queue/item', 'DELETE'], ['/import', 'POST', {}],
      ['', 'PATCH', { expectedRevision: 1, title: 'Not allowed' }], ['', 'DELETE', { expectedRevision: 1 }],
    ] as const) expect((await f.request(`sessions/${run.sessionId}${subpath}`, method, data)).status, subpath).toBe(404)
    expect(f.agents.ensureSession).not.toHaveBeenCalled()
    expect(f.controller.prompt).not.toHaveBeenCalled()
    expect(f.controller.state).not.toHaveBeenCalled()
    expect(f.importer.import).not.toHaveBeenCalled()
    const after = f.ws.latestEventSeq()
    f.ctx.emit('session/event', { id: run.sessionId } as never, { type: 'user/message', seq: 1 } as never)
    f.ctx.emit('agent/assistant-stream', { agent: { id: run.sessionId }, frame: { type: 'chunk', attemptId: 'internal', revision: 1,
      chunk: { type: 'text-delta', index: 0, text: rawText } } } as never)
    expect(f.ws.latestEventSeq()).toBe(after)
    // The projection must remain safe even for already persisted legacy/untrusted event shapes.
    f.ws.appendEvent('intake-updated', { intakeId: draft.id, topicId: run.topicId, stage: 'queued', revision: 7, locator: privatePath, text: rawText })
    f.ws.appendEvent('session-message', { sessionId: run.sessionId, text: rawText })
    const response = await f.ok(`events?after=${after}`)
    expect(response).toEqual({ cursor: after + 2, events: [{ seq: after + 1, type: 'intake-updated',
      payload: { intakeId: draft.id, topicId: run.topicId, stage: 'queued', revision: 7 } }] })
    expect(await f.ok(`events?after=${after + 1}`)).toEqual({ cursor: after + 2, events: [] })
    expect(await f.post(`intake/runs/${run.id}/cancel`)).toMatchObject({ stage: 'cancelled' })
    expect(f.agents.intake.cancel).toHaveBeenCalledWith(run.id)
    expect((await f.request(`sessions/${run.sessionId}?includeArchived=true`)).status).toBe(404)
  } finally { await f.close() }
})

it('preserves approved refs, opens only the reserved first chat and retries a failed open without republishing', async () => {
  const f = await fixture()
  try {
    const draft = await f.selected()
    const path = `intake/drafts/${draft.id}`
    const { run } = await f.post(`${path}/organize`, organize(draft, 'approve-run'))
    f.ws.intake.activate(run.sessionId)
    f.ws.intake.progress(run.id, 'reading')
    f.ws.intake.progress(run.id, 'organizing', 1)
    const suggestions = { ...card, coreQuestion: '测量时间是否影响结论？', goal: '核实相关性' }
    f.ws.intake.submit(run.id, { values: suggestions, refs: { coreQuestion: [fragmentId], goal: [fragmentId] } }, [fragment])
    const review = await f.ok(path)
    expect(review).toMatchObject({ stage: 'review', suggestions })
    expect(JSON.stringify(review)).not.toContain(rawText)
    const values = { ...review.suggestions, goal: '人工修订' }
    const input = { ...commit(review, 'confirm-once'), confirmQuestion: true, startChat: true, values }
    f.agents.ensureSession.mockRejectedValueOnce(new Error(privatePath))
    const failed = await f.post(`${path}/commit`, input)
    expect(failed).toMatchObject({ topicId: run.topicId, sessionReady: false, reason: 'SESSION_OPEN_FAILED' })
    expect(f.ws.listBindings()).toHaveLength(1)
    expect(f.sources.preview).toHaveBeenCalledExactlyOnceWith(record(sessionId), { fragmentId }, expect.any(AbortSignal))
    // A stored receipt must recover even when the original provider has since been disabled.
    await f.provider.dispose()
    const saved = await f.post(`${path}/commit`, input)
    expect(saved).toEqual({ ...failed, reason: null, sessionReady: true })
    expect(await f.post(`${path}/commit`, input)).toEqual(saved)
    expect(f.agents.ensureSession).toHaveBeenCalledTimes(2)
    for (const [binding] of f.agents.ensureSession.mock.calls) expect(binding).toEqual({ sessionId: saved.sessionId, topicId: saved.topicId })
    expect((await f.request(`${path}/commit`, 'POST', { ...input, startChat: false })).status).toBe(409)
    expect(f.sources.preview).toHaveBeenCalledTimes(1)
    expect(f.controller.prompt).not.toHaveBeenCalled()
    expect(f.importer.import).not.toHaveBeenCalled()
    expect((await f.ok(`sessions?topicId=${saved.topicId}`))).toMatchObject([{ sessionId: saved.sessionId, presetId: 'werden-supervisor' }])
    const info = await f.ok(`topics/${saved.topicId}/root-question`)
    expect(info.root).toMatchObject({ id: saved.rootId, values, refs: { coreQuestion: [{ sourceId: sessionId, id: fragmentId }] } })
    expect(info.root.refs.goal).toBeUndefined()
    expect(JSON.stringify(info)).not.toContain(rawText)
    const next = await f.post('intake/drafts', { topicId: saved.topicId })
    expect(next).toMatchObject({ isNew: false, rootId: saved.rootId, values, sources: [record(sessionId).ref] })
    const other = await f.post('topics', { title: '隔离' })
    expect((await f.request('sessions', 'POST', { sessionId: saved.sessionId, topicId: other.id })).status).toBe(404)
    expect((await f.request(`sessions/${saved.sessionId}?topicId=${other.id}`)).status).toBe(404)
    expect((await f.request(`sessions/${saved.sessionId}?topicId=${other.id}`, 'DELETE', { expectedRevision: 2 })).status).toBe(404)
    expect((await f.ok(`topics/${other.id}/root-question`)).root).toBeNull()
    const otherDraft = await f.post('intake/drafts', { topicId: other.id })
    expect((await f.request(`intake/drafts/${otherDraft.id}`, 'PATCH', { ...patch(otherDraft, []), rootId: saved.rootId })).status).toBe(400)
    const selected = await f.ok(`intake/drafts/${next.id}`, 'PATCH', patch(next, []))
    const updated = await f.post(`intake/drafts/${next.id}/commit`, { ...commit(selected, 'link-more'), startChat: true })
    expect(updated.sessionId).toBeNull()
    expect(f.ws.intake.links(saved.topicId).items).toHaveLength(1)
    expect(f.ws.listBindings(true)).toHaveLength(1)
    expect(f.agents.ensureSession).toHaveBeenCalledTimes(2)
  } finally { await f.close() }
})

const citedFile = { id: 'cited-fragment-0123456789', sourceId: folderId, fileId, label: 'note.txt · 第 2 行', line: 2, text: rawText, revision: 'file-v1' }
async function preparedReview(f: Awaited<ReturnType<typeof fixture>>) {
  const first = await f.selected()
  const path = `intake/drafts/${first.id}`
  await f.post(`${path}/folders/pick`)
  await f.post(`${path}/folders/pick`, { token, confirm: true })
  const draft = await f.ok(path, 'PATCH', patch(first, [sessionId, folderId]))
  const { run } = await f.post(`${path}/organize`, organize(draft, 'verify-run'))
  f.ws.intake.activate(run.sessionId)
  f.ws.intake.progress(run.id, 'reading')
  f.ws.intake.progress(run.id, 'organizing', 2)
  const suggestions = { ...card, coreQuestion: '测量时间是否影响结论？', goal: '核实相关性', subject: '观察对象' }
  f.ws.intake.submit(run.id, { values: suggestions, refs: { coreQuestion: [citedFile.id], goal: [fragmentId], subject: [citedFile.id] } }, [citedFile, fragment])
  const review = await f.ok(path)
  const input = { ...commit(review, 'verify-commit'), confirmQuestion: true, values: { ...suggestions, goal: '手动指定的目标' } }
  return { path, input, suggestions, review }
}

it('only reopens deduplicated, adopted evidence and checks the file, source, fragment, position and actual revision', async () => {
  const f = await fixture()
  try {
    const { path, input, review } = await preparedReview(f)
    const commitPath = `${path}/commit`
    input.values.coreQuestion = ` ${input.values.coreQuestion} `
    for (const change of [{ sourceId: sessionId }, { id: fragmentId }, { fileId: 'different-file' }, { revision: 'file-v2' }, { line: 3 }, { text: '' }]) {
      f.sources.preview.mockResolvedValueOnce({ fragments: [{ ...citedFile, ...change }], degraded: false, reason: null })
      const failed = await f.request(commitPath, 'POST', input)
      expect(failed.status).toBe(409)
      expect(await failed.json()).toMatchObject({ code: 'SOURCE_CHANGED' })
    }
    expect(await f.ok(path)).toEqual(review)
    expect(f.ws.listBindings()).toHaveLength(0)
    expect(f.ws.snapshot().topics).toHaveLength(0)
    f.sources.preview.mockResolvedValueOnce({ fragments: [citedFile], degraded: false, reason: null })
    const saved = await f.post(commitPath, input)
    expect(f.sources.preview).toHaveBeenCalledTimes(7)
    for (const [row, args] of f.sources.preview.mock.calls) {
      expect(row).toEqual(record(folderId))
      expect(args).toEqual({ fragmentId: citedFile.id, fileId })
    }
    expect(f.sources.collect).not.toHaveBeenCalled()
    const root = f.ws.intake.root(saved.topicId)!
    expect(root.refs.coreQuestion).toMatchObject([{ id: citedFile.id, fileId, revision: 'file-v1' }])
    expect(root.refs.subject).toEqual(root.refs.coreQuestion)
    expect(root.refs.goal).toBeUndefined()
    expect(JSON.stringify(root)).not.toContain(rawText)
  } finally { await f.close() }
})

it.each(['manual', 'links'] as const)('blocks missing-plugin adoptions but permits %s saves without reading any source', async mode => {
  const f = await fixture()
  try {
    const { path, input } = await preparedReview(f)
    await f.provider.dispose()
    const failed = await f.request(`${path}/commit`, 'POST', input)
    expect(failed.status).toBe(503)
    expect(await failed.json()).toMatchObject({ code: 'PLUGIN_ABSENT' })
    expect(f.ws.snapshot().topics).toHaveLength(0)
    const chosen = mode === 'manual'
      ? { ...input, values: { ...card, coreQuestion: '新写的问题？' } }
      : { ...input, confirmQuestion: false }
    const saved = await f.post(`${path}/commit`, chosen)
    expect(f.sources.preview).not.toHaveBeenCalled()
    expect(f.ws.intake.root(saved.topicId)?.refs ?? {}).toEqual({})
    expect(Boolean(saved.rootId)).toBe(mode === 'manual')
  } finally { await f.close() }
})

it.each(['revoke', 'modify'] as const)('prevents a late verification from publishing after a concurrent %s operation', async action => {
  const f = await fixture()
  try {
    const { path, input, suggestions, review } = await preparedReview(f)
    const entered = Promise.withResolvers<void>(), release = Promise.withResolvers<void>()
    f.sources.preview.mockImplementationOnce(async () => {
      entered.resolve()
      await release.promise
      return { fragments: [fragment], degraded: false, reason: null }
    })
    const selection = { ...input, values: { ...card, coreQuestion: '手动问题', goal: ` ${suggestions.goal} ` } }
    const pending = f.request(`${path}/commit`, 'POST', selection)
    await entered.promise
    if (action === 'revoke') await f.post('source-catalog/consent', { enabled: false })
    else await f.ok(path, 'PATCH', patch(review, []))
    release.resolve()
    const failed = await pending
    expect(failed.status).toBe(action === 'revoke' ? 403 : 409)
    expect(await failed.json()).toMatchObject({ code: action === 'revoke' ? 'SOURCE_PERMISSION_REQUIRED' : 'VERSION_CONFLICT' })
    expect(f.ws.snapshot().topics).toHaveLength(0)
    expect(f.sources.preview).toHaveBeenCalledExactlyOnceWith(record(sessionId), { fragmentId }, expect.any(AbortSignal))
  } finally { await f.close() }
})

it('cancels the precise worker on detach, revoke or discard without archiving a parent topic', async () => {
  const f = await fixture()
  try {
    const first = await f.selected()
    const { topicId } = await f.post(`intake/drafts/${first.id}/commit`, commit(first, 'existing'))
    const draft = await f.post('intake/drafts', { topicId })
    const live = await f.post(`intake/drafts/${draft.id}/organize`, organize(draft, 'detach'))
    const linked = `topics/${topicId}/sources`
    expect(await f.ok(linked, 'PATCH', { expectedRevision: 1, ids: [] })).toEqual({ revision: 2, items: [] })
    expect(await f.ok(`intake/runs/${live.run.id}`)).toMatchObject({ stage: 'stale' })
    expect(f.agents.intake.cancel).toHaveBeenCalledWith(live.run.id)
    const second = await f.selected(topicId)
    const another = await f.post(`intake/drafts/${second.id}/organize`, organize(second, 'revoke'))
    await f.post('source-catalog/consent', { enabled: false })
    expect(f.agents.intake.cancel).toHaveBeenCalledWith(another.run.id)
    expect(await f.ok(`intake/runs/${another.run.id}`)).toMatchObject({ stage: 'cancelled', reason: 'SOURCE_PERMISSION_REQUIRED' })
    const third = await f.selected(topicId)
    const current = await f.post(`intake/drafts/${third.id}/organize`, organize(third, 'discard'))
    expect((await f.request(`intake/drafts/${third.id}`, 'DELETE', { expectedRevision: third.revision })).status).toBe(409)
    expect(f.agents.intake.cancel).not.toHaveBeenCalledWith(current.run.id)
    await f.ok(`intake/drafts/${third.id}`, 'DELETE', { expectedRevision: current.revision })
    expect(f.agents.intake.cancel).toHaveBeenCalledWith(current.run.id)
    expect((await f.ok('intake/overview')).topics).toMatchObject([{ id: topicId, sessionCount: 0 }])
    expect(f.sources.clear).toHaveBeenCalledTimes(1)
  } finally { await f.close() }
})

it('checks the scope again after preview and never returns stale text or provider diagnostics', async () => {
  const f = await fixture()
  try {
    const draft = await f.selected()
    const { topicId } = await f.post(`intake/drafts/${draft.id}/commit`, commit(draft, 'prior'))
    const path = `topics/${topicId}/sources`
    const preview = () => f.request(`${path}/preview`, 'POST', { sourceId: sessionId })
    f.sources.preview.mockRejectedValueOnce(Object.assign(new Error(privatePath), { code: 'SOURCE_CHANGED', cause: rawText }))
      .mockRejectedValueOnce(Object.assign(new Error(rawText), { code: privatePath }))
    const changed = await preview()
    expect(changed.status).toBe(409)
    expect(await changed.json()).toEqual({ code: 'SOURCE_CHANGED', message: '来源已变更，请重新选择' })
    const unknown = await preview()
    expect(unknown.status).toBe(500)
    expect(await unknown.json()).toEqual({ code: 'INTAKE_FAILED', message: '课题导入操作失败，请稍后重试' })
    const started = Promise.withResolvers<void>(), ready = Promise.withResolvers<void>()
    f.sources.preview.mockImplementationOnce(async () => {
      started.resolve()
      await ready.promise
      return { fragments: [fragment], degraded: false, reason: null }
    })
    const pending = preview()
    await started.promise
    await f.ok(path, 'PATCH', { expectedRevision: 1, ids: [] })
    ready.resolve()
    const stale = await pending
    expect(stale.status).toBe(404)
    expect(await stale.text()).not.toContain(rawText)
  } finally { await f.close() }
})

it.each(['peer', 'dispose'] as const)('propagates %s cancellation and prevents a late selection from mutating a draft', async action => {
  const f = await fixture()
  try {
    await f.post('source-catalog/consent', { enabled: true })
    await f.post('source-catalog/search')
    const draft = await f.post('intake/drafts')
    const started = Promise.withResolvers<AbortSignal>()
    f.sources.resolve.mockImplementationOnce(async (id, signal) => {
      started.resolve(signal)
      await new Promise<void>(resolve => signal.addEventListener('abort', () => resolve(), { once: true }))
      // Simulate a provider that resolves after cancellation instead of throwing.
      return record(id)
    })
    const pending = f.request(`intake/drafts/${draft.id}`, 'PATCH', patch(draft))
    const signal = await started.promise
    expect(signal.aborted).toBe(false)
    if (action === 'peer') f.peer.abort()
    else await f.fiber.dispose()
    expect(signal.aborted).toBe(true)
    const response = await pending
    expect(response.status).toBe(499)
    expect(await response.json()).toMatchObject({ code: 'ABORTED' })
    expect(f.ws.intake.draft(draft.id)).toEqual(draft)
  } finally { await f.close() }
})

it('requires the chosen question revision and refuses a concurrent edit instead of silently switching the root', async () => {
  const f = await fixture()
  try {
    const topic = await f.post('topics', { title: card.title })
    const initial = { topicId: topic.id, id: 'q-original', code: 'Q1', title: '已有问题', focusTier: 'active' as const,
      what: '最初的目标？', why: '背景', how: '方法', progress: '' }
    f.ws.questionCanvas.upsertQuestion(initial)
    const draft = await f.post('intake/drafts', { topicId: topic.id })
    const path = `intake/drafts/${draft.id}`
    const root = `topics/${topic.id}/root-question`
    const [choice] = (await f.ok(root)).candidates
    expect(choice).toMatchObject({ id: initial.id, values: { ...card, coreQuestion: initial.what }, revision: expect.any(Number) })
    const input = { ...patch(draft, []), rootId: choice.id, rootRevision: choice.revision, values: choice.values }
    expect((await f.request(path, 'PATCH', { ...input, rootRevision: -1 })).status).toBe(400)
    f.ws.questionCanvas.upsertQuestion({ ...initial, what: '另一次编辑' })
    expect((await f.request(path, 'PATCH', input)).status).toBe(409)
    const [now] = (await f.ok(root)).candidates
    const selected = await f.ok(path, 'PATCH', { ...input, rootRevision: now.revision, values: now.values })
    expect(selected.rootId).toBe(initial.id)
    expect((await f.ok(root)).root).toBeNull()
  } finally { await f.close() }
})

it('pins folder offers per draft; saving consumes the temporary grant without weakening stored preview or manual edits', async () => {
  const f = await fixture()
  try {
    const draft = await f.post('intake/drafts')
    const path = `intake/drafts/${draft.id}`
    await f.post(`${path}/folders/pick`)
    await f.post(`${path}/folders/pick`, { token, confirm: true })
    const change = { ...patch(draft, [folderId]), excluded: [fileId] }
    f.sources.resolve.mockResolvedValueOnce({ ...record(folderId), ref: { ...record(folderId).ref, revision: 'another-draft-revision' } })
    const stale = await f.request(path, 'PATCH', change)
    expect(stale.status).toBe(409)
    expect(await stale.json()).toMatchObject({ code: 'SOURCE_CHANGED' })
    const saved = await f.ok(path, 'PATCH', change)
    expect(saved).toMatchObject({ sources: [record(folderId).ref], excluded: [fileId] })
    f.sources.resolve.mockClear()
    await f.post(`${path}/preview`, { sourceId: folderId, fileId })
    expect(f.sources.resolve).not.toHaveBeenCalled()
    await f.provider.dispose()
    const edited = await f.ok(path, 'PATCH', { ...change, expectedRevision: saved.revision })
    const receipt = await f.post(`${path}/commit`, commit(edited, 'retain'))
    expect((await f.ok(`topics/${receipt.topicId}/sources`)).items).toEqual([record(folderId).ref])
  } finally { await f.close() }
})

it('keeps independent page tickets for a repeated DSH ID; neither a draft nor a link receives a transient ticket', async () => {
  const f = await fixture()
  try {
    const first = 'a'.repeat(43), second = 'b'.repeat(43), unrelated = 'c'.repeat(43)
    const otherId = 'different-source-0123456789'
    const page = (ticket: string) => ({
      items: [{ ...record(sessionId).ref, ticket: unrelated }], sources: [], degraded: false, reason: null,
      tickets: { [sessionId]: ticket, [otherId]: unrelated },
    })
    f.sources.search.mockResolvedValueOnce(page(first)).mockResolvedValueOnce(page(second))
    f.sources.resolve.mockImplementation(async (id, _signal, ticket) => {
      const revision = ticket === first ? 'cut-10' : 'cut-20'
      return { ref: { ...record(id).ref, revision, ...(ticket ? { ticket } : {}) }, locator: revision }
    })
    f.sources.preview.mockImplementation(async row => ({ fragments: [{ ...fragment, revision: row.ref.revision }], degraded: false, reason: null }))
    await f.post('source-catalog/consent', { enabled: true })
    const preview = (ticket: string) => f.post('source-catalog/preview', { sourceId: sessionId, ticket })
    const offered = await f.post('source-catalog/search')
    expect(offered).toEqual({ items: [{ ...record(sessionId).ref, ticket: first }], sources: [], degraded: false, reason: null })
    expect((await preview(first)).fragments[0].revision).toBe('cut-10')
    const again = await f.post('source-catalog/search', { refresh: true })
    expect(again.items[0].ticket).toBe(second)
    expect((await preview(second)).fragments[0].revision).toBe('cut-20')
    expect((await preview(first)).fragments[0].revision).toBe('cut-10')
    expect(f.sources.resolve.mock.calls.map(([, , ticket]) => ticket)).toEqual([first, second, first])

    const draft = await f.post('intake/drafts')
    const path = `intake/drafts/${draft.id}`
    const selected = await f.ok(path, 'PATCH', { ...patch(draft), tickets: { [sessionId]: first } })
    expect(selected.sources).toEqual([{ ...record(sessionId).ref, revision: 'cut-10' }])
    const topic = await f.post('topics', { title: '独立选择' })
    const links = `topics/${topic.id}/sources`
    const result = await f.ok(links, 'PATCH', { expectedRevision: 0, ids: [sessionId], tickets: { [sessionId]: second } })
    expect(result.items).toEqual([{ ...record(sessionId).ref, revision: 'cut-20' }])
    // Retained rows do not consult another search result, even if it has an otherwise valid ticket.
    f.sources.resolve.mockClear()
    const retained = await f.ok(path, 'PATCH', { ...patch(selected), tickets: { [sessionId]: second } })
    expect(retained.sources).toEqual(selected.sources)
    expect(await f.ok(links, 'PATCH', { expectedRevision: result.revision, ids: [sessionId], tickets: { [sessionId]: first } })).toEqual(result)
    expect(f.sources.resolve).not.toHaveBeenCalled()
    expect((await f.post(`${path}/preview`, { sourceId: sessionId })).fragments[0].revision).toBe('cut-10')
    expect((await f.post(`${links}/preview`, { sourceId: sessionId })).fragments[0].revision).toBe('cut-20')
    const stored = JSON.stringify([f.ws.intake.retained('draft', draft.id), f.ws.intake.retained('topic', topic.id),
      f.ws.intake.record(sessionId), f.ws.intake.overview(), f.ws.eventsSince(0)])
    for (const ticket of [first, second, unrelated]) expect(stored).not.toContain(ticket)
    f.sources.resolve.mockResolvedValueOnce(record(sessionId))
    const drift = await f.request('source-catalog/preview', 'POST', { sourceId: sessionId, ticket: first })
    expect(drift.status).toBe(409)
    expect(await drift.json()).toMatchObject({ code: 'SOURCE_CHANGED' })
  } finally { await f.close() }
})

it('rejects missing, forged, mismatched, revoked or expired tickets before asking the source service to resolve', async () => {
  const f = await fixture()
  try {
    const valid = 'a'.repeat(43), forged = 'x'.repeat(43), otherId = 'another-selection-0123456789'
    f.sources.search.mockResolvedValue({ items: [record(sessionId).ref], sources: [], degraded: false, reason: null,
      tickets: { [sessionId]: valid, [otherId]: forged } })
    await f.post('source-catalog/consent', { enabled: true })
    await f.post('source-catalog/search')
    const draft = await f.post('intake/drafts')
    const path = `intake/drafts/${draft.id}`
    const topic = await f.post('topics', { title: '未选材' })
    const link = `topics/${topic.id}/sources`
    for (const ticket of [undefined, forged]) {
      const tickets = ticket === undefined ? undefined : { [sessionId]: ticket }
      expect((await f.request('source-catalog/preview', 'POST', { sourceId: sessionId, ticket })).status).toBe(403)
      expect((await f.request(path, 'PATCH', { ...patch(draft), tickets })).status).toBe(403)
      expect((await f.request(link, 'PATCH', { expectedRevision: 0, ids: [sessionId], tickets })).status).toBe(403)
    }
    for (const tickets of [null, [], { [sessionId]: 42 }, { [sessionId]: privatePath }, { [otherId]: valid }]) {
      expect((await f.request(path, 'PATCH', { ...patch(draft), tickets })).status).toBe(400)
    }
    expect((await f.request('source-catalog/preview', 'POST', { sourceId: otherId, ticket: valid })).status).toBe(403)
    expect((await f.request(`${path}/preview`, 'POST', { sourceId: sessionId, ticket: valid })).status).toBe(400)
    expect((await f.request(`${link}/preview`, 'POST', { sourceId: sessionId, ticket: valid })).status).toBe(400)
    await f.post('source-catalog/consent', { enabled: false })
    await f.post('source-catalog/consent', { enabled: true })
    expect((await f.request('source-catalog/preview', 'POST', { sourceId: sessionId, ticket: valid })).status).toBe(403)
    await f.post('source-catalog/search')
    const time = vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 16 * 60_000)
    try {
      expect((await f.request(path, 'PATCH', { ...patch(draft), tickets: { [sessionId]: valid } })).status).toBe(403)
    } finally { time.mockRestore() }
    expect(await f.ok(path)).toEqual(draft)
    expect(await f.ok(link)).toEqual({ items: [], revision: 0 })
    expect(f.sources.resolve).not.toHaveBeenCalled()
    expect(f.sources.preview).not.toHaveBeenCalled()
  } finally { await f.close() }
})

it('accepts only an explicit boolean for manual reset and drops old suggestions without invoking a provider', async () => {
  const f = await fixture()
  try {
    const { path, review } = await preparedReview(f)
    await f.provider.dispose()
    const input = { ...patch(review, []), values: { ...card, coreQuestion: '手动填写' } }
    expect((await f.request(path, 'PATCH', { ...input, manualReset: 'true' })).status).toBe(400)
    expect((await f.request(path, 'PATCH', { ...input, manualReset: true, sourceIds: [sessionId] })).status).toBe(400)
    const stale = await f.ok(path, 'PATCH', { ...input, manualReset: false })
    expect(stale.stage).toBe('stale')
    const reset = await f.ok(path, 'PATCH', { ...input, expectedRevision: stale.revision, manualReset: true })
    expect(reset).toMatchObject({ stage: 'editing', run: null, refs: {}, excluded: [], sources: [], values: input.values })
    expect(reset.suggestions).toBeUndefined()
    const receipt = await f.post(`${path}/commit`, { ...commit(reset, 'manual-reset-confirm'), confirmQuestion: true })
    expect(f.ws.intake.root(receipt.topicId)?.values).toEqual(input.values)
    expect(f.sources.preview).not.toHaveBeenCalled()
  } finally { await f.close() }
})
