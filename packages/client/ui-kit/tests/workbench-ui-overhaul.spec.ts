// @vitest-environment jsdom
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

import { request } from '../src/client/hub-http.ts'
import * as researchTheme from '../src/client/research-theme.ts'
import {
  RESEARCH_SKIN_IDS,
  computeHostFrameTokens,
  normalizeResearchSkin,
  resolveColorMode,
  skinPalette,
} from '../src/client/research-theme.ts'
import { cleanQuoteText, cleanSessionTitle, unescapeMarkdownText } from '../src/client/text-cleaning.ts'
import { metricColumnLabel } from '../src/client/registry/blocks/agent-ui/research-workbench/experiment-library-helpers.ts'
import { pinCollapsedHostGrid } from '../src/client/registry/blocks/agent-ui/research-workbench/research-host-grid.ts'
import { MAIN_ENTRIES } from '../src/client/registry/blocks/agent-ui/research-workbench/research-sidebar.tsx'
import { CapabilityMarketPanel } from '../src/client/capability-market-panel.tsx'
import { MarketHubPanel } from '../src/client/market-hub-panel.tsx'
import { ForumUnavailable } from '../src/client/forum/forum-ui.tsx'

const originalAct = (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT
;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

beforeEach(() => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
})

afterEach(() => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = originalAct
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

function oklchL(value: string): number {
  const match = /^oklch\(\s*([\d.]+)\s+/.exec(value)
  if (!match) throw new Error(`not an oklch color: ${value}`)
  return Number(match[1])
}

it('keeps appearance to 9 skins × light/dark with every palette coming from the generated Agent-UI themes', () => {
  expect(RESEARCH_SKIN_IDS).toHaveLength(9)
  expect(MAIN_ENTRIES.map(entry => entry.label)).toEqual(['对话', '智能体', '素材库', '科研能力库', '工坊', '论坛'])
  // The retired frame-mode axis and its hand-maintained palettes must not come back.
  for (const retired of ['RESEARCH_FRAME_MODE_IDS', 'RESEARCH_FRAME_MODE_META', 'DEEP_FRAME_PALETTES', 'normalizeResearchFrameMode', 'resolveFrameColorMode']) {
    expect(researchTheme).not.toHaveProperty(retired)
  }

  const css = readFileSync(resolve(import.meta.dirname, '../src/client/registry/styles/research-cross-shell.css'), 'utf8')
  expect(css).not.toContain('!important')
  expect(css).not.toMatch(/#[0-9a-fA-F]{3,8}\b/)
  expect(css).not.toMatch(/:root\s*\{/)
  expect(css).not.toContain('data-frame-mode')
  // Cross-shell rules may only reference semantic tokens, never re-declare a skin palette.
  expect(css).not.toMatch(/--(?:background|foreground|card|sidebar|primary|border):/)

  for (const id of RESEARCH_SKIN_IDS) {
    const light = skinPalette(id, 'light')
    const dark = skinPalette(id, 'dark')
    // Depth ladder holds in both modes: dark keeps sidebar < stage < card, light keeps a near-white card.
    expect(oklchL(dark['sidebar']!)).toBeLessThan(oklchL(dark['background']!))
    expect(oklchL(dark['background']!)).toBeLessThan(oklchL(dark['card']!))
    expect(oklchL(light['card']!)).toBeGreaterThan(0.95)
    // Every skin keeps its own dark palette instead of collapsing to one neutral grey.
    if (id !== 'studio') expect(dark['primary']).not.toBe(skinPalette('studio', 'dark')['primary'])
  }
})

it('normalizes skins, resolves the light/dark preference and projects host frame tokens from the active skin', () => {
  expect(normalizeResearchSkin('forest')).toBe('forest')
  expect(normalizeResearchSkin('not-a-skin')).toBe('studio')

  expect(resolveColorMode('dark', 'light')).toBe('dark')
  expect(resolveColorMode('light', 'dark')).toBe('light')
  expect(resolveColorMode('system', 'dark')).toBe('dark')
  expect(resolveColorMode('system')).toBe('light')

  for (const mode of ['light', 'dark'] as const) {
    const tokens = computeHostFrameTokens('ocean', mode)
    expect(tokens['--dsw-specific-sidebar-fill']?.light).toBe(skinPalette('ocean', mode)['sidebar'])
    expect(tokens['--dsw-alias-bg-base']?.dark).toBe(skinPalette('ocean', mode)['sidebar'])
    expect(tokens['--dsw-alias-border-l3']?.light).toBe('transparent')
  }
  expect(computeHostFrameTokens('studio', 'light')['--dsw-specific-sidebar-fill']?.light).toContain('oklch(0.954')
  // Unknown skins fall back to studio rather than throwing.
  expect(computeHostFrameTokens('neon' as never, 'dark')).toEqual(computeHostFrameTokens('studio', 'dark'))
})

it('forum shell aliases its private tokens onto the active skin instead of a separate paper palette', () => {
  const tokenCss = readFileSync(resolve(import.meta.dirname, '../src/client/werden-tokens.css'), 'utf8')
  const forum = tokenCss.slice(tokenCss.indexOf('Forum shell'))
  const lightBlock = forum.slice(0, forum.indexOf('/* D4 code highlighting'))
  // Surface, ink, accent, line and card tokens resolve to workbench semantic tokens.
  for (const [token, value] of [
    ['--forum-paper', 'var(--background)'], ['--forum-ink', 'var(--foreground)'], ['--forum-muted', 'var(--muted-foreground)'],
    ['--forum-accent', 'var(--primary)'], ['--forum-line', 'var(--border)'], ['--forum-card', 'var(--card)'],
    ['--forum-primary-bg', 'var(--primary)'], ['--forum-sans', 'var(--font-ui-sans)'], ['--forum-serif', 'var(--font-ui-sans)'],
    ['--forum-radius', 'var(--radius-md)'], ['--forum-radius-card', 'var(--radius-lg)'],
  ] as const) {
    expect(lightBlock).toContain(`${token}: ${value};`)
  }
  // No literal surface colours and no circular semantic re-map (--background: var(--forum-paper)).
  expect(lightBlock).not.toMatch(/--forum-(?:paper|ink|card|line|accent): oklch\(/)
  expect(lightBlock).not.toMatch(/\n  --(?:background|foreground|card|primary|border): var\(--forum-/)
  // Journal-replica ornaments are gone: no serif stack, double rules or tracked headings.
  expect(forum).not.toContain('Noto Serif SC')
  expect(forum).not.toContain('3px double')
  expect(forum).not.toMatch(/font-family:\s*var\(--forum-serif\)/)
  // Buttons and dialogs follow the Button / Dialog primitives (h-9 / h-8, rounded-lg panel, foreground/35 scrim).
  expect(forum).toMatch(/\.forum-button-primary \{[^}]*height: 36px;/)
  expect(forum).toMatch(/\.forum-button-ghost \{[^}]*height: 32px;/)
  expect(forum).toMatch(/\.forum-confirm-dialog \{[^}]*border-radius: var\(--radius-lg\);/)
  expect(lightBlock).toContain('--forum-overlay: color-mix(in oklch, var(--foreground) 35%, transparent);')
})

it('cleans session titles, markdown escapes and metric column headers without losing meaning', () => {
  expect(unescapeMarkdownText('Effect\\_based\\_approach')).toBe('Effect_based_approach')
  expect(cleanSessionTitle('@"写作\\论文草稿.docx" 水温对透明度影响的研究')).toBe('水温对透明度影响的研究')
  expect(cleanSessionTitle('C:\\Users\\lab\\notes\\水质记录.md')).toBe('水质记录')
  expect(cleanSessionTitle('@"C:\\foo\\bar.md"')).not.toContain('@"')
  expect(cleanQuoteText('Peak heat flux drops by 42\\%\\_under test.')).toBe('Peak heat flux drops by 42%_under test.')
  expect(cleanSessionTitle('')).toBe('未命名会话')

  expect(metricColumnLabel('psnr')).toBe('峰值信噪比')
  expect(metricColumnLabel('single_choice_question_count')).toBe('单选题数量')
  expect(metricColumnLabel('some_new_metric')).toBe('some new metric')
  expect(metricColumnLabel('raw_key', '峰值信噪比 PSNR')).toBe('峰值信噪比 PSNR')
})

it('request applies timeout protection with REQUEST_TIMEOUT and passes external AbortSignal through untouched', async () => {
  const fetchMock = vi.fn((_url: string, init?: RequestInit) => new Promise<Response>((_resolve, reject) => {
    const sig = init?.signal
    if (sig) sig.addEventListener('abort', () => reject(sig.reason ?? new DOMException('Aborted', 'AbortError')), { once: true })
  }))
  vi.stubGlobal('fetch', fetchMock)

  await expect(request('market/catalog', { repo: 'a/b' }, undefined, 'POST', 20)).rejects.toMatchObject({ code: 'REQUEST_TIMEOUT' })
  expect((await fetchMock.mock.results[0]!.value.catch(() => null))).toBeNull()
  const calledSignal = (fetchMock.mock.calls[0]![1] as RequestInit).signal
  expect(calledSignal?.aborted).toBe(true)

  const external = new AbortController()
  const pending = request('catalog/skills', {}, external.signal, 'POST')
  external.abort()
  await expect(pending).rejects.toSatisfy(error => (error as { code?: string }).code !== 'REQUEST_TIMEOUT')
})

it('renders local capabilities before a slow community index resolves and aborts requests on unmount', async () => {
  const signals: AbortSignal[] = []
  vi.stubGlobal('fetch', vi.fn((url: string | URL | Request, init?: RequestInit) => {
    if (init?.signal) signals.push(init.signal)
    const u = String(url)
    if (u.includes('community/market-search')) {
      return new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => reject(init.signal?.reason ?? new DOMException('Aborted', 'AbortError')), { once: true })
      })
    }
    if (u.includes('catalog/skills')) return Promise.resolve(Response.json([]))
    if (u.includes('skills/local-list')) return Promise.resolve(Response.json({ items: [{ id: 'local-fast-skill', description: '本地已就绪技能' }] }))
    if (u.includes('catalog/plugins-and-mcps')) return Promise.resolve(Response.json({ items: [] }))
    if (u.includes('plugins/status')) return Promise.resolve(Response.json({ items: [], degraded: false }))
    return Promise.resolve(Response.json({}))
  }))

  const host = document.createElement('div')
  document.body.append(host)
  const root: Root = createRoot(host)
  await act(async () => { root.render(createElement(CapabilityMarketPanel)) })
  // Flush local promises without resolving the hung community request.
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 10)) })

  expect(host.textContent).toContain('local-fast-skill')
  expect(host.querySelector('[data-slot="capability-market"]')?.getAttribute('data-market-state')).not.toBe('degraded')

  await act(async () => { root.unmount() })
  host.remove()
  expect(signals.length).toBeGreaterThan(0)
  expect(signals.every(signal => signal.aborted)).toBe(true)
})

