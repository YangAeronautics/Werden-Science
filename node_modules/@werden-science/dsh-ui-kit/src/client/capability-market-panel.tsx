import { useEffect, useMemo, useState, type ChangeEvent } from 'react'
import { AlertTriangle, Download, ExternalLink, FileUp, PackageOpen, RefreshCw, Search, ShieldCheck, Upload } from 'lucide-react'
import { Button } from './registry/ui/button.tsx'
import { Input } from './registry/ui/input.tsx'
import { request } from './hub-http.ts'

type Kind = 'all' | 'skill' | 'agent' | 'plugin'
type CommunityItem = {
  kind: 'agent' | 'skill' | 'plugin'
  id: string
  version: string
  name: string
  description: string
  license: string
  sha256: string
  bytes: number
  publisher: string
  path: string
}
type SkillRow = { id: string; name: string; description: string; tags: string[] }
type LocalSkill = { id: string; description: string }
type PluginRow = { id: string; name: string; kind: 'plugin' | 'mcp'; status: 'available' | 'unavailable'; hostStatus: string | null }
type AgentPreview = {
  manifest: {
    id: string; name: string; version: string; license: string; description: string; entryAgentId: string
    publisher: { id: string; displayName: string }
    permissions: { dataScopes: string[]; write: string; network: string; subprocess: boolean; credentials: string[] }
    dependencies: { skills: string[]; plugins: string[]; mcp: string[] }
    artifacts: Array<{ path: string; bytes: number; sha256: string }>
  }
  agents: Array<{ id: string; name: string; role: string; systemPrompt: string; baseBuiltinId?: string; skills: string[]; plugins: string[]; mcpServers: string[] }>
  skills: Array<{ id: string; content: string }>
  findings: Array<{ code: string; message: string; severity: 'error' | 'warning' }>
  canConfirm: boolean; previewToken?: string; conflicts?: string[]; sha256?: string
}
type SkillPreview = {
  manifest: { id: string; name: string; version: string; license: string; description: string; publisher: { id: string; displayName: string }; artifact: { bytes: number; sha256: string } }
  content: string; sha256: string; bytes: number
  findings: Array<{ code: string; message: string; severity: 'error' | 'warning' }>
  canConfirm: boolean; conflicts?: string[]; archiveBase64?: string; filename?: string; previewToken?: string
}
type PluginPreview = {
  manifest: { id: string; name: string; version: string; license: string; description: string; compatibility: { dsh: string }; source: { type: string; url: string }; permissions: { network: string; subprocess: boolean; credentials: string[] } }
  path: string; content: string; canConfirm: boolean
  findings: Array<{ code: string; message: string; severity: 'error' | 'warning' }>
}

const CONTRIBUTING_URL = 'https://github.com/YangAeronautics/werden-science-community/blob/main/CONTRIBUTING.md'
const MARKET_KINDS: Array<{ id: Kind; label: string }> = [
  { id: 'all', label: '全部' },
  { id: 'skill', label: 'Skill' },
  { id: 'agent', label: '智能体' },
  { id: 'plugin', label: '插件' },
]

function base64Bytes(base64: string): ArrayBuffer {
  const binary = atob(base64)
  const buffer = new ArrayBuffer(binary.length)
  const bytes = new Uint8Array(buffer)
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i)
  return buffer
}

function downloadText(filename: string, mime: string, text: string) {
  const url = URL.createObjectURL(new Blob([text], { type: mime }))
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 0)
}

function downloadBase64(filename: string, mime: string, base64: string) {
  const url = URL.createObjectURL(new Blob([base64Bytes(base64)], { type: mime }))
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 0)
}

function kindLabel(kind: CommunityItem['kind']) {
  return kind === 'agent' ? '智能体' : kind === 'skill' ? 'Skill' : '插件'
}

