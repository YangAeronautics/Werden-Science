import { createHash } from 'node:crypto'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import { HarnessError } from '@deepseek-ai/dsh-error'
import type {
  DatasetDocument,
  FigureDocument,
  ManuscriptDocument,
  ObjectDetail,
  TableDocument,
} from '@werden-science/dsh-contracts'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { detailAnchors } from '../src/object-detail-anchors.ts'
import * as workspace from '../src/index.ts'

const sha = (text: string) => createHash('sha256').update(text).digest('hex')
const allowSeed = Object.assign(() => undefined, { allowTableValues: true as const })
const stamp = (turnSeq: number, agentId = 'werden-experiment') => ({
  topicId: 'a',
  sessionId: 'session-1',
  turnSeq,
  agentId,
  createdAt: 100 + turnSeq,
})

function makeTableDoc(overrides: Partial<TableDocument> = {}): TableDocument {
  return {
    schemaVersion: 1,
    kind: 'summary_table',
    sourceMode: 'script_generated',
    slotLabel: 'Tab. 1',
    headlineFinding: 'Method A outperforms baseline by 4.2%.',
    captionDraft: {
      title: 'Main ablation results',
      footnotes: 'Mean over 3 seeds.',
    },
    presentation: {
      decimals: 2,
      highlightBest: true,
      baselineRowId: 'row-base',
      bestRowId: 'row-ours',
    },
    provenance: {
      sourceKind: 'experiment',
      sourceObjectId: 'exp-1',
      sourceRunIds: ['run-1'],
      generatedByScriptPath: 'draft/scripts/agg.py',
      scriptSha256: sha('script-v1'),
      l1InputHash: sha('input-v1'),
      contentSha256: sha('content-v1'),
    },
    columns: [
      { key: 'acc', label: 'Accuracy', unit: '%', role: 'metric' },
      { key: 'pval', label: 'p-value', role: 'p_value' },
    ],
    rows: [
      { id: 'row-base', label: 'Baseline', values: { acc: '81.20', pval: '0.05' } },
      { id: 'row-ours', label: 'Ours', values: { acc: '85.40', pval: '0.001' } },
    ],
    ...overrides,
  }
}

function makeManualTableDoc(overrides: Partial<TableDocument> = {}): TableDocument {
  return {
    schemaVersion: 1,
    kind: 'literature_comparison',
    sourceMode: 'manual_entry',
    headlineFinding: 'Manual comparison across prior benchmarks.',
    captionDraft: {
      title: 'Prior work summary',
      footnotes: 'Collected manually.',
    },
    presentation: {
      decimals: 2,
      highlightBest: false,
    },
    provenance: {
      sourceKind: 'manual',
      sourceRunIds: [],
    },
    columns: [
      { key: 'score', label: 'Score', role: 'metric' },
    ],
    rows: [
      { id: 'r1', label: 'Paper A', values: { score: '77.5' } },
    ],
    ...overrides,
  }
}

function makeDatasetDoc(overrides: Partial<DatasetDocument> = {}): DatasetDocument {
  return {
    schemaVersion: 1,
    datasheet: {
      originKind: 'agent_built',
      description: 'Unified benchmark dataset',
      collectionProtocolSummary: 'Compiled via pipeline',
      builtByScriptPath: 'draft/tools/build.custom',
      releasePolicy: 'private_restricted',
      containsHumanOrPrivateData: false,
    },
    storage: {
      mode: 'bundled_assets',
      bundledPaths: ['assets/raw_counts.csv'],
      manifestSha256: sha(JSON.stringify([{ path: 'assets/raw_counts.csv', sha256: sha('id,val\n1,2\n') }])),
    },
    cohortCounts: [],
    columns: [],
    exclusionLog: [],
    qualityAudit: {
      duplicateCount: 0,
      warnings: [],
    },
    ...overrides,
  }
}

