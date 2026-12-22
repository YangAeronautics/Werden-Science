import { describe, expect, it, vi } from 'vitest'
import type { ComposerTakeover } from '@werden-science/dsh-ui-kit/client'
import { watchNativePending, watchTopicPending } from '../src/client/native-pending.ts'

function source<T>(initial: T) {
  let value = initial
  const listeners = new Set<() => void>()
  return {
    listeners, getSnapshot: () => value,
    subscribe(listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener) } },
    set(next: T) { value = next; for (const listener of listeners) listener() },
  }
}
const sessionId = 'science'
function mount(initial?: unknown) {
  const rows = (pendingInteraction: unknown) => new Map([[sessionId, { pendingInteraction }]])
  const sessionStatus = source(rows(initial))
  const published: (ComposerTakeover | null)[] = []
  const stop = watchNativePending({ sessionStatus }, sessionId, card => published.push(card))
  function card<T extends ComposerTakeover['type']>(type: T) {
    const current = published.at(-1)
    if (current?.type !== type) throw new Error(`expected ${type}`)
    return current as Extract<ComposerTakeover, { type: T }>
  }
  return { stop, published, card, set: (pending: unknown) => sessionStatus.set(rows(pending)), sessionStatus }
}
function question() {
  const state = source({ channel: 'none', closed: false })
  return { ...state, key: 'q', sessionId, kind: 'question', callId: 'call', questions: [{ id: 'a', question: '选哪个？', options: [{ label: '甲' }] }],
    answer: vi.fn(async (_value: unknown) => {}), dismiss: vi.fn(async () => {}) }
}

