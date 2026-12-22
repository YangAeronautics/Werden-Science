// @vitest-environment jsdom
import { act } from 'react'
import { createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import * as pdfLoader from '../src/client/registry/blocks/agent-ui/research-workbench/document-pdf.tsx'
import { ResearchLibrary } from '../src/client/registry/blocks/agent-ui/research-workbench/research-library.tsx'
import type { ResearchPaper, ResearchPaperPdfPayload } from '../src/client/registry/blocks/agent-ui/research-workbench/research-types.ts'

const roots: Root[] = []

beforeAll(() => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
})

afterEach(async () => {
  while (roots.length > 0) {
    const root = roots.pop()
    if (root !== undefined) await act(async () => root.unmount())
  }
  vi.restoreAllMocks()
  document.body.replaceChildren()
})

function paper(stage: ResearchPaper['stage'], id = `paper-${stage}`): ResearchPaper {
  return { id, title: 'Standing waves', authors: 'Amorim', venue: 'CROSSREF', year: 2011, stage, topicIds: [] }
}

async function mount(
  papers: ResearchPaper[],
  onLoadPaperPdf?: (paperId: string, signal: AbortSignal) => Promise<ResearchPaperPdfPayload>,
) {
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  roots.push(root)
  await act(async () => {
    root.render(createElement(ResearchLibrary, {
      materials: [{ id: 'diagram', kind: 'figure', figureTaxonomy: 'architecture', title: 'Diagram', caption: 'Fig. 1', paperId: papers[0]!.id, page: 3, topicId: 't' }],
      papers,
      retrieval: { mode: 'keyword', degraded: false },
      onOpenMaterial: () => undefined,
      ...(onLoadPaperPdf ? { onLoadPaperPdf } : {}),
    }))
  })
  return host
}

describe('paper library PDF stage', () => {
  it('shows page progress, retries a failed canvas render and releases the PDF on exit', async () => {
    const first = Promise.withResolvers<void>()
    const render = vi.fn().mockReturnValueOnce({ promise: first.promise, cancel: vi.fn() })
      .mockReturnValue({ promise: Promise.resolve(), cancel: vi.fn() })
    const page = { getViewport: () => ({ width: 612, height: 800 }), render, getTextContent: async () => ({}) }
    const pdf = { numPages: 1, getPage: async () => page, destroy: vi.fn() }
    vi.spyOn(pdfLoader, 'loadPdfjs').mockResolvedValue({
      getDocument: () => ({ promise: Promise.resolve(pdf) }),
      TextLayer: class { async render() {} },
    } as unknown as Awaited<ReturnType<typeof pdfLoader.loadPdfjs>>)
    vi.spyOn(Element.prototype, 'clientWidth', 'get').mockReturnValue(640)
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({} as CanvasRenderingContext2D)
    const host = await mount([paper('ready')], async () => ({ ok: true, data: new Uint8Array([1]) }))
    await act(async () => {
      host.querySelector('[data-slot="paper-table-row"]')!.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }))
    })
    expect(host.querySelector('[data-render-state="loading"]')).not.toBeNull()
    await act(async () => first.reject(new Error('render failed')))
    const retry = host.querySelector<HTMLButtonElement>('[data-render-state="failed"] button')!
    expect(retry.textContent).toContain('重试')
    await act(async () => retry.click())
    expect(render).toHaveBeenCalledTimes(2)
    expect(host.querySelector('[data-render-state="ready"] canvas')).not.toBeNull()
    await act(async () => host.querySelector<HTMLButtonElement>('[data-slot="paper-pdf-back"]')!.click())
    expect(pdf.destroy).toHaveBeenCalledOnce()
  })

  it('returns to the same figure when opening its source PDF fails', async () => {
    const source = { ...paper('ready'), hasPdf: true, venue: '' }
    const host = await mount([source], async () => ({ ok: false, reason: 'too-large', message: '文件过大' }))
    const gallery = [...host.querySelectorAll<HTMLButtonElement>('[data-slot="research-library-switch"] button')].find(button => button.textContent === '图表素材')!
    await act(async () => gallery.click())
    await act(async () => host.querySelector<HTMLButtonElement>('[data-material-id="diagram"]')!.click())
    await act(async () => host.querySelector<HTMLButtonElement>('[data-slot="figure-header-open-origin"]')!.click())
    expect(host.querySelector('[data-slot="paper-pdf-stage"]')?.textContent).toContain('Amorim · 2011')
    const back = host.querySelector<HTMLButtonElement>('[data-slot="paper-pdf-back"]')!
    expect(back.textContent).toContain('返回图表详情')
    await act(async () => back.click())
    expect(host.querySelector('[data-slot="figure-lightbox"]')?.getAttribute('data-material-id')).toBe('diagram')
  })

  it('replaces the paper list with a read-only PDF stage on double-click and keeps single-click on the sentence reader', async () => {
    const host = await mount([paper('needs-fulltext')])
    const row = host.querySelector<HTMLElement>('[data-slot="paper-table-row"]')
    expect(row).not.toBeNull()
    await act(async () => {
      row!.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }))
    })
    const stage = host.querySelector('[data-slot="paper-pdf-stage"]')
    expect(stage?.getAttribute('data-state')).toBe('missing')
    expect(stage?.textContent).toContain('这篇论文还没有全文 PDF')
    expect(host.querySelector('[data-slot="paper-reader-panel"]')).toBeNull()

    await act(async () => {
      host.querySelector<HTMLButtonElement>('[data-slot="paper-pdf-back"]')!.click()
    })
    expect(host.querySelector('[data-slot="paper-table-row"]')).not.toBeNull()

    const title = host.querySelector<HTMLElement>('[data-slot="paper-table-row"]')!
    await act(async () => {
      title.click()
    })
    expect(host.querySelector('[data-slot="paper-reader-panel"]')).toBeNull()
    await act(async () => {
      await new Promise(resolve => setTimeout(resolve, 550))
    })
    expect(host.querySelector('[data-slot="paper-reader-panel"]')).not.toBeNull()
    expect(host.querySelector('[data-slot="paper-pdf-stage"]')).toBeNull()
  })

  it('lets a double-click cancel the pending sentence open and shows the loader failure', async () => {
    let seen = ''
    const host = await mount([paper('ready', 'p-ready')], async (paperId) => {
      seen = paperId
      return { ok: false, reason: 'too-large', message: '这份 PDF 超过 32 MB，舞台里放不下' }
    })
    const title = host.querySelector<HTMLElement>('[data-slot="paper-table-row"]')!
    await act(async () => {
      title.click()
      title.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }))
      await new Promise(resolve => setTimeout(resolve, 550))
    })
    expect(seen).toBe('p-ready')
    expect(host.querySelector('[data-slot="paper-pdf-stage"]')?.getAttribute('data-state')).toBe('too-large')
    expect(host.querySelector('[data-slot="paper-reader-panel"]')).toBeNull()
  })
})
