import { awaitParsedPaper } from './parse-fixtures.ts'
import { ParseJobQueue } from '../src/parse-job-queue.ts'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import type { ToolRunContext } from '@deepseek-ai/dsh-tools'
import * as workspace from '@werden-science/dsh-workspace'
import * as agents from '@werden-science/dsh-agents'
import { describe, expect, it, vi } from 'vitest'
import * as literature from '../src/index.ts'
import { parseTools } from '../src/parse-tools.ts'
import {
  curatePaperTextMaterials,
  DEFAULT_TEXT_LLM_TIMEOUT_MS,
  segmentParseSentences,
} from '../src/text-curator.ts'
import { textTools } from '../src/text-tools.ts'

function multiSentencePdf(sentences: readonly string[]): Buffer {
  const lines = sentences.map((s, idx) => `BT /F1 11 Tf 40 ${920 - idx * 32} Td (${s.replace(/[()\\]/g, '')}) Tj ET`)
  const stream = lines.join('\n')
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Count 1 /Kids [3 0 R] >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 1000 1000] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ]
  let body = '%PDF-1.4\n'
  const offsets = [0]
  for (const [i, obj] of objects.entries()) {
    offsets.push(body.length)
    body += `${i + 1} 0 obj\n${obj}\nendobj\n`
  }
  const xref = body.length
  body +=
    'xref\n0 6\n0000000000 65535 f \n' +
    offsets
      .slice(1)
      .map(n => `${String(n).padStart(10, '0')} 00000 n \n`)
      .join('') +
    `trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`
  return Buffer.from(body)
}

const SAMPLE_SENTENCES = [
  'Real-time 3D scene reconstruction is critical for autonomous robotics and spatial computing.',
  'However, existing implicit neural radiance fields suffer from slow optimization and high memory overhead.',
  'Unlike prior volumetric methods, our framework explicitly models scene geometry with anisotropic Gaussians.',
  'In this paper, we propose RTG-SLAM to achieve high-fidelity mapping at over 120 FPS on Replica.',
  'Specifically, we formulate a compact Gaussian representation that separates opaque and transparent primitives.',
  'This design alleviates redundant splat overlapping because geometric depth residuals guide densification.',
  'Moreover, our frame-to-model tracking scheme preserves sharp edges across rapid camera motion.',
  'Extensive experiments on Replica and TUM-RGBD benchmarks validate our superior rendering quality.',
  'Our method achieves 34.2 dB PSNR and 0.042 LPIPS, outperforming previous baselines by a large margin.',
  'We conduct ablation studies on keyframe selection and pruning thresholds to verify each component.',
  'Under memory-constrained settings, our compact pruning reduces VRAM usage by 42% without losing detail.',
  'The improvement is attributed to adaptive opacity regularization during joint pose-geometry optimization.',
  'For training evaluation, we follow the standard protocol with 2000 optimization iterations per scene.',
  'Although real-time performance is achieved, extreme motion blur remains challenging for tracking stability.',
  'A limitation of our current pipeline is sensitivity to severe lighting variations in outdoor scenes.',
  'In future work, we plan to integrate learned inertial priors to handle rapid degenerate trajectories.',
  'Overall, RTG-SLAM bridges high-speed rasterization with accurate dense geometric reconstruction.',
  'Quantitative comparisons demonstrate consistent gains across both synthetic and real-world RGB-D sequences.',
]

