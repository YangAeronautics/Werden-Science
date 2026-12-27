// @vitest-environment jsdom
import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { ForumShell } from '../src/client/forum/forum-shell.tsx'
import { createForumSocialSlots } from '../src/client/forum/forum-social.tsx'
import { ForumNotifications, notificationCopy } from '../src/client/forum/forum-notifications.tsx'
import { ForumFlagDialog } from '../src/client/forum/forum-flag-dialog.tsx'
import { ForumProfile } from '../src/client/forum/forum-profile.tsx'
import { ForumUserCard } from '../src/client/forum/forum-usercard.tsx'
import type {
  ForumFixture,
  ForumNotificationDto,
  ForumUserDto,
} from '../src/client/forum/forum-types.ts'
import { makeForumFixture, makeGuestFixture } from './fixtures/forum-sample.ts'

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
})

async function mount(element: React.ReactElement): Promise<void> {
  await act(async () => {
    root.render(element)
  })
}

async function flush(): Promise<void> {
  await act(async () => {
    await new Promise(resolve => setTimeout(resolve, 0))
  })
}

function q(selector: string): HTMLElement | null {
  return container.querySelector(selector) as HTMLElement | null
}

function all(selector: string): HTMLElement[] {
  return Array.from(container.querySelectorAll(selector)) as HTMLElement[]
}

async function click(element: HTMLElement | null | undefined): Promise<void> {
  expect(element, 'element to click').not.toBeNull()
  await act(async () => {
    element!.click()
  })
}

async function typeInto(element: HTMLTextAreaElement | HTMLInputElement | null, text: string): Promise<void> {
  expect(element, 'field to type into').not.toBeNull()
  const prototype = element instanceof HTMLTextAreaElement ? window.HTMLTextAreaElement.prototype : window.HTMLInputElement.prototype
  const setter = Object.getOwnPropertyDescriptor(prototype, 'value')?.set
  expect(setter).toBeDefined()
  await act(async () => {
    setter!.call(element, text)
    element!.dispatchEvent(new Event('input', { bubbles: true }))
  })
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
}

interface StubCall {
  readonly url: string
  readonly method: string
  readonly body: unknown
}

function stubFetch(handler: (url: string, method: string, body: unknown) => Response | Promise<Response>): StubCall[] {
  const calls: StubCall[] = []
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input)
    const method = init?.method ?? 'GET'
    const body = typeof init?.body === 'string' && init.body !== '' ? (JSON.parse(init.body) as unknown) : undefined
    calls.push({ url, method, body })
    return await handler(url, method, body)
  }))
  return calls
}

const adminUser: ForumUserDto = {
  id: 15,
  username: 'werden-admin',
  displayName: 'Werden 团队',
  avatarUrl: null,
  slug: 'werden-admin',
  joinTime: '2026-12-20T00:00:00Z',
  commentCount: 8,
  discussionCount: 8,
  usesDefaultAvatar: true,
}

/** Fixture whose discussion 24 posts can be liked (F1's sample keeps canLike=false). */
function likeableFixture(): ForumFixture {
  const base = makeForumFixture()
  const detail = base.details![24]!
  return {
    ...base,
    id: 'fixture-social',
    details: {
      ...base.details,
      24: { ...detail, posts: detail.posts.map(post => ({ ...post, canLike: true })) },
    },
  }
}

function notification(overrides: Partial<ForumNotificationDto> & { id: string }): ForumNotificationDto {
  return {
    contentType: 'postLiked',
    content: { discussionId: 24 },
    createdAt: '2026-12-26T05:00:00Z',
    isRead: false,
    fromUser: adminUser,
    subjectType: 'posts',
    subjectId: '43',
    ...overrides,
  }
}

