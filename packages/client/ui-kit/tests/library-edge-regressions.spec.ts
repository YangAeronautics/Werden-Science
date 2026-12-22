// @vitest-environment jsdom
import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { ExperimentLibraryPanel } from '../src/client/experiment-library-panel.tsx'
import { ResearchFigureLightbox } from '../src/client/registry/blocks/agent-ui/research-workbench/figure-lightbox.tsx'
import { ResearchLibrary } from '../src/client/registry/blocks/agent-ui/research-workbench/research-library.tsx'
import type {
  ResearchExperimentEntry,
  ResearchMaterial,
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

function makeExp(
  id: string,
  dataset: string,
  metricName: string,
  value: number,
  direction: 'higher_better' | 'lower_better' | 'neutral' = 'lower_better',
  tags: string[] = ['tagA'],
): ResearchExperimentEntry {
  return {
    entryId: id,
    paperId: `p-${id}`,
    paperTitle: `Paper ${id}`,
    parseId: 'parse-1',
    sentenceId: `sent-${id}`,
    sentenceQuote: `Quote for ${id}`,
    page: 1,
    documentChecksum: 'abc',
    provenanceStatus: 'live',
    publishedYm: '2025-01',
    updatedAt: 1000,
    taskDomain: '3DGS-SLAM',
    methodName: `Method-${id}`,
    dataset,
    setting: 'RGB-D',
    metrics: [{ metricName, value, unit: 'cm', direction }],
    tags,
    conclusionZh: `Conclusion ${id}`,
  }
}

describe('Gate 2 regression probes for Experiment & Figure Libraries', () => {
  it('syncs inline Ours dataset & metric when experiments transition from [] to populated', async () => {
    const el = document.createElement('div')
    document.body.appendChild(el)
    const root = createRoot(el)
    roots.push({ root, el })

    await act(async () => {
      root.render(React.createElement(ExperimentLibraryPanel, { experiments: [] }))
    })
    await act(async () => {
      el.querySelector<HTMLButtonElement>('[data-slot="experiment-ours-toggle"]')!.click()
    })
    await act(async () => {
      root.render(
        React.createElement(ExperimentLibraryPanel, {
          experiments: [makeExp('e1', 'Replica [Room+0]', 'ATE RMSE', 0.42, 'lower_better')],
        }),
      )
    })

    expect(el.querySelector<HTMLInputElement>('input[aria-label="对比数据集"]')!.value).toBe('Replica [Room+0]')
    expect(el.querySelector<HTMLInputElement>('input[aria-label="对比指标名"]')!.value).toBe('ATE RMSE')
  })

  it('switches cleanly between cross-paper compare and method recipes views and updates inline Ours dataset', async () => {
    const el = document.createElement('div')
    document.body.appendChild(el)
    const root = createRoot(el)
    roots.push({ root, el })

    await act(async () => {
      root.render(
        React.createElement(ExperimentLibraryPanel, {
          experiments: [
            makeExp('e1', 'Replica', 'ATE RMSE', 0.42, 'lower_better'),
            makeExp('e2', 'TUM RGB-D', 'ATE RMSE', 1.2, 'lower_better'),
          ],
        }),
      )
    })
    expect(el.querySelectorAll('[data-slot="experiment-compare-row"]').length).toBe(2)
    await act(async () => {
      el.querySelector<HTMLButtonElement>('[data-slot="experiment-ours-toggle"]')!.click()
    })
    const dsInput = el.querySelector<HTMLInputElement>('input[aria-label="对比数据集"]')!
    await act(async () => setInputValue(dsInput, 'TUM RGB-D'))
    expect(dsInput.value).toBe('TUM RGB-D')

    await act(async () => {
      el.querySelector<HTMLButtonElement>('[data-experiment-view="recipes"]')!.click()
    })
    expect(el.querySelector('[data-experiment-view="recipes"]')?.getAttribute('aria-selected')).toBe('true')
  })

  it('renders both cross-paper compare rows and allows filtering and resetting dataset filters', async () => {
    const el = document.createElement('div')
    document.body.appendChild(el)
    const root = createRoot(el)
    roots.push({ root, el })

    await act(async () => {
      root.render(
        React.createElement(ExperimentLibraryPanel, {
          experiments: [
            makeExp('e1', 'Replica', 'ATE', 0.5, 'lower_better', ['onlyTag']),
            makeExp('e2', 'TUM', 'ATE', 0.8, 'lower_better', ['otherTag']),
          ],
        }),
      )
    })
    expect(el.querySelectorAll('[data-slot="experiment-compare-row"]').length).toBe(2)
    const dsSel = el.querySelector<HTMLSelectElement>('select[aria-label="按数据集筛选"]')!
    await act(async () => {
      dsSel.value = 'Replica'
      dsSel.dispatchEvent(new Event('change', { bubbles: true }))
    })
    expect(el.querySelectorAll('[data-slot="experiment-compare-row"]').length).toBe(1)
    await act(async () => {
      dsSel.value = 'all'
      dsSel.dispatchEvent(new Event('change', { bubbles: true }))
    })
    expect(el.querySelectorAll('[data-slot="experiment-compare-row"]').length).toBe(2)
  })

  it('resets TableNotesSection language to Chinese and falls back to notesZh when switching figures', async () => {
    const mat1: ResearchMaterial = {
      id: 'tbl-1',
      title: 'Table 1',
      kind: 'table',
      caption: 'Table 1 caption',
      captionZh: '表1中文',
      topicId: 't1',
      tableNotes: { notesOriginal: 'English notes for table 1.', notesZh: '表1中文注脚。' },
    }
    const mat2: ResearchMaterial = {
      id: 'tbl-2',
      title: 'Table 2',
      kind: 'table',
      caption: 'Table 2 caption',
      captionZh: '表2中文',
      topicId: 't1',
      tableNotes: { notesOriginal: '', notesZh: '表2仅中文注脚。' },
    }
    const el = document.createElement('div')
    document.body.appendChild(el)
    const root = createRoot(el)
    roots.push({ root, el })

    function Host() {
      const [cur, setCur] = React.useState<ResearchMaterial>(mat1)
      return React.createElement(ResearchFigureLightbox, {
        material: cur,
        allMaterials: [mat1, mat2],
        glossaryTerms: [],
        renderPreview: () => React.createElement('div', null, 'preview'),
        onSelectMaterial: setCur,
        onClose: () => undefined,
        onOpenOrigin: () => undefined,
      })
    }

    await act(async () => root.render(React.createElement(Host)))
    await act(async () => el.querySelector<HTMLButtonElement>('[data-notes-lang-btn="en"]')!.click())
    await act(async () => {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }))
    })
    expect(el.querySelector('[data-slot="figure-table-notes"]')?.textContent).toContain('表2仅中文注脚')
  })

  it('attributes in-flight async QA responses to the originating materialId on figure switch', async () => {
    let resolveAsk!: (v: string) => void
    const askPromise = new Promise<string>((r) => {
      resolveAsk = r
    })
    const mat1: ResearchMaterial = { id: 'fig-1', title: 'Fig 1', kind: 'figure', caption: 'c1', captionZh: '图1', topicId: 't1' }
    const mat2: ResearchMaterial = { id: 'fig-2', title: 'Fig 2', kind: 'figure', caption: 'c2', captionZh: '图2', topicId: 't1' }
    const distilledCalls: Array<{ id: string; payload: unknown }> = []

    const el = document.createElement('div')
    document.body.appendChild(el)
    const root = createRoot(el)
    roots.push({ root, el })

    function Host() {
      const [cur, setCur] = React.useState<ResearchMaterial>(mat1)
      return React.createElement(ResearchFigureLightbox, {
        material: cur,
        allMaterials: [mat1, mat2],
        glossaryTerms: [],
        renderPreview: () => React.createElement('div', null, 'preview'),
        onSelectMaterial: setCur,
        onClose: () => undefined,
        onOpenOrigin: () => undefined,
        onAskMaterialQuestion: () => askPromise,
        onDistillMaterialQa: (id, payload) => {
          distilledCalls.push({ id, payload })
        },
      })
    }

    await act(async () => root.render(React.createElement(Host)))
    await act(async () => setInputValue(el.querySelector<HTMLInputElement>('[data-slot="figure-qa-input"]')!, 'Question about Fig 1'))
    await act(async () => el.querySelector<HTMLButtonElement>('[data-slot="figure-qa-send"]')!.click())
    await act(async () => {
      el.querySelector<HTMLElement>('[data-slot="figure-canvas-viewport"]')!.dispatchEvent(
        new WheelEvent('wheel', { deltaY: 120, bubbles: true, cancelable: true }),
      )
    })
    await act(async () => {
      resolveAsk('Answer for Fig 1')
      await Promise.resolve()
    })
    await act(async () => el.querySelector<HTMLButtonElement>('[data-slot="figure-lightbox-close"]')!.click())
    expect(distilledCalls.length).toBeGreaterThan(0)
    expect(distilledCalls.every((c) => c.id === 'fig-1')).toBe(true)
  })

  it('prunes removed material IDs from the compare tab count', async () => {
    const m1: ResearchMaterial = { id: 'm1', title: 'M1', kind: 'figure', figureTaxonomy: 'architecture', caption: 'c1', topicId: 't1' }
    const m2: ResearchMaterial = { id: 'm2', title: 'M2', kind: 'figure', figureTaxonomy: 'architecture', caption: 'c2', topicId: 't1' }
    const el = document.createElement('div')
    document.body.appendChild(el)
    const root = createRoot(el)
    roots.push({ root, el })

    await act(async () => {
      root.render(
        React.createElement(ResearchLibrary, {
          view: 'materials',
          materials: [m1, m2],
          retrieval: { mode: 'keyword', degraded: false },
          onOpenMaterial: () => undefined,
        }),
      )
    })
    await act(async () => el.querySelector<HTMLButtonElement>('[data-compare-check="m1"]')!.click())
    await act(async () => el.querySelector<HTMLButtonElement>('[data-compare-check="m2"]')!.click())
    await act(async () => {
      root.render(
        React.createElement(ResearchLibrary, {
          view: 'materials',
          materials: [m1],
          retrieval: { mode: 'keyword', degraded: false },
          onOpenMaterial: () => undefined,
        }),
      )
    })
    expect(el.querySelector('[data-gallery-view="compare"]')?.textContent).toContain('1')
  })
})
