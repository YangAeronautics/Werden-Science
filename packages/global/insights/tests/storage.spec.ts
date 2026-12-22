import { appendFileSync, existsSync, linkSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, statSync, symlinkSync, truncateSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { BlobLog } from '../src/blob-log.ts'
import { startJanitor } from '../src/janitor.ts'
import { PAYLOAD_MAX_BYTES, sanitizePayload, TRUNCATION_MARKER } from '../src/redactor.ts'
import { TelemetryStore, type TraceBatch } from '../src/telemetry-store.ts'

const directories: string[] = []
const stores: TelemetryStore[] = []
function temporary() {
  const path = realpathSync.native(mkdtempSync(join(tmpdir(), 'insights-')))
  directories.push(path)
  return path
}
function storeAt(root: string) {
  const store = new TelemetryStore(root)
  stores.push(store)
  return store
}
function batch(overrides: Partial<TraceBatch> = {}): TraceBatch {
  return {
    sessionId: 'session-1', topicId: 'topic-1', rootSessionId: 'session-1', depth: 0, presetId: 'werden-supervisor',
    createdAt: '2026-01-02T03:04:05.000Z', lastHostSeq: 0,
    steps: [{ hostSeq: 0, kind: 'user', turn: 1, summary: 'catalogue alpha', payload: 'working draft' }],
    ...overrides,
  }
}
function pathFor(root: string, traceId: string) { return join(root, 'trajectories', '2026-01', `${traceId}.jsonl`) }
function database(root: string, sql: string) {
  const db = new DatabaseSync(join(root, 'telemetry.db'))
  try { return db.prepare(sql).all() } finally { db.close() }
}

afterEach(() => {
  vi.useRealTimers()
  for (const store of stores.splice(0).reverse()) store.close()
  for (const directory of directories.splice(0)) rmSync(directory, { recursive: true, force: true })
})

describe('capture redaction', () => {
  it('removes private blocks and credentials in structured, embedded and double-encoded JSON', () => {
    const output = sanitizePayload({
      ordinary: 'phenotype kept',
      token: 'short-token-canary',
      blocks: [{ type: 'encrypted_reasoning', text: 'private-canary' }, { hidden: true, text: 'hidden-canary' }, { type: 'text', text: 'visible result' }],
      replayState: { state: 'replay-canary' },
      nested: 'tool said ' + JSON.stringify({ password: 'small-canary', normal: 'normal JSON', extra: JSON.stringify({ '\u0074oken': 'nested-canary' }) }),
      quoting: JSON.stringify(JSON.stringify({ visibility: 'private', data: 'double-canary' })),
      malformed: 'progress {"pass\\u0077ord":"malformed-canary"',
      pdfBase64: Buffer.from('%PDF-test').toString('base64'),
      credentials: 'Bearer x, ghp_abcd, sk-testSecretValue',
      pem: '-----BEGIN PRIVATE KEY-----\nbody-canary\n-----END PRIVATE KEY-----',
      banner: '<private>markup-canary</private>',
    })
    const json = JSON.stringify(output)
    expect(json).not.toMatch(/canary|testSecretValue|ghp_abcd|Bearer x|JVBER/)
    expect(json).toContain('phenotype kept')
    expect(json).toContain('visible result')
    expect(json).toContain('normal JSON')
    expect(output).toMatchObject({ pdfBase64: { redactedBinary: true, bytes: 9, sha256: expect.stringMatching(/^[a-f0-9]{64}$/) } })
  })

  it('redacts before truncation, budgets UTF-8 bytes including marker and preserves both ends', () => {
    const head = '头'.repeat(3900)
    const body = '🙂'.repeat(2000)
    const tail = '尾'.repeat(1900)
    const input = `left:${head}${body} sk-sensitive-tail-example ${tail}:right`
    const actual = sanitizePayload(input) as string
    expect(Buffer.byteLength(actual)).toBeLessThanOrEqual(PAYLOAD_MAX_BYTES)
    const [prefix, suffix] = actual.split(TRUNCATION_MARKER)
    expect(Buffer.byteLength(prefix)).toBeGreaterThan(10 * 1024 - 4)
    expect(Buffer.byteLength(suffix)).toBeGreaterThan(6 * 1024 - Buffer.byteLength(TRUNCATION_MARKER) - 4)
    expect(prefix.startsWith('left:头')).toBe(true)
    expect(suffix.endsWith('尾:right')).toBe(true)
    expect(actual).toContain('[REDACTED:OPENAI_OR_DEEPSEEK_KEY]')
    expect(actual).not.toMatch(/sensitive|\ufffd/)
  })

  it('does not persist raw reasoning, private aliases, or discarded reasoning metadata', () => {
    const root = temporary()
    const store = storeAt(root)
    const id = store.persist(batch({ lastHostSeq: 3, steps: [
      { hostSeq: 0, kind: 'reasoning', payload: 'unapprovedcanary', summary: 'reasoningsummarycanary' },
      { hostSeq: 1, kind: 'private_reasoning', payload: 'privatecanary' },
      { hostSeq: 2, kind: 'reasoning', publicReasoning: 'Safe reasoning statement', payload: 'genericpayloadcanary', summary: 'unapprovedsummarycanary' },
      { hostSeq: 3, kind: 'assistant_text', payload: { text: 'answer', reasoning: 'embeddedcanary' } },
    ] }))
    expect(store.getTrace(id)?.steps.map(s => s.payload)).toEqual(['Safe reasoning statement', { text: 'answer' }])
    expect(store.listTraces({ query: 'unapprovedsummarycanary' })).toEqual([])
    expect(store.listTraces({ query: 'reasoning statement' })).toHaveLength(1)
    expect(readFileSync(pathFor(root, id), 'utf8')).not.toContain('canary')
    expect(store.getWatermark('session-1')).toBe(3)
  })
})

describe('durable telemetry', () => {
  it('persists sequence zero, atomically dedupes replay, indexes summaries and leases the writer', () => {
    const root = temporary()
    const store = storeAt(root)
    expect(store.getWatermark('session-1')).toBe(-1)
    const input = batch({ activityScore: 2, signals: [{ hostSeq: 0, kind: 'TOOL_DEGRADED', severity: 'warn', scoreDelta: 2 }] })
    const id = store.persist(input)
    expect(store.getWatermark('session-1')).toBe(0)
    expect(store.persist(input)).toBe(id)
    expect(store.getTrace(id)).toMatchObject({ totalSteps: 1, totalTurns: 1, activityScore: 2, signals: [{ kind: 'TOOL_DEGRADED' }] })
    expect(store.listTraces({ query: 'catalogue alpha', topicId: 'topic-1', signalKind: 'TOOL_DEGRADED' }).map(t => t.traceId)).toEqual([id])
    expect(store.listTraces({ query: '*' })).toEqual([])
    expect(database(root, 'PRAGMA journal_mode')[0]).toMatchObject({ journal_mode: 'wal' })
    expect(() => new TelemetryStore(root)).toThrowError(expect.objectContaining({ code: 'INSIGHTS_WRITER_BUSY' }))
    expect(() => store.persist(batch({ topicId: 'other-topic', lastHostSeq: 1 }))).toThrowError(expect.objectContaining({ code: 'INSIGHTS_SCOPE_CHANGED' }))
    expect(store.getWatermark('session-1')).toBe(0)
    store.close()
    expect(storeAt(root).getTrace(id)?.steps[0]?.payload).toBe('working draft')
    if (process.platform !== 'win32') {
      expect(statSync(pathFor(root, id)).mode & 0o777).toBe(0o600)
      expect(statSync(join(root, 'telemetry.db')).mode & 0o777).toBe(0o600)
    }
  })

  it('migrates v1, persists only overrides and atomically purges rows, pins, FTS entries and blobs', () => {
    const root = temporary()
    const store = storeAt(root)
    const pinned = store.persist(batch())
    const other = store.persist(batch({ sessionId: 'other' }))
    expect(store.pinTrace(pinned, true)).toBe(true)
    store.close()
    // Recreate the original metadata schema without touching captured traces.
    const db = new DatabaseSync(join(root, 'telemetry.db'))
    try { db.exec('DROP TABLE trace_controls; PRAGMA user_version=1;') } finally { db.close() }
    const migrated = storeAt(root)
    expect(migrated.readControls()).toEqual({ overrides: {}, liveOnly: false })
    expect(migrated.getTrace(pinned)?.pinned).toBe(true)
    migrated.writeControls({ captureEnabled: false, maxDiskMb: 3 }, false)
    const injector = new DatabaseSync(join(root, 'telemetry.db'))
    try {
      injector.exec("CREATE TRIGGER fail_purge BEFORE DELETE ON trace_sessions BEGIN SELECT RAISE(ABORT, 'purge fault'); END")
      expect(() => migrated.clearTraces()).toThrow('purge fault')
      expect(migrated.readControls().liveOnly).toBe(false)
      expect(migrated.listTraces()).toHaveLength(2)
      expect(database(root, 'SELECT * FROM trace_pending_deletes')).toEqual([])
      injector.exec('DROP TRIGGER fail_purge')
    } finally { injector.close() }
    expect(migrated.clearTraces()).toEqual({ deleted: 2 })
    expect(migrated.clearTraces()).toEqual({ deleted: 0 })
    expect(migrated.listTraces({ query: 'catalogue' })).toEqual([])
    expect(existsSync(pathFor(root, pinned))).toBe(false)
    expect(existsSync(pathFor(root, other))).toBe(false)
    expect(database(root, 'SELECT * FROM trace_pending_deletes')).toEqual([])
    migrated.close()
    const reopened = storeAt(root)
    expect(reopened.readControls()).toEqual({ overrides: { captureEnabled: false, maxDiskMb: 3 }, liveOnly: true })
    reopened.writeControls({ captureEnabled: true }, false)
    expect(reopened.readControls()).toEqual({ overrides: { captureEnabled: true }, liveOnly: true })
    expect(reopened.getWatermark('other')).toBe(0)
    expect(reopened.persist(batch())).toBe('')
  })

  it('recovers uncommitted and torn JSONL suffixes, orphan files and an interrupted deletion', () => {
    const root = temporary()
    const store = storeAt(root)
    const id = store.persist(batch())
    const path = pathFor(root, id)
    const checkpoint = statSync(path).size
    // Force SQL rollback after the durable blob append; the checkpoint/watermark must not move.
    const replay = batch({ lastHostSeq: 1, steps: [{ hostSeq: 1, kind: 'assistant_text', payload: 'new data' }] })
    expect(() => store.persist({ ...replay, frictionScore: Number.NaN })).toThrow()
    expect(statSync(path).size).toBeGreaterThan(checkpoint)
    expect(store.getWatermark('session-1')).toBe(0)
    store.close()
    appendFileSync(path, '{"torn":')
    const orphan = pathFor(root, 'bdeea7e4-44cb-486d-85db-3a76dd74441d')
    writeFileSync(orphan, 'uncommitted')
    const pendingId = 'cdeea7e4-44cb-486d-85db-3a76dd74441d'
    writeFileSync(pathFor(root, pendingId), 'pending deletion')
    database(root, `INSERT INTO trace_pending_deletes VALUES ('trajectories/2026-01/${pendingId}.jsonl') RETURNING *`)
    const reopened = storeAt(root)
    expect(statSync(path).size).toBe(checkpoint)
    expect(existsSync(orphan)).toBe(false)
    expect(existsSync(pathFor(root, pendingId))).toBe(false)
    expect(reopened.getWatermark('session-1')).toBe(0)
    expect(reopened.persist(replay)).toBe(id)
    expect(reopened.persist(replay)).toBe(id)
    expect(reopened.getTrace(id)?.steps.map(s => s.payload)).toEqual(['working draft', 'new data'])
    expect(reopened.getWatermark('session-1')).toBe(1)
    reopened.close()
    truncateSync(path, checkpoint)
    expect(() => new TelemetryStore(root)).toThrowError(expect.objectContaining({ code: 'INSIGHTS_BLOB_CORRUPT' }))
  })

  it('stores known metrics and supports bounded metadata-only reads without opening the blob', () => {
    const root = temporary()
    const store = new TelemetryStore(root, { toolPayloadBytes: 32 })
    stores.push(store)
    const id = store.persist(batch({ lastHostSeq: 3, steps: [
      { hostSeq: 0, kind: 'tool_call', payload: 'abc'.repeat(100) },
      { hostSeq: 1, kind: 'tool_result', toolName: 'paper_search', status: 'error', degraded: true },
      { hostSeq: 2, kind: 'assistant_text', payload: { text: 'Derived search summary' }, usage: { tokensIn: 21, cacheReadTokens: 0 } },
      { hostSeq: 3, kind: 'assistant_text', usage: { tokensIn: 12 } },
    ] }))
    const first = store.getTrace(id, { limit: 1 })
    expect(first).toMatchObject({ tokensIn: 33, cacheReadTokens: 0, tokensOut: null, totalToolCalls: 1, toolErrorCount: 1, degradedCount: 1, steps: [{ stepNo: 1 }] })
    expect(Buffer.byteLength(first?.steps[0]?.payload as string)).toBeLessThanOrEqual(32)
    expect(store.stats()).toMatchObject({ traces: 1, tokensIn: 33, totalTokens: null, cacheReadTokens: 0,
      completeUsageSamples: 0, tools: [{ name: 'paper_search', errors: 1, degraded: 1 }] })
    expect(store.stats('2026-02-01T00:00:00Z')).toMatchObject({ traces: 0, totalTokens: null, tools: [] })
    expect(store.listTraces({ query: 'derived search', rootSessionId: 'session-1', from: '2026-01-01', to: '2026-01-03' })).toHaveLength(1)
    // Deliberately corrupt the live log; a metadata-only read must neither touch nor disclose it.
    truncateSync(pathFor(root, id), 0)
    const metadata = store.getTrace(id, { metadataOnly: true, afterStep: 2, limit: 1 })
    expect(metadata?.steps).toMatchObject([{ stepNo: 3 }])
    expect(metadata?.steps[0]).not.toHaveProperty('payload')
    expect(() => store.getTrace(id)).toThrowError(expect.objectContaining({ code: 'INSIGHTS_BLOB_CORRUPT' }))
  })

  it('joins native turn metadata across commits, fails closed on rollback and preserves unindexed history', () => {
    const root = temporary()
    const store = storeAt(root)
    const id = store.persist(batch({ lastHostSeq: 1, steps: [
      { hostSeq: 0, kind: 'turn_start', turn: 1 },
      { hostSeq: 1, kind: 'assistant_text', turn: 1, payload: { model: 'route-1' }, usage: { tokensIn: 0, tokensOut: 6 } },
    ] }))
    expect(store.contributionTurns(1).rows).toEqual([])
    const closer = batch({ createdAt: '2026-01-02T03:04:07.000Z', lastHostSeq: 2,
      steps: [{ hostSeq: 2, kind: 'turn_end', turn: 1, payload: { outcome: 'completed' } }] })
    expect(() => store.persist({ ...closer, frictionScore: Number.NaN })).toThrow()
    expect(store.contributionTurns(1).rows).toEqual([])
    store.persist(closer)
    store.persist(closer)
    store.persist(batch({ lastHostSeq: 3, steps: [{ hostSeq: 3, kind: 'assistant_text', turn: 1, usage: { tokensIn: 99, tokensOut: 99 } }] }))
    store.persist(batch({ sessionId: 'ext:sample', runtime: 'codex', lastHostSeq: 2, steps: [
      { hostSeq: 0, kind: 'turn_start', turn: 1 }, { hostSeq: 1, kind: 'external_run', turn: 1 }, { hostSeq: 2, kind: 'turn_end', turn: 1 },
    ] }))
    expect(store.contributionTurns(1)).toEqual({ truncated: false, rows: [{
      sessionId: 'session-1', turn: 1, startedAt: Date.parse('2026-01-02T03:04:05.000Z'), status: 'completed', durationMs: 2000,
      tokensIn: 0, tokensOut: 6, verifiedAnchors: null, deliverables: null, objectId: null, model: 'route-1', degradedReason: null,
    }] })
    expect(store.contributionTurns(0)).toEqual({ rows: [], truncated: true })
    expect(() => store.contributionTurns(-1)).toThrowError(expect.objectContaining({ code: 'INSIGHTS_INVALID_BATCH' }))
    store.close()
    // Simulate an older v2 DB. Do not mine the (still present) JSONL to guess the old outcome/model.
    database(root, 'DROP TABLE trace_contribution_facts')
    const migrated = storeAt(root)
    expect(migrated.contributionTurns(5).rows).toMatchObject([{ turn: 1, status: 'unknown', degradedReason: 'TURN_OUTCOME_UNAVAILABLE',
      model: null, tokensIn: 0, tokensOut: 6, durationMs: 2000, deliverables: null, verifiedAnchors: null }])
    expect(migrated.deleteTrace(id)).toBe(true)
    expect(migrated.contributionTurns(5).rows).toEqual([])
    expect(migrated.persist(closer)).toBe('')
  })

  it('dedupes stable non-host keys while allowing multiple distinct steps on one committed host event', () => {
    const store = storeAt(temporary())
    const input = batch({ steps: [{ hostSeq: 0, kind: 'assistant_text' }, { hostSeq: 0, kind: 'reasoning', publicReasoning: 'summary' }, { kind: 'guard_block', key: 'guard:1' }] })
    const id = store.persist(input)
    store.persist(input)
    expect(store.getTrace(id)?.steps.map(step => step.kind)).toEqual(['assistant_text', 'reasoning', 'guard_block'])
  })

  it('cleans oldest unpinned traces, removes FTS rows, retains watermarks and reports protected budget excess', () => {
    const root = temporary()
    const store = storeAt(root)
    const a = store.persist(batch())
    const b = store.persist(batch({ sessionId: 'child', parentSessionId: 'session-1', depth: 1 }))
    const c = store.persist(batch({ sessionId: 'recent', createdAt: '2026-01-30T00:00:00Z' }))
    expect(store.pinTrace(b, true)).toBe(true)
    expect(store.cleanup({ now: new Date('2026-02-01'), retentionDays: 7, maxDiskMb: 512 })).toMatchObject({ removed: 1, overBudget: false })
    expect(existsSync(pathFor(root, a))).toBe(false)
    expect(store.getTrace(a)).toBeUndefined()
    expect(store.getTrace(b)).toMatchObject({ pinned: true, rootSessionId: 'session-1', parentSessionId: 'session-1' })
    expect(store.listTraces({ query: 'catalogue' }).map(t => t.traceId)).toEqual([c, b])
    expect(database(root, "SELECT count(*) n FROM trace_steps_fts WHERE trace_steps_fts MATCH 'catalogue'")[0]?.n).toBe(2)
    expect(store.getWatermark('session-1')).toBe(0)
    expect(store.persist(batch())).toBe('')
    expect(store.cleanup({ retentionDays: 1000, maxDiskMb: 0 })).toMatchObject({ removed: 1, overBudget: true })
    expect(store.getTrace(b)?.pinned).toBe(true)
    expect(store.deleteTrace(b)).toBe(true)
    expect(store.listTraces({ query: 'catalogue' })).toEqual([])
  })
})

describe('scope and disposal', () => {
  it('rejects path traversal, Windows reserved names, and noncanonical blob paths', () => {
    const root = temporary()
    for (const name of ['NUL.jsonl', 'foo. ', 'stream:ads', '..', 'COM¹']) {
      expect(() => new BlobLog(root + (process.platform === 'win32' ? '\\' : '/') + name)).toThrowError(expect.objectContaining({ code: 'INSIGHTS_UNSAFE_PATH' }))
    }
    const blob = new BlobLog(root)
    for (const path of ['../escape', 'trajectories/2026-01/C:/escape.jsonl', 'trajectories\\2026-01\\payload.jsonl', '/escape', 'trajectories/2026-13/bdeea7e4-44cb-486d-85db-3a76dd74441d.jsonl']) {
      expect(() => blob.append(path, 0, [])).toThrowError(expect.objectContaining({ code: 'INSIGHTS_UNSAFE_PATH' }))
    }
    expect(readdirSync(root)).toEqual([])
  })

  it('refuses directory junctions/symlinks, hardlinks and SQLite sidecar redirects', () => {
    const root = temporary(), outside = temporary()
    const fake = join(root, 'junction')
    symlinkSync(outside, fake, process.platform === 'win32' ? 'junction' : 'dir')
    expect(() => new TelemetryStore(join(fake, 'nested'))).toThrowError(expect.objectContaining({ code: 'INSIGHTS_UNSAFE_PATH' }))
    expect(readdirSync(outside)).toEqual([])
    const file = join(outside, 'unrelated')
    writeFileSync(file, 'untouched')
    const linked = pathFor(root, 'bdeea7e4-44cb-486d-85db-3a76dd74441d')
    mkdirSync(dirname(linked), { recursive: true })
    linkSync(file, linked)
    expect(() => new TelemetryStore(root)).toThrowError(expect.objectContaining({ code: 'INSIGHTS_UNSAFE_PATH' }))
    expect(readFileSync(file, 'utf8')).toBe('untouched')
    rmSync(linked)
    linkSync(file, join(root, 'telemetry.db-wal'))
    expect(() => new TelemetryStore(root)).toThrowError(expect.objectContaining({ code: 'INSIGHTS_UNSAFE_PATH' }))
    expect(readFileSync(file, 'utf8')).toBe('untouched')
  })

  it('cancels the janitor on dispose', () => {
    vi.useFakeTimers()
    const cleanup = vi.fn(() => ({ removed: 0, diskBytes: 0, overBudget: false }))
    const stop = startJanitor({ cleanup }, { retentionDays: 90, maxDiskMb: 512, initialDelayMs: 10, intervalMs: 10 }, error => { throw error })
    vi.advanceTimersByTime(20)
    expect(cleanup).toHaveBeenCalledTimes(2)
    stop()
    vi.advanceTimersByTime(30)
    expect(cleanup).toHaveBeenCalledTimes(2)
    expect(vi.getTimerCount()).toBe(0)
  })
})