describe('createForumSocialSlots + ForumShell (F3 slots)', () => {
  it('returns the four social slots and wires bell, like and flag actions into the shell', async () => {
    const social = createForumSocialSlots()
    expect(Object.keys(social).sort()).toEqual(['HeaderNotifications', 'PostActions', 'Profile', 'UserCard'])

    const calls = stubFetch((url, method, body) => {
      if (url.includes('/forum/notifications')) return jsonResponse({ items: [], page: { offset: 0, limit: 20, total: 0 } })
      if (url.endsWith('/forum/posts/43/like') && method === 'POST') {
        expect(body).toEqual({ liked: true })
        const post = likeableFixture().details![24]!.posts[0]!
        return jsonResponse({ post: { ...post, liked: true, likesCount: 1, likers: [adminUser] } })
      }
      if (url.endsWith('/forum/posts/43/flag') && method === 'POST') {
        return jsonResponse({ flagged: true })
      }
      return jsonResponse({ code: 'FORUM_NOT_FOUND', message: 'not found' }, 404)
    })

    await mount(React.createElement(ForumShell, { fixture: likeableFixture(), social, now: () => Date.parse('2026-12-27T04:00:00Z') }))
    await flush()
    expect(q('[data-slot="forum-header-notifications"]')).not.toBeNull()
    expect(q('[data-slot="forum-notifications-badge"]')?.getAttribute('data-count')).toBe('0')

    await click(q('[data-discussion-id="24"] a.forum-card-link'))
    const like = q('[data-slot="forum-post-like"]')
    expect(like).not.toBeNull()
    expect(like!.getAttribute('data-liked')).toBe('false')
    expect(like!.getAttribute('aria-pressed')).toBe('false')
    await click(like)
    await flush()
    expect(q('[data-slot="forum-post-like"]')?.getAttribute('data-liked')).toBe('true')
    expect(q('[data-slot="forum-post-like"]')?.getAttribute('aria-pressed')).toBe('true')
    expect(q('[data-slot="forum-post-like-count"]')?.textContent).toBe('1')
    expect(q('[data-slot="forum-post-likers"]')?.textContent).toContain('Werden 团队 赞过')
    expect(calls.some(call => call.url.endsWith('/forum/posts/43/like') && call.method === 'POST')).toBe(true)

    // Flag: open the dialog from the post action bar, validate, submit.
    await click(q('[data-slot="forum-post-flag"]'))
    expect(q('[data-slot="forum-flag-dialog"]')).not.toBeNull()
    expect(all('[data-slot="forum-flag-reason"]')).toHaveLength(4)
    await click(q('[data-slot="forum-flag-submit"]'))
    expect(q('[data-slot="forum-flag-error"]')?.textContent).toBe('请选择举报原因')
    await click(all('[data-slot="forum-flag-reason"]')[3]!)
    await click(q('[data-slot="forum-flag-submit"]'))
    expect(q('[data-slot="forum-flag-error"]')?.textContent).toBe('请填写举报说明')
    await typeInto(q('[data-slot="forum-flag-detail"]') as HTMLTextAreaElement | null, '  重复广告  ')
    await click(q('[data-slot="forum-flag-submit"]'))
    await flush()
    expect(q('[data-slot="forum-flag-success"]')).not.toBeNull()
    const flagCall = calls.find(call => call.url.endsWith('/forum/posts/43/flag'))
    expect(flagCall?.body).toEqual({ type: 'other', reasonDetail: '重复广告' })
    await click(all('[data-slot="forum-flag-dialog"] button').find(button => button.textContent === '完成') ?? null)
    expect(q('[data-slot="forum-flag-dialog"]')).toBeNull()
    expect(q('[data-post-id="43"] [data-slot="forum-post-flagged"]')?.textContent).toBe('已举报')
    expect(q('[data-post-id="43"] [data-slot="forum-post-flag"]')).toBeNull()
    // Other posts keep their own flag entry.
    expect(q('[data-post-id="44"] [data-slot="forum-post-flag"]')).not.toBeNull()
  })

  it('sends guests to the login guide instead of writing and never shows the bell', async () => {
    stubFetch(() => jsonResponse({ code: 'FORUM_OFFLINE', message: 'offline' }, 503))
    await mount(React.createElement(ForumShell, {
      fixture: { ...makeGuestFixture(), id: 'fixture-social-guest', details: likeableFixture().details },
      social: createForumSocialSlots(),
      now: () => Date.parse('2026-12-27T04:00:00Z'),
    }))
    await flush()
    expect(q('[data-slot="forum-header-notifications"]')).toBeNull()
    await click(q('[data-discussion-id="24"] a.forum-card-link'))
    expect(q('[data-slot="forum-post-like"]')).not.toBeNull()
    expect(q('[data-slot="forum-post-flag"]')).toBeNull()
    await click(q('[data-slot="forum-post-like"]'))
    expect(q('[data-slot="forum-login-guide"]')).not.toBeNull()
  })
})

