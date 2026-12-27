import { useEffect, useState } from 'react'
import { ArrowLeft, RotateCw } from 'lucide-react'
import { forumErrorMessage, forumHttp } from './forum-http.ts'
import type { ForumPostDto, ForumUserDto } from './forum-types.ts'
import type { ForumProfileSlotProps } from './forum-social.tsx'
import { formatAbsoluteDate, formatRelativeTime } from './forum-time.ts'
import { ForumAvatar, ForumEmpty } from './forum-ui.tsx'

interface ProfilePost extends ForumPostDto {
  readonly discussion?: { readonly id: number; readonly title: string } | null
}

interface ProfilePostsResponse {
  readonly items: readonly ProfilePost[]
  readonly page: { readonly offset: number; readonly limit: number; readonly total: number | null }
}

/** Text-only excerpt: server HTML is never injected outside the post body renderer. */
function excerptOf(html: string | null, max = 180): string {
  if (html === null || html === '') return ''
  const text = html
    .replace(/<[^>]*>/g, ' ')
    .replace(/&[a-z#0-9]+;/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim()
  return text.length > max ? `${text.slice(0, max)}…` : text
}

/**
 * Public forum profile screen (`GET /users/:id` + `GET /users/:id/posts`).
 * No login is required to view; the profile shows only counts the bridge returns.
 */
export function ForumProfile({ userId, onBack, onOpenDiscussion }: ForumProfileSlotProps) {
  const [user, setUser] = useState<ForumUserDto | null>(null)
  const [posts, setPosts] = useState<readonly ProfilePost[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [reloadTick, setReloadTick] = useState(0)

  useEffect(() => {
    let alive = true
    setLoading(true)
    setError(null)
    Promise.all([
      forumHttp.user(userId),
      forumHttp.userPosts(userId, { limit: 20 }),
    ]).then(([userResult, postsResult]) => {
      if (!alive) return
      setUser(userResult.user)
      setPosts((postsResult as unknown as ProfilePostsResponse).items)
    }).catch((cause: unknown) => {
      if (!alive) return
      setError(forumErrorMessage(cause))
      setUser(null)
      setPosts([])
    }).finally(() => {
      if (alive) setLoading(false)
    })
    return () => {
      alive = false
    }
  }, [userId, reloadTick])

  const joined = formatAbsoluteDate(user?.joinTime ?? null)

  return (
    <div className="forum-profile" data-slot="forum-profile" data-user-id={userId}>
      <div className="forum-profile-toolbar">
        <button type="button" className="forum-text-button" data-slot="forum-profile-back" onClick={onBack}>
          <ArrowLeft size={14} aria-hidden="true" />返回
        </button>
      </div>

      {loading && user === null && (
        <div className="forum-detail-container">
          <p className="forum-empty-text" data-slot="forum-profile-loading">加载中…</p>
        </div>
      )}

      {error !== null && (
        <div className="forum-detail-container">
          <div className="forum-inline-error" role="alert" data-slot="forum-profile-error">
            <span>{error}</span>
            <button type="button" className="forum-text-button" onClick={() => setReloadTick(tick => tick + 1)}>
              <RotateCw size={13} aria-hidden="true" />重试
            </button>
          </div>
        </div>
      )}

      {user !== null && (
        <>
          <section className="forum-profile-header" data-slot="forum-profile-header">
            <span className="forum-profile-avatar" data-slot="forum-profile-avatar">
              <ForumAvatar user={user} size={96} />
            </span>
            <div className="forum-profile-info">
              <h1 className="forum-profile-name" data-slot="forum-profile-name">{user.displayName || user.username}</h1>
              <p className="forum-profile-username" data-slot="forum-profile-username">@{user.username}</p>
              {joined !== '' && (
                <p className="forum-profile-joined" data-slot="forum-profile-joined">加入于 {joined}</p>
              )}
              <div className="forum-profile-stats" data-slot="forum-profile-stats">
                <span className="forum-profile-stat" data-slot="forum-profile-stat" data-stat="discussions">
                  <strong>{user.discussionCount ?? 0}</strong> 主题
                </span>
                <span className="forum-profile-stat" data-slot="forum-profile-stat" data-stat="posts">
                  <strong>{user.commentCount ?? 0}</strong> 回复
                </span>
              </div>
            </div>
          </section>

          <section className="forum-profile-activity" data-slot="forum-profile-activity" aria-label="最近活动">
            <h2 className="forum-profile-activity-title">最近活动</h2>
            {posts.length === 0 ? (
              <ForumEmpty title="还没有公开回复" text="这位用户还没有在论坛发表内容。" />
            ) : (
              <ul className="forum-profile-posts">
                {posts.map(post => {
                  const discussion = post.discussion ?? null
                  const title = discussion?.title ?? ''
                  const canOpen = discussion !== null && title !== '' && onOpenDiscussion !== undefined
                  return (
                    <li
                      key={post.id}
                      className="forum-profile-post"
                      data-slot="forum-profile-post"
                      data-post-id={post.id}
                    >
                      <div className="forum-profile-post-head">
                        {canOpen ? (
                          <button
                            type="button"
                            className="forum-profile-post-title"
                            onClick={() => onOpenDiscussion?.(discussion.id)}
                          >
                            {title}
                          </button>
                        ) : (
                          <span className="forum-profile-post-title">{title !== '' ? title : '讨论回复'}</span>
                        )}
                        <span className="forum-profile-post-meta">
                          {post.number !== null ? `#${post.number}` : ''}
                          {post.createdAt !== null ? ` · ${formatRelativeTime(post.createdAt, Date.now())}` : ''}
                        </span>
                      </div>
                      <p className="forum-profile-post-text">{excerptOf(post.contentHtml)}</p>
                    </li>
                  )
                })}
              </ul>
            )}
          </section>
        </>
      )}

      {!loading && error === null && user === null && (
        <div className="forum-detail-container">
          <ForumEmpty title="用户不存在" text="这个用户可能已注销，或资料暂不可见。" />
        </div>
      )}
    </div>
  )
}
