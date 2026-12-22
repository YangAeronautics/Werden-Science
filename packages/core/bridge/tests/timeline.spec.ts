import { describe, expect, it } from 'vitest'
import type { BridgeMessage, BridgePart } from '@werden-science/dsh-contracts'
import { collectEventTimes, projectTimeline, timelineCalls } from '../src/timeline.ts'

const message = (id: string, role: BridgeMessage['role'], parts: BridgePart[]): BridgeMessage => ({ id, role, text: '', parts })

const dispatchPart = (seq: number, childSessionId: string, status: string): BridgePart => ({
  type: 'tool',
  key: `${seq}:0`,
  name: 'werden_dispatch_session',
  callId: `call-${seq}`,
  status: status as Extract<BridgePart, { type: 'tool' }>['status'],
  input: { task: '核对单摆周期公式出处' },
  childSession: { parentSessionId: 'main-session', childSessionId, agentName: '文献情报分身', status },
})

const replyPart = (seq: number, sender: string, summary: string, stopReason?: string): BridgePart => ({
  type: 'context-injection',
  key: `${seq}:0`,
  kind: 'subagent-settled',
  source: 'subagent-settled',
  form: 'relay',
  waking: true,
  senderSessionId: sender,
  summary,
  details: [],
  ...(stopReason !== undefined ? { stopReason } : {}),
})

describe('projectTimeline', () => {
  it('projects dispatch and reply onto one lane with real timestamps', () => {
    const snapshot = projectTimeline({
      sessionId: 'main-session',
      topicId: 'topic-1',
      messages: [
        message('1', 'user', [{ type: 'text', key: '1:0', text: '帮我核对单摆周期公式' }]),
        message('2', 'assistant', [dispatchPart(2, 'child-a', 'completed')]),
        message('3', 'assistant', [replyPart(3, 'child-a', '已核对，出处为张三 2019', 'completed')]),
      ],
      times: new Map([['1', 1_700_000_000_000], ['2', 1_700_000_060_000], ['3', 1_700_000_300_000]]),
      running: false,
      cursor: 3,
    })

    expect(snapshot.degraded).toBe(false)
    expect(snapshot.missing).toEqual([])
    expect(snapshot.events.map(e => e.kind)).toEqual(['message', 'dispatch', 'reply'])
    expect(snapshot.events[1]).toMatchObject({
      kind: 'dispatch', actor: 'main', target: 'child:child-a', childSessionId: 'child-a',
      agentName: '文献情报分身', state: 'running', at: 1_700_000_060_000, topicId: 'topic-1',
    })
    expect(snapshot.events[2]).toMatchObject({
      kind: 'reply', actor: 'child:child-a', target: 'main', state: 'done', stopReason: 'completed',
      at: 1_700_000_300_000,
    })
    expect(snapshot.lanes).toEqual([
      { sessionId: 'child-a', agentName: '文献情报分身', parentSessionId: 'main-session', state: 'done' },
    ])
  })

  it('never reports an unknown stop reason as success', () => {
    const snapshot = projectTimeline({
      sessionId: 'main-session',
      topicId: null,
      messages: [
        message('2', 'assistant', [dispatchPart(2, 'child-a', 'running')]),
        message('3', 'assistant', [replyPart(3, 'child-a', '回合结束', 'weird-unknown-reason')]),
      ],
      times: new Map([['2', 1], ['3', 2]]),
      running: false,
      cursor: 3,
    })

    const reply = snapshot.events.find(e => e.kind === 'reply')
    expect(reply?.state).toBe('waiting')
    expect(reply?.stopReason).toBe('weird-unknown-reason')
  })

  it('marks a failed dispatch as failed and keeps it on the timeline', () => {
    const snapshot = projectTimeline({
      sessionId: 'main-session',
      topicId: null,
      messages: [message('2', 'assistant', [dispatchPart(2, 'child-a', 'denied')])],
      times: new Map([['2', 1]]),
      running: false,
      cursor: 2,
    })

    expect(snapshot.events).toHaveLength(1)
    expect(snapshot.events[0]).toMatchObject({ kind: 'dispatch', state: 'failed', stopReason: 'denied' })
  })

  it('degrades to a sequence axis when the host reports no timestamps', () => {
    const snapshot = projectTimeline({
      sessionId: 'main-session',
      topicId: null,
      messages: [message('2', 'assistant', [dispatchPart(2, 'child-a', 'running')])],
      times: new Map(),
      running: true,
      cursor: 2,
    })

    expect(snapshot.degraded).toBe(true)
    expect(snapshot.reason).toContain('按事件序号排列')
    expect(snapshot.missing).toContain('事件时间戳')
    expect(snapshot.events[0]?.at).toBeNull()
  })

  it('projects pending approvals as waiting events that need the user', () => {
    const snapshot = projectTimeline({
      sessionId: 'main-session',
      topicId: null,
      messages: [],
      times: new Map(),
      running: true,
      pendingTakeovers: [{
        type: 'approval', channel: 'dsh-remote', id: 'approval-1',
        title: '冻结对象', summary: '需要你批准冻结',
      }],
      cursor: 0,
    })

    expect(snapshot.events).toHaveLength(1)
    expect(snapshot.events[0]).toMatchObject({ kind: 'approval', state: 'waiting', approvalId: 'approval-1', target: 'user' })
  })

  it('carries the tool a lane is calling right now, and omits it when unknown', () => {
    const snapshot = projectTimeline({
      sessionId: 'main-session',
      topicId: null,
      messages: [
        message('2', 'assistant', [dispatchPart(2, 'child-a', 'running')]),
        message('3', 'assistant', [dispatchPart(3, 'child-b', 'running')]),
      ],
      times: new Map([['2', 1], ['3', 2]]),
      running: true,
      laneTools: new Map([['child-a', 'werden_paper_read']]),
      cursor: 3,
    })

    expect(snapshot.lanes.find(l => l.sessionId === 'child-a')?.currentTool).toBe('werden_paper_read')
    expect(snapshot.lanes.find(l => l.sessionId === 'child-b')?.currentTool).toBeUndefined()
  })

  it('returns an empty, non-degraded snapshot for a session without events', () => {
    const snapshot = projectTimeline({
      sessionId: 'main-session', topicId: null, messages: [], times: new Map(), running: false, cursor: 0,
    })

    expect(snapshot.events).toEqual([])
    expect(snapshot.lanes).toEqual([])
    expect(snapshot.degraded).toBe(false)
  })
})

