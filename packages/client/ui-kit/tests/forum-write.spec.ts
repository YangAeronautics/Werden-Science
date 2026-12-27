// @vitest-environment jsdom
import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { ForumShell } from '../src/client/forum/forum-shell.tsx'
import type {
  ForumBootstrapDto,
  ForumDiscussionDetailDto,
  ForumDiscussionDto,
  ForumPostDto,
  ForumTagDto,
  ForumUserDto,
} from '../src/client/forum/forum-types.ts'
import { FIXED_NOW, forumTags, restrictedForumTags } from './fixtures/forum-sample.ts'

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

const member: ForumUserDto = { id: 7, username: 'linxi', displayName: '林溪', avatarUrl: null }
const admin: ForumUserDto = { id: 15, username: 'werden-admin', displayName: 'Werden 团队', avatarUrl: null }

interface Call { readonly method: string; readonly path: string; readonly body: unknown }

function json(status: number, body: unknown, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } })
}

function makeBootstrap(): ForumBootstrapDto {
  return {
    enabled: true,
    apiBase: '/werden/api/forum',
    authenticated: true,
    user: member,
    welcome: { title: '欢迎来到 Werden Science 社区', message: '共建科研人真正需要的智能体。' },
    rules: {
      minPrimaryTags: 1, maxPrimaryTags: 1, minSecondaryTags: 0, maxSecondaryTags: 3, searchMinLength: 3,
      displayNameDriver: 'nickname', allowUsernameMentionFormat: true, canSearchUsers: true, canStartDiscussion: true,
    },
    guestNotice: '登录科研账号即可参与。',
    logoUrl: null,
    logoDarkModeUrl: null,
  }
}

function post(overrides: Partial<ForumPostDto> & { id: number; number: number }): ForumPostDto {
  return {
    contentType: 'comment',
    contentHtml: '<p>正文</p>',
    rawContent: '正文',
    createdAt: '2026-12-26T05:00:00Z',
    editedAt: null,
    canEdit: false,
    canDelete: false,
    canHide: false,
    author: member,
    isHidden: false,
    isApproved: true,
    canLike: true,
    canFlag: true,
    canApprove: false,
    mentionedByCount: 0,
    renderFailed: false,
    likesCount: 0,
    liked: false,
    likers: [],
    flagged: false,
    ...overrides,
  }
}

function discussion(overrides: Partial<ForumDiscussionDto> & { id: number; title: string }): ForumDiscussionDto {
  return {
    slug: `d-${overrides.id}`,
    commentCount: 1,
    participantCount: 1,
    createdAt: '2026-12-26T01:00:00Z',
    lastPostedAt: '2026-12-26T05:00:00Z',
    lastPostNumber: 2,
    author: member,
    tags: [forumTags[0]!],
    canReply: true,
    canRename: true,
    canDelete: true,
    canHide: false,
    isSticky: false,
    isLocked: false,
    isApproved: true,
    canTag: true,
    excerpt: '摘要',
    subscription: null,
    lastReadPostNumber: 2,
    lastReadAt: null,
    ...overrides,
  }
}

interface BridgeState {
  calls: Call[]
  tags: ForumTagDto[]
  discussion: ForumDiscussionDto
  posts: ForumPostDto[]
  rateLimitReply: boolean
}

