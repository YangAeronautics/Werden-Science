import { mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it } from 'vitest'
import { AnalysisLedger, type AnalysisCandidate, type AnalysisReview, type AnalysisWindow, type BeginReviewInput } from '../src/analysis/ledger.ts'
import { TelemetryStore } from '../src/telemetry-store.ts'

const directories: string[] = []
const connections = new Set<DatabaseSync>()
const storeHandles: TelemetryStore[] = []
const now = (day = 1) => new Date(Date.UTC(2026, 0, day))

function fixture() {
  const root = realpathSync.native(mkdtempSync(join(tmpdir(), 'analysis-ledger-')))
  directories.push(root)
  const store = new TelemetryStore(root)
  storeHandles.push(store)
  function open() {
    const db = new DatabaseSync(join(root, 'telemetry.db'))
    connections.add(db)
    return { db, ledger: new AnalysisLedger(db), close() { db.close(); connections.delete(db) } }
  }
  function trace(sessionId: string, rootSessionId = sessionId, topicId: string | null = 'topic-1', steps = 20) {
    return store.persist({ sessionId, rootSessionId, topicId, depth: sessionId === rootSessionId ? 0 : 1,
      presetId: 'research', createdAt: now().toISOString(),
      steps: Array.from({ length: steps }, (_, index) => ({ key: `step-${index + 1}`, kind: 'tool_result', summary: `result ${index + 1}` })) })
  }
  return { ...open(), open, trace, store }
}

function window(traceId: string, afterStep = 0, throughStep = 20): AnalysisWindow {
  return { traceId, afterStep, throughStep }
}
function review(ledger: AnalysisLedger, windows: AnalysisWindow[], patch: Partial<BeginReviewInput> = {}): AnalysisReview {
  const result = ledger.beginReview({ scopeKind: 'macro', model: 'explicit-test-model', dailyLimit: 20, now: now(), windows, ...patch })
  if (!result.ok) throw new Error(`Fixture failed to start review: ${result.reason}`)
  return result.review
}
function candidate(traceId: string, stepNo = 1, patch: Partial<AnalysisCandidate> = {}): AnalysisCandidate {
  return { targetKind: 'tool', targetKey: 'retrieve', actionKind: 'improve', title: 'Improve retrieval',
    summary: 'The current contract is ambiguous.', rationale: 'The steps demonstrate where input is ambiguous.',
    confidence: 0.85, evidence: [{ traceId, stepNo }], ...patch }
}
function evidence(traceId: string, start: number, length: number) {
  return Array.from({ length }, (_, index) => ({ traceId, stepNo: start + index }))
}

afterEach(() => {
  for (const db of connections) db.close()
  connections.clear()
  for (const handle of storeHandles.splice(0).reverse()) handle.close()
  for (const root of directories.splice(0)) rmSync(root, { recursive: true, force: true })
})

