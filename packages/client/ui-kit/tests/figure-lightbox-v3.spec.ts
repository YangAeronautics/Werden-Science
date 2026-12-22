// @vitest-environment jsdom
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { ResearchFigureLightbox } from '../src/client/registry/blocks/agent-ui/research-workbench/figure-lightbox.tsx'
import type {
  ResearchGlossaryTerm,
  ResearchMaterial,
  ResearchPaperFigureDialogueTurn,
} from '../src/client/registry/blocks/agent-ui/research-workbench/research-types.ts'

beforeAll(() => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} })
  Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', { configurable: true, value: () => undefined })
})

const roots: Array<{ root: Root; host: HTMLElement }> = []
afterEach(async () => {
  while (roots.length > 0) {
    const item = roots.pop()!
    await act(async () => item.root.unmount())
    item.host.remove()
  }
  vi.restoreAllMocks()
})

function sampleMaterials(): ResearchMaterial[] {
  return [
    {
      id: 'm1',
      paperId: 'p1',
      title: 'Fig. 1',
      kind: 'figure',
      caption: 'Fig. 1. Overall architecture with PSNR evaluation.',
      captionZh: '图 1：整体架构与 PSNR 评估。',
      summaryTitleZh: '双分支编码器与多尺度融合架构及消融总览',
      venueAbbr: 'CVPR',
      publicationKind: 'conference',
      publishedYm: '2025-06',
      publishedPrecision: 'month',
      effectiveDomains: ['3D Vision'],
      purposePrimary: { l1: 'method_system', l2: '整体架构' },
      purposeSecondary: [{ l1: 'validation_analysis', l2: '消融实验' }],
      purposeStatus: 'confirmed',
      analysisState: 'done',
      analysisModel: 'openai/gpt-4o',
      analysisSources: [
        { kind: 'sentence', page: 4, sentenceId: 's1', label: '正文 p.4', quote: 'Fig. 1 illustrates the dual encoder.' },
      ],
      analysisCandidate: {
        candidateId: 'cand-1',
        generatedAt: 100,
        model: 'openai/gpt-4o',
        deepExplanation: { summaryZh: '候选第一段：输入经双分支编码。\n\n候选第二段：消融边界已补充。' },
      },
      topicId: 't1',
      page: 3,
      paperTitle: 'DualGS Paper',
      imageSrc: '/fig1.png',
      ocrBlocks: [
        { id: 'o1', text: 'PSNR', bbox: [100, 100, 260, 180] },
        { id: 'o2', text: 'VoxelHash', bbox: [300, 100, 520, 180] },
      ],
      deepExplanation: { summaryZh: '第一段：输入图像经双分支编码。\n\n第二段：所查段落未解释收敛步数。' },
    },
    {
      id: 'm2',
      paperId: 'p1',
      title: 'Table 2',
      kind: 'table',
      caption: 'Table 2. Hyperparameter settings.',
      captionZh: '表 2：超参数配置。',
      summaryTitleZh: '训练超参数配置表',
      venueAbbr: 'CVPR',
      publicationKind: 'conference',
      publishedYm: '2025-06',
      publishedPrecision: 'month',
      purposePrimary: { l1: 'data_setup', l2: '参数配置' },
      purposeStatus: 'confirmed',
      analysisState: 'done_no_addition',
      topicId: 't1',
      page: 5,
      paperTitle: 'DualGS Paper',
      deepExplanation: { summaryZh: '' },
    },
    {
      id: 'm3',
      paperId: 'p2',
      title: 'Fig. 3',
      kind: 'figure',
      caption: 'Fig. 3. Unconfigured figure.',
      summaryTitleZh: '未配置模型测试图',
      analysisState: 'unconfigured',
      topicId: 't1',
      page: 2,
      deepExplanation: { summaryZh: '', degraded: true, reason: 'NO_MODEL_CONFIGURED' },
    },
  ]
}

const SAMPLE_TERMS: ResearchGlossaryTerm[] = [
  {
    termKey: 'psnr',
    canonicalTerm: 'PSNR',
    englishFullName: 'Peak Signal-to-Noise Ratio',
    zhShortTitle: '峰值信噪比',
    zhExplanation: '衡量重建图像与参考图像像素保真度的常用指标。',
    formula: 'PSNR = 10 log10(MAX^2 / MSE)',
    sourceLabel: 'IEEE Signal Processing',
    sourceUrl: 'https://en.wikipedia.org/wiki/Peak_signal-to-noise_ratio',
    sourceType: 'public_reference',
    baiduUrl: '',
  },
]

