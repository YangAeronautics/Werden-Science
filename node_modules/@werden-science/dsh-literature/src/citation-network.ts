import { ToolArgsError, defineTool, type ToolRunContext } from '@deepseek-ai/dsh-tools'
import { normalizeDoi, type LibraryPaper, type WerdenWorkspaceService } from '@werden-science/dsh-workspace'
import { summary, degradation } from './tool-summary.ts'

const text = { type: 'string', required: true } as const
const integer = { type: 'integer' } as const
const flag = { type: 'boolean', required: true } as const
const nullableText = { oneOf: [{ type: 'string' }, { type: 'null' }], required: true } as const

export type CitationDirection = 'references' | 'cited-by' | 'both'

export interface CitationNetworkOptions {
  readonly paperId: string
  readonly direction?: CitationDirection
  readonly pageSize?: number
  readonly maxPages?: number
  readonly maxResults?: number
  readonly fetchImpl?: typeof fetch
  readonly signal: AbortSignal
  readonly exec?: ToolRunContext
}

export interface CitationWork {
  readonly source: 'openalex'
  readonly openalexId: string
  readonly url: string
  readonly title: string | null
  readonly doi: string | null
  readonly year: number | null
}

export interface CitationLink {
  readonly relationship: 'references' | 'cited-by'
  readonly seedOpenalexId: string
  readonly target: CitationWork
}

export interface CitationNetworkResult {
  readonly paperId: string
  readonly seed: CitationWork | null
  readonly links: CitationLink[]
  readonly pageSize: number
  readonly maxPages: number
  readonly maxResults: number
  readonly truncated: boolean
  readonly degraded: boolean
  readonly reason: string
}

interface OpenAlexWork extends Record<string, unknown> {
  id?: unknown
  display_name?: unknown
  title?: unknown
  doi?: unknown
  publication_year?: unknown
  referenced_works?: unknown
}

interface OpenAlexPage {
  meta?: Record<string, unknown>
  results?: unknown
}

function stringValue(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null
}

function yearValue(value: unknown): number | null {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 ? value : null
}

function normalizeOpenAlexId(value: string | null): string | null {
  if (!value) return null
  const candidate = value.trim().replace(/\/$/, '').split('/').pop() ?? ''
  return /^(?:https:\/\/openalex\.org\/)?W\d+\/?$/i.test(value.trim()) ? `https://openalex.org/${candidate.toUpperCase()}` : null
}

function openAlexIdFromPaper(paper: LibraryPaper): string | null {
  const listed = paper.sources.find(source => source.source === 'openalex')?.sourceId
  return normalizeOpenAlexId(listed ?? (paper.source === 'openalex' ? paper.sourceId : null))
}

function workFromApi(value: unknown): CitationWork | null {
  if (!value || typeof value !== 'object') return null
  const row = value as OpenAlexWork
  const openalexId = normalizeOpenAlexId(stringValue(row.id))
  if (!openalexId) return null
  return {
    source: 'openalex',
    openalexId,
    url: openalexId,
    title: stringValue(row.display_name) ?? stringValue(row.title),
    doi: normalizeDoi(stringValue(row.doi)),
    year: yearValue(row.publication_year),
  }
}

function workFromId(value: string): CitationWork | null {
  const openalexId = normalizeOpenAlexId(value)
  return openalexId
    ? { source: 'openalex', openalexId, url: openalexId, title: null, doi: null, year: null }
    : null
}

function asAbort(error: unknown, signal: AbortSignal): never | undefined {
  if (signal.aborted) signal.throwIfAborted()
  if (error instanceof Error && error.name === 'AbortError') throw error
  return undefined
}

async function readJson(url: string, fetchImpl: typeof fetch, signal: AbortSignal): Promise<Record<string, unknown>> {
  signal.throwIfAborted()
  const response = await fetchImpl(url, {
    signal,
    headers: { Accept: 'application/json' },
  })
  if (!response.ok) throw new Error(`OpenAlex HTTP ${response.status}`)
  const payload: unknown = await response.json()
  if (!payload || typeof payload !== 'object') throw new Error('OpenAlex 返回了无效 JSON')
  return payload as Record<string, unknown>
}

function exactSeedUrl(paper: LibraryPaper, openalexId: string | null): string | null {
  if (openalexId) return `https://api.openalex.org/works/${openalexId.split('/').pop()}`
  const doi = normalizeDoi(paper.doi)
  return doi ? `https://api.openalex.org/works/https://doi.org/${encodeURIComponent(doi)}` : null
}

