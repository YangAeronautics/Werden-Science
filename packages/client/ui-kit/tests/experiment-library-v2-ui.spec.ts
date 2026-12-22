// @vitest-environment jsdom
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import * as React from 'react'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type {
  ExperimentV2CompareResult,
  ExperimentV2MethodRecipe,
} from '@werden-science/dsh-contracts'
import { ExperimentLibraryPanel } from '../src/client/experiment-library-panel.tsx'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

function setInputValue(el: HTMLInputElement, value: string): void {
  const proto = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')
  proto?.set?.call(el, value)
  el.dispatchEvent(new Event('input', { bubbles: true }))
  el.dispatchEvent(new Event('change', { bubbles: true }))
}

const roots: { root: Root; el: HTMLElement }[] = []

afterEach(() => {
  while (roots.length > 0) {
    const item = roots.pop()!
    act(() => item.root.unmount())
    item.el.remove()
  }
})

function buildSampleV2Data(): {
  compare: ExperimentV2CompareResult
  recipes: ExperimentV2MethodRecipe[]
} {
  const alphaMethod = {
    methodId: 'm-alpha',
    paperId: 'p1',
    name: 'AlphaGS',
    isProposed: true,
    archSummaryZh: '稀疏三维高斯表达结合实时关键帧位姿优化',
    components: [{ role: 'mapper', name: 'Sparse 3DGS', src: 'explicit' as const }],
    hyperparams: [{ key: 'lr', label: '学习率', raw: '1e-3', num: 0.001, src: 'explicit' as const }],
    archFigureId: 'fig-arch-1',
    methodSentenceIds: ['s-m1'],
    profileLevel: 'rich' as const,
    migrationStatus: 'v2_ready' as const,
    updatedAt: 1,
  }
  const incMethod = {
    methodId: 'm-inc',
    paperId: 'p2',
    name: 'NoSplitBaseline',
    isProposed: false,
    archSummaryZh: '',
    components: [],
    hyperparams: [],
    methodSentenceIds: [],
    profileLevel: 'name_only' as const,
    migrationStatus: 'legacy_pending' as const,
    updatedAt: 1,
  }
  const alphaRun = {
    runId: 'r-alpha',
    paperId: 'p1',
    methodId: 'm-alpha',
    runKind: 'main' as const,
    variantLabel: '',
    taskDomain: '3DGS SLAM',
    dataset: 'Replica',
    split: '8-scene',
    modality: 'RGB-D',
    resolution: '1200x680',
    hardware: '1x RTX 3090',
    protocol: 'Replica official',
    extra: {},
    compareKey: 'replica|8-scene|rgb-d',
    extractionMode: 'llm' as const,
    publishedYm: '2025-04',
    publishedPrecision: 'month' as const,
    migrationStatus: 'v2_ready' as const,
    updatedAt: 1,
  }
  const ablRun = {
    ...alphaRun,
    runId: 'r-alpha-abl',
    runKind: 'ablation' as const,
    variantLabel: 'w/o depth reg',
  }
  const incRun = {
    ...alphaRun,
    runId: 'r-inc',
    paperId: 'p2',
    methodId: 'm-inc',
    split: '',
    hardware: '',
    resolution: '',
    protocol: '',
    compareKey: 'replica||rgb-d',
    extractionMode: 'offline' as const,
    migrationStatus: 'legacy_pending' as const,
  }

  const evPsnr = {
    evidenceId: 'ev-psnr',
    paperId: 'p1',
    kind: 'table_cell' as const,
    docChecksum: 'chk1',
    status: 'live' as const,
    tableId: 'tbl1',
    r: 1,
    c: 1,
    rowHeader: 'AlphaGS',
    colHeaderPath: ['Replica', 'PSNR'],
    rawText: '35.0',
    page: 6,
    updatedAt: 1,
  }
  const evFps = {
    ...evPsnr,
    evidenceId: 'ev-fps',
    c: 2,
    colHeaderPath: ['FPS'],
    rawText: '90',
  }
  const evInc = {
    ...evPsnr,
    evidenceId: 'ev-inc',
    paperId: 'p2',
    rowHeader: 'NoSplitBaseline',
    rawText: '33.2',
  }

  const psnrMetric = {
    metricRowId: 'mtr-psnr',
    runId: 'r-alpha',
    metricKey: 'psnr',
    displayName: 'PSNR',
    rawValue: 35.0,
    rawUnit: 'dB',
    canonicalValue: 35.0,
    canonicalUnit: 'dB',
    direction: 'higher_better' as const,
    verified: 'exact' as const,
    evidenceId: 'ev-psnr',
    derivation: {
      source: 'paper_explicit' as const,
      zhSummary: '官方 8 场景 RGB 渲染均值',
      formula: '10 * log10(1 / MSE)',
      aggregation: 'per-scene average over 8 Replica rooms',
      evalProtocol: 'official Replica RGB-D eval',
    },
  }
  const fpsMetric = {
    metricRowId: 'mtr-fps',
    runId: 'r-alpha',
    metricKey: 'fps',
    displayName: 'FPS',
    rawValue: 90,
    rawUnit: 'FPS',
    canonicalValue: 90,
    canonicalUnit: 'FPS',
    direction: 'higher_better' as const,
    verified: 'exact' as const,
    evidenceId: 'ev-fps',
  }
  const incPsnrMetric = {
    metricRowId: 'mtr-inc-psnr',
    runId: 'r-inc',
    metricKey: 'psnr',
    displayName: 'PSNR',
    rawValue: 33.2,
    rawUnit: 'dB',
    canonicalValue: 33.2,
    canonicalUnit: 'dB',
    direction: 'higher_better' as const,
    verified: 'exact' as const,
    evidenceId: 'ev-inc',
  }

  const directRow = {
    run: alphaRun,
    method: alphaMethod,
    paperTitle: 'AlphaGS Paper',
    comparableGroup: 'direct' as const,
    cells: {
      psnr: { metric: psnrMetric, evidence: evPsnr, category: 'accuracy' as const, comparability: null, delta: null, outcome: 'not_comparable' as const },
      fps: { metric: fpsMetric, evidence: evFps, category: 'efficiency' as const, comparability: null, delta: null, outcome: 'not_comparable' as const },
    },
  }
  const conditionalRow = {
    run: incRun,
    method: incMethod,
    paperTitle: 'NoSplit Paper',
    comparableGroup: 'conditional' as const,
    cells: {
      psnr: { metric: incPsnrMetric, evidence: evInc, category: 'accuracy' as const, comparability: null, delta: null, outcome: 'not_comparable' as const },
    },
  }

  return {
    compare: {
      metricColumns: ['psnr', 'fps'],
      rows: [directRow, conditionalRow],
      directRows: [directRow],
      conditionalRows: [conditionalRow],
    },
    recipes: [
      {
        method: alphaMethod,
        paperTitle: 'AlphaGS Paper',
        mainRuns: [{ run: alphaRun, metrics: [{ metric: psnrMetric, evidence: evPsnr }, { metric: fpsMetric, evidence: evFps }] }],
        ablationRuns: [{ run: ablRun, metrics: [{ metric: { ...psnrMetric, metricRowId: 'mtr-abl', runId: 'r-alpha-abl', rawValue: 33.4, canonicalValue: 33.4 }, evidence: null }] }],
      },
    ],
  }
}

