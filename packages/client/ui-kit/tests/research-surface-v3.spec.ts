// @vitest-environment jsdom
import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  adoptMaterialCandidate,
  clearPaperDialogue,
  compareExperimentsV2,
  createCustomPurposeTag,
  defineGlossaryTerm,
  deleteCustomPurposeTag,
  fetchExperimentV2Methods,
  fetchExperimentV2MigrationStatus,
  fetchMaterialAnalysisHistory,
  fetchMaterialUpgradeStatus,
  fetchPaperDialogue,
  listPurposeTags,
  patchMaterialV3,
  postPaperDialogue,
  resolveGlossaryTerm,
  triggerLegacyUpgrade,
} from '../src/client/hub-http.ts'
import { ResearchWorkbench } from '../src/client/registry/blocks/agent-ui/research-workbench/research-workbench.tsx'
import { ExperimentLibraryPanel } from '../src/client/registry/blocks/agent-ui/research-workbench/experiment-library-panel.tsx'
import {
  mountResearchSurface,
  resolveEffectiveExperimentV2Compare,
  type ResearchSurfaceData,
} from '../src/client/research-surface.tsx'
import type {
  ResearchExperimentEntry,
  ResearchMaterial,
  ResearchPaper,
} from '../src/client/registry/blocks/agent-ui/research-workbench/research-types.ts'

class ResizeObserverStub {
  observe(): void {}
  unobserve(): void {}
  disconnect(): void {}
}

beforeAll(() => {
  Object.defineProperty(window, 'matchMedia', {
    configurable: true,
    value: (query: string) => ({
      matches: false,
      media: query,
      onchange: null,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
      addListener: () => undefined,
      removeListener: () => undefined,
      dispatchEvent: () => false,
    }),
  })
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
})

beforeEach(() => {
  vi.stubGlobal('ResizeObserver', ResizeObserverStub)
})

const roots: Array<{ root: Root; el: HTMLElement }> = []
afterEach(async () => {
  while (roots.length > 0) {
    const { root, el } = roots.pop()!
    await act(async () => root.unmount())
    el.remove()
  }
  vi.restoreAllMocks()
})

