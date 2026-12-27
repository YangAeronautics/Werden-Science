import { useEffect, useMemo, useRef, useState, type ChangeEvent } from 'react'
import { AlertTriangle, Download, ExternalLink, FileUp, PackageOpen, RefreshCw, Search, Settings, ShieldCheck, Upload } from 'lucide-react'
import { Button } from './registry/ui/button.tsx'
import { Input } from './registry/ui/input.tsx'
import { request } from './hub-http.ts'

type Kind = 'all' | 'skill' | 'agent' | 'plugin'
type MarketState = 'loading' | 'empty' | 'degraded' | 'ready'
type PluginMarketStatus = 'not-installed' | 'configuring' | 'ready' | 'not-ready'
type PluginMarketLabel = '未安装' | '配置中' | '已就绪' | '未就绪'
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
type PluginPermissions = { network: string; subprocess: boolean; credentials: string[] }
type PluginManifestView = {
  schemaVersion?: string
  id: string
  name: string
  version: string
  license: string
  description: string
  compatibility: { dsh: string }
  source: { type: string; url: string; package?: string; repository?: string }
  permissions: PluginPermissions
  runtime?: string
  install?: { packageName: string; spec: string }
  tools?: string[]
  setup?: { credentials: string[] }
}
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
  manifest: PluginManifestView
  path: string; content: string; canConfirm: boolean; canInstall?: boolean
  findings: Array<{ code: string; message: string; severity: 'error' | 'warning' }>
}
type CommunityPluginPreview = PluginPreview & {
  item: CommunityItem
  sha256: string
  previewToken?: string
}
type PluginMarketRecord = {
  id: string
  version: string
  sha256: string
  runtime: 'dsh-bundle'
  packageName: string
  spec: string
  tools: string[]
  permissions: PluginPermissions
  status: PluginMarketStatus
  label: PluginMarketLabel
  degraded: boolean
  reason: string | null
  needsRestart: boolean
  assembled: boolean
  application: string | null
  updatedAt: number
}
type PluginMarketStatusView = {
  items: PluginMarketRecord[]
  degraded: boolean
  reason: string | null
}
type PluginMarketSettingsView = Partial<PluginMarketRecord> & {
  degraded?: boolean
  reason?: string | null
  host?: {
    pluginManager: boolean
    inspect: boolean
    installBundle: boolean
    listBundles: boolean
    listPlugins: boolean
    removeBundle: boolean
    setBundleEnabled: boolean
    setPluginEnabled: boolean
  }
  uninstallAvailable?: boolean
  notes?: string[]
}
type PluginSettingsPanel = {
  item: CommunityItem
  preview: CommunityPluginPreview | null
  settings: PluginMarketSettingsView | null
  record: PluginMarketRecord | null
}

const CONTRIBUTING_URL = 'https://github.com/YangAeronautics/werden-science-community/blob/main/CONTRIBUTING.md'
const MARKET_KINDS: Array<{ id: Kind; label: string }> = [
  { id: 'all', label: '全部' },
  { id: 'skill', label: 'Skill' },
  { id: 'agent', label: '智能体' },
  { id: 'plugin', label: '插件' },
]
const CALC_PARAM_NOTES = 'calc 参数说明：calc_eval 计算表达式，calc_convert 换算单位，calc_date 处理日期。第一期不写密钥。'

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

function isScienceCalcIdentity(value: string) {
  const lower = value.toLowerCase()
  return lower === 'werden-calc' || lower.endsWith(':werden-calc') || lower.endsWith('/werden-calc')
    || lower === '@werden-science/dsh-calc' || lower.includes('@werden-science/dsh-calc')
}

function isScienceCalcListing(item: CommunityItem, records: PluginMarketRecord[], knownPackage?: string) {
  if (item.kind !== 'plugin') return false
  if (isScienceCalcIdentity(item.id) || isScienceCalcIdentity(item.name)) return true
  if (knownPackage && isScienceCalcIdentity(knownPackage)) return true
  const exact = records.find(row => row.id === item.id)
  return !!exact && isScienceCalcIdentity(exact.packageName)
}

