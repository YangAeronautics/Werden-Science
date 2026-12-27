import { createHash } from 'node:crypto'
import { lstatSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join, relative, resolve, sep } from 'node:path'
import { scanSecretsLinear } from '@werden-science/dsh-contracts'
import { decodeAgentArchive, encodeAgentArchive } from './agent-archive.ts'
import { WorkspaceError } from './facts.ts'

export const SKILL_PACKAGE_SCHEMA = 'werden-skill.v1' as const
const MAX_SKILL_BYTES = 64 * 1024
const MAX_PACKAGE_BYTES = 180 * 1024
const NAME = /^[a-z0-9]+(?:-[a-z0-9]+)*$/
const LICENSE = /^(?:MIT|Apache-2\.0|BSD-3-Clause|CC-BY-4\.0|CC0-1\.0)$/
const digest = (data: string | Buffer) => createHash('sha256').update(data).digest('hex')

export type SkillPackageManifest = {
  schemaVersion: typeof SKILL_PACKAGE_SCHEMA
  id: string
  name: string
  version: string
  publisher: { id: string; displayName: string }
  license: string
  description: string
  artifact: { path: 'SKILL.md'; bytes: number; sha256: string }
  compatibility: { runtimes: ['dsh-native'] }
  provenance: { source: 'local' | 'community' }
}
export type SkillPackagePreview = {
  manifest: SkillPackageManifest
  content: string
  sha256: string
  archiveSha256?: string
  bytes: number
  findings: Array<{ code: string; message: string; severity: 'error' | 'warning' }>
  canConfirm: boolean
  conflicts?: string[]
  archiveBase64?: string
  filename?: string
  previewToken?: string
}

