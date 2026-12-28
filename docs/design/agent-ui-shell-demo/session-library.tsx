import * as React from "react"
import { ArrowLeft, Archive, Link2, Unlink } from "lucide-react"
import { DEFAULT_SOURCES, DEFAULT_SELECTED_PARTS, reasonLabel } from "../../../packages/client/ui-kit/src/client/registry/blocks/agent-ui/topic-session-library/session-library-data.ts"
import { SessionList, type SessionListItem } from "../../../packages/client/ui-kit/src/client/registry/blocks/session/session-list.tsx"
import { SessionTranscript, type SessionTranscriptMessage } from "../../../packages/client/ui-kit/src/client/registry/blocks/session/session-transcript.tsx"
import { Button } from "../../../packages/client/ui-kit/src/client/registry/ui/button.tsx"
import { Input } from "../../../packages/client/ui-kit/src/client/registry/ui/input.tsx"
import type { Project } from "./projects.ts"

const entries = DEFAULT_SOURCES.flatMap(source => source.sessions.map(session => ({ source, session })))
const examples: Record<string, string[]> = {
  "cdx-1": DEFAULT_SELECTED_PARTS.map(part => part.text),
  "cdx-2": ["气象站是整点观测，街段遮阴率每分钟一条，该怎么对齐？", "先统一时区，再按小时聚合遮阴率，保留每小时有效观测数。"],
  "cc-1": ["睡眠日记里，跨午夜的入睡时间要怎么编码？", "用完整日期和时间计算间隔，把未填写的记录和零点区分开。"],
  "cc-2": ["预注册里如何定义回忆偏差？", "将次日回忆与即时记录的差值设为主指标，先约定正负方向。"],
  "dsh-1": ["画布里怎么表示同一个对象被两个课题引用？", "保留同一个对象标识，在每个课题中分别记录它的挂载位置。"],
  "oc-1": ["怎么检查潮位缺测窗口的插补误差？", "在完整观测段人工遮掉相同长度的窗口，比较插补值与原始记录。"],
}

export const archiveRows = entries.map<SessionListItem>(({ source, session }) => {
  const date = session.updatedAt ? new Date(session.updatedAt) : null
  const day = date?.toLocaleDateString("zh-CN", { month: "long", day: "numeric" }) ?? "日期未知"
  return {
    id: session.id, title: session.title, client: source.label,
    status: source.status === "indexing" ? "verifying" : "idle",
    project: session.directory.split(/[\\/]/).filter(Boolean).at(-1) ?? "未记录目录",
    updatedAt: date?.toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit" }) ?? "—",
    dayKey: date?.toLocaleDateString("sv-SE") ?? "", dayLabel: day,
  }
}).sort((a, b) => b.dayKey.localeCompare(a.dayKey))

function transcript(id: string): SessionTranscriptMessage[] {
  return (examples[id] ?? []).map((markdown, index) => ({
    id: `${id}-${index}`, role: index % 2 ? "assistant" : "user", parts: [{ type: "text", markdown }],
  }))
}

export function SessionLibrary({ project, initialId, onBack, onSave }: {
  project: Project | null
  initialId: string | null
  onBack: () => void
  onSave: (project: Project) => Promise<void>
}) {
  const [query, setQuery] = React.useState("")
  const [source, setSource] = React.useState("all")
  const [recent, setRecent] = React.useState(false)
  const [selectedId, setSelectedId] = React.useState(initialId)
  const [busy, setBusy] = React.useState(false)
  const [error, setError] = React.useState("")
  const agent = DEFAULT_SOURCES.find(item => item.id === source)
  const days = [...new Set(archiveRows.map(row => row.dayKey))].slice(0, 2)
  const needle = query.trim().toLowerCase()
  const rows = archiveRows.filter(row => (!agent || row.client === agent.label) && (!recent || days.includes(row.dayKey)) &&
    [row.title, row.project, row.client].some(value => value?.toLowerCase().includes(needle)))
  const selected = rows.find(row => row.id === selectedId) ?? rows[0]
  const session = entries.find(entry => entry.session.id === selected?.id)?.session
  const linked = selected && project?.references.includes(selected.id)
  async function link() {
    if (!selected || !session?.readable || !project || busy) return
    setBusy(true)
    setError("")
    try {
      const references = linked ? project.references.filter(id => id !== selected.id) : [...project.references, selected.id]
      await onSave({ ...project, references })
    } catch {
      setError("未能保存会话关联，请检查本地存储后重试。")
    } finally {
      setBusy(false)
    }
  }
  return (
    <section className="library-pane" aria-label="全局会话库">
      <Button variant="ghost" size="sm" className="projects-back" onClick={onBack}><ArrowLeft />返回</Button>
      <div className="project-heading">
        <div><h1>会话库</h1><p>{project ? `当前课题：${project.title}` : "跨客户端浏览历史会话。"}</p></div>
        {project && selected && session?.readable && <Button onClick={link} disabled={busy} variant="outline">
          {linked ? <Unlink /> : <Link2 />}{linked ? "解除关联" : "关联到当前课题"}
        </Button>}
      </div>
      {error && <p role="alert">{error}</p>}
      <div className="library-columns">
        <div className="archive-list">
          <Input type="search" value={query} onChange={event => setQuery(event.target.value)} placeholder="搜索会话标题或目录" aria-label="搜索会话" />
          <div className="archive-filters" role="group" aria-label="按来源筛选">
            {[{ id: "all", label: "全部来源" }, ...DEFAULT_SOURCES].map(option => <Button key={option.id} size="xs"
              variant={source === option.id ? "secondary" : "ghost"} aria-pressed={source === option.id} onClick={() => setSource(option.id)}>{option.label}</Button>)}
          </div>
          <div className="archive-filters" role="group" aria-label="按时间筛选">
            <Button size="xs" variant={!recent ? "secondary" : "ghost"} aria-pressed={!recent} onClick={() => setRecent(false)}>全部时间</Button>
            <Button size="xs" variant={recent ? "secondary" : "ghost"} aria-pressed={recent} onClick={() => setRecent(true)}>最近两天</Button>
            <span role="status">{rows.length} 个会话</span>
          </div>
          <SessionList items={rows} {...(selected ? { selectedId: selected.id } : {})} onSelect={setSelectedId}
            emptyTitle={agent?.status === "unreadable" ? "来源暂不可读" : "没有匹配的会话"}
            emptyDescription={agent?.reason ? reasonLabel(agent.reason) : "换一个关键词或来源试试。"} />
        </div>
        {selected && session?.readable ? <SessionTranscript key={selected.id} title={selected.title} status="idle"
          subtitle={`${selected.client} · ${selected.project} · ${selected.dayLabel} ${selected.updatedAt}`} messages={transcript(selected.id)} /> :
          <div className="archive-missing"><Archive /><span>{session ? reasonLabel(session.reason) || "会话没有可读正文" : "未选择会话"}</span></div>}
      </div>
    </section>
  )
}
