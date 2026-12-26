import { randomUUID } from 'node:crypto'
import { lstatSync } from 'node:fs'
import { join } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import { isPortableSkill, parseAgentModelSpec, readPortableSkill, type Orchestrator, type WerdenCatalog } from '@werden-science/dsh-agents'
import type { AgentPackagePreview } from '@werden-science/dsh-contracts'
import {
  archiveForPreview, exportAgentPackage, inspectAgentArchive, inspectSkillArchive, planPackageInstall,
  listInstalledSkills, previewAgentPackage, previewPluginManifest, previewSkillPackage, previewSkillUpload, skillPackageForDownload, WorkspaceError,
  writeReviewedSkill, type SkillPackagePreview, type WerdenWorkspaceService,
} from '@werden-science/dsh-workspace'
import { PluginMarketError, type PluginInstallTicket, type PluginMarketService } from '@werden-science/dsh-plugin-market'
import { CommunityPluginPreviewStore, fetchCommunityPackage, searchCommunity, type CommunityItem, type CommunityKind } from './community.ts'
import { catalogSelection, type ModelHost } from './models.ts'
import { ResourceError } from './resources.ts'

export const packageRoutes = {
  'agents/export-bundle': ['ids', 'publisherId', 'publisherName', 'license', 'version'],
  'agents/import-preview': ['manifest', 'agents', 'skills', 'archiveBase64'],
  'agents/import-confirm': ['previewToken', 'reviewed', 'conflict'],
  'agents/community-search': ['query'], 'agents/community-preview': ['id','version','sha256'], 'agents/community-download': ['id','version','sha256'],
  'community/market-search': ['query', 'kind'],
  'community/market-download': ['id','version','sha256'],
  'skills/import-preview': ['archiveBase64'], 'skills/export-bundle': ['manifest','content'],
  'skills/upload-preview': ['content','publisherId','publisherName','version','license'],
  'skills/community-preview': ['id','version','sha256'],
  'skills/import-confirm': ['previewToken','reviewed'],
  'skills/local-list': [],
  'plugins/upload-preview': ['content'],
  'plugins/preview': ['id', 'version', 'sha256'],
  'plugins/confirm-install': ['previewToken', 'reviewed'],
  'plugins/status': ['id'],
  'plugins/settings': ['id'],
  'agents/revisions': ['id'], 'agents/rollback': ['id','expectedRevision','revision'], 'agents/restore': ['id','expectedRevision'],
}

