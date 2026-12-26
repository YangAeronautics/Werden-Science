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

describe('bridge experiment library routes and snapshot projection', () => {
  it('enforces owner auth, validates upserts, extracts metrics from papers, filters with ymFrom, patches, and compares', async () => {
    const root = mkdtempSync(join(tmpdir(), 'werden-bridge-exp-'))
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
          sourceId: '2406.00010',
          title: 'MotionGS: Real-time Dynamic 3DGS SLAM',
          doi: null,
          pmid: null,
          arxiv: '2406.00010',
          authors: ['Zhang'],
          year: 2024,
          url: 'https://arxiv.org/abs/2406.00010',
        },
        't1',
      )
      ws.evidence.saveParse({
        paperId: paper.paperId,
        parseId: 'exp-p1',
        quality: 'layout',
        blocks: [
          {
            kind: 'table',
            page: 6,
            bbox: [40, 120, 900, 420],
            text: 'On Replica, MotionGS achieves 36.42 dB PSNR and 0.42 cm ATE RMSE.',
          },
        ],
      })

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

      const fiber = ctx.plugin(bridge, {
        experimentExtractor: {
          extractFromPaper: async (paperId: string, parseId: string) => {
            const sent = ws.textLibrary.listSentences(parseId)[0]!
            const rec = ws.experimentLibrary.upsert({
              paperId,
              paperTitle: paper.title,
              parseId,
              sentenceId: sent.sentenceId,
              sentenceQuote: sent.originalText,
              page: sent.page,
              documentChecksum: sent.documentChecksum,
              provenanceStatus: 'live',
              publishedYm: '2024-06',
              taskDomain: '3DGS SLAM',
              methodName: 'MotionGS',
              dataset: 'Replica',
              metrics: [
                { metricName: 'PSNR', value: 36.42, unit: 'dB', direction: 'higher_better' },
                { metricName: 'ATE RMSE', value: 0.42, unit: 'cm', direction: 'lower_better' },
              ],
              tags: ['核心基线'],
            })
            return [rec]
          },
        },
      })
      await fiber.await()

      const get = (p: string) => fetch(base + p, { headers: { cookie: 'owner' } })
      const sendJson = (method: string, p: string, body: unknown) =>
        fetch(base + p, {
          method,
          headers: { cookie: 'owner', 'content-type': 'application/json' },
          body: JSON.stringify(body),
        })

      // 1. Auth gate
      expect((await fetch(`${base}experiments`)).status).toBe(401)
      expect((await fetch(`${base}experiments/compare`, { method: 'POST' })).status).toBe(401)

      // 2. POST validation (400 EXPERIMENT_INVALID) & fast unanchored entry
      const invalidExp = await sendJson('POST', 'experiments', {
        methodName: 'FastGS',
        dataset: 'Replica',
        publishedYm: '2025/03',
        sentenceQuote: 'FastGS reaches 37.1 dB PSNR.',
        provenanceStatus: 'unanchored',
        unanchoredReason: 'arXiv pre-print',
        sourceUrl: 'https://arxiv.org/abs/2503.99999',
        metrics: [{ metricName: 'PSNR', value: 37.1, unit: 'dB', direction: 'higher_better' }],
      })
      expect(invalidExp.status).toBe(400)
      expect((await invalidExp.json()) as { code: string }).toMatchObject({ code: 'EXPERIMENT_INVALID' })

      const createdRes = await sendJson('POST', 'experiments', {
        entryId: 'exp-fast-1',
        methodName: 'FastGS',
        dataset: 'Replica',
        taskDomain: '3DGS SLAM',
        setting: 'RGB-D',
        publishedYm: '2025-03',
        sentenceQuote: 'Our pre-print achieves 37.10 dB PSNR and 0.39 cm ATE RMSE on Replica.',
        provenanceStatus: 'unanchored',
        unanchoredReason: '最新预印本尚无本地 PDF',
        sourceCitation: 'FastGS (arXiv 2025-03)',
        sourceUrl: 'https://arxiv.org/abs/2503.99999',
        metrics: [
          { metricName: 'PSNR', value: 37.1, unit: 'dB', direction: 'higher_better' },
          { metricName: 'ATE RMSE', value: 0.39, unit: 'cm', direction: 'lower_better' },
        ],
        tags: ['最新预印本'],
        conclusionZh: 'FastGS 预印本报告更高渲染 PSNR。',
      })
      expect(createdRes.status).toBe(200)
      const created = (await createdRes.json()) as { entryId: string; provenanceStatus: string }
      expect(created).toMatchObject({ entryId: 'exp-fast-1', provenanceStatus: 'unanchored' })

      // 3. Extract metrics from parsed paper
      const extractRes = await sendJson('POST', `experiments/extract/${paper.paperId}`, {
        taskDomain: '3DGS SLAM',
        publishedYm: '2024-06',
        tags: ['核心基线'],
      })
      expect(extractRes.status).toBe(200)
      const extracted = (await extractRes.json()) as {
        extractedCount: number
        entries: { entryId: string; methodName: string; dataset: string; provenanceStatus: string; metrics: { metricName: string; value: number }[] }[]
      }
      expect(extracted.extractedCount).toBe(1)
      expect(extracted.entries[0]).toMatchObject({
        methodName: 'MotionGS',
        dataset: 'Replica',
        provenanceStatus: 'live',
      })
      expect(extracted.entries[0]!.metrics.some(m => m.metricName === 'PSNR' && m.value === 36.42)).toBe(true)
      expect(extracted.entries[0]!.metrics.some(m => m.metricName === 'ATE RMSE' && m.value === 0.42)).toBe(true)

      // 4. GET /experiments with filters & ymFrom + landscape
      const listAll = (await (await get('experiments?view=landscape&dataset=Replica')).json()) as {
        entries: { entryId: string }[]
        landscape: { totalEntries: number; domains: { taskDomain: string }[] }
      }
      expect(listAll.entries).toHaveLength(2)
      expect(listAll.landscape.totalEntries).toBe(2)

      const listRecent = (await (await get('experiments?ymFrom=2025-01')).json()) as {
        entries: { entryId: string }[]
      }
      expect(listRecent.entries.map(e => e.entryId)).toEqual(['exp-fast-1'])
      // Historical references resolve by ID even when the current list omits them.
      const exactPath = `experiments/${encodeURIComponent(extracted.entries[0]!.entryId)}`
      expect((await fetch(base + exactPath)).status).toBe(401)
      const detail = await get(exactPath)
      expect(detail.status).toBe(200)
      expect(await detail.json()).toEqual(extracted.entries[0])
      const missing = await get('experiments/missing-entry')
      expect(missing.status).toBe(404)
      expect(await missing.json()).toMatchObject({ code: 'EXPERIMENT_NOT_FOUND' })

      // 5. PATCH /experiments/:id (tags & metrics/conclusionZh)
      const patched = (await (
        await sendJson('PATCH', 'experiments/exp-fast-1', {
          tags: ['最新预印本', '答辩对照'],
          publishedYm: '2025-04',
          conclusionZh: '修订后：FastGS 在 Replica 上 PSNR 达 37.10 dB。',
        })
      ).json()) as { tags: string[]; publishedYm: string; conclusionZh: string }
      expect(patched).toMatchObject({
        tags: ['最新预印本', '答辩对照'],
        publishedYm: '2025-04',
        conclusionZh: '修订后：FastGS 在 Replica 上 PSNR 达 37.10 dB。',
      })

      expect((await sendJson('PATCH', 'experiments/non-existent', { tags: ['x'] })).status).toBe(404)

      // 6. POST /experiments/compare
      const compareRes = (await (
        await sendJson('POST', 'experiments/compare', {
          myMethodName: 'MySLAM-v2',
          dataset: 'Replica',
          myMetrics: [
            { metricName: 'PSNR', value: 37.84, unit: 'dB', direction: 'higher_better' },
            { metricName: 'ATE RMSE', value: 0.35, unit: 'cm', direction: 'lower_better' },
          ],
        })
      ).json()) as {
        rows: {
          methodName: string
          deltas: { metricName: string; formattedDelta: string; outcome: string; badge: string }[]
        }[]
      }
      expect(compareRes.rows).toHaveLength(2)
      const vsMotion = compareRes.rows.find(r => r.methodName === 'MotionGS')!
      expect(vsMotion.deltas[0]).toMatchObject({ metricName: 'PSNR', formattedDelta: '+1.42', outcome: 'win', badge: '↑' })
      expect(vsMotion.deltas[1]).toMatchObject({ metricName: 'ATE RMSE', formattedDelta: '-0.07', outcome: 'win', badge: '↓' })

      // 7. Snapshot projects experiments & experimentLandscape
      const snap = (await (await get('snapshot')).json()) as {
        experiments: unknown[]
        experimentLandscape: { totalEntries: number }
      }
      expect(snap.experiments).toHaveLength(2)
      expect(snap.experimentLandscape.totalEntries).toBe(2)

      await fiber.dispose()
    } finally {
      await ctx.fiber.dispose()
      server.closeAllConnections()
      await new Promise<void>(r => server.close(() => r()))
      rmSync(root, { recursive: true, force: true })
    }
  })

  it('fuses werdenRetriever semantic results with keyword hits on GET /experiments?q= and degrades cleanly to R0', async () => {
    const root = mkdtempSync(join(tmpdir(), 'werden-bridge-exp-search-'))
    const ctx = new Context()
    let handler: ((req: IncomingMessage, res: ServerResponse) => Promise<void>) | undefined
    const server = createServer((req, res) => (handler ? void handler(req, res) : res.writeHead(404).end()))
    await listenFetchSafeServer(server)
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/werden/api/`

    try {
      await ctx.plugin(workspace, { dataRoot: root }).await()
      const ws = ctx.werdenWorkspace
      ws.upsertTopic({ id: 't1', slug: 'slam', title: '3DGS SLAM', phase: 'experimenting', updatedAt: 1 })
      ws.experimentLibrary.upsert({
        entryId: 'exp-semantic-only',
        methodName: 'NeRF-Tracker',
        dataset: 'Replica',
        taskDomain: '3DGS SLAM',
        publishedYm: '2024-08',
        sentenceQuote: 'Improves photometric reconstruction fidelity under rapid camera motion.',
        provenanceStatus: 'unanchored',
        unanchoredReason: 'preprint',
        sourceCitation: 'NeRF-Tracker (2024)',
        metrics: [{ metricName: 'PSNR', value: 35.1, unit: 'dB', direction: 'higher_better' }],
        conclusionZh: '快速运动场景下渲染质量更稳定。',
      })
      ws.experimentLibrary.upsert({
        entryId: 'exp-keyword-hit',
        methodName: 'MotionGS',
        dataset: 'Replica',
        taskDomain: '3DGS SLAM',
        publishedYm: '2024-09',
        sentenceQuote: 'Eliminates dynamic occlusion ghosting with covariance regularization.',
        provenanceStatus: 'unanchored',
        unanchoredReason: 'preprint',
        sourceCitation: 'MotionGS (2024)',
        metrics: [{ metricName: 'PSNR', value: 36.4, unit: 'dB', direction: 'higher_better' }],
        conclusionZh: '消除动态遮挡重影。',
      })

      ctx.provide('webServer' as never, {
        register: (r: { path: string; handler: typeof handler }) => {
          handler = r.handler
          return () => { handler = undefined }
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

      // 1. Degraded R0 when werdenRetriever is absent
      const r0 = (await (await get('experiments?q=ghosting')).json()) as {
        entries: { entryId: string }[]
        tier: string
        mode: string
        degraded: boolean
        reason: string | null
      }
      expect(r0).toMatchObject({ tier: 'R0', mode: 'keyword', degraded: true })
      expect(r0.entries.map(e => e.entryId)).toEqual(['exp-keyword-hit'])

      // 2. Semantic + keyword fusion when werdenRetriever is ready
      let receivedQuery = ''
      let receivedCandidateIds: string[] = []
      const offRetriever = ctx.provide('werdenRetriever' as never, {
        search: async (query: string, candidates: readonly { id: string; coverage: number }[]) => {
          receivedQuery = query
          receivedCandidateIds = candidates.map(c => c.id)
          return {
            tier: 'R1' as const,
            mode: 'semantic' as const,
            degraded: false,
            reason: null,
            hits: [{ id: 'exp-semantic-only', score: 0.92, anchorId: null }],
          }
        },
      } as never)

      const fused = (await (await get('experiments?q=ghosting')).json()) as {
        entries: { entryId: string }[]
        tier: string
        mode: string
        degraded: boolean
        reason: string | null
      }
      expect(receivedQuery).toBe('ghosting')
      expect(receivedCandidateIds.sort()).toEqual(['exp-keyword-hit', 'exp-semantic-only'])
      expect(fused).toMatchObject({ tier: 'R1', mode: 'semantic', degraded: false, reason: null })
      expect(fused.entries.map(e => e.entryId)).toEqual(['exp-semantic-only', 'exp-keyword-hit'])
      offRetriever()

      // 3. Degrades cleanly to R0 when retriever throws an unexpected runtime error
      const offBroken = ctx.provide('werdenRetriever' as never, {
        search: async () => { throw new Error('worker crashed') },
      } as never)
      const broken = (await (await get('experiments?q=ghosting')).json()) as {
        entries: { entryId: string }[]
        tier: string
        mode: string
        degraded: boolean
        reason: string
      }
      expect(broken).toMatchObject({ tier: 'R0', mode: 'keyword', degraded: true })
      expect(broken.entries.map(e => e.entryId)).toEqual(['exp-keyword-hit'])
      offBroken()

      await fiber.dispose()
      expect(handler).toBeUndefined()
    } finally {
      await ctx.fiber.dispose()
      server.closeAllConnections()
      await new Promise<void>(r => server.close(() => r()))
      rmSync(root, { recursive: true, force: true })
    }
  })
})