function fail(message: string): never { throw new WorkspaceError('INVALID_SKILL_PACKAGE', message) }
function text(value: unknown, max: number): string {
  if (typeof value !== 'string' || !value.trim() || value.length > max || !value.isWellFormed() || /[\p{Cc}\p{Cs}\p{Bidi_Control}]/u.test(value)) fail('Skill 包文本无效')
  return value
}
function shape(value: unknown, keys: string[]): Record<string, any> {
  if (!value || typeof value !== 'object' || Array.isArray(value) || Object.getPrototypeOf(value) !== Object.prototype ||
      Object.keys(value).some(key => !keys.includes(key)) || keys.some(key => !Object.hasOwn(value, key))) fail('Skill manifest 字段不完整')
  return value as Record<string, any>
}
function validId(value: unknown): value is string {
  return typeof value === 'string' && value.length <= 128 && NAME.test(value) && !/^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])$/.test(value)
}
function semver(value: unknown): value is string {
  return typeof value === 'string' && value.length <= 64 && !value.includes('..') && /^(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)(?:-[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*)?$/.test(value)
}
export function validateSkillPackageManifest(value: unknown): SkillPackageManifest {
  const m = shape(value, ['schemaVersion','id','name','version','publisher','license','description','artifact','compatibility','provenance'])
  const publisher = shape(m.publisher, ['id','displayName'])
  const artifact = shape(m.artifact, ['path','bytes','sha256'])
  const compatibility = shape(m.compatibility, ['runtimes'])
  const provenance = shape(m.provenance, ['source'])
  if (m.schemaVersion !== SKILL_PACKAGE_SCHEMA || !validId(m.id) || !validId(publisher.id) || !semver(m.version) || !LICENSE.test(m.license) ||
      artifact.path !== 'SKILL.md' || !Array.isArray(compatibility.runtimes) || compatibility.runtimes.length !== 1 ||
      compatibility.runtimes[0] !== 'dsh-native' || !['local','community'].includes(provenance.source)) fail('Skill manifest 不符合 werden-skill.v1')
  text(m.name, 256); text(m.description, 4096); text(publisher.displayName, 160)
  if (!Number.isSafeInteger(artifact.bytes) || artifact.bytes < 1 || artifact.bytes > MAX_SKILL_BYTES ||
      typeof artifact.sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(artifact.sha256)) fail('Skill artifact 无效')
  return value as SkillPackageManifest
}

type ParsedSkill = { name: string; description: string }
function parsePortableSkill(content: string): ParsedSkill | undefined {
  if (typeof content !== 'string' || !content || Buffer.byteLength(content) > MAX_SKILL_BYTES || !content.isWellFormed()) return undefined
  const header = /^---\r?\n([\s\S]*?)\r?\n---\r?\n/u.exec(content)
  if (!header?.[1]) return undefined
  const body = content.slice(header[0].length).trim()
  if (!body) return undefined
  const fields = new Map<string, string>()
  for (const line of header[1].split(/\r?\n/)) {
    const field = /^(name|description|license|version|when-to-use|disable-model-invocation|user-invocable): +(.+)$/u.exec(line)
    if (!field?.[1] || !field[2] || fields.has(field[1])) return undefined
    fields.set(field[1], field[2].trim())
  }
  const name = fields.get('name'); const description = fields.get('description')
  const whenToUse = fields.get('when-to-use'); const disableModel = fields.get('disable-model-invocation'); const userInvocable = fields.get('user-invocable')
  if (!name || !validId(name) || !description || description.length > 1200 || (whenToUse !== undefined && (!whenToUse || whenToUse.length > 1200)) ||
      [disableModel, userInvocable].some(value => value !== undefined && value !== 'true' && value !== 'false')) return undefined
  return { name, description }
}

export function previewSkillPackage(manifestInput: unknown, content: string, source: 'local' | 'community' = 'local'): SkillPackagePreview {
  const manifest = validateSkillPackageManifest(manifestInput)
  const findings: SkillPackagePreview['findings'] = []
  const flag = (code: string, message: string) => { if (!findings.some(row => row.code === code)) findings.push({ code, message, severity: 'error' }) }
  if (typeof content !== 'string' || !content || !content.isWellFormed() || Buffer.byteLength(content) > MAX_SKILL_BYTES ||
      content.split('\n').some(line => line.length > 16_384) || /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f\u202a-\u202e\u2066-\u2069]/.test(content) || !scanSecretsLinear(content).clean ||
      /\b(?:sk-[a-z0-9_-]{12,}|gh[pousr]_[a-z0-9]{16,}|github_pat_[a-z0-9_]{16,}|(?:AKIA|ASIA)[A-Z0-9]{16}|AIza[\w-]{30,}|xox[baprs]-[\w-]{10,})/i.test(content) ||
      /\b(?:bearer|basic)\s+[\w.~+/=-]{8,}|\b(?:api[_-]?key|(?:access[_-]?|refresh[_-]?)?token|(?:client[_-]?)?secret|private[_-]?key|password|passwd|authorization|cookie)['"]?\s*[:=]\s*['"]?[^\s'"`,]{3,}/i.test(content) ||
      /(?:(?<![A-Za-z])[A-Za-z]:[\\/]|\\\\|\/(?:Users|home|private|var|tmp)\/|~\/|\.werden[\\/]|\b(?:topicId|sessionId|objectId)\s*[:=])/i.test(content) ||
      /(?:^\s*#!|<\s*(?:script|iframe|object|embed|svg)\b|\b(?:javascript|vbscript|data):\s*\S|(?:```|~~~)\s*(?:bash|sh|powershell|pwsh|js|javascript|ts|typescript|python|cmd)\b)/im.test(content)) flag('CONTENT_UNSAFE', 'Skill 含凭据、私有路径、非法文本或超出大小限制')
  if (!/^---\r?\n[\s\S]*\r?\n---\r?\n/u.test(content)) flag('FRONTMATTER_REQUIRED', 'Skill 必须有可移植 frontmatter')
  const parsed = typeof content === 'string' ? parsePortableSkill(content) : undefined
  if (content && !parsed) flag('INVALID_SKILL_FRONTMATTER', 'Skill frontmatter 格式或字段不受支持')
  if (parsed && parsed.name !== manifest.id) flag('SKILL_NAME_MISMATCH', 'Skill 名称与 manifest id 不一致')
  if (manifest.artifact.bytes !== Buffer.byteLength(content) || manifest.artifact.sha256 !== digest(content)) flag('ARTIFACT_MISMATCH', 'Skill 内容与摘要不一致')
  if (source !== manifest.provenance.source) flag('SOURCE_MISMATCH', 'Skill 来源与清单不一致')
  const canConfirm = findings.length === 0
  const sha256 = digest(typeof content === 'string' ? content : '')
  const bytes = Buffer.byteLength(typeof content === 'string' ? content : '')
  if (!canConfirm) return { manifest: { ...manifest, name: '已隐藏', description: 'Skill 安全检查未通过' }, content: '', sha256, bytes, findings, canConfirm: false }
  const files = new Map<string, string>([
    ['manifest.json', JSON.stringify(manifest)],
    [`skills/${manifest.id}/SKILL.md`, content],
  ])
  const archive = encodeAgentArchive(files)
  if (archive.length > MAX_PACKAGE_BYTES) fail('Skill 包超过 180 KiB')
  return { manifest, content, sha256, bytes, findings, canConfirm: true, archiveBase64: archive.toString('base64'), filename: `${manifest.id}-${manifest.version}.werden-skill.zip` }
}

