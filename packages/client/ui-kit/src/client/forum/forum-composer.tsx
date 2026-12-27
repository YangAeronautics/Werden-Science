import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { marked } from 'marked'
import type { ForumRulesDto, ForumTagDto, ForumUserDto } from './forum-types.ts'
import { sanitizeForumHtml } from './forum-sanitize.ts'
import { ForumAvatar, tagStyle } from './forum-ui.tsx'

export type ForumComposerMode = 'new' | 'reply' | 'edit-post' | 'edit-discussion'

export interface ForumComposerSubmit {
  readonly title?: string
  readonly content?: string
  readonly tagIds?: number[]
}

export interface ForumComposerProps {
  readonly mode: ForumComposerMode
  readonly tags: readonly ForumTagDto[]
  readonly rules?: ForumRulesDto | null | undefined
  readonly initialTitle?: string
  readonly initialContent?: string
  readonly initialTagIds?: readonly number[]
  readonly submitting: boolean
  readonly error?: string | null | undefined
  readonly cooldownSeconds?: number | undefined
  readonly onCancel: () => void
  readonly onSubmit: (payload: ForumComposerSubmit) => void
  readonly onChange?: ((draft: { title: string; content: string; tagIds: number[] }) => void) | undefined
  readonly onSearchUsers?: ((q: string) => Promise<readonly ForumUserDto[]>) | undefined
}

interface EmojiItem { readonly shortcode: string; readonly char: string }

export const FORUM_EMOJI: readonly EmojiItem[] = [
  { shortcode: 'smile', char: '😄' }, { shortcode: 'grin', char: '😁' }, { shortcode: 'joy', char: '😂' },
  { shortcode: 'wink', char: '😉' }, { shortcode: 'thinking', char: '🤔' }, { shortcode: 'heart', char: '❤️' },
  { shortcode: 'thumbsup', char: '👍' }, { shortcode: 'thumbsdown', char: '👎' }, { shortcode: 'clap', char: '👏' },
  { shortcode: 'pray', char: '🙏' }, { shortcode: 'tada', char: '🎉' }, { shortcode: 'rocket', char: '🚀' },
  { shortcode: 'fire', char: '🔥' }, { shortcode: 'star', char: '⭐' }, { shortcode: 'eyes', char: '👀' },
  { shortcode: '100', char: '💯' }, { shortcode: 'check', char: '✅' }, { shortcode: 'x', char: '❌' },
  { shortcode: 'warning', char: '⚠️' }, { shortcode: 'bulb', char: '💡' }, { shortcode: 'book', char: '📖' },
  { shortcode: 'pushpin', char: '📌' }, { shortcode: 'sparkles', char: '✨' }, { shortcode: 'coffee', char: '☕' },
  { shortcode: 'sun', char: '☀️' }, { shortcode: 'moon', char: '🌙' }, { shortcode: 'rainbow', char: '🌈' },
  { shortcode: 'seedling', char: '🌱' }, { shortcode: 'trophy', char: '🏆' }, { shortcode: 'medal', char: '🏅' },
]

const MARKDOWN_ACTIONS: ReadonlyArray<{ readonly id: string; readonly label: string; readonly title: string }> = [
  { id: 'bold', label: 'B', title: '加粗' },
  { id: 'italic', label: 'I', title: '斜体' },
  { id: 'strike', label: 'S', title: '删除线' },
  { id: 'heading', label: 'H', title: '标题' },
  { id: 'link', label: '链接', title: '插入链接' },
  { id: 'quote', label: '引用', title: '引用' },
  { id: 'code', label: '代码', title: '代码' },
  { id: 'list', label: '列表', title: '列表' },
]

const MODE_LABEL: Readonly<Record<ForumComposerMode, string>> = {
  new: '发起讨论',
  reply: '回复',
  'edit-post': '编辑帖子',
  'edit-discussion': '编辑讨论',
}

/** Tag the actor cannot start discussions in (`ForumTagDto.canStartDiscussion === false`). */
const RESTRICTED_TAG_HINT = '仅管理员与版主可发布，普通成员暂不可选择'
const RESTRICTED_TAG_SUBMIT_HINT = '仅管理员与版主可发布，请更换标签'

