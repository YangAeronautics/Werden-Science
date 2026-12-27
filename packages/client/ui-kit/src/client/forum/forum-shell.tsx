import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { forumHttp, forumErrorMessage, isForumClientError, type ForumListQuery } from './forum-http.ts'
import type {
  ForumBootstrapDto,
  ForumDiscussionDetailDto,
  ForumDiscussionDto,
  ForumDiscussionListDto,
  ForumFixture,
  ForumScreen,
  ForumTagDto,
} from './forum-types.ts'
import { ForumDetailScreen, type ForumInternalLink } from './forum-discussion-detail.tsx'
import { ForumHeader } from './forum-header.tsx'
import { ForumListScreen } from './forum-discussion-list.tsx'
import { ForumTagsPage } from './forum-tags-page.tsx'
import type { ForumSocialSlots } from './forum-social.tsx'
import { ForumEmpty, ForumErrorCard, ForumLoginGuide, ForumSkeleton, ForumUnavailable } from './forum-ui.tsx'

export interface ForumShellProps {
  /** Injectable clock for frozen screenshots/tests. */
  readonly now?: (() => number) | undefined
  /** Replay data (same DTOs as the bridge). Absent means live data through the host bridge. */
  readonly fixture?: ForumFixture | null | undefined
  /** Opens the unified scientific-account login (system browser / OIDC) through the host account module. */
  readonly onLogin?: (() => void) | undefined
  /** Optional hook around logout (defaults to the bridge logout). */
  readonly onLogout?: (() => Promise<void> | void) | undefined
  /** F3 slots (social & notifications). */
  readonly social?: ForumSocialSlots | undefined
  readonly initialScreen?: ForumScreen | undefined
}

interface BootstrapState {
  readonly status: 'loading' | 'ready' | 'error'
  readonly data: ForumBootstrapDto | null
  readonly error?: unknown
}

interface ListState {
  readonly loading: boolean
  readonly error: unknown
  readonly data: ForumDiscussionListDto | null
}

interface DetailState {
  readonly id: number | null
  readonly loading: boolean
  readonly error: unknown
  readonly data: ForumDiscussionDetailDto | null
}

const DEFAULT_LIMIT = 20

function applyRead(discussion: ForumDiscussionDto, overrides: Readonly<Record<number, number>>): ForumDiscussionDto {
  const override = overrides[discussion.id]
  if (override === undefined) return discussion
  if ((discussion.lastReadPostNumber ?? 0) >= override) return discussion
  return { ...discussion, lastReadPostNumber: override }
}

function timeOf(value: string | null): number {
  if (value === null) return 0
  const parsed = Date.parse(value)
  return Number.isFinite(parsed) ? parsed : 0
}

function fixtureList(fixture: ForumFixture, screen: ForumScreen, limit: number): ForumDiscussionListDto | null {
  if (screen.name !== 'list') return null
  const sort = screen.sort ?? '-lastPostedAt'
  const key = `${screen.tag ?? ''}|${screen.q ?? ''}|${sort}|${screen.following === true ? '1' : '0'}|0|${limit}`
  const frozen = fixture.listPages?.[key]
  if (frozen !== undefined) return frozen
  let items = fixture.discussions.slice()
  if (screen.tag !== undefined && screen.tag !== '') {
    items = items.filter(discussion => discussion.tags.some(tag => tag.slug === screen.tag))
  }
  if (screen.q !== undefined && screen.q.trim() !== '') {
    const needle = screen.q.trim().toLowerCase()
    items = items.filter(discussion => discussion.title.toLowerCase().includes(needle) || (discussion.excerpt ?? '').toLowerCase().includes(needle))
  }
  if (screen.following === true) items = items.filter(discussion => discussion.subscription === 'follow')
  items.sort((a, b) => {
    if (sort === '-createdAt') return timeOf(b.createdAt) - timeOf(a.createdAt)
    if (sort === '-commentCount') return b.commentCount - a.commentCount
    return timeOf(b.lastPostedAt ?? b.createdAt) - timeOf(a.lastPostedAt ?? a.createdAt)
  })
  const total = items.length
  const page = items.slice(0, limit)
  return {
    items: page,
    page: { offset: 0, limit, next: total > page.length ? 'fixture-next' : null, prev: null, total },
  }
}

/**
 * Native forum shell (DESIGN §1–§5). Rendered inside `research-forum-view`,
 * it owns its scrolling and screens; all data comes from the owner-only bridge
 * (`forumHttp`) or a frozen fixture. No token ever reaches this component.
 */
