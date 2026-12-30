import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import {
  formatCompactTokens,
  formatDuration,
  mapSessionToComposerProps,
  mapSessionToThreadProps,
} from '../src/client/dsh-dialogue-mapper.ts'
import { AgentChatThread } from '../src/client/registry/blocks/agent-ui/agent-chat-thread.tsx'
import { electComposerTakeover } from '../src/client/registry/blocks/agent-ui/composer-panel.tsx'
import type { LiveSession } from '../src/client/session-client.ts'

function makeSession(overrides: Partial<LiveSession> = {}): LiveSession {
  return {
    binding: { sessionId: 's-main', presetId: 'werden-supervisor', title: '小准 · 课题总控' },
    running: false,
    messages: [],
    ...overrides,
  }
}

describe('dsh-dialogue-mapper', () => {
  it.each([
    ['[[cite:a]]', '[[cite:a]]', '[核验中]'],
    ['[[cite:werden:anchor/a]]', '[[cite:a]]', '[核验中]'],
    ['[[cite:a,b]]', '[[cite:a,b]]', '[核验中][核验中]'],
  ])('normalizes %s and only masks missing anchors during streaming', (text, canonical, pending) => {
    const render = (streaming: boolean, known: boolean) => mapSessionToThreadProps(makeSession({ messages: [{
      role: 'assistant', id: 'reply', streaming, parts: [{ type: 'text', text }],
      ...(known ? { citations: [
        { id: 'werden:anchor/a', index: 1, paperTitle: 'Paper A', state: 'located' as const },
        { id: 'b', index: 2, paperTitle: 'Paper B', state: 'unverified' as const },
      ] } : {}),
    }] })).messages[0]!
    expect(render(true, false).parts[0]).toMatchObject({ text: pending })
    expect(render(false, false).parts[0]).toMatchObject({ text: canonical })
    for (const streaming of [true, false]) {
      const message = render(streaming, true)
      expect(message.parts[0]).toMatchObject({ text: canonical })
      expect(message.citations).toMatchObject({ a: { id: 'a', state: 'located' }, b: { id: 'b', state: 'unverified' } })
    }
  })
  it('keeps a process document address distinct from a formal object card', () => {
    const address = 'werden:doc/7541a901-6f44-4000-8131-57ac972d7ec7'
    const docId = address.slice('werden:doc/'.length)
    const { messages } = mapSessionToThreadProps(makeSession({ messages: [{
      id: 'receipt', role: 'assistant', parts: [],
      deliverables: [{ id: 'note', title: '可复查的草稿', kind: 'note', origin: 'doc', docId, address }],
    }] }))
    expect(messages[0]?.parts).toContainEqual(expect.objectContaining({
      type: 'deliverables', items: [expect.objectContaining({ origin: 'doc', docId, address })],
    }))
  })

  it('formats durations and compact token labels accurately', () => {
    expect(formatDuration(450)).toBe('450ms')
    expect(formatDuration(3200)).toBe('3.2s')
    expect(formatDuration(80_000)).toBe('1m 20s')
    expect(formatDuration(120_000)).toBe('2m')
    expect(formatCompactTokens(820)).toBe('820')
    expect(formatCompactTokens(42_000)).toBe('42K')
    expect(formatCompactTokens(1_250_000)).toBe('1.3M')
    expect(formatCompactTokens(1_000_000)).toBe('1M')
  })

  it('orders user attachment before text, excludes sourced/waking rows from TurnRail, and maps all 9 part families', () => {
    const session = makeSession({
      messages: [
        {
          id: 'u-1',
          role: 'user',
          mode: 'steer',
          parts: [
            { type: 'text', text: '先读一下连接池配置' },
            { type: 'attachment', id: 'f1', kind: 'file', name: 'pool.ts', bytes: 120 },
          ],
        },
        {
          id: 'w-1',
          role: 'assistant',
          parts: [
            {
              type: 'context-injection',
              kind: 'subagent-settled',
              source: 'subagent-settled',
              form: 'relay',
              waking: true,
              stopReason: 'mystery-reason',
              time: '11:33',
              summary: '子会话返回',
              details: ['详细摘要'],
            },
          ],
        },
        {
          id: 'w-retry',
          role: 'assistant',
          parts: [
            {
              type: 'context-injection',
              kind: 'retry',
              source: 'retry',
              form: 'notice',
              waking: true,
              compact: true,
              summary: '收到执行请求',
              details: [],
            },
          ],
        },
        {
          id: 'a-1',
          role: 'assistant',
          outcome: 'worked',
          stats: { durationMs: 80_000, tokensIn: 1200, tokensOut: 300 },
          parts: [
            { type: 'notice', id: 'n-1', kind: 'compaction', title: '已压缩上下文', summary: '已折叠 6 轮' },
            { type: 'reasoning', text: '先查配置再搜索文献', status: 'done', durationMs: 900 },
            { type: 'tool', callId: 't-read', name: 'read_file', status: 'completed', filePath: 'src/pool.ts', startLine: 1, readEndLine: 5, readExcerpt: 'const max = 20' },
            { type: 'tool', callId: 't-child', parentCallId: 't-read', name: 'grep_search', status: 'completed', searchQuery: 'max', searchHits: [{ path: 'src/pool.ts', line: 1, snippet: 'const max = 20' }] },
            { type: 'tool', callId: 't-orphan', parentCallId: 'missing-parent', name: 'bash', status: 'completed', command: 'echo ok', terminalOutput: 'ok', exitCode: 0 },
            {
              type: 'tool',
              callId: 't-lit',
              name: 'werden_literature_search',
              status: 'completed',
              meta: {
                query: 'acoustic',
                totalHits: 2,
                hits: [
                  { paperId: 'p-1', title: 'Library Paper', year: 2025, hasPdf: true },
                  { sourceId: 'ext-1', title: 'External Candidate', venue: 'arXiv' },
                ],
              },
            },
            {
              type: 'tool',
              callId: 't-sub',
              name: 'subagent',
              status: 'completed',
              childSession: { parentSessionId: 's-main', childSessionId: 's-child', agentName: '文献分身', nodeTitle: '调研' },
            },
            { type: 'text', text: '排查完成。' },
            { type: 'artifact', path: 'topics/t1/notes.md', topicId: 't1', version: 1 },
          ],
          deliverables: [{ id: 'del-1', kind: 'survey', title: '综述报告', summary: '修订说明：基于公开摘要' }],
        },
        {
          id: 'a-fail',
          role: 'assistant',
          outcome: 'failed',
          stats: { durationMs: 5_000 },
          error: { code: 'TURN_ERROR', message: '模型超时' },
          parts: [{ type: 'text', text: '失败前的片段' }],
        },
      ],
    })

    const { messages, pendingLabel } = mapSessionToThreadProps(session)
    expect(pendingLabel).toBeNull()
    expect(messages[0]!.parts.map(p => p.type)).toEqual(['attachment', 'text'])
    expect(messages[0]!.mode).toBe('steer')

    // Nested child tool attached to t-read; orphan tool preserved at top level; no synthetic task-list
    const a1 = messages[3]!
    expect(a1.outcome).toBe('worked')
    expect(a1.durationLabel).toBe('1m 20s')
    expect(a1.parts.some(p => p.type === 'task-list')).toBe(false)
    const readCall = a1.parts.find(p => p.type === 'tool-call' && p.id === 't-read')
    expect(readCall).toMatchObject({ type: 'tool-call', presentation: 'read', children: [{ id: 't-child', presentation: 'search' }] })
    expect(a1.parts.some(p => p.type === 'tool-call' && p.id === 't-orphan')).toBe(true)
    const litCall = a1.parts.find(p => p.type === 'tool-call' && p.id === 't-lit')
    expect(litCall).toMatchObject({
      type: 'tool-call',
      presentation: 'literature',
      literatureHits: [
        { paperId: 'p-1', title: 'Library Paper', detail: '2025 · PDF' },
        { sourceId: 'ext-1', title: 'External Candidate', detail: 'arXiv' },
      ],
    })
    if (litCall?.type === 'tool-call') {
      expect(litCall.literatureHits?.[1]).not.toHaveProperty('paperId')
    }

    // Failed turn omits durationLabel
    expect(messages[4]!.outcome).toBe('failed')
    expect(messages[4]!.durationLabel).toBeUndefined()

    // SSR render check (standard detail):
    // - Waking TurnTrigger & compact retry render full-width outside TurnFrame (never folded under Worked)
    // - Unknown stopReason never claims success
    // - Historical assistant turn a-1 collapses to "Worked · 1m 20s"; failed turn a-fail stays expanded
    // - TurnRail marks only human user messages (1 tick), never TurnTrigger / retry notices
    const standardHtml = renderToStaticMarkup(
      createElement(AgentChatThread, {
        messages,
        detail: 'standard',
        onOpenDeliverable: () => {},
        onOpenSubagentSession: () => {},
      }),
    )
    expect(standardHtml).toContain('子智能体异常结束')
    expect(standardHtml).not.toContain('子智能体已完成任务')
    expect(standardHtml).toContain('data-slot="turn-trigger"')
    expect(standardHtml).toContain('data-compact=""')
    expect(standardHtml).toContain('Worked · 1m 20s')
    expect(standardHtml).toContain('[TURN_ERROR]')
    const railMatch = /<nav data-slot="turn-rail"[^>]*>([\s\S]*?)<\/nav>/.exec(standardHtml)
    // TurnRail hides itself when a thread has fewer than 2 real turns (sourced/waking rows are excluded).
    expect(railMatch).toBeNull()

    // With verbose detail, historical turn a-1 expands to reveal subagent session entry & minimalist deliverable "打开"
    const verboseHtml = renderToStaticMarkup(
      createElement(AgentChatThread, {
        messages,
        detail: 'verbose',
        onOpenDeliverable: () => {},
        onOpenSubagentSession: () => {},
      }),
    )
    expect(verboseHtml).toContain('进入子会话')
    expect(verboseHtml).toContain('data-slot="turn-deliverable-card"')
  })

  it('maps Survey writing/confirm tools to edit/question cards instead of Paper search', async () => {
    const { resolvePresentationOverride } = await import('../src/client/dsh-dialogue-mapper.ts')
    expect(resolvePresentationOverride('werden_survey_card_upsert')).toBe('edit')
    expect(resolvePresentationOverride('werden_survey_report_write')).toBe('edit')
    expect(resolvePresentationOverride('werden_survey_confirm_gap')).toBe('question')
    expect(resolvePresentationOverride('werden_paper_search_external')).toBe('literature')
    const session = makeSession({
      messages: [
        {
          id: 'a-survey-tools',
          role: 'assistant',
          parts: [
            { type: 'tool', callId: 't1', name: 'werden_survey_card_upsert', status: 'running' },
            { type: 'tool', callId: 't2', name: 'werden_survey_report_write', status: 'failed' },
          ],
        },
      ],
    })
    const { messages } = mapSessionToThreadProps(session)
    const parts = messages[0]?.parts ?? []
    const t1 = parts.find(p => p.type === 'tool-call' && p.id === 't1')
    const t2 = parts.find(p => p.type === 'tool-call' && p.id === 't2')
    expect(t1 && t1.type === 'tool-call' ? t1.title : '').toBe('更新调研工作稿')
    expect(t2 && t2.type === 'tool-call' ? t2.title : '').toBe('撰写并发布综述报告')
  })

  it('guards against cyclic parentCallId graphs without throwing', () => {
    const session = makeSession({
      messages: [
        {
          id: 'a-cyc',
          role: 'assistant',
          parts: [
            { type: 'tool', callId: 'c1', parentCallId: 'c2', name: 'bash', status: 'completed' },
            { type: 'tool', callId: 'c2', parentCallId: 'c1', name: 'bash', status: 'completed' },
          ],
        },
      ],
    })
    const { messages } = mapSessionToThreadProps(session)
    expect(messages[0]!.parts).toHaveLength(2)
  })

  it('shows pendingLabel only while running before first visible streaming chunk and skips empty streaming shells', () => {
    const waiting = makeSession({
      running: true,
      messages: [
        { id: 'u1', role: 'user', parts: [{ type: 'text', text: 'hi' }] },
        { id: 'a-empty', role: 'assistant', streaming: true, parts: [{ type: 'text', text: '   ' }] },
      ],
    })
    const res1 = mapSessionToThreadProps(waiting)
    expect(res1.messages).toHaveLength(1)
    expect(res1.pendingLabel).toBe('小准 · 课题总控 · 正在等待回复')
    const tool = { type: 'tool' as const, callId: 'c', name: 'read' }
    const withTool = makeSession({ running: true, messages: [{id:'a',role:'assistant',parts:[{ ...tool, status:'running' }]}] })
    expect(mapSessionToThreadProps(withTool).pendingLabel).toBeNull()
    withTool.messages[0]!.parts = [{ ...tool, status:'completed' }]
    expect(mapSessionToThreadProps(withTool, [], '文献分身').pendingLabel).toBe('文献分身 · 正在整理工具结果')
    expect(mapSessionToThreadProps(withTool, [{ type:'plan', title:'请确认', onApprove:vi.fn() }]).pendingLabel).toBeNull()

    const streaming = makeSession({
      running: true,
      messages: [
        { id: 'u1', role: 'user', parts: [{ type: 'text', text: 'hi' }] },
        { id: 'a1', role: 'assistant', streaming: true, parts: [{ type: 'text', text: '首字' }] },
      ],
    })
    const res2 = mapSessionToThreadProps(streaming)
    expect(res2.messages).toHaveLength(2)
    expect(res2.pendingLabel).toBeNull()
  })

  it('preserves H59 segments including zero without inventing a percentage or window', () => {
    const map = (contextUsage: LiveSession['contextUsage']) => mapSessionToComposerProps(
      makeSession(contextUsage ? { contextUsage } : {}), { inConversation: true, attachments: [] },
    )
    const mapped = map({ totalTokens: 3000, systemTokens: 2000, toolsTokens: 0, messageTokens: 1000 })
    expect(mapped.contextPercent).toBeUndefined()
    expect(mapped.contextTokensLabel).toBe('3K')
    expect(mapped.contextBreakdown).toEqual({ systemTokens: '2K', toolsTokens: '0', messageTokens: '1K' })
    expect(map(undefined).contextBreakdown).toBeUndefined()
  })

  it('maps ComposerPanel conversation mode, todos, queue, contextBreakdown, and takeover precedence (plan > question > approval)', () => {
    const onApprove = vi.fn()
    const session = makeSession({
      running: true,
      todos: [
        { id: 't1', title: '检索', status: 'completed' },
        { id: 't2', title: '核验', status: 'in_progress' },
      ],
      queue: [
        { id: 'q1', text: '补做消融', target: 'next-turn' },
        { id: 'q2', text: '马上切图', target: 'next-step' },
      ],
      contextUsage: {
        percent: 42,
        totalTokens: 42_000,
        windowTokens: 100_000,
        uncachedInput: 10_000,
        output: 2_000,
        cacheRead: 29_000,
        cacheWrite: 1_000,
      },
      pendingTakeovers: [
        { type: 'approval', channel: 'werden-run', runId: 'run1', id: 'ap1', title: 'Run bash', summary: 'Execute tests' },
        { type: 'question', channel: 'dsh-remote', id: 'qs1', questions: [{ prompt: '选哪个指标？', options: [{ label: 'F1' }] }] },
        { type: 'plan', channel: 'dsh-remote', id: 'pl1', title: '实验计划 v1', description: '三步验证' },
      ],
    })

    const mapped = mapSessionToComposerProps(session, {
      inConversation: true,
      attachments: [{ id: 'up-1', name: 'data.csv', kind: 'spreadsheet', progress: 40 }],
      onRunDecision: vi.fn(),
      clientTakeovers: [{ type: 'plan', title: '实时计划', onApprove }],
    })

    expect(mapped.conversation).toBe(true)
    expect(mapped.status).toBe('streaming')
    expect(mapped.todos).toEqual([
      { id: 't1', title: '检索', status: 'completed' },
      { id: 't2', title: '核验', status: 'in_progress' },
    ])
    expect(mapped.queue).toEqual([
      { id: 'q1', text: '补做消融', status: 'queued' },
      { id: 'q2', text: '马上切图', status: 'sending' },
    ])
    expect(mapped.contextPercent).toBe(42)
    expect(mapped.contextTokensLabel).toBe('42K / 100K')
    expect(mapped.contextBreakdown).toEqual({
      uncachedInput: '10K',
      output: '2K',
      cacheRead: '29K',
      cacheWrite: '1K',
    })
    expect(mapped.attachments[0]?.progress).toBe(40)

    expect(mapped.takeover).toHaveLength(2)
    expect(mapped.takeover?.[0]).toMatchObject({ type: 'approval', allowSession: false })
    // Elect highest precedence: plan (2) > question (1) > approval (0)
    const winner = electComposerTakeover(mapped.takeover)
    expect(winner?.type).toBe('plan')
    if (winner?.type === 'plan') winner.onApprove?.()
    expect(onApprove).toHaveBeenCalledOnce()

    const welcomed = mapSessionToComposerProps(session, {
      inConversation: true,
      welcome: true,
      attachments: [],
      onRunDecision: vi.fn(),
      clientTakeovers: [{ type: 'plan', title: '实时计划', onApprove: vi.fn() }],
    })
    expect(welcomed.conversation).toBe(false)
    expect(welcomed.takeover).toHaveLength(2)

    // Tie precedence keeps later item
    const tie = electComposerTakeover([
      { type: 'approval', title: 'first', summary: 'a' },
      { type: 'approval', title: 'second', summary: 'b' },
    ])
    expect(tie?.type === 'approval' ? tie.title : null).toBe('second')
  })
})

