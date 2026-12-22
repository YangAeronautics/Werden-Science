import { DatabaseSync } from 'node:sqlite'
import { describe, expect, it } from 'vitest'
import { ContinuityProjectionStore } from '../src/continuity-store.ts'
import type { WorkspaceEvent } from '../src/facts.ts'

function event(seq: number, type: string, payload: Record<string, unknown> = {}): WorkspaceEvent {
  return { seq, type, payload } as WorkspaceEvent
}

function store() {
  return new ContinuityProjectionStore(new DatabaseSync(':memory:'))
}

describe('ContinuityProjectionStore', () => {
  it('projects the first batch and exposes the latest brief', () => {
    const projection = store()
    const brief = projection.apply({ topicId: 'topic-a' }, [
      event(1, 'object-ready', { topicId: 'topic-a', objectId: 'obj-1', revision: 3 }),
      event(2, 'agent-activity', { topicId: 'topic-a', runId: 'run-1', status: 'completed' }),
    ], 100)

    expect(brief.asOfSeq).toBe(2)
    expect(brief.objects).toEqual([{ id: 'obj-1', kind: 'object', revision: 3, status: 'active' }])
    expect(brief.runs).toEqual([{ id: 'run-1', kind: 'agent_run', status: 'completed' }])
    expect(projection.latest('topic-a')).toEqual(brief)
  })

  it('keeps prior projection state when applying only events after a checkpoint', () => {
    const projection = store()
    projection.apply({ topicId: 'topic-a' }, [event(1, 'object-ready', { topicId: 'topic-a', objectId: 'obj-1' })], 100)
    const brief = projection.apply({ topicId: 'topic-a' }, [event(2, 'object-archived', { topicId: 'topic-a', objectId: 'obj-1' })], 200)

    expect(brief.asOfSeq).toBe(2)
    expect(brief.objects).toEqual([{ id: 'obj-1', kind: 'object', status: 'archived' }])
  })

  it('marks sequence gaps as degraded without dropping the batch', () => {
    const brief = store().apply({ topicId: 'topic-a' }, [
      event(1, 'topic-upserted', { topicId: 'topic-a' }),
      event(3, 'object-ready', { topicId: 'topic-a', objectId: 'obj-1' }),
    ])

    expect(brief.asOfSeq).toBe(3)
    expect(brief.degraded).toContain('SEQ_GAP')
  })

  it('marks unknown events degraded and ignores unrelated topics', () => {
    const brief = store().apply({ topicId: 'topic-a' }, [
      event(1, 'future-event', { topicId: 'topic-a' }),
      event(2, 'object-ready', { topicId: 'topic-b', objectId: 'foreign' }),
    ])

    expect(brief.degraded).toContain('UNKNOWN_EVENT_TYPE')
    expect(brief.objects).toEqual([])
  })

  it('deduplicates confirmation requests by topic, kind, target and revision', () => {
    const projection = store()
    const first = projection.requestConfirmation({ topicId: 'topic-a', kind: 'route-change', targetId: 'route-1', revision: 2, request: { summary: 'pause' }, now: 100 })
    const second = projection.requestConfirmation({ topicId: 'topic-a', kind: 'route-change', targetId: 'route-1', revision: 2, request: { summary: 'different retry' }, now: 200 })

    expect(second).toEqual(first)
    expect(projection.listConfirmations('topic-a')).toEqual([first])
  })

  it('rolls back a failed brief write and remains usable', () => {
    const db = new DatabaseSync(':memory:')
    const projection = new ContinuityProjectionStore(db)
    db.exec('DROP TABLE continuity_briefs')

    expect(() => projection.apply({ topicId: 'topic-a' }, [event(1, 'topic-upserted', { topicId: 'topic-a' })])).toThrow()
    db.exec('CREATE TABLE continuity_briefs (brief_id TEXT PRIMARY KEY, topic_id TEXT NOT NULL, as_of_seq INTEGER NOT NULL, generated_at INTEGER NOT NULL, dto_json TEXT NOT NULL)')
    const brief = projection.apply({ topicId: 'topic-a' }, [event(1, 'topic-upserted', { topicId: 'topic-a' })], 300)
    expect(brief.asOfSeq).toBe(1)
  })

  it('marks an initial high sequence as a gap', () => {
    const brief = store().apply({ topicId: 'topic-a' }, [event(4, 'topic-upserted', { topicId: 'topic-a' })])
    expect(brief.degraded).toContain('SEQ_GAP')
  })

  it('keeps deletion distinct from archival', () => {
    const brief = store().apply({ topicId: 'topic-a' }, [event(1, 'object-deleted', { topicId: 'topic-a', objectId: 'obj-1' })])
    expect(brief.objects[0]?.status).toBe('deleted')
  })

  it('retains unresolved blockers across incremental applies', () => {
    const projection = store()
    projection.apply({ topicId: 'topic-a' }, [event(1, 'session-status', { topicId: 'topic-a', sessionId: 's', status: 'waiting_approval', summary: 'approve' })])
    const brief = projection.apply({ topicId: 'topic-a' }, [event(2, 'topic-upserted', { topicId: 'topic-a' })])
    expect(brief.blockers).toHaveLength(1)
  })

  it('degrades events without topic scope instead of projecting them', () => {
    const brief = store().apply({ topicId: 'topic-a' }, [event(1, 'object-ready', { objectId: 'foreign' })])
    expect(brief.objects).toEqual([])
    expect(brief.degraded).toContain('SOURCE_SCOPE_UNKNOWN')
  })
})