/** Build a preview from a raw SKILL.md uploaded by its author; the id comes from frontmatter. */
export function previewSkillUpload(content: string, metadata: { publisherId: unknown; publisherName: unknown; version: unknown; license: unknown }): SkillPackagePreview {
  const parsed = typeof content === 'string' ? parsePortableSkill(content) : undefined
  if (!parsed) fail('Skill 文件必须包含合法的 name 与 description frontmatter')
  const manifest: SkillPackageManifest = {
    schemaVersion: SKILL_PACKAGE_SCHEMA,
    id: parsed.name,
    name: parsed.name,
    version: metadata.version as string,
    publisher: { id: metadata.publisherId as string, displayName: metadata.publisherName as string },
    license: metadata.license as string,
    description: parsed.description,
    artifact: { path: 'SKILL.md', bytes: Buffer.byteLength(content), sha256: digest(content) },
    compatibility: { runtimes: ['dsh-native'] },
    provenance: { source: 'local' },
  }
  return previewSkillPackage(manifest, content, 'local')
}

export function inspectSkillArchive(archiveBase64: string): SkillPackagePreview {
  if (typeof archiveBase64 !== 'string' || !archiveBase64 || archiveBase64.length > MAX_PACKAGE_BYTES * 2) fail('Skill ZIP 编码无效')
  const bytes = Buffer.from(archiveBase64, 'base64')
  if (bytes.toString('base64') !== archiveBase64) fail('Skill ZIP 编码无效')
  const files = decodeAgentArchive(bytes)
  const header = files.get('manifest.json')
  if (!header) fail('Skill 包里缺少 manifest.json')
  let raw: unknown
  try { raw = JSON.parse(header) } catch { fail('Skill manifest.json 不是合法 JSON') }
  if (JSON.stringify(raw) !== header) fail('Skill manifest.json 必须为规范 JSON')
  const manifest = validateSkillPackageManifest(raw)
  const path = `skills/${manifest.id}/SKILL.md`
  const content = files.get(path)
  if (!content || files.size !== 2) fail('Skill ZIP 文件清单无效')
  return { ...previewSkillPackage(manifest, content, 'local'), archiveSha256: digest(bytes) }
}

function assertNoLink(path: string) {
  try {
    const stat = lstatSync(path)
    if (stat.isSymbolicLink() || !stat.isDirectory()) fail('Skill 写入路径不安全：不能是符号链接或非目录')
  } catch (error) {
    if (error instanceof WorkspaceError) throw error
    const code = (error as { code?: string }).code
    if (code !== 'ENOENT') throw error
  }
}

