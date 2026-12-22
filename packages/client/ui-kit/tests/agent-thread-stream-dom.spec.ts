// @vitest-environment jsdom
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, it, vi } from 'vitest'
import { projectTurns } from '../../../core/bridge/src/turn-projector.ts'
import { AgentChatThread } from '../src/client/registry/blocks/agent-ui/agent-chat-thread.tsx'
import { SessionClient, threadFor } from '../src/client/session-client.ts'

const binding = { sessionId: 's1', presetId: 'werden-supervisor', title: '小准' }
const attempt = { sessionId: binding.sessionId, attemptId: 'a1', turn: 1, step: 1 }

async function mountThread() {
  const source = new EventTarget()
  const close = vi.fn()
  vi.stubGlobal('EventSource', class {
    addEventListener = source.addEventListener.bind(source)
    close = close
  })
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    if (url === '/werden/api/sessions') return Response.json(binding)
    if (url === '/werden/api/sessions/s1') return Response.json({ binding, messages: [], running: true, cursor: 0 })
    throw new Error(`Unexpected route ${url}`)
  }))
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} })
  vi.stubGlobal('matchMedia', () => ({
    matches: false,
    media: '',
    onchange: null,
    addEventListener() {},
    removeEventListener() {},
    addListener() {},
    removeListener() {},
    dispatchEvent: () => false,
  }))
  const container = document.createElement('div')
  document.body.append(container)
  const root = createRoot(container)
  const fail = vi.fn()
  const client = new SessionClient(session => {
    root.render(createElement(AgentChatThread, { messages: session ? threadFor(session) : [] }))
  }, fail)
  const dispose = async () => {
    client.dispose()
    await act(async () => root.unmount())
    container.remove()
    vi.unstubAllGlobals()
  }
  try {
    await act(async () => { await client.open(binding.presetId) })
  } catch (error) {
    await dispose()
    throw error
  }
  return { container, close, dispose, async emit(type: string, payload: unknown) {
    await act(async () => { source.dispatchEvent(new MessageEvent(type, { data: JSON.stringify(payload) })) })
    expect(fail.mock.calls).toEqual([])
  } }
}

it('merges Chinese text frames without blockIndex into one growing Markdown paragraph', async () => {
  const thread = await mountThread()
  try {
    for (const [i, text] of ['文', '献', '一', '致', '。'].entries()) {
      await thread.emit('delta', { ...attempt, index: i, cursor: i + 1, type: 'text', text })
      const bodies = thread.container.querySelectorAll('[data-slot="markdown-view-body"]')
      expect(bodies).toHaveLength(1)
      expect(bodies[0]!.querySelectorAll('p')).toHaveLength(1)
      expect(bodies[0]!.textContent).toBe('文献一致。'.slice(0, i + 1))
    }
  } finally {
    await thread.dispose()
  }
  expect(thread.close).toHaveBeenCalledOnce()
})

it('keeps reasoning in one disclosure when the answer starts', async () => {
  const thread = await mountThread()
  try {
    const delta = (index: number, type: 'reasoning' | 'text', text: string) =>
      thread.emit('delta', { ...attempt, index, cursor: index + 1, type, text })
    await delta(0, 'reasoning', '先核对')
    await delta(1, 'reasoning', '证据。')
    expect(thread.container.textContent).toContain('先核对证据。')
    await delta(2, 'text', '结论。')
    expect(thread.container.querySelector('[data-slot="markdown-view-body"]')?.textContent).toBe('结论。')
    const completed = [...thread.container.querySelectorAll('button')].filter(b => b.textContent?.includes('Think') && b.textContent?.includes('先核对证据。'))
    expect(completed).toHaveLength(1)
  } finally {
    await thread.dispose()
  }
  expect(thread.close).toHaveBeenCalledOnce()
})

it('keeps one tool card from argument preparation through committed call and result', async () => {
  const thread = await mountThread()
  const callId = 'read-1'
  const card = () => {
    const cards = thread.container.querySelectorAll('[data-slot="tool-call-card"]')
    expect(cards).toHaveLength(1)
    return cards[0]!
  }
  try {
    await thread.emit('delta', { ...attempt, index: 0, cursor: 1, type: 'tool', callId, name: 'read' })
    const preparing = card()
    expect(preparing.getAttribute('data-status')).toBe('running')
    expect(preparing.getAttribute('data-tool')).toBe('read')
    expect(preparing.textContent).toContain('正在生成参数')
    await thread.emit('delta', { ...attempt, index: 1, cursor: 2, type: 'tool', callId, input: { file_path: '报告.md' } })
    expect(card()).toBe(preparing)
    const trigger = () => preparing.querySelector('[data-slot="collapsible-trigger"]')
    expect(trigger()?.querySelector('.fx-thinking-comet')).not.toBeNull()
    expect(trigger()?.querySelector('.lucide-chevron-down')?.getAttribute('class')).toContain('opacity-0')
    await thread.emit('stream-end', { attemptId: attempt.attemptId })
    expect(card()).toBe(preparing)

    const assistant = { event: { seq: 8, type: 'assistant/message', data: { turn: 1, step: 1,
      message: { role: 'assistant', content: [{ type: 'tool-call', id: callId, name: 'read', arguments: '{"file_path":"报告.md"}' }] },
    } } }
    const result = { event: { seq: 9, type: 'tool/result', data: { turn: 1, step: 1,
      message: { role: 'tool', toolCallId: callId, content: [{ type: 'text', text: '内容已读取' }] },
    } } }
    await thread.emit('snapshot', { binding, running: true, cursor: 3, messages: projectTurns([assistant], null) })
    expect(card()).toBe(preparing)
    expect(preparing.getAttribute('data-status')).toBe('running')
    expect(preparing.textContent).not.toContain('正在生成参数')
    expect(preparing.textContent).toContain('报告.md')
    await thread.emit('snapshot', { binding, running: false, cursor: 4, messages: projectTurns([assistant, result], null) })
    expect(card()).toBe(preparing)
    expect(preparing.getAttribute('data-status')).toBe('completed')
    expect(trigger()?.querySelector('.fx-thinking-comet')).toBeNull()
    expect(trigger()?.querySelector('.lucide-chevron-down')).not.toBeNull()
  } finally {
    await thread.dispose()
  }
})
