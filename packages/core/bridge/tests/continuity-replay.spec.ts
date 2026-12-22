import { DatabaseSync } from 'node:sqlite'
import { describe, expect, it, vi } from 'vitest'
import { ContinuityProjectionStore } from '@werden-science/dsh-workspace'
import type { WorkspaceEvent } from '@werden-science/dsh-workspace'
import { replayContinuity } from '../src/continuity-replay.ts'

function setup(events: WorkspaceEvent[]) {
  const db = new DatabaseSync(':memory:')
  const projection = new ContinuityProjectionStore(db)
  const source = {
    eventsSince: vi.fn((cursor: number, limit = 250) => events.filter(item => item.seq > cursor).slice(0, limit)),
    latestEventSeq: () => events.at(-1)?.seq ?? 0,
  }
  return { db, source, projection }
}

describe('replayContinuity', () => {
  it('uses the committed global cursor even when private or foreign events fill a page', () => {
    const { db, source, projection } = setup([
      { seq: 1, type: 'session-delta', payload: { text: 'secret' } },
      { seq: 2, type: 'object-ready', payload: { topicId: 'b', objectId: 'foreign' } },
      { seq: 3, type: 'object-ready', payload: { topicId: 'a', objectId: 'ours' } },
    ])
    try {
      expect(replayContinuity(source, projection, 'a', 0, 2)).toMatchObject({ cursor: 2, hasMore: true, brief: { objects: [] } })
      const result = replayContinuity(source, projection, 'a', 0, 2)
      expect(source.eventsSince).toHaveBeenLastCalledWith(2, 2)
      expect(result).toMatchObject({ cursor: 3, hasMore: false, brief: { objects: [{ id: 'ours' }] } })
      expect(replayContinuity(source, projection, 'a').brief?.briefId).toBe(result.brief?.briefId)
    } finally { db.close() }
  })

  it('stops before a sequence gap, without losing the ability to replay missing rows', () => {
    const events = [{ seq: 2, type: 'object-ready', payload: { topicId: 'a', objectId: 'obj' } }]
    const { db, source, projection } = setup(events)
    try {
      expect(replayContinuity(source, projection, 'a')).toMatchObject({ cursor: 0, hasMore: false, degraded: true, reason: 'SEQ_GAP' })
      expect(projection.read('a').checkpoint).toBeUndefined()
      events.unshift({ seq: 1, type: 'object-ready', payload: { topicId: 'a', objectId: 'first' } })
      expect(replayContinuity(source, projection, 'a').brief?.objects.map(item => item.id)).toEqual(['first', 'obj'])
    } finally { db.close() }
  })
})
