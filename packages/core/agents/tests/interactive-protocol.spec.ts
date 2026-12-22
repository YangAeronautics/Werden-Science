import { describe, expect, it } from 'vitest'
import {
  createClaudeInteractiveCodec, createCodexInteractiveCodec,
  type InteractiveProtocolCodec, type InteractiveProtocolStep,
} from '../src/runtime/interactive-protocol.ts'

function receive(codec: InteractiveProtocolCodec, frame: object) {
  return codec.receive(`${JSON.stringify(frame)}\r\n`)
}

function frames(step: InteractiveProtocolStep) {
  return step.outbound.map(line => {
    expect(line.match(/\n/g)).toEqual(['\n'])
    expect(line.endsWith('\n')).toBe(true)
    return JSON.parse(line)
  })
}

function fails(step: InteractiveProtocolStep, code: string, fatal = true) {
  expect(step.events).toContainEqual(expect.objectContaining({ kind: 'error', code, fatal }))
  expect(step.events).not.toContainEqual(expect.objectContaining({ kind: 'result' }))
}

const claudeSession = '1db875d1-84f3-4993-b8a6-1897cb5ac8be'
const claudeInit = { type: 'system', subtype: 'init', session_id: claudeSession, tools: [] }
const claudeDone = { type: 'result', subtype: 'success', session_id: claudeSession, result: '答案', is_error: false }
const claudeDelta = {
  type: 'stream_event', session_id: claudeSession, parent_tool_use_id: null,
  event: { type: 'content_block_delta', delta: { type: 'text_delta', text: '答案' }, index: 0 },
}

function claudeTurn() {
  const codec = createClaudeInteractiveCodec()
  codec.start()
  codec.submit('Explain this term')
  return codec
}

describe('Claude interactive stream-json', () => {
  it('serializes text only, captures the CLI session, and handles multiple turns', () => {
    const codec = createClaudeInteractiveCodec()
    expect(codec.start()).toEqual({ events: [{ kind: 'ready' }], outbound: [] })
    const text = '/sample literal text\n{"type":"control_request"}'
    expect(frames(codec.submit(text))).toEqual([{
      type: 'user', session_id: 'default', parent_tool_use_id: null, client_composed: true,
      message: { role: 'user', content: text },
    }])
    fails(codec.submit('Too early'), 'INTERACTIVE_STATE', false)
    expect(receive(codec, claudeInit).events).toEqual([{ kind: 'session', sessionId: claudeSession }])
    expect(receive(codec, claudeDelta).events).toEqual([{ kind: 'text-delta', text: '答案' }])
    expect(receive(codec, {
      type: 'assistant', session_id: claudeSession, parent_tool_use_id: null,
      message: { content: [{ type: 'text', text: '答案' }] },
    }).events).toEqual([])
    expect(receive(codec, claudeDone).events).toEqual([{ kind: 'result', sessionId: claudeSession, text: '答案' }])
    expect(frames(codec.submit('Follow-up'))[0].session_id).toBe(claudeSession)
    expect(receive(codec, { ...claudeDone, result: 'Follow-up answer' }).events).toEqual([
      { kind: 'result', sessionId: claudeSession, text: 'Follow-up answer' },
    ])
    expect(codec.finish().events).toEqual([])
  })

  it('checks the expected resume session against CLI output', () => {
    const codec = createClaudeInteractiveCodec({ sessionId: claudeSession })
    codec.start()
    expect(frames(codec.submit('Continue'))[0].session_id).toBe(claudeSession)
    const mismatch = receive(codec, { ...claudeDelta, session_id: 'another-session' })
    fails(mismatch, 'INTERACTIVE_PROTOCOL')
    expect(mismatch.events).toHaveLength(1)
    expect(receive(codec, claudeDone).events).toEqual([])

    const resumed = createClaudeInteractiveCodec({ sessionId: claudeSession })
    resumed.start()
    resumed.submit('Continue')
    expect(receive(resumed, claudeDone).events).toEqual([
      { kind: 'session', sessionId: claudeSession }, { kind: 'result', sessionId: claudeSession, text: '答案' },
    ])
  })

  it('denies tool use and refuses unfamiliar control requests', () => {
    const tool = claudeTurn()
    const denied = receive(tool, {
      type: 'control_request', request_id: 'perm-1', request: { subtype: 'can_use_tool', tool_name: 'Edit' },
    })
    expect(frames(denied)).toEqual([{
      type: 'control_response', response: {
        request_id: 'perm-1', subtype: 'success', response: { behavior: 'deny', message: expect.any(String) },
      },
    }])
    expect(denied.events[0]).toEqual({ kind: 'approval-denied', requestId: 'perm-1', method: 'can_use_tool' })
    fails(denied, 'INTERACTIVE_POLICY')
    expect(receive(tool, claudeDone).events).toEqual([])

    const deniedUnknown = receive(claudeTurn(), {
      type: 'control_request', request_id: 'other', request: { subtype: 'new_control' },
    })
    expect(frames(deniedUnknown)).toEqual([{
      type: 'control_response', response: { subtype: 'error', request_id: 'other', error: expect.any(String) },
    }])
  })

  it.each([
    { ...claudeInit, tools: ['Read'] },
    { ...claudeDone, permission_denials: [{}] },
    { ...claudeDelta, event: { type: 'content_block_start', content_block: { type: 'tool_use' } } },
    { ...claudeDelta, parent_tool_use_id: 'subagent' },
  ])('fails closed when the transcript reveals tools or tool denials: %j', frame => {
    const codec = claudeTurn()
    fails(receive(codec, frame), 'INTERACTIVE_POLICY')
    expect(receive(codec, claudeDone).events).toEqual([])
  })

  it('requires a successful terminal result and never treats EOF as success', () => {
    const failed = claudeTurn()
    fails(receive(failed, { ...claudeDone, subtype: 'error_during_execution', is_error: true }), 'INTERACTIVE_REMOTE')
    const incomplete = claudeTurn()
    receive(incomplete, claudeDelta)
    fails(incomplete.finish(), 'INTERACTIVE_INCOMPLETE')
    expect(incomplete.finish().events).toEqual([])
    fails(receive(claudeTurn(), { ...claudeDone, result: '' }), 'INTERACTIVE_PROTOCOL')
    fails(claudeTurn().receive('{'), 'INTERACTIVE_PROTOCOL')
  })
})

