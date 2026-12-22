import { createHash } from 'node:crypto'
import { segmentParseSentences } from '../src/text-curator.ts'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import * as workspace from '@werden-science/dsh-workspace'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { IngestSupervisor } from '../src/auto-organizer.ts'
import { ParseError } from '../src/fulltext.ts'
import { effectiveParseOptions } from '../src/parse-tools.ts'

beforeEach(() => {
  for (const key of [
    'WERDEN_LLM_API_KEY', 'VISION_API_KEY', 'DEEPSEEK_API_KEY', 'OPENAI_API_KEY',
    'ANTHROPIC_API_KEY', 'GEMINI_API_KEY', 'GOOGLE_API_KEY', 'OPENROUTER_API_KEY',
    'DASHSCOPE_API_KEY', 'QWEN_API_KEY', 'ZHIPU_API_KEY', 'BIGMODEL_API_KEY', 'SILICONFLOW_API_KEY',
    'MINERU_API_KEY', 'WERDEN_LLM_BASE_URL', 'VISION_API_BASE', 'DEEPSEEK_API_BASE', 'OPENAI_BASE_URL', 'VISION_MODEL',
  ]) vi.stubEnv(key, undefined)
})
afterEach(() => vi.unstubAllEnvs())

it('imports direct sources, passes their immutable segments to the encoder, and rereads engine preferences', async () => {
  const root = mkdtempSync(join(tmpdir(), 'werden-direct-ingest-'))
  const ctx = new Context()
  try {
    await ctx.plugin(workspace, { dataRoot: root }).await()
    const ws = ctx.werdenWorkspace
    const inbox = ws.pathFor('libraryInbox')
    mkdirSync(inbox, { recursive: true })
    writeFileSync(join(inbox, '笔记.md'), '有来源的实验记录。')
    writeFileSync(join(inbox, '实验图.png'), Buffer.from('89504e470d0a1a0a01', 'hex'))
    const modalities = new Set<string>()
    ctx.provide('werdenRetriever', { indexSource: async (id: string) => {
      const [segment] = ws.materialIngest.uploadSegments(id)
      expect(segment?.anchorId).toBeTruthy()
      modalities.add(segment!.modality)
      return { degraded: false, reason: null }
    } } as never)
    ws.preferences.putPreferences({ autoIngest: false, mineruChannel: 'local', allowCloudUpload: false, localMineruCommand: 'legacy-cli' })
    const config = { autoOrganizePollMs: 0 }
    const supervisor = new IngestSupervisor(ctx, ws, config)
    try {
      await supervisor.waitForIdle()
      expect(supervisor.getStatus().jobs).toHaveLength(0)
      expect(effectiveParseOptions(ws, config)).not.toHaveProperty('allowCloudUpload')
      expect(effectiveParseOptions(ws, config)).not.toHaveProperty('localMineruCommand')
      ws.preferences.putPreferences({ mineruChannel: 'cloud', visionModel: 'camera-model' })
      expect(effectiveParseOptions(ws, config)).toMatchObject({ visionModel: 'camera-model' })
      await supervisor.control('scan')
      await supervisor.waitForIdle()
      expect(modalities).toEqual(new Set(['text','image']))
      expect(supervisor.getStatus()).toMatchObject({ done: 2, total: 2 })
    } finally { await supervisor.dispose() }
  } finally { await ctx.fiber.dispose(); rmSync(root, { recursive: true, force: true }) }
})

