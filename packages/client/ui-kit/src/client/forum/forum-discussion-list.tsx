import { MessageCirclePlus, PenLine } from 'lucide-react'
import type { ForumBootstrapDto, ForumDiscussionDto, ForumTagDto } from './forum-types.ts'
import { ForumDiscussionCard } from './forum-discussion-card.tsx'
import { defaultWelcome, ForumEmpty, ForumErrorCard, ForumSkeleton, tagStyle } from './forum-ui.tsx'
import { forumErrorMessage } from './forum-http.ts'

export const FORUM_SORT_OPTIONS: ReadonlyArray<{ readonly key: string; readonly label: string }> = [
  { key: '-lastPostedAt', label: '最新回复' },
  { key: '-createdAt', label: '最新发布' },
  { key: '-commentCount', label: '最多回复' },
]

export interface ForumListScreenProps {
  readonly bootstrap: ForumBootstrapDto | null
  readonly tags: readonly ForumTagDto[]
  readonly tagHero: ForumTagDto | null
  readonly query: string
  readonly sort: string
  readonly following: boolean
  readonly authenticated: boolean
  readonly items: readonly ForumDiscussionDto[]
  readonly loading: boolean
  readonly error: unknown
  readonly nowMs: number
  readonly hasMore: boolean
  readonly markingAll: boolean
  readonly onSort: (sort: string) => void
  readonly onOpen: (id: number) => void
  readonly onTagClick: (slug: string) => void
  readonly onNewDiscussion: () => void
  readonly onMarkAllRead: () => void
  readonly onRetry: () => void
  readonly onLoadMore: () => void
  readonly onOpenTags: () => void
  readonly onFollowing: () => void
}

