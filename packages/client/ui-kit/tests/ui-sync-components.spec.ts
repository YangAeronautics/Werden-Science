// @vitest-environment jsdom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  UnderlineMenu,
  UnderlineMenuBar,
  UnderlineMenuContent,
  UnderlineMenuItem,
  UnderlineMenuTrigger,
} from '../src/client/registry/ui/underline-tabs.tsx'
import { AnchorBadge } from '../src/client/registry/ui/anchor-badge.tsx'
import { FileTree, FileTreeFile, FileTreeFolder } from '../src/client/registry/ui/file-tree.tsx'
import { Carousel, CarouselItem } from '../src/client/registry/ui/carousel.tsx'
import { TexVisualEditor } from '../src/client/registry/blocks/agent-ui/tex-visual-editor.tsx'

let host: HTMLElement
let root: Root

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
  vi.stubGlobal('matchMedia', (media: string) => ({
    media,
    matches: false,
    onchange: null,
    addEventListener() {},
    removeEventListener() {},
    addListener() {},
    removeListener() {},
    dispatchEvent: () => false,
  }))
  Object.defineProperty(HTMLElement.prototype, 'scrollTo', {
    configurable: true,
    value: () => undefined,
  })
  host = document.createElement('div')
  host.dataset.werdenUi = ''
  document.body.append(host)
  root = createRoot(host)
})

