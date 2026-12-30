// @vitest-environment jsdom
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { act } from 'react'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  buildHostFrameTokenOverrides,
  enrichWorkspaceObjectEntries,
  mountResearchSurface,
  resourceRoute,
  resourceToDetailTab,
  type HostFrameTokenOverrides,
  type MountedResearchSurface,
  type ResearchSurfaceData,
} from '../src/client/research-surface.tsx'
import { WerdenUiRegistry } from '../src/client/werden-ui.ts'
import { registerTopicViews } from '../src/client/topic-views.tsx'
import { topicKnowledgeProgress, type KnowledgeSummaryDto } from '../src/client/use-knowledge.ts'
import { specialistSession, type ObserveTopicPending } from '../src/client/topic-sessions.tsx'
import { fileAddress, filePath, splitFileLocation } from '../src/client/registry/blocks/agent-ui/research-workbench/document-source.ts'
import { buildDemoQuestionCanvasSnapshot } from './fixtures/question-canvas-fixture.ts'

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

async function mount(options: {
  initialView?: 'topics' | 'home'
  overlay?: HTMLElement | null
  colorMode: 'light' | 'dark'
  collapsed?: boolean
  drawer?: boolean
  onToggleSidebar?: () => void
  onExit?: () => void
  onManagedSessionChange?: (sessionId: string | null) => void
  onManagedSessionRevoked?: (sessionId: string) => void
  observeTopicPending?: ObserveTopicPending
  data?: ResearchSurfaceData
  contributions?: WerdenUiRegistry
  refreshCanvas?: () => Promise<void>
}) {
  const sidebar = document.createElement('div')
  const stage = document.createElement('div')
  document.body.append(sidebar, stage)
  let surface!: MountedResearchSurface
  await act(async () => {
    surface = mountResearchSurface({
      sidebar,
      stage,
      ...(options.overlay !== undefined ? { overlay: options.overlay } : {}),
      colorMode: options.colorMode,
      ...(options.initialView ? { initialView: options.initialView } : {}),
      ...(options.collapsed !== undefined ? { collapsed: options.collapsed } : {}),
      ...(options.drawer !== undefined ? { drawer: options.drawer } : {}),
      ...(options.data !== undefined ? { data: options.data } : {}),
      ...(options.contributions ? { contributions: options.contributions } : {}),
      ...(options.onManagedSessionChange ? { onManagedSessionChange: options.onManagedSessionChange } : {}),
      ...(options.onManagedSessionRevoked ? { onManagedSessionRevoked: options.onManagedSessionRevoked } : {}),
      ...(options.observeTopicPending ? { observeTopicPending: options.observeTopicPending } : {}),
      ...(options.refreshCanvas ? { refreshCanvas: options.refreshCanvas } : {}),
      onExit: options.onExit ?? (() => undefined),
      onToggleSidebar: options.onToggleSidebar ?? (() => undefined),
    })
  })
  mounted.push({ surface, sidebar, stage })
  return { surface, sidebar, stage }
}

async function openSettingsFromUserMenu(sidebar: HTMLElement) {
  const trigger = sidebar.querySelector('[data-slot="research-sidebar-user-trigger"]')
  await act(async () => {
    trigger?.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, button: 0 }))
    trigger?.dispatchEvent(new MouseEvent('click', { bubbles: true }))
  })
  const entry = document.querySelector('[data-slot="research-user-menu-settings"]')
  await act(async () => entry?.dispatchEvent(new MouseEvent('click', { bubbles: true })))
  return entry
}

async function clickPresetButton(stage: HTMLElement, match: (b: HTMLButtonElement) => boolean) {
  await act(async () => {
    const trigger = stage.querySelector<HTMLButtonElement>('[data-slot="research-agent-select-trigger"]')
    if (trigger && trigger.getAttribute('data-state') !== 'open') trigger.click()
  })
  await act(async () => {
    const buttons = [...stage.querySelectorAll<HTMLButtonElement>('button[data-slot="research-agent-preset"]')]
    const found = buttons.find(match) ?? [...document.querySelectorAll<HTMLButtonElement>('button[data-slot="research-agent-preset"]')].find(match)
    expect(found, 'preset option in dropdown').toBeDefined()
    found!.click()
  })
}

function sessionHistoryMenuEntry(): HTMLButtonElement | null {
  return (
    document.querySelector<HTMLButtonElement>('[data-slot="research-agent-new-session"]') ??
    document.querySelector<HTMLButtonElement>('[data-slot="research-supervisor-session"]')
  )
}

async function waitForSessionHistoryMenuEntry(): Promise<HTMLButtonElement | null> {
  for (let attempt = 0; attempt < 20; attempt += 1) {
    const entry = sessionHistoryMenuEntry()
    if (entry) return entry
    await act(async () => {
      await new Promise(resolve => setTimeout(resolve, 25))
    })
  }
  return sessionHistoryMenuEntry()
}

async function startFreshSession(stage: HTMLElement) {
  const trigger = stage.querySelector<HTMLButtonElement>('[data-slot="research-session-history"]')
  expect(trigger, 'research-session-history').not.toBeNull()
  await act(async () => {
    trigger!.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, pointerType: 'mouse' }))
  })
  let entry = await waitForSessionHistoryMenuEntry()
  if (entry === null) {
    await act(async () => {
      trigger!.click()
    })
    entry = await waitForSessionHistoryMenuEntry()
  }
  expect(entry, 'session history menu entry').not.toBeNull()
  await act(async () => { entry!.click() })
}

afterEach(async () => {
  while (mounted.length > 0) {
    const entry = mounted.pop()!
    await act(async () => entry.surface.unmount())
    entry.sidebar.remove()
    entry.stage.remove()
  }
})

