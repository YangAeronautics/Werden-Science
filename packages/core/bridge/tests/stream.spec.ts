import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import { expect, it, vi } from 'vitest'
import { PreferencesStore } from '@werden-science/dsh-workspace'
import * as plugin from '../src/index.ts'
import { sessionActivity } from '../src/stream.ts'

// Node's WHATWG/undici fetch rejects these ports with TypeError("bad port") even on loopback.
// listen(0) can assign one of them, so bind again until the kernel gives a fetch-safe port.
const FETCH_BLOCKED_PORTS = new Set([
  1, 7, 9, 11, 13, 15, 17, 19, 20, 21, 22, 23, 25, 37, 42, 43, 53, 69, 77, 79, 87, 95,
  101, 102, 103, 104, 109, 110, 111, 113, 115, 117, 119, 123, 135, 137, 139, 143, 161, 179,
  389, 427, 465, 512, 513, 514, 515, 526, 530, 531, 532, 540, 548, 554, 556, 563, 587, 601,
  636, 989, 990, 993, 995, 1719, 1720, 1723, 2049, 3659, 4045, 4190, 5060, 5061, 6000, 6566,
  6665, 6666, 6667, 6668, 6669, 6679, 6697, 10080,
])

async function listenOnFetchSafePort(server: Server): Promise<number> {
  for (let attempt = 0; attempt < 20; attempt += 1) {
    await new Promise<void>((resolve, reject) => {
      const onError = (error: Error) => {
        server.off('listening', onListening)
        reject(error)
      }
      const onListening = () => {
        server.off('error', onError)
        resolve()
      }
      server.once('error', onError)
      server.once('listening', onListening)
      server.listen(0, '127.0.0.1')
    })
    const address = server.address()
    const port = typeof address === 'object' && address ? address.port : 0
    if (port > 0 && !FETCH_BLOCKED_PORTS.has(port)) return port
    await new Promise<void>(resolve => server.close(() => resolve()))
  }
  throw new Error('unable to allocate a fetch-safe local port')
}

async function fixture(readHistory = async (): Promise<{ records: []; hasMore: boolean }> => ({ records: [], hasMore: false })) {
  const dir = mkdtempSync(join(tmpdir(), 'werden-bridge-stream-'))
  const ctx = new Context()
  let handler: ((req: IncomingMessage, res: ServerResponse) => Promise<void>) | undefined
  const server = createServer((req, res) => (handler ? void handler(req, res) : res.writeHead(404).end()))
  const port = await listenOnFetchSafePort(server)
  const base = `http://127.0.0.1:${port}/werden/api/`
  const events: { seq: number; type: string; payload: Record<string, unknown> }[] = []
  const binding = { sessionId: 'mine', presetId: 'werden-supervisor', role: 'home', nodeId: null, topicId: null, parentSessionId: null, title: 'home' }
  const specialistBinding = { sessionId: 'spec-1', presetId: 'werden-literature', role: 'topic', nodeId: null, topicId: 't1', parentSessionId: null, title: '文献' }
  const preferences = new PreferencesStore(join(dir, 'preferences.json'), join(dir, 'profile.json'))
  const bindings = [binding, specialistBinding]
  const activeRuns: { sessionId: string; agentId: string; runId: string; runtime: string; status: string; summary: string }[] = []
  const hostSessions: { sessionId: string; running: boolean }[] = []
  const workspace = {
    preferences,
    paperCatalog: { count: () => 4 },
    evidence: { anchor: () => undefined, stats: () => ({ parsedPaperCount: 2, anchorCount: 9 }) },
    runs: { list: () => [{ agentId: 'werden-literature', startedAt: Date.UTC(2026, 4, 1) }], listActive: () => activeRuns },
    agents: { list: () => [{ id: 'werden-literature', name: '文献分身' }] },
    listBindings: () => bindings,
    getBinding: (id: string) => bindings.find(row => row.sessionId === id),
    noteSessionActivity: vi.fn(),
    adoptHostTitle: vi.fn(),
    snapshot: () => ({ nodes: [], edges: [], topics: [{ id: 't1', slug: 'topic-1', title: 'T1', phase: 'surveying', updatedAt: 1 }] }),
    listCustomPresets: () => [],
    latestEventSeq: () => events.length,
    eventsSince: (n: number, limit = 1000) => events.filter(e => e.seq > n).slice(0, limit),
    appendEvent(type: string, payload: Record<string, unknown>) {
      const e = { seq: events.length + 1, type, payload }
      events.push(e)
      ctx.emit('werden-science/event', e)
    },
    appendBatchedEvent(type: string, payload: Record<string, unknown>) {
      this.appendEvent(type, payload)
    },
  }
  const prompt = vi.fn(async () => ({ opId: 'op-1' }))
  const state = vi.fn(async () => ({ running: true }))
  for (const [key, value] of Object.entries({
    webServer: {
      register: (r: { path: string; handler: typeof handler }) => {
        handler = r.handler
        return () => {
          handler = undefined
        }
      },
    },
    connection: {
      fetch: { register: () => async () => {} },
      admit: (req: IncomingMessage) =>
        req.headers.cookie === 'owner' ? { peer: { principal: { kind: 'owner' }, signal: new AbortController().signal } } : { rejection: 401 },
    },
    werdenWorkspace: workspace,
    werdenObjects: { read: async () => '' },
    werdenAgents: { listDomains: () => [] },
    agents: { get: (id: string) => hostSessions.find(row => row.sessionId === id)?.running ? { status: 'running' } : undefined },
    sessionController: { state, prompt, events: readHistory, list: vi.fn(() => { throw new Error('Host history must not be enumerated') }) },
  })) {
    ctx.provide(key as never, value as never)
  }
  const fiber = ctx.plugin(plugin)
  await fiber.await()
  const close = async () => {
    await ctx.fiber.dispose()
    server.closeAllConnections()
    await new Promise<void>(r => server.close(() => r()))
    rmSync(dir, { recursive: true, force: true })
  }
  return { base, workspace, prompt, close, fiber, ctx, binding, bindings, activeRuns, hostSessions }
}

