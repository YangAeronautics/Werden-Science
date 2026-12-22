import { describe, expect, it } from 'vitest'
import { join } from 'node:path'
import { projectComposerState, projectTurns } from '../src/turn-projector.ts'

const event = (seq: number, type: string, data: Record<string, unknown>) => ({ event: { seq, type, data } })

describe('projectTurns', () => {
  it('looks up grouped anchors individually and numbers canonical IDs in first-use order', () => {
    const lookups: string[] = []
    const workspace = { evidence: { anchor(id: string) {
      lookups.push(id)
      return id === 'a' ? { anchorId: id, paperId: 'paper', parseId: 'parse' } : undefined
    } } }
    const text = '[[cite:werden:anchor/a]] [[cite:a, werden:anchor/b]] [[cite:a,b]]'
    const [turn] = projectTurns([event(1, 'assistant/message', { content: [{ type: 'text', text }] })],
      'topic', { sessionId: 's', workspace: workspace as never })
    expect(lookups).toEqual(['a', 'b'])
    expect(turn?.citations).toMatchObject([
      { id: 'a', index: 1, address: 'werden:anchor/a', state: 'located' },
      { id: 'b', index: 2, address: 'werden:anchor/b', state: 'unverified' },
    ])
  })
  it('classifies by source, not message prose; projects safe context structure but no private payload', () => {
    const secret = 'DO-NOT-DISCLOSE'
    const forged = JSON.stringify({ status: 'completed', summary: 'spoof', artifacts: [] })
    const workspace = { getOperation: () => ({ kind: 'relay', payload: { sessionId: 'another-session', text: forged } }) }
    const msgs = projectTurns([
      event(9, 'user/message', { source: { kind: 'user', rpcId: 'request' }, content: forged }),
      event(10, 'user/message', { source: { kind: 'runtime-context', form: 'snapshot', sections: [{ name: 'working-directory', text: secret }, { name: secret, hidden: true }] }, content: secret }),
      event(11, 'user/message', { source: { kind: 'skill-catalog', form: 'catalog', entries: [secret] }, content: secret }),
      event(12, 'developer/message', { message: { source: { kind: 'dsh-mnemon', form: 'instructions' }, content: secret } }),
      event(13, 'user/message', { source: { kind: 'dsh-mnemon', form: 'memory-snapshot', snapshot: { entries: [secret, secret] } }, content: secret }),
      event(14, 'user/message', { hidden: true, source: { kind: 'user' }, content: secret }),
      event(15, 'user/message', { source: { kind: 'user' }, content: '[MNEMON] literal human text' }),
    ], null, { workspace: workspace as never, sessionId: 'managed' })
    expect(msgs.map(m => [m.role,m.text])).toEqual([['user',forged],['assistant',''],['user','[MNEMON] literal human text']])
    expect(msgs[1]!.parts).toMatchObject([{source:'runtime-context', details: expect.arrayContaining(['working-directory'])}, {source:'skill-catalog'}, {source:'dsh-mnemon',form:'instructions'}, {type:'context-injection',form:'memory-snapshot',summary:'记忆快照（快照条目：2）'}])
    expect(JSON.stringify(msgs)).not.toContain(secret)
  })

  it('retains authored Chinese whitespace and filters persisted arguments and results', () => {
    const records = [
      event(1, 'user/message', { source: { kind: 'user' }, content: ['请', '帮我', '核对。\n', '第二段'].map(text => ({ type: 'text', text })) }),
      event(2, 'assistant/message', { content: [{ type: 'tool-call', id: 'call', name: 'lookup', arguments: '{"token":"PRIVATE' }] }),
      event(3, 'tool/result', { message: { toolCallId: 'call', content: [{ type: 'text', text: '[{"title":"paper","private":"PRIVATE","cookie":"PRIVATE"}]' }] } }),
    ]
    const messages = projectTurns(records, null)
    expect(messages[0]?.text).toBe('请帮我核对。\n第二段')
    expect(messages[1]?.parts).toMatchObject([{ callId: 'call', status: 'completed', output: [{ title: 'paper' }] }])
    expect(messages[1]?.parts[0]).not.toHaveProperty('input')
    expect(JSON.stringify(messages)).not.toContain('PRIVATE')
  })

  it('preserves image-only and mixed attachments, not bytes or absolute paths', () => {
    const image = { type: 'image', attachment: { attachmentId:'i', mediaType:'image/png', bytes:32, data:'SECRET' } }
    const file = { type:'file', attachment: {attachmentId:'f',name:'/SECRET/paper.pdf',bytes:42} }
    const msgs = projectTurns([event(1,'user/message',{content:[image]}),event(2,'user/message',{content:[{type:'text',text:'read'},file]}),event(3,'assistant/message',{turn:1,step:2,message:{content:[file]}})], null)
    expect(msgs[0]?.parts).toMatchObject([{type:'attachment',kind:'image',id:'i',mediaType:'image/png'}])
    // DSH contract: attachment parts precede text in human user messages.
    expect(msgs[1]?.parts).toMatchObject([{type:'attachment',name:'paper.pdf'},{type:'text',text:'read'}])
    expect(msgs[2]).toMatchObject({turn:1,step:2,parts:[{type:'attachment',key:'step:1:2:0',id:'f'}]})
    expect(JSON.stringify(msgs)).not.toContain('SECRET')
  })

  it('merges standalone and embedded calls by identity; preserves safe metadata and factual approval status', () => {
    const call = {callId:'x',name:'shell',arguments:JSON.stringify({command:'echo test',headers:{Authorization:'SECRET'},hiddenOutput:{internal:true,text:'SECRET'}})}
    const records = [event(1,'tool/call',call),event(2,'assistant/message',{content:[{...call,type:'tool-call'}]}),event(3,'tool/result',{callId:'x',meta:{status:'waiting_approval',private:'SECRET',diffLines:[{text:'line',variant:'added',private:'SECRET'}]}})]
    const [pending] = projectTurns(records,null)
    expect(pending!.parts).toMatchObject([{type:'tool',status:'waiting_approval',callId:'x',command:'echo test',diffLines:[{text:'line',variant:'added'}]}])
    expect(pending!.parts[0]).not.toHaveProperty('approvalId')
    expect(JSON.stringify(pending)).not.toContain('SECRET')
    const url = projectTurns([event(1,'tool/result',{callId:'u',meta:{hits:[{sourceId:'s1',url:'https://example.test/paper',title:'Paper'},{sourceId:'s2',url:'javascript:alert(1)',title:'Bad'}]}})],null)
    expect(url[0]?.parts.find(p => p.type === 'tool')).toMatchObject({meta:{hits:[{sourceId:'s1',url:'https://example.test/paper',title:'Paper'},{sourceId:'s2',title:'Bad'}]}})
    const done = projectTurns([...records,event(4,'tool/result',{callId:'x',meta:{status:'completed',approvalId:'old',exitCode:0}})],null)
    expect(done[0]!.parts).toMatchObject([{status:'completed',exitCode:0}])
    expect(done[0]!.parts[0]).not.toHaveProperty('approvalId')
  })

  it.each([[{kind:'aborted',reason:{kind:'disposed'}},'本轮已中断（宿主会话已释放）'],[{kind:'cancelled'},'本轮已取消'],[{kind:'max-tokens'},'本轮已达到输出长度限制']])('projects an interrupted turn even without an assistant message', (reason,message) => {
    expect(projectTurns([event(20,'turn/end',{turn:1,reason})],null)).toMatchObject([{role:'assistant',turn:1,error:{message}}])
    expect(projectTurns([event(20,'turn/end',{reason:{kind:'completed'}})],null)).toEqual([])
  })

  it('filters synthetic host system reminders and memory snapshots while keeping real user turns', () => {
    const records = [
      { event: { seq: 1, type: 'user/message', data: { synthetic: true, content: [{ type: 'text', text: 'internal context' }] } } },
      { event: { seq: 2, type: 'user/message', data: { content: [{ type: 'text', text: '<system-reminder>Do not leak me</system-reminder>' }] } } },
      { event: { seq: 3, type: 'user/message', data: { content: [{ type: 'text', text: '<memory-snapshot>old memory</memory-snapshot>\n帮我调研图神经网络' }] } } },
      { event: { seq: 4, type: 'user/message', data: { mode: 'steer', content: [{ type: 'text', text: '只看 2024 年后的顶会' }] } } },
    ]
    const msgs = projectTurns(records, 't1')
    expect(msgs).toHaveLength(2)
    expect(msgs[0]).toMatchObject({ role: 'user', text: '帮我调研图神经网络' })
    expect(msgs[1]).toMatchObject({ role: 'user', text: '只看 2024 年后的顶会', mode: 'steer' })
  })

  it('pairs tool-call and tool/result by callId into one assistant turn with citations and deliverables', () => {
    const anchorId = '99820000-0000-4000-8000-000000000001'
    const surveyAddr = 'werden:survey/99820000-0000-4000-8000-000000000002'
    const records = [
      {
        event: {
          seq: 10,
          type: 'assistant/message',
          data: {
            model: 'deepseek-reasoner',
            content: [
              { type: 'reasoning', text: '先搜索文献再汇总', durationMs: 1200 },
              { type: 'tool-call', id: 'c1', name: 'werden_literature_search', input: { query: 'GNN' } },
            ],
          },
        },
      },
      {
        event: {
          seq: 11,
          type: 'tool/result',
          data: {
            name: 'werden_literature_search',
            message: { toolCallId: 'c1', isError: false, content: [{ type: 'text', text: '{"hits":3}' }] },
            meta: { kind: 'artifact', topicId: 't1', address: surveyAddr, title: 'GNN 综述', version: 2, verifiedCount: 3 },
          },
        },
      },
      {
        event: {
          seq: 12,
          type: 'assistant/message',
          data: {
            content: [{ type: 'text', text: `根据实证结果 [[cite:${anchorId}]]，收敛更快。` }],
            usage: { inputTokens: 120, outputTokens: 80 },
          },
        },
      },
      { event: { seq: 13, type: 'turn/end', data: { durationMs: 3400 } } },
    ]
    const ws = {
      evidence: { anchor: (id: string) => (id === anchorId ? { anchorId: id, paperId: 'p1', parseId: 'pr1', page: 4, text: 'Table 2 shows 12% gain', precision: 'bbox' as const, bbox: [0, 0, 1, 1], kind: 'text', blockId: 'b1' } : undefined) },
      paperCatalog: { get: (id: string) => (id === 'p1' ? { paperId: 'p1', title: 'Fast GNN', authors: ['Alice'], year: 2025, source: 'arxiv' as const, sourceId: '2501.0001', doi: null, arxiv: '2501.0001', pmid: null, url: '', topicIds: ['t1'], sources: [] } : undefined) },
    }
    const msgs = projectTurns(records, 't1', { sessionId: 's1', workspace: ws as never })
    expect(msgs).toHaveLength(1)
    const turn = msgs[0]!
    expect(turn.role).toBe('assistant')
    expect(turn.parts.filter(p => p.type === 'tool')).toHaveLength(1)
    expect(turn.parts.find(p => p.type === 'tool')).toMatchObject({ callId: 'c1', status: 'completed', output: { hits: 3 } })
    expect(turn.citations).toHaveLength(1)
    expect(turn.citations![0]).toMatchObject({ index: 1, paperTitle: 'Fast GNN', page: 4, state: 'located', precision: 'block' })
    expect(turn.deliverables).toHaveLength(1)
    expect(turn.deliverables![0]).toMatchObject({ kind: 'survey', title: 'GNN 综述', version: 2, verifiedCount: 3, address: surveyAddr })
    expect(turn.stats).toMatchObject({ model: 'deepseek-reasoner', durationMs: 3400, tokensIn: 120, tokensOut: 80 })
  })

  it('projects subagent dispatch as a normal tool row with childSession and relayed reports as waking TurnTrigger', () => {
    const text = JSON.stringify({ status: 'completed', summary: '已完成 5 篇核心论文综述', artifacts: ['werden:survey/99820000-0000-4000-8000-000000000002'] })
    const records = [
      {
        event: {
          seq: 20,
          type: 'assistant/message',
          data: {
            content: [{ type: 'tool-call', id: 'd1', name: 'werden_dispatch_session', input: { presetId: 'werden-literature', nodeTitle: '文献调研', task: '检索 5 篇论文' } }],
          },
        },
      },
      {
        event: {
          seq: 21,
          type: 'tool/result',
          data: {
            name: 'werden_dispatch_session',
            message: { toolCallId: 'd1', isError: false, content: [{ type: 'text', text: JSON.stringify({ nodeId: 'n1', sessionId: 'child-1', status: 'dispatched' }) }] },
          },
        },
      },
      { event: { seq: 22, type: 'turn/end', data: {} } },
      {
        event: {
          seq: 23,
          time: Date.UTC(2026, 11, 7, 3, 33),
          type: 'user/message',
          data: { source: { kind: 'user', rpcId: 'op-1' }, content: [{ type: 'text', text }] },
        },
      },
    ]
    const workspace = { getOperation: (id: string) => id === 'op-1' ? { kind: 'relay', payload: { sessionId: 'sup-1', source: 'child-1', text } } : undefined }
    const msgs = projectTurns(records, 't1', { sessionId: 'sup-1', workspace: workspace as never })
    expect(msgs).toHaveLength(2)
    expect(msgs[0]!.parts).toHaveLength(1)
    expect(msgs[0]!.parts[0]).toMatchObject({
      type: 'tool',
      name: 'werden_dispatch_session',
      status: 'completed',
      childSession: { parentSessionId: 'sup-1', childSessionId: 'child-1', agentName: '文献情报分身', nodeTitle: '文献调研' },
    })
    expect(msgs[0]!.outcome).toBe('worked')
    expect(msgs[0]!.endSeq).toBe(22)
    expect(msgs[1]!.role).toBe('assistant')
    expect(msgs[1]!.parts[0]).toMatchObject({
      type: 'context-injection',
      kind: 'subagent-settled',
      waking: true,
      stopReason: 'completed',
      senderSessionId: 'child-1',
      summary: '已完成 5 篇核心论文综述',
      details: ['已完成 5 篇核心论文综述', '产物：werden:survey/99820000-0000-4000-8000-000000000002'],
    })
  })

  it('drops runtime-memory wrappers and split MNEMON records while keeping human text', () => {
    const records = [
      { event: { seq: 1, type: 'user/message', data: { content: [{ type: 'text', text: '<runtime-memory-file name="USER.md">\n画像\n</runtime-memory-file>' }] } } },
      { event: { seq: 2, type: 'user/message', data: { content: [{ type: 'text', text: '</runtime-memory-file> MNEMON VIEW TOOLS (available in this View): mnemon_document_search, mnemon_recall' }] } } },
      { event: { seq: 3, type: 'user/message', data: { content: [{ type: 'text', text: '<runtime-memory-file name="MEMORY.md">old</runtime-memory-file>\n请帮我检查量纲' }] } } },
      { event: { seq: 4, type: 'user/message', data: { content: [{ type: 'text', text: 'MNEMON RUNTIME MEMORY SNAPSHOT\n旧快照' }] } } },
    ]
    const msgs = projectTurns(records, 't1')
    expect(msgs).toHaveLength(1)
    expect(msgs[0]).toMatchObject({ role: 'user', text: '请帮我检查量纲' })
  })

  it('reads dispatch arguments from a JSON string, resolves the member from bindings, and settles the tool row on report', () => {
    const address = 'werden:survey/65df7d49-a040-4e41-b69f-d28cc8d918ec'
    const report = JSON.stringify({ status: 'completed', summary: '已核对两篇', artifacts: [address, 'not-a-resource'], sourceSessionId: 'child-1' })
    const args = JSON.stringify({ presetId: 'werden-literature', task: '核对单摆公式出处', nodeTitle: '文献调研' })
    const records = [
      { event: { seq: 30, type: 'assistant/message', data: { content: [{ type: 'tool-call', id: 'd1', name: 'werden_dispatch_session', arguments: args }] } } },
      { event: { seq: 31, type: 'tool/result', data: { name: 'werden_dispatch_session', message: { toolCallId: 'd1', isError: false, content: [{ type: 'text', text: JSON.stringify({ sessionId: 'child-1', status: 'dispatched' }) }] } } } },
      { event: { seq: 32, type: 'turn/end', data: {} } },
      { event: { seq: 33, type: 'user/message', data: { source: { kind: 'user', rpcId: 'r1' }, content: [{ type: 'text', text: report }] } } },
    ]
    const ws = { getOperation: () => ({ kind: 'relay', payload: { sessionId: 'sup', text: report, source: 'child-1' } }), listBindings: () => [{ sessionId: 'child-1', presetId: 'werden-literature', title: '文献情报分身' }] }
    const msgs = projectTurns(records, 't1', { sessionId: 'sup', workspace: ws as never })
    expect(msgs.flatMap(m => m.parts).find(p => p.type === 'context-injection' && p.kind === 'subagent-settled'))
      .toMatchObject({ reportStatus: 'completed', reportResources: [address] })
    const dispatchTool = msgs.flatMap(m => m.parts).find(p => p.type === 'tool' && p.callId === 'd1')
    expect(dispatchTool).toMatchObject({
      type: 'tool',
      status: 'completed',
      meta: { summary: '已核对两篇' },
      childSession: { parentSessionId: 'sup', childSessionId: 'child-1', agentName: '文献情报分身', nodeTitle: '文献调研' },
    })
  })

  it('classifies waking TurnTrigger records, preserves unknown stopReason, collapses retries, and emits notices/outcomes', () => {
    const records = [
      event(1, 'session/end-seed', { inherited: true }),
      event(2, 'user/message', { source: { kind: 'retry' }, content: [] }),
      event(3, 'user/message', { source: { kind: 'subagent-settled', stopReason: 'custom-timeout' }, content: 'child timed out' }),
      event(4, 'user/message', { source: { kind: 'cordis-host-runner' }, content: 'plugin woke session' }),
      event(5, 'user/message', { source: { kind: 'webhook', provider: 'github' }, content: 'PR merged' }),
      event(6, 'compaction', { summary: '已折叠 12 轮历史' }),
      event(7, 'model/retry', { reason: '502' }),
      event(8, 'model/retry', { reason: '502' }),
      event(9, 'assistant/message', { content: [{ type: 'text', text: '收到。' }] }),
      event(10, 'turn/end', { reason: { kind: 'completed' }, durationMs: 1200 }),
    ]
    const msgs = projectTurns(records, null)
    expect(msgs[0]!.parts[0]).toMatchObject({ type: 'notice', kind: 'inherited' })
    expect(msgs[1]!.parts[0]).toMatchObject({ type: 'context-injection', kind: 'retry', waking: true, compact: true })
    expect(msgs[2]!.parts[0]).toMatchObject({ type: 'context-injection', kind: 'subagent-settled', waking: true, stopReason: 'custom-timeout' })
    expect(msgs[3]!.parts[0]).toMatchObject({ type: 'context-injection', kind: 'plugin', waking: true })
    expect(msgs[4]!.parts[0]).toMatchObject({ type: 'context-injection', kind: 'webhook', provider: 'github', waking: true })
    expect(msgs[5]!.parts[0]).toMatchObject({ type: 'notice', kind: 'compaction', summary: '已折叠 12 轮历史' })
    expect(msgs[6]!.parts[0]).toMatchObject({ type: 'notice', kind: 'retry', summary: '已重试 2 次', detail: '502' })
    expect(msgs[6]!.outcome).toBe('took')
  })

  it('extracts polymorphic tool presentation fields and nested parentCallId without leaking unsafe URLs', () => {
    const records = [
      event(1, 'tool/call', { callId: 'r1', name: 'read', arguments: JSON.stringify({ file_path: 'src/a.ts', startLine: 10, endLine: 20 }) }),
      event(2, 'tool/result', { callId: 'r1', content: 'export const x = 1' }),
      event(3, 'tool/call', { callId: 'g1', name: 'grep', parentCallId: 'r1', arguments: JSON.stringify({ pattern: 'const x' }) }),
      event(4, 'tool/result', { callId: 'g1', output: { matches: [{ path: 'src/a.ts', line: 10, snippet: 'const x = 1' }] } }),
      event(5, 'tool/call', { callId: 'w1', name: 'web_search', arguments: JSON.stringify({ query: 'DSH' }) }),
      event(6, 'tool/result', { callId: 'w1', output: { results: [{ title: 'Safe', url: 'https://example.org' }, { title: 'Evil', url: 'javascript:alert(1)' }] } }),
      event(7, 'tool/call', { callId: 'b1', name: 'bash', arguments: JSON.stringify({ command: 'ls' }) }),
      event(8, 'tool/result', { callId: 'b1', output: { stdout: 'a.ts', exitCode: 0 } }),
      event(9, 'tool/call', { callId: 's1', name: 'subagent', arguments: JSON.stringify({ task: 'sub' }) }),
      event(10, 'tool/result', { callId: 's1', output: { ok: true } }),
    ]
    const [turn] = projectTurns(records, null, { sessionId: 'parent' })
    expect(turn!.parts[0]).toMatchObject({ type: 'tool', name: 'read', filePath: 'src/a.ts', startLine: 10, readEndLine: 20, readExcerpt: 'export const x = 1' })
    expect(turn!.parts[1]).toMatchObject({ type: 'tool', name: 'grep', parentCallId: 'r1', searchQuery: 'const x', searchHits: [{ path: 'src/a.ts', line: 10, snippet: 'const x = 1' }] })
    expect(turn!.parts[2]).toMatchObject({ type: 'tool', name: 'web_search', webQuery: 'DSH', webResults: [{ title: 'Safe', url: 'https://example.org/' }] })
    expect(turn!.parts[3]).toMatchObject({ type: 'tool', name: 'bash', command: 'ls', terminalOutput: 'a.ts', exitCode: 0 })
    // No real childSessionId returned -> must not fabricate childSession from callId
    expect(turn!.parts[4]).not.toHaveProperty('childSession')
  })

  it('derives composer todos, queue, contextUsage (no fake percent without window), and pendingTakeovers', () => {
    const records = [
      event(1, 'assistant/message', {
        content: [{ type: 'tool-call', id: 'td1', name: 'todo_write', arguments: JSON.stringify({ todos: [{ content: '核对公式', status: 'in_progress' }] }) }],
        usage: { inputTokens: 10_000, outputTokens: 2_000, cacheReadInputTokens: 30_000, cacheCreationInputTokens: 1_000 },
      }),
      event(2, 'tool/result', { callId: 'ap1', name: 'bash', meta: { status: 'waiting_approval', approvalId: 'app-1', command: 'rm -rf tmp' } }),
    ]
    const msgs = projectTurns(records, null)
    const withoutWindow = projectComposerState(records, msgs, {
      inbox: { 'next-turn': [{ id: 'q1', content: [{ type: 'text', text: '排队句' }] }] },
    })
    expect(withoutWindow.todos).toEqual([{ id: 'todo-0', title: '核对公式', status: 'in_progress' }])
    expect(withoutWindow.queue).toEqual([{ id: 'q1', text: '排队句', target: 'next-turn' }])
    expect(withoutWindow.contextUsage?.percent).toBeUndefined()
    expect(withoutWindow.contextUsage).toMatchObject({ uncachedInput: 10_000, output: 2_000, cacheRead: 30_000, cacheWrite: 1_000 })
    expect(withoutWindow.pendingTakeovers).toMatchObject([{ type: 'approval', id: 'app-1', detail: 'rm -rf tmp' }])

    const withWindow = projectComposerState([event(0, 'request/context', { contextWindow: 100_000 }), ...records], msgs)
    expect(withWindow.contextUsage?.percent).toBe(43)
    expect(withoutWindow.pendingTakeovers?.[0]?.channel).toBe('dsh-remote')
  })

  it('honors a cleared todo projection after turn/start', () => {
    const messages = projectTurns([event(1, 'tool/call', { callId: 'todo', name: 'todo_write', arguments: JSON.stringify({ todos: [{ content: 'old turn', status: 'pending' }] }) })], null)
    expect(projectComposerState([], messages, {}).todos).toHaveLength(1)
    expect(projectComposerState([], messages, { todos: null }).todos).toBeUndefined()
  })

  it('uses the reported context composition independently from the pressure denominator', () => {
    const compose = (values: Record<string, unknown>) => projectComposerState([], [], values).contextUsage
    const empty = { systemTokens: 0, toolsTokens: 0, messageTokens: 0 }
    expect(compose({ contextBreakdown: empty })).toEqual(empty)
    for (const invalid of [undefined, {}, { systemTokens: 0, toolsTokens: 1 }, { ...empty, messageTokens: -1 }, { ...empty, toolsTokens: 0.5 }]) {
      expect(compose({ contextBreakdown: invalid })).toBeUndefined()
    }
    const composition = { systemTokens: 12, toolsTokens: 43, messageTokens: 58 }
    expect(compose({ contextBreakdown: composition, contextPressure: { projectedTokens: 80, pressureTokens: 60, contextWindow: 200 } }))
      .toEqual({ ...composition, totalTokens: 80, windowTokens: 200, percent: 40 })
  })

  it('wakes the receiving session for tasks and instructions, keeping accepted notices quiet', () => {
    const card = { kind: 'task', task: '节选', title: '核对文献', sessionId: 'child', taskRead: 'launch' }
    const records = [event(1, 'assistant/message', { content: [{ type: 'text', text: '上一轮' }] }),
      event(2, 'user/message', { source: { kind: 'werden', form: 'task' }, id: 'werden:launch', content: JSON.stringify(card) }),
      event(3, 'user/message', { source: { kind: 'werden', form: 'instruction' }, content: '核对表二' }),
      event(4, 'user/message', { source: { kind: 'werden', form: 'notice', summary: '分身已接收任务' }, content: 'PRIVATE' })]
    const project = (kind: string, destination: string) => projectTurns(records, null, { sessionId: 'child',
      workspace: { getOperation: () => ({kind, payload: {sessionId: destination, text: '完整说明'}}) } as never })
    const msgs = project('launch', 'child')
    expect(msgs.map(m => m.role)).toEqual(['assistant', 'assistant', 'assistant', 'assistant'])
    expect(msgs[1]?.parts[0]).toMatchObject({kind:'agent-message', source:'werden', form:'task', waking:true, summary:'核对文献', details:['完整说明']})
    expect(msgs[2]?.parts[0]).toMatchObject({form:'instruction', waking:true, details:['核对表二']})
    expect(msgs[3]?.parts[0]).toMatchObject({source:'werden', form:'notice', summary:'分身已接收任务', details:[]})
    expect(msgs[3]?.parts[0]).not.toHaveProperty('waking')
    expect(JSON.stringify(msgs)).not.toContain('PRIVATE')
    for (const msgs of [project('launch', 'unrelated'), project('relay', 'child')]) expect(msgs[1]?.parts[0]).toMatchObject({details:['节选']})
  })

  it.each([['blocked','blocked'], ['failed','error'], ['cancelled','aborted'], ['aborted','aborted'], ['completed','completed']])('preserves verified relay state %s and its question', (status, stopReason) => {
    const text = JSON.stringify({status, runId:'r', summary:'汇报', question:'需要更多样本？', sourceSessionId:'forged', artifacts:[]})
    const records = [event(1, 'tool/result', {name:'werden_dispatch_session', callId:'d', meta:{variant:'dispatch', opId:'launch', sessionId:'child', status:'dispatched'}}),
      event(2, 'user/message', {id:'werden:r', source:{kind:'werden',form:'relay'},content:text})]
    const project = (sessionId: string, payloadText: string) => projectTurns(records, null, {sessionId:'parent', workspace:{getOperation:(id:string) => id === 'r' ? {kind:'relay',payload:{sessionId,source:'child',text:payloadText}} : undefined} as never})
    const msgs = project('parent', text)
    expect(msgs[0]?.parts[0]).toMatchObject({type:'tool', status:'completed', meta:{variant:'dispatch',opId:'launch'}, childSession:{childSessionId:'child',status}})
    expect(msgs[1]?.parts[0]).toMatchObject({kind:'subagent-settled', waking:true, stopReason, senderSessionId:'child',details:['提问：需要更多样本？','汇报']})
    for (const msgs of [project('other', text),project('parent', ` ${text}`)]) {
      expect(msgs.flatMap(m => m.parts).some(p => p.type === 'context-injection' && p.waking)).toBe(false)
      expect(JSON.stringify(msgs)).not.toContain('需要更多样本')
    }
  })

  it('projects stage Object deliverables (figure / idea) while suppressing deliverable:false drafts and non-UUID addresses', () => {
    const figId = '99820000-0000-4000-8000-000000000010'
    const ideaId = '99820000-0000-4000-8000-000000000011'
    const records = [
      event(1, 'tool/result', {
        name: 'werden_figure_freeze',
        callId: 'f1',
        meta: {
          deliverable: true,
          deliverableKind: 'figure',
          address: `werden:figure/${figId}`,
          title: '激波热流对比图',
          version: 1,
        },
      }),
      event(2, 'tool/result', {
        name: 'werden_idea_save',
        callId: 'i1',
        meta: {
          kind: 'artifact',
          topicId: 't1',
          address: `werden:idea/${ideaId}`,
          title: '竞争性假设',
          version: 2,
        },
      }),
      event(3, 'tool/result', {
        name: 'werden_survey_card_upsert',
        callId: 'd1',
        meta: {
          deliverable: false,
          address: `werden:survey/${figId}`,
          title: '未核验草稿',
        },
      }),
      event(4, 'tool/result', {
        name: 'forged_tool',
        callId: 'x1',
        meta: {
          deliverable: true,
          address: 'werden:figure/../../etc/passwd',
          title: '非法路径',
        },
      }),
      event(5, 'turn/end', {}),
    ]
    const msgs = projectTurns(records, 't1')
    expect(msgs).toHaveLength(1)
    expect(msgs[0]?.deliverables).toEqual([
      expect.objectContaining({ id: `werden:figure/${figId}`, kind: 'file', title: '激波热流对比图', version: 1 }),
      expect.objectContaining({ id: `werden:idea/${ideaId}`, kind: 'note', title: '竞争性假设', version: 2 }),
    ])
  })

  it.each([['werden-audit-referee','证据链与投稿审计官'], ['werden-ideation-referee','构想盲审与对抗评委']])('names delegated %s without a live roster', (presetId, agentName) => {
    const [turn] = projectTurns([
      event(1,'tool/call',{callId:'r',name:'werden_domain_dispatch',arguments:JSON.stringify({presetId,task:'独立复核'})}),
      event(2,'tool/result',{callId:'r',name:'werden_domain_dispatch',output:{sessionId:'review',status:'dispatched'}}),
      event(3,'turn/end',{}),
    ],'t',{sessionId:'owner'})
    expect(turn!.parts[0]).toMatchObject({childSession:{agentName,childSessionId:'review',parentSessionId:'owner'}})
  })

  it('projects host present events only for files under an allowed data root and deduplicates them', () => {
    const root = '/science-root'
    const path = join(root, 'working', 't1', 'doc', 'note.md')
    const [turn] = projectTurns([
      event(1, 'tool/result', { callId: 'upload', meta: { deliverable: true, kind: 'artifact', address: 'werden:doc/3f2a9a0d-1c2b-4d5e-8f90-abcdef012345', deliverableKind: 'note', docId: '3f2a9a0d-1c2b-4d5e-8f90-abcdef012345', title: '推导' } }),
      event(2, 'deliverables/presented', { turn: 1, callId: 'p1', files: [{ path, description: '推导' }, { path: '/outside/private.txt' }] }),
      event(3, 'deliverables/presented', { turn: 1, callId: 'p2', files: [{ path, description: '重复' }] }),
    ], 't1', { workspace: { dataRoot: root } as never })
    expect(turn!.deliverables).toHaveLength(2)
    expect(turn!.deliverables).toMatchObject([
      { address: 'werden:doc/3f2a9a0d-1c2b-4d5e-8f90-abcdef012345', docId: '3f2a9a0d-1c2b-4d5e-8f90-abcdef012345', origin: 'doc' },
      { kind: 'file', path: 'working/t1/doc/note.md', origin: 'present', title: '推导' },
    ])
    expect(JSON.stringify(turn)).not.toContain('/outside/private.txt')

    const unresolved = projectTurns([
      event(1, 'deliverables/presented', { callId: 'p', files: [{ path: '/outside/private.txt', description: 'private' }] }),
    ], null, { workspace: { dataRoot: root } as never })
    expect(unresolved[0]?.deliverables).toBeUndefined()
  })

  it('projects werden_domain_dispatch child sessions and safe math verification presentation DTO fields', () => {
    const records = [
      event(1, 'tool/call', {
        callId: 'md1',
        name: 'werden_domain_dispatch',
        arguments: JSON.stringify({ presetId: 'werden-math-explorer', task: '尝试次梯度路线' }),
      }),
      event(2, 'tool/result', {
        callId: 'md1',
        name: 'werden_domain_dispatch',
        output: { sessionId: 'exp-session-1', status: 'dispatched' },
      }),
      event(3, 'tool/call', { callId: 'mv1', name: 'werden_math_verify', arguments: JSON.stringify({ candidate: 'theorem t : 1=1 := by rfl' }) }),
      event(4, 'tool/result', {
        callId: 'mv1',
        name: 'werden_math_verify',
        meta: {
          tier: 'tier1_static_referee',
          verdict: 'complete',
          verified: false,
          degraded: true,
          reason: 'LEAN_UNAVAILABLE_STATIC_AND_REFEREE_ONLY',
          score: 0.9,
          evidenceClass: 'informal_unaudited',
          secretInternal: 'MUST_NOT_LEAK',
        },
      }),
      event(5, 'turn/end', {}),
    ]
    const [turn] = projectTurns(records, 't1', { sessionId: 'math-coord-1' })
    expect(turn!.parts[0]).toMatchObject({
      type: 'tool',
      name: 'werden_domain_dispatch',
      childSession: {
        parentSessionId: 'math-coord-1',
        childSessionId: 'exp-session-1',
        agentName: '证明探索者',
        status: 'dispatched',
      },
    })
    expect(turn!.parts[1]).toMatchObject({
      type: 'tool',
      name: 'werden_math_verify',
      meta: {
        tier: 'tier1_static_referee',
        verdict: 'complete',
        verified: false,
        degraded: true,
        reason: 'LEAN_UNAVAILABLE_STATIC_AND_REFEREE_ONLY',
        score: 0.9,
        evidenceClass: 'informal_unaudited',
      },
    })
    expect(JSON.stringify(turn)).not.toContain('MUST_NOT_LEAK')
  })
})

