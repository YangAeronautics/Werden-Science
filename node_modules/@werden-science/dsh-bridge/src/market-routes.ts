import { execFile } from 'node:child_process'
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, extname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import type { Context } from '@deepseek-ai/cordis'
import {
  attachLibraryDatasetToTopic,
  buildSanitizedPackZip,
  extractPackZipToDir,
  installValidatedPack,
  listWorkshopPacks,
  previewPackInstall,
  validateWorkshopPack,
  type Orchestrator,
  type PackInstallPreview,
  type ValidatedWorkshopPack,
} from '@werden-science/dsh-agents'
import type { WerdenWorkspaceService } from '@werden-science/dsh-workspace'
import { ResourceError } from './resources.ts'

const execFileAsync = promisify(execFile)

export const DEFAULT_MARKET_REPO = 'YangAeronautics/werden-science-agents'
const REPO_SLUG_RE = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/
const SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/

export interface MarketCatalogPackEntry {
  readonly packId: string
  readonly name: string
  readonly version: string
  readonly author: string
  readonly license: string
  readonly category: string
  readonly summary: string
  readonly tags: readonly string[]
  readonly manifestSha256: string
  readonly zipRelPath?: string
  readonly datasets: readonly {
    readonly id: string
    readonly name: string
    readonly category: string
    readonly sizeLabel: string
    readonly license: string
    readonly containsHumanOrPrivateData: boolean
    readonly summary: string
    readonly fileCount: number
    readonly cliCount: number
  }[]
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

export interface MarketCatalogDocument {
  readonly schemaVersion: 1
  readonly repo: string
  readonly generatedAt: string
  readonly packs: readonly MarketCatalogPackEntry[]
}

export interface RuntimeProbeSummary {
  readonly python: { readonly available: boolean; readonly version: string | null }
  readonly rscript: { readonly available: boolean; readonly version: string | null }
}

function assertSlug(raw: unknown, field: string): string {
  if (typeof raw !== 'string' || !SLUG_RE.test(raw.trim()) || raw.trim().length > 64) {
    throw new ResourceError(400, 'INVALID_ARGS', `参数无效：${field} 须为小写连字符标识`)
  }
  return raw.trim()
}

function resolveRepoSlug(raw: unknown): string {
  if (raw === undefined || raw === null || raw === '') return DEFAULT_MARKET_REPO
  if (typeof raw !== 'string' || !REPO_SLUG_RE.test(raw.trim()) || raw.trim().length > 140) {
    throw new ResourceError(400, 'INVALID_ARGS', 'repo 格式须为 owner/name')
  }
  return raw.trim()
}

function resolveBuiltinMarketMirrorDir(): string | null {
  const envDir = process.env.WERDEN_MARKET_LOCAL_DIR?.trim()
  if (envDir && existsSync(envDir)) return resolve(envDir)
  const here = dirname(fileURLToPath(import.meta.url))
  const candidates = [
    resolve(here, '../../../../scripts/market-template'),
    resolve(here, '../../../../../scripts/market-template'),
    resolve(process.cwd(), 'scripts/market-template'),
  ]
  for (const dir of candidates) {
    if (existsSync(join(dir, 'catalog.json')) || existsSync(join(dir, 'packs'))) return dir
  }
  return null
}

function buildEntryFromValidated(validated: ValidatedWorkshopPack, zipRelPath?: string): MarketCatalogPackEntry {
  const preview = previewPackInstall(validated, true)
  return {
    packId: validated.meta.id,
    name: validated.meta.name,
    version: validated.meta.version,
    author: validated.meta.author,
    license: validated.meta.license,
    category: validated.meta.category,
    summary: validated.meta.summary,
    tags: validated.meta.tags,
    manifestSha256: validated.manifestSha256,
    ...(zipRelPath ? { zipRelPath } : {}),
    datasets: validated.datasets.map(ds => ({
      id: ds.id,
      name: ds.name,
      category: ds.category,
      sizeLabel: ds.sizeLabel,
      license: ds.license,
      containsHumanOrPrivateData: ds.containsHumanOrPrivateData,
      summary: ds.summary,
      fileCount: ds.files.length,
      cliCount: ds.cliFiles.length,
    })),
    agents: preview.agents.map(a => ({
      id: a.id,
      name: a.name,
      role: a.role,
      depthHint: a.depthHint,
      readOnlyAuditor: a.readOnlyAuditor,
    })),
    skills: preview.skills.map(s => ({
      id: s.id,
      name: s.name,
      description: s.description,
    })),
  }
}

function loadLocalMirrorCatalog(repo: string): { packs: MarketCatalogPackEntry[]; warnings: string[] } {
  const mirrorDir = resolveBuiltinMarketMirrorDir()
  if (!mirrorDir) return { packs: [], warnings: [] }
  const byId = new Map<string, MarketCatalogPackEntry>()
  const warnings: string[] = []
  const catPath = join(mirrorDir, 'catalog.json')
  if (existsSync(catPath)) {
    try {
      const parsed = JSON.parse(readFileSync(catPath, 'utf8')) as Partial<MarketCatalogDocument>
      if (Array.isArray(parsed.packs)) {
        for (const p of parsed.packs) {
          if (p && typeof p.packId === 'string') byId.set(p.packId, p)
        }
      }
    } catch (err) {
      warnings.push(`本地 catalog.json 解析失败：${err instanceof Error ? err.message : String(err)}`)
    }
  }
  const packsDir = join(mirrorDir, 'packs')
  if (existsSync(packsDir)) {
    for (const entry of readdirSync(packsDir, { withFileTypes: true })) {
      if (!entry.isDirectory() || entry.name.startsWith('.')) continue
      const dir = join(packsDir, entry.name)
      if (!existsSync(join(dir, 'pack.json'))) continue
      try {
        const validated = validateWorkshopPack(dir, { checkPersonalPaths: true })
        byId.set(validated.meta.id, buildEntryFromValidated(validated))
      } catch (err) {
        warnings.push(`跳过未通过校验的本地镜像包 ${entry.name}：${err instanceof Error ? err.message : String(err)}`)
      }
    }
  }
  void repo
  return { packs: [...byId.values()], warnings }
}

function listInstalledDatasets(ws: WerdenWorkspaceService) {
  const dir = ws.pathFor('libraryDatasets')
  if (!existsSync(dir)) return []
  const out: Array<{
    id: string
    name: string
    category: string
    sizeLabel: string
    license: string
    containsHumanOrPrivateData: boolean
    summary: string
    fileCount: number
  }> = []
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (!entry.isDirectory() || entry.name.startsWith('.')) continue
    const dsDir = join(dir, entry.name)
    const st = lstatSync(dsDir, { throwIfNoEntry: false })
    if (!st?.isDirectory() || st.isSymbolicLink()) continue
    const metaPath = join(dsDir, 'dataset.json')
    let meta: Record<string, unknown> = {}
    if (existsSync(metaPath)) {
      try {
        meta = JSON.parse(readFileSync(metaPath, 'utf8')) as Record<string, unknown>
      } catch (err) {
        meta = { summary: `dataset.json 解析降级：${err instanceof Error ? err.message : '格式错误'}` }
      }
    }
    const walkCount = countRegularFiles(dsDir)
    out.push({
      id: entry.name,
      name: typeof meta.name === 'string' && meta.name.trim() ? meta.name.trim() : entry.name,
      category: typeof meta.category === 'string' && meta.category.trim() ? meta.category.trim() : '科研数据集',
      sizeLabel: typeof meta.sizeLabel === 'string' && meta.sizeLabel.trim() ? meta.sizeLabel.trim() : '本地目录',
      license: typeof meta.license === 'string' && meta.license.trim() ? meta.license.trim() : 'See README.md',
      containsHumanOrPrivateData: Boolean(meta.containsHumanOrPrivateData),
      summary: typeof meta.summary === 'string' && meta.summary.trim() ? meta.summary.trim() : '已下载至本地科研能力库',
      fileCount: walkCount,
    })
  }
  return out
}

