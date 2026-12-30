// @vitest-environment jsdom
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

import { AgentChatThread, type AgentThreadMessage } from '../src/client/registry/blocks/agent-ui/agent-chat-thread.tsx'

const message: AgentThreadMessage = {
  id: 'a-1',
  role: 'assistant',
  outcome: 'worked',
  parts: [
    { type: 'context-injection', source: 'runtime-context', form: 'snapshot', summary: '快照（章节：5）', details: ['working-directory'] },
    { type: 'context-injection', source: 'skill-catalog', form: 'catalog', summary: '目录（条目：21）', details: [] },
    {
      type: 'tool-call',
      id: 'call-1',
      toolName: 'bash',
      status: 'error',
      title: 'Terminal Open',
      errorMessage: 'boom',
      input: { type: 'shell', name: '串层数值核对' },
    },
    { type: 'text', text: '偏差为 \\(-3.3929\\%\\)。' },
  ],
}

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal('ResizeObserver', class {
    static instances: Array<{ callback: ResizeObserverCallback; targets: Element[] }> = []
    readonly targets: Element[] = []
    constructor(readonly callback: ResizeObserverCallback) { (this.constructor as typeof ResizeObserver & { instances: unknown[] }).instances.push(this) }
    observe(target: Element) { this.targets.push(target) }
    disconnect() {}
    unobserve() {}
    trigger() { this.callback([], this as unknown as ResizeObserver) }
  })
  vi.stubGlobal('scrollTo', () => {})
  Object.defineProperty(HTMLElement.prototype, 'scrollTo', { configurable: true, value: () => {} })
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
})

afterEach(() => {
  document.body.innerHTML = ''
  vi.unstubAllGlobals()
})

function processGroup(html: string): string {
  const start = html.indexOf('data-slot="fx-agent-task-list"')
  expect(start).toBeGreaterThan(-1)
  return html.slice(start)
}

it('folds quiet context injections into the adjacent process group and renders their LaTeX answer', () => {
  const html = renderToStaticMarkup(createElement(AgentChatThread, { messages: [message] }))
  const groupAt = html.indexOf('data-slot="fx-agent-task-list"')
  const ctxAt = html.indexOf('data-slot="context-injection"')
  const answerAt = html.indexOf('data-slot="math-tex"')
  expect(groupAt).toBeGreaterThan(-1)
  expect(ctxAt).toBeGreaterThan(groupAt)
  expect(answerAt).toBeGreaterThan(ctxAt)
  const group = html.slice(groupAt, answerAt)
  expect(group).toContain('data-slot="context-injection"')
  expect(group).toContain('lucide-at-sign')
  expect(group).toContain('runtime-context')
  expect(group).toContain('skill-catalog')
  expect(group).toContain('data-slot="process-auto-collapse"')
  expect(group).toContain('aria-pressed="false"')
  expect(group).toContain('aria-expanded="true"')
  expect(group).toContain('运行命令')
  // Both injections stay inside the group, before the bash row, in their original order.
  expect(group.match(/data-slot="context-injection"/g)).toHaveLength(2)
  expect(group.indexOf('runtime-context')).toBeLessThan(group.indexOf('data-tool="bash"'))
  expect(group.indexOf('skill-catalog')).toBeLessThan(group.indexOf('data-tool="bash"'))
  expect(group.indexOf('runtime-context')).toBeLessThan(group.indexOf('skill-catalog'))
  expect(html).toContain('aria-label="行内公式 -3.3929\\%"')
})

