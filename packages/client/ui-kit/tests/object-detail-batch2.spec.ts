// @vitest-environment jsdom
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import {
  validateObjectDocument,
  type ObjectAskRequest,
  type ObjectDetail,
  type ObjectDetailFile,
  type ObjectDocumentMap,
} from '@werden-science/dsh-contracts'
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { EnvRuntimeSettingsSection } from '../src/client/env-settings-section.tsx'
import { editTableObject } from '../src/client/object-detail-actions.ts'
import { ObjectDetailController } from '../src/client/object-detail-controller.tsx'
import { ObjectDetailViews } from '../src/client/object-detail-views.tsx'
import { checkSnapshot, objectAddress, objectTab, type SurfaceGraphNode } from '../src/client/object-detail.ts'
import { CanvasObjectGlyph } from '../src/client/question-canvas-glyphs.tsx'
import { CANVAS_OBJECT_LABELS, canvasLine, deriveCanvasAttention } from '../src/client/question-canvas-types.ts'
import { QuestionEvolutionCanvas } from '../src/client/question-evolution-canvas.tsx'
import type { ResearchDetailTab } from '../src/client/registry/blocks/agent-ui/research-workbench/research-types.ts'
import { PortalContainerProvider } from '../src/client/registry/ui/portal-container.tsx'
import { mountResearchSurface } from '../src/client/research-surface.tsx'
import { buildDemoQuestionCanvasSnapshot } from './fixtures/question-canvas-fixture.ts'

const TOPIC_ID = 'topic-b2'
const SHA_A = 'a'.repeat(64)
const SHA_B = 'b'.repeat(64)

let host: HTMLElement
let sidebar: HTMLElement
let root: Root
let ctx: Context

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal('ResizeObserver', class {
    observe() {}
    unobserve() {}
    disconnect() {}
  })
  vi.stubGlobal('IntersectionObserver', class {
    observe() {}
    unobserve() {}
    disconnect() {}
  })
  vi.stubGlobal('EventSource', class extends EventTarget {
    close() {}
  })
  vi.stubGlobal('matchMedia', (media: string) => ({
    media,
    matches: false,
    onchange: null,
    addEventListener() {},
    removeEventListener() {},
    addListener() {},
    removeListener() {},
    dispatchEvent() { return false },
  }))
  Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', { configurable: true, value: () => undefined })
  Object.defineProperty(HTMLElement.prototype, 'scrollTo', { configurable: true, value: () => undefined })
  vi.stubGlobal('URL', class extends URL {
    static override createObjectURL = vi.fn(() => 'blob:mock-preview')
    static override revokeObjectURL = vi.fn()
  })

  sidebar = document.createElement('div')
  host = document.createElement('div')
  host.dataset.werdenUi = ''
  document.body.append(sidebar, host)
  root = createRoot(host)
  ctx = new Context()
  ctx.effect(() => () => root.unmount())
})

