import { useEffect, useRef, useState } from 'react'
import { ArchiveRestore, FileUp, History, Search, Share2 } from 'lucide-react'
import type { AgentPackagePreview, AgentRevision } from '@werden-science/dsh-contracts'
import { request } from './hub-http.ts'
import type { Member } from './team-model.ts'
import type { HubCreation, HubRuntime } from './registry/lib/agent-hub-model.ts'
import { Button } from './registry/ui/button.tsx'
import { Input } from './registry/ui/input.tsx'
import { Textarea } from './registry/ui/textarea.tsx'
import {
  Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from './registry/ui/dialog.tsx'

export type SharingTask =
  | { kind: 'create'; draft: HubCreation }
  | { kind: 'clone' | 'export' | 'history'; member: Member }
  | { kind: 'file' | 'community' | 'archive' }

type Props = {
  task: SharingTask
  members: Member[]
  runtimes: HubRuntime[]
  onClose(): void
  onCreate(draft: HubCreation, signal: AbortSignal): Promise<void>
  onRefresh(id: string, signal: AbortSignal): Promise<void>
  onChat(id: string, sessionId?: string, fresh?: boolean): Promise<void>
}

type Preview = AgentPackagePreview
type CommunityItem = {
  id: string; name: string; description: string; version: string; license: string
  publisher: string; sha256: string; bytes: number; path: string
}
const limit = 180 * 1024
const COMMUNITY_PR_URL = 'https://github.com/YangAeronautics/werden-science-community/blob/main/CONTRIBUTING.md'

type SharingSource = Pick<Member, 'id' | 'kind' | 'runtime' | 'mode' | 'baseBuiltinId' | 'hierarchy' | 'provenance'> & {
  visibility?: string; archived?: boolean; runtimeConfig?: unknown; mcpServers?: string[]
}

function isPrimary(member: SharingSource) {
  const parent = member.hierarchy?.parentAgentId
  return (parent == null || parent === 'werden-supervisor') && !member.archived &&
    member.id !== 'werden-supervisor' && member.baseBuiltinId !== 'werden-supervisor' &&
    (member.mode === 'primary' || member.mode === 'all') && member.visibility !== 'roster-only'
}

/** V1 packages have one native custom entry and may contain its children. */
export function canExportMember(member: SharingSource | undefined): boolean {
  return !!member && isPrimary(member) && member.kind === 'custom' && member.runtime === 'dsh-native' &&
    !member.runtimeConfig && !member.mcpServers?.length && member.provenance?.permissionsMapped !== false
}

function canUseTemplate(member: Member) {
  return isPrimary(member) && member.kind !== 'external' && !member.provenance
}

const titles = {
  create: '自建智能体', clone: '克隆为新智能体', export: '分享智能体包', file: '从文件导入',
  community: '社区智能体', history: '修订历史', archive: '已归档智能体',
}
const descriptions = {
  create: '从空白或团队模板起步。确认创建前，草稿只保留在这里。',
  clone: '确认后创建独立副本，原智能体不变。',
  export: 'V1 仅分享 DSH 原生的自定义智能体。请检查指令与技能中的隐私信息，下载不会发布到社区。',
  file: '选择 180 KB 以内的智能体包（.zip）。预览只做安全检查，不会安装或运行包内内容。',
  community: '来源：Werden Science 社区智能体仓库。导入前请先预览并核对发布者与权限。',
  history: '回滚会生成新修订，不会覆盖历史记录。', archive: '按最后一次归档的配置恢复到团队。',
}

export function AgentSharingBar({ selected, pending, open }: {
  selected: Member | undefined; pending: boolean; open(task: SharingTask): void
}) {
  return (
    <div role="group" aria-label="智能体包与修订" className="flex shrink-0 flex-wrap items-center gap-1 border-b border-border/60 px-3 py-1.5 text-foreground">
      <Button variant="ghost" size="sm" disabled={pending} onClick={() => open({ kind: 'file' })}><FileUp />导入文件</Button>
      <Button variant="ghost" size="sm" disabled={pending} onClick={() => open({ kind: 'community' })}><Search />社区智能体</Button>
      <Button variant="ghost" size="sm" disabled={pending} onClick={() => open({ kind: 'archive' })}><ArchiveRestore />已归档</Button>
      <span className="ml-auto truncate text-xs text-muted-foreground">{pending ? '等待加载或保存完成' : selected?.name}</span>
      <Button variant="ghost" size="sm" disabled={!selected || pending} onClick={() => selected && open({ kind: 'history', member: selected })}><History />修订历史</Button>
      {selected && canExportMember(selected) && (
        <Button variant="outline" size="sm" disabled={pending} onClick={() => open({ kind: 'export', member: selected })}><Share2 />分享智能体包</Button>
      )}
    </div>
  )
}

function failure(code: string, message: string) {
  return Object.assign(new Error(`${message}（${code}）`), { code })
}

function readArchive(file: File, signal: AbortSignal): Promise<string> {
  if (!file.size || file.size > limit) throw failure('INVALID_ARCHIVE_SIZE', '请选择非空且不超过 180 KB 的文件')
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    const abort = () => reader.abort()
    signal.addEventListener('abort', abort, { once: true })
    reader.onloadend = () => signal.removeEventListener('abort', abort)
    reader.onabort = () => reject(signal.reason)
    reader.onerror = () => reject(failure('ARCHIVE_READ_FAILED', '文件读取失败'))
    reader.onload = () => resolve(String(reader.result).split(',')[1] ?? '')
    reader.readAsDataURL(file)
  })
}