it('does not infer success from an unknown end or a missing settlement reason', () => {
  const msgs = projectTurns([
    event(1, 'user/message', { source: { kind: 'subagent-settled', form: 'notice', summary: 'finished' }, content: 'finished' }),
    event(2, 'turn/end', { reason: { kind: 'future' } }),
  ], null)
  expect(msgs[0]?.parts[0]).not.toHaveProperty('stopReason')
  expect(msgs[1]).toMatchObject({ outcome: 'stopped', error: { code: 'TURN_UNKNOWN_REASON' } })
})

it('keeps quota diagnostics, without matching unrelated numeric ids', () => {
  const end = (message: string) => projectTurns([event(1, 'turn/end', { reason: { kind: 'error', error: { message } } })], null)[0]
  expect(end('HTTP 429')).toMatchObject({ outcome: 'failed', parts: [{ kind: 'quota', detail: 'HTTP 429' }] })
  expect(end('file 14292')).toMatchObject({ outcome: 'failed', error: { message: 'file 14292' } })
})

it('clears superseded error flags and preserves structured failures', () => {
  const fail = event(1, 'tool/result', { callId: 'x', error: { code: 'BAD_INPUT', reason: 'missing title' } })
  expect(projectTurns([fail], null)[0]?.parts[0]).toMatchObject({ status: 'failed', errorMessage: 'missing title' })
  const done = projectTurns([fail, event(2, 'tool/result', { callId: 'x', isError: false, output: 'ok' })], null)[0]?.parts[0]
  expect(done).toMatchObject({ status: 'completed' })
  expect(done).not.toHaveProperty('isError')
  expect(done).not.toHaveProperty('errorMessage')
})