export function ForumShell({ now, fixture, onLogin, onLogout, social, initialScreen }: ForumShellProps) {
  const live = fixture === undefined || fixture === null
  const [screen, setScreen] = useState<ForumScreen>(initialScreen ?? { name: 'list' })
  const [boot, setBoot] = useState<BootstrapState>(live ? { status: 'loading', data: null } : { status: 'ready', data: fixture.bootstrap })
  const [bootTick, setBootTick] = useState(0)
  const [tags, setTags] = useState<readonly ForumTagDto[]>(live ? [] : fixture.tags)
  const [limit, setLimit] = useState(DEFAULT_LIMIT)
  const [reloadTick, setReloadTick] = useState(0)
  const [listState, setListState] = useState<ListState>({ loading: live, error: null, data: null })
  const [detailState, setDetailState] = useState<DetailState>({ id: null, loading: false, error: null, data: null })
  const [readOverrides, setReadOverrides] = useState<Readonly<Record<number, number>>>({})
  const [loginGuideOpen, setLoginGuideOpen] = useState(false)
  const [markingAll, setMarkingAll] = useState(false)
  const [actionError, setActionError] = useState<string | null>(null)
  const markedRef = useRef<Set<string>>(new Set())
  /** Last-read position as first observed when opening a discussion (keeps the divider stable for this visit). */
  const initialReadRef = useRef<Record<number, number | null>>({})
  const nowMs = now === undefined ? Date.now() : now()

  const bootstrap = boot.data
  const authenticated = bootstrap?.authenticated === true && bootstrap.user !== null

  // Bootstrap + tags (live only).
  useEffect(() => {
    if (!live) return
    let alive = true
    setBoot(previous => ({ status: 'loading', data: previous.data }))
    Promise.all([
      forumHttp.bootstrap(),
      forumHttp.tags().catch(() => ({ items: [] as ForumTagDto[] })),
    ]).then(([nextBootstrap, nextTags]) => {
      if (!alive) return
      setBoot({ status: 'ready', data: nextBootstrap })
      setTags(nextTags.items)
    }).catch((error: unknown) => {
      if (!alive) return
      setBoot({ status: 'error', data: null, error })
    })
    return () => {
      alive = false
    }
  }, [live, bootTick])

  const listQuery: ForumListQuery = useMemo(() => ({
    ...(screen.name === 'list'
      ? {
          ...(screen.tag !== undefined && screen.tag !== '' ? { tag: screen.tag } : {}),
          ...(screen.q !== undefined && screen.q !== '' ? { q: screen.q } : {}),
          ...(screen.following === true ? { subscription: 'following' as const } : {}),
          sort: screen.sort ?? '-lastPostedAt',
        }
      : {}),
    offset: 0,
    limit,
  }), [screen, limit])

  // List data (live). The effect only runs on list screens.
  useEffect(() => {
    if (!live || screen.name !== 'list' || boot.status !== 'ready') return
    let alive = true
    setListState(previous => ({ loading: true, error: null, data: previous.data }))
    forumHttp.discussions(listQuery).then(data => {
      if (!alive) return
      setListState({ loading: false, error: null, data })
    }).catch((error: unknown) => {
      if (!alive) return
      setListState({ loading: false, error, data: null })
    })
    return () => {
      alive = false
    }
    // `listQuery` is derived from `screen` and `limit`; keep the dependency list explicit for lint.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [live, screen, limit, reloadTick, boot.status])

  // Detail data.
  useEffect(() => {
    if (screen.name !== 'detail') return
    const id = screen.discussionId
    if (!live) {
      const frozen = fixture.details?.[id] ?? null
      if (frozen !== null) initialReadRef.current[id] = frozen.discussion.lastReadPostNumber
      setDetailState({
        id,
        loading: false,
        error: frozen === null ? { code: 'FORUM_NOT_FOUND', status: 404, message: 'content not found' } : null,
        data: frozen,
      })
      return
    }
    if (boot.status === 'loading') return
    if (boot.status === 'error') return
    let alive = true
    setDetailState(previous => ({ id, loading: true, error: null, data: previous.id === id ? previous.data : null }))
    forumHttp.discussion(id).then(data => {
      if (!alive) return
      initialReadRef.current[id] = data.discussion.lastReadPostNumber
      setDetailState({ id, loading: false, error: null, data })
    }).catch((error: unknown) => {
      if (!alive) return
      setDetailState({ id, loading: false, error, data: null })
    })
    return () => {
      alive = false
    }
  }, [screen, live, fixture, reloadTick, boot.status])

  const fixtureListResult = useMemo(
    () => (live ? null : fixtureList(fixture, screen, limit)),
    [live, fixture, screen, limit],
  )

  const listResult = live ? listState.data : fixtureListResult
  const listItems = useMemo(
    () => (listResult?.items ?? []).map(item => applyRead(item, readOverrides)),
    [listResult, readOverrides],
  )

  const detailView = useMemo<ForumDiscussionDetailDto | null>(() => {
    const data = detailState.data
    if (data === null) return null
    return { ...data, discussion: applyRead(data.discussion, readOverrides) }
  }, [detailState.data, readOverrides])

  // Persist the read position once the reader reaches the end of the loaded posts.
  useEffect(() => {
    if (!authenticated || screen.name !== 'detail' || detailView === null) return
    const discussion = detailView.discussion
    const maxNumber = Math.max(discussion.lastPostNumber ?? 0, ...detailView.posts.map(post => post.number ?? 0))
    const lastRead = discussion.lastReadPostNumber ?? 0
    if (maxNumber <= lastRead) return
    const key = `${discussion.id}:${maxNumber}`
    if (markedRef.current.has(key)) return
    markedRef.current.add(key)
    setReadOverrides(previous => ({ ...previous, [discussion.id]: Math.max(previous[discussion.id] ?? 0, maxNumber) }))
    if (live) {
      forumHttp.markRead(discussion.id, maxNumber).catch(() => {
        markedRef.current.delete(key)
      })
    }
  }, [authenticated, screen, detailView, live])

  const requireLogin = useCallback(() => {
    setLoginGuideOpen(true)
  }, [])

  const handleLoginDirect = useCallback(() => {
    if (onLogin !== undefined) onLogin()
    else setLoginGuideOpen(true)
  }, [onLogin])

  const handleLogout = useCallback(async () => {
    setActionError(null)
    try {
      if (onLogout !== undefined) await onLogout()
      else if (live) await forumHttp.logout()
    } catch (error) {
      setActionError(forumErrorMessage(error))
      return
    }
    setBoot(previous => ({
      status: previous.status,
      data: previous.data === null ? null : { ...previous.data, authenticated: false, user: null },
    }))
  }, [live, onLogout])

  const handleSearch = useCallback((q: string) => {
    setLoginGuideOpen(false)
    setLimit(DEFAULT_LIMIT)
    setScreen(q.trim() === '' ? { name: 'list' } : { name: 'list', q: q.trim() })
  }, [])

  const openScreen = useCallback((next: ForumScreen) => {
    setLoginGuideOpen(false)
    setActionError(null)
    setLimit(DEFAULT_LIMIT)
    setScreen(next)
  }, [])

  const openDiscussion = useCallback((id: number) => openScreen({ name: 'detail', discussionId: id }), [openScreen])
  const openTag = useCallback((slug: string) => {
    openScreen(slug === '' ? { name: 'list' } : { name: 'list', tag: slug })
  }, [openScreen])
  const handleHome = useCallback(() => openScreen({ name: 'list' }), [openScreen])

  const handleInternalLink = useCallback((link: ForumInternalLink) => {
    if (link.kind === 'discussion') {
      const id = Number(link.ref)
      if (Number.isSafeInteger(id) && id > 0) openDiscussion(id)
      return
    }
    if (link.kind === 'tag') {
      openTag(link.ref)
      return
    }
    const userId = Number(link.ref)
    if (social?.Profile !== undefined && Number.isSafeInteger(userId) && userId > 0) {
      openScreen({ name: 'profile', userId })
    }
  }, [openDiscussion, openTag, openScreen, social])

  const handleNewDiscussion = useCallback(() => {
    // F1 ships read-only shell; composing arrives in F2. Guests get the login guide.
    requireLogin()
  }, [requireLogin])

  const handleSort = useCallback((sort: string) => {
    if (screen.name !== 'list') return
    setLimit(DEFAULT_LIMIT)
    setScreen({ ...screen, sort })
  }, [screen])

  const handleMarkAllRead = useCallback(async () => {
    if (screen.name !== 'list') return
    setActionError(null)
    setMarkingAll(true)
    try {
      if (live) {
        await forumHttp.markAllRead({
          ...(screen.tag !== undefined && screen.tag !== '' ? { tag: screen.tag } : {}),
          ...(screen.q !== undefined && screen.q !== '' ? { q: screen.q } : {}),
          ...(screen.following === true ? { subscription: 'following' as const } : {}),
        })
      }
      setReadOverrides(previous => {
        const next: Record<number, number> = { ...previous }
        for (const item of listResult?.items ?? []) next[item.id] = item.lastPostNumber ?? 0
        return next
      })
    } catch (error) {
      setActionError(forumErrorMessage(error))
    } finally {
      setMarkingAll(false)
    }
  }, [live, screen, listResult])

  const tagHero = screen.name === 'list' && screen.tag !== undefined
    ? tags.find(tag => tag.slug === screen.tag) ?? null
    : null

  const currentError: unknown = screen.name === 'list'
    ? listState.error
    : screen.name === 'detail'
      ? detailState.error
      : null
  const errorCode = isForumClientError(currentError) ? currentError.code : undefined
  const rootState: 'loading' | 'ready' | 'empty' | 'error' | 'offline' = boot.status === 'loading'
    ? 'loading'
    : boot.status === 'error'
      ? 'error'
      : currentError !== null && currentError !== undefined
        ? (errorCode === 'FORUM_OFFLINE' ? 'offline' : 'error')
        : screen.name === 'list' && listResult !== null && listResult.items.length === 0 && !listState.loading
          ? 'empty'
          : 'ready'

  const activeScreenName = loginGuideOpen ? 'login-guide' : screen.name
  const headerQuery = screen.name === 'list' ? (screen.q ?? '') : ''
  const NotificationsSlot = social?.HeaderNotifications
  const detailInitialRead = detailState.id === null ? null : (initialReadRef.current[detailState.id] ?? null)

  return (
    <div
      data-werden-ui=""
      data-slot="forum-shell"
      data-forum-theme="paper"
      data-forum-state={rootState}
      {...(fixture !== undefined && fixture !== null ? { 'data-forum-fixture': fixture.id } : {})}
    >
      <ForumHeader
        bootstrap={bootstrap}
        query={headerQuery}
        onSearch={handleSearch}
        onHome={handleHome}
        onLogin={handleLoginDirect}
        onLogout={() => { void handleLogout() }}
        notifications={NotificationsSlot !== undefined
          ? <NotificationsSlot authenticated={authenticated} onRequireLogin={requireLogin} />
          : undefined}
        fixture={!live}
      />

      <main className="forum-page" data-slot="forum-screen" data-screen={activeScreenName}>
        {boot.status === 'loading' && (
          <div className="forum-container" style={{ paddingTop: 26 }}>
            <ForumSkeleton kind="list" />
          </div>
        )}
        {boot.status === 'error' && (
          <div className="forum-container" style={{ paddingTop: 26 }}>
            <ForumErrorCard
              message={forumErrorMessage(boot.error)}
              code={isForumClientError(boot.error) ? boot.error.code : undefined}
              offline={isForumClientError(boot.error) && boot.error.code === 'FORUM_OFFLINE'}
              onRetry={() => setBootTick(tick => tick + 1)}
            />
          </div>
        )}
        {boot.status === 'ready' && loginGuideOpen && (
          <ForumLoginGuide onClose={() => setLoginGuideOpen(false)} onLogin={onLogin} />
        )}
        {boot.status === 'ready' && !loginGuideOpen && screen.name === 'list' && (
          <>
            {actionError !== null && (
              <div className="forum-container">
                <div className="forum-inline-error" role="alert">{actionError}</div>
              </div>
            )}
            <ForumListScreen
              bootstrap={bootstrap}
              tags={tags}
              tagHero={tagHero}
              query={screen.q ?? ''}
              sort={screen.sort ?? '-lastPostedAt'}
              following={screen.following === true}
              authenticated={authenticated}
              items={listItems}
              loading={live ? listState.loading : false}
              error={live ? listState.error : null}
              nowMs={nowMs}
              hasMore={(listResult?.page.next ?? null) !== null}
              markingAll={markingAll}
              onSort={handleSort}
              onOpen={openDiscussion}
              onTagClick={openTag}
              onNewDiscussion={handleNewDiscussion}
              onMarkAllRead={() => { void handleMarkAllRead() }}
              onRetry={() => setReloadTick(tick => tick + 1)}
              onLoadMore={() => setLimit(previous => previous + DEFAULT_LIMIT)}
              onOpenTags={() => openScreen({ name: 'tags' })}
              onFollowing={() => openScreen({ name: 'list', following: true })}
            />
          </>
        )}
        {boot.status === 'ready' && !loginGuideOpen && screen.name === 'tags' && (
          <ForumTagsPage tags={tags} onTagClick={openTag} onBack={handleHome} />
        )}
        {boot.status === 'ready' && !loginGuideOpen && screen.name === 'detail' && (
          <ForumDetailScreen
            detail={detailView}
            loading={live ? detailState.loading : false}
            error={detailState.error}
            initialLastRead={detailInitialRead}
            authenticated={authenticated}
            nowMs={nowMs}
            social={social}
            onBack={handleHome}
            onRetry={() => setReloadTick(tick => tick + 1)}
            onTagClick={openTag}
            onInternalLink={handleInternalLink}
            onRequireLogin={requireLogin}
          />
        )}
        {boot.status === 'ready' && !loginGuideOpen && screen.name === 'profile' && (
          social?.Profile !== undefined
            ? (
                <social.Profile
                  userId={screen.userId}
                  onBack={handleHome}
                  authenticated={authenticated}
                  onRequireLogin={requireLogin}
                  onOpenDiscussion={openDiscussion}
                />
              )
            : (
                <div className="forum-container" style={{ paddingTop: 26 }}>
                  <ForumEmpty title="用户资料页暂未启用" text="启用论坛社交组件后即可查看用户资料。" />
                </div>
              )
        )}
      </main>
    </div>
  )
}

export { ForumUnavailable }
