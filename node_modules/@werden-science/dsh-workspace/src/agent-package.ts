import { createHash, randomUUID } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import {
  AGENT_PACKAGE_SCHEMA, scanSecretsLinear, type AgentPackageManifest, type AgentPackagePreview,
  type AgentPackagePermissions, type AgentPermission, type WerdenAgentSpec,
} from '@werden-science/dsh-contracts'
import { decodeAgentArchive, encodeAgentArchive } from './agent-archive.ts'
import { agentParent, builtinSpecs, SUPERVISOR_ID, validateAgentSpec } from './agent-spec.ts'
import { WorkspaceError } from './facts.ts'
import type { AgentStore } from './agent-store.ts'

type Skill = { id: string; content: string }
type Publisher = AgentPackageManifest['publisher']
const permissions: AgentPermission[] = ['deny', 'restrict', 'ask', 'allow']
const licenses = ['MIT', 'Apache-2.0', 'BSD-3-Clause', 'CC-BY-4.0', 'CC0-1.0']
const unique = (items: string[]) => [...new Set(items)].sort()
const digest = (data: string | Buffer) => createHash('sha256').update(data).digest('hex')
const idPattern = /^[a-z0-9][a-z0-9_-]{0,127}$/
const semver = /^(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)(?:-[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*)?$/
function invalid(detail = '清单格式错误'): never {
  throw new WorkspaceError('INVALID_AGENT_PACKAGE_MANIFEST', `INVALID_AGENT_PACKAGE_MANIFEST：${detail}`)
}
function label(value: unknown, limit = 256): value is string {
  return typeof value === 'string' && !!value.trim() && value.trim() === value && value.length <= limit && !/[\p{Cc}\p{Cs}\p{Bidi_Control}]/u.test(value)
}
function ids(value: unknown): value is string[] {
  return Array.isArray(value) && value.length <= 99 && value.every(v => label(v, 128) && idPattern.test(v)) && new Set(value).size === value.length
}
function shape(value: unknown, keys: string): asserts value is Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value) ||
      !isDeepStrictEqual(Object.keys(value).sort(), keys.split(' ').sort())) invalid()
}
export function validateAgentPackageManifest(input: unknown): AgentPackageManifest {
  shape(input, 'schemaVersion id kind name version publisher license description entryAgentId artifacts compatibility dependencies permissions provenance')
  shape(input.publisher, 'id displayName')
  shape(input.dependencies, 'skills plugins mcp')
  shape(input.permissions, 'dataScopes write network subprocess credentials')
  const m = input as unknown as AgentPackageManifest
  if (m.schemaVersion !== AGENT_PACKAGE_SCHEMA || !['agent', 'bundle'].includes(m.kind) ||
      !label(m.name) || !label(m.description, 4096) || !label(m.publisher.displayName) ||
      !label(m.publisher.id, 96) || !idPattern.test(m.publisher.id) || /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/.test(m.publisher.id) ||
      !label(m.id, 256) || !m.id.startsWith(`community/${m.publisher.id}/`) || !idPattern.test(m.id.split('/')[2] ?? '') || m.id.split('/').length !== 3 ||
      m.id.split('/')[2] !== m.entryAgentId || !label(m.entryAgentId, 128) || !idPattern.test(m.entryAgentId) || !label(m.version, 64) || !semver.test(m.version) ||
      m.version.split('-').slice(1).join('-').split('.').some(part => /^0\d+$/.test(part))) invalid('请检查发布者 ID、入口名称和版本号')
  if (!licenses.includes(m.license)) invalid('请选择支持的 SPDX 许可证')
  if (!isDeepStrictEqual(m.compatibility, { runtimes: ['dsh-native'] }) || !isDeepStrictEqual(m.provenance, { source: 'local' })) invalid('仅接受原生分享包，来源由安装端记录')
  if (!ids(m.dependencies.skills) || !ids(m.dependencies.plugins) || !ids(m.dependencies.mcp) || !permissions.includes(m.permissions.write) ||
      !Array.isArray(m.artifacts) || m.artifacts.length > 99) invalid()
  const paths = new Set<string>()
  for (const file of m.artifacts) {
    shape(file, 'path sha256 bytes')
    if (!label(file.path) || !/^(agents\/[a-z0-9_-]+\.json|skills\/[a-z0-9_-]+\/SKILL\.md)$/.test(file.path) || paths.has(file.path) ||
        typeof file.sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(file.sha256) || !Number.isSafeInteger(file.bytes) || file.bytes < 1 || file.bytes > 180 * 1024) invalid('文件清单无效')
    paths.add(file.path)
  }
  return m
}