function makeBridge(): { state: BridgeState; fetchImpl: typeof fetch } {
  const state: BridgeState = {
    calls: [],
    tags: forumTags.slice(),
    discussion: discussion({ id: 30, title: '已有讨论' }),
    posts: [
      post({ id: 43, number: 1, author: member, canEdit: true, canDelete: false, rawContent: 'old raw content', contentHtml: '<p>old raw content</p>' }),
      post({ id: 44, number: 2, author: member, canEdit: false, canDelete: true, rawContent: null, contentHtml: '<p>reply body</p>' }),
    ],
    rateLimitReply: false,
  }

  const detail = (): ForumDiscussionDetailDto => ({
    discussion: state.discussion,
    posts: state.posts,
    postsPage: { next: null },
  })

  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = new URL(String(input), 'https://app.test')
    const method = init?.method ?? 'GET'
    const path = url.pathname.replace('/werden/api/forum', '') + url.search
    const body = typeof init?.body === 'string' && init.body !== '' ? (JSON.parse(init.body) as unknown) : undefined
    state.calls.push({ method, path, body })

    if (method === 'GET' && path === '/bootstrap') return json(200, makeBootstrap())
    if (method === 'GET' && path === '/tags') return json(200, { items: state.tags })
    if (method === 'GET' && path.startsWith('/discussions?')) {
      return json(200, { items: [state.discussion], page: { offset: 0, limit: 20, next: null, prev: null, total: 1 } })
    }
    if (method === 'POST' && path === '/discussions') {
      const payload = body as { title: string; content: string; tagIds: number[] }
      state.discussion = discussion({ id: 31, title: payload.title, tags: [forumTags[0]!], canReply: true, canRename: true, canDelete: true, lastReadPostNumber: null, lastPostNumber: 1, commentCount: 0 })
      state.posts = [post({ id: 47, number: 1, author: member, canEdit: true, canDelete: true, rawContent: payload.content, contentHtml: `<p>${payload.content}</p>` })]
      return json(201, { discussion: state.discussion })
    }
    if (method === 'GET' && (path === '/discussions/31' || path === '/discussions/30')) return json(200, detail())
    if (method === 'POST' && /^\/discussions\/\d+\/read$/.test(path)) return json(200, { ok: true, discussion: state.discussion })
    if (method === 'POST' && /^\/discussions\/\d+\/posts$/.test(path)) {
      if (state.rateLimitReply) {
        return json(429, { code: 'FORUM_RATE_LIMITED', message: 'Please wait before posting again.', retryAfterSeconds: 5, status: 429 }, { 'retry-after': '5' })
      }
      const payload = body as { content: string }
      const next = post({ id: 48, number: state.posts.length + 1, author: member, rawContent: payload.content, contentHtml: `<p>${payload.content}</p>` })
      state.posts = [...state.posts, next]
      return json(201, { post: next })
    }
    const editMatch = /^\/posts\/(\d+)$/.exec(path)
    if (method === 'PATCH' && editMatch !== null) {
      const id = Number(editMatch[1])
      const payload = body as { content: string }
      let updated: ForumPostDto | undefined
      state.posts = state.posts.map(item => {
        if (item.id !== id) return item
        updated = { ...item, rawContent: payload.content, contentHtml: `<p>${payload.content}</p>`, editedAt: '2026-12-27T00:00:00Z' }
        return updated
      })
      return updated === undefined ? json(404, { code: 'FORUM_NOT_FOUND' }) : json(200, { post: updated })
    }
    if (method === 'DELETE' && editMatch !== null) {
      const id = Number(editMatch[1])
      state.posts = state.posts.map(item => item.id === id ? { ...item, isHidden: true, contentHtml: null } : item)
      return json(200, { ok: true })
    }
    if (method === 'DELETE' && /^\/discussions\/\d+$/.test(path)) return json(200, { ok: true })
    const discussionEditMatch = /^\/discussions\/(\d+)$/.exec(path)
    if (method === 'PATCH' && discussionEditMatch !== null) {
      const patch = body as { title?: string; tagIds?: number[]; subscription?: 'follow' | 'ignore' | null }
      const next = { ...state.discussion }
      if (typeof patch.title === 'string') next.title = patch.title
      if (Array.isArray(patch.tagIds)) next.tags = state.tags.filter(tag => patch.tagIds!.includes(tag.id))
      if ('subscription' in patch) next.subscription = patch.subscription ?? null
      state.discussion = next
      return json(200, { discussion: next })
    }
    return json(404, { code: 'FORUM_ROUTE_NOT_FOUND' })
  }) as typeof fetch

  return { state, fetchImpl }
}

