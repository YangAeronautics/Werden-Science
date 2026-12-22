import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { PaperReparseError, reparsePaper } from '../src/papers-reparse.ts'

const cleanup: (() => void)[] = []
afterEach(() => { while (cleanup.length) cleanup.pop()!() })

/** A workspace whose paper folders are real directories, so `hasStoredPdf` is the real one. */
function workspace(withPdf: boolean) {
  const root = mkdtempSync(join(tmpdir(), 'werden-reparse-route-'))
  cleanup.push(() => rmSync(root, { recursive: true, force: true }))
  const papers = join(root, 'papers')
  mkdirSync(papers, { recursive: true })
  if (withPdf) {
    mkdirSync(join(papers, 'paper-a'), { recursive: true })
    writeFileSync(join(papers, 'paper-a', 'source.pdf'), '%PDF-1.4')
  }
  return {
    pathFor: (key: string) => (key === 'librarySourcePapers' || key === 'libraryPapers' ? papers : join(root, key)),
  } as never
}

const ctxWith = (supervisor: unknown) => ({ get: (key: string) => (key === 'werdenIngest' ? supervisor : undefined) })

describe('POST papers/:id/reparse', () => {
  it('queues a real re-parse and reports the previously published version', () => {
    const reparse = vi.fn(() => ({ queued: true, stage: 'queued', previousParseId: 'parse-v1', sourceId: 'paper-a' }))
    expect(reparsePaper(ctxWith({ reparse }), workspace(true), 'paper-a')).toEqual({
      queued: true, stage: 'queued', previousParseId: 'parse-v1', sourceId: 'paper-a',
    })
    expect(reparse).toHaveBeenCalledWith('paper-a')
  })

  it('refuses without a stored PDF instead of queueing a job that must fail', () => {
    const reparse = vi.fn()
    expect(() => reparsePaper(ctxWith({ reparse }), workspace(false), 'paper-a'))
      .toThrow(expect.objectContaining({ status: 409, code: 'PAPER_PDF_MISSING' }))
    expect(reparse).not.toHaveBeenCalled()
  })

  it('maps an in-flight or paused queue to 409 and an unknown source to 404', () => {
    const busy = ctxWith({ reparse: () => { throw Object.assign(new Error('正在解析中'), { code: 'INGEST_BUSY' }) } })
    expect(() => reparsePaper(busy, workspace(true), 'paper-a')).toThrow(expect.objectContaining({ status: 409, code: 'INGEST_BUSY' }))
    const paused = ctxWith({ reparse: () => { throw Object.assign(new Error('已暂停'), { code: 'INGEST_PAUSED' }) } })
    expect(() => reparsePaper(paused, workspace(true), 'paper-a')).toThrow(expect.objectContaining({ status: 409, code: 'INGEST_PAUSED' }))
    const missing = ctxWith({ reparse: () => { throw Object.assign(new Error('没有作业'), { code: 'INGEST_JOB_NOT_FOUND' }) } })
    expect(() => reparsePaper(missing, workspace(true), 'paper-a')).toThrow(expect.objectContaining({ status: 404, code: 'INGEST_JOB_NOT_FOUND' }))
  })

  it('says the ingest service is missing instead of pretending to queue', () => {
    expect(() => reparsePaper(ctxWith(undefined), workspace(true), 'paper-a'))
      .toThrow(expect.objectContaining({ status: 503, code: 'INGEST_UNAVAILABLE' }))
    expect(PaperReparseError.name).toBe('PaperReparseError')
  })
})
