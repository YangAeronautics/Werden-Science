// @vitest-environment jsdom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ResearchWorkbenchProps } from '../src/client/registry/blocks/agent-ui/research-workbench/research-types.ts'
import { ResearchWorkbench } from '../src/client/registry/blocks/agent-ui/research-workbench/research-workbench.tsx'

/**
 * 真机（rc.5 宿主，713×900）实测：`data-sidebar-drawer="true"` 与
 * `data-sidebar-collapsed="true"` 会同时成立，此时 mask 的 `opacity=0`、
 * `pointer-events=none`，`[inert]` 只压在侧栏列上——抽屉收起时**没有**遮挡。
 * 所以「宿主抽屉」的真实态是 `drawer && !collapsed`，这里的用例逐条锁住这条判定。
 */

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

const mounted: Array<{ root: Root; host: HTMLElement }> = []

afterEach(async () => {
  while (mounted.length > 0) {
    const entry = mounted.pop()!
    await act(async () => entry.root.unmount())
    entry.host.remove()
  }
  vi.unstubAllGlobals()
})

/** 宿主通过 `settingsRequest` 请求打开设置，这是 `onOpenSettings` 之外的真实入口。 */
async function openSettingsThroughRequest(props: {
  drawer?: boolean
  collapsed?: boolean
  onToggleSidebar?: () => void
}): Promise<HTMLElement> {
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  const element = createElement(ResearchWorkbench, {
    composer: null,
    skin: 'studio',
    colorMode: 'light',
    settingsRequest: { nonce: 1, tab: 'models' },
    onExit: () => undefined,
    ...(props.drawer !== undefined ? { drawer: props.drawer } : {}),
    ...(props.collapsed !== undefined ? { collapsed: props.collapsed } : {}),
    ...(props.onToggleSidebar !== undefined ? { onToggleSidebar: props.onToggleSidebar } : {}),
  } satisfies ResearchWorkbenchProps)
  await act(async () => root.render(element))
  mounted.push({ root, host })
  return host
}

describe('narrow host drawer vs. the settings modal', () => {
  it('asks the host to close an open drawer exactly once before showing settings', async () => {
    const onToggleSidebar = vi.fn()
    const host = await openSettingsThroughRequest({ drawer: true, collapsed: false, onToggleSidebar })

    expect(onToggleSidebar).toHaveBeenCalledTimes(1)
    expect(host.querySelector('[data-slot="research-settings"]')).not.toBeNull()
    expect(host.querySelector('[data-slot="research-settings-drawer-notice"]')).toBeNull()
  })

  it('leaves the host alone when the drawer form is already collapsed', async () => {
    const onToggleSidebar = vi.fn()
    const host = await openSettingsThroughRequest({ drawer: true, collapsed: true, onToggleSidebar })

    // 收起时没有遮罩与 inert 主舞台；这里再 toggle 只会把抽屉打开，恰恰遮住刚打开的设置。
    expect(onToggleSidebar).not.toHaveBeenCalled()
    expect(host.querySelector('[data-slot="research-settings"]')).not.toBeNull()
    expect(host.querySelector('[data-slot="research-settings-drawer-notice"]')).toBeNull()
  })

  it('never touches the host sidebar when no drawer is involved', async () => {
    const onToggleSidebar = vi.fn()
    const host = await openSettingsThroughRequest({ drawer: false, collapsed: false, onToggleSidebar })

    expect(onToggleSidebar).not.toHaveBeenCalled()
    expect(host.querySelector('[data-slot="research-settings"]')).not.toBeNull()
  })

  it('degrades visibly instead of throwing when the host refuses to close the drawer', async () => {
    const onToggleSidebar = vi.fn(() => { throw new Error('layout service unavailable') })
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    try {
      const host = await openSettingsThroughRequest({ drawer: true, collapsed: false, onToggleSidebar })

      expect(onToggleSidebar).toHaveBeenCalledTimes(1)
      expect(host.querySelector('[data-slot="research-settings"]')).not.toBeNull()
      const notice = host.querySelector('[data-slot="research-settings-drawer-notice"]')
      expect(notice?.textContent).toContain('窄屏下宿主左栏抽屉仍开启')
      expect(notice?.textContent).toContain('设置弹窗可能被')
      expect(warn).toHaveBeenCalled()
    } finally {
      warn.mockRestore()
    }
  })

  it('unmounts with no residue after a drawer-triggered settings open', async () => {
    const onToggleSidebar = vi.fn()
    const host = await openSettingsThroughRequest({ drawer: true, collapsed: false, onToggleSidebar })

    const entry = mounted.pop()!
    await act(async () => entry.root.unmount())

    expect(host.childNodes).toHaveLength(0)
    expect(onToggleSidebar).toHaveBeenCalledTimes(1)
    host.remove()
  })
})