function boundPaper(workspace: WerdenWorkspaceService, paperId: string, exec: ToolRunContext | undefined): { paper: LibraryPaper; topicId: string } {
  exec?.signal.throwIfAborted()
  const binding = exec?.agent && workspace.getBinding(exec.agent.id)
  const topic = binding && workspace.topicOfSession(binding.sessionId)
  if (!binding || binding.presetId !== 'werden-literature' || !topic) {
    throw new ToolArgsError(['需要已绑定课题的文献会话'])
  }
  const paper = workspace.paperCatalog.get(paperId)
  if (!paper) throw new ToolArgsError(['未找到指定 paperId 对应的文献题录'])
  if (!paper.topicIds.includes(topic.id)) {
    throw new ToolArgsError(['paperId 不属于当前课题，拒绝跨课题查询'])
  }
  return { paper, topicId: topic.id }
}

function limits(options: CitationNetworkOptions) {
  const pageSize = options.pageSize ?? 25
  const maxPages = options.maxPages ?? 4
  const maxResults = options.maxResults ?? 100
  if (!Number.isSafeInteger(pageSize) || pageSize < 1 || pageSize > 200) throw new ToolArgsError(['pageSize 需为 1–200 的整数'])
  if (!Number.isSafeInteger(maxPages) || maxPages < 1 || maxPages > 20) throw new ToolArgsError(['maxPages 需为 1–20 的整数'])
  if (!Number.isSafeInteger(maxResults) || maxResults < 1 || maxResults > 1000) throw new ToolArgsError(['maxResults 需为 1–1000 的整数'])
  return { pageSize, maxPages, maxResults }
}

export async function queryCitationNetwork(
  workspace: WerdenWorkspaceService,
  options: CitationNetworkOptions,
): Promise<CitationNetworkResult> {
  const execSignal = options.exec?.signal
  const signal = options.signal
  signal.throwIfAborted()
  execSignal?.throwIfAborted()
  const direction = options.direction ?? 'both'
  if (!['references', 'cited-by', 'both'].includes(direction)) throw new ToolArgsError(['direction 只能是 references、cited-by 或 both'])
  const { pageSize, maxPages, maxResults } = limits(options)
  const { paper } = boundPaper(workspace, options.paperId, options.exec)
  const fetchImpl = options.fetchImpl ?? globalThis.fetch
  const seedId = openAlexIdFromPaper(paper)
  const seedUrl = exactSeedUrl(paper, seedId)
  if (!seedUrl) {
    return {
      paperId: options.paperId, seed: null, links: [], pageSize, maxPages, maxResults, truncated: false,
      degraded: true, reason: '当前课题文献没有可用于 OpenAlex 精确解析的 OpenAlex ID 或 DOI',
    }
  }

  let seed: CitationWork
  let seedPayload: OpenAlexWork
  try {
    seedPayload = await readJson(seedUrl, fetchImpl, signal) as OpenAlexWork
    const parsed = workFromApi(seedPayload)
    if (!parsed) throw new Error('OpenAlex 未返回可追踪的 seed ID')
    if (seedId ? parsed.openalexId !== seedId : parsed.doi !== normalizeDoi(paper.doi)) {
      throw new Error('OpenAlex 返回的文献与请求标识不匹配')
    }
    seed = parsed
  } catch (error) {
    asAbort(error, signal)
    return {
      paperId: options.paperId, seed: null, links: [], pageSize, maxPages, maxResults, truncated: false,
      degraded: true, reason: error instanceof Error ? error.message : 'OpenAlex seed 查询失败',
    }
  }

  const links: CitationLink[] = []
  const reasons: string[] = []
  let truncated = false
  const push = (relationship: CitationLink['relationship'], target: CitationWork | null) => {
    if (!target || links.length >= maxResults) return
    links.push({ relationship, seedOpenalexId: seed.openalexId, target })
  }

  if (direction === 'references' || direction === 'both') {
    const rawIds = Array.isArray(seedPayload.referenced_works)
      ? seedPayload.referenced_works.map(value => stringValue(value)).filter((value): value is string => Boolean(value))
      : []
    const ids = rawIds.slice(0, maxResults)
    if (rawIds.length > ids.length) truncated = true
    for (const rawId of ids) {
      signal.throwIfAborted()
      const targetId = normalizeOpenAlexId(rawId)
      if (!targetId) {
        reasons.push('OpenAlex 返回了无法识别的参考文献 ID')
        continue
      }
      try {
        const payload = await readJson(`https://api.openalex.org/works/${targetId.split('/').pop()}`, fetchImpl, signal)
        const work = workFromApi(payload)
        if (work?.openalexId !== targetId) throw new Error('参考文献题录标识不匹配')
        push('references', work)
      } catch (error) {
        asAbort(error, signal)
        reasons.push(`${targetId} 参考文献题录不可用`)
        // The ID came from OpenAlex, so preserve the traceable edge without inventing metadata.
        push('references', workFromId(targetId))
      }
    }
  }

  if (direction === 'cited-by' || direction === 'both') {
    const citingLimit = Math.max(0, maxResults - links.length)
    if (citingLimit === 0) truncated = true
    const perPage = Math.min(pageSize, citingLimit)
    let fetched = 0
    for (let page = 1; page <= maxPages && fetched < citingLimit; page += 1) {
      signal.throwIfAborted()
      const url = new URL('https://api.openalex.org/works')
      url.searchParams.set('filter', `cites:${seed.openalexId.split('/').pop()}`)
      url.searchParams.set('per-page', String(perPage))
      url.searchParams.set('page', String(page))
      try {
        const payload = await readJson(url.href, fetchImpl, signal) as OpenAlexPage
        if (!Array.isArray(payload.results)) throw new Error('OpenAlex 被引列表格式无效')
        const rows = payload.results
        const count = typeof payload.meta?.count === 'number' ? payload.meta.count : null
        const selected = rows.slice(0, citingLimit - fetched)
        for (const row of selected) {
          const work = workFromApi(row)
          if (work) push('cited-by', work)
          else reasons.push('OpenAlex 被引文献缺少有效标识')
        }
        fetched += selected.length
        if (selected.length < rows.length) { truncated = true; break }
        if (count !== null && count <= fetched) break
        if (rows.length < perPage || fetched >= citingLimit || page === maxPages) {
          if (count !== null ? count > fetched : rows.length === perPage) truncated = true
          break
        }
      } catch (error) {
        asAbort(error, signal)
        reasons.push(error instanceof Error ? error.message : 'OpenAlex 被引查询失败')
        break
      }
    }

  }

  return {
    paperId: options.paperId,
    seed,
    links,
    pageSize,
    maxPages,
    maxResults,
    truncated,
    degraded: reasons.length > 0,
    reason: reasons.join('; '),
  }
}