describe('collectEventTimes', () => {
  it('keeps only records carrying a usable epoch timestamp', () => {
    const times = collectEventTimes([
      { event: { seq: 1, time: 1_700_000_000_000 } },
      { event: { seq: 2 } },
      { event: { seq: 3, time: 0 } },
      { event: { seq: 'x', time: 5 } },
      null,
      'not-a-record',
    ])

    expect([...times.entries()]).toEqual([['1', 1_700_000_000_000]])
  })
})

describe('timelineCalls', () => {
  const calls = [
    { event: { type: 'tool/call', seq: 11, data: { callId: 'call-2', name: 'read' } } },
    { event: { type: 'tool/call', seq: 12, data: { id: 'parallel', name: 'search' } } },
    { event: { type: 'tool/result', seq: 13, data: { message: { toolCallId: 'parallel' } } } },
  ]
  it('reports only unresolved calls, including parallel calls and interrupted turns', () => {
    expect(timelineCalls(calls).current).toBe('read')
    expect(timelineCalls([...calls, { event: { type: 'tool/result', data: { callId: 'call-2' } } }]).current).toBeUndefined()
    expect(timelineCalls([...calls, { event: { type: 'turn/end' } }]).current).toBeUndefined()
    expect(timelineCalls([null, {}, ...calls, { event: { type: 'turn/start' } }]).current).toBeUndefined()
  })
  it('resolves tool-prefixed keys, preset identity and degraded lane reads without inventing tool names', () => {
    const part = { ...dispatchPart(2, 'a', 'running'), key: 'tool:call-2' }
    const base = { sessionId: 's', topicId: null, messages: [message('7', 'assistant', [part])],
      times: new Map([['11', 111], ['7', 77]]), running: true, cursor: 12 }
    const result = projectTimeline({ ...base, callSeqs: timelineCalls(calls).seqs,
      lanePresets: new Map([['a', 'werden-literature']]), activeChildren: new Set(), missing: ['子会话工具状态'] })
    expect(result.events[0]).toMatchObject({ seq: 11, at: 111, agentPresetId: 'werden-literature' })
    expect(result.lanes[0]).toMatchObject({ presetId: 'werden-literature', state: 'waiting' })
    expect(result.lanes[0]?.currentTool).toBeUndefined()
    expect(result.degraded).toBe(true)
    expect(projectTimeline(base).events[0]).toMatchObject({ seq: 7, at: 77 })
  })
})

