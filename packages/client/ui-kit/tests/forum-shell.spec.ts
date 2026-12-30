// @vitest-environment jsdom
import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { ForumShell, ForumUnavailable } from '../src/client/forum/forum-shell.tsx'
import { ForumEntry } from '../src/client/forum/forum-entry.tsx'
import { forumErrorMessage, forumHttp, isForumClientError } from '../src/client/forum/forum-http.ts'
import { createForumSocialSlots, type ForumSocialSlots } from '../src/client/forum/forum-social.tsx'
import type { ForumFixture } from '../src/client/forum/forum-types.ts'
import { FIXED_NOW, forumTags, makeForumFixture, makeGuestFixture } from './fixtures/forum-sample.ts'

let container: HTMLDivElement
let root: Root

beforeAll(() => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
})

beforeEach(() => {
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
})

afterEach(() => {
  act(() => {
    root.unmount()
  })
  container.remove()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

async function mount(element: React.ReactElement): Promise<void> {
  await act(async () => {
    root.render(element)
  })
}

async function mountFixture(fixture: ForumFixture, extra: Record<string, unknown> = {}): Promise<void> {
  await mount(React.createElement(ForumShell, { fixture, now: () => FIXED_NOW, ...extra }))
}

function q(selector: string): HTMLElement | null {
  return container.querySelector(selector) as HTMLElement | null
}

function all(selector: string): HTMLElement[] {
  return Array.from(container.querySelectorAll(selector)) as HTMLElement[]
}

async function click(element: HTMLElement | null): Promise<void> {
  expect(element, 'element to click').not.toBeNull()
  await act(async () => {
    element!.click()
  })
}

function slotValues(): string[] {
  return all('[data-slot]').map(element => element.getAttribute('data-slot') ?? '')
}

describe('ForumShell (fixture replay) — F1 read-only shell', () => {
  it('renders the six-entry shell anchors and list state for a signed-in reader', async () => {
    await mountFixture(makeForumFixture())
    const shell = q('[data-slot="forum-shell"]')
    expect(shell).not.toBeNull()
    expect(shell!.getAttribute('data-werden-ui')).toBe('')
    expect(shell!.getAttribute('data-forum-state')).toBe('ready')
    expect(shell!.getAttribute('data-forum-fixture')).toBe('fixture-20261227')
    expect(shell!.getAttribute('data-forum-theme')).toBe('workbench')

    expect(q('[data-slot="forum-screen"]')!.getAttribute('data-screen')).toBe('list')
    for (const slot of ['forum-header', 'forum-header-brand', 'forum-header-search', 'forum-header-actions', 'forum-header-user', 'forum-welcome', 'forum-toolbar', 'forum-sort', 'forum-mark-all-read', 'forum-sidebar', 'forum-new-discussion', 'forum-tag-nav', 'forum-discussion-list', 'forum-discussion-card', 'forum-load-more']) {
      if (slot === 'forum-load-more') continue
      expect(slotValues(), slot).toContain(slot)
    }
    expect(q('[data-slot="forum-header-login"]')).toBeNull()
    expect(q('[data-slot="forum-welcome-title"]')?.textContent ?? q('[data-slot="forum-welcome"]')!.textContent).toContain('欢迎来到 Werden Science 社区')

    // Sort: -lastPostedAt puts discussion 23 (08:00) before 24 (05:00).
    const sortButtons = all('[data-slot="forum-sort"] button')
    expect(sortButtons.map(button => button.textContent)).toEqual(['最新回复', '最新发布', '最多回复'])
    expect(sortButtons[0]!.getAttribute('data-active')).toBe('true')

    const cards = all('[data-slot="forum-discussion-card"]')
    expect(cards.map(card => card.getAttribute('data-discussion-id'))).toEqual(['23', '24', '21'])

    // Unread / read state for the signed-in reader.
    const card24 = q('[data-discussion-id="24"]')!
    expect(card24.getAttribute('data-unread')).toBe('true')
    expect(card24.getAttribute('data-read')).toBe('false')
    expect(card24.querySelector('[data-slot="forum-card-avatar"]')).not.toBeNull()
    expect(card24.querySelector('[data-slot="forum-card-title"]')?.textContent).toBe('Werden Science v0.2.0 已发布')
    expect(card24.querySelector('[data-slot="forum-card-stats"]')?.textContent).toContain('2')
    expect(card24.querySelectorAll('[data-slot="forum-card-tags"] .forum-tag-label')).toHaveLength(2)
    expect(card24.querySelector('[data-slot="forum-badge-sticky"]')).not.toBeNull()
    const card21 = q('[data-discussion-id="21"]')!
    expect(card21.getAttribute('data-unread')).toBe('false')
    expect(card21.getAttribute('data-read')).toBe('true')
    expect(card21.querySelector('[data-slot="forum-badge-locked"]')).not.toBeNull()
    const card23 = q('[data-discussion-id="23"]')!
    expect(card23.getAttribute('data-unread')).toBe('true')

    // Tag navigation: all + 2 primary + separator + 1 secondary.
    const navItems = all('[data-slot="forum-tag-nav-item"]')
    expect(navItems.map(item => item.getAttribute('data-tag-id'))).toEqual(['all', '1', '8', '7'])
    expect(navItems[0]!.getAttribute('data-active')).toBe('true')
    expect(navItems[2]!.getAttribute('style')).toContain('--forum-tag-color')
    expect(q('.forum-tag-nav-separator')).not.toBeNull()
    expect(slotValues().filter(slot => slot === 'forum-discussion-card')).toHaveLength(3)
  })

  it('opens a detail with sanitized content, emoji, code text and the read divider', async () => {
    await mountFixture(makeForumFixture())
    await click(q('[data-discussion-id="24"] a.forum-card-link'))
    expect(q('[data-slot="forum-screen"]')!.getAttribute('data-screen')).toBe('detail')
    expect(q('[data-slot="forum-discussion-hero"]')).not.toBeNull()
    expect(q('[data-slot="forum-hero-title"]')?.textContent).toBe('Werden Science v0.2.0 已发布')
    expect(all('[data-slot="forum-hero-tags"] .forum-hero-tag')).toHaveLength(2)

    const posts = all('[data-slot="forum-post"]')
    expect(posts.map(post => post.getAttribute('data-post-number'))).toEqual(['1', '2', '3'])
    expect(posts[0]!.getAttribute('data-post-id')).toBe('43')

    const prose = posts[0]!.querySelector('[data-slot="forum-post-body"]')!
    expect(prose.querySelectorAll('script')).toHaveLength(0)
    expect(prose.innerHTML).not.toContain('hljs-loader')
    const emoji = prose.querySelector('img.emoji')
    expect(emoji?.getAttribute('src')).toContain('cdn.jsdelivr.net/gh/jdecked/twemoji@16.0.1/assets/svg/1f600.svg')
    expect(prose.textContent).toContain('原图链接：evil.example')
    expect(prose.querySelector('img[src*="evil.example"]')).toBeNull()
    expect(prose.querySelector('pre > code')?.textContent).toBe('echo "hello forum"')
    expect(posts[1]!.querySelector('[data-slot="forum-post-meta"]')?.textContent).toContain('已编辑')
    expect(posts[1]!.querySelector('a.post-mention')?.getAttribute('href')).toBe('https://community.werdenai.com/u/linxi')

    // Divider sits right after the post the reader last read (post 1).
    const dividers = all('[data-slot="forum-read-divider"]')
    expect(dividers).toHaveLength(1)
    expect(dividers[0]!.textContent).toBe('已读到这里')
    const stream = q('[data-slot="forum-post-stream"]')!
    const children = Array.from(stream.children)
    const dividerIndex = children.findIndex(child => child.querySelector('[data-slot="forum-read-divider"]') !== null)
    expect(children[dividerIndex - 1]?.querySelector('[data-post-number="1"]')).not.toBeNull()

    // Reading to the end marks the discussion read locally; going back reflects it on the card.
    await click(q('[data-slot="forum-hero-meta"] .forum-text-button'))
    expect(q('[data-slot="forum-screen"]')!.getAttribute('data-screen')).toBe('list')
    const card24 = q('[data-discussion-id="24"]')!
    expect(card24.getAttribute('data-unread')).toBe('false')
    expect(card24.getAttribute('data-read')).toBe('true')
    // Discussion 23 is still unread, so "全部已读" stays available.
    expect(q('[data-slot="forum-mark-all-read"]')).not.toBeNull()
    await click(q('[data-slot="forum-mark-all-read"]'))
    expect(q('[data-slot="forum-mark-all-read"]')).toBeNull()
    expect(q('[data-discussion-id="23"]')!.getAttribute('data-unread')).toBe('false')
  })

  it('gives guests the login guide instead of write affordances, and login calls the host handler', async () => {
    const onLogin = vi.fn()
    await mountFixture(makeGuestFixture(), { onLogin })
    expect(q('[data-slot="forum-header-user"]')).toBeNull()
    expect(q('[data-slot="forum-header-login"]')).not.toBeNull()
    for (const card of all('[data-slot="forum-discussion-card"]')) {
      expect(card.getAttribute('data-unread')).toBe('false')
      expect(card.getAttribute('data-read')).toBe('false')
    }
    expect(q('[data-slot="forum-mark-all-read"]')).toBeNull()

    await click(q('[data-slot="forum-new-discussion"]'))
    expect(q('[data-slot="forum-screen"]')!.getAttribute('data-screen')).toBe('login-guide')
    expect(q('[data-slot="forum-login-guide"]')).not.toBeNull()
    expect(container.textContent).toContain('登录科研账号即可参与')
    expect(container.textContent).not.toContain('注册')
    expect(container.textContent).not.toContain('密码')
    await click(q('[data-slot="forum-login-guide-confirm"]'))
    expect(onLogin).toHaveBeenCalledTimes(1)

    // Closing returns to the list; the header login button calls the host directly.
    const closeButton = all('[data-slot="forum-login-guide"] button').find(button => button.textContent === '关闭') ?? null
    await click(closeButton)
    expect(q('[data-slot="forum-screen"]')!.getAttribute('data-screen')).toBe('list')
    await click(q('[data-slot="forum-header-login"]'))
    expect(onLogin).toHaveBeenCalledTimes(2)
  })

  it('shows the host registration entry in the guest guide only when registration is enabled', async () => {
    const onLogin = vi.fn()
    const onRegister = vi.fn()
    const open = vi.spyOn(window, 'open').mockImplementation(() => null)

    await mountFixture(makeGuestFixture(), { onLogin, onRegister, registrationEnabled: true })
    await click(q('[data-slot="forum-new-discussion"]'))
    const register = q('[data-slot="forum-login-guide-register"]')
    expect(register).not.toBeNull()
    expect(register!.textContent).toContain('注册科研账号')
    // The guide stays honest: email registration + verification, no future-promise copy.
    expect(container.textContent).toContain('邮箱注册与验证')
    expect(container.textContent).not.toContain('即将上线')
    expect(q('[data-slot="forum-login-guide-phone"]')).toBeNull()
    await click(register)
    // Registration is a host PKCE flow: the guide calls the host handler and opens no static URL itself.
    expect(onRegister).toHaveBeenCalledTimes(1)
    expect(open).not.toHaveBeenCalled()

    // Disabled capability: no entry and no registration promise, even if a handler is passed.
    await act(async () => { root.unmount() })
    root = createRoot(container)
    await mountFixture(makeGuestFixture(), { onLogin, onRegister })
    await click(q('[data-slot="forum-new-discussion"]'))
    expect(q('[data-slot="forum-login-guide-register"]')).toBeNull()
    expect(container.textContent).not.toContain('注册科研账号')
    await act(async () => { root.unmount() })
    root = createRoot(container)
    await mountFixture(makeGuestFixture(), { onLogin, onRegister, registrationEnabled: false })
    await click(q('[data-slot="forum-new-discussion"]'))
    expect(q('[data-slot="forum-login-guide-register"]')).toBeNull()

    // Enabled capability without a host handler: no dead button, only a guidance sentence.
    await act(async () => { root.unmount() })
    root = createRoot(container)
    await mountFixture(makeGuestFixture(), { onLogin, registrationEnabled: true })
    await click(q('[data-slot="forum-new-discussion"]'))
    expect(q('[data-slot="forum-login-guide-register"]')).toBeNull()
    expect(container.textContent).toContain('请在科研智能体主界面注册科研账号')
  })

  it('keeps the phone-code entry hidden unless enabled, then renders it disabled without promising copy', async () => {
    const onLogin = vi.fn()
    await mountFixture(makeGuestFixture(), { onLogin })
    await click(q('[data-slot="forum-new-discussion"]'))
    expect(q('[data-slot="forum-login-guide-phone-slot"]')).toBeNull()
    expect(q('[data-slot="forum-login-guide-phone"]')).toBeNull()

    await act(async () => { root.unmount() })
    root = createRoot(container)
    await mountFixture(makeGuestFixture(), { onLogin, phoneVerificationEnabled: true })
    await click(q('[data-slot="forum-new-discussion"]'))
    const phone = q('[data-slot="forum-login-guide-phone"]') as HTMLButtonElement | null
    expect(phone).not.toBeNull()
    expect(phone!.disabled).toBe(true)
    expect(phone!.getAttribute('aria-disabled')).toBe('true')
    expect(phone!.textContent).toContain('手机验证码注册/登录')
    const slot = q('[data-slot="forum-login-guide-phone-slot"]')
    expect(slot!.textContent).toContain('当前仅支持邮箱注册与验证')
    expect(container.textContent).not.toContain('即将上线')
  })

  it('supports tag filtering, the tags page, sorting and search over the fixture', async () => {
    await mountFixture(makeForumFixture())

    // Sort by most replies → 23 (3), 24 (2), 21 (0).
    await click(all('[data-slot="forum-sort"] button')[2]!)
    expect(all('[data-slot="forum-discussion-card"]').map(card => card.getAttribute('data-discussion-id'))).toEqual(['23', '24', '21'])

    // Tag filter: announcements → only 24.
    await click(all('[data-slot="forum-tag-nav-item"]')[1]!)
    expect(all('[data-slot="forum-discussion-card"]').map(card => card.getAttribute('data-discussion-id'))).toEqual(['24'])
    expect(q('[data-slot="forum-tag-hero"]')?.textContent).toContain('官方公告')
    expect(q('[data-slot="forum-welcome"]')).toBeNull()
    expect(q('[data-slot="forum-tag-nav-item"][data-tag-id="1"]')?.getAttribute('data-active')).toBe('true')

    // Tags page.
    await click(q('[data-slot="forum-tags-link"]'))
    expect(q('[data-slot="forum-screen"]')!.getAttribute('data-screen')).toBe('tags')
    expect(q('[data-slot="forum-tags-page"]')).not.toBeNull()
    const tiles = all('[data-slot="forum-tag-tile"]')
    expect(tiles.map(tile => tile.getAttribute('data-tag-id'))).toEqual(['1', '8'])
    expect(tiles[1]!.querySelector('[data-slot="forum-tag-tile-desc"]')?.textContent).toContain('使用文档')
    await click(tiles[1]!.querySelector('.forum-tag-tile-head'))
    expect(q('[data-slot="forum-screen"]')!.getAttribute('data-screen')).toBe('list')
    expect(all('[data-slot="forum-discussion-card"]').map(card => card.getAttribute('data-discussion-id'))).toEqual(['23', '24', '21'])

    // Back to all, then search.
    await click(all('[data-slot="forum-tag-nav-item"]')[0]!)
    const input = q('[data-slot="forum-header-search"] input[type="search"]') as HTMLInputElement | null
    expect(input).not.toBeNull()
    const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')?.set
    expect(setter).toBeDefined()
    await act(async () => {
      setter!.call(input, '检索')
      input!.dispatchEvent(new Event('input', { bubbles: true }))
    })
    await act(async () => {
      input!.form!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
    })
    expect(q('[data-slot="forum-tag-hero"]')?.textContent).toContain('搜索：检索')
    expect(all('[data-slot="forum-discussion-card"]').map(card => card.getAttribute('data-discussion-id'))).toEqual(['23'])
  })

  it('renders empty and error states for empty fixtures and missing details', async () => {
    const emptyFixture = makeForumFixture({ id: 'fixture-empty', discussions: [], details: {} })
    await mountFixture(emptyFixture)
    expect(q('[data-slot="forum-shell"]')!.getAttribute('data-forum-state')).toBe('empty')
    expect(q('[data-slot="forum-empty"]')).not.toBeNull()

    const noDetails = makeForumFixture({ id: 'fixture-nodetail', details: {} })
    await mountFixture(noDetails)
    await click(q('[data-discussion-id="24"] a.forum-card-link'))
    expect(q('[data-slot="forum-error"]')).not.toBeNull()
    expect(q('[data-slot="forum-error"]')!.getAttribute('data-code')).toBe('FORUM_NOT_FOUND')
    expect(q('[data-slot="forum-shell"]')!.getAttribute('data-forum-state')).toBe('error')
  })

  it('renders F3 social slots when provided and the unavailable fallback', async () => {
    const social: ForumSocialSlots = {
      HeaderNotifications: ({ authenticated }) => React.createElement('span', { 'data-testid': 'notify-slot' }, authenticated ? '铃铛' : 'guest'),
      PostActions: ({ post }) => React.createElement('button', { 'data-testid': 'like-slot' }, `赞 ${post.likesCount}`),
    }
    await mountFixture(makeForumFixture(), { social })
    expect(q('[data-testid="notify-slot"]')?.textContent).toBe('铃铛')
    await click(q('[data-discussion-id="24"] a.forum-card-link'))
    expect(q('[data-slot="forum-post-actions"] [data-testid="like-slot"]')).not.toBeNull()
    expect(all('[data-slot="forum-post-actions"]')).toHaveLength(3)

    // F3 fills the social slots; the shell itself stays read-only until they are injected.
    expect(Object.keys(createForumSocialSlots()).sort()).toEqual(['HeaderNotifications', 'PostActions', 'Profile', 'UserCard'])

    await mount(React.createElement(ForumUnavailable))
    expect(q('[data-slot="forum-unavailable"]')).not.toBeNull()
    expect(container.textContent).toContain('社区论坛暂未开放')
  })

  it('forwards shell navigation into the social slots (notification → discussion, UserCard → profile)', async () => {
    const social: ForumSocialSlots = {
      HeaderNotifications: ({ onOpenDiscussion }) => React.createElement('button', {
        'data-testid': 'open-from-notification',
        onClick: () => onOpenDiscussion?.(24),
      }, 'notification'),
      UserCard: ({ user, onOpenProfile, children }) => React.createElement('span', { 'data-testid': 'usercard-slot', 'data-user': user.id }, children, React.createElement('button', { 'data-testid': 'open-profile', onClick: () => onOpenProfile?.(15) }, 'profile')),
    }
    await mountFixture(makeForumFixture(), { social })
    expect(q('[data-slot="forum-header-actions"] [data-testid="open-from-notification"]')).not.toBeNull()
    await click(q('[data-testid="open-from-notification"]'))
    expect(q('[data-slot="forum-screen"]')?.getAttribute('data-screen')).toBe('detail')
    expect(q('[data-slot="forum-hero-title"]')?.textContent).toBe('Werden Science v0.2.0 已发布')
    expect(all('[data-testid="usercard-slot"]').length).toBeGreaterThan(0)
    await click(q('[data-testid="usercard-slot"] [data-testid="open-profile"]'))
    expect(q('[data-slot="forum-screen"]')?.getAttribute('data-screen')).toBe('profile')
    expect(container.textContent).toContain('用户资料页暂未启用')
  })

  it('keeps the frozen F1 anchor contract unique where it must be', async () => {
    await mountFixture(makeForumFixture())
    for (const slot of ['forum-shell', 'forum-header', 'forum-welcome', 'forum-toolbar', 'forum-sort', 'forum-sidebar', 'forum-tag-nav', 'forum-discussion-list']) {
      expect(all(`[data-slot="${slot}"]`), slot).toHaveLength(1)
    }
    expect(all('[data-slot="forum-discussion-card"]')).toHaveLength(3)
    expect(all('[data-slot="forum-tag-nav-item"]')).toHaveLength(4)
    expect(all('[data-slot="forum-discussion-list"] [data-discussion-id]').map(el => el.getAttribute('data-discussion-id'))).toEqual(['23', '24', '21'])
    // Frozen tag vocabulary is present in the fixture.
    expect(forumTags.map(tag => tag.slug)).toEqual(['announcements', 'docs', 'solved'])
  })
})

describe('ForumEntry — workbench forumView adapter', () => {
  it('probes forum/bootstrap once, then renders the shell with live bridge data', async () => {
    const bootstrap = {
      ...makeForumFixture().bootstrap,
      authenticated: false,
      user: null,
    }
    const fetchStub = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      const body = (value: unknown): Response => new Response(JSON.stringify(value), { status: 200, headers: { 'content-type': 'application/json' } })
      if (url.endsWith('/forum/bootstrap')) return body(bootstrap)
      if (url.endsWith('/forum/tags')) return body({ items: [] })
      if (url.includes('/forum/discussions?')) return body({ items: [], page: { offset: 0, limit: 20, next: null, prev: null, total: 0 } })
      return new Response(JSON.stringify({ code: 'FORUM_ROUTE_NOT_FOUND' }), { status: 404, headers: { 'content-type': 'application/json' } })
    })
    vi.stubGlobal('fetch', fetchStub)
    await mount(React.createElement(ForumEntry, { now: () => FIXED_NOW }))
    // The probe resolves, then the shell boots with its own bootstrap/tags/list fetches.
    await act(async () => {
      await new Promise(resolve => setTimeout(resolve, 30))
    })
    expect(q('[data-slot="forum-shell"]')).not.toBeNull()
    expect(q('[data-slot="forum-shell"]')?.getAttribute('data-forum-state')).toBe('empty')
    // Embedded inside workbench root: inherit workbench [data-werden-ui] tokens instead of nesting a duplicate root.
    expect(q('[data-slot="forum-shell"]')?.hasAttribute('data-werden-ui')).toBe(false)
    // The host sidebar already shows the Werden Science brand; the embedded forum header must not duplicate it.
    expect(q('[data-slot="forum-header-brand"]')).toBeNull()
    expect(q('[data-slot="forum-header-search"]')).not.toBeNull()
    expect(q('[data-slot="forum-header-actions"]')).not.toBeNull()
    expect(q('[data-slot="forum-header-login"]')).not.toBeNull()
    expect(fetchStub.mock.calls.filter(call => String(call[0]).endsWith('/forum/bootstrap'))).toHaveLength(2)
  })

  it('refreshes the forum session on window focus after the system-browser login and closes the guest guide', async () => {
    const baseBoot = makeForumFixture().bootstrap
    const guestBoot = { ...baseBoot, authenticated: false, user: null }
    let authenticated = false
    const fetchStub = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      const body = (value: unknown): Response => new Response(JSON.stringify(value), { status: 200, headers: { 'content-type': 'application/json' } })
      if (url.endsWith('/forum/bootstrap')) return body(authenticated ? baseBoot : guestBoot)
      if (url.endsWith('/forum/tags')) return body({ items: [] })
      if (url.includes('/forum/discussions?')) return body({ items: [], page: { offset: 0, limit: 20, next: null, prev: null, total: 0 } })
      return new Response(JSON.stringify({ code: 'FORUM_ROUTE_NOT_FOUND' }), { status: 404, headers: { 'content-type': 'application/json' } })
    })
    vi.stubGlobal('fetch', fetchStub)
    const onLogin = vi.fn()
    await mount(React.createElement(ForumShell, { now: () => FIXED_NOW, onLogin }))
    await act(async () => {
      await new Promise(resolve => setTimeout(resolve, 30))
    })
    // A guest write action opens the login guide instead of the composer.
    await click(q('[data-slot="forum-new-discussion"]'))
    expect(q('[data-slot="forum-screen"]')!.getAttribute('data-screen')).toBe('login-guide')
    const before = fetchStub.mock.calls.filter(call => String(call[0]).endsWith('/forum/bootstrap')).length

    // The OIDC login completes in the system browser; returning to the window re-bootstraps the forum session.
    authenticated = true
    await act(async () => {
      window.dispatchEvent(new Event('focus'))
      await new Promise(resolve => setTimeout(resolve, 30))
    })
    expect(fetchStub.mock.calls.filter(call => String(call[0]).endsWith('/forum/bootstrap')).length).toBeGreaterThan(before)
    expect(q('[data-slot="forum-login-guide"]')).toBeNull()
    expect(q('[data-slot="forum-screen"]')!.getAttribute('data-screen')).toBe('list')
    expect(q('[data-slot="forum-header-user"]')).not.toBeNull()
  })

  it('renders the quiet unavailable card with retry when the bridge probe fails', async () => {
    const fetchStub = vi.fn(async () => {
      throw new TypeError('Failed to fetch')
    })
    vi.stubGlobal('fetch', fetchStub)
    await mount(React.createElement(ForumEntry, {}))
    await act(async () => {
      await new Promise(resolve => setTimeout(resolve, 20))
    })
    expect(q('[data-slot="forum-unavailable"]')).not.toBeNull()
    expect(container.textContent).toContain('社区论坛暂未开放')
    expect(fetchStub).toHaveBeenCalledTimes(1)
    // Retry re-probes once (and still fails quietly).
    await click(all('[data-slot="forum-unavailable"] button')[0] ?? null)
    await act(async () => {
      await new Promise(resolve => setTimeout(resolve, 20))
    })
    expect(fetchStub).toHaveBeenCalledTimes(2)
    expect(q('[data-slot="forum-unavailable"]')).not.toBeNull()
  })
})

