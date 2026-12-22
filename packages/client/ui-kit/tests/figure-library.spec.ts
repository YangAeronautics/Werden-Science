// @vitest-environment jsdom
import { act } from 'react'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { mountResearchSurface, type MountedResearchSurface } from '../src/client/research-surface.tsx'
import { buildCompareAiPrompt, splitCaptionParagraphs } from '../src/client/registry/blocks/agent-ui/research-workbench/figure-library-helpers.ts'
import { DEMO_GLOSSARY_TERMS, DEMO_MATERIALS, DEMO_PAPERS } from './fixtures/research-sample.ts'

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

async function mountWorkbench(tableSrc: string | null = '/table.png') {
  const sidebar = document.createElement('div')
  const stage = document.createElement('div')
  document.body.append(sidebar, stage)
  let surface!: MountedResearchSurface
  await act(async () => {
    surface = mountResearchSurface({
      sidebar,
      stage,
      colorMode: 'light',
      collapsed: false,
      onExit: () => undefined,
      onToggleSidebar: () => undefined,
      data: {
        materials: DEMO_MATERIALS.map(m => m.id === 'mat-table-1' ? {
          ...m, imageSrc: tableSrc ?? undefined,
          ocrBlocks: [{ id: 'cell', text: '39.52', bbox: [100, 200, 300, 250] as [number, number, number, number] }],
        } : m.id === 'mat-fig-1' ? { ...m, imageSrc: '/figure.png', structuredTranslation: { hasDenseText: true, sections: [{ label: 'Input', sourceText: 'Flow', zhText: '来流' }] } } : m),
        papers: DEMO_PAPERS,
        glossaryTerms: DEMO_GLOSSARY_TERMS,
      },
    })
  })
  mounted.push({ surface, sidebar, stage })
  return { surface, sidebar, stage }
}

afterEach(async () => {
  while (mounted.length > 0) {
    const entry = mounted.pop()!
    await act(async () => entry.surface.unmount())
    entry.sidebar.remove()
    entry.stage.remove()
  }
  vi.restoreAllMocks()
})

function setInputValue(el: HTMLInputElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set
  setter?.call(el, value)
  el.dispatchEvent(new Event('input', { bubbles: true }))
  el.dispatchEvent(new Event('change', { bubbles: true }))
}

