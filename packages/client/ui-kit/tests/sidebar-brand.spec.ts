// @vitest-environment jsdom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeAll, describe, expect, it } from 'vitest'
import { SidebarBrand } from '../src/client/sidebar-brand.tsx'

let host: HTMLElement | null = null
let root: Root | null = null

beforeAll(() => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
})

afterEach(async () => {
  if (root) {
    await act(async () => root!.unmount())
    root = null
  }
  host?.remove()
  host = null
  document.body.replaceChildren()
})

async function mountBrand(dark: boolean) {
  host = document.createElement('div')
  host.setAttribute('data-slot', 'research-sidebar')
  const header = document.createElement('div')
  const label = document.createElement('span')
  label.textContent = '科研工作台'
  header.append(label)
  host.append(header)
  document.body.append(host)
  // React portal needs the root to stay mounted; attach its holder off the host DOM.
  const holder = document.createElement('div')
  document.body.append(holder)
  root = createRoot(holder)
  await act(async () => {
    root!.render(createElement(SidebarBrand, { host: host!, dark }))
  })
  return { host, label }
}

describe('SidebarBrand (host sidebar header)', () => {
  it('renders the new official mark and the "Werden Science" wordmark and hides the host label', async () => {
    const { host: container, label } = await mountBrand(false)
    expect(label.style.display).toBe('none')
    const brand = container.querySelector<HTMLElement>('[data-werden-brand]')
    expect(brand).not.toBeNull()
    expect(brand!.textContent).toBe('Werden Science')
    const logo = brand!.querySelector<SVGElement>('[data-slot="werden-logo"]')
    expect(logo).not.toBeNull()
    expect(logo!.getAttribute('viewBox')).toBe('0 0 360 360')
    const ds = [...logo!.querySelectorAll('path')].map(path => path.getAttribute('d') ?? '').join(' ')
    // Open orbit (wr) + rising quill / 1 (wo) from the official new mark; retired VI Flow paths are gone.
    expect(ds).toContain('M184.85 109.47')
    expect(ds).toContain('M355.6 31.3')
    expect(ds).not.toContain('M274 79C311')
    expect(ds).not.toContain('M114 71C137')
    const stops = [...logo!.querySelectorAll('stop')].map(stop => ({
      color: stop.getAttribute('stop-color') ?? '',
      opacity: stop.getAttribute('stop-opacity'),
    }))
    expect(stops.length).toBeGreaterThanOrEqual(10)
    // Light-theme palette comes straight from the new light lockup (OKLCH, no hex/rgb literals).
    expect(stops[0]!.color).toBe('oklch(0.7694 0.1303 233.96)')
    expect(stops.some(stop => stop.opacity === '0.126')).toBe(true)
    expect(stops.every(stop => stop.color.startsWith('oklch('))).toBe(true)
  })

  it('uses the brightened dark-theme stops when dark', async () => {
    const { host: container } = await mountBrand(true)
    const brand = container.querySelector<HTMLElement>('[data-werden-brand]')
    expect(brand?.textContent).toBe('Werden Science')
    const logo = brand!.querySelector<SVGElement>('[data-slot="werden-logo"]')!
    const stops = [...logo.querySelectorAll('stop')].map(stop => stop.getAttribute('stop-color') ?? '')
    expect(stops[0]).toBe('oklch(0.8685 0.0922 221.57)')
    expect(stops.every(color => color.startsWith('oklch('))).toBe(true)
    // Same geometry in both themes.
    const ds = [...logo.querySelectorAll('path')].map(path => path.getAttribute('d') ?? '').join(' ')
    expect(ds).toContain('M184.85 109.47')
    expect(ds).toContain('M355.6 31.3')
  })

  it('does not portal a brand when the host header has a different label', async () => {
    const outside = document.createElement('div')
    outside.setAttribute('data-slot', 'research-sidebar')
    const header = document.createElement('div')
    const label = document.createElement('span')
    label.textContent = '其他标题'
    header.append(label)
    outside.append(header)
    document.body.append(outside)
    const holder = document.createElement('div')
    document.body.append(holder)
    root = createRoot(holder)
    await act(async () => {
      root!.render(createElement(SidebarBrand, { host: outside, dark: false }))
    })
    expect(outside.querySelector('[data-werden-brand]')).toBeNull()
    expect(label.style.display).not.toBe('none')
    outside.remove()
  })
})
