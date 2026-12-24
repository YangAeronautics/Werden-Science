import { createHash } from 'node:crypto'
import { ResourceError } from './resources.ts'

export type CommunityKind = 'agent' | 'skill' | 'plugin'
export interface CommunityItem {
  kind: CommunityKind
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

const SOURCE = 'https://raw.githubusercontent.com/YangAeronautics/werden-science-community/main/'
const INDEX_LIMIT = 1024 * 1024
const PACKAGE_LIMIT = 180 * 1024
const LEGACY_FIELDS = ['id', 'version', 'name', 'description', 'license', 'sha256', 'bytes', 'publisher', 'path']
const ITEM_FIELDS = ['kind', ...LEGACY_FIELDS]
const SUFFIX: Record<CommunityKind, string> = {
  agent: 'agent.werden-agent.zip',
  skill: 'skill.werden-skill.zip',
  plugin: 'plugin.werden-plugin.json',
}

function invalidIndex(cause?: unknown, detail = '社区索引格式无效或包含重复版本'): never {
  const error = new ResourceError(502, 'COMMUNITY_INDEX_INVALID', detail)
  if (cause !== undefined) error.cause = cause
  throw error
}

function exactObject(value: unknown, keys: string[]): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value) &&
    Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key))
}

function label(value: unknown, max: number): value is string {
  return typeof value === 'string' && value.length <= max && !!value.trim() &&
    value.isWellFormed() && !/[\p{Cc}\p{Cs}\p{Bidi_Control}]/u.test(value)
}

export function validCommunitySelection(id: unknown, version: unknown, sha256: unknown): boolean {
  return typeof id === 'string' && /^community\/[a-z0-9][a-z0-9._-]{0,127}\/[a-z0-9][a-z0-9._-]{0,127}$/.test(id) &&
    typeof version === 'string' && version.length <= 64 && !version.includes('..') &&
    /^(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)(?:-[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*)?$/.test(version) &&
    typeof sha256 === 'string' && /^[a-f0-9]{64}$/.test(sha256)
}

function validateItem(value: unknown, version: 1 | 2): CommunityItem {
  if (!exactObject(value, version === 1 ? LEGACY_FIELDS : ITEM_FIELDS)) invalidIndex()
  const { id, version: tag, sha256, name, description, license, publisher, bytes, path } = value
  const kind: CommunityKind = version === 1 ? 'agent' : value.kind as CommunityKind
  if (!['agent', 'skill', 'plugin'].includes(kind)) invalidIndex()
  if (typeof id !== 'string' || typeof tag !== 'string' || typeof sha256 !== 'string' ||
      !validCommunitySelection(id, tag, sha256) || !label(name, 256) || !label(description, 4096) ||
      !label(publisher, 256) || !label(license, 128) || typeof bytes !== 'number' ||
      !Number.isSafeInteger(bytes) || bytes <= 0 || bytes > PACKAGE_LIMIT ||
      typeof path !== 'string' || path !== `packages/${id.slice('community/'.length)}/${tag}/${SUFFIX[kind]}`) invalidIndex()
  return { kind, id, version: tag, name, description, license, publisher, sha256, bytes, path }
}

/** Bound decoded bytes even for chunked or compressed responses. Never follow a redirect. */
async function download(item: CommunityItem | null, signal: AbortSignal): Promise<Buffer> {
  signal.throwIfAborted()
  const url = SOURCE + (item?.path ?? 'registry.json')
  const limit = item?.bytes ?? INDEX_LIMIT
  const deadline = new AbortController()
  const timer = setTimeout(() => deadline.abort(), 10_000)
  const active = AbortSignal.any([signal, deadline.signal])
  try {
    const response = await fetch(url, { redirect: 'error', credentials: 'omit', cache: 'no-store', signal: active })
    const reader = response.body?.getReader()
    if (!reader) throw new ResourceError(502, 'COMMUNITY_UNAVAILABLE', '社区仓库未返回内容')
    const cancel = () => { void reader.cancel().catch(() => undefined) } // An errored stream is already closed.
    active.addEventListener('abort', cancel, { once: true })
    let complete = false
    try {
      active.throwIfAborted()
      if (response.status !== 200 || response.redirected || (response.url && response.url !== url)) {
        throw new ResourceError(502, 'COMMUNITY_UNAVAILABLE', '社区仓库未返回预期资源')
      }
      const length = response.headers.get('content-length')
      if (length !== null && (!/^\d+$/.test(length) || Number(length) > limit)) {
        throw new ResourceError(413, 'COMMUNITY_SIZE_LIMIT', '社区资源超过允许大小')
      }
      const data = Buffer.alloc(limit)
      let offset = 0
      while (true) {
        const { done, value } = await reader.read()
        active.throwIfAborted()
        if (done) break
        if (offset + value.byteLength > limit) throw new ResourceError(413, 'COMMUNITY_SIZE_LIMIT', '社区资源超过允许大小')
        data.set(value, offset)
        offset += value.byteLength
      }
      complete = true
      return data.subarray(0, offset)
    } finally {
      active.removeEventListener('abort', cancel)
      if (!complete) cancel()
      reader.releaseLock()
    }
  } catch (cause) {
    signal.throwIfAborted()
    if (cause instanceof ResourceError) throw cause
    const error = deadline.signal.aborted
      ? new ResourceError(504, 'COMMUNITY_TIMEOUT', '社区仓库请求超时')
      : new ResourceError(502, 'COMMUNITY_UNAVAILABLE', '无法读取社区仓库')
    error.cause = cause
    throw error
  } finally {
    clearTimeout(timer)
  }
}

async function readIndex(signal: AbortSignal): Promise<CommunityItem[]> {
  const bytes = await download(null, signal)
  signal.throwIfAborted()
  let index: unknown
  try {
    index = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes))
  } catch (cause) {
    invalidIndex(cause)
  }
  if (!index || typeof index !== 'object' || Array.isArray(index)) invalidIndex()
  const record = index as Record<string, unknown>
  if (!['schemaVersion', 'items'].every(key => Object.hasOwn(record, key)) || Object.keys(record).length !== 2 ||
      (record.schemaVersion !== 1 && record.schemaVersion !== 2) || !Array.isArray(record.items)) invalidIndex()
  const version = record.schemaVersion as 1 | 2
  const paths = new Set<string>()
  const versions = new Set<string>()
  return record.items.map((value: unknown) => {
    const item = validateItem(value, version)
    if (paths.has(item.path) || versions.has(`${item.id}@${item.version}`)) invalidIndex()
    paths.add(item.path)
    versions.add(`${item.id}@${item.version}`)
    return item
  })
}