it('workshop mode requests offlineOnly catalog, hides GitHub repo input and filters local packs by search', async () => {
  const bodies: Record<string, unknown>[] = []
  const packs = [
    { slug: 'tcm-pack', valid: true, preview: { meta: { name: '中医研究包', version: '1.0.0', summary: '中医知识库' }, datasets: [], agents: [], skills: [] } },
    { slug: 'geo-pack', valid: true, preview: { meta: { name: '地质研究包', version: '1.0.0', summary: '地质构造分析' }, datasets: [], agents: [], skills: [] } },
  ]
  vi.stubGlobal('fetch', vi.fn(async (_url: string, init?: RequestInit) => {
    bodies.push(JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>)
    return Response.json({
      repo: 'default', packs: [], installedDatasets: [], installedState: { datasets: [], agents: [], skills: [] },
      workshopPacks: packs, degraded: false, reason: null,
    })
  }))

  const host = document.createElement('div')
  document.body.append(host)
  const root: Root = createRoot(host)
  await act(async () => { root.render(createElement(MarketHubPanel, { mode: 'workshop' })) })
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 10)) })

  expect(bodies[0]?.offlineOnly).toBe(true)
  expect(host.querySelector('[aria-label="GitHub 市场仓库"]')).toBeNull()
  expect(host.querySelector('[data-slot="market-degraded-banner"]')).toBeNull()
  expect(host.textContent).toContain('中医研究包')
  expect(host.textContent).toContain('地质研究包')

  const search = host.querySelector<HTMLInputElement>('[aria-label="搜索本地科研包"]')!
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(search, '地质')
    search.dispatchEvent(new Event('input', { bubbles: true }))
  })
  expect(host.textContent).toContain('地质研究包')
  expect(host.textContent).not.toContain('中医研究包')

  await act(async () => { root.unmount() })
  host.remove()
})