const workSchema = {
  type: 'object', additionalProperties: false,
  properties: {
    source: { type: 'string', enum: ['openalex'], required: true },
    openalexId: text, url: text, title: nullableText, doi: nullableText, year: { oneOf: [integer, { type: 'null' }], required: true },
  },
} as const

export function citationNetworkTools(workspace: WerdenWorkspaceService, options: { readonly fetch?: typeof fetch } = {}) {
  return [defineTool({
    name: 'werden_citation_network',
    description: '查询当前课题已绑定论文在官方 OpenAlex 的参考文献与被引关系。只接受当前文献会话和当前课题的精确 paperId；不下载全文、不生成来源或证据锚点。',
    parameters: {
      paperId: text,
      direction: { type: 'string', enum: ['references', 'cited-by', 'both'] },
      pageSize: integer,
      maxPages: integer,
      maxResults: integer,
    },
    output: {
      schema: {
        type: 'object', additionalProperties: false,
        properties: {
          paperId: text, seed: { oneOf: [workSchema, { type: 'null' }], required: true },
          links: { type: 'array', items: { type: 'object', additionalProperties: false, properties: { relationship: { type: 'string', enum: ['references', 'cited-by'], required: true }, seedOpenalexId: text, target: workSchema } }, required: true },
          pageSize: { ...integer, required: true }, maxPages: { ...integer, required: true }, maxResults: { ...integer, required: true },
          truncated: flag, degraded: flag, reason: text,
        },
      },
      render: (_, value) => summary(`OpenAlex 引用网络：${value.links.length} 条关系`, `seed：${value.seed?.openalexId ?? '未解析'}`, `references：${value.links.filter(link => link.relationship === 'references').length}`, `cited-by：${value.links.filter(link => link.relationship === 'cited-by').length}`, value.truncated ? '结果已按分页或上限截断。' : '', degradation(value)),
      presentationMeta: (_, value) => ({ variant: 'citation-network', paperId: value.paperId, seed: value.seed?.openalexId ?? null, total: value.links.length, truncated: value.truncated, degraded: value.degraded, reason: value.reason }),
    },
    async execute(args, exec) {
      return queryCitationNetwork(workspace, {
        paperId: args.paperId,
        ...(args.direction === undefined ? {} : { direction: args.direction }),
        ...(args.pageSize === undefined ? {} : { pageSize: args.pageSize }),
        ...(args.maxPages === undefined ? {} : { maxPages: args.maxPages }),
        ...(args.maxResults === undefined ? {} : { maxResults: args.maxResults }),
        ...(options.fetch === undefined ? {} : { fetchImpl: options.fetch }),
        signal: exec.signal,
        exec,
      })
    },
  })]
}