describe('analysis ledger reviews', () => {
  it('checks model, root, and actual step grants before reserving a daily call', () => {
    const { ledger, trace } = fixture()
    const a = trace('a')
    const b = trace('b', 'a')
    const c = trace('c')
    const input = { scopeKind: 'micro' as const, rootSessionId: 'a', model: 'test', dailyLimit: 1, now: now() }
    expect(ledger.beginReview({ ...input, model: undefined, windows: [window(a)] })).toEqual({ ok: false, reason: 'no-model' })
    for (const windows of [[], [window(c)], [window(b, 0, 21)], [window(a), window(a)], [window(a, 5, 5)]]) {
      expect(ledger.beginReview({ ...input, windows })).toEqual({ ok: false, reason: 'invalid-window' })
    }
    expect(ledger.getDailyBudget(now()).calls).toBe(0)
    const running = review(ledger, [window(a), window(b)], input)
    expect(ledger.getReview(running.reviewId)).toMatchObject({ status: 'running', windows: expect.arrayContaining([window(a), window(b)]) })
    expect(ledger.beginReview({ ...input, windows: [window(a)] })).toEqual({ ok: false, reason: 'busy' })
    expect(ledger.isTraceReferenced(a)).toBe(true)
    expect(ledger.interruptReview(running.reviewId, now())).toBe(true)
    expect(ledger.isTraceReferenced(a)).toBe(false)
    expect(ledger.beginReview({ ...input, windows: [window(a)] })).toEqual({ ok: false, reason: 'budget' })
  })

  it('persists admission charges and interrupts abandoned work without accepting late callbacks', () => {
    const first = fixture()
    const traceId = first.trace('a')
    const running = review(first.ledger, [window(traceId)], { scopeKind: 'micro', rootSessionId: 'a' })
    first.close()
    const { ledger } = first.open()
    expect(ledger.getDailyBudget(now())).toEqual({ utcDay: '2026-01-01', calls: 1 })
    expect(ledger.interruptRunningReviews(now(2))).toBe(1)
    expect(ledger.interruptRunningReviews(now(2))).toBe(0)
    expect(ledger.completeReview(running.reviewId, [candidate(traceId)], { now: now(2) })).toBeNull()
    expect(ledger.failReview(running.reviewId, 'LATE_FAILURE', now(2))).toBe(false)
    expect(ledger.getReview(running.reviewId)).toMatchObject({ status: 'interrupted', endedAt: now(2).toISOString(), tokenCost: null })
    expect(ledger.getReviewState('a')).toMatchObject({ consecutiveFailures: 0, lastReviewedAt: null, reviewedThrough: {} })
    expect(ledger.listOpenSuggestions(20, now(2))).toEqual([])
    review(ledger, [window(traceId)], { dailyLimit: 1, now: now(2) })
    expect(ledger.getDailyBudget(now(2)).calls).toBe(1)
  })

  it('pauses after three failures, survives reopening, resets, and advances only successful micro watermarks', () => {
    const first = fixture()
    const traceId = first.trace('a')
    const micro = { scopeKind: 'micro' as const, rootSessionId: 'a', model: 'test', dailyLimit: 10, now: now() }
    for (let index = 0; index < 3; index++) {
      const running = review(first.ledger, [window(traceId, 0, 5)], micro)
      expect(first.ledger.failReview(running.reviewId, index === 0 ? 'Bearer fixture-secret' : 'MODEL_TIMEOUT', now())).toBe(true)
      expect(first.ledger.getReview(running.reviewId)?.errorCode).toBe(index === 0 ? 'INSIGHTS_ANALYSIS_FAILED' : 'MODEL_TIMEOUT')
      expect(first.ledger.failReview(running.reviewId, 'DUPLICATE', now())).toBe(false)
    }
    first.close()
    const { ledger } = first.open()
    expect(ledger.beginReview({ ...micro, windows: [window(traceId)] })).toEqual({ ok: false, reason: 'paused' })
    expect(ledger.getReviewState('a')).toMatchObject({ paused: true, consecutiveFailures: 3, reviewedThrough: {} })
    expect(ledger.resetReviewFailures('a')).toBe(true)
    expect(ledger.resetReviewFailures('a')).toBe(false)
    const failed = review(ledger, [window(traceId, 0, 5)], micro)
    ledger.failReview(failed.reviewId, 'MODEL_TIMEOUT', now())
    const completed = review(ledger, [window(traceId, 0, 5)], micro)
    expect(ledger.completeReview(completed.reviewId, [], { now: now(), tokenCost: 22 })).toEqual({ accepted: [], rejected: 0 })
    expect(ledger.getReview(completed.reviewId)).toMatchObject({ status: 'completed', tokenCost: 22 })
    expect(ledger.getReviewState('a')).toMatchObject({ consecutiveFailures: 0, lastReviewedAt: now().toISOString(), reviewedThrough: { [traceId]: 5 } })
    expect(ledger.beginReview({ ...micro, windows: [window(traceId, 4, 7)] })).toEqual({ ok: false, reason: 'invalid-window' })
    review(ledger, [window(traceId, 5, 7)], micro)
  })
})

