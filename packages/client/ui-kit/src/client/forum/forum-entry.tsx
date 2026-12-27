import { useEffect, useState } from 'react'
import { forumHttp } from './forum-http.ts'
import { ForumShell, ForumUnavailable } from './forum-shell.tsx'
import { createForumSocialSlots } from './forum-social.tsx'
import { ForumSkeleton } from './forum-ui.tsx'
import type { ForumFixture, ForumScreen } from './forum-types.ts'

export interface ForumEntryProps {
  /** Opens the unified scientific-account login (system browser / OIDC) through the host account module. */
  readonly onLogin?: (() => void) | undefined
  readonly onLogout?: (() => Promise<void> | void) | undefined
  readonly now?: (() => number) | undefined
  /** Replay data for screenshots/tests; absent means live bridge data. */
  readonly fixture?: ForumFixture | null | undefined
  readonly initialScreen?: ForumScreen | undefined
}

/**
 * Entry mounted in the workbench `forumView` slot: probes the owner-only bridge
 * once (`forum/bootstrap`), then renders the shell or a quiet degraded card.
 * A missing/disabled `werden-forum` plugin therefore never logs an error or
 * loops requests; the user can retry from the card.
 */
export function ForumEntry({ onLogin, onLogout, now, fixture, initialScreen }: ForumEntryProps) {
  const replay = fixture !== undefined && fixture !== null
  const [probe, setProbe] = useState<'loading' | 'ready' | 'unavailable'>(replay ? 'ready' : 'loading')
  const [tick, setTick] = useState(0)

  useEffect(() => {
    if (replay) {
      setProbe('ready')
      return
    }
    let alive = true
    setProbe('loading')
    forumHttp.bootstrap().then(() => {
      if (alive) setProbe('ready')
    }).catch(() => {
      if (alive) setProbe('unavailable')
    })
    return () => {
      alive = false
    }
  }, [replay, tick])

  if (probe === 'loading') {
    return (
      <div data-werden-ui="" data-slot="forum-shell" data-forum-state="loading" className="forum-shell-unavailable">
        <ForumSkeleton kind="list" />
      </div>
    )
  }
  if (probe === 'unavailable') {
    return <ForumUnavailable onRetry={() => setTick(value => value + 1)} />
  }
  return (
    <ForumShell
      now={now}
      fixture={fixture}
      onLogin={onLogin}
      onLogout={onLogout}
      social={createForumSocialSlots()}
      initialScreen={initialScreen}
    />
  )
}
