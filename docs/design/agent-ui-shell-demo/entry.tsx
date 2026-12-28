import * as React from "react"
import { createRoot } from "react-dom/client"
import {
  Archive, Atom, Blocks, Bot, ChevronLeft, FolderOpen, Library,
  MessageSquare, PanelLeft, PanelRight, Plus, Send, Settings, UserRound,
} from "lucide-react"
import { AgentBrandBoard } from "../../../packages/client/ui-kit/src/client/registry/blocks/agent/agent-brand-board.tsx"
import { SessionRow } from "../../../packages/client/ui-kit/src/client/registry/blocks/session/session-row.tsx"
import { AgentMark } from "../../../packages/client/ui-kit/src/client/registry/ui/agent-mark.tsx"
import { Badge } from "../../../packages/client/ui-kit/src/client/registry/ui/badge.tsx"
import { Button } from "../../../packages/client/ui-kit/src/client/registry/ui/button.tsx"
import { Input } from "../../../packages/client/ui-kit/src/client/registry/ui/input.tsx"
import { PortalContainerProvider } from "../../../packages/client/ui-kit/src/client/registry/ui/portal-container.tsx"
import { StorageSettings, WorkspaceHint } from "./storage-settings.tsx"
import { ProjectFrame, ProjectsPage, SessionsPage } from "./project-pages.tsx"
import { ProjectDialog } from "./project-dialog.tsx"
import { SessionLibrary } from "./session-library.tsx"
import { newProject, projectList, readProjects, writeProject, type Project } from "./projects.ts"
import { PRESETS, sampleProjects } from "./samples.ts"

const nav = [
  { id: "chat", label: "对话", icon: MessageSquare },
  { id: "brands", label: "智能体", icon: Bot },
  { id: "materials", label: "素材库", icon: Library },
  { id: "skills", label: "科研能力库", icon: Blocks },
] as const
const pages = ["projects", "sessions", "library", "chat", "canvas", "brands", "materials", "skills", "wizard"] as const
type Page = typeof pages[number]
function readRoute() {
  const [name, search] = location.hash.slice(1).split("?")
  const params = new URLSearchParams(search)
  const storage = name === "storage"
  const view = storage ? params.get("view") : name
  const page = pages.find(item => item === view && !(storage && item === "wizard")) ?? "chat"
  params.delete("view")
  const baseHash = params.size ? `#${page}?${params}` : `#${page}`
  return { page, storage, baseHash, project: params.get("project"), session: params.get("session"), from: params.get("from"), returnSession: params.get("returnSession") }
}
function go(page: Page, project?: string, session?: string, from?: Page, returnSession?: string) {
  const query = new URLSearchParams()
  if (project) query.set("project", project)
  if (session) query.set("session", session)
  if (from) query.set("from", from)
  if (returnSession) query.set("returnSession", returnSession)
  location.hash = query.size ? `${page}?${query}` : page
}