describe('prepared analysis work', () => {
  const prepared = { draft: { kind: 'skill', content: 'A reviewed draft' }, base: null,
    backtest: { status: 'complete', cases: [{ passed: true, score: 1 }] } }

  it('atomically moves from prepared to adopted and retains the rollback receipt across reopen', () => {
    const first = fixture()
    const a = first.trace('a')
    const running = review(first.ledger, [window(a)])
    const [item, unrelated] = first.ledger.completeReview(running.reviewId,
      [candidate(a, 1, { targetKind: 'skill' }), candidate(a, 2, { targetKind: 'preset' })], { now: now() })!.accepted
    const id = item!.suggestionId
    const receipt = { beforeHash: null, afterHash: 'changed' }
    expect(first.ledger.markRolledBack(id, now())).toBe(false)
    expect(first.ledger.saveReceipt(id, receipt, now())).toBe(false)
    expect(first.ledger.markSuggestion(id, 'pending', 'adopted', now())).toBe(false)
    expect(first.ledger.savePrepared(id, prepared, now())).toBe(true)
    expect(first.ledger.savePrepared(id, { ...prepared, draft: 'different' }, now())).toBe(false)
    expect(first.ledger.getWork(id)).toEqual(prepared)
    expect(first.ledger.getWork(unrelated!.suggestionId)).toBeUndefined()
    first.close()
    const { ledger } = first.open()
    expect(ledger.getSuggestion(id, now())?.status).toBe('in_review')
    expect(ledger.saveReceipt(id, receipt, now())).toBe(true)
    expect(ledger.saveReceipt(id, { afterHash: 'other' }, now())).toBe(false)
    expect(ledger.markRolledBack(id, now(2))).toBe(true)
    expect(ledger.markRolledBack(id, now(2))).toBe(false)
    const reopened = first.open()
    expect(reopened.ledger.getWork(id)).toEqual({ ...prepared, receipt, rolledBack: true })
    expect(reopened.ledger.getSuggestion(id, now(2))?.status).toBe('adopted')
  })

  it('rejects structurally invalid, oversized, and expired writes without changing state', () => {
    const { ledger, trace } = fixture()
    const a = trace('a')
    const running = review(ledger, [window(a)])
    const id = ledger.completeReview(running.reviewId, [candidate(a)], { now: now() })!.accepted[0]!.suggestionId
    const cycle: Record<string, unknown> = {}
    cycle.self = cycle
    let invoked = false
    const getter = { get malicious() { invoked = true; return 'discard' } }
    const proxy = new Proxy({}, { ownKeys() { invoked = true; return [] } })
    for (const draft of [NaN, undefined, new Date(), 1n, cycle, getter, proxy, Array(1), '界'.repeat(180_000),
      Array.from({ length: 32_769 }, () => null)]) {
      expect(ledger.savePrepared(id, { ...prepared, draft }, now())).toBe(false)
    }
    expect(invoked).toBe(false)
    expect(ledger.getSuggestion(id, now())?.status).toBe('pending')
    expect(ledger.savePrepared(id, prepared, now(33))).toBe(false)
    expect(ledger.getWork(id)).toBeUndefined()
    expect(ledger.savePrepared(id, prepared, now())).toBe(true)
    expect(ledger.saveReceipt(id, { timestamp: Infinity }, now())).toBe(false)
    expect(ledger.saveReceipt(id, {}, now(33))).toBe(false)
    expect(ledger.getWork(id)).toEqual(prepared)
    expect(ledger.getSuggestion(id, now())?.status).toBe('in_review')
  })

  it('shares five-credit drafting reservations with one-credit reviews across reopen and UTC rollover', () => {
    const first = fixture()
    const a = first.trace('a')
    expect(first.ledger.reserveDraftBudget(4, now())).toBe(false)
    expect(first.ledger.getDailyBudget(now()).calls).toBe(0)
    expect(first.ledger.reserveDraftBudget(6, now())).toBe(true)
    const running = review(first.ledger, [window(a)], { dailyLimit: 6 })
    first.ledger.failReview(running.reviewId, 'MODEL_FAILED', now())
    first.close()
    const { ledger } = first.open()
    expect(ledger.reserveDraftBudget(6, now())).toBe(false)
    expect(ledger.getDailyBudget(now()).calls).toBe(6)
    expect(ledger.reserveDraftBudget(5, now(2))).toBe(true)
    expect(ledger.getDailyBudget(now(2)).calls).toBe(5)
  })
})