it('adopts only a parse for the current PDF and preserves curated sentences on automatic derivation', async () => {
  const root = mkdtempSync(join(tmpdir(), 'werden-adopt-parse-'))
  const ctx = new Context()
  try {
    await ctx.plugin(workspace, { dataRoot: root }).await()
    const ws = ctx.werdenWorkspace
    ws.upsertTopic({ id: 't', slug: 't', title: 'T', phase: 'surveying', updatedAt: 0 })
    const { paperId } = ws.paperCatalog.import({ source: 'arxiv', sourceId: 'a', title: 'A', authors: [], year: null, doi: null, arxiv: null, pmid: null, url: '' }, 't')
    const dir = join(ws.pathFor('librarySourcePapers'), paperId)
    mkdirSync(dir, { recursive: true })
    const bytes = 'evidence imported with a verified sidecar'
    writeFileSync(join(dir, 'source.pdf'), bytes)
    const sourceSha256 = createHash('sha256').update(bytes).digest('hex')
    const parseId = 'imported'
    const originalText = 'We propose a motion-aware regularizer for robust Gaussian tracking.'
    ws.evidence.saveParse({ paperId, parseId, sourceSha256, extractor: 'sidecar', quality: 'text-only', blocks: [{ text: originalText, page: 1, bbox: null, kind: 'text' }] })
    const seg = segmentParseSentences(paperId, parseId, ws.evidence.anchors(parseId))
    ws.textLibrary.saveSentences(parseId, seg.documentChecksum, seg.sentences)
    const [entry] = ws.textLibrary.upsertCuratedEntries(paperId, parseId, [{ sentenceId: seg.sentences[0]!.sentenceId, originalText, zhTranslation: '手工校译', sectionTag: 'Method', intentTag: '机理解释', topicTags: ['方法', '跟踪'] }])
    const supervisor = new IngestSupervisor(ctx, ws, { autoOrganize: false })
    try {
      await supervisor.triggerScan(paperId)
      await supervisor.waitForIdle()
      expect(supervisor.getStatus().jobs[0]).toMatchObject({ parseDone: true, deriveDone: true, stage: 'degraded', extractor: 'sidecar', errorCode: 'EMBEDDING_UNAVAILABLE' })
      expect(ws.textLibrary.listForPaper(paperId)).toEqual([entry])
      expect(ws.materialIngest.getSource(paperId)?.activeParseId).toBe(parseId)
      writeFileSync(join(dir, 'source.pdf'), 'replacement has no valid PDF parse')
      await supervisor.triggerScan(paperId)
      await supervisor.waitForIdle()
      expect(supervisor.getStatus().jobs[0]).toMatchObject({ parseDone: false, stage: 'failed' })
      expect(ws.materialIngest.getSource(paperId)?.activeParseId).toBeNull()
    } finally { await supervisor.dispose() }
  } finally { await ctx.fiber.dispose(); rmSync(root, { recursive: true, force: true }) }
})

it.each([false, true])('does not adopt an old parse when a new run is needed (explicit reparse=%s)', async forceReparse => {
  const root = mkdtempSync(join(tmpdir(), 'werden-pending-parse-'))
  const ctx = new Context()
  try {
    await ctx.plugin(workspace, { dataRoot: root }).await()
    const ws = ctx.werdenWorkspace
    ws.upsertTopic({ id: 't', slug: 't', title: 'T', phase: 'surveying', updatedAt: 0 })
    const { paperId } = ws.paperCatalog.import({ source: 'arxiv', sourceId: 'pending', title: 'A', authors: [], year: null, doi: null, arxiv: null, pmid: null, url: '' }, 't')
    const dir = join(ws.pathFor('librarySourcePapers'), paperId)
    const bytes = 'an intentionally invalid PDF, proving the worker actually retries parsing'
    mkdirSync(dir, { recursive: true })
    writeFileSync(join(dir, 'source.pdf'), bytes)
    const sourceSha256 = createHash('sha256').update(bytes).digest('hex')
    const parseId = 'interrupted'
    ws.evidence.saveParse({ paperId, parseId, sourceSha256, extractor: 'mineru-precise', quality: 'layout', blocks: [{ text: 'A partial parse.', page: 1, bbox: null, kind: 'text' }] })
    const artifactDir = join(ws.pathFor('libraryDerived'), paperId, 'parse', parseId)
    mkdirSync(artifactDir, { recursive: true })
    if (forceReparse) {
      const claim = ws.materialIngest.claim.bind(ws.materialIngest)
      vi.spyOn(ws.materialIngest, 'claim').mockImplementation(() => {
        const job = claim()
        return job?.stage === 'parsing' ? { ...job, forceReparse: true } : job
      })
    } else writeFileSync(join(artifactDir, '.pipeline-pending'), '')
    const supervisor = new IngestSupervisor(ctx, ws, { autoOrganize: false })
    try {
      await supervisor.triggerScan(paperId)
      await supervisor.waitForIdle()
      expect(supervisor.getStatus().jobs[0]).toMatchObject({ parseDone: false, stage: 'failed', errorCode: 'INVALID_PDF' })
      expect(ws.materialIngest.getSource(paperId)?.activeParseId).toBeNull()
      expect(ws.evidence.readParse(parseId)?.parseId).toBe(parseId)
    } finally { await supervisor.dispose() }
  } finally { await ctx.fiber.dispose(); rmSync(root, { recursive: true, force: true }) }
})

