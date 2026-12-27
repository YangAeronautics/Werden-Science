import { listenFetchSafeServer } from '../../../../scripts/test-support/fetch-safe-ports.ts'
import { createHash } from 'node:crypto'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import type {
  DatasetDocument,
  ExperimentDocument,
  FigureDocument,
  IdeaDocument,
  ManuscriptDocument,
  SurveyDocument,
  TableDocument,
} from '@werden-science/dsh-contracts'
import * as figureStudioPkg from '@werden-science/dsh-figure-studio'
import * as workspace from '@werden-science/dsh-workspace'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { projectCanvas } from '../src/canvas-projection.ts'
import { latexCheck } from '../src/diagnostics.ts'
import * as bridge from '../src/index.ts'
import { readManagedResource } from '../src/resources.ts'

const sha256 = (value: Buffer | string) => createHash('sha256').update(value).digest('hex')
const allowScriptTable = Object.assign(() => {}, { allowTableValues: true as const })
const SHA_A = 'a'.repeat(64)
const SHA_B = 'b'.repeat(64)
const SHA_C = 'c'.repeat(64)
const NA = { status: 'na', note: 'Not yet assessed' } as const

function makeManualTableDoc(overrides: Partial<TableDocument> = {}): TableDocument {
  return {
    schemaVersion: 1,
    kind: 'literature_comparison',
    sourceMode: 'manual_entry',
    slotLabel: 'Tab. 1',
    headlineFinding: 'Manual comparison baseline summary.',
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
      { key: 'method', label: 'Method', role: 'group' },
      { key: 'acc', label: 'Accuracy', unit: '%', role: 'metric' },
    ],
    rows: [
      { id: 'r1', label: 'Paper A', values: { method: 'Paper A', acc: '77.50' } },
      { id: 'r2', label: 'Paper B', values: { method: 'Paper B', acc: '80.10' } },
    ],
    ...overrides,
  }
}

function makeScriptTableDoc(overrides: Partial<TableDocument> = {}): TableDocument {
  return {
    schemaVersion: 1,
    kind: 'summary_table',
    sourceMode: 'script_generated',
    slotLabel: 'Tab. 2',
    headlineFinding: 'Ours improves accuracy by 3.2 points.',
    captionDraft: {
      title: 'Ablation results',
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
      scriptSha256: SHA_A,
      l1InputHash: SHA_B,
      contentSha256: SHA_C,
    },
    columns: [
      { key: 'acc', label: 'Accuracy', unit: '%', role: 'metric' },
      { key: 'delta', label: 'Delta', role: 'delta' },
    ],
    rows: [
      { id: 'row-base', label: 'Baseline', values: { acc: '81.20', delta: '0.00' } },
      { id: 'row-ours', label: 'Ours', values: { acc: '84.40', delta: '+3.20' } },
    ],
    ...overrides,
  }
}