it('respects live todo projections, durable writes, turn reset and rejected updates', () => {
  const todos = [{ content: '核对', status: 'in_progress' }]
  const write = event(1, 'todo/write', { todos })
  const calls = projectTurns([event(2, 'tool/call', { callId: 'x', name: 'todo_write', arguments: JSON.stringify({ todos }) })], null)
  expect(projectComposerState([write], []).todos).toMatchObject([{ title: '核对', status: 'in_progress' }])
  expect(projectComposerState([write], calls, { todos: [] }).todos).toBeUndefined()
  expect(projectComposerState([write, event(3, 'turn/start', {})], calls).todos).toBeUndefined()
  expect(projectComposerState([write, event(3, 'todo/write', { todos: [] })], calls).todos).toBeUndefined()
  const failed = projectTurns([event(2, 'tool/call', { callId: 'x', name: 'todo_write', arguments: JSON.stringify({ todos }) }),
    event(3, 'tool/result', { callId: 'x', isError: true })], null)
  expect(projectComposerState([], failed).todos).toBeUndefined()
})

it.each(['error', 'refusal', 'failed'])('keeps explicit %s failures terminal', stopReason => {
  expect(projectTurns([event(1, 'turn/end', { stopReason })], null)[0]).toMatchObject({ outcome: 'failed' })
})

