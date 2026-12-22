import { describe, expect, it, vi } from 'vitest'

type Status = Record<string, unknown>
type Handler = (
  ctx: unknown, ws: unknown, route: string, method: string,
  readBody: () => Promise<Record<string, unknown>>, signal: AbortSignal,
) => Promise<Status>

let handle: Handler
let ws: { preferences: { getPreferences: () => { mineruChannel: string } } }
async function load() {
  ws = { preferences: { getPreferences: () => ({ mineruChannel: 'cloud' }) } }
  vi.resetModules()
  handle = (await import('../src/ingest-and-engines.ts')).handleIngestAndEngines as unknown as Handler
}
const supervisor = {
  getStatus: () => ({ paused: false, running: false, total: 0, done: 0, jobs: [], lastError: null }),
}
function call(retriever: unknown, path = 'ingest/status'): Promise<Status> {
  const ctx = {
    get: (key: string) => (key === 'werdenRetriever' ? retriever : key === 'werdenIngest' ? supervisor : undefined),
  }
  return handle(ctx, ws, path, 'GET', async () => ({}), new AbortController().signal)
}

describe('ingest/status never blocks on the DigUp probe', () => {
  it('answers immediately with "not probed yet" while a cold worker would still be loading', async () => {
    await load()
    let probed = false
    const never = { status: () => { probed = true; return new Promise(() => {}) } }
    const settled = await Promise.race([
      call(never),
      new Promise<'timeout'>(resolve => setTimeout(() => resolve('timeout'), 1_000)),
    ])
    expect(settled).not.toBe('timeout')
    const body = settled as Status
    expect(body.mineruChannel).toBe('cloud')
    expect(body.degraded).toBe(false)
    expect(body.digup).toMatchObject({ degraded: false, mode: 'keyword' })
    expect(String((body.digup as { reason?: string }).reason)).toContain('尚未探明')
    // The background probe was started, but nobody awaited it.
    expect(probed).toBe(true)
  })

  it('projects the cached tier once the shared probe has answered', async () => {
    await load()
    const warm = { status: async () => ({ tier: 'R2' as const, mode: 'image' as const, degraded: false, indexedTexts: 5, indexedFigures: 2 }) }
    await call(warm) // starts the detached probe
    await new Promise<void>(resolve => setTimeout(resolve, 20))
    const body = await call(warm)
    expect(body.digup).toMatchObject({ tier: 'R2', mode: 'image', degraded: false, indexedTexts: 5, indexedFigures: 2 })
  })

  it('settings/engines reads the same cache instead of probing', async () => {
    await load()
    const never = { status: () => new Promise(() => {}) }
    const settled = await Promise.race([
      call(never, 'settings/engines'),
      new Promise<'timeout'>(resolve => setTimeout(() => resolve('timeout'), 1_000)),
    ])
    expect(settled).not.toBe('timeout')
    expect(typeof (settled as Status).degraded).toBe('boolean')
  })
})