function makeManuscriptDoc(overrides: Partial<ManuscriptDocument> = {}): ManuscriptDocument {
  return {
    schemaVersion: 1,
    stage: 'drafting',
    venueSelection: {
      docType: 'tech_paper',
      outputLanguage: 'en',
      sourceFormat: 'latex',
      candidates: [],
      backupVenueNames: [],
    },
    story: {
      paperLevel: {
        tensionAndInsight: 'Core tension and insight',
        twoSentenceForOutsider: 'Two sentence summary.',
      },
      skeleton: {
        background: 'Background',
        limitations: ['Limitation 1'],
        keyIdeaOrGoal: 'Key idea',
        challenges: [],
        methodModules: [],
        contributions: [],
        consistencyChecks: {
          limitationsToKeyIdea: 'pass',
          keyIdeaToChallenges: 'pass',
          challengesToModules: 'pass',
          modulesToContributions: 'pass',
          introFirstSentenceCausalChain: 'pass',
        },
      },
      antiPatternFlags: [],
    },
    figureTableStoryboard: [],
    libraryExemplars: [],
    evidenceMap: [],
    reverseOutline: [],
    meaningRiskDiffs: [],
    rebuttalRounds: [],
    ...overrides,
  }
}

function makeFigureDoc(overrides: Partial<FigureDocument> = {}): FigureDocument {
  return {
    schemaVersion: 1,
    renderMode: 'microscopy_panel',
    dataBindingMode: 'live_bound',
    declaredSizeMm: { width: 120, height: 80 },
    slotLabel: 'Fig. 1',
    brief: {
      singleClaim: 'Signal concentrates at boundary.',
      rhetoricalRole: 'mechanism_evidence',
      lane: 'fast_direct',
      linkedClaimIds: ['c1'],
      referenceMaterialIds: [],
    },
    dataBindings: [
      {
        bindingId: 'b1',
        sourceKind: 'table',
        sourceObjectId: 'tab-1',
        boundInputHash: sha('tab-1'),
      },
    ],
    panels: [
      {
        panelId: 'p1',
        label: 'Panel A',
        sourceKind: 'material_image',
        sourceObjectId: 'mat-1',
        scaleBarMicrons: 25,
        channelLabels: ['DAPI', 'GFP'],
      },
    ],
    styling: {
      journalPresetId: 'nature',
      paletteId: 'okabe-ito',
      templateIds: ['panel-grid'],
      dualEncodingVerified: true,
    },
    qualityAudit: {},
    captionDraft: {
      firstSentenceFinding: 'Representative microscopy panels.',
      detailsAndStats: 'Scale bar: 25 um.',
    },
    ...overrides,
  }
}