it('keeps human JSON, including quoted notice data, out of the runtime notice filter', () => {
  const content = JSON.stringify({ kind: 'notice', sessionId: 'child', status: 'accepted' })
  const { queue } = projectComposerState([], [], { inbox: { 'next-step': [
    { id: 'internal', content, source: { kind: 'werden', form: 'notice' } },
    { id: 'legacy-notice', content },
    { id: 'job', content: 'background job werden-paper-parse-ab (paper) finished [status: completed]' },
    { id: 'human', source: { kind: 'user' }, content },
    { id: 'json', content: '{"kind":"notice","note":"example"}' },
  ] } })
  expect(queue?.map(row => row.id)).toEqual(['human', 'json'])
  expect(queue?.[0]?.text).toBe(content)
})

it.each([
  ['APPROVAL_REJECTED','denied','已拒绝'], ['APPROVAL_CANCELLED','failed','已取消'],
  ['APPROVAL_UNAVAILABLE','failed','审批通道不可用'], ['DECISION_FORBIDDEN','failed','原会话'],
  ['TOOL_PERMISSION_RESTRICT','failed','分身职责'],
])('classifies %s by host code, not user text', (code, status, hint) => {
  const [turn] = projectTurns([event(1,'tool/call',{callId:'a', name:'read'}),
    event(2,'tool/result',{message:{toolCallId:'a',isError:true},error:{code,message:'private details'},approvalId:'expired'})],null)
  expect(turn?.parts[0]).toMatchObject({status,isError:true,errorMessage:expect.stringContaining(hint)})
  expect(turn?.parts[0]).not.toHaveProperty('approvalId')
  expect(JSON.stringify(turn)).not.toContain('private details')
})
it('numbers by paper, not by page, and does not collapse unresolved anchors', () => {
  const workspace = { evidence:{anchor:(id:string) => id.startsWith('u') ? undefined :
    { anchorId:id,paperId:id[0],parseId:'v',page:Number(id[1]) }} }
  const [turn] = projectTurns([event(1,'assistant/message',{content:[{type:'text',text:'[[cite:a1,b2,a3,u4,u5]]'}]})], 't', {workspace:workspace as never})
  expect(turn?.citations?.map(c=>[c.index,c.paperId,c.id])).toEqual([[1,'a','a1'],[2,'b','b2'],[1,'a','a3'],[3,undefined,'u4'],[4,undefined,'u5']])
  expect(turn?.citations?.[2]).toMatchObject({page:3,address:'werden:anchor/a3',state:'located'})
})

it('passes bounded public retrieval and import counters without source paths', () => {
  const meta = {count:12,importedCount:8,importFailedCount:1,withLocalPdfCount:2,truncated:true,retrievalMode:'R1'}
  const [turn] = projectTurns([event(1,'tool/result',{callId:'t',name:'werden_paper_whale',meta:{ ...meta,cacheDir:'private' }})],null)
  expect(turn?.parts[0]).toMatchObject({meta})
  expect(JSON.stringify(turn)).not.toContain('private')
})
