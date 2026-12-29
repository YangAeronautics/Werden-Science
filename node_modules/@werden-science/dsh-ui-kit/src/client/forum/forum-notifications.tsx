import { useCallback, useEffect, useRef, useState } from 'react'
import { Bell } from 'lucide-react'
import { forumErrorMessage, forumHttp } from './forum-http.ts'
import type { ForumNotificationDto } from './forum-types.ts'
import { formatRelativeTime } from './forum-time.ts'
import { ForumAvatar } from './forum-ui.tsx'

export interface ForumNotificationsProps {
  readonly authenticated: boolean
  readonly onRequireLogin: () => void
  readonly onOpenDiscussion?: (discussionId: number) => void
}

/** Chinese copy derived from the notification type only — upstream-rendered text is never shown. */
export function notificationCopy(item: ForumNotificationDto): string {
  const name = (item.fromUser?.displayName || item.fromUser?.username || '').trim()
  const subject = name === '' ? '' : `${name} `
  switch (item.contentType) {
    case 'postLiked':
      return `${subject}赞了你的帖子`
    case 'newPost':
      return `${subject}回复了你的讨论`
    case 'postMentioned':
      return `${subject}在回复中提到了你`
    case 'userMentioned':
      return `${subject}在讨论中提到了你`
    case 'groupMentioned':
      return `${subject}提到了你所在的用户组`
    case 'discussionRenamed':
      return `${subject}修改了你的讨论标题`
    default:
      return `${subject}有新通知`
  }
}

function discussionIdOf(item: ForumNotificationDto): number | null {
  const raw = item.content['discussionId']
  if (typeof raw === 'number' && Number.isSafeInteger(raw) && raw > 0) return raw
  if (typeof raw === 'string' && /^\d+$/.test(raw)) {
    const id = Number(raw)
    if (Number.isSafeInteger(id) && id > 0) return id
  }
  if (item.subjectType === 'discussions' && item.subjectId !== null && /^\d+$/.test(item.subjectId)) {
    const id = Number(item.subjectId)
    if (Number.isSafeInteger(id) && id > 0) return id
  }
  return null
}

/**
 * Header bell + notification dropdown. Unread count is derived from the loaded
 * page of notifications (no invented unread API); opening the dropdown refreshes.
 * Mark-read/clear write only through the owner-only forum bridge.
 */