function download(preview: Preview) {
  const encoded = preview.archiveBase64
  if (!encoded || encoded.length > limit / 3 * 4) throw failure('INVALID_ARCHIVE_SIZE', '导出文件为空或超过 180 KB')
  const bytes = Uint8Array.from(atob(encoded), char => char.charCodeAt(0))
  if (!bytes.length) throw failure('INVALID_ARCHIVE_SIZE', '导出文件为空')
  const url = URL.createObjectURL(new Blob([bytes], { type: 'application/zip' }))
  try {
    const link = document.createElement('a')
    link.href = url
    link.download = preview.filename && /^[\w.-]+\.zip$/i.test(preview.filename) ? preview.filename : 'agent.werden-agent.zip'
    link.click()
  } finally {
    setTimeout(() => URL.revokeObjectURL(url), 0)
  }
}

const list = (values: string[]) => values.join('、') || '无'

function Configuration({ member }: { member: Member | AgentRevision }) {
  const p = member.permissions
  return (
    <div className="space-y-1 rounded-md bg-muted p-3 text-xs leading-5">
      <p>{member.role} · {member.runtime} · {member.model}</p>
      {member.baseBuiltinId && <p>继承模板：{member.baseBuiltinId}（可能附带宿主工具，请核对本机配置）</p>}
      <p>技能:{list(member.skills)} · 插件:{list(member.plugins)} · MCP：{list(member.mcpServers)}</p>
      <p>默认权限：{p.default} · MCP：{p.mcp} · 写入 .werden：{p.write_werden_dir}</p>
      {Object.entries(p.overrides).map(([id, rule]) => <p key={id}>{id}: {rule}</p>)}
    </div>
  )
}