async function mountLightbox(props: Partial<Parameters<typeof ResearchFigureLightbox>[0]> & { material: ResearchMaterial; allMaterials: ResearchMaterial[] }) {
  const host = document.createElement('div')
  document.body.appendChild(host)
  const root = createRoot(host)
  const render = async (nextProps = props) => {
    await act(async () => {
      root.render(
        createElement(ResearchFigureLightbox, {
          glossaryTerms: SAMPLE_TERMS,
          renderPreview: (m: ResearchMaterial) => createElement('div', { 'data-slot': 'preview-stub' }, m.title),
          onSelectMaterial: () => undefined,
          onClose: () => undefined,
          onOpenOrigin: () => undefined,
          ...nextProps,
        }),
      )
    })
  }
  await render()
  roots.push({ root, host })
  return { host, rerender: render }
}

describe('ResearchFigureLightbox V3', () => {
  it('dismisses the innermost editor and protects IME and button Space', async () => {
    const allMaterials = sampleMaterials()
    const onClose = vi.fn()
    const onSelectMaterial = vi.fn()
    const { host } = await mountLightbox({ material: allMaterials[0]!, allMaterials, onClose, onSelectMaterial })
    const key = async (target: Element, key: string, isComposing = false) => {
      const event = new KeyboardEvent('keydown', { key, code: key, isComposing, bubbles: true, cancelable: true })
      await act(async () => { target.dispatchEvent(event) })
      return event.defaultPrevented
    }
    const title = host.querySelector<HTMLButtonElement>('[data-slot="figure-summary-title"]')!
    expect(await key(title, 'Space')).toBe(false)
    await act(async () => title.click())
    const input = host.querySelector<HTMLTextAreaElement>('[data-slot="figure-title-input"]')!
    await key(input, 'Escape', true)
    expect(input.isConnected).toBe(true)
    await key(input, 'Escape')
    expect(input.isConnected).toBe(false)
    const purpose = host.querySelector<HTMLButtonElement>('[data-slot="figure-purpose-trigger"]')!
    await act(async () => purpose.click())
    expect(host.querySelector('[data-slot="figure-purpose-popover"]')).not.toBeNull()
    await key(purpose, 'ArrowRight')
    expect(onSelectMaterial).not.toHaveBeenCalled()
    await key(purpose, 'Escape')
    expect(host.querySelector('[data-slot="figure-purpose-popover"]')).toBeNull()
    expect(onClose).not.toHaveBeenCalled()
    await key(purpose, 'Escape')
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('supports visible navigation, wheel zoom, double-click reset, arrow switching and panning', async () => {
    const mats = sampleMaterials()
    const selected: string[] = []
    const { host } = await mountLightbox({
      material: mats[0]!,
      allMaterials: mats,
      onSelectMaterial: (m) => selected.push(m.id),
    })

    // Keep navigation distinct from canvas zoom and drag gestures.
    expect(host.querySelector('[data-slot="ocr-mode-toggle"]')).toBeNull()
    expect(host.querySelector('[data-slot="ocr-zoom-controls"]')).toBeNull()
    expect(host.querySelector<HTMLButtonElement>('[data-slot="figure-prev"]')!.disabled).toBe(true)
    const next = host.querySelector<HTMLButtonElement>('[data-slot="figure-next"]')!
    expect(next.disabled).toBe(false)
    expect(host.querySelector('[data-slot="figure-zoom-badge"]')?.textContent).toBe('100%')

    // Wheel zoom on figure stage + double-click reset
    const stage = host.querySelector<HTMLElement>('[data-slot="figure-ocr-stage"]')!
    const viewport = host.querySelector<HTMLElement>('[data-slot="figure-canvas-viewport"]')!
    await act(async () => {
      stage.dispatchEvent(new WheelEvent('wheel', { deltaY: -100, bubbles: true, cancelable: true }))
    })
    expect(stage.style.transform).toContain('scale(1.15)')
    expect(host.querySelector('[data-slot="figure-zoom-badge"]')?.textContent).toBe('115%')
    await act(async () => {
      viewport.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }))
    })
    expect(stage.style.transform).toContain('scale(1)')

    // Middle-button drag pan & Space+left-button drag pan
    await act(async () => {
      viewport.dispatchEvent(new MouseEvent('mousedown', { button: 1, clientX: 100, clientY: 100, bubbles: true }))
    })
    await act(async () => {
      viewport.dispatchEvent(new MouseEvent('mousemove', { clientX: 145, clientY: 130, bubbles: true }))
      viewport.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }))
    })
    expect(stage.style.transform).toContain('translate(var(--pan-x, 0px), var(--pan-y, 0px))')
    expect(stage.style.getPropertyValue('--pan-x')).toBe('45px')
    expect(stage.style.getPropertyValue('--pan-y')).toBe('30px')

    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { code: 'Space', bubbles: true }))
    })
    await act(async () => {
      viewport.dispatchEvent(new MouseEvent('mousedown', { button: 0, clientX: 50, clientY: 50, bubbles: true }))
    })
    await act(async () => {
      viewport.dispatchEvent(new MouseEvent('mousemove', { clientX: 70, clientY: 60, bubbles: true }))
      viewport.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }))
      window.dispatchEvent(new KeyboardEvent('keyup', { code: 'Space', bubbles: true }))
    })
    expect(stage.style.transform).toContain('translate(var(--pan-x, 0px), var(--pan-y, 0px))')
    expect(stage.style.getPropertyValue('--pan-x')).toBe('65px')
    expect(stage.style.getPropertyValue('--pan-y')).toBe('40px')

    // Right sidebar wheel is completely isolated (does not switch or zoom)
    const sidebar = host.querySelector<HTMLElement>('[data-slot="figure-reader-sidebar"]')!
    await act(async () => {
      sidebar.dispatchEvent(new WheelEvent('wheel', { deltaY: 120, bubbles: true, cancelable: true }))
    })
    expect(selected).toEqual([])

    // Blank viewport wheel & arrow key switch figures
    await act(async () => {
      viewport.dispatchEvent(new WheelEvent('wheel', { deltaY: 120, bubbles: true, cancelable: true }))
    })
    expect(selected).toEqual(['m2'])
    await act(async () => {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }))
    })
    expect(selected).toEqual(['m2', 'm2'])
    await act(async () => next.click())
    expect(selected).toEqual(['m2', 'm2', 'm2'])
  })

  it('renders fixed 3 sections, done_no_addition empty state, failed/unconfigured alert, candidate segment adoption, and glossary underline/define card', async () => {
    const mats = sampleMaterials()
    const adoptSpy = vi.fn()
    const defineSpy = vi.fn(async (term: string) => ({
      term: {
        termKey: term.toLowerCase(),
        canonicalTerm: term,
        englishFullName: 'Voxel Hash Grid',
        zhShortTitle: '体素哈希网格',
        zhExplanation: '利用空间哈希表索引稀疏三维体素特征的数据结构。',
        sourceLabel: 'SIGGRAPH 2022',
        sourceType: 'public_reference' as const,
        baiduUrl: '',
      },
    }))
    const { host, rerender } = await mountLightbox({
      material: mats[0]!,
      allMaterials: mats,
      onAdoptCandidate: adoptSpy,
      onDefineGlossaryTerm: defineSpy,
    })

    // Section 02 without 「结构化」 + collapsible sources + candidate segment adopt
    expect(host.querySelector('[data-slot="figure-explanation-heading"]')?.textContent).toBe('02 · 解读')
    expect(host.querySelector('[data-slot="figure-analysis-sources"]')?.textContent).toContain('依据与原文位置')
    expect(host.querySelector('[data-slot="figure-analysis-model"]')?.textContent).toBe('openai/gpt-4o')
    const adoptParaBtn = host.querySelector<HTMLButtonElement>('[data-slot="figure-candidate-adopt-para"][data-para-index="1"]')!
    await act(async () => adoptParaBtn.click())
    expect(adoptSpy).toHaveBeenCalledWith('m1', { adoptParagraphIndices: [1] })

    // Existing glossary dashed underline toggle + compact card with collapsible formula/source
    expect(host.querySelector('[data-slot="figure-glossary-hit"][data-term-key="psnr"]')).not.toBeNull()
    await act(async () => host.querySelector<HTMLButtonElement>('[data-slot="figure-glossary-hit"][data-term-key="psnr"]')!.click())
    expect(host.querySelector('[data-slot="figure-glossary-zh-title"]')?.textContent).toBe('峰值信噪比')
    expect(host.querySelector('[data-slot="figure-glossary-en-name"]')?.textContent).toBe('Peak Signal-to-Noise Ratio')
    expect(host.querySelector('[data-slot="figure-glossary-formula"]')?.textContent).toContain('10 log10')
    await act(async () => host.querySelector<HTMLButtonElement>('[data-slot="figure-underline-toggle"]')!.click())
    expect(host.querySelector('[data-slot="figure-glossary-hit"]')).toBeNull()

    // Unindexed OCR term -> 「补充到术语库」 -> calls onDefineGlossaryTerm
    const unknownOcr = host.querySelector<HTMLElement>('[data-ocr-id="o2"]')!
    await act(async () => unknownOcr.click())
    expect(host.querySelector('[data-slot="figure-selection-lookup"]')?.textContent).toContain('补充到术语库')
    await act(async () => host.querySelector<HTMLButtonElement>('[data-slot="figure-selection-lookup"]')!.click())
    expect(defineSpy).toHaveBeenCalledWith('VoxelHash', 'm1')
    expect(host.querySelector('[data-slot="figure-glossary-zh-title"]')?.textContent).toBe('体素哈希网格')

    // done_no_addition keeps heading + status micro-badge and leaves body empty
    await rerender({ material: mats[1]!, allMaterials: mats, onAdoptCandidate: adoptSpy, onDefineGlossaryTerm: defineSpy })
    expect(host.querySelector('[data-slot="figure-explanation-heading"]')?.textContent).toBe('02 · 解读')
    expect(host.querySelector('[data-slot="figure-analysis-status"]')?.textContent).toContain('已分析，无新增内容')
    expect(host.querySelector('[data-slot="figure-explanation-empty"]')?.textContent?.trim()).toBe('')

    // unconfigured shows explicit alert + config button
    const openCfg = vi.fn()
    await rerender({ material: mats[2]!, allMaterials: mats, onOpenModelSettings: openCfg })
    expect(host.querySelector('[data-slot="figure-analysis-error"]')?.textContent).toContain('尚未配置')
    await act(async () => host.querySelector<HTMLButtonElement>('[data-slot="figure-open-model-settings"]')!.click())
    expect(openCfg).toHaveBeenCalledTimes(1)
  })

  it('preserves same-paper cross-figure dialogue across figure switches and keeps 0 hardcoded colors in lightbox files', async () => {
    const mats = sampleMaterials()
    const sendDialogue = vi.fn(async (_paperId: string, payload: { materialId: string; figureLabel: string; question: string; history: readonly ResearchPaperFigureDialogueTurn[] }) => ({
      answer: payload.materialId === 'm1' ? '图 1 采用双分支编码器。' : '所查段落未解释。\n\n假设 / 待验证：可能受显存带宽限制。',
      activeModel: 'openai/gpt-4o',
      fallbackUsed: true,
      speculative: payload.materialId === 'm2',
    }))
    const { host, rerender } = await mountLightbox({
      material: mats[0]!,
      allMaterials: mats,
      onSendPaperDialogue: sendDialogue,
    })

    const input = host.querySelector<HTMLInputElement>('[data-slot="figure-qa-input"]')!
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set
    await act(async () => {
      setter?.call(input, '图 1 编码器结构？')
      input.dispatchEvent(new Event('input', { bubbles: true }))
    })
    await act(async () => host.querySelector<HTMLButtonElement>('[data-slot="figure-qa-send"]')!.click())
    expect(host.querySelectorAll('[data-slot="figure-qa-message"]')).toHaveLength(2)

    // Switch to Table 2 in SAME paper (p1) -> prior dialogue turns stay visible and are sent as history
    await rerender({ material: mats[1]!, allMaterials: mats, onSendPaperDialogue: sendDialogue })
    expect(host.querySelectorAll('[data-slot="figure-qa-message"]')).toHaveLength(2)
    await act(async () => {
      setter?.call(input, '为什么表 2 没给显存？')
      input.dispatchEvent(new Event('input', { bubbles: true }))
    })
    await act(async () => host.querySelector<HTMLButtonElement>('[data-slot="figure-qa-send"]')!.click())
    expect(host.querySelectorAll('[data-slot="figure-qa-message"]')).toHaveLength(4)
    expect(sendDialogue.mock.calls[1]?.[1].history).toHaveLength(2)
    expect(host.querySelector('[data-slot="figure-qa-speculative"]')?.textContent).toContain('假设 / 待验证')
    expect(host.querySelector('[data-slot="figure-dialogue-model"]')?.textContent).toContain('openai/gpt-4o · 视觉回退')

    // Zero hardcoded #hex / rgb / rgba / bare :root across all 4 lightbox source files
    const base = resolve(__dirname, '../src/client/registry/blocks/agent-ui/research-workbench')
    for (const file of ['figure-lightbox.tsx', 'figure-lightbox-sections.tsx', 'figure-ocr-overlay.tsx', 'figure-tag-modal.tsx']) {
      const src = readFileSync(resolve(base, file), 'utf8')
      expect(src).not.toMatch(/#[0-9a-fA-F]{3,8}\b/)
      expect(src).not.toMatch(/\brgba?\s*\(/)
      expect(src).not.toMatch(/(?:^|\n)\s*:root\s*\{/)
    }
  })
})
