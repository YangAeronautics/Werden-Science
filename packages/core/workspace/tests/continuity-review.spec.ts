import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import { afterEach, expect, it, vi } from 'vitest'
import * as workspace from '../src/index.ts'

const cleanups: Array<() => Promise<void>> = []
afterEach(async () => {
  vi.restoreAllMocks()
  while (cleanups.length) await cleanups.pop()!()
})
async function setup() {
  const dataRoot = mkdtempSync(join(tmpdir(), 'ws-review-'))
  const ctx = new Context()
  const fiber = ctx.plugin(workspace, { dataRoot })
  cleanups.push(async () => {
    await fiber.dispose()
    expect(ctx.get('werdenWorkspace')).toBeUndefined()
    await ctx.fiber.dispose()
    rmSync(dataRoot, { recursive: true, force: true })
  })
  await fiber.await()
  const ws = ctx.werdenWorkspace
  for (const id of ['alpha','beta']) {
    ws.upsertTopic({ id, slug: id, title: id, phase: 'experimenting', updatedAt: 1 })
    ws.bindSessionTopic(`s-${id}`, id)
  }
  const question = { topicId: 'alpha', id: 'q', title: 'Q', code: 'Q1', what: 'what', why: 'why', how: 'how', progress: 'new' }
  ws.questionCanvas.upsertQuestion(question)
  const review = ws.continuityReview
  const input = {
    topicId: 'alpha', sourceSessionId: 's-alpha', opId: 'p', kind: 'milestone', title: 'private-title',
    before: 'start', after: 'end', rationale: 'private-rationale', next: 'verify',
    refs: [{kind:'question',questionId:'q',version:1}], sourceSeqs: [ws.latestEventSeq()],
  } as const
  const resolve = (confirmationId: string, opId = 'approve') => ({
    topicId: 'alpha', confirmationId, opId, decision: 'approve', expectedRevision: 1,
  } as const)
  return { ws, review, input, resolve, question, objects: ctx.werdenObjects }
}

it('atomically confirms and supersedes a version without exposing the proposal in facts', async () => {
  const { ws, review, input, resolve } = await setup()
  expect(review.sources('alpha', 1)).toEqual([{ seq: input.sourceSeqs[0], refs: input.refs }])
  expect(review.sources('beta', 10)).toEqual([])
  const pending = review.propose(input)
  expect(review.propose(input)).toEqual(pending)
  expect(() => review.propose({ ...input, next: 'changed' })).toThrowError(expect.objectContaining({ code: 'IDEMPOTENCY_CONFLICT' }))
  const command = resolve(pending.confirmationId)
  const confirmed = review.resolveOwner(command)
  expect(confirmed).toMatchObject({ confirmedBy: 'owner', revision: 2, status: 'confirmed' })
  expect(review.resolveOwner(command)).toEqual(confirmed)
  expect(() => review.resolveOwner({ ...command, opId:'new' })).toThrowError(expect.objectContaining({ code:'VERSION_CONFLICT' }))
  const events = ws.eventsSince(input.sourceSeqs[0])
  expect(events).toHaveLength(2)
  expect(JSON.stringify(events)).not.toContain('private-')
  expect(review.list('beta')).toEqual([])
  const replacement = review.propose({ ...input, opId:'p2', supersedesId: confirmed.confirmationId })
  review.resolveOwner(resolve(replacement.confirmationId, 'change'))
  expect(review.list('alpha').map(row => row.status)).toEqual(['confirmed','superseded'])
  expect(review.recent('alpha', 1)).toHaveLength(1)
})

