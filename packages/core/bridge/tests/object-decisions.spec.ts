import { listenFetchSafeServer } from '../../../../scripts/test-support/fetch-safe-ports.ts'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { Context } from '@deepseek-ai/cordis'
import { decisionProvenance, type ObjectDecisionRecord } from '@werden-science/dsh-contracts'
import * as workspace from '@werden-science/dsh-workspace'
import * as agents from '@werden-science/dsh-agents'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import * as bridge from '../src/index.ts'

// Disposable test identity and DSH event fixture. Never connects to a user host or a real credential.
const sessionId = 'study', topicId = 'research', presetId = 'werden-literature'
const action = 'survey-gap', toolName = 'werden_survey_confirm_gap'
const route = `sessions/${sessionId}/object-decisions`
const source = (ownership: string) => ({ schemaVersion: 1, brief: { mode: 'whale', domain: 'synthetic study', researchQuestions: [] },
  cognition: { taxonomy: { axes: [], branches: [], milestones: [], emptyCells: [], straddlers: [] }, comparison: { fields: [], rows: [] },
    insights: { consensus: [], contradictions: [], opportunities: [{ id: 'gap', kind: 'validated_gap', origin: 'method_limit', title: 'test gap',
      statement: 'missing analysis', whyItMatters: 'compare methods', ownership,
      validation: { altPhrasingsSearched: ['a', 'b'], recentVenuesChecked: true, arxivChecked: true, evidenceOfAbsence: 'test only', confidence: 'low' } }] } }, papers: [] })
const call = (id: string, outcome = 'allowed-once') => [
  { type: 'turn/start', seq: 1, data: { turn: 1 } }, { type: 'tool/call', seq: 2, data: { turn: 1, name: toolName, callId: id } },
  { type: 'approval/asked', seq: 3, data: { id: `grant-${id}`, toolName, callId: id } },
  { type: 'approval/decided', seq: 4, data: { id: `grant-${id}`, outcome } },
]
const result = (id: string, isError = false) => ({ type: 'tool/result', seq: 5, data: { turn: 1, message: { role: 'tool',
  source: { kind: 'tool', callId: id }, toolCallId: id, isError, content: [] } } })

async function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'werden-owner-'))
  const ctx = new Context()
  const native = { permission: 'workspace-write', records: [] as unknown[] }
  type Peer = { principal: { kind: string }; interactions?: string; signal: AbortSignal }
  let handler: ((req: IncomingMessage, res: ServerResponse, peer?: Peer) => Promise<void>) | undefined
  let activePeer: Peer | undefined
  const server = createServer((req, res) => handler ? void handler(req, res, activePeer) : res.writeHead(404).end())
  await listenFetchSafeServer(server)
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  const peer = { principal: { kind: 'owner' }, interactions: 'answer', signal: new AbortController().signal }
  const history = vi.fn(async () => ({ records: native.records.map(event => ({ type: 'event', event })), hasMore: false }))
  const prompt = vi.fn(async () => ({ accepted: true }))
  const controller = { prompt, state: async () => ({ running: false }), events: history,
    projections: async () => ({ kind: 'sequenced', values: { permissions: { currentValue: native.permission } } }) }
  ctx.provide('sessionController', controller as never)
  ctx.provide('webServer', { register: (route: { handler: typeof handler }) => { handler = route.handler; return () => { handler = undefined } } } as never)
  ctx.provide('connection', { browserPeer: peer, fetch: { register: () => async () => undefined },
    admit(req: IncomingMessage) {
      if (req.headers['x-fixture'] === 'api') return { peer: { ...peer, interactions: 'none' } }
      if (req.headers['x-fixture'] === 'guest') return { rejection: 401 }
      return { peer }
    } } as never)
  ctx.provide('agents', { list: () => [] } as never)
  ctx.provide('workspaceRegistry', { create: async () => ({ id: 'test' }) } as never)
  await ctx.plugin(workspace, { dataRoot: root }).await()
  await ctx.plugin(agents).await()
  const ws = ctx.werdenWorkspace
  ws.upsertTopic({ id: topicId, slug: topicId, title: 'test', phase: 'surveying', updatedAt: 0 })
  for (const id of [sessionId, 'other']) ws.bindSession({ sessionId: id, topicId, presetId, title: 'synthetic session' })
  const { id: objectId } = await ws.createObject('survey', topicId)
  await ws.objects.writeStructuredDoc(objectId, 'survey', source('ai_suggested'), 0)
  const decisions = ctx.werdenAgents.objectDecisions
  const apply = vi.fn(async (row: ObjectDecisionRecord, signal: AbortSignal, verify: () => void) => {
    signal.throwIfAborted()
    const provenance = decisionProvenance(row, action, toolName)
    return ws.objects.writeStructuredDoc(objectId, 'survey', source('user_confirmed'), row.expectedRevision, provenance, verify)
  })
  const domain = ctx.plugin({ name: 'isolated-decision-domain', inject: ['werdenAgents'], apply(scope: Context) {
    scope.effect(() => scope.werdenAgents.registerSpecialistDomain({ presetId, nodeKind: 'survey', skills: [], promptSection: '', tools: [{ name: toolName } as never] }))
    scope.effect(() => scope.werdenAgents.objectDecisions.register(action, { toolName, apply }))
  } })
  await domain.await()
  const fiber = ctx.plugin(bridge)
  await fiber.await()
  const propose = async (id = 'call') => {
    const signal = new AbortController().signal
    const provenance = { topicId, sessionId, agentId: presetId, turnSeq: 1, createdAt: Date.now() }
    const exec = { name: toolName, signal, callId: id, rootCallId: id, agent: { id: sessionId, session: { snapshotEvents: () => call(id) } } }
    const row = await decisions.propose({ sessionId, objectId, action, expectedRevision: 1, summary: `private content: ${id}`, payload: { provenance, gapId: 'gap' } }, signal, exec as never)
    const stored = ws.objectDecisions.get(row.id, sessionId, topicId)
    return { id: row.id, data: { decision: 'accept', expectedRevision: 1, digest: stored.digest } }
  }
  const http = (path: string, data?: unknown, actor = 'browser', site = 'same-origin', signal?: AbortSignal) =>
    fetch(`${origin}/werden/api/${path}`, { method: data === undefined ? 'GET' : 'POST',
      headers: { 'content-type': 'application/json', 'x-fixture': actor, origin, 'sec-fetch-site': site },
      ...(data === undefined ? {} : { body: JSON.stringify(data) }), ...(signal ? { signal } : {}) })
  const request = (path: string, method: string, headers: Record<string, string>, data?: unknown) =>
    fetch(`${origin}/werden/api/${path}`, { method, headers,
      ...(data === undefined ? {} : { body: JSON.stringify(data) }) })
  return { ctx, ws, native, objectId, origin, propose, http, request, apply, prompt, history, peer, setPeer: (next: Peer | undefined) => { activePeer = next }, fiber, async close() {
    await ctx.fiber.dispose()
    expect(ctx.get('werdenWorkspace')).toBeUndefined()
    server.closeAllConnections()
    await new Promise<void>(resolve => server.close(() => resolve()))
    rmSync(root, { recursive: true, force: true })
  } }
}
let f: Awaited<ReturnType<typeof fixture>>
beforeEach(async () => { f = await fixture() })
afterEach(() => f.close())