it('reads the documented agents.list() registry without scanning host history', () => {
  const list = vi.fn(() => [{ id: 's1', status: 'running' }, { id: 'foreign', status: 'running' }, { id: 's2', status: 'idle' }])
  const bindings = [
    { sessionId: 's1', presetId: 'werden-supervisor', title: 'A', topicId: 'topic' },
    { sessionId: 's2', presetId: 'werden-supervisor', title: 'B', topicId: 'topic' },
    { sessionId: 's3', presetId: 'werden-supervisor', title: 'C', topicId: 'topic', state: 'pending' as const },
  ]
  expect(sessionActivity(bindings, { list }, [])).toEqual({ runningAgentIds: ['werden-supervisor'], runningSessionIds: ['s1'] })
  // A bundle double that exposes neither seam must degrade to an empty list, never throw.
  expect(sessionActivity(bindings, {}, [])).toEqual({ runningAgentIds: [], runningSessionIds: [] })
  expect(sessionActivity(bindings, undefined, [])).toEqual({ runningAgentIds: [], runningSessionIds: [] })
})

it('still supports a get(id)-only registry double', () => {
  const get = vi.fn(() => ({ status: 'running' }))
  const bindings = [
    { sessionId: 's1', presetId: 'werden-supervisor', title: 'A', topicId: 'topic' },
    { sessionId: 's2', presetId: 'werden-supervisor', title: 'B', topicId: 'topic', state: 'pending' as const },
  ]
  expect(sessionActivity(bindings, { get }, [])).toEqual({ runningAgentIds: ['werden-supervisor'], runningSessionIds: ['s1'] })
  expect(get).toHaveBeenCalledExactlyOnceWith('s1')
  expect(sessionActivity(bindings, undefined, [])).toEqual({ runningAgentIds: [], runningSessionIds: [] })
})

it('streams initial snapshot and live delta over SSE and closes cleanly on abort', async () => {
  const f = await fixture()
  try {
    const ac = new AbortController()
    const res = await fetch(`${f.base}sessions/mine/stream?afterSeq=0`, {
      headers: { cookie: 'owner' },
      signal: ac.signal,
    })
    expect(res.status).toBe(200)
    expect(res.headers.get('content-type')).toContain('text/event-stream')
    const reader = res.body!.getReader()
    const decoder = new TextDecoder()
    let buf = ''

    const first = await reader.read()
    buf += decoder.decode(first.value, { stream: true })
    expect(buf).toContain('event: snapshot')

    f.workspace.appendEvent('session-delta', { sessionId: 'mine', attemptId: 'a1', index: 0, type: 'text', text: '流式增量' })
    const second = await reader.read()
    buf += decoder.decode(second.value, { stream: true })
    expect(buf).toContain('event: delta')
    expect(buf).toContain('流式增量')

    ac.abort()
    await reader.cancel().catch(error => { void error })
  } finally {
    await f.close()
  }
})

