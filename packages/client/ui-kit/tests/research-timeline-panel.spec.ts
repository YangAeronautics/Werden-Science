// @vitest-environment jsdom
import { act, createElement, StrictMode } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { TimelineEvent, TimelineSnapshot } from '@werden-science/dsh-contracts'
import { isInterAgent, ResearchTimelinePanel, stateLabel } from '../src/client/research-timeline-panel.tsx'
import { groupTimeline, matchesFilter } from '../src/client/timeline-playback.ts'

const event = (over: Partial<TimelineEvent>): TimelineEvent => ({
  id: 'e1', seq: 1, at: null, kind: 'dispatch', actor: 'main', title: 't', state: 'running', ...over,
})

describe('isInterAgent', () => {
  it('treats dispatch and reply as inter-agent messages', () => {
    expect(isInterAgent(event({ kind: 'dispatch' }))).toBe(true)
    expect(isInterAgent(event({ kind: 'reply' }))).toBe(true)
  })

  it('keeps user messages and approvals out of the message cards', () => {
    expect(isInterAgent(event({ kind: 'message' }))).toBe(false)
    expect(isInterAgent(event({ kind: 'approval' }))).toBe(false)
    expect(isInterAgent(event({ kind: 'subsession' }))).toBe(false)
  })
})

describe('stateLabel', () => {
  it('never reports an unknown stop reason as success', () => {
    expect(stateLabel(event({ kind: 'reply', state: 'waiting' }))).toBe('等待回音')
    expect(stateLabel(event({ kind: 'reply', state: 'failed' }))).toBe('回报受阻')
    expect(stateLabel(event({ kind: 'dispatch', state: 'failed' }))).toBe('需要你留意')
  })

  it('labels a user message as sent rather than done', () => {
    expect(stateLabel(event({ kind: 'message', state: 'done' }))).toBe('已发送')
  })

  it('puts approvals first', () => {
    expect(stateLabel(event({ kind: 'approval', state: 'waiting' }))).toBe('待你批准')
  })
})

const dispatch = event({ target: 'child:a', title: '派给文献分身', body: '检查出处', childSessionId: 'a' })
const reply = event({ id: 'e2', seq: 2, kind: 'reply', title: '文献分身已回复', actor: 'child:a', target: 'main', state: 'failed', stopReason: 'error' })
const snapshot: TimelineSnapshot = {
  sessionId: 's1', topicId: null, events: [event({ id: 'user', kind: 'message', title: '你' }), dispatch, reply],
  lanes: [{ sessionId: 'a', presetId: 'werden-literature', agentName: '文献分身', state: 'failed' }],
  running: false, cursor: 2, degraded: false, missing: [],
}

it('folds only consecutive routes without hiding failures or approvals', () => {
  expect(groupTimeline([dispatch, dispatch, dispatch, reply, reply, reply]).map(g => g.length)).toEqual([3, 1, 1, 1])
  expect(groupTimeline([dispatch, dispatch, { ...dispatch, target: 'child:b' }])).toHaveLength(3)
  expect(groupTimeline(Array.from({ length: 41 }, () => dispatch)).map(g => g.length)).toEqual([40, 1])
  expect(matchesFilter(event({ kind: 'approval' }), 'need')).toBe(true)
  expect(matchesFilter(event({ kind: 'message' }), 'all')).toBe(false)
})