it('ForumUnavailable uses standard non-serif Empty surface and a working retry action', async () => {
  const onRetry = vi.fn()
  const host = document.createElement('div')
  document.body.append(host)
  const root: Root = createRoot(host)
  await act(async () => { root.render(createElement(ForumUnavailable, { onRetry })) })
  const unavailable = host.querySelector('[data-slot="forum-unavailable"]')
  expect(unavailable?.textContent).toContain('社区论坛暂未开放')
  const button = unavailable?.querySelector('button')
  expect(button).not.toBeNull()
  await act(async () => { button!.click() })
  expect(onRetry).toHaveBeenCalledTimes(1)
  await act(async () => { root.unmount() })
  host.remove()
})

it('UnifiedSkillMarket recognizes researchContributionViews prefixed community-market key and defaults to community tab', async () => {
  const { UnifiedSkillMarket } = await import('../src/client/registry/blocks/agent-ui/research-workbench/research-skill-hub.tsx')
  const host = document.createElement('div')
  document.body.append(host)
  const root: Root = createRoot(host)
  await act(async () => {
    root.render(createElement(UnifiedSkillMarket, {
      catalogImport: createElement('div', { 'data-slot': 'test-packs' }, '本地科研包内容'),
      views: [{ id: 'contribution:community-market', label: '科研能力市场', content: createElement('div', { 'data-slot': 'test-community' }, '社区市场内容') }],
    }))
  })
  const tabs = [...host.querySelectorAll('[role="tab"]')]
  expect(tabs.map(tab => tab.textContent)).toEqual(['社区与插件', '科研包与数据集'])
  expect(tabs[0]?.getAttribute('aria-selected')).toBe('true')
  expect(host.querySelector('[data-slot="test-community"]')).not.toBeNull()
  expect(host.querySelector('[data-slot="test-packs"]')).toBeNull()

  await act(async () => { tabs[1]?.click() })
  expect(host.querySelector('[data-slot="test-packs"]')).not.toBeNull()
  expect(host.querySelector('[data-slot="test-community"]')).toBeNull()
  await act(async () => { root.unmount() })
  host.remove()
})

it('ResearchTopbar renders pageTitle fallback on pill-less screens and keeps topbar uncluttered on pill screens', async () => {
  const { ResearchTopbar } = await import('../src/client/registry/blocks/agent-ui/research-workbench/research-topbar.tsx')
  const host = document.createElement('div')
  document.body.append(host)
  const root: Root = createRoot(host)
  const baseProps = {
    demo: false,
    sidebarCollapsed: false,
    detailOpen: false,
    showDetailToggle: false,
    onDetailOpenChange: () => {},
    onExit: () => {},
    announcements: false as const,
    showWindowControls: false,
  }
  await act(async () => {
    root.render(createElement(ResearchTopbar, { ...baseProps, screen: 'workshop', pageTitle: '创造工坊' }))
  })
  expect(host.querySelector('[data-slot="research-topbar-page-title"]')?.textContent).toBe('创造工坊')

  await act(async () => {
    root.render(createElement(ResearchTopbar, {
      ...baseProps,
      screen: 'home',
      pageTitle: '对话',
      viewOptions: [{ id: 'stream', label: '对话' }],
      activeViewId: 'stream',
    }))
  })
  expect(host.querySelector('[data-slot="research-topbar-page-title"]')).toBeNull()
  expect(host.querySelector('[data-slot="research-view-pill"]')?.textContent).toContain('对话')
  await act(async () => { root.unmount() })
  host.remove()
})

