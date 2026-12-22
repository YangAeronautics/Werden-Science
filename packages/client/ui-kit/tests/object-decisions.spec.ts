import { afterEach, expect, it, vi } from 'vitest'
import type { ObjectDecisionReceipt, ObjectDecisionTakeover } from '@werden-science/dsh-contracts'
import { mapSessionToComposerProps, mapSessionToThreadProps } from '../src/client/dsh-dialogue-mapper.ts'
import { electComposerTakeover } from '../src/client/registry/blocks/agent-ui/composer-panel.tsx'
import { SessionClient, type LiveSession } from '../src/client/session-client.ts'

const binding = { sessionId: 'current', topicId: 'topic', title: 'test', presetId: 'werden-supervisor' }
const snapshot = { binding, running: false, messages: [], cursor: 1, capabilities: { objectDecisions: true, manuscriptSelection: true } }
const card: ObjectDecisionTakeover = { id: 'proposal', sessionId: binding.sessionId, topicId: binding.topicId, objectId: 'object',
  type: 'approval', channel: 'werden-decision', expectedRevision: 3, digest: 'a'.repeat(64), title: 'review', summary: 'impact',
  detail: 'test fixture original → new', expiresAt: Date.now() + 60_000 }
const receipt: ObjectDecisionReceipt = { id: card.id, sessionId: binding.sessionId, topicId: binding.topicId, objectId: card.objectId, status: 'applied', draftRevision: 4 }
const data = (pending = [card], receipts: ObjectDecisionReceipt[] = []) => ({ sessionId: binding.sessionId, topicId: binding.topicId, pending, receipts })
function fixture() {
  const closed = vi.fn(), failed = vi.fn(), updates: (LiveSession | null)[] = []
  const events = new Map<string, (event: { data: string }) => void>()
  class Stream {
    addEventListener(type: string, callback: (event: { data: string }) => void) { events.set(type, callback) }
    close = closed
  }
  const queue = { read: vi.fn(async () => Response.json(data())), submit: vi.fn(async () => Response.json(receipt)) }
  const requests = vi.fn(async (path: string, init: RequestInit) => {
    if (path.endsWith('/sessions')) return Response.json(binding)
    if (path.endsWith('/object-decisions')) return queue.read()
    if (path.endsWith('/object-decisions/proposal')) return queue.submit()
    if (path.endsWith('/prompt')) return Response.json({ accepted: true })
    if (init.method === 'GET') return Response.json(snapshot)
    throw Error('unexpected decision route')
  })
  vi.stubGlobal('EventSource', Stream)
  vi.stubGlobal('fetch', requests)
  return { client: new SessionClient(row => updates.push(row), failed), requests, failed, closed, queue, updates,
    emit: (type: string, message: unknown) => events.get(type)!({ data: JSON.stringify(message) }) }
}
afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers() })

it('keeps tool, run and research approvals separate, never allowing an entire session', () => {
  const answer = vi.fn(), run = vi.fn(), native = vi.fn()
  const session: LiveSession = { ...snapshot, pendingTakeovers: [card, { ...card, id: 'other', sessionId: 'other' }] }
  const options = { attachments: [], inConversation: true, onRunDecision: run, onObjectDecision: answer }
  const mapped = mapSessionToComposerProps(session, options)
  expect(mapped.takeover).toHaveLength(1)
  const selected = electComposerTakeover(mapped.takeover)
  expect(selected).toMatchObject({ type: 'approval', allowSession: false, title: card.title, detail: card.detail, confirmLabel: '确认本次变更' })
  expect(answer).not.toHaveBeenCalled()
  if (selected?.type !== 'approval') throw Error('missing approval')
  selected.onDecision?.('allow-session')
  expect(answer).not.toHaveBeenCalled()
  selected.onDecision?.('allow-once')
  expect(answer).toHaveBeenCalledWith(card.id, true)
  expect(run).not.toHaveBeenCalled()
  const withRemote = mapSessionToComposerProps(session, { ...options, clientTakeovers: [{ type: 'approval', title: 'native', summary: 'native', onDecision: native }] })
  expect(electComposerTakeover(withRemote.takeover)).toMatchObject({ title: 'native' })
  expect(native).not.toHaveBeenCalled()
  expect(mapSessionToComposerProps(session, { ...options, inConversation: false }).takeover).toBeNull()
  const receipts = mapSessionToThreadProps({ ...session, objectDecisionReceipts: [{ ...receipt, sessionId: 'foreign' }, receipt] })
  expect(receipts.messages).toHaveLength(1)
  expect(JSON.stringify(receipts.messages)).toContain('已写入工作稿 r4')
})

