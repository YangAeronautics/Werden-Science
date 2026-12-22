import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  AlertTriangle,
  ArrowLeft,
  Check,
  Copy,
  Database,
  Download,
  FileCode2,
  FileText,
  FolderArchive,
  GitPullRequest,
  Layers,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Terminal,
  Users,
} from 'lucide-react'
import { cn } from './registry/lib/utils.ts'
import { Button } from './registry/ui/button.tsx'
import { Input } from './registry/ui/input.tsx'
import { MarkdownView } from './registry/ui/markdown-view.tsx'
import { request } from './hub-http.ts'

export interface MarketCatalogDatasetSummary {
  readonly id: string
  readonly name: string
  readonly category: string
  readonly sizeLabel: string
  readonly license: string
  readonly containsHumanOrPrivateData: boolean
  readonly summary: string
  readonly fileCount: number
  readonly cliCount?: number
}

export interface MarketCatalogPackRow {
  readonly packId: string
  readonly name: string
  readonly version: string
  readonly author: string
  readonly license: string
  readonly category: string
  readonly summary: string
  readonly tags: readonly string[]
  readonly manifestSha256: string
  readonly datasets: readonly MarketCatalogDatasetSummary[]
  readonly agents: readonly {
    readonly id: string
    readonly name: string
    readonly role: string
    readonly depthHint: 'L1' | 'L2'
    readonly readOnlyAuditor: boolean
  }[]
  readonly skills: readonly {
    readonly id: string
    readonly name: string
    readonly description: string
  }[]
}

export interface WorkshopPackRow {
  readonly slug: string
  readonly valid: boolean
  readonly error?: string
  readonly preview?: {
    readonly meta: {
      readonly id: string
      readonly name: string
      readonly version: string
      readonly author: string
      readonly license: string
      readonly category: string
      readonly summary: string
    }
    readonly manifestSha256: string
    readonly datasets: readonly MarketCatalogDatasetSummary[]
    readonly agents: readonly {
      readonly id: string
      readonly name: string
      readonly role: string
      readonly depthHint: 'L1' | 'L2'
      readonly readOnlyAuditor: boolean
      readonly effectiveDefaultPermission: string
      readonly skills: readonly string[]
    }[]
    readonly skills: readonly { readonly id: string; readonly name: string; readonly description: string }[]
  }
}

interface MarketCatalogResponse {
  readonly repo: string
  readonly packs: readonly MarketCatalogPackRow[]
  readonly installedDatasets: readonly MarketCatalogDatasetSummary[]
  readonly installedState: {
    readonly datasets: readonly string[]
    readonly agents: readonly string[]
    readonly skills: readonly string[]
  }
  readonly workshopPacks: readonly WorkshopPackRow[]
  readonly degraded: boolean
  readonly reason: string | null
}

interface ItemDetailResponse {
  readonly id: string
  readonly packId?: string
  readonly source: 'market' | 'workshop' | 'installed-dataset'
  readonly title?: string
  readonly summary?: string
  readonly category?: string
  readonly license?: string
  readonly sizeLabel?: string
  readonly containsHumanOrPrivateData?: boolean
  readonly readme: string
  readonly cliUsage: string
  readonly files: readonly { readonly path: string; readonly sizeBytes: number; readonly role: string }[]
}

interface InstallPreviewResponse {
  readonly source: 'market' | 'workshop'
  readonly packId: string
  readonly repo: string
  readonly preview: NonNullable<WorkshopPackRow['preview']>
  readonly runtimes: {
    readonly python: { readonly available: boolean; readonly version: string | null }
    readonly rscript: { readonly available: boolean; readonly version: string | null }
  }
}

interface ExportPackResponse {
  readonly packId: string
  readonly sha256: string
  readonly byteLength: number
  readonly zipPath: string
  readonly catalogEntryPath: string
  readonly pr: {
    readonly status: 'not_requested' | 'credentials_missing' | 'created' | 'failed'
    readonly url?: string
    readonly degraded: boolean
    readonly reason: string | null
  }
}

export interface MarketHubPanelProps {
  readonly mode?: 'all' | 'market' | 'workshop' | undefined
  readonly activeTopicId?: string | undefined
  readonly activeTopicTitle?: string | undefined
  readonly onExitToCreationMode?: (() => void) | undefined
  readonly onPackInstalled?: (() => void | Promise<void>) | undefined
  readonly onDatasetAttached?: ((result: { objectId: string; title: string; datasetPath: string }) => void) | undefined
}