function safePackage(preview: Preview) {
  const { manifest, agents, findings } = preview
  const capped = (permission: string) => ['deny', 'restrict', 'ask'].includes(permission)
  return manifest.schemaVersion === 'werden-agent-bundle.v1' && !!manifest.version?.trim() && !!manifest.license?.trim() &&
    manifest.permissions.dataScopes.length === 1 && manifest.permissions.dataScopes[0] === 'werden-session' &&
    manifest.permissions.network === 'none' && manifest.permissions.subprocess === false && capped(manifest.permissions.write) &&
    manifest.artifacts.length > 0 && manifest.artifacts.every(file => /^(agents\/[a-z0-9_-]+\.json|skills\/[a-z0-9_-]+\/SKILL\.md)$/.test(file.path)) &&
    manifest.dependencies.mcp.length === 0 && manifest.permissions.credentials.length === 0 &&
    agents.some(agent => agent.id === manifest.entryAgentId && canExportMember(agent)) &&
    agents.every(agent => agent.kind === 'custom' && agent.runtime === 'dsh-native' && !agent.runtimeConfig &&
      agent.baseBuiltinId !== 'werden-supervisor' && agent.mcpServers?.length === 0 && agent.permissions?.write_werden_dir === 'deny' &&
      capped(agent.permissions.default) && capped(agent.permissions.mcp) && Object.values(agent.permissions.overrides).every(capped)) &&
    findings.every(finding => finding.severity === 'warning') && preview.canConfirm === true
}

function PackageReview({ preview }: { preview: Preview }) {
  const { manifest: m, findings } = preview
  const p = m.permissions
  return (
    <div className="space-y-3 text-sm">
      <div>
        <strong>{m.name} · {m.version}</strong> · {m.license}
        <p>{m.publisher.displayName}（{m.publisher.id}） · {m.provenance.source}</p>
        <p>{m.description}</p>
        {preview.sha256 && (
          <details className="text-xs text-muted-foreground">
            <summary className="cursor-pointer select-none">技术详情（校验指纹）</summary>
            <p className="mt-1 break-all font-mono">SHA-256: {preview.sha256}</p>
          </details>
        )}
      </div>
      <div className="space-y-1 rounded-md border p-3">
        <strong>权限与依赖</strong>
        <p>数据范围:{list(p.dataScopes)} · 写入:{p.write}</p>
        <p>网络:{p.network} · 子进程:{p.subprocess ? '允许' : '禁止'}</p>
        <p>V1 不包含可执行代码。分享时，自动允许（allow）会收紧为先确认（ask）。</p>
        <p className="text-muted-foreground">网络和子进程声明仅描述随包代码，不限制宿主工具。继承的 DSH 工具、插件或 MCP 仍可能联网、写文件或启动进程，请核对实际权限和指令。</p>
        <p>凭据需求:{list(p.credentials)}</p>
        <p>技能:{list(m.dependencies.skills)}</p>
        {preview.agents.map(agent => agent.baseBuiltinId && <p key={agent.id}>{agent.name} 继承模板：{agent.baseBuiltinId}</p>)}
        <p>插件:{list(m.dependencies.plugins)} · MCP：{list(m.dependencies.mcp)}</p>
        <p>运行时:{list(m.compatibility.runtimes ?? [])}</p>
      </div>
      <div>
        <strong>密钥与安全检查</strong>
        {!findings.length && <p>未报告风险，仍需人工核对以下内容。</p>}
        {findings.map((finding, index) => (
          <p key={index} className={finding.severity === 'error' ? 'text-destructive' : 'text-foreground'}>
            {finding.severity === 'error' ? '阻止' : '警告'} · {finding.code} {finding.path} {finding.message}
          </p>
        ))}
      </div>
      <details>
        <summary className="cursor-pointer">包内文件清单（{m.artifacts.length}）</summary>
        <ul className="space-y-2 break-all rounded-md bg-muted p-3 font-mono text-xs">
          {m.artifacts.map(file => <li key={file.path}>{file.path} · {file.bytes} B<br />SHA-256: {file.sha256}</li>)}
        </ul>
      </details>
      {preview.agents.map(agent => (
        <details key={agent.id}>
          <summary className="cursor-pointer">{agent.id === m.entryAgentId ? '入口' : '成员'} · {agent.name}（{agent.id}）</summary>
          <pre className="whitespace-pre-wrap break-all rounded-md bg-muted p-3 text-xs">{JSON.stringify(agent, null, 2)}</pre>
        </details>
      ))}
      {preview.skills.map(skill => (
        <details key={skill.id}>
          <summary className="cursor-pointer">随包技能 · {skill.id}（{skill.bytes} B）</summary>
          <pre className="whitespace-pre-wrap break-all rounded-md bg-muted p-3 text-xs">{skill.content}</pre>
        </details>
      ))}
    </div>
  )
}