it('CapabilityMarketPanel tolerates partial or malformed JSON responses without undefined-state crashes', async () => {
  vi.spyOn(globalThis, 'fetch').mockImplementation(async () =>
    new Response('{}', { status: 200, headers: { 'Content-Type': 'application/json' } }),
  )
  const host = document.createElement('div')
  document.body.append(host)
  const root: Root = createRoot(host)
  await act(async () => { root.render(createElement(CapabilityMarketPanel)) })
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 30)) })
  expect(host.querySelector('[data-slot="capability-market-panel"], section')).not.toBeNull()
  await act(async () => { root.unmount() })
  host.remove()
})

it('cleanSessionTitle strips unclosed attachment refs and dangling conjunctions', async () => {
  const cleaned = cleanSessionTitle('可以参考 @"写作\\1-工作调研\\a.pdf" 和 @"写作\\2-未闭合路径\\b.pdf')
  expect(cleaned).not.toContain('@"')
  expect(cleaned).not.toContain('\\')
  expect(cleaned.endsWith('和')).toBe(false)
  expect(cleaned.startsWith('可以参考')).toBe(true)
})

it('projectCatalog maps literature/manuscript categories independent of tag ordering', async () => {
  const { projectCatalog } = await import('../src/client/skill-catalog.ts')
  expect(projectCatalog({ id: 'citations', name: 'citations', description: '引文核验', tags: ['zh-citation', 'literature'] }).category).toBe('文献检索')
  expect(projectCatalog({ id: 'academic-polish', name: 'academic-polish', description: '润色', tags: ['academic', 'manuscript'] }).category).toBe('写作与排版')
})

it('ResearchSkillHub catalog cards have no fake global switch and offer a real assign action', async () => {
  const { ResearchSkillHub } = await import('../src/client/registry/blocks/agent-ui/research-workbench/research-skill-hub.tsx')
  const onOpenCapabilities = vi.fn()
  const host = document.createElement('div')
  document.body.append(host)
  const root: Root = createRoot(host)
  await act(async () => {
    root.render(createElement(ResearchSkillHub, {
      skills: [{ id: 's1', name: 'paper-polish', category: '写作与排版', summary: '论文润色', kind: 'skill', enabled: false, status: 'ready', tone: 2 }],
      view: 'catalog',
      hideHeader: true,
      onOpenCapabilities,
    }))
  })
  expect(host.querySelector('[role="switch"]')).toBeNull()
  const assignBtn = [...host.querySelectorAll('button')].find(b => b.textContent === '分配给智能体')
  expect(assignBtn).not.toBeNull()
  await act(async () => { assignBtn!.click() })
  expect(onOpenCapabilities).toHaveBeenCalledTimes(1)
  await act(async () => { root.unmount() })
  host.remove()
})

it('CapabilityMarketPanel opens review inside a modal overlay, makes preview primary over zip download, and drops fake bundled preview', async () => {
  vi.spyOn(globalThis, 'fetch').mockImplementation(async input => {
    const url = String(input)
    if (url.includes('community/market-search')) {
      return Response.json({
        items: [
          { kind: 'skill', id: 'community/lab/s1', version: '1.0.0', name: '证据核验技能', description: '逐条核验出处', license: 'MIT', sha256: 'a'.repeat(64), bytes: 42, publisher: 'Lab', path: 'p/s1.zip' },
        ],
      })
    }
    if (url.includes('catalog/skills')) return Response.json([{ id: 'builtin-skill', name: '内置润色', description: '内置润色简介', tags: ['manuscript'] }])
    if (url.includes('skills/community-preview')) {
      return Response.json({
        manifest: { id: 's1', name: '证据核验技能', version: '1.0.0', license: 'MIT', description: '逐条核验出处', publisher: { id: 'lab', displayName: 'Lab' }, artifact: { bytes: 42, sha256: 'a'.repeat(64) } },
        content: '# 完整说明\n这里是真实技能正文',
        canConfirm: true, canInstall: true, findings: [], sha256: 'a'.repeat(64), previewToken: 'tok-1',
      })
    }
    return Response.json({ items: [] })
  })
  const host = document.createElement('div')
  document.body.append(host)
  const root: Root = createRoot(host)
  await act(async () => { root.render(createElement(CapabilityMarketPanel, { onOpenAgents: () => {} })) })
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 20)) })

  const cards = [...host.querySelectorAll('article')]
  const marketCard = cards.find(c => c.textContent?.includes('证据核验技能'))!
  expect(marketCard).not.toBeNull()
  expect(marketCard.textContent).not.toContain('SHA-256:')
  const buttons = [...marketCard.querySelectorAll('button')].map(b => b.textContent)
  expect(buttons[0]).toBe('预览并导入')
  expect(buttons[1]).toContain('下载包')

  await act(async () => {
    [...marketCard.querySelectorAll('button')].find(b => b.textContent === '预览并导入')!.click()
    await new Promise(resolve => setTimeout(resolve, 10))
  })
  const overlay = host.querySelector('[data-slot="market-review-overlay"]')
  expect(overlay).not.toBeNull()
  expect(overlay?.querySelector('[aria-label="Skill 预览"]')).not.toBeNull()
  expect(overlay?.textContent).toContain('这里是真实技能正文')
  // Close preview via 关闭预览 inside modal
  await act(async () => {
    [...overlay!.querySelectorAll('button')].find(b => b.textContent === '关闭预览')!.click()
  })
  expect(host.querySelector('[data-slot="market-review-overlay"]')).toBeNull()

  const bundled = host.querySelectorAll('article')[1]
  expect(bundled?.textContent).toContain('内置技能')
  expect(bundled?.textContent).not.toContain('查看完整说明')
  expect([...bundled!.querySelectorAll('button')].some(b => b.textContent === '分配给智能体')).toBe(true)

  await act(async () => { root.unmount() })
  host.remove()
})