it('lets the reader turn auto-collapse off and open the grouped context', async () => {
  const container = document.createElement('div')
  document.body.append(container)
  const root = createRoot(container)
  await act(async () => {
    root.render(createElement(AgentChatThread, { messages: [message] }))
  })
  const toggle = () => container.querySelector<HTMLButtonElement>('[data-slot="process-auto-collapse"]')
  const header = () => container.querySelector<HTMLButtonElement>('[data-slot="fx-agent-task-list"] button[aria-expanded]')
  expect(toggle()?.getAttribute('aria-pressed')).toBe('false')
  expect(header()?.getAttribute('aria-expanded')).toBe('true')
  const injected = () => container.querySelector('[data-slot="context-injection"]')
  expect(injected()).not.toBeNull()
  expect(injected()?.closest('[data-slot="fx-agent-task-list"]')).not.toBeNull()
  const order = () => {
    const group = processGroup(container.innerHTML)
    return [group.indexOf('runtime-context'), group.indexOf('skill-catalog'), group.indexOf('data-tool="bash"')]
  }
  expect(order()[0]).toBeLessThan(order()[1])
  expect(order()[1]).toBeLessThan(order()[2])

  await act(async () => { toggle()?.click() })
  expect(toggle()?.getAttribute('aria-pressed')).toBe('true')
  expect(header()?.getAttribute('aria-expanded')).toBe('false')
  // Collapsing hides the whole group, so the injections stay in the group in the same order.
  expect(injected()?.closest('[data-slot="fx-agent-task-list"]')).not.toBeNull()
  expect(order()[0]).toBeLessThan(order()[1])
  expect(order()[1]).toBeLessThan(order()[2])
  expect(container.innerHTML.match(/data-slot="context-injection"/g)).toHaveLength(2)

  await act(async () => { header()?.click() })
  expect(header()?.getAttribute('aria-expanded')).toBe('true')
  expect(injected()?.closest('[data-slot="fx-agent-task-list"]')).not.toBeNull()
  expect(order()[0]).toBeLessThan(order()[1])
  expect(order()[1]).toBeLessThan(order()[2])

  await act(async () => { toggle()?.click() })
  expect(toggle()?.getAttribute('aria-pressed')).toBe('false')
  expect(header()?.getAttribute('aria-expanded')).toBe('true')
  expect(container.innerHTML.match(/data-slot="context-injection"/g)).toHaveLength(2)
  await act(async () => { root.unmount() })
})

function threadContext(summary: string, source = 'runtime-context', form = 'snapshot') {
  return { type: 'context-injection' as const, source, form, summary, details: [summary] }
}

function threadTool(id: string, toolName: string, title: string) {
  return { type: 'tool-call' as const, id, toolName, title, status: 'completed' as const }
}

it('keeps context injections before, between and after tool rows in original order inside one process group', () => {
  const ordered: AgentThreadMessage = {
    id: 'a-ordered',
    role: 'assistant',
    outcome: 'worked',
    parts: [
      threadContext('前注入'),
      threadTool('t-1', 'bash', '第一步'),
      threadContext('中注入', 'skill-catalog', 'catalog'),
      threadTool('t-2', 'grep', '搜索配置'),
      threadContext('后注入'),
    ],
  }
  const html = renderToStaticMarkup(createElement(AgentChatThread, { messages: [ordered] }))
  expect(html.match(/data-slot="fx-agent-task-list"/g)).toHaveLength(1)
  const group = processGroup(html)
  const marks = [
    group.indexOf('前注入'),
    group.indexOf('data-tool="bash"'),
    group.indexOf('中注入'),
    group.indexOf('data-tool="grep"'),
    group.indexOf('后注入'),
  ]
  expect(marks.every(index => index >= 0)).toBe(true)
  expect(marks).toEqual([...marks].sort((left, right) => left - right))
  expect(group.match(/data-slot="context-injection"/g)).toHaveLength(3)
  expect(group.match(/data-slot="tool-call-card"/g)).toHaveLength(2)
  // The group title still comes from real process parts only — injections add no tool category.
  expect(html).toContain('运行命令、搜索')
  expect(html).not.toContain('调用工具')
})

it('merges context injections into a reasoning-only group without changing its title', () => {
  const thinking: AgentThreadMessage = {
    id: 'a-thinking',
    role: 'assistant',
    outcome: 'worked',
    parts: [
      threadContext('思考前注入'),
      { type: 'reasoning', id: 'r-1', text: '先核对单摆周期公式', status: 'done' },
    ],
  }
  const html = renderToStaticMarkup(createElement(AgentChatThread, { messages: [thinking] }))
  expect(html.match(/data-slot="fx-agent-task-list"/g)).toHaveLength(1)
  const group = processGroup(html)
  expect(group).toContain('data-slot="context-injection"')
  expect(group).toContain('思考前注入')
  expect(group).toContain('Think</span>')
  expect(group.indexOf('data-slot="context-injection"')).toBeLessThan(group.indexOf('Think</span>'))
  expect(group.indexOf('Think</span>')).toBeLessThan(group.indexOf('先核对单摆周期公式'))
  expect(html).not.toContain('调用工具')
})

