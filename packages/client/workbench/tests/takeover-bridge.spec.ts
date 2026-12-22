import { describe, expect, it, vi } from 'vitest'
import type { ComposerTakeover } from '@werden-science/dsh-ui-kit/client'
import { createTakeoverBridge } from '../src/client/takeover-bridge.ts'

type Listener = (this: unknown, request: unknown, next: () => Promise<unknown>) => Promise<unknown>
function setup() {
  const handlers = new Map<string, Listener>()
  const removed: string[] = []
  const owner = {}
  let active = true
  let items: readonly ComposerTakeover[] = []
  const next = vi.fn(() => Promise.resolve('native'))
  const get = (name: string) => name === 'sessions' ? { scopeOf: (ctx: unknown) => ctx === owner ? 'science' : undefined } : name === 'remote' ? {
    $on(event: string, listener: Listener) {
      handlers.set(event, listener)
      return () => { removed.push(event); handlers.delete(event) }
    },
  } : undefined
  const bridge = createTakeoverBridge({ get }, () => active, value => { items = value })
  bridge.select('science')
  return { bridge, next, owner, removed, handlers, items: () => items, deactivate: () => { active = false },
    request: (event: string, input: unknown, ctx: unknown = owner) => handlers.get(event)!.call(ctx, input, next),
  }
}

describe('H61 scoped waterfall', () => {
  it.each([false, true])('cancels archived approvals even if parked (%s) and forwards subsequent requests', async parked => {
    const h = setup()
    const notify = vi.fn()
    h.bridge.observe(['science'], notify)
    const result = h.request('approval/request', { toolName: 'write' })
    const card = h.items()[0]!
    if (card.type !== 'approval') throw Error('missing approval')
    if (parked) h.bridge.select('other')
    h.bridge.revoke('science')
    expect(h.items()).toEqual([])
    expect(notify).toHaveBeenLastCalledWith(null)
    card.onDecision?.('allow-once')
    await expect(result).resolves.toBe('cancelled')
    await expect(h.request('approval/request', { toolName: 'write' })).resolves.toBe('native')
    h.bridge.dispose()
  })
  it('delegates without inspecting foreign payloads or allocating a promise', () => {
    const h = setup()
    const payload = { sessionId: 'science', get questions(): never { throw Error('foreign payload inspected') } }
    const result = h.request('user-questions/request', payload, { sessionId: 'science' })
    expect(result).toBe(h.next.mock.results[0]?.value)
    h.deactivate()
    h.request('approval/request', {}, h.owner)
    expect(h.next).toHaveBeenCalledTimes(2)
    expect(h.items()).toEqual([])
    h.bridge.dispose()
  })

  it('decides concurrent approvals independently and never grants persistence', async () => {
    const h = setup()
    const a = h.request('approval/request', { toolName: 'write', callId: 'a' })
    const b = h.request('approval/request', { toolName: 'write', callId: 'b' })
    const [first, second] = h.items()
    if (first?.type !== 'approval' || second?.type !== 'approval') throw Error('missing approval cards')
    expect(first).toMatchObject({ callId: 'a', allowSession: false })
    first.onDecision?.('allow-session')
    expect(h.items()).toHaveLength(2)
    second.onDecision?.('deny')
    first.onDecision?.('allow-once')
    expect(await Promise.all([a,b])).toEqual(['allowed-once', 'rejected'])
    expect(h.items()).toEqual([])
    h.bridge.dispose()
  })

  it('encodes answers with the original ids and selected labels', async () => {
    const h = setup()
    const result = h.request('user-questions/request', { questions: [{ id: 'which', question: 'Pick', options: [{ label: 'x' }], multiSelect: true }] })
    const item = h.items()[0]
    if (item?.type !== 'question') throw Error('missing question')
    item.onSubmit?.([{ questionId: 'which', optionIds: ['x'], customText: 'other', skipped: false }])
    await expect(result).resolves.toEqual({ answers: [{ id: 'which', selected: ['x'], custom: 'other' }] })
    expect(h.items()).toEqual([])
    h.bridge.dispose()
  })

  it.each(['approve','discuss'])('uses the caller-named plan choice for %s', async choice => {
    const h = setup()
    const result = h.request('user-questions/request', { questions: [{ id: 'plan', question: 'review', detail: 'full plan', options: [{ label: 'change' }, { label: 'go' }], intent: { kind: 'plan-review', approve: 'go' } }] })
    const card = h.items()[0]
    if (card?.type !== 'plan') throw Error('missing plan')
    if (choice === 'approve') card.onApprove?.(); else card.onDiscuss?.()
    await expect(result).resolves.toEqual({ answers: [{ id: 'plan', selected: [choice === 'approve' ? 'go' : 'change'] }] })
    h.bridge.dispose()
  })

  it('withdraws on abort, session change and reverse-order disposal', async () => {
    const h = setup()
    const controller = new AbortController()
    const reason = Error('withdrawn')
    const aborted = h.request('approval/request', { toolName: 'read', signal: controller.signal })
    controller.abort(reason)
    await expect(aborted).rejects.toBe(reason)
    const q = h.request('user-questions/request', { questions: [] })
    h.bridge.select('other')
    await expect(q).rejects.toMatchObject({ code: 'ASK_CANCELLED' })
    h.bridge.select('science')
    const approval = h.request('approval/request', { toolName: 'read' })
    h.bridge.dispose()
    h.bridge.dispose()
    await expect(approval).resolves.toBe('cancelled')
    expect(h.removed).toEqual(['user-questions/request', 'approval/request'])
    expect(h.items()).toEqual([])
  })

  it('lets the host claim timed questions; missing services remain optional', async () => {
    const h = setup()
    await expect(h.request('user-questions/request', { wait: { timed: true } })).resolves.toBe('native')
    h.bridge.dispose()
    expect(() => createTakeoverBridge({}, () => true, () => {}).dispose()).not.toThrow()
  })
})

it('parks a claimed approval on navigation and only lets its original session settle it once', async () => {
  const h = setup()
  const notify = vi.fn()
  h.bridge.observe(['science'], notify)
  const result = h.request('approval/request', { toolName: 'freeze' })
  const card = h.items()[0]!
  if (card.type !== 'approval') throw Error('missing approval')
  h.bridge.select('other')
  expect(h.items()).toEqual([])
  expect(notify).toHaveBeenLastCalledWith([{ sessionId: 'science', label: 'freeze' }])
  card.onDecision?.('deny')
  h.bridge.select('science')
  expect(h.items()).toHaveLength(1)
  card.onDecision?.('allow-once')
  card.onDecision?.('deny')
  await expect(result).resolves.toBe('allowed-once')
  h.bridge.dispose()
})
