// @vitest-environment jsdom
import { act } from 'react'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { mountResearchSurface, type MountedResearchSurface } from '../src/client/research-surface.tsx'
import { DEMO_EXPERIMENTS, DEMO_TEXT_MATERIALS } from './fixtures/research-sample.ts'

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
  Object.defineProperty(HTMLElement.prototype, 'scrollTo', { configurable: true, value: () => undefined })
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
})

beforeEach(() => {
  vi.stubGlobal('ResizeObserver', ResizeObserverStub)
})

const mounted: Array<{ surface: MountedResearchSurface; sidebar: HTMLElement; stage: HTMLElement }> = []

afterEach(async () => {
  while (mounted.length > 0) {
    const entry = mounted.pop()!
    await act(async () => entry.surface.unmount())
    entry.sidebar.remove()
    entry.stage.remove()
  }
  vi.restoreAllMocks()
})

async function openPaperSentences(button: HTMLElement) {
  await act(async () => {
    button.click()
    await new Promise(resolve => setTimeout(resolve, 550))
  })
  await act(async () => {
    await Promise.resolve()
  })
}

function setInputValue(el: HTMLInputElement | HTMLTextAreaElement, value: string) {
  const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype
  Object.getOwnPropertyDescriptor(proto, 'value')?.set?.call(el, value)
  el.dispatchEvent(new Event('input', { bubbles: true }))
  el.dispatchEvent(new Event('change', { bubbles: true }))
}