type Run = (work: (signal: AbortSignal) => Promise<void>, writing?: boolean) => void
type Finish = (result: AgentRevision, signal: AbortSignal) => Promise<void>

function Creation({ task, members, runtimes, onCreate, onClose, run, finish }: Props & { run: Run; finish: Finish }) {
  const clone = task.kind === 'clone' ? task.member : undefined
  const blank: HubCreation = task.kind === 'create' ? task.draft : {
    name: `${clone?.name} 副本`, role: clone?.role ?? '', runtime: clone?.runtime ?? 'dsh-native', prompt: clone?.systemPrompt ?? '',
  }
  const [draft, setDraft] = useState(blank)
  const templates = members.filter(canUseTemplate)
  const template = clone ?? templates.find(row => row.id === draft.templateId)
  const invalidSource = clone ? !isPrimary(clone) || clone.provenance?.permissionsMapped === false : !!draft.templateId && !template
  const available = runtimes.some(row => row.id === draft.runtime && row.available)
  const selectClass = 'h-9 w-full rounded-md border border-input bg-background px-2 text-sm'
  return (
    <div className="space-y-3">
      {!clone && <label className="block">创建模板
        <select className={selectClass} value={draft.templateId ?? ''} onChange={event => {
          const source = templates.find(row => row.id === event.target.value)
          setDraft(source ? {
            templateId: source.id, name: `${source.name} 副本`, role: source.role,
            prompt: source.systemPrompt, runtime: source.runtime,
          } : blank)
        }}>
          <option value="">空白智能体</option>
          {templates.map(row => <option key={row.id} value={row.id}>{row.name}</option>)}
        </select>
      </label>}
      <label className="block">智能体名称<Input value={draft.name} onChange={e => setDraft({ ...draft, name: e.target.value })} /></label>
      {!clone && <>
        <label className="block">一句话职责<Input placeholder="例如：核对论文中的证据" value={draft.role} onChange={e => setDraft({ ...draft, role: e.target.value })} /></label>
        <label className="block">运行时
          <select className={selectClass} value={draft.runtime} onChange={e => setDraft({ ...draft, runtime: e.target.value as HubCreation['runtime'] })}>
            {!runtimes.some(row => row.id === draft.runtime) && <option value={draft.runtime}>{draft.runtime}（未探测）</option>}
            {runtimes.map(row => <option key={row.id} value={row.id} disabled={!row.available}>{row.label}{!row.available && '（不可用）'}</option>)}
          </select>
        </label>
        <label className="block">系统指令<Textarea className="max-h-48 overflow-y-auto" value={draft.prompt ?? ''} onChange={e => setDraft({ ...draft, prompt: e.target.value })} /></label>
      </>}
      {template && <><p>源配置 · {template.name}（继承权限与依赖）</p><Configuration member={template} /></>}
      {invalidSource && <p role="alert">此成员不能作为来源，请选择可独立运行且已核实权限的非总控成员。</p>}
      {!available && <p role="alert">所选运行时尚未就绪，请先检查运行环境。</p>}
      <Button disabled={invalidSource || !available || !draft.name.trim() || !draft.role.trim()} onClick={() => run(async signal => {
        if (clone) {
          const newId = `werden-${crypto.randomUUID()}`
          const row = await request<AgentRevision>('agents/clone', { id: clone.id, newId, name: draft.name.trim() }, signal)
          if (row?.id !== newId) throw failure('INVALID_AGENT_RESPONSE', '无法核实克隆结果')
          await finish(row, signal)
        } else {
          await onCreate({ ...draft, name: draft.name.trim(), role: draft.role.trim(), prompt: draft.prompt?.trim() ?? '' }, signal)
          onClose()
        }
      }, true)}>{clone ? '确认克隆' : '确认创建'}</Button>
    </div>
  )
}