it('keeps terminal errors on notice-only turns and folds internal diagnostics', () => {
  const message = 'TypeError: internal implementation detail'
  const { messages } = mapSessionToThreadProps(makeSession({ messages: [
    { id: 'f', role: 'assistant', outcome: 'failed', error: { code: 'E', message },
      parts: [{ type: 'notice', kind: 'retry', id: 'n', title: '重试', summary: '已重试', detail: 'timeout' }] },
    { id: 's', role: 'assistant', outcome: 'stopped', error: { message: '已取消' }, parts: [] },
  ] }))
  expect(messages[0]).toMatchObject({ role: 'assistant', outcome: 'failed', error: { code: 'E' },
    parts: [{ details: ['timeout'] }, { details: [message] }] })
  expect(messages[0]?.error?.message).not.toContain('TypeError')
  expect(messages[1]).toMatchObject({ outcome: 'stopped', parts: [{ kind: 'stopped', summary: '已取消' }] })
  expect(messages[1]?.error).toBeUndefined()
})

it('does not announce a progress relay as an abnormal or successful settlement', () => {
  const { messages } = mapSessionToThreadProps(makeSession({ messages: [{ id: 'p', role: 'assistant', parts: [
    { type: 'context-injection', source: 'subagent-settled', kind: 'subagent-settled', waking: true,
      form: 'relay', stopReason: 'progress', summary: '核对中', details: ['核对中'] },
  ] }] }))
  expect(messages[0]?.parts[0]).not.toHaveProperty('stopReason')
  expect(renderToStaticMarkup(createElement(AgentChatThread, { messages }))).toContain('子任务状态更新')
})

