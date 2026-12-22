// @vitest-environment jsdom
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { mapLiveLibrarySnapshot } from '../src/client/snapshot-library-mapper.ts'
import {
  buildFallbackGlossaryTerm,
  figureTaxonomyLabel,
  formatMaterialCardMeta,
  formatMaterialCardTitle,
  inferMaterialTaxonomy,
} from '../src/client/registry/blocks/agent-ui/research-workbench/figure-library-helpers.ts'
import {
  DEFAULT_MATERIAL_SCAN_FILTERS,
  filterMaterialsV3,
} from '../src/client/registry/blocks/agent-ui/research-workbench/library-filters.ts'
import { ResearchLibrary } from '../src/client/registry/blocks/agent-ui/research-workbench/research-library.tsx'
import type {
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

function setInputValue(el: HTMLInputElement, value: string) {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(el, value)
  el.dispatchEvent(new Event('input', { bubbles: true }))
  el.dispatchEvent(new Event('change', { bubbles: true }))
}

const samplePapers: ResearchPaper[] = [
  {
    id: 'p-cvpr',
    title: 'Gaussian Perception',
    authors: 'Alice',
    venue: 'CVPR',
    venueAbbr: 'CVPR',
    venueFull: 'IEEE/CVF CVPR',
    publicationKind: 'conference',
    publishedYm: '2024-06',
    publishedPrecision: 'month',
    domains: ['3D Vision', 'SLAM'],
    migrationStatus: 'v3_ready',
    year: 2024,
    stage: 'ready',
    topicIds: ['t1'],
    paperType: 'method',
  },
  {
    id: 'p-cvprw',
    title: 'Workshop Benchmark',
    authors: 'Bob',
    venue: 'CVPRW',
    venueAbbr: 'CVPRW',
    venueFull: 'CVPR Workshops',
    publicationKind: 'workshop',
    publishedYm: '2024',
    publishedPrecision: 'year',
    domains: ['Robotics'],
    migrationStatus: 'v3_ready',
    year: 2024,
    stage: 'ready',
    topicIds: ['t1'],
    paperType: 'benchmark',
  },
  {
    id: 'p-pre',
    title: 'Preprint World Model',
    authors: 'Carol',
    venue: '',
    publicationKind: 'preprint',
    preprintYm: '2025-03',
    publishedPrecision: 'unknown',
    domains: ['World Models'],
    migrationStatus: 'legacy_pending',
    stage: 'ready',
    topicIds: ['t1'],
    paperType: 'survey',
  },
]

const sampleMaterials: ResearchMaterial[] = [
  {
    id: 'm-cvpr',
    paperId: 'p-cvpr',
    title: 'Fig 1',
    kind: 'figure',
    caption: 'Fig. 1. Architecture and ablation.',
    summaryTitleZh: '模型整体架构、训练流程与不同噪声下的消融表现全貌',
    paperType: 'method',
    figureTaxonomy: 'architecture',
    venueAbbr: 'CVPR',
    venueFull: 'IEEE/CVF CVPR',
    publicationKind: 'conference',
    publishedYm: '2024-06',
    publishedPrecision: 'month',
    effectiveDomains: ['3D Vision', 'SLAM'],
    purposePrimary: { l1: 'method_system', l2: '整体架构' },
    purposeSecondary: [{ l1: 'validation_analysis', l2: '消融实验' }],
    migrationStatus: 'v3_ready',
    topicId: 't1',
  },
  {
    id: 'm-cvprw',
    paperId: 'p-cvprw',
    title: 'Table 1',
    kind: 'table',
    caption: 'Table 1. Quantitative results.',
    summaryTitleZh: '动态场景基准定量对比主表',
    paperType: 'benchmark',
    venueAbbr: 'CVPRW',
    venueFull: 'CVPR Workshops',
    publicationKind: 'workshop',
    publishedYm: '2024',
    publishedPrecision: 'year',
    effectiveDomains: ['Robotics'],
    purposePrimary: { l1: 'results_comparison', l2: '主结果对比' },
    migrationStatus: 'v3_ready',
    topicId: 't1',
  },
  {
    id: 'm-pre',
    paperId: 'p-pre',
    title: 'Fig 2',
    kind: 'figure',
    caption: 'Fig. 2. Long horizon failure cases.',
    summaryTitleZh: '长时程预测失败案例汇总',
    paperType: 'survey',
    publicationKind: 'preprint',
    preprintYm: '2025-03',
    publishedPrecision: 'unknown',
    effectiveDomains: ['World Models'],
    purposePrimary: { l1: 'limitations_failure', l2: '失败案例' },
    migrationStatus: 'legacy_pending',
    topicId: 't1',
  },
]

describe('Material Library V3 scan filters, helpers, snapshot mapper & minimal cards', () => {
  it('removes untagged result_table default, removes glossary boilerplate, and formats minimal card meta honestly', () => {
    expect(figureTaxonomyLabel(undefined, 'table')).toBe('未分类')
    expect(inferMaterialTaxonomy(sampleMaterials[1]!)).toBe('other')
    expect(() => buildFallbackGlossaryTerm('UnknownMetric', sampleMaterials[0])).toThrow(/未收录该术语/)

    expect(formatMaterialCardMeta(sampleMaterials[0]!)).toBe('CVPR · 2024-06')
    expect(formatMaterialCardMeta(sampleMaterials[1]!)).toBe('CVPRW · 2024')
    expect(formatMaterialCardMeta(sampleMaterials[2]!)).toBe('arXiv · 2025-03 (预印)')
    expect(formatMaterialCardMeta({ id: 'x', title: 'T', kind: 'figure', caption: '', venue: 'LIBRARY', topicId: 't1' })).toBe('未核实来源')
    expect(formatMaterialCardTitle(sampleMaterials[0]!)).toBe('模型整体架构、训练流程与不同噪声下的消融表现全貌')

    // Snapshot mapper never fabricates venue='LIBRARY' or current year
    const mapped = mapLiveLibrarySnapshot({
      papers: [{ paperId: 'p0', title: 'Unverified', authors: [], venue: null, year: null, stage: 'ready', topicIds: ['t1'], hasPdf: false, migrationStatus: 'legacy_pending' }],
      materials: [{ materialId: 'm0', paperId: 'p0', kind: 'table', caption: 'Cap', summaryTitleZh: '真实概括', migrationStatus: 'legacy_pending' }],
    })
    expect(mapped.papers?.[0]?.venue).toBe('')
    expect(mapped.papers?.[0]?.year).toBeUndefined()
    expect(mapped.papers?.[0]?.migrationStatus).toBe('legacy_pending')
    expect(mapped.materials?.[0]?.summaryTitleZh).toBe('真实概括')
  })

  it('filters by multi-select OR domains, CVPR/CVPRW venue separation, formal YM switches, and primary/secondary purposes', () => {
    const byDomains = filterMaterialsV3(sampleMaterials, { ...DEFAULT_MATERIAL_SCAN_FILTERS, domains: ['SLAM', 'Robotics'] })
    expect(byDomains.map(m => m.id)).toEqual(['m-cvpr', 'm-cvprw'])
    expect(filterMaterialsV3(sampleMaterials, { ...DEFAULT_MATERIAL_SCAN_FILTERS, venueQuery: 'CVPR' })).toHaveLength(2)
    expect(filterMaterialsV3(sampleMaterials, { ...DEFAULT_MATERIAL_SCAN_FILTERS, venues: ['CVPR'] }).map(m => m.id)).toEqual(['m-cvpr'])
    expect(filterMaterialsV3(sampleMaterials, { ...DEFAULT_MATERIAL_SCAN_FILTERS, publishedFromYm: '2024-03', publishedToYm: '2024-08' }).map(m => m.id)).toEqual(['m-cvpr'])
    expect(filterMaterialsV3(sampleMaterials, { ...DEFAULT_MATERIAL_SCAN_FILTERS, publishedFromYm: '2024-03', publishedToYm: '2024-08', includeUnknownMonth: true }).map(m => m.id)).toEqual(['m-cvpr', 'm-cvprw'])
    expect(filterMaterialsV3(sampleMaterials, { ...DEFAULT_MATERIAL_SCAN_FILTERS, publishedFromYm: '2024-01', publishedToYm: '2024-12' }).map(m => m.id)).toEqual(['m-cvpr', 'm-cvprw'])
    expect(filterMaterialsV3(sampleMaterials, { ...DEFAULT_MATERIAL_SCAN_FILTERS, publishedFromYm: '2025-01', publishedToYm: '2025-12' })).toHaveLength(0)
    expect(filterMaterialsV3(sampleMaterials, { ...DEFAULT_MATERIAL_SCAN_FILTERS, publishedFromYm: '2025-01', publishedToYm: '2025-12', includePreprints: true }).map(m => m.id)).toEqual(['m-pre'])
    expect(filterMaterialsV3(sampleMaterials, { ...DEFAULT_MATERIAL_SCAN_FILTERS, purposeL1: 'validation_analysis', purposeL2: '消融实验' }).map(m => m.id)).toEqual(['m-cvpr'])
  })

  it('renders V3 custom scan filters, collapsed advanced paperType, custom L2 add, legacy upgrade banner, and minimal cards with zero hardcoded colors', async () => {
    const el = document.createElement('div')
    document.body.appendChild(el)
    const root = createRoot(el)
    roots.push({ root, el })
    const onAddCustomPurposeTag = vi.fn()
    const onUpgradeLegacyPapers = vi.fn()

    await act(async () => {
      root.render(
        React.createElement(ResearchLibrary, {
          view: 'materials',
          materialViewMode: 'custom',
          materials: sampleMaterials,
          papers: samplePapers,
          retrieval: { mode: 'keyword', degraded: false },
          onOpenMaterial: () => undefined,
          onAddCustomPurposeTag,
          onUpgradeLegacyPapers,
        }),
      )
    })

    // Minimal cards: only meta + full Chinese summary title; NO 主图/插图/表格/结果基准表 badges
    const cards = [...el.querySelectorAll('[data-slot="research-library-card"]')]
    expect(cards).toHaveLength(3)
    expect(cards[0]?.querySelector('[data-slot="research-library-kind"]')).toBeNull()
    expect(cards[0]?.querySelector('[data-slot="material-card-meta"]')?.textContent).toBe('CVPR · 2024-06')
    expect(cards[0]?.querySelector('[data-slot="material-card-title"]')?.textContent).toBe('模型整体架构、训练流程与不同噪声下的消融表现全貌')
    expect(cards[1]?.textContent).not.toContain('结果基准表')

    // Paper type is hidden inside collapsed advanced drawer by default
    expect(el.querySelector('[data-slot="filter-paper-type"]')).toBeNull()
    await act(async () => {
      el.querySelector<HTMLButtonElement>('[data-slot="custom-scan-advanced-toggle"]')?.click()
    })
    expect(el.querySelector('[data-slot="filter-paper-type"]')).not.toBeNull()

    // Select purpose L1 group -> add custom L2 tag
    await act(async () => {
      el.querySelector<HTMLButtonElement>('[data-purpose-l1="validation_analysis"]')?.click()
    })
    const l2Input = el.querySelector<HTMLInputElement>('[data-slot="custom-purpose-l2-input"]')!
    await act(async () => setInputValue(l2Input, '跨域鲁棒测试'))
    await act(async () => {
      el.querySelector<HTMLButtonElement>('[data-slot="custom-purpose-l2-add"]')?.click()
    })
    expect(onAddCustomPurposeTag).toHaveBeenCalledWith('validation_analysis', '跨域鲁棒测试')

    // Legacy upgrade banner triggers batch upgrade callback
    expect(el.querySelector('[data-slot="legacy-upgrade-banner"]')).not.toBeNull()
    await act(async () => {
      el.querySelector<HTMLButtonElement>('[data-slot="legacy-upgrade-trigger"]')?.click()
    })
    expect(onUpgradeLegacyPapers).toHaveBeenCalledTimes(1)

    // Static OKLCH purity check on all modified client files: zero hardcoded #hex / rgb / rgba
    const clientRoot = join(process.cwd(), 'packages/client')
    for (const rel of [
      'ui-kit/src/client/registry/blocks/agent-ui/research-workbench/research-library.tsx',
      'ui-kit/src/client/registry/blocks/agent-ui/research-workbench/library-filters.ts',
      'ui-kit/src/client/registry/blocks/agent-ui/research-workbench/figure-library-helpers.ts',
      'ui-kit/src/client/snapshot-library-mapper.ts',
      'workbench/src/client/research-source.ts',
    ]) {
      const src = readFileSync(join(clientRoot, rel), 'utf8')
      expect(src).not.toMatch(/#[0-9a-fA-F]{3,8}\b/)
      expect(src).not.toMatch(/\brgba?\s*\(/i)
    }
  })
})