describe('research surface mount', () => {
  it('mounts optional capability contributions without another sidebar entry, and removes them on release', async () => {
    const contributions = new WerdenUiRegistry()
    const unregister = contributions.register({ id: 'telemetry-test', seat: 'capability.module', title: '轨迹洞察测试', render: () => 'TRAJECTORY_PANEL_TEST' })
    const fetch = vi.spyOn(globalThis, 'fetch').mockImplementation(async url => Response.json(String(url).endsWith('/sessions') ? [] : {}))
    try {
      const { sidebar, stage } = await mount({ colorMode: 'light', data: { topics: [] }, contributions })
      const search = (root: HTMLElement, name: string) => [...root.querySelectorAll<HTMLButtonElement>('button')].find(b => b.textContent?.trim() === name || b.getAttribute('aria-label') === name)
      const library = search(sidebar, '科研能力库')
      expect(library).toBeDefined()
      expect(search(sidebar, '轨迹洞察测试')).toBeUndefined()
      await act(async () => library!.click())
      await act(async () => {
        [...stage.querySelectorAll<HTMLButtonElement>('[data-slot="research-view-pill"] button')].find(b => b.textContent?.trim() === '能力市场')?.click()
      })
      const panel = search(stage, '轨迹洞察测试')
      expect(panel).toBeDefined()
      await act(async () => panel!.click())
      expect(stage.textContent).toContain('TRAJECTORY_PANEL_TEST')
      await act(async () => unregister())
      expect(stage.textContent).not.toContain('TRAJECTORY_PANEL_TEST')
      expect(search(stage, '轨迹洞察测试')).toBeUndefined()
    } finally { fetch.mockRestore() }
  })
  it('injects the static announcement provider (GET /werden/api/announcements) and renders the feed in the topbar', async () => {
    const fetcher = vi.spyOn(globalThis, 'fetch').mockImplementation(async input => {
      const url = String(input)
      if (url.endsWith('/werden/api/announcements')) {
        return Response.json({
          schemaVersion: 1,
          kind: 'werden-research-announcements',
          channels: { stable: { latestTag: 'v0.1.0-r5' }, next: null },
          items: [
            { id: 'rel-next', type: 'release', channel: 'next', version: '0.2.0-next.1', title: 'Next 预览版', publishedAt: '2026-12-24' },
            { id: 'rel-stable', type: 'release', channel: 'stable', version: '0.1.0-r5', title: 'Stable 稳定版', publishedAt: '2026-12-23' },
          ],
        })
      }
      if (url.endsWith('/werden/api/sessions')) return Response.json([])
      if (url.endsWith('/werden/api/storage/locations')) return Response.json({ workspace: '$DSH_HOME/data/werden-science/workspace' })
      return Response.json({})
    })
    try {
      const { stage } = await mount({ colorMode: 'light', data: { topics: [] } })
      await act(async () => { await new Promise(resolve => setTimeout(resolve, 30)) })
      expect(fetcher.mock.calls.some(([url]) => String(url).endsWith('/werden/api/announcements'))).toBe(true)
      const bell = stage.querySelector<HTMLButtonElement>('[data-slot="announcement-trigger"]')
      expect(bell).toBeTruthy()
      expect(bell!.getAttribute('aria-label')).toBe('公告与版本更新，2 条未读')
      expect(bell!.querySelector('[data-slot="announcement-unread-dot"]')).toBeTruthy()
      await act(async () => {
        bell!.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, button: 0 }))
        bell!.click()
      })
      const panel = document.querySelector('[data-slot="announcement-panel"]')
      expect(panel).toBeTruthy()
      const rows = Array.from(panel!.querySelectorAll<HTMLElement>('[data-slot="announcement-item"]'))
      expect(rows).toHaveLength(2)
      expect(rows[0]!.querySelector('[data-slot="announcement-item-channel"]')?.textContent).toBe('Next')
      expect(rows[1]!.querySelector('[data-slot="announcement-item-channel"]')?.textContent).toBe('Stable')
      expect(rows[0]!.getAttribute('data-version')).toBe('0.2.0-next.1')
      expect(rows[1]!.getAttribute('data-version')).toBe('0.1.0-r5')
      expect(panel!.querySelector('[data-slot="announcement-error"]')).toBeNull()
    } finally { fetcher.mockRestore() }
  })
  it('shows the announcement error state (not a fake empty state) when the static feed request fails', async () => {
    const fetcher = vi.spyOn(globalThis, 'fetch').mockImplementation(async input => {
      const url = String(input)
      if (url.endsWith('/werden/api/announcements')) {
        return new Response(JSON.stringify({ code: 'ANNOUNCEMENTS_UNAVAILABLE' }), { status: 503 })
      }
      if (url.endsWith('/werden/api/sessions')) return Response.json([])
      if (url.endsWith('/werden/api/storage/locations')) return Response.json({ workspace: '$DSH_HOME/data/werden-science/workspace' })
      return Response.json({})
    })
    try {
      const { stage } = await mount({ colorMode: 'light', data: { topics: [] } })
      await act(async () => { await new Promise(resolve => setTimeout(resolve, 30)) })
      const bell = stage.querySelector<HTMLButtonElement>('[data-slot="announcement-trigger"]')
      expect(bell).toBeTruthy()
      expect(bell!.getAttribute('aria-label')).toBe('公告与版本更新')
      expect(bell!.querySelector('[data-slot="announcement-unread-dot"]')).toBeNull()
      await act(async () => {
        bell!.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, button: 0 }))
        bell!.click()
      })
      const panel = document.querySelector('[data-slot="announcement-panel"]')
      expect(panel).toBeTruthy()
      const error = panel!.querySelector('[data-slot="announcement-error"]')
      expect(error).toBeTruthy()
      expect(error!.getAttribute('role')).toBe('alert')
      expect(panel!.querySelector('[data-slot="announcement-empty"]')).toBeNull()
      expect(panel!.querySelector('[data-slot="announcement-retry"]')).toBeTruthy()
    } finally { fetcher.mockRestore() }
  })
  it('opens the chosen topic directly in the workbench and keeps management a separate action', async () => {
    const registry = new WerdenUiRegistry()
    const off = registerTopicViews(registry)
    const topic = { id:'scope', title:'示例课题', question:'自定义问题？', sessionCount:0, objectCount:0, folderNames:[], updatedAt:1 }
    const other = { ...topic, id:'chemistry', title:'化学', sessionCount:1, updatedAt:2 }
    const fetcher = vi.spyOn(globalThis, 'fetch').mockImplementation(async url => {
      const route=String(url).replace('/werden/api/','')
      if (route==='intake/overview') return Response.json({topics:[other,topic],drafts:[]})
      if (route==='sessions?topicId=chemistry') return Response.json([{ sessionId:'old', topicId:'chemistry', presetId:'werden-supervisor', title:'已有化学会话' }])
      if (route==='topics/scope/sources') return Response.json({items:[],revision:0})
      if (route==='sessions?topicId=scope') return Response.json([])
      if (route==='storage/locations') return Response.json({workspace:'$DSH_HOME/data/werden-science/workspace'})
      return Response.json({})
    })
    try {
      const {stage,sidebar,surface}=await mount({initialView:'topics',colorMode:'light',contributions:registry,
        data:{topics:[other,topic].map(({id,title}) => ({ id,title,summary:'',nodes:[] }))}})
      const click = async (root:HTMLElement, name:string) => act(async()=>{
        const el=[...root.querySelectorAll('button')].find(b=>b.textContent?.includes(name) || b.getAttribute('aria-label')===name)
        expect(el, name).toBeDefined(); el!.click()
      })
      expect(stage.querySelector('[data-slot=topic-list]')).not.toBeNull()
      expect(sidebar.childElementCount).toBe(0)
      await click(stage,'示例课题')
      expect(stage.querySelector('[data-screen=sessions]')).toBeNull()
      expect(stage.querySelector('[data-slot=research-home]')).not.toBeNull()
      expect(document.querySelector('[data-slot="sidebar-topic-trigger"]')?.getAttribute('aria-label')).toContain('示例课题')
      expect(sidebar.querySelector('[data-slot=research-sidebar-topic-session-library]')).not.toBeNull()
      const draft = stage.querySelector('textarea')!
      await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(draft, '课题内草稿')
        draft.dispatchEvent(new Event('input', { bubbles:true }))
      })
      await click(sidebar,'Werden Science，返回全部课题')
      await click(stage,'示例课题')
      expect(stage.querySelector('textarea')?.value).toBe('课题内草稿')
      await click(sidebar,'Werden Science，返回全部课题')
      await click(stage,'化学')
      expect(stage.querySelector('[data-slot=research-home]')).not.toBeNull()
      expect(document.querySelector('[data-slot="sidebar-topic-trigger"]')?.getAttribute('aria-label')).toContain('化学')
      expect(stage.querySelector('textarea')?.value).toBe('')
      expect(fetcher.mock.calls.some(([url]) => String(url).endsWith('/sessions?topicId=chemistry'))).toBe(true)
      expect(fetcher.mock.calls.some(([url]) => String(url).endsWith('/sessions/old'))).toBe(false)
      await click(sidebar,'Werden Science，返回全部课题')
      await click(stage,'管理课题：示例课题')
      expect(stage.querySelector('[data-screen=sessions]')).not.toBeNull()
      expect(stage.querySelector('[data-slot=research-workbench]')).toBeNull()
      await click(stage,'管理来源')
      expect(stage.querySelector('[aria-label=本课题会话库]')).not.toBeNull()
      const actions = [...sidebar.querySelectorAll('[data-slot=research-sidebar-item],[data-slot=research-sidebar-topic-session-library]')]
      expect(actions.map(el=>el.textContent?.trim())).toEqual(['对话','智能体','会话库','素材库','科研能力库','工坊','论坛'])
      expect(stage.querySelector('[data-slot=research-stage-surface]')?.hasAttribute('inert')).toBe(true)
      await act(async()=>surface.setCollapsed(true))
      expect(sidebar.querySelector('[data-slot=research-sidebar-topic-session-library]')).toBeNull()
      await click(stage.querySelector<HTMLElement>('[aria-label=本课题会话库]')!,'返回')
      expect(stage.querySelector('[data-screen=sessions]')).not.toBeNull()
      expect(fetcher.mock.calls.some(([url,opts])=>String(url).endsWith('/sessions') && opts?.method==='POST')).toBe(false)
      await act(async()=>off())
      expect(registry.snapshot()).toEqual([])
    } finally { fetcher.mockRestore() }
  })
  it('reaches real diagnostics and model setup before the first topic, with no chat or import', async () => {
    const fetcher = vi.spyOn(globalThis, 'fetch').mockImplementation(async url => {
      const route = String(url).replace('/werden/api/', '')
      if (route === 'intake/overview') return Response.json({ topics: [], drafts: [] })
      if (route === 'diagnostics') return Response.json({ storageRoot: 'isolated', checks: [
        { id: 'model', label: '隔离模型检查', status: 'missing', detail: '需要配置模型' },
      ] })
      if (route === 'models') return Response.json({ groups: [], routableProviders: [], default: null })
      return Response.json({})
    })
    try {
      const { stage, sidebar } = await mount({ initialView: 'topics', colorMode: 'light', data: { topics: [] } })
      const click = (text: string) => act(async () => {
        const button = [...stage.querySelectorAll('button')].find(b => !b.closest('[inert]') && b.textContent === text)
        expect(button, text).toBeDefined()
        button!.click()
      })
      await click('首次使用？检查环境')
      expect(stage.querySelector('[data-slot=research-onboarding-check]')?.textContent).toContain('隔离模型检查')
      await click('重新检查')
      expect(fetcher.mock.calls.filter(([url]) => String(url).endsWith('/diagnostics')).length).toBeGreaterThan(1)
      await click('模型设置')
      expect(stage.querySelectorAll('[role=dialog]')).toHaveLength(1)
      expect(stage.querySelector('[data-slot=model-host-boundary]')?.textContent).toContain('尚未检测到可用模型')
      await click('返回全部课题')
      expect(stage.querySelector('[data-screen=topics]')?.hasAttribute('inert')).toBe(false)
      expect(sidebar.childElementCount).toBe(0)
      expect(fetcher.mock.calls.some(([url]) => /\/(sessions|intake\/drafts)$/.test(String(url)))).toBe(false)
    } finally { fetcher.mockRestore() }
  })

  it('aborts a pending topic session open before a new topic editor can be displaced', async () => {
    const topic = { id:'scope', title:'选择会话', question:'', sessionCount:1, objectCount:0, folderNames:[], updatedAt:1 }
    const binding = { sessionId:'late', topicId:'scope', title:'延迟打开', presetId:'werden-supervisor' }
    let release!: (value: Response) => void
    let candidate: AbortSignal | null | undefined
    const delayed = new Promise<Response>(resolve => { release = resolve })
    const fetcher = vi.spyOn(globalThis, 'fetch').mockImplementation(async (url, init) => {
      const route = String(url).replace('/werden/api/', '')
      if (route === 'intake/overview') return Response.json({ topics:[topic], drafts:[] })
      if (route === 'sessions?topicId=scope') return Response.json([binding])
      if (route === 'sessions' && init?.method === 'POST') { candidate = init.signal; return delayed }
      if (route === 'intake/drafts') return Response.json({ id:'new', topicId:null, isNew:true, revision:1, stage:'editing',
        values:{ title:'', coreQuestion:'', goal:'', subject:'' }, sources:[], excluded:[], refs:{}, run:null, rootId:null })
      return Response.json({})
    })
    try {
      const { stage } = await mount({ initialView:'topics', colorMode:'light', data:{ topics:[] } })
      const click = (text:string) => act(async () => {
        const button = [...stage.querySelectorAll<HTMLElement>('button,[role=button]')].find(b => b.textContent?.includes(text))
        expect(button, text).toBeDefined(); button!.click()
      })
      await click('管理')
      await click('延迟打开')
      expect(candidate?.aborted).toBe(false)
      await click('全部课题')
      expect(candidate?.aborted).toBe(true)
      await click('新建课题')
      const input = stage.querySelector('[role=dialog] input[aria-label="课题名称"]')
      expect(input).not.toBeNull()
      await act(async () => release(Response.json(binding)))
      expect(stage.querySelector('[role=dialog] input[aria-label="课题名称"]')).toBe(input)
      expect(fetcher.mock.calls.some(([url]) => String(url).endsWith('/sessions/late'))).toBe(false)
    } finally { fetcher.mockRestore() }
  })

  it('offers first-topic creation without falling back to example topics', async () => {
    const refreshCanvas = vi.fn(async () => undefined)
    const prompt = vi.spyOn(window, 'prompt').mockReturnValue('新课题')
    const fetch = vi.spyOn(globalThis, 'fetch').mockImplementation(async (url, init) => {
      if (String(url).endsWith('/intake/drafts') && init?.method === 'POST') return Response.json({
        id:'d1',isNew:true,topicId:null,stage:'editing',revision:1,sources:[],excluded:[],refs:{},run:null,
        values:{title:'新课题',coreQuestion:'',goal:'',subject:''},
      })
      if (String(url).endsWith('/intake/drafts/d1/commit')) return Response.json({ topicId:'new-topic',rootId:null,sessionId:null,sessionReady:true })
      if (String(url).endsWith('/intake/overview')) return Response.json({topics:[{id:'new-topic',title:'新课题',question:'',folderNames:[]}],drafts:[]})
      return Response.json(String(url).includes('/sessions') ? [] : {})
    })
    try {
      const { stage } = await mount({ colorMode: 'light', data: { topics: [], graphNodes: [], edges: [] }, refreshCanvas })
      const buttons = () => [...stage.querySelectorAll('button')]
      const canvas = buttons().find(button => button.textContent?.trim() === '画布')
      expect(canvas).toBeDefined()
      await act(async () => canvas!.click())
      const create = buttons().find(button => button.textContent?.includes('创建第一个课题'))
      expect(create).toBeDefined()
      await act(async () => create!.click())
      expect(prompt).not.toHaveBeenCalled()
      const input = stage.querySelector<HTMLInputElement>('[role=dialog] input[aria-label="课题名称"]')!
      expect(input).not.toBeNull()
      await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value')!.set!.call(input,'新课题')
        input.dispatchEvent(new Event('input',{bubbles:true}))
      })
      await act(async () => buttons().find(button => button.textContent?.trim() === '创建课题')!.click())
      expect(refreshCanvas).toHaveBeenCalledOnce()
      expect(fetch.mock.calls.some(([url, init]) => String(url).endsWith('/intake/drafts/d1/commit') && String(init?.body).includes('新课题'))).toBe(true)
      expect(stage.textContent).toContain('新课题')
    } finally {
      prompt.mockRestore()
      fetch.mockRestore()
    }
  })
  it('portals the workbench into the host containers and follows host collapse and color mode', async () => {
    const onExit = vi.fn()
    const { surface, sidebar, stage } = await mount({ colorMode: 'dark', collapsed: true, onExit })

    // Collapsing hides the left sidebar completely (no 56px icon rail); topbar keeps expand toggle and drops brand block.
    const nav = sidebar.querySelector('[data-slot="research-sidebar"]')
    expect(nav).toBeNull()
    const topbar = stage.querySelector('[data-slot="research-topbar"]')
    expect(topbar?.querySelector('[data-slot="research-topbar-sidebar-toggle"]')).not.toBeNull()
    expect(topbar?.querySelector('[data-slot="research-topbar-brand"]')).toBeNull()

    const frame = stage.querySelector('[data-slot="research-workbench"]')
    expect(frame).not.toBeNull()
    expect(frame?.getAttribute('data-theme')).toBe('studio')
    expect(frame?.getAttribute('data-density')).toBe('default')
    expect(frame?.hasAttribute('data-frame-mode')).toBe(false)
    // The default `system` preference follows the dark host instead of being pinned light by a frame mode.
    expect(frame?.classList.contains('dark')).toBe(true)
    expect(stage.textContent).not.toContain('演示数据')
    expect(stage.textContent).not.toContain('陈予安')
    expect(stage.textContent).toContain('还没有会话')
    expect(stage.querySelector('[data-slot="research-topbar-sidebar-toggle"]')).not.toBeNull()

    await act(async () => surface.setCollapsed(false))
    const labels = [...sidebar.querySelectorAll('[data-slot="research-sidebar-item"]')].map(
      item => item.textContent?.trim() ?? '',
    )
    expect(labels).toEqual(['对话', '智能体', '素材库', '科研能力库', '工坊', '论坛'])
    expect(sidebar.querySelector('[data-slot="sidebar-topic-trigger"]')).not.toBeNull()

    // The in-surface settings modal must not lock the host page scroll.
    expect(document.body.style.overflow).toBe('')
    expect(document.body.getAttribute('style')).toBeNull()

    // The single-row user menu is the settings and exit entry point in the sidebar footer.
    const userTrigger = sidebar.querySelector<HTMLButtonElement>('[data-slot="research-sidebar-user-trigger"]')
    expect(userTrigger).not.toBeNull()
    await act(async () => {
      userTrigger?.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, button: 0 }))
      userTrigger?.click()
    })
    expect(document.querySelector('[data-slot="research-user-menu-exit"]')?.textContent).toContain('返回 DSH 对话')

    // An empty workspace asks for the first topic instead of painting sample sessions.
    const canvas = [...stage.querySelectorAll('[data-slot="research-view-pill"] button')].find(button =>
      button.textContent?.includes('画布'),
    )
    expect(canvas).toBeDefined()
    await act(async () => canvas?.dispatchEvent(new MouseEvent('click', { bubbles: true })))
    expect(stage.textContent).toContain('当前课题尚未梳理科学问题骨架')
    expect(stage.textContent).not.toContain('陈予安')
    expect(stage.textContent).not.toContain('演示数据')

    const exit = document.querySelector('[data-slot="research-user-menu-exit"]')
    expect(exit).not.toBeNull()
    await act(async () => exit?.dispatchEvent(new MouseEvent('click', { bubbles: true })))
    expect(onExit).toHaveBeenCalledTimes(1)

    await act(async () => surface.setColorMode('light'))
    expect(stage.querySelector('[data-slot="research-workbench"]')?.classList.contains('dark')).toBe(false)
  })

  it('switches the whole workbench between light and dark from the sidebar toggle, per skin, and reverts on a failed save', async () => {
    const saved: Record<string, unknown> = { skin: 'caffeine', colorMode: 'light', density: 'default' }
    let failNextSave = false
    vi.stubGlobal('fetch', vi.fn(async (url: string | URL, init?: RequestInit) => {
      const route = String(url).replace('/werden/api/', '')
      if (route === 'preferences') {
        if ((init?.method ?? 'GET') === 'PUT') {
          if (failNextSave) return Response.json({ code: 'SETTINGS_WRITE_FAILED' }, { status: 500 })
          Object.assign(saved, JSON.parse(String(init?.body)))
        }
        return Response.json({ ...saved })
      }
      return Response.json(route === 'sessions' ? [] : {})
    }))
    try {
      const { sidebar, stage } = await mount({ colorMode: 'light', collapsed: false })
      await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)) })
      const workbench = () => stage.querySelector('[data-slot="research-workbench"]')!
      const sidebarRoot = () => sidebar.querySelector('[data-slot="research-sidebar-root"]')!
      const toggle = () => sidebar.querySelector<HTMLButtonElement>('[data-slot="research-user-menu-mode"]')!
      expect(workbench().getAttribute('data-theme')).toBe('caffeine')
      expect(workbench().classList.contains('dark')).toBe(false)
      expect(toggle().getAttribute('aria-label')).toBe('切换到深色模式')

      await act(async () => { toggle().click(); await new Promise(resolve => setTimeout(resolve, 0)) })
      expect(saved['colorMode']).toBe('dark')
      // Both portal roots flip together and keep the chosen skin.
      expect(workbench().classList.contains('dark')).toBe(true)
      expect(sidebarRoot().classList.contains('dark')).toBe(true)
      expect(workbench().getAttribute('data-theme')).toBe('caffeine')
      expect(toggle().getAttribute('aria-label')).toBe('切换到浅色模式')

      failNextSave = true
      await act(async () => { toggle().click(); await new Promise(resolve => setTimeout(resolve, 0)) })
      // An unconfirmed write must not repaint the surface.
      expect(saved['colorMode']).toBe('dark')
      expect(workbench().classList.contains('dark')).toBe(true)

      failNextSave = false
      await act(async () => { toggle().click(); await new Promise(resolve => setTimeout(resolve, 0)) })
      expect(workbench().classList.contains('dark')).toBe(false)
      expect(sidebarRoot().classList.contains('dark')).toBe(false)
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('keeps the composer usable and reports a malformed model catalogue', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async url => Response.json(String(url).endsWith('/sessions') ? [] : {}))
    try {
      const { stage } = await mount({ colorMode: 'light', data: {} })
      expect([...stage.querySelectorAll('[role="status"]')].some(el => el.textContent?.includes('宿主未返回模型分组'))).toBe(true)
      expect(stage.querySelector('textarea')).not.toBeNull()
    } finally { fetchSpy.mockRestore() }
  })

  it('shows running controls only for a follow-up draft, sends once and clears it', async () => {
    const prompts: unknown[] = []
    const binding = { sessionId: 's', topicId: 'scope', presetId: 'werden-supervisor', title: '主管' }
    let stream!: EventTarget
    class Stream extends EventTarget { constructor() { super(); stream = this } close() {} }
    vi.stubGlobal('EventSource', Stream)
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (url, init) => {
      const route = String(url).replace('/werden/api/', '')
      if (route === 'models') return Response.json({ groups: [], routableProviders: [], default: null })
      if (route === 'sessions') return Response.json(init?.method === 'POST' ? binding : [binding])
      if (route === 'sessions/s') return Response.json({ binding, running: false, messages: [], runningInputModes: ['steer','queue'] })
      if (route.endsWith('/prompt')) prompts.push(JSON.parse(String(init?.body)))
      return Response.json({})
    })
    try {
      const { stage } = await mount({ colorMode: 'light', data: { topics: [{ id: 'scope', title: 'Scope', summary: '', nodes: [] }] } })
      const type = async (value: string) => {
        const el = stage.querySelector('textarea')!
        await act(async () => {
          Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(el, value)
          el.dispatchEvent(new Event('input', { bubbles: true }))
        })
      }
      const send = async () => act(async () => stage.querySelector<HTMLButtonElement>('button[aria-label="发送消息"]')!.click())
      const status = async (value: string) => act(async () => { stream.dispatchEvent(new MessageEvent('status', { data: JSON.stringify({ status: value }) })) })
      await type('第一条')
      await send()
      expect(prompts).toEqual([{text:'第一条'}])
      await status('running')
      expect(stage.querySelector('textarea')!.value).toBe('')
      expect(stage.textContent).not.toContain('补充引导')
      await type('  ')
      expect(stage.textContent).not.toContain('排队下一轮')
      await type('接着查')
      const queue = [...stage.querySelectorAll('button')].filter(el => el.textContent === '排队下一轮')
      expect(queue).toHaveLength(1)
      await act(async () => queue[0]!.click())
      await send()
      expect(prompts).toEqual([{text:'第一条'}, {text:'接着查', mode:'queue'}])
      expect(stage.querySelector('textarea')!.value).toBe('')
      expect(stage.textContent).not.toContain('排队下一轮')
      await type('最后一条')
      await status('idle')
      expect(stage.textContent).not.toContain('补充引导')
    } finally { fetchSpy.mockRestore(); vi.stubGlobal('EventSource', undefined) }
  })

  it('reuses the topic singleton supervisor from the empty composer without fresh=true', async () => {
    const opens: unknown[] = []
    const binding = { sessionId: 'fresh', topicId: 'scope', presetId: 'werden-supervisor', title: '主管' }
    class Stream extends EventTarget { constructor() { super() } close() {} }
    vi.stubGlobal('EventSource', Stream)
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (url, init) => {
      const route = String(url).replace('/werden/api/', '')
      if (route === 'models') return Response.json({ groups: [], routableProviders: [], default: null })
      if (route === 'sessions') {
        if (init?.method === 'POST') {
          opens.push(JSON.parse(String(init.body)))
          return Response.json(binding)
        }
        return Response.json([])
      }
      if (route === 'sessions/fresh') return Response.json({ binding, running: false, messages: [], runningInputModes: ['steer'] })
      return Response.json({})
    })
    try {
      const { stage } = await mount({ colorMode: 'light', data: { topics: [{ id: 'scope', title: 'Scope', summary: '', nodes: [] }] } })
      const el = stage.querySelector('textarea')!
      await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(el, '开始')
        el.dispatchEvent(new Event('input', { bubbles: true }))
      })
      await act(async () => stage.querySelector<HTMLButtonElement>('button[aria-label="发送消息"]')!.click())
      expect(opens).toHaveLength(1)
      expect(opens[0]).toEqual({ presetId: 'werden-supervisor', topicId: 'scope' })
    } finally { fetchSpy.mockRestore(); vi.stubGlobal('EventSource', undefined) }
  })

  it('updates running badges from SSE, edits the selected queue item and scopes double Escape to the composer', async () => {
    const binding = { sessionId: 's', presetId: 'werden-supervisor', title: '主管' }
    const snapshot = { binding, running: true, messages: [], runningAgentIds: ['writer'], capabilities: { queueEdit: true }, queue: [{ id: 'q/1', text: 'Old text' }] }
    let stream!: EventTarget
    class Stream extends EventTarget { constructor() { super(); stream = this } close() {} }
    vi.stubGlobal('EventSource', Stream)
    const fetcher = vi.spyOn(globalThis, 'fetch').mockImplementation(async (url, init) => {
      const path = String(url).replace('/werden/api/', '')
      if (path === 'sessions') return Response.json(init?.method === 'POST' ? binding : [binding])
      if (path === 'sessions/s') return Response.json(snapshot)
      if (path === 'models') return Response.json({ groups: [], routableProviders: [], default: null })
      return Response.json({})
    })
    try {
      const data: ResearchSurfaceData = { agents: [{ id: 'werden-supervisor', name: '主管', role: '总控', kind: 'auto', description: '总控' }, { id: 'writer', name: '论文写作', role: '写作', kind: 'specialist', description: '写作' }], runningAgentIds: [] }
      const { stage } = await mount({colorMode:'light', data})
      await startFreshSession(stage)
      await act(async () => { stage.querySelector<HTMLButtonElement>('[data-slot="research-agent-select-trigger"]')!.click() })
      const badges = () => [...stage.querySelectorAll('[data-slot="research-agent-running-badge"]')].map(el => el.closest('button')!.textContent)
      expect(badges().join()).toContain('论文写作')
      const todos = [{id:'1', title:'检索', status:'completed'}, {id:'2', title:'核对证据', status:'in_progress'}, {id:'3', title:'写报告', status:'pending'}]
      const sendTodos = async (items: typeof todos) => act(async () => {
        stream.dispatchEvent(new MessageEvent('snapshot', { data: JSON.stringify({ ...snapshot, todos: items }) }))
      })
      await sendTodos(todos)
      const dock = stage.querySelector<HTMLElement>('[data-slot="composer-leading"] [data-slot="composer-todos"]')!
      expect(dock.querySelector('summary')?.textContent).toMatch(/待办 1\/3.*进行中：核对证据/)
      expect(dock.querySelectorAll('li')).toHaveLength(3)
      await sendTodos(todos.map(t => ({ ...t, status: 'completed' })))
      expect(stage.querySelector('[data-slot="composer-todos"]')).toBeNull()
      await act(async () => { stream.dispatchEvent(new MessageEvent('snapshot', { data: JSON.stringify({ ...snapshot, runningAgentIds: [] }) })) })
      expect(badges()).toEqual([])
      await act(async () => stage.querySelector<HTMLButtonElement>('button[aria-label="编辑排队消息"]')!.click())
      const input = stage.querySelector<HTMLInputElement>('[aria-label="修改排队消息"]')!
      await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, 'Updated')
        input.dispatchEvent(new Event('input', { bubbles: true }))
      })
      await act(async () => input.form!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })))
      expect(fetcher).toHaveBeenCalledWith('/werden/api/sessions/s/queue/q%2F1', expect.objectContaining({ method: 'PATCH', body: JSON.stringify({text:'Updated'}) }))
      const esc = (el: EventTarget, repeat = false) => el.dispatchEvent(new KeyboardEvent('keydown', {key:'Escape', repeat, bubbles:true}))
      const textarea = stage.querySelector('textarea')!
      await act(async () => { esc(document.body); esc(textarea); esc(textarea, true) })
      const aborts = () => fetcher.mock.calls.filter(([url]) => String(url).endsWith('/abort')).length
      expect(aborts()).toBe(0)
      await act(async () => { esc(textarea) })
      expect(aborts()).toBe(1)
    } finally { fetcher.mockRestore(); vi.stubGlobal('EventSource', undefined) }
  })

  it('only forks a committed specialist turn through a capable host and hides branch for the singleton supervisor', async () => {
    const binding = { sessionId: 'parent', topicId: 't1', presetId: 'werden-literature', title: '文献分身' }
    const supBinding = { sessionId: 'sup-1', topicId: 't1', presetId: 'werden-supervisor', title: '小准总控' }
    let canBranch = false, committed = false, stream!: EventTarget
    class Stream extends EventTarget { constructor() { super(); stream = this } close() {} }
    vi.stubGlobal('EventSource', Stream)
    const snapshot = (sessionId: string) => ({ binding: sessionId === 'sup-1' ? supBinding : { ...binding, sessionId }, running: false,
      capabilities: { branch: canBranch }, messages: [{ id: 'answer', role:'assistant', ...(committed ? { endSeq: 24 } : {}), parts:[{ type:'text', text:`回复 ${sessionId}` }] }],
    })
    const fetcher = vi.spyOn(globalThis, 'fetch').mockImplementation(async (url, init) => {
      const route = String(url).replace('/werden/api/', '')
      if (route === 'sessions') {
        if (init?.method === 'POST') {
          const body = JSON.parse(String(init.body)) as { sessionId?: string; presetId?: string }
          if (body.sessionId === 'sup-1' || body.presetId === 'werden-supervisor') return Response.json(supBinding)
          return Response.json({ ...binding, sessionId: body.sessionId ?? binding.sessionId })
        }
        return Response.json([supBinding, binding])
      }
      if (route === 'sessions/parent/branch') return Response.json({ sessionId:'fork' })
      if (route.startsWith('sessions/')) return Response.json(snapshot(route.slice(9)))
      if (route === 'models') return Response.json({ groups: [], routableProviders: [], default: null })
      return Response.json({})
    })
    try {
      const {stage} = await mount({colorMode:'light',data:{
        topics: [{ id: 't1', title: 'T1', summary: '', nodes: [] }],
        agents: [
          { id: 'werden-supervisor', name: '小准 · 课题总控', role: '总控', kind: 'auto', description: '总控' },
          { id: 'werden-literature', name: '文献分身', role: '文献', kind: 'specialist', description: '文献' },
        ],
      }})
      // Supervisor never renders the branch action even when a mock snapshot advertises branch capability.
      canBranch = true; committed = true
      await startFreshSession(stage)
      const branch = () => stage.querySelector<HTMLButtonElement>('button[aria-label="分支"]')
      expect(branch()).toBeNull()

      // Switch to specialist session: branch action obeys capability + committed seq rules.
      canBranch = false; committed = false
      await clickPresetButton(stage, b => b.textContent?.includes('文献分身') ?? false)
      await act(async () => [...stage.querySelectorAll('button')].find(b => b.textContent?.trim() === '新开会话')!.click())
      expect(branch()).toBeNull()
      const refresh = async () => act(async () => { stream.dispatchEvent(new MessageEvent('snapshot', { data: JSON.stringify(snapshot('parent')) })) })
      canBranch = true; await refresh()
      await act(async () => branch()!.click())
      expect(stage.textContent).toContain('不能从此处分支')
      expect(fetcher.mock.calls.some(([url]) => String(url).endsWith('/branch'))).toBe(false)
      committed = true; await refresh()
      await act(async () => branch()!.click())
      expect(fetcher).toHaveBeenCalledWith('/werden/api/sessions/parent/branch', expect.objectContaining({ method:'POST', body:JSON.stringify({atSeq:24}) }))
      expect(stage.textContent).toContain('回复 fork')
    } finally { fetcher.mockRestore(); vi.stubGlobal('EventSource', undefined) }
  })

  it('opens the real child session from a dispatch tool and returns through its lineage', async () => {
    const binding = { sessionId: 'parent', presetId: 'werden-supervisor', title: '课题总控' }
    const child = { sessionId:'child', presetId:'writer', title:'写作分身' }
    const opens: unknown[] = []
    const fetcher = vi.spyOn(globalThis, 'fetch').mockImplementation(async (url, init) => {
      const path = String(url).replace('/werden/api/', '')
      if (path === 'sessions' && init?.method === 'POST') {
        const body = JSON.parse(String(init.body)); opens.push(body)
        return Response.json(body.sessionId === 'child' ? child : binding)
      }
      if (path === 'sessions') return Response.json([binding, child])
      if (path === 'sessions/parent') return Response.json({binding, running:false, messages:[{id:'dispatch', role:'assistant', parts:[{ type:'tool', name:'werden_dispatch_session', status:'completed', callId:'c', childSession:{parentSessionId:'parent', childSessionId:'child', agentName:'写作分身', nodeTitle:'写论文'} }] }] })
      if (path === 'sessions/child') return Response.json({binding:child, running:false, messages:[{id:'child-u', role:'user', parts:[{type:'text',text:'子会话草稿'}]}]})
      if (path === 'models') return Response.json({groups:[], routableProviders:[], default:null})
      return Response.json({})
    })
    try {
      const {stage} = await mount({colorMode:'light',data:{}})
      await startFreshSession(stage)
      const button = [...stage.querySelectorAll('button')].find(row => row.textContent?.includes('进入子会话'))!
      await act(async () => button.click())
      expect(stage.textContent).toContain('子会话草稿')
      expect(stage.querySelector('[data-slot="research-session-lineage"]')?.textContent).toContain('写作分身')
      await act(async () => stage.querySelector<HTMLButtonElement>('[data-slot="research-lineage-back"]')!.click())
      expect(opens.slice(-2)).toEqual([{sessionId:'child'}, {sessionId:'parent'}])
      expect(stage.querySelector('[data-slot="research-session-lineage"]')).toBeNull()
    } finally { fetcher.mockRestore() }
  })

  it('derives parent lineage automatically when selecting a specialist preset returns a dispatched child session', async () => {
    const child = { sessionId: 'lit-child', presetId: 'werden-literature', title: '文献情报分身', topicId: 't1', parentSessionId: 'sup-1' }
    const fetcher = vi.spyOn(globalThis, 'fetch').mockImplementation(async (url, init) => {
      const path = String(url).replace('/werden/api/', '')
      if (path === 'sessions' && init?.method === 'POST') return Response.json(child)
      if (path === 'sessions') return Response.json([child])
      if (path === 'sessions/lit-child') {
        return Response.json({
          binding: child,
          running: true,
          messages: [{ id: 'm1', role: 'assistant', parts: [{ type: 'text', text: '正在检索文献流' }] }],
        })
      }
      if (path === 'models') return Response.json({ groups: [], routableProviders: [], default: null })
      return Response.json({})
    })
    try {
      const { stage } = await mount({
        colorMode: 'light',
        data: {
          topics: [{ id: 't1', title: 'Topic 1', summary: '', nodes: [] }],
          agents: [
            { id: 'werden-supervisor', name: '小准 · 课题总控', role: '总控', tone: 'primary' },
            { id: 'werden-literature', name: '文献分身', role: '文献情报', tone: 'blue' },
          ],
          runningAgentIds: ['werden-literature'],
        },
      })
      await clickPresetButton(stage, b => b.textContent?.includes('文献分身') ?? false)
      expect(stage.textContent).not.toContain('正在检索文献流')
      await startFreshSession(stage)
      expect(stage.textContent).toContain('正在检索文献流')
      expect(stage.querySelector('[data-slot="research-session-lineage"]')?.textContent).toContain('文献情报分身')
    } finally { fetcher.mockRestore() }
  })

  it('keeps bound sessions intact until a role switch is confirmed', async () => {
    const original = { sessionId: 'writer', topicId: 'scope', presetId: 'writer', title: '写作旧稿' }
    const next = { ...original, sessionId: 'reader', presetId: 'reader', title: '文献新会话' }
    const opens: unknown[] = []
    const fetcher = vi.spyOn(globalThis, 'fetch').mockImplementation(async (url, init) => {
      const path = String(url).replace('/werden/api/', '')
      if (path === 'sessions' && init?.method === 'POST') {
        const body = JSON.parse(String(init.body))
        opens.push(body)
        return Response.json(body.sessionId ? original : next)
      }
      if (path === 'sessions' || path.startsWith('sessions?topicId=')) return Response.json([original])
      if (path === 'sessions/writer' || path === 'sessions/reader') {
        const messages = path.endsWith('writer')
          ? [{ id: 'm1', role: 'user', parts: [{ type: 'text', text: '草稿段落' }] }]
          : []
        return Response.json({ binding: path.endsWith('writer') ? original : next, running: false, messages })
      }
      return Response.json({})
    })
    try {
      const { stage } = await mount({ colorMode: 'light', data: {
        topics: [{ id: 'scope', title: 'Scope', summary: '', nodes: [] }],
        agents: [
          { id: 'writer', name: '论文写作', role: '写作', tone: 'primary' },
          { id: 'reader', name: '文献情报', role: '文献', tone: 'blue' },
        ],
      } })
      const click = async (text: string) => {
        const button = [...stage.querySelectorAll('button')].find(b => b.textContent?.trim() === text)
        if (button) { await act(async () => button.click()); return }
        await clickPresetButton(stage, b => b.textContent?.includes(text) ?? false)
      }
      const menu = stage.querySelector<HTMLButtonElement>('[data-slot="research-session-history"]')!
      await act(async () => {
        menu.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, button: 0 }))
        menu.click()
      })
      await act(async () => document.querySelector<HTMLButtonElement>('button[data-session-id="writer"]')!.click())
      await click('文献情报')
      expect(stage.textContent).toContain('此会话已绑定「论文写作」')
      expect(opens).toEqual([{ sessionId: 'writer', topicId: 'scope' }])
      await click('取消')
      expect(stage.querySelector('[aria-label="确认更换科研角色"]')).toBeNull()
      await click('文献情报')
      await click('新开会话')
      expect(opens.at(-1)).toEqual({ presetId: 'reader', topicId: 'scope', fresh: true })
      expect(stage.querySelector('[data-slot="research-session-history"]')?.getAttribute('data-active-session')).toBe('reader')
    } finally { fetcher.mockRestore() }
  })

  it('pins singleton supervisor without new-session button while specialists still create fresh sessions and switch back directly', async () => {
    const opens: Record<string, unknown>[] = []
    const rows = [
      {sessionId:'old-supervisor', topicId:'scope', presetId:'werden-supervisor', title:'上周的主管会话'},
      {sessionId:'old-personal', topicId:'scope', presetId:'writer', title:'个人研究记录'},
    ]
    let rejectFresh = false
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (url, init) => {
      const route = String(url).replace('/werden/api/', '')
      if (route === 'models') return Response.json({ groups: [], routableProviders: [], default: null })
      if (route === 'sessions' && init?.method === 'POST') {
        const body = JSON.parse(String(init.body)); opens.push(body)
        if (rejectFresh && body.fresh) return Response.json({message:'新建失败'}, {status:503})
        const row = rows.find(r => r.sessionId === body.sessionId)
          ?? (body.presetId === 'werden-supervisor' ? rows[0]! : {sessionId:'fresh',topicId:body.topicId,presetId:body.presetId,title:'新记录'})
        if (!rows.includes(row)) rows.push(row)
        return Response.json(row)
      }
      if (route === 'sessions?topicId=scope') return Response.json([...rows, {sessionId:'wrong',topicId:'other',presetId:'writer',title:'另一课题'}])
      const binding = rows.find(r => route === `sessions/${r.sessionId}`)
      if (binding) return Response.json({ binding, running:false, messages:[{id:'u',role:'user',parts:[{type:'text',text:`内容-${binding.sessionId}`}]}] })
      return Response.json({})
    })
    try {
      const {stage} = await mount({colorMode:'light',data:{
        topics: [{ id: 'scope', title: 'Scope', summary: '', nodes: [] }],
        agents: [
          { id: 'werden-supervisor', name: '小准 · 课题总控', role: '总控', kind: 'auto', description: '总控' },
          { id: 'writer', name: '论文写作', role: '写作', kind: 'specialist', description: '写作' },
        ],
      }})
      const openHistory = async () => {
        const trigger = stage.querySelector<HTMLButtonElement>('[data-slot="research-session-history"]')!
        await act(async () => {
          trigger.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, button: 0 }))
          trigger.click()
        })
      }
      // On supervisor: no "+ 新会话" button; pinned supervisor session opens directly by ID without fresh:true.
      await openHistory()
      expect(document.querySelector('[data-slot="research-agent-new-session"]')).toBeNull()
      expect(document.querySelector('[data-slot="research-supervisor-singleton-note"]')).not.toBeNull()
      const pinned = document.querySelector<HTMLButtonElement>('[data-slot="research-supervisor-session"]')!
      await act(async () => { pinned.click() })
      expect(opens[0]).toEqual({sessionId:'old-supervisor',topicId:'scope'})
      expect(stage.textContent).toContain('内容-old-supervisor')

      // Reopen specialist history by ID -> "+ 新会话" becomes available for specialist and creates one fresh session per click sequence.
      await openHistory()
      expect(document.body.textContent).not.toContain('另一课题')
      const personalItem = document.querySelector<HTMLButtonElement>('button[data-session-id="old-personal"]')!
      await act(async () => { personalItem.click() })
      expect(opens.at(-1)).toEqual({sessionId:'old-personal',topicId:'scope'})
      expect(stage.textContent).toContain('内容-old-personal')

      await openHistory()
      const fresh = document.querySelector<HTMLButtonElement>('[data-slot="research-agent-new-session"]')!
      expect(fresh).not.toBeNull()
      await act(async () => { fresh.click(); fresh.click() })
      expect(opens.at(-1)).toEqual({presetId:'writer',topicId:'scope',fresh:true})
      expect(stage.textContent).toContain('内容-fresh')

      rejectFresh = true
      await openHistory()
      await act(async () => { document.querySelector<HTMLButtonElement>('[data-slot="research-agent-new-session"]')!.click() })
      expect(stage.textContent).toContain('新建失败')
      expect(stage.textContent).toContain('内容-fresh')

      // Clicking supervisor in top Preset bar switches directly back to the singleton supervisor without a confirmation dialog.
      await clickPresetButton(stage, b => b.textContent?.includes('小准 · 课题总控') ?? false)
      expect(stage.querySelector('[aria-label="确认更换科研角色"]')).toBeNull()
      expect(opens.at(-1)).toEqual({sessionId:'old-supervisor',topicId:'scope'})
      expect(stage.textContent).toContain('内容-old-supervisor')
    } finally { fetchSpy.mockRestore() }
  })

  it('keeps the home welcome for an empty conversation and opens the thread once a message exists', async () => {
    const binding = {
      sessionId: 'sess-empty',
      presetId: 'werden-supervisor',
      topicId: 'topic-2',
      title: '数学研究分身',
    }
    let messages: Array<{ id: string; role: string; parts: Array<{ type: string; text: string }> }> = []
    let running = false
    let hasMore = false
    let stream!: EventTarget
    class Stream extends EventTarget {
      constructor() {
        super()
        stream = this
      }
      close() {}
    }
    vi.stubGlobal('EventSource', Stream)
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (url, init) => {
      const route = String(url).replace('/werden/api/', '')
      if (route === 'models') return Response.json({ groups: [], routableProviders: [], default: null })
      if (route === 'sessions' && init?.method === 'POST') {
        expect(JSON.parse(String(init.body)).topicId).toBe(binding.topicId)
        return Response.json(binding)
      }
      if (route === 'sessions?topicId=topic-2') return Response.json([binding])
      if (route === 'sessions/sess-empty') return Response.json({ binding, running, messages, hasMore })
      return Response.json({})
    })
    const publish = async (next: { running?: boolean; hasMore?: boolean; text?: string }) => {
      if (next.running !== undefined) running = next.running
      if (next.hasMore !== undefined) hasMore = next.hasMore
      messages = next.text
        ? [{ id: 'u1', role: 'user', parts: [{ type: 'text', text: next.text }] }]
        : []
      await act(async () => {
        stream.dispatchEvent(new MessageEvent('snapshot', {
          data: JSON.stringify({ binding, running, messages, hasMore }),
        }))
      })
    }
    try {
      const { stage } = await mount({
        colorMode: 'light',
        data: {
          userName: '陈予安',
          topics: [
            { id: 'topic-1', title: 'QA1: Simple pendulum', summary: '单摆周期核验', nodes: [] },
            { id: 'topic-2', title: '热流试验数据复核', summary: '空画布，用来看起步引导。', nodes: [] },
          ],
          graphNodes: [],
          edges: [],
          agents: [
            { id: 'werden-supervisor', name: '小准 · 课题总控', role: 'Auto', kind: 'auto', description: '统筹派活。' },
          ],
          inspirations: [],
        },
      })
      const home = () => stage.querySelector('[data-slot="research-home"]')
      const thread = () => stage.querySelector('[data-slot="block-agent-chat-thread"]')
      const dialogue = () => [...stage.querySelectorAll('[data-slot="research-view-pill"] button')].find(button =>
        button.textContent?.trim() === '对话',
      )
      const canvas = () => [...stage.querySelectorAll('[data-slot="research-view-pill"] button')].find(button =>
        button.textContent?.trim() === '画布',
      )

      expect(home()?.textContent).toContain('今天想从哪里开始')
      const whaleAction = [...home()!.querySelectorAll<HTMLButtonElement>('[data-slot="research-home-quick-action"]')]
        .find(button => button.textContent?.includes('鲸吞建库'))
      expect(whaleAction).not.toBeUndefined()
      expect(whaleAction?.title).toContain('确认后再发送')
      expect(whaleAction?.title).not.toContain('werden_paper_whale')
      expect(whaleAction?.title).not.toContain('PAPER_WHALE_STATUS')
      await act(async () => whaleAction?.click())
      expect(home()?.querySelector<HTMLTextAreaElement>('textarea[aria-label="AI 对话消息输入"]')?.value).toContain('preview')
      expect(home()?.querySelector<HTMLTextAreaElement>('textarea[aria-label="AI 对话消息输入"]')?.value).toContain('等待我确认')
      expect(home()?.textContent).toContain('陈予安')
      const agentTag = home()?.querySelector('[data-slot="research-home-agent-tag"]')
      expect(agentTag).not.toBeNull()
      expect(agentTag?.textContent).toContain('小准 · 课题总控')
      expect(home()?.textContent).toContain('会话历史')
      expect(home()?.textContent).toContain('还没有会话')
      expect(home()?.textContent).not.toContain('最近课题')
      expect(home()?.querySelector('[data-slot="research-home-topic"]')).toBeNull()
      expect(thread()).toBeNull()

      await act(async () => dialogue()?.dispatchEvent(new MouseEvent('click', { bubbles: true })))
      expect(home()).not.toBeNull()
      expect(thread()).toBeNull()

      const topicTrigger = document.querySelector<HTMLButtonElement>('[data-slot="sidebar-topic-trigger"]')
      await act(async () => {
        topicTrigger?.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, button: 0 }))
        topicTrigger?.click()
      })
      const secondTopic = [...document.querySelectorAll<HTMLButtonElement>('button')].find(item =>
        item.textContent?.includes('热流试验数据复核'),
      )
      await act(async () => secondTopic?.click())
      expect(home()).not.toBeNull()
      expect(thread()).toBeNull()
      expect(document.querySelector('[data-slot="sidebar-topic-trigger"]')?.getAttribute('aria-label')).toContain('热流试验数据复核')
      await act(async () => {
        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
      })

      await startFreshSession(stage)
      await act(async () => {
        await Promise.resolve()
        await Promise.resolve()
      })
      expect(home()?.textContent).toContain('今天想从哪里开始')
      expect(thread()).toBeNull()
      expect(stage.querySelector('[data-slot="composer-status-tab"]')).toBeNull()
      expect(stage.querySelector<HTMLTextAreaElement>('textarea[aria-label="AI 对话消息输入"]')?.placeholder).toContain('问问')
      expect(stage.querySelector<HTMLTextAreaElement>('textarea[aria-label="AI 对话消息输入"]')?.placeholder).toContain('随时问问助手')

      await publish({ running: true })
      expect(home()).toBeNull()
      expect(thread()).not.toBeNull()
      expect(stage.textContent).toContain('正在等待回复')

      await publish({ running: false, text: '单摆周期是多少' })
      expect(home()).toBeNull()
      expect(stage.textContent).toContain('单摆周期是多少')

      await publish({ running: false, hasMore: true })
      expect(home()).toBeNull()
      expect(stage.textContent).toContain('加载更早的消息')

      await publish({ running: false, hasMore: false })
      expect(home()?.textContent).toContain('今天想从哪里开始')
      expect(stage.querySelector('[data-slot="composer-status-tab"]')).toBeNull()
      expect(thread()).toBeNull()

      await act(async () => canvas()?.dispatchEvent(new MouseEvent('click', { bubbles: true })))
      expect(home()).toBeNull()
      expect(stage.querySelector('[data-slot="question-evolution-canvas"], [data-slot="research-canvas-view"]')).not.toBeNull()

      await act(async () => dialogue()?.dispatchEvent(new MouseEvent('click', { bubbles: true })))
      expect(home()?.textContent).toContain('今天想从哪里开始')
      expect(thread()).toBeNull()
    } finally {
      fetchSpy.mockRestore()
      vi.stubGlobal('EventSource', undefined)
    }
  })

  it('lists session history cards with a mark, title, time and running state', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => Response.json({}))
    try {
      const { stage } = await mount({
        colorMode: 'light',
        data: {
          topics: [{
            id: 'topic-1',
            title: 'QA1: Simple pendulum',
            summary: '',
            nodes: [],
            sessions: [
              { id: 's-idle', title: '昨天的对照', updatedLabel: '昨天', agentId: 'werden-literature' },
              { id: 's-run', title: '正在算单摆', updatedLabel: '今天 09:40', agentId: 'werden-literature', running: true },
            ],
          }, {
            id: 'topic-2', title: '其他课题', summary:'', nodes:[],
            sessions: [{ id: 's-other', title: '其他课题不应显示', updatedLabel: '今天', agentId: 'werden-literature' }],
          }],
          graphNodes: [],
          edges: [],
          inspirations: [],
          agents: [
            { id: 'werden-supervisor', name: '小准 · 课题总控', role: 'Auto', kind: 'auto', description: '', tone: 1 },
            { id: 'werden-literature', name: '文献', role: '文献情报', kind: 'specialist', description: '', tone: 2 },
          ],
        },
      })
      const cards = [...stage.querySelectorAll<HTMLElement>('[data-slot="block-session-list-row"]')]
      expect(cards).toHaveLength(2)
      expect(stage.querySelector('[data-slot="research-home-recent"]')?.textContent).toContain('今天')
      expect(cards[0]?.textContent).toContain('正在算单摆')
      expect(cards[0]?.textContent).toContain('09:40')
      expect(cards[0]?.getAttribute('data-state')).toBe('running')
      expect(cards[0]?.textContent).toContain('运行中')
      expect(cards[0]?.querySelector('svg')).not.toBeNull()
      expect(cards[1]?.textContent).toContain('昨天的对照')
      expect(cards[1]?.getAttribute('data-state')).toBe('idle')
      expect(stage.querySelector('[data-slot="research-home-topic"]')).toBeNull()
      expect(stage.querySelector('[data-slot="research-home-inspiration-empty"]')).not.toBeNull()
      expect(stage.textContent).toContain('暂无灵感案例')
    } finally {
      fetchSpy.mockRestore()
    }
  })

  it('preserves Markdown and original anchor addresses without awarding verification from location alone', () => {
    const markdown = '# 结果\n\n|列|\n|---|\n|$E=mc^2$ [[cite:abc,werden:anchor/def]] [[cite:abc]]|'
    const tab = resourceToDetailTab({address:'werden:survey/s', version:2, text:markdown})
    expect(tab).toMatchObject({markdown, anchors:[{id:'abc',state:'unverified'},{id:'def',state:'unverified'}]})
    expect(tab.paragraphs).toBeUndefined()
    expect(resourceToDetailTab({address:'werden:file/topics/n.md',kind:'file',text:markdown})).toMatchObject({title:'结果',markdown})
    expect(resourceRoute('werden:file/topics/a #.md', 9)).toBe('resource?address=werden%3Afile%2Ftopics%2Fa+%23.md')
    expect(resourceRoute('werden:survey/s', 9)).toContain('&version=9')
    expect(resourceRoute('werden:figure/f', 2)).toBe('resource?address=werden%3Afigure%2Ff&version=2')
    const resource = {anchorId:'a',parseId:'rev',paperId:'p',page:3,text:'摘录'}
    expect(resourceToDetailTab({address:'werden:anchor/a',kind:'anchor',resource}).anchors?.[0]?.state).toBe('located')
    expect(resourceToDetailTab({address:'werden:anchor/a',kind:'anchor',resource:{...resource,engine:'abstract'}}).anchors?.[0]?.state).toBe('abstract_only')
    expect(resourceToDetailTab({address:'werden:anchor/a',kind:'anchor',resource:{...resource,stale:true}}).anchors?.[0]?.state).toBe('stale')
  })

  it('transitions a mounted demo surface to live data in place', async () => {
    const {surface,stage} = await mount({colorMode:'light'})
    const frame = stage.querySelector('[data-slot="research-workbench"]')
    await act(async () => surface.setData?.({topics:[{id:'t',title:'重连成功的课题',summary:'',nodes:[]}]}))
    expect(stage.querySelector('[data-slot="research-workbench"]')).toBe(frame)
    expect(document.querySelector('[data-slot="sidebar-topic-trigger"]')?.getAttribute('aria-label')).toContain('重连成功的课题')
    expect(stage.textContent).not.toContain('演示数据 · 对话尚未接通 DSH 会话')
  })

  it('searches duplicate topic names by ID and keeps the scope menu inside the sidebar', async () => {
    const { sidebar, stage } = await mount({ colorMode: 'light', collapsed: false, data: { topics: [
      { id: 'wave-A', title: '波动研究', nodes: [], summary: '甲组' },
      { id: 'wave-B', title: '波动研究', nodes: [], summary: '乙组' },
    ] } })
    const trigger = sidebar.querySelector<HTMLButtonElement>('[data-slot="sidebar-topic-trigger"]')!
    await act(async () => trigger.click())
    const search = sidebar.querySelector<HTMLInputElement>('[aria-label="搜索和切换课题"]')!
    expect(search.closest('[data-werden-ui]')).not.toBeNull()
    expect(sidebar.querySelectorAll('[data-slot="sidebar-topic-option"]')).toHaveLength(2)
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(search, 'wave-b')
      search.dispatchEvent(new Event('input', { bubbles: true }))
    })
    const choices = sidebar.querySelectorAll<HTMLButtonElement>('[data-slot="sidebar-topic-option"]')
    expect(choices).toHaveLength(1)
    expect(choices[0]!.textContent).toContain('乙组')
    expect(sidebar.textContent).toContain('新建课题')
    await act(async () => choices[0]!.click())
    expect(document.querySelector('[data-slot="sidebar-topic-trigger"]')?.getAttribute('aria-label')).toContain('波动研究')
    expect(stage.querySelector('[data-slot="composer-topic-trigger"]')).toBeNull()
    await act(async () => trigger.click())
    expect(sidebar.querySelector('[data-slot="sidebar-topic-option"][aria-pressed="true"]')?.textContent).toContain('wave-B')
  })

  it('opens the scoped settings modal without touching host scroll and dims the host sidebar', async () => {
    const { sidebar, stage } = await mount({ colorMode: 'light' })
    const trigger = sidebar.querySelector('[data-slot="research-sidebar-user-trigger"]')
    expect(trigger).not.toBeNull()
    await act(async () => {
      trigger?.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, button: 0 }))
      trigger?.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    })
    const settingsEntry = document.querySelector('[data-slot="research-user-menu-settings"]')
    expect(settingsEntry).not.toBeNull()
    await act(async () => settingsEntry?.dispatchEvent(new MouseEvent('click', { bubbles: true })))

    expect(stage.querySelector('[data-slot="research-settings"]')).not.toBeNull()
    expect(sidebar.querySelector('[data-slot="research-sidebar-modal-mask"]')).not.toBeNull()
    expect(document.body.style.overflow).toBe('')
    expect(document.body.getAttribute('style')).toBeNull()
  })

  it('exposes 关于与更新 under settings and renders live updater status from the bridge', async () => {
    const updaterStatus = {
      phase: 'idle',
      channel: 'stable',
      defaultChannel: 'stable',
      currentVersion: '0.1.0',
      currentSource: 'github:YangAeronautics/Werden-Science#v0.1.0',
      sourceKind: 'tag',
      profileName: 'web',
      dsh: {
        status: 'verified',
        version: '0.3.0-rc.4',
        declaredRange: '>=0.3.0-rc.1 <0.4.0-alpha.3 || >=0.4.0-rc.1 <=0.4.0-rc.1',
        verifiedRange: '>=0.3.0-rc.1 <=0.3.0-rc.5',
        verifiedLabel: '0.3.0-rc.1 ～ 0.3.0-rc.5、0.4.0-alpha.1 ～ 0.4.0-alpha.2、0.4.0-rc.1',
        verifiedVersions: ['0.3.0-rc.1', '0.3.0-rc.2', '0.3.0-rc.3', '0.3.0-rc.4', '0.3.0-rc.5'],
        buildBaseline: '0.3.0-rc.4',
        notice: null,
      },
      candidate: null,
      compatibility: null,
      legacy: null,
      progress: null,
      error: null,
      check: { status: 'never', checkedAt: null, errorCode: null, errorMessage: null },
      lastUpdated: null,
      message: null,
    }
    const fetcher = vi.spyOn(globalThis, 'fetch').mockImplementation(async url => {
      const route = String(url).replace('/werden/api/', '')
      if (route === 'updater') return Response.json(updaterStatus)
      return Response.json({})
    })
    try {
      const { sidebar, stage } = await mount({ colorMode: 'light', data: { topics: [] } })
      await openSettingsFromUserMenu(sidebar)
      expect(stage.querySelector('[data-slot="research-settings"]')).not.toBeNull()
      const tab = [...stage.querySelectorAll<HTMLButtonElement>('[data-slot="research-settings-tab"]')].find(button =>
        button.textContent?.includes('关于与更新'),
      )
      expect(tab).toBeDefined()
      await act(async () => tab!.click())
      await act(async () => {
        await new Promise(resolve => setTimeout(resolve, 30))
      })
      const section = stage.querySelector('[data-slot="updater-settings"]')
      expect(section).not.toBeNull()
      expect(section?.querySelector('[data-slot="updater-current-version"]')?.textContent).toContain('0.1.0')
      expect(section?.textContent).toContain('检查更新')
      expect(section?.textContent).toContain('更新完成后需要重启 DSH 生效')
      expect(fetcher.mock.calls.some(([url]) => String(url).endsWith('/updater'))).toBe(true)
    } finally {
      fetcher.mockRestore()
    }
  })

  it('portals the user menu into the sidebar column, above the host drawer chrome', async () => {
    // rc.5 at 713px with the drawer open: shell.overlay is z=20 while the drawer column is z=71 and
    // the mask z=70. A menu portalled to the overlay layer hit-tested onto the sidebar's own scroll
    // container, so 设置 could not be clicked at all on a narrow window.
    const { sidebar } = await mount({ colorMode: 'light', collapsed: false, drawer: true })
    const nav = sidebar.querySelector('[data-slot="research-sidebar"]')
    expect(nav).not.toBeNull()
    const trigger = sidebar.querySelector('[data-slot="research-sidebar-user-trigger"]')
    await act(async () => {
      trigger?.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, button: 0 }))
      trigger?.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    })
    const menu = document.querySelector('[data-slot="research-user-menu"]')
    expect(menu).not.toBeNull()
    expect(menu?.querySelector('[data-slot="research-user-menu-settings"]')).not.toBeNull()
  })

  it('asks the host to close its drawer exactly once before opening settings', async () => {
    const onToggleSidebar = vi.fn()
    const { sidebar, stage } = await mount({ colorMode: 'light', collapsed: false, drawer: true, onToggleSidebar })

    await openSettingsFromUserMenu(sidebar)

    // 抽屉真正打开（drawer && !collapsed）时抽屉层 z=71 高于 shell.overlay 的 z=20：
    // 开设置前必须请宿主收抽屉，且只能发一次。
    expect(onToggleSidebar).toHaveBeenCalledTimes(1)
    expect(stage.querySelector('[data-slot="research-settings"]')).not.toBeNull()
    expect(stage.querySelector('[data-slot="research-settings-drawer-notice"]')).toBeNull()
  })

  it('opens settings without touching the host sidebar when the host is not in drawer mode', async () => {
    const onToggleSidebar = vi.fn()
    const { sidebar, stage } = await mount({ colorMode: 'light', drawer: false, onToggleSidebar })

    await openSettingsFromUserMenu(sidebar)

    expect(onToggleSidebar).not.toHaveBeenCalled()
    expect(stage.querySelector('[data-slot="research-settings"]')).not.toBeNull()
    expect(stage.querySelector('[data-slot="research-settings-drawer-notice"]')).toBeNull()
  })

  it('does not toggle the host drawer again while it is already open', async () => {
    const onToggleSidebar = vi.fn()
    const { sidebar } = await mount({ colorMode: 'light', collapsed: false, drawer: true, onToggleSidebar })
    const collapse = sidebar.querySelector('[data-slot="research-topbar-sidebar-toggle"]')
    expect(collapse).not.toBeNull()

    await act(async () => collapse?.dispatchEvent(new MouseEvent('click', { bubbles: true })))

    // 抽屉已开（drawer && !collapsed）：宿主没有 narrowExpanded 读接口（H02），
    // 再发一次 toggle 只能靠猜方向，于是不动作，交给后续重构。
    expect(onToggleSidebar).not.toHaveBeenCalled()
  })

  it('still forwards an explicit expand when the drawer form is closed', async () => {
    const onToggleSidebar = vi.fn()
    const { stage } = await mount({ colorMode: 'light', collapsed: true, drawer: true, onToggleSidebar })
    const toggle = stage.querySelector('[data-slot="research-topbar-sidebar-toggle"]')
    expect(toggle).not.toBeNull()

    await act(async () => toggle?.dispatchEvent(new MouseEvent('click', { bubbles: true })))

    // `drawer` 只是「形态」（真机 713×900 收起时也为 true）；此时没有遮罩，用户点开就是真意图。
    expect(onToggleSidebar).toHaveBeenCalledTimes(1)
  })

  it('still forwards the expand toggle to the host when no drawer is involved', async () => {
    const onToggleSidebar = vi.fn()
    const { stage } = await mount({ colorMode: 'light', collapsed: true, drawer: false, onToggleSidebar })
    const toggle = stage.querySelector('[data-slot="research-topbar-sidebar-toggle"]')
    expect(toggle).not.toBeNull()

    await act(async () => toggle?.dispatchEvent(new MouseEvent('click', { bubbles: true })))

    expect(onToggleSidebar).toHaveBeenCalledTimes(1)
  })

  it('degrades visibly instead of throwing when the host refuses to close its drawer', async () => {
    const onToggleSidebar = vi.fn(() => { throw new Error('layout service unavailable') })
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    try {
      const { surface, sidebar, stage } = await mount({ colorMode: 'light', drawer: true, onToggleSidebar })
      await openSettingsFromUserMenu(sidebar)

      expect(onToggleSidebar).toHaveBeenCalledTimes(1)
      // 弹窗照常打开，但降级不说没有：设置页上要看得到“可能被遮挡”。
      expect(stage.querySelector('[data-slot="research-settings"]')).not.toBeNull()
      const notice = stage.querySelector('[data-slot="research-settings-drawer-notice"]')
      expect(notice?.textContent).toContain('窄屏下宿主左栏抽屉仍开启')
      expect(notice?.textContent).toContain('设置弹窗可能被')
      expect(warn).toHaveBeenCalled()

      // 宿主自己收了抽屉后，提示自行消失。
      await act(async () => surface.setDrawer?.(false))
      expect(stage.querySelector('[data-slot="research-settings-drawer-notice"]')).toBeNull()
    } finally {
      warn.mockRestore()
    }
  })

  it('unmounts the drawer-aware surface without residue or extra host toggles', async () => {
    const onToggleSidebar = vi.fn()
    const { surface, sidebar, stage } = await mount({ colorMode: 'light', drawer: true, onToggleSidebar })
    await openSettingsFromUserMenu(sidebar)

    await act(async () => surface.unmount())
    expect(sidebar.childNodes).toHaveLength(0)
    expect(stage.childNodes).toHaveLength(0)
    expect(onToggleSidebar).toHaveBeenCalledTimes(1)
    mounted.pop()
  })

  it('drops the demo notice once real modules arrive, and keeps exit reachable from the user menu', async () => {
    const onExit = vi.fn()
    const data: ResearchSurfaceData = {
      userName: '林同学',
      topics: [{ id: 'topic-real', title: '真实课题：前缘钝化', summary: '来自 Bridge 快照', nodes: [] }],
      graphNodes: [],
      edges: [],
      agents: [
        { id: 'werden-supervisor', name: '小准 · 课题总控', role: 'Auto', kind: 'auto', description: '统筹派活。' },
      ],
      inspirations: [],
    }
    const { sidebar, stage } = await mount({ colorMode: 'light', onExit, data })

    expect(document.querySelector('[data-slot="sidebar-topic-trigger"]')?.getAttribute('aria-label')).toContain('真实课题：前缘钝化')
    expect(stage.textContent).not.toContain('演示数据 · 对话尚未接通 DSH 会话')
    expect(stage.querySelector('[data-slot="research-topbar-demo"]')).toBeNull()

    const trigger = sidebar.querySelector('[data-slot="research-sidebar-user-trigger"]')
    await act(async () => {
      trigger?.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, button: 0 }))
      trigger?.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    })
    const exit = document.querySelector('[data-slot="research-user-menu-exit"]')
    expect(exit).not.toBeNull()
    await act(async () => exit?.dispatchEvent(new MouseEvent('click', { bubbles: true })))
    expect(onExit).toHaveBeenCalledTimes(1)
  })

  it('unmount leaves no rendering residue in the host containers', async () => {
    const { surface, sidebar, stage } = await mount({ colorMode: 'light' })
    await act(async () => surface.unmount())
    expect(sidebar.childNodes).toHaveLength(0)
    expect(stage.childNodes).toHaveLength(0)
    // Remove from the cleanup list so afterEach does not unmount twice.
    mounted.pop()
  })

  it('keeps the full-window shell.overlay root transparent so it never paints a dark curtain over the workbench', async () => {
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
        colorMode: 'dark',
        onExit: () => undefined,
        onToggleSidebar: () => undefined,
      })
    })
    try {
      const overlayRoot = overlay.querySelector('[data-slot="research-overlay-root"]')
      expect(overlayRoot).not.toBeNull()
      expect(overlayRoot?.classList.contains('pointer-events-none')).toBe(true)
      // Verify the Werden token stylesheet explicitly resets the overlay root background to transparent
      // so `[data-werden-ui] { background-color: var(--background) }` cannot occlude sidebar & stage at z-index 20.
      const tokensCss = readFileSync(resolve(import.meta.dirname, '../src/client/werden-tokens.css'), 'utf8')
      expect(tokensCss).toMatch(/\[data-werden-ui\]\[data-slot="research-overlay-root"\]\s*\{[^}]*background-color:\s*transparent/)
    } finally {
      await act(async () => surface.unmount())
      sidebar.remove()
      stage.remove()
      overlay.remove()
    }
  })

  it('keeps Home composer clean without the redundant status strip, omits fake MCP dots, and scopes textarea focus cleanup', async () => {
    const { stage } = await mount({ colorMode: 'light' })
    const addButton = stage.querySelector('button[aria-label="添加与指令"]')
    expect(addButton).not.toBeNull()
    expect(addButton?.querySelector('.bg-success')).toBeNull()

    expect(stage.querySelector('[data-slot="composer-status-tab"]')).toBeNull()
    expect(stage.querySelector('[data-slot="composer-topic-trigger"]')).toBeNull()

    const tokensCss = readFileSync(resolve(import.meta.dirname, '../src/client/werden-tokens.css'), 'utf8')
    expect(tokensCss).toContain('[data-werden-ui] [data-slot="block-composer-panel"] textarea:focus-visible')
    expect(tokensCss).toContain('outline: none;')
    // Reading scale and reduced motion are real scoped rules, not cosmetic switches.
    expect(tokensCss).toContain('[data-werden-ui][data-reading-scale="large"]')
    expect(tokensCss).toContain('[data-werden-ui] [data-slot="markdown-view"]')
    expect(tokensCss).toContain('[data-werden-ui] [data-reduced-motion] *')
  })

  it('announces the bound conversation, renders controlled H61 decisions, and releases the scope on unmount', async () => {
    const binding = { sessionId: 'managed', topicId: 'scope', presetId: 'werden-supervisor', title: '小准' }
    const onManagedSessionChange = vi.fn()
    const onApprove = vi.fn()
    const runRequests: unknown[] = []
    vi.stubGlobal('EventSource', undefined)
    vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
      if (url.endsWith('/sessions?topicId=scope')) return Response.json([binding])
      if (url.endsWith('/sessions') && init?.method === 'POST') return Response.json(binding)
      if (url.endsWith('/runs/approve')) { runRequests.push(JSON.parse(String(init?.body))); return Response.json('approved') }
      if (url.endsWith('/sessions/managed')) return Response.json({ binding, messages: [], running: false,
        pendingTakeovers: [{ type: 'approval', channel: 'werden-run', id: 'run', runId: 'run', title: '审核实验', summary: '启动实验进程' }],
      })
      return Response.json({}, { status: 404 })
    })
    try {
      const { surface, stage } = await mount({ colorMode: 'light', data: {topics:[{id:'scope',title:'当前课题',summary:'',nodes:[]}]}, onManagedSessionChange })
      expect(onManagedSessionChange).toHaveBeenLastCalledWith(null)
      const historyTrigger = stage.querySelector<HTMLButtonElement>('[data-slot="research-session-history"]')!
      await act(async () => {
        historyTrigger.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, button: 0 }))
        historyTrigger.click()
      })
      await act(async () => { document.querySelector<HTMLButtonElement>('button[data-session-id="managed"]')!.click() })
      expect(onManagedSessionChange).toHaveBeenLastCalledWith('managed')
      await act(async () => surface.setClientTakeovers?.([{ type: 'plan', title: '确认真实计划', onApprove }]))
      const card = stage.querySelector('[data-slot="plan-review-panel"]')
      expect(card?.textContent).toContain('确认真实计划')
      await act(async () => [...card!.querySelectorAll('button')].find(button => button.textContent === '批准计划')!.click())
      expect(onApprove).toHaveBeenCalledOnce()
      await act(async () => surface.setClientTakeovers?.([]))
      expect(stage.querySelector('[data-slot="plan-review-panel"]')).toBeNull()
      const approval = stage.querySelector('[data-slot="approval-panel"]')!
      await act(async () => [...approval.querySelectorAll('button')].find(button => button.textContent === '允许一次')!.click())
      expect(runRequests).toEqual([{ runId: 'run', allow: true }])
      await act(async () => surface.unmount())
      expect(onManagedSessionChange).toHaveBeenLastCalledWith(null)
    } finally { vi.unstubAllGlobals() }
  })

  it('renders DSH real model catalog, saves global default on Home, and applies model & reasoning effort to live sessions', async () => {
    const calls: Array<{ url: string; method: string; body?: unknown }> = []
    class FakeEventSource {
      constructor(readonly url: string) {}
      addEventListener() {}
      close() {}
    }
    vi.stubGlobal('EventSource', FakeEventSource)
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string | URL, init?: RequestInit) => {
        const url = String(input)
        const method = init?.method ?? 'GET'
        const parsedBody = typeof init?.body === 'string' && init.body ? JSON.parse(init.body) : undefined
        calls.push({ url, method, ...(parsedBody !== undefined ? { body: parsedBody } : {}) })

        if (url.endsWith('/werden/api/models') && method === 'GET') {
          return new Response(
            JSON.stringify({
              default: { provider: 'relay', model: 'auto/gpt-6.2-astra' },
              routableProviders: ['beichen', 'relay', 'deepseek-official', 'deepseek-account'],
              groups: [
                { id: 'beichen', name: 'beichen', models: [{ id: 'gpt-6.2-astra', name: 'GPT-6.2 Astra' }] },
                { id: 'deepseek-official', name: 'DeepSeek', models: [{ id: 'deepseek-chat', name: 'DeepSeek-Chat' }] },
                {
                  id: 'relay',
                  name: 'Relay',
                  models: [
                    {
                      id: 'auto/gpt-6.2-astra',
                      name: 'GPT-6.2 Astra · routing group',
                      reasoning: {
                        efforts: [
                          { id: 'low', name: 'Low' },
                          { id: 'medium', name: 'Medium' },
                          { id: 'high', name: 'High' },
                        ],
                      },
                    },
                  ],
                },
                {
                  id: 'deepseek-account',
                  name: 'DeepSeek Account',
                  models: [{ id: 'deepseek-reasoner', name: 'DeepSeek-Reasoner' }],
                },
              ],
              failures: [],
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          )
        }
        if (url.endsWith('/werden/api/models/default') && method === 'PUT') {
          return new Response(JSON.stringify({ selected: parsedBody }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          })
        }
        if (url.endsWith('/werden/api/sessions') && method === 'POST') {
          return new Response(
            JSON.stringify({ sessionId: 'sess-1', topicId: 'topic-1', presetId: 'werden-supervisor', title: '小准 · 课题总控' }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          )
        }
        if (url.endsWith('/werden/api/sessions/sess-1') && method === 'GET') {
          return new Response(
            JSON.stringify({
              binding: { sessionId: 'sess-1', topicId: 'topic-1', presetId: 'werden-supervisor', title: '小准 · 课题总控' },
              running: false,
              modelSelection: null,
              messages: [],
              cursor: 1,
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          )
        }
        if (url.endsWith('/werden/api/sessions/sess-1/model') && method === 'POST') {
          return new Response(JSON.stringify({ selected: parsedBody }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          })
        }
        if (url.endsWith('/werden/api/sessions/sess-1/prompt') && method === 'POST') {
          return new Response(JSON.stringify({ opId: 'op-1' }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          })
        }
        return new Response(JSON.stringify({}), { status: 404, headers: { 'Content-Type': 'application/json' } })
      }),
    )

    try {
      const data: ResearchSurfaceData = {
        userName: '陈予安',
        topics: [{ id: 'topic-1', title: 'QA1: Simple pendulum', summary: '单摆周期核验', nodes: [] }],
        graphNodes: [],
        edges: [],
        agents: [
          { id: 'werden-supervisor', name: '小准 · 课题总控', role: 'Auto', kind: 'auto', description: '统筹派活。' },
        ],
        inspirations: [],
      }
      const { stage } = await mount({ colorMode: 'light', data })
      await act(async () => {
        await Promise.resolve()
        await Promise.resolve()
      })

      expect(stage.textContent).not.toContain('跟随 DSH 当前模型')
      const modelSettingsTab = [...stage.querySelectorAll<HTMLButtonElement>('[data-slot="research-settings-tab"]')].find(button => button.textContent?.trim() === '模型路由')
      expect(modelSettingsTab).not.toBeDefined()
      const modelTrigger = [...stage.querySelectorAll<HTMLButtonElement>('button[aria-haspopup="dialog"]')].find(button => button.textContent?.includes('GPT-6.2 Astra · routing group'))
      expect(modelTrigger).toBeDefined()
      expect(modelTrigger?.textContent).toContain('GPT-6.2 Astra · routing group')
      expect(stage.querySelector('[data-slot="composer-model-effort-caption"]')).toBeNull()
      expect(stage.textContent).not.toContain('Default')

      // Open model picker popover and verify provider group order (DSH host catalog): DeepSeek 账号, DeepSeek, beichen, Relay
      await act(async () => {
        modelTrigger?.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, button: 0 }))
        modelTrigger?.dispatchEvent(new MouseEvent('click', { bubbles: true }))
      })
      const providerGroups = [...document.querySelectorAll<HTMLElement>('[data-slot="composer-model-provider-group"]')].map(
        group => group.getAttribute('aria-label'),
      )
      expect(providerGroups).toEqual(['DeepSeek 账号', 'DeepSeek', 'beichen', 'Relay'])

      // Change reasoning effort on Home screen before any session exists -> saves global default via PUT /models/default
      const effortTrigger = document.querySelector<HTMLButtonElement>('button[aria-label^="推理等级："]')
      expect(effortTrigger?.textContent).toContain('Default')
      await act(async () => {
        effortTrigger?.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, button: 0 }))
        effortTrigger?.dispatchEvent(new MouseEvent('click', { bubbles: true }))
      })
      const highOption = [...document.querySelectorAll<HTMLButtonElement>('[aria-label="推理等级"] button')].find(
        btn => btn.textContent === '高',
      )
      expect(highOption).toBeDefined()
      await act(async () => {
        highOption?.dispatchEvent(new MouseEvent('click', { bubbles: true }))
      })

      expect(calls).toContainEqual({
        url: '/werden/api/models/default',
        method: 'PUT',
        body: { provider: 'relay', model: 'auto/gpt-6.2-astra', reasoningEffort: 'high' },
      })
      expect(stage.querySelector('[data-slot="composer-model-effort-caption"]')?.textContent).toBe('高')

      // Submitting first prompt on Home screen opens session AND applies the pre-selected model+effort before prompt
      const textarea = stage.querySelector<HTMLTextAreaElement>('textarea[aria-label="AI 对话消息输入"]')
      expect(textarea).not.toBeNull()
      await act(async () => {
        const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set
        setter?.call(textarea, '核对单摆公式出处')
        textarea?.dispatchEvent(new Event('input', { bubbles: true }))
      })
      Object.defineProperty(textarea, 'scrollHeight', { configurable: true, value: 320 })
      await act(async () => { window.dispatchEvent(new Event('resize')) })
      const expand = stage.querySelector<HTMLButtonElement>('[data-slot="composer-expand"]')!
      expect(expand.getAttribute('aria-expanded')).toBe('false')
      await act(async () => expand.click())
      expect(textarea?.style.height).toBe('320px')
      expect(textarea?.value).toBe('核对单摆公式出处')
      await act(async () => expand.click())
      expect(textarea?.style.height).toBe('200px')
      const sendBtn = stage.querySelector<HTMLButtonElement>('button[aria-label="发送消息"]')
      await act(async () => {
        sendBtn?.dispatchEvent(new MouseEvent('click', { bubbles: true }))
      })
      await act(async () => {
        await Promise.resolve()
        await Promise.resolve()
      })

      const sessionModelIndex = calls.findIndex(
        item => item.url === '/werden/api/sessions/sess-1/model' && item.method === 'POST',
      )
      const promptIndex = calls.findIndex(
        item => item.url === '/werden/api/sessions/sess-1/prompt' && item.method === 'POST',
      )
      expect(sessionModelIndex).toBeGreaterThan(-1)
      expect(promptIndex).toBeGreaterThan(sessionModelIndex)
      expect(calls[sessionModelIndex]?.body).toEqual({
        provider: 'relay',
        model: 'auto/gpt-6.2-astra',
        reasoningEffort: 'high',
      })
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('uses the acknowledged settings default for Home without turning it into a session override', async () => {
    const defaultModel = { provider: 'deepseek-official', model: 'deepseek-chat' }
    const nextModel = { provider: 'deepseek-official', model: 'deepseek-pro' }
    const binding = { sessionId: 'settings-session', topicId: 'topic-settings', presetId: 'werden-supervisor', title: '小准 · 课题总控' }
    const fetcher = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const route = String(input).split('/werden/api/')[1]
      if (route === 'models') return Response.json({
        default: defaultModel, routableProviders: ['deepseek-official'],
        groups: [{ id: 'deepseek-official', name: 'DeepSeek', models: [{ id: defaultModel.model, name: 'DeepSeek Chat' }, { id: nextModel.model, name: 'DeepSeek Pro' }] }],
      })
      if (route === 'settings/engines') return Response.json({
        mineruApiKey: { configured: false }, autoIngest: true,
        digupDownloadSource: 'huggingface', defaultModel: '', degraded: false,
      })
      if (route === 'models/default') return Response.json({ selected: JSON.parse(String(init?.body)) })
      if (route === 'sessions' && init?.method === 'POST') return Response.json(binding)
      if (route === 'sessions/settings-session') return Response.json({ binding, running: false, modelSelection: nextModel, messages: [] })
      if (route === 'sessions/settings-session/prompt') return Response.json({ opId: 'op-settings' })
      return Response.json({}, { status: 404 })
    })
    try {
      const { sidebar, stage } = await mount({ colorMode: 'light', data: {
        topics: [{ id: 'topic-settings', title: '模型设置课题', summary: '', nodes: [] }],
        graphNodes: [], edges: [], inspirations: [],
        agents: [{ id: 'werden-supervisor', name: binding.title, role: 'Auto', kind: 'auto', description: '' }],
      } })
      const trigger = sidebar.querySelector('[data-slot="research-sidebar-user-trigger"]')
      await act(async () => {
        trigger?.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, button: 0 }))
        trigger?.dispatchEvent(new MouseEvent('click', { bubbles: true }))
      })
      await act(async () => document.querySelector<HTMLElement>('[data-slot="research-user-menu-settings"]')?.click())
      await act(async () => stage.querySelector<HTMLButtonElement>('[data-slot="research-settings-tab"][data-tab="models"]')?.click())
      const picker = stage.querySelector<HTMLButtonElement>('[data-slot="research-model-routing"] [role="combobox"]')
      expect(picker?.textContent).toContain('DeepSeek Chat')
      await act(async () => picker?.click())
      const pro = [...document.querySelectorAll<HTMLButtonElement>('[data-slot="model-picker"] button')].find(btn => btn.textContent?.trim() === 'DeepSeek Pro')
      expect(pro).toBeDefined()
      await act(async () => pro?.click())
      expect(stage.textContent).toContain('模型配置已保存，尚未验证调用。')
      expect(fetcher).toHaveBeenCalledWith('/werden/api/models/default', expect.objectContaining({ method: 'PUT', body: JSON.stringify(nextModel) }))
      await act(async () => stage.querySelector<HTMLButtonElement>('[data-slot="research-settings-close"]')?.click())
      expect([...stage.querySelectorAll('button[aria-haspopup="dialog"]')].some(button => button.textContent?.includes('DeepSeek Pro'))).toBe(true)

      const textarea = stage.querySelector<HTMLTextAreaElement>('textarea[aria-label="AI 对话消息输入"]')
      expect(textarea).not.toBeNull()
      await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(textarea, '核查设置默认模型')
        textarea!.dispatchEvent(new Event('input', { bubbles: true }))
      })
      await act(async () => stage.querySelector<HTMLButtonElement>('button[aria-label="发送消息"]')?.click())
      expect(fetcher).toHaveBeenCalledWith('/werden/api/sessions', expect.objectContaining({
        method: 'POST', body: JSON.stringify({ presetId: binding.presetId, topicId: binding.topicId }),
      }))
      expect(fetcher).toHaveBeenCalledWith('/werden/api/sessions/settings-session/prompt', expect.objectContaining({ method: 'POST' }))
      expect(fetcher.mock.calls.some(([input]) => String(input).endsWith('/sessions/settings-session/model'))).toBe(false)
    } finally {
      fetcher.mockRestore()
    }
  })

  it('keeps the top status bar with topic switching on Home and degrades gracefully when /models fails', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string | URL) => {
        const url = String(input)
        if (url.endsWith('/werden/api/models')) {
          return new Response(JSON.stringify({ code: 'NOT_FOUND', message: '未找到模型路由' }), {
            status: 404,
            headers: { 'Content-Type': 'application/json' },
          })
        }
        return new Response(JSON.stringify({}), { status: 404, headers: { 'Content-Type': 'application/json' } })
      }),
    )

    try {
      const data: ResearchSurfaceData = {
        userName: '陈予安',
        topics: [
          { id: 'topic-a', title: 'QA1: Simple pendulum', summary: '单摆核验', nodes: [] },
          { id: 'topic-b', title: '乘波体前缘热流', summary: '高超声速气动热', nodes: [] },
        ],
        graphNodes: [],
        edges: [],
        agents: [
          { id: 'werden-supervisor', name: '小准 · 课题总控', role: 'Auto', kind: 'auto', description: '统筹派活。' },
        ],
        inspirations: [],
      }
      const { stage } = await mount({ colorMode: 'light', data })
      await act(async () => {
        await Promise.resolve()
        await Promise.resolve()
      })

      // Home no longer renders the redundant status strip.
      expect(stage.querySelector('[data-slot="composer-status-tab"]')).toBeNull()

      // Only the sidebar changes scope. The composer cannot open a second selector.
      expect(stage.querySelector('[data-slot="composer-topic-trigger"]')).toBeNull()
      const topicTrigger = document.querySelector<HTMLButtonElement>('[data-slot="sidebar-topic-trigger"]')
      expect(topicTrigger).not.toBeNull()
      await act(async () => {
        topicTrigger?.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, button: 0 }))
        topicTrigger?.dispatchEvent(new MouseEvent('click', { bubbles: true }))
      })
      const secondTopic = [...document.querySelectorAll<HTMLButtonElement>('button')].find(btn =>
        btn.textContent?.includes('乘波体前缘热流'),
      )
      expect(secondTopic).toBeDefined()
      await act(async () => {
        secondTopic?.dispatchEvent(new MouseEvent('click', { bubbles: true }))
      })
      expect(document.querySelector('[data-slot="sidebar-topic-trigger"]')?.getAttribute('aria-label')).toContain('乘波体前缘热流')

      // Model picker degrades honestly instead of falsely locking on "暂无可用模型".
      const modelTrigger = [...stage.querySelectorAll<HTMLButtonElement>('button[aria-haspopup="dialog"]')].find(button => button.textContent?.includes('跟随 DSH 当前模型'))
      expect(modelTrigger).toBeDefined()
      expect(modelTrigger?.disabled).toBe(false)
      expect(modelTrigger?.textContent).toContain('跟随 DSH 当前模型')
      expect(modelTrigger?.textContent).not.toContain('暂无可用模型')
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('renders the unified L-shaped topbar + recessed rounded stage and emits live host frame tokens', async () => {
    const tokenUpdates: HostFrameTokenOverrides[] = []
    const sidebar = document.createElement('div')
    const stage = document.createElement('div')
    document.body.append(sidebar, stage)
    let surface!: MountedResearchSurface
    await act(async () => {
      surface = mountResearchSurface({
        sidebar,
        stage,
        colorMode: 'dark',
        onFrameTokensChange: tokens => tokenUpdates.push(tokens),
        onExit: () => undefined,
        onToggleSidebar: () => undefined,
      })
    })
    try {
      const topbar = stage.querySelector('[data-slot="research-topbar"]')
      const stageSurface = stage.querySelector('[data-slot="research-stage-surface"]')
      const sidebarRoot = sidebar.querySelector('[data-slot="research-sidebar-root"]')
      expect(topbar).not.toBeNull()
      expect(sidebarRoot).not.toBeNull()
      expect(stageSurface?.className).not.toContain('rounded-lg')
      expect(stageSurface?.className).not.toContain('mr-2')
      const workbench = stage.querySelector('[data-slot="research-workbench"]')
      expect(workbench?.hasAttribute('data-frame-mode')).toBe(false)
      // Default preference is `system`, so the workbench follows the host's dark palette.
      expect(workbench?.classList.contains('dark')).toBe(true)

      expect(tokenUpdates.length).toBeGreaterThanOrEqual(1)
      const initial = tokenUpdates.at(-1)!
      expect(initial).toEqual(buildHostFrameTokenOverrides('studio', 'dark'))

      await act(async () => surface.setColorMode('light'))
      const afterLight = tokenUpdates.at(-1)!
      expect(afterLight).toEqual(buildHostFrameTokenOverrides('studio', 'light'))
      expect(stage.querySelector('[data-slot="research-workbench"]')?.classList.contains('dark')).toBe(false)
    } finally {
      await act(async () => surface.unmount())
      sidebar.remove()
      stage.remove()
    }
  })

  it('wires live figure tagging, AI glossary resolution, QA loading/MarkdownView, and QA distillation to bridge routes', async () => {
    const apiCalls: Array<{ method: string; route: string; body: unknown }> = []
    const openSpy = vi.spyOn(window, 'open').mockImplementation(() => null)
    let resolveQaReply: ((res: Response) => void) | undefined
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (url, init) => {
      const route = String(url).replace('/werden/api/', '')
      const method = init?.method ?? 'GET'
      const parsedBody = typeof init?.body === 'string' ? JSON.parse(init.body) : undefined
      if (route.startsWith('materials/') || route.startsWith('glossary/')) {
        apiCalls.push({ method, route, body: parsedBody })
      }
      if (route === 'models') return Response.json({ groups: [], routableProviders: [], default: null })
      if (route === 'sessions') return Response.json([])
      if (route === 'glossary/resolve') {
        return Response.json({
          term: {
            termKey: 'slam',
            canonicalTerm: 'SLAM',
            zhShortTitle: '同步定位与建图',
            zhExplanation: '边估计相机位姿边构建三维场景地图。',
            sourceType: 'paper_context',
            baiduUrl: '',
          },
        })
      }
      if (route === 'materials/mat-real-1/enrich') {
        return Response.json({
          materialId: 'mat-real-1',
          summaryTagZh: '重解析双线程架构',
          deepExplanation: {
            summaryZh: '重解析后的多模态中文深度解释：前后双线程协同优化位姿与高斯地图。',
            metricDirections: [{ metric: 'ATE RMSE', direction: 'lower_better', symbol: '↓', noteZh: '绝对轨迹误差越低越好' }],
          },
        })
      }
      if (route === 'materials/mat-real-1/qa') {
        return await new Promise<Response>(resolve => {
          resolveQaReply = resolve
        })
      }
      if (route === 'materials/mat-real-1/qa-distill') {
        return Response.json({
          material: {
            qaInsights: [{ id: 'ins-1', questionSummary: 'ATE 怎么看？', distilledZh: 'ATE RMSE 越低代表轨迹精度越高。' }],
          },
          deduplicated: false,
        })
      }
      return Response.json({})
    })

    try {
      const { sidebar, stage } = await mount({
        colorMode: 'light',
        collapsed: false,
        data: {
          topics: [{ id: 't1', title: '3DGS SLAM', summary: '实时重建', nodes: [] }],
          materials: [
            {
              id: 'mat-real-1',
              imageSrc: '/real-figure.png',
              title: '双线程跟踪建图架构',
              summaryTagZh: '双线程跟踪建图架构',
              kind: 'figure',
              caption: 'Fig. 1. Real-time SLAM pipeline.',
              captionZh: '图 1：实时 SLAM 系统管线。',
              paperType: 'method',
              figureTaxonomy: 'architecture',
              topicId: 't1',
              ocrBlocks: [{ id: 'o1', text: 'SLAM', bbox: [100, 100, 300, 160] }],
              deepExplanation: { summaryZh: '前端位姿跟踪，后端关键帧建图。' },
            },
          ],
          glossaryTerms: [],
          retrieval: { mode: 'keyword', degraded: true, reason: '本地检索' },
        },
      })

      const libNav = [...sidebar.querySelectorAll<HTMLButtonElement>('[data-slot="research-sidebar-item"]')].find(
        btn => btn.textContent?.includes('素材库'),
      )!
      await act(async () => libNav.click())

      const figures = [...stage.querySelectorAll<HTMLButtonElement>('[data-slot="research-view-pill"] button')].find(button => button.textContent?.trim() === '图表素材')!
      await act(async () => figures.click())
      const figCard = stage.querySelector<HTMLButtonElement>('[data-material-id="mat-real-1"]')!
      await act(async () => figCard.click())

      // 1. Live manual tag PATCH via stowed tag popover + live deepExplanation edit PATCH
      await act(async () => stage.querySelector<HTMLButtonElement>('[data-slot="figure-tag-popover-trigger"]')!.click())
      const tagInput = stage.querySelector<HTMLInputElement>('[data-slot="figure-tag-input"]')!
      await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(tagInput, '组会核心图')
        tagInput.dispatchEvent(new Event('input', { bubbles: true }))
      })
      await act(async () => stage.querySelector<HTMLButtonElement>('[data-slot="figure-tag-add"]')!.click())
      expect(apiCalls).toContainEqual({
        method: 'PATCH',
        route: 'materials/mat-real-1',
        body: { manualTags: ['组会核心图'] },
      })

      await act(async () => stage.querySelector<HTMLButtonElement>('[data-slot="figure-edit-explanation-btn"]')!.click())
      const sumTextarea = stage.querySelector<HTMLTextAreaElement>('[data-slot="figure-edit-summary-input"]')!
      const takeTextarea = stage.querySelector<HTMLTextAreaElement>('[data-slot="figure-edit-takeaways-input"]')!
      await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(sumTextarea, '前端直接跟踪位姿。\n\n核心机制：双滤波协同建图。')
        sumTextarea.dispatchEvent(new Event('input', { bubbles: true }))
        Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(takeTextarea, '运动滤波降冗余\n联合优化保精度')
        takeTextarea.dispatchEvent(new Event('input', { bubbles: true }))
      })
      await act(async () => stage.querySelector<HTMLButtonElement>('[data-slot="figure-edit-save-btn"]')!.click())
      expect(apiCalls).toContainEqual({
        method: 'PATCH',
        route: 'materials/mat-real-1',
        body: {
          analysisLocked: true,
          deepExplanation: {
            summaryZh: '前端直接跟踪位姿。\n\n核心机制：双滤波协同建图。',
            keyTakeaways: ['运动滤波降冗余', '联合优化保精度'],
          },
        },
      })

      // 2. Live on-image OCR drag-selection -> word-anchored popover -> POST glossary/resolve (zero Baidu popups)
      const ocrSpan = stage.querySelector<HTMLElement>('[data-slot="figure-ocr-block"]')!
      const sel = window.getSelection()!
      sel.removeAllRanges()
      const range = document.createRange()
      range.selectNodeContents(ocrSpan)
      sel.addRange(range)
      await act(async () => {
        stage.querySelector<HTMLElement>('[data-slot="figure-ocr-stage"]')!.dispatchEvent(
          new MouseEvent('mouseup', { bubbles: true }),
        )
      })
      expect(stage.querySelector('[data-slot="figure-selection-bar"]')).toBeNull()
      expect(stage.querySelector('[data-slot="figure-word-popover"]')?.textContent).toContain('SLAM')
      await act(async () => {
        stage.querySelector<HTMLButtonElement>('[data-slot="figure-selection-lookup"]')!.click()
      })
      expect(openSpy).not.toHaveBeenCalled()
      expect(apiCalls).toContainEqual({
        method: 'POST',
        route: 'glossary/resolve',
        body: { term: 'SLAM', materialId: 'mat-real-1' },
      })
      expect(stage.querySelector('[data-slot="figure-glossary-card"]')?.textContent).toContain('同步定位与建图')

      // 3. Live inline QA: displays loading indicator while awaiting LLM, renders MarkdownView on reply, then distills
      const qaInput = stage.querySelector<HTMLInputElement>('[data-slot="figure-qa-input"]')!
      await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(qaInput, 'ATE 怎么看？')
        qaInput.dispatchEvent(new Event('input', { bubbles: true }))
      })
      await act(async () => {
        stage.querySelector<HTMLButtonElement>('[data-slot="figure-qa-send"]')!.click()
      })
      expect(stage.querySelector('[data-slot="figure-qa-loading"]')?.textContent).toContain('AI 正在结合当前图表')
      expect(stage.querySelector<HTMLButtonElement>('[data-slot="figure-qa-send"]')?.disabled).toBe(true)
      await act(async () => {
        resolveQaReply?.(
          Response.json({
            answer: '**ATE RMSE（绝对轨迹误差）** 越低代表轨迹精度越高。',
            degraded: false,
            reason: '',
          }),
        )
      })
      expect(stage.querySelector('[data-slot="figure-qa-loading"]')).toBeNull()
      const assistantBubble = stage.querySelector('[data-slot="figure-qa-message"][data-role="assistant"]')
      expect(assistantBubble?.querySelector('strong')?.textContent).toBe('ATE RMSE（绝对轨迹误差）')
      expect(assistantBubble?.textContent).not.toContain('**')
      expect(apiCalls).toContainEqual({
        method: 'POST',
        route: 'materials/mat-real-1/qa',
        body: { question: 'ATE 怎么看？' },
      })
      expect(stage.querySelector('[data-slot="figure-qa-insights"]')).toBeNull()

      await act(async () => stage.querySelector<HTMLButtonElement>('[data-slot="figure-qa-distill"]')!.click())
      expect(apiCalls.some(c => c.method === 'POST' && c.route === 'materials/mat-real-1/qa-distill')).toBe(true)
      expect(stage.querySelector('[data-slot="figure-qa-insights"]')?.textContent).toContain('ATE RMSE 越低代表轨迹精度越高')

      // Follow-up QA must use the figure transcript, never the host session list.
      await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(qaInput, '越低越好吗？')
        qaInput.dispatchEvent(new Event('input', { bubbles: true }))
      })
      await act(async () => stage.querySelector<HTMLButtonElement>('[data-slot="figure-qa-send"]')!.click())
      expect(apiCalls).toContainEqual({
        method: 'POST',
        route: 'materials/mat-real-1/qa',
        body: {
          question: '越低越好吗？',
          history: [
            { role: 'user', content: 'ATE 怎么看？' },
            { role: 'assistant', content: '**ATE RMSE（绝对轨迹误差）** 越低代表轨迹精度越高。' },
          ],
        },
      })
      await act(async () => resolveQaReply?.(Response.json({ answer: '在同一数据集上是的。' })))

      // 4. Re-enrich button inside compact actions menu -> POST materials/mat-real-1/enrich
      await act(async () => stage.querySelector<HTMLButtonElement>('[data-slot="figure-actions-trigger"]')!.click())
      await act(async () => stage.querySelector<HTMLButtonElement>('[data-slot="figure-re-enrich"]')!.click())
      expect(apiCalls.some(c => c.method === 'POST' && c.route === 'materials/mat-real-1/enrich')).toBe(true)
      expect(stage.querySelector('[data-slot="figure-structured-translation"]')).toBeNull()
      expect(stage.querySelector('[data-slot="figure-lightbox"]')?.textContent).not.toContain('图内密集英文结构化翻译')
      expect(stage.querySelector('[data-slot="figure-lightbox"]')?.textContent).toContain('重解析双线程架构')
      expect(stage.querySelector('[data-slot="figure-deep-explanation"]')?.textContent).toContain('重解析后的多模态中文深度解释')
      expect(stage.querySelector('[data-slot="figure-metric-directions"]')?.textContent).toContain('ATE RMSE ↓')

      // 5. Favorite to current topic via TagAssignModal -> PATCH includes topicId
      await act(async () => stage.querySelector<HTMLButtonElement>('[data-slot="figure-fav-topic"]')!.click())
      await act(async () => stage.querySelector<HTMLButtonElement>('[data-slot="figure-tag-modal-confirm"]')!.click())
      expect(apiCalls.some(c => c.method === 'PATCH' && c.route === 'materials/mat-real-1' && (c.body as { topicId?: string })?.topicId === 't1')).toBe(true)

      // 6. Derive new figure from material ("参考构图开新图") -> the composer pill keeps the stable title after re-enrich
      const deriveBtn = stage.querySelector<HTMLButtonElement>('[data-slot="figure-derive-new"]')
      expect(deriveBtn).not.toBeNull()
      await act(async () => deriveBtn!.click())
      expect(stage.textContent).toContain('双线程跟踪建图架构')
      const textarea = stage.querySelector<HTMLTextAreaElement>('textarea')
      expect(textarea?.value).toContain('参考此图表素材的修辞论点与版面结构')
    } finally {
      openSpy.mockRestore()
      fetchSpy.mockRestore()
    }
  })

  it('projects objects/<uuid>/... into readable titles with shared topicIds and opens werden:figure/<uuid> into FigureObjectDetailPane', async () => {
    const figId = '99820000-0000-4000-8000-000000000099'
    const enriched = enrichWorkspaceObjectEntries(
      [
        { path: 'objects', name: 'objects', kind: 'folder' },
        { path: `objects/${figId}`, name: figId, kind: 'folder' },
        { path: `objects/${figId}/draft/fig1.py`, name: 'fig1.py', kind: 'file', size: 128 },
      ],
      [
        {
          id: figId,
          topicId: 't-aero',
          title: '乘波体激波热流对比图',
          kind: 'figure',
          state: 'done',
          x: 100,
          y: 120,
          sharedTopics: [{ id: 't-thermal', title: '热防护课题' }],
        },
      ],
    )
    expect(enriched[1]).toMatchObject({
      label: '[科研图表] 乘波体激波热流对比图',
      topicIds: ['t-aero', 't-thermal'],
    })
    expect(enriched[2]).toMatchObject({
      topicLabel: '[科研图表] 乘波体激波热流对比图 / draft/fig1.py',
      topicIds: ['t-aero', 't-thermal'],
    })
  })

  it('opens the real data-root diagnostics and only changes notification settings after acknowledged persistence', async () => {
    const writes: Array<{ route: string; method: string; body: Record<string, unknown> }> = []
    let acknowledge!: (response: Response) => void
    const data: ResearchSurfaceData = {
      userName: '陈予安',
      topics: [{ id: 'topic-aero', title: '乘波体前缘', summary: '', nodes: [] }],
      graphNodes: [],
      edges: [],
      agents: [{ id: 'werden-supervisor', name: '小准 · 课题总控', role: 'Auto', kind: 'auto', description: '统筹派活。' }],
      inspirations: [],
    }
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const route = String(input).split('/werden/api/')[1] ?? ''
      if (init?.method === 'PUT') {
        writes.push({ route, method: init.method, body: init.body ? JSON.parse(String(init.body)) : {} })
        if (route === 'preferences' && writes.length > 1) {
          return new Promise<Response>(resolve => { acknowledge = resolve })
        }
        return Response.json({ ok: true })
      }
      if (route === 'preferences') {
        return Response.json({
          skin: 'studio', colorMode: 'system', density: 'default',
          autoAuditEvidence: true, defaultPageCitations: true, notifyLongTasks: true,
          notifyApprovals: true, notifySound: false, reducedMotion: true,
          readingScale: 'large', canvasCreatePolicy: 'propose', citationStyle: 'ieee',
        })
      }
      if (route === 'diagnostics') {
        return Response.json({
          storageRoot: '/home/researcher/WerdenScience',
          schemaVersion: 6,
          layoutVersion: 1,
          components: ['workspace', 'bridge', 'literature'],
          index: { figures: 12, texts: 340 },
          degraded: true,
          reason: 'MinerU 版面解析',
          generatedAt: 1,
          checks: [
            { id: 'workspace', label: '科研数据仓读写', status: 'ready', summary: 'Schema v6 · 布局 v1', detail: '读写可用。' },
            { id: 'model', label: '对话模型目录', status: 'ready', summary: '可用模型 1 个', detail: '宿主管理密钥。' },
            { id: 'mineru', label: 'MinerU 版面解析', status: 'missing', summary: '自动优选无可用通道', detail: '回退 PDF.js 纯文本。', action: { id: 'open-engines', label: '去配置' } },
          ],
        })
      }
      if (route === 'profile') return Response.json({ name: '陈予安', role: '硕士研究生', headline: '', interests: [], institution: '北航', updatedAt: 1 })
      if (route === 'dossier/metrics') return Response.json({ paperCount: 0, parsedPaperCount: 0, verifiedAnchorCount: 0, topicCount: 1, totalRuns: 0, totalTokens: null, agentBreakdown: [], dailyActivity: [] })
      return Response.json(route === 'sessions' ? [] : {})
    }))
    try {
      const { sidebar, stage } = await mount({ colorMode: 'dark', data })
      const workbench = stage.querySelector('[data-slot="research-workbench"]')
      expect(workbench?.getAttribute('data-reading-scale')).toBe('large')
      expect(workbench?.hasAttribute('data-reduced-motion')).toBe(true)
      // `system` keeps following the host palette instead of pinning light/dark.
      expect(workbench?.classList.contains('dark')).toBe(true)

      const trigger = sidebar.querySelector('[data-slot="research-sidebar-user-trigger"]')
      await act(async () => {
        trigger?.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, button: 0 }))
        trigger?.dispatchEvent(new MouseEvent('click', { bubbles: true }))
      })
      const environment = document.querySelector('[data-slot="research-user-menu-environment"]')
      expect(environment).not.toBeNull()
      await act(async () => environment?.dispatchEvent(new MouseEvent('click', { bubbles: true })))

      const storageTab = stage.querySelector('[data-slot="research-settings-tab"][data-tab="storage"]')
      expect(storageTab?.getAttribute('aria-current')).toBe('page')
      expect(stage.textContent).toContain('/home/researcher/WerdenScience')
      expect(stage.textContent).toContain('已就绪 2 / 3 项')
      expect(stage.textContent).toContain('literature')

      const workflowTab = stage.querySelector<HTMLElement>('[data-slot="research-settings-tab"][data-tab="workflow"]')
      await act(async () => workflowTab?.dispatchEvent(new MouseEvent('click', { bubbles: true })))
      const longTask = stage.querySelector<HTMLElement>('[role="switch"][aria-label="长任务完成提醒"]')
      expect(longTask?.getAttribute('aria-checked')).toBe('true')
      await act(async () => longTask?.dispatchEvent(new MouseEvent('click', { bubbles: true })))
      const patch = writes.find(write => write.route === 'preferences' && write.method === 'PUT')
      expect(patch?.body).toMatchObject({ notifyLongTasks: false })
      expect(patch?.body).not.toHaveProperty('autoBindCanvasNode')
      expect(longTask?.getAttribute('aria-checked')).toBe('true')
      expect(stage.textContent).toContain('偏好未能保存')
      expect(stage.textContent).not.toContain('偏好已保存')
      await act(async () => longTask?.click())
      expect(longTask?.getAttribute('aria-checked')).toBe('true')
      expect(stage.textContent).not.toContain('偏好已保存')
      await act(async () => acknowledge(Response.json({ notifyLongTasks: false })))
      expect(longTask?.getAttribute('aria-checked')).toBe('false')
      expect(stage.textContent).toContain('偏好已保存')
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('keeps the applied appearance when the host rejects a skin change, then applies and reloads the acknowledged value', async () => {
    let stored = 'studio'
    let acknowledge!: (response: Response) => void
    let attempts = 0
    const fetcher = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      if (!String(input).endsWith('/preferences')) return Response.json({}, { status: 404 })
      if (init?.method !== 'PUT') return Response.json({ skin: stored, colorMode: 'system', density: 'default' })
      expect(JSON.parse(String(init.body))).toEqual({ skin: 'caffeine' })
      attempts++
      if (attempts === 1) return Response.json({ ok: true })
      return new Promise<Response>(resolve => { acknowledge = resolve })
    })
    const openAppearance = async ({ sidebar, stage }: { sidebar: HTMLElement; stage: HTMLElement }) => {
      const trigger = sidebar.querySelector('[data-slot="research-sidebar-user-trigger"]')!
      await act(async () => {
        trigger.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, button: 0 }))
        trigger.dispatchEvent(new MouseEvent('click', { bubbles: true }))
      })
      await act(async () => document.querySelector<HTMLElement>('[data-slot="research-user-menu-settings"]')!.click())
      await act(async () => stage.querySelector<HTMLElement>('[data-slot="research-settings-tab"][data-tab="appearance"]')!.click())
      return Array.from(stage.querySelectorAll<HTMLButtonElement>('[data-slot="research-settings-appearance"] button[aria-pressed]'))
        .find(button => button.textContent?.includes('Caffeine'))!
    }
    try {
      const data = { topics: [{ id: 'appearance-scope', title: '外观验收', summary: '', nodes: [] }], graphNodes: [], edges: [], inspirations: [] }
      const first = await mount({ colorMode: 'light', data })
      const caffeine = await openAppearance(first)
      await act(async () => caffeine.click())
      expect(caffeine.getAttribute('aria-pressed')).toBe('false')
      expect(first.stage.textContent).not.toContain('偏好已保存')
      await act(async () => caffeine.click())
      expect(caffeine.getAttribute('aria-pressed')).toBe('false')
      stored = 'caffeine'
      await act(async () => acknowledge(Response.json({ skin: stored })))
      expect(caffeine.getAttribute('aria-pressed')).toBe('true')
      expect(first.stage.textContent).toContain('偏好已保存')
      await act(async () => first.surface.unmount())
      expect((await openAppearance(await mount({ colorMode: 'light', data }))).getAttribute('aria-pressed')).toBe('true')
      expect(attempts).toBe(2)
    } finally { fetcher.mockRestore() }
  })

  const openProfile = async ({ sidebar, stage }: { sidebar: HTMLElement; stage: HTMLElement }, direct = false) => {
    const trigger = sidebar.querySelector('[data-slot="research-sidebar-user-trigger"]')!
    await act(async () => {
      trigger.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, button: 0 }))
      trigger.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    })
    if (direct) {
      await act(async () => document.querySelector<HTMLElement>('[data-slot="research-user-menu-profile"]')!.click())
      return
    }
    await act(async () => document.querySelector<HTMLElement>('[data-slot="research-user-menu-settings"]')!.click())
    const tab = stage.querySelector<HTMLElement>('[data-slot="research-settings-tab"][data-tab="profile"]')!
    await act(async () => tab.click())
  }

  it('loads only on opening the profile, renders measured rows, filters the chart and resumes the recorded session', async () => {
    const binding = { sessionId: 'child', topicId: 'study', presetId: 'werden-ideation', title: '问题凝练' }
    const opened: unknown[] = []
    const asOf = Date.UTC(2026, 10, 23, 12)
    const row = { id: 'turn:child:1', agentId: binding.presetId, agentName: '构思分身', summary: '核实方法', model: 'p/m',
      parentAgentId: 'werden-supervisor', parentAgentName: '小准', topicId: 'study', topicTitle: '力学', sessionId: 'child',
      objectTitle: '实验综述', startedAt: asOf - 1000, durationMs: 800, status: 'completed', tokensIn: 37, tokensOut: 5,
      costCny: null, ttftMs: null, tokensPerSecond: null, verifiedAnchors: 2, deliverables: 1, degradedReason: null }
    const rows = [row, { ...row, id: 'turn:child:0', startedAt: asOf - 12 * 86400000, summary: '早期推导', tokensOut: null, parentAgentId: null, status: 'unknown' }]
    const ledger = { rows, asOf, truncated: false, reason: null, degraded: false }
    let reads = 0
    const fetcher = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const route = String(input).replace('/werden/api/', '')
      if (route === 'dossier/metrics') {
        reads++
        return Response.json({ paperCount: 9, parsedPaperCount: 7, topicCount: 8, totalRuns: 2, totalTokens: 79, verifiedAnchorCount: 4, deliverableCount: 2, ledger })
      }
      if (route === 'sessions' && init?.method === 'POST') { opened.push(JSON.parse(String(init.body))); return Response.json(binding) }
      if (route === 'sessions/child') return Response.json({ binding, messages: [], running: false })
      return Response.json({}, { status: 404 })
    })
    try {
      const state = await mount({ colorMode: 'light', data: { topics: [{ id: 'other', title: '其他课题', summary: '', nodes: [] }] } })
      const { stage } = state
      expect(reads).toBe(0)
      await openProfile(state)
      expect(reads).toBe(1)
      const slot = (id: string) => stage.querySelector<HTMLElement>(`[data-slot="research-ledger-${id}"]`)!
      const metric = (id: string) => stage.querySelector<HTMLButtonElement>(`[data-metric="${id}"]`)!
      const choose = async (label: string, value: string) => {
        const button = [...stage.querySelectorAll<HTMLButtonElement>(`[aria-label="${label}"] button`)].find(el => el.textContent === value)!
        await act(async () => button.click())
      }
      expect(stage.querySelectorAll('[data-slot="research-ledger-metric"]')).toHaveLength(6)
      expect(metric('tokens').textContent).toContain('79')
      expect(metric('tokens').textContent).toContain('部分')
      expect(metric('cost').disabled).toBe(true)
      expect(metric('cost').textContent).toContain('未统计')
      expect(metric('deliverables').title).toContain('交付物：2')
      for (const part of ['rank', 'table', 'flow', 'heatmap', 'receipts']) expect(slot(part)).not.toBeNull()
      expect(slot('receipts').textContent).toContain('早期推导')
      await choose('统计时间范围', '近 7 天')
      expect(slot('receipts').textContent).not.toContain('早期推导')
      expect(metric('tokens').title).toContain('42')
      await choose('图表类型', '折线')
      await choose('拆分维度', '模型')
      expect(slot('chart').dataset.chart).toBe('line')
      expect(slot('rank').textContent).toContain('p/m')
      await act(async () => slot('refresh').click())
      expect(reads).toBe(2)
      await act(async () => slot('open-session').click())
      expect(opened).toMatchObject([{ sessionId: 'child' }])
      expect(stage.querySelector('[data-slot="research-settings-profile"]')).toBeNull()
    } finally { fetcher.mockRestore() }
  })

  it('never treats an old or malformed snapshot as empty, retries and cancels an unfinished refresh on unmount', async () => {
    let reads = 0
    let pending: AbortSignal | null | undefined
    const fetcher = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      if (!String(input).endsWith('/dossier/metrics')) return Response.json({}, { status: 404 })
      reads++
      if (reads === 1) return Response.json({ totalRuns: 0 })
      if (reads === 4) {
        pending = init?.signal
        return new Promise<Response>((_, reject) => pending?.addEventListener('abort', () => reject(pending?.reason)))
      }
      return Response.json({ paperCount: 0, parsedPaperCount: 0, verifiedAnchorCount: 0, deliverableCount: 0, totalTokens: null, totalRuns: 0,
        ledger: { asOf: reads === 2 ? 0 : Date.now(), degraded: false, truncated: false, rows: [], reason: null } })
    })
    try {
      const state = await mount({ colorMode: 'light', data: { topics: [] } })
      await openProfile(state, true)
      expect(reads).toBe(1)
      const refresh = state.stage.querySelector<HTMLButtonElement>('[data-slot="research-ledger-refresh"]')!
      for (let i = 0; i < 2; i++) {
        expect(state.stage.textContent).toContain('当前无法读取运行账本')
        expect(state.stage.textContent).not.toContain('尚无智能体运行记录')
        await act(async () => refresh.click())
      }
      expect(state.stage.textContent).toContain('尚无智能体运行记录')
      await act(async () => refresh.click())
      expect(refresh.disabled).toBe(true)
      expect(state.stage.textContent).toContain('正在读取运行账本')
      await act(async () => state.surface.unmount())
      expect(pending?.aborted).toBe(true)
    } finally { fetcher.mockRestore() }
  })

  it('keeps an in-flight DigUp embedding alive across tab changes and displays confirmed readback on return', async () => {
    let saved = ''
    let pendingSignal: AbortSignal | null | undefined
    const probe = Promise.withResolvers<Response>()
    const fetcher = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      if (String(input).endsWith('/preferences')) return Response.json({ digupCommand: saved, skin: 'studio', density: 'default' })
      if (String(input).endsWith('/models/digup/probe')) { pendingSignal = init?.signal; return probe.promise }
      return Response.json({}, { status: 404 })
    })
    try {
      const state = await mount({ colorMode: 'light', data: { topics: [], graphNodes: [], edges: [] } })
      await openProfile(state)
      const tab = (key: string) => state.stage.querySelector<HTMLButtonElement>(`[data-slot="research-settings-tab"][data-tab="${key}"]`)!
      await act(async () => tab('contribution:runtime-env').click())
      const field = () => state.stage.querySelector<HTMLInputElement>('[aria-label="DigUp 本地检索命令"]')!
      await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field(), '/candidate')
        field().dispatchEvent(new Event('input', { bubbles: true }))
      })
      const button = [...state.stage.querySelectorAll('button')].find(row => row.textContent?.includes('实测 DigUp 并保存'))!
      await act(async () => button.click())
      await act(async () => tab('profile').click())
      expect(field()).toBeNull()
      expect(pendingSignal?.aborted).toBe(false)
      await act(async () => tab('contribution:runtime-env').click())
      expect(field().disabled).toBe(true)
      expect(field().value).toBe('/candidate')
      await act(async () => tab('appearance').click())
      saved = '/candidate'
      await act(async () => probe.resolve(Response.json({ verified: true, degraded: false, tier: 'R2', command: saved, embeddingDimensions: 768, reason: null })))
      await act(async () => tab('contribution:runtime-env').click())
      expect(state.stage.querySelector('[data-slot="digup-result"]')?.textContent).toContain('768 维文本向量（R2），并读回了保存的路径')
      expect(field().disabled).toBe(false)
      expect(fetcher.mock.calls.filter(([input]) => String(input).endsWith('/models/digup/probe'))).toHaveLength(1)
    } finally { fetcher.mockRestore() }
  })

  it('guides an empty ledger to topic creation rather than requesting an unbound session', async () => {
    const fetcher = vi.spyOn(globalThis, 'fetch').mockImplementation(async input => {
      if (String(input).endsWith('/dossier/metrics')) return Response.json({ paperCount: 0, parsedPaperCount: 0, verifiedAnchorCount: 0, deliverableCount: 0, totalTokens: null, totalRuns: 0,
        ledger: { asOf: Date.now(), degraded: false, truncated: false, rows: [], reason: null } })
      return Response.json({}, { status: 404 })
    })
    try {
      const state = await mount({ colorMode: 'light', data: { topics: [], edges: [], graphNodes: [] }, refreshCanvas: async () => undefined })
      await openProfile(state, true)
      const start = [...state.stage.querySelectorAll<HTMLButtonElement>('[data-slot="research-ledger"] button')].find(button => button.textContent === '开始科研对话')!
      await act(async () => start.click())
      expect(state.stage.textContent).toContain('创建第一个课题')
      expect(fetcher.mock.calls.some(([url, init]) => String(url).endsWith('/sessions') && init?.method === 'POST')).toBe(false)
    } finally { fetcher.mockRestore() }
  })

  it('persists a keyword-only profile and keeps the draft when the host does not acknowledge it', async () => {
    const fixture = { name: '', role: '', headline: '', interests: [] as string[], institution: '', updatedAt: 0 }
    let stored = fixture
    let attempts = 0
    let acknowledge!: (response: Response) => void
    const fetcher = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      if (!String(input).endsWith('/profile')) return Response.json({}, { status: 404 })
      if (init?.method !== 'PUT') return Response.json(stored)
      attempts++
      const body = JSON.parse(String(init.body))
      expect(body).toMatchObject({ name: '', role: '', interests: ['验收关键词'] })
      if (attempts === 1) return Response.json({ error: '存储暂不可用' }, { status: 503 })
      if (attempts === 2) return Response.json({ ok: true })
      expect(body).not.toHaveProperty('revision')
      expect(body).not.toHaveProperty('updatedAt')
      stored = { ...body, updatedAt: 1, revision: 7 }
      return new Promise<Response>(resolve => { acknowledge = resolve })
    })
    try {
      const data = { topics: [{ id: 'profile-scope', title: '画像验收', summary: '', nodes: [] }], graphNodes: [], edges: [], inspirations: [] }
      const first = await mount({ colorMode: 'light', data })
      await openProfile(first)
      await act(async () => first.stage.querySelector<HTMLElement>('[data-slot="research-profile-edit"]')!.click())
      const editor = first.stage.querySelector('[data-slot="research-profile-editor"]')!
      const keyword = editor.querySelector<HTMLInputElement>('input[placeholder="新增关键词…"]')!
      await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(keyword, '验收关键词')
        keyword.dispatchEvent(new Event('input', { bubbles: true }))
      })
      await act(async () => editor.querySelector<HTMLElement>('button[aria-label="添加关键词"]')!.click())
      const save = editor.querySelector<HTMLButtonElement>('[data-slot="research-profile-save"]')!
      expect(save.disabled).toBe(false)
      for (let i = 0; i < 2; i++) {
        await act(async () => save.click())
        expect(first.stage.querySelector('[data-slot="research-profile-editor"]')).toBe(editor)
        expect(editor.textContent).toContain('验收关键词')
        expect(first.stage.textContent).not.toContain('研究者画像已保存')
      }
      await act(async () => save.click())
      expect(save.disabled).toBe(true)
      expect(first.stage.textContent).not.toContain('研究者画像已保存')
      await act(async () => acknowledge(Response.json(stored)))
      expect(first.stage.querySelector('[data-slot="research-profile-editor"]')).toBeNull()
      expect(first.stage.textContent).toContain('研究者画像已保存')
      expect(first.stage.textContent).toContain('画像修订 v7')
      await act(async () => first.surface.unmount())
      const fresh = await mount({ colorMode: 'light', data })
      await openProfile(fresh)
      expect(fresh.stage.querySelector('[data-slot="research-settings-profile"]')?.textContent).toContain('验收关键词')
      expect(fresh.stage.textContent).toContain('画像修订 v7')
      expect(attempts).toBe(3)
    } finally { fetcher.mockRestore() }
  })

  it('runs a slash command through the host registry instead of sending it as a prompt', async () => {
    const binding = { sessionId: 's1', topicId: 'scope', presetId: 'werden-supervisor', title: '主管' }
    const commands: unknown[] = []
    const prompts: unknown[] = []
    let stream!: EventTarget
    class Stream extends EventTarget { constructor() { super(); stream = this } close() {} }
    vi.stubGlobal('EventSource', Stream)
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (url, init) => {
      const route = String(url).replace('/werden/api/', '')
      const method = init?.method ?? 'GET'
      if (route === 'models') return Response.json({ groups: [], routableProviders: [], default: null })
      if (route === 'sessions') return Response.json(method === 'POST' ? binding : [binding])
      if (route === 'sessions/s1') return Response.json({ binding, running: false, messages: [], permission: 'workspace-write' })
      if (route === 'sessions/s1/command') {
        commands.push(JSON.parse(String(init?.body)))
        return Response.json({ matched: true, name: 'compact', kind: 'success', text: '上下文已压缩' })
      }
      if (route.endsWith('/prompt')) prompts.push(JSON.parse(String(init?.body)))
      return Response.json({})
    })
    try {
      const { stage } = await mount({ colorMode: 'light', data: { topics: [{ id: 'scope', title: 'Scope', summary: '', nodes: [] }] } })
      const textarea = stage.querySelector('textarea')!
      await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(textarea, '/compact')
        textarea.dispatchEvent(new Event('input', { bubbles: true }))
      })
      await act(async () => stage.querySelector<HTMLButtonElement>('button[aria-label="发送消息"]')!.click())
      await act(async () => { await Promise.resolve(); await Promise.resolve() })
      expect(commands).toEqual([{ line: '/compact' }])
      expect(prompts).toEqual([])
      expect(stage.querySelector('[data-slot="composer-command-notice"]')?.textContent).toBe('上下文已压缩')
      expect(stage.querySelector('textarea')!.value).toBe('')
    } finally { fetchSpy.mockRestore(); vi.stubGlobal('EventSource', undefined) }
  })

  it.each(['open', 'prompt'] as const)('keeps a late A %s out of the newly selected B conversation', async deferred => {
    const makeBinding = (topicId: string) => ({ sessionId: `session-${topicId}`, topicId, presetId: 'werden-supervisor', title: topicId })
    const a = makeBinding('a')
    const b = makeBinding('b')
    const aSnapshot = { binding: a, running: false, messages: [{ id: 'a1', role: 'user', parts: [{ type: 'text', text: 'A original thread' }] }] }
    const opens: unknown[] = []
    const prompts: Array<{ route: string; text: string }> = []
    let resolveLate!: (response: Response) => void
    let deferredSignal: AbortSignal | null | undefined
    const lateResponse = new Promise<Response>(resolve => { resolveLate = resolve })
    class Stream extends EventTarget {
      static activeA: Stream
      close = vi.fn()
      constructor(url: string) {
        super()
        if (url.includes('/session-a/')) Stream.activeA = this
      }
    }
    vi.stubGlobal('EventSource', Stream)
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (url, init) => {
      const route = String(url).replace('/werden/api/', '')
      if (route === 'models') return Response.json({ groups: [], routableProviders: [], default: null })
      if (route === 'sessions' && init?.method === 'POST') {
        const body = JSON.parse(String(init.body)) as { topicId: string }
        opens.push(body)
        if (deferred === 'open' && body.topicId === 'a' && opens.length === 2) {
          deferredSignal = init.signal
          return lateResponse
        }
        return Response.json(body.topicId === 'b' ? b : a)
      }
      if (route === 'sessions') return Response.json([])
      if (route === 'sessions/session-a') return Response.json(aSnapshot)
      if (route === 'sessions/session-b') return Response.json({ binding: b, running: false, messages: [] })
      if (route.endsWith('/prompt')) {
        const { text } = JSON.parse(String(init?.body)) as { text: string }
        prompts.push({ route, text })
        if (deferred === 'prompt' && text === 'A pending prompt') {
          deferredSignal = init?.signal
          return lateResponse
        }
      }
      return Response.json({})
    })
    try {
      const { stage } = await mount({ colorMode: 'light', data: { topics: [
        { id: 'a', title: 'Topic Alpha', summary: '', nodes: [] },
        { id: 'b', title: 'Topic Beta', summary: '', nodes: [] },
      ] } })
      const type = async (text: string) => act(async () => {
        const textarea = stage.querySelector('textarea')!
        Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(textarea, text)
        textarea.dispatchEvent(new Event('input', { bubbles: true }))
      })
      const send = async () => act(async () => stage.querySelector<HTMLButtonElement>('button[aria-label="发送消息"]')!.click())

      await type('Start A')
      await send()
      expect(stage.textContent).toContain('A original thread')
      if (deferred === 'open') {
        const historyTrigger = stage.querySelector('[data-slot="research-session-history"]')
        await startFreshSession(stage)
        // Radix restores focus asynchronously after closing the history popover.
        // Finish that transition before opening another focus-managed popover.
        await act(async () => {
          await vi.waitFor(() => expect(document.activeElement).toBe(historyTrigger))
        })
      } else {
        await type('A pending prompt')
        await send()
      }
      expect(deferredSignal?.aborted).toBe(false)

      const trigger = document.querySelector<HTMLButtonElement>('[data-slot="sidebar-topic-trigger"]')!
      expect(trigger.getAttribute('aria-label')).toContain('Topic Alpha')
      await act(async () => {
        trigger.focus()
        trigger.click()
      })
      expect(trigger.getAttribute('aria-expanded')).toBe('true')
      const popover = document.getElementById(trigger.getAttribute('aria-controls')!)
      const option = [...(popover?.querySelectorAll<HTMLButtonElement>('button') ?? [])]
        .find(button => button.textContent?.includes('Topic Beta'))
      expect(option).toBeDefined()
      await act(async () => option!.click())
      expect(deferredSignal?.aborted).toBe(true)
      expect(Stream.activeA.close).toHaveBeenCalled()
      expect(stage.textContent).not.toContain('A original thread')
      await type('First prompt for B')
      await act(async () => {
        Stream.activeA.dispatchEvent(new MessageEvent('snapshot', { data: JSON.stringify(aSnapshot) }))
        resolveLate(deferred === 'open' ? Response.json(a) : Response.json({ message: 'Late A error' }, { status: 500 }))
      })
      expect(stage.textContent).not.toContain('A original thread')
      expect(stage.textContent).not.toContain('Late A error')
      expect(stage.querySelector('textarea')!.value).toBe('First prompt for B')
      await send()
      expect(opens.at(-1)).toEqual({ presetId: 'werden-supervisor', topicId: 'b' })
      expect(prompts).toEqual([
        { route: 'sessions/session-a/prompt', text: 'Start A' },
        ...(deferred === 'prompt' ? [{ route: 'sessions/session-a/prompt', text: 'A pending prompt' }] : []),
        { route: 'sessions/session-b/prompt', text: 'First prompt for B' },
      ])
    } finally { fetchSpy.mockRestore(); vi.stubGlobal('EventSource', undefined) }
  })

  it('ignores a second Enter while the first send is still opening the session', async () => {
    const binding = { sessionId: 's1', topicId: 'scope', presetId: 'werden-supervisor', title: '主管' }
    const prompts: unknown[] = []
    let stream!: EventTarget
    class Stream extends EventTarget { constructor() { super(); stream = this } close() {} }
    vi.stubGlobal('EventSource', Stream)
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (url, init) => {
      const route = String(url).replace('/werden/api/', '')
      const method = init?.method ?? 'GET'
      if (route === 'models') return Response.json({ groups: [], routableProviders: [], default: null })
      if (route === 'sessions' && method === 'POST') {
        await new Promise<void>(resolve => { setTimeout(resolve, 20) })
        return Response.json(binding)
      }
      if (route === 'sessions') return Response.json([binding])
      if (route === 'sessions/s1') return Response.json({ binding, running: false, messages: [] })
      if (route.endsWith('/prompt')) prompts.push(JSON.parse(String(init?.body)))
      return Response.json({})
    })
    try {
      const { stage } = await mount({ colorMode: 'light', data: { topics: [{ id: 'scope', title: 'Scope', summary: '', nodes: [] }] } })
      const textarea = stage.querySelector('textarea')!
      await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(textarea, '先读一下问题图')
        textarea.dispatchEvent(new Event('input', { bubbles: true }))
      })
      await act(async () => {
        textarea.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }))
        textarea.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }))
      })
      expect(stage.textContent).not.toContain('输入舱操作进行中')
      await act(async () => { await new Promise<void>(resolve => { setTimeout(resolve, 60) }) })
      expect(prompts).toEqual([{ text: '先读一下问题图' }])
      expect(stage.textContent).not.toContain('输入舱操作进行中')
    } finally { fetchSpy.mockRestore(); vi.stubGlobal('EventSource', undefined) }
  })

  it('ignores overlapping composer actions instead of surfacing an operation error', async () => {
    const binding = { sessionId: 's1', topicId: 'scope', presetId: 'werden-supervisor', title: '主管' }
    let releaseCommand!: () => void
    const commandGate = new Promise<void>(resolve => { releaseCommand = resolve })
    const commands: unknown[] = []
    let stream!: EventTarget
    class Stream extends EventTarget { constructor() { super(); stream = this } close() {} }
    vi.stubGlobal('EventSource', Stream)
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (url, init) => {
      const route = String(url).replace('/werden/api/', '')
      const method = init?.method ?? 'GET'
      if (route === 'models') return Response.json({ groups: [], routableProviders: [], default: null })
      if (route === 'sessions') return Response.json(method === 'POST' ? binding : [binding])
      if (route === 'sessions/s1') return Response.json({ binding, running: false, messages: [] })
      if (route === 'sessions/s1/command') {
        commands.push(JSON.parse(String(init?.body)))
        await commandGate
        return Response.json({ matched: true, name: 'compact', kind: 'success', text: '上下文已压缩' })
      }
      return Response.json({})
    })
    try {
      const { stage } = await mount({ colorMode: 'light', data: { topics: [{ id: 'scope', title: 'Scope', summary: '', nodes: [] }] } })
      const textarea = stage.querySelector('textarea')!
      await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(textarea, '/compact')
        textarea.dispatchEvent(new Event('input', { bubbles: true }))
      })
      await act(async () => stage.querySelector<HTMLButtonElement>('button[aria-label="发送消息"]')!.click())
      await act(async () => { await Promise.resolve(); await Promise.resolve() })
      expect(commands).toEqual([{ line: '/compact' }])

      const permissionTrigger = stage.querySelector<HTMLButtonElement>('button[aria-label^="访问模式"]')!
      await act(async () => {
        permissionTrigger.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, button: 0 }))
        permissionTrigger.dispatchEvent(new MouseEvent('click', { bubbles: true }))
      })
      const readOnly = [...stage.querySelectorAll<HTMLButtonElement>('[role="listbox"][aria-label="权限预设"] button[role="option"]')]
        .find(option => option.textContent?.includes('仅可查看'))
      expect(readOnly).toBeDefined()
      await act(async () => readOnly!.dispatchEvent(new MouseEvent('click', { bubbles: true })))
      await act(async () => { await Promise.resolve(); await Promise.resolve() })
      expect(stage.textContent).not.toContain('输入舱操作进行中')

      await act(async () => releaseCommand())
      await act(async () => { await new Promise<void>(resolve => setTimeout(resolve, 0)) })
      expect(stage.querySelector('[data-slot="composer-command-notice"]')?.textContent).toBe('上下文已压缩')
    } finally {
      releaseCommand()
      fetchSpy.mockRestore()
      vi.stubGlobal('EventSource', undefined)
    }
  })

  it('falls back to a prompt for an unresolved slash line and switches permissions through /permission', async () => {
    const binding = { sessionId: 's1', topicId: 'scope', presetId: 'werden-supervisor', title: '主管' }
    const commands: unknown[] = []
    const prompts: unknown[] = []
    let stream!: EventTarget
    class Stream extends EventTarget { constructor() { super(); stream = this } close() {} }
    vi.stubGlobal('EventSource', Stream)
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (url, init) => {
      const route = String(url).replace('/werden/api/', '')
      const method = init?.method ?? 'GET'
      if (route === 'models') return Response.json({ groups: [], routableProviders: [], default: null })
      if (route === 'sessions') return Response.json(method === 'POST' ? binding : [binding])
      if (route === 'sessions/s1') return Response.json({ binding, running: false, messages: [], permission: 'workspace-write' })
      if (route === 'sessions/s1/command') {
        const body = JSON.parse(String(init?.body)) as { line: string }
        commands.push(body)
        return Response.json(body.line.startsWith('/permission')
          ? { matched: true, name: 'permission', kind: 'success', text: 'preset read-only' }
          : body.line.startsWith('/goal')
            ? { matched: false, unavailable: true }
            : { matched: false })
      }
      if (route.endsWith('/prompt')) prompts.push(JSON.parse(String(init?.body)))
      return Response.json({})
    })
    try {
      const { stage } = await mount({ colorMode: 'light', data: { topics: [{ id: 'scope', title: 'Scope', summary: '', nodes: [] }] } })
      const textarea = stage.querySelector('textarea')!
      await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(textarea, '/etc/hosts 是什么')
        textarea.dispatchEvent(new Event('input', { bubbles: true }))
      })
      await act(async () => stage.querySelector<HTMLButtonElement>('button[aria-label="发送消息"]')!.click())
      await act(async () => { await Promise.resolve(); await Promise.resolve() })
      expect(commands).toEqual([{ line: '/etc/hosts 是什么' }])
      expect(prompts).toEqual([{ text: '/etc/hosts 是什么' }])

      const permissionTrigger = stage.querySelector<HTMLButtonElement>('button[aria-label^="访问模式"]')!
      expect(permissionTrigger.getAttribute('aria-label')).toContain('工作区内修改')
      await act(async () => {
        permissionTrigger.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, button: 0 }))
        permissionTrigger.dispatchEvent(new MouseEvent('click', { bubbles: true }))
      })
      const readOnly = [...stage.querySelectorAll<HTMLButtonElement>('[role="listbox"][aria-label="权限预设"] button[role="option"]')]
        .find(option => option.textContent?.includes('仅可查看'))
      expect(readOnly).toBeDefined()
      await act(async () => readOnly!.dispatchEvent(new MouseEvent('click', { bubbles: true })))
      await act(async () => { await Promise.resolve(); await Promise.resolve() })
      expect(commands).toContainEqual({ line: '/permission read-only' })
      expect(permissionTrigger.getAttribute('aria-label')).toContain('仅可查看')

      // A first-party row the preset does not compose stays in the draft and says why.
      await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(textarea, '/goal 收尾')
        textarea.dispatchEvent(new Event('input', { bubbles: true }))
      })
      await act(async () => stage.querySelector<HTMLButtonElement>('button[aria-label="发送消息"]')!.click())
      await act(async () => { await Promise.resolve(); await Promise.resolve() })
      expect(prompts).toEqual([{ text: '/etc/hosts 是什么' }])
      expect(stage.querySelector('[data-slot="composer-command-notice"]')?.textContent).toContain('当前预设没有 /goal 指令')
      expect(stage.querySelector('textarea')!.value).toBe('/goal 收尾')
    } finally { fetchSpy.mockRestore(); vi.stubGlobal('EventSource', undefined) }
  })
})

