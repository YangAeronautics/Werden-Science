import { useLayoutEffect, useState } from 'react'

export interface TopicSession {
  sessionId: string
  topicId: string
  title: string
  presetId?: string
  updatedAt?: number
  running?: boolean
  status?: string
  state?: string
}

export type PendingAction = { sessionId: string; label: string }
export type ObserveTopicPending = (ids: readonly string[], notify: (rows: readonly PendingAction[] | null) => void) => () => void

export function specialistSession(rows: readonly TopicSession[], topicId: string, presetId: string, waiting: ReadonlySet<string>) {
  const rank = (row: TopicSession) => waiting.has(row.sessionId) || row.status === 'waiting_approval' ? 2
    : row.running || row.status === 'running' ? 1 : 0
  return rows.filter(row => row.topicId === topicId && row.presetId === presetId && (!row.state || row.state === 'active'))
    .sort((a, b) => rank(b) - rank(a) || (b.updatedAt ?? 0) - (a.updatedAt ?? 0))[0]
}

export function useTopicPending(topicId: string | undefined, rows: readonly TopicSession[], observe?: ObserveTopicPending) {
  // Ignore unrelated title/clock changes. Never reuse a result across a change in membership.
  const key = JSON.stringify([topicId, rows.map(row => row.sessionId).sort()])
  const [result, setResult] = useState<{ key: string; items: readonly PendingAction[] | null }>()
  useLayoutEffect(() => {
    if (!topicId || !observe || !rows.length) return
    let active = true
    const release = observe(rows.map(row => row.sessionId), items => {
      if (active) setResult({ key, items })
    })
    return () => { active = false; release() }
  }, [key, observe])
  return result?.key === key ? result.items : []
}

export function TopicPendingBar({ actions, agents, disabled, open }: {
  actions: readonly (PendingAction & { presetId: string })[] | null
  agents: readonly { id: string; name: string }[]
  disabled: boolean
  open: (id: string) => void
}) {
  return (
    <div data-slot="topic-pending-actions" role="status"
      className="mx-3 mb-1.5 flex max-h-28 shrink-0 flex-wrap items-center gap-x-3 gap-y-1 overflow-y-auto rounded-lg border border-warning/40 bg-warning/10 px-3 py-1.5 text-xs text-foreground">
      {actions === null ? '暂时无法读取待确认事项' : <>
        <strong className="font-medium">需要你确认 · {actions.length} 项</strong>
        {actions.map(({ sessionId, presetId, label }, i) => (
          <div key={sessionId + ':' + i} className="flex min-w-0 flex-1 basis-64 items-center gap-2">
            <span className="flex min-w-0 flex-1 items-center gap-1.5">
              <span role="img" aria-label="等待你确认" data-slot="research-agent-pending-badge"
                className="size-2 shrink-0 rounded-full bg-warning ring-1 ring-warning/40" />
              <span className="min-w-0 flex-1 truncate">{agents.find(a => a.id === presetId)?.name ?? '科研分身'} · {label}</span>
            </span>
            <button type="button" disabled={disabled} onClick={() => open(sessionId)}
              className="shrink-0 cursor-pointer font-medium text-foreground hover:underline">查看并确认 →</button>
          </div>
        ))}
      </>}
    </div>
  )
}
