import type { Context } from '@deepseek-ai/cordis'
import type { JobHooks, JobSpec } from '@deepseek-ai/dsh-jobs'
import type { ToolRunContext } from '@deepseek-ai/dsh-tools'
import type { ParseRequest, WerdenWorkspaceService } from '@werden-science/dsh-workspace'
import { describe, expect, it, vi } from 'vitest'
import { ParseJobNotice } from '../src/parse-job-notice.ts'

function fixture() {
  let handler: (event: { type: string; payload: Record<string, string> }) => void
  let launched: JobSpec | undefined
  let hooks: JobHooks | undefined
  let row = { jobId: 'parse-job', sessionId: 'session', topicId: 'topic', sourceId: 'paper', status: 'queued' } as ParseRequest
  const start = vi.fn((spec: JobSpec) => {
    launched = spec
    hooks = spec.run({} as Parameters<JobSpec['run']>[0])
  })
  const emit = (sessionId = row.sessionId) => handler({ type: 'parse-request-settled', payload: { jobId: row.jobId, sessionId, topicId: row.topicId } })
  const notice = new ParseJobNotice({ on: (_: string, fn: typeof handler) => { handler = fn }, get: () => ({ start }), logger: { debug: vi.fn() } } as unknown as Context,
    { parseRequests: { get: () => row } } as unknown as WerdenWorkspaceService)
  const exec = { agent: { id: row.sessionId }, callId: 'call', rootCallId: 'root' } as ToolRunContext
  return { notice, exec, start, emit, get row() { return row }, get spec() { return launched! }, get hooks() { return hooks! },
    settle() { row = { ...row, status: 'degraded', degraded: true, parseId: 'parse-version', reason: 'PDFJS_FALLBACK' }; emit() } }
}

describe('native parse notice wraps the durable request', () => {
  it('attaches once and resolves the matching committed terminal result', async () => {
    const f = fixture()
    expect(f.notice.attach(f.row, f.exec, true)).toBe('attached')
    expect(f.notice.attach(f.row, f.exec, false)).toBe('attached')
    expect(f.start).toHaveBeenCalledOnce()
    expect(f.spec).toMatchObject({ owner: 'session', toolCall: { callId: 'call', rootCallId: 'root' } })
    const settled = vi.fn()
    void f.hooks.done.then(settled)
    f.emit('other')
    f.emit()
    await Promise.resolve()
    expect(settled).not.toHaveBeenCalled()
    f.settle()
    const outcome = await f.hooks.done
    expect(outcome).toMatchObject({ status: 'completed', detail: 'degraded' })
    expect(JSON.parse(outcome.result!)).toMatchObject({ jobId: 'parse-job', parseId: 'parse-version', degraded: true })
    f.emit()
    expect(f.notice.attach(f.row, f.exec, false)).toBe('unavailable')
    expect(settled).toHaveBeenCalledOnce()
  })

  it.each(['owner cancellation', 'plugin disposal'])('does not cancel durable work on %s', async how => {
    const f = fixture()
    expect(f.notice.attach(f.row, f.exec, true)).toBe('attached')
    if (how === 'owner cancellation') f.hooks.cancel()
    else f.notice.dispose()
    expect(await f.hooks.done).toMatchObject({ status: 'killed' })
    expect(f.row.status).toBe('queued')
    f.settle()
    expect(f.row.parseId).toBe('parse-version')
    expect(f.notice.attach(f.row, f.exec, false)).toBe('unavailable')
    expect(f.start).toHaveBeenCalledOnce()
  })

  it('reports missing controller without losing the durable receipt', () => {
    const f = fixture()
    f.start.mockImplementationOnce(() => { throw new Error('no controller') })
    expect(f.notice.attach(f.row, f.exec, true)).toBe('unavailable')
    expect(f.notice.attach(f.row, f.exec, false)).toBe('unavailable')
    expect(f.start).toHaveBeenCalledOnce()
    expect(f.row.status).toBe('queued')
  })
})
