import { describe, expect, it } from 'vitest'
import {
  BUILTIN_ROLE_SUMMARIES,
  CANVAS_OBJECT_META,
  OBJECT_KIND_META,
  ObjectDocumentError,
  WERDEN_OBJECT_KINDS,
  canvasLine,
  deriveBodyFromDoc,
  deriveCanvasAttention,
  deriveFigureBody,
  deriveTableBody,
  isStructuredObjectKind,
  objectDocumentToolSchema,
  projectObjectDocument,
  protectedObjectState,
  tableDocument,
  validateObjectDocument,
  type BridgePreferences,
  type DatasetDocument,
  type ExperimentDocument,
  type FigureDocument,
  type ManuscriptDocument,
  type ObjectDetailKind,
  type TableDocument,
} from '../src/index.ts'

const SHA_A = 'a'.repeat(64)
const SHA_B = 'b'.repeat(64)
const SHA_C = 'c'.repeat(64)
const NA = { status: 'na', note: 'Not yet assessed' } as const

function makeTableDoc(overrides: Partial<TableDocument> = {}): TableDocument {
  return {
    schemaVersion: 1,
    kind: 'summary_table',
    sourceMode: 'script_generated',
    slotLabel: 'Tab. 1',
    headlineFinding: 'Method A outperforms baseline by 3.2 points.',
    captionDraft: {
      title: 'Main quantitative comparison across benchmarks.',
      footnotes: 'Best results in bold.',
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
      sourceRunIds: ['run-1', 'run-2'],
      generatedByScriptPath: 'scripts/aggregate_table.py',
      scriptSha256: SHA_A,
      l1InputHash: SHA_B,
      contentSha256: SHA_C,
    },
    columns: [
      { key: 'method', label: 'Method', role: 'group' },
      { key: 'acc', label: 'Accuracy', unit: '%', role: 'metric' },
      { key: 'delta', label: 'Delta', role: 'delta' },
    ],
    rows: [
      { id: 'row-base', label: 'Baseline', values: { method: 'Base', acc: '81.20', delta: '0.00' } },
      { id: 'row-ours', label: 'Ours', values: { method: 'Ours', acc: '84.40', delta: '+3.20' } },
    ],
    ...overrides,
  }
}

function makeExperimentDoc(): ExperimentDocument {
  return {
    schemaVersion: 1,
    protocol: {
      kind: 'confirmatory',
      objective: 'Verify main accuracy gain',
      variables: { independent: ['method'], dependent: ['accuracy'], controlled: ['seed'] },
      baselines: [{ name: 'Base', tuningStatus: 'fairly_tuned_verified' }],
      successAndKillCriteria: { primaryMetric: 'accuracy', expectedDirection: 'higher', killThreshold: '< 1%' },
      lock: { locked: false, postLockAmendments: [] },
    },
    repoRefs: [],
    runs: [],
    resultTables: [
      {
        tableId: 'RES-01',
        title: 'Main results',
        kind: 'summary_table',
        filePath: 'assets/tables/res01.csv',
        format: 'csv',
        rowCount: 2,
        columns: [
          { name: 'method', role: 'group' },
          { name: 'acc', unit: '%', role: 'y_metric' },
        ],
        sourceRunIds: ['run-1'],
        l1InputHash: SHA_A,
        sha256: SHA_B,
      },
    ],
    evidenceChain: {
      evalIntegrityAudit: {
        auditorAgentId: 'werden-audit-referee',
        overallStatus: 'pending',
        checks: {
          dataLeakage: NA,
          metricSemantics: NA,
          alignmentAndEdgeCases: NA,
          formulaVsCode: NA,
          conversionPenaltyChecks: [],
        },
      },
      claims: [],
      finalVerdict: { status: 'pending', summary: '' },
    },
  }
}