describe('forumHttp — bridge client mapping', () => {
  it('calls the owner-only bridge route and passes through JSON', async () => {
    const fetchStub = vi.fn(async () => new Response(JSON.stringify({ enabled: true, apiBase: '/werden/api/forum', authenticated: false, user: null, welcome: null, rules: null, guestNotice: null, logoUrl: null, logoDarkModeUrl: null }), { status: 200, headers: { 'content-type': 'application/json' } }))
    vi.stubGlobal('fetch', fetchStub)
    const bootstrap = await forumHttp.bootstrap()
    expect(bootstrap.enabled).toBe(true)
    expect(fetchStub).toHaveBeenCalledTimes(1)
    expect(String((fetchStub.mock.calls[0] as unknown[])[0])).toBe('/werden/api/forum/bootstrap')
  })

  it('maps 429 + Retry-After into a ForumClientError with Chinese copy', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ code: 'FORUM_RATE_LIMITED', message: 'Please wait.' }), { status: 429, headers: { 'content-type': 'application/json', 'retry-after': '7' } })))
    let caught: unknown
    try {
      await forumHttp.reply(24, { content: 'too fast' })
    } catch (error) {
      caught = error
    }
    expect(isForumClientError(caught)).toBe(true)
    expect(caught).toMatchObject({ code: 'FORUM_RATE_LIMITED', status: 429, retryAfterSeconds: 7 })
    expect(forumErrorMessage(caught)).toBe('操作太频繁，请 7 秒后再试')
    expect(forumErrorMessage({ code: 'FORUM_NOT_FOUND', status: 404, message: 'x' })).toBe('内容不存在或已被删除')
    expect(forumErrorMessage({ code: 'FORUM_FORBIDDEN', status: 403, message: 'x' })).toBe('没有权限执行该操作')
    expect(forumErrorMessage(new Error('failed to fetch'))).toBe('网络已断开，请检查网络后重试')
  })

  it('wraps a network failure as FORUM_OFFLINE and never includes a token-like field', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => {
      throw new TypeError('Failed to fetch')
    }))
    let caught: unknown
    try {
      await forumHttp.discussions({ limit: 20 })
    } catch (error) {
      caught = error
    }
    expect(isForumClientError(caught)).toBe(true)
    expect(caught).toMatchObject({ code: 'FORUM_OFFLINE', status: 0 })
    expect(forumErrorMessage(caught)).toBe('网络已断开，请检查网络后重试')
    expect(JSON.stringify(caught)).not.toMatch(/token|keycloak|flarum/i)
  })
})
