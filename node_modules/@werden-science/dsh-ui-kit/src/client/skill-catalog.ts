import { request } from './hub-http.ts'
import type { ResearchSkillEntry } from './registry/blocks/agent-ui/research-workbench/research-types.ts'

type Row = { id: string; name: string; description: string; tags: string[] }
export async function listCatalog(signal: AbortSignal): Promise<Row[]> {
  const rows: Row[] = []
  for (;;) {
    signal.throwIfAborted()
    const page = await request<Row[]>('catalog/skills', {limit: 100, offset: rows.length}, signal)
    rows.push(...page)
    if (page.length < 100) return rows
  }
}

export function projectCatalog(row: Row): ResearchSkillEntry {
  const tags = new Set(row.tags)
  const category =
    row.id === 'paper-whale' || row.id === 'whale-ingest' || tags.has('literature')
      ? '文献检索'
      : tags.has('manuscript') || tags.has('patent') || tags.has('presentation')
        ? '写作与排版'
        : tags.has('supervisor') || tags.has('audit') || tags.has('evidence') || (tags.has('shared') && !tags.has('experiment') && !tags.has('ideation'))
          ? '证据审计'
          : '实验与代码'
  return {id: row.id, name: row.name, category, kind: 'skill', summary: row.description, enabled: false, status: 'ready', tone: 2}
}