function countRegularFiles(dir: string): number {
  let total = 0
  const visit = (cur: string) => {
    for (const entry of readdirSync(cur, { withFileTypes: true })) {
      if (entry.name.startsWith('.')) continue
      const full = join(cur, entry.name)
      const st = lstatSync(full, { throwIfNoEntry: false })
      if (!st || st.isSymbolicLink()) continue
      if (st.isDirectory()) visit(full)
      else if (st.isFile()) total += 1
    }
  }
  visit(dir)
  return total
}

function listDirectoryFiles(dir: string): Array<{ path: string; sizeBytes: number; role: 'doc' | 'cli' | 'data' | 'agent' | 'skill' }> {
  const out: Array<{ path: string; sizeBytes: number; role: 'doc' | 'cli' | 'data' | 'agent' | 'skill' }> = []
  const visit = (cur: string, relPrefix: string) => {
    for (const entry of readdirSync(cur, { withFileTypes: true })) {
      if (entry.name.startsWith('.')) continue
      const full = join(cur, entry.name)
      const rel = relPrefix ? `${relPrefix}/${entry.name}` : entry.name
      const st = lstatSync(full, { throwIfNoEntry: false })
      if (!st || st.isSymbolicLink()) continue
      if (st.isDirectory()) visit(full, rel)
      else if (st.isFile()) {
        const ext = extname(rel).toLowerCase()
        const role: 'doc' | 'cli' | 'data' | 'agent' | 'skill' =
          rel.startsWith('cli/') || rel.includes('/cli/') || ['.py', '.r', '.sh'].includes(ext)
            ? 'cli'
            : rel.startsWith('agents/')
              ? 'agent'
              : rel.startsWith('skills/')
                ? 'skill'
                : ext === '.md'
                  ? 'doc'
                  : 'data'
        out.push({ path: rel, sizeBytes: st.size, role })
      }
    }
  }
  visit(dir, '')
  return out.sort((a, b) => a.path.localeCompare(b.path))
}