function makeFigureDoc(overrides: Partial<FigureDocument> = {}): FigureDocument {
  return {
    schemaVersion: 1,
    renderMode: 'quantitative_py',
    dataBindingMode: 'live_bound',
    declaredSizeMm: { width: 170, height: 95 },
    slotLabel: 'Fig. 1',
    brief: {
      singleClaim: 'Accuracy improves monotonically across scales.',
      rhetoricalRole: 'comparison',
      lane: 'fast_direct',
      linkedClaimIds: ['claim-1'],
      referenceMaterialIds: [],
    },
    dataBindings: [
      {
        bindingId: 'bind-1',
        sourceKind: 'experiment_result_table',
        sourceObjectId: 'exp-1',
        resultTableId: 'RES-01',
        boundInputHash: SHA_A,
      },
    ],
    styling: {
      journalPresetId: 'nature-double',
      paletteId: 'okabe-ito',
      templateIds: ['grouped-bar'],
      dualEncodingVerified: true,
    },
    qualityAudit: {},
    captionDraft: {
      firstSentenceFinding: 'Ours outperforms baselines.',
      detailsAndStats: 'n = 5 seeds.',
    },
    ...overrides,
  }
}

function makeDatasetDoc(overrides: Partial<DatasetDocument> = {}): DatasetDocument {
  return {
    schemaVersion: 1,
    datasheet: {
      originKind: 'synthetic',
      description: 'Benchmark dataset',
      collectionProtocolSummary: 'Generated deterministically',
      releasePolicy: 'private_restricted',
      containsHumanOrPrivateData: false,
    },
    storage: {
      mode: 'bundled_assets',
      manifestSha256: SHA_A,
    },
    cohortCounts: [{ unitName: 'samples', count: 100, computedByScriptPath: 'scripts/count.py' }],
    columns: [],
    exclusionLog: [],
    qualityAudit: { duplicateCount: 0, warnings: [] },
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
        tensionAndInsight: 'Structured evidence avoids overclaiming.',
        twoSentenceForOutsider: 'We verify every table and figure against source runs.',
      },
      skeleton: {
        background: 'Background',
        limitations: ['Limitation 1'],
        keyIdeaOrGoal: 'Core idea',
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
    figureTableStoryboard: [
      {
        slotId: 'slot-fig-1',
        kind: 'figure',
        targetSection: 'sec:results',
        rhetoricalMessage: 'Main comparison',
        boundClaimIds: ['c1'],
        linkedFigureObjectId: 'fig-1',
        status: 'ready',
      },
    ],
    libraryExemplars: [],
    evidenceMap: [],
    reverseOutline: [],
    meaningRiskDiffs: [],
    rebuttalRounds: [],
    ...overrides,
  }
}

describe('Batch 2 contracts: table registration & canvas projections', () => {
  it('registers table across WERDEN_OBJECT_KINDS, metadata maps, role summaries, codecs, and ObjectDetailKind', () => {
    expect(WERDEN_OBJECT_KINDS).toContain('table')
    expect(OBJECT_KIND_META.table).toEqual({ shortLabel: '表格', fullLabel: '表格数据' })
    expect(CANVAS_OBJECT_META.table).toEqual({
      kind: 'table',
      labelZh: '结果表格',
      shortTagZh: '表格',
      roleGroup: 'validation',
    })
    expect(BUILTIN_ROLE_SUMMARIES['werden-experiment'].produces).toEqual(['experiment', 'dataset', 'table'])
    expect(isStructuredObjectKind('table')).toBe(true)

    const schema = objectDocumentToolSchema('table')
    expect(schema).toMatchObject({
      type: 'object',
      additionalProperties: false,
    })

    const detailKind: ObjectDetailKind = 'table'
    expect(detailKind).toBe('table')
  })

  it('derives canvasLine and deriveCanvasAttention for table nodes', () => {
    expect(canvasLine('table', { slotLabel: 'Tab. 1', rowCount: 4, colCount: 5 })).toBe('Tab. 1 · 4×5')
    expect(canvasLine('table', { rowCount: 3, colCount: 2 })).toBe('3×2')
    expect(canvasLine('table', { slotLabel: '   ' })).toBe('')
    expect(canvasLine('table', { slotLabel: 'A'.repeat(30), rowCount: 1, colCount: 1 }).length).toBeLessThanOrEqual(24)

    expect(deriveCanvasAttention('table', { upstreamStale: true })).toBe('needs-review')
    expect(deriveCanvasAttention('table', { upstreamStale: false })).toBe('none')
    expect(deriveCanvasAttention('table', {})).toBe('none')
  })
})

