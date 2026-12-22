import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import { afterEach, describe, expect, it } from 'vitest'
import * as workspace from '../src/index.ts'

const cleanup: (() => void | Promise<void>)[] = []
afterEach(async () => { while (cleanup.length) await cleanup.pop()!() })

async function store() {
  const root = mkdtempSync(join(tmpdir(), 'werden-reparse-'))
  cleanup.push(() => rmSync(root, { recursive: true, force: true }))
  const ctx = new Context()
  const fiber = ctx.plugin(workspace, { dataRoot: root })
  await fiber.await()
  cleanup.push(async () => { await fiber.dispose() })
  return ctx.werdenWorkspace.materialIngest
}

const source = (sourceId: string) => ({
  sourceId, sourceKind: 'paper' as const, blobSha256: 'a'.repeat(64), fileExt: 'pdf', byteSize: 4, title: sourceId,
})

describe('explicit re-parse', () => {
  it('clears every checkpoint and resets attempts while keeping the published parse version', async () => {
    const ingest = await store()
    ingest.enqueue(source('paper-a'))
    ingest.claim()
    ingest.stageDone('paper-a', 'parsing', { extractor: 'pymupdf-hybrid', parseId: 'parse-v1' })
    ingest.claim(); ingest.stageDone('paper-a', 'deriving')
    ingest.claim(); ingest.stageDone('paper-a', 'embedding')
    ingest.claim(); ingest.stageDone('paper-a', 'condensing', { condenseStatus: 'done' })
    const published = ingest.list()[0]!
    expect(published).toMatchObject({ stage: 'ready', parseDone: true, deriveDone: true, embedDone: true, condenseDone: true })

    const result = ingest.reparse('paper-a')
    expect(result.queued).toBe(true)
    expect(result.previousParseId).toBe('parse-v1')
    const job = ingest.list()[0]!
    expect(job.stage).toBe(result.stage)
    expect(job.stage).not.toBe('ready')
    expect(job).toMatchObject({
      parseDone: false, deriveDone: false, embedDone: false, condenseDone: false,
      condenseStatus: 'pending', attempts: 0, parseReason: null, errorCode: null,
      // The explicit request is persisted: the supervisor must not adopt the old same-SHA parse.
      forceReparse: true,
    })
    expect(typeof job.reparseRequestedAt).toBe('number')
    // The old version stays readable: publishing a new one is what switches `active_parse_id`.
    expect(ingest.getSource('paper-a')?.activeParseId).toBe('parse-v1')
  })

  it('clears the explicit request when a new parse is published', async () => {
    const ingest = await store()
    ingest.enqueue(source('paper-b'))
    ingest.claim()
    ingest.stageDone('paper-b', 'parsing', { extractor: 'pymupdf-hybrid', parseId: 'parse-v1' })
    ingest.reparse('paper-b')
    expect(ingest.list()[0]?.forceReparse).toBe(true)
    ingest.claim()
    ingest.stageDone('paper-b', 'parsing', { extractor: 'mineru-precise', parseId: 'parse-v2' })
    const job = ingest.list()[0]!
    expect(job.forceReparse).toBe(false)
    expect(job.reparseRequestedAt).toBeNull()
    expect(job.extractor).toBe('mineru-precise')
    expect(ingest.getSource('paper-b')?.activeParseId).toBe('parse-v2')
  })

  it('reports a missing job instead of inventing one', async () => {
    const ingest = await store()
    expect(ingest.reparse('missing')).toMatchObject({ queued: false, previousParseId: null })
  })
})