it('labels an unaudited survey preview in the title and body without a published version', () => {
  const tab = resourceToDetailTab({address: 'werden:survey/s', status: 'draft', version: 0, text: '# 初步调研'})
  expect(tab.title).toBe('草稿 · 初步调研')
  expect(tab.markdown).toContain('未核验')
  expect(tab.version).toBeUndefined()
})

it('places the official new mark before the single-line product name in the sidebar header', async () => {
  const { sidebar } = await mount({ colorMode: 'light', data: { topics: [] } })
  const brand = sidebar.querySelector<HTMLElement>('[data-slot="research-topbar-brand"]')
  expect(brand?.textContent?.trim()).toBe('Werden Science')
  const logo = brand?.querySelector<SVGElement>('[data-slot="werden-logo"]')
  expect(logo).not.toBeNull()
  expect(logo!.getAttribute('viewBox')).toBe('0 0 360 360')
  const paths = [...brand!.querySelectorAll('svg path')]
  expect(paths.length).toBeGreaterThanOrEqual(2)
  // New official mark: open orbit (wr) + rising quill/1 (wo); the retired VI Flow mark paths must be gone.
  const ds = paths.map(path => path.getAttribute('d') ?? '').join(' ')
  expect(ds).toContain('M184.85 109.47')
  expect(ds).toContain('M355.6 31.3')
  expect(ds).not.toContain('M274 79C311')
  expect(ds).not.toContain('M114 71C137')
  // Gradient stops stay on theme tokens / OKLCH (never hardcoded hex/rgb literals in client code).
  const stops = [...brand!.querySelectorAll('svg stop')].map(stop => stop.getAttribute('stop-color') ?? '')
  expect(stops.length).toBeGreaterThanOrEqual(2)
  expect(stops.every(color => color.startsWith('var(') || color.startsWith('oklch('))).toBe(true)
})