it('returns a structured response for a host AbortError with a numeric DOMException code', async () => {
  const f = await fixture(async () => { throw new DOMException('history read cancelled', 'AbortError') })
  try {
    const res = await fetch(`${f.base}sessions/mine`, { headers: { cookie: 'owner' } })
    expect(res.status).toBe(500)
    expect(await res.json()).toMatchObject({ code: 'BRIDGE_ERROR' })
  } finally {
    await f.close()
  }
})

function frames(res: Response) {
  const reader = res.body!.pipeThrough(new TextDecoderStream()).getReader()
  let buffer = ''
  return async () => {
    while (!buffer.includes('\n\n')) {
      const next = await reader.read()
      if (next.done) return null
      buffer += next.value
    }
    const split = buffer.indexOf('\n\n')
    const raw = buffer.slice(0, split)
    buffer = buffer.slice(split + 2)
    const fields = Object.fromEntries(raw.split('\n').map(line => {
      const colon = line.indexOf(': ')
      return [line.slice(0, colon), line.slice(colon + 2)]
    }))
    return { id: Number(fields.id), event: fields.event, data: JSON.parse(fields.data!) }
  }
}

it('resumes after Last-Event-ID across pages without leaking foreign sessions', async () => {
  const f = await fixture()
  try {
    const delta = (text: string) => ({ sessionId: 'mine', attemptId: 'a1', index: 4, blockIndex: 1, turn: 3, step: 2, type: 'text', text })
    f.workspace.appendEvent('session-delta', delta('already delivered'))
    for (let i = 0; i < 251; i++) f.workspace.appendEvent('session-delta', { sessionId: 'other', text: 'private' })
    f.workspace.appendEvent('session-delta', delta('resume'))
    const read = frames(await fetch(`${f.base}sessions/mine/stream?afterSeq=0`, { headers: { cookie: 'owner', 'Last-Event-ID': '1' } }))
    expect(await read()).toEqual({ id: 253, event: 'delta', data: { ...delta('resume'), cursor: 253 } })
    expect(await read()).toMatchObject({ id: 253, event: 'snapshot', data: { cursor: 253 } })
    await f.fiber.dispose()
    expect(await read()).toBeNull()
  } finally { await f.close() }
})

it('opens mid-attempt with the host frame and content block identities intact', async () => {
  const f = await fixture()
  try {
    const emit = (frame: Record<string, unknown>) => f.ctx.emit('agent/assistant-stream', { agent: { id: 'mine' }, frame } as never)
    emit({ type: 'start', attemptId: 'a', turn: 7, step: 2, revision: 1 })
    emit({ type: 'chunk', attemptId: 'a', index: 5, revision: 7, chunk: { type: 'reasoning-delta', index: 1, text: 'prefix' } })
    const read = frames(await fetch(`${f.base}sessions/mine/stream`, { headers: { cookie: 'owner' } }))
    expect(await read()).toMatchObject({ event: 'snapshot', id: 2, data: { activeDeltas: [
      { sessionId: 'mine', attemptId: 'a', turn: 7, step: 2, index: 5, blockIndex: 1, type: 'reasoning', text: 'prefix' },
    ] } })
    emit({ type: 'end', attemptId: 'a', index: 6, revision: 8, outcome: { kind: 'committed', seq: 42, eventType: 'assistant/message' } })
    expect(await read()).toMatchObject({ event: 'stream-end', id: 3, data: { attemptId: 'a', outcome: { seq: 42 } } })
    expect(await read()).toMatchObject({ event: 'update', id: 3, data: { activeDeltas: [] } })
  } finally { await f.close() }
})

