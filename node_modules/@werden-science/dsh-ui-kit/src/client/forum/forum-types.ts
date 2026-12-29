/**
 * Forum shell DTOs. Field-for-field mirror of `packages/community/forum/src/dto.ts`
 * (frozen in deliverables/forum-shell-20261226/prep/interface-freeze-f1.md).
 * The renderer never receives a Keycloak or Flarum token.
 */

export interface ForumUserDto {
  readonly id: number
  readonly username: string
  readonly displayName: string
  readonly avatarUrl: string | null
  readonly slug?: string | null | undefined
  readonly joinTime?: string | null | undefined
  readonly commentCount?: number | undefined
  readonly discussionCount?: number | undefined
  readonly usesDefaultAvatar?: boolean | undefined
}

export interface ForumTagDto {
  readonly id: number
  readonly name: string
  readonly slug: string
  readonly color: string | null
  readonly icon: string | null
  readonly isPrimary: boolean
  readonly isHidden: boolean
  readonly discussionCount: number
  readonly description: string | null
  readonly position?: number | null | undefined
  /** Flarum tag permission for the current actor: may start a discussion with this tag. */
  readonly canStartDiscussion: boolean
  /** Flarum tag permission for the current actor: may add this tag to an existing discussion. */
  readonly canAddToDiscussion: boolean
}

export type ForumSubscription = 'follow' | 'ignore' | null

export interface ForumDiscussionDto {
  readonly id: number
  readonly title: string
  readonly slug: string
  readonly commentCount: number
  readonly participantCount: number | null
  readonly createdAt: string | null
  readonly lastPostedAt: string | null
  readonly lastPostNumber: number | null
  readonly author: ForumUserDto | null
  readonly tags: readonly ForumTagDto[]
  readonly canReply: boolean | null
  readonly canRename: boolean | null
  readonly canDelete: boolean | null
  readonly canHide: boolean | null
  readonly isSticky: boolean
  readonly isLocked: boolean
  readonly isApproved: boolean
  readonly canTag: boolean | null
  readonly excerpt: string | null
  readonly subscription: ForumSubscription
  readonly lastReadPostNumber: number | null
  readonly lastReadAt: string | null
}

export interface ForumPostDto {
  readonly id: number
  readonly number: number | null
  readonly contentType: string
  readonly contentHtml: string | null
  /** Raw Markdown source for editing when the actor may edit (Flarum exposes it only to editors). */
  readonly rawContent: string | null
  readonly createdAt: string | null
  readonly editedAt: string | null
  readonly canEdit: boolean | null
  readonly canDelete: boolean | null
  readonly canHide: boolean | null
  readonly author: ForumUserDto | null
  readonly isHidden: boolean | null
  readonly isApproved: boolean
  readonly canLike: boolean
  readonly canFlag: boolean
  readonly canApprove: boolean
  readonly mentionedByCount: number
  readonly renderFailed: boolean
  readonly likesCount: number
  readonly liked: boolean
  readonly likers: readonly ForumUserDto[]
  readonly flagged: boolean
}

export interface ForumPageDto {
  readonly offset: number
  readonly limit: number
  readonly next: string | null
  readonly prev: string | null
  readonly total: number | null
}

export interface ForumDiscussionListDto {
  readonly items: readonly ForumDiscussionDto[]
  readonly page: ForumPageDto
}

export interface ForumDiscussionDetailDto {
  readonly discussion: ForumDiscussionDto
  readonly posts: readonly ForumPostDto[]
  readonly postsPage: { readonly next: string | null }
}

export interface ForumRulesDto {
  readonly minPrimaryTags: number
  readonly maxPrimaryTags: number
  readonly minSecondaryTags: number
  readonly maxSecondaryTags: number
  readonly searchMinLength: number
  readonly displayNameDriver: string | null
  readonly allowUsernameMentionFormat: boolean
  readonly canSearchUsers: boolean
  readonly canStartDiscussion: boolean
}

export interface ForumWelcomeDto {
  readonly title: string
  readonly message: string
}

export interface ForumBootstrapDto {
  readonly enabled: true
  readonly apiBase: string
  readonly authenticated: boolean
  readonly user: ForumUserDto | null
  readonly welcome: ForumWelcomeDto | null
  readonly rules: ForumRulesDto | null
  readonly guestNotice: string | null
  readonly logoUrl: string | null
  readonly logoDarkModeUrl: string | null
}

export interface ForumTagListDto {
  readonly items: readonly ForumTagDto[]
}

export interface ForumNotificationDto {
  readonly id: string
  readonly contentType: string
  readonly content: Readonly<Record<string, unknown>>
  readonly createdAt: string | null
  readonly isRead: boolean
  readonly fromUser: ForumUserDto | null
  readonly subjectType: 'posts' | 'discussions' | null
  readonly subjectId: string | null
}

export interface ForumNotificationListDto {
  readonly items: readonly ForumNotificationDto[]
  readonly page: { readonly offset: number; readonly limit: number; readonly total: number | null }
}

export interface ForumFlagInput {
  readonly type: 'spam' | 'off_topic' | 'inappropriate' | 'other'
  readonly reasonDetail?: string
}

export interface ForumSessionDto {
  readonly authenticated: true
  readonly user: ForumUserDto | null
  readonly expiresIn: number | null
  readonly account?: string
}

export interface ForumLogoutDto {
  readonly ok: true
  readonly revoked: number
  readonly mode: 'keycloak' | 'flarum-token' | 'none'
}

/** A page of user posts (profile activity). */
export interface ForumUserPostsDto {
  readonly items: readonly ForumPostDto[]
  readonly page: { readonly offset: number; readonly limit: number; readonly total: number | null }
}

/** Shell-internal screen model (never touches the host router). */
export type ForumScreen =
  | { readonly name: 'list'; readonly tag?: string; readonly q?: string; readonly sort?: string; readonly following?: boolean }
  | { readonly name: 'tags' }
  | { readonly name: 'detail'; readonly discussionId: number }
  | { readonly name: 'profile'; readonly userId: number }

export type ForumSortKey = '-lastPostedAt' | '-createdAt' | '-commentCount'

/** Replay data for screenshot/tests: same DTOs the bridge returns, frozen at a point in time. */
export interface ForumFixture {
  readonly id: string
  readonly bootstrap: ForumBootstrapDto
  readonly tags: readonly ForumTagDto[]
  readonly discussions: readonly ForumDiscussionDto[]
  readonly details?: Readonly<Record<number, ForumDiscussionDetailDto>>
  /** Pre-baked list pages keyed by `tag|q|sort|following|offset|limit` is optional; a single list is enough for replay. */
  readonly listPages?: Readonly<Record<string, ForumDiscussionListDto>>
  readonly pageTotal?: number | null
}