export function packagePermissions(specs: readonly WerdenAgentSpec[]): AgentPackagePermissions {
  const levels = specs.flatMap(a => [a.permissions.default, ...Object.values(a.permissions.overrides)])
  const write = permissions.findLast(level => levels.includes(level)) ?? 'deny'
  return { dataScopes: ['werden-session'], write, network: 'none', subprocess: false, credentials: [] }
}
function dependencies(specs: WerdenAgentSpec[]) {
  return { skills: unique(specs.flatMap(a => a.skills)), plugins: unique(specs.flatMap(a => a.plugins)), mcp: unique(specs.flatMap(a => a.mcpServers)) }
}
function screen(value: unknown, path: string, findings: AgentPackagePreview['findings'], depth = 0) {
  if (depth > 12) invalid()
  if (value && typeof value === 'object') {
    for (const [key, child] of Object.entries(value)) {
      if (['__proto__','prototype','constructor'].includes(key)) invalid()
      screen(key, path, findings, depth + 1)
      screen(child, path, findings, depth + 1)
    }
  }
  if (typeof value !== 'string') return
  const flag = (code: string, message: string) => {
    if (!findings.some(row => row.path === path && row.code === code)) findings.push({ code, message, severity: 'error', path })
  }
  if (!value.isWellFormed() || /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f\u202a-\u202e\u2066-\u2069]/.test(value) || value.split('\n').some(line => line.length > 16384)) flag('UNSAFE_TEXT', '包含不可见控制符或超长单行')
  if (!scanSecretsLinear(value).clean || /\b(?:sk-[a-z0-9_-]{12,}|gh[pousr]_[a-z0-9]{16,}|github_pat_[a-z0-9_]{16,}|(?:AKIA|ASIA)[A-Z0-9]{16}|AIza[\w-]{30,}|xox[baprs]-[\w-]{10,})/i.test(value) ||
      /\b(?:bearer|basic)\s+[\w.~+/=-]{8,}|\b(?:api[_-]?key|(?:access[_-]?|refresh[_-]?)?token|(?:client[_-]?)?secret|private[_-]?key|password|passwd|authorization|cookie)['"]?\s*[:=]\s*['"]?[^\s'"{},]{3,}/i.test(value)) flag('SECRET_FOUND', '疑似凭据，请移除后重新预览')
  if (/(?:\b[A-Za-z]:[\\/]|\\\\|\/(?:Users|home|private|var|tmp)\/|~\/|\bfile:\/\/|\b(?:topicId|sessionId|objectId)\s*[:=]|\.werden[\\/])/i.test(value)) flag('PRIVATE_PATH_FOUND', '请移除本地路径和私有研究标识')
  if (/(?:^\s*#!|<\s*(?:script|iframe|object|embed|svg)\b|\b(?:javascript|vbscript|data):\s*\S|(?:```|~~~)\s*(?:bash|sh|powershell|pwsh|js|javascript|ts|typescript|python|cmd)\b)/im.test(value)) flag('EXECUTABLE_CONTENT', '仅支持说明文本，不支持可执行内容')
}

function checkTree(agents: WerdenAgentSpec[], entry: string) {
  const root = agents.find(a => a.id === entry)
  if (!root || root.mode === 'subagent' || root.visibility === 'roster-only' || agentParent(root) !== null) invalid('需要独立的顶层智能体')
  const children = agents.filter(a => a !== root)
  if (children.some(child => agentParent(child) !== root.id || child.mode !== 'subagent') ||
      [...root.hierarchy?.delegatableAgentIds ?? [], ...root.hierarchy?.disabledDelegatableAgentIds ?? []].some(id => !children.some(c => c.id === id))) invalid('仅支持入口和直接子智能体')
  return [root, ...children]
}

export function previewAgentPackage(input: { manifest: unknown; agents: unknown; skills?: unknown }): AgentPackagePreview {
  const m = validateAgentPackageManifest(input.manifest)
  const findings: AgentPackagePreview['findings'] = []
  const files = new Map<string, string>()
  const rawSkills = input.skills === undefined ? [] : input.skills
  if (!Array.isArray(input.agents) || !input.agents.length || input.agents.length > 50 || !Array.isArray(rawSkills) || rawSkills.length + input.agents.length > 99) invalid()
  screen(m, 'manifest.json', findings)
  const agents = checkTree(input.agents.map(raw => {
    const agent = validateAgentSpec(raw)
    const path = `agents/${agent.id}.json`
    if (files.has(path) || !isDeepStrictEqual(agent, raw) || agent.kind !== 'custom' || agent.runtime !== 'dsh-native' || agent.runtimeConfig || agent.baseBuiltinId === SUPERVISOR_ID ||
        agent.packageMeta || agent.provenance || !agent.systemPrompt.trim() || !label(agent.name) || !label(agent.role, 4096) || !label(agent.model, 512)) invalid('仅支持原生自定义成员，请检查身份、指令及字段')
    const template = builtinSpecs.find(row => row.id === agent.baseBuiltinId)
    if (template?.plugins.some(id => !agent.plugins.includes(id))) invalid('须显式声明继承模板所需的插件')
    if (agent.permissions.mcp === 'allow' || agent.permissions.default === 'allow' || Object.values(agent.permissions.overrides).includes('allow') || agent.mcpServers.length) invalid('不接受自动授权或 MCP 依赖')
    if (Object.keys(agent.permissions.overrides).some(key => !/^[a-zA-Z0-9_.:-]{1,128}$/.test(key))) invalid('权限标识无效')
    screen(agent, path, findings)
    files.set(path, JSON.stringify(agent))
    return agent
  }), m.entryAgentId)
  if (!isDeepStrictEqual(m.dependencies, dependencies(agents)) || !isDeepStrictEqual(m.permissions, packagePermissions(agents))) invalid('权限或依赖与实际内容不一致')
  const skills = rawSkills.map(raw => {
    shape(raw, 'id content')
    const { id, content } = raw
    if (!label(id, 64) || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(id) || !m.dependencies.skills.includes(id) || typeof content !== 'string' || !content.trim() || Buffer.byteLength(content) > 65536) invalid('随包技能无效')
    const path = `skills/${id}/SKILL.md`
    if (files.has(path)) invalid('重复技能')
    screen(content, path, findings)
    files.set(path, content)
    return { id, content, bytes: Buffer.byteLength(content), sha256: digest(content) }
  })
  const artifacts = Array.from(files, ([path, body]) => ({ path, bytes: Buffer.byteLength(body), sha256: digest(body) }))
  artifacts.sort((a,b) => a.path < b.path ? -1 : 1)
  if (m.artifacts.length && !isDeepStrictEqual(artifacts, m.artifacts)) invalid('摘要或文件清单与实际内容不一致')
  const manifest = { ...m, artifacts }
  if (findings.length) return { manifest: { ...manifest, name:'已隐藏', description:'敏感信息已隐藏', publisher:{id:'hidden',displayName:'已隐藏'}, id:'hidden',entryAgentId:'hidden', artifacts:[],dependencies:{skills:[],plugins:[],mcp:[]} }, agents: [], skills: [], findings: findings.map(({code,severity,message}) => ({code,severity,message})), canConfirm: false }
  return { manifest, agents, skills, findings, canConfirm: true }
}

export function archiveForPreview(preview: AgentPackagePreview) {
  if (!preview.canConfirm || preview.findings.some(f => f.severity === 'error')) invalid('安全检查未通过')
  const files = new Map<string,string>([['manifest.json', JSON.stringify(preview.manifest)]])
  for (const agent of preview.agents) files.set(`agents/${agent.id}.json`, JSON.stringify(agent))
  for (const skill of preview.skills) files.set(`skills/${skill.id}/SKILL.md`, skill.content)
  const bytes = encodeAgentArchive(files)
  return { archiveBase64: bytes.toString('base64'), sha256: digest(bytes), filename: `${preview.manifest.entryAgentId}-${preview.manifest.version}.werden-agent.zip` }
}
function parseJSON(text: string): unknown {
  let result: unknown
  try { result = JSON.parse(text) } catch (cause) { throw new WorkspaceError('INVALID_AGENT_ARCHIVE','文件不是合法的 JSON',cause) }
  const stack = [{ item: result, depth: 0 }]
  while (stack.length) {
    const { item, depth } = stack.pop()!
    if (depth > 12) invalid('JSON 嵌套过深')
    if (item && typeof item === 'object') for (const value of Object.values(item)) stack.push({item:value, depth:depth+1})
  }
  if (JSON.stringify(result) !== text) invalid('仅接受由工作台生成的规范 JSON')
  return result
}
export function inspectAgentArchive(encoded: string): AgentPackagePreview & {sha256: string} {
  const bytes = Buffer.from(encoded, 'base64')
  if (bytes.toString('base64') !== encoded) invalid('ZIP 编码错误')
  const files = decodeAgentArchive(bytes)
  const header = files.get('manifest.json')
  if (!header) invalid('缺少 manifest.json')
  const manifest = validateAgentPackageManifest(parseJSON(header))
  if (!manifest.artifacts.length || files.size !== manifest.artifacts.length + 1) invalid('文件清单不完整')
  const agents: unknown[] = [], skills: Skill[] = []
  for (const file of manifest.artifacts) {
    const content = files.get(file.path)
    if (!content || Buffer.byteLength(content) !== file.bytes || digest(content) !== file.sha256) invalid('文件摘要不匹配')
    if (file.path.startsWith('agents/')) agents.push(parseJSON(content))
    else skills.push({ id: file.path.split('/')[1]!, content })
  }
  return { ...previewAgentPackage({manifest, agents, skills}), sha256: digest(bytes) }
}

/** Transport only portable facts; omit revision timestamps, local provenance and credentials. */
export function exportAgentPackage(store: Pick<AgentStore,'list'|'get'>, ids: readonly string[], publisher: Publisher, license: string, version: string, skills: Skill[] = []): AgentPackagePreview {
  const entry = store.get(ids[0]!)
  if (!entry || entry.archived) throw new WorkspaceError('AGENT_NOT_FOUND','找不到入口智能体')
  const rows = [entry, ...store.list().filter(a => agentParent(a) === entry.id)]
  if (ids.some(id => !rows.some(a => a.id === id)) || rows.some(a => a.kind !== 'custom' || a.provenance?.permissionsMapped === false)) invalid('请选择一个已复核的自定义智能体及其直接子成员')
  const cap = (p: AgentPermission) => p === 'allow' ? 'ask' : p
  const agents = rows.map(row => {
    const { packageMeta: _meta, provenance: _source, ...a } = validateAgentSpec(row)
    if (agentParent(a) === SUPERVISOR_ID) a.hierarchy = { ...a.hierarchy, parentAgentId: null }
    return { ...a, permissions: { ...a.permissions, default: cap(a.permissions.default), mcp: cap(a.permissions.mcp),
      overrides: Object.fromEntries(Object.entries(a.permissions.overrides).map(([name, rule]) => [name, cap(rule)])) } }
  })
  const manifest: AgentPackageManifest = {
    schemaVersion: AGENT_PACKAGE_SCHEMA, id: `community/${publisher.id}/${entry.id}`, kind: 'bundle', name: entry.name,
    version, publisher, license, description: entry.role, entryAgentId: entry.id, artifacts: [], compatibility: { runtimes: ['dsh-native'] },
    dependencies: dependencies(agents), permissions: packagePermissions(agents), provenance: { source: 'local' },
  }
  return previewAgentPackage({manifest,agents,skills})
}

export function planPackageInstall(store: Pick<AgentStore,'get'>, preview: AgentPackagePreview & {sha256:string}, rename: boolean, source: 'community'|'local') {
  if (!preview.canConfirm) invalid('请重新预览')
  const { manifest, sha256 } = preview
  const mapped = new Map<string,string>()
  for (const a of preview.agents) {
    if (store.get(a.id) && !rename) throw new WorkspaceError('VERSION_CONFLICT','成员已存在，请选择重命名')
    mapped.set(a.id, store.get(a.id) ? `werden-${randomUUID()}` : a.id)
  }
  const remap = (id:string) => mapped.get(id) ?? id
  const importedAt = new Date().toISOString()
  return preview.agents.map(a => {
    const h = a.hierarchy
    return { ...a, id: remap(a.id), ...(h ? { hierarchy: { ...h,
      ...(h.parentAgentId ? { parentAgentId: remap(h.parentAgentId) } : {}),
      ...(h.delegatableAgentIds ? { delegatableAgentIds: h.delegatableAgentIds.map(remap) } : {}),
      ...(h.disabledDelegatableAgentIds ? { disabledDelegatableAgentIds: h.disabledDelegatableAgentIds.map(remap) } : {}),
    }} : {}), packageMeta: { registryId: manifest.id, author: manifest.publisher.displayName, version: manifest.version, license: manifest.license },
    provenance: { source, sourceRepo: source === 'community' ? 'YangAeronautics/werden-science-community' : 'local-file', sourceCommit: sha256,
      sourcePath: `agents/${a.id}.json`, license: manifest.license, converter: AGENT_PACKAGE_SCHEMA, importedAt,
      dependencies: [...a.skills, ...a.plugins], permissionsMapped: true } }
  })
}
