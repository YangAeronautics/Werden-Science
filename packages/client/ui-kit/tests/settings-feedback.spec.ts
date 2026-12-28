// @vitest-environment jsdom
import { act, createElement } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import {
  PathCopyChip,
} from '../src/client/registry/blocks/agent-ui/research-workbench/settings-primitives.tsx'
import { ResearchSettings, RECHECK_MIN_BUSY_MS } from '../src/client/registry/blocks/agent-ui/research-workbench/research-settings.tsx'
import { createRoot } from 'react-dom/client'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const roots: Array<ReturnType<typeof createRoot>> = []

afterEach(() => {
  act(() => roots.splice(0).forEach(root => root.unmount()))
  document.body.replaceChildren()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

const SHELL = {
  skin: 'studio',
  colorMode: 'light',
  density: 'default',
  onSkinChange: () => undefined,
  onColorModeChange: () => undefined,
  onDensityChange: () => undefined,
} as const

async function mount(node: ReturnType<typeof createElement>) {
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  roots.push(root)
  await act(async () => {
    root.render(node)
  })
  return {
    host,
    unmount: async () => {
      const index = roots.indexOf(root)
      if (index !== -1) roots.splice(index, 1)
      await act(async () => root.unmount())
      host.remove()
    },
  }
}

/** The live region only carries text for one frame or so; give it the frame it waits for. */
async function flash() {
  await act(async () => {
    await new Promise(resolve => setTimeout(resolve, 40))
  })
}

/** Waits past the minimum busy window plus the 16 ms write-back tick of the live region. */
async function settle(ms = RECHECK_MIN_BUSY_MS + 120) {
  await act(async () => {
    await new Promise(resolve => setTimeout(resolve, ms))
  })
}

/** Lets an already-resolved host promise settle without advancing the wall clock. */
async function drain() {
  await act(async () => {
    for (let tick = 0; tick < 10; tick += 1) await Promise.resolve()
  })
}

const liveRegion = (host: HTMLElement) => host.querySelector('[data-slot="research-settings-flash"]')

const button = (host: HTMLElement, text: string) =>
  [...host.querySelectorAll('button')].find(node => node.textContent?.includes(text)) ?? null

function stubClipboard(write: (value: string) => Promise<void>) {
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: write } })
}

