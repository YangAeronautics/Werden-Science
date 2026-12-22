import type { Context } from '@deepseek-ai/cordis'
import { describe, expect, it, vi } from 'vitest'
import { invalidateRetrieval, rememberRetrieval, snapshotRetrieverStatus } from '../src/retrieval-snapshot.ts'

const ready = { tier: 'R2', mode: 'image', degraded: false, reason: null, indexedTexts: 8 } as const
const missing = { tier: 'R0', mode: 'keyword', degraded: true, reason: 'missing' } as const
const context = (status: () => Promise<unknown>) => ({ get: () => ({ status }) }) as unknown as Pick<Context, 'get'>

function pending<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>(done => { resolve = done })
  return { promise, resolve }
}

const settle = async () => { for (let i = 0; i < 8; i++) await Promise.resolve() }

describe('workspace retrieval status', () => {
  it('neither leaks a previous workspace tier nor lets a slow probe overwrite explicit status', async () => {
    const old = pending<typeof missing>()
    const ctx = context(() => old.promise)
    const ws = { appendEvent: vi.fn() }
    const other = { appendEvent: vi.fn() }
    expect(snapshotRetrieverStatus(ctx, ws)).toEqual({ probed: false })
    rememberRetrieval(ctx, ready, ws)
    expect(snapshotRetrieverStatus(ctx, other)).toEqual({ probed: false })
    old.resolve(missing)
    await settle()
    expect(snapshotRetrieverStatus(ctx, ws)).toEqual({ probed: true, detail: ready })
    expect(snapshotRetrieverStatus(ctx, other).detail).toEqual(missing)
    expect(ws.appendEvent).not.toHaveBeenCalled()
  })

  it('refreshes after a path change even when the old path probe has not settled', async () => {
    const old = pending<typeof missing>()
    const status = vi.fn<() => Promise<unknown>>().mockReturnValueOnce(old.promise).mockResolvedValueOnce(ready)
    const ctx = context(status)
    expect(snapshotRetrieverStatus(ctx)).toEqual({ probed: false })
    invalidateRetrieval(ctx)
    expect(snapshotRetrieverStatus(ctx)).toEqual({ probed: false })
    await settle()
    old.resolve(missing)
    await settle()
    expect(snapshotRetrieverStatus(ctx).detail).toEqual(ready)
    expect(status).toHaveBeenCalledTimes(2)
  })
})
