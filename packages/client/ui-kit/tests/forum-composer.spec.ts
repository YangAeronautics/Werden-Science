// @vitest-environment jsdom
import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { ForumComposer, type ForumComposerProps } from '../src/client/forum/forum-composer.tsx'
import { ForumConfirmDialog } from '../src/client/forum/forum-dialog.tsx'
import type { ForumRulesDto, ForumTagDto, ForumUserDto } from '../src/client/forum/forum-types.ts'
import { forumTags, restrictedForumTags } from './fixtures/forum-sample.ts'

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
})

const rules: ForumRulesDto = {
  minPrimaryTags: 1,
  maxPrimaryTags: 1,
  minSecondaryTags: 0,
  maxSecondaryTags: 3,
  searchMinLength: 3,
  displayNameDriver: 'nickname',
  allowUsernameMentionFormat: true,
  canSearchUsers: true,
  canStartDiscussion: true,
}

const extraTags: ForumTagDto[] = [
  ...forumTags,
  { id: 9, name: '开始使用', slug: 'start', color: null, icon: null, isPrimary: false, isHidden: false, discussionCount: 2, description: null, canStartDiscussion: true, canAddToDiscussion: true },
  { id: 10, name: '问题与证据', slug: 'evidence', color: null, icon: null, isPrimary: false, isHidden: false, discussionCount: 2, description: null, canStartDiscussion: true, canAddToDiscussion: true },
  { id: 11, name: '协作与接入', slug: 'ai', color: null, icon: null, isPrimary: false, isHidden: false, discussionCount: 1, description: null, canStartDiscussion: true, canAddToDiscussion: true },
]

function q(selector: string): HTMLElement | null {
  return container.querySelector(selector) as HTMLElement | null
}

function all(selector: string): HTMLElement[] {
  return Array.from(container.querySelectorAll(selector)) as HTMLElement[]
}

async function mount(props: Partial<ForumComposerProps> = {}): Promise<ForumComposerProps> {
  const merged: ForumComposerProps = {
    mode: 'new',
    tags: extraTags,
    rules,
    submitting: false,
    onCancel: vi.fn(),
    onSubmit: vi.fn(),
    ...props,
  }
  await act(async () => {
    root.render(React.createElement(ForumComposer, merged))
  })
  return merged
}

async function click(element: HTMLElement | null): Promise<void> {
  expect(element, 'element to click').not.toBeNull()
  await act(async () => {
    element!.click()
  })
}

async function typeInto(element: HTMLInputElement | HTMLTextAreaElement | null, value: string): Promise<void> {
  expect(element, 'input to type into').not.toBeNull()
  const proto = element instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype
  const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set
  expect(setter).toBeDefined()
  await act(async () => {
    setter!.call(element, value)
    element!.dispatchEvent(new Event('input', { bubbles: true }))
  })
}