it('keeps context injections standalone when a text-only turn has no process group to join', () => {
  const textOnly: AgentThreadMessage = {
    id: 'a-text',
    role: 'assistant',
    outcome: 'worked',
    parts: [
      { type: 'text', text: '先复述结论。' },
      threadContext('纯文本注入一'),
      threadContext('纯文本注入二', 'skill-catalog', 'catalog'),
      { type: 'text', text: '本轮没有调用工具。' },
    ],
  }
  const html = renderToStaticMarkup(createElement(AgentChatThread, { messages: [textOnly] }))
  expect(html).not.toContain('fx-agent-task-list')
  expect(html.match(/data-slot="context-injection"/g)).toHaveLength(2)
  const marks = [
    html.indexOf('先复述结论。'),
    html.indexOf('纯文本注入一'),
    html.indexOf('纯文本注入二'),
    html.indexOf('本轮没有调用工具。'),
  ]
  expect(marks.every(index => index >= 0)).toBe(true)
  expect(marks).toEqual([...marks].sort((left, right) => left - right))
})

it('leaves sourced-only user messages with context injections as standalone rows', () => {
  const sourced: AgentThreadMessage = {
    id: 'u-sourced',
    role: 'user',
    parts: [threadContext('会话上下文注入'), threadContext('目录注入', 'skill-catalog', 'catalog')],
  }
  const html = renderToStaticMarkup(createElement(AgentChatThread, { messages: [sourced] }))
  expect(html).not.toContain('fx-agent-task-list')
  expect(html.match(/data-slot="context-injection"/g)).toHaveLength(2)
})

it('follows pinned growth, pauses after user scroll-up, and resumes at bottom', async () => {
  const container = document.createElement('div')
  document.body.append(container)
  const root = createRoot(container)
  await act(async () => { root.render(createElement(AgentChatThread, { messages: [message] })) })
  const viewport = container.querySelector<HTMLElement>('[data-slot="message-scroller-viewport"]')!
  const content = container.querySelector<HTMLElement>('[data-slot="message-scroller-content"]')!
  let scrollHeight = 1200
  let scrollTop = 800
  let writes = 0
  Object.defineProperties(viewport, {
    clientHeight: { configurable: true, value: 400 },
    scrollHeight: { configurable: true, get: () => scrollHeight },
    scrollTop: { configurable: true, get: () => scrollTop, set: value => { scrollTop = Number(value); writes += 1 } },
  })
  const observer = (ResizeObserver as typeof ResizeObserver & { instances: Array<{ targets: Element[]; trigger: () => void }> }).instances.find(item => item.targets.includes(content))!
  expect(observer).toBeTruthy()
  await act(async () => { viewport.dispatchEvent(new Event('scroll')) })
  scrollHeight = 2600
  scrollTop = 2200
  await act(async () => { observer.trigger() })
  expect(scrollTop).toBe(2600)
  writes = 0
  scrollTop = 600
  await act(async () => { viewport.dispatchEvent(new Event('scroll')) })
  scrollHeight = 5000
  await act(async () => { observer.trigger() })
  expect(scrollTop).toBe(600)
  expect(writes).toBe(0)
  scrollTop = scrollHeight - viewport.clientHeight
  await act(async () => { viewport.dispatchEvent(new Event('scroll')) })
  scrollHeight = 6200
  await act(async () => { observer.trigger() })
  expect(scrollTop).toBe(6200)
  await act(async () => { root.unmount() })
})

it('shows the whale tail before the running label', () => {
  const html = renderToStaticMarkup(
    createElement(AgentChatThread, { messages: [], pendingLabel: '正在分析请求' })
  )
  expect(html).toContain('data-slot="thread-running"')
  expect(html).toContain('M1.2 9.2c2.2-2.6')
  expect(html).toContain('正在分析请求')
})
