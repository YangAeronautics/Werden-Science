import { describe, expect, it } from 'vitest'
import { mapContinuityEvent } from '../src/continuity-events.ts'
import type { WorkspaceEvent } from '@werden-science/dsh-workspace'

const event = (seq: number, type: string, payload: Record<string, unknown> = {}) => ({ seq, type, payload }) as WorkspaceEvent

describe('mapContinuityEvent', () => {
  it('projects only safe structured fields', () => {
    expect(mapContinuityEvent(event(4, 'object-ready', {
      topicId: 'topic-a', objectId: 'obj-1', revision: 2, summary: 'ready',
      token: 'must-not-leak', transcript: 'must-not-leak',
    }))).toEqual({
      kind: 'project',
      event: { sourceSeq: 4, type: 'object-ready', payload: { topicId: 'topic-a', objectId: 'obj-1', revision: 2 } },
    })
  })

  it('does not convert proposal or edge IDs to question IDs', () => {
    const map = (action: string) => mapContinuityEvent(event(3, 'question-canvas-updated', { action, topicId: 'a', id: 'q1' }), 'a')
    expect(map('question-revised')).toMatchObject({ kind: 'project', event: { type: 'question-revised', payload: { questionId: 'q1' } } })
    expect(map('proposal-accepted').kind).toBe('ignored')
    expect(map('question-edge-upserted').kind).toBe('ignored')
    expect(map('new-action').kind).toBe('degraded')
  })

  it('requires both historic and current object placement and retains only matching reference fields', () => {
    const ws = { objectTopicIds: () => ['a', 'b'], getBinding: () => undefined }
    const row = event(6, 'object-version-frozen', { topicIds: ['a'], objectId: 'x', version: 2, revision: 4,
      refs: [{ kind: 'object', objectId: 'x', version: 2, runId: 'r', token: 'secret' }, { objectId: 'other' }] })
    expect(mapContinuityEvent(row, 'b', ws).kind).toBe('ignored')
    expect(mapContinuityEvent(row, 'a', { ...ws, objectTopicIds: () => ['b'] }).kind).toBe('ignored')
    expect(mapContinuityEvent(row, 'a', ws)).toEqual({ kind: 'project', event: { sourceSeq: 6, type: row.type,
      payload: { topicId: 'a', objectId: 'x', version: 2, revision: 4, refs: [{ kind: 'object', objectId: 'x', version: 2, runId: 'r' }] } } })
  })

  it('returns an explicit degraded result for unknown event types', () => {
    expect(mapContinuityEvent(event(7, 'future-private-event', { topicId: 'topic-a' }))).toEqual({ kind: 'degraded', reason: 'UNKNOWN_EVENT_TYPE' })
  })

  it('does not invent scope when a projectable event lacks identifiers', () => {
    expect(mapContinuityEvent(event(8, 'object-ready', { summary: 'unscoped' }))).toEqual({ kind: 'degraded', reason: 'SOURCE_SCOPE_UNKNOWN' })
  })

  it('ignores token streams and private developer records', () => {
    expect(mapContinuityEvent(event(9, 'session-delta', { sessionId: 's', summary: 'token' }))).toEqual({ kind: 'ignored', reason: 'SESSION_STREAM_DELTA' })
    expect(mapContinuityEvent(event(10, 'developer/message', { sessionId: 's', summary: 'private' }))).toEqual({ kind: 'ignored', reason: 'PRIVATE_EVENT' })
  })
})
