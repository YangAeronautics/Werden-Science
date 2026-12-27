import { scanSecretsLinear } from '@werden-science/dsh-contracts'
import { WorkspaceError } from './facts.ts'

export const PLUGIN_MANIFEST_SCHEMA = 'werden-plugin.v1' as const
const LICENSE = /^(?:MIT|Apache-2\.0|BSD-3-Clause|CC-BY-4\.0|CC0-1\.0)$/
const SLUG = /^[a-z0-9]+(?:[-_][a-z0-9]+)*$/
const NPM = /^(?:@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*$/
const SEMVER = /^(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)(?:-[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*)?$/

export type PluginManifest = {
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
export type PluginManifestPreview = {
  manifest: PluginManifest
  path: string
  content: string
  canConfirm: boolean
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

export function previewPluginManifest(input: string): PluginManifestPreview {
  if (typeof input !== 'string' || input.length > 32 * 1024) fail('插件清单过大')
  let raw: unknown
  try { raw = JSON.parse(input) } catch { fail('插件清单不是合法 JSON') }
  const m = exact(raw, ['schemaVersion','id','name','version','publisher','license','description','compatibility','source','permissions','provenance'])
  const publisher = exact(m.publisher, ['id','displayName'])
  const compatibility = exact(m.compatibility, ['dsh'])
  const permissions = exact(m.permissions, ['network','subprocess','credentials'])
  const provenance = exact(m.provenance, ['source'])
  if (m.schemaVersion !== PLUGIN_MANIFEST_SCHEMA || !label(m.id, 256) || !label(m.name, 256) || !label(m.description, 4096) ||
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
  const canonical = JSON.stringify(m, null, 2)
  const findings: PluginManifestPreview['findings'] = []
  if (!scanSecretsLinear(canonical).clean || /\b(?:sk-[a-z0-9_-]{12,}|gh[pousr]_[a-z0-9]{16,}|github_pat_[a-z0-9_]{16,})/i.test(canonical) ||
      /(?:(?<![A-Za-z])[A-Za-z]:[\\/]|\\\\|\/Users\/|\/home\/|\.werden[\\/])/i.test(canonical)) findings.push({ code: 'CONTENT_UNSAFE', message: '插件清单含疑似凭据或私有路径', severity: 'error' })
  const path = `packages/${publisher.id}/${match[2]}/${m.version}/plugin.werden-plugin.json`
  if (!findings.length) return { manifest: m as PluginManifest, path, content: canonical, canConfirm: true, findings }
  return { manifest: { ...(m as PluginManifest), name: '已隐藏', description: '插件清单检查未通过' }, path, content: '', canConfirm: false, findings }
}
