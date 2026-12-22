import { describe, expect, it, vi } from 'vitest'

async function fresh() {
  vi.resetModules()
  // Import the cache module itself, not the bridge entry: the entry pulls the whole route graph and
  // a module reload per case made this file time out under load.
  const mod = await import('../src/retrieval-snapshot.ts')
  return mod.snapshotRetrieval as (ctx: unknown, ws?: unknown) => Record<string, unknown>
}
const ctxWith = (retriever: unknown) => ({ get: (key: string) => (key === 'werdenRetriever' ? retriever : undefined) })
const tick = () => new Promise<void>(resolve => setTimeout(resolve, 0))

describe('snapshot retrieval projection', () => {
  it('never blocks the first snapshot and fills the real R2 tier in the background', async () => {
    const retrieval = await fresh()
    const ctx = ctxWith({ status: async () => ({ tier: 'R2', mode: 'image', degraded: false }) })
    const first = retrieval(ctx)
    expect(first).toMatchObject({ mode: 'keyword', degraded: true })
    expect(String(first.reason)).toContain('尚未探明')
    await tick()
    expect(retrieval(ctx)).toEqual({ mode: 'image', degraded: false, reason: null, tier: 'R2' })
  })

  it('keeps a known tier when a later probe is slow or fails', async () => {
    const retrieval = await fresh()
    const slow = vi.fn(async () => { await new Promise(r => setTimeout(r, 50)); return { tier: 'R0' as const, mode: 'keyword' as const, degraded: true, reason: 'EMBEDDING_UNAVAILABLE' } })
    const ws = {}
    retrieval(ctxWith({ status: async () => ({ tier: 'R2', mode: 'image', degraded: false }) }), ws)
    await tick()
    const now = Date.now
    Date.now = () => now() + 31_000
    try {
      // Stale cache: return the last known tier immediately and refresh detached.
      expect(retrieval(ctxWith({ status: slow }), ws)).toMatchObject({ tier: 'R2', mode: 'image', degraded: false })
      await new Promise(r => setTimeout(r, 120))
      expect(slow).toHaveBeenCalledTimes(1)
      expect(retrieval(ctxWith(undefined), ws)).toMatchObject({ tier: 'R0', degraded: true, reason: 'EMBEDDING_UNAVAILABLE' })
    } finally { Date.now = now }
  })

  it('waits out a cold DigUp worker without ever calling it a probe failure', async () => {
    const retrieval = await fresh()
    const slowStatus = async () => { await new Promise(r => setTimeout(r, 300)); return { tier: 'R2' as const, mode: 'image' as const, degraded: false } }
    const ctx = ctxWith({ status: slowStatus })
    const first = retrieval(ctx)
    expect(String(first.reason)).toContain('尚未探明')
    expect(String(first.reason)).not.toContain('探测失败')
    await new Promise(r => setTimeout(r, 60))
    expect(String((retrieval(ctx) as { reason?: string }).reason)).not.toContain('探测失败')
    await new Promise(r => setTimeout(r, 320))
    expect(retrieval(ctx)).toMatchObject({ tier: 'R2', mode: 'image', degraded: false })
  })

  it('keeps "not probed yet" when our own probe budget aborts', async () => {
    const retrieval = await fresh()
    const aborted = Object.assign(new Error('aborted'), { name: 'AbortError' })
    const ctx = ctxWith({ status: async () => { throw aborted } })
    retrieval(ctx)
    await tick()
    const value = retrieval(ctx) as { degraded?: boolean; reason?: string }
    expect(value.degraded).toBe(true)
    expect(String(value.reason)).toContain('尚未探明')
    expect(String(value.reason)).not.toContain('探测失败')
  })

  it('nudges the open workbench once the real tier arrives', async () => {
    const retrieval = await fresh()
    const appendEvent = vi.fn()
    retrieval(ctxWith({ status: async () => ({ tier: 'R2', mode: 'image', degraded: false }) }), { appendEvent })
    await tick()
    expect(appendEvent).toHaveBeenCalledWith('digup-status-updated', { tier: 'R2', mode: 'image', degraded: false })
  })

  it('distinguishes a missing retriever from a failed probe', async () => {
    const missing = await fresh()
    const missingCtx = ctxWith(undefined)
    missing(missingCtx)
    await tick()
    expect(missing(missingCtx)).toMatchObject({ mode: 'keyword', degraded: true })
    expect(String((missing(missingCtx) as { reason?: string }).reason)).toContain('未启用')

    const failed = await fresh()
    const failedCtx = ctxWith({ status: async () => { throw new Error('worker busy') } })
    failed(failedCtx)
    await tick()
    const value = failed(failedCtx) as { degraded?: boolean; reason?: string }
    expect(value.degraded).toBe(true)
    expect(String(value.reason)).toContain('探测失败')
  })
  it('keeps the cached tier when the workspace refuses the status nudge', async () => {
    const retrieval = await fresh()
    const refusing = { appendEvent: () => { throw new Error('inactive workspace') } }
    expect(retrieval(ctxWith({ status: async () => ({ tier: 'R2', mode: 'image', degraded: false }) }), refusing)).toMatchObject({ mode: 'keyword' })
    await tick()
    expect(retrieval(ctxWith(undefined), refusing)).toEqual({ mode: 'image', degraded: false, reason: null, tier: 'R2' })
  })
})