describe('R2 Text Library Reader/Writing & R3 Concise Experiment Library', () => {
  it('opens PaperReaderPanel with dashed underlines, opens SentenceDetailView defaulting to 原句, and supports non-clobbering writing recall', async () => {
    const apiCalls: Array<{ method: string; route: string }> = []
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (url, init) => {
      const route = String(url).replace('/werden/api/', '')
      const method = init?.method ?? 'GET'
      apiCalls.push({ method, route })
      if (route === 'models') return Response.json({ groups: [], routableProviders: [], default: null })
      if (route === 'sessions') return Response.json([])
      if (route === 'papers/p-ready/reader') {
        return Response.json({
          paper: { id: 'p-ready', title: 'Waverider Aerothermodynamics', authors: 'Zhang et al.', venue: 'AIAA', year: 2024, stage: 'ready', topicIds: ['t1'] },
          stage: 'ready',
          parseId: 'parse-1',
          documentChecksum: 'abc123def4567890',
          blocks: [{ blockId: 'b1', page: 4, kind: 'paragraph', text: 'Blunted leading edges reduce peak heat flux by 42%. Other details follow.' }],
          sentences: [{
            sentenceId: 'sent-1',
            paperId: 'p-ready',
            parseId: 'parse-1',
            documentChecksum: 'abc123def4567890',
            blockId: 'b1',
            page: 4,
            rects: null,
            charStart: 0,
            charEnd: 49,
            originalText: 'Blunted leading edges reduce peak heat flux by 42%.',
            mappingMethod: 'intl-segmenter',
          }],
          textMaterials: [{
            entryId: 'tm-1',
            paperId: 'p-ready',
            paperTitle: 'Waverider Aerothermodynamics',
            parseId: 'parse-1',
            sentenceId: 'sent-1',
            documentChecksum: 'abc123def4567890',
            originalText: 'Blunted leading edges reduce peak heat flux by 42%.',
            zhTranslation: '钝化前缘使峰值热流降低 42%。',
            sectionTag: 'Results',
            intentTag: '实验涨点归因',
            topicTags: ['前缘钝化', '峰值热流'],
            page: 4,
            rects: null,
            provenanceStatus: 'live',
            createdAt: 1,
            updatedAt: 1,
          }],
        })
      }
      if (route === 'papers/p-unparsed/reader') {
        return Response.json({
          paper: { id: 'p-unparsed', title: 'Pending PDF', authors: 'Li', venue: 'ARXIV', year: 2025, stage: 'needs-parse', topicIds: ['t1'] },
          stage: 'needs-parse',
          parseId: null,
          documentChecksum: null,
          blocks: [],
          sentences: [],
          textMaterials: [],
        })
      }
      if (route === 'papers/p-ready/text-materials/curate') {
        return Response.json({ entries: [] })
      }
      if (route === 'writing/recall') {
        return Response.json({
          sentenceProvenance: [{
            index: 0,
            draftSentence: 'Blunting lowers heating.',
            matchedEntries: [{
              entryId: 'tm-1',
              paperId: 'p-ready',
              paperTitle: 'Waverider Aerothermodynamics',
              parseId: 'parse-1',
              sentenceId: 'sent-1',
              documentChecksum: 'abc123def4567890',
              originalText: 'Blunted leading edges reduce peak heat flux by 42%.',
              zhTranslation: '钝化前缘使峰值热流降低 42%。',
              sectionTag: 'Results',
              intentTag: '实验涨点归因',
              topicTags: ['前缘钝化', '峰值热流'],
              page: 4,
              rects: null,
              provenanceStatus: 'live',
              createdAt: 1,
              updatedAt: 1,
            }],
          }],
        })
      }
      return Response.json({})
    })

    try {
      const sidebar = document.createElement('div')
      const stage = document.createElement('div')
      document.body.append(sidebar, stage)
      let surface!: MountedResearchSurface
      await act(async () => {
        surface = mountResearchSurface({
          sidebar,
          stage,
          colorMode: 'light',
          onExit: () => undefined,
          data: {
            topics: [{ id: 't1', title: '前缘热防护', summary: '', nodes: [] }],
            papers: [
              { id: 'p-ready', title: 'Waverider Aerothermodynamics', authors: 'Zhang et al.', venue: 'AIAA', year: 2024, stage: 'ready', topicIds: ['t1'] },
              { id: 'p-unparsed', title: 'Pending PDF', authors: 'Li', venue: 'ARXIV', year: 2025, stage: 'needs-parse', topicIds: ['t1'] },
            ],
            materials: [],
            retrieval: { mode: 'keyword', degraded: true, reason: '本地检索' },
          },
        })
      })
      mounted.push({ surface, sidebar, stage })

      const libNav = [...sidebar.querySelectorAll<HTMLButtonElement>('[data-slot="research-sidebar-item"]')].find(b => b.textContent?.includes('素材库'))!
      await act(async () => libNav.click())

      const papersTab = [...stage.querySelectorAll<HTMLButtonElement>('[data-slot="research-view-pill"] button')].find(b => b.textContent?.trim() === '论文库')!
      await act(async () => papersTab.click())

      // Click unparsed paper -> honest degraded guidance
      const paperBtns = stage.querySelectorAll<HTMLElement>('[data-slot="paper-table-row"]')
      await openPaperSentences(paperBtns[1]!)
      expect(stage.querySelector('[data-slot="paper-reader-degraded"]')?.textContent).toContain('尚未完成解析')
      await act(async () => stage.querySelector<HTMLButtonElement>('[data-slot="paper-reader-back"]')!.click())

      // Click ready paper -> dashed underline sentence -> SentenceDetailView defaulting to 原句
      await openPaperSentences(stage.querySelectorAll<HTMLElement>('[data-slot="paper-table-row"]')[0]!)
      const curatedSent = stage.querySelector<HTMLButtonElement>('[data-slot="paper-reader-curated-sentence"]')!
      expect(curatedSent.className).toContain('border-dashed')
      await act(async () => curatedSent.click())

      const card = stage.querySelector('[data-slot="sentence-detail-card"]')!
      expect(card.getAttribute('data-active-lang')).toBe('en')
      expect(stage.querySelector('[data-sentence-lang-btn="en"]')?.getAttribute('aria-pressed')).toBe('true')
      expect(stage.querySelector('[data-slot="sentence-detail-original"]')?.textContent).toContain('reduce peak heat flux by 42%')
      expect(card.textContent).toContain('实验涨点归因')
      expect(card.textContent).toContain('P.4 · 0–49')

      // Switch to 中文 capsule
      await act(async () => stage.querySelector<HTMLButtonElement>('[data-sentence-lang-btn="zh"]')!.click())
      expect(stage.querySelector('[data-slot="sentence-detail-zh"]')?.textContent).toContain('钝化前缘使峰值热流降低 42%')

      // Curate button triggers POST /papers/:id/text-materials/curate
      await act(async () => stage.querySelector<HTMLButtonElement>('[data-slot="paper-reader-curate"]')!.click())
      expect(apiCalls.some(c => c.method === 'POST' && c.route === 'papers/p-ready/text-materials/curate')).toBe(true)

      // Open WritingProvenancePanel and verify clicking draft sentence updates reference pane without clobbering draft editor
      await act(async () => stage.querySelector<HTMLButtonElement>('[data-slot="library-open-writing"]')!.click())
      const draftInput = stage.querySelector<HTMLTextAreaElement>('[data-slot="writing-draft-input"]')!
      await act(async () => setInputValue(draftInput, 'Blunting lowers heating.'))
      await act(async () => stage.querySelector<HTMLButtonElement>('[data-slot="writing-draft-sentence"]')!.click())
      await act(async () => { await Promise.resolve() })
      expect(stage.querySelector('[data-slot="writing-draft-input"]')).not.toBeNull()
      expect(stage.querySelector('[data-slot="writing-reference-pane"]')?.textContent).toContain('reduce peak heat flux by 42%')
      expect(stage.querySelector('[data-slot="writing-reference-pane"] [data-sentence-lang-btn="en"]')?.getAttribute('aria-pressed')).toBe('true')
    } finally {
      fetchSpy.mockRestore()
    }
  })

  it('renders ExperimentLibraryPanel with 3 concise views (总览, 查指标, 做对比), provenance pill, quick-add and baseline compare', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (url, init) => {
      const route = String(url)
      const method = init?.method ?? 'GET'
      const body = init?.body ? JSON.parse(String(init.body)) as {
        methodName?: string
        dataset?: string
        myMetrics?: { metricName: string; value: number; direction?: string }[]
        sourceCitation?: string
        sentenceQuote?: string
        publishedYm?: string
        taskDomain?: string
        setting?: string
        metrics?: unknown
        tags?: unknown
        conclusionZh?: string
      } : {}
      if (route.endsWith('/experiments') && method === 'POST') {
        return Response.json({
          entryId: 'exp-new',
          paperId: '',
          paperTitle: body.sourceCitation ?? '',
          parseId: '',
          sentenceId: '',
          sentenceQuote: body.sentenceQuote ?? '',
          page: null,
          documentChecksum: '',
          provenanceStatus: 'unanchored',
          publishedYm: body.publishedYm ?? '2026-01',
          updatedAt: 1,
          taskDomain: body.taskDomain ?? 'General',
          methodName: body.methodName ?? '',
          dataset: body.dataset ?? '',
          setting: body.setting ?? '',
          metrics: body.metrics ?? [],
          tags: body.tags ?? [],
          conclusionZh: body.conclusionZh ?? '',
        })
      }
      if (route.includes('experiments/compare')) {
        const mine = body.myMetrics?.[0]
        const baseline = 5
        const delta = mine ? Number((mine.value - baseline).toFixed(4)) : 0
        return Response.json({
          rows: [{
            entryId: 'baseline',
            paperId: 'p',
            paperTitle: 'baseline',
            methodName: 'SLE-Baseline',
            dataset: body.dataset ?? '',
            setting: '',
            publishedYm: '2023-09',
            sentenceId: 's',
            sentenceQuote: 'sharp edge',
            page: 7,
            provenanceStatus: 'anchored',
            metrics: [],
            deltas: [{
              metricName: mine?.metricName ?? 'L/D',
              myValue: mine?.value ?? baseline,
              baselineValue: baseline,
              delta,
              formattedDelta: delta === 0 ? '0' : String(delta),
              direction: mine?.direction ?? 'higher_better',
              outcome: delta === 0 ? 'tie' : 'win',
              badge: delta === 0 ? '—' : '↑',
            }],
          }],
        })
      }
      return Response.json({})
    })
    const sidebar = document.createElement('div')
    const stage = document.createElement('div')
    document.body.append(sidebar, stage)
    let surface!: MountedResearchSurface
    await act(async () => {
      surface = mountResearchSurface({
        sidebar,
        stage,
        colorMode: 'light',
        onExit: () => undefined,
        data: { experiments: DEMO_EXPERIMENTS, textMaterials: DEMO_TEXT_MATERIALS },
      })
    })
    mounted.push({ surface, sidebar, stage })

    const libNav = [...sidebar.querySelectorAll<HTMLButtonElement>('[data-slot="research-sidebar-item"]')].find(b => b.textContent?.includes('素材库'))!
    await act(async () => libNav.click())

    const expTab = [...stage.querySelectorAll<HTMLButtonElement>('[data-slot="research-view-pill"] button')].find(b => b.textContent?.trim() === '实验指标')!
    await act(async () => expTab.click())

    const subLabels = [...stage.querySelectorAll('[data-experiment-view]')].map(b => b.textContent?.trim())
    expect(subLabels).toEqual(['跨论文对比', '方法配方'])
    expect(stage.querySelector('[data-slot="experiment-compare-view"]')?.textContent).toContain('Mach 6 Blowdown Tunnel')

    // Click metric cell -> opens cell detail drawer -> provenance button opens SentenceDetailView defaulting to 原句
    const metricCells = [...stage.querySelectorAll<HTMLButtonElement>('[data-slot="experiment-metric-cell"]')]
    expect(metricCells.length).toBeGreaterThanOrEqual(2)
    await act(async () => metricCells[0]!.click())
    expect(stage.querySelector('[data-slot="experiment-cell-drawer"]')).not.toBeNull()
    await act(async () => stage.querySelector<HTMLButtonElement>('[data-slot="experiment-provenance-btn"]')!.click())
    expect(stage.querySelector('[data-slot="sentence-detail-card"]')?.getAttribute('data-active-lang')).toBe('en')
    const firstQuote = stage.querySelector('[data-slot="sentence-detail-original"]')?.textContent

    // Clicking a 2nd metric cell's provenance button updates SentenceDetailView instead of staying stuck on the 1st
    await act(async () => metricCells[metricCells.length - 1]!.click())
    await act(async () => stage.querySelector<HTMLButtonElement>('[data-slot="experiment-provenance-btn"]')!.click())
    const secondQuote = stage.querySelector('[data-slot="sentence-detail-original"]')?.textContent
    expect(firstQuote).not.toBe(secondQuote)
    expect(`${firstQuote ?? ''} ${secondQuote ?? ''}`).toContain('38% to 45%')
    expect(`${firstQuote ?? ''} ${secondQuote ?? ''}`).toContain('Sharp leading-edge baseline')

    // Quick-add inline drawer
    await act(async () => stage.querySelector<HTMLButtonElement>('[data-slot="experiment-quick-add-toggle"]')!.click())
    const drawer = stage.querySelector('[data-slot="experiment-quick-add-drawer"]')!
    await act(async () => {
      setInputValue(drawer.querySelector<HTMLInputElement>('input[aria-label="方法名"]')!, 'BLE-3mm')
      setInputValue(drawer.querySelector<HTMLInputElement>('input[aria-label="数据集"]')!, 'Mach 6 Blowdown Tunnel')
      setInputValue(drawer.querySelector<HTMLInputElement>('input[aria-label="指标名"]')!, 'L/D')
      setInputValue(drawer.querySelector<HTMLInputElement>('input[aria-label="指标数值"]')!, '4.8')
      setInputValue(drawer.querySelector<HTMLInputElement>('input[aria-label="原文结果依据句子"]')!, 'BLE-3mm attains 4.8 L/D.')
    })
    await act(async () => drawer.querySelector<HTMLButtonElement>('[data-slot="experiment-quick-add-submit"]')!.click())
    expect(stage.textContent).toContain('BLE-3mm')

    // Inline Ours bar runs comparison & supports copy summary
    await act(async () => stage.querySelector<HTMLButtonElement>('[data-slot="experiment-ours-toggle"]')!.click())
    const oursBar = stage.querySelector('[data-slot="experiment-ours-bar"]')!
    await act(async () => {
      setInputValue(oursBar.querySelector<HTMLInputElement>('input[aria-label="对比数据集"]')!, 'Mach 6 Blowdown Tunnel')
      setInputValue(oursBar.querySelector<HTMLInputElement>('input[aria-label="对比指标名"]')!, 'L/D')
      setInputValue(oursBar.querySelector<HTMLInputElement>('input[aria-label="我的数值"]')!, '5.2')
    })
    await act(async () => oursBar.querySelector<HTMLButtonElement>('[data-slot="experiment-compare-run"]')!.click())
    expect(stage.querySelectorAll('[data-slot="experiment-compare-row"]').length).toBeGreaterThanOrEqual(1)
    expect(stage.querySelector('[data-slot="experiment-compare-copy"]')).not.toBeNull()
    fetchSpy.mockRestore()
  })

  it('preserves decimals and abbreviations in PaperReaderPanel & WritingProvenancePanel, updates SentenceDetailView across clicks, and surfaces async errors', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (url, init) => {
      const route = String(url).replace('/werden/api/', '')
      const method = init?.method ?? 'GET'
      if (route === 'models') return Response.json({ groups: [], routableProviders: [], default: null })
      if (route === 'sessions') return Response.json([])
      if (route === 'papers/p-sci/reader') {
        return Response.json({
          paper: { id: 'p-sci', title: 'Decimal & Abbr Paper', authors: 'Smith et al.', venue: 'ICML', year: 2025, stage: 'ready', topicIds: ['t1'] },
          stage: 'ready',
          parseId: 'parse-sci',
          documentChecksum: 'chk-sci-001',
          blocks: [{
            blockId: 'b-sci',
            page: 3,
            kind: 'paragraph',
            text: 'Increasing radius from 0.5 mm to 3.0 mm lowers flux. Smith et al. achieved 94.2% accuracy in Fig. 1.',
          }],
          sentences: [
            {
              sentenceId: 's-sci-1',
              paperId: 'p-sci',
              parseId: 'parse-sci',
              documentChecksum: 'chk-sci-001',
              blockId: 'b-sci',
              page: 3,
              rects: null,
              charStart: 0,
              charEnd: 52,
              originalText: 'Increasing radius from 0.5 mm to 3.0 mm lowers flux.',
              mappingMethod: 'intl-segmenter',
            },
            {
              sentenceId: 's-sci-2',
              paperId: 'p-sci',
              parseId: 'parse-sci',
              documentChecksum: 'chk-sci-001',
              blockId: 'b-sci',
              page: 3,
              rects: null,
              charStart: 53,
              charEnd: 102,
              originalText: 'Smith et al. achieved 94.2% accuracy in Fig. 1.',
              mappingMethod: 'intl-segmenter',
            },
          ],
          textMaterials: [
            {
              entryId: 'tm-sci-1',
              paperId: 'p-sci',
              paperTitle: 'Decimal & Abbr Paper',
              parseId: 'parse-sci',
              sentenceId: 's-sci-1',
              documentChecksum: 'chk-sci-001',
              originalText: 'Increasing radius from 0.5 mm to 3.0 mm lowers flux.',
              zhTranslation: '将半径从 0.5 mm 增至 3.0 mm 可降低热流。',
              sectionTag: 'Results',
              intentTag: '实验涨点归因',
              topicTags: ['前缘钝化', '热流'],
              page: 3,
              rects: null,
              provenanceStatus: 'live',
              createdAt: 1,
              updatedAt: 1,
            },
            {
              entryId: 'tm-sci-2',
              paperId: 'p-sci',
              paperTitle: 'Decimal & Abbr Paper',
              parseId: 'parse-sci',
              sentenceId: 's-sci-2',
              documentChecksum: 'chk-sci-001',
              originalText: 'Smith et al. achieved 94.2% accuracy in Fig. 1.',
              zhTranslation: 'Smith 等人在图 1 中取得 94.2% 的准确率。',
              sectionTag: 'Results',
              intentTag: '实验涨点归因',
              topicTags: ['准确率', '基准对比'],
              page: 3,
              rects: null,
              provenanceStatus: 'live',
              createdAt: 1,
              updatedAt: 1,
            },
          ],
        })
      }
      if (route === 'experiments' && method === 'POST') {
        return Response.json({ code: 'EXPERIMENT_INVALID', message: '后端校验失败：指标格式非法' }, { status: 400 })
      }
      if (route === 'writing/recall' && method === 'POST') {
        return Response.json({ code: 'TEXT_TAG_INVALID', message: '召回接口返回错误' }, { status: 400 })
      }
      return Response.json({})
    })

    try {
      const sidebar = document.createElement('div')
      const stage = document.createElement('div')
      document.body.append(sidebar, stage)
      let surface!: MountedResearchSurface
      await act(async () => {
        surface = mountResearchSurface({
          sidebar,
          stage,
          colorMode: 'light',
          onExit: () => undefined,
          data: {
            topics: [{ id: 't1', title: '高精度基准', summary: '', nodes: [] }],
            papers: [{ id: 'p-sci', title: 'Decimal & Abbr Paper', authors: 'Smith et al.', venue: 'ICML', year: 2025, stage: 'ready', topicIds: ['t1'] }],
            materials: [],
            retrieval: { mode: 'keyword', degraded: true, reason: '本地检索' },
          },
        })
      })
      mounted.push({ surface, sidebar, stage })

      const libNav = [...sidebar.querySelectorAll<HTMLButtonElement>('[data-slot="research-sidebar-item"]')].find(b => b.textContent?.includes('素材库'))!
      await act(async () => libNav.click())

      const papersTab = [...stage.querySelectorAll<HTMLButtonElement>('[data-slot="research-view-pill"] button')].find(b => b.textContent?.trim() === '论文库')!
      await act(async () => papersTab.click())

      // Single 导入文献 button in 论文库
      expect(stage.querySelectorAll('[data-slot="research-library-import"]')).toHaveLength(1)

      // Open paper reader and verify both decimal/abbr sentences have dashed underlines & update SentenceDetailView sequentially
      await openPaperSentences(stage.querySelector<HTMLElement>('[data-slot="paper-table-row"]')!)
      const curated = [...stage.querySelectorAll<HTMLButtonElement>('[data-slot="paper-reader-curated-sentence"]')]
      expect(curated.map(c => c.textContent)).toEqual([
        'Increasing radius from 0.5 mm to 3.0 mm lowers flux.',
        'Smith et al. achieved 94.2% accuracy in Fig. 1.',
      ])
      await act(async () => curated[0]!.click())
      expect(stage.querySelector('[data-slot="sentence-detail-original"]')?.textContent).toContain('0.5 mm to 3.0 mm')
      await act(async () => curated[1]!.click())
      expect(stage.querySelector('[data-slot="sentence-detail-original"]')?.textContent).toContain('Smith et al. achieved 94.2% accuracy in Fig. 1.')

      // Experiment quick-add surfaces async validation error instead of unhandled rejection
      const expTab = [...stage.querySelectorAll<HTMLButtonElement>('[data-slot="research-view-pill"] button')].find(b => b.textContent?.trim() === '实验指标')!
      await act(async () => expTab.click())
      await act(async () => stage.querySelector<HTMLButtonElement>('[data-slot="experiment-quick-add-toggle"]')!.click())
      const drawer = stage.querySelector('[data-slot="experiment-quick-add-drawer"]')!
      await act(async () => {
        setInputValue(drawer.querySelector<HTMLInputElement>('input[aria-label="方法名"]')!, 'BadMethod')
        setInputValue(drawer.querySelector<HTMLInputElement>('input[aria-label="数据集"]')!, 'Replica')
        setInputValue(drawer.querySelector<HTMLInputElement>('input[aria-label="指标数值"]')!, '12.3')
        setInputValue(drawer.querySelector<HTMLInputElement>('input[aria-label="原文结果依据句子"]')!, 'BadMethod quote.')
      })
      await act(async () => drawer.querySelector<HTMLButtonElement>('[data-slot="experiment-quick-add-submit"]')!.click())
      expect(drawer.querySelector('[role="alert"]')?.textContent).toContain('后端校验失败')

      // WritingProvenancePanel keeps "Smith et al. achieved 94.2% accuracy." as 1 intact sentence & surfaces async error
      await act(async () => stage.querySelector<HTMLButtonElement>('[data-slot="library-open-writing"]')!.click())
      const draftInput = stage.querySelector<HTMLTextAreaElement>('[data-slot="writing-draft-input"]')!
      await act(async () => setInputValue(draftInput, 'Smith et al. achieved 94.2% accuracy.'))
      const draftButtons = [...stage.querySelectorAll<HTMLButtonElement>('[data-slot="writing-draft-sentence"]')]
      expect(draftButtons.map(b => b.textContent)).toEqual(['Smith et al. achieved 94.2% accuracy.'])
      await act(async () => draftButtons[0]!.click())
      await act(async () => { await Promise.resolve() })
      expect(stage.querySelector('[data-slot="writing-status-msg"]')?.textContent).toContain('召回接口返回错误')
    } finally {
      fetchSpy.mockRestore()
    }
  })

  it('supports polished Experiment Library UX: no duplicate ++, landscape quick jumps, filter reset/empty state, tag +/×, compareDataset sync & provenance without colored dots', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (url, init) => {
      const route = String(url)
      if (route.endsWith('/experiments/compare')) {
        const { dataset } = JSON.parse(String(init?.body))
        return Response.json({ rows: DEMO_EXPERIMENTS.filter(e => e.dataset === dataset).map(e => ({ ...e, deltas: [] })) })
      }
      if (route.includes('/experiments/') && init?.method === 'PATCH') {
        const entry = DEMO_EXPERIMENTS.find(e => route.endsWith('/' + e.entryId))
        return Response.json({ ...entry, ...JSON.parse(String(init.body)) })
      }
      return Response.json({})
    })
    const sidebar = document.createElement('div')
    const stage = document.createElement('div')
    document.body.append(sidebar, stage)
    let surface!: MountedResearchSurface
    await act(async () => {
      surface = mountResearchSurface({
        sidebar,
        stage,
        colorMode: 'light',
        data: { experiments: DEMO_EXPERIMENTS, textMaterials: DEMO_TEXT_MATERIALS },
        onExit: () => undefined,
      })
    })
    mounted.push({ surface, sidebar, stage })

    const libNav = [...sidebar.querySelectorAll<HTMLButtonElement>('[data-slot="research-sidebar-item"]')].find(b => b.textContent?.includes('素材库'))!
    await act(async () => libNav.click())

    const expTab = [...stage.querySelectorAll<HTMLButtonElement>('[data-slot="research-view-pill"] button')].find(b => b.textContent?.trim() === '实验指标')!
    await act(async () => expTab.click())

    // No duplicate '++' or '+ +' on quick-add button, and degraded banner is hidden in experiments view
    const quickToggle = stage.querySelector<HTMLButtonElement>('[data-slot="experiment-quick-add-toggle"]')!
    expect(quickToggle.textContent?.trim()).toBe('快速录入')
    expect(quickToggle.textContent).not.toContain('+')
    expect(stage.querySelector('[data-slot="research-library-degraded"]')).toBeNull()

    // Zero-match filter shows empty state + clear filter button
    const expPanel = stage.querySelector('[data-slot="experiment-library-panel"]')!
    expect(expPanel.getAttribute('data-subview')).toBe('compare')
    const searchInput = stage.querySelector<HTMLInputElement>('[data-slot="experiment-compare-view"] input[type="search"]')!
    await act(async () => setInputValue(searchInput, '__no_such_experiment_xyz__'))
    expect(stage.querySelectorAll('[data-slot="experiment-compare-row"]')).toHaveLength(0)
    expect(stage.querySelector('[data-slot="experiment-compare-view"]')?.textContent).toContain('当前筛选条件无匹配记录')
    const clearEmptyBtn = stage.querySelector<HTMLButtonElement>('[data-slot="experiment-filters-reset"]')!
    await act(async () => clearEmptyBtn.click())
    expect(stage.querySelectorAll('[data-slot="experiment-compare-row"]').length).toBeGreaterThanOrEqual(2)

    // Click method name -> jumps to 方法配方; switch back -> cell drawer provenance opens SentenceDetailView without colored dots
    await act(async () => stage.querySelector<HTMLButtonElement>('[data-slot="experiment-row-method-btn"]')!.click())
    expect(expPanel.getAttribute('data-subview')).toBe('recipes')
    expect(stage.querySelectorAll('[data-slot="experiment-recipe-card"]').length).toBeGreaterThanOrEqual(2)

    await act(async () => stage.querySelector<HTMLButtonElement>('[data-experiment-view="compare"]')!.click())
    await act(async () => stage.querySelector<HTMLButtonElement>('[data-slot="experiment-metric-cell"]')!.click())
    await act(async () => stage.querySelector<HTMLButtonElement>('[data-slot="experiment-provenance-btn"]')!.click())
    const sentenceCard = stage.querySelector('[data-slot="sentence-detail-card"]')!
    expect(sentenceCard).not.toBeNull()
    expect(sentenceCard.getAttribute('data-active-lang')).toBe('en')
    const colorDots = [...stage.querySelectorAll('span.rounded-full')].filter(
      el => (el.textContent ?? '').trim() === '' && (el.className.includes('size-2') || el.className.includes('w-2')),
    )
    expect(colorDots).toHaveLength(0)
    expect(stage.textContent).not.toContain('paletteTone')
  })
})
