import { scanSecretsLinear } from '@werden-science/dsh-contracts'
import { WorkspaceError } from './facts.ts'

export const PLUGIN_MANIFEST_SCHEMA = 'werden-plugin.v1' as const
export const PLUGIN_MANIFEST_SCHEMA_V2 = 'werden-plugin.v2' as const
export const PLUGIN_MANIFEST_LIMIT = 32 * 1024
const LICENSE = /^(?:MIT|Apache-2\.0|BSD-3-Clause|CC-BY-4\.0|CC0-1\.0)$/
const SLUG = /^[a-z0-9]+(?:[-_][a-z0-9]+)*$/
const NPM = /^(?:@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*$/
const SEMVER = /^(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)(?:-[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*)?$/
const COMMIT = /^[a-f0-9]{40}$/
const TOOL = /^[A-Za-z][A-Za-z0-9_]*$/
const V1_KEYS = ['schemaVersion','id','name','version','publisher','license','description','compatibility','source','permissions','provenance']
const V2_KEYS = [...V1_KEYS, 'runtime', 'install', 'tools', 'setup']
const EXECUTABLE = /(?:^\s*#!|<\s*(?:script|iframe|object|embed|svg)\b|\b(?:javascript|vbscript|data):\s*(?:text\/html|application\/|[^\s])|(?:```|~~~)\s*(?:bash|sh|powershell|pwsh|js|javascript|ts|typescript|python|cmd)\b)/im
const UNSAFE = /(?:(?<![A-Za-z])[A-Za-z]:[\\/]|\\\\|\/Users\/|\/home\/|\.werden[\\/])/i
const SECRET_TOKEN = /\b(?:sk-[a-z0-9_-]{12,}|gh[pousr]_[a-z0-9]{16,}|github_pat_[a-z0-9_]{16,})/i

export type PluginManifestV1 = {
  schemaVersion: typeof PLUGIN_MANIFEST_SCHEMA
  id: string
  name: string
  version: string
  publisher: { id: string; displayName: string }
  license: string
  description: string
  compatibility: { dsh: string }
  source: { type: 'npm'; package: string; url: string } | { type: 'github'; repository: string; url: string }
  permissions: { network: 'none' | 'allowlist' | 'unrestricted'; subprocess: boolean; credentials: string[] }
  provenance: { source: 'local' }
}
export type PluginManifestV2 = Omit<PluginManifestV1, 'schemaVersion'> & {
  schemaVersion: typeof PLUGIN_MANIFEST_SCHEMA_V2
  runtime: 'dsh-bundle'
  install: { packageName: string; spec: string }
  tools: string[]
  setup: { credentials: string[] }
}
export type PluginManifest = PluginManifestV1 | PluginManifestV2
export type PluginManifestPreview = {
  manifest: PluginManifest
  path: string
  content: string
  canConfirm: boolean
  canInstall: boolean
  findings: Array<{ code: string; message: string; severity: 'error' | 'warning' }>
}

function fail(message: string): never { throw new WorkspaceError('INVALID_PLUGIN_MANIFEST', message) }
function exact(value: unknown, keys: string[]): Record<string, any> {
  if (!value || typeof value !== 'object' || Array.isArray(value) || Object.getPrototypeOf(value) !== Object.prototype ||
      Object.keys(value).some(key => !keys.includes(key)) || keys.some(key => !Object.hasOwn(value, key))) fail('插件清单字段不完整')
  return value as Record<string, any>
}
function label(value: unknown, max: number): string {
  if (typeof value !== 'string' || !value.trim() || value.length > max || !value.isWellFormed() || /[\p{Cc}\p{Cs}\p{Bidi_Control}]/u.test(value)) fail('插件清单文本无效')
  return value
}
function https(value: unknown): string {
  const url = label(value, 512)
  let parsed: URL
  try { parsed = new URL(url) } catch { fail('插件来源链接必须为公开 HTTPS 地址') }
  const authority = url.slice('https://'.length).split('/')[0] ?? ''
  if (parsed.protocol !== 'https:' || parsed.username || parsed.password || !parsed.hostname || authority.includes('@') || url.includes(' ')) fail('插件来源链接必须为公开 HTTPS 地址')
  return url
}
function strings(value: unknown): string[] {
  if (typeof value === 'string') return [value]
  if (Array.isArray(value)) return value.flatMap(strings)
  if (value && typeof value === 'object') return Object.values(value).flatMap(strings)
  return []
}
function githubRepoFromGitSpec(base: string): string | undefined {
  if (base.startsWith('github:')) {
    const repo = base.slice('github:'.length)
    return /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repo) ? repo : undefined
  }
  if (!base.startsWith('git+https://github.com/')) return undefined
  const path = base.slice('git+https://github.com/'.length).replace(/\.git$/, '')
  return /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(path) ? path : undefined
}
function pinnedInstall(spec: string, packageName: string, source: PluginManifestV1['source'], version: string): void {
  if (!spec || spec.length > 512 || /\s/.test(spec) || /[;&|`$<>]/.test(spec) || spec.includes('..') || /^(?:file|link|portal):/i.test(spec)) fail('插件安装 spec 必须钉扎且不可执行')
  if (source.type === 'npm') {
    const prefix = `${packageName}@`
    if (!spec.startsWith(prefix) || !SEMVER.test(spec.slice(prefix.length)) || spec.slice(prefix.length) !== version) fail('npm 插件必须钉扎精确版本')
    return
  }
  const hash = spec.lastIndexOf('#')
  if (hash < 0) fail('git 插件必须钉扎 40 位 commit')
  const ref = spec.slice(hash + 1)
  if (!COMMIT.test(ref)) fail('git 插件禁止 tag 或 branch，必须钉扎 40 位 commit')
  const repo = githubRepoFromGitSpec(spec.slice(0, hash))
  if (!repo || repo.toLowerCase() !== source.repository.toLowerCase()) fail('git 插件安装 spec 必须钉扎到来源仓库的 40 位 commit')
}

export function isPluginManifestV2(manifest: PluginManifest): manifest is PluginManifestV2 {
  return manifest.schemaVersion === PLUGIN_MANIFEST_SCHEMA_V2
}

export function previewPluginManifest(input: string): PluginManifestPreview {
  if (typeof input !== 'string' || input.length > PLUGIN_MANIFEST_LIMIT) fail('插件清单过大')
  let raw: unknown
  try { raw = JSON.parse(input) } catch { fail('插件清单不是合法 JSON') }
  const schemaVersion = raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as { schemaVersion?: unknown }).schemaVersion : undefined
  if (schemaVersion !== PLUGIN_MANIFEST_SCHEMA && schemaVersion !== PLUGIN_MANIFEST_SCHEMA_V2) fail('插件清单版本或字段无效')
  const v2 = schemaVersion === PLUGIN_MANIFEST_SCHEMA_V2
  const m = exact(raw, v2 ? V2_KEYS : V1_KEYS)
  const publisher = exact(m.publisher, ['id','displayName'])
  const compatibility = exact(m.compatibility, ['dsh'])
  const permissions = exact(m.permissions, ['network','subprocess','credentials'])
  const provenance = exact(m.provenance, ['source'])
  if (!label(m.id, 256) || !label(m.name, 256) || !label(m.description, 4096) ||
      !label(m.version, 64) || !SEMVER.test(m.version) || !LICENSE.test(m.license) || !label(publisher.id, 96) ||
      !label(publisher.displayName, 160) || !label(compatibility.dsh, 128) || provenance.source !== 'local') fail('插件清单版本或字段无效')
  const match = /^community\/([a-z0-9][a-z0-9._-]{0,127})\/([a-z0-9][a-z0-9._-]{0,127})$/.exec(m.id)
  if (!match?.[1] || !match[2] || match[1] !== publisher.id || !SLUG.test(match[2]) || !/^[a-z0-9][a-z0-9._-]{0,95}$/.test(publisher.id)) fail('插件清单 ID 或发布者无效')
  if (m.source?.type === 'npm') {
    exact(m.source, ['type','package','url'])
    if (!label(m.source.package, 128) || !NPM.test(m.source.package)) fail('npm 插件包名无效')
    https(m.source.url)
  } else if (m.source?.type === 'github') {
    exact(m.source, ['type','repository','url'])
    if (!label(m.source.repository, 160) || !/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(m.source.repository)) fail('GitHub 插件仓库无效')
    https(m.source.url)
  } else fail('插件来源类型不受支持')
  if (!['none','allowlist','unrestricted'].includes(permissions.network) || typeof permissions.subprocess !== 'boolean' ||
      !Array.isArray(permissions.credentials) || !permissions.credentials.every(item => typeof item === 'string' && item.length <= 96)) fail('插件权限声明无效')
  if (v2) {
    const install = exact(m.install, ['packageName','spec'])
    const setup = exact(m.setup, ['credentials'])
    if (m.runtime !== 'dsh-bundle') fail('第一期只接受 dsh-bundle 运行时')
    if (!label(install.packageName, 128) || !NPM.test(install.packageName) || typeof install.spec !== 'string') fail('插件安装声明无效')
    if (m.source.type === 'npm' && install.packageName !== m.source.package) fail('插件安装包名必须与来源一致')
    pinnedInstall(install.spec, install.packageName, m.source, m.version)
    if (!Array.isArray(m.tools) || m.tools.length > 64 || !m.tools.every((item: unknown) => typeof item === 'string' && item.length <= 64 && TOOL.test(item)) ||
        new Set(m.tools).size !== m.tools.length) fail('插件工具列表无效')
    if (!Array.isArray(setup.credentials) || setup.credentials.length !== 0) fail('第一期插件不得声明安装密钥')
    if (permissions.credentials.length !== 0) fail('第一期插件不得声明安装密钥')
  }
  const canonical = JSON.stringify(m, null, 2)
  const findings: PluginManifestPreview['findings'] = []
  if (!scanSecretsLinear(canonical).clean || SECRET_TOKEN.test(canonical) || UNSAFE.test(canonical)) {
    findings.push({ code: 'CONTENT_UNSAFE', message: '插件清单含疑似凭据或私有路径', severity: 'error' })
  }
  if (strings(m).some(text => EXECUTABLE.test(text))) findings.push({ code: 'EXECUTABLE_CONTENT', message: '插件清单含可执行脚本', severity: 'error' })
  const path = `packages/${publisher.id}/${match[2]}/${m.version}/plugin.werden-plugin.json`
  const manifest = m as PluginManifest
  if (!findings.length) return { manifest, path, content: canonical, canConfirm: true, canInstall: v2, findings }
  return { manifest: { ...manifest, name: '已隐藏', description: '插件清单检查未通过' }, path, content: '', canConfirm: false, canInstall: false, findings }
}