function Packages({ task, run, finish }: { task: SharingTask; run: Run; finish: Finish }) {
  const [metadata, setMetadata] = useState({ publisherId: '', publisherName: '', version: '', license: '' })
  const [query, setQuery] = useState('')
  const [items, setItems] = useState<CommunityItem[] | null>(null)
  const [preview, setPreview] = useState<Preview | null>(null)
  const [consumed, setConsumed] = useState(false)
  const [reviewed, review] = useState(false)
  const [rename, setRename] = useState(false)
  const exporting = task.kind === 'export'

  function load(fetchPreview: (signal: AbortSignal) => Promise<Preview>) {
    run(async signal => {
      const data = await fetchPreview(signal)
      signal.throwIfAborted()
      const m = data?.manifest
      if (!m?.permissions || !m.dependencies || !m.publisher || !m.provenance || !m.compatibility ||
          ![m.artifacts, m.permissions.dataScopes, m.permissions.credentials, m.dependencies.skills, m.dependencies.plugins,
            m.dependencies.mcp, data.findings, data.agents, data.skills].every(Array.isArray) ||
          (m.compatibility.runtimes !== undefined && !Array.isArray(m.compatibility.runtimes)) ||
          (data.conflicts !== undefined && !Array.isArray(data.conflicts))) {
        throw failure('INVALID_PACKAGE_PREVIEW', '未收到完整的包预览')
      }
      setConsumed(false)
      setPreview(data)
    })
  }

  if (preview) {
    const conflicts = preview.conflicts ?? []
    const ready = !consumed && safePackage(preview) && (exporting
      ? !!preview.archiveBase64 && preview.archiveBase64.length <= limit / 3 * 4
      : !!preview.previewToken?.trim() && Array.isArray(preview.conflicts))
    return (
      <div className="space-y-4">
        <PackageReview preview={preview} />
        {!ready && !consumed && <p role="alert" className="text-destructive">检查未通过或预览信息不完整，无法{exporting ? '下载' : '导入'}。</p>}
        {!!conflicts.length && (
          <div className="space-y-2 rounded-md border p-3">
            <p>本地冲突：{list(conflicts)}</p>
            <label><input type="checkbox" checked={rename} onChange={e => setRename(e.target.checked)} /> 重命名冲突成员，保留已有智能体</label>
          </div>
        )}
        {ready && <label className="block"><input type="checkbox" checked={reviewed} onChange={e => review(e.target.checked)} /> {exporting
          ? '我已检查包内内容，确认无密钥或隐私信息且有权分享'
          : '我已核对来源、指令、权限、依赖与风险'}</label>}
        {exporting && <div className="space-y-1 text-muted-foreground">
          <p>下载只保存到本地，不会自动上传。若要发布，请按 <a className="underline" href={COMMUNITY_PR_URL} target="_blank" rel="noopener noreferrer">社区贡献指南</a> 手动提交 GitHub PR。</p>
          {ready && <>
            <p>投稿路径（保留 ZIP 原始内容，只改文件名）：</p>
            <code className="block select-all break-all text-xs">{`packages/${preview.manifest.publisher.id}/${preview.manifest.entryAgentId}/${preview.manifest.version}/agent.werden-agent.zip`}</code>
            <p>在社区仓库生成索引，只提交新增 ZIP 与索引。独立审核并合并后才会上架。</p>
          </>}
        </div>}
        <div className="flex flex-wrap justify-end gap-2">
          <Button variant="outline" onClick={() => { setPreview(null); review(false); setRename(false) }}>返回修改</Button>
          <Button disabled={!ready || !reviewed || (!!conflicts.length && !rename)} onClick={() => run(async signal => {
            if (exporting) return download(preview)
            // A confirmation token is single-use, including lost replies. Never replay it on retry.
            setConsumed(true)
            review(false)
            const result = await request<{ agents: AgentRevision[]; entryAgentId: string }>('agents/import-confirm', {
              previewToken: preview.previewToken, reviewed: true, conflict: rename ? 'rename' : 'reject',
            }, signal)
            const entry = result?.agents?.find(agent => agent.id === result.entryAgentId)
            if (!entry) throw failure('INVALID_AGENT_RESPONSE', '无法核实导入的入口智能体，请刷新团队')
            await finish(entry, signal)
          }, !exporting)}>{exporting ? '确认下载' : '确认导入'}</Button>
        </div>
      </div>
    )
  }

  if (task.kind === 'export') {
    if (!canExportMember(task.member)) return <p role="alert">只能分享 DSH 原生的自定义主智能体。</p>
    const fields = [
      ['publisherId', '发布者 ID', 'research-lab'], ['publisherName', '发布者名称', '公开显示的名称'],
      ['version', '版本', '1.0.0'], ['license', '许可证', 'MIT'],
    ] as const
    return (
      <div className="space-y-3">
        <div className="grid gap-3 sm:grid-cols-2">
          {fields.map(([key, label, placeholder]) => (
            <label key={key}>{label}<Input autoComplete="off" placeholder={placeholder} value={metadata[key]}
              onChange={e => setMetadata({ ...metadata, [key]: e.target.value })} /></label>
          ))}
        </div>
        <p className="text-xs text-muted-foreground">发布者 ID 建议用 GitHub 用户名的小写形式，限 1–96 位小写字母、数字、连字符或下划线，以字母或数字开头。</p>
        <p className="text-xs text-muted-foreground">许可证必须由你选择：MIT、Apache-2.0、BSD-3-Clause、CC-BY-4.0 或 CC0-1.0。</p>
        <Button disabled={Object.values(metadata).some(value => !value.trim())} onClick={() => load(signal =>
          request('agents/export-bundle', {
            ids: [task.member.id], publisherId: metadata.publisherId.trim(), publisherName: metadata.publisherName.trim(),
            version: metadata.version.trim(), license: metadata.license.trim(),
          }, signal),
        )}>预览并检查密钥</Button>
      </div>
    )
  }
  if (task.kind === 'file') {
    return (
      <div className="space-y-2">
        <label>智能体包文件（.zip）
          <Input type="file" accept=".zip,application/zip" onChange={event => {
            const file = event.target.files?.[0]
            event.target.value = ''
            if (!file) return
            load(async signal => {
              const archiveBase64 = await readArchive(file, signal)
              signal.throwIfAborted()
              return request('agents/import-preview', { archiveBase64 }, signal)
            })
          }} />
        </label>
        <p className="text-xs text-muted-foreground">智能体包可由自建智能体通过「分享智能体包」导出获得。</p>
      </div>
    )
  }
  return (
    <div className="space-y-3">
      <form className="flex gap-2" onSubmit={event => {
        event.preventDefault()
        setItems(null)
        run(async signal => {
          const result = await request<{ items: CommunityItem[] }>('agents/community-search', { query: query.trim() }, signal)
          signal.throwIfAborted()
          if (!Array.isArray(result?.items)) throw failure('INVALID_COMMUNITY_INDEX', '社区索引不可用')
          setItems(result.items)
        })
      }}>
        <Input aria-label="社区关键词" placeholder="搜索名称或发布者" value={query} onChange={event => { setQuery(event.target.value); setItems(null) }} />
        <Button type="submit">搜索社区</Button>
      </form>
      {items === null ? <p className="text-xs text-muted-foreground">输入名称或发布者后点「搜索社区」，也可不输入关键词直接点击「搜索社区」浏览全部。</p> : null}
      {items?.length === 0 && <p>没有匹配的智能体包。</p>}
      {items?.map(({ id, name, description, version, license, publisher, sha256, bytes }) => (
        <div key={`${id}@${version}`} className="space-y-1 rounded-md border p-3">
          <strong>{name} · {version}</strong> · {publisher} · {license}
          <p>{description}</p>
          <p className="text-xs text-muted-foreground">{bytes} B</p>
          <details className="text-xs text-muted-foreground">
            <summary className="cursor-pointer">包校验信息</summary>
            <p className="break-all font-mono text-2xs">{id} · SHA-256: {sha256}</p>
          </details>
          {bytes > limit ? <p role="alert">超过 180 KB，无法导入。</p> : (
            <Button size="sm" variant="outline" onClick={() => load(signal =>
              request('agents/community-preview', { id, version, sha256 }, signal),
            )}>预览 {name}</Button>
          )}
        </div>
      ))}
    </div>
  )
}

