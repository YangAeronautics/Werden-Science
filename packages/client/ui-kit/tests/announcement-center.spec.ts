// @vitest-environment jsdom
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { ResearchAnnouncementCenter } from '../src/client/registry/blocks/agent-ui/announcement-center/announcement-center.tsx'
import { ResearchTopbar } from '../src/client/registry/blocks/agent-ui/research-workbench/research-topbar.tsx'
import {
  createStaticResearchAnnouncementSource,
  localResearchAnnouncements,
  localResearchAnnouncementSource,
  normalizeResearchAnnouncements,
  parseResearchAnnouncementFeed,
  safeAnnouncementUrl,
  sampleResearchAnnouncements,
  type ResearchAnnouncement,
} from '../src/client/registry/lib/research-announcement.ts'

vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)

class ResizeObserverStub {
  observe(): void {}
  unobserve(): void {}
  disconnect(): void {}
}

const roots: Array<{ root: Root; host: HTMLElement }> = []
const STORAGE_KEY = 'werden.test.announcements.read'
const SRC = resolve(import.meta.dirname, '../src/client')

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
  Object.defineProperty(Element.prototype, 'scrollIntoView', { configurable: true, value: () => undefined })
})

beforeEach(() => {
  vi.stubGlobal('ResizeObserver', ResizeObserverStub)
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  window.localStorage.clear()
})

afterEach(async () => {
  while (roots.length > 0) {
    const entry = roots.pop()!
    await act(async () => entry.root.unmount())
    entry.host.remove()
  }
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  window.localStorage.clear()
  document.body.replaceChildren()
})

async function mount(node: React.ReactElement): Promise<HTMLElement> {
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  roots.push({ root, host })
  await act(async () => {
    root.render(node)
  })
  return host
}

async function flushUi(): Promise<void> {
  await act(async () => {
    await new Promise(resolve => setTimeout(resolve, 20))
  })
}

/** Radix popover triggers need the pointerdown + click sequence (same as composer-model-picker.spec.ts). */
async function openBell(el: Element): Promise<void> {
  await act(async () => {
    el.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, button: 0 }))
    el.click()
  })
}

function topbarProps(extra: Record<string, unknown> = {}) {
  return {
    demo: false,
    sidebarCollapsed: false,
    detailOpen: false,
    showDetailToggle: true,
    showWindowControls: true,
    onDetailOpenChange: () => undefined,
    onExit: () => undefined,
    ...extra,
  }
}

function query<T extends Element = HTMLElement>(host: ParentNode, slot: string): T {
  const node = host.querySelector<T>(`[data-slot="${slot}"]`)
  if (!node) throw new Error(`missing [data-slot="${slot}"]`)
  return node
}