describe('ForumComposer', () => {
  it('renders the new-discussion anchors and validates title / primary tag / body', async () => {
    const props = await mount()
    expect(q('[data-slot="forum-composer"]')?.getAttribute('data-mode')).toBe('new')
    for (const slot of ['forum-composer-title', 'forum-composer-tags', 'forum-tag-picker', 'forum-tag-picker-item', 'forum-composer-toolbar', 'forum-composer-body', 'forum-composer-submit', 'forum-composer-cancel']) {
      expect(all(`[data-slot="${slot}"]`), slot).not.toHaveLength(0)
    }
    expect(all('[data-md]').map(el => el.getAttribute('data-md'))).toEqual(['bold', 'italic', 'strike', 'heading', 'link', 'quote', 'code', 'list', 'emoji', 'preview'])

    // Empty title → local error, no submit.
    await click(q('[data-slot="forum-composer-submit"]'))
    expect(container.textContent).toContain('标题需为 3–80 个字符')
    expect(props.onSubmit).not.toHaveBeenCalled()

    // Valid title but no primary tag.
    await typeInto(q('[data-slot="forum-composer-title"]') as HTMLInputElement, '一篇新讨论的标题')
    await click(q('[data-slot="forum-composer-submit"]'))
    expect(container.textContent).toContain('请至少选择 1 个主标签')
    expect(props.onSubmit).not.toHaveBeenCalled()

    // Primary tag is single-select; selecting the other one replaces it.
    const primary1 = q('[data-slot="forum-tag-picker-item"][data-tag-id="1"]')
    const primary8 = q('[data-slot="forum-tag-picker-item"][data-tag-id="8"]')
    await click(primary1)
    expect(primary1!.getAttribute('data-selected')).toBe('true')
    await click(primary8)
    expect(primary8!.getAttribute('data-selected')).toBe('true')
    expect(primary1!.getAttribute('data-selected')).toBe('false')

    // Secondary tags capped at 3.
    for (const id of [7, 9, 10, 11]) await click(q(`[data-slot="forum-tag-picker-item"][data-tag-id="${id}"]`))
    const selectedSecondary = all('[data-slot="forum-tag-picker-item"][data-kind="secondary"][data-selected="true"]')
    expect(selectedSecondary).toHaveLength(3)
    expect(selectedSecondary.map(el => el.getAttribute('data-tag-id'))).toEqual(['7', '9', '10'])

    // Empty body is rejected.
    await click(q('[data-slot="forum-composer-submit"]'))
    expect(container.textContent).toContain('正文不能为空')
    expect(props.onSubmit).not.toHaveBeenCalled()

    await typeInto(q('[data-slot="forum-composer-body"]') as HTMLTextAreaElement, '正文 **内容**')
    await click(q('[data-slot="forum-composer-submit"]'))
    expect(props.onSubmit).toHaveBeenCalledTimes(1)
    expect(props.onSubmit).toHaveBeenCalledWith({
      title: '一篇新讨论的标题',
      content: '正文 **内容**',
      tagIds: [8, 7, 9, 10],
    })
  })

  it('applies Markdown toolbar actions, emoji shortcodes and the sanitized preview', async () => {
    await mount({ mode: 'reply' })
    expect(q('[data-slot="forum-composer-title"]')).toBeNull()
    expect(q('[data-slot="forum-composer-tags"]')).toBeNull()

    const body = q('[data-slot="forum-composer-body"]') as HTMLTextAreaElement
    await click(q('[data-md="bold"]'))
    expect(body.value).toContain('**')
    await typeInto(body, '**加粗** 与 `code`\n<script>alert(1)</script>')
    await click(q('[data-md="preview"]'))
    const preview = q('[data-slot="forum-composer-preview"]')
    expect(preview).not.toBeNull()
    expect(preview!.innerHTML).toContain('<strong>加粗</strong>')
    expect(preview!.innerHTML).not.toContain('<script')
    expect(preview!.innerHTML).not.toContain('alert(1)')
    // Toggle back to editing (the textarea remounts).
    await click(q('[data-md="preview"]'))
    const body2 = q('[data-slot="forum-composer-body"]') as HTMLTextAreaElement
    expect(body2).not.toBeNull()

    // Emoji picker inserts the Flarum shortcode.
    await click(q('[data-md="emoji"]'))
    expect(q('[data-slot="forum-emoji-picker"]')).not.toBeNull()
    expect(all('[data-slot="forum-emoji-item"]').length).toBeGreaterThan(20)
    await click(q('[data-slot="forum-emoji-item"][data-shortcode="smile"]'))
    expect(body2.value).toContain(':smile:')
    expect(q('[data-slot="forum-emoji-picker"]')).toBeNull()

    // Quote / list prefix the line.
    await typeInto(body2, '引用内容')
    await click(q('[data-md="quote"]'))
    expect(body2.value).toBe('> 引用内容')
  })

  it('suggests users for @mentions and inserts @"Display Name"', async () => {
    const user: ForumUserDto = { id: 7, username: 'linxi', displayName: '林溪', avatarUrl: null }
    const onSearchUsers = vi.fn(async () => [user])
    await mount({ mode: 'reply', onSearchUsers })
    const body = q('[data-slot="forum-composer-body"]') as HTMLTextAreaElement
    await typeInto(body, '你好 @li')
    await act(async () => {
      await new Promise(resolve => setTimeout(resolve, 320))
    })
    expect(onSearchUsers).toHaveBeenCalledWith('li')
    expect(q('[data-slot="forum-mention-suggest"]')).not.toBeNull()
    expect(all('[data-slot="forum-mention-suggest-item"]')).toHaveLength(1)
    await click(q('[data-slot="forum-mention-suggest-item"][data-user-id="7"]'))
    expect(body.value).toBe('你好 @"林溪" ')
    expect(q('[data-slot="forum-mention-suggest"]')).toBeNull()
  })

  it('shows bridge errors and disables submit during a cooldown countdown', async () => {
    await mount({ mode: 'reply', error: '操作太频繁，请 7 秒后再试', cooldownSeconds: 7 })
    expect(q('.forum-composer-error')?.textContent).toBe('操作太频繁，请 7 秒后再试')
    const submit = q('[data-slot="forum-composer-submit"]') as HTMLButtonElement
    expect(submit.disabled).toBe(true)
    expect(submit.textContent).toBe('还可发送于 7 秒')
  })

  it('supports edit-discussion (title + tags only) and edit-post (body prefilled)', async () => {
    const props = await mount({
      mode: 'edit-discussion',
      initialTitle: '旧标题',
      initialTagIds: [1],
    })
    expect(q('[data-slot="forum-composer-body"]')).toBeNull()
    await typeInto(q('[data-slot="forum-composer-title"]') as HTMLInputElement, '新的标题')
    await click(q('[data-slot="forum-composer-submit"]'))
    expect(props.onSubmit).toHaveBeenCalledWith({ title: '新的标题', tagIds: [1] })

    // Fresh root so the edit-post composer initializes its own state (real UI mounts it fresh per edit).
    act(() => {
      root.unmount()
    })
    root = createRoot(container)
    const editPost = await mount({ mode: 'edit-post', initialContent: '旧正文' })
    expect((q('[data-slot="forum-composer-body"]') as HTMLTextAreaElement).value).toBe('旧正文')
    await typeInto(q('[data-slot="forum-composer-body"]') as HTMLTextAreaElement, '新正文')
    await click(q('[data-slot="forum-composer-submit"]'))
    expect(editPost.onSubmit).toHaveBeenCalledWith({ content: '新正文' })
  })

  it('disables tags the actor cannot start discussions in and explains why', async () => {
    const props = await mount({ tags: restrictedForumTags })
    const restricted1 = q('[data-slot="forum-tag-picker-item"][data-tag-id="1"]') as HTMLButtonElement | null
    const restricted8 = q('[data-slot="forum-tag-picker-item"][data-tag-id="8"]') as HTMLButtonElement | null
    const allowed7 = q('[data-slot="forum-tag-picker-item"][data-tag-id="7"]') as HTMLButtonElement | null
    expect(restricted1?.disabled).toBe(true)
    expect(restricted1?.getAttribute('data-can-start')).toBe('false')
    expect(restricted1?.getAttribute('title')).toContain('仅管理员与版主可发布')
    expect(restricted8?.disabled).toBe(true)
    expect(allowed7?.disabled).toBe(false)
    expect(allowed7?.getAttribute('data-can-start')).toBe('true')
    expect(q('[data-slot="forum-tag-restriction-note"]')?.textContent).toContain('「官方公告」「学习文档」仅管理员与版主可发布')
    expect(q('[data-slot="forum-no-postable-tag"]')?.textContent).toContain('当前没有可发帖的标签')
    // No primary tag can be picked → submit stays disabled and nothing is submitted.
    expect((q('[data-slot="forum-composer-submit"]') as HTMLButtonElement | null)?.disabled).toBe(true)
    await click(restricted1)
    expect(restricted1?.getAttribute('data-selected')).toBe('false')
    expect(props.onSubmit).not.toHaveBeenCalled()
  })

  it('only submits permitted tags and rejects a restricted tag kept from an older discussion', async () => {
    const allowed: ForumTagDto[] = [
      ...restrictedForumTags,
      { id: 2, name: '问题求助', slug: 'questions', color: null, icon: null, isPrimary: true, isHidden: false, discussionCount: 1, description: null, canStartDiscussion: true, canAddToDiscussion: true },
    ]
    const props = await mount({ tags: allowed })
    expect(q('[data-slot="forum-no-postable-tag"]')).toBeNull()
    await click(q('[data-slot="forum-tag-picker-item"][data-tag-id="1"]'))
    await click(q('[data-slot="forum-tag-picker-item"][data-tag-id="2"]'))
    expect(q('[data-slot="forum-tag-picker-item"][data-tag-id="1"]')?.getAttribute('data-selected')).toBe('false')
    expect(q('[data-slot="forum-tag-picker-item"][data-tag-id="2"]')?.getAttribute('data-selected')).toBe('true')
    await click(q('[data-slot="forum-tag-picker-item"][data-tag-id="7"]'))
    await typeInto(q('[data-slot="forum-composer-title"]') as HTMLInputElement, '一篇允许发布的讨论')
    await typeInto(q('[data-slot="forum-composer-body"]') as HTMLTextAreaElement, '正文')
    await click(q('[data-slot="forum-composer-submit"]'))
    expect(props.onSubmit).toHaveBeenCalledWith({ title: '一篇允许发布的讨论', content: '正文', tagIds: [2, 7] })

    // Fresh root: edit-discussion starting with a now-restricted tag cannot be submitted unchanged.
    act(() => {
      root.unmount()
    })
    root = createRoot(container)
    const edit = await mount({ mode: 'edit-discussion', tags: allowed, initialTitle: '旧标题', initialTagIds: [1] })
    const kept = q('[data-slot="forum-tag-picker-item"][data-tag-id="1"]') as HTMLButtonElement | null
    expect(kept?.disabled).toBe(false) // a selected legacy tag may still be removed
    expect(kept?.getAttribute('data-selected')).toBe('true')
    await click(q('[data-slot="forum-composer-submit"]'))
    expect(container.textContent).toContain('仅管理员与版主可发布，请更换标签')
    expect(edit.onSubmit).not.toHaveBeenCalled()
    await click(kept)
    expect(kept?.getAttribute('data-selected')).toBe('false')
    await click(q('[data-slot="forum-tag-picker-item"][data-tag-id="2"]'))
    await click(q('[data-slot="forum-composer-submit"]'))
    expect(edit.onSubmit).toHaveBeenCalledWith({ title: '旧标题', tagIds: [2] })
  })
})

describe('ForumConfirmDialog', () => {
  it('wires confirm / cancel and marks danger dialogs', async () => {
    const onConfirm = vi.fn()
    const onCancel = vi.fn()
    await act(async () => {
      root.render(React.createElement(ForumConfirmDialog, {
        title: '删除这篇讨论？',
        text: '删除后不可恢复',
        danger: true,
        confirmLabel: '删除讨论',
        onConfirm,
        onCancel,
      }))
    })
    const dialog = q('[data-slot="forum-confirm-dialog"]')
    expect(dialog?.getAttribute('data-variant')).toBe('danger')
    expect(container.textContent).toContain('删除后不可恢复')
    const buttons = all('[data-slot="forum-confirm-dialog"] button')
    expect(buttons.map(b => b.textContent)).toEqual(['取消', '删除讨论'])
    await click(buttons[0]!)
    expect(onCancel).toHaveBeenCalledTimes(1)
    await click(buttons[1]!)
    expect(onConfirm).toHaveBeenCalledTimes(1)
  })
})
