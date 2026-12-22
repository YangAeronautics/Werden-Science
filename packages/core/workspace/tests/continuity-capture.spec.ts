import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { DatabaseSync } from 'node:sqlite'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import { afterEach, expect, it } from 'vitest'
import * as workspace from '../src/index.ts'

const cleanups: Array<() => Promise<void>> = []
afterEach(async () => { while (cleanups.length) await cleanups.pop()!() })
async function fixture() {
  const dataRoot = mkdtempSync(join(tmpdir(), 'capture-'))
  const ctx = new Context()
  let fiber = ctx.plugin(workspace, { dataRoot })
  cleanups.push(async () => {
    await fiber.dispose()
    expect(ctx.get('werdenWorkspace')).toBeUndefined()
    await ctx.fiber.dispose()
    rmSync(dataRoot, { recursive: true, force: true })
  })
  await fiber.await()
  const ws = ctx.werdenWorkspace
  const topic = { id:'a', slug:'alpha', title:'Alpha', phase:'ideating', updatedAt:1 } as const
  ws.upsertTopic(topic)
  ws.upsertTopic({ ...topic, id:'b', slug:'beta' })
  ws.bindSessionTopic('supervisor-a','a')
  ws.bindSessionTopic('supervisor-b','b')
  const turn = (hostSeq: number) => {
    const sessionId = 'supervisor-a'
    const { seq } = ws.appendEvent('session-message', { sessionId, hostSeq, eventType:'turn/end' })
    return { topicId:'a', hostSeq, sessionId, sourceSeq:seq }
  }
  const reopen = async (legacy = false) => {
    const path = ctx.werdenWorkspace.pathFor('database')
    await fiber.dispose()
    if (legacy) {
      const db = new DatabaseSync(path)
      try { db.exec('DROP TABLE continuity_capture_cursor; DROP TABLE continuity_clues; DROP TABLE continuity_background') }
      finally { db.close() }
    }
    fiber = ctx.plugin(workspace, { dataRoot })
    await fiber.await()
    return ctx.werdenWorkspace.continuityCapture
  }
  return { ws, capture: ws.continuityCapture, topic, turn, reopen }
}

it('starts an upgrade at the existing high water mark and keeps the cursor on restart', async () => {
  const { turn, reopen } = await fixture()
  const source = turn(31)
  const migrated = await reopen(true)
  expect(migrated.cursor()).toBe(source.sourceSeq)
  expect(migrated.read('a').clues).toEqual([])
  expect((await reopen()).cursor()).toBe(source.sourceSeq)
})

it('deduplicates turn pointers across restart and keeps dismissals private and final', async () => {
  const { ws, capture, turn, reopen } = await fixture()
  const source = turn(8), input = { ...source, summary:'Tentative pivot' }
  const clue = capture.record(input)
  expect(capture.record(input)).toEqual(clue)
  capture.advance(source.sourceSeq)
  capture.advance(0)
  expect(() => capture.advance(source.sourceSeq + 1)).toThrow()
  expect(ws.latestEventSeq()).toBe(source.sourceSeq)
  expect(JSON.stringify(ws.eventsSince(0))).not.toContain(input.summary)
  const next = await reopen()
  expect(next.cursor()).toBe(source.sourceSeq)
  expect(next.read('a').clues).toEqual([clue])
  expect(next.read('b').clues).toEqual([])
  const dismiss = { topicId:'a', sourceSessionId:'supervisor-a', clueId:clue.clueId, expectedRevision:1 }
  expect(() => next.dismiss({ ...dismiss, sourceSessionId:'supervisor-b' })).toThrow()
  expect(() => next.dismiss({ ...dismiss, expectedRevision:2 })).toThrow()
  next.dismiss(dismiss)
  expect(next.seen('a',source.sessionId,8)).toBe(true)
  next.record(input)
  expect(next.read('a').clues).toEqual([])
})

it('checks the real topic, exact durable host sequence, stable failure code and archived binding', async () => {
  const { ws, capture, turn } = await fixture()
  const input = { ...turn(4), summary:'unverified' }
  expect(() => capture.record({ ...input, topicId:'b' })).toThrow()
  expect(() => capture.record({ ...input, hostSeq:3 })).toThrow()
  expect(() => capture.record({ ...input, sourceSeq:1 })).toThrow()
  expect(() => capture.record({ ...input, summary:'line\nline' })).toThrow()
  expect(() => capture.fail({ ...input, reason:'private details' })).toThrow()
  capture.fail({ ...input, reason:'MODEL_ABSENT' })
  expect(capture.read('a')).toEqual({ clues:[], degraded:true, reason:'MODEL_ABSENT' })
  const source = turn(6)
  ws.archiveBinding('supervisor-a', ws.getBinding('supervisor-a')!.revision!)
  expect(() => capture.record({ ...source, summary:'stale' })).toThrow()
})