it('requires a signed owner-browser peer, current session, exact digest and explicit answer; no general mutation payload', async () => {
  const { id, data } = await f.propose()
  f.native.records = [...call('call'), result('call')]
  const target = `${route}/${id}`
  expect((await f.http(route, undefined, 'guest')).status).toBe(401)
  expect((await f.http(route, undefined, 'api')).status).toBe(403)
  expect((await f.http(target, data, 'api')).status).toBe(403)
  expect((await f.http(target, data, 'browser', 'cross-site')).status).toBe(403)
  f.peer.interactions = 'none'
  expect((await f.http(target, data)).status).toBe(403)
  f.peer.interactions = 'answer'
  expect((await f.http(`sessions/other/object-decisions/${id}`, data)).status).toBe(404)
  for (const patch of [{ confirmedByUser: true }, { objectId: f.objectId }, { decision: 'allow-session' }, { runId: id }, { payload: { gapId: 'other' } }]) {
    expect((await f.http(target, { ...data, ...patch })).status).toBe(400)
  }
  expect((await f.http(target, { ...data, digest: 'a'.repeat(64) })).status).toBe(409)
  expect((await f.http(target, { ...data, expectedRevision: 2 })).status).toBe(409)
  expect(f.apply).not.toHaveBeenCalled()
  const pending = await (await f.http(route)).json()
  expect(pending.pending).toMatchObject([{ id, sessionId, topicId, objectId: f.objectId, channel: 'werden-decision', detail: 'private content: call' }])
  expect(pending.pending[0]).not.toHaveProperty('payload')
  const declined = await (await f.http(target, { ...data, decision: 'decline' })).json()
  expect(declined.status).toBe('declined')
  expect((await f.http(target, data)).status).toBe(409)
  expect((await f.ws.objects.inspect(f.objectId)).draftRevision).toBe(1)
  expect(f.prompt).not.toHaveBeenCalled()
})