export function ForumNotifications({ authenticated, onOpenDiscussion }: ForumNotificationsProps) {
  const [items, setItems] = useState<readonly ForumNotificationDto[]>([])
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState<'read-all' | 'clear' | null>(null)
  const [reloadTick, setReloadTick] = useState(0)
  const rootRef = useRef<HTMLSpanElement | null>(null)

  const load = useCallback(async (): Promise<void> => {
    setLoading(true)
    setError(null)
    try {
      const page = await forumHttp.notifications({ offset: 0, limit: 20 })
      setItems(page.items)
    } catch (cause) {
      setError(forumErrorMessage(cause))
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    if (!authenticated) {
      setItems([])
      setOpen(false)
      setError(null)
      return
    }
    let alive = true
    setLoading(true)
    setError(null)
    forumHttp.notifications({ offset: 0, limit: 20 }).then(page => {
      if (!alive) return
      setItems(page.items)
    }).catch((cause: unknown) => {
      if (!alive) return
      setError(forumErrorMessage(cause))
    }).finally(() => {
      if (alive) setLoading(false)
    })
    return () => {
      alive = false
    }
  }, [authenticated, reloadTick])

  useEffect(() => {
    if (!open) return
    const onPointerDown = (event: MouseEvent): void => {
      const target = event.target as Node | null
      if (target !== null && rootRef.current !== null && !rootRef.current.contains(target)) setOpen(false)
    }
    document.addEventListener('mousedown', onPointerDown)
    return () => {
      document.removeEventListener('mousedown', onPointerDown)
    }
  }, [open])

  if (!authenticated) return null

  const unread = items.filter(item => !item.isRead).length
  const badge = unread > 99 ? '99+' : String(unread)

  function toggle(): void {
    const next = !open
    setOpen(next)
    if (next) setReloadTick(tick => tick + 1)
  }

  async function openItem(item: ForumNotificationDto): Promise<void> {
    if (!item.isRead) {
      const previous = items
      setItems(current => current.map(row => row.id === item.id ? { ...row, isRead: true } : row))
      try {
        await forumHttp.markNotificationRead(item.id)
      } catch (cause) {
        setItems(previous)
        setError(forumErrorMessage(cause))
        return
      }
    }
    const discussionId = discussionIdOf(item)
    if (discussionId !== null && onOpenDiscussion !== undefined) {
      setOpen(false)
      onOpenDiscussion(discussionId)
    }
  }

  async function markAllRead(): Promise<void> {
    if (busy !== null) return
    setBusy('read-all')
    setError(null)
    const previous = items
    setItems(current => current.map(row => ({ ...row, isRead: true })))
    try {
      await forumHttp.markAllNotificationsRead()
    } catch (cause) {
      setItems(previous)
      setError(forumErrorMessage(cause))
    } finally {
      setBusy(null)
    }
  }

  async function clearAll(): Promise<void> {
    if (busy !== null) return
    setBusy('clear')
    setError(null)
    try {
      await forumHttp.clearNotifications()
      setItems([])
    } catch (cause) {
      setError(forumErrorMessage(cause))
    } finally {
      setBusy(null)
    }
  }

  return (
    <span className="forum-notifications" ref={rootRef}>
      <button
        type="button"
        className="forum-notifications-bell"
        data-slot="forum-header-notifications"
        aria-label={unread > 0 ? `通知，${unread} 条未读` : '通知'}
        aria-haspopup="true"
        aria-expanded={open}
        onClick={toggle}
      >
        <Bell size={17} aria-hidden="true" />
        <span
          className={unread > 0 ? 'forum-notifications-badge' : 'forum-notifications-badge is-zero'}
          data-slot="forum-notifications-badge"
          data-count={unread}
          aria-hidden={unread === 0 ? 'true' : undefined}
        >
          {badge}
        </span>
      </button>

      {open && (
        <div className="forum-notifications-panel" data-slot="forum-notifications-dropdown" role="menu" aria-label="通知">
          <div className="forum-notifications-head">
            <span className="forum-notifications-title">通知</span>
            <button
              type="button"
              className="forum-text-button"
              data-slot="forum-notifications-mark-all"
              disabled={unread === 0 || busy !== null}
              onClick={() => { void markAllRead() }}
            >
              全部已读
            </button>
          </div>

          {error !== null && (
            <div className="forum-notifications-error" role="alert">
              <span>{error}</span>
              <button
                type="button"
                className="forum-text-button"
                onClick={() => {
                  if (busy !== null) return
                  if (items.length === 0) setReloadTick(tick => tick + 1)
                  else void load()
                }}
              >
                重试
              </button>
            </div>
          )}

          {loading && items.length === 0 ? (
            <p className="forum-notifications-note" data-slot="forum-notifications-loading">加载中…</p>
          ) : items.length === 0 ? (
            <p className="forum-notifications-note" data-slot="forum-notifications-empty">暂无通知</p>
          ) : (
            <ul className="forum-notifications-list">
              {items.map(item => (
                <li key={item.id} role="none">
                  <button
                    type="button"
                    role="menuitem"
                    className="forum-notification-item"
                    data-slot="forum-notification-item"
                    data-notification-id={item.id}
                    data-read={item.isRead ? 'true' : 'false'}
                    onClick={() => { void openItem(item) }}
                  >
                    <ForumAvatar user={item.fromUser} size={28} />
                    <span className="forum-notification-body">
                      <span className="forum-notification-text">{notificationCopy(item)}</span>
                      <time
                        className="forum-notification-time"
                        dateTime={item.createdAt ?? undefined}
                      >
                        {formatRelativeTime(item.createdAt, Date.now())}
                      </time>
                    </span>
                    {!item.isRead && <span className="forum-notification-dot" aria-label="未读" />}
                  </button>
                </li>
              ))}
            </ul>
          )}

          <div className="forum-notifications-foot">
            <button
              type="button"
              className="forum-text-button"
              data-slot="forum-notifications-clear"
              disabled={items.length === 0 || busy !== null}
              onClick={() => { void clearAll() }}
            >
              清空通知
            </button>
          </div>
        </div>
      )}
    </span>
  )
}

export { discussionIdOf }