it('isolates activity and knowledge from an empty topic even during summary refresh', async () => {
  const summary = { topicId: 'a', ready: true, insightCount: 0 } as KnowledgeSummaryDto
  const papers = [{ id: 'p', topicIds: ['a'] }]
  const jobs = [{ sourceId: 'p', condenseStatus: 'pending' }, { sourceId: 'other', condenseStatus: 'done', condenseDone: true }]
  expect(topicKnowledgeProgress('a', summary, papers, jobs)).toEqual({ done: 0, total: 1 })
  expect(topicKnowledgeProgress('b', summary, papers, jobs)).toBeUndefined()
  expect(topicKnowledgeProgress('b', { ...summary, topicId: 'b' }, papers, jobs)).toBeUndefined()
  const { stage } = await mount({ colorMode: 'light', data: {
    topics: [{ id: 'b', title: '空课题', summary: '', nodes: [], sessions: [] },
      { id: 'a', title: '旧课题', summary: '', nodes: [], sessions: [{ id: 'foreign', agentId: 'writer', running: true, title: '旧', updatedLabel: '' }] }],
    runningAgentIds: ['writer'], agents: [{ id: 'writer', name: '论文写作', role: '写作', kind: 'specialist', description: '' }],
  } })
  expect(stage.querySelector('[data-slot="research-agent-running-badge"]')).toBeNull()
})