it('MarketHubPanel market mode narrows to datasets without duplicate agent/skill tabs', async () => {
  vi.spyOn(globalThis, 'fetch').mockImplementation(async () => Response.json({
    repo: 'a/b', packs: [], installedDatasets: [], installedState: { datasets: [], agents: [], skills: [] }, workshopPacks: [], degraded: false, reason: null,
  }))
  const host = document.createElement('div')
  document.body.append(host)
  const root: Root = createRoot(host)
  await act(async () => { root.render(createElement(MarketHubPanel, { mode: 'market' })) })
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 20)) })
  expect(host.querySelector('[data-slot="market-tab-agents"]')).toBeNull()
  expect(host.querySelector('[data-slot="market-tab-skills"]')).toBeNull()
  expect(host.querySelector('[data-slot="market-dataset-header"]')?.textContent).toContain('数据集目录')
  await act(async () => { root.unmount() })
  host.remove()
})

it('PathCopyChip supports non-copyable placeholder mode and ComposerMicButton is disabled with explanation', async () => {
  const { PathCopyChip } = await import('../src/client/registry/blocks/agent-ui/research-workbench/settings-primitives.tsx')
  const { ComposerMicButton } = await import('../src/client/registry/blocks/agent-ui/composer-panel.tsx')
  const host = document.createElement('div')
  document.body.append(host)
  const root: Root = createRoot(host)
  await act(async () => {
    root.render(createElement('div', null,
      createElement(PathCopyChip, { value: 'objects/…/', label: '示意路径', copyable: false }),
      createElement(ComposerMicButton),
    ))
  })
  const buttons = [...host.querySelectorAll('button')]
  expect(buttons).toHaveLength(1)
  expect(buttons[0]?.disabled).toBe(true)
  expect(buttons[0]?.getAttribute('title')).toContain('语音输入尚未接入')
  await act(async () => { root.unmount() })
  host.remove()
})

it('ledger display keeps partial note out of inline numbers and writes full minute unit', async () => {
  const { display } = await import('../src/client/registry/blocks/agent-ui/research-workbench/research-ledger-model.ts')
  expect(display('duration', { value: 490_000, partial: true })).toBe('8.2 分钟')
  expect(display('ttft', { value: 45_000, partial: false })).toBe('45 秒')
})

it('batch5: manual experiment entry uses Chinese provenance wording and canvas export labels are unified', () => {
  const expSrc = readFileSync(resolve(process.cwd(), 'packages/client/ui-kit/src/client/registry/blocks/agent-ui/research-workbench/experiment-library-panel.tsx'), 'utf8')
  expect(expSrc).toContain('未绑定原文出处')
  expect(expSrc).not.toContain('快速录入标记为 unanchored')
  const cvSrc = readFileSync(resolve(process.cwd(), 'packages/client/ui-kit/src/client/registry/blocks/agent-ui/research-workbench/research-canvas-view.tsx'), 'utf8')
  expect(cvSrc).toContain('导出课题交付包')
  expect(cvSrc).not.toContain('导出课题交付物')
})

it('batch5: ready model package hides repeated byte counts while downloading package keeps progress', async () => {
  const { EngineSettings } = await import('../src/client/registry/blocks/agent-ui/research-workbench/model-settings.tsx')
  const host = document.createElement('div')
  document.body.append(host)
  const root: Root = createRoot(host)
  await act(async () => {
    root.render(createElement(EngineSettings, {
      data: {
        packages: {
          text: { status: 'ready', received: 310_000_000, total: 310_000_000 },
          vision: { status: 'downloading', received: 120_000_000, total: 309_900_000 },
        },
      },
    }))
  })
  expect(host.textContent).toContain('模型文件已就绪，可直接使用')
  expect(host.textContent).toContain('已下载')
  expect(host.textContent).not.toContain('· / ')
  await act(async () => { root.unmount() })
  host.remove()
})