it('replays only public tool arguments and authoritative block ends for reconnecting followers', async () => {
  const f = await fixture()
  try {
    let index = 0
    const emit = (frame: Record<string, unknown>) => f.ctx.emit('agent/assistant-stream', { agent: { id: 'mine' }, frame: { attemptId: 'a', revision: ++index, ...frame } } as never)
    const chunk = (indexInBlock: number, part: Record<string, unknown>) => emit({ type: 'chunk', index, chunk: { index: indexInBlock, ...part } })
    emit({ type: 'start', turn: 4, step: 3 })
    chunk(2, { type: 'tool-call-delta', id: 'x', name: 'lookup', argumentsDelta: '{"authorization":"PRIVATE' })
    chunk(5, { type: 'tool-call-delta', id: 'y', argumentsDelta: '{"n":2}' })
    chunk(2, { type: 'tool-call-delta', id: 'x', argumentsDelta: '","q":"yes"}' })
    chunk(7, { type: 'block-end', block: { type: 'tool-call', id: 'z', name: 'calc', arguments: '{"secret":"PRIVATE","n":3}' } })
    chunk(0, { type: 'reasoning-delta', text: 'pre' })
    chunk(0, { type: 'block-end', block: { type: 'reasoning', text: 'final', signature: 'PRIVATE' } })
    chunk(0, { type: 'reasoning-delta', text: 'PRIVATE' })
    chunk(1, { type: 'block-end', block: { type: 'text', text: '正文' } })
    chunk(8, { type: 'block-start', hidden: true })
    chunk(8, { type: 'text-delta', text: 'PRIVATE' })
    chunk(9, { type: 'block-end', block: { type: 'text', private: true, text: 'PRIVATE' } })
    const read = frames(await fetch(`${f.base}sessions/mine/stream`, { headers: { cookie: 'owner' } }))
    const snap = await read()
    expect(snap?.data.activeDeltas).toMatchObject([
      { type: 'tool', callId: 'x', name: 'lookup' }, { type: 'tool', callId: 'y', input: { n: 2 } },
      { type: 'tool', callId: 'x', input: { q: 'yes' } }, { type: 'tool', callId: 'z', name: 'calc', input: { n: 3 } },
      { type: 'reasoning', blockIndex: 0, text: 'pre' }, { type: 'reasoning', blockIndex: 0, replace: true, text: 'final' },
      { type: 'text', blockIndex: 1, replace: true, text: '正文' },
    ])
    expect(snap?.data.activeDeltas[0]).not.toHaveProperty('input')
    expect(JSON.stringify(f.workspace.eventsSince(0))).not.toContain('PRIVATE')
    await f.fiber.dispose()
    expect(await read()).toBeNull()
  } finally { await f.close() }
})

it('never acknowledges deltas arriving during a delayed host snapshot before delivering them', async () => {
  let release!: () => void, started!: () => void
  const entered = new Promise<void>(resolve => { started = resolve })
  const gate = new Promise<void>(resolve => { release = resolve })
  const f = await fixture(async () => { started(); await gate; return { records: [], hasMore: false } })
  try {
    const res = fetch(`${f.base}sessions/mine/stream`, { headers: { cookie: 'owner' } })
    await entered
    f.workspace.appendEvent('session-delta', { sessionId: 'mine', attemptId: 'race', index: 0, text: 'not lost' })
    release()
    const read = frames(await res)
    expect(await read()).toMatchObject({ id: 0, event: 'snapshot' })
    expect(await read()).toMatchObject({ id: 1, event: 'delta', data: { cursor: 1, attemptId: 'race', text: 'not lost' } })
  } finally { release(); await f.close() }
})

it('coalesces a burst of host events into one update and forwards deltas that land during the wait', async () => {
  const f = await fixture()
  try {
    const read = frames(await fetch(`${f.base}sessions/mine/stream`, { headers: { cookie: 'owner' } }))
    expect(await read()).toMatchObject({ event: 'snapshot' })
    for (const eventType of ['tool/call', 'tool/result', 'assistant/message']) {
      f.workspace.appendEvent('session-message', { sessionId: 'mine', hostSeq: 1, eventType })
    }
    await new Promise<void>(resolve => { setTimeout(resolve, 10) })
    f.workspace.appendEvent('session-delta', { sessionId: 'mine', attemptId: 'a1', index: 0, type: 'text', text: 'late' })
    // A delta produced while the refresh waits is delivered before the authoritative update.
    expect(await read()).toMatchObject({ event: 'delta', data: { text: 'late' } })
    expect(await read()).toMatchObject({ event: 'update' })
    const extra = await Promise.race([
      read(),
      new Promise<string>(resolve => { setTimeout(() => resolve('timeout'), 250) }),
    ])
    expect(extra).toBe('timeout')
  } finally { await f.close() }
})