it('aborts and awaits an active encoder on fiber disposal; resume claims the embedding checkpoint only', async () => {
  const root = mkdtempSync(join(tmpdir(), 'werden-ingest-dispose-'))
  const ctx = new Context()
  try {
    await ctx.plugin(workspace, { dataRoot: root }).await()
    const ws = ctx.werdenWorkspace
    const store = ws.materialIngest
    const start = Promise.withResolvers<void>()
    let cleaned = false
    const encode = vi.fn(async (_id: string, signal: AbortSignal) => {
      start.resolve()
      await new Promise<void>(resolve => signal.addEventListener('abort', () => resolve(), { once: true }))
      await new Promise(resolve => setTimeout(resolve, 10))
      cleaned = true
      signal.throwIfAborted()
      return { degraded: false, reason: null }
    })
    ctx.provide('werdenRetriever', { indexSource: encode } as never)
    store.enqueue({ sourceId: 'id', sourceKind: 'paper', title: '例', blobSha256: 'a'.repeat(64), fileExt: '.pdf', byteSize: 10 })
    store.claim(); store.stageDone('id', 'parsing', { parseId: 'version-1' })
    store.claim(); store.stageDone('id', 'deriving')
    let supervisor!: IngestSupervisor
    const fiber = ctx.plugin(host => {
      supervisor = new IngestSupervisor(host, ws, { autoOrganizeDelayMs: 60_000, autoOrganizePollMs: 60_000 })
      host.effect(() => () => supervisor.dispose())
    })
    await fiber.await()
    await supervisor.control('resume')
    await start.promise
    await fiber.dispose()
    expect(cleaned).toBe(true)
    expect(store.list()[0]).toMatchObject({ stage: 'queued', parseDone: true, deriveDone: true, embedDone: false })
    expect(encode).toHaveBeenCalledTimes(1)
    encode.mockResolvedValue({ degraded: false, reason: null })
    const resumed = new IngestSupervisor(ctx, ws, { autoOrganize: false })
    try {
      await resumed.control('resume')
      await resumed.waitForIdle()
      expect(resumed.getStatus()).toMatchObject({ done: 1, jobs: [{ stage: 'ready', embedDone: true }] })
      expect(encode).toHaveBeenCalledTimes(2)
      expect(store.getSource('id')?.activeParseId).toBe('version-1')
    } finally { await resumed.dispose() }
  } finally { await ctx.fiber.dispose(); rmSync(root, { recursive: true, force: true }) }
})