it('batch5: file import dialog explains where packages come from and uses KB wording', async () => {
  const { AgentSharing } = await import('../src/client/agent-sharing.tsx')
  const host = document.createElement('div')
  document.body.append(host)
  const root: Root = createRoot(host)
  await act(async () => {
    root.render(createElement(AgentSharing, {
      task: { kind: 'file' },
      members: [],
      runtimes: [],
      onClose: () => undefined,
      onCreate: async () => undefined,
      onRefresh: async () => undefined,
      onChat: async () => undefined,
    }))
  })
  const dialog = document.querySelector('[role="dialog"]') ?? document.body
  expect(dialog.textContent).toContain('180 KB 以内')
  expect(dialog.textContent).toContain('分享智能体包')
  expect(dialog.textContent).not.toContain('KiB')
  await act(async () => { root.unmount() })
  host.remove()
})

it('batch5: topic library recent-7-days empty state offers a one-click reset to all time', async () => {
  const { TopicLibrary } = await import('../src/client/topic-intake/library.tsx')
  const oldSession = {
    id: 'sess-old-1', kind: 'session', title: '十天前的实验复盘', source: 'dsh',
    directory: '', updatedAt: Date.now() - 10 * 86400_000, readable: true, revision: 'v1',
  }
  vi.stubGlobal('fetch', vi.fn(async (url: string | URL | Request) => {
    const u = String(url)
    if (u.includes('intake/capabilities')) {
      return Response.json({ enabled: false, consent: false, picker: 'none', model: null, degraded: false, reason: null })
    }
    return Response.json({ items: [oldSession], revision: 1 })
  }))
  const host = document.createElement('div')
  document.body.append(host)
  const root: Root = createRoot(host)
  const topic = { id: 't1', title: '测试课题', updatedAt: 1, sessionCount: 1, objectCount: 0, question: '', folderNames: [] }
  await act(async () => {
    root.render(createElement(TopicLibrary, {
      topic, version: 0, onBack: () => undefined, onEdit: () => undefined, onRefresh: async () => undefined,
    }))
  })
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 20)) })
  expect(host.textContent).toContain('十天前的实验复盘')

  const clickBtn = async (label: string) => {
    const btn = [...host.querySelectorAll('button')].find(el => el.textContent?.trim() === label)
    expect(btn).toBeDefined()
    await act(async () => { btn!.click() })
  }
  await clickBtn('最近 7 天')
  expect(host.textContent).toContain('最近 7 天没有新的记录')
  expect(host.textContent).not.toContain('十天前的实验复盘')
  await clickBtn('查看全部时间')
  expect(host.textContent).toContain('十天前的实验复盘')
  await act(async () => { root.unmount() })
  host.remove()
})

it('batch5: host-only active plugin renders a coherent status line without duplicated phrasing', async () => {
  vi.stubGlobal('fetch', vi.fn((url: string | URL | Request) => {
    const u = String(url)
    if (u.includes('community/market-search')) return Promise.resolve(Response.json({ items: [] }))
    if (u.includes('catalog/skills')) return Promise.resolve(Response.json([]))
    if (u.includes('skills/local-list')) return Promise.resolve(Response.json({ items: [] }))
    if (u.includes('catalog/plugins-and-mcps')) {
      return Promise.resolve(Response.json({
        items: [{ id: 'include:werden-math', name: 'werden-math', kind: 'plugin', status: 'available', hostStatus: 'active' }],
        degraded: false, reason: null,
      }))
    }
    if (u.includes('plugins/status')) return Promise.resolve(Response.json({ items: [], degraded: false }))
    return Promise.resolve(Response.json({ items: [] }))
  }))
  const host = document.createElement('div')
  document.body.append(host)
  const root: Root = createRoot(host)
  await act(async () => { root.render(createElement(CapabilityMarketPanel)) })
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 20)) })
  expect(host.textContent).toContain('状态：运行中（已发现）')
  expect(host.textContent).not.toContain('运行中 · 已发现')
  await act(async () => { root.unmount() })
  host.remove()
})
it('round6: featured star badge sits on outer corner with thin ring and never covers avatar face', async () => {
  const { ResearchAgentAvatar } = await import('../src/client/registry/ui/research-agent-avatar.tsx')
  const host = document.createElement('div')
  document.body.append(host)
  const root: Root = createRoot(host)
  await act(async () => {
    root.render(createElement(ResearchAgentAvatar, { agent: 'coordinator', size: 24, featured: true, decorative: true }))
  })
  const badge = host.querySelector('[data-slot="research-agent-featured-badge"]') as HTMLElement
  expect(badge).not.toBeNull()
  expect(badge.className).toContain('-right-1.5')
  expect(badge.className).toContain('ring-1')
  expect(badge.className).not.toContain('ring-2')
  expect(badge.className).toContain('size-3')
  await act(async () => { root.unmount() })
  host.remove()
})

it('round6: pinCollapsedHostGrid sets 0px track and restores exact saved expanded inline track without observer races', () => {
  const grid = document.createElement('div')
  grid.style.gridTemplateColumns = '56px minmax(0px, 1fr) minmax(0px, 0px)'
  document.body.append(grid)
  const dispose = pinCollapsedHostGrid(grid, '280px minmax(0px, 1fr) minmax(0px, 0px)')
  expect(grid.style.gridTemplateColumns.startsWith('0px')).toBe(true)
  dispose()
  expect(grid.style.gridTemplateColumns.startsWith('280px')).toBe(true)
  // Fallback without saved expanded value restores prior inline track.
  const d2 = pinCollapsedHostGrid(grid)
  d2()
  expect(grid.style.gridTemplateColumns.startsWith('280px')).toBe(true)
  grid.remove()
})