describe('analysis ledger suggestions', () => {
  it('requires all evidence to exist inside the persisted grant and supports all four target kinds', () => {
    const { db, ledger, trace } = fixture()
    const a = trace('a')
    const b = trace('b')
    const running = review(ledger, [window(a, 1, 5)])
    // Simulate an absent step inside the granted range so existence is tested separately from bounds.
    db.prepare('DELETE FROM trace_steps WHERE trace_id=? AND step_no=?').run(a, 3)
    const result = ledger.completeReview(running.reviewId, [candidate(a, 1), candidate(a, 6), candidate(b), candidate(a, 3),
      candidate(a, 2, { confidence: 0.71 }), candidate(a, 2, { evidence: [] }), { unrelated: true },
      candidate(a, 2, { evidence: [{ traceId: a, stepNo: 2 }, { traceId: b, stepNo: 2 }] }),
      ...(['skill', 'preset', 'tool', 'plugin_design'] as const).map(targetKind => candidate(a, 2, { targetKind,
        rationale: 'Observed Bearer fixture-secret', baseFingerprint: 'sha256:current',
        evidence: [{ traceId: a, stepNo: 2, note: 'Repeated' }] })),
    ], { now: now() })!
    expect(result.rejected).toBe(8)
    expect(result.accepted.map(item => item.targetKind)).toEqual(['skill', 'preset', 'tool', 'plugin_design'])
    expect(result.accepted.every(item => item.evidenceTier === 'one_off_candidate')).toBe(true)
    expect(ledger.getSuggestion(result.accepted[0]!.suggestionId, now())).toMatchObject({ baseFingerprint: 'sha256:current',
      rationale: 'Observed [REDACTED:BEARER_CREDENTIAL]', evidence: [{ traceId: a, stepNo: 2, note: 'Repeated' }] })
    expect(ledger.getSuggestion(result.accepted[0]!.suggestionId, now())).not.toHaveProperty('windows')
  })

  it('merges unique evidence, upgrades deterministic tiers, and freezes text after drafting', () => {
    const { ledger, trace } = fixture()
    const a = trace('a')
    const b = trace('b', 'b', 'topic-2')
    const first = review(ledger, [window(a, 0, 10)])
    const item = ledger.completeReview(first.reviewId, [candidate(a, 1, { evidence: evidence(a, 1, 10), summary: 'Original' })], { now: now() })!.accepted[0]!
    const next = review(ledger, [window(a, 0, 12), window(b)], { now: now(2) })
    const merged = ledger.completeReview(next.reviewId, [candidate(a, 1, { evidence: [...evidence(a, 1, 12), ...evidence(b, 1, 3)], confidence: 0.8, summary: 'Lower confidence' })], { now: now(2) })!.accepted[0]!
    expect(merged).toMatchObject({ suggestionId: item.suggestionId, evidenceTier: 'reusable_pattern', confidence: 0.85, summary: 'Original' })
    expect(merged.evidence).toHaveLength(15)
    const higher = review(ledger, [window(b)], { now: now(3) })
    ledger.completeReview(higher.reviewId, [candidate(b, 4, { confidence: 0.92, summary: 'Refined' })], { now: now(3) })
    expect(ledger.markSuggestion(item.suggestionId, 'in_review', 'exported', now(3))).toBe(false)
    expect(ledger.markSuggestion(item.suggestionId, 'pending', 'drafting', now(3))).toBe(true)
    const afterDraft = review(ledger, [window(b)], { now: now(4) })
    const frozen = ledger.completeReview(afterDraft.reviewId, [candidate(b, 5, { confidence: 1, summary: 'Should stay frozen' })], { now: now(4) })!.accepted[0]!
    expect(frozen).toMatchObject({ summary: 'Refined', confidence: 0.92, status: 'drafting' })
    expect(frozen.evidence).toHaveLength(17)
  })

  it('counts independent windows rather than overlapping windows for reusable tier', () => {
    const { ledger, trace } = fixture()
    const a = trace('a')
    const one = review(ledger, [window(a, 0, 10)])
    ledger.completeReview(one.reviewId, [candidate(a, 1, { evidence: evidence(a, 1, 10) })], { now: now() })
    const two = review(ledger, [window(a, 5, 15)])
    const merged = ledger.completeReview(two.reviewId, [candidate(a, 6, { evidence: evidence(a, 6, 10) })], { now: now() })!.accepted[0]!
    expect(merged).toMatchObject({ evidenceTier: 'needs_judgment' })
    const disjoint = trace('disjoint')
    const fresh = review(ledger, [window(disjoint, 0, 5)])
    ledger.completeReview(fresh.reviewId, [candidate(disjoint, 1, { targetKey: 'another', evidence: evidence(disjoint, 1, 5) })], { now: now() })
    for (let start = 5; start < 15; start += 5) {
      const next = review(ledger, [window(disjoint, start, start + 5)])
      const item = ledger.completeReview(next.reviewId, [candidate(disjoint, start + 1, { targetKey: 'another', evidence: evidence(disjoint, start + 1, 5) })], { now: now() })!.accepted[0]!
      expect(item.evidenceTier).toBe(start === 5 ? 'needs_judgment' : 'reusable_pattern')
    }
  })

  it('enforces per-root caps, dismissal clocks, expiration, and fingerprint fences', () => {
    const { ledger, trace } = fixture()
    const a = trace('a')
    const b = trace('b')
    const first = review(ledger, [window(a, 0, 1)], { scopeKind: 'micro', rootSessionId: 'a' })
    const added = ledger.completeReview(first.reviewId, Array.from({ length: 4 }, (_, index) =>
      candidate(a, 1, { targetKey: `tool-${index}`, baseFingerprint: 'old-hash' })), { now: now() })!
    expect(added.accepted).toHaveLength(3)
    expect(added.rejected).toBe(1)
    const id = added.accepted[0]!.suggestionId
    expect(ledger.dismissSuggestion(id, now())).toBe(true)
    const sameEarly = review(ledger, [window(a, 1, 2)], { scopeKind: 'micro', rootSessionId: 'a' })
    expect(ledger.completeReview(sameEarly.reviewId, [candidate(a, 2, { targetKey: 'tool-0' })], { now: now() })!.rejected).toBe(1)
    const cross = review(ledger, [window(b, 0, 1)], { scopeKind: 'micro', rootSessionId: 'b', now: now(2) })
    expect(ledger.completeReview(cross.reviewId, [candidate(b, 1, { targetKey: 'tool-0' })], { now: now(2) })!.rejected).toBe(1)
    const same = review(ledger, [window(a, 2, 3)], { scopeKind: 'micro', rootSessionId: 'a', now: now(2) })
    expect(ledger.completeReview(same.reviewId, [candidate(a, 3, { targetKey: 'tool-0' })], { now: now(2) })!.accepted).toHaveLength(1)
    expect(ledger.markStale('tool', 'tool-1', 'old-hash', now(2))).toBe(0)
    expect(ledger.markStale('tool', 'tool-1', 'new-hash', now(2))).toBe(1)
    expect(ledger.listSuggestions({ status: 'stale', now: now(2) })).toHaveLength(1)
    expect(ledger.listSuggestions({ status: 'expired', now: now(33) })).toHaveLength(2)
    expect(ledger.listOpenSuggestions(20, now(33))).toEqual([])
    expect(ledger.listSuggestions({ status: 'dismissed', now: now(33) })).toHaveLength(1)
  })

  it('revokes cited and uncited dependent text on explicit deletion and clears atomically without refunding budget', () => {
    const { db, ledger, trace } = fixture()
    const a = trace('a')
    const b = trace('b')
    const running = review(ledger, [window(a), window(b)])
    const item = ledger.completeReview(running.reviewId, [candidate(a)], { now: now() })!.accepted[0]!
    const prepared = { draft: 'Derived draft', base: null, backtest: { status: 'complete' } }
    expect(ledger.savePrepared(item.suggestionId, prepared, now())).toBe(true)
    expect(ledger.saveReceipt(item.suggestionId, { afterHash: 'derived' }, now())).toBe(true)
    expect(ledger.isTraceReferenced(a)).toBe(true)
    expect(ledger.isTraceReferenced(b)).toBe(true)
    db.exec('BEGIN IMMEDIATE')
    ledger.onTraceDeletion(b)
    db.prepare('DELETE FROM trace_sessions WHERE trace_id=?').run(b)
    expect(ledger.getSuggestion(item.suggestionId, now())).toBeUndefined()
    expect(ledger.getWork(item.suggestionId)).toBeUndefined()
    expect(ledger.getReview(running.reviewId)).toBeUndefined()
    db.exec('ROLLBACK')
    expect(ledger.getSuggestion(item.suggestionId, now())).toMatchObject({ status: 'adopted' })
    expect(ledger.getWork(item.suggestionId)).toMatchObject(prepared)
    expect(ledger.getReview(running.reviewId)).toMatchObject({ status: 'completed' })
    db.exec('BEGIN IMMEDIATE')
    ledger.onTraceDeletion(b)
    db.prepare('DELETE FROM trace_sessions WHERE trace_id=?').run(b)
    db.exec('COMMIT')
    expect(ledger.isTraceReferenced(a)).toBe(false)
    const other = review(ledger, [window(a)])
    const otherId = ledger.completeReview(other.reviewId, [candidate(a)], { now: now() })!.accepted[0]!.suggestionId
    expect(ledger.savePrepared(otherId, prepared, now())).toBe(true)
    db.exec('BEGIN IMMEDIATE')
    ledger.clearAnalysis()
    db.exec('COMMIT')
    expect(ledger.listSuggestions({ now: now() })).toEqual([])
    expect(ledger.getWork(otherId)).toBeUndefined()
    expect(ledger.getReview(other.reviewId)).toBeUndefined()
    expect(ledger.getDailyBudget(now()).calls).toBe(2)
  })
})