describe('Batch 2 workspace contracts, protection, batch writes, dataset tree, anchors, and preferences', () => {
  let root: string
  let ctx: Context
  let ws: workspace.WerdenWorkspaceService
  let store: workspace.ObjectStore

  beforeEach(async () => {
    root = mkdtempSync(join(tmpdir(), 'werden-batch2-ws-'))
    ctx = new Context()
    await ctx.plugin(workspace, { dataRoot: root }).await()
    ws = ctx.werdenWorkspace
    store = ctx.werdenObjects
    ws.upsertTopic({ id: 'a', slug: 'topic-a', title: 'Topic A', phase: 'writing', updatedAt: 1 })
    ws.upsertTopic({ id: 'b', slug: 'topic-b', title: 'Topic B', phase: 'writing', updatedAt: 1 })
  })

  afterEach(async () => {
    await ctx.fiber.dispose()
    expect(ctx.get('werdenObjects')).toBeUndefined()
    expect(ctx.get('werdenWorkspace')).toBeUndefined()
    rmSync(root, { recursive: true, force: true })
  })

  it('orders table deliverable files and makes .bib files readable via deliverable and detail projections', async () => {
    expect(workspace.primaryFile.table).toBe('table.json')

    const { id: tableId } = await store.create('table', 'a')
    const tableDoc = makeManualTableDoc()
    await store.writeDraft(tableId, 'notes.md', '# notes', 0)
    await store.writeDraft(tableId, 'table.csv', 'label,score\nPaper A,77.5\n', 1)
    await store.writeDraft(tableId, 'table.tex', '\\begin{tabular}{lc}a&1\\end{tabular}', 2)
    await store.writeStructuredDoc(tableId, 'table', tableDoc, 3)

    const single = await store.readDeliverable(tableId, undefined, false)
    expect(single.files.map(f => f.name)).toEqual(['table.json'])

    const allTableFiles = await store.readDeliverable(tableId, undefined, true)
    expect(allTableFiles.files.map(f => f.name)).toEqual(['table.json', 'table.tex', 'table.csv', 'notes.md'])

    const { id: msId } = await store.create('manuscript', 'a')
    const bib = '@article{doe2025, title={Batch2}, author={Doe, Jane}, year={2025}}\n'
    await store.writeDraft(msId, 'main.tex', '\\documentclass{article}\n\\bibliography{references}', 0)
    await store.writeDraft(msId, 'references.bib', bib, 1)

    const msDeliverable = await store.readDeliverable(msId, undefined, true)
    expect(msDeliverable.files).toContainEqual({ name: 'references.bib', text: bib, version: 0 })

    const msDetail = await store.readDetail(msId, { topicId: 'a', kind: 'manuscript' })
    expect(msDetail.files).toContainEqual(expect.objectContaining({
      name: 'references.bib',
      format: 'text',
      text: bib,
    }))
  })

  it('rejects initial creation or promotion into script_generated table without allowTableValues: true', async () => {
    const { id: freshId } = await store.create('table', 'a')
    const scriptDoc = makeTableDoc()

    await expect(
      store.writeStructuredDoc(freshId, 'table', scriptDoc, 0, stamp(1)),
    ).rejects.toSatisfy((err: unknown) => err instanceof HarnessError && err.code === 'TABLE_VALUES_READONLY')

    await expect(
      store.writeGeneric(freshId, 'a', 'draft', 'table.json', JSON.stringify(scriptDoc), 0, stamp(1), () => undefined),
    ).rejects.toSatisfy((err: unknown) => err instanceof HarnessError && err.code === 'TABLE_VALUES_READONLY')

    const freshInspect = await store.inspect(freshId)
    expect(freshInspect.draftRevision).toBe(0)
    expect(freshInspect.draftFiles).toEqual([])

    // Promotion from manual_entry -> script_generated without allowTableValues is also rejected
    const { id: promoId } = await store.create('table', 'a')
    await store.writeStructuredDoc(promoId, 'table', makeManualTableDoc(), 0, stamp(1))
    await expect(
      store.writeStructuredDoc(promoId, 'table', scriptDoc, 1, stamp(2)),
    ).rejects.toSatisfy((err: unknown) => err instanceof HarnessError && err.code === 'TABLE_VALUES_READONLY')
    await expect(
      store.writeGeneric(promoId, 'a', 'draft', 'table.json', JSON.stringify(scriptDoc), 1, stamp(2), () => undefined),
    ).rejects.toSatisfy((err: unknown) => err instanceof HarnessError && err.code === 'TABLE_VALUES_READONLY')
  })

  it('protects script_generated tables against row/column/sourceMode/provenance mutations while permitting presentation/caption updates and allowTableValues guard', async () => {
    const { id } = await store.create('table', 'a')
    const base = makeTableDoc()
    await store.writeStructuredDoc(id, 'table', base, 0, stamp(1), allowSeed)

    const mutations: Array<{ label: string; doc: TableDocument }> = [
      {
        label: 'rows',
        doc: {
          ...base,
          rows: [
            base.rows[0]!,
            { ...base.rows[1]!, values: { acc: '99.99', pval: '0.001' } },
          ],
        },
      },
      {
        label: 'columns',
        doc: {
          ...base,
          columns: [...base.columns, { key: 'extra', label: 'Extra', role: 'meta' }],
        },
      },
      {
        label: 'sourceMode',
        doc: {
          ...base,
          sourceMode: 'survey_extracted',
        },
      },
      {
        label: 'provenance',
        doc: {
          ...base,
          provenance: {
            ...base.provenance,
            scriptSha256: sha('tampered-script'),
          },
        },
      },
    ]

    for (const item of mutations) {
      await expect(
        store.writeStructuredDoc(id, 'table', item.doc, 1, stamp(2)),
        `writeStructuredDoc(${item.label})`,
      ).rejects.toSatisfy((err: unknown) => err instanceof HarnessError && err.code === 'TABLE_VALUES_READONLY')

      await expect(
        store.writeGeneric(id, 'a', 'draft', 'table.json', JSON.stringify(item.doc), 1, stamp(2), () => undefined),
        `writeGeneric(${item.label})`,
      ).rejects.toSatisfy((err: unknown) => err instanceof HarnessError && err.code === 'TABLE_VALUES_READONLY')
    }

    // Presentation & captionDraft updates succeed via both writeStructuredDoc and writeGeneric
    const withPresentation: TableDocument = {
      ...base,
      presentation: { ...base.presentation, decimals: 3, highlightBest: false },
      captionDraft: { title: 'Updated caption', footnotes: 'Updated footnotes' },
    }
    const afterStruct = await store.writeStructuredDoc(id, 'table', withPresentation, 1, stamp(2))
    expect(afterStruct.draftRevision).toBe(2)

    const withCaptionOnly: TableDocument = {
      ...withPresentation,
      captionDraft: { title: 'Generic caption edit', footnotes: 'Updated footnotes' },
    }
    const afterGeneric = await store.writeGeneric(
      id,
      'a',
      'draft',
      'table.json',
      JSON.stringify(withCaptionOnly),
      2,
      stamp(3),
      () => undefined,
    )
    expect(afterGeneric.draftRevision).toBe(3)

    // Trusted aggregate guard (allowTableValues: true) permits updating script_generated values & provenance
    const regenerated: TableDocument = {
      ...withCaptionOnly,
      provenance: {
        ...withCaptionOnly.provenance,
        sourceRunIds: ['run-1', 'run-2'],
        scriptSha256: sha('script-v2'),
        l1InputHash: sha('input-v2'),
      },
      rows: [
        base.rows[0]!,
        { ...base.rows[1]!, values: { acc: '86.10', pval: '0.0005' } },
      ],
    }
    const afterTrusted = await store.writeStructuredDoc(
      id,
      'table',
      regenerated,
      3,
      stamp(4),
      allowSeed,
    )
    expect(afterTrusted.draftRevision).toBe(4)
    expect(JSON.parse(await store.read(id, 'table.json'))).toEqual(regenerated)
  })

  it('rejects manual_entry tables carrying scriptSha256 or l1InputHash with TABLE_PROVENANCE_FORBIDDEN', async () => {
    const { id } = await store.create('table', 'a')
    const validManual = makeManualTableDoc()
    await store.writeStructuredDoc(id, 'table', validManual, 0, stamp(1))

    for (const forgedProvenance of [
      { ...validManual.provenance, scriptSha256: sha('forged-script') },
      { ...validManual.provenance, l1InputHash: sha('forged-input') },
    ]) {
      const forged = { ...validManual, provenance: forgedProvenance }
      await expect(
        store.writeStructuredDoc(id, 'table', forged, 1, stamp(2)),
      ).rejects.toSatisfy((err: unknown) => err instanceof HarnessError && err.code === 'TABLE_PROVENANCE_FORBIDDEN')

      await expect(
        store.writeGeneric(id, 'a', 'draft', 'table.json', JSON.stringify(forged), 1, stamp(2), () => undefined),
      ).rejects.toSatisfy((err: unknown) => err instanceof HarnessError && err.code === 'TABLE_PROVENANCE_FORBIDDEN')
    }
  })

  it('controls table rollback via canRestoreDetail for manual_entry, matching protected state, cross-sourceMode, and provenance stripping', async () => {
    const tableScope = { topicId: 'a', kind: 'table' } as const

    // Case 1: manual_entry allows rollback across inline row edits
    const { id: manualId } = await store.create('table', 'a')
    const manualV1 = makeManualTableDoc()
    await store.writeStructuredDoc(manualId, 'table', manualV1, 0, stamp(1))
    await store.saveVersion(manualId, 1)
    const manualV2 = makeManualTableDoc({
      rows: [{ id: 'r1', label: 'Paper A', values: { score: '80.0' } }],
    })
    await store.writeStructuredDoc(manualId, 'table', manualV2, 2, stamp(2))

    expect((await store.readDetail(manualId, tableScope, 1)).capabilities.rollback).toBe(true)
    await expect(
      store.applyDetailAction(manualId, tableScope, { action: 'rollback', expectedRevision: 3, version: 1 }),
    ).resolves.toMatchObject({ currentVersion: 2, draftRevision: 4 })
    expect(JSON.parse(await store.read(manualId, 'table.json'))).toEqual(manualV1)

    // Case 2: script_generated allows rollback when protectedObjectState matches (only presentation/caption changed)
    const { id: scriptId } = await store.create('table', 'a')
    const scriptV1 = makeTableDoc()
    await store.writeStructuredDoc(scriptId, 'table', scriptV1, 0, stamp(1), allowSeed)
    await store.saveVersion(scriptId, 1)
    await store.writeStructuredDoc(
      scriptId,
      'table',
      makeTableDoc({ captionDraft: { title: 'Changed title', footnotes: 'Changed' } }),
      2,
      stamp(2),
    )
    expect((await store.readDetail(scriptId, tableScope, 1)).capabilities.rollback).toBe(true)
    await expect(
      store.applyDetailAction(scriptId, tableScope, { action: 'rollback', expectedRevision: 3, version: 1 }),
    ).resolves.toMatchObject({ currentVersion: 2, draftRevision: 4 })

    // Case 3: provenance-changing / stripping restore on script_generated is blocked
    const scriptV2NewProv = makeTableDoc({
      provenance: {
        ...scriptV1.provenance,
        scriptSha256: sha('script-v2'),
        l1InputHash: sha('input-v2'),
      },
    })
    await store.writeStructuredDoc(
      scriptId,
      'table',
      scriptV2NewProv,
      4,
      stamp(3),
      allowSeed,
    )
    expect((await store.readDetail(scriptId, tableScope, 1)).capabilities.rollback).toBe(false)
    await expect(
      store.applyDetailAction(scriptId, tableScope, { action: 'rollback', expectedRevision: 5, version: 1 }),
    ).rejects.toMatchObject({ code: 'OBJECT_READ_ONLY' })

    // Case 4: cross-sourceMode restore (manual_entry -> script_generated) is blocked
    const { id: crossId } = await store.create('table', 'a')
    await store.writeStructuredDoc(crossId, 'table', makeManualTableDoc(), 0, stamp(1))
    await store.saveVersion(crossId, 1)
    await store.writeStructuredDoc(
      crossId,
      'table',
      makeTableDoc(),
      2,
      stamp(2),
      allowSeed,
    )
    expect((await store.readDetail(crossId, tableScope, 1)).capabilities.rollback).toBe(false)
    await expect(
      store.applyDetailAction(crossId, tableScope, { action: 'rollback', expectedRevision: 3, version: 1 }),
    ).rejects.toMatchObject({ code: 'OBJECT_READ_ONLY' })
  })

  it('commits writeBatch across draft/, assets/, and manuscript.json in one revision bump and rejects bad batches atomically', async () => {
    const { id } = await store.create('manuscript', 'a')
    const initialDoc = makeManuscriptDoc()
    await store.writeStructuredDoc(id, 'manuscript', initialDoc, 0, stamp(1))

    const updatedDoc = makeManuscriptDoc({
      managedAssetsManifest: [
        {
          kind: 'figure',
          objectId: 'fig-1',
          targetRelPath: 'draft/figures/fig1.svg',
          sourceVersion: 1,
          sourceSha256: sha('<svg/>'),
          syncedAt: '2026-12-14T08:00:00Z',
        },
      ],
    })
    const pdfBytes = Buffer.from('%PDF-1.7\nbatch-compiled\n')

    const published = await store.writeBatch(
      id,
      [
        { folder: 'draft', name: 'figures/fig1.svg', content: '<svg/>' },
        { folder: 'assets', name: 'main.pdf', content: pdfBytes },
        { folder: 'draft', name: 'manuscript.json', content: JSON.stringify(updatedDoc), expectedKind: 'manuscript' },
      ],
      1,
      stamp(2),
    )
    expect(published.draftRevision).toBe(2)
    expect(await store.read(id, 'figures/fig1.svg')).toBe('<svg/>')
    expect((await store.readAssetBytes(id, 'main.pdf')).equals(pdfBytes)).toBe(true)
    expect(JSON.parse(await store.read(id, 'manuscript.json'))).toEqual(updatedDoc)

    // Atomic rejection cases: no partial files written and draftRevision stays 2
    await expect(
      store.writeBatch(
        id,
        [
          { folder: 'draft', name: 'figures/fig2.svg', content: '<svg>partial</svg>' },
          { folder: 'assets', name: 'build.log', content: 'ok' },
          { folder: 'draft', name: 'manuscript.json', content: '{"schemaVersion":1}', expectedKind: 'manuscript' },
        ],
        2,
        stamp(3),
      ),
    ).rejects.toMatchObject({ code: 'INVALID_OBJECT_DOCUMENT' })

    await expect(
      store.writeBatch(
        id,
        [
          { folder: 'draft', name: 'figures/fig2.svg', content: '<svg>partial</svg>' },
          { folder: 'draft', name: '../../escape.tex', content: 'evil' },
        ],
        2,
        stamp(3),
      ),
    ).rejects.toMatchObject({ code: 'INVALID_NAME' })

    await expect(
      store.writeBatch(
        id,
        [
          { folder: 'draft', name: 'figures/fig2.svg', content: '<svg>1</svg>' },
          { folder: 'draft', name: 'FIGURES/fig2.svg', content: '<svg>2</svg>' },
        ],
        2,
        stamp(3),
      ),
    ).rejects.toMatchObject({ code: 'INVALID_NAME' })

    const inspected = await store.inspect(id)
    expect(inspected.draftRevision).toBe(2)
    expect(inspected.draftFiles).toEqual(['figures/fig1.svg', 'manuscript.json'])
    expect(inspected.assetFiles).toEqual(['main.pdf'])
  })

  it('projects dataset fileTreeIndex stat-only without mutating frozen snapshots, classifies roles, truncates, rejects symlinks, and keeps external_pointer honest', async () => {
    const datasetScope = { topicId: 'a', kind: 'dataset' } as const
    const { id } = await store.create('dataset', 'a')
    const rawCsv = 'id,val\n1,2\n'
    const doc = makeDatasetDoc({
      storage: {
        mode: 'bundled_assets',
        bundledPaths: ['assets/raw_counts.csv', 'assets/missing_shard.parquet', 'assets/shard_2.parquet'],
        manifestSha256: sha(JSON.stringify([
          { path: 'assets/raw_counts.csv', sha256: sha(rawCsv) },
          { path: 'assets/missing_shard.parquet', sha256: sha('missing') },
          { path: 'assets/shard_2.parquet', sha256: sha('missing-2') },
        ])),
      },
    })

    await store.writeDraft(id, 'tools/build.custom', 'custom builder', 0)
    await store.writeDraft(id, 'derived/summary.txt', 'summary', 1)
    await store.writeDraft(id, 'README.md', 'readme', 2)
    await store.writeAsset(id, 'raw_counts.csv', Buffer.from(rawCsv), 3)
    await store.writeStructuredDoc(id, 'dataset', doc, 4)
    await store.saveVersion(id, 5)

    // Frozen snapshot on disk must NOT have been mutated with fileTreeIndex
    const frozenJsonPath = join(root, 'objects', id, 'versions', '1', 'dataset.json')
    const frozenOnDisk = JSON.parse(readFileSync(frozenJsonPath, 'utf8')) as DatasetDocument
    expect(frozenOnDisk.storage.fileTreeIndex).toBeUndefined()

    const draftDetail = await store.readDetail(id, datasetScope)
    const tree = draftDetail.document?.storage.fileTreeIndex
    expect(tree).toBeDefined()
    expect(tree?.entries).toEqual(expect.arrayContaining([
      expect.objectContaining({ path: 'draft/tools/build.custom', kind: 'file', role: 'script', integrity: 'ok' }),
      expect.objectContaining({ path: 'draft/derived/summary.txt', kind: 'file', role: 'derived', integrity: 'ok' }),
      expect.objectContaining({ path: 'draft/dataset.json', kind: 'file', role: 'derived', integrity: 'ok' }),
      expect.objectContaining({ path: 'draft/README.md', kind: 'file', role: 'other', integrity: 'ok' }),
      expect.objectContaining({ path: 'assets/raw_counts.csv', kind: 'file', role: 'raw', integrity: 'ok' }),
      expect.objectContaining({ path: 'assets/missing_shard.parquet', kind: 'file', role: 'raw', integrity: 'missing' }),
    ]))
    expect(tree?.primaryFormats).toEqual(expect.arrayContaining(['Parquet', 'CSV']))

    // Read-time truncation via buildDatasetFileTreeIndex maxEntries
    const truncated = workspace.buildDatasetFileTreeIndex(join(root, 'objects', id), doc, 3)
    expect(truncated.entries).toHaveLength(3)
    expect(truncated.truncatedCount).toBeGreaterThan(0)
    expect(truncated.totalFiles).toBe(tree?.totalFiles)
    expect(truncated.totalFolders).toBe(tree?.totalFolders)

    // Still untouched on disk after projection
    expect((JSON.parse(readFileSync(frozenJsonPath, 'utf8')) as DatasetDocument).storage.fileTreeIndex).toBeUndefined()

    // Symlink / junction rejection
    const outside = join(root, 'outside-dataset')
    mkdirSync(outside)
    writeFileSync(join(outside, 'secret.csv'), 'secret\n')
    const linkPath = join(root, 'objects', id, 'draft', 'escape-link')
    symlinkSync(outside, linkPath, process.platform === 'win32' ? 'junction' : 'dir')
    await expect(store.readDetail(id, datasetScope)).rejects.toMatchObject({ code: 'OBJECT_LINK' })
    expect(() => workspace.buildDatasetFileTreeIndex(join(root, 'objects', id), doc)).toThrowError(HarnessError)
    rmSync(linkPath, { recursive: true, force: true })

    // External pointer stays honest without accessing external path/URI
    const { id: extId } = await store.create('dataset', 'a')
    const externalDoc = makeDatasetDoc({
      storage: {
        mode: 'external_pointer',
        manifestSha256: '0'.repeat(64),
        externalPointer: {
          uriOrPath: '/nonexistent/external/corpus.parquet',
          totalSizeHuman: '12 GiB',
          samplePreviewPath: '/nonexistent/external/sample.csv',
        },
      },
    })
    await store.writeStructuredDoc(extId, 'dataset', externalDoc, 0)
    const extDetail = await store.readDetail(extId, datasetScope)
    expect(extDetail.document?.storage.fileTreeIndex).toEqual({
      totalFiles: 2,
      totalFolders: 0,
      totalSizeBytes: 0,
      primaryFormats: [],
      entries: [
        { path: '/nonexistent/external/corpus.parquet', kind: 'file', role: 'raw', integrity: 'missing' },
        { path: '/nonexistent/external/sample.csv', kind: 'file', role: 'derived', integrity: 'missing' },
      ],
    })
  })

  it('bounds dataset fileTreeIndex on > 600 files and nested dirs > maxDepth=4 without crashing readDetail', async () => {
    const datasetScope = { topicId: 'a', kind: 'dataset' } as const
    const { id } = await store.create('dataset', 'a')
    const objDir = join(root, 'objects', id)
    mkdirSync(join(objDir, 'draft', 'l1', 'l2', 'l3', 'l4'), { recursive: true })
    writeFileSync(join(objDir, 'draft', 'l1', 'l2', 'l3', 'l4', 'deep.csv'), 'DEEP_SECRET\n', 'utf8')
    mkdirSync(join(objDir, 'assets', 'shards'), { recursive: true })
    for (let i = 0; i < 610; i++) {
      writeFileSync(join(objDir, 'assets', 'shards', `shard_${String(i).padStart(4, '0')}.parquet`), `RAW_${i}`, 'utf8')
    }

    const doc = makeDatasetDoc({
      storage: {
        mode: 'bundled_assets',
        bundledPaths: ['assets/shards/shard_0000.parquet'],
        manifestSha256: sha('unused-in-stat-only'),
      },
    })
    await store.writeStructuredDoc(id, 'dataset', doc, 0)

    const t0 = performance.now()
    const directTree = workspace.buildDatasetFileTreeIndex(objDir, doc, 500)
    expect(performance.now() - t0).toBeLessThan(500)
    expect(directTree.entries).toHaveLength(500)
    expect(directTree.truncatedCount).toBe((directTree.totalFiles + directTree.totalFolders) - 500)
    expect(JSON.stringify(directTree)).not.toContain('RAW_0')

    // Regression: readDetail must also succeed when draft/ has nested directories deeper than maxDepth=4
    const detail = await store.readDetail(id, datasetScope)
    expect(detail.kind).toBe('dataset')
    expect(detail.document?.storage.fileTreeIndex?.entries).toHaveLength(500)
  })

  it('resolves table cell and figure sourceAnchorId / citation anchors through detailAnchors and readDetail', async () => {
    const paper = ws.paperCatalog.importInbox(sha('paper-b2'), 'Anchor Grounding Paper')
    const parsed = ws.evidence.saveParse({
      paperId: paper.paperId,
      parseId: 'parse-v1',
      quality: 'layout',
      blocks: [
        { text: 'Table cell evidence quote.', kind: 'text', bbox: null, page: 3 },
        { text: 'Figure panel evidence quote.', kind: 'text', bbox: null, page: 5 },
      ],
    })
    const tableAnchorId = parsed.blocks[0]!.anchorId
    const figureAnchorId = parsed.blocks[1]!.anchorId

    // End-to-end readDetail for Table with citation token inside cell value
    const { id: tableId } = await store.create('table', 'a')
    const tableDoc = makeManualTableDoc({
      rows: [
        {
          id: 'r1',
          label: 'Prior baseline',
          values: { score: `77.5 [[cite:${tableAnchorId}]]` },
        },
      ],
    })
    await store.writeStructuredDoc(tableId, 'table', tableDoc, 0, stamp(1))
    const tableDetail = await store.readDetail(tableId, { topicId: 'a', kind: 'table' })
    expect(tableDetail.anchors).toEqual([
      expect.objectContaining({
        id: tableAnchorId,
        paperId: paper.paperId,
        page: 3,
        quote: 'Table cell evidence quote.',
      }),
    ])

    // End-to-end readDetail for Figure with citation token inside panel label
    const { id: figureId } = await store.create('figure', 'a')
    const figureDoc = makeFigureDoc({
      panels: [
        {
          panelId: 'p1',
          label: `Panel A (werden:anchor/${figureAnchorId})`,
          sourceKind: 'material_image',
          sourceObjectId: 'mat-1',
        },
      ],
    })
    await store.writeStructuredDoc(figureId, 'figure', figureDoc, 0, stamp(1))
    const figureDetail = await store.readDetail(figureId, { topicId: 'a', kind: 'figure' })
    expect(figureDetail.anchors).toEqual([
      expect.objectContaining({
        id: figureAnchorId,
        paperId: paper.paperId,
        page: 5,
        quote: 'Figure panel evidence quote.',
      }),
    ])

    // Direct detailAnchors resolution for explicit sourceAnchorId fields on table rows and figure bindings/panels
    const syntheticTable = {
      ...tableDetail,
      document: {
        ...tableDoc,
        rows: [{ id: 'r1', label: 'Row', values: { score: '77.5' }, sourceAnchorId: tableAnchorId }],
      },
    } as unknown as ObjectDetail<'table'>
    expect(detailAnchors(syntheticTable, ws, []).anchors.map(a => a.id)).toEqual([tableAnchorId])

    const syntheticFigure = {
      ...figureDetail,
      document: {
        ...figureDoc,
        dataBindings: [{ ...figureDoc.dataBindings[0]!, sourceAnchorId: tableAnchorId }],
        panels: [{ panelId: 'p1', label: 'Panel A', sourceAnchorId: figureAnchorId }],
      },
    } as unknown as ObjectDetail<'figure'>
    expect(detailAnchors(syntheticFigure, ws, []).anchors.map(a => a.id)).toEqual([tableAnchorId, figureAnchorId])
  })

  it('validates latexToolchain and latexCommand preferences', () => {
    for (const toolchain of ['auto', 'tectonic', 'xelatex', 'pdflatex', 'none'] as const) {
      const updated = ws.preferences.putPreferences({
        latexToolchain: toolchain,
        latexCommand: `/usr/local/bin/${toolchain}`,
      })
      expect(updated.latexToolchain).toBe(toolchain)
      expect(updated.latexCommand).toBe(`/usr/local/bin/${toolchain}`)
    }

    expect(() => ws.preferences.putPreferences({ latexToolchain: 'miktex-invalid' })).toThrowError(/无效字段/)
    expect(() => ws.preferences.putPreferences({ latexCommand: 'x'.repeat(1025) })).toThrowError(/无效字段/)
    expect(() => ws.preferences.putPreferences({ latexCommand: 123 })).toThrowError(/无效字段/)
  })

  it('cleans up workspace and object services cleanly on fiber.dispose() and reopens cleanly', async () => {
    const { id } = await store.create('table', 'a')
    await store.writeStructuredDoc(id, 'table', makeManualTableDoc(), 0)

    await ctx.fiber.dispose()
    expect(ctx.get('werdenWorkspace')).toBeUndefined()
    expect(ctx.get('werdenObjects')).toBeUndefined()

    ctx = new Context()
    await ctx.plugin(workspace, { dataRoot: root }).await()
    ws = ctx.werdenWorkspace
    store = ctx.werdenObjects
    expect((await store.readDetail(id, { topicId: 'a', kind: 'table' })).document?.headlineFinding).toBe(
      'Manual comparison across prior benchmarks.',
    )
  })
})