describe('Batch 2 contracts: tableDocument codec & deriveTableBody', () => {
  it.each(['script_generated', 'survey_extracted', 'manual_entry'] as const)(
    'validates %s table documents cleanly via codec and validateObjectDocument',
    (sourceMode) => {
      const doc = makeTableDoc({
        sourceMode,
        provenance:
          sourceMode === 'manual_entry'
            ? { sourceKind: 'manual', sourceRunIds: [] }
            : sourceMode === 'survey_extracted'
              ? { sourceKind: 'survey', sourceObjectId: 'sur-1', sourceRunIds: [] }
              : {
                  sourceKind: 'experiment',
                  sourceObjectId: 'exp-1',
                  sourceRunIds: ['run-1'],
                  generatedByScriptPath: 'scripts/table.py',
                  scriptSha256: SHA_A,
                  l1InputHash: SHA_B,
                },
      })
      const snapshot = structuredClone(doc)
      expect(tableDocument.read(doc, 'table')).toEqual(snapshot)
      expect(validateObjectDocument('table', doc)).toEqual(snapshot)
      expect(doc).toEqual(snapshot)
    },
  )

  it('accepts all tableKind variants and optional row/doc stale markers', () => {
    for (const kind of ['summary_table', 'parameter_sweep', 'reproduction_diff', 'literature_comparison'] as const) {
      const doc = makeTableDoc({
        kind,
        upstreamStale: true,
        rows: [
          { id: 'r1', label: 'Row 1', values: { method: 'A', acc: '90.1' }, stale: true },
        ],
      })
      const parsed = validateObjectDocument('table', doc)
      expect(parsed.kind).toBe(kind)
      expect(parsed.upstreamStale).toBe(true)
      expect(parsed.rows[0]?.stale).toBe(true)
    }
  })

  it('rejects manual_entry tables that set scriptSha256 or l1InputHash', () => {
    const withScriptSha = makeTableDoc({
      sourceMode: 'manual_entry',
      provenance: {
        sourceKind: 'manual',
        sourceRunIds: [],
        scriptSha256: SHA_A,
      },
    })
    expect(() => tableDocument.read(withScriptSha, 'table')).toThrow(ObjectDocumentError)
    expect(() => validateObjectDocument('table', withScriptSha)).toThrow(
      'manual_entry tables must not set scriptSha256 or l1InputHash',
    )

    const withL1Hash = makeTableDoc({
      sourceMode: 'manual_entry',
      provenance: {
        sourceKind: 'manual',
        sourceRunIds: [],
        l1InputHash: SHA_B,
      },
    })
    expect(() => tableDocument.read(withL1Hash, 'table')).toThrow(ObjectDocumentError)
    expect(() => validateObjectDocument('table', withL1Hash)).toThrow(
      'manual_entry tables must not set scriptSha256 or l1InputHash',
    )
  })

  it('rejects empty, whitespace-padded, or duplicate column keys', () => {
    const emptyKey = makeTableDoc({
      columns: [{ key: '', label: 'Empty', role: 'metric' }],
      rows: [],
    })
    expect(() => validateObjectDocument('table', emptyKey)).toThrow(ObjectDocumentError)

    const blankKey = makeTableDoc({
      columns: [{ key: '   ', label: 'Blank', role: 'metric' }],
      rows: [],
    })
    expect(() => validateObjectDocument('table', blankKey)).toThrow(ObjectDocumentError)

    const paddedKey = makeTableDoc({
      columns: [{ key: ' acc ', label: 'Accuracy', role: 'metric' }],
      rows: [],
    })
    expect(() => validateObjectDocument('table', paddedKey)).toThrow(ObjectDocumentError)

    const duplicateKey = makeTableDoc({
      columns: [
        { key: 'acc', label: 'Accuracy 1', role: 'metric' },
        { key: 'acc', label: 'Accuracy 2', role: 'metric' },
      ],
      rows: [],
    })
    expect(() => validateObjectDocument('table', duplicateKey)).toThrow(ObjectDocumentError)
  })

  it('rejects row.values containing keys not declared in columns', () => {
    const unknownCellKey = makeTableDoc({
      rows: [
        { id: 'r1', label: 'Row 1', values: { method: 'Ours', undeclared_col: '42' } },
      ],
    })
    expect(() => tableDocument.read(unknownCellKey, 'table')).toThrow(ObjectDocumentError)
    expect(() => validateObjectDocument('table', unknownCellKey)).toThrow('declared column key')
  })

  it('derives TableBody accurately and omits unset optional fields', () => {
    const fullDoc = makeTableDoc({ upstreamStale: true })
    const fullBody = deriveTableBody(fullDoc)
    expect(fullBody).toEqual({
      kind: 'summary_table',
      sourceMode: 'script_generated',
      slotLabel: 'Tab. 1',
      headlineFinding: 'Method A outperforms baseline by 3.2 points.',
      rowCount: 2,
      colCount: 3,
      columnLabels: ['Method', 'Accuracy', 'Delta'],
      hasScriptProvenance: true,
      upstreamStale: true,
    })
    expect(deriveBodyFromDoc('table', fullDoc)).toEqual(fullBody)
    expect(projectObjectDocument('table', fullDoc).summary).toEqual(fullBody)

    const minimalDoc: TableDocument = {
      schemaVersion: 1,
      kind: 'literature_comparison',
      sourceMode: 'survey_extracted',
      headlineFinding: 'Comparison across 3 papers.',
      captionDraft: { title: 'Literature comparison', footnotes: '' },
      presentation: { decimals: 1, highlightBest: false },
      provenance: {
        sourceKind: 'survey',
        sourceRunIds: [],
        scriptSha256: SHA_A, // missing l1InputHash -> hasScriptProvenance must be false
      },
      columns: [{ key: 'paper', label: 'Paper', role: 'meta' }],
      rows: [{ id: 'r1', label: 'Paper A', values: { paper: 'Smith 2024' } }],
    }
    const minimalBody = deriveTableBody(minimalDoc)
    expect(minimalBody).toEqual({
      kind: 'literature_comparison',
      sourceMode: 'survey_extracted',
      headlineFinding: 'Comparison across 3 papers.',
      rowCount: 1,
      colCount: 1,
      columnLabels: ['Paper'],
      hasScriptProvenance: false,
    })
    expect('slotLabel' in minimalBody).toBe(false)
    expect('upstreamStale' in minimalBody).toBe(false)
  })
})

