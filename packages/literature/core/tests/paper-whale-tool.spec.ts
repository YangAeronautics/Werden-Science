import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import type { ToolDefinition, ToolRunContext } from '@deepseek-ai/dsh-tools'
import * as agents from '@werden-science/dsh-agents'
import * as workspace from '@werden-science/dsh-workspace'
import { describe, expect, it, vi } from 'vitest'
import * as literature from '../src/index.ts'
import {
  buildPaperWhaleQuery,
  buildPythonSubprocessEnv,
  paperWhaleTools,
  resolvePaperWhaleScriptPath,
  resolvePython39Command,
  sanitizeOutputSubdir,
  throwIfAborted,
} from '../src/paper-whale-tool.ts'

// Mirror the public arXiv query/metadata response cache, so search/run use the
// real Python parser and ranking without making network requests.
function seedArxivCache(runDir: string, ids: readonly string[], total: number, query: string) {
  function seed(group: string, params: Record<string, string | number>, entries: readonly string[]) {
    const queryString = new URLSearchParams(Object.entries(params).map(([key, value]) => [key, String(value)]))
    const url = `https://export.arxiv.org/api/query?${queryString}`
    const key = createHash('sha256').update(url).digest('hex')
    const dir = join(runDir, '_cache', group)
    mkdirSync(dir, { recursive: true })
    const atom = entries.map(id => `<entry><id>https://arxiv.org/abs/${id}v1</id><title>Whale fixture ${id}</title><summary>Fixture abstract.</summary><published>2026-04-10T00:00:00Z</published><author><name>Fixture Author</name></author></entry>`).join('')
    writeFileSync(join(dir, `${key}.xml`), `<feed xmlns="http://www.w3.org/2005/Atom" xmlns:opensearch="http://a9.com/-/spec/opensearch/1.1/"><opensearch:totalResults>${total}</opensearch:totalResults>${atom}</feed>`)
  }
  for (let start = 0; start < ids.length; start += 100) {
    const entries = ids.slice(start, start + 100)
    seed('arxiv-search', { search_query: query, start, max_results: entries.length, sortBy: 'relevance', sortOrder: 'descending' }, entries)
  }
  const sorted = [...ids].sort()
  for (let start = 0; start < sorted.length; start += 50) {
    const entries = sorted.slice(start, start + 50)
    seed('arxiv-metadata', { id_list: entries.join(','), max_results: entries.length }, entries)
  }
}

