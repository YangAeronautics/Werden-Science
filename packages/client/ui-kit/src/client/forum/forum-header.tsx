import { useEffect, useState, type ReactNode } from 'react'
import { Search } from 'lucide-react'
import type { ForumBootstrapDto } from './forum-types.ts'
import { ForumAvatar } from './forum-ui.tsx'

export interface ForumHeaderProps {
  readonly bootstrap: ForumBootstrapDto | null
  readonly query: string
  readonly onSearch: (q: string) => void
  readonly onHome: () => void
  readonly onLogin: () => void
  readonly onLogout: () => void
  readonly notifications?: ReactNode
  readonly fixture: boolean
  /** Embedded in the workbench: the host sidebar already carries the brand lockup, so skip the header brand. */
  readonly embedded?: boolean
}

export function ForumHeader({ bootstrap, query, onSearch, onHome, onLogin, onLogout, notifications, fixture, embedded = false }: ForumHeaderProps) {
  const [value, setValue] = useState(query)
  const [searchOpen, setSearchOpen] = useState(false)
  useEffect(() => {
    setValue(query)
  }, [query])

  const user = bootstrap?.user ?? null
  const authenticated = bootstrap?.authenticated === true && user !== null
  const logoUrl = bootstrap?.logoUrl ?? null
  const logoDark = bootstrap?.logoDarkModeUrl ?? logoUrl

  return (
    <>
      <header className="forum-header" data-slot="forum-header">
        <div className="forum-header-inner">
          {!embedded && (
            <button type="button" className="forum-brand" data-slot="forum-header-brand" onClick={onHome} aria-label="Werden Science 社区 首页">
              {logoUrl !== null
                ? (
                    <>
                      <img className="forum-brand-logo forum-logo-light" src={logoUrl} alt="Werden Science 社区" decoding="async" referrerPolicy="no-referrer" />
                      <img className="forum-brand-logo forum-logo-dark" src={logoDark ?? logoUrl} alt="Werden Science 社区" decoding="async" referrerPolicy="no-referrer" />
                    </>
                  )
                : <span className="forum-brand-text">Werden Science 社区</span>}
            </button>
          )}

          <div className="forum-header-search" data-slot="forum-header-search">
            <form
              className="forum-search-form"
              role="search"
              onSubmit={(event) => {
                event.preventDefault()
                onSearch(value.trim())
              }}
            >
              <Search size={14} aria-hidden="true" />
              <input
                className="forum-search-input"
                type="search"
                value={value}
                onChange={(event) => setValue(event.target.value)}
                placeholder="搜索讨论…"
                aria-label="搜索讨论"
                minLength={2}
              />
            </form>
          </div>

          <div className="forum-header-actions" data-slot="forum-header-actions">
            <button
              type="button"
              className="forum-header-search-toggle"
              aria-label={searchOpen ? '收起搜索' : '展开搜索'}
              aria-expanded={searchOpen}
              onClick={() => setSearchOpen(open => !open)}
            >
              <Search size={17} aria-hidden="true" />
            </button>
            {notifications}
            {authenticated
              ? (
                  <div className="forum-header-user-wrap">
                    <button
                      type="button"
                      className="forum-header-user"
                      data-slot="forum-header-user"
                      onClick={() => { /* F2: user menu (profile / logout) */ }}
                      aria-label={`当前用户 ${user.displayName}`}
                    >
                      <ForumAvatar user={user} size={28} />
                      <span className="forum-header-user-name">{user.displayName}</span>
                    </button>
                    {!fixture && (
                      <button type="button" className="forum-header-link" onClick={onLogout}>退出</button>
                    )}
                  </div>
                )
              : (
                  <button type="button" className="forum-header-link" data-slot="forum-header-login" onClick={onLogin}>登录</button>
                )}
          </div>
        </div>
      </header>
      <div className={searchOpen ? 'forum-mobile-search is-open' : 'forum-mobile-search'}>
        <form
          className="forum-search-form"
          role="search"
          onSubmit={(event) => {
            event.preventDefault()
            setSearchOpen(false)
            onSearch(value.trim())
          }}
        >
          <Search size={14} aria-hidden="true" />
          <input
            className="forum-search-input"
            type="search"
            value={value}
            onChange={(event) => setValue(event.target.value)}
            placeholder="搜索讨论…"
            aria-label="搜索讨论"
          />
        </form>
      </div>
    </>
  )
}
