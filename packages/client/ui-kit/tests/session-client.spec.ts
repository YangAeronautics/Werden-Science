import { afterEach, describe, expect, it, vi } from 'vitest'
import { joinHistory, SessionClient, threadFor, type LiveMessage, type LiveSession } from '../src/client/session-client.ts'

it('keeps a single parse notice when native completion is loaded on an older page', () => {
  const jobId = 'durable-uuid'
  const fallback: LiveMessage = { id:`parse-notice:${jobId}`, role:'tool', parts:[], parseNotice:{jobId} }
  const native: LiveMessage = { id:'12', role:'assistant', parts:[], parseNotice:{jobId,nativeJobId:'werden-paper-parse-a123456789abcdef'} }
  const other: LiveMessage = { id:'11', role:'assistant', parts:[] }
  expect(joinHistory([], [fallback])).toEqual([fallback])
  expect(joinHistory([other,native], [fallback])).toEqual([other,native])
  expect(joinHistory([fallback], [native])).toEqual([native])
  expect(joinHistory([native], [native])).toHaveLength(1)
})

describe('threadFor & SessionClient SSE', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('projects rich assistant turns with reasoning, literature tool, subagent dispatch/report, citations, deliverables, stats and error', () => {
    const session: LiveSession = {
      binding: { sessionId: 'sup-1', presetId: 'werden-supervisor', title: '小准 · 课题总控', agentRevision: 2 },
      running: false,
      messages: [
        {
          id: 'u1',
          role: 'user',
          mode: 'steer',
          parts: [{ type: 'text', text: '优先看 2025 年论文' }],
        },
        {
          id: 'a1',
          role: 'assistant',
          stats: { model: 'deepseek-reasoner', durationMs: 2400, tokensIn: 100, tokensOut: 250 },
          citations: [
            {
              id: 'anc-1',
              index: 1,
              paperTitle: 'Graph Transformers at Scale',
              page: 4,
              state: 'verified',
              precision: 'block',
              address: 'werden:anchor/anc-1',
            },
          ],
          deliverables: [
            {
              id: 'werden:survey/s1',
              kind: 'survey',
              title: 'GNN 综述报告',
              version: 2,
              verifiedCount: 5,
              address: 'werden:survey/s1',
            },
          ],
          parts: [
            { type: 'reasoning', text: '先查文献再归纳', status: 'done', durationMs: 900 },
            {
              type: 'tool',
              name: 'werden_node_upsert',
              callId: 'c-node',
              status: 'completed',
            },
            {
              type: 'tool',
              name: 'werden_literature_search',
              callId: 'c-lit',
              status: 'completed',
              input: { query: 'Graph Transformer' },
              meta: { totalHits: 3, degraded: false },
            },
            {
              type: 'tool',
              name: 'werden_dispatch_session',
              callId: 'c-disp',
              status: 'completed',
              meta: { summary: '已完成 5 篇论文核验' },
              childSession: {
                parentSessionId: 'sup-1',
                childSessionId: 'child-1',
                agentName: '文献分身',
                nodeTitle: '文献调研',
              },
            },
            {
              type: 'context-injection',
              kind: 'subagent-settled',
              source: 'subagent-settled',
              form: 'relay',
              waking: true,
              stopReason: 'completed',
              producer: '文献分身',
              senderSessionId: 'child-1',
              summary: '已完成 5 篇论文核验',
              details: ['已完成 5 篇论文核验', '产物：werden:survey/s1'],
            },
            { type: 'text', text: '结论见原文 [[cite:anc-1]]。' },
          ],
          error: { code: 'TIMEOUT', message: '部分外部源超时' },
        },
      ],
    }

    const thread = threadFor(session)
    expect(thread).toHaveLength(2)
    expect(thread[0]).toMatchObject({ role: 'user', mode: 'steer' })

    const assistant = thread[1]!
    expect(assistant.role).toBe('assistant')
    expect(assistant.authorLabel).toBe('小准 · 课题总控')
    const revised = { ...session, binding: { ...session.binding, presetId: 'custom', agentRevision: 2, title: '旧版分身' } }
    expect(threadFor(revised)[1]?.authorLabel).toBe('旧版分身')
    expect(assistant.metricsLabel).toContain('deepseek-reasoner')
    expect(assistant.metricsLabel).toContain('2.4s')
    expect(assistant.metricsLabel).toContain('350 Tokens')
    expect(assistant.error).toEqual({ code: 'TIMEOUT', message: '部分外部源超时' })
    expect(assistant.citations?.['anc-1']).toMatchObject({ index: 1, paperTitle: 'Graph Transformers at Scale' })

    const types = assistant.parts.map(p => p.type)
    // Literature tools and subagent dispatch fold onto standard tool-call rows; waking report stays context-injection.
    expect(types).toEqual(['reasoning', 'tool-call', 'tool-call', 'tool-call', 'context-injection', 'text', 'deliverables'])
    expect(assistant.parts[1]).toMatchObject({ type: 'tool-call', toolName: 'werden_node_upsert', title: '更新研究画布节点' })
    expect(assistant.parts[2]).toMatchObject({ type: 'tool-call', toolName: 'werden_literature_search', presentation: 'literature' })
    expect(assistant.parts[3]).toMatchObject({ type: 'tool-call', toolName: 'werden_dispatch_session', childSession: { childSessionId: 'child-1' } })
    expect(assistant.parts[4]).toMatchObject({ type: 'context-injection', kind: 'subagent-settled', waking: true, stopReason: 'completed' })
  })

  it('merges live SSE reasoning/text deltas incrementally and closes EventSource cleanly on dispose', async () => {
    let closed = false
    const listeners = new Map<string, (ev: { data: string }) => void>()

    class FakeEventSource {
      constructor(readonly url: string) {}
      addEventListener(type: string, fn: (ev: { data: string }) => void) {
        listeners.set(type, fn)
      }
      close() {
        closed = true
      }
    }

    vi.stubGlobal('EventSource', FakeEventSource)
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string) => {
        if (input.endsWith('/sessions')) {
          return new Response(JSON.stringify({ sessionId: 's1', presetId: 'werden-supervisor', title: '小准' }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          })
        }
        return new Response(
          JSON.stringify({
            binding: { sessionId: 's1', presetId: 'werden-supervisor', title: '小准' },
            running: true,
            messages: [],
            cursor: 5,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        )
      }),
    )

    const snapshots: Array<LiveSession | null> = []
    const client = new SessionClient(s => snapshots.push(s), () => undefined)
    await client.open('werden-supervisor')

    listeners.get('delta')?.({
      data: JSON.stringify({ sessionId: 's1', attemptId: 'att-1', index: 0, type: 'reasoning', text: '思考' }),
    })
    listeners.get('delta')?.({
      data: JSON.stringify({ sessionId: 's1', attemptId: 'att-1', index: 0, type: 'reasoning', text: '中' }),
    })
    listeners.get('delta')?.({
      data: JSON.stringify({ sessionId: 's1', attemptId: 'att-1', index: 1, type: 'text', text: '最终答案' }),
    })

    listeners.get('delta')?.({
      data: JSON.stringify({ sessionId: 's1', attemptId: 'att-1', index: 2, type: 'text', text: '保持连续' }),
    })
    const latest = snapshots.at(-1)!
    expect(latest.running).toBe(true)
    expect(latest.messages).toHaveLength(1)
    expect(latest.messages[0]!.streaming).toBe(true)
    expect(latest.messages[0]!.parts).toMatchObject([
      { type: 'reasoning', text: '思考中', status: 'done' },
      { type: 'text', text: '最终答案保持连续' },
    ])

    client.dispose()
    expect(closed).toBe(true)
  })

  it('lets the snapshot settle a tool call instead of appending a stale preparing copy', async () => {
    const listeners = new Map<string, (ev: { data: string }) => void>()
    class FakeEventSource {
      constructor(readonly url: string) {}
      addEventListener(type: string, fn: (ev: { data: string }) => void) { listeners.set(type, fn) }
      close() {}
    }
    vi.stubGlobal('EventSource', FakeEventSource)
    const binding = { sessionId: 's1', presetId: 'werden-supervisor', title: '小准' }
    vi.stubGlobal('fetch', vi.fn(async (input: string) => {
      if (input.endsWith('/sessions')) return Response.json(binding)
      return Response.json({ binding, running: true, messages: [], cursor: 5 })
    }))
    const snapshots: Array<LiveSession | null> = []
    const client = new SessionClient(s => snapshots.push(s), () => undefined)
    await client.open('werden-supervisor')

    listeners.get('delta')?.({
      data: JSON.stringify({ sessionId: 's1', attemptId: 'att-1', turn: 1, step: 1, blockIndex: 1, index: 0, type: 'tool', callId: 'call-1', name: 'werden_question_graph' }),
    })
    listeners.get('update')?.({
      data: JSON.stringify({
        binding, running: true, cursor: 6,
        messages: [{
          id: 'turn:1', role: 'assistant', text: '', turn: 1,
          parts: [{ type: 'tool', name: 'werden_question_graph', callId: 'call-1', key: 'tool:call-1', status: 'completed', output: { ok: true } }],
        }],
      }),
    })

    const parts = snapshots.at(-1)!.messages[0]!.parts
    expect(parts).toHaveLength(1)
    expect(parts[0]).toMatchObject({ type: 'tool', callId: 'call-1', status: 'completed', output: { ok: true } })
    client.dispose()
  })

  it('approves and rejects only a current external run; never routes a native request to runs/approve', async () => {
    const binding = { sessionId: 's', presetId: 'p', title: 'Agent' }
    const snapshot: LiveSession = { binding, messages: [], running: false, pendingTakeovers: [
      { type: 'approval', channel: 'werden-run', runId: 'external', id: 'external', title: 'Run', summary: '' },
      { type: 'approval', channel: 'dsh-remote', runId: 'native', id: 'native', title: 'Tool', summary: '' },
    ] }
    const calls: RequestInit[] = []
    vi.stubGlobal('EventSource', undefined)
    vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
      if (url === '/werden/api/runs/approve') {
        calls.push(init)
        return Response.json('ok')
      }
      return Response.json(url.endsWith('/sessions') ? binding : snapshot)
    })
    const client = new SessionClient(vi.fn(), vi.fn())
    try {
      await client.open('p')
      await client.approveRun('external', true)
      await client.approveRun('external', false)
      await expect(client.approveRun('native', true)).rejects.toThrow('当前会话')
      await expect(client.approveRun('foreign', false)).rejects.toThrow('当前会话')
      expect(calls.map(call => [call.method, JSON.parse(String(call.body))])).toEqual([
        ['POST', { runId: 'external', allow: true }], ['POST', { runId: 'external', allow: false }],
      ])
    } finally { client.dispose() }
    expect(calls[0]?.signal?.aborted).toBe(true)
    await expect(client.approveRun('external', true)).rejects.toThrow('请先打开')
  })

  it('switches session model optimistically and rolls back on host error', async () => {
    class FakeEventSource {
      constructor(readonly url: string) {}
      addEventListener() {}
      close() {}
    }

    let shouldFailModelPost = false
    vi.stubGlobal('EventSource', FakeEventSource)
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string, init?: RequestInit) => {
        if (input.endsWith('/sessions') && init?.method === 'POST') {
          return new Response(JSON.stringify({ sessionId: 's1', presetId: 'werden-supervisor', title: '小准' }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          })
        }
        if (input.endsWith('/sessions/s1/model') && init?.method === 'POST') {
          if (shouldFailModelPost) {
            return new Response(JSON.stringify({ code: 'SESSION_IN_USE', message: '会话占用中' }), {
              status: 409,
              headers: { 'Content-Type': 'application/json' },
            })
          }
          const body = JSON.parse(String(init.body)) as { provider: string; model: string; reasoningEffort?: string }
          return new Response(JSON.stringify({ selected: body }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          })
        }
        return new Response(
          JSON.stringify({
            binding: { sessionId: 's1', presetId: 'werden-supervisor', title: '小准' },
            running: false,
            modelSelection: { provider: 'relay', model: 'auto/gpt-6.2-astra' },
            messages: [],
            cursor: 1,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        )
      }),
    )

    const snapshots: Array<LiveSession | null> = []
    const client = new SessionClient(s => snapshots.push(s), () => undefined)
    await client.open('werden-supervisor')
    expect(snapshots.at(-1)?.modelSelection).toEqual({ provider: 'relay', model: 'auto/gpt-6.2-astra' })

    const updated = await client.selectModel({
      provider: 'relay',
      model: 'auto/gpt-6.2-astra',
      reasoningEffort: 'high',
    })
    expect(updated).toEqual({ provider: 'relay', model: 'auto/gpt-6.2-astra', reasoningEffort: 'high' })
    expect(snapshots.at(-1)?.modelSelection).toEqual({
      provider: 'relay',
      model: 'auto/gpt-6.2-astra',
      reasoningEffort: 'high',
    })

    shouldFailModelPost = true
    await expect(
      client.selectModel({ provider: 'deepseek-account', model: 'deepseek-reasoner' }),
    ).rejects.toThrow('会话占用中')
    // Rolled back to previous confirmed selection
    expect(snapshots.at(-1)?.modelSelection).toEqual({
      provider: 'relay',
      model: 'auto/gpt-6.2-astra',
      reasoningEffort: 'high',
    })

    client.dispose()
  })
})

it('rejects a foreign topic at binding time, before loading any messages', async () => {
  const fetcher = vi.spyOn(globalThis,'fetch').mockResolvedValue(Response.json({sessionId:'same',topicId:'other',presetId:'werden-supervisor'}))
  const client = new SessionClient(() => undefined, () => undefined)
  try {
    await expect(client.open(undefined,'selected','same')).rejects.toThrow('会话不属于所选课题')
    expect(fetcher).toHaveBeenCalledTimes(1)
    expect(JSON.parse(String(fetcher.mock.calls[0]?.[1]?.body))).toEqual({topicId:'selected',sessionId:'same'})
  } finally { client.dispose(); fetcher.mockRestore() }
})