it('keeps authored JSON and masks unresolved streaming anchors until the dictionary arrives', () => {
  const text = JSON.stringify({ kind: 'notice', sessionId: 'child', status: 'accepted' })
  const session = makeSession({ queue: [
    { id: 'system', text }, { id: 'human', text, source: 'user' },
    { id: 'job', text: 'background job werden-paper-parse-ff (paper) finished [status: completed]' },
    { id: 'example', text: '{"hello":"world"}' },
  ] })
  expect(mapSessionToComposerProps(session, { inConversation: true, attachments: [] }).queue?.map(row => row.id)).toEqual(['human', 'example'])
  const id = '812ebcf0-35b1-4c91-8cb0-0591c50dc109'
  const citation = '[[cite:' + id + ']]'
  const render = (value: string, known = false) => mapSessionToThreadProps(makeSession({ messages: [{
    role: 'assistant', streaming: true, id: 'reply', parts: [{ type: 'text', text: value }],
    ...(known ? { citations: [{ id, index: 1, paperTitle: '论文', state: 'verified' as const }] } : {}),
  }] })).messages[0]?.parts[0]
  expect(render(citation)).toMatchObject({ text: '[核验中]' })
  expect(render(citation.slice(0, -2))).toMatchObject({ text: '[核验中]' })
  expect(render(citation, true)).toMatchObject({ text: citation })
})