it('refreshes only after matching scoped invalidation, rejects stale pages and clears the private state on disposal', async () => {
  const f = fixture()
  try {
    await f.client.open(binding.presetId, binding.topicId)
    expect(f.updates.at(-1)?.pendingTakeovers).toEqual([card])
    f.emit('object-decision-changed', { ...binding, sessionId: 'other' })
    f.emit('object-decision-changed', { ...binding, topicId: 'other' })
    expect(f.queue.read).toHaveBeenCalledTimes(1)
    const late = Promise.withResolvers<Response>()
    f.queue.read.mockImplementationOnce(() => late.promise).mockImplementationOnce(async () => Response.json(data([], [receipt])))
    const oldRead = f.client.refreshDecisions()
    f.emit('object-decision-changed', binding)
    await vi.waitFor(() => expect(f.updates.at(-1)?.objectDecisionReceipts).toEqual([receipt]))
    late.resolve(Response.json(data()))
    await oldRead
    expect(f.updates.at(-1)?.pendingTakeovers).toEqual([])
    f.emit('snapshot', { ...snapshot, cursor: 8 })
    await vi.waitFor(() => expect(f.updates.at(-1)?.pendingTakeovers).toEqual([card]))
    const count = f.updates.length
    f.client.dispose()
    expect(f.closed).toHaveBeenCalledOnce()
    f.emit('object-decision-changed', binding)
    expect(f.updates).toHaveLength(count)
    await expect(f.client.decideObject(card.id, true)).rejects.toThrow()
    expect(f.queue.submit).not.toHaveBeenCalled()
  } finally { f.client.dispose() }
})

it('uses only the shown digest and revision and admits one request per card even on double click', async () => {
  const f = fixture()
  try {
    await f.client.open(binding.presetId, binding.topicId)
    await expect(f.client.approveRun(card.id, true)).rejects.toThrow()
    const pending = Promise.withResolvers<Response>()
    f.queue.submit.mockImplementationOnce(() => pending.promise)
    const response = f.client.decideObject(card.id, true)
    await expect(f.client.decideObject(card.id, false)).rejects.toThrow()
    expect(f.queue.submit).toHaveBeenCalledTimes(1)
    const request = f.requests.mock.calls.at(-1)!
    expect(request[0]).toBe(`/werden/api/sessions/${binding.sessionId}/object-decisions/${card.id}`)
    expect(JSON.parse(String(request[1].body))).toEqual({ expectedRevision: card.expectedRevision, digest: card.digest, decision: 'accept' })
    f.queue.read.mockImplementationOnce(async () => Response.json(data([], [receipt])))
    pending.resolve(Response.json(receipt))
    await expect(response).resolves.toEqual(receipt)
    expect(f.updates.at(-1)?.pendingTakeovers).toEqual([])
    await expect(f.client.decideObject(card.id, true)).rejects.toThrow()
  } finally { f.client.dispose() }
})

it('does not display success for invalid receipts, expired cards, or a mismatched session', async () => {
  const f = fixture()
  try {
    await f.client.open(binding.presetId, binding.topicId)
    for (const wrong of [{ objectId: 'other' }, { status: 'done' }, { draftRevision: 3 }, { draftRevision: undefined }, { sessionId: 'other' }]) {
      f.queue.submit.mockImplementationOnce(async () => Response.json({ ...receipt, ...wrong }))
      await expect(f.client.decideObject(card.id, true)).rejects.toThrow('回执')
    }
    f.queue.read.mockImplementationOnce(async () => Response.json(data([{ ...card, expiresAt: 1 }])))
    await f.client.refreshDecisions()
    expect(f.updates.at(-1)?.pendingTakeovers).toEqual([])
    f.queue.read.mockImplementationOnce(async () => Response.json(data([], [{ ...receipt, objectId: '' }])))
    await expect(f.client.refreshDecisions()).rejects.toThrow('不匹配')
    expect(f.updates.at(-1)?.objectDecisionReceipts).toBeUndefined()
  } finally { f.client.dispose() }
})

it('only sends the explicit manuscript question on a capable session with a matching topic', async () => {
  const f = fixture()
  try {
    await f.client.open(binding.presetId, binding.topicId)
    const manuscriptSelection = { objectId: 'object', topicId: binding.topicId, source: 'draft' as const, version: 0, draftRevision: 2,
      fileId: '1'.repeat(64), snapshotKey: '2'.repeat(64), sha256: '3'.repeat(64), start: 0, end: 3, quote: 'abc' }
    await expect(f.client.send(' ', undefined, [], { manuscriptSelection })).rejects.toThrow()
    await expect(f.client.send('ask', undefined, [], { manuscriptSelection: { ...manuscriptSelection, topicId: 'other' } })).rejects.toThrow()
    expect(f.requests.mock.calls.filter(([url]) => url.endsWith('/prompt'))).toHaveLength(0)
    await f.client.send('ask', undefined, [], { manuscriptSelection })
    expect(JSON.parse(String(f.requests.mock.calls.at(-1)![1].body))).toEqual({ text: 'ask', manuscriptSelection })
    f.emit('update', { ...snapshot, cursor: 9, capabilities: {} })
    await expect(f.client.send('ask', undefined, [], { manuscriptSelection })).rejects.toThrow()
    expect(f.requests.mock.calls.filter(([url]) => url.endsWith('/prompt'))).toHaveLength(1)
  } finally { f.client.dispose() }
})

it('degrades background object-decisions 403 without raising a session error banner', async () => {
  const f = fixture()
  try {
    f.queue.read.mockImplementationOnce(
      async () => new Response(JSON.stringify({ code: 'DECISION_FORBIDDEN', message: '请使用当前宿主工作台中的研究者会话' }), { status: 403 }),
    )
    await f.client.open(binding.presetId, binding.topicId)
    expect(f.failed).not.toHaveBeenCalled()
    expect(f.updates.at(-1)?.capabilities?.objectDecisions).toBe(false)
    expect(f.updates.at(-1)?.pendingTakeovers).toEqual([])
  } finally { f.client.dispose() }
})
