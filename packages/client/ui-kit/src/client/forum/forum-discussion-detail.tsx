import { useMemo, type MouseEvent } from 'react'
import { ChevronLeft, RotateCw } from 'lucide-react'
import type { ForumDiscussionDetailDto, ForumPostDto } from './forum-types.ts'
import { formatAbsoluteDate, formatRelativeTime } from './forum-time.ts'
import { forumErrorMessage } from './forum-http.ts'
import { sanitizeForumHtml } from './forum-sanitize.ts'
import type { ForumSocialSlots } from './forum-social.tsx'
import { ForumAvatar, ForumBadge, ForumEmpty, ForumErrorCard, ForumSkeleton, tagStyle } from './forum-ui.tsx'

export interface ForumInternalLink {
  readonly kind: 'discussion' | 'tag' | 'user'
  readonly ref: string
}

export interface ForumPostProps {
  readonly post: ForumPostDto
  readonly discussion: ForumDiscussionDetailDto['discussion'] | null
  readonly authenticated: boolean
  readonly nowMs: number
  readonly social?: ForumSocialSlots | undefined
  readonly onInternalLink?: ((link: ForumInternalLink) => void) | undefined
  readonly onRequireLogin: () => void
}

/** The only place in the shell that inserts post HTML (DOMPurify output, §3.1). */
export function ForumPostView({ post, discussion, authenticated, nowMs, social, onInternalLink, onRequireLogin }: ForumPostProps) {
  const safe = useMemo(() => sanitizeForumHtml(post.contentHtml), [post.contentHtml])
  const deleted = post.isHidden === true
  const pending = post.isApproved === false

  const handleClick = (event: MouseEvent<HTMLDivElement>) => {
    const target = event.target as HTMLElement | null
    const anchor = target?.closest('a')
    if (anchor === null || anchor === undefined) return
    const href = anchor.getAttribute('href')
    if (href === null) return
    let url: URL
    try {
      url = new URL(href, 'https://community.werdenai.com')
    } catch {
      return
    }
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return
    if (url.hostname !== 'community.werdenai.com') return
    const discussionMatch = /^\/d\/(\d+)(?:[-/]|$)/.exec(url.pathname)
    if (discussionMatch !== null) {
      event.preventDefault()
      onInternalLink?.({ kind: 'discussion', ref: discussionMatch[1] ?? '' })
      return
    }
    const tagMatch = /^\/t\/([^/]+)/.exec(url.pathname)
    if (tagMatch !== null) {
      event.preventDefault()
      onInternalLink?.({ kind: 'tag', ref: decodeURIComponent(tagMatch[1] ?? '') })
      return
    }
    const userMatch = /^\/u\/([^/]+)/.exec(url.pathname)
    if (userMatch !== null) {
      event.preventDefault()
      onInternalLink?.({ kind: 'user', ref: decodeURIComponent(userMatch[1] ?? '') })
    }
  }

  if (deleted) {
    return (
      <article className="forum-post forum-post-deleted" data-slot="forum-post" data-post-id={post.id} data-post-number={post.number ?? undefined} data-deleted="true">
        <p className="forum-post-deleted-text">该楼层已被删除</p>
      </article>
    )
  }

  const Actions = social?.PostActions

  return (
    <article
      className="forum-post"
      data-slot="forum-post"
      data-post-id={post.id}
      data-post-number={post.number ?? undefined}
      data-pending={pending ? 'true' : 'false'}
      data-deleted="false"
    >
      <header className="forum-post-header" data-slot="forum-post-header">
        <ForumAvatar user={post.author} className="forum-post-avatar" />
        <span className="forum-post-author" data-slot="forum-post-author">{post.author?.displayName ?? '已注销用户'}</span>
        <span className="forum-post-meta" data-slot="forum-post-meta">
          <time dateTime={post.createdAt ?? undefined} title={formatAbsoluteDate(post.createdAt)}>{formatRelativeTime(post.createdAt, nowMs) || '刚刚'}</time>
          {post.editedAt !== null && <span data-slot="forum-post-edited">已编辑</span>}
        </span>
        {post.number !== null && <span className="forum-post-floor" data-slot="forum-post-floor">#{post.number}</span>}
      </header>
      {pending && (
        <p className="forum-post-pending" data-slot="forum-pending-notice">已提交，审核通过后公开</p>
      )}
      <div className="forum-post-body" data-slot="forum-post-body">
        {safe.tooLarge
          ? <p className="forum-empty-text">内容过大，请到线上论坛查看。</p>
          : safe.html !== null && safe.html !== ''
            ? <div className="forum-prose" data-slot="forum-prose" onClick={handleClick} dangerouslySetInnerHTML={{ __html: safe.html }} />
            : <p className="forum-empty-text">内容无法显示，请到线上论坛查看。</p>}
        {post.renderFailed && (
          <p className="forum-empty-text">内容渲染失败，请到线上论坛查看。</p>
        )}
      </div>
      {Actions !== undefined && (
        <div className="forum-post-actions" data-slot="forum-post-actions">
          <Actions post={post} discussion={discussion} authenticated={authenticated} onRequireLogin={onRequireLogin} />
        </div>
      )}
    </article>
  )
}

export interface ForumDetailScreenProps {
  readonly detail: ForumDiscussionDetailDto | null
  readonly loading: boolean
  readonly error: unknown
  /** Last-read position observed when the discussion was opened (divider anchor for this visit). */
  readonly initialLastRead?: number | null | undefined
  readonly authenticated: boolean
  readonly nowMs: number
  readonly social?: ForumSocialSlots | undefined
  readonly onBack: () => void
  readonly onRetry: () => void
  readonly onTagClick: (slug: string) => void
  readonly onInternalLink: (link: ForumInternalLink) => void
  readonly onRequireLogin: () => void
}

export function ForumDetailScreen(props: ForumDetailScreenProps) {
  const { detail, loading, error, authenticated, nowMs, social } = props
  if (loading && detail === null) {
    return (
      <div className="forum-detail-container">
        <ForumSkeleton kind="detail" />
      </div>
    )
  }
  if (error !== null && error !== undefined && detail === null) {
    return (
      <div className="forum-detail-container">
        <ForumErrorCard message={errorMessageOf(error)} code={errorCodeOf(error)} offline={errorCodeOf(error) === 'FORUM_OFFLINE'} onRetry={props.onRetry} />
        <button type="button" className="forum-text-button" onClick={props.onBack}><ChevronLeft size={14} aria-hidden="true" />返回列表</button>
      </div>
    )
  }
  if (detail === null) {
    return (
      <div className="forum-detail-container">
        <ForumEmpty title="讨论不存在" text="这篇讨论可能已被删除，或你没有权限查看。" />
      </div>
    )
  }

  const { discussion, posts } = detail
  const visibleTags = discussion.tags.filter(tag => !tag.isHidden)
  const lastRead = props.initialLastRead !== undefined ? props.initialLastRead : discussion.lastReadPostNumber
  const lastPostNumber = discussion.lastPostNumber ?? posts.length
  const showDivider = authenticated && lastRead !== null && lastRead >= 1 && lastRead < lastPostNumber

  return (
    <div className="forum-detail-page">
      <section className="forum-hero" data-slot="forum-discussion-hero">
        <div className="forum-hero-inner">
          {visibleTags.length > 0 && (
            <div className="forum-hero-tags" data-slot="forum-hero-tags">
              {visibleTags.map(tag => (
                <button key={tag.id} type="button" className="forum-hero-tag" style={tagStyle(tag)} onClick={() => props.onTagClick(tag.slug)}>
                  <span className="forum-tag-dot" aria-hidden="true" />{tag.name}
                </button>
              ))}
            </div>
          )}
          <div className="forum-hero-title-row">
            <h1 className="forum-hero-title" data-slot="forum-hero-title">{discussion.title}</h1>
            {(discussion.isSticky || discussion.isLocked) && (
              <span className="forum-hero-badges" data-slot="forum-hero-badges" style={{ display: 'inline-flex', gap: 6, alignItems: 'center' }}>
                {discussion.isSticky && <ForumBadge kind="sticky" />}
                {discussion.isLocked && <ForumBadge kind="locked" />}
              </span>
            )}
          </div>
          <div className="forum-hero-meta" data-slot="forum-hero-meta">
            <button type="button" className="forum-text-button" onClick={props.onBack}><ChevronLeft size={14} aria-hidden="true" />返回列表</button>
            {discussion.author !== null && <span>{discussion.author.displayName}</span>}
            <span>发布于 {formatRelativeTime(discussion.createdAt, nowMs) || '刚刚'}</span>
            <span>{discussion.commentCount} 条回复</span>
            {discussion.isLocked && <span>已锁定，暂不能回复</span>}
          </div>
        </div>
      </section>

      <div className="forum-detail-container">
        <div className="forum-post-stream" data-slot="forum-post-stream">
          {posts.map(post => (
            <div key={post.id}>
              <ForumPostView
                post={post}
                discussion={discussion}
                authenticated={authenticated}
                nowMs={nowMs}
                social={social}
                onInternalLink={props.onInternalLink}
                onRequireLogin={props.onRequireLogin}
              />
              {showDivider && post.number === lastRead && (
                <div className="forum-read-divider" data-slot="forum-read-divider">已读到这里</div>
              )}
            </div>
          ))}
        </div>
        {!authenticated && (
          <div className="forum-reply-cta">
            <p className="forum-empty-text">登录科研账号后即可回复这个话题。</p>
            <button type="button" className="forum-button-ghost" onClick={props.onRequireLogin}>登录科研账号</button>
          </div>
        )}
        {authenticated && discussion.isLocked && (
          <p className="forum-empty-text">该讨论已锁定，暂不能回复。</p>
        )}
        {authenticated && error !== null && error !== undefined && detail !== null && (
          <div className="forum-inline-error" role="alert">
            <RotateCw size={13} aria-hidden="true" />
            <span>{errorMessageOf(error)}</span>
            <button type="button" className="forum-text-button" onClick={props.onRetry}>重试</button>
          </div>
        )}
      </div>
    </div>
  )
}

function errorCodeOf(error: unknown): string | undefined {
  return typeof error === 'object' && error !== null && typeof (error as { code?: unknown }).code === 'string'
    ? (error as { code: string }).code
    : undefined
}

function errorMessageOf(error: unknown): string {
  return forumErrorMessage(error)
}