async function flush(ms = 25): Promise<void> {
  await act(async () => {
    await new Promise(resolve => setTimeout(resolve, ms))
  })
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

async function typeInto(element: HTMLElement | null, value: string): Promise<void> {
  expect(element, 'input to type into').not.toBeNull()
  const proto = element instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype
  const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set
  await act(async () => {
    setter!.call(element, value)
    element!.dispatchEvent(new Event('input', { bubbles: true }))
  })
}

async function mountShell(prepare?: (state: BridgeState) => void): Promise<BridgeState> {
  const bridge = makeBridge()
  prepare?.(bridge.state)
  vi.stubGlobal('fetch', bridge.fetchImpl)
  await act(async () => {
    root.render(React.createElement(ForumShell, { now: () => FIXED_NOW }))
  })
  await flush()
  return bridge.state
}

describe('ForumShell live write flows (bridge stubbed)', () => {
  it('creates a discussion, replies, edits, deletes a post and deletes the discussion', async () => {
    const state = await mountShell()
    expect(q('[data-slot="forum-shell"]')?.getAttribute('data-forum-state')).toBe('ready')
    expect(all('[data-slot="forum-discussion-card"]').map(card => card.getAttribute('data-discussion-id'))).toEqual(['30'])

    // New discussion.
    await click(q('[data-slot="forum-new-discussion"]'))
    expect(q('[data-slot="forum-composer"]')?.getAttribute('data-mode')).toBe('new')
    await typeInto(q('[data-slot="forum-composer-title"]'), '新讨论标题')
    await click(q('[data-slot="forum-tag-picker-item"][data-tag-id="1"]'))
    await typeInto(q('[data-slot="forum-composer-body"]'), '第一段正文')
    await click(q('[data-slot="forum-composer-submit"]'))
    await flush()
    const createCall = state.calls.find(call => call.method === 'POST' && call.path === '/discussions')
    expect(createCall?.body).toEqual({ title: '新讨论标题', content: '第一段正文', tagIds: [1] })
    expect(q('[data-slot="forum-screen"]')?.getAttribute('data-screen')).toBe('detail')
    expect(q('[data-slot="forum-hero-title"]')?.textContent).toBe('新讨论标题')
    expect(q('[data-slot="forum-composer"]')).toBeNull()

    // Reply from the bottom CTA.
    await click(q('[data-slot="forum-reply-open"]'))
    expect(q('[data-slot="forum-composer"]')?.getAttribute('data-mode')).toBe('reply')
    await typeInto(q('[data-slot="forum-composer-body"]'), '回复内容')
    await click(q('[data-slot="forum-composer-submit"]'))
    await flush()
    expect(state.calls.find(call => call.method === 'POST' && call.path === '/discussions/31/posts')?.body).toEqual({ content: '回复内容' })
    expect(q('[data-slot="forum-composer"]')).toBeNull()
    expect(all('[data-slot="forum-post"]').length).toBe(2)

    // Edit the first post (prefilled with rawContent).
    await click(all('[data-slot="forum-post-edit"]')[0]!)
    expect(q('[data-slot="forum-composer"]')?.getAttribute('data-mode')).toBe('edit-post')
    const editBody = q('[data-slot="forum-composer-body"]') as HTMLTextAreaElement | null
    expect(editBody?.value).toBe('第一段正文')
    await typeInto(editBody, '编辑后的正文')
    await click(q('[data-slot="forum-composer-submit"]'))
    await flush()
    expect(state.calls.map(call => `${call.method} ${call.path}`)).toContain('PATCH /posts/47')
    expect(state.calls.find(call => call.method === 'PATCH' && call.path === '/posts/47')?.body).toEqual({ content: '编辑后的正文' })
    expect(q('[data-slot="forum-composer"]')).toBeNull()

    // Delete a post via the confirm dialog (post 48 is the newest reply and can be deleted).
    const deleteButtons = all('[data-slot="forum-post-delete"]')
    expect(deleteButtons.length).toBeGreaterThan(0)
    await click(deleteButtons[0]!)
    expect(q('[data-slot="forum-confirm-dialog"]')).not.toBeNull()
    await click(all('[data-slot="forum-confirm-dialog"] button')[1]!)
    await flush()
    expect(state.calls.some(call => call.method === 'DELETE' && call.path.startsWith('/posts/'))).toBe(true)
    expect(q('[data-slot="forum-confirm-dialog"]')).toBeNull()

    // Delete the discussion → confirm → back to the list.
    await click(q('[data-slot="forum-delete-discussion"]'))
    expect(q('[data-slot="forum-confirm-dialog"]')?.textContent).toContain('删除这篇讨论？')
    await click(all('[data-slot="forum-confirm-dialog"] button')[1]!)
    await flush()
    expect(state.calls.find(call => call.method === 'DELETE' && call.path === '/discussions/31')).toBeDefined()
    expect(q('[data-slot="forum-screen"]')?.getAttribute('data-screen')).toBe('list')
  })

  it('toggles follow / ignore via PATCH /discussions/:id and reflects it in the hero state', async () => {
    const state = await mountShell()
    await click(q('[data-slot="forum-discussion-card"] a.forum-card-link'))
    await flush()
    expect(q('[data-slot="forum-subscription-toggle"]')?.getAttribute('data-state')).toBe('none')

    await click(q('[data-slot="forum-subscription-toggle"] [data-subscription="follow"]'))
    await flush()
    expect(state.calls.find(call => call.method === 'PATCH' && call.path === '/discussions/30')?.body).toEqual({ subscription: 'follow' })
    expect(q('[data-slot="forum-subscription-toggle"]')?.getAttribute('data-state')).toBe('follow')

    await click(q('[data-slot="forum-subscription-toggle"] [data-subscription="none"]'))
    await flush()
    expect(state.calls.filter(call => call.method === 'PATCH' && call.path === '/discussions/30').map(call => call.body)).toEqual([
      { subscription: 'follow' },
      { subscription: null },
    ])
    expect(q('[data-slot="forum-subscription-toggle"]')?.getAttribute('data-state')).toBe('none')

    await click(q('[data-slot="forum-subscription-toggle"] [data-subscription="ignore"]'))
    await flush()
    expect(q('[data-slot="forum-subscription-toggle"]')?.getAttribute('data-state')).toBe('ignore')
  })

  it('keeps the reply draft and shows the countdown when the bridge answers 429', async () => {
    const state = await mountShell()
    state.rateLimitReply = true
    await click(q('[data-slot="forum-discussion-card"] a.forum-card-link'))
    await flush()
    await click(q('[data-slot="forum-reply-open"]'))
    await typeInto(q('[data-slot="forum-composer-body"]'), '太快发出的回复')
    await click(q('[data-slot="forum-composer-submit"]'))
    await flush()
    expect(q('.forum-composer-error')?.textContent).toBe('操作太频繁，请 5 秒后再试')
    const submit = q('[data-slot="forum-composer-submit"]') as HTMLButtonElement | null
    expect(submit?.disabled).toBe(true)
    expect(submit?.textContent).toBe('还可发送于 5 秒')
    // Draft is preserved in the still-open composer.
    expect((q('[data-slot="forum-composer-body"]') as HTMLTextAreaElement | null)?.value).toBe('太快发出的回复')
  })

  it('keeps the new-discussion draft in memory when the composer is closed and reopened', async () => {
    const state = await mountShell()
    await click(q('[data-slot="forum-new-discussion"]'))
    await typeInto(q('[data-slot="forum-composer-title"]'), '草稿标题')
    await typeInto(q('[data-slot="forum-composer-body"]'), '草稿正文')
    await click(q('[data-slot="forum-composer-cancel"]'))
    expect(q('[data-slot="forum-composer"]')).toBeNull()
    await click(q('[data-slot="forum-new-discussion"]'))
    expect((q('[data-slot="forum-composer-title"]') as HTMLInputElement | null)?.value).toBe('草稿标题')
    expect((q('[data-slot="forum-composer-body"]') as HTMLTextAreaElement | null)?.value).toBe('草稿正文')
    expect(state.calls.some(call => call.method === 'POST')).toBe(false)
  })

  it('gates the composer and replies by tag permissions (canStartDiscussion / canAddToDiscussion)', async () => {
    const state = await mountShell((bridge) => {
      bridge.tags = restrictedForumTags.slice()
      bridge.discussion = discussion({ id: 30, title: '已有讨论', tags: [restrictedForumTags[0]!] })
    })

    // New-discussion composer: 官方公告 (1) and 学习文档 (8) are disabled with a visible reason.
    await click(q('[data-slot="forum-new-discussion"]'))
    expect(q('[data-slot="forum-composer"]')?.getAttribute('data-mode')).toBe('new')
    const restricted1 = q('[data-slot="forum-tag-picker-item"][data-tag-id="1"]') as HTMLButtonElement | null
    const restricted8 = q('[data-slot="forum-tag-picker-item"][data-tag-id="8"]') as HTMLButtonElement | null
    expect(restricted1?.disabled).toBe(true)
    expect(restricted8?.disabled).toBe(true)
    expect(restricted1?.getAttribute('data-can-start')).toBe('false')
    expect(restricted1?.getAttribute('title')).toContain('仅管理员与版主可发布')
    expect(q('[data-slot="forum-tag-restriction-note"]')?.textContent).toContain('仅管理员与版主可发布')
    expect(q('[data-slot="forum-no-postable-tag"]')?.textContent).toContain('当前没有可发帖的标签')
    expect((q('[data-slot="forum-composer-submit"]') as HTMLButtonElement | null)?.disabled).toBe(true)
    await click(restricted1)
    expect(restricted1?.getAttribute('data-selected')).toBe('false')
    await click(q('[data-slot="forum-composer-cancel"]'))
    expect(q('[data-slot="forum-composer"]')).toBeNull()

    // Detail in a restricted tag: reply buttons are disabled and no reply composer opens.
    await click(q('[data-slot="forum-discussion-card"] a.forum-card-link'))
    await flush()
    const bottomReply = q('[data-slot="forum-reply-open"]') as HTMLButtonElement | null
    expect(bottomReply?.disabled).toBe(true)
    expect(bottomReply?.getAttribute('data-reply-disabled')).toBe('true')
    expect(q('[data-slot="forum-reply-restricted-reason"]')?.textContent).toBe('「官方公告」仅管理员与版主可回复，暂不能回复。')
    const postReply = q('[data-slot="forum-post-reply"]') as HTMLButtonElement | null
    expect(postReply?.disabled).toBe(true)
    expect(postReply?.getAttribute('data-reply-disabled')).toBe('true')
    await click(bottomReply)
    await click(postReply)
    expect(q('[data-slot="forum-composer"]')).toBeNull()
    expect(state.calls.some(call => call.method === 'POST' && /\/posts$/.test(call.path))).toBe(false)
  })
})
