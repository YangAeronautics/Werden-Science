import { MessageCircle } from 'lucide-react'
import type { ForumDiscussionDto } from './forum-types.ts'
import { formatRelativeTime } from './forum-time.ts'
import { ForumAvatar, ForumBadge, tagStyle, unreadCount } from './forum-ui.tsx'

export interface ForumDiscussionCardProps {
  readonly discussion: ForumDiscussionDto
  readonly authenticated: boolean
  readonly nowMs: number
  readonly onOpen: (id: number) => void
  readonly onTagClick?: (slug: string) => void
}

export function ForumDiscussionCard({ discussion, authenticated, nowMs, onOpen, onTagClick }: ForumDiscussionCardProps) {
  const unread = authenticated && unreadCount(discussion) > 0
  const read = authenticated && !unread
  const visibleTags = discussion.tags.filter(tag => !tag.isHidden)
  const time = discussion.lastPostedAt ?? discussion.createdAt
  const author = discussion.author
  const metaText = `${author !== null ? `${author.displayName} 发布于 ` : ''}${formatRelativeTime(time, nowMs) || '刚刚'}`
  const badges = (
    <span className="forum-card-badges" data-slot="forum-card-badges">
      {discussion.isSticky && <ForumBadge kind="sticky" />}
      {discussion.isLocked && <ForumBadge kind="locked" />}
    </span>
  )

  return (
    <li
      className="forum-card"
      data-slot="forum-discussion-card"
      data-discussion-id={discussion.id}
      data-unread={unread ? 'true' : 'false'}
      data-read={read ? 'true' : 'false'}
    >
      <a
        className="forum-card-link"
        href={`https://community.werdenai.com/d/${discussion.id}`}
        onClick={(event) => {
          event.preventDefault()
          onOpen(discussion.id)
        }}
      >
        <span className="forum-card-avatar" data-slot="forum-card-avatar">
          <ForumAvatar user={author} />
          {badges}
        </span>
        <span className="forum-card-title" data-slot="forum-card-title">{discussion.title}</span>
        <span className="forum-card-meta" data-slot="forum-card-meta">{metaText}</span>
        {discussion.excerpt !== null && discussion.excerpt !== '' && (
          <span className="forum-card-excerpt" data-slot="forum-card-excerpt">{discussion.excerpt}</span>
        )}
        <span className="forum-card-stats" data-slot="forum-card-stats">
          <MessageCircle size={13} aria-hidden="true" />
          <span>{discussion.commentCount}</span>
        </span>
        <span className="forum-card-tags" data-slot="forum-card-tags">
          {visibleTags.map(tag => (
            <span
              key={tag.id}
              className="forum-tag-label"
              style={tagStyle(tag)}
              onClick={(event) => {
                if (onTagClick === undefined) return
                event.preventDefault()
                event.stopPropagation()
                onTagClick(tag.slug)
              }}
            >
              <span className="forum-tag-dot" aria-hidden="true" />
              {tag.name}
            </span>
          ))}
        </span>
      </a>
    </li>
  )
}