it('rejects foreign scope, invented sources, stale question heads and expired approvals', async () => {
  const { ws, review, input, resolve, question } = await setup()
  expect(() => review.propose({ ...input, sourceSessionId: 's-beta' })).toThrowError(expect.objectContaining({ code: 'FORBIDDEN' }))
  expect(() => review.propose({ ...input, sourceSeqs:[999] })).toThrowError(expect.objectContaining({ code:'PROPOSAL_STALE' }))
  const pending = review.propose(input)
  const command = resolve(pending.confirmationId)
  expect(() => review.resolveOwner({ ...command, topicId:'beta' })).toThrowError(expect.objectContaining({ code:'PROPOSAL_NOT_FOUND' }))
  ws.questionCanvas.upsertQuestion({ ...question, progress: 'changed' })
  expect(review.list('alpha')[0]?.needsReview).toBe(true)
  expect(() => review.resolveOwner(command)).toThrowError(expect.objectContaining({ code:'PROPOSAL_STALE' }))
  vi.spyOn(Date,'now').mockReturnValue(pending.expiresAt)
  expect(() => review.resolveOwner(command)).toThrowError(expect.objectContaining({ code:'PROPOSAL_EXPIRED' }))
})

it('requires a real frozen candidate and marks its confirmed version stale after a new freeze', async () => {
  const { objects, review, input, resolve } = await setup()
  const { id } = await objects.create('idea', 'alpha')
  await objects.writeStructuredDoc(id, 'idea', {
    schemaVersion: 1, context: { goal: 'test', stage: 'diverging' },
    candidates: [{ id: 'candidate', title: 'test', lens: 'problem_vs_solution', originMode: 'problem_first',
      ifThenDraft: 'if', summary: 'test', status: 'shortlisted' }], scorecards: [], iterations: [], selected: [],
  }, 0)
  await objects.saveVersion(id, 1)
  const source = review.sources('alpha', 1)[0]!
  expect(source.refs).toEqual([{ kind: 'object', objectId: id, version: 1, candidateId: 'candidate' }])
  const data = { ...input, refs: source.refs, sourceSeqs: [source.seq] }
  expect(() => review.propose({ ...data, refs: [{ kind: 'object', objectId: id, version: 1, candidateId: 'fake' }] }))
    .toThrowError(expect.objectContaining({ code: 'PROPOSAL_STALE' }))
  const approved = review.resolveOwner(resolve(review.propose(data).confirmationId))
  expect(approved.needsReview).toBe(false)
  await objects.saveVersion(id, 2)
  expect(review.list('alpha')[0]).toEqual({ ...approved, needsReview: true })
})

it('rolls back event, receipt and pending record together, and rejection never confirms', async () => {
  const { ws, review, input, resolve } = await setup()
  const seq = ws.latestEventSeq()
  expect(() => ws.transaction(() => { review.propose(input); throw new Error('abort') })).toThrow('abort')
  expect(ws.latestEventSeq()).toBe(seq)
  expect(review.list('alpha')).toEqual([])
  const pending = review.propose(input)
  review.resolveOwner({ ...resolve(pending.confirmationId), decision: 'reject' })
  expect(review.recent('alpha', 2)).toEqual([])
  expect(review.list('alpha')[0]?.status).toBe('rejected')
})

it('replays once, resolves blockers, and keeps the last safe cursor on gaps', async () => {
  const { ws, review, input, resolve } = await setup()
  const scope = { topicId: input.topicId }
  const pending = review.propose(input)
  ws.appendEvent('session-status', { ...scope, sessionId:'s-alpha', status:'waiting_approval', summary:'private-raw' })
  const first = ws.continuity.apply(scope, ws.eventsSince(0))
  expect(first.pendingConfirmations).toHaveLength(1)
  expect(first.blockers).toHaveLength(1)
  expect(JSON.stringify(first)).not.toContain('private-raw')
  expect(ws.continuity.apply(scope, ws.eventsSince(0))).toEqual(first)
  review.resolveOwner(resolve(pending.confirmationId))
  ws.appendEvent('session-status', { ...scope, sessionId:'s-alpha', status:'completed' })
  const events = ws.eventsSince(first.asOfSeq)
  expect(ws.continuity.apply(scope, events.slice(1)).degraded).toContain('SEQ_GAP')
  expect(ws.continuity.latest(scope.topicId)).toEqual(first)
  const second = ws.continuity.apply(scope, events)
  expect(second.pendingConfirmations).toEqual([])
  expect(second.blockers).toEqual([])
})
