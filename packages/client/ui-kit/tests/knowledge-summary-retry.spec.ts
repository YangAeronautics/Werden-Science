// @vitest-environment jsdom
// Regression for the demo-lab defect: the composer's 领域知识 chip stayed on the "—" placeholder
// because every workspace event aborted the in-flight `knowledge/summary` read and the abort was
// swallowed. These cases pin the two recovery paths: retry after an aborted read, and keeping the
// last summary while a workspace event triggers a refetch.
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { useKnowledge, type KnowledgeSummaryDto } from '../src/client/use-knowledge.ts'

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })

const summary: KnowledgeSummaryDto = {
  ready: true, topicId: 'paper-smoke', cardCount: 3, insightCount: 4, deadEndCount: 1, reviewedCount: 0,
  pendingPaperCount: 0, undistilledCardCount: 0, distilling: false, degradedReason: null, lastDistilledAt: 1,
}

type Deferred = { url: URL; resolve: (response: Response) => void; reject: (failure: unknown) => void }

afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals() })

/** Every bridge request stays pending so the test decides when (and how) it settles. */
function stubBridge() {
  const pending: Deferred[] = []
  vi.stubGlobal('fetch', (input: string, init: RequestInit) => new Promise<Response>((resolve, reject) => {
    pending.push({ url: new URL(input, 'http://localhost'), resolve, reject })
  }))
  const summaryCalls = () => pending.filter(call => call.url.pathname === '/werden/api/knowledge/summary')
  return { pending, summaryCalls }
}

/** A JSON response stand-in: no stream mechanics, so fake timers can flush it deterministically. */
const json = (value: unknown, status = 200) => ({ ok: status < 400, status, json: async () => value }) as unknown as Response

/** Settles a stubbed request and flushes the `response.json()` microtasks plus React work. */
const settle = (call: Deferred, value: unknown) => act(async () => {
  call.resolve(json(value))
  await vi.advanceTimersByTimeAsync(1)
})

describe('useKnowledge summary recovery', () => {
  it('recovers after the first read is aborted instead of staying on the placeholder', async () => {
    vi.useFakeTimers()
    const { summaryCalls } = stubBridge()
    const root = createRoot(document.createElement('div'))
    let hook!: ReturnType<typeof useKnowledge>
    function Harness() { hook = useKnowledge({ enabled: true, topicId: 'paper-smoke' }); return null }
    const tick = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms) })
    try {
      act(() => root.render(createElement(Harness)))
      expect(summaryCalls()).toHaveLength(1)
      expect(summaryCalls()[0]!.url.searchParams.get('topicId')).toBe('paper-smoke')
      expect(hook.summary).toBeUndefined()

      // The host aborts the mounted read (`ERR_ABORTED` in the demo lab).
      await act(async () => {
        summaryCalls()[0]!.reject(new DOMException('aborted', 'AbortError'))
        await vi.advanceTimersByTimeAsync(1)
      })
      await tick(400) // refresh coalescing window elapses, the hook reads again
      expect(summaryCalls().length).toBeGreaterThanOrEqual(2)

      await settle(summaryCalls().at(-1)!, { summary })
      expect(hook.summary?.insightCount).toBe(4)
      expect(hook.error).toBe('')
    } finally { act(() => root.unmount()) }
  })

  it('reports a malformed summary envelope instead of inventing a chip state', async () => {
    vi.useFakeTimers()
    const { summaryCalls } = stubBridge()
    const root = createRoot(document.createElement('div'))
    let hook!: ReturnType<typeof useKnowledge>
    function Harness() { hook = useKnowledge({ enabled: true, topicId: 'paper-smoke' }); return null }
    const tick = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms) })
    try {
      act(() => root.render(createElement(Harness)))
      // Every answer is malformed: the hook must fail loudly after its retry budget, never render
      // a chip state invented from a missing `summary` field.
      let settled = 0
      for (let step = 0; step < 8 && !hook.error; step += 1) {
        while (settled < summaryCalls().length) await settle(summaryCalls()[settled++]!, {})
        await tick(1_500)
      }
      expect(hook.summary).toBeUndefined()
      expect(hook.error).toContain('领域知识摘要格式无效')
    } finally { act(() => root.unmount()) }
  })

  it('keeps the last summary while a workspace event triggers a refetch', async () => {
    vi.useFakeTimers()
    const { summaryCalls } = stubBridge()
    const root = createRoot(document.createElement('div'))
    let hook!: ReturnType<typeof useKnowledge>
    let refreshKey = 1
    function Harness() { hook = useKnowledge({ enabled: true, topicId: 'paper-smoke', refreshKey }); return null }
    const tick = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms) })
    try {
      act(() => root.render(createElement(Harness)))
      await settle(summaryCalls()[0]!, { summary })
      expect(hook.summary?.insightCount).toBe(4)

      refreshKey = 2
      act(() => root.render(createElement(Harness)))
      await tick(400) // debounced refetch is now in flight
      expect(summaryCalls().length).toBeGreaterThanOrEqual(2)
      expect(hook.summary?.insightCount).toBe(4) // not cleared while refetching

      await settle(summaryCalls().at(-1)!, { summary: { ...summary, insightCount: 7 } })
      expect(hook.summary?.insightCount).toBe(7)
      expect(hook.error).toBe('')
    } finally { act(() => root.unmount()) }
  })
})