export function writeReviewedSkill(root: string, preview: SkillPackagePreview, source: 'local' | 'community' = 'local'): void {
  if (!preview.canConfirm || preview.findings.some(row => row.severity === 'error')) fail('Skill 安全检查未通过')
  const check = previewSkillPackage({ ...preview.manifest, provenance: { source } }, preview.content, source)
  if (!check.canConfirm || check.sha256 !== preview.sha256) fail('Skill 复检失败，请重新预览')
  const base = resolve(root)
  const targetRoot = resolve(join(base, 'skills'))
  const relRoot = relative(base, targetRoot)
  if (!relRoot || relRoot === '..' || relRoot.startsWith(`..${sep}`) || relRoot.split(sep).includes('..')) fail('Skill 写入路径无效')
  const target = resolve(join(targetRoot, preview.manifest.id))
  const rel = relative(base, target)
  if (!rel || rel === '..' || rel.startsWith(`..${sep}`) || rel.split(sep).includes('..')) fail('Skill 写入路径无效')
  assertNoLink(base); assertNoLink(targetRoot); assertNoLink(target)
  mkdirSync(targetRoot, { recursive: true })
  mkdirSync(target, { recursive: true })
  const path = join(target, 'SKILL.md')
  const temp = join(target, `.SKILL.${digest(preview.content).slice(0, 12)}.tmp`)
  try {
    writeFileSync(temp, preview.content, { flag: 'wx', mode: 0o600 })
    if (lstatSync(path, { throwIfNoEntry: false })) throw new WorkspaceError('SKILL_CONFLICT', '同名 Skill 已存在，请先归档旧 Skill')
    renameSync(temp, path)
  } catch (cause) {
    rmSync(temp, { force: true })
    if (cause instanceof WorkspaceError) throw cause
    if ((cause as { code?: string }).code === 'EEXIST') throw new WorkspaceError('SKILL_CONFLICT', '同名 Skill 已存在，请先归档旧 Skill')
    throw cause
  }
}

/** List installed user skills without following links or reading outside skillsRoot. */
export function listInstalledSkills(root: string): Array<{ id: string; description: string }> {
  const dir = resolve(join(root, 'skills'))
  const rel = relative(resolve(root), dir)
  if (!rel || rel === '..' || rel.startsWith(`..${sep}`)) return []
  let stat: ReturnType<typeof lstatSync> | undefined
  try { stat = lstatSync(dir, { throwIfNoEntry: false }) } catch { return [] }
  if (!stat?.isDirectory() || stat.isSymbolicLink()) return []
  const items: Array<{ id: string; description: string }> = []
  for (const name of readdirSync(dir).sort()) {
    if (items.length >= 256) break
    if (!validId(name)) continue
    const target = join(dir, name)
    try {
      const targetStat = lstatSync(target, { throwIfNoEntry: false })
      if (!targetStat?.isDirectory() || targetStat.isSymbolicLink()) continue
      const file = lstatSync(join(target, 'SKILL.md'), { throwIfNoEntry: false })
      if (!file?.isFile() || file.isSymbolicLink() || file.nlink !== 1 || file.size > MAX_SKILL_BYTES) continue
      const content = readFileSync(join(target, 'SKILL.md'), 'utf8')
      const parsed = parsePortableSkill(content)
      if (parsed?.name === name) items.push({ id: name, description: parsed.description })
    } catch (_invalidSkillEntry) {
      continue
    }
  }
  return items
}

export function readInstalledSkill(root: string, id: string): string | undefined {
  if (!validId(id)) return undefined
  const target = resolve(join(root, 'skills', id))
  const base = resolve(root)
  const rel = relative(base, target)
  if (!rel || rel === '..' || rel.startsWith(`..${sep}`) || rel.split(sep).includes('..')) return undefined
  try {
    if (lstatSync(join(base, 'skills'), { throwIfNoEntry: false })?.isSymbolicLink()) return undefined
    if (lstatSync(target, { throwIfNoEntry: false })?.isSymbolicLink()) return undefined
    const file = lstatSync(join(target, 'SKILL.md'), { throwIfNoEntry: false })
    if (!file?.isFile() || file.isSymbolicLink() || file.nlink !== 1 || file.size > MAX_SKILL_BYTES) return undefined
    const content = readFileSync(join(target, 'SKILL.md'), 'utf8')
    return parsePortableSkill(content)?.name === id ? content : undefined
  } catch { return undefined }
}

export function skillPackageForDownload(preview: SkillPackagePreview): { archiveBase64: string; filename: string } {
  if (!preview.canConfirm || !preview.archiveBase64 || !preview.filename) fail('Skill 包尚未通过确认')
  return { archiveBase64: preview.archiveBase64, filename: preview.filename }
}