function insertIntoSelection(current: string, start: number, end: number, action: string): { value: string; caret: number } {
  const selected = current.slice(start, end)
  const wrap = (before: string, after: string): { value: string; caret: number } => {
    const inner = selected === '' ? before === '**' ? '粗体' : before === '*' ? '斜体' : before === '~~' ? '删除线' : '文本' : selected
    const value = `${current.slice(0, start)}${before}${inner}${after}${current.slice(end)}`
    return { value, caret: start + before.length + inner.length + after.length }
  }
  const linePrefix = (prefix: string): { value: string; caret: number } => {
    const lineStart = current.lastIndexOf('\n', Math.max(0, start - 1)) + 1
    const value = `${current.slice(0, lineStart)}${prefix}${current.slice(lineStart)}`
    return { value, caret: start + prefix.length }
  }
  switch (action) {
    case 'bold': return wrap('**', '**')
    case 'italic': return wrap('*', '*')
    case 'strike': return wrap('~~', '~~')
    case 'heading': return linePrefix('## ')
    case 'quote': return linePrefix('> ')
    case 'list': return linePrefix('- ')
    case 'link': {
      const text = selected === '' ? '链接文字' : selected
      const value = `${current.slice(0, start)}[${text}](https://)${current.slice(end)}`
      return { value, caret: start + text.length + 3 }
    }
    case 'code': {
      if (selected.includes('\n')) {
        const fence = `\`\`\`\n${selected}\n\`\`\``
        return { value: `${current.slice(0, start)}${fence}${current.slice(end)}`, caret: start + fence.length }
      }
      const inner = selected === '' ? '代码' : selected
      const value = `${current.slice(0, start)}\`${inner}\`${current.slice(end)}`
      return { value, caret: start + inner.length + 2 }
    }
    default:
      return { value: current, caret: end }
  }
}

/**
 * Flarum-style composer for a new discussion, a reply, or an edit (post /
 * discussion title+tags). Markdown preview is rendered locally with `marked`
 * and passed through the same sanitizer/highlighter as post HTML.
 */
