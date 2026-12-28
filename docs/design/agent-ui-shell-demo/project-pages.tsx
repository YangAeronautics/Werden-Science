import * as React from "react"
import { ArrowLeft, ArrowUpDown, Atom, Folder, FolderCog, FolderOpen, Plus, Search, Settings } from "lucide-react"
import { SessionList, type SessionGroupBy, type SessionListItem } from "../../../packages/client/ui-kit/src/client/registry/blocks/session/session-list.tsx"
import { Button } from "../../../packages/client/ui-kit/src/client/registry/ui/button.tsx"
import { Input } from "../../../packages/client/ui-kit/src/client/registry/ui/input.tsx"
import { Item } from "../../../packages/client/ui-kit/src/client/registry/ui/item.tsx"
import type { Project } from "./projects.ts"
import { SessionRow } from "../../../packages/client/ui-kit/src/client/registry/blocks/session/session-row.tsx"
import { archiveRows } from "./session-library.tsx"
import { WorkspaceHint } from "./storage-settings.tsx"

function activity(iso?: string | null) {
  if (!iso) return "尚未打开"
  const date = new Date(iso)
  if (!Number.isFinite(date.getTime())) return "时间未知"
  const days = Math.floor((Date.now() - date.getTime()) / 86_400_000)
  if (days < 1) return "今天"
  if (days === 1) return "昨天"
  return days < 30 ? `${days} 天前` : date.toLocaleDateString("zh-CN")
}

export function ProjectFrame({ screen, children, onHome, onSettings }: {
  screen: "projects" | "sessions"
  children: React.ReactNode
  onHome: () => void
  onSettings: () => void
}) {
  return (
    <div data-takeover={screen} className="project-frame">
      <header className="project-bar">
        <WorkspaceHint side="bottom">
          <button type="button" className="project-brand" onClick={onHome} aria-label="OpenScience · 返回工作台">
            <Atom size={17} aria-hidden="true" />OpenScience
          </button>
        </WorkspaceHint>
        <span className="local-endpoint"><span />{window.location.host || "离线"}</span>
        <Button variant="ghost" size="icon-sm" aria-label="设置" onClick={onSettings}><Settings /></Button>
        <Button className="desk-return" variant="ghost" size="sm" onClick={onHome}>返回工作台</Button>
      </header>
      <main className="project-page" key={screen}>{children}</main>
    </div>
  )
}

export function ProjectsPage({ projects, onCreate, onOpen }: {
  projects: Project[]
  onCreate: () => void
  onOpen: (project: Project) => void
}) {
  const [query, setQuery] = React.useState("")
  const [alphabetical, setAlphabetical] = React.useState(false)
  const needle = query.trim().toLocaleLowerCase()
  const rows = projects.filter(project => [project.title, project.id, project.question ?? "", ...project.folders.map(folder => folder.name)]
    .some(text => text.toLocaleLowerCase().includes(needle)))
  if (alphabetical) rows.sort((a, b) => a.title.localeCompare(b.title, "zh-CN"))
  return (
    <section data-slot="topic-list" aria-labelledby="project-title">
      <div className="project-heading">
        <div><h1 id="project-title">课题</h1><p>集中管理各个课题的会话与源文件夹。</p></div>
        <Button onClick={onCreate}><Plus />新建课题</Button>
      </div>
      <div className="project-search">
        <Search size={16} aria-hidden="true" />
        <Input type="search" aria-label="搜索课题" placeholder="按名称、源文件夹或 ID 搜索课题" value={query} onChange={event => setQuery(event.target.value)} />
        <Button size="icon-sm" variant="ghost" aria-label={`课题排序：${alphabetical ? "名称顺序" : "最近打开"}`} title={alphabetical ? "按最近打开排序" : "按名称排序"} onClick={() => setAlphabetical(!alphabetical)}><ArrowUpDown /></Button>
      </div>
      <div className="project-rows">
        {rows.map(project => (
          <Item key={project.id} asChild variant="outline" size="sm">
            <button type="button" onClick={() => onOpen(project)}>
              <strong>{project.title}</strong>
              <span>{project.sessions.length} 个会话　·　最近活动 {activity(project.lastOpenedAt)}
                {project.folders.length > 0 && `　·　${project.folders.length} 个源文件夹`}
              </span>
              {needle && project.folders.some(folder => folder.name.toLowerCase().includes(needle)) &&
                <span>{project.folders.filter(folder => folder.name.toLowerCase().includes(needle)).map(folder => folder.name).join("、")}</span>}
            </button>
          </Item>
        ))}
        {!rows.length && <p role="status">{needle ? "没有匹配的课题。" : "还没有课题。"}{needle && <Button variant="ghost" onClick={() => setQuery("")}>清除搜索</Button>}</p>}
      </div>
    </section>
  )
}

export function SessionsPage({ project, starting, onBack, onFolders, onStart, onLibrary, onOpen }: {
  project: Project
  starting: boolean
  onBack: () => void
  onFolders: () => void
  onStart: () => void
  onLibrary: (id?: string) => void
  onOpen: (session: SessionListItem) => void
}) {
  const [groupBy, setGroupBy] = React.useState<SessionGroupBy>("day")
  return (
    <>
      <Button className="projects-back" variant="ghost" size="sm" onClick={onBack}><ArrowLeft />全部课题</Button>
      <div className="project-heading">
        <div><h1>{project.title}</h1>{project.question && <p>{project.question}</p>}</div>
        <Button disabled={starting} onClick={onStart}><Plus />新建会话</Button>
      </div>
      <section aria-label="源文件夹" className="project-sources">
        <div className="sources-heading">
          <strong><FolderOpen size={16} />源文件夹 · {project.folders.length}</strong>
          <Button variant="ghost" size="sm" onClick={onFolders}><FolderCog />{project.folders.length ? "管理源文件夹" : "添加源文件夹"}</Button>
        </div>
        {project.folders.map((folder, index) => (
          <div className="source-summary" key={folder.id}>
            <Folder size={15} aria-hidden="true" /><span>{folder.name}</span>
            {project.folders.filter(item => item.name === folder.name).length > 1 && <small>目录 {index + 1}</small>}
            {!folder.handle && <small>仅记录目录名</small>}
          </div>
        ))}
      </section>
      <SessionList
        items={project.sessions}
        groupBy={groupBy}
        label={`课题会话 · ${project.sessions.length}`}
        actions={<div className="session-actions">
          <Button size="sm" variant="ghost" onClick={() => onLibrary()}>会话库</Button>
          {project.sessions.length > 1 && <Button size="sm" variant="outline" onClick={() => setGroupBy(groupBy === "day" ? "project" : "day")}>
            按{groupBy === "day" ? "项目" : "天"}分组
          </Button>}
        </div>}
        emptyTitle="这个课题还没有会话"
        emptyDescription="新建一条会话，或从会话库关联已有记录。"
        onSelect={id => {
          const session = project.sessions.find(item => item.id === id)
          if (session) onOpen(session)
        }}
      />
      {project.references.length > 0 && <section className="project-linked" aria-label="关联已有会话">
        <h2>关联已有会话 · {project.references.length}</h2>
        {archiveRows.filter(row => project.references.includes(row.id)).map(row => <SessionRow key={row.id} session={row} onSelect={onLibrary} />)}
      </section>}
    </>
  )
}