function Revisions({ task, run, finish }: { task: SharingTask; run: Run; finish: Finish }) {
  const [rows, setRows] = useState<AgentRevision[] | null>(null)
  const [target, setTarget] = useState<AgentRevision | null>(null)
  const member = task.kind === 'history' ? task.member : null
  const action = member ? '回滚' : '恢复'
  useEffect(() => {
    const controller = new AbortController()
    const { signal } = controller
    const fetchRows = member
      ? request<AgentRevision[]>('agents/revisions', { id: member.id }, signal)
      : request<AgentRevision[]>('agents/list', { includeArchived: true }, signal)
    void fetchRows.then(data => {
      if (!signal.aborted) setRows(data.filter(row => member ? row.id === member.id : row.archived).sort((a, b) => b.revision - a.revision))
    }).catch((cause: unknown) => {
      if (!signal.aborted) setReadError(cause instanceof Error ? cause.message : String(cause))
    })
    return () => controller.abort()
  }, [member])
  const [readError, setReadError] = useState('')
  if (readError) return <p role="alert" className="text-destructive">{readError}</p>
  if (!rows) return <p role="status">正在读取…</p>
  if (!rows.length) return <p>{member ? '暂无修订记录。' : '暂无已归档智能体。'}</p>
  if (member && (rows[0]?.revision !== member.revision || rows[0]?.archived)) {
    return <p role="alert">成员已更新或归档，请刷新团队后重新查看历史。</p>
  }
  if (target) {
    const expectedRevision = member?.revision ?? target.revision
    return (
      <div className="space-y-3">
        <strong>{action}「{target.name}」· 将以修订 {target.revision} 的配置生成修订 {expectedRevision + 1}</strong>
        <Configuration member={target} />
        <pre className="whitespace-pre-wrap break-all text-xs">{target.systemPrompt}</pre>
        <div className="flex justify-end gap-2">
          <Button variant="outline" onClick={() => setTarget(null)}>返回列表</Button>
          <Button onClick={() => run(async signal => {
            const result = await request<AgentRevision>(member ? 'agents/rollback' : 'agents/restore', {
              id: target.id, expectedRevision, ...(member ? { revision: target.revision } : {}),
            }, signal)
            if (result?.id !== target.id || result.revision !== expectedRevision + 1) {
              throw failure('INVALID_AGENT_RESPONSE', '无法核实新修订，请刷新团队')
            }
            await finish(result, signal)
          }, true)}>确认{action}</Button>
        </div>
      </div>
    )
  }
  return (
    <div className="space-y-2">
      {rows.map(row => (
        <div key={`${row.id}:${row.revision}`} className="flex items-center justify-between gap-2 rounded-md border p-3">
          <div>
            <strong>{row.name} · 修订 {row.revision}</strong>
            <p className="text-xs text-muted-foreground">{row.id} · {row.updatedAt}</p>
          </div>
          {member && row.revision === member.revision ? '当前修订' : member && row.archived ? '已归档' : (
            <Button variant="outline" size="sm" onClick={() => setTarget(row)}>{member ? `回滚到修订 ${row.revision}` : `恢复 ${row.name}`}</Button>
          )}
        </div>
      ))}
    </div>
  )
}

