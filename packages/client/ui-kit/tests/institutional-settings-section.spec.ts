// @vitest-environment jsdom
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, expect, it, vi } from 'vitest'
import {
  InstitutionalSettingsSection,
  type InstitutionalAccessPrefs,
} from '../src/client/institutional-settings-section.tsx'
import { PaperLibrarySchoolAccessEnhancer } from '../src/client/paper-school-access-helper.tsx'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
const roots = new Set<ReturnType<typeof createRoot>>()

afterEach(() => {
  act(() => roots.forEach(root => root.unmount()))
  roots.clear()
  vi.restoreAllMocks()
  document.body.innerHTML = ''
})

async function settle(ms = 25) {
  await act(async () => {
    await new Promise(resolve => setTimeout(resolve, ms))
  })
}

function setInputValue(input: HTMLInputElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set
  setter?.call(input, value)
  input.dispatchEvent(new Event('input', { bubbles: true }))
  input.dispatchEvent(new Event('change', { bubbles: true }))
}

it('loads preferences, toggles interactive mode, searches/selects WebVPN school, and validates EZproxy HTTPS entry', async () => {
  const stored: InstitutionalAccessPrefs = {
    institutionAllowInteractive: false,
    institutionMethod: 'carsi',
    institutionSchoolId: '',
    institutionEntry: '',
    pythonCommand: '',
  }
  const puts: Array<Partial<InstitutionalAccessPrefs>> = []

  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    const url = String(input)
    const method = init?.method ?? 'GET'
    if (url.includes('/institutions/schools')) {
      const parsed = new URL(url, 'http://127.0.0.1')
      const q = parsed.searchParams.get('q') ?? ''
      const all = [
        { schoolId: '清华大学', entryUrl: 'https://webvpn.tsinghua.edu.cn/' },
        { schoolId: '北京大学', entryUrl: 'https://webvpn.pku.edu.cn/' },
      ]
      const hits = all.filter(item => item.schoolId.includes(q) || item.entryUrl.includes(q))
      return new Response(
        JSON.stringify({
          available: true,
          degraded: false,
          reason: '',
          schools: hits,
          total: hits.length,
          offset: 0,
          nextOffset: -1,
        }),
        { status: 200 },
      )
    }
    if (method === 'GET') return new Response(JSON.stringify({ ...stored }), { status: 200 })
    const patch = JSON.parse(String(init?.body ?? '{}')) as Partial<InstitutionalAccessPrefs>
    puts.push(patch)
    Object.assign(stored, patch)
    return new Response(JSON.stringify({ ...stored }), { status: 200 })
  })

  const onSaved = vi.fn()
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  roots.add(root)
  await act(async () => root.render(createElement(InstitutionalSettingsSection, { real: true, onSaved })))
  await settle()

  const toggle = host.querySelector<HTMLButtonElement>('button[role="switch"][aria-label="允许前台浏览器交互登录"]')!
  expect(toggle).not.toBeNull()
  expect(toggle.getAttribute('aria-checked')).toBe('false')
  await act(async () => toggle.click())
  await settle()
  expect(stored.institutionAllowInteractive).toBe(true)

  // Switch method to WebVPN
  const webvpnRadio = Array.from(host.querySelectorAll<HTMLElement>('[role="radio"]')).find(el =>
    el.textContent?.includes('高校 WebVPN'),
  )!
  expect(webvpnRadio).toBeDefined()
  await act(async () => webvpnRadio.click())
  await settle()
  expect(stored.institutionMethod).toBe('webvpn')

  // Search and pick 清华大学
  const searchInput = host.querySelector<HTMLInputElement>('input[aria-label="检索高校 WebVPN"]')!
  await act(async () => setInputValue(searchInput, '清华'))
  await settle()
  const schoolBtn = host.querySelector<HTMLButtonElement>('[data-slot="institution-school-option"][data-school-id="清华大学"]')!
  expect(schoolBtn).not.toBeNull()
  await act(async () => schoolBtn.click())
  await settle()
  expect(stored.institutionSchoolId).toBe('清华大学')
  expect(host.textContent).toContain('交互已启用 · WebVPN（清华大学）')

  // Switch method to EZproxy and verify client-side URL safety fence + valid save
  const ezproxyRadio = Array.from(host.querySelectorAll<HTMLElement>('[role="radio"]')).find(el =>
    el.textContent?.includes('图书馆 EZproxy'),
  )!
  await act(async () => ezproxyRadio.click())
  await settle()

  const entryInput = host.querySelector<HTMLInputElement>('input[aria-label="图书馆 EZproxy 登录入口"]')!
  const putCountBeforeBad = puts.length
  await act(async () => setInputValue(entryInput, 'http://ezproxy.pku.edu.cn/login?token=leak'))
  await act(async () => {
    entryInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
  })
  await settle()
  expect(puts.length).toBe(putCountBeforeBad)
  expect(host.textContent).toContain('官方 HTTPS 登录入口')

  const freshEntryInput = host.querySelector<HTMLInputElement>('input[aria-label="图书馆 EZproxy 登录入口"]')!
  await act(async () => setInputValue(freshEntryInput, 'https://ezproxy.pku.edu.cn/login'))
  await act(async () => {
    freshEntryInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
  })
  await settle()
  expect(stored.institutionEntry).toBe('https://ezproxy.pku.edu.cn/login')
  expect(onSaved).toHaveBeenCalled()
})