describe('Batch 2 contracts: protectedObjectState for table', () => {
  it('protects rows, columns, sourceMode, and provenance for script_generated tables while leaving presentation/caption editable', () => {
    const base = makeTableDoc({ sourceMode: 'script_generated' })
    const cosmeticEdit = makeTableDoc({
      sourceMode: 'script_generated',
      slotLabel: 'Tab. 2',
      headlineFinding: 'Updated headline',
      captionDraft: { title: 'New title', footnotes: 'Updated note' },
      presentation: { decimals: 3, highlightBest: false },
    })
    expect(protectedObjectState('table', cosmeticEdit)).toEqual(protectedObjectState('table', base))

    const valueEdit = makeTableDoc({
      sourceMode: 'script_generated',
      rows: [
        { id: 'row-base', label: 'Baseline', values: { method: 'Base', acc: '99.99', delta: '0.00' } },
        { id: 'row-ours', label: 'Ours', values: { method: 'Ours', acc: '84.40', delta: '+3.20' } },
      ],
    })
    expect(protectedObjectState('table', valueEdit)).not.toEqual(protectedObjectState('table', base))

    const colEdit = makeTableDoc({
      sourceMode: 'script_generated',
      columns: [
        { key: 'method', label: 'Method Renamed', role: 'group' },
        { key: 'acc', label: 'Accuracy', unit: '%', role: 'metric' },
        { key: 'delta', label: 'Delta', role: 'delta' },
      ],
    })
    expect(protectedObjectState('table', colEdit)).not.toEqual(protectedObjectState('table', base))
  })

  it.each(['manual_entry', 'survey_extracted'] as const)(
    'allows rows edits for %s while protecting sourceMode, columns, and provenance',
    (sourceMode) => {
      const provenance =
        sourceMode === 'manual_entry'
          ? { sourceKind: 'manual' as const, sourceRunIds: [] }
          : { sourceKind: 'survey' as const, sourceObjectId: 'sur-1', sourceRunIds: [] }
      const base = makeTableDoc({ sourceMode, provenance })
      const editedRows = makeTableDoc({
        sourceMode,
        provenance,
        rows: [
          { id: 'row-new', label: 'Added', values: { method: 'New', acc: '88.00', delta: '+6.80' } },
        ],
      })
      expect(protectedObjectState('table', editedRows)).toEqual(protectedObjectState('table', base))

      const changedMode = makeTableDoc({
        sourceMode: 'script_generated',
        provenance,
      })
      expect(protectedObjectState('table', changedMode)).not.toEqual(protectedObjectState('table', base))

      const changedProvenance = makeTableDoc({
        sourceMode,
        provenance: { ...provenance, sourceObjectId: 'forged-id' },
      })
      expect(protectedObjectState('table', changedProvenance)).not.toEqual(protectedObjectState('table', base))

      const changedColumns = makeTableDoc({
        sourceMode,
        provenance,
        columns: [
          { key: 'method', label: 'Method', role: 'group' },
          { key: 'acc', label: 'F1', unit: '%', role: 'metric' },
          { key: 'delta', label: 'Delta', role: 'delta' },
        ],
      })
      expect(protectedObjectState('table', changedColumns)).not.toEqual(protectedObjectState('table', base))
    },
  )

  it('handles null or malformed table state safely', () => {
    expect(protectedObjectState('table', null)).toEqual({
      sourceMode: null,
      provenance: {},
      columns: [],
      rows: [],
    })
  })
})

