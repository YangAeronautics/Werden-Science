import * as React from "react"
import { Check, ChevronDown, ChevronRight, Copy, Database, FolderOpen, FolderSymlink, MessagesSquare } from "lucide-react"
import { Button } from "../../../packages/client/ui-kit/src/client/registry/ui/button.tsx"
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "../../../packages/client/ui-kit/src/client/registry/ui/dialog.tsx"
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "../../../packages/client/ui-kit/src/client/registry/ui/tooltip.tsx"
import { previewLocations, previewStyles, type AddressStyle } from "./storage-layout.ts"
import type { Project } from "./projects.ts"

const defaultStyle: AddressStyle = /Windows/i.test(globalThis.navigator?.userAgent ?? "") ? "windows" : "posix"

export function WorkspaceHint({ children, side = "right" }: { children: React.ReactElement; side?: "right" | "bottom" }) {
  return <TooltipProvider delayDuration={300}>
    <Tooltip>
      <TooltipTrigger asChild>{children}</TooltipTrigger>
      <TooltipContent side={side} align="start" sideOffset={8} collisionPadding={12} className="workspace-hint">
        <strong>OpenScience</strong>
        <code>{previewLocations(defaultStyle).workspace}</code>
        <span>工作区预览 · 所有课题共用</span>
      </TooltipContent>
    </Tooltip>
  </TooltipProvider>
}

const directories = [
  {
    key: "workspace", title: "工作区文件夹", icon: FolderOpen, tag: "课题共享",
    note: "所有科研会话共用此文件夹，切换课题不改变工作区。",
    details: "文献与素材存入 library/，科研对象和各版工作稿存入 objects/。只有主动导出时，才会在 topics/ 下按课题生成交付包。",
  },
  {
    key: "history", title: "会话历史", icon: MessagesSquare, tag: "DSH 管理",
    note: "DSH 默认在这里保存对话。课题只关联会话，不复制原文。",
    details: "如果宿主更换了保存位置或存储方式，以宿主为准。其他 Agent 的历史留在原客户端，只有授权后才会读取。",
  },
  {
    key: "user", title: "用户数据", icon: Database, tag: "受管目录",
    note: "保存个人画像、偏好、智能体配置，以及课题与会话的关联。",
    details: "这是工作区内的隐藏目录。请勿直接编辑或删除数据库。备份研究成果时应包含整个工作区，恢复聊天原文还需要 DSH 的历史与附件。",
  },
] as const

function LocationRow({ row, path, expanded, onToggle }: {
  row: typeof directories[number]
  path: string
  expanded: boolean
  onToggle: () => void
}) {
  const [feedback, setFeedback] = React.useState<{ path: string; ok: boolean } | null>(null)
  const copy = feedback?.path === path ? feedback : null
  const anchor = React.useRef<HTMLElement>(null)
  const id = React.useId()
  React.useEffect(() => {
    if (!feedback) return
    const timer = window.setTimeout(() => setFeedback(null), 3500)
    return () => window.clearTimeout(timer)
  }, [feedback])
  async function copyPath() {
    try {
      await navigator.clipboard.writeText(path)
      setFeedback({ path, ok: true })
    } catch {
      const element = anchor.current
      if (!element || element.textContent !== path) return
      const range = document.createRange()
      range.selectNodeContents(element)
      const selection = window.getSelection()
      selection?.removeAllRanges()
      selection?.addRange(range)
      setFeedback({ path, ok: false })
    }
  }
  return <section className="location-row" data-location={row.key} aria-label={row.title}>
    <row.icon className="location-icon" size={18} aria-hidden="true" />
    <div className="location-content">
      <button type="button" className="location-heading" aria-expanded={expanded} aria-controls={id} onClick={onToggle}>
        <strong>{row.title}</strong><span>{row.tag}</span><ChevronDown aria-hidden="true" size={14} />
      </button>
      <div className="location-address">
        <code ref={anchor}>{path}</code>
        <Button variant="ghost" size="icon-xs" aria-label={`复制${row.title}示例路径`} title="复制示例路径" onClick={copyPath}>
          {copy?.ok ? <Check /> : <Copy />}
        </Button>
      </div>
      <p>{row.note}</p>
      {copy && <p className="location-copy" role="status">{copy.ok ? "已复制示例路径" : "复制不可用，请手动复制上方路径。"}</p>}
      <div id={id} className="location-more" hidden={!expanded}>{row.details}</div>
    </div>
  </section>
}

export function StorageSettings({ project, managing, onManage, onClose }: {
  project: Project | null
  managing: boolean
  onManage: () => void
  onClose: () => void
}) {
  const [style, setStyle] = React.useState<AddressStyle>(defaultStyle)
  const [expanded, setExpanded] = React.useState({ workspace: false, history: false, user: false })
  const paths = previewLocations(style)
  const opener = React.useRef(document.activeElement)
  const manageButton = React.useRef<HTMLButtonElement>(null)
  const returning = React.useRef(false)
  // Keep the preview state and route, but never stack two modal focus traps.
  if (managing) return null
  return <Dialog open onOpenChange={value => { if (!value) onClose() }}>
    <DialogContent size="lg" className="storage-dialog" aria-modal="true" onOpenAutoFocus={event => {
      if (!returning.current || !manageButton.current) return
      returning.current = false
      event.preventDefault()
      manageButton.current.focus()
    }} onCloseAutoFocus={event => {
      if (returning.current) {
        event.preventDefault()
      } else if (opener.current instanceof HTMLElement && opener.current.isConnected) {
        event.preventDefault()
        opener.current.focus()
      }
    }}>
      <DialogHeader>
        <DialogTitle>工作区与存储</DialogTitle>
        <DialogDescription>以下路径仅供预览。演示课题保存在浏览器中，切换示例不会修改设置或迁移文件。</DialogDescription>
      </DialogHeader>
      <DialogBody>
        <div className="storage-select" role="group" aria-label="示例路径格式">
          {previewStyles.map(option => <Button key={option.key} size="sm" variant={option.key === style ? "secondary" : "ghost"}
            aria-pressed={option.key === style} onClick={() => setStyle(option.key)}>{option.title}</Button>)}
        </div>
        <div className="storage-home"><span>DSH 主目录</span><code>{paths.home}</code></div>
        <div className="storage-rows">
          {directories.map(row => <LocationRow key={row.key} row={row} path={paths[row.key]} expanded={expanded[row.key]}
            onToggle={() => setExpanded(previous => ({ ...previous, [row.key]: !previous[row.key] }))} />)}
        </div>
        <div className="source-link">
          <FolderSymlink size={18} className="location-icon" aria-hidden="true" />
          <div className="location-content"><strong>课题源文件夹</strong>
            <p>{project ? `「${project.title}」已关联 ${project.folders.length} 个。` : "尚未选择课题。"}文件保留在原处，不改变工作区。</p>
          </div>
          {project && <Button ref={manageButton} variant="ghost" size="sm" aria-label="管理当前课题的源文件夹"
            onClick={() => { returning.current = true; onManage() }}>管理<ChevronRight /></Button>}
        </div>
      </DialogBody>
    </DialogContent>
  </Dialog>
}