it('shows honest degraded notice when werden-scansci school directory is unavailable', async () => {
  vi.spyOn(globalThis, 'fetch').mockImplementation(async input => {
    const url = String(input)
    if (url.includes('/institutions/schools')) {
      return new Response(
        JSON.stringify({ available: false, degraded: true, reason: 'SCANSCI_UNAVAILABLE', schools: [], total: 0, offset: 0, nextOffset: -1 }),
        { status: 200 },
      )
    }
    return new Response(JSON.stringify({ institutionAllowInteractive: true, institutionMethod: 'webvpn' }), { status: 200 })
  })

  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  roots.add(root)
  await act(async () => root.render(createElement(InstitutionalSettingsSection, { real: true })))
  await settle()
  expect(host.textContent).toContain('当前未启用 werden-scansci 子插件')
})

it('renders a separate session authentication badge from GET institutions/status alongside the policy switch', async () => {
  vi.spyOn(globalThis, 'fetch').mockImplementation(async input => {
    const url = String(input)
    if (url.includes('/institutions/status')) {
      return new Response(
        JSON.stringify({
          available: true,
          session: {
            authenticated: false,
            method: 'webvpn',
            schoolId: '清华大学',
            entryUrl: null,
            savedAt: null,
            lastVerifiedAt: null,
            detectedBrowser: null,
            loginState: 'cancelled',
            cookieCount: 0,
            lastErrorCode: 'LOGIN_CANCELLED',
            lastErrorSummary: '用户取消了登录',
          },
        }),
        { status: 200 },
      )
    }
    return new Response(JSON.stringify({ institutionAllowInteractive: false, institutionMethod: 'carsi' }), { status: 200 })
  })

  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  roots.add(root)
  await act(async () => root.render(createElement(InstitutionalSettingsSection, { real: true })))
  await settle()

  const badge = host.querySelector('[data-slot="institution-session-badge"]')
  expect(badge?.textContent).toContain('上次登录已取消 · 未认证')
})

it('offers a reauthentication action after a failed session and starts the same institutional login route', async () => {
  const loginCalls: unknown[] = []
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    const url = String(input)
    const method = init?.method ?? 'GET'
    if (url.includes('/institutions/status')) {
      if (loginCalls.length) {
        expect(url).toContain('method=carsi')
        return Response.json({ session: { authenticated: true, loginState: 'authenticated' } })
      }
      return new Response(JSON.stringify({
        available: true,
        session: { authenticated: false, method: 'carsi', schoolId: null, entryUrl: 'https://www.carsi.edu.cn/', loginState: 'failed', cookieCount: 0 },
      }), { status: 200 })
    }
    if (url.includes('/institutions/login')) {
      loginCalls.push(JSON.parse(String(init?.body ?? '{}')))
      return new Response(JSON.stringify({
        session: { authenticated: false, method: 'carsi', loginState: 'waiting_user' },
      }), { status: 200 })
    }
    if (method === 'GET') return new Response(JSON.stringify({ institutionAllowInteractive: true, institutionMethod: 'carsi' }), { status: 200 })
    return new Response(JSON.stringify({ institutionAllowInteractive: true, institutionMethod: 'carsi' }), { status: 200 })
  })

  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  roots.add(root)
  await act(async () => root.render(createElement(InstitutionalSettingsSection, { real: true })))
  await settle()

  const button = host.querySelector<HTMLButtonElement>('[data-slot="institution-reauthenticate"]')
  expect(button?.textContent).toContain('打开授权浏览器')
  await act(async () => button?.click())
  await settle()
  expect(loginCalls).toHaveLength(1)
  expect(loginCalls[0]).toMatchObject({ method: 'carsi', wait: false })
  expect(button?.disabled).toBe(true)
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 1600)) })
  expect(host.textContent).toContain('机构会话已重新认证')
})