it('prioritizes pending, running and recent sessions within the selected topic', () => {
  const rows = ['new', 'active', 'waiting', 'archived', 'foreign'].map((sessionId, i) => ({
    sessionId, topicId: sessionId === 'foreign' ? 'b' : 'a', presetId: 'writer', title: sessionId,
    updatedAt: 10 - i, running: sessionId === 'active', state: sessionId === 'archived' ? 'archived' : 'active',
  }))
  const waiting = new Set(['foreign', 'archived', 'waiting'])
  expect(specialistSession(rows, 'a', 'writer', waiting)?.sessionId).toBe('waiting')
  waiting.delete('waiting')
  expect(specialistSession(rows, 'a', 'writer', waiting)?.sessionId).toBe('active')
  expect(specialistSession(rows.filter(r => !r.running), 'a', 'writer', waiting)?.sessionId).toBe('new')
})

it.each([false, true])('revokes an archived live session and drops its pending observer (stale projection: %s)', async stale => {
  const binding = { sessionId: 'child', topicId: 'a', presetId: 'writer', title: '写作中' }
  const other = { ...binding, sessionId: 'other', presetId: 'reader' }
  const onManagedSessionChange = vi.fn()
  const onManagedSessionRevoked = vi.fn()
  const observed = new Set<string>()
  let archived = false
  const fetcher = vi.spyOn(globalThis, 'fetch').mockImplementation(async url => {
    const path = String(url).replace('/werden/api/', '')
    if (path.startsWith('sessions?')) return Response.json(archived ? (stale ? [other] : []) : [binding])
    if (path === 'sessions') return Response.json(binding)
    if (path === 'sessions/child') return Response.json({ binding, running: true, messages: [] })
    return Response.json({})
  })
  try {
    const data = (): ResearchSurfaceData => ({
      topics: [{ id: 'a', title: '课题', summary: '', nodes: [],
        sessions: (archived ? (stale ? [binding, other] : []) : [binding]).map(row => ({
          id: row.sessionId, agentId: row.presetId, title: row.title, updatedLabel: '', running: true,
        })) }],
      agents: [{ id: 'writer', name: '论文写作', kind: 'specialist', role: '', description: '' }],
    })
    const { stage, surface } = await mount({ colorMode: 'light', data: data(), onManagedSessionChange, onManagedSessionRevoked,
      observeTopicPending(ids, notify) {
        for (const id of ids) observed.add(id)
        notify(ids.includes('child') ? [{ sessionId: 'child', label: '冻结图表' }] : [])
        return () => { for (const id of ids) observed.delete(id) }
      },
    })
    await clickPresetButton(stage, b => b.textContent?.includes('论文写作') ?? false)
    expect(onManagedSessionChange).toHaveBeenLastCalledWith('child')
    expect(stage.textContent).toContain('冻结图表')
    archived = true
    await act(async () => surface.setData?.(data()))
    expect(onManagedSessionChange).toHaveBeenLastCalledWith(null)
    expect(onManagedSessionRevoked).toHaveBeenCalledExactlyOnceWith('child')
    expect([...observed]).toEqual(stale ? ['other'] : [])
    expect(stage.textContent).not.toContain('冻结图表')
  } finally { fetcher.mockRestore() }
})