describe('ForumLikeButton — failure rollback', () => {
  it('rolls back the optimistic count when the bridge rejects the like', async () => {
    stubFetch(() => jsonResponse({ code: 'FORUM_FORBIDDEN', message: 'no' }, 403))
    const post = likeableFixture().details![24]!.posts[0]!
    // Render the real slot through a tiny host so the same styles/anchors apply.
    const PostActions = createForumSocialSlots().PostActions!
    await mount(React.createElement(PostActions, {
      post,
      discussion: likeableFixture().discussions[0]!,
      authenticated: true,
      onRequireLogin: () => {},
    }))
    expect(q('[data-slot="forum-post-like"]')?.getAttribute('data-liked')).toBe('false')
    await click(q('[data-slot="forum-post-like"]'))
    await flush()
    expect(q('[data-slot="forum-post-like"]')?.getAttribute('data-liked')).toBe('false')
    expect(q('[data-slot="forum-post-like-count"]')?.textContent).toBe('0')
    expect(q('.forum-like-error')?.textContent).toBe('没有权限执行该操作')
  })
})

describe('ForumNotifications', () => {
  it('derives the unread badge, marks one/all read, opens a discussion and clears', async () => {
    let items: ForumNotificationDto[] = [
      notification({ id: '101' }),
      notification({ id: '102', contentType: 'newPost', isRead: true, createdAt: '2026-12-25T05:00:00Z' }),
      notification({ id: '103', contentType: 'mysteryType', isRead: true, fromUser: null, subjectType: null, subjectId: null }),
    ]
    const calls = stubFetch((url, method) => {
      if (url.includes('/forum/notifications?') && method === 'GET') {
        return jsonResponse({ items, page: { offset: 0, limit: 20, total: items.length } })
      }
      if (url.endsWith('/forum/notifications/101/read') && method === 'POST') {
        items = items.map(item => item.id === '101' ? { ...item, isRead: true } : item)
        return jsonResponse({ ok: true })
      }
      if (url.endsWith('/forum/notifications/read') && method === 'POST') {
        items = items.map(item => ({ ...item, isRead: true }))
        return jsonResponse({ ok: true })
      }
      if (url.endsWith('/forum/notifications') && method === 'DELETE') {
        items = []
        return jsonResponse({ ok: true })
      }
      return jsonResponse({ code: 'FORUM_NOT_FOUND', message: 'not found' }, 404)
    })

    const openDiscussion = vi.fn()
    await mount(React.createElement(ForumNotifications, {
      authenticated: true,
      onRequireLogin: () => {},
      onOpenDiscussion: openDiscussion,
    }))
    await flush()
    expect(q('[data-slot="forum-notifications-badge"]')?.getAttribute('data-count')).toBe('1')
    expect(q('[data-slot="forum-header-notifications"]')?.getAttribute('aria-label')).toBe('通知，1 条未读')

    await click(q('[data-slot="forum-header-notifications"]'))
    await flush()
    expect(q('[data-slot="forum-notifications-dropdown"]')).not.toBeNull()
    const rows = all('[data-slot="forum-notification-item"]')
    expect(rows.map(row => row.getAttribute('data-notification-id'))).toEqual(['101', '102', '103'])
    expect(rows[0]!.getAttribute('data-read')).toBe('false')
    expect(rows[0]!.textContent).toContain('Werden 团队 赞了你的帖子')
    expect(rows[1]!.textContent).toContain('Werden 团队 回复了你的讨论')
    expect(rows[2]!.textContent).toContain('有新通知')

    await click(rows[0])
    await flush()
    expect(calls.some(call => call.url.endsWith('/forum/notifications/101/read') && call.method === 'POST')).toBe(true)
    expect(openDiscussion).toHaveBeenCalledWith(24)
    expect(q('[data-slot="forum-notifications-dropdown"]')).toBeNull()
    expect(q('[data-slot="forum-notifications-badge"]')?.getAttribute('data-count')).toBe('0')

    // Reopen (refreshes) → mark all read → clear.
    await click(q('[data-slot="forum-header-notifications"]'))
    await flush()
    expect(q('[data-slot="forum-notifications-mark-all"]')).not.toBeNull()
    expect((q('[data-slot="forum-notifications-mark-all"]') as HTMLButtonElement).disabled).toBe(true)
    await click(q('[data-slot="forum-notifications-clear"]'))
    await flush()
    expect(calls.some(call => call.url.endsWith('/forum/notifications') && call.method === 'DELETE')).toBe(true)
    expect(q('[data-slot="forum-notifications-empty"]')).not.toBeNull()
  })

  it('marks all as read and shows an error state with retry', async () => {
    let items: ForumNotificationDto[] = [notification({ id: '101' }), notification({ id: '102' })]
    let failNext = false
    stubFetch((url, method) => {
      if (url.includes('/forum/notifications?') && method === 'GET') {
        if (failNext) {
          failNext = false
          return jsonResponse({ code: 'FORUM_UPSTREAM_ERROR', message: 'down' }, 502)
        }
        return jsonResponse({ items, page: { offset: 0, limit: 20, total: items.length } })
      }
      if (url.endsWith('/forum/notifications/read') && method === 'POST') {
        items = items.map(item => ({ ...item, isRead: true }))
        return jsonResponse({ ok: true })
      }
      return jsonResponse({ code: 'FORUM_NOT_FOUND', message: 'not found' }, 404)
    })
    await mount(React.createElement(ForumNotifications, { authenticated: true, onRequireLogin: () => {} }))
    await flush()
    expect(q('[data-slot="forum-notifications-badge"]')?.getAttribute('data-count')).toBe('2')

    await click(q('[data-slot="forum-header-notifications"]'))
    await flush()
    await click(q('[data-slot="forum-notifications-mark-all"]'))
    await flush()
    expect(q('[data-slot="forum-notifications-badge"]')?.getAttribute('data-count')).toBe('0')
    expect(all('[data-slot="forum-notification-item"]').every(row => row.getAttribute('data-read') === 'true')).toBe(true)

    await click(q('[data-slot="forum-header-notifications"]'))
    expect(q('[data-slot="forum-notifications-dropdown"]')).toBeNull()
    failNext = true
    await click(q('[data-slot="forum-header-notifications"]'))
    await flush()
    expect(q('.forum-notifications-error')?.textContent).toContain('论坛服务暂时不可用')
    expect(q('.forum-notifications-error button')?.textContent).toBe('重试')
  })

  it('renders nothing for guests and maps unknown notification types to generic copy', async () => {
    await mount(React.createElement(ForumNotifications, { authenticated: false, onRequireLogin: () => {} }))
    expect(container.innerHTML).toBe('')
    expect(notificationCopy(notification({ id: '9', contentType: 'neverSeen', fromUser: null }))).toBe('有新通知')
    expect(notificationCopy(notification({ id: '10', contentType: 'postMentioned' }))).toBe('Werden 团队 在回复中提到了你')
  })
})