afterEach(async () => {
  await act(async () => {
    root.unmount()
  })
  expect(host.childNodes).toHaveLength(0)
  host.remove()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('ui-sync newly synced components smoke render', () => {
  it('renders UnderlineMenuBar with compact, borderless, and foreground tone props', async () => {
    await act(async () => {
      root.render(
        createElement(
          UnderlineMenuBar,
          { size: 'compact', borderless: true, tone: 'foreground', activeValue: 'overview' },
          createElement(
            UnderlineMenu,
            { value: 'overview' },
            createElement(UnderlineMenuTrigger, null, '概览'),
            createElement(
              UnderlineMenuContent,
              null,
              createElement(UnderlineMenuItem, null, '摘要'),
            ),
          ),
          createElement(
            UnderlineMenu,
            { value: 'evidence' },
            createElement(UnderlineMenuTrigger, null, '证据'),
            createElement(
              UnderlineMenuContent,
              null,
              createElement(UnderlineMenuItem, null, '锚点'),
            ),
          ),
        ),
      )
    })

    const bar = host.querySelector('[data-slot="underline-menu-bar"]')
    expect(bar).not.toBeNull()
    expect(bar?.className).toContain('gap-4')
    expect(bar?.className).not.toContain('border-b')

    const indicator = host.querySelector('[data-slot="underline-menu-indicator"]')
    expect(indicator?.className).toContain('bg-foreground')

    const triggers = host.querySelectorAll('[data-slot="underline-menu-trigger"]')
    expect(triggers).toHaveLength(2)
    expect(triggers[0]?.getAttribute('data-active')).toBe('true')
    expect(triggers[0]?.className).toContain('h-9')
    expect(triggers[0]?.className).toContain('text-xs')
  })

  it('renders AnchorBadge anchored around target content', async () => {
    await act(async () => {
      root.render(
        createElement(
          AnchorBadge.Anchor,
          null,
          createElement('span', null, '文献库'),
          createElement(
            AnchorBadge,
            { variant: 'soft', color: 'accent', size: 'sm', placement: 'top-right' },
            12,
          ),
        ),
      )
    })

    const anchor = host.querySelector('[data-slot="anchor-badge-anchor"]')
    const badge = host.querySelector('[data-slot="anchor-badge"]')
    const label = host.querySelector('[data-slot="anchor-badge-label"]')
    expect(anchor?.textContent).toContain('文献库')
    expect(badge?.getAttribute('data-variant')).toBe('soft')
    expect(badge?.getAttribute('data-color')).toBe('accent')
    expect(badge?.getAttribute('data-size')).toBe('sm')
    expect(badge?.getAttribute('data-placement')).toBe('top-right')
    expect(label?.textContent).toBe('12')
  })

  it('renders FileTree with stickyFolders enabled', async () => {
    await act(async () => {
      root.render(
        createElement(
          FileTree,
          { stickyFolders: true, defaultExpanded: ['src'], defaultSelected: 'src/main.tex' },
          createElement(
            FileTreeFolder,
            { id: 'src', name: 'src' },
            createElement(FileTreeFile, { id: 'src/main.tex', name: 'main.tex' }),
          ),
          createElement(FileTreeFile, { id: 'readme', name: 'README.md' }),
        ),
      )
    })

    const tree = host.querySelector('[role="tree"][data-slot="file-tree"]')
    expect(tree).not.toBeNull()

    const folderRow = host.querySelector('[role="treeitem"][data-id="src"]')
    expect(folderRow?.getAttribute('aria-expanded')).toBe('true')
    expect(folderRow?.className).toContain('sticky')

    const selectedFile = host.querySelector('[role="treeitem"][data-id="src/main.tex"]')
    expect(selectedFile?.getAttribute('data-selected')).toBe('true')
    expect(selectedFile?.textContent).toContain('main.tex')
  })

  it('renders Carousel with slide items, arrows, and dots', async () => {
    await act(async () => {
      root.render(
        createElement(
          Carousel,
          { 'aria-label': '图表画廊' },
          createElement(CarouselItem, null, createElement('div', null, 'Slide 1')),
          createElement(CarouselItem, null, createElement('div', null, 'Slide 2')),
        ),
      )
    })

    const carousel = host.querySelector('[data-slot="carousel"][aria-roledescription="carousel"]')
    expect(carousel?.getAttribute('aria-label')).toBe('图表画廊')
    expect(host.querySelector('[data-slot="carousel-track"]')).not.toBeNull()
    expect(host.querySelector('button[aria-label="Previous slide"]')).not.toBeNull()
    expect(host.querySelector('button[aria-label="Next slide"]')).not.toBeNull()

    const slides = host.querySelectorAll('[data-slot="carousel-item"]')
    expect(slides).toHaveLength(2)
    expect(slides[0]?.getAttribute('aria-label')).toBe('1 of 2')
    expect(slides[1]?.getAttribute('aria-label')).toBe('2 of 2')
    expect(host.querySelectorAll('[data-slot="carousel-dots"] button')).toHaveLength(2)
  })

  it('renders TexVisualEditor paper projection and multi-file source pane', async () => {
    const texSource = [
      '\\documentclass{article}',
      '\\title{Smoke Title}',
      '\\begin{document}',
      '\\section{Intro}',
      'Inline math $x^2$ here.',
      '\\input{sections/methods}',
      '\\end{document}',
      '',
    ].join('\n')

    await act(async () => {
      root.render(
        createElement(TexVisualEditor, {
          source: texSource,
          path: 'main.tex',
          files: { 'sections/methods.tex': 'Methods text.\n' },
          onChange: vi.fn(),
          onChangeFile: vi.fn(),
        }),
      )
    })

    expect(host.querySelector('[data-slot="block-tex-visual"]')).not.toBeNull()
    expect(host.querySelector('[data-slot="tex-paper"]')).not.toBeNull()
    expect(host.querySelector('[data-tex-block="heading"]')?.textContent).toContain('Intro')
    expect(host.querySelector('[data-slot="math-tex"]')).not.toBeNull()
    expect(host.querySelector('[data-slot="tex-included-file"]')?.textContent).toContain('Methods text.')
    expect(host.querySelector<HTMLSelectElement>('select[aria-label="源码文件"]')?.value).toBe('main.tex')
    expect(host.querySelector<HTMLTextAreaElement>('textarea[aria-label="main.tex 源码"]')?.value).toBe(texSource)
  })
})
