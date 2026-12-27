import { useEffect, useRef, useState, type ReactNode } from 'react'
import type { ForumUserDto } from './forum-types.ts'
import { formatAbsoluteDate } from './forum-time.ts'
import { ForumAvatar } from './forum-ui.tsx'

export interface ForumUserCardProps {
  readonly user: ForumUserDto
  readonly children: ReactNode
  readonly onOpenProfile?: (userId: number) => void
}

/**
 * User card popover: wraps trigger content, opens on click/Enter/Space and
 * closes on outside pointer-down or Escape. The "view profile" action is only
 * rendered when the shell provides `onOpenProfile` (no dead buttons).
 */
export function ForumUserCard({ user, children, onOpenProfile }: ForumUserCardProps) {
  const [open, setOpen] = useState(false)
  const rootRef = useRef<HTMLSpanElement | null>(null)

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

  const name = user.displayName || user.username
  const joined = formatAbsoluteDate(user.joinTime ?? null)

  return (
    <span className="forum-usercard-wrap" ref={rootRef}>
      <span
        className="forum-usercard-trigger"
        role="button"
        tabIndex={0}
        aria-expanded={open}
        aria-haspopup="dialog"
        aria-label={`查看 ${name} 的资料卡`}
        onClick={() => setOpen(current => !current)}
        onKeyDown={(event) => {
          if (event.key === 'Enter' || event.key === ' ') {
            event.preventDefault()
            setOpen(current => !current)
          } else if (event.key === 'Escape') {
            setOpen(false)
          }
        }}
      >
        {children}
      </span>

      {open && (
        <div
          className="forum-usercard"
          data-slot="forum-usercard"
          role="dialog"
          aria-label={`${name} 的资料卡`}
          onKeyDown={(event) => { if (event.key === 'Escape') setOpen(false) }}
        >
          <div className="forum-usercard-head">
            <span className="forum-usercard-avatar" data-slot="forum-usercard-avatar">
              <ForumAvatar user={user} size={64} />
            </span>
            <div className="forum-usercard-identity">
              <p className="forum-usercard-name" data-slot="forum-usercard-name">{name}</p>
              <p className="forum-usercard-username" data-slot="forum-usercard-username">@{user.username}</p>
              {joined !== '' && (
                <p className="forum-usercard-joined" data-slot="forum-usercard-joined">加入于 {joined}</p>
              )}
            </div>
          </div>
          <div className="forum-usercard-stats" data-slot="forum-usercard-stats">
            <span><strong>{user.discussionCount ?? 0}</strong> 主题</span>
            <span><strong>{user.commentCount ?? 0}</strong> 回复</span>
          </div>
          {onOpenProfile !== undefined && (
            <button
              type="button"
              className="forum-text-button forum-usercard-open-profile"
              data-slot="forum-usercard-open-profile"
              onClick={() => {
                setOpen(false)
                onOpenProfile(user.id)
              }}
            >
              查看资料页
            </button>
          )}
        </div>
      )}
    </span>
  )
}