describe('research topbar announcement entry', () => {
  it('renders the bell in the right cluster before the detail toggle using the empty local feed', async () => {
    expect(localResearchAnnouncements).toHaveLength(0)
    expect(await localResearchAnnouncementSource.load()).toEqual([])

    const host = await mount(
      createElement(
        'div',
        { 'data-werden-ui': '' },
        createElement(ResearchTopbar, topbarProps()),
      ),
    )
    const header = query(document, 'research-topbar')
    const rightCluster = header.lastElementChild as HTMLElement
    const bell = query(rightCluster, 'announcement-trigger')
    const detail = query(rightCluster, 'research-topbar-detail')
    expect(bell.compareDocumentPosition(detail) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(bell.getAttribute('aria-label')).toBe('公告与版本更新')
    expect(bell.querySelector('[data-slot="announcement-unread-dot"]')).toBeNull()
    expect(bell.getAttribute('aria-haspopup')).toBe('dialog')
    expect(rightCluster.querySelector('[data-slot="research-window-close"]')).toBeTruthy()

    await openBell(bell)
    const panel = query(document, 'announcement-panel')
    expect(panel.getAttribute('role')).toBe('dialog')
    expect(query(panel, 'announcement-empty').textContent).toContain('暂无公告')
    expect(query(panel, 'announcement-summary').textContent).toBe('暂无公告与更新')
    expect(query(panel, 'announcement-mark-all-read').hasAttribute('disabled')).toBe(true)
    expect(panel.querySelector('[data-slot="announcement-item"]')).toBeNull()
  })

  it('hides the bell when announcements={false} but keeps the other right-cluster actions', async () => {
    const host = await mount(createElement(ResearchTopbar, topbarProps({ announcements: false })))
    expect(host.querySelector('[data-slot="announcement-trigger"]')).toBeNull()
    expect(query(document, 'research-topbar-detail')).toBeTruthy()
    expect(query(document, 'research-window-close')).toBeTruthy()
  })

  it('shows unread count and dot when the host passes items', async () => {
    const host = await mount(
      createElement(
        ResearchTopbar,
        topbarProps({ announcements: { items: sampleResearchAnnouncements } }),
      ),
    )
    const bell = query(document, 'announcement-trigger')
    expect(bell.getAttribute('aria-label')).toBe('公告与版本更新，3 条未读')
    expect(bell.querySelector('[data-slot="announcement-unread-dot"]')).toBeTruthy()
    await openBell(bell)
    const panel = query(document, 'announcement-panel')
    expect(panel.querySelectorAll('[data-slot="announcement-item"]')).toHaveLength(3)
    expect(panel.querySelector('[data-slot="announcement-item"]')?.getAttribute('data-type')).toBe('release')
  })
})

describe('ResearchAnnouncementCenter behaviour', () => {
  it('shows unread dot, sorted types, pinned badge, expansion, mark-all-read and localStorage persistence', async () => {
    const host = await mount(
      createElement(ResearchAnnouncementCenter, {
        items: sampleResearchAnnouncements,
        storageKey: STORAGE_KEY,
      }),
    )
    const trigger = query(document, 'announcement-trigger')
    expect(trigger.getAttribute('aria-label')).toBe('公告与版本更新，3 条未读')
    expect(trigger.querySelector('[data-slot="announcement-unread-dot"]')).toBeTruthy()
    expect(window.localStorage.getItem(STORAGE_KEY)).toBeNull()
    expect(document.querySelector('[data-slot="announcement-panel"]')).toBeNull()

    await openBell(trigger)
    const panel = query(document, 'announcement-panel')
    expect(trigger.getAttribute('aria-expanded')).toBe('true')
    const headingId = panel.getAttribute('aria-labelledby')
    expect(headingId).toBeTruthy()
    expect(document.getElementById(headingId!)?.textContent).toBe('公告与版本更新')
    expect(panel.className).toContain('w-[min(22rem,calc(100vw-1rem))]')
    expect(panel.className).toContain('max-w-[calc(100vw-1rem)]')
    expect(query(panel, 'announcement-summary').textContent).toBe('3 条未读 · 共 3 条')

    const rows = Array.from(panel.querySelectorAll<HTMLElement>('[data-slot="announcement-item"]'))
    expect(rows.map(row => row.getAttribute('data-type'))).toEqual(['release', 'announcement', 'link'])
    expect(rows[0]!.getAttribute('data-pinned')).toBe('true')
    expect(rows[0]!.textContent).toContain('置顶')
    expect(query(rows[0]!, 'announcement-item-type').textContent).toContain('版本更新')
    expect(query(rows[1]!, 'announcement-item-type').textContent).toContain('公告')
    expect(query(rows[2]!, 'announcement-item-type').textContent).toContain('链接')
    expect(query(rows[0]!, 'announcement-item-date').getAttribute('datetime')).toBe('2026-12-25')

    // Expanding a body item marks it read and exposes aria-expanded / aria-controls.
    const bodyTrigger = query(rows[0]!, 'announcement-item-trigger')
    expect(bodyTrigger.getAttribute('aria-expanded')).toBe('false')
    await act(async () => bodyTrigger.click())
    expect(bodyTrigger.getAttribute('aria-expanded')).toBe('true')
    const body = document.getElementById(bodyTrigger.getAttribute('aria-controls')!)
    expect(body?.getAttribute('data-slot')).toBe('announcement-item-body')
    expect(body?.textContent).toContain('点击顶栏右侧的铃铛')
    expect(rows[0]!.getAttribute('data-unread')).toBe('false')
    expect(trigger.getAttribute('aria-label')).toBe('公告与版本更新，2 条未读')
    expect(JSON.parse(window.localStorage.getItem(STORAGE_KEY)!)).toEqual(['sample-release-announcement-center'])

    // Mark all read: dot disappears, aria-label drops the count, button disables.
    const markAll = query<HTMLButtonElement>(panel, 'announcement-mark-all-read')
    expect(markAll.disabled).toBe(false)
    await act(async () => markAll.click())
    expect(trigger.querySelector('[data-slot="announcement-unread-dot"]')).toBeNull()
    expect(trigger.getAttribute('aria-label')).toBe('公告与版本更新')
    expect(markAll.disabled).toBe(true)
    expect(query(panel, 'announcement-summary').textContent).toBe('共 3 条 · 全部已读')
    expect(rows.every(row => row.getAttribute('data-unread') === 'false')).toBe(true)
    expect(JSON.parse(window.localStorage.getItem(STORAGE_KEY)!)).toEqual([
      'sample-announcement-workbench-tour',
      'sample-link-werden-science',
      'sample-release-announcement-center',
    ])

    // Escape closes the dialog and returns focus to the bell.
    await act(async () => {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
    })
    expect(document.querySelector('[data-slot="announcement-panel"]')).toBeNull()
    // Radix restores focus to the trigger after the close transition commits; under full-suite
    // load that can land after this tick. Wait for it, then keep the same assertion.
    const focusDeadline = Date.now() + 1000
    while (document.activeElement !== trigger && Date.now() < focusDeadline) {
      await act(async () => { await new Promise(resolve => setTimeout(resolve, 20)) })
    }
    expect(document.activeElement).toBe(trigger)
  })

  it('restores read state from localStorage on a fresh mount', async () => {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(['sample-release-announcement-center']))
    const host = await mount(
      createElement(ResearchAnnouncementCenter, {
        items: sampleResearchAnnouncements,
        storageKey: STORAGE_KEY,
      }),
    )
    const trigger = query(document, 'announcement-trigger')
    expect(trigger.getAttribute('aria-label')).toBe('公告与版本更新，2 条未读')
    await openBell(trigger)
    const rows = Array.from(
      query(document, 'announcement-panel').querySelectorAll<HTMLElement>('[data-slot="announcement-item"]'),
    )
    expect(rows[0]!.getAttribute('data-unread')).toBe('false')
    expect(rows[1]!.getAttribute('data-unread')).toBe('true')
  })

  it('opens links through onOpenLink (system browser) and strips unsafe protocols', async () => {
    const openSpy = vi.spyOn(window, 'open').mockImplementation(() => null)
    const items: ResearchAnnouncement[] = [
      { id: 'ok', type: 'link', title: '文档', publishedAt: '2026-12-20', url: 'https://example.com/docs' },
      { id: 'bad', type: 'link', title: '危险链接', publishedAt: '2026-12-19', url: 'javascript:alert(1)' },
      { id: 'with-body', type: 'announcement', title: '正文+链接', summary: '摘要', body: '正文内容', publishedAt: '2026-12-18', url: 'https://example.com/more' },
    ]
    expect(safeAnnouncementUrl('javascript:alert(1)')).toBeNull()
    expect(normalizeResearchAnnouncements(items).find(item => item.id === 'bad')?.url).toBeUndefined()

    const onOpenLink = vi.fn()
    const host = await mount(
      createElement(ResearchAnnouncementCenter, { items, storageKey: STORAGE_KEY, onOpenLink }),
    )
    const trigger = query(document, 'announcement-trigger')
    await openBell(trigger)
    const rows = Array.from(
      query(document, 'announcement-panel').querySelectorAll<HTMLElement>('[data-slot="announcement-item"]'),
    )
    await act(async () => query(rows[0]!, 'announcement-item-trigger').click())
    expect(onOpenLink).toHaveBeenCalledWith('https://example.com/docs')
    expect(rows[0]!.getAttribute('data-unread')).toBe('false')
    expect(openSpy).not.toHaveBeenCalled()

    // Unsafe URL was stripped: activating marks read but opens nothing.
    await act(async () => query(rows[1]!, 'announcement-item-trigger').click())
    expect(rows[1]!.getAttribute('data-unread')).toBe('false')
    expect(onOpenLink).toHaveBeenCalledTimes(1)

    // Body + link: the body exposes a dedicated "查看详情" link action.
    await act(async () => query(rows[2]!, 'announcement-item-trigger').click())
    const linkButton = query<HTMLButtonElement>(rows[2]!, 'announcement-item-link')
    await act(async () => linkButton.click())
    expect(onOpenLink).toHaveBeenLastCalledWith('https://example.com/more')
  })

  it('falls back to window.open(_blank, noopener,noreferrer) when no host opener is provided', async () => {
    const openSpy = vi.spyOn(window, 'open').mockImplementation(() => null)
    const host = await mount(
      createElement(ResearchAnnouncementCenter, {
        items: [{ id: 'link', type: 'link', title: '文档', publishedAt: '2026-12-20', url: 'https://example.com/x' }],
        storageKey: null,
      }),
    )
    const trigger = query(document, 'announcement-trigger')
    await openBell(trigger)
    await act(async () => query(document, 'announcement-item-trigger').click())
    expect(openSpy).toHaveBeenCalledWith('https://example.com/x', '_blank', 'noopener,noreferrer')
  })

  it('renders loading and error states for async sources and recovers on retry', async () => {
    let resolveLoad: ((items: readonly ResearchAnnouncement[]) => void) | undefined
    const pendingSource = {
      id: 'pending-test',
      load: () =>
        new Promise<readonly ResearchAnnouncement[]>(resolve => {
          resolveLoad = resolve
        }),
    }
    const host = await mount(
      createElement(ResearchAnnouncementCenter, { source: pendingSource, storageKey: STORAGE_KEY }),
    )
    const trigger = query(document, 'announcement-trigger')
    await openBell(trigger)
    const loading = query(document, 'announcement-loading')
    expect(loading.getAttribute('role')).toBe('status')
    expect(loading.textContent).toContain('正在加载公告')
    expect(query(document, 'announcement-summary').textContent).toBe('正在加载…')

    await act(async () => {
      resolveLoad?.(sampleResearchAnnouncements)
      await Promise.resolve()
    })
    await flushUi()
    expect(document.querySelector('[data-slot="announcement-loading"]')).toBeNull()
    expect(document.querySelectorAll('[data-slot="announcement-item"]')).toHaveLength(3)
    expect(trigger.getAttribute('aria-label')).toBe('公告与版本更新，3 条未读')

    // New source: first two loads fail, manual retry succeeds. Opening the panel refreshes once.
    let calls = 0
    const flakySource = {
      id: 'flaky-test',
      load: () => {
        calls += 1
        return calls <= 2
          ? Promise.reject(new Error('network down'))
          : Promise.resolve(sampleResearchAnnouncements)
      },
    }
    // Close the first panel so only one dialog layer exists while testing the error source.
    await act(async () => {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
    })
    const errorHost = await mount(
      createElement(ResearchAnnouncementCenter, { source: flakySource, storageKey: null }),
    )
    const errorTrigger = query(errorHost, 'announcement-trigger')
    await flushUi()
    await openBell(errorTrigger)
    await flushUi()
    const alert = query(document, 'announcement-error')
    expect(alert.getAttribute('role')).toBe('alert')
    expect(alert.textContent).toContain('公告加载失败')
    expect(query(document, 'announcement-summary').textContent).toBe('加载失败')

    await act(async () => query<HTMLButtonElement>(document, 'announcement-retry').click())
    await flushUi()
    expect(calls).toBe(3)
    expect(document.querySelector('[data-slot="announcement-error"]')).toBeNull()
    expect(document.querySelectorAll('[data-slot="announcement-item"]')).toHaveLength(3)
  })

  it('supports controlled readIds and a host-managed footer instead of localStorage', async () => {
    const changes: string[][] = []
    const host = await mount(
      createElement(ResearchAnnouncementCenter, {
        items: sampleResearchAnnouncements,
        readIds: [],
        onReadIdsChange: (ids: string[]) => changes.push(ids),
        storageKey: null,
      }),
    )
    const trigger = query(document, 'announcement-trigger')
    await openBell(trigger)
    expect(query(document, 'announcement-footer').textContent).toContain('已读状态由宿主管理')
    const rows = Array.from(
      query(document, 'announcement-panel').querySelectorAll<HTMLElement>('[data-slot="announcement-item"]'),
    )
    await act(async () => query(rows[0]!, 'announcement-item-trigger').click())
    expect(changes).toEqual([['sample-release-announcement-center']])
    // Controlled value unchanged → item stays unread until the host passes the new array.
    expect(rows[0]!.getAttribute('data-unread')).toBe('true')
    expect(window.localStorage.getItem(STORAGE_KEY)).toBeNull()
  })
})