it('runs optional knowledge condensing after embedding without ever failing the paper', async () => {
  const root = mkdtempSync(join(tmpdir(), 'werden-ingest-condense-'))
  const ctx = new Context()
  try {
    await ctx.plugin(workspace, { dataRoot: root }).await()
    const ws = ctx.werdenWorkspace
    const store = ws.materialIngest
    const seed = (id: string) => {
      store.enqueue({ sourceId: id, sourceKind: 'paper', title: id, blobSha256: createHash('sha256').update(id).digest('hex'), fileExt: '.pdf', byteSize: 10 })
      // Claim this source even while an earlier seed still waits for its embedding checkpoint.
      store.prioritize(id)
      store.claim(); store.stageDone(id, 'parsing', { parseId: `${id}-parse` })
      store.claim(); store.stageDone(id, 'deriving')
    }
    // No retriever and no knowledge plugin: the paper ends degraded by embedding, condensing is skipped.
    seed('p-absent')
    const supervisor = new IngestSupervisor(ctx, ws, { autoOrganize: false })
    try {
      await supervisor.control('resume')
      await supervisor.waitForIdle()
      expect(store.list()[0]).toMatchObject({ stage: 'degraded', errorCode: 'EMBEDDING_UNAVAILABLE', condenseDone: true, condenseStatus: 'skipped', condenseReason: 'KNOWLEDGE_DISABLED' })
      expect(supervisor.legacyStatus()).toMatchObject({ completedPapers: 1, failedPapers: 0 })

      ctx.provide('werdenRetriever', { indexSource: async () => ({ degraded: false, reason: null }) } as never)
      let autoExtract = false
      const idle: string[][] = []
      const condense = vi.fn(async (request: { paperId: string; parseId: string; signal: AbortSignal }) => {
        expect(request.parseId).toBe(`${request.paperId}-parse`)
        expect(request.signal.aborted).toBe(false)
        if (request.paperId === 'p-broken') throw Object.assign(new Error('model offline'), { code: 'KNOWLEDGE_LLM_FAILED' })
        return { status: 'done' as const, topicIds: ['t1'], cardId: `card-${request.paperId}` }
      })
      ctx.provide('werdenKnowledgeIngest', {
        autoExtractEnabled: () => autoExtract,
        condensePaper: condense,
        onQueueIdle: (topics: readonly string[]) => { idle.push([...topics]) },
      } as never)

      seed('p-off')
      await supervisor.control('resume')
      await supervisor.waitForIdle()
      expect(store.list().find(j => j.sourceId === 'p-off')).toMatchObject({ stage: 'ready', embedDone: true, condenseStatus: 'skipped', condenseReason: 'AUTO_EXTRACT_OFF' })
      expect(condense).not.toHaveBeenCalled()

      autoExtract = true
      seed('p-on'); seed('p-broken')
      await supervisor.control('resume')
      await supervisor.waitForIdle()
      expect(store.list().find(j => j.sourceId === 'p-on')).toMatchObject({ stage: 'ready', condenseStatus: 'done', condenseReason: null })
      // A knowledge failure is recorded on the job, while the paper itself stays ready.
      expect(store.list().find(j => j.sourceId === 'p-broken')).toMatchObject({ stage: 'ready', condenseStatus: 'degraded', condenseReason: 'KNOWLEDGE_LLM_FAILED' })
      expect(idle).toEqual([['t1']])

      // Backfill: only unsettled papers are requeued, and earlier checkpoints are kept.
      const status = await supervisor.control('requeue-condensing')
      expect(status.jobs.filter(j => j.stage === 'queued').map(j => j.sourceId).sort()).toEqual(['p-absent', 'p-broken', 'p-off'])
      await supervisor.waitForIdle()
      expect(store.list().find(j => j.sourceId === 'p-off')).toMatchObject({ stage: 'ready', condenseStatus: 'done', parseDone: true, deriveDone: true })
      expect(store.list().find(j => j.sourceId === 'p-absent')).toMatchObject({ stage: 'degraded', condenseStatus: 'done' })
      expect(condense.mock.calls.map(([r]) => r.paperId).sort()).toEqual(['p-absent', 'p-broken', 'p-broken', 'p-off', 'p-on'])
      expect(idle).toEqual([['t1'], ['t1']])
      expect(await supervisor.control('requeue-condensing', 'p-on')).toMatchObject({ jobs: expect.not.arrayContaining([expect.objectContaining({ stage: 'queued' })]) })
    } finally { await supervisor.dispose() }
  } finally { await ctx.fiber.dispose(); rmSync(root, { recursive: true, force: true }) }
})

it('keeps paper ingest running when the knowledge scheduler throws on queue idle', async () => {
  const root = mkdtempSync(join(tmpdir(), 'werden-ingest-idle-'))
  const ctx = new Context()
  try {
    await ctx.plugin(workspace, { dataRoot: root }).await()
    const ws = ctx.werdenWorkspace
    const store = ws.materialIngest
    ctx.provide('werdenRetriever', { indexSource: async () => ({ degraded: false, reason: null }) } as never)
    ctx.provide('werdenKnowledgeIngest', {
      autoExtractEnabled: () => true,
      condensePaper: async () => ({ status: 'done', topicIds: ['t1'] }),
      onQueueIdle: () => { throw new Error('scheduler broke') },
    } as never)
    store.enqueue({ sourceId: 'p', sourceKind: 'paper', title: 'p', blobSha256: 'b'.repeat(64), fileExt: '.pdf', byteSize: 1 })
    store.claim(); store.stageDone('p', 'parsing', { parseId: 'v1' })
    store.claim(); store.stageDone('p', 'deriving')
    const supervisor = new IngestSupervisor(ctx, ws, { autoOrganize: false })
    try {
      await supervisor.control('resume')
      await supervisor.waitForIdle()
      expect(supervisor.getStatus()).toMatchObject({ done: 1, lastError: '领域知识调度失败：scheduler broke', jobs: [{ stage: 'ready', condenseStatus: 'done' }] })
    } finally { await supervisor.dispose() }
  } finally { await ctx.fiber.dispose(); rmSync(root, { recursive: true, force: true }) }
})