describe('ForumFlagDialog', () => {
  it('submits the mapped flag payload and shows confirmation', async () => {
    const calls = stubFetch((url, method) => {
      if (url.endsWith('/forum/posts/43/flag') && method === 'POST') return jsonResponse({ flagged: true })
      return jsonResponse({ code: 'FORUM_NOT_FOUND', message: 'not found' }, 404)
    })
    const onClose = vi.fn()
    const onSubmitted = vi.fn()
    await mount(React.createElement(ForumFlagDialog, { postId: 43, onClose, onSubmitted }))
    expect(q('[data-slot="forum-flag-dialog"]')?.getAttribute('role')).toBe('dialog')
    await click(all('[data-slot="forum-flag-reason"]')[0]!)
    await click(q('[data-slot="forum-flag-submit"]'))
    await flush()
    expect(calls[0]?.body).toEqual({ type: 'spam' })
    expect(onSubmitted).toHaveBeenCalledTimes(1)
    expect(q('[data-slot="forum-flag-success"]')).not.toBeNull()
    await click(all('[data-slot="forum-flag-dialog"] button').find(button => button.textContent === '完成') ?? null)
    expect(onClose).toHaveBeenCalled()
  })

  it('shows the bridge error and keeps the dialog open on failure; cancel closes', async () => {
    stubFetch(() => jsonResponse({ code: 'FORUM_FORBIDDEN', message: 'no' }, 403))
    const onClose = vi.fn()
    await mount(React.createElement(ForumFlagDialog, { postId: 43, onClose }))
    await click(all('[data-slot="forum-flag-reason"]')[1]!)
    await click(q('[data-slot="forum-flag-submit"]'))
    await flush()
    expect(q('[data-slot="forum-flag-error"]')?.textContent).toBe('没有权限执行该操作')
    expect(q('[data-slot="forum-flag-success"]')).toBeNull()
    await click(all('[data-slot="forum-flag-dialog"] button').find(button => button.textContent === '取消') ?? null)
    expect(onClose).toHaveBeenCalled()
  })
})

