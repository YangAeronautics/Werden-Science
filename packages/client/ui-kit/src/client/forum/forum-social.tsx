/**
 * F3 extension slots for the forum shell (frozen in prep/interface-freeze-f1.md §4).
 * F1 ships the empty stub; the social workstream fills these slots in this file only
 * and adds its own new components next to it. F1 files stay untouched.
 */
import { useEffect, useState, type ComponentType, type ReactNode } from 'react'
import { Flag } from 'lucide-react'
import type { ForumDiscussionDto, ForumPostDto, ForumUserDto } from './forum-types.ts'
import { ForumFlagDialog } from './forum-flag-dialog.tsx'
import { ForumLikeButton } from './forum-like-button.tsx'
import { ForumNotifications } from './forum-notifications.tsx'
import { ForumProfile } from './forum-profile.tsx'
import { ForumUserCard } from './forum-usercard.tsx'

export interface ForumPostActionsSlotProps {
  readonly post: ForumPostDto
  readonly discussion: ForumDiscussionDto | null
  readonly authenticated: boolean
  readonly onChanged?: (post: ForumPostDto) => void
  readonly onRequireLogin: () => void
}

export interface ForumHeaderNotificationsSlotProps {
  readonly authenticated: boolean
  readonly onRequireLogin: () => void
  /** Optional: when provided, clicking a notification derived to a discussion opens it in the shell. */
  readonly onOpenDiscussion?: (id: number) => void
}

export interface ForumProfileSlotProps {
  readonly userId: number
  readonly onBack: () => void
  readonly authenticated: boolean
  readonly onRequireLogin: () => void
  readonly onOpenDiscussion?: (discussionId: number) => void
}

export interface ForumUserCardSlotProps {
  readonly user: ForumUserDto
  readonly children: ReactNode
  /** Optional: enables the "view profile" action inside the card; omitted means no dead button. */
  readonly onOpenProfile?: (userId: number) => void
}

export interface ForumSocialSlots {
  readonly HeaderNotifications?: ComponentType<ForumHeaderNotificationsSlotProps>
  readonly PostActions?: ComponentType<ForumPostActionsSlotProps>
  readonly Profile?: ComponentType<ForumProfileSlotProps>
  readonly UserCard?: ComponentType<ForumUserCardSlotProps>
}

function ForumPostActions({ post, authenticated, onChanged, onRequireLogin }: ForumPostActionsSlotProps) {
  const [flagOpen, setFlagOpen] = useState(false)
  const [flagged, setFlagged] = useState(post.flagged)

  useEffect(() => {
    setFlagged(post.flagged)
  }, [post.flagged])

  return (
    <>
      <ForumLikeButton
        post={post}
        authenticated={authenticated}
        onRequireLogin={onRequireLogin}
        {...(onChanged === undefined ? {} : { onChanged })}
      />
      {authenticated && flagged && (
        <span className="forum-post-flagged" data-slot="forum-post-flagged">已举报</span>
      )}
      {authenticated && !flagged && post.canFlag && (
        <button
          type="button"
          className="forum-post-flag-button"
          data-slot="forum-post-flag"
          onClick={() => setFlagOpen(true)}
        >
          <Flag size={13} aria-hidden="true" />举报
        </button>
      )}
      {flagOpen && (
        <ForumFlagDialog
          postId={post.id}
          onClose={() => setFlagOpen(false)}
          onSubmitted={() => {
            setFlagged(true)
            onChanged?.({ ...post, flagged: true })
          }}
        />
      )}
    </>
  )
}

export function createForumSocialSlots(): ForumSocialSlots {
  return {
    HeaderNotifications: props => <ForumNotifications {...props} />,
    PostActions: props => <ForumPostActions {...props} />,
    Profile: props => <ForumProfile {...props} />,
    UserCard: props => <ForumUserCard {...props} />,
  }
}