it('keeps quiet snapshots compact and reports actual literature outcomes without hiding a wake', () => {
  const context = {type:'context-injection' as const,kind:'runtime-context',source:'runtime-context',form:'snapshot',summary:'快照',details:[]}
  const result = mapSessionToThreadProps(makeSession({messages:[{id:'a',role:'assistant',parts:[
    context, {type:'tool',status:'completed',name:'werden_material_search',callId:'1',meta:{retrievalMode:'R1',degraded:true,reason:'图文模型不可用'}},
    context, {type:'tool',status:'completed',name:'werden_paper_whale',callId:'2',meta:{count:23,importedCount:18,importFailedCount:2,truncated:true}},
    {...context,waking:true,summary:'会话被唤醒'},
  ]}]}))
  expect(result.messages[0]?.parts).toMatchObject([
    {summary:'已同步上下文 2 次'}, {literatureNote:expect.stringMatching(/文本语义.*图文模型不可用/)},
    {literatureNote:expect.stringMatching(/实际获取 23 篇.*已截断.*入库 18 篇.*入库失败 2 项/)}, {waking:true,summary:'会话被唤醒'},
  ])
})

it('folds three quiet context syncs into one counted row inside the adjacent tool group', () => {
  const quiet = { kind: 'runtime-context' as const, form: 'snapshot', details: [] as string[] }
  const synced = mapSessionToThreadProps(makeSession({ messages: [{
    id: 'a-sync', role: 'assistant', outcome: 'worked', parts: [
      { type: 'text', text: '先同步上下文，再检索。' },
      { type: 'context-injection', ...quiet, source: 'runtime-context', summary: '快照（章节：1）' },
      { type: 'tool', callId: 'c-1', name: 'grep_search', status: 'completed', searchQuery: 'pendulum' },
      { type: 'context-injection', ...quiet, source: 'runtime-context', summary: '快照（章节：2）' },
      { type: 'tool', callId: 'c-2', name: 'web_search', status: 'completed', webQuery: 'pendulum period' },
      { type: 'context-injection', kind: 'skill-catalog', source: 'skill-catalog', form: 'catalog', summary: '目录（条目：21）', details: [] },
      { type: 'text', text: '检索完成。' },
    ],
  }] }))
  const message = synced.messages[0]!
  expect(message.parts.map(part => part.type)).toEqual(['text', 'context-injection', 'tool-call', 'tool-call', 'text'])
  expect(message.parts[1]).toMatchObject({
    type: 'context-injection',
    source: '会话上下文',
    form: 'snapshot',
    summary: '已同步上下文 3 次',
    details: ['快照（章节：1）', '快照（章节：2）', '目录（条目：21）'],
  })
  const html = renderToStaticMarkup(createElement(AgentChatThread, { messages: synced.messages }))
  const groupAt = html.indexOf('data-slot="fx-agent-task-list"')
  const ctxAt = html.indexOf('data-slot="context-injection"')
  const answerAt = html.indexOf('检索完成。')
  expect(groupAt).toBeGreaterThan(-1)
  expect(ctxAt).toBeGreaterThan(groupAt)
  expect(answerAt).toBeGreaterThan(ctxAt)
  const group = html.slice(groupAt, answerAt)
  expect(group).toContain('已同步上下文 3 次')
  expect(group.match(/data-slot="context-injection"/g)).toHaveLength(1)
  expect(group.indexOf('已同步上下文 3 次')).toBeLessThan(group.indexOf('data-tool="grep_search"'))
  expect(group.indexOf('data-tool="grep_search"')).toBeLessThan(group.indexOf('data-tool="web_search"'))
})