describe('R2 text library sentence indexing, curation, recall, and provenance pipeline', () => {
  it('segments sentences deterministically, auto-indexes on parse, curates 15-35 entries, recalls, and re-anchors', async () => {
    const root = mkdtempSync(join(tmpdir(), 'werden-text-pipe-'))
    const ctx = new Context()
    try {
      await ctx.plugin(workspace, { dataRoot: root }).await()
      const ws = ctx.werdenWorkspace
      ws.upsertTopic({ id: 't-txt', slug: 'text-lab', title: 'Text Lab', phase: 'writing', updatedAt: 1 })
      ws.bindSession({
        sessionId: 'sess-txt',
        topicId: 't-txt',
        presetId: 'werden-literature',
        title: 'Lit Session',
      })
      const paper = ws.paperCatalog.import(
        {
          source: 'arxiv',
          sourceId: '2404.12345',
          title: 'RTG-SLAM: Compact 3D Gaussian Mapping',
          doi: null,
          pmid: null,
          arxiv: '2404.12345',
          authors: ['Peng Z.'],
          year: 2024,
          url: 'https://arxiv.org/abs/2404.12345',
        },
        't-txt',
      )

      writeFileSync(join(root, 'paper.pdf'), multiSentencePdf(SAMPLE_SENTENCES))
      const parseOptions = { importDirectory: root }
      const queue = new ParseJobQueue(ctx, ws, parseOptions)
      ctx.effect(() => () => queue.dispose())
      const pTools = parseTools(ctx, parseOptions, queue)
      const tTools = textTools(ctx, {})
      const exec: ToolRunContext = { agent: { id: 'sess-txt' }, signal: new AbortController().signal }
      const runParse = (name: string, args: Record<string, unknown>) =>
        pTools.find(t => t.name === name)!.execute(args as never, exec)
      const runText = (name: string, args: Record<string, unknown>) =>
        tTools.find(t => t.name === name)!.execute(args as never, exec)

      await runParse('werden_paper_fetch_fulltext', { paperId: paper.paperId, filename: 'paper.pdf' })
      const parse1 = (await awaitParsedPaper(runParse, paper.paperId)) as { parseId: string }

      const indexed = ws.textLibrary.listSentences(parse1.parseId)
      expect(indexed.length).toBeGreaterThanOrEqual(15)
      const segCheck = segmentParseSentences(paper.paperId, parse1.parseId, ws.evidence.anchors(parse1.parseId))
      expect(indexed.map(s => s.sentenceId)).toEqual(segCheck.sentences.map(s => s.sentenceId))

      const curated = (await runText('werden_text_curate', {
        paperId: paper.paperId,
      })) as {
        count: number
        entries: {
          entryId: string
          originalText: string
          sectionTag: string
          intentTag: string
          topicTags: string[]
          sentenceId: string
        }[]
      }
      const card = (name: string, value: unknown, args: Record<string, unknown> = {}) => tTools.find(t => t.name === name)!.output.presentationMeta!(args as never, value as never)
      expect(card('werden_text_curate', curated)).toMatchObject({ address: `werden:text-entry/${curated.entries[0]!.entryId}`, deliverableKind: 'material', version: null, verifiedCount: 0 })
      expect(ws.textLibrary.getEntry(curated.entries[0]!.entryId)?.originalText).toBe(curated.entries[0]!.originalText)
      expect(curated.count).toBeGreaterThanOrEqual(15)
      expect(curated.count).toBeLessThanOrEqual(35)
      for (const entry of curated.entries) {
        const anchor = indexed.find(s => s.sentenceId === entry.sentenceId)!
        expect(entry.originalText).toBe(anchor.originalText)
        expect(workspace.TEXT_SECTION_TAGS).toContain(entry.sectionTag)
        expect(workspace.TEXT_INTENT_TAGS).toContain(entry.intentTag)
        expect(entry.topicTags.length).toBeGreaterThanOrEqual(2)
        expect(entry.topicTags.length).toBeLessThanOrEqual(4)
      }

      // Edit one entry and verify reanchorAfterParse preserves edits across re-parse
      const edited = ws.textLibrary.updateEntry(curated.entries[0]!.entryId, {
        zhTranslation: '人工精校中文译文',
        topicTags: ['GaussianSplatting', 'RealTimeSLAM'],
      })
      const parse2 = (await awaitParsedPaper(runParse, paper.paperId)) as { parseId: string }
      expect(parse2.parseId).not.toBe(parse1.parseId)
      const afterReanchor = ws.textLibrary.getEntry(edited.entryId)!
      expect(afterReanchor.parseId).toBe(parse2.parseId)
      expect(afterReanchor.provenanceStatus).toBe('live')
      expect(afterReanchor.zhTranslation).toBe('人工精校中文译文')
      expect(afterReanchor.topicTags).toEqual(['GaussianSplatting', 'RealTimeSLAM'])

      const recalled = (await runText('werden_text_recall', {
        query: 'GaussianSplatting',
      })) as { entries: { entryId: string }[] }
      expect(recalled.entries.some(e => e.entryId === edited.entryId)).toBe(true)

      const prov = (await runText('werden_text_provenance', {
        draftId: 'draft-1',
        title: 'Related Work Draft',
        draftText: 'Implicit neural fields suffer from slow optimization. Our Gaussian representation achieves real-time FPS.',
      })) as { sentences: { draftSentence: string; matchedEntries: { originalText: string }[] }[] }
      expect(card('werden_text_recall', recalled, { query: 'GaussianSplatting' })).toMatchObject({ deliverable: false, totalHits: recalled.entries.length, query: 'GaussianSplatting' })
      expect(card('werden_text_recall', await runText('werden_text_recall', { paperId: 'absent-paper' }))).toMatchObject({ deliverable: false, totalHits: 0 })
      expect(card('werden_text_provenance', prov)).toMatchObject({ address: 'werden:text-draft/draft-1', title: 'Related Work Draft', version: null, verifiedCount: 0, deliverableKind: 'note' })
      const unsaved = card('werden_text_provenance', await runText('werden_text_provenance', { draftText: 'An unsaved sentence.' }))
      expect(unsaved).toMatchObject({ deliverable: false })
      expect(unsaved).not.toHaveProperty('address')
      expect(prov.sentences).toHaveLength(2)
      expect(prov.sentences[0]!.matchedEntries.length).toBeGreaterThan(0)
      expect(ws.textLibrary.getDraft('draft-1')?.content).toContain('Gaussian')
    } finally {
      await ctx.fiber.dispose()
      rmSync(root, { recursive: true, force: true })
    }
  }, 30000)

  it('degrades cleanly on per-request LLM timeout and exposes werdenTextCurator / curatePaperTextMaterials on werdenLiterature', async () => {
    expect(DEFAULT_TEXT_LLM_TIMEOUT_MS).toBe(45_000)
    const root = mkdtempSync(join(tmpdir(), 'werden-text-timeout-'))
    const ctx = new Context()
    ctx.provide('workspaceRegistry', { create: async () => ({ id: 'ws-txt-timeout' }) } as never)
    ctx.provide('sessionController', { create: async (r: unknown) => r } as never)
    for (const key of [
      'WERDEN_LLM_API_KEY', 'VISION_API_KEY', 'DEEPSEEK_API_KEY', 'OPENAI_API_KEY',
      'WERDEN_LLM_BASE_URL', 'VISION_API_BASE', 'DEEPSEEK_API_BASE', 'OPENAI_BASE_URL', 'VISION_MODEL',
    ]) vi.stubEnv(key, undefined)
    const hangingFetch = vi.fn<typeof fetch>((_input, init) => new Promise((_resolve, reject) => {
      init?.signal?.addEventListener('abort', () => reject(init.signal?.reason ?? new DOMException('timeout', 'TimeoutError')), { once: true })
    }))
    try {
      await ctx.plugin(workspace, { dataRoot: root }).await()
      await ctx.plugin(agents).await()
      const litFiber = ctx.plugin(literature, { autoOrganize: false, fetch: hangingFetch, fetchImpl: hangingFetch })
      await litFiber.await()
      const ws = ctx.werdenWorkspace
      ws.upsertTopic({ id: 't-cur', slug: 'cur', title: 'Curate', phase: 'writing', updatedAt: 1 })
      const paper = ws.paperCatalog.import(
        { source: 'arxiv', sourceId: '2505.77777', title: 'Timeout Text Curation', doi: null, pmid: null, arxiv: '2505.77777', authors: ['Lin'], year: 2025, url: '' },
        't-cur',
      )
      const parseId = 'parse-cur-1'
      ws.evidence.saveParse({
        paperId: paper.paperId,
        parseId,
        quality: 'layout',
        blocks: SAMPLE_SENTENCES.slice(0, 6).map((text, idx) => ({ text, page: 1, bbox: [10, 10 + idx * 40, 900, 40 + idx * 40], kind: 'text' })),
      })
      const seg = segmentParseSentences(paper.paperId, parseId, ws.evidence.anchors(parseId))
      ws.textLibrary.saveSentences(parseId, seg.documentChecksum, seg.sentences)

      const parent = new AbortController()
      const started = Date.now()
      const res = await curatePaperTextMaterials(ws, paper.paperId, {
        parseId,
        apiKey: 'test-key',
        visionEndpoint: 'https://llm.invalid/v1',
        visionModel: 'deepseek-chat',
        fetchImpl: hangingFetch,
        llmTimeoutMs: 40,
        signal: parent.signal,
      })
      expect(Date.now() - started).toBeLessThan(5_000)
      expect(parent.signal.aborted).toBe(false)
      expect(hangingFetch).toHaveBeenCalledTimes(1)
      expect(res.degraded).toBe(true)
      expect(res.entries.length).toBeGreaterThan(0)

      // Verify service method & Cordis provider exposure + clean dispose
      const curator = ctx.get('werdenTextCurator')
      expect(curator).toBeDefined()
      expect(typeof ctx.werdenLiterature.curatePaperTextMaterials).toBe('function')
      const viaService = await curator!.curatePaper(paper.paperId, parseId, parent.signal)
      expect(viaService.length).toBeGreaterThan(0)

      await litFiber.dispose()
      expect(ctx.get('werdenTextCurator')).toBeUndefined()
    } finally {
      vi.unstubAllEnvs()
      await ctx.fiber.dispose()
      rmSync(root, { recursive: true, force: true })
    }
  }, 20_000)
})