it('keeps an unbound home draft separate from a pending specialist and moves it once to a new session', async () => {
  const child = { sessionId: 'child', topicId: 'a', presetId: 'writer', title: '写作中' }
  const rows = [child]
  const fetcher = vi.spyOn(globalThis, 'fetch').mockImplementation(async (url, init) => {
    const path = String(url).replace('/werden/api/', '')
    if (path.startsWith('sessions?')) return Response.json(rows)
    if (path === 'sessions' && init?.method === 'POST') {
      const body = JSON.parse(String(init.body))
      if (body.fresh) rows.push({ ...child, sessionId: 'new-' + rows.length, presetId: body.presetId })
      return Response.json(body.fresh ? rows.at(-1) : rows.find(r => r.sessionId === body.sessionId))
    }
    const binding = rows.find(row => path === 'sessions/' + row.sessionId)
    return Response.json(binding ? { binding, running: false, messages: [] } : {})
  })
  try {
    const { stage } = await mount({ colorMode: 'light', data: {
      topics: [{ id: 'a', title: '课题', summary: '', nodes: [], sessions: [] }],
      agents: [{ id: 'werden-supervisor', name: '小准', kind: 'auto', role: '', description: '' },
        { id: 'ideation', name: '科研构想', kind: 'specialist', role: '', description: '' },
        { id: 'writer', name: '论文写作', kind: 'specialist', role: '', description: '' }],
    }, observeTopicPending(_ids, notify) {
      notify([{ sessionId: 'child', label: '冻结图表' }])
      return () => undefined
    } })
    const click = async (name: string) => {
      const direct = [...stage.querySelectorAll('button')].find(b => b.getAttribute('data-slot') !== 'research-agent-select-trigger' && b.textContent?.trim() === name)
      if (direct) { await act(async () => { direct.click() }); return }
      await clickPresetButton(stage, b => b.textContent?.includes(name) ?? false)
    }
    const input = () => stage.querySelector('textarea')!
    await click('科研构想')
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(input(), '尚未发送')
      input().dispatchEvent(new Event('input', { bubbles: true }))
    })
    await click('论文写作')
    expect(input().value).toBe('')
    await click('科研构想')
    expect(input().value).toBe('尚未发送')
    await startFreshSession(stage)
    expect(input().value).toBe('尚未发送')
    await click('论文写作')
    await click('科研构想')
    expect(input().value).toBe('尚未发送')
    await startFreshSession(stage)
    expect(input().value).toBe('')
  } finally { fetcher.mockRestore() }
})