it('does not let a completed dispatch override the actual stop reason', () => {
  for (const [reason, state] of [['error', 'failed'], ['unfamiliar', 'waiting'], ['completed', 'done']] as const) {
    const result = projectTimeline({
      sessionId: 's', topicId: null, running: false, cursor: 3, times: new Map(),
      messages: [message('2', 'assistant', [dispatchPart(2, 'a', 'completed')]),
        message('3', 'assistant', [replyPart(3, 'a', '回传', reason)])],
    })
    expect(result.events[1]).toMatchObject({ state, stopReason: reason })
  }
})

it('exposes safe current activity with parallel tasks and never leaks call arguments', () => {
  const { calls } = timelineCalls([
    { event: { type: 'tool/call', seq: 1, time: 1234, data: { callId: 'x', name: 'read', arguments: 'private' } } },
    { event: { type: 'tool/call', seq: 2, time: -1, data: { id: 'y', name: 'search' } } },
  ])
  expect(calls).toEqual([{ name: 'read', seq: 1, startedAt: 1234 }, { name: 'search', seq: 2 }])
  const base = { sessionId: 's', topicId: null, cursor: 2, times: new Map(), mainCalls: calls,
    messages: [message('1', 'assistant', [dispatchPart(1, 'a', 'running')])] }
  const result = projectTimeline({ ...base, running: true, activeChildren: new Set(['a']), laneCalls: new Map([['a', calls]]) })
  expect(result.mainCalls).toEqual(calls)
  expect(result.lanes[0]).toMatchObject({ currentTool: 'search', calls })
  expect(projectTimeline({ ...base, running: false }).mainCalls).toBeUndefined()
})

it('uses each trusted report status rather than the final dispatch status and only exposes addressed artifacts', () => {
  const address = 'werden:survey/65df7d49-a040-4e41-b69f-d28cc8d918ec'
  const data = projectTimeline({ sessionId: 's', topicId: 't', running: false, times: new Map(), cursor: 6, messages: [
    message('1', 'assistant', [dispatchPart(1, 'a', 'completed')]),
    message('2', 'assistant', [{ ...replyPart(2, 'a', '一半', 'progress'), reportStatus: 'progress' } as BridgePart]),
    message('3', 'assistant', [{ ...replyPart(3, 'a', '结束', 'completed'), reportStatus: 'completed', reportResources: [address] } as BridgePart]),
    message('4', 'assistant', [{ type: 'artifact', key: '4:artifact', path: address, address, topicId: 't', version: 2 },
      { type: 'artifact', key: '5:artifact', path: 'private', topicId: 't' },
      { type: 'artifact', key: '6:artifact', path: address, address, topicId: 'other' }]),
  ] })
  expect(data.events).toHaveLength(4)
  expect(data.events[1]).toMatchObject({ progress: true, state: 'running' })
  expect(data.events[2]).toMatchObject({ state: 'done', artifacts: [{ address }] })
  expect(data.events[3]).toMatchObject({ artifacts: [{ address, version: 2 }] })
  expect(data.lanes[0]?.state).toBe('done')
})

it.each([['completed','done'], ['failed','failed']])('does not revive a %s report from stale activity', (reportStatus, state) => {
  const data = projectTimeline({sessionId:'main-session',topicId:'t',times:new Map(),running:true,cursor:3,
    activeChildren:new Set(['a']),laneTools:new Map([['a','read']]),messages:[
      message('1','assistant',[dispatchPart(1,'a','completed')]),
      message('2','assistant',[{...replyPart(2,'a','结束',reportStatus),reportStatus} as BridgePart]),
    ]})
  expect(data.lanes[0]?.state).toBe(state)
  expect(data.lanes[0]?.currentTool).toBeUndefined()
})

it('preserves human steer and queue mode without turning them into dispatches', () => {
  const messages = (['normal','steer','queue'] as const).map((mode,i) => ({ ...message(String(i+1),'user',[{type:'text',text:'补充'}]), mode }))
  const snapshot = projectTimeline({sessionId:'s',topicId:'t',times:new Map(),running:true,cursor:3,messages})
  expect(snapshot.events.map(event => event.inputMode)).toEqual([undefined,'steer','queue'])
  expect(snapshot.lanes).toEqual([])
})