describe('ExperimentLibraryPanel V2+ minimal two-view UI', () => {
  it('renders minimal 2 views, enforces 5/6 Ours gates, opens derivation drawer with paper_explicit vs general_knowledge, and supports recipes + legacy upgrade', async () => {
    const { compare, recipes } = buildSampleV2Data()
    const onProvenance = vi.fn()
    const onOpenArch = vi.fn()
    const onUpgrade = vi.fn()
    const el = document.createElement('div')
    document.body.append(el)
    const root = createRoot(el)
    roots.push({ root, el })

    await act(async () => {
      root.render(
        React.createElement(ExperimentLibraryPanel, {
          v2Compare: compare,
          v2Recipes: recipes,
          legacyPendingCount: 2,
          onSelectProvenance: onProvenance,
          onOpenArchitectureFigure: onOpenArch,
          onUpgradeLegacy: onUpgrade,
        }),
      )
    })

    // Minimal 2 views only (no old 3-view clutter or verbose banners)
    const tabs = [...el.querySelectorAll('[data-experiment-view]')].map(b => b.textContent?.trim())
    expect(tabs).toEqual(['跨论文对比', '方法配方'])
    expect(el.textContent).not.toContain('数据来源说明：本库自动从已导入')
    expect(el.querySelector('[data-slot="experiment-group-direct"]')).not.toBeNull()
    expect(el.querySelector('[data-slot="experiment-group-conditional"]')).not.toBeNull()

    // Legacy single-line upgrade entry
    await act(async () => el.querySelector<HTMLButtonElement>('[data-slot="experiment-legacy-upgrade-btn"]')!.click())
    expect(onUpgrade).toHaveBeenCalledTimes(1)

    // Inline Ours: accuracy PSNR passes with hardware warning (+1.5), efficiency FPS blocked on hardware mismatch
    await act(async () => el.querySelector<HTMLButtonElement>('[data-slot="experiment-ours-toggle"]')!.click())
    const bar = el.querySelector('[data-slot="experiment-ours-bar"]')!
    await act(async () => {
      setInputValue(bar.querySelector<HTMLInputElement>('input[aria-label="对比数据集"]')!, 'Replica')
      setInputValue(bar.querySelector<HTMLInputElement>('input[aria-label="对比划分"]')!, '8-scene')
      setInputValue(bar.querySelector<HTMLInputElement>('input[aria-label="对比模态"]')!, 'RGB-D')
      setInputValue(bar.querySelector<HTMLInputElement>('input[aria-label="对比硬件"]')!, '1x RTX 4090')
      setInputValue(bar.querySelector<HTMLInputElement>('input[aria-label="对比指标名"]')!, 'PSNR')
      setInputValue(bar.querySelector<HTMLInputElement>('input[aria-label="我的数值"]')!, '36.5')
      setInputValue(bar.querySelector<HTMLInputElement>('input[aria-label="对比单位"]')!, 'dB')
    })
    await act(async () => bar.querySelector<HTMLButtonElement>('[data-slot="experiment-compare-run"]')!.click())

    const psnrCells = [...el.querySelectorAll<HTMLButtonElement>('[data-slot="experiment-metric-cell"][data-metric-key="psnr"]')]
    expect(psnrCells[0]!.getAttribute('data-comparability')).toBe('comparable_with_warning')
    expect(psnrCells[0]!.textContent).toContain('+1.5')
    expect(psnrCells[0]!.textContent).toContain('硬件差异')
    // Missing split row must be not_comparable and NEVER show a delta
    expect(psnrCells[1]!.getAttribute('data-comparability')).toBe('not_comparable')
    expect(psnrCells[1]!.textContent).toContain('条件不可比')
    expect(psnrCells[1]!.textContent).not.toContain('+3.3')

    // Now test efficiency metric (FPS) across RTX 4090 vs RTX 3090 -> blocked by 6th gate (hardware)
    await act(async () => {
      setInputValue(bar.querySelector<HTMLInputElement>('input[aria-label="对比指标名"]')!, 'FPS')
      setInputValue(bar.querySelector<HTMLInputElement>('input[aria-label="我的数值"]')!, '120')
      setInputValue(bar.querySelector<HTMLInputElement>('input[aria-label="对比单位"]')!, 'FPS')
    })
    await act(async () => bar.querySelector<HTMLButtonElement>('[data-slot="experiment-compare-run"]')!.click())
    const fpsCell = el.querySelector<HTMLButtonElement>('[data-slot="experiment-metric-cell"][data-metric-key="fps"]')!
    expect(fpsCell.getAttribute('data-comparability')).toBe('not_comparable')
    expect(fpsCell.textContent).toContain('条件不可比')
    expect(fpsCell.textContent).not.toContain('+30')

    // Click AlphaGS PSNR cell -> drawer shows "论文披露" derivation & jumps to provenance
    const freshPsnrCells = [...el.querySelectorAll<HTMLButtonElement>('[data-slot="experiment-metric-cell"][data-metric-key="psnr"]')]
    await act(async () => freshPsnrCells[0]!.click())
    const drawer = el.querySelector('[data-slot="experiment-cell-drawer"]')!
    expect(drawer.querySelector('[data-slot="experiment-derivation-source"]')?.textContent?.trim()).toBe('论文披露')
    expect(drawer.textContent).toContain('official Replica RGB-D eval')
    await act(async () => drawer.querySelector<HTMLButtonElement>('[data-slot="experiment-provenance-btn"]')!.click())
    expect(onProvenance).toHaveBeenCalledTimes(1)

    // Click NoSplitBaseline PSNR cell -> drawer shows "通用参考" and "未披露"
    await act(async () => freshPsnrCells[1]!.click())
    expect(el.querySelector('[data-slot="experiment-derivation-source"]')?.textContent?.trim()).toBe('通用参考')
    expect(el.querySelector('[data-slot="experiment-derivation-body"]')?.textContent).toContain('未披露')

    // Click method name -> jumps directly to 方法配方 with arch summary, components, hyperparams, arch fig & ablation
    await act(async () => el.querySelector<HTMLButtonElement>('[data-slot="experiment-row-method-btn"]')!.click())
    const recipesView = el.querySelector('[data-slot="experiment-recipes-view"]')!
    expect(recipesView.textContent).toContain('稀疏三维高斯表达结合实时关键帧位姿优化')
    expect(recipesView.textContent).toContain('Sparse 3DGS')
    expect(recipesView.textContent).toContain('1e-3')
    expect(recipesView.querySelectorAll('[data-slot="experiment-ablation-row"]')).toHaveLength(1)
    await act(async () => recipesView.querySelector<HTMLButtonElement>('[data-slot="experiment-recipe-arch-btn"]')!.click())
    expect(onOpenArch).toHaveBeenCalledWith('fig-arch-1')
  })

  it('contains zero hardcoded hex/rgb/rgba colors or bare :root rules in client source files', () => {
    const files = [
      resolve(import.meta.dirname, '../src/client/experiment-library-helpers.ts'),
      resolve(import.meta.dirname, '../src/client/registry/blocks/agent-ui/research-workbench/experiment-library-panel.tsx'),
    ]
    for (const file of files) {
      const src = readFileSync(file, 'utf8')
      expect(src).not.toMatch(/#[0-9a-fA-F]{3,8}\b/)
      expect(src).not.toMatch(/\brgba?\s*\(/i)
      expect(src).not.toMatch(/(?:^|\s):root\s*\{/m)
    }
  })
})
