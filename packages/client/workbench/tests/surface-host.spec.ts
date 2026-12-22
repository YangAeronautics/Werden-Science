import { describe, expect, it, vi } from 'vitest'
import type {
  MountedResearchSurface,
  MountResearchSurfaceOptions,
  WerdenUiRegistry,
} from '@werden-science/dsh-ui-kit/client'
import { createSurfaceHost } from '../src/client/surface-host.ts'

function fakeKit() {
  const calls: MountResearchSurfaceOptions[] = []
  const surface: MountedResearchSurface = {
    unmount: vi.fn(),
    setData: vi.fn(),
    setColorMode: vi.fn(),
    setCollapsed: vi.fn(),
    setDrawer: vi.fn(),
    setOverlay: vi.fn(),
  }
  return {
    kit: {
      mountResearchSurface(options: MountResearchSurfaceOptions) {
        calls.push(options)
        return surface
      },
    },
    calls,
    surface,
  }
}

const sidebar = {} as HTMLElement
const stage = {} as HTMLElement

describe('science surface host', () => {
  it('mounts once both host containers exist and forwards the host inputs', () => {
    const { kit, calls, surface } = fakeKit()
    const onThemePreferenceChange = vi.fn()
    const toggleSidebar = vi.fn()
    const onFrameTokensChange = vi.fn()
    const onManagedSessionRevoked = vi.fn()
    const onExit = vi.fn()
    const contributions = { snapshot: () => [] } as unknown as WerdenUiRegistry
    const host = createSurfaceHost(kit, {
      readColorMode: () => 'dark',
      toggleSidebar,
      onThemePreferenceChange,
      onFrameTokensChange,
      onManagedSessionRevoked,
      onExit,
      data: { userName: '林知远' },
      contributions,
    })

    host.setCollapsed(true)
    host.setDrawer(true)
    host.attach('sidebar', sidebar)
    expect(calls).toHaveLength(0)
    host.attach('stage', stage)
    expect(calls).toHaveLength(1)

    const options = calls[0]!
    expect(options.initialView).toBe('topics')
    expect(options.sidebar).toBe(sidebar)
    expect(options.stage).toBe(stage)
    expect(options.colorMode).toBe('dark')
    expect(options.collapsed).toBe(true)
    expect(options.drawer).toBe(true)
    expect(options.data).toEqual({ userName: '林知远' })
    expect(options.contributions).toBe(contributions)
    options.onManagedSessionRevoked?.('archived')
    expect(onManagedSessionRevoked).toHaveBeenCalledWith('archived')

    expect(onThemePreferenceChange).not.toHaveBeenCalled()
    options.onThemePreferenceChange?.('light')
    expect(onThemePreferenceChange).toHaveBeenCalledWith('light')
    host.setData({ userName: '已恢复' })
    expect(surface.setData).toHaveBeenCalledWith({ userName: '已恢复' })
    expect(calls).toHaveLength(1)
    options.onToggleSidebar?.()
    expect(toggleSidebar).toHaveBeenCalledTimes(1)
    const sampleTokens = { '--dsw-alias-border-l3': { light: 'transparent', dark: 'transparent' } }
    options.onFrameTokensChange?.(sampleTokens)
    expect(onFrameTokensChange).toHaveBeenCalledWith(sampleTokens)
    options.onExit()
    expect(onExit).toHaveBeenCalledTimes(1)

    host.setCollapsed(false)
    expect(surface.setCollapsed).toHaveBeenLastCalledWith(false)
    // The drawer flag is host-owned state the surface cannot derive on its own.
    host.setDrawer(false)
    expect(surface.setDrawer).toHaveBeenLastCalledWith(false)
    host.setDrawer(false)
    expect(surface.setDrawer).toHaveBeenCalledTimes(1)
    host.setColorMode('light')
    expect(surface.setColorMode).toHaveBeenLastCalledWith('light')

    const overlay = {} as HTMLElement
    host.attach('overlay', overlay)
    expect(surface.setOverlay).toHaveBeenLastCalledWith(overlay)
    expect(surface.unmount).not.toHaveBeenCalled()
    host.detach('overlay')
    expect(surface.setOverlay).toHaveBeenLastCalledWith(null)
    expect(surface.unmount).not.toHaveBeenCalled()
  })

  it('keeps demo data absent when no source is wired', () => {
    const { kit, calls } = fakeKit()
    const host = createSurfaceHost(kit, {
      readColorMode: () => 'light',
      toggleSidebar: () => undefined,
      onExit: () => undefined,
    })
    host.attach('sidebar', sidebar)
    host.attach('stage', stage)
    expect('data' in calls[0]!).toBe(false)
  })

  it('unmounts when either host container goes away, once', () => {
    const { kit, calls, surface } = fakeKit()
    const host = createSurfaceHost(kit, {
      readColorMode: () => 'light',
      toggleSidebar: () => undefined,
      onExit: () => undefined,
    })
    host.attach('sidebar', sidebar)
    host.attach('stage', stage)

    host.detach('sidebar')
    expect(surface.unmount).toHaveBeenCalledTimes(1)
    expect(host.mounted()).toBeNull()

    // A disposed surface receives no more updates and is not unmounted twice.
    host.setCollapsed(true)
    host.setColorMode('dark')
    host.detach('stage')
    expect(surface.unmount).toHaveBeenCalledTimes(1)
    expect(surface.setCollapsed).not.toHaveBeenCalled()
    expect(surface.setColorMode).not.toHaveBeenCalled()

    // Re-entering mounts a fresh surface instead of reusing the disposed one.
    host.attach('sidebar', sidebar)
    host.attach('stage', stage)
    expect(calls).toHaveLength(2)
  })
})