it('settles a timed-out vector stage without losing knowledge extraction, then retries only embeddings', async () => {
  const root = mkdtempSync(join(tmpdir(), 'werden-ingest-timeout-'))
  const ctx = new Context()
  try {
    await ctx.plugin(workspace, { dataRoot: root }).await()
    const ws = ctx.werdenWorkspace
    const store = ws.materialIngest
    const encode = vi.fn(async (_id: string, signal: AbortSignal) => {
      await new Promise<void>(resolve => signal.addEventListener('abort', () => resolve(), { once: true }))
      signal.throwIfAborted()
      return { degraded: false, reason: null }
    })
    const condense = vi.fn(async () => ({ status: 'done', topicIds: [] }))
    ctx.provide('werdenRetriever', { indexSource: encode } as never)
    ctx.provide('werdenKnowledgeIngest', { autoExtractEnabled: () => true, condensePaper: condense, onQueueIdle: () => undefined } as never)
    store.enqueue({ sourceId: 'p', sourceKind: 'paper', title: 'p', blobSha256: 'd'.repeat(64), fileExt: '.pdf', byteSize: 1 })
    store.claim(); store.stageDone('p', 'parsing', { parseId: 'v1' })
    store.claim(); store.stageDone('p', 'deriving')
    const supervisor = new IngestSupervisor(ctx, ws, { autoOrganize: false, embeddingStageTimeoutMs: 10 })
    try {
      await supervisor.control('resume')
      await supervisor.waitForIdle()
      expect(store.list()[0]).toMatchObject({ stage: 'degraded', errorCode: 'INGEST_TIMEOUT', condenseStatus: 'done', embedDone: false })
      encode.mockResolvedValue({ degraded: false, reason: null })
      supervisor.retryEmbedding()
      await supervisor.waitForIdle()
      expect(store.list()[0]).toMatchObject({ stage: 'ready', condenseStatus: 'done', embedDone: true })
      expect(condense).toHaveBeenCalledTimes(1)
    } finally { await supervisor.dispose() }
  } finally { await ctx.fiber.dispose(); rmSync(root, { recursive: true, force: true }) }
})

