import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { Facts } from '../src/facts.ts'

let root: string
let db: Facts
let path: string
let notified: number[]
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'werden-facts-'))
  path = join(root, '.werden', 'werden.db')
  notified = []
  db = new Facts(path, event => notified.push(event.seq))
})
afterEach(() => { db.close(); rmSync(root, { recursive: true, force: true }) })
const op = { opId: 'assignment-1', kind: 'launch', payload: { task: 'research' } }
it('rolls back the assignment and its event together', () => {
  expect(() => db.transaction(() => { db.enqueue(op); throw Error('rollback') })).toThrow('rollback')
  expect(db.listOperations()).toEqual([])
  expect(db.eventsSince(0)).toEqual([])
  expect(notified).toEqual([])
})
it('resumes committed pending work but quarantines uncertain host admissions', () => {
  db.enqueue(op); db.enqueue(op)
  db.enqueue({ ...op, opId: 'not-yet-sent' })
  db.transition(op.opId, 'pending', 'dispatching')
  const cursor = db.latestEventSeq()
  expect(() => new Facts(path, () => {})).toThrow('Another writer')
  db.close(); db = new Facts(path, () => {})
  expect(db.getOperation(op.opId)?.status).toBe('needs-confirmation')
  expect(db.getOperation('not-yet-sent')?.status).toBe('pending')
  expect(db.eventsSince(cursor).map(e => e.type)).toEqual(['operation-transitioned'])
  expect(() => db.enqueue({ ...op, payload: { different: true } })).toThrow('other input')
})
it('coalesces high-frequency rows into one ordered commit and flushes before ordinary events', async () => {
  db.appendBatchedEvent('session-delta', { text: 'a' })
  db.appendBatchedEvent('session-delta', { text: 'b' })
  // Not visible until its own tick or an ordering barrier.
  expect(db.eventsSince(0)).toEqual([])
  const ordinary = db.appendEvent('session-stream-end', { attemptId: 'a' })
  expect(db.eventsSince(0).map(e => [e.seq, e.type])).toEqual([
    [1, 'session-delta'], [2, 'session-delta'], [ordinary.seq, 'session-stream-end'],
  ])
  expect(notified).toEqual([1, 2, ordinary.seq])
  db.appendBatchedEvent('session-delta', { text: 'c' })
  await new Promise<void>(resolve => { setTimeout(resolve, 40) })
  expect(db.eventsSince(3).map(e => e.payload)).toEqual([{ text: 'c' }])
  expect(notified).toEqual([1, 2, ordinary.seq, 4])
})
it('flushes buffered stream rows on close instead of dropping them', () => {
  db.appendBatchedEvent('session-delta', { text: 'a' })
  db.close()
  db = new Facts(path, () => {})
  expect(db.eventsSince(0)).toEqual([{ seq: 1, type: 'session-delta', payload: { text: 'a' } }])
})
it('delays retries only when the first admission definitely failed', () => {
  db.enqueue(op); db.transition(op.opId, 'pending', 'dispatching')
  const start = Date.now()
  const retried = db.transition(op.opId, 'dispatching', 'pending')
  expect(retried.nextAttemptAt).toBeGreaterThanOrEqual(start + 1000)
  expect(() => db.transition(op.opId, 'pending', 'dispatching')).toThrow('not eligible')
})
it('allows independent specialist sessions in one topic but only one topic supervisor', () => {
  db.upsertTopic({ id:'t', slug:'topic', title:'Topic', phase:'surveying', updatedAt:1 })
  const base = { topicId:'t',title:'Test',presetId:'werden-literature' }
  db.bindSession({ ...base,sessionId:'a' }); db.bindSession({ ...base,sessionId:'b' })
  db.bindSession({ ...base,sessionId:'s',presetId:'werden-supervisor' })
  expect(() => db.bindSession({ ...base,sessionId:'s2',presetId:'werden-supervisor' })).toThrow()
  expect(() => db.bindSession({ ...base,sessionId:'a',presetId:'werden-supervisor' })).toThrow('cannot change')
})