it('ends a failed snapshot with an explicit error and without acknowledging a cursor', async () => {
  const f = await fixture(async () => { throw new Error('history offline') })
  try {
    const read = frames(await fetch(`${f.base}sessions/mine/stream`, { headers: { cookie: 'owner' } }))
    expect(await read()).toEqual({ id: NaN, event: 'stream-error', data: { code: 'STREAM_REFRESH_FAILED', message: 'history offline' } })
    expect(await read()).toBeNull()
  } finally { await f.close() }
})

it('serves preferences, profile, dossier metrics and supports queue/steer prompt modes', async () => {
  const f = await fixture()
  try {
    const getPrefs = await (await fetch(`${f.base}preferences`, { headers: { cookie: 'owner' } })).json()
    expect(getPrefs).toMatchObject({ skin: 'studio' })

    const putPrefs = await (
      await fetch(`${f.base}preferences`, {
        method: 'PUT',
        headers: { cookie: 'owner', 'content-type': 'application/json' },
        body: JSON.stringify({ skin: 'mono', colorMode: 'dark' }),
      })
    ).json()
    expect(putPrefs).toMatchObject({ skin: 'mono', colorMode: 'dark' })

    const putProfile = await (
      await fetch(`${f.base}profile`, {
        method: 'PUT',
        headers: { cookie: 'owner', 'content-type': 'application/json' },
        body: JSON.stringify({ name: '陈予安', interests: ['数学推理'] }),
      })
    ).json()
    expect(putProfile).toMatchObject({ name: '陈予安', interests: ['数学推理'] })

    const metrics = await (await fetch(`${f.base}dossier/metrics`, { headers: { cookie: 'owner' } })).json()
    expect(metrics).toMatchObject({
      paperCount: 4,
      parsedPaperCount: 2,
      indexedAnchorCount: 9,
      verifiedAnchorCount: 0,
      deliverableCount: 0,
      ledger: { degraded: true, rows: [{ agentName: '文献分身', verifiedAnchors: null, deliverables: null }] },
      topicCount: 1,
      totalRuns: 1,
      totalTokens: null,
    })

    const queued = await fetch(`${f.base}sessions/mine/prompt`, {
      method: 'POST',
      headers: { cookie: 'owner', 'content-type': 'application/json' },
      body: JSON.stringify({ text: '下一轮执行', mode: 'queue' }),
    })
    expect(queued.status).toBe(200)
    expect(f.prompt).toHaveBeenCalledWith(expect.objectContaining({ mode: 'queue' }), expect.any(AbortSignal))

    const invalidMode = await fetch(`${f.base}sessions/mine/prompt`, {
      method: 'POST',
      headers: { cookie: 'owner', 'content-type': 'application/json' },
      body: JSON.stringify({ text: 'bad', mode: 'invalid' }),
    })
    expect(invalidMode.status).toBe(400)

    // Supervisor sessions forbid branching explicitly (403); specialist sessions degrade with 503 when host lacks fork (H60).
    const snap = await (await fetch(`${f.base}sessions/mine`, { headers: { cookie: 'owner' } })).json()
    expect(snap.capabilities).toBeUndefined()
    const supBranch = await fetch(`${f.base}sessions/mine/branch`, {
      method: 'POST',
      headers: { cookie: 'owner', 'content-type': 'application/json' },
      body: JSON.stringify({ atSeq: 2 }),
    })
    expect(supBranch.status).toBe(403)
    const noBranch = await fetch(`${f.base}sessions/spec-1/branch`, {
      method: 'POST',
      headers: { cookie: 'owner', 'content-type': 'application/json' },
      body: JSON.stringify({ atSeq: 2 }),
    })
    expect(noBranch.status).toBe(503)
    const noQueue = await fetch(`${f.base}sessions/mine/queue/q1`, {
      method: 'DELETE',
      headers: { cookie: 'owner' },
    })
    expect(noQueue.status).toBe(503)
  } finally {
    await f.close()
  }
})