describe('Batch 2 contracts: experiment resultTables[].tableObjectId? backward compatibility', () => {
  it('validates v1 experiment documents without tableObjectId and accepts optional tableObjectId', () => {
    const v1Doc = makeExperimentDoc()
    expect(validateObjectDocument('experiment', v1Doc)).toEqual(v1Doc)

    const firstTable = v1Doc.resultTables[0]
    expect(firstTable).toBeDefined()
    const linkedDoc: ExperimentDocument = {
      ...v1Doc,
      resultTables: [
        {
          ...firstTable!,
          tableObjectId: 'table-res-01',
        },
      ],
    }
    const parsed = validateObjectDocument('experiment', linkedDoc)
    expect(parsed.resultTables[0]?.tableObjectId).toBe('table-res-01')

    const withExtraField = {
      ...v1Doc,
      resultTables: [{ ...firstTable!, unknownProp: true }],
    }
    expect(() => validateObjectDocument('experiment', withExtraField)).toThrow(ObjectDocumentError)
  })
})

describe('Batch 2 contracts: figure schema extensions & deriveFigureBody', () => {
  it.each([
    'quantitative_py',
    'schematic_svg',
    'hybrid_panels',
    'ai_raster_to_svg',
    'microscopy_panel',
  ] as const)('accepts renderMode=%s', (renderMode) => {
    const doc = makeFigureDoc({ renderMode })
    expect(validateObjectDocument('figure', doc).renderMode).toBe(renderMode)
  })

  it('accepts all extended dataBindings.sourceKind values while enforcing resultTableId for experiment_result_table', () => {
    for (const sourceKind of ['dataset', 'table', 'idea', 'material_image'] as const) {
      const doc = makeFigureDoc({
        dataBindings: [{ bindingId: 'b1', sourceKind, sourceObjectId: 'obj-1', boundInputHash: SHA_A }],
      })
      expect(validateObjectDocument('figure', doc).dataBindings[0]?.sourceKind).toBe(sourceKind)
    }

    const missingResultTableId = makeFigureDoc({
      dataBindings: [{ bindingId: 'b1', sourceKind: 'experiment_result_table', sourceObjectId: 'exp-1', boundInputHash: SHA_A }],
    })
    expect(() => validateObjectDocument('figure', missingResultTableId)).toThrow(ObjectDocumentError)
  })

  it('validates optional panels[], qualityAudit.imagingComplianceAudit, and derives FigureBody fields', () => {
    const base = makeFigureDoc()
    const baseBody = deriveFigureBody(validateObjectDocument('figure', base))
    expect(baseBody.paletteId).toBe('okabe-ito')
    expect(baseBody.panelCount).toBe(0)
    expect(baseBody.stalePanelIds).toEqual([])
    expect('imagingComplianceStatus' in baseBody).toBe(false)

    const microscopy = makeFigureDoc({
      renderMode: 'microscopy_panel',
      previewAssetPath: 'assets/fig1.svg',
      upstreamStale: true,
      panels: [
        {
          panelId: 'A',
          label: 'Control',
          sourceKind: 'material_image',
          sourceObjectId: 'mat-1',
          stale: false,
          scaleBarMicrons: 50,
          channelLabels: ['DAPI', 'GFP'],
          rawImagePath: 'assets/raw/ctrl.tif',
        },
        {
          panelId: 'B',
          label: 'Treated',
          sourceKind: 'table',
          sourceObjectId: 'tbl-1',
          templateId: 'bar_ci',
          stale: true,
        },
      ],
      qualityAudit: {
        imagingComplianceAudit: {
          auditedAt: '2026-12-14T08:00:00.000Z',
          status: 'warning',
          minDpiOk: true,
          scaleBarPresent: true,
          noNonlinearContrast: true,
          rawUneditedAttached: false,
          notes: 'Attach raw .tif for panel B.',
        },
      },
    })
    const parsed = validateObjectDocument('figure', microscopy)
    const body = deriveFigureBody(parsed)
    expect(body).toMatchObject({
      renderMode: 'microscopy_panel',
      paletteId: 'okabe-ito',
      panelCount: 2,
      stalePanelIds: ['B'],
      imagingComplianceStatus: 'warning',
      upstreamStale: true,
      slotLabel: 'Fig. 1',
      previewAssetPath: 'assets/fig1.svg',
    })
    expect(deriveBodyFromDoc('figure', microscopy)).toEqual(body)
  })
})