it('recommends CARSI jAccount when searching 上海交通大学 under WebVPN and switches method in one click', async () => {
  const stored: InstitutionalAccessPrefs = {
    institutionAllowInteractive: true,
    institutionMethod: 'webvpn',
    institutionSchoolId: '',
    institutionEntry: '',
    pythonCommand: '',
  }
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    const url = String(input)
    const method = init?.method ?? 'GET'
    if (url.includes('/institutions/schools')) {
      return new Response(
        JSON.stringify({
          available: true,
          degraded: false,
          reason: '',
          schools: [{ schoolId: '上海交通大学医学院', entryUrl: 'https://webvpn.shsmu.edu.cn/' }],
          total: 1,
          offset: 0,
          nextOffset: -1,
        }),
        { status: 200 },
      )
    }
    if (method === 'GET') return new Response(JSON.stringify({ ...stored }), { status: 200 })
    const patch = JSON.parse(String(init?.body ?? '{}')) as Partial<InstitutionalAccessPrefs>
    Object.assign(stored, patch)
    return new Response(JSON.stringify({ ...stored }), { status: 200 })
  })

  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  roots.add(root)
  await act(async () => root.render(createElement(InstitutionalSettingsSection, { real: true })))
  await settle()

  const searchInput = host.querySelector<HTMLInputElement>('input[aria-label="检索高校 WebVPN"]')!
  await act(async () => setInputValue(searchInput, '上海交通大学'))
  await settle()

  const card = host.querySelector<HTMLElement>('[data-slot="institution-carsi-recommendation"][data-school-name="上海交通大学"]')
  expect(card).not.toBeNull()
  expect(card?.textContent).toContain('jAccount')
  const switchBtn = host.querySelector<HTMLButtonElement>('[data-slot="institution-switch-carsi"]')!
  await act(async () => switchBtn.click())
  await settle()
  expect(stored.institutionMethod).toBe('carsi')
  expect(host.textContent).toContain('https://www.carsi.edu.cn/')
})

it('portals one-click school download onto needs-fulltext rows and leaves zero DOM residue on unmount', async () => {
  const tableWrap = document.createElement('div')
  tableWrap.setAttribute('data-slot', 'research-library')
  tableWrap.setAttribute('data-view', 'papers')
  tableWrap.innerHTML = `
    <table><tbody>
      <tr data-slot="research-library-paper-row">
        <td><button data-slot="research-library-paper">3D Gaussian Splatting Paywalled Survey</button></td>
        <td><span>待补全文</span></td>
      </tr>
      <tr data-slot="research-library-paper-row">
        <td><button data-slot="research-library-paper">Open Access 3DGS Paper</button></td>
        <td><span>已就绪</span></td>
      </tr>
    </tbody></table>
  `
  document.body.append(tableWrap)

  const onRequestSchoolDownload = vi.fn()
  const mount = document.createElement('div')
  document.body.append(mount)
  const root = createRoot(mount)
  roots.add(root)
  const papers = [
    { id: 'p-paywall', title: '3D Gaussian Splatting Paywalled Survey', authors: 'Alice', venue: 'ACM TOG', year: 2024, stage: 'needs-fulltext' as const },
    { id: 'p-ready', title: 'Open Access 3DGS Paper', authors: 'Bob', venue: 'CVPR', year: 2024, stage: 'ready' as const },
  ]
  await act(async () =>
    root.render(createElement(PaperLibrarySchoolAccessEnhancer, { rootContainer: tableWrap, papers, onRequestSchoolDownload })),
  )
  await settle()

  const btns = tableWrap.querySelectorAll<HTMLButtonElement>('[data-slot="paper-school-download-btn"]')
  expect(btns).toHaveLength(1)
  expect(btns[0]?.getAttribute('data-paper-id')).toBe('p-paywall')
  await act(async () => btns[0]!.click())
  expect(onRequestSchoolDownload).toHaveBeenCalledWith(papers[0])

  act(() => root.unmount())
  roots.delete(root)
  expect(tableWrap.querySelectorAll('[data-slot="paper-school-download-portal"]')).toHaveLength(0)
})
