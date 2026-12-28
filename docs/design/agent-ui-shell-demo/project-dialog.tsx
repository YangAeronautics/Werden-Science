import * as React from "react"
import { Folder, FolderPlus, X } from "lucide-react"
import { Button } from "../../../packages/client/ui-kit/src/client/registry/ui/button.tsx"
import { Input } from "../../../packages/client/ui-kit/src/client/registry/ui/input.tsx"
import {
  Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from "../../../packages/client/ui-kit/src/client/registry/ui/dialog.tsx"
import { addFolder, folderNames, type Project, type SourceFolder } from "./projects.ts"

interface DirectoryWindow extends Window {
  showDirectoryPicker?: (options: {mode: "read"}) => Promise<FileSystemDirectoryHandle>
}

/** Folder handles stay in the draft until the user saves. No enumeration, no upload. */
export function ProjectDialog({ project, onClose, onSave }: {
  project: Project | null
  onClose: () => void
  onSave: (name: string, folders: SourceFolder[]) => Promise<void>
}) {
  const [name, setName] = React.useState(project?.title ?? "")
  const [folders, setFolders] = React.useState<SourceFolder[]>(project?.folders ?? [])
  const [busy, setBusy] = React.useState<"picker" | "save" | null>(null)
  const [error, setError] = React.useState("")
  const [unsupported, setUnsupported] = React.useState(false)
  const directory = React.useRef<HTMLInputElement>(null)
  const title = React.useRef<HTMLInputElement>(null)
  const opener = React.useRef(document.activeElement)
  const api = window as DirectoryWindow
  const basic = unsupported || typeof api.showDirectoryPicker !== "function"
  const canSubmit = !!name.trim() && !busy

  async function append(entries: SourceFolder[]) {
    let next = folders
    for (const entry of entries) next = await addFolder(next, entry)
    if (next === folders) setError("这个文件夹已关联，无需重复添加。")
    else setFolders(next)
  }
  async function pick() {
    if (busy) return
    setError("")
    if (basic) {
      if (!directory.current || !("webkitdirectory" in directory.current)) {
        setError("当前浏览器不支持选择目录。请在桌面版 Chrome 或 Edge 中打开，或先创建课题。")
        return
      }
      directory.current.click()
      return
    }
    setBusy("picker")
    try {
      const handle = await api.showDirectoryPicker!({mode: "read"})
      await append([{ name: handle.name, handle, id: crypto.randomUUID() }])
    } catch (reason) {
      if (reason instanceof DOMException && reason.name === "AbortError") return
      if (reason instanceof DOMException && reason.name === "NotAllowedError") {
        setError("没有获得读取许可。可重新选择其他目录，或暂不关联。")
      } else if (reason instanceof DOMException && reason.name === "NotSupportedError") {
        setUnsupported(true)
        setError("此浏览器不支持持久目录引用，再次选择可仅记录文件夹名。")
      } else {
        setError("无法打开该目录。请在支持目录选择的浏览器中重试，或暂不关联。")
      }
    } finally {
      setBusy(null)
    }
  }
  async function pickedFiles(event: React.ChangeEvent<HTMLInputElement>) {
    const names = folderNames(Array.from(event.currentTarget.files ?? []))
    event.currentTarget.value = ""
    if (!names.length) { setError("没有取得文件夹名，请选择非空目录。"); return }
    await append(names.map(folder => ({ name: folder, id: crypto.randomUUID() })))
  }
  async function submit(event: React.FormEvent) {
    event.preventDefault()
    if (!canSubmit) return
    setError("")
    setBusy("save")
    try {
      await onSave(name.trim(), folders)
    } catch (reason) {
      setBusy(null)
      setError(reason instanceof DOMException && reason.name === "DataCloneError"
        ? "浏览器无法保存这个目录引用。请移除该目录，或换用桌面版 Chrome 或 Edge 重试。"
        : "未能保存，草稿已保留。请检查浏览器存储权限和剩余空间后重试。")
    }
  }
  return <Dialog open onOpenChange={open => { if (!open && busy !== "save") onClose() }}>
    <DialogContent size="md" className="project-dialog" showCloseButton={busy !== "save"}
      onOpenAutoFocus={event => { if (title.current) { event.preventDefault(); title.current.focus() } }}
      onCloseAutoFocus={event => {
        if (opener.current instanceof HTMLElement && opener.current.isConnected) {
          event.preventDefault()
          opener.current.focus()
        }
      }}>
      <DialogHeader>
        <DialogTitle>{project ? "管理源文件夹" : "新建课题"}</DialogTitle>
        <DialogDescription>{project ? `「${project.title}」的源文件夹。移除关联不会删除原文件。` : "为课题命名。可以现在关联源文件夹，也可以稍后添加。"}</DialogDescription>
      </DialogHeader>
      <form onSubmit={submit}>
        <DialogBody>
          {!project && <label className="project-field">
            课题名称
            <div className="name-field">
              <Folder size={16} aria-hidden="true" />
              <Input ref={title} value={name} placeholder="课题名称" required maxLength={120} autoComplete="off" disabled={busy === "save"}
                aria-label="课题名称" onChange={event => setName(event.target.value)} />
            </div>
          </label>}
          <div className="project-field" role="group" aria-labelledby="source-label">
            <div><span id="source-label">源文件夹</span><p id="source-hint">{basic ? "当前浏览器只能记录目录名，不会上传文件。" : "可选，可关联多个本地文件夹。仅请求只读权限。"}</p></div>
            {folders.map((folder, index) => <div className="source-summary" key={folder.id}>
              <Folder size={16} /><span>{folder.name}</span>
              {folders.filter(item => item.name === folder.name).length > 1 && <small>目录 {index + 1}</small>}
              {!folder.handle && <small>仅目录名</small>}
              <Button type="button" variant="ghost" size="icon-xs" aria-label={`移除文件夹 ${folder.name}`} disabled={!!busy}
                onClick={() => { setFolders(items => items.filter(item => item.id !== folder.id)); setError("") }}><X /></Button>
            </div>)}
            <Button type="button" variant="outline" className="folder-add" onClick={pick} disabled={!!busy} aria-label="添加源文件夹" aria-describedby="source-hint">
              <FolderPlus size={18} />
              <span>{busy === "picker" ? "正在选择…" : "添加源文件夹"}<small>用文件资源管理器选择</small></span>
            </Button>
            <input ref={directory} hidden type="file" multiple aria-label="选择来源目录" {...{ webkitdirectory: "" }} onChange={pickedFiles} />
          </div>
          {error && <p role="alert">{error}</p>}
        </DialogBody>
        <DialogFooter>
          <Button type="button" variant="ghost" disabled={busy === "save"} onClick={onClose}>取消</Button>
          <Button type="submit" disabled={!canSubmit}>{busy === "save" ? "保存中…" : project ? "保存更改" : "创建课题"}</Button>
        </DialogFooter>
      </form>
    </DialogContent>
  </Dialog>
}
