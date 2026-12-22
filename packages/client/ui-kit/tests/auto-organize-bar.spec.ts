// @vitest-environment jsdom
import { act } from 'react'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { mountResearchSurface, type MountedResearchSurface } from '../src/client/research-surface.tsx'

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

describe('LibraryAutoOrganizeBar compact progress widget in Paper Library', () => {
  it('renders live three-library auto-organize progress in 论文库 and triggers manual scan via POST auto-organize/scan', async () => {
    const scanCalls: string[] = []
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input)
      if (url.includes('auto-organize/scan') && init?.method === 'POST') {
        scanCalls.push(url)
        return new Response(
          JSON.stringify({
            status: {
              enabled: true,
              running: false,
              stage: 'idle',
              totalPdfPapers: 3,
              completedPapers: 3,
              queuedPapers: 0,
              failedPapers: 0,
              currentPaperId: null,
              currentPaperTitle: null,
              lastError: null,
              updatedAt: 2000,
            },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        )
      }
      if (url.includes('auto-organize/status')) {
        return new Response(
          JSON.stringify({
            status: {
              enabled: true,
              running: true,
              stage: 'texts',
              totalPdfPapers: 3,
              completedPapers: 1,
              queuedPapers: 2,
              failedPapers: 0,
              currentPaperId: 'p-2',
              currentPaperTitle: 'MotionGS SLAM',
              lastError: null,
              updatedAt: 1000,
            },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        )
      }
      return new Response(JSON.stringify([]), { status: 200, headers: { 'Content-Type': 'application/json' } })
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
            topics: [{ id: 't1', title: '3DGS SLAM', summary: '', nodes: [] }],
            papers: [
              { id: 'p-1', title: '3D Gaussian Splatting', authors: 'Kerbl et al.', venue: 'SIGGRAPH', year: 2023, stage: 'ready', topicIds: ['t1'] },
              { id: 'p-2', title: 'MotionGS SLAM', authors: 'Peng et al.', venue: 'CVPR', year: 2025, stage: 'needs-parse', topicIds: ['t1'] },
            ],
            materials: [],
            autoOrganize: {
              enabled: true,
              running: true,
              stage: 'texts',
              totalPdfPapers: 3,
              completedPapers: 1,
              queuedPapers: 2,
              failedPapers: 0,
              currentPaperId: 'p-2',
              currentPaperTitle: 'MotionGS SLAM',
              lastError: null,
              updatedAt: 1000,
            },
            retrieval: { mode: 'keyword', degraded: false },
          },
        })
      })
      mounted.push({ surface, sidebar, stage })

      const libNav = [...sidebar.querySelectorAll<HTMLButtonElement>('[data-slot="research-sidebar-item"]')].find(b =>
        b.textContent?.includes('素材库'),
      )!
      await act(async () => libNav.click())

      const papersTab = [...stage.querySelectorAll<HTMLButtonElement>('[data-slot="research-view-pill"] button')].find(
        b => b.textContent?.trim() === '论文库',
      )!
      await act(async () => papersTab.click())

      const bar = stage.querySelector<HTMLElement>('[data-slot="library-auto-organize-bar"]')!
      expect(bar).not.toBeNull()
      expect(bar.getAttribute('data-status')).toBe('running')
      expect(bar.textContent).toContain('三库后台整理中')
      expect(bar.textContent).toContain('《MotionGS SLAM》· 精选文字库标签')
      expect(bar.textContent).toContain('1/3')

      // Transition to pending idle state via setData, then click 立即扫描
      await act(async () => {
        surface.setData?.({
          topics: [{ id: 't1', title: '3DGS SLAM', summary: '', nodes: [] }],
          papers: [
            { id: 'p-1', title: '3D Gaussian Splatting', authors: 'Kerbl et al.', venue: 'SIGGRAPH', year: 2023, stage: 'ready', topicIds: ['t1'] },
            { id: 'p-2', title: 'MotionGS SLAM', authors: 'Peng et al.', venue: 'CVPR', year: 2025, stage: 'needs-parse', topicIds: ['t1'] },
          ],
          materials: [],
          autoOrganize: {
            enabled: true,
            running: false,
            stage: 'idle',
            totalPdfPapers: 3,
            completedPapers: 2,
            queuedPapers: 0,
            failedPapers: 0,
            currentPaperId: null,
            currentPaperTitle: null,
            lastError: null,
            updatedAt: 1500,
          },
          retrieval: { mode: 'keyword', degraded: false },
        })
      })

      const triggerBtn = stage.querySelector<HTMLButtonElement>('[data-slot="library-auto-organize-trigger"]')!
      expect(triggerBtn.disabled).toBe(false)
      expect(triggerBtn.textContent).toContain('立即扫描')

      await act(async () => triggerBtn.click())
      expect(scanCalls).toHaveLength(1)
      expect(bar.getAttribute('data-status')).toBe('ready')
      expect(bar.textContent).toContain('已下载 PDF 三库已全部整理')
      expect(bar.textContent).toContain('3/3')
    } finally {
      fetchSpy.mockRestore()
    }
  })

  it('opens PaperImportModal on 导入文献 click, submits PDF + arXiv identifiers, and live-refreshes snapshot when auto-organize completes', async () => {
    let importedBody: Record<string, unknown> | null = null
    let snapshotCalls = 0
    let organizeFinished = false

    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input)
      if (url.includes('papers/import') && init?.method === 'POST') {
        importedBody = JSON.parse(String(init.body ?? '{}')) as Record<string, unknown>
        return new Response(
          JSON.stringify({
            importedCount: 1,
            pdfSavedCount: 1,
            results: [{ input: '2308.04079', ok: true, paperId: 'p-new', title: 'DynamicGS Imported Paper', hasPdf: true }],
            autoOrganize: {
              enabled: true,
              running: true,
              stage: 'figures',
              totalPdfPapers: 2,
              completedPapers: 1,
              queuedPapers: 1,
              failedPapers: 0,
              currentPaperId: 'p-new',
              currentPaperTitle: 'DynamicGS Imported Paper',
              lastError: null,
              updatedAt: 3000,
            },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        )
      }
      if (url.includes('auto-organize/scan') && init?.method === 'POST') {
        organizeFinished = true
        return new Response(
          JSON.stringify({
            status: {
              enabled: true,
              running: false,
              stage: 'idle',
              totalPdfPapers: 2,
              completedPapers: 2,
              queuedPapers: 0,
              failedPapers: 0,
              currentPaperId: null,
              currentPaperTitle: null,
              lastError: null,
              updatedAt: 4000,
            },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        )
      }
      if (url.endsWith('/snapshot') || url.includes('/werden/api/snapshot')) {
        snapshotCalls += 1
        return new Response(
          JSON.stringify({
            papers: [
              { paperId: 'p-1', title: '3D Gaussian Splatting', authors: ['Kerbl'], venue: 'SIGGRAPH', year: 2023, stage: 'ready', topicIds: ['t1'] },
              {
                paperId: 'p-new',
                title: 'DynamicGS Imported Paper',
                authors: ['Alice Zhang'],
                venue: 'ARXIV',
                year: 2025,
                stage: organizeFinished ? 'ready' : 'needs-parse',
                topicIds: ['t1'],
              },
            ],
            materials: organizeFinished
              ? [
                  {
                    materialId: 'mat-new-1',
                    paperId: 'p-new',
                    kind: 'figure',
                    title: 'DynamicGS 架构流程',
                    summaryTagZh: 'DynamicGS 架构流程',
                    caption: 'Figure 1: DynamicGS pipeline.',
                    captionZh: '图 1：DynamicGS 总体架构流程。',
                    paperTitle: 'DynamicGS Imported Paper',
                    imageName: 'fig1.png',
                    ocrBlocks: [{ id: 'ocr-1', text: 'Rasterizer', bbox: [100, 100, 300, 180] }],
                  },
                ]
              : [],
            glossaryTerms: [],
            experiments: [],
            textMaterials: [],
            autoOrganize: {
              enabled: true,
              running: !organizeFinished,
              stage: organizeFinished ? 'idle' : 'figures',
              totalPdfPapers: 2,
              completedPapers: organizeFinished ? 2 : 1,
              queuedPapers: organizeFinished ? 0 : 1,
              failedPapers: 0,
              currentPaperId: organizeFinished ? null : 'p-new',
              currentPaperTitle: organizeFinished ? null : 'DynamicGS Imported Paper',
              lastError: null,
              updatedAt: organizeFinished ? 4000 : 3000,
            },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        )
      }
      return new Response(JSON.stringify([]), { status: 200, headers: { 'Content-Type': 'application/json' } })
    })

    try {
      const sidebar = document.createElement('div')
      const stage = document.createElement('div')
      const overlay = document.createElement('div')
      document.body.append(sidebar, stage, overlay)
      let surface!: MountedResearchSurface
      await act(async () => {
        surface = mountResearchSurface({
          sidebar,
          stage,
          overlay,
          colorMode: 'light',
          onExit: () => undefined,
          data: {
            topics: [{ id: 't1', title: '3DGS SLAM', summary: '', nodes: [] }],
            papers: [{ id: 'p-1', title: '3D Gaussian Splatting', authors: 'Kerbl', venue: 'SIGGRAPH', year: 2023, stage: 'ready', topicIds: ['t1'] }],
            materials: [],
            autoOrganize: {
              enabled: true,
              running: false,
              stage: 'idle',
              totalPdfPapers: 1,
              completedPapers: 1,
              queuedPapers: 0,
              failedPapers: 0,
              currentPaperId: null,
              currentPaperTitle: null,
              lastError: null,
              updatedAt: 1000,
            },
            retrieval: { mode: 'keyword', degraded: false },
          },
        })
      })
      mounted.push({ surface, sidebar, stage })

      const libNav = [...sidebar.querySelectorAll<HTMLButtonElement>('[data-slot="research-sidebar-item"]')].find(b =>
        b.textContent?.includes('素材库'),
      )!
      await act(async () => libNav.click())

      const papersTab = [...stage.querySelectorAll<HTMLButtonElement>('[data-slot="research-view-pill"] button')].find(
        b => b.textContent?.trim() === '论文库',
      )!
      await act(async () => papersTab.click())

      const importBtn = stage.querySelector<HTMLButtonElement>('[data-slot="research-library-import"]')!
      expect(importBtn).not.toBeNull()
      await act(async () => importBtn.click())

      const modal = overlay.querySelector<HTMLElement>('[data-slot="paper-import-modal"]')!
      expect(modal).not.toBeNull()

      const textarea = modal.querySelector<HTMLTextAreaElement>('[data-slot="paper-import-identifiers"]')!
      await act(async () => {
        const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!
        setter.call(textarea, '2308.04079')
        textarea.dispatchEvent(new Event('input', { bubbles: true }))
        textarea.dispatchEvent(new Event('change', { bubbles: true }))
      })

      const submitBtn = modal.querySelector<HTMLButtonElement>('[data-slot="paper-import-submit"]')!
      expect(submitBtn.disabled).toBe(false)
      await act(async () => {
        submitBtn.click()
      })
      await act(async () => {
        await new Promise(r => setTimeout(r, 20))
      })

      expect(importedBody).toMatchObject({ topicId: 't1', identifiers: ['2308.04079'] })
      expect(snapshotCalls).toBeGreaterThanOrEqual(2)
      expect(stage.textContent).toContain('DynamicGS Imported Paper')
      overlay.remove()
    } finally {
      fetchSpy.mockRestore()
    }
  })
})