describe('watchNativePending', () => {
  it('answers the elected native approval once, only in the selected session', async () => {
    const approval = { kind: 'approval', key: 'opaque', sessionId, toolName: 'edit', reason: '更新数据', callId: 'call', answerable: true, answer: vi.fn(async () => {}) }
    const view = mount({ ...approval, sessionId: 'other' })
    expect(view.published).toEqual([null])
    view.set(approval)
    const card = view.card('approval')
    expect(card).toMatchObject({ key: 'opaque', callId: 'call', summary: '更新数据' })
    card.onDecision?.('allow-once'); card.onDecision?.('deny')
    expect(approval.answer.mock.calls).toEqual([['allowed-once']])
    await Promise.resolve()
    view.set(approval)
    expect(view.published.at(-1)).toBeNull()
    view.stop()
  })

  it('shares pending approval across remounts and releases a failed claim for retry', async () => {
    let reject!: (error: Error) => void
    const approval = { kind: 'approval', key: 'same', sessionId, toolName: 'edit', answerable: true,
      answer: vi.fn(async () => {}).mockImplementationOnce(() => new Promise<void>((_, fail) => { reject = fail })) }
    const first = mount(approval)
    first.card('approval').onDecision?.('allow-once')
    first.stop()
    const next = mount(approval)
    expect(next.published.at(-1)).toBeNull()
    reject(new Error('retry'))
    await Promise.resolve()
    next.card('approval').onDecision?.('deny')
    await Promise.resolve()
    expect(approval.answer).toHaveBeenCalledTimes(2)
    expect(next.published.at(-1)).toBeNull()
    next.set({ ...approval })
    expect(next.card('approval').key).toBe('same')
    next.stop()
    expect(next.sessionStatus.listeners.size).toBe(0)
  })

  it('waits for the native timed claim, preserves drafts across ticks and follows continuation to RPC', async () => {
    const q = question()
    const view = mount(q)
    expect(view.published).toEqual([null])
    q.set({ channel: 'waterfall', closed: false })
    const first = view.card('question')
    q.set({ channel: 'waterfall', closed: false })
    expect(view.card('question')).toBe(first)
    q.set({ channel: 'none', closed: false })
    expect(view.published.at(-1)).toBeNull()
    q.set({ channel: 'rpc', closed: false })
    first.onSubmit?.([])
    const answer = [{ questionId: 'a', optionIds: ['甲'], skipped: false }]
    q.answer.mockRejectedValueOnce(new Error('queue busy'))
    view.card('question').onSubmit?.(answer)
    await Promise.resolve()
    expect(view.card('question').questions[0]?.prompt).toContain('queue busy')
    view.card('question').onSubmit?.(answer)
    expect(q.answer).toHaveBeenCalledTimes(2)
    expect(q.answer).toHaveBeenLastCalledWith({ answers: [{ id: 'a', selected: ['甲'] }] })
    view.stop()
  })

  it('answers a timed question while the foreground waterfall is attached', () => {
    const q = question()
    const view = mount(q)
    q.set({ channel: 'waterfall', closed: false })
    view.card('question').onSubmit?.([{ questionId: 'a', optionIds: ['甲'], skipped: false }])
    expect(q.answer).toHaveBeenCalledWith({ answers: [{ id: 'a', selected: ['甲'] }] })
    view.stop()
  })

  it.each(['approve', 'discuss'])('routes native plan %s through its own carrier', action => {
    const q = question()
    q.set({ channel: 'waterfall', closed: false })
    const view = mount({ ...q, kind: 'plan-review', questions: [{ id: 'plan', question: '执行？', detail: '步骤', intent: { kind: 'plan-review', approve: '实行' }, options: [{ label: '实行' }, { label: '不实行' }] }] })
    const plan = view.card('plan')
    if (action === 'approve') {
      plan.onApprove?.()
      expect(q.answer).toHaveBeenCalledWith({ answers: [{ id: 'plan', selected: ['实行'] }] })
    } else {
      plan.onDiscuss?.()
      expect(q.dismiss).toHaveBeenCalledOnce()
      expect(q.answer).not.toHaveBeenCalled()
    }
    view.stop()
  })

  it('withdraws stale actions and releases both listeners without settling native owners', () => {
    const q = question()
    q.set({ channel: 'waterfall', closed: false })
    const view = mount(q)
    const stale = view.card('question')
    view.set({ ...q, review: [] })
    expect(view.published.at(-1)).toBeNull()
    view.set(q)
    const fresh = view.card('question')
    stale.onSubmit?.([])
    view.stop(); view.stop()
    fresh.onDismiss?.()
    expect(q.listeners.size).toBe(0)
    expect(view.sessionStatus.listeners.size).toBe(0)
    expect(view.published.at(-1)).toBeNull()
    expect(q.dismiss).not.toHaveBeenCalled()
    expect(q.answer).not.toHaveBeenCalled()
  })

  it('ignores an absent service or another pending domain', () => {
    const publish = vi.fn()
    watchNativePending(undefined, sessionId, publish)()
    expect(publish).toHaveBeenCalledWith(null)
    const view = mount({ kind: 'custom', key: 'x', sessionId })
    expect(view.published).toEqual([null])
    view.stop()
  })
})

it('observes only the two bound approvals, follows withdrawal and releases all subscriptions', () => {
  const answer = vi.fn()
  const rows = (ids: string[]) => new Map(ids.map(id => [id, { pendingInteraction: {
    sessionId: id, key: id, kind: 'approval', toolName: 'lock', reason: 'private', answerable: true, answer,
  } }]))
  const sessionStatus = source(rows(['one', 'two', 'foreign']))
  const publish = vi.fn()
  const stop = watchTopicPending({ sessionStatus }, ['one', 'two'], publish)
  expect(publish).toHaveBeenLastCalledWith([{ sessionId: 'one', label: 'lock' }, { sessionId: 'two', label: 'lock' }])
  sessionStatus.set(rows(['two', 'foreign']))
  expect(publish).toHaveBeenLastCalledWith([{ sessionId: 'two', label: 'lock' }])
  sessionStatus.set(rows(['foreign']))
  expect(publish).toHaveBeenLastCalledWith([])
  stop()
  expect(sessionStatus.listeners.size).toBe(0)
  expect(answer).not.toHaveBeenCalled()
})