afterEach(async () => {
  await act(async () => {
    await ctx.fiber.dispose()
  })
  expect(host.childNodes).toHaveLength(0)
  expect(sidebar.childNodes).toHaveLength(0)
  sidebar.remove()
  host.remove()
  document.body.innerHTML = ''
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

function stubFetch(handler: (route: string, init?: RequestInit) => Response | Promise<Response> | undefined) {
  const calls: Array<{ route: string; init?: RequestInit }> = []
  vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
    const raw = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url
    const route = raw.replace(/^\/werden\/api\//, '')
    calls.push({ route, ...(init ? { init } : {}) })
    return (await handler(route, init)) ?? Response.json(route === 'sessions' ? [] : {})
  })
  return calls
}

async function flush() {
  await act(async () => {
    await Promise.resolve()
    await Promise.resolve()
    await new Promise(resolve => setTimeout(resolve, 10))
  })
}

function makeFigureDetail(overrides: Partial<ObjectDocumentMap['figure']> = {}, detailOverrides: Partial<ObjectDetail<'figure'>> = {}): ObjectDetail<'figure'> {
  const doc: ObjectDocumentMap['figure'] = {
    schemaVersion: 1,
    renderMode: 'quantitative_py',
    dataBindingMode: 'live_bound',
    declaredSizeMm: { width: 183, height: 90 },
    slotLabel: 'Fig.1',
    brief: {
      singleClaim: '展向调制钝体使峰值热流降低 18%',
      rhetoricalRole: 'prior-vs-ours',
      lane: 'slow_design',
      linkedClaimIds: ['CLM-1'],
      referenceMaterialIds: [],
    },
    dataBindings: [
      { bindingId: 'B1', sourceKind: 'table', sourceObjectId: 'tbl-1', resultTableId: 'Tab.1', boundInputHash: SHA_A },
    ],
    panels: [
      { panelId: 'a', label: '热流分布曲线', sourceKind: 'table', sourceObjectId: 'tbl-1', templateId: 'line.ci' },
      { panelId: 'b', label: '雷诺数灵敏度', sourceKind: 'dataset', sourceObjectId: 'ds-1', templateId: 'scatter.fit' },
    ],
    styling: {
      journalPresetId: 'nature.double',
      paletteId: 'okabe_ito',
      templateIds: ['line.ci'],
      dualEncodingVerified: true,
    },
    qualityAudit: {
      preflight: {
        ranAt: '2026-12-10T10:00:00Z',
        actualWidthMm: 183,
        actualHeightMm: 90,
        sizeErrorMm: 0.1,
        minFontPt: 7,
        fontType42: true,
        cvdGrade: 'pass',
        status: 'pass',
      },
      visualSelfCheck: {
        checkedAt: '2026-12-10T10:05:00Z',
        noTextOverlap: true,
        honestAxisRange: true,
        noChartjunk: true,
        notes: '坐标轴与图例无遮挡',
      },
    },
    captionDraft: {
      firstSentenceFinding: 'Fig.1 显示主方案在 Ma=6 工况下显著降低驻点热流。',
      detailsAndStats: '阴影带为 95% 置信区间（n=5）。',
    },
    ...overrides,
  }
  validateObjectDocument('figure', doc)
  return {
    objectId: 'fig-1',
    topicId: TOPIC_ID,
    kind: 'figure',
    title: '主结果对比图',
    address: 'werden:figure/fig-1',
    role: 'primary',
    sharedTopicCount: 1,
    versions: [1],
    currentVersion: 1,
    draftRevision: 2,
    source: 'draft',
    version: 0,
    document: doc,
    files: [
      { name: 'fig1_a.svg', format: 'svg', address: 'werden:file/object-preview/fig-1/draft-2/fig1_a.svg', size: 1024, text: '<svg></svg>' },
      { name: 'fig1_b.svg', format: 'svg', address: 'werden:file/object-preview/fig-1/draft-2/fig1_b.svg', size: 1024, text: '<svg></svg>' },
    ],
    anchors: [],
    degraded: false,
    capabilities: { freeze: false, rollback: false, studioFreeze: true },
    ...detailOverrides,
  }
}

function makeTableDetail(sourceMode: ObjectDocumentMap['table']['sourceMode'] = 'script_generated'): ObjectDetail<'table'> {
  const doc: ObjectDocumentMap['table'] = {
    schemaVersion: 1,
    kind: 'summary_table',
    sourceMode,
    slotLabel: 'Tab.1',
    headlineFinding: '主方案较基线降低峰值热流 18.4%',
    captionDraft: {
      title: '不同钝化构型下 Ma=6 热流与升阻比对照',
      footnotes: '均值±标准差，n=5 次独立风洞运行；* p < 0.05。',
    },
    presentation: {
      decimals: 2,
      highlightBest: true,
      baselineRowId: 'row-base',
      bestRowId: 'row-ours',
    },
    provenance: sourceMode === 'manual_entry'
      ? { sourceKind: 'manual', sourceRunIds: [] }
      : {
          sourceKind: 'experiment',
          sourceObjectId: 'exp-1',
          sourceRunIds: ['RUN-01', 'RUN-02'],
          generatedByScriptPath: 'scripts/agg_table.py',
          scriptSha256: SHA_A,
          l1InputHash: SHA_B,
        },
    columns: [
      { key: 'q_max', label: '峰值热流', unit: 'MW/m^2', role: 'metric' },
      { key: 'p_val', label: 'p 值', role: 'p_value' },
    ],
    rows: [
      { id: 'row-base', label: 'Baseline', values: { q_max: '1.234', p_val: '0.500' } },
      { id: 'row-ours', label: 'Ours', values: { q_max: '1.007', p_val: '0.012' } },
    ],
  }
  validateObjectDocument('table', doc)
  return {
    objectId: 'tbl-1',
    topicId: TOPIC_ID,
    kind: 'table',
    title: '主指标汇总表',
    address: 'werden:table/tbl-1',
    role: 'primary',
    sharedTopicCount: 1,
    versions: [],
    currentVersion: 0,
    draftRevision: 3,
    source: 'draft',
    version: 0,
    document: doc,
    files: [],
    anchors: [],
    degraded: false,
    capabilities: { freeze: true, rollback: false },
  }
}

function makeDatasetDetail(): ObjectDetail<'dataset'> {
  const doc: ObjectDocumentMap['dataset'] = {
    schemaVersion: 1,
    datasheet: {
      originKind: 'user_uploaded',
      description: '风洞热电偶与纹影实测原始数据目录。',
      collectionProtocolSummary: 'Ma=6 脉冲风洞连续采样',
      builtByScriptPath: 'scripts/pack_raw.py',
      sourceDatasetId: 'ds-0',
      releasePolicy: 'upon_acceptance',
      containsHumanOrPrivateData: false,
    },
    storage: {
      mode: 'bundled_assets',
      bundledPaths: ['raw/run01.csv', 'scripts/clean.py'],
      manifestSha256: SHA_A,
      fileTreeIndex: {
        totalFiles: 12,
        totalFolders: 2,
        totalSizeBytes: 20480,
        primaryFormats: ['csv', 'py'],
        truncatedCount: 7,
        entries: [
          { path: 'raw', kind: 'folder', integrity: 'ok' },
          { path: 'raw/run01.csv', kind: 'file', sizeBytes: 15360, role: 'raw', integrity: 'ok' },
          { path: 'scripts', kind: 'folder', integrity: 'ok' },
          { path: 'scripts/clean.py', kind: 'file', sizeBytes: 5120, role: 'script', integrity: 'ok' },
        ],
      },
    },
    cohortCounts: [{ unitName: 'run', count: 12, computedByScriptPath: 'scripts/clean.py' }],
    columns: [{ name: 'flux_secret_col', dtype: 'float64', missingRate: 0, rangeOrSummary: '0..2' }],
    exclusionLog: [{ rule: 'saturated', excludedCount: 1, reason: '传感器超量程' }],
    splitManifest: {
      strategy: 'stratified',
      splits: [
        { name: 'train', count: 8, ratio: 0.7 },
        { name: 'test', count: 4, ratio: 0.3 },
      ],
      crossSplitOverlapCount: 0,
      preparedByScriptPath: 'scripts/split.py',
    },
    qualityAudit: {
      duplicateCount: 0,
      warnings: [],
    },
  }
  validateObjectDocument('dataset', doc)
  return {
    objectId: 'ds-1',
    topicId: TOPIC_ID,
    kind: 'dataset',
    title: '风洞原始数据集',
    address: 'werden:dataset/ds-1',
    role: 'primary',
    sharedTopicCount: 1,
    versions: [1],
    currentVersion: 1,
    draftRevision: 2,
    source: 'draft',
    version: 0,
    document: doc,
    files: [
      {
        name: 'raw/run01.csv',
        format: 'csv',
        address: 'werden:file/object-preview/ds-1/draft-2/raw/run01.csv',
        size: 15360,
        text: 'SECRET_RAW_CSV_BODY_MUST_NOT_BE_DUMPED',
      },
    ],
    anchors: [],
    degraded: false,
    capabilities: { freeze: true, rollback: false },
  }
}

function makeManuscriptDetail(overrides: Partial<ObjectDocumentMap['manuscript']> = {}, extra: Partial<ObjectDetail<'manuscript'>> = {}): ObjectDetail<'manuscript'> {
  const doc: ObjectDocumentMap['manuscript'] = {
    schemaVersion: 1,
    stage: 'auditing',
    venueSelection: {
      docType: 'tech_paper',
      outputLanguage: 'en',
      sourceFormat: 'latex',
      primaryVenueName: 'AIAA Journal',
      backupVenueNames: ['JSR'],
      candidates: [
        {
          venueName: 'AIAA Journal',
          tier: 'match',
          scopeFit: 'high',
          pageLimit: '12 页',
          doubleBlind: true,
          latexTemplateId: 'aiaa-tc',
          keyRisk: '超页扣分',
          rationale: '高超声速气动热顶刊',
        },
      ],
    },
    story: {
      paperLevel: {
        tensionAndInsight: '展向非均匀钝化在不牺牲升阻比的前提下降低热流。',
        twoSentenceForOutsider: '现有均匀钝化升高阻力，本文提出展向周期钝化方案。',
      },
      skeleton: {
        background: '高超声速飞行器前缘热防护',
        limitations: ['均匀钝化阻力大'],
        keyIdeaOrGoal: '展向周期调制',
        challenges: [{ id: 'CH1', statement: '热流与阻力耦合', technicalRootCause: '强激波脱体' }],
        methodModules: [{ id: 'M1', addressesChallengeId: 'CH1', name: '调制器', motivation: '分散驻点', designSummary: '正弦曲率', technicalAdvantage: '减阻降热' }],
        contributions: [{ falsifiableStatement: '峰值热流降 18%', targetSection: 'sec-results', boundClaimIds: ['CLM-1'] }],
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
        slotId: 'Fig.1',
        kind: 'figure',
        targetSection: 'Results',
        rhetoricalMessage: '主对比热流下降 18%',
        boundClaimIds: ['CLM-1'],
        linkedFigureObjectId: 'fig-1',
        status: 'ready',
      },
      {
        slotId: 'Tab.1',
        kind: 'table',
        targetSection: 'Results',
        rhetoricalMessage: '多工况定量指标汇总',
        boundClaimIds: ['CLM-1'],
        linkedTableObjectId: 'tbl-1',
        status: 'ready',
      },
    ],
    libraryExemplars: [
      { section: 'Introduction', paperId: 'paper-1', whatToLearn: '三段式张力引入' },
    ],
    evidenceMap: [],
    reverseOutline: [],
    meaningRiskDiffs: [
      {
        diffId: 'DIFF-1',
        section: 'intro',
        before: 'Our design eliminates all aerodynamic heating.',
        after: 'Our design reduces peak stagnation heating by 18% under Ma=6.',
        reason: '避免绝对化声称',
        riskNote: '可能被审稿人质疑过强声明',
        decision: 'pending',
      },
    ],
    auditOutdated: false,
    preSubmissionAudit: {
      auditedAt: '2026-12-10',
      auditorAgentId: 'werden-writing-referee',
      venueFitVerdict: 'strong_fit',
      venueFitNote: '契合度高',
      paperCheck7: {
        numbers: 'pass',
        terminology: 'pass',
        codeVsPaper: 'pass',
        formulasVsCode: 'pass',
        citations: 'pass',
        evalIntegrityInherited: 'pass',
        submissionAndAnonymity: 'pass',
      },
      findings: [],
    },
    rebuttalRounds: [],
    ...overrides,
  }
  validateObjectDocument('manuscript', doc)
  return {
    objectId: 'ms-1',
    topicId: TOPIC_ID,
    kind: 'manuscript',
    title: '展向钝化减阻降热论文',
    address: 'werden:manuscript/ms-1',
    role: 'primary',
    sharedTopicCount: 1,
    versions: [],
    currentVersion: 0,
    draftRevision: 4,
    source: 'draft',
    version: 0,
    snapshotKey: 'snap-ms-1',
    document: doc,
    files: [
      {
        fileId: 'f-main',
        name: 'main.tex',
        format: 'tex',
        address: 'werden:file/object-preview/ms-1/draft-4/main.tex',
        size: 120,
        sha256: SHA_A,
        text: '\\section{Intro}\nInline math $x^2$.\n\\input{sections/methods}\n',
      },
    ],
    fileIndex: [
      { fileId: 'f-main', name: 'main.tex', format: 'tex', size: 120, state: 'inline', sha256: SHA_A },
      { fileId: 'f-methods', name: 'sections/methods.tex', format: 'tex', size: 80, state: 'available', sha256: SHA_B },
    ],
    anchors: [],
    degraded: false,
    capabilities: { freeze: true, rollback: false },
    ...extra,
  }
}

async function openMenuItem(triggerLabel: string, itemLabel: string) {
  const trigger = [...host.querySelectorAll<HTMLElement>('[data-slot="underline-menu-trigger"]')].find(
    el => el.textContent?.includes(triggerLabel),
  )
  expect(trigger).toBeTruthy()
  await act(async () => {
    trigger!.dispatchEvent(new MouseEvent('pointerover', { bubbles: true }))
  })
  await flush()
  const item = [...document.body.querySelectorAll<HTMLElement>('[data-slot="underline-menu-item"]')].find(
    el => el.textContent?.includes(itemLabel),
  )
  expect(item).toBeTruthy()
  return item!
}

describe('Batch 2 Detail Views & Integration', () => {
  it('Figure: defaults to Batch2FigurePanel even when figure-studio is disabled, renders Carousel, microscopy compliance, placeholder_skeleton, and toggles inline TavottoDetailPane', async () => {
    const figureDetail = makeFigureDetail({
      renderMode: 'microscopy_panel',
      panels: [
        {
          panelId: 'a',
          label: '对照组荧光显微图',
          sourceKind: 'material_image',
          sourceObjectId: 'mat-1',
          scaleBarMicrons: 50,
          channelLabels: ['DAPI', 'GFP'],
        },
        {
          panelId: 'b',
          label: '实验组共聚焦拼版',
          sourceKind: 'material_image',
          sourceObjectId: 'mat-2',
          scaleBarMicrons: 50,
          channelLabels: ['DAPI', 'RFP'],
        },
      ],
      qualityAudit: {
        imagingComplianceAudit: {
          auditedAt: '2026-12-11',
          status: 'pass',
          minDpiOk: true,
          scaleBarPresent: true,
          noNonlinearContrast: true,
          rawUneditedAttached: true,
        },
      },
    })

    let studioEnabled = false
    stubFetch(route => {
      if (route.startsWith('objects/fig-1/detail')) return Response.json(figureDetail)
      if (route.startsWith('figure-studio/status')) {
        return studioEnabled
          ? Response.json({
              available: true,
              state: 'stopped',
              installed: true,
              version: '0.1.0',
              command: 'tavotto',
              desktopApp: null,
              port: null,
              proxyPort: null,
              figuresDir: '/tmp/fig-1/draft',
              openStem: null,
              embedUrl: null,
              directUrl: null,
              pid: null,
              sessionEstablished: false,
              degraded: false,
              reason: '',
              installHints: [],
              objectId: 'fig-1',
            })
          : Response.json({ available: false, degraded: true, reason: 'figure-studio disabled', templates: [], journals: [], ecosystem: [] })
      }
      if (route.startsWith('figure-studio/catalog')) {
        return studioEnabled
          ? Response.json({
              available: true,
              degraded: false,
              reason: '',
              journals: [],
              templates: [{ id: 'line.ci', name: '置信区间折线', category: '对比', summary: '折线图', tags: [], defaultWidthMm: 89, defaultHeightMm: 60, recommendedLibraries: ['matplotlib'] }],
              palettes: [],
              ecosystem: [],
            })
          : Response.json({ available: false, degraded: true, reason: 'figure-studio disabled', templates: [], journals: [], ecosystem: [] })
      }
      if (route.startsWith('figure-studio/object/fig-1')) {
        return studioEnabled
          ? Response.json({
              available: true,
              degraded: false,
              reason: '',
              objectId: 'fig-1',
              topicId: TOPIC_ID,
              nodeId: null,
              kind: 'figure',
              status: 'active',
              draftRevision: 2,
              currentVersion: 1,
              versions: [1],
              draftFiles: ['plot.py'],
              assets: [],
              previews: [],
              primaryPreviewUrl: null,
              preflight: null,
              preflightError: null,
              scripts: [],
              draftDir: '/tmp/fig-1/draft',
              assetsDir: '/tmp/fig-1/assets',
              address: 'werden:figure/fig-1',
            })
          : Response.json({ available: false, reason: 'figure-studio disabled' })
      }
      return undefined
    })

    const tab: ResearchDetailTab = {
      id: 'object:fig-1',
      address: 'werden:figure/fig-1',
      kind: 'object-detail',
      title: '主结果对比图',
      previewTopicId: TOPIC_ID,
    }
    await act(async () => {
      root.render(createElement(ObjectDetailController, {
        tab,
        topicId: TOPIC_ID,
        onVersion: vi.fn(),
        onReady: vi.fn(),
        onOpenAnchor: vi.fn(async () => undefined),
      }))
    })
    await flush()

    // Primary view defaults to Batch2FigurePanel (not TavottoDetailPane) even when studio disabled
    expect(host.querySelector('[data-slot="batch2-figure-preview"]')).not.toBeNull()
    expect(host.querySelector('[data-slot="tavotto-detail-pane"]')).toBeNull()
    // When figureCatalog.available === false, Tavotto 精修 is disabled and studioUnavailableReason is shown
    const disabledRefineBtn = [...host.querySelectorAll('button')].find(b => b.textContent?.trim() === 'Tavotto 精修')!
    expect(disabledRefineBtn.disabled).toBe(true)
    expect(host.textContent).toContain('figure-studio disabled')

    // Carousel + microscopy_panel compliance strip
    expect(host.querySelector('[data-slot="carousel"]')).not.toBeNull()
    expect(host.querySelectorAll('[data-slot="carousel-item"]')).toHaveLength(2)
    expect(host.textContent).toContain('图像合规检查')
    expect(host.textContent).toContain('50 μm')
    expect(host.textContent).toContain('DAPI / GFP')
    expect(host.textContent).toContain('达标')
    expect(host.textContent).toContain('已核实')

    // Enabling studio (fresh controller key so catalog is re-fetched) and clicking "Tavotto 精修" toggles inline into TavottoDetailPane with "← 返回图面预检"
    studioEnabled = true
    await act(async () => {
      root.render(createElement(ObjectDetailController, {
        key: 'fig-enabled',
        tab,
        topicId: TOPIC_ID,
        onVersion: vi.fn(),
        onReady: vi.fn(),
        onOpenAnchor: vi.fn(async () => undefined),
      }))
    })
    await flush()
    const refineBtn = [...host.querySelectorAll('button')].find(b => b.textContent?.trim() === 'Tavotto 精修')!
    expect(refineBtn.disabled).toBe(false)
    await act(async () => {
      refineBtn.click()
    })
    await flush()

    expect(host.querySelector('[data-slot="tavotto-detail-pane"]')).not.toBeNull()
    expect(host.querySelector('[data-slot="batch2-figure-preview"]')).toBeNull()
    const backBtn = [...host.querySelectorAll('button')].find(b => b.textContent?.includes('返回图面预检'))!
    expect(backBtn).toBeTruthy()
    await act(async () => {
      backBtn.click()
    })
    await flush()

    expect(host.querySelector('[data-slot="batch2-figure-preview"]')).not.toBeNull()
    expect(host.querySelector('[data-slot="tavotto-detail-pane"]')).toBeNull()

    // Truthful placeholder_skeleton dual-lane empty state
    const skeletonDetail = makeFigureDetail(
      {
        dataBindingMode: 'placeholder_skeleton',
        panels: [],
        dataBindings: [],
        qualityAudit: {},
      },
      { files: [] },
    )
    const asked: ObjectAskRequest[] = []
    await act(async () => {
      root.render(createElement(ObjectDetailViews, {
        detail: skeletonDetail,
        onOpenAddress: vi.fn(),
        onAskFragment: req => asked.push(req),
      }))
    })
    expect(host.textContent).toContain('未出图 · 占位骨架')
    expect(host.textContent).toContain('未出图')
    const bindBtn = [...host.querySelectorAll('button')].find(b => b.textContent?.includes('绑定数据源'))!
    const conceptBtn = [...host.querySelectorAll('button')].find(b => b.textContent?.includes('概念/拼版起步'))!
    expect(bindBtn).toBeTruthy()
    expect(conceptBtn).toBeTruthy()
    await act(async () => {
      bindBtn.click()
    })
    expect(asked[0]?.address).toBe('werden:figure/fig-1#bind-data')
  })

  it('Table: renders 2-level breadcrumb, [结构表 | 三线表] toggle, decimals popover, readonly script_generated vs editable manual_entry, and booktabs LaTeX', async () => {
    const scriptTable = makeTableDetail('script_generated')
    const calls = stubFetch(route => {
      if (route.startsWith('objects/tbl-1/detail')) return Response.json(scriptTable)
      if (route === 'objects/tbl-1/table') {
        return Response.json(
          { code: 'TABLE_VALUES_READONLY', message: 'TABLE_VALUES_READONLY: 脚本生成表的数值由 L1 脚本产出，只读不可手改' },
          { status: 403 },
        )
      }
      return undefined
    })

    const tab: ResearchDetailTab = {
      id: 'object:tbl-1',
      address: 'werden:table/tbl-1',
      kind: 'object-detail',
      title: '主指标汇总表',
      previewTopicId: TOPIC_ID,
    }
    await act(async () => {
      root.render(createElement(ObjectDetailController, {
        tab,
        topicId: TOPIC_ID,
        onVersion: vi.fn(),
        onReady: vi.fn(),
        onOpenAnchor: vi.fn(async () => undefined),
      }))
    })
    await flush()

    // 2-level breadcrumb only (表格数据 > 主指标汇总表, no subtype crumb)
    const crumbs = [...host.querySelectorAll('[data-slot="breadcrumb-list"] > li:not([data-slot="breadcrumb-separator"])')]
    expect(crumbs).toHaveLength(2)
    expect(crumbs[0]?.textContent).toContain('表格数据')
    expect(crumbs[1]?.textContent).toContain('主指标汇总表')

    // script_generated cells are readonly (not editable buttons) and show 脚本生成 · 只读
    expect(host.textContent).toContain('脚本生成 · 只读')
    expect(host.querySelector('button[title="点击修改单元格（手动录入表）"]')).toBeNull()

    // Decimals popover updates displayed precision and surfaces TABLE_VALUES_READONLY if backend rejects
    const precBtn = host.querySelector<HTMLButtonElement>('button[aria-label="呈现精度与高亮设置"]')!
    await act(async () => {
      precBtn.click()
    })
    await flush()
    const threeDigitsBtn = [...document.body.querySelectorAll('button')].find(b => b.textContent?.trim() === '3 位')!
    await act(async () => {
      threeDigitsBtn.click()
    })
    await flush()
    expect(host.textContent).toContain('1.234')
    expect(host.querySelector('[role="alert"]')?.textContent).toContain('TABLE_VALUES_READONLY')
    expect(calls.some(c => c.route === 'objects/tbl-1/table')).toBe(true)

    // Switch to 三线表 -> academic booktabs preview (CodeBlock collapsed behind 查看源码 toggle)
    const booktabsBtn = [...host.querySelectorAll<HTMLButtonElement>('[role="radio"]')].find(b => b.textContent?.trim() === '三线表')!
    await act(async () => {
      booktabsBtn.click()
    })
    await flush()
    expect(host.textContent).toContain('LaTeX 三线表预览')
    expect(host.querySelector('[data-slot="code-block"]')).toBeNull()
    const viewSourceBtn = [...host.querySelectorAll('button')].find(b => b.textContent?.trim() === '查看源码')!
    await act(async () => {
      viewSourceBtn.click()
    })
    await flush()
    const codeText = host.querySelector('[data-slot="code-block"]')?.textContent ?? ''
    expect(codeText).toContain('\\toprule')
    expect(codeText).toContain('\\midrule')
    expect(codeText).toContain('\\bottomrule')

    // manual_entry allows light inline cell editing invoking editTableObject
    const manualTable = makeTableDetail('manual_entry')
    const fetchSpy = stubFetch(route => {
      if (route === 'objects/tbl-1/table') {
        return Response.json({
          objectId: 'tbl-1',
          kind: 'table',
          draftRevision: 4,
          currentVersion: 0,
          document: manualTable.document,
          body: {
            kind: 'summary_table',
            sourceMode: 'manual_entry',
            headlineFinding: manualTable.document!.headlineFinding,
            rowCount: 2,
            colCount: 2,
            columnLabels: ['峰值热流', 'p 值'],
            hasScriptProvenance: false,
          },
        })
      }
      return undefined
    })

    await act(async () => {
      root.render(createElement(ObjectDetailViews, {
        detail: manualTable,
        onOpenAddress: vi.fn(),
        onEditTable: async (patch, signal) => {
          await editTableObject(manualTable, patch, signal)
        },
      }))
    })

    const cellBtn = host.querySelector<HTMLButtonElement>('button[title="点击修改单元格（手动录入表）"]')!
    expect(cellBtn).toBeTruthy()
    await act(async () => {
      cellBtn.click()
    })
    const cellInput = host.querySelector<HTMLInputElement>('input[aria-label="编辑 Baseline 峰值热流"]')!
    expect(cellInput).toBeTruthy()
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set
      setter?.call(cellInput, '1.15')
      cellInput.dispatchEvent(new Event('input', { bubbles: true }))
      cellInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
    })
    await flush()

    const postCall = fetchSpy.find(c => c.route === 'objects/tbl-1/table')
    expect(postCall).toBeTruthy()
    expect(postCall?.init?.method).toBe('POST')
    const sent = JSON.parse(String(postCall?.init?.body))
    expect(sent.topicId).toBe(TOPIC_ID)
    expect(sent.expectedRevision).toBe(3)
    expect(sent.rows[0].values.q_max).toBe('1.15')
  })

  it('Dataset: strictly 2 tabs (概览/文件), zero ML split/leakage/ethics/schema UI, 3-col metrics, ProportionBar, FileTree stickyFolders with raw read-only footer', async () => {
    const datasetDetail = makeDatasetDetail()
    stubFetch(route => (route.startsWith('objects/ds-1/detail') ? Response.json(datasetDetail) : undefined))

    const tab: ResearchDetailTab = {
      id: 'object:ds-1',
      address: 'werden:dataset/ds-1',
      kind: 'object-detail',
      title: '风洞原始数据集',
      previewTopicId: TOPIC_ID,
    }
    await act(async () => {
      root.render(createElement(ObjectDetailController, {
        tab,
        topicId: TOPIC_ID,
        onVersion: vi.fn(),
        onReady: vi.fn(),
        onOpenAnchor: vi.fn(async () => undefined),
        linkedDatasetExperiments: [{ id: 'exp-1', address: 'werden:experiment/exp-1', title: '风洞验证实验' }],
      }))
    })
    await flush()

    // 2-level breadcrumb & strictly 2 tabs (概览, 文件)
    expect(host.querySelectorAll('[data-slot="breadcrumb-list"] > li:not([data-slot="breadcrumb-separator"])')).toHaveLength(2)
    const tabs = [...host.querySelectorAll('[data-slot="research-stage-tabs"] [role="tab"]')]
    expect(tabs.map(t => t.textContent?.replace(/\d+/g, '').trim())).toEqual(['概览', '文件'])

    // Zero ML split / leakage / ethics / schema UI
    const overviewText = host.textContent ?? ''
    expect(overviewText).not.toContain('splitManifest')
    expect(overviewText).not.toContain('防泄漏')
    expect(overviewText).not.toContain('训练集')
    expect(overviewText).not.toContain('伦理审批')
    expect(overviewText).not.toContain('flux_secret_col')

    // 3-column metrics + ProportionBar + checksum & linked experiments
    expect(overviewText).toContain('文件数')
    expect(overviewText).toContain('12')
    expect(overviewText).toContain('总大小')
    expect(overviewText).toContain('20.0 KB')
    expect(overviewText).toContain('主要格式')
    expect(overviewText).toContain('CSV · PY')
    expect(host.querySelector('[data-slot="proportion-bar"]')).not.toBeNull()
    expect(overviewText).toContain('完整性校验')
    expect(overviewText).toContain('sha aaaa…aaaa')
    expect(overviewText).toContain('关联实验')
    expect(overviewText).toContain('风洞验证实验')

    // Switch to 文件 tab -> FileTree stickyFolders + UsageMeter + % + truncation notice + raw read-only footer
    const filesTab = tabs[1] as HTMLElement
    await act(async () => {
      filesTab.click()
    })
    await flush()

    const fileTree = host.querySelector('[role="tree"][data-slot="file-tree"]')
    expect(fileTree).not.toBeNull()
    const folderRow = host.querySelector('[role="treeitem"][data-id="dir:raw"]')
    expect(folderRow?.className).toContain('sticky')
    expect(host.textContent).toContain('75%')
    expect(host.textContent).toContain('15.0 KB')
    expect(host.textContent).toContain('目录条目过多，当前已折叠其余 7 项以保持流畅。')
    expect(host.textContent).toContain('原材料文件（只读，不展开正文）')
    // Must never dump file bodies
    expect(host.textContent).not.toContain('SECRET_RAW_CSV_BODY_MUST_NOT_BE_DUMPED')
  })

  it('Manuscript: 2-level breadcrumb, UnderlineMenuBar + AnchorBadge, 规划 links, 正文 TexVisualEditor/CodeBlock/onLoadFile, 检查 RewriteDiff, 导出 blocking & LATEX_ENV_UNCONFIGURED', async () => {
    const msDetail = makeManuscriptDetail({
      auditOutdated: true,
      compileState: { status: 'unconfigured' },
      preSubmissionAudit: {
        auditedAt: '2026-12-10',
        auditorAgentId: 'werden-writing-referee',
        venueFitVerdict: 'strong_fit',
        venueFitNote: '契合度高',
        paperCheck7: {
          numbers: 'pass',
          terminology: 'pass',
          codeVsPaper: 'pass',
          formulasVsCode: 'pass',
          citations: 'pass',
          evalIntegrityInherited: 'pass',
          submissionAndAnonymity: 'pass',
        },
        findings: [
          {
            id: 'F-CRIT-1',
            source: 'paper_check_7',
            severity: 'CRITICAL',
            location: 'sec-results',
            quotedText: '100% reduction',
            issue: '夸大声称',
            suggestedFix: '改为 18%',
            resolved: false,
          },
        ],
      },
    })
    const onLoadFile = vi.fn(async (fileId: string): Promise<ObjectDetailFile> => ({
      fileId,
      name: 'sections/methods.tex',
      format: 'tex',
      address: 'werden:file/object-preview/ms-1/draft-4/sections/methods.tex',
      size: 80,
      sha256: SHA_B,
      text: '\\section{Methods}\nLoaded lazily.\n',
    }))
    const onAskFragment = vi.fn()
    const onOpenEnvSettings = vi.fn()
    const onOpenAddress = vi.fn()

    stubFetch(route => (route.startsWith('objects/ms-1/detail') ? Response.json(msDetail) : undefined))

    const tab: ResearchDetailTab = {
      id: 'object:ms-1',
      address: 'werden:manuscript/ms-1',
      kind: 'object-detail',
      title: '展向钝化减阻降热论文',
      previewTopicId: TOPIC_ID,
    }
    await act(async () => {
      root.render(createElement(ObjectDetailController, {
        tab,
        topicId: TOPIC_ID,
        onVersion: vi.fn(),
        onReady: vi.fn(),
        onOpenAnchor: vi.fn(async () => undefined),
        onAskFragment,
        onOpenEnvSettings,
        latexReady: false,
      }))
    })
    await flush()

    // 2-level breadcrumb & UnderlineMenuBar (规划 / 正文 / 检查 / 导出) + AnchorBadge
    expect(host.querySelectorAll('[data-slot="breadcrumb-list"] > li:not([data-slot="breadcrumb-separator"])')).toHaveLength(2)
    expect(host.querySelector('[data-slot="underline-menu-bar"]')).not.toBeNull()
    expect(host.querySelectorAll('[data-slot="anchor-badge"]').length).toBeGreaterThan(0)

    // 导出 menu: 导出投稿包 (.zip) MUST be disabled when CRITICAL / auditOutdated
    const exportItem = await openMenuItem('导出', '导出投稿包 (.zip)')
    expect(exportItem.hasAttribute('data-disabled') || exportItem.getAttribute('aria-disabled') === 'true').toBe(true)

    // 规划 -> 图表清单: shows linkedFigureObjectId & linkedTableObjectId
    const planFiguresItem = await openMenuItem('规划', '图表清单')
    await act(async () => { planFiguresItem.click() })
    await flush()
    expect(host.textContent).toContain('Fig.1')
    expect(host.textContent).toContain('Tab.1')

    // 正文 -> PDF 成稿（匿名版）: LATEX_ENV_UNCONFIGURED / unconfigured banner jumps to Env Settings
    const blindPdfItem = await openMenuItem('正文', 'PDF 成稿（匿名版）')
    await act(async () => { blindPdfItem.click() })
    await flush()
    expect(host.textContent).toContain('未检测到本地 LaTeX 环境，无法编译 PDF')
    const goSettingsBtn = [...host.querySelectorAll('button')].find(b => b.textContent?.includes('前往设置配置 LaTeX'))!
    await act(async () => { goSettingsBtn.click() })
    expect(onOpenEnvSettings).toHaveBeenCalledTimes(1)

    // Direct Batch2ManuscriptPanel / ObjectDetailViews test for TexVisualEditor, CodeBlock + onLoadFile, and RewriteDiff
    await act(async () => {
      root.render(createElement(ObjectDetailViews, {
        detail: msDetail,
        onOpenAddress,
        onAskFragment,
        onLoadFile,
        onOpenEnvSettings,
        latexReady: false,
      }))
    })
    await flush()

    // Default stage for auditing with CRITICAL/auditOutdated is check-audit -> switch to body-visual via 切到阅读预览 / menu
    const visualItem = await openMenuItem('正文', '阅读预览')
    await act(async () => { visualItem.click() })
    await flush()
    expect(host.querySelector('[data-slot="block-tex-visual"]')).not.toBeNull()

    // Switch to LaTeX 源码 -> CodeBlock + deferred onLoadFile for sections/methods.tex
    const sourceItem = await openMenuItem('正文', 'LaTeX 源码')
    await act(async () => { sourceItem.click() })
    await flush()
    expect(host.querySelector('[data-slot="code-block"]')).not.toBeNull()
    const methodsBtn = [...host.querySelectorAll('button')].find(b => b.textContent?.includes('sections/methods.tex'))!
    await act(async () => { methodsBtn.click() })
    await flush()
    expect(onLoadFile).toHaveBeenCalledWith('f-methods', expect.any(AbortSignal))
    expect(host.querySelector('[data-slot="code-block"]')?.textContent).toContain('Loaded lazily.')

    // 检查 / 润色建议 -> RewriteDiff 接受 / 忽略 routing via onAskFragment
    const polishItem = await openMenuItem('正文', '润色建议')
    await act(async () => { polishItem.click() })
    await flush()
    expect(host.textContent).toContain('Our design eliminates all aerodynamic heating.')
    const acceptBtn = [...host.querySelectorAll('button')].find(b => b.textContent?.trim() === '接受')!
    await act(async () => { acceptBtn.click() })
    expect(onAskFragment).toHaveBeenCalledWith(expect.objectContaining({
      objectId: 'ms-1',
      actionHint: 'rewrite_claim',
      meta: { diffId: 'DIFF-1', decision: 'accepted' },
    }))
  })

  it('Hybrid 2/3-level ObjectFinderPopover, modeCrumbLabel across all 5 figure modes, Composer @table citation, EnvSettings latex fields, and QuestionCanvas table glyph', async () => {
    const graphNodes: SurfaceGraphNode[] = [
      { id: 'surv-1', topicId: TOPIC_ID, kind: 'survey', title: '调研 A', state: 'done', subtype: 'whale', x: 0, y: 0 },
      { id: 'idea-1', topicId: TOPIC_ID, kind: 'idea', title: '构想 A', state: 'done', subtype: 'exploration', x: 0, y: 0 },
      { id: 'exp-1', topicId: TOPIC_ID, kind: 'experiment', title: '实验 A', state: 'done', subtype: 'ablation', x: 0, y: 0 },
      { id: 'fig-1', topicId: TOPIC_ID, kind: 'figure', title: '图表 A', state: 'done', subtype: 'microscopy_panel', metaLabel: 'Fig.1', x: 0, y: 0 },
      { id: 'tbl-1', topicId: TOPIC_ID, kind: 'table', title: '表格 A', state: 'done', metaLabel: 'Tab.1', x: 0, y: 0 },
      { id: 'ds-1', topicId: TOPIC_ID, kind: 'dataset', title: '数据集 A', state: 'done', metaLabel: '已校验', x: 0, y: 0 },
      { id: 'ms-1', topicId: TOPIC_ID, kind: 'manuscript', title: '手稿 A', state: 'done', metaLabel: '初稿', x: 0, y: 0 },
    ]

    const tblDetail = makeTableDetail('script_generated')
    stubFetch(route => {
      if (route.startsWith('objects/tbl-1/detail')) return Response.json(tblDetail)
      if (route.startsWith('diagnostics')) {
        return Response.json({
          storageRoot: '/tmp/werden',
          checks: [{ id: 'latex', label: 'LaTeX', status: 'ready', summary: 'tectonic 0.15' }],
        })
      }
      if (route.startsWith('preferences')) {
        return Response.json({
          skin: 'studio',
          colorMode: 'light',
          density: 'default',
          autoAuditEvidence: true,
          defaultPageCitations: true,
          notifyLongTasks: true,
          latexToolchain: 'tectonic',
          latexCommand: 'tectonic',
        })
      }
      if (route.startsWith('models')) return Response.json({ providers: [], default: null })
      return undefined
    })

    // 1. Verify modeCrumbLabel maps all 5 figureRenderMode values to the 3 subtype labels
    const modeExpectations: Array<[ObjectDocumentMap['figure']['renderMode'], string]> = [
      ['quantitative_py', '定量数据图'],
      ['hybrid_panels', '定量数据图'],
      ['schematic_svg', '概念示意图'],
      ['ai_raster_to_svg', '概念示意图'],
      ['microscopy_panel', '实拍图像拼版'],
    ]
    for (const [renderMode, expectedCrumb] of modeExpectations) {
      const fig = makeFigureDetail({ renderMode })
      stubFetch(route => (route.startsWith('objects/fig-1/detail') ? Response.json(fig) : undefined))
      await act(async () => {
        root.render(createElement(ObjectDetailController, {
          tab: { id: 'object:fig-1', address: 'werden:figure/fig-1', kind: 'object-detail', title: fig.title, previewTopicId: TOPIC_ID },
          topicId: TOPIC_ID,
          onVersion: vi.fn(),
          onReady: vi.fn(),
          onOpenAnchor: vi.fn(async () => undefined),
        }))
      })
      await flush()
      const crumbs = [...host.querySelectorAll('[data-slot="breadcrumb-list"] > li:not([data-slot="breadcrumb-separator"])')].map(el => el.textContent?.trim())
      expect(crumbs).toEqual(['科研图表', expectedCrumb, fig.title])
    }

    // 2. Mount full ResearchSurface to test buildFinderRoots (2 vs 3 levels + leaf.meta), @table suggestions, and onAskFragment
    await act(async () => {
      root.unmount()
    })
    const surface = mountResearchSurface({
      initialView: 'home',
      sidebar,
      stage: host,
      colorMode: 'light',
      onExit: vi.fn(),
      data: {
        topics: [{ id: TOPIC_ID, title: 'Batch 2 测试课题', summary: '', nodes: [] }],
        graphNodes,
        questionCanvas: buildDemoQuestionCanvasSnapshot(TOPIC_ID),
      },
    })
    ctx.effect(() => () => surface.unmount())
    await flush()

    // Type '@' in composer textarea -> suggestions include 'table' ('表格 A' / '表格数据')
    const textarea = host.querySelector<HTMLTextAreaElement>('textarea')!
    expect(textarea).toBeTruthy()
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set
      setter?.call(textarea, '@')
      textarea.selectionStart = 1
      textarea.selectionEnd = 1
      textarea.dispatchEvent(new Event('input', { bubbles: true }))
    })
    await flush()
    expect(host.textContent).toContain('选择关联文件或子智能体')
    expect(host.textContent).toContain('表格 A')
    expect(host.textContent).toContain('表格数据')

    // Pick '@表格 A' -> reference chip added; also open table object via finder / address and trigger onAskFragment
    const tableSuggestion = [...host.querySelectorAll('button')].find(b => b.textContent?.includes('表格 A'))!
    await act(async () => {
      tableSuggestion.click()
    })
    await flush()

    // Check objectTab & objectAddress support 'table' and checkSnapshot works
    expect(objectAddress('werden:table/tbl-1')).toEqual({ address: 'werden:table/tbl-1', kind: 'table', objectId: 'tbl-1' })
    const tblTab = objectTab('werden:table/tbl-1', TOPIC_ID, graphNodes)!
    expect(tblTab.kind).toBe('object-detail')
    expect(checkSnapshot(tblDetail, tblTab, TOPIC_ID).kind).toBe('table')

    const openSuggestionArea = host.querySelector('[data-slot="block-composer-panel"]')
    expect(openSuggestionArea).not.toBeNull()

    // Render EnvRuntimeSettingsSection and assert latexToolchain, latexCommand & 'latex' diagnostic badge
    const envHost = document.createElement('div')
    document.body.append(envHost)
    const envRoot = createRoot(envHost)
    ctx.effect(() => () => {
      envRoot.unmount()
      envHost.remove()
    })
    await act(async () => {
      envRoot.render(createElement(EnvRuntimeSettingsSection, {
        real: true,
        diagnostics: {
          storageRoot: '/tmp/werden',
          checks: [{ id: 'latex', label: 'LaTeX', status: 'ready', summary: 'tectonic 0.15' }],
        },
      }))
    })
    await flush()
    expect(envHost.textContent).toContain('LaTeX 论文编译引擎')
    expect(envHost.textContent).toContain('tectonic 0.15')
    expect(envHost.querySelector('[role="radiogroup"][aria-label="LaTeX 工具链策略"]')).not.toBeNull()
    expect(envHost.querySelector('input[aria-label="自定义 LaTeX 命令"]')).not.toBeNull()

    // QuestionCanvas 'table' glyph, canvasLine, deriveCanvasAttention, and QuestionEvolutionCanvas rendering
    expect(CANVAS_OBJECT_LABELS.table.labelZh).toBe('结果表格')
    expect(canvasLine('table', { slotLabel: 'Tab.1', rowCount: 4, colCount: 3 })).toBe('Tab.1 · 4×3')
    expect(deriveCanvasAttention('table', { upstreamStale: true })).toBe('needs-review')
    expect(deriveCanvasAttention('table', { upstreamStale: false })).toBe('none')

    const qcHost = document.createElement('div')
    document.body.append(qcHost)
    const qcRoot = createRoot(qcHost)
    ctx.effect(() => () => {
      qcRoot.unmount()
      qcHost.remove()
    })
    const demoQc = buildDemoQuestionCanvasSnapshot(TOPIC_ID)
    const qcWithTable = {
      ...demoQc,
      objects: [
        ...demoQc.objects,
        {
          id: 'tbl-1',
          objectId: 'tbl-1',
          topicId: TOPIC_ID,
          kind: 'table' as const,
          title: '主指标汇总表',
          state: 'active' as const,
          status: 'completed' as const,
          body: { slotLabel: 'Tab.1', rowCount: 4, colCount: 3 },
          currentVersion: 1,
          draftRevision: 2,
          metricLine: 'Tab.1 · 4×3',
          sharedTopicCount: 1,
          address: 'werden:table/tbl-1',
          updatedAt: Date.now(),
        },
      ],
      objectLinks: [
        ...demoQc.objectLinks,
        {
          id: 'link-tbl-1',
          topicId: TOPIC_ID,
          objectId: 'tbl-1',
          questionId: demoQc.questions[0]!.id,
          questionVersion: demoQc.questions[0]!.currentVersion,
          relation: 'validates' as const,
          createdAt: Date.now(),
        },
      ],
    }
    await act(async () => {
      qcRoot.render(createElement('div', null,
        createElement(CanvasObjectGlyph, { kind: 'table' }),
        createElement(QuestionEvolutionCanvas, { snapshot: qcWithTable, onOpenAddress: vi.fn() }),
      ))
    })
    await flush()
    expect(qcHost.querySelector('svg')).not.toBeNull()
    expect(qcHost.textContent).toContain('主指标汇总表')
  })

  it('Finder hierarchy & onAskFragment loop: buildFinderRoots emits 3 levels for 4 core kinds and 2 levels with meta for table/dataset/manuscript, and appends werden:<kind>/<id>#fragment to composer', async () => {
    const tableDetail = makeTableDetail('script_generated')
    stubFetch(route => {
      if (route.startsWith('objects/tbl-1/detail')) return Response.json(tableDetail)
      if (route.startsWith('objects/fig-1/detail')) return Response.json(makeFigureDetail())
      if (route.startsWith('preferences')) return Response.json({ skin: 'studio', colorMode: 'light', density: 'default', autoAuditEvidence: true, defaultPageCitations: true, notifyLongTasks: true })
      if (route.startsWith('models')) return Response.json({ providers: [], default: null })
      return undefined
    })

    const graphNodes: SurfaceGraphNode[] = [
      { id: 'surv-1', topicId: TOPIC_ID, kind: 'survey', title: '鲸吞调研 1', state: 'done', subtype: 'whale', x: 0, y: 0 },
      { id: 'idea-1', topicId: TOPIC_ID, kind: 'idea', title: '构想 1', state: 'done', subtype: 'single', x: 0, y: 0 },
      { id: 'exp-1', topicId: TOPIC_ID, kind: 'experiment', title: '消融 1', state: 'done', subtype: 'ablation', x: 0, y: 0 },
      { id: 'fig-1', topicId: TOPIC_ID, kind: 'figure', title: '定性图 1', state: 'done', subtype: 'schematic_svg', metaLabel: 'Fig.1', x: 0, y: 0 },
      { id: 'tbl-1', topicId: TOPIC_ID, kind: 'table', title: '主结果表', state: 'done', metaLabel: 'Tab.1', x: 0, y: 0 },
      { id: 'ds-1', topicId: TOPIC_ID, kind: 'dataset', title: '实测集', state: 'done', metaLabel: '已校验', x: 0, y: 0 },
      { id: 'ms-1', topicId: TOPIC_ID, kind: 'manuscript', title: '手稿 V1', state: 'done', metaLabel: '初稿', x: 0, y: 0 },
    ]

    await act(async () => {
      root.unmount()
    })
    const demoQc = buildDemoQuestionCanvasSnapshot(TOPIC_ID)
    const qcWithTable = {
      ...demoQc,
      objects: [
        ...demoQc.objects,
        {
          id: 'tbl-1',
          objectId: 'tbl-1',
          topicId: TOPIC_ID,
          kind: 'table' as const,
          title: '主结果表',
          state: 'active' as const,
          status: 'completed' as const,
          body: { slotLabel: 'Tab.1', rowCount: 2, colCount: 2 },
          currentVersion: 1,
          draftRevision: 3,
          metricLine: 'Tab.1 · 2×2',
          sharedTopicCount: 1,
          address: 'werden:table/tbl-1',
          updatedAt: Date.now(),
        },
      ],
      objectLinks: [
        ...demoQc.objectLinks,
        {
          id: 'link-tbl-1',
          topicId: TOPIC_ID,
          objectId: 'tbl-1',
          questionId: demoQc.questions[0]!.id,
          questionVersion: demoQc.questions[0]!.currentVersion,
          relation: 'validates' as const,
          createdAt: Date.now(),
        },
      ],
    }

    const surface = mountResearchSurface({
      initialView: 'home',
      sidebar,
      stage: host,
      colorMode: 'light',
      onExit: vi.fn(),
      data: {
        topics: [{ id: TOPIC_ID, title: 'Batch 2 导航课题', summary: '', nodes: [] }],
        graphNodes,
        questionCanvas: qcWithTable,
      },
    })
    ctx.effect(() => () => surface.unmount())
    await flush()

    // Switch to 画布 and click the linked table object to open detail drawer with live buildFinderRoots + onAskFragment
    const canvasToggle = [...host.querySelectorAll('button')].find(b => b.textContent?.includes('画布'))!
    expect(canvasToggle).toBeTruthy()
    await act(async () => {
      canvasToggle.click()
    })
    await flush()

    const tableCanvasNode = [...host.querySelectorAll('button')].find(b => b.textContent?.includes('主结果表'))!
    expect(tableCanvasNode).toBeTruthy()
    await act(async () => {
      tableCanvasNode.click()
    })
    await flush()

    // Detail drawer opened for werden:table/tbl-1; open live ObjectFinderPopover via title breadcrumb
    const tableCrumbBtn = host.querySelector<HTMLButtonElement>('[data-slot="breadcrumb-page"] button')!
    expect(tableCrumbBtn).toBeTruthy()
    await act(async () => {
      tableCrumbBtn.click()
    })
    await flush()

    // In 2-level table finder built by buildFinderRoots: col 1 = kinds, col 2 = leaf table with meta 'Tab.1'
    const lists = document.body.querySelectorAll('[role="listbox"]')
    expect(lists).toHaveLength(2)
    expect(lists[1]?.textContent).toContain('主结果表')
    expect(lists[1]?.textContent).toContain('Tab.1')

    // Verify dataset & manuscript are 2-level, while survey/idea/experiment/figure are 3-level
    const kindsCol = lists[0]!
    for (const flatKind of ['数据集', '论文手稿']) {
      const kindOpt = [...kindsCol.querySelectorAll<HTMLButtonElement>('[role="option"]')].find(el => el.textContent?.includes(flatKind))!
      await act(async () => { kindOpt.click() })
      await flush()
      expect(document.body.querySelectorAll('[role="listbox"]')).toHaveLength(2)
    }
    const threeLevelCases: Array<[string, string, string]> = [
      ['文献调研', '鲸吞调研', '鲸吞调研 1'],
      ['科研构想', '独立构想', '构想 1'],
      ['实验', '消融实验', '消融 1'],
      ['科研图表', '概念示意图', '定性图 1'],
    ]
    for (const [kindLabel, subtypeLabel, leafLabel] of threeLevelCases) {
      const kindOpt = [...kindsCol.querySelectorAll<HTMLButtonElement>('[role="option"]')].find(el => el.textContent?.includes(kindLabel))!
      await act(async () => { kindOpt.click() })
      await flush()
      const listsMid = document.body.querySelectorAll('[role="listbox"]')
      expect(listsMid).toHaveLength(2)
      const subtypeOpt = [...listsMid[1]!.querySelectorAll<HTMLButtonElement>('[role="option"]')].find(el => el.textContent?.includes(subtypeLabel))!
      await act(async () => { subtypeOpt.click() })
      await flush()
      const listsThree = document.body.querySelectorAll('[role="listbox"]')
      expect(listsThree).toHaveLength(3)
      expect(listsThree[2]?.textContent).toContain(leafLabel)
    }
    expect(document.body.querySelectorAll('[role="listbox"]')[2]?.textContent).toContain('Fig.1')

    // Close finder popover & trigger onAskFragment ('派生科研图表 →') -> appends werden:table/tbl-1#derive-figure to composer & opens stream
    await act(async () => {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    })
    await flush()
    const deriveBtn = [...host.querySelectorAll('button')].find(b => b.textContent?.includes('派生科研图表'))!
    expect(deriveBtn).toBeTruthy()
    await act(async () => {
      deriveBtn.click()
    })
    await flush()

    // Verify composer received the scoped fragment reference and prompt and switched to conversation view
    expect(host.querySelector('[data-slot="block-composer-panel"]')?.textContent).toContain('Tab.1 · 派生科研图表')
    const composerTextarea = host.querySelector<HTMLTextAreaElement>('textarea')!
    expect(composerTextarea.value).toContain('Tab.1')
  })

  it('Gate 2 regressions: Survey unaudited crumb, Figure catalog/disabled fallback, and Manuscript export settings + sync/compile error surfacing', async () => {
    // 1. Survey level-2 crumb: unaudited_working + whale -> '鲸吞调研' (and fishing -> '钓鱼调研'), NEVER '进行中'
    for (const [mode, expectedSub] of [['whale', '鲸吞调研'], ['fishing', '钓鱼调研']] as const) {
      const surveyDoc: ObjectDocumentMap['survey'] = {
        schemaVersion: 1,
        brief: {
          mode,
          domain: '转捩控制',
          researchQuestions: mode === 'fishing' ? [{ id: 'q1', question: '关键机理是什么？' }] : [],
        },
        cognition: {
          taxonomy: { axes: [], branches: [], milestones: [], emptyCells: [], straddlers: [] },
          comparison: { fields: [], rows: [] },
          insights: { consensus: [], contradictions: [], opportunities: [] },
        },
        papers: [],
      }
      validateObjectDocument('survey', surveyDoc)
      const surveyDetail: ObjectDetail<'survey'> = {
        objectId: `s-${mode}`,
        topicId: TOPIC_ID,
        kind: 'survey',
        title: `测试调研-${mode}`,
        address: `werden:survey/s-${mode}`,
        role: 'primary',
        sharedTopicCount: 1,
        versions: [],
        currentVersion: 0,
        draftRevision: 1,
        source: 'draft',
        version: 0,
        surveyAuditState: 'unaudited_working',
        workingState: { hasDraft: true, draftRevision: 1, paperCounts: { total: 0, fulltext: 0, abstractOnly: 0, pendingFulltext: 0 } },
        document: surveyDoc,
        files: [],
        anchors: [],
        degraded: false,
        capabilities: { freeze: false, rollback: false },
      }
      stubFetch(route => (route.startsWith(`objects/s-${mode}/detail`) ? Response.json(surveyDetail) : undefined))
      await act(async () => {
        root.render(createElement(ObjectDetailController, {
          tab: { id: `object:s-${mode}`, address: `werden:survey/s-${mode}`, kind: 'object-detail', title: surveyDetail.title, previewTopicId: TOPIC_ID },
          topicId: TOPIC_ID,
          onVersion: vi.fn(),
          onReady: vi.fn(),
          onOpenAnchor: vi.fn(async () => undefined),
        }))
      })
      await flush()
      const crumbs = [...host.querySelectorAll('[data-slot="breadcrumb-list"] > li:not([data-slot="breadcrumb-separator"])')].map(el => el.textContent?.trim())
      expect(crumbs).toEqual(['文献调研', expectedSub, surveyDetail.title])
      expect(crumbs).not.toContain('进行中')
    }

    // 2a. Figure disabled-studio fallback: placeholder_skeleton + figureCatalog.available === false
    const skeletonDetail = makeFigureDetail(
      { dataBindingMode: 'placeholder_skeleton', panels: [], dataBindings: [], qualityAudit: {} },
      { files: [] },
    )
    stubFetch(route => {
      if (route.startsWith('objects/fig-1/detail')) return Response.json(skeletonDetail)
      if (route.startsWith('figure-studio/catalog')) {
        return Response.json({ available: false, degraded: true, reason: '工作室离线不可用', templates: [], journals: [], ecosystem: [] })
      }
      return undefined
    })
    const askedSkel: ObjectAskRequest[] = []
    await act(async () => {
      root.render(createElement(ObjectDetailController, {
        tab: { id: 'object:fig-skel', address: 'werden:figure/fig-1', kind: 'object-detail', title: '骨架图', previewTopicId: TOPIC_ID },
        topicId: TOPIC_ID,
        onVersion: vi.fn(),
        onReady: vi.fn(),
        onOpenAnchor: vi.fn(async () => undefined),
        onAskFragment: req => askedSkel.push(req),
      }))
    })
    await flush()
    expect(host.textContent).toContain('工作室离线不可用')
    const disabledRefine = [...host.querySelectorAll('button')].find(b => b.textContent?.trim() === 'Tavotto 精修')!
    expect(disabledRefine.disabled).toBe(true)
    const conceptFallbackBtn = [...host.querySelectorAll('button')].find(b => b.textContent?.includes('概念/拼版起步'))!
    await act(async () => { conceptFallbackBtn.click() })
    await flush()
    expect(host.querySelector('[data-slot="tavotto-detail-pane"]')).toBeNull()
    expect(askedSkel).toHaveLength(1)
    expect(askedSkel[0]).toMatchObject({ actionHint: 'spawn_figure', address: 'werden:figure/fig-1#concept-start' })

    // 2b. Figure 换图型 enters TavottoDetailPane on initialTab="catalog"
    const liveFigureDetail = makeFigureDetail()
    stubFetch(route => {
      if (route.startsWith('objects/fig-1/detail')) return Response.json(liveFigureDetail)
      if (route.startsWith('figure-studio/status')) {
        return Response.json({
          available: true, state: 'stopped', installed: true, version: '0.1.0', command: 'tavotto',
          desktopApp: null, port: null, proxyPort: null, figuresDir: '/tmp/fig-1/draft',
          openStem: null, embedUrl: null, directUrl: null, pid: null,
          sessionEstablished: false, degraded: false, reason: '', installHints: [], objectId: 'fig-1',
        })
      }
      if (route.startsWith('figure-studio/catalog')) {
        return Response.json({
          available: true, degraded: false, reason: '', journals: [],
          templates: [{ id: 'line.ci', name: '置信区间折线', category: '对比', summary: '折线图', tags: [], defaultWidthMm: 89, defaultHeightMm: 60, recommendedLibraries: ['matplotlib'] }],
          palettes: [], ecosystem: [],
        })
      }
      if (route.startsWith('figure-studio/object/fig-1')) {
        return Response.json({
          available: true, degraded: false, reason: '', objectId: 'fig-1', topicId: TOPIC_ID, nodeId: null,
          kind: 'figure', status: 'active', draftRevision: 2, currentVersion: 1, versions: [1],
          draftFiles: ['plot.py'], assets: [], previews: [], primaryPreviewUrl: null,
          preflight: null, preflightError: null, scripts: [], draftDir: '/tmp/fig-1/draft',
          assetsDir: '/tmp/fig-1/assets', address: 'werden:figure/fig-1',
        })
      }
      return undefined
    })
    await act(async () => {
      root.render(createElement(ObjectDetailController, {
        key: 'fig-cat',
        tab: { id: 'object:fig-cat', address: 'werden:figure/fig-1', kind: 'object-detail', title: '主结果对比图', previewTopicId: TOPIC_ID },
        topicId: TOPIC_ID,
        onVersion: vi.fn(),
        onReady: vi.fn(),
        onOpenAnchor: vi.fn(async () => undefined),
      }))
    })
    await flush()
    const specTab = [...host.querySelectorAll<HTMLButtonElement>('[role="tab"]')].find(el => el.textContent?.includes('子板与溯源'))!
    await act(async () => { specTab.click() })
    await flush()
    const swapBtn = [...host.querySelectorAll('button')].find(b => b.textContent?.trim() === '换图型')!
    expect(swapBtn).toBeTruthy()
    await act(async () => { swapBtn.click() })
    await flush()
    expect(host.querySelector('[data-slot="tavotto-detail-pane"]')).not.toBeNull()
    const activeCatalogTab = [...host.querySelectorAll<HTMLElement>('[role="tab"][aria-selected="true"]')].find(
      el => el.textContent?.includes('图型与调色板目录'),
    )
    expect(activeCatalogTab).toBeTruthy()

    // 3. Manuscript: 导出 -> LaTeX 环境设置… calls onOpenEnvSettings; sync thrown error & compile LATEX_ENV_UNCONFIGURED surface visibly
    const msDetail = makeManuscriptDetail({ stage: 'drafting' })
    const onOpenEnvSettings = vi.fn()
    const onSyncManuscriptAssets = vi.fn().mockRejectedValue(new Error('同步失败：磁盘权限不足'))
    const onCompileManuscriptPdf = vi.fn().mockResolvedValue({
      ok: false,
      degraded: true,
      code: 'LATEX_ENV_UNCONFIGURED',
      reason: '未配置本地 LaTeX 编译环境，请前往设置配置。',
      objectId: 'ms-1',
      draftRevision: 4,
      mode: 'blind',
      compileState: { status: 'unconfigured' },
    })
    await act(async () => {
      root.render(createElement(ObjectDetailViews, {
        detail: msDetail,
        onOpenAddress: vi.fn(),
        onAskFragment: vi.fn(),
        onOpenEnvSettings,
        onSyncManuscriptAssets,
        onCompileManuscriptPdf,
        latexReady: true,
      }))
    })
    await flush()

    // 导出 menu -> LaTeX 环境设置…
    const envSettingsItem = await openMenuItem('导出', 'LaTeX 环境设置…')
    await act(async () => { envSettingsItem.click() })
    await flush()
    expect(onOpenEnvSettings).toHaveBeenCalledTimes(1)

    // 正文 menu -> 同步图表资源 throws -> surfaced visibly in [role="alert"]
    const syncMenuItem = await openMenuItem('正文', '同步图表资源')
    await act(async () => { syncMenuItem.click() })
    await flush()
    expect(onSyncManuscriptAssets).toHaveBeenCalledTimes(1)
    expect(host.querySelector('[role="alert"]')?.textContent).toContain('同步失败：磁盘权限不足')

    // 正文 menu -> 重新编译 PDF returns LATEX_ENV_UNCONFIGURED -> surfaced visibly
    const compileMenuItem = await openMenuItem('正文', '重新编译 PDF')
    await act(async () => { compileMenuItem.click() })
    await flush()
    expect(onCompileManuscriptPdf).toHaveBeenCalledTimes(1)
    expect(host.querySelector('[role="alert"]')?.textContent).toContain('未配置本地 LaTeX 编译环境，请前往设置配置。')

    // 4. Shared read-only badge renders in RecordBar aside (not crowding breadcrumb row in research-record-title)
    const sharedTable = { ...makeTableDetail('script_generated'), role: 'shared' as const }
    stubFetch(route => (route.startsWith('objects/tbl-1/detail') ? Response.json(sharedTable) : undefined))
    await act(async () => {
      root.render(createElement(ObjectDetailController, {
        key: 'tbl-shared',
        tab: { id: 'object:tbl-shared', address: 'werden:table/tbl-1', kind: 'object-detail', title: sharedTable.title, previewTopicId: TOPIC_ID },
        topicId: TOPIC_ID,
        onVersion: vi.fn(),
        onReady: vi.fn(),
        onOpenAnchor: vi.fn(async () => undefined),
      }))
    })
    await flush()
    const titleRow = host.querySelector('[data-slot="research-record-title"]')
    const asideSlot = host.querySelector('[data-slot="research-record-aside"]')
    expect(titleRow?.textContent).toContain('表格数据')
    expect(titleRow?.textContent).toContain(sharedTable.title)
    expect(titleRow?.textContent).not.toContain('共享只读')
    expect(asideSlot?.textContent).toContain('共享只读')
  })

  it('BUG-W5-01: UnderlineMenuBar dropdown menus stack strictly above the amber dependency banner in narrow drawer and preserve OKLCH CSS purity', async () => {
    const msDetail = makeManuscriptDetail(
      {},
      {
        staleReasons: [
          {
            upstreamObjectId: 'fig-1',
            edgeId: 'edge-ms-fig-1',
            reason: 'content_changed',
            depth: 1,
            path: ['ms-1', 'fig-1'],
          },
        ],
      },
    )
    stubFetch(route => (route.startsWith('objects/ms-1/detail') ? Response.json(msDetail) : undefined))

    const scopeEl = document.createElement('div')
    scopeEl.setAttribute('data-werden-ui', '')
    const portalEl = document.createElement('div')
    portalEl.setAttribute('data-werden-portal', '')
    portalEl.className = 'pointer-events-none absolute inset-0 z-40'
    const drawerMount = document.createElement('div')
    scopeEl.append(drawerMount, portalEl)
    host.append(scopeEl)

    const drawerRoot = createRoot(drawerMount)
    try {
      const tab: ResearchDetailTab = {
        id: 'object:ms-1-stale',
        address: 'werden:manuscript/ms-1',
        kind: 'object-detail',
        title: msDetail.title,
        previewTopicId: TOPIC_ID,
      }
      await act(async () => {
        drawerRoot.render(
          createElement(
            PortalContainerProvider,
            { container: portalEl },
            createElement(ObjectDetailController, {
              tab,
              topicId: TOPIC_ID,
              onVersion: vi.fn(),
              onReady: vi.fn(),
              onOpenAnchor: vi.fn(async () => undefined),
              onAskFragment: vi.fn(),
              onOpenEnvSettings: vi.fn(),
              latexReady: false,
            }),
          ),
        )
      })
      await flush()

      // 1. Amber dependency banner is rendered with semantic slot and pinned at z-0
      const banner = scopeEl.querySelector<HTMLElement>('[data-slot="object-detail-dependency-banner"]')
      expect(banner).not.toBeNull()
      expect(banner?.textContent).toContain('依赖提示：上游内容已变更')
      expect(banner?.classList.contains('relative')).toBe(true)
      expect(banner?.classList.contains('z-0')).toBe(true)

      // 2. Every UnderlineMenuBar dropdown (规划 / 正文 / 检查 / 导出) mounts inside [data-werden-portal]
      //    with explicit elevated z-[60], isolation, and opaque bg-popover
      for (const label of ['规划', '正文', '检查', '导出'] as const) {
        const trigger = [...scopeEl.querySelectorAll<HTMLElement>('[data-slot="underline-menu-trigger"]')].find(
          el => el.textContent?.includes(label),
        )
        expect(trigger, `trigger for ${label}`).toBeTruthy()
        await act(async () => {
          trigger!.dispatchEvent(new MouseEvent('pointerover', { bubbles: true }))
        })
        await flush()

        const content = portalEl.querySelector<HTMLElement>('[data-slot="underline-menu-content"]')
        expect(content, `dropdown content for ${label} should mount in [data-werden-portal]`).not.toBeNull()
        expect(content?.classList.contains('relative')).toBe(true)
        expect(content?.classList.contains('z-[60]')).toBe(true)
        expect(content?.classList.contains('isolate')).toBe(true)
        expect(content?.classList.contains('bg-popover')).toBe(true)
        expect(content?.classList.contains('pointer-events-auto')).toBe(true)
        expect(content?.closest('[data-radix-popper-content-wrapper]')).not.toBeNull()
      }

      // 3. Scoped stylesheet rules enforce strict z-index ladder (menu 60 > header 20 > banner 0)
      //    and maintain strict OKLCH / [data-werden-ui] purity (no bare :root, #hex, or rgb/rgba)
      const tokensCss = readFileSync(resolve(import.meta.dirname, '../src/client/werden-tokens.css'), 'utf8')
      const cssNoComments = tokensCss.replace(/\/\*[\s\S]*?\*\//g, '')
      expect(cssNoComments).not.toMatch(/(^|[\s,}])(:root)\s*\{/m)
      expect(cssNoComments).not.toMatch(/#[0-9a-fA-F]{3,8}\b/)
      expect(cssNoComments).not.toMatch(/\brgba?\s*\(/)

      const extractZ = (pattern: RegExp): number => {
        const match = cssNoComments.match(pattern)
        expect(match, `expected CSS rule matching ${pattern}`).not.toBeNull()
        return Number(match![1])
      }
      const wrapperZ = extractZ(/\[data-werden-ui\]\s+\[data-werden-portal\]\s*>\s*\[data-radix-popper-content-wrapper\][^{]*\{[^}]*z-index:\s*(\d+)/)
      const menuContentZ = extractZ(/\[data-werden-ui\]\s+\[data-slot="underline-menu-content"\]\s*\{[^}]*z-index:\s*(\d+)/)
      const headerZ = extractZ(/\[data-werden-ui\]\s+\[data-slot="object-detail"\]\s*>\s*\[data-slot="research-record-header"\]\s*\{[^}]*z-index:\s*(\d+)/)
      const bannerZ = extractZ(/\[data-werden-ui\]\s+\[data-slot="object-detail"\]\s+\[data-slot="object-detail-dependency-banner"\]\s*\{[^}]*z-index:\s*(\d+)/)
      expect(wrapperZ).toBeGreaterThan(headerZ)
      expect(menuContentZ).toBeGreaterThan(headerZ)
      expect(headerZ).toBeGreaterThan(bannerZ)
      expect(cssNoComments).toMatch(/\[data-werden-ui\]\s+\[data-slot="underline-menu-content"\]\s*\{[^}]*background-color:\s*var\(--popover\)/)
      expect(cssNoComments).toMatch(/\[data-werden-ui\]\s+\[data-slot="underline-menu-content"\]\s*\{[^}]*isolation:\s*isolate/)
    } finally {
      await act(async () => drawerRoot.unmount())
      scopeEl.remove()
    }
  })
})