it('wires verified fork and updateQueue commands (H60) and projects todos/inbox/contextUsage (H59)', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'werden-bridge-h60-'))
  const ctx = new Context()
  let handler: ((req: IncomingMessage, res: ServerResponse) => Promise<void>) | undefined
  const server = createServer((req, res) => (handler ? void handler(req, res) : res.writeHead(404).end()))
  const port = await listenOnFetchSafePort(server)
  const base = `http://127.0.0.1:${port}/werden/api/`
  const binding = { sessionId: 'mine', presetId: 'werden-literature', role: 'home' as const, nodeId: null, topicId: null, parentSessionId: null, title: '主会话' }
  const supBinding = { sessionId: 'sup-only', presetId: 'werden-supervisor', role: 'home' as const, nodeId: null, topicId: null, parentSessionId: null, title: '小准总控' }
  const saved: unknown[] = []
  const fork = vi.fn(async () => ({ sessionId: 'forked-1' }))
  const updateQueue = vi.fn(async () => ({ accepted: true as const }))
  const projections = vi.fn(async () => ({
    kind: 'sequenced',
    values: {
      todos: [{ content: '核查引文', status: 'in_progress' }],
      inbox: { 'next-turn': [{ id: 'm1', content: [{ type: 'text', text: '稍后检查表 2' }] }] },
      contextPressure: { percent: 42, projectedTokens: 42_000, contextWindow: 100_000 },
    },
  }))
  const workspace = {
    preferences: new PreferencesStore(join(dir, 'p.json'), join(dir, 'pr.json')),
    listBindings: () => [binding, supBinding],
    getBinding: (id: string) => (id === 'mine' ? binding : id === 'sup-only' ? supBinding : undefined),
    bindSession: (b: unknown, opts?: unknown) => { saved.push({ b, opts }) },
    snapshot: () => ({ nodes: [], edges: [], topics: [] }),
    listCustomPresets: () => [],
    latestEventSeq: () => 0,
    eventsSince: () => [],
    appendEvent: () => {},
  }
  for (const [key, value] of Object.entries({
    webServer: { register: (r: { handler: typeof handler }) => { handler = r.handler; return () => { handler = undefined } } },
    connection: { fetch: { register: () => async () => {} }, admit: () => ({ peer: { principal: { kind: 'owner' }, signal: new AbortController().signal } }) },
    werdenWorkspace: workspace,
    werdenObjects: { read: async () => '' },
    werdenAgents: { listDomains: () => [] },
    sessionController: { state: async () => ({ running: true }), events: async () => ({ records: [], hasMore: false }), projections, fork, updateQueue },
  })) ctx.provide(key as never, value as never)
  const fiber = ctx.plugin(plugin)
  await fiber.await()
  try {
    const snap = await (await fetch(`${base}sessions/mine`)).json()
    expect(snap.capabilities).toEqual({ branch: true, queueEdit: true })
    const supSnap = await (await fetch(`${base}sessions/sup-only`)).json()
    expect(supSnap.capabilities).toEqual({ queueEdit: true })
    const supBranch = await fetch(`${base}sessions/sup-only/branch`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ atSeq: 5 }) })
    expect(supBranch.status).toBe(403)
    expect(await supBranch.json()).toMatchObject({ code: 'SUPERVISOR_BRANCH_FORBIDDEN' })
    expect(snap.todos).toEqual([{ id: 'todo-0', title: '核查引文', status: 'in_progress' }])
    expect(snap.queue).toEqual([{ id: 'm1', text: '稍后检查表 2', target: 'next-turn' }])
    expect(snap.contextUsage).toMatchObject({ percent: 42, totalTokens: 42_000, windowTokens: 100_000 })

    const badSeq = await fetch(`${base}sessions/mine/branch`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ atSeq: -1 }) })
    expect(badSeq.status).toBe(400)
    const branched = await (await fetch(`${base}sessions/mine/branch`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ atSeq: 5 }) })).json()
    expect(branched).toEqual({ sessionId: 'forked-1' })
    expect(fork).toHaveBeenCalledWith({ sessionId: 'mine', atSeq: 5 })
    // Home bindings still carry role for the host mock; the store itself rejects unknown fields.
    expect(saved[0]).toMatchObject({
      b: { sessionId: 'forked-1', parentSessionId: null, role: 'home', title: '主会话（分支）', state: 'active' },
      opts: { fresh: true },
    })

    expect((await fetch(`${base}sessions/mine/queue/m1`, { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text: '改为检查表 3' }) })).status).toBe(200)
    expect(updateQueue).toHaveBeenCalledWith({ sessionId: 'mine', itemId: 'm1', action: { kind: 'edit', content: [{ type: 'text', text: '改为检查表 3' }] } })
    expect((await fetch(`${base}sessions/mine/queue/m1/steer`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' })).status).toBe(200)
    expect(updateQueue).toHaveBeenCalledWith({ sessionId: 'mine', itemId: 'm1', action: { kind: 'steer' } })
    expect((await fetch(`${base}sessions/mine/queue/m1`, { method: 'DELETE' })).status).toBe(200)
    expect(updateQueue).toHaveBeenCalledWith({ sessionId: 'mine', itemId: 'm1', action: { kind: 'remove' } })
  } finally {
    await ctx.fiber.dispose()
    server.closeAllConnections()
    await new Promise<void>(r => server.close(() => r()))
    rmSync(dir, { recursive: true, force: true })
  }
})

