import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import { afterEach, describe, expect, it } from 'vitest'
import * as workspacePlugin from '../src/index.ts'

const roots: string[] = []

function tempRoot(): string {
  const dir = mkdtempSync(join(tmpdir(), 'werden-text-ws-'))
  roots.push(dir)
  return dir
}

afterEach(() => {
  while (roots.length > 0) {
    rmSync(roots.pop()!, { recursive: true, force: true })
  }
})

describe('SqlTextLibraryStore', () => {
  it('enforces verbatim sentence quotes, placeholder tag guards, deterministic reanchoring, recall, and draft persistence', async () => {
    const dataRoot = tempRoot()
    const ctx = new Context()
    const fiber = ctx.plugin(workspacePlugin, { dataRoot })
    await fiber.await()

    const ws = ctx.werdenWorkspace
    ws.upsertTopic({ id: 't1', slug: 'slam', title: '3DGS SLAM', phase: 'surveying', updatedAt: 1 })
    const paper = ws.paperCatalog.import(
      {
        source: 'arxiv',
        sourceId: '2501.00001',
        title: 'Robust Dynamic 3DGS SLAM',
        authors: ['Chen'],
        year: 2025,
        doi: null,
        arxiv: '2501.00001',
        pmid: null,
        url: 'https://arxiv.org/abs/2501.00001',
      },
      't1',
    )

    ws.evidence.saveParse({
      paperId: paper.paperId,
      parseId: 'parse-1',
      quality: 'layout',
      blocks: [
        { kind: 'text', page: 1, bbox: [40, 80, 900, 180], text: 'Dynamic objects degrade pose tracking accuracy.' },
        { kind: 'text', page: 4, bbox: [40, 100, 900, 220], text: 'Dynamic objects degrade pose tracking accuracy.' },
        { kind: 'text', page: 5, bbox: [40, 120, 900, 240], text: 'We introduce a motion-aware covariance regularizer.' },
      ],
    })

    const sentences1 = [
      {
        sentenceId: 'sent-p1-1',
        paperId: paper.paperId,
        parseId: 'parse-1',
        documentChecksum: 'chk-1',
        blockId: 'b1',
        page: 1,
        rects: [[40, 80, 900, 180] as const],
        charStart: 0,
        charEnd: 46,
        originalText: 'Dynamic objects degrade pose tracking accuracy.',
        mappingMethod: 'intl-segmenter' as const,
      },
      {
        sentenceId: 'sent-p1-2',
        paperId: paper.paperId,
        parseId: 'parse-1',
        documentChecksum: 'chk-1',
        blockId: 'b2',
        page: 4,
        rects: [[40, 100, 900, 220] as const],
        charStart: 420,
        charEnd: 466,
        originalText: 'Dynamic objects degrade pose tracking accuracy.',
        mappingMethod: 'intl-segmenter' as const,
      },
      {
        sentenceId: 'sent-p1-3',
        paperId: paper.paperId,
        parseId: 'parse-1',
        documentChecksum: 'chk-1',
        blockId: 'b3',
        page: 5,
        rects: null,
        charStart: 500,
        charEnd: 551,
        originalText: 'We introduce a motion-aware covariance regularizer.',
        mappingMethod: 'intl-segmenter' as const,
      },
    ]

    // Idempotent saveSentences
    expect(ws.textLibrary.saveSentences('parse-1', 'chk-1', sentences1)).toHaveLength(3)
    expect(ws.textLibrary.saveSentences('parse-1', 'chk-1', sentences1)).toHaveLength(3)

    // Reject altered quote and placeholder tags
    expect(() =>
      ws.textLibrary.upsertCuratedEntries(paper.paperId, 'parse-1', [
        {
          sentenceId: 'sent-p1-1',
          originalText: 'Dynamic objects degrade tracking accuracy.',
          zhTranslation: '动态物体降低位姿跟踪精度。',
          sectionTag: 'Introduction',
          intentTag: '痛点批判',
          topicTags: ['动态掩码', '位姿跟踪'],
        },
      ]),
    ).toThrow(/逐字一致/)

    expect(() =>
      ws.textLibrary.upsertCuratedEntries(paper.paperId, 'parse-1', [
        {
          sentenceId: 'sent-p1-1',
          originalText: 'Dynamic objects degrade pose tracking accuracy.',
          zhTranslation: '动态物体降低位姿跟踪精度。',
          sectionTag: 'Introduction',
          intentTag: '痛点批判',
          topicTags: ['动态掩码', 'todo'],
        },
      ]),
    ).toThrow(/占位语义标签/)

    const saved = ws.textLibrary.upsertCuratedEntries(paper.paperId, 'parse-1', [
      {
        entryId: 'entry-dup-p1',
        sentenceId: 'sent-p1-1',
        originalText: 'Dynamic objects degrade pose tracking accuracy.',
        zhTranslation: '引言指出动态物体会劣化位姿跟踪精度。',
        sectionTag: 'Introduction',
        intentTag: '痛点批判',
        topicTags: ['动态掩码', '位姿跟踪'],
      },
      {
        entryId: 'entry-dup-p4',
        sentenceId: 'sent-p1-2',
        originalText: 'Dynamic objects degrade pose tracking accuracy.',
        zhTranslation: '实验分析表明动态物体导致位姿漂移。',
        sectionTag: 'Results',
        intentTag: '实验涨点归因',
        topicTags: ['动态掩码', '消融分析'],
      },
      {
        entryId: 'entry-unmatched',
        sentenceId: 'sent-p1-3',
        originalText: 'We introduce a motion-aware covariance regularizer.',
        zhTranslation: '提出运动感知协方差正则项。',
        sectionTag: 'Method',
        intentTag: '方法引出',
        topicTags: ['协方差正则', '高斯建图'],
      },
    ])
    expect(saved).toHaveLength(3)

    // User edits zhTranslation & topicTags -> must survive reanchorAfterParse
    ws.textLibrary.updateEntry('entry-dup-p4', {
      zhTranslation: '用户修订：第4页结果段动态漂移解释。',
      topicTags: ['动态掩码', '消融分析', '鲁棒建图'],
    })

    // Re-parse with shifted charStarts and removed 3rd sentence
    ws.evidence.saveParse({
      paperId: paper.paperId,
      parseId: 'parse-2',
      quality: 'layout',
      blocks: [
        { kind: 'text', page: 1, bbox: null, text: 'Dynamic objects degrade pose tracking accuracy.' },
        { kind: 'text', page: 4, bbox: null, text: 'Dynamic objects degrade pose tracking accuracy.' },
      ],
    })
    ws.textLibrary.saveSentences('parse-2', 'chk-2', [
      {
        sentenceId: 'sent-p2-1',
        paperId: paper.paperId,
        parseId: 'parse-2',
        documentChecksum: 'chk-2',
        blockId: 'b2-1',
        page: 1,
        rects: null,
        charStart: 12,
        charEnd: 58,
        originalText: 'Dynamic objects degrade pose tracking accuracy.',
        mappingMethod: 'intl-segmenter',
      },
      {
        sentenceId: 'sent-p2-2',
        paperId: paper.paperId,
        parseId: 'parse-2',
        documentChecksum: 'chk-2',
        blockId: 'b2-2',
        page: 4,
        rects: null,
        charStart: 440,
        charEnd: 486,
        originalText: 'Dynamic objects degrade pose tracking accuracy.',
        mappingMethod: 'intl-segmenter',
      },
    ])

    const reanchor = ws.textLibrary.reanchorAfterParse(paper.paperId, 'parse-2')
    expect(reanchor.reanchored).toBe(2)
    expect(reanchor.stale).toBe(1)

    const e1 = ws.textLibrary.getEntry('entry-dup-p1')!
    const e2 = ws.textLibrary.getEntry('entry-dup-p4')!
    const e3 = ws.textLibrary.getEntry('entry-unmatched')!
    expect(e1.sentenceId).toBe('sent-p2-1')
    expect(e1.provenanceStatus).toBe('live')
    expect(e2.sentenceId).toBe('sent-p2-2')
    expect(e2.zhTranslation).toBe('用户修订：第4页结果段动态漂移解释。')
    expect(e2.topicTags).toEqual(['动态掩码', '消融分析', '鲁棒建图'])
    expect(e3.provenanceStatus).toBe('stale')

    // Recall by 3-layer tags + FTS
    expect(ws.textLibrary.recall({ sectionTag: 'Results', intentTag: '实验涨点归因', topicTag: '鲁棒建图' }).map(e => e.entryId)).toEqual(['entry-dup-p4'])
    expect(ws.textLibrary.recall({ query: 'covariance' }).map(e => e.entryId)).toEqual(['entry-unmatched'])

    // Draft persistence
    const draft = ws.textLibrary.saveDraft({
      draftId: 'draft-1',
      topicId: 't1',
      title: 'Related Work 草稿',
      content: 'Dynamic objects degrade pose tracking accuracy in complex scenes.',
      sentenceProvenance: [{ index: 0, draftSentence: 'Dynamic objects degrade pose tracking accuracy in complex scenes.', matchedEntries: [e1] }],
    })
    expect(ws.textLibrary.getDraft('draft-1')?.title).toBe(draft.title)
    expect(ws.textLibrary.listDrafts('t1')).toHaveLength(1)

    await fiber.dispose()
    await ctx.fiber.dispose()
  })

  it('syncs material_sources.active_parse_id safely and prioritizes layout parses in listParsesForSource', async () => {
    const dataRoot = tempRoot()
    const ctx = new Context()
    const fiber = ctx.plugin(workspacePlugin, { dataRoot })
    await fiber.await()
    try {
      const ws = ctx.werdenWorkspace
      ws.upsertTopic({ id: 't2', slug: 'sync-test', title: 'Sync Test', phase: 'surveying', updatedAt: 1 })
      const paper = ws.paperCatalog.import(
        {
          source: 'arxiv',
          sourceId: '2604.99901',
          title: 'Active Parse Sync Paper',
          authors: ['Ada'],
          year: 2026,
          doi: null,
          arxiv: '2604.99901',
          pmid: null,
          url: '',
        },
        't2',
      )
      const sha = 'a'.repeat(64)
      ws.materialIngest.enqueue({
        sourceId: paper.paperId,
        sourceKind: 'paper',
        fileExt: '.pdf',
        title: paper.title,
        blobSha256: sha,
        byteSize: 256,
      })
      expect(ws.materialIngest.getSource(paper.paperId)?.activeParseId).toBeNull()

      // Non-existent parse is a no-op
      expect(ws.textLibrary.syncActiveParseId(paper.paperId, 'missing-parse', sha)).toBe(false)

      ws.evidence.saveParse({
        paperId: paper.paperId,
        parseId: 'p-layout',
        sourceSha256: sha,
        extractor: 'mineru-precise',
        quality: 'layout',
        blocks: [{ kind: 'text', page: 1, bbox: [0, 0, 100, 100], text: 'Layout text' }],
      })
      ws.evidence.saveParse({
        paperId: paper.paperId,
        parseId: 'p-fallback',
        sourceSha256: sha,
        extractor: 'pdfjs-basic',
        parseReason: 'MINERU_TIMEOUT',
        quality: 'text-only',
        blocks: [{ kind: 'text', page: 1, bbox: null, text: 'Fallback text' }],
      })

      // Mismatched SHA must not clobber active_parse_id
      expect(ws.textLibrary.syncActiveParseId(paper.paperId, 'p-layout', 'b'.repeat(64))).toBe(false)
      expect(ws.materialIngest.getSource(paper.paperId)?.activeParseId).toBeNull()

      // Matching SHA syncs active_parse_id cleanly
      expect(ws.textLibrary.syncActiveParseId(paper.paperId, 'p-layout', sha)).toBe(true)
      expect(ws.materialIngest.getSource(paper.paperId)?.activeParseId).toBe('p-layout')

      // listParsesForSource prioritizes layout before newer text-only fallback
      expect(ws.textLibrary.listParsesForSource(paper.paperId, sha)).toEqual([
        { parseId: 'p-layout', extractor: 'mineru-precise', quality: 'layout' },
        { parseId: 'p-fallback', extractor: 'pdfjs-basic', quality: 'text-only', parseReason: 'MINERU_TIMEOUT' },
      ])
    } finally {
      await fiber.dispose()
      await ctx.fiber.dispose()
    }
  })
})