it('keeps oral background provisional, rejects late results, ignores routine updates and never emits a cache event', async () => {
  const { ws, capture, topic, turn } = await fixture()
  expect(capture.backgroundInput('a')).toBeUndefined()
  const seed = { ...turn(2), summary:'oral goal' }
  const oral = capture.backgroundInput('a',seed)!
  expect(() => capture.backgroundInput('b',seed)).toThrow()
  expect(capture.saveBackground({ topicId:'a', fingerprint:oral.fingerprint, seed, summary:'tentative' })).toBe(true)
  expect(capture.read('a').background).toMatchObject({ provisional:true, summary:'tentative', source:{hostSeq:2} })
  expect(capture.read('b').background).toBeUndefined()
  expect(capture.backgroundInput('a',seed)).toBeUndefined()
  ws.upsertTopic({ ...topic, summary:'official' })
  expect(capture.read('a').background).toBeUndefined()
  expect(capture.saveBackground({ topicId:'a', fingerprint:oral.fingerprint, seed, summary:'stale' })).toBe(false)
  const fingerprint = capture.backgroundInput('a')!.fingerprint
  const seq = ws.latestEventSeq()
  expect(capture.saveBackground({ topicId:'a', fingerprint, summary:'fallback', reason:'NO_MODEL' })).toBe(true)
  expect(ws.latestEventSeq()).toBe(seq)
  ws.upsertTopic({ ...topic, summary:'official', updatedAt:9 })
  expect(capture.backgroundInput('a')).toBeUndefined()
  expect(capture.read('a')).toMatchObject({ background:{ provisional:false }, degraded:true, reason:'NO_MODEL' })
})

it('retries a degraded oral digest only for a newer explicit introduction', async () => {
  const { capture, turn } = await fixture()
  const seed = { ...turn(3), summary:'first introduction' }
  const fingerprint = capture.backgroundInput('a', seed)!.fingerprint
  capture.saveBackground({ topicId:'a', fingerprint, seed, summary:'fallback', reason:'NO_MODEL' })
  expect(capture.backgroundInput('a')).toBeUndefined()
  expect(capture.backgroundInput('a', seed)).toBeUndefined()
  expect(capture.backgroundInput('a', { ...turn(3), summary:'repeat' })).toBeUndefined()
  const newer = { ...turn(5), summary:'new introduction' }
  expect(capture.backgroundInput('a', newer)?.text).toContain(newer.summary)
  expect(capture.saveBackground({ topicId:'a', fingerprint, seed:newer, summary:'recovered' })).toBe(true)
  expect(capture.read('a')).toMatchObject({ degraded:false, background:{ summary:'recovered', provisional:true } })
})

it('links once only after independent version validation; only confirmed decisions invalidate background', async () => {
  const { ws, topic, capture, turn } = await fixture()
  ws.upsertTopic({ ...topic, summary:'baseline' })
  const fingerprint = capture.backgroundInput('a')!.fingerprint
  capture.saveBackground({ topicId:'a', fingerprint, summary:'baseline' })
  const clue = capture.record({ ...turn(3), summary:'possible shift' })
  const review = ws.continuityReview
  const proposal = { topicId:'a', sourceSessionId:'supervisor-a', clueId:clue.clueId, kind:'decision', opId:'decision',
    title:'goal', before:'A', after:'B', rationale:'reason', next:'check', refs:[{kind:'question', questionId:'q', version:1}] } as const
  expect(() => review.propose({ ...proposal, sourceSeqs:[clue.sourceSeq] })).toThrow()
  expect(capture.read('a').clues).toEqual([clue])
  ws.questionCanvas.upsertQuestion({ topicId:'a', id:'q', title:'Q', code:'Q', what:'Q', why:'why', how:'how', progress:'new' })
  const input = { ...proposal, sourceSeqs:[ws.latestEventSeq()] }
  expect(() => ws.transaction(() => { review.propose(input); throw new Error('rollback') })).toThrow('rollback')
  expect(capture.read('a').clues).toEqual([clue])
  const pending = review.propose(input)
  expect(review.propose(input)).toEqual(pending)
  expect(capture.read('a').clues).toEqual([])
  expect(capture.backgroundInput('a')).toBeUndefined()
  review.resolveOwner({ topicId:'a', opId:'approve', decision:'approve', confirmationId:pending.confirmationId, expectedRevision:1 })
  expect(capture.backgroundInput('a')?.text).toContain('B')
})