describe('announcement sources and sync invariants', () => {
  const stripComments = (source: string) =>
    source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1')
  const read = (rel: string) => stripComments(readFileSync(resolve(SRC, rel), 'utf8'))

  it('renders Stable / Next channel chips and ignores unknown channel values', async () => {
    const host = await mount(
      createElement(ResearchAnnouncementCenter, {
        items: [
          { id: 'rel-stable', type: 'release', channel: 'stable', version: '0.1.0-r5', title: '稳定版', publishedAt: '2026-12-22' },
          { id: 'rel-next', type: 'release', channel: 'next', version: '0.2.0-next.1', title: '预览版', publishedAt: '2026-12-21' },
          { id: 'rel-unknown', type: 'release', channel: 'beta', title: '未知通道', publishedAt: '2026-12-20' },
          { id: 'ann-plain', type: 'announcement', title: '普通公告', publishedAt: '2026-12-19' },
        ] as ResearchAnnouncement[],
        storageKey: null,
      }),
    )
    await flushUi()
    await openBell(query(host, 'announcement-trigger'))
    const rows = Array.from(
      query(document, 'announcement-panel').querySelectorAll<HTMLElement>('[data-slot="announcement-item"]'),
    )
    expect(rows).toHaveLength(4)
    expect(rows[0]!.getAttribute('data-version')).toBe('0.1.0-r5')
    expect(rows[1]!.getAttribute('data-version')).toBe('0.2.0-next.1')
    expect(rows[2]!.getAttribute('data-version')).toBeNull()
    const stable = query(rows[0]!, 'announcement-item-channel')
    expect(stable.textContent).toBe('Stable')
    expect(stable.getAttribute('data-channel')).toBe('stable')
    expect(stable.className).toContain('bg-success')
    const next = query(rows[1]!, 'announcement-item-channel')
    expect(next.textContent).toBe('Next')
    expect(next.className).toContain('bg-warning')
    expect(rows[2]!.querySelector('[data-slot="announcement-item-channel"]')).toBeNull()
    expect(rows[3]!.querySelector('[data-slot="announcement-item-channel"]')).toBeNull()
  })

  it('keeps read state in memory when localStorage writing throws', async () => {
    const host = await mount(
      createElement(ResearchAnnouncementCenter, {
        items: sampleResearchAnnouncements,
        storageKey: STORAGE_KEY,
      }),
    )
    await flushUi()
    const trigger = query(host, 'announcement-trigger')
    await openBell(trigger)
    const proto = Object.getPrototypeOf(window.localStorage) as Storage
    const write = vi.spyOn(proto, 'setItem').mockImplementation(() => {
      throw new Error('quota')
    })
    try {
      await act(async () => {
        query(document, 'announcement-item-trigger').click()
      })
      // The write failed, but the in-memory read state still advances.
      expect(trigger.getAttribute('aria-label')).toBe('公告与版本更新，2 条未读')
      const rows = Array.from(document.querySelectorAll('[data-slot="announcement-item"]'))
      expect(rows.filter(row => row.getAttribute('data-unread') === 'true')).toHaveLength(2)
    } finally {
      write.mockRestore()
    }
  })

  it('parses array or { items } manifests and rejects malformed feeds instead of faking an empty state', () => {
    expect(parseResearchAnnouncementFeed([])).toEqual([])
    expect(parseResearchAnnouncementFeed({ version: 1, items: [] })).toEqual([])
    expect(parseResearchAnnouncementFeed(sampleResearchAnnouncements)).toHaveLength(3)
    for (const bad of [null, undefined, 'items', 42, {}, { items: 'nope' }, { items: null }]) {
      expect(() => parseResearchAnnouncementFeed(bad)).toThrow(/invalid announcement feed/)
    }
  })

  it('static JSON source fetches same-origin with an AbortSignal, parses the feed and surfaces failures', async () => {
    const calls: Array<{ url: string; init: RequestInit | undefined }> = []
    const source = createStaticResearchAnnouncementSource({
      url: '/werden/api/announcements',
      id: 'werden-static',
      fetchImpl: (async (input: RequestInfo | URL, init?: RequestInit) => {
        calls.push({ url: String(input), init })
        return Response.json({
          schemaVersion: 1,
          kind: 'werden-research-announcements',
          channels: { stable: { latestTag: 'v0.1.0-r5' }, next: null },
          items: [
            {
              id: 'release-v0.1.0-r5',
              type: 'release',
              channel: 'stable',
              version: '0.1.0-r5',
              title: 'v0.1.0-r5 已发布',
              publishedAt: '2026-12-24T09:35:58Z',
              url: 'https://github.com/YangAeronautics/Werden-Science/releases/tag/v0.1.0-r5',
              pinned: true,
            },
            { id: 'rel-2', type: 'announcement', title: '公告', publishedAt: '2026-12-20' },
          ],
        })
      }) as typeof fetch,
    })
    const controller = new AbortController()
    const loaded = await source.load(controller.signal)
    expect(calls).toHaveLength(1)
    expect(calls[0]!.url).toBe('/werden/api/announcements')
    expect(calls[0]!.init?.credentials).toBe('same-origin')
    expect(calls[0]!.init?.cache).toBe('no-store')
    expect(calls[0]!.init?.signal).toBe(controller.signal)
    expect(loaded.items).toHaveLength(2)
    expect(loaded.items[0]!.channel).toBe('stable')
    expect(loaded.items[0]!.version).toBe('0.1.0-r5')
    expect(loaded.items[0]!.pinned).toBe(true)
    expect(sampleResearchAnnouncements[0]!.channel).toBe('stable')

    // Mounting the component with the static source loads the feed and renders channel chips.
    const host = await mount(createElement(ResearchAnnouncementCenter, { source, storageKey: null }))
    await flushUi()
    const trigger = query(host, 'announcement-trigger')
    expect(trigger.getAttribute('aria-label')).toBe('公告与版本更新，2 条未读')
    await openBell(trigger)
    const rows = query(document, 'announcement-panel').querySelectorAll<HTMLElement>('[data-slot="announcement-item"]')
    expect(rows).toHaveLength(2)
    expect(query(rows[0]!, 'announcement-item-channel').textContent).toBe('Stable')
    expect(rows[0]!.getAttribute('data-version')).toBe('0.1.0-r5')

    // Non-2xx and malformed payloads reject so the panel can show the error state.
    const unavailable = createStaticResearchAnnouncementSource({
      url: '/werden/api/announcements',
      fetchImpl: (async () => new Response('{}', { status: 503 })) as typeof fetch,
    })
    await expect(unavailable.load()).rejects.toThrow(/503/)
    const malformed = createStaticResearchAnnouncementSource({
      url: '/werden/api/announcements',
      fetchImpl: (async () => Response.json({ items: 'nope' })) as typeof fetch,
    })
    await expect(malformed.load()).rejects.toThrow(/invalid announcement feed/)
  })

  it('shows the empty state for a verified feed with items: [] (empty contract, not an error)', async () => {
    const source = createStaticResearchAnnouncementSource({
      url: '/werden/api/announcements',
      fetchImpl: (async () =>
        Response.json({
          schemaVersion: 1,
          kind: 'werden-research-announcements',
          channels: { stable: null, next: null },
          items: [],
        })) as typeof fetch,
    })
    const host = await mount(createElement(ResearchAnnouncementCenter, { source, storageKey: null }))
    await flushUi()
    const trigger = query(host, 'announcement-trigger')
    expect(trigger.getAttribute('aria-label')).toBe('公告与版本更新')
    expect(trigger.querySelector('[data-slot="announcement-unread-dot"]')).toBeNull()
    await openBell(trigger)
    expect(query(document, 'announcement-empty').textContent).toContain('暂无公告')
    expect(document.querySelector('[data-slot="announcement-error"]')).toBeNull()
    expect(document.querySelector('[data-slot="announcement-item"]')).toBeNull()
  })

  it('uses semantic tokens only and does not depend on boardui, motion or remixicon', () => {
    const combined = [
      read('registry/lib/research-announcement.ts'),
      read('registry/blocks/agent-ui/announcement-center/announcement-center.tsx'),
    ].join('\n')
    expect(combined).not.toMatch(/@remixicon|@boardui|\bmotion\/react\b|framer-motion|sortCx/)
    expect(combined).not.toMatch(/#[0-9a-fA-F]{3,8}\b/)
    expect(combined).not.toMatch(/\b(?:rgba?|hsla?)\s*\(/)
    expect(combined).not.toMatch(
      /\b(?:bg|text|border|ring)-(?:slate|gray|zinc|neutral|stone|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose)-\d{2,3}\b/,
    )
    expect(combined).not.toMatch(/\b(?:bg|text|border)-(?:white|black)\b/)
    const component = read('registry/blocks/agent-ui/announcement-center/announcement-center.tsx')
    for (const slot of [
      'announcement-trigger',
      'announcement-panel',
      'announcement-unread-dot',
      'announcement-empty',
      'announcement-loading',
      'announcement-error',
      'announcement-list',
      'announcement-item',
      'announcement-item-body',
      'announcement-item-channel',
      'announcement-mark-all-read',
    ]) {
      expect(component).toContain(`data-slot="${slot}"`)
    }
    expect(component).toContain('motion-reduce:')
    expect(component).toContain('aria-live="polite"')
  })

  it('every sample is explicitly marked as sample and the local feed stays empty in production', () => {
    expect(localResearchAnnouncements).toEqual([])
    for (const item of sampleResearchAnnouncements) {
      expect(item.id.startsWith('sample-')).toBe(true)
      if (item.url) expect(safeAnnouncementUrl(item.url)).not.toBeNull()
    }
    expect(new Set(sampleResearchAnnouncements.map(item => item.type))).toEqual(
      new Set(['announcement', 'release', 'link']),
    )
  })

  it('clears the unread count when a later refresh fails', async () => {
    let calls = 0
    const source = {
      id: 'refresh-fail',
      load: () => {
        calls += 1
        return calls === 1
          ? Promise.resolve(sampleResearchAnnouncements)
          : Promise.reject(new Error('refresh down'))
      },
    }
    const host = await mount(createElement(ResearchAnnouncementCenter, { source, storageKey: null }))
    await flushUi()
    const trigger = query(host, 'announcement-trigger')
    expect(trigger.getAttribute('aria-label')).toContain('未读')
    await openBell(trigger)
    await flushUi()
    expect(query(document, 'announcement-error').textContent).toContain('公告加载失败')
    expect(trigger.getAttribute('aria-label')).toBe('公告与版本更新')
  })

  it('labels cached or degraded feeds and starts the update flow when a newer release is clicked', async () => {
    const onStartUpdate = vi.fn()
    const source = createStaticResearchAnnouncementSource({
      url: '/werden/api/announcements',
      fetchImpl: (async () =>
        Response.json({
          items: [
            {
              id: 'release-v0.3.0',
              type: 'release',
              channel: 'stable',
              version: '0.3.0',
              title: 'Werden Science v0.3.0（可更新）',
              body: 'Edited GitHub notes',
              publishedAt: '2026-12-28T00:00:00Z',
              updateAvailable: true,
              notesAvailable: true,
            },
          ],
          degraded: true,
          cached: true,
          reason: '当前离线或更新源不可用，以下为缓存内容。',
        })) as typeof fetch,
    })
    const host = await mount(createElement(ResearchAnnouncementCenter, { source, storageKey: null, onStartUpdate }))
    await flushUi()
    await openBell(query(host, 'announcement-trigger'))
    await flushUi()
    const status = query(document, 'announcement-feed-status')
    expect(status.textContent).toContain('缓存内容')
    const row = query(document, 'announcement-item')
    expect(row.getAttribute('data-version')).toBe('0.3.0')
    await act(async () => query(row, 'announcement-item-trigger').click())
    expect(onStartUpdate).toHaveBeenCalledTimes(1)
    expect(onStartUpdate.mock.calls[0]![0]).toMatchObject({ version: '0.3.0', updateAvailable: true })
  })

  it('wires the bell into the topbar and forwards announcements through the workbench', () => {
    const topbar = read('registry/blocks/agent-ui/research-workbench/research-topbar.tsx')
    const bellIndex = topbar.indexOf('<ResearchAnnouncementCenter')
    const detailIndex = topbar.indexOf('data-slot="research-topbar-detail"')
    expect(bellIndex).toBeGreaterThan(0)
    expect(detailIndex).toBeGreaterThan(bellIndex)
    expect(topbar).toContain('../announcement-center/announcement-center')

    const types = read('registry/blocks/agent-ui/research-workbench/research-types.ts')
    expect(types).toContain('import type { ResearchAnnouncementConfig } from "../../../lib/research-announcement.ts"')
    expect((types.match(/announcements\?: ResearchAnnouncementConfig/g) ?? []).length).toBe(2)

    const workbench = read('registry/blocks/agent-ui/research-workbench/research-workbench.tsx')
    expect(workbench).toMatch(/^ {2}announcements,$/m)
    expect(workbench).toContain('{...(announcements !== undefined ? { announcements } : {})}')
  })
})