it('refreshes external approvals on activity and exposes only managed agent IDs across sessions', async () => {
  const f = await fixture()
  try {
    const peer = { ...f.binding, sessionId: 'peer', presetId: 'peer-native' }
    f.bindings.push(peer, { ...peer, sessionId: 'elsewhere', topicId: 'other', presetId: 'other-topic' } as never)
    f.hostSessions.push({ sessionId: 'elsewhere', running: true })
    f.hostSessions.push({ sessionId: 'peer', running: true }, { sessionId: 'PRIVATE-unmanaged', running: true })
    const run = { sessionId: 'mine', agentId: 'my-external', runId: 'approval-1', runtime: 'codex', status: 'running', summary: 'Confirm analysis' }
    f.activeRuns.push(run, { ...run, sessionId: 'peer', agentId: 'peer-external', runId: 'PRIVATE-peer-run', status: 'waiting_approval', summary: 'PRIVATE-peer-summary' },
      { ...run, sessionId: 'PRIVATE-unmanaged', agentId: 'PRIVATE-unmanaged-agent', status: 'waiting_approval' },
      { ...run, runtime: 'dsh-native', runId: 'PRIVATE-native-run', status: 'waiting_approval' })
    const read = frames(await fetch(`${f.base}sessions/mine/stream`, { headers: { cookie: 'owner' } }))
    const initial = await read()
    expect(initial?.event).toBe('snapshot')
    expect(new Set(initial?.data.runningAgentIds)).toEqual(new Set(['peer-native', 'my-external']))
    expect(initial?.data.pendingTakeovers ?? []).toEqual([])
    expect(initial?.data.runningAgentIds).not.toContain('other-topic')
    expect(JSON.stringify(initial)).not.toContain('PRIVATE')

    run.status = 'waiting_approval'
    f.workspace.appendEvent('agent-activity', { sessionId: 'mine', runId: run.runId })
    const waiting = await read()
    expect(waiting).toMatchObject({ event: 'update', id: 1 })
    expect(waiting?.data.pendingTakeovers).toEqual([expect.objectContaining({ type: 'approval', channel: 'werden-run', id: run.runId, runId: run.runId, summary: run.summary })])
    expect(JSON.stringify(waiting)).not.toContain('PRIVATE')
    const timeline = await fetch(`${f.base}sessions/mine/timeline`, { headers: { cookie: 'owner' } })
    expect(timeline.status).toBe(200)
    const snapshot = await timeline.json()
    expect(snapshot.events).toContainEqual(expect.objectContaining({ kind: 'approval', approvalId: run.runId, body: run.summary }))
    expect(JSON.stringify(snapshot)).not.toContain('PRIVATE')

    f.activeRuns.splice(1, 1)
    f.workspace.appendEvent('agent-activity', { sessionId: 'peer', summary: 'PRIVATE-event-body' })
    const peerUpdate = await read()
    expect(peerUpdate).toMatchObject({ event: 'update', id: 2 })
    expect(peerUpdate?.data.runningAgentIds).not.toContain('peer-external')
    expect(JSON.stringify(peerUpdate)).not.toContain('PRIVATE')

    f.workspace.appendEvent('agent-activity', { sessionId: 'PRIVATE-unmanaged', summary: 'PRIVATE-event-body' })
    run.status = 'running'
    f.workspace.appendEvent('agent-activity', { sessionId: 'mine', runId: run.runId })
    const cleared = await read()
    expect(cleared).toMatchObject({ event: 'update', id: 4 })
    expect(cleared?.data.pendingTakeovers ?? []).toEqual([])
    expect(JSON.stringify(cleared)).not.toContain('PRIVATE')
  } finally { await f.close() }
})