it('round6: agent dropdown rows have uniform height and single-line truncated subtitle; icons share 1.5px stroke', async () => {
  const { ResearchAgentPresetSelect } = await import('../src/client/registry/blocks/agent-ui/research-workbench/research-agent-select.tsx')
  const agents = [
    { id: 'werden-supervisor', name: '小准', role: '总控', kind: 'auto', description: '统筹派活并说明很长的一段职责描述用来验证单行截断不会把卡片撑成三行' },
    { id: 'agent-2', name: '科研构想', role: 'ideation', kind: 'preset' },
  ]
  const host = document.createElement('div')
  document.body.append(host)
  const root: Root = createRoot(host)
  await act(async () => {
    root.render(createElement(ResearchAgentPresetSelect, { agents: agents as never, activeAgentId: 'werden-supervisor', onActiveAgentChange: () => undefined }))
  })
  const trigger = host.querySelector('button')!
  await act(async () => { trigger.click() })
  const items = [...document.querySelectorAll<HTMLElement>('[data-slot="research-agent-preset"]')]
  expect(items).toHaveLength(2)
  for (const item of items) {
    expect(item.className).toContain('h-14')
    const sub = item.querySelectorAll('span')[2]
    expect(item.textContent?.length).toBeGreaterThan(0)
    expect(item.querySelector('.truncate')).not.toBeNull()
    void sub
  }
  const css = readFileSync(resolve(process.cwd(), 'packages/client/ui-kit/src/client/registry/styles/research-cross-shell.css'), 'utf8')
  expect(css).toContain('[data-werden-ui] svg.lucide')
  expect(css).toContain('stroke-width: 1.5')
  await act(async () => { root.unmount() })
  host.remove()
})

it('round6: forum bridge plugin is enabled in bundle patch and forum entry avoids nested token-resetting roots', () => {
  const yml = readFileSync(resolve(process.cwd(), 'packages/bundle/science/cordis.patch.yml'), 'utf8')
  const forumIdx = yml.indexOf('id: werden-forum')
  expect(forumIdx).toBeGreaterThan(0)
  expect(yml.slice(forumIdx, forumIdx + 120)).not.toContain('disabled: true')
  const entrySrc = readFileSync(resolve(process.cwd(), 'packages/client/ui-kit/src/client/forum/forum-entry.tsx'), 'utf8')
  expect(entrySrc).not.toContain('data-werden-ui=""')
})

it('round7: motion stylesheet has no !important, audit helpers cover mapping and workshop empty state offers direct creation action', async () => {
  const motionCss = readFileSync(resolve(process.cwd(), 'packages/client/ui-kit/src/client/registry/styles/agent-ui-motion.css'), 'utf8')
  expect(motionCss).toContain('prefers-reduced-motion')
  expect(motionCss).not.toContain('!important')

  expect(metricColumnLabel('bleu')).toBe('BLEU 分数')
  expect(metricColumnLabel('specification')).toBe('规范符合度')
  const topHelpers = await import('../src/client/experiment-library-helpers.ts')
  expect(topHelpers.formatMetricDisplay('bleu').primaryLabel).toContain('BLEU 分数')
  expect(topHelpers.formatMetricDisplay('specification').primaryLabel).toContain('规范符合度')

  vi.stubGlobal('fetch', vi.fn(async () => Response.json({
    repo: 'default', packs: [], installedDatasets: [],
    installedState: { datasets: [], agents: [], skills: [] },
    workshopPacks: [], degraded: false, reason: null,
  })))
  const onExitToCreationMode = vi.fn()
  const host = document.createElement('div')
  document.body.append(host)
  const root: Root = createRoot(host)
  await act(async () => {
    root.render(createElement(MarketHubPanel, { mode: 'workshop', onExitToCreationMode }))
  })
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 20)) })
  expect(host.textContent).toContain('还没有本地科研包草稿')
  expect(host.textContent).not.toContain('workshop/')
  expect(host.textContent).not.toContain('前往创造模式制作')
  const createBtn = [...host.querySelectorAll('button')].find(b => b.textContent?.trim() === '去对话里制作')
  expect(createBtn).toBeDefined()
  await act(async () => { createBtn!.click() })
  expect(onExitToCreationMode).toHaveBeenCalledOnce()
  await act(async () => { root.unmount() })
  host.remove()
})