/** Unified market over skills, native agents and host-managed plugins. Never auto-executes payloads. */
export function CapabilityMarketPanel({ onOpenAgents }: { onOpenAgents?: () => void }) {
  const [kind, setKind] = useState<Kind>('all')
  const [query, setQuery] = useState('')
  const [items, setItems] = useState<CommunityItem[]>([])
  const [skills, setSkills] = useState<SkillRow[]>([])
  const [localSkills, setLocalSkills] = useState<LocalSkill[]>([])
  const [plugins, setPlugins] = useState<PluginRow[]>([])
  const [loading, setLoading] = useState(false)
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')
  const [review, setReview] = useState<AgentPreview | SkillPreview | null>(null)
  const [reviewKind, setReviewKind] = useState<'agent' | 'skill' | null>(null)
  const [reviewSource, setReviewSource] = useState<'community' | 'upload' | 'catalog' | null>(null)
  const [checked, setChecked] = useState(false)
  const [rename, setRename] = useState(false)
  const [showUpload, setShowUpload] = useState(false)
  const [meta, setMeta] = useState({ publisherId: 'research-lab', publisherName: 'Research Lab', version: '1.0.0', license: 'MIT' })
  const [skillFile, setSkillFile] = useState('')
  const [skillFileName, setSkillFileName] = useState('')
  const [pluginPreview, setPluginPreview] = useState<PluginPreview | null>(null)

  const load = async (signal?: AbortSignal) => {
    setLoading(true)
    setError('')
    try {
      const [market, skillRows, installed, pluginInventory] = await Promise.allSettled([
        request<{ items: CommunityItem[] }>('community/market-search', { query: query.trim() }, signal),
        request<SkillRow[]>('catalog/skills', { query: query.trim(), limit: 100, offset: 0 }, signal),
        request<{ items: LocalSkill[] }>('skills/local-list', {}, signal),
        request<{ items: PluginRow[] }>('catalog/plugins-and-mcps', {}, signal),
      ])
      if (signal?.aborted) return
      const degraded: string[] = []
      if (market.status === 'fulfilled') setItems(market.value.items)
      else {
        setItems([])
        const reason = market.reason instanceof Error && market.reason.message ? market.reason.message : '网络不可用'
        degraded.push(`社区索引不可用（${reason}），已降级展示本机 Skill、随包目录与宿主插件`)
      }
      if (skillRows.status === 'fulfilled') setSkills(skillRows.value)
      else {
        setSkills([])
        degraded.push('随包技能目录暂不可用')
      }
      if (installed.status === 'fulfilled') setLocalSkills(installed.value.items)
      else {
        setLocalSkills([])
        degraded.push('本机 Skill 列表暂不可用')
      }
      if (pluginInventory.status === 'fulfilled') setPlugins(pluginInventory.value.items.filter(row => row.kind === 'plugin'))
      else {
        setPlugins([])
        degraded.push('宿主插件清单暂不可用')
      }
      if (degraded.length) setError(degraded.join('；'))
    } catch (cause) {
      if (!(cause instanceof Error && cause.name === 'AbortError')) setError(cause instanceof Error ? cause.message : '科研能力市场暂不可用')
    } finally {
      if (!signal?.aborted) setLoading(false)
    }
  }

  useEffect(() => {
    const controller = new AbortController()
    void load(controller.signal)
    return () => controller.abort()
    // Remote search is explicit; initial state reads one fresh index.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const visible = useMemo(() => {
    const needle = query.trim().toLowerCase()
    const match = (...values: string[]) => !needle || values.join(' ').toLowerCase().includes(needle)
    const installed = new Set(localSkills.map(skill => skill.id))
    return {
      community: items.filter(item => (kind === 'all' || item.kind === kind) &&
        match(item.kind, item.name, item.description, item.publisher, item.license, item.id)),
      skills: (kind === 'all' || kind === 'skill') ? skills.filter(item => match(item.name, item.description, item.tags.join(' '))) : [],
      localSkills: (kind === 'all' || kind === 'skill') ? localSkills.filter(item => match(item.id, item.description)) : [],
      plugins: (kind === 'all' || kind === 'plugin') ? plugins.filter(item => match(item.name, item.id)) : [],
      installed,
    }
  }, [items, kind, localSkills, plugins, query, skills])

  async function download(item: CommunityItem) {
    setMessage(`正在核对 ${item.name} 的版本与 SHA-256…`)
    setError('')
    try {
      const result = await request<{ item: CommunityItem; archiveBase64: string }>('community/market-download', {
        id: item.id, version: item.version, sha256: item.sha256,
      })
      const filename = result.item.path.split('/').at(-1) ?? `${result.item.id}.bin`
      downloadBase64(filename, item.kind === 'plugin' ? 'application/json' : 'application/zip', result.archiveBase64)
      setMessage(item.kind === 'plugin'
        ? `已下载插件元数据清单 ${filename}。实际安装请在 DSH 宿主插件页完成。`
        : `已下载 ${item.name} · ${item.version}（${filename}）。导入前仍需预览并确认。`)
    } catch (cause) {
      setMessage('')
      setError(cause instanceof Error ? cause.message : '下载失败，请重新搜索')
    }
  }

  async function preview(item: CommunityItem) {
    setMessage('')
    setError('')
    try {
      const data = item.kind === 'agent'
        ? await request<AgentPreview>('agents/community-preview', { id: item.id, version: item.version, sha256: item.sha256 })
        : await request<SkillPreview>('skills/community-preview', { id: item.id, version: item.version, sha256: item.sha256 })
      setReview(data)
      setReviewKind(item.kind as 'agent' | 'skill')
      setReviewSource('community')
      setChecked(false)
      setRename(false)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '预览失败')
    }
  }

  async function confirmReview() {
    if (!review || !reviewKind || !checked) return
    setError('')
    try {
      if (reviewKind === 'agent') {
        const previewData = review as AgentPreview
        if (!previewData.previewToken) throw new Error('预览票据缺失，请重新预览')
        const result = await request<{ entryAgentId: string; agents: Array<{ name: string }> }>('agents/import-confirm', {
          previewToken: previewData.previewToken, reviewed: true, conflict: rename ? 'rename' : 'reject',
        })
        setMessage(`已导入智能体 ${result.agents[0]?.name ?? result.entryAgentId}。可前往智能体团队配置查看。`)
      } else {
        const previewData = review as SkillPreview
        if (!previewData.previewToken) throw new Error('预览票据缺失，请重新预览')
        const result = await request<{ installed: string; version: string }>('skills/import-confirm', {
          previewToken: previewData.previewToken, reviewed: true,
        })
        setMessage(`已将 Skill「${result.installed}」${result.version} 保存到本机私有 Skill 库。`)
      }
      setReview(null)
      setReviewKind(null)
      setReviewSource(null)
      await load()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '确认失败，请重新预览')
    }
  }

  async function onSkillFile(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0]
    if (!file) return
    if (file.size > 64 * 1024) { setError('Skill Markdown 文件不能超过 64 KiB'); return }
    setSkillFileName(file.name)
    setSkillFile(await file.text())
    setPluginPreview(null)
  }

  async function previewUpload() {
    setMessage('')
    setError('')
    try {
      const data = await request<SkillPreview>('skills/upload-preview', { content: skillFile, ...meta })
      setReview(data)
      setReviewKind('skill')
      setReviewSource('upload')
      setChecked(false)
      setRename(false)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Skill 预览失败，请检查 frontmatter 与发布信息')
    }
  }

  async function saveUploadedSkill() {
    if (!review || reviewKind !== 'skill' || !checked) return
    const data = review as SkillPreview
    if (!data.previewToken) return
    setError('')
    try {
      const result = await request<{ installed: string; version: string }>('skills/import-confirm', { previewToken: data.previewToken, reviewed: true })
      setMessage(`已将 Skill「${result.installed}」${result.version} 保存到本机私有 Skill 库。`)
      setReview(null)
      setReviewKind(null)
      setReviewSource(null)
      await load()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '保存 Skill 失败')
    }
  }

  async function onPluginFile(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0]
    if (!file) return
    if (file.size > 32 * 1024) { setError('插件清单不能超过 32 KiB'); return }
    setError('')
    try {
      const content = await file.text()
      setPluginPreview(await request<PluginPreview>('plugins/upload-preview', { content }))
    } catch (cause) {
      setPluginPreview(null)
      setError(cause instanceof Error ? cause.message : '插件清单校验失败')
    }
  }

  const count = visible.community.length + visible.skills.length + visible.localSkills.length + visible.plugins.length
  return (
    <section data-slot="capability-market" className="flex min-h-full flex-col gap-4 rounded-xl border border-border/70 bg-card/40 p-4 text-foreground">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="text-sm font-medium">科研能力市场</p>
          <p className="mt-1 text-xs text-muted-foreground">统一发现 Skill、智能体与插件。下载或预览前先核对来源、版本、权限和依赖。</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button size="sm" variant="outline" onClick={() => void load()} disabled={loading}><RefreshCw className="size-3.5" />刷新市场</Button>
          <Button size="sm" variant="outline" onClick={() => setShowUpload(value => !value)}><Upload className="size-3.5" />上传 / 投稿</Button>
          <Button size="sm" variant="outline" onClick={onOpenAgents}><PackageOpen className="size-3.5" />智能体导入</Button>
          <a className="inline-flex h-8 items-center gap-1.5 rounded-md border border-border px-2.5 text-xs hover:bg-accent" href={CONTRIBUTING_URL} target="_blank" rel="noopener noreferrer"><ExternalLink className="size-3.5" />投稿指南</a>
        </div>
      </header>
      <div className="flex flex-wrap items-center gap-2">
        <div role="tablist" aria-label="科研能力类型" className="flex gap-1 rounded-lg border border-border/70 bg-muted/40 p-1">
          {MARKET_KINDS.map(tab => <button key={tab.id} type="button" role="tab" aria-selected={kind === tab.id} onClick={() => setKind(tab.id)} className={`rounded-md px-3 py-1.5 text-xs ${kind === tab.id ? 'bg-background font-medium shadow-2xs' : 'text-muted-foreground hover:text-foreground'}`}>{tab.label}</button>)}
        </div>
        <label className="flex h-8 min-w-52 flex-1 items-center gap-2 rounded-md border border-border bg-background px-2.5 text-xs focus-within:ring-2 focus-within:ring-ring/40">
          <Search className="size-3.5 text-muted-foreground" /><span className="sr-only">搜索科研能力</span>
          <Input className="h-6 border-0 bg-transparent p-0 shadow-none focus-visible:ring-0" value={query} onChange={event => setQuery(event.target.value)} placeholder="搜索名称、发布者或标签" />
        </label>
        <Button size="sm" onClick={() => void load()} disabled={loading}><Search className="size-3.5" />搜索</Button>
      </div>
      {showUpload ? <section aria-label="上传与投稿" className="grid gap-3 rounded-xl border border-border bg-background p-4 md:grid-cols-2">
        <div className="space-y-2 rounded-lg border border-border/70 p-3">
          <p className="text-sm font-medium">上传 Skill（.md）</p>
          <p className="text-xs text-muted-foreground">先扫描密钥和私有路径，再选择保存到本机或下载版本化投稿包。frontmatter 必须含 name 与 description。</p>
          <label className="block text-xs">选择 SKILL.md<input type="file" accept=".md,text/markdown" aria-label="选择 Skill Markdown 文件" onChange={event => void onSkillFile(event)} className="mt-1 block w-full text-xs" /></label>
          {skillFileName && <p className="text-xs text-muted-foreground">已读取：{skillFileName}</p>}
          <div className="grid gap-2 sm:grid-cols-2">
            <label className="block text-xs">发布者 ID<Input value={meta.publisherId} onChange={event => setMeta({ ...meta, publisherId: event.target.value })} /></label>
            <label className="block text-xs">发布者名称<Input value={meta.publisherName} onChange={event => setMeta({ ...meta, publisherName: event.target.value })} /></label>
            <label className="block text-xs">版本<Input value={meta.version} onChange={event => setMeta({ ...meta, version: event.target.value })} /></label>
            <label className="block text-xs">许可证
              <select aria-label="Skill 许可证" value={meta.license} onChange={event => setMeta({ ...meta, license: event.target.value })} className="mt-1 h-8 w-full rounded-md border border-input bg-background px-2 text-xs">
                {['MIT','Apache-2.0','BSD-3-Clause','CC-BY-4.0','CC0-1.0'].map(license => <option key={license}>{license}</option>)}
              </select>
            </label>
          </div>
          <Button size="sm" disabled={!skillFile} onClick={() => void previewUpload()}>预览并检查密钥</Button>
        </div>
        <div className="space-y-2 rounded-lg border border-border/70 p-3">
          <p className="text-sm font-medium">上传插件元数据</p>
          <p className="text-xs text-muted-foreground">插件是可执行宿主扩展：市场只接收并验证 werden-plugin.v1 清单，不执行、不安装、不托管二进制。</p>
          <label className="block text-xs">选择插件清单 JSON<input type="file" accept=".json,application/json" aria-label="选择插件清单 JSON" onChange={event => void onPluginFile(event)} className="mt-1 block w-full text-xs" /></label>
          {pluginPreview && <div className="space-y-1 rounded-md bg-muted/40 p-2 text-xs" role="status">
            <p>{pluginPreview.canConfirm ? '清单格式有效' : '清单未通过安全检查'} · {pluginPreview.manifest.name} {pluginPreview.manifest.version}</p>
            <p className="break-all font-mono text-2xs">投稿路径：{pluginPreview.path}</p>
            {pluginPreview.findings.map(finding => <p key={finding.code} className="text-destructive">{finding.message}</p>)}
            {pluginPreview.canConfirm && <Button size="sm" variant="outline" onClick={() => downloadText('plugin.werden-plugin.json', 'application/json', pluginPreview.content)}><Download className="size-3.5" />下载规范化清单</Button>}
            <p className="text-muted-foreground">真实安装与启用请走 DSH 宿主插件管理和逐次审批。</p>
          </div>}
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="outline" onClick={onOpenAgents}><FileUp className="size-3.5" />上传 / 分享智能体包</Button>
            <span className="text-xs text-muted-foreground">在智能体配置中导入 .werden-agent.zip，或导出当前自建智能体。</span>
          </div>
        </div>
      </section> : null}
      {loading ? <p role="status" className="text-xs text-muted-foreground">正在读取社区索引、Skill 目录、本机 Skill 和宿主插件清单…</p> : null}
      {error ? <p role="alert" className="rounded-md border border-destructive/30 bg-destructive/10 p-3 text-xs text-destructive">{error}</p> : null}
      {message ? <p role="status" className="rounded-md border border-border bg-muted/40 p-3 text-xs">{message}</p> : null}
      {review ? <section aria-label={reviewKind === 'agent' ? '智能体导入预览' : 'Skill 预览'} className="space-y-3 rounded-xl border border-border bg-background p-4">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <p className="text-sm font-medium">{reviewKind === 'agent' ? '智能体导入预览' : 'Skill 预览'} · {review.manifest.name} {review.manifest.version}</p>
            <p className="text-xs text-muted-foreground">{review.manifest.description} · {review.manifest.license} · {review.manifest.publisher.displayName}（{review.manifest.publisher.id}）</p>
            <p className="break-all font-mono text-2xs text-muted-foreground">SHA-256: {review.sha256 ?? (review as AgentPreview).manifest.artifacts.map(file => file.sha256).join(' ')}</p>
          </div>
          <Button size="sm" variant="ghost" onClick={() => { setReview(null); setReviewKind(null); setReviewSource(null) }}>关闭预览</Button>
        </div>
        {reviewKind === 'agent' ? <>
          <div className="space-y-1 rounded-md bg-muted/40 p-3 text-xs">
            <p>权限：{(review as AgentPreview).manifest.permissions.dataScopes.join('、')} · 写入 {(review as AgentPreview).manifest.permissions.write} · 网络 {(review as AgentPreview).manifest.permissions.network} · 子进程 {(review as AgentPreview).manifest.permissions.subprocess ? '允许' : '禁止'}</p>
            <p>依赖：技能 {(review as AgentPreview).manifest.dependencies.skills.join('、') || '无'} · 插件 {(review as AgentPreview).manifest.dependencies.plugins.join('、') || '无'} · MCP {(review as AgentPreview).manifest.dependencies.mcp.join('、') || '无'}</p>
            {(review as AgentPreview).agents.map(agent => <p key={agent.id}>成员：{agent.name}（{agent.id}） · {agent.role}</p>)}
            {(review as AgentPreview).manifest.artifacts.map(file => <p key={file.path} className="break-all font-mono text-2xs">{file.path} · {file.bytes} B</p>)}
          </div>
          {(review as AgentPreview).findings.map(finding => <p key={`${finding.code}-${finding.message}`} className="text-xs text-destructive"><AlertTriangle className="mr-1 inline size-3" />{finding.message}</p>)}
          {((review as AgentPreview).conflicts?.length ?? 0) > 0 && <label className="block text-xs"><input type="checkbox" checked={rename} onChange={event => setRename(event.target.checked)} /> 重命名冲突成员，保留已有智能体</label>}
        </> : <>
          <details open className="rounded-md bg-muted/40 p-3 text-xs"><summary className="cursor-pointer">Skill 正文</summary><pre className="mt-2 max-h-56 overflow-auto whitespace-pre-wrap break-all font-mono text-xs">{(review as SkillPreview).content}</pre></details>
        </>}
        {review.findings.map(finding => <p key={`${finding.code}-${finding.message}`} className="text-xs text-destructive"><AlertTriangle className="mr-1 inline size-3" />{finding.message}</p>)}
        {review.canConfirm && review.previewToken ? <>
          <label className="block text-xs"><input type="checkbox" checked={checked} onChange={event => setChecked(event.target.checked)} /> 我已核对来源、正文、权限与依赖</label>
          <div className="flex flex-wrap gap-2">
            {reviewKind === 'skill' && (review as SkillPreview).archiveBase64 && <Button size="sm" variant="outline" onClick={() => downloadBase64((review as SkillPreview).filename ?? 'skill.werden-skill.zip', 'application/zip', (review as SkillPreview).archiveBase64!)}><Download className="size-3.5" />下载投稿包</Button>}
            <Button size="sm" disabled={!checked || (reviewKind === 'agent' && ((review as AgentPreview).conflicts?.length ?? 0) > 0 && !rename)} onClick={() => void (reviewSource === 'upload' ? saveUploadedSkill() : confirmReview())}>
              {reviewKind === 'agent' ? '确认导入智能体' : reviewSource === 'upload' ? '保存到本机 Skill 库' : '确认导入 Skill'}
            </Button>
            {reviewKind === 'skill' && review.manifest.publisher.id && <p className="self-center text-xs text-muted-foreground">投稿路径：packages/{review.manifest.publisher.id}/{review.manifest.id}/{review.manifest.version}/skill.werden-skill.zip</p>}
          </div>
        </> : <p role="alert" className="text-xs text-destructive">检查未通过或存在冲突，当前不能确认。</p>}
      </section> : null}
      {!loading && !error && count === 0 ? <div className="rounded-xl border border-dashed border-border p-8 text-center text-sm text-muted-foreground">没有匹配的科研能力。可以在上方上传 Skill 或插件清单，或打开智能体导入。</div> : null}
      <div className="grid gap-3 md:grid-cols-2">
        {visible.community.map(item => <article key={`${item.kind}:${item.id}@${item.version}`} className="flex flex-col gap-3 rounded-xl border border-border bg-background p-4">
          <div className="flex items-start justify-between gap-2">
            <div>
              <p className="text-sm font-medium">{item.name}</p>
              <p className="mt-1 text-xs text-muted-foreground">{kindLabel(item.kind)} · {item.version} · {item.publisher} · {item.license}{visible.installed.has(item.id.split('/').at(-1) ?? '') && item.kind === 'skill' ? ' · 已安装' : ''}</p>
            </div>
            <ShieldCheck className="size-4 text-success" />
          </div>
          <p className="line-clamp-2 text-xs text-muted-foreground">{item.description}</p>
          <p className="break-all font-mono text-2xs text-muted-foreground">SHA-256: {item.sha256}</p>
          <div className="mt-auto flex flex-wrap gap-2">
            <Button size="sm" onClick={() => void download(item)}><Download className="size-3.5" />下载{item.kind === 'plugin' ? '清单' : '包'}</Button>
            {item.kind !== 'plugin' ? <Button size="sm" variant="outline" onClick={() => void preview(item)}><ShieldCheck className="size-3.5" />预览并导入</Button>
              : <a className="inline-flex h-8 items-center gap-1 rounded-md border border-border px-2.5 text-xs hover:bg-accent" href={`https://github.com/YangAeronautics/werden-science-community/blob/main/${item.path}`} target="_blank" rel="noopener noreferrer"><ExternalLink className="size-3.5" />查看宿主安装说明</a>}
          </div>
        </article>)}
        {visible.skills.map(item => <article key={`catalog:${item.id}`} className="flex flex-col gap-3 rounded-xl border border-border bg-background p-4">
          <div className="flex items-start justify-between gap-2">
            <div><p className="text-sm font-medium">{item.name}</p><p className="mt-1 text-xs text-muted-foreground">Skill · {item.tags.join(' · ') || '科研工作流'} · 随包目录</p></div>
            <FileUp className="size-4 text-muted-foreground" />
          </div>
          <p className="line-clamp-3 text-xs text-muted-foreground">{item.description}</p>
          <div className="mt-auto flex flex-wrap gap-2">
            <Button size="sm" variant="outline" onClick={() => { setReview({ manifest: { id: item.id, name: item.name, version: 'bundled', license: '随包', description: item.description, publisher: { id: 'werden-science', displayName: 'Werden-Science' }, artifact: { bytes: 0, sha256: '' } }, content: item.description, sha256: '', bytes: 0, findings: [], canConfirm: false } as SkillPreview); setReviewKind('skill'); setReviewSource('catalog') }}>查看能力</Button>
            <Button size="sm" variant="outline" onClick={() => setShowUpload(true)}>上传同类 Skill</Button>
          </div>
        </article>)}
        {visible.localSkills.map(item => <article key={`local:${item.id}`} className="flex flex-col gap-3 rounded-xl border border-success/30 bg-background p-4">
          <div className="flex items-start justify-between gap-2"><div><p className="text-sm font-medium">{item.id}</p><p className="mt-1 text-xs text-muted-foreground">本机 Skill · 已保存到私有 Skill 库</p></div><ShieldCheck className="size-4 text-success" /></div>
          <p className="line-clamp-3 text-xs text-muted-foreground">{item.description}</p>
          <Button size="sm" variant="outline" onClick={() => setNoticeSafe('该 Skill 已在本机私有 Skill 库，可在智能体配置中装配。')}>已安装</Button>
        </article>)}
        {visible.plugins.map(item => <article key={`plugin:${item.id}`} className="flex flex-col gap-3 rounded-xl border border-border bg-background p-4">
          <div className="flex items-start justify-between gap-2"><div><p className="text-sm font-medium">{item.name}</p><p className="mt-1 text-xs text-muted-foreground">插件 · 宿主插件 · {item.id}</p></div><ExternalLink className="size-4 text-warning" /></div>
          <p className="text-xs text-muted-foreground">宿主状态：{item.hostStatus ?? '未提供'} · {item.status === 'available' ? '已发现' : '未就绪'}</p>
          <p className="rounded-md bg-warning/10 p-2 text-xs text-muted-foreground">插件由 DSH 宿主管理。市场只展示目录和元数据，不自行解压、执行或静默安装。</p>
          <Button size="sm" variant="outline" onClick={() => setNoticeSafe('回到 DSH 宿主插件页启用或安装插件；科研工作台不会绕过宿主审批。')}>查看宿主安装说明</Button>
        </article>)}
      </div>
    </section>
  )

  function setNoticeSafe(value: string) { setMessage(value); setError('') }
}