it('refreshes the SSE snapshot for inbox, todo and turn transitions', async () => {
  const readHistory = vi.fn(async (): Promise<{ records: []; hasMore: boolean }> => ({ records: [], hasMore: false }))
  const f = await fixture(readHistory)
  try {
    const read = frames(await fetch(`${f.base}sessions/mine/stream`, { headers: { cookie: 'owner' } }))
    expect(await read()).toMatchObject({ event: 'snapshot', id: 0 })
    let id = 0
    for (const type of ['agent/inbox/spliced', 'todo/write', 'turn/start']) {
      f.ctx.emit('session/event', { id: 'mine' } as never, { type, seq: ++id } as never)
      expect(await read()).toMatchObject({ event: 'update', id, data: { cursor: id } })
      expect(readHistory).toHaveBeenCalledTimes(id + 1)
    }
  } finally { await f.close() }
})

it('records dialogue activity without a second workspace event', async () => {
  const f = await fixture()
  try {
    const read = frames(await fetch(`${f.base}sessions/mine/stream`, { headers: { cookie: 'owner' } }))
    expect(await read()).toMatchObject({ event: 'snapshot', id: 0 })
    const before = f.workspace.latestEventSeq()
    f.ctx.emit('session/event', { id: 'mine' } as never, { type: 'user/message', seq: 1 } as never)
    expect(await read()).toMatchObject({ event: 'update' })
    expect(f.workspace.noteSessionActivity).toHaveBeenCalledTimes(1)
    expect(f.workspace.noteSessionActivity).toHaveBeenCalledWith('mine')
    expect(f.workspace.latestEventSeq()).toBe(before + 1)
    f.ctx.emit('session/event', { id: 'mine' } as never, { type: 'tool/call', seq: 2 } as never)
    expect(await read()).toMatchObject({ event: 'update' })
    expect(f.workspace.noteSessionActivity).toHaveBeenCalledTimes(1)
  } finally { await f.close() }
})

it('copies a host session title from the title event and ignores other sessions', async () => {
  const f = await fixture()
  try {
    f.ctx.emit('session/event', { id: 'mine' } as never, {
      type: 'session/title', seq: 1, data: { title: '  单摆周期  ', source: { kind: 'provider' } },
    } as never)
    expect(f.workspace.adoptHostTitle).toHaveBeenCalledWith('mine', '单摆周期', 'host')
    f.ctx.emit('session/event', { id: 'other' } as never, {
      type: 'session/title', seq: 2, data: { title: '别人的', source: { kind: 'fallback' } },
    } as never)
    expect(f.workspace.adoptHostTitle).toHaveBeenCalledTimes(1)
    f.ctx.emit('session/event', { id: 'mine' } as never, {
      type: 'session/title', seq: 3, data: { title: '手改标题', source: { kind: 'user' } },
    } as never)
    expect(f.workspace.adoptHostTitle).toHaveBeenCalledWith('mine', '手改标题', 'user')
  } finally { await f.close() }
})

it('invalidates only managed activity when an agent is disposed', async () => {
  const f = await fixture()
  try {
    f.ctx.emit('agent/disposed', { agent: { id: 'foreign' } } as never)
    expect(f.workspace.eventsSince(0)).toEqual([])
    f.ctx.emit('agent/disposed', { agent: { id: 'mine' } } as never)
    expect(f.workspace.eventsSince(0)).toMatchObject([{ type: 'session-status', payload: { sessionId: 'mine', status: 'disposed' } }])
  } finally { await f.close() }
})