const codexThread = 'thread-fixture'
const codexReady = { id: 1, result: { thread: { id: codexThread }, approvalPolicy: 'never', sandbox: { type: 'readOnly', networkAccess: false } } }
const turnId = 'turn-a'
const inProgress = { id: turnId, status: 'inProgress' }
const started = { method: 'turn/started', params: { threadId: codexThread, turn: inProgress } }
const done = { method: 'turn/completed', params: { threadId: codexThread, turn: { id: turnId, status: 'completed', error: null } } }
const delta = {
  method: 'item/agentMessage/delta',
  params: { threadId: codexThread, turnId, itemId: 'item-a', delta: '答案' },
}

function codexOpening(resumeThreadId?: string) {
  const codec = createCodexInteractiveCodec({ resumeThreadId })
  codec.start()
  receive(codec, { id: 0, result: { userAgent: 'fixture' } })
  return codec
}

function codexTurn() {
  const codec = codexOpening()
  receive(codec, codexReady)
  codec.submit('Explain this term')
  receive(codec, { id: 2, result: { turn: inProgress } })
  return codec
}

describe('Codex interactive app-server stdio', () => {
  it('follows official handshake and only allows text turns under confirmed read-only policy', () => {
    const clientInfo = { name: 'fixture', title: 'Fixture', version: '1.0' }
    const codec = createCodexInteractiveCodec({ clientInfo })
    expect(frames(codec.start())).toEqual([{ id: 0, method: 'initialize', params: { clientInfo } }])
    const early = codec.submit('Too early')
    fails(early, 'INTERACTIVE_STATE', false)
    expect(early.outbound).toEqual([])
    expect(frames(receive(codec, { id: 0, result: { userAgent: 'fixture' } }))).toEqual([
      { method: 'initialized', params: {} },
      { id: 1, method: 'thread/start', params: { approvalPolicy: 'never', sandbox: 'read-only' } },
    ])
    expect(receive(codec, codexReady).events).toEqual([{ kind: 'session', sessionId: codexThread }, { kind: 'ready' }])
    expect(frames(codec.submit('Explain\nthis'))).toEqual([{
      id: 2, method: 'turn/start', params: {
        threadId: codexThread, approvalPolicy: 'never', sandboxPolicy: { type: 'readOnly', networkAccess: false },
        input: [{ type: 'text', text: 'Explain\nthis' }],
      },
    }])
    receive(codec, started)
    receive(codec, { id: 2, result: { turn: inProgress } })
    expect(receive(codec, delta).events).toEqual([{ kind: 'text-delta', text: '答案' }])
    expect(receive(codec, {
      method: 'item/completed', params: { threadId: codexThread, turnId, item: { type: 'agentMessage', id: 'item-a', text: '最终答案' } },
    }).events).toEqual([])
    expect(receive(codec, done).events).toEqual([{ kind: 'result', sessionId: codexThread, text: '最终答案' }])
    expect(frames(codec.submit('Follow-up'))[0]).toMatchObject({ id: 3, params: { threadId: codexThread } })
    fails(codec.submit('Concurrent'), 'INTERACTIVE_STATE', false)
    receive(codec, { id: 3, result: { turn: { id: 'turn-b', status: 'inProgress' } } })
    expect(receive(codec, done).events).toEqual([])
    receive(codec, { ...delta, params: { ...delta.params, turnId: 'turn-b', delta: 'Again' } })
    expect(receive(codec, { ...done, params: { ...done.params, turn: { ...done.params.turn, id: 'turn-b' } } }).events)
      .toEqual([{ kind: 'result', sessionId: codexThread, text: 'Again' }])
    expect(codec.finish().events).toEqual([])
  })

  it('resumes only the requested thread and refuses lower or unconfirmed policies', () => {
    const codec = createCodexInteractiveCodec({ resumeThreadId: codexThread })
    codec.start()
    expect(frames(receive(codec, { id: 0, result: { userAgent: 'fixture' } }))[1]).toEqual({
      id: 1, method: 'thread/resume', params: { threadId: codexThread, approvalPolicy: 'never', sandbox: 'read-only' },
    })
    expect(receive(codec, codexReady).events).toContainEqual({ kind: 'ready' })
    fails(receive(codexOpening('wanted'), codexReady), 'INTERACTIVE_PROTOCOL')
    for (const override of [{ approvalPolicy: undefined }, { sandbox: { type: 'workspaceWrite' } }, { sandbox: { type: 'readOnly', networkAccess: true } }]) {
      fails(receive(codexOpening(), { id: 1, result: { ...codexReady.result, ...override } }), 'INTERACTIVE_POLICY')
    }
    fails(receive(codexOpening(), { id: 1, error: { code: -32602, message: 'unsupported' } }), 'INTERACTIVE_REMOTE')
  })

  it.each([
    ['item/commandExecution/requestApproval', { result: { decision: 'decline' } }],
    ['item/fileChange/requestApproval', { result: { decision: 'decline' } }],
    ['item/permissions/requestApproval', { result: { permissions: {}, scope: 'turn' } }],
    ['mcpServer/elicitation/request', { result: { action: 'decline', content: null } }],
    ['item/tool/call', { error: { code: -32601, message: expect.any(String) } }],
    ['future/requestApproval', { error: { code: -32601, message: expect.any(String) } }],
  ])('rejects %s and latches the policy violation', (method, refusal) => {
    const codec = codexTurn()
    const denied = receive(codec, { method, id: 2, params: { threadId: codexThread, turnId } })
    expect(frames(denied)).toEqual([{ id: 2, ...refusal }])
    expect(denied.events[0]).toEqual({ kind: 'approval-denied', requestId: 2, method })
    fails(denied, 'INTERACTIVE_POLICY')
    expect(receive(codec, done).events).toEqual([])
  })

  it('ignores unrelated notifications and rejects tool activity on the active turn', () => {
    const codec = codexTurn()
    expect(receive(codec, { ...delta, params: { ...delta.params, threadId: 'unrelated' } }).events).toEqual([])
    expect(receive(codec, { ...delta, params: { ...delta.params, turnId: 'unrelated' } }).events).toEqual([])
    expect(receive(codec, { method: 'error', params: { threadId: codexThread, turnId, willRetry: true } }).events).toEqual([])
    const observed = receive(codec, { method: 'item/started', params: { threadId: codexThread, turnId, item: { type: 'fileChange' } } })
    fails(observed, 'INTERACTIVE_POLICY')
    expect(observed.outbound).toEqual([])
  })

  it('rejects unmatched or missing acknowledgements and unsuccessful terminal statuses', () => {
    const opening = createCodexInteractiveCodec()
    opening.start()
    fails(receive(opening, { id: 1, result: {} }), 'INTERACTIVE_PROTOCOL')
    fails(codexOpening().finish(), 'INTERACTIVE_INCOMPLETE')
    const mismatchedTurn = codexOpening()
    receive(mismatchedTurn, codexReady)
    mismatchedTurn.submit('Text')
    receive(mismatchedTurn, started)
    fails(receive(mismatchedTurn, { id: 2, result: { turn: { ...inProgress, id: 'different' } } }), 'INTERACTIVE_PROTOCOL')
    const incomplete = codexTurn()
    receive(incomplete, delta)
    fails(incomplete.finish(), 'INTERACTIVE_INCOMPLETE')
    for (const status of ['failed', 'interrupted']) {
      const codec = codexTurn()
      receive(codec, delta)
      fails(receive(codec, { ...done, params: { ...done.params, turn: { id: turnId, status } } }), 'INTERACTIVE_REMOTE')
    }
    fails(receive(codexTurn(), done), 'INTERACTIVE_PROTOCOL')
  })
})