export async function searchCommunity(query: string, signal: AbortSignal, kind?: CommunityKind): Promise<{ items: CommunityItem[] }> {
  if (typeof query !== 'string' || query.length > 256) throw new ResourceError(400, 'INVALID_ARGS', '社区搜索词无效或过长')
  const term = query.trim().toLowerCase()
  const items = (await readIndex(signal)).filter(item => !kind || item.kind === kind)
  return { items: items.filter(item => [item.kind, item.id, item.name, item.description, item.publisher, item.license, item.version]
    .some(field => field.toLowerCase().includes(term))) }
}

export async function fetchCommunityPackage(id: string, version: string, sha256: string, signal: AbortSignal, expectedKind?: CommunityKind): Promise<{
  item: CommunityItem
  archiveBase64: string
}> {
  if (!validCommunitySelection(id, version, sha256)) throw new ResourceError(400, 'INVALID_ARGS', '社区包标识、版本或摘要无效')
  // A previous search is not authority to download a removed or replaced package.
  const items = await readIndex(signal)
  const item = items.find(row => row.id === id && row.version === version)
  if (!item) throw new ResourceError(404, 'COMMUNITY_NOT_FOUND', '该版本未列入社区索引')
  if (expectedKind && item.kind !== expectedKind) throw new ResourceError(400, 'COMMUNITY_KIND_MISMATCH', `该条目不是${expectedKind === 'skill' ? ' Skill' : expectedKind === 'plugin' ? '插件' : '智能体'}包`)
  if (item.sha256 !== sha256) throw new ResourceError(409, 'COMMUNITY_CHANGED', '社区包已更改，请重新搜索')
  const archive = await download(item, signal)
  signal.throwIfAborted()
  if (archive.length !== item.bytes || createHash('sha256').update(archive).digest('hex') !== sha256) {
    throw new ResourceError(502, 'COMMUNITY_INTEGRITY', '社区包大小或摘要校验失败')
  }
  if (item.kind === 'plugin') {
    if (archive.length > PACKAGE_LIMIT || archive[0] !== 0x7b) throw new ResourceError(502, 'COMMUNITY_INTEGRITY', '插件清单不是 JSON 对象')
    let parsed: unknown
    try { parsed = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(archive)) } catch { throw new ResourceError(502, 'COMMUNITY_INTEGRITY', '插件清单不是合法 JSON') }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed) || (parsed as { schemaVersion?: unknown }).schemaVersion !== 'werden-plugin.v1') {
      throw new ResourceError(502, 'COMMUNITY_INTEGRITY', '插件清单版本不受支持')
    }
  } else if (archive.length < 4 || archive.readUInt32LE(0) !== 0x04034b50) {
    throw new ResourceError(502, 'COMMUNITY_INTEGRITY', '社区包 ZIP 文件头校验失败')
  }
  // Only return bytes for the separate manifest, content and permission review. Never unpack or install here.
  return { item, archiveBase64: archive.toString('base64') }
}