export function AgentSharing(props: Props) {
  const { task, onClose, onRefresh, onChat, runtimes } = props
  const [error, setError] = useState('')
  const [busy, setBusy] = useState<'reading' | 'writing' | null>(null)
  const operation = useRef<AbortController | null>(null)
  const [receipt, setReceipt] = useState<AgentRevision | null>(null)
  const [refreshed, setRefreshed] = useState(false)
  useEffect(() => () => operation.current?.abort(), [])

  const run: Run = (work, writing = false) => {
    if (operation.current) return
    const controller = new AbortController()
    operation.current = controller
    setBusy(writing ? 'writing' : 'reading')
    setError('')
    void work(controller.signal).catch((cause: unknown) => {
      if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : String(cause))
    }).finally(() => {
      operation.current = null
      if (!controller.signal.aborted) setBusy(null)
    })
  }
  const finish: Finish = async (row, signal) => {
    signal.throwIfAborted()
    if (!row.id || row.archived || !Number.isSafeInteger(row.revision) || row.revision < 1) {
      throw failure('INVALID_AGENT_RESPONSE', '未收到有效修订，请刷新团队')
    }
    // A committed write must never be retried just because the subsequent list read failed.
    setReceipt(row)
    await onRefresh(row.id, signal)
    signal.throwIfAborted()
    setRefreshed(true)
  }
  const canChat = receipt && receipt.mode !== 'subagent' && receipt.visibility !== 'roster-only' && receipt.provenance?.permissionsMapped !== false &&
    runtimes.some(runtime => runtime.id === receipt.runtime && runtime.available)
  return (
    <Dialog open onOpenChange={value => { if (!value && busy !== 'writing') onClose() }}>
      <DialogContent size="lg" showCloseButton={busy !== 'writing'}>
        <DialogHeader>
          <DialogTitle>{titles[task.kind]}{'member' in task && ` · ${task.member.name}`}</DialogTitle>
          <DialogDescription>{descriptions[task.kind]}</DialogDescription>
        </DialogHeader>
        <DialogBody className="break-words text-sm">
          <fieldset className="min-w-0" disabled={!!busy}>
            {receipt ? (
              <div className="space-y-2">
                <p role="status">{receipt.name} · 修订 {receipt.revision} 已写入。{refreshed ? '已在团队中选中。' : '团队列表尚未刷新。'}</p>
                {!refreshed && !busy && <Button onClick={() => run(signal => finish(receipt, signal))}>重新刷新团队</Button>}
                {refreshed && (canChat ? (
                  <Button onClick={() => run(async () => { await onChat(receipt.id, undefined, true); onClose() })}>开始对话</Button>
                ) : <p>请在团队中检查运行时、权限与成员模式后再对话。</p>)}
              </div>
            ) : task.kind === 'create' || task.kind === 'clone' ? (
              <Creation {...props} run={run} finish={finish} />
            ) : task.kind === 'history' || task.kind === 'archive' ? (
              <Revisions task={task} run={run} finish={finish} />
            ) : <Packages task={task} run={run} finish={finish} />}
          </fieldset>
        </DialogBody>
        {busy && <p role="status" className="text-sm text-muted-foreground">{busy === 'writing' ? '正在提交…' : '正在处理…'}</p>}
        {error && <p role="alert" className="break-words text-sm text-destructive">{error}</p>}
        <DialogFooter><Button variant="ghost" disabled={busy === 'writing'} onClick={onClose}>{receipt ? '完成' : '取消'}</Button></DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
