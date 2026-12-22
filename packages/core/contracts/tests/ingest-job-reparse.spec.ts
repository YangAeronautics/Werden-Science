import { describe, expect, it } from 'vitest'
import type { IngestJob } from '../src/ingest.ts'

const base: IngestJob = {
  jobId: 'job-1', sourceId: 'paper-1', sourceKind: 'paper', sourceSha256: 'a'.repeat(64), title: 'Paper',
  stage: 'ready', parseDone: true, deriveDone: true, embedDone: true, condenseDone: true,
  condenseStatus: 'done', condenseReason: null, extractor: 'mineru-precise', priority: 0, attempts: 0,
  errorCode: null, errorMessage: null, startedAt: null, updatedAt: 1,
}

describe('IngestJob explicit re-parse fields', () => {
  it('carries the request as optional state, so older rows and producers stay valid', () => {
    const legacy: IngestJob = { ...base }
    expect(legacy.forceReparse).toBeUndefined()

    const requested: IngestJob = { ...base, forceReparse: true, reparseRequestedAt: 1_700_000_000_000 }
    expect(requested.forceReparse).toBe(true)
    expect(requested.reparseRequestedAt).toBe(1_700_000_000_000)

    const settled: IngestJob = { ...base, forceReparse: false, reparseRequestedAt: null }
    expect(settled.forceReparse).toBe(false)
    expect(settled.reparseRequestedAt).toBeNull()
  })
})
