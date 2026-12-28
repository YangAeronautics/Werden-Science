import type { TopicSummary } from "../../../packages/client/ui-kit/src/client/registry/blocks/agent-ui/topic-list/topic-list-data.ts"
import type { SessionListItem } from "../../../packages/client/ui-kit/src/client/registry/blocks/session/session-list.tsx"

export type SourceFolder = { id: string; name: string; handle?: FileSystemDirectoryHandle }
export type Project = TopicSummary & {
  folders: SourceFolder[]
  sessions: SessionListItem[]
  references: string[]
}

export function newProject(name: string, folders: SourceFolder[]): Project {
  const title = name.trim()
  if (!title || title.length > 120) throw new Error("INVALID_PROJECT_TITLE")
  return {
    id: crypto.randomUUID(), title, folders: [...folders], sessions: [], references: [],
    lastOpenedAt: new Date().toISOString(), sessionCount: 0, objectCount: 0,
    question: null, questionConfirmed: false,
  }
}

export function projectList(initial: Project[], stored: Project[]) {
  const byId = new Map(initial.map(item => [item.id, item]))
  for (const item of stored) byId.set(item.id, item)
  return [...byId.values()].sort((a, b) => (b.lastOpenedAt ?? "").localeCompare(a.lastOpenedAt ?? ""))
}

/** Separate database per origin. Never serialize handles to JSON or read file contents. */
const dbName = "openscience-projects-v1"
const table = "projects"
function transaction<T>(mode: IDBTransactionMode, operation: (store: IDBObjectStore) => IDBRequest<T>) {
  return new Promise<T>((resolve, reject) => {
    const request = indexedDB.open(dbName, 1)
    request.onupgradeneeded = () => request.result.createObjectStore(table, { keyPath: "id" })
    request.onerror = () => reject(request.error)
    let blocked = false
    request.onblocked = () => { blocked = true; reject(new Error("DATABASE_BUSY")) }
    request.onsuccess = () => {
      const db = request.result
      if (blocked) { db.close(); return }
      try {
        const tx = db.transaction(table, mode)
        tx.onabort = () => reject(tx.error ?? new Error("TRANSACTION_ABORTED"))
        const result = operation(tx.objectStore(table))
        // A successful individual write is not proof that the transaction committed.
        tx.oncomplete = () => resolve(result.result)
      } catch (error) {
        reject(error)
      } finally {
        db.close()
      }
    }
  })
}

export const readProjects = () => transaction<Project[]>("readonly", store => store.getAll())
export const writeProject = (project: Project) => transaction("readwrite", store => store.put(project))

export function folderNames(files: Iterable<Pick<File, "webkitRelativePath">>) {
  const names = new Set<string>()
  for (const file of files) {
    const [name, ...rest] = file.webkitRelativePath.split("/")
    if (name && name !== "." && name !== ".." && rest.length) names.add(name)
  }
  return [...names]
}

export async function addFolder(folders: SourceFolder[], next: SourceFolder) {
  for (const previous of folders) {
    if (previous.handle && next.handle) {
      if (await next.handle.isSameEntry(previous.handle)) return folders
    } else if (previous.name === next.name) {
      if (next.handle) return folders.map(row => row === previous ? next : row)
      return folders
    }
  }
  return [...folders, next]
}