function pluginStatusLabel(status: PluginMarketStatus | undefined): PluginMarketLabel {
  switch (status) {
    case 'not-installed': return '未安装'
    case 'configuring': return '配置中'
    case 'ready': return '已就绪'
    case 'not-ready': return '未就绪'
    case undefined: return '未安装'
    default: {
      const unexpected: never = status
      return unexpected
    }
  }
}

function matchPluginStatus(item: CommunityItem, records: PluginMarketRecord[], knownPackage?: string) {
  return records.find(row => row.id === item.id)
    ?? (isScienceCalcListing(item, records, knownPackage)
      ? records.find(row => row.id === 'assembled/werden-calc' || isScienceCalcIdentity(`${row.id} ${row.packageName}`))
      : undefined)
}

function listingMatchesRecord(item: CommunityItem, record: PluginMarketRecord) {
  if (record.assembled && (!record.version || !record.sha256)) return true
  return record.version === item.version && record.sha256 === item.sha256
}

function pluginReadyForListing(item: CommunityItem, record: PluginMarketRecord | undefined) {
  return !!record && record.status === 'ready' && listingMatchesRecord(item, record)
}

function hostCalcAssembled(plugins: PluginRow[]) {
  return plugins.some(row => isScienceCalcIdentity(`${row.id} ${row.name}`) && (row.hostStatus === 'active' || row.status === 'available'))
}

function assembledCalcRecord(): PluginMarketRecord {
  return {
    id: 'assembled/werden-calc', version: '', sha256: '', runtime: 'dsh-bundle',
    packageName: '@werden-science/dsh-calc', spec: '', tools: ['calc_eval', 'calc_convert', 'calc_date'],
    permissions: { network: 'none', subprocess: false, credentials: [] },
    status: 'ready', label: '已就绪', degraded: false, reason: null, needsRestart: false,
    assembled: true, application: 'applied', updatedAt: 0,
  }
}

function resolvePluginRecord(item: CommunityItem, records: PluginMarketRecord[], hostPlugins: PluginRow[], knownPackage?: string) {
  const matched = matchPluginStatus(item, records, knownPackage)
  if (matched) return matched
  if (isScienceCalcListing(item, records, knownPackage) && hostCalcAssembled(hostPlugins)) return assembledCalcRecord()
  return undefined
}

function hostPluginCoveredByCommunity(host: PluginRow, community: CommunityItem[], records: PluginMarketRecord[]) {
  return community.filter(item => item.kind === 'plugin').some(item => {
    if (host.id === item.id || host.name === item.name) return true
    return isScienceCalcListing(item, records) && isScienceCalcIdentity(`${host.id} ${host.name}`)
  })
}

function hostPluginDiscovered(item: PluginRow) {
  if (item.status === 'available') return true
  const phase = (item.hostStatus ?? '').toLowerCase()
  return phase === 'active' || phase === 'ready'
}

function gitPinnedSpec(spec: string | undefined) {
  return !!spec && (spec.startsWith('github:') || spec.startsWith('git+https://') || spec.startsWith('git+ssh://'))
}

function permissionText(permissions: PluginPermissions | undefined) {
  if (!permissions) return '未提供'
  return `网络 ${permissions.network} · 子进程 ${permissions.subprocess ? '允许' : '禁止'} · 凭据 ${permissions.credentials.join('、') || '无'}`
}

function confirmSourceText(preview: CommunityPluginPreview) {
  const spec = preview.manifest.install?.spec
  const url = preview.manifest.source.url
  if (spec && url) return `${spec} · ${url}`
  return spec || url || '未提供钉扎来源'
}

function settingsSourceText(preview: CommunityPluginPreview | null, record: PluginMarketRecord | null) {
  if (record) {
    if (record.spec) return record.spec
    if (record.assembled) return '宿主装配，未提供市场钉扎 spec'
    return '未提供钉扎来源'
  }
  if (!preview) return '未提供钉扎来源'
  return confirmSourceText(preview)
}

function settingsVersionText(item: CommunityItem, preview: CommunityPluginPreview | null, record: PluginMarketRecord | null) {
  if (record) return record.version || (record.assembled ? '宿主装配' : '未提供')
  return preview?.manifest.version || item.version
}

function restartNeedText() {
  return '是否需要重启：待宿主安装结果确认。若返回 restart-required，状态停在配置中。'
}