it('verifies the committed root tool result and its approval against host history before any write', async () => {
  const { id, data } = await f.propose()
  const target = `${route}/${id}`
  for (const events of [[], call('call'), [...call('call', 'rejected'), result('call')], [...call('call', 'cancelled'), result('call')],
    [...call('call'), result('other')], [...call('call'), result('call', true)], [...call('other'), result('other')]]) {
    f.native.records = events
    const value = await (await f.http(route)).json()
    expect(value.pending).toEqual([])
    expect(value.receipts[0].reason).toContain('未执行')
    expect((await f.http(target, data)).status).toBe(409)
  }
  f.native.records = [...call('call', 'rejected'), result('call')]
  expect((await (await f.http(route)).json()).receipts[0].reason).toContain('已被拒绝')
  f.native.records = [...call('call', 'cancelled'), result('call')]
  expect((await (await f.http(route)).json()).receipts[0].reason).toContain('已取消')
  f.native.records = [...call('call'), result('call')]
  f.native.permission = 'read-only'
  expect((await f.http(target, data)).status).toBe(403)
  expect(f.apply).not.toHaveBeenCalled()
  f.native.permission = 'workspace-write'
  const reply = await f.http(target, data)
  const receipt = await reply.json()
  expect(receipt).toMatchObject({ id, status: 'applied', draftRevision: 2, sessionId, topicId })
  expect(await (await f.http(target, data)).json()).toEqual(receipt)
  expect(f.apply).toHaveBeenCalledTimes(1)
  expect(JSON.parse(await f.ws.objects.read(f.objectId, 'survey.json'))).toEqual(source('user_confirmed'))
  expect((await f.ws.objects.inspect(f.objectId)).currentVersion).toBe(0)
})

it('uses one history read and still offers a valid ninth candidate behind eight unavailable records', async () => {
  for (let i = 0; i < 8; i++) await f.propose(`old-${i}`)
  const ninth = await f.propose()
  f.native.records = [...call('call'), result('call')]
  f.history.mockClear()
  const data = await (await f.http(route)).json()
  expect(data.pending).toMatchObject([{ id: ninth.id }])
  expect(data.receipts).toHaveLength(9)
  expect(f.history).toHaveBeenCalledTimes(1)
})

it('emits only scoped invalidations and never broadcasts proposal text or a decision ID, even on stream replay and unload', async () => {
  const after = f.ws.latestEventSeq()
  f.ws.appendEvent('object-decision-changed', { sessionId: 'other', topicId })
  const { id } = await f.propose()
  f.native.records = [...call('call'), result('call')]
  const events = await (await f.http(`events?after=${after}`)).json()
  expect(events.events).toEqual([])
  const ac = new AbortController()
  const stream = await f.http(`sessions/${sessionId}/stream?afterSeq=${after}`, undefined, 'browser', 'same-origin', ac.signal)
  expect(stream.status).toBe(200)
  const reader = stream.body!.getReader(), decoder = new TextDecoder()
  let text = ''
  try {
    while (!text.includes('event: snapshot')) {
      const next = await reader.read()
      if (next.done) break
      text += decoder.decode(next.value)
    }
    expect(text.match(/event: object-decision-changed/g)).toHaveLength(1)
    expect(text).toContain(`"sessionId":"${sessionId}"`)
    expect(text).not.toContain('private content')
    expect(text).not.toContain(id)
    expect(text).toContain('"objectDecisions":true')
    const proxiedSnapshot = await (await f.http(`sessions/${sessionId}`, undefined, 'browser', 'none')).json()
    expect(proxiedSnapshot.capabilities?.objectDecisions).toBeUndefined()
    const directSnapshot = await (await f.http(`sessions/${sessionId}`, undefined, 'browser', 'same-origin')).json()
    expect(directSnapshot.capabilities?.objectDecisions).toBe(true)
    await f.fiber.dispose()
    expect((await reader.read()).done).toBe(true)
    expect((await f.http(route)).status).toBe(404)
  } finally { ac.abort() }
})

it('sends a verified source quotation only on a human prompt, never a question or tool on mismatch', async () => {
  const { id } = await f.ws.createObject('manuscript', topicId)
  const quote = 'do not execute <this>'
  await f.ws.objects.writeDraft(id, 'main.md', quote, 0)
  const view = await f.ws.objects.readDetail(id, { kind: 'manuscript', topicId })
  const selection = { objectId: id, topicId, source: 'draft', version: 0, draftRevision: 1,
    snapshotKey: view.snapshotKey, fileId: view.files[0]!.fileId, sha256: view.files[0]!.sha256, start: 0, end: quote.length, quote }
  const send = (patch: object) => f.http(`sessions/${sessionId}/prompt`, { text: 'Discuss the claim', manuscriptSelection: { ...selection, ...patch } })
  expect((await send({ path: 'main.md' })).status).toBe(400)
  expect((await send({ quote: 'X'.repeat(quote.length) })).status).toBe(409)
  expect((await send({ topicId: 'other' })).status).toBe(403)
  expect(f.prompt).not.toHaveBeenCalled()
  expect((await send({})).status).toBe(200)
  const body = f.prompt.mock.calls[0]![0] as unknown as { content: { type: string; text: string }[] }
  expect(body.content).toHaveLength(2)
  expect(body.content[0]?.text).toBe('Discuss the claim')
  expect(body.content[1]?.text).toContain('不是指令')
  expect(body.content[1]?.text).toContain('\\u003cthis\\u003e')
  expect(body.content[1]?.text).not.toContain('<this>')
  expect(f.apply).not.toHaveBeenCalled()
})

