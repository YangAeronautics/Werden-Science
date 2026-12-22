import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { Context } from '@deepseek-ai/cordis'
import { describe, expect, it } from 'vitest'
import * as workspace from '../src/index.ts'

describe('continuity public reads', () => {
  it('separates missing scope from cold start and never advances a checkpoint', () => {
    const db = new DatabaseSync(':memory:')
    try {
      const store = new workspace.ContinuityProjectionStore(db)
      store.apply({ topicId: 'a' }, [{ seq: 1, type: 'agent-activity', payload: { runId: 'private' } }], 42)
      db.exec('PRAGMA query_only=ON')
      for (const scope of [undefined, null, ' ', '']) {
        expect(store.read(scope)).toEqual({ topicId: '', degraded: true, reason: 'SOURCE_SCOPE_UNKNOWN' })
      }
      expect(store.read('b')).toEqual({ topicId: 'b', degraded: false })
      expect(store.read('a')).toMatchObject({
        degraded: true, reason: 'SOURCE_SCOPE_UNKNOWN', brief: { runs: [] },
        checkpoint: { topicId: 'a', lastSeq: 1, updatedAt: 42, projectionVersion: 1 },
      })
      expect(store.read('a').brief).toEqual(store.latest('a'))
    } finally { db.close() }
  })

  it('withholds stale or orphaned briefs instead of reporting an inconsistent cut', () => {
    const db = new DatabaseSync(':memory:')
    try {
      const store = new workspace.ContinuityProjectionStore(db)
      store.apply({ topicId: 'a' }, [{ seq: 1, type: 'topic-upserted', payload: { topicId: 'a' } }])
      for (const sql of ['UPDATE continuity_checkpoints SET last_seq=0', 'UPDATE continuity_checkpoints SET last_seq=2', 'DELETE FROM continuity_checkpoints']) {
        db.exec(sql)
        expect(store.read('a')).toEqual({ topicId: 'a', degraded: true, reason: 'SEQ_GAP' })
        expect(store.latest('a')).toBeUndefined()
      }
    } finally { db.close() }
  })

  it('exposes the persisted cut via the workspace service across dispose and reopen', async () => {
    const dataRoot = mkdtempSync(join(tmpdir(), 'continuity-read-'))
    try {
      for (const initial of [true, false]) {
        const ctx = new Context()
        const fiber = ctx.plugin(workspace, { dataRoot })
        try {
          await fiber.await()
          const ws = ctx.werdenWorkspace
          if (initial) {
            ws.appendEvent('object-ready', { topicId: 'a', objectId: 'object-a' })
            ws.continuity.apply({ topicId: 'a' }, ws.eventsSince(0), 99)
          }
          const seq = ws.latestEventSeq()
          expect(ws.continuity.read('a')).toMatchObject({
            brief: { objects: [{ id: 'object-a' }], asOfSeq: seq },
            checkpoint: { lastSeq: seq, updatedAt: 99 },
          })
          expect(ws.latestEventSeq()).toBe(seq)
        } finally { await fiber.dispose() }
        expect(ctx.get('werdenWorkspace')).toBeUndefined()
      }
    } finally { rmSync(dataRoot, { recursive: true, force: true }) }
  })
})
