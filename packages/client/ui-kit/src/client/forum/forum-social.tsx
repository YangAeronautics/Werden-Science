/**
 * F3 extension slots for the forum shell (frozen in prep/interface-freeze-f1.md §4).
 * F1 ships the empty stub; the social workstream fills these slots in this file only
 * and adds its own new components next to it. F1 files stay untouched.
 */
import type { ComponentType, ReactNode } from 'react'
import type { ForumDiscussionDto, ForumPostDto, ForumUserDto } from './forum-types.ts'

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
}

export interface ForumSocialSlots {
  readonly HeaderNotifications?: ComponentType<ForumHeaderNotificationsSlotProps>
  readonly PostActions?: ComponentType<ForumPostActionsSlotProps>
  readonly Profile?: ComponentType<ForumProfileSlotProps>
  readonly UserCard?: ComponentType<ForumUserCardSlotProps>
}

export function createForumSocialSlots(): ForumSocialSlots {
  return {}
}