type HubSection = 'datasets' | 'agents' | 'skills' | 'workshop'
type DatasetDetailTab = 'overview' | 'files' | 'cli'

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`
}

export function MarketHubPanel({
  mode = 'all',
  activeTopicId,
  activeTopicTitle,
  onExitToCreationMode,
  onPackInstalled,
  onDatasetAttached,
}: MarketHubPanelProps) {
  const [section, setSection] = useState<HubSection>(mode === 'workshop' ? 'workshop' : 'datasets')
  const effectiveSection: HubSection = mode === 'workshop' ? 'workshop' : section
  const [repoSlug, setRepoSlug] = useState('YangAeronautics/werden-science-agents')
  const [query, setQuery] = useState('')
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [catalog, setCatalog] = useState<MarketCatalogResponse | null>(null)

  const [detailTarget, setDetailTarget] = useState<{
    source: 'market' | 'workshop' | 'installed-dataset'
    packId: string
    datasetId?: string
    title: string
    category: string
    license: string
    sizeLabel: string
  } | null>(null)
  const [detailTab, setDetailTab] = useState<DatasetDetailTab>('overview')
  const [detailLoading, setDetailLoading] = useState(false)
  const [detailData, setDetailData] = useState<ItemDetailResponse | null>(null)

  const [installModal, setInstallModal] = useState<InstallPreviewResponse | null>(null)
  const [actionBusy, setActionBusy] = useState(false)
  const [copiedKey, setCopiedKey] = useState<string | null>(null)
  const [exportReceipt, setExportReceipt] = useState<ExportPackResponse | null>(null)

  const loadMarket = useCallback(async (targetRepo: string) => {
    setLoading(true)
    setError(null)
    try {
      const res = await request<MarketCatalogResponse>('market/catalog', { repo: targetRepo })
      setCatalog(res)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void loadMarket(repoSlug)
  }, [loadMarket, repoSlug])

  const openDatasetDetail = useCallback(
    async (input: {
      source: 'market' | 'workshop' | 'installed-dataset'
      packId: string
      datasetId?: string
      title: string
      category: string
      license: string
      sizeLabel: string
    }) => {
      setDetailTarget(input)
      setDetailTab('overview')
      setDetailLoading(true)
      setDetailData(null)
      setError(null)
      try {
        const res = await request<ItemDetailResponse>('market/item-detail', {
          source: input.source,
          id: input.source === 'installed-dataset' ? (input.datasetId ?? input.packId) : input.packId,
          ...(input.datasetId && input.source !== 'installed-dataset' ? { datasetId: input.datasetId } : {}),
          repo: repoSlug,
        })
        setDetailData(res)
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err))
      } finally {
        setDetailLoading(false)
      }
    },
    [repoSlug],
  )

  const openInstallReview = useCallback(
    async (source: 'market' | 'workshop', packId: string) => {
      setActionBusy(true)
      setError(null)
      try {
        const res = await request<InstallPreviewResponse>('market/preview-install', {
          source,
          packId,
          repo: repoSlug,
        })
        setInstallModal(res)
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err))
      } finally {
        setActionBusy(false)
      }
    },
    [repoSlug],
  )

  const handleConfirmInstall = useCallback(async () => {
    if (!installModal) return
    setActionBusy(true)
    setError(null)
    try {
      const res = await request<{
        packId: string
        installedDatasets: string[]
        installedSkills: string[]
        installedAgents: string[]
      }>('market/confirm-install', {
        source: installModal.source,
        packId: installModal.packId,
        reviewedPermissions: true,
        repo: repoSlug,
      })
      setInstallModal(null)
      setNotice(
        `已热装载资产包 ${res.packId}：智能体 ${res.installedAgents.length} 名、技能 ${res.installedSkills.length} 项、数据库 ${res.installedDatasets.length} 个（无需重启即可使用）。`,
      )
      await loadMarket(repoSlug)
      await onPackInstalled?.()
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setActionBusy(false)
    }
  }, [installModal, loadMarket, onPackInstalled, repoSlug])

  const handleAttachDataset = useCallback(
    async (datasetId: string, packId?: string, source: 'market' | 'workshop' | 'installed-dataset' = 'market') => {
      if (!activeTopicId) {
        setError('请先在左栏上方选择一个当前课题，再将该数据库导入课题生成 Dataset 对象。')
        return
      }
      setActionBusy(true)
      setError(null)
      try {
        const res = await request<{ objectId: string; title: string; datasetPath: string }>('market/attach-dataset', {
          datasetId,
          topicId: activeTopicId,
          ...(packId && source !== 'installed-dataset' ? { packId, source } : {}),
          repo: repoSlug,
        })
        setNotice(`已将「${res.title}」导入当前课题并生成 Dataset 对象（路径：${res.datasetPath}）。`)
        await loadMarket(repoSlug)
        onDatasetAttached?.(res)
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err))
      } finally {
        setActionBusy(false)
      }
    },
    [activeTopicId, loadMarket, onDatasetAttached, repoSlug],
  )

  const handleExportPack = useCallback(
    async (packId: string, createGithubPr: boolean) => {
      setActionBusy(true)
      setError(null)
      setExportReceipt(null)
      try {
        const res = await request<ExportPackResponse>('market/export-pack', {
          packId,
          createGithubPr,
          repo: repoSlug,
        })
        setExportReceipt(res)
        setNotice(
          res.pr.status === 'created'
            ? `已通过脱敏安检并向 ${repoSlug} 提交 Pull Request！`
            : `已通过脱敏安检并生成离线包：${res.zipPath}`,
        )
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err))
      } finally {
        setActionBusy(false)
      }
    },
    [repoSlug],
  )

  const copyText = useCallback((key: string, text: string) => {
    void navigator.clipboard?.writeText(text)
    setCopiedKey(key)
    setTimeout(() => setCopiedKey(prev => (prev === key ? null : prev)), 1800)
  }, [])

  const qLower = query.trim().toLowerCase()

  const datasetCards = useMemo(() => {
    const map = new Map<
      string,
      MarketCatalogDatasetSummary & {
        packId: string
        source: 'market' | 'workshop' | 'installed-dataset'
        installed: boolean
      }
    >()
    const installedIds = new Set(catalog?.installedState.datasets ?? [])
    for (const pack of catalog?.packs ?? []) {
      for (const ds of pack.datasets) {
        map.set(ds.id, {
          ...ds,
          packId: pack.packId,
          source: 'market',
          installed: installedIds.has(ds.id),
        })
      }
    }
    for (const wp of catalog?.workshopPacks ?? []) {
      if (!wp.valid || !wp.preview) continue
      for (const ds of wp.preview.datasets) {
        if (!map.has(ds.id)) {
          map.set(ds.id, {
            ...ds,
            packId: wp.slug,
            source: 'workshop',
            installed: installedIds.has(ds.id),
          })
        }
      }
    }
    for (const inst of catalog?.installedDatasets ?? []) {
      if (!map.has(inst.id)) {
        map.set(inst.id, {
          ...inst,
          packId: inst.id,
          source: 'installed-dataset',
          installed: true,
        })
      }
    }
    return [...map.values()].filter(
      item =>
        !qLower ||
        item.name.toLowerCase().includes(qLower) ||
        item.id.toLowerCase().includes(qLower) ||
        item.category.toLowerCase().includes(qLower) ||
        item.summary.toLowerCase().includes(qLower),
    )
  }, [catalog, qLower])

  const agentTeamCards = useMemo(() => {
    return (catalog?.packs ?? []).filter(
      pack =>
        pack.agents.length > 0 &&
        (!qLower ||
          pack.name.toLowerCase().includes(qLower) ||
          pack.packId.toLowerCase().includes(qLower) ||
          pack.summary.toLowerCase().includes(qLower) ||
          pack.agents.some(a => a.name.toLowerCase().includes(qLower))),
    )
  }, [catalog, qLower])

  const marketSkillCards = useMemo(() => {
    const out: Array<{
      id: string
      name: string
      description: string
      packId: string
      packName: string
      installed: boolean
    }> = []
    const installedSet = new Set(catalog?.installedState.skills ?? [])
    for (const pack of catalog?.packs ?? []) {
      for (const sk of pack.skills) {
        if (
          !qLower ||
          sk.name.toLowerCase().includes(qLower) ||
          sk.id.toLowerCase().includes(qLower) ||
          sk.description.toLowerCase().includes(qLower)
        ) {
          out.push({
            ...sk,
            packId: pack.packId,
            packName: pack.name,
            installed: installedSet.has(sk.id),
          })
        }
      }
    }
    return out
  }, [catalog, qLower])

  return (
    <div
      data-slot="werden-market-hub-panel"
      className="flex h-full min-h-0 w-full flex-col gap-4 overflow-y-auto px-6 py-5 text-foreground"
    >
      {/* Top Toolbar: Market Repository, Search & Section Tabs */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-card p-3.5">
        {mode === 'workshop' ? (
          <div className="flex items-center gap-2" data-slot="werden-workshop-header">
            <FolderArchive className="size-4 text-primary" />
            <span className="text-sm font-medium text-foreground">
              创造工坊 · 本地 DIY 智能体与科研包 ({catalog?.workshopPacks.length ?? 0})
            </span>
          </div>
        ) : (
          <div className="flex flex-wrap items-center gap-1.5" role="tablist" aria-label="科研能力市场分类">
            {(
              [
                { id: 'datasets', label: `全部数据集 (${datasetCards.length})`, icon: Database },
                { id: 'agents', label: `智能体市场 (${agentTeamCards.length})`, icon: Users },
                { id: 'skills', label: `科研技能 (${marketSkillCards.length})`, icon: Sparkles },
                ...(mode === 'all'
                  ? [{ id: 'workshop' as const, label: `创造工坊 & 上传 (${catalog?.workshopPacks.length ?? 0})`, icon: FolderArchive }]
                  : []),
              ] as const
            ).map(tab => {
              const Icon = tab.icon
              const active = effectiveSection === tab.id
              return (
                <button
                  key={tab.id}
                type="button"
                role="tab"
                aria-selected={active}
                data-slot={`market-tab-${tab.id}`}
                onClick={() => {
                  setSection(tab.id)
                  setDetailTarget(null)
                }}
                className={cn(
                  'inline-flex cursor-pointer items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition-colors',
                  active
                    ? 'bg-primary text-primary-foreground shadow-xs'
                    : 'text-muted-foreground hover:bg-muted hover:text-foreground',
                )}
              >
                <Icon className="size-3.5" aria-hidden />
                <span>{tab.label}</span>
              </button>
            )
          })}
          </div>
        )}

        <div className="flex flex-wrap items-center gap-2">
          <Input
            value={query}
            onChange={e => setQuery(e.currentTarget.value)}
            placeholder="搜索数据库、智能体团队或技能…"
            aria-label="搜索科研能力市场"
            className="h-8 w-52 text-xs"
          />
          <Input
            value={repoSlug}
            onChange={e => setRepoSlug(e.currentTarget.value)}
            aria-label="GitHub 市场仓库"
            className="h-8 w-60 font-mono text-xs"
          />
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={loading}
            onClick={() => void loadMarket(repoSlug)}
          >
            <RefreshCw className={cn('mr-1 size-3.5', loading && 'animate-spin')} />
            刷新
          </Button>
        </div>
      </div>

      {/* Explicit Degradation / Notice / Error Banners */}
      {catalog?.degraded && catalog.reason ? (
        <div
          role="status"
          data-slot="market-degraded-banner"
          className="flex items-center gap-2 rounded-xl border border-warning/40 bg-warning/10 px-3.5 py-2 text-xs text-foreground"
        >
          <AlertTriangle className="size-4 shrink-0 text-muted-foreground" />
          <span>{catalog.reason}</span>
        </div>
      ) : null}

      {notice ? (
        <div
          role="status"
          data-slot="market-notice-banner"
          className="flex items-center justify-between gap-2 rounded-xl border border-primary/40 bg-primary/10 px-3.5 py-2 text-xs text-foreground"
        >
          <span>{notice}</span>
          <button
            type="button"
            onClick={() => setNotice(null)}
            className="cursor-pointer text-muted-foreground hover:text-foreground"
          >
            关闭
          </button>
        </div>
      ) : null}

      {error ? (
        <div
          role="alert"
          data-slot="market-error-banner"
          className="flex items-center justify-between gap-2 rounded-xl border border-destructive/40 bg-destructive/10 px-3.5 py-2 text-xs text-destructive"
        >
          <span>{error}</span>
          <button
            type="button"
            onClick={() => setError(null)}
            className="cursor-pointer underline"
          >
            关闭
          </button>
        </div>
      ) : null}

      {/* Dataset Detail View (概述 README.md | 文件 | CLI 使用 + 使用文件) */}
      {detailTarget ? (
        <div
          data-slot="market-dataset-detail"
          className="flex flex-col gap-4 rounded-2xl border border-border bg-card p-5 shadow-xs"
        >
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border pb-3">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => setDetailTarget(null)}
            >
              <ArrowLeft className="mr-1.5 size-3.5" />
              返回全部数据集
            </Button>
            <div className="flex flex-wrap items-center gap-2">
              {activeTopicTitle ? (
                <span className="text-xs text-muted-foreground">当前课题：{activeTopicTitle}</span>
              ) : null}
              <Button
                type="button"
                size="sm"
                data-slot="dataset-use-files-btn"
                disabled={actionBusy}
                onClick={() =>
                  void handleAttachDataset(
                    detailTarget.datasetId ?? detailTarget.packId,
                    detailTarget.packId,
                    detailTarget.source,
                  )
                }
              >
                <FileCode2 className="mr-1.5 size-3.5" />
                使用文件（导入当前课题）
              </Button>
            </div>
          </div>

          <div className="flex flex-wrap items-start gap-4">
            <div className="flex h-24 w-36 shrink-0 items-center justify-center rounded-xl border border-border bg-primary/10 px-3 text-center font-mono text-xs font-semibold uppercase tracking-wide text-foreground">
              {(detailTarget.datasetId ?? detailTarget.packId).replace(/-/g, ' ')}
            </div>
            <div className="min-w-0 flex-1 space-y-1.5">
              <h3 className="text-base font-semibold text-foreground">{detailTarget.title}</h3>
              <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                <span className="rounded-md bg-muted px-2 py-0.5 font-medium text-foreground">
                  {detailTarget.category}
                </span>
                <span className="rounded-md border border-border px-2 py-0.5">
                  许可：{detailTarget.license}
                </span>
                <span className="rounded-md border border-border px-2 py-0.5">
                  规模：{detailTarget.sizeLabel}
                </span>
              </div>
              {detailData?.summary ? (
                <p className="pt-1 text-xs leading-relaxed text-muted-foreground">{detailData.summary}</p>
              ) : null}
            </div>
          </div>

          <div className="flex items-center gap-1 border-b border-border" role="tablist">
            {(
              [
                { id: 'overview', label: '概述', icon: FileText },
                { id: 'files', label: `文件 (${detailData?.files.length ?? 0})`, icon: Layers },
                { id: 'cli', label: 'CLI 使用', icon: Terminal },
              ] as const
            ).map(t => {
              const Icon = t.icon
              const active = detailTab === t.id
              return (
                <button
                  key={t.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  data-slot={`dataset-detail-tab-${t.id}`}
                  onClick={() => setDetailTab(t.id)}
                  className={cn(
                    'inline-flex cursor-pointer items-center gap-1.5 border-b-2 px-3.5 py-2 text-xs font-medium transition-colors',
                    active
                      ? 'border-primary text-foreground'
                      : 'border-transparent text-muted-foreground hover:text-foreground',
                  )}
                >
                  <Icon className="size-3.5" />
                  <span>{t.label}</span>
                </button>
              )
            })}
          </div>

          {detailLoading ? (
            <p role="status" className="py-6 text-xs text-muted-foreground">
              正在读取数据库说明文档与文件清单…
            </p>
          ) : detailData ? (
            detailTab === 'overview' ? (
              <div
                data-slot="dataset-readme-view"
                className="max-h-[480px] overflow-auto rounded-xl border border-border bg-muted/25 p-5"
              >
                <MarkdownView source={detailData.readme} />
              </div>
            ) : detailTab === 'files' ? (
              <div className="divide-y divide-border rounded-xl border border-border">
                {detailData.files.map(file => (
                  <div
                    key={file.path}
                    className="flex items-center justify-between gap-3 px-3.5 py-2 text-xs"
                  >
                    <span className="font-mono text-foreground">{file.path}</span>
                    <div className="flex items-center gap-2 text-muted-foreground">
                      <span className="rounded bg-muted px-1.5 py-0.5 uppercase">{file.role}</span>
                      <span>{formatBytes(file.sizeBytes)}</span>
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <div className="space-y-2.5">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-medium text-foreground">数据库控制 CLI 与安装指南</span>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => copyText('cli-usage', detailData.cliUsage)}
                  >
                    {copiedKey === 'cli-usage' ? (
                      <>
                        <Check className="mr-1 size-3.5" />
                        已复制
                      </>
                    ) : (
                      <>
                        <Copy className="mr-1 size-3.5" />
                        复制说明
                      </>
                    )}
                  </Button>
                </div>
                <div
                  data-slot="dataset-cli-view"
                  className="max-h-[440px] overflow-auto rounded-xl border border-border bg-muted/25 p-5"
                >
                  <MarkdownView source={detailData.cliUsage} />
                </div>
              </div>
            )
          ) : null}
        </div>
      ) : loading ? (
        <div role="status" className="rounded-xl border border-border bg-card p-8 text-center text-xs text-muted-foreground">
          正在同步科研能力库与本地创造工坊目录…
        </div>
      ) : effectiveSection === 'datasets' ? (
        /* Section 1: Multi-discipline Dataset Shelf (OpenDataLab card grid) */
        datasetCards.length === 0 ? (
          <div className="rounded-2xl border border-border bg-card p-8 text-center">
            <p className="text-sm font-medium text-foreground">当前货架暂无匹配的数据库项目</p>
            <p className="mt-1 text-xs text-muted-foreground">
              可切换至「创造工坊 & 上传」在 DSH 创造模式（preset: cordis）中生成任意学科数据库目录（README.md + 文件 + CLI）。
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
            {datasetCards.map(ds => (
              <article
                key={`${ds.source}:${ds.id}`}
                data-slot="market-dataset-card"
                className="flex flex-col justify-between rounded-2xl border border-border bg-card overflow-hidden shadow-xs transition-colors hover:border-primary/40"
              >
                <div>
                  <button
                    type="button"
                    onClick={() =>
                      void openDatasetDetail({
                        source: ds.source,
                        packId: ds.packId,
                        datasetId: ds.id,
                        title: ds.name,
                        category: ds.category,
                        license: ds.license,
                        sizeLabel: ds.sizeLabel,
                      })
                    }
                    className="flex h-24 w-full cursor-pointer items-center justify-center bg-primary/10 px-4 text-center font-mono text-xs font-bold uppercase tracking-wider text-foreground transition-opacity hover:opacity-90"
                  >
                    {ds.id.replace(/-/g, ' ')}
                  </button>
                  <div className="space-y-2 p-4">
                    <div className="flex items-center justify-between gap-2">
                      <span className="rounded-md bg-muted px-2 py-0.5 text-[11px] font-medium text-foreground">
                        {ds.category}
                      </span>
                      {ds.containsHumanOrPrivateData ? (
                        <span className="rounded-md border border-warning/40 bg-warning/10 px-2 py-0.5 text-[11px] text-foreground">
                          受限微数据本地绑定
                        </span>
                      ) : null}
                    </div>
                    <h4 className="line-clamp-1 text-sm font-semibold text-foreground">{ds.name}</h4>
                    <p className="line-clamp-2 text-xs leading-relaxed text-muted-foreground">{ds.summary}</p>
                  </div>
                </div>

                <div className="space-y-3 px-4 pb-4">
                  <div className="grid grid-cols-3 gap-2 rounded-xl bg-muted/40 p-2.5 text-xs">
                    <div>
                      <div className="text-[11px] text-muted-foreground">规模</div>
                      <div className="truncate font-semibold text-foreground">{ds.sizeLabel}</div>
                    </div>
                    <div>
                      <div className="text-[11px] text-muted-foreground">文件 / CLI</div>
                      <div className="font-semibold text-foreground">
                        {ds.fileCount} / {ds.cliCount ?? 0}
                      </div>
                    </div>
                    <div>
                      <div className="text-[11px] text-muted-foreground">许可</div>
                      <div className="truncate font-semibold text-foreground">{ds.license}</div>
                    </div>
                  </div>

                  <div className="flex items-center justify-between gap-2">
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      className="flex-1"
                      onClick={() =>
                        void openDatasetDetail({
                          source: ds.source,
                          packId: ds.packId,
                          datasetId: ds.id,
                          title: ds.name,
                          category: ds.category,
                          license: ds.license,
                          sizeLabel: ds.sizeLabel,
                        })
                      }
                    >
                      查看概述与 CLI
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      className="flex-1"
                      disabled={actionBusy}
                      onClick={() => void handleAttachDataset(ds.id, ds.packId, ds.source)}
                    >
                      导入当前课题
                    </Button>
                  </div>
                </div>
              </article>
            ))}
          </div>
        )
      ) : effectiveSection === 'agents' ? (
        /* Section 2: Multi-Level Agent Teams Market */
        agentTeamCards.length === 0 ? (
          <div className="rounded-2xl border border-border bg-card p-8 text-center text-xs text-muted-foreground">
            智能体市场暂无匹配的团队包。可在 DSH 创造模式手搓后一键装载并发布至此。
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            {agentTeamCards.map(pack => {
              const allInstalled = pack.agents.every(a => catalog?.installedState.agents.includes(a.id))
              return (
                <article
                  key={pack.packId}
                  data-slot="market-agent-pack-card"
                  className="flex flex-col justify-between gap-3 rounded-2xl border border-border bg-card p-4 shadow-xs"
                >
                  <div className="space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="rounded-md bg-muted px-2 py-0.5 text-xs font-medium text-foreground">
                        {pack.category} · v{pack.version}
                      </span>
                      <span className="text-xs text-muted-foreground">
                        {pack.license} · {pack.author}
                      </span>
                    </div>
                    <h4 className="text-sm font-semibold text-foreground">{pack.name}</h4>
                    <p className="text-xs leading-relaxed text-muted-foreground">{pack.summary}</p>
                    <div className="flex flex-wrap gap-1.5 pt-1">
                      {pack.agents.map(member => (
                        <span
                          key={member.id}
                          className={cn(
                            'inline-flex items-center gap-1 rounded-lg border px-2 py-0.5 text-[11px]',
                            member.readOnlyAuditor
                              ? 'border-primary/40 bg-primary/10 text-foreground'
                              : 'border-border bg-muted/40 text-foreground',
                          )}
                        >
                          <span className="font-mono font-semibold">{member.depthHint}</span>
                          <span>{member.name}</span>
                          {member.readOnlyAuditor ? (
                            <ShieldCheck className="size-3 text-primary" aria-label="独立只读审计员" />
                          ) : null}
                        </span>
                      ))}
                    </div>
                  </div>
                  <div className="flex items-center justify-between border-t border-border pt-3">
                    <span className="text-xs text-muted-foreground">
                      含 {pack.agents.length} 名成员 · {pack.skills.length} 项配套技能
                    </span>
                    <Button
                      type="button"
                      size="sm"
                      variant={allInstalled ? 'outline' : 'default'}
                      disabled={actionBusy}
                      onClick={() => void openInstallReview('market', pack.packId)}
                    >
                      <Download className="mr-1.5 size-3.5" />
                      {allInstalled ? '重新核验装载' : '预览权限并安装'}
                    </Button>
                  </div>
                </article>
              )
            })}
          </div>
        )
      ) : effectiveSection === 'skills' ? (
        /* Section 3: Market Scientific Skills */
        marketSkillCards.length === 0 ? (
          <div className="rounded-2xl border border-border bg-card p-8 text-center text-xs text-muted-foreground">
            暂无外部市场技能条目（内置 37 项核心技能请在顶部切换至「能力目录」查看）。
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            {marketSkillCards.map(sk => (
              <div
                key={`${sk.packId}:${sk.id}`}
                className="flex flex-col justify-between gap-2 rounded-xl border border-border bg-card p-4"
              >
                <div className="space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono text-xs font-semibold text-foreground">{sk.id}</span>
                    <span className="rounded bg-muted px-2 py-0.5 text-[11px] text-muted-foreground">
                      所属包：{sk.packName}
                    </span>
                  </div>
                  <p className="text-xs leading-relaxed text-muted-foreground">{sk.description}</p>
                </div>
                <div className="flex items-center justify-end pt-1">
                  <Button
                    type="button"
                    size="sm"
                    variant={sk.installed ? 'outline' : 'default'}
                    disabled={actionBusy}
                    onClick={() => void openInstallReview('market', sk.packId)}
                  >
                    {sk.installed ? '已安装（重新装载）' : '安装所属资产包'}
                  </Button>
                </div>
              </div>
            ))}
          </div>
        )
      ) : (
        /* Section 4: Local Creation Mode Workshop & Sanitized Market Upload */
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-border bg-card p-4">
            <div className="space-y-1">
              <h4 className="text-sm font-semibold text-foreground">
                基于 DSH 原生「创造模式（preset: cordis）」手搓自定义智能体与数据库
              </h4>
              <p className="text-xs leading-relaxed text-muted-foreground">
                切回 DSH 原生会话并将模式切换为「创造模式」，系统已自动为创造模式注入
                <code className="mx-1 rounded bg-muted px-1.5 py-0.5 font-mono">werden-creator-guide</code>
                指南技能。手搓落在
                <code className="mx-1 rounded bg-muted px-1.5 py-0.5 font-mono">workshop/&lt;pack-id&gt;/</code>
                的草稿包将自动出现在下方，可一键热装载至本工作台或经密钥/微数据脱敏后导出上传 GitHub 市场。
              </p>
            </div>
            {onExitToCreationMode ? (
              <Button type="button" variant="outline" size="sm" onClick={onExitToCreationMode}>
                返回 DSH 打开创造模式
              </Button>
            ) : null}
          </div>

          {exportReceipt ? (
            <div
              data-slot="workshop-export-receipt"
              className="space-y-1.5 rounded-xl border border-primary/40 bg-primary/10 p-3.5 text-xs text-foreground"
            >
              <div className="font-semibold">脱敏打包结果（SHA-256: {exportReceipt.sha256.slice(0, 16)}…）</div>
              <div className="font-mono text-[11px]">离线 ZIP：{exportReceipt.zipPath}</div>
              <div className="font-mono text-[11px]">目录清单：{exportReceipt.catalogEntryPath}</div>
              {exportReceipt.pr.reason ? <div className="text-muted-foreground">{exportReceipt.pr.reason}</div> : null}
              {exportReceipt.pr.url ? (
                <a
                  href={exportReceipt.pr.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-block font-medium text-primary underline"
                >
                  打开已创建的 GitHub Pull Request
                </a>
              ) : null}
            </div>
          ) : null}

          {(catalog?.workshopPacks ?? []).length === 0 ? (
            <div className="rounded-2xl border border-border bg-card p-8 text-center text-xs text-muted-foreground">
              本地 <code className="font-mono">workshop/</code> 目录暂无待收编草稿包。请在 DSH 创造模式中发送提示词创建。
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
              {(catalog?.workshopPacks ?? []).map(wp => (
                <div
                  key={wp.slug}
                  data-slot="workshop-pack-card"
                  className="flex flex-col justify-between gap-3 rounded-2xl border border-border bg-card p-4"
                >
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono text-xs font-semibold text-foreground">{wp.slug}</span>
                      <span
                        className={cn(
                          'rounded-full px-2 py-0.5 text-[11px] font-medium',
                          wp.valid
                            ? 'bg-primary/10 text-foreground'
                            : 'bg-destructive/10 text-destructive',
                        )}
                      >
                        {wp.valid ? '安检通过' : '待修复'}
                      </span>
                    </div>
                    {wp.preview ? (
                      <>
                        <div className="text-sm font-semibold text-foreground">
                          {wp.preview.meta.name} (v{wp.preview.meta.version})
                        </div>
                        <p className="text-xs text-muted-foreground">{wp.preview.meta.summary}</p>
                        <div className="text-[11px] text-muted-foreground">
                          包含：数据库 {wp.preview.datasets.length} 个 · 智能体 {wp.preview.agents.length} 名 · 技能{' '}
                          {wp.preview.skills.length} 项
                        </div>
                      </>
                    ) : (
                      <p className="text-xs text-destructive">{wp.error}</p>
                    )}
                  </div>

                  {wp.valid ? (
                    <div className="flex flex-wrap items-center justify-end gap-2 border-t border-border pt-3">
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        disabled={actionBusy}
                        onClick={() => void handleExportPack(wp.slug, false)}
                      >
                        脱敏导出 .zip
                      </Button>
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        disabled={actionBusy}
                        onClick={() => void handleExportPack(wp.slug, true)}
                      >
                        <GitPullRequest className="mr-1 size-3.5" />
                        上传至市场 PR
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        disabled={actionBusy}
                        onClick={() => void openInstallReview('workshop', wp.slug)}
                      >
                        一键核验装载
                      </Button>
                    </div>
                  ) : null}
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Permission & Runtime Review Modal before Installing Agents/Skills/Datasets */}
      {installModal ? (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="科研资产包权限与依赖复核"
          data-slot="market-install-review-dialog"
          className="fixed inset-0 z-50 flex items-center justify-center bg-background/80 p-4 backdrop-blur-xs"
        >
          <div className="flex max-h-[85vh] w-full max-w-xl flex-col gap-4 overflow-y-auto rounded-2xl border border-border bg-card p-5 shadow-xl">
            <div className="space-y-1 border-b border-border pb-3">
              <h3 className="text-base font-semibold text-foreground">
                确认装载：{installModal.preview.meta.name} (v{installModal.preview.meta.version})
              </h3>
              <p className="text-xs text-muted-foreground">
                来源：{installModal.source === 'workshop' ? '本地创造工坊沙箱' : installModal.repo} · 许可证：
                {installModal.preview.meta.license} · SHA-256：{installModal.preview.manifestSha256.slice(0, 16)}…
              </p>
            </div>

            <div className="space-y-3 text-xs">
              <div className="rounded-xl border border-border bg-muted/40 p-3">
                <div className="mb-1.5 font-semibold text-foreground">本机统计与脚本环境体检</div>
                <div className="flex flex-wrap gap-4 text-muted-foreground">
                  <span>
                    Python 3：
                    <strong className="ml-1 text-foreground">
                      {installModal.runtimes.python.available
                        ? installModal.runtimes.python.version ?? '已就绪'
                        : '未检出'}
                    </strong>
                  </span>
                  <span>
                    Rscript：
                    <strong className="ml-1 text-foreground">
                      {installModal.runtimes.rscript.available
                        ? installModal.runtimes.rscript.version ?? '已就绪'
                        : '未安装（将自动采用纯 Python 引擎）'}
                    </strong>
                  </span>
                </div>
              </div>

              {installModal.preview.agents.length > 0 ? (
                <div className="space-y-1.5">
                  <div className="font-semibold text-foreground">
                    将注册的多层级智能体成员（{installModal.preview.agents.length} 名，`.werden/` 写权限全部强制 deny）
                  </div>
                  <div className="divide-y divide-border rounded-xl border border-border">
                    {installModal.preview.agents.map(ag => (
                      <div key={ag.id} className="flex items-center justify-between gap-2 px-3 py-2">
                        <div>
                          <span className="mr-1.5 rounded bg-muted px-1.5 py-0.5 font-mono text-[11px]">
                            {ag.depthHint}
                          </span>
                          <span className="font-medium text-foreground">{ag.name}</span>
                          <span className="ml-2 text-muted-foreground">({ag.id})</span>
                        </div>
                        <span className="rounded-md border border-border px-2 py-0.5 font-mono text-[11px]">
                          {ag.readOnlyAuditor
                            ? 'restrict (硬锁只读审计)'
                            : `default: ${ag.effectiveDefaultPermission}`}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              ) : null}

              {installModal.preview.skills.length > 0 ? (
                <div>
                  <span className="font-semibold text-foreground">将热加载的技能：</span>
                  <span className="ml-1 text-muted-foreground">
                    {installModal.preview.skills.map(s => s.id).join('、')}
                  </span>
                </div>
              ) : null}

              {installModal.preview.datasets.length > 0 ? (
                <div>
                  <span className="font-semibold text-foreground">将下载至能力库的数据库项目：</span>
                  <span className="ml-1 text-muted-foreground">
                    {installModal.preview.datasets.map(d => d.name).join('、')}
                  </span>
                </div>
              ) : null}
            </div>

            <div className="flex items-center justify-end gap-2 border-t border-border pt-3">
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={actionBusy}
                onClick={() => setInstallModal(null)}
              >
                取消
              </Button>
              <Button
                type="button"
                size="sm"
                data-slot="market-confirm-install-btn"
                disabled={actionBusy}
                onClick={() => void handleConfirmInstall()}
              >
                确认权限并立即热装载
              </Button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  )
}