describe('settings copy + recheck feedback', () => {
  it('announces every data-root copy inside the aria-live region', async () => {
    const writeText = vi.fn(async () => undefined)
    stubClipboard(writeText)
    const view = await mount(
      createElement(ResearchSettings, { ...SHELL, storageRoot: '/tmp/werden-science-root', open: true, initialTab: 'storage' })
    )

    const chips = [...view.host.querySelectorAll<HTMLButtonElement>('button[aria-label^="复制"]')]
    expect(chips).toHaveLength(1)

    for (const chip of chips) {
      const label = chip.getAttribute('aria-label') ?? ''
      await act(async () => {
        chip.click()
      })
      await flash()
      const region = liveRegion(view.host)
      expect(region, label).toBeTruthy()
      expect(region!.textContent, label).toContain('已复制')
      expect(region!.textContent).not.toContain('无法复制')
    }
    expect(writeText).toHaveBeenCalledTimes(1)
    expect(writeText).toHaveBeenCalledWith('/tmp/werden-science-root')

    await view.unmount()
    expect(document.querySelector('[data-slot="research-settings-flash"]')).toBeNull()
  })

  it('does not claim a copy when the host exposes no clipboard', async () => {
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: undefined })
    const view = await mount(
      createElement(ResearchSettings, { ...SHELL, storageRoot: '/tmp/werden-science-root', open: true, initialTab: 'storage' })
    )

    const chip = view.host.querySelector<HTMLButtonElement>('button[aria-label="复制数据仓根路径"]')
    await act(async () => {
      chip!.click()
    })
    await flash()

    expect(liveRegion(view.host)?.textContent).toContain('无法复制')
    expect(liveRegion(view.host)?.textContent).toContain('不允许写剪贴板')

    await view.unmount()
  })

  it('enters, holds and exits a busy state the host cannot outrun', async () => {
    // The bridge answers in a few milliseconds; before the fix both setState calls landed in one
    // commit, so `aria-busy` never read "true" and the label never left 「重新检测」.
    const onRecheckDiagnostics = vi.fn(async () => ({ ok: true }))
    const view = await mount(
      createElement(ResearchSettings, {
        ...SHELL,
        open: true,
        initialTab: 'storage',
        onRecheckDiagnostics,
      })
    )

    expect(view.host.querySelectorAll('[data-slot="research-diagnostics-recheck"]')).toHaveLength(1)
    const trigger = button(view.host, '重新检测')
    expect(trigger).toBeTruthy()

    await act(async () => {
      trigger!.click()
    })
    await drain()

    expect(onRecheckDiagnostics).toHaveBeenCalledTimes(1)
    expect(liveRegion(view.host)?.textContent).toContain('正在重新检测')
    const busy = button(view.host, '检测中…')
    expect(busy, 'the busy label must reach the DOM').toBeTruthy()
    expect(busy!.getAttribute('aria-busy')).toBe('true')
    expect(busy!.hasAttribute('disabled')).toBe(true)

    await settle()
    const restored = button(view.host, '重新检测')
    expect(restored).toBeTruthy()
    expect(restored!.getAttribute('aria-busy')).toBe('false')
    expect(restored!.hasAttribute('disabled')).toBe(false)
    expect(liveRegion(view.host)?.textContent).toContain('环境自检已完成')

    await view.unmount()
  })

  it('keeps the completion message after the short-toast window', async () => {
    const onRecheckDiagnostics = vi.fn(async () => ({ ok: true }))
    const view = await mount(
      createElement(ResearchSettings, {
        ...SHELL,
        open: true,
        initialTab: 'storage',
        onRecheckDiagnostics,
      })
    )

    await act(async () => {
      button(view.host, '重新检测')!.click()
    })
    await settle()
    expect(liveRegion(view.host)?.textContent).toContain('环境自检已完成')

    // A 2.5 s sample used to find an empty region: the shared toast erased itself at 1.6 s.
    await settle(2000)
    expect(liveRegion(view.host)?.textContent).toContain('环境自检已完成')

    await view.unmount()
  })

  it('keeps the progress line while a slow host is still running', async () => {
    // Real host measurement: `/werden/api/diagnostics` took 11 s here. The progress line used to
    // erase itself at 1.6 s, so most of the wait showed an empty live region.
    let finish: (value: { ok: boolean }) => void = () => undefined
    const onRecheckDiagnostics = vi.fn(
      () =>
        new Promise<{ ok: boolean }>(resolve => {
          finish = resolve
        })
    )
    const view = await mount(
      createElement(ResearchSettings, {
        ...SHELL,
        open: true,
        initialTab: 'storage',
        onRecheckDiagnostics,
      })
    )

    await act(async () => {
      button(view.host, '重新检测')!.click()
    })
    await flash()
    expect(liveRegion(view.host)?.textContent).toContain('正在重新检测')

    // Well past the 1.6 s short-toast window, with the host still working.
    await settle(1900)
    expect(liveRegion(view.host)?.textContent).toContain('正在重新检测')
    expect(button(view.host, '检测中…')?.getAttribute('aria-busy')).toBe('true')

    await act(async () => {
      finish({ ok: true })
    })
    await flash()
    expect(liveRegion(view.host)?.textContent).toContain('环境自检已完成')

    await view.unmount()
  })

  it('announces a failure with the host error code instead of a silent no-op', async () => {
    const onRecheckDiagnostics = vi.fn(async () => ({
      ok: false,
      code: 'HTTP_503',
      message: '科研服务不可用',
    }))
    const view = await mount(
      createElement(ResearchSettings, {
        ...SHELL,
        open: true,
        initialTab: 'storage',
        onRecheckDiagnostics,
      })
    )

    await act(async () => {
      button(view.host, '重新检测')!.click()
    })
    await settle()

    const text = liveRegion(view.host)?.textContent ?? ''
    expect(text).toContain('环境自检失败')
    expect(text).toContain('HTTP_503')
    expect(text).toContain('科研服务不可用')
    // Failure must still release the button.
    expect(button(view.host, '重新检测')).toBeTruthy()

    await view.unmount()
  })

  it('keeps the code when the host throws or returns the legacy `false`', async () => {
    const throwing = vi.fn(async () => {
      throw Object.assign(new Error('bridge down'), { code: 'DIAGNOSTICS_DOWN' })
    })
    const first = await mount(
      createElement(ResearchSettings, {
        ...SHELL,
        open: true,
        initialTab: 'storage',
        onRecheckDiagnostics: throwing,
      })
    )
    await act(async () => {
      button(first.host, '重新检测')!.click()
    })
    await settle()
    expect(liveRegion(first.host)?.textContent).toContain('环境自检失败：DIAGNOSTICS_DOWN')
    await first.unmount()

    const second = await mount(
      createElement(ResearchSettings, {
        ...SHELL,
        open: true,
        initialTab: 'storage',
        onRecheckDiagnostics: vi.fn(async () => false),
      })
    )
    await act(async () => {
      button(second.host, '重新检测')!.click()
    })
    await settle()
    expect(liveRegion(second.host)?.textContent).toContain('环境自检失败')
    await second.unmount()
  })

  it('triggers one recheck for a burst of clicks', async () => {
    let finish: ((outcome: { ok: boolean }) => void) | undefined
    const onRecheckDiagnostics = vi.fn(
      () =>
        new Promise<{ ok: boolean }>(resolve => {
          finish = resolve
        })
    )
    const view = await mount(
      createElement(ResearchSettings, {
        ...SHELL,
        open: true,
        initialTab: 'storage',
        onRecheckDiagnostics,
      })
    )

    const trigger = button(view.host, '重新检测')!
    await act(async () => {
      // One batch, two clicks: state alone is not a lock.
      trigger.click()
      trigger.click()
    })
    await drain()
    expect(onRecheckDiagnostics).toHaveBeenCalledTimes(1)

    await act(async () => {
      finish?.({ ok: true })
    })
    await settle()
    expect(button(view.host, '重新检测')).toBeTruthy()

    await view.unmount()
  })

  it('stays silent when the dialog unmounts mid-recheck', async () => {
    let finish: ((outcome: { ok: boolean }) => void) | undefined
    const onRecheckDiagnostics = vi.fn(
      () =>
        new Promise<{ ok: boolean }>(resolve => {
          finish = resolve
        })
    )
    const view = await mount(
      createElement(ResearchSettings, {
        ...SHELL,
        open: true,
        initialTab: 'storage',
        onRecheckDiagnostics,
      })
    )

    await act(async () => {
      button(view.host, '重新检测')!.click()
    })
    await view.unmount()
    await act(async () => {
      finish?.({ ok: true })
    })
    await settle()

    expect(document.querySelector('[data-slot="research-settings-flash"]')).toBeNull()
    expect(document.querySelector('[data-slot="research-diagnostics-recheck"]')).toBeNull()
  })

  it('clears a pending flash timer on unmount', async () => {
    const view = await mount(
      createElement(ResearchSettings, { ...SHELL, open: true, initialTab: 'profile' })
    )
    const input = view.host.querySelector<HTMLInputElement>('input[aria-label="研究者姓名"]')
    if (input) {
      await act(async () => {
        const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set
        setter?.call(input, '张三')
        input.dispatchEvent(new Event('input', { bubbles: true }))
      })
    }

    await view.unmount()
    await act(async () => {
      await new Promise(resolve => setTimeout(resolve, 60))
    })
    expect(document.querySelector('[data-slot="research-settings-flash"]')).toBeNull()
  })
})

describe('PathCopyChip', () => {
  it('reports the clipboard outcome to its caller', async () => {
    stubClipboard(async () => undefined)
    const onCopyResult = vi.fn()
    const host = document.createElement('div')
    const root = createRoot(host)
    roots.push(root)
    await act(async () => {
      root.render(createElement(PathCopyChip, { value: '.werden/', label: '控制面目录', onCopyResult }))
    })

    await act(async () => {
      host.querySelector<HTMLButtonElement>('button[aria-label="复制控制面目录"]')!.click()
    })
    await act(async () => {
      await new Promise(resolve => setTimeout(resolve, 0))
    })
    expect(onCopyResult).toHaveBeenCalledWith(true)

    stubClipboard(async () => {
      throw new Error('DENIED')
    })
    await act(async () => {
      host.querySelector<HTMLButtonElement>('button[aria-label="复制控制面目录"]')!.click()
    })
    await act(async () => {
      await new Promise(resolve => setTimeout(resolve, 0))
    })
    expect(onCopyResult).toHaveBeenLastCalledWith(false)
  })
})
