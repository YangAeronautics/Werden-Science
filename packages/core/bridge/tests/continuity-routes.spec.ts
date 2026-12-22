import type { WerdenWorkspaceService } from '@werden-science/dsh-workspace'
import { expect, it, vi } from 'vitest'
import { continuityRoute } from '../src/continuity-routes.ts'

const root = 'topics/t%3A1/continuity'
const resolve = `${root}/confirmations/c%3A1/resolve`
const input = { opId: 'action-1', decision: 'approve', expectedRevision: 1 }

function fixture() {
  const items = ['pending_confirmation', 'confirmed', 'rejected', 'superseded'].map(status => ({ status }))
  const list = vi.fn(() => items)
  const resolveOwner = vi.fn(() => items[1])
  const ws = { continuityReview: { list, resolveOwner } } as unknown as WerdenWorkspaceService
  const controller = new AbortController()
  const read = vi.fn(async (): Promise<unknown> => input)
  const call = (route = resolve, method = 'POST') => continuityRoute(ws, route, method, controller.signal, read)
  return { items, list, resolveOwner, controller, read, call }
}

it('scopes pending and historical views to the decoded topic without requesting a decision', async () => {
  const f = fixture()
  expect(await f.call(`${root}/pending`, 'GET')).toEqual({ items: [f.items[0]] })
  expect(await f.call(`${root}/reviews`, 'GET')).toEqual({ items: f.items })
  expect(f.list.mock.calls).toEqual([['t:1'], ['t:1']])
  expect(f.resolveOwner).not.toHaveBeenCalled()
  expect(f.read).not.toHaveBeenCalled()
})

it.each(['approve', 'reject'])('passes explicit %s with only route scope and command fields', async decision => {
  const f = fixture()
  f.read.mockResolvedValue({ ...input, decision })
  const result = { status: decision === 'approve' ? 'confirmed' : 'rejected' }
  f.resolveOwner.mockReturnValue(result)
  expect(await f.call()).toEqual(result)
  expect(f.resolveOwner.mock.calls).toEqual([[{ ...input, decision, topicId: 't:1', confirmationId: 'c:1' }]])
})

it('rejects injected scope, authority, missing decisions and unsafe revisions before writing', async () => {
  const f = fixture()
  for (const data of [
    null, [], {}, { opId: 'x', expectedRevision: 1 }, { ...input, decision: 'auto' },
    { ...input, topicId: 'other' }, { ...input, confirmationId: 'other' },
    { ...input, actor: 'owner' }, { ...input, confirmedBy: 'owner' }, { ...input, opId: ' ' },
    ...[0, -1, 1.5, '1', Number.MAX_SAFE_INTEGER + 1].map(expectedRevision => ({ ...input, expectedRevision })),
  ]) {
    f.read.mockResolvedValueOnce(data)
    await expect(f.call()).rejects.toMatchObject({ status: 400, code: 'INVALID_ARGS' })
  }
  expect(f.resolveOwner).not.toHaveBeenCalled()
})

it('does not read bodies on invalid scopes or unsupported routes', async () => {
  const f = fixture()
  for (const segment of ['%', '%2F', '%5C', '%00', '..', '%20']) {
    await expect(f.call(resolve.replace('c%3A1', segment))).rejects.toMatchObject({ status: 400 })
  }
  await expect(f.call(resolve, 'GET')).rejects.toMatchObject({ status: 404 })
  await expect(f.call(`${root}/pending`)).rejects.toMatchObject({ status: 404 })
  await expect(f.call(`${root}/propose`)).rejects.toMatchObject({ status: 404 })
  expect(f.read).not.toHaveBeenCalled()
  expect(f.resolveOwner).not.toHaveBeenCalled()
})

it('honors cancellation before reads and again after asynchronous body decoding', async () => {
  const f = fixture()
  f.read.mockImplementationOnce(async () => { f.controller.abort(); return input })
  await expect(f.call()).rejects.toBe(f.controller.signal.reason)
  await expect(f.call(`${root}/pending`, 'GET')).rejects.toBe(f.controller.signal.reason)
  expect(f.list).not.toHaveBeenCalled()
  expect(f.resolveOwner).not.toHaveBeenCalled()
})

it('maps conflicts and access failures without leaking storage details', async () => {
  const f = fixture()
  for (const [code, status] of Object.entries({
    INVALID_ARGS: 400, FORBIDDEN: 403, UNKNOWN_TOPIC: 404, PROPOSAL_NOT_FOUND: 404,
    PROPOSAL_EXPIRED: 410, PROPOSAL_STALE: 409, VERSION_CONFLICT: 409, IDEMPOTENCY_CONFLICT: 409,
  })) {
    const cause = Object.assign(new Error('private rationale'), { code })
    f.resolveOwner.mockImplementationOnce(() => { throw cause })
    await expect(f.call()).rejects.toMatchObject({ status, code, cause, message: expect.not.stringContaining('private') })
  }
  f.list.mockImplementationOnce(() => { throw new Error('private path') })
  await expect(f.call(`${root}/reviews`, 'GET')).rejects.toMatchObject({
    status: 500, code: 'CONTINUITY_REVIEW_FAILED', message: expect.not.stringContaining('private'),
  })
  const abort = new DOMException('aborted', 'AbortError')
  f.list.mockImplementationOnce(() => { throw abort })
  await expect(f.call(`${root}/reviews`, 'GET')).rejects.toBe(abort)
})