describe('Batch 2 contracts: dataset schema extensions & v1 compatibility', () => {
  it('preserves v1 datasets and accepts user_uploaded/agent_built, lineage fields, and storage.fileTreeIndex', () => {
    const v1 = makeDatasetDoc()
    expect(validateObjectDocument('dataset', v1)).toEqual(v1)

    for (const originKind of ['user_uploaded', 'agent_built'] as const) {
      const extended = makeDatasetDoc({
        datasheet: {
          ...v1.datasheet,
          originKind,
          builtByScriptPath: 'scripts/build_dataset.py',
          sourceDatasetId: 'ds-parent',
        },
        storage: {
          mode: 'bundled_assets',
          bundledPaths: ['draft/data.csv'],
          manifestSha256: SHA_A,
          fileTreeIndex: {
            totalFiles: 2,
            totalFolders: 1,
            totalSizeBytes: 2048,
            primaryFormats: ['csv', 'py'],
            entries: [
              { path: 'draft', kind: 'folder', integrity: 'ok' },
              { path: 'draft/data.csv', kind: 'file', sizeBytes: 1024, role: 'raw', integrity: 'ok' },
              { path: 'scripts/clean.py', kind: 'file', sizeBytes: 1024, role: 'script', integrity: 'mismatch' },
            ],
            truncatedCount: 0,
          },
        },
      })
      const parsed = validateObjectDocument('dataset', extended)
      expect(parsed.datasheet.originKind).toBe(originKind)
      expect(parsed.datasheet.builtByScriptPath).toBe('scripts/build_dataset.py')
      expect(parsed.datasheet.sourceDatasetId).toBe('ds-parent')
      expect(parsed.storage.fileTreeIndex?.totalFiles).toBe(2)
      expect(parsed.storage.fileTreeIndex?.entries[2]?.integrity).toBe('mismatch')
    }
  })

  it('rejects invalid fileTreeIndex integrity or role values', () => {
    const badTree = makeDatasetDoc({
      storage: {
        mode: 'bundled_assets',
        manifestSha256: SHA_A,
        fileTreeIndex: {
          totalFiles: 1,
          totalFolders: 0,
          totalSizeBytes: 10,
          primaryFormats: ['csv'],
          entries: [
            { path: 'draft/a.csv', kind: 'file', integrity: 'corrupted' as 'ok' },
          ],
        },
      },
    })
    expect(() => validateObjectDocument('dataset', badTree)).toThrow(ObjectDocumentError)
  })
})

