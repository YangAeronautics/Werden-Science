import { expect, it, vi } from 'vitest'
import { SNAPSHOT_REFRESH_EVENT_RE, watchLibraryUpdates } from '../src/client/research-source.ts'

it('refreshes once per ingest batch and resumes at its cursor, aborting an in-flight wait', async () => {
  const ac = new AbortController()
  const refresh = vi.fn(async () => undefined)
  const fetcher = vi.fn<typeof fetch>()
    .mockResolvedValueOnce(Response.json({cursor: 9, events: [{type: 'ingest-updated'}, {type: 'ingest-updated'}]}))
    .mockImplementationOnce(async (_url, init) => {
      expect(init?.signal).toBe(ac.signal)
      ac.abort(); throw ac.signal.reason
    })
  await watchLibraryUpdates(3, ac.signal, refresh, fetcher)
  expect(fetcher.mock.calls.map(([url]) => String(url))).toEqual(['/werden/api/events?after=3&waitMs=20000', '/werden/api/events?after=9&waitMs=20000'])
  expect(refresh).toHaveBeenCalledTimes(1)
})

it('forwards the per-package progress emitted by the managed downloader', async () => {
  const ac = new AbortController()
  const progress = { name: 'model.gguf', bytes: 40, total: 100 }
  const refresh = vi.fn(async () => { ac.abort() })
  const fetcher = vi.fn<typeof fetch>().mockResolvedValueOnce(Response.json({cursor: 1,
    events: [{ type: 'digup-model-progress', payload: { ...progress, state: 'downloading' } }],
  }))
  await watchLibraryUpdates(0, ac.signal, refresh, fetcher)
  expect(refresh).toHaveBeenCalledExactlyOnceWith(progress)
})

it('refreshes node renames and coalesces a proposal arriving in the next batch', async () => {
  const ac = new AbortController()
  const refresh = vi.fn(async () => undefined)
  const fetcher = vi.fn<typeof fetch>()
    .mockResolvedValueOnce(Response.json({cursor: 5, events: [{type: 'node-upserted'}]}))
    .mockResolvedValueOnce(Response.json({cursor: 8, events: [{type: 'question-canvas-updated'}, {type: 'node-upserted'}]}))
    .mockImplementationOnce(async () => { ac.abort(); throw ac.signal.reason })
  await watchLibraryUpdates(3, ac.signal, refresh, fetcher)
  expect(refresh).toHaveBeenCalledTimes(2)
  expect(fetcher.mock.calls.map(([url]) => String(url))).toEqual([
    '/werden/api/events?after=3&waitMs=20000', '/werden/api/events?after=5&waitMs=20000', '/werden/api/events?after=8&waitMs=20000',
  ])
})

it('refreshes for plan changes but not ordinary streamed tokens', async () => {
  const ac = new AbortController()
  const refresh = vi.fn(async () => undefined)
  const fetcher = vi.fn<typeof fetch>()
    .mockResolvedValueOnce(Response.json({cursor: 1, events: [{type: 'session-message', payload: {eventType: 'text/delta'}}]}))
    .mockResolvedValueOnce(Response.json({cursor: 2, events: [{type: 'session-message', payload: {eventType: 'todo/write'}}]}))
    .mockImplementationOnce(async () => { ac.abort(); throw ac.signal.reason })
  await watchLibraryUpdates(0, ac.signal, refresh, fetcher)
  expect(refresh).toHaveBeenCalledTimes(1)
})

it('matches and refreshes for material, experiment V1/V2, knowledge, parse, and digup live events', async () => {
  for (const eventType of [
    'text-materials-curated',
    'experiment-upserted',
    'experiment.v2.metric.upserted',
    'knowledge-updated',
    'parse-request-settled',
    'material-ingest',
    'digup-status-updated',
  ]) {
    expect(SNAPSHOT_REFRESH_EVENT_RE.test(eventType), `expected ${eventType} to match`).toBe(true)
  }
  expect(SNAPSHOT_REFRESH_EVENT_RE.test('session-message')).toBe(false)

  const ac = new AbortController()
  const refresh = vi.fn(async () => undefined)
  const fetcher = vi.fn<typeof fetch>()
    .mockResolvedValueOnce(Response.json({ cursor: 11, events: [{ type: 'text-materials-curated' }] }))
    .mockResolvedValueOnce(Response.json({ cursor: 12, events: [{ type: 'experiment.v2.metric.upserted' }] }))
    .mockResolvedValueOnce(Response.json({ cursor: 13, events: [{ type: 'knowledge-updated' }] }))
    .mockResolvedValueOnce(Response.json({ cursor: 14, events: [{ type: 'parse-request-settled' }] }))
    .mockImplementationOnce(async () => { ac.abort(); throw ac.signal.reason })

  await watchLibraryUpdates(10, ac.signal, refresh, fetcher)
  expect(refresh).toHaveBeenCalledTimes(4)
})