describe('ForumProfile', () => {
  it('renders the profile header/stats/activity and opens the discussion from a post title', async () => {
    const member = makeForumFixture().bootstrap.user!
    const user: ForumUserDto = { ...member, joinTime: '2026-12-01T00:00:00Z', commentCount: 2, discussionCount: 1 }
    const post = likeableFixture().details![24]!.posts[2]!
    const calls = stubFetch(url => {
      if (url.endsWith('/forum/users/7')) return jsonResponse({ user })
      if (url.includes('/forum/users/7/posts')) {
        return jsonResponse({
          items: [{ ...post, discussion: { id: 24, title: 'Werden Science v0.2.0 已发布' } }],
          page: { offset: 0, limit: 20, total: 1 },
        })
      }
      return jsonResponse({ code: 'FORUM_NOT_FOUND', message: 'not found' }, 404)
    })
    const onBack = vi.fn()
    const onOpenDiscussion = vi.fn()
    await mount(React.createElement(ForumProfile, {
      userId: 7,
      onBack,
      authenticated: true,
      onRequireLogin: () => {},
      onOpenDiscussion,
    }))
    await flush()
    expect(q('[data-slot="forum-profile"]')).not.toBeNull()
    for (const slot of ['forum-profile-header', 'forum-profile-avatar', 'forum-profile-name', 'forum-profile-username', 'forum-profile-joined', 'forum-profile-stats', 'forum-profile-activity', 'forum-profile-post']) {
      expect(q(`[data-slot="${slot}"]`), slot).not.toBeNull()
    }
    expect(q('[data-slot="forum-profile-name"]')?.textContent).toBe('林溪')
    expect(q('[data-slot="forum-profile-username"]')?.textContent).toBe('@linxi')
    expect(q('[data-slot="forum-profile-joined"]')?.textContent).toContain('2026-12-01')
    expect(all('[data-slot="forum-profile-stat"]').map(el => el.getAttribute('data-stat'))).toEqual(['discussions', 'posts'])
    expect(q('[data-slot="forum-profile-stat"][data-stat="discussions"]')?.textContent).toContain('1')
    expect(q('[data-slot="forum-profile-stat"][data-stat="posts"]')?.textContent).toContain('2')
    expect(q('[data-slot="forum-profile-post"]')?.getAttribute('data-post-id')).toBe(String(post.id))
    expect(q('[data-slot="forum-profile-post"]')?.textContent).not.toContain('<p>')
    expect(calls.some(call => call.url.includes('/forum/users/7/posts'))).toBe(true)

    await click(q('.forum-profile-post-title'))
    expect(onOpenDiscussion).toHaveBeenCalledWith(24)
    await click(q('[data-slot="forum-profile-back"]'))
    expect(onBack).toHaveBeenCalled()
  })

  it('shows an error with retry when the profile cannot be read', async () => {
    stubFetch(() => jsonResponse({ code: 'FORUM_NOT_FOUND', message: 'gone' }, 404))
    await mount(React.createElement(ForumProfile, { userId: 99, onBack: () => {}, authenticated: false, onRequireLogin: () => {} }))
    await flush()
    expect(q('[data-slot="forum-profile-error"]')?.textContent).toContain('内容不存在或已被删除')
    expect(q('[data-slot="forum-profile-error"] button')?.textContent).toContain('重试')
  })
})

describe('ForumUserCard', () => {
  const user: ForumUserDto = { ...adminUser }

  it('opens on click, shows profile facts and navigates via the optional profile action', async () => {
    const onOpenProfile = vi.fn()
    await mount(React.createElement(ForumUserCard, { user, onOpenProfile }, React.createElement('span', null, 'Werden 团队')))
    expect(q('[data-slot="forum-usercard"]')).toBeNull()
    await click(q('.forum-usercard-trigger'))
    expect(q('[data-slot="forum-usercard"]')).not.toBeNull()
    expect(q('[data-slot="forum-usercard-name"]')?.textContent).toBe('Werden 团队')
    expect(q('[data-slot="forum-usercard-username"]')?.textContent).toBe('@werden-admin')
    expect(q('[data-slot="forum-usercard-joined"]')?.textContent).toContain('2026-12-20')
    await click(q('[data-slot="forum-usercard-open-profile"]'))
    expect(onOpenProfile).toHaveBeenCalledWith(15)
    expect(q('[data-slot="forum-usercard"]')).toBeNull()
  })

  it('hides the profile action without a handler and closes on outside pointer-down', async () => {
    await mount(React.createElement(ForumUserCard, { user }, React.createElement('span', null, 'Werden 团队')))
    await click(q('.forum-usercard-trigger'))
    expect(q('[data-slot="forum-usercard"]')).not.toBeNull()
    expect(q('[data-slot="forum-usercard-open-profile"]')).toBeNull()
    await act(async () => {
      document.body.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))
    })
    expect(q('[data-slot="forum-usercard"]')).toBeNull()
  })
})