it('opens the exact pending child from the canvas, restores the supervisor draft and keeps the tab amber', async () => {
  const rows = [{ sessionId: 'sup', topicId: 'a', presetId: 'werden-supervisor', title: '用户原始提问' },
    { sessionId: 'child', topicId: 'a', presetId: 'writer', title: '写作中', parentSessionId: 'sup' }]
  const opens: unknown[] = []
  const fetcher = vi.spyOn(globalThis, 'fetch').mockImplementation(async (url, init) => {
    const path = String(url).replace('/werden/api/', '')
    if (path === 'sessions' && init?.method === 'POST') {
      const body = JSON.parse(String(init.body))
      opens.push(body)
      return Response.json(rows.find(row => row.sessionId === body.sessionId))
    }
    if (path.startsWith('sessions?')) return Response.json(rows)
    const binding = rows.find(row => path === 'sessions/' + row.sessionId)
    return Response.json(binding ? { binding, running: false, messages: [] } : {})
  })
  try {
    const { stage } = await mount({ colorMode: 'light', data: {
      topics: [{ id: 'a', title: '课题', summary: '', nodes: [], sessions: [] }],
      agents: [{ id: 'werden-supervisor', name: '小准', kind: 'auto', role: '', description: '' },
        { id: 'writer', name: '论文写作', kind: 'specialist', role: '', description: '' }],
    }, observeTopicPending(ids, notify) {
      notify(ids.includes('child') ? [{ sessionId: 'child', label: '冻结图表' }] : [])
      return () => undefined
    } })
    const click = async (label: string) => {
      const direct = [...stage.querySelectorAll('button')].find(b => b.getAttribute('data-slot') !== 'research-agent-select-trigger' && b.textContent?.trim() === label)
      if (direct) { await act(async () => { direct.click() }); return }
      await clickPresetButton(stage, b => b.textContent?.includes(label) ?? false)
    }
    await click('论文写作')
    await click('小准')
    const input = stage.querySelector('textarea')!
    expect(input.placeholder).not.toContain('用户原始提问')
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(input, '草稿保留')
      input.dispatchEvent(new Event('input', { bubbles: true }))
    })
    await click('画布')
    expect(stage.querySelector('[data-slot="topic-pending-actions"]')?.textContent).toContain('需要你确认 · 1 项')
    expect(stage.querySelector('[data-slot="research-agent-pending-badge"]')?.parentElement?.textContent).toContain('论文写作')
    await click('查看并确认 →')
    expect(opens.at(-1)).toEqual({ topicId: 'a', sessionId: 'child' })
    expect(stage.querySelector('textarea')?.value).toBe('')
    await click('小准')
    expect(stage.querySelector('textarea')?.value).toBe('草稿保留')
    expect(stage.querySelector('[aria-label="确认更换科研角色"]')).toBeNull()
  } finally { fetcher.mockRestore() }
})