describe('V3/V2+ Bridge HTTP client & ResearchWorkbench wiring', () => {
  it('routes every V3 material/glossary/dialogue/upgrade and V2+ experiment endpoint with exact HTTP verbs and propagates errors', async () => {
    const calls: Array<{ url: string; method: string; body: unknown }> = []
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string | URL, init?: RequestInit) => {
        const url = String(input)
        const method = init?.method ?? 'GET'
        const body = typeof init?.body === 'string' ? JSON.parse(init.body) : undefined
        calls.push({ url, method, body })

        if (url.includes('BROKEN_503')) {
          return new Response(JSON.stringify({ code: 'NO_MODEL_CONFIGURED', message: '未配置全局模型' }), {
            status: 503,
            headers: { 'content-type': 'application/json' },
          })
        }
        return new Response(JSON.stringify({ ok: true, turns: [], methods: [], history: [], customTags: [] }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        })
      }),
    )

    await listPurposeTags('validation_analysis')
    await createCustomPurposeTag('validation_analysis', '跨域泛化')
    await deleteCustomPurposeTag('tag-1')
    await patchMaterialV3('mat-1', { summaryTitleZh: '人工锁定标题', summaryLocked: true })
    await adoptMaterialCandidate('mat-1', { adoptParagraphIndices: [1] })
    await fetchMaterialAnalysisHistory('mat-1', 10)
    await defineGlossaryTerm('PSNR', 'mat-1')
    await resolveGlossaryTerm('SSIM', 'mat-1')
    await fetchPaperDialogue('paper-1')
    await postPaperDialogue('paper-1', { question: '图1结论？', materialId: 'mat-1', figureLabel: 'Fig. 1' })
    await clearPaperDialogue('paper-1')
    await fetchMaterialUpgradeStatus()
    await triggerLegacyUpgrade(['paper-1'])
    await compareExperimentsV2({ dataset: 'Replica' })
    await fetchExperimentV2Methods('paper-1')
    await fetchExperimentV2MigrationStatus()

    expect(calls.map(c => `${c.method} ${c.url}`)).toEqual([
      'GET /werden/api/materials/purpose-tags?l1=validation_analysis',
      'POST /werden/api/materials/purpose-tags',
      'DELETE /werden/api/materials/purpose-tags/tag-1',
      'PATCH /werden/api/materials/mat-1',
      'POST /werden/api/materials/mat-1/candidate/adopt',
      'GET /werden/api/materials/mat-1/history?limit=10',
      'POST /werden/api/materials/glossary/define',
      'POST /werden/api/glossary/resolve',
      'GET /werden/api/materials/papers/paper-1/dialogue',
      'POST /werden/api/materials/papers/paper-1/dialogue',
      'DELETE /werden/api/materials/papers/paper-1/dialogue',
      'GET /werden/api/materials/upgrade-status',
      'POST /werden/api/materials/upgrade-legacy',
      'POST /werden/api/experiments/v2/compare',
      'GET /werden/api/experiments/v2/methods?paperId=paper-1',
      'GET /werden/api/experiments/v2/migration-status',
    ])

    await expect(postPaperDialogue('BROKEN_503', { question: 'test' })).rejects.toMatchObject({
      code: 'NO_MODEL_CONFIGURED',
      status: 503,
    })
  })

  it('forwards V3 lightbox & legacy upgrade callbacks through ResearchWorkbench -> ResearchLibrary', async () => {
    const el = document.createElement('div')
    document.body.appendChild(el)
    const root = createRoot(el)
    roots.push({ root, el })

    const onLoadPaperDialogue = vi.fn(async () => [
      {
        turnId: 't-1',
        role: 'assistant' as const,
        content: '同篇历史：图 1 展示整体框架。',
        materialId: 'm-1',
        figureLabel: 'Fig. 1',
        model: 'gpt-4o',
        createdAt: 1,
      },
    ])
    const onUpgradeLegacyPapers = vi.fn(async () => undefined)
    const onAdoptCandidate = vi.fn(async () => undefined)

    const papers: ResearchPaper[] = [
      {
        id: 'p-1',
        title: 'Test Paper',
        authors: 'Alice',
        venue: 'CVPR',
        venueAbbr: 'CVPR',
        publicationKind: 'conference',
        publishedYm: '2024-06',
        publishedPrecision: 'month',
        domains: ['3D Vision'],
        migrationStatus: 'legacy_pending',
        year: 2024,
        stage: 'ready',
        topicIds: ['t-1'],
      },
    ]
    const materials: ResearchMaterial[] = [
      {
        id: 'm-1',
        paperId: 'p-1',
        title: 'Fig 1',
        kind: 'figure',
        caption: 'Fig. 1. Architecture.',
        summaryTitleZh: '整体架构总览',
        paperType: 'method',
        figureTaxonomy: 'architecture',
        venueAbbr: 'CVPR',
        publishedYm: '2024-06',
        effectiveDomains: ['3D Vision'],
        purposePrimary: { l1: 'method_system', l2: '整体架构' },
        analysisLocked: true,
        analysisCandidate: {
          candidateId: 'cand-1',
          generatedAt: 2,
          model: 'gpt-4o-v2',
          deepExplanation: { summaryZh: '候选段一。' },
        },
        migrationStatus: 'legacy_pending',
        topicId: 't-1',
      },
    ]

    await act(async () => {
      root.render(
        React.createElement(ResearchWorkbench, {
          screen: 'library',
          composer: React.createElement('div'),
          papers,
          materials,
          retrieval: { mode: 'keyword', degraded: false },
          upgradeStatus: { legacyPaperCount: 1, legacyFigureCount: 1, legacyExperimentCount: 0, pendingPaperIds: ['p-1'] },
          onLoadPaperDialogue,
          onUpgradeLegacyPapers,
          onAdoptCandidate,
        }),
      )
    })

    // Switch library view to materials (图库)
    const matSwitch = [...el.querySelectorAll<HTMLButtonElement>('button')].find(btn => btn.textContent?.includes('图表'))
    if (matSwitch) {
      await act(async () => matSwitch.click())
    }

    // Legacy upgrade banner wired from ResearchWorkbench -> ResearchLibrary
    const upgradeBtn = el.querySelector<HTMLButtonElement>('[data-slot="legacy-upgrade-trigger"]')
    expect(upgradeBtn).not.toBeNull()
    await act(async () => upgradeBtn!.click())
    expect(onUpgradeLegacyPapers).toHaveBeenCalledWith(['p-1'])

    // Click card -> opens ResearchFigureLightbox and loads same-paper dialogue
    const card = el.querySelector<HTMLButtonElement>('[data-slot="research-library-card"]')
    expect(card).not.toBeNull()
    await act(async () => card!.click())
    expect(onLoadPaperDialogue).toHaveBeenCalledWith('p-1')
  })

  it('does not invoke experiment V2 compare callbacks eagerly when mounted on non-library screens', async () => {
    const onCompareExperimentsV2 = vi.fn(async () => ({
      rows: [],
      directRows: [],
      conditionalRows: [],
      metricColumns: [],
      registry: [],
    }))
    const el = document.createElement('div')
    document.body.append(el)
    const root = createRoot(el)
    roots.push({ root, el })
    await act(async () => {
      root.render(
        React.createElement(ResearchWorkbench, {
          screen: 'home',
          composer: React.createElement('div'),
          papers: [],
          materials: [],
          retrieval: { mode: 'keyword', degraded: false },
          onCompareExperimentsV2,
        }),
      )
    })
    expect(onCompareExperimentsV2).not.toHaveBeenCalled()
  })

  it('falls back cleanly to legacy V1 experiments when V2 compare returns empty rows, while preserving non-empty V2 rows', async () => {
    const legacyEntry: ResearchExperimentEntry = {
      entryId: 'legacy-exp-1',
      paperId: 'p-1',
      paperTitle: 'Legacy Baseline Paper',
      parseId: 'parse-1',
      sentenceId: 'sent-1',
      sentenceQuote: 'Baseline achieves 31.4 dB PSNR on Replica.',
      page: 5,
      documentChecksum: 'chk-1',
      provenanceStatus: 'live',
      publishedYm: '2024-06',
      updatedAt: 100,
      taskDomain: '3DGS-SLAM',
      methodName: 'LegacyGS-V1',
      dataset: 'Replica',
      setting: '8-scene avg',
      metrics: [{ metricName: 'PSNR', value: 31.4, unit: 'dB', direction: 'higher_better' }],
      tags: ['baseline'],
      conclusionZh: 'LegacyGS-V1 在 Replica 上达到 31.4 dB。',
    }
    const emptyV2 = { metricColumns: [], rows: [], directRows: [], conditionalRows: [] }
    const effective = resolveEffectiveExperimentV2Compare(emptyV2, [legacyEntry])
    expect(effective).toBeUndefined()

    const el = document.createElement('div')
    document.body.append(el)
    const root = createRoot(el)
    roots.push({ root, el })
    await act(async () => {
      root.render(
        React.createElement(ExperimentLibraryPanel, {
          experiments: [legacyEntry],
          ...(effective ? { v2Compare: effective } : {}),
        }),
      )
    })
    expect(el.textContent).toContain('LegacyGS-V1')
    expect(el.textContent).toContain('31.4')

    const nonEmptyV2 = {
      metricColumns: ['psnr'],
      rows: [{} as never],
      directRows: [{} as never],
      conditionalRows: [],
    }
    expect(resolveEffectiveExperimentV2Compare(nonEmptyV2, [legacyEntry])).toBe(nonEmptyV2)
  })

  it('re-fetches Experiment V2 compare and methods automatically when eventCursor advances on the library screen', async () => {
    let compareCalls = 0
    let methodsCalls = 0
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string | URL) => {
        const url = String(input)
        if (url.includes('/werden/api/experiments/v2/compare')) {
          compareCalls += 1
          return Response.json({ metricColumns: [], rows: [], directRows: [], conditionalRows: [] })
        }
        if (url.includes('/werden/api/experiments/v2/methods')) {
          methodsCalls += 1
          return Response.json({ methods: [] })
        }
        if (url.includes('/werden/api/materials/upgrade-status')) {
          return Response.json({ legacyPaperCount: 0, legacyFigureCount: 0, legacyExperimentCount: 0, pendingPaperIds: [] })
        }
        if (url.includes('/werden/api/knowledge/summary')) {
          return Response.json({
            summary: {
              ready: true, topicId: 't-1', cardCount: 0, insightCount: 0, deadEndCount: 0, reviewedCount: 0,
              pendingPaperCount: 0, undistilledCardCount: 0, distilling: false, degradedReason: null, lastDistilledAt: null,
            },
          })
        }
        if (url.includes('/werden/api/settings/engines')) {
          return Response.json({
            autoIngest: true, digupDownloadSource: 'huggingface', defaultModel: '', visionModel: '',
            mineruApiKey: { configured: false }, visionApiKey: { configured: false }, degraded: false,
          })
        }
        if (url.includes('/werden/api/ingest/queue')) {
          return Response.json({ running: false, paused: false, done: 0, total: 0, jobs: [], digup: { tier: 'R0', mode: 'keyword', degraded: false }, reason: null })
        }
        return Response.json({})
      }),
    )

    const sidebar = document.createElement('div')
    const stage = document.createElement('div')
    document.body.append(sidebar, stage)
    const baseData = (eventCursor: number): ResearchSurfaceData => ({
      eventCursor,
      topics: [{ id: 't-1', title: 'Topic 1', summary: '', nodes: [], sessions: [] }],
      papers: [],
      materials: [],
      experiments: [],
    })

    let surface!: ReturnType<typeof mountResearchSurface>
    await act(async () => {
      surface = mountResearchSurface({
        sidebar,
        stage,
        colorMode: 'light',
        onExit: () => undefined,
        data: baseData(1),
      })
    })

    try {
      // Navigate to 素材库 (library screen)
      await act(async () => {
        const libBtn = [...sidebar.querySelectorAll<HTMLButtonElement>('button')].find(btn => btn.textContent?.includes('素材库'))
        libBtn?.click()
      })
      await act(async () => { await Promise.resolve() })
      expect(compareCalls).toBe(1)
      expect(methodsCalls).toBe(1)

      // Advance eventCursor -> must trigger live V2 re-fetch
      await act(async () => {
        surface.setData?.(baseData(2))
      })
      await act(async () => { await Promise.resolve() })
      expect(compareCalls).toBe(2)
      expect(methodsCalls).toBe(2)
    } finally {
      await act(async () => { surface.unmount() })
      sidebar.remove()
      stage.remove()
    }
  })
})