it('round7: library toolbar wraps on narrow container and copy avoids raw internal jargon', () => {
  const librarySrc = readFileSync(resolve(process.cwd(), 'packages/client/ui-kit/src/client/registry/blocks/agent-ui/research-workbench/research-library.tsx'), 'utf8')
  expect(librarySrc).toContain('@3xl/library:basis-auto')
  expect(librarySrc).toContain('data-slot="legacy-upgrade-banner" className="flex min-w-0 flex-wrap items-center gap-2 text-xs"')

  const settingsSrc = readFileSync(resolve(process.cwd(), 'packages/client/ui-kit/src/client/registry/blocks/agent-ui/research-workbench/research-settings.tsx'), 'utf8')
  expect(settingsSrc).toContain('aria-label="点击遮罩关闭设置"')

  const sharingSrc = readFileSync(resolve(process.cwd(), 'packages/client/ui-kit/src/client/agent-sharing.tsx'), 'utf8')
  expect(sharingSrc).toContain('技术详情（校验指纹）')

  const sidebarSrc = readFileSync(resolve(process.cwd(), 'packages/client/ui-kit/src/client/registry/blocks/agent-ui/research-workbench/research-sidebar.tsx'), 'utf8')
  expect(sidebarSrc).toContain('使用统一科研账号登录')
  expect(sidebarSrc).not.toContain('统一科研账号（OIDC）')

  const marketSrc = readFileSync(resolve(process.cwd(), 'packages/client/ui-kit/src/client/capability-market-panel.tsx'), 'utf8')
  expect(marketSrc).not.toContain('的版本与 SHA-256')
  expect(marketSrc).not.toContain('未就绪 · degraded:')
  expect(marketSrc).not.toContain('64 KiB')
  expect(marketSrc).not.toContain('32 KiB')

  const marketHubSrc = readFileSync(resolve(process.cwd(), 'packages/client/ui-kit/src/client/market-hub-panel.tsx'), 'utf8')
  expect(marketHubSrc).toContain('技术详情（校验指纹）')
  expect(marketHubSrc).not.toContain('· SHA-256：{installModal.preview.manifestSha256')

  const tokenCss = readFileSync(resolve(process.cwd(), 'packages/client/ui-kit/src/client/werden-tokens.css'), 'utf8')
  expect(tokenCss).toContain('[data-werden-ui] [data-slot="forum-shell"],')
  expect(tokenCss).toContain('[data-werden-ui] [data-slot="forum-shell"].forum-shell-unavailable,')
  const crossShellCss = readFileSync(resolve(process.cwd(), 'packages/client/ui-kit/src/client/registry/styles/research-cross-shell.css'), 'utf8')
  expect(crossShellCss).toContain('[data-werden-ui] [data-slot="forum-shell"],')
})

it('round8: first-run form controls carry accessible labels, low-opacity secondary text is removed, and badges meet readability baseline', () => {
  const firstRunSrc = readFileSync(resolve(process.cwd(), 'packages/client/ui-kit/src/client/registry/blocks/agent-ui/research-workbench/research-first-run-flow.tsx'), 'utf8')
  expect(firstRunSrc).toContain('htmlFor={`firstrun-secret-${item.id}`}')
  expect(firstRunSrc).toContain('id={`firstrun-secret-${item.id}`}')
  expect(firstRunSrc).toContain('aria-label="搜索内置高校"')
  expect(firstRunSrc).toContain('htmlFor={`firstrun-path-${item.id}`}')
  expect(firstRunSrc).toContain('htmlFor={`firstrun-extra-${item.id}`}')
  expect(firstRunSrc).toContain('htmlFor="firstrun-topic-title"')
  expect(firstRunSrc).toContain('id="firstrun-topic-core-question"')

  const intakeCss = readFileSync(resolve(process.cwd(), 'packages/client/ui-kit/src/client/topic-intake/style.css'), 'utf8')
  expect(intakeCss).not.toContain('.wi-history-count { font-variant-numeric: tabular-nums; opacity: .75')
  expect(intakeCss).not.toContain('.wi-history-time { font-size: 10.5px; color: var(--muted-foreground); opacity: .68')
  expect(intakeCss).toContain('.wi-reader-note { font-size: 12px;')
  expect(intakeCss).toContain('.wi-storage summary { min-height: 24px; padding-block: 2px;')

  const paperTableSrc = readFileSync(resolve(process.cwd(), 'packages/client/ui-kit/src/client/registry/ui/paper-table.tsx'), 'utf8')
  expect(paperTableSrc).toContain('"bg-success/15 text-foreground"')
  expect(paperTableSrc).not.toContain('text-muted-foreground/50')
  expect(paperTableSrc).not.toContain('text-muted-foreground/75')
  expect(paperTableSrc).not.toContain('text-muted-foreground/80')

  const marketSrc = readFileSync(resolve(process.cwd(), 'packages/client/ui-kit/src/client/capability-market-panel.tsx'), 'utf8')
  expect(marketSrc).not.toContain('mt-auto pt-1 text-2xs text-muted-foreground')
  expect(marketSrc).not.toContain('mt-auto text-2xs text-muted-foreground')
  expect(marketSrc).not.toContain('bg-success/10 px-2 py-0.5 text-xs font-medium text-success')

  const sessionListSrc = readFileSync(resolve(process.cwd(), 'packages/client/ui-kit/src/client/registry/blocks/session/session-list.tsx'), 'utf8')
  expect(sessionListSrc).not.toContain('text-muted-foreground/75 tabular-nums')

  const librarySrc = readFileSync(resolve(process.cwd(), 'packages/client/ui-kit/src/client/registry/blocks/agent-ui/research-workbench/research-library.tsx'), 'utf8')
  expect(librarySrc).not.toContain('placeholder:text-muted-foreground/70')
  expect(librarySrc).not.toContain('text-muted-foreground/80 tabular-nums')

  const settingsSrc = readFileSync(resolve(process.cwd(), 'packages/client/ui-kit/src/client/registry/blocks/agent-ui/research-workbench/research-settings.tsx'), 'utf8')
  expect(settingsSrc).toContain('inline-flex min-h-6 cursor-pointer items-center text-xs text-muted-foreground')
})