describe('mounted timeline', () => {
  let root: Root
  let host: HTMLDivElement
  let data: TimelineSnapshot
  let observer: ResizeObserverCallback
  let frame: FrameRequestCallback
  let ts: number
  const openResource = vi.fn()
  const disconnect = vi.fn()
  const cancel = vi.fn()
  const fetchMock = vi.fn(async (_route: string, _init: RequestInit) => ({ ok: true, json: async () => data }))
  const button = (label: string) => [...host.querySelectorAll('button')].find(el =>
    el.getAttribute('aria-label') === label || el.textContent?.startsWith(label))!
  const click = (label: string) => act(() => button(label).click())
  const show = async (id = 's1', reducedMotion = false, refreshKey = 0) => {
    await act(async () => { root.render(createElement(StrictMode, null,
      createElement(ResearchTimelinePanel, { sessionId: id, reducedMotion, refreshKey, onOpenResource: openResource }))) })
  }
  const step = (count: number) => act(() => {
    for (let i = 0; i < count; i++) frame(ts += 100)
  })
  beforeEach(() => {
    vi.useFakeTimers()
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
    vi.stubGlobal('fetch', fetchMock)
    vi.stubGlobal('ResizeObserver', class {
      constructor(callback: ResizeObserverCallback) { observer = callback }
      observe() {}
      disconnect = disconnect
    })
    vi.stubGlobal('requestAnimationFrame', (fn: FrameRequestCallback) => { frame = fn; return 17 })
    vi.stubGlobal('cancelAnimationFrame', cancel)
    vi.spyOn(HTMLElement.prototype, 'offsetTop', 'get').mockImplementation(function (this: HTMLElement) {
      if (this.hasAttribute('data-timeline-title')) return 10
      return Array.from(host.querySelectorAll('[data-timeline-row]')).indexOf(this) * 156 + 14
    })
    vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(20)
    vi.spyOn(Element.prototype, 'clientHeight', 'get').mockReturnValue(440)
    vi.spyOn(Element.prototype, 'clientWidth', 'get').mockReturnValue(450)
    data = snapshot
    host = document.createElement('div')
    document.body.append(host)
    root = createRoot(host)
    ts = performance.now()
  })
  afterEach(() => {
    act(() => root.unmount())
    host.remove()
    vi.restoreAllMocks()
    vi.clearAllMocks()
    vi.unstubAllGlobals()
    vi.useRealTimers()
  })

  it('renders nonempty data in strict mode, survives repeated resize, and keeps the axis 132px past the last title', async () => {
    await show('s1', true)
    for (let i = 0; i < 60; i++) act(() => observer([], {} as ResizeObserver))
    expect(host.querySelectorAll('article')).toHaveLength(2)
    expect(host.querySelector('[data-kind="message"]')).toBeNull()
    expect(host.querySelectorAll('[data-curve]')).toHaveLength(2)
    expect(host.querySelector('[data-lane-icon]')).not.toBeNull()
    expect(host.querySelector('[data-head]')).toBeNull()
    expect(host.querySelector('[data-slot="timeline-lanes"] line')?.getAttribute('y2')).toBe('322')
    expect(host.querySelector('[data-slot="timeline-scroll"]')?.contains(host.querySelector('[data-slot="timeline-dock"]'))).toBe(false)
    expect(host.querySelector('[data-attention="failed"]')).not.toBeNull()
    expect(host.textContent).not.toContain('已回复')
    click('分身回传受阻')
    expect(host.textContent).toContain('stopReason: error')
    click('2×')
    click('自动继续')
    click('需你留意')
    expect(host.querySelectorAll('article')).toHaveLength(1)
    expect(button('2×').getAttribute('aria-pressed')).toBe('true')
    expect(button('自动继续').getAttribute('aria-pressed')).toBe('false')
    expect(host.textContent).toContain('回传受阻')
    click('派发')
    expect(host.querySelector('[data-kind="dispatch"]')).not.toBeNull()
    expect(host.querySelector('[data-kind="reply"]')).toBeNull()
  })

  it('moves a single head, pauses, seeks, changes speed and stops for attention without restarting on resize', async () => {
    await show()
    step(3)
    expect(host.querySelector('[data-head]')).not.toBeNull()
    click('暂停')
    const slider = host.querySelector('input')!
    const at = slider.value
    act(() => observer([], {} as ResizeObserver))
    expect(slider.value).toBe(at)
    expect(cancel).toHaveBeenCalled()
    click('2×')
    expect(button('2×').getAttribute('aria-pressed')).toBe('true')
    click('自动继续')
    click('重播')
    step(12)
    expect(button('播放')).toBeDefined()
    expect(Number(slider.value)).toBeCloseTo(2.26)
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(slider, '0.3')
      slider.dispatchEvent(new Event('input', { bubbles: true }))
    })
    expect(host.querySelector('[data-head]')).not.toBeNull()
    click('播放')
    const signal = fetchMock.mock.calls.at(-1)![1].signal!
    cancel.mockClear()
    disconnect.mockClear()
    await show('')
    expect(signal.aborted).toBe(true)
    expect(cancel).toHaveBeenCalled()
    expect(disconnect).toHaveBeenCalled()
    expect(host.textContent).toContain('还没有打开会话')
  })

  it('coalesces cursor bursts without aborting an in-flight read and cancels on session change', async () => {
    await show('s1', true)
    const gate = Promise.withResolvers<void>()
    fetchMock.mockImplementationOnce(async () => {
      await gate.promise
      return { ok: true, json: async () => data }
    })
    await show('s1', true, 1)
    const signal = fetchMock.mock.calls.at(-1)![1].signal!
    const requests = fetchMock.mock.calls.length
    await show('s1', true, 2)
    await show('s1', true, 3)
    expect(signal.aborted).toBe(false)
    expect(fetchMock).toHaveBeenCalledTimes(requests)
    await act(async () => gate.resolve())
    expect(fetchMock).toHaveBeenCalledTimes(requests + 1)
    await show('')
    expect(signal.aborted).toBe(true)
  })

  it('shows a running ring at the end of replay and explains failures before expansion', async () => {
    data = { ...snapshot, events: [dispatch, { ...reply, stopReason: 'max-tokens' }],
      lanes: [{ ...snapshot.lanes[0]!, state: 'running' }] }
    await show('s1', true)
    expect(host.querySelector('[data-lane-icon] [data-lane-running]')).not.toBeNull()
    expect(host.querySelector('[data-kind="reply"] button')?.textContent).toContain('生成长度已达上限')
    data = { ...snapshot, events: [{ ...dispatch, state: 'failed', stopReason: 'denied' }] }
    await show('s2', true)
    expect(host.querySelector('[data-kind="dispatch"] button')?.textContent).toContain('派发未获批准')
  })

  it('keeps live history settled, animates only the appended event and cancels polling on unmount', async () => {
    data = { ...snapshot, events: [dispatch], running: true, lanes: [{ ...snapshot.lanes[0]!, state: 'running', currentTool: 'read' }] }
    await show()
    expect(host.querySelector('[data-slot="timeline-tool"]')?.textContent).toContain('读取文件')
    expect(button('实时').getAttribute('aria-pressed')).toBe('true')
    expect(host.querySelector('input')).toBeNull()
    expect(host.textContent).toContain('2 个智能体工作中')
    expect(host.querySelectorAll('[data-active-lane]')).toHaveLength(2)
    expect(host.querySelector('[data-slot="timeline-lanes"] line')?.getAttribute('y2')).toBe('424')
    data = snapshot
    await act(async () => { await vi.advanceTimersByTimeAsync(2500) })
    expect(host.querySelector('[data-slot="timeline-lanes"] line')?.getAttribute('y2')).toBe('190')
    step(3)
    expect(host.querySelector('[data-head]')).not.toBeNull()
    expect(host.querySelector('[data-slot="timeline-tool"]')).toBeNull()
    data = { ...data, running: true }
    await show('s1', false, 1)
    await show('')
    const requests = fetchMock.mock.calls.length
    await act(async () => { await vi.advanceTimersByTimeAsync(5000) })
    expect(fetchMock).toHaveBeenCalledTimes(requests)
  })

  it('shows parallel calls with real elapsed time, then removes completed tools without accumulating cards', async () => {
    data = { ...snapshot, running: true, events: [], lanes: [], mainName: '总控', mainCalls: [
      { name: 'custom_tool', seq: 7 }, { name: 'werden_paper_read', seq: 8, startedAt: Date.now() - 12000 },
    ] }
    await show()
    expect(host.textContent).toContain('阅读论文')
    expect(host.textContent).toContain('12 秒')
    click('总控 · 阅读论文')
    expect(host.textContent).toContain('未提供开始时间')
    expect(host.textContent).toContain('custom_tool')
    expect(host.textContent).toContain('werden_paper_read')
    await act(async () => { await vi.advanceTimersByTimeAsync(1000) })
    expect(host.textContent).toContain('13 秒')
    data = { ...data, mainCalls: [] }
    await show('s1', false, 1)
    expect(host.querySelector('[data-slot="timeline-tool"]')).toBeNull()
    expect(host.textContent).toContain('运行中')
    expect(host.querySelectorAll('article')).toHaveLength(0)
  })

  it('follows a new run after idle history and shows timed steer messages but not ordinary prompts', async () => {
    await show('s1', true)
    data = {...snapshot, running:true, events:[...snapshot.events, event({id:'steer',seq:8,kind:'message',inputMode:'steer',actor:'user',title:'补充指令',at:1700000000000})]}
    await show('s1', true, 1)
    expect(button('实时').getAttribute('aria-pressed')).toBe('true')
    expect(host.querySelectorAll('[data-kind="message"]')).toHaveLength(1)
    expect(host.querySelector('[data-kind="message"]')?.textContent).toMatch(/补充指令.*\d{2}:\d{2}:\d{2}/)
  })

  it('shows host clock ticks, midnight and deltas independent of playback speed, then degrades on missing time', async () => {
    const at = new Date(2026, 0, 4, 23, 59, 59).getTime()
    data = { ...snapshot, events: [{ ...dispatch, at }, { ...reply, at: at + 74_000 }] }
    await show('s1', true)
    const clock = host.querySelector('[data-slot="timeline-clock"]')!
    expect(clock.getAttribute('data-mode')).toBe('compressed')
    expect(clock.textContent).toContain('跨日')
    expect(clock.textContent).toContain('动画速度不代表真实耗时')
    expect([...host.querySelectorAll('[data-slot="timeline-tick"]')].map(el => el.textContent))
      .toEqual(['2026-01-04 23:59:59', '2026-01-05 00:01:13'])
    click('2×')
    expect(host.querySelector('[data-slot="timeline-gap"]')?.textContent).toBe('+1m14s')
    data = { ...snapshot, events: [{ ...dispatch, at }, { ...reply, at: null }] }
    await show('s2', true)
    expect(host.querySelector('[data-slot="timeline-clock"]')?.textContent).toContain('1 条时间缺失')
    expect(host.querySelector('[data-slot="timeline-gap"]')?.textContent).toBe('间隔未知')
    expect(host.querySelector('[data-duration-capsule]')).toBeNull()
  })

  it('stops the main axis independently, keeps polling the child and never sends steer or queue events during replay', async () => {
    const steer = event({ id: 'steer', kind: 'message', actor: 'user', inputMode: 'steer', seq: 3, title: '插话' })
    const queue = event({ ...steer, id: 'queued', seq: 4, inputMode: 'queue', title: '排队' })
    data = { ...snapshot, events: [dispatch], running: true, lanes: [{ ...snapshot.lanes[0]!, state: 'running', currentTool: 'read' }] }
    await show('s1', true)
    expect(host.querySelector('[data-active-lane="main"]')).not.toBeNull()
    data = { ...data, running: false }
    await act(async () => { await vi.advanceTimersByTimeAsync(2500) })
    expect(host.textContent).toContain('主线已停 · 1 条分支仍在运行')
    expect(host.querySelector('[data-main-axis]')?.getAttribute('y2')).toBe('34')
    expect(host.querySelector('[data-active-lane="main"]')).toBeNull()
    expect(host.querySelector('[data-active-lane="a"]')).not.toBeNull()
    data = { ...data, events: [dispatch, steer, queue] }
    await act(async () => { await vi.advanceTimersByTimeAsync(2500) })
    expect(host.querySelector('[data-input-mode="steer"]')?.textContent).toBe('运行中插话')
    expect(host.querySelector('[data-input-mode="queue"]')?.textContent).toBe('排队送达')
    const requests = fetchMock.mock.calls.length
    click('回放历史')
    click('重播')
    step(40)
    expect(host.querySelector('[data-active-lane]')).toBeNull()
    expect(host.querySelector('[data-slot="timeline-execution"]')).toBeNull()
    expect(host.querySelector('[data-slot="timeline-branch-only"]')).toBeNull()
    expect(fetchMock).toHaveBeenCalledTimes(requests)
    expect(openResource).not.toHaveBeenCalled()
    await show('')
    await act(async () => { await vi.advanceTimersByTimeAsync(5000) })
    expect(fetchMock).toHaveBeenCalledTimes(requests)
  })

  it('freezes history while the live snapshot advances, then switches to the latest receipt', async () => {
    data = { ...snapshot, running: true, events: [dispatch], mainCalls: [{ name: 'read' }] }
    await show()
    click('回放历史')
    expect(host.querySelector('[data-slot="timeline-execution"]')).toBeNull()
    step(3)
    click('暂停')
    const time = host.querySelector('input')!.value
    data = snapshot
    await act(async () => { await vi.advanceTimersByTimeAsync(2500) })
    expect(button('实时').textContent).toContain('+1')
    expect(host.querySelectorAll('article')).toHaveLength(1)
    expect(host.querySelector('input')!.value).toBe(time)
    click('实时')
    expect(host.querySelectorAll('article')).toHaveLength(2)
    expect(host.textContent).toContain('暂无运行中的智能体')
    expect(host.querySelector('input')).toBeNull()
  })

  it('keeps the scroll position while reading history, with an explicit jump back to live', async () => {
    vi.spyOn(Element.prototype, 'scrollHeight', 'get').mockReturnValue(1250)
    data = { ...snapshot, running: true, events: [dispatch] }
    await show()
    const sc = host.querySelector<HTMLElement>('[data-slot="timeline-scroll"]')!
    act(() => { sc.scrollTop = 100; sc.dispatchEvent(new Event('scroll')) })
    expect(button('返回最新')).toBeDefined()
    data = { ...snapshot, running: true }
    await show('s1', false, 2)
    step(4)
    expect(sc.scrollTop).toBe(100)
    click('返回最新')
    expect(sc.scrollTop).toBe(1250)
  })

  it('keeps the last snapshot on transient failure, hides stale execution, then recovers', async () => {
    data = { ...snapshot, running: true, mainCalls: [{ name: 'read' }] }
    await show()
    fetchMock.mockRejectedValueOnce(new Error('断开'))
    await act(async () => { await vi.advanceTimersByTimeAsync(2500) })
    expect(host.querySelector('[role="alert"]')?.textContent).toContain('断开')
    expect(host.querySelectorAll('article')).toHaveLength(2)
    expect(host.querySelector('[data-slot="timeline-tool"]')).toBeNull()
    await act(async () => { await vi.advanceTimersByTimeAsync(5000) })
    expect(host.querySelector('[role="alert"]')).toBeNull()
    expect(host.textContent).toContain('读取文件')
  })

  it('renders a progress curve, approval rings and versioned artifact links without taking action', async () => {
    const address = 'werden:survey/5daf92e4-5688-4e1d-80df-97dc84657524'
    data = { ...snapshot, events: [dispatch, { ...reply, state: 'running', progress: true, artifacts: [{ address, version: 3 }] },
      event({ id: 'approval', seq: 3, kind: 'approval', title: '确认', state: 'waiting' })] }
    await show('s1', true)
    expect(host.querySelector('[data-curve="leave"]')?.getAttribute('stroke-dasharray')).toBe('3 4')
    expect(host.querySelector('[data-attention="approval"]')?.querySelectorAll('circle')).toHaveLength(2)
    expect(host.querySelector('[data-artifact-node]')).not.toBeNull()
    expect(openResource).not.toHaveBeenCalled()
    click('打开调研报告')
    expect(openResource).toHaveBeenCalledWith(address, 3)
    click('1 待处理')
    expect(host.querySelectorAll('article')).toHaveLength(1)
  })

  it('separates missing data, empty filters, sessions and read failures', async () => {
    data = { ...snapshot, events: [dispatch], degraded: true, reason: '按序号', missing: ['时间戳'] }
    await show('s1', true)
    expect(host.textContent).toContain('按序号（缺：时间戳）')
    expect(host.textContent).toContain('#1')
    click('回传')
    expect(host.textContent).toContain('没有符合筛选条件的事件')
    click('查看全部')
    expect(host.querySelectorAll('article')).toHaveLength(1)
    data = { ...snapshot, sessionId: 's2', events: [snapshot.events[0]!] }
    await show('s2')
    expect(host.textContent).toContain('本轮还没有可展示的事件')
    expect(host.querySelector('article')).toBeNull()
    fetchMock.mockRejectedValueOnce(new Error('读取失败')).mockRejectedValueOnce(new Error('读取失败'))
    await show('s3')
    expect(host.querySelector('[role="alert"]')?.textContent).toContain('读取失败')
  })

  it('sizes long duration pills dynamically and suppresses them when a pinned lane icon collides on scroll', async () => {
    const t0 = 1_700_000_000_000
    data = {
      ...snapshot,
      events: [
        { ...dispatch, at: t0 },
        { ...reply, at: t0 + 74_000, state: 'done', stopReason: undefined },
      ],
      lanes: [{ ...snapshot.lanes[0]!, state: 'done' }],
    }
    await show('s-pill', true)

    const pill = host.querySelector('[data-duration-capsule]')
    expect(pill).not.toBeNull()
    expect(pill?.querySelector('text')?.textContent).toBe('1m14s')
    expect(pill?.querySelector('rect')?.getAttribute('width')).toBe('40')
    expect(pill?.querySelector('rect')?.getAttribute('x')).toBe('-20')

    // Scroll so the pinned lane icon (y = scrollTop + 22 = 150) lands right on seg.capsuleY (150).
    const sc = host.querySelector<HTMLElement>('[data-slot="timeline-scroll"]')!
    act(() => { sc.scrollTop = 128; sc.dispatchEvent(new Event('scroll')) })
    expect(host.querySelector('[data-lane-icon]')).not.toBeNull()
    expect(host.querySelector('[data-duration-capsule]')).toBeNull()

    // Scrolling back clears the collision and restores the duration pill.
    act(() => { sc.scrollTop = 0; sc.dispatchEvent(new Event('scroll')) })
    expect(host.querySelector('[data-duration-capsule]')?.querySelector('text')?.textContent).toBe('1m14s')
  })
})
