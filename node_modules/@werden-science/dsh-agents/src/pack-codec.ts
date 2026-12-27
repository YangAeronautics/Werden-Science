import { createHash, randomUUID } from 'node:crypto'
import { deflateRawSync, inflateRawSync } from 'node:zlib'
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { basename, dirname, extname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { HarnessError } from '@deepseek-ai/dsh-error'
import {
  DEFAULT_APPROVAL_TOOLS,
  scanSecretsLinear,
  validateObjectDocument,
  type AgentPermission,
  type AgentRevision,
  type DatasetDocument,
  type WerdenAgentSpec,
} from '@werden-science/dsh-contracts'
import {
  parseAgentMarkdown,
  renderAgentMarkdown,
  type WerdenWorkspaceService,
} from '@werden-science/dsh-workspace'
import type { Orchestrator } from './orchestrator.ts'
import { isReviewerRevision } from './role-tools.ts'

const PACK_ID_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/
const DEVICE_NAME_RE = /^(?:con|prn|aux|nul|com\d|lpt\d)$/i
const RAW_MICRODATA_EXTS = new Set(['.dta', '.sav', '.sas7bdat', '.xpt'])
const PERSONAL_PATH_RE = /(?:[A-Za-z]:\\Users\\[^\\\s"'`]+|\/Users\/[^/\s"'`]+|\/home\/[^/\s"'`]+)/
const SKILL_SCALAR_LINE_RE = /^(name|description|license|version|when-to-use|disable-model-invocation|user-invocable): +(.+)$/u
const MAX_SKILL_MD_BYTES = 64 * 1024
const MAX_PACK_FILE_BYTES = 2 * 1024 * 1024

export interface PackMetadata {
  readonly schemaVersion: 1
  readonly id: string
  readonly name: string
  readonly version: string
  readonly author: string
  readonly license: string
  readonly category: string
  readonly summary: string
  readonly tags: readonly string[]
}

export interface DatasetPackEntry {
  readonly id: string
  readonly name: string
  readonly category: string
  readonly sizeLabel: string
  readonly license: string
  readonly containsHumanOrPrivateData: boolean
  readonly summary: string
  readonly readme: string
  readonly files: readonly { readonly path: string; readonly sizeBytes: number; readonly sha256: string }[]
  readonly cliFiles: readonly string[]
}

export interface SkillPackEntry {
  readonly id: string
  readonly name: string
  readonly description: string
  readonly license?: string
  readonly version?: string
  readonly files: readonly string[]
}

export interface ValidatedWorkshopPack {
  readonly packDir: string
  readonly meta: PackMetadata
  readonly manifestSha256: string
  readonly datasets: readonly DatasetPackEntry[]
  readonly agents: readonly WerdenAgentSpec[]
  readonly skills: readonly SkillPackEntry[]
  readonly totalFiles: number
}

export interface PackInstallPreview {
  readonly meta: PackMetadata
  readonly manifestSha256: string
  readonly datasets: readonly Pick<DatasetPackEntry, 'id' | 'name' | 'category' | 'sizeLabel' | 'license' | 'containsHumanOrPrivateData' | 'summary'>[]
  readonly agents: readonly {
    readonly id: string
    readonly name: string
    readonly role: string
    readonly depthHint: 'L1' | 'L2'
    readonly readOnlyAuditor: boolean
    readonly effectiveDefaultPermission: AgentPermission
    readonly skills: readonly string[]
  }[]
  readonly skills: readonly Pick<SkillPackEntry, 'id' | 'name' | 'description'>[]
}

function packFail(code: string, message: string): never {
  throw new HarnessError(message, code)
}

function assertSlug(id: unknown, label: string): string {
  if (typeof id !== 'string' || !id.trim() || id.length > 64 || !PACK_ID_RE.test(id) || DEVICE_NAME_RE.test(id)) {
    packFail('INVALID_PACK_ID', `${label} 必须是 1-64 位小写字母、数字与连字符（如 medical-aging-pack）`)
  }
  return id
}

function assertRealDirectory(dir: string, label: string): void {
  const st = lstatSync(dir, { throwIfNoEntry: false })
  if (!st || !st.isDirectory() || st.isSymbolicLink()) {
    packFail('INVALID_PACK_DIRECTORY', `${label} 不存在或包含不安全的符号链接：${basename(dir)}`)
  }
}

function sha256Hex(buf: Buffer | string): string {
  return createHash('sha256').update(buf).digest('hex')
}

function walkRegularFiles(rootDir: string, currentDir = rootDir, acc: string[] = []): string[] {
  assertRealDirectory(currentDir, '资产目录')
  for (const entry of readdirSync(currentDir, { withFileTypes: true })) {
    if (entry.name.startsWith('.DS_Store') || entry.name === '__pycache__' || entry.name.endsWith('.pyc')) continue
    const full = join(currentDir, entry.name)
    const st = lstatSync(full)
    if (st.isSymbolicLink()) packFail('PACK_SYMLINK_FORBIDDEN', `禁止在资产包中包含符号链接：${entry.name}`)
    if (st.isDirectory()) {
      walkRegularFiles(rootDir, full, acc)
    } else if (st.isFile()) {
      if (st.size > MAX_PACK_FILE_BYTES) {
        packFail('PACK_FILE_TOO_LARGE', `包内单文件超过 2 MiB 上限（大体积数据请改由 CLI 拉取或本地绑定）：${entry.name}`)
      }
      const rel = relative(rootDir, full).split(sep).join('/')
      if (!rel || rel.startsWith('..') || isAbsolute(rel)) packFail('INVALID_PACK_PATH', `非法相对路径：${rel}`)
      acc.push(rel)
    }
  }
  return acc.sort()
}

function scanTextHygiene(bytes: Buffer, relPath: string, checkPersonalPaths: boolean): void {
  // Binary check: null byte indicates non-UTF8 binary asset (rejected in declarative packs).
  if (bytes.includes(0)) {
    packFail('PACK_BINARY_FORBIDDEN', `声明式科研包仅允许 UTF-8 文本、字典与脚本，发现二进制文件：${relPath}`)
  }
  let text: string
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  } catch {
    packFail('PACK_INVALID_UTF8', `文件不是合法的 UTF-8 编码：${relPath}`)
  }
  const secretScan = scanSecretsLinear(text)
  if (!secretScan.clean) {
    const first = secretScan.findings[0]!
    packFail('PACK_SECRET_DETECTED', `文件 ${relPath} 第 ${first.line} 行疑似包含敏感凭据（${first.rule}），已阻断`)
  }
  if (checkPersonalPaths && PERSONAL_PATH_RE.test(text)) {
    packFail('PACK_PERSONAL_PATH_DETECTED', `文件 ${relPath} 含有本机个人目录绝对路径，请改为相对路径或命令行参数`)
  }
}

function validateSkillFileText(skillId: string, bytes: Buffer, relPath: string): { name: string; description: string; license?: string; version?: string } {
  if (bytes.byteLength > MAX_SKILL_MD_BYTES) {
    packFail('SKILL_TOO_LARGE', `${relPath} 超过 64 KiB 热加载上限`)
  }
  const normalized = new TextDecoder('utf-8', { fatal: true }).decode(bytes).replace(/\r\n/g, '\n')
  const header = /^---\n([\s\S]*?)\n---\n/u.exec(normalized)
  if (!header?.[1]) {
    packFail('INVALID_SKILL_HEADER', `${relPath} 缺少标准 YAML Frontmatter 头（--- ... ---）`)
  }
  const body = normalized.slice(header[0].length).trim()
  if (!body) packFail('EMPTY_SKILL_BODY', `${relPath} 技能正文不能为空`)
  const fields = new Map<string, string>()
  for (const line of header[1].split('\n')) {
    const match = SKILL_SCALAR_LINE_RE.exec(line)
    if (!match?.[1] || !match[2] || fields.has(match[1])) {
      packFail(
        'INVALID_SKILL_HEADER',
        `${relPath} Frontmatter 仅支持单行标量字段（name/description/license/version/when-to-use），非法行：${line}`,
      )
    }
    fields.set(match[1], match[2].trim())
  }
  const name = fields.get('name')
  const description = fields.get('description')
  if (name !== skillId) {
    packFail('SKILL_NAME_MISMATCH', `${relPath} 的 name（${String(name)}）必须与目录名 ${skillId} 完全一致`)
  }
  if (!description || description.length > 1200) {
    packFail('INVALID_SKILL_DESCRIPTION', `${relPath} 必须提供不超过 1200 字的单行 description`)
  }
  return {
    name,
    description,
    ...(fields.get('license') ? { license: fields.get('license')! } : {}),
    ...(fields.get('version') ? { version: fields.get('version')! } : {}),
  }
}

/** Topologically sort agents so L1 coordinators always precede their L2 subagents, and enforce paired auditor rules. */
function orderAndValidateTeam(agents: readonly WerdenAgentSpec[]): WerdenAgentSpec[] {
  if (agents.length === 0) return []
  const byId = new Map<string, WerdenAgentSpec>()
  for (const spec of agents) {
    if (byId.has(spec.id)) packFail('DUPLICATE_AGENT_ID', `包内存在重复智能体 ID：${spec.id}`)
    byId.set(spec.id, spec)
  }
  const l1: WerdenAgentSpec[] = []
  const l2: WerdenAgentSpec[] = []
  for (const spec of agents) {
    const parent = spec.hierarchy?.parentAgentId ?? null
    if (parent === null || parent === 'werden-supervisor') {
      if (spec.mode === 'subagent') {
        packFail('INVALID_TEAM_TOPOLOGY', `顶层智能体 ${spec.id} 不能设为 subagent 模式`)
      }
      l1.push(spec)
    } else {
      const parentInPack = byId.get(parent)
      if (parentInPack && (parentInPack.hierarchy?.parentAgentId ?? 'werden-supervisor') !== 'werden-supervisor' && parentInPack.hierarchy?.parentAgentId !== null) {
        packFail('SESSION_DEPTH_LIMIT', `子智能体 ${spec.id} 的父级 ${parent} 已是子智能体，层级不得超过 L2`)
      }
      l2.push({ ...spec, mode: 'subagent', visibility: 'roster-only' })
    }
  }
  // Enforce paired read-only auditor invariant for any coordinator inside this pack that owns L2 explorers.
  for (const lead of l1) {
    const children = l2.filter(c => c.hierarchy?.parentAgentId === lead.id)
    const explorers = children.filter(c => !isReviewerRevision(c))
    const auditors = children.filter(c => isReviewerRevision(c) && (c.permissions.default === 'restrict' || c.permissions.default === 'deny'))
    if (explorers.length > 0 && auditors.length === 0) {
      packFail(
        'AUDITOR_REQUIRED',
        `多层级团队「${lead.name}（${lead.id}）」包含干活探索子智能体（${explorers.map(e => e.id).join('、')}），必须至少配对 1 名只读独立审计子智能体（ID 以 -auditor 或 -referee 结尾，permissions.default = "restrict"）`,
      )
    }
  }
  return [...l1, ...l2]
}

export function validateWorkshopPack(packDirInput: string, options?: { checkPersonalPaths?: boolean }): ValidatedWorkshopPack {
  const packDir = resolve(packDirInput)
  assertRealDirectory(packDir, '工坊资产包目录')
  const checkPaths = options?.checkPersonalPaths ?? true

  const packJsonPath = join(packDir, 'pack.json')
  if (!existsSync(packJsonPath)) {
    packFail('PACK_MANIFEST_MISSING', `缺少 pack.json 清单文件：${packDir}`)
  }
  let rawMeta: Record<string, unknown>
  try {
    rawMeta = JSON.parse(readFileSync(packJsonPath, 'utf8')) as Record<string, unknown>
  } catch {
    packFail('INVALID_PACK_MANIFEST', 'pack.json 不是合法的 JSON 对象')
  }
  const meta: PackMetadata = {
    schemaVersion: 1,
    id: assertSlug(rawMeta.id, 'pack.id'),
    name: typeof rawMeta.name === 'string' && rawMeta.name.trim() ? rawMeta.name.trim() : packFail('INVALID_PACK_MANIFEST', 'pack.name 必填'),
    version: typeof rawMeta.version === 'string' && rawMeta.version.trim() ? rawMeta.version.trim() : '1.0.0',
    author: typeof rawMeta.author === 'string' && rawMeta.author.trim() ? rawMeta.author.trim() : 'Community',
    license: typeof rawMeta.license === 'string' && rawMeta.license.trim() ? rawMeta.license.trim() : 'MIT',
    category: typeof rawMeta.category === 'string' && rawMeta.category.trim() ? rawMeta.category.trim() : '跨学科通用',
    summary: typeof rawMeta.summary === 'string' && rawMeta.summary.trim() ? rawMeta.summary.trim() : packFail('INVALID_PACK_MANIFEST', 'pack.summary 必填'),
    tags: Array.isArray(rawMeta.tags) ? rawMeta.tags.filter((t): t is string => typeof t === 'string' && t.trim().length > 0) : [],
  }

  const allFiles = walkRegularFiles(packDir)
  const fileHashes: { path: string; sha256: string }[] = []
  for (const rel of allFiles) {
    const ext = extname(rel).toLowerCase()
    if (RAW_MICRODATA_EXTS.has(ext)) {
      packFail('PACK_RAW_MICRODATA_FORBIDDEN', `禁止在资产包中直接存储受限个体原始微数据文件（${rel}），请改由 CLI 本地只读绑定`)
    }
    const bytes = readFileSync(join(packDir, rel))
    scanTextHygiene(bytes, rel, checkPaths)
    // Normalize CRLF -> LF so manifest hash is identical across Windows and Linux CI.
    const normalizedText = bytes.toString('utf8').replace(/\r\n/g, '\n')
    fileHashes.push({ path: rel, sha256: sha256Hex(normalizedText) })
  }

  // 1. Validate datasets/*
  const datasets: DatasetPackEntry[] = []
  const datasetsDir = join(packDir, 'datasets')
  if (existsSync(datasetsDir)) {
    assertRealDirectory(datasetsDir, 'datasets')
    for (const entry of readdirSync(datasetsDir, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue
      const dsId = assertSlug(entry.name, 'dataset.id')
      const dsPath = join(datasetsDir, dsId)
      const readmePath = join(dsPath, 'README.md')
      if (!existsSync(readmePath)) {
        packFail('DATASET_README_MISSING', `数据库项目 datasets/${dsId} 缺少必填的 README.md 使用文档`)
      }
      const readme = readFileSync(readmePath, 'utf8')
      const dsJsonPath = join(dsPath, 'dataset.json')
      const dsJson = existsSync(dsJsonPath)
        ? (JSON.parse(readFileSync(dsJsonPath, 'utf8')) as Record<string, unknown>)
        : {}
      const dsFiles = walkRegularFiles(dsPath)
      const fileEntries = dsFiles.map(rel => {
        const bytes = readFileSync(join(dsPath, rel))
        return { path: rel, sizeBytes: bytes.byteLength, sha256: sha256Hex(bytes) }
      })
      datasets.push({
        id: dsId,
        name: typeof dsJson.name === 'string' && dsJson.name.trim() ? dsJson.name.trim() : dsId,
        category: typeof dsJson.category === 'string' && dsJson.category.trim() ? dsJson.category.trim() : meta.category,
        sizeLabel: typeof dsJson.sizeLabel === 'string' && dsJson.sizeLabel.trim() ? dsJson.sizeLabel.trim() : `${fileEntries.length} 个文件`,
        license: typeof dsJson.license === 'string' && dsJson.license.trim() ? dsJson.license.trim() : meta.license,
        containsHumanOrPrivateData: Boolean(dsJson.containsHumanOrPrivateData),
        summary: typeof dsJson.summary === 'string' && dsJson.summary.trim() ? dsJson.summary.trim() : meta.summary,
        readme,
        files: fileEntries,
        cliFiles: dsFiles.filter(f => f.startsWith('cli/')),
      })
    }
  }

  // 2. Validate skills/*
  const skills: SkillPackEntry[] = []
  const skillsDir = join(packDir, 'skills')
  if (existsSync(skillsDir)) {
    assertRealDirectory(skillsDir, 'skills')
    for (const entry of readdirSync(skillsDir, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue
      const skillId = assertSlug(entry.name, 'skill.id')
      const skillPath = join(skillsDir, skillId)
      const skillMdPath = join(skillPath, 'SKILL.md')
      if (!existsSync(skillMdPath)) {
        packFail('SKILL_MD_MISSING', `技能目录 skills/${skillId} 缺少必填的 SKILL.md`)
      }
      const parsed = validateSkillFileText(skillId, readFileSync(skillMdPath), `skills/${skillId}/SKILL.md`)
      skills.push({
        id: skillId,
        name: parsed.name,
        description: parsed.description,
        ...(parsed.license ? { license: parsed.license } : {}),
        ...(parsed.version ? { version: parsed.version } : {}),
        files: walkRegularFiles(skillPath),
      })
    }
  }

  // 3. Validate agents/*.md
  const rawAgents: WerdenAgentSpec[] = []
  const agentsDir = join(packDir, 'agents')
  if (existsSync(agentsDir)) {
    assertRealDirectory(agentsDir, 'agents')
    for (const entry of readdirSync(agentsDir, { withFileTypes: true })) {
      if (!entry.isFile() || !entry.name.endsWith('.md')) continue
      const md = readFileSync(join(agentsDir, entry.name), 'utf8')
      let spec: WerdenAgentSpec
      try {
        spec = parseAgentMarkdown(md)
      } catch (err) {
        packFail(
          'INVALID_AGENT_MARKDOWN',
          `解析 agents/${entry.name} 失败：${err instanceof Error ? err.message : String(err)}（必填 Frontmatter 字段含 id, name, role, kind, baseBuiltinId, mode, permissions, hierarchy）`,
        )
      }
      if (spec.kind === 'builtin') {
        packFail('BUILTIN_OVERRIDE_FORBIDDEN', `外部或工坊包禁止覆写内置成员身份：${spec.id}`)
      }
      rawAgents.push(spec)
    }
  }
  const agents = orderAndValidateTeam(rawAgents)

  if (datasets.length === 0 && skills.length === 0 && agents.length === 0) {
    packFail('EMPTY_PACK', '资产包内至少须包含 datasets/、agents/ 或 skills/ 中的一项有效内容')
  }

  const manifestSha256 = sha256Hex(JSON.stringify(fileHashes))
  return {
    packDir,
    meta,
    manifestSha256,
    datasets,
    agents,
    skills,
    totalFiles: allFiles.length,
  }
}

export function previewPackInstall(validated: ValidatedWorkshopPack, externalSource = false): PackInstallPreview {
  return {
    meta: validated.meta,
    manifestSha256: validated.manifestSha256,
    datasets: validated.datasets.map(({ readme: _r, files: _f, cliFiles: _c, ...summary }) => summary),
    agents: validated.agents.map(spec => {
      const auditor = isReviewerRevision(spec)
      const l2 = Boolean(spec.hierarchy?.parentAgentId && spec.hierarchy.parentAgentId !== 'werden-supervisor')
      const effectiveDefaultPermission: AgentPermission = auditor
        ? 'restrict'
        : externalSource && spec.permissions.default === 'allow'
          ? 'ask'
          : spec.permissions.default
      return {
        id: spec.id,
        name: spec.name,
        role: spec.role,
        depthHint: l2 ? 'L2' : 'L1',
        readOnlyAuditor: auditor,
        effectiveDefaultPermission,
        skills: spec.skills,
      }
    }),
    skills: validated.skills.map(({ id, name, description }) => ({ id, name, description })),
  }
}

function copyRegularTreeSync(srcDir: string, dstDir: string): void {
  mkdirSync(dstDir, { recursive: true })
  for (const rel of walkRegularFiles(srcDir)) {
    const dest = join(dstDir, rel)
    mkdirSync(dirname(dest), { recursive: true })
    writeFileSync(dest, readFileSync(join(srcDir, rel)))
  }
}

function atomicCopyDir(srcDir: string, dstDir: string): void {
  mkdirSync(dirname(dstDir), { recursive: true })
  const staging = `${dstDir}.staging-${randomUUID()}`
  try {
    copyRegularTreeSync(srcDir, staging)
    rmSync(dstDir, { recursive: true, force: true })
    renameSync(staging, dstDir)
  } finally {
    rmSync(staging, { recursive: true, force: true })
  }
}

export async function installValidatedPack(
  ws: WerdenWorkspaceService,
  orchestrator: Pick<Orchestrator, 'prepareCustomPreset'> | undefined,
  validated: ValidatedWorkshopPack,
  options: {
    readonly reviewedPermissions: boolean
    readonly externalSource?: boolean
    readonly sourceRepo?: string
    readonly sourceCommit?: string
  },
): Promise<{
  readonly packId: string
  readonly manifestSha256: string
  readonly installedDatasets: readonly string[]
  readonly installedSkills: readonly string[]
  readonly installedAgents: readonly string[]
}> {
  if (!options.reviewedPermissions) {
    packFail('REVIEW_REQUIRED', '安装科研资产包前须先完成权限与内容复核确认')
  }
  const external = options.externalSource === true
  const installedSkills: string[] = []
  const skillsRoot = ws.pathFor('skillsRoot')
  for (const skill of validated.skills) {
    atomicCopyDir(join(validated.packDir, 'skills', skill.id), join(skillsRoot, skill.id))
    installedSkills.push(skill.id)
  }

  const installedDatasets: string[] = []
  const datasetsRoot = ws.pathFor('libraryDatasets')
  for (const ds of validated.datasets) {
    atomicCopyDir(join(validated.packDir, 'datasets', ds.id), join(datasetsRoot, ds.id))
    installedDatasets.push(ds.id)
  }

  const installedAgents: string[] = []
  const importedAt = new Date().toISOString()
  for (const spec of validated.agents) {
    const auditor = isReviewerRevision(spec)
    const defaultPerm: AgentPermission = auditor
      ? 'restrict'
      : external && spec.permissions.default === 'allow'
        ? 'ask'
        : spec.permissions.default
    const overrides: Record<string, AgentPermission> = {
      ...Object.fromEntries(DEFAULT_APPROVAL_TOOLS.map(t => [t, 'ask' as const])),
      ...spec.permissions.overrides,
    }
    if (auditor) {
      for (const k of Object.keys(overrides)) overrides[k] = 'restrict'
    }
    const existing = ws.agents.get(spec.id)
    const saved: AgentRevision = ws.agents.save(
      {
        ...spec,
        permissions: {
          default: defaultPerm,
          write_werden_dir: 'deny',
          mcp: auditor ? 'restrict' : external ? 'ask' : spec.permissions.mcp,
          overrides,
        },
        packageMeta: {
          version: validated.meta.version,
          author: validated.meta.author,
          license: validated.meta.license,
          tags: [...validated.meta.tags],
          registryId: validated.meta.id,
          ...spec.packageMeta,
        },
        provenance: {
          source: external ? 'github-market' : 'local-workshop',
          sourceRepo: options.sourceRepo ?? 'local-workshop',
          sourceCommit: options.sourceCommit ?? validated.manifestSha256.slice(0, 12),
          sourcePath: `agents/${spec.id}.md`,
          license: validated.meta.license,
          converter: 'werden-pack-codec@1',
          importedAt,
          dependencies: [...spec.skills, ...validated.datasets.map(d => `dataset:${d.id}`)],
          permissionsMapped: true,
        },
      },
      existing?.revision ?? 0,
    )
    if (saved.runtime === 'dsh-native' && orchestrator?.prepareCustomPreset) {
      await orchestrator.prepareCustomPreset(saved)
    }
    installedAgents.push(saved.id)
  }

  return {
    packId: validated.meta.id,
    manifestSha256: validated.manifestSha256,
    installedDatasets,
    installedSkills,
    installedAgents,
  }
}

/** Materialize an installed library dataset (`<UserScienceRoot>/library/datasets/<datasetId>`) into a topic's `dataset` Object. */
export async function attachLibraryDatasetToTopic(
  ws: WerdenWorkspaceService,
  datasetIdInput: string,
  topicId: string,
): Promise<{ readonly objectId: string; readonly title: string; readonly datasetPath: string }> {
  const datasetId = assertSlug(datasetIdInput, 'datasetId')
  const topic = ws.snapshot(topicId).topics[0]
  if (!topic) packFail('TOPIC_NOT_FOUND', `找不到目标课题：${topicId}`)
  const datasetDir = join(ws.pathFor('libraryDatasets'), datasetId)
  assertRealDirectory(datasetDir, '已安装数据库目录')
  const readmePath = join(datasetDir, 'README.md')
  const readme = existsSync(readmePath) ? readFileSync(readmePath, 'utf8') : `# ${datasetId}\n`
  const dsJsonPath = join(datasetDir, 'dataset.json')
  const dsJson = existsSync(dsJsonPath) ? (JSON.parse(readFileSync(dsJsonPath, 'utf8')) as Record<string, unknown>) : {}

  const title = typeof dsJson.name === 'string' && dsJson.name.trim() ? dsJson.name.trim() : datasetId
  const summary = typeof dsJson.summary === 'string' && dsJson.summary.trim() ? dsJson.summary.trim() : `来自科研能力库的数据库：${title}`
  const license = typeof dsJson.license === 'string' && dsJson.license.trim() ? dsJson.license.trim() : 'See README.md'
  const sizeLabel = typeof dsJson.sizeLabel === 'string' && dsJson.sizeLabel.trim() ? dsJson.sizeLabel.trim() : '见目录文件与 CLI'
  const containsHumanOrPrivateData = Boolean(dsJson.containsHumanOrPrivateData)

  const files = walkRegularFiles(datasetDir)
  let totalSizeBytes = 0
  const fmtCounts = new Map<string, number>()
  const treeEntries = files.map(rel => {
    const bytes = readFileSync(join(datasetDir, rel))
    totalSizeBytes += bytes.byteLength
    const ext = extname(rel).replace(/^\./, '').toLowerCase()
    if (ext) fmtCounts.set(ext, (fmtCounts.get(ext) ?? 0) + 1)
    const role: 'raw' | 'script' | 'derived' | 'other' =
      /\.(?:py|r|sh)$/i.test(rel) ? 'script' : /\.(?:csv|tsv|json|yaml|yml)$/i.test(rel) ? 'raw' : 'other'
    return {
      path: rel,
      kind: 'file' as const,
      sizeBytes: bytes.byteLength,
      role,
      integrity: 'ok' as const,
      sha256: sha256Hex(bytes),
    }
  })
  const manifestSha256 = sha256Hex(
    JSON.stringify(treeEntries.map(({ path, sha256 }) => ({ path, sha256 }))),
  )
  const primaryFormats = [...fmtCounts.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 3)
    .map(([fmt]) => fmt)

  const created = await ws.createObject('dataset', topicId, {
    title,
    position: { x: 140, y: 180 },
  })
  const afterReadme = await ws.objects.writeGeneric(
    created.id,
    topicId,
    'draft',
    'README.md',
    readme,
    created.draftRevision,
    undefined,
    () => {},
  )

  const doc: DatasetDocument = validateObjectDocument('dataset', {
    schemaVersion: 1,
    datasheet: {
      originKind: 'derived_from_public',
      description: summary,
      collectionProtocolSummary: `通过科研能力库挂载数据库项目 ${datasetId}（详见对象内 README.md 与 CLI 说明）。`,
      license,
      releasePolicy: containsHumanOrPrivateData ? 'private_restricted' : 'public_now',
      containsHumanOrPrivateData,
    },
    storage: {
      mode: 'external_pointer',
      externalPointer: {
        uriOrPath: `library/datasets/${datasetId}`,
        versionOrCommit: manifestSha256.slice(0, 12),
        totalSizeHuman: sizeLabel,
      },
      manifestSha256,
      fileTreeIndex: {
        totalFiles: treeEntries.length,
        totalFolders: 0,
        totalSizeBytes,
        primaryFormats,
        entries: treeEntries.map(({ sha256: _s, ...entry }) => entry),
      },
    },
    cohortCounts: [],
    columns: [],
    exclusionLog: [],
    qualityAudit: {
      auditedAt: new Date().toISOString(),
      duplicateCount: 0,
      physicalBoundsCheck: 'na',
      warnings: [],
    },
  })

  await ws.objects.writeStructuredDoc(created.id, 'dataset', doc, afterReadme.draftRevision)
  // Auto-attach imported dataset Object onto the topic's horizon/active question node when one exists
  // so it immediately renders on the Canvas instead of sitting in the unmounted tray.
  try {
    const questions = ws.questionCanvas.snapshot(topicId).questions
    const targetQ =
      questions.find(q => q.focusTier === 'horizon' || q.code.trim().toUpperCase() === 'Q0')
      ?? questions.find(q => q.focusTier === 'active')
      ?? questions[0]
    if (targetQ) {
      ws.questionCanvas.linkObjectToQuestion({
        topicId,
        questionId: targetQ.id,
        objectId: created.id,
        relation: 'informs',
      })
    }
  } catch (_attachErr) {
    // Non-fatal: dataset Object is still created and placed in topic_objects.
    void _attachErr
  }
  return { objectId: created.id, title, datasetPath: `library/datasets/${datasetId}` }
}

export function listWorkshopPacks(ws: WerdenWorkspaceService): Array<{
  readonly slug: string
  readonly valid: boolean
  readonly preview?: PackInstallPreview
  readonly error?: string
}> {
  const root = ws.pathFor('workshopRoot')
  if (!existsSync(root)) return []
  const st = lstatSync(root, { throwIfNoEntry: false })
  if (!st?.isDirectory() || st.isSymbolicLink()) return []
  const results: Array<{ slug: string; valid: boolean; preview?: PackInstallPreview; error?: string }> = []
  for (const entry of readdirSync(root, { withFileTypes: true })) {
    if (!entry.isDirectory() || entry.name.startsWith('_') || entry.name.startsWith('.')) continue
    const dir = join(root, entry.name)
    if (!existsSync(join(dir, 'pack.json'))) continue
    try {
      const validated = validateWorkshopPack(dir, { checkPersonalPaths: true })
      results.push({ slug: entry.name, valid: true, preview: previewPackInstall(validated, false) })
    } catch (error) {
      results.push({
        slug: entry.name,
        valid: false,
        error: error instanceof Error ? error.message : String(error),
      })
    }
  }
  return results
}

// ---------------------------------------------------------------------------
// Pure Node.js standard ZIP archive builder & extractor (zero external deps)
// ---------------------------------------------------------------------------

const CRC_TABLE = (() => {
  const table = new Uint32Array(256)
  for (let i = 0; i < 256; i++) {
    let c = i
    for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1)
    table[i] = c >>> 0
  }
  return table
})()

function crc32(buf: Buffer): number {
  let crc = 0xffffffff
  for (let i = 0; i < buf.length; i++) {
    crc = CRC_TABLE[(crc ^ buf[i]!) & 0xff]! ^ (crc >>> 8)
  }
  return (crc ^ 0xffffffff) >>> 0
}

/** Build a deterministic, sanitized `.zip` archive in memory from a validated workshop pack directory. */
export function buildSanitizedPackZip(packDirInput: string): {
  readonly validated: ValidatedWorkshopPack
  readonly zipBytes: Buffer
  readonly sha256: string
} {
  const validated = validateWorkshopPack(packDirInput, { checkPersonalPaths: true })
  const files = walkRegularFiles(validated.packDir)
  const localParts: Buffer[] = []
  const centralParts: Buffer[] = []
  let offset = 0

  for (const rel of files) {
    const nameBytes = Buffer.from(rel, 'utf8')
    const rawBytes = Buffer.from(readFileSync(join(validated.packDir, rel)).toString('utf8').replace(/\r\n/g, '\n'), 'utf8')
    const compressed = deflateRawSync(rawBytes, { level: 9 })
    const crc = crc32(rawBytes)

    const local = Buffer.alloc(30 + nameBytes.length)
    local.writeUInt32LE(0x04034b50, 0)
    local.writeUInt16LE(20, 4) // version needed
    local.writeUInt16LE(0x0800, 6) // UTF-8 flag
    local.writeUInt16LE(8, 8) // deflate
    local.writeUInt16LE(0, 10)
    local.writeUInt16LE(0x0021, 12) // fixed DOS date 1980-01-01 for deterministic sha256
    local.writeUInt32LE(crc, 14)
    local.writeUInt32LE(compressed.length, 18)
    local.writeUInt32LE(rawBytes.length, 22)
    local.writeUInt16LE(nameBytes.length, 26)
    local.writeUInt16LE(0, 28)
    nameBytes.copy(local, 30)

    const central = Buffer.alloc(46 + nameBytes.length)
    central.writeUInt32LE(0x02014b50, 0)
    central.writeUInt16LE(20, 4)
    central.writeUInt16LE(20, 6)
    central.writeUInt16LE(0x0800, 8)
    central.writeUInt16LE(8, 10)
    central.writeUInt16LE(0, 12)
    central.writeUInt16LE(0x0021, 14)
    central.writeUInt32LE(crc, 16)
    central.writeUInt32LE(compressed.length, 20)
    central.writeUInt32LE(rawBytes.length, 24)
    central.writeUInt16LE(nameBytes.length, 28)
    central.writeUInt16LE(0, 30)
    central.writeUInt16LE(0, 32)
    central.writeUInt16LE(0, 34)
    central.writeUInt16LE(0, 36)
    central.writeUInt32LE(0, 38)
    central.writeUInt32LE(offset, 42)
    nameBytes.copy(central, 46)

    localParts.push(local, compressed)
    centralParts.push(central)
    offset += local.length + compressed.length
  }

  const centralSize = centralParts.reduce((s, b) => s + b.length, 0)
  const eocd = Buffer.alloc(22)
  eocd.writeUInt32LE(0x06054b50, 0)
  eocd.writeUInt16LE(0, 4)
  eocd.writeUInt16LE(0, 6)
  eocd.writeUInt16LE(files.length, 8)
  eocd.writeUInt16LE(files.length, 10)
  eocd.writeUInt32LE(centralSize, 12)
  eocd.writeUInt32LE(offset, 16)
  eocd.writeUInt16LE(0, 20)

  const zipBytes = Buffer.concat([...localParts, ...centralParts, eocd])
  return { validated, zipBytes, sha256: sha256Hex(zipBytes) }
}

/** Extract a ZIP buffer safely into a target directory (blocking zip-slip, oversize bombs, and invalid CRCs). */
export function extractPackZipToDir(zipBytes: Buffer, targetDirInput: string): ValidatedWorkshopPack {
  const targetDir = resolve(targetDirInput)
  rmSync(targetDir, { recursive: true, force: true })
  mkdirSync(targetDir, { recursive: true })

  // Locate End of Central Directory (EOCD)
  let eocdOffset = -1
  for (let i = zipBytes.length - 22; i >= Math.max(0, zipBytes.length - 65557); i--) {
    if (zipBytes.readUInt32LE(i) === 0x06054b50) {
      eocdOffset = i
      break
    }
  }
  if (eocdOffset < 0) packFail('INVALID_PACK_ZIP', '不是合法的 ZIP 归档文件')
  const totalEntries = zipBytes.readUInt16LE(eocdOffset + 10)
  const centralOffset = zipBytes.readUInt32LE(eocdOffset + 16)
  if (totalEntries > 512) packFail('PACK_TOO_MANY_FILES', '资产包内文件数超过 512 上限')

  let ptr = centralOffset
  let totalUncompressed = 0
  for (let idx = 0; idx < totalEntries; idx++) {
    if (ptr + 46 > zipBytes.length || zipBytes.readUInt32LE(ptr) !== 0x02014b50) {
      packFail('INVALID_PACK_ZIP', 'ZIP 中央目录损坏')
    }
    const method = zipBytes.readUInt16LE(ptr + 10)
    const expectedCrc = zipBytes.readUInt32LE(ptr + 16)
    const compSize = zipBytes.readUInt32LE(ptr + 20)
    const uncompSize = zipBytes.readUInt32LE(ptr + 24)
    const nameLen = zipBytes.readUInt16LE(ptr + 28)
    const extraLen = zipBytes.readUInt16LE(ptr + 30)
    const commentLen = zipBytes.readUInt16LE(ptr + 32)
    const localOffset = zipBytes.readUInt32LE(ptr + 42)
    const rawName = zipBytes.subarray(ptr + 46, ptr + 46 + nameLen).toString('utf8').replace(/\\/g, '/')
    ptr += 46 + nameLen + extraLen + commentLen

    if (!rawName || rawName.endsWith('/')) continue
    if (rawName.startsWith('/') || rawName.includes('..') || rawName.includes(':')) {
      packFail('ZIP_SLIP_DETECTED', `ZIP 包含越界路径：${rawName}`)
    }
    if (uncompSize > MAX_PACK_FILE_BYTES || (totalUncompressed += uncompSize) > 16 * 1024 * 1024) {
      packFail('PACK_FILE_TOO_LARGE', '解压后体积超过声明式科研包安全上限')
    }
    if (localOffset + 30 > zipBytes.length || zipBytes.readUInt32LE(localOffset) !== 0x04034b50) {
      packFail('INVALID_PACK_ZIP', 'ZIP 本地文件头损坏')
    }
    const localNameLen = zipBytes.readUInt16LE(localOffset + 26)
    const localExtraLen = zipBytes.readUInt16LE(localOffset + 28)
    const dataStart = localOffset + 30 + localNameLen + localExtraLen
    const compSlice = zipBytes.subarray(dataStart, dataStart + compSize)
    const outBytes = method === 0
      ? Buffer.from(compSlice)
      : method === 8
        ? inflateRawSync(compSlice, { maxOutputLength: MAX_PACK_FILE_BYTES })
        : packFail('UNSUPPORTED_ZIP_METHOD', `不支持的 ZIP 压缩算法：${method}`)
    if (outBytes.length !== uncompSize || crc32(outBytes) !== expectedCrc) {
      packFail('ZIP_CRC_MISMATCH', `文件校验失败：${rawName}`)
    }
    const dest = resolve(targetDir, rawName)
    const rel = relative(targetDir, dest)
    if (!rel || rel.startsWith('..') || isAbsolute(rel)) {
      packFail('ZIP_SLIP_DETECTED', `ZIP 目标路径逃逸：${rawName}`)
    }
    mkdirSync(dirname(dest), { recursive: true })
    writeFileSync(dest, outBytes)
  }

  // Allow single top-level wrapper directory inside GitHub/manual zips if `pack.json` sits one level down.
  let effectiveRoot = targetDir
  if (!existsSync(join(targetDir, 'pack.json'))) {
    const entries = readdirSync(targetDir, { withFileTypes: true }).filter(e => e.isDirectory())
    if (entries.length === 1 && existsSync(join(targetDir, entries[0]!.name, 'pack.json'))) {
      effectiveRoot = join(targetDir, entries[0]!.name)
    }
  }
  return validateWorkshopPack(effectiveRoot, { checkPersonalPaths: true })
}

export { renderAgentMarkdown }
