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

it('puts quiet context injections before the process group and renders their LaTeX answer', () => {
  const html = renderToStaticMarkup(createElement(AgentChatThread, { messages: [message] }))
  const ctxAt = html.indexOf('data-slot="context-injection"')
  const groupAt = html.indexOf('data-slot="fx-agent-task-list"')
  const answerAt = html.indexOf('data-slot="math-tex"')
  expect(ctxAt).toBeGreaterThan(-1)
  expect(groupAt).toBeGreaterThan(ctxAt)
  expect(answerAt).toBeGreaterThan(groupAt)
  const beforeAnswer = html.slice(ctxAt, answerAt)
  expect(beforeAnswer).toContain('data-slot="context-injection"')
  expect(beforeAnswer).toContain('lucide-at-sign')
  expect(beforeAnswer).toContain('runtime-context')
  expect(beforeAnswer).toContain('skill-catalog')
  const group = html.slice(groupAt, answerAt)
  expect(group).toContain('data-slot="process-auto-collapse"')
  expect(group).toContain('aria-pressed="false"')
  expect(group).toContain('aria-expanded="true"')
  expect(group).toContain('运行命令')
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
  expect(container.querySelector('[data-slot="context-injection"]')).not.toBeNull()

  await act(async () => { toggle()?.click() })
  expect(toggle()?.getAttribute('aria-pressed')).toBe('true')
  expect(header()?.getAttribute('aria-expanded')).toBe('false')

  await act(async () => { header()?.click() })
  expect(header()?.getAttribute('aria-expanded')).toBe('true')

  await act(async () => { toggle()?.click() })
  expect(toggle()?.getAttribute('aria-pressed')).toBe('false')
  expect(header()?.getAttribute('aria-expanded')).toBe('true')
  await act(async () => { root.unmount() })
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