function extractCliUsageSection(readme: string, cliFiles: readonly string[]): string {
  const lines = readme.split(/\r?\n/)
  const startIdx = lines.findIndex(line => /^#{1,3}\s+.*(?:CLI|命令|安装|Usage|Quick\s*Start)/i.test(line))
  if (startIdx >= 0) {
    const body: string[] = [lines[startIdx]!]
    const level = /^#+/.exec(lines[startIdx]!)?.[0].length ?? 2
    let inFence = false
    for (let i = startIdx + 1; i < lines.length; i++) {
      const line = lines[i]!
      if (/^\s*(?:```|~~~)/.test(line)) {
        inFence = !inFence
        body.push(line)
        continue
      }
      if (!inFence) {
        const m = /^(#{1,3})\s+/.exec(line)
        if (m && m[1]!.length <= level && !/(?:CLI|命令|示例|Usage)/i.test(line)) break
      }
      body.push(line)
    }
    const joined = body.join('\n').trim()
    if (joined.length > 24) return joined
  }
  if (cliFiles.length > 0) {
    return [
      '## 控制 CLI 命令清单',
      '',
      ...cliFiles.map(f => `- \`python ${f} --help\``),
    ].join('\n')
  }
  return '本条目为纯文档/字典型资产包，无需额外安装 CLI 命令，直接导入课题即可使用。'
}

export async function probeLocalRuntimes(signal: AbortSignal): Promise<RuntimeProbeSummary> {
  const runVersion = async (cmd: string, args: string[]): Promise<{ available: boolean; version: string | null }> => {
    try {
      const { stdout, stderr } = await execFileAsync(cmd, args, { timeout: 3500, signal, windowsHide: true })
      const line = `${stdout}\n${stderr}`.split(/\r?\n/).map(s => s.trim()).find(Boolean) ?? null
      return { available: true, version: line }
    } catch (error) {
      if (signal.aborted) throw signal.reason ?? error
      return { available: false, version: null }
    }
  }
  const [python, rscript] = await Promise.all([
    runVersion('python', ['--version']),
    runVersion('Rscript', ['--version']),
  ])
  return { python, rscript }
}

async function fetchRemoteCatalog(
  repo: string,
  signal: AbortSignal,
  fetchImpl: typeof fetch,
): Promise<{ packs: readonly MarketCatalogPackEntry[]; degraded: boolean; reason: string | null }> {
  const timeout = AbortSignal.timeout(4000)
  const combined = AbortSignal.any([signal, timeout])
  try {
    const url = `https://raw.githubusercontent.com/${repo}/main/catalog.json`
    const res = await fetchImpl(url, {
      signal: combined,
      headers: { Accept: 'application/json', 'User-Agent': 'WerdenScience-Market/0.1' },
    })
    if (!res.ok) {
      return {
        packs: [],
        degraded: true,
        reason: `GitHub 市场仓 (${repo}) 返回 HTTP ${res.status}，已回退本地科研能力镜像`,
      }
    }
    const doc = (await res.json()) as Partial<MarketCatalogDocument>
    const packs = Array.isArray(doc.packs) ? doc.packs : []
    return { packs, degraded: false, reason: null }
  } catch (error) {
    if (signal.aborted) throw signal.reason ?? error
    const msg = timeout.aborted ? '连接超时' : error instanceof Error ? error.message : '网络不可用'
    return {
      packs: [],
      degraded: true,
      reason: `远端 GitHub 市场 (${repo}) 暂不可达（${msg}），已回退本地科研能力镜像`,
    }
  }
}

async function resolvePackValidated(
  ws: WerdenWorkspaceService,
  source: 'market' | 'workshop',
  packId: string,
  repo: string,
  signal: AbortSignal,
  fetchImpl: typeof fetch,
): Promise<{ validated: ValidatedWorkshopPack; cleanup?: () => void }> {
  if (source === 'workshop') {
    const dir = join(ws.pathFor('workshopRoot'), packId)
    if (!existsSync(dir)) throw new ResourceError(404, 'PACK_NOT_FOUND', `本地创造工坊未找到资产包：${packId}`)
    return { validated: validateWorkshopPack(dir, { checkPersonalPaths: true }) }
  }

  // 1. Check local market mirror (`scripts/market-template/packs/<packId>`) first if present
  const mirrorDir = resolveBuiltinMarketMirrorDir()
  if (mirrorDir) {
    const localPackDir = join(mirrorDir, 'packs', packId)
    if (existsSync(join(localPackDir, 'pack.json'))) {
      return { validated: validateWorkshopPack(localPackDir, { checkPersonalPaths: true }) }
    }
    const localZip = join(mirrorDir, 'dist', `${packId}.zip`)
    if (existsSync(localZip)) {
      const stageDir = join(tmpdir(), `werden-market-stage-${packId}-${Date.now()}`)
      const validated = extractPackZipToDir(readFileSync(localZip), stageDir)
      return { validated, cleanup: () => rmSync(stageDir, { recursive: true, force: true }) }
    }
  }

  // 2. Otherwise download `<packId>.zip` from GitHub market repo `dist/<packId>.zip`
  const timeout = AbortSignal.timeout(12000)
  const combined = AbortSignal.any([signal, timeout])
  const zipUrl = `https://raw.githubusercontent.com/${repo}/main/dist/${encodeURIComponent(packId)}.zip`
  const res = await fetchImpl(zipUrl, {
    signal: combined,
    headers: { 'User-Agent': 'WerdenScience-Market/0.1' },
  })
  if (!res.ok) {
    throw new ResourceError(404, 'MARKET_PACK_UNAVAILABLE', `无法从市场仓库 ${repo} 下载资产包 ${packId}（HTTP ${res.status}）`)
  }
  const bytes = Buffer.from(await res.arrayBuffer())
  signal.throwIfAborted()
  const stageDir = join(tmpdir(), `werden-market-dl-${packId}-${Date.now()}`)
  const validated = extractPackZipToDir(bytes, stageDir)
  return { validated, cleanup: () => rmSync(stageDir, { recursive: true, force: true }) }
}

export interface MarketOperationDeps {
  readonly fetchImpl?: typeof fetch
}

export async function marketOperation(
  ctx: Context,
  ws: WerdenWorkspaceService,
  engine: Orchestrator,
  action: string,
  data: Record<string, unknown>,
  signal: AbortSignal,
  deps: MarketOperationDeps = {},
): Promise<unknown> {
  const fetchImpl = deps.fetchImpl ?? globalThis.fetch

  switch (action) {
    case 'catalog': {
      const repo = resolveRepoSlug(data.repo)
      const preferOffline = data.offlineOnly === true
      const localMirror = loadLocalMirrorCatalog(repo)
      const localPacks = localMirror.packs
      let packs: MarketCatalogPackEntry[] = [...localPacks]
      let degraded = localMirror.warnings.length > 0
      let reason: string | null = localMirror.warnings.length > 0 ? localMirror.warnings.join('；') : null

      if (!preferOffline) {
        const remote = await fetchRemoteCatalog(repo, signal, fetchImpl)
        degraded = degraded || remote.degraded
        reason = [remote.reason, reason].filter(Boolean).join('；') || null
        if (remote.packs.length > 0) {
          const merged = new Map<string, MarketCatalogPackEntry>(localPacks.map(p => [p.packId, p]))
          for (const p of remote.packs) merged.set(p.packId, p)
          packs = [...merged.values()]
        }
      }

      const installedDatasets = listInstalledDatasets(ws)
      const installedDatasetIds = new Set(installedDatasets.map(d => d.id))
      const installedAgentIds = new Set(ws.agents.list(false).map(a => a.id))
      const skillsRoot = ws.pathFor('skillsRoot')
      const installedSkillIds = new Set<string>(
        existsSync(skillsRoot)
          ? readdirSync(skillsRoot, { withFileTypes: true })
              .filter(e => e.isDirectory() && existsSync(join(skillsRoot, e.name, 'SKILL.md')))
              .map(e => e.name)
          : [],
      )
      const workshopPacks = listWorkshopPacks(ws)

      return {
        repo,
        packs,
        installedDatasets,
        installedState: {
          datasets: [...installedDatasetIds],
          agents: [...installedAgentIds],
          skills: [...installedSkillIds],
        },
        workshopPacks,
        degraded,
        reason,
      }
    }

    case 'item-detail': {
      const source = data.source === 'workshop' || data.source === 'installed-dataset' ? data.source : 'market'
      const id = assertSlug(data.id, 'id')
      const datasetId = data.datasetId !== undefined ? assertSlug(data.datasetId, 'datasetId') : undefined
      const repo = resolveRepoSlug(data.repo)

      if (source === 'installed-dataset') {
        const dsDir = join(ws.pathFor('libraryDatasets'), id)
        if (!existsSync(dsDir)) throw new ResourceError(404, 'DATASET_NOT_FOUND', `本地未安装数据集：${id}`)
        const readme = existsSync(join(dsDir, 'README.md')) ? readFileSync(join(dsDir, 'README.md'), 'utf8') : `# ${id}\n`
        const files = listDirectoryFiles(dsDir)
        const cliFiles = files.filter(f => f.role === 'cli').map(f => f.path)
        return {
          id,
          source,
          readme,
          cliUsage: extractCliUsageSection(readme, cliFiles),
          files,
        }
      }

      const resolved = await resolvePackValidated(ws, source, id, repo, signal, fetchImpl)
      try {
        const { validated } = resolved
        const targetDs = datasetId
          ? validated.datasets.find(d => d.id === datasetId)
          : validated.datasets[0]
        if (targetDs && (datasetId || (validated.agents.length === 0 && validated.skills.length === 0))) {
          const dsDir = join(validated.packDir, 'datasets', targetDs.id)
          const files = listDirectoryFiles(dsDir)
          return {
            id: targetDs.id,
            packId: validated.meta.id,
            source,
            title: targetDs.name,
            summary: targetDs.summary,
            category: targetDs.category,
            license: targetDs.license,
            sizeLabel: targetDs.sizeLabel,
            containsHumanOrPrivateData: targetDs.containsHumanOrPrivateData,
            readme: targetDs.readme,
            cliUsage: extractCliUsageSection(targetDs.readme, targetDs.cliFiles),
            files,
            preview: previewPackInstall(validated, source === 'market'),
          }
        }
        const packReadmePath = join(validated.packDir, 'README.md')
        const readme = existsSync(packReadmePath)
          ? readFileSync(packReadmePath, 'utf8')
          : targetDs?.readme ?? `# ${validated.meta.name}\n\n${validated.meta.summary}\n`
        const files = listDirectoryFiles(validated.packDir)
        const cliFiles = files.filter(f => f.role === 'cli').map(f => f.path)
        return {
          id: validated.meta.id,
          packId: validated.meta.id,
          source,
          title: validated.meta.name,
          summary: validated.meta.summary,
          category: validated.meta.category,
          license: validated.meta.license,
          readme,
          cliUsage: extractCliUsageSection(readme, cliFiles),
          files,
          preview: previewPackInstall(validated, source === 'market'),
        }
      } finally {
        resolved.cleanup?.()
      }
    }

    case 'preview-install': {
      const source = data.source === 'workshop' ? 'workshop' : 'market'
      const packId = assertSlug(data.packId, 'packId')
      const repo = resolveRepoSlug(data.repo)
      const [resolved, runtimes] = await Promise.all([
        resolvePackValidated(ws, source, packId, repo, signal, fetchImpl),
        probeLocalRuntimes(signal),
      ])
      try {
        const preview: PackInstallPreview = previewPackInstall(resolved.validated, source === 'market')
        return { source, packId, repo, preview, runtimes }
      } finally {
        resolved.cleanup?.()
      }
    }

    case 'confirm-install': {
      if (data.reviewedPermissions !== true) {
        throw new ResourceError(400, 'REVIEW_REQUIRED', '安装前必须先确认资产包工具权限与来源声明')
      }
      const source = data.source === 'workshop' ? 'workshop' : 'market'
      const packId = assertSlug(data.packId, 'packId')
      const repo = resolveRepoSlug(data.repo)
      const resolved = await resolvePackValidated(ws, source, packId, repo, signal, fetchImpl)
      try {
        const result = await installValidatedPack(ws, engine, resolved.validated, {
          reviewedPermissions: true,
          externalSource: source === 'market',
          ...(source === 'market' ? { sourceRepo: repo } : {}),
        })
        return result
      } finally {
        resolved.cleanup?.()
      }
    }

    case 'attach-dataset': {
      const datasetId = assertSlug(data.datasetId, 'datasetId')
      if (typeof data.topicId !== 'string' || !data.topicId.trim()) {
        throw new ResourceError(400, 'INVALID_ARGS', '需要选择要导入的目标课题 topicId')
      }
      const topicId = data.topicId.trim()
      const targetLibraryDir = join(ws.pathFor('libraryDatasets'), datasetId)
      if (!existsSync(targetLibraryDir)) {
        // Check if a packId was supplied or if local workshop / market mirror has this dataset
        const packId = data.packId !== undefined ? assertSlug(data.packId, 'packId') : undefined
        const source = data.source === 'workshop' ? 'workshop' : 'market'
        const repo = resolveRepoSlug(data.repo)
        if (packId) {
          const resolved = await resolvePackValidated(ws, source, packId, repo, signal, fetchImpl)
          try {
            const found = resolved.validated.datasets.find(d => d.id === datasetId)
            if (!found) throw new ResourceError(404, 'DATASET_NOT_FOUND', `资产包 ${packId} 中未包含数据库 ${datasetId}`)
            const srcDsDir = join(resolved.validated.packDir, 'datasets', datasetId)
            for (const f of listDirectoryFiles(srcDsDir)) {
              const dest = join(targetLibraryDir, f.path)
              mkdirSync(dirname(dest), { recursive: true })
              writeFileSync(dest, readFileSync(join(srcDsDir, f.path)))
            }
          } finally {
            resolved.cleanup?.()
          }
        } else {
          throw new ResourceError(404, 'DATASET_NOT_INSTALLED', `请先将数据库 ${datasetId} 下载至本地能力库后再导入课题`)
        }
      }
      return attachLibraryDatasetToTopic(ws, datasetId, topicId)
    }

    case 'export-pack': {
      const packId = assertSlug(data.packId, 'packId')
      const repo = resolveRepoSlug(data.repo)
      const packDir = join(ws.pathFor('workshopRoot'), packId)
      if (!existsSync(packDir)) {
        throw new ResourceError(404, 'PACK_NOT_FOUND', `本地创造工坊未找到草稿包：${packId}`)
      }
      const { validated, zipBytes, sha256 } = buildSanitizedPackZip(packDir)
      const exportsDir = join(ws.pathFor('workshopRoot'), '_exports')
      mkdirSync(exportsDir, { recursive: true })
      const zipPath = join(exportsDir, `${packId}.zip`)
      const entryPath = join(exportsDir, `${packId}.catalog-entry.json`)
      const catalogEntry = buildEntryFromValidated(validated, `dist/${packId}.zip`)
      writeFileSync(zipPath, zipBytes)
      writeFileSync(entryPath, JSON.stringify(catalogEntry, null, 2) + '\n', 'utf8')

      let prResult: { status: 'not_requested' | 'credentials_missing' | 'created' | 'failed'; url?: string; degraded: boolean; reason: string | null } = {
        status: 'not_requested',
        degraded: false,
        reason: null,
      }

      if (data.createGithubPr === true) {
        const credentials = ctx.get('credentials' as never) as { resolve?(key: string): Promise<{ value?: string } | undefined> } | undefined
        const resolvedToken = (await credentials?.resolve?.('GITHUB_TOKEN'))?.value?.trim() || process.env.WERDEN_MARKET_GITHUB_TOKEN?.trim()
        if (!resolvedToken) {
          prResult = {
            status: 'credentials_missing',
            degraded: true,
            reason: `未配置 GITHUB_TOKEN 凭据，已为您生成脱敏离线包（${packId}.zip）与市场目录清单，可手动上传至 ${repo} 或配置凭据后一键提 PR`,
          }
        } else {
          prResult = await submitMarketGithubPr(repo, resolvedToken, packId, zipBytes, catalogEntry, signal, fetchImpl)
        }
      }

      return {
        packId,
        sha256,
        byteLength: zipBytes.byteLength,
        zipPath,
        catalogEntryPath: entryPath,
        catalogEntry,
        pr: prResult,
      }
    }

    default:
      throw new ResourceError(404, 'UNKNOWN_MARKET_ACTION', `未知的科研市场操作：${action}`)
  }
}

async function submitMarketGithubPr(
  repo: string,
  token: string,
  packId: string,
  zipBytes: Buffer,
  entry: MarketCatalogPackEntry,
  signal: AbortSignal,
  fetchImpl: typeof fetch,
): Promise<{ status: 'created' | 'failed'; url?: string; degraded: boolean; reason: string | null }> {
  const headers = {
    Accept: 'application/vnd.github+json',
    Authorization: `Bearer ${token}`,
    'Content-Type': 'application/json',
    'User-Agent': 'WerdenScience-Market/0.1',
  }
  try {
    const repoRes = await fetchImpl(`https://api.github.com/repos/${repo}`, { signal, headers })
    if (!repoRes.ok) {
      return { status: 'failed', degraded: true, reason: `读取目标市场仓库 ${repo} 失败（HTTP ${repoRes.status}）` }
    }
    const repoJson = (await repoRes.json()) as { default_branch?: string }
    const baseBranch = repoJson.default_branch || 'main'
    const refRes = await fetchImpl(`https://api.github.com/repos/${repo}/git/ref/heads/${encodeURIComponent(baseBranch)}`, { signal, headers })
    if (!refRes.ok) {
      return { status: 'failed', degraded: true, reason: `获取基准分支 ${baseBranch} 失败（HTTP ${refRes.status}）` }
    }
    const refJson = (await refRes.json()) as { object?: { sha?: string } }
    const baseSha = refJson.object?.sha
    if (!baseSha) return { status: 'failed', degraded: true, reason: '未读取到基准分支提交哈希' }

    const branchName = `market/${packId}-${Date.now().toString(36)}`
    const createRef = await fetchImpl(`https://api.github.com/repos/${repo}/git/refs`, {
      method: 'POST',
      signal,
      headers,
      body: JSON.stringify({ ref: `refs/heads/${branchName}`, sha: baseSha }),
    })
    if (!createRef.ok) {
      return { status: 'failed', degraded: true, reason: `创建市场推送分支失败（HTTP ${createRef.status}）` }
    }

    const putFile = async (path: string, contentBase64: string, message: string) => {
      const r = await fetchImpl(`https://api.github.com/repos/${repo}/contents/${path}`, {
        method: 'PUT',
        signal,
        headers,
        body: JSON.stringify({ message, content: contentBase64, branch: branchName }),
      })
      if (!r.ok) throw new Error(`上传 ${path} 失败（HTTP ${r.status}）`)
    }

    await putFile(`dist/${packId}.zip`, zipBytes.toString('base64'), `feat(market): publish sanitized pack ${packId}`)
    await putFile(
      `entries/${packId}.json`,
      Buffer.from(JSON.stringify(entry, null, 2) + '\n', 'utf8').toString('base64'),
      `feat(market): register catalog entry for ${packId}`,
    )

    const prRes = await fetchImpl(`https://api.github.com/repos/${repo}/pulls`, {
      method: 'POST',
      signal,
      headers,
      body: JSON.stringify({
        title: `feat(market): publish ${entry.name} (${packId} v${entry.version})`,
        head: branchName,
        base: baseBranch,
        body: `由 Werden-Science 科研能力库经确定性脱敏安检后提交。\n\n- Pack ID: \`${packId}\`\n- Manifest SHA-256: \`${entry.manifestSha256}\`\n- License: \`${entry.license}\``,
      }),
    })
    if (!prRes.ok) {
      return { status: 'failed', degraded: true, reason: `创建 Pull Request 失败（HTTP ${prRes.status}）` }
    }
    const prJson = (await prRes.json()) as { html_url?: string }
    return {
      status: 'created',
      ...(prJson.html_url ? { url: prJson.html_url } : {}),
      degraded: false,
      reason: null,
    }
  } catch (error) {
    if (signal.aborted) throw signal.reason ?? error
    return {
      status: 'failed',
      degraded: true,
      reason: error instanceof Error ? error.message : 'GitHub PR 提交失败',
    }
  }
}
