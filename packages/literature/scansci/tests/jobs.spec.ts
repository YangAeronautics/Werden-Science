import { randomUUID } from 'node:crypto'
import { link, mkdir, mkdtemp, readFile, readdir, realpath, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Jobs, type ItemResult, type JobSnapshot } from '../src/jobs.ts'

const options = { source: 'oa', attachments: false, markdown: false, citations: true }
const signal = () => new AbortController().signal
const result = (input: string): ItemResult => ({ paperId: input, sha256: 'a'.repeat(64), bytes: 8, degraded: false, reason: '', artifacts: [], source: 'oa' })
const abortWait = (s: AbortSignal): Promise<never> => new Promise((_, reject) => {
  if (s.aborted) reject(s.reason)
  else s.addEventListener('abort', () => reject(s.reason), { once: true })
})
let dir: string
let root: string
let jobs: Jobs | undefined
beforeEach(async () => { dir = await realpath(await mkdtemp(join(tmpdir(), 'scansci-job-'))); root = join(dir, 'jobs') })
afterEach(async () => { await jobs?.dispose(); jobs = undefined; await rm(dir, { recursive: true, force: true }) })
const read = async (id: string): Promise<JobSnapshot> => JSON.parse(await readFile(join(root, `${id}.json`), 'utf8'))

