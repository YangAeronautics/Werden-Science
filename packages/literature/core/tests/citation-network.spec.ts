import { expect, it, vi } from 'vitest'
import { queryCitationNetwork } from '../src/citation-network.ts'

function response(payload: unknown, ok = true, status = 200): Response {
  return new Response(JSON.stringify(payload), { status, headers: { 'content-type': 'application/json' } })
}

function execFor(signal: AbortSignal) {
  return { signal, agent: { id: 'agent-1' } } as never
}

function workspaceFor(paper: Record<string, unknown>) {
  return {
    getBinding: vi.fn(() => ({ sessionId: 'session-1', topicId: 'topic-1', presetId: 'werden-literature', state: 'active' })),
    topicOfSession: vi.fn(() => ({ id: 'topic-1' })),
    paperCatalog: { get: vi.fn(() => paper) },
  } as never
}

it('resolves an exact OpenAlex seed and returns traceable references and cited-by rows', async () => {
  const fetchImpl = vi.fn<typeof fetch>(async (input) => {
    const url = String(input)
    if (url.includes('/works/W1')) return response({ id: 'https://openalex.org/W1', display_name: 'Seed', publication_year: 2024, referenced_works: ['https://openalex.org/W2'] })
    if (url.includes('/works/W2')) return response({ id: 'https://openalex.org/W2', display_name: 'Reference', publication_year: 2020, doi: 'https://doi.org/10.1234/ref' })
    return response({ meta: { count: 1 }, results: [{ id: 'https://openalex.org/W3', display_name: 'Citing', publication_year: 2025 }] })
  })
  const result = await queryCitationNetwork(workspaceFor({ paperId: 'p1', source: 'openalex', sourceId: 'https://openalex.org/W1', title: 'Seed', authors: [], year: 2024, doi: null, arxiv: null, pmid: null, url: '', topicIds: ['topic-1'], sources: [{ source: 'openalex', sourceId: 'https://openalex.org/W1', url: 'https://openalex.org/W1' }] }), { paperId: 'p1', direction: 'both', fetchImpl, signal: new AbortController().signal, exec: execFor(new AbortController().signal) })
  expect(result.seed?.openalexId).toBe('https://openalex.org/W1')
  expect(result.links.map(link => [link.relationship, link.target.openalexId])).toEqual([['references', 'https://openalex.org/W2'], ['cited-by', 'https://openalex.org/W3']])
  expect(result.links[0]?.target.title).toBe('Reference')
  expect(fetchImpl).toHaveBeenCalledTimes(3)
})

it('uses DOI only for exact seed resolution and reports missing identity as visible degradation', async () => {
  const result = await queryCitationNetwork(workspaceFor({ paperId: 'p2', source: 'crossref', sourceId: '10.9999/example', title: 'No OpenAlex ID', authors: [], year: 2023, doi: '10.9999/example', arxiv: null, pmid: null, url: '', topicIds: ['topic-1'], sources: [] }), { paperId: 'p2', fetchImpl: vi.fn(async () => response({})), signal: new AbortController().signal, exec: execFor(new AbortController().signal) })
  expect(result.degraded).toBe(true)
  expect(result.links).toEqual([])
  expect(result.reason).toContain('OpenAlex')
})

it('rejects a paper from another topic and propagates cancellation', async () => {
  const foreign = workspaceFor({ paperId: 'p3', source: 'openalex', sourceId: 'W3', title: 'Foreign', authors: [], year: 2023, doi: null, arxiv: null, pmid: null, url: '', topicIds: ['other'], sources: [{ source: 'openalex', sourceId: 'W3', url: 'https://openalex.org/W3' }] })
  await expect(queryCitationNetwork(foreign, { paperId: 'p3', signal: new AbortController().signal, exec: execFor(new AbortController().signal) })).rejects.toThrow('不属于当前课题')
  const controller = new AbortController()
  controller.abort(new Error('stop'))
  await expect(queryCitationNetwork(workspaceFor({ paperId: 'p4', source: 'openalex', sourceId: 'W4', title: 'Seed', authors: [], year: 2023, doi: null, arxiv: null, pmid: null, url: '', topicIds: ['topic-1'], sources: [{ source: 'openalex', sourceId: 'W4', url: 'https://openalex.org/W4' }] }), { paperId: 'p4', signal: controller.signal, exec: execFor(controller.signal) })).rejects.toThrow('stop')
})
