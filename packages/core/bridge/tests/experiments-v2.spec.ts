import { listenFetchSafeServer } from '../../../../scripts/test-support/fetch-safe-ports.ts'
import { mkdtempSync, rmSync } from 'node:fs'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import * as workspace from '@werden-science/dsh-workspace'
import { describe, expect, it } from 'vitest'
import * as bridge from '../src/index.ts'

describe('bridge experiments v2 routes and extractor forwarding boundary', () => {
  it('serves v2 compare/methods/migration-status, enforces 5/6 comparability gates, blocks local regex extraction, and cleans up on dispose', async () => {
    const root = mkdtempSync(join(tmpdir(), 'werden-bridge-exp-v2-'))
    const ctx = new Context()
    let handler: ((req: IncomingMessage, res: ServerResponse) => Promise<void>) | undefined
    const server = createServer((req, res) => (handler ? void handler(req, res) : res.writeHead(404).end()))
    await listenFetchSafeServer(server)
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/werden/api/`

    try {
      await ctx.plugin(workspace, { dataRoot: root }).await()
      const ws = ctx.werdenWorkspace
      ws.upsertTopic({ id: 't1', slug: 'slam', title: '3DGS SLAM', phase: 'experimenting', updatedAt: 1 })

      const paper = ws.paperCatalog.import(
        {
          source: 'arxiv',
          sourceId: '2504.00021',
          title: 'AlphaGS: Sparse 3D Gaussian SLAM',
          doi: null,
          pmid: null,
          arxiv: '2504.00021',
          authors: ['Chen'],
          year: 2025,
          url: 'https://arxiv.org/abs/2504.00021',
        },
        't1',
      )
      const legacyPaper = ws.paperCatalog.import(
        {
          source: 'arxiv',
          sourceId: '2401.00099',
          title: 'LegacyGS Baseline',
          doi: null,
          pmid: null,
          arxiv: '2401.00099',
          authors: ['Wu'],
          year: 2024,
          url: 'https://arxiv.org/abs/2401.00099',
        },
        't1',
      )

      ws.evidence.saveParse({
        paperId: paper.paperId,
        parseId: 'p-v2',
        quality: 'layout',
        blocks: [{ kind: 'text', page: 5, bbox: null, text: 'AlphaGS achieves 35.0 dB PSNR on Replica.' }],
      })

      // Seed legacy experiment entry for migration-status check
      ws.experimentLibrary.upsert({
        entryId: 'legacy-exp-1',
        paperId: legacyPaper.paperId,
        paperTitle: legacyPaper.title,
        provenanceStatus: 'unanchored',
        unanchoredReason: '旧版结构',
        sourceCitation: legacyPaper.title,
        sentenceQuote: 'LegacyGS achieves 31.0 dB PSNR.',
        publishedYm: '2024-01',
        methodName: 'LegacyGS',
        dataset: 'Replica',
        metrics: [{ metricName: 'PSNR', value: 31.0, unit: 'dB', direction: 'higher_better' }],
      })

      // Seed V2 table, hard evidences, method recipe, main run, incomplete run and ablation run
      const tbl = ws.experimentV2.saveTableStructure({
        paperId: paper.paperId,
        parseId: 'p-v2',
        docChecksum: 'chk-v2',
        page: 6,
        caption: 'Table 1. Replica results',
        method: 'mineru_html',
        headerRows: 1,
        gridQuality: 'high',
        cells: [
          { r: 0, c: 0, rs: 1, cs: 1, text: 'Method' },
          { r: 1, c: 0, rs: 1, cs: 1, text: 'AlphaGS' },
          { r: 1, c: 1, rs: 1, cs: 1, text: '35.0' },
          { r: 1, c: 2, rs: 1, cs: 1, text: '90' },
          { r: 2, c: 0, rs: 1, cs: 1, text: 'IncompleteBaseline' },
          { r: 2, c: 1, rs: 1, cs: 1, text: '33.2' },
        ],
      })
      const evPsnr = ws.experimentV2.saveEvidence({
        paperId: paper.paperId, kind: 'table_cell', docChecksum: 'chk-v2', status: 'live',
        tableId: tbl.tableId, r: 1, c: 1, rowHeader: 'AlphaGS', colHeaderPath: ['Replica', 'PSNR'], rawText: '35.0',
      })
      const evFps = ws.experimentV2.saveEvidence({
        paperId: paper.paperId, kind: 'table_cell', docChecksum: 'chk-v2', status: 'live',
        tableId: tbl.tableId, r: 1, c: 2, rowHeader: 'AlphaGS', colHeaderPath: ['FPS'], rawText: '90',
      })
      const evInc = ws.experimentV2.saveEvidence({
        paperId: paper.paperId, kind: 'table_cell', docChecksum: 'chk-v2', status: 'live',
        tableId: tbl.tableId, r: 2, c: 1, rowHeader: 'IncompleteBaseline', colHeaderPath: ['Replica', 'PSNR'], rawText: '33.2',
      })

      const method = ws.experimentV2.upsertMethod({
        paperId: paper.paperId,
        name: 'AlphaGS',
        isProposed: true,
        archSummaryZh: '稀疏高斯表达与关键帧建图',
        components: [{ role: 'mapper', name: 'Sparse 3DGS', src: 'explicit' }],
        hyperparams: [{ key: 'lr', label: '学习率', raw: '1e-3', num: 0.001, src: 'explicit' }],
        archFigureId: 'fig-arch-alpha',
        methodSentenceIds: ['s-m1'],
      })
      const incMethod = ws.experimentV2.upsertMethod({
        paperId: paper.paperId,
        name: 'IncompleteBaseline',
        isProposed: false,
      })

      const mainRun = ws.experimentV2.upsertRun({
        paperId: paper.paperId, methodId: method.methodId, runKind: 'main', taskDomain: '3DGS SLAM',
        dataset: 'Replica', split: '8-scene', modality: 'RGB-D', hardware: '1x RTX 3090',
        extractionMode: 'llm', publishedYm: '2025-04',
      })
      const ablRun = ws.experimentV2.upsertRun({
        paperId: paper.paperId, methodId: method.methodId, runKind: 'ablation', variantLabel: 'w/o reg',
        taskDomain: '3DGS SLAM', dataset: 'Replica', split: '8-scene', modality: 'RGB-D',
        hardware: '1x RTX 3090', extractionMode: 'manual', publishedYm: '2025-04',
      })
      const incRun = ws.experimentV2.upsertRun({
        paperId: paper.paperId, methodId: incMethod.methodId, runKind: 'main', taskDomain: '3DGS SLAM',
        dataset: 'Replica', split: '', modality: 'RGB-D', hardware: '', extractionMode: 'offline', publishedYm: '2025-04',
      })

      ws.experimentV2.upsertMetric({
        runId: mainRun.runId, metricKey: 'psnr', rawValue: 35.0, rawUnit: 'dB', evidenceId: evPsnr.evidenceId,
        derivation: { source: 'paper_explicit', zhSummary: '官方 8 场景均值脚本', evalProtocol: 'Replica eval' },
      })
      ws.experimentV2.upsertMetric({ runId: mainRun.runId, metricKey: 'fps', rawValue: 90, rawUnit: 'FPS', evidenceId: evFps.evidenceId })
      ws.experimentV2.upsertMetric({ runId: ablRun.runId, metricKey: 'psnr', rawValue: 33.8, rawUnit: 'dB' })
      ws.experimentV2.upsertMetric({ runId: incRun.runId, metricKey: 'psnr', rawValue: 33.2, rawUnit: 'dB', evidenceId: evInc.evidenceId })

      ctx.provide('webServer' as never, {
        register: (r: { path: string; handler: typeof handler }) => {
          handler = r.handler
          return () => {
            handler = undefined
          }
        },
      } as never)
      ctx.provide('connection' as never, {
        fetch: { register: () => async () => {} },
        admit: (req: IncomingMessage) =>
          req.headers.cookie === 'owner'
            ? { peer: { principal: { kind: 'owner' }, signal: new AbortController().signal } }
            : { rejection: 401 },
      } as never)
      ctx.provide('werdenAgents' as never, { listDomains: () => [] } as never)
      ctx.provide('sessionController' as never, {
        state: async () => ({ running: false }),
        prompt: async () => ({ opId: 'op' }),
        events: async () => ({ records: [], hasMore: false }),
      } as never)

      const fiber = ctx.plugin(bridge)
      await fiber.await()

      const get = (p: string) => fetch(base + p, { headers: { cookie: 'owner' } })
      const post = (p: string, body: unknown) =>
        fetch(base + p, {
          method: 'POST',
          headers: { cookie: 'owner', 'content-type': 'application/json' },
          body: JSON.stringify(body),
        })

      // 1. Auth gate on V2 endpoints
      expect((await fetch(`${base}experiments/v2/compare`)).status).toBe(401)
      expect((await fetch(`${base}experiments/v2/methods`)).status).toBe(401)
      expect((await fetch(`${base}experiments/v2/migration-status`)).status).toBe(401)

      // 2. Bridge no longer runs local regex extractor when extractorProvider is omitted
      const noExtractor = await post(`experiments/extract/${paper.paperId}`, {})
      expect(noExtractor.status).toBe(503)
      expect(await noExtractor.json()).toMatchObject({ code: 'EXPERIMENT_EXTRACTOR_UNAVAILABLE' })

      // 3. GET /v2/compare
      const getCmpRes = await get('experiments/v2/compare?dataset=Replica&runKind=main&metrics=psnr,fps')
      expect(getCmpRes.status).toBe(200)
      const getCmp = (await getCmpRes.json()) as {
        directRows: { method: { name: string } }[]
        conditionalRows: { method: { name: string } }[]
        registry: { metricKey: string }[]
      }
      expect(getCmp.directRows.map(r => r.method.name)).toEqual(['AlphaGS'])
      expect(getCmp.conditionalRows.map(r => r.method.name)).toEqual(['IncompleteBaseline'])
      expect(getCmp.registry.length).toBeGreaterThanOrEqual(13)

      // 4. POST /v2/compare with Ours (accuracy 5-gate passes with hw warning, efficiency 6-gate blocks, missing split blocks)
      const postCmpRes = await post('experiments/v2/compare', {
        dataset: 'Replica',
        runKind: 'main',
        ours: {
          methodName: 'Ours',
          dataset: 'Replica',
          split: '8-scene',
          modality: 'RGB-D',
          hardware: '1x RTX 4090',
          metrics: [
            { metricKey: 'psnr', value: 36.5, unit: 'dB' },
            { metricKey: 'fps', value: 120, unit: 'FPS' },
          ],
        },
      })
      expect(postCmpRes.status).toBe(200)
      const postCmp = (await postCmpRes.json()) as {
        rows: {
          method: { name: string }
          cells: Record<string, {
            delta: number | null
            outcome: string
            comparability: { status: string } | null
            metric: { derivation?: { source: string } }
          }>
        }[]
      }
      const alphaRow = postCmp.rows.find(r => r.method.name === 'AlphaGS')!
      expect(alphaRow.cells.psnr).toMatchObject({
        delta: 1.5,
        outcome: 'win',
        comparability: { status: 'comparable_with_warning' },
      })
      expect(alphaRow.cells.psnr?.metric.derivation?.source).toBe('paper_explicit')
      expect(alphaRow.cells.fps).toMatchObject({
        delta: null,
        outcome: 'not_comparable',
        comparability: { status: 'not_comparable' },
      })
      const incRow = postCmp.rows.find(r => r.method.name === 'IncompleteBaseline')!
      expect(incRow.cells.psnr).toMatchObject({
        delta: null,
        outcome: 'not_comparable',
        comparability: { status: 'not_comparable' },
      })
      expect(incRow.cells.psnr?.metric.derivation?.source).toBe('general_knowledge')

      // Invalid ours / runKind -> 400
      expect((await post('experiments/v2/compare', { runKind: 'invalid' })).status).toBe(400)
      expect((await post('experiments/v2/compare', { ours: { methodName: 'Ours' } })).status).toBe(400)

      // 5. GET /v2/methods & /v2/methods/:methodId
      const methodsRes = await get(`experiments/v2/methods?paperId=${encodeURIComponent(paper.paperId)}`)
      expect(methodsRes.status).toBe(200)
      expect((await methodsRes.json()) as { count: number }).toMatchObject({ count: 2 })

      const detailRes = await get(`experiments/v2/methods/${encodeURIComponent(method.methodId)}`)
      expect(detailRes.status).toBe(200)
      const detail = (await detailRes.json()) as {
        method: { archSummaryZh: string; archFigureId?: string }
        mainRuns: unknown[]
        ablationRuns: unknown[]
      }
      expect(detail.method).toMatchObject({ archSummaryZh: '稀疏高斯表达与关键帧建图', archFigureId: 'fig-arch-alpha' })
      expect(detail.mainRuns).toHaveLength(1)
      expect(detail.ablationRuns).toHaveLength(1)

      expect((await get('experiments/v2/methods/no-such-method')).status).toBe(404)

      // 6. GET /v2/migration-status
      const migRes = await get('experiments/v2/migration-status')
      expect(migRes.status).toBe(200)
      expect(await migRes.json()).toEqual({
        legacyEntryCount: 1,
        legacyPendingPaperIds: [legacyPaper.paperId],
        v2ReadyPaperIds: [paper.paperId],
      })

      // 7. Dispose releases route handler cleanly
      await fiber.dispose()
      expect((await get('experiments/v2/migration-status')).status).toBe(404)
    } finally {
      await ctx.fiber.dispose()
      server.closeAllConnections()
      await new Promise<void>(r => server.close(() => r()))
      rmSync(root, { recursive: true, force: true })
    }
  })
})