export function ForumComposer(props: ForumComposerProps) {
  const { mode, tags, rules } = props
  const [title, setTitle] = useState(props.initialTitle ?? '')
  const [content, setContent] = useState(props.initialContent ?? '')
  const [tagIds, setTagIds] = useState<number[]>(() => [...(props.initialTagIds ?? [])])
  const [preview, setPreview] = useState(false)
  const [emojiOpen, setEmojiOpen] = useState(false)
  const [localError, setLocalError] = useState<string | null>(null)
  const [mention, setMention] = useState<{ query: string; items: readonly ForumUserDto[]; index: number; at: number } | null>(null)
  const textareaRef = useRef<HTMLTextAreaElement | null>(null)
  const mentionSeq = useRef(0)

  const showTitle = mode === 'new' || mode === 'edit-discussion'
  const showTags = mode === 'new' || mode === 'edit-discussion'
  const showBody = mode !== 'edit-discussion'
  const visibleTags = tags.filter(tag => !tag.isHidden)
  const primaryTags = visibleTags.filter(tag => tag.isPrimary)
  const secondaryTags = visibleTags.filter(tag => !tag.isPrimary)
  const minPrimary = rules?.minPrimaryTags ?? 1
  const maxPrimary = rules?.maxPrimaryTags ?? 1
  const maxSecondary = rules?.maxSecondaryTags ?? 3
  const restrictedTags = visibleTags.filter(tag => !tag.canStartDiscussion)
  const postablePrimaryTags = primaryTags.filter(tag => tag.canStartDiscussion)
  const noPostablePrimary = showTags && primaryTags.length > 0 && postablePrimaryTags.length === 0

  useEffect(() => {
    props.onChange?.({ title, content, tagIds })
    // The draft callback is intentionally fired only when the draft changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [title, content, tagIds])

  const updateContent = useCallback((next: string, caret?: number) => {
    setContent(next)
    setLocalError(null)
    if (caret !== undefined) {
      window.requestAnimationFrame(() => {
        const element = textareaRef.current
        if (element === null) return
        element.focus()
        element.setSelectionRange(caret, caret)
      })
    }
  }, [])

  const applyMarkdown = (action: string) => {
    const element = textareaRef.current
    const start = element?.selectionStart ?? content.length
    const end = element?.selectionEnd ?? content.length
    if (action === 'preview') {
      setPreview(value => !value)
      return
    }
    if (action === 'emoji') {
      setEmojiOpen(value => !value)
      return
    }
    const result = insertIntoSelection(content, start, end, action)
    updateContent(result.value, result.caret)
  }

  const insertAtCursor = (text: string) => {
    const element = textareaRef.current
    const start = element?.selectionStart ?? content.length
    const end = element?.selectionEnd ?? content.length
    const value = `${content.slice(0, start)}${text}${content.slice(end)}`
    updateContent(value, start + text.length)
  }

  const handleContentChange = (value: string, caret: number) => {
    updateContent(value, caret)
    if (props.onSearchUsers === undefined) {
      setMention(null)
      return
    }
    const before = value.slice(0, caret)
    const match = /(?:^|\s)@([^\s@]{1,20})$/.exec(before)
    if (match === null) {
      setMention(null)
      return
    }
    const query = match[1] ?? ''
    const at = caret - query.length - 1
    const seq = ++mentionSeq.current
    setMention({ query, items: [], index: 0, at })
    const search = props.onSearchUsers
    window.setTimeout(() => {
      if (mentionSeq.current !== seq) return
      search(query).then(users => {
        if (mentionSeq.current !== seq) return
        setMention(current => (current === null ? null : { ...current, items: users.slice(0, 5) }))
      }).catch(() => {
        if (mentionSeq.current !== seq) return
        setMention(null)
      })
    }, 180)
  }

  const pickMention = (user: ForumUserDto) => {
    if (mention === null) return
    const element = textareaRef.current
    const caret = element?.selectionStart ?? content.length
    const formatted = `@"${user.displayName}" `
    const value = `${content.slice(0, mention.at)}${formatted}${content.slice(caret)}`
    mentionSeq.current += 1
    setMention(null)
    updateContent(value, mention.at + formatted.length)
  }

  const toggleTag = (tag: ForumTagDto) => {
    setLocalError(null)
    // Restricted tags cannot be added, but an already-selected restricted tag
    // (editing an older discussion) may still be removed.
    if (!tag.canStartDiscussion && !tagIds.includes(tag.id)) {
      setLocalError(`「${tag.name}」${RESTRICTED_TAG_SUBMIT_HINT}`)
      return
    }
    setTagIds(previous => {
      if (tag.isPrimary) {
        if (previous.includes(tag.id)) return previous.filter(id => id !== tag.id)
        if (maxPrimary <= 1) return [...previous.filter(id => !primaryTags.some(item => item.id === id)), tag.id]
        return previous.length >= maxPrimary ? previous : [...previous, tag.id]
      }
      if (previous.includes(tag.id)) return previous.filter(id => id !== tag.id)
      const secondaryCount = previous.filter(id => secondaryTags.some(item => item.id === id)).length
      if (secondaryCount >= maxSecondary) return previous
      return [...previous, tag.id]
    })
  }

  const submit = () => {
    setLocalError(null)
    if (showTitle) {
      const trimmed = title.trim()
      if (trimmed.length < 3 || trimmed.length > 80) {
        setLocalError('标题需为 3–80 个字符')
        return
      }
    }
    if (showTags) {
      const blocked = tagIds
        .map(id => visibleTags.find(tag => tag.id === id))
        .filter((tag): tag is ForumTagDto => tag !== undefined && !tag.canStartDiscussion)
      if (blocked.length > 0) {
        setLocalError(`「${blocked.map(tag => tag.name).join('」「')}」${RESTRICTED_TAG_SUBMIT_HINT}`)
        return
      }
      if (noPostablePrimary) {
        setLocalError('当前没有可发帖的标签，暂时无法发起讨论')
        return
      }
      const primaryCount = tagIds.filter(id => primaryTags.some(tag => tag.id === id)).length
      const secondaryCount = tagIds.filter(id => secondaryTags.some(tag => tag.id === id)).length
      if (primaryCount < minPrimary) {
        setLocalError('请至少选择 1 个主标签')
        return
      }
      if (primaryCount > maxPrimary) {
        setLocalError(`主标签最多 ${maxPrimary} 个`)
        return
      }
      if (secondaryCount > maxSecondary) {
        setLocalError(`副标签最多 ${maxSecondary} 个`)
        return
      }
    }
    if (showBody) {
      if (content.trim() === '') {
        setLocalError('正文不能为空')
        return
      }
      if (content.length > 63_000) {
        setLocalError('正文不超过 63000 字')
        return
      }
    }
    props.onSubmit({
      ...(showTitle ? { title: title.trim() } : {}),
      ...(showBody ? { content } : {}),
      ...(showTags ? { tagIds } : {}),
    })
  }

  const previewHtml = useMemo(() => {
    if (!preview || !showBody) return ''
    try {
      const raw = marked.parse(content, { async: false, gfm: true, breaks: false })
      const rendered = typeof raw === 'string' ? raw : ''
      return sanitizeForumHtml(rendered).html ?? ''
    } catch {
      return ''
    }
  }, [preview, content, showBody])

  const cooldown = props.cooldownSeconds ?? 0
  const disabled = props.submitting || cooldown > 0 || noPostablePrimary
  const busyLabel = cooldown > 0 ? `还可发送于 ${cooldown} 秒` : props.submitting ? '发送中…' : MODE_LABEL[mode]
  const error = localError ?? props.error ?? null

  return (
    <section className="forum-composer" data-slot="forum-composer" data-mode={mode} aria-label={MODE_LABEL[mode]}>
      {showTitle && (
        <div className="forum-composer-field">
          <input
            className="forum-input forum-composer-title-input"
            data-slot="forum-composer-title"
            type="text"
            value={title}
            onChange={(event) => {
              setTitle(event.target.value)
              setLocalError(null)
            }}
            placeholder="标题（3–80 个字符）"
            aria-label="标题"
            maxLength={80}
            disabled={props.submitting}
          />
        </div>
      )}

      {showTags && (
        <div className="forum-composer-tags" data-slot="forum-composer-tags">
          <div className="forum-tag-picker" data-slot="forum-tag-picker" data-kind="primary" role="group" aria-label="主标签（必选 1 个）">
            <span className="forum-tag-picker-label">主标签</span>
            {primaryTags.map(tag => {
              const selected = tagIds.includes(tag.id)
              const restrictedTag = !tag.canStartDiscussion
              return (
                <button
                  key={tag.id}
                  type="button"
                  className="forum-tag-picker-item"
                  data-slot="forum-tag-picker-item"
                  data-tag-id={tag.id}
                  data-kind="primary"
                  data-selected={selected ? 'true' : 'false'}
                  data-can-start={tag.canStartDiscussion ? 'true' : 'false'}
                  aria-pressed={selected}
                  title={restrictedTag ? `「${tag.name}」${RESTRICTED_TAG_HINT}` : undefined}
                  style={tagStyle(tag)}
                  disabled={(restrictedTag && !selected) || props.submitting}
                  onClick={() => toggleTag(tag)}
                >
                  <span className="forum-tag-dot" aria-hidden="true" />{tag.name}
                </button>
              )
            })}
          </div>
          {secondaryTags.length > 0 && (
            <div className="forum-tag-picker" data-slot="forum-tag-picker" data-kind="secondary" role="group" aria-label={`副标签（最多 ${maxSecondary} 个）`}>
              <span className="forum-tag-picker-label">副标签（最多 {maxSecondary} 个）</span>
              {secondaryTags.map(tag => {
                const selected = tagIds.includes(tag.id)
                const restrictedTag = !tag.canStartDiscussion
                return (
                  <button
                    key={tag.id}
                    type="button"
                    className="forum-tag-picker-item"
                    data-slot="forum-tag-picker-item"
                    data-tag-id={tag.id}
                    data-kind="secondary"
                    data-selected={selected ? 'true' : 'false'}
                    data-can-start={tag.canStartDiscussion ? 'true' : 'false'}
                    aria-pressed={selected}
                    title={restrictedTag ? `「${tag.name}」${RESTRICTED_TAG_HINT}` : undefined}
                    style={tagStyle(tag)}
                    disabled={(restrictedTag && !selected) || props.submitting}
                    onClick={() => toggleTag(tag)}
                  >
                    <span className="forum-tag-dot" aria-hidden="true" />{tag.name}
                  </button>
                )
              })}
            </div>
          )}
          {restrictedTags.length > 0 && (
            <p className="forum-composer-tag-hint" data-slot="forum-tag-restriction-note">
              {restrictedTags.map(tag => `「${tag.name}」`).join('')}仅管理员与版主可发布，普通成员暂不可选择。
            </p>
          )}
          {noPostablePrimary && (
            <p className="forum-composer-tag-hint" data-slot="forum-no-postable-tag" role="status">
              当前没有可发帖的标签，暂时无法发起讨论。
            </p>
          )}
        </div>
      )}

      {showBody && (
        <>
          <div className="forum-composer-toolbar" data-slot="forum-composer-toolbar" role="toolbar" aria-label="Markdown 工具栏">
            {MARKDOWN_ACTIONS.map(action => (
              <button
                key={action.id}
                type="button"
                className="forum-composer-tool"
                data-md={action.id}
                title={action.title}
                aria-label={action.title}
                onClick={() => applyMarkdown(action.id)}
                disabled={props.submitting}
              >
                {action.label}
              </button>
            ))}
            <span className="forum-composer-toolbar-spacer" />
            <button
              type="button"
              className="forum-composer-tool"
              data-md="emoji"
              title="表情"
              aria-label="表情"
              aria-expanded={emojiOpen}
              onClick={() => applyMarkdown('emoji')}
              disabled={props.submitting}
            >
              表情
            </button>
            <button
              type="button"
              className="forum-composer-tool"
              data-md="preview"
              title="预览"
              aria-label="预览"
              aria-pressed={preview}
              onClick={() => setPreview(value => !value)}
              disabled={props.submitting}
            >
              {preview ? '编辑' : '预览'}
            </button>
          </div>

          {emojiOpen && (
            <div className="forum-emoji-picker" data-slot="forum-emoji-picker" role="dialog" aria-label="选择表情">
              {FORUM_EMOJI.map(item => (
                <button
                  key={item.shortcode}
                  type="button"
                  className="forum-emoji-item"
                  data-slot="forum-emoji-item"
                  data-shortcode={item.shortcode}
                  title={`:${item.shortcode}:`}
                  onClick={() => {
                    insertAtCursor(`:${item.shortcode}:`)
                    setEmojiOpen(false)
                  }}
                >
                  {item.char}
                </button>
              ))}
            </div>
          )}

          {preview
            ? (
                <div className="forum-composer-preview" data-slot="forum-composer-preview">
                  {previewHtml === ''
                    ? <p className="forum-empty-text">还没有可预览的内容。</p>
                    : <div className="forum-prose" dangerouslySetInnerHTML={{ __html: previewHtml }} />}
                </div>
              )
            : (
                <div className="forum-composer-body-wrap">
                  <textarea
                    ref={textareaRef}
                    className="forum-textarea forum-composer-body"
                    data-slot="forum-composer-body"
                    value={content}
                    onChange={(event) => handleContentChange(event.target.value, event.target.selectionStart)}
                    placeholder="支持 Markdown：**加粗**、`代码`、> 引用、- 列表，@ 可提及用户，:smile: 是表情"
                    aria-label="正文"
                    rows={mode === 'reply' ? 4 : 8}
                    disabled={props.submitting}
                  />
                  {mention !== null && mention.items.length > 0 && (
                    <div className="forum-mention-suggest" data-slot="forum-mention-suggest" role="listbox" aria-label="提及用户">
                      {mention.items.map((user, index) => (
                        <button
                          key={user.id}
                          type="button"
                          className="forum-mention-suggest-item"
                          data-slot="forum-mention-suggest-item"
                          data-user-id={user.id}
                          data-active={index === mention.index ? 'true' : 'false'}
                          role="option"
                          aria-selected={index === mention.index}
                          onClick={() => pickMention(user)}
                        >
                          <ForumAvatar user={user} size={20} />
                          <span>{user.displayName}</span>
                          <span className="forum-mention-suggest-username">@{user.username}</span>
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              )}
          {mode === 'reply' && <div className="forum-composer-mention" data-slot="forum-composer-mention" hidden />}
        </>
      )}

      {error !== null && (
        <p className="forum-composer-error" role="alert">{error}</p>
      )}

      <div className="forum-composer-footer">
        <button type="button" className="forum-button-ghost" data-slot="forum-composer-cancel" onClick={props.onCancel} disabled={props.submitting}>
          取消
        </button>
        <button type="button" className="forum-button-primary" data-slot="forum-composer-submit" onClick={submit} disabled={disabled}>
          {busyLabel}
        </button>
      </div>
    </section>
  )
}