describe('werden_paper_whale native literature tool', () => {
  it('builds auditable arXiv boolean queries, strips subprocess secrets, and validates arguments', () => {
    const query = buildPaperWhaleQuery(
      [
        ['embodied AI', 'robotic', 'robotic'],
        ['chip', 'accelerator'],
      ],
      { from: '2024-01-01', to: '2026-07-22' },
    )
    expect(query).toBe(
      '(all:"embodied AI" OR all:"robotic") AND (all:"chip" OR all:"accelerator") AND submittedDate:[20240101000000 TO 20260722235959]',
    )

    expect(() => buildPaperWhaleQuery([])).toThrow(/termGroups/)
    expect(() => buildPaperWhaleQuery([['bad"term']])).toThrow(/引号/)
    expect(() => buildPaperWhaleQuery([['test']], { from: '2026-08-01', to: '2026-01-01' })).toThrow(/dateFrom/)

    expect(sanitizeOutputSubdir()).toBe('literature_output')
    expect(sanitizeOutputSubdir('trial_v1')).toBe('trial_v1')
    expect(() => sanitizeOutputSubdir('../escape')).toThrow(/outputSubdir/)
    expect(() => sanitizeOutputSubdir('a/b')).toThrow(/outputSubdir/)

    const prevKey = process.env.OPENAI_API_KEY
    const prevOpenAlex = process.env.OPENALEX_API_KEY
    process.env.OPENAI_API_KEY = 'sk-secret-must-not-leak'
    process.env.OPENALEX_API_KEY = 'openalex-test-key'
    try {
      const subEnv = buildPythonSubprocessEnv()
      expect(subEnv.PYTHONUTF8).toBe('1')
      expect(subEnv.OPENAI_API_KEY).toBeUndefined()
      expect(subEnv.OPENALEX_API_KEY).toBe('openalex-test-key')
    } finally {
      if (prevKey === undefined) delete process.env.OPENAI_API_KEY
      else process.env.OPENAI_API_KEY = prevKey
      if (prevOpenAlex === undefined) delete process.env.OPENALEX_API_KEY
      else process.env.OPENALEX_API_KEY = prevOpenAlex
    }
  })

  // Budget note: both Python-backed cases below spawn real interpreters (and `resolvePython39Command`
  // probes candidates); on a Windows host with a cold AV scan each spawn costs seconds. Only the
  // wall-clock budget moves, every assertion stays as written.
  it('resolves bundled paper_whale.py and passes built-in self-test', async () => {
    const scriptPath = resolvePaperWhaleScriptPath()
    expect(existsSync(scriptPath)).toBe(true)
    const pythonCmd = await resolvePython39Command()
    expect(pythonCmd).not.toBeNull()
    const stdout = execFileSync(pythonCmd!, ['-B', scriptPath, 'self-test'], {
      encoding: 'utf8',
      windowsHide: true,
      env: buildPythonSubprocessEnv(),
    })
    expect(stdout).toContain('paper_whale.py self-test passed')
  }, 30_000)

  async function setupImportBudgetScenario() {
    const ctx = new Context()
    const root = mkdtempSync(join(tmpdir(), 'werden-whale-import-budget-'))
    try {
      ctx.provide('workspaceRegistry', { create: async () => ({ id: 'science-root' }) })
      ctx.provide('sessionController', { create: async (r: { sessionId: string; agentPreset: string }) => r })
      await ctx.plugin(workspace, { dataRoot: root }).await()
      await ctx.plugin(agents).await()
      const queueFulltext = vi.fn(async (paperIds: readonly string[], _topicId: string, _signal: AbortSignal) => ({ jobId: 'fulltext-job', total: paperIds.length, status: 'running' }))
      ctx.provide('werdenScansci', { queueFulltext })
      const fiber = ctx.plugin(literature, { autoOrganize: false })
      await fiber.await()
      const ws = ctx.werdenWorkspace
      const topicId = 't-whale-cap'
      ws.upsertTopic({ id: topicId, slug: 'whale-cap', title: 'Whale cap', phase: 'surveying', updatedAt: 0 })
      const session = await ctx.werdenAgents.ensureSession({ presetId: 'werden-literature', topicId })
      const tool = ctx.werdenAgents.listDomains()[0]!.tools.find(tool => tool.name === 'werden_paper_whale')!
      const exec = { agent: { id: session.sessionId }, signal: new AbortController().signal } as ToolRunContext
      const survey = await ctx.werdenObjects.create('survey', topicId, null, { title: 'Whale cap' })
      const termGroups = [['fixture']]
      const ids = Array.from({ length: 201 }, (_, i) => `2604.${String(201 - i).padStart(5, '0')}`)
      const runDir = join(ws.pathFor('libraryDerived'), 'paper-whale', topicId, 'budget')
      const runArgs = { termGroups, outputSubdir: 'budget', maxResults: ids.length, skipDoiDiscovery: true }
      type Result = { importedCount: number; importedPaperIds: string[]; count: number; totalHits: number; truncated: boolean; degraded: boolean; reason: string; sortBy: string; fulltextJobId: string; fulltextQueuedCount: number; importResults: { sourceId: string; paperId: string | null; degraded: boolean; reason: string }[] }
      const execute = async (mode: string, importLimit?: number) => await tool.execute(
        { ...runArgs, mode, ...(mode === 'search' || mode === 'preview' ? { objectId: survey.id } : {}), ...(importLimit === undefined ? {} : { importLimit }) }, exec,
      ) as Result
      const catalog = () => ws.paperCatalog.list(topicId, 250, 0)
      return {
        ctx, ws, fiber, tool, exec, survey, queueFulltext, termGroups, ids, runDir, topicId, execute, catalog,
        cleanup: async () => {
          await ctx.fiber.dispose()
          rmSync(root, { recursive: true, force: true, maxRetries: 5 })
        },
      }
    } catch (error) {
      await ctx.fiber.dispose()
      rmSync(root, { recursive: true, force: true, maxRetries: 5 })
      throw error
    }
  }

  it('rejects importLimit above 200 in every mode and keeps preview out of the catalog', async () => {
    const s = await setupImportBudgetScenario()
    try {
      for (const mode of ['preview', 'search', 'run', 'enrich']) {
        await expect(s.execute(mode, 201)).rejects.toThrow(/0 到 200/)
      }
      expect(await s.execute('preview', 200)).toMatchObject({ fulltextQueueStatus: 'not_applicable', importedCount: 0, publishedAssets: [] })
      expect(existsSync(s.runDir)).toBe(false)
      await s.fiber.dispose()
      expect(s.ctx.werdenAgents.listDomains().some(domain => domain.presetId === 'werden-literature')).toBe(false)
    } finally {
      await s.cleanup()
    }
  }, 30_000)

  it('keeps search out of the catalog while returning ranked results', async () => {
    const s = await setupImportBudgetScenario()
    try {
      seedArxivCache(s.runDir, s.ids, 420, buildPaperWhaleQuery(s.termGroups))
      expect(await s.execute('search', 200)).toMatchObject({ count: 201, importedCount: 0, totalHits: 420, truncated: true, sortBy: 'relevance', degraded: true, publishedAssets: [] })
      expect((await s.ctx.werdenObjects.inspect(s.survey.id)).assets).toEqual([])
      expect(s.catalog()).toEqual([])
      await s.fiber.dispose()
      expect(s.ctx.werdenAgents.listDomains().some(domain => domain.presetId === 'werden-literature')).toBe(false)
    } finally {
      await s.cleanup()
    }
  }, 30_000)

  it('caps default run imports at 200 ranked records and queues fulltext once', async () => {
    const s = await setupImportBudgetScenario()
    try {
      seedArxivCache(s.runDir, s.ids, 420, buildPaperWhaleQuery(s.termGroups))
      expect(await s.execute('run', 0)).toMatchObject({ fulltextQueueStatus: 'not_queued', count: 201, importedCount: 0 })
      expect(s.catalog()).toEqual([])
      const run = await s.execute('run')
      expect(run).toMatchObject({ count: 201, importedCount: 200, totalHits: 420, truncated: true, degraded: true })
      expect(s.queueFulltext).toHaveBeenCalledWith(run.importedPaperIds, s.topicId, expect.any(AbortSignal))
      expect(run.fulltextJobId).toBe('fulltext-job')
      expect(run.fulltextQueuedCount).toBe(200)
      expect(run).toMatchObject({ fulltextQueueStatus: 'running', fulltextQueueReason: '' })
      expect(JSON.stringify(s.tool.output.render({} as never, run as never))).toContain('fulltextJobId=fulltext-job')
      expect(run.reason).toContain('已截断')
      const receipts = run.importResults
      expect(receipts).toHaveLength(200)
      expect(receipts.map(row => row.paperId)).toEqual(run.importedPaperIds)
      expect(receipts.at(-1)?.sourceId).toContain(s.ids[199]!)
      const members = s.catalog()
      expect(members).toHaveLength(200)
      const byPaper = new Map(members.map(paper => [paper.paperId, paper.arxiv]))
      expect(run.importedPaperIds.map(id => byPaper.get(id))).toEqual(s.ids.slice(0, 200))
      await s.fiber.dispose()
      expect(s.ctx.werdenAgents.listDomains().some(domain => domain.presetId === 'werden-literature')).toBe(false)
    } finally {
      await s.cleanup()
    }
  }, 30_000)

  it('caps default enrich imports at 200 ranked records and reports fulltext queue failure', async () => {
    const s = await setupImportBudgetScenario()
    try {
      seedArxivCache(s.runDir, s.ids, 420, buildPaperWhaleQuery(s.termGroups))
      // Prepare the same real raw retrieval artifact with search only; the real run/enrich
      // assertions stay in their own 30s cases so a full-suite slowdown cannot stack both.
      const search = await s.execute('search', 200)
      expect(search.importedCount).toBe(0)
      expect(s.catalog()).toEqual([])
      s.queueFulltext.mockRejectedValueOnce(new Error('queue unavailable'))
      const enriched = await s.execute('enrich')
      expect(enriched).toMatchObject({ degraded: true, fulltextJobId: '', fulltextQueuedCount: 0 })
      expect(enriched.reason).toContain('FULLTEXT_QUEUE_FAILED')
      expect(enriched).toMatchObject({ fulltextQueueStatus: 'failed', fulltextQueueReason: 'FULLTEXT_QUEUE_FAILED' })
      expect(enriched.reason).not.toContain('queue unavailable')
      const receipts = enriched.importResults
      expect(receipts).toHaveLength(200)
      expect(receipts.map(row => row.paperId)).toEqual(enriched.importedPaperIds)
      expect(receipts.at(-1)?.sourceId).toContain(s.ids[199]!)
      expect(enriched.importedCount).toBe(200)
      const members = s.catalog()
      expect(members).toHaveLength(200)
      const byPaper = new Map(members.map(paper => [paper.paperId, paper.arxiv]))
      expect(enriched.importedPaperIds.map(id => byPaper.get(id))).toEqual(s.ids.slice(0, 200))
      expect(members.some(paper => existsSync(join(s.ws.pathFor('librarySourcePapers'), paper.paperId, 'source.pdf')))).toBe(false)
      await s.fiber.dispose()
      expect(s.ctx.werdenAgents.listDomains().some(domain => domain.presetId === 'werden-literature')).toBe(false)
    } finally {
      await s.cleanup()
    }
  }, 30_000)

  it('uses library/derived + per-run cache, preserves retrieval rank, filters Zenodo DOI, publishes survey assets, and respects cancellation', async () => {
    const ctx = new Context()
    const root = mkdtempSync(join(tmpdir(), 'werden-paper-whale-'))
    try {
      ctx.provide('workspaceRegistry', { create: async () => ({ id: 'science-root' }) })
      ctx.provide('sessionController', { create: async (r: { sessionId: string; agentPreset: string }) => r })
      await ctx.plugin(workspace, { dataRoot: root }).await()
      await ctx.plugin(agents).await()
      await ctx.plugin(literature).await()

      const ws = ctx.werdenWorkspace
      ws.upsertTopic({ id: 't-whale', slug: 'whale-topic', title: 'AI 加速器鲸吞检索', phase: 'surveying', updatedAt: 0 })
      const sup = await ctx.werdenAgents.ensureSession({ presetId: 'werden-supervisor', topicId: 't-whale' })
      const lit = await ctx.werdenAgents.ensureSession({ presetId: 'werden-literature', topicId: 't-whale' })
      const surveyObj = await ctx.werdenObjects.create('survey', 't-whale', null, { title: 'KV 鲸吞调研对象' })

      const tools = ctx.werdenAgents.listDomains()[0]!.tools as readonly ToolDefinition[]
      const tool = tools.find(x => x.name === 'werden_paper_whale')
      expect(tool).toBeDefined()

      const exec = (id: string, signal = new AbortController().signal) =>
        ({ rootCallId: 'whale-call', agent: { id, session: { snapshotEvents: () => [] } }, signal }) as ToolRunContext

      // Rejects supervisor session (must be literature specialist session).
      await expect(
        tool!.execute({ mode: 'preview', termGroups: [['AI accelerator']] }, exec(sup.sessionId)),
      ).rejects.toThrow(/文献会话/)

      // Rejects non-existent survey objectId upfront.
      await expect(
        tool!.execute({ mode: 'preview', termGroups: [['AI accelerator']], objectId: '00000000-0000-0000-0000-000000000000' }, exec(lit.sessionId)),
      ).rejects.toThrow(/调研对象/)

      // Zero-network preview mode returns exact boolean query and compliant storage paths.
      const previewRes = (await tool!.execute(
        {
          mode: 'preview',
          termGroups: [
            ['AI accelerator', 'NPU'],
            ['inference'],
          ],
          dateFrom: '2024-01-01',
          dateTo: '2025-12-31',
          outputSubdir: 'run_01',
          objectId: surveyObj.id,
        },
        exec(lit.sessionId),
      )) as { mode: string; query: string; outputDir: string; cacheDir: string; objectAddress: string | null; count: number }

      expect(previewRes.mode).toBe('preview')
      expect(previewRes.query).toBe(
        '(all:"AI accelerator" OR all:"NPU") AND (all:"inference") AND submittedDate:[20240101000000 TO 20251231235959]',
      )
      expect(previewRes.outputDir).toBe('library/derived/paper-whale/t-whale/run_01')
      expect(previewRes.cacheDir).toBe('library/derived/paper-whale/t-whale/run_01/_cache')
      expect(previewRes.objectAddress).toBe(`werden:survey/${surveyObj.id}`)

      // Cancelled AbortSignal fails immediately without touching disk.
      const aborted = new AbortController()
      aborted.abort(new DOMException('cancelled', 'AbortError'))
      await expect(
        tool!.execute({ mode: 'preview', termGroups: [['AI accelerator']] }, exec(lit.sessionId, aborted.signal)),
      ).rejects.toMatchObject({ name: 'AbortError' })

      // Offline enrich with skipDoiDiscovery: true on a fixture arxiv_raw.json:
      // - Rank 1 is newer 2604.99999 with a Zenodo repository DOI (must NOT lock catalog doi alias!)
      // - Rank 2 is older 2501.00001 (must NOT jump ahead of rank 1 when importLimit = 1!)
      // - Also plant a stale papers.json from an unrelated prior run to ensure cleanup removes it.
      const runDir = join(ws.pathFor('libraryDerived'), 'paper-whale', 't-whale', 'run_01')
      mkdirSync(runDir, { recursive: true })
      writeFileSync(
        join(runDir, 'papers.json'),
        JSON.stringify([{ title: 'STALE_GHOST_PAPER', identifiers: { arxiv: '1901.00001' } }]),
        'utf8',
      )
      writeFileSync(
        join(runDir, '_ids.json'),
        JSON.stringify({
          query: previewRes.query,
          count: 2,
          total_results: 420,
          truncated: true,
          sort_by: 'relevance',
          request_url: 'https://export.arxiv.org/api/query?sortBy=relevance',
        }),
        'utf8',
      )
      const rawFixture = [
        {
          arxiv_id: '2604.99999',
          arxiv_version: 1,
          retrieval_rank: 1,
          title: 'PolyKV Asymmetric Quantization Benchmark',
          authors: [
            { full_name: 'Ada Lovelace', given: null, family: null, orcid: null, affiliations: [], source: 'arxiv' },
          ],
          abstract: 'Shared KV cache pool for multi-agent LLM inference.',
          submitted: '2026-04-10T00:00:00Z',
          updated: '2026-04-12T00:00:00Z',
          doi: '10.5281/zenodo.19686729',
          journal_reference: null,
          comment: null,
          primary_category: 'cs.AR',
          categories: ['cs.AR', 'cs.LG'],
          links: {
            abstract: 'https://arxiv.org/abs/2604.99999',
            pdf: 'https://arxiv.org/pdf/2604.99999',
            doi: 'https://doi.org/10.5281/zenodo.19686729',
          },
        },
        {
          arxiv_id: '2501.00001',
          arxiv_version: 1,
          retrieval_rank: 2,
          title: 'Older Accelerator Baseline Study',
          authors: [
            { full_name: 'Grace Hopper', given: null, family: null, orcid: null, affiliations: [], source: 'arxiv' },
          ],
          abstract: 'Earlier baseline architecture.',
          submitted: '2025-01-10T00:00:00Z',
          updated: '2025-01-12T00:00:00Z',
          doi: null,
          journal_reference: null,
          comment: null,
          primary_category: 'cs.AR',
          categories: ['cs.AR'],
          links: {
            abstract: 'https://arxiv.org/abs/2501.00001',
            pdf: 'https://arxiv.org/pdf/2501.00001',
            doi: null,
          },
        },
      ]
      writeFileSync(join(runDir, 'arxiv_raw.json'), JSON.stringify(rawFixture, null, 2), 'utf8')

      const enrichRes = (await tool!.execute(
        {
          mode: 'enrich',
          outputSubdir: 'run_01',
          objectId: surveyObj.id,
          skipDoiDiscovery: true,
          importLimit: 1,
        },
        exec(lit.sessionId),
      )) as {
        mode: string
        runId: string
        count: number
        totalHits: number | null
        truncated: boolean
        sortBy: string
        requestUrl: string
        alreadyInLibraryCount: number
        withLocalPdfCount: number
        files: string[]
        objectAddress: string | null
        publishedAssets: string[]
        samplePapers: Array<{
          arxivId: string
          doi: string | null
          doiKind: string | null
          preprintYear: number | null
          publicationYear: number | null
          abstractSnippet: string
          paperId: string | null
          alreadyInLibrary: boolean
          hasPdf: boolean
          publicationStatus: string | null
          venue: string | null
        }>
        importedCount: number
        importedPaperIds: string[]
        qualitySummary: { counts?: { total?: number } } | null
        degraded: boolean
        reason: string
      }

      expect(enrichRes.mode).toBe('enrich')
      expect(enrichRes.runId).toMatch(/^[0-9a-f-]{36}$/i)
      expect(enrichRes.count).toBe(2)
      expect(enrichRes.totalHits).toBe(420)
      expect(enrichRes.truncated).toBe(true)
      expect(enrichRes.sortBy).toBe('relevance')
      expect(enrichRes.requestUrl).toContain('sortBy=relevance')
      expect(enrichRes.degraded).toBe(true)
      expect(enrichRes.reason).toContain('已截断')
      expect(enrichRes.alreadyInLibraryCount).toBe(0)
      expect(enrichRes.withLocalPdfCount).toBe(0)

      // Zero writes under topics/ export directory!
      expect(existsSync(join(ws.topicDir('whale-topic'), 'paper-whale'))).toBe(false)

      expect(enrichRes.files).toEqual(
        expect.arrayContaining([
          'library/derived/paper-whale/t-whale/run_01/arxiv_raw.json',
          'library/derived/paper-whale/t-whale/run_01/papers.json',
          'library/derived/paper-whale/t-whale/run_01/papers.bib',
          'library/derived/paper-whale/t-whale/run_01/metadata_quality.json',
          'library/derived/paper-whale/t-whale/run_01/metadata_quality.md',
        ]),
      )

      // Published into survey ObjectStore assets!
      expect(enrichRes.objectAddress).toBe(`werden:survey/${surveyObj.id}`)
      expect(enrichRes.publishedAssets).toEqual(
        expect.arrayContaining([
          'paper-whale-run_01-papers.bib',
          'paper-whale-run_01-metadata_quality.md',
          'paper-whale-run_01-metadata_quality.json',
        ]),
      )
      const inspected = await ctx.werdenObjects.inspect(surveyObj.id)
      expect(inspected.assets).toEqual(expect.arrayContaining(enrichRes.publishedAssets))

      // Rank 1 (2604.99999) was imported (NOT the older 2501.00001), and stale ghost paper was cleared!
      expect(enrichRes.importedCount).toBe(1)
      expect(enrichRes.importedPaperIds).toHaveLength(1)
      expect(enrichRes.samplePapers.map(p => p.arxivId)).toEqual(['2604.99999', '2501.00001'])
      expect(enrichRes.samplePapers[0]?.paperId).toBe(enrichRes.importedPaperIds[0])
      expect(enrichRes.samplePapers[0]?.doi).toBe('10.5281/zenodo.19686729')
      expect(enrichRes.samplePapers[0]?.doiKind).toBe('repository')
      expect(enrichRes.samplePapers[0]?.preprintYear).toBe(2026)
      expect(enrichRes.samplePapers[0]?.abstractSnippet).toContain('multi-agent LLM inference')
      expect(enrichRes.samplePapers[1]?.paperId).toBeNull()

      // Repository DOI did NOT lock canonical catalog doi; the imported title is searchable.
      const inCatalog = ws.paperCatalog.search('PolyKV Asymmetric Quantization', 't-whale', 10)
      expect(inCatalog).toHaveLength(1)
      expect(inCatalog[0]!.arxiv).toBe('2604.99999')
      expect(inCatalog[0]!.doi).toBeNull()

      const bib = readFileSync(join(runDir, 'papers.bib'), 'utf8')
      expect(bib).toContain('url = {https://arxiv.org/abs/2604.99999}')
      expect(bib).toContain('PolyKV Asymmetric Quantization Benchmark')

      // Running enrich again detects the paper is already in the shared library without duplication.
      const rerunRes = (await tool!.execute(
        {
          mode: 'enrich',
          outputSubdir: 'run_01',
          skipDoiDiscovery: true,
        },
        exec(lit.sessionId),
      )) as {
        alreadyInLibraryCount: number
        samplePapers: Array<{ paperId: string | null; alreadyInLibrary: boolean; hasPdf: boolean }>
      }
      expect(rerunRes.alreadyInLibraryCount).toBe(1)
      expect(rerunRes.samplePapers[0]?.alreadyInLibrary).toBe(true)
      expect(rerunRes.samplePapers[0]?.paperId).toBe(enrichRes.importedPaperIds[0])
      expect(rerunRes.samplePapers[0]?.hasPdf).toBe(false)
      // Omitting importLimit on run/enrich now defaults to importing into the paper library,
      // and re-importing an identical record must not create a duplicate catalog row.
      expect(ws.paperCatalog.search('PolyKV Asymmetric Quantization', 't-whale', 10)).toHaveLength(1)
    } finally {
      await ctx.fiber.dispose()
      rmSync(root, { recursive: true, force: true })
    }
  }, 90_000)

  it('normalizes non-Error abort reasons into DOMException AbortError without [object Object]', async () => {
    const ok = new AbortController()
    expect(() => throwIfAborted(ok.signal)).not.toThrow()

    const errAbort = new AbortController()
    const customErr = new DOMException('explicit cancel', 'AbortError')
    errAbort.abort(customErr)
    expect(() => throwIfAborted(errAbort.signal)).toThrow(customErr)

    const userAbort = new AbortController()
    userAbort.abort({ kind: 'user' })
    try {
      throwIfAborted(userAbort.signal)
      expect.unreachable('should throw')
    } catch (err) {
      expect(err).toBeInstanceOf(DOMException)
      expect((err as DOMException).name).toBe('AbortError')
      expect((err as DOMException).message).toContain('user')
      expect((err as DOMException).message).not.toContain('[object Object]')
    }

    const disposedAbort = new AbortController()
    disposedAbort.abort({ kind: 'disposed' })
    expect(() => throwIfAborted(disposedAbort.signal)).toThrow(/disposed/)

    const ctx = new Context()
    const root = mkdtempSync(join(tmpdir(), 'werden-whale-abort-'))
    try {
      ctx.provide('workspaceRegistry', { create: async () => ({ id: 'science-root' }) })
      ctx.provide('sessionController', { create: async (r: { sessionId: string; agentPreset: string }) => r })
      await ctx.plugin(workspace, { dataRoot: root }).await()
      await ctx.plugin(agents).await()
      const fiber = ctx.plugin(literature, { autoOrganize: false })
      await fiber.await()
      const ws = ctx.werdenWorkspace
      ws.upsertTopic({ id: 't-abort', slug: 'abort', title: 'Abort', phase: 'surveying', updatedAt: 0 })
      const lit = await ctx.werdenAgents.ensureSession({ presetId: 'werden-literature', topicId: 't-abort' })
      const tool = ctx.werdenAgents.listDomains()[0]!.tools.find(t => t.name === 'werden_paper_whale')!
      const exec = { agent: { id: lit.sessionId }, signal: userAbort.signal } as ToolRunContext
      await expect(
        tool.execute({ mode: 'preview', termGroups: [['test']] }, exec),
      ).rejects.toSatisfy((err: unknown) => err instanceof DOMException && err.name === 'AbortError' && err.message.includes('user') && !err.message.includes('[object Object]'))
      await fiber.dispose()
    } finally {
      await ctx.fiber.dispose()
      rmSync(root, { recursive: true, force: true, maxRetries: 5 })
    }
  })

  it('reuses arxiv-search Atom entries without redundant metadata fetches, degrades cleanly on enrich budget exhaustion, and opens per-host circuit breakers', async () => {
    const ctx = new Context()
    const root = mkdtempSync(join(tmpdir(), 'werden-whale-budget-cb-'))
    try {
      ctx.provide('workspaceRegistry', { create: async () => ({ id: 'science-root' }) })
      ctx.provide('sessionController', { create: async (r: { sessionId: string; agentPreset: string }) => r })
      await ctx.plugin(workspace, { dataRoot: root }).await()
      await ctx.plugin(agents).await()
      const fiber = ctx.plugin(literature, { autoOrganize: false })
      await fiber.await()

      const ws = ctx.werdenWorkspace
      const topicId = 't-budget'
      ws.upsertTopic({ id: topicId, slug: 'budget-cb', title: 'Budget CB', phase: 'surveying', updatedAt: 0 })
      const lit = await ctx.werdenAgents.ensureSession({ presetId: 'werden-literature', topicId })
      const tool = paperWhaleTools(ctx, { enrichBudgetSec: 0 })[0]!
      const exec = { agent: { id: lit.sessionId }, signal: new AbortController().signal } as ToolRunContext

      // Seed ONLY arxiv-search cache (NO arxiv-metadata cache!) to prove Atom entries are reused directly.
      const termGroups = [['budget test']]
      const query = buildPaperWhaleQuery(termGroups)
      const ids = ['2604.00010', '2604.00011']
      const runDir = join(ws.pathFor('libraryDerived'), 'paper-whale', topicId, 'budget_zero')
      const queryString = new URLSearchParams({
        search_query: query,
        start: '0',
        max_results: String(ids.length),
        sortBy: 'relevance',
        sortOrder: 'descending',
      })
      const url = `https://export.arxiv.org/api/query?${queryString}`
      const key = createHash('sha256').update(url).digest('hex')
      mkdirSync(join(runDir, '_cache', 'arxiv-search'), { recursive: true })
      const atom = ids
        .map(id => `<entry><id>https://arxiv.org/abs/${id}v1</id><title>Budget Fixture ${id}</title><summary>Fixture abstract.</summary><published>2026-04-10T00:00:00Z</published><updated>2026-04-11T00:00:00Z</updated><author><name>Ada Lovelace</name></author></entry>`)
        .join('')
      writeFileSync(
        join(runDir, '_cache', 'arxiv-search', `${key}.xml`),
        `<feed xmlns="http://www.w3.org/2005/Atom" xmlns:opensearch="http://a9.com/-/spec/opensearch/1.1/"><opensearch:totalResults>2</opensearch:totalResults>${atom}</feed>`,
      )

      const res = (await tool.execute(
        { mode: 'run', termGroups, outputSubdir: 'budget_zero', maxResults: 2 },
        exec,
      )) as {
        count: number
        importedCount: number
        degraded: boolean
        reason: string
        qualitySummary: { degraded_reason?: string } | null
      }
      expect(res.count).toBe(2)
      expect(res.importedCount).toBe(2)
      expect(res.degraded).toBe(true)
      expect(res.reason).toContain('enrichment_budget_exceeded')
      expect(res.qualitySummary?.degraded_reason).toContain('enrichment_budget_exceeded')
      expect(existsSync(join(runDir, 'papers.json'))).toBe(true)
      expect(existsSync(join(runDir, 'papers.bib'))).toBe(true)

      // Verify Python circuit breaker & retry loop behavior offline via mocked urllib.
      const pythonCmd = await resolvePython39Command()
      const scriptPath = resolvePaperWhaleScriptPath()
      const cbOut = join(root, 'cb_out')
      const pyTest = `
import importlib.util, json, urllib.error
from pathlib import Path
spec = importlib.util.spec_from_file_location("paper_whale", ${JSON.stringify(scriptPath)})
pw = importlib.util.module_from_spec(spec)
spec.loader.exec_module(pw)
pw.time.sleep = lambda _s: None
calls = {"dblp.org": 0, "api.openalex.org": 0}
def fake_urlopen(req, timeout=None):
    host = pw.urllib.parse.urlsplit(req.full_url).netloc.lower()
    calls[host] = calls.get(host, 0) + 1
    if host == "dblp.org":
        assert timeout == 12
        raise urllib.error.URLError("connection reset")
    assert timeout == 15
    raise urllib.error.HTTPError(req.full_url, 429, "Too Many Requests", {}, None)
pw.urllib.request.urlopen = fake_urlopen
raw = [
    {"arxiv_id": f"2604.1000{i}", "retrieval_rank": i + 1, "title": f"Paper Title Number {i}", "authors": [{"full_name": "Ada Lovelace"}], "abstract": "abs", "submitted": "2026-04-01T00:00:00Z", "updated": "2026-04-02T00:00:00Z", "doi": None, "journal_reference": None, "links": {}}
    for i in range(8)
]
out = Path(${JSON.stringify(cbOut)})
client = pw.HttpClient(out / "_cache")
papers = pw.enrich_records(raw, out, client, discover_doi=True, enrich_budget_sec=120.0)
assert len(papers) == 8
# 5 consecutive failures * max_attempts(2) for dblp = 10 calls; 5 * fast-fail(1) for openalex 429 without Retry-After = 5 calls
assert calls["dblp.org"] == 10, f"expected 10 dblp calls, got {calls['dblp.org']}"
assert calls["api.openalex.org"] == 5, f"expected 5 openalex calls, got {calls['api.openalex.org']}"
q = json.loads((out / "metadata_quality.json").read_text(encoding="utf-8"))
assert "circuit_open:dblp.org" in q.get("degraded_reason", "")
assert "circuit_open:api.openalex.org" in q.get("degraded_reason", "")
assert "discovery_error:dblp.org:circuit_open" in q["warnings"]
assert "discovery_error:api.openalex.org:circuit_open" in q["warnings"]
print("CB_OK")
`
      const pyOut = execFileSync(pythonCmd!, ['-B', '-c', pyTest], {
        encoding: 'utf8',
        windowsHide: true,
        env: buildPythonSubprocessEnv(),
      })
      expect(pyOut).toContain('CB_OK')

      await fiber.dispose()
      expect(ctx.werdenAgents.listDomains().some(d => d.presetId === 'werden-literature')).toBe(false)
    } finally {
      await ctx.fiber.dispose()
      rmSync(root, { recursive: true, force: true, maxRetries: 5 })
    }
  }, 30_000)
})