function makeFigureDoc(overrides: Partial<FigureDocument> = {}): FigureDocument {
  return {
    schemaVersion: 1,
    renderMode: 'quantitative_py',
    dataBindingMode: 'live_bound',
    declaredSizeMm: { width: 85, height: 60 },
    slotLabel: 'Fig. 1',
    previewAssetPath: 'draft/figure.svg',
    brief: {
      singleClaim: 'Ours outperforms baseline.',
      rhetoricalRole: 'teaser-result',
      lane: 'fast_direct',
      linkedClaimIds: [],
      referenceMaterialIds: [],
    },
    dataBindings: [
      {
        bindingId: 'b1',
        sourceKind: 'dataset',
        sourceObjectId: 'ds-1',
        boundInputHash: SHA_A,
      },
    ],
    styling: {
      journalPresetId: 'nature.single',
      paletteId: 'okabe_ito',
      templateIds: ['line.ci_band'],
      dualEncodingVerified: true,
    },
    qualityAudit: {},
    captionDraft: {
      firstSentenceFinding: 'Ours outperforms baseline.',
      detailsAndStats: 'n = 3 seeds.',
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
    figureTableStoryboard: [],
    libraryExemplars: [],
    evidenceMap: [],
    reverseOutline: [],
    meaningRiskDiffs: [],
    rebuttalRounds: [],
    ...overrides,
  }
}

function makeDatasetDoc(manifestSha256: string, bundledPaths: string[]): DatasetDocument {
  return {
    schemaVersion: 1,
    datasheet: {
      originKind: 'agent_built',
      description: 'Stat-only tree test dataset',
      collectionProtocolSummary: 'Deterministic fixture',
      builtByScriptPath: 'draft/scripts/prep.py',
      releasePolicy: 'private_restricted',
      containsHumanOrPrivateData: false,
    },
    storage: {
      mode: 'bundled_assets',
      bundledPaths,
      manifestSha256,
    },
    cohortCounts: [],
    columns: [],
    exclusionLog: [],
    qualityAudit: { duplicateCount: 0, warnings: [] },
  }
}

function makeSurveyDoc(mode: 'whale' | 'fishing' = 'whale'): SurveyDocument {
  return {
    schemaVersion: 1,
    brief: {
      mode,
      domain: 'ML systems',
      researchQuestions: [{ id: 'q1', question: 'How to verify tables?' }],
    },
    cognition: {
      taxonomy: {
        axes: [],
        branches: [],
        milestones: [],
        emptyCells: [],
        straddlers: [],
      },
      comparison: { fields: [], rows: [] },
      insights: { contradictions: [], consensus: [], opportunities: [] },
    },
    papers: [],
  }
}

function makeIdeaDoc(mode: 'explore' | 'refine' = 'explore'): IdeaDocument {
  return {
    schemaVersion: 1,
    context: {
      goal: 'Explore verification mechanisms',
      mode,
      stage: 'diverging',
    },
    candidates: [
      {
        id: 'c1',
        title: 'Candidate 1',
        lens: 'problem_vs_solution',
        originMode: 'problem_first',
        ifThenDraft: 'If A then B.',
        summary: 'Summary 1',
        status: 'raw',
      },
      {
        id: 'c2',
        title: 'Candidate 2',
        lens: 'abstraction_ladder',
        originMode: 'solution_first',
        ifThenDraft: 'If C then D.',
        summary: 'Summary 2',
        status: 'raw',
      },
    ],
    scorecards: [],
    iterations: [],
    selected: [],
  }
}

function makeExperimentDoc(tableObjectId: string): ExperimentDocument {
  return {
    schemaVersion: 1,
    protocol: {
      kind: 'ablation',
      objective: 'Ablate components',
      variables: { independent: ['x'], dependent: ['y'], controlled: ['seed'] },
      baselines: [{ name: 'Base', tuningStatus: 'fairly_tuned_verified' }],
      successAndKillCriteria: { primaryMetric: 'acc', expectedDirection: 'higher', killThreshold: '< 1%' },
      lock: { locked: false, postLockAmendments: [] },
    },
    repoRefs: [],
    runs: [],
    resultTables: [
      {
        tableId: 'RES-1',
        tableObjectId,
        title: 'Ablation Table',
        kind: 'summary_table',
        filePath: 'assets/res.csv',
        format: 'csv',
        rowCount: 2,
        columns: [{ name: 'acc', role: 'y_metric' }],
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

async function createBridgeFixture(
  options: { bridgeModule?: typeof bridge; withModelCatalog?: boolean } = {},
) {
  const root = mkdtempSync(join(tmpdir(), 'werden-batch2-bridge-'))
  const ctx = new Context()
  await ctx.plugin(workspace, { dataRoot: root }).await()
  let handler: ((req: IncomingMessage, res: ServerResponse) => Promise<void>) | undefined
  const server = createServer((req, res) => (handler ? void handler(req, res) : res.writeHead(404).end()))
  await listenFetchSafeServer(server)
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/werden/api/`

  ctx.provide('webServer', {
    register: (route: { path: string; handler: typeof handler }) => {
      handler = route.handler
      return () => {
        handler = undefined
      }
    },
  } as never)
  ctx.provide('connection', {
    fetch: { register: () => () => {} },
    admit: (req: IncomingMessage) =>
      req.headers.cookie === 'owner'
        ? { peer: { principal: { kind: 'owner' }, signal: new AbortController().signal } }
        : { rejection: 401 },
  } as never)
  ctx.provide('sessionController', {
    state: async () => ({ running: false }),
    events: async () => ({ records: [], hasMore: false }),
    ...(options.withModelCatalog
      ? {
          modelCatalog: async () => ({
            default: { provider: 'deepseek-official', model: 'deepseek-chat' },
            routableProviders: ['deepseek-official'],
            groups: [{ id: 'deepseek-official', name: 'DeepSeek', models: [{ id: 'deepseek-chat', name: 'DeepSeek Chat' }] }],
            failures: [],
          }),
        }
      : {}),
  } as never)
  ctx.provide('werdenAgents', {
    listDomains: () => [],
  } as never)

  const pluginModule = options.bridgeModule ?? bridge
  const fiber = ctx.plugin(pluginModule)
  await fiber.await()

  const http = (method: string, path: string, data?: unknown, owner = true) =>
    fetch(base + path, {
      method,
      headers: {
        cookie: owner ? 'owner' : '',
        ...(data !== undefined ? { 'content-type': 'application/json' } : {}),
      },
      ...(data !== undefined ? { body: JSON.stringify(data) } : {}),
    })

  const ok = async <T = Record<string, unknown>>(method: string, path: string, data?: unknown): Promise<T> => {
    const res = await http(method, path, data)
    const payload = (await res.json()) as T
    expect(res.status, JSON.stringify(payload)).toBe(200)
    return payload
  }

  return {
    root,
    ctx,
    ws: ctx.werdenWorkspace,
    store: ctx.werdenObjects,
    fiber,
    isHandlerMounted: () => handler !== undefined,
    http,
    ok,
    close: async () => {
      await ctx.fiber.dispose()
      server.closeAllConnections()
      await new Promise<void>(resolve => server.close(() => resolve()))
      rmSync(root, { recursive: true, force: true })
    },
  }
}

describe('Batch 2 bridge black-box acceptance', () => {
  const cleanups: Array<() => Promise<void> | void> = []

  afterEach(async () => {
    vi.restoreAllMocks()
    vi.resetModules()
    while (cleanups.length > 0) {
      const fn = cleanups.pop()
      if (fn) await fn()
    }
  })

  it('enforces table protection, provenance integrity, placement role, and revision conflicts on POST /objects/:id/table', async () => {
    const f = await createBridgeFixture()
    cleanups.push(() => f.close())

    f.ws.upsertTopic({ id: 'alpha', slug: 'alpha', title: 'Alpha', phase: 'experimenting', updatedAt: 0 })
    f.ws.upsertTopic({ id: 'beta', slug: 'beta', title: 'Beta', phase: 'writing', updatedAt: 0 })

    // 1. manual_entry table: update succeeds with topicId + expectedRevision + primary placement
    const manual = await f.store.create('table', 'alpha', null, { title: 'Manual Table' })
    await f.store.writeStructuredDoc(manual.id, 'table', makeManualTableDoc(), 0)

    expect((await f.http('GET', `objects/${manual.id}/table?topicId=alpha`)).status).toBe(405)

    const updatedManual = await f.ok<{
      objectId: string
      kind: string
      draftRevision: number
      document: TableDocument
      body: { headlineFinding: string; rowCount: number }
    }>('POST', `objects/${manual.id}/table`, {
      topicId: 'alpha',
      expectedRevision: 1,
      headlineFinding: 'Updated manual finding.',
      presentation: { decimals: 3, highlightBest: true, bestRowId: 'r2' },
      rows: [
        { id: 'r1', label: 'Paper A', values: { method: 'Paper A', acc: '78.25' } },
        { id: 'r2', label: 'Paper B', values: { method: 'Paper B', acc: '82.40' } },
      ],
    })
    expect(updatedManual.objectId).toBe(manual.id)
    expect(updatedManual.kind).toBe('table')
    expect(updatedManual.draftRevision).toBe(2)
    expect(updatedManual.body.headlineFinding).toBe('Updated manual finding.')
    expect(updatedManual.document.presentation.decimals).toBe(3)
    expect(updatedManual.document.rows[1]?.values.acc).toBe('82.40')

    // 2. manual_entry provenance forgery (scriptSha256 / l1InputHash) -> 403 TABLE_PROVENANCE_FORBIDDEN
    const forgeScriptSha = await f.http('POST', `objects/${manual.id}/table`, {
      topicId: 'alpha',
      expectedRevision: 2,
      provenance: { scriptSha256: SHA_A },
    })
    expect(forgeScriptSha.status).toBe(403)
    expect(await forgeScriptSha.json()).toMatchObject({ code: 'TABLE_PROVENANCE_FORBIDDEN' })

    const forgeL1Hash = await f.http('POST', `objects/${manual.id}/table`, {
      topicId: 'alpha',
      expectedRevision: 2,
      provenance: { l1InputHash: SHA_B },
    })
    expect(forgeL1Hash.status).toBe(403)
    expect(await forgeL1Hash.json()).toMatchObject({ code: 'TABLE_PROVENANCE_FORBIDDEN' })

    // 3. shared placement -> 403 OBJECT_READ_ONLY
    f.ws.shareObject('beta', manual.id, { x: 10, y: 20 })
    const sharedWrite = await f.http('POST', `objects/${manual.id}/table`, {
      topicId: 'beta',
      expectedRevision: 2,
      headlineFinding: 'Shared write forbidden.',
    })
    expect(sharedWrite.status).toBe(403)
    expect(await sharedWrite.json()).toMatchObject({ code: 'OBJECT_READ_ONLY' })

    // 4. stale expectedRevision -> 409 VERSION_CONFLICT
    const staleWrite = await f.http('POST', `objects/${manual.id}/table`, {
      topicId: 'alpha',
      expectedRevision: 1,
      headlineFinding: 'Stale write.',
    })
    expect(staleWrite.status).toBe(409)
    expect(await staleWrite.json()).toMatchObject({ code: 'VERSION_CONFLICT' })

    // 5. Reject creating a brand-new script_generated table or switching manual_entry -> script_generated via HTTP
    const freshTable = await f.store.create('table', 'alpha', null, { title: 'Fresh Table' })
    const createScriptRes = await f.http('POST', `objects/${freshTable.id}/table`, {
      topicId: 'alpha',
      expectedRevision: 0,
      document: makeScriptTableDoc(),
    })
    expect(createScriptRes.status).toBe(403)
    expect(await createScriptRes.json()).toMatchObject({ code: 'TABLE_VALUES_READONLY' })

    const switchModePatchRes = await f.http('POST', `objects/${manual.id}/table`, {
      topicId: 'alpha',
      expectedRevision: 2,
      sourceMode: 'script_generated',
    })
    expect(switchModePatchRes.status).toBe(403)
    expect(await switchModePatchRes.json()).toMatchObject({ code: 'TABLE_VALUES_READONLY' })

    const switchModeDocRes = await f.http('POST', `objects/${manual.id}/table`, {
      topicId: 'alpha',
      expectedRevision: 2,
      document: makeScriptTableDoc(),
    })
    expect(switchModeDocRes.status).toBe(403)
    expect(await switchModeDocRes.json()).toMatchObject({ code: 'TABLE_VALUES_READONLY' })

    // 6. script_generated table: numeric/row/column/sourceMode/provenance blocked with 403 TABLE_VALUES_READONLY
    const scripted = await f.store.create('table', 'alpha', null, { title: 'Script Table' })
    const scriptDoc = makeScriptTableDoc()
    await f.store.writeStructuredDoc(scripted.id, 'table', scriptDoc, 0, undefined, allowScriptTable)

    const forbiddenMutations: Array<Record<string, unknown>> = [
      { rows: [{ id: 'row-base', label: 'Baseline', values: { acc: '99.99', delta: '0.00' } }] },
      {
        columns: [
          { key: 'acc', label: 'Modified Accuracy', unit: '%', role: 'metric' },
          { key: 'delta', label: 'Delta', role: 'delta' },
        ],
      },
      { sourceMode: 'manual_entry' },
      { provenance: { sourceRunIds: ['run-forged'] } },
    ]
    for (const patch of forbiddenMutations) {
      const res = await f.http('POST', `objects/${scripted.id}/table`, {
        topicId: 'alpha',
        expectedRevision: 1,
        ...patch,
      })
      expect(res.status).toBe(403)
      expect(await res.json()).toMatchObject({ code: 'TABLE_VALUES_READONLY' })
    }

    // 7. script_generated table: presentation / captionDraft / headlineFinding update succeeds
    const updatedScript = await f.ok<{
      draftRevision: number
      document: TableDocument
    }>('POST', `objects/${scripted.id}/table`, {
      topicId: 'alpha',
      expectedRevision: 1,
      headlineFinding: 'Refined headline finding for camera ready.',
      captionDraft: { footnotes: 'Updated footnotes (p < 0.01).' },
      presentation: { decimals: 3 },
    })
    expect(updatedScript.draftRevision).toBe(2)
    expect(updatedScript.document.headlineFinding).toBe('Refined headline finding for camera ready.')
    expect(updatedScript.document.captionDraft.footnotes).toBe('Updated footnotes (p < 0.01).')
    expect(updatedScript.document.presentation.decimals).toBe(3)
    expect(updatedScript.document.rows).toEqual(scriptDoc.rows)
  })

  it('routes manuscript sync-assets & compile cleanly, enforces placement/revision, and degrades honestly when LaTeX is unconfigured', async () => {
    const f = await createBridgeFixture()
    cleanups.push(() => f.close())

    f.ws.upsertTopic({ id: 'alpha', slug: 'alpha', title: 'Alpha', phase: 'writing', updatedAt: 0 })
    f.ws.upsertTopic({ id: 'beta', slug: 'beta', title: 'Beta', phase: 'writing', updatedAt: 0 })

    // Create linked figure & table
    const fig = await f.store.create('figure', 'alpha', null, { title: 'Main Figure' })
    await f.store.writeDraft(fig.id, 'figure.svg', '<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"></svg>', 0)
    await f.store.writeStructuredDoc(fig.id, 'figure', makeFigureDoc(), 1)

    const tab = await f.store.create('table', 'alpha', null, { title: 'Main Table' })
    await f.store.writeStructuredDoc(tab.id, 'table', makeScriptTableDoc(), 0, undefined, allowScriptTable)

    const bridgeSrcEntry = new URL('../src/index.ts', import.meta.url)
    const bridgeBuiltEntry = new URL('../lib/index.js', import.meta.url)
    expect(existsSync(new URL('../../../manuscript/core/src/index.ts', bridgeSrcEntry))).toBe(true)
    expect(new URL('../../../manuscript/core/lib/index.js', bridgeBuiltEntry).pathname).toMatch(/\/packages\/manuscript\/core\/lib\/index\.js$/)
    expect(new URL('../dsh-manuscript/lib/index.js', bridgeBuiltEntry).pathname).toMatch(/\/packages\/core\/bridge\/dsh-manuscript\/lib\/index\.js$/)
    expect(new URL('../../dsh-manuscript/lib/index.js', bridgeBuiltEntry).pathname).toMatch(/\/packages\/core\/dsh-manuscript\/lib\/index\.js$/)

    const ms = await f.store.create('manuscript', 'alpha', null, { title: 'Main Manuscript' })
    await f.store.writeDraft(
      ms.id,
      'main.tex',
      '\\documentclass{article}\n\\begin{document}\nHello world.\n\\end{document}\n',
      0,
    )
    await f.store.writeStructuredDoc(
      ms.id,
      'manuscript',
      makeManuscriptDoc({
        figureTableStoryboard: [
          {
            slotId: 'fig-main',
            kind: 'figure',
            targetSection: 'sec:intro',
            rhetoricalMessage: 'Main figure',
            boundClaimIds: ['c1'],
            linkedFigureObjectId: fig.id,
            status: 'ready',
          },
          {
            slotId: 'tab-main',
            kind: 'table',
            targetSection: 'sec:results',
            rhetoricalMessage: 'Main table',
            boundClaimIds: ['c1'],
            linkedTableObjectId: tab.id,
            status: 'ready',
          },
        ],
      }),
      1,
    )

    f.ws.shareObject('beta', ms.id, { x: 40, y: 40 })

    // Shared placement -> 403 OBJECT_READ_ONLY (NOT 404 from management.ts!)
    for (const [action, body] of [
      ['sync-assets', { topicId: 'beta', expectedRevision: 2 }],
      ['compile', { topicId: 'beta', expectedRevision: 2, mode: 'camera_ready' }],
    ] as const) {
      const res = await f.http('POST', `objects/${ms.id}/manuscript/${action}`, body)
      expect(res.status).toBe(403)
      expect(await res.json()).toMatchObject({ code: 'OBJECT_READ_ONLY' })
    }

    // Stale revision -> 409 VERSION_CONFLICT
    const staleSync = await f.http('POST', `objects/${ms.id}/manuscript/sync-assets`, {
      topicId: 'alpha',
      expectedRevision: 1,
    })
    expect(staleSync.status).toBe(409)
    expect(await staleSync.json()).toMatchObject({ code: 'VERSION_CONFLICT' })

    // Valid sync-assets on primary placement
    const synced = await f.ok<{
      objectId: string
      draftRevision: number
      syncedCount: number
      writtenPaths: string[]
      manifest: Array<{ kind: string; objectId: string; targetRelPath: string }>
    }>('POST', `objects/${ms.id}/manuscript/sync-assets`, {
      topicId: 'alpha',
      expectedRevision: 2,
    })
    expect(synced.objectId).toBe(ms.id)
    expect(synced.syncedCount).toBe(2)
    expect(synced.draftRevision).toBeGreaterThan(2)
    expect(synced.writtenPaths).toEqual(
      expect.arrayContaining([
        expect.stringMatching(/^draft\/figures\/.*\.svg$/),
        expect.stringMatching(/^draft\/tables\/.*\.tex$/),
      ]),
    )
    expect(synced.manifest).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ kind: 'figure', objectId: fig.id, warning: expect.stringContaining('pdflatex') }),
        expect.objectContaining({ kind: 'table', objectId: tab.id }),
      ]),
    )

    // Stale revision on compile -> 409 VERSION_CONFLICT
    const staleCompile = await f.http('POST', `objects/${ms.id}/manuscript/compile`, {
      topicId: 'alpha',
      expectedRevision: 2,
      mode: 'blind',
    })
    expect(staleCompile.status).toBe(409)
    expect(await staleCompile.json()).toMatchObject({ code: 'VERSION_CONFLICT' })

    // Unconfigured LaTeX toolchain -> HTTP 200 { ok: false, degraded: true, code: 'LATEX_ENV_UNCONFIGURED', reason }
    f.ws.preferences?.putPreferences({ latexToolchain: 'none', latexCommand: '' })
    const unsupported = await f.http('POST', `objects/${ms.id}/manuscript/compile`, {
      topicId: 'alpha', expectedRevision: synced.draftRevision, mode: 'blind',
    })
    expect(unsupported.status).toBe(422)
    expect(await unsupported.json()).toMatchObject({ code: 'BLIND_MODE_UNSUPPORTED', message: expect.stringContaining('camera_ready') })
    const compiled = await f.ok<{
      ok: boolean
      degraded: boolean
      code: string
      reason: string
      compileState?: { status: string }
    }>('POST', `objects/${ms.id}/manuscript/compile`, {
      topicId: 'alpha',
      expectedRevision: synced.draftRevision,
      mode: 'camera_ready',
    })
    expect(compiled.ok).toBe(false)
    expect(compiled.degraded).toBe(true)
    expect(compiled.code).toBe('LATEX_ENV_UNCONFIGURED')
    expect(compiled.reason).toBeTruthy()
    expect(existsSync(join(f.root, 'objects', ms.id, 'assets', 'main.pdf'))).toBe(false)
    expect(existsSync(join(f.root, 'objects', ms.id, 'assets', 'main_blind.pdf'))).toBe(false)
  })

  it('saves only existing primary manuscript TeX in a single checked revision and invalidates its review', async () => {
    const fixture = await createBridgeFixture()
    cleanups.push(() => fixture.close())
    for (const id of ['alpha', 'beta']) fixture.ws.upsertTopic({ id, slug: id, title: id, phase: 'writing', updatedAt: 0 })
    const { id } = await fixture.store.create('manuscript', 'alpha', null, { title: 'Paper' })
    const doc = makeManuscriptDoc({ preSubmissionAudit: { auditedAt: 'now', auditorAgentId: 'werden-audit-referee',
      venueFitVerdict: 'strong_fit', venueFitNote: '', findings: [], paperCheck7: { numbers: 'pass', terminology: 'pass',
        codeVsPaper: 'pass', formulasVsCode: 'pass', citations: 'pass', evalIntegrityInherited: 'pass', submissionAndAnonymity: 'pass' } } })
    await fixture.store.writeStructuredDoc(id, 'manuscript', doc, 0)
    await fixture.store.writeDraft(id, 'main.tex', 'Original', 1)
    await fixture.store.writeBatch(id, [
      { folder: 'draft', name: 'sec/1_intro.tex', content: 'Intro' },
      { folder: 'draft', name: 'main.bib', content: '% Old' },
      { folder: 'draft', name: 'tables/a.tex', content: 'Generated' },
      { folder: 'draft', name: 'figures/a.bib', content: '% Generated' },
    ], 2)
    const scope = { kind: 'manuscript', topicId: 'alpha' } as const
    expect((await fixture.store.readDetail(id, scope)).summary).toMatchObject({ auditSummary: { readyToSubmit: true } })
    const upstream = await fixture.store.create('figure', 'alpha', null, { title: 'Pending figure' })
    fixture.ws.upsertObjectEdge({ id: 'pending', fromObjectId: upstream.id, toObjectId: id, relation: 'evidences' })
    await fixture.store.writeDraft(upstream.id, 'changed.svg', '<svg/>', upstream.draftRevision)
    expect(await fixture.store.readDetail(id, scope)).toMatchObject({
      staleReasons: [expect.objectContaining({ upstreamObjectId: upstream.id })], summary: { auditSummary: { readyToSubmit: false } },
    })
    fixture.ws.shareObject('beta', id, { x: 0, y: 0 })
    const save = (edits: Record<string, string>, topicId = 'alpha') => fixture.http('POST', `objects/${id}/manuscript/save-tex`, { topicId, expectedRevision: 3, edits })
    expect((await save({ 'main.tex': 'Shared' }, 'beta')).status).toBe(403)
    expect((await save({ 'main.tex': 'Not written', '../escape.tex': 'x' })).status).toBe(400)
    for (const name of ['tables/a.tex', 'figures/a.bib']) expect((await save({ [name]: 'x' })).status).toBe(403)
    for (const name of ['../main.bib', 'missing.bib', 'manuscript.json']) expect((await save({ [name]: 'x' })).status).toBe(400)
    expect(await fixture.store.read(id, 'main.tex')).toBe('Original')
    expect(await (await save({ 'main.tex': 'New title', 'sec/1_intro.tex': 'New intro', 'main.bib': '% New' })).json()).toMatchObject({ draftRevision: 4 })
    expect((await save({ 'main.tex': 'Stale' })).status).toBe(409)
    expect((await save({ 'main.bib': 'Stale' })).status).toBe(409)
    expect(await fixture.store.read(id, 'main.bib')).toBe('% New')
    expect(await fixture.store.read(id, 'main.tex')).toBe('New title')
    expect(await fixture.store.read(id, 'sec/1_intro.tex')).toBe('New intro')
    expect(JSON.parse(await fixture.store.read(id, 'manuscript.json'))).toMatchObject({ auditOutdated: true, compileState: { status: 'idle' } })
  })

  it('returns 503 MANUSCRIPT_UNAVAILABLE when manuscript plugin is unavailable', async () => {
    vi.resetModules()
    vi.doMock('node:fs', async () => {
      const actual = await vi.importActual<typeof import('node:fs')>('node:fs')
      return {
        ...actual,
        existsSync: (pathArg: Parameters<typeof actual.existsSync>[0]) =>
          String(pathArg).includes('manuscript') ? false : actual.existsSync(pathArg),
      }
    })
    vi.doMock('@werden-science/dsh-manuscript', () => ({
      syncManagedAssets: undefined,
      compileManuscriptPdf: undefined,
    }))
    const isolatedBridge = await import('../src/index.ts')
    const f = await createBridgeFixture({ bridgeModule: isolatedBridge })
    cleanups.push(async () => {
      vi.doUnmock('node:fs')
      vi.doUnmock('@werden-science/dsh-manuscript')
      await f.close()
    })

    f.ws.upsertTopic({ id: 'alpha', slug: 'alpha', title: 'Alpha', phase: 'writing', updatedAt: 0 })
    const ms = await f.store.create('manuscript', 'alpha', null, { title: 'MS' })

    for (const action of ['sync-assets', 'compile'] as const) {
      const res = await f.http('POST', `objects/${ms.id}/manuscript/${action}`, {
        topicId: 'alpha',
        expectedRevision: 0,
      })
      const payload = await res.json()
      expect(res.status, JSON.stringify(payload)).toBe(503)
      expect(payload).toMatchObject({ code: 'MANUSCRIPT_UNAVAILABLE' })
    }
  })

  it('returns bounded stat-only fileTreeIndex on GET/POST /objects/:id/dataset/tree without raw file contents', async () => {
    const f = await createBridgeFixture()
    cleanups.push(() => f.close())

    f.ws.upsertTopic({ id: 'alpha', slug: 'alpha', title: 'Alpha', phase: 'experimenting', updatedAt: 0 })
    const ds = await f.store.create('dataset', 'alpha', null, { title: 'Dataset A' })

    const rawCsv = 'id,value\n1,SECRET_RAW_DATA_CELL\n'
    const scriptContent = 'print("SECRET_SCRIPT_BODY")\n'
    const objectsRoot = f.ws.pathFor('objectsRoot')
    const objDir = join(objectsRoot, ds.id)
    mkdirSync(join(objDir, 'draft', 'scripts'), { recursive: true })
    mkdirSync(join(objDir, 'assets'), { recursive: true })
    writeFileSync(join(objDir, 'draft', 'scripts', 'prep.py'), scriptContent, 'utf8')
    writeFileSync(join(objDir, 'assets', 'raw_01.csv'), rawCsv, 'utf8')
    writeFileSync(join(objDir, 'assets', 'raw_02.csv'), rawCsv, 'utf8')
    writeFileSync(join(objDir, 'assets', 'raw_03.csv'), rawCsv, 'utf8')

    const manifest = sha256(
      JSON.stringify([
        { path: 'assets/raw_01.csv', sha256: sha256(rawCsv) },
        { path: 'assets/raw_02.csv', sha256: sha256(rawCsv) },
        { path: 'assets/raw_03.csv', sha256: sha256(rawCsv) },
      ]),
    )
    await f.store.writeStructuredDoc(
      ds.id,
      'dataset',
      makeDatasetDoc(manifest, ['assets/raw_01.csv', 'assets/raw_02.csv', 'assets/raw_03.csv']),
      0,
    )

    const getRes = await f.ok<{
      objectId: string
      kind: string
      storageMode: string
      degraded: boolean
      fileTreeIndex: {
        totalFiles: number
        totalFolders: number
        totalSizeBytes: number
        primaryFormats: string[]
        entries: Array<{ path: string; kind: string; sizeBytes?: number; role?: string; integrity: string }>
        truncatedCount?: number
      }
    }>('GET', `objects/${ds.id}/dataset/tree?topicId=alpha`)

    expect(getRes.objectId).toBe(ds.id)
    expect(getRes.kind).toBe('dataset')
    expect(getRes.storageMode).toBe('bundled_assets')
    expect(getRes.degraded).toBe(false)
    expect(getRes.fileTreeIndex.totalFiles).toBeGreaterThanOrEqual(5)
    expect(getRes.fileTreeIndex.entries.some(e => e.path === 'assets/raw_01.csv' && e.role === 'raw')).toBe(true)
    expect(getRes.fileTreeIndex.entries.some(e => e.path === 'draft/scripts/prep.py' && e.role === 'script')).toBe(true)

    const serializedGet = JSON.stringify(getRes)
    expect(serializedGet).not.toContain('SECRET_RAW_DATA_CELL')
    expect(serializedGet).not.toContain('SECRET_SCRIPT_BODY')

    const postTruncated = await f.ok<{
      fileTreeIndex: { entries: unknown[]; truncatedCount?: number; totalFiles: number }
    }>('POST', `objects/${ds.id}/dataset/tree`, { topicId: 'alpha', maxEntries: 2 })
    expect(postTruncated.fileTreeIndex.entries).toHaveLength(2)
    expect(postTruncated.fileTreeIndex.truncatedCount).toBeGreaterThan(0)
    expect(JSON.stringify(postTruncated)).not.toContain('SECRET_RAW_DATA_CELL')
    expect(JSON.stringify(postTruncated)).not.toContain('SECRET_SCRIPT_BODY')

    const getTruncated = await f.ok<{
      fileTreeIndex: { entries: unknown[]; truncatedCount?: number }
    }>('GET', `objects/${ds.id}/dataset/tree?topicId=alpha&maxEntries=2`)
    expect(getTruncated.fileTreeIndex.entries).toHaveLength(2)
    expect(getTruncated.fileTreeIndex.truncatedCount).toBeGreaterThan(0)
  })

  it('serves GET /figure-studio/catalog with 8 roles / 58 templates / 32 palettes / 15 journal layouts when enabled, and degraded when disabled', async () => {
    const f = await createBridgeFixture()
    cleanups.push(() => f.close())

    // Disabled state
    const disabled = await f.ok<{
      available: boolean
      degraded: boolean
      counts: Record<string, number>
      rhetoricalRoles: unknown[]
      templates: unknown[]
      palettes: unknown[]
      journalLayouts: unknown[]
    }>('GET', 'figure-studio/catalog')
    expect(disabled.available).toBe(false)
    expect(disabled.degraded).toBe(true)
    expect(disabled.counts.rhetoricalRoles).toBe(0)
    expect(disabled.templates).toEqual([])

    // Enabled state wired to real plotting catalog helper
    f.ctx.provide('werdenFigureStudio' as never, {
      status: async () => ({ state: 'stopped', installed: true, version: '1.0.0', degraded: false, reason: '' }),
      start: async () => ({ state: 'running', degraded: false, reason: '' }),
      stop: async () => {},
      catalog: (q?: string, category?: string) => figureStudioPkg.getFigurePlottingCatalog(q, category),
      scaffoldTemplate: async () => ({}),
    } as never)

    const enabled = await f.ok<{
      available: boolean
      degraded: boolean
      counts: { rhetoricalRoles: number; templates: number; palettes: number; journalLayouts: number }
      rhetoricalRoles: unknown[]
      templates: unknown[]
      palettes: unknown[]
      journalLayouts: unknown[]
    }>('GET', 'figure-studio/catalog')
    expect(enabled.available).toBe(true)
    expect(enabled.degraded).toBe(false)
    expect(enabled.counts.rhetoricalRoles).toBe(8)
    expect(enabled.counts.templates).toBe(61)
    expect(enabled.counts.palettes).toBe(32)
    expect(enabled.counts.journalLayouts).toBe(15)
    expect(enabled.rhetoricalRoles).toHaveLength(8)
    expect(enabled.templates).toHaveLength(61)
    expect(enabled.palettes).toHaveLength(32)
    expect(enabled.journalLayouts).toHaveLength(15)
  })

  const setupProjectionTopic = async () => {
    const f = await createBridgeFixture()
    cleanups.push(() => f.close())
    f.ws.upsertTopic({ id: 'alpha', slug: 'alpha', title: 'Alpha', phase: 'writing', updatedAt: 0 })
    return f
  }

  const projectionViews = async (f: Awaited<ReturnType<typeof createBridgeFixture>>) => {
    const shells = await f.store.list('alpha')
    const bodies = new Map(shells.map(shell => [shell.id, shell.body]))
    const projected = projectCanvas(f.ws, 'alpha', bodies)
    const snapshot = await f.ok<ReturnType<typeof projectCanvas>>('GET', 'snapshot?topicId=alpha')
    return [projected, snapshot]
  }

  it('projects table nodes and experiment->table derives edges in projectCanvas', async () => {
    const f = await setupProjectionTopic()

    const table = await f.store.create('table', 'alpha', null, { title: 'Table 1' })
    await f.store.writeStructuredDoc(table.id, 'table', makeManualTableDoc({ slotLabel: 'Tab. 1' }), 0)

    const exp = await f.store.create('experiment', 'alpha', null, { title: 'Experiment' })
    await f.store.writeStructuredDoc(exp.id, 'experiment', makeExperimentDoc(table.id), 0)

    f.ws.upsertObjectEdge({
      id: 'exp-table-derives',
      fromObjectId: exp.id,
      toObjectId: table.id,
      relation: 'derives',
      createdInTopicId: 'alpha',
    })

    for (const view of await projectionViews(f)) {
      const byId = new Map(view.nodes.map(n => [n.objectId, n]))

      // Table projected as node + experiment -> table derives edge
      expect(byId.get(table.id)).toMatchObject({ kind: 'table', metaLabel: 'Tab. 1' })
      expect(view.edges).toContainEqual(
        expect.objectContaining({
          fromObjectId: exp.id,
          toObjectId: table.id,
          relation: 'derives',
          crossTopic: false,
        }),
      )
    }
  })

  it('projects hybrid 2/3-level subtypes and figure metaLabels in projectCanvas', async () => {
    const f = await setupProjectionTopic()

    const survey = await f.store.create('survey', 'alpha', null, { title: 'Survey' })
    await f.store.writeStructuredDoc(survey.id, 'survey', makeSurveyDoc('whale'), 0)

    const idea = await f.store.create('idea', 'alpha', null, { title: 'Idea' })
    await f.store.writeStructuredDoc(idea.id, 'idea', makeIdeaDoc('explore'), 0)

    const table = await f.store.create('table', 'alpha', null, { title: 'Table 1' })
    await f.store.writeStructuredDoc(table.id, 'table', makeManualTableDoc({ slotLabel: 'Tab. 1' }), 0)

    const exp = await f.store.create('experiment', 'alpha', null, { title: 'Experiment' })
    await f.store.writeStructuredDoc(exp.id, 'experiment', makeExperimentDoc(table.id), 0)

    const fig = await f.store.create('figure', 'alpha', null, { title: 'Figure' })
    await f.store.writeStructuredDoc(
      fig.id,
      'figure',
      makeFigureDoc({ renderMode: 'microscopy_panel', slotLabel: 'Fig. 2' }),
      0,
    )

    for (const view of await projectionViews(f)) {
      const byId = new Map(view.nodes.map(n => [n.objectId, n]))

      // 3-level kinds carry subtype
      expect(byId.get(survey.id)?.subtype).toBe('whale')
      expect(byId.get(idea.id)?.subtype).toBe('exploration')
      expect(byId.get(exp.id)?.subtype).toBe('ablation')
      expect(byId.get(fig.id)?.subtype).toBe('实拍图像拼版')
      expect(byId.get(fig.id)?.metaLabel).toBe('Fig. 2')
    }
  })

  it('omits subtypes for 2-level kinds and projects metaLabels in projectCanvas', async () => {
    const f = await setupProjectionTopic()

    const table = await f.store.create('table', 'alpha', null, { title: 'Table 1' })
    await f.store.writeStructuredDoc(table.id, 'table', makeManualTableDoc({ slotLabel: 'Tab. 1' }), 0)

    const ds = await f.store.create('dataset', 'alpha', null, { title: 'Dataset' })
    await f.store.writeStructuredDoc(
      ds.id,
      'dataset',
      {
        ...makeDatasetDoc(SHA_A, []),
        cohortCounts: [{ unitName: 'samples', count: 120, computedByScriptPath: 'scripts/c.py' }],
      },
      0,
    )

    const ms = await f.store.create('manuscript', 'alpha', null, { title: 'Manuscript' })
    const msDoc = makeManuscriptDoc()
    await f.store.writeStructuredDoc(
      ms.id,
      'manuscript',
      {
        ...msDoc,
        venueSelection: { ...msDoc.venueSelection, primaryVenueName: 'NeurIPS 2026' },
      },
      0,
    )

    for (const view of await projectionViews(f)) {
      const byId = new Map(view.nodes.map(n => [n.objectId, n]))

      // 2-level kinds omit subtype and carry metaLabel
      for (const id of [table.id, ds.id, ms.id]) {
        const node = byId.get(id)
        expect(node).toBeDefined()
        expect('subtype' in node!).toBe(false)
        expect(node!.subtype).toBeUndefined()
      }
      expect(byId.get(ds.id)?.metaLabel).toBe('120 samples')
      expect(byId.get(ms.id)?.metaLabel).toBe('NeurIPS 2026')
    }
  })

  it('probes LaTeX toolchain non-blockingly in diagnostics (ready / missing / failed, rejecting -shell-escape)', async () => {
    const f = await createBridgeFixture({ withModelCatalog: true })
    cleanups.push(() => f.close())

    // 1. Explicitly disabled -> missing
    f.ws.preferences?.putPreferences({ latexToolchain: 'none', latexCommand: '' })
    expect(latexCheck(f.ws)).toMatchObject({ id: 'latex', status: 'missing' })

    // 2. -shell-escape forbidden -> failed
    f.ws.preferences?.putPreferences({ latexToolchain: 'auto', latexCommand: 'xelatex -shell-escape' })
    const shellEscapeRes = latexCheck(f.ws)
    expect(shellEscapeRes).toMatchObject({ id: 'latex', status: 'failed' })
    expect(shellEscapeRes.summary + shellEscapeRes.detail).toContain('-shell-escape')

    // 3. Nonexistent explicit path -> failed
    const missingBin = join(f.root, 'missing-dir', 'xelatex.exe')
    f.ws.preferences?.putPreferences({ latexToolchain: 'xelatex', latexCommand: missingBin })
    expect(latexCheck(f.ws)).toMatchObject({ id: 'latex', status: 'failed' })

    // 4. Auto with empty PATH -> missing
    const prevPath = process.env.PATH
    const prevWinPath = process.env.Path
    cleanups.push(() => {
      if (prevPath !== undefined) process.env.PATH = prevPath
      if (prevWinPath !== undefined) process.env.Path = prevWinPath
    })
    process.env.PATH = ''
    process.env.Path = ''
    f.ws.preferences?.putPreferences({ latexToolchain: 'auto', latexCommand: '' })
    expect(latexCheck(f.ws)).toMatchObject({ id: 'latex', status: 'missing' })

    // 5. Valid executable file -> ready (without running compilation)
    const binDir = join(f.root, 'texbin')
    mkdirSync(binDir, { recursive: true })
    const exePath = join(binDir, process.platform === 'win32' ? 'xelatex.exe' : 'xelatex')
    writeFileSync(exePath, '#!/bin/sh\nexit 1\n', { mode: 0o755 })
    if (process.platform !== 'win32') chmodSync(exePath, 0o755)
    f.ws.preferences?.putPreferences({ latexToolchain: 'xelatex', latexCommand: exePath })
    expect(latexCheck(f.ws)).toMatchObject({ id: 'latex', status: 'ready' })

    // 6. Diagnostics HTTP endpoint exposes id: 'latex' check
    const diag = await f.ok<{ checks: Array<{ id: string; status: string }> }>('GET', 'diagnostics')
    expect(diag.checks.find(c => c.id === 'latex')).toMatchObject({ id: 'latex', status: 'ready' })
  })

  it('reads table managed resources and cleans up bridge routes on fiber.dispose()', async () => {
    const f = await createBridgeFixture()
    cleanups.push(() => f.close())

    f.ws.upsertTopic({ id: 'alpha', slug: 'alpha', title: 'Alpha', phase: 'experimenting', updatedAt: 0 })
    const table = await f.store.create('table', 'alpha', null, { title: 'Resource Table' })
    await f.store.writeStructuredDoc(table.id, 'table', makeManualTableDoc(), 0)
    await f.store.saveVersion(table.id, 1)

    const address = `werden:table/${table.id}`
    const directDraft = await readManagedResource(f.ws, f.store, address, undefined)
    expect(directDraft).toMatchObject({ address, version: 0 })
    expect(JSON.parse(directDraft.text ?? '')).toMatchObject({
      kind: 'literature_comparison',
      sourceMode: 'manual_entry',
    })

    const directFrozen = await readManagedResource(f.ws, f.store, address, 1)
    expect(directFrozen).toMatchObject({ address, version: 1 })

    const viaHttp = await f.ok<{ address: string; version: number; text: string }>(
      'GET',
      `resource?address=${encodeURIComponent(address)}&version=1`,
    )
    expect(viaHttp.address).toBe(address)
    expect(viaHttp.version).toBe(1)

    expect(f.isHandlerMounted()).toBe(true)
    await f.fiber.dispose()
    expect(f.isHandlerMounted()).toBe(false)
    expect((await f.http('GET', 'figure-studio/catalog')).status).toBe(404)
  })
})