it('persists extractor immediately after parsePdf so a downstream INGEST_TIMEOUT never reports null extractor', async () => {
  const root = mkdtempSync(join(tmpdir(), 'werden-ingest-early-extractor-'))
  const ctx = new Context()
  try {
    await ctx.plugin(workspace, { dataRoot: root }).await()
    const ws = ctx.werdenWorkspace
    ws.upsertTopic({ id: 't', slug: 't', title: 'T', phase: 'surveying', updatedAt: 0 })
    const { paperId } = ws.paperCatalog.import(
      { source: 'arxiv', sourceId: '2604.55555', title: 'Timeout After Parse', authors: ['Ada'], year: 2026, doi: null, arxiv: '2604.55555', pmid: null, url: '' },
      't',
    )
    const dir = join(ws.pathFor('librarySourcePapers'), paperId)
    mkdirSync(dir, { recursive: true })
    const stream = 'BT /F1 12 Tf 30 90 Td (On Replica we achieve 36.4 dB PSNR at 45 fps.) Tj ET'
    const objects = [
      '<< /Type /Catalog /Pages 2 0 R >>',
      '<< /Type /Pages /Count 1 /Kids [3 0 R] >>',
      '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 150] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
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
    body += 'xref\n0 6\n0000000000 65535 f \n' + offsets.slice(1).map(n => `${String(n).padStart(10, '0')} 00000 n \n`).join('') + `trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`
    writeFileSync(join(dir, 'source.pdf'), Buffer.from(body))

    // Fail after parsePdf + onParsed -> noteExtractor fires, simulating a downstream stage timeout.
    const saveParseSpy = vi.spyOn(ws.evidence, 'saveParse').mockImplementationOnce(() => {
      throw new ParseError('INGEST_TIMEOUT', '素材入库阶段超时')
    })
    const supervisor = new IngestSupervisor(ctx, ws, {
      autoOrganize: false,
      parsingStageTimeoutMs: 5_000,
    })
    try {
      await supervisor.triggerScan(paperId)
      await supervisor.waitForIdle()
      expect(saveParseSpy).toHaveBeenCalledTimes(1)
      const job = supervisor.getStatus().jobs.find(j => j.sourceId === paperId)
      expect(job).toMatchObject({
        stage: 'failed',
        errorCode: 'INGEST_TIMEOUT',
        extractor: 'pdfjs-basic',
        parseReason: 'MINERU_NOT_CONFIGURED',
      })
    } finally {
      saveParseSpy.mockRestore()
      await supervisor.dispose()
    }
  } finally {
    await ctx.fiber.dispose()
    rmSync(root, { recursive: true, force: true })
  }
}, 20_000)

it('reuses an existing completed mineru-precise parse matching source_sha256 and advances through parsing -> deriving -> embedding -> condensing', async () => {
  const root = mkdtempSync(join(tmpdir(), 'werden-ingest-reuse-mineru-'))
  const ctx = new Context()
  try {
    await ctx.plugin(workspace, { dataRoot: root }).await()
    const ws = ctx.werdenWorkspace
    ws.upsertTopic({ id: 't-reuse', slug: 'reuse', title: 'Reuse', phase: 'surveying', updatedAt: 1 })
    const { paperId } = ws.paperCatalog.import(
      { source: 'arxiv', sourceId: '2604.60001', title: 'Pre-parsed MinerU Paper', authors: ['Ada'], year: 2026, doi: null, arxiv: '2604.60001', pmid: null, url: '' },
      't-reuse',
    )
    const dir = join(ws.pathFor('librarySourcePapers'), paperId)
    mkdirSync(dir, { recursive: true })
    const bytes = Buffer.from('already parsed by werden_paper_parse')
    writeFileSync(join(dir, 'source.pdf'), bytes)
    const sha = createHash('sha256').update(bytes).digest('hex')

    const mineruParseId = '11111111-1111-4111-8111-111111111111'
    ws.evidence.saveParse({
      paperId,
      parseId: mineruParseId,
      sourceSha256: sha,
      extractor: 'mineru-precise',
      quality: 'layout',
      blocks: [
        { text: 'We propose a sparse Gaussian mapper that achieves 36.8 dB PSNR on Replica.', page: 1, bbox: [10, 20, 400, 60], kind: 'text' },
        { text: 'Unlike prior implicit methods, our design eliminates ray marching bottlenecks.', page: 1, bbox: [10, 70, 400, 110], kind: 'text' },
      ],
    })
    const seg = segmentParseSentences(paperId, mineruParseId, ws.evidence.anchors(mineruParseId))
    ws.textLibrary.saveSentences(mineruParseId, seg.documentChecksum, seg.sentences)

    // Even if a later degraded text-only parse exists for the same SHA, reuse the completed layout parse!
    const degradedParseId = '22222222-2222-4222-8222-222222222222'
    ws.evidence.saveParse({
      paperId,
      parseId: degradedParseId,
      sourceSha256: sha,
      extractor: 'pdfjs-basic',
      parseReason: 'MINERU_TIMEOUT',
      quality: 'text-only',
      blocks: [{ text: 'Fallback text only.', page: 1, bbox: null, kind: 'text' }],
    })

    const uploadSpy = vi.fn<typeof fetch>(() => { throw new Error('must not re-upload to MinerU') })
    const indexSource = vi.fn(async () => ({ degraded: false, reason: null }))
    const condensePaper = vi.fn(async (req: { paperId: string; parseId: string }) => {
      expect(req.parseId).toBe(mineruParseId)
      return { status: 'done' as const, topicIds: ['t-reuse'] }
    })
    ctx.provide('werdenRetriever', { indexSource } as never)
    ctx.provide('werdenKnowledgeIngest', {
      autoExtractEnabled: () => true,
      condensePaper,
      onQueueIdle: () => undefined,
    } as never)

    const supervisor = new IngestSupervisor(ctx, ws, { autoOrganize: false, fetch: uploadSpy })
    try {
      await supervisor.triggerScan(paperId)
      await supervisor.waitForIdle()
      expect(uploadSpy).not.toHaveBeenCalled()
      expect(indexSource).toHaveBeenCalledWith(paperId, expect.any(AbortSignal))
      expect(condensePaper).toHaveBeenCalledTimes(1)
      expect(supervisor.getStatus().jobs.find(j => j.sourceId === paperId)).toMatchObject({
        stage: 'ready',
        parseDone: true,
        deriveDone: true,
        embedDone: true,
        condenseDone: true,
        condenseStatus: 'done',
        extractor: 'mineru-precise',
      })
      expect(ws.materialIngest.getSource(paperId)?.activeParseId).toBe(mineruParseId)
      expect(ws.textLibrary.listForPaper(paperId).length).toBeGreaterThan(0)
    } finally {
      await supervisor.dispose()
    }
  } finally {
    await ctx.fiber.dispose()
    rmSync(root, { recursive: true, force: true })
  }
})

it('does not silently skip curatePaperTextMaterials in deriving when parse_runs has a newer parseId than active_parse_id', async () => {
  const root = mkdtempSync(join(tmpdir(), 'werden-ingest-deriving-sync-'))
  const ctx = new Context()
  try {
    await ctx.plugin(workspace, { dataRoot: root }).await()
    const ws = ctx.werdenWorkspace
    ws.upsertTopic({ id: 't-sync', slug: 'sync', title: 'Sync', phase: 'surveying', updatedAt: 1 })
    const { paperId } = ws.paperCatalog.import(
      { source: 'arxiv', sourceId: '2604.60002', title: 'Out-of-Sync Parse Paper', authors: ['Lin'], year: 2026, doi: null, arxiv: '2604.60002', pmid: null, url: '' },
      't-sync',
    )
    const sha = 'c'.repeat(64)
    const oldParseId = '33333333-3333-4333-8333-333333333333'
    const newParseId = '44444444-4444-4444-8444-444444444444'
    ws.evidence.saveParse({
      paperId,
      parseId: oldParseId,
      sourceSha256: sha,
      extractor: 'pdfjs-basic',
      quality: 'text-only',
      blocks: [{ text: 'Older text block.', page: 1, bbox: null, kind: 'text' }],
    })
    const oldSeg = segmentParseSentences(paperId, oldParseId, ws.evidence.anchors(oldParseId))
    ws.textLibrary.saveSentences(oldParseId, oldSeg.documentChecksum, oldSeg.sentences)

    // Seed ingest job with active_parse_id pointing to oldParseId and ready for deriving.
    ws.materialIngest.enqueue({ sourceId: paperId, sourceKind: 'paper', fileExt: '.pdf', title: 'Out-of-Sync Parse Paper', blobSha256: sha, byteSize: 128 })
    ws.materialIngest.claim()
    ws.materialIngest.stageDone(paperId, 'parsing', { parseId: oldParseId, extractor: 'pdfjs-basic' }, sha)
    expect(ws.materialIngest.getSource(paperId)?.activeParseId).toBe(oldParseId)

    // Now a newer parse arrives in parse_runs + paper_sentences without updating active_parse_id.
    ws.evidence.saveParse({
      paperId,
      parseId: newParseId,
      sourceSha256: sha,
      extractor: 'mineru-precise',
      quality: 'layout',
      blocks: [
        { text: 'We introduce a hierarchical attention regularizer that improves PSNR by 2.4 dB on Replica.', page: 1, bbox: [10, 10, 500, 60], kind: 'text' },
      ],
    })
    const newSeg = segmentParseSentences(paperId, newParseId, ws.evidence.anchors(newParseId))
    ws.textLibrary.saveSentences(newParseId, newSeg.documentChecksum, newSeg.sentences)

    ctx.provide('werdenRetriever', { indexSource: async () => ({ degraded: false, reason: null }) } as never)
    const supervisor = new IngestSupervisor(ctx, ws, { autoOrganize: false })
    try {
      await supervisor.control('resume')
      await supervisor.waitForIdle()
      expect(ws.materialIngest.getSource(paperId)?.activeParseId).toBe(newParseId)
      const curated = ws.textLibrary.listForPaper(paperId)
      expect(curated.length).toBeGreaterThan(0)
      expect(curated[0]?.parseId).toBe(newParseId)
      expect(supervisor.getStatus().jobs.find(j => j.sourceId === paperId)).toMatchObject({
        stage: 'ready',
        parseDone: true,
        deriveDone: true,
        embedDone: true,
      })
    } finally {
      await supervisor.dispose()
    }
  } finally {
    await ctx.fiber.dispose()
    rmSync(root, { recursive: true, force: true })
  }
})

it('decouples V2 LLM from parsing and degrades cleanly in deriving on per-request LLM timeout', async () => {
  const root = mkdtempSync(join(tmpdir(), 'werden-ingest-decoupled-llm-'))
  const ctx = new Context()
  try {
    await ctx.plugin(workspace, { dataRoot: root }).await()
    const ws = ctx.werdenWorkspace
    ws.upsertTopic({ id: 't-dec', slug: 'dec', title: 'Decoupled', phase: 'surveying', updatedAt: 1 })
    const { paperId } = ws.paperCatalog.import(
      { source: 'arxiv', sourceId: '2604.60003', title: 'DecoupledGS: Fast Parse', authors: ['Ada'], year: 2026, doi: null, arxiv: '2604.60003', pmid: null, url: '' },
      't-dec',
    )
    const dir = join(ws.pathFor('librarySourcePapers'), paperId)
    mkdirSync(dir, { recursive: true })
    const stream = 'BT /F1 12 Tf 30 90 Td (We propose DecoupledGS achieving 36.4 dB PSNR at 45 fps on Replica.) Tj ET'
    const objects = [
      '<< /Type /Catalog /Pages 2 0 R >>',
      '<< /Type /Pages /Count 1 /Kids [3 0 R] >>',
      '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 600 150] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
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
    body += 'xref\n0 6\n0000000000 65535 f \n' + offsets.slice(1).map(n => `${String(n).padStart(10, '0')} 00000 n \n`).join('') + `trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`
    writeFileSync(join(dir, 'source.pdf'), Buffer.from(body))

    vi.stubEnv('WERDEN_LLM_API_KEY', 'test-key')
    vi.stubEnv('WERDEN_LLM_BASE_URL', 'https://llm.invalid/v1')
    const hangingFetch = vi.fn<typeof fetch>((_input, init) => new Promise((_resolve, reject) => {
      init?.signal?.addEventListener('abort', () => reject(init.signal?.reason ?? new DOMException('timeout', 'TimeoutError')), { once: true })
    }))
    ctx.provide('werdenRetriever', { indexSource: async () => ({ degraded: false, reason: null }) } as never)

    const supervisor = new IngestSupervisor(ctx, ws, {
      autoOrganize: false,
      parsingStageTimeoutMs: 5_000,
      derivingStageTimeoutMs: 10_000,
      llmTimeoutMs: 40,
      fetch: hangingFetch,
      fetchImpl: hangingFetch,
    })
    try {
      await supervisor.triggerScan(paperId)
      await supervisor.waitForIdle()
      // LLM calls happened in deriving and timed out cleanly to offline fallback instead of failing the job!
      expect(hangingFetch).toHaveBeenCalled()
      const job = supervisor.getStatus().jobs.find(j => j.sourceId === paperId)
      expect(job).toMatchObject({
        parseDone: true,
        deriveDone: true,
        embedDone: true,
        extractor: 'pdfjs-basic',
        parseReason: 'MINERU_NOT_CONFIGURED',
      })
      expect(job?.stage).not.toBe('failed')
      expect(ws.textLibrary.listForPaper(paperId).length).toBeGreaterThan(0)
      expect(ws.materialIngest.getSource(paperId)?.activeParseId).toBeTruthy()
    } finally {
      vi.unstubAllEnvs()
      await supervisor.dispose()
    }
  } finally {
    await ctx.fiber.dispose()
    rmSync(root, { recursive: true, force: true })
  }
}, 20_000)
