import { useEffect, useState } from 'react'
import { Heart } from 'lucide-react'
import { forumErrorMessage, forumHttp } from './forum-http.ts'
import type { ForumPostDto } from './forum-types.ts'
import { ForumAvatar } from './forum-ui.tsx'

export interface ForumLikeButtonProps {
  readonly post: ForumPostDto
  readonly authenticated: boolean
  readonly onRequireLogin: () => void
  readonly onChanged?: (post: ForumPostDto) => void
}

/**
 * Like / unlike a post. Guests are sent through the login guide instead of a
 * write call; an optimistic toggle is rolled back on failure. The likers hint
 * shows up to four avatars/names (the server returns the current user first).
 */
export function ForumLikeButton({ post: propPost, authenticated, onRequireLogin, onChanged }: ForumLikeButtonProps) {
  const [post, setPost] = useState<ForumPostDto>(propPost)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    setPost(propPost)
    setError(null)
  }, [propPost])

  const liked = post.liked
  const count = Math.max(0, post.likesCount)
  const blocked = authenticated && !post.canLike
  const disabled = busy || blocked
  const likers = post.likers.slice(0, 4)

  async function toggle(): Promise<void> {
    if (!authenticated) {
      onRequireLogin()
      return
    }
    if (busy || blocked) return
    const next = !liked
    const previous = post
    setError(null)
    setBusy(true)
    // Optimistic: flip the pressed state and count; the response replaces the whole post.
    setPost({ ...post, liked: next, likesCount: Math.max(0, post.likesCount + (next ? 1 : -1)) })
    try {
      const result = await forumHttp.likePost(post.id, next)
      setPost(result.post)
      onChanged?.(result.post)
    } catch (cause) {
      setPost(previous)
      setError(forumErrorMessage(cause))
    } finally {
      setBusy(false)
    }
  }

  return (
    <span className="forum-like">
      <button
        type="button"
        className="forum-like-button"
        data-slot="forum-post-like"
        data-liked={liked ? 'true' : 'false'}
        aria-pressed={liked}
        aria-label={liked ? `取消点赞，当前 ${count} 人赞` : `点赞，当前 ${count} 人赞`}
        aria-busy={busy ? 'true' : undefined}
        {...(blocked ? { title: '当前账号不能点赞这条帖子' } : {})}
        disabled={disabled}
        onClick={() => { void toggle() }}
      >
        <Heart size={14} aria-hidden="true" fill={liked ? 'currentColor' : 'none'} />
        <span>{liked ? '已赞' : '赞'}</span>
        <span className="forum-like-count" data-slot="forum-post-like-count">{count}</span>
      </button>
      {likers.length > 0 && (
        <span className="forum-post-likers" data-slot="forum-post-likers" tabIndex={0} aria-label={`${likers.map(user => user.displayName || user.username).join('、')} 赞过`}>
          <span className="forum-post-likers-avatars" aria-hidden="true">
            {likers.map(user => <ForumAvatar key={user.id} user={user} size={20} />)}
          </span>
          <span className="forum-post-likers-names">
            {likers.map(user => user.displayName || user.username).join('、')} 赞过
          </span>
        </span>
      )}
      {error !== null && <span className="forum-like-error" role="alert">{error}</span>}
    </span>
  )
}
