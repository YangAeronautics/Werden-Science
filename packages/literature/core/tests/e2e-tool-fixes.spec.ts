import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import { validateJsonSchemaValue, type ToolRunContext } from '@deepseek-ai/dsh-tools'
import * as workspace from '@werden-science/dsh-workspace'
import { describe, expect, it } from 'vitest'
import { catalogTools } from '../src/catalog-tools.ts'
import { lookupIdentifier, searchSources } from '../src/sources.ts'
import { documentParameter } from '../src/survey-document.ts'

describe('E2E literature tool-call regressions (T-01, T-04, T-07)', () => {
  it('validates hydrated LibraryPaper output on werden_paper_import and werden_library_search', async () => {
    const root = mkdtempSync(join(tmpdir(), 'werden-lit-t01-'))
    const ctx = new Context()
    try {
      await ctx.plugin(workspace, { dataRoot: root }).await()
      const ws = ctx.werdenWorkspace
      ws.upsertTopic({ id: 't1', slug: 't1', title: 'Topic', phase: 'surveying', updatedAt: Date.now() })
      ws.bindSession({ sessionId: 's-lit', topicId: 't1', presetId: 'werden-literature', agentRevision: 1, state: 'active', title: 'Lit' })
      const tools = catalogTools(ws)
      const importTool = tools.find(t => t.name === 'werden_paper_import')!
      const searchTool = tools.find(t => t.name === 'werden_library_search')!
      const exec = { signal: new AbortController().signal, agent: { id: 's-lit' } } as unknown as ToolRunContext
      const imported = await importTool.execute({
        paper: {
          source: 'openalex', sourceId: 'W123', title: 'Sparse Attention Survey', url: 'https://openalex.org/W123',
          authors: ['A. Author'], year: 2025, doi: '10.1234/sparse', arxiv: null, pmid: null,
        },
      }, exec)
      expect(() => validateJsonSchemaValue(importTool.output.schema, imported, 'value')).not.toThrow()
      const found = await searchTool.execute({ query: 'Sparse' }, exec)
      expect(() => validateJsonSchemaValue(searchTool.output.schema, found, 'value')).not.toThrow()
    } finally {
      await ctx.fiber.dispose()
      rmSync(root, { recursive: true, force: true })
    }
  })

  it('routes arXiv DOIs to arXiv, skips malformed Crossref items, and detects DBLP HTML responses', async () => {
    const requestedUrls: string[] = []
    const mockFetch: typeof fetch = async (input) => {
      const url = String(input)
      requestedUrls.push(url)
      if (url.includes('export.arxiv.org')) {
        return new Response('<feed><entry><id>http://arxiv.org/abs/2004.05150v2</id><title>Longformer</title><published>2020-04-10T00:00:00Z</published><author><name>Iz Beltagy</name></author></entry></feed>', { status: 200 })
      }
      if (url.includes('api.crossref.org')) {
        return new Response(JSON.stringify({ message: { items: [{ DOI: '10.1/missing-title' }, { DOI: '10.1/valid', title: ['Valid Paper'], URL: 'https://doi.org/10.1/valid' }] } }), { status: 200 })
      }
      if (url.includes('dblp.org')) {
        return new Response('<!doctype html><html><body>Rate limited</body></html>', { status: 200 })
      }
      if (url.includes('api.openalex.org')) {
        return new Response(JSON.stringify({ results: [] }), { status: 200 })
      }
      if (url.includes('eutils.ncbi.nlm.nih.gov')) {
        return new Response(JSON.stringify({ esearchresult: { idlist: [] } }), { status: 200 })
      }
      return new Response('Not Found', { status: 404 })
    }

    const res = await lookupIdentifier('10.48550/arxiv.2004.05150', new AbortController().signal, { fetch: mockFetch })
    expect(res.paper?.title).toBe('Longformer')
    expect(requestedUrls.some(u => u.includes('export.arxiv.org'))).toBe(true)
    expect(requestedUrls.some(u => u.includes('api.crossref.org'))).toBe(false)

    const search = await searchSources('sparse attention', new AbortController().signal, { fetch: mockFetch })
    const crossref = search.sources.find(s => s.source === 'crossref')
    const dblp = search.sources.find(s => s.source === 'dblp')
    expect(crossref?.degraded).toBe(false)
    expect(crossref?.papers).toHaveLength(1)
    expect(dblp?.degraded).toBe(true)
    expect(dblp?.reason).toContain('HTML')
  })

  it('exposes structured SurveyDocument fields on documentParameter', () => {
    const raw = documentParameter as unknown as { type: string; properties?: Record<string, unknown> }
    expect(raw.type).toBe('object')
    expect(raw.properties?.brief).toBeDefined()
    expect(raw.properties?.cognition).toBeDefined()
    expect(raw.properties?.papers).toBeDefined()
  })
})