export function ForumListScreen(props: ForumListScreenProps) {
  const { bootstrap, tags, tagHero, query, sort, following, authenticated, items, loading, error, nowMs } = props
  const visibleTags = tags.filter(tag => !tag.isHidden)
  const primaryTags = visibleTags.filter(tag => tag.isPrimary)
  const secondaryTags = visibleTags.filter(tag => !tag.isPrimary)
  const activeTagId = tagHero?.id ?? null
  const guestNotice = bootstrap?.guestNotice ?? '登录科研账号即可参与。'
  const showWelcome = tagHero === null && query === '' && !following
  const { title, message } = defaultWelcome(bootstrap)
  const anyUnread = authenticated && items.some(item => (item.lastPostNumber ?? 0) > (item.lastReadPostNumber ?? 0))

  return (
    <div className="forum-index-page">
      {showWelcome && (
        <section className="forum-welcome" data-slot="forum-welcome">
          <div className="forum-welcome-inner">
            <h1 className="forum-welcome-title">{title}</h1>
            <p className="forum-welcome-subtitle">
              {message}{authenticated ? '' : guestNotice}
            </p>
          </div>
        </section>
      )}
      {tagHero !== null && (
        <section className="forum-tag-hero" data-slot="forum-tag-hero">
          <div className="forum-welcome-inner">
            <h1 className="forum-tag-hero-title">{tagHero.name}</h1>
            {tagHero.description !== null && <p className="forum-tag-hero-desc">{tagHero.description}</p>}
          </div>
        </section>
      )}
      {query !== '' && (
        <section className="forum-tag-hero" data-slot="forum-tag-hero">
          <div className="forum-welcome-inner">
            <h1 className="forum-tag-hero-title">搜索：{query}</h1>
            <p className="forum-tag-hero-desc">共找到 {items.length} 篇讨论</p>
          </div>
        </section>
      )}
      {following && (
        <section className="forum-tag-hero" data-slot="forum-tag-hero">
          <div className="forum-welcome-inner">
            <h1 className="forum-tag-hero-title">关注中</h1>
            <p className="forum-tag-hero-desc">你关注的话题有新回复时会出现在这里。</p>
          </div>
        </section>
      )}

      <div className="forum-container">
        <div className="forum-layout">
          <div className="forum-main">
            <div className="forum-toolbar" data-slot="forum-toolbar">
              <div className="forum-sort" data-slot="forum-sort" role="group" aria-label="排序方式">
                {FORUM_SORT_OPTIONS.map(option => (
                  <button
                    key={option.key}
                    type="button"
                    className="forum-sort-item"
                    data-active={sort === option.key ? 'true' : 'false'}
                    data-sort={option.key}
                    onClick={() => props.onSort(option.key)}
                  >
                    {option.label}
                  </button>
                ))}
              </div>
              <div className="forum-toolbar-right">
                {anyUnread && (
                  <button type="button" className="forum-text-button" data-slot="forum-mark-all-read" disabled={props.markingAll} onClick={props.onMarkAllRead}>
                    {props.markingAll ? '处理中…' : '全部已读'}
                  </button>
                )}
                <button
                  type="button"
                  className="forum-new-discussion-compact"
                  data-slot="forum-new-discussion-compact"
                  aria-label="发起讨论"
                  title="发起讨论"
                  onClick={props.onNewDiscussion}
                >
                  <PenLine size={18} aria-hidden="true" />
                </button>
              </div>
            </div>

            {loading && items.length === 0 && <ForumSkeleton kind="list" />}
            {!loading && error !== null && error !== undefined && (
              <ForumErrorCard
                message={errorMessageOf(error)}
                code={errorCodeOf(error)}
                offline={errorCodeOf(error) === 'FORUM_OFFLINE'}
                onRetry={props.onRetry}
              />
            )}
            {!loading && (error === null || error === undefined) && items.length === 0 && (
              <ForumEmpty
                title={query !== ''
                  ? '没有找到相关讨论'
                  : following
                    ? '还没有关注的话题'
                    : tagHero !== null
                      ? '这个标签下还没有讨论'
                      : '还没有讨论'}
                text={query !== ''
                  ? '换一个关键词，或把关键词写到至少 3 个字再试。'
                  : following
                    ? '在讨论页点「关注」后，这里会列出你关注的话题。'
                    : '第一篇可以是你的安装记录、一次检索，或一个没想通的问题。点「发起讨论」开始写。'}
              />
            )}
            {items.length > 0 && (
              <ul className="forum-discussion-list" data-slot="forum-discussion-list">
                {items.map(item => (
                  <ForumDiscussionCard
                    key={item.id}
                    discussion={item}
                    authenticated={authenticated}
                    nowMs={nowMs}
                    onOpen={props.onOpen}
                    onTagClick={props.onTagClick}
                  />
                ))}
              </ul>
            )}
            {items.length > 0 && props.hasMore && (
              <button type="button" className="forum-load-more" data-slot="forum-load-more" onClick={props.onLoadMore}>
                加载更多
              </button>
            )}
          </div>

          <aside className="forum-sidebar" data-slot="forum-sidebar">
            <button type="button" className="forum-button-primary forum-new-discussion" data-slot="forum-new-discussion" onClick={props.onNewDiscussion}>
              <MessageCirclePlus size={16} aria-hidden="true" />发起讨论
            </button>
            <nav className="forum-tag-nav" data-slot="forum-tag-nav" aria-label="标签导航">
              <button
                type="button"
                className="forum-tag-nav-item"
                data-slot="forum-tag-nav-item"
                data-tag-id="all"
                data-active={activeTagId === null && !following ? 'true' : 'false'}
                onClick={() => props.onTagClick('')}
              >
                全部
              </button>
              {primaryTags.map(tag => (
                <button
                  key={tag.id}
                  type="button"
                  className="forum-tag-nav-item"
                  data-slot="forum-tag-nav-item"
                  data-tag-id={tag.id}
                  data-active={activeTagId === tag.id ? 'true' : 'false'}
                  style={tagStyle(tag)}
                  onClick={() => props.onTagClick(tag.slug)}
                >
                  <span className="forum-tag-dot" aria-hidden="true" />{tag.name}
                </button>
              ))}
              {secondaryTags.length > 0 && <div className="forum-tag-nav-separator" aria-hidden="true" />}
              {secondaryTags.map((tag, index) => (
                <button
                  key={tag.id}
                  type="button"
                  className={index === 0 ? 'forum-tag-nav-item forum-tag-nav-first-secondary' : 'forum-tag-nav-item'}
                  data-slot="forum-tag-nav-item"
                  data-tag-id={tag.id}
                  data-secondary="true"
                  data-active={activeTagId === tag.id ? 'true' : 'false'}
                  style={tagStyle(tag)}
                  onClick={() => props.onTagClick(tag.slug)}
                >
                  <span className="forum-tag-dot" aria-hidden="true" />{tag.name}
                </button>
              ))}
            </nav>
            <div className="forum-side-links">
              <button type="button" className="forum-text-button" data-slot="forum-tags-link" onClick={props.onOpenTags}>标签列表</button>
              {authenticated && (
                <button type="button" className="forum-text-button" data-slot="forum-following-link" onClick={props.onFollowing}>关注中</button>
              )}
            </div>
          </aside>
        </div>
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