// These are real fsync checkpoints; contention on Windows can exceed Vitest's default one-second wait.
const until = (assert: () => unknown) => vi.waitFor(assert, {timeout: 15000})
describe('durable topic job ledger', {timeout: 45000}, () => {
  it('checkpoints before invoking the runner and between items; resume retries failures only', async () => {
    const seen: JobSnapshot[] = []
    const calls: string[] = []
    jobs = new Jobs(root, async input => {
      const [file] = await readdir(root)
      seen.push(await read(file!.slice(0,-5))); calls.push(input)
      if (calls.length === 2) throw new Error('private diagnostic')
      return result(input)
    })
    const { id } = await jobs.start(['a','b','c'], options, 't', signal())
    await until(async () => expect((await jobs!.status(id,'t')).status).toBe('failed'))
    expect(seen.map(s => s.items.map(i => i.status))).toEqual([['pending','pending','pending'],['completed','pending','pending'],['completed','failed','pending']])
    expect((await read(id)).items[1]?.error).toBe('ITEM_FAILED')
    await Promise.all([jobs.resume(id,'t',signal()),jobs.resume(id,'t',signal())])
    await until(async () => expect((await jobs!.status(id,'t')).status).toBe('completed'))
    expect(calls).toEqual(['a','b','c','b'])
  })
  it('keeps invalid rows by index and retries only fixable failures after restart', async () => {
    const run = vi.fn(async (input: string) => {
      if (input === 'retry') throw new Error('temporary')
      return result(input)
    })
    jobs = new Jobs(root, run)
    const invalid = new Map([[1,'INVALID_ROW'],[2,'EMPTY_ROW']])
    const initial = await jobs.start(['same','same','','retry'], options, 't', signal(), invalid)
    const { id } = initial
    expect(initial).not.toHaveProperty('invalidIndices')
    expect(initial.items.map(i => [i.status,i.error])).toEqual([['pending',''],['failed','INVALID_ROW'],['failed','EMPTY_ROW'],['pending','']])
    await until(async () => expect((await jobs!.status(id,'t')).status).toBe('failed'))
    expect(run.mock.calls.map(([input]) => input)).toEqual(['same','retry'])
    await jobs.dispose()
    const retry = vi.fn(async (input: string) => result(input)); jobs = new Jobs(root, retry)
    await jobs.resume(id,'t',signal())
    await until(async () => expect((await jobs!.status(id,'t')).status).toBe('failed'))
    const final = await jobs.resume(id,'t',signal())
    expect(final.status).toBe('failed'); expect(final.items.slice(1,3)).toEqual(initial.items.slice(1,3))
    expect(final).not.toHaveProperty('invalidIndices'); expect(retry.mock.calls.map(([input]) => input)).toEqual(['retry'])
  })
  it('preserves partial results across resume and a later abort', async () => {
    const partial = { ...result('a'), degraded: true, reason: 'ATTACHMENT_MISSING' }; const external = new AbortController()
    let retried = false
    jobs = new Jobs(root, async (_i,_o,_t,s) => { if (!retried) { retried = true; return partial } return abortWait(s) })
    const { id } = await jobs.start(['a'],options,'t',signal())
    await until(async () => expect(await jobs!.status(id,'t')).toMatchObject({status:'failed',items:[{status:'failed',result:partial,error:partial.reason}]}))
    expect((await jobs.resume(id,'t',external.signal)).items[0]).toMatchObject({status:'pending',result:partial})
    external.abort(); await until(async () => expect(await jobs!.status(id,'t')).toMatchObject({status:'cancelled',items:[{status:'pending',result:partial}]}))
  })
  it('refuses all foreign-topic operations without aborting the producer; explicit cancellation is resumable', async () => {
    let second: AbortSignal | undefined
    jobs = new Jobs(root, async (input,_options,_topic,s) => {
      if (input === 'b' && !second) { second = s; await abortWait(s) }
      return result(input)
    })
    const { id } = await jobs.start(['a','b'],options,'owner',signal())
    await until(() => expect(second).toBeDefined())
    for (const p of [jobs.status(id,'foreign'),jobs.cancel(id,'foreign'),jobs.resume(id,'foreign',signal())]) await expect(p).rejects.toMatchObject({ code: 'JOB_NOT_FOUND' })
    expect(second!.aborted).toBe(false)
    expect((await jobs.cancel(id,'owner')).status).toBe('cancelled')
    expect((await read(id)).items.map(i => i.status)).toEqual(['completed','pending'])
    await jobs.resume(id,'owner',signal())
    await until(async () => expect((await jobs!.status(id,'owner')).status).toBe('completed'))
  })
  it('persists selected citation formats and rejects an unknown format in a checkpoint', async () => {
    jobs = new Jobs(root, async (input, opts) => { opts.citationFormats?.pop(); return result(input) })
    const { id } = await jobs.start(['a'], { ...options, citationFormats: ['ris','endnote'] }, 't', signal())
    await until(async () => expect((await jobs!.status(id,'t')).status).toBe('completed'))
    await jobs.dispose(); jobs = new Jobs(root, async input => result(input))
    const last = await jobs.status(id,'t'); expect(last.options.citationFormats).toEqual(['ris','endnote'])
    await writeFile(join(root,`${id}.json`),JSON.stringify({...last, options:{...last.options,citationFormats:['unknown']}}))
    await expect(jobs.status(id,'t')).rejects.toMatchObject({code:'JOB_CORRUPT'})
  })
  it('honors the supplied signal and never executes when the initial checkpoint fails', async () => {
    const run = vi.fn(async (_i: string,_o: unknown,_t: string,s: AbortSignal) => abortWait(s))
    jobs = new Jobs(root, run)
    const external = new AbortController(); external.abort()
    await expect(jobs.start(['a'],options,'t',external.signal)).rejects.toMatchObject({name:'AbortError'})
    await writeFile(root, 'not a directory')
    await expect(jobs.start(['b'],options,'t',signal())).rejects.toMatchObject({code:'INVALID_PATH'})
    expect(run).not.toHaveBeenCalled()
  })
  it('aborts active work and awaits producer cleanup on unload; restart never silently runs stale work', async () => {
    const entered = Promise.withResolvers<void>(); const cleanup = Promise.withResolvers<void>(); const aborted = Promise.withResolvers<void>()
    jobs = new Jobs(root, async (_i,_o,_t,s) => { entered.resolve(); try { return await abortWait(s) } finally { aborted.resolve(); await cleanup.promise } })
    const { id } = await jobs.start(['a'],options,'t',signal()); await entered.promise
    let done = false; const pending = jobs.dispose().then(() => { done = true }); await aborted.promise
    expect(done).toBe(false); cleanup.resolve(); await pending
    const last = await read(id); expect(last.status).toBe('interrupted')
    await writeFile(join(root,`${id}.json`),JSON.stringify({ ...last, status:'running' }))
    const run = vi.fn(async (input: string) => result(input)); jobs = new Jobs(root, run)
    expect((await jobs.status(id,'t')).status).toBe('interrupted'); expect((await read(id)).status).toBe('interrupted'); expect(run).not.toHaveBeenCalled()
    await jobs.resume(id,'t',signal()); await until(async () => expect((await jobs!.status(id,'t')).status).toBe('completed'))
  })
  it('does not follow traversal ids, hardlinked ledgers or junction ancestors', async () => {
    jobs = new Jobs(root, async input => result(input))
    for (const id of ['../other','C:\\outside','test.json',`${randomUUID()}\n`]) await expect(jobs.status(id,'t')).rejects.toMatchObject({code:'JOB_NOT_FOUND'})
    const id = randomUUID(); const outside = join(dir,'outside'); await mkdir(outside); await mkdir(root)
    const external = join(outside,'private.json'); await writeFile(external,'{}'); await link(external,join(root,`${id}.json`))
    await expect(jobs.status(id,'t')).rejects.toMatchObject({code:'INVALID_PATH'}); expect(await readFile(external,'utf8')).toBe('{}')
    await jobs.dispose(); const alias = join(dir,'alias'); await symlink(outside,alias,'junction'); jobs = new Jobs(join(alias,'jobs'),async i => result(i))
    await expect(jobs.start(['x'],options,'t',signal())).rejects.toMatchObject({code:'INVALID_PATH'}); expect(await readdir(outside)).toEqual(['private.json'])
  })
})