type Pending = { root: string; archive: string; expires: number; conflicts: string[]; community?: CommunityItem }
type SkillPending = { root: string; archive: string; expires: number; conflicts: string[]; source: 'local' | 'community'; sha256: string }
const pending = new WeakMap<Context,Map<string,Pending>>()
const skillPending = new WeakMap<Context,Map<string,SkillPending>>()
const pluginPreviews = new WeakMap<Context, CommunityPluginPreviewStore>()
function pluginPreviewStore(ctx: Context) {
  const existing = pluginPreviews.get(ctx)
  if (existing) return existing
  const store = new CommunityPluginPreviewStore()
  pluginPreviews.set(ctx, store)
  return store
}
export function clearPackagePreviews(ctx: Context) {
  pending.delete(ctx)
  skillPending.delete(ctx)
  pluginPreviews.get(ctx)?.clear()
  pluginPreviews.delete(ctx)
}
function pluginMarket(ctx: Context): PluginMarketService | undefined {
  return ctx.get('werdenPluginMarket') as PluginMarketService | undefined
}
function missingMarket() {
  return { items: [], degraded: true, reason: '插件市场编排器不可用' }
}
function invalid(): never { throw new ResourceError(400,'INVALID_ARGS','请检查包参数、版本与确认选项') }
function text(value: unknown, max = 128) {
  if (typeof value !== 'string' || !value.trim() || value.length > max) invalid()
  return value.trim()
}
function revision(value: unknown) {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 1) invalid()
  return value
}
function builtin(ctx: Context,id: string) {
  const catalog = ctx.get('werdenCatalog') as WerdenCatalog | undefined
  if (!catalog) throw new ResourceError(503,'CATALOG_UNAVAILABLE','技能目录不可用')
  return !!catalog.get(id)
}
async function checkDependencies(ctx: Context, p: AgentPackagePreview, signal: AbortSignal) {
  if (!p.canConfirm) return
  const reject = (code:string,message:string) => {
    p.findings.push({code,message,severity:'error'})
    p.canConfirm = false
  }
  const engine = ctx.get('werdenAgents') as Orchestrator | undefined
  const domains = new Set(engine?.listDomains().map(d => d.presetId) ?? [])
  for (const id of p.manifest.dependencies.plugins) {
    if (!domains.has(id)) reject('PLUGIN_UNAVAILABLE',`请先启用插件：${id}`)
  }
  for (const id of p.manifest.dependencies.skills) {
    const embedded = p.skills.find(s => s.id === id)
    if (id === 'project-manager' || (embedded ? builtin(ctx,id) || !isPortableSkill(id,embedded.content) : !builtin(ctx,id))) {
      reject('SKILL_UNAVAILABLE',`技能缺失、重名或格式不受支持：${id}`)
    }
  }
  for (const model of new Set(p.agents.map(a => a.model))) {
    signal.throwIfAborted()
    const parsed = parseAgentModelSpec(model)
    if (parsed.kind === 'invalid') reject('MODEL_RESELECT_REQUIRED','模型标识无效')
    if (parsed.kind === 'explicit') {
      try { await catalogSelection(ctx.get('sessionController') as unknown as ModelHost, {...parsed.selection}, ctx) }
      catch (cause) {
        if (cause instanceof Error && cause.name === 'AbortError') throw cause
        reject('MODEL_RESELECT_REQUIRED','模型或推理档位不可用，请改用跟随宿主默认的包')
      }
    }
  }
  signal.throwIfAborted()
}

async function inspect(ctx: Context, ws: WerdenWorkspaceService, archive: string, signal: AbortSignal, community?: CommunityItem) {
  const p = inspectAgentArchive(archive)
  const m = p.manifest
  if (community && (community.kind !== 'agent' || community.sha256 !== p.sha256 || m.id !== community.id || m.version !== community.version ||
      m.name !== community.name || m.description !== community.description || m.publisher.displayName !== community.publisher || m.license !== community.license)) {
    throw new ResourceError(422,'COMMUNITY_INTEGRITY','索引与分享包清单不一致')
  }
  if (community) m.provenance = {source:'community',repository:'YangAeronautics/werden-science-community'}
  await checkDependencies(ctx,p,signal)
  return { ...p, conflicts: p.agents.filter(a => ws.agents.get(a.id)).map(a => a.id) }
}

function skillConflicts(ws: WerdenWorkspaceService, id: string) {
  try {
    if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(id)) return [id]
    return lstatSync(join(ws.dataRoot, 'skills', id), { throwIfNoEntry: false }) ? [id] : []
  } catch { return [id] }
}
function issueSkillToken(ctx: Context, ws: WerdenWorkspaceService, preview: SkillPackagePreview, source: 'local' | 'community', archive: string) {
  if (!preview.canConfirm || !archive) return preview
  const previews = skillPending.get(ctx) ?? new Map<string,SkillPending>()
  skillPending.set(ctx, previews)
  const now = Date.now()
  for (const [key,row] of previews) if (row.expires <= now) previews.delete(key)
  if (previews.size >= 16) previews.delete(previews.keys().next().value!)
  const previewToken = randomUUID()
  previews.set(previewToken, {
    root: ws.dataRoot, archive, expires: now + 5 * 60_000,
    conflicts: [...(preview.conflicts ?? [])], source, sha256: preview.sha256,
  })
  return { ...preview, previewToken }
}
function withSkillConflicts(ws: WerdenWorkspaceService, preview: SkillPackagePreview): SkillPackagePreview {
  const conflicts = skillConflicts(ws, preview.manifest.id)
  if (!conflicts.length) return { ...preview, conflicts }
  const { archiveBase64: _archive, filename: _filename, ...rest } = preview
  return {
    ...rest,
    conflicts,
    canConfirm: false,
    findings: [...preview.findings, { code: 'SKILL_CONFLICT', message: `本机已有同名 Skill：${preview.manifest.id}`, severity: 'error' as const }],
  }
}