describe('Batch 2 contracts: manuscript schema extensions & BridgePreferences', () => {
  it('supports linkedTableObjectId?, managedAssetsManifest?, and compileState? while preserving v1 manuscripts', () => {
    const v1 = makeManuscriptDoc()
    expect(validateObjectDocument('manuscript', v1)).toEqual(v1)

    const v2 = makeManuscriptDoc({
      figureTableStoryboard: [
        ...v1.figureTableStoryboard,
        {
          slotId: 'slot-tab-1',
          kind: 'table',
          targetSection: 'sec:eval',
          rhetoricalMessage: 'Main quantitative table',
          boundClaimIds: ['c1'],
          linkedTableObjectId: 'tbl-1',
          status: 'ready',
        },
      ],
      managedAssetsManifest: [
        {
          kind: 'figure',
          objectId: 'fig-1',
          targetRelPath: 'draft/figures/fig-1.pdf',
          sourceVersion: 2,
          sourceSha256: SHA_A,
          stale: false,
          syncedAt: '2026-12-14T08:00:00.000Z',
        },
        {
          kind: 'table',
          objectId: 'tbl-1',
          targetRelPath: 'draft/tables/tbl-1.tex',
          syncedAt: '2026-12-14T08:01:00.000Z',
        },
      ],
      compileState: {
        status: 'unconfigured',
        engine: 'tectonic',
        mainPdfRelPath: 'assets/main.pdf',
        blindPdfRelPath: 'assets/main_blind.pdf',
        synctexRelPath: 'assets/build/main.synctex.gz',
        compiledAt: '2026-12-14T08:02:00.000Z',
        diagnostics: ['latex executable not found'],
      },
    })

    const parsed = validateObjectDocument('manuscript', v2)
    expect(parsed.figureTableStoryboard[1]?.linkedTableObjectId).toBe('tbl-1')
    expect(parsed.managedAssetsManifest).toHaveLength(2)
    expect(parsed.compileState?.status).toBe('unconfigured')
    expect(parsed.compileState?.engine).toBe('tectonic')

    for (const status of ['idle', 'ready', 'failed', 'unconfigured'] as const) {
      const doc = makeManuscriptDoc({ compileState: { status } })
      expect(validateObjectDocument('manuscript', doc).compileState?.status).toBe(status)
    }

    const badCompileState = makeManuscriptDoc({
      compileState: { status: 'unknown' as 'idle' },
    })
    expect(() => validateObjectDocument('manuscript', badCompileState)).toThrow(ObjectDocumentError)
  })

  it('accepts latexToolchain and latexCommand on BridgePreferences', () => {
    const prefs: BridgePreferences = {
      skin: 'studio',
      colorMode: 'system',
      density: 'default',
      autoAuditEvidence: true,
      defaultPageCitations: true,
      notifyLongTasks: true,
      latexToolchain: 'tectonic',
      latexCommand: 'tectonic',
    }
    expect(prefs.latexToolchain).toBe('tectonic')
    expect(prefs.latexCommand).toBe('tectonic')
  })
})