function allowBuildsNeedText(preview: CommunityPluginPreview | null) {
  const spec = preview?.manifest.install?.spec
  const sourceType = preview?.manifest.source.type
  if (gitPinnedSpec(spec) || sourceType === 'github') {
    return '需要 allowBuilds：Git 钉扎安装可能要求 pnpm allowBuilds。市场不会静默放行构建脚本。'
  }
  if (spec) return '需要 allowBuilds：否。当前钉扎为精确版本 spec，通常不需要放行构建脚本。'
  return '需要 allowBuilds：清单未提供可安装 spec，无法判断。'
}

function isCalcPlugin(preview: CommunityPluginPreview | null, record: PluginMarketRecord | null) {
  return isScienceCalcIdentity(preview?.manifest.install?.packageName ?? '') || isScienceCalcIdentity(record?.packageName ?? '')
}

function marketStateOf(loading: boolean, degraded: boolean, count: number): MarketState {
  if (loading) return 'loading'
  if (degraded) return 'degraded'
  if (count === 0) return 'empty'
  return 'ready'
}

/** Unified market over skills, native agents and host-managed plugins. Never auto-executes payloads. */
export function CapabilityMarketPanel({ onOpenAgents }: { onOpenAgents?: () => void }) {
  const [kind, setKind] = useState<Kind>('all')
  const [query, setQuery] = useState('')
  const [items, setItems] = useState<CommunityItem[]>([])
  const [skills, setSkills] = useState<SkillRow[]>([])
  const [localSkills, setLocalSkills] = useState<LocalSkill[]>([])
  const [plugins, setPlugins] = useState<PluginRow[]>([])
  const [pluginRecords, setPluginRecords] = useState<PluginMarketRecord[]>([])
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
  const [pluginConfirm, setPluginConfirm] = useState<CommunityPluginPreview | null>(null)
  const [pluginChecked, setPluginChecked] = useState(false)
  const [pluginInstalling, setPluginInstalling] = useState(false)
  const [pluginSettings, setPluginSettings] = useState<PluginSettingsPanel | null>(null)
  const [pluginPackages, setPluginPackages] = useState<Record<string, string>>({})
  const [loadError, setLoadError] = useState('')
  const loadGeneration = useRef(0)
  const pluginActionGeneration = useRef(0)
  const pluginInstallLock = useRef(false)

  const load = async (signal?: AbortSignal) => {
    const generation = ++loadGeneration.current
    setLoading(true)
    setLoadError('')
    try {
      const [market, skillRows, installed, pluginInventory, pluginStatus] = await Promise.allSettled([
        request<{ items: CommunityItem[] }>('community/market-search', { query: query.trim() }, signal),
        request<SkillRow[]>('catalog/skills', { query: query.trim(), limit: 100, offset: 0 }, signal),
        request<{ items: LocalSkill[] }>('skills/local-list', {}, signal),
        request<{ items: PluginRow[] }>('catalog/plugins-and-mcps', {}, signal),
        request<PluginMarketStatusView>('plugins/status', {}, signal),
      ])
      if (signal?.aborted || generation !== loadGeneration.current) return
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
      if (pluginStatus.status === 'fulfilled') {
        setPluginRecords(pluginStatus.value.items)
        if (pluginStatus.value.degraded) degraded.push(pluginStatus.value.reason || '插件状态探测降级')
      } else {
        setPluginRecords([])
        degraded.push('插件市场状态暂不可用')
      }
      if (degraded.length) setLoadError(degraded.join('；'))
    } catch (cause) {
      if (generation !== loadGeneration.current) return
      if (!(cause instanceof Error && cause.name === 'AbortError')) setLoadError(cause instanceof Error ? cause.message : '科研能力市场暂不可用')
    } finally {
      if (generation === loadGeneration.current && !signal?.aborted) setLoading(false)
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
    const community = items.filter(item => (kind === 'all' || item.kind === kind) &&
      match(item.kind, item.name, item.description, item.publisher, item.license, item.id))
    return {
      community,
      skills: (kind === 'all' || kind === 'skill') ? skills.filter(item => match(item.name, item.description, item.tags.join(' '))) : [],
      localSkills: (kind === 'all' || kind === 'skill') ? localSkills.filter(item => match(item.id, item.description)) : [],
      plugins: (kind === 'all' || kind === 'plugin')
        ? plugins.filter(item => match(item.name, item.id) && !hostPluginCoveredByCommunity(item, community, pluginRecords))
        : [],
      installed,
    }
  }, [items, kind, localSkills, pluginRecords, plugins, query, skills])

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
        ? `已下载插件元数据清单 ${filename}。安装前仍需预览并确认。`
        : `已下载 ${item.name} · ${item.version}（${filename}）。导入前仍需预览并确认。`)
    } catch (cause) {
      setMessage('')
      setError(cause instanceof Error ? cause.message : '下载失败，请重新搜索')
    }
  }

  function beginForeignPreview() {
    pluginActionGeneration.current += 1
    setPluginConfirm(null)
    setPluginChecked(false)
    setPluginSettings(null)
  }

  async function preview(item: CommunityItem) {
    beginForeignPreview()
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

  async function previewPluginInstall(item: CommunityItem) {
    const generation = ++pluginActionGeneration.current
    setMessage('')
    setError('')
    setReview(null)
    setReviewKind(null)
    setReviewSource(null)
    setPluginSettings(null)
    setPluginConfirm(null)
    setPluginChecked(false)
    try {
      const data = await request<CommunityPluginPreview>('plugins/preview', { id: item.id, version: item.version, sha256: item.sha256 })
      if (generation !== pluginActionGeneration.current) return
      const packageName = data.manifest.install?.packageName ?? ''
      if (packageName) setPluginPackages(current => ({ ...current, [item.id]: packageName }))
      const record = resolvePluginRecord(item, pluginRecords, plugins, packageName)
      if (pluginReadyForListing(item, record) || (isScienceCalcIdentity(packageName) && record?.status === 'ready' && record.assembled)) {
        await openPluginSettings(item)
        return
      }
      setPluginConfirm(data)
      setPluginChecked(false)
    } catch (cause) {
      if (generation !== pluginActionGeneration.current) return
      setPluginConfirm(null)
      setError(cause instanceof Error ? cause.message : '插件预览失败')
    }
  }

  async function usePlugin(item: CommunityItem) {
    const record = resolvePluginRecord(item, pluginRecords, plugins, pluginPackages[item.id])
    if (pluginReadyForListing(item, record)) {
      await openPluginSettings(item)
      return
    }
    await previewPluginInstall(item)
  }

  async function confirmPluginInstall() {
    if (!pluginConfirm || !pluginChecked || !pluginConfirm.canInstall || !pluginConfirm.previewToken || pluginInstallLock.current) return
    const preview = pluginConfirm
    const generation = pluginActionGeneration.current
    pluginInstallLock.current = true
    setPluginInstalling(true)
    setError('')
    try {
      const result = await request<PluginMarketRecord>('plugins/confirm-install', {
        previewToken: preview.previewToken, reviewed: true,
      })
      if (generation !== pluginActionGeneration.current) {
        await load()
        return
      }
      setPluginConfirm(null)
      setPluginChecked(false)
      if (result.status === 'not-ready') {
        setError(`未就绪 · degraded: ${String(result.degraded)} · reason: ${result.reason ?? '未提供'}`)
      } else if (result.needsRestart) {
        setMessage(`${result.label} · 需要重启后才能完成安装`)
      } else {
        setMessage(`${preview.manifest.name} · ${result.label}`)
      }
      await load()
    } catch (cause) {
      if (generation !== pluginActionGeneration.current) return
      setPluginConfirm(null)
      setPluginChecked(false)
      setError(cause instanceof Error ? `${cause.message}。确认票据已失效，请重新预览。` : '确认安装失败，请重新预览')
    } finally {
      pluginInstallLock.current = false
      setPluginInstalling(false)
    }
  }

  async function openPluginSettings(item: CommunityItem) {
    const generation = ++pluginActionGeneration.current
    setMessage('')
    setError('')
    setReview(null)
    setReviewKind(null)
    setReviewSource(null)
    setPluginConfirm(null)
    let previewData: CommunityPluginPreview | null = null
    try {
      previewData = await request<CommunityPluginPreview>('plugins/preview', { id: item.id, version: item.version, sha256: item.sha256 })
    } catch (cause) {
      if (generation !== pluginActionGeneration.current) return
      setError(cause instanceof Error ? cause.message : '插件设置预览失败')
    }
    if (generation !== pluginActionGeneration.current) return
    const packageName = previewData?.manifest.install?.packageName ?? pluginPackages[item.id]
    if (packageName) setPluginPackages(current => ({ ...current, [item.id]: packageName }))
    let settings: PluginMarketSettingsView | null = null
    try {
      settings = await request<PluginMarketSettingsView>('plugins/settings', { id: item.id })
    } catch (cause) {
      if (!(cause instanceof Error && cause.name === 'AbortError')) settings = null
    }
    if (generation !== pluginActionGeneration.current) return
    const loadAtStart = loadGeneration.current
    let record = resolvePluginRecord(item, pluginRecords, plugins, packageName)
    if (!record || !settings?.status) {
      try {
        const status = await request<PluginMarketStatusView>('plugins/status', {})
        if (generation !== pluginActionGeneration.current) return
        if (loadAtStart === loadGeneration.current) setPluginRecords(status.items)
        record = resolvePluginRecord(item, status.items, plugins, packageName) ?? record
        if (status.degraded && !settings) {
          settings = { degraded: true, reason: status.reason, notes: status.reason ? [status.reason] : [] }
        }
      } catch (cause) {
        if (!(cause instanceof Error && cause.name === 'AbortError') && !settings) {
          settings = { degraded: true, reason: cause instanceof Error ? cause.message : '插件市场状态暂不可用', notes: [] }
        }
      }
    }
    if (generation !== pluginActionGeneration.current) return
    if (settings?.status) record = { ...(record ?? settings as PluginMarketRecord), ...settings, status: settings.status, label: settings.label ?? pluginStatusLabel(settings.status) }
    setPluginSettings({ item, preview: previewData, settings, record: record ?? null })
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
    beginForeignPreview()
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
  const marketState = marketStateOf(loading, !!loadError, count)
  return (
    <section data-slot="capability-market" data-market-state={marketState} className="flex min-h-full flex-col gap-4 rounded-xl border border-border/70 bg-card/40 p-4 text-foreground">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="text-sm font-medium">科研能力市场</p>
          <p className="mt-1 text-xs text-muted-foreground">统一发现 Skill、智能体与插件。插件先核对钉扎来源与权限，确认后才安装。</p>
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
          <p className="text-xs text-muted-foreground">插件是可执行宿主扩展。上传只校验 werden-plugin.v1 / v2 清单；社区 v2 插件通过使用与设置确认后安装。</p>
          <label className="block text-xs">选择插件清单 JSON<input type="file" accept=".json,application/json" aria-label="选择插件清单 JSON" onChange={event => void onPluginFile(event)} className="mt-1 block w-full text-xs" /></label>
          {pluginPreview && <div className="space-y-1 rounded-md bg-muted/40 p-2 text-xs" role="status">
            <p>{pluginPreview.canConfirm ? '清单格式有效' : '清单未通过安全检查'} · {pluginPreview.manifest.name} {pluginPreview.manifest.version}</p>
            <p className="break-all font-mono text-2xs">投稿路径：{pluginPreview.path}</p>
            {pluginPreview.findings.map(finding => <p key={finding.code} className="text-destructive">{finding.message}</p>)}
            {pluginPreview.canConfirm && <Button size="sm" variant="outline" onClick={() => downloadText('plugin.werden-plugin.json', 'application/json', pluginPreview.content)}><Download className="size-3.5" />下载规范化清单</Button>}
            <p className="text-muted-foreground">上传预览不会安装插件。社区目录中的 v2 插件需在确认页核对后再安装。</p>
          </div>}
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="outline" onClick={onOpenAgents}><FileUp className="size-3.5" />上传 / 分享智能体包</Button>
            <span className="text-xs text-muted-foreground">在智能体配置中导入 .werden-agent.zip，或导出当前自建智能体。</span>
          </div>
        </div>
      </section> : null}
      {loading ? <p role="status" className="text-xs text-muted-foreground">正在读取社区索引、Skill 目录、本机 Skill、宿主插件清单和插件状态…</p> : null}
      {loadError ? <p role="alert" className="rounded-md border border-destructive/30 bg-destructive/10 p-3 text-xs text-destructive">{loadError}</p> : null}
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
      {pluginConfirm ? <section aria-label="插件安装确认" className="space-y-3 rounded-xl border border-border bg-background p-4">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <p className="text-sm font-medium">插件安装确认 · {pluginConfirm.manifest.name} {pluginConfirm.manifest.version}</p>
            <p className="text-xs text-muted-foreground">{pluginConfirm.manifest.description} · {pluginConfirm.manifest.license}</p>
            <p className="break-all font-mono text-2xs text-muted-foreground">SHA-256: {pluginConfirm.sha256}</p>
          </div>
          <Button size="sm" variant="ghost" onClick={() => { pluginActionGeneration.current += 1; setPluginConfirm(null); setPluginChecked(false) }}>关闭确认</Button>
        </div>
        <div className="space-y-1 rounded-md bg-muted/40 p-3 text-xs">
          <p>钉扎来源：{confirmSourceText(pluginConfirm)}</p>
          <p>权限：{permissionText(pluginConfirm.manifest.permissions)}</p>
          <p>{restartNeedText()}</p>
          <p>{allowBuildsNeedText(pluginConfirm)}</p>
        </div>
        {pluginConfirm.findings.map(finding => <p key={`${finding.code}-${finding.message}`} className="text-xs text-destructive"><AlertTriangle className="mr-1 inline size-3" />{finding.message}</p>)}
        {pluginConfirm.canInstall && pluginConfirm.previewToken ? <>
          <label className="block text-xs"><input type="checkbox" checked={pluginChecked} onChange={event => setPluginChecked(event.target.checked)} /> 我已核对钉扎来源、权限，以及是否需要重启或 allowBuilds</label>
          <Button size="sm" disabled={!pluginChecked || pluginInstalling} onClick={() => void confirmPluginInstall()}>确认安装并探测</Button>
        </> : <p role="alert" className="text-xs text-destructive">该清单不能一键安装。v1 或检查未通过的插件只能展示，不能确认安装。</p>}
      </section> : null}
      {pluginSettings ? <section aria-label="插件设置" className="space-y-3 rounded-xl border border-border bg-background p-4">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <p className="text-sm font-medium">插件设置 · {pluginSettings.preview?.manifest.name ?? pluginSettings.item.name}</p>
            <p className="text-xs text-muted-foreground">第一期不写密钥。</p>
          </div>
          <Button size="sm" variant="ghost" onClick={() => { pluginActionGeneration.current += 1; setPluginSettings(null) }}>关闭设置</Button>
        </div>
        <div className="space-y-1 rounded-md bg-muted/40 p-3 text-xs">
          <p>版本：{settingsVersionText(pluginSettings.item, pluginSettings.preview, pluginSettings.record)}</p>
          <p>钉扎来源：{settingsSourceText(pluginSettings.preview, pluginSettings.record)}</p>
          <p>权限：{permissionText(pluginSettings.record?.permissions ?? pluginSettings.preview?.manifest.permissions)}</p>
          <p>宿主状态：{pluginSettings.record?.label ?? pluginStatusLabel(pluginSettings.record?.status)}{pluginSettings.record?.assembled ? ' · 已由宿主装配' : ''}{pluginSettings.settings?.host ? ` · pluginManager ${pluginSettings.settings.host.pluginManager ? '可用' : '缺失'}` : ''}</p>
          {pluginSettings.record?.status === 'not-ready' ? <p>未就绪 · degraded: {String(pluginSettings.record.degraded)} · reason: {pluginSettings.record.reason ?? pluginSettings.settings?.reason ?? '未提供'}</p> : null}
          {pluginSettings.settings?.degraded && pluginSettings.record?.status !== 'not-ready' ? <p>degraded: true · reason: {pluginSettings.settings.reason ?? '未提供'}</p> : null}
          {isCalcPlugin(pluginSettings.preview, pluginSettings.record) ? <p>{CALC_PARAM_NOTES}</p> : null}
          {(pluginSettings.settings?.notes ?? []).map(note => <p key={note}>{note}</p>)}
        </div>
      </section> : null}
      {marketState === 'empty' ? <div className="rounded-xl border border-dashed border-border p-8 text-center text-sm text-muted-foreground">没有匹配的科研能力。可以在上方上传 Skill 或插件清单，或打开智能体导入。</div> : null}
      <div className="grid gap-3 md:grid-cols-2">
        {visible.community.map(item => {
          const record = item.kind === 'plugin' ? resolvePluginRecord(item, pluginRecords, plugins, pluginPackages[item.id]) : undefined
          const listed = record && listingMatchesRecord(item, record) ? record : undefined
          const label = item.kind === 'plugin' ? (listed?.label ?? pluginStatusLabel(listed?.status)) : null
          return <article key={`${item.kind}:${item.id}@${item.version}`} data-plugin-card={item.kind === 'plugin' ? item.id : undefined} className="flex flex-col gap-3 rounded-xl border border-border bg-background p-4">
          <div className="flex items-start justify-between gap-2">
            <div>
              <p className="text-sm font-medium">{item.name}</p>
              <p className="mt-1 text-xs text-muted-foreground">{kindLabel(item.kind)} · {item.version} · {item.publisher} · {item.license}{visible.installed.has(item.id.split('/').at(-1) ?? '') && item.kind === 'skill' ? ' · 已安装' : ''}{label ? ` · ${label}` : ''}</p>
            </div>
            <ShieldCheck className="size-4 text-success" />
          </div>
          <p className="line-clamp-2 text-xs text-muted-foreground">{item.description}</p>
          <p className="break-all font-mono text-2xs text-muted-foreground">SHA-256: {item.sha256}</p>
          {listed?.status === 'not-ready' ? <p role="status" className="rounded-md bg-warning/10 p-2 text-xs text-muted-foreground">未就绪 · degraded: {String(listed.degraded)} · reason: {listed.reason ?? '未提供'}</p> : null}
          <div className="mt-auto flex flex-wrap gap-2">
            {item.kind === 'plugin' ? <>
              <Button size="sm" onClick={() => void usePlugin(item)}>使用</Button>
              <Button size="sm" variant="outline" onClick={() => void openPluginSettings(item)}><Settings className="size-3.5" />设置</Button>
              <Button size="sm" variant="outline" onClick={() => void download(item)}><Download className="size-3.5" />下载清单</Button>
            </> : <>
              <Button size="sm" onClick={() => void download(item)}><Download className="size-3.5" />下载包</Button>
              <Button size="sm" variant="outline" onClick={() => void preview(item)}><ShieldCheck className="size-3.5" />预览并导入</Button>
            </>}
          </div>
        </article>
        })}
        {visible.skills.map(item => <article key={`catalog:${item.id}`} className="flex flex-col gap-3 rounded-xl border border-border bg-background p-4">
          <div className="flex items-start justify-between gap-2">
            <div><p className="text-sm font-medium">{item.name}</p><p className="mt-1 text-xs text-muted-foreground">Skill · {item.tags.join(' · ') || '科研工作流'} · 随包目录</p></div>
            <FileUp className="size-4 text-muted-foreground" />
          </div>
          <p className="line-clamp-3 text-xs text-muted-foreground">{item.description}</p>
          <div className="mt-auto flex flex-wrap gap-2">
            <Button size="sm" variant="outline" onClick={() => { beginForeignPreview(); setReview({ manifest: { id: item.id, name: item.name, version: 'bundled', license: '随包', description: item.description, publisher: { id: 'werden-science', displayName: 'Werden-Science' }, artifact: { bytes: 0, sha256: '' } }, content: item.description, sha256: '', bytes: 0, findings: [], canConfirm: false } as SkillPreview); setReviewKind('skill'); setReviewSource('catalog') }}>查看能力</Button>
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
          <p className="text-xs text-muted-foreground">宿主状态：{item.hostStatus ?? '未提供'} · {hostPluginDiscovered(item) ? '已发现' : '未就绪'}</p>
          {!hostPluginDiscovered(item) ? <p role="status" className="rounded-md bg-warning/10 p-2 text-xs text-muted-foreground">未就绪 · degraded: true · reason: 宿主插件未就绪</p> : null}
          <p className="rounded-md bg-warning/10 p-2 text-xs text-muted-foreground">插件由 DSH 宿主管理。市场只展示目录和元数据，不自行解压、执行或静默安装。</p>
          <Button size="sm" variant="outline" onClick={() => setNoticeSafe('回到 DSH 宿主插件页启用或安装插件；科研工作台不会绕过宿主审批。')}>查看宿主安装说明</Button>
        </article>)}
      </div>
    </section>
  )

  function setNoticeSafe(value: string) { setMessage(value); setError('') }
}