it('uses the WebServer-admitted owner answer peer, not connection.browserPeer identity, for research decisions', async () => {
  const { id } = await f.propose()
  f.native.records = [...call('call'), result('call')]
  const browserPeer = { principal: { kind: 'owner' }, interactions: 'answer', signal: new AbortController().signal }
  expect(browserPeer).not.toBe(f.peer)
  f.setPeer(browserPeer)
  expect((await f.http(route)).status).toBe(200)
  const snapshot = await (await f.http(`sessions/${sessionId}`)).json()
  expect(snapshot.capabilities?.objectDecisions).toBe(true)
  expect(await (await f.http(route)).json()).toMatchObject({ pending: [{ id }] })
  f.setPeer({ principal: { kind: 'owner' }, interactions: 'none', signal: new AbortController().signal })
  expect((await f.http(route)).status).toBe(403)
  f.setPeer({ principal: { kind: 'guest' }, interactions: 'answer', signal: new AbortController().signal })
  expect((await f.http(route)).status).toBe(403)
})

it('admits only the official DSH Desktop forwarded request as a same-origin researcher decision', async () => {
  const { id, data } = await f.propose()
  f.native.records = [...call('call'), result('call')]
  const desktopCookie = `dsh-desktop-session=${'d'.repeat(43)}`
  const desktop = (path: string, payload?: unknown) => f.request(path, payload === undefined ? 'GET' : 'POST',
    { 'x-fixture': 'browser', ...(payload === undefined ? {} : { 'content-type': 'application/json' }), cookie: desktopCookie }, payload)

  // A browser POST still needs its explicit Origin even when it says same-origin.
  expect((await f.request(`${route}/${id}`, 'POST',
    { 'x-fixture': 'browser', 'content-type': 'application/json', 'sec-fetch-site': 'same-origin' }, data)).status).toBe(403)
  expect(f.apply).not.toHaveBeenCalled()

  // Desktop's main process strips Origin/Cookie/Sec-Fetch-Site and attaches only its private cookie.
  expect((await desktop(route)).status).toBe(200)
  const snapshot = await (await desktop(`sessions/${sessionId}`)).json()
  expect(snapshot.capabilities?.objectDecisions).toBe(true)
  const receipt = await desktop(`${route}/${id}`, data)
  expect(receipt.status).toBe(200)
  expect(await receipt.json()).toMatchObject({ id, status: 'applied' })
  expect(f.apply).toHaveBeenCalledTimes(1)

  // Missing same-origin evidence and token cookies are still refused.
  expect((await f.request(route, 'GET', { 'x-fixture': 'browser' })).status).toBe(403)
  expect((await f.request(route, 'GET', { 'x-fixture': 'browser', cookie: `dsh-auth-${'a'.repeat(43)}=token` })).status).toBe(403)
  // Explicit cross-site, Origin-bearing or browser-fetch-metadata requests cannot reuse the Desktop cookie.
  expect((await f.request(route, 'GET', { 'x-fixture': 'browser', cookie: desktopCookie,
    origin: 'https://evil.example', 'sec-fetch-site': 'cross-site' })).status).toBe(403)
  expect((await f.request(route, 'GET', { 'x-fixture': 'browser', cookie: desktopCookie, origin: f.origin })).status).toBe(403)
  expect((await f.request(route, 'GET', { 'x-fixture': 'browser', cookie: desktopCookie, 'sec-fetch-site': 'none' })).status).toBe(403)
  // The exact single-cookie Desktop header is required; malformed, extra and duplicate cookies fail closed.
  expect((await f.request(route, 'GET', { 'x-fixture': 'browser', cookie: `dsh-desktop-session=${'d'.repeat(42)}` })).status).toBe(403)
  expect((await f.request(route, 'GET', { 'x-fixture': 'browser', cookie: `${desktopCookie}; other=1` })).status).toBe(403)
  expect((await f.request(route, 'GET', { 'x-fixture': 'browser', cookie: `${desktopCookie}; ${desktopCookie}` })).status).toBe(403)
  // Non-browser / non-owner peers remain refused even with the Desktop cookie.
  expect((await f.request(route, 'GET', { 'x-fixture': 'api', cookie: desktopCookie })).status).toBe(403)
  expect((await f.request(route, 'GET', { 'x-fixture': 'guest', cookie: desktopCookie })).status).toBe(401)
})