async function perform(ctx: Context, ws: WerdenWorkspaceService, route: string, data: Record<string,unknown>, signal: AbortSignal) {
  const store = ws.agents
  switch (route) {
    case 'community/market-search': {
      const query = data.query === undefined ? '' : typeof data.query === 'string' ? data.query : invalid()
      const kind = data.kind === undefined ? undefined : data.kind
      if (kind !== undefined && !['agent','skill','plugin'].includes(kind as string)) invalid()
      return searchCommunity(query, signal, kind as CommunityKind | undefined)
    }
    case 'community/market-download': {
      return fetchCommunityPackage(text(data.id,256), text(data.version,64), text(data.sha256,64), signal)
    }
    case 'skills/local-list': return { items: listInstalledSkills(ws.dataRoot) }
    case 'plugins/upload-preview': {
      if (typeof data.content !== 'string') invalid()
      return previewPluginManifest(data.content)
    }
    case 'plugins/preview': {
      return pluginPreviewStore(ctx).preview(text(data.id, 256), text(data.version, 64), text(data.sha256, 64), signal)
    }
    case 'plugins/confirm-install': {
      if (data.reviewed !== true || typeof data.previewToken !== 'string') throw new ResourceError(400, 'REVIEW_REQUIRED', '请先预览并核对插件来源、钉扎与权限')
      const ticket = pluginPreviewStore(ctx).consume(data.previewToken) as PluginInstallTicket
      signal.throwIfAborted()
      const market = pluginMarket(ctx)
      if (!market) {
        return {
          id: ticket.id, version: ticket.version, sha256: ticket.sha256, runtime: ticket.runtime,
          packageName: ticket.packageName, spec: ticket.spec, tools: ticket.tools, permissions: ticket.permissions,
          status: 'not-ready', label: '未就绪', degraded: true, reason: '插件市场编排器不可用',
          needsRestart: false, assembled: false, application: null, updatedAt: Date.now(),
        }
      }
      return market.confirmInstall(ticket, signal)
    }
    case 'plugins/status': {
      const market = pluginMarket(ctx)
      if (!market) return missingMarket()
      return market.status(data.id === undefined ? undefined : text(data.id, 256), signal)
    }
    case 'plugins/settings': {
      const market = pluginMarket(ctx)
      if (!market) return { degraded: true, reason: '插件市场编排器不可用', notes: ['插件市场编排器不可用'] }
      return market.settings(text(data.id, 256), signal)
    }
    case 'skills/upload-preview': {
      if (typeof data.content !== 'string' || Buffer.byteLength(data.content) > 64 * 1024) invalid()
      const preview = withSkillConflicts(ws, previewSkillUpload(data.content, {
        publisherId: text(data.publisherId,96), publisherName: text(data.publisherName,160),
        version: text(data.version,64), license: text(data.license,64),
      }))
      return issueSkillToken(ctx, ws, preview, 'local', preview.archiveBase64 ?? '')
    }
    case 'skills/import-preview': {
      if (typeof data.archiveBase64 !== 'string' || data.archiveBase64.length > 245760) invalid()
      const preview = withSkillConflicts(ws, inspectSkillArchive(data.archiveBase64))
      return issueSkillToken(ctx, ws, preview, 'local', data.archiveBase64)
    }
    case 'skills/export-bundle': {
      if (typeof data.content !== 'string') invalid()
      const preview = previewSkillPackage(data.manifest, data.content, 'local')
      return skillPackageForDownload(preview)
    }
    case 'skills/community-preview': {
      const remote = await fetchCommunityPackage(text(data.id,256), text(data.version,64), text(data.sha256,64), signal, 'skill')
      const item = remote.item
      const base = inspectSkillArchive(remote.archiveBase64)
      const m = base.manifest
      if (base.archiveSha256 !== item.sha256 || `community/${m.publisher.id}/${m.id}` !== item.id || m.version !== item.version ||
          m.name !== item.name || m.description !== item.description || m.publisher.displayName !== item.publisher || m.license !== item.license) {
        throw new ResourceError(422,'COMMUNITY_INTEGRITY','索引与 Skill 清单不一致')
      }
      const preview = withSkillConflicts(ws, { ...base, manifest: { ...m, provenance: { source: 'community' } } })
      return issueSkillToken(ctx, ws, preview, 'community', remote.archiveBase64)
    }
    case 'skills/import-confirm': {
      if (data.reviewed !== true || typeof data.previewToken !== 'string') throw new ResourceError(400,'REVIEW_REQUIRED','请先核对 Skill 来源、正文和权限')
      const previews = skillPending.get(ctx)
      const item = previews?.get(data.previewToken)
      previews?.delete(data.previewToken)
      if (!item || item.root !== ws.dataRoot || item.expires <= Date.now()) throw new ResourceError(410,'IMPORT_PREVIEW_EXPIRED','请重新预览 Skill 包')
      signal.throwIfAborted()
      const preview = inspectSkillArchive(item.archive)
      signal.throwIfAborted()
      if (!preview.canConfirm || preview.sha256 !== item.sha256 || pending.get(ctx) === previews || skillConflicts(ws, preview.manifest.id).join() !== item.conflicts.join()) {
        throw new ResourceError(409,'IMPORT_PREVIEW_CHANGED','预览已失效或本机条件变化，请重新预览')
      }
      writeReviewedSkill(ws.dataRoot, preview, item.source)
      return { installed: preview.manifest.id, version: preview.manifest.version, root: ws.pathFor('skillsRoot'), sha256: preview.sha256, source: item.source }
    }
    case 'agents/revisions': return store.revisions(text(data.id))
    case 'agents/rollback': return store.rollback(text(data.id),revision(data.expectedRevision),revision(data.revision))
    case 'agents/restore': return store.restore(text(data.id),revision(data.expectedRevision))
    case 'agents/community-search': return searchCommunity(data.query === undefined ? '' : typeof data.query === 'string' ? data.query : invalid(),signal, 'agent')
    case 'agents/community-download': return fetchCommunityPackage(text(data.id,256),text(data.version,64),text(data.sha256,64),signal, 'agent')
    case 'agents/export-bundle': {
      const ids = data.ids
      if (!Array.isArray(ids) || !ids.length || ids.length > 50 || !ids.every(id => typeof id === 'string') || new Set(ids).size !== ids.length) invalid()
      const build = (skills: {id:string;content:string}[] = []) => exportAgentPackage(store,ids,
        {id:text(data.publisherId,96), displayName:text(data.publisherName,160)}, text(data.license,64), text(data.version ?? '1.0.0',64),skills)
      const initial = build()
      if (!initial.canConfirm) return initial
      const assets = []
      for (const id of initial.manifest.dependencies.skills) {
        if (builtin(ctx,id)) continue
        const source = initial.agents.find(a => a.skills.includes(id))!
        const origin = store.get(source.id)?.provenance
        const content = origin ? store.packageSkill(origin.sourceCommit,id) : await readPortableSkill(ws,id,signal)
        if (content) assets.push({id,content})
      }
      signal.throwIfAborted()
      const p = build(assets)
      await checkDependencies(ctx,p,signal)
      return p.canConfirm ? { ...p, ...archiveForPreview(p) } : p
    }
    case 'agents/community-preview':
    case 'agents/import-preview': {
      if (route === 'agents/import-preview' && data.archiveBase64 === undefined) {
        // Backwards-compatible diagnostics only: a structured draft is never an installation ticket.
        const p = previewAgentPackage({manifest:data.manifest,agents:data.agents,skills:data.skills})
        await checkDependencies(ctx,p,signal)
        return p
      }
      const remote = route === 'agents/community-preview' ? await fetchCommunityPackage(text(data.id,256),text(data.version,64),text(data.sha256,64),signal,'agent') : undefined
      if (!remote && (Object.keys(data).length !== 1 || typeof data.archiveBase64 !== 'string')) invalid()
      const archive = remote?.archiveBase64 ?? text(data.archiveBase64,245760)
      const p = await inspect(ctx,ws,archive,signal,remote?.item)
      signal.throwIfAborted()
      if (!p.canConfirm) return p
      const previews = pending.get(ctx) ?? new Map<string,Pending>()
      pending.set(ctx,previews)
      const now = Date.now()
      for (const [key,row] of previews) if (row.expires <= now) previews.delete(key)
      if (previews.size >= 16) previews.delete(previews.keys().next().value!)
      const previewToken = randomUUID()
      previews.set(previewToken,{root:ws.dataRoot,archive, expires:now + 5 * 60_000, conflicts:[...p.conflicts], ...(remote ? {community:remote.item} : {})})
      return {...p,previewToken}
    }
    case 'agents/import-confirm': {
      if (data.reviewed !== true || typeof data.previewToken !== 'string') throw new ResourceError(400,'REVIEW_REQUIRED','请先预览并核对权限')
      if (data.conflict !== 'reject' && data.conflict !== 'rename') invalid()
      const previews = pending.get(ctx)
      const item = previews?.get(data.previewToken)
      previews?.delete(data.previewToken)
      if (!item || item.root !== ws.dataRoot || item.expires <= Date.now()) throw new ResourceError(410,'IMPORT_PREVIEW_EXPIRED','请重新预览智能体包')
      const p = await inspect(ctx,ws,item.archive,signal,item.community)
      signal.throwIfAborted()
      if (!p.canConfirm || pending.get(ctx) !== previews || item.expires <= Date.now() || p.conflicts.join() !== item.conflicts.join()) {
        throw new ResourceError(409,'IMPORT_PREVIEW_CHANGED','预览已失效或本机条件变化，请重新预览')
      }
      const specs = planPackageInstall(store,p,data.conflict === 'rename',item.community ? 'community' : 'local')
      const agents = store.installMany(specs,p.sha256,p.skills)
      return { agents, entryAgentId: agents[0]!.id }
    }
    default: return invalid()
  }
}

export async function packageOperation(ctx: Context, ws: WerdenWorkspaceService, route: string, data: Record<string,unknown>, signal: AbortSignal) {
  try { return await perform(ctx,ws,route,data,signal) }
  catch (cause) {
    signal.throwIfAborted()
    if (cause instanceof PluginMarketError) {
      const status = cause.code === 'PLUGIN_MARKET_DISPOSED' || cause.code === 'PLUGIN_MANAGER_UNAVAILABLE' ? 503
        : cause.code.startsWith('INVALID_') || cause.code === 'REVIEW_REQUIRED' ? 400
        : cause.code === 'PLUGIN_SPEC_INVALID' ? 400 : 409
      const error = new ResourceError(status, cause.code, cause.message)
      error.cause = cause.cause ?? cause
      throw error
    }
    if (!(cause instanceof WorkspaceError)) throw cause
    const status = cause.code.endsWith('_NOT_FOUND') ? 404 : cause.code.startsWith('INVALID_') ? 400 : 409
    const error = new ResourceError(status,cause.code,cause.message)
    error.cause = cause
    throw error
  }
}