function App() {
  const [route, setRoute] = React.useState(readRoute)
  const [projects, setProjects] = React.useState<Project[]>(sampleProjects)
  const [load, setLoad] = React.useState<"loading" | "failed" | "ready">("loading")
  const [editing, setEditing] = React.useState<"create" | "folders" | null>(null)
  const [collapsed, setCollapsed] = React.useState(() => window.innerWidth < 740)
  const [detailOpen, setDetailOpen] = React.useState(false)
  const [starting, setStarting] = React.useState(false)
  const [brand, setBrand] = React.useState<string | null>(null)
  const [preset, setPreset] = React.useState<string>(PRESETS[0].label)
  const [drafts, setDrafts] = React.useState<Record<string, string>>({})
  const [notice, setNotice] = React.useState("")
  const { page } = route
  const project = route.project ? projects.find(item => item.id === route.project) : projects[0]
  const active = project?.sessions.find(item => item.id === route.session)
  const draftKey = `${project?.id ?? ""}/${active?.id ?? ""}`
  const draft = drafts[draftKey] ?? ""
  const full = page === "projects" || page === "sessions" || page === "wizard"
  const library = page === "library"
  const showChatTools = page === "chat" || page === "canvas"
  const dialog = page === "wizard" ? "create" : editing

  React.useEffect(() => {
    let mounted = true
    readProjects().then(rows => {
      if (!mounted) return
      setProjects(projectList(sampleProjects, rows))
      setLoad("ready")
    }, () => { if (mounted) setLoad("failed") })
    const change = () => {
      setEditing(null)
      setRoute(readRoute())
    }
    const narrow = window.matchMedia?.("(max-width: 640px)")
    const collapseOnNarrow = () => { if (narrow?.matches) setCollapsed(true) }
    narrow?.addEventListener("change", collapseOnNarrow)
    window.addEventListener("hashchange", change)
    return () => {
      mounted = false
      narrow?.removeEventListener("change", collapseOnNarrow)
      window.removeEventListener("hashchange", change)
    }
  }, [])
  // An overlay is not a new conversation: keep the list, filters, draft and detail pane mounted.
  React.useLayoutEffect(() => {
    setDetailOpen(false)
    setNotice("")
    if (window.innerWidth <= 640) setCollapsed(true)
  }, [route.baseHash])
  React.useEffect(() => {
    if (!notice) return
    const timeout = window.setTimeout(() => setNotice(""), 4000)
    return () => window.clearTimeout(timeout)
  }, [notice])
  React.useEffect(() => {
    const screen = full ? (page === "sessions" ? project?.title ?? "课题" : "全部课题") : library ? "会话库" : active?.title ?? "科研工作台"
    const title = dialog === "folders" ? "管理源文件夹" : dialog === "create" ? "新建课题" : route.storage ? "工作区与存储" : screen
    document.title = `${title} · OpenScience`
  }, [page, project, full, library, active, route.storage, dialog])

  function openStorage() {
    const params = new URLSearchParams(route.baseHash.split("?")[1])
    if (page !== "chat") params.set("view", page)
    history.pushState({ storageOverlay: true }, "", params.size ? `#storage?${params}` : "#storage")
    setRoute(readRoute())
  }
  function closeStorage() {
    // Only go back if this tab actually pushed the overlay. Direct links must stay in the Demo.
    if (history.state?.storageOverlay) return history.back()
    history.replaceState(history.state, "", route.baseHash)
    setRoute(readRoute())
  }
  async function save(next: Project) {
    if (load !== "ready") throw new Error("STORAGE_UNAVAILABLE")
    await writeProject(next)
    setProjects(current => projectList(current, [next]))
  }
  function openLibrary(id?: string) { go("library", project?.id, id, page, active?.id) }
  function leaveLibrary() {
    const to = pages.find(item => item === route.from && item !== "library" && item !== "wizard")
    go(to ?? "chat", project?.id, route.returnSession ?? undefined)
  }
  async function newSession() {
    if (!project || starting) return
    setStarting(true)
    const now = new Date()
    const id = crypto.randomUUID()
    const next: Project = {
      ...project, lastOpenedAt: now.toISOString(), sessionCount: project.sessions.length + 1,
      sessions: [{ id, title: `新会话 ${project.sessions.length + 1}`, status: "idle", project: project.title,
        model: preset, dayKey: now.toLocaleDateString("sv-SE"), dayLabel: now.toLocaleDateString("zh-CN"),
        updatedAt: now.toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit" }) }, ...project.sessions],
    }
    try {
      await save(next)
      go("chat", project.id, id)
    } catch {
      setNotice("无法保存新会话，请检查浏览器存储。")
    } finally {
      setStarting(false)
    }
  }
  function renderWork() {
    if (library) return <SessionLibrary project={project ?? null} initialId={route.session} onBack={leaveLibrary} onSave={save} />
    if (page === "brands") return <AgentBrandBoard title="智能体与客户端" description="按客户端名称、厂牌或类别查找。" selectedId={brand} onSelect={item => setBrand(item.id)} />
    if (page === "materials") return <><h1>素材库</h1><p>尚未连接本地素材库。</p><Button variant="outline" onClick={() => openLibrary()}>打开会话库</Button></>
    if (page === "skills") return <><h1>科研能力库</h1><p>能力预览 · 未连接运行环境</p><div className="desk-toolbar">{["文献检索", "MinerU 解析", "PDF.js 降级", "统计检验", "绘图", "Tavotto", "DigUp", "实验编排"].map(skill => <Badge variant="secondary" key={skill}>{skill}</Badge>)}</div></>
    if (page === "canvas") return <><h1>画布</h1><div className="archive-missing"><p>还没有可展示的课题对象。</p><Button onClick={() => go("chat", project?.id, active?.id)}>回到对话</Button></div></>
    return <>
      <div className="single-session">
        {active ? <>
          <Button variant="ghost" size="sm" onClick={() => go("sessions", project?.id)}><ChevronLeft />课题会话</Button>
          <h1>{active.title}</h1>
          <SessionRow session={active} />
        </> : <h1>这次想弄清楚什么？</h1>}
      </div>
      <div className="compose">
        <Input value={draft} onChange={event => setDrafts({ ...drafts, [draftKey]: event.target.value })} placeholder="描述你的研究问题，或粘贴一段文献结论…" aria-label="研究问题" />
        <div className="desk-toolbar">
          <Badge variant="secondary">{preset}</Badge>
          <span className="text-xs text-muted-foreground">课题：{project?.title ?? "未选择"}</span>
          <Button size="sm" style={{ marginLeft: "auto" }} onClick={() => setNotice("尚未连接 DSH，内容未发送。保留了你的输入。") }><Send />发送</Button>
        </div>
      </div>
      <div className="desk-toolbar" style={{ marginTop: 18 }}>
        <Button variant="outline" size="sm" onClick={() => setEditing("create")}><Plus />新建课题</Button>
        <Button variant="outline" size="sm" onClick={() => go("projects", project?.id, active?.id)}><FolderOpen />全部课题</Button>
        {project && <Button variant="ghost" size="sm" onClick={() => go("sessions", project.id)}><MessageSquare />课题会话</Button>}
      </div>
    </>
  }
  function renderShell() {
    return <div className="demo-shell">
      <aside className={`demo-rail${collapsed ? " is-compact" : ""}`} aria-label="工作台侧栏">
        <WorkspaceHint>
          <button className="rail-item" onClick={() => go("projects", project?.id, active?.id)} aria-label="OpenScience · 全部课题"><Atom size={18} />{!collapsed && <strong>OpenScience</strong>}</button>
        </WorkspaceHint>
        {!collapsed && <Button className="rail-mobile-close" variant="ghost" size="sm" onClick={() => setCollapsed(true)}>收起导航</Button>}
        <nav aria-label="工作台导航">
          {nav.map(({id, label, icon: Icon}) => <button key={id} type="button" title={label} aria-label={label}
            aria-current={(!library && (page === id || (id === "chat" && page === "canvas"))) ? "page" : undefined}
            onClick={() => go(id, project?.id, id === "chat" ? active?.id ?? route.returnSession ?? undefined : undefined)}>
            <Icon size={16} />{!collapsed && label}
          </button>)}
        </nav>
        <div className="rail-history">
          <button className="history-shortcut" type="button" title="会话库" aria-label="会话库" aria-current={library ? "page" : undefined}
            onClick={() => { if (!library) openLibrary(); else if (window.innerWidth <= 640) setCollapsed(true) }}>
            <Archive size={16} />{!collapsed && "会话库"}
          </button>
          <button className="rail-item" title="全部课题" aria-label="全部课题" onClick={() => go("projects", project?.id, active?.id)}><FolderOpen size={16} />{!collapsed && <span>全部课题 · {projects.length}</span>}</button>
        </div>
        {!collapsed && <div className="rail-topics">{projects.map(item => <button key={item.id} type="button" className="rail-item" onClick={() => go("sessions", item.id)}>
          <span>{item.title}</span>
        </button>)}</div>}
        <div style={{ marginTop: "auto" }}>
          <button className="rail-item" aria-label="个人画像" onClick={() => setNotice("尚未连接个人画像。") }><UserRound size={16} />{!collapsed && "个人画像"}</button>
          <button className="rail-item" aria-label="设置" onClick={openStorage}><Settings size={16} />{!collapsed && "设置"}</button>
        </div>
      </aside>
      <div className="desk-main">
        <header className="desk-head">
          <Button variant="ghost" size="icon-sm" aria-label="展开或收起左栏" aria-expanded={!collapsed} onClick={() => setCollapsed(!collapsed)}><PanelLeft /></Button>
          <span className="text-xs text-muted-foreground">{library ? "会话库" : nav.find(item => item.id === page)?.label ?? "画布"}</span>
          <div className="desk-info"><span className="desk-caption">演示数据 · 未连接 DSH</span><Button variant="outline" size="sm" onClick={() => setNotice("当前为本地演示，未连接 DSH。")}>返回 DSH 会话</Button></div>
        </header>
        {showChatTools && <div className="workspace-tools"><div>
          <div className="conversation-switch">
            <div>
              <button aria-pressed={page === "chat"} onClick={() => go("chat", project?.id, active?.id)}>对话<span className="long-mode">（Stream）</span></button>
              <button aria-pressed={page === "canvas"} onClick={() => go("canvas", project?.id, active?.id)}>画布<span className="long-mode">（Canvas）</span></button>
            </div>
            <Button variant="ghost" size="icon-sm" aria-label="展开右侧详情栏" onClick={() => setDetailOpen(!detailOpen)}><PanelRight /></Button>
          </div>
          <div className="desk-toolbar">{PRESETS.map(item => <button key={item.label} aria-pressed={preset === item.label} onClick={() => setPreset(item.label)}>
            <AgentMark brand={item.brand} size="sm" decorative />{item.label}
          </button>)}</div>
        </div></div>}
        <div style={{ display: "flex", flex: 1, minHeight: 0 }}>
          <main key={route.baseHash} style={{ flex: 1, minWidth: 0, overflow: "auto" }}>
            <div className={`desk-stage${library ? " wide" : ""}`}>{renderWork()}</div>
          </main>
          {showChatTools && detailOpen && <aside className="desk-detail" aria-label="会话详情">
            <div className="sources-heading"><strong>会话详情</strong><Button variant="ghost" size="sm" onClick={() => setDetailOpen(false)}>收起</Button></div>
            {active ? <SessionRow session={active} /> : <p>当前未打开会话。</p>}
            {project && <Button variant="outline" onClick={() => go("sessions", project.id)}>查看课题会话</Button>}
          </aside>}
        </div>
      </div>
    </div>
  }
  return <>
    {load === "failed" && <p role="alert" className="storage-alert">无法读取浏览器中的课题。请检查网站存储权限并刷新，未覆盖已有数据。</p>}
    {full ? <ProjectFrame screen={page === "sessions" ? "sessions" : "projects"} onHome={() => go("chat", project?.id, active?.id)} onSettings={openStorage}>
      {load === "loading" ? <p role="status">正在打开课题…</p> : page === "sessions" && project ? <SessionsPage key={project.id} project={project} starting={starting}
        onBack={() => go("projects", project.id)} onStart={newSession} onLibrary={openLibrary} onFolders={() => setEditing("folders")}
        onOpen={session => go("chat", project.id, session.id)} /> :
        <ProjectsPage projects={projects} onCreate={() => setEditing("create")} onOpen={item => go("sessions", item.id)} />}
    </ProjectFrame> : renderShell()}
    {dialog && <ProjectDialog project={dialog === "folders" ? project ?? null : null}
      onClose={() => { setEditing(null); if (page === "wizard") go("projects") }}
      onSave={async (name, folders) => {
        const next = dialog === "folders" && project ? { ...project, folders } : newProject(name, folders)
        await save(next)
        setEditing(null)
        if (dialog === "create") go("sessions", next.id)
      }} />}
    {route.storage && <StorageSettings
      project={load === "ready" && (page !== "projects" || route.project) ? project ?? null : null}
      managing={dialog === "folders"}
      onClose={closeStorage}
      onManage={() => setEditing("folders")} />}
    {notice && <div className="app-notice" role="status">{notice}</div>}
  </>
}

const host = document.getElementById("app")
const portal = document.getElementById("overlays")
if (!host || !portal) throw new Error("Demo mount point missing")
createRoot(host).render(<PortalContainerProvider container={portal}><App /></PortalContainerProvider>)