describe('upgraded figure & table library in ResearchLibrary', () => {
  it('lists both sources before long captions and preserves numbered steps', () => {
    const caption = 'Figure 2. Overview of the system. (1) Track poses. (2) Optimize the map. ' + 'Details. '.repeat(30)
    const items = ['PanoSLAM', 'MotionGS'].map((paperTitle, i) => ({
      ...DEMO_MATERIALS[0]!, paperTitle, page: 3 - i, summaryTitleZh: '图 ' + (i + 1) + ' · ' + paperTitle, captionZh: '', caption,
    }))
    const prompt = buildCompareAiPrompt(items)
    expect(prompt.indexOf('MotionGS · P.2')).toBeGreaterThan(prompt.indexOf('PanoSLAM · P.3'))
    expect(prompt.indexOf('MotionGS · P.2')).toBeLessThan(prompt.indexOf('Figure 2.'))
    expect(prompt.match(/PanoSLAM/g)).toHaveLength(1)
    expect(splitCaptionParagraphs(caption)[0]).toBe('Figure 2. Overview of the system.')
  })

  it('filters method tables and benchmark figures within their own presets', async () => {
    const { sidebar, stage } = await mountWorkbench(null)
    await act(async () => [...sidebar.querySelectorAll<HTMLButtonElement>('[data-slot="research-sidebar-item"]')].find(el => el.textContent?.includes('素材库'))!.click())
    await act(async () => [...stage.querySelectorAll<HTMLButtonElement>('[data-slot="research-view-pill"] button')].find(el => el.textContent?.trim() === '图表素材')!.click())
    const method = stage.querySelector<HTMLButtonElement>('[data-material-filter="method"]')!
    expect(method.textContent).toBe('方法4')
    await act(async () => method.click())
    expect(stage.querySelector('[data-material-id="mat-fig-1"]')).not.toBeNull()
    expect(stage.querySelector('[data-material-id="mat-method-1"]')).not.toBeNull()
    expect(stage.querySelector('[data-material-id="mat-method-2"]')).not.toBeNull()
    expect(stage.querySelector('[data-slot="figure-image-missing"]')?.textContent).toContain('原图不可用')
    const mode = () => stage.querySelector('[data-material-mode]')?.getAttribute('data-material-mode')
    expect(stage.querySelector('[data-material-id="mat-table-2"]')).not.toBeNull()
    await act(async () => stage.querySelector<HTMLButtonElement>('[data-material-filter="table"]')!.click())
    expect(mode()).toBe('overview')
    expect(stage.querySelector('[data-material-id="mat-table-2"]')).not.toBeNull()
    await act(async () => stage.querySelector<HTMLButtonElement>('[data-material-filter="figure"]')!.click())
    expect(stage.querySelector('[data-material-id="mat-fig-1"]')).not.toBeNull()
    await act(async () => stage.querySelector<HTMLButtonElement>('[data-gallery-view="benchmark"]')!.click())
    await act(async () => stage.querySelector<HTMLButtonElement>('[data-material-filter="figure"]')!.click())
    expect(mode()).toBe('benchmark')
    expect(stage.querySelector('[data-material-id="mat-fig-2"]')).not.toBeNull()
    expect(stage.querySelector('[data-material-id="mat-table-1"]')).toBeNull()
  })

  it('prompts for re-parsing when a table has OCR but no original image', async () => {
    const { sidebar, stage } = await mountWorkbench(null)
    await act(async () => [...sidebar.querySelectorAll<HTMLButtonElement>('[data-slot="research-sidebar-item"]')].find(el => el.textContent?.includes('素材库'))!.click())
    await act(async () => [...stage.querySelectorAll<HTMLButtonElement>('[data-slot="research-view-pill"] button')].find(el => el.textContent?.trim() === '图表素材')!.click())
    await act(async () => stage.querySelector<HTMLButtonElement>('[data-gallery-view="benchmark"]')!.click())
    await act(async () => stage.querySelector<HTMLButtonElement>('[data-material-filter="table"]')!.click())
    const card = stage.querySelector<HTMLButtonElement>('[data-slot="research-library-card"][data-material-id="mat-table-1"]')!
    expect(card.textContent).toContain('表格原图不可用')
    expect(card.textContent).toContain(DEMO_MATERIALS.find(item => item.id === 'mat-table-1')!.captionZh!.slice(0, 8))
    expect(card.querySelector('table, img')).toBeNull()
    await act(async () => card.click())
    expect(stage.querySelectorAll('[data-slot="table-image-missing"]').length).toBeGreaterThanOrEqual(2)
    expect(stage.querySelector('[data-slot="figure-ocr-layer"], [data-slot="figure-ocr-accessible-fallback"]')).toBeNull()
  })

  it('supports 4 core views, survey reading diversion, zero palette noise, Chinese-default caption/notes toggles, multimodal explanation, OCR glossary lookup, and QA distillation', async () => {
    const openSpy = vi.spyOn(window, 'open').mockImplementation(() => null)
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (url, init) => {
      const route = String(url)
      const body = init?.body ? JSON.parse(String(init.body)) as { questionSummary?: string; distilledZh?: string } : {}
      if (route.includes('/qa-distill')) {
        return Response.json({
          material: { qaInsights: [{ id: 'qa-1', questionSummary: body.questionSummary ?? '问题', distilledZh: body.distilledZh ?? '回答' }] },
          deduplicated: false,
        })

      }
      if (route.endsWith('/qa')) return Response.json({ answer: '2mm 钝化降低了驻点热流。' })
      return Response.json({})
    })
    const { surface, sidebar, stage } = await mountWorkbench()

    const libNav = [...sidebar.querySelectorAll<HTMLButtonElement>('[data-slot="research-sidebar-item"]')].find(
      btn => btn.textContent?.includes('素材库'),
    )
    expect(libNav).toBeDefined()
    await act(async () => libNav!.click())

    const libRoot = stage.querySelector('[data-slot="research-library"]')
    expect(libRoot).not.toBeNull()
    expect(libRoot?.getAttribute('data-material-mode')).toBe('overview')

    const topPills = [...stage.querySelectorAll<HTMLButtonElement>('[data-slot="research-view-pill"] button')]
    expect(topPills.map(el => el.textContent?.trim())).toEqual(['论文库', '图表素材', '文字原句', '实验指标'])
    expect(libRoot?.getAttribute('data-view')).toBe('papers')
    await act(async () => topPills.find(el => el.textContent?.trim() === '图表素材')!.click())
    expect(libRoot?.getAttribute('data-view')).toBe('materials')

    await act(async () => stage.querySelector<HTMLButtonElement>('[data-gallery-view="benchmark"]')!.click())
    await act(async () => stage.querySelector<HTMLButtonElement>('[data-material-filter="table"]')!.click())
    expect(libRoot?.getAttribute('data-material-mode')).toBe('benchmark')
    const table = stage.querySelector<HTMLButtonElement>('[data-slot="research-library-card"][data-material-id="mat-table-1"]')!
    expect(table.querySelector('table')).toBeNull()
    expect(table.querySelector('img')?.getAttribute('src')).toBe('/table.png')
    await act(async () => table.click())
    const frame = stage.querySelector<HTMLElement>('[data-slot="figure-ocr-stage"]')!
    const original = frame.querySelector('img')!
    expect(original.getAttribute('src')).toBe('/table.png')
    expect(frame.querySelector('[data-ocr-id="cell"]')).toBeNull()
    await act(async () => { original.dispatchEvent(new Event('load')) })
    const cell = frame.querySelector<HTMLElement>('[data-ocr-id="cell"]')!
    expect(cell.textContent).toBe('39.52')
    expect(cell.style.userSelect).toBe('text')
    await act(async () => {
      frame.dispatchEvent(new WheelEvent('wheel', { deltaY: -120, bubbles: true, cancelable: true }))
    })
    expect(frame.style.transform).toContain('scale(1.15)')
    expect([cell.style.left, cell.style.top, cell.style.width, cell.style.height]).toEqual(['10%', '20%', '20%', '5%'])
    await act(async () => { original.dispatchEvent(new Event('error')) })
    expect(stage.querySelector('[data-slot="figure-lightbox"] [data-slot="table-image-missing"]')?.textContent).toContain('表格原图加载失败')
    expect(stage.querySelector('[data-ocr-id="cell"]')).toBeNull()
    await act(async () => stage.querySelector<HTMLButtonElement>('[data-slot="figure-lightbox-close"]')!.click())
    await act(async () => stage.querySelector<HTMLButtonElement>('[data-gallery-view="overview"]')!.click())
    expect(stage.querySelector('[data-material-id="mat-table-2"]')).not.toBeNull()
    await act(async () => stage.querySelector<HTMLButtonElement>('[data-material-filter="all"]')!.click())
    expect(stage.querySelector('[data-slot="research-library-card"][data-kind="figure"]')).not.toBeNull()

    // Zero palette UI noise
    expect(libRoot?.textContent).not.toContain('吸取配色')
    expect(libRoot?.textContent).not.toContain('主色盘')

    // 4 core view tabs
    const viewLabels = [...stage.querySelectorAll('[data-gallery-view]')].map(el => el.textContent?.trim())
    expect(viewLabels).toEqual(['扫主图', '扫结果基准图', '自定义扫图', '对比看图'])

    // Recent survey banner diverts survey single figures out of 扫主图 by default
    expect(stage.querySelector('[data-slot="recent-surveys-banner"]')?.textContent).toContain('含 1 篇综述')
    expect(stage.querySelector('[data-material-id="mat-fig-survey-1"]')).toBeNull()
    const toggleSurveys = stage.querySelector<HTMLButtonElement>('[data-slot="toggle-include-surveys"]')!
    await act(async () => toggleSurveys.click())
    expect(stage.querySelector('[data-material-id="mat-fig-survey-1"]')).not.toBeNull()
    await act(async () => toggleSurveys.click())

    // Open architecture figure in Lightbox: verify Chinese-default caption toggle, collapsible structured translation, multimodal explanation, glossary & QA
    const figCard = stage.querySelector<HTMLButtonElement>('[data-material-id="mat-fig-1"]')!
    await act(async () => figCard.click())
    const lightbox = stage.querySelector('[data-slot="figure-lightbox"]')
    expect(lightbox).not.toBeNull()
    expect(document.body.style.overflow).toBe('')

    const zhBtn = stage.querySelector<HTMLButtonElement>('[data-caption-lang-btn="zh"]')!
    const enBtn = stage.querySelector<HTMLButtonElement>('[data-caption-lang-btn="en"]')!
    expect(zhBtn.getAttribute('aria-pressed')).toBe('true')
    expect(stage.querySelector('[data-slot="figure-caption-zh"]')?.textContent).toContain('马赫 6 来流下 2 mm 钝化前缘的脱体激波架构')

    await act(async () => enBtn.click())
    expect(enBtn.getAttribute('aria-pressed')).toBe('true')
    expect(stage.querySelector('[data-slot="figure-caption-en"]')?.textContent).toContain('Overall shock-layer architecture')
    await act(async () => zhBtn.click())

    // Retain main's translation when supplied, without duplicating the primary explanation.
    expect(stage.querySelector('[data-slot="figure-structured-translation"]')?.textContent).toContain('来流')
    expect(stage.querySelector('[data-slot="figure-structured-translation"]')?.textContent).toContain('图内密集英文结构化翻译')
    expect(lightbox?.textContent).not.toContain('吸取配色')
    const deepExp = stage.querySelector('[data-slot="figure-deep-explanation"]')
    expect(stage.querySelector('[data-slot="figure-explanation-heading"]')?.textContent).toBe('02 · 解读')
    expect(deepExp?.textContent).toContain('弓形激波脱体距离（Bow Shock Stand-off')
    expect(stage.querySelectorAll('[data-slot="figure-explanation-paragraph"]').length).toBeGreaterThanOrEqual(2)
    expect(stage.querySelector('[data-slot="figure-takeaways-heading"]')?.textContent).toBe('关键模块与设计要点')
    expect(stage.querySelector('[data-slot="figure-metrics-heading"]')?.textContent).toBe('指标优劣判读方向')
    expect(stage.querySelector('[data-slot="figure-metric-directions"]')?.textContent).toContain('峰值驻点热流（Peak qw） ↓')

    await act(async () => stage.querySelector<HTMLButtonElement>('[aria-label="放大原图"]')!.click())
    expect(stage.querySelector('[data-slot="figure-pan-hint"]')?.textContent).toContain('平移')
    await act(async () => stage.querySelector<HTMLButtonElement>('[aria-label="缩小原图"]')!.click())
    expect(stage.querySelector('[data-slot="figure-pan-hint"]')).toBeNull()
    expect(stage.querySelector('[data-slot="ocr-mode-toggle"]')).toBeNull()
    expect(stage.querySelector('[data-slot="ocr-zoom-controls"]')).toBeNull()
    expect(stage.querySelector('[data-slot="figure-zoom-badge"]')?.textContent).toContain('100%')
    expect(stage.querySelector('[data-slot="figure-underline-toggle"]')).not.toBeNull()
    expect(stage.querySelector('[data-slot="figure-ocr-fallback-btn"]')).toBeNull()

    // On-image selectable OCR overlay positioned by normalized coordinates
    const ocrBlocks = stage.querySelectorAll<HTMLElement>('[data-slot="figure-ocr-block"]')
    expect(ocrBlocks.length).toBeGreaterThanOrEqual(2)
    expect(ocrBlocks[0]?.style.left).toBe('8%')
    expect(ocrBlocks[0]?.style.top).toBe('12%')
    expect(ocrBlocks[0]?.style.userSelect).toBe('text')

    // Section 03 glossary list & top selection bar must be completely absent
    expect(stage.querySelector('[data-slot="figure-glossary-section"]')).toBeNull()
    expect(stage.querySelector('[data-slot="figure-selection-bar"]')).toBeNull()
    expect(lightbox?.textContent).not.toContain('专业词条库')
    expect(stage.querySelector('[data-slot="figure-qa-section"]')?.textContent).toContain('03 · 图表对话')

    // Click existing glossary term -> word-anchored popover card with Chinese explanation and ZERO Baidu links
    const glossaryHit = stage.querySelector<HTMLButtonElement>('[data-slot="figure-glossary-hit"][data-term-key="stagnation heat flux"]')!
    await act(async () => glossaryHit.click())
    const popover = stage.querySelector('[data-slot="figure-glossary-card"]')
    expect(popover?.textContent).toContain('驻点热流密度')
    expect(stage.querySelector('[data-slot="figure-glossary-baidu-link"]')).toBeNull()

    // Select unfamiliar OCR term on the figure -> anchored floating popover -> 「补充到术语库」 -> honest degradation when unconfigured (no boilerplate, never opens Baidu)
    await act(async () => {
      ocrBlocks[1]!.click()
    })
    expect(stage.querySelector('[data-slot="figure-word-popover"]')?.textContent).toContain('Bow Shock Stand-off')
    await act(async () => {
      ocrBlocks[1]!.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }))
    })
    expect(stage.querySelector('[data-slot="figure-selection-bar"]')).toBeNull()
    expect(stage.querySelector('[data-slot="figure-selection-lookup"]')?.textContent).toContain('补充到术语库')
    await act(async () => {
      stage.querySelector<HTMLButtonElement>('[data-slot="figure-selection-lookup"]')!.click()
    })
    expect(openSpy).not.toHaveBeenCalled()
    expect(stage.querySelector('[data-slot="figure-term-error"]')?.textContent).toContain('未配置')
    await act(async () => {
      document.body.dispatchEvent(new Event('pointerdown', { bubbles: true }))
    })
    expect(stage.querySelector('[data-slot="figure-word-popover"]')).toBeNull()

    // Manual tagging via compact stowed tag popover + inline structured explanation editing + Q&A distillation
    expect(stage.querySelector('[data-slot="figure-tag-input"]')).toBeNull()
    await act(async () => stage.querySelector<HTMLButtonElement>('[data-slot="figure-tag-popover-trigger"]')!.click())
    const tagInput = stage.querySelector<HTMLInputElement>('[data-slot="figure-tag-input"]')!
    await act(async () => setInputValue(tagInput, '答辩核心图'))
    await act(async () => stage.querySelector<HTMLButtonElement>('[data-slot="figure-tag-add"]')!.click())
    expect(stage.textContent).toContain('答辩核心图')

    // Inline editing of Section 02 structured explanation
    await act(async () => stage.querySelector<HTMLButtonElement>('[data-slot="figure-edit-explanation-btn"]')!.click())
    const summaryEditor = stage.querySelector<HTMLTextAreaElement>('[data-slot="figure-edit-summary-input"]')!
    const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set
    await act(async () => {
      setter?.call(summaryEditor, '第一步：左端马赫 6 来流经钝头前缘形成脱体激波。\n\n核心机制：以微弱阻力增量换取驻点热流大幅下降。')
      summaryEditor.dispatchEvent(new Event('input', { bubbles: true }))
      summaryEditor.dispatchEvent(new Event('change', { bubbles: true }))
    })
    await act(async () => stage.querySelector<HTMLButtonElement>('[data-slot="figure-edit-save-btn"]')!.click())
    expect(stage.querySelector('[data-slot="figure-core-conclusion"]')?.textContent).toContain('以微弱阻力增量换取驻点热流大幅下降')

    const qaInput = stage.querySelector<HTMLInputElement>('[data-slot="figure-qa-input"]')!
    await act(async () => setInputValue(qaInput, '为什么 2mm 钝化能降热流？'))
    await act(async () => stage.querySelector<HTMLButtonElement>('[data-slot="figure-qa-send"]')!.click())
    expect(stage.querySelectorAll('[data-slot="figure-qa-message"]')).toHaveLength(2)
    await act(async () => stage.querySelector<HTMLButtonElement>('[data-slot="figure-qa-distill"]')!.click())
    expect(stage.querySelector('[data-slot="figure-qa-insights"]')?.textContent).toContain('已沉淀')

    // TagAssignModal: favorite to topic + add to PPT queue
    await act(async () => stage.querySelector<HTMLButtonElement>('[data-slot="figure-fav-topic"]')!.click())
    expect(stage.querySelector('[data-slot="figure-tag-modal"]')?.getAttribute('data-modal-mode')).toBe('favorite')
    await act(async () => stage.querySelector<HTMLButtonElement>('[data-slot="figure-tag-modal-confirm"]')!.click())
    expect(stage.querySelector('[data-slot="figure-fav-topic"]')?.textContent).toContain('已收藏至课题')

    expect(stage.querySelector('[data-slot="figure-add-ppt"]')).toBeNull()
    await act(async () => stage.querySelector<HTMLButtonElement>('[data-slot="figure-actions-trigger"]')!.click())
    await act(async () => stage.querySelector<HTMLButtonElement>('[data-slot="figure-add-ppt"]')!.click())
    expect(stage.querySelector('[data-slot="figure-tag-modal"]')?.getAttribute('data-modal-mode')).toBe('ppt')
    await act(async () => stage.querySelector<HTMLButtonElement>('[data-slot="figure-tag-modal-confirm"]')!.click())
    expect(window.__WERDEN_PENDING_PPT_FIGURES__?.some(f => f.materialId === 'mat-fig-1')).toBe(true)
    expect(localStorage.getItem('werden:ppt:pending-figures')).toContain('mat-fig-1')

    const originalFigure = stage.querySelector<HTMLImageElement>('[data-slot="figure-ocr-stage"] img')!
    await act(async () => { originalFigure.dispatchEvent(new Event('error')) })
    expect(lightbox?.querySelector('[data-slot="figure-image-missing"]')?.textContent).toContain('加载失败')
    expect(lightbox?.querySelector('[data-slot="figure-open-raw-image"], [data-slot="figure-zoom-badge"], [data-slot="figure-ocr-block"]')).toBeNull()
    expect(lightbox?.querySelector('[data-slot="figure-underline-toggle"]')).not.toBeNull()
    expect(stage.querySelectorAll('[data-slot="figure-ocr-fallback-btn"]').length).toBeGreaterThanOrEqual(2)
    await act(async () => stage.querySelector<HTMLButtonElement>('[data-slot="figure-lightbox-close"]')!.click())
    expect(stage.querySelector('[data-slot="figure-lightbox"]')).toBeNull()

    // Switch to 扫结果基准图 -> open Table 1 -> verify bottom Notes Chinese-default toggle, clickable terms in both languages + abbreviations
    await act(async () => stage.querySelector<HTMLButtonElement>('[data-gallery-view="benchmark"]')!.click())
    const tblCard = stage.querySelector<HTMLButtonElement>('[data-material-id="mat-table-1"]')!
    await act(async () => tblCard.click())
    const notesZhBtn = stage.querySelector<HTMLButtonElement>('[data-notes-lang-btn="zh"]')!
    expect(notesZhBtn.getAttribute('aria-pressed')).toBe('true')
    expect(stage.querySelector('[data-slot="figure-takeaways-heading"]')?.textContent).toBe('核心实验结论与要点')
    expect(stage.querySelector('[data-slot="figure-table-notes-zh"]')?.textContent).toContain('锐前缘基准')
    const zhNoteTerms = stage.querySelectorAll('[data-slot="figure-table-notes"] [data-slot="figure-glossary-hit"]')
    expect(zhNoteTerms.length).toBeGreaterThanOrEqual(2)
    const zhLdTerm = stage.querySelector<HTMLButtonElement>('[data-slot="figure-table-notes"] [data-slot="figure-glossary-hit"][data-term-key="l/d"]')
    expect(zhLdTerm).not.toBeNull()
    await act(async () => zhLdTerm!.click())
    expect(stage.querySelector('[data-slot="figure-glossary-card"]')?.textContent).toContain('升阻比')
    await act(async () => stage.querySelector<HTMLButtonElement>('[data-notes-lang-btn="en"]')!.click())
    expect(stage.querySelector('[data-slot="figure-table-notes-en"]')?.textContent).toContain('SLE=Sharp Leading Edge')
    const enLdTerm = stage.querySelector<HTMLButtonElement>('[data-slot="figure-table-notes"] [data-slot="figure-glossary-hit"][data-term-key="l/d"]')
    expect(enLdTerm).not.toBeNull()
    await act(async () => enLdTerm!.click())
    expect(stage.querySelector('[data-slot="figure-glossary-card"]')?.textContent).toContain('升阻比')
    expect(stage.querySelectorAll('[data-slot="figure-table-abbr"]').length).toBeGreaterThanOrEqual(3)
    await act(async () => stage.querySelector<HTMLButtonElement>('[data-slot="figure-lightbox-close"]')!.click())

    // Custom scan tag filter + reset button + Compare view
    await act(async () => stage.querySelector<HTMLButtonElement>('[data-gallery-view="custom"]')!.click())
    expect(stage.querySelector('[data-slot="custom-scan-reset"]')).toBeNull()
    await act(async () => stage.querySelector<HTMLButtonElement>('[data-slot="custom-scan-advanced-toggle"]')!.click())
    await act(async () => stage.querySelector<HTMLButtonElement>('[data-tag-filter="答辩核心图"]')!.click())
    expect(stage.querySelectorAll('[data-slot="research-library-card"]')).toHaveLength(1)
    const customReset = stage.querySelector<HTMLButtonElement>('[data-slot="custom-scan-reset"]')
    expect(customReset).not.toBeNull()
    await act(async () => customReset!.click())
    expect(stage.querySelector('[data-slot="custom-scan-reset"]')).toBeNull()
    expect(stage.querySelectorAll('[data-slot="research-library-card"]').length).toBeGreaterThan(1)

    await act(async () => stage.querySelector<HTMLButtonElement>('[data-compare-check="mat-fig-1"]')!.click())
    await act(async () => stage.querySelector<HTMLButtonElement>('[data-compare-check="mat-table-1"]')!.click())
    await act(async () => stage.querySelector<HTMLButtonElement>('[data-gallery-view="compare"]')!.click())
    expect(stage.querySelectorAll('[data-slot="figure-compare-card"]')).toHaveLength(2)
    expect(stage.querySelector('[data-slot="figure-compare-clear"]')).not.toBeNull()
    const compare = stage.querySelector('[data-slot="figure-compare-view"]')!
    expect(compare.textContent).not.toContain('PREVIEW_NOT_ANALYZED')
    await act(async () => compare.querySelector<HTMLButtonElement>('button[aria-label^="查看详情"]')!.click())
    await act(async () => { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true })) })
    expect(stage.querySelector('[data-slot="figure-lightbox"]')?.getAttribute('data-material-id')).toBe('mat-table-1')
    await act(async () => stage.querySelector<HTMLButtonElement>('[data-slot="figure-lightbox-close"]')!.click())
    expect(stage.querySelector('[data-compare-check="mat-fig-1"]')).toBeNull()
    const nextCandidate = () => stage.querySelector<HTMLButtonElement>('[data-compare-check][aria-pressed="false"]')!
    await act(async () => nextCandidate().click())
    await act(async () => nextCandidate().click())
    const fifth = nextCandidate()
    expect(fifth.disabled).toBe(true)
    expect(fifth.textContent).toContain('已满 4 幅')
    await act(async () => fifth.click())
    expect(compare.querySelectorAll('[data-slot="figure-compare-card"]')).toHaveLength(4)
    await act(async () => compare.querySelector<HTMLButtonElement>('[data-slot="figure-compare-clear"]')!.click())
    expect(nextCandidate().disabled).toBe(false)

    // Survey banner opens PaperReaderPanel inside 论文库
    await act(async () => stage.querySelector<HTMLButtonElement>('[data-slot="recent-survey-open"]')!.click())
    expect(stage.querySelector('[data-slot="research-library"]')?.getAttribute('data-view')).toBe('papers')
    expect(stage.querySelector('[data-slot="paper-reader-panel"]')).not.toBeNull()

    // Unmount leaves zero residue
    await act(async () => surface.unmount())
    expect(sidebar.childNodes).toHaveLength(0)
    expect(stage.childNodes).toHaveLength(0)
    mounted.pop()
    fetchSpy.mockRestore()
    openSpy.mockRestore()
    // Measured 2.0–3.0s solo (three runs); the default 5s budget flaked at 15m27s of
    // parallel suite load (task-1871). Budget only; assertions unchanged.
  }, 30_000)
})
