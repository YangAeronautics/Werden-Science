import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { Context } from '@deepseek-ai/cordis'
import { afterEach, describe, expect, it } from 'vitest'
import * as workspace from '../src/index.ts'
import { Facts, type WorkspaceEvent } from '../src/facts.ts'
import { MaterialIngestStore } from '../src/material-ingest-store.ts'

const cleanup: (() => void | Promise<void>)[] = []
afterEach(async () => { while (cleanup.length) await cleanup.pop()!() })
function tempRoot() {
  const root = mkdtempSync(join(tmpdir(), 'werden-ingest-'))
  cleanup.push(() => rmSync(root, { recursive: true, force: true }))
  return root
}
function open(path: string, notify = (_: WorkspaceEvent) => {}) {
  const facts = new Facts(path, notify)
  cleanup.push(() => facts.close())
  return facts
}
const source = (sourceId: string, char = 'a') => ({
  sourceId, sourceKind: 'paper' as const, blobSha256: char.repeat(64), fileExt: 'pdf', byteSize: 4, title: sourceId,
})

describe('durable material ingest', () => {
  it('resumes the interrupted stage after dispose and leaves terminal errors alone until retry', async () => {
    const root = tempRoot()
    const ctx = new Context()
    const fiber = ctx.plugin(workspace, { dataRoot: root })
    await fiber.await()
    cleanup.push(async () => { await fiber.dispose() })
    const ws = ctx.werdenWorkspace
    const dbPath = ws.pathFor('database')
    const store = ws.materialIngest
    for (const id of ['failed', 'degraded', 'active']) store.enqueue(source(id))
    store.claim(); store.fail('failed', 'INVALID_PDF', 'Bad file')
    store.claim(); store.fail('degraded', 'NO_MODEL', 'Missing model', true)
    expect(store.claim()?.sourceId).toBe('active')
    store.stageDone('active', 'parsing', { extractor: 'pdfjs-basic', parseId: 'p1', parseReason: 'MINERU_TIMEOUT' })
    expect(store.claim()?.stage).toBe('deriving')
    store.setPaused(true)
    await fiber.dispose()
    expect(ctx.get('werdenWorkspace')).toBeUndefined()

    const facts = open(dbPath)
    const queue = facts.materialIngest
    expect(queue.isPaused()).toBe(true)
    expect(queue.claim()).toBeNull()
    expect(queue.getSource('active')?.activeParseId).toBe('p1')
    queue.setPaused(false)
    expect(queue.claim()).toMatchObject({ sourceId: 'active', stage: 'deriving', parseDone: true, extractor: 'pdfjs-basic', parseReason: 'MINERU_TIMEOUT' })
    queue.release('active'); expect(queue.claim()?.stage).toBe('deriving')
    queue.stageDone('active', 'deriving'); expect(queue.claim()?.stage).toBe('embedding')
    queue.stageDone('active', 'embedding'); expect(queue.claim()).toMatchObject({ stage: 'condensing', embedDone: true, condenseDone: false, condenseStatus: 'pending' })
    queue.stageDone('active', 'condensing', { condenseStatus: 'done' }); expect(queue.claim()).toBeNull()
    // A parse fallback reason is a terminal degradation: the paper stays readable as text-only.
    expect(queue.list().map(j => j.stage)).toEqual(['failed', 'degraded', 'degraded'])
    expect(queue.enqueue(source('degraded')).errorMessage).toBe('Missing model')
    queue.retry('degraded'); expect(queue.claim()).toMatchObject({ sourceId: 'degraded', errorCode: null })
    queue.retry(); expect(queue.claim()).toBeNull()
    queue.release('degraded'); queue.prioritize('degraded'); expect(queue.claim()?.sourceId).toBe('degraded')
  })

  it('requeues only derived terminal jobs for reindex, preserving pause and earlier checkpoints', () => {
    const facts = open(join(tempRoot(), 'werden.db'))
    const store = facts.materialIngest
    for (const id of ['ready', 'failed', 'degraded', 'parse-failure', 'active']) {
      store.enqueue(source(id)); store.claim()
      if (id === 'parse-failure') { store.fail(id, 'BAD_FILE', 'Unreadable'); continue }
      store.stageDone(id, 'parsing', { parseId: id }); store.claim(); store.stageDone(id, 'deriving'); store.claim()
      if (id === 'ready') { store.stageDone(id, 'embedding'); store.claim(); store.stageDone(id, 'condensing', { condenseStatus: 'done' }) }
      if (id === 'failed' || id === 'degraded') store.fail(id, 'MODEL_ERROR', 'Unavailable', id === 'degraded')
    }
    store.setPaused(true)
    expect(store.requeueEmbedding()).toBe(3)
    expect(store.requeueEmbedding()).toBe(0)
    const jobs = store.list()
    expect(jobs.map(j => j.stage)).toEqual(['paused', 'paused', 'paused', 'failed', 'embedding'])
    for (const job of jobs.slice(0,3)) expect(job).toMatchObject({ parseDone: true, deriveDone: true, embedDone: false, errorCode: null })
    store.release('active'); store.setPaused(false)
    expect(store.claim()).toMatchObject({ sourceId: 'ready', stage: 'embedding' })
    // A reindex never re-runs knowledge condensing for a paper whose card is settled.
    store.stageDone('ready', 'embedding')
    expect(store.list().find(j => j.sourceId === 'ready')).toMatchObject({ stage: 'ready', condenseDone: true, condenseStatus: 'done' })
  })

  it('condenses after embedding, survives a degraded vector index and never blocks reading', () => {
    const facts = open(join(tempRoot(), 'werden.db'))
    const store = facts.materialIngest
    const finishDerive = (id: string) => {
      store.enqueue(source(id)); store.claim()
      store.stageDone(id, 'parsing', { parseId: `${id}-parse` }); store.claim(); store.stageDone(id, 'deriving')
      expect(store.claim()).toMatchObject({ sourceId: id, stage: 'embedding' })
    }
    finishDerive('vector-off')
    store.degradeEmbedding('vector-off', 'EMBEDDING_UNAVAILABLE', 'No retriever')
    expect(store.claim()).toMatchObject({ sourceId: 'vector-off', stage: 'condensing', embedDone: false })
    store.stageDone('vector-off', 'condensing', { condenseStatus: 'degraded', condenseReason: 'MISSING_CREDENTIAL' })
    expect(store.list()[0]).toMatchObject({ stage: 'degraded', errorCode: 'EMBEDDING_UNAVAILABLE', condenseDone: true, condenseStatus: 'degraded', condenseReason: 'MISSING_CREDENTIAL' })

    finishDerive('skipped')
    store.stageDone('skipped', 'embedding')
    expect(store.claim()?.stage).toBe('condensing')
    store.stageDone('skipped', 'condensing')
    expect(store.list()[1]).toMatchObject({ stage: 'ready', condenseStatus: 'skipped', condenseReason: null })
    expect(() => facts.transaction(() => { store.enqueue(source('bad')); store.claim() })).not.toThrow()
    store.release('bad')
    expect(store.condensePendingCount()).toBe(2)

    // Retrying the degraded index keeps the card outcome; only the vector stage runs again.
    store.retry('vector-off')
    expect(store.claim()).toMatchObject({ sourceId: 'vector-off', stage: 'embedding', errorCode: null })
    store.stageDone('vector-off', 'embedding')
    expect(store.list()[0]).toMatchObject({ stage: 'ready', condenseStatus: 'degraded' })
  })

  it('requeues knowledge condensing idempotently without clearing earlier checkpoints', () => {
    const facts = open(join(tempRoot(), 'werden.db'))
    const store = facts.materialIngest
    const outcomes = { done: 'done', skipped: 'skipped', degraded: 'degraded' } as const
    for (const [id, outcome] of Object.entries(outcomes)) {
      store.enqueue(source(id)); store.claim()
      store.stageDone(id, 'parsing', { parseId: id }); store.claim(); store.stageDone(id, 'deriving'); store.claim(); store.stageDone(id, 'embedding')
      store.claim(); store.stageDone(id, 'condensing', { condenseStatus: outcome, ...(outcome === 'degraded' ? { condenseReason: 'RATE_LIMIT' } : {}) })
    }
    const upload = { ...source('upload', 'c'), sourceKind: 'document' as const, fileExt: '.md' }
    store.enqueue(upload); store.claim(); store.stageDone('upload', 'parsing'); store.claim(); store.stageDone('upload', 'deriving')
    store.claim(); store.stageDone('upload', 'embedding'); store.claim(); store.stageDone('upload', 'condensing')
    expect(() => store.stageDone('done', 'condensing', { condenseStatus: 'pending' })).not.toThrow()

    const cursor = facts.latestEventSeq()
    expect(store.requeueCondensing('done')).toBe(0)
    expect(store.requeueCondensing()).toBe(2)
    expect(store.requeueCondensing()).toBe(0)
    expect(facts.eventsSince(cursor)).toHaveLength(1)
    const byId = Object.fromEntries(store.list().map(j => [j.sourceId, j]))
    for (const id of ['skipped', 'degraded']) {
      expect(byId[id]).toMatchObject({ stage: 'queued', parseDone: true, deriveDone: true, embedDone: true, condenseDone: false, condenseStatus: 'pending', condenseReason: null })
    }
    expect(byId.done).toMatchObject({ stage: 'ready', condenseStatus: 'done' })
    expect(byId.upload).toMatchObject({ stage: 'ready', condenseStatus: 'skipped' })
    expect(store.claim()).toMatchObject({ stage: 'condensing' })
    expect(() => store.stageDone('skipped', 'condensing', { condenseStatus: 'pending' })).toThrow(expect.objectContaining({ code: 'INVALID_CONDENSE_STATUS' }))
  })

  it('rebuilds a v6 queue table with the knowledge stage while keeping every checkpoint', () => {
    const path = join(tempRoot(), 'werden.db')
    const seed = open(path)
    seed.materialIngest.enqueue(source('legacy'))
    seed.close()
    const db = new DatabaseSync(path)
    try {
      db.exec(`DROP TABLE ingest_jobs; CREATE TABLE ingest_jobs (
        job_id TEXT PRIMARY KEY, source_id TEXT NOT NULL UNIQUE REFERENCES material_sources(source_id), source_sha256 TEXT NOT NULL,
        stage TEXT NOT NULL CHECK(stage IN ('queued','parsing','deriving','embedding','ready','degraded','failed','paused')),
        parse_done INTEGER NOT NULL DEFAULT 0, derive_done INTEGER NOT NULL DEFAULT 0, embed_done INTEGER NOT NULL DEFAULT 0,
        extractor TEXT, priority INTEGER NOT NULL DEFAULT 0, attempts INTEGER NOT NULL DEFAULT 0,
        error_code TEXT, error_message TEXT, started_at INTEGER, updated_at INTEGER NOT NULL);
        INSERT INTO ingest_jobs VALUES ('job-1','legacy','${'a'.repeat(64)}','ready',1,1,1,'mineru',3,2,NULL,NULL,10,20);
        PRAGMA user_version=6;`)
    } finally { db.close() }
    const facts = open(path)
    expect(facts.materialIngest.list()).toMatchObject([{ jobId: 'job-1', stage: 'ready', parseDone: true, deriveDone: true, embedDone: true,
      condenseDone: false, condenseStatus: 'pending', extractor: 'mineru', priority: 3, attempts: 2 }])
    expect(facts.materialIngest.requeueCondensing()).toBe(1)
    expect(facts.materialIngest.claim()).toMatchObject({ sourceId: 'legacy', stage: 'condensing' })
    const backup = new DatabaseSync(`${path}.v6.backup`, { readOnly: true })
    try { expect(backup.prepare('PRAGMA user_version').get()?.user_version).toBe(6) } finally { backup.close() }
  })

  it('rejects stale completions, release and failure after replacement', () => {
    const facts = open(join(tempRoot(), 'werden.db'))
    const store = facts.materialIngest
    const job = store.enqueue(source('paper'))
    store.claim(); store.stageDone('paper', 'parsing', { parseId: 'old' }); store.claim()
    const fresh = store.enqueue(source('paper', 'b'))
    expect(fresh.jobId).not.toBe(job.jobId)
    expect(fresh.parseDone).toBe(false)
    expect(store.getSource('paper')!.activeParseId).toBeNull()
    store.claim()
    const cursor = facts.latestEventSeq()
    store.stageDone('paper', 'parsing', { parseId: 'stale' }, job.sourceSha256)
    store.release('paper', job.sourceSha256)
    store.fail('paper', 'STALE', 'stale', false, job.sourceSha256)
    expect(facts.eventsSince(cursor)).toEqual([])
    expect(store.list()[0]).toMatchObject({ stage: 'parsing', errorMessage: null, parseDone: false })
    expect(store.getSource('paper')!.activeParseId).toBeNull()
  })

  it('rolls back queue, settings, event rows and deferred notifications together', () => {
    const events: WorkspaceEvent[] = []
    const facts = open(join(tempRoot(), 'werden.db'), event => events.push(event))
    const cursor = facts.latestEventSeq()
    events.length = 0
    expect(() => facts.transaction(() => {
      facts.materialIngest.enqueue(source('a')); facts.materialIngest.setPaused(true)
      expect(events).toHaveLength(0)
      throw Error('rollback')
    })).toThrow('rollback')
    expect(facts.materialIngest.getSource('a')).toBeNull()
    expect(facts.materialIngest.isPaused()).toBe(false)
    expect(facts.eventsSince(cursor)).toEqual([])
    expect(events).toHaveLength(0)
    facts.materialIngest.enqueue(source('a')); facts.materialIngest.claim()
    expect(events).toEqual(facts.eventsSince(cursor))
    expect(events.map(e => e.type)).toEqual(['ingest-updated', 'ingest-updated'])
  })

  it('pins upload anchors to byte ranges in the current content and atomically replaces segments', () => {
    const path = join(tempRoot(), 'werden.db')
    const facts = open(path)
    const store = facts.materialIngest
    const doc = { ...source('md'), sourceKind: 'document' as const, fileExt: '.md', byteSize: 7 }
    const first = { modality: 'text' as const, text: '测', start: 0, end: 3 }
    const second = { modality: 'text' as const, text: '试', start: 4, end: 7 }
    store.enqueue(doc)
    store.saveUploadSegments('md', doc.blobSha256, [second, first])
    const original = store.uploadSegments('md')
    expect(original).toMatchObject([first, second])
    expect(original[0]!.anchorId).not.toBe(original[1]!.anchorId)
    store.saveUploadSegments('md', doc.blobSha256, [first, second])
    expect(store.uploadSegments('md')).toEqual(original)
    expect(() => store.saveUploadSegments('md', doc.blobSha256, [first, { ...second, end: 8 }])).toThrow()
    expect(() => store.saveUploadSegments('md', doc.blobSha256, [first, first])).toThrow()
    expect(store.uploadSegments('md')).toEqual(original)
    facts.close()
    const reopened = open(path).materialIngest
    expect(reopened.uploadSegments('md')).toEqual(original)
    const replacement = { ...doc, blobSha256: 'b'.repeat(64) }
    reopened.enqueue(replacement)
    reopened.saveUploadSegments('md', doc.blobSha256, [first])
    expect(reopened.uploadSegments('md')).toEqual([])
    reopened.saveUploadSegments('md', replacement.blobSha256, [first])
    const changed = reopened.uploadSegments('md')[0]!
    expect(changed).toMatchObject({ sourceId: 'md', sourceSha256: replacement.blobSha256, ...first })
    expect(changed.anchorId).not.toBe(original[0]!.anchorId)
    expect(changed.id).not.toBe(original[0]!.id)
  })

  it('accepts whole-image coordinates and keeps paper evidence separate', () => {
    const store = open(join(tempRoot(), 'werden.db')).materialIngest
    const image = { ...source('img'), sourceKind: 'image' as const, fileExt: 'png' }
    const segment = { modality: 'image' as const, text: '', start: 0, end: image.byteSize }
    store.enqueue(image)
    store.saveUploadSegments('img', image.blobSha256, [segment])
    expect(store.uploadSegments('img')).toMatchObject([segment])
    expect(() => store.saveUploadSegments('img', image.blobSha256, [{ ...segment, start: 1 }])).toThrow()
    store.enqueue(source('paper'))
    expect(() => store.saveUploadSegments('paper', image.blobSha256, [segment])).toThrow()
    expect(store.uploadSegments('paper')).toEqual([])
  })

  it('records extractor early during parsing and guards against stale SHA or wrong stage', () => {
    const facts = open(join(tempRoot(), 'werden.db'))
    const store = facts.materialIngest
    const job = store.enqueue(source('early'))
    // Not in parsing stage yet -> ignored.
    store.noteExtractor('early', 'pdfjs-basic', 'MINERU_TIMEOUT', job.sourceSha256)
    expect(store.list()[0]!.extractor).toBeNull()
    store.claim()
    // Mismatched SHA -> ignored.
    store.noteExtractor('early', 'pdfjs-basic', 'MINERU_TIMEOUT', 'b'.repeat(64))
    expect(store.list()[0]!.extractor).toBeNull()
    // Matching SHA in parsing stage -> persisted and survives subsequent failure.
    store.noteExtractor('early', 'pdfjs-basic', 'MINERU_TIMEOUT', job.sourceSha256)
    expect(store.list()[0]).toMatchObject({ extractor: 'pdfjs-basic', parseReason: 'MINERU_TIMEOUT', stage: 'parsing' })
    store.fail('early', 'INGEST_TIMEOUT', '素材入库阶段超时', false, job.sourceSha256)
    expect(store.list()[0]).toMatchObject({ stage: 'failed', errorCode: 'INGEST_TIMEOUT', extractor: 'pdfjs-basic', parseReason: 'MINERU_TIMEOUT' })
  })

  it('initializes additively without touching the database owner’s schema version', () => {
    const db = new DatabaseSync(':memory:')
    cleanup.push(() => db.close())
    db.exec('PRAGMA user_version=97')
    new MaterialIngestStore(db, body => body(), () => {})
    expect(db.prepare('PRAGMA user_version').get()?.user_version).toBe(97)
  })
})