it('does not let a canvas refresh overwrite a just-applied orphan link', async () => {
  const before = buildDemoQuestionCanvasSnapshot('a')
  const after = {
    ...before,
    objectLinks: [...before.objectLinks, {
      id: 'l-orphan-a', topicId: 'a', objectId: 'obj-orphan', questionId: 'q1-main',
      questionVersion: 2, relation: 'informs' as const, createdAt: 99,
    }],
  }
  let writeResolve!: (response: Response) => void
  let refreshResolve!: (response: Response) => void
  let canvasGets = 0
  const fetcher = vi.spyOn(globalThis, 'fetch').mockImplementation(async (url) => {
    const path = String(url)
    if (path.includes('question-canvas/links')) return new Promise(resolve => { writeResolve = resolve })
    if (path.includes('question-canvas?topicId=a')) {
      canvasGets += 1
      if (canvasGets === 1) return Response.json(before)
      return new Promise(resolve => { refreshResolve = resolve })
    }
    return Response.json({})
  })
  try {
    const data = { topics: [{ id: 'a', title: '课题 A', summary: '', nodes: [] }], questionCanvas: { ...before, topicId: undefined } }
    const { stage, surface } = await mount({ colorMode: 'light', data })
    await act(async () => [...stage.querySelectorAll('button')].find(b => b.textContent === '画布')!.click())
    const target = stage.querySelector<HTMLSelectElement>('[data-slot="qc-orphan-target"]')!
    await act(async () => {
      target.value = 'q1-main'
      target.dispatchEvent(new Event('change', { bubbles: true }))
    })
    const linkButton = Array.from(stage.querySelectorAll('button')).find(b => b.textContent?.includes('挂到 Q1'))!
    // Hold a read started before the write, then invalidate it with a newer receipt.
    await act(async () => surface.setData?.({ ...data, eventCursor: 1 }))
    const staleRead = refreshResolve
    await act(async () => linkButton.click())
    await act(async () => surface.setData?.({ ...data, eventCursor: 2 }))
    expect(canvasGets).toBe(2)
    await act(async () => writeResolve(Response.json({ snapshot: after })))
    expect(stage.querySelector('[data-slot="qc-orphan-tray"]')).toBeNull()
    expect(canvasGets).toBe(3)
    await act(async () => staleRead(Response.json(before)))
    expect(stage.querySelector('[data-slot="qc-orphan-tray"]')).toBeNull()
    await act(async () => refreshResolve(Response.json(after)))
    expect(stage.querySelector('[data-slot="qc-orphan-tray"]')).toBeNull()
  } finally { fetcher.mockRestore() }
})

it('never displays global rules or a late response from the previous topic', async () => {
  const a = buildDemoQuestionCanvasSnapshot('a')
  const b = buildDemoQuestionCanvasSnapshot('b')
  const data = {
    topics: ['a', 'b'].map(id => ({ id, title: id, summary: '', nodes: [] })),
    questionCanvas: { ...a, topicId: undefined, questions: [...a.questions, ...b.questions],
      rules: Array.from({ length: 15 }, (_, i) => ({ id: String(i), category: 'goal' as const, text: '其他课题' })) },
  }
  const pending = new Map<string, (res: Response) => void>()
  const fetcher = vi.spyOn(globalThis, 'fetch').mockImplementation(async url => {
    const path = String(url)
    if (path.includes('question-canvas?topicId=')) return new Promise(resolve => pending.set(path.split('=').at(-1)!, resolve))
    return Response.json({})
  })
  try {
    const { sidebar, stage, surface } = await mount({ colorMode: 'light', data })
    const canvas = () => act(async () => [...stage.querySelectorAll('button')].find(b => b.textContent === '画布')!.click())
    const rules = () => stage.querySelector('[data-slot="qc-toggle-rules"]')?.textContent
    await canvas()
    expect(rules()).toContain('…')
    await act(async () => sidebar.querySelector<HTMLButtonElement>('[data-slot="sidebar-topic-trigger"]')!.click())
    await act(async () => sidebar.querySelectorAll<HTMLButtonElement>('[data-slot="sidebar-topic-option"]')[1]!.click())
    await canvas()
    expect(rules()).toContain('…')
    await act(async () => pending.get('b')!(Response.json({ ...b, rules: [] })))
    expect(rules()).toContain('(0)')
    await act(async () => pending.get('a')!(Response.json({ ...a, rules: data.questionCanvas.rules })))
    await act(async () => surface.setData?.({ ...data, questionCanvas: { ...data.questionCanvas } }))
    expect(rules()).toContain('(0)')
  } finally { fetcher.mockRestore() }
})

it('retries a failed dispatch with a continuation and never replays an unrelated older human turn', async () => {
  const binding = { sessionId: 'child', presetId: 'writer', topicId: 'a', title: '用户上一次的提问' }
  const prompts: string[] = []
  const fetcher = vi.spyOn(globalThis, 'fetch').mockImplementation(async (url, init) => {
    const path = String(url).replace('/werden/api/', '')
    if (path === 'sessions') return Response.json(binding)
    if (path === 'sessions/child/prompt') prompts.push(JSON.parse(String(init?.body)).text)
    if (path === 'sessions/child') return Response.json({ binding, running: false, messages: [
      { id: 'old', role: 'user', parts: [{ type: 'text', text: '上一轮问题' }] },
      { id: 'dispatch', role: 'tool', parts: [{ type: 'context-injection', source: 'werden', form: 'task', summary: '总控派工' }] },
      { id: 'failed', role: 'assistant', parts: [], outcome: 'failed', error: { code: 'MALFORMED_RESPONSE', message: '执行中断' } },
    ] })
    return Response.json({})
  })
  try {
    const { stage } = await mount({ colorMode: 'light', data: {
      topics: [{ id: 'a', title: '测试', summary: '', nodes: [], sessions: [{ id: 'child', agentId: 'writer', title: '写作', updatedLabel: '' }] }],
      agents: [{ id: 'writer', kind: 'specialist', name: '论文写作', role: '写作', description: '' }],
    } })
    await clickPresetButton(stage, b => b.getAttribute('data-slot') === 'research-agent-preset')
    await act(async () => stage.querySelector<HTMLButtonElement>('[data-slot="turn-error-banner"] button')!.click())
    expect(prompts).toEqual(['请从刚才中断的步骤继续完成当前任务。'])
  } finally { fetcher.mockRestore() }
})

it('enables pointer events on the first-run modal inside a pointer-events:none host overlay and blocks intake bleed-through', async () => {
  const firstRun = {
    completed: false,
    deferred: false,
    lastStage: 'showcase' as const,
    completedAt: null,
    deferredAt: null,
    profileConfirmed: false,
    profileStep: 'background' as const,
    draftAnswers: {},
    draftExtras: {},
    confirmedAnswers: {},
    confirmedExtras: {},
    updatedAt: 1700000000000,
  }
  const fetcher = vi.spyOn(globalThis, 'fetch').mockImplementation(async url => {
    const path = String(url).replace('/werden/api/', '')
    if (path === 'first-run') return Response.json({ state: firstRun })
    return Response.json({})
  })
  const overlay = document.createElement('div')
  overlay.style.pointerEvents = 'none'
  document.body.append(overlay)
  try {
    await mount({
      initialView: 'topics',
      overlay,
      colorMode: 'dark',
      data: { topics: [], firstRunState: firstRun },
    })
    const firstRunLayer = overlay.querySelector<HTMLElement>('[data-slot="research-first-run-layer"]')
    const intakeLayer = overlay.querySelector<HTMLElement>('[data-slot="research-intake"]')
    expect(firstRunLayer).not.toBeNull()
    expect(firstRunLayer!.style.pointerEvents).toBe('auto')
    expect(intakeLayer).not.toBeNull()
    expect(intakeLayer!.style.pointerEvents).toBe('none')
  } finally {
    overlay.remove()
    fetcher.mockRestore()
  }
})

it('encodes relative workspace image paths as valid werden:file addresses for inline chat image preview', () => {
  const rel = 'topics/topic-311f1d95-bbe0-4481-9c92-1bb201d2e224/work/figures/fig3_forest_rd.png'
  const address = fileAddress(rel)
  expect(address).toBe('werden:file/topics/topic-311f1d95-bbe0-4481-9c92-1bb201d2e224/work/figures/fig3_forest_rd.png')
  const split = splitFileLocation(address)
  expect(split?.address).toBe(address)
  expect(filePath(split!.address)).toBe(rel)
})

describe('first entry supervisor landing', () => {
  async function settle(check: () => boolean, attempts = 60): Promise<boolean> {
    for (let index = 0; index < attempts; index += 1) {
      if (check()) return true
      await act(async () => { await new Promise(resolve => setTimeout(resolve, 15)) })
    }
    return check()
  }

  function mountWithSupervisor(sessionId: string, title: string) {
    const binding = { sessionId, topicId: 'lab', presetId: 'werden-supervisor', title: '小准 · 课题总控' }
    const opens: Array<Record<string, unknown>> = []
    const fetcher = vi.spyOn(globalThis, 'fetch').mockImplementation(async (url, init) => {
      const route = String(url).replace('/werden/api/', '')
      if (route === 'models') return Response.json({ groups: [], routableProviders: [], default: null })
      if (route === 'runs/list' || route === 'agents/list' || route === 'runtimes/probe') return Response.json([])
      if (route === 'catalog/plugins-and-mcps') return Response.json({ items: [] })
      if (route === 'sessions' && init?.method === 'POST') {
        const body = JSON.parse(String(init.body)) as Record<string, unknown>
        opens.push(body)
        return Response.json({ ...binding, sessionId: String(body.sessionId ?? sessionId) })
      }
      if (route === `sessions/${sessionId}`) {
        return Response.json({
          binding,
          running: false,
          messages: [{ id: 'u1', role: 'user', parts: [{ type: 'text', text: title }] }],
        })
      }
      if (route.startsWith('sessions?')) return Response.json([binding])
      return Response.json({})
    })
    const data: ResearchSurfaceData = {
      userName: '陈予安',
      topics: [{
        id: 'lab', title: '单摆', summary: '', nodes: [],
        sessions: [
          { id: 'sup-old', title: '小准 · 课题总控', updatedLabel: '昨天', agentId: 'werden-supervisor', updatedAt: 1_000 },
          { id: sessionId, title: '小准 · 课题总控', updatedLabel: '今天', agentId: 'werden-supervisor', running: true, updatedAt: 2_000 },
          { id: 'writer-run', title: '写作中', updatedLabel: '今天', agentId: 'werden-writer', running: true, updatedAt: 3_000 },
        ],
      }],
      agents: [
        { id: 'werden-supervisor', name: '小准 · 课题总控', role: 'Auto', kind: 'auto', description: '' },
        { id: 'werden-writer', name: '论文写作', role: '写作', kind: 'specialist', description: '' },
      ],
    }
    return { opens, fetcher, data }
  }

  it('opens the running supervisor conversation on first entry, then leaves manual 对话 visits on home', async () => {
    const { opens, fetcher, data } = mountWithSupervisor('sup-run', '请继续推进单摆实验')
    try {
      const { stage, sidebar } = await mount({ colorMode: 'light', data })
      expect(await settle(() => stage.querySelector('[data-slot="block-agent-chat-thread"]') !== null)).toBe(true)
      expect(opens).toEqual([{ sessionId: 'sup-run', topicId: 'lab' }])
      expect(stage.querySelector('[data-slot="research-home"]')).toBeNull()
      expect(stage.textContent).toContain('请继续推进单摆实验')

      const dialogue = [...sidebar.querySelectorAll<HTMLButtonElement>('button')].find(button => button.textContent?.trim() === '对话')
      expect(dialogue).toBeDefined()
      await act(async () => dialogue!.click())
      expect(stage.querySelector('[data-slot="research-home"]')).not.toBeNull()
      await act(async () => { await new Promise(resolve => setTimeout(resolve, 60)) })
      expect(opens).toHaveLength(1)
      expect(stage.querySelector('[data-slot="research-home"]')).not.toBeNull()
    } finally {
      fetcher.mockRestore()
    }
  })

  it('lands on the most recently active supervisor history when none is running', async () => {
    const binding = { sessionId: 'sup-latest', topicId: 'lab', presetId: 'werden-supervisor', title: '小准 · 课题总控' }
    const opens: Array<Record<string, unknown>> = []
    const fetcher = vi.spyOn(globalThis, 'fetch').mockImplementation(async (url, init) => {
      const route = String(url).replace('/werden/api/', '')
      if (route === 'models') return Response.json({ groups: [], routableProviders: [], default: null })
      if (route === 'sessions' && init?.method === 'POST') {
        opens.push(JSON.parse(String(init.body)) as Record<string, unknown>)
        return Response.json(binding)
      }
      if (route === 'sessions/sup-latest') {
        return Response.json({
          binding,
          running: false,
          messages: [{ id: 'u1', role: 'user', parts: [{ type: 'text', text: '继续文献综述' }] }],
        })
      }
      if (route.startsWith('sessions?')) return Response.json([binding])
      return Response.json({})
    })
    try {
      const { stage } = await mount({
        colorMode: 'light',
        data: {
          topics: [{
            id: 'lab', title: '单摆', summary: '', nodes: [],
            sessions: [
              { id: 'sup-old', title: '小准 · 课题总控', updatedLabel: '昨天', agentId: 'werden-supervisor', updatedAt: 1_000 },
              { id: 'sup-latest', title: '小准 · 课题总控', updatedLabel: '今天', agentId: 'werden-supervisor', updatedAt: 5_000 },
              { id: 'writer-run', title: '写作中', updatedLabel: '今天', agentId: 'werden-writer', running: true, updatedAt: 9_000 },
            ],
          }],
          agents: [
            { id: 'werden-supervisor', name: '小准 · 课题总控', role: 'Auto', kind: 'auto', description: '' },
            { id: 'werden-writer', name: '论文写作', role: '写作', kind: 'specialist', description: '' },
          ],
        },
      })
      expect(await settle(() => stage.querySelector('[data-slot="block-agent-chat-thread"]') !== null)).toBe(true)
      expect(opens).toEqual([{ sessionId: 'sup-latest', topicId: 'lab' }])
      expect(stage.textContent).toContain('继续文献综述')
    } finally {
      fetcher.mockRestore()
    }
  })

  it('keeps the home page when the active topic has no supervisor session', async () => {
    const fetcher = vi.spyOn(globalThis, 'fetch').mockImplementation(async url => {
      const route = String(url).replace('/werden/api/', '')
      if (route === 'models') return Response.json({ groups: [], routableProviders: [], default: null })
      return Response.json(route.startsWith('sessions?') ? [] : {})
    })
    try {
      const { stage } = await mount({
        colorMode: 'light',
        data: {
          topics: [
            { id: 'lab', title: '单摆', summary: '', nodes: [], sessions: [
              { id: 'writer', title: '写作中', updatedLabel: '今天', agentId: 'werden-writer', running: true, updatedAt: 2_000 },
            ] },
            { id: 'other', title: '其他课题', summary: '', nodes: [], sessions: [
              { id: 'other-sup', title: '小准 · 课题总控', updatedLabel: '今天', agentId: 'werden-supervisor', running: true, updatedAt: 9_000 },
            ] },
          ],
          agents: [
            { id: 'werden-supervisor', name: '小准 · 课题总控', role: 'Auto', kind: 'auto', description: '' },
            { id: 'werden-writer', name: '论文写作', role: '写作', kind: 'specialist', description: '' },
          ],
        },
      })
      await act(async () => { await new Promise(resolve => setTimeout(resolve, 80)) })
      expect(stage.querySelector('[data-slot="research-home"]')).not.toBeNull()
      expect(stage.querySelector('[data-slot="block-agent-chat-thread"]')).toBeNull()
      expect(fetcher.mock.calls.some(([url, init]) => String(url).endsWith('/werden/api/sessions') && init?.method === 'POST')).toBe(false)
      const cards = [...stage.querySelectorAll('[data-slot="block-session-list-row"]')]
      expect(cards).toHaveLength(1)
      expect(cards[0]?.textContent).toContain('写作中')
    } finally {
      fetcher.mockRestore()
    }
  })

  it('waits for the real snapshot instead of treating missing data as no history', async () => {
    const { opens, fetcher, data } = mountWithSupervisor('sup-run', '请继续推进单摆实验')
    try {
      const { stage, surface } = await mount({ colorMode: 'light' })
      expect(stage.querySelector('[data-slot="research-home"]')).not.toBeNull()
      await act(async () => { await new Promise(resolve => setTimeout(resolve, 40)) })
      expect(opens).toHaveLength(0)
      await act(async () => surface.setData?.(data))
      expect(await settle(() => stage.querySelector('[data-slot="block-agent-chat-thread"]') !== null)).toBe(true)
      expect(opens).toEqual([{ sessionId: 'sup-run', topicId: 'lab' }])
    } finally {
      fetcher.mockRestore()
    }
  })

  it('treats the first 对话 visit from another menu as first entry', async () => {
    const { opens, fetcher, data } = mountWithSupervisor('sup-run', '请继续推进单摆实验')
    try {
      const { stage, sidebar, surface } = await mount({ colorMode: 'light' })
      const nav = (label: string) => [...sidebar.querySelectorAll<HTMLButtonElement>('button')].find(button => button.textContent?.trim() === label)
      await act(async () => nav('智能体')!.click())
      await act(async () => surface.setData?.(data))
      await act(async () => { await new Promise(resolve => setTimeout(resolve, 50)) })
      expect(opens).toHaveLength(0)
      await act(async () => nav('对话')!.click())
      expect(await settle(() => stage.querySelector('[data-slot="block-agent-chat-thread"]') !== null)).toBe(true)
      expect(opens).toEqual([{ sessionId: 'sup-run', topicId: 'lab' }])
    } finally {
      fetcher.mockRestore()
    }
  })
})
